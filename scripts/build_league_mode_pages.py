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
from urllib.parse import quote as url_quote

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

FLAGSHIP_LEAGUES = (
    "premier-league",
    "la-liga",
    "champions-league",
    "world-cup",
    "serie-a",
    "bundesliga",
    "ligue-1",
)

PROMOTED_LEAGUE_MODES = {
    "premier-league": ("club_connect", "top_transfers", "top_scorers", "linem_up"),
    "la-liga": ("club_connect", "top_transfers", "top_scorers", "linem_up"),
    "champions-league": ("club_connect", "top_transfers", "top_scorers", "linem_up"),
    "world-cup": ("top_transfers", "top_scorers", "linem_up"),
    "serie-a": ("club_connect", "top_transfers", "top_scorers", "linem_up"),
    "bundesliga": ("club_connect", "top_transfers", "top_scorers", "linem_up"),
    "ligue-1": ("club_connect", "top_transfers", "top_scorers", "linem_up"),
}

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

# Deterministic ordered list of all 27 curated EN/ES route pairs (54 canonical URLs)
PROMOTED_LEAGUE_MODE_PAIRS = [
    {
        "league_slug": league_slug,
        "game_id": game_id,
        "slug_en": PROMOTED_MODES_BY_ID[game_id]["slug_en"],
        "slug_es": PROMOTED_MODES_BY_ID[game_id]["slug_es"],
        "en_path": f"/leagues/{league_slug}/{PROMOTED_MODES_BY_ID[game_id]['slug_en']}/",
        "es_path": f"/es/ligas/{league_slug}/{PROMOTED_MODES_BY_ID[game_id]['slug_es']}/",
    }
    for league_slug in FLAGSHIP_LEAGUES
    for game_id in PROMOTED_LEAGUE_MODES[league_slug]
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
        },
    },
}


def get_promoted_league_mode_href(league_slug, game_id, is_es=False):
    """Return canonical static path if (league_slug, game_id) is promoted, else None."""
    entry = PROMOTED_ROUTE_MAP.get((league_slug, game_id))
    if not entry:
        return None
    return entry["es_path"] if is_es else entry["en_path"]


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


def _read_pack_total(root_dir, league_slug, game_id):
    return _read_pack_manifest_meta(root_dir, league_slug, game_id)["total"]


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
        peak_years = " & ".join(t.replace("FIFA World Cup ", "") for t, _ in peak_entries)
        enriched["peak"] = {
            "season": peak_years,
            "scorers": peak_names,
            "clubs": peak_nations,
            "goals": peak_goals,
        }
        enriched["latest"] = {
            "season": latest_entry["selected_target"],
            "scorers": latest_top["player_name"],
            "clubs": latest_top["nationality"],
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
        enriched["wc_linem"] = wc_linem

    return enriched


def _mode_unit(league_slug, mode, is_es):
    if league_slug == "world-cup":
        wc_units = {
            "top_transfers": ("tableros de selecciones", "national transfer boards"),
            "top_scorers": ("ediciones mundialistas", "World Cup tournaments"),
            "linem_up": ("partidos mundialistas", "World Cup match lineups"),
        }
        if mode["game_id"] in wc_units:
            return wc_units[mode["game_id"]][0 if is_es else 1]
    return mode["unit_es"] if is_es else mode["unit_en"]


def _build_mode_record_table(root_dir, league_slug, game_id, records, is_es):
    """Build verified Transfermarkt record table (title, headers, rows) for <article>."""
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    award = lmeta["award_es"] if is_es else lmeta["award_en"]
    prep_es = lmeta["prep_es"]

    if game_id == "top_scorers":
        if league_slug == "world-cup":
            wc_scorers = records.get("wc_scorers", [])
            title = (
                "Archivo Verificado de Botas de Oro del Mundial (1998–2022)"
                if is_es
                else "Verified World Cup Golden Boot Archive (1998–2022)"
            )
            headers = (
                ("Torneo", "Bota de Oro", "Selección", "Goles (PJ)")
                if is_es
                else ("Tournament", "Golden Boot Leader", "Nation", "Goals (Apps)")
            )
            rows = []
            for entry in wc_scorers:
                top = entry["scorers"][0]
                t_label = entry["selected_target"].replace(
                    "FIFA World Cup ", "Mundial " if is_es else "World Cup "
                )
                rows.append(
                    (
                        t_label,
                        top["player_name"],
                        top.get("nationality") or top.get("club_name", ""),
                        f"{top['goals']} ({top.get('appearances', '–')})",
                    )
                )
            return title, headers, rows

        puzzles = _load_pack_puzzles(root_dir, league_slug, "top_scorers")
        title = (
            f"Líderes Verificados de {award} {prep_es} {lname} (Transfermarkt)"
            if is_es
            else f"Verified {lname} {award} Season Leaders (Transfermarkt)"
        )
        headers = (
            ("Temporada", "Líder Goleador", "Club", "Goles (PJ)")
            if is_es
            else ("Season", "Top Scorer", "Club", "Goals (Apps)")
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
                "Récords Verificados de Traspasos por Selección Mundialista"
                if is_es
                else "Verified Record Transfers by World Cup Nation"
            )
            headers = (
                ("Selección", "Jugador Récord", "Traspaso", "Coste (€)", "Año")
                if is_es
                else ("Nation", "Record Player", "Transfer Path", "Fee (€)", "Year")
            )
            # Prefer champion nations first, then highest-fee distinct nations
            champ_rows = records.get("champion_transfer_rows") or []
            rows = []
            seen_nations = set()
            for r in champ_rows[:8]:
                nation = r["nation"]
                seen_nations.add(nation)
                rows.append(
                    (
                        nation,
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
                    rows.append(
                        (
                            nation,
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
            f"Fichajes Récord Verificados por Club {prep_es} {lname}"
            if is_es
            else f"Verified {lname} Club Record Transfers (Transfermarkt)"
        )
        headers = (
            ("Club", "Fichaje Récord", "Procedencia", "Coste (€)", "Año")
            if is_es
            else ("Club", "Record Signing", "From Club", "Fee (€)", "Year")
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
            f"Rangos de Fichajes Verificados en Conexión de Clubes {prep_es} {lname}"
            if is_es
            else f"Verified {lname} Club Connect Signing Ranges (Transfermarkt)"
        )
        headers = (
            ("Club", "Pista #1 (Menor)", "Pista #5 (Mayor)", "Rango de Años")
            if is_es
            else ("Club", "Clue #1 (Lowest)", "Clue #5 (Highest)", "Year Span")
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
        return title, headers, rows

    # linem_up
    if league_slug == "world-cup":
        wc_linem = records.get("wc_linem", [])
        title = (
            "Partidos Clásicos Verificados en Once Inicial del Mundial (2006–2022)"
            if is_es
            else "Verified World Cup Classic Lineups Archive (2006–2022)"
        )
        headers = (
            ("Año", "Ronda", "Partido", "Marcador", "Estadio")
            if is_es
            else ("Year", "Round", "Fixture", "Score", "Venue")
        )
        rows = [
            (
                str(m["season"]),
                m.get("round", ""),
                f"{m['home_club_name']} vs {m['away_club_name']}",
                f"{m['home_club_score']}–{m['away_club_score']}",
                m.get("stadium", ""),
            )
            for m in wc_linem[:8]
        ]
        return title, headers, rows

    puzzles = _load_pack_puzzles(root_dir, league_slug, "linem_up")
    title = (
        f"Alineaciones Históricas Verificadas {prep_es} {lname} (Transfermarkt)"
        if is_es
        else f"Verified {lname} Historic Match Lineups (Transfermarkt)"
    )
    headers = (
        ("Fecha", "Partido", "Marcador", "Formaciones")
        if is_es
        else ("Date", "Fixture", "Score", "Formations")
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
        rows.append(
            (
                str(pdata.get("date", "")),
                clash,
                f"{pdata.get('home_club_score', 0)}–{pdata.get('away_club_score', 0)}",
                f"{pdata.get('home_club_formation', '–')} vs {pdata.get('away_club_formation', '–')}",
            )
        )
        if len(rows) >= 8:
            break
    return title, headers, rows


def _build_title_and_desc(league_slug, mode, pack_total, is_es):
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    lshort = lmeta["short_es"] if is_es else lmeta["short_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    prep_es = lmeta["prep_es"]

    if is_es:
        title = f"{lname} {mname} – Quiz de Fútbol | Playmaker"
        if len(title) > 65:
            title = f"{lshort} {mname} – Trivia Fútbol | Playmaker"
        if len(title) > 65:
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
                    f"Juega gratis a Máximos Goleadores {prep_es} {lname}: {pack_total} temporadas "
                    "verificadas en Transfermarkt. Adivina el Top 10 con 6 vidas."
                ),
                "linem_up": (
                    f"Juega gratis a Once Inicial {prep_es} {lname}: {pack_total} alineaciones clásicas "
                    "verificadas. Deduce los 6 titulares ocultos por dorsal y posición."
                ),
            }
        desc = desc_templates[mode["game_id"]]
    else:
        title = f"{lname} {mname} – Football Quiz | Playmaker"
        if len(title) > 65:
            title = f"{lshort} {mname} Quiz | Playmaker"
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


def _build_faqs(league_slug, mode, records, table_rows, pack_total, lives_label, is_es):
    """Build 4 competition-specific, mode-specific FAQs with zero shared boilerplate templates."""
    lmeta = LEAGUE_META[league_slug]
    award = lmeta["award_es"] if is_es else lmeta["award_en"]
    gid = mode["game_id"]
    peak = records["peak"]
    latest = records["latest"]
    top_tr = records["top_transfer"]
    sample_match = records["sample_match"]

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
            }
            return en_map[league_slug]

        if gid == "top_scorers":
            en_map = {
                "premier-league": [
                    (
                        "Which seasons are included in Premier League Top Scorers?",
                        f"This English archive covers {pack_total} consecutive Premier League seasons ({lmeta['era_en']}), from {row_last[0]} through {row0[0]}, each requiring the verified {award} Top 10.",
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
                        f"You can play {pack_total} verified Spanish campaigns ({lmeta['era_en']}), tracking every {award} Top 10 leaderboard from {row_last[0]} up to {row0[0]}.",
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
                        f"This European pack includes {pack_total} complete Champions League seasons ({lmeta['era_en']}), from {row_last[0]} through {row0[0]}, verified via Transfermarkt.",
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
                        f"Playmaker's Calcio archive spans {pack_total} consecutive Serie A seasons ({lmeta['era_en']}), covering every {award} Top 10 from {row_last[0]} to {row0[0]}.",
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
                        f"Germany's pack features {pack_total} verified Bundesliga seasons ({lmeta['era_en']}), covering every {award} Top 10 leaderboard from {row_last[0]} through {row0[0]}.",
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
                        f"This French edition tracks {pack_total} verified Ligue 1 seasons ({lmeta['era_en']}), from {row_last[0]} through {row0[0]}, using official Transfermarkt totals.",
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
        }
        return es_map[league_slug]

    if gid == "top_scorers":
        es_map = {
            "premier-league": [
                (
                    "¿Qué temporadas abarca Máximos Goleadores de la Premier League?",
                    f"El archivo inglés recorre {pack_total} campañas seguidas ({lmeta['era_es']}), desde {row_last[0]} hasta {row0[0]}, con el Top 10 oficial de la {award}.",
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
                    f"Puedes jugar {pack_total} temporadas españolas verificadas ({lmeta['era_es']}), repasando cada tabla del {award} desde {row_last[0]} hasta {row0[0]}.",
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
                    f"El paquete europeo reúne {pack_total} campañas completas ({lmeta['era_es']}), desde {row_last[0]} hasta {row0[0]}, verificadas con registros de Transfermarkt.",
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
                    f"El archivo del Calcio abarca {pack_total} campañas consecutivas ({lmeta['era_es']}), con cada Top 10 verificado del {award} desde {row_last[0]} hasta {row0[0]}.",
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
                    f"El paquete alemán cubre {pack_total} temporadas verificadas ({lmeta['era_es']}), siguiendo cada Top 10 de la {award} desde {row_last[0]} hasta {row0[0]}.",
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
                    f"La edición francesa reúne {pack_total} campañas verificadas ({lmeta['era_es']}), desde {row_last[0]} hasta {row0[0]}, con datos oficiales de Transfermarkt.",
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
                    ("Identifica el club inglés del tablero", f"Consulta cuál de los {pack_total} clubes de la Premier League lidera hoy la lista de sus 10 compras récord en euros."),
                    ("Nombra fichajes récord de Inglaterra", f"Elige jugadores verificados del mercado inglés en el desplegable para destapar cada puesto antes de agotar tus {lives_label}."),
                    ("Aprovecha pistas de coste y año", "Si dudas entre incorporaciones recientes o clásicas de la Premier, revela el importe o el año y supera el paquete sin alterar tu racha diaria."),
                ],
                "la-liga": [
                    ("Revisa el equipo español destacado", f"Observa qué institución de LaLiga abre el tablero entre los {pack_total} {unit} compilados con registros oficiales."),
                    ("Completa el top 10 de traspasos ibéricos", f"Escribe apellidos de fichajes permanentes en España y bloquea cada casilla del ranking disponiendo de {lives_label}."),
                    ("Apóyate en pistas del mercado español", "Destapa la temporada o cifra en euros cuando queden huecos difíciles y avanza por los tableros de LaLiga a tu ritmo."),
                ],
                "champions-league": [
                    ("Reconoce al gigante europeo en pantalla", f"Comprueba qué club habitual de la Champions League encabeza este reto dentro de los {pack_total} {unit} continentales."),
                    ("Acierta estrellas del escaparate UEFA", f"Selecciona contrataciones récord de clubes europeos en el buscador para cubrir los diez escalones con {lives_label} de margen."),
                    ("Desbloquea pistas europeas clave", "Consulta el año de llegada o el desembolso en euros para cerrar los puestos bajos y enlazar más tableros continentales."),
                ],
                "world-cup": [
                    ("Detecta la selección mundialista activa", f"Fíjate en la bandera y el país asignado entre los {pack_total} {unit} de futbolistas nacidos en selecciones de Copa del Mundo."),
                    ("Enumera los diez traspasos récord del país", f"Introduce internacionales del país elegido en el autocompletado y rellena los diez peldaños con {lives_label}."),
                    ("Usa pistas de año e importe en euros", "Revela la campaña o el valor de Transfermarkt en puestos complicados para completar la gira mundialista sin tocar la racha global."),
                ],
                "serie-a": [
                    ("Ubica el histórico club del Calcio", f"Verifica qué escuadra italiana protagoniza el ranking entre los {pack_total} {unit} documentados de la Serie A."),
                    ("Destapa compras emblemáticas italianas", f"Ingresa nombres de fichajes permanentes del Calcio y ocupa cada plaza del top 10 cuidando tus {lives_label}."),
                    ("Recurre a pistas de época y tarifa", "Abre el dato de año o precio en euros para resolver compras de los 2000 o actuales y sumar tableros de Serie A."),
                ],
                "bundesliga": [
                    ("Comprueba el club alemán del desafío", f"Mira qué entidad de la Bundesliga aparece arriba dentro de los {pack_total} {unit} germanos del archivo."),
                    ("Anota los diez fichajes más caros", f"Busca futbolistas contratados de forma permanente en Alemania y completa la tabla de diez puestos con {lives_label}."),
                    ("Activa pistas de precio o temporada", "Desvela el importe exacto en euros o el curso del fichaje cuando se resista un hueco y continúa por la colección alemana."),
                ],
                "ligue-1": [
                    ("Lee el club francés asignado", f"Identifica qué equipo galo preside la clasificación entre los {pack_total} {unit} verificados de la Ligue 1."),
                    ("Rellena el podio de compras francesas", f"Teclea fichajes definitivos del campeonato francés en la lista interactiva hasta cerrar diez casillas con {lives_label}."),
                    ("Consulta pistas del mercado galo", "Pide el año del traspaso o la suma en euros en los últimos espacios y recorre los tableros de Ligue 1 sin presión diaria."),
                ],
            },
            "top_scorers": {
                "premier-league": [
                    ("Sitúa la campaña inglesa en juego", f"Comprueba qué curso de la Premier League ({era}) se disputa entre las {pack_total} {unit} del archivo británico."),
                    ("Acierta los diez artilleros del curso", f"Selecciona delanteros y mediapuntas de esa campaña en el desplegable para cubrir cada registro goleador con {lives_label}."),
                    ("Pide pistas de bandera o partidos", f"Cuando falte un goleador secundario de {award}, destapa su nacionalidad o sus encuentros disputados para sellar el tablero."),
                ],
                "la-liga": [
                    ("Localiza la temporada española del reto", f"Observa el curso de LaLiga ({era}) que encabeza la tabla dentro de las {pack_total} {unit} del paquete."),
                    ("Nombra a los diez máximos realizadores", f"Introduce atacantes destacados de esa campaña española y desbloquea los diez puestos del {award} con {lives_label}."),
                    ("Usa pistas de país o apariciones", "Revela la selección o el número de partidos jugados en las plazas más bajas para resolver cada temporada de LaLiga."),
                ],
                "champions-league": [
                    ("Identifica la edición europea activa", f"Revisa qué campaña de la Champions League ({era}) aparece arriba entre las {pack_total} {unit} continentales."),
                    ("Destapa los diez cañoneros de Europa", f"Elige goleadores de fase de grupos y eliminatorias UEFA en el buscador antes de perder tus {lives_label}."),
                    ("Abre pistas de nacionalidad y duelos", "Aprovecha la pista de país o partidos jugados en los empates del tramo bajo y recorre las ediciones europeas."),
                ],
                "world-cup": [
                    ("Verifica el Mundial en pantalla", f"Comprueba qué torneo de la Copa del Mundo ({era}) encabeza el desafío entre las {pack_total} {unit} disponibles."),
                    ("Enumera los artilleros del campeonato", f"Escribe futbolistas que brillaron en ese Mundial y asegura los diez renglones de la {award} con {lives_label}."),
                    ("Desbloquea pistas de selección o partidos", "Consulta el país o los encuentros disputados si se atasca un goleador de fase de grupos y completa la serie mundialista."),
                ],
                "serie-a": [
                    ("Reconoce el curso italiano asignado", f"Fíjate en la campaña de la Serie A ({era}) correspondiente a estas {pack_total} {unit} del Calcio."),
                    ("Completa la tabla del Capocannoniere", f"Teclea arietes y extremos del fútbol italiano en el autocompletado para llenar las diez marcas con {lives_label}."),
                    ("Consulta pistas de origen o presencias", "Activa la pista de nacionalidad o partidos jugados en las posiciones finales y suma temporadas resueltas del Calcio."),
                ],
                "bundesliga": [
                    ("Revisa la temporada alemana del tablero", f"Observa qué curso de la Bundesliga ({era}) figura en el encabezado de las {pack_total} {unit} germanas."),
                    ("Acierta el top 10 de artilleros germanos", f"Busca goleadores de esa campaña alemana y bloquea cada casilla del {award} administrando tus {lives_label}."),
                    ("Pide pistas de país o encuentros", "Destapa la bandera o el total de partidos cuando queden goleadores sorpresa y recorre la historia goleadora alemana."),
                ],
                "ligue-1": [
                    ("Ubica la campaña francesa en curso", f"Comprueba qué año de la Ligue 1 ({era}) se juega dentro de las {pack_total} {unit} del archivo galo."),
                    ("Rellena los diez goleadores de Francia", f"Selecciona atacantes del campeonato francés en la lista interactiva hasta completar los diez registros con {lives_label}."),
                    ("Usa pistas de nacionalidad o minutos", "Revela el país o los partidos disputados en los huecos exigentes para dominar el paquete completo de Ligue 1."),
                ],
            },
            "club_connect": {
                "premier-league": [
                    ("Analiza el primer fichaje en Inglaterra", f"Observa la pista inicial del club de Premier League ({pack_total} {unit}) con importe en euros y ventana de traspaso."),
                    ("Conecta las compras con un club inglés", f"Deduce qué entidad británica firmó al jugador mostrado y acierta antes de consumir tus {lives_label}."),
                    ("Escala hasta la quinta pista récord", "Cada fallo añade un fichaje más caro del mismo club; aprovecha el salto de precio para cerrar todos los retos ingleses."),
                ],
                "la-liga": [
                    ("Examina el fichaje de apertura español", f"Revisa el club de origen, año y coste del primer jugador entre los {pack_total} {unit} verificados de LaLiga."),
                    ("Identifica al comprador de LaLiga", f"Selecciona el equipo español que completó esa operación permanente cuidando tus {lives_label} disponibles."),
                    ("Interpreta la curva de gasto en España", "Las pistas sucesivas suben hasta el fichaje estrella del club; enlaza esa progresión para superar el archivo español."),
                ],
                "champions-league": [
                    ("Lee la primera pista de traspaso europeo", f"Estudia el coste y la fecha del jugador inicial dentro de los {pack_total} {unit} de clubes de Champions League."),
                    ("Adivina el club comprador de Europa", f"Elige la escuadra continental que fichó a esa cadena de futbolistas manteniendo a salvo tus {lives_label}."),
                    ("Cruza las cinco compras progresivas", "Cada nueva pista desvela un traspaso de mayor calibre UEFA hasta llegar al récord del club comprador."),
                ],
                "serie-a": [
                    ("Inspecciona la primera pista del Calcio", f"Comprueba el precio en euros y el año del fichaje inicial entre los {pack_total} {unit} de la Serie A."),
                    ("Nombra el club italiano comprador", f"Introduce el equipo del Calcio que reunió a los jugadores mostrados disponiendo de {lives_label}."),
                    ("Sigue la escalera de costes italianos", "Si fallas un intento aparece un fichaje más costoso del mismo club para guiarte hasta la respuesta exacta."),
                ],
                "bundesliga": [
                    ("Revisa el traspaso inicial en Alemania", f"Observa la primera ficha de mercado entre los {pack_total} {unit} de clubes de la Bundesliga."),
                    ("Descubre el destino alemán correcto", f"Selecciona el club germano que firmó al futbolista listado antes de agotar tus {lives_label}."),
                    ("Aprovecha las pistas crecientes en euros", "Las cinco pistas avanzan de fichajes modestos al récord del club; úsalas para completar los tableros alemanes."),
                ],
                "ligue-1": [
                    ("Observa la pista de salida en Francia", f"Mira el año, club vendedor y tarifa del primer jugador en los {pack_total} {unit} de la Ligue 1."),
                    ("Acierta el club francés comprador", f"Elige la entidad gala que ejecutó esas contrataciones permanentes sin exceder tus {lives_label}."),
                    ("Conecta hasta el fichaje cumbre galo", "Cada pista adicional revela una operación mayor del mismo club para ayudarte a resolver el paquete francés."),
                ],
            },
            "linem_up": {
                "premier-league": [
                    ("Estudia el clásico inglés sobre el césped", f"Examina la fecha, el dibujo táctico y los dorsales visibles en uno de los {pack_total} {unit} de Premier League."),
                    ("Completa los once titulares británicos", f"Toca las posiciones vacías del campo y elige cada titular real del partido gestionando tus {lives_label}."),
                    ("Combina dorsales, banderas e iniciales", "Usa las pistas de posición y nacionalidad en defensas o mediocentros para despejar el archivo inglés al completo."),
                ],
                "la-liga": [
                    ("Analiza el choque español en la pizarra", f"Revisa el esquema, los números de camiseta y los titulares revelados entre los {pack_total} {unit} de LaLiga."),
                    ("Rellena la alineación oficial de LaLiga", f"Pulsa sobre cada demarcación pendiente e introduce al futbolista que salió de inicio con {lives_label}."),
                    ("Apóyate en banderas y pistas tácticas", "Las nacionalidades y el dorsal del lateral o pivote te permiten descifrar partidos clásicos españoles sin fallar."),
                ],
                "champions-league": [
                    ("Observa la noche europea y su esquema", f"Identifica el rival, la formación y los dorsales mostrados en estos {pack_total} {unit} de Champions League."),
                    ("Reconstruye el once titular continental", f"Selecciona cada puesto vacío del terreno de juego y nombra al jugador del acta UEFA con {lives_label}."),
                    ("Resuelve el bloque medio con pistas", "Cruza el año de la eliminatoria con la bandera del futbolista para completar los partidos europeos pendientes."),
                ],
                "world-cup": [
                    ("Revisa la cita mundialista en el campo", f"Mira el año del torneo, la formación y los dorsales visibles en los {pack_total} {unit} de Copa del Mundo."),
                    ("Nombra a los once internacionales", f"Haz clic en cada posición vacía del esquema y selecciona al titular oficial del partido FIFA con {lives_label}."),
                    ("Usa el dorsal y el torneo como brújula", "Recuerda la numeración fija del 1 al 23 en Mundiales y utiliza las pistas de iniciales en los puestos más reñidos."),
                ],
                "serie-a": [
                    ("Inspecciona el dibujo táctico italiano", f"Comprueba si el partido del Calcio usa línea de tres o cuatro y revisa los dorsales entre los {pack_total} {unit}."),
                    ("Coloca cada titular de la Serie A", f"Toca las fichas vacías del once y escoge al futbolista correcto del encuentro italiano con {lives_label}."),
                    ("Aprovecha pistas de dorsal y bandera", "En duelos italianos, cruzar el dorsal alto con la nacionalidad desbloquea al instante carrileros y centrales."),
                ],
                "bundesliga": [
                    ("Evalúa el esquema alemán del encuentro", f"Observa el marcador, la fecha y los dorsales visibles dentro de los {pack_total} {unit} de la Bundesliga."),
                    ("Completa el once inicial germano", f"Selecciona cada posición libre en la cancha y escribe al titular verificado manteniendo tus {lives_label}."),
                    ("Descifra mediocampistas con pistas", "Combina la era del derbi alemán con la bandera del jugador para cerrar todo el paquete de alineaciones germanas."),
                ],
                "ligue-1": [
                    ("Examina el duelo francés sobre el tablero", f"Fíjate en la formación, la temporada y los dorsales juveniles entre los {pack_total} {unit} de la Ligue 1."),
                    ("Rellena los once titulares galos", f"Pulsa cada demarcación vacía y busca al jugador del acta oficial francesa con {lives_label} disponibles."),
                    ("Usa pistas de nacionalidad francófona", "Identifica dorsales de cantera superiores al 30 y banderas africanas o sudamericanas para completar cada clásico francés."),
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
                    ("Spot the Featured English Club", f"Check which Premier League side headlines today's 10-slot record signings board across {pack_total} {unit}."),
                    ("Lock In English Transfer Records", f"Search verified permanent signings in Euros (€) and place them on the board while protecting your {lives_label}."),
                    ("Leverage Fee & Year Clues", "Reveal the transfer fee or signing year on tricky slots and sweep the Premier League pack without risking your daily streak."),
                ],
                "la-liga": [
                    ("Check the Spanish Club Prompt", f"Inspect which La Liga team opens the leaderboard out of {pack_total} {unit} built from verified records."),
                    ("Fill the Top 10 Spanish Arrivals", f"Type marquee permanent signings from Spanish football into the autocomplete before exhausting your {lives_label}."),
                    ("Use Era & Euro Fee Hints", "Unlock signing-year or fee clues on deep-cut slots to clear La Liga boards at your own pace."),
                ],
                "champions-league": [
                    ("Identify the European Giant", f"See which Champions League heavyweight anchors this 10-man transfer chart within {pack_total} {unit}."),
                    ("Name Continental Record Signings", f"Select high-profile European club purchases from the dropdown and secure all ten ranks with {lives_label}."),
                    ("Unlock Continental Transfer Clues", "Reveal the arrival year or exact Euro fee when stuck on lower ranks and move smoothly across Europe's elite boards."),
                ],
                "world-cup": [
                    ("Check the Featured World Cup Nation", f"Look at the national flag and country prompt across {pack_total} {unit} tracking record transfers by nationality."),
                    ("Name the Nation's Ten Priciest Moves", f"Pick internationals from that country in the search box to fill all ten Euro-ranked slots with {lives_label}."),
                    ("Reveal Transfer Year or Fee Hints", "Use year and Euro-value hints on lower slots to finish the World Cup tour without touching your global streak."),
                ],
                "serie-a": [
                    ("Read the Featured Calcio Club", f"Note which Italian side leads the top-10 signings table inside this {pack_total}-board Serie A archive."),
                    ("Enter Verified Italian Record Buys", f"Match permanent Serie A acquisitions from the dropdown to each slot while guarding your {lives_label}."),
                    ("Tap Into Calcio Fee & Year Hints", "Open fee or season hints to bridge classic 2000s splurges and modern arrivals across the Serie A pack."),
                ],
                "bundesliga": [
                    ("Note the German Club on Deck", f"Identify which Bundesliga club heads this transfer ranking from the {pack_total} {unit} in the German pack."),
                    ("Place Ten Permanent German Signings", f"Select verified Bundesliga arrivals from the picker and complete every tier with {lives_label}."),
                    ("Check Fee & Season Clues", "Reveal exact Euro fees or transfer seasons on tough lower slots to work cleanly through all Bundesliga boards."),
                ],
                "ligue-1": [
                    ("Spot the French Club Headline", f"Check which Ligue 1 club tops this 10-player signings list across {pack_total} {unit} from France."),
                    ("Complete the French Transfer List", f"Pick permanent Ligue 1 signings from the dropdown to fill all ten slots inside your {lives_label}."),
                    ("Use Ligue 1 Fee & Year Clues", "Unmask the transfer year or Euro fee on tight lower ranks to clear the French archive independently of daily mode."),
                ],
            },
            "top_scorers": {
                "premier-league": [
                    ("Check the English Scoring Season", f"See which Premier League campaign ({era}) is featured across {pack_total} {unit} in the English pack."),
                    ("Name All Ten English Goalscorers", f"Pick strikers and wingers from that campaign via autocomplete to fill the {award} table within {lives_label}."),
                    ("Unlock Flag or Appearance Clues", "Reveal a player's nationality or appearance count on lower slots to finish every Premier League season board."),
                ],
                "la-liga": [
                    ("Review the La Liga Campaign Year", f"Look at the Spanish season header ({era}) inside this collection of {pack_total} {unit}."),
                    ("Fill the Ten-Man Pichichi Chart", f"Enter prolific La Liga attackers from that season and lock each goal tally before spending your {lives_label}."),
                    ("Use Country & Match Count Hints", "Open nationality or games-played clues on mid-table sharpshooters to complete the full La Liga pack."),
                ],
                "champions-league": [
                    ("Identify the European Campaign", f"Check which Champions League edition ({era}) leads the board across {pack_total} {unit}."),
                    ("Name Ten Continental Marksmen", f"Select UEFA group-stage and knockout scorers from the search box while keeping your {lives_label} intact."),
                    ("Reveal Nation or Appearance Hints", "Use nationality and match-count clues to separate tied European scorers and sweep the continental archive."),
                ],
                "world-cup": [
                    ("Check the World Cup Edition", f"Note which FIFA World Cup tournament ({era}) opens the chart across all {pack_total} {unit}."),
                    ("List the Tournament's Top Ten Scorers", f"Type standout international finishers from that finals tournament and fill all ten {award} slots with {lives_label}."),
                    ("Use Nation & Games-Played Clues", "Reveal the scorer's country or appearances to crack group-stage ties and clear every World Cup edition."),
                ],
                "serie-a": [
                    ("Spot the Featured Serie A Season", f"Inspect the Calcio season year ({era}) drawn from {pack_total} {unit} of Italian scoring data."),
                    ("Complete the Capocannoniere Top 10", f"Choose verified Italian-league forwards from the dropdown to unlock every scoring rank using {lives_label}."),
                    ("Tap Nationality & Appearance Clues", "Unlock country or appearance hints on lower slots to finish every Serie A scoring table."),
                ],
                "bundesliga": [
                    ("Read the Bundesliga Season Header", f"Check which German campaign ({era}) is active among the {pack_total} {unit} in this pack."),
                    ("Name Ten Bundesliga Goalscorers", f"Select clinical German-league finishers in the picker to lock all ten {award} spots with {lives_label}."),
                    ("Reveal Flag or Games Hints", "Use nationality or appearance clues when a surprise breakout forward holds slots #7–#10."),
                ],
                "ligue-1": [
                    ("Note the Ligue 1 Season Prompt", f"See which French campaign ({era}) headlines the scoring list across {pack_total} {unit}."),
                    ("Fill the French Top-10 Scorers", f"Enter verified Ligue 1 attackers from the search bar to complete the chart before losing your {lives_label}."),
                    ("Unlock Nation & Match Clues", "Reveal country or appearance hints on stubborn lower slots to conquer the full French scoring pack."),
                ],
            },
            "club_connect": {
                "premier-league": [
                    ("Inspect the Opening English Signing", f"Review Clue #1's transfer fee, year, and selling club from {pack_total} {unit} across Premier League teams."),
                    ("Guess the Buying English Club", f"Identify which Premier League side signed the player shown and submit your pick within {lives_label}."),
                    ("Climb the Five-Clue Fee Ladder", "Each miss unveils a pricier permanent signing by the same club—use the fee ramp to solve every English board."),
                ],
                "la-liga": [
                    ("Read Clue #1 From Spanish Transfers", f"Check the lowest-fee opening player, transfer year, and origin club across {pack_total} {unit} in La Liga."),
                    ("Name the Spanish Buying Club", f"Select the La Liga club behind that transfer record while protecting your {lives_label}."),
                    ("Connect Escalating Euro Signings", "Additional clues step up toward the club's marquee signing, narrowing down the exact Spanish destination."),
                ],
                "champions-league": [
                    ("Examine the First European Clue", f"Study the opening player's fee and transfer window across {pack_total} {unit} of Champions League regulars."),
                    ("Pick the Continental Buying Club", f"Match the shared buyer among Europe's top clubs before running out of your {lives_label}."),
                    ("Trace the Five-Signing Escalation", "Each extra clue jumps to a bigger UEFA-era purchase by the same club until the club identity clicks."),
                ],
                "serie-a": [
                    ("Check the Opening Calcio Transfer", f"Look at the starter clue's selling club, fee, and year within {pack_total} {unit} of Serie A clubs."),
                    ("Identify the Italian Buyer", f"Enter the Serie A club that completed these permanent acquisitions inside your {lives_label}."),
                    ("Use Rising Calcio Fee Clues", "Subsequent clues reveal costlier signings from the same Italian side to lock in the right answer."),
                ],
                "bundesliga": [
                    ("Study Clue #1 From German Deals", f"Inspect the opening signing's fee, season, and former club inside {pack_total} {unit} of Bundesliga clubs."),
                    ("Select the German Buying Side", f"Choose the Bundesliga team that signed every player in the chain while preserving your {lives_label}."),
                    ("Follow the Five-Tier Fee Ramp", "Missed guesses unlock progressively higher-fee German signings from that club to guide your final call."),
                ],
                "ligue-1": [
                    ("Review the First French Transfer Clue", f"Check the opening signing's cost, year, and prior club across {pack_total} {unit} in Ligue 1."),
                    ("Guess the Buying French Club", f"Pick the Ligue 1 club linking all five transfers before exhausting your {lives_label}."),
                    ("Link Five Rising French Signings", "Each clue climbs toward the club's headline fee so you can clear the full Ligue 1 club archive."),
                ],
            },
            "linem_up": {
                "premier-league": [
                    ("Survey the English Classic Pitch", f"Study the tactical shape, shirt numbers, and visible starters in one of {pack_total} {unit} from England."),
                    ("Fill Every Missing English Starter", f"Tap an empty pitch slot and choose the verified Premier League starter from the list within {lives_label}."),
                    ("Cross-Check Numbers & Flags", "Pair shirt numbers with nationality hints on full-backs and holding midfielders to clear the English archive."),
                ],
                "la-liga": [
                    ("Read the Spanish Match Formation", f"Inspect the fixture year, tactical layout, and visible squad numbers across {pack_total} {unit} in La Liga."),
                    ("Complete the Official Spanish XI", f"Click open positions on the pitch and select each real starter from the match sheet with {lives_label}."),
                    ("Use Squad Numbers & Flag Clues", "Combine Spanish-club shirt numbers with nationality hints to nail tricky wingers and center-backs."),
                ],
                "champions-league": [
                    ("Study the European Knockout Shape", f"Examine the opponent, formation, and displayed shirt numbers inside {pack_total} {unit} of Champions League classics."),
                    ("Rebuild the UEFA Starting Eleven", f"Select empty pitch positions and lock in each verified starter before spending your {lives_label}."),
                    ("Crack Midfield Slots With Clues", "Match the tournament year against player nationalities and initials to finish Europe's greatest nights."),
                ],
                "world-cup": [
                    ("Inspect the World Cup Match Sheet", f"Check the tournament year, formation, and 1–23 shirt numbers across {pack_total} {unit} of World Cup epics."),
                    ("Name All Eleven Internationals", f"Tap each vacant spot on the pitch and pick the official FIFA starter using your {lives_label}."),
                    ("Use Tournament Numbers & Initials", "Classic 1–11 tournament numbering plus initial hints make tough knockout-round defenders solvable."),
                ],
                "serie-a": [
                    ("Analyze the Italian Tactical Setup", f"Spot whether the Calcio clash features a back three or back four across {pack_total} {unit} of Serie A matches."),
                    ("Fill the Serie A Starting Lineup", f"Click vacant pitch markers and enter every verified starter while safeguarding your {lives_label}."),
                    ("Pair Calcio Numbers & Nationalities", "High Italian shirt numbers paired with nationality clues quickly reveal wing-backs and playmakers."),
                ],
                "bundesliga": [
                    ("Check the German Derby Formation", f"Review the match scoreline, shape, and visible shirt numbers across {pack_total} {unit} in Germany."),
                    ("Complete the Bundesliga Starting XI", f"Select open pitch slots and name each official starter from the match record with {lives_label}."),
                    ("Solve Deep Slots With Flag Hints", "Combine the fixture season with nationality hints to fill midfield pivots and sweep the German pack."),
                ],
                "ligue-1": [
                    ("Inspect the French Classic Setup", f"Look at the formation, season, and academy shirt numbers in this pack of {pack_total} {unit} from France."),
                    ("Place All Eleven Ligue 1 Starters", f"Tap empty positions on the pitch and pick each verified starter inside your {lives_label}."),
                    ("Use Francophone Flag & Number Clues", "Squad numbers above #30 and African or South American flags quickly unlock breakout Ligue 1 starters."),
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


def _build_verified_factoids(root_dir, league_slug, game_id, records, is_es):
    """Build 4 league-and-mode-specific verified Transfermarkt historical factoids strictly from pack JSONs and records."""
    lmeta = LEAGUE_META[league_slug]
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
            t0 = transfers[0]
            board_tops.append(
                (float(t0.get("transfer_fee") or 0), board_name, t0["player_name"], t0.get("from_club_name", ""), t0.get("to_club_name", ""), str(t0.get("transfer_date", ""))[:4])
            )
            if len(transfers) >= 10:
                t9 = transfers[9]
                board_tenths.append(
                    (float(t9.get("transfer_fee") or 0), board_name, t9["player_name"], str(t9.get("transfer_date", ""))[:4])
                )
            for t in transfers:
                fee = float(t.get("transfer_fee") or 0)
                yr = str(t.get("transfer_date", ""))[:4]
                if yr.isdigit():
                    years.append(int(yr))
                frm = t.get("from_club_name", "")
                if frm:
                    sellers[frm] = sellers.get(frm, 0) + 1
                all_deals.append((fee, board_name, t["player_name"], frm, t.get("to_club_name", ""), yr))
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
                "world-cup": "Récords Verificados por Selección Mundialista",
                "serie-a": "Referencias Históricas del Mercado del Calcio",
                "bundesliga": "Marcas Verificadas de Fichajes en Alemania",
                "ligue-1": "Registros Destacados del Mercado Francés",
            }
            es_top_labels = {
                "premier-league": "Cima financiera en Inglaterra",
                "la-liga": "Techo histórico en España",
                "champions-league": "Operaciones cumbre en Europa",
                "world-cup": "Picos mundialistas por país",
                "serie-a": "Máximas inversiones del Calcio",
                "bundesliga": "Fichajes cumbre en Alemania",
                "ligue-1": "Récords del mercado galo",
            }
            es_tenth_labels = {
                "premier-league": "Barrera #10 inglesa",
                "la-liga": "Corte #10 ibérico",
                "champions-league": "Umbral #10 europeo",
                "world-cup": "Listón #10 internacional",
                "serie-a": "Filtro #10 italiano",
                "bundesliga": "Exigencia #10 germana",
                "ligue-1": "Límite #10 francés",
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
                "world-cup": "World Cup Nation Transfer Landmarks",
                "serie-a": "Serie A Historic Transfer Benchmarks",
                "bundesliga": "Bundesliga Verified Signing Milestones",
                "ligue-1": "Ligue 1 Transfer Record Highlights",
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
                if cn:
                    club_appearances[cn] = club_appearances.get(cn, 0) + 1
            if len(sc) >= 10:
                cand = (int(sc[9].get("goals") or 0), lbl, sc[9]["player_name"], sc[9].get("club_name") or sc[9].get("nationality", ""))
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
                factoids.append(
                    f"Reincidentes del {award} en {lname}: {top_rep}."
                )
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
                factoids.append(
                    f"Clubes protagonistas en {lname}: {top_clubs_sc[0][0]} ({top_clubs_sc[0][1]} entradas) y {top_clubs_sc[1][0]} ({top_clubs_sc[1][1]}) lideran las {len(entries)} temporadas ({total_rows} registros)."
                )
        else:
            heading_map = {
                "premier-league": "Verified Premier League Golden Boot Benchmarks",
                "la-liga": "La Liga Pichichi Archive Highlights",
                "champions-league": "Champions League Scoring Milestones",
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
                factoids.append(
                    f"Multi-time {lname} {award} leaders: {top_rep}."
                )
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
                highest_anchor = (hi_f, club, hi["player_name"], hi.get("from_club_name", ""), str(hi.get("transfer_date", ""))[:4])
            yrs = [int(str(pl.get("transfer_date", ""))[:4]) for pl in sp if str(pl.get("transfer_date", ""))[:4].isdigit()]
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
                "serie-a": "Referencias de Fichajes en Conexión del Calcio",
                "bundesliga": "Datos de Traspasos en Clubes de Bundesliga",
                "ligue-1": "Tendencias de Fichajes en Clubes de Ligue 1",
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
                second_f = f" y {sorted_feeders[1][0]} ({sorted_feeders[1][1]})" if len(sorted_feeders) >= 2 else ""
                factoids.append(
                    f"Clubes proveedores clave en {lname}: {top_feeder[0]} ({top_feeder[1]}){second_f} alimentan las {total_clues} pistas repartidas en {len(club_names)} equipos."
                )
        else:
            heading_map = {
                "premier-league": "Premier League Club Connect Benchmarks",
                "la-liga": "La Liga Club Connect Market Notes",
                "champions-league": "Champions League Club Connect Highlights",
                "serie-a": "Serie A Club Connect Transfer Notes",
                "bundesliga": "Bundesliga Club Connect Benchmarks",
                "ligue-1": "Ligue 1 Club Connect Archive Notes",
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
                second_f = f" and {sorted_feeders[1][0]} ({sorted_feeders[1][1]})" if len(sorted_feeders) >= 2 else ""
                factoids.append(
                    f"Recurring selling clubs in {lname}: {top_feeder[0]} ({top_feeder[1]}){second_f} appear most across {total_clues} verified clues covering {len(club_names)} clubs."
                )
        return heading_map.get(league_slug, f"{lname} Club Connect Facts"), factoids

    # linem_up
    if league_slug == "world-cup":
        raw_matches = records.get("wc_linem") or []
    else:
        raw_matches = [p.get("data", {}) for p in _load_pack_puzzles(root_dir, league_slug, "linem_up")]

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
        hs = int(m.get("home_club_score") or 0)
        as_ = int(m.get("away_club_score") or 0)
        d_str = str(m.get("date") or m.get("season") or "")
        clash = m.get("clash_name") or f"{hc} vs {ac}"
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
        if widest_margin and widest_margin[1] != (highest_goal_match[1] if highest_goal_match else ""):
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
            second_fm = f" y {sorted_forms[1][0]} ({sorted_forms[1][1]})" if len(sorted_forms) >= 2 else ""
            factoids.append(
                f"Esquemas dominantes en {lname}: {top_form[0]} ({top_form[1]} onces){second_fm} marcan la pizarra táctica."
            )
        if top_club:
            second_cl = f" y {sorted_clubs[1][0]} ({sorted_clubs[1][1]})" if len(sorted_clubs) >= 2 else ""
            factoids.append(
                f"Equipos más frecuentes en {lname}: {top_club[0]} ({top_club[1]} partidos){second_cl} encabezan el archivo."
            )
    else:
        heading_map = {
            "premier-league": "Premier League Classic Lineup Highlights",
            "la-liga": "La Liga Historic XI Archive Notes",
            "champions-league": "Champions League Classic Lineup Benchmarks",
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
        if widest_margin and widest_margin[1] != (highest_goal_match[1] if highest_goal_match else ""):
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
            second_fm = f" and {sorted_forms[1][0]} ({sorted_forms[1][1]})" if len(sorted_forms) >= 2 else ""
            factoids.append(
                f"Most common tactical shapes in {lname}: {top_form[0]} ({top_form[1]} XIs){second_fm} lead the match sheets."
            )
        if top_club:
            second_cl = f" and {sorted_clubs[1][0]} ({sorted_clubs[1][1]})" if len(sorted_clubs) >= 2 else ""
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
):
    league_slug = entry["league_slug"]
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    gid = mode["game_id"]
    prep_es = lmeta["prep_es"]
    unit = _mode_unit(league_slug, mode, is_es=is_es)
    hub_href = lmeta["hub_es"] if is_es else lmeta["hub_en"]
    guide_href = mode["guide_es"] if is_es else mode["guide_en"]
    base_game_href = f"/es/games/{gid}.html" if is_es else f"/games/{gid}.html"
    tactics = lmeta["tactics_es"][gid] if is_es else lmeta["tactics_en"][gid]

    peak = records["peak"]
    latest = records["latest"]
    top_tr = records["top_transfer"]
    linem_count = records["linem_count"]
    sample_match = records["sample_match"]

    # League-specific editorial intro frames to avoid boilerplate 5-gram overlap
    if is_es:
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
                f"<strong>{html_lib.escape(peak['scorers'])}</strong> marca <strong>{peak['goals']} goles</strong> "
                f"({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> lidera el mercado en "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']}) y "
                f"hay <strong>{linem_count} clásicos galos</strong> como {html_lib.escape(sample_match)}."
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
                f"<strong>{html_lib.escape(peak['scorers'])}</strong> holds the <strong>{peak['goals']}-goal</strong> "
                f"standard ({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), "
                f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> headlines transfers at "
                f"<strong>{html_lib.escape(top_tr['fee_str'])}</strong> ({html_lib.escape(top_tr['to_club'])}, {top_tr['year']}), "
                f"and <strong>{linem_count} French classics</strong> include {html_lib.escape(sample_match)}."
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
    record_table_html = (
        '                <div class="space-y-2.5 pt-1">\n'
        '                    <h3 id="transfermarkt-records-heading" class="font-headline text-base uppercase italic text-on-background tracking-wide">\n'
        f"                        {html_lib.escape(table_title)}\n"
        "                    </h3>\n"
        '                    <div class="overflow-x-auto rounded-xl border border-white/10 bg-black/20 px-3 py-2">\n'
        '                        <table aria-labelledby="transfermarkt-records-heading" class="w-full text-left text-xs font-mono text-on-surface-variant">\n'
        '                            <thead class="border-b border-white/10">\n'
        "                                <tr>\n"
        f"{thead_cells}\n"
        "                                </tr>\n"
        "                            </thead>\n"
        '                            <tbody class="divide-y divide-white/5">\n'
        + "\n".join(tbody_rows)
        + "\n                            </tbody>\n"
        "                        </table>\n"
        "                    </div>\n"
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


def _render_howto_faq(entry, mode, pack_total, lives_label, faqs, howto, is_es):
    league_slug = entry["league_slug"]
    lmeta = LEAGUE_META[league_slug]
    lname = lmeta["name_es"] if is_es else lmeta["name_en"]
    mname = mode["name_es"] if is_es else mode["name_en"]
    unit = _mode_unit(league_slug, mode, is_es=is_es)
    era = lmeta["era_es"] if is_es else lmeta["era_en"]

    if is_es:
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


def _strip_self_league_suggestion_link(html_text, current_path):
    """Remove self-link matching current_path inside inherited .fa-suggestions-leagues strip."""

    def _clean_strip(match):
        open_tag, inner, close_tag = match.group(1), match.group(2), match.group(3)
        # Remove the self-link anchor and one adjacent middot separator
        anchor_pat = (
            rf'<a\b[^>]*\bhref="{re.escape(current_path)}"[^>]*>.*?</a>'
        )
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
    is_es = lang == "es"
    league_slug = entry["league_slug"]
    game_id = entry["game_id"]
    mode = PROMOTED_MODES_BY_ID[game_id]
    lmeta = LEAGUE_META[league_slug]
    resolved_date = resolve_date_modified(date_modified)

    if league_slug == "world-cup":
        records = _load_world_cup_enriched_records(root_dir, records)

    games_by_id = {g["id"]: g for g in games}
    game_meta = games_by_id.get(game_id, {})
    lives_label = format_lives_label(game_meta, lang=lang)
    pack_meta = _read_pack_manifest_meta(root_dir, league_slug, game_id)
    pack_total = pack_meta["total"]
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
    table_title, table_headers, table_rows = _build_mode_record_table(
        root_dir=root_dir,
        league_slug=league_slug,
        game_id=game_id,
        records=records,
        is_es=is_es,
    )
    faqs = _build_faqs(league_slug, mode, records, table_rows, pack_total, lives_label, is_es=is_es)
    seo_metadata = load_seo_metadata(root_dir=root_dir)
    howto = _build_howto(entry, mode, pack_total, lives_label, lang, seo_metadata)

    # 1. Rewrite relative asset & sibling links, strip self-link in .fa-suggestions-leagues, replace route prefetcher, strip daily data and day-nav anchors
    html_text = _rewrite_relative_paths(html_text, is_es=is_es)
    html_text = _strip_self_league_suggestion_link(
        html_text, current_path=es_path if is_es else en_path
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
    """Generate all 54 curated playable League x Mode static pages (27 EN + 27 ES)."""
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

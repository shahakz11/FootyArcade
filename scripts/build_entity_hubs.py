#!/usr/bin/env python3
"""
scripts/build_entity_hubs.py — Curated Bilingual Club & Nation Entity Hubs Generator
====================================================================================
Deterministically builds 68 static HTML pages (34 EN + 34 ES) from Playmaker's
verified Transfermarkt & Wikidata datasets:

  4 Parent Directory Indexes:
    - /clubs/ & /es/clubes/
    - /nations/ & /es/selecciones/

  16 Global Club Hubs (/clubs/<slug>/ & /es/clubes/<slug>/):
    - real-madrid, barcelona, arsenal, manchester-united,
      liverpool, bayern-munich, ac-milan, juventus,
      chelsea, manchester-city, paris-saint-germain, inter-milan,
      atletico-madrid, borussia-dortmund, tottenham-hotspur, ajax

  16 National Team Hubs (/nations/<slug>/ & /es/selecciones/<es-slug>/):
    - brazil/brasil, france/francia, england/inglaterra, germany/alemania,
      argentina/argentina, uruguay/uruguay, spain/espana, italy/italia,
      mexico/mexico, colombia/colombia, usa/estados-unidos, portugal/portugal,
      netherlands/paises-bajos, croatia/croacia, belgium/belgica, morocco/marruecos
"""

from __future__ import annotations

import csv
import glob
import html as html_lib
import json
import os
import sys
from collections import defaultdict

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT_DIR not in sys.path:
    sys.path.insert(0, _ROOT_DIR)

from scripts.build_geo_surfaces import accent_hue_from_hex
from scripts.i18n_es import (
    translate_nationality_es,
    translate_passport_tier_es,
    translate_position_es,
)
from scripts.i18n_pt import (
    translate_nationality_pt,
    translate_passport_tier_pt,
    translate_position_pt,
)
from scripts.jsonld_graph import (
    SITE_URL,
    build_article_node,
    build_collection_page_graph,
    resolve_date_modified,
)
from scripts.video_copy_i18n import format_competition_name


def _esc(val):
    return html_lib.escape(str(val), quote=True)


def _resolve_entity_og_image_url(og_image_slug, lang):
    """Returns localized OG image URL if the PNG exists on disk, else falls back to default-{lang}.png."""
    rel = f"assets/og/{og_image_slug}-{lang}.png"
    if os.path.isfile(os.path.join(_ROOT_DIR, rel)):
        return f"{SITE_URL}/{rel}"
    fallback = f"assets/og/default-{lang}.png"
    if os.path.isfile(os.path.join(_ROOT_DIR, fallback)):
        return f"{SITE_URL}/{fallback}"
    return f"{SITE_URL}/assets/og/default-en.png"


CLUB_HUB_CONFIGS = [
    {
        "entity_type": "club",
        "slug": "real-madrid",
        "en_path": "/clubs/real-madrid/",
        "es_path": "/es/clubes/real-madrid/",
        "name_en": "Real Madrid",
        "name_es": "Real Madrid",
        "transfer_club": "Real Madrid",
        "passport_club": "Real Madrid",
        "linem_club": "Real Madrid",
        "legends_club": "Real Madrid",
        "all_clubs_name": "Real Madrid",
        "league_slug": "la-liga",
        "league_en": "La Liga",
        "league_es": "LaLiga",
        "league_en_path": "/leagues/la-liga/",
        "league_es_path": "/es/ligas/la-liga/",
        "country_en": "Spain",
        "country_es": "España",
        "wikidata_url": "https://www.wikidata.org/entity/Q8682",
        "accent": "#f59e0b",
        "icon": "military_tech",
        "blurb_en": (
            "Explore Real Madrid's verified Transfermarkt record signings, Passport FC nationality "
            "stamps, historic Champions League and Clásico starting XIs, and multi-club legends."
        ),
        "blurb_es": (
            "Explora los fichajes récord verificados del Real Madrid en Transfermarkt, sellos de "
            "Pasaporte FC, onces históricos de Champions y Clásicos, y leyendas del club."
        ),
        "tactics_en": (
            "Real Madrid's Transfermarkt ledger combines Galáctico-era milestones with modern "
            "€100M+ arrivals such as Jude Bellingham, Eden Hazard, and Gareth Bale. Remember that "
            "all fees in Top Transfers are normalized to Euros (€) and exclude loan moves, while "
            "Passport FC rewards deep recall of Brazilian, French, Croatian, and rare one-player "
            "unicorn internationals since 1990."
        ),
        "tactics_es": (
            "El historial del Real Madrid en Transfermarkt une hitos de la era galáctica con "
            "fichajes modernos superiores a €100M como Jude Bellingham, Eden Hazard y Gareth Bale. "
            "Recuerda que Top Fichajes unifica los importes en euros (€) sin cesiones, mientras "
            "Pasaporte FC premia recordar internacionales brasileños, franceses, croatas y "
            "unicornios únicos desde 1990."
        ),
    },
    {
        "entity_type": "club",
        "slug": "barcelona",
        "en_path": "/clubs/barcelona/",
        "es_path": "/es/clubes/barcelona/",
        "name_en": "Barcelona",
        "name_es": "Barcelona",
        "transfer_club": "Barcelona",
        "passport_club": "Barcelona",
        "linem_club": "FC Barcelona",
        "legends_club": "Barcelona",
        "all_clubs_name": "Barcelona",
        "league_slug": "la-liga",
        "league_en": "La Liga",
        "league_es": "LaLiga",
        "league_en_path": "/leagues/la-liga/",
        "league_es_path": "/es/ligas/la-liga/",
        "country_en": "Spain",
        "country_es": "España",
        "wikidata_url": "https://www.wikidata.org/entity/Q7156",
        "accent": "#a855f7",
        "icon": "sports_soccer",
        "blurb_en": (
            "Drill FC Barcelona's Transfermarkt record signings, La Masia and international "
            "Passport FC stamps, iconic Champions League lineups, and verified club legends."
        ),
        "blurb_es": (
            "Domina los fichajes récord del FC Barcelona en Transfermarkt, sellos internacionales "
            "de Pasaporte FC, onces legendarios de Champions League y leyendas verificadas."
        ),
        "tactics_en": (
            "Barcelona's Top Transfers table is anchored by the post-2017 reinvestment wave "
            "(Philippe Coutinho, Ousmane Dembélé, Antoine Griezmann) alongside marquee forwards "
            "like Neymar, Luis Suárez, and Zlatan Ibrahimović. In This & That and Player Chain, "
            "remember the rich Ajax–Barcelona and Premier League–Barcelona career bridges."
        ),
        "tactics_es": (
            "El tablero de Top Fichajes del Barcelona se apoya en la oleada posterior a 2017 "
            "(Philippe Coutinho, Ousmane Dembélé, Antoine Griezmann) junto a delanteros como "
            "Neymar, Luis Suárez y Zlatan Ibrahimović. En Esto y Aquello y Cadena de Jugadores, "
            "aprovecha los puentes históricos entre Ajax, Premier League y el Camp Nou."
        ),
    },
    {
        "entity_type": "club",
        "slug": "arsenal",
        "en_path": "/clubs/arsenal/",
        "es_path": "/es/clubes/arsenal/",
        "name_en": "Arsenal",
        "name_es": "Arsenal",
        "transfer_club": "Arsenal",
        "passport_club": "Arsenal",
        "linem_club": "Arsenal FC",
        "legends_club": "Arsenal",
        "all_clubs_name": "Arsenal",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "wikidata_url": "https://www.wikidata.org/entity/Q9617",
        "accent": "#fb7185",
        "icon": "shield",
        "blurb_en": (
            "Review Arsenal's verified Premier League record fees in Euros, Passport FC stamps "
            "from Invincibles to modern stars, iconic starting XIs, and multi-club legends."
        ),
        "blurb_es": (
            "Consulta los fichajes récord del Arsenal en euros, sellos de Pasaporte FC desde los "
            "Invencibles hasta hoy, onces clásicos de la Premier League y leyendas del club."
        ),
        "tactics_en": (
            "Arsenal's Transfermarkt record table is dominated by modern €50M–€117M additions "
            "led by Declan Rice, Nicolas Pépé, Kai Havertz, and Pierre-Emerick Aubameyang, while "
            "Passport FC taps deeply into the Arsène Wenger French-core era and rare single-player "
            "stamps such as Chile (Alexis Sánchez) or Gabon."
        ),
        "tactics_es": (
            "La tabla de fichajes récord del Arsenal la lideran incorporaciones modernas de "
            "€50M a €117M encabezadas por Declan Rice, Nicolas Pépé, Kai Havertz y Aubameyang, "
            "mientras Pasaporte FC aprovecha la gran colonia francesa de la era Wenger y sellos "
            "únicos como Chile (Alexis Sánchez) o Gabón."
        ),
    },
    {
        "entity_type": "club",
        "slug": "manchester-united",
        "en_path": "/clubs/manchester-united/",
        "es_path": "/es/clubes/manchester-united/",
        "name_en": "Manchester United",
        "name_es": "Manchester United",
        "transfer_club": "Manchester United",
        "passport_club": "Manchester United",
        "linem_club": "Manchester United",
        "legends_club": "Manchester United",
        "all_clubs_name": "Manchester United",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "wikidata_url": "https://www.wikidata.org/entity/Q18656",
        "accent": "#fb7185",
        "icon": "stadium",
        "blurb_en": (
            "Check Manchester United's verified Transfermarkt fee records, Passport FC nationality "
            "stamps, historic Premier League and Champions League lineups, and club legends."
        ),
        "blurb_es": (
            "Explora los récords de fichajes del Manchester United en Transfermarkt, sellos de "
            "Pasaporte FC, alineaciones clásicas de Premier y Champions, y leyendas de Old Trafford."
        ),
        "tactics_en": (
            "Manchester United's top-ten transfer ledger is tightly clustered between €70M and "
            "€105M (Paul Pogba, Antony, Harry Maguire, Jadon Sancho, Romelu Lukaku), making Euro "
            "conversion accuracy critical. In Lin'em Up and Played With, recall the 1999, 2008, "
            "and post-2013 squads spanning English, Portuguese, Dutch, and Argentine stars."
        ),
        "tactics_es": (
            "El top 10 de fichajes del Manchester United se concentra entre €70M y €105M "
            "(Paul Pogba, Antony, Harry Maguire, Jadon Sancho, Romelu Lukaku), haciendo clave "
            "dominar las cifras en euros. En Once Inicial y Jugó Con, repasa las plantillas de "
            "1999, 2008 y la última década con figuras inglesas, portuguesas y argentinas."
        ),
    },
    {
        "entity_type": "club",
        "slug": "liverpool",
        "en_path": "/clubs/liverpool/",
        "es_path": "/es/clubes/liverpool/",
        "name_en": "Liverpool",
        "name_es": "Liverpool",
        "transfer_club": "Liverpool",
        "passport_club": "Liverpool",
        "linem_club": "Liverpool FC",
        "legends_club": "Liverpool",
        "all_clubs_name": "Liverpool",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "wikidata_url": "https://www.wikidata.org/entity/Q1130849",
        "accent": "#0ea5e9",
        "icon": "emoji_events",
        "blurb_en": (
            "Master Liverpool's Transfermarkt record signings updated to June 2026, Passport FC "
            "stamps, European night starting XIs, and multi-club career chains."
        ),
        "blurb_es": (
            "Domina los fichajes récord del Liverpool actualizados a junio de 2026, sellos de "
            "Pasaporte FC, onces de noches europeas y cadenas de trayectoria en Anfield."
        ),
        "tactics_en": (
            "Updated to June 2026, Liverpool's Transfermarkt ledger reflects major recent arrivals "
            "alongside foundational signings like Darwin Núñez, Virgil van Dijk, Dominik Szoboszlai, "
            "and Alisson. In Player Chain and This & That, remember Liverpool's recurring transfer "
            "corridors from Southampton, RB Leipzig, Roma, and Porto."
        ),
        "tactics_es": (
            "Actualizado a junio de 2026, el archivo del Liverpool combina grandes llegadas "
            "recientes con fichajes clave como Darwin Núñez, Virgil van Dijk, Dominik Szoboszlai "
            "y Alisson. En Cadena de Jugadores y Esto y Aquello, recuerda los corredores clásicos "
            "desde Southampton, RB Leipzig, Roma y Oporto."
        ),
    },
    {
        "entity_type": "club",
        "slug": "bayern-munich",
        "en_path": "/clubs/bayern-munich/",
        "es_path": "/es/clubes/bayern-munich/",
        "name_en": "Bayern Munich",
        "name_es": "Bayern Munich",
        "transfer_club": "Bayern Munich",
        "passport_club": "Bayern Munich",
        "linem_club": "Bayern Munich",
        "legends_club": "Bayern Munich",
        "all_clubs_name": "Bayern Munich",
        "league_slug": "bundesliga",
        "league_en": "Bundesliga",
        "league_es": "Bundesliga",
        "league_en_path": "/leagues/bundesliga/",
        "league_es_path": "/es/ligas/bundesliga/",
        "country_en": "Germany",
        "country_es": "Alemania",
        "wikidata_url": "https://www.wikidata.org/entity/Q15789",
        "accent": "#fb7185",
        "icon": "bolt",
        "blurb_en": (
            "Explore Bayern Munich's Bundesliga-leading Transfermarkt signings, Passport FC stamps, "
            "50+ verified Lin'em Up classics, and German and European club legends."
        ),
        "blurb_es": (
            "Explora los fichajes récord del Bayern Munich en la Bundesliga, sellos de Pasaporte "
            "FC, más de 50 clásicos en Once Inicial y leyendas alemanas y europeas."
        ),
        "tactics_en": (
            "Bayern Munich sets the Bundesliga transfer ceiling—from Harry Kane and Lucas Hernández "
            "to Matthijs de Ligt, Michael Olise, and João Palhinha—while simultaneously anchoring "
            "dozens of Champions League and Der Klassiker lineups in Lin'em Up. Watch for players "
            "who bridged Borussia Dortmund, Juventus, or Barcelona with Munich."
        ),
        "tactics_es": (
            "El Bayern Munich marca el techo económico de la Bundesliga —desde Harry Kane y Lucas "
            "Hernández hasta Matthijs de Ligt, Michael Olise y João Palhinha— y protagoniza "
            "decenas de clásicos europeos y Der Klassiker en Once Inicial. Presta atención a los "
            "puentes con Borussia Dortmund, Juventus y Barcelona."
        ),
    },
    {
        "entity_type": "club",
        "slug": "ac-milan",
        "en_path": "/clubs/ac-milan/",
        "es_path": "/es/clubes/ac-milan/",
        "name_en": "AC Milan",
        "name_es": "AC Milan",
        "transfer_club": "AC Milan",
        "passport_club": "AC Milan",
        "linem_club": "AC Milan",
        "legends_club": "AC Milan",
        "all_clubs_name": "AC Milan",
        "league_slug": "serie-a",
        "league_en": "Serie A",
        "league_es": "Serie A",
        "league_en_path": "/leagues/serie-a/",
        "league_es_path": "/es/ligas/serie-a/",
        "country_en": "Italy",
        "country_es": "Italia",
        "wikidata_url": "https://www.wikidata.org/entity/Q1543",
        "accent": "#10b981",
        "icon": "workspace_premium",
        "blurb_en": (
            "Study AC Milan's Transfermarkt record fees across Serie A eras, Passport FC stamps, "
            "iconic European Cup and Serie A lineups, and San Siro legends."
        ),
        "blurb_es": (
            "Repasa los fichajes récord del AC Milan en Transfermarkt a lo largo de la Serie A, "
            "sellos de Pasaporte FC, alineaciones europeas míticas y leyendas de San Siro."
        ),
        "tactics_en": (
            "AC Milan's Top Transfers board uniquely spans two eras: classic early-2000s fees "
            "(Rui Costa, Filippo Inzaghi, Alessandro Nesta) sit right alongside modern €35M–€50M "
            "signings (Rafael Leão, Leonardo Bonucci, Lucas Paquetá). In This & That and Player "
            "Chain, remember stars who wore both AC Milan and Inter or Juventus shirts."
        ),
        "tactics_es": (
            "El tablero de Top Fichajes del AC Milan mezcla dos épocas: compras clásicas de "
            "principios de los 2000 (Rui Costa, Filippo Inzaghi, Alessandro Nesta) conviven con "
            "fichajes modernos de €35M a €50M (Rafael Leão, Leonardo Bonucci, Lucas Paquetá). "
            "Recuerda además a las estrellas que compartieron AC Milan, Inter y Juventus."
        ),
    },
    {
        "entity_type": "club",
        "slug": "juventus",
        "en_path": "/clubs/juventus/",
        "es_path": "/es/clubes/juventus/",
        "name_en": "Juventus",
        "name_es": "Juventus",
        "transfer_club": "Juventus",
        "passport_club": "Juventus",
        "linem_club": "Juventus FC",
        "legends_club": "Juventus",
        "all_clubs_name": "Juventus",
        "league_slug": "serie-a",
        "league_en": "Serie A",
        "league_es": "Serie A",
        "league_en_path": "/leagues/serie-a/",
        "league_es_path": "/es/ligas/serie-a/",
        "country_en": "Italy",
        "country_es": "Italia",
        "wikidata_url": "https://www.wikidata.org/entity/Q1422",
        "accent": "#0ea5e9",
        "icon": "stars",
        "blurb_en": (
            "Explore Juventus's Serie A record transfers (Cristiano Ronaldo, Gonzalo Higuaín, "
            "Dušan Vlahović), Passport FC stamps, historic lineups, and Turin legends."
        ),
        "blurb_es": (
            "Explora los fichajes récord de la Juventus en Serie A (Cristiano Ronaldo, Gonzalo "
            "Higuaín, Dušan Vlahović), sellos de Pasaporte FC, onces históricos y leyendas."
        ),
        "tactics_en": (
            "Juventus holds the all-time Serie A incoming transfer benchmark via Cristiano Ronaldo "
            "and Gonzalo Higuaín, backed by Matthijs de Ligt, Dušan Vlahović, and classic 2001 "
            "blockbusters Gianluigi Buffon and Pavel Nedvěd. Juventus's deep French, Argentine, "
            "and Brazilian alumni also unlock tough This & That intersections."
        ),
        "tactics_es": (
            "La Juventus posee el récord histórico de llegadas de la Serie A con Cristiano Ronaldo "
            "y Gonzalo Higuaín, escoltados por Matthijs de Ligt, Dušan Vlahović y leyendas de 2001 "
            "como Gianluigi Buffon y Pavel Nedvěd. Su gran historia de figuras francesas, "
            "argentinas y brasileñas resuelve cruces clave en Esto y Aquello."
        ),
    },
    {
        "entity_type": "club",
        "slug": "chelsea",
        "wikidata_url": "https://www.wikidata.org/entity/Q9616",
        "en_path": "/clubs/chelsea/",
        "es_path": "/es/clubes/chelsea/",
        "name_en": "Chelsea",
        "name_es": "Chelsea",
        "transfer_club": "Chelsea",
        "passport_club": "Chelsea",
        "linem_club": "Chelsea FC",
        "legends_club": "Chelsea",
        "all_clubs_name": "Chelsea",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "accent": "#0ea5e9",
        "icon": "shield",
        "blurb_en": (
            "Master Chelsea's Transfermarkt record signings (Enzo Fernández, Moisés Caicedo, "
            "Romelu Lukaku), Passport FC stamps, Champions League lineups, and Stamford Bridge legends."
        ),
        "blurb_es": (
            "Domina los fichajes récord del Chelsea en Transfermarkt (Enzo Fernández, Moisés "
            "Caicedo, Romelu Lukaku), sellos de Pasaporte FC, onces de Champions y leyendas."
        ),
        "tactics_en": (
            "Chelsea owns two of the Premier League's highest Euro-normalized fees (Enzo Fernández "
            "and Moisés Caicedo) alongside Romelu Lukaku, Kai Havertz, and Kepa Arrizabalaga. "
            "In This & That and Player Chain, Chelsea's deep alumni links with Arsenal, Real "
            "Madrid, Inter Milan, and AC Milan unlock tough multi-club intersections."
        ),
        "tactics_es": (
            "El Chelsea posee dos de los fichajes más altos de la Premier League en euros "
            "(Enzo Fernández y Moisés Caicedo) junto a Romelu Lukaku, Kai Havertz y Kepa. En "
            "Esto y Aquello y Cadena de Jugadores, sus puentes con Arsenal, Real Madrid, Inter "
            "y AC Milan resuelven los cruces más exigentes."
        ),
    },
    {
        "entity_type": "club",
        "slug": "manchester-city",
        "wikidata_url": "https://www.wikidata.org/entity/Q50602",
        "en_path": "/clubs/manchester-city/",
        "es_path": "/es/clubes/manchester-city/",
        "name_en": "Manchester City",
        "name_es": "Manchester City",
        "transfer_club": "Manchester City",
        "passport_club": "Manchester City",
        "linem_club": "Manchester City",
        "legends_club": "Manchester City",
        "all_clubs_name": "Manchester City",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "accent": "#06b6d4",
        "icon": "workspace_premium",
        "blurb_en": (
            "Explore Manchester City's verified Transfermarkt signings, Passport FC nationality "
            "stamps, treble-era Champions League lineups, and Etihad legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Manchester City en Transfermarkt, sellos de "
            "Pasaporte FC, alineaciones campeonas de Champions y leyendas del Etihad."
        ),
        "tactics_en": (
            "Manchester City's Top Transfers board is anchored by Jack Grealish, Joško Gvardiol, "
            "Kevin De Bruyne, Rodri, and Erling Haaland's €60M release-clause fee—often lower "
            "than casual fans guess. Watch for City's frequent career corridors with Arsenal, "
            "Chelsea, Barcelona, and Bayern Munich."
        ),
        "tactics_es": (
            "El ranking de fichajes del Manchester City lo encabezan Jack Grealish, Joško Gvardiol, "
            "Kevin De Bruyne, Rodri y la cláusula de €60M de Erling Haaland, menor de lo que "
            "muchos suponen. Aprovecha sus conexiones con Arsenal, Chelsea, Barcelona y Bayern."
        ),
    },
    {
        "entity_type": "club",
        "slug": "paris-saint-germain",
        "wikidata_url": "https://www.wikidata.org/entity/Q483020",
        "en_path": "/clubs/paris-saint-germain/",
        "es_path": "/es/clubes/paris-saint-germain/",
        "name_en": "Paris Saint-Germain",
        "name_es": "Paris Saint-Germain",
        "transfer_club": "Paris Saint-Germain",
        "passport_club": "Paris Saint-Germain",
        "linem_club": "Paris Saint-Germain",
        "legends_club": "Paris Saint-Germain",
        "all_clubs_name": "Paris Saint-Germain",
        "league_slug": "ligue-1",
        "league_en": "Ligue 1",
        "league_es": "Ligue 1",
        "league_en_path": "/leagues/ligue-1/",
        "league_es_path": "/es/ligas/ligue-1/",
        "country_en": "France",
        "country_es": "Francia",
        "accent": "#a855f7",
        "icon": "stars",
        "blurb_en": (
            "Drill Paris Saint-Germain's world-record Transfermarkt fees (Neymar, Kylian Mbappé), "
            "Passport FC stamps, Ligue 1 and Champions League lineups, and Paris legends."
        ),
        "blurb_es": (
            "Repasa los fichajes récord mundiales del Paris Saint-Germain (Neymar, Kylian Mbappé), "
            "sellos de Pasaporte FC, onces de Ligue 1 y Champions, y leyendas parisinas."
        ),
        "tactics_en": (
            "Paris Saint-Germain holds the top two permanent transfer fees in world football "
            "(Neymar €222.0M and Kylian Mbappé €180.0M in 2018), followed by Randal Kolo Muani, "
            "Achraf Hakimi, and Edinson Cavani. PSG's Brazilian, Argentine, and Italian alumni "
            "are goldmines for Ligue 1–Serie A and Ligue 1–LaLiga intersections."
        ),
        "tactics_es": (
            "El Paris Saint-Germain posee los dos fichajes más caros de la historia del fútbol "
            "(Neymar €222.0M y Kylian Mbappé €180.0M en 2018), seguidos por Randal Kolo Muani, "
            "Achraf Hakimi y Edinson Cavani. Sus figuras brasileñas, argentinas e italianas "
            "desbloquean cruces clave entre Ligue 1, Serie A y LaLiga."
        ),
    },
    {
        "entity_type": "club",
        "slug": "inter-milan",
        "wikidata_url": "https://www.wikidata.org/entity/Q631",
        "en_path": "/clubs/inter-milan/",
        "es_path": "/es/clubes/inter-milan/",
        "name_en": "Inter Milan",
        "name_es": "Inter de Milán",
        "transfer_club": "Inter",
        "passport_club": "Inter",
        "linem_club": "Inter Milan",
        "legends_club": "Inter",
        "all_clubs_name": "Inter",
        "league_slug": "serie-a",
        "league_en": "Serie A",
        "league_es": "Serie A",
        "league_en_path": "/leagues/serie-a/",
        "league_es_path": "/es/ligas/serie-a/",
        "country_en": "Italy",
        "country_es": "Italia",
        "accent": "#0ea5e9",
        "icon": "stadium",
        "blurb_en": (
            "Explore Inter Milan's verified Transfermarkt signings (Romelu Lukaku, Christian "
            "Vieri, Achraf Hakimi), Passport FC stamps, iconic Serie A lineups, and Nerazzurri legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Inter de Milán (Romelu Lukaku, Christian Vieri, "
            "Achraf Hakimi), sellos de Pasaporte FC, onces clásicos y leyendas nerazzurri."
        ),
        "tactics_en": (
            "Inter Milan's Top Transfers table pairs modern moves like Romelu Lukaku, Achraf "
            "Hakimi, and Nicolò Barella with turn-of-the-century Serie A blockbusters Christian "
            "Vieri and Hernán Crespo. Inter's deep Argentine, Brazilian, and Dutch traditions "
            "also power tough Passport FC and This & That boards."
        ),
        "tactics_es": (
            "El historial de fichajes del Inter de Milán une movimientos modernos como Romelu "
            "Lukaku, Achraf Hakimi y Nicolò Barella con bombas de cambio de siglo como Christian "
            "Vieri y Hernán Crespo. Su enorme tradición argentina, brasileña y neerlandesa "
            "resuelve los tableros más complejos de Pasaporte FC."
        ),
    },
    {
        "entity_type": "club",
        "slug": "atletico-madrid",
        "wikidata_url": "https://www.wikidata.org/entity/Q8701",
        "en_path": "/clubs/atletico-madrid/",
        "es_path": "/es/clubes/atletico-madrid/",
        "name_en": "Atletico Madrid",
        "name_es": "Atlético de Madrid",
        "transfer_club": "Atletico Madrid",
        "passport_club": "Atletico Madrid",
        "linem_club": "Atlético de Madrid",
        "legends_club": "Atletico Madrid",
        "all_clubs_name": "Atletico Madrid",
        "league_slug": "la-liga",
        "league_en": "La Liga",
        "league_es": "LaLiga",
        "league_en_path": "/leagues/la-liga/",
        "league_es_path": "/es/ligas/la-liga/",
        "country_en": "Spain",
        "country_es": "España",
        "accent": "#fb7185",
        "icon": "military_tech",
        "blurb_en": (
            "Review Atletico Madrid's Transfermarkt record signings (João Félix, Julián Álvarez, "
            "Thomas Lemar), Passport FC stamps, Champions League lineups, and Rojiblanco legends."
        ),
        "blurb_es": (
            "Repasa los fichajes récord del Atlético de Madrid (João Félix, Julián Álvarez, "
            "Thomas Lemar), sellos de Pasaporte FC, onces de Champions y leyendas rojiblancas."
        ),
        "tactics_en": (
            "Atletico Madrid's transfer ledger is topped by João Félix (€127.2M), Julián Álvarez, "
            "Thomas Lemar, and Diego Costa's return from Chelsea. Remember the frequent striker "
            "and goalkeeper bridges between Atletico, Chelsea, Barcelona, and Premier League clubs."
        ),
        "tactics_es": (
            "El archivo de fichajes del Atlético de Madrid lo lideran João Félix (€127.2M), "
            "Julián Álvarez, Thomas Lemar y el regreso de Diego Costa. Recuerda los constantes "
            "puentes de delanteros y porteros entre el Atlético, Chelsea, Barcelona y la Premier."
        ),
    },
    {
        "entity_type": "club",
        "slug": "borussia-dortmund",
        "wikidata_url": "https://www.wikidata.org/entity/Q41420",
        "en_path": "/clubs/borussia-dortmund/",
        "es_path": "/es/clubes/borussia-dortmund/",
        "name_en": "Borussia Dortmund",
        "name_es": "Borussia Dortmund",
        "transfer_club": "Borussia Dortmund",
        "passport_club": "Borussia Dortmund",
        "linem_club": "Borussia Dortmund",
        "legends_club": "Borussia Dortmund",
        "all_clubs_name": "Borussia Dortmund",
        "league_slug": "bundesliga",
        "league_en": "Bundesliga",
        "league_es": "Bundesliga",
        "league_en_path": "/leagues/bundesliga/",
        "league_es_path": "/es/ligas/bundesliga/",
        "country_en": "Germany",
        "country_es": "Alemania",
        "accent": "#f59e0b",
        "icon": "bolt",
        "blurb_en": (
            "Master Borussia Dortmund's Transfermarkt signings, elite talent pipeline, Passport FC "
            "stamps, Der Klassiker starting XIs, and Signal Iduna Park legends."
        ),
        "blurb_es": (
            "Domina los fichajes del Borussia Dortmund en Transfermarkt, su cantera de estrellas, "
            "sellos de Pasaporte FC, onces de Der Klassiker y leyendas del Westfalenstadion."
        ),
        "tactics_en": (
            "Borussia Dortmund's incoming record fees sit in a tight €30M–€35M band (Ousmane "
            "Dembélé, Mats Hummels, Sébastien Haller, Karim Adeyemi), while its outgoing alumni "
            "(Jude Bellingham, Erling Haaland, Jadon Sancho, Robert Lewandowski) make BVB one of "
            "the single strongest hubs in Player Chain and Played With."
        ),
        "tactics_es": (
            "Los fichajes récord entrantes del Borussia Dortmund se concentran entre €30M y €35M "
            "(Ousmane Dembélé, Mats Hummels, Sébastien Haller, Karim Adeyemi), mientras sus "
            "exjugadores (Bellingham, Haaland, Sancho, Lewandowski) convierten al BVB en un nodo "
            "imprescindible para Cadena de Jugadores y Jugó Con."
        ),
    },
    {
        "entity_type": "club",
        "slug": "tottenham-hotspur",
        "wikidata_url": "https://www.wikidata.org/entity/Q18741",
        "en_path": "/clubs/tottenham-hotspur/",
        "es_path": "/es/clubes/tottenham-hotspur/",
        "name_en": "Tottenham Hotspur",
        "name_es": "Tottenham Hotspur",
        "transfer_club": "Tottenham",
        "passport_club": "Tottenham",
        "linem_club": "Tottenham Hotspur",
        "legends_club": "Tottenham",
        "all_clubs_name": "Tottenham",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "accent": "#10b981",
        "icon": "sports_soccer",
        "blurb_en": (
            "Check Tottenham Hotspur's Transfermarkt record fees (Dominic Solanke, Tanguy Ndombele, "
            "Richarlison), Passport FC stamps, Premier League lineups, and Spurs legends."
        ),
        "blurb_es": (
            "Consulta los fichajes récord del Tottenham Hotspur (Dominic Solanke, Tanguy Ndombele, "
            "Richarlison), sellos de Pasaporte FC, alineaciones de Premier y leyendas Spurs."
        ),
        "tactics_en": (
            "Tottenham Hotspur's transfer ledger is led by Dominic Solanke, Tanguy Ndombele, "
            "Richarlison, Brennan Johnson, and Cristian Romero—with Euro conversion again "
            "catching out fans who memorize Pound figures. Spurs also boast rare Passport FC "
            "stamps such as South Korea (Son Heung-min) and strong links to Real Madrid."
        ),
        "tactics_es": (
            "El ranking del Tottenham Hotspur lo lideran Dominic Solanke, Tanguy Ndombele, "
            "Richarlison, Brennan Johnson y Cristian Romero, donde la conversión a euros es clave. "
            "Además, los Spurs aportan sellos valiosos en Pasaporte FC como Corea del Sur "
            "(Son Heung-min) y puentes directos con el Real Madrid."
        ),
    },
    {
        "entity_type": "club",
        "slug": "ajax",
        "wikidata_url": "https://www.wikidata.org/entity/Q81888",
        "en_path": "/clubs/ajax/",
        "es_path": "/es/clubes/ajax/",
        "name_en": "Ajax",
        "name_es": "Ajax",
        "transfer_club": "Ajax",
        "passport_club": "Ajax",
        "linem_club": "Ajax Amsterdam",
        "legends_club": "Ajax",
        "all_clubs_name": "Ajax",
        "league_slug": "champions-league",
        "league_en": "Champions League",
        "league_es": "Champions League",
        "league_en_path": "/leagues/champions-league/",
        "league_es_path": "/es/ligas/champions-league/",
        "country_en": "Netherlands",
        "country_es": "Países Bajos",
        "accent": "#fb7185",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore four-time European champions Ajax: Transfermarkt signings, Passport FC "
            "stamps, historic Champions League starting XIs, and Amsterdam legends."
        ),
        "blurb_es": (
            "Explora al tetracampeón europeo Ajax: fichajes verificados en Transfermarkt, sellos "
            "de Pasaporte FC, onces históricos de Champions League y leyendas de Ámsterdam."
        ),
        "tactics_en": (
            "Ajax is one of the ultimate connector clubs in Playmaker: its academy and scouting "
            "graduates (Frenkie de Jong, Matthijs de Ligt, Luis Suárez, Zlatan Ibrahimović, "
            "Christian Eriksen, Antony) bridge Barcelona, Manchester United, Juventus, and "
            "Tottenham in Player Chain, Teammates, and This & That."
        ),
        "tactics_es": (
            "El Ajax es uno de los grandes clubes conectores de Playmaker: sus graduados y "
            "fichajes (Frenkie de Jong, Matthijs de Ligt, Luis Suárez, Zlatan Ibrahimović, "
            "Christian Eriksen, Antony) enlazan Barcelona, Manchester United, Juventus y "
            "Tottenham en Cadena de Jugadores, Compañeros y Esto y Aquello."
        ),
    },
    {
        "entity_type": "club",
        "slug": "roma",
        "wikidata_url": "https://www.wikidata.org/entity/Q2739",
        "en_path": "/clubs/roma/",
        "es_path": "/es/clubes/roma/",
        "name_en": "Roma",
        "name_es": "Roma",
        "transfer_club": "Roma",
        "passport_club": "Roma",
        "linem_club": "Roma",
        "legends_club": "Roma",
        "all_clubs_name": "Roma",
        "league_slug": "serie-a",
        "league_en": "Serie A",
        "league_es": "Serie A",
        "league_en_path": "/leagues/serie-a/",
        "league_es_path": "/es/ligas/serie-a/",
        "country_en": "Italy",
        "country_es": "Italia",
        "accent": "#f59e0b",
        "icon": "shield",
        "blurb_en": (
            "Explore AS Roma's verified Transfermarkt record signings, Passport FC nationality "
            "stamps, historic Serie A & European starting XIs, and 42 archived Giallorossi legends."
        ),
        "blurb_es": (
            "Explora los fichajes récord verificados de la Roma en Transfermarkt, sellos de "
            "Pasaporte FC, onces históricos de Serie A y Europa, y 42 leyendas giallorossi."
        ),
        "tactics_en": (
            "Roma's Transfermarkt ledger is led by Patrik Schick (€42.0M), Artem Dovbyk (€41.1M), "
            "and Tammy Abraham (€41.0M), while its 42 archived legends include icons like Francesco "
            "Totti, Cafu, Gabriel Batistuta, Mohamed Salah, and Alisson Becker—making Roma a "
            "high-value connector club across Serie A, Premier League, and Champions League boards."
        ),
        "tactics_es": (
            "El historial de la Roma en Transfermarkt lo encabezan Patrik Schick (€42.0M), Artem "
            "Dovbyk (€41.1M) y Tammy Abraham (€41.0M), mientras sus 42 leyendas archivadas reúnen "
            "a Francesco Totti, Cafu, Gabriel Batistuta, Mohamed Salah y Alisson Becker, ideales "
            "para conectar Serie A y Premier League en Playmaker."
        ),
    },
    {
        "entity_type": "club",
        "slug": "napoli",
        "wikidata_url": "https://www.wikidata.org/entity/Q2641",
        "en_path": "/clubs/napoli/",
        "es_path": "/es/clubes/napoli/",
        "name_en": "Napoli",
        "name_es": "Nápoles",
        "transfer_club": "Napoli",
        "passport_club": "Napoli",
        "linem_club": "Napoli",
        "legends_club": "Napoli",
        "all_clubs_name": "Napoli",
        "league_slug": "serie-a",
        "league_en": "Serie A",
        "league_es": "Serie A",
        "league_en_path": "/leagues/serie-a/",
        "league_es_path": "/es/ligas/serie-a/",
        "country_en": "Italy",
        "country_es": "Italia",
        "accent": "#0ea5e9",
        "icon": "shield",
        "blurb_en": (
            "Explore Napoli's verified Transfermarkt signings, Passport FC stamps, 14 Lin'em Up "
            "classics, and Scudetto-winning icons from Diego Maradona to Victor Osimhen."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Nápoles en Transfermarkt, sellos de Pasaporte "
            "FC, clásicos de Once Inicial e iconos del Scudetto desde Diego Maradona hasta Osimhen."
        ),
        "tactics_en": (
            "Victor Osimhen (€78.9M), Hirving Lozano (€50.0M), and Gonzalo Higuaín (€39.0M) top "
            "Napoli's verified Euro transfer chart. Remember Napoli's strong Argentine, Nigerian, "
            "South Korean, and Georgian links (Maradona, Cavani, Kim Min-jae, Kvaratskhelia) when "
            "hunting Hard and Unicorn stamps in Passport FC."
        ),
        "tactics_es": (
            "Victor Osimhen (€78.9M), Hirving Lozano (€50.0M) y Gonzalo Higuaín (€39.0M) lideran "
            "el registro en euros del Nápoles. Recuerda sus puentes con Argentina, Nigeria, Corea "
            "del Sur y Georgia (Maradona, Cavani, Kim Min-jae, Kvaratskhelia) para superar los "
            "niveles Difícil y El Unicornio en Pasaporte FC."
        ),
    },
    {
        "entity_type": "club",
        "slug": "benfica",
        "wikidata_url": "https://www.wikidata.org/entity/Q131499",
        "en_path": "/clubs/benfica/",
        "es_path": "/es/clubes/benfica/",
        "name_en": "Benfica",
        "name_es": "Benfica",
        "transfer_club": "Benfica",
        "passport_club": "Benfica",
        "linem_club": "Benfica",
        "legends_club": "Benfica",
        "all_clubs_name": "Benfica",
        "league_slug": "champions-league",
        "league_en": "Champions League",
        "league_es": "Champions League",
        "league_en_path": "/leagues/champions-league/",
        "league_es_path": "/es/ligas/champions-league/",
        "country_en": "Portugal",
        "country_es": "Portugal",
        "accent": "#fb7185",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore two-time European champions Benfica: verified Transfermarkt signings, "
            "Passport FC stamps, classic Champions League lineups, and Lisbon legends."
        ),
        "blurb_es": (
            "Explora al bicampeón europeo Benfica: fichajes verificados en Transfermarkt, sellos "
            "de Pasaporte FC, alineaciones clásicas de Champions y leyendas de Lisboa."
        ),
        "tactics_en": (
            "Benfica is one of Europe's premier talent bridges between South America and the Big 5 "
            "leagues. Enzo Fernández (€44.2M), Darwin Núñez (€34.0M), and Orkun Kökçü (€29.7M) "
            "headline incoming fees, while legends like Eusébio, Ángel Di María, Rúben Dias, and "
            "Bernardo Silva link Portugal, Argentina, and Premier League boards."
        ),
        "tactics_es": (
            "El Benfica es uno de los mayores puentes de talento entre Sudamérica y las cinco "
            "grandes ligas. Enzo Fernández (€44.2M), Darwin Núñez (€34.0M) y Orkun Kökçü (€29.7M) "
            "lideran las llegadas, mientras Eusébio, Ángel Di María, Rúben Dias y Bernardo Silva "
            "conectan tableros de Champions y Premier League."
        ),
    },
    {
        "entity_type": "club",
        "slug": "porto",
        "wikidata_url": "https://www.wikidata.org/entity/Q128446",
        "en_path": "/clubs/porto/",
        "es_path": "/es/clubes/porto/",
        "name_en": "Porto",
        "name_es": "Oporto",
        "transfer_club": "Porto",
        "passport_club": "Porto",
        "linem_club": "Porto",
        "legends_club": "Porto",
        "all_clubs_name": "Porto",
        "league_slug": "champions-league",
        "league_en": "Champions League",
        "league_es": "Champions League",
        "league_en_path": "/leagues/champions-league/",
        "league_es_path": "/es/ligas/champions-league/",
        "country_en": "Portugal",
        "country_es": "Portugal",
        "accent": "#0ea5e9",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore two-time European champions FC Porto: verified Transfermarkt signings, "
            "Passport FC stamps, and 24 archived Dragões legends across Champions League history."
        ),
        "blurb_es": (
            "Explora al bicampeón europeo Oporto: fichajes verificados en Transfermarkt, sellos "
            "de Pasaporte FC y 24 leyendas archivadas en la historia de la Champions League."
        ),
        "tactics_en": (
            "Samu Aghehowa (€32.0M), Nico González (€21.2M), and David Carmo (€20.3M) lead Porto's "
            "Transfermarkt incoming table. In Player Chain and This & That, Porto's Colombian, "
            "Brazilian, and Spanish pipeline—Radamel Falcao, James Rodríguez, Luis Díaz, Deco, "
            "Pepe, and Iker Casillas—bridges South America and Europe's biggest clubs."
        ),
        "tactics_es": (
            "Samu Aghehowa (€32.0M), Nico González (€21.2M) y David Carmo (€20.3M) encabezan "
            "las llegadas del Oporto en Transfermarkt. En Cadena de Jugadores y Esto y Aquello, "
            "sus estrellas colombianas, brasileñas y españolas (Falcao, James, Luis Díaz, Deco, "
            "Pepe, Casillas) enlazan Sudamérica con la élite europea."
        ),
    },
    {
        "entity_type": "club",
        "slug": "sporting-cp",
        "wikidata_url": "https://www.wikidata.org/entity/Q75729",
        "en_path": "/clubs/sporting-cp/",
        "es_path": "/es/clubes/sporting-cp/",
        "name_en": "Sporting CP",
        "name_es": "Sporting CP",
        "transfer_club": "Sporting CP",
        "passport_club": "Sporting CP",
        "linem_club": "Sporting CP",
        "legends_club": "Sporting CP",
        "all_clubs_name": "Sporting CP",
        "league_slug": "champions-league",
        "league_en": "Champions League",
        "league_es": "Champions League",
        "league_en_path": "/leagues/champions-league/",
        "league_es_path": "/es/ligas/champions-league/",
        "country_en": "Portugal",
        "country_es": "Portugal",
        "accent": "#10b981",
        "icon": "shield",
        "blurb_en": (
            "Explore Sporting CP's verified Transfermarkt signings, Passport FC nationality "
            "stamps, and iconic academy graduates including Cristiano Ronaldo and Luís Figo."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Sporting CP en Transfermarkt, sellos de "
            "Pasaporte FC y canteranos legendarios como Cristiano Ronaldo y Luís Figo."
        ),
        "tactics_en": (
            "Manuel Ugarte (€24.5M), Viktor Gyökeres (€24.0M), and Luis Suárez (€22.9M) lead "
            "Sporting CP's incoming Euro ledger. Sporting's academy alumni—Cristiano Ronaldo, "
            "Luís Figo, Bruno Fernandes, Rafael Leão, and Nuno Mendes—provide effortless bridges "
            "into Manchester United, Real Madrid, AC Milan, and Paris Saint-Germain."
        ),
        "tactics_es": (
            "Manuel Ugarte (€24.5M), Viktor Gyökeres (€24.0M) y Luis Suárez (€22.9M) lideran "
            "los fichajes del Sporting CP en euros. Su cantera—Cristiano Ronaldo, Luís Figo, "
            "Bruno Fernandes, Rafael Leão y Nuno Mendes—ofrece conexiones directas con "
            "Manchester United, Real Madrid, AC Milan y PSG."
        ),
    },
    {
        "entity_type": "club",
        "slug": "as-monaco",
        "wikidata_url": "https://www.wikidata.org/entity/Q180305",
        "en_path": "/clubs/as-monaco/",
        "es_path": "/es/clubes/as-monaco/",
        "name_en": "AS Monaco",
        "name_es": "AS Mónaco",
        "transfer_club": "AS Monaco",
        "passport_club": "AS Monaco",
        "linem_club": "AS Monaco",
        "legends_club": "AS Monaco",
        "all_clubs_name": "AS Monaco",
        "league_slug": "ligue-1",
        "league_en": "Ligue 1",
        "league_es": "Ligue 1",
        "league_en_path": "/leagues/ligue-1/",
        "league_es_path": "/es/ligas/ligue-1/",
        "country_en": "France",
        "country_es": "Francia",
        "accent": "#fb7185",
        "icon": "shield",
        "blurb_en": (
            "Explore AS Monaco's verified Transfermarkt signings, Passport FC stamps, classic "
            "Ligue 1 & Champions League lineups, and 38 archived Principality legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del AS Mónaco en Transfermarkt, sellos de Pasaporte "
            "FC, onces clásicos de Ligue 1 y Champions, y 38 leyendas del Principado."
        ),
        "tactics_en": (
            "James Rodríguez (€45.0M), Radamel Falcao (€43.0M), and Wissam Ben Yedder (€40.0M) "
            "headline AS Monaco's Transfermarkt table. With 38 archived legends including Kylian "
            "Mbappé, Thierry Henry, Lilian Thuram, George Weah, and Bernardo Silva, Monaco is "
            "one of the strongest hub clubs in Player Chain and Teammates."
        ),
        "tactics_es": (
            "James Rodríguez (€45.0M), Radamel Falcao (€43.0M) y Wissam Ben Yedder (€40.0M) "
            "encabezan la tabla de Transfermarkt del AS Mónaco. Con 38 leyendas archivadas como "
            "Kylian Mbappé, Thierry Henry, Lilian Thuram, George Weah y Bernardo Silva, es un "
            "club clave en Cadena de Jugadores y Compañeros."
        ),
    },
    {
        "entity_type": "club",
        "slug": "aston-villa",
        "wikidata_url": "https://www.wikidata.org/entity/Q18711",
        "en_path": "/clubs/aston-villa/",
        "es_path": "/es/clubes/aston-villa/",
        "name_en": "Aston Villa",
        "name_es": "Aston Villa",
        "transfer_club": "Aston Villa",
        "passport_club": "Aston Villa",
        "linem_club": "Aston Villa",
        "legends_club": "Aston Villa",
        "all_clubs_name": "Aston Villa",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "accent": "#a855f7",
        "icon": "shield",
        "blurb_en": (
            "Explore Aston Villa's verified Transfermarkt record signings, Passport FC stamps, "
            "classic Premier League Lin'em Up matches, and European Cup-winning heritage."
        ),
        "blurb_es": (
            "Explora los fichajes récord verificados del Aston Villa en Transfermarkt, sellos de "
            "Pasaporte FC, clásicos de Premier League en Once Inicial y leyendas de Villa Park."
        ),
        "tactics_en": (
            "Amadou Onana (€59.4M), Moussa Diaby (€55.0M), and Ian Maatsen (€44.5M) top Aston "
            "Villa's Euro-normalized Transfermarkt table. Remember Villa's modern international "
            "stars—Emiliano Martínez, Ollie Watkins, Jack Grealish, and John McGinn—alongside "
            "historic connectors like Dwight Yorke and David Ginola."
        ),
        "tactics_es": (
            "Amadou Onana (€59.4M), Moussa Diaby (€55.0M) e Ian Maatsen (€44.5M) lideran el "
            "registro en euros del Aston Villa en Transfermarkt. Recuerda sus figuras modernas "
            "(Emiliano Martínez, Ollie Watkins, Jack Grealish, John McGinn) junto a históricos "
            "como Dwight Yorke y David Ginola."
        ),
    },
    {
        "entity_type": "club",
        "slug": "bayer-leverkusen",
        "wikidata_url": "https://www.wikidata.org/entity/Q104761",
        "en_path": "/clubs/bayer-leverkusen/",
        "es_path": "/es/clubes/bayer-leverkusen/",
        "name_en": "Bayer Leverkusen",
        "name_es": "Bayer Leverkusen",
        "transfer_club": "Bayer Leverkusen",
        "passport_club": "Bayer Leverkusen",
        "linem_club": "Bayer Leverkusen",
        "legends_club": "Bayer Leverkusen",
        "all_clubs_name": "Bayer Leverkusen",
        "league_slug": "bundesliga",
        "league_en": "Bundesliga",
        "league_es": "Bundesliga",
        "league_en_path": "/leagues/bundesliga/",
        "league_es_path": "/es/ligas/bundesliga/",
        "country_en": "Germany",
        "country_es": "Alemania",
        "accent": "#fb7185",
        "icon": "bolt",
        "blurb_en": (
            "Explore Bayer Leverkusen's verified Transfermarkt signings, Passport FC stamps, "
            "Bundesliga & Champions League lineups, and 20 archived Werkself legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Bayer Leverkusen en Transfermarkt, sellos de "
            "Pasaporte FC, onces de Bundesliga y Champions, y 20 leyendas del Werkself."
        ),
        "tactics_en": (
            "Malik Tillman (€35.0M), Jarell Quansah (€35.0M), and Kerem Demirbay (€32.0M) lead "
            "Bayer Leverkusen's incoming Transfermarkt ledger. Leverkusen's 20 archived legends "
            "span Michael Ballack, Lúcio, Arturo Vidal, Toni Kroos, Kai Havertz, and Florian "
            "Wirtz, making it a prime bridge between the Bundesliga and Premier League."
        ),
        "tactics_es": (
            "Malik Tillman (€35.0M), Jarell Quansah (€35.0M) y Kerem Demirbay (€32.0M) encabezan "
            "las llegadas del Bayer Leverkusen en Transfermarkt. Sus 20 leyendas archivadas "
            "incluyen a Michael Ballack, Lúcio, Arturo Vidal, Toni Kroos, Kai Havertz y Florian "
            "Wirtz, puente ideal entre Bundesliga y Premier League."
        ),
    },
    {
        "entity_type": "club",
        "slug": "galatasaray",
        "wikidata_url": "https://www.wikidata.org/entity/Q495299",
        "en_path": "/clubs/galatasaray/",
        "es_path": "/es/clubes/galatasaray/",
        "name_en": "Galatasaray",
        "name_es": "Galatasaray",
        "transfer_club": "Galatasaray",
        "passport_club": "Galatasaray",
        "linem_club": "Galatasaray",
        "legends_club": "Galatasaray",
        "all_clubs_name": "Galatasaray",
        "league_slug": "champions-league",
        "league_en": "Champions League",
        "league_es": "Champions League",
        "league_en_path": "/leagues/champions-league/",
        "league_es_path": "/es/ligas/champions-league/",
        "country_en": "Turkey",
        "country_es": "Turquía",
        "accent": "#f59e0b",
        "icon": "military_tech",
        "blurb_en": (
            "Explore Galatasaray's verified Transfermarkt signings, Passport FC nationality "
            "stamps, European classics, and 17 archived Istanbul legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Galatasaray en Transfermarkt, sellos de "
            "Pasaporte FC, clásicos europeos y 17 leyendas archivadas de Estambul."
        ),
        "tactics_en": (
            "Victor Osimhen (€75.0M), Wilfried Singo (€30.8M), and Uğurcan Çakır (€27.5M) top "
            "Galatasaray's verified Transfermarkt fee table. Galatasaray is a goldmine in Player "
            "Chain and Passport FC thanks to global icons like Gheorghe Hagi, Didier Drogba, "
            "Wesley Sneijder, Franck Ribéry, and Mauro Icardi."
        ),
        "tactics_es": (
            "Victor Osimhen (€75.0M), Wilfried Singo (€30.8M) y Uğurcan Çakır (€27.5M) lideran "
            "los fichajes del Galatasaray en Transfermarkt. El club es una mina de oro en Cadena "
            "de Jugadores y Pasaporte FC gracias a Gheorghe Hagi, Didier Drogba, Wesley Sneijder, "
            "Franck Ribéry y Mauro Icardi."
        ),
    },
    {
        "entity_type": "club",
        "slug": "lyon",
        "wikidata_url": "https://www.wikidata.org/entity/Q704",
        "en_path": "/clubs/lyon/",
        "es_path": "/es/clubes/lyon/",
        "name_en": "Lyon",
        "name_es": "Olympique de Lyon",
        "transfer_club": "Lyon",
        "passport_club": "Lyon",
        "linem_club": "Lyon",
        "legends_club": "Lyon",
        "all_clubs_name": "Lyon",
        "league_slug": "ligue-1",
        "league_en": "Ligue 1",
        "league_es": "Ligue 1",
        "league_en_path": "/leagues/ligue-1/",
        "league_es_path": "/es/ligas/ligue-1/",
        "country_en": "France",
        "country_es": "Francia",
        "accent": "#0ea5e9",
        "icon": "shield",
        "blurb_en": (
            "Explore Olympique Lyonnais's verified Transfermarkt signings, Passport FC stamps, "
            "classic Ligue 1 & Champions League lineups, and 22 archived OL legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Olympique de Lyon en Transfermarkt, sellos de "
            "Pasaporte FC, onces clásicos de Ligue 1 y Champions, y 22 leyendas del OL."
        ),
        "tactics_en": (
            "Moussa Niakhaté (€31.9M), Ernest Nuamah (€28.5M), and Jeff Reine-Adélaïde (€25.0M) "
            "lead Lyon's Transfermarkt record signings. OL's legendary academy and 2000s dynasty—"
            "Karim Benzema, Juninho Pernambucano, Michael Essien, Hugo Lloris, and Alexandre "
            "Lacazette—unlock high-scoring links across Real Madrid, Chelsea, and Arsenal."
        ),
        "tactics_es": (
            "Moussa Niakhaté (€31.9M), Ernest Nuamah (€28.5M) y Jeff Reine-Adélaïde (€25.0M) "
            "lideran las llegadas del Lyon en Transfermarkt. Su cantera y su dinastía de los "
            "2000—Karim Benzema, Juninho, Michael Essien, Hugo Lloris y Lacazette—conectan "
            "tableros con Real Madrid, Chelsea y Arsenal."
        ),
    },
    {
        "entity_type": "club",
        "slug": "newcastle-united",
        "wikidata_url": "https://www.wikidata.org/entity/Q18716",
        "en_path": "/clubs/newcastle-united/",
        "es_path": "/es/clubes/newcastle-united/",
        "name_en": "Newcastle United",
        "name_es": "Newcastle United",
        "transfer_club": "Newcastle United",
        "passport_club": "Newcastle United",
        "linem_club": "Newcastle United",
        "legends_club": "Newcastle United",
        "all_clubs_name": "Newcastle United",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "accent": "#10b981",
        "icon": "shield",
        "blurb_en": (
            "Explore Newcastle United's verified Transfermarkt signings, Passport FC stamps, "
            "11 Lin'em Up Premier League classics, and St James' Park legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Newcastle United en Transfermarkt, sellos de "
            "Pasaporte FC, 11 clásicos de Premier League en Once Inicial y leyendas de St James' Park."
        ),
        "tactics_en": (
            "Alexander Isak (€77.5M), Nick Woltemade (€75.0M), and Anthony Elanga (€61.4M) top "
            "Newcastle United's Transfermarkt Euro table. In Passport FC and This & That, pair "
            "modern arrivals like Bruno Guimarães and Sandro Tonali with Tyneside icons Alan "
            "Shearer, Faustino Asprilla, and Michael Owen."
        ),
        "tactics_es": (
            "Alexander Isak (€77.5M), Nick Woltemade (€75.0M) y Anthony Elanga (€61.4M) lideran "
            "los fichajes del Newcastle United en euros. En Pasaporte FC y Esto y Aquello, "
            "combina figuras actuales (Bruno Guimarães, Sandro Tonali) con leyendas como Alan "
            "Shearer, Faustino Asprilla y Michael Owen."
        ),
    },
    {
        "entity_type": "club",
        "slug": "sevilla",
        "wikidata_url": "https://www.wikidata.org/entity/Q10329",
        "en_path": "/clubs/sevilla/",
        "es_path": "/es/clubes/sevilla/",
        "name_en": "Sevilla",
        "name_es": "Sevilla",
        "transfer_club": "Sevilla",
        "passport_club": "Sevilla",
        "linem_club": "Sevilla",
        "legends_club": "Sevilla",
        "all_clubs_name": "Sevilla",
        "league_slug": "la-liga",
        "league_en": "La Liga",
        "league_es": "LaLiga",
        "league_en_path": "/leagues/la-liga/",
        "league_es_path": "/es/ligas/la-liga/",
        "country_en": "Spain",
        "country_es": "España",
        "accent": "#fb7185",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore seven-time Europa League champions Sevilla FC: Transfermarkt signings, "
            "Passport FC nationality stamps, and 17 archived Nervión legends."
        ),
        "blurb_es": (
            "Explora al heptacampeón de la Europa League Sevilla FC: fichajes en Transfermarkt, "
            "sellos de Pasaporte FC y 17 leyendas archivadas de Nervión."
        ),
        "tactics_en": (
            "Jules Koundé (€35.0M), Rony Lopes (€25.0M), and Luis Muriel (€24.5M) headline "
            "Sevilla's verified Transfermarkt arrivals. Sevilla's rich alumni list—Sergio Ramos, "
            "Dani Alves, Ivan Rakitić, Diego Maradona, Davor Šuker, and Jesús Navas—makes it a "
            "versatile connector across La Liga, Serie A, and Europa League trivia."
        ),
        "tactics_es": (
            "Jules Koundé (€35.0M), Rony Lopes (€25.0M) y Luis Muriel (€24.5M) encabezan los "
            "fichajes del Sevilla en Transfermarkt. Su nómina de históricos—Sergio Ramos, Dani "
            "Alves, Ivan Rakitić, Diego Maradona, Davor Šuker y Jesús Navas—conecta LaLiga, "
            "Serie A y Europa League."
        ),
    },
    {
        "entity_type": "club",
        "slug": "celtic",
        "wikidata_url": "https://www.wikidata.org/entity/Q19593",
        "en_path": "/clubs/celtic/",
        "es_path": "/es/clubes/celtic/",
        "name_en": "Celtic",
        "name_es": "Celtic",
        "transfer_club": "Celtic",
        "passport_club": "Celtic",
        "linem_club": "Celtic",
        "legends_club": "Celtic",
        "all_clubs_name": "Celtic",
        "league_slug": "champions-league",
        "league_en": "Champions League",
        "league_es": "Champions League",
        "league_en_path": "/leagues/champions-league/",
        "league_es_path": "/es/ligas/champions-league/",
        "country_en": "Scotland",
        "country_es": "Escocia",
        "accent": "#10b981",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore 1967 European Cup winners Celtic FC: verified Transfermarkt signings, "
            "Passport FC stamps, and iconic Glasgow legends from Henrik Larsson to Virgil van Dijk."
        ),
        "blurb_es": (
            "Explora al campeón europeo de 1967 Celtic FC: fichajes verificados en Transfermarkt, "
            "sellos de Pasaporte FC y leyendas de Glasgow como Henrik Larsson y Virgil van Dijk."
        ),
        "tactics_en": (
            "Jota (€16.2M), Arne Engels (€13.0M), and Odsonne Édouard (€10.3M) lead Celtic's "
            "Transfermarkt record arrivals. Celtic is a sleeper weapon in Passport FC and Player "
            "Chain thanks to Japanese, Swedish, Dutch, and Irish internationals plus alumni like "
            "Virgil van Dijk, Henrik Larsson, Kenny Dalglish, and Kieran Tierney."
        ),
        "tactics_es": (
            "Jota (€16.2M), Arne Engels (€13.0M) y Odsonne Édouard (€10.3M) encabezan los "
            "fichajes del Celtic en Transfermarkt. El club destaca en Pasaporte FC y Cadena de "
            "Jugadores por sus internacionales japoneses, suecos y neerlandeses, además de "
            "Virgil van Dijk, Henrik Larsson y Kenny Dalglish."
        ),
    },
    {
        "entity_type": "club",
        "slug": "west-ham-united",
        "wikidata_url": "https://www.wikidata.org/entity/Q18747",
        "en_path": "/clubs/west-ham-united/",
        "es_path": "/es/clubes/west-ham-united/",
        "name_en": "West Ham United",
        "name_es": "West Ham United",
        "transfer_club": "West Ham United",
        "passport_club": "West Ham United",
        "linem_club": "West Ham United",
        "legends_club": "West Ham United",
        "all_clubs_name": "West Ham United",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "accent": "#a855f7",
        "icon": "shield",
        "blurb_en": (
            "Explore West Ham United's verified Transfermarkt record signings, Passport FC "
            "stamps, and 23 archived Hammers legends from Bobby Moore to Declan Rice."
        ),
        "blurb_es": (
            "Explora los fichajes récord verificados del West Ham United en Transfermarkt, "
            "sellos de Pasaporte FC y 23 leyendas de los Hammers desde Bobby Moore hasta Declan Rice."
        ),
        "tactics_en": (
            "Sébastien Haller (€50.0M), Maximilian Kilman (€47.5M), and Mateus Fernandes (€44.0M) "
            "head West Ham United's verified Euro transfer chart. With 23 archived legends—"
            "including Bobby Moore, Frank Lampard, Rio Ferdinand, Carlos Tevez, Javier Mascherano, "
            "and Declan Rice—West Ham connects Premier League and World Cup boards effortlessly."
        ),
        "tactics_es": (
            "Sébastien Haller (€50.0M), Maximilian Kilman (€47.5M) y Mateus Fernandes (€44.0M) "
            "lideran la tabla en euros del West Ham United. Sus 23 leyendas archivadas (Bobby "
            "Moore, Frank Lampard, Rio Ferdinand, Carlos Tevez, Javier Mascherano, Declan Rice) "
            "enlazan Premier League y Mundial."
        ),
    },
    {
        "entity_type": "club",
        "slug": "valencia",
        "wikidata_url": "https://www.wikidata.org/entity/Q10333",
        "en_path": "/clubs/valencia/",
        "es_path": "/es/clubes/valencia/",
        "name_en": "Valencia",
        "name_es": "Valencia",
        "transfer_club": "Valencia",
        "passport_club": "Valencia",
        "linem_club": "Valencia",
        "legends_club": "Valencia",
        "all_clubs_name": "Valencia",
        "league_slug": "la-liga",
        "league_en": "La Liga",
        "league_es": "LaLiga",
        "league_en_path": "/leagues/la-liga/",
        "league_es_path": "/es/ligas/la-liga/",
        "country_en": "Spain",
        "country_es": "España",
        "accent": "#f59e0b",
        "icon": "shield",
        "blurb_en": (
            "Explore Valencia CF's verified Transfermarkt signings, Passport FC stamps, classic "
            "La Liga & Champions League lineups, and 15 archived Mestalla legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados del Valencia CF en Transfermarkt, sellos de "
            "Pasaporte FC, onces clásicos de LaLiga y Champions, y 15 leyendas de Mestalla."
        ),
        "tactics_en": (
            "Gonçalo Guedes (€40.0M), Jasper Cillessen (€35.0M), and Rodrigo (€30.0M) top "
            "Valencia's verified Euro transfer table. Mestalla's iconic alumni—David Villa, "
            "David Silva, Mario Kempes, Pablo Aimar, Juan Mata, and Jordi Alba—are elite answers "
            "across La Liga, Premier League, and Spain/Argentina World Cup boards."
        ),
        "tactics_es": (
            "Gonçalo Guedes (€40.0M), Jasper Cillessen (€35.0M) y Rodrigo (€30.0M) encabezan los "
            "fichajes del Valencia en euros. Sus referentes históricos (David Villa, David Silva, "
            "Mario Kempes, Pablo Aimar, Juan Mata, Jordi Alba) brillan en LaLiga, Premier League "
            "y los tableros de España y Argentina."
        ),
    },
    {
        "entity_type": "club",
        "slug": "psv-eindhoven",
        "wikidata_url": "https://www.wikidata.org/entity/Q11938",
        "en_path": "/clubs/psv-eindhoven/",
        "es_path": "/es/clubes/psv-eindhoven/",
        "name_en": "PSV Eindhoven",
        "name_es": "PSV Eindhoven",
        "transfer_club": "PSV Eindhoven",
        "passport_club": "PSV Eindhoven",
        "linem_club": "PSV Eindhoven",
        "legends_club": "PSV Eindhoven",
        "all_clubs_name": "PSV Eindhoven",
        "league_slug": "champions-league",
        "league_en": "Champions League",
        "league_es": "Champions League",
        "league_en_path": "/leagues/champions-league/",
        "league_es_path": "/es/ligas/champions-league/",
        "country_en": "Netherlands",
        "country_es": "Países Bajos",
        "accent": "#fb7185",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore 1988 European Cup winners PSV Eindhoven: verified Transfermarkt signings, "
            "Passport FC stamps, and 18 archived legends from Ronaldo Nazário to Ruud van Nistelrooy."
        ),
        "blurb_es": (
            "Explora al campeón europeo de 1988 PSV Eindhoven: fichajes verificados en "
            "Transfermarkt, sellos de Pasaporte FC y 18 leyendas desde Ronaldo hasta Van Nistelrooy."
        ),
        "tactics_en": (
            "Ruben van Bommel (€15.8M), Paul Wanner (€15.0M), and Hirving Lozano (€15.0M) lead "
            "PSV Eindhoven's Transfermarkt incoming ledger. PSV's striker and midfield lineage—"
            "Ronaldo Nazário, Romário, Ruud van Nistelrooy, Arjen Robben, Ruud Gullit, and "
            "Park Ji-sung—unlocks some of the rarest connections in Player Chain and Passport FC."
        ),
        "tactics_es": (
            "Ruben van Bommel (€15.8M), Paul Wanner (€15.0M) e Hirving Lozano (€15.0M) lideran "
            "las llegadas del PSV Eindhoven en Transfermarkt. Su linaje legendario—Ronaldo "
            "Nazário, Romário, Van Nistelrooy, Arjen Robben, Ruud Gullit y Park Ji-sung—resuelve "
            "eslabones únicos en Cadena de Jugadores y Pasaporte FC."
        ),
    },
    {
        "entity_type": "club",
        "slug": "marseille",
        "wikidata_url": "https://www.wikidata.org/entity/Q132885",
        "en_path": "/clubs/marseille/",
        "es_path": "/es/clubes/marseille/",
        "name_en": "Marseille",
        "name_es": "Olympique de Marsella",
        "transfer_club": "Marseille",
        "passport_club": "Marseille",
        "linem_club": "Marseille",
        "legends_club": "Marseille",
        "all_clubs_name": "Marseille",
        "league_slug": "ligue-1",
        "league_en": "Ligue 1",
        "league_es": "Ligue 1",
        "league_en_path": "/leagues/ligue-1/",
        "league_es_path": "/es/ligas/ligue-1/",
        "country_en": "France",
        "country_es": "Francia",
        "accent": "#0ea5e9",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore 1993 Champions League winners Olympique de Marseille: Transfermarkt signings, "
            "Passport FC stamps, classic Ligue 1 lineups, and 28 archived Vélodrome legends."
        ),
        "blurb_es": (
            "Explora al campeón de Champions de 1993 Olympique de Marsella: fichajes en "
            "Transfermarkt, sellos de Pasaporte FC, onces clásicos y 28 leyendas del Vélodrome."
        ),
        "tactics_en": (
            "Vitinha (€32.0M), Igor Paixão (€30.0M), and Dimitri Payet (€29.3M) top Marseille's "
            "Transfermarkt incoming table. With 28 archived legends—Didier Drogba, Jean-Pierre "
            "Papin, Marcel Desailly, Franck Ribéry, Eric Cantona, and Alexis Sánchez—OM is a "
            "powerhouse bridge across Ligue 1, Premier League, and Champions League modes."
        ),
        "tactics_es": (
            "Vitinha (€32.0M), Igor Paixão (€30.0M) y Dimitri Payet (€29.3M) encabezan los "
            "fichajes del Marsella en Transfermarkt. Con 28 leyendas archivadas (Didier Drogba, "
            "Jean-Pierre Papin, Marcel Desailly, Franck Ribéry, Eric Cantona, Alexis Sánchez), "
            "el OM conecta Ligue 1, Premier League y Champions."
        ),
    },
    {
        "entity_type": "club",
        "slug": "villarreal",
        "wikidata_url": "https://www.wikidata.org/entity/Q12297",
        "en_path": "/clubs/villarreal/",
        "es_path": "/es/clubes/villarreal/",
        "name_en": "Villarreal",
        "name_es": "Villarreal",
        "transfer_club": "Villarreal",
        "passport_club": "Villarreal",
        "linem_club": "Villarreal",
        "legends_club": "Villarreal",
        "all_clubs_name": "Villarreal",
        "league_slug": "la-liga",
        "league_en": "La Liga",
        "league_es": "LaLiga",
        "league_en_path": "/leagues/la-liga/",
        "league_es_path": "/es/ligas/la-liga/",
        "country_en": "Spain",
        "country_es": "España",
        "accent": "#f59e0b",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore 2021 Europa League winners Villarreal CF: verified Transfermarkt signings, "
            "Passport FC stamps, classic European lineups, and Yellow Submarine legends."
        ),
        "blurb_es": (
            "Explora al campeón de la Europa League 2021 Villarreal CF: fichajes en Transfermarkt, "
            "sellos de Pasaporte FC, onces clásicos y leyendas del Submarino Amarillo."
        ),
        "tactics_en": (
            "Georges Mikautadze (€31.0M), Paco Alcácer (€25.0M), and Renato Veiga (€24.5M) head "
            "Villarreal's verified Transfermarkt ledger. Remember Villarreal's Argentine, Uruguayan, "
            "and Spanish icons—Juan Román Riquelme, Diego Forlán, Marcos Senna, Santi Cazorla, "
            "and Rodri—when solving La Liga and Europa League boards."
        ),
        "tactics_es": (
            "Georges Mikautadze (€31.0M), Paco Alcácer (€25.0M) y Renato Veiga (€24.5M) lideran "
            "los fichajes del Villarreal en Transfermarkt. Recuerda sus iconos argentinos, "
            "uruguayos y españoles (Riquelme, Diego Forlán, Marcos Senna, Santi Cazorla, Rodri) "
            "para dominar los tableros de LaLiga y Europa League."
        ),
    },
    {
        "entity_type": "club",
        "slug": "lazio",
        "wikidata_url": "https://www.wikidata.org/entity/Q2609",
        "en_path": "/clubs/lazio/",
        "es_path": "/es/clubes/lazio/",
        "name_en": "Lazio",
        "name_es": "Lazio",
        "transfer_club": "Lazio",
        "passport_club": "Lazio",
        "linem_club": "Lazio",
        "legends_club": "Lazio",
        "all_clubs_name": "Lazio",
        "league_slug": "serie-a",
        "league_en": "Serie A",
        "league_es": "Serie A",
        "league_en_path": "/leagues/serie-a/",
        "league_es_path": "/es/ligas/serie-a/",
        "country_en": "Italy",
        "country_es": "Italia",
        "accent": "#0ea5e9",
        "icon": "shield",
        "blurb_en": (
            "Explore SS Lazio's verified Transfermarkt signings, Passport FC nationality stamps, "
            "classic Serie A lineups, and 32 archived Biancocelesti legends."
        ),
        "blurb_es": (
            "Explora los fichajes verificados de la Lazio en Transfermarkt, sellos de Pasaporte "
            "FC, onces clásicos de Serie A y 32 leyendas biancocelesti."
        ),
        "tactics_en": (
            "Lazio's Transfermarkt record table is uniquely anchored by its turn-of-the-century "
            "Scudetto era: Hernán Crespo (€56.8M, 2000), Juan Sebastián Verón (€30.0M, 1999), and "
            "Christian Vieri (€28.4M, 1998). Its 32 archived legends also include Pavel Nedvěd, "
            "Alessandro Nesta, Miroslav Klose, and Ciro Immobile."
        ),
        "tactics_es": (
            "La tabla de fichajes de la Lazio en Transfermarkt conserva el sello histórico de su "
            "era del Scudetto: Hernán Crespo (€56.8M, 2000), Juan Sebastián Verón (€30.0M, 1999) "
            "y Christian Vieri (€28.4M, 1998). Sus 32 leyendas archivadas incluyen además a Pavel "
            "Nedvěd, Alessandro Nesta, Miroslav Klose y Ciro Immobile."
        ),
    },
    {
        "entity_type": "club",
        "slug": "fiorentina",
        "wikidata_url": "https://www.wikidata.org/entity/Q2052",
        "en_path": "/clubs/fiorentina/",
        "es_path": "/es/clubes/fiorentina/",
        "name_en": "Fiorentina",
        "name_es": "Fiorentina",
        "transfer_club": "Fiorentina",
        "passport_club": "Fiorentina",
        "linem_club": "Fiorentina",
        "legends_club": "Fiorentina",
        "all_clubs_name": "Fiorentina",
        "league_slug": "serie-a",
        "league_en": "Serie A",
        "league_es": "Serie A",
        "league_en_path": "/leagues/serie-a/",
        "league_es_path": "/es/ligas/serie-a/",
        "country_en": "Italy",
        "country_es": "Italia",
        "accent": "#a855f7",
        "icon": "shield",
        "blurb_en": (
            "Explore ACF Fiorentina's verified Transfermarkt signings, Passport FC stamps, "
            "and 28 archived Viola legends from Gabriel Batistuta to Roberto Baggio."
        ),
        "blurb_es": (
            "Explora los fichajes verificados de la Fiorentina en Transfermarkt, sellos de "
            "Pasaporte FC y 28 leyendas viola desde Gabriel Batistuta hasta Roberto Baggio."
        ),
        "tactics_en": (
            "Nico González (€27.4M), Roberto Piccoli (€25.0M), and Juan Cuadrado (€20.0M) top "
            "Fiorentina's verified Euro signings. With 28 archived legends—Gabriel Batistuta, "
            "Roberto Baggio, Rui Costa, Mohamed Salah, Franck Ribéry, and Dušan Vlahović—"
            "Fiorentina unlocks high-value links across Serie A and Premier League grids."
        ),
        "tactics_es": (
            "Nico González (€27.4M), Roberto Piccoli (€25.0M) y Juan Cuadrado (€20.0M) encabezan "
            "las llegadas de la Fiorentina en euros. Con 28 leyendas archivadas (Batistuta, "
            "Roberto Baggio, Rui Costa, Mohamed Salah, Franck Ribéry, Dušan Vlahović), conecta "
            "tableros de Serie A y Premier League."
        ),
    },
    {
        "entity_type": "club",
        "slug": "everton",
        "wikidata_url": "https://www.wikidata.org/entity/Q5794",
        "en_path": "/clubs/everton/",
        "es_path": "/es/clubes/everton/",
        "name_en": "Everton",
        "name_es": "Everton",
        "transfer_club": "Everton",
        "passport_club": "Everton",
        "linem_club": "Everton",
        "legends_club": "Everton",
        "all_clubs_name": "Everton",
        "league_slug": "premier-league",
        "league_en": "Premier League",
        "league_es": "Premier League",
        "league_en_path": "/leagues/premier-league/",
        "league_es_path": "/es/ligas/premier-league/",
        "country_en": "England",
        "country_es": "Inglaterra",
        "accent": "#0ea5e9",
        "icon": "shield",
        "blurb_en": (
            "Explore Everton FC's verified Transfermarkt record signings, Passport FC stamps, "
            "and 16 archived Merseyside legends from Wayne Rooney to Romelu Lukaku."
        ),
        "blurb_es": (
            "Explora los fichajes récord verificados del Everton FC en Transfermarkt, sellos de "
            "Pasaporte FC y 16 leyendas de Merseyside desde Wayne Rooney hasta Romelu Lukaku."
        ),
        "tactics_en": (
            "Gylfi Sigurdsson (€49.4M), Tyler Dibling (€40.5M), and Amadou Onana (€39.9M) lead "
            "Everton's Transfermarkt Euro table. Everton's 16 archived legends—Wayne Rooney, "
            "Romelu Lukaku, Gary Lineker, Samuel Eto'o, James Rodríguez, and Richarlison—give "
            "you unexpected bridges into Real Madrid, Barcelona, Manchester United, and Inter."
        ),
        "tactics_es": (
            "Gylfi Sigurdsson (€49.4M), Tyler Dibling (€40.5M) y Amadou Onana (€39.9M) lideran "
            "los fichajes del Everton en euros. Sus 16 leyendas archivadas (Wayne Rooney, Romelu "
            "Lukaku, Gary Lineker, Samuel Eto'o, James Rodríguez, Richarlison) ofrecen puentes "
            "inesperados con Real Madrid, Barcelona, Manchester United e Inter."
        ),
    },
    {
        "entity_type": "club",
        "slug": "palmeiras",
        "wikidata_url": "https://www.wikidata.org/entity/Q80964",
        "en_path": "/clubs/palmeiras/",
        "es_path": "/es/clubes/palmeiras/",
        "name_en": "Palmeiras",
        "name_es": "Palmeiras",
        "transfer_club": "Palmeiras",
        "passport_club": "Palmeiras",
        "linem_club": "Palmeiras",
        "legends_club": "Palmeiras",
        "all_clubs_name": "Palmeiras",
        "league_slug": "world-cup",
        "league_es_slug": "mundial",
        "league_en": "Brasileirão & World Cup",
        "league_es": "Brasileirão y Mundial",
        "league_en_path": "/leagues/world-cup/",
        "league_es_path": "/es/ligas/mundial/",
        "country_en": "Brazil",
        "country_es": "Brasil",
        "accent": "#10b981",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore three-time Copa Libertadores champions Palmeiras: verified Transfermarkt "
            "record signings in Euros and archived Verdão legends linking Brazil to Europe."
        ),
        "blurb_es": (
            "Explora al tricampeón de la Copa Libertadores Palmeiras: fichajes récord verificados "
            "en Transfermarkt y leyendas del Verdão que conectan Brasil con Europa."
        ),
        "tactics_en": (
            "Vitor Roque (€25.5M), Jhon Arias (€25.0M), and Paulinho (€18.0M) headline Palmeiras's "
            "verified Transfermarkt arrivals. As one of South America's elite talent pipelines—"
            "producing or featuring Roberto Carlos, Rivaldo, Cafu, Gabriel Jesus, Endrick, and "
            "Estêvão—Palmeiras is a vital connector between Brazilian football and Europe's Big 5."
        ),
        "tactics_es": (
            "Vitor Roque (€25.5M), Jhon Arias (€25.0M) y Paulinho (€18.0M) lideran los fichajes "
            "verificados del Palmeiras en Transfermarkt. Como gran cantera sudamericana (Roberto "
            "Carlos, Rivaldo, Cafu, Gabriel Jesus, Endrick, Estêvão), el Verdão conecta el fútbol "
            "brasileño con las cinco grandes ligas europeas."
        ),
    },
    {
        "entity_type": "club",
        "slug": "river-plate",
        "wikidata_url": "https://www.wikidata.org/entity/Q15799",
        "en_path": "/clubs/river-plate/",
        "es_path": "/es/clubes/river-plate/",
        "name_en": "River Plate",
        "name_es": "River Plate",
        "transfer_club": "River Plate",
        "passport_club": "River Plate",
        "linem_club": "River Plate",
        "legends_club": "River Plate",
        "all_clubs_name": "River Plate",
        "league_slug": "world-cup",
        "league_es_slug": "mundial",
        "league_en": "Argentina & World Cup",
        "league_es": "Liga Argentina y Mundial",
        "league_en_path": "/leagues/world-cup/",
        "league_es_path": "/es/ligas/mundial/",
        "country_en": "Argentina",
        "country_es": "Argentina",
        "accent": "#fb7185",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore four-time Copa Libertadores champions River Plate: verified Transfermarkt "
            "signings and 15 archived Millonario legends from Alfredo Di Stéfano to Julián Álvarez."
        ),
        "blurb_es": (
            "Explora al tetracampeón de la Copa Libertadores River Plate: fichajes verificados "
            "en Transfermarkt y 15 leyendas millonarias desde Alfredo Di Stéfano hasta Julián Álvarez."
        ),
        "tactics_en": (
            "Kevin Castaño (€12.6M), Nicolás de la Cruz (€12.5M), and Lucas Pratto (€11.5M) top "
            "River Plate's verified incoming Transfermarkt ledger. River's 15 archived legends—"
            "Alfredo Di Stéfano, Mario Kempes, Enzo Francescoli, Hernán Crespo, Javier Mascherano, "
            "Enzo Fernández, and Julián Álvarez—unlock World Cup and European career chains."
        ),
        "tactics_es": (
            "Kevin Castaño (€12.6M), Nicolás de la Cruz (€12.5M) y Lucas Pratto (€11.5M) lideran "
            "las llegadas de River Plate en Transfermarkt. Sus 15 leyendas archivadas (Alfredo Di "
            "Stéfano, Mario Kempes, Hernán Crespo, Javier Mascherano, Enzo Fernández, Julián "
            "Álvarez) desbloquean cadenas entre Mundial y Europa."
        ),
    },
    {
        "entity_type": "club",
        "slug": "flamengo",
        "wikidata_url": "https://www.wikidata.org/entity/Q17479",
        "en_path": "/clubs/flamengo/",
        "es_path": "/es/clubes/flamengo/",
        "name_en": "Flamengo",
        "name_es": "Flamengo",
        "transfer_club": "Flamengo",
        "passport_club": "Flamengo",
        "linem_club": "Flamengo",
        "legends_club": "Flamengo",
        "all_clubs_name": "Flamengo",
        "league_slug": "world-cup",
        "league_es_slug": "mundial",
        "league_en": "Brasileirão & World Cup",
        "league_es": "Brasileirão y Mundial",
        "league_en_path": "/leagues/world-cup/",
        "league_es_path": "/es/ligas/mundial/",
        "country_en": "Brazil",
        "country_es": "Brasil",
        "accent": "#fb7185",
        "icon": "emoji_events",
        "blurb_en": (
            "Explore Copa Libertadores champions Flamengo: verified Transfermarkt signings in "
            "Euros and 13 archived Rubro-Negro legends from Zico and Romário to Vinícius Júnior."
        ),
        "blurb_es": (
            "Explora al campeón de la Copa Libertadores Flamengo: fichajes verificados en "
            "Transfermarkt en euros y 13 leyendas rubro-negras desde Zico y Romário hasta Vinícius Jr."
        ),
        "tactics_en": (
            "Lucas Paquetá (€42.0M), Samuel Lino (€22.0M), and Carlos Alcaraz (€18.0M) headline "
            "Flamengo's verified Transfermarkt incoming table. With 13 archived legends—Zico, "
            "Romário, Ronaldinho, Adriano, Bebeto, and Vinícius Júnior—Flamengo bridges "
            "South American football directly into Real Madrid, AC Milan, Inter, and Barcelona."
        ),
        "tactics_es": (
            "Lucas Paquetá (€42.0M), Samuel Lino (€22.0M) y Carlos Alcaraz (€18.0M) encabezan "
            "los fichajes del Flamengo en Transfermarkt. Con 13 leyendas archivadas (Zico, "
            "Romário, Ronaldinho, Adriano, Bebeto, Vinícius Júnior), el club enlaza Sudamérica "
            "con Real Madrid, AC Milan, Inter y Barcelona."
        ),
    },
]


NATION_HUB_CONFIGS = [
    {
        "entity_type": "nation",
        "slug": "brazil",
        "es_slug": "brasil",
        "en_path": "/nations/brazil/",
        "es_path": "/es/selecciones/brasil/",
        "name_en": "Brazil",
        "name_es": "Brasil",
        "dataset_nationality": "Brazil",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q155",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q83459",
        "titles_count": 5,
        "title_years": "1958, 1962, 1970, 1994, 2002",
        "accent": "#10b981",
        "icon": "public",
        "blurb_en": (
            "Five-time World Cup champions Brazil: verified Transfermarkt transfer fee records, "
            "World Cup and Champions League winners, and daily Playmaker trivia modes."
        ),
        "blurb_es": (
            "Brasil, pentacampeona del mundo: récords verificados de fichajes en Transfermarkt, "
            "campeones del Mundial y la Champions, y modos diarios de trivia en Playmaker."
        ),
        "tactics_en": (
            "Brazil owns the single highest transfer fee in Playmaker's Transfermarkt database "
            "(Neymar's €222.0M move to Paris Saint-Germain) and populates virtually every elite "
            "club's Passport FC and This & That pool. Watch out for players who moved multiple "
            "times for €60M+ (such as Neymar, Philippe Coutinho, Antony, and Casemiro)."
        ),
        "tactics_es": (
            "Brasil ostenta el fichaje más caro de toda la base de datos de Transfermarkt en "
            "Playmaker (Neymar por €222.0M al Paris Saint-Germain) y aparece en casi todos los "
            "clubes de Pasaporte FC y Esto y Aquello. Atención a los traspasos múltiples por más "
            "de €60M como Neymar, Philippe Coutinho, Antony y Casemiro."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "france",
        "es_slug": "francia",
        "en_path": "/nations/france/",
        "es_path": "/es/selecciones/francia/",
        "name_en": "France",
        "name_es": "Francia",
        "dataset_nationality": "France",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q142",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q47774",
        "titles_count": 2,
        "title_years": "1998, 2018",
        "accent": "#0ea5e9",
        "icon": "public",
        "blurb_en": (
            "Two-time World Cup champions France: verified Transfermarkt transfer records, "
            "Les Bleus World Cup icons, and direct links to World Cup trivia modes."
        ),
        "blurb_es": (
            "Francia, bicampeona del mundo: récords verificados de traspasos en Transfermarkt, "
            "campeones de Les Bleus y acceso directo a los modos de trivia del Mundial."
        ),
        "tactics_en": (
            "France's nationality transfer table is one of the deepest in world football, led by "
            "Kylian Mbappé's €180.0M permanent move in 2018 (not his 2017 loan), Ousmane Dembélé, "
            "Antoine Griezmann, and Paul Pogba. French alumni also dominate Premier League, LaLiga, "
            "and Serie A crossover puzzles in This & That and Player Chain."
        ),
        "tactics_es": (
            "La tabla de fichajes de Francia es una de las más profundas del fútbol mundial, "
            "liderada por el fichaje definitivo de Kylian Mbappé en 2018 por €180.0M (no su cesión "
            "de 2017), Ousmane Dembélé, Antoine Griezmann y Paul Pogba. Además, los franceses "
            "dominan los cruces de Premier League, LaLiga y Serie A."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "england",
        "es_slug": "inglaterra",
        "en_path": "/nations/england/",
        "es_path": "/es/selecciones/inglaterra/",
        "name_en": "England",
        "name_es": "Inglaterra",
        "dataset_nationality": "England",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q21",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q47762",
        "titles_count": 1,
        "title_years": "1966",
        "accent": "#fb7185",
        "icon": "public",
        "blurb_en": (
            "1966 World Cup champions England: verified Transfermarkt fee records in Euros (€), "
            "Three Lions legends, and daily football trivia modes."
        ),
        "blurb_es": (
            "Inglaterra, campeona del mundo en 1966: récords verificados de fichajes en euros (€), "
            "leyendas de los Tres Leones y retos diarios de trivia futbolística."
        ),
        "tactics_en": (
            "English transfers are the number-one source of Pound-versus-Euro trivia traps. "
            "Playmaker standardizes all fees in Euros (€): Jude Bellingham, Jack Grealish, "
            "Declan Rice, Harry Kane, and Harry Maguire anchor England's nationality leaderboard "
            "with exact Transfermarkt permanent fees excluding add-on rumors."
        ),
        "tactics_es": (
            "Los fichajes ingleses son la principal fuente de confusión entre libras (£) y euros "
            "(€). Playmaker estandariza todas las cifras en euros (€): Jude Bellingham, Jack "
            "Grealish, Declan Rice, Harry Kane y Harry Maguire encabezan el ranking inglés con "
            "importes definitivos verificados en Transfermarkt."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "germany",
        "es_slug": "alemania",
        "en_path": "/nations/germany/",
        "es_path": "/es/selecciones/alemania/",
        "name_en": "Germany",
        "name_es": "Alemania",
        "dataset_nationality": "Germany",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q183",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q43310",
        "titles_count": 4,
        "title_years": "1954, 1974, 1990, 2014",
        "accent": "#f59e0b",
        "icon": "public",
        "blurb_en": (
            "Four-time World Cup champions Germany: verified Transfermarkt transfer records "
            "updated to June 2026, Mannschaft legends, and World Cup trivia modes."
        ),
        "blurb_es": (
            "Alemania, tetracampeona del mundo: récords verificados de fichajes actualizados a "
            "junio de 2026, leyendas de la Mannschaft y modos de trivia del Mundial."
        ),
        "tactics_en": (
            "Germany's nationality transfer table reflects both the 2025/26 Premier League market "
            "(led by Florian Wirtz and Kai Havertz) and classic German moves to England and Spain "
            "(Timo Werner, Leroy Sané, Mesut Özil, Antonio Rüdiger). Use 2014 World Cup winners "
            "to unlock Champions League and Bundesliga intersections in This & That."
        ),
        "tactics_es": (
            "El historial de fichajes de Alemania refleja tanto el mercado 2025/26 hacia la "
            "Premier League (liderado por Florian Wirtz y Kai Havertz) como movimientos clásicos "
            "(Timo Werner, Leroy Sané, Mesut Özil). Los campeones de 2014 son una mina de oro en "
            "cruces de Champions y Bundesliga."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "argentina",
        "es_slug": "argentina",
        "en_path": "/nations/argentina/",
        "es_path": "/es/selecciones/argentina/",
        "name_en": "Argentina",
        "name_es": "Argentina",
        "dataset_nationality": "Argentina",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q414",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q79800",
        "titles_count": 3,
        "title_years": "1978, 1986, 2022",
        "accent": "#0ea5e9",
        "icon": "public",
        "blurb_en": (
            "Three-time World Cup champions Argentina: verified Transfermarkt fee records, "
            "Albiceleste World Cup icons, and direct links to daily World Cup modes."
        ),
        "blurb_es": (
            "Argentina, tricampeona del mundo: récords verificados de fichajes en Transfermarkt, "
            "íconos campeones de la Albiceleste y acceso directo a los modos del Mundial."
        ),
        "tactics_en": (
            "Argentina's Top Transfers leaderboard spans Enzo Fernández's €121.0M Premier League "
            "record, Gonzalo Higuaín's €90.0M Serie A move, Julián Álvarez, and Ángel Di María. "
            "Remember that Argentine stars bridge River Plate and Boca Juniors with LaLiga, "
            "Serie A, and Premier League clubs in Player Chain and This & That."
        ),
        "tactics_es": (
            "El ranking de fichajes de Argentina abarca el récord de Enzo Fernández (€121.0M), "
            "Gonzalo Higuaín (€90.0M en Serie A), Julián Álvarez y Ángel Di María. Recuerda "
            "cómo las figuras argentinas conectan River Plate y Boca Juniors con LaLiga, Serie A "
            "y Premier League en Cadena de Jugadores y Esto y Aquello."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "uruguay",
        "es_slug": "uruguay",
        "en_path": "/nations/uruguay/",
        "es_path": "/es/selecciones/uruguay/",
        "name_en": "Uruguay",
        "name_es": "Uruguay",
        "dataset_nationality": "Uruguay",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q77",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q134916",
        "titles_count": 2,
        "title_years": "1930, 1950",
        "accent": "#06b6d4",
        "icon": "public",
        "blurb_en": (
            "Two-time World Cup champions Uruguay: verified Transfermarkt transfer records "
            "(Darwin Núñez, Luis Suárez, Edinson Cavani), legends, and World Cup trivia."
        ),
        "blurb_es": (
            "Uruguay, bicampeona del mundo: récords verificados de fichajes (Darwin Núñez, Luis "
            "Suárez, Edinson Cavani), leyendas celestes y modos de trivia del Mundial."
        ),
        "tactics_en": (
            "Despite a compact player pool, Uruguay punches far above its weight in Playmaker: "
            "Darwin Núñez, Luis Suárez, Edinson Cavani, Manuel Ugarte, and Federico Valverde "
            "anchor the Celeste transfer board, while multi-club strikers like Suárez, Cavani, "
            "and Diego Forlán unlock high-value This & That and Player Chain routes."
        ),
        "tactics_es": (
            "A pesar de su tamaño, Uruguay tiene un peso enorme en Playmaker: Darwin Núñez, Luis "
            "Suárez, Edinson Cavani, Manuel Ugarte y Federico Valverde encabezan el tablero de "
            "fichajes celeste, y delanteros como Suárez, Cavani y Diego Forlán desbloquean rutas "
            "clave en Esto y Aquello y Cadena de Jugadores."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "spain",
        "es_slug": "espana",
        "en_path": "/nations/spain/",
        "es_path": "/es/selecciones/espana/",
        "name_en": "Spain",
        "name_es": "España",
        "dataset_nationality": "Spain",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q29",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q42267",
        "titles_count": 1,
        "title_years": "2010",
        "accent": "#f59e0b",
        "icon": "public",
        "blurb_en": (
            "2010 World Cup champions Spain: verified Transfermarkt transfer records, La Roja "
            "golden-generation legends, and daily World Cup and LaLiga trivia modes."
        ),
        "blurb_es": (
            "España, campeona del mundo en 2010: récords verificados de fichajes en Transfermarkt, "
            "leyendas de La Roja y modos diarios de trivia del Mundial y LaLiga."
        ),
        "tactics_en": (
            "Spain's nationality transfer table features surprising Premier League landmarks—led "
            "by Kepa Arrizabalaga's €80.0M goalkeeper record, Rodri, Álvaro Morata, Marc "
            "Cucurella, and Martín Zubimendi. In Player Chain, Álvaro Morata and Cesc Fàbregas "
            "are two of the best multi-league bridges across Spain, England, and Italy."
        ),
        "tactics_es": (
            "El ranking de fichajes de España incluye hitos clave hacia la Premier League: el "
            "récord de arqueros de Kepa Arrizabalaga (€80.0M), Rodri, Álvaro Morata, Marc "
            "Cucurella y Martín Zubimendi. En Cadena de Jugadores, Morata y Cesc Fàbregas son "
            "puentes sobresalientes entre España, Inglaterra e Italia."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "italy",
        "es_slug": "italia",
        "en_path": "/nations/italy/",
        "es_path": "/es/selecciones/italia/",
        "name_en": "Italy",
        "name_es": "Italia",
        "dataset_nationality": "Italy",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q38",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q676899",
        "titles_count": 4,
        "title_years": "1934, 1938, 1982, 2006",
        "accent": "#a855f7",
        "icon": "public",
        "blurb_en": (
            "Four-time World Cup champions Italy: verified Transfermarkt transfer records, "
            "Azzurri legends across four eras, and direct links to World Cup and Serie A modes."
        ),
        "blurb_es": (
            "Italia, tetracampeona del mundo: récords verificados de fichajes en Transfermarkt, "
            "leyendas de la Azzurra y acceso directo a los modos del Mundial y la Serie A."
        ),
        "tactics_en": (
            "Italy's transfer leaderboard blends historic Serie A blockbusters (Gianluigi Buffon, "
            "Christian Vieri, Hernán-era peers) with modern Premier League and PSG moves (Sandro "
            "Tonali, Jorginho, Marco Verratti, Gianluigi Donnarumma). Watch for Italian players "
            "who switched directly between Juventus, Inter, and AC Milan in This & That."
        ),
        "tactics_es": (
            "El ranking italiano combina fichajes históricos de la Serie A (Gianluigi Buffon, "
            "Christian Vieri) con traspasos modernos hacia Inglaterra y Francia (Sandro Tonali, "
            "Jorginho, Federico Chiesa). En Esto y Aquello, los futbolistas italianos que pasaron "
            "por Juventus, Inter y AC Milan resuelven múltiples casillas."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "mexico",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q96",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q164546",
        "es_slug": "mexico",
        "en_path": "/nations/mexico/",
        "es_path": "/es/selecciones/mexico/",
        "name_en": "Mexico",
        "name_es": "México",
        "dataset_nationality": "Mexico",
        "titles_count": 0,
        "title_years": "",
        "best_finish_en": "Quarter-finals (1970, 1986) · 2026 Co-Host",
        "best_finish_es": "Cuartos (1970, 1986) · Anfitriona 2026",
        "accent": "#10b981",
        "icon": "public",
        "blurb_en": (
            "2026 World Cup co-hosts Mexico: verified Transfermarkt transfer fee records, "
            "El Tri legends across Europe and CONCACAF, and daily World Cup trivia modes."
        ),
        "blurb_es": (
            "México, coanfitriona del Mundial 2026: récords verificados de fichajes en "
            "Transfermarkt, leyendas del Tri en Europa y modos diarios del Mundial."
        ),
        "tactics_en": (
            "Mexico's nationality transfer table is led by Hirving Lozano, Raúl Jiménez, Edson "
            "Álvarez, and Santiago Giménez, with strong Eredivisie (PSV, Ajax, Feyenoord) and "
            "Premier League pathways. In Passport FC, Mexican internationals frequently unlock "
            "Hard and Unicorn stamps at top European clubs."
        ),
        "tactics_es": (
            "El ranking de fichajes de México lo lideran Hirving Lozano, Raúl Jiménez, Edson "
            "Álvarez y Santiago Giménez, con rutas frecuentes hacia la Eredivisie (PSV, Ajax, "
            "Feyenoord) y la Premier League. En Pasaporte FC, los mexicanos suelen desbloquear "
            "sellos Difícil y Unicornio en gigantes europeos."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "colombia",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q739",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q212166",
        "es_slug": "colombia",
        "en_path": "/nations/colombia/",
        "es_path": "/es/selecciones/colombia/",
        "name_en": "Colombia",
        "name_es": "Colombia",
        "dataset_nationality": "Colombia",
        "titles_count": 0,
        "title_years": "",
        "best_finish_en": "Quarter-finals (2014) · 2001 Copa América",
        "best_finish_es": "Cuartos (2014) · Copa América 2001",
        "accent": "#f59e0b",
        "icon": "public",
        "blurb_en": (
            "Colombia national team hub: verified Transfermarkt transfer records (James Rodríguez, "
            "Luis Díaz, Radamel Falcao), Los Cafeteros icons, and World Cup trivia."
        ),
        "blurb_es": (
            "Hub de la selección de Colombia: récords verificados de fichajes (James Rodríguez, "
            "Luis Díaz, Radamel Falcao), leyendas cafeteras y trivia del Mundial."
        ),
        "tactics_en": (
            "Colombia's Top Transfers leaderboard is headlined by James Rodríguez's €75M Real "
            "Madrid arrival, Luis Díaz's move to Liverpool, and Radamel Falcao's Monaco/Atletico "
            "transfers. Porto serves as the signature European stepping-stone for Colombian stars "
            "in Transfer Destination and Player Chain."
        ),
        "tactics_es": (
            "El tablero de fichajes de Colombia lo encabezan James Rodríguez (€75M al Real "
            "Madrid), Luis Díaz rumbo al Liverpool y Radamel Falcao. El Oporto funciona como "
            "el gran trampolín europeo de las figuras colombianas en Destino de Fichaje y "
            "Cadena de Jugadores."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "usa",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q30",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q164134",
        "es_slug": "estados-unidos",
        "en_path": "/nations/usa/",
        "es_path": "/es/selecciones/estados-unidos/",
        "name_en": "USA",
        "name_es": "Estados Unidos",
        "dataset_nationality": "United States",
        "titles_count": 0,
        "title_years": "",
        "best_finish_en": "3rd Place (1930) · 2026 Co-Host",
        "best_finish_es": "3.º lugar (1930) · Anfitriona 2026",
        "accent": "#0ea5e9",
        "icon": "public",
        "blurb_en": (
            "2026 World Cup co-hosts USA (USMNT): verified Transfermarkt transfer records "
            "(Christian Pulisic, Brenden Aaronson, Folarin Balogun), legends, and World Cup trivia."
        ),
        "blurb_es": (
            "Estados Unidos, coanfitriona del Mundial 2026: récords verificados de fichajes "
            "(Christian Pulisic, Brenden Aaronson, Folarin Balogun), leyendas y trivia del Mundial."
        ),
        "tactics_en": (
            "Christian Pulisic's €64.0M move from Borussia Dortmund to Chelsea towers over the "
            "USMNT transfer leaderboard, backed by Brenden Aaronson, Folarin Balogun, Tyler "
            "Adams, and Weston McKennie. Remember the Bundesliga-to-Premier-League and Serie A "
            "corridors when solving American Passport FC stamps."
        ),
        "tactics_es": (
            "El traspaso de Christian Pulisic (€64.0M del Borussia Dortmund al Chelsea) lidera "
            "el ranking estadounidense por delante de Brenden Aaronson, Folarin Balogun, Tyler "
            "Adams y Weston McKennie. Recuerda los puentes entre Bundesliga, Premier League y "
            "Serie A para resolver sellos de Estados Unidos en Pasaporte FC."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "portugal",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q45",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q267245",
        "es_slug": "portugal",
        "en_path": "/nations/portugal/",
        "es_path": "/es/selecciones/portugal/",
        "name_en": "Portugal",
        "name_es": "Portugal",
        "dataset_nationality": "Portugal",
        "titles_count": 0,
        "title_years": "",
        "best_finish_en": "3rd Place (1966) · Euro 2016 Champions",
        "best_finish_es": "3.º lugar (1966) · Eurocopa 2016",
        "accent": "#fb7185",
        "icon": "public",
        "blurb_en": (
            "Euro 2016 champions Portugal: verified Transfermarkt transfer records (João Félix, "
            "Cristiano Ronaldo, Rúben Dias), Seleção legends, and World Cup trivia modes."
        ),
        "blurb_es": (
            "Portugal, campeona de la Eurocopa 2016: récords verificados de fichajes (João Félix, "
            "Cristiano Ronaldo, Rúben Dias), leyendas lusas y modos del Mundial."
        ),
        "tactics_en": (
            "Portugal boasts two €100M+ milestones—João Félix (€127.2M to Atletico Madrid) and "
            "Cristiano Ronaldo (€117.0M to Juventus, plus €94.0M to Real Madrid)—alongside "
            "Rúben Dias, Bruno Fernandes, and João Neves. Benfica and Sporting CP alumni "
            "consistently unlock Premier League and Ligue 1 chains."
        ),
        "tactics_es": (
            "Portugal presume de dos hitos superiores a €100M —João Félix (€127.2M al Atlético) "
            "y Cristiano Ronaldo (€117.0M a la Juventus y €94.0M al Real Madrid)— junto a Rúben "
            "Dias, Bruno Fernandes y João Neves. La cantera de Benfica y Sporting CP conecta "
            "toda Europa en Cadena de Jugadores."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "netherlands",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q55",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q47050",
        "es_slug": "paises-bajos",
        "en_path": "/nations/netherlands/",
        "es_path": "/es/selecciones/paises-bajos/",
        "name_en": "Netherlands",
        "name_es": "Países Bajos",
        "dataset_nationality": "Netherlands",
        "titles_count": 0,
        "title_years": "",
        "best_finish_en": "3x World Cup Finalists (1974, 1978, 2010)",
        "best_finish_es": "3 finales del Mundial (1974, 1978, 2010)",
        "accent": "#f59e0b",
        "icon": "public",
        "blurb_en": (
            "Three-time World Cup finalists Netherlands: verified Transfermarkt fees (Frenkie de "
            "Jong, Matthijs de Ligt, Virgil van Dijk), Oranje legends, and World Cup trivia."
        ),
        "blurb_es": (
            "Países Bajos, tres veces finalista del Mundial: fichajes récord (Frenkie de Jong, "
            "Matthijs de Ligt, Virgil van Dijk), leyendas de la Oranje y trivia del Mundial."
        ),
        "tactics_en": (
            "The Netherlands' transfer leaderboard is anchored by Ajax's 2019 golden generation "
            "(Frenkie de Jong €86.0M, Matthijs de Ligt €85.5M) alongside Virgil van Dijk (€84.65M) "
            "and Xavi Simons. Dutch icons from Ajax and PSV are among the most versatile bridges "
            "between Barcelona, AC Milan, Bayern Munich, and the Premier League."
        ),
        "tactics_es": (
            "El ranking neerlandés lo encabeza la generación dorada del Ajax 2019 (Frenkie de "
            "Jong €86.0M, Matthijs de Ligt €85.5M) junto a Virgil van Dijk (€84.65M). Los "
            "futbolistas de Países Bajos son puentes decisivos entre Ajax, Barcelona, AC Milan, "
            "Bayern Munich y la Premier League."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "croatia",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q224",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q134479",
        "es_slug": "croacia",
        "en_path": "/nations/croatia/",
        "es_path": "/es/selecciones/croacia/",
        "name_en": "Croatia",
        "name_es": "Croacia",
        "dataset_nationality": "Croatia",
        "titles_count": 0,
        "title_years": "",
        "best_finish_en": "Runners-up (2018) · 3rd Place (1998, 2022)",
        "best_finish_es": "Subcampeona (2018) · 3.ª (1998, 2022)",
        "accent": "#fb7185",
        "icon": "public",
        "blurb_en": (
            "2018 World Cup runners-up Croatia: verified Transfermarkt records (Joško Gvardiol, "
            "Mateo Kovačić, Luka Modrić), Vatreni icons, and daily World Cup trivia."
        ),
        "blurb_es": (
            "Croacia, subcampeona del Mundial 2018: récords verificados en Transfermarkt "
            "(Joško Gvardiol, Mateo Kovačić, Luka Modrić), leyendas y trivia del Mundial."
        ),
        "tactics_en": (
            "Joško Gvardiol's €90.0M transfer to Manchester City tops Croatia's Transfermarkt "
            "ledger, followed by Mateo Kovačić's Chelsea and Real Madrid moves and Luka Modrić. "
            "Mateo Kovačić (Inter, Real Madrid, Chelsea, Man City) and Ivan Perišić are elite "
            "multi-club wildcards in This & That and Player Chain."
        ),
        "tactics_es": (
            "Joško Gvardiol (€90.0M al Manchester City) lidera el archivo croata por delante de "
            "Mateo Kovačić y Luka Modrić. Kovačić (Inter, Real Madrid, Chelsea, Man City) e Ivan "
            "Perišić son comodines sobresalientes para Esto y Aquello y Cadena de Jugadores."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "belgium",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q31",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q166776",
        "es_slug": "belgica",
        "en_path": "/nations/belgium/",
        "es_path": "/es/selecciones/belgica/",
        "name_en": "Belgium",
        "name_es": "Bélgica",
        "dataset_nationality": "Belgium",
        "titles_count": 0,
        "title_years": "",
        "best_finish_en": "3rd Place (2018) · Golden Generation",
        "best_finish_es": "3.º lugar (2018) · Generación Dorada",
        "accent": "#a855f7",
        "icon": "public",
        "blurb_en": (
            "2018 World Cup bronze medallists Belgium: verified Transfermarkt records (Eden Hazard, "
            "Romelu Lukaku, Kevin De Bruyne), Red Devils legends, and World Cup trivia."
        ),
        "blurb_es": (
            "Bélgica, tercera en el Mundial 2018: récords verificados en Transfermarkt (Eden "
            "Hazard, Romelu Lukaku, Kevin De Bruyne), leyendas y trivia del Mundial."
        ),
        "tactics_en": (
            "Belgium's nationality transfer table is dominated by Eden Hazard (€120.8M to Real "
            "Madrid), multiple Romelu Lukaku blockbusters (Chelsea, Man United, Inter), and "
            "Kevin De Bruyne (€76.0M to Man City). Lukaku alone links Chelsea, Everton, Man "
            "United, Inter, Roma, and Napoli in Club Connect and This & That."
        ),
        "tactics_es": (
            "El historial belga lo dominan Eden Hazard (€120.8M al Real Madrid), los múltiples "
            "traspasos millonarios de Romelu Lukaku (Chelsea, Man United, Inter) y Kevin De "
            "Bruyne (€76.0M al Man City). Solo Lukaku conecta seis clubes élite en Esto y Aquello."
        ),
    },
    {
        "entity_type": "nation",
        "slug": "morocco",
        "country_wikidata_url": "https://www.wikidata.org/entity/Q1028",
        "team_wikidata_url": "https://www.wikidata.org/entity/Q207337",
        "es_slug": "marruecos",
        "en_path": "/nations/morocco/",
        "es_path": "/es/selecciones/marruecos/",
        "name_en": "Morocco",
        "name_es": "Marruecos",
        "dataset_nationality": "Morocco",
        "titles_count": 0,
        "title_years": "",
        "best_finish_en": "Semi-finals (2022) · First African Semi-Finalist",
        "best_finish_es": "Semifinales (2022) · Histórico de África",
        "accent": "#10b981",
        "icon": "public",
        "blurb_en": (
            "2022 World Cup semi-finalists Morocco: verified Transfermarkt transfer records "
            "(Achraf Hakimi, Hakim Ziyech, Youssef En-Nesyri), Atlas Lions icons, and World Cup trivia."
        ),
        "blurb_es": (
            "Marruecos, semifinalista del Mundial 2022: récords verificados de fichajes "
            "(Achraf Hakimi, Hakim Ziyech, Youssef En-Nesyri), Leones del Atlas y trivia."
        ),
        "tactics_en": (
            "Achraf Hakimi headlines Morocco's Transfermarkt table with moves to PSG (€68.0M) and "
            "Inter Milan (€43.0M), backed by Hakim Ziyech, Nayef Aguerd, and Brahim Díaz. "
            "Hakimi's Real Madrid–Dortmund–Inter–PSG résumé makes him one of the highest-value "
            "answers across European and World Cup boards."
        ),
        "tactics_es": (
            "Achraf Hakimi encabeza la tabla marroquí con sus traspasos al PSG (€68.0M) e Inter "
            "(€43.0M), escoltado por Hakim Ziyech, Nayef Aguerd y Brahim Díaz. Su trayectoria "
            "Real Madrid–Dortmund–Inter–PSG lo convierte en una respuesta estrella en todo Playmaker."
        ),
    },
]

SPECIAL_ENTITY_HUB_CONFIGS = [
    {
        "entity_type": "competition",
        "slug": "europa-league",
        "en_path": "/leagues/europa-league/",
        "es_path": "/es/ligas/europa-league/",
        "name_en": "UEFA Europa League",
        "name_es": "UEFA Europa League",
        "wikidata_url": "https://www.wikidata.org/entity/Q18760",
        "accent": "#f59e0b",
        "icon": "emoji_events",
        "og_image_slug": "league-europa-league",
        "blurb_en": (
            "Explore 140 verified UEFA Europa League top-scorer entries across 14 Transfermarkt "
            "seasons (2012/13–2025/26) and jump straight into free daily football trivia."
        ),
        "blurb_es": (
            "Explora 140 registros verificados de máximos goleadores de la UEFA Europa League "
            "en 14 temporadas de Transfermarkt (2012/13–2025/26) y juega trivia diaria gratis."
        ),
    },
    {
        "entity_type": "award",
        "slug": "ballon-dor",
        "en_path": "/awards/ballon-dor/",
        "es_path": "/es/premios/balon-de-oro/",
        "pt_path": "/pt/premios/bola-de-ouro/",
        "name_en": "Ballon d'Or",
        "name_es": "Balón de Oro",
        "name_pt": "Bola de Ouro",
        "wikidata_url": "https://www.wikidata.org/entity/Q166177",
        "accent": "#f59e0b",
        "icon": "military_tech",
        "og_image_slug": "award-ballon-dor",
        "blurb_en": (
            "Explore 34 Wikidata-verified Ballon d'Or legends (1956–2025) from Playmaker's "
            "honours registry, complete with career clubs, nationalities, and instant trivia modes."
        ),
        "blurb_es": (
            "Explora 34 leyendas del Balón de Oro verificadas en Wikidata (1956–2025) en el "
            "registro de honores de Playmaker, con clubes, nacionalidades y modos diarios."
        ),
        "blurb_pt": (
            "Explore lendas verificadas da Bola de Ouro (1956–2025) no registro de títulos do "
            "Playmaker, com clubes de carreira, nacionalidades e modos diários de trivia."
        ),
    },
    {
        "entity_type": "award",
        "slug": "champions-league-winners",
        "en_path": "/awards/champions-league-winners/",
        "es_path": "/es/premios/ganadores-champions-league/",
        "pt_path": "/pt/premios/campeoes-champions-league/",
        "name_en": "UEFA Champions League Winners",
        "name_es": "Ganadores de la Champions League",
        "name_pt": "Campeões da Champions League",
        "wikidata_url": "https://www.wikidata.org/entity/Q18756",
        "accent": "#0ea5e9",
        "icon": "emoji_events",
        "og_image_slug": "award-champions-league-winners",
        "blurb_en": (
            "Browse 521 Wikidata-verified UEFA Champions League winners from Playmaker's honours "
            "registry, play an instant player-naming quiz, and explore career clubs and nationalities."
        ),
        "blurb_es": (
            "Explora 521 ganadores de la UEFA Champions League verificados en Wikidata en el "
            "registro de honores de Playmaker, juega un reto instantáneo y revisa clubes y países."
        ),
        "blurb_pt": (
            "Explore campeões verificados da UEFA Champions League no registro de títulos do "
            "Playmaker, jogue o desafio instantâneo e filtre por país e clubes."
        ),
    },
    {
        "entity_type": "award",
        "slug": "world-cup-winners",
        "en_path": "/awards/world-cup-winners/",
        "es_path": "/es/premios/ganadores-mundial/",
        "pt_path": "/pt/premios/campeoes-copa-do-mundo/",
        "name_en": "FIFA World Cup Winners",
        "name_es": "Campeones del Mundial",
        "name_pt": "Campeões da Copa do Mundo",
        "wikidata_url": "https://www.wikidata.org/entity/Q19317",
        "accent": "#10b981",
        "icon": "public",
        "og_image_slug": "award-world-cup-winners",
        "blurb_en": (
            "Browse 206 Wikidata-verified FIFA World Cup winners from Playmaker's honours "
            "registry, play an instant player-naming challenge, and explore champion nations."
        ),
        "blurb_es": (
            "Explora 206 campeones de la Copa Mundial de la FIFA verificados en Wikidata en el "
            "registro de honores de Playmaker, juega un reto instantáneo y revisa selecciones."
        ),
        "blurb_pt": (
            "Explore campeões verificados da Copa do Mundo da FIFA no registro de títulos do "
            "Playmaker, jogue o desafio instantâneo e consulte o palmarés oficial."
        ),
    },
]

# Deterministic verified-data quality gate thresholds
CLUB_HUB_MIN_TRANSFERS = 10
CLUB_HUB_MIN_LEGENDS = 7
CLUB_HUB_MIN_PASSPORT_ROWS = 24
CLUB_HUB_MIN_CROSS_MODE_RECORDS = 50
CLUB_HUB_MIN_POPULATED_TABLES = 2
EUROPA_LEAGUE_MIN_SCORER_ROWS = 100
BALLON_DOR_MIN_LEGENDS = 30
UCL_WINNERS_MIN_LEGENDS = 400
WORLD_CUP_WINNERS_MIN_LEGENDS = 180
MICRO_TRIVIA_MAX_PAYLOAD_BYTES = 15 * 1024

ALL_ENTITY_HUB_CONFIGS = CLUB_HUB_CONFIGS + NATION_HUB_CONFIGS + SPECIAL_ENTITY_HUB_CONFIGS
ENTITY_DIRECTORY_ROUTES = [
    ("/clubs/", "/es/clubes/"),
    ("/nations/", "/es/selecciones/"),
    ("/awards/", "/es/premios/"),
]
PT_ENTITY_DIRECTORY_ROUTES = [
    ("/clubs/", "/es/clubes/", "/pt/clubes/"),
    ("/nations/", "/es/selecciones/", "/pt/selecoes/"),
    ("/awards/", "/es/premios/", "/pt/premios/"),
]
ENTITY_HUB_ROUTES = [(c["en_path"], c["es_path"]) for c in ALL_ENTITY_HUB_CONFIGS]
ALL_ENTITY_ROUTES = ENTITY_DIRECTORY_ROUTES + ENTITY_HUB_ROUTES

PT_ENTITY_COPY = {
    "flamengo": {
        "pt_path": "/pt/clubes/flamengo/",
        "name_pt": "Flamengo",
        "league_pt": "Brasileirão Série A",
        "league_pt_path": "/pt/ligas/brasileirao/",
        "blurb_pt": (
            "Explore as maiores contratações verificadas do Flamengo no Transfermarkt, selos de "
            "Passaporte FC e lendas rubro-negras do Brasileirão e da Copa Libertadores."
        ),
        "tactics_pt": (
            "O Flamengo concentra recordes históricos de transferências do futebol brasileiro "
            "padronizados em euros (€) no Transfermarkt e conecta diretamente o Brasileirão e a "
            "Copa Libertadores às cinco grandes ligas europeias por meio de craques como Zico, "
            "Vinícius Júnior, Lucas Paquetá, Adriano, Júlio César e Gabigol."
        ),
    },
    "palmeiras": {
        "pt_path": "/pt/clubes/palmeiras/",
        "name_pt": "Palmeiras",
        "league_pt": "Brasileirão Série A",
        "league_pt_path": "/pt/ligas/brasileirao/",
        "blurb_pt": (
            "Confira as contratações recordes verificadas do Palmeiras no Transfermarkt, selos "
            "de Passaporte FC e ídolos alviverdes do Brasileirão e da Libertadores."
        ),
        "tactics_pt": (
            "O Palmeiras reúne transferências verificadas em euros (€) no Transfermarkt e forma "
            "uma ponte de elite entre o Brasileirão, a Copa Libertadores e a Europa com nomes "
            "como Endrick, Estêvão, Gabriel Jesus, Roberto Carlos, Rivaldo e Cafu."
        ),
    },
    "benfica": {
        "pt_path": "/pt/clubes/benfica/",
        "name_pt": "Benfica",
        "league_pt": "Liga dos Campeões",
        "league_pt_path": "/pt/ligas/champions-league/",
        "blurb_pt": (
            "Explore o bicampeão europeu Benfica: contratações recordes no Transfermarkt, selos "
            "de Passaporte FC, escalações clássicas da Champions e lendas da Luz."
        ),
        "tactics_pt": (
            "O Benfica é uma das maiores pontes de talento entre o futebol sul-americano e a "
            "elite europeia. Enzo Fernández, Darwin Núñez e Orkun Kökçü lideram o ranking em "
            "euros (€), enquanto Eusébio, Ángel Di María, Rúben Dias, Bernardo Silva e Jonas "
            "conectam Brasil, Argentina, Portugal e Premier League."
        ),
    },
    "porto": {
        "pt_path": "/pt/clubes/porto/",
        "name_pt": "FC Porto",
        "league_pt": "Liga dos Campeões",
        "league_pt_path": "/pt/ligas/champions-league/",
        "blurb_pt": (
            "Explore o bicampeão europeu FC Porto: transferências verificadas no Transfermarkt, "
            "selos de Passaporte FC e lendas dos Dragões na história da Liga dos Campeões."
        ),
        "tactics_pt": (
            "O FC Porto mantém uma conexão histórica entre Brasil, Colômbia, Espanha e Europa "
            "no Transfermarkt. Deco, Pepe, Hulk, Éder Militão, Radamel Falcao, James Rodríguez "
            "e Luis Díaz tornam os Dragões um dos clubes mais valiosos nos desafios diários."
        ),
    },
    "sporting-cp": {
        "pt_path": "/pt/clubes/sporting-cp/",
        "name_pt": "Sporting CP",
        "league_pt": "Liga dos Campeões",
        "league_pt_path": "/pt/ligas/champions-league/",
        "blurb_pt": (
            "Explore as contratações verificadas do Sporting CP no Transfermarkt, selos de "
            "Passaporte FC e crias lendárias de Alcochete como Cristiano Ronaldo e Luís Figo."
        ),
        "tactics_pt": (
            "Manuel Ugarte, Viktor Gyökeres e Luis Suárez lideram a tabela verificada em euros "
            "(€) do Sporting CP no Transfermarkt, enquanto a formação de Alcochete (Cristiano "
            "Ronaldo, Luís Figo, Bruno Fernandes, Rafael Leão e Nuno Mendes) conecta facilmente "
            "Premier League, La Liga, Serie A e Ligue 1."
        ),
    },
    "brazil": {
        "pt_path": "/pt/selecoes/brasil/",
        "name_pt": "Brasil",
        "blurb_pt": (
            "Explore a pentacampeã Seleção Brasileira no Transfermarkt: maiores transferências "
            "em euros (€), campeões mundiais, lendas e modos diários de trivia em português."
        ),
        "tactics_pt": (
            "O Brasil lidera o futebol mundial com cinco títulos de Copa do Mundo (1958, 1962, "
            "1970, 1994, 2002) e dezenas de transferências recordes verificadas no Transfermarkt "
            "encabeçadas por Neymar (€222.0M) e Philippe Coutinho (€135.0M). Domine os tabuleiros "
            "combinando ícones do Brasileirão, da Libertadores e das ligas europeias."
        ),
    },
    "portugal": {
        "pt_path": "/pt/selecoes/portugal/",
        "name_pt": "Portugal",
        "best_finish_pt": "3º lugar (1966) · Eurocopa 2016",
        "blurb_pt": (
            "Explore a Seleção de Portugal no Transfermarkt: maiores transferências em euros (€), "
            "lendas verificadas da Liga dos Campeões e modos diários de trivia em português."
        ),
        "tactics_pt": (
            "João Félix (€127.2M) e Cristiano Ronaldo (€117.0M) lideram a tabela portuguesa no "
            "Transfermarkt. Com craques distribuídos por Benfica, FC Porto, Sporting CP, Premier "
            "League, La Liga e Serie A, Portugal é uma das seleções mais versáteis no Passaporte "
            "FC e em Top Transferências."
        ),
    },
    "real-madrid": {
        "pt_path": "/pt/clubes/real-madrid/",
        "name_pt": "Real Madrid",
        "league_pt": "La Liga",
        "league_pt_path": "/pt/ligas/la-liga/",
        "blurb_pt": (
            "Explore as contratações recordes verificadas do Real Madrid no Transfermarkt, selos "
            "de Passaporte FC, escalações históricas da Champions e lendas merengues."
        ),
        "tactics_pt": (
            "O arquivo do Real Madrid no Transfermarkt combina marcos da era galáctica com "
            "contratações acima de €100M como Jude Bellingham, Eden Hazard e Gareth Bale. Todas "
            "as taxas em Top Transferências são padronizadas em euros (€) sem empréstimos, e o "
            "Passaporte FC premia a memória de craques brasileiros, franceses e croatas desde 1990."
        ),
    },
    "barcelona": {
        "pt_path": "/pt/clubes/barcelona/",
        "name_pt": "Barcelona",
        "league_pt": "La Liga",
        "league_pt_path": "/pt/ligas/la-liga/",
        "blurb_pt": (
            "Domine as contratações recordes do FC Barcelona no Transfermarkt, selos internacionais "
            "de Passaporte FC, escalações clássicas da Champions e lendas verificadas."
        ),
        "tactics_pt": (
            "A tabela de Top Transferências do Barcelona destaca os investimentos pós-2017 "
            "(Philippe Coutinho, Ousmane Dembélé, Antoine Griezmann) ao lado de Neymar, Luis "
            "Suárez e Zlatan Ibrahimović. Em Isto & Aquilo e Corrente de Jogadores, lembre das "
            "pontes históricas entre Brasil, Ajax, Premier League e Camp Nou."
        ),
    },
    "manchester-city": {
        "pt_path": "/pt/clubes/manchester-city/",
        "name_pt": "Manchester City",
        "league_pt": "Premier League",
        "league_pt_path": "/pt/ligas/premier-league/",
        "blurb_pt": (
            "Confira as maiores contratações do Manchester City em euros no Transfermarkt, selos "
            "de Passaporte FC, escalações campeãs e ídolos da era moderna."
        ),
        "tactics_pt": (
            "O Manchester City concentra contratações de alto valor na Premier League padronizadas "
            "em euros (€), como Jack Grealish, Josko Gvardiol, Kevin De Bruyne, Rodri e Erling "
            "Haaland. Brasileiros como Ederson, Fernandinho e Gabriel Jesus conectam o clube "
            "diretamente ao Brasileirão e à Seleção Brasileira nos desafios diários."
        ),
    },
    "liverpool": {
        "pt_path": "/pt/clubes/liverpool/",
        "name_pt": "Liverpool",
        "league_pt": "Premier League",
        "league_pt_path": "/pt/ligas/premier-league/",
        "blurb_pt": (
            "Explore os recordes de transferência do Liverpool no Transfermarkt, selos de "
            "Passaporte FC em Anfield, escalações épicas da Champions e lendas dos Reds."
        ),
        "tactics_pt": (
            "As maiores taxas do Liverpool em euros (€) passam por Darwin Núñez, Virgil van Dijk, "
            "Dominik Szoboszlai e Alisson Becker, sempre sem rumores de bônus. Em Passaporte FC e "
            "Corrente de Jogadores, nomes como Alisson, Fabinho, Roberto Firmino, Philippe Coutinho "
            "e Luis Díaz formam conexões diretas com a América do Sul."
        ),
    },
    "arsenal": {
        "pt_path": "/pt/clubes/arsenal/",
        "name_pt": "Arsenal",
        "league_pt": "Premier League",
        "league_pt_path": "/pt/ligas/premier-league/",
        "blurb_pt": (
            "Consulte as contratações recordes do Arsenal em euros no Transfermarkt, selos de "
            "Passaporte FC dos Invencíveis até hoje, escalações clássicas e lendas."
        ),
        "tactics_pt": (
            "O ranking de transferências do Arsenal é liderado por Declan Rice, Nicolas Pépé, "
            "Kai Havertz e Pierre-Emerick Aubameyang em euros (€). No Passaporte FC, o elenco "
            "francês da era Wenger e a forte base brasileira recente (Gabriel Jesus, Gabriel "
            "Martinelli, Gabriel Magalhães) resolvem múltiplos quadrantes."
        ),
    },
    "chelsea": {
        "pt_path": "/pt/clubes/chelsea/",
        "name_pt": "Chelsea",
        "league_pt": "Premier League",
        "league_pt_path": "/pt/ligas/premier-league/",
        "blurb_pt": (
            "Explore as transferências recordes do Chelsea no Transfermarkt, selos globais de "
            "Passaporte FC, escalações campeãs da Champions e lendas de Stamford Bridge."
        ),
        "tactics_pt": (
            "O Chelsea reúne algumas das maiores taxas da história da Premier League em euros (€), "
            "incluindo Enzo Fernández, Moisés Caicedo, Romelu Lukaku e Kepa Arrizabalaga. A lista "
            "de brasileiros em Stamford Bridge (Thiago Silva, David Luiz, Oscar, Ramires, Willian) "
            "é um atalho valioso em Isto & Aquilo e Jogou Com."
        ),
    },
    "manchester-united": {
        "pt_path": "/pt/clubes/manchester-united/",
        "name_pt": "Manchester United",
        "league_pt": "Premier League",
        "league_pt_path": "/pt/ligas/premier-league/",
        "blurb_pt": (
            "Verifique os recordes de transferências do Manchester United no Transfermarkt, selos "
            "de Passaporte FC, escalações clássicas e lendas de Old Trafford."
        ),
        "tactics_pt": (
            "O top 10 de transferências do Manchester United fica concentrado entre €70M e €105M "
            "(Paul Pogba, Antony, Harry Maguire, Jadon Sancho, Romelu Lukaku), tornando essencial "
            "conhecer os valores em euros (€). Em Escalação e Jogou Com, revise os elencos de "
            "1999, 2008 e os craques ingleses, portugueses, brasileiros e argentinos recentes."
        ),
    },
    "paris-saint-germain": {
        "pt_path": "/pt/clubes/paris-saint-germain/",
        "name_pt": "Paris Saint-Germain",
        "league_pt": "Ligue 1",
        "league_pt_path": "/pt/ligas/ligue-1/",
        "blurb_pt": (
            "Explore as contratações recordes do PSG no Transfermarkt (Neymar, Mbappé), selos de "
            "Passaporte FC, escalações da Champions e lendas do Parc des Princes."
        ),
        "tactics_pt": (
            "O Paris Saint-Germain detém as duas maiores transferências da história no "
            "Transfermarkt: Neymar (€222.0M em 2017) e Kylian Mbappé (€180.0M em 2018, na compra "
            "definitiva). A histórica colônia brasileira do PSG (Raí, Ronaldinho, Thiago Silva, "
            "Marquinhos, Neymar) desbloqueia inúmeras combinações nos jogos diários."
        ),
    },
    "bayern-munich": {
        "pt_path": "/pt/clubes/bayern-munich/",
        "name_pt": "Bayern de Munique",
        "league_pt": "Bundesliga",
        "league_pt_path": "/pt/ligas/bundesliga/",
        "blurb_pt": (
            "Confira os recordes de transferências do Bayern de Munique no Transfermarkt, selos "
            "de Passaporte FC, escalações da Champions e lendas da Bundesliga."
        ),
        "tactics_pt": (
            "Harry Kane, Lucas Hernández, Matthijs de Ligt e Kim Min-jae lideram o ranking em "
            "euros (€) do Bayern de Munique no Transfermarkt. Em Isto & Aquilo e Passaporte FC, "
            "lembre dos brasileiros que marcaram época na Baviera (Lúcio, Zé Roberto, Élber, "
            "Rafinha, Philippe Coutinho) e das pontes com Real Madrid e Juventus."
        ),
    },
    "ac-milan": {
        "pt_path": "/pt/clubes/ac-milan/",
        "name_pt": "AC Milan",
        "league_pt": "Serie A",
        "league_pt_path": "/pt/ligas/serie-a/",
        "blurb_pt": (
            "Explore as contratações verificadas do AC Milan no Transfermarkt, selos de Passaporte "
            "FC, escalações heptacampeãs europeias e lendas rossoneras."
        ),
        "tactics_pt": (
            "O AC Milan conecta a era dourada da Serie A (Kaká, Ronaldo, Ronaldinho, Cafu, Dida, "
            "Shevchenko, Maldini) a contratações modernas em euros (€) como Rafael Leão, Lucas "
            "Paquetá e Christian Pulisic. Em Corrente de Jogadores, craques que passaram por "
            "Milan, Inter e Juventus resolvem tabuleiros italianos com facilidade."
        ),
    },
    "inter-milan": {
        "pt_path": "/pt/clubes/inter-milan/",
        "name_pt": "Inter de Milão",
        "league_pt": "Serie A",
        "league_pt_path": "/pt/ligas/serie-a/",
        "blurb_pt": (
            "Consulte as transferências recordes da Inter de Milão no Transfermarkt, selos de "
            "Passaporte FC, escalações da Tríplice Coroa e lendas nerazzurras."
        ),
        "tactics_pt": (
            "Romelu Lukaku, Christian Vieri, Achraf Hakimi e Nicolò Barella encabeçam o ranking "
            "da Inter de Milão no Transfermarkt. Para jogadores brasileiros, lembrar do elenco da "
            "Tríplice Coroa de 2010 (Júlio César, Maicon, Lúcio) além de Ronaldo Fenômeno e "
            "Adriano desbloqueia respostas raras em Escalação e Passaporte FC."
        ),
    },
    "juventus": {
        "pt_path": "/pt/clubes/juventus/",
        "name_pt": "Juventus",
        "league_pt": "Serie A",
        "league_pt_path": "/pt/ligas/serie-a/",
        "blurb_pt": (
            "Explore as contratações recordes da Juventus no Transfermarkt (Cristiano Ronaldo, "
            "Higuaín), selos de Passaporte FC, escalações clássicas e lendas de Turim."
        ),
        "tactics_pt": (
            "Cristiano Ronaldo (€117.0M), Gonzalo Higuaín (€90.0M), Matthijs de Ligt e Dušan "
            "Vlahović lideram a tabela verificada da Juventus em euros (€). A Velha Senhora é "
            "uma ponte de elite entre Serie A, Real Madrid, Premier League e seleção italiana "
            "em Isto & Aquilo e Corrente de Jogadores."
        ),
    },
    "atletico-madrid": {
        "pt_path": "/pt/clubes/atletico-madrid/",
        "name_pt": "Atlético de Madrid",
        "league_pt": "La Liga",
        "league_pt_path": "/pt/ligas/la-liga/",
        "blurb_pt": (
            "Confira as contratações recordes do Atlético de Madrid no Transfermarkt, selos de "
            "Passaporte FC, escalações da era Simeone e lendas colchoneras."
        ),
        "tactics_pt": (
            "João Félix (€127.2M), Julián Álvarez, Thomas Lemar e Diego Costa comandam a tabela "
            "do Atlético de Madrid em euros (€). A forte presença de brasileiros, argentinos e "
            "uruguaios sob Diego Simeone (Filipe Luís, Miranda, Diego Godín, Luis Suárez, "
            "Antoine Griezmann) garante cruzamentos valiosos em todos os modos diários."
        ),
    },
    "borussia-dortmund": {
        "pt_path": "/pt/clubes/borussia-dortmund/",
        "name_pt": "Borussia Dortmund",
        "league_pt": "Bundesliga",
        "league_pt_path": "/pt/ligas/bundesliga/",
        "blurb_pt": (
            "Explore as contratações verificadas do Borussia Dortmund no Transfermarkt, selos de "
            "Passaporte FC, escalações europeias e lendas da Muralha Amarela."
        ),
        "tactics_pt": (
            "O Borussia Dortmund combina contratações precisas na faixa de €30M–€35M (Ousmane "
            "Dembélé, Mats Hummels, Sébastien Haller) com uma das maiores fábricas de craques da "
            "Europa (Erling Haaland, Jude Bellingham, Robert Lewandowski). Em Destino da "
            "Transferência, lembre das vendas diretas do BVB para Bayern, Real Madrid e Premier League."
        ),
    },
    "river-plate": {
        "pt_path": "/pt/clubes/river-plate/",
        "name_pt": "River Plate",
        "league_pt": "Copa Libertadores",
        "league_pt_path": "/pt/ligas/copa-libertadores/",
        "blurb_pt": (
            "Explore as transferências verificadas do River Plate no Transfermarkt, selos de "
            "Passaporte FC e lendas milionárias da Copa Libertadores e do futebol mundial."
        ),
        "tactics_pt": (
            "O River Plate forma uma ponte histórica entre a Copa Libertadores, o futebol "
            "argentino e os gigantes europeus. Nomes revelados ou consagrados em Núñez como "
            "Enzo Fernández, Julián Álvarez, Gonzalo Higuaín, Javier Mascherano e Radamel Falcao "
            "destravam conexões rápidas em Corrente de Jogadores e Isto & Aquilo."
        ),
    },
    "argentina": {
        "pt_path": "/pt/selecoes/argentina/",
        "name_pt": "Argentina",
        "blurb_pt": (
            "Explore a tricampeã mundial Argentina no Transfermarkt: maiores transferências em "
            "euros (€), lendas da Albiceleste e modos diários de trivia da Copa."
        ),
        "tactics_pt": (
            "O ranking de transferências da Argentina é liderado por Enzo Fernández (€121.0M), "
            "Gonzalo Higuaín (€90.0M), Julián Álvarez e Ángel Di María. Craques argentinos "
            "conectam River Plate, Boca Juniors e Libertadores às grandes ligas europeias em "
            "Corrente de Jogadores, Top Transferências e Passaporte FC."
        ),
    },
    "france": {
        "pt_path": "/pt/selecoes/franca/",
        "name_pt": "França",
        "blurb_pt": (
            "Explore a bicampeã mundial França no Transfermarkt: transferências recordes (Kylian "
            "Mbappé €180M), lendas dos Bleus e modos diários de trivia em português."
        ),
        "tactics_pt": (
            "A França possui uma das tabelas mais profundas do Transfermarkt, liderada pela "
            "compra definitiva de Kylian Mbappé em 2018 (€180.0M, e não o empréstimo de 2017), "
            "Ousmane Dembélé, Antoine Griezmann e Paul Pogba. Jogadores franceses dominam os "
            "cruzamentos de Premier League, La Liga e Serie A."
        ),
    },
    "england": {
        "pt_path": "/pt/selecoes/inglaterra/",
        "name_pt": "Inglaterra",
        "blurb_pt": (
            "Explore a campeã mundial de 1966 Inglaterra: transferências recordes padronizadas "
            "em euros (€) no Transfermarkt, lendas inglesas e modos diários de trivia."
        ),
        "tactics_pt": (
            "Transferências inglesas são a maior armadilha de conversão entre libras (£) e euros "
            "(€). No Playmaker, todos os valores seguem o Transfermarkt em euros (€): Jude "
            "Bellingham, Jack Grealish, Declan Rice, Harry Kane e Harry Maguire lideram o ranking "
            "definitivo sem rumores de metas."
        ),
    },
    "germany": {
        "pt_path": "/pt/selecoes/alemanha/",
        "name_pt": "Alemanha",
        "blurb_pt": (
            "Explore a tetracampeã mundial Alemanha no Transfermarkt: maiores transferências em "
            "euros (€), lendas da Mannschaft e modos diários da Copa do Mundo."
        ),
        "tactics_pt": (
            "A tabela da Alemanha no Transfermarkt combina grandes movimentos recentes para a "
            "Premier League (Florian Wirtz, Kai Havertz) com clássicos como Timo Werner, Leroy "
            "Sané e Mesut Özil. Os campeões mundiais de 2014 são trunfos seguros em cruzamentos "
            "de Bundesliga, Champions League e Copa do Mundo."
        ),
    },
    "spain": {
        "pt_path": "/pt/selecoes/espanha/",
        "name_pt": "Espanha",
        "blurb_pt": (
            "Explore a campeã mundial de 2010 Espanha: transferências recordes no Transfermarkt, "
            "lendas da geração dourada de La Roja e modos diários de trivia."
        ),
        "tactics_pt": (
            "O ranking espanhol destaca marcos na Premier League como o recorde de goleiros de "
            "Kepa Arrizabalaga (€80.0M), Rodri, Álvaro Morata e Marc Cucurella. Em Corrente de "
            "Jogadores, Álvaro Morata e Cesc Fàbregas são duas das melhores pontes entre La Liga, "
            "Premier League e Serie A."
        ),
    },
    "italy": {
        "pt_path": "/pt/selecoes/italia/",
        "name_pt": "Itália",
        "blurb_pt": (
            "Explore a tetracampeã mundial Itália no Transfermarkt: transferências recordes em "
            "euros (€), lendas da Azzurra e modos diários da Copa e da Serie A."
        ),
        "tactics_pt": (
            "A Itália mescla recordes históricos da Serie A (Gianluigi Buffon, Christian Vieri) "
            "com grandes vendas modernas para Inglaterra e França (Sandro Tonali, Jorginho, "
            "Marco Verratti). Fique atento aos italianos que defenderam Juventus, Inter e AC "
            "Milan em Isto & Aquilo."
        ),
    },
    "uruguay": {
        "pt_path": "/pt/selecoes/uruguai/",
        "name_pt": "Uruguai",
        "blurb_pt": (
            "Explore o bicampeão mundial Uruguai no Transfermarkt: maiores transferências (Darwin "
            "Núñez, Luis Suárez, Edinson Cavani), lendas celestes e trivia da Copa."
        ),
        "tactics_pt": (
            "O Uruguai tem peso gigantesco nos modos do Playmaker: Darwin Núñez, Luis Suárez, "
            "Edinson Cavani, Manuel Ugarte e Federico Valverde lideram o ranking em euros (€). "
            "Atacantes multiclube como Suárez, Cavani e Diego Forlán desbloqueiam rotas valiosas "
            "entre Libertadores, Premier League, La Liga e Serie A."
        ),
    },
    "colombia": {
        "pt_path": "/pt/selecoes/colombia/",
        "name_pt": "Colômbia",
        "best_finish_pt": "Quartas de final (2014) · Copa América 2001",
        "blurb_pt": (
            "Explore a Seleção da Colômbia no Transfermarkt: transferências recordes (James "
            "Rodríguez, Luis Díaz, Radamel Falcao), lendas cafeteiras e trivia da Copa."
        ),
        "tactics_pt": (
            "James Rodríguez (€75.0M para o Real Madrid), Luis Díaz (Liverpool) e Radamel Falcao "
            "lideram o ranking colombiano no Transfermarkt. O FC Porto funciona como a principal "
            "porta de entrada europeia dos colombianos em Destino da Transferência e Corrente de "
            "Jogadores."
        ),
    },
    "netherlands": {
        "pt_path": "/pt/selecoes/holanda/",
        "name_pt": "Holanda",
        "best_finish_pt": "Vice-campeã (1974, 1978, 2010) · Euro 1988",
        "blurb_pt": (
            "Explore a Seleção da Holanda (Países Baixos) no Transfermarkt: recordes em euros (€), "
            "lendas da Laranja Mecânica e modos diários de trivia da Copa."
        ),
        "tactics_pt": (
            "Frenkie de Jong, Matthijs de Ligt, Virgil van Dijk e Antony/Cody Gakpo mostram o "
            "peso das vendas da Eredivisie (Ajax e PSV) no Transfermarkt. Craques holandeses como "
            "Clarence Seedorf, Arjen Robben e Ruud van Nistelrooy conectam facilmente Espanha, "
            "Itália, Alemanha e Inglaterra."
        ),
    },
    "croatia": {
        "pt_path": "/pt/selecoes/croacia/",
        "name_pt": "Croácia",
        "best_finish_pt": "Vice-campeã (2018) · 3º lugar (1998, 2022)",
        "blurb_pt": (
            "Explore a Seleção da Croácia no Transfermarkt: transferências recordes (Joško "
            "Gvardiol, Mateo Kovačić, Luka Modrić), lendas croatas e trivia da Copa."
        ),
        "tactics_pt": (
            "Joško Gvardiol (€90.0M), Mateo Kovačić e Luka Modrić lideram o ranking croata no "
            "Transfermarkt. Com campanhas recentes no pódio das Copas de 2018 e 2022, a Croácia "
            "oferece respostas de elite em Real Madrid, Manchester City, Chelsea, Inter e Bayern."
        ),
    },
}

PT_PILOT_ENTITY_ROUTES = [
    (cfg["en_path"], cfg["es_path"], PT_ENTITY_COPY[cfg["slug"]]["pt_path"])
    for cfg in (*CLUB_HUB_CONFIGS, *NATION_HUB_CONFIGS)
    if cfg["slug"] in PT_ENTITY_COPY
]
PT_AWARD_ROUTES = [
    (cfg["en_path"], cfg["es_path"], cfg["pt_path"])
    for cfg in SPECIAL_ENTITY_HUB_CONFIGS
    if cfg.get("entity_type") == "award" and cfg.get("pt_path")
]


def get_entity_pt_path(cfg):
    """Returns the Portuguese hub path for the 7 Lusophone pilot entities, or None."""
    entry = PT_ENTITY_COPY.get(cfg.get("slug", ""))
    return entry["pt_path"] if entry else None


def get_entity_routes(club_configs=None, nation_configs=None, special_configs=None):
    """Returns (en_path, es_path) pairs for directories and qualified entity hubs."""
    clubs = CLUB_HUB_CONFIGS if club_configs is None else club_configs
    nations = NATION_HUB_CONFIGS if nation_configs is None else nation_configs
    specials = SPECIAL_ENTITY_HUB_CONFIGS if special_configs is None else special_configs
    return ENTITY_DIRECTORY_ROUTES + [
        (c["en_path"], c["es_path"]) for c in (*clubs, *nations, *specials)
    ]


def _format_eur(amount):
    val = float(amount)
    if val >= 1_000_000:
        return f"€{val / 1_000_000:.1f}M"
    if val >= 1_000:
        return f"€{val / 1_000:.0f}K"
    return f"€{val:.0f}"


def load_entity_datasets(root_dir):
    """Deterministically loads all verified datasets needed for club & nation hubs."""
    with open(os.path.join(root_dir, "all_clubs.json"), encoding="utf-8") as f:
        all_clubs_raw = json.load(f)
    clubs_by_name = {}
    for c in all_clubs_raw:
        name = (c.get("name") or "").strip()
        if name:
            clubs_by_name[name] = c

    with open(os.path.join(root_dir, "all_players.json"), encoding="utf-8") as f:
        all_players_raw = json.load(f)
    players_by_nat = defaultdict(list)
    for p in all_players_raw:
        nat = (p.get("Nationality") or "").strip()
        if nat:
            players_by_nat[nat].append(p)

    with open(os.path.join(root_dir, "historical_careers.json"), encoding="utf-8") as f:
        historical_careers = json.load(f)

    career_stats_by_pid = {}
    career_stats_by_name = {}
    stats_summary_path = os.path.join(root_dir, "data", "player_career_stats_summary.json")
    if os.path.isfile(stats_summary_path):
        with open(stats_summary_path, encoding="utf-8") as f:
            stats_summary_raw = json.load(f)
        profiles_map = (
            stats_summary_raw.get("profiles", {}) if isinstance(stats_summary_raw, dict) else {}
        )
        if isinstance(profiles_map, dict):
            for key_pid, profile in profiles_map.items():
                if not isinstance(profile, dict):
                    continue
                pid_str = str(profile.get("player_id") or key_pid or "").strip()
                if pid_str:
                    career_stats_by_pid[pid_str] = profile
                norm_name = _normalize_player_key(profile.get("name"))
                if norm_name and norm_name not in career_stats_by_name:
                    career_stats_by_name[norm_name] = profile

    with open(os.path.join(root_dir, "data", "honours_registry.json"), encoding="utf-8") as f:
        honours_raw = json.load(f)
    honours_by_pid = defaultdict(set)
    honours_by_name = defaultdict(set)
    for h in honours_raw.get("honours", []):
        hid = h.get("id")
        if not hid:
            continue
        for entry in h.get("entries", []):
            if not isinstance(entry, dict):
                continue
            pid = entry.get("player_id")
            if pid is not None:
                honours_by_pid[str(pid)].add(hid)
            cname = (entry.get("canonical_name") or "").strip().lower()
            if cname:
                honours_by_name[cname].add(hid)
        for pname in h.get("players", []):
            if isinstance(pname, str) and pname.strip():
                honours_by_name[pname.strip().lower()].add(hid)

    transfers_by_club = defaultdict(list)
    with open(os.path.join(root_dir, "daily_transfer_games.csv"), encoding="utf-8") as f:
        for row in csv.DictReader(f):
            transfers_by_club[row["selected_club"]].append(row)

    nat_transfers = defaultdict(list)
    with open(
        os.path.join(root_dir, "daily_nationality_transfer_games.csv"), encoding="utf-8"
    ) as f:
        for row in csv.DictReader(f):
            nat_transfers[row["selected_nationality"]].append(row)

    passport_by_club = defaultdict(list)
    with open(os.path.join(root_dir, "daily_passport_fc_games.csv"), encoding="utf-8") as f:
        for row in csv.DictReader(f):
            passport_by_club[row["club"]].append(row)

    linem_by_club = defaultdict(list)
    with open(os.path.join(root_dir, "daily_linem_up_games.csv"), encoding="utf-8") as f:
        for row in csv.DictReader(f):
            home = (row.get("home_club_name") or "").strip()
            away = (row.get("away_club_name") or "").strip()
            if home:
                linem_by_club[home].append(row)
            if away and away != home:
                linem_by_club[away].append(row)

    with open(os.path.join(root_dir, "data", "world_cup_linem_up.json"), encoding="utf-8") as f:
        wc_linem_raw = json.load(f)
    wc_linem_by_nat = defaultdict(list)
    for m in wc_linem_raw:
        home = (m.get("home_club_name") or "").strip()
        away = (m.get("away_club_name") or "").strip()
        if home:
            wc_linem_by_nat[home].append(m)
        if away and away != home:
            wc_linem_by_nat[away].append(m)

    europa_league_scorers = []
    scorers_path = os.path.join(root_dir, "daily_scorers_games.csv")
    if os.path.isfile(scorers_path):
        with open(scorers_path, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                target = (row.get("selected_target") or "").strip()
                if "europa league" in target.lower():
                    europa_league_scorers.append(row)

    ballon_dor_honour = next(
        (h for h in honours_raw.get("honours", []) if h.get("id") == "ballon_dor"),
        {"id": "ballon_dor", "entries": [], "players": [], "total_resolved": 0},
    )
    ucl_winner_honour = next(
        (h for h in honours_raw.get("honours", []) if h.get("id") == "ucl_winner"),
        {"id": "ucl_winner", "entries": [], "players": [], "total_resolved": 0},
    )
    world_cup_winner_honour = next(
        (h for h in honours_raw.get("honours", []) if h.get("id") == "world_cup_winner"),
        {"id": "world_cup_winner", "entries": [], "players": [], "total_resolved": 0},
    )

    daily_csv_lines = []
    for csv_path in sorted(glob.glob(os.path.join(root_dir, "daily_*.csv"))):
        with open(csv_path, encoding="utf-8") as f:
            daily_csv_lines.extend(f.readlines()[1:])

    return {
        "clubs_by_name": clubs_by_name,
        "players_by_nat": players_by_nat,
        "historical_careers": historical_careers,
        "career_stats_by_pid": career_stats_by_pid,
        "career_stats_by_name": career_stats_by_name,
        "honours_by_pid": honours_by_pid,
        "honours_by_name": honours_by_name,
        "transfers_by_club": transfers_by_club,
        "nat_transfers": nat_transfers,
        "passport_by_club": passport_by_club,
        "linem_by_club": linem_by_club,
        "wc_linem_by_nat": wc_linem_by_nat,
        "europa_league_scorers": europa_league_scorers,
        "ballon_dor_honour": ballon_dor_honour,
        "ucl_winner_honour": ucl_winner_honour,
        "world_cup_winner_honour": world_cup_winner_honour,
        "daily_csv_lines": daily_csv_lines,
    }


def _dedupe_top_transfers(rows, limit=10):
    seen = set()
    cleaned = []
    for r in rows:
        fee = float(r.get("transfer_fee") or 0)
        pid = str(r.get("player_id") or r.get("player_name"))
        yr = (r.get("transfer_date") or "")[:4]
        key = (pid, r.get("to_club_name", ""), yr)
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(
            {
                "player_name": r.get("player_name", ""),
                "from_club": r.get("from_club_name", ""),
                "to_club": r.get("to_club_name", ""),
                "fee": fee,
                "fee_str": _format_eur(fee),
                "year": yr or "—",
            }
        )
    cleaned.sort(key=lambda x: (-x["fee"], x["player_name"]))
    return cleaned[:limit]


def _format_sample_players(raw) -> str:
    """Parse JSON-encoded sample_players arrays into comma-separated player names."""
    if raw is None:
        return ""
    if isinstance(raw, (list, tuple)):
        return ", ".join(str(item).strip() for item in raw if str(item).strip())
    text = str(raw).strip()
    if not text:
        return ""
    if text.startswith("["):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                return ", ".join(str(item).strip() for item in parsed if str(item).strip())
        except (json.JSONDecodeError, TypeError, ValueError):
            return text
    return text


def _dedupe_passport_stamps(rows, limit=8):
    diff_order = {"Easy": 0, "Medium": 1, "Hard": 2, "The Unicorn": 3}
    seen = set()
    cleaned = []
    for r in rows:
        key = (r.get("difficulty", ""), r.get("nationality", ""))
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(
            {
                "difficulty": r.get("difficulty", ""),
                "nationality": r.get("nationality", ""),
                "pool_size": int(r.get("pool_size") or 0),
                "sample_players": _format_sample_players(r.get("sample_players", "")),
            }
        )
    cleaned.sort(
        key=lambda x: (diff_order.get(x["difficulty"], 9), x["pool_size"], x["nationality"])
    )
    # Pick 2 per difficulty tier when available for balanced coverage
    selected = []
    by_diff = defaultdict(list)
    for item in cleaned:
        by_diff[item["difficulty"]].append(item)
    for tier in ("Easy", "Medium", "Hard", "The Unicorn"):
        selected.extend(by_diff.get(tier, [])[:2])
    return selected[:limit]


def _dedupe_linem_matches(rows, limit=6):
    seen = set()
    cleaned = []
    for r in rows:
        clash = (
            r.get("clash_name") or f"{r.get('home_club_name', '')} vs {r.get('away_club_name', '')}"
        )
        season = r.get("season", "")
        key = (clash, season)
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(
            {
                "clash": clash,
                "season": season,
                "date": r.get("date", ""),
                "stadium": r.get("stadium", ""),
                "competition": r.get("competition_name") or r.get("competition", ""),
            }
        )
    cleaned.sort(key=lambda x: (x["date"], x["clash"]), reverse=True)
    return cleaned[:limit]


def _count_cross_mode_records(club_name, datasets):
    if not club_name:
        return 0
    return sum(1 for line in datasets.get("daily_csv_lines", ()) if club_name in line)


def _collect_entity_legends(
    datasets,
    predicate,
    *,
    weights,
    include_nationality=False,
    include_clubs=False,
):
    """Collects and ranks historical career legends matching predicate with honours union."""
    bdo_w, wc_w, ucl_w = weights
    honours_by_pid = datasets["honours_by_pid"]
    honours_by_name = datasets["honours_by_name"]
    legends = []
    for pname, info in datasets["historical_careers"].items():
        if not predicate(info):
            continue
        pid = str(info.get("player_id") or "")
        hset = honours_by_pid.get(pid, set()) | honours_by_name.get(pname.strip().lower(), set())
        clubs = info.get("clubs", [])
        entry = {
            "name": pname,
            "position": info.get("position", ""),
            "club_count": len(clubs),
            "ucl": "ucl_winner" in hset,
            "wc": "world_cup_winner" in hset,
            "bdo": "ballon_dor" in hset,
        }
        if include_nationality:
            entry["nationality"] = info.get("nationality", "")
        if include_clubs:
            entry["clubs"] = clubs[:4]
        legends.append(entry)
    legends.sort(
        key=lambda x: (
            -(int(x["bdo"]) * bdo_w + int(x["wc"]) * wc_w + int(x["ucl"]) * ucl_w),
            -x["club_count"],
            x["name"],
        )
    )
    return legends


def compute_club_records(cfg, datasets):
    t_rows = _dedupe_top_transfers(
        datasets["transfers_by_club"].get(cfg["transfer_club"], []), limit=10
    )
    raw_passport_rows = datasets["passport_by_club"].get(cfg["passport_club"], [])
    p_rows = _dedupe_passport_stamps(raw_passport_rows, limit=8)
    l_rows = _dedupe_linem_matches(datasets["linem_by_club"].get(cfg["linem_club"], []), limit=6)
    all_linem_count = len(
        {
            (r.get("clash_name", ""), r.get("season", ""))
            for r in datasets["linem_by_club"].get(cfg["linem_club"], [])
        }
    )

    legends = _collect_entity_legends(
        datasets,
        lambda info: cfg["legends_club"] in info.get("clubs", []),
        weights=(3, 2, 1),
        include_nationality=True,
    )

    club_meta = datasets["clubs_by_name"].get(cfg["all_clubs_name"], {})
    populated_tables = sum(1 for rows in (t_rows, p_rows, l_rows, legends[:8]) if rows)
    cross_mode_records = _count_cross_mode_records(cfg["transfer_club"], datasets)
    return {
        "top_transfers": t_rows,
        "passport_stamps": p_rows,
        "passport_rows_count": len(raw_passport_rows),
        "linem_matches": l_rows,
        "linem_count": all_linem_count,
        "legends": legends[:8],
        "legends_total": len(legends),
        "ucl_legends_count": sum(1 for x in legends if x["ucl"]),
        "market_value": club_meta.get("market_value") or 0,
        "cross_mode_records": cross_mode_records,
        "populated_tables": populated_tables,
    }


def evaluate_club_hub_gate(cfg, rec, datasets=None):
    """Deterministic quality gate blocking thin or under-threshold club hubs from publishing."""
    transfers_count = len(rec.get("top_transfers", []))
    legends_count = int(rec.get("legends_total", 0))
    passport_rows = int(rec.get("passport_rows_count", 0))
    if passport_rows == 0 and datasets is not None:
        passport_rows = len(datasets.get("passport_by_club", {}).get(cfg["passport_club"], []))
    cross_mode_records = int(rec.get("cross_mode_records", 0))
    populated_tables = int(rec.get("populated_tables", 0))

    meets_transfers = transfers_count >= CLUB_HUB_MIN_TRANSFERS
    meets_legends = legends_count >= CLUB_HUB_MIN_LEGENDS
    meets_breadth = (passport_rows >= CLUB_HUB_MIN_PASSPORT_ROWS) or (
        cross_mode_records >= CLUB_HUB_MIN_CROSS_MODE_RECORDS
        and populated_tables >= CLUB_HUB_MIN_POPULATED_TABLES
    )
    passed = meets_transfers and meets_legends and meets_breadth
    reasons = []
    if not meets_transfers:
        reasons.append(f"transfers={transfers_count} < {CLUB_HUB_MIN_TRANSFERS}")
    if not meets_legends:
        reasons.append(f"legends={legends_count} < {CLUB_HUB_MIN_LEGENDS}")
    if not meets_breadth:
        reasons.append(
            f"passport_rows={passport_rows} < {CLUB_HUB_MIN_PASSPORT_ROWS} and "
            f"(cross_mode_records={cross_mode_records} < {CLUB_HUB_MIN_CROSS_MODE_RECORDS} "
            f"or populated_tables={populated_tables} < {CLUB_HUB_MIN_POPULATED_TABLES})"
        )
    return passed, {
        "slug": cfg["slug"],
        "transfers": transfers_count,
        "legends": legends_count,
        "passport_rows": passport_rows,
        "cross_mode_records": cross_mode_records,
        "populated_tables": populated_tables,
        "reasons": reasons,
    }


def filter_qualified_club_configs(configs, datasets):
    """Returns (qualified_configs, rejected_reports, records_by_slug) using the deterministic club gate."""
    qualified = []
    rejected = []
    records = {}
    for cfg in configs:
        rec = compute_club_records(cfg, datasets)
        passed, report = evaluate_club_hub_gate(cfg, rec, datasets)
        if passed:
            qualified.append(cfg)
            records[cfg["slug"]] = rec
        else:
            rejected.append(report)
    return qualified, rejected, records


def compute_nation_records(cfg, datasets):
    nat = cfg["dataset_nationality"]
    t_rows = _dedupe_top_transfers(datasets["nat_transfers"].get(nat, []), limit=10)
    nat_players = datasets["players_by_nat"].get(nat, [])
    wc_matches = _dedupe_linem_matches(datasets["wc_linem_by_nat"].get(nat, []), limit=4)

    legends = _collect_entity_legends(
        datasets,
        lambda info: info.get("nationality") == nat,
        weights=(3, 4, 2),
        include_clubs=True,
    )

    return {
        "top_transfers": t_rows,
        "tracked_players_count": len(nat_players),
        "legends": legends[:10],
        "legends_total": len(legends),
        "wc_winners_count": sum(1 for x in legends if x["wc"]),
        "ucl_winners_count": sum(1 for x in legends if x["ucl"]),
        "wc_matches": wc_matches,
    }


def _build_club_faqs(cfg, rec, is_es):
    is_pt = is_es == "pt"
    is_es_bool = is_es is True or is_es == "es"
    pt_copy = PT_ENTITY_COPY.get(cfg["slug"], {})
    name = (
        pt_copy.get("name_pt", cfg["name_en"])
        if is_pt
        else (cfg["name_es"] if is_es_bool else cfg["name_en"])
    )
    league = (
        pt_copy.get("league_pt", cfg["league_en"])
        if is_pt
        else (cfg["league_es"] if is_es_bool else cfg["league_en"])
    )
    top0 = (
        rec["top_transfers"][0]
        if rec["top_transfers"]
        else {"player_name": name, "fee_str": "€0M", "year": "—"}
    )
    top1 = rec["top_transfers"][1] if len(rec["top_transfers"]) > 1 else top0
    unicorn = next((s for s in rec["passport_stamps"] if s["difficulty"] == "The Unicorn"), None)
    if is_pt:
        unicorn_txt = (
            f"Por exemplo, {translate_nationality_pt(unicorn['nationality'])} aparece como selo Unicórnio com {unicorn['pool_size']} jogador verificado ({unicorn['sample_players']})."
            if unicorn
            else "Cada selo Unicórnio exige um jogador verificado com partida oficial profissional desde 1990."
        )
        return [
            (
                f"Qual é a contratação mais cara do {name} na base do Playmaker?",
                f"Segundo os registros verificados do Transfermarkt no Playmaker (atualizados até junho de 2026), {top0['player_name']} lidera o {name} com {top0['fee_str']} ({top0['year']}), à frente de {top1['player_name']} ({top1['fee_str']}, {top1['year']}).",
            ),
            (
                f"Quais modos diários em português incluem desafios ligados ao {name}?",
                f"O {name} aparece nos tabuleiros verificados de Top Transferências, Destino da Transferência, Artilheiros, Escalação, Passaporte FC e Mais ou Menos, além das centrais de {league} e Copa Libertadores.",
            ),
            (
                f"Como funcionam os selos de Passaporte FC para o {name}?",
                f"O Passaporte FC avança por 4 níveis (Fácil, Médio, Difícil e O Unicórnio) usando a nacionalidade FIFA principal de jogadores com partidas oficiais desde 1990. {unicorn_txt}",
            ),
            (
                f"Por que os valores de transferência do {name} aparecem em euros (€) sem empréstimos?",
                "O Playmaker padroniza todas as transferências definitivas em euros (€) conforme o Transfermarkt e exclui empréstimos temporários para manter comparações justas entre ligas e temporadas.",
            ),
        ]
    if is_es_bool:
        unicorn_txt = (
            f"Por ejemplo, {translate_nationality_es(unicorn['nationality'])} figura como sello Unicornio con {unicorn['pool_size']} futbolista verificado ({unicorn['sample_players']})."
            if unicorn
            else "Cada sello Unicornio exige un futbolista verificado con partido oficial sénior desde 1990."
        )
        return [
            (
                f"¿Cuál es el fichaje más caro del {name} en la base de datos de Playmaker?",
                f"Según los registros verificados de Transfermarkt en Playmaker (actualizados a junio de 2026), {top0['player_name']} lidera al {name} con {top0['fee_str']} ({top0['year']}), seguido por {top1['player_name']} ({top1['fee_str']}, {top1['year']}).",
            ),
            (
                f"¿Qué modos diarios de Playmaker incluyen tableros del {name}?",
                f"El {name} protagoniza tableros verificados en Top Fichajes, Pasaporte FC, Conexión de Clubes, Esto y Aquello, Cadena de Jugadores y Once Inicial ({rec['linem_count']} partidos clásicos archivados), además de los packs de {league} y Champions League.",
            ),
            (
                f"¿Cómo funcionan los sellos de Pasaporte FC para el {name}?",
                f"Pasaporte FC recorre 4 niveles progresivos (Fácil, Medio, Difícil y El Unicornio) basados en la nacionalidad FIFA principal de futbolistas con partidos oficiales sénior desde 1990. {unicorn_txt}",
            ),
            (
                f"¿Por qué las cifras de fichajes del {name} se muestran en euros (€) sin cesiones?",
                "Playmaker estandariza cada traspaso definitivo en euros (€) según Transfermarkt y excluye cesiones temporales para evitar distorsiones de tipo de cambio o préstamos con opción no ejecutada.",
            ),
        ]
    unicorn_txt = (
        f"For example, {unicorn['nationality']} appears as a Unicorn stamp with {unicorn['pool_size']} verified player ({unicorn['sample_players']})."
        if unicorn
        else "Every Unicorn stamp requires a verified player with an official senior appearance since 1990."
    )
    return [
        (
            f"Who is {name}'s record signing in Playmaker's Transfermarkt database?",
            f"In Playmaker's verified Transfermarkt ledger (updated to June 2026), {top0['player_name']} leads {name} at {top0['fee_str']} ({top0['year']}), ahead of {top1['player_name']} ({top1['fee_str']}, {top1['year']}).",
        ),
        (
            f"Which Playmaker daily trivia modes feature {name} puzzles?",
            f"{name} appears across Top Transfers, Passport FC, Club Connect, This & That, Player Chain, and Lin'em Up ({rec['linem_count']} archived classic matches), as well as the {league} and Champions League league-mode packs.",
        ),
        (
            f"How do Passport FC nationality stamps work for {name}?",
            f"Passport FC progresses through 4 tiers (Easy, Medium, Hard, and The Unicorn) using primary FIFA nationalities of players with official senior appearances since 1990. {unicorn_txt}",
        ),
        (
            f"Why are {name}'s transfer fees listed in Euros (€) and excluding loans?",
            "Playmaker normalizes every permanent transfer fee to Euros (€) via Transfermarkt and excludes temporary loan spells so club leaderboards remain consistent across currencies and eras.",
        ),
    ]


_PT_COUNTRY_MASC_ARTICLE = {
    "Brasil",
    "Uruguai",
    "Paraguai",
    "Chile",
    "Equador",
    "Peru",
    "México",
    "Canadá",
    "Japão",
}
_PT_COUNTRY_FEM_ARTICLE = {
    "Argentina",
    "Espanha",
    "França",
    "Alemanha",
    "Itália",
    "Inglaterra",
    "Holanda",
    "Colômbia",
    "Bélgica",
    "Croácia",
}


def _pt_country_de(name: str, *, uppercase: bool = False) -> str:
    """Return idiomatic PT-BR preposition ('do'/'da'/'de') for a country name."""
    if name in _PT_COUNTRY_MASC_ARTICLE:
        prep = "do"
    elif name in _PT_COUNTRY_FEM_ARTICLE:
        prep = "da"
    else:
        prep = "de"
    return prep.upper() if uppercase else prep


def _build_nation_faqs(cfg, rec, is_es):
    is_pt = is_es == "pt"
    is_es_bool = is_es is True or is_es == "es"
    pt_copy = PT_ENTITY_COPY.get(cfg["slug"], {})
    name = (
        pt_copy.get("name_pt", cfg["name_en"])
        if is_pt
        else (cfg["name_es"] if is_es_bool else cfg["name_en"])
    )
    top0 = (
        rec["top_transfers"][0]
        if rec["top_transfers"]
        else {"player_name": name, "fee_str": "€0M", "to_club": "—", "year": "—"}
    )
    top1 = rec["top_transfers"][1] if len(rec["top_transfers"]) > 1 else top0
    titles_count = cfg["titles_count"]
    if is_pt:
        de_prep = _pt_country_de(name)
        art_lower = (
            "o "
            if name in _PT_COUNTRY_MASC_ARTICLE
            else ("a " if name in _PT_COUNTRY_FEM_ARTICLE else "")
        )
        art_upper = art_lower.capitalize() if art_lower else ""
        if titles_count > 0:
            wc_q = f"Quantas Copas do Mundo {art_lower}{name} já venceu e em quais anos?"
            wc_a = (
                f"{art_upper}{name} soma {titles_count} {'título mundial' if titles_count == 1 else 'títulos mundiais'} "
                f"({cfg['title_years']}) e é destaque na central de seleções em português do Playmaker."
            )
        else:
            best_pt = pt_copy.get("best_finish_pt", "Copa do Mundo 2026")
            wc_q = f"Qual é a melhor campanha histórica {de_prep} {name} em Copas do Mundo?"
            wc_a = (
                f"A melhor campanha {de_prep} {name} em Copas do Mundo é {best_pt}, "
                f"sendo uma das seleções em destaque no Playmaker rumo à Copa de 2026."
            )
        return [
            (
                f"Qual é a transferência mais cara de um jogador {de_prep} {name} no Playmaker?",
                f"Atualizado até junho de 2026 no Transfermarkt, {top0['player_name']} lidera {name} com {top0['fee_str']} rumo ao {top0['to_club']} ({top0['year']}), à frente de {top1['player_name']} ({top1['fee_str']}, {top1['to_club']}, {top1['year']}).",
            ),
            (wc_q, wc_a),
            (
                f"Como a nacionalidade {de_prep} {name} é validada no Passaporte FC?",
                f"O Playmaker valida a nacionalidade esportiva FIFA principal registrada no Transfermarkt ({rec['tracked_players_count']:,} jogadores {de_prep} {name} indexados), evitando ambiguidade de dupla cidadania.",
            ),
            (
                f"Em quais modos diários em português posso testar meu conhecimento sobre {name}?",
                "Você pode jogar gratuitamente e sem cadastro em Top Transferências, Destino da Transferência, Artilheiros, Escalação, Passaporte FC e Mais ou Menos no Arcade PT-BR do Playmaker.",
            ),
        ]
    if is_es_bool:
        if titles_count > 0:
            wc_q = f"¿Cuántas Copas del Mundo ha ganado {name} y en qué años?"
            wc_a = (
                f"{name} suma {titles_count} {'título mundial' if titles_count == 1 else 'títulos mundiales'} "
                f"({cfg['title_years']}) y forma parte del grupo de 16 selecciones destacadas en el directorio de Selecciones de Playmaker."
            )
        else:
            wc_q = f"¿Cuál es la mejor participación histórica de {name} en el Mundial?"
            wc_a = (
                f"El mejor registro mundialista de {name} es {cfg.get('best_finish_es', 'fase final del Mundial')}, "
                f"y forma parte de las 16 selecciones verificadas en el directorio de Selecciones rumbo al Mundial 2026."
            )
        return [
            (
                f"¿Cuál es el traspaso más caro de un futbolista de {name} en Playmaker?",
                f"Actualizado a junio de 2026 en Transfermarkt, {top0['player_name']} encabeza a {name} con {top0['fee_str']} rumbo a {top0['to_club']} ({top0['year']}), por delante de {top1['player_name']} ({top1['fee_str']}, {top1['to_club']}, {top1['year']}).",
            ),
            (wc_q, wc_a),
            (
                f"¿Cómo se utiliza la nacionalidad de {name} en Pasaporte FC y Esto y Aquello?",
                f"Playmaker valida la nacionalidad FIFA principal registrada en Transfermarkt ({rec['tracked_players_count']:,} futbolistas de {name} indexados), evitando confusiones con pasaportes comunitarios o ascendencia familiar.",
            ),
            (
                f"¿En qué modos del Mundial puedo jugar con datos de {name}?",
                "Puedes practicar inmediatamente en Top Fichajes del Mundial, Máximos Goleadores del Mundial, Once Inicial del Mundial, Esto y Aquello del Mundial y Cadena de Jugadores del Mundial, todos gratuitos y sin registro.",
            ),
        ]
    if titles_count > 0:
        wc_q = f"How many FIFA World Cups has {name} won?"
        wc_a = (
            f"{name} has won {titles_count} FIFA World Cup {'title' if titles_count == 1 else 'titles'} "
            f"({cfg['title_years']}) and is featured in Playmaker's 16-nation World Cup & Nations Hub directory."
        )
    else:
        wc_q = f"What is {name}'s best FIFA World Cup finish?"
        wc_a = (
            f"{name}'s benchmark World Cup record is {cfg.get('best_finish_en', 'World Cup finals contender')}, "
            f"featured among the 16 curated national teams in Playmaker's Nations Hub ahead of World Cup 2026."
        )
    return [
        (
            f"Who is the most expensive {name} player in Playmaker's Transfermarkt database?",
            f"Updated to June 2026 in Transfermarkt, {top0['player_name']} leads {name} at {top0['fee_str']} to {top0['to_club']} ({top0['year']}), ahead of {top1['player_name']} ({top1['fee_str']} to {top1['to_club']}, {top1['year']}).",
        ),
        (wc_q, wc_a),
        (
            f"How does Playmaker handle {name} nationality in Passport FC and This & That?",
            f"Playmaker validates each player's primary FIFA sporting nationality from Transfermarkt ({rec['tracked_players_count']:,} {name} players indexed), preventing dual-passport ambiguity.",
        ),
        (
            f"Which Playmaker modes let me play {name} and World Cup trivia?",
            "Jump straight into World Cup Top Transfers, World Cup Top Scorers, World Cup Lin'em Up, World Cup This & That, and World Cup Player Chain—all 100% free with zero sign-up.",
        ),
    ]


def _render_kpi_cards(kpis):
    return "\n".join(
        f"""                <div class="glass-card rounded-xl p-4 border border-white/10">
                    <div class="font-mono text-[10px] uppercase tracking-widest text-on-surface-variant">{_esc(lbl)}</div>
                    <div class="font-headline text-xl italic uppercase text-on-background mt-1">{_esc(val)}</div>
                </div>"""
        for lbl, val in kpis
    )


def _render_data_table(headers, rows_html):
    last_idx = len(headers) - 1
    head_cells = "\n".join(
        f'                            <th scope="col" class="py-3 {"pr-4" if i == 0 else ("pl-4" if i == last_idx else "px-4")}">{h}</th>'
        for i, h in enumerate(headers)
    )
    return f"""                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
{head_cells}
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{rows_html}
                    </tbody>
                </table>"""


def _render_transfers_table(rows, is_es, *, route_header, route_formatter):
    is_pt = is_es == "pt"
    is_es_bool = is_es is True or is_es == "es"
    tr_rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-mono text-xs text-on-surface-variant">#{idx}</td>
                            <td class="py-3 px-4 font-bold text-on-background whitespace-nowrap">{_esc(r["player_name"])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{route_formatter(r)}</td>
                            <td class="py-3 px-4 font-mono font-bold fa-accent-cyan whitespace-nowrap">{_esc(r["fee_str"])}</td>
                            <td class="py-3 pl-4 font-mono text-xs text-on-surface-variant">{_esc(r["year"])}</td>
                        </tr>"""
        for idx, r in enumerate(rows, start=1)
    )
    return _render_data_table(
        [
            "#",
            "Jogador" if is_pt else ("Futbolista" if is_es_bool else "Player"),
            route_header,
            "Valor (€)" if is_pt else ("Importe (€)" if is_es_bool else "Fee (€)"),
            "Ano" if is_pt else ("Año" if is_es_bool else "Year"),
        ],
        tr_rows_html,
    )


def _render_table_section(hubs_mod, heading_id, heading_text, pill_text, pill_class, table_html):
    if "<caption" not in table_html:
        caption_text = f"{heading_text} — {pill_text}" if pill_text else heading_text
        caption_html = (
            f'\n                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">'
            f"{_esc(caption_text)}</caption>"
        )
        table_html = table_html.replace(">", f">{caption_html}", 1)
    if any(
        tok in table_html for tok in (">Jogador<", ">Valor (€)<", ">Jogos<", ">Clubes em Destaque<")
    ):
        tbl_lang = "pt"
    elif any(
        tok in table_html
        for tok in (">Futbolista<", ">Importe (€)<", ">Partidos<", ">Clubes Destacados<")
    ):
        tbl_lang = "es"
    else:
        tbl_lang = "en"
    source_note = hubs_mod.render_table_source_note("transfermarkt", tbl_lang)
    return f"""        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="{heading_id}" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{_esc(heading_text)}</h2>
                <span class="font-mono text-xs {pill_class} uppercase tracking-wider">{_esc(pill_text)}</span>
            </div>
{hubs_mod.render_scrollable_table_wrapper(table_html, heading_id)}
            {source_note}
        </section>"""


def _render_featured_links(featured_links):
    return "\n".join(
        f"""                <a href="{href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between gap-3 border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-{accent_hue_from_hex(col)}">{_esc(lbl)}</span>
                    <span class="material-symbols-outlined text-[18px] shrink-0 fa-accent-{accent_hue_from_hex(col)}" aria-hidden="true">arrow_forward</span>
                </a>"""
        for href, lbl, col in featured_links
    )


def _render_faq_items(faqs):
    return "\n".join(
        f"""                <details class="glass-card rounded-xl px-4 py-1.5 group">
                    <summary class="min-h-[44px] flex items-center font-title text-sm font-bold text-on-background cursor-pointer group-open:text-accent transition-colors">{_esc(q)}</summary>
                    <div class="mt-2 pb-2.5 text-on-surface-variant text-sm leading-relaxed"><p>{_esc(a)}</p></div>
                </details>"""
        for q, a in faqs
    )


def _render_entity_link_cards(items, is_es, *, highlight_accent=False):
    border_hover = "hover:border-accent/40" if highlight_accent else "hover:border-white/25"
    text_cls = "text-on-background" if highlight_accent else "fa-accent-cyan"
    icon_cls = "text-accent" if highlight_accent else "fa-accent-cyan"
    return "".join(
        f'<a href="{item["es_path"] if is_es else item["en_path"]}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 {border_hover} transition-colors">'
        f'<span class="font-headline text-lg italic uppercase {text_cls}">{_esc(item["name_es"] if is_es else item["name_en"])}</span>'
        f'<span class="material-symbols-outlined {icon_cls} text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        for item in items
    )


def _render_explore_cards(entries):
    parts = []
    for entry in entries:
        if isinstance(entry, str):
            parts.append(f"                {entry}")
            continue
        href, label, style = entry
        accent = style == "accent"
        border_cls = (
            "border-accent/30 hover:border-accent/60"
            if accent
            else "border-white/10 hover:border-white/25"
        )
        color_cls = "text-accent" if accent else f"fa-accent-{style}"
        parts.append(
            f"""                <a href="{href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border {border_cls} transition-colors">
                    <span class="font-headline text-lg italic uppercase {color_cls}">{label}</span>
                    <span class="material-symbols-outlined {color_cls} text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>"""
        )
    return "\n".join(parts)


def _normalize_player_key(name):
    import unicodedata

    raw = unicodedata.normalize("NFKD", str(name or "").strip().lower())
    return "".join(ch for ch in raw if not unicodedata.combining(ch))


def build_entity_micro_trivia_payload(
    *,
    entity_type,
    entity_slug,
    entity_name,
    lang,
    candidates,
    cta_href,
    cta_label,
    secondary_cta_href,
    secondary_cta_label,
    target_count=5,
    max_hinted=60,
):
    """Builds a deterministic, compact (< 15 KB) verified micro-trivia payload for an entity hub."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    seen = set()
    hinted = []
    extra_pool = []

    for cand in candidates:
        if isinstance(cand, str):
            name, hint = cand.strip(), ""
        else:
            name = str(cand.get("name") or "").strip()
            hint = str(cand.get("hint") or "").strip()
        key = _normalize_player_key(name)
        if not name or not key or key in seen:
            continue
        seen.add(key)
        if len(hinted) < max_hinted:
            item = {"n": name}
            if hint:
                item["h"] = hint
            hinted.append(item)
        else:
            extra_pool.append(name)

    if entity_type == "club":
        if is_pt:
            prompt = (
                f"Cite {target_count} contratações recordes ou lendas verificadas do {entity_name}"
            )
        elif is_es:
            prompt = (
                f"Nombra {target_count} fichajes récord o leyendas verificadas del {entity_name}"
            )
        else:
            prompt = f"Name {target_count} verified {entity_name} record signings or club legends"
    elif entity_type == "nation":
        if is_pt:
            de_prep = _pt_country_de(entity_name)
            prompt = f"Cite {target_count} estrelas ou lendas verificadas da Seleção {de_prep} {entity_name}"
        elif is_es:
            prompt = f"Nombra {target_count} figuras o leyendas verificadas de {entity_name}"
        else:
            prompt = (
                f"Name {target_count} verified {entity_name} record transfers or World Cup legends"
            )
    elif is_pt:
        prompt = f"Cite {target_count} vencedores verificados de {entity_name}"
    elif is_es:
        prompt = f"Nombra {target_count} ganadores verificados de {entity_name}"
    else:
        prompt = f"Name {target_count} verified {entity_name} winners"

    payload = {
        "lang": lang,
        "entityType": entity_type,
        "entitySlug": entity_slug,
        "entityName": entity_name,
        "prompt": prompt,
        "targetCount": min(target_count, len(hinted) + len(extra_pool)),
        "totalPool": len(hinted) + len(extra_pool),
        "ctaHref": cta_href,
        "ctaLabel": cta_label,
        "secondaryCtaHref": secondary_cta_href,
        "secondaryCtaLabel": secondary_cta_label,
        "answers": hinted,
    }
    if extra_pool:
        payload["pool"] = extra_pool

    # Enforce strict < 15 KB payload budget deterministically
    encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    while len(encoded) >= MICRO_TRIVIA_MAX_PAYLOAD_BYTES and payload.get("pool"):
        payload["pool"] = payload["pool"][: max(0, len(payload["pool"]) - 40)]
        if not payload["pool"]:
            payload.pop("pool", None)
        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    while len(encoded) >= MICRO_TRIVIA_MAX_PAYLOAD_BYTES and len(payload["answers"]) > 20:
        payload["answers"] = payload["answers"][:-10]
        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")

    return payload


def build_entity_micro_trivia_quiz_jsonld(canonical_url, payload, lang):
    """Builds a valid Schema.org Quiz JSON-LD node grounded in the verified micro-trivia pool."""
    answers = payload.get("answers") or []
    if not answers:
        return None
    is_es = lang == "es"
    is_pt = lang == "pt"
    entity_name = payload.get("entityName", "Playmaker")
    sample_names = [a["n"] for a in answers[:5]]
    if is_pt:
        quiz_name = f"Desafio Rápido de Trivia: {entity_name} (Transfermarkt + Wikidata)"
    elif is_es:
        quiz_name = f"Reto Rápido de Trivia: {entity_name} (Transfermarkt + Wikidata)"
    else:
        quiz_name = f"Quick Player-Naming Trivia Challenge: {entity_name} (Verified)"

    parts = [
        {
            "@type": "Question",
            "eduQuestionType": "Short answer",
            "position": idx,
            "name": f"{payload['prompt']} (#{idx})",
            "text": payload["prompt"],
            "acceptedAnswer": {
                "@type": "Answer",
                "text": a["n"],
                **({"comment": {"@type": "Comment", "text": a["h"]}} if a.get("h") else {}),
            },
        }
        for idx, a in enumerate(answers[:5], start=1)
    ]

    about_type = "SportsTeam" if payload.get("entityType") in ("club", "nation") else "Thing"
    return {
        "@type": "Quiz",
        "@id": f"{canonical_url}#quiz",
        "name": quiz_name,
        "about": {"@type": about_type, "name": entity_name},
        "inLanguage": "pt-BR" if lang in ("pt", "pt-BR") else lang,
        "numberOfQuestions": len(parts),
        "isAccessibleForFree": True,
        "publisher": {"@id": f"{SITE_URL}/#organization"},
        "description": f"{payload['prompt']} — {', '.join(sample_names)}.",
        "hasPart": parts,
    }


def _render_micro_trivia_section(payload):
    """Renders the compact above-the-fold inline micro-trivia player-naming widget."""
    if not payload or not payload.get("answers"):
        return ""
    lang = payload.get("lang", "en")
    is_es = lang == "es"
    is_pt = lang == "pt"
    target = int(payload.get("targetCount") or 5)
    total_pool = int(payload.get("totalPool") or len(payload["answers"]))

    if is_pt:
        badge = f"DESAFIO RÁPIDO · {total_pool} JOGADORES VERIFICADOS"
        placeholder = "Digite um jogador (ex.: acentos ou erros leves aceitos)..."
        submit_lbl = "Enviar"
        reveal_lbl = "Revelar respostas"
        reset_lbl = "Jogar novamente"
        progress_init = f"0 / {target} acertados"
        crawl_summary = f"Ver amostra de {min(10, len(payload['answers']))} respostas verificadas"
        input_label = "Nomeie um jogador verificado"
    elif is_es:
        badge = f"RETO RÁPIDO · {total_pool} FUTBOLISTAS VERIFICADOS"
        placeholder = "Escribe un futbolista (acepta tildes y erratas)..."
        submit_lbl = "Comprobar"
        reveal_lbl = "Revelar respuestas"
        reset_lbl = "Jugar de nuevo"
        progress_init = f"0 / {target} acertados"
        crawl_summary = f"Ver muestra de {min(10, len(payload['answers']))} respuestas verificadas"
        input_label = "Nombra un futbolista verificado"
    else:
        badge = f"INSTANT MICRO-TRIVIA · {total_pool} VERIFIED PLAYERS"
        placeholder = "Type a player name (typos & accents supported)..."
        submit_lbl = "Guess"
        reveal_lbl = "Reveal answers"
        reset_lbl = "Play again"
        progress_init = f"0 / {target} named"
        crawl_summary = f"Browse {min(10, len(payload['answers']))} verified sample answers"
        input_label = "Name a verified player"

    payload_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace(
        "</", "<\\/"
    )
    sample_items_html = "\n".join(
        f'                        <li class="py-1.5 flex items-center justify-between gap-2 border-b border-white/5 last:border-b-0">'
        f'<span class="font-semibold text-on-background">{_esc(a["n"])}</span>'
        f'<span class="font-mono text-[11px] text-on-surface-variant">{_esc(a.get("h", ""))}</span></li>'
        for a in payload["answers"][:10]
    )
    initial_slots_html = "\n".join(
        f'                    <div class="rounded-xl px-3 py-2 border border-dashed border-white/15 bg-surface-container/60 flex items-center justify-center min-h-[44px] font-mono text-xs text-on-surface-variant">#{i}</div>'
        for i in range(1, target + 1)
    )

    return f"""        <section id="fa-entity-micro-trivia" class="glass-card rounded-2xl p-4 sm:p-6 space-y-4 border border-accent/30">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div class="space-y-1">
                    <span class="font-mono text-[11px] uppercase tracking-widest text-accent font-bold">{_esc(badge)}</span>
                    <h2 class="font-headline text-2xl sm:text-3xl italic uppercase text-on-background leading-tight">{_esc(payload["prompt"])}</h2>
                </div>
                <span data-mt-progress-label class="font-mono text-xs uppercase tracking-wider text-accent font-bold shrink-0">{_esc(progress_init)}</span>
            </div>

            <div class="w-full h-2 rounded-full bg-white/10 overflow-hidden" aria-hidden="true">
                <div data-mt-progress-fill class="h-full bg-accent transition-all duration-300" style="width: 0%"></div>
            </div>

            <div class="relative flex flex-col sm:flex-row gap-2.5">
                <div class="relative flex-1">
                    <label for="fa-mt-input" class="sr-only">{_esc(input_label)}</label>
                    <input id="fa-mt-input" data-mt-input type="text" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="fa-mt-list" placeholder="{_esc(placeholder)}" class="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-white/15 bg-surface-container text-on-background placeholder:text-on-surface-variant text-sm focus:outline-none focus:border-accent" />
                    <div id="fa-mt-list" data-mt-list role="listbox" class="hidden static sm:absolute left-0 right-0 top-full mt-1.5 z-30 rounded-xl border border-white/15 bg-surface-container shadow-xl max-h-64 overflow-y-auto"></div>
                </div>
                <div class="flex items-center gap-2 shrink-0">
                    <button type="button" data-mt-submit class="min-h-[44px] px-5 py-2.5 rounded-xl bg-accent text-black font-headline text-lg italic uppercase tracking-wide hover:brightness-110 transition-all cursor-pointer">{_esc(submit_lbl)}</button>
                    <button type="button" data-mt-reveal class="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-white/15 bg-surface-container text-on-surface-variant hover:text-on-background hover:border-white/30 font-mono text-xs uppercase tracking-wider transition-colors cursor-pointer">{_esc(reveal_lbl)}</button>
                    <button type="button" data-mt-reset class="hidden min-h-[44px] px-3.5 py-2.5 rounded-xl border border-accent/40 bg-accent/10 text-accent font-mono text-xs uppercase tracking-wider transition-colors cursor-pointer">{_esc(reset_lbl)}</button>
                </div>
            </div>

            <div data-mt-feedback role="status" aria-live="polite" aria-atomic="true" class="sr-only"></div>

            <div data-mt-slots class="grid grid-cols-2 sm:grid-cols-5 gap-2">
{initial_slots_html}
            </div>

            <div data-mt-completion class="hidden rounded-xl p-4 border border-accent/35 bg-accent/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                    <div data-mt-completion-title class="font-headline text-2xl italic uppercase text-accent"></div>
                    <p data-mt-completion-sub class="text-xs sm:text-sm text-on-surface-variant mt-0.5"></p>
                </div>
                <div class="flex flex-wrap items-center gap-2 shrink-0">
                    <a href="{payload["ctaHref"]}" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl bg-accent text-black font-headline text-base italic uppercase tracking-wide hover:brightness-110 transition-all">{_esc(payload["ctaLabel"])}</a>
                    <a href="{payload["secondaryCtaHref"]}" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl border border-white/15 bg-surface-container text-on-background hover:border-accent/50 font-mono text-xs uppercase tracking-wider transition-colors">{_esc(payload["secondaryCtaLabel"])}</a>
                </div>
            </div>

            <noscript data-mt-crawlable="true">
                <div class="rounded-xl border border-white/10 bg-surface-container/70 px-3.5 py-2.5">
                    <p class="font-mono text-xs uppercase tracking-wider text-on-surface-variant mb-2">{_esc(crawl_summary)}</p>
                    <ul class="text-xs">
{sample_items_html}
                    </ul>
                </div>
            </noscript>

            <script type="application/json" id="fa-entity-micro-trivia-data">{payload_json}</script>
        </section>"""


def _render_entity_detail_hub(
    hubs_mod,
    games,
    lang,
    date_modified=None,
    *,
    en_path,
    es_path,
    pt_path=None,
    title,
    description,
    h1_html,
    subtitle,
    breadcrumb_items,
    badge_icon,
    badge_text,
    badge_class,
    badge_href=None,
    kpis,
    play_h2,
    featured_links,
    tactics_title,
    tactics_body,
    data_sections_html,
    faqs,
    explore_h2,
    explore_entries,
    itemlist_name,
    og_image_slug,
    extra_graph_nodes=(),
    about=None,
    escape_current_crumb=True,
    micro_trivia_payload=None,
):
    """Renders a bilingual/trilingual entity detail hub page with shared JSON-LD @graph and page shell."""
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    is_pt = lang == "pt"
    asset_prefix = "../../../" if (is_es or is_pt) else "../../"
    canonical_path = pt_path if (is_pt and pt_path) else (es_path if is_es else en_path)
    canonical_url = f"{SITE_URL}{canonical_path}"

    breadcrumb_jsonld_items = [
        (lbl, f"{SITE_URL}{href}" if href is not None else canonical_url)
        for lbl, href in breadcrumb_items
    ]
    quiz_node = (
        build_entity_micro_trivia_quiz_jsonld(canonical_url, micro_trivia_payload, lang)
        if micro_trivia_payload
        else None
    )
    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        itemlist_name=itemlist_name,
        itemlist_items=[(lbl, f"{SITE_URL}{href}") for href, lbl, _ in featured_links],
        breadcrumb_items=breadcrumb_jsonld_items,
        faqs=faqs,
        include_dataset=True,
        about=about,
        games=games,
        after_page_nodes=extra_graph_nodes,
        dataset_position="after_page",
        breadcrumb_first=True,
        extra_nodes=[quiz_node] if quiz_node is not None else None,
    )

    nav_parts = []
    for idx, (crumb_lbl, crumb_href) in enumerate(breadcrumb_items):
        if idx > 0:
            nav_parts.append(
                '                <span aria-hidden="true" class="text-white/25">/</span>'
            )
        if crumb_href is None:
            rendered_crumb = _esc(crumb_lbl) if escape_current_crumb else crumb_lbl
            nav_parts.append(
                f'                <span class="text-accent font-semibold">{rendered_crumb}</span>'
            )
        else:
            nav_parts.append(
                f'                <a href="{crumb_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{_esc(crumb_lbl)}</a>'
            )
    breadcrumb_nav_html = "\n".join(nav_parts)

    badge_inner = (
        f'<a href="{badge_href}" class="inline-flex items-center min-h-[44px] hover:underline">{_esc(badge_text)}</a>'
        if badge_href
        else f"<span>{_esc(badge_text)}</span>"
    )
    badge_pad_class = "py-0" if badge_href else "py-1"
    micro_trivia_html = _render_micro_trivia_section(micro_trivia_payload)
    kpi_html = _render_kpi_cards(kpis)
    featured_html = _render_featured_links(featured_links)
    faq_html = _render_faq_items(faqs)
    explore_html = _render_explore_cards(explore_entries)

    og_image_url = _resolve_entity_og_image_url(og_image_slug, lang)
    extra_scripts = ["games/entity-micro-trivia.js"] if micro_trivia_html else None
    nav_aria = "Trilha de navegação" if is_pt else ("Ruta de navegación" if is_es else "Breadcrumb")
    faq_heading = (
        "PERGUNTAS FREQUENTES"
        if is_pt
        else ("PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS")
    )

    micro_trivia_block = f"\n{micro_trivia_html}\n" if micro_trivia_html else ""

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-3">
            <nav aria-label="{nav_aria}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
{breadcrumb_nav_html}
            </nav>
            <div class="inline-flex items-center gap-2 px-3 {badge_pad_class} rounded-full border {badge_class} font-mono text-[11px] uppercase tracking-widest">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">{badge_icon}</span>
                {badge_inner}
            </div>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{_esc(subtitle)}</p>
        </section>
{micro_trivia_block}
        <section class="grid grid-cols-2 lg:grid-cols-4 gap-3">
{kpi_html}
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{_esc(play_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{featured_html}
            </div>
        </section>

        <section class="glass-card rounded-2xl p-6 border border-accent/25 bg-accent/5 space-y-2">
            <div class="font-mono text-xs uppercase tracking-widest text-accent font-bold">{_esc(tactics_title)}</div>
            <p class="font-body text-base text-on-background leading-relaxed">{_esc(tactics_body)}</p>
        </section>

{data_sections_html}

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{faq_heading}</h2>
            <div class="space-y-4">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{_esc(explore_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{explore_html}
            </div>
        </section>"""

    return hubs_mod.render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="website",
        og_image_url=og_image_url,
        pt_path=pt_path,
        extra_scripts=extra_scripts,
        main_class="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-24 pb-12 space-y-10",
    )


def render_club_hub(hubs_mod, cfg, rec, games, lang, date_modified=None):
    is_es = lang == "es"
    is_pt = lang == "pt"
    en_path = cfg["en_path"]
    es_path = cfg["es_path"]
    pt_path = get_entity_pt_path(cfg)
    pt_copy = PT_ENTITY_COPY.get(cfg["slug"], {})
    canonical_url = (
        f"{SITE_URL}{pt_path if (is_pt and pt_path) else (es_path if is_es else en_path)}"
    )
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    clubs_dir_href = "/pt/clubes/" if is_pt else ("/es/clubes/" if is_es else "/clubs/")
    clubs_dir_label = "Clubes" if (is_es or is_pt) else "Clubs"
    nations_dir_href = "/pt/selecoes/" if is_pt else ("/es/selecciones/" if is_es else "/nations/")
    nations_dir_label = (
        "Seleções" if is_pt else ("Todas las Selecciones" if is_es else "All Nations")
    )
    league_href = (
        pt_copy.get("league_pt_path", "/pt/ligas/brasileirao/")
        if is_pt
        else (cfg["league_es_path"] if is_es else cfg["league_en_path"])
    )
    league_name = (
        pt_copy.get("league_pt", cfg["league_en"])
        if is_pt
        else (cfg["league_es"] if is_es else cfg["league_en"])
    )
    name = (
        pt_copy.get("name_pt", cfg["name_en"])
        if is_pt
        else (cfg["name_es"] if is_es else cfg["name_en"])
    )
    accent_hue = accent_hue_from_hex(cfg["accent"])
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")

    top0 = (
        rec["top_transfers"][0]
        if rec["top_transfers"]
        else {"player_name": "—", "fee_str": "—", "year": "—"}
    )

    if is_pt:
        title = f"Trivia do {name}: Transferências Recordes | Playmaker"
        if len(title) > 60:
            title = f"Trivia do {name}: Transferências | Playmaker"
        description = (
            f"Jogue trivia do {name} com dados verificados do Transfermarkt: contratação recorde "
            f"{top0['player_name']} ({top0['fee_str']}), {rec['legends_total']} lendas e jogos diários."
        )
        h1_html = f'TRIVIA DO <span class="text-primary-container neon-text-glow">{_esc(name.upper())}</span>'
        subtitle = pt_copy.get("blurb_pt", cfg["blurb_en"])
        tactics_title = f"DICAS TÁTICAS PARA DOMINAR TABULEIROS DO {name.upper()}"
        tactics_body = pt_copy.get("tactics_pt", cfg["tactics_en"])
        kpis = [
            ("CONTRATAÇÃO RECORDE (€)", f"{top0['player_name']} · {top0['fee_str']}"),
            (
                ("CLÁSSICOS EM ESCALAÇÃO", str(rec["linem_count"]))
                if rec["linem_count"] > 0
                else ("REGISTROS CRUZADOS", str(rec["cross_mode_records"]))
            ),
            ("LENDAS VERIFICADAS", f"{rec['legends_total']} ({rec['ucl_legends_count']} UCL)"),
            ("COMPETIÇÃO", league_name),
        ]
        transfers_h2 = f"TOP {len(rec['top_transfers'])} CONTRATAÇÕES RECORDES DO {name.upper()} (TRANSFERMARKT)"
        transfers_pill = "TRANSFERÊNCIAS DEFINITIVAS · EUROS (€)"
        passport_h2 = f"SELOS VERIFICADOS DE PASSAPORTE FC — {name.upper()}"
        passport_pill = "4 NÍVEIS · DESDE 1990"
        linem_h2 = f"JOGOS CLÁSSICOS DO {name.upper()} EM ESCALAÇÃO"
        legends_h2 = f"LENDAS VERIFICADAS DO {name.upper()} (TRANSFERMARKT + WIKIDATA)"
        legends_pill = f"{rec['legends_total']} LENDAS · {rec['ucl_legends_count']} UCL"
        play_h2 = f"MODOS DIÁRIOS EM PORTUGUÊS PARA TORCEDORES DO {name.upper()}"
        explore_h2 = "EXPLORE MAIS CLUBES, SELEÇÕES E LIGAS EM PORTUGUÊS"
        var_href, var_lbl = "/pt/ligas/brasileirao/", "Hub do Brasileirão Série A"
        featured_links = [
            (f"{game_prefix}top_transfers.html", "Top Transferências Diário", "#10b981"),
            (f"{game_prefix}transfer_destination.html", "Destino da Transferência", "#0ea5e9"),
            (f"{game_prefix}top_scorers.html", "Artilheiros Diário", "#a855f7"),
            (f"{game_prefix}linem_up.html", "Escalação Diário", "#f59e0b"),
            (f"{game_prefix}passport_fc.html", "Passaporte FC Diário", "#fb7185"),
            (f"{game_prefix}more_or_less.html", "Mais ou Menos Diário", "#06b6d4"),
        ]
    elif is_es:
        lslug_es = cfg.get("league_es_slug", cfg["league_slug"])
        title = f"Trivia del {name}: Fichajes Récord | Playmaker"
        if len(title) > 60:
            title = f"Trivia del {name}: Fichajes | Playmaker"
        if len(title) > 60:
            title = f"Trivia del {name} | Playmaker"
        description = (
            f"Juega trivia del {name} con datos de Transfermarkt: fichaje récord {top0['player_name']} "
            f"({top0['fee_str']}), {rec['legends_total']} leyendas verificadas y modos diarios."
        )
        h1_html = f'TRIVIA DEL <span class="text-primary-container neon-text-glow">{_esc(name.upper())}</span>'
        subtitle = cfg["blurb_es"]
        tactics_title = f"CLAVES TÁCTICAS PARA DOMINAR TABLEROS DEL {name.upper()}"
        tactics_body = cfg["tactics_es"]
        kpis = [
            ("FICHAJE RÉCORD (€)", f"{top0['player_name']} · {top0['fee_str']}"),
            (
                ("CLÁSICOS ONCE INICIAL", str(rec["linem_count"]))
                if rec["linem_count"] > 0
                else ("REGISTROS CRUZADOS", str(rec["cross_mode_records"]))
            ),
            ("LEYENDAS VERIFICADAS", f"{rec['legends_total']} ({rec['ucl_legends_count']} UCL)"),
            ("COMPETICIÓN", league_name),
        ]
        transfers_h2 = (
            f"TOP {len(rec['top_transfers'])} FICHAJES RÉCORD DEL {name.upper()} (TRANSFERMARKT)"
        )
        transfers_pill = "TRASPASOS PERMANENTES · EUROS (€)"
        passport_h2 = f"SELLOS VERIFICADOS DE PASAPORTE FC — {name.upper()}"
        passport_pill = "4 NIVELES · DESDE 1990"
        linem_h2 = f"PARTIDOS CLÁSICOS DEL {name.upper()} EN ONCE INICIAL"
        legends_h2 = f"LEYENDAS VERIFICADAS DEL {name.upper()} (TRANSFERMARKT + WIKIDATA)"
        legends_pill = f"{rec['legends_total']} LEYENDAS · {rec['ucl_legends_count']} UCL"
        play_h2 = f"MODOS JUGABLES RECOMENDADOS PARA EL {name.upper()}"
        explore_h2 = "EXPLORA MÁS CLUBES, SELECCIONES Y GUÍAS"
        var_href, var_lbl = "/es/guias/errores-trivia-futbol/", "Guía de Errores y Trampas VAR"
        featured_links = [
            (f"/es/ligas/{lslug_es}/top-fichajes/", f"Top Fichajes · {league_name}", "#10b981"),
            (f"/es/ligas/{lslug_es}/esto-y-aquello/", f"Esto y Aquello · {league_name}", "#0ea5e9"),
            (
                f"/es/ligas/{lslug_es}/cadena-de-jugadores/",
                f"Cadena de Jugadores · {league_name}",
                "#a855f7",
            ),
            (f"/es/ligas/{lslug_es}/once-inicial/", f"Once Inicial · {league_name}", "#f59e0b"),
            (f"{game_prefix}passport_fc.html", "Pasaporte FC Diario", "#fb7185"),
            (f"{game_prefix}club_connect.html", "Conexión de Clubes Diario", "#06b6d4"),
        ]
    else:
        title = f"{name} Trivia, Record Transfers & Lineups | Playmaker"
        if len(title) > 60:
            title = f"{name} Trivia, Transfers & Lineups | Playmaker"
        if len(title) > 60:
            title = f"{name} Football Trivia | Playmaker"
        description = (
            f"Play free {name} football trivia backed by Transfermarkt: record signing "
            f"{top0['player_name']} ({top0['fee_str']}), {rec['legends_total']} legends, and daily modes."
        )
        h1_html = f'{_esc(name.upper())} <span class="text-primary-container neon-text-glow">TRIVIA HUB</span>'
        subtitle = cfg["blurb_en"]
        tactics_title = f"HOW TO MASTER {name.upper()} TRIVIA BOARDS"
        tactics_body = cfg["tactics_en"]
        kpis = [
            ("RECORD SIGNING (€)", f"{top0['player_name']} · {top0['fee_str']}"),
            (
                ("LIN'EM UP CLASSICS", str(rec["linem_count"]))
                if rec["linem_count"] > 0
                else ("CROSS-MODE RECORDS", str(rec["cross_mode_records"]))
            ),
            ("ARCHIVED LEGENDS", f"{rec['legends_total']} ({rec['ucl_legends_count']} UCL)"),
            ("COMPETITION", league_name),
        ]
        transfers_h2 = (
            f"{name.upper()} TOP {len(rec['top_transfers'])} RECORD SIGNINGS (TRANSFERMARKT)"
        )
        transfers_pill = "PERMANENT FEES · EUROS (€)"
        passport_h2 = f"{name.upper()} PASSPORT FC NATIONALITY STAMPS"
        passport_pill = "4 TIERS · SINCE 1990"
        linem_h2 = f"ICONIC {name.upper()} MATCHES IN LIN'EM UP"
        legends_h2 = f"VERIFIED {name.upper()} LEGENDS (TRANSFERMARKT + WIKIDATA)"
        legends_pill = f"{rec['legends_total']} LEGENDS · {rec['ucl_legends_count']} UCL"
        play_h2 = f"PLAYABLE MODES FOR {name.upper()} FANS"
        explore_h2 = "EXPLORE MORE CLUBS, NATIONS & GUIDES"
        var_href, var_lbl = (
            "/guides/football-trivia-mistakes/",
            "Football Trivia Mistakes & VAR Traps",
        )
        lslug = cfg["league_slug"]
        featured_links = [
            (f"/leagues/{lslug}/top-transfers/", f"{league_name} Top Transfers", "#10b981"),
            (f"/leagues/{lslug}/this-and-that/", f"{league_name} This & That", "#0ea5e9"),
            (f"/leagues/{lslug}/player-chain/", f"{league_name} Player Chain", "#a855f7"),
            (f"/leagues/{lslug}/linem-up/", f"{league_name} Lin'em Up", "#f59e0b"),
            (f"{game_prefix}passport_fc.html", "Daily Passport FC", "#fb7185"),
            (f"{game_prefix}club_connect.html", "Daily Club Connect", "#06b6d4"),
        ]

    team_id = f"{canonical_url}#team"
    sports_team_node = {
        "@type": "SportsTeam",
        "@id": team_id,
        "name": name,
        "sport": "Association football",
        "url": canonical_url,
        "sameAs": [cfg["wikidata_url"]],
        "memberOf": {
            "@type": "SportsOrganization",
            "name": league_name,
            "url": f"{SITE_URL}{league_href}",
        },
    }

    transfers_table = _render_transfers_table(
        rec["top_transfers"],
        lang,
        route_header="Clube de Origem" if is_pt else ("Club de Origen" if is_es else "From Club"),
        route_formatter=lambda r: _esc(r["from_club"]),
    )
    transfers_section = _render_table_section(
        hubs_mod,
        "club-transfers-heading",
        transfers_h2,
        transfers_pill,
        "fa-accent-cyan",
        transfers_table,
    )

    passport_section = ""
    if rec["passport_stamps"]:
        pf_rows_html = "\n".join(
            f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-mono text-xs fa-accent-amber whitespace-nowrap">{_esc(translate_passport_tier_pt(r["difficulty"]) if is_pt else (translate_passport_tier_es(r["difficulty"]) if is_es else r["difficulty"]))}</td>
                            <td class="py-3 px-4 font-bold text-on-background whitespace-nowrap">{_esc(translate_nationality_pt(r["nationality"]) if is_pt else (translate_nationality_es(r["nationality"]) if is_es else r["nationality"]))}</td>
                            <td class="py-3 px-4 font-mono text-xs text-on-surface-variant">{r["pool_size"]}</td>
                            <td class="py-3 pl-4 text-on-surface-variant">{_esc(r["sample_players"])}</td>
                        </tr>"""
            for r in rec["passport_stamps"]
        )
        passport_table = _render_data_table(
            [
                "Nível" if is_pt else ("Nivel" if is_es else "Tier"),
                "Nacionalidade" if is_pt else ("Nacionalidad" if is_es else "Nationality"),
                "Elegíveis" if is_pt else ("Elegibles" if is_es else "Pool"),
                "Exemplos Verificados"
                if is_pt
                else ("Ejemplos Verificados" if is_es else "Verified Examples"),
            ],
            pf_rows_html,
        )
        passport_section = "\n" + _render_table_section(
            hubs_mod,
            "club-passport-heading",
            passport_h2,
            passport_pill,
            "fa-accent-amber",
            passport_table,
        )

    legends_section = ""
    if rec["legends"]:

        def _club_honour_badges(leg):
            tags = []
            if leg["bdo"]:
                tags.append(
                    "Bola de Ouro" if is_pt else ("Balón de Oro" if is_es else "Ballon d'Or")
                )
            if leg["wc"]:
                tags.append("Copa do Mundo" if is_pt else ("Mundial" if is_es else "World Cup"))
            if leg["ucl"]:
                tags.append("UCL")
            return (
                " · ".join(tags)
                if tags
                else ("Lenda" if is_pt else ("Leyenda" if is_es else "Legend"))
            )

        leg_rows_html = "\n".join(
            f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{_esc(leg["name"])}</td>
                            <td class="py-3 px-4 text-on-surface-variant whitespace-nowrap">{_esc(translate_nationality_pt(leg["nationality"]) if is_pt else (translate_nationality_es(leg["nationality"]) if is_es else leg["nationality"]))}</td>
                            <td class="py-3 px-4 font-mono text-xs text-on-surface-variant whitespace-nowrap">{_esc(translate_position_pt(leg["position"]) if is_pt else (translate_position_es(leg["position"]) if is_es else leg["position"]))}</td>
                            <td class="py-3 pl-4 font-mono text-xs fa-accent-amber whitespace-nowrap">{_esc(_club_honour_badges(leg))}</td>
                        </tr>"""
            for leg in rec["legends"]
        )
        legends_table = _render_data_table(
            [
                "Jogador" if is_pt else ("Futbolista" if is_es else "Player"),
                "Nacionalidade" if is_pt else ("Nacionalidad" if is_es else "Nationality"),
                "Posição" if is_pt else ("Posición" if is_es else "Position"),
                "Títulos Verificados"
                if is_pt
                else ("Honores Verificados" if is_es else "Verified Honours"),
            ],
            leg_rows_html,
        )
        legends_section = "\n" + _render_table_section(
            hubs_mod,
            "club-legends-heading",
            legends_h2,
            legends_pill,
            "fa-accent-amber",
            legends_table,
        )

    linem_section = ""
    if rec["linem_matches"]:
        lu_rows_html = "\n".join(
            f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background">{_esc(m["clash"])}</td>
                            <td class="py-3 px-4 font-mono text-xs text-on-surface-variant whitespace-nowrap">{_esc(m["season"])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{_esc(format_competition_name(m["competition"], lang="es" if is_es else "en"))}</td>
                            <td class="py-3 pl-4 text-on-surface-variant">{_esc(m["stadium"])}</td>
                        </tr>"""
            for m in rec["linem_matches"]
        )
        linem_table = _render_data_table(
            [
                "Partida" if is_pt else ("Partido" if is_es else "Match"),
                "Temporada" if (is_es or is_pt) else "Season",
                "Competição" if is_pt else ("Competición" if is_es else "Competition"),
                "Estádio" if is_pt else ("Estadio" if is_es else "Stadium"),
            ],
            lu_rows_html,
        )
        linem_section = "\n" + _render_table_section(
            hubs_mod,
            "club-linem-heading",
            linem_h2,
            f"{rec['linem_count']} {'CLÁSSICOS' if is_pt else ('CLÁSICOS' if is_es else 'CLASSICS')}",
            "fa-accent-purple",
            linem_table,
        )

    if is_pt:
        league_explore_entries = [
            (pt_copy["league_pt_path"], pt_copy["league_pt"], "purple"),
            ("/pt/ligas/", "Todas as Ligas", "cyan"),
        ]
        pt_peer_slugs = [
            c["slug"]
            for c in CLUB_HUB_CONFIGS
            if c["slug"] in PT_ENTITY_COPY
            and c["slug"] != cfg["slug"]
            and c["league_slug"] == cfg["league_slug"]
        ] + [
            c["slug"]
            for c in CLUB_HUB_CONFIGS
            if c["slug"] in PT_ENTITY_COPY
            and c["slug"] != cfg["slug"]
            and c["league_slug"] != cfg["league_slug"]
        ]
        explore_entries = [
            ("/pt/clubes/", "Todos os Clubes", "accent"),
            ("/pt/selecoes/", "Todas as Seleções", "cyan"),
            ("/pt/premios/", "Prêmios e Títulos", "amber"),
            ("/pt/trivia/", "Banco de Trivia", "accent"),
            *league_explore_entries,
            *[
                (PT_ENTITY_COPY[s]["pt_path"], PT_ENTITY_COPY[s]["name_pt"], "amber")
                for s in pt_peer_slugs[:6]
            ],
        ]
    else:
        same_league_peers = [
            c
            for c in CLUB_HUB_CONFIGS
            if c["slug"] != cfg["slug"] and c["league_slug"] == cfg["league_slug"]
        ]
        other_peers = [
            c
            for c in CLUB_HUB_CONFIGS
            if c["slug"] != cfg["slug"] and c["league_slug"] != cfg["league_slug"]
        ]
        selected_peers = (same_league_peers + other_peers)[:8]
        peer_clubs_html = _render_entity_link_cards(selected_peers, is_es, highlight_accent=True)
        sample_nations_html = _render_entity_link_cards(NATION_HUB_CONFIGS[:4], is_es)
        explore_entries = [
            (
                clubs_dir_href,
                f"Todos los {len(CLUB_HUB_CONFIGS)} Clubes"
                if is_es
                else f"All {len(CLUB_HUB_CONFIGS)} Club Hubs",
                "accent",
            ),
            (nations_dir_href, _esc(nations_dir_label), "cyan"),
            (
                "/es/ligas/europa-league/" if is_es else "/leagues/europa-league/",
                "UEFA Europa League" if is_es else "UEFA Europa League Hub",
                "amber",
            ),
            (
                "/es/premios/balon-de-oro/" if is_es else "/awards/ballon-dor/",
                "Balón de Oro (1956–2025)" if is_es else "Ballon d'Or Winners Hub",
                "amber",
            ),
            peer_clubs_html,
            sample_nations_html,
            (var_href, _esc(var_lbl), "amber"),
        ]

    club_candidates = [
        {"name": r["player_name"], "hint": f"{r['fee_str']} · {r['year']}"}
        for r in rec["top_transfers"]
    ]
    for leg in rec["legends"]:
        tags = []
        if leg["bdo"]:
            tags.append("Bola de Ouro" if is_pt else ("Balón de Oro" if is_es else "Ballon d'Or"))
        if leg["wc"]:
            tags.append("Copa" if is_pt else ("Mundial" if is_es else "World Cup"))
        if leg["ucl"]:
            tags.append("UCL")
        hint = (
            " · ".join(tags)
            if tags
            else (
                translate_position_pt(leg["position"])
                if is_pt
                else (translate_position_es(leg["position"]) if is_es else leg["position"])
            )
        )
        club_candidates.append({"name": leg["name"], "hint": hint})
    for stamp in rec["passport_stamps"]:
        nat_lbl = (
            translate_nationality_pt(stamp["nationality"])
            if is_pt
            else (translate_nationality_es(stamp["nationality"]) if is_es else stamp["nationality"])
        )
        for sample_name in str(stamp.get("sample_players") or "").split(","):
            s_clean = sample_name.strip()
            if s_clean:
                club_candidates.append({"name": s_clean, "hint": nat_lbl})

    club_micro_trivia = build_entity_micro_trivia_payload(
        entity_type="club",
        entity_slug=cfg["slug"],
        entity_name=name,
        lang=lang,
        candidates=club_candidates,
        cta_href=featured_links[0][0],
        cta_label=featured_links[0][1],
        secondary_cta_href=home_href,
        secondary_cta_label=(
            "Explorar Arcade Diário"
            if is_pt
            else ("Ver los 13 Modos Diarios" if is_es else "Explore All 13 Daily Modes")
        ),
    )

    return _render_entity_detail_hub(
        hubs_mod,
        games,
        lang,
        date_modified,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        title=title,
        description=description,
        h1_html=h1_html,
        subtitle=subtitle,
        breadcrumb_items=(
            [
                ("Início", "/pt/"),
                (clubs_dir_label, clubs_dir_href),
                (league_name, league_href),
                (name, None),
            ]
            if is_pt
            else [
                ("Inicio" if is_es else "Home", home_href),
                (clubs_dir_label, clubs_dir_href),
                (league_name, league_href),
                (name, None),
            ]
        ),
        badge_icon=cfg["icon"],
        badge_text=(
            f"HUB DE CLUBE VERIFICADO · {league_name.upper()}"
            if is_pt
            else f"{'HUB DE CLUB VERIFICADO' if is_es else 'VERIFIED CLUB HUB'} · {league_name.upper()}"
        ),
        badge_class=f"fa-accent-badge-{accent_hue}",
        badge_href=league_href,
        kpis=kpis,
        play_h2=play_h2,
        featured_links=featured_links,
        tactics_title=tactics_title,
        tactics_body=tactics_body,
        data_sections_html="\n".join(
            [transfers_section, passport_section, linem_section, legends_section]
        ),
        faqs=_build_club_faqs(cfg, rec, lang),
        explore_h2=explore_h2,
        explore_entries=explore_entries,
        itemlist_name=(
            f"Modos de Trivia do {name}"
            if is_pt
            else (f"Modos de Trivia del {name}" if is_es else f"{name} Trivia Modes")
        ),
        og_image_slug=f"club-{cfg['slug']}",
        extra_graph_nodes=(sports_team_node,),
        about={"@id": team_id},
        micro_trivia_payload=club_micro_trivia,
    )


def render_nation_hub(hubs_mod, cfg, rec, games, lang, date_modified=None):
    is_es = lang == "es"
    is_pt = lang == "pt"
    en_path = cfg["en_path"]
    es_path = cfg["es_path"]
    pt_path = get_entity_pt_path(cfg)
    pt_copy = PT_ENTITY_COPY.get(cfg["slug"], {})
    canonical_url = (
        f"{SITE_URL}{pt_path if (is_pt and pt_path) else (es_path if is_es else en_path)}"
    )
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    nations_dir_href = "/pt/selecoes/" if is_pt else ("/es/selecciones/" if is_es else "/nations/")
    nations_dir_label = "Seleções" if is_pt else ("Selecciones" if is_es else "Nations")
    clubs_dir_href = "/pt/clubes/" if is_pt else ("/es/clubes/" if is_es else "/clubs/")
    clubs_dir_label = "Clubes" if is_pt else ("Todos los Clubes" if is_es else "All Club Hubs")
    wc_name = "Copa do Mundo" if is_pt else ("Mundial" if is_es else "World Cup")
    wc_href = (
        "/pt/ligas/copa-do-mundo/"
        if is_pt
        else ("/es/ligas/mundial/" if is_es else "/leagues/world-cup/")
    )
    name = (
        pt_copy.get("name_pt", cfg["name_en"])
        if is_pt
        else (cfg["name_es"] if is_es else cfg["name_en"])
    )
    accent_hue = accent_hue_from_hex(cfg["accent"])
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")
    titles_count = cfg["titles_count"]

    top0 = (
        rec["top_transfers"][0]
        if rec["top_transfers"]
        else {"player_name": "—", "fee_str": "—", "to_club": "—", "year": "—"}
    )

    if is_pt:
        de_prep = _pt_country_de(name)
        de_upper = _pt_country_de(name, uppercase=True)
        title = f"Trivia {de_prep} {name}: Transferências e Lendas | Playmaker"
        if len(title) > 60:
            title = f"Trivia {de_prep} {name}: Copa e Transferências | Playmaker"
        if titles_count > 0:
            description = (
                f"Jogue trivia da Seleção {de_prep} {name} ({titles_count} Copas do Mundo) com dados do "
                f"Transfermarkt: transferência recorde {top0['player_name']} ({top0['fee_str']}), lendas e jogos diários."
            )
            wc_kpi = ("COPAS DO MUNDO", f"{titles_count} ({cfg['title_years']})")
            badge_text = f"CAMPEÃ DO MUNDO · {titles_count}★"
        else:
            description = (
                f"Jogue trivia da Seleção {de_prep} {name} com dados do Transfermarkt: transferência recorde "
                f"{top0['player_name']} ({top0['fee_str']}), lendas verificadas e jogos diários."
            )
            wc_kpi = ("MELHOR COPA", pt_copy.get("best_finish_pt", "Copa do Mundo 2026"))
            badge_text = "SELEÇÃO NA COPA · 2026"
        h1_html = f'SELEÇÃO {de_upper} <span class="text-primary-container neon-text-glow">{_esc(name.upper())}</span>'
        subtitle = pt_copy.get("blurb_pt", cfg["blurb_en"])
        tactics_title = f"DICAS TÁTICAS PARA TABULEIROS {de_upper} {name.upper()}"
        tactics_body = pt_copy.get("tactics_pt", cfg["tactics_en"])
        kpis = [
            wc_kpi,
            ("TRANSFERÊNCIA RECORDE (€)", f"{top0['player_name']} · {top0['fee_str']}"),
            ("JOGADORES INDEXADOS", f"{rec['tracked_players_count']:,}"),
            (
                "CAMPEÕES NO ARQUIVO",
                f"{rec['wc_winners_count']} Copa · {rec['ucl_winners_count']} UCL",
            ),
        ]
        transfers_h2 = f"TOP {len(rec['top_transfers'])} TRANSFERÊNCIAS MAIS CARAS {de_upper} {name.upper()} (TRANSFERMARKT)"
        transfers_pill = "TRANSFERÊNCIAS DEFINITIVAS · EUROS (€)"
        legends_h2 = f"LENDAS E CAMPEÕES VERIFICADOS {de_upper} {name.upper()}"
        legends_pill = "REGISTRO DE TÍTULOS · TRANSFERMARKT + WIKIDATA"
        play_h2 = f"MODOS DIÁRIOS EM PORTUGUÊS PARA {name.upper()}"
        explore_h2 = "EXPLORE CLUBES, SELEÇÕES E LIGAS EM PORTUGUÊS"
        var_href, var_lbl = "/pt/ligas/brasileirao/", "Hub do Brasileirão Série A"
        featured_links = [
            (f"{game_prefix}top_transfers.html", "Top Transferências Diário", "#10b981"),
            (f"{game_prefix}transfer_destination.html", "Destino da Transferência", "#0ea5e9"),
            (f"{game_prefix}top_scorers.html", "Artilheiros Diário", "#a855f7"),
            (f"{game_prefix}linem_up.html", "Escalação Diário", "#f59e0b"),
            (f"{game_prefix}passport_fc.html", "Passaporte FC Diário", "#fb7185"),
            (f"{game_prefix}more_or_less.html", "Mais ou Menos Diário", "#06b6d4"),
        ]
    elif is_es:
        title = f"Trivia de {name}: Mundial y Fichajes | Playmaker"
        if titles_count > 0:
            description = (
                f"Juega trivia de {name} ({titles_count} títulos del Mundial) con datos de "
                f"Transfermarkt: fichaje récord {top0['player_name']} ({top0['fee_str']}), leyendas y modos diarios."
            )
            wc_kpi = ("COPAS DEL MUNDO", f"{titles_count} ({cfg['title_years']})")
            badge_text = f"CAMPEONA DEL MUNDO · {titles_count}★"
        else:
            description = (
                f"Juega trivia de {name} rumbo al Mundial 2026 con datos de Transfermarkt: "
                f"fichaje récord {top0['player_name']} ({top0['fee_str']}), leyendas y modos diarios."
            )
            wc_kpi = ("MEJOR MUNDIAL", cfg.get("best_finish_es", "Mundial 2026"))
            badge_text = "SELECCIÓN MUNDIALISTA · 2026"
        h1_html = f'SELECCIÓN DE <span class="text-primary-container neon-text-glow">{_esc(name.upper())}</span>'
        subtitle = cfg["blurb_es"]
        tactics_title = f"CLAVES TÁCTICAS PARA TABLEROS DE {name.upper()}"
        tactics_body = cfg["tactics_es"]
        kpis = [
            wc_kpi,
            ("TRASPASO RÉCORD (€)", f"{top0['player_name']} · {top0['fee_str']}"),
            ("JUGADORES INDEXADOS", f"{rec['tracked_players_count']:,}"),
            (
                "CAMPEONES EN ARCHIVO",
                f"{rec['wc_winners_count']} Mundial · {rec['ucl_winners_count']} UCL",
            ),
        ]
        transfers_h2 = (
            f"TOP {len(rec['top_transfers'])} TRASPASOS MÁS CAROS DE {name.upper()} (TRANSFERMARKT)"
        )
        transfers_pill = "TRASPASOS PERMANENTES · EUROS (€)"
        legends_h2 = f"LEYENDAS Y CAMPEONES VERIFICADOS DE {name.upper()}"
        legends_pill = "REGISTRO DE HONORES · TRANSFERMARKT + WIKIDATA"
        play_h2 = f"MODOS DEL MUNDIAL Y DIARIOS PARA {name.upper()}"
        explore_h2 = "EXPLORA LAS 16 SELECCIONES, CLUBES Y GUÍAS"
        var_href, var_lbl = "/es/guias/errores-trivia-futbol/", "Guía de Errores y Trampas VAR"
        featured_links = [
            ("/es/ligas/mundial/top-fichajes/", "Top Fichajes · Mundial", "#10b981"),
            ("/es/ligas/mundial/maximos-goleadores/", "Máximos Goleadores · Mundial", "#0ea5e9"),
            ("/es/ligas/mundial/once-inicial/", "Once Inicial · Mundial", "#f59e0b"),
            ("/es/ligas/mundial/esto-y-aquello/", "Esto y Aquello · Mundial", "#a855f7"),
            (
                "/es/ligas/mundial/cadena-de-jugadores/",
                "Cadena de Jugadores · Mundial",
                "#fb7185",
            ),
            (f"{game_prefix}passport_fc.html", "Pasaporte FC Diario", "#06b6d4"),
        ]
    else:
        title = f"{name} World Cup Trivia & Record Transfers | Playmaker"
        if titles_count > 0:
            description = (
                f"Play free {name} World Cup & soccer trivia backed by Transfermarkt: {titles_count} "
                f"World Cup titles, record transfer {top0['player_name']} ({top0['fee_str']}), and legends."
            )
            wc_kpi = ("WORLD CUP TITLES", f"{titles_count} ({cfg['title_years']})")
            badge_text = f"WORLD CUP CHAMPION · {titles_count}★"
        else:
            description = (
                f"Play free {name} World Cup 2026 & soccer trivia backed by Transfermarkt: "
                f"record transfer {top0['player_name']} ({top0['fee_str']}), legends, and daily modes."
            )
            wc_kpi = ("BEST WORLD CUP", cfg.get("best_finish_en", "World Cup 2026"))
            badge_text = "WORLD CUP 2026 CONTENDER"
        h1_html = f'{_esc(name.upper())} <span class="text-primary-container neon-text-glow">WORLD CUP HUB</span>'
        subtitle = cfg["blurb_en"]
        tactics_title = f"HOW TO MASTER {name.upper()} TRIVIA BOARDS"
        tactics_body = cfg["tactics_en"]
        kpis = [
            wc_kpi,
            ("RECORD TRANSFER (€)", f"{top0['player_name']} · {top0['fee_str']}"),
            ("INDEXED PLAYERS", f"{rec['tracked_players_count']:,}"),
            ("VERIFIED HONOURS", f"{rec['wc_winners_count']} WC · {rec['ucl_winners_count']} UCL"),
        ]
        transfers_h2 = f"{name.upper()} TOP {len(rec['top_transfers'])} MOST EXPENSIVE TRANSFERS (TRANSFERMARKT)"
        transfers_pill = "PERMANENT FEES · EUROS (€)"
        legends_h2 = f"VERIFIED {name.upper()} WORLD CUP & EUROPEAN LEGENDS"
        legends_pill = "HONOURS REGISTRY · TRANSFERMARKT + WIKIDATA"
        play_h2 = f"WORLD CUP & DAILY MODES FOR {name.upper()} FANS"
        explore_h2 = "EXPLORE ALL 16 NATIONAL TEAMS, CLUBS & GUIDES"
        var_href, var_lbl = (
            "/guides/football-trivia-mistakes/",
            "Football Trivia Mistakes & VAR Traps",
        )
        featured_links = [
            ("/leagues/world-cup/top-transfers/", "World Cup Top Transfers", "#10b981"),
            ("/leagues/world-cup/top-scorers/", "World Cup Top Scorers", "#0ea5e9"),
            ("/leagues/world-cup/linem-up/", "World Cup Lin'em Up", "#f59e0b"),
            ("/leagues/world-cup/this-and-that/", "World Cup This & That", "#a855f7"),
            ("/leagues/world-cup/player-chain/", "World Cup Player Chain", "#fb7185"),
            (f"{game_prefix}passport_fc.html", "Daily Passport FC", "#06b6d4"),
        ]

    country_id = f"{canonical_url}#country"
    team_id = f"{canonical_url}#team"
    country_node = {
        "@type": "Country",
        "@id": country_id,
        "name": name,
        "sameAs": [cfg["country_wikidata_url"]],
    }
    team_name = (
        f"Seleção de futebol {_pt_country_de(name)} {name}"
        if is_pt
        else (f"Selección de fútbol de {name}" if is_es else f"{name} national football team")
    )
    sports_team_node = {
        "@type": "SportsTeam",
        "@id": team_id,
        "name": team_name,
        "sport": "Association football",
        "url": canonical_url,
        "sameAs": [cfg["team_wikidata_url"]],
        "location": {"@id": country_id},
    }

    transfers_table = _render_transfers_table(
        rec["top_transfers"],
        lang,
        route_header="Transferência" if is_pt else ("Traspaso" if is_es else "Transfer"),
        route_formatter=lambda r: f"{_esc(r['from_club'])} → {_esc(r['to_club'])}",
    )
    transfers_section = _render_table_section(
        hubs_mod,
        "nation-transfers-heading",
        transfers_h2,
        transfers_pill,
        "fa-accent-cyan",
        transfers_table,
    )

    legends_section_html = ""
    if rec["legends"]:

        def _honour_badges(leg):
            tags = []
            if leg["wc"]:
                tags.append("Copa do Mundo" if is_pt else ("Mundial" if is_es else "World Cup"))
            if leg["ucl"]:
                tags.append("UCL")
            if leg["bdo"]:
                tags.append("Bola de Ouro" if is_pt else "Ballon d'Or")
            return (
                " · ".join(tags)
                if tags
                else ("Lenda" if is_pt else ("Leyenda" if is_es else "Legend"))
            )

        leg_rows_html = "\n".join(
            f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{_esc(leg["name"])}</td>
                            <td class="py-3 px-4 font-mono text-xs text-on-surface-variant whitespace-nowrap">{_esc(translate_position_pt(leg["position"]) if is_pt else (translate_position_es(leg["position"]) if is_es else leg["position"]))}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{_esc(", ".join(leg["clubs"]))}</td>
                            <td class="py-3 pl-4 font-mono text-xs fa-accent-amber whitespace-nowrap">{_esc(_honour_badges(leg))}</td>
                        </tr>"""
            for leg in rec["legends"]
        )
        legends_table = _render_data_table(
            [
                "Jogador" if is_pt else ("Futbolista" if is_es else "Player"),
                "Posição" if is_pt else ("Posición" if is_es else "Position"),
                "Clubes em Destaque"
                if is_pt
                else ("Clubes Destacados" if is_es else "Notable Clubs"),
                "Títulos Verificados"
                if is_pt
                else ("Honores Verificados" if is_es else "Verified Honours"),
            ],
            leg_rows_html,
        )
        legends_section_html = _render_table_section(
            hubs_mod,
            "nation-legends-heading",
            legends_h2,
            legends_pill,
            "fa-accent-amber",
            legends_table,
        )

    if is_pt:
        pt_peer_nations = [
            (PT_ENTITY_COPY[n["slug"]]["pt_path"], PT_ENTITY_COPY[n["slug"]]["name_pt"], "accent")
            for n in NATION_HUB_CONFIGS
            if n["slug"] in PT_ENTITY_COPY and n["slug"] != cfg["slug"]
        ][:6]
        explore_entries = [
            ("/pt/selecoes/", "Todas as Seleções", "accent"),
            ("/pt/clubes/", "Todos os Clubes", "cyan"),
            ("/pt/premios/", "Prêmios e Títulos", "amber"),
            ("/pt/ligas/copa-do-mundo/", "Copa do Mundo", "amber"),
            *pt_peer_nations,
        ]
    else:
        peer_nations = [n for n in NATION_HUB_CONFIGS if n["slug"] != cfg["slug"]]
        peer_nations_html = _render_entity_link_cards(peer_nations, is_es, highlight_accent=True)
        sample_clubs_html = _render_entity_link_cards(CLUB_HUB_CONFIGS[:4], is_es)
        explore_entries = [
            (
                nations_dir_href,
                "Todas las 16 Selecciones" if is_es else "All 16 National Teams",
                "accent",
            ),
            (clubs_dir_href, _esc(clubs_dir_label), "cyan"),
            peer_nations_html,
            sample_clubs_html,
            (var_href, _esc(var_lbl), "amber"),
        ]

    nation_candidates = [
        {"name": r["player_name"], "hint": f"{r['fee_str']} · {r['to_club']} ({r['year']})"}
        for r in rec["top_transfers"]
    ]
    for leg in rec["legends"]:
        tags = []
        if leg["wc"]:
            tags.append("Copa" if is_pt else ("Mundial" if is_es else "World Cup"))
        if leg["ucl"]:
            tags.append("UCL")
        if leg["bdo"]:
            tags.append("Bola de Ouro" if is_pt else ("Balón de Oro" if is_es else "Ballon d'Or"))
        hint = (
            " · ".join(tags)
            if tags
            else (
                translate_position_pt(leg["position"])
                if is_pt
                else (translate_position_es(leg["position"]) if is_es else leg["position"])
            )
        )
        nation_candidates.append({"name": leg["name"], "hint": hint})

    nation_micro_trivia = build_entity_micro_trivia_payload(
        entity_type="nation",
        entity_slug=cfg["slug"],
        entity_name=name,
        lang=lang,
        candidates=nation_candidates,
        cta_href=featured_links[0][0],
        cta_label=featured_links[0][1],
        secondary_cta_href=home_href,
        secondary_cta_label=(
            "Explorar Arcade Diário"
            if is_pt
            else ("Ver los 13 Modos Diarios" if is_es else "Explore All 13 Daily Modes")
        ),
    )

    return _render_entity_detail_hub(
        hubs_mod,
        games,
        lang,
        date_modified,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        title=title,
        description=description,
        h1_html=h1_html,
        subtitle=subtitle,
        breadcrumb_items=(
            [
                ("Início", "/pt/"),
                (nations_dir_label, nations_dir_href),
                (name, None),
            ]
            if is_pt
            else [
                ("Inicio" if is_es else "Home", home_href),
                (nations_dir_label, nations_dir_href),
                (wc_name, wc_href),
                (name, None),
            ]
        ),
        badge_icon=cfg["icon"],
        badge_text=badge_text,
        badge_class=f"fa-accent-badge-{accent_hue}",
        badge_href=wc_href,
        kpis=kpis,
        play_h2=play_h2,
        featured_links=featured_links,
        tactics_title=tactics_title,
        tactics_body=tactics_body,
        data_sections_html=f"{transfers_section}\n\n{legends_section_html}",
        faqs=_build_nation_faqs(cfg, rec, lang),
        explore_h2=explore_h2,
        explore_entries=explore_entries,
        itemlist_name=(
            f"Modos de Trivia {_pt_country_de(name)} {name}"
            if is_pt
            else (f"Modos de Trivia de {name}" if is_es else f"{name} World Cup Trivia Modes")
        ),
        og_image_slug=f"nation-{cfg['slug']}",
        extra_graph_nodes=(country_node, sports_team_node),
        about=[{"@id": country_id}, {"@id": team_id}],
        micro_trivia_payload=nation_micro_trivia,
    )


def _render_entity_directory_index(
    hubs_mod,
    games,
    lang,
    date_modified=None,
    *,
    en_path,
    es_path,
    pt_path=None,
    title,
    description,
    h1_html,
    subtitle,
    crumb_label,
    itemlist_name,
    cta_label,
    explore_h2,
    hero_badge_text,
    hero_badge_class,
    hero_badge_icon,
    og_image_slug,
    items,
    cross_cards,
):
    """Renders a localized entity hub directory index page with six-node JSON-LD."""
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    is_pt = lang == "pt"
    asset_prefix = "../../" if (is_es or is_pt) else "../"
    canonical_path = pt_path if (is_pt and pt_path) else (es_path if is_es else en_path)
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/pt/" if is_pt else (f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/")
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    home_crumb = "Início" if is_pt else ("Inicio" if is_es else "Home")
    nav_aria = "Navegação" if is_pt else ("Ruta de navegación" if is_es else "Breadcrumb")

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        itemlist_name=itemlist_name,
        itemlist_items=[(item["name"], item["url"]) for item in items],
        breadcrumb_items=[(home_crumb, home_url), (crumb_label, canonical_url)],
        include_dataset=True,
        games=games,
        dataset_position="after_itemlist",
        breadcrumb_first=True,
    )

    cards_html = "\n".join(
        f"""            <a href="{item["href"]}" class="glass-card rounded-2xl p-6 sm:p-7 border border-white/10 hover:border-white/25 transition-colors flex flex-col justify-between gap-5 group">
                <div class="space-y-3.5">
                    <div class="flex items-center justify-between gap-3">
                        <span class="font-mono text-[11px] uppercase tracking-widest font-bold fa-accent-{accent_hue_from_hex(item["accent"])}">{_esc(item["badge"])}</span>
                        <span class="w-10 h-10 rounded-xl flex items-center justify-center border fa-accent-badge-{accent_hue_from_hex(item["accent"])}">
                            <span class="material-symbols-outlined text-[20px]" aria-hidden="true">{item["icon"]}</span>
                        </span>
                    </div>
                    <h2 class="font-headline text-3xl italic uppercase text-on-background group-hover:text-accent transition-colors">{_esc(item["name"])}</h2>
                    <p class="font-body text-sm sm:text-base text-on-surface-variant leading-relaxed">{_esc(item["desc"])}</p>
                    <p class="font-mono text-xs text-on-surface-variant/85 pt-2 border-t border-white/10">{_esc(item["stat_line"])}</p>
                </div>
                <div class="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-wider font-bold fa-accent-{accent_hue_from_hex(item["accent"])}">
                    <span>{_esc(cta_label)}</span>
                    <span class="material-symbols-outlined text-[16px] group-hover:translate-x-0.5 transition-transform" aria-hidden="true">arrow_forward</span>
                </div>
            </a>"""
        for item in items
    )

    cross_html = "\n".join(
        f"""                <a href="{href}" class="glass-card rounded-xl px-4 py-3.5 flex items-center justify-between gap-3 border border-white/10 fa-accent-hover-{hue} transition-colors group">
                    <div>
                        <span class="block font-headline text-lg uppercase italic fa-accent-{hue}">{_esc(lbl)}</span>
                        <span class="block font-mono text-[11px] text-on-surface-variant">{_esc(sub)}</span>
                    </div>
                    <span class="material-symbols-outlined fa-accent-{hue} text-[18px] group-hover:translate-x-0.5 transition-transform" aria-hidden="true">arrow_forward</span>
                </a>"""
        for href, lbl, sub, hue in cross_cards
    )

    og_image_url = _resolve_entity_og_image_url(og_image_slug, lang)
    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="{nav_aria}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{home_crumb}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <span class="text-accent font-semibold">{_esc(crumb_label)}</span>
            </nav>
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full border {hero_badge_class} font-mono text-[11px] uppercase tracking-widest">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">{hero_badge_icon}</span>
                <span>{_esc(hero_badge_text)}</span>
            </div>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{_esc(subtitle)}</p>
        </section>

        <section class="grid grid-cols-1 md:grid-cols-2 gap-5">
{cards_html}
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{_esc(explore_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
{cross_html}
            </div>
        </section>"""

    return hubs_mod.render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="website",
        og_image_url=og_image_url,
    )


def _format_natural_list(items, is_es, is_pt=False):
    """Formats a sequence of names into natural English, Spanish, or Portuguese prose."""
    cleaned = [str(item).strip() for item in items if str(item or "").strip()]
    if not cleaned:
        return ""
    if len(cleaned) == 1:
        return cleaned[0]
    conj = "e" if is_pt else ("y" if is_es else "and")
    if len(cleaned) == 2:
        return f"{cleaned[0]} {conj} {cleaned[1]}"
    if is_es or is_pt:
        return f"{', '.join(cleaned[:-1])} {conj} {cleaned[-1]}"
    return f"{', '.join(cleaned[:-1])}, {conj} {cleaned[-1]}"


def render_ballon_dor_hub(hubs_mod, datasets, games, lang, date_modified=None):
    """Renders trilingual Ballon d'Or award hubs (/awards/ballon-dor/, /es/premios/balon-de-oro/, /pt/premios/bola-de-ouro/)."""
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    is_pt = lang == "pt"
    en_path = "/awards/ballon-dor/"
    es_path = "/es/premios/balon-de-oro/"
    pt_path = "/pt/premios/bola-de-ouro/"
    canonical_url = f"{SITE_URL}{pt_path if is_pt else (es_path if is_es else en_path)}"
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")

    bdo = datasets.get("ballon_dor_honour", {})
    entries = bdo.get("entries", [])
    hc = datasets.get("historical_careers", {})
    career_stats_by_pid = datasets.get("career_stats_by_pid", {})
    career_stats_by_name = datasets.get("career_stats_by_name", {})
    honours_by_pid = datasets.get("honours_by_pid", {})
    honours_by_name = datasets.get("honours_by_name", {})

    enriched = []
    nat_counts = defaultdict(int)
    for e in entries:
        cname = (e.get("canonical_name") or "").strip()
        nat = (e.get("nationality") or "").strip()
        nat_counts[nat] += 1
        info = hc.get(cname, {})
        pid = str(e.get("player_id") or info.get("player_id") or "")
        stats_profile = (
            career_stats_by_pid.get(pid)
            or career_stats_by_name.get(_normalize_player_key(cname))
            or {}
        )
        fallback_clubs = (
            (stats_profile.get("club") or {}).get("clubs")
            if isinstance(stats_profile.get("club"), dict)
            and stats_profile.get("club_stats_completeness", "complete") == "complete"
            else []
        ) or []
        clubs = list(info.get("clubs") or fallback_clubs)[:4]
        position = info.get("position") or stats_profile.get("position") or "Forward"
        hset = honours_by_pid.get(pid, set()) | honours_by_name.get(cname.lower(), set())
        enriched.append(
            {
                "name": cname,
                "nationality": nat,
                "birth_year": e.get("birth_year") or "—",
                "position": position,
                "clubs": clubs,
                "ucl": "ucl_winner" in hset,
                "wc": "world_cup_winner" in hset,
            }
        )
    enriched.sort(key=lambda x: (-(int(x["wc"]) * 2 + int(x["ucl"])), x["name"]))
    top_nations = sorted(nat_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:10]
    triple_crown_names = [x["name"] for x in enriched if x["wc"] and x["ucl"]]
    triple_crown_count = len(triple_crown_names)
    triple_crown_prose = _format_natural_list(triple_crown_names, is_es, is_pt=is_pt)
    wc_count = len(datasets.get("world_cup_winner_honour", {}).get("entries", []))
    ucl_count = len(datasets.get("ucl_winner_honour", {}).get("entries", []))
    pt_club_count = sum(1 for c in CLUB_HUB_CONFIGS if c["slug"] in PT_ENTITY_COPY)
    pt_nation_count = sum(1 for n in NATION_HUB_CONFIGS if n["slug"] in PT_ENTITY_COPY)

    if is_pt:
        title = "Bola de Ouro (1956–2025): Vencedores e Trivia | Playmaker"
        description = (
            f"Explore as {len(enriched)} lendas da Bola de Ouro verificadas no Wikidata e "
            "Transfermarkt (1956–2025): clubes, nacionalidades e trivia diária grátis."
        )
        h1_html = (
            'VENCEDORES DA <span class="text-primary-container neon-text-glow">BOLA DE OURO</span>'
        )
        subtitle = (
            f"Registro verificado de {len(enriched)} lendas da Bola de Ouro (1956–2025) no "
            "Wikidata e Transfermarkt: clubes de carreira, Champions/Copa do Mundo e modos diários."
        )
        badge_text = f"REGISTRO DE TÍTULOS · {len(enriched)} LENDAS (1956–2025)"
        kpis = [
            ("LENDAS RESOLVIDAS", str(len(enriched))),
            ("COBERTURA HISTÓRICA", "1956–2025"),
            ("TRÍPLICE COROA (BDO+UCL+COPA)", str(triple_crown_count)),
            ("PAÍSES REPRESENTADOS", str(len(nat_counts))),
        ]
        play_h2 = "JOGUE MODOS DIÁRIOS COM LENDAS DA BOLA DE OURO"
        winners_h2 = f"AS {len(enriched)} LENDAS VERIFICADAS DA BOLA DE OURO (1956–2025)"
        winners_pill = "WIKIDATA + TRANSFERMARKT · REGISTRO DE TÍTULOS"
        nations_h2 = "PAÍSES COM MAIS LENDAS DA BOLA DE OURO NO REGISTRO"
        nations_pill = "NACIONALIDADE FIFA PRINCIPAL"
        tactics_title = "REGRAS ESSENCIAIS DA BOLA DE OURO PARA TRIVIA DE FUTEBOL"
        tactics_body = (
            "A Bola de Ouro é uma das categorias mais exigentes em Isto & Aquilo e Qualquer Um Menos. "
            "Lembre das quatro eras históricas do prêmio: de 1956 a 1994 apenas jogadores europeus "
            "eram elegíveis (por isso Pelé e Diego Maradona não figuram nos vencedores originais); "
            "em 1995 abriu-se a qualquer atleta em clubes europeus (vencida por George Weah); entre "
            "2010 e 2015 fundiu-se como Bola de Ouro da FIFA; e a edição de 2020 foi cancelada. "
            f"Memorizar lendas da Tríplice Coroa (Bola de Ouro, Champions League e Copa do Mundo) como "
            f"{triple_crown_prose} desbloqueia respostas de elite em todos os tabuleiros."
        )
        featured_links = [
            (f"{game_prefix}this_and_that.html", "Isto & Aquilo Diário", "#10b981"),
            (f"{game_prefix}anyone_but.html", "Qualquer Um Menos Diário", "#0ea5e9"),
            (f"{game_prefix}player_chain.html", "Corrente de Jogadores Diário", "#a855f7"),
            (f"{game_prefix}played_with.html", "Jogou Com Diário", "#f59e0b"),
            ("/pt/clubes/real-madrid/", "Hub do Real Madrid", "#fb7185"),
            ("/pt/clubes/barcelona/", "Hub do Barcelona", "#06b6d4"),
        ]
        faqs = [
            (
                "Quantos vencedores da Bola de Ouro estão verificados no registro do Playmaker?",
                f"O registro verificado do Playmaker reúne {len(enriched)} lendas da Bola de Ouro entre 1956 e 2025, com títulos e clubes de carreira cruzados no Wikidata e Transfermarkt.",
            ),
            (
                "Por que Pelé e Diego Maradona não aparecem como vencedores da Bola de Ouro nos jogos?",
                "Entre 1956 e 1994 a France Football restringia a Bola de Ouro exclusivamente a jogadores europeus; a elegibilidade global começou em 1995 com George Weah.",
            ),
            (
                "Quais modos diários do Playmaker testam vencedores da Bola de Ouro?",
                "Os títulos verificados da Bola de Ouro aparecem em Isto & Aquilo, Qualquer Um Menos e funcionam como conexões estratégicas em Corrente de Jogadores e Jogou Com.",
            ),
            (
                "Quantas lendas da Bola de Ouro também venceram Champions League e Copa do Mundo?",
                f"Entre as {len(enriched)} lendas verificadas da Bola de Ouro no Playmaker, {triple_crown_count} também possuem títulos verificados da UEFA Champions League e da Copa do Mundo.",
            ),
        ]
    elif is_es:
        title = "Balón de Oro (1956–2025): Ganadores y Trivia | Playmaker"
        description = (
            f"Explora las {len(enriched)} leyendas del Balón de Oro verificadas en Wikidata y "
            "Transfermarkt (1956–2025): clubes, nacionalidades y trivia diaria gratis."
        )
        h1_html = (
            'GANADORES DEL <span class="text-primary-container neon-text-glow">BALÓN DE ORO</span>'
        )
        subtitle = (
            f"Registro verificado de {len(enriched)} leyendas del Balón de Oro (1956–2025) en "
            "Wikidata y Transfermarkt: trayectorias, títulos de Champions/Mundial y modos diarios."
        )
        badge_text = f"REGISTRO DE HONORES · {len(enriched)} LEYENDAS (1956–2025)"
        kpis = [
            ("LEYENDAS RESUELTAS", str(len(enriched))),
            ("COBERTURA HISTÓRICA", "1956–2025"),
            ("TRIPLE CORONA (BDO+UCL+WC)", str(triple_crown_count)),
            ("PAÍSES REPRESENTADOS", str(len(nat_counts))),
        ]
        play_h2 = "JUEGA MODOS DIARIOS CON LEYENDAS DEL BALÓN DE ORO"
        winners_h2 = f"LAS {len(enriched)} LEYENDAS VERIFICADAS DEL BALÓN DE ORO (1956–2025)"
        winners_pill = "WIKIDATA + TRANSFERMARKT · REGISTRO DE HONORES"
        nations_h2 = "PAÍSES CON MÁS LEYENDAS DEL BALÓN DE ORO EN EL REGISTRO"
        nations_pill = "NACIONALIDAD FIFA PRINCIPAL"
        tactics_title = "CLAVES DE TRIVIA SOBRE LAS ERAS DEL BALÓN DE ORO"
        tactics_body = (
            "El Balón de Oro es una de las categorías más exigentes en Esto y Aquello y Cualquiera Menos. "
            "Recuerda sus cuatro eras históricas: de 1956 a 1994 solo podían ganarlo futbolistas europeos "
            "(motivo por el cual Pelé y Diego Maradona no figuran en los ganadores originales), en 1995 se "
            "abrió a cualquier jugador de clubes europeos (ganado por George Weah), entre 2010 y 2015 se "
            "fusionó temporalmente con el premio FIFA, y en 2020 no se entregó por la pandemia. Conocer "
            f"qué ganadores completaron la Triple Corona (Balón de Oro, Champions League y Mundial) como "
            f"{triple_crown_prose} resuelve las casillas más difíciles."
        )
        featured_links = [
            (f"{game_prefix}this_and_that.html", "Esto y Aquello Diario", "#10b981"),
            (f"{game_prefix}anyone_but.html", "Cualquiera Menos Diario", "#0ea5e9"),
            (f"{game_prefix}player_chain.html", "Cadena de Jugadores Diario", "#a855f7"),
            (f"{game_prefix}played_with.html", "Jugó Con Diario", "#f59e0b"),
            ("/es/clubes/real-madrid/", "Hub del Real Madrid", "#fb7185"),
            ("/es/clubes/barcelona/", "Hub del Barcelona", "#06b6d4"),
        ]
        faqs = [
            (
                "¿Cuántos ganadores del Balón de Oro están verificados en el registro de Playmaker?",
                f"El registro verificado de Playmaker reúne {len(enriched)} leyendas del Balón de Oro entre 1956 y 2025, con sus títulos y trayectorias de clubes contrastados en Wikidata y Transfermarkt.",
            ),
            (
                "¿Por qué Pelé y Diego Maradona no aparecen como ganadores del Balón de Oro en trivia?",
                "Entre 1956 y 1994 el Balón de Oro estaba restringido exclusivamente a futbolistas con nacionalidad europea; la elegibilidad global comenzó en 1995 con George Weah.",
            ),
            (
                "¿En qué modos de Playmaker aparece el criterio Ganador del Balón de Oro?",
                "El criterio de honores verificados de Balón de Oro aparece en Esto y Aquello, Cualquiera Menos y como puente clave en Cadena de Jugadores y Jugó Con.",
            ),
            (
                "¿Cuántas leyendas del registro han ganado Balón de Oro, Champions League y Mundial?",
                f"Dentro de las {len(enriched)} leyendas verificadas del Balón de Oro en Playmaker, {triple_crown_count} también cuentan con títulos verificados de Champions League y Copa del Mundo.",
            ),
        ]
    else:
        title = "Ballon d'Or Winners (1956–2025) & Trivia Hub | Playmaker"
        description = (
            f"Explore {len(enriched)} Wikidata & Transfermarkt verified Ballon d'Or legends "
            "(1956–2025): career clubs, nationalities, Triple Crown winners, and free trivia."
        )
        h1_html = (
            'BALLON D\'OR <span class="text-primary-container neon-text-glow">WINNERS HUB</span>'
        )
        subtitle = (
            f"Verified registry of {len(enriched)} Ballon d'Or legends (1956–2025) grounded in "
            "Wikidata and Transfermarkt: career clubs, UCL/World Cup honours, and daily trivia."
        )
        badge_text = f"VERIFIED HONOURS REGISTRY · {len(enriched)} LEGENDS (1956–2025)"
        kpis = [
            ("RESOLVED LEGENDS", str(len(enriched))),
            ("HISTORICAL SPAN", "1956–2025"),
            ("TRIPLE CROWN (BDO+UCL+WC)", str(triple_crown_count)),
            ("NATIONS REPRESENTED", str(len(nat_counts))),
        ]
        play_h2 = "PLAY DAILY TRIVIA MODES FEATURING BALLON D'OR LEGENDS"
        winners_h2 = f"ALL {len(enriched)} VERIFIED BALLON D'OR LEGENDS (1956–2025)"
        winners_pill = "WIKIDATA + TRANSFERMARKT · HONOURS REGISTRY"
        nations_h2 = "TOP NATIONS BY RESOLVED BALLON D'OR LEGENDS"
        nations_pill = "PRIMARY FIFA NATIONALITY"
        tactics_title = "ESSENTIAL BALLON D'OR ELIGIBILITY RULES FOR FOOTBALL TRIVIA"
        tactics_body = (
            "Ballon d'Or criteria create some of the trickiest intersections in This & That and Anyone But. "
            "Keep the award's four historical eras in mind: from 1956 to 1994 only European players were "
            "eligible (which is why Pelé and Diego Maradona never won the original award); in 1995 eligibility "
            "expanded to all players at European clubs (won by Liberia's George Weah); from 2010 to 2015 it "
            "merged as the FIFA Ballon d'Or; and the 2020 edition was cancelled. Memorizing Triple Crown "
            f"legends who won the Ballon d'Or, UEFA Champions League, and FIFA World Cup—{triple_crown_prose}"
            "—unlocks elite answers on every board."
        )
        featured_links = [
            (f"{game_prefix}this_and_that.html", "Daily This & That", "#10b981"),
            (f"{game_prefix}anyone_but.html", "Daily Anyone But", "#0ea5e9"),
            (f"{game_prefix}player_chain.html", "Daily Player Chain", "#a855f7"),
            (f"{game_prefix}played_with.html", "Daily Played With", "#f59e0b"),
            ("/clubs/real-madrid/", "Real Madrid Club Hub", "#fb7185"),
            ("/clubs/barcelona/", "Barcelona Club Hub", "#06b6d4"),
        ]
        faqs = [
            (
                "How many Ballon d'Or winners are verified in Playmaker's honours registry?",
                f"Playmaker's verified honours registry covers {len(enriched)} Ballon d'Or legends from 1956 through 2025, with each player's awards and career clubs cross-checked against Wikidata and Transfermarkt.",
            ),
            (
                "Why are Pelé and Diego Maradona excluded from Ballon d'Or trivia boards?",
                "From 1956 to 1994, France Football restricted the Ballon d'Or exclusively to European nationalities; non-European players became eligible in 1995 when George Weah won.",
            ),
            (
                "Which Playmaker daily modes test Ballon d'Or winners?",
                "Ballon d'Or honours power category intersections in This & That and Anyone But, and serve as high-value multi-club connectors in Player Chain and Played With.",
            ),
            (
                "How many verified Ballon d'Or legends also won the Champions League and World Cup?",
                f"Among Playmaker's {len(enriched)} resolved Ballon d'Or legends, {triple_crown_count} also hold verified UEFA Champions League and FIFA World Cup titles.",
            ),
        ]

    og_image_slug = "award-ballon-dor"
    article_node = build_article_node(
        canonical_url=canonical_url,
        headline=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        image=_resolve_entity_og_image_url(og_image_slug, lang),
    )

    def _bdo_honours(item):
        tags = ["Bola de Ouro" if is_pt else ("Balón de Oro" if is_es else "Ballon d'Or")]
        if item["wc"]:
            tags.append("Copa do Mundo" if is_pt else ("Mundial" if is_es else "World Cup"))
        if item["ucl"]:
            tags.append("UCL")
        return " · ".join(tags)

    winners_rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-mono text-xs text-on-surface-variant">#{idx}</td>
                            <td class="py-3 px-4 font-bold text-on-background whitespace-nowrap">{_esc(w["name"])}</td>
                            <td class="py-3 px-4 text-on-surface-variant whitespace-nowrap">{_esc(translate_nationality_pt(w["nationality"]) if is_pt else (translate_nationality_es(w["nationality"]) if is_es else w["nationality"]))}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{_esc(", ".join(w["clubs"]) or "—")}</td>
                            <td class="py-3 pl-4 font-mono text-xs fa-accent-amber whitespace-nowrap">{_esc(_bdo_honours(w))}</td>
                        </tr>"""
        for idx, w in enumerate(enriched, start=1)
    )
    winners_table = _render_data_table(
        [
            "#",
            "Jogador" if is_pt else ("Futbolista" if is_es else "Player"),
            "Nacionalidade" if is_pt else ("Nacionalidad" if is_es else "Nationality"),
            "Clubes em Destaque" if is_pt else ("Clubes Destacados" if is_es else "Notable Clubs"),
            "Títulos Verificados"
            if is_pt
            else ("Honores Verificados" if is_es else "Verified Honours"),
        ],
        winners_rows_html,
    )
    winners_section = _render_table_section(
        hubs_mod,
        "bdo-winners-heading",
        winners_h2,
        winners_pill,
        "fa-accent-amber",
        winners_table,
    )

    nat_rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-mono text-xs text-on-surface-variant">#{idx}</td>
                            <td class="py-3 px-4 font-bold text-on-background whitespace-nowrap">{_esc(translate_nationality_pt(nat) if is_pt else (translate_nationality_es(nat) if is_es else nat))}</td>
                            <td class="py-3 pl-4 font-mono font-bold fa-accent-cyan">{cnt}</td>
                        </tr>"""
        for idx, (nat, cnt) in enumerate(top_nations, start=1)
    )
    nations_table = _render_data_table(
        [
            "#",
            "País" if (is_es or is_pt) else "Nation",
            "Lendas Verificadas"
            if is_pt
            else ("Leyendas Verificadas" if is_es else "Verified Legends"),
        ],
        nat_rows_html,
    )
    nations_section = _render_table_section(
        hubs_mod,
        "bdo-nations-heading",
        nations_h2,
        nations_pill,
        "fa-accent-cyan",
        nations_table,
    )

    explore_entries = [
        (
            "/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
            "Todos os Prêmios e Títulos"
            if is_pt
            else ("Todos los Premios y Honores" if is_es else "All Awards & Honours Hubs"),
            "accent",
        ),
        (
            "/pt/premios/campeoes-champions-league/"
            if is_pt
            else (
                "/es/premios/ganadores-champions-league/"
                if is_es
                else "/awards/champions-league-winners/"
            ),
            f"Campeões da Champions ({ucl_count})"
            if is_pt
            else (
                f"Ganadores de Champions ({ucl_count})"
                if is_es
                else f"Champions League Winners ({ucl_count})"
            ),
            "cyan",
        ),
        (
            "/pt/premios/campeoes-copa-do-mundo/"
            if is_pt
            else ("/es/premios/ganadores-mundial/" if is_es else "/awards/world-cup-winners/"),
            f"Campeões da Copa ({wc_count})"
            if is_pt
            else (
                f"Campeones del Mundial ({wc_count})"
                if is_es
                else f"FIFA World Cup Winners ({wc_count})"
            ),
            "accent",
        ),
        (
            "/pt/clubes/" if is_pt else ("/es/clubes/" if is_es else "/clubs/"),
            f"Todos os {pt_club_count} Clubes"
            if is_pt
            else (
                f"Todos los {len(CLUB_HUB_CONFIGS)} Clubes"
                if is_es
                else f"All {len(CLUB_HUB_CONFIGS)} Club Hubs"
            ),
            "amber",
        ),
        (
            "/pt/selecoes/" if is_pt else ("/es/selecciones/" if is_es else "/nations/"),
            f"{pt_nation_count} Seleções"
            if is_pt
            else ("16 Selecciones" if is_es else "16 National Teams"),
            "cyan",
        ),
        (
            "/pt/trivia/"
            if is_pt
            else (
                "/es/guias/errores-trivia-futbol/" if is_es else "/guides/football-trivia-mistakes/"
            ),
            "Banco de Trivia PT-BR"
            if is_pt
            else ("Errores y Trampas VAR" if is_es else "Trivia Mistakes & VAR Traps"),
            "purple",
        ),
    ]

    bdo_micro_trivia = build_entity_micro_trivia_payload(
        entity_type="award",
        entity_slug="ballon-dor",
        entity_name="Bola de Ouro" if is_pt else ("Balón de Oro" if is_es else "Ballon d'Or"),
        lang=lang,
        candidates=[
            {
                "name": w["name"],
                "hint": (
                    translate_nationality_pt(w["nationality"])
                    if is_pt
                    else (translate_nationality_es(w["nationality"]) if is_es else w["nationality"])
                ),
            }
            for w in enriched
        ],
        cta_href=featured_links[0][0],
        cta_label=featured_links[0][1],
        secondary_cta_href="/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
        secondary_cta_label=(
            "Ver Todos os Prêmios"
            if is_pt
            else ("Ver Todos los Premios" if is_es else "Browse All Honours Hubs")
        ),
    )

    return _render_entity_detail_hub(
        hubs_mod,
        games,
        lang,
        date_modified,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        title=title,
        description=description,
        h1_html=h1_html,
        subtitle=subtitle,
        breadcrumb_items=[
            ("Início" if is_pt else ("Inicio" if is_es else "Home"), home_href),
            (
                "Prêmios" if is_pt else ("Premios" if is_es else "Awards"),
                "/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
            ),
            ("Bola de Ouro" if is_pt else ("Balón de Oro" if is_es else "Ballon d'Or"), None),
        ],
        badge_icon="military_tech",
        badge_text=badge_text,
        badge_class="fa-accent-badge-amber",
        kpis=kpis,
        play_h2=play_h2,
        featured_links=featured_links,
        tactics_title=tactics_title,
        tactics_body=tactics_body,
        data_sections_html=f"{winners_section}\n\n{nations_section}",
        faqs=faqs,
        explore_h2=(
            "EXPLORE MAIS HUBS VERIFICADOS"
            if is_pt
            else ("EXPLORA MÁS HUBS VERIFICADOS" if is_es else "EXPLORE MORE VERIFIED HUBS")
        ),
        explore_entries=explore_entries,
        itemlist_name=(
            "Modos de Trivia da Bola de Ouro"
            if is_pt
            else ("Modos de Trivia del Balón de Oro" if is_es else "Ballon d'Or Trivia Modes")
        ),
        og_image_slug=og_image_slug,
        extra_graph_nodes=(article_node,),
        escape_current_crumb=False,
        micro_trivia_payload=bdo_micro_trivia,
    )


HONOURS_TABLE_PAGE_SIZE = 50
UCL_WINNERS_SHARD_REL = "awards/data/ucl-winners.json"
WORLD_CUP_WINNERS_SHARD_REL = "awards/data/world-cup-winners.json"


def _build_honours_shard_payload(enriched):
    """Builds a compact bilingual JSON shard shared by EN and ES honours hubs."""
    items = []
    for w in enriched:
        flags = ""
        if w["ucl"]:
            flags += "u"
        if w["wc"]:
            flags += "w"
        if w["bdo"]:
            flags += "b"
        nat_en = w["nationality"]
        items.append(
            {
                "n": w["name"],
                "nat": nat_en,
                "natEs": translate_nationality_es(nat_en),
                "natPt": translate_nationality_pt(nat_en),
                "c": w["clubs"],
                "h": flags,
            }
        )
    return {
        "v": 1,
        "count": len(items),
        "items": items,
    }


def _write_honours_shard(root_dir, rel_path, enriched):
    """Writes a compact canonical honours JSON shard under root_dir/rel_path."""
    out_path = os.path.join(root_dir, rel_path)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    payload = _build_honours_shard_payload(enriched)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
    return out_path


def _enrich_honour_entries(datasets, honour_key):
    """Enriches honours_registry entries with verified historical_careers clubs and cross-honours."""
    honour = datasets.get(honour_key, {})
    entries = honour.get("entries", [])
    hc = datasets.get("historical_careers", {})
    honours_by_pid = datasets.get("honours_by_pid", {})
    honours_by_name = datasets.get("honours_by_name", {})

    enriched = []
    nat_counts = defaultdict(int)
    for e in entries:
        cname = (e.get("canonical_name") or "").strip()
        nat = (e.get("nationality") or "").strip() or "Unknown"
        if not cname:
            continue
        nat_counts[nat] += 1
        info = hc.get(cname, {})
        pid = str(e.get("player_id") or info.get("player_id") or "")
        hset = honours_by_pid.get(pid, set()) | honours_by_name.get(cname.lower(), set())
        enriched.append(
            {
                "name": cname,
                "nationality": nat,
                "birth_year": e.get("birth_year") or "—",
                "position": info.get("position") or "",
                "clubs": info.get("clubs", [])[:3],
                "bdo": "ballon_dor" in hset,
                "ucl": "ucl_winner" in hset,
                "wc": "world_cup_winner" in hset,
            }
        )
    enriched.sort(
        key=lambda x: (
            -(int(x["bdo"]) * 4 + int(x["wc"]) * 2 + int(x["ucl"])),
            -len(x["clubs"]),
            x["name"],
        )
    )
    return enriched, nat_counts


def _render_filterable_honours_table(
    hubs_mod,
    *,
    table_id,
    heading_id,
    heading_text,
    pill_text,
    pill_class,
    enriched,
    top_nations,
    is_es,
    is_pt=False,
    shard_url=None,
    page_size=HONOURS_TABLE_PAGE_SIZE,
):
    """Renders a progressive honours table with static top-N SSR rows and JSON shard pagination."""
    all_lbl = "Todos" if (is_es or is_pt) else "All"
    total_count = len(enriched)
    initial_rows = enriched[:page_size] if shard_url else enriched
    initial_count = len(initial_rows)
    remaining_count = max(0, total_count - initial_count)

    filter_buttons = [
        f'<button type="button" data-filter-nation="ALL" aria-pressed="true" class="min-h-[44px] px-3 py-1.5 rounded-xl border border-accent bg-accent text-black font-mono text-xs uppercase tracking-wider font-bold transition-colors cursor-pointer">{all_lbl} ({total_count})</button>'
    ]
    for nat, cnt in top_nations[:8]:
        nat_lbl = (
            translate_nationality_pt(nat)
            if is_pt
            else (translate_nationality_es(nat) if is_es else nat)
        )
        filter_buttons.append(
            f'<button type="button" data-filter-nation="{_esc(nat)}" aria-pressed="false" class="min-h-[44px] px-3 py-1.5 rounded-xl border border-white/10 bg-surface-container text-on-surface-variant hover:text-on-background hover:border-white/25 font-mono text-xs uppercase tracking-wider transition-colors cursor-pointer">{_esc(nat_lbl)} ({cnt})</button>'
        )
    filters_html = "\n".join(f"                {b}" for b in filter_buttons)

    def _honour_tags(item):
        tags = []
        if item["ucl"]:
            tags.append("UCL")
        if item["wc"]:
            tags.append("Copa do Mundo" if is_pt else ("Mundial" if is_es else "World Cup"))
        if item["bdo"]:
            tags.append("Bola de Ouro" if is_pt else ("Balón de Oro" if is_es else "Ballon d'Or"))
        return " · ".join(tags) if tags else "—"

    rows_html = "\n".join(
        f'<tr data-nation="{_esc(w["nationality"])}">'
        f"<td>#{idx}</td>"
        f"<td>{_esc(w['name'])}</td>"
        f"<td>{_esc(translate_nationality_pt(w['nationality']) if is_pt else (translate_nationality_es(w['nationality']) if is_es else w['nationality']))}</td>"
        f"<td>{_esc(', '.join(w['clubs']) or '—')}</td>"
        f'<td class="fa-accent-amber">{_esc(_honour_tags(w))}</td>'
        f"</tr>"
        for idx, w in enumerate(initial_rows, start=1)
    )
    shard_lang = "pt" if is_pt else ("es" if is_es else "en")
    shard_attrs = (
        f' data-honours-src="{_esc(shard_url)}" data-honours-page-size="{page_size}" data-honours-lang="{shard_lang}"'
        if shard_url
        else ""
    )
    honours_caption = f"{heading_text} — {pill_text}" if pill_text else heading_text
    table_html = f"""                <table class="w-full text-left border-collapse fa-honours-table">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{_esc(honours_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">#</th>
                            <th scope="col" class="py-3 px-4">{"Jogador" if is_pt else ("Futbolista" if is_es else "Player")}</th>
                            <th scope="col" class="py-3 px-4">{"Nacionalidade" if is_pt else ("Nacionalidad" if is_es else "Nationality")}</th>
                            <th scope="col" class="py-3 px-4">{"Clubes em Destaque" if is_pt else ("Clubes Destacados" if is_es else "Notable Clubs")}</th>
                            <th scope="col" class="py-3 pl-4">{"Títulos Verificados" if is_pt else ("Honores Verificados" if is_es else "Verified Honours")}</th>
                        </tr>
                    </thead>
                    <tbody data-honours-tbody="{table_id}"{shard_attrs} class="divide-y divide-white/5 text-sm">
{rows_html}
                    </tbody>
                </table>"""

    showing_lbl = "Mostrando" if (is_es or is_pt) else "Showing"
    next_batch = min(page_size, remaining_count)
    load_more_label = (
        f"Mostrar mais {next_batch}"
        if is_pt
        else (f"Mostrar {next_batch} más" if is_es else f"Show {next_batch} more")
    )
    load_more_hidden = " hidden" if remaining_count <= 0 else ""
    load_more_html = (
        f"""            <div class="flex justify-center pt-1{load_more_hidden}" data-honours-load-more-wrap="{table_id}">
                <button type="button" data-honours-load-more="{table_id}" class="min-h-[44px] px-5 py-2.5 rounded-xl border border-accent/40 bg-accent/10 hover:bg-accent/20 text-on-background font-mono text-xs uppercase tracking-wider font-bold transition-colors cursor-pointer">{_esc(load_more_label)}</button>
            </div>"""
        if shard_url
        else ""
    )
    load_more_block = f"\n{load_more_html}" if load_more_html else ""
    filter_aria = (
        "Filtrar por nacionalidade"
        if is_pt
        else ("Filtrar por nacionalidad" if is_es else "Filter by nationality")
    )
    return f"""        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-5 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="{heading_id}" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{_esc(heading_text)}</h2>
                <span class="font-mono text-xs {pill_class} uppercase tracking-wider">{_esc(pill_text)}</span>
            </div>
            <div class="space-y-2.5">
                <div data-honours-filters="{table_id}" class="flex flex-wrap gap-2" role="group" aria-label="{filter_aria}">
{filters_html}
                </div>
                <div class="font-mono text-xs text-on-surface-variant" role="status" aria-live="polite">{showing_lbl}: <strong data-honours-count="{table_id}" class="text-on-background">{initial_count}</strong> / <span data-honours-total="{table_id}">{total_count}</span></div>
            </div>
            <div class="fa-honours-table-wrap">
{hubs_mod.render_scrollable_table_wrapper(table_html, heading_id)}
            </div>
            {hubs_mod.render_table_source_note("transfermarkt", shard_lang)}{load_more_block}
        </section>"""


def render_ucl_winners_hub(hubs_mod, datasets, games, lang, date_modified=None):
    """Renders trilingual UEFA Champions League Winners hubs (EN, ES, PT-BR)."""
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    is_pt = lang == "pt"
    en_path = "/awards/champions-league-winners/"
    es_path = "/es/premios/ganadores-champions-league/"
    pt_path = "/pt/premios/campeoes-champions-league/"
    canonical_url = f"{SITE_URL}{pt_path if is_pt else (es_path if is_es else en_path)}"
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")

    enriched, nat_counts = _enrich_honour_entries(datasets, "ucl_winner_honour")
    top_nations = sorted(nat_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:12]
    bdo_overlap = sum(1 for x in enriched if x["bdo"])
    wc_overlap = sum(1 for x in enriched if x["wc"])
    pt_club_count = sum(1 for c in CLUB_HUB_CONFIGS if c["slug"] in PT_ENTITY_COPY)
    pt_nation_count = sum(1 for n in NATION_HUB_CONFIGS if n["slug"] in PT_ENTITY_COPY)

    if is_pt:
        title = f"Campeões da Champions League: {len(enriched)} Lendas | Playmaker"
        description = (
            f"Explore {len(enriched)} campeões da UEFA Champions League verificados no Wikidata e "
            "Transfermarkt: filtro por país, clubes, quiz instantâneo e modos diários grátis."
        )
        h1_html = 'CAMPEÕES DA <span class="text-primary-container neon-text-glow">CHAMPIONS LEAGUE</span>'
        subtitle = (
            f"Registro verificado de {len(enriched)} campeões da UEFA Champions League no "
            "Wikidata e Transfermarkt, com desafio instantâneo, filtro por país e cruzamentos com Copa e Bola de Ouro."
        )
        badge_text = f"REGISTRO DE TÍTULOS · {len(enriched)} CAMPEÕES DA CHAMPIONS"
        kpis = [
            ("CAMPEÕES VERIFICADOS", str(len(enriched))),
            ("PAÍSES REPRESENTADOS", str(len(nat_counts))),
            ("TAMBÉM CAMPEÃO MUNDIAL", str(wc_overlap)),
            ("TAMBÉM BOLA DE OURO", str(bdo_overlap)),
        ]
        play_h2 = "MODOS DIÁRIOS COM CAMPEÕES DA CHAMPIONS LEAGUE"
        winners_h2 = f"OS {len(enriched)} CAMPEÕES VERIFICADOS DA UEFA CHAMPIONS LEAGUE"
        winners_pill = "WIKIDATA CC0 + TRANSFERMARKT · FILTRÁVEL"
        nations_h2 = "PAÍSES COM MAIS CAMPEÕES DA CHAMPIONS NO REGISTRO"
        nations_pill = "NACIONALIDADE FIFA PRINCIPAL"
        tactics_title = "COMO USAR TÍTULOS DA CHAMPIONS LEAGUE NA TRIVIA DE FUTEBOL"
        tactics_body = (
            f"O registro do Playmaker verifica {len(enriched)} campeões da UEFA Champions League, "
            f"incluindo {wc_overlap} jogadores que também conquistaram a Copa do Mundo e {bdo_overlap} "
            "vencedores da Bola de Ouro. Em Isto & Aquilo e Qualquer Um Menos, memorizar pontes "
            "multiclube como Clarence Seedorf, Toni Kroos, Cristiano Ronaldo, Luka Modrić e "
            "Xabi Alonso destrava as interseções mais difíceis."
        )
        featured_links = [
            ("/pt/ligas/champions-league/", "Hub da Champions League", "#0ea5e9"),
            (f"{game_prefix}this_and_that.html", "Isto & Aquilo Diário", "#10b981"),
            (f"{game_prefix}anyone_but.html", "Qualquer Um Menos Diário", "#a855f7"),
            (f"{game_prefix}player_chain.html", "Corrente de Jogadores Diário", "#f59e0b"),
            ("/pt/clubes/real-madrid/", "Hub do Real Madrid", "#fb7185"),
            ("/pt/clubes/ac-milan/", "Hub do AC Milan", "#06b6d4"),
        ]
        faqs = [
            (
                "Quantos campeões da Champions League estão verificados no Playmaker?",
                f"O registro verificado de títulos do Playmaker reúne {len(enriched)} campeões da UEFA Champions League cruzados com Wikidata e Transfermarkt.",
            ),
            (
                "Quantos campeões da Champions no registro também venceram a Copa do Mundo?",
                f"Entre os {len(enriched)} campeões europeus verificados, {wc_overlap} também possuem título verificado da Copa do Mundo da FIFA no registro.",
            ),
            (
                "Em quais modos do Playmaker aparece o critério Campeão da Champions?",
                "O critério verificado de Champions League potencializa tabuleiros de Isto & Aquilo, Qualquer Um Menos, Corrente de Jogadores e os pacotes temáticos da Liga dos Campeões.",
            ),
            (
                "Como filtrar os campeões da Champions por nacionalidade nesta página?",
                "Use os botões de país acima da tabela para filtrar instantaneamente por nacionalidade FIFA principal sem recarregar a página.",
            ),
        ]
    elif is_es:
        title = "Ganadores Champions League: 521 Campeones | Playmaker"
        description = (
            f"Explora {len(enriched)} ganadores de la UEFA Champions League verificados en Wikidata y "
            "Transfermarkt: filtro por país, clubes, trivia instantánea y modos diarios gratis."
        )
        h1_html = 'GANADORES DE LA <span class="text-primary-container neon-text-glow">CHAMPIONS LEAGUE</span>'
        subtitle = (
            f"Registro verificado de {len(enriched)} campeones de la UEFA Champions League en "
            "Wikidata y Transfermarkt, con reto instantáneo, filtro por país y cruces con Mundial y Balón de Oro."
        )
        badge_text = f"REGISTRO DE HONORES · {len(enriched)} CAMPEONES DE CHAMPIONS"
        kpis = [
            ("CAMPEONES VERIFICADOS", str(len(enriched))),
            ("PAÍSES REPRESENTADOS", str(len(nat_counts))),
            ("TAMBIÉN CAMPEÓN MUNDIAL", str(wc_overlap)),
            ("TAMBIÉN BALÓN DE ORO", str(bdo_overlap)),
        ]
        play_h2 = "MODOS DIARIOS CON CAMPEONES DE CHAMPIONS LEAGUE"
        winners_h2 = f"LOS {len(enriched)} GANADORES VERIFICADOS DE LA UEFA CHAMPIONS LEAGUE"
        winners_pill = "WIKIDATA CC0 + TRANSFERMARKT · FILTRABLE"
        nations_h2 = "PAÍSES CON MÁS CAMPEONES DE CHAMPIONS EN EL REGISTRO"
        nations_pill = "NACIONALIDAD FIFA PRINCIPAL"
        tactics_title = "CLAVES TÁCTICAS PARA TABLEROS DE CHAMPIONS LEAGUE"
        tactics_body = (
            f"El registro de Playmaker verifica {len(enriched)} campeones de la UEFA Champions League, "
            f"incluyendo {wc_overlap} futbolistas que también ganaron la Copa del Mundo y {bdo_overlap} "
            "ganadores del Balón de Oro. En Esto y Aquello y Cualquiera Menos, memorizar puentes "
            "multiclub como Clarence Seedorf, Toni Kroos, Cristiano Ronaldo, Luka Modrić, Dani Carvajal "
            "y Xabi Alonso desbloquea las intersecciones más difíciles."
        )
        featured_links = [
            ("/es/ligas/champions-league/", "Hub de Champions League", "#0ea5e9"),
            (f"{game_prefix}this_and_that.html", "Esto y Aquello Diario", "#10b981"),
            (f"{game_prefix}anyone_but.html", "Cualquiera Menos Diario", "#a855f7"),
            (f"{game_prefix}player_chain.html", "Cadena de Jugadores Diario", "#f59e0b"),
            ("/es/clubes/real-madrid/", "Hub del Real Madrid", "#fb7185"),
            ("/es/clubes/ac-milan/", "Hub del AC Milan", "#06b6d4"),
        ]
        faqs = [
            (
                "¿Cuántos ganadores de la Champions League están verificados en Playmaker?",
                f"El registro verificado de honores de Playmaker reúne {len(enriched)} campeones de la UEFA Champions League contrastados con Wikidata y Transfermarkt.",
            ),
            (
                "¿Cuántos campeones de Champions del registro también ganaron el Mundial?",
                f"De los {len(enriched)} campeones de Champions verificados, {wc_overlap} también figuran como campeones de la Copa del Mundo en el registro.",
            ),
            (
                "¿En qué juegos de Playmaker se utiliza el criterio Ganador de Champions?",
                "El criterio verificado de Champions League potencia tableros de Esto y Aquello, Cualquiera Menos, Cadena de Jugadores y los packs de Champions League.",
            ),
            (
                "¿Cómo se filtran los ganadores de Champions por nacionalidad en esta página?",
                "Puedes usar los botones de país encima de la tabla para filtrar instantáneamente por nacionalidad FIFA principal sin recargar la página.",
            ),
        ]
    else:
        title = "Champions League Winners: 521 Legends | Playmaker"
        description = (
            f"Browse {len(enriched)} verified UEFA Champions League winners: "
            "instant naming quiz, nation filters, career clubs & daily football trivia."
        )
        h1_html = 'CHAMPIONS LEAGUE <span class="text-primary-container neon-text-glow">WINNERS HUB</span>'
        subtitle = (
            f"Verified registry of {len(enriched)} UEFA Champions League winners grounded in "
            "Wikidata and Transfermarkt, featuring an instant naming quiz and filterable winner ledger."
        )
        badge_text = f"VERIFIED HONOURS REGISTRY · {len(enriched)} UCL WINNERS"
        kpis = [
            ("VERIFIED UCL WINNERS", str(len(enriched))),
            ("NATIONS REPRESENTED", str(len(nat_counts))),
            ("ALSO WORLD CUP WINNER", str(wc_overlap)),
            ("ALSO BALLON D'OR", str(bdo_overlap)),
        ]
        play_h2 = "PLAY DAILY MODES FEATURING CHAMPIONS LEAGUE WINNERS"
        winners_h2 = f"ALL {len(enriched)} VERIFIED UEFA CHAMPIONS LEAGUE WINNERS"
        winners_pill = "WIKIDATA CC0 + TRANSFERMARKT · FILTERABLE"
        nations_h2 = "TOP NATIONS BY VERIFIED CHAMPIONS LEAGUE WINNERS"
        nations_pill = "PRIMARY FIFA NATIONALITY"
        tactics_title = "HOW TO USE CHAMPIONS LEAGUE HONOURS IN FOOTBALL TRIVIA"
        tactics_body = (
            f"Playmaker's verified honours registry tracks {len(enriched)} UEFA Champions League "
            f"winners, including {wc_overlap} players who also lifted the FIFA World Cup and "
            f"{bdo_overlap} Ballon d'Or legends. In This & That and Anyone But, multi-club European "
            "champions such as Clarence Seedorf, Toni Kroos, Cristiano Ronaldo, Luka Modrić, and "
            "Xabi Alonso unlock high-value club-plus-honour intersections."
        )
        featured_links = [
            ("/leagues/champions-league/", "Champions League Hub", "#0ea5e9"),
            (f"{game_prefix}this_and_that.html", "Daily This & That", "#10b981"),
            (f"{game_prefix}anyone_but.html", "Daily Anyone But", "#a855f7"),
            (f"{game_prefix}player_chain.html", "Daily Player Chain", "#f59e0b"),
            ("/clubs/real-madrid/", "Real Madrid Club Hub", "#fb7185"),
            ("/clubs/ac-milan/", "AC Milan Club Hub", "#06b6d4"),
        ]
        faqs = [
            (
                "How many UEFA Champions League winners are verified in Playmaker's registry?",
                f"Playmaker's verified honours registry tracks {len(enriched)} UEFA Champions League winners cross-referenced with Wikidata and Transfermarkt career records.",
            ),
            (
                "How many verified Champions League winners also won the FIFA World Cup?",
                f"Among the {len(enriched)} resolved UEFA Champions League winners in Playmaker's registry, {wc_overlap} also hold verified FIFA World Cup titles.",
            ),
            (
                "Which Playmaker daily modes test Champions League winners?",
                "Verified Champions League honours power category intersections in This & That and Anyone But, plus Champions League league-mode packs and Player Chain.",
            ),
            (
                "Can I filter the Champions League winners table by nationality?",
                "Yes—use the nationality chips above the verified winners table to filter by primary FIFA nationality while keeping the full list crawlable.",
            ),
        ]

    og_image_slug = "award-champions-league-winners"
    article_node = build_article_node(
        canonical_url=canonical_url,
        headline=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        image=_resolve_entity_og_image_url(og_image_slug, lang),
    )
    winners_section = _render_filterable_honours_table(
        hubs_mod,
        table_id="ucl-winners",
        heading_id="ucl-winners-heading",
        heading_text=winners_h2,
        pill_text=winners_pill,
        pill_class="fa-accent-cyan",
        enriched=enriched,
        top_nations=top_nations,
        is_es=is_es,
        is_pt=is_pt,
        shard_url=f"/{UCL_WINNERS_SHARD_REL}",
    )
    nat_rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-mono text-xs text-on-surface-variant">#{idx}</td>
                            <td class="py-3 px-4 font-bold text-on-background whitespace-nowrap">{_esc(translate_nationality_pt(nat) if is_pt else (translate_nationality_es(nat) if is_es else nat))}</td>
                            <td class="py-3 pl-4 font-mono font-bold fa-accent-cyan">{cnt}</td>
                        </tr>"""
        for idx, (nat, cnt) in enumerate(top_nations, start=1)
    )
    nations_table = _render_data_table(
        [
            "#",
            "País" if (is_es or is_pt) else "Nation",
            "Campeões Verificados"
            if is_pt
            else ("Campeones Verificados" if is_es else "Verified Winners"),
        ],
        nat_rows_html,
    )
    nations_section = _render_table_section(
        hubs_mod,
        "ucl-nations-heading",
        nations_h2,
        nations_pill,
        "fa-accent-cyan",
        nations_table,
    )

    wc_total = len(datasets.get("world_cup_winner_honour", {}).get("entries", []))
    explore_entries = [
        (
            "/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
            "Todos os Prêmios e Títulos"
            if is_pt
            else ("Todos los Premios y Honores" if is_es else "All Awards & Honours Hubs"),
            "accent",
        ),
        (
            "/pt/premios/bola-de-ouro/"
            if is_pt
            else ("/es/premios/balon-de-oro/" if is_es else "/awards/ballon-dor/"),
            "Bola de Ouro (1956–2025)"
            if is_pt
            else ("Balón de Oro (1956–2025)" if is_es else "Ballon d'Or Winners Hub"),
            "amber",
        ),
        (
            "/pt/premios/campeoes-copa-do-mundo/"
            if is_pt
            else ("/es/premios/ganadores-mundial/" if is_es else "/awards/world-cup-winners/"),
            f"Campeões da Copa ({wc_total})"
            if is_pt
            else (
                f"Campeones del Mundial ({wc_total})"
                if is_es
                else f"FIFA World Cup Winners ({wc_total})"
            ),
            "accent",
        ),
        (
            "/pt/ligas/champions-league/"
            if is_pt
            else ("/es/ligas/champions-league/" if is_es else "/leagues/champions-league/"),
            "Pacotes da Champions League"
            if is_pt
            else ("Packs de Champions League" if is_es else "Champions League Packs"),
            "cyan",
        ),
        (
            "/pt/clubes/" if is_pt else ("/es/clubes/" if is_es else "/clubs/"),
            f"Todos os {pt_club_count} Clubes"
            if is_pt
            else (
                f"Todos los {len(CLUB_HUB_CONFIGS)} Clubes"
                if is_es
                else f"All {len(CLUB_HUB_CONFIGS)} Club Hubs"
            ),
            "amber",
        ),
        (
            "/pt/selecoes/" if is_pt else ("/es/selecciones/" if is_es else "/nations/"),
            f"{pt_nation_count} Seleções"
            if is_pt
            else ("16 Selecciones" if is_es else "16 National Teams"),
            "cyan",
        ),
    ]

    ucl_micro_trivia = build_entity_micro_trivia_payload(
        entity_type="award",
        entity_slug="champions-league-winners",
        entity_name="Champions League" if (is_es or is_pt) else "UEFA Champions League",
        lang=lang,
        candidates=[
            {
                "name": w["name"],
                "hint": (
                    translate_nationality_pt(w["nationality"])
                    if is_pt
                    else (translate_nationality_es(w["nationality"]) if is_es else w["nationality"])
                ),
            }
            for w in enriched
        ],
        cta_href=featured_links[0][0],
        cta_label=featured_links[0][1],
        secondary_cta_href="/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
        secondary_cta_label=(
            "Ver Todos os Prêmios"
            if is_pt
            else ("Ver Todos los Premios" if is_es else "Browse All Honours Hubs")
        ),
        max_hinted=80,
    )

    return _render_entity_detail_hub(
        hubs_mod,
        games,
        lang,
        date_modified,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        title=title,
        description=description,
        h1_html=h1_html,
        subtitle=subtitle,
        breadcrumb_items=[
            ("Início" if is_pt else ("Inicio" if is_es else "Home"), home_href),
            (
                "Prêmios" if is_pt else ("Premios" if is_es else "Awards"),
                "/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
            ),
            (
                "Campeões da Champions League"
                if is_pt
                else ("Ganadores de la Champions League" if is_es else "Champions League Winners"),
                None,
            ),
        ],
        badge_icon="emoji_events",
        badge_text=badge_text,
        badge_class="fa-accent-badge-cyan",
        kpis=kpis,
        play_h2=play_h2,
        featured_links=featured_links,
        tactics_title=tactics_title,
        tactics_body=tactics_body,
        data_sections_html=f"{winners_section}\n\n{nations_section}",
        faqs=faqs,
        explore_h2=(
            "EXPLORE MAIS HUBS VERIFICADOS"
            if is_pt
            else ("EXPLORA MÁS HUBS VERIFICADOS" if is_es else "EXPLORE MORE VERIFIED HUBS")
        ),
        explore_entries=explore_entries,
        itemlist_name=(
            "Modos de Trivia da Champions League"
            if is_pt
            else (
                "Modos de Trivia de Champions League" if is_es else "Champions League Trivia Modes"
            )
        ),
        og_image_slug=og_image_slug,
        extra_graph_nodes=(article_node,),
        micro_trivia_payload=ucl_micro_trivia,
    )


FIFA_WORLD_CUP_PALMARES = (
    ("Brazil", 5, "1958, 1962, 1970, 1994, 2002"),
    ("Germany", 4, "1954, 1974, 1990, 2014"),
    ("Italy", 4, "1934, 1938, 1982, 2006"),
    ("Argentina", 3, "1978, 1986, 2022"),
    ("France", 2, "1998, 2018"),
    ("Uruguay", 2, "1930, 1950"),
    ("England", 1, "1966"),
    ("Spain", 1, "2010"),
)


def render_world_cup_winners_hub(hubs_mod, datasets, games, lang, date_modified=None):
    """Renders trilingual FIFA World Cup Winners hubs (EN, ES, PT-BR)."""
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    is_pt = lang == "pt"
    en_path = "/awards/world-cup-winners/"
    es_path = "/es/premios/ganadores-mundial/"
    pt_path = "/pt/premios/campeoes-copa-do-mundo/"
    canonical_url = f"{SITE_URL}{pt_path if is_pt else (es_path if is_es else en_path)}"
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")

    enriched, nat_counts = _enrich_honour_entries(datasets, "world_cup_winner_honour")
    top_nations = [
        (nat, cnt)
        for nat, cnt in sorted(nat_counts.items(), key=lambda kv: (-kv[1], kv[0]))
        if cnt > 0
    ][:10]
    ucl_overlap = sum(1 for x in enriched if x["ucl"])
    bdo_overlap = sum(1 for x in enriched if x["bdo"])
    pt_club_count = sum(1 for c in CLUB_HUB_CONFIGS if c["slug"] in PT_ENTITY_COPY)
    pt_nation_count = sum(1 for n in NATION_HUB_CONFIGS if n["slug"] in PT_ENTITY_COPY)

    if is_pt:
        title = "Campeões da Copa do Mundo FIFA: Lendas e Trivia | Playmaker"
        description = (
            f"Palmarés oficial da Copa do Mundo FIFA (1930–2022) com as {len(FIFA_WORLD_CUP_PALMARES)} "
            f"seleções campeãs e {len(enriched)} jogadores verificados: filtro por seleção e trivia."
        )
        h1_html = (
            'CAMPEÕES DA <span class="text-primary-container neon-text-glow">COPA DO MUNDO</span>'
        )
        subtitle = (
            f"Registro verificado de {len(enriched)} campeões mundiais no Wikidata e "
            "Transfermarkt, com desafio instantâneo, filtro por seleção e cruzamentos com Champions e Bola de Ouro."
        )
        badge_text = f"REGISTRO DE TÍTULOS · {len(enriched)} CAMPEÕES MUNDIAIS"
        kpis = [
            ("CAMPEÕES VERIFICADOS", str(len(enriched))),
            ("SELEÇÕES CAMPEÃS", str(len(FIFA_WORLD_CUP_PALMARES))),
            ("TAMBÉM CHAMPIONS LEAGUE", str(ucl_overlap)),
            ("TAMBÉM BOLA DE OURO", str(bdo_overlap)),
        ]
        play_h2 = "MODOS DA COPA E DIÁRIOS COM CAMPEÕES MUNDIAIS"
        winners_h2 = f"OS {len(enriched)} CAMPEÕES MUNDIAIS VERIFICADOS (FIFA)"
        winners_pill = "WIKIDATA CC0 + TRANSFERMARKT · FILTRÁVEL"
        nations_h2 = "PALMARÉS OFICIAL DA COPA DO MUNDO FIFA POR SELEÇÃO"
        nations_pill = f"1930–2022 · {len(FIFA_WORLD_CUP_PALMARES)} SELEÇÕES CAMPEÃS"
        tactics_title = "COMO USAR CAMPEÕES DA COPA DO MUNDO NA TRIVIA DE FUTEBOL"
        tactics_body = (
            f"O registro do Playmaker reúne {len(enriched)} campeões da Copa do Mundo da FIFA, "
            f"dos quais {ucl_overlap} também venceram a UEFA Champions League e {bdo_overlap} "
            "conquistaram a Bola de Ouro. Memorizar campeões de Brasil, Alemanha, Itália, Argentina, "
            "França, Espanha, Inglaterra e Uruguai resolve as combinações mais exigentes em Isto & Aquilo."
        )
        featured_links = [
            ("/pt/ligas/copa-do-mundo/", "Hub da Copa do Mundo", "#10b981"),
            (f"{game_prefix}this_and_that.html", "Isto & Aquilo Diário", "#0ea5e9"),
            (f"{game_prefix}anyone_but.html", "Qualquer Um Menos Diário", "#a855f7"),
            (f"{game_prefix}passport_fc.html", "Passaporte FC Diário", "#f59e0b"),
            ("/pt/selecoes/brasil/", "Seleção Brasileira", "#fb7185"),
            ("/pt/selecoes/argentina/", "Seleção da Argentina", "#06b6d4"),
        ]
        faqs = [
            (
                "Quantos campeões da Copa do Mundo estão verificados no Playmaker?",
                f"O registro verificado de títulos do Playmaker reúne {len(enriched)} campeões da Copa do Mundo da FIFA cruzados com Wikidata e Transfermarkt.",
            ),
            (
                "Quantos campeões mundiais no registro também venceram a Champions League?",
                f"Entre os {len(enriched)} campeões mundiais verificados, {ucl_overlap} também possuem título verificado da UEFA Champions League.",
            ),
            (
                "Quais modos do Playmaker usam o critério Campeão da Copa do Mundo?",
                "O critério verificado de Campeão Mundial aparece em Isto & Aquilo, Qualquer Um Menos e nos pacotes temáticos da Copa do Mundo.",
            ),
            (
                "Posso filtrar os campeões da Copa do Mundo por seleção nesta página?",
                "Sim — use os botões de seleção acima da tabela para filtrar instantaneamente por país sem recarregar a página.",
            ),
        ]
    elif is_es:
        title = "Palmarés y Campeones del Mundial FIFA | Playmaker"
        description = (
            f"Palmarés oficial del Mundial FIFA (1930–2022) con las {len(FIFA_WORLD_CUP_PALMARES)} "
            f"selecciones campeonas y {len(enriched)} jugadores verificados: filtro por país y trivia."
        )
        h1_html = (
            'CAMPEONES DEL <span class="text-primary-container neon-text-glow">MUNDIAL FIFA</span>'
        )
        subtitle = (
            f"Registro verificado de {len(enriched)} campeones del mundo en Wikidata y "
            "Transfermarkt, con reto instantáneo, filtro por selección y cruces con Champions y Balón de Oro."
        )
        badge_text = f"REGISTRO DE HONORES · {len(enriched)} CAMPEONES DEL MUNDO"
        kpis = [
            ("CAMPEONES VERIFICADOS", str(len(enriched))),
            ("SELECCIONES CAMPEONAS", str(len(FIFA_WORLD_CUP_PALMARES))),
            ("TAMBIÉN CHAMPIONS LEAGUE", str(ucl_overlap)),
            ("TAMBIÉN BALÓN DE ORO", str(bdo_overlap)),
        ]
        play_h2 = "MODOS DEL MUNDIAL Y DIARIOS CON CAMPEONES DEL MUNDO"
        winners_h2 = f"LOS {len(enriched)} CAMPEONES DEL MUNDO VERIFICADOS (FIFA)"
        winners_pill = "WIKIDATA CC0 + TRANSFERMARKT · FILTRABLE"
        nations_h2 = "PALMARÉS OFICIAL DEL MUNDIAL FIFA POR SELECCIÓN"
        nations_pill = f"1930–2022 · {len(FIFA_WORLD_CUP_PALMARES)} SELECCIONES CAMPEONAS"
        tactics_title = "CLAVES TÁCTICAS PARA TABLEROS DE CAMPEONES DEL MUNDO"
        tactics_body = (
            f"El registro de Playmaker reúne {len(enriched)} campeones de la Copa Mundial de la FIFA, "
            f"de los cuales {ucl_overlap} también ganaron la UEFA Champions League y {bdo_overlap} "
            "obtuvieron el Balón de Oro. Recordar campeones de Brasil, Alemania, Italia, Argentina, "
            "Francia, España, Inglaterra y Uruguay resuelve las casillas más exigentes en Esto y Aquello."
        )
        featured_links = [
            ("/es/ligas/mundial/", "Hub del Mundial 2026", "#10b981"),
            (f"{game_prefix}this_and_that.html", "Esto y Aquello Diario", "#0ea5e9"),
            (f"{game_prefix}anyone_but.html", "Cualquiera Menos Diario", "#a855f7"),
            (f"{game_prefix}passport_fc.html", "Pasaporte FC Diario", "#f59e0b"),
            ("/es/selecciones/brasil/", "Selección de Brasil", "#fb7185"),
            ("/es/selecciones/argentina/", "Selección de Argentina", "#06b6d4"),
        ]
        faqs = [
            (
                "¿Cuántos campeones del mundo están verificados en Playmaker?",
                f"El registro verificado de honores de Playmaker reúne {len(enriched)} campeones de la Copa Mundial de la FIFA contrastados con Wikidata y Transfermarkt.",
            ),
            (
                "¿Cuántos campeones del mundo del registro también ganaron la Champions League?",
                f"Entre los {len(enriched)} campeones mundiales verificados, {ucl_overlap} también cuentan con título verificado de UEFA Champions League.",
            ),
            (
                "¿Qué modos de Playmaker utilizan el criterio Campeón del Mundial?",
                "El criterio verificado de Campeón del Mundo aparece en Esto y Aquello, Cualquiera Menos y en los packs temáticos del Mundial.",
            ),
            (
                "¿Puedo filtrar los campeones del mundo por selección en esta página?",
                "Sí, los botones de selección sobre la tabla permiten filtrar al instante por país manteniendo la lista completa accesible.",
            ),
        ]
    else:
        title = f"FIFA World Cup Winners: {len(enriched)} Legends & Trivia | Playmaker"
        description = (
            f"Browse {len(enriched)} Wikidata & Transfermarkt verified FIFA World Cup winners: "
            "instant naming quiz, nation filters, career clubs, and free World Cup trivia."
        )
        h1_html = (
            'FIFA WORLD CUP <span class="text-primary-container neon-text-glow">WINNERS HUB</span>'
        )
        subtitle = (
            f"Verified registry of {len(enriched)} FIFA World Cup champions grounded in "
            "Wikidata and Transfermarkt, with an instant player-naming quiz and filterable table."
        )
        badge_text = f"VERIFIED HONOURS REGISTRY · {len(enriched)} WORLD CUP WINNERS"
        kpis = [
            ("VERIFIED WC WINNERS", str(len(enriched))),
            ("CHAMPION NATIONS", str(len(FIFA_WORLD_CUP_PALMARES))),
            ("ALSO CHAMPIONS LEAGUE", str(ucl_overlap)),
            ("ALSO BALLON D'OR", str(bdo_overlap)),
        ]
        play_h2 = "PLAY WORLD CUP & DAILY MODES FEATURING WORLD CHAMPIONS"
        winners_h2 = f"ALL {len(enriched)} VERIFIED FIFA WORLD CUP WINNERS"
        winners_pill = "WIKIDATA CC0 + TRANSFERMARKT · FILTERABLE"
        nations_h2 = "OFFICIAL FIFA WORLD CUP PALMARÉS BY NATION"
        nations_pill = f"1930–2022 · {len(FIFA_WORLD_CUP_PALMARES)} CHAMPION NATIONS"
        tactics_title = "HOW TO USE WORLD CUP HONOURS IN FOOTBALL TRIVIA"
        tactics_body = (
            f"Playmaker's honours registry verifies {len(enriched)} FIFA World Cup winners, "
            f"including {ucl_overlap} who also won the UEFA Champions League and {bdo_overlap} "
            "Ballon d'Or winners. Remembering champions across Brazil, Germany, Italy, Argentina, "
            "France, Spain, England, and Uruguay unlocks tricky intersections in This & That and Anyone But."
        )
        featured_links = [
            ("/leagues/world-cup/", "World Cup 2026 Hub", "#10b981"),
            (f"{game_prefix}this_and_that.html", "Daily This & That", "#0ea5e9"),
            (f"{game_prefix}anyone_but.html", "Daily Anyone But", "#a855f7"),
            (f"{game_prefix}passport_fc.html", "Daily Passport FC", "#f59e0b"),
            ("/nations/brazil/", "Brazil World Cup Hub", "#fb7185"),
            ("/nations/argentina/", "Argentina World Cup Hub", "#06b6d4"),
        ]
        faqs = [
            (
                "How many FIFA World Cup winners are verified in Playmaker's registry?",
                f"Playmaker's verified honours registry tracks {len(enriched)} FIFA World Cup winners cross-referenced with Wikidata and Transfermarkt career records.",
            ),
            (
                "How many verified World Cup winners also won the UEFA Champions League?",
                f"Among the {len(enriched)} resolved FIFA World Cup winners in Playmaker's registry, {ucl_overlap} also hold verified UEFA Champions League titles.",
            ),
            (
                "Which Playmaker modes feature FIFA World Cup winner trivia?",
                "Verified World Cup winner honours power This & That, Anyone But, and Playmaker's dedicated World Cup league-mode packs.",
            ),
            (
                "Can I filter the World Cup winners table by national team?",
                "Yes—use the nationality filter chips above the table to filter by primary FIFA nationality instantly without reloading.",
            ),
        ]

    og_image_slug = "award-world-cup-winners"
    article_node = build_article_node(
        canonical_url=canonical_url,
        headline=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        image=_resolve_entity_og_image_url(og_image_slug, lang),
    )
    winners_section = _render_filterable_honours_table(
        hubs_mod,
        table_id="wc-winners",
        heading_id="wc-winners-heading",
        heading_text=winners_h2,
        pill_text=winners_pill,
        pill_class="fa-accent-lime",
        enriched=enriched,
        top_nations=top_nations,
        is_es=is_es,
        is_pt=is_pt,
        shard_url=f"/{WORLD_CUP_WINNERS_SHARD_REL}",
    )
    nat_rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-mono text-xs text-on-surface-variant">#{idx}</td>
                            <td class="py-3 px-4 font-bold text-on-background whitespace-nowrap">{_esc(translate_nationality_pt(nat) if is_pt else (translate_nationality_es(nat) if is_es else nat))}</td>
                            <td class="py-3 px-4 font-mono font-bold fa-accent-lime">{titles}</td>
                            <td class="py-3 px-4 font-mono text-xs text-on-surface-variant whitespace-nowrap">{_esc(years)}</td>
                            <td class="py-3 pl-4 font-mono font-bold fa-accent-cyan">{nat_counts.get(nat, 0)}</td>
                        </tr>"""
        for idx, (nat, titles, years) in enumerate(FIFA_WORLD_CUP_PALMARES, start=1)
    )
    nations_table = _render_data_table(
        [
            "#",
            "Seleção" if is_pt else ("Selección" if is_es else "Nation"),
            "Títulos FIFA" if (is_es or is_pt) else "FIFA Titles",
            "Anos Campeão" if is_pt else ("Años Campeón" if is_es else "Winning Years"),
            "Jogadores no Registro"
            if is_pt
            else ("Jugadores en Registro" if is_es else "Registry Players"),
        ],
        nat_rows_html,
    )
    nations_section = _render_table_section(
        hubs_mod,
        "wc-nations-heading",
        nations_h2,
        nations_pill,
        "fa-accent-cyan",
        nations_table,
    )

    ucl_total = len(datasets.get("ucl_winner_honour", {}).get("entries", []))
    explore_entries = [
        (
            "/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
            "Todos os Prêmios e Títulos"
            if is_pt
            else ("Todos los Premios y Honores" if is_es else "All Awards & Honours Hubs"),
            "accent",
        ),
        (
            "/pt/premios/bola-de-ouro/"
            if is_pt
            else ("/es/premios/balon-de-oro/" if is_es else "/awards/ballon-dor/"),
            "Bola de Ouro (1956–2025)"
            if is_pt
            else ("Balón de Oro (1956–2025)" if is_es else "Ballon d'Or Winners Hub"),
            "amber",
        ),
        (
            "/pt/premios/campeoes-champions-league/"
            if is_pt
            else (
                "/es/premios/ganadores-champions-league/"
                if is_es
                else "/awards/champions-league-winners/"
            ),
            f"Campeões da Champions ({ucl_total})"
            if is_pt
            else (
                f"Ganadores de Champions ({ucl_total})"
                if is_es
                else f"Champions League Winners ({ucl_total})"
            ),
            "cyan",
        ),
        (
            "/pt/selecoes/" if is_pt else ("/es/selecciones/" if is_es else "/nations/"),
            f"{pt_nation_count} Seleções da Copa"
            if is_pt
            else ("16 Selecciones del Mundial" if is_es else "16 World Cup Nations"),
            "cyan",
        ),
        (
            "/pt/ligas/copa-do-mundo/"
            if is_pt
            else ("/es/ligas/mundial/" if is_es else "/leagues/world-cup/"),
            "Hub da Copa do Mundo"
            if is_pt
            else ("Hub del Mundial 2026" if is_es else "World Cup 2026 Hub"),
            "accent",
        ),
        (
            "/pt/clubes/" if is_pt else ("/es/clubes/" if is_es else "/clubs/"),
            f"Todos os {pt_club_count} Clubes"
            if is_pt
            else (
                f"Todos los {len(CLUB_HUB_CONFIGS)} Clubes"
                if is_es
                else f"All {len(CLUB_HUB_CONFIGS)} Club Hubs"
            ),
            "amber",
        ),
    ]

    wc_micro_trivia = build_entity_micro_trivia_payload(
        entity_type="award",
        entity_slug="world-cup-winners",
        entity_name="Copa do Mundo" if is_pt else ("Copa del Mundo" if is_es else "FIFA World Cup"),
        lang=lang,
        candidates=[
            {
                "name": w["name"],
                "hint": (
                    translate_nationality_pt(w["nationality"])
                    if is_pt
                    else (translate_nationality_es(w["nationality"]) if is_es else w["nationality"])
                ),
            }
            for w in enriched
        ],
        cta_href=featured_links[0][0],
        cta_label=featured_links[0][1],
        secondary_cta_href="/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
        secondary_cta_label=(
            "Ver Todos os Prêmios"
            if is_pt
            else ("Ver Todos los Premios" if is_es else "Browse All Honours Hubs")
        ),
        max_hinted=80,
    )

    return _render_entity_detail_hub(
        hubs_mod,
        games,
        lang,
        date_modified,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        title=title,
        description=description,
        h1_html=h1_html,
        subtitle=subtitle,
        breadcrumb_items=[
            ("Início" if is_pt else ("Inicio" if is_es else "Home"), home_href),
            (
                "Prêmios" if is_pt else ("Premios" if is_es else "Awards"),
                "/pt/premios/" if is_pt else ("/es/premios/" if is_es else "/awards/"),
            ),
            (
                "Campeões da Copa do Mundo"
                if is_pt
                else ("Campeones del Mundial" if is_es else "FIFA World Cup Winners"),
                None,
            ),
        ],
        badge_icon="public",
        badge_text=badge_text,
        badge_class="fa-accent-badge-lime",
        kpis=kpis,
        play_h2=play_h2,
        featured_links=featured_links,
        tactics_title=tactics_title,
        tactics_body=tactics_body,
        data_sections_html=f"{nations_section}\n\n{winners_section}",
        faqs=faqs,
        explore_h2=(
            "EXPLORE MAIS HUBS VERIFICADOS"
            if is_pt
            else ("EXPLORA MÁS HUBS VERIFICADOS" if is_es else "EXPLORE MORE VERIFIED HUBS")
        ),
        explore_entries=explore_entries,
        itemlist_name=(
            "Modos de Trivia de Campeões da Copa do Mundo"
            if is_pt
            else (
                "Modos de Trivia de Campeones del Mundial"
                if is_es
                else "World Cup Winners Trivia Modes"
            )
        ),
        og_image_slug=og_image_slug,
        extra_graph_nodes=(article_node,),
        micro_trivia_payload=wc_micro_trivia,
    )


def render_awards_index(hubs_mod, datasets, games, lang, date_modified=None):
    """Renders /awards/ (EN), /es/premios/ (ES), and /pt/premios/ (PT-BR) honours directory index."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    bdo_count = len(datasets.get("ballon_dor_honour", {}).get("entries", []))
    ucl_count = len(datasets.get("ucl_winner_honour", {}).get("entries", []))
    wc_count = len(datasets.get("world_cup_winner_honour", {}).get("entries", []))
    total_records = bdo_count + ucl_count + wc_count
    pt_club_count = sum(1 for c in CLUB_HUB_CONFIGS if c["slug"] in PT_ENTITY_COPY)
    pt_nation_count = sum(1 for n in NATION_HUB_CONFIGS if n["slug"] in PT_ENTITY_COPY)

    if is_pt:
        copy = {
            "title": "Prêmios e Títulos de Futebol | Playmaker",
            "description": (
                f"Explore o diretório de títulos verificados do Playmaker: {bdo_count} lendas da "
                f"Bola de Ouro, {ucl_count} campeões da Champions League e {wc_count} campeões da Copa."
            ),
            "h1_html": 'PRÊMIOS E <span class="text-primary-container neon-text-glow">TÍTULOS</span>',
            "subtitle": (
                f"Diretório verificado no Wikidata CC0 e Transfermarkt com {total_records:,} "
                "registros de campeões da Bola de Ouro, UEFA Champions League e Copa do Mundo FIFA."
            ),
            "crumb_label": "Prêmios",
            "itemlist_name": "Diretório de Prêmios e Títulos do Playmaker",
            "cta_label": "Explorar Campeões e Quiz",
            "hero_badge_text": f"3 HUBS DE TÍTULOS · {total_records:,} REGISTROS VERIFICADOS",
            "explore_h2": "EXPLORE CLUBES, SELEÇÕES, LIGAS E TRIVIA EM PORTUGUÊS",
            "cross_cards": [
                (
                    "/pt/clubes/",
                    f"{pt_club_count} Hubs de Clubes",
                    "Contratações recordes e lendas verificadas",
                    "amber",
                ),
                (
                    "/pt/selecoes/",
                    f"{pt_nation_count} Seleções da Copa",
                    "Campeãs mundiais e potências de 2026",
                    "cyan",
                ),
                ("/pt/ligas/", "Ligas e Pacotes PT-BR", "Competições verificadas", "purple"),
                (
                    "/pt/trivia/",
                    "Banco de Trivia PT-BR",
                    "Perguntas verificadas por nível",
                    "emerald",
                ),
            ],
        }
    elif is_es:
        copy = {
            "title": "Premios y Honores de Fútbol | Playmaker",
            "description": (
                f"Explora el directorio de premios verificados de Playmaker: {bdo_count} leyendas del "
                f"Balón de Oro, {ucl_count} ganadores de Champions League y {wc_count} campeones del Mundial."
            ),
            "h1_html": 'PREMIOS Y <span class="text-primary-container neon-text-glow">HONORES</span>',
            "subtitle": (
                f"Directorio verificado en Wikidata CC0 y Transfermarkt con {total_records:,} "
                "registros de campeones del Balón de Oro, la UEFA Champions League y la Copa Mundial de la FIFA."
            ),
            "crumb_label": "Premios",
            "itemlist_name": "Directorio de Premios y Honores de Playmaker",
            "cta_label": "Explorar Palmarés y Reto",
            "hero_badge_text": f"3 HUBS DE HONORES · {total_records:,} REGISTROS VERIFICADOS",
            "explore_h2": "EXPLORA CLUBES, SELECCIONES, LIGAS Y MODOS DIARIOS",
            "cross_cards": [
                (
                    "/es/clubes/",
                    f"{len(CLUB_HUB_CONFIGS)} Hubs de Clubes",
                    "Fichajes récord y leyendas",
                    "amber",
                ),
                (
                    "/es/selecciones/",
                    "16 Selecciones del Mundial",
                    "8 campeonas y 8 contendientes 2026",
                    "cyan",
                ),
                ("/es/ligas/", "Ligas y Packs Jugables", "Competiciones verificadas", "purple"),
                ("/es/trivia/", "Banco de Trivia", "60+ preguntas verificadas", "emerald"),
            ],
        }
    else:
        copy = {
            "title": "Football Awards & Honours Hubs | Playmaker",
            "description": (
                f"Browse Playmaker's verified honours directory: {bdo_count} Ballon d'Or legends, "
                f"{ucl_count} UEFA Champions League winners, and {wc_count} FIFA World Cup winners."
            ),
            "h1_html": 'AWARDS &amp; <span class="text-primary-container neon-text-glow">HONOURS HUBS</span>',
            "subtitle": (
                f"Verified Wikidata CC0 and Transfermarkt honours directory spanning {total_records:,} "
                "resolved records across Ballon d'Or, UEFA Champions League, and FIFA World Cup winners."
            ),
            "crumb_label": "Awards",
            "itemlist_name": "Playmaker Football Awards & Honours Hubs",
            "cta_label": "Explore Winners & Quiz",
            "hero_badge_text": f"3 HONOURS HUBS · {total_records:,} VERIFIED RECORDS",
            "explore_h2": "EXPLORE CLUBS, NATIONS, LEAGUES & DAILY MODES",
            "cross_cards": [
                (
                    "/clubs/",
                    f"{len(CLUB_HUB_CONFIGS)} Football Club Hubs",
                    "Record transfers & club legends",
                    "amber",
                ),
                (
                    "/nations/",
                    "16 World Cup Nation Hubs",
                    "8 champions + 8 World Cup 2026 contenders",
                    "cyan",
                ),
                ("/leagues/", "Leagues & Playable Packs", "Verified competitions", "purple"),
                ("/trivia/", "Football Trivia Bank", "60+ verified Q&As by tier", "emerald"),
            ],
        }

    bdo_href = (
        "/pt/premios/bola-de-ouro/"
        if is_pt
        else ("/es/premios/balon-de-oro/" if is_es else "/awards/ballon-dor/")
    )
    ucl_href = (
        "/pt/premios/campeoes-champions-league/"
        if is_pt
        else (
            "/es/premios/ganadores-champions-league/"
            if is_es
            else "/awards/champions-league-winners/"
        )
    )
    wc_href = (
        "/pt/premios/campeoes-copa-do-mundo/"
        if is_pt
        else ("/es/premios/ganadores-mundial/" if is_es else "/awards/world-cup-winners/")
    )

    award_items = [
        {
            "href": bdo_href,
            "url": f"{SITE_URL}{bdo_href}",
            "name": (
                "Vencedores da Bola de Ouro"
                if is_pt
                else ("Ganadores del Balón de Oro" if is_es else "Ballon d'Or Winners")
            ),
            "badge": f"1956–2025 · {bdo_count} {'LENDAS' if is_pt else ('LEYENDAS' if is_es else 'LEGENDS')}",
            "desc": (
                "Registro histórico da Bola de Ouro com desafio instantâneo, nacionalidades, clubes e Tríplice Coroa."
                if is_pt
                else (
                    "Registro histórico del Balón de Oro con reto instantáneo, nacionalidades, clubes y Triple Corona."
                    if is_es
                    else "Verified Ballon d'Or winners registry with instant naming quiz, career clubs, and Triple Crown leaders."
                )
            ),
            "stat_line": (
                f"{bdo_count} lendas resolvidas · Desafio interativo incluído"
                if is_pt
                else (
                    f"{bdo_count} leyendas resueltas · Reto interactivo incluido"
                    if is_es
                    else f"{bdo_count} resolved legends · Inline quiz included"
                )
            ),
            "accent": "#f59e0b",
            "icon": "military_tech",
        },
        {
            "href": ucl_href,
            "url": f"{SITE_URL}{ucl_href}",
            "name": (
                "Campeões da Champions League"
                if is_pt
                else (
                    "Ganadores de la Champions League" if is_es else "UEFA Champions League Winners"
                )
            ),
            "badge": f"EUROPA · {ucl_count} {'CAMPEÕES' if is_pt else ('CAMPEONES' if is_es else 'WINNERS')}",
            "desc": (
                f"Tabela filtrável por país com {ucl_count} campeões da UEFA Champions League e desafio instantâneo."
                if is_pt
                else (
                    f"Tabla filtrable por país con {ucl_count} campeones de la UEFA Champions League y reto instantáneo."
                    if is_es
                    else f"Filterable nation ledger of {ucl_count} UEFA Champions League winners with instant player-naming challenge."
                )
            ),
            "stat_line": (
                f"{ucl_count} campeões verificados · Filtro por nacionalidade"
                if is_pt
                else (
                    f"{ucl_count} campeones verificados · Filtro por nacionalidad"
                    if is_es
                    else f"{ucl_count} verified winners · Nation filter + inline quiz"
                )
            ),
            "accent": "#0ea5e9",
            "icon": "emoji_events",
        },
        {
            "href": wc_href,
            "url": f"{SITE_URL}{wc_href}",
            "name": (
                "Campeões da Copa do Mundo"
                if is_pt
                else ("Campeones del Mundial" if is_es else "FIFA World Cup Winners")
            ),
            "badge": f"FIFA · {wc_count} {'CAMPEÕES' if is_pt else ('CAMPEONES' if is_es else 'WINNERS')}",
            "desc": (
                f"Lista verificada e filtrável de {wc_count} campeões da Copa do Mundo com desafio rápido."
                if is_pt
                else (
                    f"Lista verificada y filtrable de {wc_count} campeones de la Copa del Mundo con reto rápido."
                    if is_es
                    else f"Verified filterable list of {wc_count} FIFA World Cup champions with instant player-naming challenge."
                )
            ),
            "stat_line": (
                f"{wc_count} campeões verificados · Filtro por seleção"
                if is_pt
                else (
                    f"{wc_count} campeones verificados · Filtro por selección"
                    if is_es
                    else f"{wc_count} verified winners · Nation filter + inline quiz"
                )
            ),
            "accent": "#10b981",
            "icon": "public",
        },
    ]

    return _render_entity_directory_index(
        hubs_mod,
        games,
        lang,
        date_modified,
        en_path="/awards/",
        es_path="/es/premios/",
        pt_path="/pt/premios/",
        hero_badge_class="fa-accent-badge-amber",
        hero_badge_icon="emoji_events",
        og_image_slug="hub-awards",
        items=award_items,
        **copy,
    )


def render_clubs_index(hubs_mod, club_records, games, lang, date_modified=None):
    """Renders /clubs/ (EN), /es/clubes/ (ES), and /pt/clubes/ (PT-BR) curated club directory index."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    mode_count = len(games)
    active_club_configs = (
        [cfg for cfg in CLUB_HUB_CONFIGS if cfg["slug"] in PT_ENTITY_COPY]
        if is_pt
        else CLUB_HUB_CONFIGS
    )
    club_count = len(active_club_configs)
    if is_pt:
        pt_nation_count = sum(1 for n in NATION_HUB_CONFIGS if n["slug"] in PT_ENTITY_COPY)
        copy = {
            "title": "Clubes de Futebol: Trivia e Transferências | Playmaker",
            "description": (
                f"Explore os {club_count} hubs verificados de clubes em português no Playmaker: "
                "gigantes europeus, brasileiros e portugueses com dados do Transfermarkt."
            ),
            "h1_html": f'DIRETÓRIO DE <span class="text-primary-container neon-text-glow">{club_count} CLUBES</span>',
            "subtitle": (
                f"Diretório curado dos {club_count} hubs de clubes em português com contratações recordes "
                f"em euros no Transfermarkt, selos de Passaporte FC, lendas e todos os {mode_count} modos diários."
            ),
            "crumb_label": "Clubes",
            "itemlist_name": "Diretório de Hubs de Clubes PT-BR do Playmaker",
            "cta_label": "Explorar Clube",
            "hero_badge_text": f"{club_count} CLUBES VERIFICADOS · TRANSFERMARKT + WIKIDATA",
            "explore_h2": "EXPLORE SELEÇÕES, PRÊMIOS, LIGAS E TRIVIA EM PORTUGUÊS",
            "cross_cards": [
                (
                    "/pt/selecoes/",
                    f"{pt_nation_count} Seleções da Copa",
                    "Campeãs mundiais e potências de 2026",
                    "cyan",
                ),
                (
                    "/pt/premios/",
                    "Prêmios e Títulos",
                    "Bola de Ouro, Champions League e Copa do Mundo",
                    "amber",
                ),
                (
                    "/pt/trivia/",
                    "Banco de Trivia PT-BR",
                    "Perguntas verificadas por nível de dificuldade",
                    "emerald",
                ),
                (
                    "/pt/ligas/",
                    "Ligas e Pacotes PT-BR",
                    "Brasileirão, Libertadores e ligas europeias",
                    "purple",
                ),
                (
                    "/pt/jogar/passa-e-joga/",
                    "Passa e Joga (2J)",
                    "Trivia local para 2 jogadores no mesmo aparelho",
                    "purple",
                ),
                (
                    "/pt/guias/",
                    "Guias de Trivia PT-BR",
                    "Regras, estratégias e verificação de dados",
                    "cyan",
                ),
            ],
        }
    elif is_es:
        copy = {
            "title": "Clubes de Fútbol: Trivia y Fichajes Récord | Playmaker",
            "description": (
                f"Explora los {club_count} hubs verificados de clubes en Playmaker: fichajes récord de "
                "Transfermarkt, sellos de Pasaporte FC y leyendas gratis."
            ),
            "h1_html": f'DIRECTORIO DE <span class="text-primary-container neon-text-glow">{club_count} CLUBES</span>',
            "subtitle": (
                f"Directorio curado de {club_count} clubes europeos y sudamericanos con fichajes récord en euros "
                f"de Transfermarkt, sellos de Pasaporte FC, leyendas y acceso a los {mode_count} modos diarios."
            ),
            "crumb_label": "Clubes",
            "itemlist_name": "Directorio de Hubs de Clubes de Playmaker",
            "cta_label": "Explorar Club",
            "hero_badge_text": f"{club_count} CLUBES VERIFICADOS · TRANSFERMARKT + WIKIDATA",
            "explore_h2": "EXPLORA SELECCIONES, PREMIOS, LIGAS Y MODOS DE JUEGO",
            "cross_cards": [
                (
                    "/es/selecciones/",
                    "16 Selecciones del Mundial",
                    "8 campeonas y 8 contendientes 2026",
                    "cyan",
                ),
                (
                    "/es/premios/",
                    "Premios y Honores (774)",
                    "Balón de Oro, Champions y Mundial",
                    "amber",
                ),
                (
                    "/es/ligas/europa-league/",
                    "UEFA Europa League",
                    "140 goleadores en 14 temporadas",
                    "amber",
                ),
                ("/es/ligas/", "7 Competiciones y 83 Packs", "Ligas y modos jugables", "purple"),
                (
                    "/es/jugar/pasa-y-juega/",
                    "Pasa y Juega (2P)",
                    "Trivia local en un dispositivo",
                    "purple",
                ),
                ("/es/trivia/", "Banco de Trivia", "60+ preguntas verificadas", "emerald"),
            ],
        }
    else:
        copy = {
            "title": "Football Club Trivia Hubs & Record Transfers | Playmaker",
            "description": (
                f"Browse all {club_count} verified Playmaker club trivia hubs: Transfermarkt record signings, "
                "Passport FC nationality stamps, and club legends."
            ),
            "h1_html": f'{club_count} CLUB <span class="text-primary-container neon-text-glow">TRIVIA HUBS</span>',
            "subtitle": (
                f"Curated directory of {club_count} European and South American football clubs with verified "
                f"Transfermarkt Euro transfer ledgers, Passport FC stamps, legends, and all {mode_count} daily modes."
            ),
            "crumb_label": "Clubs",
            "itemlist_name": "Playmaker Curated Football Club Hubs",
            "cta_label": "Explore Club",
            "hero_badge_text": f"{club_count} VERIFIED CLUBS · TRANSFERMARKT + WIKIDATA",
            "explore_h2": "EXPLORE NATIONS, AWARDS, LEAGUES & PLAY MODES",
            "cross_cards": [
                (
                    "/nations/",
                    "16 World Cup Nation Hubs",
                    "8 champions + 8 World Cup 2026 contenders",
                    "cyan",
                ),
                (
                    "/awards/",
                    "Awards & Honours Hubs (774)",
                    "Ballon d'Or, UCL & World Cup winners",
                    "amber",
                ),
                (
                    "/leagues/europa-league/",
                    "UEFA Europa League Hub",
                    "140 verified scorers across 14 seasons",
                    "amber",
                ),
                ("/leagues/", "7 Competitions & 83 Packs", "League × Mode trivia packs", "purple"),
                (
                    "/play/pass-and-play/",
                    "Pass & Play (2-Player)",
                    "Local 2-player trivia on one device",
                    "purple",
                ),
                ("/trivia/", "Football Trivia Bank", "60+ verified Q&As by tier", "emerald"),
            ],
        }

    club_items = []
    for cfg in active_club_configs:
        rec = club_records[cfg["slug"]]
        pt_copy = PT_ENTITY_COPY.get(cfg["slug"], {})
        href = pt_copy["pt_path"] if is_pt else (cfg["es_path"] if is_es else cfg["en_path"])
        league_name = (
            pt_copy["league_pt"] if is_pt else (cfg["league_es"] if is_es else cfg["league_en"])
        )
        top0 = (
            rec["top_transfers"][0]
            if rec["top_transfers"]
            else {"player_name": "—", "fee_str": "—"}
        )
        stat_line = (
            f"Recorde: {top0['player_name']} ({top0['fee_str']}) · {rec['legends_total']} lendas"
            if is_pt
            else (
                f"Récord: {top0['player_name']} ({top0['fee_str']}) · {rec['legends_total']} leyendas"
                if is_es
                else f"Record: {top0['player_name']} ({top0['fee_str']}) · {rec['legends_total']} legends"
            )
        )
        badge_suffix = (
            f"{rec['linem_count']} {'ESCALAÇÕES' if is_pt else ('ONCES' if is_es else 'LINEUPS')}"
            if rec["linem_count"] > 0
            else f"{rec['legends_total']} {'LENDAS' if is_pt else ('LEYENDAS' if is_es else 'LEGENDS')}"
        )
        club_items.append(
            {
                "href": href,
                "url": f"{SITE_URL}{href}",
                "name": pt_copy["name_pt"]
                if is_pt
                else (cfg["name_es"] if is_es else cfg["name_en"]),
                "badge": f"{league_name.upper()} · {badge_suffix}",
                "desc": pt_copy["blurb_pt"]
                if is_pt
                else (cfg["blurb_es"] if is_es else cfg["blurb_en"]),
                "stat_line": stat_line,
                "accent": cfg["accent"],
                "icon": cfg["icon"],
            }
        )

    return _render_entity_directory_index(
        hubs_mod,
        games,
        lang,
        date_modified,
        en_path="/clubs/",
        es_path="/es/clubes/",
        pt_path="/pt/clubes/",
        hero_badge_class="fa-accent-badge-amber",
        hero_badge_icon="shield",
        og_image_slug="hub-clubs",
        items=club_items,
        **copy,
    )


def render_nations_index(hubs_mod, nation_records, games, lang, date_modified=None):
    """Renders /nations/ (EN), /es/selecciones/ (ES), and /pt/selecoes/ (PT-BR) nation directory index."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    mode_count = len(games)
    active_nation_configs = (
        [cfg for cfg in NATION_HUB_CONFIGS if cfg["slug"] in PT_ENTITY_COPY]
        if is_pt
        else NATION_HUB_CONFIGS
    )
    nation_count = len(active_nation_configs)
    if is_pt:
        pt_club_count = sum(1 for c in CLUB_HUB_CONFIGS if c["slug"] in PT_ENTITY_COPY)
        copy = {
            "title": "Seleções da Copa: Trivia e Transferências | Playmaker",
            "description": (
                f"Explore as {nation_count} seleções verificadas em português no Playmaker: "
                "todas as 8 campeãs da Copa do Mundo e potências de 2026 com dados do Transfermarkt."
            ),
            "h1_html": f'DIRETÓRIO DE <span class="text-primary-container neon-text-glow">{nation_count} SELEÇÕES</span>',
            "subtitle": (
                f"Todas as 8 seleções campeãs da Copa do Mundo mais 4 grandes potências rumo a 2026, "
                f"com transferências recordes em euros no Transfermarkt, lendas e todos os {mode_count} modos diários."
            ),
            "crumb_label": "Seleções",
            "itemlist_name": "Diretório de Seleções PT-BR do Playmaker",
            "cta_label": "Explorar Seleção",
            "hero_badge_text": f"{nation_count} SELEÇÕES · COPA 2026 · TRANSFERMARKT + WIKIDATA",
            "explore_h2": "EXPLORE CLUBES, PRÊMIOS, LIGAS E TRIVIA EM PORTUGUÊS",
            "cross_cards": [
                (
                    "/pt/clubes/",
                    f"{pt_club_count} Hubs de Clubes PT-BR",
                    "Clubes brasileiros, portugueses e gigantes europeus",
                    "amber",
                ),
                (
                    "/pt/premios/",
                    "Prêmios e Títulos",
                    "Bola de Ouro, Champions League e Copa do Mundo",
                    "amber",
                ),
                (
                    "/pt/ligas/copa-do-mundo/",
                    "Hub da Copa do Mundo",
                    "Modos jogáveis e quiz da Copa do Mundo",
                    "cyan",
                ),
                (
                    "/pt/trivia/",
                    "Banco de Trivia PT-BR",
                    "Perguntas verificadas por nível de dificuldade",
                    "emerald",
                ),
            ],
        }
    elif is_es:
        copy = {
            "title": "Selecciones del Mundial: Trivia y Fichajes | Playmaker",
            "description": (
                "Explora las 16 selecciones verificadas en Playmaker: las 8 campeonas del mundo y "
                "8 contendientes del Mundial 2026 con récords de Transfermarkt."
            ),
            "h1_html": 'DIRECTORIO DE <span class="text-primary-container neon-text-glow">16 SELECCIONES</span>',
            "subtitle": (
                f"Las 8 selecciones campeonas de la Copa del Mundo más 8 potencias y anfitrionas "
                f"rumbo al Mundial 2026, con fichajes récord en euros, leyendas verificadas y los {mode_count} modos diarios."
            ),
            "crumb_label": "Selecciones",
            "itemlist_name": "Directorio de Selecciones del Mundial de Playmaker",
            "cta_label": "Explorar Selección",
            "hero_badge_text": "16 SELECCIONES · MUNDIAL 2026 · TRANSFERMARKT + WIKIDATA",
            "explore_h2": "EXPLORA CLUBES, LIGAS Y MODOS DE JUEGO",
            "cross_cards": [
                (
                    "/es/clubes/",
                    f"{len(CLUB_HUB_CONFIGS)} Hubs de Clubes",
                    "Clubes europeos y sudamericanos",
                    "amber",
                ),
                (
                    "/es/ligas/mundial/",
                    "Hub del Mundial 2026",
                    "Modos jugables y quiz de Copa del Mundo",
                    "cyan",
                ),
                (
                    "/es/jugar/reto-online/",
                    "Reto Online",
                    "Mismo tablero con amigos en 12 modos",
                    "purple",
                ),
                ("/es/trivia/", "Banco de Trivia", "60+ preguntas verificadas", "emerald"),
            ],
        }
    else:
        copy = {
            "title": "World Cup Nations Trivia Hubs & Transfers | Playmaker",
            "description": (
                "Browse all 16 curated national team trivia hubs: all 8 World Cup champions plus "
                "8 World Cup 2026 contenders backed by Transfermarkt data."
            ),
            "h1_html": 'WORLD CUP <span class="text-primary-container neon-text-glow">NATION HUBS</span>',
            "subtitle": (
                f"All 8 FIFA World Cup champions alongside 8 powerhouse contenders and 2026 co-hosts, "
                f"complete with Transfermarkt transfer ledgers, honoured legends, and all {mode_count} daily modes."
            ),
            "crumb_label": "Nations",
            "itemlist_name": "Playmaker World Cup Nation Trivia Hubs",
            "cta_label": "Explore Nation",
            "hero_badge_text": "16 NATIONAL TEAMS · WORLD CUP 2026 · TRANSFERMARKT + WIKIDATA",
            "explore_h2": "EXPLORE CLUBS, LEAGUES & PLAY MODES",
            "cross_cards": [
                (
                    "/clubs/",
                    f"{len(CLUB_HUB_CONFIGS)} Football Club Hubs",
                    "Verified European & LatAm club hubs",
                    "amber",
                ),
                (
                    "/leagues/world-cup/",
                    "World Cup 2026 Hub",
                    "Playable World Cup modes & quiz",
                    "cyan",
                ),
                (
                    "/play/online-challenge/",
                    "Online Challenge",
                    "Same-seed 1v1 links across 12 modes",
                    "purple",
                ),
                ("/trivia/", "Football Trivia Bank", "60+ verified Q&As by tier", "emerald"),
            ],
        }

    nation_items = []
    for cfg in active_nation_configs:
        rec = nation_records[cfg["slug"]]
        pt_copy = PT_ENTITY_COPY.get(cfg["slug"], {})
        href = pt_copy["pt_path"] if is_pt else (cfg["es_path"] if is_es else cfg["en_path"])
        top0 = (
            rec["top_transfers"][0]
            if rec["top_transfers"]
            else {"player_name": "—", "fee_str": "—"}
        )
        if cfg["titles_count"] > 0:
            badge = (
                f"{cfg['titles_count']}★ COPA DO MUNDO · {cfg['title_years']}"
                if is_pt
                else f"{cfg['titles_count']}★ {'MUNDIAL' if is_es else 'WORLD CUP'} · {cfg['title_years']}"
            )
        else:
            best_finish = (
                pt_copy.get("best_finish_pt", "Copa 2026")
                if is_pt
                else (
                    cfg.get("best_finish_es", "Mundial 2026")
                    if is_es
                    else cfg.get("best_finish_en", "World Cup 2026")
                )
            )
            badge = (
                f"COPA 2026 · {best_finish.upper()}"
                if is_pt
                else f"{'MUNDIAL 2026' if is_es else 'WORLD CUP 2026'} · {best_finish.upper()}"
            )
        stat_line = (
            f"Recorde: {top0['player_name']} ({top0['fee_str']}) · {rec['tracked_players_count']:,} jogadores"
            if is_pt
            else (
                f"Récord: {top0['player_name']} ({top0['fee_str']}) · {rec['tracked_players_count']:,} jugadores"
                if is_es
                else f"Record: {top0['player_name']} ({top0['fee_str']}) · {rec['tracked_players_count']:,} players"
            )
        )
        nation_items.append(
            {
                "href": href,
                "url": f"{SITE_URL}{href}",
                "name": pt_copy["name_pt"]
                if is_pt
                else (cfg["name_es"] if is_es else cfg["name_en"]),
                "badge": badge,
                "desc": pt_copy["blurb_pt"]
                if is_pt
                else (cfg["blurb_es"] if is_es else cfg["blurb_en"]),
                "stat_line": stat_line,
                "accent": cfg["accent"],
                "icon": cfg["icon"],
            }
        )

    return _render_entity_directory_index(
        hubs_mod,
        games,
        lang,
        date_modified,
        en_path="/nations/",
        es_path="/es/selecciones/",
        pt_path="/pt/selecoes/",
        hero_badge_class="fa-accent-badge-lime",
        hero_badge_icon="public",
        og_image_slug="hub-nations",
        items=nation_items,
        **copy,
    )


def generate_all_entity_hubs(hubs_mod, root_dir, games, date_modified=None):
    """Generates bilingual parent directory indexes plus all threshold-gated club, nation, competition, and award hubs."""
    datasets = load_entity_datasets(root_dir)
    written = []
    resolved_date = resolve_date_modified(date_modified)

    qualified_clubs, rejected_clubs, club_records = filter_qualified_club_configs(
        CLUB_HUB_CONFIGS, datasets
    )
    if rejected_clubs:
        details = "; ".join(f"{r['slug']} ({', '.join(r['reasons'])})" for r in rejected_clubs)
        raise ValueError(f"Club hub quality gate failed for: {details}")

    uel_count = len(datasets.get("europa_league_scorers", []))
    if uel_count < EUROPA_LEAGUE_MIN_SCORER_ROWS:
        raise ValueError(
            f"UEFA Europa League hub quality gate failed: {uel_count} < {EUROPA_LEAGUE_MIN_SCORER_ROWS}"
        )
    bdo_count = len(datasets.get("ballon_dor_honour", {}).get("entries", []))
    if bdo_count < BALLON_DOR_MIN_LEGENDS:
        raise ValueError(
            f"Ballon d'Or hub quality gate failed: {bdo_count} < {BALLON_DOR_MIN_LEGENDS}"
        )
    ucl_count = len(datasets.get("ucl_winner_honour", {}).get("entries", []))
    if ucl_count < UCL_WINNERS_MIN_LEGENDS:
        raise ValueError(
            f"Champions League Winners hub quality gate failed: {ucl_count} < {UCL_WINNERS_MIN_LEGENDS}"
        )
    wc_count = len(datasets.get("world_cup_winner_honour", {}).get("entries", []))
    if wc_count < WORLD_CUP_WINNERS_MIN_LEGENDS:
        raise ValueError(
            f"World Cup Winners hub quality gate failed: {wc_count} < {WORLD_CUP_WINNERS_MIN_LEGENDS}"
        )

    nation_records = {
        cfg["slug"]: compute_nation_records(cfg, datasets) for cfg in NATION_HUB_CONFIGS
    }

    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/clubs/",
            lambda dm: render_clubs_index(hubs_mod, club_records, games, "en", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/es/clubes/",
            lambda dm: render_clubs_index(hubs_mod, club_records, games, "es", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/pt/clubes/",
            lambda dm: render_clubs_index(hubs_mod, club_records, games, "pt", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/nations/",
            lambda dm: render_nations_index(
                hubs_mod, nation_records, games, "en", date_modified=dm
            ),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/es/selecciones/",
            lambda dm: render_nations_index(
                hubs_mod, nation_records, games, "es", date_modified=dm
            ),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/pt/selecoes/",
            lambda dm: render_nations_index(
                hubs_mod, nation_records, games, "pt", date_modified=dm
            ),
            build_date=resolved_date,
        )
    )

    for cfg in qualified_clubs:
        rec = club_records[cfg["slug"]]
        written.append(
            hubs_mod.write_manifest_page(
                root_dir,
                cfg["en_path"],
                lambda dm, _c=cfg, _r=rec: render_club_hub(
                    hubs_mod, _c, _r, games, "en", date_modified=dm
                ),
                build_date=resolved_date,
            )
        )
        written.append(
            hubs_mod.write_manifest_page(
                root_dir,
                cfg["es_path"],
                lambda dm, _c=cfg, _r=rec: render_club_hub(
                    hubs_mod, _c, _r, games, "es", date_modified=dm
                ),
                build_date=resolved_date,
            )
        )
        pt_path = get_entity_pt_path(cfg)
        if pt_path:
            written.append(
                hubs_mod.write_manifest_page(
                    root_dir,
                    pt_path,
                    lambda dm, _c=cfg, _r=rec: render_club_hub(
                        hubs_mod, _c, _r, games, "pt", date_modified=dm
                    ),
                    build_date=resolved_date,
                )
            )

    for cfg in NATION_HUB_CONFIGS:
        rec = nation_records[cfg["slug"]]
        written.append(
            hubs_mod.write_manifest_page(
                root_dir,
                cfg["en_path"],
                lambda dm, _c=cfg, _r=rec: render_nation_hub(
                    hubs_mod, _c, _r, games, "en", date_modified=dm
                ),
                build_date=resolved_date,
            )
        )
        written.append(
            hubs_mod.write_manifest_page(
                root_dir,
                cfg["es_path"],
                lambda dm, _c=cfg, _r=rec: render_nation_hub(
                    hubs_mod, _c, _r, games, "es", date_modified=dm
                ),
                build_date=resolved_date,
            )
        )
        pt_path = get_entity_pt_path(cfg)
        if pt_path:
            written.append(
                hubs_mod.write_manifest_page(
                    root_dir,
                    pt_path,
                    lambda dm, _c=cfg, _r=rec: render_nation_hub(
                        hubs_mod, _c, _r, games, "pt", date_modified=dm
                    ),
                    build_date=resolved_date,
                )
            )

    # Trilingual Awards directory & Honours hubs (UEFA Europa League is generated by build_content_hubs.py)
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/awards/",
            lambda dm: render_awards_index(hubs_mod, datasets, games, "en", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/es/premios/",
            lambda dm: render_awards_index(hubs_mod, datasets, games, "es", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/pt/premios/",
            lambda dm: render_awards_index(hubs_mod, datasets, games, "pt", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/awards/ballon-dor/",
            lambda dm: render_ballon_dor_hub(hubs_mod, datasets, games, "en", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/es/premios/balon-de-oro/",
            lambda dm: render_ballon_dor_hub(hubs_mod, datasets, games, "es", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/pt/premios/bola-de-ouro/",
            lambda dm: render_ballon_dor_hub(hubs_mod, datasets, games, "pt", date_modified=dm),
            build_date=resolved_date,
        )
    )
    ucl_enriched, _ = _enrich_honour_entries(datasets, "ucl_winner_honour")
    _write_honours_shard(root_dir, UCL_WINNERS_SHARD_REL, ucl_enriched)
    wc_enriched, _ = _enrich_honour_entries(datasets, "world_cup_winner_honour")
    _write_honours_shard(root_dir, WORLD_CUP_WINNERS_SHARD_REL, wc_enriched)

    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/awards/champions-league-winners/",
            lambda dm: render_ucl_winners_hub(hubs_mod, datasets, games, "en", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/es/premios/ganadores-champions-league/",
            lambda dm: render_ucl_winners_hub(hubs_mod, datasets, games, "es", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/pt/premios/campeoes-champions-league/",
            lambda dm: render_ucl_winners_hub(hubs_mod, datasets, games, "pt", date_modified=dm),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/awards/world-cup-winners/",
            lambda dm: render_world_cup_winners_hub(
                hubs_mod, datasets, games, "en", date_modified=dm
            ),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/es/premios/ganadores-mundial/",
            lambda dm: render_world_cup_winners_hub(
                hubs_mod, datasets, games, "es", date_modified=dm
            ),
            build_date=resolved_date,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            "/pt/premios/campeoes-copa-do-mundo/",
            lambda dm: render_world_cup_winners_hub(
                hubs_mod, datasets, games, "pt", date_modified=dm
            ),
            build_date=resolved_date,
        )
    )

    return written


def main():
    from scripts import build_content_hubs

    with open(os.path.join(_ROOT_DIR, "games.json"), encoding="utf-8") as f:
        games = [g for g in json.load(f) if g.get("status") != "coming_soon"]
    written = generate_all_entity_hubs(build_content_hubs, _ROOT_DIR, games)
    print(f"✓ Generated {len(written)} bilingual entity, competition & award hub pages")


if __name__ == "__main__":
    main()

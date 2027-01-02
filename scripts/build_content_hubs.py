#!/usr/bin/env python3
"""
scripts/build_content_hubs.py — Bilingual League Hubs & Evergreen Guides Generator
==================================================================================
Deterministically builds 18 static HTML pages directly from Playmaker's verified
Transfermarkt datasets and games.json:

  English League & Competition Hubs:
    - leagues/premier-league/index.html
    - leagues/la-liga/index.html
    - leagues/champions-league/index.html
    - leagues/serie-a/index.html
    - leagues/bundesliga/index.html
    - leagues/ligue-1/index.html
    - leagues/world-cup/index.html

  Spanish League & Competition Hubs:
    - es/ligas/premier-league/index.html
    - es/ligas/la-liga/index.html
    - es/ligas/champions-league/index.html
    - es/ligas/serie-a/index.html
    - es/ligas/bundesliga/index.html
    - es/ligas/ligue-1/index.html
    - es/ligas/mundial/index.html

  Evergreen Bilingual Guides:
    - guides/index.html
    - guides/football-wordle-games/index.html
    - guides/how-to-play/index.html
    - es/guias/index.html
    - es/guias/juegos-wordle-futbol/index.html
    - es/guias/como-jugar/index.html
"""

import csv
import html as html_lib
import json
import os
import sys
from collections import defaultdict

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT_DIR not in sys.path:
    sys.path.insert(0, _ROOT_DIR)

from fetch_daily import ASSET_VERSION, render_inline_consent_init_tag
from scripts.i18n_es import (
    MATCH_ROUNDS_ES,  # noqa: F401
    translate_match_round,
    translate_nationality_es,
    translate_passport_tier_es,
)
from scripts.i18n_pt import (
    translate_match_round_pt,
    translate_nationality_pt,
    translate_passport_tier_pt,
)
from scripts.build_geo_surfaces import (
    PROMOTED_MODE_LEAGUE_LINKS,
    accent_hue_from_hex,
    format_lives_label,
    format_localized_list,
    get_var_mode_lists,
    render_unified_footer_nav,
)
from scripts.jsonld_graph import (
    SITE_URL,
    build_article_node,
    build_breadcrumb_node,
    build_collection_page_graph,
    build_collection_page_node,
    build_dataset_node,
    build_faq_node,
    build_item_list_node,
    build_organization_node,
    build_website_node,
    get_manifest_lastmod,
    resolve_date_modified,
    resolve_manifest_lastmod,
)

LEAGUE_CONFIGS = [
    {
        "slug": "premier-league",
        "en_path": "/leagues/premier-league/",
        "es_path": "/es/ligas/premier-league/",
        "pt_path": "/pt/ligas/premier-league/",
        "scorers_prefix": "Premier League",
        "linem_up_comp": "premier-league",
        "transfer_clubs": [
            "Liverpool",
            "Chelsea",
            "Manchester City",
            "Arsenal",
            "Manchester United",
            "Tottenham Hotspur",
        ],
        "name_en": "Premier League",
        "name_es": "Premier League",
        "name_pt": "Premier League",
        "preposition_pt": "da",
        "award_en": "Golden Boot",
        "award_es": "Bota de Oro",
        "award_pt": "Chuteira de Ouro",
        "title_en": "Premier League Trivia & Daily Football Quizzes | Playmaker",
        "title_es": "Juegos de Trivia de la Premier League Gratis | Playmaker",
        "title_pt": "Jogos de Trivia da Premier League Grátis | Playmaker",
        "desc_en": (
            "Play free daily Premier League football and soccer trivia backed by "
            "Transfermarkt: 14 Golden Boot seasons, record signings, and 9 iconic lineups."
        ),
        "desc_es": (
            "Juega gratis a quizzes diarios de la Premier League con datos de "
            "Transfermarkt: 14 temporadas de goleadores, fichajes récord y 9 onces históricos."
        ),
        "desc_pt": (
            "Jogue grátis quizzes diários da Premier League com dados do Transfermarkt: "
            "14 temporadas de artilheiros, contratações recordes e escalações históricas."
        ),
        "hero_sub_en": (
            "Play free daily Premier League football and soccer quizzes backed by verified "
            "Transfermarkt records. No sign-up required."
        ),
        "hero_sub_es": (
            "Juega gratis a retos diarios de trivia de la Premier League respaldados por "
            "registros verificados de Transfermarkt. Sin registro."
        ),
        "hero_sub_pt": (
            "Jogue grátis desafios diários de trivia da Premier League com registros "
            "verificados do Transfermarkt. Sem cadastro."
        ),
        "editorial_en": [
            (
                "Why Premier League Trivia Rewards Deep Squad and Transfer Memory",
                "England's top flight has become the most global transfer market in world football, "
                "which makes Premier League trivia uniquely demanding for daily quiz players. "
                "Across the 14 verified Transfermarkt seasons archived in Playmaker (from 2012/13 through 2025/26), "
                "the Golden Boot race alone spans clinical lone strikers, inverted wingers, and record-breaking "
                "all-round forwards. In our verified dataset, {peak_scorer} holds the single-season benchmark "
                "with {peak_goals} goals for {peak_club} in {peak_season}, while {latest_scorer} topped the "
                "{latest_season} chart with {latest_goals} goals for {latest_club}. Remembering who finished "
                "fourth through tenth in a given campaign—often midfielders, penalty-taking wingers, or "
                "mid-table talismans—is where daily Top Scorers streaks are won or lost.",
            ),
            (
                "Record Signings, Club Ledgers, and Transfer Fee Traps",
                "Premier League transfer records evolve almost every summer and winter window, creating "
                "tricky traps in Top Transfers and Transfer Destination. Within Playmaker's Transfermarkt "
                "transfer ledger (updated to June 2026 and excluding loan moves), {top_transfer_player} "
                "headlines our tracked Premier League club signings at {top_transfer_fee} for "
                "{top_transfer_club} ({top_transfer_year}). Big-six clubs such as Liverpool, Chelsea, "
                "Manchester City, Arsenal, Manchester United, and Tottenham Hotspur frequently reshuffle "
                "their all-time top-ten incoming fee tables. When playing Top Transfers, think carefully "
                "about fees paid in Euros rather than British Pounds, because exchange rates and add-ons "
                "can reorder closely spaced signings in the middle of the board.",
            ),
            (
                "Reconstructing Iconic Premier League Starting XIs",
                "Beyond individual stats, Playmaker's {linem_name} mode includes {linem_count} verified "
                "Premier League classics where you reconstruct six hidden starters—three per side—using "
                "formation slots, shirt numbers, and nationality flags. Historic high-scoring derbies "
                "and title deciders such as {sample_match} test whether you remember the unsung full-backs "
                "and holding midfielders who shared the pitch alongside the headline goalscorers. "
                "When you are stuck on a hidden starter, combine the shirt number with the player's "
                "tactical zone before spending a hint; Premier League squad numbers rarely change mid-season "
                "and often point straight to a club's regular number 6 or number 2.",
            ),
            (
                "How to Master All Daily Premier League Soccer Trivia Modes",
                "Whether you search for daily football trivia or US soccer quizzes, Playmaker lets you "
                "launch every challenge instantly in your browser with zero account creation. Use "
                "Top Scorers to drill Golden Boot leaderboards across 14 verified campaigns, jump into "
                "Top Transfers to test your recall of record club fees, trace reverse-chronological "
                "career paths in Transfer Destination, and challenge your tactical memory in {linem_name}. "
                "Every mode resets simultaneously at 00:00 UTC, includes a 7-day back-in-time archive, "
                "and features a live VAR appeal button whenever you want to contest a disputed real-world "
                "transfer or appearance record.",
            ),
            (
                "Using Premier League Knowledge Across Playmaker's Crossover Modes",
                "Your Premier League trivia memory pays dividends far beyond the four headline modes on "
                "this hub. In Passport FC, English clubs regularly appear as anchor teams where you must "
                "unlock four progressive nationality stamps—from common footballing nations like England, "
                "France, and Brazil down to rare one-player unicorns who made senior appearances since "
                "1990. In Played With, five career teammates are revealed from 20th to #1 most shared "
                "appearances, and recognizing a Premier League midfield partnership or defensive pairing "
                "often solves the puzzle in two clues. Meanwhile, Club Connect, Player Chain, This & That, "
                "and Anyone But all draw heavily on Premier League transfers and multi-club careers, "
                "rewarding players who know which stars crossed rivalries between London, Manchester, "
                "and Merseyside without losing their daily streak.",
            ),
            (
                "What Makes Transfermarkt Verification Essential for Daily Streaks",
                "Disputed transfer fees, loan-to-permanent conversions, and cup-versus-league goal "
                "counts ruin casual quiz apps. Playmaker eliminates guesswork by grounding every Premier "
                "League table on this page in the exact Transfermarkt records updated to June 2026 that "
                "power our daily game boards. Top Transfers excludes temporary loans, Transfer Destination "
                "tracks verified paid permanent senior transfers (excluding loans and free transfers), and Top Scorers logs official league "
                "goals and appearances across all 14 verified seasons from 2012/13 through 2025/26. "
                "Reviewing the verified tables above before or after your daily run sharpens your recall "
                "of era-defining strikers, club record fees, and iconic starting lineups.",
            ),
        ],
        "editorial_es": [
            (
                "Por qué la trivia de la Premier League exige memoria de fichajes y plantillas",
                "La máxima categoría inglesa es el mercado de traspasos más activo del fútbol mundial, "
                "lo que convierte los quizzes de la Premier League en una prueba exigente para cualquier "
                "aficionado. En las 14 temporadas verificadas de Transfermarkt archivadas en Playmaker "
                "(de 2012/13 a 2025/26), la lucha por la Bota de Oro reúne a delanteros puros, extremos "
                "goleadores y mediapuntas decisivos. En nuestra base de datos verificada, {peak_scorer} "
                "marca el récord de una sola campaña con {peak_goals} goles para {peak_club} en "
                "{peak_season}, mientras que {latest_scorer} lideró {latest_season} con {latest_goals} "
                "tantos en {latest_club}. Recordar a los goleadores que terminaron entre el cuarto y el "
                "décimo puesto suele decidir las rachas diarias en Máximos Goleadores.",
            ),
            (
                "Fichajes récord y trampas habituales en los traspasos ingleses",
                "Los récords de inversión en la Premier League cambian casi en cada mercado de verano e "
                "invierno, generando trampas constantes en Top Fichajes y Destino de Fichaje. Según los "
                "registros de Transfermarkt incluidos en Playmaker (actualizados a junio de 2026 y sin "
                "cesiones), {top_transfer_player} encabeza las llegadas históricas rastreadas con "
                "{top_transfer_fee} para {top_transfer_club} ({top_transfer_year}). Clubes como Liverpool, "
                "Chelsea, Manchester City, Arsenal, Manchester United y Tottenham Hotspur han renovado "
                "su top 10 de fichajes con operaciones millonarias. Recuerda que los importes se muestran "
                "en euros, un detalle clave para ordenar fichajes con cifras muy cercanas.",
            ),
            (
                "Reconstruye onces iniciales de partidos legendarios de la Premier League",
                "Además de las estadísticas individuales, el modo {linem_name} de Playmaker incluye "
                "{linem_count} partidos clásicos verificados de la Premier League en los que debes "
                "adivinar seis titulares ocultos (tres por equipo) usando la formación táctica, el dorsal "
                "y la nacionalidad. Duelos inolvidables como {sample_match} ponen a prueba tu memoria "
                "sobre los laterales y mediocentros que acompañaron a las grandes estrellas. Antes de usar "
                "una pista, cruza siempre el dorsal con la posición en el campo: los dorsales titulares en "
                "Inglaterra suelen mantenerse intactos durante varias temporadas.",
            ),
            (
                "Cómo dominar todos los retos diarios de la Premier League en Playmaker",
                "En Playmaker puedes abrir cada juego de trivia de fútbol al instante desde el navegador "
                "sin crear cuenta ni descargar nada. Practica los rankings de Bota de Oro en Máximos "
                "Goleadores, comprueba cuánto recuerdas de los fichajes millonarios en Top Fichajes, "
                "recorre trayectorias en orden cronológico inverso con Destino de Fichaje y descifra "
                "alineaciones clásicas en {linem_name}. Todos los retos se renuevan a las 00:00 UTC con un "
                "archivo jugable de 7 días y botón de apelación al VAR para revisar cualquier dato.",
            ),
            (
                "Aprovecha tu memoria de la Premier League en los {mode_count} modos de Playmaker",
                "Dominar las plantillas inglesas también te da una gran ventaja en el resto de modos del "
                "arcade diario. En Pasaporte FC, los clubes de la Premier League aparecen con frecuencia "
                "como club ancla y te retan a conseguir cuatro sellos progresivos de nacionalidad, desde "
                "potencias habituales hasta unicornios de un solo jugador desde 1990. En Jugó Con, cinco "
                "compañeros revelados del 20.º al #1 con más partidos compartidos suelen delatar una "
                "sociedad clásica de Londres, Mánchester o Liverpool. Además, Conexión de Clubes, Cadena "
                "de Jugadores, Esto y Aquello y Cualquiera Menos combinan traspasos ingleses con otras "
                "grandes ligas europeas.",
            ),
            (
                "Por qué la verificación con Transfermarkt protege tu racha diaria",
                "Las cifras contradictorias entre cesiones, variables y goles en copas suelen arruinar "
                "otras trivias. En Playmaker cada tabla de esta página utiliza exactamente los mismos "
                "registros de Transfermarkt actualizados a junio de 2026 que alimentan los juegos "
                "diarios: Top Fichajes excluye cesiones, Destino de Fichaje recoge traspasos sénior "
                "permanentes con coste (sin cesiones ni agentes libres), y Máximos Goleadores cubre las 14 temporadas verificadas de 2012/13 a "
                "2025/26. Consultar estas tablas consolida tu memoria de goleadores, récords de clubes y "
                "onces históricos.",
            ),
        ],
        "faqs_en": [
            (
                "How many Premier League seasons are covered in Playmaker's Top Scorers dataset?",
                "Playmaker's verified Transfermarkt Top Scorers archive covers 14 complete Premier League seasons from 2012/13 through 2025/26, updated to June 2026.",
            ),
            (
                "How many historic Premier League matches are in {linem_name}?",
                "Playmaker's {linem_name} database includes {linem_count} verified iconic Premier League matches with complete starting XIs, formations, shirt numbers, and nationalities.",
            ),
            (
                "Who holds the highest single-season goal tally in Playmaker's Premier League archive?",
                "{peak_scorer} holds the highest verified single-season tally in our Premier League archive with {peak_goals} goals for {peak_club} in {peak_season}.",
            ),
            (
                "Do I need an account to play Premier League trivia on Playmaker?",
                "No. Every Playmaker football and soccer trivia mode is 100% free with zero sign-up. Your daily streaks and stats are saved locally in your browser.",
            ),
            (
                "When do daily Premier League and global football puzzles reset?",
                "All {mode_count} daily Playmaker modes reset at 00:00 UTC every day and include a playable 7-day back-in-time archive.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántas temporadas de la Premier League cubre Máximos Goleadores en Playmaker?",
                "El archivo verificado de Transfermarkt en Playmaker cubre 14 temporadas completas de la Premier League, desde 2012/13 hasta 2025/26, actualizadas a junio de 2026.",
            ),
            (
                "¿Cuántos partidos históricos de la Premier League incluye {linem_name}?",
                "La base de datos de {linem_name} incluye {linem_count} partidos clásicos verificados de la Premier League con onces iniciales completos, formaciones, dorsales y nacionalidades.",
            ),
            (
                "¿Quién tiene el récord de goles en una temporada en el archivo de Premier League?",
                "{peak_scorer} posee la mejor marca verificada de una temporada en nuestro archivo con {peak_goals} goles para {peak_club} en {peak_season}.",
            ),
            (
                "¿Necesito registrarme para jugar a la trivia de la Premier League?",
                "No. Todos los modos de Playmaker son 100% gratuitos y sin registro; tus rachas y estadísticas se guardan localmente en tu navegador.",
            ),
            (
                "¿A qué hora se actualizan los retos diarios de Playmaker?",
                "Los {mode_count} modos diarios de Playmaker se renuevan cada día a las 00:00 UTC e incluyen un archivo jugable de los últimos 7 días.",
            ),
        ],
    },
    {
        "slug": "la-liga",
        "en_path": "/leagues/la-liga/",
        "es_path": "/es/ligas/la-liga/",
        "pt_path": "/pt/ligas/la-liga/",
        "scorers_prefix": "La Liga",
        "linem_up_comp": "laliga",
        "transfer_clubs": [
            "Barcelona",
            "Real Madrid",
            "Atletico Madrid",
            "Valencia",
            "Sevilla",
        ],
        "name_en": "La Liga",
        "name_es": "La Liga",
        "name_pt": "La Liga",
        "preposition_pt": "da",
        "award_en": "Pichichi Trophy",
        "award_es": "Trofeo Pichichi",
        "award_pt": "Troféu Pichichi",
        "title_en": "La Liga Trivia Games & Spanish Football Quizzes | Playmaker",
        "title_es": "Trivia de LaLiga · Quizzes de La Liga y Fútbol | Playmaker",
        "title_pt": "Jogos de Trivia da La Liga e Futebol Espanhol | Playmaker",
        "desc_en": (
            "Play free daily La Liga football and soccer trivia powered by "
            "Transfermarkt: 14 Pichichi seasons, Real Madrid and Barça signings, and 5 classic XIs."
        ),
        "desc_es": (
            "Juega gratis a quizzes diarios de LaLiga (La Liga) con datos de Transfermarkt: "
            "14 temporadas del Pichichi, fichajes récord y 5 alineaciones legendarias."
        ),
        "desc_pt": (
            "Jogue grátis quizzes diários da La Liga com dados do Transfermarkt: "
            "14 temporadas do Pichichi, contratações de Real Madrid e Barça e clássicos históricos."
        ),
        "hero_sub_pt": (
            "Jogue grátis desafios diários de trivia da La Liga baseados em registros "
            "verificados do Transfermarkt. Sem cadastro."
        ),
        "hero_sub_en": (
            "Play free daily La Liga football and soccer quizzes backed by verified Transfermarkt "
            "records across Spain's top flight. No sign-up required."
        ),
        "hero_sub_es": (
            "Juega gratis a los retos diarios de trivia de LaLiga (La Liga) respaldados por registros "
            "verificados de Transfermarkt. Sin registro."
        ),
        "editorial_en": [
            (
                "The Golden Era of La Liga Goalscorers in Daily Trivia",
                "Few competitions in football history have produced scoring totals as extraordinary as "
                "Spain's Primera División. Across the 14 verified Transfermarkt seasons stored in "
                "Playmaker (2012/13 through 2025/26), the Pichichi race captures both the peak of the "
                "Lionel Messi and Cristiano Ronaldo era and the modern wave of lethal finishers. "
                "In our verified dataset, {peak_scorer} sets the highest single-season mark with "
                "{peak_goals} goals for {peak_club} in {peak_season}, while {latest_scorer} claimed "
                "the {latest_season} scoring crown with {latest_goals} goals for {latest_club}. "
                "Cracking a La Liga Top Scorers board means looking beyond the Bernabéu and Camp Nou "
                "to remember prolific forwards from Atlético de Madrid, Sevilla, Valencia, Athletic "
                "Bilbao, Villarreal, Real Sociedad, and Girona.",
            ),
            (
                "La Liga's Mega-Transfers and Historic Club Records",
                "Spanish giants helped define the modern transfer market, producing several of the "
                "largest permanent fees ever recorded on Transfermarkt. In Playmaker's verified "
                "transfer ledger (updated to June 2026, excluding loans), {top_transfer_player} leads "
                "our tracked La Liga club signings at {top_transfer_fee} for {top_transfer_club} "
                "({top_transfer_year}), alongside blockbuster arrivals at Real Madrid, Atlético de "
                "Madrid, Valencia, and Sevilla. Because La Liga clubs also sell smartly and recruit "
                "heavily from South America and Ligue 1, modes like Top Transfers and Transfer "
                "Destination reward fans who can separate permanent fees from loan-with-option deals "
                "and recall exact arrival years.",
            ),
            (
                "El Clásico Starting XIs and Tactical Memory in {linem_name}",
                "Playmaker's {linem_name} lineup database features {linem_count} verified La Liga "
                "showdowns—anchored by unforgettable El Clásico fixtures such as {sample_match}. "
                "Each match challenges you to identify six hidden starters across both teams using "
                "tactical positions, shirt numbers, and national flags. In Spanish football, squad "
                "numbers 1 through 25 are strictly assigned to registered first-team players, which "
                "gives savvy quiz players a huge deductive edge when narrowing down goalkeepers, "
                "centre-backs, and midfield pivots.",
            ),
            (
                "Play Free Daily La Liga Soccer Trivia with Zero Sign-Up",
                "Every La Liga challenge inside Playmaker runs directly in your browser with no "
                "account wall and zero downloads. Rotate between Top Scorers for Pichichi leaderboards, "
                "Top Transfers for club-record signings, Transfer Destination for reverse-chronological "
                "career paths, and {linem_name} for historic Spanish starting XIs. All {mode_count} Playmaker modes "
                "reset at 00:00 UTC daily, keep a 7-day archive, and include automated VAR appeals "
                "to verify any contested appearance or transfer.",
            ),
            (
                "How La Liga Squad History Unlocks Playmaker's Deduction & Crossover Modes",
                "Knowing Spanish football inside out helps across every daily puzzle in the arcade. "
                "In Passport FC, Real Madrid, Barcelona, Atlético de Madrid, and Sevilla regularly test "
                "your recall of rare international nationalities who played senior matches since 1990. "
                "In Played With, spotting long-running Spanish league partnerships—whether a central "
                "midfield trio or an iconic full-back and winger flank—lets you identify the mystery "
                "player on clue one or two. In This & That and Anyone But, dual-club intersections "
                "involving Spanish and English or Italian giants reward players who track career moves "
                "across borders without risking precious lives.",
            ),
            (
                "Verified Transfermarkt Grounding Across 14 La Liga Seasons",
                "Every single Pichichi goal count, permanent transfer fee, and starting XI on this hub "
                "is pulled directly from Playmaker's Transfermarkt datasets updated to June 2026. "
                "Because Top Transfers excludes loans and Transfer Destination tracks verified paid permanent "
                "senior transfers (excluding loans and free transfers) in reverse chronological order, every club move on the "
                "timeline is transparent and verified. Use the verified tables above to sharpen your recall of "
                "Spanish football's greatest goalscoring campaigns, record club signings, and classic "
                "El Clásico lineups before launching today's live challenge.",
            ),
        ],
        "editorial_es": [
            (
                "La era dorada de los goleadores de LaLiga en la trivia diaria",
                "Pocas competiciones en la historia del fútbol han registrado cifras goleadoras tan "
                "impresionantes como la Primera División española. En las 14 temporadas verificadas de "
                "Transfermarkt presentes en Playmaker (de 2012/13 a 2025/26), la lucha por el Trofeo "
                "Pichichi de LaLiga abarca desde el dominio histórico de Lionel Messi y Cristiano Ronaldo hasta "
                "la nueva generación de artilleros. En nuestros datos verificados, {peak_scorer} firma "
                "el techo goleador de una campaña con {peak_goals} tantos para {peak_club} en "
                "{peak_season}, mientras que {latest_scorer} lideró {latest_season} con {latest_goals} "
                "goles en {latest_club}. Completar un tablero de Máximos Goleadores de La Liga exige recordar "
                "también a los delanteros decisivos de Atlético de Madrid, Sevilla, Valencia, Athletic "
                "Club, Villarreal, Real Sociedad y Girona.",
            ),
            (
                "Fichajes millonarios y récords históricos de los clubes de LaLiga",
                "Los grandes clubes españoles han marcado el ritmo del mercado europeo con varios de "
                "los traspasos más altos registrados en Transfermarkt. En el archivo verificado de "
                "Playmaker (actualizado a junio de 2026 y sin cesiones), {top_transfer_player} encabeza "
                "los fichajes rastreados en LaLiga con {top_transfer_fee} para {top_transfer_club} "
                "({top_transfer_year}), junto a contrataciones icónicas de Real Madrid, Atlético de "
                "Madrid, Valencia y Sevilla. Tanto en Top Fichajes como en Destino de Fichaje, recordar "
                "qué operaciones fueron traspasos permanentes y el año exacto de llegada marca la "
                "diferencia.",
            ),
            (
                "Alineaciones de El Clásico y memoria táctica en {linem_name}",
                "La base de datos de {linem_name} en Playmaker reúne {linem_count} partidos históricos "
                "verificados de LaLiga, protagonizados por ediciones memorables de El Clásico como "
                "{sample_match}. En cada partido debes descubrir a seis titulares ocultos usando la "
                "demarcación táctica, el dorsal y la bandera del país. Como La Liga asigna los dorsales "
                "del 1 al 25 a la primera plantilla, combinar el número de camiseta con la posición "
                "permite deducir con precisión centrales, laterales y mediocentros clave.",
            ),
            (
                "Juega gratis a la trivia diaria de LaLiga y La Liga sin registro",
                "Todos los retos de LaLiga en Playmaker funcionan al instante en tu navegador sin "
                "cuentas ni descargas. Alterna entre Máximos Goleadores para repasar el Pichichi, "
                "Top Fichajes para los récords de cada club, Destino de Fichaje para reconstruir "
                "trayectorias en orden cronológico inverso y {linem_name} para descifrar onces míticos. "
                "Los {mode_count} modos se renuevan a las 00:00 UTC con archivo de 7 días y revisión VAR.",
            ),
            (
                "Cómo tu memoria de La Liga te ayuda en los modos de deducción y cruce",
                "Conocer a fondo el fútbol español impulsa tu rendimiento en todo el arcade diario. "
                "En Pasaporte FC, Real Madrid, Barcelona, Atlético de Madrid y Sevilla ponen a prueba "
                "tu memoria sobre nacionalidades poco comunes desde 1990 hasta alcanzar El Unicornio. "
                "En Jugó Con y Compañeros, reconocer parejas históricas del vestuario de LaLiga te permite acertar "
                "con apenas una o dos pistas. Mientras tanto, Esto y Aquello, Cualquiera "
                "Menos y Cadena de Jugadores cruzan constantemente futbolistas españoles e "
                "internacionales que pasaron por La Liga y otras grandes ligas europeas.",
            ),
            (
                "Datos verificados de Transfermarkt en 14 temporadas de LaLiga",
                "Cada cifra del Trofeo Pichichi, cada traspaso récord y cada once inicial mostrado en "
                "este hub procede directamente de las bases de datos de Transfermarkt usadas por "
                "Playmaker, actualizadas a junio de 2026. Al excluir cesiones en Top Fichajes y "
                "cubrir traspasos sénior permanentes con coste (sin cesiones ni agentes libres) en Destino de Fichaje, las reglas son siempre "
                "transparentes y coherentes en cada reto diario. Además, puedes repasar las tablas de "
                "goleadores, fichajes históricos y alineaciones verificadas de LaLiga antes de iniciar tu racha "
                "para refrescar temporadas concretas, dorsales clásicos y cruces entre clubes españoles "
                "sin depender de memorias aproximadas ni estadísticas sin contrastar.",
            ),
        ],
        "faqs_en": [
            (
                "How many La Liga seasons are in Playmaker's Top Scorers archive?",
                "Playmaker includes 14 verified La Liga seasons from 2012/13 through 2025/26, sourced from Transfermarkt and updated to June 2026.",
            ),
            (
                "Which historic La Liga matches appear in {linem_name}?",
                "Playmaker's {linem_name} dataset features {linem_count} verified iconic La Liga matches, including unforgettable El Clásico meetings with complete starting XI records.",
            ),
            (
                "Who has the highest single-season goal total in Playmaker's La Liga archive?",
                "{peak_scorer} recorded the highest verified single-season tally in our La Liga dataset with {peak_goals} goals for {peak_club} in {peak_season}.",
            ),
            (
                "Are Real Madrid, Barcelona, and Atlético Madrid transfer records included?",
                "Yes. Playmaker's verified Transfermarkt ledger tracks all-time permanent record signings for Barcelona, Real Madrid, Atlético de Madrid, Valencia, Sevilla, and many more Spanish clubs.",
            ),
            (
                "Is Playmaker's La Liga trivia available in both English and Spanish?",
                "Yes. Every league hub, guide, and all {mode_count} daily games are fully localized in English and Spanish with instant switching via the EN | ES header toggle.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántas temporadas de LaLiga están en Máximos Goleadores?",
                "Playmaker incluye 14 temporadas verificadas de LaLiga (La Liga) desde 2012/13 hasta 2025/26, obtenidas de Transfermarkt y actualizadas a junio de 2026.",
            ),
            (
                "¿Qué partidos históricos de La Liga aparecen en {linem_name}?",
                "La base de datos de {linem_name} contiene {linem_count} partidos clásicos verificados de LaLiga, incluyendo duelos inolvidables de El Clásico con onces completos.",
            ),
            (
                "¿Quién tiene el récord de goles en una temporada en el archivo de LaLiga?",
                "{peak_scorer} registra la cifra más alta de nuestra base de datos de La Liga con {peak_goals} goles para {peak_club} en {peak_season}.",
            ),
            (
                "¿Están incluidos los fichajes récord de Real Madrid, Barcelona y Atlético?",
                "Sí. El registro verificado de Transfermarkt en Playmaker incluye los fichajes permanentes récord de Barcelona, Real Madrid, Atlético de Madrid, Valencia, Sevilla y otros clubes españoles.",
            ),
            (
                "¿Se puede jugar a la trivia de LaLiga en español e inglés?",
                "Sí. Todos los hubs de ligas, guías y los {mode_count} modos diarios están completamente localizados en español e inglés con cambio instantáneo en la cabecera EN | ES.",
            ),
        ],
    },
    {
        "slug": "champions-league",
        "en_path": "/leagues/champions-league/",
        "es_path": "/es/ligas/champions-league/",
        "pt_path": "/pt/ligas/champions-league/",
        "scorers_prefix": "UEFA Champions League",
        "linem_up_comp": "uefa-champions-league",
        "transfer_clubs": [
            "Barcelona",
            "Liverpool",
            "Real Madrid",
            "Chelsea",
            "Manchester City",
            "Juventus",
        ],
        "name_en": "Champions League",
        "name_es": "Champions League",
        "name_pt": "Liga dos Campeões",
        "preposition_pt": "da",
        "award_en": "UCL Top Scorer",
        "award_es": "Goleador UCL",
        "award_pt": "Artilheiro da UCL",
        "title_en": "Champions League Trivia & UCL Lineup Quizzes | Playmaker",
        "title_es": "Juegos de Trivia de la Champions League Gratis | Playmaker",
        "title_pt": "Jogos de Trivia da Liga dos Campeões Grátis | Playmaker",
        "desc_en": (
            "Play free daily UEFA Champions League football and soccer trivia from "
            "Transfermarkt: 14 scoring seasons, 28 historic lineups, and record signings."
        ),
        "desc_pt": (
            "Jogue grátis quizzes diários da Liga dos Campeões com dados do Transfermarkt: "
            "14 temporadas de artilheiros, escalações históricas e contratações recordes."
        ),
        "hero_sub_pt": (
            "Jogue grátis desafios diários de trivia da Liga dos Campeões com dados "
            "verificados do Transfermarkt. Sem cadastro."
        ),
        "desc_es": (
            "Juega gratis a quizzes diarios de la Champions League con Transfermarkt: "
            "14 temporadas de goleadores, 28 onces históricos y fichajes récord."
        ),
        "hero_sub_en": (
            "Play free daily UEFA Champions League football and soccer quizzes backed by verified "
            "Transfermarkt and UEFA match records. No sign-up required."
        ),
        "hero_sub_es": (
            "Juega gratis a los retos diarios de trivia de la UEFA Champions League con datos "
            "verificados de Transfermarkt y la UEFA. Sin registro."
        ),
        "editorial_en": [
            (
                "European Nights: Why Champions League Trivia Is the Ultimate Test",
                "The UEFA Champions League brings together champions from every major European domestic "
                "league, turning every trivia puzzle into a cross-border test of football memory. "
                "Across Playmaker's 14 verified Transfermarkt UCL seasons (from 2012/13 through 2025/26), "
                "the Golden Boot table rewards players who remember both knockout-stage legends and "
                "group-stage specialists who piled up goals in autumn fixtures. In our verified dataset, "
                "{peak_scorer} sets the single-season benchmark with {peak_goals} goals for {peak_club} "
                "in {peak_season}, while {latest_scorer} led the {latest_season} scoring race with "
                "{latest_goals} goals for {latest_club}.",
            ),
            (
                "28 Iconic Champions League Finals and Knockout Starting XIs",
                "Champions League nights form the centerpiece of Playmaker's {linem_name} lineup archive, "
                "which features {linem_count} verified UEFA Champions League matches—more than any other "
                "competition in the database. From dramatic finals like {sample_match} to iconic semi-final "
                "comebacks and quarter-final thrillers, each puzzle hides six starters across both sides. "
                "Because managers frequently deploy tactical surprises in European knockouts—such as a "
                "converted midfielder at full-back or a cup goalkeeper—reading the exact formation diagram "
                "and nationality flags carefully is essential before locking in your guess.",
            ),
            (
                "Cross-League Careers, Teammates, and European Record Signings",
                "Champions League contenders are built through blockbuster cross-border transfers and "
                "multi-league star careers. In our verified Transfermarkt ledger (updated to June 2026), "
                "{top_transfer_player} headlines the European giants featured on this hub at "
                "{top_transfer_fee} for {top_transfer_club} ({top_transfer_year}). Tracking how elite "
                "players move between Spain, England, Italy, Germany, and France directly powers your "
                "performance in Transfer Destination, Player Chain, Played With, and Club Connect. "
                "A single Champions League final squad often links five or six different European powerhouses.",
            ),
            (
                "Instant-Play Daily UCL Football & Soccer Trivia",
                "Every Champions League challenge on Playmaker launches immediately in your browser with "
                "zero sign-up and zero downloads. Test your memory of 14 verified UCL scoring charts in "
                "Top Scorers, reconstruct {linem_count} legendary European starting XIs in {linem_name}, "
                "check off blockbuster signings in Top Transfers, and trace career timelines in Transfer "
                "Destination. All {mode_count} daily games reset at 00:00 UTC with a 7-day playable archive and "
                "live VAR appeals.",
            ),
            (
                "Why European Pedigree Dominates Player Chain, Played With, and Passport FC",
                "Because UEFA Champions League contenders recruit talent from every confederation and "
                "regularly sign proven stars from rival leagues, European competition knowledge is the "
                "single best bridge across all {mode_count} Playmaker modes. In Player Chain, naming a star who "
                "played Champions League football in two or three countries unlocks nationality and "
                "position hints safely. In Played With, teammate appearance counts include competitive "
                "European nights alongside domestic fixtures, making long-serving club captains and "
                "continental regulars prime clues. In Passport FC and Club Connect, remembering which "
                "clubs assembled international squads for European title pushes separates casual guesses "
                "from flawless daily streaks.",
            ),
            (
                "Transparent Transfermarkt & Official UEFA Verification",
                "Every Champions League Golden Boot tally, club transfer fee, and iconic starting XI "
                "featured on this hub comes straight from Playmaker's verified Transfermarkt datasets "
                "updated to June 2026, cross-checked with official UEFA match records for {linem_name}. "
                "No numbers are estimated or pulled from outdated wikis: the exact 14 UCL scoring "
                "seasons and {linem_count} historic knockout matches summarized above are the same "
                "verified records powering today's live challenges. Studying those tables helps you "
                "distinguish group-stage bursts from knockout-stage heroes, track permanent European "
                "record fees in euros without loan distortions, and walk into every daily 00:00 UTC "
                "reset ready to protect your streak across all {mode_count} Playmaker modes.",
            ),
        ],
        "editorial_es": [
            (
                "Noches europeas: por qué la trivia de la Champions League es el reto definitivo",
                "La UEFA Champions League reúne a los mejores clubes de todo el continente, convirtiendo "
                "cada puzzle en una prueba completa de memoria futbolística internacional. En las 14 "
                "temporadas verificadas de Transfermarkt archivadas en Playmaker (de 2012/13 a 2025/26), "
                "la tabla de máximos goleadores premia tanto a las leyendas de las eliminatorias como a "
                "los delanteros letales de la fase de grupos. En nuestros datos verificados, {peak_scorer} "
                "ostenta el récord de una edición con {peak_goals} goles para {peak_club} en "
                "{peak_season}, mientras que {latest_scorer} lideró {latest_season} con {latest_goals} "
                "tantos en {latest_club}.",
            ),
            (
                "28 alineaciones históricas de finales y eliminatorias de Champions",
                "Las noches de Champions son la columna vertebral de {linem_name} en Playmaker, con "
                "{linem_count} partidos verificados de la UEFA Champions League, la mayor colección de "
                "cualquier torneo en nuestra base de datos. Desde finales legendarias como {sample_match} "
                "hasta remontadas inolvidables en semifinales, cada reto oculta a seis titulares entre "
                "ambos equipos. Como los entrenadores suelen introducir ajustes tácticos en rondas "
                "europeas, analizar con calma el dibujo táctico, el dorsal y la bandera te dará la clave.",
            ),
            (
                "Trayectorias entre grandes ligas y fichajes récord europeos",
                "Los aspirantes al título europeo se construyen con grandes fichajes internacionales y "
                "estrellas que recorren varias ligas. En nuestro archivo verificado de Transfermarkt "
                "(actualizado a junio de 2026), {top_transfer_player} lidera las operaciones destacadas "
                "de este hub con {top_transfer_fee} para {top_transfer_club} ({top_transfer_year}). "
                "Dominar estos movimientos entre España, Inglaterra, Italia, Alemania y Francia te ayuda "
                "en Destino de Fichaje, Cadena de Jugadores, Jugó Con y Conexión de Clubes.",
            ),
            (
                "Trivia diaria de la Champions League gratis y sin registro",
                "Cada modo de Playmaker se abre al instante en tu navegador sin necesidad de cuenta ni "
                "instalación. Repasa 14 campañas verificadas en Máximos Goleadores, reconstruye los "
                "{linem_count} onces históricos en {linem_name}, acierta los fichajes más caros en Top "
                "Fichajes y recorre carreras europeas en Destino de Fichaje. Todos los retos se renuevan "
                "cada día a las 00:00 UTC con 7 días de archivo y apelación VAR.",
            ),
            (
                "Por qué la experiencia en Champions decide Cadena de Jugadores, Jugó Con y Pasaporte FC",
                "Los clubes aspirantes a la UEFA Champions League fichan talento de todos los "
                "continentes y suelen intercambiar estrellas entre las cinco grandes ligas europeas. "
                "Por eso, tu memoria de la máxima competición continental sirve de puente en los {mode_count} "
                "modos de Playmaker: en Cadena de Jugadores te permite encontrar futbolistas que "
                "conecten varios gigantes europeos; en Jugó Con, los partidos compartidos incluyen "
                "competiciones europeas oficiales; y en Pasaporte FC o Conexión de Clubes recordar "
                "las plantillas internacionales que pelearon por la Orejona marca la diferencia.",
            ),
            (
                "Verificación transparente con Transfermarkt y registros oficiales de la UEFA",
                "Todos los máximos goleadores de Champions, fichajes récord europeos y alineaciones "
                "históricas de esta página se generan directamente desde las bases de datos verificadas "
                "de Transfermarkt actualizadas a junio de 2026 y contrastadas con actas oficiales de la "
                "UEFA para {linem_name}. Las 14 temporadas goleadoras y los {linem_count} partidos clásicos "
                "resumidos arriba son exactamente los mismos registros que impulsan los retos diarios. "
                "Repasar estas tablas antes o después de tu partida diaria te ayuda a distinguir rachas "
                "de fase de grupos frente a eliminatorias decisivas, memorizar cifras de traspasos en "
                "euros sin distorsiones de cesiones y llegar preparado al reinicio diario de las 00:00 "
                "UTC en cualquiera de los {mode_count} modos gratuitos de Playmaker. Además, puedes cambiar "
                "cuando quieras entre español e inglés en la cabecera EN | ES manteniendo intacta tu "
                "racha diaria y el acceso al archivo jugable de 7 días.",
            ),
        ],
        "faqs_en": [
            (
                "How many Champions League matches are in Playmaker's {linem_name} mode?",
                "Playmaker's {linem_name} database contains {linem_count} verified UEFA Champions League finals and iconic knockout matches with full starting XI lineups.",
            ),
            (
                "How many Champions League Top Scorers seasons are verified in Playmaker?",
                "Playmaker archives 14 complete UEFA Champions League top-scorer seasons from 2012/13 through 2025/26, sourced from Transfermarkt and updated to June 2026.",
            ),
            (
                "Who holds the highest single-season goal tally in Playmaker's Champions League archive?",
                "{peak_scorer} holds the highest verified single-season tally in our Champions League dataset with {peak_goals} goals for {peak_club} in {peak_season}.",
            ),
            (
                "Which official sources verify Playmaker's Champions League trivia?",
                "Scoring and transfer records are verified against Transfermarkt (updated to June 2026), while {linem_name} historic match lineups cross-check Transfermarkt with official UEFA records.",
            ),
            (
                "Can I replay past Champions League daily puzzles?",
                "Yes. Every Playmaker game mode includes a 7-day back-in-time archive and resets daily at 00:00 UTC.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántos partidos de la Champions League incluye {linem_name}?",
                "La base de datos de {linem_name} contiene {linem_count} finales y eliminatorias icónicas verificadas de la UEFA Champions League con alineaciones completas.",
            ),
            (
                "¿Cuántas temporadas de goleadores de Champions están verificadas en Playmaker?",
                "Playmaker archiva 14 temporadas completas de máximos goleadores de la UEFA Champions League desde 2012/13 hasta 2025/26, actualizadas a junio de 2026.",
            ),
            (
                "¿Quién tiene el récord de goles en una sola edición en el archivo de Champions?",
                "{peak_scorer} posee la marca más alta verificada en nuestra base de datos de Champions con {peak_goals} goles para {peak_club} en {peak_season}.",
            ),
            (
                "¿Qué fuentes oficiales verifican los datos de Champions League en Playmaker?",
                "Los goles y traspasos provienen de Transfermarkt (actualizados a junio de 2026), y las alineaciones de {linem_name} se contrastan con registros oficiales de la UEFA.",
            ),
            (
                "¿Puedo jugar retos de días anteriores?",
                "Sí. Todos los modos de Playmaker incluyen un archivo jugable de 7 días y se actualizan cada día a las 00:00 UTC.",
            ),
        ],
    },
    {
        "slug": "europa-league",
        "en_path": "/leagues/europa-league/",
        "es_path": "/es/ligas/europa-league/",
        "pt_path": "/pt/ligas/europa-league/",
        "scorers_prefix": "UEFA Europa League",
        "linem_up_comp": "uefa-europa-league",
        "og_image_slug": "league-europa-league",
        "preposition_es": "de la",
        "preposition_pt": "da",
        "transfer_clubs": [
            "Sevilla",
            "Villarreal",
            "Roma",
            "Eintracht Frankfurt",
            "Marseille",
            "Athletic Club",
            "Lazio",
            "Benfica",
            "Porto",
            "Ajax",
            "Sporting CP",
            "Bayer Leverkusen",
        ],
        "name_en": "UEFA Europa League",
        "name_es": "UEFA Europa League",
        "name_pt": "Liga Europa",
        "award_en": "UEL Top Scorer",
        "award_es": "Goleador UEL",
        "award_pt": "Artilheiro da UEL",
        "title_pt": "Jogos de Trivia da Liga Europa (Europa League) | Playmaker",
        "desc_pt": (
            "Jogue grátis quizzes diários da Liga Europa com dados do Transfermarkt: "
            "14 temporadas de artilheiros, contratações recordes e campanhas históricas."
        ),
        "hero_sub_pt": (
            "Jogue grátis desafios diários de trivia da Liga Europa baseados em registros "
            "verificados do Transfermarkt. Sem cadastro."
        ),
        "title_en": "UEFA Europa League Trivia Games & Daily Quizzes | Playmaker",
        "title_es": "Juegos de Trivia de la UEFA Europa League Gratis | Playmaker",
        "desc_en": (
            "Play free UEFA Europa League football trivia backed by Transfermarkt: "
            "140 verified scorer records across 14 seasons, top transfers & a 15-question quiz."
        ),
        "desc_es": (
            "Juega gratis a trivia de la UEFA Europa League con Transfermarkt: "
            "140 registros verificados en 14 temporadas, fichajes récord y quiz de 15 preguntas."
        ),
        "hero_sub_en": (
            "Play free UEFA Europa League football and soccer trivia backed by 140 verified "
            "Transfermarkt scorer records across 14 seasons (2012/13–2025/26). No sign-up required."
        ),
        "hero_sub_es": (
            "Juega gratis a retos de trivia de la UEFA Europa League con 140 registros verificados "
            "de Transfermarkt en 14 temporadas (2012/13–2025/26). Sin registro."
        ),
        "editorial_en": [
            (
                "Thursday Nights: Why UEFA Europa League Trivia Tests Deep European Memory",
                "The UEFA Europa League connects title-winning specialists from Spain, Italy, Germany, "
                "England, France, Portugal, and the Netherlands, turning every trivia board into a "
                "wide-ranging continental test. Across Playmaker's 14 verified Transfermarkt UEL "
                "seasons (140 verified rows from 2012/13 through 2025/26), the scoring charts reward "
                "players who remember both knockout-stage heroes and lethal group-stage forwards. "
                "In our verified dataset, {peak_scorer} sets the single-season benchmark with "
                "{peak_goals} goals for {peak_club} in {peak_season}, while {latest_scorer} led the "
                "{latest_season} scoring race with {latest_goals} goals for {latest_club}.",
            ),
            (
                "Europa League Transfer Specialists and Club Record Signings",
                "Europa League contenders are built on sharp scouting and high-value recruitment across "
                "Europe's top divisions. In our verified Transfermarkt ledger (updated to June 2026 "
                "and excluding loan moves), {top_transfer_player} headlines the Europa League clubs "
                "featured on this hub at {top_transfer_fee} for {top_transfer_club} ({top_transfer_year}). "
                "Perennial UEL heavyweights such as Sevilla, Villarreal, Roma, Eintracht Frankfurt, "
                "Marseille, Athletic Club, Lazio, Benfica, Porto, Ajax, Sporting CP, and Bayer Leverkusen "
                "anchor Playmaker's Top Transfers, Club Connect, and Transfer Destination packs.",
            ),
            (
                "How Group-Stage and Knockout Rules Shape Europa League Top Scorers",
                "Just like the Champions League, Playmaker's UEFA Europa League Top Scorers boards "
                "count goals scored from the group stage or league phase through the final, excluding "
                "preliminary qualifying rounds. Winter transfers can list a forward under the club "
                "where they amassed their Europa League tally—such as Bruno Fernandes with Sporting CP "
                "in 2019/20—making club and nationality context essential when protecting your 6 lives.",
            ),
            (
                "Instant-Play UEFA Europa League Trivia Across 12 Scoped Modes",
                "Every UEFA Europa League pack on Playmaker launches immediately in your browser with "
                "zero sign-up and isolated local progress that keeps your daily global streak untouched. "
                "Drill 14 verified scoring seasons in Top Scorers, reconstruct iconic knockout XIs in "
                "Lin'em Up, test club transfer ledgers in Top Transfers and Club Connect, trace career "
                "moves in Transfer Destination and Player Chain, and tackle Teammates, Played With, "
                "Passport FC, This & That, Anyone But, and More or Less.",
            ),
            (
                "Why Europa League Pedigree Unlocks Crossover Modes",
                "Because UEFA Europa League squads blend rising South American, African, and Nordic "
                "exports with seasoned top-five league veterans, UEL knowledge pays huge dividends across "
                "all {mode_count} Playmaker modes. In Passport FC, clubs like Ajax, Benfica, Porto, "
                "Sevilla, and Eintracht Frankfurt supply rich Tier 3 and Tier 4 nationality unicorns. "
                "In Played With and Teammates, remembering deep knockout runs links dressing-room "
                "partners across multiple leagues.",
            ),
            (
                "Verified Transfermarkt Data Behind Every Europa League Pack",
                "Every Europa League goal tally, permanent transfer fee in Euros (€), and squad "
                "connection on this hub comes directly from Playmaker's verified Transfermarkt datasets "
                "updated to June 2026. Reviewing the 14-season top-scorer archive and club record tables "
                "above before or after your session sharpens your recall for both solo Europa League "
                "packs and 2-player Pass & Play matches.",
            ),
        ],
        "editorial_es": [
            (
                "Noches de jueves: por qué la trivia de la UEFA Europa League exige memoria europea",
                "La UEFA Europa League reúne a especialistas continentales de España, Italia, Alemania, "
                "Inglaterra, Francia, Portugal y Países Bajos, convirtiendo cada tablero en una prueba "
                "completa de fútbol europeo. En las 14 temporadas verificadas de Transfermarkt archivadas "
                "en Playmaker (140 filas verificadas de 2012/13 a 2025/26), la tabla de goleadores premia "
                "tanto a los héroes de eliminatorias como a los artilleros de la fase de grupos. En "
                "nuestros datos verificados, {peak_scorer} marca el récord de una edición con "
                "{peak_goals} goles para {peak_club} en {peak_season}, mientras que {latest_scorer} "
                "lideró {latest_season} con {latest_goals} tantos en {latest_club}.",
            ),
            (
                "Especialistas de la Europa League y fichajes récord de sus clubes",
                "Los aspirantes a la Europa League combinan gran detección de talento e inversiones "
                "estratégicas en las grandes ligas. En nuestro archivo verificado de Transfermarkt "
                "(actualizado a junio de 2026 y sin cesiones), {top_transfer_player} encabeza los "
                "clubes destacados de este hub con {top_transfer_fee} para {top_transfer_club} "
                "({top_transfer_year}). Clubes históricos como Sevilla, Villarreal, Roma, Eintracht "
                "Frankfurt, Marseille, Athletic Club, Lazio, Benfica, Porto, Ajax, Sporting CP y Bayer "
                "Leverkusen vertebran los packs de Top Fichajes, Conexión de Clubes y Destino de Fichaje.",
            ),
            (
                "Claves VAR para los tableros de Máximos Goleadores de la Europa League",
                "Al igual que en la Champions League, los tableros de Máximos Goleadores de la UEFA "
                "Europa League solo computan goles desde la fase de grupos o fase de liga hasta la "
                "final, excluyendo rondas clasificatorias previas. Recuerda que los traspasos de invierno "
                "pueden mostrar al jugador con su club de origen europeo, un detalle clave para cuidar "
                "tus 6 vidas.",
            ),
            (
                "Trivia gratuita de la UEFA Europa League en 12 modos específicos",
                "Cada pack de la UEFA Europa League se abre al instante en tu navegador sin registro y "
                "guarda tu progreso por separado para no alterar tu racha diaria global. Pon a prueba "
                "14 campañas en Máximos Goleadores, reconstruye alineaciones históricas en Once Inicial, "
                "domina fichajes en Top Fichajes y Conexión de Clubes, recorre trayectorias en Destino "
                "de Fichaje y Cadena de Jugadores, y completa retos en Compañeros, Jugó Con, Pasaporte "
                "FC, Esto y Aquello, Cualquiera Menos y Más o Menos.",
            ),
            (
                "Por qué conocer la Europa League te da ventaja en todos los modos",
                "Las plantillas de la UEFA Europa League mezclan talento exportador de Sudamérica, "
                "África y Europa del Este con veteranos de las cinco grandes ligas. En Pasaporte FC, "
                "clubes como Ajax, Benfica, Porto, Sevilla y Eintracht Frankfurt esconden nacionalidades "
                "unicornio decisivas, mientras que en Jugó Con y Compañeros recordar sus eliminatorias "
                "conecta carreras de varios países.",
            ),
            (
                "Datos verificados de Transfermarkt en cada pack de la Europa League",
                "Todos los goles, costes de fichaje en euros (€) y vínculos de plantilla de este hub "
                "proceden directamente de las bases verificadas de Transfermarkt actualizadas a junio "
                "de 2026. Repasar las tablas de las 14 temporadas y los fichajes récord te prepara tanto "
                "para los packs en solitario como para partidas de Pasa y Juega para 2 jugadores.",
            ),
        ],
        "faqs_en": [
            (
                "How many UEFA Europa League Top Scorers seasons are verified in Playmaker?",
                "Playmaker archives 140 verified UEFA Europa League scorer entries across 14 complete seasons from 2012/13 through 2025/26, sourced from Transfermarkt and updated to June 2026.",
            ),
            (
                "Who holds the highest single-season goal tally in Playmaker's Europa League archive?",
                "{peak_scorer} holds the highest verified single-season tally in our UEFA Europa League dataset with {peak_goals} goals for {peak_club} in {peak_season}.",
            ),
            (
                "Do UEFA Europa League packs affect my daily Playmaker streak?",
                "No. Every Europa League pack stores progress separately in your browser so your global 00:00 UTC daily streaks and 7-day archive remain untouched.",
            ),
            (
                "Can I play UEFA Europa League trivia in 2-player Pass & Play?",
                "Yes. Open Pass & Play on any supported mode and select Europa League Pack to challenge a friend on the same device.",
            ),
            (
                "Which official sources verify Playmaker's Europa League records?",
                "All scoring charts, permanent transfer fees in Euros (€), and club-player memberships are grounded in verified Transfermarkt records updated to June 2026.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántas temporadas de goleadores de la UEFA Europa League están verificadas?",
                "Playmaker archiva 140 registros verificados de goleadores de la UEFA Europa League en 14 temporadas completas desde 2012/13 hasta 2025/26, con datos de Transfermarkt actualizados a junio de 2026.",
            ),
            (
                "¿Quién tiene el récord de goles en una sola edición de la Europa League en Playmaker?",
                "{peak_scorer} ostenta la marca más alta verificada en nuestra base de la UEFA Europa League con {peak_goals} goles para {peak_club} en {peak_season}.",
            ),
            (
                "¿Los packs de la UEFA Europa League modifican mi racha diaria global?",
                "No. Cada pack de la Europa League guarda su progreso aparte en tu navegador, manteniendo intactas tus rachas diarias de las 00:00 UTC y tu archivo de 7 días.",
            ),
            (
                "¿Puedo jugar la UEFA Europa League en modo Pasa y Juega para 2 jugadores?",
                "Sí. Abre Pasa y Juega en cualquier modo compatible y elige Pack Europa League para retar a un amigo en el mismo dispositivo.",
            ),
            (
                "¿Qué fuentes verifican los datos de la Europa League en Playmaker?",
                "Todas las tablas de goleadores, traspasos permanentes en euros (€) y vínculos de clubes provienen de registros verificados de Transfermarkt actualizados a junio de 2026.",
            ),
        ],
    },
    {
        "slug": "serie-a",
        "en_path": "/leagues/serie-a/",
        "es_path": "/es/ligas/serie-a/",
        "pt_path": "/pt/ligas/serie-a/",
        "scorers_prefix": "Serie A",
        "linem_up_comp": "serie-a",
        "transfer_clubs": [
            "Juventus",
            "Napoli",
            "Inter",
            "AC Milan",
            "Roma",
        ],
        "name_en": "Serie A",
        "name_es": "Serie A",
        "name_pt": "Serie A",
        "preposition_pt": "da",
        "award_en": "Capocannoniere",
        "award_es": "Capocannoniere",
        "award_pt": "Capocannoniere",
        "title_en": "Serie A Trivia Games & Italian Football Quizzes | Playmaker",
        "title_es": "Juegos de Trivia de la Serie A y Fútbol Italiano | Playmaker",
        "title_pt": "Jogos de Trivia da Serie A e Futebol Italiano | Playmaker",
        "desc_en": (
            "Play free daily Serie A football and soccer trivia backed by Transfermarkt: "
            "14 Capocannoniere seasons, top club signings, and the 2020 Milan derby."
        ),
        "desc_pt": (
            "Jogue grátis quizzes diários da Serie A Italiana com dados do Transfermarkt: "
            "14 temporadas do Capocannoniere, grandes contratações e clássicos históricos."
        ),
        "hero_sub_pt": (
            "Jogue grátis desafios diários de trivia da Serie A Italiana com registros "
            "verificados do Transfermarkt. Sem cadastro."
        ),
        "desc_es": (
            "Juega gratis a quizzes diarios de la Serie A con datos de Transfermarkt: "
            "14 temporadas del Capocannoniere, fichajes récord y el derbi de Milán 2020."
        ),
        "hero_sub_en": (
            "Play free daily Serie A football and soccer quizzes backed by verified Transfermarkt "
            "records across Italy's top flight. No sign-up required."
        ),
        "hero_sub_es": (
            "Juega gratis a retos diarios de trivia de la Serie A respaldados por registros "
            "verificados de Transfermarkt. Sin registro."
        ),
        "editorial_en": [
            (
                "Capocannoniere Legends and Why Serie A Trivia Is Uniquely Rewarding",
                "Italian football has a rich tradition of tactical mastery and ruthless centre-forwards, "
                "making Serie A trivia one of the deepest challenges for daily quiz fans. Across the "
                "14 verified Transfermarkt seasons stored in Playmaker (2012/13 through 2025/26), the "
                "Capocannoniere leaderboard reflects dramatic shifts from Juventus's Scudetto dynasty to "
                "resurgent title runs by Inter, AC Milan, Napoli, and Atalanta. In our verified dataset, "
                "{peak_scorer} shares or holds the peak single-season mark with {peak_goals} goals for "
                "{peak_club} in {peak_season}, while {latest_scorer} topped the {latest_season} table "
                "with {latest_goals} goals for {latest_club}.",
            ),
            (
                "Historic Serie A Club Record Signings and Transfer Pathways",
                "Serie A clubs have executed both record-shattering domestic raids and savvy international "
                "acquisitions over the past three decades. Within Playmaker's Transfermarkt transfer "
                "ledger (updated to June 2026, excluding loans), {top_transfer_player} leads our tracked "
                "Italian club signings at {top_transfer_fee} for {top_transfer_club} ({top_transfer_year}), "
                "alongside headline signings for Napoli, Inter, AC Milan, and Roma. Because Italian clubs "
                "frequently trade stars among rivals—think Juventus, Inter, AC Milan, and Napoli—modes like "
                "Player Chain, This & That, and Transfer Destination reward players who remember exact "
                "domestic switches as well as moves to and from England or Spain.",
            ),
            (
                "The 2020 Milan Derby, Tactical Formations, and {linem_name}",
                "Italian football's tactical heritage shines in Playmaker's {linem_name} mode, where our "
                "verified Serie A archive features the classic {sample_match} match alongside Italian "
                "giants competing across European knockout nights. Recognizing three-at-the-back systems "
                "(3-5-2 and 3-4-2-1) versus classic 4-2-3-1 shapes helps you map wing-backs and mezzalas "
                "immediately when reconstructing hidden starters from shirt numbers and nationality flags.",
            ),
            (
                "Play Free Daily Serie A Football & Soccer Trivia Online",
                "Launch any Serie A trivia challenge on Playmaker in one click with zero sign-up and "
                "zero downloads. Test your recall of 14 verified Capocannoniere seasons in Top Scorers, "
                "name record signings for Italian giants in Top Transfers, trace reverse-chronological "
                "career moves in Transfer Destination, and crack classic starting XIs in {linem_name}. "
                "Every mode resets daily at 00:00 UTC with a 7-day archive and live VAR appeals.",
            ),
            (
                "Why Italian Club Rivalries Make Crossover Trivia Modes So Exciting",
                "Unlike leagues where superstars rarely move directly between title contenders, Serie A "
                "has a decades-long history of elite players representing multiple Italian powerhouses. "
                "Icons who wore the shirts of Juventus, Inter, AC Milan, Roma, and Napoli are goldmines "
                "in This & That, Anyone But, and Player Chain, where a single player can unlock multiple "
                "criteria slots at once. Likewise, Serie A's strong pipeline to South America, the Balkans, "
                "and Northern Europe makes Italian clubs some of the most entertaining anchor teams in "
                "Passport FC when hunting for rare one-player unicorn stamps.",
            ),
            (
                "Grounded in Verified Transfermarkt Italian Football Records",
                "Every Capocannoniere tally, permanent transfer fee, and lineup detail on this Serie A "
                "hub is generated directly from Playmaker's Transfermarkt datasets updated to June 2026. "
                "Top Transfers excludes loans, Transfer Destination covers verified paid permanent senior "
                "transfers (excluding loans and free transfers), and Top Scorers spans 14 complete Serie A campaigns from 2012/14 "
                "through 2025/26. Study the verified records above to strengthen your Calcio memory "
                "before launching today's live daily puzzle. Whether you are recalling veteran Italian "
                "number 9s, blockbuster arrivals in Turin, Milan, and Naples, or classic tactical "
                "shapes in the Derby della Madonnina, verified data keeps every streak fair and accurate.",
            ),
        ],
        "editorial_es": [
            (
                "Leyendas del Capocannoniere y la riqueza de la trivia de la Serie A",
                "El fútbol italiano combina una enorme tradición táctica con delanteros letales, lo que "
                "convierte la trivia de la Serie A en uno de los retos más apasionantes para cualquier "
                "aficionado. En las 14 temporadas verificadas de Transfermarkt presentes en Playmaker "
                "(de 2012/13 a 2025/26), la tabla del Capocannoniere refleja desde la hegemonía de la "
                "Juventus hasta los grandes campeonatos de Inter, AC Milan, Napoli y Atalanta. En "
                "nuestros datos verificados, {peak_scorer} lidera el récord de una campaña con "
                "{peak_goals} goles para {peak_club} en {peak_season}, mientras que {latest_scorer} "
                "encabezó {latest_season} con {latest_goals} tantos en {latest_club}.",
            ),
            (
                "Fichajes récord en Italia y movimientos entre rivales históricos",
                "Los clubes de la Serie A han protagonizado grandes inversiones históricas y traspasos "
                "directos entre rivales directos. En el registro verificado de Transfermarkt incluido en "
                "Playmaker (actualizado a junio de 2026 y sin cesiones), {top_transfer_player} lidera los "
                "fichajes rastreados en Italia con {top_transfer_fee} para {top_transfer_club} "
                "({top_transfer_year}), junto a fichajes icónicos de Napoli, Inter, AC Milan y Roma. "
                "Recordar los intercambios entre Juventus, Inter, Milan y Napoli es una ventaja enorme "
                "en Cadena de Jugadores, Esto y Aquello y Destino de Fichaje.",
            ),
            (
                "El derbi de Milán 2020, sistemas tácticos y {linem_name}",
                "La escuela táctica del Calcio brilla en {linem_name}, donde nuestro archivo verificado "
                "de la Serie A destaca el duelo clásico {sample_match} además de grandes noches "
                "europeas de clubes italianos. Distinguir sistemas de tres centrales (3-5-2) frente a "
                "bloques 4-2-3-1 te ayuda a identificar carrileros e interiores a partir del dorsal y "
                "la nacionalidad.",
            ),
            (
                "Juega gratis a la trivia diaria de la Serie A sin registro",
                "Inicia cualquier reto de la Serie A en Playmaker en un clic y sin crear cuenta. "
                "Pon a prueba tu memoria de 14 temporadas del Capocannoniere en Máximos Goleadores, "
                "adivina los fichajes récord italianos en Top Fichajes, reconstruye carreras en orden "
                "inverso con Destino de Fichaje y resuelve onces históricos en {linem_name}. Todos los "
                "modos se actualizan cada día a las 00:00 UTC con 7 días de archivo y botón VAR.",
            ),
            (
                "Por qué las rivalidades del Calcio brillan en los modos cruzados de Playmaker",
                "A diferencia de otras ligas donde es raro pasar directamente entre rivales directos, "
                "la Serie A cuenta con decenas de grandes figuras que defendieron las camisetas de "
                "Juventus, Inter, AC Milan, Roma y Napoli. Esos perfiles son auténtico oro en Esto y "
                "Aquello, Cualquiera Menos y Cadena de Jugadores, donde un solo nombre puede desbloquear "
                "varias casillas simultáneamente. Además, el histórico vínculo del Calcio con Sudamérica "
                "y los Balcanes convierte a los clubes italianos en anfitriones apasionantes en Pasaporte FC.",
            ),
            (
                "Respaldado por registros verificados de Transfermarkt hasta junio de 2026",
                "Cada marca del Capocannoniere, cada traspaso permanente y cada ficha de partido en este "
                "hub se calcula directamente desde las bases de datos de Transfermarkt actualizadas a "
                "junio de 2026 que alimentan Playmaker. Top Fichajes excluye cesiones, Destino de Fichaje "
                "contempla traspasos sénior permanentes con coste (sin cesiones ni agentes libres), y Máximos Goleadores abarca las 14 "
                "temporadas verificadas de 2012/13 a 2025/26. Consultar estos registros verificados antes "
                "de jugar te permite repasar los grandes arietes del Calcio, comparar las inversiones "
                "históricas de Juventus, Inter, AC Milan, Napoli y Roma en euros y proteger tu racha "
                "diaria con total precisión y transparencia en los {mode_count} modos gratuitos de Playmaker. "
                "Tanto si juegas desde móvil como en ordenador, cada reto se abre sin registro y con "
                "archivo jugable de los últimos 7 días.",
            ),
        ],
        "faqs_en": [
            (
                "How many Serie A seasons are in Playmaker's Top Scorers dataset?",
                "Playmaker's verified Transfermarkt archive includes 14 complete Serie A Capocannoniere seasons from 2012/13 through 2025/26, updated to June 2026.",
            ),
            (
                "Who holds the highest single-season goal tally in Playmaker's Serie A archive?",
                "{peak_scorer} holds the highest verified single-season tally in our Serie A dataset with {peak_goals} goals for {peak_club} in {peak_season}.",
            ),
            (
                "Which Serie A clubs are featured in Playmaker's transfer records?",
                "Playmaker's verified Transfermarkt ledger covers all-time permanent record signings for Juventus, Napoli, Inter, AC Milan, Roma, and dozens of other Italian clubs.",
            ),
            (
                "Is Playmaker's Serie A trivia free to play without an account?",
                "Yes. All {mode_count} daily Playmaker modes are 100% free with zero sign-up required and local streak tracking in your browser.",
            ),
            (
                "Can I switch between English and Spanish on the Serie A hub?",
                "Yes. Click EN | ES in the header to jump directly between /leagues/serie-a/ and /es/ligas/serie-a/.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántas temporadas de la Serie A están en Máximos Goleadores?",
                "El archivo verificado de Transfermarkt en Playmaker incluye 14 temporadas completas del Capocannoniere de la Serie A desde 2012/13 hasta 2025/26, actualizadas a junio de 2026.",
            ),
            (
                "¿Quién tiene el récord de goles en una temporada en nuestro archivo de Serie A?",
                "{peak_scorer} ostenta la mejor marca verificada en una temporada de nuestro archivo de Serie A con {peak_goals} goles para {peak_club} en {peak_season}.",
            ),
            (
                "¿Qué clubes italianos aparecen en los fichajes récord de Playmaker?",
                "El archivo verificado de Transfermarkt cubre los fichajes permanentes récord de Juventus, Napoli, Inter, AC Milan, Roma y muchos otros clubes de la Serie A.",
            ),
            (
                "¿Es gratis jugar a la trivia de la Serie A sin cuenta?",
                "Sí. Los {mode_count} modos diarios de Playmaker son 100% gratuitos, sin registro y guardan tu racha localmente en el navegador.",
            ),
            (
                "¿Puedo cambiar entre español e inglés en el hub de la Serie A?",
                "Sí. Pulsa EN | ES en la cabecera para pasar directamente entre /es/ligas/serie-a/ y /leagues/serie-a/.",
            ),
        ],
    },
    {
        "slug": "bundesliga",
        "en_path": "/leagues/bundesliga/",
        "es_path": "/es/ligas/bundesliga/",
        "pt_path": "/pt/ligas/bundesliga/",
        "scorers_prefix": "Bundesliga",
        "linem_up_comp": "bundesliga",
        "transfer_clubs": [
            "Bayern Munich",
            "RB Leipzig",
            "Wolfsburg",
            "Borussia Dortmund",
            "Bayer Leverkusen",
            "Frankfurt",
        ],
        "name_en": "Bundesliga",
        "name_es": "Bundesliga",
        "name_pt": "Bundesliga",
        "preposition_pt": "da",
        "award_en": "Torjägerkanone",
        "award_es": "Torjägerkanone",
        "award_pt": "Torjägerkanone",
        "title_en": "Bundesliga Trivia & German Football Quizzes | Playmaker",
        "title_es": "Trivia de Bundesliga y Quizzes de Fútbol Alemán | Playmaker",
        "title_pt": "Jogos de Trivia da Bundesliga e Futebol Alemão | Playmaker",
        "desc_en": (
            "Play free daily Bundesliga football and soccer trivia backed by Transfermarkt: "
            "14 Torjägerkanone seasons, club record signings, and Der Klassiker XIs."
        ),
        "desc_pt": (
            "Jogue grátis quizzes diários da Bundesliga com dados do Transfermarkt: "
            "14 temporadas de artilheiros, contratações recordes e escalações do Der Klassiker."
        ),
        "hero_sub_pt": (
            "Jogue grátis desafios diários de trivia da Bundesliga com registros "
            "verificados do Transfermarkt. Sem cadastro."
        ),
        "desc_es": (
            "Juega gratis a quizzes diarios de la Bundesliga con Transfermarkt: 14 temporadas "
            "de la Torjägerkanone, fichajes récord alemanes y Der Klassiker."
        ),
        "hero_sub_en": (
            "Play free daily Bundesliga football and soccer quizzes backed by verified "
            "Transfermarkt records across Germany's top flight. No sign-up required."
        ),
        "hero_sub_es": (
            "Juega gratis a los retos diarios de trivia de la Bundesliga respaldados por "
            "registros verificados de Transfermarkt. Sin registro."
        ),
        "editorial_en": [
            (
                "Torjägerkanone Scoring Feats Across 14 Verified Bundesliga Seasons",
                "Germany's top flight is renowned for high-tempo transitions, packed terraces, and "
                "extraordinary single-season goalscoring streaks. Across the 14 verified Transfermarkt "
                "Bundesliga seasons archived in Playmaker (from 2012/13 through 2025/26), the race for "
                "the Torjägerkanone showcases both relentless dominance in Munich and breakthrough "
                "campaigns from Dortmund, Leverkusen, Leipzig, Frankfurt, and Bremen. In our verified "
                "dataset, {peak_scorer} holds the single-season benchmark with {peak_goals} goals for "
                "{peak_club} in {peak_season}, while {latest_scorer} topped the {latest_season} scoring "
                "table with {latest_goals} goals for {latest_club}. Because Bundesliga clubs play a "
                "34-match schedule rather than 38, hitting 30 or 40 goals represents an elite strike rate "
                "that separates casual fans from daily Top Scorers specialists.",
            ),
            (
                "German Club Record Signings and Smart Bundesliga Recruitment",
                "Unlike leagues driven purely by mega-transfers, Bundesliga clubs combine disciplined "
                "scouting with selective record investments. Within Playmaker's verified Transfermarkt "
                "transfer ledger (updated to June 2026 and excluding loan moves), {top_transfer_player} "
                "headlines our tracked German club signings at {top_transfer_fee} for {top_transfer_club} "
                "({top_transfer_year}), alongside landmark arrivals at RB Leipzig, Wolfsburg, Borussia "
                "Dortmund, Bayer Leverkusen, and Frankfurt. When tackling Top Transfers or Club Connect, "
                "pay close attention to clubs like Dortmund, Leipzig, and Leverkusen, whose record incoming "
                "fees sit in a tightly clustered €30M–€50M band where arrival year hints are decisive.",
            ),
            (
                "Der Klassiker Starting XI Memory in {linem_name}",
                "Playmaker's {linem_name} mode includes {linem_count} verified Bundesliga showdown—"
                "{sample_match}—challenging you to reconstruct six hidden starters across both rivals "
                "using formation slots, shirt numbers, and nationality flags. Historic Der Klassiker "
                "meetings pack international regulars from Germany, Poland, England, Belgium, and "
                "France into a single tactical sheet. Matching squad numbers with wing-back, pivot, "
                "and wide-forward zones lets you unlock hidden starters without burning early hints.",
            ),
            (
                "Why Bundesliga Career Bridges Dominate Crossover Trivia Modes",
                "German football acts as one of the world's premier development bridges into the "
                "Premier League, La Liga, and Serie A. Stars who broke through at Borussia Dortmund, "
                "RB Leipzig, Bayer Leverkusen, Wolfsburg, or Frankfurt routinely appear in Transfer "
                "Destination, Player Chain, Played With, This & That, and Anyone But. Remembering "
                "which Premier League or La Liga icons made an earlier stop in the Bundesliga—or moved "
                "directly between Munich and Dortmund—unlocks multi-club intersections on clue one.",
            ),
            (
                "Passport FC Stamps and International Pipelines in German Football",
                "Bundesliga squads have long blended German core internationals with deep pipelines "
                "from Poland, Austria, Switzerland, France, Japan, Brazil, and the United States. "
                "In Passport FC, Bayern Munich, Borussia Dortmund, and Bayer Leverkusen frequently "
                "reward players who recall both headline superstars and one-player unicorn nationalities "
                "who earned senior Bundesliga minutes since 1990. Pairing domestic German club memory "
                "with international squad history strengthens your streak across all {mode_count} daily modes.",
            ),
            (
                "Verified Transfermarkt Grounding Updated to June 2026",
                "Every Torjägerkanone goal tally, permanent club transfer fee, and starting lineup "
                "displayed on this hub comes directly from the verified Transfermarkt datasets updated "
                "to June 2026 that power Playmaker's daily puzzles. Top Transfers excludes temporary "
                "loans, Transfer Destination traces verified paid permanent senior transfers (excluding loans and free transfers) "
                "in reverse chronological order, and Top Scorers logs official Bundesliga goals across "
                "all 14 archived campaigns from 2012/13 through 2025/26. Studying the verified scoring "
                "champions, club-record investments, and Der Klassiker lineup above before launching "
                "your daily run helps you separate 34-match scoring benchmarks from cup totals and "
                "protect your streak across all {mode_count} modes. Every mode resets daily at 00:00 UTC with "
                "zero sign-up, a 7-day playable archive, and live VAR appeals.",
            ),
        ],
        "editorial_es": [
            (
                "Hazañas de la Torjägerkanone en 14 temporadas verificadas de la Bundesliga",
                "La máxima categoría alemana destaca por su ritmo ofensivo, estadios llenos y rachas "
                "goleadoras históricas. En las 14 temporadas verificadas de Transfermarkt archivadas en "
                "Playmaker (de 2012/13 a 2025/26), la lucha por la Torjägerkanone reúne tanto el "
                "dominio sostenido del Bayern Munich como campañas memorables de Dortmund, Leverkusen, "
                "Leipzig, Frankfurt y Bremen. En nuestra base de datos verificada, {peak_scorer} firma "
                "el techo de una sola temporada con {peak_goals} goles para {peak_club} en "
                "{peak_season}, mientras que {latest_scorer} lideró {latest_season} con {latest_goals} "
                "tantos en {latest_club}. Como la Bundesliga disputa 34 jornadas en lugar de 38, superar "
                "la barrera de los 30 o 40 goles exige una eficacia extraordinaria.",
            ),
            (
                "Fichajes récord de clubes alemanes y trampas del mercado de la Bundesliga",
                "A diferencia de ligas centradas únicamente en traspasos desorbitados, los clubes "
                "alemanes combinan detección temprana de talento con inversiones récord muy selectivas. "
                "En el registro verificado de Transfermarkt incluido en Playmaker (actualizado a junio "
                "de 2026 y sin cesiones), {top_transfer_player} encabeza los fichajes rastreados en "
                "Alemania con {top_transfer_fee} para {top_transfer_club} ({top_transfer_year}), junto "
                "a llegadas históricas en RB Leipzig, Wolfsburg, Borussia Dortmund, Bayer Leverkusen y "
                "Frankfurt. En Top Fichajes y Conexión de Clubes, muchos récords alemanes se concentran "
                "en la franja de 30 a 50 millones de euros, por lo que el año de llegada resulta clave.",
            ),
            (
                "Alineaciones de Der Klassiker y memoria táctica en {linem_name}",
                "El modo {linem_name} de Playmaker incluye {linem_count} duelo verificado de la "
                "Bundesliga —{sample_match}— donde debes reconstruir seis titulares ocultos entre ambos "
                "equipos mediante el esquema táctico, el dorsal y la bandera del país. Los grandes "
                "enfrentamientos entre Bayern Munich y Borussia Dortmund reúnen internacionales de "
                "Alemania, Polonia, Inglaterra, Bélgica y Francia en un mismo once, premiando a quien "
                "cruza bien los dorsales clásicos con cada demarcación del campo.",
            ),
            (
                "Por qué las carreras en la Bundesliga brillan en los modos cruzados",
                "El fútbol alemán funciona como uno de los grandes trampolines hacia la Premier League, "
                "La Liga y la Serie A. Figuras que despegaron en Borussia Dortmund, RB Leipzig, Bayer "
                "Leverkusen, Wolfsburg o Frankfurt aparecen constantemente en Destino de Fichaje, "
                "Cadena de Jugadores, Jugó Con, Esto y Aquello y Cualquiera Menos. Recordar qué "
                "estrellas actuales pasaron por Alemania antes de dar el salto europeo —o cruzaron "
                "directamente entre Múnich y Dortmund— resuelve tableros enteros con muy pocas pistas.",
            ),
            (
                "Sellos de Pasaporte FC y diversidad internacional en Alemania",
                "Las plantillas de la Bundesliga combinan históricamente una sólida base alemana con "
                "talento procedente de Polonia, Austria, Suiza, Francia, Japón, Brasil y Estados "
                "Unidos. En Pasaporte FC, clubes como Bayern Munich, Borussia Dortmund y Bayer "
                "Leverkusen ponen a prueba tu memoria desde selecciones habituales hasta unicornios de "
                "un solo jugador con minutos oficiales desde 1990.",
            ),
            (
                "Respaldado por datos verificados de Transfermarkt hasta junio de 2026",
                "Cada marca de la Torjägerkanone, cada traspaso permanente en euros y cada alineación "
                "de este hub se genera directamente desde las bases de datos de Transfermarkt "
                "actualizadas a junio de 2026 que alimentan Playmaker. Top Fichajes excluye cesiones, "
                "Destino de Fichaje recoge traspasos sénior permanentes con coste (sin cesiones ni agentes libres), y "
                "Máximos Goleadores cubre las 14 temporadas verificadas de 2012/13 a 2025/26. Repasar "
                "las tablas de campeones de goleo, fichajes récord de Bayern Munich, RB Leipzig, "
                "Wolfsburg, Borussia Dortmund, Bayer Leverkusen y Frankfurt y el once de Der Klassiker "
                "te permite llegar preparado al reinicio diario de las 00:00 UTC sin registro, con "
                "7 días de archivo jugable y apelación al VAR en directo.",
            ),
        ],
        "faqs_en": [
            (
                "How many Bundesliga seasons are covered in Playmaker's Top Scorers archive?",
                "Playmaker's verified Transfermarkt archive covers 14 complete Bundesliga seasons from 2012/13 through 2025/26, updated to June 2026.",
            ),
            (
                "Who holds the highest single-season goal tally in Playmaker's Bundesliga archive?",
                "{peak_scorer} holds the highest verified single-season tally in our Bundesliga dataset with {peak_goals} goals for {peak_club} in {peak_season}.",
            ),
            (
                "Which Bundesliga match is featured in Playmaker's {linem_name} mode?",
                "Playmaker's {linem_name} archive includes {linem_count} verified Bundesliga classic: {sample_match}, complete with starting XIs, formations, shirt numbers, and nationalities.",
            ),
            (
                "Which German clubs are included in Playmaker's verified transfer records?",
                "Our verified Transfermarkt ledger tracks all-time permanent record signings for Bayern Munich, RB Leipzig, Wolfsburg, Borussia Dortmund, Bayer Leverkusen, Frankfurt, and other German clubs.",
            ),
            (
                "Do I need an account to play Bundesliga trivia on Playmaker?",
                "No. All {mode_count} daily Playmaker modes are 100% free with zero sign-up, resetting at 00:00 UTC with a 7-day playable archive and local browser streak tracking.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántas temporadas de la Bundesliga cubre Máximos Goleadores en Playmaker?",
                "El archivo verificado de Transfermarkt en Playmaker cubre 14 temporadas completas de la Bundesliga desde 2012/13 hasta 2025/26, actualizadas a junio de 2026.",
            ),
            (
                "¿Quién tiene el récord de goles en una temporada en el archivo de la Bundesliga?",
                "{peak_scorer} posee la mejor marca verificada de una campaña en nuestro archivo de la Bundesliga con {peak_goals} goles para {peak_club} en {peak_season}.",
            ),
            (
                "¿Qué partido de la Bundesliga aparece en {linem_name}?",
                "El archivo de {linem_name} incluye {linem_count} clásico verificado de la Bundesliga: {sample_match}, con onces iniciales completos, formaciones, dorsales y nacionalidades.",
            ),
            (
                "¿Qué clubes alemanes aparecen en los fichajes récord de Playmaker?",
                "Nuestro registro verificado de Transfermarkt incluye los fichajes permanentes récord de Bayern Munich, RB Leipzig, Wolfsburg, Borussia Dortmund, Bayer Leverkusen, Frankfurt y otros clubes alemanes.",
            ),
            (
                "¿Es gratis jugar a la trivia de la Bundesliga sin registro?",
                "Sí. Los {mode_count} modos diarios de Playmaker son 100% gratuitos, sin cuenta, se reinician a las 00:00 UTC y guardan tu racha localmente en el navegador.",
            ),
        ],
    },
    {
        "slug": "ligue-1",
        "en_path": "/leagues/ligue-1/",
        "es_path": "/es/ligas/ligue-1/",
        "pt_path": "/pt/ligas/ligue-1/",
        "scorers_prefix": "Ligue 1",
        "linem_up_comp": "ligue-1",
        "transfer_clubs": [
            "Paris Saint-Germain",
            "AS Monaco",
            "Marseille",
            "Lyon",
            "Rennes",
            "Lille",
        ],
        "name_en": "Ligue 1",
        "name_es": "Ligue 1",
        "name_pt": "Ligue 1",
        "preposition_pt": "da",
        "award_en": "Ligue 1 Top Scorer",
        "award_es": "Máximo Goleador de Ligue 1",
        "award_pt": "Artilheiro da Ligue 1",
        "title_en": "Ligue 1 Trivia Games & French Football Quizzes | Playmaker",
        "title_es": "Trivia de la Ligue 1 y Quizzes de Fútbol Francés | Playmaker",
        "title_pt": "Jogos de Trivia da Ligue 1 e Futebol Francês | Playmaker",
        "desc_en": (
            "Play free daily Ligue 1 football and soccer trivia backed by Transfermarkt: "
            "14 French scoring seasons and record signings for PSG, Monaco, and Lyon."
        ),
        "desc_pt": (
            "Jogue grátis quizzes diários da Ligue 1 com dados do Transfermarkt: "
            "14 temporadas de artilheiros e contratações recordes de PSG, Monaco e Lyon."
        ),
        "hero_sub_pt": (
            "Jogue grátis desafios diários de trivia da Ligue 1 com registros "
            "verificados do Transfermarkt. Sem cadastro."
        ),
        "desc_es": (
            "Juega gratis a quizzes diarios de la Ligue 1 con Transfermarkt: 14 temporadas "
            "de máximos goleadores y fichajes récord de PSG, Monaco, Marseille y Lyon."
        ),
        "hero_sub_en": (
            "Play free daily Ligue 1 football and soccer quizzes backed by verified Transfermarkt "
            "records across France's top division. No sign-up required."
        ),
        "hero_sub_es": (
            "Juega gratis a los retos diarios de trivia de la Ligue 1 respaldados por registros "
            "verificados de Transfermarkt. Sin registro."
        ),
        "editorial_en": [
            (
                "Ligue 1 Goalscoring Dynasties Across 14 Verified Seasons",
                "France's top flight has served as both a showcase for Parisian superstar attacks and "
                "a launchpad for world-class strikers across Lyon, Monaco, Marseille, and Lille. "
                "Across the 14 verified Transfermarkt Ligue 1 seasons archived in Playmaker (from "
                "2012/13 through 2025/26), the golden boot ledger tracks towering tallies from Zlatan "
                "Ibrahimović, Edinson Cavani, and Kylian Mbappé alongside breakthrough campaigns from "
                "Alexandre Lacazette, Wissam Ben Yedder, Mason Greenwood, and Ousmane Dembélé. In our "
                "verified dataset, {peak_scorer} sets the single-season benchmark with {peak_goals} "
                "goals for {peak_club} in {peak_season}, while {latest_scorer} finished atop the "
                "{latest_season} chart with {latest_goals} goals for {latest_club}.",
            ),
            (
                "World-Record PSG Signings and French Club Transfer Ledgers",
                "Ligue 1 owns the single largest transfer fee in football history alongside some of "
                "Europe's sharpest selling and recruiting clubs. Within Playmaker's verified "
                "Transfermarkt transfer ledger (updated to June 2026 and excluding loan moves), "
                "{top_transfer_player} headlines our tracked French club signings at "
                "{top_transfer_fee} for {top_transfer_club} ({top_transfer_year}), followed by record "
                "arrivals at AS Monaco, Marseille, Lyon, Rennes, and Lille. In Top Transfers and Club "
                "Connect, remembering how PSG's blockbuster fees contrast with €25M–€45M club records "
                "across the rest of France helps you narrow down buying clubs immediately.",
            ),
            (
                "Why French Academies Power Transfer Destination and Player Chain",
                "No league exports more elite players to the Premier League, La Liga, Serie A, and "
                "Bundesliga than Ligue 1. Academy graduates and breakout stars from Lyon, Monaco, "
                "Rennes, Lille, and Marseille sit at the center of Playmaker's Transfer Destination "
                "career paths and Player Chain bridges. Tracing a player's reverse-chronological "
                "moves often leads straight back to a formative Ligue 1 spell in northern France, "
                "Brittany, or the Côte d'Azur—making French club recall one of the highest-leverage "
                "skills for protecting a long daily streak.",
            ),
            (
                "Teammate Clues and International Pipelines in Played With & Passport FC",
                "Ligue 1's deep connections to Francophone Africa, Brazil, Argentina, Portugal, and "
                "Belgium make French clubs prime fixtures in Passport FC and Played With. In Passport "
                "FC, Paris Saint-Germain, Lyon, Monaco, and Marseille challenge you to progress from "
                "common French and Brazilian internationals to rare one-player unicorns who made "
                "senior appearances since 1990. In Played With, spotting a Parisian front three or a "
                "classic Lyon or Monaco title core lets you name the mystery player within two clues.",
            ),
            (
                "Instant-Play Daily Ligue 1 Football & Soccer Trivia Without Sign-Up",
                "Every Ligue 1 trivia challenge on Playmaker runs instantly in your browser on "
                "desktop or mobile with zero account walls. Test your memory of 14 verified French "
                "scoring charts in Top Scorers, guess club-record investments in Top Transfers, "
                "reconstruct reverse career timelines in Transfer Destination, and put French "
                "cross-border stars to work in {linem_name}'s European nights, This & That, and Anyone "
                "But. All {mode_count} daily modes reset simultaneously at 00:00 UTC with a 7-day playable "
                "archive and live VAR appeals.",
            ),
            (
                "Transparent Transfermarkt Verification Updated to June 2026",
                "Every Ligue 1 top-scorer figure and permanent club transfer fee published on this "
                "hub comes straight from Playmaker's verified Transfermarkt datasets updated to June "
                "2026. We never fabricate domestic lineup counts or unverified cup totals: Top Scorers "
                "reflects official Ligue 1 league goals across all 14 verified seasons from 2012/14 "
                "through 2025/26, Top Transfers excludes loan spells, and Transfer Destination tracks "
                "verified paid permanent senior transfers (excluding loans and free transfers). Reviewing the verified tables "
                "above sharpens your recall before today's daily run.",
            ),
        ],
        "editorial_es": [
            (
                "Dinastías goleadoras de la Ligue 1 en 14 temporadas verificadas",
                "La máxima categoría francesa combina el poder ofensivo del Paris Saint-Germain con "
                "grandes artilleros surgidos en Lyon, AS Monaco, Marseille y Lille. En las 14 "
                "temporadas verificadas de Transfermarkt archivadas en Playmaker (de 2012/13 a "
                "2025/26), la tabla de máximos goleadores recorre las marcas históricas de Zlatan "
                "Ibrahimović, Edinson Cavani y Kylian Mbappé junto a campañas sobresalientes de "
                "Alexandre Lacazette, Wissam Ben Yedder, Mason Greenwood y Ousmane Dembélé. En "
                "nuestra base de datos verificada, {peak_scorer} establece el récord de una campaña "
                "con {peak_goals} goles para {peak_club} en {peak_season}, mientras que "
                "{latest_scorer} lideró {latest_season} con {latest_goals} tantos en {latest_club}.",
            ),
            (
                "Fichajes récord del PSG y el registro histórico de clubes franceses",
                "La Ligue 1 alberga el traspaso más caro de la historia del fútbol junto a algunos "
                "de los clubes mejor gestionados de Europa en captación y venta de talento. En el "
                "registro verificado de Transfermarkt incluido en Playmaker (actualizado a junio de "
                "2026 y sin cesiones), {top_transfer_player} encabeza las llegadas rastreadas en "
                "Francia con {top_transfer_fee} para {top_transfer_club} ({top_transfer_year}), "
                "seguido por los fichajes récord de AS Monaco, Marseille, Lyon, Rennes y Lille. En "
                "Top Fichajes y Conexión de Clubes, distinguir las cifras astronómicas del PSG de "
                "los récords de 25 a 45 millones del resto de clubes franceses acelera cada deducción.",
            ),
            (
                "Por qué las canteras francesas dominan Destino de Fichaje y Cadena de Jugadores",
                "Ninguna liga exporta más talento de élite hacia la Premier League, La Liga, la "
                "Serie A y la Bundesliga que la Ligue 1. Canteranos y figuras revelación de Lyon, "
                "AS Monaco, Rennes, Lille y Marseille protagonizan a diario Destino de Fichaje y "
                "Cadena de Jugadores. Reconstruir una trayectoria en orden cronológico inverso suele "
                "conducir a una etapa formativa en el fútbol francés, convirtiendo tu memoria de la "
                "Ligue 1 en una ventaja decisiva para mantener viva tu racha.",
            ),
            (
                "Pistas de vestuario y nacionalidades en Jugó Con y Pasaporte FC",
                "El vínculo histórico de la Ligue 1 con el África francófona, Brasil, Argentina, "
                "Portugal y Bélgica convierte a los clubes franceses en protagonistas habituales de "
                "Pasaporte FC y Jugó Con. En Pasaporte FC, Paris Saint-Germain, Lyon, AS Monaco y "
                "Marseille te retan a avanzar desde selecciones frecuentes hasta unicornios de un "
                "solo futbolista desde 1990, mientras que en Jugó Con reconocer un tridente de París "
                "o un bloque campeón de Mónaco o Lyon desbloquea el puzzle en dos pistas.",
            ),
            (
                "Trivia diaria de la Ligue 1 gratis y sin registro",
                "Todos los retos de la Ligue 1 en Playmaker se abren al instante en el navegador "
                "desde móvil u ordenador sin crear cuenta ni descargar aplicaciones. Pon a prueba tu "
                "memoria en 14 campañas verificadas de Máximos Goleadores, acierta los fichajes más "
                "caros en Top Fichajes, recorre carreras en orden inverso en Destino de Fichaje y "
                "aprovecha tu conocimiento del fútbol francés en Esto y Aquello, Cualquiera Menos y "
                "noches europeas de {linem_name}. Los {mode_count} modos se actualizan a las 00:00 UTC con 7 días "
                "de archivo y apelación VAR.",
            ),
            (
                "Verificación transparente de Transfermarkt actualizada a junio de 2026",
                "Cada cifra de máximos goleadores y cada fichaje permanente en euros que aparece en "
                "este hub procede directamente de las bases de datos verificadas de Transfermarkt "
                "usadas por Playmaker hasta junio de 2026. Nunca inventamos cifras ni partidos no "
                "verificados: Máximos Goleadores cubre exclusivamente las 14 temporadas oficiales de "
                "Ligue 1 de 2012/13 a 2025/26, Top Fichajes excluye cesiones y Destino de Fichaje "
                "recoge traspasos sénior permanentes con coste (sin cesiones ni agentes libres). Consultar estas tablas "
                "consolida tu memoria antes de iniciar la partida diaria.",
            ),
        ],
        "faqs_en": [
            (
                "How many Ligue 1 seasons are covered in Playmaker's Top Scorers archive?",
                "Playmaker's verified Transfermarkt archive covers 14 complete Ligue 1 seasons from 2012/13 through 2025/26, updated to June 2026.",
            ),
            (
                "Who holds the highest single-season goal tally in Playmaker's Ligue 1 archive?",
                "{peak_scorer} holds the highest verified single-season tally in our Ligue 1 dataset with {peak_goals} goals for {peak_club} in {peak_season}.",
            ),
            (
                "Who led Ligue 1 scoring in the 2024/25 season?",
                "{latest_scorer} topped the verified {latest_season} Ligue 1 scoring chart with {latest_goals} goals ({latest_club}).",
            ),
            (
                "Which French clubs are included in Playmaker's verified transfer records?",
                "Our verified Transfermarkt ledger tracks all-time permanent record signings for Paris Saint-Germain, AS Monaco, Marseille, Lyon, Rennes, Lille, and more French clubs.",
            ),
            (
                "Is Playmaker's Ligue 1 trivia free to play without an account?",
                "Yes. Every Playmaker mode is 100% free with zero sign-up, daily 00:00 UTC resets, a 7-day playable archive, and local streak saving.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántas temporadas de la Ligue 1 cubre Máximos Goleadores en Playmaker?",
                "El archivo verificado de Transfermarkt en Playmaker cubre 14 temporadas completas de la Ligue 1 desde 2012/13 hasta 2025/26, actualizadas a junio de 2026.",
            ),
            (
                "¿Quién tiene el récord de goles en una temporada en el archivo de la Ligue 1?",
                "{peak_scorer} posee la mejor marca verificada de una temporada en nuestro archivo de la Ligue 1 con {peak_goals} goles para {peak_club} en {peak_season}.",
            ),
            (
                "¿Quién fue el máximo goleador de la Ligue 1 en la temporada 2024/25?",
                "{latest_scorer} lideró la tabla verificada de la Ligue 1 {latest_season} con {latest_goals} goles ({latest_club}).",
            ),
            (
                "¿Qué clubes franceses aparecen en los fichajes récord de Playmaker?",
                "Nuestro registro verificado de Transfermarkt incluye los fichajes permanentes récord de Paris Saint-Germain, AS Monaco, Marseille, Lyon, Rennes, Lille y otros clubes franceses.",
            ),
            (
                "¿Es gratis jugar a la trivia de la Ligue 1 sin registro?",
                "Sí. Todos los modos de Playmaker son 100% gratuitos, sin cuenta, con reinicio diario a las 00:00 UTC y archivo jugable de 7 días.",
            ),
        ],
    },
    {
        "slug": "world-cup",
        "hub_type": "international",
        "en_path": "/leagues/world-cup/",
        "es_path": "/es/ligas/mundial/",
        "pt_path": "/pt/ligas/copa-do-mundo/",
        "scorers_prefix": "FIFA World Cup",
        "linem_up_comp": "fifa-world-cup",
        "excluded_modes": ["club_connect"],
        "transfer_clubs": [],
        "world_cup_nations": [
            "Brazil",
            "France",
            "England",
            "Germany",
            "Argentina",
            "Uruguay",
            "Spain",
            "Italy",
        ],
        "name_en": "World Cup",
        "name_es": "Mundial",
        "name_pt": "Copa do Mundo",
        "preposition_es": "del",
        "preposition_pt": "da",
        "award_en": "World Cup Champion Nations",
        "award_es": "Selecciones Campeonas del Mundo",
        "award_pt": "Seleções Campeãs do Mundo",
        "title_en": "World Cup Trivia Games & International Quizzes | Playmaker",
        "title_es": "Trivia del Mundial de Fútbol y Selecciones | Playmaker",
        "title_pt": "Jogos de Trivia da Copa do Mundo e Seleções | Playmaker",
        "desc_pt": (
            "Jogue grátis quizzes diários da Copa do Mundo com dados do Transfermarkt: "
            "artilheiros históricos, seleções campeãs, Passaporte FC e escalações clássicas."
        ),
        "hero_sub_pt": (
            "Jogue grátis desafios diários de trivia da Copa do Mundo e seleções com dados "
            "verificados do Transfermarkt. Sem cadastro."
        ),
        "desc_en": (
            "Play free daily World Cup and international football trivia backed by Transfermarkt: "
            "all 8 champion nations, 50 FIFA nationalities, and 720 Passport FC stamps."
        ),
        "desc_es": (
            "Juega gratis a quizzes diarios del Mundial con Transfermarkt: las 8 selecciones "
            "campeonas, 50 nacionalidades FIFA y 720 sellos de Pasaporte FC."
        ),
        "hero_sub_en": (
            "Play free daily World Cup and international soccer trivia backed by verified "
            "Transfermarkt nationality records across 50 FIFA nations. No sign-up required."
        ),
        "hero_sub_es": (
            "Juega gratis a retos diarios de trivia del Mundial y selecciones respaldados por "
            "registros verificados de Transfermarkt en 50 nacionalidades FIFA. Sin registro."
        ),
        "editorial_en": [
            (
                "How World Cup Champion Nations Shape Playmaker's International Trivia",
                "Only eight nations in football history have lifted the FIFA World Cup trophy: "
                "Brazil, France, England, Germany, Argentina, Uruguay, Spain, and Italy. Their "
                "players anchor the global transfer market and appear across nearly every daily "
                "board in Playmaker. Grounded strictly in Playmaker's verified Transfermarkt "
                "nationality transfer ledger ({nationality_transfer_rows_count} records across "
                "{nationality_count} FIFA nationalities, updated to June 2026), {top_transfer_player} "
                "holds the all-time global benchmark among World Cup winning nations at "
                "{top_transfer_fee} ({top_transfer_nation}, {top_transfer_year}). Knowing how each "
                "champion nation's record fees stack up gives you an instant edge in nationality-based "
                "Top Transfers boards.",
            ),
            (
                "50 Tracked FIFA Nationalities in Top Transfers",
                "Playmaker's Top Transfers mode goes far beyond club ledgers by rotating through "
                "{nationality_count} verified FIFA nationalities—spanning South American powerhouses, "
                "European champions, African icons, Asian trailblazers, and CONCACAF stars. Across "
                "our {nationality_transfer_rows_count} verified permanent transfer records (excluding "
                "loans and updated to June 2026), spotting national record holders like Neymar for "
                "Brazil, Kylian Mbappé for France, Jude Bellingham for England, Florian Wirtz for "
                "Germany, Enzo Fernández for Argentina, Darwin Núñez for Uruguay, Kepa Arrizabalaga "
                "for Spain, and Mateo Retegui for Italy separates quick wins from blown lives.",
            ),
            (
                "Unlocking Nationality Stamps Across 720 Verified Passport FC Puzzles",
                "Passport FC turns international football geography into a four-tier daily puzzle. "
                "Built from {passport_total_rows} verified club-nationality rows covering "
                "{passport_nation_count} distinct nationalities across {passport_club_count} major "
                "clubs since 1990, each daily board asks you to stamp four progressive difficulty "
                "tiers—Easy, Medium, Hard, and The Unicorn. World Cup champion nations such as "
                "Brazil, France, Spain, and Argentina frequently anchor early stamps, while Uruguay, "
                "Germany, Italy, and England regularly appear across Medium and Hard tiers—and even "
                "occasional one-player unicorns at specific European clubs.",
            ),
            (
                "Tracing International Stars in Transfer Destination and This & That",
                "World Cup winners and national-team regulars rarely spend their entire careers in "
                "a single country. In Transfer Destination, you reconstruct a star international's "
                "senior career in reverse chronological order across verified paid permanent senior "
                "transfers (excluding loans and free transfers)—moving from Premier League or La Liga giants back to boyhood "
                "academies in Buenos Aires, São Paulo, Montevideo, or Paris. Meanwhile, This & That "
                "and Anyone But test dual-criteria intersections between national-team nationalities "
                "and elite European clubs, rewarding fans who connect international squads to club "
                "histories without risking extra lives.",
            ),
            (
                "Free Daily World Cup Soccer Trivia With Zero Sign-Up",
                "Whether you are brushing up on international football history between tournaments "
                "or testing your global squad memory every morning, Playmaker launches every mode "
                "instantly in your browser with zero sign-up or app downloads. Jump straight into "
                "Top Transfers for nationality fee leaderboards, Passport FC for progressive country "
                "stamps, Transfer Destination for reverse career timelines, and This & That for "
                "club-and-nation intersections. All {mode_count} daily modes reset simultaneously at 00:00 UTC, "
                "preserve a 7-day playable archive, and save your streaks locally.",
            ),
            (
                "Strictly Grounded in Verified Transfermarkt Nationality Datasets",
                "Accuracy matters even more in international trivia, where dual nationalities, loan "
                "clauses, and youth caps often create confusion. Every record displayed on this World "
                "Cup hub comes directly from Playmaker's verified Transfermarkt datasets updated to "
                "June 2026: {nationality_transfer_rows_count} permanent nationality transfer entries "
                "across {nationality_count} FIFA nations and {passport_total_rows} verified Passport "
                "FC nationality stamps. We never fabricate tournament-only scorer tables—every number "
                "on this page mirrors the exact live data powering today's Playmaker challenges, "
                "backed by our live VAR appeal button. Reviewing the verified champion-nation transfer "
                "ledger and Passport FC difficulty distribution above prepares you to recognize record "
                "fees in euros, spot rare club-country overlaps, and switch seamlessly between English "
                "and Spanish at any time without losing your daily streak.",
            ),
            (
                "CONMEBOL, Copa America & CONCACAF Stars in Playmaker's Americas Archive",
                "International football trivia spans far beyond Europe. Playmaker's verified "
                "Transfermarkt nationality archive tracks Copa America, CONMEBOL, Copa Libertadores, "
                "and CONCACAF nations across 50 FIFA countries: Brazil (Neymar, €222.0M), Argentina "
                "(Enzo Fernández, €121.0M; Gonzalo Higuaín, €90.0M), Ecuador (Moisés Caicedo, "
                "€116.0M), Uruguay (Darwin Núñez, €85.0M; Luis Suárez, €81.72M), Colombia (Jhon "
                "Durán, €77.0M; James Rodríguez, €75.0M), United States (Christian Pulisic, €64.0M), "
                "Mexico (Hirving Lozano, €50.0M; Edson Álvarez, €38.0M; Raúl Jiménez, €38.0M), "
                "Chile (Alexis Sánchez, €42.5M; Arturo Vidal, €39.25M), and Paraguay (Juan Iturbe, "
                "€24.5M; Miguel Almirón, €24.0M).",
            ),
        ],
        "editorial_es": [
            (
                "Cómo las 8 selecciones campeonas del mundo marcan la trivia internacional",
                "Solo ocho selecciones en toda la historia del fútbol han levantado la Copa del "
                "Mundo de la FIFA: Brasil, Francia, Inglaterra, Alemania, Argentina, Uruguay, España "
                "e Italia. Sus futbolistas lideran el mercado global y protagonizan casi todos los "
                "tableros diarios de Playmaker. Con base estricta en nuestro archivo verificado de "
                "traspasos por nacionalidad de Transfermarkt ({nationality_transfer_rows_count} "
                "registros en {nationality_count} nacionalidades FIFA, actualizados a junio de 2026), "
                "{top_transfer_player} marca el techo histórico entre selecciones campeonas con "
                "{top_transfer_fee} ({top_transfer_nation_es}, {top_transfer_year}). Dominar los "
                "fichajes récord de cada campeona te da ventaja inmediata en Top Fichajes.",
            ),
            (
                "Copa América, CONMEBOL, Copa Libertadores y CONCACAF en Transfermarkt",
                "El fútbol de selecciones en América Latina y CONCACAF ocupa un lugar central en "
                "Playmaker. Desde campeones de Copa América y figuras surgidas de la Copa "
                "Libertadores hasta referentes de CONMEBOL y México, nuestro archivo verificado de "
                "Transfermarkt recoge los traspasos permanentes récord en euros de las grandes "
                "selecciones americanas: Brasil (Neymar, €222.0M; Philippe Coutinho, €135.0M), "
                "Argentina (Enzo Fernández, €121.0M; Gonzalo Higuaín, €90.0M), Ecuador (Moisés "
                "Caicedo, €116.0M), Uruguay (Darwin Núñez, €85.0M; Luis Suárez, €81.72M), Colombia "
                "(Jhon Durán, €77.0M; James Rodríguez, €75.0M), México (Hirving Lozano, €50.0M; "
                "Edson Álvarez, €38.0M; Raúl Jiménez, €38.0M), Chile (Alexis Sánchez, €42.5M; "
                "Arturo Vidal, €39.25M) y Paraguay (Juan Iturbe, €24.5M; Miguel Almirón, €24.0M). "
                "Conocer estos registros verificados te permite resolver tableros de Top Fichajes "
                "y Pasaporte FC sin fallar vidas.",
            ),
            (
                "50 nacionalidades FIFA verificadas en Top Fichajes",
                "El modo Top Fichajes de Playmaker va mucho más allá de los clubes al recorrer "
                "{nationality_count} nacionalidades FIFA verificadas, desde potencias sudamericanas "
                "y europeas hasta referentes de África, Asia y CONCACAF. En nuestros "
                "{nationality_transfer_rows_count} traspasos permanentes verificados (sin cesiones y "
                "actualizados a junio de 2026), recordar récords nacionales como Neymar en Brasil, "
                "Kylian Mbappé en Francia, Jude Bellingham en Inglaterra, Florian Wirtz en Alemania, "
                "Enzo Fernández en Argentina, Darwin Núñez en Uruguay, Kepa Arrizabalaga en España y "
                "Mateo Retegui en Italia marca la diferencia entre ganar o perder vidas.",
            ),
            (
                "Sellos de nacionalidad en 720 registros verificados de Pasaporte FC",
                "Pasaporte FC convierte la geografía del fútbol internacional en un reto progresivo "
                "de cuatro niveles. Construido sobre {passport_total_rows} filas verificadas de "
                "club-nacionalidad que abarcan {passport_nation_count} nacionalidades distintas en "
                "{passport_club_count} grandes clubes desde 1990, cada tablero diario te pide "
                "completar los niveles Fácil, Medio, Difícil y El Unicornio. Selecciones campeonas "
                "como Brasil, Francia, España y Argentina dominan los primeros sellos, mientras que "
                "Uruguay, Alemania, Italia e Inglaterra brillan en niveles intermedios y avanzados.",
            ),
            (
                "Rastrea carreras internacionales en Destino de Fichaje y Esto y Aquello",
                "Los campeones del mundo e internacionales absolutos rara vez pasan toda su carrera "
                "en un solo país. En Destino de Fichaje debes reconstruir en orden cronológico "
                "inverso la trayectoria sénior de una estrella a través de traspasos sénior permanentes "
                "con coste (sin cesiones ni agentes libres), viajando desde gigantes europeos hasta canteras de "
                "Buenos Aires, São Paulo, Montevideo o París. Además, Esto y Aquello y Cualquiera "
                "Menos cruzan nacionalidades con clubes históricos para premiar tu memoria global.",
            ),
            (
                "Trivia diaria del Mundial gratis y sin registro",
                "Tanto si repasas la historia de las selecciones campeonas como si pones a prueba "
                "tu conocimiento internacional cada mañana, Playmaker abre cada modo al instante en "
                "el navegador sin cuentas ni descargas. Entra directamente en Top Fichajes para "
                "rankings por nacionalidad, Pasaporte FC para sellos de países, Destino de Fichaje "
                "para trayectorias inversas y Esto y Aquello para cruces entre club y selección. "
                "Los {mode_count} modos diarios se reinician a las 00:00 UTC con 7 días de archivo y rachas "
                "guardadas en tu navegador.",
            ),
            (
                "Datos verificados de Transfermarkt por nacionalidad hasta junio de 2026",
                "La precisión es esencial en la trivia internacional, donde las dobles "
                "nacionalidades, las opciones de compra y las convocatorias juveniles suelen generar "
                "dudas. Cada registro de este hub del Mundial procede directamente de las bases de "
                "datos verificadas de Transfermarkt actualizadas a junio de 2026: "
                "{nationality_transfer_rows_count} traspasos permanentes en {nationality_count} "
                "selecciones FIFA y {passport_total_rows} sellos verificados de Pasaporte FC en "
                "{passport_club_count} clubes y {passport_nation_count} nacionalidades desde 1990. "
                "Nunca inventamos tablas de goleadores no verificadas: cada cifra refleja exactamente "
                "los datos vivos de Playmaker y cuenta con botón VAR en tiempo real. Repasar las "
                "tablas superiores de traspasos récord de las 8 selecciones campeonas y sus niveles "
                "en Pasaporte FC te ayuda a memorizar cifras exactas en euros, detectar cruces entre "
                "clubes y países y cambiar al instante entre español e inglés sin perder tu racha.",
            ),
        ],
        "faqs_en": [
            (
                "How many FIFA nationalities are tracked in Playmaker's Top Transfers dataset?",
                "Playmaker's verified Transfermarkt nationality transfer archive covers {nationality_count} FIFA nationalities across {nationality_transfer_rows_count} permanent transfer records, updated to June 2026.",
            ),
            (
                "Are all 8 FIFA World Cup winning nations included in Playmaker?",
                "Yes. Brazil, France, England, Germany, Argentina, Uruguay, Spain, and Italy are all featured across Playmaker's nationality transfer leaderboards and Passport FC nationality stamps.",
            ),
            (
                "Who holds the highest verified transfer fee among World Cup champion nations?",
                "{top_transfer_player} ({top_transfer_nation}) holds the highest verified permanent transfer fee in our dataset at {top_transfer_fee} ({top_transfer_year}).",
            ),
            (
                "How does Passport FC test World Cup and international football knowledge?",
                "Passport FC draws from {passport_total_rows} verified club-nationality stamps across {passport_nation_count} nationalities and {passport_club_count} clubs since 1990, progressing from Easy to The Unicorn.",
            ),
            (
                "Can I play Playmaker's World Cup trivia in Spanish as well as English?",
                "Yes. Click EN | ES in the header to switch directly between /leagues/world-cup/ and /es/ligas/mundial/ and play all {mode_count} daily modes in either language.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántas nacionalidades FIFA incluye el archivo de Top Fichajes en Playmaker?",
                "El archivo verificado de Transfermarkt por nacionalidad en Playmaker cubre {nationality_count} nacionalidades FIFA en {nationality_transfer_rows_count} traspasos permanentes, actualizados a junio de 2026.",
            ),
            (
                "¿Están incluidas las 8 selecciones campeonas del Mundial en Playmaker?",
                "Sí. Brasil, Francia, Inglaterra, Alemania, Argentina, Uruguay, España e Italia aparecen tanto en los rankings de traspasos por nacionalidad como en los sellos de Pasaporte FC.",
            ),
            (
                "¿Quién tiene el fichaje verificado más caro entre selecciones campeonas del mundo?",
                "{top_transfer_player} ({top_transfer_nation_es}) registra el traspaso permanente verificado más alto en nuestra base de datos con {top_transfer_fee} ({top_transfer_year}).",
            ),
            (
                "¿Cómo pone a prueba Pasaporte FC el conocimiento de fútbol internacional?",
                "Pasaporte FC utiliza {passport_total_rows} sellos verificados de club y nacionalidad en {passport_nation_count} países y {passport_club_count} clubes desde 1990, desde nivel Fácil hasta El Unicornio.",
            ),
            (
                "¿Puedo cambiar entre español e inglés en el hub del Mundial?",
                "Sí. Pulsa EN | ES en la cabecera para pasar directamente entre /es/ligas/mundial/ y /leagues/world-cup/ y jugar los {mode_count} modos diarios en ambos idiomas.",
            ),
            (
                "¿Incluye Playmaker selecciones de Copa América, CONMEBOL y México?",
                "Sí. Nuestro archivo verificado de Transfermarkt cubre selecciones de CONMEBOL y CONCACAF como Argentina, Brasil, Uruguay, México, Colombia, Ecuador, Chile y Paraguay en Top Fichajes y Pasaporte FC.",
            ),
        ],
    },
]

GUIDE_ROUTES = {
    "guides_index": {
        "en_path": "/guides/",
        "es_path": "/es/guias/",
        "pt_path": "/pt/guias/",
    },
    "football_wordle": {
        "en_path": "/guides/football-wordle-games/",
        "es_path": "/es/guias/juegos-wordle-futbol/",
        "pt_path": "/pt/guias/jogos-wordle-futebol/",
    },
    "how_to_play": {
        "en_path": "/guides/how-to-play/",
        "es_path": "/es/guias/como-jugar/",
        "pt_path": "/pt/guias/como-jogar/",
    },
    "transfer_fact_check": {
        "en_path": "/guides/transfer-trivia-fact-check/",
        "es_path": "/es/guias/verificacion-datos-fichajes/",
        "pt_path": "/pt/guias/verificacao-dados-transferencias/",
    },
    "more_or_less_strategy": {
        "en_path": "/guides/more-or-less-strategy/",
        "es_path": "/es/guias/estrategia-mas-o-menos/",
    },
    "transfer_destination_strategy": {
        "en_path": "/guides/transfer-destination-strategy/",
        "es_path": "/es/guias/estrategia-destino-de-fichaje/",
    },
    "linem_up_strategy": {
        "en_path": "/guides/linem-up-strategy/",
        "es_path": "/es/guias/estrategia-once-inicial/",
    },
    "top_transfers_strategy": {
        "en_path": "/guides/top-transfers-strategy/",
        "es_path": "/es/guias/estrategia-top-fichajes/",
    },
    "club_connect_strategy": {
        "en_path": "/guides/club-connect-strategy/",
        "es_path": "/es/guias/estrategia-conexion-de-clubes/",
    },
    "player_chain_strategy": {
        "en_path": "/guides/player-chain-strategy/",
        "es_path": "/es/guias/estrategia-cadena-de-jugadores/",
    },
    "teammates_strategy": {
        "en_path": "/guides/teammates-strategy/",
        "es_path": "/es/guias/estrategia-companeros/",
    },
    "top_scorers_strategy": {
        "en_path": "/guides/top-scorers-strategy/",
        "es_path": "/es/guias/estrategia-maximos-goleadores/",
    },
    "this_and_that_strategy": {
        "en_path": "/guides/this-and-that-strategy/",
        "es_path": "/es/guias/estrategia-esto-y-aquello/",
    },
    "played_with_strategy": {
        "en_path": "/guides/played-with-strategy/",
        "es_path": "/es/guias/estrategia-jugo-con/",
    },
    "passport_fc_strategy": {
        "en_path": "/guides/passport-fc-strategy/",
        "es_path": "/es/guias/estrategia-pasaporte-fc/",
    },
    "anyone_but_strategy": {
        "en_path": "/guides/anyone-but-strategy/",
        "es_path": "/es/guias/estrategia-cualquiera-menos/",
    },
    "daily_alternatives": {
        "en_path": "/guides/daily-football-trivia-alternatives/",
        "es_path": "/es/guias/alternativas-trivia-futbol-diaria/",
        "pt_path": "/pt/guias/alternativas-trivia-futebol-diaria/",
    },
    "two_player_trivia": {
        "en_path": "/guides/2-player-football-trivia/",
        "es_path": "/es/guias/trivia-futbol-2-jugadores/",
        "pt_path": "/pt/guias/trivia-futebol-2-jogadores/",
    },
    "football_trivia_mistakes": {
        "en_path": "/guides/football-trivia-mistakes/",
        "es_path": "/es/guias/errores-trivia-futbol/",
    },
}

MODE_STRATEGY_TIPS = {
    "top_transfers": {
        "en": "Anchor on the club's marquee eras first, remember fees are tracked in Euros (€) excluding loans, and use the signing-year hint before risking your final life.",
        "es": "Empieza por las grandes etapas de inversión del club, recuerda que los importes están en euros (€) sin cesiones y usa la pista de año antes de arriesgar tu última vida.",
    },
    "transfer_destination": {
        "en": "Work strictly backward from the player's most recent senior club across verified paid permanent transfers (excluding loans and free transfers). Use the transfer year and fee clues to spot intermediate stepping-stone clubs.",
        "es": "Retrocede estrictamente desde el club sénior más reciente por traspasos permanentes con coste verificado (sin cesiones ni agentes libres). Usa las pistas de año e importe para detectar clubes puente intermedios.",
    },
    "top_scorers": {
        "en": "You get 6 lives—start with obvious Golden Boot winners and club penalty-takers, then use nationality hints to unlock mid-table or historic finishers.",
        "es": "Tienes 6 vidas: empieza por ganadores claros de la Bota de Oro y lanzadores de penaltis, y luego usa las pistas de nacionalidad para puestos intermedios.",
    },
    "club_connect": {
        "en": "With only 3 lives, treat card #1 (the cheapest signing) as a league filter rather than a blind guess—look at arrival years and nationalities to spot the exact buying club.",
        "es": "Con solo 3 vidas, usa la primera carta (el fichaje más barato) como filtro de liga y época antes de arriesgar; cruza años de llegada y nacionalidades.",
    },
    "player_chain": {
        "en": "Name safe bridge players who played for the early clubs to unlock nationality and position clues, then fire an instant-win guess as soon as the Mystery Player clicks.",
        "es": "Nombra jugadores puente seguros para desbloquear pistas de nacionalidad y posición, y lanza tu respuesta directa en cuanto identifiques al Jugador Misterioso.",
    },
    "played_with": {
        "en": "Card #1 is the 20th most frequent teammate, so it often points to a short club stint or national team spell—cross-reference club overlap with card #2 (10th) to narrow the era fast.",
        "es": "La primera carta es el 20.º compañero más frecuente y suele señalar una etapa corta o selección; crúzala con la carta #2 (10.º) para acotar la época rápidamente.",
    },
    "passport_fc": {
        "en": "Save your deep club knowledge for Tier 4 (The Unicorn). Breeze through Tiers 1–3 with famous internationals so you arrive at the 1-player nation with all 5 lives intact.",
        "es": "Reserva tus vidas para el nivel 4 (El Unicornio). Supera los niveles 1 a 3 con internacionales muy conocidos para llegar al país único con tus 5 vidas intactas.",
    },
    "this_and_that": {
        "en": "Mentally scan squad eras where both criteria overlapped (such as managers who brought former players to a new club) before checking edge-case legends.",
        "es": "Repasa mentalmente épocas en las que coincidieron ambos criterios (como entrenadores que ficharon a exjugadores) antes de buscar casos menos obvios.",
    },
    "anyone_but": {
        "en": "Look for multi-hit combo players who satisfy two or all three criteria tables at once, and double-check that you never accidentally submit the excluded superstar.",
        "es": "Busca jugadores combo que cumplan dos o tres tablas a la vez y comprueba siempre que nunca envías por error a la estrella excluida del día.",
    },
    "linem_up": {
        "en": "Combine the formation slot, shirt number, and nationality flag first. Iconic starting XIs follow predictable squad numbers (#1 GK, #9 striker, #6/#8 midfield).",
        "es": "Combina primero la posición táctica, el dorsal y la bandera. Los onces clásicos siguen dorsales muy reconocibles (#1 portero, #9 delantero, #6/#8 medios).",
    },
    "teammates": {
        "en": "Match each portrait's era with today's featured star first, sweep the high-value early rounds, and save shared-club hints for Rounds 7–10 when peak market values drop.",
        "es": "Relaciona primero la época del retrato con la estrella del día, supera rápido las primeras rondas de mayor valor de mercado y reserva las pistas de clubes compartidos para las rondas 7 a 10.",
    },
    "more_or_less": {
        "en": "Compare the active stat category carefully on both cards — career appearances are usually much larger than international goals or club assists, and every revealed Challenger becomes the next Anchor.",
        "es": "Fíjate bien en la estadística activa de ambas cartas: los partidos totales suelen superar con claridad a los goles internacionales o asistencias, y cada retador revelado pasa a ser la siguiente base.",
    },
}


def esc(value):
    return html_lib.escape(str(value), quote=False)


def esc_attr(value):
    return html_lib.escape(str(value), quote=True)


def render_scrollable_table_wrapper(table_html, heading_id, extra_classes=""):
    classes = "overflow-x-auto fa-scroll-region"
    extra = extra_classes.strip()
    if extra:
        classes = f"{classes} {extra}"
    return (
        f'            <div class="{esc_attr(classes)}" tabindex="0" role="region" aria-labelledby="{esc_attr(heading_id)}">\n'
        f"{table_html}\n"
        f"            </div>"
    )


def render_table_source_note(source_kind="transfermarkt", lang="en"):
    """Renders a concise localized source attribution line below a data table."""
    is_pt = lang == "pt"
    is_es = lang == "es"
    if source_kind == "playmaker_catalog":
        text = (
            "Fonte: Catálogo oficial de modos de jogo do Playmaker (games.json, atualizado em junho de 2026)."
            if is_pt
            else (
                "Fuente: Catálogo oficial de modos de juego de Playmaker (games.json, actualizado en junio de 2026)."
                if is_es
                else "Source: Playmaker official game mode catalog (games.json, updated June 2026)."
            )
        )
    elif source_kind == "transfermarkt_var":
        text = (
            "Fonte: Banco de dados verificado Transfermarkt, Wikidata e registro de revisão VAR do Playmaker (junho de 2026)."
            if is_pt
            else (
                "Fuente: Base de datos verificada de Transfermarkt, Wikidata y registro de revisión VAR de Playmaker (junio de 2026)."
                if is_es
                else "Source: Transfermarkt verified football database, Wikidata, and Playmaker VAR adjudication log (June 2026)."
            )
        )
    elif source_kind == "transfermarkt_playmaker":
        text = (
            "Fonte: Banco de dados verificado Transfermarkt e catálogo de modos do Playmaker (atualizado em junho de 2026)."
            if is_pt
            else (
                "Fuente: Base de datos verificada de Transfermarkt y catálogo de modos de Playmaker (actualizado en junio de 2026)."
                if is_es
                else "Source: Transfermarkt verified football database and Playmaker mode catalog (updated June 2026)."
            )
        )
    else:
        text = (
            "Fonte: Banco de dados verificado Transfermarkt e registros oficiais de competições (atualizado em junho de 2026)."
            if is_pt
            else (
                "Fuente: Base de datos verificada de Transfermarkt y registros oficiales de competiciones (actualizado en junio de 2026)."
                if is_es
                else "Source: Transfermarkt verified football database and official competition records (updated June 2026)."
            )
        )
    return f'            <p class="font-mono text-xs text-on-surface-variant/80 border-t border-white/5 pt-3" data-table-source="true">{esc(text)}</p>'


def format_eur(amount):
    val = float(amount)
    if val >= 1_000_000:
        m = val / 1_000_000.0
        if abs(m - round(m)) < 0.05:
            return f"€{int(round(m))}M"
        return f"€{m:.1f}M"
    if val >= 1_000:
        return f"€{int(round(val / 1_000.0))}K"
    return f"€{int(round(val))}"


def load_datasets(root_dir):
    with open(os.path.join(root_dir, "games.json"), encoding="utf-8") as f:
        games = [g for g in json.load(f) if g.get("status") != "coming_soon"]

    # 1. Scorers by (league_prefix, season_label)
    scorers_by_league = defaultdict(lambda: defaultdict(dict))
    scorers_csv = os.path.join(root_dir, "daily_scorers_games.csv")
    with open(scorers_csv, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            target = row.get("selected_target", "").strip()
            for cfg in LEAGUE_CONFIGS:
                prefix = cfg.get("scorers_prefix", "")
                if prefix and target.startswith(prefix + " "):
                    season = target[len(prefix) + 1 :].strip()
                    key = (row["player_name"].strip(), row["club_name"].strip(), int(row["goals"]))
                    scorers_by_league[prefix][season][key] = {
                        "player_name": row["player_name"].strip(),
                        "club_name": row["club_name"].strip(),
                        "goals": int(row["goals"]),
                        "appearances": int(row.get("appearances") or 0),
                        "nationality": row.get("nationality", "").strip(),
                    }

    # 2. Transfers by selected_club (deduplicated by player_name + to_club + date)
    transfers_by_club = defaultdict(dict)
    transfers_csv = os.path.join(root_dir, "daily_transfer_games.csv")
    with open(transfers_csv, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            club = row.get("selected_club", "").strip()
            fee = float(row.get("transfer_fee") or 0)
            date_str = row.get("transfer_date", "").strip()
            year = date_str[:4] if len(date_str) >= 4 else ""
            key = (row["player_name"].strip(), club, year)
            if key not in transfers_by_club[club] or fee > transfers_by_club[club][key]["fee"]:
                transfers_by_club[club][key] = {
                    "player_name": row["player_name"].strip(),
                    "from_club": row.get("from_club_name", "").strip(),
                    "to_club": club,
                    "fee": fee,
                    "fee_str": format_eur(fee),
                    "date": date_str,
                    "year": year,
                }

    # 3. Lin'em Up matches by competition_name
    linem_by_comp = defaultdict(list)
    for linem_fname in ("daily_linem_up_games.json", "europa_league_linem_up.json"):
        linem_json = os.path.join(root_dir, "data", linem_fname)
        if os.path.isfile(linem_json):
            with open(linem_json, encoding="utf-8") as f:
                for m in json.load(f):
                    comp = m.get("competition_name", "").strip()
                    linem_by_comp[comp].append(m)

    # 4. Nationality transfers (1,800 rows across 50 FIFA nationalities)
    nat_transfers_by_nation = defaultdict(dict)
    nat_total_rows = 0
    nat_csv = os.path.join(root_dir, "daily_nationality_transfer_games.csv")
    if os.path.exists(nat_csv):
        with open(nat_csv, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                nat_total_rows += 1
                nation = row.get("selected_nationality", "").strip()
                fee = float(row.get("transfer_fee") or 0)
                date_str = row.get("transfer_date", "").strip()
                year = date_str[:4] if len(date_str) >= 4 else ""
                to_club = row.get("to_club_name", "").strip()
                key = (row["player_name"].strip(), to_club, year)
                if (
                    key not in nat_transfers_by_nation[nation]
                    or fee > nat_transfers_by_nation[nation][key]["fee"]
                ):
                    nat_transfers_by_nation[nation][key] = {
                        "nation": nation,
                        "player_name": row["player_name"].strip(),
                        "from_club": row.get("from_club_name", "").strip(),
                        "to_club": to_club,
                        "fee": fee,
                        "fee_str": format_eur(fee),
                        "date": date_str,
                        "year": year,
                    }
    nationality_transfers = {
        "by_nation": nat_transfers_by_nation,
        "total_rows": nat_total_rows,
        "nation_count": len(nat_transfers_by_nation),
    }

    # 5. Passport FC nationality stamp coverage (720 rows across 86 nationalities & 45 clubs)
    passport_by_nation = {}
    passport_total_rows = 0
    passport_all_clubs = set()
    passport_csv = os.path.join(root_dir, "daily_passport_fc_games.csv")
    if os.path.exists(passport_csv):
        with open(passport_csv, encoding="utf-8") as f:
            for row in csv.DictReader(f):
                passport_total_rows += 1
                nation = row.get("nationality", "").strip()
                club = row.get("club", "").strip()
                diff = row.get("difficulty", "").strip()
                if club:
                    passport_all_clubs.add(club)
                if nation not in passport_by_nation:
                    passport_by_nation[nation] = {
                        "nation": nation,
                        "stamps": 0,
                        "clubs": set(),
                        "difficulties": defaultdict(int),
                    }
                entry = passport_by_nation[nation]
                entry["stamps"] += 1
                if club:
                    entry["clubs"].add(club)
                if diff:
                    entry["difficulties"][diff] += 1
    passport_fc = {
        "by_nation": passport_by_nation,
        "total_rows": passport_total_rows,
        "nation_count": len(passport_by_nation),
        "club_count": len(passport_all_clubs),
    }

    return (
        games,
        scorers_by_league,
        transfers_by_club,
        linem_by_comp,
        nationality_transfers,
        passport_fc,
    )


def compute_league_records(
    cfg,
    scorers_by_league,
    transfers_by_club,
    linem_by_comp,
    nationality_transfers=None,
    passport_fc=None,
):
    if cfg.get("hub_type") == "international":
        nat_data = nationality_transfers or {"by_nation": {}, "total_rows": 0, "nation_count": 0}
        pass_data = passport_fc or {
            "by_nation": {},
            "total_rows": 0,
            "nation_count": 0,
            "club_count": 0,
        }

        champion_transfer_rows = []
        for nation in cfg.get("world_cup_nations", []):
            entries = list(nat_data["by_nation"].get(nation, {}).values())
            if not entries:
                continue
            top = max(entries, key=lambda e: e["fee"])
            champion_transfer_rows.append(top)
        champion_transfer_rows.sort(key=lambda e: -e["fee"])

        diff_order = ["Easy", "Medium", "Hard", "The Unicorn"]
        passport_nation_rows = []
        for nation in cfg.get("world_cup_nations", []):
            info = pass_data["by_nation"].get(nation)
            if not info:
                continue
            tiers_en = ", ".join(
                f"{d} ({info['difficulties'][d]})"
                for d in diff_order
                if info["difficulties"].get(d, 0) > 0
            )
            tiers_es = ", ".join(
                f"{translate_passport_tier_es(d)} ({info['difficulties'][d]})"
                for d in diff_order
                if info["difficulties"].get(d, 0) > 0
            )
            tiers_pt = ", ".join(
                f"{translate_passport_tier_pt(d)} ({info['difficulties'][d]})"
                for d in diff_order
                if info["difficulties"].get(d, 0) > 0
            )
            passport_nation_rows.append(
                {
                    "nation": nation,
                    "stamps": info["stamps"],
                    "club_count": len(info["clubs"]),
                    "tiers_en": tiers_en,
                    "tiers_es": tiers_es,
                    "tiers_pt": tiers_pt,
                }
            )
        passport_nation_rows.sort(key=lambda r: (-r["stamps"], r["nation"]))

        top_transfer = (
            champion_transfer_rows[0]
            if champion_transfer_rows
            else {
                "nation": "",
                "player_name": "",
                "from_club": "",
                "to_club": "",
                "fee_str": "",
                "year": "",
            }
        )
        return {
            "is_international": True,
            "season_count": 0,
            "season_rows": [],
            "peak": {"season": "", "scorers": "", "clubs": "", "goals": 0},
            "latest": {"season": "", "scorers": "", "clubs": "", "goals": 0},
            "transfer_rows": [],
            "champion_transfer_rows": champion_transfer_rows,
            "passport_nation_rows": passport_nation_rows,
            "nationality_transfer_rows_count": nat_data["total_rows"],
            "nationality_count": nat_data["nation_count"],
            "passport_total_rows": pass_data["total_rows"],
            "passport_nation_count": pass_data["nation_count"],
            "passport_club_count": pass_data["club_count"],
            "top_transfer": top_transfer,
            "linem_count": 0,
            "linem_matches": [],
            "sample_match": "",
        }

    prefix = cfg["scorers_prefix"]
    season_map = scorers_by_league[prefix]
    season_rows = []
    peak_entry = None

    for season in sorted(season_map.keys(), reverse=True):
        entries = list(season_map[season].values())
        if not entries:
            continue
        max_goals = max(e["goals"] for e in entries)
        leaders = sorted(
            [e for e in entries if e["goals"] == max_goals],
            key=lambda e: e["player_name"],
        )
        names = " & ".join(e["player_name"] for e in leaders)
        clubs_list = []
        for e in leaders:
            if e["club_name"] not in clubs_list:
                clubs_list.append(e["club_name"])
        clubs_str = " / ".join(clubs_list)
        season_rows.append(
            {
                "season": season,
                "scorers": names,
                "clubs": clubs_str,
                "goals": max_goals,
                "leader_entries": leaders,
            }
        )
        if peak_entry is None or max_goals > peak_entry["goals"]:
            peak_entry = {
                "season": season,
                "scorers": names,
                "clubs": clubs_str,
                "goals": max_goals,
            }

    transfer_rows = []
    for club in cfg["transfer_clubs"]:
        club_entries = list(transfers_by_club.get(club, {}).values())
        if not club_entries:
            continue
        top = max(club_entries, key=lambda e: e["fee"])
        transfer_rows.append(top)
    transfer_rows.sort(key=lambda e: -e["fee"])

    matches = sorted(
        linem_by_comp.get(cfg["linem_up_comp"], []),
        key=lambda m: m.get("date", ""),
        reverse=True,
    )

    latest = (
        season_rows[0] if season_rows else {"season": "", "scorers": "", "clubs": "", "goals": 0}
    )
    top_transfer = (
        transfer_rows[0]
        if transfer_rows
        else {"player_name": "", "to_club": "", "fee_str": "", "year": ""}
    )
    sample_match = (
        f"{matches[0]['clash_name']} ({matches[0]['home_club_score']}–{matches[0]['away_club_score']}, {matches[0]['date'][:4]})"
        if matches
        else f"{cfg['name_en']} classics"
    )
    if matches:
        m0 = matches[0]
        home_es = translate_nationality_es(m0.get("home_club_name", ""))
        away_es = translate_nationality_es(m0.get("away_club_name", ""))
        clash_es = f"{home_es} vs {away_es}" if home_es and away_es else m0["clash_name"]
        sample_match_es = (
            f"{clash_es} ({m0['home_club_score']}–{m0['away_club_score']}, {m0['date'][:4]})"
        )
        home_pt = translate_nationality_pt(m0.get("home_club_name", ""))
        away_pt = translate_nationality_pt(m0.get("away_club_name", ""))
        clash_pt = f"{home_pt} x {away_pt}" if home_pt and away_pt else m0["clash_name"]
        sample_match_pt = (
            f"{clash_pt} ({m0['home_club_score']}–{m0['away_club_score']}, {m0['date'][:4]})"
        )
    else:
        sample_match_es = f"clásicos de {cfg['name_es']}"
        sample_match_pt = (
            f"clássicos {cfg.get('preposition_pt', 'da')} {cfg.get('name_pt', cfg['name_en'])}"
        )

    return {
        "is_international": False,
        "season_count": len(season_rows),
        "season_rows": season_rows,
        "peak": peak_entry or latest,
        "latest": latest,
        "transfer_rows": transfer_rows,
        "top_transfer": top_transfer,
        "linem_count": len(matches),
        "linem_matches": matches,
        "sample_match": sample_match,
        "sample_match_es": sample_match_es,
        "sample_match_pt": sample_match_pt,
    }


def _resolve_hub_og_image_url(canonical_path, lang):
    """Returns the localized 1200x630 OG card URL for a hub, guide, trivia, or answers route."""
    norm = str(canonical_path or "").strip().lower()
    lang_code = "pt" if lang == "pt" else ("es" if lang == "es" else "en")
    if norm.startswith(("/leagues/", "/es/ligas/", "/pt/ligas/")):
        category = "leagues"
    elif norm.startswith(("/guides/", "/es/guias/")):
        category = "guides"
    elif norm.startswith(("/trivia/", "/es/trivia/")):
        category = "trivia"
    elif norm.startswith(("/answers/", "/es/respuestas/", "/pt/respostas/")):
        category = "answers"
    elif norm.startswith(("/clubs/", "/es/clubes/", "/pt/clubes/")):
        category = "clubs"
    elif norm.startswith(("/nations/", "/es/selecciones/", "/pt/selecoes/")):
        category = "nations"
    else:
        return f"{SITE_URL}/assets/og/default-{lang_code}.png"
    candidate_rel = os.path.join("assets", "og", f"hub-{category}-{lang_code}.png")
    if os.path.isfile(os.path.join(_ROOT_DIR, candidate_rel)):
        return f"{SITE_URL}/assets/og/hub-{category}-{lang_code}.png"
    return f"{SITE_URL}/assets/og/default-{lang_code}.png"


def render_head(
    lang,
    title,
    description,
    canonical_path,
    en_path,
    es_path,
    asset_prefix,
    jsonld_obj,
    og_type="website",
    compact_jsonld=False,
    extra_stylesheets=(),
    og_image_url=None,
    og_image_alt=None,
    pt_path=None,
):
    from scripts.i18n_locale import get_locale_config, get_locale_dir

    canonical_url = f"{SITE_URL}{canonical_path}"
    en_url = f"{SITE_URL}{en_path}"
    es_url = f"{SITE_URL}{es_path}"
    pt_url = f"{SITE_URL}{pt_path}" if pt_path else None
    locale_cfg = get_locale_config(lang)
    is_pt = locale_cfg["code"] == "pt"
    is_es = locale_cfg["code"] == "es"
    html_lang = locale_cfg["htmlLang"]
    html_dir = get_locale_dir(lang)
    og_locale = locale_cfg["ogLocale"]
    og_locale_alts = []
    if is_pt:
        og_locale_alts = ["en_US", "es_ES"]
    elif is_es:
        og_locale_alts = ["en_US"] + (["pt_BR"] if pt_url else [])
    else:
        og_locale_alts = ["es_ES"] + (["pt_BR"] if pt_url else [])
    og_locale_alt_tags = "\n".join(
        f'    <meta property="og:locale:alternate" content="{loc}"/>' for loc in og_locale_alts
    )
    pt_hreflang_tag = (
        f'\n    <link rel="alternate" hreflang="pt-BR" href="{pt_url}"/>' if pt_url else ""
    )
    resolved_og_image = og_image_url or _resolve_hub_og_image_url(canonical_path, lang)
    resolved_og_alt = og_image_alt or f"Playmaker — {title.replace(' | Playmaker', '')}"
    if compact_jsonld:
        indented_ld = json.dumps(jsonld_obj, ensure_ascii=False, separators=(",", ":"))
    else:
        jsonld_str = json.dumps(jsonld_obj, indent=2, ensure_ascii=False)
        indented_ld = "\n".join("    " + line if line else "" for line in jsonld_str.splitlines())

    manifest_rel = locale_cfg.get("manifestPath", "/manifest.json").lstrip("/")
    manifest_href = f"{asset_prefix}{manifest_rel}"
    from fetch_daily import get_static_footy_shell_chunks

    extra_css_links = "".join(
        f'\n    <link rel="stylesheet" href="{href}"/>' for href in extra_stylesheets
    )
    shell_preload_links = "".join(
        f'\n    <link rel="modulepreload" href="{asset_prefix}games/chunks/{chunk}"/>'
        for chunk in get_static_footy_shell_chunks(_ROOT_DIR)
    )
    return f"""<!DOCTYPE html>
<html lang="{html_lang}" dir="{html_dir}">
<head>
    <meta charset="utf-8"/>
    <meta content="width=device-width, initial-scale=1.0" name="viewport"/>
    <title>{esc(title)}</title>
    <meta name="description" content="{esc_attr(description)}"/>
    <meta name="robots" content="index, follow, max-snippet:-1, max-image-preview:large, max-video-preview:-1"/>
    <link rel="canonical" href="{canonical_url}"/>
    <link rel="alternate" hreflang="en" href="{en_url}"/>
    <link rel="alternate" hreflang="es" href="{es_url}"/>{pt_hreflang_tag}
    <link rel="alternate" hreflang="x-default" href="{en_url}"/>

    <link rel="manifest" href="{manifest_href}"/>
    <meta name="theme-color" content="#f8fafc"/>
    <link rel="shortcut icon" href="{asset_prefix}favicon.ico"/>
    <link rel="icon" type="image/x-icon" href="{asset_prefix}favicon.ico"/>
    <link rel="icon" type="image/png" sizes="32x32" href="{asset_prefix}assets/favicon-32.png"/>
    <link rel="icon" type="image/png" sizes="192x192" href="{asset_prefix}assets/favicon-192.png"/>
    <link rel="icon" type="image/png" sizes="512x512" href="{asset_prefix}assets/favicon.png"/>
    <link rel="apple-touch-icon" sizes="180x180" href="{asset_prefix}assets/apple-touch-icon.png"/>

    <meta property="og:site_name" content="Playmaker"/>
    <meta property="og:title" content="{esc_attr(title)}"/>
    <meta property="og:description" content="{esc_attr(description)}"/>
    <meta property="og:url" content="{canonical_url}"/>
    <meta property="og:image" content="{resolved_og_image}"/>
    <meta property="og:image:secure_url" content="{resolved_og_image}"/>
    <meta property="og:image:type" content="image/png"/>
    <meta property="og:image:width" content="1200"/>
    <meta property="og:image:height" content="630"/>
    <meta property="og:image:alt" content="{esc_attr(resolved_og_alt)}"/>
    <meta property="og:type" content="{og_type}"/>
    <meta property="og:locale" content="{og_locale}"/>
{og_locale_alt_tags}
    <meta name="twitter:card" content="summary_large_image"/>
    <meta name="twitter:title" content="{esc_attr(title)}"/>
    <meta name="twitter:description" content="{esc_attr(description)}"/>
    <meta name="twitter:image" content="{resolved_og_image}"/>
    <meta name="twitter:image:alt" content="{esc_attr(resolved_og_alt)}"/>

    {render_inline_consent_init_tag()}
    <script async src="https://www.googletagmanager.com/gtag/js?id=G-8BC1041NX3"></script>

    <link rel="preload" as="font" type="font/woff2" crossorigin href="{asset_prefix}games/fonts/barlow-condensed-700-italic.woff2?v={ASSET_VERSION}"/>
    <link rel="preload" as="font" type="font/woff2" crossorigin href="{asset_prefix}games/fonts/barlow-condensed-700.woff2?v={ASSET_VERSION}"/>
    <link rel="preload" as="font" type="font/woff2" crossorigin href="{asset_prefix}games/fonts/plus-jakarta-sans-400.woff2?v={ASSET_VERSION}"/>
    <link rel="preload" as="font" type="font/woff2" crossorigin href="{asset_prefix}games/fonts/plus-jakarta-sans-700.woff2?v={ASSET_VERSION}"/>
    <link rel="stylesheet" href="{asset_prefix}games/tailwind.min.css?v={ASSET_VERSION}"/>
    <link rel="stylesheet" href="{asset_prefix}games/footy-ui.min.css?v={ASSET_VERSION}"/>{shell_preload_links}
    <link rel="stylesheet" href="{asset_prefix}games/footy-ui-deferred.min.css?v={ASSET_VERSION}" media="print" onload="this.media='all'"/>
    <noscript>
        <link rel="stylesheet" href="{asset_prefix}games/footy-ui-deferred.min.css?v={ASSET_VERSION}"/>
    </noscript>{extra_css_links}
    <style>
        :root {{
            --fa-accent-rgb: 16,185,129;
            --fa-text-glow-blur: 18px;
            --fa-text-glow-color: rgba(16,185,129,0.45);
        }}
        .hub-hero-glow {{
            background-image:
                radial-gradient(ellipse 80% 45% at 50% -10%, rgba(16,185,129,0.09), transparent),
                radial-gradient(circle, rgba(16, 185, 129, 0.018) 1px, transparent 1px);
            background-size: 100% 100%, 24px 24px;
        }}
    </style>
    <script type="application/ld+json">
{indented_ld}
    </script>
</head>"""


def render_header(lang, asset_prefix, en_path, es_path, pt_path=None):
    is_es = lang == "es"
    is_pt = lang == "pt"
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    badge_text = "ARCADE DIÁRIO" if is_pt else ("ARCADE DIARIO" if is_es else "DAILY ARCADE")
    active_cls = "px-2 py-0.5 rounded transition-all bg-accent/20 text-accent font-bold shadow-sm"
    idle_cls = "px-2 py-0.5 rounded transition-all text-on-surface-variant hover:text-white"
    en_cls = active_cls if (not is_es and not is_pt) else idle_cls
    es_cls = active_cls if is_es else idle_cls
    pt_cls = active_cls if is_pt else idle_cls
    en_title = (
        "Mudar para Inglês" if is_pt else ("Cambiar a Inglés" if is_es else "Switch to English")
    )
    es_title = (
        "Mudar para Espanhol" if is_pt else ("Cambiar a Español" if is_es else "Switch to Spanish")
    )
    pt_title = (
        "Mudar para Português"
        if is_pt
        else ("Cambiar a Portugués" if is_es else "Switch to Portuguese")
    )
    from scripts.i18n_locale import get_locale_dir

    en_dir = get_locale_dir("en")
    es_dir = get_locale_dir("es")
    pt_dir = get_locale_dir("pt")
    en_label = "EN" if (not is_es and not is_pt) else '<span lang="en">EN</span>'
    es_label = "ES" if is_es else '<span lang="es">ES</span>'
    pt_label = "PT" if is_pt else '<span lang="pt-BR">PT</span>'
    pt_part = (
        f'\n                <span class="text-white/20 text-[10px] select-none">|</span>\n'
        f'                <a href="{pt_path}" onclick="if(typeof FootyI18n!==\'undefined\')FootyI18n.setLang(\'pt\')" class="{pt_cls}" title="{pt_title}" hreflang="pt-BR" dir="{pt_dir}">{pt_label}</a>'
        if pt_path
        else ""
    )
    ig_aria = (
        "Playmaker no Instagram"
        if is_pt
        else ("Playmaker en Instagram" if is_es else "Playmaker on Instagram")
    )
    tt_aria = (
        "Playmaker no TikTok"
        if is_pt
        else ("Playmaker en TikTok" if is_es else "Playmaker on TikTok")
    )
    yt_aria = (
        "Playmaker no YouTube"
        if is_pt
        else ("Playmaker en YouTube" if is_es else "Playmaker on YouTube")
    )
    home_aria = (
        "Início do PLAYMAKER" if is_pt else ("Inicio de PLAYMAKER" if is_es else "PLAYMAKER Home")
    )

    return f"""    <header class="fixed top-0 w-full z-50 bg-background/80 backdrop-blur-xl border-b border-white/5 h-16 flex items-center justify-between px-4 sm:px-6 shadow-[0_4px_30px_rgba(0,0,0,0.8)]">
        <a href="{home_href}" class="flex items-center group" aria-label="{home_aria}">
            <img src="{asset_prefix}assets/playmaker_header_logo.png" alt="PLAYMAKER" width="465" height="127" loading="eager" class="h-8 md:h-9 w-auto object-contain transition-transform group-hover:scale-105"/>
        </a>
        <div class="flex items-center gap-3 sm:gap-4">
            <div id="lang-switcher" class="flex items-center bg-white/5 border border-white/10 rounded-lg p-0.5 font-mono text-xs select-none">
                <a href="{en_path}" onclick="if(typeof FootyI18n!=='undefined')FootyI18n.setLang('en')" class="{en_cls}" title="{en_title}" hreflang="en" dir="{en_dir}">{en_label}</a>
                <span class="text-white/20 text-[10px] select-none">|</span>
                <a href="{es_path}" onclick="if(typeof FootyI18n!=='undefined')FootyI18n.setLang('es')" class="{es_cls}" title="{es_title}" hreflang="es" dir="{es_dir}">{es_label}</a>{pt_part}
            </div>
            <div class="hidden sm:flex items-center gap-1.5 text-on-surface-variant">
                <a href="https://www.instagram.com/playmaker.best1" target="_blank" rel="noopener noreferrer" class="hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5" aria-label="{ig_aria}" title="Instagram">
                    <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/></svg>
                </a>
                <a href="https://www.tiktok.com/@playmaker.best" target="_blank" rel="noopener noreferrer" class="hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5" aria-label="{tt_aria}" title="TikTok">
                    <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64c.298-.002.595.042.88.13V9.4a6.33 6.33 0 0 0-1-.08A6.34 6.34 0 0 0 3 15.66a6.34 6.34 0 0 0 10.82 4.49 6.27 6.27 0 0 0 1.87-4.49V8.69a8.18 8.18 0 0 0 4.9 1.6V6.84a4.85 4.85 0 0 1-1-.15z"/></svg>
                </a>
                <a href="https://www.youtube.com/@best.playmaker" target="_blank" rel="noopener noreferrer" class="hover:text-accent transition-colors p-1.5 rounded-lg hover:bg-white/5" aria-label="{yt_aria}" title="YouTube">
                    <svg class="w-4 h-4 fill-current" viewBox="0 0 24 24" aria-hidden="true"><path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/></svg>
                </a>
            </div>
            <a href="{home_href}" class="hidden sm:inline-flex items-center font-mono text-xs bg-primary-container/10 border border-primary-container/30 text-primary-container px-3 py-1.5 rounded-full uppercase tracking-widest hover:bg-primary-container/20 transition-colors">{badge_text}</a>
        </div>
    </header>"""


def render_footer(lang, asset_prefix, extra_scripts=None):
    is_es = lang == "es"
    is_pt = lang == "pt"
    if is_pt:
        rights = "PLAYMAKER &copy; 2026. TODOS OS DIREITOS RESERVADOS."
    elif is_es:
        rights = "PLAYMAKER &copy; 2026. TODOS LOS DERECHOS RESERVADOS."
    else:
        rights = "PLAYMAKER &copy; 2026. ALL RIGHTS RESERVED."

    unified_nav_html = render_unified_footer_nav(
        lang=lang,
        page_context="hub",
        indent="        ",
    )

    extra_script_tags = ""
    if extra_scripts:
        extra_script_tags = "\n" + "\n".join(
            f'    <script defer src="{asset_prefix}{script}?v={ASSET_VERSION}"></script>'
            for script in extra_scripts
        )

    i18n_bundle = (
        "footy-i18n-shell.pt.min.js"
        if is_pt
        else ("footy-i18n-shell.es.min.js" if is_es else "footy-i18n-shell.en.min.js")
    )

    return f"""    <footer class="mt-20 border-t border-white/5 pt-10 text-center text-xs text-on-surface-variant pb-12 font-mono space-y-4 px-4">
        <div>{rights}</div>
{unified_nav_html}
    </footer>
    <script defer src="{asset_prefix}games/{i18n_bundle}?v={ASSET_VERSION}"></script>
    <script type="module" src="{asset_prefix}games/footy-shell.min.js?v={ASSET_VERSION}"></script>{extra_script_tags}
</body>
</html>"""


def render_mode_pills_html(
    games,
    game_prefix,
    lang,
    query_suffix="",
    label_suffix="",
    nofollow=False,
):
    """Renders the shared mode pill card grid for SEO hubs and editorial guides."""
    is_es = lang == "es"
    rel_attr = ' rel="nofollow"' if nofollow else ""
    return "\n".join(
        f"""                <a href="{game_prefix}{g["id"]}.html{query_suffix}"{rel_attr} class="glass-card rounded-xl px-4 py-3 flex items-center justify-between gap-3 border border-white/10 hover:border-white/25 transition-colors">
                    <div class="min-w-0">
                        <span class="block font-headline text-lg italic uppercase truncate fa-accent-{accent_hue_from_hex(g.get("accentHex", "#10b981"))}">{esc(g["name_es"] if is_es else g["name"])}</span>
                        <span class="block font-mono text-[11px] text-on-surface-variant">{esc(format_lives_label(g, lang=lang))}{label_suffix}</span>
                    </div>
                    <span class="material-symbols-outlined text-[18px] shrink-0 fa-accent-{accent_hue_from_hex(g.get("accentHex", "#10b981"))}" aria-hidden="true">arrow_forward</span>
                </a>"""
        for g in games
    )


def render_faq_details_html(faqs):
    """Renders the shared FAQ accordion details list for SEO hubs and editorial guides."""
    return "\n".join(
        f"""                <details class="glass-card rounded-xl px-4 py-1.5 group">
                    <summary class="min-h-[44px] flex items-center font-title text-sm font-bold text-on-background cursor-pointer group-open:text-accent transition-colors">{esc(q)}</summary>
                    <div class="mt-2 pb-2.5 text-on-surface-variant text-sm leading-relaxed"><p>{esc(a)}</p></div>
                </details>"""
        for q, a in faqs
    )


def render_hub_page_shell(
    lang,
    title,
    description,
    canonical_path,
    en_path,
    es_path,
    asset_prefix,
    jsonld_obj,
    main_html,
    og_type="website",
    og_image_url=None,
    og_image_alt=None,
    pt_path=None,
    extra_scripts=None,
    extra_stylesheets=None,
    main_class="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-28 pb-12 space-y-12",
    main_attrs="",
    body_class="bg-background text-on-background font-body hub-hero-glow min-h-screen flex flex-col",
):
    """Wraps render_head, render_header, <body>/<main>, and render_footer for static hubs."""
    head_html = render_head(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        og_type=og_type,
        og_image_url=og_image_url,
        og_image_alt=og_image_alt,
        pt_path=pt_path,
        extra_stylesheets=extra_stylesheets or (),
    )
    header_html = render_header(lang, asset_prefix, en_path, es_path, pt_path=pt_path)
    footer_html = render_footer(lang, asset_prefix, extra_scripts=extra_scripts)
    attrs_suffix = f" {main_attrs.strip()}" if main_attrs and main_attrs.strip() else ""
    return f"""{head_html}
<body class="{body_class}">
{header_html}
    <main class="{main_class}"{attrs_suffix}>
{main_html}
    </main>
{footer_html}
"""


def _format_mode_list(names, is_es=False):
    if not names:
        return ""
    if len(names) == 1:
        return names[0]
    conj = "y" if is_es else "and"
    if is_es:
        return f"{', '.join(names[:-1])} {conj} {names[-1]}"
    return f"{', '.join(names[:-1])}, {conj} {names[-1]}"


def _load_live_games_fallback():
    with open(os.path.join(_ROOT_DIR, "games.json"), encoding="utf-8") as f:
        return [g for g in json.load(f) if g.get("status") != "coming_soon"]


def _get_league_pack_total(league_slug, game_id):
    pack_path = os.path.join(_ROOT_DIR, "games", "league-packs", league_slug, game_id, "index.json")
    if not os.path.isfile(pack_path):
        pack_path = os.path.join(_ROOT_DIR, "games", "league-packs", league_slug, f"{game_id}.json")
    if not os.path.isfile(pack_path):
        return 0
    try:
        with open(pack_path, encoding="utf-8") as f:
            pack = json.load(f)
        count = pack.get("count")
        if isinstance(count, int) and count > 0:
            return count
        puzzles = pack.get("puzzles")
        return len(puzzles) if isinstance(puzzles, list) else 0
    except Exception:
        return 0


def get_league_pack_summary():
    """Return (league_count, total_packs, packs_by_slug) derived from LEAGUE_CONFIGS and LATAM_LEAGUE_CONFIGS."""
    from scripts import build_league_packs

    all_configs = [*LEAGUE_CONFIGS, *LATAM_LEAGUE_CONFIGS]
    packs_by_slug = {}
    total_packs = 0
    for cfg in all_configs:
        slug = cfg["slug"]
        modes = (
            build_league_packs.INTERNATIONAL_MODES
            if slug == "world-cup"
            else build_league_packs.DOMESTIC_MODES
        )
        count = sum(1 for mode_id in modes if _get_league_pack_total(slug, mode_id) > 0)
        packs_by_slug[slug] = count
        total_packs += count
    return len(all_configs), total_packs, packs_by_slug


def _build_pt_league_editorial_and_faqs(cfg, records, fmt_ctx):
    league_name = cfg.get("name_pt", cfg["name_en"])
    prep = cfg.get("preposition_pt", "da")
    award = cfg.get("award_pt", cfg["award_en"])
    if records.get("is_international"):
        editorial = [
            (
                f"Como funciona o Modo Liga da {league_name} em Português",
                (
                    f"O hub da {league_name} no Playmaker reúne desafios dedicados de trivia de futebol "
                    f"internacional em português do Brasil, cobrindo {fmt_ctx['nationality_count']} "
                    f"nacionalidades FIFA, {fmt_ctx['nationality_transfer_rows_count']} transferências "
                    f"permanentes verificadas e {fmt_ctx['passport_total_rows']} carimbos do Passaporte FC "
                    f"distribuídos por {fmt_ctx['passport_club_count']} clubes desde 1990. Em vez de limitar "
                    "o jogador a um único desafio diário, o Modo Liga desbloqueia pacotes temáticos que "
                    "permitem treinar memória de Copas do Mundo, artilheiros históricos, carreiras de "
                    "seleções campeãs e escalações icônicas de grandes finais diretamente no navegador, "
                    "100% grátis e sem exigir cadastro ou aplicativo."
                ),
            ),
            (
                "Transferências Recorde das Oito Seleções Campeãs do Mundo",
                (
                    "As oito seleções campeãs mundiais — Brasil, Alemanha, Itália, Argentina, França, "
                    "Uruguai, Inglaterra e Espanha — concentram as maiores negociações da história do "
                    f"futebol mundial. Na base permanente verificada do Transfermarkt no Playmaker "
                    "(atualizada até junho de 2026, com valores padronizados em euros e sem empréstimos), "
                    f"o topo desse ranking pertence a {fmt_ctx['top_transfer_player']} "
                    f"({fmt_ctx['top_transfer_nation_pt']}), contratado pelo {fmt_ctx['top_transfer_club']} "
                    f"por {fmt_ctx['top_transfer_fee']} em {fmt_ctx['top_transfer_year']}. Estudar a tabela "
                    "verificada acima ajuda você a identificar rapidamente clubes compradores, valores "
                    "recordes por nacionalidade e janelas decisivas nos modos Maiores Transferências, "
                    "Destino da Transferência e Mais ou Menos."
                ),
            ),
            (
                "Passaporte FC, Escalações Clássicas e Estratégia para Subir no Ranking",
                (
                    f"No modo Passaporte FC, os {fmt_ctx['passport_total_rows']} carimbos verificados "
                    f"em {fmt_ctx['passport_club_count']} clubes exigem conectar nacionalidades campeãs "
                    "a passagens reais por clubes europeus e sul-americanos desde 1990. Já em "
                    f"{fmt_ctx['linem_name']}, reconstruir times titulares de partidas marcantes da "
                    f"{league_name} testa sua memória tática posição por posição, do goleiro ao "
                    "centroavante. Para melhorar seu aproveitamento, combine os dados das tabelas acima "
                    "com o quiz interativo de 15 perguntas abaixo: cada explicação traz o clube, o ano "
                    "e o valor exato conferidos no Transfermarkt e no Wikidata."
                ),
            ),
            (
                "Jogue Solo, em 2P Passar e Jogar ou Desafie Amigos Online",
                (
                    "Todos os pacotes deste hub suportam alternância imediata entre o modo Solo e o "
                    "modo 2P Passar e Jogar no mesmo celular ou computador, com escolha de vidas, "
                    "cronômetro opcional por turno e placar de série entre amigos. Seu progresso nos "
                    "desafios concluídos fica salvo localmente no navegador com total privacidade, sem "
                    "afetar sua sequência nos 12 modos diários que renovam todos os dias às 00:00 UTC "
                    "(21h no horário de Brasília). Quando bater dúvida sobre algum registro em modos de "
                    "resposta aberta, utilize o botão Consultar VAR para auditar instantaneamente o "
                    "histórico oficial do jogador contra o banco verificado do Playmaker."
                ),
            ),
            (
                "Cobertura Verificada até Junho de 2026 e Navegação entre Competições",
                (
                    "Cada número exibido neste hub da Copa do Mundo passa por auditoria automatizada "
                    "sobre nossos arquivos de transferências por nacionalidade, carimbos do Passaporte FC "
                    "e súmulas oficiais de partidas históricas. Depois de concluir o quiz interativo de "
                    "15 perguntas e os pacotes da Copa do Mundo, você pode continuar explorando o catálogo "
                    "em português pelos hubs da Liga dos Campeões, Premier League, La Liga, Brasileirão "
                    "Série A, Copa Libertadores, Seleção Brasileira e Seleção de Portugal — tudo integrado "
                    "na mesma interface rápida estilo Wordle de futebol."
                ),
            ),
            (
                "Dicas Práticas para Acertar Mais Rápido nos Desafios da Copa do Mundo",
                (
                    "Uma estratégia eficiente para pontuar alto nos pacotes da Copa do Mundo é organizar "
                    "sua memória por geração e por liga europeia de destino: lembrar em qual clube da "
                    "Premier League, La Liga, Serie A ou Ligue 1 atuaram os titulares de Brasil, Argentina, "
                    "França, Alemanha, Espanha, Itália, Inglaterra e Uruguai resolve rapidamente tabuleiros "
                    "de Passaporte FC, Isso e Aquilo, Companheiros e Jogou Com. Quando encontrar uma casa "
                    "mais rara, priorize jogadores que acumularam passagens por dois ou três grandes centros "
                    "europeus e use o selo de raridade para medir o quão original foi o seu palpite."
                ),
            ),
        ]
        faqs = [
            (
                f"Quais modos de trivia estão disponíveis no hub da {league_name}?",
                f"Você pode jogar Maiores Artilheiros, Maiores Transferências, {fmt_ctx['linem_name']}, Passaporte FC, Destino da Transferência, {fmt_ctx['teammates_name']}, Mais ou Menos, Isso e Aquilo, Cadeia de Jogadores, Jogou Com e Qualquer Um Menos — todos filtrados para a {league_name}.",
            ),
            (
                "Qual é a maior transferência entre jogadores das seleções campeãs mundiais?",
                f"Na base verificada do Playmaker, o recorde pertence a {fmt_ctx['top_transfer_player']} ({fmt_ctx['top_transfer_nation_pt']}), negociado para o {fmt_ctx['top_transfer_club']} por {fmt_ctx['top_transfer_fee']} em {fmt_ctx['top_transfer_year']}.",
            ),
            (
                "Os jogos da Copa do Mundo no Playmaker são gratuitos e funcionam no celular?",
                "Sim. Todos os modos do Modo Liga são 100% gratuitos, rodam direto no navegador sem cadastro e funcionam tanto no celular quanto no computador, incluindo o modo 2P Passar e Jogar.",
            ),
            (
                "Quantas nacionalidades e transferências verificadas entram no hub da Copa do Mundo?",
                f"O hub da {league_name} cobre {fmt_ctx['nationality_count']} nacionalidades FIFA, {fmt_ctx['nationality_transfer_rows_count']} transferências permanentes verificadas no Transfermarkt (sem empréstimos) e {fmt_ctx['passport_total_rows']} carimbos do Passaporte FC.",
            ),
            (
                "O quiz de 15 perguntas da Copa do Mundo usa dados verificados?",
                "Sim. Todas as 15 perguntas interativas são geradas deterministicamente a partir dos registros verificados do Transfermarkt e súmulas oficiais até junho de 2026, com explicação imediata a cada resposta.",
            ),
        ]
        return editorial, faqs

    editorial = [
        (
            f"O Que Está Incluído no Modo Liga {prep} {league_name}",
            (
                f"Este hub reúne todos os pacotes de trivia filtrados exclusivamente para a {league_name}, "
                f"incluindo artilheiros históricos ({award}), transferências recorde de clubes em euros (€) "
                f"e escalações icônicas em {fmt_ctx['linem_name']}. Em vez de depender apenas do desafio "
                "diário das 00:00 UTC, você pode escolher qualquer um dos modos temáticos acima e jogar "
                "no ritmo que preferir diretamente no navegador, 100% grátis e sem cadastro. Todos os "
                "números de gols, temporadas, clubes compradores e taxas de transferência passam por "
                "verificação contra os snapshots oficiais do Transfermarkt atualizados até junho de 2026."
            ),
        ),
        (
            f"Artilharia Histórica e Recordes de Gols {prep} {league_name}",
            (
                f"A disputa pelo prêmio {award} ajuda a contar a evolução tática e ofensiva {prep} "
                f"{league_name} nas últimas temporadas. No arquivo verificado do Playmaker, o maior "
                f"registro de gols em uma única campanha {prep} {league_name} pertence a "
                f"{fmt_ctx['peak_scorer']} ({fmt_ctx['peak_club']}), que balançou as redes "
                f"{fmt_ctx['peak_goals']} vezes na temporada {fmt_ctx['peak_season']}. Já na edição "
                f"mais recente catalogada ({fmt_ctx['latest_season']}), o artilheiro foi "
                f"{fmt_ctx['latest_scorer']} com {fmt_ctx['latest_goals']} gols. Consultar a tabela "
                "temporada por temporada acima fortalece sua memória para os modos Artilheiros, Mais ou "
                "Menos e para o quiz interativo de 15 perguntas deste hub."
            ),
        ),
        (
            f"Mercado de Transferências Recorde {prep} {league_name} em Euros (€)",
            (
                "Para manter justiça absoluta nas comparações históricas entre janelas e moedas, o "
                "Playmaker padroniza todas as taxas em euros (€) e exclui empréstimos ou transferências "
                f"sem custo. Entre os clubes {prep} {league_name} acompanhados neste hub, o maior valor "
                f"permanente registrado pertence a {fmt_ctx['top_transfer_player']}, contratado pelo "
                f"{fmt_ctx['top_transfer_club']} por {fmt_ctx['top_transfer_fee']} em "
                f"{fmt_ctx['top_transfer_year']}. Memorizar tanto o clube comprador quanto o clube de "
                "origem de cada grande negociação dá vantagem imediata em Top Transferências, Destino "
                "da Transferência, Conexão de Clubes e Cadeia de Jogadores."
            ),
        ),
        (
            f"Escalações Clássicas em {fmt_ctx['linem_name']} e Estratégia de Jogo",
            (
                f"Além dos rankings de gols e mercado, este hub conta com {fmt_ctx['linem_count']} "
                f"{'jogo histórico' if fmt_ctx['linem_count'] == 1 else 'jogos históricos'} em "
                f"{fmt_ctx['linem_name']} (incluindo {fmt_ctx['sample_match']}). Reconstruir um onze "
                "titular clássico exige lembrar não só os atacantes famosos, mas também goleiros, "
                "zagueiros e volantes que sustentaram campanhas memoráveis. Nos modos de conexão como "
                f"{fmt_ctx['teammates_name']}, Jogou Com e Isso e Aquilo, pensar em jogadores que "
                "atuaram em dois gigantes ou trocaram de liga na última década costuma destravar as "
                "casas mais difíceis sem gastar vidas."
            ),
        ),
        (
            "Modo Solo, 2P Passar e Jogar e Verificação Automática do VAR",
            (
                "Você pode alternar a qualquer momento entre o modo Solo e o modo 2P Passar e Jogar no "
                "topo da grade de desafios para disputar quem domina melhor a história "
                f"{prep} {league_name} no mesmo celular ou computador. Seu progresso por pacote fica "
                "salvo localmente no navegador, independente dos 12 jogos diários estilo Wordle de "
                "futebol que reiniciam todo dia às 00:00 UTC (21h de Brasília). Caso queira confirmar "
                "um jogador em modos de resposta aberta, o recurso Consultar VAR audita a resposta "
                "em tempo real contra o banco verificado do Transfermarkt."
            ),
        ),
        (
            f"Como Usar os Dados {prep} {league_name} para Melhorar Sua Pontuação Diária",
            (
                f"Quem domina o histórico recente {prep} {league_name} ganha vantagem em praticamente "
                "todos os 14 modos diários do Playmaker. Revisar quem terminou no topo da artilharia "
                f"({award}), quais clubes investiram mais em transferências definitivas em euros (€) e "
                "quais atletas mudaram de equipe dentro da mesma competição acelera sua leitura de "
                "tabuleiros em Artilheiros, Top Transferências, Conexão de Clubes, Cadeia de Jogadores "
                "e Mais ou Menos. Salve este hub nos favoritos, pratique sem limite diário, compare "
                "seus resultados no quiz de 15 perguntas com amigos pelo WhatsApp e acompanhe também "
                "os hubs de clubes e seleções em português para consolidar sua memória de elencos, "
                "transferências e artilheiros históricos."
            ),
        ),
    ]
    faqs = [
        (
            f"Quais jogos posso jogar no Modo Liga {prep} {league_name}?",
            f"O hub {prep} {league_name} libera pacotes temáticos de Maiores Artilheiros, Maiores Transferências, {fmt_ctx['linem_name']}, Destino da Transferência, {fmt_ctx['teammates_name']}, Mais ou Menos, Passaporte FC, Isso e Aquilo, Conexão de Clubes, Cadeia de Jogadores, Jogou Com e Qualquer Um Menos.",
        ),
        (
            f"Quem detém o recorde de gols em uma temporada {prep} {league_name} no arquivo do Playmaker?",
            f"{fmt_ctx['peak_scorer']} ({fmt_ctx['peak_club']}) lidera o arquivo verificado com {fmt_ctx['peak_goals']} gols na temporada {fmt_ctx['peak_season']}. Na temporada mais recente registrada ({fmt_ctx['latest_season']}), o artilheiro foi {fmt_ctx['latest_scorer']} com {fmt_ctx['latest_goals']} gols.",
        ),
        (
            f"Qual é a contratação mais cara entre os clubes {prep} {league_name} na base do Playmaker?",
            f"O maior valor permanente registrado para os clubes {prep} {league_name} neste hub é {fmt_ctx['top_transfer_player']}, contratado pelo {fmt_ctx['top_transfer_club']} por {fmt_ctx['top_transfer_fee']} em {fmt_ctx['top_transfer_year']}.",
        ),
        (
            f"Os pacotes e o quiz de 15 perguntas {prep} {league_name} são gratuitos e sem cadastro?",
            f"Sim. Todos os pacotes temáticos e o quiz interativo de 15 perguntas {prep} {league_name} são 100% gratuitos no navegador, sem cadastro e sem afetar sua sequência diária.",
        ),
        (
            f"Posso jogar o Modo Liga {prep} {league_name} com um amigo no mesmo aparelho?",
            "Sim. Basta ativar o botão 2P Passar e Jogar acima dos cards para alternar turnos no mesmo celular ou computador com placar automático de série.",
        ),
    ]
    return editorial, faqs


def _format_league_pack_badge(game_id, pack_total, is_es=False, is_intl=False, lang=None):
    resolved_lang = lang or ("es" if is_es else "en")
    if resolved_lang == "pt":
        if game_id == "top_scorers":
            if is_intl:
                return f"{pack_total} TORNEIO" if pack_total == 1 else f"{pack_total} TORNEIOS"
            return f"{pack_total} TABELA" if pack_total == 1 else f"{pack_total} TABELAS"
        if game_id == "top_transfers":
            if is_intl:
                return (
                    f"{pack_total} NACIONALIDADE"
                    if pack_total == 1
                    else f"{pack_total} NACIONALIDADES"
                )
            return f"{pack_total} CLUBE" if pack_total == 1 else f"{pack_total} CLUBES"
        if game_id == "linem_up":
            return f"{pack_total} JOGO" if pack_total == 1 else f"{pack_total} JOGOS"
        return f"{pack_total} DESAFIO" if pack_total == 1 else f"{pack_total} DESAFIOS"
    is_es = resolved_lang == "es"
    if game_id == "top_scorers":
        if is_intl:
            if is_es:
                return f"{pack_total} TORNEO" if pack_total == 1 else f"{pack_total} TORNEOS"
            return f"{pack_total} TOURNAMENT" if pack_total == 1 else f"{pack_total} TOURNAMENTS"
        if is_es:
            return f"{pack_total} TABLA" if pack_total == 1 else f"{pack_total} TABLAS"
        return f"{pack_total} LEADERBOARD" if pack_total == 1 else f"{pack_total} LEADERBOARDS"
    if game_id == "top_transfers":
        if is_intl:
            if is_es:
                return (
                    f"{pack_total} NACIONALIDAD"
                    if pack_total == 1
                    else f"{pack_total} NACIONALIDADES"
                )
            return f"{pack_total} NATIONALITY" if pack_total == 1 else f"{pack_total} NATIONALITIES"
        if is_es:
            return f"{pack_total} CLUB" if pack_total == 1 else f"{pack_total} CLUBES"
        return f"{pack_total} CLUB" if pack_total == 1 else f"{pack_total} CLUBS"
    if game_id == "linem_up":
        if is_es:
            return f"{pack_total} PARTIDO" if pack_total == 1 else f"{pack_total} PARTIDOS"
        return f"{pack_total} MATCH" if pack_total == 1 else f"{pack_total} MATCHES"
    return f"{pack_total} PUZZLE" if pack_total == 1 else f"{pack_total} PUZZLES"


def _build_league_challenge_desc(
    game_id, game_meta, league_name, award_name, pack_total, is_es=False, is_intl=False, lang=None
):
    resolved_lang = lang or ("es" if is_es else "en")
    if is_intl:
        intl_descs_pt = {
            "top_scorers": f"Adivinhe o top 10 de artilheiros da Copa do Mundo em {pack_total} torneios históricos verificados.",
            "top_transfers": f"Adivinhe as 10 maiores transferências por seleção em {pack_total} nacionalidades FIFA verificadas.",
            "linem_up": f"Monte o time titular em {pack_total} {'jogo histórico' if pack_total == 1 else 'jogos históricos'} da Copa do Mundo.",
            "passport_fc": "Desbloqueie 4 carimbos progressivos de nacionalidade com craques e lendas das Copas.",
            "transfer_destination": "Percorra passo a passo a trajetória de craques internacionais clube por clube.",
            "this_and_that": "Encontre jogadores que cumprem dois critérios combinados de clube e seleção.",
            "teammates": "Identifique 10 ex-companheiros de carreira de campeões mundiais pelas fotos.",
            "more_or_less": "Preveja se as estatísticas de carreira de craques das Copas são maiores ou menores.",
            "player_chain": "Descubra o jogador internacional misterioso conectando sua cadeia de clubes.",
            "played_with": "Adivinhe o craque mundial a partir dos 5 companheiros com mais jogos juntos.",
            "anyone_but": "Complete 3 tabelas de critérios internacionais evitando o craque excluído.",
        }
        intl_descs_es = {
            "top_scorers": f"Adivina el top 10 de goleadores del Mundial en {pack_total} torneos históricos verificados.",
            "top_transfers": f"Adivina los 10 fichajes récord por selección en {pack_total} nacionalidades FIFA verificadas.",
            "linem_up": f"Reconstruye el once inicial en {pack_total} {'partido histórico' if pack_total == 1 else 'partidos históricos'} de la Copa del Mundo.",
            "passport_fc": "Desbloquea 4 sellos progresivos de nacionalidad con estrellas y leyendas mundialistas.",
            "transfer_destination": "Recorre paso a paso y en orden inverso la carrera de estrellas internacionales.",
            "this_and_that": "Encuentra futbolistas que cumplan dos criterios combinados de club y selección.",
            "teammates": "Identifica a 10 compañeros de carrera de campeones del mundo por sus retratos.",
            "more_or_less": "Predice si las estadísticas de carrera de estrellas mundialistas son mayores o menores.",
            "player_chain": "Deduce al futbolista internacional misterioso conectando su cadena de clubes.",
            "played_with": "Adivina a la estrella internacional a partir de sus 5 compañeros más frecuentes.",
            "anyone_but": "Completa 3 tablas de criterios internacionales evitando a la estrella excluida.",
        }
        intl_descs_en = {
            "top_scorers": f"Guess the top 10 FIFA World Cup goalscorers across {pack_total} iconic tournaments.",
            "top_transfers": f"Name the top 10 record signings across {pack_total} tracked FIFA nationalities.",
            "linem_up": f"Identify the starting XI from {pack_total} iconic FIFA World Cup {'match' if pack_total == 1 else 'matches'}.",
            "passport_fc": "Unlock 4 progressive nationality stamps featuring World Cup stars and legends.",
            "transfer_destination": "Trace World Cup stars and international career paths club-by-club.",
            "this_and_that": "Name players matching dual intersections of nationalities and iconic clubs.",
            "teammates": "Identify 10 career teammates of international stars from portraits and shared clubs.",
            "more_or_less": "Predict higher or lower career stats across a 10-round chain of World Cup stars.",
            "player_chain": "Deduce the mystery international star across an expanding career club chain.",
            "played_with": "Guess the mystery World Cup star from 5 teammates ordered by matches together.",
            "anyone_but": "Fill 3 international trivia tables while avoiding the excluded superstar.",
        }
        intl_map = (
            intl_descs_pt
            if resolved_lang == "pt"
            else (intl_descs_es if resolved_lang == "es" else intl_descs_en)
        )
        desc = intl_map.get(game_id)
        if desc:
            return desc
    else:
        dom_descs_pt = {
            "top_scorers": f"Adivinhe o top 10 de artilheiros da {league_name} em {pack_total} tabelas de temporadas e clubes.",
            "top_transfers": f"Acerte as maiores contratações dos clubes da {league_name} com valores do Transfermarkt.",
            "linem_up": f"Monte o time titular em {pack_total} {'jogo histórico' if pack_total == 1 else 'jogos históricos'} da {league_name}.",
            "transfer_destination": f"Percorra a carreira de craques da {league_name} clube por clube em ordem reversa.",
            "teammates": f"Identifique 10 ex-companheiros de carreira de estrelas da {league_name} pelas fotos.",
            "more_or_less": f"Preveja estatísticas de carreira maiores ou menores com craques da {league_name}.",
            "passport_fc": f"Complete o passaporte de clubes da {league_name} desbloqueando 4 carimbos de nacionalidade.",
            "this_and_that": f"Encontre jogadores que cumprem dois critérios combinados de clubes da {league_name}.",
            "club_connect": f"Descubra qual clube da {league_name} contratou todos os 5 jogadores revelados.",
            "player_chain": f"Descubra o jogador misterioso da {league_name} conectando sua cadeia de clubes.",
            "played_with": f"Adivinhe o craque da {league_name} a partir dos 5 companheiros com mais jogos juntos.",
            "anyone_but": f"Complete 3 tabelas de trivia da {league_name} evitando o craque excluído.",
        }
        dom_descs_es = {
            "top_scorers": f"Adivina el top 10 de {league_name} en {pack_total} tablas de temporadas y clubes.",
            "top_transfers": f"Nombra los fichajes récord de los clubes de {league_name} con datos de Transfermarkt.",
            "linem_up": f"Reconstruye el once inicial en {pack_total} {'partido histórico' if pack_total == 1 else 'partidos históricos'} de {league_name}.",
            "transfer_destination": f"Recorre paso a paso la trayectoria de estrellas de {league_name} club por club.",
            "teammates": f"Identifica a 10 compañeros de carrera de estrellas de {league_name} por sus fotos.",
            "more_or_less": f"Predice estadísticas de carrera mayores o menores con estrellas de {league_name}.",
            "passport_fc": f"Adivina futbolistas de {league_name} completando 4 sellos de nacionalidad.",
            "this_and_that": f"Nombra jugadores que cumplen dos criterios combinados de clubes de {league_name}.",
            "club_connect": f"Descubre qué club de {league_name} fichó a los 5 jugadores revelados.",
            "player_chain": f"Deduce al jugador misterioso de {league_name} conectando su cadena de clubes.",
            "played_with": f"Adivina a la estrella de {league_name} por sus 5 compañeros con más partidos juntos.",
            "anyone_but": f"Completa 3 tablas de trivia de {league_name} evitando a la estrella excluida.",
        }
        dom_descs_en = {
            "top_scorers": f"Guess the top 10 {league_name} scorers across {pack_total} season and club tables.",
            "top_transfers": f"Name all-time record signings for {league_name} clubs using verified Transfermarkt fees.",
            "linem_up": f"Identify the starting XI from {pack_total} iconic {league_name} {'match' if pack_total == 1 else 'matches'}.",
            "transfer_destination": f"Trace a {league_name} star's career path from club to club in reverse order.",
            "teammates": f"Find the {league_name} stars who shared the pitch together across 10 rounds.",
            "more_or_less": f"Predict higher or lower career stats across a 10-round chain of {league_name} stars.",
            "passport_fc": f"Complete a {league_name} club passport by unlocking 4 progressive nationality stamps.",
            "this_and_that": f"Name players matching both {league_name} club and career criteria in head-to-head trivia.",
            "club_connect": f"Identify the single {league_name} club that signed all 5 revealed players.",
            "player_chain": f"Deduce the mystery {league_name} star across an expanding chain of career clubs.",
            "played_with": f"Guess the mystery {league_name} player from 5 teammates ordered by shared appearances.",
            "anyone_but": f"Fill 3 {league_name} trivia tables while avoiding the excluded superstar.",
        }
        dom_map = (
            dom_descs_pt
            if resolved_lang == "pt"
            else (dom_descs_es if resolved_lang == "es" else dom_descs_en)
        )
        desc = dom_map.get(game_id)
        if desc:
            return desc

    if resolved_lang == "pt":
        return (
            game_meta.get("geoSummary_pt")
            or game_meta.get("description_pt")
            or game_meta.get("geoSummary")
            or game_meta.get("description")
            or ""
        )
    if resolved_lang == "es":
        return game_meta.get("geoSummary_es") or game_meta.get("description_es") or ""
    return game_meta.get("geoSummary") or game_meta.get("description") or ""


def _build_league_hub_challenges(
    league_slug,
    league_name,
    award_name,
    game_prefix,
    league_qs,
    games_by_id,
    is_es,
    is_intl,
    lang=None,
):
    from scripts import build_league_mode_pages, build_league_packs

    resolved_lang = lang or ("es" if is_es else "en")
    is_pt = resolved_lang == "pt"
    is_es = resolved_lang == "es"
    ordered_modes = (
        build_league_packs.INTERNATIONAL_MODES if is_intl else build_league_packs.DOMESTIC_MODES
    )
    challenges = []
    for game_id in ordered_modes:
        pack_total = _get_league_pack_total(league_slug, game_id)
        if pack_total <= 0:
            continue
        game_meta = games_by_id.get(game_id, {})
        raw_name = (
            (game_meta.get("name_pt") or game_meta.get("name"))
            if is_pt
            else (game_meta.get("name_es") if is_es else game_meta.get("name"))
        ) or game_id.replace("_", " ").title()
        icon = game_meta.get("icon") or "sports_soccer"
        color = game_meta.get("accentHex") or "#10b981"
        badge = _format_league_pack_badge(
            game_id, pack_total, is_es=is_es, is_intl=is_intl, lang=resolved_lang
        )
        desc = _build_league_challenge_desc(
            game_id,
            game_meta,
            league_name,
            award_name,
            pack_total,
            is_es=is_es,
            is_intl=is_intl,
            lang=resolved_lang,
        )
        promoted_href = build_league_mode_pages.get_promoted_league_mode_href(
            league_slug, game_id, is_es=is_es, lang=resolved_lang
        )
        challenges.append(
            {
                "id": game_id,
                "href": promoted_href or f"{game_prefix}{game_id}.html{league_qs}",
                "title": raw_name.upper(),
                "badge": badge,
                "pack_total": pack_total,
                "icon": icon,
                "color": color,
                "desc": desc,
            }
        )
    return challenges


def render_league_hub(cfg, records, lang, games=None, date_modified=None):
    resolved_date_modified = resolve_date_modified(date_modified)
    if games is None:
        games = _load_live_games_fallback()
    is_es = lang == "es"
    is_pt = lang == "pt"
    mode_count = len(games)
    games_by_id = {g["id"]: g for g in games}
    linem_game = games_by_id.get("linem_up", {})
    linem_name = (
        linem_game.get("name_pt", "Escalação")
        if is_pt
        else (
            linem_game.get("name_es", "Once Inicial")
            if is_es
            else linem_game.get("name", "Lin'em Up")
        )
    )
    teammates_game = games_by_id.get("teammates", {})
    teammates_name = (
        teammates_game.get("name_pt", "Companheiros")
        if is_pt
        else (
            teammates_game.get("name_es", "Compañeros")
            if is_es
            else teammates_game.get("name", "Teammates")
        )
    )

    asset_prefix = "../../../" if (is_es or is_pt) else "../../"
    canonical_path = cfg["pt_path"] if is_pt else (cfg["es_path"] if is_es else cfg["en_path"])
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/pt/" if is_pt else (f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/")
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    leagues_anchor = "/pt/ligas/" if is_pt else ("/es/ligas/" if is_es else "/leagues/")
    league_name = cfg["name_pt"] if is_pt else (cfg["name_es"] if is_es else cfg["name_en"])
    award_name = cfg["award_pt"] if is_pt else (cfg["award_es"] if is_es else cfg["award_en"])
    title = cfg["title_pt"] if is_pt else (cfg["title_es"] if is_es else cfg["title_en"])
    description = cfg["desc_pt"] if is_pt else (cfg["desc_es"] if is_es else cfg["desc_en"])
    hero_sub = (
        cfg["hero_sub_pt"] if is_pt else (cfg["hero_sub_es"] if is_es else cfg["hero_sub_en"])
    )
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")
    league_slug = cfg["slug"]
    league_qs = (
        "?league=copa-do-mundo"
        if (is_pt and league_slug == "world-cup")
        else f"?league={league_slug}"
    )

    is_intl = bool(records.get("is_international"))
    top_transfer_nation = records["top_transfer"].get("nation", "")
    fmt_ctx = {
        "mode_count": mode_count,
        "linem_name": linem_name,
        "teammates_name": teammates_name,
        "peak_scorer": records["peak"]["scorers"],
        "peak_goals": records["peak"]["goals"],
        "peak_club": records["peak"]["clubs"],
        "peak_season": records["peak"]["season"],
        "latest_scorer": records["latest"]["scorers"],
        "latest_goals": records["latest"]["goals"],
        "latest_club": records["latest"]["clubs"],
        "latest_season": records["latest"]["season"],
        "top_transfer_player": records["top_transfer"]["player_name"],
        "top_transfer_fee": records["top_transfer"]["fee_str"],
        "top_transfer_club": records["top_transfer"]["to_club"],
        "top_transfer_year": records["top_transfer"]["year"],
        "top_transfer_nation": top_transfer_nation,
        "top_transfer_nation_es": translate_nationality_es(top_transfer_nation),
        "top_transfer_nation_pt": translate_nationality_pt(top_transfer_nation),
        "linem_count": records["linem_count"],
        "sample_match": (
            records.get("sample_match_pt", records["sample_match"])
            if is_pt
            else (
                records.get("sample_match_es", records["sample_match"])
                if is_es
                else records["sample_match"]
            )
        ),
        "nationality_transfer_rows_count": f"{records.get('nationality_transfer_rows_count', 0):,}",
        "nationality_count": records.get("nationality_count", 0),
        "passport_total_rows": records.get("passport_total_rows", 0),
        "passport_nation_count": records.get("passport_nation_count", 0),
        "passport_club_count": records.get("passport_club_count", 0),
    }

    challenges = _build_league_hub_challenges(
        league_slug=league_slug,
        league_name=league_name,
        award_name=award_name,
        game_prefix=game_prefix,
        league_qs=league_qs,
        games_by_id=games_by_id,
        is_es=is_es,
        is_intl=is_intl,
        lang=lang,
    )

    if is_pt:
        editorial_blocks_pt, faqs = _build_pt_league_editorial_and_faqs(cfg, records, fmt_ctx)
    else:
        editorial_blocks_pt = None
        faqs_raw = cfg["faqs_es"] if is_es else cfg["faqs_en"]
        faqs = [(q.format(**fmt_ctx), a.format(**fmt_ctx)) for q, a in faqs_raw]

    prep_es = cfg.get("preposition_es", "de")
    prep_es_upper = prep_es.upper()
    prep_pt = cfg.get("preposition_pt", "da")
    prep_pt_upper = prep_pt.upper()

    from scripts.build_league_quizzes import (
        build_competition_quiz_questions,
        build_quiz_jsonld_node,
        render_league_quiz_section,
    )

    quiz_questions = build_competition_quiz_questions(cfg, records, lang, root_dir=_ROOT_DIR)
    quiz_section_html = render_league_quiz_section(league_name, quiz_questions, lang)

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        itemlist_name=(
            f"Desafios de Trivia {prep_pt} {league_name}"
            if is_pt
            else (
                f"Retos de Trivia {prep_es} {league_name}"
                if is_es
                else f"{league_name} Trivia Challenges"
            )
        ),
        itemlist_items=[(c["title"], f"{SITE_URL}{c['href']}") for c in challenges],
        breadcrumb_items=(
            [
                ("Início", home_url),
                ("Ligas", f"{SITE_URL}{leagues_anchor}"),
                (league_name, canonical_url),
            ]
            if is_pt
            else [
                ("Inicio" if is_es else "Home", home_url),
                ("Ligas" if is_es else "Leagues", f"{SITE_URL}{leagues_anchor}"),
                (league_name, canonical_url),
            ]
        ),
        faqs=faqs,
        games=games,
        extra_nodes=(
            [build_quiz_jsonld_node(canonical_url, league_name, quiz_questions, lang)]
            if quiz_questions
            else None
        ),
    )

    cta_label = "JOGAR DESAFIO" if is_pt else ("JUGAR RETO" if is_es else "PLAY CHALLENGE")
    challenge_cards_html = []
    for c in challenges:
        col = c["color"]
        hue = accent_hue_from_hex(col)
        pack_total = c.get("pack_total") or _get_league_pack_total(league_slug, c["id"])
        rel_attr = ' rel="nofollow"' if "?" in c["href"] else ""
        challenge_cards_html.append(f"""                <a href="{c["href"]}"{rel_attr} data-league-slug="{esc(league_slug)}" data-game-id="{esc(c["id"])}" data-pack-total="{pack_total}" data-accent-color="{esc(col)}" class="group flex flex-col justify-between bg-surface-container-low/80 backdrop-blur-md border border-white/10 hover:border-white/25 rounded-xl p-5 transition-all duration-200">
                    <div>
                        <div class="flex items-start justify-between gap-2 mb-4">
                            <div class="w-9 h-9 rounded-lg flex items-center justify-center border shrink-0 fa-accent-badge-{hue}">
                                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">{c["icon"]}</span>
                            </div>
                            <span class="px-2.5 py-0.5 rounded-full border font-mono text-[10px] font-semibold uppercase tracking-wider fa-accent-badge-{hue}">{esc(c["badge"])}</span>
                        </div>
                        <h3 class="font-headline text-2xl italic uppercase tracking-wide mb-1.5 fa-accent-{hue}">{esc(c["title"])}</h3>
                        <p class="font-body text-xs sm:text-sm text-on-surface-variant mb-4 leading-relaxed line-clamp-2">{esc(c["desc"])}</p>
                    </div>
                    <div class="pt-3 border-t border-white/10 flex items-center justify-between font-mono text-[11px] font-semibold tracking-wider uppercase fa-accent-{hue}">
                        <span data-lm-cta-label>{cta_label}</span>
                        <span class="material-symbols-outlined text-[16px] group-hover:translate-x-1 transition-transform duration-200" aria-hidden="true">arrow_forward</span>
                    </div>
                </a>""")

    if is_intl:
        champ_rows_html = []
        for tr in records["champion_transfer_rows"]:
            nation_lbl = (
                translate_nationality_pt(tr["nation"])
                if is_pt
                else (translate_nationality_es(tr["nation"]) if is_es else tr["nation"])
            )
            champ_rows_html.append(f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-medium text-on-background">{esc(nation_lbl)}</td>
                            <td class="py-3 px-4 text-on-background">{esc(tr["player_name"])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(tr["from_club"])} → {esc(tr["to_club"])}</td>
                            <td class="py-3 px-4 font-mono text-xs text-on-surface-variant">{esc(tr["year"])}</td>
                            <td class="py-3 pl-4 text-right font-mono text-sm font-bold fa-accent-cyan">{esc(tr["fee_str"])}</td>
                        </tr>""")

        passport_rows_html = []
        for pr in records["passport_nation_rows"]:
            nation_lbl = (
                translate_nationality_pt(pr["nation"])
                if is_pt
                else (translate_nationality_es(pr["nation"]) if is_es else pr["nation"])
            )
            tiers_str = pr["tiers_pt"] if is_pt else (pr["tiers_es"] if is_es else pr["tiers_en"])
            passport_rows_html.append(f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-medium text-on-background">{esc(nation_lbl)}</td>
                            <td class="py-3 px-4 text-center font-mono text-sm font-bold text-accent">{pr["stamps"]}</td>
                            <td class="py-3 px-4 text-center font-mono text-xs text-on-surface-variant">{pr["club_count"]}</td>
                            <td class="py-3 pl-4 text-xs sm:text-sm text-on-surface-variant">{esc(tiers_str)}</td>
                        </tr>""")

        intl_transfers_h2 = (
            "TRANSFERÊNCIAS RECORDE DAS 8 SELEÇÕES CAMPEÃS DO MUNDO"
            if is_pt
            else (
                "TRASPASOS RÉCORD DE LAS 8 SELECCIONES CAMPEONAS DEL MUNDO"
                if is_es
                else "VERIFIED RECORD TRANSFERS — ALL 8 WORLD CUP CHAMPION NATIONS"
            )
        )
        intl_transfers_pill = (
            f"{records['nationality_transfer_rows_count']:,} REGISTROS · {records['nationality_count']} NACIONALIDADES"
            if (is_pt or is_es)
            else f"{records['nationality_transfer_rows_count']:,} RECORDS · {records['nationality_count']} NATIONALITIES"
        )
        intl_transfers_note = (
            f"Baseado em {records['nationality_transfer_rows_count']:,} transferências permanentes verificadas do Transfermarkt em {records['nationality_count']} nacionalidades FIFA (sem empréstimos), atualizadas até junho de 2026."
            if is_pt
            else (
                f"Basado en {records['nationality_transfer_rows_count']:,} traspasos permanentes verificados de Transfermarkt en {records['nationality_count']} nacionalidades FIFA (sin cesiones), actualizados a junio de 2026."
                if is_es
                else f"Grounded in {records['nationality_transfer_rows_count']:,} verified permanent Transfermarkt nationality transfer records across {records['nationality_count']} FIFA nationalities (excluding loans), updated to June 2026."
            )
        )
        passport_h2 = (
            "COBERTURA DE CARIMBOS NO PASSAPORTE FC POR SELEÇÃO CAMPEÃ"
            if is_pt
            else (
                "COBERTURA DE SELLOS EN PASAPORTE FC POR SELECCIÓN CAMPEONA"
                if is_es
                else "PASSPORT FC NATIONALITY STAMP COVERAGE — CHAMPION NATIONS"
            )
        )
        passport_pill = (
            f"{records['passport_total_rows']} CARIMBOS · {records['passport_nation_count']} PAÍSES"
            if is_pt
            else (
                f"{records['passport_total_rows']} SELLOS · {records['passport_nation_count']} PAÍSES"
                if is_es
                else f"{records['passport_total_rows']} STAMPS · {records['passport_nation_count']} NATIONS"
            )
        )
        passport_note = (
            f"Extraído de {records['passport_total_rows']} carimbos verificados do Passaporte FC em {records['passport_club_count']} clubes e {records['passport_nation_count']} nacionalidades desde 1990 (atualizado até junho de 2026)."
            if is_pt
            else (
                f"Extraído de {records['passport_total_rows']} sellos verificados de Pasaporte FC en {records['passport_club_count']} clubes y {records['passport_nation_count']} nacionalidades con apariciones sénior desde 1990 (actualizado a junio de 2026)."
                if is_es
                else f"Sourced from {records['passport_total_rows']} verified Passport FC stamps covering {records['passport_nation_count']} nationalities across {records['passport_club_count']} clubs since 1990, updated to June 2026."
            )
        )

        th_nation = "Seleção" if is_pt else ("Selección" if is_es else "Nation")
        th_player = "Jogador" if is_pt else ("Jugador" if is_es else "Player")
        th_move = "Transferência" if is_pt else ("Traspaso" if is_es else "Transfer")
        th_year = "Ano" if is_pt else ("Año" if is_es else "Year")
        th_fee = "Valor" if is_pt else ("Coste" if is_es else "Fee")
        th_stamps = "Carimbos" if is_pt else ("Sellos" if is_es else "Stamps")
        th_clubs_cov = "Clubes" if (is_pt or is_es) else "Clubs"
        th_tiers = (
            "Níveis de Dificuldade"
            if is_pt
            else ("Niveles de Dificultad" if is_es else "Difficulty Tiers")
        )

        champ_transfers_caption = (
            "Transferências recordes por seleções campeãs da Copa do Mundo (valores verificados no Transfermarkt)"
            if is_pt
            else (
                "Fichajes récord por selecciones campeonas del Mundial (costes verificados en Transfermarkt)"
                if is_es
                else "Record transfers by World Cup champion nations (verified Transfermarkt fees)"
            )
        )
        passport_caption = (
            "Cobertura de nacionalidades e carimbos de clubes no Passaporte FC da Copa do Mundo"
            if is_pt
            else (
                "Cobertura de nacionalidades y sellos de clubes en Pasaporte FC del Mundial"
                if is_es
                else "World Cup Passport FC nationality coverage and club stamps"
            )
        )

        champ_transfers_table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(champ_transfers_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{th_nation}</th>
                            <th scope="col" class="py-3 px-4">{th_player}</th>
                            <th scope="col" class="py-3 px-4">{th_move}</th>
                            <th scope="col" class="py-3 px-4">{th_year}</th>
                            <th scope="col" class="py-3 pl-4 text-right">{th_fee}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{chr(10).join(champ_rows_html)}
                    </tbody>
                </table>"""

        passport_table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(passport_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{th_nation}</th>
                            <th scope="col" class="py-3 px-4 text-center">{th_stamps}</th>
                            <th scope="col" class="py-3 px-4 text-center">{th_clubs_cov}</th>
                            <th scope="col" class="py-3 pl-4">{th_tiers}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{chr(10).join(passport_rows_html)}
                    </tbody>
                </table>"""

        data_sections_html = f"""        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="world-cup-champion-transfers-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(intl_transfers_h2)}</h2>
                <span class="font-mono text-xs fa-accent-cyan uppercase tracking-wider">{esc(intl_transfers_pill)}</span>
            </div>
{render_scrollable_table_wrapper(champ_transfers_table_html, "world-cup-champion-transfers-heading")}
            <p class="font-mono text-xs text-on-surface-variant/80 border-t border-white/5 pt-4">{esc(intl_transfers_note)}</p>
{render_table_source_note("transfermarkt", lang)}
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="world-cup-passport-coverage-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(passport_h2)}</h2>
                <span class="font-mono text-xs text-accent uppercase tracking-wider">{esc(passport_pill)}</span>
            </div>
{render_scrollable_table_wrapper(passport_table_html, "world-cup-passport-coverage-heading")}
            <p class="font-mono text-xs text-on-surface-variant/80 border-t border-white/5 pt-4">{esc(passport_note)}</p>
{render_table_source_note("transfermarkt_playmaker", lang)}
        </section>"""
    else:
        scorer_rows_html = []
        for row in records["season_rows"]:
            scorer_rows_html.append(f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-mono text-xs sm:text-sm text-on-surface-variant">{esc(row["season"])}</td>
                            <td class="py-3 px-4 font-medium text-on-background">{esc(row["scorers"])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(row["clubs"])}</td>
                            <td class="py-3 pl-4 text-right font-mono text-sm font-bold text-accent">{row["goals"]}</td>
                        </tr>""")

        transfer_rows_html = []
        for tr in records["transfer_rows"]:
            transfer_rows_html.append(f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-medium text-on-background">{esc(tr["to_club"])}</td>
                            <td class="py-3 px-4 text-on-background">{esc(tr["player_name"])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(tr["from_club"])}</td>
                            <td class="py-3 px-4 font-mono text-xs text-on-surface-variant">{esc(tr["year"])}</td>
                            <td class="py-3 pl-4 text-right font-mono text-sm font-bold fa-accent-cyan">{esc(tr["fee_str"])}</td>
                        </tr>""")

        linem_section_html = ""
        if records["linem_count"] > 0:
            match_cards_html = []
            for m in records["linem_matches"][:6]:
                match_gid = m.get("game_id", "")
                match_href = (
                    f"{game_prefix}linem_up.html{league_qs}&amp;match={match_gid}"
                    if match_gid
                    else f"{game_prefix}linem_up.html{league_qs}"
                )
                round_lbl = (
                    translate_match_round_pt(m.get("round", ""))
                    if is_pt
                    else translate_match_round(m.get("round", ""), "es" if is_es else "en")
                )
                match_cards_html.append(f"""                    <a href="{match_href}" rel="nofollow" class="bg-black/40 border border-white/10 fa-accent-hover-lime rounded-xl p-4 flex flex-col justify-between gap-2 transition-colors">
                        <div class="flex items-center justify-between gap-2 font-mono text-[11px] text-on-surface-variant">
                            <span>{esc(m.get("date", ""))}</span>
                            <span class="fa-accent-lime">{esc(round_lbl)}</span>
                        </div>
                        <div class="font-title font-bold text-sm text-on-background">{esc(m.get("clash_name", ""))}</div>
                        <div class="flex items-center justify-between text-xs font-mono text-on-surface-variant">
                            <span>{esc(m.get("stadium", ""))}</span>
                            <span class="text-on-background font-bold">{m.get("home_club_score", 0)}–{m.get("away_club_score", 0)}</span>
                        </div>
                    </a>""")
            matches_h2 = (
                (
                    f"JOGO HISTÓRICO EM {linem_name.upper()} ({records['linem_count']} VERIFICADO)"
                    if records["linem_count"] == 1
                    else f"JOGOS HISTÓRICOS EM {linem_name.upper()} ({records['linem_count']} VERIFICADOS)"
                )
                if is_pt
                else (
                    (
                        f"PARTIDO HISTÓRICO EN {linem_name.upper()} ({records['linem_count']} VERIFICADO)"
                        if records["linem_count"] == 1
                        else f"PARTIDOS HISTÓRICOS EN {linem_name.upper()} ({records['linem_count']} VERIFICADOS)"
                    )
                    if is_es
                    else (
                        f"ICONIC {league_name.upper()} MATCH IN {linem_name.upper()} ({records['linem_count']} VERIFIED)"
                        if records["linem_count"] == 1
                        else f"ICONIC {league_name.upper()} MATCHES IN {linem_name.upper()} ({records['linem_count']} VERIFIED)"
                    )
                )
            )
            play_linem_lbl = (
                f"Jogar {linem_name}"
                if is_pt
                else (f"Jugar {linem_name}" if is_es else f"Play {linem_name}")
            )
            linem_section_html = f"""

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(matches_h2)}</h2>
                <a href="{game_prefix}linem_up.html{league_qs}" rel="nofollow" class="inline-flex items-center min-h-[44px] font-mono text-xs fa-accent-lime hover:underline uppercase tracking-wider">{esc(play_linem_lbl)}</a>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
{chr(10).join(match_cards_html)}
            </div>
        </section>"""

        records_h2 = (
            "RECORDES VERIFICADOS DO TRANSFERMARKT"
            if is_pt
            else (
                "RÉCORDS VERIFICADOS DE TRANSFERMARKT"
                if is_es
                else "VERIFIED TRANSFERMARKT LEAGUE RECORDS"
            )
        )
        archive_pill = (
            f"ARQUIVO {award_name.upper()} ({records['season_count']} TEMPORADAS)"
            if is_pt
            else (
                f"ARCHIVO {award_name.upper()} ({records['season_count']} TEMPORADAS)"
                if is_es
                else f"{award_name.upper()} ARCHIVE ({records['season_count']} SEASONS)"
            )
        )
        transfers_h2 = (
            f"CONTRATAÇÕES RECORDE DOS CLUBES {prep_pt_upper} {league_name.upper()}"
            if is_pt
            else (
                f"FICHAJES RÉCORD DE CLUBES DE {league_name.upper()}"
                if is_es
                else f"VERIFIED {league_name.upper()} CLUB RECORD SIGNINGS"
            )
        )
        coverage_note = (
            f"Todos os gols, transferências e escalações são verificados com registros do Transfermarkt (e súmulas oficiais da UEFA e ligas nacionais para {linem_name}), atualizados até junho de 2026."
            if is_pt
            else (
                f"Todos los goles, fichajes y alineaciones están verificados con registros de Transfermarkt (y registros oficiales de la UEFA y ligas domésticas para {linem_name}), actualizados a junio de 2026."
                if is_es
                else f"All goal totals, permanent transfer fees, and starting lineups are grounded in verified Transfermarkt records (plus official UEFA and domestic league match sheets for {linem_name}), updated to June 2026."
            )
        )
        th_season = "Temporada" if (is_pt or is_es) else "Season"
        th_scorer = "Artilheiro" if is_pt else ("Máximo Goleador" if is_es else "Top Scorer")
        th_club = "Clube" if is_pt else "Club"
        th_goals = "Gols" if is_pt else ("Goles" if is_es else "Goals")
        th_buyer = "Clube Comprador" if is_pt else ("Club Comprador" if is_es else "Buying Club")
        th_player = "Jogador" if is_pt else ("Jugador" if is_es else "Player")
        th_from = "Origem" if is_pt else ("Procedencia" if is_es else "From Club")
        th_year = "Ano" if is_pt else ("Año" if is_es else "Year")
        th_fee = "Valor" if is_pt else ("Coste" if is_es else "Fee")

        records_caption = (
            f"Arquivo de artilheiros por temporada — {league_name} ({records['season_count']} temporadas)"
            if is_pt
            else (
                f"Archivo de máximos goleadores por temporada — {league_name} ({records['season_count']} temporadas)"
                if is_es
                else f"{league_name} season top scorers archive ({records['season_count']} seasons)"
            )
        )
        transfers_caption = (
            f"Registro de transferências permanentes recordes — {league_name} (valores em EUR)"
            if is_pt
            else (
                f"Registro de fichajes permanentes récord — {league_name} (costes en EUR)"
                if is_es
                else f"{league_name} record permanent transfers ledger (EUR fees)"
            )
        )

        records_table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(records_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{th_season}</th>
                            <th scope="col" class="py-3 px-4">{th_scorer}</th>
                            <th scope="col" class="py-3 px-4">{th_club}</th>
                            <th scope="col" class="py-3 pl-4 text-right">{th_goals}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{chr(10).join(scorer_rows_html)}
                    </tbody>
                </table>"""

        transfers_table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(transfers_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{th_buyer}</th>
                            <th scope="col" class="py-3 px-4">{th_player}</th>
                            <th scope="col" class="py-3 px-4">{th_from}</th>
                            <th scope="col" class="py-3 px-4">{th_year}</th>
                            <th scope="col" class="py-3 pl-4 text-right">{th_fee}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{chr(10).join(transfer_rows_html)}
                    </tbody>
                </table>"""

        data_sections_html = f"""        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="league-records-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(records_h2)}</h2>
                <span class="font-mono text-xs text-accent uppercase tracking-wider">{esc(archive_pill)}</span>
            </div>
{render_scrollable_table_wrapper(records_table_html, "league-records-heading")}
            <p class="font-mono text-xs text-on-surface-variant/80 border-t border-white/5 pt-4">{esc(coverage_note)}</p>
{render_table_source_note("transfermarkt", lang)}
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="league-transfers-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(transfers_h2)}</h2>
                <span class="font-mono text-xs fa-accent-cyan uppercase tracking-wider">TRANSFERMARKT LEDGER</span>
            </div>
{render_scrollable_table_wrapper(transfers_table_html, "league-transfers-heading")}
{render_table_source_note("transfermarkt", lang)}
        </section>{linem_section_html}"""

    editorial_blocks = (
        editorial_blocks_pt if is_pt else (cfg["editorial_es"] if is_es else cfg["editorial_en"])
    )
    editorial_html = []
    for heading, body in editorial_blocks:
        heading_txt = heading if is_pt else heading.format(**fmt_ctx)
        body_txt = body if is_pt else body.format(**fmt_ctx)
        editorial_html.append(f"""                <div class="space-y-2">
                    <h3 class="font-title text-lg font-bold text-on-background">{esc(heading_txt)}</h3>
                    <p class="font-body text-on-surface-variant text-base leading-relaxed">{esc(body_txt)}</p>
                </div>""")

    faq_html = []
    for q, a in faqs:
        faq_html.append(f"""                <details class="glass-card rounded-xl px-4 py-1.5 group">
                    <summary class="min-h-[44px] flex items-center font-title text-sm font-bold text-on-background cursor-pointer group-open:text-accent transition-colors">{esc(q)}</summary>
                    <div class="mt-2 pb-2.5 text-on-surface-variant text-sm leading-relaxed">
                        <p>{esc(a)}</p>
                    </div>
                </details>""")

    from scripts import build_entity_hubs

    entity_cards = []
    if is_pt:
        entity_cards = [
            ("/pt/selecoes/brasil/", "Seleção Brasileira", "lime"),
            ("/pt/selecoes/portugal/", "Seleção Portuguesa", "lime"),
            ("/pt/clubes/flamengo/", "Flamengo", "cyan"),
            ("/pt/clubes/palmeiras/", "Palmeiras", "cyan"),
            ("/pt/clubes/benfica/", "SL Benfica", "amber"),
            ("/pt/clubes/porto/", "FC Porto", "amber"),
            ("/pt/clubes/sporting-cp/", "Sporting CP", "amber"),
        ]
    elif league_slug == "world-cup":
        entity_cards.append(
            (
                "/es/selecciones/" if is_es else "/nations/",
                "Todas las Selecciones" if is_es else "All Nation Hubs",
                "lime",
            )
        )
        for n in build_entity_hubs.NATION_HUB_CONFIGS:
            entity_cards.append(
                (
                    n["es_path"] if is_es else n["en_path"],
                    n["name_es"] if is_es else n["name_en"],
                    "cyan",
                )
            )
        entity_cards.append(
            (
                "/es/clubes/" if is_es else "/clubs/",
                "Hubs de Clubes" if is_es else "All Club Hubs",
                "amber",
            )
        )
    elif league_slug in ("champions-league", "europa-league"):
        entity_cards.append(
            (
                "/es/clubes/" if is_es else "/clubs/",
                "Todos los Clubes" if is_es else "All Club Hubs",
                "amber",
            )
        )
        for c in build_entity_hubs.CLUB_HUB_CONFIGS:
            entity_cards.append(
                (
                    c["es_path"] if is_es else c["en_path"],
                    c["name_es"] if is_es else c["name_en"],
                    "cyan",
                )
            )
        entity_cards.append(
            (
                "/es/selecciones/" if is_es else "/nations/",
                "Selecciones Campeonas" if is_es else "All Nation Hubs",
                "lime",
            )
        )
    elif league_slug == "ligue-1":
        entity_cards.append(
            (
                "/es/selecciones/francia/" if is_es else "/nations/france/",
                "Selección de Francia" if is_es else "France World Cup Hub",
                "cyan",
            )
        )
        entity_cards.append(
            (
                "/es/selecciones/" if is_es else "/nations/",
                "Todas las Selecciones" if is_es else "All Nation Hubs",
                "lime",
            )
        )
        entity_cards.append(
            (
                "/es/clubes/" if is_es else "/clubs/",
                "Todos los Clubes" if is_es else "All Club Hubs",
                "amber",
            )
        )
    else:
        matching_clubs = [
            c for c in build_entity_hubs.CLUB_HUB_CONFIGS if c["league_slug"] == league_slug
        ]
        for c in matching_clubs:
            entity_cards.append(
                (
                    c["es_path"] if is_es else c["en_path"],
                    c["name_es"] if is_es else c["name_en"],
                    "cyan",
                )
            )
        entity_cards.append(
            (
                "/es/clubes/" if is_es else "/clubs/",
                "Todos los Clubes" if is_es else "All Club Hubs",
                "amber",
            )
        )
        entity_cards.append(
            (
                "/es/selecciones/" if is_es else "/nations/",
                "Selecciones Campeonas" if is_es else "All Nation Hubs",
                "lime",
            )
        )

    entity_links_html = "\n".join(
        f'                <a href="{e_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-{e_hue} transition-colors">'
        f'<span class="font-headline text-lg italic uppercase fa-accent-{e_hue}">{esc(e_lbl)}</span>'
        f'<span class="material-symbols-outlined fa-accent-{e_hue} text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        for e_href, e_lbl, e_hue in entity_cards
    )
    entity_section_h2 = (
        f"CLUBES E SELEÇÕES EM DESTAQUE · {league_name.upper()}"
        if is_pt
        else (
            f"CLUBES Y SELECCIONES RELACIONADOS · {league_name.upper()}"
            if is_es
            else f"FEATURED CLUB & NATION HUBS · {league_name.upper()}"
        )
    )

    other_leagues = [c for c in LEAGUE_CONFIGS if c["slug"] != cfg["slug"]]
    cross_links_html = []
    for c in other_leagues:
        href = c["pt_path"] if is_pt else (c["es_path"] if is_es else c["en_path"])
        lbl = c["name_pt"] if is_pt else (c["name_es"] if is_es else c["name_en"])
        cross_links_html.append(
            f'<a href="{href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-accent/40 transition-colors">'
            f'<span class="font-headline text-lg italic uppercase text-on-background">{esc(lbl)}</span>'
            f'<span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        )
    if is_pt:
        league_guide_cards = [
            ("/pt/ligas/brasileirao/", "Brasileirão Série A", "lime"),
            ("/pt/ligas/copa-libertadores/", "Copa Libertadores", "amber"),
            ("/pt/", "Início do Playmaker", "cyan"),
        ]
    elif is_es:
        league_guide_cards = [
            ("/es/guias/juegos-wordle-futbol/", "Juegos Wordle de Fútbol", "cyan"),
            ("/es/guias/como-jugar/", f"Cómo Jugar los {mode_count} Modos", "amber"),
            ("/es/guias/estrategia-mas-o-menos/", "Estrategia Más o Menos", "cyan"),
            ("/es/guias/estrategia-destino-de-fichaje/", "Estrategia Destino de Fichaje", "amber"),
            ("/es/guias/estrategia-once-inicial/", "Estrategia Once Inicial", "cyan"),
            ("/es/guias/estrategia-top-fichajes/", "Estrategia Top Fichajes", "amber"),
            (
                "/es/guias/alternativas-trivia-futbol-diaria/",
                "Alternativas de Trivia Diaria",
                "cyan",
            ),
            (
                "/es/guias/trivia-futbol-2-jugadores/",
                "Trivia para 2 Jugadores",
                "amber",
            ),
        ]
    else:
        league_guide_cards = [
            ("/guides/football-wordle-games/", "Football Wordle Guide", "cyan"),
            ("/guides/how-to-play/", f"How to Play All {mode_count} Modes", "amber"),
            ("/guides/more-or-less-strategy/", "More or Less Strategy", "cyan"),
            ("/guides/transfer-destination-strategy/", "Transfer Destination Strategy", "amber"),
            ("/guides/linem-up-strategy/", "Lin'em Up Strategy", "cyan"),
            ("/guides/top-transfers-strategy/", "Top Transfers Strategy", "amber"),
            ("/guides/daily-football-trivia-alternatives/", "Daily Trivia Alternatives", "cyan"),
            ("/guides/2-player-football-trivia/", "2-Player Football Trivia", "amber"),
        ]
    for g_href, g_label, g_hue in league_guide_cards:
        cross_links_html.append(
            f'<a href="{g_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-{g_hue} transition-colors">'
            f'<span class="font-headline text-lg italic uppercase fa-accent-{g_hue}">{esc(g_label)}</span>'
            f'<span class="material-symbols-outlined fa-accent-{g_hue} text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        )

    hero_h1 = (
        f'TRIVIA {prep_pt_upper} <span class="text-primary-container neon-text-glow">{esc(league_name.upper())}</span>'
        if is_pt
        else (
            f'TRIVIA {prep_es_upper} <span class="text-primary-container neon-text-glow">{esc(league_name.upper())}</span>'
            if is_es
            else f'{esc(league_name.upper())} <span class="text-primary-container neon-text-glow">TRIVIA</span> GAMES'
        )
    )
    challenges_h2 = (
        f"JOGUE OS DESAFIOS {prep_pt_upper} {league_name.upper()} HOJE"
        if is_pt
        else (
            f"JUEGA LOS RETOS {prep_es_upper} {league_name.upper()} HOY"
            if is_es
            else f"PLAY TODAY'S {league_name.upper()} CHALLENGES"
        )
    )
    modes_pill = (
        f"{len(challenges)} MODOS INSTANTÂNEOS"
        if is_pt
        else (
            f"{len(challenges)} MODOS INSTANTÁNEOS"
            if is_es
            else f"{len(challenges)} INSTANT-PLAY MODES"
        )
    )
    editorial_h2 = (
        f"GUIA DE TRIVIA {prep_pt_upper} {league_name.upper()}"
        if is_pt
        else (
            f"GUÍA DE TRIVIA {prep_es_upper} {league_name.upper()}"
            if is_es
            else f"{league_name.upper()} TRIVIA & RECORD GUIDE"
        )
    )
    faq_h2 = (
        "PERGUNTAS FREQUENTES"
        if is_pt
        else ("PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS")
    )
    explore_h2 = (
        "EXPLORE MAIS LIGAS"
        if is_pt
        else ("EXPLORA MÁS LIGAS Y GUÍAS" if is_es else "EXPLORE MORE LEAGUES & GUIDES")
    )

    og_image_slug = cfg.get("og_image_slug")
    if is_pt:
        og_image_url = f"{SITE_URL}/assets/og/default-pt.png"
    else:
        og_image_url = (
            f"{SITE_URL}/assets/og/{og_image_slug}-{'es' if is_es else 'en'}.png"
            if og_image_slug
            else None
        )

    if is_pt:
        breadcrumb_nav_html = f"""            <nav aria-label="Navegação estrutural" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">Início</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <a href="{leagues_anchor}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">Ligas</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <span class="text-accent font-semibold">{esc(league_name)}</span>
            </nav>"""
    else:
        breadcrumb_nav_html = f"""            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <a href="{leagues_anchor}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Ligas" if is_es else "Leagues"}</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <span class="text-accent font-semibold">{esc(league_name)}</span>
            </nav>"""

    progress_aria = (
        "Progresso da Liga" if is_pt else ("Progreso de Liga" if is_es else "League Progress")
    )
    play_mode_aria = "Modo de jogo" if is_pt else ("Modo de juego" if is_es else "Play mode")
    pass_play_label = (
        "2P Passar e Jogar" if is_pt else ("2P Pasa y Juega" if is_es else "2P Pass & Play")
    )

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-1.5 sm:space-y-4">
{breadcrumb_nav_html}
            <h1 class="font-headline text-[32px] leading-[1.05] sm:text-5xl sm:leading-tight md:text-6xl italic uppercase tracking-tight text-on-background">
                {hero_h1}
            </h1>
            <p class="font-title text-xs leading-snug sm:text-lg sm:leading-normal text-on-surface-variant max-w-2xl mx-auto">
                {esc(hero_sub)}
            </p>
        </section>

        <section id="fa-league-hub-progress" data-league-slug="{esc(league_slug)}" data-league-name="{esc(league_name)}" class="min-h-[136px] sm:min-h-[76px]" aria-label="{progress_aria}"></section>

        <section class="space-y-3 sm:space-y-5">
            <div class="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-2 sm:pb-3">
                <div class="flex flex-wrap items-center gap-2 sm:gap-3">
                    <h2 class="font-title text-xs sm:text-sm font-bold uppercase tracking-widest text-on-surface-variant">{esc(challenges_h2)}</h2>
                    <span class="font-mono text-[11px] font-semibold uppercase tracking-wider text-accent/90 shrink-0">{esc(modes_pill)}</span>
                </div>
                <div id="fa-league-hub-mode-toggle" class="fa-lm-mode-toggle" role="group" aria-label="{play_mode_aria}">
                    <button type="button" class="fa-lm-mode-btn" data-lm-mode="solo" aria-pressed="true">
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">person</span>
                        <span>Solo</span>
                    </button>
                    <button type="button" class="fa-lm-mode-btn" data-lm-mode="pass-and-play" aria-pressed="false">
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">group</span>
                        <span>{pass_play_label}</span>
                    </button>
                </div>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
{chr(10).join(challenge_cards_html)}
            </div>
        </section>
{quiz_section_html}

{data_sections_html}

        <article class="glass-card rounded-2xl p-6 sm:p-8 space-y-6 border border-white/10">
            <h2 class="font-headline text-2xl sm:text-3xl italic uppercase text-accent tracking-wide">{esc(editorial_h2)}</h2>
            <div class="space-y-6">
{chr(10).join(editorial_html)}
            </div>
        </article>

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(faq_h2)}</h2>
            <div class="space-y-4">
{chr(10).join(faq_html)}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(entity_section_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{entity_links_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(explore_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {"".join(cross_links_html)}
            </div>
        </section>"""

    return render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=cfg["en_path"],
        es_path=cfg["es_path"],
        pt_path=cfg.get("pt_path"),
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="website",
        og_image_url=og_image_url,
        extra_scripts=["games/footy-league-hub.min.js", "games/league-quiz.js"],
        extra_stylesheets=[f"{asset_prefix}games/footy-league-hub.min.css?v={ASSET_VERSION}"],
        main_class="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-16 sm:pt-28 pb-12 space-y-4 sm:space-y-14",
        main_attrs=f'data-league-hub="true" data-league-slug="{esc(league_slug)}" data-league-name="{esc(league_name)}"',
    )


def _build_wordle_micro_trivia_payload(transfers_by_club, lang, game_prefix, home_href, mode_count):
    """Builds a deterministic Transfermarkt-verified record signings pool for the Wordle guide mini-puzzle."""
    is_es = lang == "es"
    if not transfers_by_club:
        transfers_csv = os.path.join(
            os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
            "daily_transfer_games.csv",
        )
        transfers_by_club = defaultdict(dict)
        if os.path.isfile(transfers_csv):
            with open(transfers_csv, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    club = row.get("selected_club", "").strip()
                    fee = float(row.get("transfer_fee") or 0)
                    date_str = row.get("transfer_date", "").strip()
                    year = date_str[:4] if len(date_str) >= 4 else ""
                    key = (row["player_name"].strip(), club, year)
                    if (
                        key not in transfers_by_club[club]
                        or fee > transfers_by_club[club][key]["fee"]
                    ):
                        transfers_by_club[club][key] = {
                            "player_name": row["player_name"].strip(),
                            "to_club": club,
                            "fee": fee,
                            "fee_str": format_eur(fee),
                            "year": year,
                        }

    all_transfers = []
    for club_records in transfers_by_club.values():
        for rec in club_records.values():
            if rec.get("player_name") and float(rec.get("fee") or 0) > 0:
                all_transfers.append(rec)

    all_transfers.sort(
        key=lambda r: (
            -float(r.get("fee") or 0),
            r.get("player_name", "").lower(),
            r.get("year", ""),
        )
    )

    seen_players = set()
    answers = []
    for rec in all_transfers:
        pname = rec["player_name"].strip()
        pkey = pname.lower()
        if pkey in seen_players:
            continue
        seen_players.add(pkey)
        hint_parts = [rec.get("fee_str") or format_eur(rec.get("fee", 0))]
        if rec.get("to_club"):
            hint_parts.append(rec["to_club"])
        if rec.get("year"):
            hint_parts.append(rec["year"])
        answers.append({"n": pname, "h": " · ".join(hint_parts)})
        if len(answers) >= 35:
            break

    return {
        "lang": "es" if is_es else "en",
        "entityType": "guide",
        "entitySlug": "juegos-wordle-futbol" if is_es else "football-wordle-games",
        "entityName": "Juegos Wordle de Fútbol" if is_es else "Football Wordle Games",
        "prompt": (
            "Mini-Puzzle Diario: Nombra 5 fichajes récord verificados de fútbol"
            if is_es
            else "Daily Mini-Puzzle: Name 5 verified record football signings"
        ),
        "targetCount": min(5, len(answers)),
        "totalPool": len(answers),
        "ctaHref": f"{game_prefix}top_transfers.html",
        "ctaLabel": "Jugar Top Fichajes" if is_es else "Play Full Top Transfers",
        "secondaryCtaHref": home_href,
        "secondaryCtaLabel": (
            f"Ver los {mode_count} Modos Diarios"
            if is_es
            else f"Explore All {mode_count} Daily Modes"
        ),
        "answers": answers,
    }


def render_wordle_guide(games, lang, date_modified=None, transfers_by_club=None):
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    mode_count = len(games)
    games_by_id = {g["id"]: g for g in games}
    mode_names = [g["name_es"] if is_es else g["name"] for g in games]
    mode_list = _format_mode_list(mode_names, is_es=is_es)
    linem_name = games_by_id.get("linem_up", {}).get(
        "name_es" if is_es else "name", "Once Inicial" if is_es else "Lin'em Up"
    )
    teammates_name = games_by_id.get("teammates", {}).get(
        "name_es" if is_es else "name", "Compañeros" if is_es else "Teammates"
    )
    top_scorers_lives = games_by_id.get("top_scorers", {}).get("initialLives", 6)

    asset_prefix = "../../../" if is_es else "../../"
    en_path = GUIDE_ROUTES["football_wordle"]["en_path"]
    es_path = GUIDE_ROUTES["football_wordle"]["es_path"]
    canonical_path = es_path if is_es else en_path
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    home_href = "/es/" if is_es else "/"
    guides_anchor = (
        GUIDE_ROUTES["guides_index"]["es_path"]
        if is_es
        else GUIDE_ROUTES["guides_index"]["en_path"]
    )
    game_prefix = "/es/games/" if is_es else "/games/"

    if is_es:
        title = "Mejores Juegos Wordle de Fútbol Gratis (2026) | Playmaker"
        description = (
            f"Compara los 6 formatos diarios de juegos Wordle de fútbol y juega gratis sin registro "
            f"los {mode_count} modos de Playmaker con datos verificados de Transfermarkt."
        )
        h1_html = 'JUEGOS <span class="text-primary-container neon-text-glow">WORDLE DE FÚTBOL</span> DIARIOS'
        subtitle = (
            f"Comparativa objetiva de los seis formatos diarios de trivia futbolística y guía completa "
            f"de los {mode_count} modos gratuitos de Playmaker respaldados por Transfermarkt."
        )
        direct_answer_title = "RESPUESTA DIRECTA"
        direct_answer = (
            f"Los juegos diarios tipo Wordle de fútbol en 2026 se agrupan en seis grandes formatos: "
            f"trayectoria de carrera, once incompleto (Missing XI), compañeros de equipo, costes de "
            f"fichajes, cuadrícula de doble criterio y trivia inversa. Playmaker reúne los seis "
            f"formatos a través de {mode_count} modos diarios gratuitos sin registro en un solo arcade web: "
            f"{mode_list}. Todos se reinician a las 00:00 UTC, ofrecen 7 días de archivo y utilizan "
            f"datos verificados de Transfermarkt actualizados a junio de 2026."
        )
        comparison_h2 = "COMPARATIVA DE LOS 6 FORMATOS DIARIOS DE WORDLE DE FÚTBOL"
        comparison_pill = "6 FORMATOS · GUÍA OBJETIVA"
        comparison_cols = (
            "Formato",
            "Mecánica Principal",
            "Estructura de Pistas",
            "Habilidad Evaluada",
            "Modo Equivalente en Playmaker",
        )
        comparison_rows = [
            (
                "Trayectoria de Carrera",
                "Reconstruir clubes anteriores o deducir un jugador mediante su historial de traspasos",
                "Cronología de clubes, años de llegada y costes paso a paso",
                "Memoria de carreras, ligas y movimientos de mercado",
                [
                    ("Destino de Fichaje", f"{game_prefix}transfer_destination.html"),
                    ("Cadena de Jugadores", f"{game_prefix}player_chain.html"),
                ],
            ),
            (
                "Once Incompleto (Missing XI)",
                "Completar titulares ocultos de una alineación oficial de un partido histórico",
                "Formación táctica en campo, dorsal y bandera de nacionalidad",
                "Memoria táctica de finales, clásicos y dorsales históricos",
                [("Once Inicial (Quiz Missing XI)", f"{game_prefix}linem_up.html")],
            ),
            (
                "Compañeros de Equipo",
                "Identificar un futbolista o sus socios de vestuario a partir de partidos y clubes compartidos",
                "Compañeros revelados por orden de partidos juntos o retratos con clubes compartidos",
                "Conocimiento de plantillas, vestuarios y sociedades ofensivas",
                [
                    ("Jugó Con", f"{game_prefix}played_with.html"),
                    ("Compañeros", f"{game_prefix}teammates.html"),
                ],
            ),
            (
                "Costes de Fichajes",
                "Adivinar los fichajes récord de un club o selección, o deducir el club comprador común",
                "Importes verificados en euros, año de fichaje y orden progresivo de coste",
                "Dominio del mercado de fichajes en LaLiga, Premier League y Europa",
                [
                    ("Top Fichajes", f"{game_prefix}top_transfers.html"),
                    ("Conexión de Clubes", f"{game_prefix}club_connect.html"),
                ],
            ),
            (
                "Cuadrícula de Doble Criterio",
                "Nombrar futbolistas que cumplen simultáneamente dos condiciones de club, liga o país",
                "Intersección de dos criterios con pistas de club, posición y nivel de rareza",
                "Pensamiento cruzado entre clubes, ligas y selecciones",
                [
                    ("Esto y Aquello", f"{game_prefix}this_and_that.html"),
                    ("Pasaporte FC", f"{game_prefix}passport_fc.html"),
                ],
            ),
            (
                "Trivia Inversa",
                "Completar tablas de criterios evitando deliberadamente a la figura excluida del día",
                "Tres tablas simultáneas con restricción negativa y aciertos cruzados",
                "Amplitud de plantilla más allá de las respuestas obvias",
                [("Cualquiera Menos", f"{game_prefix}anyone_but.html")],
            ),
        ]
        editorial_sections = [
            (
                "Por qué los juegos tipo Wordle de fútbol enganchan a millones de aficionados",
                "El éxito de Wordle demostró que los mejores juegos de navegador combinan sesiones "
                "rápidas de tres minutos, un mismo reto diario compartido por toda la comunidad y "
                "resultados en cuadrícula sin spoilers. En el fútbol, esta fórmula evoluciona de letras "
                "a memoria deportiva: fichajes millonarios, compañeros de vestuario, nacionalidades "
                f"insólitas y onces iniciales de partidos legendarios. En lugar de abrir {mode_count} páginas "
                f"distintas cada mañana, Playmaker concentra los seis formatos más populares en {mode_count} "
                "modos gratuitos sin muros de pago ni cuentas obligatorias.",
            ),
            (
                "Cómo elegir tu reto diario según tu punto fuerte futbolístico",
                "No todos los aficionados recuerdan el fútbol de la misma manera. Si sigues el mercado "
                "de verano y los traspasos históricos, empieza por Top Fichajes, Destino de Fichaje y "
                "Conexión de Clubes. Si prefieres estadísticas puras de goleadores en LaLiga (La Liga), "
                "Premier League, Serie A, Bundesliga, Ligue 1 o Champions League, Máximos Goleadores te da "
                f"{top_scorers_lives} vidas para completar rankings de 10 puestos. Para los especialistas en trayectorias y "
                f"vestuarios, Cadena de Jugadores, Jugó Con, {teammates_name} y Pasaporte FC ponen a prueba "
                "conexiones entre clubes, retratos y países, mientras que Esto y Aquello, Cualquiera "
                f"Menos y {linem_name} ofrecen tableros cruzados y alineaciones tácticas completas.",
            ),
            (
                "Datos verificados de Transfermarkt y sistema de apelación VAR",
                "Uno de los mayores problemas de las trivias de fútbol en internet son las bases de datos "
                f"desactualizadas o ambiguas. Playmaker fundamenta sus {mode_count} modos en registros verificados de "
                "Transfermarkt actualizados a junio de 2026 (y actas oficiales de la UEFA, la FIFA y "
                f"ligas domésticas para {linem_name}). Además, los modos compatibles incorporan un botón de "
                "revisión VAR que permite apelar en tiempo real si crees que un traspaso o partido oficial "
                "debería contar como válido.",
            ),
        ]
        faqs = [
            (
                "¿En qué se diferencian los seis formatos diarios de Wordle de fútbol?",
                "Cada formato evalúa un ángulo distinto de la memoria futbolística: Trayectoria de Carrera sigue clubes e historial de fichajes, Once Incompleto reconstruye alineaciones tácticas, Compañeros evalúa vínculos de vestuario, Costes de Fichajes mide memoria del mercado, Cuadrícula de Doble Criterio cruza dos condiciones y Trivia Inversa te obliga a evitar la respuesta excluida.",
            ),
            (
                "¿Qué modos diarios incluye Playmaker en 2026?",
                f"Playmaker incluye {mode_count} modos activos gratuitos sin registro: {mode_list}.",
            ),
            (
                "¿Cuál es el mejor formato para empezar si sigues LaLiga y la Champions League?",
                f"Si sigues de cerca LaLiga (La Liga), la Premier League y la Champions League, Máximos Goleadores, Top Fichajes y {linem_name} ofrecen pistas inmediatas de goles, importes, dorsales y nacionalidades para entrar en ritmo desde la primera partida.",
            ),
            (
                "¿Los juegos Wordle de fútbol de Playmaker requieren cuenta?",
                "No. Todos los puzzles se juegan al instante en el navegador sin registro ni descargas, y tus estadísticas y rachas se guardan en localStorage.",
            ),
            (
                "¿A qué hora salen los nuevos retos diarios?",
                f"Los {mode_count} modos diarios de Playmaker se actualizan simultáneamente a las 00:00 UTC e incluyen un archivo jugable de los últimos 7 días.",
            ),
            (
                "¿Qué datos verifican las respuestas de Playmaker?",
                f"Todas las respuestas se verifican con registros de Transfermarkt actualizados a junio de 2026, junto con registros oficiales de la UEFA, la FIFA y ligas domésticas para {linem_name}.",
            ),
        ]
    else:
        title = "Best Daily Football Wordle Games (2026 Guide) | Playmaker"
        description = (
            f"Compare 6 daily football Wordle formats and play all {mode_count} free "
            f"Transfermarkt-backed Playmaker soccer trivia modes in your browser with zero sign-up."
        )
        h1_html = 'BEST DAILY <span class="text-primary-container neon-text-glow">FOOTBALL WORDLE</span> GAMES'
        subtitle = (
            f"Objective side-by-side comparison of six daily football Wordle formats plus all "
            f"{mode_count} free Transfermarkt-backed Playmaker challenges—no sign-up required."
        )
        direct_answer_title = "DIRECT ANSWER"
        direct_answer = (
            f"Daily football Wordle and soccer trivia games fall into six core formats: Career Path, "
            f"Missing XI, Teammates, Transfer Fees, Dual-Criteria Grid, and Inverse Trivia. Playmaker "
            f"covers all six formats across {mode_count} free zero-sign-up browser puzzles in one hub: "
            f"{mode_list}. Every mode resets daily "
            f"at 00:00 UTC, includes a 7-day playable archive, and is grounded in verified Transfermarkt "
            f"data updated to June 2026."
        )
        comparison_h2 = "6 DAILY FOOTBALL WORDLE FORMATS COMPARED"
        comparison_pill = "6 FORMATS · OBJECTIVE BREAKDOWN"
        comparison_cols = (
            "Format",
            "Core Mechanic",
            "Clue Structure",
            "Skill Tested",
            "Matching Playmaker Mode",
        )
        comparison_rows = [
            (
                "Career Path",
                "Trace a player's club history step-by-step or deduce a mystery player from expanding club links",
                "Chronological club stops, transfer years, and fee clues revealed progressively",
                "Transfer timeline recall and multi-league career mapping",
                [
                    ("Transfer Destination", f"{game_prefix}transfer_destination.html"),
                    ("Player Chain", f"{game_prefix}player_chain.html"),
                ],
            ),
            (
                "Missing XI",
                "Fill in hidden starters from an official historic match starting lineup",
                "Pitch formation slots, shirt numbers, and nationality flags",
                "Tactical memory of classic matches, finals, and squad numbers",
                [("Lin'em Up (Missing XI Football Quiz)", f"{game_prefix}linem_up.html")],
            ),
            (
                "Teammates",
                "Identify a mystery footballer or their career teammates via shared appearances and clubs",
                "Teammate cards ranked by shared matches or portrait rounds with shared-club hints",
                "Dressing-room partnerships, squad eras, and player recognition",
                [
                    ("Played With", f"{game_prefix}played_with.html"),
                    ("Teammates", f"{game_prefix}teammates.html"),
                ],
            ),
            (
                "Transfer Fees",
                "Name a club or nation's top record signings or deduce the buying club behind five signings",
                "Verified EUR fees, arrival years, and cheapest-to-priciest card progression",
                "Transfer-window market knowledge and fee benchmarks",
                [
                    ("Top Transfers", f"{game_prefix}top_transfers.html"),
                    ("Club Connect", f"{game_prefix}club_connect.html"),
                ],
            ),
            (
                "Dual-Criteria Grid",
                "Name footballers who satisfy two overlapping club, league, or nationality criteria at once",
                "Dual-condition board intersections with club, position, and rarity tiers",
                "Cross-league recall and intersectional squad deduction",
                [
                    ("This & That", f"{game_prefix}this_and_that.html"),
                    ("Passport FC", f"{game_prefix}passport_fc.html"),
                ],
            ),
            (
                "Inverse Trivia",
                "Complete criteria tables while deliberately avoiding a banned daily superstar",
                "Three simultaneous criteria tables with negative-constraint validation",
                "Depth of squad knowledge beyond the single most obvious answer",
                [("Anyone But", f"{game_prefix}anyone_but.html")],
            ),
        ]
        editorial_sections = [
            (
                "Why Daily Football Wordle and Soccer Trivia Games Took Over",
                "Wordle proved that the best daily web games take three minutes, give every fan the exact "
                "same puzzle, and end with a spoiler-free emoji grid you can drop in a group chat. "
                "Football and soccer trivia adapts that loop to squad memory, transfer fees, club career "
                "paths, teammate links, and iconic starting XIs. Instead of juggling separate bookmark tabs "
                f"for one-off quizzes, Playmaker brings all six major daily formats together across {mode_count} "
                "complementary puzzles under one roof with zero login walls and instant loading on desktop or mobile.",
            ),
            (
                "Matching Each Daily Format to Your Football Knowledge",
                "Different fans remember football through different lenses. Transfer-window obsessives "
                "gravitate toward Top Transfers, Transfer Destination, and Club Connect, where fee tiers "
                "and arrival years unlock the board. Goalscoring historians love Top Scorers, which grants "
                f"{top_scorers_lives} lives across Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Champions League, "
                "and club leaderboards. Career-path and dressing-room detectives thrive in Player Chain, "
                f"Played With, {teammates_name}, and Passport FC, while tactical and crossover specialists can test "
                f"themselves on This & That, Anyone But, and {linem_name}'s full-pitch historic starting XI puzzles.",
            ),
            (
                "Verified Transfermarkt Grounding and Automated VAR Appeals",
                "Nothing breaks a daily football Wordle streak faster than outdated club histories or "
                f"inconsistent rules. Playmaker grounds all {mode_count} modes in verified Transfermarkt records "
                f"updated to June 2026 (plus official UEFA, FIFA, and domestic league sheets for {linem_name}) "
                "and publishes transparent coverage notes on every board. If you ever believe a legitimate "
                "transfer or appearance was missed on a VAR-enabled board, the built-in Video Assistant "
                "Referee (VAR) button lets you submit a real-time appeal mid-match.",
            ),
        ]
        faqs = [
            (
                "How do the six daily football Wordle formats compare?",
                "Each format tests a distinct memory skill: Career Path focuses on club-by-club transfer timelines, Missing XI tests historic match lineups and squad numbers, Teammates focuses on shared dressing rooms and portraits, Transfer Fees tests record market valuations, Dual-Criteria Grid tests overlapping club/country intersections, and Inverse Trivia tests squad depth while excluding a banned star.",
            ),
            (
                "How many daily soccer trivia games are on Playmaker?",
                f"Playmaker features {mode_count} active daily modes: {mode_list}.",
            ),
            (
                "Which daily football trivia format should I play first?",
                f"Start with Transfer Destination or Player Chain if you enjoy career-path deduction, {linem_name} if you love classic starting XIs, {teammates_name} or Played With if you excel at squad chemistry, or Top Transfers and Top Scorers for stat leaderboards.",
            ),
            (
                "Are Playmaker's football Wordle games free without sign-up?",
                "Yes. Every mode is 100% free with no account, app download, or paywall. Your streaks and daily results are saved locally in your browser.",
            ),
            (
                "When do new daily football Wordle puzzles go live?",
                f"All {mode_count} Playmaker challenges reset simultaneously every day at 00:00 UTC, and you can also play the previous 7 days through the built-in archive.",
            ),
            (
                "Where does Playmaker get its football and soccer trivia data?",
                f"All transfer fees, career paths, appearances, and goal tallies are sourced from verified Transfermarkt records updated to June 2026, alongside official UEFA, FIFA, and domestic league records for {linem_name}.",
            ),
        ]

    wordle_guides_path = (
        GUIDE_ROUTES["guides_index"]["es_path"]
        if is_es
        else GUIDE_ROUTES["guides_index"]["en_path"]
    )
    jsonld_obj = {
        "@context": "https://schema.org",
        "@graph": [
            build_organization_node(games=games, lang=lang),
            build_website_node(lang=lang),
            build_article_node(
                canonical_url=canonical_url,
                headline=title.replace(" | Playmaker", ""),
                description=description,
                lang=lang,
                date_modified=resolved_date_modified,
                image=_resolve_hub_og_image_url(canonical_path, lang),
            ),
            build_breadcrumb_node(
                [
                    ("Inicio" if is_es else "Home", home_url),
                    ("Guías" if is_es else "Guides", f"{SITE_URL}{wordle_guides_path}"),
                    (
                        "Juegos Wordle de Fútbol" if is_es else "Football Wordle Games",
                        canonical_url,
                    ),
                ]
            ),
            build_faq_node(faqs),
        ],
    }

    rows_html = []
    mode_cards_html = []
    for g in games:
        gid = g["id"]
        name = g["name_es"] if is_es else g["name"]
        obj = g["geoSummary_es"] if is_es else g["geoSummary"]
        fmt = g["difficultyFormat_es"] if is_es else g["difficultyFormat"]
        hue = accent_hue_from_hex(g.get("accentHex", "#10b981"))
        lives_txt = esc(format_lives_label(g, lang=lang))
        play_txt = "Jugar" if is_es else "Play"
        rows_html.append(f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-1 pr-4 font-bold fa-accent-{hue}"><a href="{game_prefix}{gid}.html" class="inline-flex items-center min-h-[44px] hover:underline">{esc(name)}</a></td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(obj)}</td>
                            <td class="py-3 px-4 text-center font-mono text-xs text-on-background">{lives_txt}</td>
                            <td class="py-3 px-4 text-on-surface-variant text-xs">{esc(fmt)}</td>
                            <td class="py-1 pl-4 text-right"><a href="{game_prefix}{gid}.html" class="inline-flex items-center justify-center gap-1 min-h-[44px] px-3 py-2 rounded-full font-mono text-[11px] uppercase border transition-colors fa-accent-badge-{hue}">{play_txt}</a></td>
                        </tr>""")
        mode_cards_html.append(f"""                <article class="rounded-xl border border-white/10 bg-white/5 p-4 space-y-2.5">
                    <div class="flex items-center justify-between gap-2">
                        <h3 class="font-bold text-sm fa-accent-{hue}"><a href="{game_prefix}{gid}.html" class="inline-flex items-center min-h-[44px] hover:underline">{esc(name)}</a></h3>
                        <a href="{game_prefix}{gid}.html" class="inline-flex items-center justify-center gap-1 min-h-[44px] px-4 py-2 rounded-full font-mono text-[11px] uppercase border transition-colors shrink-0 fa-accent-badge-{hue}">{play_txt}</a>
                    </div>
                    <p class="text-xs leading-relaxed text-on-surface-variant">{esc(obj)}</p>
                    <div class="flex flex-wrap items-center gap-2 font-mono text-[11px] text-on-surface-variant pt-1">
                        <span class="font-semibold text-on-background">{lives_txt}</span>
                        <span aria-hidden="true">·</span>
                        <span>{esc(fmt)}</span>
                    </div>
                </article>""")

    editorial_html = "\n".join(
        f"""                <div class="space-y-2">
                    <h2 class="font-headline text-2xl italic uppercase text-on-background">{esc(h)}</h2>
                    <p class="font-body text-on-surface-variant text-base leading-relaxed">{esc(p)}</p>
                </div>"""
        for h, p in editorial_sections
    )

    faq_html = render_faq_details_html(faqs)

    league_links = "".join(
        f'<a href="{c["es_path"] if is_es else c["en_path"]}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-accent/40 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase text-on-background">{esc(c["name_es"] if is_es else c["name_en"])}</span>'
        f'<span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        for c in LEAGUE_CONFIGS
    )
    companion_href = (
        GUIDE_ROUTES["how_to_play"]["es_path"] if is_es else GUIDE_ROUTES["how_to_play"]["en_path"]
    )
    companion_lbl = (
        f"Cómo Jugar los {mode_count} Modos" if is_es else f"How to Play All {mode_count} Modes"
    )

    comparison_rows_html = []
    comparison_cards_html = []
    for fmt_name, mechanic, clues, skill, mode_links in comparison_rows:
        links_html = " · ".join(
            f'<a href="{href}" class="inline-flex items-center min-h-[44px] text-accent hover:underline font-semibold">{esc(lbl)}</a>'
            for lbl, href in mode_links
        )
        card_pills_html = "\n".join(
            f'                        <a href="{href}" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-full border border-accent/30 bg-accent/10 text-accent text-xs font-semibold hover:bg-accent/20 transition-colors">{esc(lbl)} →</a>'
            for lbl, href in mode_links
        )
        comparison_rows_html.append(f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{esc(fmt_name)}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(mechanic)}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(clues)}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(skill)}</td>
                            <td class="py-1 pl-4 whitespace-nowrap">{links_html}</td>
                        </tr>""")
        comparison_cards_html.append(f"""                <article class="rounded-xl border border-white/10 bg-white/5 p-4 space-y-2.5">
                    <h3 class="text-sm font-bold text-on-background">{esc(fmt_name)}</h3>
                    <p class="text-xs leading-relaxed text-on-surface-variant">{esc(mechanic)}</p>
                    <p class="text-xs leading-relaxed text-on-surface-variant"><span class="font-semibold text-on-background">{esc(comparison_cols[2])}:</span> {esc(clues)}</p>
                    <p class="text-xs leading-relaxed text-on-surface-variant"><span class="font-semibold text-on-background">{esc(comparison_cols[3])}:</span> {esc(skill)}</p>
                    <div class="flex flex-wrap gap-2 pt-1">
{card_pills_html}
                    </div>
                </article>""")

    comparison_mobile_cards_html = f"""            <div class="sm:hidden space-y-3" data-wordle-mobile-cards="formats">
{chr(10).join(comparison_cards_html)}
            </div>"""

    playmaker_modes_mobile_cards_html = f"""            <div class="sm:hidden space-y-3" data-wordle-mobile-cards="modes">
{chr(10).join(mode_cards_html)}
            </div>"""

    comparison_caption = (
        "Comparativa de formatos y mecánicas de juegos Wordle de fútbol diarios"
        if is_es
        else "Comparison of daily football Wordle game formats and mechanics"
    )
    playmaker_modes_caption = (
        f"Todos los {mode_count} modos diarios de trivia de fútbol de Playmaker: objetivos, vidas y formatos"
        if is_es
        else f"All {mode_count} Playmaker daily football trivia modes: objectives, lives, and formats"
    )

    comparison_table_html = f"""                <table class="w-full text-left border-collapse text-sm">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(comparison_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{esc(comparison_cols[0])}</th>
                            <th scope="col" class="py-3 px-4">{esc(comparison_cols[1])}</th>
                            <th scope="col" class="py-3 px-4">{esc(comparison_cols[2])}</th>
                            <th scope="col" class="py-3 px-4">{esc(comparison_cols[3])}</th>
                            <th scope="col" class="py-3 pl-4">{esc(comparison_cols[4])}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5">
{chr(10).join(comparison_rows_html)}
                    </tbody>
                </table>"""

    playmaker_modes_table_html = f"""                <table class="w-full text-left border-collapse text-sm">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(playmaker_modes_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{"Modo" if is_es else "Mode"}</th>
                            <th scope="col" class="py-3 px-4">{"Objetivo" if is_es else "Objective"}</th>
                            <th scope="col" class="py-3 px-4 text-center">{"Vidas" if is_es else "Lives"}</th>
                            <th scope="col" class="py-3 px-4">{"Formato" if is_es else "Format"}</th>
                            <th scope="col" class="py-3 pl-4 text-right">{"Acción" if is_es else "Launch"}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5">
{chr(10).join(rows_html)}
                    </tbody>
                </table>"""

    from scripts import build_entity_hubs

    wordle_payload = _build_wordle_micro_trivia_payload(
        transfers_by_club=transfers_by_club,
        lang=lang,
        game_prefix=game_prefix,
        home_href=home_href,
        mode_count=mode_count,
    )
    micro_trivia_html = build_entity_hubs._render_micro_trivia_section(wordle_payload)

    switcher_specs = (
        ("transfer_destination", "Trayectoria" if is_es else "Career Path"),
        ("linem_up", "Once Incompleto" if is_es else "Missing XI"),
        ("played_with", "Compañeros" if is_es else "Teammates"),
        ("top_transfers", "Fichajes" if is_es else "Transfer Fees"),
        ("this_and_that", "Cuadrícula" if is_es else "Dual-Criteria Grid"),
        ("anyone_but", "Trivia Inversa" if is_es else "Inverse Trivia"),
    )
    switcher_cards_html = []
    for gid, format_label in switcher_specs:
        g_obj = games_by_id.get(gid, {})
        mode_name = g_obj.get("name_es" if is_es else "name", gid)
        hue = accent_hue_from_hex(g_obj.get("accentHex", "#10b981"))
        switcher_cards_html.append(
            f'                <a href="{game_prefix}{gid}.html" data-wordle-format="{gid}" '
            f'class="glass-card rounded-xl px-3 py-2.5 min-h-[44px] flex flex-col justify-between gap-0.5 '
            f'border border-white/10 hover:border-accent/50 transition-colors group">'
            f'<span class="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">{esc(format_label)}</span>'
            f'<span class="flex items-center justify-between gap-1 font-headline text-base italic uppercase fa-accent-{hue} leading-tight">'
            f"<span>{esc(mode_name)}</span>"
            f'<span class="material-symbols-outlined text-[15px] shrink-0 group-hover:translate-x-0.5 transition-transform" aria-hidden="true">arrow_forward</span>'
            f"</span></a>"
        )
    switcher_heading = (
        "ELIGE UN FORMATO WORDLE PARA JUGAR AL INSTANTE"
        if is_es
        else "INSTANT-PLAY 6-FORMAT WORDLE SWITCHER"
    )
    switcher_pill = "6 FORMATOS · SIN REGISTRO" if is_es else "6 FORMATS · ZERO SIGN-UP"
    format_switcher_html = f"""        <section data-wordle-format-switcher="true" aria-label="{esc(switcher_heading)}" class="space-y-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
                <h2 class="font-title text-xs sm:text-sm font-bold uppercase tracking-widest text-on-background">{esc(switcher_heading)}</h2>
                <span class="font-mono text-[11px] text-accent uppercase tracking-wider">{esc(switcher_pill)}</span>
            </div>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
{chr(10).join(switcher_cards_html)}
            </div>
        </section>"""

    main_html = f"""        <div class="space-y-5">
        <section class="text-center max-w-3xl mx-auto space-y-2">
            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <a href="{guides_anchor}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Guías" if is_es else "Guides"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <span class="text-accent font-semibold">{"Juegos Wordle de Fútbol" if is_es else "Football Wordle Games"}</span>
            </nav>
            <h1 class="font-headline text-3xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-sm sm:text-base text-on-surface-variant max-w-2xl mx-auto">{esc(subtitle)}</p>
        </section>

{micro_trivia_html}

{format_switcher_html}
        </div>

        <section class="glass-card rounded-2xl p-6 border border-accent/25 bg-accent/5 space-y-2">
            <div class="font-mono text-xs uppercase tracking-widest text-accent font-bold">{direct_answer_title}</div>
            <p class="font-body text-base text-on-background leading-relaxed">{esc(direct_answer)}</p>
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="wordle-format-comparison-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(comparison_h2)}</h2>
                <span class="font-mono text-xs fa-accent-cyan uppercase">{esc(comparison_pill)}</span>
            </div>
{comparison_mobile_cards_html}
            <div class="hidden sm:block">
{render_scrollable_table_wrapper(comparison_table_html, "wordle-format-comparison-heading")}
            </div>
{render_table_source_note("playmaker_catalog", lang)}
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="playmaker-modes-comparison-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{f"LOS {mode_count} MODOS DIARIOS DE PLAYMAKER" if is_es else f"ALL {mode_count} PLAYMAKER DAILY MODES COMPARED"}</h2>
                <span class="font-mono text-xs text-accent uppercase">{"GRATIS · SIN REGISTRO" if is_es else "FREE · ZERO SIGN-UP"}</span>
            </div>
{playmaker_modes_mobile_cards_html}
            <div class="hidden sm:block">
{render_scrollable_table_wrapper(playmaker_modes_table_html, "playmaker-modes-comparison-heading")}
            </div>
{render_table_source_note("playmaker_catalog", lang)}
        </section>

        <article class="glass-card rounded-2xl p-6 sm:p-8 space-y-6 border border-white/10">
{editorial_html}
        </article>

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS"}</h2>
            <div class="space-y-4">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"EXPLORA HUBS DE LIGAS Y REGLAS" if is_es else "EXPLORE LEAGUE HUBS & RULES"}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {league_links}
                <a href="{companion_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-amber transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-amber">{esc(companion_lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-amber text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
            </div>
        </section>"""

    return render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=GUIDE_ROUTES["football_wordle"].get("pt_path"),
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="article",
        extra_scripts=["games/entity-micro-trivia.js"],
    )


def render_how_to_play_guide(games, lang, date_modified=None):
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    mode_count = len(games)
    games_by_id = {g["id"]: g for g in games}
    linem_name = games_by_id.get("linem_up", {}).get(
        "name_es" if is_es else "name", "Once Inicial" if is_es else "Lin'em Up"
    )
    teammates_cfg = games_by_id.get("teammates", {"initialLives": 0})
    teammates_name = teammates_cfg.get(
        "name_es" if is_es else "name", "Compañeros" if is_es else "Teammates"
    )
    teammates_lives_lbl = format_lives_label(teammates_cfg, lang=lang)
    five_life_names = [
        g["name_es"] if is_es else g["name"] for g in games if g.get("initialLives", 5) == 5
    ]
    five_life_count = len(five_life_names)
    five_life_list = _format_mode_list(five_life_names, is_es=is_es)
    top_scorers_lives = games_by_id.get("top_scorers", {}).get("initialLives", 6)
    club_connect_lives = games_by_id.get("club_connect", {}).get("initialLives", 3)

    asset_prefix = "../../../" if is_es else "../../"
    en_path = GUIDE_ROUTES["how_to_play"]["en_path"]
    es_path = GUIDE_ROUTES["how_to_play"]["es_path"]
    canonical_path = es_path if is_es else en_path
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    home_href = "/es/" if is_es else "/"
    guides_anchor = (
        GUIDE_ROUTES["guides_index"]["es_path"]
        if is_es
        else GUIDE_ROUTES["guides_index"]["en_path"]
    )
    game_prefix = "/es/games/" if is_es else "/games/"
    var_modes, fixed_modes = get_var_mode_lists(games, lang=lang)
    var_list_str = format_localized_list(var_modes, lang=lang)
    fixed_list_str = format_localized_list(fixed_modes, lang=lang)

    if is_es:
        title = f"Cómo Jugar a Playmaker: Reglas de {mode_count} Modos | Playmaker"
        description = (
            "Guía completa con reglas, número de vidas, pistas, sistema VAR y consejos ganadores "
            f"para los {mode_count} modos diarios de trivia de fútbol de Playmaker."
        )
        h1_html = (
            'CÓMO JUGAR A <span class="text-primary-container neon-text-glow">PLAYMAKER</span>'
        )
        subtitle = (
            "Reglas claras, estrategias por modo, revisión VAR y consejos para mantener tu racha "
            f"en los {mode_count} desafíos diarios de fútbol."
        )
        direct_answer_title = "RESUMEN RÁPIDO"
        direct_answer = (
            f"Para jugar a Playmaker elige cualquiera de los {mode_count} modos diarios, escribe nombres de "
            "futbolistas o clubes en el buscador con autocompletado y resuelve el tablero antes de "
            f"quedarte sin vidas ({club_connect_lives} vidas en Conexión de Clubes, {top_scorers_lives} en Máximos Goleadores, "
            f"5 en los modos de 5 vidas y {teammates_lives_lbl.lower()} en {teammates_name}). "
            "Todos los juegos son gratuitos, sin registro, se reinician a las 00:00 "
            f"UTC e incluyen archivo de 7 días, además de apelación Revisar VAR en los {len(var_modes)} modos con VAR activo."
        )
        var_heading = "Sistema VAR, Archivo de 7 Días y Rachas Locales"
        var_body = (
            "Cada partido en Playmaker se respalda con datos de Transfermarkt actualizados a junio de "
            f"2026 (y actas oficiales de la UEFA y la FIFA en {linem_name}). En los {len(var_modes)} modos con VAR "
            f"activo ({var_list_str}), si un fallo te parece discutible puedes pulsar Revisar VAR para que el motor "
            f"automatizado verifique tu respuesta sin salir de la partida. Los {len(fixed_modes)} modos de respuesta "
            f"fija ({fixed_list_str}) no utilizan apelación VAR automática y ofrecen el botón Reportar Problema en "
            "el tablero. Además, todas las rachas se guardan de forma privada en el navegador y puedes usar el "
            "selector de archivo para completar los 7 días anteriores."
        )
        faqs = [
            (
                "¿Cuántas vidas tengo en cada modo de Playmaker?",
                f"Dispones de {top_scorers_lives} vidas en Máximos Goleadores, {club_connect_lives} vidas en Conexión de Clubes, 5 vidas en los modos de 5 vidas ({five_life_list}), y {teammates_lives_lbl.lower()} en {teammates_name}.",
            ),
            (
                "¿Cómo funciona la apelación al VAR en Playmaker?",
                f"En los {len(var_modes)} modos con VAR activo ({var_list_str}), cuando una respuesta se marca como incorrecta puedes pulsar Revisar VAR para verificar el traspaso o partido en tiempo real; si el VAR te da la razón, el acierto se valida. Los {len(fixed_modes)} modos de respuesta fija ({fixed_list_str}) usan el botón Reportar Problema en lugar de VAR automático.",
            ),
            (
                "¿Qué pasa si me pierdo un día de retos?",
                "Todos los modos diarios de Playmaker incluyen un archivo jugable de los últimos 7 días accesible desde el encabezado de cada juego.",
            ),
            (
                "¿Los traspasos de cesión cuentan en Top Fichajes o Destino de Fichaje?",
                "No. Tanto Top Fichajes como Destino de Fichaje excluyen cesiones y agentes libres, cubriendo únicamente traspasos sénior permanentes con coste verificado en Transfermarkt.",
            ),
            (
                "¿Cómo puedo ganar al instante en Cadena de Jugadores?",
                "En Cadena de Jugadores puedes avanzar paso a paso nombrando futbolistas válidos o enviar directamente al Jugador Misterioso del Día en cualquier momento para lograr una victoria instantánea.",
            ),
        ]
    else:
        title = f"How to Play Playmaker: Rules for All {mode_count} Modes | Playmaker"
        description = (
            "Complete rules, lives breakdown, VAR appeal guide, and winning strategy tips for all "
            f"{mode_count} daily football and soccer trivia modes on Playmaker."
        )
        h1_html = 'HOW TO PLAY <span class="text-primary-container neon-text-glow">PLAYMAKER</span>'
        subtitle = (
            f"Complete rules, lives breakdown, VAR appeal guide, and winning strategy for all {mode_count} daily "
            "football and soccer trivia modes."
        )
        direct_answer_title = "QUICK START"
        direct_answer = (
            f"Pick any of Playmaker's {mode_count} daily football and soccer trivia modes, type player or club "
            "names into the autocomplete search box, and solve the board before your lives run out "
            f"({club_connect_lives} lives in Club Connect, {top_scorers_lives} lives in Top Scorers, 5 lives across the {five_life_count} standard modes, "
            f"plus {teammates_lives_lbl.lower()} in {teammates_name}). "
            "Every puzzle is free with zero sign-up, resets at 00:00 UTC, and includes a 7-day archive, "
            f"plus real-time Check VAR appeals across all {len(var_modes)} VAR-enabled modes."
        )
        var_heading = "VAR Appeals, 7-Day Archive & Local Streak Tracking"
        var_body = (
            "Every Playmaker board is grounded in verified Transfermarkt records updated to June 2026 "
            f"(plus official UEFA, FIFA, and domestic league match sheets for {linem_name}). Across the "
            f"{len(var_modes)} VAR-enabled modes ({var_list_str}), whenever you think a disputed transfer or "
            "appearance should count, click Check VAR to trigger a live review directly inside the match. "
            f"The {len(fixed_modes)} fixed-answer modes ({fixed_list_str}) do not use automated VAR appeals "
            "and provide an in-game Report Issue button instead. Your played count, wins, and streaks are "
            "stored locally in your browser with zero sign-up, and the 7-day back-in-time selector lets you "
            "catch up on any missed daily puzzle."
        )
        faqs = [
            (
                "How many lives do you get in each Playmaker mode?",
                f"You get {top_scorers_lives} lives in Top Scorers, {club_connect_lives} lives in Club Connect, 5 lives in the {five_life_count} five-life modes ({five_life_list}), and {teammates_lives_lbl.lower()} in {teammates_name}.",
            ),
            (
                "How does the VAR appeal system work?",
                f"In Playmaker's {len(var_modes)} VAR-enabled modes ({var_list_str}), click Check VAR after a wrong guess to submit a real-time appeal; if the automated review confirms the player meets the official criteria, the decision is overturned. Fixed-answer modes ({fixed_list_str}) use the in-game Report Issue button instead.",
            ),
            (
                "Do loan moves count in Top Transfers or Transfer Destination?",
                "No. Both Top Transfers and Transfer Destination exclude loans and free transfers, covering verified paid permanent senior transfers from Transfermarkt updated to June 2026.",
            ),
            (
                "How do you get an instant win in Player Chain?",
                "You can climb the club chain step-by-step or submit the Mystery Player of the Day directly at any turn to trigger an instant win.",
            ),
            (
                "Can I play yesterday's Playmaker puzzles?",
                "Yes. Every daily mode includes a 7-day back-in-time archive while fresh challenges publish daily at 00:00 UTC.",
            ),
        ]

    jsonld_obj = {
        "@context": "https://schema.org",
        "@graph": [
            build_organization_node(games=games, lang=lang),
            build_website_node(lang=lang),
            build_article_node(
                canonical_url=canonical_url,
                headline=title.replace(" | Playmaker", ""),
                description=description,
                lang=lang,
                date_modified=resolved_date_modified,
                image=_resolve_hub_og_image_url(canonical_path, lang),
            ),
            build_breadcrumb_node(
                [
                    ("Inicio" if is_es else "Home", home_url),
                    ("Guías" if is_es else "Guides", f"{SITE_URL}{guides_anchor}"),
                    ("Cómo Jugar" if is_es else "How to Play", canonical_url),
                ]
            ),
            build_faq_node(faqs),
        ],
    }

    mode_cards_html = []
    for idx, g in enumerate(games, start=1):
        gid = g["id"]
        name = g["name_es"] if is_es else g["name"]
        summary = g["geoSummary_es"] if is_es else g["geoSummary"]
        steps = g["howToSteps_es"] if is_es else g["howToSteps"]
        accent = g.get("accentHex", "#10b981")
        icon = g.get("icon", "sports_soccer")
        tip = MODE_STRATEGY_TIPS.get(gid, {}).get(lang, "")
        lives_txt = esc(format_lives_label(g, lang=lang, uppercase=True))
        play_txt = f"JUGAR {name.upper()}" if is_es else f"PLAY {name.upper()}"
        tip_lbl = "CONSEJO PRO:" if is_es else "PRO TIP:"

        steps_html = "".join(
            f'<li class="text-sm text-on-surface-variant"><strong class="text-on-background">{esc(s["name"])}:</strong> {esc(s["text"])}</li>'
            for s in steps
        )

        hue = accent_hue_from_hex(accent)
        mode_cards_html.append(f"""            <article id="mode-{gid}" class="glass-card rounded-2xl p-6 border border-white/10 space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-lg flex items-center justify-center border fa-accent-badge-{hue}">
                            <span class="material-symbols-outlined text-[22px]" aria-hidden="true">{icon}</span>
                        </div>
                        <div>
                            <span class="block font-mono text-[11px] text-on-surface-variant uppercase">#{idx:02d} · {lives_txt}</span>
                            <h2 class="font-headline text-2xl italic uppercase fa-accent-{hue}">{esc(name)}</h2>
                        </div>
                    </div>
                    <a href="{game_prefix}{gid}.html" class="inline-flex items-center min-h-[44px] gap-1.5 px-4 py-2 rounded-full font-mono text-xs uppercase tracking-wider border transition-colors fa-accent-badge-{hue}">
                        <span>{esc(play_txt)}</span>
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>
                    </a>
                </div>
                <p class="font-body text-base text-on-background leading-relaxed">{esc(summary)}</p>
                <ol class="list-decimal list-inside space-y-1.5">{steps_html}</ol>
                <p class="font-mono text-xs text-on-surface-variant bg-black/40 border border-white/5 rounded-xl px-4 py-3">
                    <strong class="fa-accent-{hue}">{tip_lbl}</strong> {esc(tip)}
                </p>
            </article>""")

    faq_html = render_faq_details_html(faqs)

    league_links = "".join(
        f'<a href="{c["es_path"] if is_es else c["en_path"]}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-accent/40 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase text-on-background">{esc(c["name_es"] if is_es else c["name_en"])}</span>'
        f'<span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        for c in LEAGUE_CONFIGS
    )
    companion_href = (
        GUIDE_ROUTES["football_wordle"]["es_path"]
        if is_es
        else GUIDE_ROUTES["football_wordle"]["en_path"]
    )
    companion_lbl = "Juegos Wordle de Fútbol" if is_es else "Football Wordle Guide"

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <a href="{guides_anchor}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Guías" if is_es else "Guides"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <span class="text-accent font-semibold">{"Cómo Jugar" if is_es else "How to Play"}</span>
            </nav>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{esc(subtitle)}</p>
        </section>

        <section class="glass-card rounded-2xl p-6 border border-accent/25 bg-accent/5 space-y-2">
            <div class="font-mono text-xs uppercase tracking-widest text-accent font-bold">{direct_answer_title}</div>
            <p class="font-body text-base text-on-background leading-relaxed">{esc(direct_answer)}</p>
        </section>

        <section class="space-y-6">
{chr(10).join(mode_cards_html)}
        </section>

        <section class="glass-card rounded-2xl p-6 sm:p-8 border border-white/10 space-y-3">
            <h2 class="font-headline text-2xl italic uppercase text-accent">{esc(var_heading)}</h2>
            <p class="font-body text-base text-on-surface-variant leading-relaxed">{esc(var_body)}</p>
        </section>

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS"}</h2>
            <div class="space-y-4">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"EXPLORA HUBS DE LIGAS Y GUÍAS" if is_es else "EXPLORE LEAGUE HUBS & GUIDES"}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {league_links}
                <a href="{companion_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-cyan transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-cyan">{esc(companion_lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-cyan text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
            </div>
        </section>"""

    return render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=GUIDE_ROUTES["how_to_play"].get("pt_path"),
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="article",
    )


def render_transfer_fact_check_guide(games, lang, date_modified=None):
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    mode_count = len(games)
    games_by_id = {g["id"]: g for g in games}
    linem_name = games_by_id.get("linem_up", {}).get(
        "name_es" if is_es else "name", "Once Inicial" if is_es else "Lin'em Up"
    )
    teammates_cfg = games_by_id.get("teammates", {"initialLives": 0})
    teammates_name = teammates_cfg.get(
        "name_es" if is_es else "name", "Compañeros" if is_es else "Teammates"
    )
    teammates_lives_lbl = format_lives_label(teammates_cfg, lang=lang)

    asset_prefix = "../../../" if is_es else "../../"
    en_path = GUIDE_ROUTES["transfer_fact_check"]["en_path"]
    es_path = GUIDE_ROUTES["transfer_fact_check"]["es_path"]
    canonical_path = es_path if is_es else en_path
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    home_href = "/es/" if is_es else "/"
    guides_anchor = (
        GUIDE_ROUTES["guides_index"]["es_path"]
        if is_es
        else GUIDE_ROUTES["guides_index"]["en_path"]
    )
    game_prefix = "/es/games/" if is_es else "/games/"
    var_modes, fixed_modes = get_var_mode_lists(games, lang=lang)
    var_list_str = format_localized_list(var_modes, lang=lang)
    fixed_list_str = format_localized_list(fixed_modes, lang=lang)

    if is_es:
        title = "Verificación de Datos de Fichajes Transfermarkt | Playmaker"
        description = (
            "Verifica importes de fichajes en euros, exclusión de cesiones, reglas de doble "
            "nacionalidad en Pasaporte FC y apelaciones VAR en Playmaker."
        )
        h1_html = (
            'VERIFICACIÓN DE <span class="text-primary-container neon-text-glow">'
            "DATOS DE FICHAJES</span>"
        )
        subtitle = (
            "Guía basada en los registros verificados de Transfermarkt (actualizados a junio de "
            "2026) para resolver los mitos y dudas más frecuentes de la trivia de fútbol."
        )
        crumb_label = "Verificación de Fichajes"
        summary_label = "RESUMEN DE VERIFICACIÓN TRANSFERMARKT"
        summary_body = (
            "Los debates en trivia de fútbol casi siempre nacen de cinco fuentes de confusión: "
            "confundir cesiones con traspasos permanentes en Top Fichajes, mezclar titulares en "
            "libras esterlinas con cifras oficiales en euros (€), asumir dobles nacionalidades en "
            "Pasaporte FC, olvidar que Destino de Fichaje cubre solo traspasos permanentes con coste en "
            "orden cronológico inverso, o ignorar el botón Revisar VAR. Esta guía documenta "
            f"cada regla con cifras exactas extraídas de los archivos CSV verificados de los "
            f"{mode_count} modos activos de Playmaker, actualizados a junio de 2026."
        )
        table_h2 = "TABLA DE REFERENCIA RÁPIDA: CIFRAS VERIFICADAS EN TRANSFERMARKT"
        table_pill = "DATOS EN EUROS (€) · JUNIO 2026"
        th_player = "Futbolista"
        th_move = "Traspaso Verificado"
        th_fee = "Importe (€)"
        th_rule = "Regla / Aclaración Clave"
        ref_rows = [
            (
                "Neymar",
                "Barcelona → Paris Saint-Germain (2017)",
                "€222.0M",
                "Récord absoluto global y de Brasil en Top Fichajes (cláusula permanente).",
            ),
            (
                "Kylian Mbappé",
                "AS Monaco → Paris Saint-Germain (2018)",
                "€180.0M",
                "La cesión inicial de 2017 no cuenta en Top Fichajes; cuenta el fichaje definitivo de 2018.",
            ),
            (
                "Jude Bellingham",
                "Borussia Dortmund → Real Madrid (2023)",
                "€127.0M",
                "Cifra oficial en euros en Transfermarkt (por encima de la estimación inicial en prensa).",
            ),
            (
                "Florian Wirtz",
                "Bayer Leverkusen → Liverpool (2025)",
                "€125.0M",
                "Récord verificado de Alemania en Top Fichajes por nacionalidad (actualizado a junio de 2026).",
            ),
            (
                "Enzo Fernández",
                "Benfica → Chelsea (2023)",
                "€121.0M",
                "Récord permanente de Argentina; convertido a euros frente a titulares ingleses de £106.8M.",
            ),
            (
                "Moisés Caicedo",
                "Brighton → Chelsea (2023)",
                "€116.0M",
                "Récord verificado de Ecuador; los titulares en libras incluyen variables no fijas.",
            ),
            (
                "Declan Rice",
                "West Ham United → Arsenal (2023)",
                "€116.6M",
                "Registrado en euros por Transfermarkt; diferente a la cifra mediática de £105M.",
            ),
            (
                "Hirving Lozano",
                "PSV Eindhoven → Napoli (2019)",
                "€50.0M",
                "Récord permanente verificado de México en Top Fichajes por delante de Edson Álvarez (€38.0M).",
            ),
            (
                "Kepa Arrizabalaga",
                "Athletic Club → Chelsea (2018)",
                "€80.0M",
                "Récord histórico de traspaso para un arquero / portero en Transfermarkt.",
            ),
            (
                "Alisson",
                "Roma → Liverpool (2018)",
                "€72.5M",
                "Arquero brasileño más caro y campeón de Copa América, escolta de Kepa en el arco.",
            ),
            (
                "Julián Alvarez",
                "Manchester City → Atlético Madrid (2024)",
                "€75.0M",
                "Campeón de Copa Libertadores y Copa América; iguala a Di María en el top 5 argentino.",
            ),
            (
                "Luis Díaz",
                "Liverpool → Bayern Munich (2025)",
                "€70.0M",
                "Tercer traspaso verificado más caro de Colombia tras Jhon Durán (€77.0M) y James (€75.0M).",
            ),
        ]
        case_files = [
            {
                "num": "01",
                "badge": "TOP FICHAJES Y CONEXIÓN DE CLUBES",
                "accent": "#0ea5e9",
                "title": "Por qué las cesiones se excluyen en Top Fichajes (y cómo cuentan las compras diferidas)",
                "myth": "Mito habitual: «Un jugador cedido con tarifa de préstamo u opción de compra debería figurar entre los 10 fichajes más caros del club en el año de la cesión».",
                "verdict": (
                    "Hecho verificado: Top Fichajes y Conexión de Clubes utilizan exclusivamente "
                    "traspasos permanentes registrados en Transfermarkt, excluyendo cesiones puras "
                    "y devoluciones de préstamo. El caso más citado es Kylian Mbappé: aunque llegó "
                    "al Paris Saint-Germain en verano de 2017 mediante cesión desde el AS Monaco, "
                    "nuestro registro verificado contabiliza su traspaso permanente de €180.0M con "
                    "fecha 2018-07-01. De forma similar, Romelu Lukaku aparece en nuestro archivo "
                    "por sus cinco traspasos definitivos verificados —Inter → Chelsea (€113.0M, "
                    "2021), Everton → Manchester United (€84.7M, 2017), Manchester United → Inter "
                    "(€74.0M, 2019), Chelsea → Everton (€35.36M, 2014) y Chelsea → Napoli (€30.7M, "
                    "2024)—, mientras que sus cesiones intermedias al Inter y a la Roma quedan "
                    "fuera del ranking de costes permanentes. Lo mismo ocurre con Antony: su venta "
                    "definitiva del Ajax al Manchester United (€95.0M, 2022) y su traspaso "
                    "permanente al Real Betis (€22.0M, 2025) sí computan, pero no las cesiones "
                    "simples."
                ),
                "tip": "Si un fichaje famoso llegó primero cedido, comprueba el año en que se ejecutó la compra definitiva antes de gastar una vida en Top Fichajes.",
            },
            {
                "num": "02",
                "badge": "CONVERSIÓN A EUROS (€) VS. LIBRAS (£)",
                "accent": "#10b981",
                "title": "Por qué las cifras en euros de Transfermarkt difieren de los titulares en libras esterlinas",
                "myth": "Mito habitual: «Moisés Caicedo costó £115M y Declan Rice £105M, así que el orden del ranking está mal».",
                "verdict": (
                    "Hecho verificado: Todos los importes de Playmaker se estandarizan en euros "
                    "(€) según la tasa histórica y el criterio contable de Transfermarkt, que "
                    "registra la tarifa fija acordada y las variables ya devengadas en lugar de "
                    "los máximos hipotéticos que publican los tabloides británicos. En nuestros "
                    "archivos verificados actualizados a junio de 2026, Jude Bellingham figura en "
                    "€127.0M (Borussia Dortmund → Real Madrid, 2023), Florian Wirtz en €125.0M "
                    "(Bayer Leverkusen → Liverpool, 2025), Enzo Fernández en €121.0M (Benfica → "
                    "Chelsea, 2023), Jack Grealish en €117.5M (Aston Villa → Manchester City, "
                    "2021), Declan Rice en €116.6M (West Ham United → Arsenal, 2023) y Moisés "
                    "Caicedo en €116.0M (Brighton → Chelsea, 2023). También explica por qué "
                    "Ousmane Dembélé (€148.0M, 2017) supera a Philippe Coutinho (€135.0M, 2018) "
                    "en el Barcelona y por qué Darwin Núñez aparece en €85.0M (Benfica → "
                    "Liverpool, 2022) y Kepa Arrizabalaga en €80.0M (Athletic Club → Chelsea, "
                    "2018)."
                ),
                "tip": "En clubes de la Premier League piensa siempre en el valor base convertido a euros (€), no en el titular máximo con bonus en libras (£).",
            },
            {
                "num": "03",
                "badge": "PASAPORTE FC Y DOBLE NACIONALIDAD",
                "accent": "#a855f7",
                "title": "Reglas de doble nacionalidad FIFA y unicornios verificados en Pasaporte FC",
                "myth": "Mito habitual: «Un jugador con doble pasaporte sirve para cualquiera de sus dos países en Pasaporte FC».",
                "verdict": (
                    "Hecho verificado: Pasaporte FC se construye sobre 1,440 filas verificadas de "
                    "club y nacionalidad con apariciones sénior desde 1990. Cada futbolista se "
                    "asigna a su nacionalidad FIFA principal registrada en Transfermarkt —la "
                    "selección absoluta a la que representa oficialmente o su nacionalidad "
                    "primaria en ficha— para evitar ambigüedades y duplicidades en el tamaño de "
                    "cada bolsa. Ese rigor es lo que hace posibles los sellos de nivel El "
                    "Unicornio (bolsa de 1 jugador): por ejemplo, en nuestros datos verificados, "
                    "Eiður Guðjohnsen es el único futbolista de Islandia en el Barcelona "
                    "(bolsa de 1 jugador) y Alexis Sánchez es el único chileno verificado del Arsenal "
                    "(bolsa de 1 jugador), mientras que en niveles Fácil abundan bolsas amplias como "
                    "Francia en el Barcelona (14 jugadores), Inglaterra en el Arsenal (71 "
                    "jugadores) o Argentina en la Juventus (12 jugadores)."
                ),
                "tip": "Guarda tus 5 vidas en los niveles Fácil y Medio usando internacionales absolutos inequívocos para llegar intacto al nivel 4 (El Unicornio).",
            },
            {
                "num": "04",
                "badge": "DESTINO DE FICHAJE EN ORDEN INVERSO",
                "accent": "#f59e0b",
                "title": "Por qué Destino de Fichaje cubre traspasos permanentes con coste en orden cronológico inverso",
                "myth": "Mito habitual: «Destino de Fichaje incluye cesiones o agentes libres y avanza desde el primer club juvenil hasta hoy».",
                "verdict": (
                    "Hecho verificado: Destino de Fichaje recorre "
                    "estrictamente hacia atrás la trayectoria sénior del futbolista —desde su "
                    "club más reciente hasta su punto de partida— cubriendo traspasos sénior "
                    "permanentes con coste verificado en Transfermarkt y excluyendo cesiones y agentes libres. Por ejemplo, "
                    "en nuestro CSV verificado de Destino de Fichaje (1,024 movimientos), Anthony "
                    "Elanga se reconstruye hacia atrás desde Newcastle United (€61.4M, 2025) "
                    "pasando por Nottingham Forest (€22.93M, 2023) hasta Manchester United; James "
                    "Maddison retrocede desde Tottenham (€46.3M, 2023) y Leicester City (€25.0M, "
                    "2018) hasta Norwich City (€2.65M, 2016) y Coventry; Ferland Mendy enlaza "
                    "Real Madrid (€48.0M, 2019), Lyon (€5.0M, 2017) y Le Havre AC; y Sam Beukema "
                    "conecta Napoli (€31.0M, 2025), Bologna (€10.88M, 2023) y AZ Alkmaar."
                ),
                "tip": "Lee siempre el año y el importe de cada salto antes de elegir: una cifra modesta suele revelar el club puente intermedio.",
            },
            {
                "num": "05",
                "badge": "CONMEBOL, COPA AMÉRICA Y CONCACAF",
                "accent": "#10b981",
                "title": "Fichajes récord verificados de selecciones de América Latina y CONCACAF",
                "myth": "Mito habitual: «James Rodríguez sigue siendo el fichaje más caro de Colombia y Raúl Jiménez lidera en solitario a México».",
                "verdict": (
                    "Hecho verificado: El mercado internacional actualizado a junio de 2026 ha "
                    "reordenado varios récords históricos en nuestro archivo de 50 nacionalidades "
                    "FIFA. En Colombia, Jhon Durán (€77.0M, Aston Villa → Al-Nassr, enero de "
                    "2025) superó la marca de James Rodríguez (€75.0M, AS Monaco → Real Madrid, "
                    "2014). En México, Hirving Lozano mantiene el récord con €50.0M (PSV "
                    "Eindhoven → Napoli, 2019), seguido por Edson Álvarez (€38.0M, Ajax → West "
                    "Ham United, 2023) y Raúl Jiménez (€38.0M, Benfica → Wolverhampton Wanderers, "
                    "2019). En Sudamérica completan la referencia Neymar en Brasil (€222.0M), "
                    "Enzo Fernández en Argentina (€121.0M), Moisés Caicedo en Ecuador (€116.0M), "
                    "Darwin Núñez en Uruguay (€85.0M, por delante de los €81.72M de Luis Suárez), "
                    "Alexis Sánchez en Chile (€42.5M) y Juan Iturbe en Paraguay (€24.5M, apenas "
                    "por encima de los €24.0M de Miguel Almirón)."
                ),
                "tip": "Cuando juegues Top Fichajes por nacionalidad, recuerda que los traspasos de 2024–2026 ya están integrados hasta junio de 2026.",
            },
            {
                "num": "06",
                "badge": "APELACIONES VAR, GOLEADORES Y ACTAS OFICIALES",
                "accent": "#ec4899",
                "title": "Casos límite de apelación VAR, empates de goleadores y alineaciones en Once Inicial",
                "myth": "Mito habitual: «Si el buscador rechaza a un jugador con tilde o un traspaso reciente, no hay forma de comprobarlo».",
                "verdict": (
                    f"Hecho verificado: Los {len(var_modes)} modos con VAR activo de Playmaker "
                    f"({var_list_str}) incorporan un botón Revisar VAR en tiempo real para auditar "
                    "fallos discutidos sin salir de la partida. El motor VAR contrasta alias "
                    "ortográficos, traspasos permanentes frente a cesiones, trayectorias inversas "
                    "y empates exactos de goleadores por temporada en Máximos Goleadores "
                    "(temporadas 2012/13 a 2025/26). Si una respuesta cumple los criterios "
                    "verificados del modo, el VAR revoca el fallo al instante y protege tu racha. "
                    f"Por su parte, los {len(fixed_modes)} modos de respuesta fija "
                    f"({fixed_list_str}, incluido {teammates_name} con {teammates_lives_lbl.lower()} "
                    f"y las actas oficiales de UEFA y FIFA en {linem_name}) no usan VAR automático "
                    "y ofrecen el botón Reportar Problema o /es/report-bug.html."
                ),
                "tip": "Antes de apelar al VAR, verifica que el modo cuente con Revisar VAR y revisa sus reglas clave (por ejemplo, que Top Fichajes excluye cesiones).",
            },
            {
                "num": "07",
                "badge": "ARQUEROS Y RÉCORDS EN EL ARCO",
                "accent": "#06b6d4",
                "title": "Mitos sobre traspasos récord de arqueros en Top Fichajes y clubes europeos",
                "myth": "Mito habitual: «Alisson o Gianluigi Buffon ostentan el récord histórico de traspaso para un arquero en Transfermarkt».",
                "verdict": (
                    "Hecho verificado: Aunque Alisson (Roma → Liverpool, €72.5M en 2018) rompió "
                    "el techo del mercado durante unas semanas y Gianluigi Buffon (Parma → "
                    "Juventus, €52.88M en 2001) sostuvo el récord durante 17 años, el traspaso "
                    "más caro verificado para un arquero en nuestros archivos de Transfermarkt "
                    "sigue siendo Kepa Arrizabalaga (Athletic Club → Chelsea, €80.0M en 2018). "
                    "En América Latina también destacan arqueros con huella verificada en "
                    "tableros por nacionalidad: Claudio Bravo (Barcelona → Manchester City, "
                    "€18.0M en 2016), bicampeón de la Copa América, ocupa el cuarto lugar "
                    "histórico de Chile por detrás de Alexis Sánchez (€42.5M), Arturo Vidal "
                    "(€39.25M) y Marcelo Salas (€25.0M)."
                ),
                "tip": "Cuando un club de Premier League o una selección como Chile muestre una pista de 2016 o 2018, no descartes a los arqueros: suelen ser las casillas menos recordadas.",
            },
            {
                "num": "08",
                "badge": "COPA LIBERTADORES, COPA AMÉRICA Y LIGA MX",
                "accent": "#fb7185",
                "title": "Traspasos puente desde Copa Libertadores y Liga MX que confunden a los jugadores",
                "myth": "Mito habitual: «Las figuras de Copa América y Liga MX dieron el salto directo a la Premier League sin clubes puente y no figuran en los tableros europeos».",
                "verdict": (
                    "Hecho verificado: Varios de los mayores traspasos sudamericanos y "
                    "mexicanos de Transfermarkt combinan etapas puente decisivas en Destino de "
                    "Fichaje y Top Fichajes. Enzo Fernández salió de River Plate —campeón de "
                    "Copa Libertadores— rumbo al Benfica por €44.25M en 2022 antes de su "
                    "traspaso récord de €121.0M al Chelsea en 2023. Moisés Caicedo partió desde "
                    "Independiente del Valle al Brighton (€28.2M, 2021) antes de pasar al "
                    "Chelsea (€116.0M, 2023), mientras sus compatriotas Piero Hincapié (€52.0M "
                    "al Arsenal en 2026) y Willian Pacho (€40.0M al PSG en 2024) consolidaron "
                    "el podio ecuatoriano. En la Liga MX, canteranos como Edson Álvarez (€38.0M, "
                    "Ajax → West Ham), Raúl Jiménez (€38.0M, Benfica → Wolves, 119 partidos y "
                    "42 goles con México) y Santiago Gimenez (€32.0M, Feyenoord → Milan en "
                    "2025) confirman el patrón de escalón europeo tras destacar en América."
                ),
                "tip": "En Destino de Fichaje y Top Fichajes por selección, recuerda los puentes clásicos: Benfica, Porto, Ajax, PSV y Feyenoord conectan Copa Libertadores y Liga MX con las cinco grandes ligas.",
            },
        ]
        modes_h2 = f"PON A PRUEBA ESTOS DATOS EN LOS {mode_count} MODOS DIARIOS"
        faqs = [
            (
                "¿Por qué Playmaker muestra todos los importes de fichajes en euros (€)?",
                "Transfermarkt registra todos los traspasos internacionales en euros (€) usando la tasa histórica del movimiento, lo que permite comparar con precisión clubes de la Premier League, LaLiga, Serie A, Bundesliga, Ligue 1 y ligas americanas.",
            ),
            (
                "¿Por qué no cuentan las cesiones ni los agentes libres en Top Fichajes ni en Destino de Fichaje?",
                "Tanto Top Fichajes como Destino de Fichaje excluyen cesiones y agentes libres para centrarse en traspasos sénior permanentes con coste verificado en Transfermarkt.",
            ),
            (
                "¿Cómo decide Pasaporte FC el país de un futbolista con doble nacionalidad?",
                "Pasaporte FC utiliza la nacionalidad FIFA principal registrada en Transfermarkt para cada jugador dentro de sus 1,440 filas verificadas de club-nacionalidad desde 1990.",
            ),
            (
                "¿Hasta qué fecha están actualizados los datos de Transfermarkt en Playmaker?",
                "Todos los archivos verificados de Playmaker —fichajes por club, 50 nacionalidades FIFA, goleadores, trayectorias y Pasaporte FC— están actualizados a junio de 2026.",
            ),
            (
                "¿Quién tiene el fichaje verificado más caro de Colombia y de México en Playmaker?",
                "En nuestros registros verificados hasta junio de 2026, Jhon Durán lidera Colombia con €77.0M (por delante de los €75.0M de James Rodríguez) e Hirving Lozano lidera México con €50.0M.",
            ),
            (
                f"¿Qué fuente oficial respalda las alineaciones de {linem_name} y los reclamos al VAR?",
                f"Las alineaciones históricas de {linem_name} cruzan Transfermarkt con actas oficiales de UEFA, FIFA y ligas domésticas y usan Reportar Problema al ser un modo de respuesta fija, mientras que Revisar VAR audita en vivo respuestas discutidas en los {len(var_modes)} modos con VAR activo ({var_list_str}).",
            ),
        ]
        explore_h2 = "EXPLORA HUBS DE LIGAS, RESPUESTAS Y GUÍAS"
        companion_links = [
            (
                GUIDE_ROUTES["how_to_play"]["es_path"],
                f"Cómo Jugar los {mode_count} Modos",
                "#f59e0b",
            ),
            (GUIDE_ROUTES["football_wordle"]["es_path"], "Juegos Wordle de Fútbol", "#0ea5e9"),
            ("/es/respuestas/", "Respuestas de Ayer y 7 Días", "#10b981"),
        ]
    else:
        title = "Transfer Trivia Fact-Check: Transfermarkt Rules | Playmaker"
        description = (
            "Verify disputed football transfer fees, loan exclusions, Euro conversions, "
            "dual-nationality Passport FC rules, and VAR appeals in Playmaker."
        )
        h1_html = (
            'TRANSFER TRIVIA <span class="text-primary-container neon-text-glow">'
            "FACT-CHECK GUIDE</span>"
        )
        subtitle = (
            "Grounded strictly in Playmaker's verified Transfermarkt datasets (updated to June "
            "2026) to settle the most disputed football trivia fees, loans, and nationality rules."
        )
        crumb_label = "Transfer Fact-Check"
        summary_label = "TRANSFERMARKT FACT-CHECK OVERVIEW"
        summary_body = (
            "Disputed football trivia answers almost always trace back to five recurring traps: "
            "counting loan spells inside Top Transfers, comparing British pound (£) tabloid "
            "headlines against Transfermarkt Euro (€) fees, assuming dual-nationality eligibility "
            "in Passport FC, forgetting that Transfer Destination covers verified paid permanent transfers only "
            "in reverse chronological order, or skipping the live Check VAR button. This guide "
            "documents every rule with verified numbers pulled directly from Playmaker's CSV "
            f"ledgers powering all {mode_count} active daily modes, updated to June 2026."
        )
        table_h2 = "QUICK REFERENCE: VERIFIED TRANSFERMARKT BENCHMARKS"
        table_pill = "EURO (€) LEDGER · JUNE 2026"
        th_player = "Player"
        th_move = "Verified Transfer"
        th_fee = "Verified Fee (€)"
        th_rule = "Key Rule / Fact-Check Note"
        ref_rows = [
            (
                "Neymar",
                "Barcelona → Paris Saint-Germain (2017)",
                "€222.0M",
                "All-time global and Brazil permanent transfer benchmark in Top Transfers.",
            ),
            (
                "Kylian Mbappé",
                "AS Monaco → Paris Saint-Germain (2018)",
                "€180.0M",
                "Initial 2017 loan is excluded from Top Transfers; permanent 2018 transfer counts.",
            ),
            (
                "Jude Bellingham",
                "Borussia Dortmund → Real Madrid (2023)",
                "€127.0M",
                "Verified Transfermarkt Euro fee (higher than early base-fee press reports).",
            ),
            (
                "Florian Wirtz",
                "Bayer Leverkusen → Liverpool (2025)",
                "€125.0M",
                "Verified Germany nationality record in Top Transfers (updated to June 2026).",
            ),
            (
                "Enzo Fernández",
                "Benfica → Chelsea (2023)",
                "€121.0M",
                "Verified Argentina record; Euro conversion vs. £106.8M UK press headlines.",
            ),
            (
                "Moisés Caicedo",
                "Brighton → Chelsea (2023)",
                "€116.0M",
                "Verified Ecuador record; UK £115M headlines bundle unguaranteed add-ons.",
            ),
            (
                "Declan Rice",
                "West Ham United → Arsenal (2023)",
                "€116.6M",
                "Tracked in Euros on Transfermarkt rather than £105M domestic reporting.",
            ),
            (
                "Hirving Lozano",
                "PSV Eindhoven → Napoli (2019)",
                "€50.0M",
                "Verified Mexico permanent record ahead of Edson Álvarez (€38.0M) and Raúl Jiménez (€38.0M).",
            ),
            (
                "Kepa Arrizabalaga",
                "Athletic Club → Chelsea (2018)",
                "€80.0M",
                "All-time verified goalkeeper transfer fee record on Transfermarkt.",
            ),
            (
                "Alisson",
                "Roma → Liverpool (2018)",
                "€72.5M",
                "Brazil's most expensive goalkeeper and Copa América winner, #2 all-time behind Kepa.",
            ),
            (
                "Julián Alvarez",
                "Manchester City → Atlético Madrid (2024)",
                "€75.0M",
                "Copa Libertadores & Copa América winner; tied with Ángel Di María in Argentina's top 5.",
            ),
            (
                "Luis Díaz",
                "Liverpool → Bayern Munich (2025)",
                "€70.0M",
                "Colombia's #3 verified permanent fee behind Jhon Durán (€77.0M) and James Rodríguez (€75.0M).",
            ),
        ]
        case_files = [
            {
                "num": "01",
                "badge": "TOP TRANSFERS & CLUB CONNECT",
                "accent": "#0ea5e9",
                "title": "Why Loan Moves Are Excluded in Top Transfers (and How Loan-to-Permanent Deals Count)",
                "myth": "Common misconception: 'A star who arrived on a paid loan with an obligation to buy should rank in that club's Top Transfers under the loan year.'",
                "verdict": (
                    "Verified fact: Top Transfers and Club Connect rank strictly permanent "
                    "Transfermarkt fees and exclude pure loan moves and loan returns. Kylian "
                    "Mbappé is the classic example: although he joined Paris Saint-Germain from "
                    "AS Monaco on an initial loan in 2017, Playmaker's verified ledger records "
                    "his permanent €180.0M transfer on 2018-07-01. Similarly, Romelu Lukaku "
                    "appears across five verified permanent fees—Inter → Chelsea (€113.0M, 2021), "
                    "Everton → Manchester United (€84.7M, 2017), Manchester United → Inter "
                    "(€74.0M, 2019), Chelsea → Everton (€35.36M, 2014), and Chelsea → Napoli "
                    "(€30.7M, 2024)—while his temporary loan spells back to Inter and Roma are "
                    "excluded from permanent fee leaderboards. Antony follows the same rule: his "
                    "permanent Ajax → Manchester United move (€95.0M, 2022) and Manchester United "
                    "→ Real Betis move (€22.0M, 2025) count, while pure loans do not."
                ),
                "tip": "Whenever a marquee signing arrived on loan first, anchor on the permanent transfer year before risking a life in Top Transfers.",
            },
            {
                "num": "02",
                "badge": "EURO (€) CONVERSIONS VS. GBP (£) HEADLINES",
                "accent": "#10b981",
                "title": "Why Transfermarkt Euro (€) Fees Differ From British Pound (£) Press Headlines",
                "myth": "Common misconception: 'Moisés Caicedo cost £115M and Declan Rice cost £105M, so their ranking order must be reversed.'",
                "verdict": (
                    "Verified fact: Playmaker normalizes every fee in Euros (€) using "
                    "Transfermarkt's verified historical ledger, which tracks agreed fixed fees "
                    "and triggered bonuses rather than maximum hypothetical add-on packages "
                    "quoted in British media. In our verified CSVs updated to June 2026, Jude "
                    "Bellingham stands at €127.0M (Borussia Dortmund → Real Madrid, 2023), "
                    "Florian Wirtz at €125.0M (Bayer Leverkusen → Liverpool, 2025), Enzo "
                    "Fernández at €121.0M (Benfica → Chelsea, 2023), Jack Grealish at €117.5M "
                    "(Aston Villa → Manchester City, 2021), Declan Rice at €116.6M (West Ham "
                    "United → Arsenal, 2023), and Moisés Caicedo at €116.0M (Brighton → Chelsea, "
                    "2023). The same Euro accounting explains why Ousmane Dembélé (€148.0M, 2017) "
                    "ranks above Philippe Coutinho (€135.0M, 2018) at Barcelona, and why Darwin "
                    "Núñez records at €85.0M (Benfica → Liverpool, 2022) and Kepa Arrizabalaga "
                    "at €80.0M (Athletic Club → Chelsea, 2018)."
                ),
                "tip": "For Premier League clubs, convert mentally to Transfermarkt base Euros (€) rather than headline GBP (£) packages with unreached clauses.",
            },
            {
                "num": "03",
                "badge": "PASSPORT FC & DUAL NATIONALITY",
                "accent": "#a855f7",
                "title": "Dual-Nationality FIFA Eligibility Rules & Verified Unicorns in Passport FC",
                "myth": "Common misconception: 'Any player holding dual citizenship unlocks both nations on a Passport FC board.'",
                "verdict": (
                    "Verified fact: Passport FC is built from 1,440 verified club-nationality "
                    "rows covering senior appearances since 1990. Each player maps to their "
                    "primary FIFA nationality recorded on Transfermarkt—the senior national team "
                    "they represent or primary listed citizenship—so every stamp pool size is "
                    "deterministic and unambiguous. That strict mapping creates genuine 1-player "
                    "Unicorns in Tier 4: in our verified CSV, Eiður Guðjohnsen is Barcelona's "
                    "sole verified Iceland stamp (1-player pool) and Alexis Sánchez is Arsenal's "
                    "sole verified Chile stamp (1-player pool), contrasting with deep Easy-tier "
                    "pools such as France at Barcelona (14 players), England at Arsenal (71 "
                    "players), and Argentina at Juventus (12 players)."
                ),
                "tip": "Use unambiguous senior internationals to clear Tiers 1–3 cleanly so you reach Tier 4 (The Unicorn) with all 5 lives intact.",
            },
            {
                "num": "04",
                "badge": "REVERSE-CHRONOLOGICAL TRANSFER DESTINATION",
                "accent": "#f59e0b",
                "title": "Why Transfer Destination Covers Paid Permanent Transfers in Reverse Chronological Order",
                "myth": "Common misconception: 'Transfer Destination includes loans or free transfers and runs forward from a player's youth academy.'",
                "verdict": (
                    "Verified fact: Transfer Destination moves strictly "
                    "backward from a player's most recent senior club to their earlier career "
                    "stops, covering verified paid permanent senior transfers recorded on "
                    "Transfermarkt and excluding loans and free transfers. Across our verified 1,024-row Transfer "
                    "Destination dataset, Anthony Elanga traces backward from Newcastle United "
                    "(€61.4M, 2025) through Nottingham Forest (€22.93M, 2023) to Manchester "
                    "United; James Maddison steps back from Tottenham (€46.3M, 2023) and "
                    "Leicester City (€25.0M, 2018) to Norwich City (€2.65M, 2016) and Coventry; "
                    "Ferland Mendy links Real Madrid (€48.0M, 2019), Lyon (€5.0M, 2017), and Le "
                    "Havre AC; and Sam Beukema connects Napoli (€31.0M, 2025), Bologna (€10.88M, "
                    "2023), and AZ Alkmaar."
                ),
                "tip": "Check the transfer year and fee clue on every step: a modest paid fee almost always signals an intermediate stepping-stone club.",
            },
            {
                "num": "05",
                "badge": "AMERICAS, CONMEBOL & CONCACAF BENCHMARKS",
                "accent": "#10b981",
                "title": "Verified CONMEBOL, Copa America & CONCACAF Nationality Transfer Records",
                "myth": "Common misconception: 'James Rodríguez still holds Colombia's transfer record and Raúl Jiménez is Mexico's sole record holder.'",
                "verdict": (
                    "Verified fact: Updated to June 2026 across 50 tracked FIFA nationalities, "
                    "several Americas records have shifted. For Colombia, Jhon Durán (€77.0M, "
                    "Aston Villa → Al-Nassr, January 2025) passed James Rodríguez (€75.0M, AS "
                    "Monaco → Real Madrid, 2014). For Mexico, Hirving Lozano leads at €50.0M "
                    "(PSV Eindhoven → Napoli, 2019), ahead of Edson Álvarez (€38.0M, Ajax → West "
                    "Ham United, 2023) and Raúl Jiménez (€38.0M, Benfica → Wolverhampton "
                    "Wanderers, 2019). Rounding out key Americas benchmarks are Neymar for Brazil "
                    "(€222.0M), Enzo Fernández for Argentina (€121.0M), Moisés Caicedo for "
                    "Ecuador (€116.0M), Darwin Núñez for Uruguay (€85.0M, ahead of Luis Suárez's "
                    "€81.72M), Christian Pulisic for the United States (€64.0M), Alexis Sánchez "
                    "for Chile (€42.5M), and Juan Iturbe for Paraguay (€24.5M, edging Miguel "
                    "Almirón's €24.0M)."
                ),
                "tip": "When playing nationality Top Transfers boards, remember that 2024–2026 transfers are already reflected through June 2026.",
            },
            {
                "num": "06",
                "badge": "VAR APPEALS, GOLDEN BOOTS & MATCH SHEETS",
                "accent": "#ec4899",
                "title": "VAR Appeal Edge Cases, Golden Boot Ties & Official Match Sheets in Lin'em Up",
                "myth": "Common misconception: 'If autocomplete misses a diacritic or a disputed appearance is marked wrong, there is no way to contest it.'",
                "verdict": (
                    f"Verified fact: Playmaker's {len(var_modes)} VAR-enabled modes "
                    f"({var_list_str}) include a live Check VAR appeal button that audits disputed "
                    "guesses directly inside the game. The automated VAR check evaluates "
                    "spelling/accent aliases, permanent vs. loan eligibility, reverse career "
                    "transfers, and exact single-season Top Scorers ties (2012/13 through "
                    "2025/26). Whenever a contested guess meets the verified criteria for that "
                    "mode, VAR overturns the call immediately and protects your daily streak. "
                    f"Playmaker's {len(fixed_modes)} fixed-answer modes ({fixed_list_str}—"
                    f"including {teammates_name} with {teammates_lives_lbl.lower()} and official "
                    f"UEFA/FIFA match sheets in {linem_name}) do not use automated VAR appeals "
                    "and instead provide the in-game Report Issue button and /report-bug.html."
                ),
                "tip": "Before clicking Check VAR, double-check that the mode supports live VAR appeals and review its core rule (for example, Top Transfers excludes loans).",
            },
            {
                "num": "07",
                "badge": "GOALKEEPER TRANSFER BENCHMARKS",
                "accent": "#06b6d4",
                "title": "Goalkeeper Transfer Record Myths Across Clubs and Nationalities",
                "myth": "Common misconception: 'Alisson or Gianluigi Buffon holds the all-time goalkeeper transfer record on Transfermarkt.'",
                "verdict": (
                    "Verified fact: While Alisson (Roma → Liverpool, €72.5M in 2018) briefly "
                    "reset the market and Gianluigi Buffon (Parma → Juventus, €52.88M in 2001) "
                    "held the goalkeeper benchmark for 17 years, Kepa Arrizabalaga (Athletic "
                    "Club → Chelsea, €80.0M in 2018) remains the highest verified goalkeeper "
                    "fee in Playmaker's Transfermarkt ledger. Goalkeepers also appear on "
                    "nationality Top Transfers boards: two-time Copa América winner Claudio "
                    "Bravo (Barcelona → Manchester City, €18.0M in 2016) ranks fourth on "
                    "Chile's verified leaderboard behind Alexis Sánchez (€42.5M), Arturo Vidal "
                    "(€39.25M), and Marcelo Salas (€25.0M)."
                ),
                "tip": "When a Premier League club or Chile nationality board flashes a 2016 or 2018 year hint, check record goalkeepers—they are the easiest slots to overlook.",
            },
            {
                "num": "08",
                "badge": "COPA LIBERTADORES, COPA AMÉRICA & LIGA MX",
                "accent": "#fb7185",
                "title": "Copa Libertadores and Liga MX Stepping-Stone Moves That Trip Up Players",
                "myth": "Common misconception: 'Copa América and Liga MX stars moved straight into Europe's top clubs without stepping-stone transfers.'",
                "verdict": (
                    "Verified fact: Several of Transfermarkt's biggest Americas transfers "
                    "feature crucial stepping-stone stops that decide Transfer Destination and "
                    "nationality Top Transfers boards. Enzo Fernández moved from Copa "
                    "Libertadores powerhouse River Plate to Benfica (€44.25M, 2022) before his "
                    "€121.0M Chelsea record in 2023. Moisés Caicedo stepped from Independiente "
                    "del Valle to Brighton (€28.2M, 2021) before Chelsea (€116.0M, 2023), while "
                    "Ecuadorian defenders Piero Hincapié (€52.0M to Arsenal, 2026) and Willian "
                    "Pacho (€40.0M to PSG, 2024) climbed into Ecuador's top three. Among Liga "
                    "MX exports, Edson Álvarez (€38.0M, Ajax → West Ham), Raúl Jiménez (€38.0M, "
                    "Benfica → Wolves; 119 caps and 42 goals for Mexico), and Santiago Gimenez "
                    "(€32.0M, Feyenoord → Milan in 2025) highlight how Eredivisie and Primeira "
                    "Liga bridges link Americas academies to Europe's top five leagues."
                ),
                "tip": "In Transfer Destination and nationality Top Transfers, think of Benfica, Porto, Ajax, PSV, and Feyenoord as the prime bridges from Copa Libertadores and Liga MX.",
            },
        ]
        modes_h2 = f"PUT THESE FACTS TO THE TEST ACROSS ALL {mode_count} DAILY MODES"
        faqs = [
            (
                "Why does Playmaker list all transfer fees in Euros (€) instead of pounds (£)?",
                "Transfermarkt standardizes international transfers in Euros (€) at the historical transfer rate, allowing consistent comparison across Premier League, La Liga, Serie A, Bundesliga, Ligue 1, and Americas clubs.",
            ),
            (
                "Why are loans and free transfers excluded from Top Transfers and Transfer Destination?",
                "Both Top Transfers and Transfer Destination exclude loans and free transfers, focusing on verified paid permanent senior transfers recorded on Transfermarkt.",
            ),
            (
                "How does Passport FC handle players with dual nationality?",
                "Passport FC assigns each player to their primary FIFA nationality recorded on Transfermarkt across 1,440 verified club-nationality rows since 1990 so every pool size and Unicorn stamp stays exact.",
            ),
            (
                "How up to date are Playmaker's Transfermarkt transfer and scorer datasets?",
                "All Playmaker datasets—club transfers, 50 FIFA nationalities, Top Scorers seasons, Transfer Destination paths, and Passport FC stamps—are verified and updated to June 2026.",
            ),
            (
                "Who holds the verified transfer fee records for Colombia and Mexico in Playmaker?",
                "Updated to June 2026, Jhon Durán leads Colombia at €77.0M (ahead of James Rodríguez at €75.0M) and Hirving Lozano leads Mexico at €50.0M (ahead of Edson Álvarez and Raúl Jiménez at €38.0M).",
            ),
            (
                f"What official sources back {linem_name} lineups and Check VAR appeals?",
                f"{linem_name} cross-checks Transfermarkt with official UEFA, FIFA, and domestic league match sheets and uses Report Issue as a fixed-answer mode, while live Check VAR audits contested guesses across Playmaker's {len(var_modes)} VAR-enabled modes ({var_list_str}).",
            ),
        ]
        explore_h2 = "EXPLORE LEAGUE HUBS, ANSWERS & GUIDES"
        companion_links = [
            (
                GUIDE_ROUTES["how_to_play"]["en_path"],
                f"How to Play All {mode_count} Modes",
                "#f59e0b",
            ),
            (GUIDE_ROUTES["football_wordle"]["en_path"], "Football Wordle Guide", "#0ea5e9"),
            ("/answers/", "Yesterday's & 7-Day Answers", "#10b981"),
        ]

    jsonld_obj = {
        "@context": "https://schema.org",
        "@graph": [
            build_organization_node(games=games, lang=lang),
            build_website_node(lang=lang),
            build_dataset_node(
                lang=lang,
                date_modified=resolved_date_modified,
                canonical_url=canonical_url,
            ),
            build_article_node(
                canonical_url=canonical_url,
                headline=title.replace(" | Playmaker", ""),
                description=description,
                lang=lang,
                date_modified=resolved_date_modified,
                image=_resolve_hub_og_image_url(canonical_path, lang),
            ),
            build_breadcrumb_node(
                [
                    ("Inicio" if is_es else "Home", home_url),
                    ("Guías" if is_es else "Guides", f"{SITE_URL}{guides_anchor}"),
                    (crumb_label, canonical_url),
                ]
            ),
            build_faq_node(faqs),
        ],
    }

    ref_rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{esc(pl)}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(mv)}</td>
                            <td class="py-3 px-4 font-mono font-bold fa-accent-cyan whitespace-nowrap">{esc(fe)}</td>
                            <td class="py-3 pl-4 text-on-surface-variant">{esc(rl)}</td>
                        </tr>"""
        for pl, mv, fe, rl in ref_rows
    )

    ref_table_caption = (
        "Fichajes de referencia verificados en Transfermarkt y reglas de costes disputados"
        if is_es
        else "Transfermarkt-verified benchmark football transfers and disputed fee rules"
    )
    ref_table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(ref_table_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{esc(th_player)}</th>
                            <th scope="col" class="py-3 px-4">{esc(th_move)}</th>
                            <th scope="col" class="py-3 px-4">{esc(th_fee)}</th>
                            <th scope="col" class="py-3 pl-4">{esc(th_rule)}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{ref_rows_html}
                    </tbody>
                </table>"""

    mistakes_bank_h2 = (
        "BANCO DE ERRORES FRECUENTES VERIFICADOS EN TRANSFERMARKT"
        if is_es
        else "TRANSFERMARKT-VERIFIED COMMON-MISTAKES BANK"
    )
    mistakes_bank_pill = (
        "5 TRAMPAS CLAVE · JUNIO 2026" if is_es else "5 HIGH-COST TRAPS · JUNE 2026"
    )
    if is_es:
        mistakes_bank_rows = [
            (
                "Exclusión de cesiones en Top Fichajes",
                "Suponer que una cesión con tarifa o compra diferida (p. ej., Kylian Mbappé en 2017 o las cesiones de Lukaku) cuenta en el año del préstamo.",
                "Top Fichajes y Conexión de Clubes solo registran traspasos permanentes en Transfermarkt: Mbappé cuenta en 2018 (€180.0M) y las cesiones puras quedan fuera.",
            ),
            (
                "Conversión de euros (€) frente a libras (£)",
                "Ordenar fichajes ingleses usando titulares británicos con variables máximas en libras (£) en lugar de la cifra base en euros (€).",
                "Playmaker estandariza todos los traspasos en euros (€): Declan Rice (€116.6M) supera a Moisés Caicedo (€116.0M) y Enzo Fernández figura en €121.0M.",
            ),
            (
                "Reglas de doble nacionalidad en Pasaporte FC",
                "Usar un pasaporte secundario o ascendencia familiar en lugar de la selección FIFA principal del futbolista.",
                "Cada futbolista en las 1,440 filas verificadas desde 1990 mapea únicamente a su nacionalidad FIFA principal en Transfermarkt (p. ej., Alexis Sánchez como único sello de Chile en el Arsenal).",
            ),
            (
                "Trampas de orden cronológico inverso en Destino de Fichaje",
                "Avanzar desde el primer club juvenil hacia hoy o asumir que se incluyen cesiones y agentes libres en la trayectoria del plantel.",
                "Destino de Fichaje retrocede estrictamente desde el club más reciente hacia atrás y cubre traspasos sénior permanentes con coste verificado, excluyendo cesiones y agentes libres (p. ej., Anthony Elanga: Newcastle → Nottingham Forest → Manchester United).",
            ),
            (
                "Campeones mundiales sudamericanos (Argentina, Brasil y Uruguay)",
                "Asumir que los antiguos récords de plantilla y camiseta siguen vigentes tras los mercados de 2023–2026.",
                "En los campeones del mundo sudamericanos verificados en Transfermarkt (junio de 2026): Argentina lidera con Enzo Fernández (€121.0M), Higuaín (€90.0M), Di María (€75.0M) y Julián Alvarez (€75.0M); Brasil con Neymar (€222.0M), Coutinho (€135.0M), Antony (€95.0M), Arthur (€80.6M) y Matheus Cunha (€74.2M, 2025); Uruguay con Darwin Núñez (€85.0M), Luis Suárez (€81.72M), Edinson Cavani (€64.5M) y Manuel Ugarte (€60.0M). Porteros / arqueros con dorsal #1 como Alisson (€72.5M) siguen en la élite.",
            ),
        ]
        th_trap, th_mistake, th_verified = (
            "Categoría de Error",
            "Error Frecuente del Jugador",
            "Regla / Dato Verificado en Transfermarkt",
        )
    else:
        mistakes_bank_rows = [
            (
                "Loan exclusions in Top Transfers",
                "Expecting a paid loan or delayed buyout (such as Kylian Mbappé in 2017 or Romelu Lukaku's loan spells) to count under the loan year.",
                "Top Transfers and Club Connect track permanent Transfermarkt transfers only: Mbappé counts in 2018 (€180.0M) and pure loans are excluded.",
            ),
            (
                "Euro (€) vs. British Pound (£) conversions",
                "Ranking Premier League deals by headline GBP (£) packages with hypothetical add-ons instead of verified Transfermarkt Euros (€).",
                "Playmaker normalizes every fee in Euros (€): Declan Rice (€116.6M) ranks just ahead of Moisés Caicedo (€116.0M), and Enzo Fernández stands at €121.0M.",
            ),
            (
                "Dual-nationality rules in Passport FC",
                "Guessing a player under a secondary passport or family heritage instead of their primary FIFA national team.",
                "Every player across the 1,440 verified post-1990 rows maps strictly to their primary FIFA nationality on Transfermarkt (e.g., Alexis Sánchez as Arsenal's sole verified Chile Unicorn).",
            ),
            (
                "Reverse-chronological traps in Transfer Destination",
                "Tracing forward from a player's youth academy or expecting loan spells and free transfers to appear on the path.",
                "Transfer Destination moves strictly backward from the most recent senior club and covers verified paid permanent senior transfers, excluding loans and free transfers (e.g., Anthony Elanga: Newcastle → Nottingham Forest → Manchester United).",
            ),
            (
                "South American World Cup champion nation records (Argentina, Brazil, Uruguay)",
                "Relying on outdated pre-2023 records when solving World Cup champion nationality boards.",
                "Across Transfermarkt's verified South American World Cup champions (June 2026): Argentina is led by Enzo Fernández (€121.0M), Gonzalo Higuaín (€90.0M), Ángel Di María (€75.0M), and Julián Alvarez (€75.0M); Brazil by Neymar (€222.0M), Philippe Coutinho (€135.0M), Antony (€95.0M), Arthur Melo (€80.6M), and Matheus Cunha (€74.2M, 2025); Uruguay by Darwin Núñez (€85.0M), Luis Suárez (€81.72M), Edinson Cavani (€64.5M), and Manuel Ugarte (€60.0M).",
            ),
        ]
        th_trap, th_mistake, th_verified = (
            "Mistake Category",
            "Common Player Trap",
            "Transfermarkt-Verified Rule & Record",
        )

    mistakes_rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background align-top">{esc(cat)}</td>
                            <td class="py-3 px-4 text-on-surface-variant align-top">{esc(trap)}</td>
                            <td class="py-3 pl-4 text-on-background align-top">{esc(fact)}</td>
                        </tr>"""
        for cat, trap, fact in mistakes_bank_rows
    )
    mistakes_table_caption = (
        "Errores frecuentes en trivia de fichajes y reglas verificadas en Transfermarkt"
        if is_es
        else "Common football transfer trivia mistakes and Transfermarkt-verified rules"
    )
    mistakes_table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(mistakes_table_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{esc(th_trap)}</th>
                            <th scope="col" class="py-3 px-4">{esc(th_mistake)}</th>
                            <th scope="col" class="py-3 pl-4">{esc(th_verified)}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{mistakes_rows_html}
                    </tbody>
                </table>"""

    tip_lbl = "CONSEJO PRÁCTICO:" if is_es else "PRACTICAL TIP:"
    case_cards_html = "\n".join(
        f"""            <article id="fact-check-{c["num"]}" class="glass-card rounded-2xl p-6 sm:p-8 border border-white/10 space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                    <span class="font-mono text-xs uppercase tracking-widest font-bold fa-accent-{accent_hue_from_hex(c["accent"])}">#{c["num"]} · {esc(c["badge"])}</span>
                    <span class="material-symbols-outlined text-[20px] fa-accent-{accent_hue_from_hex(c["accent"])}" aria-hidden="true">shield</span>
                </div>
                <h2 class="font-headline text-2xl sm:text-3xl italic uppercase text-on-background">{esc(c["title"])}</h2>
                <p class="font-body text-sm sm:text-base text-on-surface-variant italic border-l-2 pl-4 fa-accent-border-{accent_hue_from_hex(c["accent"])}">{esc(c["myth"])}</p>
                <p class="font-body text-base text-on-background leading-relaxed">{esc(c["verdict"])}</p>
                <p class="font-mono text-xs text-on-surface-variant bg-black/40 border border-white/5 rounded-xl px-4 py-3">
                    <strong class="fa-accent-{accent_hue_from_hex(c["accent"])}">{tip_lbl}</strong> {esc(c["tip"])}
                </p>
            </article>"""
        for c in case_files
    )

    mode_pills_html = render_mode_pills_html(games, game_prefix, lang)

    faq_html = render_faq_details_html(faqs)

    league_links = "".join(
        f'<a href="{c["es_path"] if is_es else c["en_path"]}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-accent/40 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase text-on-background">{esc(c["name_es"] if is_es else c["name_en"])}</span>'
        f'<span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        for c in LEAGUE_CONFIGS
    )
    companion_html = "".join(
        f'<a href="{href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase fa-accent-{accent_hue_from_hex(col)}">{esc(lbl)}</span>'
        f'<span class="material-symbols-outlined text-[18px] fa-accent-{accent_hue_from_hex(col)}" aria-hidden="true">arrow_forward</span></a>'
        for href, lbl, col in companion_links
    )

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <a href="{guides_anchor}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Guías" if is_es else "Guides"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <span class="text-accent font-semibold">{esc(crumb_label)}</span>
            </nav>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{esc(subtitle)}</p>
        </section>

        <section class="glass-card rounded-2xl p-6 border border-accent/25 bg-accent/5 space-y-2">
            <div class="font-mono text-xs uppercase tracking-widest text-accent font-bold">{esc(summary_label)}</div>
            <p class="font-body text-base text-on-background leading-relaxed">{esc(summary_body)}</p>
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="fact-check-reference-table-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(table_h2)}</h2>
                <span class="font-mono text-xs fa-accent-cyan uppercase tracking-wider">{esc(table_pill)}</span>
            </div>
{render_scrollable_table_wrapper(ref_table_html, "fact-check-reference-table-heading")}
{render_table_source_note("transfermarkt_var", lang)}
        </section>

        <section id="common-mistakes-bank" class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="common-mistakes-bank-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(mistakes_bank_h2)}</h2>
                <span class="font-mono text-xs fa-accent-amber uppercase tracking-wider">{esc(mistakes_bank_pill)}</span>
            </div>
{render_scrollable_table_wrapper(mistakes_table_html, "common-mistakes-bank-heading")}
{render_table_source_note("transfermarkt_var", lang)}
        </section>

        <section class="space-y-6">
{case_cards_html}
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(modes_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{mode_pills_html}
            </div>
        </section>

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS"}</h2>
            <div class="space-y-4">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(explore_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {league_links}
                {companion_html}
            </div>
        </section>"""

    return render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=GUIDE_ROUTES["transfer_fact_check"].get("pt_path"),
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="article",
    )


def _truncate_toc_label(text: str, max_len: int = 34) -> str:
    """Word-boundary fallback truncation for TOC pill labels when an explicit label is omitted."""
    cleaned = " ".join(str(text or "").split())
    if len(cleaned) <= max_len:
        return cleaned
    window = cleaned[:max_len]
    if not cleaned[max_len].isspace() and " " in window:
        window = window.rsplit(" ", 1)[0]
    window = window.rstrip(" ,;:-·(–—")
    if not window:
        window = cleaned[:max_len].rstrip()
    return f"{window}…"


def render_var_mistakes_pillar(games, lang, date_modified=None):
    """
    Renders the VAR-grounded Football Trivia Mistakes & Traps pillar page
    (/guides/football-trivia-mistakes/ & /es/guias/errores-trivia-futbol/)
    with 16 verified 134-167 word citable Transfermarkt/Wikidata answer blocks
    (4,500+ words per locale), a 16-row myth-vs-fact table, chapter jump links,
    inline links to daily game modes and club/league/award hubs, 10 FAQs, and
    Article + Dataset + BreadcrumbList + FAQPage JSON-LD.
    """
    from scripts import build_entity_hubs

    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    mode_count = len(games)
    games_by_id = {g["id"]: g for g in games}
    linem_name = games_by_id.get("linem_up", {}).get(
        "name_es" if is_es else "name", "Once Inicial" if is_es else "Lin'em Up"
    )
    asset_prefix = "../../../" if is_es else "../../"
    en_path = GUIDE_ROUTES["football_trivia_mistakes"]["en_path"]
    es_path = GUIDE_ROUTES["football_trivia_mistakes"]["es_path"]
    canonical_path = es_path if is_es else en_path
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    home_href = "/es/" if is_es else "/"
    guides_anchor = (
        GUIDE_ROUTES["guides_index"]["es_path"]
        if is_es
        else GUIDE_ROUTES["guides_index"]["en_path"]
    )
    game_prefix = "/es/games/" if is_es else "/games/"
    var_modes, _fixed_modes = get_var_mode_lists(games, lang=lang)
    var_list_str = format_localized_list(var_modes, lang=lang)

    if is_es:
        title = "16 Errores de Trivia de Fútbol y Trampas VAR | Playmaker"
        description = (
            "Guía VAR definitiva de Playmaker con 16 trampas verificadas en Transfermarkt y "
            "Wikidata: cesiones, euros vs. libras, cantera, Europa League, Balón de Oro y más."
        )
        h1_html = (
            '16 ERRORES Y TRAMPAS DE <span class="text-primary-container neon-text-glow">'
            "TRIVIA DE FÚTBOL</span>"
        )
        subtitle = (
            "Manual completo del motor VAR de Playmaker: 16 capítulos verificados con registros de "
            "Transfermarkt y Wikidata (actualizados a junio de 2026) para proteger tu racha diaria."
        )
        crumb_label = "Errores y Trampas VAR"
        toc_h2 = "ÍNDICE RÁPIDO DE LOS 16 CAPÍTULOS VAR"
        table_h2 = "RESUMEN VAR: 16 TRAMPAS FRECUENTES FRENTE A LA REGLA VERIFICADA"
        table_pill = "TRANSFERMARKT & WIKIDATA · JUNIO 2026"
        th_cat = "Categoría VAR"
        th_myth = "Error Habitual del Jugador"
        th_rule = "Regla Verificada en Playmaker"
        th_example = "Ejemplo Verificado"
        practice_label = "PRACTICA Y VERIFICA:"
        summary_rows = [
            (
                "1. Cesiones vs. Traspasos Permanentes",
                "Contar préstamos con opción o cesiones previas en Top Fichajes y Conexión de Clubes.",
                "Solo entran traspasos permanentes con coste en euros (€) en el año de compra definitiva.",
                "Kylian Mbappé: 2018 (€180.0M), no la cesión de 2017.",
            ),
            (
                "2. Euros (€) vs. Libras Esterlinas (£)",
                "Ordenar fichajes ingleses según titulares en libras con variables máximas.",
                "Todos los importes se normalizan en euros (€) según Transfermarkt sin variables no cumplidas.",
                "Declan Rice (€116.6M) supera a Moisés Caicedo (€116.0M).",
            ),
            (
                "3. Cantera vs. Partidos Sénior",
                "Usar etapas juveniles, Primavera o filiales sin debut oficial con el primer equipo.",
                "Pasaporte FC, Esto y Aquello y Cadena de Jugadores exigen partidos oficiales sénior.",
                "Solo cuentan presencias sénior oficiales desde 1990 en Pasaporte FC.",
            ),
            (
                "4. Doble Nacionalidad y Pasaportes",
                "Asumir que un pasaporte comunitario europeo cuenta como selección en Pasaporte FC.",
                "Cada futbolista se asigna únicamente a su nacionalidad FIFA principal en Transfermarkt.",
                "Alexis Sánchez es el sello único de Chile en el Arsenal.",
            ),
            (
                "5. Cortes de Época y Rondas Previas",
                "Incluir goles de rondas previas de Champions o suplentes de prórroga en Once Inicial.",
                "Máximos Goleadores cubre 2012/13–2025/26 desde fase de grupos; Once Inicial usa solo titulares.",
                "14 temporadas verificadas de liga y Champions (2012/13–2025/26).",
            ),
            (
                "6. Cláusulas de Recompra y Trueques",
                "Restar el precio neto en trueques o ignorar el importe bruto de una recompra oficial.",
                "Transfermarkt registra cada movimiento permanente por su valoración contable oficial en euros.",
                "Arthur (€80.6M) y Miralem Pjanić (€60.0M) cuentan por separado.",
            ),
            (
                "7. Agentes Libres y Ley Bosman (€0)",
                "Introducir fichajes a coste cero como Lionel Messi al PSG en tableros de Top Fichajes.",
                "Los traspasos gratuitos (€0) quedan fuera de Top Fichajes pero valen en modos de apariciones.",
                "Messi al PSG (€0) vale en Esto y Aquello, no en Top Fichajes.",
            ),
            (
                "8. Champions vs. UEFA Europa League",
                "Mezclar goleadores de Europa League con tableros de Champions o rondas previas.",
                "Europa League tiene su propio registro verificado de 140 filas en 14 temporadas (2012/13–2025/26).",
                "140 registros verificados de Europa League separados de la UCL.",
            ),
            (
                "9. Eras del Balón de Oro (1956–2025)",
                "Suponer que Pelé o Maradona ganaron el trofeo original o confundir la edición cancelada de 2020.",
                "Hasta 1994 solo votaban europeos; 2020 no tuvo ganador y el registro suma 34 leyendas resueltas.",
                "George Weah (1995) fue el primer ganador no europeo oficial.",
            ),
            (
                "10. Puentes Sudamérica–Europa (CONMEBOL)",
                "Olvidar la venta directa desde Palmeiras, River Plate o Flamengo al comparar récords.",
                "Las ventas verificadas desde clubes sudamericanos entran en el libro global de Transfermarkt.",
                "Palmeiras, River Plate y Flamengo superan el corte VAR de Playmaker.",
            ),
            (
                "11. Mercado de Invierno y Goles Divididos",
                "Sumar goles de dos ligas distintas en una misma temporada de Máximos Goleadores.",
                "Cada tablero de Máximos Goleadores cuenta solo goles marcados en esa competición y temporada.",
                "Un traspaso en enero mantiene separados los goles de cada liga.",
            ),
            (
                "12. Minutos Compartidos vs. Mismo Vestuario",
                "Asumir que coincidir en una plantilla sin compartir minutos cuenta en Jugó Con.",
                "Jugó Con ordena compañeros según partidos oficiales compartidos sobre el césped.",
                "Lesiones largas o banquillo sin minutos reducen el puesto en Jugó Con.",
            ),
            (
                "13. Alias de Clubes y Nombres Oficiales",
                "Creer que AS Monaco y Monaco o Inter y FC Internazionale son entidades distintas.",
                "Playmaker normaliza alias oficiales y nombres históricos hacia un único identificador de club.",
                "AS Monaco, Sporting CP y Bayer 04 Leverkusen unifican sus alias.",
            ),
            (
                "14. Internacionalidades vs. Clubes",
                "Confundir partidos con la selección absoluta con apariciones de club en Pasaporte FC.",
                "Pasaporte FC combina apariciones sénior de club desde 1990 con nacionalidad FIFA principal.",
                "No hace falta debutar en un Mundial para sellar un país en Pasaporte FC.",
            ),
            (
                "15. Valor de Mercado vs. Precio de Traspaso",
                "Usar el precio histórico pagado en vez de la tasación vigente en Más o Menos.",
                "Más o Menos compara valores de mercado actualizados, no el importe de traspasos pasados.",
                "Un jugador fichado libre puede liderar el valor de mercado actual.",
            ),
            (
                "16. Trivia Inversa en Cualquiera Menos",
                "Nombrar al astro excluido o desperdiciar vidas en respuestas de una sola columna.",
                "En Cualquiera Menos el jugador vetado resta vida; los perfiles comodín resuelven varias tablas.",
                "Un centrocampista con doble paso de club acelera tableros de 3 criterios.",
            ),
        ]
        var_blocks = [
            (
                "loan-vs-permanent",
                "TRAMPA VAR #1 · MERCADO DE FICHAJES",
                "Cesiones frente a traspasos permanentes en Top Fichajes y Destino de Fichaje",
                "#10b981",
                (
                    "Una de las apelaciones más repetidas en el motor VAR de Playmaker surge cuando un "
                    "jugador introduce una cesión célebre en Top Fichajes, Conexión de Clubes o Destino "
                    "de Fichaje. Según la metodología oficial de Transfermarkt actualizada a junio de "
                    "2026, las cesiones puras y las tarifas de préstamo quedan excluidas de los tableros "
                    "de fichajes permanentes. El caso más icónico es Kylian Mbappé: su llegada inicial "
                    "del AS Monaco al Paris Saint-Germain en 2017 fue una cesión, por lo que su traspaso "
                    "verificado de €180.0M computa estrictamente en 2018 cuando se ejecutó la compra "
                    "definitiva. Lo mismo sucede con Romelu Lukaku y Álvaro Morata, cuyas cesiones "
                    "temporales no generan entradas en Top Fichajes ni eslabones en Destino de Fichaje. "
                    "En cambio, si el préstamo incluyó apariciones oficiales sénior con el primer equipo, "
                    "ese club sí cuenta en Esto y Aquello, Jugó Con y Pasaporte FC. Distinguir entre "
                    "traspasos permanentes con coste y apariciones sénior evita perder vidas evitables."
                ),
                (
                    "Antes de confirmar una respuesta en modos de mercado, pregúntate si el club comprador "
                    "adquirió los derechos federativos definitivos en esa ventana o si la operación se firmó "
                    "como cesión con opción de compra posterior. En el caso de grandes ventas del AS Monaco "
                    "o del Atlético de Madrid, verificar el año exacto de ejecución definitiva te ahorra "
                    "fallos en los últimos huecos de Top Fichajes y Destino de Fichaje."
                ),
                [
                    (f"{game_prefix}top_transfers.html", "Jugar Top Fichajes"),
                    (f"{game_prefix}transfer_destination.html", "Jugar Destino de Fichaje"),
                    ("/es/clubes/paris-saint-germain/", "Hub de PSG"),
                    ("/es/clubes/as-monaco/", "Hub de AS Monaco"),
                ],
                "Cesiones vs. Traspasos Permanentes",
            ),
            (
                "euro-vs-pound",
                "TRAMPA VAR #2 · TIPO DE CAMBIO",
                "Conversiones de euros (€) frente a libras esterlinas (£) en la Premier League",
                "#0ea5e9",
                (
                    "Los titulares de la prensa británica expresan habitualmente los grandes fichajes "
                    "en libras esterlinas (£) e incluyen bonus futuros que rara vez se cumplen por "
                    "completo, provocando constantes tropiezos en los tableros de la Premier League y "
                    "de la selección de Inglaterra. Playmaker elimina esa inconsistencia estandarizando "
                    "todos los importes definitivos en euros (€) conforme al libro histórico de "
                    "Transfermarkt actualizado a junio de 2026. Por esa razón, Enzo Fernández figura "
                    "en €121.0M, Declan Rice alcanza €116.6M justo por delante de Moisés Caicedo "
                    "(€116.0M), Jude Bellingham marca €127.0M en el Real Madrid y Florian Wirtz "
                    "lidera los registros alemanes con €125.0M para el Liverpool. Al comparar traspasos "
                    "separados por pocos millones en Chelsea, Arsenal o Manchester United, convierte "
                    "mentalmente la cifra fija a euros y desconfía de los totales inflados con variables. "
                    "Si detectas una discrepancia real en un fichaje reciente, puedes activar el botón "
                    "Revisar VAR en cualquiera de los modos habilitados."
                ),
                (
                    "La diferencia cambiaria histórica explica por qué dos fichajes anunciados en Inglaterra "
                    "por £100M en años distintos aparecen separados por varios millones en euros dentro de "
                    "Transfermarkt. Consultar los hubs de Chelsea, Arsenal, Liverpool o Newcastle United "
                    "permite memorizar los tramos exactos en euros antes de afrontar el reto diario."
                ),
                [
                    (f"{game_prefix}top_transfers.html", "Jugar Top Fichajes"),
                    ("/es/ligas/premier-league/", "Hub Premier League"),
                    ("/es/clubes/arsenal/", "Hub de Arsenal"),
                    ("/es/clubes/chelsea/", "Hub de Chelsea"),
                ],
                "Euros (€) vs. Libras Esterlinas (£)",
            ),
            (
                "academy-vs-senior",
                "TRAMPA VAR #3 · APARICIONES OFICIALES",
                "Etapas de cantera y equipos filiales frente a partidos sénior oficiales",
                "#f59e0b",
                (
                    "Muchos aficionados recuerdan que una estrella creció en La Masia, La Fábrica, "
                    "Carrington o el filial Primavera de un club italiano, pero fallan al usar ese club "
                    "en Pasaporte FC, Esto y Aquello o Cadena de Jugadores. La regla verificada de "
                    "Playmaker es estricta: un futbolista solo queda vinculado a un club si disputó al "
                    "menos un partido oficial con el primer equipo sénior en Transfermarkt. Un paso "
                    "exclusivo por categorías sub-19, reservas, Castilla o equipos B sin debut oficial "
                    "en liga o copa profesional no desbloquea casillas ni eslabones de trayectoria. "
                    "Del mismo modo, un futbolista fichado y cedido inmediatamente antes de debutar "
                    "con su club propietario tampoco computa para ese equipo en modos de apariciones. "
                    "Esta distinción resulta decisiva en clubes con grandes redes de cesiones como "
                    "Chelsea, Manchester City, Real Madrid o Juventus, donde comprobar si existió "
                    "debut sénior real protege tus vidas y mantiene intacta tu racha diaria."
                ),
                (
                    "Un truco fiable para no caer en la trampa de la cantera consiste en recordar un partido "
                    "oficial concreto —liga, copa doméstica o competición europea— en el que el jugador "
                    "saltó al campo con el primer equipo. Si solo recuerdas partidos de Youth League o "
                    "amistosos de pretemporada, busca un perfil sénior consolidado para asegurar la casilla."
                ),
                [
                    (f"{game_prefix}passport_fc.html", "Jugar Pasaporte FC"),
                    (f"{game_prefix}this_and_that.html", "Jugar Esto y Aquello"),
                    ("/es/clubes/real-madrid/", "Hub de Real Madrid"),
                    ("/es/clubes/barcelona/", "Hub de Barcelona"),
                ],
                "Cantera vs. Partidos Sénior",
            ),
            (
                "dual-nationality",
                "TRAMPA VAR #4 · SELECCIONES Y PASAPORTES",
                "Doble nacionalidad, pasaportes comunitarios y selección FIFA principal",
                "#a855f7",
                (
                    "En el fútbol europeo moderno, decenas de estrellas sudamericanas y africanas "
                    "poseen pasaporte español, italiano o francés para liberar plazas extracomunitarias, "
                    "lo que genera un error clásico en Pasaporte FC, Esto y Aquello y Top Fichajes "
                    "por selección. Playmaker asigna a cada uno de los más de 108,000 futbolistas "
                    "indexados en Transfermarkt una única nacionalidad deportiva FIFA principal. "
                    "Por ejemplo, los internacionales argentinos, brasileños y uruguayos con pasaporte "
                    "comunitario español cuentan exclusivamente para Argentina, Brasil o Uruguay, y "
                    "Alexis Sánchez aparece como sello único de Chile en el Arsenal dentro de las "
                    "1,440 filas verificadas de Pasaporte FC desde 1990. Cuando un jugador representó "
                    "a una selección juvenil y luego cambió de federación absoluta bajo normativa FIFA, "
                    "prevalece siempre su selección absoluta oficial en Transfermarkt. Verificar qué "
                    "camiseta defendió en torneos oficiales FIFA resuelve la mayoría de dudas antes "
                    "de arriesgar una vida en el nivel Difícil o El Unicornio."
                ),
                (
                    "Esta regla es especialmente útil en selecciones con fuerte diáspora futbolística como "
                    "Marruecos, Francia, España, Italia o Estados Unidos. Si un jugador cambió de federación "
                    "antes de un Mundial o una Copa África, piensa siempre en la bandera FIFA bajo la que "
                    "compite en la categoría absoluta actual."
                ),
                [
                    (f"{game_prefix}passport_fc.html", "Jugar Pasaporte FC"),
                    ("/es/selecciones/", "Las 16 Selecciones"),
                    ("/es/selecciones/espana/", "Hub de España"),
                    ("/es/selecciones/marruecos/", "Hub de Marruecos"),
                ],
                "Doble Nacionalidad y Pasaportes",
            ),
            (
                "era-cutoffs",
                "TRAMPA VAR #5 · CORTES HISTÓRICOS",
                "Cortes de temporada, rondas previas de Champions y titulares de Once Inicial",
                "#fb7185",
                (
                    "El último gran grupo de errores en trivia futbolística proviene de mezclar eras, "
                    "rondas preliminares o suplentes que decidieron un partido desde el banquillo. "
                    "Cada modo de Playmaker aplica ventanas verificadas transparentes: Máximos "
                    "Goleadores cubre exactamente 14 temporadas completas desde 2012/13 hasta 2025/26 "
                    "en las cinco grandes ligas y la UEFA Champions League, contando únicamente goles "
                    "desde la fase de grupos o fase de liga hasta la final y excluyendo rondas "
                    "clasificatorias previas. En Pasaporte FC, el corte arranca en 1990 con partidos "
                    "sénior oficiales para mantener plantillas reconocibles. Por último, en "
                    f"{linem_name} solo entran los 22 futbolistas que saltaron al campo en el once "
                    "inicial según actas oficiales de la UEFA, FIFA y ligas nacionales: ningún "
                    "suplente de prórroga ni goleador que entró en el minuto 80 puede ocupar una "
                    "casilla oculta. Recordar estas fronteras temporales te ahorra fallos frustrantes "
                    "en los retos diarios y en los packs por competición."
                ),
                (
                    "Cuando juegues Once Inicial en finales míticas, desconfía de los revulsivos famosos "
                    "que marcaron entrando en la segunda parte. Reconstruye primero la línea defensiva y "
                    "el portero titular desde el saque inicial antes de completar los atacantes."
                ),
                [
                    (f"{game_prefix}linem_up.html", f"Jugar {linem_name}"),
                    (f"{game_prefix}top_scorers.html", "Jugar Máximos Goleadores"),
                    ("/es/ligas/champions-league/", "Hub Champions League"),
                ],
                "Cortes de Época y Rondas Previas",
            ),
            (
                "buyback-and-swaps",
                "TRAMPA VAR #6 · INGENIERÍA DE FICHAJES",
                "Cláusulas de recompra, trueques contables y pagos fraccionados en Transfermarkt",
                "#10b981",
                (
                    "Los intercambios de jugadores y las cláusulas de recompra generan algunas de las "
                    "sorpresas más frecuentes en Top Fichajes y Conexión de Clubes porque los aficionados "
                    "recuerdan el saldo neto en efectivo y no la cifra bruta registrada por los clubes. "
                    "En la base histórica de Transfermarkt actualizada a junio de 2026, cada movimiento "
                    "permanente dentro de un trueque se contabiliza como un traspaso independiente con "
                    "su valoración oficial declarada en euros (€). El paradigma moderno es la operación "
                    "de 2020 entre FC Barcelona y Juventus: Arthur Melo figura como venta de €80.6M y "
                    "Miralem Pjanić como llegada de €60.0M, sin compensarse entre sí en el libro de "
                    "traspasos. Exactamente igual ocurre con las recompras ejecutadas por Real Madrid, "
                    "Chelsea o Juventus, donde el precio de retorno vuelve a computar como fichaje "
                    "permanente completo. Recordar que los libros contables de Transfermarkt nunca "
                    "restan trueques explica por qué ciertos centrocampistas aparecen inesperadamente "
                    "en los diez fichajes más caros de su club."
                ),
                (
                    "Si un tablero de Top Fichajes del Barcelona, la Juventus o el Atlético de Madrid "
                    "te deja un hueco alto difícil de explicar por fama deportiva, piensa en grandes "
                    "operaciones cruzadas o recompras de la última década valoradas por encima de €50M."
                ),
                [
                    (f"{game_prefix}top_transfers.html", "Jugar Top Fichajes"),
                    (f"{game_prefix}club_connect.html", "Jugar Conexión de Clubes"),
                    ("/es/clubes/juventus/", "Hub de Juventus"),
                    ("/es/clubes/barcelona/", "Hub de Barcelona"),
                ],
                "Cláusulas de Recompra y Trueques",
            ),
            (
                "free-bosman-transfers",
                "TRAMPA VAR #7 · AGENTES LIBRES",
                "Traspasos gratuitos, Ley Bosman (€0) y diferencia entre fichaje pagado y carrera",
                "#06b6d4",
                (
                    "Desde la sentencia Bosman de 1995, algunos de los movimientos más mediáticos de la "
                    "historia reciente se cerraron con carta de libertad y prima de fichaje privada sin "
                    "traspaso entre clubes. Lionel Messi al Paris Saint-Germain, Robert Lewandowski al "
                    "Bayern de Múnich, Kylian Mbappé al Real Madrid o David Alaba al Santiago Bernabéu "
                    "se registran con coste oficial de €0 en Transfermarkt. Como consecuencia directa, "
                    "ningún agente libre entra jamás en los tableros de Top Fichajes ni en las listas de "
                    "fichajes récord de los hubs de clubes, por muy alto que fuese su salario o su bono "
                    "de firma. Sin embargo, en cuanto disputan su primer partido oficial sénior con el "
                    "nuevo escudo, esos mismos futbolistas pasan a ser totalmente válidos en Esto y "
                    "Aquello, Pasaporte FC, Cadena de Jugadores, Compañeros y Jugó Con. Separar prima "
                    "de fichaje privada de traspaso oficial entre clubes te protege de un error muy "
                    "habitual en rondas de presión."
                ),
                (
                    "Cuando dudes si una superestrella entra en Top Fichajes del Real Madrid, PSG o Bayern "
                    "de Múnich, recuerda si agotó su contrato anterior. Las llegadas libres brillan en "
                    "Esto y Aquello y Pasaporte FC, pero nunca ocupan casillas de coste en euros."
                ),
                [
                    (f"{game_prefix}this_and_that.html", "Jugar Esto y Aquello"),
                    (f"{game_prefix}player_chain.html", "Jugar Cadena de Jugadores"),
                    ("/es/clubes/bayern-munich/", "Hub de Bayern Munich"),
                    ("/es/clubes/real-madrid/", "Hub de Real Madrid"),
                ],
                "Agentes Libres y Ley Bosman (€0)",
            ),
            (
                "ucl-vs-europa-league",
                "TRAMPA VAR #8 · COMPETICIONES UEFA",
                "UEFA Champions League frente a UEFA Europa League en goleadores y cruces europeos",
                "#f97316",
                (
                    "Muchos jugadores mezclan goles marcados en la UEFA Europa League con la tabla de "
                    "la UEFA Champions League cuando un gran club desciende desde la fase de grupos o "
                    "disputa una campaña brillante los jueves. Playmaker mantiene ambas competiciones "
                    "estrictamente separadas en sus registros verificados de Transfermarkt: la Champions "
                    "League cuenta con su propio tablero de 14 temporadas (2012/13–2025/26), mientras "
                    "que la UEFA Europa League dispone de un hub dedicado respaldado por 140 filas "
                    "verificadas de goleadores en las mismas 14 campañas desde la fase de grupos hasta "
                    "la final. Goleadores destacados de jueves europeos con Sevilla FC, AS Roma, Benfica, "
                    "Villarreal CF o Manchester United no suman sus tantos de Europa League en el ranking "
                    "de Champions League ni viceversa. Consultar qué torneo UEFA jugó un delantero cada "
                    "primavera evita confundir botas de oro continentales y mejora tu precisión en "
                    "Máximos Goleadores y en los packs europeos."
                ),
                (
                    "Clubes especialistas en Europa League como Sevilla FC, Villarreal CF, AS Roma o "
                    "Benfica concentran decenas de goleadores verificados en nuestro hub de Europa League. "
                    "Repasar esas 14 temporadas te da una ventaja enorme en preguntas de competiciones UEFA."
                ),
                [
                    ("/es/ligas/europa-league/", "Hub UEFA Europa League"),
                    ("/es/clubes/sevilla/", "Hub de Sevilla FC"),
                    ("/es/clubes/roma/", "Hub de AS Roma"),
                    (f"{game_prefix}top_scorers.html", "Jugar Máximos Goleadores"),
                ],
                "Champions vs. UEFA Europa League",
            ),
            (
                "ballon-dor-eligibility",
                "TRAMPA VAR #9 · PALMARÉS HISTÓRICO",
                "Reglas históricas del Balón de Oro (1956–2025), cambios de 1995 y el vacío de 2020",
                "#eab308",
                (
                    "El Balón de Oro es una fuente constante de trampas históricas en trivias de fútbol "
                    "porque sus criterios de elegibilidad cambiaron tres veces desde 1956. Entre 1956 y "
                    "1994, France Football solo permitió votar a futbolistas de nacionalidad europea que "
                    "jugaran en clubes europeos, dejando fuera del palmarés oficial a leyendas como Pelé "
                    "y Diego Maradona (aunque años después se publicaran reevaluaciones simbólicas). En "
                    "1995 el premio se abrió a cualquier jugador de ligas europeas y George Weah hizo "
                    "historia como primer ganador no europeo; en 2007 pasó a ser global y entre 2010 y "
                    "2015 se fusionó temporalmente como FIFA Ballon d'Or. Además, la edición de 2020 fue "
                    "cancelada oficialmente sin ganador por la pandemia. El hub del Balón de Oro de "
                    "Playmaker documenta 34 leyendas resueltas entre 1956 y 2025 cruzando Wikidata y "
                    "Transfermarkt, permitiendo verificar ganadores, nacionalidades y clubes sin caer en "
                    "mitos de premios honoríficos."
                ),
                (
                    "Si una pregunta te pide ganadores oficiales del Balón de Oro por país o club, no "
                    "incluyas premios simbólicos retrospectivos ni asignes un ganador a 2020. Nuestro hub "
                    "de Balón de Oro resume el palmarés verificado completo desde Stanley Matthews hasta 2025."
                ),
                [
                    ("/es/premios/balon-de-oro/", "Hub del Balón de Oro"),
                    ("/es/selecciones/argentina/", "Hub de Argentina"),
                    ("/es/selecciones/brasil/", "Hub de Brasil"),
                    (f"{game_prefix}played_with.html", "Jugar Jugó Con"),
                ],
                "Eras del Balón de Oro (1956–2025)",
            ),
            (
                "latam-to-europe-bridges",
                "TRAMPA VAR #10 · PUENTE CONMEBOL–EUROPA",
                "Traspasos directos desde Palmeiras, River Plate y Flamengo hacia Europa",
                "#22c55e",
                (
                    "En los retos de Transfermarkt y Conexión de Clubes, muchos aficionados piensan solo "
                    "en compras entre clubes europeos y pasan por alto las grandes exportaciones directas "
                    "desde Sudamérica. Playmaker integra registros verificados de ventas y leyendas de "
                    "gigantes de la CONMEBOL que superan nuestro umbral estricto de calidad: SE Palmeiras, "
                    "River Plate y CR Flamengo cuentan con 10 fichajes verificados cada uno y más de 60 "
                    "registros cruzados en los modos diarios. Estrellas como Vinícius Júnior desde Flamengo, "
                    "Julián Álvarez y Enzo Fernández desde River Plate, o Endrick y Estêvão desde Palmeiras "
                    "aparecen en el libro oficial de Transfermarkt en el año en que se formaliza su "
                    "traspaso permanente a Europa, no cuando se anuncia un preacuerdo siendo menores de "
                    "18 años. Conocer estos puentes directos entre Sudamérica y las cinco grandes ligas "
                    "desbloquea respuestas decisivas en Cadena de Jugadores y Top Fichajes."
                ),
                (
                    "Fíjate especialmente en los fichajes de jóvenes prodigios sudamericanos acordados a "
                    "los 16 o 17 años: Transfermarkt asigna el traspaso a la ventana en la que cumplen la "
                    "mayoría de edad y se incorporan oficialmente a su nuevo club europeo."
                ),
                [
                    ("/es/clubes/palmeiras/", "Hub de Palmeiras"),
                    ("/es/clubes/river-plate/", "Hub de River Plate"),
                    ("/es/clubes/flamengo/", "Hub de Flamengo"),
                    (f"{game_prefix}club_connect.html", "Jugar Conexión de Clubes"),
                ],
                "Puentes Sudamérica–Europa (CONMEBOL)",
            ),
            (
                "winter-window-transfers",
                "TRAMPA VAR #11 · MERCADO DE INVIERNO",
                "Fichajes de enero y goles repartidos entre dos ligas en Máximos Goleadores",
                "#38bdf8",
                (
                    "Los traspasos cerrados en el mercado de invierno de enero generan una doble trampa "
                    "en trivia diaria: en modos de fichajes afectan al año natural del movimiento, y en "
                    "Máximos Goleadores dividen la cosecha goleadora de una misma temporada. En Playmaker, "
                    "cada tablero de Máximos Goleadores mide estrictamente los goles anotados dentro de "
                    "una sola competición y una sola campaña entre 2012/13 y 2025/26. Si un delantero "
                    "anota 14 goles en la Bundesliga durante el otoño y ficha por un club de la Premier "
                    "League en enero para sumar otros 8 goles en primavera, nunca aparece con 22 tantos "
                    "en ninguno de los dos tableros: cada liga conserva solo los goles marcados en sus "
                    "propias jornadas. En cambio, si el traspaso invernal ocurre entre dos clubes de la "
                    "misma liga doméstica, sus goles sí se acumulan dentro del mismo campeonato. Verificar "
                    "si el cambio de enero cruzó fronteras nacionales evita sobrestimar totales de temporada."
                ),
                (
                    "Un ejemplo clásico son delanteros fichados en enero entre Serie A, Bundesliga y "
                    "Premier League: antes de elegir a un goleador de mitad de curso, recuerda cuántos "
                    "meses jugó realmente en la liga que exige el tablero."
                ),
                [
                    (f"{game_prefix}top_scorers.html", "Jugar Máximos Goleadores"),
                    (f"{game_prefix}transfer_destination.html", "Jugar Destino de Fichaje"),
                    ("/es/ligas/bundesliga/", "Hub Bundesliga"),
                    ("/es/ligas/serie-a/", "Hub Serie A"),
                ],
                "Mercado de Invierno y Goles Divididos",
            ),
            (
                "shared-appearances-vs-squad",
                "TRAMPA VAR #12 · COMPAÑEROS EN EL CÉSPED",
                "Partidos compartidos en Jugó Con y Compañeros frente a coincidir en la plantilla",
                "#c084fc",
                (
                    "Uno de los malentendidos más sutiles en Jugó Con y Compañeros aparece cuando dos "
                    "futbolistas figuraron en la misma plantilla durante dos o tres temporadas pero "
                    "apenas coincidieron sobre el césped por lesiones prolongadas, cesiones o rotaciones "
                    "de portería. El algoritmo de Jugó Con revela las 5 pistas del jugador misterioso "
                    "ordenadas desde su 20.º hasta su 1.º compañero más frecuente en partidos oficiales "
                    "compartidos, no por años en nómina. Por eso un portero suplente o un canterano "
                    "convocado sin minutos rara vez figura entre los socios principales de una estrella, "
                    "mientras que un compañero de club y selección nacional —como un bloque compartido en "
                    "el Real Madrid y España o en el Bayern y Alemania— escala rápidamente hasta el podio "
                    "de coincidencias. Leer las cartas en orden de frecuencia real te permite detectar "
                    "primero la liga, luego el club principal y finalmente la generación exacta del jugador."
                ),
                (
                    "Si las pistas iniciales de Jugó Con mezclan jugadores de un mismo club con compañeros "
                    "de una selección concreta, prioriza a titulares indiscutibles que jugaron más de 100 "
                    "partidos juntos tanto en liga como en torneos internacionales."
                ),
                [
                    (f"{game_prefix}played_with.html", "Jugar Jugó Con"),
                    (f"{game_prefix}teammates.html", "Jugar Compañeros"),
                    ("/es/guias/estrategia-jugo-con/", "Guía de Jugó Con"),
                ],
                "Minutos Compartidos vs. Mismo Vestuario",
            ),
            (
                "club-name-aliases",
                "TRAMPA VAR #13 · IDENTIDAD DE CLUBES",
                "Alias oficiales, nombres históricos y clubes con denominaciones múltiples",
                "#14b8a6",
                (
                    "Los aficionados hispanohablantes e ingleses utilizan a menudo nombres distintos para "
                    "el mismo club: Inter de Milán o Internazionale, Bayern de Múnich o FC Bayern, "
                    "Atlético de Madrid o Atleti, AS Monaco o Monaco, Sporting de Lisboa o Sporting CP "
                    "y Bayer Leverkusen o Bayer 04. En Playmaker, la base de datos normaliza estos alias "
                    "históricos y lingüísticos hacia una única entidad verificada para que nunca pierdas "
                    "una respuesta correcta por una variante ortográfica o idiomática. Donde sí existe "
                    "una trampa real es al confundir clubes de la misma ciudad con historiales distintos "
                    "—como AC Milan frente a Inter, Benfica frente a Sporting CP, AS Roma frente a SS "
                    "Lazio o Everton frente a Liverpool— o al olvidar que un club cambió de nombre "
                    "comercial sin perder su linaje. Comprobar el escudo exacto en nuestros 40 hubs de "
                    "clubes evita mezclar rivales ciudadanos en Esto y Aquello y Cadena de Jugadores."
                ),
                (
                    "En derbis históricos como Roma–Lazio, Benfica–Sporting CP, Milan–Inter o Liverpool–Everton, "
                    "solo unos pocos futbolistas cruzaron directamente de acera. Esos 'puentes de derbi' "
                    "son oro puro para desbloquear casillas difíciles de Esto y Aquello."
                ),
                [
                    ("/es/clubes/", "Los 40 Hubs de Clubes"),
                    ("/es/clubes/sporting-cp/", "Hub de Sporting CP"),
                    ("/es/clubes/benfica/", "Hub de Benfica"),
                    ("/es/clubes/lazio/", "Hub de SS Lazio"),
                ],
                "Alias de Clubes y Nombres Oficiales",
            ),
            (
                "international-caps-vs-club",
                "TRAMPA VAR #14 · SELECCIONES VS. CLUBES",
                "Partidos internacionales con la selección frente a presencias de club en Pasaporte FC",
                "#f43f5e",
                (
                    "Muchos jugadores creen erróneamente que para validar un país en Pasaporte FC el "
                    "futbolista debe haber disputado un Mundial o acumulado decenas de partidos con su "
                    "selección absoluta. En realidad, Pasaporte FC cruza dos variables claras verificadas "
                    "en Transfermarkt: haber disputado al menos un partido oficial sénior con el club "
                    "seleccionado desde 1990 y poseer esa nacionalidad FIFA principal en su ficha. No es "
                    "necesario haber jugado una Copa del Mundo para ser válido en Pasaporte FC ni en los "
                    "tableros de nacionalidad de Esto y Aquello. Al revés, brillar con la selección "
                    "absoluta no sirve para validar un club en el que el futbolista solo estuvo cedido "
                    "sin debutar o en categorías inferiores. Entender que las casillas de club dependen "
                    "de apariciones sénior de club y la bandera depende de la ficha FIFA amplía tu "
                    "repertorio de unicornios en los 40 clubes del directorio."
                ),
                (
                    "Para superar el nivel El Unicornio en Pasaporte FC, busca especialistas extranjeros "
                    "que jugaron una o dos temporadas en clubes como West Ham United, Valencia CF, PSV "
                    "Eindhoven o Fiorentina aunque apenas sumaran internacionalidades con su país."
                ),
                [
                    (f"{game_prefix}passport_fc.html", "Jugar Pasaporte FC"),
                    ("/es/clubes/valencia/", "Hub de Valencia CF"),
                    ("/es/clubes/psv-eindhoven/", "Hub de PSV Eindhoven"),
                    ("/es/clubes/fiorentina/", "Hub de Fiorentina"),
                ],
                "Internacionalidades vs. Clubes",
            ),
            (
                "market-value-vs-transfer-fee",
                "TRAMPA VAR #15 · VALORACIÓN EN MÁS O MENOS",
                "Valor de mercado actual en Más o Menos frente al precio histórico pagado en fichajes",
                "#8b5cf6",
                (
                    "Un error clásico al saltar de Top Fichajes a Más o Menos consiste en comparar el "
                    "precio que pagó un club hace cinco temporadas en lugar del valor de mercado vigente "
                    "en Transfermarkt. El valor de mercado refleja la edad, duración de contrato, "
                    "rendimiento reciente y proyección deportiva actual, por lo que evoluciona cada "
                    "temporada al alza o a la baja. Así, un futbolista fichado por €100M a los 26 años "
                    "puede valer hoy menos de €25M tras superar la treintena, mientras que un canterano "
                    "o un fichaje gratuito de €0 puede superar ampliamente los €100M de valoración actual. "
                    "Playmaker documenta en cada pie de página y en llms.txt la fecha exacta de corte "
                    "de Más o Menos (actualizada a junio de 2026) para que sepas qué ciclo de mercado "
                    "rige cada duelo. Pensar en edad y momento actual —y no en el titular del fichaje "
                    "original— dispara tus rachas en Más o Menos."
                ),
                (
                    "Cuando veas un duelo parejo en Más o Menos, evalúa primero la edad y la liga actual "
                    "de ambos jugadores: los talentos sub-23 consolidados en Premier League, La Liga o "
                    "Champions suelen superar en tasación a veteranos ilustres con historiales más caros."
                ),
                [
                    (f"{game_prefix}more_or_less.html", "Jugar Más o Menos"),
                    ("/es/guias/estrategia-mas-o-menos/", "Guía de Más o Menos"),
                    ("/es/guias/verificacion-datos-fichajes/", "Verificación de Fichajes"),
                ],
                "Valor de Mercado vs. Precio de Traspaso",
            ),
            (
                "inverse-trivia-anyone-but",
                "TRAMPA VAR #16 · TRIVIA INVERSA",
                "Cómo evitar penalizaciones en Cualquiera Menos usando jugadores comodín multicriterio",
                "#ec4899",
                (
                    "Cualquiera Menos invierte la lógica habitual de la trivia futbolística: te presenta "
                    "tres tablas simultáneas de criterios y un astro excluido que jamás puedes nombrar. "
                    "El fallo más frecuente es teclear por reflejo al protagonista obvio del titular o "
                    "gastar intentos en futbolistas que solo cumplen una columna cuando existen perfiles "
                    "comodín capaces de resolver dos o tres criterios a la vez. Cada respuesta válida "
                    "está respaldada por los mismos cortes estrictos de Transfermarkt que el resto del "
                    "arcade: partidos sénior oficiales, nacionalidad FIFA principal y traspasos permanentes "
                    "verificados. Además, Cualquiera Menos integra el botón Revisar VAR para auditar "
                    "cualquier candidato fronterizo sin perder tu progresión si el criterio se cumple. "
                    "Entrenar tu memoria con jugadores que pasaron por dos grandes ligas y una selección "
                    "mundialista convierte un tablero exigente de tres tablas en una victoria limpia."
                ),
                (
                    "Empieza siempre leyendo las tres tablas antes de introducir el primer nombre: un "
                    "jugador que encaje en la intersección de dos clubes o club más nacionalidad reduce "
                    "el riesgo de error y conserva intactas tus vidas para la última fila."
                ),
                [
                    (f"{game_prefix}anyone_but.html", "Jugar Cualquiera Menos"),
                    ("/es/guias/estrategia-cualquiera-menos/", "Guía de Cualquiera Menos"),
                    ("/es/clubes/bayer-leverkusen/", "Hub de Bayer Leverkusen"),
                ],
                "Trivia Inversa en Cualquiera Menos",
            ),
        ]
        faqs = [
            (
                "¿Qué modos de Playmaker permiten enviar una apelación al VAR en vivo?",
                f"El botón Revisar VAR está activo en {len(var_modes)} modos de Playmaker ({var_list_str}). Los modos de respuesta fija usan el botón Reportar Problema o /es/report-bug.",
            ),
            (
                "¿Por qué no cuenta la cesión de Kylian Mbappé de 2017 en Top Fichajes?",
                "Transfermarkt clasifica el primer año de Mbappé en el PSG como cesión y registra su compra permanente de €180.0M en 2018; Top Fichajes y Conexión de Clubes excluyen préstamos.",
            ),
            (
                "¿Por qué Declan Rice aparece por encima de Moisés Caicedo en euros (€)?",
                "Playmaker usa el libro histórico de Transfermarkt en euros (€) sin variables no ejecutadas: Declan Rice figura en €116.6M y Moisés Caicedo en €116.0M.",
            ),
            (
                "¿Cuenta un canterano que nunca debutó con el primer equipo en Pasaporte FC?",
                "No: Pasaporte FC, Esto y Aquello y Cadena de Jugadores exigen al menos un partido oficial sénior con el primer equipo del club desde 1990.",
            ),
            (
                "¿Qué pasa si un jugador tiene doble nacionalidad en Esto y Aquello o Pasaporte FC?",
                "Se valida únicamente su nacionalidad deportiva FIFA principal en Transfermarkt, no pasaportes comunitarios secundarios ni ascendencia familiar.",
            ),
            (
                "¿Se mezclan los goles de UEFA Europa League con la Champions League en Máximos Goleadores?",
                "No: ambas competiciones se auditan por separado en Transfermarkt. La UEFA Europa League cuenta con su propio hub verificado de 140 filas en 14 temporadas (2012/13–2025/26).",
            ),
            (
                "¿Por qué Pelé y Maradona no figuran como ganadores originales del Balón de Oro?",
                "Entre 1956 y 1994 France Football limitó el premio a jugadores europeos en clubes europeos; George Weah (1995) fue el primer ganador no europeo y 2020 quedó cancelado sin ganador.",
            ),
            (
                "¿Por qué un agente libre como Messi al PSG (€0) no entra en Top Fichajes?",
                "Top Fichajes y los récords de traspaso solo incluyen transferencias permanentes pagadas entre clubes. Los agentes libres sí cuentan en modos de apariciones como Esto y Aquello y Pasaporte FC.",
            ),
            (
                "¿Por qué los trueques como Arthur y Pjanić cuentan con sus cifras brutas en euros?",
                "Transfermarkt registra cada traspaso definitivo de un intercambio con su valoración contable oficial en euros (€) sin restar el saldo neto de la operación cruzada.",
            ),
            (
                "¿En qué se diferencia Más o Menos de Top Fichajes?",
                "Más o Menos compara el valor de mercado actualizado en Transfermarkt (que cambia según edad y rendimiento), mientras que Top Fichajes usa el importe histórico definitivo pagado por el traspaso.",
            ),
        ]
        modes_h2 = f"PRACTICA ESTAS REGLAS EN LOS {mode_count} MODOS DIARIOS"
        explore_h2 = "EXPLORA HUBS DE CLUBES, PREMIOS, SELECCIONES Y GUÍAS"
        companion_links = [
            ("/es/ligas/europa-league/", "Hub UEFA Europa League", "#f97316"),
            ("/es/premios/balon-de-oro/", "Ganadores del Balón de Oro", "#eab308"),
            (
                "/es/clubes/",
                f"Los {len(build_entity_hubs.CLUB_HUB_CONFIGS)} Hubs de Clubes",
                "#0ea5e9",
            ),
            (GUIDE_ROUTES["transfer_fact_check"]["es_path"], "Verificación de Fichajes", "#10b981"),
            (
                GUIDE_ROUTES["how_to_play"]["es_path"],
                f"Cómo Jugar los {mode_count} Modos",
                "#f59e0b",
            ),
            ("/es/ligas/", "Hubs de Ligas y Mundial", "#a855f7"),
        ]
    else:
        title = "16 Football Trivia Mistakes & VAR Traps | Playmaker"
        description = (
            "Playmaker's complete 16-chapter VAR guide grounded in Transfermarkt & Wikidata: "
            "loans vs. fees, EUR vs. GBP, academy caps, Europa League, Ballon d'Or, and more."
        )
        h1_html = (
            '16 FOOTBALL TRIVIA <span class="text-primary-container neon-text-glow">'
            "MISTAKES &amp; VAR TRAPS</span>"
        )
        subtitle = (
            "The complete manual to Playmaker's VAR engine—16 Transfermarkt- and Wikidata-verified "
            "chapters (updated to June 2026) designed to eliminate near-misses and protect your streak."
        )
        crumb_label = "Trivia Mistakes & VAR Traps"
        toc_h2 = "QUICK JUMP: ALL 16 VAR TRAP CHAPTERS"
        table_h2 = "VAR QUICK REFERENCE: 16 COMMON TRAPS VS. VERIFIED PLAYMAKER RULES"
        table_pill = "TRANSFERMARKT & WIKIDATA · JUNE 2026"
        th_cat = "VAR Trap Category"
        th_myth = "Common Player Mistake"
        th_rule = "Verified Playmaker Rule"
        th_example = "Verified Benchmark"
        practice_label = "TEST THIS RULE:"
        summary_rows = [
            (
                "1. Loan vs. Permanent Fees",
                "Guessing loan-fee moves or initial loans in Top Transfers and Club Connect.",
                "Only paid permanent transfers in Euros (€) count, recorded in the permanent purchase year.",
                "Kylian Mbappé: 2018 (€180.0M), not his 2017 loan.",
            ),
            (
                "2. Euro (€) vs. Pound (£) Conversions",
                "Ranking Premier League deals by British tabloid GBP totals including max add-ons.",
                "All fees are standardized in Euros (€) via Transfermarkt's base permanent ledger.",
                "Declan Rice (€116.6M) ranks above Moisés Caicedo (€116.0M).",
            ),
            (
                "3. Academy vs. Senior Appearances",
                "Counting U19, Primavera, or B-team spells without an official first-team debut.",
                "Passport FC, This & That, and Player Chain require official senior first-team appearances.",
                "Passport FC tracks official senior club apps since 1990.",
            ),
            (
                "4. Dual-Nationality Caps",
                "Assuming an EU second passport counts as a player's nationality in Passport FC.",
                "Every player maps strictly to their primary FIFA sporting nationality on Transfermarkt.",
                "Alexis Sánchez is Arsenal's single verified Chile unicorn.",
            ),
            (
                "5. Competition-Era Cutoffs",
                "Counting UCL qualifying-round goals or extra-time subs in Lin'em Up lineups.",
                "Top Scorers covers 2012/13–2025/26 group stage onward; Lin'em Up uses starting XIs only.",
                "14 verified league & UCL seasons (2012/13–2025/26).",
            ),
            (
                "6. Buy-Back Clauses & Swap Deals",
                "Using net cash outlay in swap deals or ignoring gross buy-back fees.",
                "Transfermarkt logs each permanent leg at its official gross Euro (€) accounting valuation.",
                "Arthur (€80.6M) and Miralem Pjanić (€60.0M) count separately.",
            ),
            (
                "7. Free & Bosman Transfers (€0)",
                "Guessing free-agent signings like Lionel Messi to PSG inside Top Transfers boards.",
                "Zero-fee Bosman moves are excluded from Top Transfers but valid in appearance modes.",
                "Messi to PSG (€0) counts in This & That, not Top Transfers.",
            ),
            (
                "8. Champions League vs. Europa League",
                "Mixing UEFA Europa League scorers into Champions League boards or counting qualifiers.",
                "Europa League is tracked separately with 140 verified rows across 14 seasons (2012/13–2025/26).",
                "140 verified Europa League scorer rows kept separate from UCL.",
            ),
            (
                "9. Ballon d'Or Eligibility Eras",
                "Assuming Pelé or Maradona won original trophies or guessing a 2020 winner.",
                "European-only until 1994; 2020 was cancelled; Playmaker tracks 34 resolved legends (1956–2025).",
                "George Weah (1995) was the first official non-European winner.",
            ),
            (
                "10. South America–Europe Bridges",
                "Overlooking direct transfers from Palmeiras, River Plate, or Flamengo in global boards.",
                "Verified CONMEBOL exports appear in the Transfermarkt ledger when permanent moves complete.",
                "Palmeiras, River Plate & Flamengo clear Playmaker's VAR gate.",
            ),
            (
                "11. January Transfers & Split Goals",
                "Combining autumn and spring goals from two different leagues in Top Scorers.",
                "Top Scorers counts only goals scored within that single domestic league campaign.",
                "Cross-league January moves keep each league's tally separate.",
            ),
            (
                "12. Shared Minutes vs. Same Squad",
                "Assuming injured or unused squadmates rank high in Played With clues.",
                "Played With ranks teammates strictly by shared official competitive appearances.",
                "Club + national team regulars top Played With rankings.",
            ),
            (
                "13. Club Name Aliases & City Rivals",
                "Treating AS Monaco vs. Monaco or Inter vs. Internazionale as different clubs.",
                "Playmaker unifies official aliases while keeping city rivals strictly distinct.",
                "AS Monaco, Sporting CP & Bayer Leverkusen aliases resolve cleanly.",
            ),
            (
                "14. International Caps vs. Club Apps",
                "Thinking Passport FC requires World Cup appearances for a player's nation.",
                "Passport FC combines senior club appearances since 1990 with primary FIFA nationality.",
                "Uncapped players still qualify for their primary FIFA nation.",
            ),
            (
                "15. Market Value vs. Transfer Fee",
                "Using a player's old transfer fee instead of current valuation in More or Less.",
                "More or Less compares live Transfermarkt market value, not historical fees paid.",
                "Free transfers and academy stars can top current market values.",
            ),
            (
                "16. Inverse Trivia in Anyone But",
                "Reflexively naming the excluded superstar or ignoring multi-table combo players.",
                "Naming the banned player costs a life; combo players clear multiple criteria safely.",
                "Cross-league internationals unlock 2–3 criteria tables at once.",
            ),
        ]
        var_blocks = [
            (
                "loan-vs-permanent",
                "VAR TRAP #1 · TRANSFER LEDGERS",
                "Loan moves vs. permanent transfer fees in Top Transfers & Transfer Destination",
                "#10b981",
                (
                    "The single most common appeal sent to Playmaker's VAR engine happens when a "
                    "player enters a high-profile loan spell inside Top Transfers, Club Connect, or "
                    "Transfer Destination. Under Transfermarkt's verified transfer ledger (updated "
                    "to June 2026), temporary loans and paid loan fees are excluded from permanent "
                    "transfer boards. Kylian Mbappé is the textbook example: his initial 2017 move "
                    "from AS Monaco to Paris Saint-Germain was structured as a loan, so his verified "
                    "€180.0M transfer is recorded strictly in 2018 when the permanent buyout took "
                    "effect. The same rule applies to Romelu Lukaku, Álvaro Morata, and João Félix, "
                    "whose temporary loans never appear as Top Transfers entries or Transfer "
                    "Destination steps. However, if a player logged official senior appearances "
                    "during a loan spell, that club still counts in appearance-based modes like "
                    "This & That, Played With, and Passport FC. Separating permanent paid transfers "
                    "from senior appearances immediately protects your daily lives."
                ),
                (
                    "Before locking in a transfer-mode guess, ask whether the buying club acquired full "
                    "permanent registration in that window or used an initial loan with an obligation to "
                    "buy a year later. Checking the exact permanent purchase year is especially valuable "
                    "on Paris Saint-Germain, AS Monaco, and Atletico Madrid transfer boards."
                ),
                [
                    (f"{game_prefix}top_transfers.html", "Play Top Transfers"),
                    (f"{game_prefix}transfer_destination.html", "Play Transfer Destination"),
                    ("/clubs/paris-saint-germain/", "PSG Club Hub"),
                    ("/clubs/as-monaco/", "AS Monaco Hub"),
                ],
                "Loan vs. Permanent Fees",
            ),
            (
                "euro-vs-pound",
                "VAR TRAP #2 · CURRENCY NORMALIZATION",
                "Euro (€) vs. British Pound (£) fee conversions in Premier League trivia",
                "#0ea5e9",
                (
                    "British media headlines routinely quote Premier League transfers in Pounds "
                    "Sterling (£) and bundle hypothetical performance add-ons into the headline "
                    "figure, creating constant traps on English club and England nationality boards. "
                    "Playmaker eliminates currency distortion by normalizing every permanent fee "
                    "into Euros (€) directly from Transfermarkt's historical ledger (updated to "
                    "June 2026). That is why Enzo Fernández sits at €121.0M, Declan Rice (€116.6M) "
                    "ranks narrowly ahead of Moisés Caicedo (€116.0M), Jude Bellingham stands at "
                    "€127.0M for Real Madrid, and Florian Wirtz heads Germany's transfer ledger at "
                    "€125.0M for Liverpool. When separating closely packed €55M–€85M signings at "
                    "Chelsea, Manchester United, or Arsenal, always think in base Euros at the "
                    "historical exchange rate rather than maximum GBP add-on totals. If a freshly "
                    "confirmed permanent move looks off, you can submit a live Check VAR appeal in "
                    "any VAR-enabled Playmaker mode."
                ),
                (
                    "Historical EUR/GBP exchange swings explain why two signings reported as £100M in "
                    "different summers can sit millions apart on a Euro-denominated board. Reviewing our "
                    "Arsenal, Chelsea, Liverpool, and Newcastle United hubs helps lock in exact Euro tiers "
                    "before you tackle a daily Premier League puzzle."
                ),
                [
                    (f"{game_prefix}top_transfers.html", "Play Top Transfers"),
                    ("/leagues/premier-league/", "Premier League Hub"),
                    ("/clubs/arsenal/", "Arsenal Club Hub"),
                    ("/clubs/chelsea/", "Chelsea Club Hub"),
                ],
                "Euro (€) vs. Pound (£) Conversions",
            ),
            (
                "academy-vs-senior",
                "VAR TRAP #3 · SENIOR DEBUT THRESHOLD",
                "Academy, U19, and reserve spells vs. official senior first-team appearances",
                "#f59e0b",
                (
                    "Every football fan knows famous academy graduates from La Masia, La Fábrica, "
                    "Cobham, or Italian Primavera squads, yet guessing a youth-only spell is one "
                    "of the fastest ways to lose a life in Passport FC, This & That, or Player "
                    "Chain. Playmaker enforces one unambiguous Transfermarkt standard: a player "
                    "only qualifies for a club if they made at least one official senior first-team "
                    "appearance in competitive football. Youth-team minutes, U21 fixtures, B-team "
                    "matches, and preseason friendlies never unlock a club stamp or career-chain "
                    "link. Likewise, prospects signed by a club and immediately loaned out without "
                    "ever making a competitive senior debut for the parent club do not count for "
                    "that parent club in appearance-based puzzles. Checking whether a player "
                    "actually stepped onto the pitch in an official senior match for Chelsea, "
                    "Real Madrid, Manchester City, or Juventus saves crucial lives on hard boards."
                ),
                (
                    "A reliable mental check is to picture a specific competitive league, domestic cup, "
                    "or European fixture where the player took the pitch for the senior first team. If "
                    "you only recall UEFA Youth League games or summer friendlies, pick a confirmed "
                    "senior squad member instead."
                ),
                [
                    (f"{game_prefix}passport_fc.html", "Play Passport FC"),
                    (f"{game_prefix}this_and_that.html", "Play This & That"),
                    ("/clubs/real-madrid/", "Real Madrid Hub"),
                    ("/clubs/barcelona/", "Barcelona Hub"),
                ],
                "Academy vs. Senior Appearances",
            ),
            (
                "dual-nationality",
                "VAR TRAP #4 · INTERNATIONAL ELIGIBILITY",
                "Dual-nationality passports vs. primary FIFA sporting nationality",
                "#a855f7",
                (
                    "Across Europe's top five leagues, dozens of South American and African stars "
                    "hold Spanish, Italian, or French passports for EU squad-registration rules, "
                    "which frequently trips up players in Passport FC, This & That, and World Cup "
                    "Top Transfers. Playmaker maps every one of the 108,000+ indexed footballers "
                    "in Transfermarkt to a single primary FIFA sporting nationality. For instance, "
                    "Argentine, Brazilian, and Uruguayan internationals holding Spanish EU "
                    "passports count strictly for Argentina, Brazil, or Uruguay, and Alexis "
                    "Sánchez stands as Arsenal's verified Chile unicorn inside Playmaker's 1,440 "
                    "Passport FC rows since 1990. When a player represented one nation at youth "
                    "level before filing a one-time FIFA switch to another senior national team, "
                    "their official senior FIFA allegiance in Transfermarkt governs all boards. "
                    "Thinking strictly about senior international caps—rather than dual passports "
                    "or family heritage—eliminates guesswork on Hard and Unicorn tiers."
                ),
                (
                    "Pay extra attention to nations with large European-born diasporas such as Morocco, "
                    "France, Spain, Italy, and the United States. Whenever a player completed a FIFA "
                    "one-time switch prior to a World Cup or AFCON, their current senior national team "
                    "flag is the sole valid country."
                ),
                [
                    (f"{game_prefix}passport_fc.html", "Play Passport FC"),
                    ("/nations/", "All 16 Nation Hubs"),
                    ("/nations/spain/", "Spain Nation Hub"),
                    ("/nations/morocco/", "Morocco Nation Hub"),
                ],
                "Dual-Nationality Caps",
            ),
            (
                "era-cutoffs",
                "VAR TRAP #5 · COMPETITION WINDOWS",
                "Season cutoffs, Champions League qualifiers, and Lin'em Up starting XIs",
                "#fb7185",
                (
                    "A final cluster of near-misses comes from mixing competition eras, preliminary "
                    "qualifiers, or impact substitutes who entered after kickoff. Every Playmaker "
                    "mode publishes explicit dataset boundaries so daily runs stay fair and "
                    "verifiable. Top Scorers covers 14 complete verified campaigns from 2012/13 "
                    "through 2025/26 across Europe's top five leagues and the UEFA Champions "
                    "League, counting Champions League goals strictly from the group stage or "
                    "league phase through the final while excluding preliminary qualifying rounds. "
                    "Passport FC applies a clean 1990 senior-appearance cutoff so club pools stay "
                    "verifiable across modern football history. Finally, "
                    f"{linem_name} reconstructs only the 22 official starters named on UEFA, FIFA, "
                    "and domestic league match sheets—never extra-time substitutes, unused bench "
                    "players, or late match-winners who entered after kickoff. Keeping these exact "
                    "competition cutoffs and match-sheet rules in mind turns frustrating near-misses "
                    "into clean sweeps across both daily and league-pack boards."
                ),
                (
                    "When solving classic finals in Lin'em Up, resist naming famous super-subs who scored "
                    "off the bench in the second half. Lock in the starting goalkeeper and back four from "
                    "kickoff first, then work forward into midfield and attack."
                ),
                [
                    (f"{game_prefix}linem_up.html", f"Play {linem_name}"),
                    (f"{game_prefix}top_scorers.html", "Play Top Scorers"),
                    ("/leagues/champions-league/", "Champions League Hub"),
                ],
                "Competition-Era Cutoffs",
            ),
            (
                "buyback-and-swaps",
                "VAR TRAP #6 · DEAL STRUCTURES",
                "Buy-back clauses, accounting swap valuations, and installment structures",
                "#10b981",
                (
                    "Player-exchange deals and buy-back clauses routinely catch veteran trivia players "
                    "off guard in Top Transfers and Club Connect because supporters remember the net "
                    "cash difference rather than the gross fee logged on club balance sheets. Inside "
                    "Transfermarkt's verified ledger (updated to June 2026), each permanent leg of a "
                    "swap transaction is recorded as a standalone Euro (€) transfer at its official "
                    "accounting valuation. The textbook 2020 example between FC Barcelona and Juventus "
                    "logs Arthur Melo at €80.6M and Miralem Pjanić at €60.0M independently—never "
                    "netted down to a €20M cash balance. Likewise, when clubs such as Real Madrid, "
                    "Chelsea, or Juventus trigger a buy-back clause, the return move counts as a full "
                    "permanent signing at the exact buy-back figure. Knowing that Transfermarkt logs "
                    "gross permanent fees explains why swap midfielders and returning academy stars "
                    "appear surprisingly high on top-ten club transfer boards."
                ),
                (
                    "Whenever a Barcelona, Juventus, or Atletico Madrid Top Transfers board has an "
                    "unexpectedly high €50M–€80M slot left unfilled, scan your memory for headline "
                    "accounting swaps or big-money returns over the past decade."
                ),
                [
                    (f"{game_prefix}top_transfers.html", "Play Top Transfers"),
                    (f"{game_prefix}club_connect.html", "Play Club Connect"),
                    ("/clubs/juventus/", "Juventus Club Hub"),
                    ("/clubs/barcelona/", "Barcelona Club Hub"),
                ],
                "Buy-Back Clauses & Swap Deals",
            ),
            (
                "free-bosman-transfers",
                "VAR TRAP #7 · FREE AGENTS",
                "Free transfers, Bosman moves (€0), and signing-on bonuses vs. transfer fees",
                "#06b6d4",
                (
                    "Since the landmark 1995 Bosman ruling, several of modern football's biggest "
                    "superstar switches have occurred on free transfers with private signing bonuses "
                    "rather than club-to-club fees. Lionel Messi joining Paris Saint-Germain, Robert "
                    "Lewandowski moving to Bayern Munich, Kylian Mbappé arriving at Real Madrid, and "
                    "David Alaba signing in Madrid all sit at €0 in Transfermarkt's transfer ledger. "
                    "Because no transfer fee changed hands between clubs, free agents never qualify "
                    "for Top Transfers rankings or club record-signing tables regardless of wage bills "
                    "or reported signing-on bonuses. The moment they make a competitive senior "
                    "appearance, however, those exact same players become fully eligible in This & "
                    "That, Passport FC, Player Chain, Teammates, and Played With. Keeping €0 Bosman "
                    "arrivals out of paid transfer boards while deploying them freely in appearance "
                    "grids and career-chain puzzles prevents costly late-game strikes and preserves "
                    "your daily winning streak."
                ),
                (
                    "Before guessing a marquee superstar on a Real Madrid, PSG, or Bayern Munich Top "
                    "Transfers board, confirm they did not arrive at the end of an expired contract. "
                    "Save those iconic Bosman moves for This & That and Passport FC."
                ),
                [
                    (f"{game_prefix}this_and_that.html", "Play This & That"),
                    (f"{game_prefix}player_chain.html", "Play Player Chain"),
                    ("/clubs/bayern-munich/", "Bayern Munich Hub"),
                    ("/clubs/real-madrid/", "Real Madrid Hub"),
                ],
                "Free & Bosman Transfers (€0)",
            ),
            (
                "ucl-vs-europa-league",
                "VAR TRAP #8 · UEFA COMPETITIONS",
                "UEFA Champions League vs. UEFA Europa League scoring & competition boundaries",
                "#f97316",
                (
                    "Football fans frequently blend UEFA Europa League scoring runs into UEFA Champions "
                    "League memory—especially when a powerhouse drops down from a Champions League "
                    "group or dominates Thursday nights in spring. Playmaker keeps both UEFA "
                    "competitions cleanly separated across its verified Transfermarkt datasets. The "
                    "Champions League hub tracks 14 complete campaigns (2012/13–2025/26) from the "
                    "group stage onward, while the dedicated UEFA Europa League hub is powered by "
                    "140 verified scorer rows across those same 14 seasons from group stage through "
                    "the final. Prolific Thursday-night strikers for Sevilla FC, AS Roma, Benfica, "
                    "Villarreal CF, or Manchester United do not carry Europa League goals onto "
                    "Champions League leaderboards or vice versa, and preliminary qualifying goals "
                    "are excluded from both tables. Checking which UEFA competition a club contested "
                    "each spring keeps your Top Scorers guesses razor-sharp and unlocks our dedicated "
                    "Europa League archive."
                ),
                (
                    "Europa League specialists like Sevilla FC, Villarreal CF, AS Roma, and Benfica "
                    "supply dozens of recurring golden-boot contenders across our 140 verified rows. "
                    "Studying the UEFA Europa League hub gives you an immediate edge on European trivia."
                ),
                [
                    ("/leagues/europa-league/", "UEFA Europa League Hub"),
                    ("/clubs/sevilla/", "Sevilla FC Hub"),
                    ("/clubs/roma/", "AS Roma Hub"),
                    (f"{game_prefix}top_scorers.html", "Play Top Scorers"),
                ],
                "Champions League vs. Europa League",
            ),
            (
                "ballon-dor-eligibility",
                "VAR TRAP #9 · HONOURS REGISTRY",
                "Ballon d'Or eligibility eras (1956–2025), the 1995 expansion, and the 2020 gap",
                "#eab308",
                (
                    "Few topics create more trivia arguments than the Ballon d'Or because France "
                    "Football revised its eligibility rules three distinct times after launching the "
                    "award in 1956. From 1956 through 1994, only European nationals playing for "
                    "European clubs were eligible—meaning Pelé and Diego Maradona never won official "
                    "contemporary Ballons d'Or despite later magazine retrospectives. In 1995, voting "
                    "opened to all players at European clubs and George Weah became the first "
                    "non-European winner; in 2007 eligibility became worldwide, and from 2010 to 2015 "
                    "the award briefly merged into the FIFA Ballon d'Or. Crucially, the 2020 edition "
                    "was officially cancelled with no winner due to the pandemic. Playmaker's Ballon "
                    "d'Or hub documents 34 resolved legends from 1956 to 2025 via Wikidata and "
                    "Transfermarkt, letting you verify official winners, nationalities, and club "
                    "timelines without confusing honorary re-evaluations for official trophies."
                ),
                (
                    "When a puzzle or trivia question references official Ballon d'Or winners by nation "
                    "or club, exclude retrospective re-evaluations and never assign a 2020 trophy. Our "
                    "Ballon d'Or hub lists every resolved official winner from 1956 through 2025."
                ),
                [
                    ("/awards/ballon-dor/", "Ballon d'Or Winners Hub"),
                    ("/nations/argentina/", "Argentina Nation Hub"),
                    ("/nations/brazil/", "Brazil Nation Hub"),
                    (f"{game_prefix}played_with.html", "Play Played With"),
                ],
                "Ballon d'Or Eligibility Eras",
            ),
            (
                "latam-to-europe-bridges",
                "VAR TRAP #10 · CONMEBOL–EUROPE BRIDGES",
                "Direct South American transfers from Palmeiras, River Plate, and Flamengo",
                "#22c55e",
                (
                    "In transfer-ledger and career-bridge modes, many players fixate on intra-European "
                    "moves and forget direct record exports from South America's biggest academies. "
                    "Playmaker's verified club directory now includes three CONMEBOL giants that clear "
                    "our strict verified-data quality gate—SE Palmeiras, River Plate, and CR Flamengo—"
                    "each backed by 10 verified permanent transfers, verified club legends, and more "
                    "than 60 cross-mode records across Playmaker's daily datasets. Landmark transfers "
                    "such as Vinícius Júnior from Flamengo, Julián Álvarez and Enzo Fernández from "
                    "River Plate, and Endrick or Estêvão from Palmeiras enter Transfermarkt's ledger "
                    "in the window when the permanent transfer formally executes after the player "
                    "turns eighteen, not when an early pre-agreement is announced for a 16-year-old. "
                    "Recognizing these direct South America-to-Europe career bridges unlocks high-value "
                    "links in Club Connect, Player Chain, and Top Transfers while avoiding premature "
                    "pre-agreement dates."
                ),
                (
                    "Watch the calendar carefully on teenage South American prodigies: FIFA international "
                    "transfer rules mean a deal agreed at age 16 or 17 is logged in the transfer window "
                    "when the player turns 18 and officially registers in Europe."
                ),
                [
                    ("/clubs/palmeiras/", "Palmeiras Club Hub"),
                    ("/clubs/river-plate/", "River Plate Hub"),
                    ("/clubs/flamengo/", "Flamengo Club Hub"),
                    (f"{game_prefix}club_connect.html", "Play Club Connect"),
                ],
                "South America–Europe Bridges",
            ),
            (
                "winter-window-transfers",
                "VAR TRAP #11 · JANUARY TRANSFERS",
                "Mid-season January moves and split-league tallies in Top Scorers",
                "#38bdf8",
                (
                    "January transfer moves create a two-sided trivia trap: they shift calendar-year "
                    "transfer dates and split a striker's seasonal goal tally across competitions. "
                    "Inside Playmaker, every Top Scorers board measures strictly the goals scored "
                    "within one single domestic league or UEFA competition during a single campaign "
                    "from 2012/13 through 2025/26. If a forward nets 14 goals in the Bundesliga "
                    "before Christmas and moves to the Premier League in January to score 8 more in "
                    "spring, those totals never merge into a 22-goal line on either leaderboard—each "
                    "league counts only goals scored in its own fixtures. By contrast, a January "
                    "switch between two clubs inside the same domestic division does combine both "
                    "halves into one league season total. Checking whether a winter move crossed a "
                    "national border prevents overestimating a striker's single-league goal count "
                    "and protects your six daily lives."
                ),
                (
                    "Before naming a mid-season signing on a Premier League, Serie A, or Bundesliga Top "
                    "Scorers board, double-check whether they played the full 38 or 34 matches in that "
                    "division or arrived halfway through the campaign."
                ),
                [
                    (f"{game_prefix}top_scorers.html", "Play Top Scorers"),
                    (f"{game_prefix}transfer_destination.html", "Play Transfer Destination"),
                    ("/leagues/bundesliga/", "Bundesliga Hub"),
                    ("/leagues/serie-a/", "Serie A Hub"),
                ],
                "January Transfers & Split Goals",
            ),
            (
                "shared-appearances-vs-squad",
                "VAR TRAP #12 · ON-PITCH TEAMMATES",
                "Shared competitive appearances in Played With vs. merely sharing a dressing room",
                "#c084fc",
                (
                    "One of the most subtle traps in Played With and Teammates happens when two "
                    "players sat on the same club roster for multiple seasons yet rarely shared the "
                    "pitch due to long-term injuries, loan spells, or backup-goalkeeper duties. "
                    "Played With reveals five ranked teammate cards ordered from the mystery player's "
                    "20th down to their 1st most frequent career teammate by shared competitive "
                    "appearances—not simply years under contract at the same club. As a result, an "
                    "injured squadmate or unused reserve goalkeeper seldom cracks the top twenty, "
                    "whereas a player who shared both a club dynasty and a senior national team "
                    "(such as Real Madrid plus Spain or Bayern Munich plus Germany) climbs rapidly "
                    "into the top five clues. Reading the five cards by on-pitch appearance volume "
                    "lets you pinpoint the mystery player's club core and exact era much faster."
                ),
                (
                    "When early Played With cards blend teammates from one dominant club with regulars "
                    "from a single national team, prioritize durable multi-year starters who logged "
                    "over 100 shared matches across domestic and international football."
                ),
                [
                    (f"{game_prefix}played_with.html", "Play Played With"),
                    (f"{game_prefix}teammates.html", "Play Teammates"),
                    ("/guides/played-with-strategy/", "Played With Strategy"),
                ],
                "Shared Minutes vs. Same Squad",
            ),
            (
                "club-name-aliases",
                "VAR TRAP #13 · CLUB IDENTITIES",
                "Official club aliases, historic names, and city-rival mix-ups",
                "#14b8a6",
                (
                    "English and Spanish football fans routinely refer to the same institution by "
                    "different names: Inter Milan versus FC Internazionale, Bayern Munich versus "
                    "FC Bayern, AS Monaco versus Monaco, Sporting Lisbon versus Sporting CP, or "
                    "Bayer Leverkusen versus Bayer 04. Playmaker normalizes these official and "
                    "localized club aliases into a single canonical club identifier across every "
                    "Transfermarkt table so spelling variants or language differences never penalize "
                    "a valid answer. The real danger lies in confusing cross-city rivals with "
                    "separate histories—such as AC Milan versus Inter, Benfica versus Sporting CP, "
                    "AS Roma versus SS Lazio, or Everton versus Liverpool—or forgetting when a player "
                    "crossed a derby divide. Reviewing the crest, league affiliation, and verified "
                    "transfer history across our 40 club hubs keeps city rivals distinct while "
                    "helping you spot rare derby-bridge players for This & That and Player Chain."
                ),
                (
                    "In fierce city rivalries like Roma–Lazio, Benfica–Sporting CP, Milan–Inter, and "
                    "Liverpool–Everton, only a select list of players represented both sides. Memorizing "
                    "two or three derby bridges gives you effortless answers on tough grids."
                ),
                [
                    ("/clubs/", "All 40 Club Hubs"),
                    ("/clubs/sporting-cp/", "Sporting CP Hub"),
                    ("/clubs/benfica/", "Benfica Club Hub"),
                    ("/clubs/lazio/", "SS Lazio Hub"),
                ],
                "Club Name Aliases & City Rivals",
            ),
            (
                "international-caps-vs-club",
                "VAR TRAP #14 · CAPS VS. CLUB APPS",
                "Senior international caps vs. senior club appearances in Passport FC",
                "#f43f5e",
                (
                    "A surprisingly common misconception in Passport FC is assuming that a player "
                    "must have earned senior international caps or appeared at a FIFA World Cup to "
                    "count for their country. In fact, Passport FC combines two crisp Transfermarkt "
                    "requirements: at least one official senior first-team appearance for the target "
                    "club since 1990 and that player's primary FIFA sporting nationality on record. "
                    "Uncapped professionals qualify just as validly as 100-cap World Cup captains in "
                    "both Passport FC and nationality cells of This & That. Conversely, winning 50 "
                    "international caps never qualifies a player for a club where they only spent "
                    "academy years or reserve fixtures without a competitive senior debut. "
                    "Understanding that club eligibility depends on senior club minutes while country "
                    "eligibility follows primary FIFA nationality dramatically expands your Hard and "
                    "Unicorn options across all 40 verified clubs."
                ),
                (
                    "To crack The Unicorn tier in Passport FC, look for squad specialists from smaller "
                    "footballing nations who spent a season or two at clubs like West Ham United, "
                    "Valencia CF, PSV Eindhoven, or Fiorentina even if they earned few international caps."
                ),
                [
                    (f"{game_prefix}passport_fc.html", "Play Passport FC"),
                    ("/clubs/valencia/", "Valencia CF Hub"),
                    ("/clubs/psv-eindhoven/", "PSV Eindhoven Hub"),
                    ("/clubs/fiorentina/", "Fiorentina Hub"),
                ],
                "International Caps vs. Club Apps",
            ),
            (
                "market-value-vs-transfer-fee",
                "VAR TRAP #15 · LIVE VALUATION VS. FEE",
                "Current Transfermarkt market value in More or Less vs. historical fees paid",
                "#8b5cf6",
                (
                    "Switching straight from Top Transfers into More or Less often triggers a mental "
                    "trap: comparing what a club paid years ago instead of the player's current "
                    "Transfermarkt market value. Historical transfer fees are frozen at the moment "
                    "a deal is signed, whereas market value fluctuates continuously based on age, "
                    "contract length, current form, league strength, and resale ceiling. Consequently, "
                    "a €100M signing from five seasons ago can sit below €25M once past age thirty, "
                    "while a homegrown teenager or €0 free transfer can command a valuation well "
                    "above €100M. Playmaker publishes the exact More or Less dataset cutoff (updated "
                    "to June 2026) in its methodology footer and llms.txt so every comparison stays "
                    "transparent and auditable. Judging each matchup by age curve, contract length, "
                    "and current form—rather than old transfer headlines—immediately extends your "
                    "daily More or Less streaks."
                ),
                (
                    "Whenever a More or Less matchup looks close, weigh age and current league first: "
                    "regular under-23 starters in the Premier League, La Liga, or Champions League "
                    "typically outrank older legends whose historic transfer fees were higher."
                ),
                [
                    (f"{game_prefix}more_or_less.html", "Play More or Less"),
                    ("/guides/more-or-less-strategy/", "More or Less Strategy"),
                    ("/guides/transfer-trivia-fact-check/", "Transfer Fact-Check"),
                ],
                "Market Value vs. Transfer Fee",
            ),
            (
                "inverse-trivia-anyone-but",
                "VAR TRAP #16 · INVERSE TRIVIA",
                "Avoiding strikes in Anyone But with multi-table combo players",
                "#ec4899",
                (
                    "Anyone But flips standard football trivia on its head by presenting three "
                    "concurrent criteria tables alongside one excluded superstar you are forbidden "
                    "to name. The most frequent mistake is reflexively typing the headline icon "
                    "associated with that club or trophy—or burning lives on narrow single-table "
                    "guesses when versatile combo players satisfy two or three criteria at once. "
                    "Every valid answer in Anyone But follows the exact same verified Transfermarkt "
                    "standards used across Playmaker: official senior appearances, primary FIFA "
                    "nationality, and verified permanent transfer ledgers. Crucially, Anyone But "
                    "supports live Check VAR appeals so borderline candidates can be verified "
                    "fairly without derailing a clean run. Building a mental shortlist of players "
                    "who bridged two top-five leagues and a major national team turns tricky "
                    "three-table puzzles into high-percentage daily wins without losing unnecessary "
                    "lives or risking an accidental strike."
                ),
                (
                    "Scan all three criteria tables before entering your very first name: picking a "
                    "versatile player who satisfies two tables simultaneously preserves your lives "
                    "and leaves the broadest pool for the final slot."
                ),
                [
                    (f"{game_prefix}anyone_but.html", "Play Anyone But"),
                    ("/guides/anyone-but-strategy/", "Anyone But Strategy"),
                    ("/clubs/bayer-leverkusen/", "Bayer Leverkusen Hub"),
                ],
                "Inverse Trivia in Anyone But",
            ),
        ]
        faqs = [
            (
                "Which Playmaker modes support live Check VAR appeals?",
                f"Live Check VAR is enabled across {len(var_modes)} Playmaker modes ({var_list_str}). Fixed-answer modes use the in-game Report Issue button or /report-bug.",
            ),
            (
                "Why doesn't Kylian Mbappé's 2017 PSG loan count in Top Transfers?",
                "Transfermarkt logs Mbappé's first season in Paris as a loan and records his €180.0M permanent transfer in 2018; Top Transfers and Club Connect exclude loans.",
            ),
            (
                "Why is Declan Rice ranked ahead of Moisés Caicedo in Euros (€)?",
                "Playmaker uses Transfermarkt's Euro (€) base permanent ledger without speculative add-ons: Declan Rice is €116.6M compared to Moisés Caicedo at €116.0M.",
            ),
            (
                "Do academy or B-team players without a senior debut count in Passport FC?",
                "No. Passport FC, This & That, and Player Chain require at least one official senior first-team appearance for the club since 1990.",
            ),
            (
                "How are dual-nationality players handled in Passport FC and This & That?",
                "Every footballer maps exclusively to their primary FIFA sporting nationality in Transfermarkt—EU registration passports and secondary heritage do not qualify.",
            ),
            (
                "Are UEFA Europa League goals combined with Champions League goals in Top Scorers?",
                "No. Playmaker keeps both UEFA competitions separate; the UEFA Europa League has its own dedicated hub backed by 140 verified scorer rows across 14 seasons (2012/13–2025/26).",
            ),
            (
                "Why aren't Pelé or Diego Maradona listed as original Ballon d'Or winners?",
                "From 1956 to 1994 France Football restricted eligibility to European nationals at European clubs; George Weah (1995) was the first non-European winner, and 2020 was cancelled with no winner.",
            ),
            (
                "Why don't free transfers like Lionel Messi to PSG (€0) appear in Top Transfers?",
                "Top Transfers and club record-signing tables include only paid permanent club-to-club transfers. Free agents remain fully eligible in appearance modes like This & That and Passport FC.",
            ),
            (
                "How are swap deals like Arthur and Miralem Pjanić valued in Transfermarkt?",
                "Each permanent leg of a swap deal is logged separately at its official gross Euro (€) accounting valuation rather than netted into a single cash balance.",
            ),
            (
                "What is the difference between More or Less and Top Transfers?",
                "More or Less compares current Transfermarkt market value (which shifts with age and form), whereas Top Transfers ranks historical permanent transfer fees paid.",
            ),
        ]
        modes_h2 = f"PUT THESE RULES TO THE TEST ACROSS ALL {mode_count} DAILY MODES"
        explore_h2 = "EXPLORE CLUB HUBS, AWARDS, NATION HUBS & COMPANION GUIDES"
        companion_links = [
            ("/leagues/europa-league/", "UEFA Europa League Hub", "#f97316"),
            ("/awards/ballon-dor/", "Ballon d'Or Winners Hub", "#eab308"),
            ("/clubs/", f"All {len(build_entity_hubs.CLUB_HUB_CONFIGS)} Club Hubs", "#0ea5e9"),
            (
                GUIDE_ROUTES["transfer_fact_check"]["en_path"],
                "Transfer Trivia Fact-Check",
                "#10b981",
            ),
            (
                GUIDE_ROUTES["how_to_play"]["en_path"],
                f"How to Play All {mode_count} Modes",
                "#f59e0b",
            ),
            ("/leagues/", "League & World Cup Hubs", "#a855f7"),
        ]

    jsonld_obj = {
        "@context": "https://schema.org",
        "@graph": [
            build_organization_node(games=games, lang=lang),
            build_website_node(lang=lang),
            build_dataset_node(
                lang=lang,
                date_modified=resolved_date_modified,
                canonical_url=canonical_url,
            ),
            build_article_node(
                canonical_url=canonical_url,
                headline=title.replace(" | Playmaker", ""),
                description=description,
                lang=lang,
                date_modified=resolved_date_modified,
                image=_resolve_hub_og_image_url(canonical_path, lang),
            ),
            build_breadcrumb_node(
                [
                    ("Inicio" if is_es else "Home", home_url),
                    ("Guías" if is_es else "Guides", f"{SITE_URL}{guides_anchor}"),
                    (crumb_label, canonical_url),
                ]
            ),
            build_faq_node(faqs),
        ],
    }

    rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{esc(cat)}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(myth)}</td>
                            <td class="py-3 px-4 text-on-background">{esc(rule)}</td>
                            <td class="py-3 pl-4 font-mono text-xs fa-accent-cyan">{esc(ex)}</td>
                        </tr>"""
        for cat, myth, rule, ex in summary_rows
    )
    summary_table_caption = (
        "Mitos de trivia de fútbol frente a reglas VAR verificadas en Transfermarkt"
        if is_es
        else "Football trivia myths vs. Transfermarkt-verified VAR adjudication rules"
    )
    summary_table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(summary_table_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{esc(th_cat)}</th>
                            <th scope="col" class="py-3 px-4">{esc(th_myth)}</th>
                            <th scope="col" class="py-3 px-4">{esc(th_rule)}</th>
                            <th scope="col" class="py-3 pl-4">{esc(th_example)}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{rows_html}
                    </tbody>
                </table>"""

    toc_pills_parts = []
    for bid, badge, heading, _col, _body, _applied, _links, *rest in var_blocks:
        toc_label = (rest[0] if rest else "") or _truncate_toc_label(heading)
        toc_pills_parts.append(
            f'                <a href="#{esc(bid)}" data-var-toc-pill="true" class="max-w-full break-words leading-snug px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 hover:border-accent/40 font-mono text-xs text-on-background hover:text-accent transition-colors">{esc(badge.split("·")[0].strip())} · {esc(toc_label)}</a>'
        )
    toc_pills_html = "\n".join(toc_pills_parts)

    blocks_parts = []
    for bid, badge, heading, col, body, applied, links, *_rest in var_blocks:
        hue = accent_hue_from_hex(col)
        links_html = " ".join(
            f'<a href="{href}" class="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 hover:border-accent/40 font-mono text-xs text-on-background hover:text-accent transition-colors">{esc(lbl)}<span class="material-symbols-outlined text-[14px]" aria-hidden="true">arrow_forward</span></a>'
            for href, lbl in links
        )
        blocks_parts.append(
            f"""            <article id="{esc(bid)}" data-var-trap-block="true" class="glass-card rounded-2xl p-6 sm:p-8 border border-white/10 space-y-4">
                <div class="font-mono text-xs uppercase tracking-widest font-bold fa-accent-{hue}">{esc(badge)}</div>
                <h2 class="font-headline text-2xl sm:text-3xl italic uppercase text-on-background">{esc(heading)}</h2>
                <p class="font-body text-base text-on-surface-variant leading-relaxed">{esc(body)}</p>
                <p class="font-body text-sm text-on-background/90 leading-relaxed pt-2 border-t border-white/10">{esc(applied)}</p>
                <div class="flex flex-wrap items-center gap-2 pt-1">
                    <span class="font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">{esc(practice_label)}</span>
                    {links_html}
                </div>
            </article>"""
        )
    blocks_html = "\n".join(blocks_parts)

    mode_pills_html = render_mode_pills_html(games, game_prefix, lang)

    faq_html = render_faq_details_html(faqs)

    entity_links_html = "".join(
        f'<a href="{e["es_path"] if is_es else e["en_path"]}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-accent/40 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase text-on-background">{esc(e["name_es"] if is_es else e["name_en"])}</span>'
        f'<span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        for e in (build_entity_hubs.CLUB_HUB_CONFIGS[:4] + build_entity_hubs.NATION_HUB_CONFIGS[:4])
    )
    companion_html = "".join(
        f'<a href="{href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase fa-accent-{accent_hue_from_hex(col)}">{esc(lbl)}</span>'
        f'<span class="material-symbols-outlined text-[18px] fa-accent-{accent_hue_from_hex(col)}" aria-hidden="true">arrow_forward</span></a>'
        for href, lbl, col in companion_links
    )

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <a href="{guides_anchor}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Guías" if is_es else "Guides"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <span class="text-accent font-semibold">{esc(crumb_label)}</span>
            </nav>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{esc(subtitle)}</p>
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-6 space-y-4 border border-white/10">
            <h2 class="font-title text-xs font-bold uppercase tracking-widest text-on-surface-variant">{esc(toc_h2)}</h2>
            <div class="flex flex-wrap gap-2">
{toc_pills_html}
            </div>
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="var-traps-reference-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(table_h2)}</h2>
                <span class="font-mono text-xs fa-accent-cyan uppercase tracking-wider">{esc(table_pill)}</span>
            </div>
{render_scrollable_table_wrapper(summary_table_html, "var-traps-reference-heading")}
{render_table_source_note("transfermarkt_var", lang)}
        </section>

        <section class="space-y-6">
{blocks_html}
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(modes_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{mode_pills_html}
            </div>
        </section>

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS"}</h2>
            <div class="space-y-4">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(explore_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {companion_html}
                {entity_links_html}
            </div>
        </section>"""

    return render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="article",
    )


def _render_structured_guide_page(
    spec, games, lang, date_modified=None, is_alternatives=False, item_list_games=None
):
    """Shared deterministic renderer for per-mode strategy guides, alternatives guide, and 2-player guide."""
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    mode_count = len(games)
    asset_prefix = "../../../" if is_es else "../../"
    route_key = spec["route_key"]
    en_path = GUIDE_ROUTES[route_key]["en_path"]
    es_path = GUIDE_ROUTES[route_key]["es_path"]
    canonical_path = es_path if is_es else en_path
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    home_href = "/es/" if is_es else "/"
    guides_anchor = (
        GUIDE_ROUTES["guides_index"]["es_path"]
        if is_es
        else GUIDE_ROUTES["guides_index"]["en_path"]
    )
    game_prefix = "/es/games/" if is_es else "/games/"

    accent = spec["accent"]
    accent_hue = accent_hue_from_hex(accent)
    cta_href = (
        spec["cta_href"]
        if (is_alternatives or "cta_href" in spec)
        else f"{game_prefix}{spec['game_id']}.html"
    )
    h1_html = (
        f'{esc(spec["h1_prefix"])} <span class="text-primary-container neon-text-glow">'
        f"{esc(spec['h1_accent'])}</span>"
    )

    graph_nodes = [
        build_organization_node(games=games, lang=lang),
        build_website_node(lang=lang),
        build_article_node(
            canonical_url=canonical_url,
            headline=spec["title"].replace(" | Playmaker", ""),
            description=spec["description"],
            lang=lang,
            date_modified=resolved_date_modified,
            image=_resolve_hub_og_image_url(canonical_path, lang),
        ),
        build_breadcrumb_node(
            [
                ("Inicio" if is_es else "Home", home_url),
                ("Guías" if is_es else "Guides", f"{SITE_URL}{guides_anchor}"),
                (spec["crumb_label"], canonical_url),
            ]
        ),
        build_faq_node(spec["faqs"]),
    ]
    if item_list_games:
        list_name = (
            "Modos de Trivia de Fútbol para 2 Jugadores (Pasa y Juega) en Playmaker"
            if is_es
            else "Playmaker 2-Player Pass & Play Football Trivia Modes"
        )
        graph_nodes.append(
            build_item_list_node(
                name=list_name,
                items=[
                    (
                        g["name_es"] if is_es else g["name"],
                        f"{SITE_URL}{game_prefix}{g['id']}.html",
                    )
                    for g in item_list_games
                ],
                node_id=None,
            )
        )

    jsonld_obj = {
        "@context": "https://schema.org",
        "@graph": graph_nodes,
    }

    th_cells = "\n".join(
        f'                            <th scope="col" class="py-3 {"pr-4" if i == 0 else ("pl-4" if i == len(spec["table_headers"]) - 1 else "px-4")}">{esc(h)}</th>'
        for i, h in enumerate(spec["table_headers"])
    )
    rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{esc(r[0])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(r[1])}</td>
                            <td class="py-3 px-4 font-mono font-bold whitespace-nowrap fa-accent-{accent_hue}">{esc(r[2])}</td>
                            <td class="py-3 pl-4 text-on-surface-variant">{esc(r[3])}</td>
                        </tr>"""
        for r in spec["table_rows"]
    )
    structured_table_caption = f"{spec['crumb_label']} — {spec['table_h2']}"
    table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(structured_table_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
{th_cells}
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{rows_html}
                    </tbody>
                </table>"""

    competitor_table_section_html = ""
    comp_spec = spec.get("competitor_table")
    if comp_spec:
        comp_th_cells = "\n".join(
            f'                            <th scope="col" class="py-3 {"pr-4" if i == 0 else ("pl-4" if i == len(comp_spec["headers"]) - 1 else "px-4")}">{esc(h)}</th>'
            for i, h in enumerate(comp_spec["headers"])
        )
        comp_rows_html = "\n".join(
            f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{esc(r[0])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{esc(r[1])}</td>
                            <td class="py-3 px-4 font-mono text-xs font-bold fa-accent-{accent_hue}">{esc(r[2])}</td>
                            <td class="py-3 pl-4 text-on-surface-variant">{esc(r[3])}</td>
                        </tr>"""
            for r in comp_spec["rows"]
        )
        comp_table_caption = f"{spec['crumb_label']} — {comp_spec['h2']}"
        comp_table_html = f"""                <table class="w-full text-left border-collapse">
                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant pb-3">{esc(comp_table_caption)}</caption>
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
{comp_th_cells}
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{comp_rows_html}
                    </tbody>
                </table>"""
        competitor_table_section_html = f"""
        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="{esc_attr(comp_spec["id"])}" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(comp_spec["h2"])}</h2>
                <span class="font-mono text-xs uppercase tracking-wider fa-accent-{accent_hue}">{esc(comp_spec["pill"])}</span>
            </div>
{render_scrollable_table_wrapper(comp_table_html, comp_spec["id"])}
{render_table_source_note("playmaker_catalog", lang)}
        </section>"""

    tip_lbl = "CONSEJO CLAVE:" if is_es else "PRO TIP:"
    section_cards = []
    for sec in spec["sections"]:
        paras_html = "\n".join(
            f'                <p class="font-body text-base text-on-surface-variant leading-relaxed">{esc(p)}</p>'
            for p in sec["paragraphs"]
        )
        sec_cta_html = ""
        if sec.get("cta_href") and sec.get("cta_text"):
            sec_cta_html = (
                '\n                <div class="pt-1">'
                f'<a href="{esc_attr(sec["cta_href"])}" class="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-wider font-bold fa-accent-{accent_hue} hover:underline">'
                f"<span>{esc(sec['cta_text'])}</span></a></div>"
            )
        section_cards.append(
            f"""            <article id="section-{sec["num"]}" class="glass-card rounded-2xl p-6 sm:p-8 border border-white/10 space-y-4">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                    <span class="font-mono text-xs uppercase tracking-widest font-bold fa-accent-{accent_hue}">#{sec["num"]} · {esc(sec["badge"])}</span>
                    <span class="material-symbols-outlined text-[20px] fa-accent-{accent_hue}" aria-hidden="true">{spec["icon"]}</span>
                </div>
                <h2 class="font-headline text-2xl sm:text-3xl italic uppercase text-on-background">{esc(sec["title"])}</h2>
{paras_html}
                <p class="font-mono text-xs text-on-surface-variant bg-black/40 border border-white/5 rounded-xl px-4 py-3">
                    <strong class="fa-accent-{accent_hue}">{tip_lbl}</strong> {esc(sec["tip"])}
                </p>{sec_cta_html}
            </article>"""
        )
    sections_html = "\n".join(section_cards)

    league_editions_section_html = ""
    guide_game_id = spec.get("game_id")
    promoted_leagues = (
        PROMOTED_MODE_LEAGUE_LINKS.get(guide_game_id, {}).get("es" if is_es else "en")
        if guide_game_id
        else None
    )
    if promoted_leagues:
        mode_obj = next((g for g in games if g.get("id") == guide_game_id), None)
        mode_display = (
            (mode_obj["name_es"] if is_es else mode_obj["name"])
            if mode_obj
            else spec.get("crumb_label", "")
        )
        if is_es:
            le_h2 = f"EDICIONES POR LIGA DE {mode_display.upper()}"
            le_sub = (
                f"Practica estas tácticas en paquetes dedicados de {mode_display} por competición "
                f"sin afectar tu racha diaria global."
            )
            all_lg_href, all_lg_lbl = "/es/ligas/", "Todas las Ligas"
        else:
            le_h2 = f"PLAY {mode_display.upper()} BY LEAGUE"
            le_sub = (
                f"Practice these tactics in dedicated {mode_display} competition packs "
                f"without affecting your global daily streak."
            )
            all_lg_href, all_lg_lbl = "/leagues/", "All Leagues"
        le_cards = "\n".join(
            f"""                <a href="{l_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between gap-3 border border-white/10 hover:border-white/25 transition-colors">
                    <div class="min-w-0">
                        <span class="block font-headline text-lg italic uppercase truncate fa-accent-{accent_hue}">{esc(l_label)}</span>
                        <span class="block font-mono text-[11px] text-on-surface-variant">{esc(mode_display)}</span>
                    </div>
                    <span class="material-symbols-outlined text-[18px] shrink-0 fa-accent-{accent_hue}" aria-hidden="true">arrow_forward</span>
                </a>"""
            for l_href, l_label in promoted_leagues
        )
        league_editions_section_html = f"""
        <section class="space-y-4" aria-labelledby="league-editions-heading">
            <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-white/10 pb-2">
                <div>
                    <h2 id="league-editions-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant">{esc(le_h2)}</h2>
                    <p class="font-body text-sm text-on-surface-variant mt-1">{esc(le_sub)}</p>
                </div>
                <a href="{all_lg_href}" class="shrink-0 font-mono text-xs uppercase tracking-wider text-accent hover:underline font-bold">{esc(all_lg_lbl)} →</a>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{le_cards}
            </div>
        </section>"""

    display_modes = item_list_games if item_list_games else games
    mode_pills_html = render_mode_pills_html(
        display_modes,
        game_prefix,
        lang,
        query_suffix="?mode=pass-and-play" if item_list_games else "",
        label_suffix=(
            " · Pasa y Juega 2P"
            if (item_list_games and is_es)
            else (" · 2P Pass & Play" if item_list_games else "")
        ),
        nofollow=bool(item_list_games),
    )

    faq_html = render_faq_details_html(spec["faqs"])

    _, total_league_packs, _ = get_league_pack_summary()
    if is_es:
        modes_h2 = (
            f"JUEGA LOS {len(display_modes)} MODOS DE PASAR Y JUGAR (2 JUGADORES)"
            if item_list_games
            else f"JUEGA LOS {mode_count} MODOS DIARIOS GRATIS"
        )
        explore_h2 = "EXPLORA MÁS GUÍAS Y HUBS DE PLAYMAKER"
        companion_links = [
            ("/es/jugar/pasa-y-juega/", "Pasa y Juega (2 Jugadores)", "#10b981"),
            ("/es/jugar/reto-online/", "Reto Online (1v1)", "#0ea5e9"),
            ("/es/jugar/practica/", f"Práctica Ilimitada ({total_league_packs} Packs)", "#f59e0b"),
            (GUIDE_ROUTES["guides_index"]["es_path"], "Todas las Guías", "#0ea5e9"),
            (
                GUIDE_ROUTES["how_to_play"]["es_path"],
                f"Cómo Jugar los {mode_count} Modos",
                "#f59e0b",
            ),
            (GUIDE_ROUTES["transfer_fact_check"]["es_path"], "Verificación de Fichajes", "#10b981"),
            (GUIDE_ROUTES["daily_alternatives"]["es_path"], "Alternativas de Trivia", "#a855f7"),
            (GUIDE_ROUTES["two_player_trivia"]["es_path"], "Trivia para 2 Jugadores", "#b76dff"),
            ("/es/respuestas/", "Respuestas de Ayer", "#10b981"),
        ]
    else:
        modes_h2 = (
            f"PLAY ALL {len(display_modes)} 2-PLAYER PASS & PLAY MODES"
            if item_list_games
            else f"PLAY ALL {mode_count} FREE DAILY MODES"
        )
        explore_h2 = "EXPLORE MORE PLAYMAKER GUIDES & HUBS"
        companion_links = [
            ("/play/pass-and-play/", "Pass & Play (2-Player)", "#10b981"),
            ("/play/online-challenge/", "Online Challenge (1v1)", "#0ea5e9"),
            ("/play/practice/", f"Unlimited Practice ({total_league_packs} Packs)", "#f59e0b"),
            (GUIDE_ROUTES["guides_index"]["en_path"], "All Guides", "#0ea5e9"),
            (
                GUIDE_ROUTES["how_to_play"]["en_path"],
                f"How to Play All {mode_count} Modes",
                "#f59e0b",
            ),
            (GUIDE_ROUTES["transfer_fact_check"]["en_path"], "Transfer Fact-Check", "#10b981"),
            (GUIDE_ROUTES["daily_alternatives"]["en_path"], "Trivia Alternatives", "#a855f7"),
            (GUIDE_ROUTES["two_player_trivia"]["en_path"], "2-Player Football Trivia", "#b76dff"),
            ("/answers/", "Yesterday's Answers", "#10b981"),
        ]
    companion_links = [c for c in companion_links if c[0] != canonical_path]
    companion_html = "".join(
        f'<a href="{href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase fa-accent-{accent_hue_from_hex(col)}">{esc(lbl)}</span>'
        f'<span class="material-symbols-outlined text-[18px] fa-accent-{accent_hue_from_hex(col)}" aria-hidden="true">arrow_forward</span></a>'
        for href, lbl, col in companion_links
    )

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-5">
            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <a href="{guides_anchor}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Guías" if is_es else "Guides"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <span class="text-accent font-semibold">{esc(spec["crumb_label"])}</span>
            </nav>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{esc(spec["subtitle"])}</p>
            <div class="pt-1">
                <a href="{cta_href}"{' rel="nofollow"' if "?" in cta_href else ""} class="inline-flex items-center justify-center gap-2 px-6 py-3 rounded-xl font-mono text-xs sm:text-sm font-bold uppercase tracking-wider border transition-colors hover:bg-white/10 fa-accent-badge-{accent_hue}">
                    <span class="material-symbols-outlined text-[18px]" aria-hidden="true">{spec["icon"]}</span>
                    <span>{esc(spec["cta_label"])}</span>
                    <span class="material-symbols-outlined text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
            </div>
        </section>

        <section class="glass-card rounded-2xl p-6 border border-accent/25 bg-accent/5 space-y-2">
            <div class="font-mono text-xs uppercase tracking-widest text-accent font-bold">{esc(spec["summary_label"])}</div>
            <p class="font-body text-base text-on-background leading-relaxed">{esc(spec["summary_body"])}</p>
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="{esc_attr(spec["table_id"])}" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{esc(spec["table_h2"])}</h2>
                <span class="font-mono text-xs uppercase tracking-wider fa-accent-{accent_hue}">{esc(spec["table_pill"])}</span>
            </div>
{render_scrollable_table_wrapper(table_html, spec["table_id"])}
{render_table_source_note("playmaker_catalog" if (is_alternatives or item_list_games) else "transfermarkt_playmaker", lang)}
        </section>{competitor_table_section_html}

        <section class="space-y-6">
{sections_html}
        </section>{league_editions_section_html}

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(modes_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{mode_pills_html}
            </div>
        </section>

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS"}</h2>
            <div class="space-y-4">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(explore_h2)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {companion_html}
            </div>
        </section>"""

    return render_hub_page_shell(
        lang=lang,
        title=spec["title"],
        description=spec["description"],
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=GUIDE_ROUTES[route_key].get("pt_path"),
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="article",
    )


def render_mode_strategy_guide(route_key, games, lang, date_modified=None):
    from scripts.mode_guides_data import get_mode_strategy_spec

    spec = get_mode_strategy_spec(route_key, games, lang)
    return _render_structured_guide_page(
        spec, games, lang=lang, date_modified=date_modified, is_alternatives=False
    )


def render_alternatives_guide(games, lang, date_modified=None):
    from scripts.mode_guides_data import get_alternatives_guide_spec

    spec = get_alternatives_guide_spec(games, lang)
    return _render_structured_guide_page(
        spec, games, lang=lang, date_modified=date_modified, is_alternatives=True
    )


def render_two_player_guide(games, lang, date_modified=None):
    from scripts.mode_guides_data import get_two_player_guide_spec

    spec = get_two_player_guide_spec(games, lang)
    pnp_games = [g for g in games if g.get("supportsPassAndPlay")]
    return _render_structured_guide_page(
        spec,
        games,
        lang=lang,
        date_modified=date_modified,
        is_alternatives=True,
        item_list_games=pnp_games,
    )


def render_guides_index(games, lang, date_modified=None):
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    mode_count = len(games)
    pnp_count = sum(1 for g in games if g.get("supportsPassAndPlay"))
    asset_prefix = "../../" if is_es else "../"
    en_path = GUIDE_ROUTES["guides_index"]["en_path"]
    es_path = GUIDE_ROUTES["guides_index"]["es_path"]
    canonical_path = es_path if is_es else en_path
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    home_href = "/es/" if is_es else "/"
    game_prefix = "/es/games/" if is_es else "/games/"

    wordle_path = (
        GUIDE_ROUTES["football_wordle"]["es_path"]
        if is_es
        else GUIDE_ROUTES["football_wordle"]["en_path"]
    )
    howto_path = (
        GUIDE_ROUTES["how_to_play"]["es_path"] if is_es else GUIDE_ROUTES["how_to_play"]["en_path"]
    )
    fact_check_path = (
        GUIDE_ROUTES["transfer_fact_check"]["es_path"]
        if is_es
        else GUIDE_ROUTES["transfer_fact_check"]["en_path"]
    )
    more_or_less_path = (
        GUIDE_ROUTES["more_or_less_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["more_or_less_strategy"]["en_path"]
    )
    transfer_dest_path = (
        GUIDE_ROUTES["transfer_destination_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["transfer_destination_strategy"]["en_path"]
    )
    linem_up_path = (
        GUIDE_ROUTES["linem_up_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["linem_up_strategy"]["en_path"]
    )
    top_transfers_path = (
        GUIDE_ROUTES["top_transfers_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["top_transfers_strategy"]["en_path"]
    )
    club_connect_path = (
        GUIDE_ROUTES["club_connect_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["club_connect_strategy"]["en_path"]
    )
    player_chain_path = (
        GUIDE_ROUTES["player_chain_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["player_chain_strategy"]["en_path"]
    )
    teammates_path = (
        GUIDE_ROUTES["teammates_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["teammates_strategy"]["en_path"]
    )
    top_scorers_path = (
        GUIDE_ROUTES["top_scorers_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["top_scorers_strategy"]["en_path"]
    )
    this_and_that_path = (
        GUIDE_ROUTES["this_and_that_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["this_and_that_strategy"]["en_path"]
    )
    played_with_path = (
        GUIDE_ROUTES["played_with_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["played_with_strategy"]["en_path"]
    )
    passport_fc_path = (
        GUIDE_ROUTES["passport_fc_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["passport_fc_strategy"]["en_path"]
    )
    anyone_but_path = (
        GUIDE_ROUTES["anyone_but_strategy"]["es_path"]
        if is_es
        else GUIDE_ROUTES["anyone_but_strategy"]["en_path"]
    )
    alternatives_path = (
        GUIDE_ROUTES["daily_alternatives"]["es_path"]
        if is_es
        else GUIDE_ROUTES["daily_alternatives"]["en_path"]
    )
    two_player_path = (
        GUIDE_ROUTES["two_player_trivia"]["es_path"]
        if is_es
        else GUIDE_ROUTES["two_player_trivia"]["en_path"]
    )
    var_mistakes_path = (
        GUIDE_ROUTES["football_trivia_mistakes"]["es_path"]
        if is_es
        else GUIDE_ROUTES["football_trivia_mistakes"]["en_path"]
    )

    if is_es:
        title = "Guías y Reglas de Trivia de Fútbol | Playmaker"
        description = (
            "Explora las guías de trivia de fútbol de Playmaker: compara 6 formatos Wordle diarios "
            f"y domina reglas, vidas y VAR en los {mode_count} modos."
        )
        h1_html = (
            'GUÍAS DE <span class="text-primary-container neon-text-glow">TRIVIA DE FÚTBOL</span>'
        )
        subtitle = (
            f"Guías editoriales, comparativas de formatos y reglas paso a paso para los {mode_count} "
            "modos diarios gratuitos de Playmaker."
        )
        crumb_label = "Guías"
        guides_list = [
            {
                "href": wordle_path,
                "url": f"{SITE_URL}{wordle_path}",
                "badge": "COMPARATIVA · 6 FORMATOS",
                "title": "Juegos Wordle de Fútbol",
                "desc": (
                    "Comparativa objetiva de los seis formatos diarios de trivia futbolística "
                    f"y tabla completa de los {mode_count} modos gratuitos de Playmaker."
                ),
                "cta": "Leer Guía",
                "accent": "#0ea5e9",
                "icon": "auto_awesome",
            },
            {
                "href": howto_path,
                "url": f"{SITE_URL}{howto_path}",
                "badge": f"REGLAS Y ESTRATEGIA · {mode_count} MODOS",
                "title": f"Cómo Jugar los {mode_count} Modos",
                "desc": (
                    "Reglas completas, desglose de vidas, apelaciones al VAR, archivo de 7 días "
                    f"y consejos ganadores para los {mode_count} retos diarios."
                ),
                "cta": "Ver Reglas",
                "accent": "#f59e0b",
                "icon": "rule",
            },
            {
                "href": fact_check_path,
                "url": f"{SITE_URL}{fact_check_path}",
                "badge": "TRANSFERMARKT · FACT-CHECK",
                "title": "Verificación de Datos de Fichajes",
                "desc": (
                    "Aclara importes en euros (€), exclusión de cesiones, récords de arqueros, "
                    "Copa Libertadores, Liga MX, Pasaporte FC y apelaciones VAR."
                ),
                "cta": "Ver Datos",
                "accent": "#10b981",
                "icon": "shield",
            },
            {
                "href": var_mistakes_path,
                "url": f"{SITE_URL}{var_mistakes_path}",
                "badge": "VAR · 5 TRAMPAS VERIFICADAS",
                "title": "Errores y Trampas de Trivia de Fútbol",
                "desc": (
                    "Guía VAR con los 5 errores que más rachas rompen: cesiones vs. fichajes, "
                    "euros vs. libras, cantera vs. debut sénior, doble nacionalidad y cortes."
                ),
                "cta": "Evitar Trampas",
                "accent": "#fb7185",
                "icon": "gavel",
            },
            {
                "href": more_or_less_path,
                "url": f"{SITE_URL}{more_or_less_path}",
                "badge": "ESTRATEGIA · MÁS O MENOS",
                "title": "Estrategia de Más o Menos",
                "desc": (
                    "Domina las 8 métricas verificadas de Transfermarkt, la cadena deslizante "
                    "de 10 rondas y las comparaciones cruzadas con 5 vidas."
                ),
                "cta": "Leer Estrategia",
                "accent": "#fb7185",
                "icon": "leaderboard",
            },
            {
                "href": transfer_dest_path,
                "url": f"{SITE_URL}{transfer_dest_path}",
                "badge": "ESTRATEGIA · DESTINO DE FICHAJE",
                "title": "Estrategia de Destino de Fichaje",
                "desc": (
                    "Aprende a trazar carreras en orden cronológico inverso leyendo años, "
                    "importes en euros (€) y clubes puente verificados."
                ),
                "cta": "Leer Estrategia",
                "accent": "#10b981",
                "icon": "alt_route",
            },
            {
                "href": linem_up_path,
                "url": f"{SITE_URL}{linem_up_path}",
                "badge": "ESTRATEGIA · MISSING XI · ONCE INICIAL",
                "title": "Estrategia de Once Inicial (Missing XI)",
                "desc": (
                    "Resuelve los 6 titulares faltantes en 360 partidos históricos verificados "
                    "combinando formación táctica, dorsales, banderas y actas UEFA y FIFA."
                ),
                "cta": "Leer Guía Missing XI",
                "accent": "#a3e635",
                "icon": "scoreboard",
            },
            {
                "href": top_transfers_path,
                "url": f"{SITE_URL}{top_transfers_path}",
                "badge": "ESTRATEGIA · TOP FICHAJES",
                "title": "Estrategia de Top Fichajes",
                "desc": (
                    "Completa los Top 10 de clubes y 50 nacionalidades FIFA dominando euros (€), "
                    "exclusión de cesiones, pistas de año y Revisar VAR."
                ),
                "cta": "Leer Estrategia",
                "accent": "#0ea5e9",
                "icon": "payments",
            },
            {
                "href": club_connect_path,
                "url": f"{SITE_URL}{club_connect_path}",
                "badge": "ESTRATEGIA · CONEXIÓN DE CLUBES",
                "title": "Estrategia de Conexión de Clubes",
                "desc": (
                    "Deduce el club comprador oculto con 5 fichajes ordenados en euros (€) "
                    "protegiendo tus 3 vidas con pistas de año y club de origen."
                ),
                "cta": "Leer Estrategia",
                "accent": "#e879f9",
                "icon": "hub",
            },
            {
                "href": player_chain_path,
                "url": f"{SITE_URL}{player_chain_path}",
                "badge": "ESTRATEGIA · CADENA DE JUGADORES",
                "title": "Estrategia de Cadena de Jugadores",
                "desc": (
                    "Conecta jugadores puente entre clubes verificados para desbloquear pistas "
                    "de nacionalidad y posición y adivinar al Jugador Misterioso."
                ),
                "cta": "Leer Estrategia",
                "accent": "#f59e0b",
                "icon": "link",
            },
            {
                "href": teammates_path,
                "url": f"{SITE_URL}{teammates_path}",
                "badge": "ESTRATEGIA · COMPAÑEROS",
                "title": "Estrategia de Compañeros",
                "desc": (
                    "Reconoce 10 compañeros de plantel y selección ordenados de más fácil a más "
                    "difícil leyendo retratos, camisetas y clubes compartidos sin límite de vidas."
                ),
                "cta": "Leer Estrategia",
                "accent": "#06b6d4",
                "icon": "diversity_3",
            },
            {
                "href": top_scorers_path,
                "url": f"{SITE_URL}{top_scorers_path}",
                "badge": "ESTRATEGIA · MÁXIMOS GOLEADORES",
                "title": "Estrategia de Máximos Goleadores",
                "desc": (
                    "Domina 14 temporadas verificadas de Bota de Oro y Pichichi con 6 vidas, "
                    "pistas de nacionalidad y apelaciones Revisar VAR."
                ),
                "cta": "Leer Estrategia",
                "accent": "#10b981",
                "icon": "sports_soccer",
            },
            {
                "href": this_and_that_path,
                "url": f"{SITE_URL}{this_and_that_path}",
                "badge": "ESTRATEGIA · CUADRÍCULA DE FÚTBOL",
                "title": "Estrategia de Esto y Aquello",
                "desc": (
                    "Domina la cuadrícula de fútbol de doble criterio con 5 vidas, cruces de "
                    "clubes y selecciones, pistas de posición y Revisar VAR."
                ),
                "cta": "Leer Estrategia",
                "accent": "#f97316",
                "icon": "join_inner",
            },
            {
                "href": played_with_path,
                "url": f"{SITE_URL}{played_with_path}",
                "badge": "ESTRATEGIA · ADIVINA EL JUGADOR",
                "title": "Estrategia de Jugó Con",
                "desc": (
                    "Adivina el jugador misterioso a partir de 5 compañeros frecuentes "
                    "(del 20.º al 1.º) cruzando épocas, clubes y selecciones con 5 vidas."
                ),
                "cta": "Leer Estrategia",
                "accent": "#0ea5e9",
                "icon": "group",
            },
            {
                "href": passport_fc_path,
                "url": f"{SITE_URL}{passport_fc_path}",
                "badge": "ESTRATEGIA · PASAPORTE FC",
                "title": "Estrategia de Pasaporte FC",
                "desc": (
                    "Supera los 4 niveles de nacionalidad FIFA hasta El Unicornio (1 jugador) "
                    "usando reglas de pasaporte primario, pistas de posición y Revisar VAR."
                ),
                "cta": "Leer Estrategia",
                "accent": "#10b981",
                "icon": "public",
            },
            {
                "href": anyone_but_path,
                "url": f"{SITE_URL}{anyone_but_path}",
                "badge": "ESTRATEGIA · CUALQUIERA MENOS",
                "title": "Estrategia de Cualquiera Menos",
                "desc": (
                    "Resuelve la trivia inversa de 3 tablas con 5 vidas evitando a la "
                    "estrella excluida y usando combos multi-tabla y Revisar VAR."
                ),
                "cta": "Leer Estrategia",
                "accent": "#ef4444",
                "icon": "person_off",
            },
            {
                "href": alternatives_path,
                "url": f"{SITE_URL}{alternatives_path}",
                "badge": "COMPARATIVA · 14 MODOS GRATIS",
                "title": "Alternativas de Trivia de Fútbol",
                "desc": (
                    "Guía honesta sobre los 14 modos gratuitos de Playmaker sin registro, con "
                    "archivo de 7 días, datos de Transfermarkt y soporte bilingüe."
                ),
                "cta": "Ver Comparativa",
                "accent": "#a855f7",
                "icon": "emoji_events",
            },
            {
                "href": two_player_path,
                "url": f"{SITE_URL}{two_player_path}",
                "badge": f"MULTIJUGADOR · {pnp_count} MODOS 2P",
                "title": "Trivia de Fútbol para 2 Jugadores",
                "desc": (
                    f"Reglas y estrategia para Pasa y Juega en un mismo dispositivo ({pnp_count} modos), "
                    "reloj de turno opcional, serie acumulada, Desafío Abierto en vivo (hasta 200 entradas), "
                    "recordatorios .ics y tarjetas PNG."
                ),
                "cta": "Leer Guía 2P",
                "accent": "#b76dff",
                "icon": "group",
            },
        ]
        modes_heading = f"LOS {mode_count} MODOS DIARIOS ACTIVOS"
        hubs_heading = "EXPLORA HUBS DE LIGAS, TRIVIA Y RESPUESTAS"
        trivia_href, trivia_lbl = "/es/trivia/", "Preguntas de Trivia"
        answers_href, answers_lbl = "/es/respuestas/", "Respuestas de Ayer"
    else:
        title = "Football Trivia Guides & Rules | Playmaker"
        description = (
            "Explore Playmaker's football trivia guides: compare 6 daily football Wordle formats "
            f"and learn rules, lives, and VAR tips for all {mode_count} modes."
        )
        h1_html = (
            'FOOTBALL TRIVIA <span class="text-primary-container neon-text-glow">GUIDES</span>'
        )
        subtitle = (
            f"Editorial breakdowns, format comparisons, and step-by-step rules across all {mode_count} "
            "free daily Playmaker modes."
        )
        crumb_label = "Guides"
        guides_list = [
            {
                "href": wordle_path,
                "url": f"{SITE_URL}{wordle_path}",
                "badge": "COMPARISON · 6 FORMATS",
                "title": "Best Daily Football Wordle Games",
                "desc": (
                    "Side-by-side comparison of six daily football Wordle formats and a full "
                    f"rules breakdown of all {mode_count} free Playmaker modes."
                ),
                "cta": "Read Guide",
                "accent": "#0ea5e9",
                "icon": "auto_awesome",
            },
            {
                "href": howto_path,
                "url": f"{SITE_URL}{howto_path}",
                "badge": f"RULES & STRATEGY · {mode_count} MODES",
                "title": f"How to Play All {mode_count} Modes",
                "desc": (
                    "Complete rules, lives labels, VAR appeal walkthroughs, 7-day archive tips, "
                    f"and pro strategy for all {mode_count} daily challenges."
                ),
                "cta": "View Rules",
                "accent": "#f59e0b",
                "icon": "rule",
            },
            {
                "href": fact_check_path,
                "url": f"{SITE_URL}{fact_check_path}",
                "badge": "TRANSFERMARKT · FACT-CHECK",
                "title": "Transfer Trivia Fact-Check Guide",
                "desc": (
                    "Verify Euro (€) transfer fees, loan exclusions, goalkeeper records, "
                    "Copa Libertadores & Liga MX bridges, Passport FC rules, and VAR appeals."
                ),
                "cta": "Read Fact-Check",
                "accent": "#10b981",
                "icon": "shield",
            },
            {
                "href": var_mistakes_path,
                "url": f"{SITE_URL}{var_mistakes_path}",
                "badge": "VAR · 5 VERIFIED TRAPS",
                "title": "Football Trivia Mistakes & VAR Traps",
                "desc": (
                    "Master the 5 biggest VAR near-misses: loan vs. permanent fees, Euro vs. Pound "
                    "conversions, academy vs. senior caps, dual nationality, and era cutoffs."
                ),
                "cta": "Avoid Traps",
                "accent": "#fb7185",
                "icon": "gavel",
            },
            {
                "href": more_or_less_path,
                "url": f"{SITE_URL}{more_or_less_path}",
                "badge": "STRATEGY · MORE OR LESS",
                "title": "More or Less Strategy Guide",
                "desc": (
                    "Master all 8 Transfermarkt integer count metrics, the 10-round sliding "
                    "chain, and cross-category matchups with 5 lives."
                ),
                "cta": "Read Strategy",
                "accent": "#fb7185",
                "icon": "leaderboard",
            },
            {
                "href": transfer_dest_path,
                "url": f"{SITE_URL}{transfer_dest_path}",
                "badge": "STRATEGY · TRANSFER DESTINATION",
                "title": "Transfer Destination Strategy Guide",
                "desc": (
                    "Trace star careers strictly in reverse chronological order using Euro (€) "
                    "fee clues, signing years, and stepping-stone club patterns."
                ),
                "cta": "Read Strategy",
                "accent": "#10b981",
                "icon": "alt_route",
            },
            {
                "href": linem_up_path,
                "url": f"{SITE_URL}{linem_up_path}",
                "badge": "STRATEGY · MISSING XI · LIN'EM UP",
                "title": "Lin'em Up Missing XI Strategy Guide",
                "desc": (
                    "Identify all 6 missing starters across 360 verified historic matches using "
                    "formation geometry, shirt numbers, and UEFA/FIFA match sheets."
                ),
                "cta": "Read Missing XI Guide",
                "accent": "#a3e635",
                "icon": "scoreboard",
            },
            {
                "href": top_transfers_path,
                "url": f"{SITE_URL}{top_transfers_path}",
                "badge": "STRATEGY · TOP TRANSFERS",
                "title": "Top Transfers Strategy Guide",
                "desc": (
                    "Crack club and 50-nation Top 10 boards with permanent-only Euro (€) "
                    "rules, signing-year hints, Americas records, and Check VAR appeals."
                ),
                "cta": "Read Strategy",
                "accent": "#0ea5e9",
                "icon": "payments",
            },
            {
                "href": club_connect_path,
                "url": f"{SITE_URL}{club_connect_path}",
                "badge": "STRATEGY · CLUB CONNECT",
                "title": "Club Connect Strategy Guide",
                "desc": (
                    "Identify the mystery buying club from 5 ascending Euro (€) signings "
                    "while protecting your 3 lives with smart fee and era clues."
                ),
                "cta": "Read Strategy",
                "accent": "#e879f9",
                "icon": "hub",
            },
            {
                "href": player_chain_path,
                "url": f"{SITE_URL}{player_chain_path}",
                "badge": "STRATEGY · PLAYER CHAIN",
                "title": "Player Chain Strategy Guide",
                "desc": (
                    "Use safe bridge players across verified clubs to unlock nationality and "
                    "position clues and fire an instant-win Mystery Player guess."
                ),
                "cta": "Read Strategy",
                "accent": "#f59e0b",
                "icon": "link",
            },
            {
                "href": teammates_path,
                "url": f"{SITE_URL}{teammates_path}",
                "badge": "STRATEGY · TEAMMATES",
                "title": "Teammates Strategy Guide",
                "desc": (
                    "Identify 10 career teammates ordered from easiest to hardest using "
                    "portraits, shared club eras, and unlimited guesses."
                ),
                "cta": "Read Strategy",
                "accent": "#06b6d4",
                "icon": "diversity_3",
            },
            {
                "href": top_scorers_path,
                "url": f"{SITE_URL}{top_scorers_path}",
                "badge": "STRATEGY · TOP SCORERS",
                "title": "Top Scorers Strategy Guide",
                "desc": (
                    "Sweep 14 verified Golden Boot, Pichichi, and UCL scorer seasons with "
                    "6 lives, nationality hints, and live Check VAR appeals."
                ),
                "cta": "Read Strategy",
                "accent": "#10b981",
                "icon": "sports_soccer",
            },
            {
                "href": this_and_that_path,
                "url": f"{SITE_URL}{this_and_that_path}",
                "badge": "STRATEGY · FOOTBALL GRID",
                "title": "This & That Strategy Guide",
                "desc": (
                    "Master Playmaker's dual-criteria football grid with 5 lives, club and "
                    "nation overlaps, position hints, and live Check VAR appeals."
                ),
                "cta": "Read Strategy",
                "accent": "#f97316",
                "icon": "join_inner",
            },
            {
                "href": played_with_path,
                "url": f"{SITE_URL}{played_with_path}",
                "badge": "STRATEGY · GUESS THE PLAYER",
                "title": "Played With Strategy Guide",
                "desc": (
                    "Guess the mystery football player from 5 ranked teammates (20th to 1st) "
                    "by cross-referencing shared club eras and international squads."
                ),
                "cta": "Read Strategy",
                "accent": "#0ea5e9",
                "icon": "group",
            },
            {
                "href": passport_fc_path,
                "url": f"{SITE_URL}{passport_fc_path}",
                "badge": "STRATEGY · PASSPORT FC",
                "title": "Passport FC Strategy Guide",
                "desc": (
                    "Climb all 4 FIFA nationality tiers to The Unicorn (1-player nation) "
                    "using primary-passport rules, position hints, and Check VAR."
                ),
                "cta": "Read Strategy",
                "accent": "#10b981",
                "icon": "public",
            },
            {
                "href": anyone_but_path,
                "url": f"{SITE_URL}{anyone_but_path}",
                "badge": "STRATEGY · ANYONE BUT",
                "title": "Anyone But Strategy Guide",
                "desc": (
                    "Clear all 3 inverse trivia tables with 5 lives by dodging the excluded "
                    "superstar and spotting multi-table combo players with Check VAR."
                ),
                "cta": "Read Strategy",
                "accent": "#ef4444",
                "icon": "person_off",
            },
            {
                "href": alternatives_path,
                "url": f"{SITE_URL}{alternatives_path}",
                "badge": "COMPARISON · 14 FREE MODES",
                "title": "Daily Football Trivia Alternatives",
                "desc": (
                    "Honest switcher guide to Playmaker's 14 free instant-play modes, zero "
                    "sign-up browser play, 7-day archive, and Transfermarkt VAR."
                ),
                "cta": "Read Comparison",
                "accent": "#a855f7",
                "icon": "emoji_events",
            },
            {
                "href": two_player_path,
                "url": f"{SITE_URL}{two_player_path}",
                "badge": f"MULTIPLAYER · {pnp_count} 2P MODES",
                "title": "2-Player Football Trivia Guide",
                "desc": (
                    f"Rules and strategy for local 2-Player Pass & Play on one device ({pnp_count} modes), "
                    "optional shot clock, series counter, Open Challenge live leaderboards (up to 200 entries), "
                    ".ics reminders, and PNG scorecards."
                ),
                "cta": "Read 2P Guide",
                "accent": "#b76dff",
                "icon": "group",
            },
        ]
        modes_heading = f"ALL {mode_count} ACTIVE DAILY MODES"
        hubs_heading = "EXPLORE LEAGUE HUBS, TRIVIA & ANSWERS"
        trivia_href, trivia_lbl = "/trivia/", "Football Trivia Bank"
        answers_href, answers_lbl = "/answers/", "Yesterday's Answers"

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        itemlist_name="Guías de Playmaker" if is_es else "Playmaker Guides",
        itemlist_items=[(item["title"], item["url"]) for item in guides_list],
        breadcrumb_items=[("Inicio" if is_es else "Home", home_url), (crumb_label, canonical_url)],
        games=games,
    )

    guide_cards_html = "\n".join(
        f"""            <a href="{item["href"]}" class="glass-card rounded-2xl p-6 sm:p-8 border border-white/10 hover:border-white/25 transition-colors flex flex-col justify-between gap-6 group">
                <div class="space-y-4">
                    <div class="flex items-center justify-between gap-3">
                        <span class="font-mono text-[11px] uppercase tracking-widest font-bold fa-accent-{accent_hue_from_hex(item["accent"])}">{esc(item["badge"])}</span>
                        <span class="w-10 h-10 rounded-xl flex items-center justify-center border fa-accent-badge-{accent_hue_from_hex(item["accent"])}">
                            <span class="material-symbols-outlined text-[20px]" aria-hidden="true">{item["icon"]}</span>
                        </span>
                    </div>
                    <h2 class="font-headline text-3xl italic uppercase text-on-background group-hover:text-accent transition-colors">{esc(item["title"])}</h2>
                    <p class="font-body text-sm sm:text-base text-on-surface-variant leading-relaxed">{esc(item["desc"])}</p>
                </div>
                <div class="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-wider font-bold fa-accent-{accent_hue_from_hex(item["accent"])}">
                    <span>{esc(item["cta"])}</span>
                    <span class="material-symbols-outlined text-[16px] group-hover:translate-x-0.5 transition-transform" aria-hidden="true">arrow_forward</span>
                </div>
            </a>"""
        for item in guides_list
    )

    mode_pills_html = render_mode_pills_html(games, game_prefix, lang)

    from scripts import build_entity_hubs

    league_links = "".join(
        f'<a href="{c["es_path"] if is_es else c["en_path"]}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-accent/40 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase text-on-background">{esc(c["name_es"] if is_es else c["name_en"])}</span>'
        f'<span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        for c in LEAGUE_CONFIGS
    )
    entity_club_links = _render_entity_hub_cards(
        build_entity_hubs.CLUB_HUB_CONFIGS, is_es, "fa-accent-cyan"
    )
    entity_nation_links = _render_entity_hub_cards(
        build_entity_hubs.NATION_HUB_CONFIGS, is_es, "fa-accent-amber"
    )

    missing_xi_spotlight_html = f"""        <section class="glass-card rounded-2xl p-5 sm:p-6 border border-accent/25 bg-accent/5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div class="space-y-1">
                <div class="font-mono text-[11px] uppercase tracking-widest text-accent font-bold">{"MISSING XI · ALINEACIONES ICÓNICAS" if is_es else "MISSING XI · ICONIC LINEUPS"}</div>
                <p class="font-body text-sm sm:text-base text-on-background">{"Pon a prueba tu memoria táctica con 6 titulares ocultos en 360 partidos históricos verificados con Transfermarkt y actas UEFA y FIFA." if is_es else "Test your tactical memory on 6 missing starters across 360 verified historic matches backed by Transfermarkt and official UEFA/FIFA match sheets."}</p>
            </div>
            <a href="{game_prefix}linem_up.html" class="shrink-0 inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl font-mono text-xs font-bold uppercase tracking-wider border transition-colors hover:bg-white/10 fa-accent-badge-lime">
                <span>{"Jugar Missing XI (Once Inicial)" if is_es else "Play Missing XI Football Quiz (Lin'em Up)"}</span>
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>
            </a>
        </section>"""

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <span class="text-accent font-semibold">{esc(crumb_label)}</span>
            </nav>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{esc(subtitle)}</p>
        </section>

{missing_xi_spotlight_html}

        <section class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
{guide_cards_html}
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(modes_heading)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{mode_pills_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(hubs_heading)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {league_links}
                <a href="{trivia_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-purple transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-purple">{esc(trivia_lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-purple text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="{answers_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-emerald transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-emerald">{esc(answers_lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-emerald text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"HUBS DE CLUBES Y SELECCIONES CAMPEONAS" if is_es else "CURATED CLUB & WORLD CUP NATION HUBS"}</h2>
            <div class="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-4 gap-3">
                {entity_club_links}
                {entity_nation_links}
            </div>
        </section>"""

    return render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=GUIDE_ROUTES["guides_index"].get("pt_path"),
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="website",
    )


def _render_entity_hub_cards(configs, is_es, accent_class):
    return "".join(
        f'<a href="{item["es_path"] if is_es else item["en_path"]}" '
        f'class="glass-card rounded-xl px-4 py-3 flex items-center justify-between gap-2 min-w-0 border border-white/10 hover:border-white/25 transition-colors">'
        f'<span class="font-headline text-lg italic uppercase {accent_class} min-w-0 break-words">{esc(item["name_es"] if is_es else item["name_en"])}</span>'
        f'<span class="material-symbols-outlined {accent_class} text-[18px] shrink-0" aria-hidden="true">arrow_forward</span></a>'
        for item in configs
    )


def render_leagues_index(games, records_by_league, lang, date_modified=None):
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    mode_count = len(games)
    asset_prefix = "../../" if is_es else "../"
    en_path = "/leagues/"
    es_path = "/es/ligas/"
    canonical_path = es_path if is_es else en_path
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    home_href = "/es/" if is_es else "/"
    game_prefix = "/es/games/" if is_es else "/games/"

    league_visuals = {
        "premier-league": ("#0ea5e9", "emoji_events"),
        "la-liga": ("#f59e0b", "sports_soccer"),
        "champions-league": ("#a855f7", "military_tech"),
        "europa-league": ("#f97316", "emoji_events"),
        "serie-a": ("#10b981", "shield"),
        "bundesliga": ("#fb7185", "bolt"),
        "ligue-1": ("#06b6d4", "star"),
        "world-cup": ("#10b981", "public"),
    }

    if is_es:
        title = "Hubs de Trivia por Liga de Fútbol | Playmaker"
        description = (
            "Explora 8 hubs de trivia de fútbol: Premier League, La Liga, "
            "Champions League, Europa League, Serie A, Bundesliga, Ligue 1 y Mundial con datos de Transfermarkt."
        )
        h1_html = (
            'TRIVIA DE FÚTBOL <span class="text-primary-container neon-text-glow">POR LIGA</span>'
        )
        subtitle = (
            f"Directorio de las 8 grandes competiciones con tablas verificadas de Transfermarkt, "
            f"fichajes récord y acceso directo a los {mode_count} modos diarios gratuitos."
        )
        crumb_label = "Ligas"
        modes_heading = f"LOS {mode_count} MODOS DIARIOS ACTIVOS"
        hubs_heading = "EXPLORA GUÍAS, TRIVIA Y RESPUESTAS"
        guides_href, guides_lbl = "/es/guias/", "Todas las Guías"
        trivia_href, trivia_lbl = "/es/trivia/", "Preguntas de Trivia"
        answers_href, answers_lbl = "/es/respuestas/", "Respuestas de Ayer"
        itemlist_name = "Hubs de Ligas y Competiciones de Playmaker"
        cta_label = "Explorar Hub"
    else:
        title = "Football League Trivia Hubs | Playmaker"
        description = (
            "Explore 8 football trivia hubs: Premier League, La Liga, Champions League, "
            "Europa League, Serie A, Bundesliga, Ligue 1 & World Cup backed by Transfermarkt."
        )
        h1_html = (
            'FOOTBALL LEAGUE <span class="text-primary-container neon-text-glow">TRIVIA HUBS</span>'
        )
        subtitle = (
            f"Directory of 8 major competitions with verified Transfermarkt scorer tables, record "
            f"transfer ledgers, and instant play across all {mode_count} free daily modes."
        )
        crumb_label = "Leagues"
        modes_heading = f"ALL {mode_count} ACTIVE DAILY MODES"
        hubs_heading = "EXPLORE GUIDES, TRIVIA & ANSWERS"
        guides_href, guides_lbl = "/guides/", "All Guides"
        trivia_href, trivia_lbl = "/trivia/", "Football Trivia Bank"
        answers_href, answers_lbl = "/answers/", "Yesterday's Answers"
        itemlist_name = "Playmaker League & Competition Hubs"
        cta_label = "Explore Hub"

    league_items = []
    for cfg in LEAGUE_CONFIGS:
        slug = cfg["slug"]
        rec = records_by_league.get(slug, {})
        href = cfg["es_path"] if is_es else cfg["en_path"]
        name = cfg["name_es"] if is_es else cfg["name_en"]
        accent, icon = league_visuals.get(slug, ("#10b981", "sports_soccer"))
        is_intl = bool(rec.get("is_international"))
        if is_intl:
            nat_rows = rec.get("nationality_transfer_rows_count", 0)
            nat_count = rec.get("nationality_count", 0)
            pfc_rows = rec.get("passport_total_rows", 0)
            badge = (
                f"8 CAMPEONES · {nat_count} PAÍSES"
                if is_es
                else f"8 CHAMPIONS · {nat_count} NATIONS"
            )
            stat_line = (
                f"{nat_rows:,} fichajes por selección · {pfc_rows} sellos en Pasaporte FC"
                if is_es
                else f"{nat_rows:,} nation transfer records · {pfc_rows} Passport FC stamps"
            )
        else:
            season_count = rec.get("season_count", 0)
            linem_count = rec.get("linem_count", 0)
            top_tr = rec.get("top_transfer", {})
            peak = rec.get("peak", {})
            badge = (
                f"{season_count} TEMPORADAS · {linem_count} ONCES"
                if is_es
                else f"{season_count} SEASONS · {linem_count} LINEUPS"
            )
            if top_tr.get("player_name") and top_tr.get("fee_str"):
                stat_line = (
                    f"Récord: {top_tr['player_name']} ({top_tr['fee_str']}) · "
                    f"Tope: {peak.get('scorers', '')} ({peak.get('goals', '')} goles)"
                    if is_es
                    else f"Record: {top_tr['player_name']} ({top_tr['fee_str']}) · "
                    f"Peak: {peak.get('scorers', '')} ({peak.get('goals', '')} goals)"
                )
            else:
                stat_line = cfg["hero_sub_es"] if is_es else cfg["hero_sub_en"]
        league_items.append(
            {
                "slug": slug,
                "href": href,
                "url": f"{SITE_URL}{href}",
                "name": name,
                "badge": badge,
                "desc": cfg["hero_sub_es"] if is_es else cfg["hero_sub_en"],
                "stat_line": stat_line,
                "accent": accent,
                "icon": icon,
            }
        )

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        itemlist_name=itemlist_name,
        itemlist_items=[(item["name"], item["url"]) for item in league_items],
        breadcrumb_items=[("Inicio" if is_es else "Home", home_url), (crumb_label, canonical_url)],
        games=games,
    )

    league_cards_html = "\n".join(
        f"""            <a href="{item["href"]}" class="glass-card rounded-2xl p-6 sm:p-7 border border-white/10 hover:border-white/25 transition-colors flex flex-col justify-between gap-5 group">
                <div class="space-y-3.5">
                    <div class="flex items-center justify-between gap-3">
                        <span class="font-mono text-[11px] uppercase tracking-widest font-bold fa-accent-{accent_hue_from_hex(item["accent"])}">{esc(item["badge"])}</span>
                        <span class="w-10 h-10 rounded-xl flex items-center justify-center border fa-accent-badge-{accent_hue_from_hex(item["accent"])}">
                            <span class="material-symbols-outlined text-[20px]" aria-hidden="true">{item["icon"]}</span>
                        </span>
                    </div>
                    <h2 class="font-headline text-3xl italic uppercase text-on-background group-hover:text-accent transition-colors">{esc(item["name"])}</h2>
                    <p class="font-body text-sm sm:text-base text-on-surface-variant leading-relaxed">{esc(item["desc"])}</p>
                    <p class="font-mono text-xs text-on-surface-variant/85 pt-2 border-t border-white/10">{esc(item["stat_line"])}</p>
                </div>
                <div class="inline-flex items-center gap-2 font-mono text-xs uppercase tracking-wider font-bold fa-accent-{accent_hue_from_hex(item["accent"])}">
                    <span>{esc(cta_label)}</span>
                    <span class="material-symbols-outlined text-[16px] group-hover:translate-x-0.5 transition-transform" aria-hidden="true">arrow_forward</span>
                </div>
            </a>"""
        for item in league_items
    )

    from scripts import build_league_mode_pages

    league_mode_heading = (
        "PAQUETES DEDICADOS POR LIGA Y MODO" if is_es else "DEDICATED LEAGUE × MODE PACKS"
    )
    league_mode_cards = []
    for league_slug in build_league_mode_pages.FLAGSHIP_LEAGUES:
        lmeta = build_league_mode_pages.LEAGUE_META[league_slug]
        lname = lmeta["name_es"] if is_es else lmeta["name_en"]
        hub_href = lmeta["hub_es"] if is_es else lmeta["hub_en"]
        promoted_for_league = [
            m
            for m in build_league_mode_pages.PROMOTED_MODES
            if (league_slug, m["game_id"]) in build_league_mode_pages.PROMOTED_ROUTE_MAP
        ]
        mode_count_badge = (
            f"{len(promoted_for_league)} MODOS" if is_es else f"{len(promoted_for_league)} MODES"
        )
        mode_links_html = "\n".join(
            f'                    <li><a href="{build_league_mode_pages.PROMOTED_ROUTE_MAP[(league_slug, m["game_id"])]["es_path" if is_es else "en_path"]}" aria-label="{esc(m["name_es"] if is_es else m["name_en"])}, {esc(lname)}" class="inline-flex w-full items-center justify-between gap-2 min-h-[44px] px-3 py-2 rounded-lg bg-white/5 border border-white/10 hover:border-accent/40 text-xs font-mono text-on-background hover:text-accent transition-colors">'
            f"<span>{esc(m['name_es'] if is_es else m['name_en'])}</span>"
            f'<span class="material-symbols-outlined text-[14px]" aria-hidden="true">arrow_forward</span></a></li>'
            for m in promoted_for_league
        )
        league_mode_cards.append(
            f"""            <div class="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
                <div class="flex items-center justify-between gap-2">
                    <a href="{hub_href}" class="inline-flex items-center min-h-[44px] font-headline text-xl italic uppercase text-accent hover:underline">{esc(lname)}</a>
                    <span class="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">{mode_count_badge}</span>
                </div>
                <ul role="list" class="grid grid-cols-1 gap-2 list-none p-0 m-0">
{mode_links_html}
                </ul>
            </div>"""
        )
    league_mode_section_html = "\n".join(league_mode_cards)

    mode_pills_html = render_mode_pills_html(games, game_prefix, lang)

    from scripts import build_entity_hubs

    entity_clubs_grid = _render_entity_hub_cards(
        build_entity_hubs.CLUB_HUB_CONFIGS, is_es, "fa-accent-cyan"
    )
    entity_nations_grid = _render_entity_hub_cards(
        build_entity_hubs.NATION_HUB_CONFIGS, is_es, "fa-accent-amber"
    )
    var_pillar_href = (
        GUIDE_ROUTES["football_trivia_mistakes"]["es_path"]
        if is_es
        else GUIDE_ROUTES["football_trivia_mistakes"]["en_path"]
    )
    var_pillar_lbl = "Errores y Trampas VAR" if is_es else "Trivia Mistakes & VAR Traps"

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <span class="text-accent font-semibold">{esc(crumb_label)}</span>
            </nav>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{esc(subtitle)}</p>
        </section>

        <section class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
{league_cards_html}
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(league_mode_heading)}</h2>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
{league_mode_section_html}
            </div>
        </section>

        <section class="space-y-4">
            <div class="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant">{f"HUBS DE CLUBES GLOBALES ({len(build_entity_hubs.CLUB_HUB_CONFIGS)})" if is_es else f"GLOBAL CLUB TRIVIA HUBS ({len(build_entity_hubs.CLUB_HUB_CONFIGS)})"}</h2>
                <a href="{"/es/clubes/" if is_es else "/clubs/"}" class="inline-flex items-center min-h-[44px] font-mono text-xs text-accent hover:underline">{"Ver directorio completo →" if is_es else "View full directory →"}</a>
            </div>
            <div class="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-4 gap-3">
                {entity_clubs_grid}
            </div>
        </section>

        <section class="space-y-4">
            <div class="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant">{f"SELECCIONES MUNDIALISTAS ({len(build_entity_hubs.NATION_HUB_CONFIGS)})" if is_es else f"WORLD CUP NATION HUBS ({len(build_entity_hubs.NATION_HUB_CONFIGS)})"}</h2>
                <a href="{"/es/selecciones/" if is_es else "/nations/"}" class="inline-flex items-center min-h-[44px] font-mono text-xs text-accent hover:underline">{"Ver las 16 selecciones →" if is_es else "View all 16 nations →"}</a>
            </div>
            <div class="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-4 gap-3">
                {entity_nations_grid}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(modes_heading)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{mode_pills_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{esc(hubs_heading)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <a href="{"/es/premios/balon-de-oro/" if is_es else "/awards/ballon-dor/"}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-amber">{"Ganadores del Balón de Oro" if is_es else "Ballon d'Or Winners Hub"}</span>
                    <span class="material-symbols-outlined fa-accent-amber text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="{guides_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-cyan transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-cyan">{esc(guides_lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-cyan text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="{trivia_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-purple transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-purple">{esc(trivia_lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-purple text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="{answers_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 fa-accent-hover-emerald transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-emerald">{esc(answers_lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-emerald text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="{var_pillar_href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-amber">{esc(var_pillar_lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-amber text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
            </div>
        </section>"""

    return render_hub_page_shell(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path="/pt/ligas/",
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="website",
    )


def write_page(root_dir, url_path, html_content):
    rel_dir = url_path.strip("/")
    out_dir = os.path.join(root_dir, rel_dir)
    os.makedirs(out_dir, exist_ok=True)
    out_file = os.path.join(out_dir, "index.html")
    with open(out_file, "w", encoding="utf-8") as f:
        f.write(html_content)
    return out_file


def write_manifest_page(root_dir, url_path, render_fn, build_date=None):
    """
    Renders a non-daily static page with a content-hash-backed lastmod date from
    data/lastmod_manifest.json so routine daily builds do not inflate dateModified.
    """
    fallback_date = resolve_date_modified(build_date)
    hint_date = get_manifest_lastmod(url_path, root_dir=root_dir, fallback_date=fallback_date)
    html_out = render_fn(hint_date)
    resolved_date = resolve_manifest_lastmod(
        url_path,
        html_content=html_out,
        build_date=fallback_date,
        root_dir=root_dir,
    )
    if resolved_date != hint_date:
        html_out = render_fn(resolved_date)
    return write_page(root_dir, url_path, html_out)


LATAM_LEAGUE_CONFIGS = [
    {
        "slug": "brasileirao",
        "competition_id": "BRA1",
        "en_path": "/leagues/brasileirao/",
        "es_path": "/es/ligas/brasileirao/",
        "pt_path": "/pt/ligas/brasileirao/",
        "transfer_clubs": ["Flamengo", "Palmeiras", "Botafogo"],
        "featured_entity_links": {
            "en": [
                ("/clubs/flamengo/", "Flamengo Hub"),
                ("/clubs/palmeiras/", "Palmeiras Hub"),
                ("/nations/brazil/", "Brazil National Team"),
                ("/leagues/copa-libertadores/", "Copa Libertadores Hub"),
            ],
            "es": [
                ("/es/clubes/flamengo/", "Hub de Flamengo"),
                ("/es/clubes/palmeiras/", "Hub de Palmeiras"),
                ("/es/selecciones/brasil/", "Selección de Brasil"),
                ("/es/ligas/copa-libertadores/", "Hub de Copa Libertadores"),
            ],
            "pt": [
                ("/pt/clubes/flamengo/", "Hub do Flamengo"),
                ("/pt/clubes/palmeiras/", "Hub do Palmeiras"),
                ("/pt/selecoes/brasil/", "Seleção Brasileira"),
                ("/pt/ligas/copa-libertadores/", "Hub da Copa Libertadores"),
            ],
        },
        "name_en": "Brasileirão Série A",
        "name_es": "Brasileirão Série A",
        "name_pt": "Brasileirão Série A",
        "title_en": "Brasileirão Série A Football Trivia & Quizzes | Playmaker",
        "title_es": "Juegos de Trivia del Brasileirão Série A Gratis | Playmaker",
        "title_pt": "Jogos de Trivia do Brasileirão Série A Grátis | Playmaker",
        "desc_en": (
            "Play free Brasileirão Série A football trivia backed by Transfermarkt data: "
            "Flamengo, Palmeiras & Botafogo signings, verified clubs, and daily quizzes."
        ),
        "desc_es": (
            "Juega gratis a trivia del Brasileirão Série A con datos de Transfermarkt: "
            "fichajes récord de Flamengo, Palmeiras y Botafogo y retos diarios."
        ),
        "desc_pt": (
            "Jogue grátis trivia do Brasileirão Série A com dados do Transfermarkt: "
            "contratações recordes de Flamengo, Palmeiras e Botafogo e jogos diários."
        ),
        "hero_sub_en": (
            "Explore Brazil's top flight through verified Transfermarkt club signings, career profiles, "
            "and instant-play daily football trivia. Zero sign-up required."
        ),
        "hero_sub_es": (
            "Explora la máxima categoría brasileña con fichajes verificados de Transfermarkt, perfiles "
            "de carrera y retos diarios instantáneos de trivia de fútbol. Sin registro."
        ),
        "hero_sub_pt": (
            "Explore a elite do futebol brasileiro com contratações verificadas do Transfermarkt, "
            "perfis de carreira e desafios diários instantâneos. Sem cadastro."
        ),
        "editorial_en": [
            (
                "Why Brasileirão Série A Knowledge Gives You an Edge in Daily Trivia",
                "Brazil's Série A is both South America's deepest domestic league and the world's premier "
                "launchpad for elite football talent. Across Playmaker's verified Transfermarkt league "
                "membership index (updated through June 2026), our BRA1 dataset tracks {club_count} verified "
                "Brazilian clubs and {player_count} catalogued players spanning modern Série A stars, Copa "
                "Libertadores champions, and FIFA World Cup icons. Knowing which Brazilian clubs completed "
                "headline permanent arrivals—led in our verified transfer ledger by {top_transfer_player} "
                "({top_transfer_fee} to {top_transfer_club}, {top_transfer_year}) alongside marquee deals such "
                "as Vitor Roque (€25.5M) and Jhon Arias (€25M) at Palmeiras or Thiago Almada (€24.1M) and "
                "Danilo (€23M) at Botafogo—unlocks fast wins across our seven dedicated Brasileirão league "
                "packs. Whether you are climbing five escalating fee clues in Club Connect, ordering ten "
                "record signings in Top Transfers, or comparing career totals in More or Less, grounding your "
                "guesses in real Transfermarkt numbers separates confident daily streaks from guesswork and "
                "keeps your five lives intact through tougher late-board prompts.",
            ),
            (
                "Transfermarkt Verification Across Flamengo, Palmeiras, Botafogo & Beyond",
                "Every transfer fee, career appearance count, and club membership displayed on this "
                "Brasileirão Série A hub comes directly from Playmaker's verified Transfermarkt snapshots "
                "(updated through June 2026, standardized into Euros, and excluding temporary loan spells or "
                "free transfers). Over the last several transfer windows, Brazilian clubs have reshaped the "
                "South American market with multi-million-euro permanent investments spearheaded by Flamengo, "
                "Palmeiras, and Botafogo alongside traditional giants including Atlético-MG, Fluminense, "
                "Cruzeiro, Grêmio, Internacional, São Paulo, and Santos. Because Brazilian media often "
                "report headline fees in Reais while Transfermarkt logs historical Euro equivalents, "
                "reviewing the verified transfer ledger above before the 00:00 UTC daily reset helps you "
                "anchor exact Euro ceilings, arrival years, and selling clubs under pressure. That preparation "
                "pays off immediately on both our Brasileirão Top Transfers boards and our five-clue "
                "Brasileirão Club Connect ladders, where recognizing whether a €20M+ signing landed at "
                "Flamengo, Palmeiras, or Botafogo eliminates wrong guesses in seconds.",
            ),
            (
                "The Brazil-to-Europe Talent Pipeline in Career-Path Trivia Modes",
                "Brasileirão Série A graduates anchor an extraordinary share of European top-five league "
                "puzzles across Playmaker. Standout figures in our verified BRA1 career index—including "
                "Neymar (Santos, 445 goals in 740 appearances), Rodrygo (Real Madrid, 95 goals in 405 "
                "appearances), Luis Suárez (Barcelona, 578 goals in 988 appearances), Alisson (Liverpool, "
                "572 appearances), and Bruno Guimarães (Newcastle United, 416 appearances)—bridge Brazilian "
                "domestic football with La Liga, the Premier League, Serie A, and Ligue 1. Tracing those "
                "exact club hops gives you an immediate advantage in our dedicated Brasileirão Transfer "
                "Destination pack (29 verified club-to-club moves) and Brasileirão Player Chain pack (30 "
                "verified multi-club trails). When a chain opens with Santos, Flamengo, Palmeiras, São Paulo, "
                "or Internacional, naming a well-traveled Brazilian international as a bridge player safely "
                "unlocks nationality and position hints without wasting lives, letting you deduce the final "
                "target in fewer steps and protect your daily arcade streak.",
            ),
            (
                "How to Use This Hub's Tables & 15-Question Quiz to Build Your Streak",
                "Start at the top of this page to launch any of Playmaker's seven canonical Brasileirão "
                "league-mode pages—Club Connect, Top Transfers, Player Chain, Transfer Destination, "
                "Teammates, Anyone But, and More or Less—directly in your browser with zero sign-up, either "
                "Solo or in 2-Player Pass & Play on the same device. Each league-mode pack maintains its own "
                "local browser progress so you can practice all 121 verified Brasileirão puzzles without "
                "disturbing your global daily streak. After finishing a session, scroll down to study the "
                "{club_count} verified BRA1 clubs, the permanent transfer fee leaderboard in Euros, and the "
                "career appearance and goal totals of our {player_count}-player index. Finish by testing your "
                "memory in the interactive 15-question Brasileirão quiz below, where every question, answer "
                "choice, and explanation is deterministically generated from verified Transfermarkt tables "
                "so every practice round reinforces exact fees, clubs, and nationalities.",
            ),
            (
                "Zero-Sign-Up Daily Arcade & Built-In VAR Record Verification",
                "Every daily puzzle across Playmaker's 12 global arcade modes resets simultaneously at "
                "00:00 UTC (21:00 Brasília time), storing your streaks, win percentages, and solved pack "
                "boards privately in browser localStorage with no account creation or app download required. "
                "Whenever an open-answer trivia board rejects a Brasileirão player you believe satisfies the "
                "prompt, click Consult VAR to inspect that player's official Transfermarkt career record on "
                "the spot and verify club spells, transfer years, or appearances transparently. From this "
                "Brasileirão Série A hub, you can also navigate straight into our Copa Libertadores hub to "
                "compare Brazilian spending against River Plate and CONMEBOL rivals, or open our dedicated "
                "Brazil National Team, Flamengo, and Palmeiras entity hubs to drill deeper into verified "
                "South American club rosters, transfer ledgers, and career stat benchmarks before tackling "
                "today's global leaderboard or challenging friends in a Private Friend League with a "
                "six-character invite code.",
            ),
            (
                "Mastering Brasileirão Série A Club & Nationality Crossovers",
                "Beyond headline transfer fees, Brasileirão Série A squads are packed with cross-border "
                "storylines that pay off across Playmaker's open-answer and comparative modes. Uruguayan, "
                "Argentine, Colombian, and Chilean internationals regularly share dressing rooms at "
                "Flamengo, Palmeiras, Botafogo, São Paulo, and Atlético-MG alongside Brazilian academy "
                "graduates who later headline clubs in England, Spain, Italy, and France. Tracking those "
                "dual-continent careers helps you uncover low-rarity picks in our Brasileirão Anyone But "
                "pack (22 prompts), connect shared dressing-room partners in Brasileirão Teammates, and "
                "calibrate market-value or career-stat comparisons in Brasileirão More or Less (30 rounds). "
                "Bookmark this Brasileirão Série A hub, review the verified Transfermarkt club directory "
                "and signing ledger before each daily reset, and revisit the 15-question interactive quiz "
                "below whenever you want fast, fact-checked practice that sharpens both solo accuracy and "
                "2-Player Pass & Play head-to-head results across every verified BRA1 mode and daily reset.",
            ),
        ],
        "editorial_es": [
            (
                "Por qué dominar el Brasileirão Série A te da ventaja en la trivia diaria",
                "La Série A de Brasil es la liga doméstica más profunda de Sudamérica y el mayor "
                "semillero de estrellas del fútbol mundial. En el índice verificado de Transfermarkt de "
                "Playmaker (actualizado hasta junio de 2026), nuestra base BRA1 reúne {club_count} clubes "
                "brasileños verificados y {player_count} futbolistas catalogados que abarcan figuras "
                "actuales, campeones de Copa Libertadores y leyendas mundialistas. Recordar qué clubes "
                "brasileños cerraron los grandes fichajes definitivos—encabezados en nuestro archivo por "
                "{top_transfer_player} ({top_transfer_fee} a {top_transfer_club}, {top_transfer_year}) "
                "junto a operaciones como Vitor Roque (€25.5M) y Jhon Arias (€25M) en Palmeiras o Thiago "
                "Almada (€24.1M) y Danilo (€23M) en Botafogo—te da ventaja directa en los siete packs "
                "dedicados del Brasileirão. Tanto al descifrar cinco pistas crecientes en Conexión de "
                "Clubes como al ordenar diez compras récord en Top Fichajes o comparar carreras en Más o "
                "Menos, apoyarte en datos verificados de Transfermarkt protege tu racha diaria y evita "
                "errores costosos en las rondas finales.",
            ),
            (
                "Datos verificados de Transfermarkt para Flamengo, Palmeiras y Botafogo",
                "Cada cifra de traspaso, total de partidos disputados y perfil de carrera publicado en "
                "este hub del Brasileirão Série A procede directamente de los registros verificados de "
                "Transfermarkt en Playmaker (actualizados hasta junio de 2026, expresados en euros y "
                "excluyendo cesiones temporales o llegadas libres). En los últimos mercados, Flamengo, "
                "Palmeiras y Botafogo han transformado la escala financiera del fútbol sudamericano con "
                "incorporaciones definitivas millonarias junto a históricos como Atlético-MG, Fluminense, "
                "Cruzeiro, Grêmio, Internacional, São Paulo y Santos. Como la prensa brasileña suele "
                "publicar los traspasos en reales mientras Transfermarkt estandariza cada operación en "
                "euros históricos, consultar la tabla verificada arriba antes del reinicio diario de las "
                "00:00 UTC te ayuda a memorizar clubes compradores, años exactos y techos económicos para "
                "dominar los tableros de Top Fichajes y Conexión de Clubes del Brasileirão sin dudar "
                "entre los grandes compradores brasileños cuando bajan las pistas de importe.",
            ),
            (
                "El puente entre el Brasileirão y las cinco grandes ligas europeas",
                "Los futbolistas formados o consolidados en el Brasileirão Série A aparecen a diario en "
                "los retos de ligas europeas de Playmaker. Figuras destacadas del índice verificado BRA1—"
                "como Neymar (Santos, 445 goles en 740 partidos), Rodrygo (Real Madrid, 95 goles en 405 "
                "partidos), Luis Suárez (Barcelona, 578 goles en 988 partidos), Alisson (Liverpool, 572 "
                "partidos) y Bruno Guimarães (Newcastle United, 416 partidos)—conectan la Série A con "
                "LaLiga, la Premier League, la Serie A italiana y la Ligue 1. Dominar esos saltos de club "
                "resulta decisivo en nuestros packs dedicados de Destino de Fichaje (29 movimientos "
                "verificados) y Cadena de Jugadores del Brasileirão (30 trayectorias verificadas). Cuando "
                "una cadena arranca en Santos, Flamengo, Palmeiras, São Paulo o Internacional, nombrar un "
                "internacional brasileño con paso por varios clubes abre bandera y posición sin arriesgar "
                "tus vidas disponibles y te acerca a la respuesta exacta.",
            ),
            (
                "Cómo aprovechar las tablas verificadas y el quiz interactivo de 15 preguntas",
                "En la parte superior puedes abrir al instante cualquiera de las siete páginas canónicas "
                "de modo del Brasileirão—Conexión de Clubes, Top Fichajes, Cadena de Jugadores, Destino "
                "de Fichaje, Compañeros, Cualquiera Menos y Más o Menos—en tu navegador sin registro, "
                "tanto en modo Solo como en 2P Pasa y Juega en el mismo dispositivo. Cada pack de liga "
                "guarda su avance de forma independiente en el navegador para que puedas completar los 121 "
                "retos verificados del Brasileirão sin alterar tu racha diaria global. Después de jugar, "
                "explora los {club_count} clubes verificados del índice BRA1, las mayores contrataciones "
                "en euros y las marcas de carrera dentro de los {player_count} futbolistas catalogados. "
                "Por último, pon a prueba tu memoria con el quiz interactivo de 15 preguntas del "
                "Brasileirão más abajo, generado de forma determinista desde datos oficiales de "
                "Transfermarkt con explicaciones claras tras cada respuesta.",
            ),
            (
                "Arcade diario gratuito, reinicio a las 00:00 UTC y revisión automática del VAR",
                "Todos los tableros diarios de los 14 modos globales de Playmaker se renuevan a la vez a "
                "las 00:00 UTC, guardando tus rachas, porcentajes de victoria y packs completados de forma "
                "local y privada en el navegador sin pedir cuenta ni descarga. Si en un modo de respuesta "
                "abierta crees que un jugador del Brasileirão cumple el criterio oficial, utiliza Consultar "
                "VAR para comprobar su historial verificado en Transfermarkt al instante y revisar clubes, "
                "años de fichaje o presencias oficiales con total transparencia. Desde este hub del "
                "Brasileirão Série A también puedes saltar directamente al hub de la Copa Libertadores para "
                "comparar la inversión brasileña con River Plate y otros rivales de CONMEBOL, o visitar los "
                "hubs de la Selección de Brasil, Flamengo y Palmeiras para profundizar en sus plantillas y "
                "fichajes históricos antes de competir en la clasificación global.",
            ),
            (
                "Cruces de clubes y nacionalidades del Brasileirão para sumar puntos extra",
                "Más allá de los traspasos récord, los clubes del Brasileirão Série A concentran historias "
                "internacionales muy valiosas en los modos de respuesta abierta y comparación de Playmaker. "
                "Futbolistas uruguayos, argentinos, colombianos y chilenos comparten vestuario en Flamengo, "
                "Palmeiras, Botafogo, São Paulo y Atlético-MG con canteranos brasileños que luego brillan "
                "en Premier League, LaLiga, Serie A y Ligue 1. Recordar esas carreras entre Sudamérica y "
                "Europa te ayuda a encontrar respuestas de baja rareza en Cualquiera Menos del Brasileirão "
                "(22 retos verificados), enlazar compañeros de vestuario en Compañeros del Brasileirão y "
                "afinar comparaciones estadísticas en Más o Menos (30 rondas). Guarda este hub del "
                "Brasileirão Série A en favoritos, repasa las tablas verificadas antes del reinicio diario "
                "y entrena cuando quieras con el quiz interactivo de 15 preguntas para mejorar tus duelos "
                "individuales y partidas locales para 2 jugadores en todos los modos del Brasileirão.",
            ),
        ],
        "editorial_pt": [
            (
                "Por que dominar o Brasileirão Série A faz diferença na trivia diária",
                "A Série A do Campeonato Brasileiro reúne clubes gigantes, rivalidades centenárias e o "
                "maior celeiro de craques do futebol mundial. No índice verificado do Transfermarkt no "
                "Playmaker (atualizado até junho de 2026), nossa base BRA1 acompanha {club_count} clubes "
                "brasileiros verificados e {player_count} jogadores catalogados entre estrelas atuais, "
                "campeões da Libertadores e ídolos da Seleção Brasileira. Lembrar quais clubes brasileiros "
                "fecharam as maiores contratações definitivas—lideradas no nosso acervo por "
                "{top_transfer_player} ({top_transfer_fee} no {top_transfer_club}, {top_transfer_year}) "
                "ao lado de negócios como Vitor Roque (€25.5M) e Jhon Arias (€25M) no Palmeiras ou Thiago "
                "Almada (€24.1M) e Danilo (€23M) no Botafogo—garante vantagem imediata nos sete pacotes "
                "dedicados do Brasileirão. Seja escalando cinco pistas em Conexão de Clubes, ordenando dez "
                "compras recordes em Top Transferências ou comparando números em Mais ou Menos, jogar com "
                "dados verificados do Transfermarkt protege sua sequência diária e reduz erros nas rodadas "
                "mais difíceis.",
            ),
            (
                "Verificação Transfermarkt para Flamengo, Palmeiras, Botafogo e Gigantes da Série A",
                "Todos os valores de transferência, números de jogos e perfis de carreira desta página do "
                "Brasileirão Série A vêm diretamente das bases verificadas do Transfermarkt no Playmaker "
                "(atualizadas até junho de 2026, padronizadas em euros e sem empréstimos ou chegadas sem "
                "custo). Nas últimas janelas, Flamengo, Palmeiras e Botafogo elevaram o patamar financeiro "
                "do mercado sul-americano com compras definitivas milionárias ao lado de potências "
                "tradicionais como Atlético-MG, Fluminense, Cruzeiro, Grêmio, Internacional, São Paulo e "
                "Santos. Como o noticiário brasileiro costuma divulgar valores em reais enquanto o "
                "Transfermarkt registra cada transferência em euros históricos, consultar a tabela "
                "verificada acima antes do reinício diário às 00:00 UTC (21h de Brasília) facilita lembrar "
                "tetos financeiros, anos de chegada e clubes vendedores para gabaritar Top Transferências "
                "e Conexão de Clubes do Brasileirão com confiança mesmo sob pressão quando as pistas de "
                "valor em euros apontam para compras acima de €20M.",
            ),
            (
                "A Ponte entre o Brasileirão e a Europa nos Modos de Carreira",
                "Quem conhece bem o Brasileirão Série A ganha vantagem até nos desafios das cinco grandes "
                "ligas europeias do Playmaker. Craques presentes no índice verificado BRA1—como Neymar "
                "(Santos, 445 gols em 740 jogos), Rodrygo (Real Madrid, 95 gols em 405 jogos), Luis Suárez "
                "(Barcelona, 578 gols em 988 jogos), Alisson (Liverpool, 572 jogos) e Bruno Guimarães "
                "(Newcastle United, 416 jogos)—ligam o futebol brasileiro a La Liga, Premier League, Serie "
                "A italiana e Ligue 1. Recordar essas passagens em ordem cronológica destrava acertos "
                "rápidos nos nossos pacotes exclusivos de Destino da Transferência (29 negociações "
                "verificadas) e Cadeia de Jogadores do Brasileirão (30 trajetórias verificadas). Quando uma "
                "cadeia começa em Santos, Flamengo, Palmeiras, São Paulo ou Internacional, usar um jogador "
                "brasileiro rodado como ponte revela bandeira e posição sem desperdiçar vidas e acelera a "
                "descoberta do jogador misterioso em menos palpites.",
            ),
            (
                "Como Usar as Tabelas Verificadas e o Quiz de 15 Perguntas do Brasileirão",
                "Logo no topo da página você abre qualquer uma das sete páginas canônicas do Brasileirão—"
                "Conexão de Clubes, Top Transferências, Cadeia de Jogadores, Destino da Transferência, "
                "Companheiros, Qualquer Um Menos e Mais ou Menos—direto no navegador sem cadastro, no modo "
                "Solo ou em 2P Passar e Jogar no mesmo celular. Cada pacote de liga salva o progresso "
                "separadamente no navegador para que você conclua todos os 121 desafios verificados do "
                "Brasileirão sem interferir na sua sequência diária global. Depois de jogar, explore os "
                "{club_count} clubes verificados do índice BRA1, o ranking de contratações recordes em "
                "euros e as estatísticas dos {player_count} jogadores catalogados. Em seguida, desafie sua "
                "memória no quiz interativo de 15 perguntas do Brasileirão logo abaixo, com gabarito "
                "comentado gerado a partir de registros oficiais do Transfermarkt para fixar valores, "
                "clubes e nacionalidades antes do próximo reinício diário.",
            ),
            (
                "Arcade Diário Estilo Wordle de Futebol com Revisão do VAR",
                "Todos os 14 modos diários globais do Playmaker rodam 100% grátis no navegador, salvam sua "
                "sequência e seus pacotes resolvidos localmente com privacidade no aparelho e renovam "
                "juntos todos os dias às 00:00 UTC (21h no horário de Brasília), sem exigir login ou "
                "download. Se em um tabuleiro de resposta aberta você citar um jogador do Brasileirão que "
                "acredita cumprir o critério, clique em Consultar VAR para auditar o histórico verificado "
                "no Transfermarkt em segundos e conferir clubes, anos e partidas oficiais com total "
                "transparência. Aproveite também os links relacionados deste hub para visitar a Copa "
                "Libertadores e comparar os investimentos brasileiros com o River Plate, ou abrir os hubs "
                "dedicados da Seleção Brasileira, Flamengo e Palmeiras para continuar sua maratona antes de "
                "disputar a Classificação Global ou desafiar amigos em uma Liga Privada com código de "
                "seis caracteres e ranking diário atualizado.",
            ),
            (
                "Cruzamentos de Clubes e Nacionalidades da Série A para Acertos Raros",
                "Além das contratações recordes em euros, os elencos do Brasileirão Série A reúnem "
                "conexões internacionais valiosas para os modos de resposta aberta e comparação do "
                "Playmaker. Jogadores uruguaios, argentinos, colombianos e chilenos dividem vestiário em "
                "Flamengo, Palmeiras, Botafogo, São Paulo e Atlético-MG com revelações brasileiras que "
                "depois brilham na Premier League, La Liga, Serie A e Ligue 1. Lembrar essas trajetórias "
                "entre América do Sul e Europa ajuda a acertar opções raras em Qualquer Um Menos do "
                "Brasileirão (22 desafios verificados), conectar ex-colegas de elenco em Companheiros do "
                "Brasileirão e acertar comparações em Mais ou Menos (30 rodadas). Salve este hub do "
                "Brasileirão Série A nos favoritos, revise as tabelas verificadas antes do reinício diário "
                "e treine sempre que quiser no quiz interativo de 15 perguntas para aumentar sua precisão "
                "solo e nos duelos 2P Passar e Jogar em toda a Série A.",
            ),
        ],
        "faqs_en": [
            (
                "How many Brasileirão clubs and players are verified in Playmaker?",
                "Playmaker's verified BRA1 index tracks {club_count} Brasileirão Série A clubs and {player_count} Transfermarkt-verified catalog players.",
            ),
            (
                "What is the highest verified Brasileirão signing in Playmaker's transfer ledger?",
                "{top_transfer_player} headlines our tracked Brasileirão club signings at {top_transfer_fee} for {top_transfer_club} ({top_transfer_year}), normalized to Euros and excluding loans.",
            ),
            (
                "Do I need an account to play Playmaker's Brasileirão trivia modes?",
                "No. All daily football trivia modes launch instantly in your browser with zero sign-up and reset every day at 00:00 UTC.",
            ),
            (
                "Does this Brasileirão hub include an interactive competition quiz?",
                "Yes. Scroll below the verified Transfermarkt tables to play the 15-question Brasileirão Série A quiz with instant explanations and a static Q&A reference.",
            ),
            (
                "Can I play Brasileirão trivia with a friend on the same phone or laptop?",
                "Yes. Switch the mode toggle above the game cards to 2P Pass & Play to alternate turns on one device with automatic series scoring.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántos clubes y jugadores del Brasileirão están verificados en Playmaker?",
                "El índice verificado BRA1 de Playmaker incluye {club_count} clubes del Brasileirão Série A y {player_count} futbolistas verificados en Transfermarkt.",
            ),
            (
                "¿Cuál es el fichaje más caro del Brasileirão en el archivo de Playmaker?",
                "{top_transfer_player} encabeza los fichajes rastreados del Brasileirão con {top_transfer_fee} para {top_transfer_club} ({top_transfer_year}), en euros y sin cesiones.",
            ),
            (
                "¿Necesito registrarme para jugar?",
                "No. Todos los modos diarios de Playmaker son gratuitos, sin registro y se renuevan cada día a las 00:00 UTC.",
            ),
            (
                "¿Este hub del Brasileirão incluye un quiz interactivo verificado?",
                "Sí. Debajo de las tablas verificadas de Transfermarkt puedes jugar el quiz interactivo de 15 preguntas del Brasileirão con explicaciones inmediatas.",
            ),
            (
                "¿Puedo jugar trivia del Brasileirão con un amigo en el mismo dispositivo?",
                "Sí. Activa el selector 2P Pasa y Juega encima de las tarjetas para turnarte en el mismo móvil o portátil con marcador automático.",
            ),
        ],
        "faqs_pt": [
            (
                "Quantos clubes e jogadores do Brasileirão estão verificados no Playmaker?",
                "O índice verificado BRA1 do Playmaker reúne {club_count} clubes do Brasileirão Série A e {player_count} jogadores verificados no Transfermarkt.",
            ),
            (
                "Qual é a contratação mais cara do Brasileirão no acervo do Playmaker?",
                "{top_transfer_player} lidera as contratações rastreadas do Brasileirão com {top_transfer_fee} pelo {top_transfer_club} ({top_transfer_year}), em euros e sem empréstimos.",
            ),
            (
                "Preciso criar conta para jogar os desafios diários?",
                "Não. Todos os modos do Playmaker abrem instantaneamente no navegador, sem cadastro, com novos desafios todos os dias às 00:00 UTC.",
            ),
            (
                "Este hub do Brasileirão inclui um quiz interativo com dados verificados?",
                "Sim. Logo abaixo das tabelas do Transfermarkt você pode jogar o quiz interativo de 15 perguntas do Brasileirão Série A com explicações verificadas a cada resposta.",
            ),
            (
                "Posso jogar trivia do Brasileirão em 2 jogadores no mesmo celular?",
                "Sim. Basta selecionar 2P Passar e Jogar acima dos cards de desafios para alternar turnos com um amigo no mesmo aparelho.",
            ),
        ],
    },
    {
        "slug": "copa-libertadores",
        "competition_id": "CLI",
        "en_path": "/leagues/copa-libertadores/",
        "es_path": "/es/ligas/copa-libertadores/",
        "pt_path": "/pt/ligas/copa-libertadores/",
        "transfer_clubs": ["Flamengo", "Palmeiras", "Botafogo", "River Plate"],
        "featured_entity_links": {
            "en": [
                ("/leagues/brasileirao/", "Brasileirão Série A Hub"),
                ("/clubs/flamengo/", "Flamengo Hub"),
                ("/clubs/palmeiras/", "Palmeiras Hub"),
                ("/nations/brazil/", "Brazil National Team"),
                ("/nations/argentina/", "Argentina National Team"),
            ],
            "es": [
                ("/es/ligas/brasileirao/", "Hub del Brasileirão"),
                ("/es/clubes/flamengo/", "Hub de Flamengo"),
                ("/es/clubes/palmeiras/", "Hub de Palmeiras"),
                ("/es/selecciones/brasil/", "Selección de Brasil"),
                ("/es/selecciones/argentina/", "Selección de Argentina"),
            ],
            "pt": [
                ("/pt/ligas/brasileirao/", "Hub do Brasileirão"),
                ("/pt/clubes/flamengo/", "Hub do Flamengo"),
                ("/pt/clubes/palmeiras/", "Hub do Palmeiras"),
                ("/pt/selecoes/brasil/", "Seleção Brasileira"),
            ],
        },
        "name_en": "Copa Libertadores",
        "name_es": "Copa Libertadores",
        "name_pt": "Copa Libertadores",
        "title_en": "Copa Libertadores Football Trivia & Quizzes | Playmaker",
        "title_es": "Juegos de Trivia de la Copa Libertadores Gratis | Playmaker",
        "title_pt": "Jogos de Trivia da Copa Libertadores Grátis | Playmaker",
        "desc_en": (
            "Play free Copa Libertadores football trivia backed by Transfermarkt data: "
            "South American giants, record club signings, and daily quizzes."
        ),
        "desc_es": (
            "Juega gratis a trivia de la Copa Libertadores con datos de Transfermarkt: "
            "gigantes sudamericanos y fichajes de Flamengo, Palmeiras y River Plate."
        ),
        "desc_pt": (
            "Jogue grátis trivia da Copa Libertadores com dados do Transfermarkt: "
            "gigantes sul-americanos, contratações recordes e jogos diários sem cadastro."
        ),
        "hero_sub_en": (
            "Test your South American football memory with verified Transfermarkt Copa Libertadores "
            "club signings, career profiles, and instant-play daily trivia. No sign-up required."
        ),
        "hero_sub_es": (
            "Pon a prueba tu memoria del fútbol sudamericano con fichajes verificados de la Copa "
            "Libertadores en Transfermarkt, perfiles históricos y trivia diaria sin registro."
        ),
        "hero_sub_pt": (
            "Teste sua memória do futebol sul-americano com contratações verificadas da Copa "
            "Libertadores no Transfermarkt, perfis históricos e trivia diária sem cadastro."
        ),
        "editorial_en": [
            (
                "South America's Premier Continental Stage in Verified Transfermarkt Data",
                "The Copa Libertadores unites Brazil, Argentina, Uruguay, Colombia, Chile, Paraguay, "
                "and the rest of CONMEBOL in football's fiercest continental club competition. Playmaker's "
                "verified CLI membership index (updated through June 2026) tracks {club_count} South "
                "American clubs and {player_count} catalogued Transfermarkt players across historic "
                "champions and modern contenders. In our verified transfer ledger, {top_transfer_player} "
                "({top_transfer_fee} to {top_transfer_club}, {top_transfer_year}) tops the tracked "
                "Libertadores buyers spanning Flamengo, Palmeiras, Botafogo, and River Plate, with every "
                "fee standardized into Euros and excluding temporary loans or free moves. Comparing "
                "Brazil's €23M–€42M ceiling (Vitor Roque, Jhon Arias, Thiago Almada, Danilo) against "
                "River Plate's €12.6M benchmark (Kevin Castaño, 2025) immediately sharpens your instincts "
                "in our dedicated Copa Libertadores Top Transfers and Club Connect packs, letting you "
                "separate record Brazilian outlays from Argentine permanent signings without burning "
                "early lives on misremembered fees or confusing domestic currency headlines with official "
                "Transfermarkt Euro valuations.",
            ),
            (
                "How Libertadores Rivalries Power Your Daily Playmaker Streaks",
                "Players who lift the Copa Libertadores routinely bridge South America's biggest clubs "
                "and Europe's top five leagues, making continental knowledge one of the highest-value "
                "skills across Playmaker. Memorizing those corridors—whether a Brazilian forward stepping "
                "from Flamengo, Palmeiras, or Santos into La Liga, or an Argentine or Uruguayan star "
                "graduating from River Plate, Boca Juniors, Peñarol, or Nacional into the Premier League—"
                "unlocks fast solves across our seven dedicated Copa Libertadores league packs (177 "
                "verified puzzles total). Our CLI standout index highlights verified career totals for "
                "global icons including Neymar (445 goals in 740 appearances), Federico Valverde (Real "
                "Madrid, 479 appearances), Rodrygo (405 appearances), Julián Alvarez (146 goals in 377 "
                "appearances), and Alexis Mac Allister (414 appearances), giving you concrete anchors for "
                "Transfer Destination (47 moves), Player Chain (43 chains), and More or Less (30 rounds) "
                "whenever continental stars appear in daily or league-scoped prompts.",
            ),
            (
                "Verified Coverage Across 32 CONMEBOL Clubs & 405 Players",
                "Unlike generic quiz lists built on unverified trivia claims, every club badge, permanent "
                "transfer fee, and career appearance count on this Copa Libertadores hub is pulled directly "
                "from Playmaker's verified CLI dataset ({club_count} clubs and {player_count} players "
                "updated through June 2026). That breadth spans Brazilian powerhouses such as Flamengo, "
                "Palmeiras, Botafogo, Fluminense, Atlético-MG, Cruzeiro, Grêmio, Internacional, and São "
                "Paulo, Argentine titans River Plate and Boca Juniors alongside Racing and Estudiantes, and "
                "historic continental champions including Atlético Nacional, Colo-Colo, Peñarol, and "
                "Nacional. Having all {club_count} verified CONMEBOL clubs organized in one searchable "
                "reference above lets you spot feeder-club patterns before launching Copa Libertadores "
                "Anyone But (45 verified prompts) or Teammates, reducing risky guesses when you are down "
                "to your final lives and helping you lock in consistent high-accuracy finishes across all "
                "seven continental packs without relying on unverified memory or guesswork when every "
                "life counts.",
            ),
            (
                "Play Instant-Launch Modes & Test Your Recall in the 15-Question Quiz",
                "Above the fold, you can jump straight into any of Playmaker's seven canonical Copa "
                "Libertadores league-mode pages—Club Connect, Top Transfers, Player Chain, Transfer "
                "Destination, Teammates, Anyone But, and More or Less—in Solo mode or 2-Player Pass & "
                "Play with zero account creation. Every dedicated Libertadores mode saves its progress "
                "separately in browser localStorage so you can sweep all 177 continental puzzles at your "
                "own pace without risking your daily global streak. Below the verified transfer ledger "
                "and career tables, challenge yourself with our deterministic 15-question Copa Libertadores "
                "quiz: every multiple-choice prompt tests real Transfermarkt signing fees, destination "
                "clubs, primary career clubs, and FIFA nationalities drawn straight from our CLI dataset, "
                "paired with immediate fact-checked explanations after every single pick so every practice "
                "session builds durable memory for future daily resets, private leagues, and head-to-head "
                "challenges across every verified Copa Libertadores trivia pack.",
            ),
            (
                "Daily 00:00 UTC Reset, Built-In VAR Audit & Connected LatAm Hubs",
                "All 14 daily Playmaker arcade games reset together at 00:00 UTC and keep your personal "
                "streaks, win counts, and solved league packs stored privately in your browser without "
                "requiring registration or downloads. Whenever an open-answer board raises a debate about "
                "a South American footballer's club history or eligibility, click Consult VAR to audit "
                "that player's verified Transfermarkt record in real time and confirm exact club spells, "
                "transfer dates, or appearances transparently. From this Copa Libertadores hub, you can "
                "also use the related links to jump directly into our Brasileirão Série A hub, our "
                "dedicated Flamengo and Palmeiras club hubs, or the Brazil and Argentina national team "
                "hubs—building a complete South American study loop that strengthens both solo streaks "
                "and head-to-head match play across Playmaker's global daily arcade, continental packs, "
                "and weekly friend leaderboards every single day of the football calendar.",
            ),
            (
                "Why CONMEBOL Transfer & Career History Unlocks Rare Grid Answers",
                "Across Playmaker's daily and league-scoped modes, South American club histories "
                "consistently unlock the toughest and lowest-rarity squares. Many FIFA World Cup winners "
                "and UEFA Champions League stars launched their senior careers in the Copa Libertadores "
                "before crossing the Atlantic—or returned to Flamengo, Palmeiras, Botafogo, River Plate, "
                "or Boca Juniors after a decade in the Premier League, La Liga, or Serie A. Studying the "
                "verified top-signing table and standout career totals above trains you to connect clubs, "
                "permanent Euro fees, and CONMEBOL nationalities rapidly across Transfer Destination, "
                "Player Chain, Teammates, Club Connect, and Anyone But. Pairing Argentine, Brazilian, "
                "Uruguayan, and Colombian career routes gives you safe bridge players early in each board "
                "and low-rarity finishes when it counts, turning deep continental knowledge into higher "
                "daily leaderboard scores, rarer community pick badges, and longer verified winning streaks "
                "across every Playmaker football trivia mode.",
            ),
            (
                "Compete With Friends in 2-Player Pass & Play & Private Leagues",
                "South American football rivalries are built for head-to-head debate, and every Copa "
                "Libertadores mode on Playmaker supports fast social competition without sign-up friction. "
                "Toggle 2P Pass & Play above the challenge cards to alternate turns on the same phone or "
                "laptop with customizable life counts, optional turn timers, and automatic series scoring "
                "across Club Connect, Top Transfers, Player Chain, Transfer Destination, Teammates, Anyone "
                "But, and More or Less. For ongoing group rivalries, open a zero-sign-up Private Friend "
                "League using a 6-character invite code so friends can compare daily and weekly scores "
                "across all 12 Playmaker modes. Bookmark this Copa Libertadores hub to review the verified "
                "Transfermarkt tables and 15-question quiz before your next head-to-head showdown, or share "
                "an Open Challenge link to see who knows CONMEBOL transfer history, squads, and club "
                "records best across South America and Europe every single day.",
            ),
        ],
        "editorial_es": [
            (
                "La gran competición sudamericana con registros verificados de Transfermarkt",
                "La Copa Libertadores reúne a los gigantes de Brasil, Argentina, Uruguay, Colombia, Chile, "
                "Paraguay y toda la CONMEBOL en el torneo de clubes más apasionante de América. El índice "
                "verificado CLI de Playmaker (actualizado hasta junio de 2026) cubre {club_count} clubes "
                "sudamericanos y {player_count} futbolistas catalogados entre campeones históricos y "
                "aspirantes modernos. En nuestro archivo verificado de traspasos, {top_transfer_player} "
                "({top_transfer_fee} a {top_transfer_club}, {top_transfer_year}) encabeza las operaciones "
                "rastreadas de Flamengo, Palmeiras, Botafogo y River Plate, expresadas en euros y sin "
                "cesiones ni agentes libres. Contrastar el techo brasileño de €23M a €42M (Vitor Roque, "
                "Jhon Arias, Thiago Almada y Danilo) frente a la referencia de River Plate (€12.6M por "
                "Kevin Castaño en 2025) te da ventaja inmediata en Top Fichajes y Conexión de Clubes de "
                "la Copa Libertadores, permitiéndote distinguir rápidamente las compras récord de Brasil "
                "frente a las de Argentina sin gastar vidas en fallos evitables.",
            ),
            (
                "Cómo la historia de la Libertadores impulsa tu racha diaria en Playmaker",
                "Las figuras que brillan en la Copa Libertadores conectan habitualmente clubes históricos "
                "sudamericanos con las cinco grandes ligas europeas, convirtiendo la memoria continental "
                "en una ventaja decisiva en Playmaker. Recordar esos saltos—desde River Plate, Boca "
                "Juniors, Flamengo, Palmeiras, Botafogo, Peñarol o Nacional hacia LaLiga, Premier League "
                "o Serie A—acelera tus aciertos en los siete packs dedicados de la Copa Libertadores (177 "
                "retos verificados en total). La tabla de figuras verificadas del índice CLI reúne marcas "
                "oficiales de estrellas como Neymar (445 goles en 740 partidos), Federico Valverde (Real "
                "Madrid, 479 partidos), Rodrygo (405 partidos), Julián Alvarez (146 goles en 377 partidos) "
                "y Alexis Mac Allister (414 partidos), ofreciéndote referencias exactas para Destino de "
                "Fichaje (47 movimientos), Cadena de Jugadores (43 cadenas) y Más o Menos (30 rondas) "
                "tanto en los packs continentales como en los retos diarios globales.",
            ),
            (
                "Cobertura verificada de 32 clubes sudamericanos y 405 futbolistas",
                "A diferencia de listados genéricos sin respaldo estadístico, cada cifra de traspaso, "
                "total de partidos disputados y marca goleadora de este hub de la Copa Libertadores "
                "proviene directamente del conjunto verificado CLI de Playmaker ({club_count} clubes y "
                "{player_count} jugadores actualizados hasta junio de 2026). La lista abarca potencias "
                "brasileñas como Flamengo, Palmeiras, Botafogo, Fluminense, Atlético-MG, Cruzeiro, Grêmio, "
                "Internacional y São Paulo, gigantes argentinos como River Plate, Boca Juniors, Racing y "
                "Estudiantes, además de campeones continentales históricos como Atlético Nacional, "
                "Colo-Colo, Peñarol y Nacional. Consultar los {club_count} clubes verificados arriba te "
                "permite detectar patrones de cantera y fichajes antes de abrir Cualquiera Menos de la "
                "Libertadores (45 retos verificados) o Compañeros, evitando errores innecesarios cuando te "
                "quedan pocas vidas y asegurando cierres consistentes en los siete packs continentales "
                "con datos comprobados de clubes, traspasos y trayectorias sudamericanas de Transfermarkt "
                "hasta junio de 2026.",
            ),
            (
                "Modos instantáneos arriba y quiz interactivo de 15 preguntas abajo",
                "En la parte superior puedes lanzar al instante cualquiera de las siete páginas canónicas "
                "de la Copa Libertadores—Conexión de Clubes, Top Fichajes, Cadena de Jugadores, Destino "
                "de Fichaje, Compañeros, Cualquiera Menos y Más o Menos—en modo Solo o en 2P Pasa y Juega "
                "en el mismo dispositivo sin crear cuenta. Cada modo continental guarda su progreso por "
                "separado en el navegador para que disfrutes de los 177 retos verificados de la "
                "Libertadores sin poner en riesgo tu racha diaria global. Después de revisar las tablas "
                "verificadas de fichajes récord y carreras destacadas, pon a prueba tu memoria con el quiz "
                "interactivo de 15 preguntas de la Copa Libertadores más abajo: todas las preguntas, "
                "opciones y explicaciones salen de forma determinista de nuestros registros verificados "
                "de Transfermarkt para consolidar cifras, clubes y nacionalidades antes de cada partida "
                "diaria o duelo entre amigos.",
            ),
            (
                "Reinicio diario a las 00:00 UTC, VAR automático y hubs conectados",
                "Los 14 juegos diarios globales de Playmaker se actualizan cada día a las 00:00 UTC y "
                "guardan tu racha, tus victorias y tus packs completados de forma local y privada en el "
                "navegador sin exigir registro ni descargas. Si surge una duda sobre la trayectoria o "
                "elegibilidad de un futbolista sudamericano en un modo de respuesta abierta, pulsa "
                "Consultar VAR para comprobar su historial verificado en Transfermarkt al instante y "
                "auditar clubes, años de traspaso o presencias oficiales con transparencia. Desde este "
                "hub de la Copa Libertadores también puedes pasar directamente a los hubs del Brasileirão "
                "Série A, Flamengo, Palmeiras, Selección de Brasil y Selección de Argentina, completando "
                "un recorrido sudamericano que fortalece tanto tus rachas diarias en solitario como tus "
                "duelos frente a amigos en los retos globales y packs regionales cada jornada oficial "
                "del calendario futbolístico sudamericano.",
            ),
            (
                "Por qué la historia de la CONMEBOL desbloquea respuestas de baja rareza",
                "En los modos diarios y de liga de Playmaker, conocer las trayectorias sudamericanas marca "
                "la diferencia en las casillas más exigentes y con mejor porcentaje de rareza. Numerosos "
                "campeones del mundo y figuras de la UEFA Champions League debutaron en la Copa "
                "Libertadores antes de dar el salto a Europa, o regresaron a Flamengo, Palmeiras, "
                "Botafogo, River Plate o Boca Juniors tras años en la Premier League, LaLiga o la Serie A. "
                "Repasar las tablas verificadas de fichajes récord y carreras destacadas arriba te entrena "
                "para conectar clubes, cifras definitivas en euros y nacionalidades FIFA en Destino de "
                "Fichaje, Cadena de Jugadores, Compañeros, Conexión de Clubes y Cualquiera Menos. Cruzar "
                "rutas de Brasil, Argentina, Uruguay y Colombia te brinda puentes seguros desde el primer "
                "intento y mejora tu puntuación diaria y tus insignias de rareza en comunidad global.",
            ),
            (
                "Compite con amigos en 2P Pasa y Juega y Ligas Privadas sin registro",
                "Las rivalidades sudamericanas se disfrutan aún más cara a cara, y cada modo de la Copa "
                "Libertadores en Playmaker permite competir al instante sin registro. Activa 2P Pasa y "
                "Juega encima de las tarjetas para turnarte en el mismo móvil o portátil con vidas "
                "configurables, reloj opcional por turno y marcador automático de serie en Conexión de "
                "Clubes, Top Fichajes, Cadena de Jugadores, Destino de Fichaje, Compañeros, Cualquiera "
                "Menos y Más o Menos. Si buscas una competición continua con tu grupo, abre una Liga "
                "Privada gratuita con un código de 6 caracteres para comparar puntuaciones diarias y "
                "semanales en los 14 modos de Playmaker. Guarda este hub en favoritos para repasar las "
                "tablas verificadas y el quiz de 15 preguntas antes de cada duelo o comparte un Reto "
                "Abierto en directo con tus amigos del fútbol para demostrar quién domina la Libertadores.",
            ),
        ],
        "editorial_pt": [
            (
                "A Glória Eterna da América do Sul em Dados Verificados do Transfermarkt",
                "A Copa Libertadores reúne os maiores clubes do Brasil, Argentina, Uruguai, Colômbia, "
                "Chile, Paraguai e de toda a CONMEBOL na competição continental mais apaixonante do "
                "futebol. O índice verificado CLI do Playmaker (atualizado até junho de 2026) acompanha "
                "{club_count} clubes sul-americanos e {player_count} jogadores catalogados entre campeões "
                "históricos e forças atuais. No nosso acervo verificado de transferências, "
                "{top_transfer_player} ({top_transfer_fee} no {top_transfer_club}, {top_transfer_year}) "
                "lidera as contratações rastreadas de Flamengo, Palmeiras, Botafogo e River Plate, com "
                "valores padronizados em euros e sem empréstimos ou chegadas sem custo. Comparar o teto "
                "brasileiro de €23M a €42M (Vitor Roque, Jhon Arias, Thiago Almada e Danilo) com a marca "
                "do River Plate (€12.6M por Kevin Castaño em 2025) acelera seus acertos em Top "
                "Transferências e Conexão de Clubes da Libertadores, ajudando você a distinguir compras "
                "recordes do Brasil e da Argentina sem perder vidas no início.",
            ),
            (
                "Como a Memória da Libertadores Fortalece sua Sequência Diária no Playmaker",
                "Craques que brilham na Copa Libertadores frequentemente conectam gigantes sul-americanos "
                "às cinco principais ligas da Europa, tornando o repertório continental uma das maiores "
                "vantagens no Playmaker. Lembrar essas pontes entre Flamengo, Palmeiras, Botafogo, River "
                "Plate, Boca Juniors, Peñarol ou Nacional e o futebol europeu ajuda você a vencer nos sete "
                "pacotes dedicados da Libertadores (177 desafios verificados no total). Nossa tabela de "
                "destaques verificados do índice CLI traz marcas oficiais de carreira de nomes como Neymar "
                "(445 gols em 740 jogos), Federico Valverde (Real Madrid, 479 jogos), Rodrygo (405 jogos), "
                "Julián Alvarez (146 gols em 377 jogos) e Alexis Mac Allister (414 jogos), oferecendo "
                "referências reais para Destino da Transferência (47 negociações), Cadeia de Jogadores (43 "
                "cadeias) e Mais ou Menos (30 rodadas) sempre que estrelas sul-americanas surgem nos "
                "tabuleiros diários e continentais do Playmaker sem precisar arriscar vidas.",
            ),
            (
                "Cobertura Verificada de 32 Clubes da CONMEBOL e 405 Jogadores",
                "Diferente de listas genéricas de perguntas sem fonte, cada clube, taxa permanente em "
                "euros e marca de jogos ou gols neste hub da Copa Libertadores vem diretamente da base "
                "verificada CLI do Playmaker ({club_count} clubes e {player_count} jogadores atualizados "
                "até junho de 2026). O catálogo cobre forças brasileiras como Flamengo, Palmeiras, "
                "Botafogo, Fluminense, Atlético-MG, Cruzeiro, Grêmio, Internacional e São Paulo, rivais "
                "argentinos como River Plate, Boca Juniors, Racing e Estudiantes, e campeões tradicionais "
                "como Atlético Nacional, Colo-Colo, Peñarol e Nacional. Consultar todos os {club_count} "
                "clubes verificados da CONMEBOL acima ajuda a reconhecer padrões de base e transferências "
                "antes de abrir Qualquer Um Menos da Libertadores (45 desafios verificados) ou "
                "Companheiros, evitando palpites arriscados quando restam poucas vidas e garantindo "
                "resultados consistentes nos sete pacotes continentais com base em registros oficiais "
                "de transferências, clubes e nacionalidades verificados no Transfermarkt até junho de 2026.",
            ),
            (
                "Cards de Jogo Instantâneo e Quiz Interativo de 15 Perguntas da Libertadores",
                "Logo no topo você abre qualquer uma das sete páginas canônicas da Copa Libertadores—"
                "Conexão de Clubes, Top Transferências, Cadeia de Jogadores, Destino da Transferência, "
                "Companheiros, Qualquer Um Menos e Mais ou Menos—direto no navegador sem cadastro, no modo "
                "Solo ou em 2P Passar e Jogar no mesmo celular ou computador. Cada pacote continental "
                "salva seu progresso separadamente no aparelho para que você complete os 177 desafios "
                "verificados da Libertadores sem afetar sua sequência diária global. Depois de conferir as "
                "tabelas verificadas de contratações recordes e craques do índice CLI, teste sua memória "
                "no quiz interativo de 15 perguntas da Copa Libertadores logo abaixo, com alternativas e "
                "explicações geradas diretamente dos registros oficiais do Transfermarkt para consolidar "
                "valores em euros, clubes e nacionalidades a cada rodada e fortalecer sua rotina diária "
                "no arcade de futebol gratuito do Playmaker no navegador.",
            ),
            (
                "Renovação Diária às 00:00 UTC, Consulta ao VAR e Hubs Relacionados",
                "Todos os 14 modos diários globais do Playmaker renovam juntos às 00:00 UTC (21h no "
                "horário de Brasília) e mantêm sua sequência, suas vitórias e seus pacotes resolvidos "
                "salvos localmente com privacidade no navegador, sem exigir login ou download. Em modos de "
                "resposta aberta, sempre que surgir dúvida sobre a carreira de um jogador sul-americano, "
                "o botão Consultar VAR audita instantaneamente o histórico verificado no Transfermarkt e "
                "exibe clubes, datas de transferência e jogos oficiais com total transparência. Continue "
                "sua jornada pelos links relacionados deste hub para visitar o Brasileirão Série A, "
                "Flamengo, Palmeiras e a Seleção Brasileira, montando uma rotina completa de estudo do "
                "futebol sul-americano para jogos solo, disputas entre amigos e rankings diários do "
                "Playmaker em todos os pacotes continentais e globais verificados a cada rodada diária "
                "sem precisar criar conta ou instalar aplicativos no celular.",
            ),
            (
                "Por que a História da CONMEBOL Destrava Acertos Raros na Grade Diária",
                "Nos modos diários e de liga do Playmaker, dominar as carreiras sul-americanas resolve as "
                "casas mais difíceis e garante selos de raridade mais altos. Muitos campeões mundiais e "
                "destaques da UEFA Champions League começaram na Copa Libertadores antes de ir para a "
                "Europa—ou voltaram para Flamengo, Palmeiras, Botafogo, River Plate e Boca Juniors depois "
                "de temporadas na Premier League, La Liga ou Serie A. Estudar as tabelas verificadas de "
                "contratações recordes e estatísticas acima treina seu raciocínio para conectar clubes, "
                "valores definitivos em euros e nacionalidades FIFA em Destino da Transferência, Cadeia de "
                "Jogadores, Companheiros, Conexão de Clubes e Qualquer Um Menos. Cruzar trajetórias de "
                "Brasil, Argentina, Uruguai e Colômbia garante pontes seguras desde o primeiro palpite e "
                "eleva sua pontuação na Classificação Global e nas medalhas de raridade da comunidade "
                "todos os dias nos desafios do Playmaker.",
            ),
            (
                "Desafie Amigos em 2P Passar e Jogar e Ligas Privadas sem Cadastro",
                "As grandes rivalidades sul-americanas combinam perfeitamente com duelos diretos, e cada "
                "modo da Copa Libertadores no Playmaker oferece disputa rápida sem precisar criar conta. "
                "Ative o botão 2P Passar e Jogar acima dos cards para alternar palpites no mesmo celular "
                "ou computador com vidas ajustáveis, cronômetro opcional por turno e placar automático em "
                "Conexão de Clubes, Top Transferências, Cadeia de Jogadores, Destino da Transferência, "
                "Companheiros, Qualquer Um Menos e Mais ou Menos. Para disputar a semana inteira com seu "
                "grupo, crie uma Liga Privada gratuita com código de 6 caracteres e compare pontuações "
                "diárias nos 12 modos do Playmaker. Salve este hub nos favoritos para revisar as tabelas "
                "verificadas e o quiz de 15 perguntas antes do próximo desafio ou compartilhe um Desafio "
                "Online ao vivo com sua turma de futebol para provar quem domina a Copa Libertadores.",
            ),
        ],
        "faqs_en": [
            (
                "How many Copa Libertadores clubs and players are tracked in Playmaker?",
                "Playmaker's verified CLI index tracks {club_count} South American clubs and {player_count} catalogued Transfermarkt players.",
            ),
            (
                "Which Copa Libertadores club signing leads Playmaker's verified transfer ledger?",
                "{top_transfer_player} leads our tracked Libertadores club signings at {top_transfer_fee} for {top_transfer_club} ({top_transfer_year}), normalized to Euros and excluding loans.",
            ),
            (
                "Are Playmaker's Copa Libertadores trivia games free to play?",
                "Yes. Every daily game on Playmaker is 100% free in your browser with no sign-up required and resets daily at 00:00 UTC.",
            ),
            (
                "Does this Copa Libertadores hub include an interactive quiz?",
                "Yes. Scroll below the verified Transfermarkt tables to play the 15-question Copa Libertadores quiz with instant explanations and a static Q&A index.",
            ),
            (
                "Can I play Copa Libertadores trivia in 2-Player Pass & Play mode?",
                "Yes. Toggle 2P Pass & Play above the game cards to compete turn-by-turn with a friend on the same device.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántos clubes y jugadores de la Copa Libertadores están verificados en Playmaker?",
                "El índice verificado CLI de Playmaker reúne {club_count} clubes sudamericanos y {player_count} futbolistas verificados en Transfermarkt.",
            ),
            (
                "¿Qué fichaje lidera el archivo verificado de la Copa Libertadores?",
                "{top_transfer_player} lidera los traspasos rastreados con {top_transfer_fee} para {top_transfer_club} ({top_transfer_year}), en euros y sin cesiones.",
            ),
            (
                "¿Los juegos de trivia de la Libertadores son gratuitos?",
                "Sí. Todos los modos de Playmaker son 100% gratuitos, sin registro y se renuevan cada día a las 00:00 UTC.",
            ),
            (
                "¿Este hub de la Copa Libertadores incluye un quiz interactivo?",
                "Sí. Debajo de las tablas verificadas de Transfermarkt encontrarás el quiz interactivo de 15 preguntas de la Copa Libertadores con explicaciones verificadas.",
            ),
            (
                "¿Puedo jugar trivia de la Libertadores con un amigo en el mismo móvil?",
                "Sí. Activa 2P Pasa y Juega encima de las tarjetas para competir por turnos en un solo dispositivo.",
            ),
        ],
        "faqs_pt": [
            (
                "Quantos clubes e jogadores da Copa Libertadores estão verificados no Playmaker?",
                "O índice verificado CLI do Playmaker reúne {club_count} clubes sul-americanos e {player_count} jogadores verificados no Transfermarkt.",
            ),
            (
                "Qual contratação lidera o acervo verificado da Copa Libertadores?",
                "{top_transfer_player} lidera as contratações rastreadas com {top_transfer_fee} pelo {top_transfer_club} ({top_transfer_year}), em euros e sem empréstimos.",
            ),
            (
                "Os jogos de trivia da Libertadores são gratuitos?",
                "Sim. Todos os modos do Playmaker são 100% gratuitos no navegador, sem cadastro, com novos desafios diários às 00:00 UTC.",
            ),
            (
                "Este hub da Copa Libertadores tem quiz interativo verificado?",
                "Sim. Logo abaixo das tabelas verificadas do Transfermarkt você pode jogar o quiz interativo de 15 perguntas da Copa Libertadores com explicações imediatas.",
            ),
            (
                "Posso jogar trivia da Libertadores no modo 2 jogadores no mesmo celular?",
                "Sim. Ative o botão 2P Passar e Jogar acima dos cards para alternar turnos com um amigo no mesmo aparelho.",
            ),
        ],
    },
]

LATAM_HUB_MIN_CLUBS = 10
LATAM_HUB_MIN_PLAYERS = 50
LATAM_HUB_MIN_TRANSFERS = 10


def evaluate_latam_hub_gate(records: dict) -> tuple[bool, list[str]]:
    """Verified-data quality gate for LatAm competition hubs (equivalent to evaluate_club_hub_gate)."""
    reasons: list[str] = []
    if int(records.get("club_count", 0)) < LATAM_HUB_MIN_CLUBS:
        reasons.append(f"club_count={records.get('club_count', 0)} < {LATAM_HUB_MIN_CLUBS}")
    if int(records.get("player_count", 0)) < LATAM_HUB_MIN_PLAYERS:
        reasons.append(f"player_count={records.get('player_count', 0)} < {LATAM_HUB_MIN_PLAYERS}")
    if len(records.get("top_transfers") or []) < LATAM_HUB_MIN_TRANSFERS:
        reasons.append(
            f"top_transfers={len(records.get('top_transfers') or [])} < {LATAM_HUB_MIN_TRANSFERS}"
        )
    return (len(reasons) == 0), reasons


def _build_latam_league_mode_records(latam_records: dict) -> dict:
    """Normalize LatAm competition records into the shape expected by build_league_mode_pages."""
    top_tx = (latam_records.get("top_transfers") or [{}])[0]
    return {
        "competition_id": latam_records.get("competition_id", ""),
        "club_count": int(latam_records.get("club_count", 0)),
        "player_count": int(latam_records.get("player_count", 0)),
        "club_names": list(latam_records.get("club_names") or []),
        "top_transfers": list(latam_records.get("top_transfers") or []),
        "standout_players": list(latam_records.get("standout_players") or []),
        "top_transfer": {
            "player_name": top_tx.get("player", ""),
            "fee_str": top_tx.get("fee_display", ""),
            "to_club": top_tx.get("club", ""),
            "year": str(top_tx.get("year", "")),
        },
    }


def compute_latam_competition_records(cfg: dict, transfers_by_club: dict, root_dir: str) -> dict:
    """Compute verified Transfermarkt records for a LatAm competition hub from repo datasets."""
    comp_id = cfg["competition_id"]
    lmi_path = os.path.join(root_dir, "data", "league_membership_index.json")
    club_ids: list[int] = []
    player_ids: list[int] = []
    if os.path.exists(lmi_path):
        with open(lmi_path, encoding="utf-8") as f:
            lmi = json.load(f)
        comp_entry = (lmi.get("competitions") or {}).get(comp_id, {})
        club_ids = list(comp_entry.get("club_ids") or [])
        player_ids = list(comp_entry.get("player_ids") or [])

    clubs_path = os.path.join(root_dir, "all_clubs.json")
    club_names: list[str] = []
    if os.path.exists(clubs_path) and club_ids:
        with open(clubs_path, encoding="utf-8") as f:
            all_clubs = json.load(f)
        cid_set = set(club_ids)
        club_names = sorted(
            c["name"]
            for c in all_clubs
            if isinstance(c, dict) and c.get("club_id") in cid_set and c.get("name")
        )

    top_transfers = []
    for club in cfg.get("transfer_clubs") or []:
        club_map = transfers_by_club.get(club) or {}
        rows = club_map.values() if isinstance(club_map, dict) else club_map
        for row in rows:
            if not isinstance(row, dict):
                continue
            fee_val = float(row.get("fee") or row.get("fee_m") or 0.0)
            top_transfers.append(
                {
                    "player": row.get("player_name") or row.get("player") or "",
                    "club": club,
                    "fee_display": row.get("fee_str") or row.get("fee_display") or "",
                    "fee_m": fee_val,
                    "year": row.get("year") or "",
                }
            )
    top_transfers.sort(key=lambda r: r["fee_m"], reverse=True)

    standout_players = []
    pcs_path = os.path.join(root_dir, "data", "player_career_stats_summary.json")
    if os.path.exists(pcs_path) and player_ids:
        with open(pcs_path, encoding="utf-8") as f:
            pcs = json.load(f)
        profiles = pcs.get("profiles") or {}
        for pid in player_ids:
            prof = profiles.get(str(pid))
            if not isinstance(prof, dict):
                continue
            if prof.get("club_stats_completeness", "complete") != "complete":
                continue
            overall = prof.get("overall") or {}
            club_stats = prof.get("club") or {}
            standout_players.append(
                {
                    "name": prof.get("name", ""),
                    "nationality": prof.get("nationality", ""),
                    "primary_club": club_stats.get("primary_club", ""),
                    "total_goals": int(overall.get("total_goals") or 0),
                    "total_appearances": int(overall.get("total_appearances") or 0),
                    "peak_mv": float(prof.get("peak_market_value") or 0.0),
                }
            )
        standout_players.sort(key=lambda p: (p["peak_mv"], p["total_goals"]), reverse=True)

    return {
        "competition_id": comp_id,
        "club_count": len(club_ids),
        "player_count": len(player_ids),
        "club_names": club_names,
        "top_transfers": top_transfers[:15],
        "standout_players": standout_players[:12],
    }


def render_latam_competition_hub(
    cfg: dict, records: dict, lang: str, games: list, date_modified=None
) -> str:
    """Render an EN, ES, or PT-BR LatAm competition hub backed by verified Transfermarkt data."""
    is_pt = lang == "pt"
    is_es = lang == "es"
    date_modified = resolve_date_modified(date_modified)
    en_path = cfg["en_path"]
    es_path = cfg["es_path"]
    pt_path = cfg["pt_path"]
    canonical_path = pt_path if is_pt else (es_path if is_es else en_path)
    asset_prefix = "../../../" if (is_es or is_pt) else "../../"
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    name = cfg[f"name_{lang}"]
    title = cfg[f"title_{lang}"]
    description = cfg[f"desc_{lang}"]
    hero_sub = cfg[f"hero_sub_{lang}"]
    canonical_url = f"{SITE_URL}{canonical_path}"

    top_tx = (
        records["top_transfers"][0]
        if records["top_transfers"]
        else {
            "player": "—",
            "club": "—",
            "fee_display": "—",
            "year": "—",
        }
    )
    fmt_ctx = {
        "club_count": records["club_count"],
        "player_count": records["player_count"],
        "top_transfer_player": top_tx["player"],
        "top_transfer_fee": top_tx["fee_display"],
        "top_transfer_club": top_tx["club"],
        "top_transfer_year": top_tx["year"],
    }

    faqs = [(q.format(**fmt_ctx), a.format(**fmt_ctx)) for q, a in cfg[f"faqs_{lang}"]]
    editorial = [(h.format(**fmt_ctx), p.format(**fmt_ctx)) for h, p in cfg[f"editorial_{lang}"]]

    if games is None:
        games = _load_live_games_fallback()
    games_by_id = {g["id"]: g for g in games}
    league_slug = cfg["slug"]
    league_qs = f"?league={league_slug}"
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")
    challenges = _build_league_hub_challenges(
        league_slug=league_slug,
        league_name=name,
        award_name="",
        game_prefix=game_prefix,
        league_qs=league_qs,
        games_by_id=games_by_id,
        is_es=is_es,
        is_intl=False,
        lang=lang,
    )
    cta_label = "JOGAR DESAFIO" if is_pt else ("JUGAR RETO" if is_es else "PLAY CHALLENGE")
    challenge_cards_html = []
    for c in challenges:
        col = c["color"]
        hue = accent_hue_from_hex(col)
        pack_total = c.get("pack_total") or _get_league_pack_total(league_slug, c["id"])
        rel_attr = ' rel="nofollow"' if "?" in c["href"] else ""
        challenge_cards_html.append(f"""                <a href="{c["href"]}"{rel_attr} data-league-slug="{esc(league_slug)}" data-game-id="{esc(c["id"])}" data-pack-total="{pack_total}" data-accent-color="{esc(col)}" class="group flex flex-col justify-between bg-surface-container-low/80 backdrop-blur-md border border-white/10 hover:border-white/25 rounded-xl p-5 transition-all duration-200">
                    <div>
                        <div class="flex items-start justify-between gap-2 mb-4">
                            <div class="w-9 h-9 rounded-lg flex items-center justify-center border shrink-0 fa-accent-badge-{hue}">
                                <span class="material-symbols-outlined text-[20px]" aria-hidden="true">{c["icon"]}</span>
                            </div>
                            <span class="px-2.5 py-0.5 rounded-full border font-mono text-[10px] font-semibold uppercase tracking-wider fa-accent-badge-{hue}">{esc(c["badge"])}</span>
                        </div>
                        <h3 class="font-headline text-2xl italic uppercase tracking-wide mb-1.5 fa-accent-{hue}">{esc(c["title"])}</h3>
                        <p class="font-body text-xs sm:text-sm text-on-surface-variant mb-4 leading-relaxed line-clamp-2">{esc(c["desc"])}</p>
                    </div>
                    <div class="pt-3 border-t border-white/10 flex items-center justify-between font-mono text-[11px] font-semibold tracking-wider uppercase fa-accent-{hue}">
                        <span data-lm-cta-label>{cta_label}</span>
                        <span class="material-symbols-outlined text-[16px] group-hover:translate-x-1 transition-transform duration-200" aria-hidden="true">arrow_forward</span>
                    </div>
                </a>""")
    cards_html = "\n".join(challenge_cards_html)
    modes_pill = (
        f"{len(challenges)} MODOS INSTANTÂNEOS"
        if is_pt
        else (
            f"{len(challenges)} MODOS INSTANTÁNEOS"
            if is_es
            else f"{len(challenges)} INSTANT-PLAY MODES"
        )
    )
    progress_aria = (
        "Progresso da Liga" if is_pt else ("Progreso de Liga" if is_es else "League Progress")
    )
    mode_toggle_aria = "Modo de jogo" if is_pt else ("Modo de juego" if is_es else "Play mode")
    pnp_toggle_label = (
        "2P Passar e Jogar" if is_pt else ("2P Pasa y Juega" if is_es else "2P Pass & Play")
    )

    tx_rows_html = "\n".join(
        f"""                            <tr class="border-b border-white/5 hover:bg-white/[0.02]">
                                <td class="py-2.5 px-3 font-mono text-xs text-on-surface-variant">#{idx}</td>
                                <td class="py-2.5 px-3 font-semibold text-white">{esc(row["player"])}</td>
                                <td class="py-2.5 px-3 text-on-surface-variant">{esc(row["club"])}</td>
                                <td class="py-2.5 px-3 font-mono text-accent font-bold">{esc(row["fee_display"])}</td>
                                <td class="py-2.5 px-3 font-mono text-xs text-on-surface-variant">{esc(row["year"])}</td>
                            </tr>"""
        for idx, row in enumerate(records["top_transfers"][:12], start=1)
    )

    player_rows_html = "\n".join(
        f"""                            <tr class="border-b border-white/5 hover:bg-white/[0.02]">
                                <td class="py-2.5 px-3 font-semibold text-white">{esc(p["name"])}</td>
                                <td class="py-2.5 px-3 text-on-surface-variant">{esc(p["primary_club"])}</td>
                                <td class="py-2.5 px-3 font-mono text-white">{p["total_appearances"]}</td>
                                <td class="py-2.5 px-3 font-mono text-accent font-bold">{p["total_goals"]}</td>
                            </tr>"""
        for p in records["standout_players"][:10]
    )

    clubs_badges_html = " ".join(
        f'<span class="px-2.5 py-1 rounded-full bg-white/5 border border-white/10 text-xs font-mono text-on-surface-variant">{esc(cn)}</span>'
        for cn in records["club_names"]
    )

    entity_links_html = " ".join(
        f'<a href="{href}" class="inline-flex items-center min-h-[44px] px-3.5 py-2 rounded-lg bg-white/5 border border-white/10 hover:border-accent/40 text-xs font-mono text-on-background hover:text-accent transition-colors">{esc(label)}</a>'
        for href, label in cfg["featured_entity_links"][lang]
    )

    editorial_html = "\n".join(
        f"""            <article class="glass-card rounded-2xl border border-white/10 p-6 space-y-3">
                <h2 class="font-headline text-2xl font-extrabold uppercase italic text-on-background">{esc(heading)}</h2>
                <p class="text-sm sm:text-base text-on-surface-variant leading-relaxed">{esc(body)}</p>
            </article>"""
        for heading, body in editorial
    )

    faq_html = "\n".join(
        f"""                <details class="glass-card rounded-xl border border-white/10 px-4 py-1.5 group">
                    <summary class="min-h-[44px] flex items-center font-title text-sm font-bold text-on-background cursor-pointer group-open:text-accent transition-colors">{esc(q)}</summary>
                    <p class="text-sm text-on-surface-variant mt-2 pb-2.5 leading-relaxed">{esc(a)}</p>
                </details>"""
        for q, a in faqs
    )

    from scripts.build_league_quizzes import (
        build_latam_competition_quiz_questions,
        build_quiz_jsonld_node,
        render_league_quiz_section,
    )

    quiz_questions = build_latam_competition_quiz_questions(cfg, records, lang)
    quiz_section_html = render_league_quiz_section(name, quiz_questions, lang)

    og_image_url = f"{SITE_URL}/assets/og/league-{cfg['slug']}-{lang}.png"
    home_crumb = "Início" if is_pt else ("Inicio" if is_es else "Home")
    leagues_crumb = "Ligas" if (is_pt or is_es) else "Leagues"
    leagues_href = "/pt/ligas/" if is_pt else ("/es/ligas/" if is_es else "/leagues/")
    leagues_url = f"{SITE_URL}{leagues_href}"
    breadcrumb_id = f"{canonical_url}#breadcrumb"
    itemlist_id = f"{canonical_url}#games"
    itemlist_name = (
        f"Desafios de Trivia — {name}"
        if is_pt
        else (f"Retos de Trivia de {name}" if is_es else f"{name} Trivia Games")
    )
    graph_nodes = [
        build_organization_node(games, lang=lang),
        build_website_node(lang=lang, date_modified=date_modified),
        build_breadcrumb_node(
            [
                (home_crumb, f"{SITE_URL}{home_href}"),
                (leagues_crumb, leagues_url),
                (name, canonical_url),
            ],
            node_id=breadcrumb_id,
        ),
        build_collection_page_node(
            canonical_url=canonical_url,
            name=title,
            description=description,
            lang=lang,
            date_modified=date_modified,
            itemlist_id=itemlist_id,
            breadcrumb_id=breadcrumb_id,
        ),
        build_item_list_node(
            itemlist_name,
            [(c["title"], f"{SITE_URL}{c['href']}") for c in challenges],
            node_id=itemlist_id,
        ),
        build_dataset_node(lang=lang, date_modified=date_modified, canonical_url=canonical_url),
        build_faq_node(faqs),
    ]
    if quiz_questions:
        graph_nodes.append(build_quiz_jsonld_node(canonical_url, name, quiz_questions, lang))
    jsonld = {
        "@context": "https://schema.org",
        "@graph": graph_nodes,
    }

    head_html = render_head(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld,
        extra_stylesheets=[f"{asset_prefix}games/footy-league-hub.min.css?v={ASSET_VERSION}"],
        og_image_url=og_image_url,
        og_image_alt=f"Playmaker — {name}",
    )
    header_html = render_header(lang, asset_prefix, en_path, es_path, pt_path=pt_path)
    footer_extra = ["games/footy-league-hub.min.js"]
    if quiz_questions:
        footer_extra.append("games/league-quiz.js")
    footer_html = render_footer(lang, asset_prefix, extra_scripts=footer_extra)

    kicker = (
        "HUB DE COMPETIÇÃO VERIFICADO · TRANSFERMARKT JUNHO 2026"
        if is_pt
        else (
            "HUB DE COMPETICIÓN VERIFICADO · TRANSFERMARKT JUNIO 2026"
            if is_es
            else "VERIFIED COMPETITION HUB · TRANSFERMARKT JUNE 2026"
        )
    )
    stat_clubs_lbl = "Clubes Verificados" if (is_pt or is_es) else "Verified Clubs"
    stat_players_lbl = (
        "Jogadores Catalogados"
        if is_pt
        else ("Jugadores Catalogados" if is_es else "Catalogued Players")
    )
    stat_top_lbl = (
        "Maior Contratação" if is_pt else ("Fichaje Récord" if is_es else "Top Tracked Signing")
    )
    play_section_title = (
        f"Jogue Trivia de {name} Agora"
        if is_pt
        else (f"Juega Trivia de {name} Ahora" if is_es else f"Play {name} Daily Trivia Now")
    )
    tx_title = (
        f"Maiores Contratações Verificadas — {name}"
        if is_pt
        else (
            f"Fichajes Récord Verificados — {name}"
            if is_es
            else f"Verified Record Signings — {name}"
        )
    )
    players_title = (
        f"Craques Verificados no Índice {records['competition_id']}"
        if is_pt
        else (
            f"Figuras Verificadas en el Índice {records['competition_id']}"
            if is_es
            else f"Verified Standout Players ({records['competition_id']})"
        )
    )
    clubs_title = (
        f"Clubes Verificados ({records['club_count']})"
        if is_pt
        else (
            f"Clubes Verificados ({records['club_count']})"
            if is_es
            else f"Verified Clubs ({records['club_count']})"
        )
    )
    faq_title = (
        "Perguntas Frequentes"
        if is_pt
        else ("Preguntas Frecuentes" if is_es else "Frequently Asked Questions")
    )

    nav_aria = "Navegação" if is_pt else ("Ruta de navegación" if is_es else "Breadcrumb")
    tx_caption = (
        f"Principais transferências permanentes verificadas — {name} (valores em EUR)"
        if is_pt
        else (
            f"Principales fichajes permanentes verificados — {name} (costes en EUR)"
            if is_es
            else f"{name} top verified permanent transfers (EUR fees)"
        )
    )
    players_caption = (
        f"Jogadores em destaque — {name}: clube principal, jogos e gols"
        if is_pt
        else (
            f"Jugadores destacados — {name}: club principal, partidos y goles"
            if is_es
            else f"{name} featured players: primary club, appearances, and goals"
        )
    )
    tx_table_html = (
        '                <table class="w-full text-left text-sm">\n'
        f'                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant px-3 pt-3 pb-2">{esc(tx_caption)}</caption>\n'
        '                    <thead class="border-b border-white/10 text-xs font-mono uppercase text-on-surface-variant">\n'
        "                        <tr>\n"
        '                            <th class="py-3 px-3">#</th>\n'
        f'                            <th class="py-3 px-3">{"Jogador" if is_pt else ("Jugador" if is_es else "Player")}</th>\n'
        f'                            <th class="py-3 px-3">{"Clube" if is_pt else "Club"}</th>\n'
        f'                            <th class="py-3 px-3">{"Valor (EUR)" if is_pt else ("Coste (EUR)" if is_es else "Fee (EUR)")}</th>\n'
        f'                            <th class="py-3 px-3">{"Ano" if is_pt else ("Año" if is_es else "Year")}</th>\n'
        "                        </tr>\n"
        "                    </thead>\n"
        "                    <tbody>\n"
        f"{tx_rows_html}\n"
        "                    </tbody>\n"
        "                </table>"
    )
    players_table_html = (
        '                <table class="w-full text-left text-sm">\n'
        f'                    <caption class="caption-top text-left font-mono text-xs text-on-surface-variant px-3 pt-3 pb-2">{esc(players_caption)}</caption>\n'
        '                    <thead class="border-b border-white/10 text-xs font-mono uppercase text-on-surface-variant">\n'
        "                        <tr>\n"
        f'                            <th class="py-3 px-3">{"Jogador" if is_pt else ("Jugador" if is_es else "Player")}</th>\n'
        f'                            <th class="py-3 px-3">{"Clube Principal" if is_pt else ("Club Principal" if is_es else "Primary Club")}</th>\n'
        f'                            <th class="py-3 px-3">{"Jogos" if is_pt else ("Partidos" if is_es else "Apps")}</th>\n'
        f'                            <th class="py-3 px-3">{"Gols" if is_pt else ("Goles" if is_es else "Goals")}</th>\n'
        "                        </tr>\n"
        "                    </thead>\n"
        "                    <tbody>\n"
        f"{player_rows_html}\n"
        "                    </tbody>\n"
        "                </table>"
    )
    table_card_classes = "glass-card rounded-2xl border border-white/10"
    return f"""{head_html}
<body class="bg-background text-on-background font-body antialiased min-h-screen flex flex-col hub-hero-glow">
{header_html}
    <main class="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-16 sm:pt-24 pb-12 space-y-4 sm:space-y-10" data-league-hub="true" data-league-slug="{esc(cfg["slug"])}" data-league-name="{esc(name)}">
        <section class="space-y-1.5 sm:space-y-4">
            <nav aria-label="{nav_aria}" data-breadcrumb="true" class="flex flex-wrap items-center gap-1.5 sm:gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{esc(home_crumb)}</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <a href="{leagues_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{esc(leagues_crumb)}</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <span class="text-accent font-semibold">{esc(name)}</span>
            </nav>
            <div class="inline-flex items-center gap-2 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-full bg-accent/10 border border-accent/30 font-mono text-[10px] sm:text-[11px] text-accent tracking-wider uppercase">{kicker}</div>
            <h1 class="font-headline text-[32px] leading-[1.05] sm:text-5xl sm:leading-tight font-extrabold uppercase italic tracking-tight text-on-background">{esc(name)}</h1>
            <p class="text-xs leading-snug sm:text-lg sm:leading-relaxed text-on-surface-variant max-w-3xl">{esc(hero_sub)}</p>
        </section>

        <section id="fa-league-hub-progress" data-league-slug="{esc(league_slug)}" data-league-name="{esc(name)}" class="min-h-[136px] sm:min-h-[76px]" aria-label="{progress_aria}"></section>

        <section class="space-y-3 sm:space-y-5">
            <div class="flex flex-wrap items-center justify-between gap-2 sm:gap-3 border-b border-white/10 pb-2 sm:pb-3">
                <div class="flex flex-wrap items-center gap-2 sm:gap-3">
                    <h2 class="font-title text-xs sm:text-sm font-bold uppercase tracking-widest text-on-surface-variant">{esc(play_section_title)}</h2>
                    <span class="font-mono text-[11px] font-semibold uppercase tracking-wider text-accent/90 shrink-0">{esc(modes_pill)}</span>
                </div>
                <div id="fa-league-hub-mode-toggle" class="fa-lm-mode-toggle" role="group" aria-label="{mode_toggle_aria}">
                    <button type="button" class="fa-lm-mode-btn" data-lm-mode="solo" aria-pressed="true">
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">person</span>
                        <span>Solo</span>
                    </button>
                    <button type="button" class="fa-lm-mode-btn" data-lm-mode="pass-and-play" aria-pressed="false">
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">group</span>
                        <span>{pnp_toggle_label}</span>
                    </button>
                </div>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
{cards_html}
            </div>
        </section>

        <section class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div class="glass-card rounded-xl border border-white/10 p-4">
                <div class="text-xs font-mono uppercase text-on-surface-variant">{stat_clubs_lbl}</div>
                <div class="font-headline text-3xl font-extrabold text-accent mt-1">{records["club_count"]}</div>
            </div>
            <div class="glass-card rounded-xl border border-white/10 p-4">
                <div class="text-xs font-mono uppercase text-on-surface-variant">{stat_players_lbl}</div>
                <div class="font-headline text-3xl font-extrabold text-on-background mt-1">{records["player_count"]}</div>
            </div>
            <div class="glass-card rounded-xl border border-white/10 p-4">
                <div class="text-xs font-mono uppercase text-on-surface-variant">{stat_top_lbl}</div>
                <div class="font-headline text-xl font-extrabold text-on-background mt-1">{esc(top_tx["player"])} <span class="text-accent">{esc(top_tx["fee_display"])}</span></div>
            </div>
        </section>

        <section class="space-y-3">
            <h2 id="conmebol-top-transfers-heading" class="font-headline text-2xl font-extrabold uppercase italic text-on-background">{esc(tx_title)}</h2>
{render_scrollable_table_wrapper(tx_table_html, "conmebol-top-transfers-heading", extra_classes=table_card_classes)}
{render_table_source_note("transfermarkt", lang)}
        </section>

        <section class="space-y-3">
            <h2 id="conmebol-featured-players-heading" class="font-headline text-2xl font-extrabold uppercase italic text-on-background">{esc(players_title)}</h2>
{render_scrollable_table_wrapper(players_table_html, "conmebol-featured-players-heading", extra_classes=table_card_classes)}
{render_table_source_note("transfermarkt", lang)}
        </section>

        <section class="space-y-3">
            <h2 class="font-headline text-xl font-extrabold uppercase italic text-white">{esc(clubs_title)}</h2>
            <div class="flex flex-wrap gap-2">{clubs_badges_html}</div>
        </section>

        <section class="space-y-3">
            <h2 class="font-headline text-xl font-extrabold uppercase italic text-white">{"Explore Hubs Relacionados" if is_pt else ("Explora Hubs Relacionados" if is_es else "Explore Related Hubs")}</h2>
            <div class="flex flex-wrap gap-2">{entity_links_html}</div>
        </section>

        <section class="space-y-4">
{editorial_html}
        </section>
{quiz_section_html}

        <section class="space-y-3">
            <h2 class="font-headline text-2xl font-extrabold uppercase italic text-white">{esc(faq_title)}</h2>
            <div class="space-y-2.5">
{faq_html}
            </div>
        </section>
    </main>
{footer_html}
"""


def generate_all_content_hubs(root_dir, puzzle_for_offset_fn=None, build_date=None):
    from scripts import build_league_mode_pages, build_league_packs, build_trivia_and_answers

    build_league_packs.generate_all_league_packs(root_dir)

    (
        games,
        scorers_by_league,
        transfers_by_club,
        linem_by_comp,
        nationality_transfers,
        passport_fc,
    ) = load_datasets(root_dir)
    written = []
    date_modified = resolve_date_modified(build_date)
    records_by_league = {}

    for cfg in LEAGUE_CONFIGS:
        records = compute_league_records(
            cfg,
            scorers_by_league,
            transfers_by_club,
            linem_by_comp,
            nationality_transfers=nationality_transfers,
            passport_fc=passport_fc,
        )
        records_by_league[cfg["slug"]] = records
        written.append(
            write_manifest_page(
                root_dir,
                cfg["en_path"],
                lambda dm, _cfg=cfg, _rec=records: render_league_hub(
                    _cfg, _rec, lang="en", games=games, date_modified=dm
                ),
                build_date=date_modified,
            )
        )
        written.append(
            write_manifest_page(
                root_dir,
                cfg["es_path"],
                lambda dm, _cfg=cfg, _rec=records: render_league_hub(
                    _cfg, _rec, lang="es", games=games, date_modified=dm
                ),
                build_date=date_modified,
            )
        )
        if cfg.get("pt_path"):
            written.append(
                write_manifest_page(
                    root_dir,
                    cfg["pt_path"],
                    lambda dm, _cfg=cfg, _rec=records: render_league_hub(
                        _cfg, _rec, lang="pt", games=games, date_modified=dm
                    ),
                    build_date=date_modified,
                )
            )

    for cfg in LATAM_LEAGUE_CONFIGS:
        latam_records = compute_latam_competition_records(cfg, transfers_by_club, root_dir)
        ok, reasons = evaluate_latam_hub_gate(latam_records)
        if not ok:
            raise ValueError(
                f"LatAm competition hub quality gate failed for {cfg['slug']}: {', '.join(reasons)}"
            )
        records_by_league[cfg["slug"]] = _build_latam_league_mode_records(latam_records)
        for lang_code, path_key in (("en", "en_path"), ("es", "es_path"), ("pt", "pt_path")):
            written.append(
                write_manifest_page(
                    root_dir,
                    cfg[path_key],
                    lambda dm, _cfg=cfg, _rec=latam_records, _lc=lang_code: (
                        render_latam_competition_hub(
                            _cfg, _rec, lang=_lc, games=games, date_modified=dm
                        )
                    ),
                    build_date=date_modified,
                )
            )

    written.append(
        write_manifest_page(
            root_dir,
            "/leagues/",
            lambda dm: render_leagues_index(games, records_by_league, lang="en", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            "/es/ligas/",
            lambda dm: render_leagues_index(games, records_by_league, lang="es", date_modified=dm),
            build_date=date_modified,
        )
    )

    written.extend(
        build_league_mode_pages.generate_all_league_mode_pages(
            root_dir=root_dir,
            records_by_league=records_by_league,
            games=games,
            write_page_fn=write_page,
            write_manifest_page_fn=write_manifest_page,
            date_modified=date_modified,
        )
    )

    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["guides_index"]["en_path"],
            lambda dm: render_guides_index(games, lang="en", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["guides_index"]["es_path"],
            lambda dm: render_guides_index(games, lang="es", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["football_wordle"]["en_path"],
            lambda dm: render_wordle_guide(
                games, lang="en", date_modified=dm, transfers_by_club=transfers_by_club
            ),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["football_wordle"]["es_path"],
            lambda dm: render_wordle_guide(
                games, lang="es", date_modified=dm, transfers_by_club=transfers_by_club
            ),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["how_to_play"]["en_path"],
            lambda dm: render_how_to_play_guide(games, lang="en", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["how_to_play"]["es_path"],
            lambda dm: render_how_to_play_guide(games, lang="es", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["transfer_fact_check"]["en_path"],
            lambda dm: render_transfer_fact_check_guide(games, lang="en", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["transfer_fact_check"]["es_path"],
            lambda dm: render_transfer_fact_check_guide(games, lang="es", date_modified=dm),
            build_date=date_modified,
        )
    )
    for strategy_key in (
        "more_or_less_strategy",
        "transfer_destination_strategy",
        "linem_up_strategy",
        "top_transfers_strategy",
        "club_connect_strategy",
        "player_chain_strategy",
        "teammates_strategy",
        "top_scorers_strategy",
        "this_and_that_strategy",
        "played_with_strategy",
        "passport_fc_strategy",
        "anyone_but_strategy",
    ):
        written.append(
            write_manifest_page(
                root_dir,
                GUIDE_ROUTES[strategy_key]["en_path"],
                lambda dm, _sk=strategy_key: render_mode_strategy_guide(
                    _sk, games, lang="en", date_modified=dm
                ),
                build_date=date_modified,
            )
        )
        written.append(
            write_manifest_page(
                root_dir,
                GUIDE_ROUTES[strategy_key]["es_path"],
                lambda dm, _sk=strategy_key: render_mode_strategy_guide(
                    _sk, games, lang="es", date_modified=dm
                ),
                build_date=date_modified,
            )
        )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["daily_alternatives"]["en_path"],
            lambda dm: render_alternatives_guide(games, lang="en", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["daily_alternatives"]["es_path"],
            lambda dm: render_alternatives_guide(games, lang="es", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["two_player_trivia"]["en_path"],
            lambda dm: render_two_player_guide(games, lang="en", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["two_player_trivia"]["es_path"],
            lambda dm: render_two_player_guide(games, lang="es", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["football_trivia_mistakes"]["en_path"],
            lambda dm: render_var_mistakes_pillar(games, lang="en", date_modified=dm),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["football_trivia_mistakes"]["es_path"],
            lambda dm: render_var_mistakes_pillar(games, lang="es", date_modified=dm),
            build_date=date_modified,
        )
    )

    hubs_mod = sys.modules[__name__]
    from scripts import build_entity_hubs, build_play_modifier_hubs, pt_br_guides_and_leagues

    written.append(
        write_manifest_page(
            root_dir,
            "/pt/ligas/",
            lambda dm: pt_br_guides_and_leagues.render_pt_leagues_index(
                hubs_mod, games, records_by_league, date_modified=dm
            ),
            build_date=date_modified,
        )
    )
    written.append(
        write_manifest_page(
            root_dir,
            GUIDE_ROUTES["guides_index"]["pt_path"],
            lambda dm: pt_br_guides_and_leagues.render_pt_guides_index(
                hubs_mod, games, date_modified=dm
            ),
            build_date=date_modified,
        )
    )
    for pt_guide_key in (
        "football_wordle",
        "how_to_play",
        "transfer_fact_check",
        "daily_alternatives",
        "two_player_trivia",
    ):
        written.append(
            write_manifest_page(
                root_dir,
                GUIDE_ROUTES[pt_guide_key]["pt_path"],
                lambda dm, _gk=pt_guide_key: pt_br_guides_and_leagues.render_pt_guide_page(
                    _gk, hubs_mod, games, date_modified=dm
                ),
                build_date=date_modified,
            )
        )

    written.extend(
        build_entity_hubs.generate_all_entity_hubs(
            hubs_mod,
            root_dir,
            games,
            date_modified=date_modified,
        )
    )
    written.extend(
        build_play_modifier_hubs.generate_all_play_modifier_hubs(
            hubs_mod,
            root_dir,
            games,
            date_modified=date_modified,
        )
    )
    written.extend(
        build_trivia_and_answers.generate_trivia_and_answer_hubs(
            hubs_mod,
            root_dir,
            games,
            puzzle_for_offset_fn=puzzle_for_offset_fn,
            build_date=build_date,
        )
    )

    return written


def main():
    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    written = generate_all_content_hubs(root_dir)
    print(f"✓ Generated {len(written)} bilingual league hubs and evergreen guides:")
    for path in written:
        print(f"  - {os.path.relpath(path, root_dir)}")


if __name__ == "__main__":
    main()

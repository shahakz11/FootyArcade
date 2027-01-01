"""
Bilingual (EN/ES) editorial specifications for Playmaker's 4 standalone per-mode
strategy guides and the honest daily football trivia alternatives guide.

Every statistic, transfer fee, club chain, match lineup count, and rule cited
here is grounded directly in Playmaker's verified Transfermarkt datasets and
actual codebase rules (updated to June 2026).
"""

from __future__ import annotations

import copy
import csv
import os

from scripts.build_geo_surfaces import (
    format_localized_list,
    get_pass_and_play_mode_lists,
    get_var_mode_lists,
    is_mode_var_enabled,
)

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_TD_ROW_COUNT_TOKEN = "{TD_ROW_COUNT}"


def get_transfer_destination_row_count(root_dir: str | None = None) -> int:
    """Returns the verified data row count in daily_destination_games.csv."""
    base_dir = root_dir or _ROOT_DIR
    csv_path = os.path.join(base_dir, "daily_destination_games.csv")
    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.reader(f)
        next(reader, None)  # skip header
        return sum(1 for row in reader if any(cell.strip() for cell in row))


def _replace_td_row_count(obj, formatted_count: str):
    if isinstance(obj, str):
        return obj.replace(_TD_ROW_COUNT_TOKEN, formatted_count)
    if isinstance(obj, list):
        return [_replace_td_row_count(item, formatted_count) for item in obj]
    if isinstance(obj, tuple):
        return tuple(_replace_td_row_count(item, formatted_count) for item in obj)
    if isinstance(obj, dict):
        return {k: _replace_td_row_count(v, formatted_count) for k, v in obj.items()}
    return obj


MODE_STRATEGY_SPECS: dict[str, dict[str, dict]] = {
    "more_or_less_strategy": {
        "en": {
            "route_key": "more_or_less_strategy",
            "game_id": "more_or_less",
            "accent": "#fb7185",
            "icon": "leaderboard",
            "title": "More or Less Strategy Guide: Football Stat Rules | Playmaker",
            "description": (
                "Master Playmaker's daily More or Less football stats game: all 8 Transfermarkt "
                "metrics, sliding-chain anchors, worked examples, and 5-life strategy."
            ),
            "h1_prefix": "MORE OR LESS",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to beat the 10-round sliding stat chain in Playmaker using all 8 verified "
                "Transfermarkt count metrics, ratio discipline, and anchor carryover."
            ),
            "crumb_label": "More or Less Strategy",
            "cta_label": "Play Today's More or Less",
            "summary_label": "HOW MORE OR LESS WORKS IN PLAYMAKER",
            "summary_body": (
                "More or Less is Playmaker's daily 10-round sliding football stats comparison "
                "puzzle. Every day at 00:00 UTC, a deterministic generator builds an 11-node chain "
                "from verified Transfermarkt career profiles updated to June 2026. Round 1 opens "
                "with a visible Anchor player and stat on the left card and a Challenger player "
                "with a hidden stat on the right card. Your job is to predict whether the "
                "Challenger's hidden count is More or Less before losing your 5 lives. Because "
                "every revealed Challenger slides into the Anchor slot for the next round, reading "
                "the exact metric label on both cards is the single highest-leverage habit in the "
                "mode."
            ),
            "table_id": "more-or-less-metrics-table-heading",
            "table_h2": "VERIFIED TRANSFERMARKT CAREER BENCHMARKS ACROSS ALL 8 METRICS",
            "table_pill": "8 COUNT METRICS · ZERO TIES · 5 LIVES",
            "table_headers": [
                "Verified Player",
                "Club Apps / Goals / Assists",
                "Int'l Caps / Goals",
                "Career Totals & Tactical Cue",
            ],
            "table_rows": [
                (
                    "Robert Lewandowski",
                    "825 apps · 610 goals · 155 assists",
                    "160 caps · 86 goals",
                    "985 career apps / 696 goals — elite striker benchmark where Club Goals tower over most players' International Caps.",
                ),
                (
                    "Mohamed Salah",
                    "657 apps · 323 goals · 162 assists",
                    "105 caps · 59 goals",
                    "762 career apps / 382 goals — high-volume winger whose Club Assists (162) even outpace his International Caps (105).",
                ),
                (
                    "Neymar",
                    "611 apps · 366 goals · 227 assists",
                    "128 caps · 79 goals",
                    "739 career apps / 445 goals — rare playmaker-scorer whose 227 Club Assists exceed many forwards' career goal counts.",
                ),
                (
                    "Luka Modrić",
                    "Club veteran (5 clubs)",
                    "190 caps · 28 goals",
                    "1,075 career apps / 120 goals / 141 assists — classic trap card: massive caps and appearances, modest goal totals.",
                ),
                (
                    "Raúl Jiménez",
                    "546 apps · 172 goals · 58 assists",
                    "119 caps · 42 goals",
                    "665 career apps / 214 goals — reliable benchmark for veteran CONCACAF internationals with 100+ caps.",
                ),
                (
                    "Vinicius Junior",
                    "399 apps · 126 goals · 93 assists",
                    "41 caps · 10 goals",
                    "440 career apps / 136 goals — younger superstar profile: strong club output, much lower International Caps and Goals.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "THE 8 COMPARABLE METRICS",
                    "title": "Understand the Three Scale Tiers Before Clicking More or Less",
                    "paragraphs": [
                        "Every matchup in More or Less draws from eight strictly defined integer count categories in Playmaker's Transfermarkt summary ledger: Career Appearances, Club Appearances, Career Goals, Club Goals, Career Assists, Club Assists, International Caps, and International Goals. No percentages, market values, or per-90 averages appear in the chain—only verified integer counts.",
                        "The fastest way to protect your 5 lives is to group those eight metrics into three rough numerical tiers. Tier 1 contains Career Appearances and Club Appearances, where established European regulars routinely sit between 400 and 1,000+. Tier 2 contains Career Goals, Club Goals, Career Assists, Club Assists, and International Caps, where totals depend heavily on position and age (usually 60 to 350 for stars, though generational strikers like Lewandowski reach 610 club goals). Tier 3 is International Goals, where even prolific national-team forwards often sit between 10 and 85.",
                        "Notice one structural rule built directly into Playmaker's puzzle engine: consecutive nodes never repeat the same player, never repeat the exact same stat category, and never tie. That means you are constantly comparing across categories—for example, Luka Modrić's 190 International Caps against Vinicius Junior's 126 Club Goals, or Mohamed Salah's 162 Club Assists against Raúl Jiménez's 172 Club Goals. Cross-metric intuition beats memorizing raw trivia lists every time.",
                    ],
                    "tip": "Always read both stat labels before looking at the player faces: a 38-year-old defender's Career Appearances will crush a 24-year-old striker's Career Goals.",
                },
                {
                    "num": "02",
                    "badge": "SLIDING-CHAIN MECHANICS",
                    "title": "Use the 3.5x Ratio Window to Read Close Matchups",
                    "paragraphs": [
                        "Playmaker's More or Less generator deliberately prioritizes thought-provoking matchups where the higher and lower values sit within a 3.5x ratio whenever eligible stars are available. That design prevents boring blowouts like 900 Career Appearances versus 4 International Goals from dominating the board, which also means most rounds sit inside a competitive band where age, role, and national-team longevity decide the answer.",
                        "Because the Challenger on Round N becomes the Anchor on Round N+1, treat every reveal as calibration for the next card. Suppose Round 3 reveals Neymar's 227 Career Assists and Round 4 pairs him with Raúl Jiménez's Career Goals (214). Both numbers live in the low 200s, so you have to weigh Neymar's elite playmaking longevity across Santos, Barcelona, PSG, and Al-Hilal against Jiménez's combined club and Mexico output across CF América, Atlético de Madrid, Benfica, Wolves, and Fulham.",
                        "Keyboard players can also keep a clean rhythm without misclicks: Playmaker binds the Up Arrow key to More and the Down Arrow key to Less. Pausing two seconds to check the player's position and nationality badge—especially whether they play for a heavy-fixture confederation like UEFA, CONMEBOL, or CONCACAF—cuts impulsive errors dramatically.",
                    ],
                    "tip": "When a matchup feels close, check the Challenger's age curve first: players who debuted at 17–18 accumulate 500+ club appearances far earlier than late bloomers.",
                },
                {
                    "num": "03",
                    "badge": "COMMON RULE TRAPS",
                    "title": "Four Traps That Cost Players Their 5-Life Streak",
                    "paragraphs": [
                        "Trap 1: Confusing Club Totals with Career Totals. In Playmaker's dataset, Career Appearances equals Club Appearances plus International Caps (for example, Mohamed Salah has 657 Club Appearances and 105 International Caps, giving 762 Career Appearances). Likewise, Career Goals combines club and senior international strikes (Salah: 323 + 59 = 382). Missing the word 'Club' versus 'Career' on a close card is the #1 unforced error.",
                        "Trap 2: Overestimating International Goals for Midfielders and Wingers. Even Ballon d'Or legends like Luka Modrić hold 190 International Caps but 28 International Goals. If the Anchor sits around 45–60, a creative midfielder's International Goals is almost always Less, whereas their International Caps is almost always More.",
                        "Trap 3: Underestimating Modern Full-Backs and Playmakers on Assists. Elite creative forwards and midfielders routinely clear 140–225 Club Assists (Neymar 227, Salah 162, Lewandowski 155), which beats the International Caps of almost every active player outside the 150-cap legends club.",
                        "Trap 4: Forgetting Zero-Tie Enforcement and Fixed-Answer Verification. Because every pair is pre-verified to have unequal values from Transfermarkt profiles updated to June 2026, you never need to hedge for a draw. More or Less is a fixed-answer mode (no automated VAR appeals); if you ever spot a profile anomaly, use the in-game Report Issue button or /report-bug.html.",
                    ],
                    "tip": "Mentally split every player into four buckets: Striker, Creative Winger/AM, Deep Midfielder/Defender, or Goalkeeper. Role explains 80% of cross-metric swings.",
                },
            ],
            "faqs": [
                (
                    "How many rounds and lives are in a daily More or Less puzzle?",
                    "Every daily More or Less puzzle runs for 10 rounds (11 players in a sliding chain) and starts you with 5 lives. Each correct pick scores 1 point, and each wrong pick deducts 1 life.",
                ),
                (
                    "Which exact stats can appear in More or Less?",
                    "More or Less compares eight verified integer count stats from Transfermarkt: Club Goals, Club Appearances, Club Assists, International Caps, International Goals, Career Appearances, Career Goals, and Career Assists.",
                ),
                (
                    "Can two consecutive players ever have the same stat value in More or Less?",
                    "No. Playmaker's deterministic generator enforces distinct players, distinct stat categories, and strictly unequal values on every consecutive pair so every round has one unambiguous answer.",
                ),
                (
                    "What is the difference between Club Goals and Career Goals in More or Less?",
                    "Club Goals counts verified senior club competitions only, whereas Career Goals combines verified senior club goals and senior international goals.",
                ),
                (
                    "Can I play More or Less with keyboard shortcuts?",
                    "Yes. Press the Up Arrow key to select More or the Down Arrow key to select Less while progressing through the 10-round chain.",
                ),
                (
                    "When does More or Less reset and how far back does the archive go?",
                    "More or Less resets daily at 00:00 UTC alongside all 12 Playmaker modes and includes a playable 7-day back-in-time archive.",
                ),
            ],
        },
        "es": {
            "route_key": "more_or_less_strategy",
            "game_id": "more_or_less",
            "accent": "#fb7185",
            "icon": "leaderboard",
            "title": "Guía de Estrategia de Más o Menos: Estadísticas | Playmaker",
            "description": (
                "Domina Más o Menos en Playmaker: las 8 métricas de Transfermarkt, mecánica de "
                "cadena deslizante, ejemplos verificados y táctica para 5 vidas."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "MÁS O MENOS",
            "subtitle": (
                "Cómo superar las 10 rondas de la cadena deslizante en Playmaker dominando las 8 "
                "estadísticas verificadas de Transfermarkt y evitando las trampas cruzadas."
            ),
            "crumb_label": "Estrategia de Más o Menos",
            "cta_label": "Jugar Más o Menos Hoy",
            "summary_label": "CÓMO FUNCIONA MÁS O MENOS EN PLAYMAKER",
            "summary_body": (
                "Más o Menos es el puzzle diario de Playmaker con 10 rondas de comparación "
                "estadística en cadena deslizante. Cada día a las 00:00 UTC, el generador "
                "determinista construye una cadena de 11 nodos a partir de perfiles verificados "
                "de Transfermarkt actualizados a junio de 2026. La Ronda 1 muestra un jugador "
                "base con su estadística revelada frente a un retador con otra métrica oculta. "
                "Debes predecir si la cifra oculta es Más o Menos antes de agotar tus 5 vidas. "
                "Como cada retador revelado pasa a ser la carta base de la siguiente ronda, leer "
                "con atención el rótulo exacto de ambas estadísticas es la clave para completar "
                "el 10/10."
            ),
            "table_id": "more-or-less-metrics-table-heading",
            "table_h2": "REFERENCIAS VERIFICADAS DE TRANSFERMARKT EN LAS 8 MÉTRICAS",
            "table_pill": "8 MÉTRICAS · SIN EMPATES · 5 VIDAS",
            "table_headers": [
                "Futbolista Verificado",
                "Clubes (PJ / Goles / Asist.)",
                "Selección (PJ / Goles)",
                "Totales de Carrera y Lectura Táctica",
            ],
            "table_rows": [
                (
                    "Robert Lewandowski",
                    "825 PJ · 610 goles · 155 asist.",
                    "160 PJ · 86 goles",
                    "985 partidos totales / 696 goles — referente de delantero: sus Goles en Clubes superan casi cualquier cifra internacional.",
                ),
                (
                    "Mohamed Salah",
                    "657 PJ · 323 goles · 162 asist.",
                    "105 PJ · 59 goles",
                    "762 partidos totales / 382 goles — extremo de enorme volumen cuyas Asistencias en Clubes (162) superan sus Partidos Internacionales (105).",
                ),
                (
                    "Neymar",
                    "611 PJ · 366 goles · 227 asist.",
                    "128 PJ · 79 goles",
                    "739 partidos totales / 445 goles — sus 227 Asistencias en Clubes superan los goles totales de muchos atacantes.",
                ),
                (
                    "Luka Modrić",
                    "Veterano (5 clubes)",
                    "190 PJ · 28 goles",
                    "1,075 partidos totales / 120 goles / 141 asist. — carta trampa clásica: récord de partidos y selección, pero pocos goles internacionales.",
                ),
                (
                    "Raúl Jiménez",
                    "546 PJ · 172 goles · 58 asist.",
                    "119 PJ · 42 goles",
                    "665 partidos totales / 214 goles — referencia muy útil para delanteros de México y CONCACAF con más de 100 partidos internacionales.",
                ),
                (
                    "Vinicius Junior",
                    "399 PJ · 126 goles · 93 asist.",
                    "41 PJ · 10 goles",
                    "440 partidos totales / 136 goles — perfil joven de élite: alto volumen en clubes, pero cifras bajas en selección.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "LAS 8 MÉTRICAS COMPARABLES",
                    "title": "Domina los Tres Escalones Numéricos Antes de Elegir",
                    "paragraphs": [
                        "Cada duelo de Más o Menos utiliza exactamente ocho contadores enteros verificados en el archivo de carrera de Transfermarkt: Partidos Totales, Partidos en Clubes, Goles Totales, Goles en Clubes, Asistencias Totales, Asistencias en Clubes, Partidos Internacionales y Goles Internacionales. Nunca aparecen promedios ni valores de mercado, solo totales enteros verificados.",
                        "La estrategia más rentable para cuidar tus 5 vidas es clasificar esas ocho métricas en tres escalones de magnitud. En el escalón superior están Partidos Totales y Partidos en Clubes, donde los titulares consolidados en Europa o América suelen moverse entre 400 y más de 1,000 partidos. En el escalón medio conviven Goles Totales, Goles en Clubes, Asistencias Totales, Asistencias en Clubes y Partidos Internacionales, con cifras muy sensibles a la posición y la edad (habitualmente de 60 a 350, salvo goleadores de carrera como Lewandowski con 610 goles en clubes). En el escalón inferior están los Goles Internacionales, donde incluso delanteros muy prolíficos suelen moverse entre 10 y 85.",
                        "Recuerda una regla clave del generador de Playmaker: dos cartas consecutivas nunca repiten futbolista, nunca repiten la misma categoría estadística y nunca empatan. Eso significa que casi siempre compararás métricas cruzadas —por ejemplo, los 190 Partidos Internacionales de Luka Modrić frente a los 126 Goles en Clubes de Vinicius Junior, o las 162 Asistencias en Clubes de Mohamed Salah frente a los 172 Goles en Clubes de Raúl Jiménez.",
                    ],
                    "tip": "Lee siempre ambos rótulos estadísticos antes de mirar la foto del jugador: los Partidos Totales de un mediocampista veterano superan casi siempre los Goles Totales de un delantero joven.",
                },
                {
                    "num": "02",
                    "badge": "CADENA DESLIZANTE Y PROPORCIONES",
                    "title": "Cómo Leer Duelos Ajustados en la Ventana de 3.5x",
                    "paragraphs": [
                        "El algoritmo de Más o Menos prioriza enfrentamientos competitivos donde el valor mayor y el menor se mantienen dentro de una proporción de 3.5x siempre que haya candidatos elegibles. Así evita rondas triviales y convierte cada turno en una lectura táctica real de edad, posición y peso en selección nacional.",
                        "Como el retador de la Ronda N pasa automáticamente al lugar base de la Ronda N+1, utiliza cada revelación como ancla mental. Si la Ronda 3 muestra las 227 Asistencias en Clubes de Neymar y la Ronda 4 lo enfrenta a los Goles Totales de Raúl Jiménez (214), ambos números viven en la franja baja de los 200: ahí pesa el recorrido de Neymar en Santos, Barcelona, PSG y Al-Hilal frente a la suma de clubes (América, Atlético de Madrid, Benfica, Wolves y Fulham) y selección mexicana de Jiménez.",
                        "En escritorio puedes jugar con fluidez usando las teclas de flecha: Arriba selecciona Más y Abajo selecciona Menos. Tomarte dos segundos para revisar posición, edad y confederación (UEFA, CONMEBOL o CONCACAF) reduce drásticamente los fallos por impulso.",
                    ],
                    "tip": "Ante una duda cerrada, evalúa cuándo debutó el futbolista en primera división: quienes irrumpen a los 17–18 años acumulan 500+ partidos mucho antes.",
                },
                {
                    "num": "03",
                    "badge": "TRAMPAS FRECUENTES",
                    "title": "Cuatro Errores que Rompen Rachas en Más o Menos",
                    "paragraphs": [
                        "Trampa 1: Confundir cifras de Clubes con Totales de Carrera. En Playmaker, Partidos Totales suma Partidos en Clubes más Partidos Internacionales (Mohamed Salah registra 657 + 105 = 762). Igual ocurre con Goles Totales (Salah: 323 + 59 = 382). Pasar por alto la palabra «Clubes» frente a «Totales» es el fallo no forzado más común.",
                        "Trampa 2: Sobreestimar los Goles Internacionales de mediocampistas y extremos. Figuras legendarias como Luka Modrić acumulan 190 Partidos Internacionales pero 28 Goles Internacionales. Frente a una base de 50 o más, los goles con selección de un organizador casi siempre serán Menos.",
                        "Trampa 3: Subestimar las asistencias de creadores veteranos. Estrellas ofensivas como Neymar (227), Salah (162) o Lewandowski (155) superan en asistencias los partidos internacionales de la gran mayoría de jugadores en activo.",
                        "Trampa 4: Dudar por un posible empate. Todas las parejas están preverificadas sin empates con datos de Transfermarkt actualizados a junio de 2026. Al ser un modo de respuesta fija (sin apelación VAR automática), cualquier incidencia de datos puede enviarse mediante Reportar Problema o /es/report-bug.html.",
                    ],
                    "tip": "Clasifica mentalmente a cada jugador en cuatro perfiles: delantero centro, extremo creativo, mediocampista/defensa o arquero. El rol explica la mayoría de los duelos cruzados.",
                },
            ],
            "faqs": [
                (
                    "¿Cuántas rondas y vidas tiene cada reto diario de Más o Menos?",
                    "Cada reto diario consta de 10 rondas (11 jugadores en cadena deslizante) y comienza con 5 vidas. Cada acierto suma un punto y cada fallo resta 1 vida.",
                ),
                (
                    "¿Qué estadísticas exactas pueden aparecer en Más o Menos?",
                    "Compara ocho métricas enteras verificadas en Transfermarkt: Goles en Clubes, Partidos en Clubes, Asistencias en Clubes, Partidos Internacionales, Goles Internacionales, Partidos Totales, Goles Totales y Asistencias Totales.",
                ),
                (
                    "¿Puede haber empate entre dos cartas consecutivas?",
                    "No. El generador determinista garantiza futbolistas distintos, métricas distintas y valores estrictamente desiguales en cada pareja consecutiva.",
                ),
                (
                    "¿Cuál es la diferencia entre Goles en Clubes y Goles Totales?",
                    "Goles en Clubes contabiliza únicamente competiciones oficiales de clubes sénior, mientras que Goles Totales suma los goles en clubes y los goles oficiales con la selección absoluta.",
                ),
                (
                    "¿Se puede jugar a Más o Menos con atajos de teclado?",
                    "Sí. Pulsa la flecha Arriba para elegir Más o la flecha Abajo para elegir Menos a lo largo de las 10 rondas.",
                ),
                (
                    "¿A qué hora se reinicia Más o Menos y cuántos días tiene el archivo?",
                    "Se reinicia cada día a las 00:00 UTC junto con los 14 modos de Playmaker y ofrece un archivo jugable de los últimos 7 días.",
                ),
            ],
        },
    },
    "transfer_destination_strategy": {
        "en": {
            "route_key": "transfer_destination_strategy",
            "game_id": "transfer_destination",
            "accent": "#39ff14",
            "icon": "alt_route",
            "title": "Transfer Destination Strategy: Career Path Tips | Playmaker",
            "description": (
                "Win Playmaker's Transfer Destination career path quiz: reverse-chronological "
                "rules, Euro fee and year decoding, worked Transfermarkt examples, and 5-life tips."
            ),
            "h1_prefix": "TRANSFER DESTINATION",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to trace a star footballer's career backward step-by-step using Transfermarkt "
                "years, Euro (€) fees, and stepping-stone club patterns without losing your 5 lives."
            ),
            "crumb_label": "Transfer Destination Strategy",
            "cta_label": "Play Today's Transfer Destination",
            "summary_label": "HOW TRANSFER DESTINATION WORKS IN PLAYMAKER",
            "summary_body": (
                "Transfer Destination is Playmaker's daily reverse-chronological career path "
                "puzzle. Unlike career games that hide the player's identity, Transfer Destination "
                "names today's featured footballer up front and starts at their most recent senior "
                "club. Your objective is to trace their qualifying career backward—one club at a "
                "time—before exhausting your 5 lives. Every step gives you verified Transfermarkt "
                "year and Euro (€) fee context updated to June 2026 so you can deduce each prior "
                "selling club logically rather than guessing blindly."
            ),
            "table_id": "transfer-destination-examples-table-heading",
            "table_h2": "WORKED REVERSE-CHRONOLOGICAL PATHS FROM PLAYMAKER'S LEDGER",
            "table_pill": "REVERSE ORDER · EURO (€) CLUES · 5 LIVES",
            "table_headers": [
                "Featured Player",
                "Most Recent → Prior Club",
                "Verified Fee & Year",
                "Reverse-Tracing Clue",
            ],
            "table_rows": [
                (
                    "Anthony Elanga",
                    "Newcastle United ← Nottingham Forest ← Manchester United",
                    "€61.4M (2025) · €22.93M (2023)",
                    "Mid-€20M move in 2023 signals a Premier League stepping-stone transfer out of a Big Six academy.",
                ),
                (
                    "James Maddison",
                    "Tottenham ← Leicester City ← Norwich City ← Coventry",
                    "€46.3M (2023) · €25.0M (2018) · €2.65M (2016)",
                    "Descending fee staircase (€46M → €25M → €2.65M) maps directly from Premier League to Championship to League One.",
                ),
                (
                    "Ferland Mendy",
                    "Real Madrid ← Lyon ← Le Havre AC",
                    "€48.0M (2019) · €5.0M (2017)",
                    "A €5.0M Ligue 1 domestic buy in 2017 points straight to France's famous Ligue 2 academy pipeline (Le Havre AC).",
                ),
                (
                    "Sam Beukema",
                    "Napoli ← Bologna ← AZ Alkmaar",
                    "€31.0M (2025) · €10.88M (2023)",
                    "A €10.88M Italian arrival in 2023 for a Dutch defender strongly signals an Eredivisie exporter like AZ Alkmaar.",
                ),
                (
                    "Charles De Ketelaere",
                    "Atalanta ← Milan ← Club Brugge",
                    "€37.5M (2022) to Milan",
                    "A high-€30M Serie A signing of a Belgian playmaker in 2022 locks onto Pro League champions Club Brugge.",
                ),
                (
                    "Enzo Fernández",
                    "Chelsea ← Benfica ← River Plate",
                    "€121.0M (2023) · €44.25M (2022)",
                    "Classic CONMEBOL-to-Primeira Liga bridge: €44.25M in 2022 points directly to River Plate.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "REVERSE CHRONOLOGICAL DISCIPLINE",
                    "title": "Always Work Strictly Backward From the Current Club",
                    "paragraphs": [
                        "The #1 mistake newcomers make in Transfer Destination is submitting a player's boyhood academy or their most famous club out of order. Every step on the board asks for the immediately preceding club in reverse chronological order—moving from the most recent qualifying transfer back toward where the player's senior journey began.",
                        "Take James Maddison from Playmaker's verified {TD_ROW_COUNT}-row Transfer Destination dataset. Starting at Tottenham, you do not jump straight to Coventry; you step back to Leicester City (€46.3M, 2023), then back to Norwich City (€25.0M, 2018), and finally back to Coventry (€2.65M, 2016). Visualizing the career as a reverse ladder prevents wasted lives on valid clubs submitted one rung too early.",
                        "This reverse flow also makes Transfer Destination an ideal companion to Top Transfers. While Top Transfers isolates a single club's or nation's ten largest permanent fees, Transfer Destination forces you to reconstruct the exact selling-club chain that produced those breakout fees.",
                    ],
                    "tip": "Before typing a club, ask yourself: 'Who received the transfer fee shown on this exact row?' That single question keeps your reverse sequence locked in.",
                },
                {
                    "num": "02",
                    "badge": "DECODING FEE & YEAR CLUES",
                    "title": "Read Transfer Fees and Seasons Like a Scout",
                    "paragraphs": [
                        "Transfer Destination displays the transfer year and verified Euro (€) fee to help you narrow the selling club. Treat those two numbers as a league-and-tier filter before touching the autocomplete box. A €40M–€65M fee in 2023–2025 almost always came from a top-five European selling club or an elite Primeira Liga / Eredivisie exporter (Benfica, Porto, Sporting CP, Ajax, PSV, Feyenoord).",
                        "A €2M–€12M fee three to five years earlier typically points to a classic stepping-stone club: Ligue 2 developers like Le Havre AC (Ferland Mendy, €5.0M to Lyon in 2017), Eredivisie talent factories like AZ Alkmaar (Sam Beukema, €10.88M to Bologna in 2023), English Championship sides like Norwich City (James Maddison, €2.65M from Coventry in 2016), or CONMEBOL/Liga MX academies exporting to Portugal, the Netherlands, or Spain.",
                        "Also check the player's nationality and age at the transfer year. A 20-year-old Argentine midfielder moving to Benfica in 2022 for €44.25M (Enzo Fernández) or a 19-year-old Ecuadorian midfielder moving to Brighton in 2021 (Moisés Caicedo from Independiente del Valle) immediately narrows the map to South America's top Copa Libertadores academies.",
                    ],
                    "tip": "Match the fee band to the selling league: €30M+ usually means top-5 league or Portugal/Netherlands; €2M–€12M often means a domestic feeder or second-tier club.",
                },
                {
                    "num": "03",
                    "badge": "RULE EDGE CASES & CHECK VAR",
                    "title": "Handling Club Naming, Paid Permanent Moves, and Check VAR Appeals",
                    "paragraphs": [
                        "Keep two key rules straight when playing Transfer Destination. First, the game covers verified paid permanent senior transfers recorded on Transfermarkt (updated to June 2026) and excludes loans and free transfers, just as Top Transfers excludes loan moves. Always think about whether a player had an intermediate paid stepping-stone club between two famous clubs.",
                        "Second, use the autocomplete dropdown carefully for clubs with similar names—for instance, Atlético de Madrid vs. Athletic Club, Real Sociedad vs. Real Betis, or Inter vs. Internacional. Playmaker's autocomplete normalizes diacritics and aliases, so typing a distinctive substring like 'Brugge', 'Alkmaar', or 'Havre' gets you to the exact verified club faster than typing 'FC' or 'Real'.",
                        "Finally, Transfer Destination supports live Check VAR appeals right inside the board. You start with 5 lives and can play the last 7 days via the back-in-time archive; if a disputed club move or club-name alias is rejected, tap Check VAR to audit it against verified Transfermarkt career records.",
                    ],
                    "tip": "Type the city or unique club root ('Norwich', 'Coventry', 'Benfica') instead of generic prefixes like 'FC' or 'AC' to avoid autocomplete slips.",
                },
            ],
            "faqs": [
                (
                    "In what direction do you guess clubs in Transfer Destination?",
                    "You always guess strictly in reverse chronological order—starting from the featured player's most recent senior club and stepping backward to their earlier clubs.",
                ),
                (
                    "How many lives do I get in Transfer Destination?",
                    "You start every daily Transfer Destination board with 5 lives. Each wrong club guess deducts 1 life, while every correct club advances you one step further back.",
                ),
                (
                    "What types of transfers are covered in Transfer Destination?",
                    "Transfer Destination is grounded in Transfermarkt records updated to June 2026 and covers verified paid permanent senior transfers, excluding loans and free transfers.",
                ),
                (
                    "How do the Euro (€) fee and year clues help solve a chain?",
                    "The transfer year pins down the exact season and player age, while the Euro fee indicates the selling tier—helping distinguish top-five league sellers from stepping-stone or academy clubs.",
                ),
                (
                    "Does Transfer Destination support Check VAR appeals?",
                    "Yes. Transfer Destination includes Playmaker's live Check VAR appeal button so you can contest a rejected club guess or club-name alias against verified Transfermarkt records.",
                ),
                (
                    "When does Transfer Destination reset each day?",
                    "A new Transfer Destination puzzle unlocks daily at 00:00 UTC with a playable 7-day back-in-time archive.",
                ),
            ],
        },
        "es": {
            "route_key": "transfer_destination_strategy",
            "game_id": "transfer_destination",
            "accent": "#39ff14",
            "icon": "alt_route",
            "title": "Guía de Estrategia de Destino de Fichaje | Playmaker",
            "description": (
                "Domina Destino de Fichaje en Playmaker: orden cronológico inverso, lectura de "
                "años e importes en euros (€), ejemplos de Transfermarkt y táctica con 5 vidas."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "DESTINO DE FICHAJE",
            "subtitle": (
                "Cómo reconstruir paso a paso la trayectoria de una estrella en orden cronológico "
                "inverso usando años, importes en euros (€) y clubes puente verificados."
            ),
            "crumb_label": "Estrategia de Destino de Fichaje",
            "cta_label": "Jugar Destino de Fichaje Hoy",
            "summary_label": "CÓMO FUNCIONA DESTINO DE FICHAJE EN PLAYMAKER",
            "summary_body": (
                "Destino de Fichaje es el puzzle diario de trayectorias en orden cronológico "
                "inverso de Playmaker. A diferencia de otros modos donde el jugador está oculto, "
                "aquí conoces desde el inicio al futbolista destacado y su club sénior más "
                "reciente. Tu reto es retroceder por sus clubes anteriores —uno por uno— antes "
                "de perder tus 5 vidas. Cada salto muestra pistas verificadas de año e importe "
                "en euros (€) procedentes de Transfermarkt (actualizadas a junio de 2026) para "
                "deducir el club vendedor con lógica futbolística."
            ),
            "table_id": "transfer-destination-examples-table-heading",
            "table_h2": "TRAYECTORIAS INVERSAS VERIFICADAS EN EL ARCHIVO DE PLAYMAKER",
            "table_pill": "ORDEN INVERSO · PISTAS EN EUROS (€) · 5 VIDAS",
            "table_headers": [
                "Futbolista",
                "Club Reciente ← Clubes Previos",
                "Importe y Año Verificados",
                "Lectura Táctica del Traspaso",
            ],
            "table_rows": [
                (
                    "Anthony Elanga",
                    "Newcastle United ← Nottingham Forest ← Manchester United",
                    "€61.4M (2025) · €22.93M (2023)",
                    "Un traspaso de €22.93M en 2023 delata un club puente de Premier League antes de volver a la cantera del Manchester United.",
                ),
                (
                    "James Maddison",
                    "Tottenham ← Leicester City ← Norwich City ← Coventry",
                    "€46.3M (2023) · €25.0M (2018) · €2.65M (2016)",
                    "La escalera descendente (€46M → €25M → €2.65M) traza el salto exacto de Premier League a Championship y League One.",
                ),
                (
                    "Ferland Mendy",
                    "Real Madrid ← Lyon ← Le Havre AC",
                    "€48.0M (2019) · €5.0M (2017)",
                    "Una compra doméstica de €5.0M en Francia en 2017 apunta directo a la cantera de Ligue 2 del Le Havre AC.",
                ),
                (
                    "Sam Beukema",
                    "Napoli ← Bologna ← AZ Alkmaar",
                    "€31.0M (2025) · €10.88M (2023)",
                    "Un fichaje de €10.88M en 2023 por un central neerlandés apunta a un exportador clásico de la Eredivisie como AZ Alkmaar.",
                ),
                (
                    "Charles De Ketelaere",
                    "Atalanta ← Milan ← Club Brugge",
                    "€37.5M (2022) al Milan",
                    "Un desembolso de €37.5M desde Italia en 2022 por un mediapunta belga señala de inmediato al Club Brugge.",
                ),
                (
                    "Enzo Fernández",
                    "Chelsea ← Benfica ← River Plate",
                    "€121.0M (2023) · €44.25M (2022)",
                    "Puente clásico de Copa Libertadores a Portugal: €44.25M en 2022 señala sin rodeos a River Plate.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "DISCIPLINA EN ORDEN INVERSO",
                    "title": "Retrocede Siempre un Escalón Exacto Desde el Club Actual",
                    "paragraphs": [
                        "El error más habitual en Destino de Fichaje es escribir demasiado pronto el club formador o el club más famoso del futbolista. Cada casilla exige el club inmediatamente anterior en orden cronológico inverso, caminando hacia atrás desde el último traspaso hasta el punto de partida.",
                        "Observa el ejemplo de James Maddison en nuestro archivo verificado de {TD_ROW_COUNT} filas: partiendo del Tottenham, no saltas directo al Coventry, sino que retrocedes primero al Leicester City (€46.3M, 2023), luego al Norwich City (€25.0M, 2018) y por último al Coventry (€2.65M, 2016). Visualizar la carrera como una escalera inversa evita perder vidas por desorden.",
                        "Esta mecánica complementa a la perfección a Top Fichajes: mientras Top Fichajes agrupa los diez traspasos más caros de un club o selección, Destino de Fichaje te reta a reconstruir la cadena exacta de clubes vendedores que prepararon cada gran salto.",
                    ],
                    "tip": "Antes de enviar un club, pregúntate: «¿Qué club cobró exactamente el importe que aparece en esta fila?». Esa pregunta mantiene el orden inverso bajo control.",
                },
                {
                    "num": "02",
                    "badge": "LECTURA DE IMPORTES Y AÑOS",
                    "title": "Usa el Año y la Cifra en Euros (€) Como Filtro de Liga",
                    "paragraphs": [
                        "Cada paso de Destino de Fichaje muestra el año y la tarifa verificada en euros (€). Lee ambos datos como un radar de liga y escalón competitivo antes de abrir el autocompletado. Un traspaso de €40M a €65M entre 2023 y 2025 casi siempre proviene de un club vendedor de las cinco grandes ligas o de una potencia exportadora de Portugal o Países Bajos (Benfica, Porto, Sporting CP, Ajax, PSV o Feyenoord).",
                        "En cambio, una cifra entre €2M y €12M tres o cinco años antes suele delatar un club puente: formadores de Ligue 2 como Le Havre AC (Ferland Mendy, €5.0M al Lyon en 2017), canteras de la Eredivisie como AZ Alkmaar (Sam Beukema, €10.88M al Bologna en 2023), clubes de Championship como Norwich City (James Maddison) o clubes de Copa Libertadores y Liga MX que exportan talento joven a Europa.",
                        "Cruza además la nacionalidad y la edad en el año del movimiento. Un mediocampista argentino fichado por el Benfica en 2022 por €44.25M (Enzo Fernández) o un ecuatoriano que da el salto al Brighton en 2021 (Moisés Caicedo desde Independiente del Valle) acotan al instante la búsqueda a las grandes canteras sudamericanas.",
                    ],
                    "tip": "Asocia cada franja de importe con su mercado vendedor: €30M+ apunta a grandes ligas o Portugal/Eredivisie; €2M–€12M suele señalar clubes puente o segundas divisiones.",
                },
                {
                    "num": "03",
                    "badge": "REGLAS, AUTOCOMPLETADO Y REVISAR VAR",
                    "title": "Cómo Evitar Fallos de Nombres, Reglas de Traspaso y Usar Revisar VAR",
                    "paragraphs": [
                        "Ten presentes dos reglas importantes al jugar Destino de Fichaje. Primero, el modo contempla traspasos sénior permanentes con coste verificados en Transfermarkt (actualizados a junio de 2026) y excluye cesiones y agentes libres, al igual que Top Fichajes excluye cesiones. Piensa siempre si hubo un paso intermedio pagado entre dos grandes camisetas.",
                        "Segundo, aprovecha el buscador con precisión cuando existan clubes homónimos —por ejemplo, Atlético de Madrid frente a Athletic Club, Real Sociedad frente a Real Betis o Inter frente a Internacional. Escribir la raíz distintiva («Brugge», «Alkmaar», «Havre») es mucho más seguro que escribir prefijos genéricos como «FC» o «Real».",
                        "Por último, Destino de Fichaje incluye apelaciones automáticas con el botón Revisar VAR en vivo. Dispones de 5 vidas por tablero y de un archivo jugable de 7 días; si crees que un club rechazado o un alias sí corresponde a la trayectoria oficial en Transfermarkt, pulsa Revisar VAR para auditarlo al instante.",
                    ],
                    "tip": "Escribe la ciudad o palabra única del club («Norwich», «Coventry», «Benfica») en lugar de prefijos genéricos para evitar errores de selección.",
                },
            ],
            "faqs": [
                (
                    "¿En qué dirección se adivinan los clubes en Destino de Fichaje?",
                    "Siempre en orden cronológico inverso: partes del club sénior más reciente del futbolista y retrocedes paso a paso hasta sus clubes anteriores.",
                ),
                (
                    "¿Cuántas vidas tengo en Destino de Fichaje?",
                    "Comienzas cada tablero diario con 5 vidas. Cada club incorrecto resta 1 vida y cada acierto te permite retroceder un escalón más.",
                ),
                (
                    "¿Qué tipo de movimientos incluye Destino de Fichaje?",
                    "Se basa en registros de Transfermarkt actualizados a junio de 2026 y cubre traspasos sénior permanentes con coste verificado, excluyendo cesiones y agentes libres.",
                ),
                (
                    "¿Cómo ayudan las pistas de año e importe en euros (€)?",
                    "El año ubica la temporada exacta y la edad del futbolista, mientras que el importe en euros revela el nivel del club vendedor o si se trató de un club puente.",
                ),
                (
                    "¿Destino de Fichaje tiene apelación Revisar VAR en vivo?",
                    "Sí. Destino de Fichaje integra el botón Revisar VAR para auditar en tiempo real un club rechazado o un alias frente a los historiales verificados de Transfermarkt.",
                ),
                (
                    "¿Cuándo se renueva Destino de Fichaje?",
                    "Cada día a las 00:00 UTC se publica un nuevo reto junto con el archivo jugable de los últimos 7 días.",
                ),
            ],
        },
    },
    "linem_up_strategy": {
        "en": {
            "route_key": "linem_up_strategy",
            "game_id": "linem_up",
            "accent": "#a3e635",
            "icon": "scoreboard",
            "title": "Lin'em Up Strategy Guide: Missing XI Tactics | Playmaker",
            "description": (
                "Solve Playmaker's Lin'em Up missing starting XI quiz: formation geometry, shirt "
                "numbers, dual-team guesses, UEFA/FIFA match sheets, and 5-life strategy."
            ),
            "h1_prefix": "LIN'EM UP",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to identify all 6 missing starters (3 per team) across 360 verified historic "
                "matches using formation slots, shirt numbers, and nationality hints."
            ),
            "crumb_label": "Lin'em Up Strategy",
            "cta_label": "Play Daily Missing XI Football Quiz (Lin'em Up)",
            "summary_label": "HOW LIN'EM UP WORKS IN PLAYMAKER",
            "summary_body": (
                "Lin'em Up is Playmaker's daily Missing XI football lineup puzzle. Each challenge "
                "loads an iconic match from our 360-match verified archive—spanning 133 UEFA "
                "Champions League ties, 96 Premier League classics, 43 LaLiga fixtures, 30 "
                "Bundesliga clashes, 30 Serie A derbies, 26 Ligue 1 matches, and 2 FA Cup finals—"
                "with 6 missing starters (3 per side) left blank on the tactical pitch. You get "
                "5 lives, every submitted player is checked against both starting XIs "
                "simultaneously, and official starting lineups are verified against Transfermarkt "
                "alongside UEFA, FIFA, and domestic league match records updated to June 2026."
            ),
            "table_id": "linem-up-matches-table-heading",
            "table_h2": "VERIFIED MATCH COVERAGE & CLASSIC FIXTURES IN LIN'EM UP",
            "table_pill": "360 VERIFIED MATCHES · 6 MISSING STARTERS · 5 LIVES",
            "table_headers": [
                "Competition",
                "Verified Matches",
                "Sample Classic Fixture",
                "Key Lineup Solving Cue",
            ],
            "table_rows": [
                (
                    "UEFA Champions League",
                    "133 matches",
                    "Real Madrid vs Atlético de Madrid (2014 & 2016 Finals)",
                    "Final-day XIs often feature famous tactical tweaks—check goalkeeper (#1/#13) and defensive midfield pivots first.",
                ),
                (
                    "Premier League",
                    "96 matches",
                    "Title deciders & Big Six derbies",
                    "Visible teammates on the pitch lock in the exact manager era (e.g., 4-3-3 vs 3-4-2-1).",
                ),
                (
                    "LaLiga",
                    "43 matches",
                    "El Clásico, Madrid derbies & European-race clashes",
                    "Spanish clubs enforce strict 1–25 first-team squad numbers (goalkeepers #1, #13, #25).",
                ),
                (
                    "Bundesliga",
                    "30 matches",
                    "Der Klassiker & top-four deciders",
                    "High-pressing 4-2-3-1 shapes make double-pivot midfielders and inverted wingers easy to anchor.",
                ),
                (
                    "Serie A",
                    "30 matches",
                    "Derby d'Italia, Milan & Rome derbies",
                    "Three-at-the-back systems (3-5-2 / 3-4-1-2) distinguish wing-backs from pure full-backs.",
                ),
                (
                    "Ligue 1 & FA Cup",
                    "28 matches (26 + 2)",
                    "Le Classique & Wembley finals",
                    "Check nationality flags early to separate domestic academy starters from marquee international signings.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "FORMATION & SHIRT NUMBER TRIANGULATION",
                    "title": "Read the Visible 16 Starters Before Guessing a Single Name",
                    "paragraphs": [
                        "Every Lin'em Up board hands you 16 confirmed starters (8 on each team), the exact match date, competition, and both tactical formations. Before typing anyone, scan the 8 visible players on each side to pin down the exact season and manager. Seeing Casemiro, Kroos, and Modrić already filled in for Real Madrid in a 2017 or 2018 Champions League final (such as Juventus vs Real Madrid in 2017 or Real Madrid vs Liverpool in 2018) instantly narrows the remaining three slots.",
                        "Next, combine pitch coordinates with shirt numbers. Goalkeepers almost universally wear #1 (or #13/#25 in LaLiga), central strikers cluster around #9, primary playmakers wear #10, and full-backs frequently hold #2, #3, #12, or #26. When a blank slot sits at left-back with #12 for Real Madrid in 2014–2018 or #26 for Liverpool in 2018–2019, you can solve it with zero guesswork.",
                        "Remember that Lin'em Up checks every guess against BOTH teams simultaneously. While that protects you from clicking the wrong side of the pitch, you should still anchor each guess to a specific blank slot so you never accidentally submit a famous substitute who came off the bench in the 70th minute.",
                    ],
                    "tip": "Only the 11 official kick-off starters count—never waste a life on a super-sub who scored off the bench.",
                },
                {
                    "num": "02",
                    "badge": "USING NATIONALITY & ROLE HINTS",
                    "title": "Crack Tough Midfield and Defensive Slots With Free Hints",
                    "paragraphs": [
                        "In Playmaker, hints are free and carry no life penalty, so there is zero reason to blind-guess a mystery right-back or holding midfielder when you are down to 2 lives. Reveal the nationality flag or tactical role hint on the blank slot first, then cross-reference it with the exact match date.",
                        "Nationality hints are especially decisive in LaLiga, Premier League, and Champions League finals featuring international squads. For example, spotting a Croatian, Brazilian, Uruguayan, or French flag in a specific midfield or defensive slot immediately filters a 25-man squad down to one or two realistic starters.",
                        "Watch out for injury and suspension surprises on historic match nights. Champions League finals and title deciders are famous for backup goalkeepers, makeshift full-backs, or rotated wingers starting ahead of an injured regular. Checking which regular is already visible—or conspicuously missing from the formation—tells you whether a squad player stepped in.",
                    ],
                    "tip": "Use slot hints proactively on defenders and defensive midfielders, where squad rotation and injuries create the trickiest blanks.",
                },
                {
                    "num": "03",
                    "badge": "MATCH-SHEET VERIFICATION",
                    "title": "Why Official UEFA, FIFA & Domestic Match Sheets Decide Edge Cases",
                    "paragraphs": [
                        "Every lineup in Lin'em Up is cross-checked against Transfermarkt and official UEFA, FIFA, and domestic league match records updated to June 2026. Formations reflect the official tactical sheet recorded for kick-off, even if a team shifted shape in-game (for example, a 4-3-3 that defended as a 4-4-2).",
                        "Because of that, focus on the player's actual squad role in that season rather than getting tripped up if a wide forward is plotted slightly higher or lower on the pitch graphic. A winger listed on the right flank of a 4-4-2 and a right-sided attacker in a 4-2-3-1 occupy the same tactical corridor.",
                        "Lin'em Up is a fixed-answer lineup puzzle without automated Check VAR appeals, giving you 5 lives per daily board and a 7-day playable archive. If you ever notice a shirt number or formation discrepancy on a historic fixture, flag it via the in-game Report Issue button or /report-bug.html so it can be audited against official match sheets.",
                    ],
                    "tip": "If two players could fit a blank slot, check the exact match date: a January transfer or summer departure often eliminates one candidate immediately.",
                },
                {
                    "num": "04",
                    "badge": "MISSING XI · ICONIC LINEUPS ARCHIVE",
                    "title": "Iconic Missing XI Lineups Covered Across 360 Verified Matches",
                    "paragraphs": [
                        "Looking for a daily Missing XI football quiz built on verified historic starting lineups rather than fan-edited trivia? Playmaker's Lin'em Up archive spans 360 iconic fixtures verified against Transfermarkt alongside official UEFA, FIFA, and domestic match sheets—covering 133 UEFA Champions League nights, 96 Premier League classics, 43 LaLiga showdowns, 30 Bundesliga clashes, 30 Serie A derbies, 26 Ligue 1 fixtures, and 2 FA Cup finals.",
                        "That archive includes landmark UEFA Champions League finals and knockout turnarounds such as Real Madrid vs Atlético de Madrid (2014 & 2016 Finals), Juventus vs Barcelona (2015 Final), Liverpool 4–0 Barcelona (2019 Semi-Final), Barcelona 2–8 Bayern Munich (2020 Quarter-Final), Manchester City vs Chelsea (2021 Final), Manchester City vs Inter (2023 Final), and Borussia Dortmund vs Real Madrid (2024 Final).",
                        "Because every board displays both teams' confirmed 11-player tactical shapes side by side with 6 missing starters (3 per club), studying era-defining cores—like Barcelona's 2015 treble XI, Real Madrid's Lisbon and Milan finals, or Pep Guardiola's 2023 treble lineup—gives you a repeatable blueprint for solving both European finals and domestic league classics.",
                    ],
                    "tip": "Start with the competition badge and exact match date at the top of the scoreboard to lock in the tournament round and starting XI before making your first Missing XI guess.",
                    "cta_href": "/games/linem_up.html",
                    "cta_text": "Play Today's Missing XI Iconic Lineups Quiz →",
                },
            ],
            "faqs": [
                (
                    "How many missing starters do I need to guess in Lin'em Up?",
                    "Every daily Lin'em Up puzzle hides 6 starters in total—3 from the home team's starting XI and 3 from the away team's starting XI.",
                ),
                (
                    "Do substitutes count in Lin'em Up?",
                    "No. Only the 11 official players who started the match at kick-off count, verified against official UEFA, FIFA, and domestic league match sheets.",
                ),
                (
                    "Does a guess check both teams at once in Lin'em Up?",
                    "Yes. Every player you submit from autocomplete is checked against both starting XIs simultaneously, and wrong guesses deduct 1 of your 5 lives.",
                ),
                (
                    "How many historic matches are in the Lin'em Up archive?",
                    "Playmaker's verified Lin'em Up dataset includes 360 historic matches across the UEFA Champions League (133), Premier League (96), LaLiga (43), Bundesliga (30), Serie A (30), Ligue 1 (26), and FA Cup (2).",
                ),
                (
                    "Do hints cost a life in Lin'em Up?",
                    "No. Slot hints (such as nationality or tactical role) are free and do not deduct any of your 5 lives.",
                ),
                (
                    "When does Lin'em Up reset and can I replay recent days?",
                    "Lin'em Up resets daily at 00:00 UTC and offers a playable 7-day back-in-time archive.",
                ),
            ],
        },
        "es": {
            "route_key": "linem_up_strategy",
            "game_id": "linem_up",
            "accent": "#a3e635",
            "icon": "scoreboard",
            "title": "Guía de Estrategia de Once Inicial: Alineaciones | Playmaker",
            "description": (
                "Domina Once Inicial en Playmaker: resuelve los 6 titulares faltantes con "
                "formación táctica, dorsales, pistas de nacionalidad y actas oficiales."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "ONCE INICIAL",
            "subtitle": (
                "Cómo identificar a los 6 titulares faltantes (3 por equipo) en 360 partidos "
                "históricos verificados combinando dibujo táctico, dorsales y banderas."
            ),
            "crumb_label": "Estrategia de Once Inicial",
            "cta_label": "Jugar al Quiz Diario Missing XI (Once Inicial)",
            "summary_label": "CÓMO FUNCIONA ONCE INICIAL EN PLAYMAKER",
            "summary_body": (
                "Once Inicial es el quiz diario de alineaciones históricas (Missing XI) de "
                "Playmaker. Cada tablero presenta un partido emblemático de nuestro archivo "
                "verificado de 360 encuentros —133 de UEFA Champions League, 96 de Premier League, "
                "43 de LaLiga, 30 de Bundesliga, 30 de Serie A, 26 de Ligue 1 y 2 de FA Cup— con "
                "6 titulares faltantes (3 por equipo) en el campo táctico. Dispones de 5 vidas, "
                "cada futbolista enviado se comprueba en ambos onces a la vez y las alineaciones "
                "se verifican con Transfermarkt y actas oficiales de la UEFA, la FIFA y ligas "
                "domésticas actualizadas a junio de 2026."
            ),
            "table_id": "linem-up-matches-table-heading",
            "table_h2": "COBERTURA VERIFICADA DE PARTIDOS EN ONCE INICIAL",
            "table_pill": "360 PARTIDOS · 6 TITULARES FALTANTES · 5 VIDAS",
            "table_headers": [
                "Competición",
                "Partidos Verificados",
                "Ejemplo de Partido Clásico",
                "Pista Táctica Clave",
            ],
            "table_rows": [
                (
                    "UEFA Champions League",
                    "133 partidos",
                    "Real Madrid vs Atlético de Madrid (Finales 2014 y 2016)",
                    "Las finales suelen incluir ajustes puntuales: asegura primero al arquero (#1/#13) y al mediocentro defensivo.",
                ),
                (
                    "Premier League",
                    "96 partidos",
                    "Partidos decisivos por el título y derbis del Big Six",
                    "Los 8 titulares visibles revelan de inmediato la temporada exacta y el sistema del entrenador.",
                ),
                (
                    "LaLiga",
                    "43 partidos",
                    "El Clásico, derbis madrileños y duelos europeos",
                    "En España el primer equipo usa dorsales estrictos del 1 al 25 (arqueros con #1, #13 o #25).",
                ),
                (
                    "Bundesliga",
                    "30 partidos",
                    "Der Klassiker y cruces por puestos de Champions",
                    "Los dibujos 4-2-3-1 facilitan ubicar al doble pivote y a los extremos a pierna cambiada.",
                ),
                (
                    "Serie A",
                    "30 partidos",
                    "Derby d'Italia y clásicos de Milán y Roma",
                    "Las defensas de tres centrales (3-5-2 / 3-4-1-2) separan claramente carrileros de laterales clásicos.",
                ),
                (
                    "Ligue 1 y FA Cup",
                    "28 partidos (26 + 2)",
                    "Le Classique y finales en Wembley",
                    "Las pistas de nacionalidad distinguen rápido a canteranos locales de fichajes internacionales.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "TRIANGULACIÓN DE POSICIÓN Y DORSAL",
                    "title": "Lee los 16 Titulares Visibles Antes de Enviar tu Primer Nombre",
                    "paragraphs": [
                        "Cada tablero de Once Inicial te entrega 16 titulares confirmados (8 por bando), la fecha exacta del partido, la competición y ambas formaciones tácticas. Antes de escribir un solo nombre, revisa esos 8 compañeros visibles en cada equipo para ubicar con precisión la temporada y el cuerpo técnico —por ejemplo, en finales de Champions como Juventus vs Real Madrid (2017) o Real Madrid vs Liverpool (2018).",
                        "A continuación, cruza la posición en el campo con el dorsal. Los arqueros llevan casi siempre el #1 (o #13/#25 en LaLiga), el delantero centro suele portar el #9, el enganche el #10 y los laterales dorsales muy reconocibles como #2, #3, #12 o #26. Un hueco en el lateral izquierdo con el #12 en el Real Madrid de 2014–2018 o el #26 en el Liverpool de 2018–2019 se resuelve al instante.",
                        "Recuerda que cada respuesta se evalúa en AMBOS equipos a la vez. Aunque eso evita confusiones de bando, vincula siempre tu intento a una casilla vacía concreta para no gastar vidas nombrando a un suplente famoso que entró en la segunda parte.",
                    ],
                    "tip": "Solo cuentan los 11 titulares que iniciaron el partido desde el pitazo inicial: nunca arriesgues una vida por un revulsivo que entró desde el banco.",
                },
                {
                    "num": "02",
                    "badge": "PISTAS DE NACIONALIDAD Y ROL",
                    "title": "Desbloquea Casillas Difíciles Con Pistas Gratuitas",
                    "paragraphs": [
                        "En Playmaker las pistas son gratuitas y no restan vidas, así que nunca conviene adivinar a ciegas un lateral derecho o un volante de contención cuando te quedan 2 vidas. Revela primero la pista de nacionalidad o rol táctico en la casilla vacía y crúzala con la fecha exacta del encuentro.",
                        "Las banderas son decisivas en plantillas multinacionales de Champions League, Premier League y LaLiga. Detectar una bandera argentina, brasileña, uruguaya, croata o francesa en un puesto concreto reduce un plantel de 25 futbolistas a uno o dos titulares reales.",
                        "Presta atención también a lesiones y sanciones en noches históricas: muchas finales o clásicos tuvieron un arquero suplente, un central improvisado o un extremo de rotación en el once titular.",
                    ],
                    "tip": "Usa pistas de forma proactiva en defensores y mediocentros, donde las lesiones y rotaciones generan las casillas menos obvias.",
                },
                {
                    "num": "03",
                    "badge": "ACTAS OFICIALES UEFA Y FIFA",
                    "title": "Cómo Resuelven los Casos Límite las Actas Oficiales",
                    "paragraphs": [
                        "Todas las alineaciones de Once Inicial se contrastan con Transfermarkt y actas oficiales de la UEFA, la FIFA y ligas domésticas actualizadas a junio de 2026. El dibujo refleja la hoja táctica oficial del saque inicial, incluso si un equipo cambió de esquema durante el partido.",
                        "Por eso conviene pensar en la zona real de influencia del futbolista durante esa temporada (por ejemplo, un extremo derecho en 4-4-2 ocupa el mismo carril que en un 4-2-3-1) en lugar de dudar por pequeños desplazamientos gráficos.",
                        "Once Inicial es un modo de respuesta fija (sin botón de Revisar VAR automático) con 5 vidas por reto diario y 7 días de archivo jugable. Si alguna vez detectas un dorsal o posición discutible en un partido histórico, puedes reportarlo desde Reportar Problema o /es/report-bug.html.",
                    ],
                    "tip": "Si dudas entre dos jugadores para una misma casilla, mira la fecha exacta del partido: un traspaso de enero o una salida de verano descarta de inmediato a uno de ellos.",
                },
                {
                    "num": "04",
                    "badge": "MISSING XI · ALINEACIONES ICÓNICAS",
                    "title": "Alineaciones Históricas (Missing XI) en 360 Partidos Verificados",
                    "paragraphs": [
                        "Si buscas un quiz diario de Missing XI y alineaciones históricas respaldado por actas oficiales y no por listas sin contrastar, el archivo de Once Inicial en Playmaker reúne 360 encuentros verificados con Transfermarkt y registros oficiales de la UEFA, la FIFA y ligas domésticas: 133 noches de UEFA Champions League, 96 clásicos de Premier League, 43 duelos de LaLiga, 30 de Bundesliga, 30 de Serie A, 26 de Ligue 1 y 2 finales de FA Cup.",
                        "Entre las alineaciones icónicas verificadas figuran finales y remontadas memorables de la UEFA Champions League como Real Madrid vs Atlético de Madrid (Finales 2014 y 2016), Juventus vs Barcelona (Final 2015), Liverpool 4–0 Barcelona (Semifinal 2019), Barcelona 2–8 Bayern Múnich (Cuartos 2020), Manchester City vs Chelsea (Final 2021), Manchester City vs Inter (Final 2023) y Borussia Dortmund vs Real Madrid (Final 2024).",
                        "Como cada tablero muestra ambos esquemas titulares de 11 jugadores en paralelo con 6 titulares ocultos (3 por club), repasar bloques legendarios —como el Barça del triplete 2015, el Real Madrid de Lisboa y Milán o el Manchester City campeón de 2023— te permite descifrar mucho más rápido tanto finales europeas como clásicos domésticos.",
                    ],
                    "tip": "Comprueba siempre la competición y la fecha exacta en el marcador superior para ubicar la ronda del torneo y el once titular antes de tu primer intento de Missing XI.",
                    "cta_href": "/es/games/linem_up.html",
                    "cta_text": "Jugar Hoy a Once Inicial (Quiz Missing XI) →",
                },
            ],
            "faqs": [
                (
                    "¿Cuántos titulares faltantes debo adivinar en Once Inicial?",
                    "Cada puzzle diario oculta 6 titulares en total: 3 del equipo local y 3 del equipo visitante.",
                ),
                (
                    "¿Cuentan los suplentes que entraron durante el partido?",
                    "No. Únicamente cuentan los 11 futbolistas que iniciaron el partido como titulares según las actas oficiales de la UEFA, la FIFA y ligas domésticas.",
                ),
                (
                    "¿Cada intento se comprueba en ambos equipos a la vez?",
                    "Sí. Cada jugador que seleccionas en el autocompletado se evalúa simultáneamente en ambos onces iniciales, y cada fallo resta 1 de tus 5 vidas.",
                ),
                (
                    "¿Cuántos partidos históricos incluye el archivo de Once Inicial?",
                    "El archivo verificado incluye 360 partidos: 133 de UEFA Champions League, 96 de Premier League, 43 de LaLiga, 30 de Bundesliga, 30 de Serie A, 26 de Ligue 1 y 2 de FA Cup.",
                ),
                (
                    "¿Las pistas de casilla cuestan vidas en Once Inicial?",
                    "No. Las pistas de nacionalidad o rol táctico son gratuitas y no descuentan vidas.",
                ),
                (
                    "¿Cuándo sale un nuevo reto de Once Inicial?",
                    "Cada día a las 00:00 UTC se desbloquea una nueva alineación histórica junto con el archivo jugable de 7 días.",
                ),
            ],
        },
    },
    "top_transfers_strategy": {
        "en": {
            "route_key": "top_transfers_strategy",
            "game_id": "top_transfers",
            "accent": "#00f0ff",
            "icon": "payments",
            "title": "Top Transfers Strategy Guide: Club & Nation Fees | Playmaker",
            "description": (
                "Win Playmaker's Top Transfers quiz: permanent-only Transfermarkt rules, Euro (€) "
                "vs GBP (£) fees, 50-nation boards, worked examples, and Check VAR appeals."
            ),
            "h1_prefix": "TOP TRANSFERS",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "Master club and 50-nationality Top 10 transfer boards using Euro (€) accounting, "
                "loan-exclusion discipline, signing-year hints, and live Check VAR verification."
            ),
            "crumb_label": "Top Transfers Strategy",
            "cta_label": "Play Today's Top Transfers",
            "summary_label": "HOW TOP TRANSFERS WORKS IN PLAYMAKER",
            "summary_body": (
                "Top Transfers is Playmaker's flagship transfer-market Wordle challenge. Each "
                "daily board selects either a major European club or one of 50 tracked FIFA "
                "nationalities and hides their 10 most expensive permanent signings in descending "
                "Euro (€) order. You have 5 lives to uncover all 10 slots, free fee and "
                "signing-year hints, and live Check VAR appeals for disputed guesses. Every fee "
                "is grounded strictly in verified Transfermarkt records updated to June 2026 and "
                "excludes pure loan moves."
            ),
            "table_id": "top-transfers-benchmarks-table-heading",
            "table_h2": "VERIFIED TRANSFERMARKT BENCHMARKS ACROSS CLUBS & NATIONALITIES",
            "table_pill": "PERMANENT FEES ONLY · EUROS (€) · 5 LIVES",
            "table_headers": [
                "Player",
                "Verified Permanent Move",
                "Fee (€)",
                "Board & Rule Takeaway",
            ],
            "table_rows": [
                (
                    "Neymar",
                    "Barcelona → Paris Saint-Germain (2017)",
                    "€222.0M",
                    "#1 all-time global, PSG, and Brazil benchmark.",
                ),
                (
                    "Kylian Mbappé",
                    "AS Monaco → Paris Saint-Germain (2018)",
                    "€180.0M",
                    "Initial 2017 loan is excluded; permanent buyout counts in 2018.",
                ),
                (
                    "Florian Wirtz",
                    "Bayer Leverkusen → Liverpool (2025)",
                    "€125.0M",
                    "Germany #1 nationality record in the June 2026 ledger.",
                ),
                (
                    "Enzo Fernández",
                    "Benfica → Chelsea (2023)",
                    "€121.0M",
                    "Argentina #1 permanent fee ahead of Gonzalo Higuaín (€90.0M) and Julián Alvarez (€75.0M).",
                ),
                (
                    "Kepa Arrizabalaga",
                    "Athletic Club → Chelsea (2018)",
                    "€80.0M",
                    "All-time goalkeeper transfer record ahead of Alisson (€72.5M) and Buffon (€52.88M).",
                ),
                (
                    "Jhon Durán",
                    "Aston Villa → Al-Nassr (2025)",
                    "€77.0M",
                    "Colombia #1 ahead of James Rodríguez (€75.0M) and Luis Díaz (€70.0M to Bayern Munich, 2025).",
                ),
                (
                    "Hirving Lozano",
                    "PSV Eindhoven → Napoli (2019)",
                    "€50.0M",
                    "Mexico #1 ahead of Edson Álvarez (€38.0M), Raúl Jiménez (€38.0M), and Santiago Gimenez (€32.0M, 2025).",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "ERA ANCHORING & SLOT ORDERING",
                    "title": "Sweep Slots #1–#6 From Marquee Spending Windows First",
                    "paragraphs": [
                        "Because transfer inflation accelerated sharply after 2017, slots #1 through #6 on almost every club and nationality board belong to the 2017–2026 window. Start by locking in the obvious record signings from a club's heaviest investment cycles—such as Chelsea's 2022–2023 rebuild (Enzo Fernández €121.0M, Moisés Caicedo €116.0M), Real Madrid's 2019–2023 window (Jude Bellingham €127.0M), or Liverpool's 2022–2025 signings (Florian Wirtz €125.0M, Darwin Núñez €85.0M).",
                        "Once the top half of the leaderboard is visible, inspect the Euro (€) ceiling of slot #6 or #7 before guessing slots #8–#10. Knowing whether #10 sits at €65M (for a super-club) or €18M (for a mid-sized nation like Chile or Paraguay) immediately prevents you from guessing a €30M signing on a €60M+ board—or overlooking a historic €25M signing from 2001 like Marcelo Salas (Lazio → Juventus, €25.0M) or Gianluigi Buffon (Parma → Juventus, €52.88M).",
                        "On nationality boards (50 tracked FIFA nations), remember that the same player can appear more than once if they logged multiple top-10 permanent fees—for example, Romelu Lukaku appears five times across our verified permanent transfer ledger, and Luis Díaz logged both Porto → Liverpool (€49.0M, 2022) and Liverpool → Bayern Munich (€70.0M, 2025).",
                    ],
                    "tip": "Read the gap between #1 and #10 using the free fee hint before spending lives on the bottom three slots—it reveals the exact price floor of the board.",
                },
                {
                    "num": "02",
                    "badge": "LOAN EXCLUSION & EURO NORMALIZATION",
                    "title": "Avoid the Two Classic Transfermarkt Rule Traps",
                    "paragraphs": [
                        "Rule Trap 1: Pure loans never count. Top Transfers ranks permanent non-loan transfers only. Whenever a marquee player joined on an initial loan with an option or obligation to buy—most famously Kylian Mbappé's 2017 loan from AS Monaco to PSG—Playmaker records only the permanent transfer (€180.0M in 2018). Pure loan spells (such as Romelu Lukaku's temporary returns to Inter and Roma) are excluded completely.",
                        "Rule Trap 2: Think in Transfermarkt Euros (€), not British pound (£) headlines. English press coverage often bundles hypothetical add-ons in pounds, whereas Transfermarkt records standardized historical Euro fees. That is why Declan Rice (€116.6M) edges Moisés Caicedo (€116.0M), Jude Bellingham sits at €127.0M, and Florian Wirtz sits at €125.0M in our verified June 2026 ledger.",
                        "On Latin American nationality boards, keep 2024–2026 moves front of mind: Jhon Durán (€77.0M) and Luis Díaz (€70.0M) reshaped Colombia's podium, Julián Alvarez (€75.0M) joined Ángel Di María (€75.0M) behind Enzo Fernández and Gonzalo Higuaín for Argentina, Piero Hincapié (€52.0M, 2026) and Willian Pacho (€40.0M, 2024) surged behind Moisés Caicedo for Ecuador, and Santiago Gimenez (€32.0M, 2025) entered Mexico's top four.",
                    ],
                    "tip": "When a signing-year hint shows 2024, 2025, or 2026 on a nationality board, scan Saudi Pro League, Premier League, and Bayern/Atlético/Milan moves first.",
                },
                {
                    "num": "03",
                    "badge": "HINTS & LIVE CHECK VAR",
                    "title": "How to Combine Signing-Year Hints With Check VAR Appeals",
                    "paragraphs": [
                        "Top Transfers offers free fee and signing-year hints with no life penalty. Use the signing-year hint strategically on stubborn bottom-half slots (#7–#10): pairing a year like '2018' with a €72.5M–€80.0M fee on Chelsea or Liverpool instantly reminds you of record goalkeepers Kepa Arrizabalaga (€80.0M) and Alisson (€72.5M), who are easily forgotten when players only think of strikers and wingers.",
                        "Because Top Transfers supports live automated VAR appeals, you can tap Check VAR right inside the board if you believe a rejected guess actually qualifies under Transfermarkt's verified permanent-transfer criteria. The VAR check evaluates diacritic/name aliases and verified fee records in real time, overturning valid appeals without breaking your streak.",
                        "Before appealing, do a quick two-second sanity check: did the player arrive on a pure loan, on a free transfer, or for a fee slightly below slot #10? Checking that first makes every Check VAR click crisp and educational.",
                    ],
                    "tip": "Never forget goalkeepers and center-backs on club boards: Kepa (€80.0M), Alisson (€72.5M), Buffon (€52.88M), and Piero Hincapié (€52.0M) all occupy high-value slots.",
                },
            ],
            "faqs": [
                (
                    "Do loan transfers count in Top Transfers?",
                    "No. Top Transfers tracks verified permanent Transfermarkt transfer fees only and excludes pure loans and loan returns. Loan-to-permanent deals count in the year the permanent transfer was completed.",
                ),
                (
                    "Why are Top Transfers fees shown in Euros (€) instead of pounds (£)?",
                    "Transfermarkt standardizes international transfer fees in Euros (€) at the historical exchange rate so clubs across the Premier League, La Liga, Serie A, Bundesliga, Ligue 1, and global markets can be ranked consistently.",
                ),
                (
                    "How many lives and hints do I get in Top Transfers?",
                    "You start with 5 lives per daily board, and optional fee or signing-year hints are free with no life penalty.",
                ),
                (
                    "How many countries are included in nationality Top Transfers boards?",
                    "Playmaker's verified nationality transfer ledger covers 50 FIFA nationalities—including Brazil, Argentina, Colombia, Mexico, Uruguay, Ecuador, Chile, Paraguay, England, France, Spain, Germany, and Italy.",
                ),
                (
                    "Does Top Transfers support Check VAR appeals?",
                    "Yes. Top Transfers includes Playmaker's live Check VAR appeal button to audit contested answers and spelling aliases against verified Transfermarkt records.",
                ),
                (
                    "How current are Top Transfers records?",
                    "All club and nationality transfer tables in Top Transfers are verified from Transfermarkt and updated to June 2026.",
                ),
            ],
        },
        "es": {
            "route_key": "top_transfers_strategy",
            "game_id": "top_transfers",
            "accent": "#00f0ff",
            "icon": "payments",
            "title": "Estrategia de Top Fichajes: Clubes y Países | Playmaker",
            "description": (
                "Domina Top Fichajes en Playmaker: traspasos permanentes en euros (€), exclusión "
                "de cesiones, 50 nacionalidades FIFA, récords de América Latina y Revisar VAR."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "TOP FICHAJES",
            "subtitle": (
                "Cómo completar el Top 10 de clubes y 50 nacionalidades FIFA usando cifras en "
                "euros (€), exclusión de cesiones, pistas de año y apelaciones al VAR."
            ),
            "crumb_label": "Estrategia de Top Fichajes",
            "cta_label": "Jugar Top Fichajes Hoy",
            "summary_label": "CÓMO FUNCIONA TOP FICHAJES EN PLAYMAKER",
            "summary_body": (
                "Top Fichajes es el gran reto diario de mercado de traspasos de Playmaker. Cada "
                "tablero selecciona un gran club europeo o una de las 50 nacionalidades FIFA "
                "rastreadas y oculta sus 10 traspasos permanentes más caros ordenados en euros "
                "(€). Dispones de 5 vidas para llenar las 10 casillas, pistas gratuitas de importe "
                "y año, y el botón Revisar VAR en vivo para auditar respuestas discutidas. Todos "
                "los registros provienen de Transfermarkt (actualizados a junio de 2026) y "
                "excluyen cesiones puras."
            ),
            "table_id": "top-transfers-benchmarks-table-heading",
            "table_h2": "REFERENCIAS VERIFICADAS DE TRANSFERMARKT EN CLUBES Y SELECCIONES",
            "table_pill": "SOLO TRASPASOS PERMANENTES · EUROS (€) · 5 VIDAS",
            "table_headers": [
                "Futbolista",
                "Traspaso Permanente Verificado",
                "Importe (€)",
                "Clave para el Tablero",
            ],
            "table_rows": [
                (
                    "Neymar",
                    "Barcelona → Paris Saint-Germain (2017)",
                    "€222.0M",
                    "Récord #1 global, del PSG y de Brasil en Top Fichajes.",
                ),
                (
                    "Kylian Mbappé",
                    "AS Monaco → Paris Saint-Germain (2018)",
                    "€180.0M",
                    "La cesión inicial de 2017 no cuenta; computa la compra definitiva de 2018.",
                ),
                (
                    "Florian Wirtz",
                    "Bayer Leverkusen → Liverpool (2025)",
                    "€125.0M",
                    "Récord #1 verificado de Alemania en el archivo de junio de 2026.",
                ),
                (
                    "Enzo Fernández",
                    "Benfica → Chelsea (2023)",
                    "€121.0M",
                    "Récord #1 de Argentina por delante de Gonzalo Higuaín (€90.0M) y Julián Alvarez (€75.0M).",
                ),
                (
                    "Kepa Arrizabalaga",
                    "Athletic Club → Chelsea (2018)",
                    "€80.0M",
                    "Récord histórico de un arquero por delante de Alisson (€72.5M) y Buffon (€52.88M).",
                ),
                (
                    "Jhon Durán",
                    "Aston Villa → Al-Nassr (2025)",
                    "€77.0M",
                    "Líder de Colombia por encima de James Rodríguez (€75.0M) y Luis Díaz (€70.0M al Bayern Munich, 2025).",
                ),
                (
                    "Hirving Lozano",
                    "PSV Eindhoven → Napoli (2019)",
                    "€50.0M",
                    "Líder de México por encima de Edson Álvarez (€38.0M), Raúl Jiménez (€38.0M) y Santiago Gimenez (€32.0M, 2025).",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "ANCLAJE POR ÉPOCAS Y PISO DE PRECIO",
                    "title": "Asegura Primero las Casillas #1–#6 en las Grandes Ventanas de Inversión",
                    "paragraphs": [
                        "Como la inflación del mercado se disparó desde 2017, los puestos #1 a #6 de casi cualquier club o selección pertenecen al periodo 2017–2026. Empieza asegurando los traspasos más evidentes de las ventanas de mayor gasto —como el Chelsea 2022–2023 (Enzo Fernández €121.0M, Moisés Caicedo €116.0M), el Real Madrid 2019–2023 (Jude Bellingham €127.0M) o el Liverpool 2022–2025 (Florian Wirtz €125.0M, Darwin Núñez €85.0M).",
                        "Una vez destapada la mitad superior, observa el precio de la casilla #6 o #7 antes de arriesgar en los puestos #8 a #10. Saber si el #10 ronda €65M (en un gigante europeo) o €18M (en selecciones como Chile o Paraguay) evita desperdiciar vidas en fichajes demasiado baratos o pasar por alto clásicos de 2001 como Marcelo Salas (Lazio → Juventus, €25.0M) o Gianluigi Buffon (Parma → Juventus, €52.88M).",
                        "En los tableros de nacionalidad (50 selecciones FIFA), recuerda que un mismo futbolista puede ocupar más de un lugar si protagonizó varios traspasos millonarios: por ejemplo, Luis Díaz figura tanto por Porto → Liverpool (€49.0M, 2022) como por Liverpool → Bayern Munich (€70.0M, 2025).",
                    ],
                    "tip": "Usa la pista gratuita de importe en el puesto #10 para conocer el piso económico exacto del tablero antes de gastar tus últimas vidas.",
                },
                {
                    "num": "02",
                    "badge": "EXCLUSIÓN DE CESIONES Y EUROS (€)",
                    "title": "Evita las Dos Trampas Clásicas de Transfermarkt",
                    "paragraphs": [
                        "Trampa 1: Las cesiones puras no cuentan. Top Fichajes clasifica únicamente traspasos permanentes definitivos. Si una estrella llegó primero a préstamo con opción u obligación de compra —como Kylian Mbappé en 2017 del AS Monaco al PSG—, Playmaker computa únicamente el fichaje permanente (€180.0M en 2018). Las cesiones simples quedan fuera.",
                        "Trampa 2: Piensa siempre en euros (€) de Transfermarkt y no en titulares en libras (£). La prensa británica suele sumar bonus hipotéticos en libras, mientras que Transfermarkt estandariza las tarifas en euros. Por eso Declan Rice (€116.6M) supera a Moisés Caicedo (€116.0M), Jude Bellingham figura en €127.0M y Florian Wirtz en €125.0M.",
                        "En tableros de América Latina, ten muy presentes los movimientos de 2024–2026: Jhon Durán (€77.0M) y Luis Díaz (€70.0M) renovaron el podio de Colombia; Julián Alvarez (€75.0M) empató a Ángel Di María (€75.0M) detrás de Enzo Fernández y Gonzalo Higuaín en Argentina; Piero Hincapié (€52.0M, 2026) y Willian Pacho (€40.0M, 2024) escoltan a Moisés Caicedo en Ecuador; y Santiago Gimenez (€32.0M, 2025) entró al top 4 de México.",
                    ],
                    "tip": "Si una pista de año marca 2024, 2025 o 2026 en un tablero de selección, revisa primero traspasos a Premier League, Bayern, Atlético, Milan y liga saudí.",
                },
                {
                    "num": "03",
                    "badge": "PISTAS DE AÑO Y REVISAR VAR",
                    "title": "Combina las Pistas Gratuitas Con la Revisión VAR en Vivo",
                    "paragraphs": [
                        "Top Fichajes ofrece pistas gratuitas de importe y año de traspaso sin descontar vidas. Combinar un año como «2018» con un importe de €72.5M–€80.0M en Chelsea o Liverpool desbloquea de inmediato a arqueros récord como Kepa Arrizabalaga (€80.0M) y Alisson (€72.5M), que suelen olvidarse cuando solo pensamos en delanteros.",
                        "Además, Top Fichajes cuenta con apelaciones VAR automáticas en vivo. Si crees que una respuesta rechazada sí cumple los criterios de traspaso permanente en Transfermarkt, pulsa Revisar VAR sin salir del tablero: el motor audita alias de nombres, tildes y registros oficiales al instante para proteger tu racha.",
                        "Antes de apelar, haz una comprobación rápida: ¿el jugador llegó cedido, libre o por debajo del corte del puesto #10? Esa verificación de dos segundos convierte cada consulta al VAR en un acierto seguro.",
                    ],
                    "tip": "No olvides nunca a los arqueros y defensores centrales: Kepa (€80.0M), Alisson (€72.5M), Buffon (€52.88M) y Piero Hincapié (€52.0M) ocupan puestos clave.",
                },
            ],
            "faqs": [
                (
                    "¿Cuentan las cesiones en Top Fichajes?",
                    "No. Top Fichajes contabiliza únicamente traspasos permanentes verificados en Transfermarkt y excluye cesiones puras. Las compras diferidas cuentan en el año en que se ejecuta el fichaje definitivo.",
                ),
                (
                    "¿Por qué todos los importes aparecen en euros (€)?",
                    "Transfermarkt unifica todos los traspasos internacionales en euros (€) a la tasa histórica del movimiento para comparar con precisión ligas europeas y americanas.",
                ),
                (
                    "¿Cuántas vidas y pistas tengo en Top Fichajes?",
                    "Empiezas cada reto diario con 5 vidas, y las pistas de importe o año son gratuitas sin penalización de vidas.",
                ),
                (
                    "¿Cuántas selecciones incluye Top Fichajes por nacionalidad?",
                    "El archivo verificado abarca 50 nacionalidades FIFA, incluyendo Argentina, Brasil, Colombia, México, Uruguay, Ecuador, Chile, Paraguay, España, Francia, Inglaterra, Alemania e Italia.",
                ),
                (
                    "¿Top Fichajes tiene apelación VAR en vivo?",
                    "Sí. Incluye el botón Revisar VAR para auditar en tiempo real cualquier fallo discutido o alias ortográfico frente a los datos verificados de Transfermarkt.",
                ),
                (
                    "¿Hasta qué fecha están actualizados los traspasos?",
                    "Todos los rankings de clubes y selecciones en Top Fichajes están verificados en Transfermarkt y actualizados a junio de 2026.",
                ),
            ],
        },
    },
    "club_connect_strategy": {
        "en": {
            "route_key": "club_connect_strategy",
            "game_id": "club_connect",
            "accent": "#e879f9",
            "icon": "hub",
            "title": "Club Connect Strategy Guide: Guess the Club Quiz | Playmaker",
            "description": (
                "Master Playmaker's Club Connect quiz: decode 5 Transfermarkt signings from "
                "bargain to record fee, use card hints smartly, and protect your 3 lives."
            ),
            "h1_prefix": "CLUB CONNECT",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to identify the mystery buying club from 5 ascending permanent Transfermarkt "
                "signings using arrival years, selling-club hints, and 3-life discipline."
            ),
            "crumb_label": "Club Connect Strategy",
            "cta_label": "Play Today's Club Connect",
            "summary_label": "HOW CLUB CONNECT WORKS IN PLAYMAKER",
            "summary_body": (
                "Club Connect is Playmaker's daily reverse-deduction transfer puzzle. Every day at "
                "00:00 UTC, one mystery buying club is anchored to five verified permanent "
                "Transfermarkt signings (updated to June 2026), ordered strictly from the cheapest "
                "of the five arrivals on Card #1 up to the most expensive signing on Card #5. You "
                "start with Card #1 flipped and 3 lives: each wrong club guess costs 1 life and "
                "automatically reveals the next signing, while optional card hints uncover the "
                "selling club and exact Euro (€) fee. Winning on Card #1 or Card #2 comes down to "
                "treating each player as a league, era, and budget fingerprint."
            ),
            "table_id": "club-connect-benchmarks-table-heading",
            "table_h2": "VERIFIED TRANSFERMARKT BUYING-CLUB SIGNING SIGNATURES",
            "table_pill": "5 ASCENDING SIGNINGS · 3 LIVES · JUNE 2026",
            "table_headers": [
                "Buying Club",
                "Verified Permanent Arrivals",
                "Peak Fee (€)",
                "Club Connect Deduction Cue",
            ],
            "table_rows": [
                (
                    "Liverpool",
                    "Alexander Isak (€145.0M, 2025) · Florian Wirtz (€125.0M, 2025) · Hugo Ekitiké (€95.0M, 2025)",
                    "€145.0M",
                    "Bundle of 2025 Bundesliga/Premier League marquee fees plus 2018–2023 signings like Alisson (€72.5M) and Szoboszlai (€70.0M).",
                ),
                (
                    "Chelsea",
                    "Enzo Fernández (€121.0M, 2023) · Moisés Caicedo (€116.0M, 2023) · Romelu Lukaku (€113.0M, 2021)",
                    "€121.0M",
                    "Multiple €100M+ arrivals clustered in 2021–2023 plus Kepa Arrizabalaga (€80.0M, 2018) from Athletic Club.",
                ),
                (
                    "Real Madrid",
                    "Jude Bellingham (€127.0M, 2023) · Eden Hazard (€120.8M, 2019) · Gareth Bale (€101.0M, 2013)",
                    "€127.0M",
                    "Decade-spanning Galáctico fees across 2013, 2019, and 2023 from Premier League and Bundesliga sellers.",
                ),
                (
                    "Barcelona",
                    "Ousmane Dembélé (€148.0M, 2017) · Philippe Coutinho (€135.0M, 2018) · Antoine Griezmann (€120.0M, 2019)",
                    "€148.0M",
                    "Three consecutive €120M+ summers (2017–2019) immediately following Neymar's €222.0M exit to PSG.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "ASCENDING FEE ARCHITECTURE",
                    "title": "Read Card #1 as a League and Era Filter, Not a Blind Guess",
                    "paragraphs": [
                        "Because Club Connect gives you only 3 lives, firing a rushed guess on Card #1 is the fastest way to burn your safety net. Every board orders its five featured footballers from the lowest permanent transfer fee on Card #1 up to the headline record arrival on Card #5. That ascending structure tells you two things immediately: Card #1 is often a rotation starter, a goalkeeper, or a pre-inflation transfer whose fee sits well below the club's marquee ceiling, while Cards #4 and #5 narrow the field to a handful of elite spenders.",
                        "Before typing any club name, trace the revealed player's permanent senior transfers in your head. Remember that Club Connect uses the same Transfermarkt permanent-transfer ledger as Top Transfers (updated to June 2026), meaning temporary loan destinations never qualify as the mystery club. If Card #1 is Luis Díaz (€49.0M from Porto in January 2022) or Naby Keïta (€60.0M from Leipzig in 2018), ask which club bought permanently from that exact selling club in that exact transfer window.",
                        "When you already know a player moved twice for major fees—such as Romelu Lukaku (Chelsea, Everton, Manchester United, Inter, Napoli)—do not guess randomly between those five clubs on Card #1. Tap the card lightbulb hint first to see the selling club and exact Euro (€) fee, which instantly pins the transfer to one unmistakable buying club.",
                    ],
                    "tip": "Use the card lightbulb hint before risking Life #1 whenever a player made two or more permanent moves above €20M.",
                },
                {
                    "num": "02",
                    "badge": "CARD HINTS & CROSS-CLUB TRIANGULATION",
                    "title": "Combine Selling-Club Clues, Transfer Windows, and Budget Ceilings",
                    "paragraphs": [
                        "The selling-club and Euro-fee hint on each revealed card is your highest-leverage tool in Club Connect. Seeing 'From Benfica · €121.0M' or 'From Brighton · €116.0M' eliminates every rival club immediately, even if you could not recall whether a player's second move was a loan or a permanent deal. Even on mid-tier European clubs, domestic feeder pipelines—such as Portuguese clubs selling to Premier League sides, or Bundesliga clubs selling to Bayern Munich and Liverpool—narrow 130+ possible answer clubs down to two or three realistic buyers.",
                        "Pay close attention to the transfer year shown alongside the fee. Clubs go through distinct spending cycles: Barcelona's post-2017 spree (Dembélé €148.0M, Coutinho €135.0M, Griezmann €120.0M), Chelsea's 2023 rebuild (Enzo Fernández €121.0M, Moisés Caicedo €116.0M), and Liverpool's 2025 overhaul (Alexander Isak €145.0M, Florian Wirtz €125.0M, Hugo Ekitiké €95.0M) each leave unmistakable chronological fingerprints.",
                        "If you do miss on Card #1 and unlock Card #2, stop and intersect both players' permanent buying clubs before submitting again. Very few clubs worldwide share two specific permanent signings in the same price bracket—intersecting Card #1 and Card #2 solves the vast majority of daily and League Mode boards with 2 lives to spare.",
                    ],
                    "tip": "Never guess a club that cannot afford the ascending fee curve: if Card #1 already costs €45M+, the mystery club is almost certainly a Champions League regular or Saudi Pro League spender.",
                },
                {
                    "num": "03",
                    "badge": "LEAGUE PACKS & VERIFICATION",
                    "title": "Sharpen Pattern Recognition in Curated League Mode Packs",
                    "paragraphs": [
                        "Club Connect is one of Playmaker's flagship League Mode experiences, with curated competition packs for the Premier League (23 puzzles), La Liga (13 puzzles), and UEFA Champions League (38 puzzles) hosted directly on dedicated self-canonical pages. Practicing inside a single league lets you memorize club-specific fee ladders—like Tottenham, Arsenal, Newcastle United, Atlético Madrid, and Real Sociedad—without mixing up domestic tiers.",
                        "Because Club Connect tracks permanent fees strictly in Euros (€) from Transfermarkt updated to June 2026, watch out for British pound (£) media headlines that make Premier League arrivals sound cheaper in numerical terms than their Euro equivalents. Always compare the Euro figure on the card hint against the buying club's known Euro record.",
                        "Club Connect supports Playmaker's live Check VAR appeal workflow so you can contest club aliases or edge-case formatting directly on the board while keeping your daily streak and League Mode progress cleanly separated.",
                    ],
                    "tip": "Play the Premier League, La Liga, and Champions League Club Connect packs to drill club transfer ladders without touching your daily streak.",
                },
            ],
            "faqs": [
                (
                    "How many lives and player clues do you get in Club Connect?",
                    "You start with 3 lives and 1 revealed player clue (the cheapest of the 5 featured signings). Each wrong guess deducts 1 life and automatically flips the next player clue in ascending transfer-fee order.",
                ),
                (
                    "Do loan signings count in Club Connect?",
                    "No. Club Connect uses verified permanent Transfermarkt signings updated to June 2026 and excludes temporary loan spells.",
                ),
                (
                    "What do the lightbulb hints on each Club Connect card reveal?",
                    "Clicking the lightbulb hint on any revealed player card uncovers the selling club they arrived from and the verified permanent transfer fee in Euros (€).",
                ),
                (
                    "Does Club Connect support Check VAR appeals?",
                    "Yes. Club Connect includes Playmaker's live Check VAR appeal button to audit contested club aliases against verified Transfermarkt records.",
                ),
                (
                    "Can I play Club Connect filtered by Premier League, La Liga, or Champions League?",
                    "Yes. Playmaker hosts dedicated playable League Mode pages for Premier League (23 puzzles), La Liga (13 puzzles), and Champions League (38 puzzles) with separate progress tracking.",
                ),
                (
                    "When does daily Club Connect reset?",
                    "Daily Club Connect resets at 00:00 UTC every day alongside all 12 Playmaker modes and includes a 7-day back-in-time archive.",
                ),
            ],
        },
        "es": {
            "route_key": "club_connect_strategy",
            "game_id": "club_connect",
            "accent": "#e879f9",
            "icon": "hub",
            "title": "Guía de Estrategia de Conexión de Clubes | Playmaker",
            "description": (
                "Domina Conexión de Clubes en Playmaker: descifra 5 fichajes y traspasos en "
                "Transfermarkt, aprovecha las pistas de carta y protege tus 3 vidas."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "CONEXIÓN DE CLUBES",
            "subtitle": (
                "Cómo identificar el club comprador misterioso a partir de 5 fichajes y traspasos "
                "permanentes en Transfermarkt usando pistas de club vendedor y tus 3 vidas."
            ),
            "crumb_label": "Estrategia de Conexión de Clubes",
            "cta_label": "Jugar Conexión de Clubes Hoy",
            "summary_label": "CÓMO FUNCIONA CONEXIÓN DE CLUBES EN PLAYMAKER",
            "summary_body": (
                "Conexión de Clubes es el puzzle diario de deducción inversa de Playmaker. Cada "
                "día a las 00:00 UTC, un club comprador misterioso se vincula a cinco fichajes y "
                "traspasos permanentes verificados en Transfermarkt (actualizados a junio de 2026), "
                "ordenados de menor a mayor importe desde la Carta #1 hasta la Carta #5. Empiezas "
                "con la primera carta volteada y 3 vidas: cada fallo resta 1 vida y revela el "
                "siguiente fichaje, mientras las pistas de bombilla descubren el club de origen y "
                "la tarifa exacta en euros (€). Acertar en la Carta #1 o #2 consiste en leer la "
                "liga, la época y el perfil presupuestario del plantel."
            ),
            "table_id": "club-connect-benchmarks-table-heading",
            "table_h2": "HUELLAS VERIFICADAS DE CLUBES COMPRADORES EN TRANSFERMARKT",
            "table_pill": "5 FICHAJES ASCENDENTES · 3 VIDAS · JUNIO 2026",
            "table_headers": [
                "Club Comprador",
                "Traspasos Permanentes Verificados",
                "Récord (€)",
                "Pista Táctica en Conexión de Clubes",
            ],
            "table_rows": [
                (
                    "Liverpool",
                    "Alexander Isak (€145.0M, 2025) · Florian Wirtz (€125.0M, 2025) · Hugo Ekitiké (€95.0M, 2025)",
                    "€145.0M",
                    "Bloque récord de 2025 junto a llegadas previas como el arquero/portero Alisson (€72.5M) y Szoboszlai (€70.0M).",
                ),
                (
                    "Chelsea",
                    "Enzo Fernández (€121.0M, 2023) · Moisés Caicedo (€116.0M, 2023) · Romelu Lukaku (€113.0M, 2021)",
                    "€121.0M",
                    "Varios traspasos por encima de €100M entre 2021 y 2023 más Kepa Arrizabalaga (€80.0M, 2018).",
                ),
                (
                    "Real Madrid",
                    "Jude Bellingham (€127.0M, 2023) · Eden Hazard (€120.8M, 2019) · Gareth Bale (€101.0M, 2013)",
                    "€127.0M",
                    "Fichajes galácticos repartidos en 2013, 2019 y 2023 procedentes de Premier League y Bundesliga.",
                ),
                (
                    "Barcelona",
                    "Ousmane Dembélé (€148.0M, 2017) · Philippe Coutinho (€135.0M, 2018) · Antoine Griezmann (€120.0M, 2019)",
                    "€120M–€148M",
                    "Tres veranos consecutivos por encima de €120M (2017–2019) justo tras la salida de Neymar al PSG.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "ESCALERA ASCENDENTE DE IMPORTES",
                    "title": "Usa la Carta #1 como Filtro de Liga y Época Antes de Arriesgar",
                    "paragraphs": [
                        "Como Conexión de Clubes solo concede 3 vidas, enviar una respuesta apresurada en la Carta #1 es el error más costoso del modo. El tablero ordena siempre a los cinco futbolistas desde el fichaje más económico en la Carta #1 hasta el traspaso más caro en la Carta #5. Esa escalera ascendente te da una lectura inmediata: la Carta #1 suele ser un titular de rotación, un arquero o portero clave, o una incorporación previa a la inflación reciente, mientras las Cartas #4 y #5 reducen el universo a unos pocos gigantes.",
                        "Antes de escribir un club, repasa únicamente los traspasos permanentes sénior del jugador. Conexión de Clubes comparte la base permanente de Transfermarkt con Top Fichajes (actualizada a junio de 2026), por lo que las cesiones simples nunca cuentan como club comprador. Si aparece Luis Díaz (€49.0M desde el Porto en enero de 2022) o Naby Keïta (€60.0M desde Leipzig en 2018), pregúntate qué plantilla cerró esa compra definitiva en esa ventana exacta.",
                        "Si el futbolista protagonizó varios traspasos grandes —como Romelu Lukaku por Chelsea, Everton, Manchester United, Inter y Napoli—, no elijas al azar en la Carta #1. Activa primero la pista de bombilla de la tarjeta para ver el club vendedor y el importe exacto en euros (€), lo que identifica al comprador al instante.",
                    ],
                    "tip": "Abre la pista de bombilla antes de gastar tu primera vida siempre que el futbolista haya sumado dos o más traspasos permanentes por encima de €20M.",
                },
                {
                    "num": "02",
                    "badge": "PISTAS DE CARTA Y TRIANGULACIÓN",
                    "title": "Cruza Club Vendedor, Ventana de Mercado y Techo Presupuestario",
                    "paragraphs": [
                        "La pista de club vendedor e importe en euros (€) es la herramienta más potente de Conexión de Clubes. Leer «Desde Benfica · €121.0M» o «Desde Brighton · €116.0M» descarta a todos los rivales de golpe, incluso si dudabas sobre si un movimiento previo fue cesión o compra definitiva. También revela rutas habituales de mercado —como Benfica y Porto hacia la Premier League, o Bundesliga hacia Bayern y Liverpool— que reducen más de 130 clubes posibles a dos o tres candidatos reales.",
                        "Fíjate en el año de cada traspaso. Los ciclos de inversión dejan firmas clarísimas en cada plantel: la oleada del Barcelona entre 2017 y 2019 (Dembélé €148.0M, Coutinho €135.0M, Griezmann €120.0M), la reconstrucción del Chelsea en 2023 (Enzo Fernández €121.0M, Moisés Caicedo €116.0M) y el salto del Liverpool en 2025 (Alexander Isak €145.0M, Florian Wirtz €125.0M, Hugo Ekitiké €95.0M).",
                        "Si fallas en la Carta #1 y se voltea la Carta #2, detente a cruzar los clubes compradores permanentes de ambos jugadores antes de responder de nuevo. Casi ningún club del mundo comparte dos fichajes concretos en el mismo rango de precio, por lo que la intersección de dos cartas resuelve la gran mayoría de tableros con 2 vidas intactas.",
                    ],
                    "tip": "Descarta clubes sin capacidad económica para la curva de precios: si la Carta #1 ya supera los €45M, el club misterioso casi siempre compite en Champions League o Arabia Saudí.",
                },
                {
                    "num": "03",
                    "badge": "PACKS DE LIGA Y VERIFICACIÓN",
                    "title": "Entrena Escaleras de Fichajes en los Packs de Liga Dedicados",
                    "paragraphs": [
                        "Conexión de Clubes cuenta con páginas jugables dedicadas en Modo Liga para Premier League (23 retos), La Liga (13 retos) y Champions League (38 retos). Practicar dentro de una sola competición te ayuda a memorizar las escaleras de fichajes y traspasos de clubes como Arsenal, Tottenham, Atlético de Madrid o Sevilla sin mezclar ligas.",
                        "Todos los importes de Conexión de Clubes están estandarizados en euros (€) según Transfermarkt a junio de 2026. No confundas cifras en libras esterlinas (£) de la prensa inglesa con los euros oficiales que aparecen en las pistas de tarjeta.",
                        "Conexión de Clubes integra el botón Revisar VAR para auditar alias de clubes en tiempo real, y guarda el progreso de cada pack de liga por separado sin afectar tu racha diaria.",
                    ],
                    "tip": "Alterna entre los packs de Premier League, La Liga y Champions League para dominar los fichajes de cada plantel sin tocar tu racha diaria.",
                },
            ],
            "faqs": [
                (
                    "¿Cuántas vidas y pistas de jugadores tienes en Conexión de Clubes?",
                    "Empiezas con 3 vidas y 1 carta revelada (el fichaje más barato de los 5). Cada fallo resta 1 vida y voltea automáticamente el siguiente jugador en orden ascendente de importe.",
                ),
                (
                    "¿Cuentan las cesiones en Conexión de Clubes?",
                    "No. Conexión de Clubes utiliza exclusivamente fichajes y traspasos permanentes verificados en Transfermarkt hasta junio de 2026 y excluye cesiones temporales.",
                ),
                (
                    "¿Qué revelan las pistas de bombilla en cada tarjeta?",
                    "Al pulsar la bombilla en cualquier carta revelada descubres el club vendedor de origen y el importe permanente verificado en euros (€).",
                ),
                (
                    "¿Conexión de Clubes tiene apelación Revisar VAR en vivo?",
                    "Sí. Conexión de Clubes integra el botón Revisar VAR para auditar en tiempo real alias de clubes frente a los registros verificados de Transfermarkt.",
                ),
                (
                    "¿Puedo jugar Conexión de Clubes filtrado por Premier League, La Liga o Champions League?",
                    "Sí. Playmaker ofrece páginas jugables dedicadas para Premier League (23 retos), La Liga (13 retos) y Champions League (38 retos) con progreso independiente.",
                ),
                (
                    "¿Cuándo se reinicia Conexión de Clubes diario?",
                    "Cada día a las 00:00 UTC junto a los 14 modos de Playmaker, con un archivo jugable de los últimos 7 días.",
                ),
            ],
        },
    },
    "player_chain_strategy": {
        "en": {
            "route_key": "player_chain_strategy",
            "game_id": "player_chain",
            "accent": "#38bdf8",
            "icon": "link",
            "title": "Player Chain Strategy Guide: Career Path Tactics | Playmaker",
            "description": (
                "Beat Playmaker's daily Player Chain career puzzle: use safe bridge players "
                "across club chains, unlock nationality clues, and land instant wins."
            ),
            "h1_prefix": "PLAYER CHAIN",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to deduce the Mystery Player of the Day across expanding club chains using "
                "high-percentage bridge footballers, attribute clues, and instant-win timing."
            ),
            "crumb_label": "Player Chain Strategy",
            "cta_label": "Play Today's Player Chain",
            "summary_label": "HOW PLAYER CHAIN WORKS IN PLAYMAKER",
            "summary_body": (
                "Player Chain is Playmaker's daily expanding career-path deduction game. Every day "
                "at 00:00 UTC, one Mystery Player of the Day is hidden behind a 3-to-4-club chain "
                "verified from Transfermarkt senior career records (updated to June 2026). Step 1 "
                "reveals one club; each time you name any valid footballer who played for all "
                "currently active clubs in the chain, you advance to the next club constraint and "
                "shrink the candidate pool. Even better, if you submit the exact Mystery Player "
                "at any step—even Step 1—you trigger an Instant Win before your 5 lives run out."
            ),
            "table_id": "player-chain-examples-table-heading",
            "table_h2": "VERIFIED TRANSFERMARKT PLAYER CHAIN EXAMPLES & BRIDGE PATHS",
            "table_pill": "3–4 CLUB STEPS · INSTANT WIN · 5 LIVES",
            "table_headers": [
                "Verified Mystery Player",
                "Expanding Club Chain",
                "Profile",
                "Smart Bridge-Player Strategy",
            ],
            "table_rows": [
                (
                    "Ronaldo",
                    "Real Madrid → Inter → Barcelona → AC Milan",
                    "Brazil · Attack",
                    "Step 2 (Real Madrid + Inter) accepts safe bridges like Esteban Cambiasso or Wesley Sneijder; Step 3 (+ Barcelona) collapses the pool to Ronaldo and Samuel Eto'o.",
                ),
                (
                    "Michael Owen",
                    "Newcastle United → Stoke City → Real Madrid → Liverpool",
                    "England · Attack",
                    "Step 2 (Newcastle + Stoke) accepts bridges like Joselu or Jonathan Woodgate; adding Real Madrid locks directly onto Owen.",
                ),
                (
                    "Michy Batshuayi",
                    "Chelsea → Marseille → Borussia Dortmund → Valencia",
                    "Belgium · Attack",
                    "Step 2 (Chelsea + Marseille) allows César Azpilicueta or Didier Drogba; Step 3 (+ Dortmund) pinpoints Batshuayi.",
                ),
                (
                    "Bremer",
                    "Juventus → Atlético-MG → Torino",
                    "Brazil · Defender",
                    "A 3-step chain where pairing Juventus with a South American club (Atlético-MG) immediately signals a Brazilian Serie A crossover.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "BRIDGE-PLAYER DISCIPLINE",
                    "title": "Use High-Confidence Bridge Players on Steps 1 and 2 to Unlock Free Information",
                    "paragraphs": [
                        "The biggest rookie mistake in Player Chain is trying to guess the Mystery Player blindly on Step 1 when only one club (for example, Real Madrid or Chelsea) is visible. A giant club has hundreds of valid alumni in Playmaker's Transfermarkt catalog, so a wild Step 1 guess rarely lands an instant win and never buys you extra clues if it misses. Instead, treat Step 1 and Step 2 as low-risk information-gathering turns.",
                        "Submit a rock-solid, unmistakable bridge player who satisfies every club currently on screen. For example, on Day 1's verified chain (Real Madrid → Inter → Barcelona → AC Milan), Step 1 accepts any verified Real Madrid player, while Step 2 (Real Madrid + Inter) accepts iconic bridges such as Clarence Seedorf, Esteban Cambiasso, Achraf Hakimi, or Christian Panucci. Clearing Step 2 safely reveals Club #3 (Barcelona), which instantly collapses the valid pool down to just two forwards: Ronaldo and Samuel Eto'o.",
                        "Never repeat a player you already used in an earlier step—each step requires a fresh valid name—and keep your favorite multi-club journeymen in reserve for Steps 2 and 3 when two major leagues intersect (such as Premier League + Bundesliga or La Liga + Serie A).",
                    ],
                    "tip": "Memorize 5 versatile multi-club bridges (like Zlatan Ibrahimović, Nicolas Anelka, Álvaro Morata, Samuel Eto'o, and João Cancelo) to breeze through 2-club intersections.",
                },
                {
                    "num": "02",
                    "badge": "INSTANT-WIN TIMING & CLUE READING",
                    "title": "Know When to Pivot from Bridge Play to the Mystery Player Instant Win",
                    "paragraphs": [
                        "Every step you clear does more than add a club: Player Chain also unlocks progressive clues about the Mystery Player's nationality and position, and you can tap the hint button if you get stuck on a tricky 3-club intersection. Once you see three clubs plus a nationality or position—such as Chelsea + Marseille + Borussia Dortmund (Belgium, Attack) or Newcastle United + Stoke City + Real Madrid (England, Attack)—stop hunting for another bridge player and fire the Mystery Player directly.",
                        "Watch out for cross-confederation clubs in Step 2 or Step 3. When a South American club like Atlético-MG or River Plate appears alongside Juventus or Chelsea, it almost always points to a specific Brazilian, Argentine, or Uruguayan international rather than a European journeyman. Similarly, Portuguese stepping-stone clubs like Sporting CP or Estoril paired with Premier League sides (West Ham United, Southampton) narrow the search to a very small pool of recent transfers.",
                        "Remember that Player Chain validates against senior club appearances and transfers recorded on Transfermarkt (updated to June 2026). Youth-only academy spells without senior appearances are excluded, so always pick bridge players who actually logged senior minutes for every active club in the chain.",
                    ],
                    "tip": "As soon as a 3-club combination feels unique to one footballer, submit that player immediately—even if you are only on Step 2 or Step 3—for an Instant Win.",
                },
                {
                    "num": "03",
                    "badge": "VAR APPEALS & ABBREVIATED CLUB NAMES",
                    "title": "Handle Short Club Labels and Disputed Senior Spells with Check VAR",
                    "paragraphs": [
                        "Playmaker's Player Chain dataset occasionally displays compact Transfermarkt club names such as 'E. Frankfurt' or 'Atlético-MG'. Always read the exact club badge and constraint text carefully so you do not confuse similarly named clubs (for example, Atlético Madrid vs. Atlético-MG, or Inter vs. Internacional).",
                        "Because you start with 5 lives, you have room to recover from one misremembered loan or spelling slip, but never waste lives repeating the same ambiguous hunch. Check whether a player's stint at the newest club was a senior appearance rather than an unused bench spell.",
                        "Player Chain supports Playmaker's live Check VAR appeal button so you can contest a legitimate senior club bridge directly on the board without losing your daily streak.",
                    ],
                    "tip": "If you are certain a bridge player played senior matches for all active clubs but the catalog rejects them, tap Check VAR instead of burning a second life.",
                },
            ],
            "faqs": [
                (
                    "How do you score an Instant Win in Player Chain?",
                    "If you submit the exact Mystery Player of the Day at any step in the chain—even before reaching the final club—you win immediately.",
                ),
                (
                    "Can I reuse the same bridge player on two different steps of Player Chain?",
                    "No. Each step requires a distinct footballer who played senior matches for every club currently active in the chain.",
                ),
                (
                    "How many lives and steps are in a daily Player Chain puzzle?",
                    "You start with 5 lives, and daily chains typically span 3 to 4 verified senior career clubs from Transfermarkt (updated to June 2026).",
                ),
                (
                    "Does Player Chain support Check VAR appeals?",
                    "Yes. Player Chain includes Playmaker's live Check VAR appeal button to audit contested senior club bridges against verified Transfermarkt records.",
                ),
                (
                    "Do youth academy spells without senior appearances count in Player Chain?",
                    "No. Player Chain is grounded in verified senior club careers on Transfermarkt, so academy-only spells do not satisfy a club constraint.",
                ),
                (
                    "When does daily Player Chain reset?",
                    "Player Chain resets daily at 00:00 UTC alongside all 12 Playmaker modes and includes a 7-day back-in-time archive.",
                ),
            ],
        },
        "es": {
            "route_key": "player_chain_strategy",
            "game_id": "player_chain",
            "accent": "#38bdf8",
            "icon": "link",
            "title": "Guía de Estrategia de Cadena de Jugadores | Playmaker",
            "description": (
                "Supera Cadena de Jugadores en Playmaker: conecta clubes con jugadores puente "
                "seguros, desbloquea pistas de plantel y logra la victoria directa."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "CADENA DE JUGADORES",
            "subtitle": (
                "Cómo deducir al Jugador Misterioso del Día en cadenas crecientes de clubes "
                "combinando futbolistas puente seguros, pistas de posición y victoria instantánea."
            ),
            "crumb_label": "Estrategia de Cadena de Jugadores",
            "cta_label": "Jugar Cadena de Jugadores Hoy",
            "summary_label": "CÓMO FUNCIONA CADENA DE JUGADORES EN PLAYMAKER",
            "summary_body": (
                "Cadena de Jugadores es el puzzle diario de trayectoria progresiva de Playmaker. "
                "Cada día a las 00:00 UTC, un Jugador Misterioso del Día se oculta tras una cadena "
                "de 3 a 4 clubes verificados en Transfermarkt (actualizados a junio de 2026). El "
                "Paso 1 muestra un club inicial; cada vez que nombras a un futbolista válido que "
                "vistió la camiseta de todos los clubes activos en la cadena, desbloqueas el "
                "siguiente club y reduces el universo de candidatos. Además, si aciertas al Jugador "
                "Misterioso exacto en cualquier paso, logras una Victoria Directa al instante."
            ),
            "table_id": "player-chain-examples-table-heading",
            "table_h2": "EJEMPLOS VERIFICADOS DE CADENA DE JUGADORES EN TRANSFERMARKT",
            "table_pill": "3–4 CLUBES · VICTORIA DIRECTA · 5 VIDAS",
            "table_headers": [
                "Jugador Misterioso",
                "Cadena Creciente de Clubes",
                "Perfil",
                "Táctica de Jugador Puente",
            ],
            "table_rows": [
                (
                    "Ronaldo",
                    "Real Madrid → Inter → Barcelona → AC Milan",
                    "Brasil · Ataque",
                    "El Paso 2 (Real Madrid + Inter) admite puentes seguros como Esteban Cambiasso o Wesley Sneijder; al añadir Barcelona solo quedan Ronaldo y Samuel Eto'o.",
                ),
                (
                    "Michael Owen",
                    "Newcastle United → Stoke City → Real Madrid → Liverpool",
                    "Inglaterra · Ataque",
                    "El Paso 2 (Newcastle + Stoke) permite puentes como Joselu o Jonathan Woodgate; al sumarse Real Madrid se define Owen.",
                ),
                (
                    "Michy Batshuayi",
                    "Chelsea → Marseille → Borussia Dortmund → Valencia",
                    "Bélgica · Ataque",
                    "El Paso 2 (Chelsea + Marsella) acepta a Azpilicueta o Drogba; el Paso 3 (+ Dortmund) apunta directo a Batshuayi.",
                ),
                (
                    "Bremer",
                    "Juventus → Atlético-MG → Torino",
                    "Brasil · Defensa",
                    "Cadena de 3 pasos donde cruzar Juventus con Atlético-MG delata al instante un perfil brasileño de Serie A.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "DISCIPLINA DE JUGADORES PUENTE",
                    "title": "Usa Futbolistas Puente Seguros en los Pasos 1 y 2 para Ganar Información",
                    "paragraphs": [
                        "El error más frecuente en Cadena de Jugadores es disparar a ciegas por el Jugador Misterioso en el Paso 1 cuando solo hay un club visible (por ejemplo, Real Madrid o Chelsea). Un gigante europeo tiene cientos de exfutbolistas en el catálogo de Transfermarkt, así que un tiro a ciegas rara vez acierta y consume una de tus 5 vidas sin aportar información nueva. Trata los Pasos 1 y 2 como turnos de exploración de bajo riesgo.",
                        "Envía un jugador puente indiscutible que haya integrado el plantel sénior de todos los clubes activos en pantalla. Por ejemplo, en la cadena verificada del Día 1 (Real Madrid → Inter → Barcelona → AC Milan), el Paso 2 (Real Madrid + Inter) admite nombres segurísimos como Esteban Cambiasso, Clarence Seedorf, Achraf Hakimi o Christian Panucci. Superar ese paso desbloquea el Barcelona y reduce la bolsa válida a solo dos atacantes: Ronaldo y Samuel Eto'o.",
                        "Recuerda que no puedes repetir un futbolista ya usado en un paso anterior. Guarda tus comodines trotamundos favoritos para los Pasos 2 y 3, cuando se cruzan dos grandes ligas como Premier League + Bundesliga o La Liga + Serie A.",
                    ],
                    "tip": "Ten siempre en mente 5 futbolistas puente versátiles (como Zlatan Ibrahimović, Álvaro Morata, Samuel Eto'o, Ángel Di María y João Cancelo) para resolver cruces de 2 clubes sin gastar vidas.",
                },
                {
                    "num": "02",
                    "badge": "MOMENTO DE VICTORIA DIRECTA",
                    "title": "Detecta Cuándo Pasar del Puente al Disparo por el Jugador Misterioso",
                    "paragraphs": [
                        "Cada paso superado no solo añade un club: Cadena de Jugadores también desbloquea pistas progresivas de nacionalidad y posición del Jugador Misterioso, y ofrece un botón de pista cuando un cruce de tres camisetas se complica. En cuanto veas tres clubes más una nacionalidad o posición —como Chelsea + Marseille + Borussia Dortmund (Bélgica, Ataque) o Newcastle United + Stoke City + Real Madrid (Inglaterra, Ataque)— deja de buscar puentes y envía al Jugador Misterioso directamente.",
                        "Presta atención especial a clubes sudamericanos o puentes portugueses en el Paso 2 o 3. Cuando aparece un club como Atlético-MG junto a Juventus, casi siempre señala a un internacional brasileño, argentino o uruguayo. Del mismo modo, clubes como Sporting CP o Estoril combinados con West Ham United o Southampton apuntan a traspasos recientes muy concretos.",
                        "Ten presente que Cadena de Jugadores valida trayectorias sénior verificadas en Transfermarkt hasta junio de 2026: las etapas exclusivamente juveniles o de filial sin partidos en el primer plantel no cuentan.",
                    ],
                    "tip": "En cuanto la combinación de 3 clubes señale a un único futbolista, lánzalo sin esperar al último paso para llevarte la Victoria Directa.",
                },
                {
                    "num": "03",
                    "badge": "APELACIÓN VAR Y NOMBRES ABREVIADOS",
                    "title": "Lee con Cuidado los Clubes Abreviados y Usa Revisar VAR en Casos Dudosos",
                    "paragraphs": [
                        "En el archivo de Cadena de Jugadores algunos clubes conservan su forma corta de Transfermarkt, como «E. Frankfurt» o «Atlético-MG». Revisa siempre el texto exacto de la restricción para no confundir clubes homónimos (por ejemplo, Atlético de Madrid frente a Atlético-MG, o Inter de Milán frente a Internacional).",
                        "Con 5 vidas iniciales tienes margen para corregir un lapsus, pero nunca repitas una corazonada dudosa sin comprobar si el futbolista disputó partidos oficiales sénior con esa camiseta.",
                        "Cadena de Jugadores integra el botón Revisar VAR para auditar en vivo cualquier puente sénior legítimo que no haya sido reconocido de entrada.",
                    ],
                    "tip": "Si estás seguro de que un jugador puente disputó partidos oficiales en todos los clubes activos y el sistema lo marca como fallo, usa Revisar VAR antes de perder otra vida.",
                },
            ],
            "faqs": [
                (
                    "¿Cómo se consigue la Victoria Directa en Cadena de Jugadores?",
                    "Si escribes el nombre exacto del Jugador Misterioso del Día en cualquier paso de la cadena —incluso antes del último club—, ganas la partida al instante.",
                ),
                (
                    "¿Puedo repetir el mismo jugador puente en dos pasos distintos?",
                    "No. Cada paso exige un futbolista diferente que haya jugado a nivel sénior en todos los clubes activos de la cadena.",
                ),
                (
                    "¿Cuántas vidas y pasos tiene Cadena de Jugadores cada día?",
                    "Empiezas con 5 vidas y la cadena diaria suele abarcar entre 3 y 4 clubes sénior verificados en Transfermarkt (actualizados a junio de 2026).",
                ),
                (
                    "¿Cadena de Jugadores tiene apelación Revisar VAR en vivo?",
                    "Sí. Cadena de Jugadores integra el botón Revisar VAR para auditar en tiempo real puentes sénior disputados frente a los registros verificados de Transfermarkt.",
                ),
                (
                    "¿Cuentan las etapas en categorías juveniles sin debut en el primer plantel?",
                    "No. Cadena de Jugadores se basa en trayectorias oficiales sénior de Transfermarkt, por lo que los pasos solo juveniles no cumplen el requisito.",
                ),
                (
                    "¿Cuándo se renueva Cadena de Jugadores?",
                    "Cada día a las 00:00 UTC junto con los 14 modos de Playmaker, incluyendo un archivo jugable de 7 días.",
                ),
            ],
        },
    },
    "teammates_strategy": {
        "en": {
            "route_key": "teammates_strategy",
            "game_id": "teammates",
            "accent": "#06b6d4",
            "icon": "diversity_3",
            "title": "Teammates Strategy Guide: 10-Round Portrait Quiz | Playmaker",
            "description": (
                "Master Playmaker's daily Teammates portrait quiz: read market-value difficulty "
                "curves, shared-club hints, and squad eras across all 10 rounds."
            ),
            "h1_prefix": "TEAMMATES",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to score 10/10 in Playmaker's daily teammate portrait challenge by mapping "
                "the featured star's squad eras, market-value tiers, and shared-club hints."
            ),
            "crumb_label": "Teammates Strategy",
            "cta_label": "Play Today's Teammates",
            "summary_label": "HOW TEAMMATES WORKS IN PLAYMAKER",
            "summary_body": (
                "Teammates is Playmaker's daily 10-round portrait recognition challenge with "
                "unlimited lives (3 guesses per round). Every day at 00:00 UTC, one featured "
                "football star is paired with 10 verified career teammates drawn from Transfermarkt "
                "squad records updated to June 2026. Rounds are sorted strictly from easiest to "
                "hardest by each teammate's peak Transfermarkt market value—starting with €140M–€200M "
                "superstars on Round 1 and tightening down to €10M–€15M squad rotation players by "
                "Round 10. Reading the featured star's exact club timeline is the fastest way to "
                "sweep all 10 portraits."
            ),
            "table_id": "teammates-curve-table-heading",
            "table_h2": "VERIFIED TRANSFERMARKT TEAMMATES DIFFICULTY CURVE (ROUND 1 VS ROUND 10)",
            "table_pill": "10 ROUNDS · PEAK VALUE ORDER · UNLIMITED LIVES",
            "table_headers": [
                "Featured Star",
                "Round 1 (Easiest · Peak Value)",
                "Round 10 (Hardest · Peak Value)",
                "Squad-Era Deduction Cue",
            ],
            "table_rows": [
                (
                    "Khvicha Kvaratskhelia",
                    "Vitinha (€140M)",
                    "Rafa Marín (€12M)",
                    "Spans Napoli (2022–2025) and PSG (2025–2026): Round 1 hits PSG stars while Round 10 dips into Napoli squad defenders.",
                ),
                (
                    "Frenkie de Jong",
                    "Lamine Yamal (€200M)",
                    "Mateo Cassierra (€11M)",
                    "Early rounds pull Barcelona headliners; late rounds rewind to his 2016–2019 Ajax era.",
                ),
                (
                    "Moise Kean",
                    "Kylian Mbappé (€200M)",
                    "Stefano Sturaro (€12M)",
                    "Crosses PSG, Juventus, Everton, and Fiorentina—shared-club hints separate his PSG loan from early Juve squads.",
                ),
                (
                    "Ousmane Dembélé",
                    "Kylian Mbappé (€200M)",
                    "Munir El Haddadi (€12M)",
                    "Combines PSG, Barcelona, Dortmund, and Rennes—late rounds often surface early Barcelona or Dortmund squad mates.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "SQUAD-ERA MAPPING",
                    "title": "Build a Mental Club Timeline of Today's Featured Star Before Round 1",
                    "paragraphs": [
                        "Before you even look closely at the first portrait, take five seconds to list the featured star's senior clubs in chronological order. For example, if today's star is Frenkie de Jong, your mental map is Willem II → Ajax → Barcelona (plus the Netherlands). If it is Moise Kean, your map is Juventus → Hellas Verona → Everton → Paris Saint-Germain → Fiorentina (plus Italy).",
                        "Because every teammate on the 10-round ladder shared a real senior dressing room with the featured star in Transfermarkt's verified database (updated to June 2026), that mental timeline immediately turns an open-ended 'guess this face' test into a tight multiple-choice scan of three or four squads.",
                        "Pay attention to the visual cues inside each Transfermarkt portrait: kit collar colors, age of the photo, and facial hair often confirm whether you are looking at a 2024–2026 PSG/Barcelona regular or a 2017–2019 Ajax/Juventus teammate.",
                    ],
                    "tip": "Say the featured star's last 3 clubs out loud before Round 1—80% of all 10 portraits come from those exact dressing rooms.",
                },
                {
                    "num": "02",
                    "badge": "PEAK MARKET-VALUE CURVE",
                    "title": "Use the Round Number to Narrow Each Portrait's Prestige Tier",
                    "paragraphs": [
                        "Teammates orders its 10 portraits strictly from highest to lowest peak Transfermarkt market value. Rounds 1 through 3 almost always feature global superstars valued between €70M and €200M—such as Kylian Mbappé (€200M), Lamine Yamal (€200M), or Vitinha (€140M). If you think a Round 1 portrait looks like a fringe backup defender, pause and think bigger: the round slot itself guarantees an elite-tier teammate.",
                        "Rounds 4 through 6 sit in the established starter tier (typically €30M–€70M peak value): regular full-backs, holding midfielders, and starting goalkeepers who shared multiple seasons with the featured star. Sweeping Rounds 1–6 cleanly without hints sets up a stress-free finish.",
                        "Rounds 7 through 10 are where 10/10 runs are won. Here peak market values drop into the €10M–€25M range—squad rotation players, backup keepers, and early-career teammates like Rafa Marín (€12M), Mateo Cassierra (€11M), Stefano Sturaro (€12M), or Munir El Haddadi (€12M). Slow down on these final four rounds and use every available clue.",
                    ],
                    "tip": "Never guess a €100M superstar on Round 9 or 10—and never guess a backup squad player on Round 1. Let the round number calibrate your recall.",
                },
                {
                    "num": "03",
                    "badge": "HINT TIMING & FIXED-ANSWER VERIFICATION",
                    "title": "Deploy Shared-Club and Nationality Hints on Rounds 7–10",
                    "paragraphs": [
                        "Because Teammates gives you 3 guesses per round across all 10 rounds (unlimited overall lives—you never get locked out of finishing the board), you should never waste hints on Rounds 1–4 when the portrait alone is recognizable. Save your shared-club, position, and nationality hints for Rounds 7–10 where two squad mates can look remarkably similar.",
                        "The shared-club hint is especially decisive for stars who moved frequently. Seeing that Moise Kean's Round 10 teammate shared Juventus (not PSG or Everton) immediately narrows the search to 2016–2019 Bianconeri midfielders like Stefano Sturaro. Combining shared club + nationality + position almost always isolates one exact player in the autocomplete dropdown.",
                        "Teammates is a fixed-answer mode without automated Check VAR appeals; if you ever spot a portrait or squad mismatch, use the in-game Report Issue button or /report-bug.html.",
                    ],
                    "tip": "On Rounds 7–10, pair the shared-club hint with the nationality flag to filter down to 2–3 real squad mates before submitting your first guess.",
                },
            ],
            "faqs": [
                (
                    "How are the 10 rounds ordered in Teammates?",
                    "The 10 teammates are ordered strictly from easiest to hardest based on each player's peak Transfermarkt market value—from marquee stars in Round 1 down to €10M–€20M squad mates in Round 10.",
                ),
                (
                    "How many lives do you have in Teammates?",
                    "Teammates has unlimited overall lives (3 guesses per round across all 10 rounds), so you always get to play through all 10 portraits.",
                ),
                (
                    "What hints are available in Teammates?",
                    "You can reveal the shared club(s) with today's featured star, the teammate's position, and their nationality to crack tougher late-round portraits.",
                ),
                (
                    "Why doesn't Teammates have a Check VAR button?",
                    "Teammates is a fixed-answer mode without automated Check VAR appeals. If you spot a data issue, use the in-game Report Issue button or /report-bug.html.",
                ),
                (
                    "Where do the portraits and shared-club records come from?",
                    "All teammate pairings, shared clubs, and peak market values are verified from Transfermarkt records updated to June 2026.",
                ),
                (
                    "When does daily Teammates reset?",
                    "Teammates resets daily at 00:00 UTC alongside all 12 Playmaker modes and includes a playable 7-day back-in-time archive.",
                ),
            ],
        },
        "es": {
            "route_key": "teammates_strategy",
            "game_id": "teammates",
            "accent": "#06b6d4",
            "icon": "diversity_3",
            "title": "Guía de Estrategia de Compañeros: 10 Rondas | Playmaker",
            "description": (
                "Domina Compañeros en Playmaker: identifica 10 futbolistas por retrato y "
                "camiseta, lee la curva de valor de mercado y usa pistas de clubes compartidos."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "COMPAÑEROS",
            "subtitle": (
                "Cómo lograr el 10/10 en el reto diario de retratos de Playmaker leyendo la "
                "trayectoria de la estrella del día, la curva de valor y las pistas de plantel."
            ),
            "crumb_label": "Estrategia de Compañeros",
            "cta_label": "Jugar Compañeros Hoy",
            "summary_label": "CÓMO FUNCIONA COMPAÑEROS EN PLAYMAKER",
            "summary_body": (
                "Compañeros es el reto diario de 10 rondas de reconocimiento facial de Playmaker "
                "con vidas ilimitadas (3 intentos por ronda). Cada día a las 00:00 UTC, una "
                "estrella destacada se empareja con 10 compañeros de carrera verificados en "
                "Transfermarkt (actualizados a junio de 2026). Las rondas se ordenan estrictamente "
                "de más fácil a más difícil según el valor de mercado máximo de cada futbolista: "
                "desde figuras de €140M–€200M en la Ronda 1 hasta jugadores de rotación de "
                "€10M–€15M en la Ronda 10. Trazar los clubes de la estrella del día es la vía "
                "más rápida hacia el pleno."
            ),
            "table_id": "teammates-curve-table-heading",
            "table_h2": "CURVA VERIFICADA DE DIFICULTAD EN COMPAÑEROS (RONDA 1 VS RONDA 10)",
            "table_pill": "10 RONDAS · VALOR MÁXIMO · SIN LÍMITE DE VIDAS",
            "table_headers": [
                "Estrella del Día",
                "Ronda 1 (Más Fácil · Valor Máx.)",
                "Ronda 10 (Más Difícil · Valor Máx.)",
                "Lectura de Plantel y Época",
            ],
            "table_rows": [
                (
                    "Khvicha Kvaratskhelia",
                    "Vitinha (€140M)",
                    "Rafa Marín (€12M)",
                    "Combina Napoli (2022–2025) y PSG (2025–2026): la Ronda 1 abre con figuras del PSG y la Ronda 10 baja a defensores de rotación del Napoli.",
                ),
                (
                    "Frenkie de Jong",
                    "Lamine Yamal (€200M)",
                    "Mateo Cassierra (€11M)",
                    "Las primeras rondas sacan estrellas del Barcelona; las últimas retroceden a su etapa en el Ajax (2016–2019).",
                ),
                (
                    "Moise Kean",
                    "Kylian Mbappé (€200M)",
                    "Stefano Sturaro (€12M)",
                    "Cruza PSG, Juventus, Everton y Fiorentina: la pista de club compartido separa su paso por París de la Juve.",
                ),
                (
                    "Ousmane Dembélé",
                    "Kylian Mbappé (€200M)",
                    "Munir El Haddadi (€12M)",
                    "Abarca PSG, Barcelona, Dortmund y Rennes: las rondas finales rescatan compañeros tempranos de Barcelona o Dortmund.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "MAPA DE PLANTELES",
                    "title": "Traza Mentalmente la Línea de Clubes de la Estrella Antes de la Ronda 1",
                    "paragraphs": [
                        "Antes de analizar el primer retrato, dedica cinco segundos a enumerar los clubes sénior de la estrella del día en orden cronológico. Si aparece Frenkie de Jong, tu mapa es Willem II → Ajax → Barcelona (y Países Bajos). Si toca Moise Kean, tu mapa cubre Juventus → Hellas Verona → Everton → Paris Saint-Germain → Fiorentina (e Italia).",
                        "Como los 10 retratos compartieron vestuario oficial con la estrella en la base verificada de Transfermarkt (actualizada a junio de 2026), ese mapa mental convierte un test abierto de caras en una búsqueda cerrada dentro de tres o cuatro planteles concretos.",
                        "Observa también los detalles de la foto: el cuello de la camiseta, la iluminación y la edad aparente suelen delatar si el compañero pertenece a una plantilla reciente de 2025–2026 o a una etapa anterior de 2017–2019.",
                    ],
                    "tip": "Repasa los últimos 3 clubes de la estrella antes de la Ronda 1: alrededor del 80% de los 10 retratos salen de esos vestuarios.",
                },
                {
                    "num": "02",
                    "badge": "CURVA DE VALOR DE MERCADO",
                    "title": "Usa el Número de Ronda para Calibrar el Nivel del Futbolista",
                    "paragraphs": [
                        "Compañeros ordena las 10 rondas estrictamente de mayor a menor valor de mercado máximo en Transfermarkt. Las Rondas 1 a 3 presentan casi siempre cracks mundiales de entre €70M y €200M —como Kylian Mbappé (€200M), Lamine Yamal (€200M) o Vitinha (€140M). Si un rostro de Ronda 1 te recuerda a un suplente poco conocido, detente: el propio número de ronda garantiza una estrella consolidada.",
                        "Las Rondas 4 a 6 reúnen a titulares habituales de €30M a €70M: laterales, mediocentros, extremos y arqueros o porteros indiscutibles que compartieron varias temporadas con la figura del día.",
                        "Las Rondas 7 a 10 deciden el 10/10 perfecto. Allí el valor máximo baja al rango de €10M–€25M: piezas de rotación, arqueros suplentes y compañeros de los primeros años como Rafa Marín (€12M), Mateo Cassierra (€11M), Stefano Sturaro (€12M) o Munir El Haddadi (€12M).",
                    ],
                    "tip": "Nunca pruebes una superestrella de €100M en la Ronda 9 o 10, ni un jugador de rotación en la Ronda 1: deja que la ronda acote el escalón.",
                },
                {
                    "num": "03",
                    "badge": "GESTIÓN DE PISTAS Y VERIFICACIÓN",
                    "title": "Reserva las Pistas de Club Compartido y Nacionalidad para las Rondas 7 a 10",
                    "paragraphs": [
                        "Compañeros ofrece 3 intentos por ronda y vidas generales ilimitadas para que siempre puedas completar los 10 retratos. Por eso conviene reservar las pistas de club compartido, posición y nacionalidad para las Rondas 7 a 10, donde los rostros de rotación resultan mucho más exigentes.",
                        "La pista de club compartido es oro puro cuando la estrella jugó en cuatro o cinco ligas. Saber que el compañero de la Ronda 10 de Moise Kean coincidió con él en la Juventus (y no en el PSG ni en el Everton) apunta de inmediato a la plantilla bianconera de 2016–2019 y facilita recordar a Stefano Sturaro.",
                        "Compañeros es un modo de respuesta fija sin apelación VAR automática; si detectas algún error de foto o club, repórtalo desde Reportar Problema o en /es/report-bug.html.",
                    ],
                    "tip": "En las Rondas 7–10 combina club compartido + nacionalidad + posición antes de gastar tu primer intento.",
                },
            ],
            "faqs": [
                (
                    "¿Cómo se ordenan las 10 rondas en Compañeros?",
                    "Las 10 rondas se ordenan estrictamente de más fácil a más difícil según el valor de mercado máximo de cada futbolista en Transfermarkt, desde estrellas en la Ronda 1 hasta jugadores de rotación en la Ronda 10.",
                ),
                (
                    "¿Cuántas vidas tienes en Compañeros?",
                    "Compañeros tiene vidas generales ilimitadas (3 intentos por ronda en las 10 rondas), por lo que siempre completas todo el tablero.",
                ),
                (
                    "¿Qué pistas ofrece Compañeros?",
                    "Puedes revelar el club o clubes compartidos con la estrella del día, la posición y la nacionalidad para resolver las rondas finales.",
                ),
                (
                    "¿Por qué Compañeros no utiliza apelación VAR automática?",
                    "Compañeros es un modo de respuesta fija; si detectas un posible error de datos, puedes reportarlo desde Reportar Problema o en /es/report-bug.html.",
                ),
                (
                    "¿De dónde proceden los retratos y los clubes compartidos?",
                    "Todos los emparejamientos, clubes compartidos y valores máximos proceden de registros verificados de Transfermarkt actualizados a junio de 2026.",
                ),
                (
                    "¿Cuándo se renueva Compañeros diario?",
                    "Cada día a las 00:00 UTC junto a los 14 modos de Playmaker, con un archivo jugable de 7 días.",
                ),
            ],
        },
    },
    "top_scorers_strategy": {
        "en": {
            "route_key": "top_scorers_strategy",
            "game_id": "top_scorers",
            "accent": "#f59e0b",
            "icon": "military_tech",
            "title": "Top Scorers Strategy Guide: Golden Boot Tactics | Playmaker",
            "description": (
                "Crack Playmaker's daily Top Scorers quiz across 2012/13–2025/26 UEFA leagues: "
                "sweep Golden Boot winners, penalty-takers, and 6-life hints."
            ),
            "h1_prefix": "TOP SCORERS",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to clear all 10 single-season scoring slots across Europe's Big 5 leagues "
                "and the UEFA Champions League using penalty-taker patterns and 6-life pacing."
            ),
            "crumb_label": "Top Scorers Strategy",
            "cta_label": "Play Today's Top Scorers",
            "summary_label": "HOW TOP SCORERS WORKS IN PLAYMAKER",
            "summary_body": (
                "Top Scorers is Playmaker's daily single-season leaderboard challenge. Every day "
                "at 00:00 UTC, you are assigned one verified competition and season from "
                "Transfermarkt's 2012/13 through 2025/26 archive (updated to June 2026)—spanning "
                "the Premier League, La Liga, Serie A, Bundesliga, Ligue 1, and UEFA Champions "
                "League. Your mission is to name all 10 leading goalscorers from that single "
                "campaign before losing your 6 lives. Sweeping ranks #1–#4 is only half the "
                "battle; winning consistently depends on spotting mid-table talismans and "
                "club penalty-takers sitting in ranks #6–#10."
            ),
            "table_id": "top-scorers-benchmarks-table-heading",
            "table_h2": "VERIFIED TRANSFERMARKT SINGLE-SEASON SCORING BENCHMARKS (2012/13–2025/26)",
            "table_pill": "TOP 10 BOARD · 6 LIVES · 6 UEFA COMPETITIONS",
            "table_headers": [
                "Competition",
                "Verified Peak Season Leader",
                "Goals (Apps)",
                "Top-10 Board Deduction Cue",
            ],
            "table_rows": [
                (
                    "La Liga",
                    "Cristiano Ronaldo · Real Madrid (2014/15)",
                    "48 (35)",
                    "2012/13–2018/19 boards revolve around Real Madrid/Barcelona trios plus Valencia, Sevilla, and Athletic Club #9s.",
                ),
                (
                    "Bundesliga",
                    "Robert Lewandowski · Bayern Munich (2020/21)",
                    "41 (29)",
                    "High-scoring 18-team league where Dortmund, Leipzig, and Frankfurt strikers routinely fill slots #4–#10.",
                ),
                (
                    "Ligue 1",
                    "Zlatan Ibrahimović · PSG (2015/16)",
                    "38 (31)",
                    "PSG forwards dominate #1–#3, while Lyon, Marseille, Monaco, and Lille penalty-takers pack #5–#10.",
                ),
                (
                    "Premier League",
                    "Erling Haaland · Manchester City (2022/23)",
                    "36 (35)",
                    "Wide forwards (Salah, Son, Mané) and mid-table talismans (Vardy, Watkins, Toney) decide slots #6–#10.",
                ),
                (
                    "Serie A",
                    "Ciro Immobile · Lazio (2019/20)",
                    "36 (37)",
                    "Veteran Italian strikers (Quagliarella, Immobile, Di Natale) and Argentine forwards (Icardi, Dybala, Lautaro) dominate.",
                ),
                (
                    "UEFA Champions League",
                    "Cristiano Ronaldo · Real Madrid (2013/14)",
                    "17 (11)",
                    "Short knockout tournament where 6–8 goals can reach #6–#10—check group-stage hat-trick scorers too.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "TOP-DOWN SWEEP DISCIPLINE",
                    "title": "Lock In Ranks #1–#5 First, Then Hunt Penalty-Takers for Ranks #6–#10",
                    "paragraphs": [
                        "With 6 lives and 10 slots to fill, your opening five guesses should be pure high-confidence anchors. Start with the Golden Boot / Pichichi / Capocannoniere winner of that season, followed by the primary #9 and main inverted winger of the top three clubs in that campaign. In a verified board like Serie A 2017/18, Ciro Immobile (29 goals, Lazio) and Mauro Icardi (29 goals, Inter) immediately lock #1 and #2, followed by Paulo Dybala (22, Juventus) and Dries Mertens (18, Napoli).",
                        "Once slots #1 through #5 are filled, notice the goal count beside each remaining hidden row. In Europe's domestic leagues, slots #8–#10 typically sit between 12 and 17 goals. That is the exact zone of mid-table penalty-takers and veteran club icons—players like Fabio Quagliarella (19 goals for Sampdoria in 2017/18), Jamie Vardy, Iago Aspas, or Wissam Ben Yedder who played 34–38 matches and took every spot-kick.",
                        "In UEFA Champions League boards, adjust your mental threshold sharply downward: because teams play far fewer matches, a player who scored 6 or 7 goals in the group stage and Round of 16 frequently lands in slots #7–#10 even if their club exited before the semifinals.",
                    ],
                    "tip": "Scan the goal totals next to empty rows: a 13–15 goal slot in a domestic league is almost always a club's primary penalty-taker or a striker on a 5th–10th place team.",
                },
                {
                    "num": "02",
                    "badge": "CLUB & NATIONALITY HINT STRATEGY",
                    "title": "Pair Revealed Club Badges with Nationality Hints Before Risking Life #4",
                    "paragraphs": [
                        "Top Scorers displays each slot's goal count and lets you reveal targeted hints—such as club and nationality—when you hit a wall on ranks #7–#10. Never burn three consecutive guesses guessing random strikers from the league champions when a single hint tells you the #9 finisher played for Lazio, Villarreal, or Eintracht Frankfurt.",
                        "Combining the season year + club + nationality narrows almost every mystery row to a single unmistakable player. If you see '2017/18 · Sampdoria · Italy · 19 goals', Fabio Quagliarella clicks instantly; if you see a 2022/23 Premier League slot with Brentford and England, Ivan Toney stands out immediately.",
                        "Remember that Top Scorers counts official league (or Champions League) goals from that exact single season only—never domestic cup goals or career totals. A striker who scored 25 goals in all competitions might have only 11 in the league and miss the top 10.",
                    ],
                    "tip": "Save your last 2 lives by using nationality or club hints on any row below 15 goals where two different clubs could have produced a 14-goal forward.",
                },
                {
                    "num": "03",
                    "badge": "LEAGUE PACKS & VAR VERIFICATION",
                    "title": "Drill Single-Competition Seasons and Use Check VAR for Tie-Break Edge Cases",
                    "paragraphs": [
                        "Playmaker offers dedicated playable Top Scorers League Mode pages for the Premier League (14 puzzles), La Liga (14 puzzles), and UEFA Champions League (14 puzzles). Playing one competition back-to-back lets you track how attacking cores evolved season by season from 2012/13 through 2025/26.",
                        "Watch out for goal ties at the #10 cutoff: Transfermarkt ranks tied goalscorers using appearances and minutes, which means two players on 14 goals can sit right on the #10/#11 boundary. If you submit a player who tied the #10 goal total in that exact season, Check VAR is built to audit that record.",
                        "Top Scorers supports Playmaker's live Check VAR appeal button so you can verify tied goal totals or accented spellings directly on the board without losing your daily streak.",
                    ],
                    "tip": "If you name a striker who tied the #10 goal count in that exact competition season and the board rejects them, tap Check VAR to audit the tie-break.",
                },
            ],
            "faqs": [
                (
                    "Which seasons and competitions are covered in Top Scorers?",
                    "Top Scorers covers verified single-season leaderboards from 2012/13 through 2025/26 across the Premier League, La Liga, Serie A, Bundesliga, Ligue 1, and UEFA Champions League (updated to June 2026).",
                ),
                (
                    "How many lives do you get in Top Scorers?",
                    "You start with 6 lives to name all 10 top goalscorers from that single competition season.",
                ),
                (
                    "Do cup goals or European goals count on domestic Top Scorers boards?",
                    "No. Domestic league boards count official league goals from that single season only, while Champions League boards count UEFA Champions League goals only.",
                ),
                (
                    "Does Top Scorers support Check VAR appeals?",
                    "Yes. Top Scorers includes Playmaker's live Check VAR appeal button to audit contested goal ties and spelling aliases against verified Transfermarkt records.",
                ),
                (
                    "Can I play Top Scorers filtered by Premier League, La Liga, or Champions League?",
                    "Yes. Playmaker hosts dedicated playable League Mode pages for Premier League (14 puzzles), La Liga (14 puzzles), and Champions League (14 puzzles) with isolated progress.",
                ),
                (
                    "When does daily Top Scorers reset?",
                    "Top Scorers resets daily at 00:00 UTC alongside all 12 Playmaker modes and includes a 7-day back-in-time archive.",
                ),
            ],
        },
        "es": {
            "route_key": "top_scorers_strategy",
            "game_id": "top_scorers",
            "accent": "#f59e0b",
            "icon": "military_tech",
            "title": "Guía de Estrategia de Máximos Goleadores | Playmaker",
            "description": (
                "Completa Máximos Goleadores en Playmaker (2012/13–2025/26): domina Botas de "
                "Oro, lanzadores de penales, pistas de nacionalidad y tus 6 vidas."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "MÁXIMOS GOLEADORES",
            "subtitle": (
                "Cómo completar las 10 plazas de goleadores por temporada en las 5 grandes ligas "
                "y la Champions League usando lanzadores de penales y tus 6 vidas."
            ),
            "crumb_label": "Estrategia de Máximos Goleadores",
            "cta_label": "Jugar Máximos Goleadores Hoy",
            "summary_label": "CÓMO FUNCIONA MÁXIMOS GOLEADORES EN PLAYMAKER",
            "summary_body": (
                "Máximos Goleadores es el reto diario de clasificación por temporada de Playmaker. "
                "Cada día a las 00:00 UTC recibes una competición y temporada verificada del "
                "archivo de Transfermarkt (2012/13 a 2025/26, actualizado a junio de 2026) entre "
                "Premier League, La Liga, Serie A, Bundesliga, Ligue 1 y UEFA Champions League. "
                "Tu objetivo es acertar a los 10 máximos artilleros de esa campaña antes de "
                "agotar tus 6 vidas. Resolver del #1 al #4 es solo el comienzo: el tablero se "
                "decide recordando a los delanteros de media tabla y lanzadores de penales en los "
                "puestos #6 al #10."
            ),
            "table_id": "top-scorers-benchmarks-table-heading",
            "table_h2": "RÉCORDS VERIFICADOS POR TEMPORADA EN TRANSFERMARKT (2012/13–2025/26)",
            "table_pill": "TOP 10 POR TEMPORADA · 6 VIDAS · 6 COMPETICIONES",
            "table_headers": [
                "Competición",
                "Líder Verificado en Una Temporada",
                "Goles (PJ)",
                "Clave Táctica para el Top 10",
            ],
            "table_rows": [
                (
                    "La Liga",
                    "Cristiano Ronaldo · Real Madrid (2014/15)",
                    "48 (35)",
                    "Entre 2012/13 y 2018/19 mandan los tridentes de Madrid y Barça junto a los «9» de Valencia, Sevilla y Athletic.",
                ),
                (
                    "Bundesliga",
                    "Robert Lewandowski · Bayern Munich (2020/21)",
                    "41 (29)",
                    "Liga de alto promedio goleador donde los atacantes de Dortmund, Leipzig y Frankfurt llenan los puestos #4–#10.",
                ),
                (
                    "Ligue 1",
                    "Zlatan Ibrahimović · PSG (2015/16)",
                    "38 (31)",
                    "El PSG domina el podio mientras los lanzadores de penales de Lyon, Marsella, Mónaco y Lille ocupan #5–#10.",
                ),
                (
                    "Premier League",
                    "Erling Haaland · Manchester City (2022/23)",
                    "36 (35)",
                    "Extremos goleadores (Salah, Son, Mané) y referentes de media tabla (Vardy, Watkins, Toney) deciden #6–#10.",
                ),
                (
                    "Serie A",
                    "Ciro Immobile · Lazio (2019/20)",
                    "36 (37)",
                    "Brillan veteranos italianos (Quagliarella, Immobile) y delanteros argentinos (Icardi, Dybala, Lautaro).",
                ),
                (
                    "UEFA Champions League",
                    "Cristiano Ronaldo · Real Madrid (2013/14)",
                    "17 (11)",
                    "Torneo corto donde 6 a 8 goles bastan para entrar en #6–#10: recuerda goleadores de fase de grupos.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "BARRIDO DE ARRIBA A ABAJO",
                    "title": "Asegura los Puestos #1–#5 Primero y Busca Lanzadores de Penales en #6–#10",
                    "paragraphs": [
                        "Con 6 vidas para 10 casillas, tus primeros cinco intentos deben ser respuestas seguras. Empieza por el ganador de la Bota de Oro, Pichichi o Capocannoniere de esa campaña, seguido por el delantero centro con dorsal 9 y el extremo goleador de los tres primeros equipos de la tabla. En una campaña verificada como Serie A 2017/18, Ciro Immobile (29 goles, Lazio) y Mauro Icardi (29 goles, Inter) despejan #1 y #2, seguidos por Paulo Dybala (22, Juventus) y Dries Mertens (18, Napoli).",
                        "Una vez cubiertos los cinco primeros puestos, observa la cifra de goles junto a las filas ocultas. En las ligas domésticas, las plazas #8 a #10 suelen moverse entre 12 y 17 goles: el territorio exacto de los referentes de media tabla y ejecutores de penales que disputaron 34 a 38 fechas, como Fabio Quagliarella (19 goles con Sampdoria en 2017/18), Jamie Vardy, Iago Aspas o Wissam Ben Yedder.",
                        "En los tableros de Champions League ajusta tu escala mental hacia abajo: al jugarse menos partidos, un atacante con 6 o 7 tantos en fase de grupos y octavos suele colarse en los puestos #7–#10 aunque su plantel haya caído antes de semifinales.",
                    ],
                    "tip": "Lee siempre el número de goles de cada casilla vacía: una fila de 13–15 tantos en liga suele pertenecer al lanzador de penales de un equipo de media tabla.",
                },
                {
                    "num": "02",
                    "badge": "PISTAS DE CLUB Y NACIONALIDAD",
                    "title": "Combina Club y Bandera Antes de Arriesgar tu Cuarta Vida",
                    "paragraphs": [
                        "Máximos Goleadores te muestra los goles exactos de cada posición y permite destapar pistas clave —como club y nacionalidad— cuando te trabas en los puestos #7–#10. Nunca malgastes tres vidas probando delanteros al azar del campeón cuando una sola pista te confirma que el #9 vistió la camiseta de Lazio, Villarreal o Sampdoria.",
                        "Cruzar temporada + club + nacionalidad reduce casi cualquier fila oculta a un solo nombre inconfundible. Al ver «2017/18 · Sampdoria · Italia · 19 goles», Fabio Quagliarella surge al instante; en la Premier League 2022/23, Brentford + Inglaterra apunta directo a Ivan Toney.",
                        "Recuerda que el modo contabiliza únicamente goles oficiales de esa liga (o de la Champions League) en esa temporada exacta, sin sumar copas domésticas ni goles con selección.",
                    ],
                    "tip": "Protege tus últimas 2 vidas activando pistas de club o nacionalidad en cualquier fila por debajo de 15 goles.",
                },
                {
                    "num": "03",
                    "badge": "PACKS DE LIGA Y VERIFICACIÓN VAR",
                    "title": "Entrena Temporadas por Competición y Usa Revisar VAR en Empates de Goles",
                    "paragraphs": [
                        "Playmaker ofrece páginas jugables dedicadas de Máximos Goleadores en Modo Liga para Premier League (14 retos), La Liga (14 retos) y Champions League (14 retos). Recorrer una misma competición temporada tras temporada te ayuda a fijar la evolución de los planteles desde 2012/13 hasta 2025/26.",
                        "Presta atención a los empates en el corte del puesto #10: Transfermarkt desempata por partidos disputados y minutos, por lo que dos atacantes con los mismos goles pueden quedar en la frontera entre #10 y #11. Si envías a un futbolista empatado en goles con el décimo puesto, el motor de Revisar VAR está preparado para auditarlo.",
                        "Máximos Goleadores integra el botón Revisar VAR para comprobar empates de goles y tildes en vivo sin afectar tu racha diaria.",
                    ],
                    "tip": "Si nombras a un goleador que igualó la cifra del puesto #10 en esa campaña exacta y el tablero lo rechaza, pulsa Revisar VAR para auditar el desempate.",
                },
            ],
            "faqs": [
                (
                    "¿Qué temporadas y ligas cubre Máximos Goleadores?",
                    "Cubre tablas verificadas por temporada de 2012/13 a 2025/26 en Premier League, La Liga, Serie A, Bundesliga, Ligue 1 y UEFA Champions League (actualizadas a junio de 2026).",
                ),
                (
                    "¿Cuántas vidas tienes en Máximos Goleadores?",
                    "Empiezas con 6 vidas para acertar a los 10 máximos artilleros de esa temporada y competición.",
                ),
                (
                    "¿Cuentan los goles de copas nacionales o europeas en tableros de liga?",
                    "No. Los tableros de liga contabilizan únicamente goles oficiales de esa liga en esa temporada, y los de Champions League solo goles de Champions.",
                ),
                (
                    "¿Máximos Goleadores tiene apelación Revisar VAR en vivo?",
                    "Sí. Máximos Goleadores integra el botón Revisar VAR para auditar en tiempo real empates de goles y alias frente a los registros verificados de Transfermarkt.",
                ),
                (
                    "¿Puedo jugar Máximos Goleadores filtrado por Premier League, La Liga o Champions League?",
                    "Sí. Playmaker ofrece páginas jugables dedicadas para Premier League (14 retos), La Liga (14 retos) y Champions League (14 retos) con progreso independiente.",
                ),
                (
                    "¿Cuándo se renueva Máximos Goleadores diario?",
                    "Cada día a las 00:00 UTC junto con los 14 modos de Playmaker, con archivo jugable de los últimos 7 días.",
                ),
            ],
        },
    },
    "this_and_that_strategy": {
        "en": {
            "route_key": "this_and_that_strategy",
            "game_id": "this_and_that",
            "accent": "#c084fc",
            "icon": "join_inner",
            "title": "This & That Strategy: Football Grid Guide | Playmaker",
            "description": (
                "Master Playmaker's daily Football Grid and Immaculate Grid-style intersection quiz "
                "with Transfermarkt benchmarks, club overlaps, and 5-life strategy."
            ),
            "h1_prefix": "THIS & THAT",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to clear Playmaker's daily Football Grid and Immaculate Grid-style dual-criteria "
                "boards across 360 verified Transfermarkt and Wikidata intersections."
            ),
            "crumb_label": "This & That Strategy",
            "cta_label": "Play Today's This & That",
            "summary_label": "HOW THIS & THAT (FOOTBALL GRID) WORKS IN PLAYMAKER",
            "summary_body": (
                "This & That is Playmaker's daily Football Grid and Immaculate Grid-style intersection "
                "trivia game. Instead of picking one player per square, each daily board presents two "
                "verified career statements—such as two European clubs, a club and a FIFA nationality, "
                "a club and an MLS or Saudi Pro League spell, or a club and a major honour—and challenges "
                "you to name every qualifying footballer before losing your 5 lives. All 360 boards are "
                "grounded in Transfermarkt senior career records (1990 to June 2026) paired with Wikidata "
                "honours for UEFA Champions League, FIFA World Cup (1990–2026), and Ballon d'Or (1956–2026)."
            ),
            "table_id": "this-and-that-benchmarks-table-heading",
            "table_h2": "VERIFIED TRANSFERMARKT & WIKIDATA INTERSECTION BENCHMARKS",
            "table_pill": "360 BOARDS · 4 CATEGORIES · 5 LIVES",
            "table_headers": [
                "Intersection Type",
                "Verified Criteria Pair",
                "Answer Count",
                "Verified Matching Players & Tactical Cue",
            ],
            "table_rows": [
                (
                    "Club × Club (185 boards)",
                    "Chelsea + Bayern Munich",
                    "5 players",
                    "Michael Ballack, Arjen Robben, Claudio Pizarro, Brian Laudrup, Nicolas Jackson — scan both marquee transfers and recent loans.",
                ),
                (
                    "Club × Club (185 boards)",
                    "Barcelona + Bayern Munich",
                    "7 players",
                    "Philippe Coutinho, Robert Lewandowski, Arturo Vidal, Mark van Bommel, Pepe Reina — check goalkeeper and midfield bridges.",
                ),
                (
                    "Club × Club (185 boards)",
                    "Real Madrid + Napoli",
                    "6 players",
                    "Fabio Cannavaro, Gonzalo Higuaín, José Callejón, Miguel Gutiérrez, Raúl Albiol — remember 2013 Rafa Benítez triple-move era.",
                ),
                (
                    "Club × Club (185 boards)",
                    "Real Madrid + Porto",
                    "7 players",
                    "Iker Casillas, Casemiro, Danilo, James Rodríguez, Pepe — watch for late-career club switches and Brazilian defenders.",
                ),
                (
                    "Club × Club (185 boards)",
                    "Liverpool + Fiorentina",
                    "6 players",
                    "Mohamed Salah, Federico Chiesa, Arthur Melo, Alberto Aquilani, Mohamed Sissoko — short Serie A loans still count.",
                ),
                (
                    "Trophy × Club (19 boards)",
                    "FIFA World Cup + Tottenham Hotspur",
                    "6 players",
                    "Jürgen Klinsmann, Cristian Romero, Hugo Lloris, Fernando Llorente, Juan Foyth — check 2018 France and 2022 Argentina squads.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "FOOTBALL GRID MENTAL SCANNING",
                    "title": "Sweep by Coaching Eras and Transfer Pipelines Before Guessing",
                    "paragraphs": [
                        "Players coming from Immaculate Grid or classic 3x3 Football Grid games are used to hunting a single obscure name. In This & That, you need every qualifying player on the board—typically between 5 and 7 footballers—while protecting 5 lives. That flips the optimal strategy: start with guaranteed modern headliners first, then systematically sweep by transfer era rather than jumping randomly across decades.",
                        "Across Playmaker's 360 verified boards (185 club-club, 142 club-nation, 19 trophy-club, and 14 club-league matchups), coaching pipelines explain a huge share of overlaps. For example, Real Madrid + Napoli immediately unlocks Gonzalo Higuaín, José Callejón, and Raúl Albiol from the same 2013 window, plus Fabio Cannavaro. Similarly, Chelsea + Bayern Munich spans both 2000s icons (Michael Ballack, Arjen Robben, Claudio Pizarro) and modern moves (Nicolas Jackson).",
                        "Once the headline attackers and midfielders are placed, deliberately scan goalkeepers and backup defenders. Players like Pepe Reina (Barcelona + Bayern Munich), Iker Casillas (Real Madrid + Porto), or Hugo Lloris (FIFA World Cup + Tottenham Hotspur) are frequently the missing slot that saves a 5-life streak.",
                    ],
                    "tip": "Always sweep in chronological waves—2020s, 2010s, 2000s, 1990s—so you never overlook a recent loanee or veteran goalkeeper.",
                },
                {
                    "num": "02",
                    "badge": "HONOURS, LOANS & LEAGUE ROSTERS",
                    "title": "How Trophy × Club and MLS / Saudi Pro League Intersections Are Verified",
                    "paragraphs": [
                        "Unlike transfer-fee modes that exclude loans, This & That counts verified senior club spells on Transfermarkt from 1990 through June 2026—including short loans that produced official appearances (such as Arthur Melo at Liverpool and Fiorentina, or Philippe Coutinho at Barcelona and Bayern Munich). Youth-only academy spells without senior appearances do not qualify.",
                        "For the 19 trophy-club boards, honours are synced from Wikidata across three competitions with explicit date windows: UEFA Champions League winners (1990–2026), FIFA World Cup winners (1990–2026), and Ballon d'Or winners (1956–2026). Crucially, a player does not have to win the trophy while at the named club—they simply need to satisfy both statements independently across their career.",
                        "The 14 club-league boards pair major European clubs with MLS or Saudi Pro League rosters. When you see one of those prompts, scan late-career European stars who moved to Inter Miami, LA Galaxy, Al-Hilal, Al-Nassr, or Al-Ittihad alongside South American internationals who passed through both leagues.",
                    ],
                    "tip": "On Trophy × Club boards, check both directions: stars who won the World Cup before joining the club (like Jürgen Klinsmann) and players who won it later.",
                },
                {
                    "num": "03",
                    "badge": "HINTS, LIVES & VAR VERIFICATION",
                    "title": "Spend Position Hints Before Risking Your Final Life",
                    "paragraphs": [
                        "Every incorrect guess in This & That deducts 1 of your 5 lives, whereas valid matches fill the board and reveal verified career details. When 1 or 2 slots remain, use the built-in nationality and position hints to narrow the remaining player's profile instead of firing a low-percentage guess from memory.",
                        "Finally, This & That supports live automated Check VAR appeals right inside the board.",
                    ],
                    "tip": "If two slots remain on a Club × Club board, reveal the position hint first—knowing the missing name is a goalkeeper or defender narrows the pool immediately.",
                },
            ],
            "faqs": [
                (
                    "Is This & That similar to Football Grid or Immaculate Grid?",
                    "Yes. This & That is Playmaker's daily Football Grid and Immaculate Grid-style intersection challenge, where you clear every qualifying player matching two verified career criteria instead of filling a single square.",
                ),
                (
                    "How many lives do you get in This & That?",
                    "You start with 5 lives per daily board. Each wrong guess deducts 1 life, while every valid player fills a slot on the intersection board.",
                ),
                (
                    "Do loan spells count in This & That?",
                    "Yes. Verified senior club spells since 1990—including loans with official senior appearances—qualify under Transfermarkt records updated to June 2026.",
                ),
                (
                    "Does This & That support Check VAR appeals?",
                    "Yes. This & That includes Playmaker's live Check VAR appeal button to audit contested answers and spelling aliases against verified Transfermarkt records.",
                ),
                (
                    "Which major trophies appear on This & That boards?",
                    "Honour statements cover UEFA Champions League (1990–2026), FIFA World Cup (1990–2026), and Ballon d'Or (1956–2026) winners synced from Wikidata.",
                ),
                (
                    "When does a new This & That puzzle release?",
                    "A new board unlocks every day at 00:00 UTC alongside all 12 Playmaker modes, with a playable 7-day back-in-time archive.",
                ),
            ],
        },
        "es": {
            "route_key": "this_and_that_strategy",
            "game_id": "this_and_that",
            "accent": "#c084fc",
            "icon": "join_inner",
            "title": "Estrategia Esto y Aquello: Cuadrícula de Fútbol | Playmaker",
            "description": (
                "Domina la Cuadrícula de Fútbol diaria de Playmaker con ejemplos verificados de "
                "Transfermarkt y Wikidata, intersecciones de clubes y 5 vidas."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "ESTO Y AQUELLO",
            "subtitle": (
                "Cómo resolver la Cuadrícula de Fútbol diaria de Playmaker a través de 360 "
                "intersecciones verificadas de Transfermarkt y Wikidata con 5 vidas."
            ),
            "crumb_label": "Estrategia Esto y Aquello",
            "cta_label": "Jugar Esto y Aquello de Hoy",
            "summary_label": "CÓMO FUNCIONA ESTO Y AQUELLO (CUADRÍCULA DE FÚTBOL)",
            "summary_body": (
                "Esto y Aquello es la Cuadrícula de Fútbol diaria de Playmaker al estilo Football Grid "
                "e Immaculate Grid. Cada tablero presenta dos afirmaciones verificadas —dos clubes "
                "europeos, club y nacionalidad FIFA, club y etapa en MLS o Liga Pro Saudí, o club y gran "
                "título— y te reta a nombrar a todos los futbolistas que cumplen ambas condiciones antes "
                "de agotar tus 5 vidas. Los 360 tableros combinan historiales sénior de Transfermarkt "
                "(1990 a junio de 2026) con títulos de Champions League, Mundial (1990–2026) y Balón "
                "de Oro (1956–2026) sincronizados desde Wikidata."
            ),
            "table_id": "this-and-that-benchmarks-table-heading",
            "table_h2": "INTERSECCIONES VERIFICADAS EN TRANSFERMARKT Y WIKIDATA",
            "table_pill": "360 TABLEROS · 4 CATEGORÍAS · 5 VIDAS",
            "table_headers": [
                "Tipo de Intersección",
                "Par de Criterios Verificado",
                "Total Válidos",
                "Jugadores Verificados y Clave Táctica",
            ],
            "table_rows": [
                (
                    "Club × Club (185 tableros)",
                    "Chelsea + Bayern Munich",
                    "5 jugadores",
                    "Michael Ballack, Arjen Robben, Claudio Pizarro, Brian Laudrup, Nicolas Jackson — combina estrellas clásicas y cesiones recientes.",
                ),
                (
                    "Club × Club (185 tableros)",
                    "Barcelona + Bayern Munich",
                    "7 jugadores",
                    "Philippe Coutinho, Robert Lewandowski, Arturo Vidal, Mark van Bommel, Pepe Reina — no olvides porteros ni mediocentros puente.",
                ),
                (
                    "Club × Club (185 tableros)",
                    "Real Madrid + Napoli",
                    "6 jugadores",
                    "Fabio Cannavaro, Gonzalo Higuaín, José Callejón, Miguel Gutiérrez, Raúl Albiol — recuerda el bloque de fichajes de 2013.",
                ),
                (
                    "Club × Club (185 tableros)",
                    "Real Madrid + Porto",
                    "7 jugadores",
                    "Iker Casillas, Casemiro, Danilo, James Rodríguez, Pepe — revisa veteranos de cierre de carrera y defensas brasileños.",
                ),
                (
                    "Club × Club (185 tableros)",
                    "Liverpool + Fiorentina",
                    "6 jugadores",
                    "Mohamed Salah, Federico Chiesa, Arthur Melo, Alberto Aquilani, Mohamed Sissoko — las cesiones cortas también cuentan.",
                ),
                (
                    "Título × Club (19 tableros)",
                    "Copa del Mundo + Tottenham Hotspur",
                    "6 jugadores",
                    "Jürgen Klinsmann, Cristian Romero, Hugo Lloris, Fernando Llorente, Juan Foyth — cruza campeones de 2018 y 2022.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "BARRIDO DE CUADRÍCULA DE FÚTBOL",
                    "title": "Recorre Épocas de Entrenadores y Puentes de Fichajes Antes de Arriesgar",
                    "paragraphs": [
                        "A diferencia de una cuadrícula 3x3 donde basta un nombre por casilla, en Esto y Aquello debes completar todos los futbolistas que cumplen ambos criterios —normalmente entre 5 y 7 nombres— protegiendo tus 5 vidas. La mejor táctica consiste en asegurar primero a las figuras modernas evidentes y luego barrer década por década.",
                        "En los 360 tableros verificados de Playmaker (185 club-club, 142 club-selección, 19 título-club y 14 club-liga), los entrenadores y ventanas concretas explican gran parte de los cruces. Por ejemplo, Real Madrid + Napoli desbloquea de golpe a Gonzalo Higuaín, José Callejón y Raúl Albiol de la etapa 2013, junto a Fabio Cannavaro.",
                        "Cuando completes los atacantes más famosos, repasa siempre porteros y centrales: nombres como Pepe Reina (Barcelona + Bayern Munich), Iker Casillas (Real Madrid + Porto) o Hugo Lloris (Copa del Mundo + Tottenham) suelen ser la pieza decisiva para cerrar el tablero sin fallos.",
                    ],
                    "tip": "Barre siempre en orden cronológico —años 2020, 2010, 2000 y 1990— para no pasar por alto cedidos recientes ni porteros veteranos.",
                },
                {
                    "num": "02",
                    "badge": "TÍTULOS, CESIONES Y PLANTILLAS DE LIGA",
                    "title": "Cómo Se Verifican Títulos, Cesiones y Etapas en MLS o Liga Pro Saudí",
                    "paragraphs": [
                        "A diferencia de los modos de traspasos por importe que excluyen cesiones, Esto y Aquello valida etapas sénior oficiales en Transfermarkt desde 1990 hasta junio de 2026, incluidas cesiones con partidos oficiales (como Arthur Melo en Liverpool y Fiorentina, o Philippe Coutinho en Barcelona y Bayern Munich).",
                        "En los 19 tableros de título × club, los palmarés provienen de Wikidata con ventanas claras: UEFA Champions League (1990–2026), Copa del Mundo (1990–2026) y Balón de Oro (1956–2026). El jugador no necesita haber ganado el título en ese club concreto: basta con cumplir ambas condiciones a lo largo de su carrera.",
                        "Los 14 tableros de club × liga cruzan grandes equipos europeos con plantillas de MLS o Liga Pro Saudí. Piensa tanto en estrellas europeas que cerraron su carrera en Estados Unidos o Arabia Saudí como en internacionales sudamericanos que pasaron por ambas competiciones.",
                    ],
                    "tip": "En tableros de Título × Club revisa ambos sentidos: campeones que llegaron después al club (como Jürgen Klinsmann) y jugadores que levantaron el trofeo tras salir.",
                },
                {
                    "num": "03",
                    "badge": "PISTAS, VIDAS Y REVISAR VAR",
                    "title": "Usa las Pistas de Posición y Nacionalidad Antes de Tu Última Vida",
                    "paragraphs": [
                        "Cada error en Esto y Aquello resta 1 de tus 5 vidas, mientras que cada acierto completa una casilla con los datos verificados de carrera. Cuando falten 1 o 2 nombres, activa las pistas de nacionalidad y posición para acotar el perfil exacto antes de lanzar una respuesta a ciegas.",
                        "Por último, Esto y Aquello incluye apelaciones automáticas con el botón Revisar VAR en vivo.",
                    ],
                    "tip": "Si te quedan uno o dos huecos en un tablero Club × Club, revela primero la pista de posición: saber que falta un portero o defensa reduce drásticamente las opciones.",
                },
            ],
            "faqs": [
                (
                    "¿Esto y Aquello funciona como una Cuadrícula de Fútbol o Football Grid?",
                    "Sí. Esto y Aquello es la Cuadrícula de Fútbol diaria de Playmaker al estilo Football Grid e Immaculate Grid, donde debes encontrar a todos los jugadores que cumplen dos criterios verificados.",
                ),
                (
                    "¿Cuántas vidas tienes en Esto y Aquello?",
                    "Dispones de 5 vidas por tablero diario. Cada fallo resta 1 vida y cada jugador válido rellena una casilla del panel.",
                ),
                (
                    "¿Cuentan las cesiones en Esto y Aquello?",
                    "Sí. Se incluyen todas las etapas sénior oficiales desde 1990 —incluidas cesiones con partidos oficiales— verificadas en Transfermarkt hasta junio de 2026.",
                ),
                (
                    "¿Esto y Aquello tiene apelación Revisar VAR en vivo?",
                    "Sí. Esto y Aquello integra el botón Revisar VAR para auditar en tiempo real cualquier fallo discutido o alias frente a los registros verificados de Transfermarkt.",
                ),
                (
                    "¿Qué grandes títulos aparecen en Esto y Aquello?",
                    "Los criterios de palmarés cubren UEFA Champions League (1990–2026), Copa del Mundo (1990–2026) y Balón de Oro (1956–2026) sincronizados desde Wikidata.",
                ),
                (
                    "¿Cuándo se renueva Esto y Aquello diario?",
                    "Cada día a las 00:00 UTC junto con los 14 modos de Playmaker, con archivo jugable de los últimos 7 días.",
                ),
            ],
        },
    },
    "played_with_strategy": {
        "en": {
            "route_key": "played_with_strategy",
            "game_id": "played_with",
            "accent": "#f97316",
            "icon": "group",
            "title": "Played With Strategy: Guess the Football Player | Playmaker",
            "description": (
                "Master Played With, Playmaker's daily Guess the Football Player teammate game, "
                "using post-2012 Transfermarkt co-appearance ladders and 5-life tactics."
            ),
            "h1_prefix": "PLAYED WITH",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to solve Playmaker's daily Guess the Football Player teammate puzzle across "
                "365 verified post-2012 Transfermarkt co-appearance ladders."
            ),
            "crumb_label": "Played With Strategy",
            "cta_label": "Play Today's Played With",
            "summary_label": "HOW PLAYED WITH (GUESS THE FOOTBALL PLAYER) WORKS",
            "summary_body": (
                "Played With is Playmaker's daily Guess the Football Player deduction challenge built "
                "around competitive club co-appearances. Each day at 00:00 UTC, one mystery footballer "
                "is selected from 365 verified Transfermarkt profiles, and up to five teammates are "
                "revealed in ascending order of post-2012 competitive club matches shared together: "
                "20th, 10th, 5th, 2nd, and #1 most frequent partner. You get 5 lives—every wrong guess "
                "or skip unlocks the next closer teammate until you nail the mystery star."
            ),
            "table_id": "played-with-benchmarks-table-heading",
            "table_h2": "VERIFIED POST-2012 TEAMMATE CO-APPEARANCE LADDERS",
            "table_pill": "365 PUZZLES · 20TH TO #1 · 5 LIVES",
            "table_headers": [
                "Mystery Player",
                "Card #1 (20th) → Card #2 (10th)",
                "Card #5 (#1 Partner)",
                "Club Overlap & Deduction Cue",
            ],
            "table_rows": [
                (
                    "João Félix (Portugal)",
                    "İlkay Gündoğan (42) → Saúl Ñíguez (81)",
                    "Jan Oblak (127)",
                    "Barcelona (42) + Atlético Madrid (81–127) immediately isolates a 2023/24 Barça loanee from Atlético.",
                ),
                (
                    "Pierre-Emile Højbjerg (Denmark)",
                    "Rodrigo Bentancur (64) → Shane Long (93)",
                    "Heung-min Son (157)",
                    "Tottenham (64, 157) + Southampton (93) pinpoints the exact Southampton-to-Spurs midfielder.",
                ),
                (
                    "Matheus Cunha (Brazil)",
                    "Lukas Klostermann (42) → Craig Dawson (53)",
                    "Nélson Semedo (85)",
                    "RB Leipzig (42) + Wolves (53–85) narrows the answer to a single Bundesliga-to-Wolves forward.",
                ),
                (
                    "Ronald Araujo (Uruguay)",
                    "Gerard Martín (54) → Marc-André ter Stegen (98)",
                    "Pedri (150)",
                    "All 5 cards share Barcelona only, signalling a one-club modern core starter since 2020.",
                ),
                (
                    "Cole Palmer (England)",
                    "Thiago Silva (33) → Trevoh Chalobah (64)",
                    "Moisés Caicedo (116)",
                    "Lower #1 cap (116) plus Thiago Silva (33) points to a 2023 Chelsea arrival who became an instant starter.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "READING THE 20TH-TO-#1 LADDER",
                    "title": "Use Card #1 and Card #2 Together to Triangulate Two Clubs Fast",
                    "paragraphs": [
                        "The biggest trap in Played With is firing a blind guess on Card #1 alone. Because Card #1 is the mystery player's 20th most frequent post-2012 club teammate, it often comes from a single season or a short loan spell—like İlkay Gündoğan (42 matches with João Félix at Barcelona) or Lukas Klostermann (42 matches with Matheus Cunha at RB Leipzig).",
                        "Whenever Card #1 and Card #2 come from different clubs, their intersection usually collapses the entire world database down to one or two players. Seeing Rodrigo Bentancur (Tottenham, 64) followed by Shane Long (Southampton, 93) immediately identifies Pierre-Emile Højbjerg before you even need Hugo Lloris, Harry Kane, or Heung-min Son.",
                        "Conversely, when Cards #1 through #3 all belong to the exact same club (such as Gerard Martín, Marc-André ter Stegen, and Jules Koundé for Ronald Araujo at Barcelona), you know you are looking for a multi-season mainstay at that club rather than a journeyman—so check which teammate is missing from that club's core XI.",
                    ],
                    "tip": "Read the match count on Card #1 alongside the player's name: 30–45 matches usually means one shared season, while 70+ on Card #1 signals a long-tenured club veteran.",
                },
                {
                    "num": "02",
                    "badge": "POST-2012 CLUB SCOPE",
                    "title": "Why Match Counts Exclude National-Team Caps and Pre-2012 Seasons",
                    "paragraphs": [
                        "Played With tracks verified Transfermarkt post-2012 competitive senior club co-appearances across top domestic and European competitions (updated to June 2026). International matches for national teams are excluded, which is why a star's #1 teammate is always a club partner—even if they played 100 times together for their country.",
                        "Understanding the post-2012 cutoff also helps calibrate veteran stars. A player who spent 2013–2025 at one club will show #1 counts well above 250–350 matches, whereas a younger breakout star like Cole Palmer (whose senior regular minutes began in 2023 at Chelsea) tops out at 116 matches with Moisés Caicedo.",
                        "Notice also that goalkeepers and durable central midfielders frequently occupy the #1 slot (Jan Oblak for João Félix, Pedri for Ronald Araujo, Moisés Caicedo for Cole Palmer) because they rarely rotate and stay on the pitch for 90 minutes.",
                    ],
                    "tip": "Check the gap between Card #1 and Card #5: a tight range (33 to 116) screams a young or recently arrived starter; a wide range (80 to 350+) signals a decade-long veteran.",
                },
                {
                    "num": "03",
                    "badge": "LIFE MANAGEMENT & VERIFICATION",
                    "title": "Know When to Skip vs. Guess to Protect Your 5-Life Run",
                    "paragraphs": [
                        "You have 5 lives across 5 teammate cards, and every wrong guess or skip reveals the next closer teammate. If Card #1 only gives you one club with 15 plausible teammates, submitting a high-upside guess from that exact squad costs the exact same 1 life as skipping—so only skip if you genuinely have no candidate in mind.",
                        "Played With is a fixed-answer puzzle without automated Check VAR appeals.",
                    ],
                    "tip": "Never waste a guess on a player who already appeared on one of the revealed teammate cards—the mystery player is always someone else from that shared dressing room.",
                },
            ],
            "faqs": [
                (
                    "Is Played With a Guess the Football Player game?",
                    "Yes. Played With is Playmaker's daily Guess the Football Player challenge where you deduce one mystery footballer from 5 teammates ranked 20th to #1 in shared competitive club matches.",
                ),
                (
                    "How many lives do you get in Played With?",
                    "You get 5 lives per daily puzzle. Each wrong guess or skip deducts 1 life and reveals the next closer teammate card.",
                ),
                (
                    "Do international national-team matches count in Played With?",
                    "No. Played With counts post-2012 competitive senior club co-appearances across top domestic and European competitions sourced from Transfermarkt (updated to June 2026).",
                ),
                (
                    "Why doesn't Played With have a Check VAR button?",
                    "Played With is a fixed-answer mode without automated Check VAR appeals. If you spot a data issue, use the in-game Report Issue button or /report-bug.html.",
                ),
                (
                    "What order are the 5 teammate clues revealed in?",
                    "Clues always unlock from least to most frequent among the five selected ranks: 20th, 10th, 5th, 2nd, and finally the #1 most frequent club teammate.",
                ),
                (
                    "When does Played With reset each day?",
                    "A new mystery player publishes every day at 00:00 UTC alongside Playmaker's 7-day playable archive.",
                ),
            ],
        },
        "es": {
            "route_key": "played_with_strategy",
            "game_id": "played_with",
            "accent": "#f97316",
            "icon": "group",
            "title": "Estrategia Jugó Con: Adivina el Jugador | Playmaker",
            "description": (
                "Domina Jugó Con, el reto diario Adivina el Jugador por compañeros, con escaleras "
                "de partidos juntos desde 2012 en Transfermarkt y 5 vidas."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "JUGÓ CON",
            "subtitle": (
                "Cómo resolver el reto diario Adivina el Jugador de Playmaker en 365 escaleras "
                "verificadas de compañeros de club desde 2012."
            ),
            "crumb_label": "Estrategia Jugó Con",
            "cta_label": "Jugar Jugó Con de Hoy",
            "summary_label": "CÓMO FUNCIONA JUGÓ CON (ADIVINA EL JUGADOR)",
            "summary_body": (
                "Jugó Con es el juego diario Adivina el Jugador de Playmaker basado en partidos "
                "oficiales compartidos en clubes. Cada día a las 00:00 UTC se selecciona un futbolista "
                "misterioso entre 365 perfiles verificados de Transfermarkt y se revelan hasta cinco "
                "compañeros en orden ascendente de partidos oficiales juntos desde 2012: 20.º, 10.º, "
                "5.º, 2.º y #1 socio más frecuente. Dispones de 5 vidas: cada fallo o salto destapa "
                "al siguiente compañero más cercano."
            ),
            "table_id": "played-with-benchmarks-table-heading",
            "table_h2": "ESCALERAS VERIFICADAS DE PARTIDOS JUNTOS DESDE 2012",
            "table_pill": "365 PUZZLES · DEL 20.º AL #1 · 5 VIDAS",
            "table_headers": [
                "Jugador Misterioso",
                "Carta #1 (20.º) → Carta #2 (10.º)",
                "Carta #5 (Socio #1)",
                "Cruce de Clubes y Clave de Deducción",
            ],
            "table_rows": [
                (
                    "João Félix (Portugal)",
                    "İlkay Gündoğan (42) → Saúl Ñíguez (81)",
                    "Jan Oblak (127)",
                    "Barcelona (42) + Atlético Madrid (81–127) aísla al instante al cedido del Atlético al Barça en 2023/24.",
                ),
                (
                    "Pierre-Emile Højbjerg (Dinamarca)",
                    "Rodrigo Bentancur (64) → Shane Long (93)",
                    "Heung-min Son (157)",
                    "Tottenham (64, 157) + Southampton (93) identifica al mediocentro exacto entre ambos clubes ingleses.",
                ),
                (
                    "Matheus Cunha (Brasil)",
                    "Lukas Klostermann (42) → Craig Dawson (53)",
                    "Nélson Semedo (85)",
                    "RB Leipzig (42) + Wolves (53–85) acota la respuesta a un único delantero de Bundesliga a Wolves.",
                ),
                (
                    "Ronald Araujo (Uruguay)",
                    "Gerard Martín (54) → Marc-André ter Stegen (98)",
                    "Pedri (150)",
                    "Las 5 cartas comparten solo el Barcelona, señal clara de un titular fijo del club desde 2020.",
                ),
                (
                    "Cole Palmer (Inglaterra)",
                    "Thiago Silva (33) → Trevoh Chalobah (64)",
                    "Moisés Caicedo (116)",
                    "Un tope #1 moderado (116) junto a Thiago Silva (33) señala a un fichaje del Chelsea 2023 titular inmediato.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "LEER LA ESCALERA DEL 20.º AL #1",
                    "title": "Cruza la Carta #1 y la Carta #2 para Triangular Dos Clubes al Instante",
                    "paragraphs": [
                        "El error más habitual en Jugó Con es disparar sin contexto en la Carta #1. Al tratarse del 20.º compañero más frecuente desde 2012, suele corresponder a una sola temporada o una cesión breve, como İlkay Gündoğan (42 partidos con João Félix en el Barcelona) o Lukas Klostermann (42 con Matheus Cunha en el RB Leipzig).",
                        "Cuando la Carta #1 y la Carta #2 pertenecen a clubes distintos, su intersección reduce toda la base de datos a uno o dos nombres. Ver a Rodrigo Bentancur (Tottenham, 64) y después a Shane Long (Southampton, 93) apunta directo a Pierre-Emile Højbjerg sin necesitar siquiera a Harry Kane ni a Heung-min Son.",
                        "En cambio, si las cartas #1 a #3 son todas del mismo club (como Gerard Martín, Ter Stegen y Koundé para Ronald Araujo en el Barcelona), sabes que buscas a un pilar estable de esa plantilla y solo debes detectar quién falta en el once base.",
                    ],
                    "tip": "Fíjate en la cifra de partidos de la Carta #1: entre 30 y 45 suele indicar una temporada compartida; más de 70 apunta a un veterano de larga etapa.",
                },
                {
                    "num": "02",
                    "badge": "ALCANCE DE CLUBES DESDE 2012",
                    "title": "Por Qué No Cuentan los Partidos de Selección ni Temporadas Previas a 2012",
                    "paragraphs": [
                        "Jugó Con contabiliza exclusivamente partidos oficiales sénior juntos en clubes desde 2012 en grandes ligas domésticas y competiciones europeas de Transfermarkt (actualizado a junio de 2026). Los partidos de selección nacional no se suman, por lo que el compañero #1 siempre pertenece a un club.",
                        "Tener presente el corte de 2012 ayuda a calibrar la edad del jugador misterioso. Un futbolista joven que se consolidó en 2023 como Cole Palmer en el Chelsea alcanza un máximo de 116 partidos con Moisés Caicedo, mientras que un veterano de una década en el mismo equipo supera con facilidad los 250–350.",
                        "Además, los porteros y mediocentros con pocos descansos suelen ocupar el puesto #1 (Jan Oblak con João Félix, Pedri con Araujo, Caicedo con Palmer) por su continuidad de 90 minutos.",
                    ],
                    "tip": "Observa el salto entre la Carta #1 y la Carta #5: un rango compacto (33 a 116) delata a un talento reciente; uno amplio (80 a 350+) indica un referente de larga trayectoria.",
                },
                {
                    "num": "03",
                    "badge": "GESTIÓN DE VIDAS Y VERIFICACIÓN",
                    "title": "Cuándo Conviene Enviar un Nombre vs. Saltar Pista con 5 Vidas",
                    "paragraphs": [
                        "Dispones de 5 vidas para 5 cartas de compañeros, y tanto un fallo como un salto revelan la siguiente pista. Si la Carta #1 te permite acotar una plantilla concreta de 15 titulares, probar un candidato probable cuesta exactamente la misma 1 vida que saltar.",
                        "Jugó Con es un modo de respuesta fija sin botón de Revisar VAR automático.",
                    ],
                    "tip": "Nunca envíes a un jugador que ya aparece en las cartas reveladas: el futbolista misterioso es siempre otro compañero de ese vestuario.",
                },
            ],
            "faqs": [
                (
                    "¿Jugó Con es un juego de Adivina el Jugador?",
                    "Sí. Jugó Con es el reto diario Adivina el Jugador de Playmaker donde deduces a un futbolista misterioso a partir de 5 compañeros ordenados del 20.º al #1 en partidos oficiales juntos.",
                ),
                (
                    "¿Cuántas vidas tengo en Jugó Con?",
                    "Dispones de 5 vidas por reto diario. Cada error o salto resta 1 vida y destapa la siguiente carta de compañero.",
                ),
                (
                    "¿Cuentan los partidos con la selección nacional en Jugó Con?",
                    "No. Jugó Con solo contabiliza partidos oficiales sénior en clubes desde 2012 en grandes ligas y torneos europeos según Transfermarkt (actualizado a junio de 2026).",
                ),
                (
                    "¿Por qué Jugó Con no utiliza apelación VAR automática?",
                    "Jugó Con es un modo de respuesta fija; si detectas un posible error de datos, puedes reportarlo desde Reportar Problema o en /es/report-bug.html.",
                ),
                (
                    "¿En qué orden se revelan los 5 compañeros?",
                    "Siempre de menos a más frecuente entre los cinco rangos elegidos: 20.º, 10.º, 5.º, 2.º y finalmente el #1 compañero más frecuente en clubes.",
                ),
                (
                    "¿A qué hora se actualiza Jugó Con?",
                    "Cada día a las 00:00 UTC junto con el archivo jugable de los últimos 7 días.",
                ),
            ],
        },
    },
    "passport_fc_strategy": {
        "en": {
            "route_key": "passport_fc_strategy",
            "game_id": "passport_fc",
            "accent": "#10b981",
            "icon": "public",
            "title": "Passport FC Strategy: Football Nationality Guide | Playmaker",
            "description": (
                "Master Playmaker's daily Passport FC club nationality quiz across 45 clubs, "
                "1,440 verified Transfermarkt stamps, and rare 1-player Unicorn tiers."
            ),
            "h1_prefix": "PASSPORT FC",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to collect all 4 progressive nationality stamps—including rare 1-player "
                "Unicorns—across 45 clubs and 1,440 verified Transfermarkt rows."
            ),
            "crumb_label": "Passport FC Strategy",
            "cta_label": "Play Today's Passport FC",
            "summary_label": "HOW PASSPORT FC WORKS IN PLAYMAKER",
            "summary_body": (
                "Passport FC is Playmaker's daily football nationality puzzle covering 360 boards "
                "across 45 anchor clubs and 108 FIFA nationalities (1,440 verified rows in Transfermarkt "
                "updated to June 2026). Every board pairs one featured club with four progressive stamps: "
                "Tier 1 (Easy, large talent pool), Tier 2 (Medium), Tier 3 (Hard), and Tier 4 (The Unicorn, "
                "a rare nation represented by only 1 or 2 eligible players in club history). Any qualifying "
                "senior player since 1990—plus verified historical legends—stamps the active tier."
            ),
            "table_id": "passport-fc-benchmarks-table-heading",
            "table_h2": "VERIFIED CLUB PASSPORT LADDERS & 1-PLAYER UNICORNS",
            "table_pill": "45 CLUBS · 1,440 ROWS · 5 LIVES",
            "table_headers": [
                "Anchor Club",
                "Tiers 1 → 3 (Easy / Med / Hard)",
                "Tier 4: The Unicorn",
                "Verified Unicorn Answer & Pool Size",
            ],
            "table_rows": [
                (
                    "Barcelona",
                    "France (14) → Argentina (9) → Ivory Coast (2)",
                    "Iceland (1)",
                    "Eiður Guðjohnsen (1) — Yaya Touré & Franck Kessié cover Ivory Coast (2) on Tier 3.",
                ),
                (
                    "Arsenal",
                    "England (70) → Netherlands (6) → Switzerland (5)",
                    "Chile (1)",
                    "Alexis Sánchez (1) — Granit Xhaka & Stephan Lichtsteiner anchor Switzerland (5).",
                ),
                (
                    "Juventus",
                    "Argentina (12) → Portugal (9) → Chile (3)",
                    "Venezuela (1)",
                    "Tomás Rincón (1) — Arturo Vidal & Marcelo Salas unlock Chile (3) on Tier 3.",
                ),
                (
                    "Bayern Munich",
                    "Germany (113) → Brazil (9) → Senegal (4)",
                    "Poland (1)",
                    "Robert Lewandowski (1) — Sadio Mané & Nicolas Jackson cover Senegal (4).",
                ),
                (
                    "Paris Saint-Germain",
                    "Argentina (10) → Morocco (6) → Uruguay (5)",
                    "Georgia (1)",
                    "Khvicha Kvaratskhelia (1) — Achraf Hakimi (Morocco) & Edinson Cavani (Uruguay) breeze through Tiers 2–3.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "PROTECTING LIVES FOR THE UNICORN",
                    "title": "Play Safe on Tiers 1–3 So You Reach Tier 4 With All 5 Lives Intact",
                    "paragraphs": [
                        "In Passport FC, there is zero bonus for picking an obscure player on Tier 1 (Easy) or Tier 2 (Medium). When Barcelona asks for France (14 eligible players) or Arsenal asks for England (70 eligible players), submit your most indisputable modern star—Thierry Henry, Antoine Griezmann, or Bukayo Saka—and bank every single life for Tier 4.",
                        "Tier 3 (Hard) typically shrinks to a 2-to-5 player pool, such as Ivory Coast at Barcelona (Yaya Touré, Franck Kessié) or Chile at Juventus (Arturo Vidal, Marcelo Salas). Before guessing on Tier 3, double-check that the player made official senior appearances or signed permanently for the club rather than appearing only in a pre-season friendly.",
                        "Arriving at Tier 4 (The Unicorn) with all 5 lives gives you breathing room to test 2 or 3 plausible eras if the single-player nation does not click immediately—such as Tomás Rincón for Venezuela at Juventus or Eiður Guðjohnsen for Iceland at Barcelona.",
                    ],
                    "tip": "Never show off with a fringe academy guess on Tier 1 or Tier 2: save every life for Tier 3 and Tier 4 (The Unicorn).",
                },
                {
                    "num": "02",
                    "badge": "PRIMARY FIFA NATIONALITY RULES",
                    "title": "Understand Primary FIFA Nationality and Dual-Citizenship Edge Cases",
                    "paragraphs": [
                        "Every player in Playmaker's 1,440-row Passport FC dataset is mapped to their primary FIFA nationality recorded on Transfermarkt (updated to June 2026). That means a dual-national player counts for the senior national team they represented—not their country of birth or secondary passport.",
                        "For example, Achraf Hakimi counts for Morocco (not Spain), Riyad Mahrez counts for Algeria (not France), and Diego Costa counts for Spain (not Brazil). Keeping primary FIFA nationality in mind avoids the most common unforced error on Tier 2 and Tier 3 stamps.",
                        "Eligibility spans official senior transfers and appearances since 1990 alongside verified historic club legends (such as Diego Maradona at Barcelona or Franz Beckenbauer and Gerd Müller at Bayern Munich). Recent blockbuster transfers through June 2026—such as Khvicha Kvaratskhelia at PSG for Georgia—are also live in the dataset.",
                    ],
                    "tip": "When a Unicorn nation looks impossible for a giant club, scan the club's 2024–2026 signings first—recent arrivals like Kvaratskhelia (Georgia at PSG) often create brand-new 1-player Unicorns.",
                },
                {
                    "num": "03",
                    "badge": "HINTS & LIVE CHECK VAR",
                    "title": "Decode Unicorn Hints and Audit Edge Cases With Check VAR",
                    "paragraphs": [
                        "If Tier 4 stalls you, use the built-in position and era clues before burning multiple lives. Knowing whether Juventus's sole Venezuelan is a midfielder (Tomás Rincón) or Arsenal's sole Chilean is a forward (Alexis Sánchez) immediately eliminates false memories.",
                        "Finally, Passport FC supports live automated Check VAR appeals right inside the board.",
                    ],
                    "tip": "Pair the Unicorn nation with the club's 2010s and 2020s trophy squads first—many 1-player Unicorns are world-famous stars (Lewandowski at Bayern, Alexis Sánchez at Arsenal, Kvaratskhelia at PSG).",
                },
            ],
            "faqs": [
                (
                    "How many clubs and nationality rows are in Passport FC?",
                    "Passport FC covers 360 daily boards across 45 anchor clubs, 108 FIFA nations, and 1,440 verified Transfermarkt club-nationality rows updated to June 2026.",
                ),
                (
                    "How many lives do you get in Passport FC?",
                    "You start with 5 lives per daily passport. Wrong guesses cost 1 life, while any qualifying player stamps the active nationality tier.",
                ),
                (
                    "How are dual-nationality players handled in Passport FC?",
                    "Each player is assigned to their primary FIFA nationality recorded on Transfermarkt—for example, the senior national team they represented rather than secondary citizenship.",
                ),
                (
                    "Does Passport FC support Check VAR appeals?",
                    "Yes. Passport FC includes Playmaker's live Check VAR appeal button to audit contested answers and spelling aliases against verified Transfermarkt records.",
                ),
                (
                    "What is The Unicorn tier in Passport FC?",
                    "Tier 4 (The Unicorn) is the final stamp on each board, featuring a rare nationality represented by only 1 or 2 eligible players in that club's verified history.",
                ),
                (
                    "Do historical legends before 1990 count in Passport FC?",
                    "Yes. Eligibility covers official senior appearances and transfers since 1990 plus verified iconic club legends such as Diego Maradona, Franz Beckenbauer, and Gerd Müller.",
                ),
            ],
        },
        "es": {
            "route_key": "passport_fc_strategy",
            "game_id": "passport_fc",
            "accent": "#10b981",
            "icon": "public",
            "title": "Estrategia Pasaporte FC: Sellos y Unicornios | Playmaker",
            "description": (
                "Domina el quiz diario de nacionalidades Pasaporte FC en 45 clubes y 1,440 filas "
                "verificadas de Transfermarkt hasta superar El Unicornio con 5 vidas."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "PASAPORTE FC",
            "subtitle": (
                "Cómo conseguir los 4 sellos progresivos de nacionalidad —incluido El Unicornio "
                "de 1 jugador— en 45 clubes y 1,440 filas verificadas de Transfermarkt."
            ),
            "crumb_label": "Estrategia Pasaporte FC",
            "cta_label": "Jugar Pasaporte FC de Hoy",
            "summary_label": "CÓMO FUNCIONA PASAPORTE FC EN PLAYMAKER",
            "summary_body": (
                "Pasaporte FC es el puzzle diario de nacionalidades de Playmaker con 360 tableros "
                "que abarcan 45 clubes ancla y 108 nacionalidades FIFA (1,440 filas verificadas en "
                "Transfermarkt actualizadas a junio de 2026). Cada reto combina un club destacado "
                "con cuatro niveles crecientes: Nivel 1 (Fácil), Nivel 2 (Medio), Nivel 3 (Difícil) "
                "y Nivel 4 (El Unicornio, un país con solo 1 o 2 futbolistas elegibles en la historia "
                "del club). Cualquier jugador sénior desde 1990 —más leyendas históricas verificadas— "
                "sella el nivel activo."
            ),
            "table_id": "passport-fc-benchmarks-table-heading",
            "table_h2": "PASAPORTES VERIFICADOS DE CLUBES Y UNICORNIOS DE 1 JUGADOR",
            "table_pill": "45 CLUBES · 1,440 FILAS · 5 VIDAS",
            "table_headers": [
                "Club Ancla",
                "Niveles 1 → 3 (Fácil / Medio / Difícil)",
                "Nivel 4: El Unicornio",
                "Respuesta Verificada y Tamaño del Pool",
            ],
            "table_rows": [
                (
                    "Barcelona",
                    "Francia (14) → Argentina (9) → Costa de Marfil (2)",
                    "Islandia (1)",
                    "Eiður Guðjohnsen (1) — Yaya Touré y Franck Kessié cubren Costa de Marfil (2) en el Nivel 3.",
                ),
                (
                    "Arsenal",
                    "Inglaterra (70) → Países Bajos (6) → Suiza (5)",
                    "Chile (1)",
                    "Alexis Sánchez (1) — Granit Xhaka y Stephan Lichtsteiner aseguran Suiza (5).",
                ),
                (
                    "Juventus",
                    "Argentina (12) → Portugal (9) → Chile (3)",
                    "Venezuela (1)",
                    "Tomás Rincón (1) — Arturo Vidal y Marcelo Salas desbloquean Chile (3) en el Nivel 3.",
                ),
                (
                    "Bayern Munich",
                    "Alemania (113) → Brasil (9) → Senegal (4)",
                    "Polonia (1)",
                    "Robert Lewandowski (1) — Sadio Mané y Nicolas Jackson cubren Senegal (4).",
                ),
                (
                    "Paris Saint-Germain",
                    "Argentina (10) → Marruecos (6) → Uruguay (5)",
                    "Georgia (1)",
                    "Khvicha Kvaratskhelia (1) — Achraf Hakimi (Marruecos) y Edinson Cavani (Uruguay) superan fácil los Niveles 2 y 3.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "GUARDAR VIDAS PARA EL UNICORNIO",
                    "title": "Asegura los Niveles 1 a 3 para Llegar al Nivel 4 con Tus 5 Vidas",
                    "paragraphs": [
                        "En Pasaporte FC no hay bonificación por arriesgar con un nombre rebuscado en el Nivel 1 (Fácil) o Nivel 2 (Medio). Si el Barcelona pide Francia (14 jugadores válidos) o el Arsenal pide Inglaterra (70), envía a tu estrella más indiscutible —Thierry Henry, Antoine Griezmann o Bukayo Saka— y guarda tus 5 vidas intactas para el final.",
                        "El Nivel 3 (Difícil) suele reducir el abanico a entre 2 y 5 futbolistas, como Costa de Marfil en el Barcelona (Yaya Touré, Franck Kessié) o Chile en la Juventus (Arturo Vidal, Marcelo Salas). Antes de responder, confirma que el jugador disputó partidos oficiales o fichó por el primer equipo.",
                        "Llegar al Nivel 4 (El Unicornio) con las 5 vidas completas te permite explorar con calma épocas distintas si el país único no te viene a la cabeza al instante, como Tomás Rincón por Venezuela en la Juventus o Eiður Guðjohnsen por Islandia en el Barcelona.",
                    ],
                    "tip": "No arriesgues con canteranos dudosos en los Niveles 1 y 2: reserva todas tus vidas para el Nivel 3 y El Unicornio.",
                },
                {
                    "num": "02",
                    "badge": "NACIONALIDAD FIFA PRINCIPAL",
                    "title": "Domina la Regla de Nacionalidad FIFA y Dobles Pasaportes",
                    "paragraphs": [
                        "Cada futbolista de las 1,440 filas de Pasaporte FC se asigna a su nacionalidad FIFA principal registrada en Transfermarkt (actualizado a junio de 2026). Por eso los jugadores con doble pasaporte cuentan para la selección absoluta que representaron y no para su país de nacimiento secundario.",
                        "Por ejemplo, Achraf Hakimi computa para Marruecos (no España), Riyad Mahrez para Argelia (no Francia) y Diego Costa para España (no Brasil). Recordar esta regla evita el fallo más habitual en los niveles intermedios.",
                        "La elegibilidad abarca traspasos y partidos oficiales sénior desde 1990 más leyendas históricas verificadas (como Diego Maradona en el Barcelona o Franz Beckenbauer y Gerd Müller en el Bayern Munich), además de fichajes recientes hasta junio de 2026 como Khvicha Kvaratskhelia por Georgia en el PSG.",
                    ],
                    "tip": "Cuando un país Unicornio parezca imposible en un club gigante, repasa primero los fichajes 2024–2026: incorporaciones recientes como Kvaratskhelia crean nuevos Unicornios de 1 jugador.",
                },
                {
                    "num": "03",
                    "badge": "PISTAS Y REVISAR VAR EN VIVO",
                    "title": "Aprovecha las Pistas de El Unicornio y Audita Casos con Revisar VAR",
                    "paragraphs": [
                        "Si el Nivel 4 se resiste, usa las pistas integradas de posición y época antes de quemar varias vidas. Saber si el único venezolano de la Juventus es centrocampista (Tomás Rincón) o el único chileno del Arsenal es delantero (Alexis Sánchez) elimina falsos recuerdos al momento.",
                        "Por último, Pasaporte FC incluye apelaciones automáticas con el botón Revisar VAR en vivo.",
                    ],
                    "tip": "Cruza primero el país Unicornio con las plantillas campeonas de los años 2010 y 2020: muchos Unicornios son estrellas mundiales (Lewandowski en el Bayern, Alexis Sánchez en el Arsenal, Kvaratskhelia en el PSG).",
                },
            ],
            "faqs": [
                (
                    "¿Cuántos clubes y filas de nacionalidad cubre Pasaporte FC?",
                    "Pasaporte FC incluye 360 tableros diarios en 45 clubes ancla, 108 selecciones FIFA y 1,440 filas verificadas de Transfermarkt actualizadas a junio de 2026.",
                ),
                (
                    "¿Cuántas vidas tengo en Pasaporte FC?",
                    "Empiezas con 5 vidas por pasaporte diario. Cada fallo resta 1 vida y cualquier jugador elegible del club y país sella el nivel activo.",
                ),
                (
                    "¿Cómo se gestiona la doble nacionalidad en Pasaporte FC?",
                    "Cada jugador se asigna a su nacionalidad FIFA principal en Transfermarkt, correspondiente a la selección absoluta que representó.",
                ),
                (
                    "¿Pasaporte FC tiene apelación Revisar VAR en vivo?",
                    "Sí. Pasaporte FC integra el botón Revisar VAR para auditar en tiempo real cualquier fallo discutido o alias frente a los registros verificados de Transfermarkt.",
                ),
                (
                    "¿Qué es el nivel El Unicornio en Pasaporte FC?",
                    "El Nivel 4 (El Unicornio) es el sello final del tablero y corresponde a un país con solo 1 o 2 futbolistas elegibles en la historia verificada del club.",
                ),
                (
                    "¿Cuentan las leyendas históricas anteriores a 1990 en Pasaporte FC?",
                    "Sí. Se incluyen fichajes y apariciones sénior desde 1990 junto con leyendas históricas verificadas como Diego Maradona, Franz Beckenbauer y Gerd Müller.",
                ),
            ],
        },
    },
    "anyone_but_strategy": {
        "en": {
            "route_key": "anyone_but_strategy",
            "game_id": "anyone_but",
            "accent": "#ff6699",
            "icon": "person_off",
            "title": "Anyone But Strategy: Inverse Football Trivia | Playmaker",
            "description": (
                "Master Playmaker's daily Anyone But inverse football trivia with 3-table "
                "multi-hit combo routes, Transfermarkt benchmarks, and 5-life tactics."
            ),
            "h1_prefix": "ANYONE BUT",
            "h1_accent": "STRATEGY GUIDE",
            "subtitle": (
                "How to sweep all 3 criteria tables while avoiding today's excluded star using "
                "multi-hit combos across 360 verified Transfermarkt boards."
            ),
            "crumb_label": "Anyone But Strategy",
            "cta_label": "Play Today's Anyone But",
            "summary_label": "HOW ANYONE BUT (INVERSE FOOTBALL TRIVIA) WORKS",
            "summary_body": (
                "Anyone But is Playmaker's daily inverse football trivia puzzle spanning 360 boards "
                "and 1,080 verified Transfermarkt criteria tables (1990 to June 2026). Each board "
                "names one iconic excluded superstar—such as Bernardo Silva, Thiago Alcántara, or "
                "Zlatan Ibrahimović—and challenges you to fill three simultaneous criteria tables "
                "built from that star's career traits without using them. You get 5 lives, and smart "
                "guesses that satisfy two or all three tables at once trigger multi-hit combos."
            ),
            "table_id": "anyone-but-benchmarks-table-heading",
            "table_h2": "VERIFIED 3-TABLE BOARDS & MULTI-HIT COMBO ROUTES",
            "table_pill": "360 BOARDS · 1,080 TABLES · 5 LIVES",
            "table_headers": [
                "Excluded Star",
                "Three Simultaneous Criteria Tables",
                "Verified Combo Hit",
                "Why That Combo Accelerates the Sweep",
            ],
            "table_rows": [
                (
                    "Thiago Alcántara",
                    "Spanish at Bayern (7) · Barça & Bayern (6) · Bayern & Liverpool (11)",
                    "Pepe Reina (3-table hit)",
                    "Pepe Reina clears a slot in all 3 tables in one guess; Xabi Alonso and Philippe Coutinho each hit 2 tables.",
                ),
                (
                    "Bernardo Silva",
                    "Benfica & Man City (8) · Benfica ≥ €80M peak (5) · Portuguese 100+ goals (12)",
                    "Rúben Dias (2-table hit)",
                    "Rúben Dias satisfies both Benfica & Man City and Benfica ≥ €80M peak value simultaneously.",
                ),
                (
                    "Georginio Wijnaldum",
                    "Dutch at Liverpool (10) · Feyenoord & PSV (13) · PSV ≥ €50M peak (7)",
                    "Cody Gakpo (2-table hit)",
                    "Cody Gakpo hits Dutch at Liverpool and PSV ≥ €50M peak value at once.",
                ),
                (
                    "Christian Eriksen",
                    "Danish at Ajax (16) · Ajax & Man Utd (11) · Danish 75+ goals (11)",
                    "Kasper Dolberg (2-table hit)",
                    "Kasper Dolberg clears both Danish at Ajax and Danish 75+ career goals in a single submission.",
                ),
                (
                    "Zlatan Ibrahimović",
                    "Swedish at Juventus (6) · Barça & Juventus (13) · Swedish 50+ goals (13)",
                    "Zero 3-way overlap",
                    "When tables share no combo star, clear the narrowest 6-player table (Swedish at Juventus: Kulusevski, Ekdal) first.",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "MULTI-HIT COMBO HUNTING",
                    "title": "Scan for 2-Table and 3-Table Combo Players Before Filling Single Slots",
                    "paragraphs": [
                        "Every Anyone But board is generated around three traits of the excluded superstar—for example, a nationality + club pair, a dual-club overlap, and a market-value or career-goal milestone. Because all three tables describe the excluded player's career neighborhood, other stars who walked a similar path often qualify for two or even all three tables at once.",
                        "On the Thiago Alcántara board (Spanish at Bayern, Barcelona & Bayern, Bayern & Liverpool), Pepe Reina unlocks all three tables in a single guess, while Xabi Alonso (Spanish at Bayern + Bayern & Liverpool) and Philippe Coutinho (Barcelona & Bayern + Bayern & Liverpool) each deliver 2-table hits. Finding those intersections first builds momentum without risking lives on obscure single-table fillers.",
                        "When a board has no combo overlap—like Zlatan Ibrahimović's split between Swedish at Juventus (6 players), Barcelona & Juventus (13), and Swedish 50+ goals (13)—pivot immediately to the smallest table first so you can focus your mental recall while all 5 lives remain intact.",
                    ],
                    "tip": "Read all three table headers together before typing your first guess: any player who fits two headers gives you double progress at zero extra risk.",
                },
                {
                    "num": "02",
                    "badge": "EXCLUDED-STAR SAFETY & THRESHOLDS",
                    "title": "How the Excluded-Star Rule and Peak Market-Value Thresholds Work",
                    "paragraphs": [
                        "One player-friendly rule built directly into Playmaker's Anyone But engine: if you accidentally submit today's excluded star, the board displays a reminder without deducting a life. Only genuinely ineligible players who fail all three tables cost 1 of your 5 lives.",
                        "Pay close attention to the exact threshold wording on valuation and goal tables. A table like 'Played for Benfica (peak market value ≥ €80M)' uses Transfermarkt historical peak market valuation—not current market value and not transfer fee paid. That is why Jan Oblak, Enzo Fernández, João Félix, João Neves, and Rúben Dias all qualify on Bernardo Silva's board.",
                        "Similarly, career-goal tables such as 'Portuguese with 100+ career goals' or 'Danish with 75+ career goals' pull verified Transfermarkt senior goal totals from 1990 through June 2026, including prolific domestic-league forwards (like Paulinho or Pizzi for Portugal) alongside marquee Champions League stars.",
                    ],
                    "tip": "On peak-value tables (≥ €50M or ≥ €80M), remember that goalkeepers and defenders who peaked years ago (like Jan Oblak or Rúben Dias) still qualify even if their current valuation dropped.",
                },
                {
                    "num": "03",
                    "badge": "CLEARING THE FINAL SLOTS & VAR",
                    "title": "Finish Tight Tables Systematically and Use Check VAR for Disputed Aliases",
                    "paragraphs": [
                        "As each table approaches completion, switch from broad star recall to era-by-era club sweeps. On 'Played for BOTH Ajax & Manchester United', sweeping Erik ten Hag's 2022–2024 signings (Antony, André Onana) plus 2010s bridges (Daley Blind) clears the bulk of the table quickly before you reach earlier veterans.",
                        "Finally, Anyone But supports live automated Check VAR appeals right inside the board.",
                    ],
                    "tip": "Use the board's built-in hints on the final 1–2 slots of a 10+ player table rather than burning your last life on a marginal peak-value guess.",
                },
            ],
            "faqs": [
                (
                    "What happens if I accidentally guess the excluded player in Anyone But?",
                    "Guessing today's excluded superstar shows a reminder without costing a life. Only ineligible players who fail all three criteria tables deduct 1 of your 5 lives.",
                ),
                (
                    "How do multi-hit combos work in Anyone But?",
                    "If a player you submit satisfies two or all three criteria tables at the same time—such as Pepe Reina on Thiago Alcántara's board—they automatically fill a slot in every matching table.",
                ),
                (
                    "How are peak market-value tables calculated in Anyone But?",
                    "Peak market-value tables (such as ≥ €50M or ≥ €80M) use each player's highest historical Transfermarkt market valuation updated to June 2026, regardless of their current value.",
                ),
                (
                    "Does Anyone But support Check VAR appeals?",
                    "Yes. Anyone But includes Playmaker's live Check VAR appeal button to audit contested answers and spelling aliases against verified Transfermarkt records.",
                ),
                (
                    "How many tables and lives are in each Anyone But board?",
                    "Every daily board features 3 simultaneous criteria tables and 5 lives, backed by 360 verified Transfermarkt puzzles (1,080 tables total).",
                ),
                (
                    "When does Anyone But update each day?",
                    "A new excluded star and 3-table board unlock every day at 00:00 UTC alongside Playmaker's 7-day playable archive.",
                ),
            ],
        },
        "es": {
            "route_key": "anyone_but_strategy",
            "game_id": "anyone_but",
            "accent": "#ff6699",
            "icon": "person_off",
            "title": "Estrategia Cualquiera Menos: Trivia Inversa | Playmaker",
            "description": (
                "Domina Cualquiera Menos, la trivia inversa diaria de Playmaker, con rutas combo "
                "en 3 tablas, ejemplos de Transfermarkt y gestión de 5 vidas."
            ),
            "h1_prefix": "ESTRATEGIA DE",
            "h1_accent": "CUALQUIERA MENOS",
            "subtitle": (
                "Cómo completar las 3 tablas de criterios evitando a la estrella excluida mediante "
                "combos múltiples en 360 tableros verificados de Transfermarkt."
            ),
            "crumb_label": "Estrategia Cualquiera Menos",
            "cta_label": "Jugar Cualquiera Menos de Hoy",
            "summary_label": "CÓMO FUNCIONA CUALQUIERA MENOS (TRIVIA INVERSA)",
            "summary_body": (
                "Cualquiera Menos es el puzzle diario de trivia inversa de Playmaker con 360 "
                "tableros y 1,080 tablas de criterios verificadas en Transfermarkt (1990 a junio "
                "de 2026). Cada día aparece una estrella excluida —como Bernardo Silva, Thiago "
                "Alcántara o Zlatan Ibrahimović— junto a tres tablas simultáneas basadas en su "
                "trayectoria que debes completar sin nombrarla. Tienes 5 vidas y los jugadores "
                "que cumplen dos o tres tablas a la vez activan combos múltiples."
            ),
            "table_id": "anyone-but-benchmarks-table-heading",
            "table_h2": "TABLEROS VERIFICADOS DE 3 TABLAS Y RUTAS COMBO",
            "table_pill": "360 TABLEROS · 1,080 TABLAS · 5 VIDAS",
            "table_headers": [
                "Estrella Excluida",
                "Tres Tablas de Criterios Simultáneas",
                "Acierto Combo Verificado",
                "Por Qué Ese Combo Acelera el Tablero",
            ],
            "table_rows": [
                (
                    "Thiago Alcántara",
                    "Español en Bayern (7) · Barça y Bayern (6) · Bayern y Liverpool (11)",
                    "Pepe Reina (combo 3 tablas)",
                    "Pepe Reina despeja las 3 tablas en un solo envío; Xabi Alonso y Philippe Coutinho aciertan 2 tablas cada uno.",
                ),
                (
                    "Bernardo Silva",
                    "Benfica y Man City (8) · Benfica pico ≥ €80M (5) · Portugués 100+ goles (12)",
                    "Rúben Dias (combo 2 tablas)",
                    "Rúben Dias cumple a la vez Benfica y Man City y valor pico ≥ €80M en el Benfica.",
                ),
                (
                    "Georginio Wijnaldum",
                    "Neerlandés en Liverpool (10) · Feyenoord y PSV (13) · PSV pico ≥ €50M (7)",
                    "Cody Gakpo (combo 2 tablas)",
                    "Cody Gakpo desbloquea simultáneamente neerlandés en Liverpool y PSV con valor pico ≥ €50M.",
                ),
                (
                    "Christian Eriksen",
                    "Danés en Ajax (16) · Ajax y Man Utd (11) · Danés 75+ goles (11)",
                    "Kasper Dolberg (combo 2 tablas)",
                    "Kasper Dolberg resuelve en un turno tanto danés en Ajax como danés con 75+ goles.",
                ),
                (
                    "Zlatan Ibrahimović",
                    "Sueco en Juventus (6) · Barça y Juventus (13) · Sueco 50+ goles (13)",
                    "Sin cruce triple",
                    "Cuando no hay combo, ataca primero la tabla más estrecha de 6 nombres (suecos en la Juventus: Kulusevski, Ekdal).",
                ),
            ],
            "sections": [
                {
                    "num": "01",
                    "badge": "CAZA DE COMBOS MÚLTIPLES",
                    "title": "Busca Jugadores Combo de 2 o 3 Tablas Antes de Rellenar Casillas Sueltas",
                    "paragraphs": [
                        "Cada tablero de Cualquiera Menos gira en torno a tres rasgos de la estrella excluida —por ejemplo, nacionalidad en un club, doble paso por clubes y un hito de goles o valor de mercado. Como las tres tablas comparten la órbita del jugador excluido, otros futbolistas con recorridos afines suelen encajar en dos o incluso las tres tablas a la vez.",
                        "En el tablero de Thiago Alcántara (español en el Bayern, Barcelona y Bayern, Bayern y Liverpool), Pepe Reina acierta las tres tablas en un único turno, mientras que Xabi Alonso y Philippe Coutinho desbloquean dos tablas cada uno. Detectar esos cruces al principio te da una ventaja enorme sin arriesgar vidas.",
                        "Si el tablero no ofrece cruces combo —como el de Zlatan Ibrahimović entre suecos en la Juventus (6), Barcelona y Juventus (13) y suecos con 50+ goles (13)— empieza por la tabla más pequeña mientras conservas tus 5 vidas intactas.",
                    ],
                    "tip": "Lee siempre los tres encabezados juntos antes del primer intento: un jugador que encaje en dos tablas duplica tu avance sin riesgo adicional.",
                },
                {
                    "num": "02",
                    "badge": "ESTRELLA EXCLUIDA Y UMBRALES",
                    "title": "Regla de la Estrella Excluida y Cómo Funcionan los Valores Pico",
                    "paragraphs": [
                        "Una regla clave integrada en el motor de Cualquiera Menos: si envías por error a la estrella excluida del día, el tablero muestra un aviso sin restarte ninguna vida. Solo los jugadores que no cumplen ninguna de las tres tablas cuestan 1 de tus 5 vidas.",
                        "Fíjate bien en los umbrales de valor de mercado. Una tabla como 'Jugó en el Benfica (valor pico ≥ €80M)' utiliza el valor máximo histórico de Transfermarkt —no el valor actual ni el importe de traspaso—. Por eso Jan Oblak, Enzo Fernández, João Félix, João Neves y Rúben Dias son todos válidos en el tablero de Bernardo Silva.",
                        "Del mismo modo, las tablas de goles ('Portugués con 100+ goles' o 'Danés con 75+ goles') suman goles sénior verificados en Transfermarkt desde 1990 hasta junio de 2026, incluyendo goleadores prolíficos de ligas nacionales como Paulinho o Pizzi.",
                    ],
                    "tip": "En tablas de valor pico (≥ €50M o ≥ €80M), recuerda que porteros y centrales que alcanzaron su pico hace años (como Jan Oblak o Rúben Dias) siguen siendo válidos aunque hoy valgan menos.",
                },
                {
                    "num": "03",
                    "badge": "CIERRE DE TABLAS Y REVISAR VAR",
                    "title": "Cierra las Últimas Casillas por Épocas y Usa Revisar VAR Ante Dudas",
                    "paragraphs": [
                        "Cuando falten pocos huecos en una tabla amplia, pasa de recordar estrellas sueltas a barrer etapas concretas de entrenadores. En 'Jugó en Ajax y Manchester United', repasar los fichajes de Erik ten Hag (Antony, André Onana) y los puentes de los 2010 (Daley Blind) despeja rápidamente la mayor parte del panel.",
                        "Por último, Cualquiera Menos incluye apelaciones automáticas con el botón Revisar VAR en vivo.",
                    ],
                    "tip": "Usa las pistas integradas en los últimos 1 o 2 huecos de una tabla de más de 10 jugadores antes de arriesgar tu última vida con un valor pico dudoso.",
                },
            ],
            "faqs": [
                (
                    "¿Qué pasa si nombro por error a la estrella excluida en Cualquiera Menos?",
                    "Elegir a la estrella excluida del día muestra un recordatorio sin restar vidas. Solo los jugadores no válidos que fallan las tres tablas cuestan 1 de tus 5 vidas.",
                ),
                (
                    "¿Cómo funcionan los combos múltiples en Cualquiera Menos?",
                    "Si el futbolista enviado cumple dos o las tres tablas de criterios a la vez —como Pepe Reina en el tablero de Thiago Alcántara—, rellena automáticamente una casilla en cada tabla correspondiente.",
                ),
                (
                    "¿Cómo se calculan las tablas de valor de mercado pico en Cualquiera Menos?",
                    "Las tablas de valor pico (≥ €50M o ≥ €80M) usan la valoración máxima histórica de Transfermarkt de cada jugador actualizada a junio de 2026, sin importar su valor actual.",
                ),
                (
                    "¿Cualquiera Menos tiene apelación Revisar VAR en vivo?",
                    "Sí. Cualquiera Menos integra el botón Revisar VAR para auditar en tiempo real cualquier fallo discutido o alias frente a los registros verificados de Transfermarkt.",
                ),
                (
                    "¿Cuántas tablas y vidas tiene cada tablero de Cualquiera Menos?",
                    "Cada reto diario presenta 3 tablas simultáneas y 5 vidas, respaldados por 360 tableros verificados de Transfermarkt (1,080 tablas en total).",
                ),
                (
                    "¿Cuándo se actualiza Cualquiera Menos cada día?",
                    "Cada día a las 00:00 UTC se publica una nueva estrella excluida junto con el archivo jugable de los últimos 7 días.",
                ),
            ],
        },
    },
}


ALTERNATIVES_GUIDE_SPEC: dict[str, dict] = {
    "en": {
        "route_key": "daily_alternatives",
        "accent": "#00f0ff",
        "icon": "emoji_events",
        "title": "Daily Football Trivia Alternatives: 12 Modes | Playmaker",
        "description": (
            "Looking for a free daily football trivia alternative? Compare Playmaker's 12 "
            "instant-play modes, zero-sign-up browser play, 7-day archive, and VAR."
        ),
        "h1_prefix": "DAILY FOOTBALL TRIVIA",
        "h1_accent": "ALTERNATIVES",
        "subtitle": (
            "An honest guide to choosing a daily football and soccer trivia arcade—and where "
            "Playmaker's 14 free bilingual modes, 7-day archive, and Transfermarkt VAR stand out."
        ),
        "crumb_label": "Football Trivia Alternatives",
        "cta_label": "Explore All 14 Free Modes",
        "cta_href": "/",
        "summary_label": "WHAT PLAYERS LOOK FOR IN A DAILY FOOTBALL TRIVIA ALTERNATIVE",
        "summary_body": (
            "Fans of daily football puzzles rarely stop at a single one-minute game. Whether "
            "you already enjoy classic career-path quizzes, missing-XI boards, transfer-fee "
            "challenges, or player-comparison streaks, most switchers look for four practical "
            "things: zero sign-up friction, multiple distinct formats under one roof, transparent "
            "data rules when a tricky transfer or appearance comes up, and full English/Spanish "
            "support. Playmaker was built as an independent, 100% free browser arcade that puts "
            "12 daily football trivia modes—plus a 7-day archive and live Check VAR—one click "
            "away with no account wall."
        ),
        "table_id": "alternatives-comparison-table-heading",
        "table_h2": "HOW PLAYMAKER'S 12 MODES MAP TO POPULAR DAILY TRIVIA FORMATS",
        "table_pill": "12 FREE MODES · EN & ES · ZERO SIGN-UP",
        "competitor_table": {
            "id": "competitor-comparison-matrix-heading",
            "h2": "FACTUAL COMPARISON: PLAYMAKER VS. 5 DAILY FOOTBALL TRIVIA SITES",
            "pill": "6 PLATFORMS · VERIFIED PRODUCT DIMENSIONS",
            "headers": [
                "Platform",
                "Active Daily Modes & Formats",
                "EN/ES Parity & Sign-Up",
                "Data Provenance & Verification",
            ],
            "rows": [
                (
                    "Playmaker (playmaker.best)",
                    "14 daily modes + 2-Player Pass & Play (13 modes), Open Challenge live leaderboards (up to 200 entries), 7-day archive, .ics reminders & PNG scorecards",
                    "Full native EN & ES parity · 100% free, zero sign-up",
                    "Transfermarkt (through June 2026), UEFA/FIFA match sheets, Wikidata honours, live Check VAR on 8 open modes",
                ),
                (
                    "playfootball.games",
                    "Multi-mode football quizzes including Football Grid, Career Path, and 168 club/nation/stadium quiz hubs",
                    "English-focused · Free browser play, no sign-up required",
                    "Curated football quiz database covering clubs, national teams, and stadiums",
                ),
                (
                    "futbol-11.com",
                    "Daily football Wordle suite (classic player guessing, lineup, and career challenges)",
                    "Spanish & English interfaces · Free browser play, no sign-up required",
                    "Curated football player and club career records",
                ),
                (
                    "unicornergame.lol",
                    "Daily football Wordle / player deduction game plus editorial alternatives guides",
                    "English-focused · Free browser play, no sign-up required",
                    "Curated player attribute and career dataset",
                ),
                (
                    "dailyfootballgames.com",
                    "Multi-mode daily hub (Football Grid, Guess the Football Player, Missing XI, league-filtered modes)",
                    "English-focused · Free browser play, no sign-up required",
                    "Curated football league and player trivia datasets",
                ),
                (
                    "topbins.games",
                    "Daily football trivia arcade with dedicated how-to-play guides for every active mode",
                    "English-focused · Free browser play, no sign-up required",
                    "Curated football club, player, and match trivia datasets",
                ),
            ],
        },
        "table_headers": [
            "If You Enjoy...",
            "Playmaker Mode to Try First",
            "Lives & Format",
            "Verified Data Scope (June 2026)",
        ],
        "table_rows": [
            (
                "Higher-or-lower stat streaks",
                "More or Less (/games/more_or_less.html)",
                "5 lives · 10-round sliding chain",
                "8 verified Transfermarkt integer count metrics with zero ties.",
            ),
            (
                "Career-path & club-chain puzzles",
                "Transfer Destination & Player Chain",
                "5 lives · Reverse career / Mystery bridge",
                "{TD_ROW_COUNT} verified reverse moves + senior club chains since 1990.",
            ),
            (
                "Missing XI historic lineups",
                "Lin'em Up (/games/linem_up.html)",
                "5 lives · 6 missing starters (3 per side)",
                "360 matches verified via Transfermarkt + UEFA, FIFA & domestic records.",
            ),
            (
                "Transfer fee & market quizzes",
                "Top Transfers & Club Connect",
                "5 lives (Top 10) · 3 lives (5-card club)",
                "Permanent Euro (€) Transfermarkt fees across top clubs & 50 FIFA nations.",
            ),
            (
                "Teammate & photo recognition",
                "Teammates & Played With",
                "Unlimited (10 rounds) · 5 lives",
                "Transfermarkt portraits, peak values & competitive co-appearances.",
            ),
            (
                "Grid, nationality & inverse trivia",
                "Passport FC, This & That, Anyone But, Top Scorers",
                "5–6 lives · Multi-criteria & Golden Boots",
                "1,440 Passport FC rows, 2012/13–2025/26 scoring charts & combo matrices.",
            ),
        ],
        "sections": [
            {
                "num": "01",
                "badge": "INSTANT BROWSER PLAY",
                "title": "12 Distinct Daily Modes With Zero Sign-Up, Downloads, or Paywalls",
                "paragraphs": [
                    "Many daily football trivia fans bounce between three or four separate websites every morning just to play one transfer quiz, one missing-XI board, one teammate game, and one higher-or-lower stat challenge. Playmaker brings all 14 daily formats into a single fast static web app that loads instantly on desktop and mobile with zero account creation.",
                    "Every streak, win rate, and emoji share grid is stored locally in your browser via localStorage, so you never lose time to login pop-ups or email verification walls. All 14 daily boards reset simultaneously at 00:00 UTC, and every single mode ships with a built-in 7-day back-in-time archive—meaning if you miss a weekend of puzzles, you can still play the last week's boards cleanly without affecting your active daily streak.",
                    "On top of daily boards, Playmaker's 7 bilingual League Hubs (Premier League, La Liga, Champions League, Serie A, Bundesliga, Ligue 1, and World Cup) let fans filter play toward their favorite competitions while keeping the core daily boards uncluttered.",
                    "For head-to-head and group play, Playmaker ships zero-sign-up 2-Player Pass & Play on one device across 10 modes (Top Transfers, Transfer Destination, Top Scorers, Player Chain, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less) and shareable Open Challenge live leaderboards supporting up to 200 entries per challenge. Players can also export recurring RFC 5545 .ics and Google Calendar daily reminders and share Canvas 2D PNG scorecards alongside emoji grids.",
                ],
                "tip": "New to Playmaker? Start with a 3-mode daily rotation—More or Less, Transfer Destination, and Lin'em Up—then branch into Top Transfers and Passport FC.",
            },
            {
                "num": "02",
                "badge": "TRANSFERMARKT GROUNDING & CHECK VAR",
                "title": "Transparent Rules When Football Trivia Gets Controversial",
                "paragraphs": [
                    "Every football trivia player has experienced the frustration of typing a valid answer only to have a quiz reject it because of a loan technicality, a currency difference between British pounds (£) and Euros (€), or a missing accent mark. Playmaker addresses that head-on with unified, documented data rules updated to June 2026 across all 14 modes.",
                    "Permanent-fee modes like Top Transfers and Club Connect standardize every fee in Transfermarkt Euros (€) and exclude pure loans (so Kylian Mbappé's €180.0M PSG move counts in 2018 rather than his 2017 loan). Transfer Destination explicitly states that it runs strictly in reverse chronological order. Lin'em Up cross-checks Transfermarkt with official UEFA, FIFA, and domestic league match sheets.",
                    "Even better, VAR-enabled modes—including Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Passport FC, This & That, and Anyone But—include a live Check VAR appeal button right inside the game board so you can contest disputed transfers, appearances, or diacritic aliases on the spot. Fixed-answer modes (Played With, Lin'em Up, Teammates, and More or Less) include an in-game Report Issue workflow linked to /report-bug.html.",
                ],
                "tip": "Bookmark our Transfer Trivia Fact-Check guide whenever a group chat debates Euro vs. pound fees, loan exclusions, or FIFA nationality rules.",
            },
            {
                "num": "03",
                "badge": "FULL ENGLISH & SPANISH PARITY",
                "title": "Built for Both English and Spanish Football Fans Worldwide",
                "paragraphs": [
                    "A large share of daily football trivia sites exist only in English or rely on rough machine translation for Spanish players. Playmaker maintains full native English (/) and Spanish (/es/) parity across all 12 game boards, all 7 competition hubs, all 16 editorial and per-mode strategy guides, the Football Trivia Bank, and Yesterday's Answers.",
                    "Every Spanish mode uses natural localized naming—Once Inicial for Lin'em Up, Más o Menos for More or Less, Destino de Fichaje for Transfer Destination, Top Fichajes for Top Transfers, and Compañeros for Teammates—with a single-click header switcher that maps directly between matching EN and ES URLs.",
                    "Our transfer and nationality datasets also cover 50 FIFA nations—including CONMEBOL, Copa América, and CONCACAF benchmarks for Argentina, Brazil, Colombia, Mexico, Uruguay, Ecuador, Chile, and Paraguay—making Playmaker equally rewarding for fans following European football, Copa Libertadores exports, or Liga MX stars abroad.",
                ],
                "tip": "Use the header language toggle on any game, league hub, or guide to switch seamlessly between English and Spanish at any time.",
            },
        ],
        "faqs": [
            (
                "Is Playmaker completely free to play without an account?",
                "Yes. All 14 daily modes, the 7-day back-in-time archive, and all strategy guides are 100% free with no sign-up, download, or paywall. Your streaks and scores save locally in your browser.",
            ),
            (
                "How many daily football trivia modes does Playmaker offer?",
                "Playmaker offers 12 active daily modes: Top Transfers, Transfer Destination, Top Scorers, Club Connect, Player Chain, Played With, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less.",
            ),
            (
                "What makes Playmaker different from single-mode football Wordle sites?",
                "Playmaker combines 12 distinct football trivia formats in one instant-play browser arcade, adds full English and Spanish localization, includes a 7-day playable archive, and grounds every board in Transfermarkt records updated to June 2026 with live Check VAR appeals on open-ended modes.",
            ),
            (
                "Where does Playmaker source its player, transfer, and lineup data?",
                "All 14 modes use verified Transfermarkt senior records updated to June 2026, with Lin'em Up also cross-checked against official UEFA, FIFA, and domestic league match sheets.",
            ),
            (
                "Can I replay yesterday's puzzles if I miss a day?",
                "Yes. Every mode includes a 7-day back-in-time archive accessible from the game board and our Yesterday's Answers hub (/answers/), without resetting your active daily streak.",
            ),
            (
                "Does Playmaker work on mobile browsers without installing an app?",
                "Yes. Playmaker is a responsive web app designed for instant mobile and desktop browser play with touch-friendly autocomplete, Canvas 2D PNG scorecards, recurring .ics and Google Calendar daily reminders, and shareable Wordle-style emoji grids.",
            ),
            (
                "Does Playmaker support 2-player multiplayer or group leaderboards?",
                "Yes. Ten modes (Top Transfers, Transfer Destination, Top Scorers, Player Chain, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less) support local 2-Player Pass & Play on one device with no sign-up, and Open Challenge links create live leaderboards for up to 200 entries.",
            ),
        ],
    },
    "es": {
        "route_key": "daily_alternatives",
        "accent": "#00f0ff",
        "icon": "emoji_events",
        "title": "Alternativas de Trivia de Fútbol: 12 Modos | Playmaker",
        "description": (
            "¿Buscas una alternativa gratis de trivia de fútbol diaria? Conoce los 14 modos "
            "de Playmaker sin registro, archivo de 7 días y datos de Transfermarkt."
        ),
        "h1_prefix": "ALTERNATIVAS DE",
        "h1_accent": "TRIVIA DE FÚTBOL",
        "subtitle": (
            "Guía honesta para elegir un arcade diario de trivia futbolística y descubrir qué "
            "aportan los 14 modos gratuitos en español e inglés, el archivo de 7 días y el VAR."
        ),
        "crumb_label": "Alternativas de Trivia de Fútbol",
        "cta_label": "Explorar los 14 Modos Gratis",
        "cta_href": "/es/",
        "summary_label": "QUÉ BUSCAN LOS JUGADORES EN UNA ALTERNATIVA DIARIA DE TRIVIA",
        "summary_body": (
            "Quienes disfrutan los juegos diarios de fútbol rara vez se conforman con un solo "
            "reto de un minuto. Tanto si te gustan los puzzles de trayectorias, las alineaciones "
            "históricas (Missing XI), los rankings de traspasos o las cadenas de estadísticas, "
            "casi todos los jugadores buscan cuatro cosas concretas: jugar al instante sin "
            "registro, variedad real de formatos en un mismo sitio, reglas transparentes ante "
            "casos polémicos y una versión cuidada en español. Playmaker nace como un arcade "
            "independiente y 100% gratuito con 14 modos diarios, archivo de 7 días y Revisar VAR."
        ),
        "table_id": "alternatives-comparison-table-heading",
        "table_h2": "QUÉ MODO DE PLAYMAKER ELEGIR SEGÚN TU FORMATO FAVORITO",
        "table_pill": "12 MODOS GRATIS · ES Y EN · SIN REGISTRO",
        "competitor_table": {
            "id": "competitor-comparison-matrix-heading",
            "h2": "COMPARATIVA FACTUAL: PLAYMAKER VS. 5 SITIOS DE TRIVIA DE FÚTBOL",
            "pill": "6 PLATAFORMAS · DIMENSIONES VERIFICADAS",
            "headers": [
                "Plataforma",
                "Modos Diarios y Formatos Activos",
                "Idiomas (ES/EN) y Registro",
                "Origen de Datos y Verificación",
            ],
            "rows": [
                (
                    "Playmaker (playmaker.best)",
                    "14 modos diarios + Pasar y Jugar 2 jugadores (13 modos), Desafío Abierto en vivo (hasta 200 entradas), archivo 7 días, recordatorios .ics y tarjetas PNG",
                    "Paridad nativa ES y EN · 100% gratis, sin registro",
                    "Transfermarkt (hasta junio de 2026), actas UEFA/FIFA, Wikidata y Revisar VAR en vivo en 8 modos abiertos",
                ),
                (
                    "playfootball.games",
                    "Quizzes multimodo de fútbol incluyendo Football Grid, trayectorias y 168 hubs de clubes, selecciones y estadios",
                    "Enfoque en inglés · Juego gratis en navegador sin registro",
                    "Base curada de quizzes de clubes, selecciones y estadios",
                ),
                (
                    "futbol-11.com",
                    "Suite diaria de Wordle de fútbol (adivina el jugador, alineaciones y retos de carrera)",
                    "Interfaz en español e inglés · Juego gratis en navegador sin registro",
                    "Registros curados de futbolistas y trayectorias de clubes",
                ),
                (
                    "unicornergame.lol",
                    "Juego diario de deducción estilo Wordle de fútbol más guías editoriales de alternativas",
                    "Enfoque en inglés · Juego gratis en navegador sin registro",
                    "Base curada de atributos y trayectorias de jugadores",
                ),
                (
                    "dailyfootballgames.com",
                    "Hub diario multimodo (Football Grid, Guess the Football Player, Missing XI y modos por liga)",
                    "Enfoque en inglés · Juego gratis en navegador sin registro",
                    "Bases curadas de ligas y trivia diaria de futbolistas",
                ),
                (
                    "topbins.games",
                    "Arcade diario de trivia futbolística con guías paso a paso para cada modo activo",
                    "Enfoque en inglés · Juego gratis en navegador sin registro",
                    "Bases curadas de clubes, futbolistas y partidos",
                ),
            ],
        },
        "table_headers": [
            "Si Te Gustan...",
            "Modo Recomendado en Playmaker",
            "Vidas y Formato",
            "Base de Datos Verificada (Junio 2026)",
        ],
        "table_rows": [
            (
                "Rachas de mayor o menor estadística",
                "Más o Menos (/es/games/more_or_less.html)",
                "5 vidas · Cadena deslizante de 10 rondas",
                "8 métricas enteras de Transfermarkt verificadas y sin empates.",
            ),
            (
                "Trayectorias y cadenas de clubes",
                "Destino de Fichaje y Cadena de Jugadores",
                "5 vidas · Orden inverso / Puentes",
                "{TD_ROW_COUNT} traspasos inversos verificados y cadenas sénior desde 1990.",
            ),
            (
                "Alineaciones históricas (Missing XI)",
                "Once Inicial (/es/games/linem_up.html)",
                "5 vidas · 6 titulares faltantes (3 por equipo)",
                "360 partidos verificados con Transfermarkt + actas UEFA, FIFA y ligas.",
            ),
            (
                "Quizzes de traspasos y mercado",
                "Top Fichajes y Conexión de Clubes",
                "5 vidas (Top 10) · 3 vidas (5 cartas)",
                "Traspasos permanentes en euros (€) de grandes clubes y 50 selecciones.",
            ),
            (
                "Retratos y compañeros de equipo",
                "Compañeros y Jugó Con",
                "Sin límite (10 rondas) · 5 vidas",
                "Retratos de Transfermarkt, valores máximos y partidos juntos.",
            ),
            (
                "Cuadrículas, selecciones y trivia inversa",
                "Pasaporte FC, Esto y Aquello, Cualquiera Menos, Máximos Goleadores",
                "5–6 vidas · Doble criterio y goleadores",
                "1,440 filas de Pasaporte FC, tablas 2012/13–2025/26 y matrices combo.",
            ),
        ],
        "sections": [
            {
                "num": "01",
                "badge": "JUEGO INSTANTÁNEO EN NAVEGADOR",
                "title": "14 Modos Diarios Distintos Sin Registro, Descargas ni Muros de Pago",
                "paragraphs": [
                    "Muchos aficionados abren tres o cuatro sitios diferentes cada mañana para combinar un quiz de fichajes, una alineación histórica, un reto de compañeros y una cadena de estadísticas. Playmaker reúne los 12 formatos diarios en una sola web rápida que funciona al instante en móvil y escritorio sin pedir cuenta ni correo.",
                    "Tus rachas, puntuaciones y cuadrículas de emojis compartibles se guardan localmente en tu navegador (localStorage). Los 12 tableros se renuevan a la vez cada día a las 00:00 UTC y todos incluyen un archivo jugable de los últimos 7 días, para que puedas recuperar retos pasados sin alterar tu racha diaria activa.",
                    "Además, nuestros 7 hubs bilingües de competiciones (Premier League, LaLiga, Champions League, Serie A, Bundesliga, Ligue 1 y Mundial) permiten filtrar tu experiencia hacia tus ligas favoritas manteniendo despejado el tablero principal.",
                    "Para competir con amigos, Playmaker incluye Pasar y Jugar para 2 jugadores sin registro en un mismo dispositivo en 10 modos (Top Fichajes, Destino de Fichaje, Máximos Goleadores, Cadena de Jugadores, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos) y enlaces de Desafío Abierto con clasificaciones en vivo de hasta 200 participantes. También ofrece recordatorios diarios recurrentes en formato .ics y Google Calendar, además de tarjetas de puntuación PNG en Canvas 2D.",
                ],
                "tip": "¿Primera vez en Playmaker? Empieza con una rotación de 3 modos —Más o Menos, Destino de Fichaje y Once Inicial— y luego suma Top Fichajes y Pasaporte FC.",
            },
            {
                "num": "02",
                "badge": "TRANSFERMARKT Y REVISAR VAR",
                "title": "Reglas Claras Cuando Surge un Debate Futbolístico",
                "paragraphs": [
                    "Cualquier fan de la trivia futbolera conoce la frustración de enviar una respuesta válida y verla rechazada por una cesión, una diferencia entre libras (£) y euros (€) o una tilde. Playmaker resuelve ese problema con reglas públicas y homogéneas basadas en Transfermarkt actualizadas a junio de 2026.",
                    "En modos de costes como Top Fichajes y Conexión de Clubes todos los importes se expresan en euros (€) y se excluyen cesiones puras (por ejemplo, Kylian Mbappé computa por €180.0M en 2018 y no por su préstamo de 2017). Destino de Fichaje aclara que avanza estrictamente en orden cronológico inverso, y Once Inicial cruza Transfermarkt con actas oficiales de la UEFA, la FIFA y ligas domésticas.",
                    "Además, los modos con VAR activo (Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Pasaporte FC, Esto y Aquello y Cualquiera Menos) integran el botón Revisar VAR en vivo para apelar respuestas disputadas al momento. Los modos de respuesta fija (Jugó Con, Once Inicial, Compañeros y Más o Menos) disponen de Reportar Problema y /es/report-bug.html.",
                ],
                "tip": "Consulta nuestra guía de Verificación de Datos de Fichajes cada vez que surja un debate sobre euros vs. libras, cesiones o doble nacionalidad FIFA.",
            },
            {
                "num": "03",
                "badge": "PARIDAD REAL EN ESPAÑOL E INGLÉS",
                "title": "Pensado Tanto para Europa Como para América Latina",
                "paragraphs": [
                    "Gran parte de las plataformas de trivia de fútbol solo existen en inglés o dependen de traducciones automáticas rígidas. Playmaker mantiene paridad nativa en español (/es/) e inglés (/) en los 14 modos diarios, los 7 hubs de ligas, las 16 guías editoriales y de estrategia, el Banco de Trivia y las Respuestas de Ayer.",
                    "Cada modo usa su nombre localizado en español —Once Inicial, Más o Menos, Destino de Fichaje, Top Fichajes y Compañeros— con un selector en la cabecera que cambia limpiamente entre cada página y su equivalente en inglés.",
                    "Nuestros archivos de 50 nacionalidades FIFA integran además referentes verificados de CONMEBOL, Copa América, Copa Libertadores, CONCACAF y Liga MX (Argentina, Brasil, Colombia, México, Uruguay, Ecuador, Chile y Paraguay), combinando con naturalidad términos como fichajes, traspasos y arquero para audiencias de todo el mundo hispanohablante.",
                ],
                "tip": "Usa el selector de idioma en la barra superior de cualquier modo o guía para alternar entre español e inglés sin perder tu ruta.",
            },
        ],
        "faqs": [
            (
                "¿Playmaker es realmente gratis y sin registro?",
                "Sí. Los 14 modos diarios, el archivo de 7 días y todas las guías son 100% gratuitos sin cuenta ni descargas. Tu progreso y rachas se guardan localmente en el navegador.",
            ),
            (
                "¿Cuántos modos diarios ofrece Playmaker?",
                "Ofrece 14 modos diarios activos: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros, Más o Menos, Cuadrícula Fútbol y Vuelo de Carrera.",
            ),
            (
                "¿Qué diferencia a Playmaker de otros sitios de Wordle de fútbol de un solo modo?",
                "Reúne 12 formatos distintos en un mismo arcade gratuito, ofrece paridad completa en español e inglés, archivo jugable de 7 días, datos verificados de Transfermarkt hasta junio de 2026 y botón Revisar VAR en modos abiertos.",
            ),
            (
                "¿De dónde provienen los datos de jugadores, traspasos y alineaciones?",
                "Todos los modos se apoyan en registros sénior verificados de Transfermarkt actualizados a junio de 2026, y Once Inicial añade verificación con actas oficiales de la UEFA, la FIFA y ligas domésticas.",
            ),
            (
                "¿Puedo jugar los retos de ayer si me perdí un día?",
                "Sí. Cada modo incluye un archivo jugable de los últimos 7 días accesible desde el tablero y desde Respuestas de Ayer (/es/respuestas/), sin afectar tu racha diaria.",
            ),
            (
                "¿Funciona bien en el celular sin instalar ninguna app?",
                "Sí. Playmaker es una web responsiva optimizada para navegador móvil y escritorio, con autocompletado rápido, tarjetas PNG en Canvas 2D, recordatorios diarios en .ics y Google Calendar, y cuadrículas de emojis listas para compartir.",
            ),
            (
                "¿Playmaker tiene modo para 2 jugadores o clasificaciones grupales?",
                "Sí. Diez modos (Top Fichajes, Destino de Fichaje, Máximos Goleadores, Cadena de Jugadores, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos) incluyen Pasar y Jugar local para 2 jugadores sin registro, y los enlaces de Desafío Abierto generan tablas en vivo de hasta 200 participantes.",
            ),
        ],
    },
}


def _build_mode_var_paragraph(mode_name: str, supports_var: bool, lang: str) -> str:
    if lang == "es":
        if supports_var:
            return (
                f"Por último, {mode_name} incluye apelaciones automáticas con el botón Revisar VAR en vivo. "
                "Dispones de 5 vidas por tablero y de un archivo jugable de 7 días; si crees que una respuesta "
                "rechazada o un alias sí corresponde a los registros oficiales de Transfermarkt, pulsa Revisar VAR "
                "para auditarla al instante sin perder tu racha."
            )
        return (
            f"{mode_name} es un modo de respuesta fija sin botón de Revisar VAR automático, con 5 vidas por "
            "reto diario y 7 días de archivo jugable. Si alguna vez detectas una discrepancia en los datos, "
            "puedes avisarnos desde el botón Reportar Problema o en /es/report-bug.html."
        )
    if supports_var:
        return (
            f"Finally, {mode_name} supports live automated Check VAR appeals right inside the board. "
            "You start with 5 lives and can play the last 7 days via the back-in-time archive; if a disputed "
            "guess or name alias is rejected, tap Check VAR to audit it against verified Transfermarkt records "
            "without breaking your streak."
        )
    return (
        f"{mode_name} is a fixed-answer puzzle without automated Check VAR appeals, with 5 lives per daily "
        "board and a 7-day playable archive. If you ever notice a data discrepancy, flag it via the in-game "
        "Report Issue button or /report-bug.html so it can be audited against official records."
    )


def _build_mode_var_faq(mode_name: str, supports_var: bool, lang: str) -> tuple[str, str]:
    if lang == "es":
        if supports_var:
            return (
                f"¿{mode_name} tiene apelación Revisar VAR en vivo?",
                f"Sí. {mode_name} integra el botón Revisar VAR para auditar en tiempo real cualquier fallo discutido o alias frente a los registros verificados de Transfermarkt.",
            )
        return (
            f"¿Por qué {mode_name} no utiliza apelación VAR automática?",
            f"{mode_name} es un modo de respuesta fija; si detectas un posible error de datos, puedes reportarlo desde Reportar Problema o en /es/report-bug.html.",
        )
    if supports_var:
        return (
            f"Does {mode_name} support Check VAR appeals?",
            f"Yes. {mode_name} includes Playmaker's live Check VAR appeal button to audit contested answers and spelling aliases against verified Transfermarkt records.",
        )
    return (
        f"Why doesn't {mode_name} have a Check VAR button?",
        f"{mode_name} is a fixed-answer mode without automated Check VAR appeals. If you spot a data issue, use the in-game Report Issue button or /report-bug.html.",
    )


def get_mode_strategy_spec(
    route_key: str, games: list[dict], lang: str, root_dir: str | None = None
) -> dict:
    """Returns a mode strategy guide spec with VAR guidance and CSV counts derived dynamically."""
    spec = copy.deepcopy(MODE_STRATEGY_SPECS[route_key][lang])
    if route_key == "transfer_destination_strategy":
        td_count_str = f"{get_transfer_destination_row_count(root_dir=root_dir):,}"
        spec = _replace_td_row_count(spec, td_count_str)
    game_id = spec.get("game_id")
    if not game_id:
        return spec

    supports_var = is_mode_var_enabled(games, game_id)
    game_cfg = next((g for g in games if g.get("id") == game_id), {})
    mode_name = game_cfg.get("name_es", game_id) if lang == "es" else game_cfg.get("name", game_id)

    # Dynamically sync VAR paragraph and FAQ for modes whose section 03 covers verification
    if route_key in (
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
        sections = spec.get("sections", [])
        if len(sections) >= 3 and sections[2].get("paragraphs"):
            if route_key == "top_transfers_strategy":
                # Paragraph index 1 is the VAR paragraph in Top Transfers
                sections[2]["paragraphs"][1] = _build_mode_var_paragraph(
                    mode_name, supports_var, lang
                )
            else:
                sections[2]["paragraphs"][-1] = _build_mode_var_paragraph(
                    mode_name, supports_var, lang
                )
        faqs = list(spec.get("faqs", []))
        for idx, (q, _a) in enumerate(faqs):
            if "VAR" in q:
                faqs[idx] = _build_mode_var_faq(mode_name, supports_var, lang)
                break
        spec["faqs"] = faqs

    return spec


def get_alternatives_guide_spec(games: list[dict], lang: str, root_dir: str | None = None) -> dict:
    """Returns the daily alternatives guide spec with VAR-enabled, Pass & Play, and CSV counts derived dynamically."""
    spec = copy.deepcopy(ALTERNATIVES_GUIDE_SPEC[lang])
    td_count_str = f"{get_transfer_destination_row_count(root_dir=root_dir):,}"
    spec = _replace_td_row_count(spec, td_count_str)
    var_modes, fixed_modes = get_var_mode_lists(games, lang=lang)
    var_list_str = format_localized_list(var_modes, lang=lang)
    fixed_list_str = format_localized_list(fixed_modes, lang=lang)
    pnp_modes, _ = get_pass_and_play_mode_lists(games, lang=lang)
    pnp_count = len(pnp_modes)
    pnp_list_str = format_localized_list(pnp_modes, lang=lang)
    live_count = len([g for g in games if g.get("status") != "coming_soon"])

    comp_rows = spec.get("competitor_table", {}).get("rows", [])
    if comp_rows:
        row0 = list(comp_rows[0])
        if lang == "es":
            row0[1] = (
                f"{live_count} modos diarios + Pasar y Jugar 2 jugadores ({pnp_count} modos), "
                "Desafío Abierto en vivo (hasta 200 entradas), archivo 7 días, recordatorios .ics y tarjetas PNG"
            )
        else:
            row0[1] = (
                f"{live_count} daily modes + 2-Player Pass & Play ({pnp_count} modes), "
                "Open Challenge live leaderboards (up to 200 entries), 7-day archive, .ics reminders & PNG scorecards"
            )
        comp_rows[0] = tuple(row0)

    sections = spec.get("sections", [])
    if len(sections) >= 1 and len(sections[0].get("paragraphs", [])) >= 4:
        if lang == "es":
            sections[0]["paragraphs"][3] = (
                "Para competir con amigos, Playmaker incluye Pasar y Jugar para 2 jugadores sin registro en un mismo "
                f"dispositivo en {pnp_count} modos ({pnp_list_str}) y enlaces de Desafío Abierto con clasificaciones "
                "en vivo de hasta 200 participantes. También ofrece recordatorios diarios recurrentes en formato .ics "
                "y Google Calendar, además de tarjetas de puntuación PNG en Canvas 2D."
            )
        else:
            sections[0]["paragraphs"][3] = (
                "For head-to-head and group play, Playmaker ships zero-sign-up 2-Player Pass & Play on one device "
                f"across {pnp_count} modes ({pnp_list_str}) and shareable Open Challenge live leaderboards supporting "
                "up to 200 entries per challenge. Players can also export recurring RFC 5545 .ics and Google Calendar "
                "daily reminders and share Canvas 2D PNG scorecards alongside emoji grids."
            )
    if len(sections) >= 2 and len(sections[1].get("paragraphs", [])) >= 3:
        if lang == "es":
            sections[1]["paragraphs"][2] = (
                f"Además, los {len(var_modes)} modos con VAR activo ({var_list_str}) integran el botón "
                f"Revisar VAR en vivo para apelar respuestas disputadas al momento. Los {len(fixed_modes)} modos "
                f"de respuesta fija ({fixed_list_str}) disponen de Reportar Problema y /es/report-bug.html."
            )
        else:
            sections[1]["paragraphs"][2] = (
                f"Even better, all {len(var_modes)} VAR-enabled modes—{var_list_str}—include a live Check VAR "
                f"appeal button right inside the game board so you can contest disputed transfers, appearances, "
                f"or diacritic aliases on the spot. The {len(fixed_modes)} fixed-answer modes ({fixed_list_str}) "
                f"include an in-game Report Issue workflow linked to /report-bug.html."
            )

    faqs = spec.get("faqs", [])
    if faqs:
        if lang == "es":
            faqs[-1] = (
                "¿Playmaker tiene modo para 2 jugadores o clasificaciones grupales?",
                f"Sí. {pnp_count} modos ({pnp_list_str}) incluyen Pasar y Jugar local para 2 jugadores sin registro, "
                "y los enlaces de Desafío Abierto generan tablas en vivo de hasta 200 participantes.",
            )
        else:
            faqs[-1] = (
                "Does Playmaker support 2-player multiplayer or group leaderboards?",
                f"Yes. {pnp_count} modes ({pnp_list_str}) support local 2-Player Pass & Play on one device with no "
                "sign-up, and Open Challenge links create live leaderboards for up to 200 entries.",
            )
    return spec


TWO_PLAYER_GUIDE_SPEC: dict[str, dict] = {
    "en": {
        "route_key": "two_player_trivia",
        "accent": "#b76dff",
        "icon": "group",
        "title": "2-Player Football Trivia: Pass & Play Guide | Playmaker",
        "description": (
            "Play free 2-player football trivia on one device with no sign-up. "
            "Pass & Play on 10 modes, shot clock, Open Challenge leaderboards, .ics & PNG scorecards."
        ),
        "h1_prefix": "2-PLAYER FOOTBALL",
        "h1_accent": "TRIVIA GUIDE",
        "subtitle": (
            "Head-to-head local Pass & Play across 10 Transfermarkt-grounded modes on one device, "
            "plus shareable Open Challenge live leaderboards for up to 200 friends—100% free with zero sign-up."
        ),
        "crumb_label": "2-Player Football Trivia",
        "cta_label": "Launch 2-Player Top Transfers",
        "cta_href": "/games/top_transfers.html?mode=pass-and-play",
        "summary_label": "ZERO-SIGN-UP 2-PLAYER PASS & PLAY & GROUP CHALLENGES",
        "summary_body": (
            "Playmaker's 2-Player Pass & Play mode turns a single phone, tablet, or laptop into a head-to-head "
            "football trivia pitch across 10 turn-based modes: Top Transfers, Transfer Destination, Top Scorers, "
            "Player Chain, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less. Every match "
            "runs strictly in memory so your solo streaks and localStorage records stay untouched, with configurable "
            "lives (3, 5, or 7), an optional turn shot clock (Off, 15s, 30s, or 45s), deterministic tie-breakers "
            "(more lives left, then fewer hints used), a cumulative session series counter, a result-modal cross-game "
            "switcher, 1 hint per player per round, and optional league packs. Playing remotely with a group chat? "
            "Share an Open Challenge link for a live leaderboard supporting up to 200 entries, set recurring .ics or "
            "Google Calendar daily reminders, and post Canvas 2D PNG scorecards right after full-time."
        ),
        "table_id": "pass-and-play-modes-table-heading",
        "table_h2": "ALL 10 SUPPORTED 2-PLAYER PASS & PLAY MODES ON PLAYMAKER",
        "table_pill": "10 PASS & PLAY MODES · ZERO SIGN-UP · TRANSFERMARKT VERIFIED",
        "table_headers": [
            "Pass & Play Mode",
            "Head-to-Head Turn Mechanic",
            "Solo Lives & Cutoff",
            "Best 2-Player Strategy",
        ],
        "table_rows": [
            (
                "Top Transfers (/games/top_transfers.html)",
                "Alternate naming record permanent signings in Euros (€) to claim more of the 10 leaderboard slots.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Clear marquee €80M+ club records early, then save your 1 hint for tricky #8–#10 fees.",
            ),
            (
                "Transfer Destination (/games/transfer_destination.html)",
                "Take turns predicting each previous club in reverse chronological order along a star's paid permanent transfer path.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Use the fee and transfer year clues to lock in obvious big-league moves early and save your 1 hint for academy or early-career stops.",
            ),
            (
                "Top Scorers (/games/top_scorers.html)",
                "Take turns filling single-season top-10 scoring charts (2012/13–2025/26) across top leagues & UEFA.",
                "6 solo lives (3/5/7 in P&P) · June 2026",
                "Lock in Golden Boot winners first and track nationality clues to steal mid-table strikers.",
            ),
            (
                "Player Chain (/games/player_chain.html)",
                "Alternate naming qualifying footballers along an expanding career club chain—or call the Mystery Player for an instant win.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Bank safe multi-club veterans on early steps, then use nationality and position clues to snipe the Mystery Player before your rival.",
            ),
            (
                "Passport FC (/games/passport_fc.html)",
                "Race across 4 escalating FIFA nationality tiers for an anchor club, culminating in The Unicorn.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Remember Transfermarkt primary FIFA nationality rules—save your hint for the 1- or 2-player Unicorn tier.",
            ),
            (
                "This & That (/games/this_and_that.html)",
                "Duel on a dual-criteria Football Grid matching club pairs, nations, MLS/Saudi spells, and major trophies.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Target versatile journeymen and Champions League / World Cup winners (1990–2026) before high-risk picks.",
            ),
            (
                "Anyone But (/games/anyone_but.html)",
                "Claim slots across 3 concurrent criteria tables without naming the excluded superstar.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Hunt multi-hit combo players who qualify for two or three tables in a single turn to pull ahead fast.",
            ),
            (
                "Lin'em Up (/games/linem_up.html)",
                "Take turns identifying the 6 missing starters (3 per side) from an iconic historic match lineup.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Cross-check shirt numbers and tactical roles across both XIs—each guess checks both teams simultaneously.",
            ),
            (
                "Teammates (/games/teammates.html)",
                "Alternate identifying 10 portrait rounds of a featured star's career teammates from easiest to hardest.",
                "Unlimited solo (3/5/7 in P&P) · June 2026",
                "Bank early high-value portraits cleanly and save your 1 shared-club hint for lower-value Rounds 8–10.",
            ),
            (
                "More or Less (/games/more_or_less.html)",
                "Alternate higher-or-lower calls across a 10-round sliding chain of 8 verified Transfermarkt stats.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Compare stat ceilings carefully—career appearances and minutes scale differently from goals or trophies.",
            ),
            (
                "Club Connect (/games/club_connect.html)",
                "Alternate guessing the mystery buying club across 5 progressive footballer signing cards for remaining-clue bonus points.",
                "3 solo lives (3/5/7 in P&P) · June 2026",
                "Save your 1 transfer-fee hint for Clue 1 or 2 to snipe the mystery club early for maximum 5-point bonus.",
            ),
            (
                "Played With (/games/played_with.html)",
                "Alternate deducing the mystery star across 5 escalating teammates (20th to #1 most matches together) with optional clue skips.",
                "5 solo lives (3/5/7 in P&P) · June 2026",
                "Use your 1 nationality, position, or shared-matches hint wisely to solve before Clue 4 or 5 unlocks.",
            ),
            (
                "Footy Grid (/games/footy_grid.html)",
                "Alternate claiming cells on a 3×3 football trivia grid (X vs O) by naming a valid player for each row-and-column intersection.",
                "9 solo guesses (3/5/7 lives in P&P) · June 2026",
                "Lock in the center square early to open diagonal three-in-a-row threats while blocking your rival's lines.",
            ),
        ],
        "sections": [
            {
                "num": "01",
                "badge": "PASS & PLAY RULES · SAME DEVICE",
                "title": "How 2-Player Pass & Play Works on One Phone or Laptop",
                "paragraphs": [
                    "Starting a local 2-player match takes less than ten seconds and requires zero account creation or room codes. Open any of the 10 Pass & Play modes—Top Transfers, Transfer Destination, Top Scorers, Player Chain, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, or More or Less—and tap the Pass & Play button in the top header (or open the page with ?mode=pass-and-play).",
                    "In the setup modal, enter custom player names (up to 16 characters each), choose your starting lives budget (3, 5, or 7 lives per player), set an optional turn shot clock (Off, 15s, 30s, or 45s — timing out deducts 1 life and passes the turn), and pick either the Current Puzzle or one of 7 themed League Packs (Champions League, Premier League, La Liga, Serie A, Bundesliga, Ligue 1, or World Cup). Player 1 and Player 2 are color-coded on the board so every claimed slot clearly shows who scored it.",
                    "All Pass & Play match state lives strictly in browser memory and never overwrites your solo daily streak or localStorage history. Each player receives 1 hint per round; if scores finish level, deterministic tie-breakers award the win to the player with more lives left, then fewer hints used (otherwise it's a draw). A cumulative session series counter tracks your multi-round score (such as Series 2-1) across rematches, and the result modal includes a cross-game switcher ('Play Another 2P Game') so you can jump straight into another Pass & Play title without re-entering names or settings.",
                ],
                "tip": "Want an instant pub or half-time decider? Set Pass & Play to 3 lives with a 15s turn shot clock on Top Transfers, Lin'em Up, or Anyone But with the Champions League Pack.",
            },
            {
                "num": "02",
                "badge": "OPEN CHALLENGE · UP TO 200 ENTRIES",
                "title": "Remote Group Competition With Open Challenge Live Leaderboards",
                "paragraphs": [
                    "When your football group chat is spread across different cities, Playmaker's Open Challenge feature turns any daily board into a shared tournament without logins or apps. Finish a daily puzzle or open the challenge modal to generate a shareable Open Challenge link for that exact matchday.",
                    "Friends who tap your link play the identical deterministic puzzle and submit their score to a live leaderboard supporting up to 200 entries per challenge. Rankings update dynamically so everyone in a WhatsApp, Discord, or Telegram group can compare scores, remaining lives, and completion results throughout the 24-hour 00:00 UTC cycle.",
                    "Because Open Challenge links work across all 12 Playmaker modes—including solo-only favorites Club Connect and Played With—your group can run a full daily league combining solo leaderboards and in-person 2-Player Pass & Play duels.",
                ],
                "tip": "Drop one Open Challenge link into your group chat right after the 00:00 UTC reset so everyone competes on the same board before spoilers circulate.",
            },
            {
                "num": "03",
                "badge": "DAILY HABITS & SCORECARD SHARING",
                "title": "Recurring .ics Daily Reminders and Canvas 2D PNG Scorecards",
                "paragraphs": [
                    "Keeping a daily trivia rivalry alive is easier when nobody forgets the 00:00 UTC rollover. Playmaker includes a client-side daily reminder tool that exports a recurring RFC 5545 .ics calendar file (playmaker-daily-reminder.ics) or opens a prefilled Google Calendar deep link at your chosen local time—with zero push notification spam or email collection.",
                    "At the end of a solo run, Open Challenge, or 2-Player Pass & Play match, Playmaker generates both spoiler-free Wordle-style emoji grids and crisp Canvas 2D PNG scorecards. Download or share the PNG scorecard directly to social media or group chats to show off a clean sweep, a clutch Unicorn stamp in Passport FC, or a decisive Pass & Play win.",
                    "Every stat and answer across both English (/) and Spanish (/es/) versions is backed by verified Transfermarkt records through June 2026 plus official UEFA, FIFA, and domestic league match sheets for Lin'em Up, ensuring fair debates no matter which language your opponent plays in.",
                ],
                "tip": "Use the header EN | ES switcher to let bilingual friends play the exact same puzzle in English or Spanish while keeping identical verified answers.",
            },
        ],
        "faqs": [
            (
                "Which Playmaker games support 2-Player Pass & Play?",
                "10 Pass & Play modes support local 2-player duels on one device: Top Transfers, Transfer Destination, Top Scorers, Player Chain, Passport FC, This & That, Anyone But, Lin'em Up, Teammates, and More or Less.",
            ),
            (
                "How do the optional shot clock, tie-breakers, series counter, and cross-game switcher work?",
                "In Pass & Play setup you can enable an optional turn shot clock (Off, 15s, 30s, or 45s). Tied scores are resolved by deterministic tie-breakers: more lives left, then fewer hints used. A cumulative session series counter tracks multi-round standings across rematches, and the result modal lets you launch another 2-player mode directly via the cross-game switcher while keeping your session settings.",
            ),
            (
                "Do we need accounts or an app download to play 2-player football trivia?",
                "No. Both 2-Player Pass & Play and Open Challenge run 100% free in any mobile or desktop browser with zero sign-up, zero downloads, and no paywalls.",
            ),
            (
                "Does 2-Player Pass & Play overwrite my solo daily streak?",
                "No. Pass & Play holds all turn state strictly in memory and never mutates your solo localStorage stats, daily streaks, or completed puzzle history.",
            ),
            (
                "How many players can join an Open Challenge leaderboard?",
                "Each shareable Open Challenge link supports a live leaderboard with up to 200 entries per challenge, making it ideal for friend groups, leagues, and football communities.",
            ),
            (
                "Can I play themed league packs in 2-Player Pass & Play?",
                "Yes. When setting up a Pass & Play match, you can play the Current Puzzle or select from 7 themed packs: Champions League, Premier League, La Liga, Serie A, Bundesliga, Ligue 1, or World Cup.",
            ),
            (
                "How do daily calendar reminders and PNG scorecards work?",
                "Playmaker lets you download a recurring RFC 5545 .ics calendar reminder or add a Google Calendar event at your preferred time, and generates Canvas 2D PNG scorecards alongside emoji grids for instant sharing.",
            ),
        ],
    },
    "es": {
        "route_key": "two_player_trivia",
        "accent": "#b76dff",
        "icon": "group",
        "title": "Trivia de Fútbol 2 Jugadores: Pasar y Jugar | Playmaker",
        "description": (
            "Juega trivia de fútbol gratis para 2 jugadores sin registro: "
            "Pasar y Jugar en 10 modos, reloj de turno, Desafío Abierto, recordatorios .ics y tarjetas PNG."
        ),
        "h1_prefix": "TRIVIA DE FÚTBOL",
        "h1_accent": "PARA 2 JUGADORES",
        "subtitle": (
            "Duelos locales de Pasar y Jugar en 10 modos verificados con Transfermarkt en un mismo dispositivo, "
            "más clasificaciones en vivo de Desafío Abierto para hasta 200 amigos: 100% gratis y sin registro."
        ),
        "crumb_label": "Trivia para 2 Jugadores",
        "cta_label": "Jugar Top Fichajes (2 Jugadores)",
        "cta_href": "/es/games/top_transfers.html?mode=pass-and-play",
        "summary_label": "PASAR Y JUGAR PARA 2 JUGADORES Y RETOS GRUPALES SIN REGISTRO",
        "summary_body": (
            "El modo Pasar y Jugar para 2 jugadores de Playmaker convierte un solo celular, tablet o computadora en "
            "un duelo cara a cara de trivia futbolera en 10 modos por turnos: Top Fichajes, Destino de Fichaje, "
            "Máximos Goleadores, Cadena de Jugadores, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, "
            "Compañeros y Más o Menos. Cada partida corre estrictamente en memoria para no alterar tus rachas "
            "individuales ni tu localStorage, con vidas configurables (3, 5 o 7), reloj de turno opcional (Sin reloj, "
            "15s, 30s o 45s), desempates deterministas (más vidas restantes y luego menos pistas usadas), contador de "
            "serie acumulada por sesión, selector de otro modo 2J en el modal de resultados, 1 pista por jugador por "
            "ronda y packs de ligas opcionales. ¿Juegas a distancia con tu grupo? Comparte un enlace de Desafío Abierto "
            "con clasificación en vivo de hasta 200 participantes, activa recordatorios diarios en .ics o Google "
            "Calendar y comparte tarjetas de puntuación PNG en Canvas 2D al terminar."
        ),
        "table_id": "pass-and-play-modes-table-heading",
        "table_h2": "LOS 10 MODOS DE PASAR Y JUGAR PARA 2 JUGADORES",
        "table_pill": "10 MODOS DE PASAR Y JUGAR · SIN REGISTRO · VERIFICADO EN TRANSFERMARKT",
        "table_headers": [
            "Modo Pasar y Jugar",
            "Mecánica de Turnos 1v1",
            "Vidas Solo y Corte de Datos",
            "Mejor Estrategia para 2 Jugadores",
        ],
        "table_rows": [
            (
                "Top Fichajes (/es/games/top_transfers.html)",
                "Alterna turnos nombrando fichajes permanentes récord en euros (€) para conquistar más puestos del Top 10.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Asegura primero los traspasos estrella de €80M+ y guarda tu pista para los puestos #8 a #10.",
            ),
            (
                "Destino de Fichaje (/es/games/transfer_destination.html)",
                "Predice por turnos cada club anterior en orden cronológico inverso a lo largo de la trayectoria de traspasos pagados.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Aprovecha las pistas de año e importe para acertar rápido los grandes clubes y reserva tu pista para sus inicios.",
            ),
            (
                "Máximos Goleadores (/es/games/top_scorers.html)",
                "Completa por turnos tablas Top 10 de goleadores (2012/13–2025/26) en grandes ligas y competiciones UEFA.",
                "6 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Acierta primero a los ganadores de Bota de Oro y aprovecha las pistas de nacionalidad para puestos medios.",
            ),
            (
                "Cadena de Jugadores (/es/games/player_chain.html)",
                "Nombra por turnos futbolistas válidos en una cadena creciente de clubes o acierta al Jugador Misterioso para ganar al instante.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Asegura veteranos de múltiples clubes en los primeros pasos y usa nacionalidad y posición para adivinar al Jugador Misterioso antes que tu rival.",
            ),
            (
                "Pasaporte FC (/es/games/passport_fc.html)",
                "Escala 4 niveles progresivos de nacionalidad FIFA para un club ancla hasta alcanzar El Unicornio.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Recuerda la regla de pasaporte FIFA primario de Transfermarkt y reserva tu pista para El Unicornio.",
            ),
            (
                "Esto y Aquello (/es/games/this_and_that.html)",
                "Compite en la Cuadrícula de Fútbol cruzando dos clubes, selecciones, MLS/Liga Pro Saudí y grandes títulos.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Prioriza jugadores trotamundos y campeones de Champions o Mundial (1990–2026) antes de arriesgar.",
            ),
            (
                "Cualquiera Menos (/es/games/anyone_but.html)",
                "Desbloquea casillas en 3 tablas simultáneas sin nombrar a la superestrella excluida.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Busca jugadores combo que encajen en dos o tres tablas en un mismo turno para tomar ventaja rápida.",
            ),
            (
                "Once Inicial (/es/games/linem_up.html)",
                "Identifica por turnos a los 6 titulares faltantes (3 por equipo) en la alineación de un partido histórico.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Cruza dorsales y posiciones en ambos onces: cada intento se comprueba simultáneamente en los dos equipos.",
            ),
            (
                "Compañeros (/es/games/teammates.html)",
                "Alterna 10 rondas de retratos identificando compañeros de carrera de una estrella de más fácil a más difícil.",
                "Sin límite solo (3/5/7 en P&P) · Junio 2026",
                "Asegura los retratos de mayor valor al inicio y guarda tu pista de clubes compartidos para las rondas 8 a 10.",
            ),
            (
                "Más o Menos (/es/games/more_or_less.html)",
                "Alterna predicciones de mayor o menor en una cadena de 10 rondas con 8 métricas de Transfermarkt.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Compara el techo de cada métrica: partidos y minutos crecen de forma muy distinta a goles o títulos.",
            ),
            (
                "Conexión de Clubes (/es/games/club_connect.html)",
                "Alterna intentos adivinando el club comprador misterioso a través de 5 cartas progresivas de fichajes con puntos extra por pistas restantes.",
                "3 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Guarda tu pista de coste de traspaso para la Carta 1 o 2 y remata el club misterioso antes que tu rival.",
            ),
            (
                "Jugó Con (/es/games/played_with.html)",
                "Alterna turnos deduciendo al futbolista misterioso mediante 5 compañeros progresivos (del 20.º al #1 con más partidos juntos) con opción de saltar pista.",
                "5 vidas solo (3/5/7 en P&P) · Junio 2026",
                "Aprovecha tu única pista de nacionalidad, posición o partidos compartidos antes de que se destape la Carta 4 o 5.",
            ),
            (
                "Cuadrícula Fútbol (/es/games/footy_grid.html)",
                "Alterna turnos conquistando casillas en una cuadrícula 3×3 (X contra O) nombrando un futbolista válido para cada fila y columna.",
                "9 intentos solo (3/5/7 vidas en P&P) · Junio 2026",
                "Asegura la casilla central cuanto antes para abrir amenazas diagonales de tres en raya y bloquear a tu rival.",
            ),
        ],
        "sections": [
            {
                "num": "01",
                "badge": "REGLAS DE PASAR Y JUGAR · MISMO DISPOSITIVO",
                "title": "Cómo Funciona Pasar y Jugar para 2 Jugadores en un Celular o Laptop",
                "paragraphs": [
                    "Iniciar una partida local para 2 jugadores toma menos de diez segundos y no requiere cuentas ni códigos de sala. Abre cualquiera de los 10 modos de Pasar y Jugar —Top Fichajes, Destino de Fichaje, Máximos Goleadores, Cadena de Jugadores, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros o Más o Menos— y pulsa el botón Pasar y Jugar en la cabecera superior (o entra con ?mode=pass-and-play).",
                    "En la ventana de configuración, escribe los nombres de ambos jugadores (hasta 16 caracteres), elige el número de vidas por jugador (3, 5 o 7), activa un reloj de turno opcional (Sin reloj, 15s, 30s o 45s — si se agota el tiempo pierdes 1 vida y pasa el turno) y selecciona el Reto Actual o uno de los 7 Packs de Ligas (Champions League, Premier League, La Liga, Serie A, Bundesliga, Ligue 1 o Mundial). El Jugador 1 y el Jugador 2 tienen colores propios en el tablero para identificar cada acierto al instante.",
                    "Todo el estado de Pasar y Jugar se mantiene estrictamente en la memoria del navegador y nunca sobrescribe tu racha diaria individual ni tu historial en localStorage. Cada jugador cuenta con 1 pista por ronda; en caso de empate en puntos, los desempates deterministas otorgan la victoria a quien tenga más vidas restantes y luego menos pistas usadas (de lo contrario es empate). Un contador de serie acumulada por sesión registra el marcador global de la revancha (por ejemplo, Serie 2-1), y el modal de resultados incluye un selector de otro modo 2J ('Jugar Otro Modo 2J') para saltar directamente a otro juego sin volver a escribir nombres ni ajustes.",
                ],
                "tip": "¿Quieres un desempate rápido en el entretiempo? Configura Pasar y Jugar a 3 vidas con reloj de turno de 15s en Top Fichajes, Once Inicial o Cualquiera Menos con el Pack Champions League.",
            },
            {
                "num": "02",
                "badge": "DESAFÍO ABIERTO · HASTA 200 PARTICIPANTES",
                "title": "Competición Grupal a Distancia con Clasificaciones en Vivo de Desafío Abierto",
                "paragraphs": [
                    "Cuando tu grupo futbolero juega desde distintas ciudades, Desafío Abierto convierte cualquier tablero diario de Playmaker en un torneo compartido sin registro ni aplicaciones. Completa el reto del día o abre el panel de desafío para generar un enlace compartible de esa jornada exacta.",
                    "Tus amigos abren el enlace, juegan exactamente el mismo puzzle determinista y envían su resultado a una clasificación en vivo que admite hasta 200 participantes por desafío. La tabla se actualiza dinámicamente para que grupos de WhatsApp, Discord o Telegram comparen aciertos y vidas restantes durante todo el ciclo de 24 horas de las 00:00 UTC.",
                    "Como Desafío Abierto funciona en los 14 modos de Playmaker —incluidos favoritos individuales como Conexión de Clubes y Jugó Con—, tu grupo puede organizar una liga diaria completa combinando tablas remotas y duelos presenciales de Pasar y Jugar.",
                ],
                "tip": "Comparte un enlace de Desafío Abierto en tu grupo justo después del reinicio de las 00:00 UTC para competir antes de que circulen spoilers.",
            },
            {
                "num": "03",
                "badge": "RECORDATORIOS DIARIOS Y TARJETAS PNG",
                "title": "Recordatorios Recurrentes .ics y Tarjetas de Puntuación PNG en Canvas 2D",
                "paragraphs": [
                    "Mantener viva una rivalidad diaria es mucho más fácil cuando nadie olvida el reinicio de las 00:00 UTC. Playmaker incluye una herramienta local de recordatorios diarios que descarga un archivo recurrente RFC 5545 .ics (playmaker-daily-reminder.ics) o abre un enlace directo a Google Calendar a tu hora preferida, sin correos ni notificaciones invasivas.",
                    "Al finalizar una partida individual, un Desafío Abierto o un duelo de Pasar y Jugar para 2 jugadores, Playmaker genera tanto cuadrículas de emojis sin spoilers como nítidas tarjetas de puntuación PNG renderizadas en Canvas 2D. Descarga o comparte la tarjeta PNG en redes o chats para presumir un pleno, un sello de El Unicornio en Pasaporte FC o una victoria ajustada.",
                    "Cada estadística en español (/es/) e inglés (/) se respalda en registros verificados de Transfermarkt hasta junio de 2026 y actas oficiales de la UEFA, la FIFA y ligas domésticas en Once Inicial, garantizando debates justos en ambos idiomas.",
                ],
                "tip": "Usa el selector ES | EN en la cabecera para que amigos bilingües jueguen exactamente el mismo reto en español o inglés con respuestas idénticas.",
            },
        ],
        "faqs": [
            (
                "¿Qué juegos de Playmaker admiten Pasar y Jugar para 2 jugadores?",
                "Los 10 modos de Pasar y Jugar admiten duelos locales en un mismo dispositivo: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Cadena de Jugadores, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.",
            ),
            (
                "¿Cómo funcionan el reloj de turno, los desempates, la serie acumulada y el cambio de juego?",
                "En la configuración de Pasar y Jugar puedes activar un reloj de turno opcional (Sin reloj, 15s, 30s o 45s). Si hay empate de puntos, los desempates deterministas deciden por más vidas restantes y luego menos pistas usadas. El contador de serie acumulada registra el marcador global entre revanchas y el modal de resultados incluye un selector de otro modo 2J para cambiar de juego conservando tus ajustes.",
            ),
            (
                "¿Necesitamos crear cuentas o descargar una app para jugar de a 2?",
                "No. Tanto Pasar y Jugar para 2 jugadores como Desafío Abierto funcionan 100% gratis en cualquier navegador móvil o de escritorio sin registro ni descargas.",
            ),
            (
                "¿Pasar y Jugar borra o modifica mi racha diaria individual?",
                "No. Pasar y Jugar guarda toda la partida únicamente en memoria y nunca modifica tus estadísticas, rachas diarias ni historial almacenados en localStorage.",
            ),
            (
                "¿Cuántas personas pueden unirse a una tabla de Desafío Abierto?",
                "Cada enlace compartible de Desafío Abierto admite una clasificación en vivo de hasta 200 participantes por reto, ideal para grupos de amigos y comunidades de fútbol.",
            ),
            (
                "¿Podemos jugar packs de ligas en Pasar y Jugar para 2 jugadores?",
                "Sí. Al iniciar una partida de Pasar y Jugar puedes elegir el Reto Actual o uno de los 7 packs temáticos: Champions League, Premier League, La Liga, Serie A, Bundesliga, Ligue 1 o Mundial.",
            ),
            (
                "¿Cómo funcionan los recordatorios de calendario y las tarjetas PNG?",
                "Playmaker permite descargar un recordatorio diario recurrente en formato .ics (RFC 5545) o añadirlo en Google Calendar a tu hora local, y genera tarjetas PNG en Canvas 2D junto a las cuadrículas de emojis.",
            ),
        ],
    },
}


def get_two_player_guide_spec(games: list[dict], lang: str) -> dict:
    """Returns the 2-Player Football Trivia guide spec with Pass & Play counts and lists derived dynamically."""
    spec = copy.deepcopy(TWO_PLAYER_GUIDE_SPEC[lang])
    pnp_modes, solo_only_modes = get_pass_and_play_mode_lists(games, lang=lang)
    pnp_count = len(pnp_modes)
    live_count = len([g for g in games if g.get("status") != "coming_soon"])
    pnp_list_str = format_localized_list(pnp_modes, lang=lang)
    solo_only_list_str = format_localized_list(solo_only_modes, lang=lang)

    if lang == "es":
        spec["description"] = (
            "Juega trivia de fútbol gratis para 2 jugadores sin registro: "
            f"Pasar y Jugar en {pnp_count} modos, reloj de turno, Desafío Abierto, recordatorios .ics y tarjetas PNG."
        )
        spec["subtitle"] = (
            f"Duelos locales de Pasar y Jugar en {pnp_count} modos verificados con Transfermarkt en un mismo "
            "dispositivo, más clasificaciones en vivo de Desafío Abierto para hasta 200 amigos: 100% gratis y sin registro."
        )
        spec["summary_body"] = (
            "El modo Pasar y Jugar para 2 jugadores de Playmaker convierte un solo celular, tablet o computadora en "
            f"un duelo cara a cara de trivia futbolera en {pnp_count} modos por turnos: {pnp_list_str}. Cada partida "
            "corre estrictamente en memoria para no alterar tus rachas individuales ni tu localStorage, con vidas "
            "configurables (3, 5 o 7), reloj de turno opcional (Sin reloj, 15s, 30s o 45s), desempates deterministas "
            "(más vidas restantes y luego menos pistas usadas), contador de serie acumulada por sesión, selector de "
            "otro modo 2J en el modal de resultados, 1 pista por jugador por ronda y packs de ligas opcionales. "
            "¿Juegas a distancia con tu grupo? Comparte un enlace de Desafío Abierto con clasificación en vivo de "
            "hasta 200 participantes, activa recordatorios diarios en .ics o Google Calendar y comparte tarjetas de "
            "puntuación PNG en Canvas 2D al terminar."
        )
        spec["table_h2"] = f"LOS {pnp_count} MODOS DE PASAR Y JUGAR PARA 2 JUGADORES"
        spec["table_pill"] = (
            f"{pnp_count} MODOS DE PASAR Y JUGAR · SIN REGISTRO · VERIFICADO EN TRANSFERMARKT"
        )
        if spec.get("sections"):
            pnp_or_es = (
                f"{', '.join(pnp_modes[:-1])} o {pnp_modes[-1]}"
                if len(pnp_modes) > 1
                else pnp_list_str
            )
            spec["sections"][0]["paragraphs"][0] = (
                "Iniciar una partida local para 2 jugadores toma menos de diez segundos y no requiere cuentas ni "
                f"códigos de sala. Abre cualquiera de los {pnp_count} modos de Pasar y Jugar —{pnp_or_es}— y pulsa "
                "el botón Pasar y Jugar en la cabecera superior (o entra con ?mode=pass-and-play)."
            )
            if len(spec["sections"]) >= 2 and len(spec["sections"][1].get("paragraphs", [])) >= 3:
                if solo_only_modes:
                    spec["sections"][1]["paragraphs"][2] = (
                        f"Como Desafío Abierto funciona en los {live_count} modos de Playmaker —incluidos favoritos "
                        f"individuales como {solo_only_list_str}—, tu grupo puede organizar una liga diaria completa "
                        "combinando tablas remotas y duelos presenciales de Pasar y Jugar."
                    )
                else:
                    spec["sections"][1]["paragraphs"][2] = (
                        f"Como Desafío Abierto funciona en los {live_count} modos de Playmaker —junto con Pasar y "
                        "Jugar local en cada tablero—, tu grupo puede organizar una liga diaria completa "
                        "combinando tablas remotas y duelos presenciales de Pasar y Jugar."
                    )
        if spec.get("faqs"):
            spec["faqs"][0] = (
                "¿Qué juegos de Playmaker admiten Pasar y Jugar para 2 jugadores?",
                f"Los {pnp_count} modos de Pasar y Jugar admiten duelos locales en un mismo dispositivo: {pnp_list_str}.",
            )
    else:
        spec["description"] = (
            "Play free 2-player football trivia on one device with no sign-up. "
            f"Pass & Play on {pnp_count} modes, shot clock, Open Challenge leaderboards, .ics & PNG scorecards."
        )
        spec["subtitle"] = (
            f"Head-to-head local Pass & Play across {pnp_count} Transfermarkt-grounded modes on one device, "
            "plus shareable Open Challenge live leaderboards for up to 200 friends—100% free with zero sign-up."
        )
        spec["summary_body"] = (
            "Playmaker's 2-Player Pass & Play mode turns a single phone, tablet, or laptop into a head-to-head "
            f"football trivia pitch across {pnp_count} turn-based modes: {pnp_list_str}. Every match runs strictly "
            "in memory so your solo streaks and localStorage records stay untouched, with configurable lives "
            "(3, 5, or 7), an optional turn shot clock (Off, 15s, 30s, or 45s), deterministic tie-breakers (more "
            "lives left, then fewer hints used), a cumulative session series counter, a result-modal cross-game "
            "switcher, 1 hint per player per round, and optional league packs. Playing remotely with a group chat? "
            "Share an Open Challenge link for a live leaderboard supporting up to 200 entries, set recurring .ics or "
            "Google Calendar daily reminders, and post Canvas 2D PNG scorecards right after full-time."
        )
        spec["table_h2"] = f"ALL {pnp_count} SUPPORTED 2-PLAYER PASS & PLAY MODES ON PLAYMAKER"
        spec["table_pill"] = (
            f"{pnp_count} PASS & PLAY MODES · ZERO SIGN-UP · TRANSFERMARKT VERIFIED"
        )
        if spec.get("sections"):
            pnp_or_en = (
                f"{', '.join(pnp_modes[:-1])}, or {pnp_modes[-1]}"
                if len(pnp_modes) > 1
                else pnp_list_str
            )
            spec["sections"][0]["paragraphs"][0] = (
                "Starting a local 2-player match takes less than ten seconds and requires zero account creation or "
                f"room codes. Open any of the {pnp_count} Pass & Play modes—{pnp_or_en}—and tap the Pass & Play "
                "button in the top header (or open the page with ?mode=pass-and-play)."
            )
            if len(spec["sections"]) >= 2 and len(spec["sections"][1].get("paragraphs", [])) >= 3:
                if solo_only_modes:
                    spec["sections"][1]["paragraphs"][2] = (
                        f"Because Open Challenge links work across all {live_count} Playmaker modes—including solo-only "
                        f"favorites {solo_only_list_str}—your group can run a full daily league combining solo "
                        "leaderboards and in-person 2-Player Pass & Play duels."
                    )
                else:
                    spec["sections"][1]["paragraphs"][2] = (
                        f"Because Open Challenge links work across all {live_count} Playmaker modes—alongside local "
                        "2-Player Pass & Play on every board—your group can run a full daily league combining remote "
                        "leaderboards and in-person 2-Player Pass & Play duels."
                    )
        if spec.get("faqs"):
            spec["faqs"][0] = (
                "Which Playmaker games support 2-Player Pass & Play?",
                f"{pnp_count} Pass & Play modes support local 2-player duels on one device: {pnp_list_str}.",
            )

    return spec

"""
Bilingual (EN/ES) editorial specifications for Playmaker's 4 standalone per-mode
strategy guides and the honest daily football trivia alternatives guide.

Every statistic, transfer fee, club chain, match lineup count, and rule cited
here is grounded directly in Playmaker's verified Transfermarkt datasets and
actual codebase rules (updated to June 2026).
"""

from __future__ import annotations

import copy

from scripts.build_geo_surfaces import (
    format_localized_list,
    get_var_mode_lists,
    is_mode_var_enabled,
)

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
                    "Se reinicia cada día a las 00:00 UTC junto con los 12 modos de Playmaker y ofrece un archivo jugable de los últimos 7 días.",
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
            "title": "Transfer Destination Strategy: Reverse Career Paths | Playmaker",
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
                        "Take James Maddison from Playmaker's verified 1,028-row Transfer Destination dataset. Starting at Tottenham, you do not jump straight to Coventry; you step back to Leicester City (€46.3M, 2023), then back to Norwich City (€25.0M, 2018), and finally back to Coventry (€2.65M, 2016). Visualizing the career as a reverse ladder prevents wasted lives on valid clubs submitted one rung too early.",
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
                    "title": "Handling Club Naming, Loans, Free Moves, and Check VAR Appeals",
                    "paragraphs": [
                        "Keep two key rules straight when playing Transfer Destination. First, the game rules cover official senior transfers, free transfers, and loans recorded on Transfermarkt (updated to June 2026), which differs from Top Transfers where loans are excluded. Always think about whether a player had an intermediate stepping-stone club or senior move between two famous clubs.",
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
                    "Transfer Destination is grounded in Transfermarkt records updated to June 2026 and covers official senior transfers, free transfers, and loans.",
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
                        "Observa el ejemplo de James Maddison en nuestro archivo verificado de 1,028 filas: partiendo del Tottenham, no saltas directo al Coventry, sino que retrocedes primero al Leicester City (€46.3M, 2023), luego al Norwich City (€25.0M, 2018) y por último al Coventry (€2.65M, 2016). Visualizar la carrera como una escalera inversa evita perder vidas por desorden.",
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
                    "title": "Cómo Evitar Fallos de Nombres, Cesiones y Usar Revisar VAR",
                    "paragraphs": [
                        "Ten presentes dos reglas importantes al jugar Destino de Fichaje. Primero, el modo contempla traspasos oficiales sénior, agentes libres y cesiones verificados en Transfermarkt (actualizados a junio de 2026), a diferencia de Top Fichajes, donde las cesiones quedan excluidas. Piensa siempre si hubo un paso intermedio entre dos grandes camisetas.",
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
                    "Se basa en registros de Transfermarkt actualizados a junio de 2026 e incluye traspasos oficiales sénior, agentes libres y cesiones.",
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
            "title": "Lin'em Up Strategy Guide: Missing XI Lineup Tactics | Playmaker",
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
            "cta_label": "Play Today's Lin'em Up",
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
            "cta_label": "Jugar Once Inicial Hoy",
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
            "title": "Guía de Estrategia de Top Fichajes: Clubes y Países | Playmaker",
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
                        "Conexión de Clubes cuenta con páginas jugables dedicadas en Modo Liga para Premier League (23 puzzles), La Liga (13 puzzles) y Champions League (38 puzzles). Practicar dentro de una sola competición te ayuda a memorizar las escaleras de fichajes y traspasos de clubes como Arsenal, Tottenham, Atlético de Madrid o Sevilla sin mezclar ligas.",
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
                    "Sí. Playmaker ofrece páginas jugables dedicadas para Premier League (23 puzzles), La Liga (13 puzzles) y Champions League (38 puzzles) con progreso independiente.",
                ),
                (
                    "¿Cuándo se reinicia Conexión de Clubes diario?",
                    "Cada día a las 00:00 UTC junto a los 12 modos de Playmaker, con un archivo jugable de los últimos 7 días.",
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
                    "Cada día a las 00:00 UTC junto con los 12 modos de Playmaker, incluyendo un archivo jugable de 7 días.",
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
                    "Cada día a las 00:00 UTC junto a los 12 modos de Playmaker, con un archivo jugable de 7 días.",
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
                "Crack Playmaker's daily Top Scorers quiz across 2012/13–2024/25 UEFA leagues: "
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
                "Transfermarkt's 2012/13 through 2024/25 archive (updated to June 2026)—spanning "
                "the Premier League, La Liga, Serie A, Bundesliga, Ligue 1, and UEFA Champions "
                "League. Your mission is to name all 10 leading goalscorers from that single "
                "campaign before losing your 6 lives. Sweeping ranks #1–#4 is only half the "
                "battle; winning consistently depends on spotting mid-table talismans and "
                "club penalty-takers sitting in ranks #6–#10."
            ),
            "table_id": "top-scorers-benchmarks-table-heading",
            "table_h2": "VERIFIED TRANSFERMARKT SINGLE-SEASON SCORING BENCHMARKS (2012/13–2024/25)",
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
                        "Playmaker offers dedicated playable Top Scorers League Mode pages for the Premier League (14 puzzles), La Liga (14 puzzles), and UEFA Champions League (14 puzzles). Playing one competition back-to-back lets you track how attacking cores evolved season by season from 2012/13 through 2024/25.",
                        "Watch out for goal ties at the #10 cutoff: Transfermarkt ranks tied goalscorers using appearances and minutes, which means two players on 14 goals can sit right on the #10/#11 boundary. If you submit a player who tied the #10 goal total in that exact season, Check VAR is built to audit that record.",
                        "Top Scorers supports Playmaker's live Check VAR appeal button so you can verify tied goal totals or accented spellings directly on the board without losing your daily streak.",
                    ],
                    "tip": "If you name a striker who tied the #10 goal count in that exact competition season and the board rejects them, tap Check VAR to audit the tie-break.",
                },
            ],
            "faqs": [
                (
                    "Which seasons and competitions are covered in Top Scorers?",
                    "Top Scorers covers verified single-season leaderboards from 2012/13 through 2024/25 across the Premier League, La Liga, Serie A, Bundesliga, Ligue 1, and UEFA Champions League (updated to June 2026).",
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
                "Completa Máximos Goleadores en Playmaker (2012/13–2024/25): domina Botas de "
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
                "archivo de Transfermarkt (2012/13 a 2024/25, actualizado a junio de 2026) entre "
                "Premier League, La Liga, Serie A, Bundesliga, Ligue 1 y UEFA Champions League. "
                "Tu objetivo es acertar a los 10 máximos artilleros de esa campaña antes de "
                "agotar tus 6 vidas. Resolver del #1 al #4 es solo el comienzo: el tablero se "
                "decide recordando a los delanteros de media tabla y lanzadores de penales en los "
                "puestos #6 al #10."
            ),
            "table_id": "top-scorers-benchmarks-table-heading",
            "table_h2": "RÉCORDS VERIFICADOS POR TEMPORADA EN TRANSFERMARKT (2012/13–2024/25)",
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
                        "Playmaker ofrece páginas jugables dedicadas de Máximos Goleadores en Modo Liga para Premier League (14 puzzles), La Liga (14 puzzles) y Champions League (14 puzzles). Recorrer una misma competición temporada tras temporada te ayuda a fijar la evolución de los planteles desde 2012/13 hasta 2024/25.",
                        "Presta atención a los empates en el corte del puesto #10: Transfermarkt desempata por partidos disputados y minutos, por lo que dos atacantes con los mismos goles pueden quedar en la frontera entre #10 y #11. Si envías a un futbolista empatado en goles con el décimo puesto, el motor de Revisar VAR está preparado para auditarlo.",
                        "Máximos Goleadores integra el botón Revisar VAR para comprobar empates de goles y tildes en vivo sin afectar tu racha diaria.",
                    ],
                    "tip": "Si nombras a un goleador que igualó la cifra del puesto #10 en esa campaña exacta y el tablero lo rechaza, pulsa Revisar VAR para auditar el desempate.",
                },
            ],
            "faqs": [
                (
                    "¿Qué temporadas y ligas cubre Máximos Goleadores?",
                    "Cubre tablas verificadas por temporada de 2012/13 a 2024/25 en Premier League, La Liga, Serie A, Bundesliga, Ligue 1 y UEFA Champions League (actualizadas a junio de 2026).",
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
                    "Sí. Playmaker ofrece páginas jugables dedicadas para Premier League (14 puzzles), La Liga (14 puzzles) y Champions League (14 puzzles) con progreso independiente.",
                ),
                (
                    "¿Cuándo se renueva Máximos Goleadores diario?",
                    "Cada día a las 00:00 UTC junto con los 12 modos de Playmaker, con archivo jugable de los últimos 7 días.",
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
        "title": "Daily Football Trivia Alternatives: 12 Free Modes | Playmaker",
        "description": (
            "Looking for a free daily football trivia alternative? Compare Playmaker's 12 "
            "instant-play modes, zero-sign-up browser play, 7-day archive, and VAR."
        ),
        "h1_prefix": "DAILY FOOTBALL TRIVIA",
        "h1_accent": "ALTERNATIVES",
        "subtitle": (
            "An honest guide to choosing a daily football and soccer trivia arcade—and where "
            "Playmaker's 12 free bilingual modes, 7-day archive, and Transfermarkt VAR stand out."
        ),
        "crumb_label": "Football Trivia Alternatives",
        "cta_label": "Explore All 12 Free Modes",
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
                "1,028 verified reverse moves + senior club chains since 1990.",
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
                    "Many daily football trivia fans bounce between three or four separate websites every morning just to play one transfer quiz, one missing-XI board, one teammate game, and one higher-or-lower stat challenge. Playmaker brings all 12 daily formats into a single fast static web app that loads instantly on desktop and mobile with zero account creation.",
                    "Every streak, win rate, and emoji share grid is stored locally in your browser via localStorage, so you never lose time to login pop-ups or email verification walls. All 12 daily boards reset simultaneously at 00:00 UTC, and every single mode ships with a built-in 7-day back-in-time archive—meaning if you miss a weekend of puzzles, you can still play the last week's boards cleanly without affecting your active daily streak.",
                    "On top of daily boards, Playmaker's 7 bilingual League Hubs (Premier League, La Liga, Champions League, Serie A, Bundesliga, Ligue 1, and World Cup) let fans filter play toward their favorite competitions while keeping the core daily boards uncluttered.",
                ],
                "tip": "New to Playmaker? Start with a 3-mode daily rotation—More or Less, Transfer Destination, and Lin'em Up—then branch into Top Transfers and Passport FC.",
            },
            {
                "num": "02",
                "badge": "TRANSFERMARKT GROUNDING & CHECK VAR",
                "title": "Transparent Rules When Football Trivia Gets Controversial",
                "paragraphs": [
                    "Every football trivia player has experienced the frustration of typing a valid answer only to have a quiz reject it because of a loan technicality, a currency difference between British pounds (£) and Euros (€), or a missing accent mark. Playmaker addresses that head-on with unified, documented data rules updated to June 2026 across all 12 modes.",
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
                    "A large share of daily football trivia sites exist only in English or rely on rough machine translation for Spanish players. Playmaker maintains full native English (/) and Spanish (/es/) parity across all 12 game boards, all 7 competition hubs, all 8 editorial and strategy guides, the Football Trivia Bank, and Yesterday's Answers.",
                    "Every Spanish mode uses natural localized naming—Once Inicial for Lin'em Up, Más o Menos for More or Less, Destino de Fichaje for Transfer Destination, Top Fichajes for Top Transfers, and Compañeros for Teammates—with a single-click header switcher that maps directly between matching EN and ES URLs.",
                    "Our transfer and nationality datasets also cover 50 FIFA nations—including CONMEBOL, Copa América, and CONCACAF benchmarks for Argentina, Brazil, Colombia, Mexico, Uruguay, Ecuador, Chile, and Paraguay—making Playmaker equally rewarding for fans following European football, Copa Libertadores exports, or Liga MX stars abroad.",
                ],
                "tip": "Use the header language toggle on any game, league hub, or guide to switch seamlessly between English and Spanish at any time.",
            },
        ],
        "faqs": [
            (
                "Is Playmaker completely free to play without an account?",
                "Yes. All 12 daily modes, the 7-day back-in-time archive, and all strategy guides are 100% free with no sign-up, download, or paywall. Your streaks and scores save locally in your browser.",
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
                "All 12 modes use verified Transfermarkt senior records updated to June 2026, with Lin'em Up also cross-checked against official UEFA, FIFA, and domestic league match sheets.",
            ),
            (
                "Can I replay yesterday's puzzles if I miss a day?",
                "Yes. Every mode includes a 7-day back-in-time archive accessible from the game board and our Yesterday's Answers hub (/answers/), without resetting your active daily streak.",
            ),
            (
                "Does Playmaker work on mobile browsers without installing an app?",
                "Yes. Playmaker is a responsive web app designed for instant mobile and desktop browser play with touch-friendly autocomplete and shareable Wordle-style emoji grids.",
            ),
        ],
    },
    "es": {
        "route_key": "daily_alternatives",
        "accent": "#00f0ff",
        "icon": "emoji_events",
        "title": "Alternativas de Trivia de Fútbol Diaria: 12 Modos | Playmaker",
        "description": (
            "¿Buscas una alternativa gratis de trivia de fútbol diaria? Conoce los 12 modos "
            "de Playmaker sin registro, archivo de 7 días y datos de Transfermarkt."
        ),
        "h1_prefix": "ALTERNATIVAS DE",
        "h1_accent": "TRIVIA DE FÚTBOL",
        "subtitle": (
            "Guía honesta para elegir un arcade diario de trivia futbolística y descubrir qué "
            "aportan los 12 modos gratuitos en español e inglés, el archivo de 7 días y el VAR."
        ),
        "crumb_label": "Alternativas de Trivia de Fútbol",
        "cta_label": "Explorar los 12 Modos Gratis",
        "cta_href": "/es/",
        "summary_label": "QUÉ BUSCAN LOS JUGADORES EN UNA ALTERNATIVA DIARIA DE TRIVIA",
        "summary_body": (
            "Quienes disfrutan los juegos diarios de fútbol rara vez se conforman con un solo "
            "reto de un minuto. Tanto si te gustan los puzzles de trayectorias, las alineaciones "
            "históricas (Missing XI), los rankings de traspasos o las cadenas de estadísticas, "
            "casi todos los jugadores buscan cuatro cosas concretas: jugar al instante sin "
            "registro, variedad real de formatos en un mismo sitio, reglas transparentes ante "
            "casos polémicos y una versión cuidada en español. Playmaker nace como un arcade "
            "independiente y 100% gratuito con 12 modos diarios, archivo de 7 días y Revisar VAR."
        ),
        "table_id": "alternatives-comparison-table-heading",
        "table_h2": "QUÉ MODO DE PLAYMAKER ELEGIR SEGÚN TU FORMATO FAVORITO",
        "table_pill": "12 MODOS GRATIS · ES Y EN · SIN REGISTRO",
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
                "1,028 traspasos inversos verificados y cadenas sénior desde 1990.",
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
                "title": "12 Modos Diarios Distintos Sin Registro, Descargas ni Muros de Pago",
                "paragraphs": [
                    "Muchos aficionados abren tres o cuatro sitios diferentes cada mañana para combinar un quiz de fichajes, una alineación histórica, un reto de compañeros y una cadena de estadísticas. Playmaker reúne los 12 formatos diarios en una sola web rápida que funciona al instante en móvil y escritorio sin pedir cuenta ni correo.",
                    "Tus rachas, puntuaciones y cuadrículas de emojis compartibles se guardan localmente en tu navegador (localStorage). Los 12 tableros se renuevan a la vez cada día a las 00:00 UTC y todos incluyen un archivo jugable de los últimos 7 días, para que puedas recuperar retos pasados sin alterar tu racha diaria activa.",
                    "Además, nuestros 7 hubs bilingües de competiciones (Premier League, LaLiga, Champions League, Serie A, Bundesliga, Ligue 1 y Mundial) permiten filtrar tu experiencia hacia tus ligas favoritas manteniendo despejado el tablero principal.",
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
                    "Gran parte de las plataformas de trivia de fútbol solo existen en inglés o dependen de traducciones automáticas rígidas. Playmaker mantiene paridad nativa en español (/es/) e inglés (/) en los 12 modos diarios, los 7 hubs de ligas, las 8 guías editoriales y de estrategia, el Banco de Trivia y las Respuestas de Ayer.",
                    "Cada modo usa su nombre localizado en español —Once Inicial, Más o Menos, Destino de Fichaje, Top Fichajes y Compañeros— con un selector en la cabecera que cambia limpiamente entre cada página y su equivalente en inglés.",
                    "Nuestros archivos de 50 nacionalidades FIFA integran además referentes verificados de CONMEBOL, Copa América, Copa Libertadores, CONCACAF y Liga MX (Argentina, Brasil, Colombia, México, Uruguay, Ecuador, Chile y Paraguay), combinando con naturalidad términos como fichajes, traspasos y arquero para audiencias de todo el mundo hispanohablante.",
                ],
                "tip": "Usa el selector de idioma en la barra superior de cualquier modo o guía para alternar entre español e inglés sin perder tu ruta.",
            },
        ],
        "faqs": [
            (
                "¿Playmaker es realmente gratis y sin registro?",
                "Sí. Los 12 modos diarios, el archivo de 7 días y todas las guías son 100% gratuitos sin cuenta ni descargas. Tu progreso y rachas se guardan localmente en el navegador.",
            ),
            (
                "¿Cuántos modos diarios ofrece Playmaker?",
                "Ofrece 12 modos diarios activos: Top Fichajes, Destino de Fichaje, Máximos Goleadores, Conexión de Clubes, Cadena de Jugadores, Jugó Con, Pasaporte FC, Esto y Aquello, Cualquiera Menos, Once Inicial, Compañeros y Más o Menos.",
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
                "Sí. Playmaker es una web responsiva optimizada para navegador móvil y escritorio, con autocompletado rápido y cuadrículas de emojis listas para compartir.",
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


def get_mode_strategy_spec(route_key: str, games: list[dict], lang: str) -> dict:
    """Returns a mode strategy guide spec with VAR guidance derived dynamically from games.json."""
    spec = copy.deepcopy(MODE_STRATEGY_SPECS[route_key][lang])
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


def get_alternatives_guide_spec(games: list[dict], lang: str) -> dict:
    """Returns the daily alternatives guide spec with VAR-enabled and fixed-answer mode lists derived from games.json."""
    spec = copy.deepcopy(ALTERNATIVES_GUIDE_SPEC[lang])
    var_modes, fixed_modes = get_var_mode_lists(games, lang=lang)
    var_list_str = format_localized_list(var_modes, lang=lang)
    fixed_list_str = format_localized_list(fixed_modes, lang=lang)

    sections = spec.get("sections", [])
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
    return spec

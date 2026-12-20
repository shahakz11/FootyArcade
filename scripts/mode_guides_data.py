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

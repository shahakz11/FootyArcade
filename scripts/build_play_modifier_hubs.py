#!/usr/bin/env python3
"""
scripts/build_play_modifier_hubs.py — 6 Bilingual Playable Modifier Hubs Generator
===================================================================================
Deterministically builds 6 static HTML playable modifier hubs (3 EN + 3 ES):

  1. Pass & Play:      /play/pass-and-play/      <-> /es/jugar/pasa-y-juega/
  2. Online Challenge: /play/online-challenge/   <-> /es/jugar/reto-online/
  3. Practice:         /play/practice/           <-> /es/jugar/practica/

Each hub places an interactive, instant-launch playable grid above the fold with
zero sign-up walls, followed by rules, a comparison table, and FAQs below the fold.
"""

from __future__ import annotations

import html as html_lib

from scripts.build_geo_surfaces import (
    accent_hue_from_hex,
    format_localized_list,
    get_live_games,
    get_pass_and_play_mode_lists,
)
from scripts.jsonld_graph import (
    SITE_URL,
    build_breadcrumb_node,
    build_collection_page_node,
    build_faq_node,
    build_item_list_node,
    build_organization_node,
    build_website_node,
    resolve_date_modified,
)


def _esc(val):
    return html_lib.escape(str(val), quote=True)


PLAY_MODIFIER_CONFIGS = [
    {
        "slug": "pass-and-play",
        "en_path": "/play/pass-and-play/",
        "es_path": "/es/jugar/pasa-y-juega/",
        "accent": "#39ff14",
        "icon": "group",
        "name_en": "Pass & Play (2-Player)",
        "name_es": "Pasa y Juega (2 Jugadores)",
        "title_en": "2-Player Football Trivia: Pass & Play Mode | Playmaker",
        "title_es": "Trivia de Fútbol 2 Jugadores: Pasa y Juega | Playmaker",
        "desc_en": (
            "Play free 2-player football trivia on one phone or laptop with Pass & Play. "
            "Turn-based lives, optional shot clock, {pnp_count} Pass & Play modes, and zero sign-up."
        ),
        "desc_es": (
            "Juega trivia de fútbol para 2 jugadores en un mismo móvil o portátil con Pasa y "
            "Juega. Turnos alternos, vidas, {pnp_count} modos de pasar y jugar y cero registro."
        ),
        "badge_en": "2-PLAYER LOCAL DUEL · ONE DEVICE · ZERO SIGN-UP",
        "badge_es": "DUELO LOCAL 2 JUGADORES · UN DISPOSITIVO · SIN REGISTRO",
        "h1_en": 'PASS &amp; PLAY <span class="text-primary-container neon-text-glow">2-PLAYER TRIVIA</span>',
        "h1_es": 'PASA Y JUEGA <span class="text-primary-container neon-text-glow">TRIVIA 2 JUGADORES</span>',
        "subtitle_en": (
            "Pick any of the {pnp_count} Pass & Play turn-based football trivia boards below to launch a local "
            "1v1 match immediately—complete with shared board ownership, lives, and series tracking."
        ),
        "subtitle_es": (
            "Elige cualquiera de los {pnp_count} modos de pasar y jugar por turnos para lanzar un duelo 1v1 al "
            "instante en el mismo dispositivo, con vidas, marcador de serie y cero registro."
        ),
        "steps_en": [
            (
                "1. Pick a Board",
                "Choose any of the {pnp_count} Pass & Play modes below—including {pnp_modes_en}.",
            ),
            (
                "2. Set Names & Clock",
                "Enter Player 1 and Player 2 names and optionally enable a 15s, 30s, or 45s turn shot clock.",
            ),
            (
                "3. Take Turns & Rematch",
                "Each player alternates guesses on the same Transfermarkt board. Rematch instantly with a fresh puzzle or league pack.",
            ),
        ],
        "steps_es": [
            (
                "1. Elige un Tablero",
                "Selecciona cualquiera de los {pnp_count} modos de pasar y jugar: {pnp_modes_es}.",
            ),
            (
                "2. Configura Nombres y Reloj",
                "Introduce los nombres de Jugador 1 y Jugador 2 y activa si quieres reloj por turno de 15s, 30s o 45s.",
            ),
            (
                "3. Alterna Turnos y Revancha",
                "Turnaos sobre el mismo tablero verificado de Transfermarkt y lanzad la revancha inmediata con un nuevo reto.",
            ),
        ],
        "faqs_en": [
            (
                "Which Playmaker games support 2-player Pass & Play?",
                "All {pnp_count} Pass & Play modes support turn-based duels on a single device: {pnp_modes_en}.",
            ),
            (
                "Do both players need an account or app download?",
                "No. Pass & Play runs 100% free inside any mobile or desktop browser with zero sign-up, zero login, and instant rematches.",
            ),
            (
                "Can we play Pass & Play with Premier League, Champions League, or World Cup packs?",
                "Yes. Once inside the Pass & Play setup or rematch screen, you can switch between the daily board and any curated competition pack.",
            ),
            (
                "How are ties decided in Pass & Play football trivia?",
                "If both players finish tied on score, Playmaker breaks the tie using remaining lives and then fewest hints used before declaring a draw.",
            ),
        ],
        "faqs_es": [
            (
                "¿Qué juegos de Playmaker admiten Pasa y Juega para 2 jugadores?",
                "Los {pnp_count} modos de pasar y jugar admiten duelos por turnos en un solo dispositivo: {pnp_modes_es}.",
            ),
            (
                "¿Hace falta crear cuenta o descargar una app?",
                "No. Pasa y Juega funciona gratis directamente en el navegador móvil o de escritorio sin registro ni descargas.",
            ),
            (
                "¿Podemos jugar con packs de Premier League, Champions League o Mundial?",
                "Sí. Desde la pantalla de configuración o revancha puedes elegir entre el reto diario o cualquiera de los packs de competición.",
            ),
            (
                "¿Cómo se resuelven los empates en Pasa y Juega?",
                "En caso de empate a puntos, Playmaker desempata primero por vidas restantes y luego por menor número de pistas usadas.",
            ),
        ],
    },
    {
        "slug": "online-challenge",
        "en_path": "/play/online-challenge/",
        "es_path": "/es/jugar/reto-online/",
        "accent": "#00f0ff",
        "icon": "swords",
        "name_en": "Online Challenge",
        "name_es": "Reto Online",
        "title_en": "Online Football Trivia Challenge With Friends | Playmaker",
        "title_es": "Reto Online de Trivia de Fútbol con Amigos | Playmaker",
        "desc_en": (
            "Challenge friends online on the exact same football trivia puzzle seed. "
            "Pick any of 12 free modes, send a 1-tap link, and compare scores."
        ),
        "desc_es": (
            "Reta a tus amigos online en el mismo tablero exacto de trivia de fútbol. "
            "Elige entre 12 modos gratis, comparte un enlace y compara puntuaciones."
        ),
        "badge_en": "ASYNC ONLINE 1V1 · IDENTICAL PUZZLE SEED · ZERO SIGN-UP",
        "badge_es": "DUELO ONLINE ASÍNCRONO · MISMO TABLERO · SIN REGISTRO",
        "h1_en": 'ONLINE <span class="text-primary-container neon-text-glow">FOOTBALL CHALLENGE</span>',
        "h1_es": 'RETO ONLINE <span class="text-primary-container neon-text-glow">DE FÚTBOL</span>',
        "subtitle_en": (
            "Launch any of Playmaker's 12 verified modes in Online Challenge view to lock an "
            "identical puzzle seed, play your run, and send the link to friends on WhatsApp or X."
        ),
        "subtitle_es": (
            "Abre cualquiera de los 12 modos verificados de Playmaker en vista de Reto Online "
            "para fijar el mismo tablero exacto, jugar tu partida y enviar el enlace a tus amigos."
        ),
        "steps_en": [
            (
                "1. Pick Any of 12 Modes",
                "Tap any mode card below to open the game directly in Online Challenge mode with today's or a seeded puzzle.",
            ),
            (
                "2. Complete Your Run",
                "Play your board—every answer is verified against Transfermarkt and Wikidata records.",
            ),
            (
                "3. Share the Challenge Link",
                "Copy or WhatsApp your seeded challenge URL so friends face the exact same puzzle and try to beat your score.",
            ),
        ],
        "steps_es": [
            (
                "1. Elige entre los 12 Modos",
                "Pulsa cualquier tarjeta para abrir el juego directamente en modo Reto Online con un tablero fijado.",
            ),
            (
                "2. Completa tu Partida",
                "Resuelve tu tablero verificado con datos oficiales de Transfermarkt y Wikidata.",
            ),
            (
                "3. Comparte el Enlace",
                "Envía el enlace por WhatsApp o cópialo para que tus amigos jueguen exactamente el mismo reto y comparen su puntuación.",
            ),
        ],
        "faqs_en": [
            (
                "How does Playmaker Online Challenge work without accounts?",
                "Playmaker encodes the puzzle seed and your benchmark score directly into a shareable challenge URL, so friends open the exact same board in one tap.",
            ),
            (
                "Are all 12 football trivia games available for Online Challenge?",
                "Yes. Every daily mode—from Top Transfers and Lin'em Up to Player Chain, Teammates, and More or Less—supports seeded Online Challenges.",
            ),
            (
                "Do both friends need to be online at the same time?",
                "No. Online Challenge is asynchronous: you play first, share the link, and your friend can accept the challenge whenever they want.",
            ),
            (
                "Can I share Online Challenges on WhatsApp and iMessage?",
                "Yes. Every Online Challenge includes one-tap WhatsApp sharing, copy-link, and spoiler-free result cards.",
            ),
            (
                "Can friends also compete in Private Friend Leagues with Live Pick Rarity and a Trophy Shelf?",
                "Yes. Alongside 1v1 seeded links, Playmaker includes zero-sign-up Private Friend Leagues with 6-character join codes, ?league=CODE invite links, and daily or weekly standings, Live Per-Slot Pick Rarity badges and score tiers comparing each guess against live community picks, and a browser-saved Trophy Shelf with 18 Milestone Badges across 5 categories (Arcade Streak, Total Wins, Clean Sweep, Precision Master, and Mode Explorer).",
            ),
        ],
        "faqs_es": [
            (
                "¿Cómo funciona el Reto Online de Playmaker sin cuentas?",
                "Playmaker guarda la semilla exacta del tablero y tu marca de referencia en un enlace compartible para que tus amigos abran el mismo reto con un toque.",
            ),
            (
                "¿Están los 12 modos disponibles para Reto Online?",
                "Sí. Todos los modos diarios —desde Top Fichajes y Once Inicial hasta Cadena de Jugadores, Compañeros y Más o Menos— admiten Reto Online.",
            ),
            (
                "¿Tenemos que estar conectados a la vez?",
                "No. El Reto Online es asíncrono: tú completas el tablero, envías el enlace y tu amigo responde cuando quiera.",
            ),
            (
                "¿Puedo compartir el reto por WhatsApp?",
                "Sí. Todos los retos incluyen botón directo de WhatsApp, copia rápida de enlace y tarjeta de resultados sin spoilers.",
            ),
            (
                "¿Podemos competir también en Ligas Privadas de Amigos con Rareza de Elección en vivo y Vitrina de Trofeos?",
                "Sí. Además de enlaces 1v1, Playmaker ofrece Ligas Privadas de Amigos sin registro con códigos de 6 caracteres, enlaces ?league=CODE y clasificaciones diarias o semanales, Rareza de Elección en vivo por casilla con porcentajes y niveles de rareza frente a la comunidad, y una Vitrina de Trofeos guardada en el navegador con 18 insignias de hitos en 5 categorías (Racha del Arcade, Victorias Totales, Pleno Diario, Maestro de Precisión y Explorador de Modos).",
            ),
        ],
    },
    {
        "slug": "practice",
        "en_path": "/play/practice/",
        "es_path": "/es/jugar/practica/",
        "accent": "#f59e0b",
        "icon": "fitness_center",
        "name_en": "Unlimited Practice",
        "name_es": "Práctica Ilimitada",
        "title_en": "Unlimited Football Trivia Practice & Packs | Playmaker",
        "title_es": "Práctica Ilimitada de Trivia de Fútbol y Packs | Playmaker",
        "desc_en": (
            "Practice unlimited football trivia across {league_count} competitions and {total_packs} league "
            "packs—World Cup, Premier League, Champions League, Europa League & more."
        ),
        "desc_es": (
            "Practica trivia de fútbol gratis en {league_count} competiciones y {total_packs} packs: "
            "Mundial, Premier League, Champions, Europa League, LaLiga, Serie A y más."
        ),
        "badge_en": "{total_packs} VERIFIED PACKS · 5,500+ PUZZLES · UNLIMITED REPLAYS",
        "badge_es": "{total_packs} PACKS VERIFICADOS · +5.500 RETOS · PARTIDAS ILIMITADAS",
        "h1_en": 'UNLIMITED <span class="text-primary-container neon-text-glow">TRIVIA PRACTICE</span>',
        "h1_es": 'PRÁCTICA ILIMITADA <span class="text-primary-container neon-text-glow">DE TRIVIA</span>',
        "subtitle_en": (
            "Finished today's daily boards? Drill any of our {league_count} competitions across {total_packs} verified "
            "league-mode packs—instantly playable with zero wait and zero sign-up."
        ),
        "subtitle_es": (
            "¿Ya completaste los tableros diarios? Entrena en cualquiera de nuestras {league_count} "
            "competiciones y {total_packs} packs verificados de modo-liga sin esperas ni registro."
        ),
        "steps_en": [
            (
                "1. Pick Your Competition",
                "Choose World Cup, Premier League, Champions League, Europa League, La Liga, Serie A, Bundesliga, or Ligue 1 below.",
            ),
            (
                "2. Launch Any Mode Pack",
                "Jump straight into Top Transfers, Transfer Destination, Lin'em Up, Teammates, Passport FC, Anyone But, More or Less, and more.",
            ),
            (
                "3. Replay Without Waiting",
                "Cycle through dozens of verified Transfermarkt puzzles per pack without waiting for the midnight UTC reset.",
            ),
        ],
        "steps_es": [
            (
                "1. Elige tu Competición",
                "Selecciona Mundial, Premier League, Champions League, Europa League, LaLiga, Serie A, Bundesliga o Ligue 1.",
            ),
            (
                "2. Lanza Cualquier Pack de Modo",
                "Entra directo en Top Fichajes, Destino de Fichaje, Once Inicial, Compañeros, Pasaporte FC, Cualquiera Menos, Más o Menos y más.",
            ),
            (
                "3. Repite Sin Esperar",
                "Recorre decenas de retos verificados de Transfermarkt por pack sin esperar al reinicio diario UTC.",
            ),
        ],
        "faqs_en": [
            (
                "How many unlimited practice puzzles are included on Playmaker?",
                "Playmaker hosts {total_packs} curated league-mode packs spanning {league_count} major competitions and 12 game modes—thousands of Transfermarkt-verified practice boards.",
            ),
            (
                "Does Practice Mode affect my daily streak?",
                "No. League-mode practice packs are completely separate from your daily streak, so you can warm up or drill specific competitions risk-free.",
            ),
            (
                "Can I practice World Cup 2026 trivia specifically?",
                "Yes. Our World Cup hub includes 11 dedicated practice packs covering World Cup Top Transfers, Top Scorers, Lin'em Up, This & That, Player Chain, Teammates, and more.",
            ),
            (
                "Is Practice Mode free on mobile and desktop?",
                "Yes. Every practice pack is 100% free with zero paywalls, zero sign-up, and full offline-resilient browser support.",
            ),
        ],
        "faqs_es": [
            (
                "¿Cuántos retos de práctica ilimitada incluye Playmaker?",
                "Playmaker ofrece {total_packs} packs verificados distribuidos en {league_count} grandes competiciones y 12 modos de juego, con miles de tableros verificados en Transfermarkt.",
            ),
            (
                "¿Afecta el modo Práctica a mi racha diaria?",
                "No. Los packs de práctica por competición son totalmente independientes de tu racha diaria para que entrenes sin riesgo.",
            ),
            (
                "¿Puedo practicar específicamente trivia del Mundial 2026?",
                "Sí. El hub del Mundial incluye 11 packs dedicados con Top Fichajes, Máximos Goleadores, Once Inicial, Esto y Aquello, Cadena de Jugadores, Compañeros y más.",
            ),
            (
                "¿Es gratis el modo Práctica en móvil y escritorio?",
                "Sí. Todos los packs son 100% gratuitos, sin muros de pago ni registro, en móvil y escritorio.",
            ),
        ],
    },
]

PLAY_MODIFIER_ROUTES = [(c["en_path"], c["es_path"]) for c in PLAY_MODIFIER_CONFIGS]


def _render_comparison_table(
    is_es: bool, pnp_count: int, total_modes: int, league_count: int, total_packs: int
) -> str:
    if is_es:
        headers = ("Característica", "Pasa y Juega", "Reto Online", "Práctica Ilimitada")
        rows = [
            (
                "Jugadores",
                "2 jugadores (1v1 local)",
                "2+ amigos (asíncrono)",
                "1 jugador (entrenamiento)",
            ),
            (
                "Dispositivo",
                "Un mismo móvil o portátil",
                "Cada uno en su dispositivo",
                "Cualquier navegador",
            ),
            (
                "Modos Disponibles",
                f"{pnp_count} modos por turnos",
                f"Los {total_modes} modos diarios",
                f"{total_packs} packs en {league_count} ligas",
            ),
            (
                "Mismo Tablero",
                "Sí (tablero compartido)",
                "Sí (enlace con semilla)",
                "Packs temáticos por liga",
            ),
            ("Registro / Cuenta", "No (0 registro)", "No (0 registro)", "No (0 registro)"),
        ]
    else:
        headers = ("Feature", "Pass & Play", "Online Challenge", "Unlimited Practice")
        rows = [
            ("Players", "2 players (local 1v1)", "2+ friends (async)", "Solo training"),
            ("Device", "One shared phone/laptop", "Separate devices via link", "Any browser"),
            (
                "Available Modes",
                f"{pnp_count} turn-based modes",
                f"All {total_modes} daily modes",
                f"{total_packs} packs across {league_count} leagues",
            ),
            (
                "Identical Board",
                "Yes (shared live board)",
                "Yes (seeded challenge URL)",
                "Competition-scoped packs",
            ),
            ("Sign-Up Required", "None (100% free)", "None (100% free)", "None (100% free)"),
        ]
    rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{_esc(r[0])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{_esc(r[1])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{_esc(r[2])}</td>
                            <td class="py-3 pl-4 text-on-surface-variant">{_esc(r[3])}</td>
                        </tr>"""
        for r in rows
    )
    return f"""                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{_esc(headers[0])}</th>
                            <th scope="col" class="py-3 px-4 fa-accent-lime">{_esc(headers[1])}</th>
                            <th scope="col" class="py-3 px-4 fa-accent-cyan">{_esc(headers[2])}</th>
                            <th scope="col" class="py-3 pl-4 fa-accent-amber">{_esc(headers[3])}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{rows_html}
                    </tbody>
                </table>"""


def render_play_modifier_hub(hubs_mod, cfg, games, lang, date_modified=None):
    resolved_date_modified = resolve_date_modified(date_modified)
    is_es = lang == "es"
    asset_prefix = "../../../" if is_es else "../../"
    en_path = cfg["en_path"]
    es_path = cfg["es_path"]
    canonical_path = es_path if is_es else en_path
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/"
    home_href = "/es/" if is_es else "/"
    game_prefix = "/es/games/" if is_es else "/games/"

    live_games = get_live_games(games)
    pnp_en, _ = get_pass_and_play_mode_lists(live_games, lang="en")
    pnp_es, _ = get_pass_and_play_mode_lists(live_games, lang="es")
    pnp_count = len(pnp_en)
    total_modes = len(live_games)
    league_count, total_packs, packs_by_slug = hubs_mod.get_league_pack_summary()
    fmt_vars = {
        "pnp_count": pnp_count,
        "total_modes": total_modes,
        "league_count": league_count,
        "total_packs": total_packs,
        "pnp_modes_en": format_localized_list(pnp_en, lang="en"),
        "pnp_modes_es": format_localized_list(pnp_es, lang="es"),
    }

    title = cfg["title_es"] if is_es else cfg["title_en"]
    description = (cfg["desc_es"] if is_es else cfg["desc_en"]).format(**fmt_vars)
    h1_html = cfg["h1_es"] if is_es else cfg["h1_en"]
    subtitle = (cfg["subtitle_es"] if is_es else cfg["subtitle_en"]).format(**fmt_vars)
    badge = (cfg["badge_es"] if is_es else cfg["badge_en"]).format(**fmt_vars)
    name = cfg["name_es"] if is_es else cfg["name_en"]
    accent_hue = accent_hue_from_hex(cfg["accent"])
    steps = [
        (st_title.format(**fmt_vars), st_body.format(**fmt_vars))
        for st_title, st_body in (cfg["steps_es"] if is_es else cfg["steps_en"])
    ]
    faqs = [
        (q.format(**fmt_vars), a.format(**fmt_vars))
        for q, a in (cfg["faqs_es"] if is_es else cfg["faqs_en"])
    ]

    # Build primary above-the-fold playable launcher cards
    launcher_items = []
    if cfg["slug"] == "pass-and-play":
        pnp_games = [
            g for g in games if g.get("supportsPassAndPlay") or g.get("supports_pass_and_play")
        ]
        for g in pnp_games:
            gname = g.get("name_es") or g["name"] if is_es else g["name"]
            gdesc = (
                g.get("description_es") or g.get("description", "")
                if is_es
                else g.get("description", "")
            )
            href = f"{game_prefix}{g['id']}.html?mode=pass-and-play"
            launcher_items.append(
                (
                    gname,
                    gdesc,
                    href,
                    g.get("accentHex", "#39ff14"),
                    "2P LOCAL",
                    g.get("icon", "sports_soccer"),
                )
            )
        launcher_heading = (
            f"LANZA UN DUELO PASA Y JUEGA AL INSTANTE ({len(pnp_games)} MODOS)"
            if is_es
            else f"LAUNCH A PASS & PLAY 2-PLAYER MATCH INSTANTLY ({len(pnp_games)} MODES)"
        )
    elif cfg["slug"] == "online-challenge":
        for g in games:
            gname = g.get("name_es") or g["name"] if is_es else g["name"]
            gdesc = (
                g.get("description_es") or g.get("description", "")
                if is_es
                else g.get("description", "")
            )
            href = f"{game_prefix}{g['id']}.html?mode=open-challenge"
            launcher_items.append(
                (
                    gname,
                    gdesc,
                    href,
                    g.get("accentHex", "#00f0ff"),
                    "RETO 1V1" if is_es else "1V1 SEED",
                    g.get("icon", "sports_soccer"),
                )
            )
        launcher_heading = (
            f"LANZA UN RETO ONLINE CON ENLACE COMPARTIBLE ({len(games)} MODOS)"
            if is_es
            else f"LAUNCH AN ONLINE CHALLENGE LINK INSTANTLY ({len(games)} MODES)"
        )
    else:
        # Practice hub: direct 1-click launch into all competition hubs + flagship practice packs
        wc_packs = packs_by_slug.get("world-cup", 11)
        pl_packs = packs_by_slug.get("premier-league", 12)
        ucl_packs = packs_by_slug.get("champions-league", 12)
        uel_packs = packs_by_slug.get("europa-league", 11)
        ll_packs = packs_by_slug.get("la-liga", 12)
        sa_packs = packs_by_slug.get("serie-a", 12)
        bl_packs = packs_by_slug.get("bundesliga", 12)
        l1_packs = packs_by_slug.get("ligue-1", 12)
        league_cards = [
            (
                f"Mundial 2026 ({wc_packs} Packs)"
                if is_es
                else f"World Cup 2026 ({wc_packs} Packs)",
                "Top Fichajes, Goleadores, Once Inicial, Destino, Compañeros y más."
                if is_es
                else "Top Transfers, Top Scorers, Lin'em Up, Transfer Destination, Teammates & more.",
                "/es/ligas/mundial/" if is_es else "/leagues/world-cup/",
                "#f59e0b",
                f"{wc_packs} PACKS",
            ),
            (
                f"Premier League ({pl_packs} Packs)",
                f"Los {pl_packs} modos completos con datos verificados de Transfermarkt."
                if is_es
                else f"All {pl_packs} modes with verified Transfermarkt Premier League records.",
                "/es/ligas/premier-league/" if is_es else "/leagues/premier-league/",
                "#39ff14",
                f"{pl_packs} PACKS",
            ),
            (
                f"Champions League ({ucl_packs} Packs)",
                "Noches europeas, récords de traspasos, cadenas y onces históricos."
                if is_es
                else "European nights, record fees, player chains & iconic starting XIs.",
                "/es/ligas/champions-league/" if is_es else "/leagues/champions-league/",
                "#00f0ff",
                f"{ucl_packs} PACKS",
            ),
            (
                f"UEFA Europa League ({uel_packs} Packs)",
                "Sevilla, Villarreal, Roma, Frankfurt y 14 temporadas verificadas de UEL."
                if is_es
                else "Sevilla, Villarreal, Roma, Frankfurt & 14 verified UEL seasons.",
                "/es/ligas/europa-league/" if is_es else "/leagues/europa-league/",
                "#f97316",
                f"{uel_packs} PACKS",
            ),
            (
                f"LaLiga ({ll_packs} Packs)" if is_es else f"La Liga ({ll_packs} Packs)",
                "Real Madrid, Barcelona, Atlético y estrellas históricas de España."
                if is_es
                else "Real Madrid, Barcelona, Atletico & Spanish football icons.",
                "/es/ligas/la-liga/" if is_es else "/leagues/la-liga/",
                "#fb7185",
                f"{ll_packs} PACKS",
            ),
            (
                f"Serie A ({sa_packs} Packs)",
                "AC Milan, Inter, Juventus y leyendas del Calcio."
                if is_es
                else f"AC Milan, Inter, Juventus & Calcio legends across all {sa_packs} modes.",
                "/es/ligas/serie-a/" if is_es else "/leagues/serie-a/",
                "#a855f7",
                f"{sa_packs} PACKS",
            ),
            (
                f"Bundesliga ({bl_packs} Packs)",
                "Bayern Munich, Borussia Dortmund y goleadores alemanes."
                if is_es
                else "Bayern Munich, Borussia Dortmund & German top-flight records.",
                "/es/ligas/bundesliga/" if is_es else "/leagues/bundesliga/",
                "#fb7185",
                f"{bl_packs} PACKS",
            ),
            (
                f"Ligue 1 ({l1_packs} Packs)",
                "PSG, Lyon, Marsella y las estrellas de Francia."
                if is_es
                else "PSG, Lyon, Marseille & French top-flight trivia packs.",
                "/es/ligas/ligue-1/" if is_es else "/leagues/ligue-1/",
                "#06b6d4",
                f"{l1_packs} PACKS",
            ),
            (
                "Directorio de 16 Clubes" if is_es else "16 Global Club Hubs",
                "Entrena por club con fichajes récord y sellos de Pasaporte FC."
                if is_es
                else "Drill by club with Transfermarkt record fees and Passport FC stamps.",
                "/es/clubes/" if is_es else "/clubs/",
                "#39ff14",
                "16 HUBS",
            ),
            (
                "Directorio de 16 Selecciones" if is_es else "16 National Team Hubs",
                "Las 8 campeonas y 8 contendientes rumbo al Mundial 2026."
                if is_es
                else "All 8 World Cup champions plus 8 World Cup 2026 contenders.",
                "/es/selecciones/" if is_es else "/nations/",
                "#00f0ff",
                "16 HUBS",
            ),
        ]
        launcher_items.extend(league_cards)
        launcher_heading = (
            f"ELIGE UNA COMPETICIÓN PARA PRACTICAR SIN LÍMITES ({total_packs} PACKS)"
            if is_es
            else f"PICK A COMPETITION FOR UNLIMITED PRACTICE ({total_packs} PACKS)"
        )

    cards_html = "\n".join(
        f"""                <a href="{href}"{' rel="nofollow"' if "?" in href else ""} class="glass-card rounded-2xl p-4 sm:p-5 border border-white/10 hover:border-accent/50 transition-all flex flex-col justify-between gap-3 group">
                    <div class="space-y-1.5">
                        <div class="flex items-center justify-between gap-2">
                            <span class="font-mono text-[10px] uppercase tracking-widest fa-accent-{accent_hue_from_hex(col)}">{_esc(tag)}</span>
                            <span class="material-symbols-outlined text-[18px] fa-accent-{accent_hue_from_hex(col)} group-hover:translate-x-0.5 transition-transform" aria-hidden="true">{_esc(icon_name)}</span>
                        </div>
                        <h3 class="font-headline text-xl sm:text-2xl italic uppercase text-on-background group-hover:text-accent transition-colors">{_esc(gname)}</h3>
                        <p class="text-xs text-on-surface-variant leading-relaxed line-clamp-2">{_esc(gdesc)}</p>
                    </div>
                    <div class="pt-2 border-t border-white/10 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-accent">
                        <span>{"JUGAR AHORA" if is_es else "PLAY NOW"}</span>
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>
                    </div>
                </a>"""
        for gname, gdesc, href, col, tag, icon_name in (
            item if len(item) == 6 else (*item, "public") for item in launcher_items
        )
    )

    steps_html = "\n".join(
        f"""                <div class="glass-card rounded-2xl p-5 border border-white/10 space-y-2">
                    <div class="font-headline text-xl italic uppercase text-accent">{_esc(st_title)}</div>
                    <p class="text-sm text-on-surface-variant leading-relaxed">{_esc(st_body)}</p>
                </div>"""
        for st_title, st_body in steps
    )

    faq_html = "\n".join(
        f"""                <details class="glass-card rounded-xl px-4 py-1.5 group">
                    <summary class="min-h-[44px] flex items-center font-title text-sm font-bold text-on-background cursor-pointer group-open:text-accent transition-colors">{_esc(q)}</summary>
                    <div class="mt-2 pb-2.5 text-on-surface-variant text-sm leading-relaxed"><p>{_esc(a)}</p></div>
                </details>"""
        for q, a in faqs
    )

    # Cross-links to sibling modifier hubs + 2-player guide + leagues/clubs/nations
    cross_links = []
    for other in PLAY_MODIFIER_CONFIGS:
        if other["slug"] == cfg["slug"]:
            continue
        cross_links.append(
            (
                other["es_path"] if is_es else other["en_path"],
                other["name_es"] if is_es else other["name_en"],
                other["accent"],
            )
        )
    cross_links.extend(
        [
            (
                "/es/guias/trivia-futbol-2-jugadores/"
                if is_es
                else "/guides/2-player-football-trivia/",
                "Guía Completa de Trivia 2 Jugadores"
                if is_es
                else "2-Player Football Trivia Guide",
                "#a855f7",
            ),
            (
                "/es/ligas/" if is_es else "/leagues/",
                f"{league_count} Competiciones y {total_packs} Packs"
                if is_es
                else f"{league_count} Competitions & {total_packs} Packs",
                "#39ff14",
            ),
            (
                "/es/clubes/" if is_es else "/clubs/",
                "Directorio de 16 Clubes" if is_es else "16 Global Club Hubs",
                "#00f0ff",
            ),
            (
                "/es/selecciones/" if is_es else "/nations/",
                "Directorio de 16 Selecciones" if is_es else "16 National Team Hubs",
                "#f59e0b",
            ),
        ]
    )

    cross_html = "\n".join(
        f"""                <a href="{href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-{accent_hue_from_hex(col)}">{_esc(lbl)}</span>
                    <span class="material-symbols-outlined fa-accent-{accent_hue_from_hex(col)} text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>"""
        for href, lbl, col in cross_links
    )

    itemlist_id = f"{canonical_url}#itemlist"
    breadcrumb_id = f"{canonical_url}#breadcrumb"
    jsonld_obj = {
        "@context": "https://schema.org",
        "@graph": [
            build_organization_node(games=games, lang=lang),
            build_website_node(lang=lang),
            build_collection_page_node(
                canonical_url=canonical_url,
                name=title.replace(" | Playmaker", ""),
                description=description,
                lang=lang,
                date_modified=resolved_date_modified,
                itemlist_id=itemlist_id,
                breadcrumb_id=breadcrumb_id,
            ),
            build_breadcrumb_node(
                [
                    ("Inicio" if is_es else "Home", home_url),
                    (name, canonical_url),
                ],
                node_id=breadcrumb_id,
            ),
            build_item_list_node(
                name=title.replace(" | Playmaker", ""),
                items=[(item[0], f"{SITE_URL}{item[2]}") for item in launcher_items],
                node_id=itemlist_id,
            ),
            build_faq_node(faqs),
        ],
    }

    head_html = hubs_mod.render_head(
        lang,
        title,
        description,
        canonical_path,
        en_path,
        es_path,
        asset_prefix,
        jsonld_obj,
        og_type="website",
    )
    header_html = hubs_mod.render_header(lang, asset_prefix, en_path, es_path)
    footer_html = hubs_mod.render_footer(lang, asset_prefix)

    return f"""{head_html}
<body class="bg-background text-on-background font-body hub-hero-glow min-h-screen flex flex-col">
{header_html}
    <main class="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-24 sm:pt-28 pb-12 space-y-12">
        <section class="text-center max-w-3xl mx-auto space-y-3">
            <nav aria-label="{"Ruta de navegación" if is_es else "Breadcrumb"}" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{"Inicio" if is_es else "Home"}</a>
                <span aria-hidden="true" class="text-white/25">/</span>
                <span class="text-accent font-semibold">{_esc(name)}</span>
            </nav>
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full border fa-accent-badge-{accent_hue} font-mono text-[11px] uppercase tracking-widest">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">{cfg["icon"]}</span>
                <span>{badge}</span>
            </div>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{h1_html}</h1>
            <p class="font-title text-sm sm:text-base text-on-surface-variant max-w-2xl mx-auto">{_esc(subtitle)}</p>
        </section>

        <section class="space-y-4" aria-labelledby="play-launcher-heading">
            <h2 id="play-launcher-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{_esc(launcher_heading)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
{cards_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"CÓMO FUNCIONA EN 3 PASOS" if is_es else "HOW IT WORKS IN 3 STEPS"}</h2>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
{steps_html}
            </div>
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="modifier-compare-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{"COMPARATIVA DE MODOS DE JUEGO" if is_es else "PLAY MODES COMPARISON"}</h2>
                <span class="font-mono text-xs fa-accent-lime uppercase tracking-wider">{"100% GRATIS · SIN REGISTRO" if is_es else "100% FREE · ZERO SIGN-UP"}</span>
            </div>
{hubs_mod.render_scrollable_table_wrapper(_render_comparison_table(is_es, pnp_count, total_modes, league_count, total_packs), "modifier-compare-heading")}
        </section>

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS"}</h2>
            <div class="space-y-4">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{"MÁS MODOS Y DIRECTORIOS DE PLAYMAKER" if is_es else "MORE PLAYMAKER MODES & DIRECTORIES"}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{cross_html}
            </div>
        </section>
    </main>
{footer_html}
"""


def generate_all_play_modifier_hubs(hubs_mod, root_dir, games, date_modified=None):
    """Generates all 6 bilingual playable modifier hubs (3 EN + 3 ES)."""
    resolved_date = resolve_date_modified(date_modified)
    written = []
    for cfg in PLAY_MODIFIER_CONFIGS:
        written.append(
            hubs_mod.write_manifest_page(
                root_dir,
                cfg["en_path"],
                lambda dm, _c=cfg: render_play_modifier_hub(
                    hubs_mod, _c, games, "en", date_modified=dm
                ),
                build_date=resolved_date,
            )
        )
        written.append(
            hubs_mod.write_manifest_page(
                root_dir,
                cfg["es_path"],
                lambda dm, _c=cfg: render_play_modifier_hub(
                    hubs_mod, _c, games, "es", date_modified=dm
                ),
                build_date=resolved_date,
            )
        )
    return written

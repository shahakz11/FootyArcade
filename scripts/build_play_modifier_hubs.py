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
from scripts.i18n_locale import (
    get_game_locale_field,
    get_locale_config,
    get_locale_route,
)
from scripts.jsonld_graph import (
    SITE_URL,
    build_collection_page_graph,
    resolve_date_modified,
)


def _esc(val):
    return html_lib.escape(str(val), quote=True)


PLAY_MODIFIER_CONFIGS = [
    {
        "slug": "pass-and-play",
        "slug_by_locale": {
            "en": "pass-and-play",
            "es": "pasa-y-juega",
            "pt": "passa-e-joga",
        },
        "en_path": f"{get_locale_route('en', 'play', '/play')}/pass-and-play/",
        "es_path": f"{get_locale_route('es', 'play', '/es/jugar')}/pasa-y-juega/",
        "pt_path": f"{get_locale_route('pt', 'play', '/pt/jogar')}/passa-e-joga/",
        "accent": "#10b981",
        "icon": "group",
        "name_en": "Pass & Play (2-Player)",
        "name_es": "Pasa y Juega (2 Jugadores)",
        "name_pt": "Passa e Joga (2 Jogadores)",
        "title_en": "2-Player Football Trivia: Pass & Play Mode | Playmaker",
        "title_es": "Trivia de Fútbol 2 Jugadores: Pasa y Juega | Playmaker",
        "title_pt": "Trivia de Futebol 2 Jogadores: Passa e Joga | Playmaker",
        "desc_en": (
            "Play free 2-player football trivia on one phone or laptop with Pass & Play. "
            "Turn-based lives, optional shot clock, {pnp_count} Pass & Play modes, and zero sign-up."
        ),
        "desc_es": (
            "Juega trivia de fútbol para 2 jugadores en un mismo móvil o portátil con Pasa y "
            "Juega. Turnos alternos, vidas, {pnp_count} modos de pasar y jugar y cero registro."
        ),
        "desc_pt": (
            "Jogue trivia de futebol para 2 jogadores no mesmo celular ou notebook com Passa e "
            "Joga. Turnos alternados, vidas, {pnp_count} modos de duelo local e sem cadastro."
        ),
        "badge_en": "2-PLAYER LOCAL DUEL · ONE DEVICE · ZERO SIGN-UP",
        "badge_es": "DUELO LOCAL 2 JUGADORES · UN DISPOSITIVO · SIN REGISTRO",
        "badge_pt": "DUELO LOCAL 2 JOGADORES · UM DISPOSITIVO · SEM CADASTRO",
        "h1_en": 'PASS &amp; PLAY <span class="text-primary-container neon-text-glow">2-PLAYER TRIVIA</span>',
        "h1_es": 'PASA Y JUEGA <span class="text-primary-container neon-text-glow">TRIVIA 2 JUGADORES</span>',
        "h1_pt": 'PASSA E JOGA <span class="text-primary-container neon-text-glow">TRIVIA 2 JOGADORES</span>',
        "subtitle_en": (
            "Pick any of the {pnp_count} Pass & Play turn-based football trivia boards below to launch a local "
            "1v1 match immediately—complete with shared board ownership, lives, and series tracking."
        ),
        "subtitle_es": (
            "Elige cualquiera de los {pnp_count} modos de pasar y jugar por turnos para lanzar un duelo 1v1 al "
            "instante en el mismo dispositivo, con vidas, marcador de serie y cero registro."
        ),
        "subtitle_pt": (
            "Escolha qualquer um dos {pnp_count} modos de Passa e Joga por turnos abaixo para iniciar um duelo "
            "1v1 na hora no mesmo aparelho, com vidas, placar da série e sem cadastro."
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
        "steps_pt": [
            (
                "1. Escolha um Tabuleiro",
                "Selecione qualquer um dos {pnp_count} modos de Passa e Joga: {pnp_modes_pt}.",
            ),
            (
                "2. Defina Nomes e Relógio",
                "Informe os nomes do Jogador 1 e do Jogador 2 e ative, se quiser, um cronômetro por turno de 15s, 30s ou 45s.",
            ),
            (
                "3. Alterne Turnos e Revanche",
                "Cada jogador alterna palpites no mesmo tabuleiro verificado do Transfermarkt, com revanche imediata em um novo desafio.",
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
        "faqs_pt": [
            (
                "Quais jogos do Playmaker aceitam Passa e Joga para 2 jogadores?",
                "Todos os {pnp_count} modos de Passa e Joga aceitam duelos por turnos em um só aparelho: {pnp_modes_pt}.",
            ),
            (
                "É preciso criar conta ou baixar aplicativo?",
                "Não. O Passa e Joga funciona 100% grátis direto no navegador do celular ou computador, sem cadastro e com revanche instantânea.",
            ),
            (
                "Podemos jogar com pacotes da Premier League, Champions League ou Copa do Mundo?",
                "Sim. Na tela de configuração ou revanche você pode alternar entre o desafio diário e qualquer pacote de competição.",
            ),
            (
                "Como são decididos os empates no Passa e Joga?",
                "Em caso de empate na pontuação, o Playmaker desempata primeiro pelas vidas restantes e depois pelo menor número de dicas usadas.",
            ),
        ],
    },
    {
        "slug": "online-challenge",
        "slug_by_locale": {
            "en": "online-challenge",
            "es": "reto-online",
            "pt": "desafio-online",
        },
        "en_path": f"{get_locale_route('en', 'play', '/play')}/online-challenge/",
        "es_path": f"{get_locale_route('es', 'play', '/es/jugar')}/reto-online/",
        "pt_path": f"{get_locale_route('pt', 'play', '/pt/jogar')}/desafio-online/",
        "accent": "#0ea5e9",
        "icon": "swords",
        "name_en": "Online Challenge",
        "name_es": "Reto Online",
        "name_pt": "Desafio Online",
        "title_en": "Online Football Trivia Challenge With Friends | Playmaker",
        "title_es": "Reto Online de Trivia de Fútbol con Amigos | Playmaker",
        "title_pt": "Desafio Online de Trivia de Futebol com Amigos | Playmaker",
        "desc_en": (
            "Challenge friends online on the exact same football trivia puzzle seed. "
            "Pick any of 13 free modes, send a 1-tap link, and compare scores."
        ),
        "desc_es": (
            "Reta a tus amigos online en el mismo tablero exacto de trivia de fútbol. "
            "Elige entre 12 modos gratis, comparte un enlace y compara puntuaciones."
        ),
        "desc_pt": (
            "Desafie seus amigos online no mesmo tabuleiro exato de trivia de futebol. "
            "Escolha entre 12 modos grátis, envie um link e compare pontuações."
        ),
        "badge_en": "ASYNC ONLINE 1V1 · IDENTICAL PUZZLE SEED · ZERO SIGN-UP",
        "badge_es": "DUELO ONLINE ASÍNCRONO · MISMO TABLERO · SIN REGISTRO",
        "badge_pt": "DUELO ONLINE ASSÍNCRONO · MESMO TABULEIRO · SEM CADASTRO",
        "h1_en": 'ONLINE <span class="text-primary-container neon-text-glow">FOOTBALL CHALLENGE</span>',
        "h1_es": 'RETO ONLINE <span class="text-primary-container neon-text-glow">DE FÚTBOL</span>',
        "h1_pt": 'DESAFIO ONLINE <span class="text-primary-container neon-text-glow">DE FUTEBOL</span>',
        "subtitle_en": (
            "Launch any of Playmaker's 12 verified modes in Online Challenge view to lock an "
            "identical puzzle seed, play your run, and send the link to friends on WhatsApp or X."
        ),
        "subtitle_es": (
            "Abre cualquiera de los 13 modos verificados de Playmaker en vista de Reto Online "
            "para fijar el mismo tablero exacto, jugar tu partida y enviar el enlace a tus amigos."
        ),
        "subtitle_pt": (
            "Abra qualquer um dos 12 modos verificados do Playmaker no Desafio Online para travar "
            "a mesma semente de desafio, jogar sua partida e enviar o link no WhatsApp."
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
                "1. Elige entre los 13 Modos",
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
        "steps_pt": [
            (
                "1. Escolha entre os 12 Modos",
                "Toque em qualquer cartão abaixo para abrir o jogo direto no Desafio Online com um tabuleiro fixo.",
            ),
            (
                "2. Complete sua Partida",
                "Resolva o tabuleiro com respostas verificadas em registros do Transfermarkt e Wikidata.",
            ),
            (
                "3. Compartilhe o Link",
                "Envie o link pelo WhatsApp ou copie a URL para seus amigos jogarem o mesmo desafio e compararem a pontuação.",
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
                "¿Están los 13 modos disponibles para Reto Online?",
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
        "faqs_pt": [
            (
                "Como funciona o Desafio Online do Playmaker sem cadastro?",
                "O Playmaker codifica a semente exata do tabuleiro e sua pontuação de referência em um link compartilhável para seus amigos abrirem o mesmo desafio com um toque.",
            ),
            (
                "Todos os 12 jogos de futebol estão disponíveis no Desafio Online?",
                "Sim. Todos os modos diários — de Top Transferências e Escalação até Cadeia de Jogadores, Companheiros e Mais ou Menos — aceitam Desafio Online.",
            ),
            (
                "Os dois amigos precisam estar online ao mesmo tempo?",
                "Não. O Desafio Online é assíncrono: você joga primeiro, envia o link e seu amigo responde quando puder.",
            ),
            (
                "Posso compartilhar o Desafio Online no WhatsApp?",
                "Sim. Todo Desafio Online inclui compartilhamento em um toque no WhatsApp, cópia rápida de link e resumo sem spoilers.",
            ),
            (
                "Também é possível competir em Ligas Privadas de Amigos?",
                "Sim. Além dos links 1v1, o Playmaker inclui Ligas Privadas sem cadastro com código de 6 caracteres, classificação diária ou semanal, raridade de escolhas ao vivo e galeria de 18 troféus salva no navegador.",
            ),
        ],
    },
    {
        "slug": "practice",
        "slug_by_locale": {
            "en": "practice",
            "es": "practica",
            "pt": "pratica",
        },
        "en_path": f"{get_locale_route('en', 'play', '/play')}/practice/",
        "es_path": f"{get_locale_route('es', 'play', '/es/jugar')}/practica/",
        "pt_path": f"{get_locale_route('pt', 'play', '/pt/jogar')}/pratica/",
        "accent": "#f59e0b",
        "icon": "fitness_center",
        "name_en": "Unlimited Practice",
        "name_es": "Práctica Ilimitada",
        "name_pt": "Prática Ilimitada",
        "title_en": "Unlimited Football Trivia Practice & Packs | Playmaker",
        "title_es": "Práctica Ilimitada de Trivia de Fútbol y Packs | Playmaker",
        "title_pt": "Prática Ilimitada de Trivia de Futebol e Pacotes | Playmaker",
        "desc_en": (
            "Practice unlimited football trivia across {league_count} competitions and {total_packs} league "
            "packs—World Cup, Premier League, Champions League, Europa League & more."
        ),
        "desc_es": (
            "Practica trivia de fútbol gratis en {league_count} competiciones y {total_packs} packs: "
            "Mundial, Premier League, Champions, Europa League, LaLiga, Serie A y más."
        ),
        "desc_pt": (
            "Pratique trivia de futebol grátis em {league_count} competições e {total_packs} pacotes: "
            "Copa do Mundo, Premier League, Champions League, Europa League, LaLiga, Serie A e mais."
        ),
        "badge_en": "{total_packs} VERIFIED PACKS · 5,500+ PUZZLES · UNLIMITED REPLAYS",
        "badge_es": "{total_packs} PACKS VERIFICADOS · +5.500 RETOS · PARTIDAS ILIMITADAS",
        "badge_pt": "{total_packs} PACOTES VERIFICADOS · +5.500 DESAFIOS · PARTIDAS ILIMITADAS",
        "h1_en": 'UNLIMITED <span class="text-primary-container neon-text-glow">TRIVIA PRACTICE</span>',
        "h1_es": 'PRÁCTICA ILIMITADA <span class="text-primary-container neon-text-glow">DE TRIVIA</span>',
        "h1_pt": 'PRÁTICA ILIMITADA <span class="text-primary-container neon-text-glow">DE TRIVIA</span>',
        "subtitle_en": (
            "Finished today's daily boards? Drill any of our {league_count} competitions across {total_packs} verified "
            "league-mode packs—instantly playable with zero wait and zero sign-up."
        ),
        "subtitle_es": (
            "¿Ya completaste los tableros diarios? Entrena en cualquiera de nuestras {league_count} "
            "competiciones y {total_packs} packs verificados de modo-liga sin esperas ni registro."
        ),
        "subtitle_pt": (
            "Já concluiu os desafios diários de hoje? Treine em qualquer uma das nossas {league_count} "
            "competições e {total_packs} pacotes verificados sem esperar a virada do dia e sem cadastro."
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
        "steps_pt": [
            (
                "1. Escolha sua Competição",
                "Selecione Copa do Mundo, Premier League, Champions League, Europa League, LaLiga, Serie A, Bundesliga ou Ligue 1.",
            ),
            (
                "2. Abra Qualquer Pacote",
                "Entre direto em Top Transferências, Destino da Transferência, Escalação, Companheiros, Passaporte FC, Qualquer Um Menos e Mais ou Menos.",
            ),
            (
                "3. Jogue Sem Esperar",
                "Explore dezenas de tabuleiros verificados do Transfermarkt por pacote sem precisar esperar o reinício diário às 00:00 UTC.",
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
        "faqs_pt": [
            (
                "Quantos desafios de prática ilimitada o Playmaker oferece?",
                "O Playmaker reúne {total_packs} pacotes verificados em {league_count} grandes competições e 12 modos de jogo, com milhares de tabuleiros baseados no Transfermarkt.",
            ),
            (
                "O modo Prática afeta minha sequência diária?",
                "Não. Os pacotes de prática por liga são totalmente separados da sua sequência diária para você treinar sem risco.",
            ),
            (
                "Posso treinar especificamente trivia da Copa do Mundo 2026?",
                "Sim. Os pacotes da Copa do Mundo reúnem 11 modos dedicados com Top Transferências, Artilheiros, Escalação, Isso e Aquilo, Cadeia de Jogadores e Companheiros.",
            ),
            (
                "O modo Prática é grátis no celular e no computador?",
                "Sim. Todos os pacotes são 100% gratuitos, sem cadastro e funcionam direto no navegador.",
            ),
        ],
    },
]

CUSTOM_STUDIO_EN_PATH = "/play/create/"
CUSTOM_STUDIO_ES_PATH = "/es/jugar/crear/"
CUSTOM_STUDIO_PT_PATH = "/pt/jogar/criar/"

PLAY_MODIFIER_ROUTES = [
    *[(c["en_path"], c["es_path"]) for c in PLAY_MODIFIER_CONFIGS],
    (CUSTOM_STUDIO_EN_PATH, CUSTOM_STUDIO_ES_PATH),
]
PLAY_MODIFIER_TRILINGUAL_ROUTES = [
    *[(c["en_path"], c["es_path"], c["pt_path"]) for c in PLAY_MODIFIER_CONFIGS],
    (CUSTOM_STUDIO_EN_PATH, CUSTOM_STUDIO_ES_PATH, CUSTOM_STUDIO_PT_PATH),
]


def _render_comparison_table(
    lang: str, pnp_count: int, total_modes: int, league_count: int, total_packs: int
) -> str:
    if lang == "pt":
        headers = (
            "Recurso",
            "Passa e Joga",
            "Sala 1v1 ao Vivo",
            "Desafio Online",
            "Prática Ilimitada",
        )
        rows = [
            (
                "Jogadores",
                "2 jogadores (1v1 local)",
                "2 amigos (1v1 ao vivo)",
                "2+ amigos (assíncrono)",
                "1 jogador (treino)",
            ),
            (
                "Dispositivo",
                "Mesmo celular ou notebook",
                "Cada um no seu (código)",
                "Cada um no seu aparelho",
                "Qualquer navegador",
            ),
            (
                "Modos Disponíveis",
                f"{pnp_count} modos por turnos",
                f"{pnp_count} modos por turnos",
                f"Todos os {total_modes} modos diários",
                f"{total_packs} pacotes em {league_count} ligas",
            ),
            (
                "Mesmo Tabuleiro",
                "Sim (tabuleiro compartilhado)",
                "Sim (turnos sincronizados)",
                "Sim (link com semente fixa)",
                "Pacotes temáticos por liga",
            ),
            (
                "Cadastro / Conta",
                "Não (100% grátis)",
                "Não (código de 6 dígitos)",
                "Não (100% grátis)",
                "Não (100% grátis)",
            ),
        ]
    elif lang == "es":
        headers = (
            "Característica",
            "Pasa y Juega",
            "Sala 1v1 en Vivo",
            "Reto Online",
            "Práctica Ilimitada",
        )
        rows = [
            (
                "Jugadores",
                "2 jugadores (1v1 local)",
                "2 amigos (1v1 en vivo)",
                "2+ amigos (asíncrono)",
                "1 jugador (entrenamiento)",
            ),
            (
                "Dispositivo",
                "Un mismo móvil o portátil",
                "Cada uno en el suyo (código)",
                "Cada uno en su dispositivo",
                "Cualquier navegador",
            ),
            (
                "Modos Disponibles",
                f"{pnp_count} modos por turnos",
                f"{pnp_count} modos por turnos",
                f"Los {total_modes} modos diarios",
                f"{total_packs} packs en {league_count} ligas",
            ),
            (
                "Mismo Tablero",
                "Sí (tablero compartido)",
                "Sí (turnos sincronizados)",
                "Sí (enlace con semilla)",
                "Packs temáticos por liga",
            ),
            (
                "Registro / Cuenta",
                "No (0 registro)",
                "No (código de 6 caracteres)",
                "No (0 registro)",
                "No (0 registro)",
            ),
        ]
    else:
        headers = (
            "Feature",
            "Pass & Play",
            "Live 1v1 Room",
            "Online Challenge",
            "Unlimited Practice",
        )
        rows = [
            (
                "Players",
                "2 players (local 1v1)",
                "2 friends (live remote 1v1)",
                "2+ friends (async)",
                "Solo training",
            ),
            (
                "Device",
                "One shared phone/laptop",
                "Separate devices via code",
                "Separate devices via link",
                "Any browser",
            ),
            (
                "Available Modes",
                f"{pnp_count} turn-based modes",
                f"{pnp_count} turn-based modes",
                f"All {total_modes} daily modes",
                f"{total_packs} packs across {league_count} leagues",
            ),
            (
                "Identical Board",
                "Yes (shared live board)",
                "Yes (synced live turns)",
                "Yes (seeded challenge URL)",
                "Competition-scoped packs",
            ),
            (
                "Sign-Up Required",
                "None (100% free)",
                "None (6-char invite code)",
                "None (100% free)",
                "None (100% free)",
            ),
        ]
    rows_html = "\n".join(
        f"""                        <tr class="hover:bg-white/5 transition-colors">
                            <td class="py-3 pr-4 font-bold text-on-background whitespace-nowrap">{_esc(r[0])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{_esc(r[1])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{_esc(r[2])}</td>
                            <td class="py-3 px-4 text-on-surface-variant">{_esc(r[3])}</td>
                            <td class="py-3 pl-4 text-on-surface-variant">{_esc(r[4])}</td>
                        </tr>"""
        for r in rows
    )
    return f"""                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="border-b border-white/10 font-mono text-[11px] uppercase tracking-wider text-on-surface-variant">
                            <th scope="col" class="py-3 pr-4">{_esc(headers[0])}</th>
                            <th scope="col" class="py-3 px-4 fa-accent-lime">{_esc(headers[1])}</th>
                            <th scope="col" class="py-3 px-4 fa-accent-violet">{_esc(headers[2])}</th>
                            <th scope="col" class="py-3 px-4 fa-accent-cyan">{_esc(headers[3])}</th>
                            <th scope="col" class="py-3 pl-4 fa-accent-amber">{_esc(headers[4])}</th>
                        </tr>
                    </thead>
                    <tbody class="divide-y divide-white/5 text-sm">
{rows_html}
                    </tbody>
                </table>"""


LIVE_ROOM_GAS_URL = "https://script.google.com/macros/s/AKfycbxEG3jA0QduSlh3ZmMR-98lTK1i4AbO-FgmFpymlJTof_8DZpZdmODSto0Q4NTyX7_7OA/exec"


def _render_live_1v1_entry_bar(cfg: dict, code: str, game_prefix: str, live_mode_count: int) -> str:
    if cfg["slug"] not in ("pass-and-play", "online-challenge"):
        return ""
    is_es = code == "es"
    is_pt = code == "pt"
    is_pnp = cfg["slug"] == "pass-and-play"
    pnp_cfg = PLAY_MODIFIER_CONFIGS[0]
    oc_cfg = PLAY_MODIFIER_CONFIGS[1]
    pnp_href = pnp_cfg[f"{code}_path"]
    oc_href = oc_cfg[f"{code}_path"]

    if is_pt:
        tab_local = "Passa e Joga Local"
        tab_live = "Sala 1v1 ao Vivo"
        tab_async = "Desafio Assíncrono"
        live_pill = "AO VIVO"
        join_title = "ENTRAR EM UMA SALA 1V1 COM CÓDIGO"
        join_sub = "Tem um código de convite de 6 caracteres de um amigo? Digite abaixo para entrar na hora."
        join_placeholder = "K7M-4PX"
        join_btn = "Entrar na Sala"
        joining_btn = "Buscando..."
        invalid_msg = "Digite um código válido de 6 caracteres (ex: K7M-4PX)."
        not_found_msg = "Sala não encontrada ou expirada. Confira o código."
        net_err_msg = "Erro de rede ao buscar a sala. Tente novamente."
        live_heading = f"CRIE UMA SALA 1V1 AO VIVO EM QUALQUER MODO ({live_mode_count} MODOS)"
        live_tag = "1V1 AO VIVO"
    elif is_es:
        tab_local = "Pasa y Juega Local"
        tab_live = "Sala 1v1 en Vivo"
        tab_async = "Reto Asíncrono"
        live_pill = "EN VIVO"
        join_title = "UNIRSE A UNA SALA 1V1 CON CÓDIGO"
        join_sub = "¿Tienes un código de invitación de 6 caracteres? Introdúcelo aquí para unirte al instante."
        join_placeholder = "K7M-4PX"
        join_btn = "Unirse"
        joining_btn = "Buscando..."
        invalid_msg = "Introduce un código válido de 6 caracteres (ej. K7M-4PX)."
        not_found_msg = "Sala no encontrada o expirada. Revisa el código."
        net_err_msg = "Error de red al buscar la sala. Inténtalo de nuevo."
        live_heading = f"CREA UNA SALA 1V1 EN VIVO AL INSTANTE ({live_mode_count} MODOS)"
        live_tag = "1V1 EN VIVO"
    else:
        tab_local = "Local Pass & Play"
        tab_live = "Live 1v1 Room"
        tab_async = "Async Challenge"
        live_pill = "LIVE"
        join_title = "JOIN A LIVE 1V1 ROOM BY CODE"
        join_sub = "Got a 6-character invite code from a friend? Enter it below to jump straight into their room."
        join_placeholder = "K7M-4PX"
        join_btn = "Join Room"
        joining_btn = "Finding..."
        invalid_msg = "Enter a valid 6-character room code (e.g. K7M-4PX)."
        not_found_msg = "Room not found or expired. Double-check the code."
        net_err_msg = "Network error looking up room. Please try again."
        live_heading = f"CREATE A LIVE 1V1 ROOM INSTANTLY ({live_mode_count} MODES)"
        live_tag = "LIVE 1V1"

    active_cls = "bg-accent/20 text-accent border-accent/60 shadow-sm"
    idle_cls = "bg-white/5 text-on-surface-variant border-white/10 hover:border-white/25 hover:text-on-background"

    local_tab_html = (
        f'<button type="button" id="fa-hub-tab-local" data-hub-tab="default" aria-pressed="true" class="min-h-[44px] px-4 py-2 rounded-xl border font-title text-xs sm:text-sm font-bold transition-all cursor-pointer {active_cls}">{_esc(tab_local)}</button>'
        if is_pnp
        else f'<a href="{pnp_href}" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl border font-title text-xs sm:text-sm font-bold transition-all {idle_cls}">{_esc(tab_local)}</a>'
    )
    live_tab_html = (
        f'<button type="button" id="fa-hub-tab-live" data-hub-tab="live" aria-pressed="false" class="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-xl border font-title text-xs sm:text-sm font-bold transition-all cursor-pointer {idle_cls}">'
        f'<span class="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" aria-hidden="true"></span>'
        f"<span>{_esc(tab_live)}</span>"
        f'<span class="font-mono text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">{_esc(live_pill)}</span>'
        f"</button>"
    )
    async_tab_html = (
        f'<button type="button" id="fa-hub-tab-async" data-hub-tab="default" aria-pressed="true" class="min-h-[44px] px-4 py-2 rounded-xl border font-title text-xs sm:text-sm font-bold transition-all cursor-pointer {active_cls}">{_esc(tab_async)}</button>'
        if not is_pnp
        else f'<a href="{oc_href}" class="inline-flex items-center justify-center min-h-[44px] px-4 py-2 rounded-xl border font-title text-xs sm:text-sm font-bold transition-all {idle_cls}">{_esc(tab_async)}</a>'
    )

    create_href = (
        "/es/jugar/crear/" if is_es else ("/pt/jogar/criar/" if is_pt else "/play/create/")
    )
    create_label = (
        "🧩 Crear Reto" if is_es else ("🧩 Criar Desafio" if is_pt else "🧩 Create Puzzle")
    )
    create_tab_html = f'<a href="{create_href}" class="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl border font-title text-xs sm:text-sm font-bold transition-all {idle_cls}">{_esc(create_label)}</a>'

    return f"""        <section class="max-w-4xl mx-auto space-y-4" aria-label="{_esc(tab_live)}">
            <div class="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Play mode switcher">
                {local_tab_html}
                {live_tab_html}
                {async_tab_html}
                {create_tab_html}
            </div>
            <div id="fa-hub-live-join-card" class="glass-card rounded-2xl p-4 sm:p-5 border border-emerald-500/30 flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div class="space-y-1">
                    <div class="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-emerald-400">
                        <span class="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true"></span>
                        <span>{_esc(join_title)}</span>
                    </div>
                    <p class="text-xs sm:text-sm text-on-surface-variant">{_esc(join_sub)}</p>
                </div>
                <form id="fa-hub-live-join-form" class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                    <input id="fa-hub-live-code-input" type="text" maxlength="7" autocomplete="off" spellcheck="false" inputmode="text" placeholder="{_esc(join_placeholder)}" aria-label="{_esc(join_title)}" class="min-h-[44px] w-full sm:w-40 px-3.5 py-2 rounded-xl bg-surface-container-highest/80 border border-white/15 text-on-background font-mono text-sm uppercase tracking-widest text-center focus:outline-none focus:border-emerald-400" />
                    <button type="submit" id="fa-hub-live-join-btn" class="min-h-[44px] px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-title text-xs sm:text-sm font-extrabold uppercase tracking-wider transition-colors cursor-pointer whitespace-nowrap">{_esc(join_btn)}</button>
                </form>
            </div>
            <p id="fa-hub-live-join-err" class="hidden text-center text-xs font-semibold text-rose-400" role="alert"></p>
        </section>
        <script>
        (function () {{
            var GAS_URL = "{LIVE_ROOM_GAS_URL}";
            var GAME_PREFIX = "{_esc(game_prefix)}";
            var LIVE_HEADING = "{_esc(live_heading)}";
            var LIVE_TAG = "{_esc(live_tag)}";
            var JOIN_LABEL = "{_esc(join_btn)}";
            var JOINING_LABEL = "{_esc(joining_btn)}";
            var INVALID_MSG = "{_esc(invalid_msg)}";
            var NOT_FOUND_MSG = "{_esc(not_found_msg)}";
            var NET_ERR_MSG = "{_esc(net_err_msg)}";
            var ACTIVE_CLS = "{active_cls}".split(" ");
            var IDLE_CLS = "{idle_cls}".split(" ");

            function initLiveEntryBar() {{
                var defaultBtn = document.querySelector('[data-hub-tab="default"]');
                var liveBtn = document.getElementById("fa-hub-tab-live");
                var headingEl = document.getElementById("play-launcher-heading");
                var defaultHeading = headingEl ? headingEl.textContent : "";

                function setBtnStyle(btn, active) {{
                    if (!btn) return;
                    btn.setAttribute("aria-pressed", active ? "true" : "false");
                    (active ? IDLE_CLS : ACTIVE_CLS).forEach(function (c) {{ if (c) btn.classList.remove(c); }});
                    (active ? ACTIVE_CLS : IDLE_CLS).forEach(function (c) {{ if (c) btn.classList.add(c); }});
                }}

                function setTab(mode) {{
                    var isLive = mode === "live";
                    setBtnStyle(defaultBtn, !isLive);
                    setBtnStyle(liveBtn, isLive);
                    if (headingEl) headingEl.textContent = isLive ? LIVE_HEADING : defaultHeading;
                    document.querySelectorAll('a[data-play-card="1"]').forEach(function (card) {{
                        var liveHref = card.getAttribute("data-live-href");
                        var defaultHref = card.getAttribute("data-default-href");
                        if (isLive && !liveHref) {{
                            card.classList.add("hidden");
                            card.hidden = true;
                            card.setAttribute("aria-hidden", "true");
                            return;
                        }}
                        card.classList.remove("hidden");
                        card.hidden = false;
                        card.removeAttribute("aria-hidden");
                        var targetHref = isLive ? liveHref : defaultHref;
                        if (targetHref) card.setAttribute("href", targetHref);
                        var tagEl = card.querySelector("[data-play-card-tag]");
                        if (tagEl) tagEl.textContent = isLive ? LIVE_TAG : (card.getAttribute("data-default-tag") || tagEl.textContent);
                    }});
                }}

                if (defaultBtn) defaultBtn.addEventListener("click", function () {{ setTab("default"); }});
                if (liveBtn) liveBtn.addEventListener("click", function () {{ setTab("live"); }});
                try {{
                    var params = new URLSearchParams(window.location.search || "");
                    if (params.get("tab") === "live") setTab("live");
                }} catch (_) {{}}

                var form = document.getElementById("fa-hub-live-join-form");
                var input = document.getElementById("fa-hub-live-code-input");
                var submitBtn = document.getElementById("fa-hub-live-join-btn");
                var errEl = document.getElementById("fa-hub-live-join-err");
                if (form && input) {{
                    form.addEventListener("submit", function (e) {{
                        e.preventDefault();
                        var raw = String(input.value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
                        if (errEl) {{ errEl.classList.add("hidden"); errEl.textContent = ""; }}
                        if (!/^[A-Z0-9]{{6}}$/.test(raw)) {{
                            if (errEl) {{ errEl.textContent = INVALID_MSG; errEl.classList.remove("hidden"); }}
                            return;
                        }}
                        if (submitBtn) {{ submitBtn.disabled = true; submitBtn.textContent = JOINING_LABEL; }}
                        fetch(GAS_URL + "?action=get_live_room&code=" + encodeURIComponent(raw), {{ method: "GET", mode: "cors", credentials: "omit" }})
                            .then(function (res) {{ return res.json(); }})
                            .then(function (data) {{
                                if (data && data.status === "success" && data.room && data.room.gameId) {{
                                    window.location.assign(GAME_PREFIX + encodeURIComponent(data.room.gameId) + ".html?room=" + encodeURIComponent(raw));
                                    return;
                                }}
                                if (errEl) {{ errEl.textContent = NOT_FOUND_MSG; errEl.classList.remove("hidden"); }}
                            }})
                            .catch(function () {{
                                if (errEl) {{ errEl.textContent = NET_ERR_MSG; errEl.classList.remove("hidden"); }}
                            }})
                            .finally(function () {{
                                if (submitBtn) {{ submitBtn.disabled = false; submitBtn.textContent = JOIN_LABEL; }}
                            }});
                    }});
                }}
            }}

            if (document.readyState === "loading") {{
                document.addEventListener("DOMContentLoaded", initLiveEntryBar);
            }} else {{
                initLiveEntryBar();
            }}
        }})();
        </script>"""


def render_play_modifier_hub(hubs_mod, cfg, games, lang, date_modified=None):
    resolved_date_modified = resolve_date_modified(date_modified)
    locale_cfg = get_locale_config(lang)
    code = locale_cfg["code"]
    is_es = code == "es"
    is_pt = code == "pt"
    asset_prefix = "../" * (int(locale_cfg.get("assetDepth", 1)) + 1)
    en_path = cfg["en_path"]
    es_path = cfg["es_path"]
    pt_path = cfg["pt_path"]
    canonical_path = pt_path if is_pt else (es_path if is_es else en_path)
    canonical_url = f"{SITE_URL}{canonical_path}"
    url_prefix = locale_cfg.get("urlPrefix", "")
    home_href = f"{url_prefix}/" if url_prefix else "/"
    home_url = f"{SITE_URL}{home_href}"
    game_prefix = f"{get_locale_route(code, 'games', f'{url_prefix}/games')}/"

    live_games = get_live_games(games)
    pnp_en, _ = get_pass_and_play_mode_lists(live_games, lang="en")
    pnp_es, _ = get_pass_and_play_mode_lists(live_games, lang="es")
    pnp_pt, _ = get_pass_and_play_mode_lists(live_games, lang="pt")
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
        "pnp_modes_pt": format_localized_list(pnp_pt, lang="pt"),
    }

    title = cfg[f"title_{code}"]
    description = cfg[f"desc_{code}"].format(**fmt_vars)
    h1_html = cfg[f"h1_{code}"]
    subtitle = cfg[f"subtitle_{code}"].format(**fmt_vars)
    badge = cfg[f"badge_{code}"].format(**fmt_vars)
    name = cfg[f"name_{code}"]
    accent_hue = accent_hue_from_hex(cfg["accent"])
    steps = [
        (st_title.format(**fmt_vars), st_body.format(**fmt_vars))
        for st_title, st_body in cfg[f"steps_{code}"]
    ]
    faqs = [(q.format(**fmt_vars), a.format(**fmt_vars)) for q, a in cfg[f"faqs_{code}"]]

    # Build primary above-the-fold playable launcher cards
    launcher_items = []
    if cfg["slug"] == "pass-and-play":
        pnp_games = [
            g for g in games if g.get("supportsPassAndPlay") or g.get("supports_pass_and_play")
        ]
        for g in pnp_games:
            gname = get_game_locale_field(g, "name", code)
            gdesc = get_game_locale_field(g, "description", code)
            href = f"{game_prefix}{g['id']}.html?mode=pass-and-play"
            launcher_items.append(
                (
                    gname,
                    gdesc,
                    href,
                    g.get("accentHex", "#10b981"),
                    "2J LOCAL" if is_pt else "2P LOCAL",
                    g.get("icon", "sports_soccer"),
                    True,
                )
            )
        launcher_heading = (
            f"INICIE UM DUELO PASSA E JOGA NA HORA ({len(pnp_games)} MODOS)"
            if is_pt
            else (
                f"LANZA UN DUELO PASA Y JUEGA AL INSTANTE ({len(pnp_games)} MODOS)"
                if is_es
                else f"LAUNCH A PASS & PLAY 2-PLAYER MATCH INSTANTLY ({len(pnp_games)} MODES)"
            )
        )
    elif cfg["slug"] == "online-challenge":
        for g in games:
            gname = get_game_locale_field(g, "name", code)
            gdesc = get_game_locale_field(g, "description", code)
            href = f"{game_prefix}{g['id']}.html?mode=open-challenge"
            supports_live_1v1 = bool(
                g.get("supportsPassAndPlay") or g.get("supports_pass_and_play")
            )
            launcher_items.append(
                (
                    gname,
                    gdesc,
                    href,
                    g.get("accentHex", "#0ea5e9"),
                    "DESAFIO 1V1" if is_pt else ("RETO 1V1" if is_es else "1V1 SEED"),
                    g.get("icon", "sports_soccer"),
                    supports_live_1v1,
                )
            )
        launcher_heading = (
            f"CRIE UM DESAFIO ONLINE COM LINK COMPARTILHÁVEL ({len(games)} MODOS)"
            if is_pt
            else (
                f"LANZA UN RETO ONLINE CON ENLACE COMPARTIBLE ({len(games)} MODOS)"
                if is_es
                else f"LAUNCH AN ONLINE CHALLENGE LINK INSTANTLY ({len(games)} MODES)"
            )
        )
    else:
        # Practice hub: direct 1-click launch into competition hubs + flagship practice packs
        wc_packs = packs_by_slug.get("world-cup", 11)
        pl_packs = packs_by_slug.get("premier-league", 12)
        ucl_packs = packs_by_slug.get("champions-league", 12)
        uel_packs = packs_by_slug.get("europa-league", 11)
        ll_packs = packs_by_slug.get("la-liga", 12)
        sa_packs = packs_by_slug.get("serie-a", 12)
        bl_packs = packs_by_slug.get("bundesliga", 12)
        l1_packs = packs_by_slug.get("ligue-1", 12)
        if is_pt:
            league_cards = [
                (
                    f"Copa do Mundo 2026 ({wc_packs} Pacotes)",
                    "Top Transferências, Artilheiros, Escalação, Destino, Companheiros e mais.",
                    "/pt/ligas/copa-do-mundo/top-transferencias/",
                    "#f59e0b",
                    f"{wc_packs} PACOTES",
                ),
                (
                    f"Premier League ({pl_packs} Pacotes)",
                    f"Todos os {pl_packs} modos completos com registros verificados do Transfermarkt.",
                    "/pt/ligas/premier-league/top-transferencias/",
                    "#10b981",
                    f"{pl_packs} PACOTES",
                ),
                (
                    f"Champions League ({ucl_packs} Pacotes)",
                    "Noites europeias, contratações recordes, cadeias e escalações históricas.",
                    "/pt/ligas/champions-league/top-transferencias/",
                    "#0ea5e9",
                    f"{ucl_packs} PACOTES",
                ),
                (
                    f"UEFA Europa League ({uel_packs} Pacotes)",
                    "Sevilla, Villarreal, Roma, Frankfurt e 14 temporadas verificadas da UEL.",
                    "/pt/ligas/europa-league/top-transferencias/",
                    "#f97316",
                    f"{uel_packs} PACOTES",
                ),
                (
                    f"LaLiga ({ll_packs} Pacotes)",
                    "Real Madrid, Barcelona, Atlético e estrelas históricas da Espanha.",
                    "/pt/ligas/la-liga/top-transferencias/",
                    "#fb7185",
                    f"{ll_packs} PACOTES",
                ),
                (
                    f"Serie A ({sa_packs} Pacotes)",
                    "AC Milan, Inter, Juventus e lendas do futebol italiano.",
                    "/pt/ligas/serie-a/top-transferencias/",
                    "#a855f7",
                    f"{sa_packs} PACOTES",
                ),
                (
                    f"Bundesliga ({bl_packs} Pacotes)",
                    "Bayern de Munique, Borussia Dortmund e goleadores da Alemanha.",
                    "/pt/ligas/bundesliga/top-transferencias/",
                    "#fb7185",
                    f"{bl_packs} PACOTES",
                ),
                (
                    f"Ligue 1 ({l1_packs} Pacotes)",
                    "PSG, Lyon, Marselha e os craques do futebol francês.",
                    "/pt/ligas/ligue-1/top-transferencias/",
                    "#06b6d4",
                    f"{l1_packs} PACOTES",
                ),
                (
                    "Brasileirão Série A",
                    "Clubes brasileiros, artilheiros e transferências verificadas do Brasil.",
                    "/pt/ligas/brasileirao/",
                    "#10b981",
                    "HUB BRASIL",
                ),
                (
                    "Copa Libertadores",
                    "Flamengo, Palmeiras, River, Boca e gigantes da América do Sul.",
                    "/pt/ligas/copa-libertadores/",
                    "#0ea5e9",
                    "HUB LATAM",
                ),
            ]
        else:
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
                    "#10b981",
                    f"{pl_packs} PACKS",
                ),
                (
                    f"Champions League ({ucl_packs} Packs)",
                    "Noches europeas, récords de traspasos, cadenas y onces históricos."
                    if is_es
                    else "European nights, record fees, player chains & iconic starting XIs.",
                    "/es/ligas/champions-league/" if is_es else "/leagues/champions-league/",
                    "#0ea5e9",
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
                    "#10b981",
                    "16 HUBS",
                ),
                (
                    "Directorio de 16 Selecciones" if is_es else "16 National Team Hubs",
                    "Las 8 campeonas y 8 contendientes rumbo al Mundial 2026."
                    if is_es
                    else "All 8 World Cup champions plus 8 World Cup 2026 contenders.",
                    "/es/selecciones/" if is_es else "/nations/",
                    "#0ea5e9",
                    "16 HUBS",
                ),
            ]
        launcher_items.extend(league_cards)
        launcher_heading = (
            f"ESCOLHA UMA COMPETIÇÃO PARA PRATICAR SEM LIMITES ({total_packs} PACOTES)"
            if is_pt
            else (
                f"ELIGE UNA COMPETICIÓN PARA PRACTICAR SIN LÍMITES ({total_packs} PACKS)"
                if is_es
                else f"PICK A COMPETITION FOR UNLIMITED PRACTICE ({total_packs} PACKS)"
            )
        )

    play_now_label = "JOGAR AGORA" if is_pt else ("JUGAR AHORA" if is_es else "PLAY NOW")
    supports_live_toggle = cfg["slug"] in ("pass-and-play", "online-challenge")

    def _card_live_attrs(href_val: str, tag_val: str, supports_live_1v1: bool) -> str:
        if not supports_live_toggle:
            return ""
        if not supports_live_1v1:
            return (
                f' data-play-card="1" data-default-href="{_esc(href_val)}"'
                f' data-live-supported="0" data-default-tag="{_esc(tag_val)}"'
            )
        live_href = href_val.split("?")[0] + "?mode=live-1v1"
        return (
            f' data-play-card="1" data-default-href="{_esc(href_val)}"'
            f' data-live-href="{_esc(live_href)}" data-default-tag="{_esc(tag_val)}"'
        )

    cards_html = "\n".join(
        f"""                <a href="{href}"{' rel="nofollow"' if "?" in href else ""}{_card_live_attrs(href, tag, supports_live_1v1)} class="glass-card rounded-2xl p-4 sm:p-5 border border-white/10 hover:border-accent/50 transition-all flex flex-col justify-between gap-3 group">
                    <div class="space-y-1.5">
                        <div class="flex items-center justify-between gap-2">
                            <span data-play-card-tag="1" class="font-mono text-[10px] uppercase tracking-widest fa-accent-{accent_hue_from_hex(col)}">{_esc(tag)}</span>
                            <span class="material-symbols-outlined text-[18px] fa-accent-{accent_hue_from_hex(col)} group-hover:translate-x-0.5 transition-transform" aria-hidden="true">{_esc(icon_name)}</span>
                        </div>
                        <h3 class="font-headline text-xl sm:text-2xl italic uppercase text-on-background group-hover:text-accent transition-colors">{_esc(gname)}</h3>
                        <p class="text-xs text-on-surface-variant leading-relaxed line-clamp-2">{_esc(gdesc)}</p>
                    </div>
                    <div class="pt-2 border-t border-white/10 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-accent">
                        <span>{play_now_label}</span>
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>
                    </div>
                </a>"""
        for gname, gdesc, href, col, tag, icon_name, supports_live_1v1 in (
            item
            if len(item) == 7
            else ((*item, False) if len(item) == 6 else (*item, "public", False))
            for item in launcher_items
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
                other[f"{code}_path"],
                other[f"name_{code}"],
                other["accent"],
            )
        )
    if is_pt:
        cross_links.extend(
            [
                (
                    "/pt/guias/trivia-futebol-2-jogadores/",
                    "Guia Completo de Trivia 2 Jogadores",
                    "#a855f7",
                ),
                (
                    "/pt/ligas/",
                    f"{league_count} Competições e {total_packs} Pacotes",
                    "#10b981",
                ),
                (
                    "/pt/ligas/brasileirao/",
                    "Brasileirão Série A",
                    "#0ea5e9",
                ),
                (
                    "/pt/ligas/copa-libertadores/",
                    "Copa Libertadores",
                    "#f59e0b",
                ),
            ]
        )
    else:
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
                    "#10b981",
                ),
                *(
                    [
                        (
                            "/es/ligas/europa-league/" if is_es else "/leagues/europa-league/",
                            "UEFA Europa League (2P)" if is_es else "UEFA Europa League (2P)",
                            "#f97316",
                        )
                    ]
                    if cfg["slug"] == "pass-and-play"
                    else []
                ),
                (
                    "/es/clubes/" if is_es else "/clubs/",
                    "Directorio de 16 Clubes" if is_es else "16 Global Club Hubs",
                    "#0ea5e9",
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

    home_crumb = "Início" if is_pt else ("Inicio" if is_es else "Home")
    nav_aria = "Navegação" if is_pt else ("Ruta de navegación" if is_es else "Breadcrumb")
    steps_heading = (
        "COMO FUNCIONA EM 3 PASSOS"
        if is_pt
        else ("CÓMO FUNCIONA EN 3 PASOS" if is_es else "HOW IT WORKS IN 3 STEPS")
    )
    compare_heading = (
        "COMPARATIVO DE MODOS DE JOGO"
        if is_pt
        else ("COMPARATIVA DE MODOS DE JUEGO" if is_es else "PLAY MODES COMPARISON")
    )
    free_badge = (
        "100% GRÁTIS · SEM CADASTRO"
        if is_pt
        else ("100% GRATIS · SIN REGISTRO" if is_es else "100% FREE · ZERO SIGN-UP")
    )
    faq_heading = (
        "PERGUNTAS FREQUENTES"
        if is_pt
        else ("PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS")
    )
    more_heading = (
        "MAIS MODOS E DIRETÓRIOS DO PLAYMAKER"
        if is_pt
        else (
            "MÁS MODOS Y DIRECTORIOS DE PLAYMAKER"
            if is_es
            else "MORE PLAYMAKER MODES & DIRECTORIES"
        )
    )

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang=code,
        date_modified=resolved_date_modified,
        itemlist_name=title.replace(" | Playmaker", ""),
        itemlist_items=[(item[0], f"{SITE_URL}{item[2]}") for item in launcher_items],
        breadcrumb_items=[
            (home_crumb, home_url),
            (name, canonical_url),
        ],
        faqs=faqs,
        games=games,
        breadcrumb_first=True,
    )

    live_entry_html = _render_live_1v1_entry_bar(cfg, code, game_prefix, pnp_count)
    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-3">
            <nav aria-label="{nav_aria}" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">{home_crumb}</a>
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
{live_entry_html}
        <section class="space-y-4" aria-labelledby="play-launcher-heading">
            <h2 id="play-launcher-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{_esc(launcher_heading)}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
{cards_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{steps_heading}</h2>
            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
{steps_html}
            </div>
        </section>

        <section class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-white/10">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="modifier-compare-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{compare_heading}</h2>
                <span class="font-mono text-xs fa-accent-lime uppercase tracking-wider">{free_badge}</span>
            </div>
{hubs_mod.render_scrollable_table_wrapper(_render_comparison_table(code, pnp_count, total_modes, league_count, total_packs), "modifier-compare-heading")}
        </section>

        <section class="space-y-6">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{faq_heading}</h2>
            <div class="space-y-4">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{more_heading}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{cross_html}
            </div>
        </section>"""

    return hubs_mod.render_hub_page_shell(
        lang=code,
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
        main_class="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-24 sm:pt-28 pb-12 space-y-12",
    )


def generate_all_play_modifier_hubs(hubs_mod, root_dir, games, date_modified=None):
    """Generates all 9 trilingual playable modifier hubs (3 EN + 3 ES + 3 PT-BR)."""
    resolved_date = resolve_date_modified(date_modified)
    written = []
    for cfg in PLAY_MODIFIER_CONFIGS:
        for lang_code, path_key in (("en", "en_path"), ("es", "es_path"), ("pt", "pt_path")):
            written.append(
                hubs_mod.write_manifest_page(
                    root_dir,
                    cfg[path_key],
                    lambda dm, _c=cfg, _l=lang_code: render_play_modifier_hub(
                        hubs_mod, _c, games, _l, date_modified=dm
                    ),
                    build_date=resolved_date,
                )
            )
    return written

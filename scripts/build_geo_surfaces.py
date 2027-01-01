#!/usr/bin/env python3
"""
scripts/build_geo_surfaces.py — Single-Source-of-Truth GEO Generator
====================================================================
Deterministically generates all GEO (Generative Engine Optimization) surfaces
from games.json:
  1. llms.txt (EN + ES hub URLs and all 20 live EN/ES game URLs)
  2. Per-game JSON-LD @graph (VideoGame, BreadcrumbList, HowTo, FAQPage)
  3. Per-game <article> answer blocks (134-167 words, Transfermarkt-grounded)
  4. Homepage JSON-LD @graph (Organization, WebSite without SearchAction,
     WebApplication, ItemList of all live modes, FAQPage), live-mode overview
     tables, 1:1 synchronized HTML FAQs (without duplicate microdata),
     noscript fallback cards, and footer mode links for index.html & es/index.html.
"""

import html as html_lib
import json
import os
import re
import sys
from datetime import UTC, date, datetime, timedelta

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT_DIR not in sys.path:
    sys.path.insert(0, _ROOT_DIR)

from scripts.i18n_locale import (
    get_active_games,
    get_game_locale_field,
    get_locale_config,
    get_locale_dir,
)
from scripts.jsonld_graph import (
    CURATED_LEAGUE_MODE_ROUTES,
    DATE_PUBLISHED,
    LOGO_URL,
    ORG_ID,
    SITE_URL,
    SOCIAL_SHARE_URL,
    _load_default_games,
    build_breadcrumb_node,
    build_contact_point,
    build_dataset_node,
    build_faq_node,
    build_item_list_node,
    build_org_description,
    build_organization_node,
    build_website_node,
    get_daily_cadence_time,
    get_dataset_cutoff,
    get_editorial_review_date,
    get_website_id,
    resolve_date_modified,
    resolve_manifest_lastmod,
)

SEO_METADATA_FILE = os.path.join("data", "seo_metadata.json")


EN_VAR_TEXT = (
    "Players can submit any disputed answer to the automated VAR engine "
    "to appeal real-world transfer and appearance records."
)
ES_VAR_TEXT = (
    "Los jugadores pueden enviar cualquier respuesta disputada al motor "
    "automatizado del VAR para apelar registros reales de fichajes y partidos."
)
EN_REPORT_ISSUE_TEXT = (
    "Fixed-answer puzzles do not use automated VAR appeals; use the in-game "
    "Report Issue button or /report-bug to flag data errors."
)
ES_REPORT_ISSUE_TEXT = (
    "Los retos de respuesta fija no usan VAR automático; usa el botón "
    "Reportar Problema en el juego o /es/report-bug para avisar errores."
)


def build_homepage_faqs(games, lang="en", root_dir=None):
    live_games = get_live_games(games)
    mode_count = len(live_games)
    by_id = {g["id"]: g for g in live_games}
    linem_en = by_id.get("linem_up", {}).get("name", "Lin'em Up")
    linem_es = by_id.get("linem_up", {}).get("name_es", "Once Inicial")
    linem_pt = by_id.get("linem_up", {}).get("name_pt", "Escalação")
    freshness_en = get_dataset_cutoff(lang="en", root_dir=root_dir)
    freshness_es = get_dataset_cutoff(lang="es", root_dir=root_dir)
    freshness_pt = get_dataset_cutoff(lang="pt", root_dir=root_dir)
    mol_freshness_en = get_dataset_cutoff(lang="en", game_id="more_or_less", root_dir=root_dir)
    mol_freshness_es = get_dataset_cutoff(lang="es", game_id="more_or_less", root_dir=root_dir)
    mol_freshness_pt = get_dataset_cutoff(lang="pt", game_id="more_or_less", root_dir=root_dir)
    pnp_en, _ = get_pass_and_play_mode_lists(live_games, lang="en")
    pnp_es, _ = get_pass_and_play_mode_lists(live_games, lang="es")
    pnp_pt, _ = get_pass_and_play_mode_lists(live_games, lang="pt")
    pnp_count = len(pnp_en)
    pnp_en_str = format_localized_list(pnp_en, lang="en")
    pnp_es_str = format_localized_list(pnp_es, lang="es")
    pnp_pt_str = format_localized_list(pnp_pt, lang="pt")

    if lang == "pt":
        return [
            {
                "question": "O que é o Playmaker?",
                "answer": (
                    f"Playmaker é um arcade diário gratuito de trivia de futebol no navegador com {mode_count} modos "
                    "de jogo diários em português. Todos os dias, novos desafios testam seu conhecimento sobre "
                    "transferências recordes, trajetórias, companheiros, escalações e artilheiros da Europa, "
                    "Brasileirão Série A e Copa Libertadores."
                ),
            },
            {
                "question": "Os jogos diários do Playmaker em português são gratuitos?",
                "answer": (
                    f"Sim. Todos os {mode_count} modos diários em português rodam direto no navegador, 100% grátis "
                    "e sem cadastro ou download. Todo o seu progresso, pontuações e sequências ficam salvos "
                    "localmente com privacidade no navegador."
                ),
            },
            {
                "question": "Como se joga Playmaker?",
                "answer": (
                    f"Escolha qualquer um dos {mode_count} desafios diários, digite nomes de jogadores ou clubes "
                    "no buscador com autocompletar e resolva o tabuleiro antes de ficar sem vidas. Mantenha sua "
                    "sequência ativa e compartilhe seus resultados com amigos."
                ),
            },
            {
                "question": "O que é Cadeia de Jogadores?",
                "answer": (
                    "Cadeia de Jogadores é um quebra-cabeça diário de carreira em que você deduz o Jogador "
                    "Misterioso do Dia nomeando atletas que conectam passo a passo uma cadeia crescente de clubes, "
                    "ou garante vitória instantânea se identificar o craque diretamente."
                ),
            },
            {
                "question": "Quando saem novos desafios diários?",
                "answer": (
                    f"Todos os dias às 00:00 UTC os {mode_count} modos de jogo recebem um novo desafio diário. "
                    "Você também pode jogar os últimos 7 dias pelo arquivo de desafios anteriores."
                ),
            },
            {
                "question": "De onde vêm os dados de transferências, artilheiros e clubes?",
                "answer": (
                    "Todos os valores de transferências em euros (€), partidas, gols e elencos do Brasileirão "
                    "Série A, Copa Libertadores e grandes ligas europeias são verificados no Transfermarkt "
                    f"(além de registros oficiais da UEFA, FIFA e ligas nacionais para {linem_pt}), atualizados "
                    f"até {freshness_pt}"
                    + (
                        f" ({mol_freshness_pt} para Mais ou Menos)."
                        if mol_freshness_pt != freshness_pt
                        else f" em todos os {mode_count} modos."
                    )
                ),
            },
            {
                "question": "Qual é a versão de futebol do Wordle ou Termo?",
                "answer": (
                    "O Playmaker oferece desafios diários de futebol no estilo Wordle e Termo com grades de "
                    f"emojis compartilháveis, acompanhamento de sequências, revisão VAR e {mode_count} modos "
                    "diários cobrindo transferências, trajetórias, companheiros, escalações e artilheiros."
                ),
            },
            {
                "question": "Posso jogar para 2 jogadores ou desafiar amigos?",
                "answer": (
                    "Sim. O Playmaker inclui o modo Passa e Joga local para 2 jogadores no mesmo aparelho sem "
                    f"cadastro em {pnp_count} modos ({pnp_pt_str}) com cronômetro opcional por turno, "
                    "desempates determinísticos e placar de série, além do Desafio Online com ranking ao vivo "
                    "para até 200 participantes por link compartilhado."
                ),
            },
            {
                "question": "Como funcionam a Classificação Global e as Referências Diárias da Comunidade?",
                "answer": (
                    f"A Classificação Global Diária e Semanal combina suas pontuações normalizadas nos {mode_count} "
                    "jogos diários até o máximo de 1.400 pontos por dia sem criar conta. Ao concluir cada modo, "
                    "as Referências da Comunidade mostram a taxa global de vitória, a média do dia e seu percentil Top X%."
                ),
            },
            {
                "question": "O Playmaker tem Ligas Privadas de Amigos, Raridade de Escolha ao vivo e Estante de Troféus?",
                "answer": (
                    "Sim. Nas Ligas Privadas sem cadastro você cria ou entra em grupos com códigos de 6 caracteres "
                    "e links ?league=CODE com rankings diários e semanais. A Raridade de Escolha ao vivo exibe "
                    "o percentual de cada resposta por posição (Unicórnio, Joia Rara, Ídolo Cult, Favorito e Clássico), "
                    "e a Estante de Troféus salva 18 medalhas de conquistas no navegador em 5 categorias."
                ),
            },
            {
                "question": "Posso alternar entre Português, Inglês e Espanhol?",
                "answer": (
                    "Sim. Use o seletor EN | ES | PT no topo da página para alternar instantaneamente entre os "
                    "três idiomas mantendo sua preferência salva no navegador."
                ),
            },
        ]

    if lang == "es":
        return [
            {
                "question": "¿Qué es Playmaker?",
                "answer": (
                    f"Playmaker es un arcade diario y gratuito de trivia de fútbol con {mode_count} modos de "
                    "juego diarios. Cada día, nuevos retos ponen a prueba tu conocimiento sobre "
                    "fichajes récord, trayectorias, compañeros, alineaciones y máximos goleadores."
                ),
            },
            {
                "question": "¿Playmaker es un juego de fútbol o la posición táctica de mediapunta?",
                "answer": (
                    f"Playmaker (playmaker.best) es un arcade diario gratuito de trivia de fútbol en navegador con "
                    f"{mode_count} juegos sin registro, no un artículo sobre la posición táctica de playmaker o creador "
                    "de juego. Aquí adivinas fichajes, trayectorias, compañeros, alineaciones y goleadores cada día."
                ),
            },
            {
                "question": "¿Cómo se juega a Playmaker?",
                "answer": (
                    f"Elige cualquiera de los {mode_count} retos diarios, escribe nombres de futbolistas o "
                    "clubes en el buscador con autocompletado y resuelve el desafío antes de "
                    "quedarte sin vidas. Guarda tu racha y comparte tus resultados con amigos."
                ),
            },
            {
                "question": "¿Qué es Cadena de Jugadores?",
                "answer": (
                    "Cadena de Jugadores es un puzzle diario de trayectoria donde deduces al "
                    "Jugador Misterioso del Día nombrando futbolistas que conecten paso a paso una "
                    "cadena creciente de clubes, o puedes ganar de forma directa si lo identificas."
                ),
            },
            {
                "question": "¿Es Playmaker gratis?",
                "answer": (
                    "Sí, Playmaker es 100% gratuito y no requiere registro ni descargas. "
                    "Todo tu progreso, puntuaciones y rachas se guardan localmente en tu navegador."
                ),
            },
            {
                "question": "¿Cuándo salen nuevos retos?",
                "answer": (
                    f"Cada día a las 00:00 UTC los {mode_count} modos de juego se actualizan con un "
                    "nuevo puzzle diario. También puedes jugar los últimos 7 días en el archivo."
                ),
            },
            {
                "question": "¿De dónde provienen los datos de Playmaker?",
                "answer": (
                    "Playmaker utiliza datos verificados de fichajes, apariciones y goles de "
                    "Transfermarkt (además de registros oficiales de la UEFA, la FIFA y ligas "
                    f"domésticas para {linem_es}), con corte de datos de {freshness_es}"
                    + (
                        f" ({mol_freshness_es} para Más o Menos)."
                        if mol_freshness_es != freshness_es
                        else f" en los {mode_count} modos."
                    )
                ),
            },
            {
                "question": "¿Cuál es el Wordle del fútbol?",
                "answer": (
                    "Playmaker ofrece desafíos diarios de fútbol al estilo Wordle con cuadrículas "
                    f"de emojis compartibles, seguimiento de rachas, revisión VAR y {mode_count} modos diarios."
                ),
            },
            {
                "question": "¿Se puede jugar en modo multijugador o para 2 jugadores?",
                "answer": (
                    "Sí. Playmaker incluye Pasa y Juega local para 2 jugadores en un mismo dispositivo "
                    f"sin registro en {pnp_count} modos ({pnp_es_str}) con reloj de turno opcional, "
                    "desempates deterministas y contador de serie, además de Desafío Abierto con "
                    "clasificaciones en vivo de hasta 200 participantes mediante enlace compartido."
                ),
            },
            {
                "question": "¿Cómo funcionan la Clasificación Global y las Referencias Diarias de la Comunidad?",
                "answer": (
                    f"La Clasificación Global Diaria y Semanal combina tus puntuaciones normalizadas en los {mode_count} "
                    "juegos diarios hasta un máximo de 1.400 puntos diarios sin crear cuenta. Además, al terminar cada "
                    "reto, las Referencias Diarias de la Comunidad muestran el porcentaje de victoria global, la "
                    "puntuación media y tu percentil Top X% del día."
                ),
            },
            {
                "question": "¿Tiene Playmaker Ligas Privadas de Amigos, Rareza de Elección en vivo y Vitrina de Trofeos?",
                "answer": (
                    "Sí. Las Ligas Privadas de Amigos sin registro permiten crear o unirse a grupos con códigos de 6 caracteres, "
                    "enlaces de invitación ?league=CODE y clasificaciones diarias o semanales. La Rareza de Elección en vivo por "
                    "casilla muestra el porcentaje de jugadores que eligieron cada respuesta y niveles de rareza (Unicornio, Joya "
                    "Oculta, Ídolo de Culto, Favorito y Clásico). Además, la Vitrina de Trofeos guarda 18 insignias de hitos en tu "
                    "navegador en 5 categorías: Racha del Arcade, Victorias Totales, Pleno Diario, Maestro de Precisión y Explorador de Modos."
                ),
            },
        ]

    return [
        {
            "question": "What is Playmaker?",
            "answer": (
                f"Playmaker is a free daily football and soccer trivia arcade featuring {mode_count} daily game modes. "
                "Every day, fresh puzzles test your knowledge of record transfers, career paths, "
                "teammate chains, starting lineups, and single-season top scorers from Europe's top leagues and UEFA competitions."
            ),
        },
        {
            "question": "How do you play Playmaker?",
            "answer": (
                f"Choose any of the {mode_count} daily challenges, type player or club names into the "
                "autocomplete search box, and solve the board before your lives run out. "
                "Track your streak locally and share Wordle-style results with friends."
            ),
        },
        {
            "question": "What is Player Chain?",
            "answer": (
                "Player Chain is a daily career puzzle where you deduce the Mystery Player of "
                "the Day by naming footballers who match an expanding chain of career clubs "
                "step-by-step, or go for an instant win if you identify the player right away."
            ),
        },
        {
            "question": "Is Playmaker free to play?",
            "answer": (
                "Yes, Playmaker is 100% free with no sign-up or downloads required. "
                "All streaks, scores, and daily progress are stored locally in your browser."
            ),
        },
        {
            "question": "How often are new puzzles added?",
            "answer": (
                f"Every day at 00:00 UTC, all {mode_count} game modes receive a fresh daily puzzle. "
                "You can also replay the last 7 days of past puzzles via the back-in-time archive."
            ),
        },
        {
            "question": "What data does Playmaker use?",
            "answer": (
                "Playmaker uses verified senior transfer, appearance, and goalscoring data "
                "sourced from Transfermarkt (plus official UEFA, FIFA, and domestic league "
                f"records for {linem_en}), with a dataset cutoff of {freshness_en}"
                + (
                    f" ({mol_freshness_en} for More or Less)."
                    if mol_freshness_en != freshness_en
                    else f" across all {mode_count} modes."
                )
            ),
        },
        {
            "question": "What is the football version of Wordle?",
            "answer": (
                "Playmaker is a free daily football Wordle and soccer trivia arcade with shareable emoji "
                f"grids, streak tracking, VAR appeals, and {mode_count} daily modes spanning transfers, "
                "career paths, teammate links, lineups, and goalscorer trivia."
            ),
        },
        {
            "question": "Can I play Playmaker with 2 players or challenge friends?",
            "answer": (
                "Yes. Playmaker includes zero-sign-up 2-Player Pass & Play on one device across "
                f"{pnp_count} modes ({pnp_en_str}) with an optional turn shot clock, deterministic "
                "tie-breakers, and session series counter, plus shareable Open Challenge live "
                "leaderboards supporting up to 200 entries per challenge."
            ),
        },
        {
            "question": "How do the Global Leaderboard and Daily Community Benchmarks work?",
            "answer": (
                f"Playmaker's zero-sign-up Global Daily and Weekly Leaderboard combines normalized scores across all {mode_count} "
                "daily modes (up to 1,400 points per day). After finishing any daily puzzle, Daily Community Benchmarks "
                "display today's community win rate, average score, and your Top X% percentile rank."
            ),
        },
        {
            "question": "Does Playmaker include Private Friend Leagues, Live Per-Slot Pick Rarity, and a Trophy Shelf?",
            "answer": (
                "Yes. Zero-sign-up Private Friend Leagues let groups compete in daily or weekly standings using 6-character "
                "join codes and ?league=CODE invite links. Live Per-Slot Pick Rarity shows per-slot rarity percentage badges "
                "and rarity score tiers (Unicorn, Deep Cut, Cult Hero, Crowd Favorite, Household Name) against live community "
                "picks. The browser-saved Trophy Shelf tracks 18 Milestone Badges across 5 categories: Arcade Streak, Total "
                "Wins, Clean Sweep, Precision Master, and Mode Explorer."
            ),
        },
    ]


def load_games_registry(games_json_path):
    with open(games_json_path, encoding="utf-8") as f:
        return json.load(f)


def get_live_games(games):
    return [g for g in games if g.get("status") != "coming_soon"]


def format_localized_list(items, lang="en"):
    """Formats a sequence of names into natural English ('A, B, and C'), Spanish ('A, B y C'), or Portuguese ('A, B e C')."""
    names = [str(item).strip() for item in items if str(item).strip()]
    if not names:
        return ""
    if len(names) == 1:
        return names[0]
    if lang == "es":
        conj = " e " if names[-1].lower().startswith(("i", "hi")) else " y "
        if len(names) == 2:
            return f"{names[0]}{conj}{names[1]}"
        return f"{', '.join(names[:-1])}{conj}{names[-1]}"
    if lang == "pt":
        if len(names) == 2:
            return f"{names[0]} e {names[1]}"
        return f"{', '.join(names[:-1])} e {names[-1]}"
    if len(names) == 2:
        return f"{names[0]} and {names[1]}"
    return f"{', '.join(names[:-1])}, and {names[-1]}"


def get_var_mode_lists(games=None, lang="en"):
    """Returns (var_enabled_names, fixed_answer_names) localized from games.json supportsVar flags."""
    if games is None:
        games = _load_default_games()
    live_games = get_live_games(games)
    name_key = "name_es" if lang == "es" else "name"
    var_enabled = []
    fixed_answer = []
    for g in live_games:
        label = g.get(name_key) or g.get("name") or g.get("id", "")
        if bool(g.get("supportsVar", True)):
            var_enabled.append(label)
        else:
            fixed_answer.append(label)
    return var_enabled, fixed_answer


def get_pass_and_play_mode_lists(games=None, lang="en"):
    """Returns (pnp_names, solo_only_names) localized from games.json supportsPassAndPlay flags."""
    if games is None:
        games = _load_default_games()
    live_games = get_live_games(games)
    pnp_modes = []
    solo_only = []
    for g in live_games:
        label = get_game_locale_field(g, "name", lang, default=g.get("id", ""))
        if bool(g.get("supportsPassAndPlay", False)):
            pnp_modes.append(label)
        else:
            solo_only.append(label)
    return pnp_modes, solo_only


def is_mode_var_enabled(games, game_id):
    """Returns whether the given game_id supports automated Check VAR appeals in games.json."""
    if games is None:
        games = _load_default_games()
    for g in get_live_games(games):
        if g.get("id") == game_id:
            return bool(g.get("supportsVar", True))
    return False


def format_lives_label(game_cfg, lang="en", uppercase=False):
    """Formats the human-readable lives label from games.json without printing '0 Lives' / '0 Vidas'."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    custom = get_game_locale_field(game_cfg, "livesLabel", lang, default="")
    if (
        isinstance(custom, str)
        and custom.strip()
        and not (is_pt and custom == game_cfg.get("livesLabel"))
    ):
        label = custom.strip()
    else:
        lives = game_cfg.get("initialLives", 5)
        if lives == 0:
            label = "Ilimitado" if is_pt else ("Sin límite" if is_es else "Unlimited")
        else:
            unit = "Vidas" if (is_es or is_pt) else "Lives"
            label = f"{lives} {unit}"
    return label.upper() if uppercase else label


def _escape_text(value):
    return html_lib.escape(str(value), quote=False)


def _escape_attr(value):
    return html_lib.escape(str(value), quote=True)


def _indent_block(text, indent):
    return "\n".join((indent + line if line else "") for line in text.splitlines())


def _replace_between_markers(content, start_marker, end_marker, replacement):
    pattern = re.compile(
        rf"({re.escape(start_marker)})[\s\S]*?({re.escape(end_marker)})",
        flags=re.MULTILINE,
    )
    if not pattern.search(content):
        return content, False
    updated = pattern.sub(
        lambda m: (
            f"{m.group(1)}\n{replacement}\n{m.group(2)}"
            if replacement
            else f"{m.group(1)}\n{m.group(2)}"
        ),
        content,
        count=1,
    )
    return updated, True


def _resolve_dated_archive_dates(root_dir=None, build_date=None):
    """Returns retained rolling YYYY-MM-DD dated answer archive dates within the 90-day window (newest first)."""
    from scripts.build_trivia_and_answers import DATED_ARCHIVE_RETENTION_DAYS

    base_dir = root_dir or _ROOT_DIR
    answers_dir = os.path.join(base_dir, "answers")
    es_answers_dir = os.path.join(base_dir, "es", "respuestas")

    disk_dates = []
    if os.path.isdir(answers_dir) and os.path.isdir(es_answers_dir):
        disk_dates = sorted(
            (
                entry
                for entry in os.listdir(answers_dir)
                if re.fullmatch(r"\d{4}-\d{2}-\d{2}", entry)
                and os.path.isfile(os.path.join(answers_dir, entry, "index.html"))
                and os.path.isfile(os.path.join(es_answers_dir, entry, "index.html"))
            ),
            reverse=True,
        )

    if build_date is not None:
        base_str = resolve_date_modified(build_date)
        try:
            base_dt = date.fromisoformat(base_str)
        except ValueError:
            base_dt = datetime.now(UTC).date()
        cutoff_dt = base_dt - timedelta(days=DATED_ARCHIVE_RETENTION_DAYS)
        active_window = {(base_dt - timedelta(days=d)).strftime("%Y-%m-%d") for d in range(1, 8)}
        retained = set(active_window)
        for entry in disk_dates:
            try:
                entry_dt = date.fromisoformat(entry)
            except ValueError:
                continue
            if cutoff_dt <= entry_dt < base_dt:
                retained.add(entry)
        return sorted(retained, reverse=True)

    if disk_dates:
        return disk_dates

    today = datetime.now(UTC).date()
    return [(today - timedelta(days=d)).strftime("%Y-%m-%d") for d in range(1, 8)]


def compute_canonical_sitemap_counts(games, root_dir=None, build_date=None):
    """Dynamically computes (total_urls, core_urls, dated_archive_urls) across sitemap-core.xml and sitemap-archive.xml."""
    live_games = get_live_games(games)
    dated_dates = _resolve_dated_archive_dates(root_dir=root_dir, build_date=build_date)
    home_urls = 2
    live_game_urls = len(live_games) * 2
    trust_legal_urls = len(TRUST_FOOTER_PAGES)
    press_hub_urls = 3
    league_hub_urls = len(LLMS_FULL_LEAGUE_HUBS) * 2
    league_mode_urls = len(CURATED_LEAGUE_MODE_ROUTES) * 2
    entity_dir_urls = len(LLMS_FULL_ENTITY_DIRECTORY_HUBS) * 2
    entity_hub_urls = len(LLMS_FULL_ENTITY_HUBS) * 2
    play_modifier_urls = len(LLMS_FULL_PLAY_MODIFIER_HUBS) * 2
    guide_trivia_answers_urls = len(LLMS_FULL_GUIDES) * 2
    latam_hub_en_es_urls = 4  # Brasileirao & Copa Libertadores EN + ES
    try:
        from scripts.build_entity_hubs import (
            PT_AWARD_ROUTES,
            PT_ENTITY_DIRECTORY_ROUTES,
            PT_PILOT_ENTITY_ROUTES,
        )
    except ImportError:
        from build_entity_hubs import (
            PT_AWARD_ROUTES,
            PT_ENTITY_DIRECTORY_ROUTES,
            PT_PILOT_ENTITY_ROUTES,
        )

    # PT-BR home (1) + live daily games + 8 League Mode hubs + 2 LatAm hubs + PT entity hubs + PT awards
    # + /pt/ligas/ (1) + PT entity dirs (3) + 4 /pt/jogar/ hubs + 6 /pt/guias/ pages + /pt/trivia/ (1) + /pt/respostas/ (1) + flagship league-mode pages
    pt_pilot_urls = (
        1
        + len(live_games)
        + 8
        + 2
        + len(PT_PILOT_ENTITY_ROUTES)
        + len(PT_AWARD_ROUTES)
        + 1
        + len(PT_ENTITY_DIRECTORY_ROUTES)
        + 4
        + 6
        + 1
        + 1
        + len(CURATED_LEAGUE_MODE_ROUTES)
    )
    core_urls = (
        home_urls
        + live_game_urls
        + trust_legal_urls
        + press_hub_urls
        + league_hub_urls
        + league_mode_urls
        + entity_dir_urls
        + entity_hub_urls
        + play_modifier_urls
        + guide_trivia_answers_urls
        + latam_hub_en_es_urls
        + pt_pilot_urls
    )
    dated_archive_urls = len(dated_dates) * 3
    return core_urls + dated_archive_urls, core_urls, dated_archive_urls


def read_sitemap_urls(root_dir=None):
    """Reads all canonical URLs from sitemap.xml (expanding <sitemapindex> child sitemaps when present)."""
    import xml.etree.ElementTree as ET
    from urllib.parse import urlparse

    base_dir = root_dir or _ROOT_DIR
    sitemap_path = os.path.join(base_dir, "sitemap.xml")
    if not os.path.isfile(sitemap_path):
        return []
    ns = {"sm": "http://www.sitemaps.org/schemas/sitemap/0.9"}

    def _collect(xml_path):
        tree = ET.parse(xml_path)
        root = tree.getroot()
        if root.tag.endswith("sitemapindex"):
            urls = []
            for loc in root.findall("sm:sitemap/sm:loc", ns):
                if not loc.text:
                    continue
                rel = urlparse(loc.text.strip()).path.lstrip("/")
                child = os.path.join(base_dir, rel)
                if os.path.isfile(child):
                    urls.extend(_collect(child))
            return urls
        return [
            el.text.strip()
            for el in root.findall("sm:url/sm:loc", ns)
            if el.text and el.text.strip()
        ]

    return _collect(sitemap_path)


def render_llms_txt(games, root_dir=None, build_date=None):
    live_games = get_live_games(games)
    cadence = get_daily_cadence_time(root_dir=root_dir)
    freshness_en = get_dataset_cutoff(lang="en", root_dir=root_dir)
    freshness_es = get_dataset_cutoff(lang="es", root_dir=root_dir)
    freshness_pt = get_dataset_cutoff(lang="pt", root_dir=root_dir)
    mol_freshness_en = get_dataset_cutoff(lang="en", game_id="more_or_less", root_dir=root_dir)
    mol_freshness_es = get_dataset_cutoff(lang="es", game_id="more_or_less", root_dir=root_dir)
    mol_freshness_pt = get_dataset_cutoff(lang="pt", game_id="more_or_less", root_dir=root_dir)
    review_en = get_editorial_review_date(lang="en", root_dir=root_dir)
    review_es = get_editorial_review_date(lang="es", root_dir=root_dir)
    review_pt = get_editorial_review_date(lang="pt", root_dir=root_dir)
    dated_archive_dates = _resolve_dated_archive_dates(root_dir=root_dir, build_date=build_date)
    pnp_modes_en, _ = get_pass_and_play_mode_lists(live_games, lang="en")

    try:
        from scripts.jsonld_graph import CURATED_LEAGUE_MODE_PT_BY_EN
    except ImportError:
        from jsonld_graph import CURATED_LEAGUE_MODE_PT_BY_EN
    try:
        from scripts.build_entity_hubs import PT_PILOT_ENTITY_ROUTES
    except ImportError:
        from build_entity_hubs import PT_PILOT_ENTITY_ROUTES

    total_league_mode_pages = len(CURATED_LEAGUE_MODE_ROUTES) * 2 + len(
        CURATED_LEAGUE_MODE_PT_BY_EN
    )
    total_entity_hubs = len(LLMS_FULL_ENTITY_HUBS) * 2 + len(PT_PILOT_ENTITY_ROUTES)

    curated_entity_dir_urls = " | ".join(
        f"{SITE_URL}{path}"
        for _, en_path, es_path, _ in LLMS_FULL_ENTITY_DIRECTORY_HUBS
        for path in (en_path, es_path)
    )
    curated_play_modifier_urls = " | ".join(
        f"{SITE_URL}{path}"
        for _, en_path, es_path, _ in LLMS_FULL_PLAY_MODIFIER_HUBS
        for path in (en_path, es_path)
    )
    pt_play_modifier_urls = " | ".join(
        f"{SITE_URL}{path}"
        for path in (
            "/pt/jogar/passa-e-joga/",
            "/pt/jogar/desafio-online/",
            "/pt/jogar/pratica/",
            "/pt/jogar/criar/",
        )
    )
    league_hub_urls = " | ".join(
        f"{SITE_URL}{path}"
        for path in (
            "/leagues/",
            "/es/ligas/",
            "/pt/ligas/",
            "/leagues/premier-league/",
            "/es/ligas/premier-league/",
            "/pt/ligas/premier-league/",
            "/leagues/la-liga/",
            "/es/ligas/la-liga/",
            "/pt/ligas/la-liga/",
            "/leagues/champions-league/",
            "/es/ligas/champions-league/",
            "/pt/ligas/champions-league/",
            "/leagues/europa-league/",
            "/es/ligas/europa-league/",
            "/pt/ligas/europa-league/",
            "/leagues/serie-a/",
            "/es/ligas/serie-a/",
            "/pt/ligas/serie-a/",
            "/leagues/bundesliga/",
            "/es/ligas/bundesliga/",
            "/pt/ligas/bundesliga/",
            "/leagues/ligue-1/",
            "/es/ligas/ligue-1/",
            "/pt/ligas/ligue-1/",
            "/leagues/world-cup/",
            "/es/ligas/mundial/",
            "/pt/ligas/copa-do-mundo/",
        )
    )
    guide_hub_urls = " | ".join(
        f"{SITE_URL}{path}"
        for path in (
            "/guides/",
            "/es/guias/",
            "/pt/guias/",
            "/guides/football-wordle-games/",
            "/es/guias/juegos-wordle-futbol/",
            "/pt/guias/jogos-wordle-futebol/",
            "/guides/how-to-play/",
            "/es/guias/como-jugar/",
            "/pt/guias/como-jogar/",
            "/pt/guias/alternativas-trivia-futebol-diaria/",
            "/guides/transfer-trivia-fact-check/",
            "/es/guias/verificacion-datos-fichajes/",
            "/guides/2-player-football-trivia/",
            "/es/guias/trivia-futbol-2-jugadores/",
        )
    )

    has_mol_override_en = mol_freshness_en != freshness_en
    mol_summary_clause = f" ({mol_freshness_en} for More or Less)" if has_mol_override_en else ""
    lines = [
        "# Playmaker — Daily Football & Soccer Trivia Arcade",
        (
            f"> Playmaker ({SITE_URL}/) is a free daily football & soccer trivia arcade "
            f"and football Wordle platform ({len(live_games)} daily puzzles in English ({SITE_URL}/), "
            f"Spanish ({SITE_URL}/es/), Portuguese ({SITE_URL}/pt/)). Resets {cadence}; Transfermarkt "
            f"through {freshness_en}{mol_summary_clause}."
        ),
        "",
        "## Hubs, Directories & Sitemaps",
        f"- **Primary Hubs (EN/ES/PT-BR):** {SITE_URL}/ | {SITE_URL}/es/ | {SITE_URL}/pt/",
        f"- **LatAm & Lusophone Hubs:** {SITE_URL}/pt/ligas/brasileirao/ | {SITE_URL}/pt/ligas/copa-libertadores/ | {SITE_URL}/leagues/brasileirao/ | {SITE_URL}/leagues/copa-libertadores/ | {SITE_URL}/es/ligas/brasileirao/ | {SITE_URL}/es/ligas/copa-libertadores/",
        f"- **Support & Legal (EN/ES/PT-BR):** {SITE_URL}/about.html | {SITE_URL}/contact.html | {SITE_URL}/marketing.html | {SITE_URL}/es/about.html | {SITE_URL}/es/contact.html | {SITE_URL}/es/marketing.html | {SITE_URL}/pt/about.html | {SITE_URL}/pt/contact.html | {SITE_URL}/pt/marketing.html | {SITE_URL}/pt/report-bug.html | {SITE_URL}/pt/privacy.html | {SITE_URL}/pt/terms.html",
        f"- **Leagues ({total_league_mode_pages} League x Mode Pages, EN/ES/PT; LaLiga / La Liga):** {league_hub_urls}",
        f"- **Directories ({total_entity_hubs} Hubs, EN/ES/PT):** {curated_entity_dir_urls} | {SITE_URL}/pt/clubes/ | {SITE_URL}/pt/selecoes/ | {SITE_URL}/pt/premios/",
        f"- **Honours & Awards (EN/ES/PT):** {SITE_URL}/awards/ballon-dor/ | {SITE_URL}/es/premios/balon-de-oro/ | {SITE_URL}/pt/premios/bola-de-ouro/ | {SITE_URL}/awards/champions-league-winners/ | {SITE_URL}/es/premios/ganadores-champions-league/ | {SITE_URL}/pt/premios/campeoes-champions-league/ | {SITE_URL}/awards/world-cup-winners/ | {SITE_URL}/es/premios/ganadores-mundial/ | {SITE_URL}/pt/premios/campeoes-copa-do-mundo/",
        f"- **Modifiers, World Cup Packs & Studio (EN/ES/PT):** {curated_play_modifier_urls} | {pt_play_modifier_urls}",
        f"- **Guides (EN/ES/PT):** {guide_hub_urls}",
        f"- **Trivia & Archives ({len(dated_archive_dates)}d EN/ES/PT):** {SITE_URL}/trivia/ | {SITE_URL}/es/trivia/ | {SITE_URL}/pt/trivia/ | {SITE_URL}/answers/ | {SITE_URL}/es/respuestas/ | {SITE_URL}/pt/respostas/",
        f"- **Catalog & Sitemaps:** {SITE_URL}/llms-full.txt | {SITE_URL}/sitemap.xml | {SITE_URL}/sitemap-core.xml | {SITE_URL}/sitemap-archive.xml",
    ]
    try:
        from scripts.i18n_locale import load_locales_registry
    except ImportError:
        from i18n_locale import load_locales_registry

    locales_reg = (
        load_locales_registry(os.path.join(root_dir, "data", "locales.json") if root_dir else None)
        if root_dir and os.path.exists(os.path.join(root_dir, "data", "locales.json"))
        else load_locales_registry()
    )
    locales_list = locales_reg.get("locales", ())
    locales_by_code = {loc["code"]: loc for loc in locales_list}

    lines.extend(
        [
            "",
            "## Locales",
            "",
            "| Locale | Code | Prefix | Hub URL | Game URL |",
            "|---|:---:|:---:|---|---|",
        ]
    )
    for loc_entry in locales_list:
        loc_code = loc_entry["code"]
        loc_name = loc_entry.get("name") or loc_code.upper()
        native_name = loc_entry.get("nativeName") or loc_name
        display_name = loc_name if native_name == loc_name else f"{loc_name} ({native_name})"
        url_prefix = loc_entry.get("urlPrefix", "")
        prefix_display = "`/`" if not url_prefix else f"`{url_prefix}`"
        hub_url = f"{SITE_URL}{url_prefix}/"
        game_pattern = f"`{url_prefix}/games/<id>.html`"
        lines.append(
            f"| {display_name} | `{loc_code}` | {prefix_display} | {hub_url} | {game_pattern} |"
        )

    en_game_names = locales_by_code.get("en", {}).get("llms", {}).get("gameNames", {})
    es_game_names = locales_by_code.get("es", {}).get("llms", {}).get("gameNames", {})
    pt_game_names = locales_by_code.get("pt", {}).get("llms", {}).get("gameNames", {})

    lines.extend(
        [
            "",
            f"## Daily Modes ({len(live_games)} — EN / ES / PT-BR)",
            "",
            "| EN | ES | PT-BR | Lives | EN URL | ES URL | PT-BR URL |",
            "|---|---|---|:---:|---|---|---|",
        ]
    )
    for g in live_games:
        gid = g["id"]
        name_en = en_game_names.get(gid) or get_game_locale_field(g, "name", "en")
        name_es = es_game_names.get(gid) or get_game_locale_field(g, "name", "es")
        name_pt = pt_game_names.get(gid) or get_game_locale_field(g, "name", "pt")
        lives_en = format_lives_label(g, lang="en")
        if g.get("initialLives", 5) == 0:
            lives_es = format_lives_label(g, lang="es")
            lives_str = f"{lives_en} / {lives_es}"
        else:
            lives_str = lives_en
        lines.append(
            f"| **{name_en}** | {name_es} | {name_pt} | {lives_str} | "
            f"{SITE_URL}/games/{gid}.html | {SITE_URL}/es/games/{gid}.html | {SITE_URL}/pt/games/{gid}.html |"
        )

    has_mol_override = (
        mol_freshness_en != freshness_en
        or mol_freshness_es != freshness_es
        or mol_freshness_pt != freshness_pt
    )
    lines.extend(
        [
            "",
            "## Key Facts & Verification",
            (
                "- **Data:** Transfermarkt since 1990 through "
                + (
                    f"{freshness_en} ({freshness_es} / {freshness_pt}) for {len(live_games) - 1} modes, "
                    f"{mol_freshness_en} ({mol_freshness_es} / {mol_freshness_pt}) for More or Less "
                    if has_mol_override
                    else f"{freshness_en} ({freshness_es} / {freshness_pt}) across all {len(live_games)} modes "
                )
                + "(+ UEFA/FIFA for Lin'em Up). "
                f"Review: {review_en} ({review_es} / {review_pt}); VAR."
            ),
            "- **Access:** 100% free, zero sign-up; localStorage stats.",
            (
                f"- **Daily/Weekly/All-Time Leaderboards & Community Benchmarks:** {len(live_games)} modes "
                "(1,400 pts/day), win rate, avg, Top X%."
            ),
            "- **Private Friend Leagues & Badges:** 6-char `?league=CODE` invites; % pick rarity; 18 Milestone Badges (Trophy Shelf).",
            (
                f"- **2-Player Pass & Play & Challenges:** Pass & Play (Pasa y Juega) on {len(pnp_modes_en)} modes "
                "(3/5/7 lives, shot clock, tie-breakers, Turn-by-Turn, series, cross-game switcher); Open Challenge (200 entries)."
            ),
            (
                "- **Archives & Studio:** 00:00 UTC resets, 90-day Archive Browser, Custom Puzzle Studio, "
                f"`.ics`, PNG scorecards, {len(dated_archive_dates)} EN/ES/PT archives ({SITE_URL}/sitemap-archive.xml)."
            ),
            "",
        ]
    )

    return "\n".join(lines)


def write_llms_txt(games, root_dir, build_date=None):
    out_path = os.path.join(root_dir, "llms.txt")
    content = render_llms_txt(games, root_dir=root_dir, build_date=build_date)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(content)
    return out_path


def render_robots_txt(root_dir=None):
    """Deterministically renders robots.txt from data/locales.json so all active locales stay in sync."""
    try:
        from scripts.i18n_locale import load_locales_registry
    except ImportError:
        from i18n_locale import load_locales_registry

    locales_path = os.path.join(root_dir, "data", "locales.json") if root_dir else None
    registry = (
        load_locales_registry(locales_path)
        if locales_path and os.path.exists(locales_path)
        else load_locales_registry()
    )
    locales = registry.get("locales", ())

    manifest_allows = [entry["manifestPath"] for entry in locales if entry.get("manifestPath")]
    game_wildcard_allows = [f"{entry.get('urlPrefix', '')}/games/*.html$" for entry in locales]
    transfer_dest_allows = [
        f"{entry.get('urlPrefix', '')}/games/transfer_destination.html$"
        for entry in locales
        if "transfer_destination" in entry.get("activeGames", ())
    ]

    hub_allows = []
    seen_hub = set(manifest_allows + game_wildcard_allows + transfer_dest_allows)
    for entry in locales:
        for pat in entry.get("robotsAllow", ()):
            if pat not in seen_hub:
                seen_hub.add(pat)
                hub_allows.append(pat)

    ai_allows = []
    seen_ai = set()
    for entry in locales:
        for pat in entry.get("robotsAiAllow", ()):
            if pat not in seen_ai:
                seen_ai.add(pat)
                ai_allows.append(pat)

    disallow_params = [
        "/*?c=",
        "/*&c=",
        "/*?challenge=",
        "/*&challenge=",
        "/*?league=",
        "/*&league=",
        "/*?d=",
        "/*&d=",
        "/*?utm_",
        "/*&utm_",
        "/*?oc=",
        "/*&oc=",
        "/*?mode=",
        "/*&mode=",
        "/*?p=",
        "/*&p=",
    ]
    disallow_internal = [
        "/templates/",
        "/data/",
        "/reports/",
        "/mockups/",
        "/video_engine/",
        "/gas/",
        "/gas_outreach/",
        "/docs/",
        "/scripts/",
        "/*.csv$",
        "/*.py$",
        "/*.ipynb$",
        "/*.pkl$",
    ]

    lines = [
        "User-agent: *",
        "Allow: /",
        "",
        "# Allow PWA manifests, game list JSON, and llms.txt / llms-full.txt for search engines and AI crawlers",
        *[f"Allow: {p}" for p in manifest_allows],
        "Allow: /games.json",
        "Allow: /games.json?*",
        "Allow: /llms.txt",
        "Allow: /llms-full.txt",
        *[f"Allow: {p}" for p in game_wildcard_allows],
        "",
        "# Explicitly allow canonical game endpoints, league hubs, evergreen guides, trivia banks, and answer hubs",
        *[f"Allow: {p}" for p in transfer_dest_allows],
        *[f"Allow: {p}" for p in hub_allows],
        "",
        "# Block parameterized challenge, league, day, share, and UTM URL variants to preserve crawl budget",
        *[f"Disallow: {p}" for p in disallow_params],
        "",
        "# Block internal build artifacts and non-public directories from crawling",
        *[f"Disallow: {p}" for p in disallow_internal],
        "",
        "# ── AI Search Engine Crawlers (Explicitly Allowed for GEO Citations) ──",
        "User-agent: GPTBot",
        "User-agent: OAI-SearchBot",
        "User-agent: ChatGPT-User",
        "User-agent: ClaudeBot",
        "User-agent: Claude-SearchBot",
        "User-agent: Claude-User",
        "User-agent: PerplexityBot",
        "User-agent: Perplexity-User",
        "User-agent: Applebot-Extended",
        "User-agent: Google-Extended",
        "Allow: /",
        "Allow: /llms.txt$",
        "Allow: /llms-full.txt$",
        *[f"Allow: {p}" for p in ai_allows],
        *[f"Disallow: {p}" for p in disallow_params],
        *[f"Disallow: {p}" for p in disallow_internal],
        "",
        "# ── Bulk Training Crawlers ──",
        "User-agent: CCBot",
        "Disallow: /",
        "",
        "User-agent: anthropic-ai",
        "Disallow: /",
        "",
        "User-agent: Bytespider",
        "Disallow: /",
        "",
        f"Sitemap: {SITE_URL}/sitemap.xml",
        "",
    ]
    return "\n".join(lines)


def write_robots_txt(root_dir):
    out_path = os.path.join(root_dir, "robots.txt")
    content = render_robots_txt(root_dir=root_dir)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(content)
    return out_path


MODE_STRATEGY_GUIDE_LINKS = {
    "more_or_less": {
        "en": {
            "href": "/guides/more-or-less-strategy/",
            "heading": "More or Less Strategy Guide",
            "summary": (
                "Master all 8 Transfermarkt count metrics, sliding-chain anchors, and "
                "high-percentage decision rules before risking your 5 lives."
            ),
            "cta": "Read Full More or Less Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-mas-o-menos/",
            "heading": "Guía de Estrategia de Más o Menos",
            "summary": (
                "Domina las 8 métricas verificadas de Transfermarkt, la mecánica de cadena "
                "deslizante y las comparaciones clave antes de arriesgar tus 5 vidas."
            ),
            "cta": "Leer Guía Completa de Más o Menos",
        },
    },
    "transfer_destination": {
        "en": {
            "href": "/guides/transfer-destination-strategy/",
            "heading": "Transfer Destination Strategy Guide",
            "summary": (
                "Learn reverse-chronological career tracing, how to read Euro fee and year "
                "clues, and how stepping-stone clubs unlock 5-life sweeps."
            ),
            "cta": "Read Full Transfer Destination Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-destino-de-fichaje/",
            "heading": "Guía de Estrategia de Destino de Fichaje",
            "summary": (
                "Domina el recorrido en orden cronológico inverso, la lectura de años e "
                "importes en euros (€) y los clubes puente para completar la trayectoria."
            ),
            "cta": "Leer Guía Completa de Destino de Fichaje",
        },
    },
    "linem_up": {
        "en": {
            "href": "/guides/linem-up-strategy/",
            "heading": "Lin'em Up Strategy Guide",
            "summary": (
                "Crack iconic starting XIs using formation geometry, shirt numbers, "
                "nationality clues, and UEFA/FIFA match-sheet verification rules."
            ),
            "cta": "Read Full Lin'em Up Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-once-inicial/",
            "heading": "Guía de Estrategia de Once Inicial",
            "summary": (
                "Resuelve alineaciones históricas combinando formación táctica, dorsales, "
                "nacionalidades y actas oficiales de UEFA, FIFA y ligas domésticas."
            ),
            "cta": "Leer Guía Completa de Once Inicial",
        },
    },
    "top_transfers": {
        "en": {
            "href": "/guides/top-transfers-strategy/",
            "heading": "Top Transfers Strategy Guide",
            "summary": (
                "Master club and 50-nation record boards, Euro (€) fee benchmarks, "
                "loan-exclusion rules, and VAR appeals across verified Transfermarkt records."
            ),
            "cta": "Read Full Top Transfers Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-top-fichajes/",
            "heading": "Guía de Estrategia de Top Fichajes",
            "summary": (
                "Domina rankings de clubes y 50 nacionalidades FIFA, importes en euros (€), "
                "exclusión de cesiones y apelaciones VAR con datos de Transfermarkt."
            ),
            "cta": "Leer Guía Completa de Top Fichajes",
        },
    },
    "club_connect": {
        "en": {
            "href": "/guides/club-connect-strategy/",
            "heading": "Club Connect Strategy Guide",
            "summary": (
                "Identify the mystery buying club from 5 ascending Euro (€) signings while "
                "protecting your 3 lives with smart fee and era clues."
            ),
            "cta": "Read Full Club Connect Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-conexion-de-clubes/",
            "heading": "Guía de Estrategia de Conexión de Clubes",
            "summary": (
                "Deduce el club comprador oculto con 5 fichajes ordenados en euros (€) "
                "protegiendo tus 3 vidas con pistas de año y club de origen."
            ),
            "cta": "Leer Guía Completa de Conexión de Clubes",
        },
    },
    "player_chain": {
        "en": {
            "href": "/guides/player-chain-strategy/",
            "heading": "Player Chain Strategy Guide",
            "summary": (
                "Link safe bridge players across verified clubs to unlock nationality and "
                "position clues and fire an instant-win Mystery Player guess."
            ),
            "cta": "Read Full Player Chain Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-cadena-de-jugadores/",
            "heading": "Guía de Estrategia de Cadena de Jugadores",
            "summary": (
                "Conecta jugadores puente entre clubes verificados para desbloquear pistas "
                "de nacionalidad y posición y adivinar al Jugador Misterioso."
            ),
            "cta": "Leer Guía Completa de Cadena de Jugadores",
        },
    },
    "teammates": {
        "en": {
            "href": "/guides/teammates-strategy/",
            "heading": "Teammates Strategy Guide",
            "summary": (
                "Identify 10 career teammates ordered from easiest to hardest using "
                "portraits, shared club eras, and unlimited guesses."
            ),
            "cta": "Read Full Teammates Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-companeros/",
            "heading": "Guía de Estrategia de Compañeros",
            "summary": (
                "Identifica 10 compañeros de plantel ordenados de más fácil a más difícil "
                "combinando retratos, camisetas y clubes compartidos sin límite de vidas."
            ),
            "cta": "Leer Guía Completa de Compañeros",
        },
    },
    "top_scorers": {
        "en": {
            "href": "/guides/top-scorers-strategy/",
            "heading": "Top Scorers Strategy Guide",
            "summary": (
                "Sweep verified Golden Boot, Pichichi, and UCL single-season top-10 "
                "leaderboards with 6 lives, nationality hints, and live Check VAR."
            ),
            "cta": "Read Full Top Scorers Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-maximos-goleadores/",
            "heading": "Guía de Estrategia de Máximos Goleadores",
            "summary": (
                "Domina las temporadas verificadas de Bota de Oro, Pichichi y Champions "
                "League con 6 vidas, pistas de nacionalidad y Revisar VAR."
            ),
            "cta": "Leer Guía Completa de Máximos Goleadores",
        },
    },
    "this_and_that": {
        "en": {
            "href": "/guides/this-and-that-strategy/",
            "heading": "This & That (Football Grid) Strategy Guide",
            "summary": (
                "Master Playmaker's dual-criteria football grid with 5 lives, club and "
                "nation overlaps, position hints, and live Check VAR appeals."
            ),
            "cta": "Read Full This & That Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-esto-y-aquello/",
            "heading": "Guía de Estrategia de Esto y Aquello (Cuadrícula de Fútbol)",
            "summary": (
                "Domina la cuadrícula de fútbol de doble criterio con 5 vidas, cruces de "
                "clubes y selecciones, pistas de posición y Revisar VAR."
            ),
            "cta": "Leer Guía Completa de Esto y Aquello",
        },
    },
    "played_with": {
        "en": {
            "href": "/guides/played-with-strategy/",
            "heading": "Played With (Guess the Player) Strategy Guide",
            "summary": (
                "Guess the mystery football player from 5 ranked teammates (20th to 1st) "
                "by cross-referencing shared club eras and international squads."
            ),
            "cta": "Read Full Played With Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-jugo-con/",
            "heading": "Guía de Estrategia de Jugó Con (Adivina el Jugador)",
            "summary": (
                "Adivina el jugador misterioso a partir de 5 compañeros frecuentes "
                "(del 20.º al 1.º) cruzando épocas, clubes y selecciones con 5 vidas."
            ),
            "cta": "Leer Guía Completa de Jugó Con",
        },
    },
    "passport_fc": {
        "en": {
            "href": "/guides/passport-fc-strategy/",
            "heading": "Passport FC Strategy Guide",
            "summary": (
                "Climb all 4 FIFA nationality tiers to The Unicorn (1-player nation) "
                "using primary-passport rules, position hints, and live Check VAR."
            ),
            "cta": "Read Full Passport FC Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-pasaporte-fc/",
            "heading": "Guía de Estrategia de Pasaporte FC",
            "summary": (
                "Supera los 4 niveles de nacionalidad FIFA hasta El Unicornio (1 jugador) "
                "con reglas de pasaporte primario, pistas de posición y Revisar VAR."
            ),
            "cta": "Leer Guía Completa de Pasaporte FC",
        },
    },
    "anyone_but": {
        "en": {
            "href": "/guides/anyone-but-strategy/",
            "heading": "Anyone But Strategy Guide",
            "summary": (
                "Clear all 3 inverse trivia tables with 5 lives by dodging the excluded "
                "superstar and spotting multi-table combo players with Check VAR."
            ),
            "cta": "Read Full Anyone But Strategy Guide",
        },
        "es": {
            "href": "/es/guias/estrategia-cualquiera-menos/",
            "heading": "Guía de Estrategia de Cualquiera Menos",
            "summary": (
                "Resuelve la trivia inversa de 3 tablas con 5 vidas evitando a la "
                "estrella excluida y usando combos multi-tabla y Revisar VAR."
            ),
            "cta": "Leer Guía Completa de Cualquiera Menos",
        },
    },
}


LLMS_FULL_LEAGUE_HUBS = [
    (
        "Leagues & Competitions Index / Índice de Ligas",
        "/leagues/",
        "/es/ligas/",
        "Directory of all {league_count} Transfermarkt-grounded football and soccer competition hubs (Premier League, La Liga, Champions League, Europa League, Serie A, Bundesliga, Ligue 1, and World Cup).",
    ),
    (
        "Premier League",
        "/leagues/premier-league/",
        "/es/ligas/premier-league/",
        "Verified 2012/13–2025/26 Golden Boot tables, record English club signings in Euros, and Premier League historic starting XIs.",
    ),
    (
        "La Liga / LaLiga",
        "/leagues/la-liga/",
        "/es/ligas/la-liga/",
        "Verified Pichichi top-scorer boards, Real Madrid/Barcelona/Atlético record fees, and LaLiga classic lineups.",
    ),
    (
        "UEFA Champions League",
        "/leagues/champions-league/",
        "/es/ligas/champions-league/",
        "Champions League single-season top scorers, knockout finalists in Lin'em Up / Once Inicial (133 matches), and marquee European transfers.",
    ),
    (
        "UEFA Europa League Trivia Hub / Hub de UEFA Europa League",
        "/leagues/europa-league/",
        "/es/ligas/europa-league/",
        "14 seasons (2012/13–2025/26) and 140 verified UEFA Europa League Top Scorers records from Transfermarkt with golden-boot leaders and multi-season standouts.",
    ),
    (
        "Serie A",
        "/leagues/serie-a/",
        "/es/ligas/serie-a/",
        "Capocannoniere leaderboards, Juventus/Inter/Milan/Napoli record permanent signings, and Serie A classic starting XIs.",
    ),
    (
        "Bundesliga",
        "/leagues/bundesliga/",
        "/es/ligas/bundesliga/",
        "Bundesliga top scorers, Bayern Munich and Borussia Dortmund record transfer tables, and German club classic lineups.",
    ),
    (
        "Ligue 1",
        "/leagues/ligue-1/",
        "/es/ligas/ligue-1/",
        "Ligue 1 scoring charts, PSG/Monaco/Lyon permanent transfer benchmarks (including Neymar €222.0M and Mbappé €180.0M), and French classic XIs.",
    ),
    (
        "World Cup / Mundial",
        "/leagues/world-cup/",
        "/es/ligas/mundial/",
        "International hub spanning all 8 World Cup champion nations, 50 FIFA nationality transfer leaderboards, CONMEBOL/Copa América/CONCACAF stars, and Passport FC.",
    ),
]


LLMS_FULL_GUIDES = [
    (
        "Guides Index / Índice de Guías",
        "/guides/",
        "/es/guias/",
        "Directory of all {guide_count} bilingual editorial, rules, fact-check, comparison, and per-mode strategy guides.",
    ),
    (
        "Best Daily Football Wordle Games / Juegos Wordle de Fútbol",
        "/guides/football-wordle-games/",
        "/es/guias/juegos-wordle-futbol/",
        "Objective comparison of 6 daily football Wordle formats (Career Path, Missing XI, Teammates, Transfer Fees, Dual-Criteria Grid, Inverse Trivia) across all 14 Playmaker modes.",
    ),
    (
        "How to Play All 14 Modes / Cómo Jugar los 14 Modos",
        "/guides/how-to-play/",
        "/es/guias/como-jugar/",
        "Complete rules manual covering lives labels, hint mechanics, 00:00 UTC resets, 7-day archive, and VAR appeals across all 14 daily modes.",
    ),
    (
        "Transfer Trivia Fact-Check / Verificación de Datos de Fichajes",
        "/guides/transfer-trivia-fact-check/",
        "/es/guias/verificacion-datos-fichajes/",
        "Transfermarkt-grounded myth-buster covering Euro (€) vs. GBP (£) fees, loan exclusions, Passport FC primary FIFA nationalities, goalkeeper (arquero) records, and Copa América, Copa Libertadores, and Liga MX transfer benchmarks.",
    ),
    (
        "More or Less Strategy Guide / Estrategia de Más o Menos",
        "/guides/more-or-less-strategy/",
        "/es/guias/estrategia-mas-o-menos/",
        "Deep tactical playbook for Playmaker's 10-round sliding stat chain: all 8 comparable integer metrics, non-tie guarantee, anchor carryover, and verified Transfermarkt career benchmarks.",
    ),
    (
        "Transfer Destination Strategy Guide / Estrategia de Destino de Fichaje",
        "/guides/transfer-destination-strategy/",
        "/es/guias/estrategia-destino-de-fichaje/",
        "Step-by-step reverse-chronological career tracing tactics, Euro fee and year decoding, stepping-stone club identification, and worked Transfermarkt examples.",
    ),
    (
        "Lin'em Up Strategy Guide / Estrategia de Once Inicial",
        "/guides/linem-up-strategy/",
        "/es/guias/estrategia-once-inicial/",
        "Missing-XI solving system across 360 verified historic matches using formation geometry, shirt numbers, nationality hints, dual-team guess checks, and UEFA/FIFA match sheets.",
    ),
    (
        "Top Transfers Strategy Guide / Estrategia de Top Fichajes",
        "/guides/top-transfers-strategy/",
        "/es/guias/estrategia-top-fichajes/",
        "Club and 50-nation record transfer strategy covering permanent-only fee rules, loan-to-permanent year timing, Euro normalization, Latin American national records, and live VAR appeals.",
    ),
    (
        "Club Connect Strategy Guide / Estrategia de Conexión de Clubes",
        "/guides/club-connect-strategy/",
        "/es/guias/estrategia-conexion-de-clubes/",
        "3-life buying-club deduction playbook covering ascending Euro (€) transfer fee sequencing, card hints, permanent-only rules, and Transfermarkt case studies.",
    ),
    (
        "Player Chain Strategy Guide / Estrategia de Cadena de Jugadores",
        "/guides/player-chain-strategy/",
        "/es/guias/estrategia-cadena-de-jugadores/",
        "Bridge-player chain strategy for unlocking nationality and position hints, timing instant-win Mystery Player guesses, and avoiding club-overlap traps.",
    ),
    (
        "Teammates Strategy Guide / Estrategia de Compañeros",
        "/guides/teammates-strategy/",
        "/es/guias/estrategia-companeros/",
        "Unlimited-guess portrait and shared-club deduction guide for recognizing all 10 career teammates ordered from easiest to hardest.",
    ),
    (
        "Top Scorers Strategy Guide / Estrategia de Máximos Goleadores",
        "/guides/top-scorers-strategy/",
        "/es/guias/estrategia-maximos-goleadores/",
        "6-life single-season scoring leaderboard guide covering Golden Boot, Pichichi, and UCL campaigns from 2012/13 through 2025/26 with nationality hints and VAR tie checks.",
    ),
    (
        "This & That Strategy Guide (Football Grid) / Estrategia de Esto y Aquello (Cuadrícula de Fútbol)",
        "/guides/this-and-that-strategy/",
        "/es/guias/estrategia-esto-y-aquello/",
        "Dual-criteria football grid strategy for solving club-plus-club and club-plus-nation intersections with 5 lives, position hints, and Check VAR appeals.",
    ),
    (
        "Played With Strategy Guide (Guess the Player) / Estrategia de Jugó Con (Adivina el Jugador)",
        "/guides/played-with-strategy/",
        "/es/guias/estrategia-jugo-con/",
        "5-card ranked teammate deduction guide for guessing the mystery football player from their 20th to 1st most frequent career teammates.",
    ),
    (
        "Passport FC Strategy Guide / Estrategia de Pasaporte FC",
        "/guides/passport-fc-strategy/",
        "/es/guias/estrategia-pasaporte-fc/",
        "4-tier FIFA primary nationality guide for climbing from high-population nations to The Unicorn (1-player nation) across 1,440 verified rows with Check VAR.",
    ),
    (
        "Anyone But Strategy Guide / Estrategia de Cualquiera Menos",
        "/guides/anyone-but-strategy/",
        "/es/guias/estrategia-cualquiera-menos/",
        "Inverse football trivia playbook for clearing 3 concurrent criteria tables without naming the excluded superstar, using multi-table combo players and Check VAR.",
    ),
    (
        "Daily Football Trivia Alternatives / Alternativas de Trivia de Fútbol Diaria",
        "/guides/daily-football-trivia-alternatives/",
        "/es/guias/alternativas-trivia-futbol-diaria/",
        "Neutral comparison guide benchmarking Playmaker against playfootball.games, futbol-11.com, unicornergame.lol, dailyfootballgames.com, and topbins.games across active modes, EN/ES parity, zero-sign-up play, and Transfermarkt VAR provenance.",
    ),
    (
        "2-Player Football Trivia & Pass & Play Guide / Guía de Trivia de Fútbol para 2 Jugadores",
        "/guides/2-player-football-trivia/",
        "/es/guias/trivia-futbol-2-jugadores/",
        "Complete rules and strategy guide for Playmaker's 2-Player Pass & Play local multiplayer across {pnp_count} modes ({pnp_modes_en}), optional turn shot clock (Off/15s/30s/45s), deterministic tie-breakers, cumulative session series counter, result-modal cross-game switcher, Open Challenge live leaderboards (up to 200 entries), .ics reminders, and PNG scorecards.",
    ),
    (
        "Football Trivia Mistakes & VAR Traps / Errores y Trampas de Trivia de Fútbol",
        "/guides/football-trivia-mistakes/",
        "/es/guias/errores-trivia-futbol/",
        "Comprehensive 16-chapter VAR-backed reference guide (4,500+ words in EN & ES) covering loan vs. permanent fees, Euro vs. Pound conversions, academy vs. senior appearances, dual-nationality caps, competition-era cutoffs, buy-back & swap valuations, free Bosman transfers, UCL vs. Europa League rules, Ballon d'Or eligibility eras, LatAm-to-Europe bridges, winter window cutoffs, shared appearances vs. squad membership, club name aliases, caps vs. club appearances, market value vs. transfer fees, and Anyone But inverse trivia.",
    ),
    (
        "Football Trivia Bank / Banco de Preguntas de Trivia",
        "/trivia/",
        "/es/trivia/",
        "Curated evergreen football trivia Q&A bank grounded in verified Transfermarkt transfer, goalscoring, and appearance records.",
    ),
    (
        "Yesterday's Answers & Dated Answer Archives / Respuestas de Ayer y Archivo por Fecha",
        "/answers/",
        "/es/respuestas/",
        "Daily updated recap of yesterday's verified Playmaker puzzle answers, links to dated answer archives, and direct access to the playable 7-day game archive.",
    ),
]


LLMS_FULL_ENTITY_DIRECTORY_HUBS = [
    (
        "Global Club Hubs Directory / Directorio de 40 Clubes",
        "/clubs/",
        "/es/clubes/",
        "Bilingual parent directory of all 40 verified club hubs across Europe and Latin America with Transfermarkt record signings, Passport FC stamps, Lin'em Up classics, and club legends.",
    ),
    (
        "World Cup Nations Directory / Directorio de 16 Selecciones",
        "/nations/",
        "/es/selecciones/",
        "Bilingual parent directory of all 16 national team hubs (8 World Cup champions + 8 World Cup 2026 contenders).",
    ),
    (
        "Football Awards & Honours Directory / Directorio de Premios y Honores",
        "/awards/",
        "/es/premios/",
        "Bilingual parent directory of Playmaker's Wikidata-verified honours hubs: Ballon d'Or, UEFA Champions League Winners (521), and FIFA World Cup Winners (206).",
    ),
]

LLMS_FULL_PLAY_MODIFIER_HUBS = [
    (
        "Pass & Play (2-Player Local Mode) / Pasa y Juega",
        "/play/pass-and-play/",
        "/es/jugar/pasa-y-juega/",
        "Instant zero-sign-up 2-player local football trivia launcher across {pnp_count} turn-based modes on one device.",
    ),
    (
        "Online Challenge (Seeded 1v1 Links) / Reto Online",
        "/play/online-challenge/",
        "/es/jugar/reto-online/",
        "Async online football trivia challenge launcher across all {mode_count} daily modes with identical puzzle seeds.",
    ),
    (
        "Unlimited Practice (83 League Packs) / Práctica Ilimitada",
        "/play/practice/",
        "/es/jugar/practica/",
        "Unlimited practice launcher across 7 competitions and 83 Transfermarkt-verified league-mode packs.",
    ),
    (
        "Custom Puzzle Studio (Stateless #cp= Builder) / Estudio de Retos Personalizados",
        "/play/create/",
        "/es/jugar/crear/",
        "Zero-sign-up custom football trivia builder for Club Connect, Played With, and Transfer Destination with verified catalog validation and stateless #cp= share links.",
    ),
]

LLMS_FULL_ENTITY_HUBS = [
    (
        "Real Madrid Club Hub",
        "/clubs/real-madrid/",
        "/es/clubes/real-madrid/",
        "Verified Real Madrid Transfermarkt record signings, Passport FC nationality stamps, Clásico & UCL Lin'em Up lineups, and club legends.",
    ),
    (
        "Barcelona Club Hub",
        "/clubs/barcelona/",
        "/es/clubes/barcelona/",
        "Verified FC Barcelona Transfermarkt record signings, Passport FC stamps, iconic European lineups, and club legends.",
    ),
    (
        "Arsenal Club Hub",
        "/clubs/arsenal/",
        "/es/clubes/arsenal/",
        "Verified Arsenal Euro (€) transfer records, Passport FC nationality stamps, classic Premier League lineups, and club legends.",
    ),
    (
        "Manchester United Club Hub",
        "/clubs/manchester-united/",
        "/es/clubes/manchester-united/",
        "Verified Manchester United record transfers in Euros, Passport FC stamps, historic Old Trafford lineups, and club legends.",
    ),
    (
        "Liverpool Club Hub",
        "/clubs/liverpool/",
        "/es/clubes/liverpool/",
        "Verified Liverpool Transfermarkt record signings updated to June 2026, Passport FC stamps, European night lineups, and club legends.",
    ),
    (
        "Bayern Munich Club Hub",
        "/clubs/bayern-munich/",
        "/es/clubes/bayern-munich/",
        "Verified Bayern Munich Bundesliga-leading transfers, Passport FC stamps, 50+ Lin'em Up classics, and club legends.",
    ),
    (
        "AC Milan Club Hub",
        "/clubs/ac-milan/",
        "/es/clubes/ac-milan/",
        "Verified AC Milan Transfermarkt signings across Serie A eras, Passport FC stamps, San Siro lineups, and club legends.",
    ),
    (
        "Juventus Club Hub",
        "/clubs/juventus/",
        "/es/clubes/juventus/",
        "Verified Juventus Serie A record transfers, Passport FC stamps, historic Turin lineups, and club legends.",
    ),
    (
        "Chelsea Club Hub",
        "/clubs/chelsea/",
        "/es/clubes/chelsea/",
        "Verified Chelsea Transfermarkt record signings, Passport FC stamps, Champions League lineups, and Stamford Bridge legends.",
    ),
    (
        "Manchester City Club Hub",
        "/clubs/manchester-city/",
        "/es/clubes/manchester-city/",
        "Verified Manchester City Transfermarkt signings, Passport FC stamps, treble-era lineups, and Etihad legends.",
    ),
    (
        "Paris Saint-Germain Club Hub",
        "/clubs/paris-saint-germain/",
        "/es/clubes/paris-saint-germain/",
        "Verified Paris Saint-Germain world-record Transfermarkt signings, Passport FC stamps, Ligue 1 & UCL lineups, and Paris legends.",
    ),
    (
        "Inter Milan Club Hub",
        "/clubs/inter-milan/",
        "/es/clubes/inter-milan/",
        "Verified Inter Milan Transfermarkt signings, Passport FC stamps, iconic Serie A lineups, and Nerazzurri legends.",
    ),
    (
        "Atletico Madrid Club Hub",
        "/clubs/atletico-madrid/",
        "/es/clubes/atletico-madrid/",
        "Verified Atletico Madrid Transfermarkt record signings, Passport FC stamps, Champions League lineups, and Rojiblanco legends.",
    ),
    (
        "Borussia Dortmund Club Hub",
        "/clubs/borussia-dortmund/",
        "/es/clubes/borussia-dortmund/",
        "Verified Borussia Dortmund Transfermarkt signings, Passport FC stamps, Der Klassiker lineups, and Signal Iduna Park legends.",
    ),
    (
        "Tottenham Hotspur Club Hub",
        "/clubs/tottenham-hotspur/",
        "/es/clubes/tottenham-hotspur/",
        "Verified Tottenham Hotspur Transfermarkt record fees, Passport FC stamps, Premier League lineups, and Spurs legends.",
    ),
    (
        "Ajax Club Hub",
        "/clubs/ajax/",
        "/es/clubes/ajax/",
        "Verified four-time European champions Ajax Transfermarkt signings, Passport FC stamps, Champions League lineups, and Amsterdam legends.",
    ),
    (
        "AS Roma Club Hub",
        "/clubs/roma/",
        "/es/clubes/roma/",
        "Verified AS Roma Transfermarkt record signings, Passport FC nationality stamps, Serie A & European lineups, and Giallorossi legends.",
    ),
    (
        "Napoli Club Hub",
        "/clubs/napoli/",
        "/es/clubes/napoli/",
        "Verified SSC Napoli Transfermarkt record signings, Passport FC nationality stamps, Serie A lineups, and Stadio Maradona legends.",
    ),
    (
        "Benfica Club Hub",
        "/clubs/benfica/",
        "/es/clubes/benfica/",
        "Verified SL Benfica Transfermarkt record signings, Passport FC nationality stamps, European lineups, and Lisbon legends.",
    ),
    (
        "FC Porto Club Hub",
        "/clubs/porto/",
        "/es/clubes/porto/",
        "Verified FC Porto Transfermarkt record signings, Passport FC nationality stamps, Champions League lineups, and Dragão legends.",
    ),
    (
        "Sporting CP Club Hub",
        "/clubs/sporting-cp/",
        "/es/clubes/sporting-cp/",
        "Verified Sporting CP Transfermarkt record signings, Passport FC nationality stamps, European lineups, and Alvalade legends.",
    ),
    (
        "AS Monaco Club Hub",
        "/clubs/as-monaco/",
        "/es/clubes/as-monaco/",
        "Verified AS Monaco Transfermarkt record signings, Passport FC nationality stamps, Ligue 1 & Champions League lineups, and Principality legends.",
    ),
    (
        "Aston Villa Club Hub",
        "/clubs/aston-villa/",
        "/es/clubes/aston-villa/",
        "Verified Aston Villa Transfermarkt record signings, Passport FC nationality stamps, Premier League lineups, and Villa Park legends.",
    ),
    (
        "Bayer Leverkusen Club Hub",
        "/clubs/bayer-leverkusen/",
        "/es/clubes/bayer-leverkusen/",
        "Verified Bayer 04 Leverkusen Transfermarkt record signings, Passport FC nationality stamps, Bundesliga lineups, and BayArena legends.",
    ),
    (
        "Galatasaray Club Hub",
        "/clubs/galatasaray/",
        "/es/clubes/galatasaray/",
        "Verified Galatasaray Transfermarkt record signings, Passport FC nationality stamps, European lineups, and Istanbul legends.",
    ),
    (
        "Olympique Lyonnais Club Hub",
        "/clubs/lyon/",
        "/es/clubes/lyon/",
        "Verified Olympique Lyonnais Transfermarkt record signings, Passport FC nationality stamps, Ligue 1 & UCL lineups, and Lyon legends.",
    ),
    (
        "Newcastle United Club Hub",
        "/clubs/newcastle-united/",
        "/es/clubes/newcastle-united/",
        "Verified Newcastle United Transfermarkt record signings, Passport FC nationality stamps, Premier League lineups, and St James' Park legends.",
    ),
    (
        "Sevilla FC Club Hub",
        "/clubs/sevilla/",
        "/es/clubes/sevilla/",
        "Verified Sevilla FC Transfermarkt record signings, Passport FC nationality stamps, La Liga & Europa League lineups, and Nervión legends.",
    ),
    (
        "Celtic FC Club Hub",
        "/clubs/celtic/",
        "/es/clubes/celtic/",
        "Verified Celtic FC Transfermarkt record signings, Passport FC nationality stamps, European lineups, and Celtic Park legends.",
    ),
    (
        "West Ham United Club Hub",
        "/clubs/west-ham-united/",
        "/es/clubes/west-ham-united/",
        "Verified West Ham United Transfermarkt record signings, Passport FC nationality stamps, Premier League lineups, and East London legends.",
    ),
    (
        "Valencia CF Club Hub",
        "/clubs/valencia/",
        "/es/clubes/valencia/",
        "Verified Valencia CF Transfermarkt record signings, Passport FC nationality stamps, La Liga & UCL lineups, and Mestalla legends.",
    ),
    (
        "PSV Eindhoven Club Hub",
        "/clubs/psv-eindhoven/",
        "/es/clubes/psv-eindhoven/",
        "Verified PSV Eindhoven Transfermarkt record signings, Passport FC nationality stamps, European lineups, and Eindhoven legends.",
    ),
    (
        "Olympique de Marseille Club Hub",
        "/clubs/marseille/",
        "/es/clubes/marseille/",
        "Verified Olympique de Marseille Transfermarkt record signings, Passport FC nationality stamps, Ligue 1 lineups, and Vélodrome legends.",
    ),
    (
        "Villarreal CF Club Hub",
        "/clubs/villarreal/",
        "/es/clubes/villarreal/",
        "Verified Villarreal CF Transfermarkt record signings, Passport FC nationality stamps, La Liga & European lineups, and Yellow Submarine legends.",
    ),
    (
        "SS Lazio Club Hub",
        "/clubs/lazio/",
        "/es/clubes/lazio/",
        "Verified SS Lazio Transfermarkt record signings, Passport FC nationality stamps, Serie A lineups, and Biancocelesti legends.",
    ),
    (
        "ACF Fiorentina Club Hub",
        "/clubs/fiorentina/",
        "/es/clubes/fiorentina/",
        "Verified ACF Fiorentina Transfermarkt record signings, Passport FC nationality stamps, Serie A lineups, and Viola legends.",
    ),
    (
        "Everton FC Club Hub",
        "/clubs/everton/",
        "/es/clubes/everton/",
        "Verified Everton FC Transfermarkt record signings, Passport FC nationality stamps, Premier League lineups, and Goodison legends.",
    ),
    (
        "SE Palmeiras Club Hub",
        "/clubs/palmeiras/",
        "/es/clubes/palmeiras/",
        "Verified SE Palmeiras Transfermarkt record transfers, verified club legends, and cross-mode Brazilian trivia links.",
    ),
    (
        "River Plate Club Hub",
        "/clubs/river-plate/",
        "/es/clubes/river-plate/",
        "Verified Club Atlético River Plate Transfermarkt record transfers, verified Argentine legends, and cross-mode trivia links.",
    ),
    (
        "CR Flamengo Club Hub",
        "/clubs/flamengo/",
        "/es/clubes/flamengo/",
        "Verified CR Flamengo Transfermarkt record transfers, verified Brazilian legends, and cross-mode trivia links.",
    ),
    (
        "Brazil World Cup Hub / Selección de Brasil",
        "/nations/brazil/",
        "/es/selecciones/brasil/",
        "Five-time World Cup champions Brazil: Transfermarkt nationality transfer records, World Cup & UCL winners, and playable World Cup modes.",
    ),
    (
        "France World Cup Hub / Selección de Francia",
        "/nations/france/",
        "/es/selecciones/francia/",
        "Two-time World Cup champions France: Transfermarkt nationality transfer records, Les Bleus legends, and playable World Cup modes.",
    ),
    (
        "England World Cup Hub / Selección de Inglaterra",
        "/nations/england/",
        "/es/selecciones/inglaterra/",
        "1966 World Cup champions England: Transfermarkt Euro (€) transfer records, Three Lions legends, and playable World Cup modes.",
    ),
    (
        "Germany World Cup Hub / Selección de Alemania",
        "/nations/germany/",
        "/es/selecciones/alemania/",
        "Four-time World Cup champions Germany: Transfermarkt transfer records updated to June 2026, Mannschaft legends, and playable World Cup modes.",
    ),
    (
        "Argentina World Cup Hub / Selección de Argentina",
        "/nations/argentina/",
        "/es/selecciones/argentina/",
        "Three-time World Cup champions Argentina: Transfermarkt transfer records, Albiceleste World Cup icons, and playable World Cup modes.",
    ),
    (
        "Uruguay World Cup Hub / Selección de Uruguay",
        "/nations/uruguay/",
        "/es/selecciones/uruguay/",
        "Two-time World Cup champions Uruguay: Transfermarkt transfer records, Celeste legends, and playable World Cup modes.",
    ),
    (
        "Spain World Cup Hub / Selección de España",
        "/nations/spain/",
        "/es/selecciones/espana/",
        "2010 World Cup champions Spain: Transfermarkt transfer records, La Roja legends, and playable World Cup modes.",
    ),
    (
        "Italy World Cup Hub / Selección de Italia",
        "/nations/italy/",
        "/es/selecciones/italia/",
        "Four-time World Cup champions Italy: Transfermarkt transfer records, Azzurri legends, and playable World Cup modes.",
    ),
    (
        "Mexico World Cup Hub / Selección de México",
        "/nations/mexico/",
        "/es/selecciones/mexico/",
        "2026 World Cup co-hosts Mexico: Transfermarkt transfer records, El Tri legends, and playable World Cup modes.",
    ),
    (
        "Colombia World Cup Hub / Selección de Colombia",
        "/nations/colombia/",
        "/es/selecciones/colombia/",
        "Colombia national team hub: Transfermarkt transfer records, Los Cafeteros legends, and playable World Cup modes.",
    ),
    (
        "USA World Cup Hub / Selección de Estados Unidos",
        "/nations/usa/",
        "/es/selecciones/estados-unidos/",
        "2026 World Cup co-hosts USA (USMNT): Transfermarkt transfer records, American stars in Europe, and playable World Cup modes.",
    ),
    (
        "Portugal World Cup Hub / Selección de Portugal",
        "/nations/portugal/",
        "/es/selecciones/portugal/",
        "Euro 2016 champions Portugal: Transfermarkt transfer records, Seleção legends, and playable World Cup modes.",
    ),
    (
        "Netherlands World Cup Hub / Selección de Países Bajos",
        "/nations/netherlands/",
        "/es/selecciones/paises-bajos/",
        "Three-time World Cup finalists Netherlands: Transfermarkt transfer records, Oranje legends, and playable World Cup modes.",
    ),
    (
        "Croatia World Cup Hub / Selección de Croacia",
        "/nations/croatia/",
        "/es/selecciones/croacia/",
        "2018 World Cup runners-up Croatia: Transfermarkt transfer records, Vatreni legends, and playable World Cup modes.",
    ),
    (
        "Belgium World Cup Hub / Selección de Bélgica",
        "/nations/belgium/",
        "/es/selecciones/belgica/",
        "2018 World Cup bronze medallists Belgium: Transfermarkt transfer records, Red Devils legends, and playable World Cup modes.",
    ),
    (
        "Morocco World Cup Hub / Selección de Marruecos",
        "/nations/morocco/",
        "/es/selecciones/marruecos/",
        "2022 World Cup semi-finalists Morocco: Transfermarkt transfer records, Atlas Lions legends, and playable World Cup modes.",
    ),
    (
        "Ballon d'Or Winners Hub / Ganadores del Balón de Oro",
        "/awards/ballon-dor/",
        "/es/premios/balon-de-oro/",
        "Verified 1956–2025 Ballon d'Or winners hub backed by 47 resolved legends in Playmaker's honours registry with inline micro-trivia, nationality, and career timelines.",
    ),
    (
        "UEFA Champions League Winners Hub / Ganadores de la Champions League",
        "/awards/champions-league-winners/",
        "/es/premios/ganadores-champions-league/",
        "Verified UEFA Champions League winners hub backed by 521 resolved champions in Playmaker's honours registry with inline player-naming micro-trivia and nation filters.",
    ),
    (
        "FIFA World Cup Winners Hub / Campeones del Mundial",
        "/awards/world-cup-winners/",
        "/es/premios/ganadores-mundial/",
        "Verified FIFA World Cup winners hub backed by 206 resolved champions in Playmaker's honours registry with inline player-naming micro-trivia and nation filters.",
    ),
]


def render_llms_full_txt(games, root_dir=None, build_date=None):
    """Deterministically renders the comprehensive /llms-full.txt digest from games.json and generated hub/guide metadata."""
    live_games = get_live_games(games)
    cadence = get_daily_cadence_time(root_dir=root_dir)
    freshness_en = get_dataset_cutoff(lang="en", root_dir=root_dir)
    freshness_es = get_dataset_cutoff(lang="es", root_dir=root_dir)
    freshness_pt = get_dataset_cutoff(lang="pt", root_dir=root_dir)
    mol_freshness_en = get_dataset_cutoff(lang="en", game_id="more_or_less", root_dir=root_dir)
    mol_freshness_es = get_dataset_cutoff(lang="es", game_id="more_or_less", root_dir=root_dir)
    review_en = get_editorial_review_date(lang="en", root_dir=root_dir)
    review_es = get_editorial_review_date(lang="es", root_dir=root_dir)
    mode_count = len(live_games)
    total_urls, core_urls, dated_archive_urls = compute_canonical_sitemap_counts(
        games, root_dir=root_dir, build_date=build_date
    )
    dated_archive_dates = _resolve_dated_archive_dates(root_dir=root_dir, build_date=build_date)

    var_modes_en, fixed_modes_en = get_var_mode_lists(live_games, lang="en")
    var_modes_en_str = format_localized_list(var_modes_en, lang="en")
    fixed_modes_en_str = format_localized_list(fixed_modes_en, lang="en")
    pnp_games = [g for g in live_games if g.get("supportsPassAndPlay")]
    pnp_count = len(pnp_games)
    pnp_modes_en = [g["name"] for g in pnp_games]
    pnp_modes_en_str = format_localized_list(pnp_modes_en, lang="en")
    pnp_modes_bilingual_str = format_localized_list(
        [f"{g['name']} ({g.get('name_es', g['name'])})" for g in pnp_games], lang="en"
    )
    has_mol_override = (mol_freshness_en != freshness_en) or (mol_freshness_es != freshness_es)
    cutoff_summary_phrase = (
        f"{freshness_en} ({freshness_es}) for {mode_count - 1} modes and {mol_freshness_en} ({mol_freshness_es}) "
        f"for More or Less / Más o Menos"
        if has_mol_override
        else f"{freshness_en} ({freshness_es}) across all {mode_count} modes"
    )
    lines = [
        "# Playmaker — Full Machine-Readable Knowledge Base (llms-full.txt)",
        (
            f"> Playmaker ({SITE_URL}/) is an independent, 100% free, zero-sign-up daily football and soccer "
            f"trivia arcade featuring {mode_count} browser game modes in English ({SITE_URL}/) and Spanish "
            f"({SITE_URL}/es/). Daily puzzles reset at {cadence}, grounded in verified Transfermarkt dataset "
            f"records through {cutoff_summary_phrase} (plus official UEFA, FIFA, and domestic league match sheets for Lin'em Up / Once Inicial)."
        ),
        "",
        "## Platform Architecture & Verification Rules",
        f"- **Canonical Site:** {SITE_URL}/ (English) | {SITE_URL}/es/ (Spanish)",
        f"- **Summary Index:** {SITE_URL}/llms.txt",
        f"- **Full Knowledge Base:** {SITE_URL}/llms-full.txt",
        f"- **Sitemap:** {SITE_URL}/sitemap.xml (index: {SITE_URL}/sitemap-core.xml + {SITE_URL}/sitemap-archive.xml — {total_urls} canonical EN/ES URLs: {core_urls} core pages + {dated_archive_urls} rolling dated answer archives; zero playable archive URL leaks)",
        "- **Access & Privacy:** 100% free browser play with zero account creation, zero downloads, and local-only streak/progress persistence (localStorage).",
        f"- **Global Daily, Weekly & All-Time Leaderboard:** Zero-sign-up arcade leaderboard combining {mode_count}-mode normalized scoring (up to {mode_count * 100:,} points per day across all {mode_count} daily games) with Daily, Weekly, and All-Time standings views.",
        "- **Daily Community Benchmarks:** Real-time daily puzzle benchmarks in the post-game stats modal showing today's community win rate, average score, and each player's Top X% percentile rank.",
        "- **Private Friend Leagues:** Zero-sign-up private groups with 6-character join codes, `?league=CODE` invite links, and daily or weekly standings synced across completed daily puzzles.",
        "- **Live Per-Slot Pick Rarity:** Real-time per-slot rarity percentage badges and rarity score tiers (Unicorn, Deep Cut, Cult Hero, Crowd Favorite, Household Name) showing how rare each guess is against live community picks.",
        "- **18 Milestone Badges & Trophy Shelf:** 18 browser-saved badges (`localStorage`) across 5 categories (Arcade Streak, Total Wins, Clean Sweep, Precision Master, and Mode Explorer) displayed in the Trophy Shelf.",
        f"- **2-Player Pass & Play ({pnp_count} Modes):** Local same-device 2-Player Pass & Play (Pasa y Juega) is supported on {pnp_modes_bilingual_str} with in-memory turn state, configurable lives (3, 5, or 7), 1 hint per player per round, optional turn shot clock (Off, 15s, 30s, or 45s), deterministic tie-breakers (more lives left, then fewer hints used), cumulative session series counter, result-modal cross-game switcher, and optional league packs.",
        "- **Open Challenge Live Leaderboards:** Players can generate shareable Open Challenge links for any daily board with live group leaderboards supporting up to 200 entries per challenge without requiring accounts.",
        f"- **Custom Puzzle Studio:** Zero-sign-up browser puzzle builder ({SITE_URL}/play/create/ | {SITE_URL}/es/jugar/crear/ | {SITE_URL}/pt/jogar/criar/) for authoring and sharing custom football trivia challenges via encoded permalinks.",
        "- **Daily Calendar Reminders & PNG Scorecards:** Built-in recurring RFC 5545 `.ics` file download and Google Calendar deep links remind players of daily resets, while Canvas 2D PNG scorecards and emoji grids support instant social sharing.",
        f"- **Daily Schedule & Archive:** All {mode_count} daily puzzles reset simultaneously at {cadence} every day, with a playable 90-day Archive Browser modal.",
        (
            f"- **Data Freshness vs. Daily Cadence:** Daily puzzles rotate every day at {cadence}; "
            f"underlying Transfermarkt dataset snapshot covers records through {cutoff_summary_phrase} "
            f"(editorial review: {review_en} / {review_es})."
        ),
        "- **Transfer Fee Accounting:** Standardized in Euros (€) using Transfermarkt historical records. Top Transfers and Club Connect rank permanent non-loan transfers only (initial loan spells are excluded; permanent buyouts count in the permanent transfer year). Transfer Destination traces careers strictly in reverse chronological order.",
        "- **Nationality Rules:** Passport FC assigns each player to their primary FIFA nationality recorded on Transfermarkt across 1,440 verified club-nationality rows since 1990. Top Transfers tracks 50 FIFA nationalities including CONMEBOL, Copa América, and CONCACAF records.",
        f"- **VAR Appeal & Issue Reporting:** VAR-enabled modes ({var_modes_en_str}) provide an in-game Check VAR / Revisar VAR appeal workflow for disputed records; fixed-answer modes ({fixed_modes_en_str}) provide an in-game Report Issue button and /report-bug.html (/es/report-bug.html).",
        "",
        "## Trust & Utility Pages (EN / ES)",
        f"- **About & Methodology:** {SITE_URL}/about.html | {SITE_URL}/es/about.html",
        f"- **Contact & Support:** {SITE_URL}/contact.html | {SITE_URL}/es/contact.html",
        f"- **Press & Partner Hub:** {SITE_URL}/marketing.html | {SITE_URL}/es/marketing.html | {SITE_URL}/pt/marketing.html",
        f"- **Report a Bug / Data Error:** {SITE_URL}/report-bug.html | {SITE_URL}/es/report-bug.html",
        f"- **Privacy Policy:** {SITE_URL}/privacy.html | {SITE_URL}/es/privacy.html",
        f"- **Terms & Conditions:** {SITE_URL}/terms.html | {SITE_URL}/es/terms.html",
        "",
        f"## League & Competition Hubs ({sum(1 for _, ep, _, _ in LLMS_FULL_LEAGUE_HUBS if ep != '/leagues/')} Bilingual Pairs)",
        "",
    ]

    league_count = sum(1 for _, ep, _, _ in LLMS_FULL_LEAGUE_HUBS if ep != "/leagues/")
    guide_count = sum(
        1 for _, ep, _, _ in LLMS_FULL_GUIDES if ep.startswith("/guides/") and ep != "/guides/"
    )

    for title, en_path, es_path, summary in LLMS_FULL_LEAGUE_HUBS:
        formatted_summary = summary.format(league_count=league_count)
        lines.append(
            f"- **{title}:** {SITE_URL}{en_path} | {SITE_URL}{es_path} — {formatted_summary}"
        )

    lines.extend(
        [
            "",
            "## Editorial Guides, Strategy Playbooks, Trivia & Answers (EN / ES)",
            "",
        ]
    )

    for title, en_path, es_path, summary in LLMS_FULL_GUIDES:
        formatted_summary = summary.format(
            pnp_count=pnp_count,
            pnp_modes_en=pnp_modes_en_str,
            guide_count=guide_count,
        )
        lines.append(
            f"- **{title}:** {SITE_URL}{en_path} | {SITE_URL}{es_path} — {formatted_summary}"
        )

    lines.extend(
        [
            "",
            f"## Curated Playable League x Mode Pages ({len(CURATED_LEAGUE_MODE_ROUTES)} Bilingual Pairs)",
            "",
            *[
                f"- **{label}:** {SITE_URL}{en_path} | {SITE_URL}{es_path}"
                for label, en_path, es_path in CURATED_LEAGUE_MODE_ROUTES
            ],
            "",
            f"## Entity Parent Directory Indexes ({len(LLMS_FULL_ENTITY_DIRECTORY_HUBS)} Bilingual Pairs)",
            "",
            *[
                f"- **{title}:** {SITE_URL}{en_path} | {SITE_URL}{es_path} — {summary}"
                for title, en_path, es_path, summary in LLMS_FULL_ENTITY_DIRECTORY_HUBS
            ],
            "",
            f"## Curated Club & National Team Entity Hubs ({len(LLMS_FULL_ENTITY_HUBS)} Bilingual Pairs)",
            "",
            *[
                f"- **{title}:** {SITE_URL}{en_path} | {SITE_URL}{es_path} — {summary}"
                for title, en_path, es_path, summary in LLMS_FULL_ENTITY_HUBS
            ],
            "",
            f"## Playable Modifier Hubs ({len(LLMS_FULL_PLAY_MODIFIER_HUBS)} Bilingual Pairs)",
            "",
            *[
                f"- **{title}:** {SITE_URL}{en_path} | {SITE_URL}{es_path} — {summary.format(pnp_count=len(pnp_games), mode_count=mode_count)}"
                for title, en_path, es_path, summary in LLMS_FULL_PLAY_MODIFIER_HUBS
            ],
            "",
            f"## Dated Answer Archives ({len(dated_archive_dates)} Trilingual Triplets)",
            "",
            *[
                f"- **{d_str} UTC:** {SITE_URL}/answers/{d_str}/ | {SITE_URL}/es/respuestas/{d_str}/ | {SITE_URL}/pt/respostas/{d_str}/"
                for d_str in dated_archive_dates
            ],
        ]
    )

    lines.extend(
        [
            "",
            f"## Complete English Game Catalog ({mode_count} Live Modes)",
            "",
        ]
    )

    for idx, g in enumerate(live_games, start=1):
        gid = g["id"]
        lives_en = format_lives_label(g, lang="en")
        var_en = (
            "Automated Check VAR appeals enabled"
            if bool(g.get("supportsVar", True))
            else "Fixed-answer mode (use Report Issue / /report-bug.html)"
        )
        lines.extend(
            [
                f"### {idx}. {g['name']} (`{gid}`)",
                f"- **Direct URL:** {SITE_URL}/games/{gid}.html",
                f"- **Spanish Counterpart:** {SITE_URL}/es/games/{gid}.html ({g['name_es']})",
                f"- **Lives:** {lives_en}",
                f"- **Format:** {g.get('rulesFormat') or g['difficultyFormat']}",
                f"- **Data Source & Freshness:** {g['dataSource']} (updated to {g['freshnessDate']})",
                f"- **Database Coverage:** {g['databaseCoverage']}",
                f"- **Verification:** {var_en}",
            ]
        )
        if gid in MODE_STRATEGY_GUIDE_LINKS:
            guide_href = MODE_STRATEGY_GUIDE_LINKS[gid]["en"]["href"]
            lines.append(f"- **Dedicated Strategy Guide:** {SITE_URL}{guide_href}")
        lines.append(f"- **Overview:** {g['articleBody']}")
        lines.append("- **How to Play:**")
        for step_idx, step in enumerate(g.get("howToSteps", []), start=1):
            lines.append(f"  {step_idx}. **{step['name']}:** {step['text']}")
        lines.append("- **FAQs:**")
        for faq in g.get("faqs", []):
            lines.append(f"  - **Q:** {faq['question']} **A:** {faq['answer']}")
        lines.append("")

    lines.extend(
        [
            f"## Catálogo Completo en Español ({mode_count} Modos Activos)",
            "",
        ]
    )

    for idx, g in enumerate(live_games, start=1):
        gid = g["id"]
        lives_es = format_lives_label(g, lang="es")
        var_es = (
            "Apelaciones automáticas de Revisar VAR activas"
            if bool(g.get("supportsVar", True))
            else "Modo de respuesta fija (usa Reportar Problema o /es/report-bug.html)"
        )
        lines.extend(
            [
                f"### {idx}. {g['name_es']} (`{gid}`)",
                f"- **URL Directa:** {SITE_URL}/es/games/{gid}.html",
                f"- **Versión en Inglés:** {SITE_URL}/games/{gid}.html ({g['name']})",
                f"- **Vidas:** {lives_es}",
                f"- **Formato:** {g.get('rulesFormat_es') or g['difficultyFormat_es']}",
                f"- **Fuente y Actualización:** {g['dataSource_es']} (actualizado a {g['freshnessDate_es']})",
                f"- **Cobertura de Datos:** {g['databaseCoverage_es']}",
                f"- **Verificación:** {var_es}",
            ]
        )
        if gid in MODE_STRATEGY_GUIDE_LINKS:
            guide_href = MODE_STRATEGY_GUIDE_LINKS[gid]["es"]["href"]
            lines.append(f"- **Guía de Estrategia Dedicada:** {SITE_URL}{guide_href}")
        lines.append(f"- **Resumen:** {g['articleBody_es']}")
        lines.append("- **Cómo Jugar:**")
        for step_idx, step in enumerate(g.get("howToSteps_es", []), start=1):
            lines.append(f"  {step_idx}. **{step['name']}:** {step['text']}")
        lines.append("- **Preguntas Frecuentes:**")
        for faq in g.get("faqs_es", []):
            lines.append(f"  - **P:** {faq['question']} **R:** {faq['answer']}")
        lines.append("")

    from scripts.build_entity_hubs import PT_AWARD_ROUTES, PT_PILOT_ENTITY_ROUTES
    from scripts.jsonld_graph import CURATED_LEAGUE_MODE_PT_BY_EN

    pt_league_mode_urls_str = " | ".join(
        f"{SITE_URL}{pt_p}" for pt_p in CURATED_LEAGUE_MODE_PT_BY_EN.values()
    )
    pt_entity_urls_str = " | ".join(
        [
            f"{SITE_URL}/pt/clubes/",
            f"{SITE_URL}/pt/selecoes/",
            *[f"{SITE_URL}{pt_p}" for _, _, pt_p in PT_PILOT_ENTITY_ROUTES],
        ]
    )
    pt_award_urls_str = " | ".join(
        [
            f"{SITE_URL}/pt/premios/",
            *[f"{SITE_URL}{pt_p}" for _, _, pt_p in PT_AWARD_ROUTES],
        ]
    )
    freshness_pt = get_dataset_cutoff(lang="pt", root_dir=root_dir)
    lines.extend(
        [
            "## Português (PT-BR) & Hubs da América Latina",
            "",
            f"- **Arcade Diário PT-BR:** {SITE_URL}/pt/",
            f"- **Índice de Ligas PT-BR:** {SITE_URL}/pt/ligas/",
            f"- **Hubs LatAm (EN / ES / PT-BR):** {SITE_URL}/leagues/brasileirao/ | {SITE_URL}/es/ligas/brasileirao/ | {SITE_URL}/pt/ligas/brasileirao/ | {SITE_URL}/leagues/copa-libertadores/ | {SITE_URL}/es/ligas/copa-libertadores/ | {SITE_URL}/pt/ligas/copa-libertadores/",
            f"- **Hubs de Ligas & Torneios (PT-BR):** {SITE_URL}/pt/ligas/premier-league/ | {SITE_URL}/pt/ligas/la-liga/ | {SITE_URL}/pt/ligas/bundesliga/ | {SITE_URL}/pt/ligas/serie-a/ | {SITE_URL}/pt/ligas/ligue-1/ | {SITE_URL}/pt/ligas/champions-league/ | {SITE_URL}/pt/ligas/europa-league/ | {SITE_URL}/pt/ligas/copa-do-mundo/",
            f"- **Modos de Jogo PT-BR (Passa e Joga, Desafio Online, Prática, Criar Desafio):** {SITE_URL}/pt/jogar/passa-e-joga/ | {SITE_URL}/pt/jogar/desafio-online/ | {SITE_URL}/pt/jogar/pratica/ | {SITE_URL}/pt/jogar/criar/",
            f"- **Guias PT-BR:** {SITE_URL}/pt/guias/ | {SITE_URL}/pt/guias/jogos-wordle-futebol/ | {SITE_URL}/pt/guias/como-jogar/ | {SITE_URL}/pt/guias/verificacao-dados-transferencias/ | {SITE_URL}/pt/guias/alternativas-trivia-futebol-diaria/ | {SITE_URL}/pt/guias/trivia-futebol-2-jogadores/",
            f"- **Banco de Trivia & Respostas de Ontem PT-BR:** {SITE_URL}/pt/trivia/ | {SITE_URL}/pt/respostas/",
            f"- **Prêmios & Títulos (PT-BR):** {pt_award_urls_str}",
            f"- **Seleções & Clubes (PT-BR):** {pt_entity_urls_str}",
            f"- **{mode_count} Modos Diários PT-BR:** "
            + " | ".join(f"{SITE_URL}/pt/games/{g['id']}.html" for g in live_games),
            f"- **{len(CURATED_LEAGUE_MODE_PT_BY_EN)} Pacotes Jogáveis Liga × Modo PT-BR:** {pt_league_mode_urls_str}",
            f"- **Suporte, Imprensa & Páginas Legais PT-BR:** {SITE_URL}/pt/about.html | {SITE_URL}/pt/contact.html | {SITE_URL}/pt/marketing.html | {SITE_URL}/pt/report-bug.html | {SITE_URL}/pt/privacy.html | {SITE_URL}/pt/terms.html",
            f"- **Cobertura de Dados Verificados:** Registros verificados do Transfermarkt até {freshness_pt} (Brasileirão Série A `BRA1`, Copa Libertadores `CLI`, 20 clubes, 12 seleções da Copa e registros de Bola de Ouro, Champions League e Copa do Mundo).",
            "",
        ]
    )

    return "\n".join(lines)


def write_llms_full_txt(games, root_dir, build_date=None):
    out_path = os.path.join(root_dir, "llms-full.txt")
    content = render_llms_full_txt(games, root_dir=root_dir, build_date=build_date)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(content)
    return out_path


def _build_game_jsonld_graph(
    *,
    lang,
    video_game_name,
    description,
    game_url,
    home_label,
    home_url,
    game_label,
    genre,
    howto_name,
    howto_desc,
    steps_src,
    faqs_src,
    date_published=None,
    date_modified=None,
    games=None,
    supports_pass_and_play=False,
    image=None,
):
    resolved_lang = "pt-BR" if lang == "pt" else ("es" if lang == "es" else "en")
    node_lang = "pt" if lang == "pt" else ("es" if lang == "es" else "en")
    resolved_date_published = date_published or DATE_PUBLISHED
    resolved_date_modified = resolve_date_modified(date_modified)
    play_mode = ["SinglePlayer", "MultiPlayer"] if supports_pass_and_play else "SinglePlayer"
    number_of_players = {
        "@type": "QuantitativeValue",
        "minValue": 1,
        "maxValue": 2 if supports_pass_and_play else 1,
    }

    return {
        "@context": "https://schema.org",
        "@graph": [
            build_organization_node(games=games, lang=node_lang),
            build_website_node(lang=node_lang),
            {
                "@type": "VideoGame",
                "name": video_game_name,
                "description": description,
                "inLanguage": resolved_lang,
                "url": game_url,
                "image": image or SOCIAL_SHARE_URL,
                "datePublished": resolved_date_published,
                "dateModified": resolved_date_modified,
                "genre": genre,
                "gamePlatform": "Web",
                "operatingSystem": "Web",
                "playMode": play_mode,
                "numberOfPlayers": number_of_players,
                "applicationCategory": "GameApplication",
                "isAccessibleForFree": True,
                "isPartOf": {"@id": get_website_id(node_lang)},
                "author": {"@id": ORG_ID},
                "publisher": {"@id": ORG_ID},
                "offers": {
                    "@type": "Offer",
                    "price": "0",
                    "priceCurrency": "USD",
                },
            },
            build_breadcrumb_node([(home_label, home_url), (game_label, game_url)]),
            {
                "@type": "HowTo",
                "name": howto_name,
                "description": howto_desc,
                "step": [
                    {
                        "@type": "HowToStep",
                        "position": idx,
                        "name": step["name"],
                        "text": step["text"],
                    }
                    for idx, step in enumerate(steps_src, start=1)
                ],
            },
            build_faq_node(faqs_src),
        ],
    }


def build_game_jsonld_from_registry(
    game_id, lang="en", seo_metadata=None, games=None, date_modified=None
):
    """Builds the canonical Organization, WebSite, VideoGame, BreadcrumbList, HowTo, and FAQPage JSON-LD @graph from data/seo_metadata.json."""
    registry = seo_metadata if seo_metadata is not None else load_seo_metadata(strict=True)
    if game_id not in registry or lang not in registry[game_id]:
        raise ValueError(
            f"Missing SEO metadata entry in {SEO_METADATA_FILE} for game '{game_id}' ({lang})"
        )

    entry = registry[game_id][lang]
    ld = entry["jsonld"]
    game_url = entry["og_url"]
    home_url = ld["breadcrumb_home_url"]
    all_games = games if games is not None else _load_default_games()
    game_cfg = next((g for g in all_games if g.get("id") == game_id), {})
    date_published = game_cfg.get("launchDate") or DATE_PUBLISHED

    return _build_game_jsonld_graph(
        lang=lang,
        video_game_name=ld["video_game_name"],
        description=ld["video_game_description"],
        game_url=game_url,
        home_label=ld["breadcrumb_home"],
        home_url=home_url,
        game_label=ld["breadcrumb_game"],
        genre=ld["genre"],
        howto_name=ld["howto_name"],
        howto_desc=ld["howto_description"],
        steps_src=ld["howto_steps"],
        faqs_src=ld["faqs"],
        date_published=date_published,
        date_modified=date_modified,
        games=all_games,
        supports_pass_and_play=bool(game_cfg.get("supportsPassAndPlay", False)),
        image=entry.get("og_image") or SOCIAL_SHARE_URL,
    )


def build_game_jsonld(game_cfg, lang="en", games=None, date_modified=None, seo_metadata=None):
    gid = game_cfg["id"]
    registry = seo_metadata if seo_metadata is not None else load_seo_metadata()
    if registry and gid in registry and lang in registry[gid]:
        return build_game_jsonld_from_registry(
            gid,
            lang=lang,
            seo_metadata=registry,
            games=games,
            date_modified=date_modified,
        )

    is_es = lang == "es"
    date_published = game_cfg.get("launchDate") or DATE_PUBLISHED

    if is_es:
        hub_url = f"{SITE_URL}/es/"
        game_url = f"{SITE_URL}/es/games/{gid}.html"
        home_label = "Inicio"
        game_name = game_cfg["name_es"]
        video_game_name = game_cfg["title_es"].replace(" | Playmaker", "").strip()
        description = game_cfg["geoSummary_es"]
        genre = ["Trivia", "Deportes"]
        howto_name = f"Cómo jugar a {game_name}"
        howto_desc = f"Instrucciones paso a paso para jugar a {game_name} en Playmaker."
        steps_src = game_cfg["howToSteps_es"]
        faqs_src = game_cfg["faqs_es"]
    else:
        hub_url = f"{SITE_URL}/"
        game_url = f"{SITE_URL}/games/{gid}.html"
        home_label = "Home"
        game_name = game_cfg["name"]
        video_game_name = f"{game_name} — Daily Football Trivia Game"
        description = game_cfg["geoSummary"]
        genre = ["Trivia", "Sports"]
        howto_name = f"How to Play {game_name}"
        howto_desc = f"Step-by-step instructions for playing {game_name} on Playmaker."
        steps_src = game_cfg["howToSteps"]
        faqs_src = game_cfg["faqs"]

    fallback_lang = "pt" if lang == "pt" else ("es" if is_es else "en")
    candidate_og_rel = os.path.join("assets", "og", f"game-{gid}-{fallback_lang}.png")
    fallback_image = (
        f"{SITE_URL}/assets/og/game-{gid}-{fallback_lang}.png"
        if os.path.isfile(os.path.join(_ROOT_DIR, candidate_og_rel))
        else SOCIAL_SHARE_URL
    )

    return _build_game_jsonld_graph(
        lang="es" if is_es else "en",
        video_game_name=video_game_name,
        description=description,
        game_url=game_url,
        home_label=home_label,
        home_url=hub_url,
        game_label=game_name,
        genre=genre,
        howto_name=howto_name,
        howto_desc=howto_desc,
        steps_src=steps_src,
        faqs_src=faqs_src,
        date_published=date_published,
        date_modified=date_modified,
        games=games,
        supports_pass_and_play=bool(game_cfg.get("supportsPassAndPlay", False)),
        image=fallback_image,
    )


def render_game_jsonld_script(
    game_cfg, lang="en", indent="    ", games=None, date_modified=None, seo_metadata=None
):
    payload = json.dumps(
        build_game_jsonld(
            game_cfg,
            lang=lang,
            games=games,
            date_modified=date_modified,
            seo_metadata=seo_metadata,
        ),
        indent=2,
        ensure_ascii=False,
    )
    indented_payload = _indent_block(payload, indent)
    return f'{indent}<script type="application/ld+json">\n{indented_payload}\n{indent}</script>'


PT_PILOT_GAME_META = {
    "top_transfers": {
        "name": "Top Transferências",
        "tagline": "Adivinhe as 10 maiores contratações de um clube ou seleção.",
        "format": "Ranking de 10 contratações recordes em euros (€)",
        "article": (
            "Top Transferências é o desafio diário de mercado da bola do Playmaker onde você "
            "adivinha as 10 contratações mais caras da história de um clube ou de uma seleção em "
            "destaque. Cada rodada exibe dez espaços ocultos ordenados do maior valor pago até a "
            "décima maior compra definitiva. Digite e confirme jogadores pelo buscador antes de "
            "perder suas 5 vidas para revelar taxas verificadas em euros (€) do Transfermarkt, "
            "clubes envolvidos e ano da transferência, sem contar empréstimos. Se precisar de "
            "ajuda, libere dicas de valor ou ano. Jogue sozinho, duele em Passar e Jogar para 2 "
            "jogadores no mesmo aparelho ou compartilhe um Desafio Aberto ao vivo. Novos desafios "
            "reiniciam às 00:00 UTC com arquivo jogável dos últimos 7 dias."
        ),
        "coverage": "Transferências definitivas verificadas no Transfermarkt (atualizado até junho de 2026).",
    },
    "transfer_destination": {
        "name": "Destino da Transferência",
        "tagline": "Reconstrua a carreira de um craque clube a clube.",
        "format": "Linha do tempo inversa de transferências pagas",
        "article": (
            "Destino da Transferência é o quiz diário de trajetórias do Playmaker onde você "
            "reconstitui a carreira de um craque clube a clube em ordem cronológica inversa. Cada "
            "desafio começa no clube profissional mais recente do jogador e pede que você volte "
            "no tempo acertando cada clube anterior até chegar ao início da sua caminhada. Você "
            "tem 5 vidas para completar a linha do tempo com pistas de ano e valor em euros (€). "
            "Os dados verificados do Transfermarkt cobrem apenas transferências definitivas pagas "
            "no futebol profissional, excluindo empréstimos e transferências livres. Jogue solo, "
            "desafie um amigo em Passar e Jogar no mesmo aparelho ou envie um Desafio Aberto ao "
            "vivo. O jogo reinicia às 00:00 UTC com 7 dias de arquivo."
        ),
        "coverage": "Transferências definitivas pagas verificadas no Transfermarkt (atualizado até junho de 2026).",
    },
    "top_scorers": {
        "name": "Artilheiros",
        "tagline": "Nomeie os 10 maiores goleadores da liga ou clube.",
        "format": "Ranking dos 10 maiores artilheiros por temporada ou clube",
        "article": (
            "Artilheiros é o quiz diário do Playmaker que celebra os maiores goleadores do "
            "futebol europeu desde 2012/13 até 2025/26. Cada desafio apresenta um ranking de 10 "
            "artilheiros da Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Liga dos "
            "Campeões, Liga Europa ou tabelas de clubes no período pós-2012. Busque e confirme os "
            "atacantes corretos antes de perder suas 6 vidas para revelar o total oficial de gols, "
            "partidas disputadas e nacionalidade segundo o Transfermarkt. Use dicas de clube ou "
            "nacionalidade nas vagas mais difíceis. Jogue sozinho, dispute no modo Passar e Jogar "
            "para 2 jogadores ou compartilhe um Desafio Aberto ao vivo. Novos rankings abrem "
            "diariamente às 00:00 UTC com arquivo de 7 dias."
        ),
        "coverage": "Registros oficiais de artilharia do Transfermarkt desde 2012/13 (atualizado até junho de 2026).",
    },
    "club_connect": {
        "name": "Conexão de Clubes",
        "tagline": "5 jogadores, 1 clube contratou todos. Adivinhe o clube misterioso.",
        "format": "5 cartas de jogadores reveladas da contratação mais barata à mais cara",
        "article": (
            "Conexão de Clubes é o desafio diário de dedução do Playmaker onde cinco craques "
            "revelados levam você ao único clube misterioso que contratou todos eles. O tabuleiro "
            "exibe cinco cartas ordenadas da transferência mais barata em euros (€) até a "
            "contratação estrela, com o primeiro jogador aberto logo no início como pista inicial. "
            "Envie seu palpite de clube antes de perder suas 3 vidas: cada erro desconta uma vida "
            "e vira a carta seguinte mostrando valor, ano e posição. Baseado em registros "
            "definitivos verificados do Transfermarkt, o modo permite jogar sozinho, duelar em "
            "Passar e Jogar para 2 jogadores ou compartilhar um Desafio Aberto ao vivo, com "
            "reinício diário às 00:00 UTC e 7 dias de arquivo."
        ),
        "coverage": "Transferências definitivas verificadas no Transfermarkt (atualizado até junho de 2026).",
    },
    "player_chain": {
        "name": "Cadeia de Jogadores",
        "tagline": "Adivinhe o Jogador Misterioso conectando uma cadeia crescente de clubes.",
        "format": "Escada progressiva de clubes de carreira com dicas e vitória instantânea",
        "article": (
            "Cadeia de Jogadores é o puzzle diário de carreiras do Playmaker onde você descobre o "
            "Jogador Misterioso do Dia através de uma sequência crescente de clubes. Partindo de "
            "um clube inicial, avance degrau por degrau nomeando atletas que atuaram por todos os "
            "clubes visíveis na cadeia. Cada acerto libera o próximo clube e desbloqueia dicas "
            "opcionais de nacionalidade e posição. Você conta com 5 vidas para subir toda a escada "
            "ou conquistar vitória instantânea ao identificar o Jogador Misterioso antes do fim. "
            "Apoiado por históricos profissionais verificados do Transfermarkt, o jogo suporta "
            "modo solo, Passar e Jogar para 2 jogadores e Desafio Aberto ao vivo, com reinício às "
            "00:00 UTC e 7 dias de arquivo."
        ),
        "coverage": "Históricos de clubes profissionais e transferências verificados no Transfermarkt (junho de 2026).",
    },
    "played_with": {
        "name": "Jogou Com",
        "tagline": "5 companheiros revelados por jogos juntos. Adivinhe o craque misterioso.",
        "format": "5 cartas de companheiros do 20º ao #1 com mais partidas juntos",
        "article": (
            "Jogou Com é o jogo diário de dedução do Playmaker onde você identifica um craque "
            "misterioso por meio de cinco companheiros de equipe revelados em ordem crescente de "
            "partidas oficiais juntos por clubes desde 2012: o 20º, 10º, 5º, 2º e #1 parceiro mais "
            "frequente. Envie seus palpites pelo buscador com autocompletar antes de perder suas "
            "5 vidas. Cada erro custa uma vida e libera o próximo companheiro mais próximo, e você "
            "também pode pular para abrir uma nova pista. Baseado em registros oficiais de jogos "
            "em clubes do Transfermarkt, permite jogar sozinho, em Passar e Jogar para 2 jogadores "
            "ou em Desafio Aberto ao vivo, reiniciando às 00:00 UTC com arquivo de 7 dias."
        ),
        "coverage": "Partidas oficiais juntos por clubes desde 2012 verificadas no Transfermarkt (junho de 2026).",
    },
    "career_flight": {
        "name": "Voo de Carreira",
        "tagline": "Siga o mapa cronológico de voos e adivinhe o craque misterioso em 5 vidas.",
        "format": "Mapa SVG cronológico de voos com odômetro em km e dicas de temporada e valor",
        "article": (
            "Voo de Carreira é o jogo diário de dedução geográfica de futebol do Playmaker onde "
            "você descobre um jogador oculto acompanhando sua rota cronológica de transferências. "
            "Com coordenadas verificadas de 290 clubes em 55 países, cada desafio começa com o "
            "primeiro trajeto desenhado em um mapa SVG leve com cidades, bandeiras, modo de "
            "viagem e quilômetros acumulados. Você tem 5 vidas para acertar o nome no buscador; "
            "cada erro desbloqueia o próximo trecho cronológico e dicas opcionais de temporada e "
            "valor ajudam sem dar spoilers. Reinicia às 00:00 UTC com arquivo de 7 dias."
        ),
        "coverage": "Coordenadas verificadas de 290 clubes em 55 países e transferências pagas do Transfermarkt (junho de 2026).",
    },
    "linem_up": {
        "name": "Escalação",
        "tagline": "Monte os 11 titulares de uma partida histórica.",
        "format": "11 titulares no esquema tático oficial",
        "article": (
            "Escalação é o quiz diário de times titulares do Playmaker onde você reconstrói o XI "
            "inicial de grandes jogos históricos da Liga dos Campeões, Copa do Mundo e ligas "
            "nacionais. O campo tático exibe as duas equipes com seis titulares ocultos, três por "
            "lado, sem contar reservas. Usando pistas de posição, número da camisa e nacionalidade "
            "opcional, envie palpites verificados simultaneamente nos dois times antes de perder "
            "suas 5 vidas. Conferido no Transfermarkt junto a súmulas oficiais da UEFA, da FIFA e "
            "de ligas domésticas, o modo funciona sozinho, em Passar e Jogar para 2 jogadores com "
            "relógio opcional ou em Desafio Aberto ao vivo, com reinício às 00:00 UTC e arquivo "
            "de 7 dias."
        ),
        "coverage": "Súmulas e escalações titulares verificadas no Transfermarkt, UEFA e FIFA (junho de 2026).",
    },
    "passport_fc": {
        "name": "Passaporte FC",
        "tagline": "Complete 4 níveis de nacionalidades por um grande clube.",
        "format": "4 rodadas progressivas (Fácil, Médio, Difícil e O Unicórnio)",
        "article": (
            "Passaporte FC é o quiz diário de nacionalidades do Playmaker onde você carimba quatro "
            "selos progressivos ligados a um gigante do futebol mundial. Cada desafio combina um "
            "clube em destaque com quatro níveis crescentes de raridade: Fácil, Médio, Difícil e "
            "O Unicórnio, um país raro com apenas um ou dois atletas elegíveis na história do "
            "clube. Com 5 vidas, nomeie qualquer jogador que disputou jogos oficiais profissionais "
            "pelo clube desde 1990 representando a nacionalidade FIFA ativa segundo o "
            "Transfermarkt. Jogue sozinho, duele em Passar e Jogar para 2 jogadores no mesmo "
            "aparelho ou compartilhe um Desafio Aberto ao vivo. Um novo passaporte abre todo dia "
            "às 00:00 UTC com 7 dias de arquivo."
        ),
        "coverage": "Nacionalidade FIFA principal e jogos oficiais desde 1990 no Transfermarkt (junho de 2026).",
    },
    "this_and_that": {
        "name": "Isso e Aquilo",
        "tagline": "Nomeie todos os jogadores que cumprem ambas as regras na grade.",
        "format": "Grade de interseção com dois critérios simultâneos e dicas",
        "article": (
            "Isso e Aquilo é a grade diária de interseção de futebol do Playmaker onde você lista "
            "todos os jogadores que cumprem duas condições de carreira ao mesmo tempo. Os desafios "
            "combinam rivalidades entre dois clubes, pares de clube e nacionalidade, passagens por "
            "MLS e Liga Saudita e campeões de grandes títulos (Liga dos Campeões e Copa do Mundo "
            "1990–2026, Bola de Ouro 1956–2026). Pesquise nomes válidos para preencher todas as "
            "vagas antes de perder suas 5 vidas, usando dicas quando travar. Validado com dados do "
            "Transfermarkt e Wikidata, suporta modo solo, Passar e Jogar para 2 jogadores e "
            "Desafio Aberto ao vivo, renovando diariamente às 00:00 UTC com arquivo de 7 dias."
        ),
        "coverage": "Elencos, nacionalidades e títulos verificados no Transfermarkt e Wikidata (junho de 2026).",
    },
    "anyone_but": {
        "name": "Qualquer Um Menos",
        "tagline": "Trivia inversa: preencha 3 tabelas evitando o craque excluído.",
        "format": "Matriz de 3 tabelas simultâneas com combos multi-acerto",
        "article": (
            "Qualquer Um Menos é o desafio diário de trivia inversa do Playmaker onde você "
            "preenche três tabelas de critérios de carreira ao mesmo tempo evitando sempre o "
            "craque excluído do dia. Cada tabuleiro associa um ídolo proibido a três categorias "
            "como clubes compartilhados, marcas de transferência ou registros de gols. Com 5 vidas, "
            "envie jogadores válidos e ative combos multi-acerto quando um único nome satisfaz "
            "várias tabelas simultaneamente; selecionar o craque excluído exibe aviso sem descontar "
            "vida. Baseado em registros do Transfermarkt desde 1990, oferece modo solo, Passar e "
            "Jogar para 2 jogadores e Desafio Aberto ao vivo, com reinício diário às 00:00 UTC e "
            "arquivo de 7 dias."
        ),
        "coverage": "Carreiras, clubes e marcas verificadas no Transfermarkt desde 1990 (junho de 2026).",
    },
    "teammates": {
        "name": "Companheiros",
        "tagline": "Identifique 10 companheiros do craque do dia por fotos e clubes.",
        "format": "10 rodadas de fotos do maior ao menor valor de mercado máximo",
        "article": (
            "Companheiros é o desafio diário de 10 rodadas de retratos do Playmaker. Todos os dias "
            "destacamos uma estrela das cinco grandes ligas europeias e 10 ex-companheiros "
            "verificados da sua carreira, ordenados do maior ao menor valor de mercado máximo da "
            "Rodada 1 (mais fácil) até a Rodada 10 (mais difícil). Observe cada retrato oficial do "
            "Transfermarkt, digite o nome pelo autocompletar rápido ou pule quando travar, sem "
            "limite de vidas. Precisa de ajuda? Toque em Dica para revelar os clubes "
            "compartilhados, o total de jogos juntos e a posição. Jogue solo, em Passar e Jogar ou "
            "em Desafio Aberto ao vivo, com reinício diário às 00:00 UTC e 7 dias de arquivo."
        ),
        "coverage": "Retratos oficiais, valores de mercado e jogos juntos verificados no Transfermarkt (junho de 2026).",
    },
    "more_or_less": {
        "name": "Mais ou Menos",
        "tagline": "Compare valores, gols e marcas entre dois jogadores.",
        "format": "10 rodadas diárias de comparação direta",
        "article": (
            "Mais ou Menos é o desafio diário de comparação de estatísticas do Playmaker com uma "
            "sequência deslizante de 10 rodadas baseada em perfis verificados do Transfermarkt. A "
            "Rodada 1 exibe a métrica ativa do jogador base diante de um desafiante com número "
            "oculto, comparando valores de transferência em euros (€), gols ou marcas de carreira. "
            "Decida rapidamente se o desafiante tem um número maior ou menor antes de perder suas "
            "5 vidas; nenhum duelo termina empatado e o desafiante assume o lugar base na rodada "
            "seguinte. Jogue sozinho, duele em Passar e Jogar para 2 jogadores ou compartilhe um "
            "Desafio Aberto ao vivo, com reinício diário às 00:00 UTC e 7 dias de arquivo."
        ),
        "coverage": "Estatísticas de carreira e valores padronizados em euros (€) do Transfermarkt (junho de 2026).",
    },
    "footy_grid": {
        "name": "Grade Futebol",
        "tagline": "Complete a grade 3x3 de futebol em 9 palpites ou jogue 3 em linha.",
        "format": "Matriz 3x3 de futebol com 9 palpites, pontuação de raridade (0–900) e Passar e Jogar",
        "article": (
            "Grade Futebol é a grade diária 3x3 de trivia de futebol do Playmaker onde você "
            "preenche nove interseções de clubes, seleções, ligas e grandes títulos "
            "(Liga dos Campeões, Copa do Mundo e Bola de Ouro). Escolha qualquer casa, selecione "
            "um jogador verificado em até 9 palpites sem repetir nomes e busque a menor "
            "pontuação de raridade (0–900); escolhas abaixo de 15% brilham em âmbar. "
            "Cada desafio usa registros do Transfermarkt até junho de 2026 e honrarias do Wikidata, "
            "garantindo ao menos cinco respostas por casa e solução com nove atletas distintos. "
            "Jogue Passar e Jogar 2P X contra O no mesmo aparelho, com reinício às 00:00 UTC."
        ),
        "coverage": "Clubes sênior, seleções e 11 ligas verificadas no Transfermarkt (junho de 2026), além de títulos no Wikidata.",
    },
}


def render_game_article(game_cfg, lang="en", indent="            "):
    is_es = lang == "es"
    is_pt = lang == "pt"
    supports_var = bool(game_cfg.get("supportsVar", True))
    if is_pt:
        pt_meta = PT_PILOT_GAME_META.get(game_cfg["id"], {})
        pt_name = pt_meta.get("name", game_cfg["name"])
        heading = f"O que é {pt_name}?"
        body = pt_meta.get("article", game_cfg["articleBody"])
        cov_label = "Cobertura da Base de Dados:"
        cov_text = pt_meta.get("coverage", "Dados verificados do Transfermarkt até junho de 2026.")
        var_label = "Verificação VAR:" if supports_var else "Reportar Erro:"
        var_text = "Encontrou alguma divergência? Use o botão Revisar VAR ou reporte em /pt/report-bug.html."
    elif is_es:
        heading = f"¿Qué es {game_cfg['name_es']}?"
        body = game_cfg["articleBody_es"]
        cov_label = "Cobertura de la Base de Datos:"
        cov_text = game_cfg["databaseCoverage_es"]
        if supports_var:
            var_label = "Verificación VAR:"
            var_text = ES_VAR_TEXT
        else:
            var_label = "Reporte de Errores:"
            var_text = ES_REPORT_ISSUE_TEXT
    else:
        heading = f"What is {game_cfg['name']}?"
        body = game_cfg["articleBody"]
        cov_label = "Database Coverage:"
        cov_text = game_cfg["databaseCoverage"]
        if supports_var:
            var_label = "VAR Verification:"
            var_text = EN_VAR_TEXT
        else:
            var_label = "Issue Reporting:"
            var_text = EN_REPORT_ISSUE_TEXT

    raw = "\n".join(
        [
            '<article class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4">',
            '    <h2 class="font-headline text-xl uppercase italic text-accent tracking-wide">',
            f"        {_escape_text(heading)}",
            "    </h2>",
            '    <p class="font-body text-on-surface-variant text-sm leading-relaxed">',
            f"        {_escape_text(body)}",
            "    </p>",
            '    <div class="fa-geo-meta border-t border-white/5 pt-3 px-3 py-2.5 rounded-xl space-y-2 text-xs font-mono text-on-surface-variant">',
            f"        <p><strong>{_escape_text(cov_label)}</strong> {_escape_text(cov_text)}</p>",
            f"        <p><strong>{_escape_text(var_label)}</strong> {_escape_text(var_text)}</p>",
            "    </div>",
            "</article>",
        ]
    )
    return _indent_block(raw, indent)


_CACHED_SEO_METADATA = None


def load_seo_metadata(root_dir=None, path=None, strict=False):
    """Loads canonical data/seo_metadata.json registry (cached for default path)."""
    global _CACHED_SEO_METADATA
    use_default_cache = root_dir is None and path is None
    if use_default_cache and _CACHED_SEO_METADATA is not None:
        return _CACHED_SEO_METADATA

    if path is not None:
        seo_path = path
    else:
        base_dir = root_dir or _ROOT_DIR
        seo_path = os.path.join(base_dir, SEO_METADATA_FILE)

    if not os.path.exists(seo_path):
        if not strict:
            return {}
    with open(seo_path, encoding="utf-8") as f:
        data = json.load(f)
    if use_default_cache:
        _CACHED_SEO_METADATA = data
    return data


def render_scrollable_table_wrapper(table_html, heading_id, extra_classes="", indent="    "):
    """Wrap a data table in a keyboard-focusable accessible scroll region (WCAG 2.2 SC 2.1.1 / SC 2.4.7)."""
    classes = "overflow-x-auto fa-scroll-region"
    extra = str(extra_classes or "").strip()
    if extra:
        classes = f"{classes} {extra}"
    escaped_classes = html_lib.escape(classes, quote=True)
    escaped_id = html_lib.escape(str(heading_id), quote=True)
    return (
        f'{indent}<div class="{escaped_classes}" tabindex="0" role="region" aria-labelledby="{escaped_id}">\n'
        f"{table_html}\n"
        f"{indent}</div>"
    )


def render_game_quick_facts_table(game_cfg, lang="en", indent="            "):
    """
    Renders a static semantic 5-row quick-facts <table> grounded in games.json
    below </article> inside <!-- GEO:HOWTO_FAQ_START --> on all 22 EN and ES game pages.
    """
    is_es = lang == "es"
    is_pt = lang == "pt"
    lives_label = format_lives_label(game_cfg, lang=lang)
    max_back_days = int(game_cfg.get("maxBackDays", 7))

    if is_pt:
        pt_meta = PT_PILOT_GAME_META.get(game_cfg["id"], {})
        pt_name = pt_meta.get("name", game_cfg["name"])
        heading = f"Dados Rápidos de {pt_name}"
        fmt_val = pt_meta.get("format", game_cfg.get("rulesFormat", ""))
        source_val = "Transfermarkt (atualizado até junho de 2026)"
        rows = [
            ("Formato", fmt_val),
            ("Vidas", lives_label),
            ("Fonte de Dados", source_val),
            ("Reinício Diário", "00:00 UTC"),
            ("Arquivo de 7 Dias", f"Últimos {max_back_days} dias jogáveis"),
        ]
    elif is_es:
        heading = f"Datos Clave de {game_cfg['name_es']}"
        fmt_val = (
            game_cfg.get("rulesFormat_es")
            or game_cfg.get("difficultyFormat_es")
            or game_cfg.get("description_es", "")
        )
        data_source = game_cfg.get("dataSource_es", "Transfermarkt")
        freshness = game_cfg.get("freshnessDate_es", "junio de 2026")
        source_val = f"{data_source} (actualizado a {freshness})"
        rows = [
            ("Formato", fmt_val),
            ("Vidas", lives_label),
            ("Fuente de Datos", source_val),
            ("Reinicio Diario", "00:00 UTC"),
            ("Archivo de 7 Días", f"Últimos {max_back_days} días jugables"),
        ]
    else:
        heading = f"{game_cfg['name']} Quick Facts"
        fmt_val = (
            game_cfg.get("rulesFormat")
            or game_cfg.get("difficultyFormat")
            or game_cfg.get("description", "")
        )
        data_source = game_cfg.get("dataSource", "Transfermarkt")
        freshness = game_cfg.get("freshnessDate", "June 2026")
        source_val = f"{data_source} (updated to {freshness})"
        rows = [
            ("Format", fmt_val),
            ("Lives", lives_label),
            ("Data Source", source_val),
            ("Daily Reset", "00:00 UTC"),
            ("7-Day Archive", f"Last {max_back_days} days playable"),
        ]

    row_lines = []
    for label, value in rows:
        row_lines.extend(
            [
                "                <tr>",
                f'                    <th scope="row" class="py-2.5 pr-4 font-bold text-on-background whitespace-nowrap">{_escape_text(label)}</th>',
                f'                    <td class="py-2.5 pl-4 text-on-surface-variant">{_escape_text(value)}</td>',
                "                </tr>",
            ]
        )

    table_html = "\n".join(
        [
            '        <table aria-labelledby="quick-facts-heading" class="w-full text-left text-xs sm:text-sm font-mono text-on-surface-variant">',
            '            <tbody class="divide-y divide-white/5">',
            *row_lines,
            "            </tbody>",
            "        </table>",
        ]
    )
    raw = "\n".join(
        [
            '<section class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4" aria-labelledby="quick-facts-heading">',
            '    <h2 id="quick-facts-heading" class="font-headline text-xl uppercase italic text-accent tracking-wide">',
            f"        {_escape_text(heading)}",
            "    </h2>",
            render_scrollable_table_wrapper(
                table_html, heading_id="quick-facts-heading", indent="    "
            ),
            "</section>",
        ]
    )
    return _indent_block(raw, indent)


def render_game_howto_faq(game_cfg, lang="en", indent="            ", seo_metadata=None):
    """
    Renders visible 3-step How-To card and 3-item collapsible <details> FAQ accordion
    from the canonical data/seo_metadata.json registry (falling back to game_cfg) so
    visible HTML and JSON-LD HowTo/FAQPage remain strictly 1:1.
    """
    is_es = lang == "es"
    gid = game_cfg["id"]
    registry = seo_metadata if seo_metadata is not None else load_seo_metadata()
    ld_entry = registry.get(gid, {}).get(lang, {}).get("jsonld") if registry else None

    if ld_entry:
        howto_heading = ld_entry["howto_name"]
        steps_src = ld_entry["howto_steps"]
        faqs_src = ld_entry["faqs"]
    elif is_es:
        howto_heading = f"Cómo jugar a {game_cfg['name_es']}"
        steps_src = game_cfg.get("howToSteps_es", [])
        faqs_src = game_cfg.get("faqs_es", [])
    else:
        howto_heading = f"How to Play {game_cfg['name']}"
        steps_src = game_cfg.get("howToSteps", [])
        faqs_src = game_cfg.get("faqs", [])

    faq_heading = (
        "PERGUNTAS FREQUENTES"
        if lang == "pt"
        else ("PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS")
    )

    step_items = []
    for idx, step in enumerate(steps_src, start=1):
        step_items.extend(
            [
                '        <li class="flex items-start gap-3">',
                f'            <span class="shrink-0 inline-flex items-center justify-center px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 font-mono text-xs font-bold text-accent" aria-hidden="true">{idx:02d}</span>',
                '            <div class="min-w-0">',
                f'                <h3 class="font-title text-sm font-bold text-on-background">{_escape_text(step["name"])}</h3>',
                f'                <p class="font-body text-sm text-on-surface-variant leading-relaxed mt-1">{_escape_text(step["text"])}</p>',
                "            </div>",
                "        </li>",
            ]
        )

    faq_items = []
    for idx, faq in enumerate(faqs_src):
        open_attr = " open" if idx == 0 else ""
        faq_items.extend(
            [
                f'        <details class="fa-faq-item bg-surface/60 border border-white/10 rounded-2xl p-4 sm:p-5 group transition-colors"{open_attr}>',
                '            <summary class="min-h-[44px] flex items-center justify-between gap-3 font-title text-sm font-bold text-on-background cursor-pointer list-none group-open:text-accent transition-colors">',
                f"                <span>{_escape_text(faq['question'])}</span>",
                '                <svg class="w-4 h-4 shrink-0 text-on-surface-variant group-open:text-accent group-open:rotate-180 transition-transform" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M6 9l6 6 6-6"/></svg>',
                "            </summary>",
                '            <div class="mt-3 text-on-surface-variant font-body text-sm leading-relaxed">',
                f"                <p>{_escape_text(faq['answer'])}</p>",
                "            </div>",
                "        </details>",
            ]
        )

    quick_facts_block = render_game_quick_facts_table(game_cfg, lang=lang, indent="")
    sections = [
        quick_facts_block,
        '<section class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4" aria-labelledby="howto-heading">',
        '    <h2 id="howto-heading" class="font-headline text-xl uppercase italic text-accent tracking-wide">',
        f"        {_escape_text(howto_heading)}",
        "    </h2>",
        '    <ol class="space-y-4">',
        *step_items,
        "    </ol>",
        "</section>",
        '<section class="space-y-4" aria-labelledby="faq-heading">',
        f'    <h2 id="faq-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{_escape_text(faq_heading)}</h2>',
        '    <div class="space-y-3">',
        *faq_items,
        "    </div>",
        "</section>",
    ]
    strategy_guide = (
        None
        if lang == "pt"
        else MODE_STRATEGY_GUIDE_LINKS.get(gid, {}).get("es" if is_es else "en")
    )
    if strategy_guide:
        sections.extend(
            [
                '<section class="bg-surface/60 border border-accent/25 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4" aria-labelledby="strategy-guide-heading">',
                '    <div class="space-y-1.5">',
                '        <h2 id="strategy-guide-heading" class="font-headline text-xl uppercase italic text-accent tracking-wide">',
                f"            {_escape_text(strategy_guide['heading'])}",
                "        </h2>",
                f'        <p class="font-body text-sm text-on-surface-variant leading-relaxed">{_escape_text(strategy_guide["summary"])}</p>',
                "    </div>",
                f'    <a href="{_escape_attr(strategy_guide["href"])}" class="shrink-0 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-accent/15 border border-accent/40 text-accent font-mono text-xs font-bold uppercase tracking-wider hover:bg-accent/25 transition-colors">',
                f"        <span>{_escape_text(strategy_guide['cta'])}</span>",
                '        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>',
                "    </a>",
                "</section>",
            ]
        )
    league_editions = (
        None
        if lang == "pt"
        else PROMOTED_MODE_LEAGUE_LINKS.get(gid, {}).get("es" if is_es else "en")
    )
    if league_editions:
        mode_name = game_cfg.get("name_es") if is_es else game_cfg.get("name")
        if is_es:
            le_heading = f"Ediciones por Liga · {mode_name}"
            le_summary = f"Juega paquetes dedicados de {mode_name} por competición sin afectar tu racha diaria."
            all_leagues_href, all_leagues_label = "/es/ligas/", "Todas las Ligas"
        else:
            le_heading = f"{mode_name} League Editions"
            le_summary = f"Play dedicated {mode_name} competition packs without affecting your global daily streak."
            all_leagues_href, all_leagues_label = "/leagues/", "All Leagues"
        pill_lines = []
        for l_href, l_label in league_editions:
            pill_lines.append(
                f'        <a href="{_escape_attr(l_href)}" class="inline-flex items-center justify-between gap-2 min-h-[44px] px-3.5 py-2.5 rounded-xl bg-black/25 border border-white/10 hover:border-accent/40 hover:bg-white/5 text-on-background font-mono text-xs font-semibold transition-colors">'
                f"<span>{_escape_text(l_label)}</span>"
                f'<span class="material-symbols-outlined text-[15px] text-accent" aria-hidden="true">arrow_forward</span>'
                f"</a>"
            )
        sections.extend(
            [
                '<section class="bg-surface/60 border border-white/10 rounded-2xl p-5 sm:p-6 space-y-4" aria-labelledby="league-editions-heading">',
                '    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">',
                '        <div class="space-y-1">',
                '            <h2 id="league-editions-heading" class="font-headline text-xl uppercase italic text-accent tracking-wide">',
                f"                {_escape_text(le_heading)}",
                "            </h2>",
                f'            <p class="font-body text-sm text-on-surface-variant leading-relaxed">{_escape_text(le_summary)}</p>',
                "        </div>",
                f'        <a href="{all_leagues_href}" class="inline-flex items-center min-h-[44px] shrink-0 font-mono text-xs uppercase tracking-wider text-accent hover:underline font-bold">{_escape_text(all_leagues_label)} →</a>',
                "    </div>",
                '    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">',
                *pill_lines,
                "    </div>",
                "</section>",
            ]
        )
    raw = "\n".join(sections)
    return _indent_block(raw, indent)


def inject_game_geo_blocks(html_content, game_cfg, lang="en", seo_metadata=None):
    """Injects canonical JSON-LD, <article>, and visible How-To/FAQ blocks into a game HTML page."""
    if not game_cfg or "geoSummary" not in game_cfg or "articleBody" not in game_cfg:
        return html_content

    jsonld_script = render_game_jsonld_script(
        game_cfg, lang=lang, indent="    ", seo_metadata=seo_metadata
    )
    article_html = render_game_article(game_cfg, lang=lang, indent="            ")
    howto_faq_html = render_game_howto_faq(
        game_cfg, lang=lang, indent="            ", seo_metadata=seo_metadata
    )

    updated, _ = _replace_between_markers(
        html_content,
        "<!-- GEO:JSONLD_START -->",
        "<!-- GEO:JSONLD_END -->",
        jsonld_script,
    )
    updated, _ = _replace_between_markers(
        updated,
        "<!-- GEO:ARTICLE_START -->",
        "<!-- GEO:ARTICLE_END -->",
        article_html,
    )
    updated, _ = _replace_between_markers(
        updated,
        "<!-- GEO:HOWTO_FAQ_START -->",
        "<!-- GEO:HOWTO_FAQ_END -->",
        howto_faq_html,
    )
    return updated


def build_homepage_jsonld(games, lang="en", date_modified=None):
    live_games = get_live_games(games)
    mode_count = len(live_games)
    is_es = lang == "es"
    is_pt = lang == "pt"
    resolved_date_modified = resolve_date_modified(date_modified)

    if is_pt:
        hub_url = f"{SITE_URL}/pt/"
        website_name = "Playmaker"
        website_desc = (
            f"Jogue grátis {mode_count} modos diários de trivia de futebol no navegador sem cadastro: "
            "transferências, escalações, companheiros e artilheiros do Brasileirão, Libertadores e Europa."
        )
        list_name = "Modos de Jogo Diários do Playmaker em Português"
    elif is_es:
        hub_url = f"{SITE_URL}/es/"
        website_name = "Playmaker"
        website_desc = (
            f"Playmaker es un juego de fútbol y trivia diaria gratis en navegador sin registro: "
            f"{mode_count} modos de fichajes, alineaciones y goleadores. Juega ya."
        )
        list_name = "Modos de Juego Diarios de Playmaker"
    else:
        hub_url = f"{SITE_URL}/"
        website_name = "Playmaker"
        website_desc = (
            f"Play {mode_count} free daily football trivia games: transfers, lineups, "
            "teammates & scorers. Play solo, Pass & Play, or Open Challenge instantly—no sign-up."
        )
        list_name = "Playmaker Daily Football Trivia Game Modes"

    resolved_lang = "pt" if is_pt else ("es" if is_es else "en")
    faqs_src = build_homepage_faqs(games, lang=resolved_lang)
    if is_pt:
        feature_list = [
            f"{mode_count} modos diários gratuitos de trivia de futebol em português",
            "Reinício diário sincronizado às 00:00 UTC",
            "Arquivo jogável dos últimos 7 dias",
            "Modo Passa e Joga para 2 jogadores no mesmo aparelho",
            "Desafio Online com ranking compartilhável ao vivo",
            "Ligas Privadas de Amigos sem cadastro com códigos de 6 caracteres e links ?league=CODE",
            "Raridade de Escolha ao vivo por posição com percentuais e níveis de raridade",
            "Estante de Troféus com 18 medalhas de conquistas em 5 categorias salvas no navegador",
            "Revisão VAR instantânea baseada em registros verificados do Transfermarkt",
        ]
        screenshots = [
            f"{SITE_URL}/assets/social_share.png",
            f"{SITE_URL}/assets/og/default-pt.png",
        ]
    elif is_es:
        feature_list = [
            f"{mode_count} modos diarios gratuitos de trivia de fútbol",
            "Reinicio diario sincronizado a las 00:00 UTC",
            "Archivo jugable de los últimos 7 días",
            "Modo Pasa y Juega para 2 jugadores en un mismo dispositivo",
            "Reto Abierto con tabla compartible en directo",
            "Ligas Privadas de Amigos sin registro con códigos de 6 caracteres y enlaces ?league=CODE",
            "Rareza de Elección en vivo por casilla con porcentajes y niveles de rareza",
            "Vitrina de Trofeos con 18 insignias de hitos en 5 categorías guardadas en el navegador",
            "Revisar VAR instantáneo contra registros verificados de Transfermarkt",
        ]
        screenshots = [
            f"{SITE_URL}/assets/social_share.png",
            f"{SITE_URL}/assets/og/default-es.png",
        ]
    else:
        feature_list = [
            f"{mode_count} free daily football trivia game modes",
            "Synchronized 00:00 UTC daily puzzle reset",
            "7-day playable back-in-time archive",
            "2-Player Pass & Play local duel mode",
            "Open Challenge shareable live leaderboards",
            "Zero-sign-up Private Friend Leagues with 6-character join codes and ?league=CODE invite links",
            "Live Per-Slot Pick Rarity badges and rarity score tiers against live community picks",
            "Browser-saved Trophy Shelf with 18 Milestone Badges across 5 categories",
            "Check VAR instant fact-check appeals backed by Transfermarkt records",
        ]
        screenshots = [
            f"{SITE_URL}/assets/social_share.png",
            f"{SITE_URL}/assets/og/default-en.png",
        ]

    return {
        "@context": "https://schema.org",
        "@graph": [
            build_organization_node(games=games, lang=resolved_lang),
            build_website_node(
                lang=resolved_lang,
                name=website_name,
                description=website_desc,
                url=hub_url,
                date_published=DATE_PUBLISHED,
                date_modified=resolved_date_modified,
            ),
            {
                "@type": "WebApplication",
                "name": "Playmaker",
                "description": website_desc,
                "url": hub_url,
                "applicationCategory": "GameApplication",
                "operatingSystem": "Web",
                "inLanguage": "pt-BR" if is_pt else ("es" if is_es else "en"),
                "image": LOGO_URL,
                "screenshot": screenshots,
                "featureList": feature_list,
                "offers": {
                    "@type": "Offer",
                    "price": "0",
                    "priceCurrency": "USD",
                },
            },
            build_item_list_node(
                name=list_name,
                items=[
                    (
                        get_game_locale_field(g, "name", resolved_lang),
                        f"{SITE_URL}/pt/games/{g['id']}.html"
                        if is_pt
                        else (
                            f"{SITE_URL}/es/games/{g['id']}.html"
                            if is_es
                            else f"{SITE_URL}/games/{g['id']}.html"
                        ),
                    )
                    for g in live_games
                ],
                node_id=None,
            ),
            build_faq_node(faqs_src),
        ],
    }


def render_homepage_jsonld_script(games, lang="en", indent="    ", date_modified=None):
    payload = json.dumps(
        build_homepage_jsonld(games, lang=lang, date_modified=date_modified),
        indent=2,
        ensure_ascii=False,
    )
    indented_payload = _indent_block(payload, indent)
    return f'{indent}<script type="application/ld+json">\n{indented_payload}\n{indent}</script>'


ACCENT_HEX_TO_HUE = {
    "#00f0ff": "cyan",
    "#059669": "green",
    "#39ff14": "green",
    "#f59e0b": "amber",
    "#a3e635": "lime",
    "#e879f9": "fuchsia",
    "#0ea5e9": "cyan",
    "#38bdf8": "sky",
    "#f97316": "orange",
    "#10b981": "emerald",
    "#c084fc": "purple",
    "#a855f7": "purple",
    "#ff6699": "pink",
    "#ff94b8": "pink",
    "#ec4899": "pink",
    "#06b6d4": "teal",
    "#f43f5e": "rose",
    "#fb7185": "rose",
    "#0284c7": "blue",
    "#a5b4fc": "indigo",
    "#818cf8": "indigo",
    "#6366f1": "indigo",
    "#4338ca": "indigo",
}


def accent_hue_from_hex(accent_hex):
    return ACCENT_HEX_TO_HUE.get((accent_hex or "").strip().lower(), "green")


PT_HOME_TABLE_COPY = {
    "top_transfers": (
        "Adivinhe as 10 maiores contratações históricas em euros (€) de um clube ou seleção.",
        "Ranking Top 10 de transferências com pistas de valor e ano",
    ),
    "transfer_destination": (
        "Reconstrua os clubes anteriores de um craque passo a passo em ordem cronológica inversa.",
        "Linha do tempo inversa de transferências definitivas pagas",
    ),
    "top_scorers": (
        "Nomeie os 10 maiores artilheiros de uma temporada em uma grande liga ou clube desde 2012.",
        "Ranking Top 10 de gols com pistas de clube e nacionalidade",
    ),
    "club_connect": (
        "Identifique o único clube que contratou todos os 5 jogadores revelados progressivamente.",
        "5 pistas progressivas de jogadores com valor e ano da contratação",
    ),
    "player_chain": (
        "Deduza o Jogador Misterioso conectando uma cadeia crescente de clubes da carreira dele.",
        "Cadeia crescente de clubes com vitória instantânea ao acertar o craque",
    ),
    "played_with": (
        "Descubra o jogador misterioso a partir de 5 companheiros ordenados por jogos juntos.",
        "5 pistas de companheiros reveladas por total de partidas juntos",
    ),
    "passport_fc": (
        "Complete 4 níveis de nacionalidades verificadas até encontrar O Unicórnio.",
        "4 níveis crescentes de raridade com até 10 palpites",
    ),
    "this_and_that": (
        "Nomeie todos os jogadores que cumprem simultaneamente as duas condições da grade diária.",
        "Interseção diária de 2 critérios com verificação instantânea",
    ),
    "anyone_but": (
        "Trivia inversa: preencha 3 tabelas de clubes ou ligas evitando o craque excluído do dia.",
        "3 listas temáticas com um jogador proibido por desafio",
    ),
    "linem_up": (
        "Monte os 11 titulares de uma final ou clássico histórico diretamente no campo tático.",
        "Formação tática de 11 titulares com registros oficiais",
    ),
    "teammates": (
        "Identifique 10 companheiros de equipe do craque do dia usando fotos e clubes em comum.",
        "10 companheiros verificados com pistas visuais e de clube",
    ),
    "more_or_less": (
        "Compare valores de transferência, gols e marcas de carreira em 10 rodadas consecutivas.",
        "10 duelos rápidos de Maior ou Menor em dados verificados",
    ),
}


def render_homepage_noscript_cards(games, lang="en", indent="                "):
    live_games = get_live_games(games)
    is_es = lang == "es"
    is_pt = lang == "pt"
    resolved_lang = "pt" if is_pt else ("es" if is_es else "en")
    lines = ["<noscript>", '    <div class="col-span-2 space-y-4">']
    for g in live_games:
        gid = g["id"]
        hue = accent_hue_from_hex(g.get("accentHex", "#39ff14"))
        name = get_game_locale_field(g, "name", resolved_lang).upper()
        desc = get_game_locale_field(g, "description", resolved_lang)
        href = f"/pt/games/{gid}.html" if is_pt else f"games/{gid}.html"
        lines.extend(
            [
                f'        <a href="{href}" class="glass-card rounded-2xl p-6 block fa-accent-hover-{hue} transition-colors">',
                f'            <h4 class="font-headline text-2xl uppercase italic fa-accent-{hue}">{_escape_text(name)}</h4>',
                f'            <p class="text-on-surface-variant text-sm mt-2">{_escape_text(desc)}</p>',
                "        </a>",
            ]
        )
    lines.extend(["    </div>", "</noscript>"])
    return _indent_block("\n".join(lines), indent)


def render_homepage_overview_table(games, lang="en", indent="        "):
    live_games = get_live_games(games)
    is_es = lang == "es"
    is_pt = lang == "pt"

    if is_pt:
        heading = "MODOS DE JOGO DIÁRIOS E REGRAS"
        col_mode = "Modo de Jogo"
        col_obj = "Objetivo Principal"
        col_lives = "Vidas"
        col_fmt = "Formato e Dificuldade"
    elif is_es:
        heading = "MODOS DE JUEGO DIARIOS Y REGLAS"
        col_mode = "Modo de Juego"
        col_obj = "Objetivo Principal"
        col_lives = "Vidas"
        col_fmt = "Formato y Dificultad"
    else:
        heading = "DAILY GAME MODES & RULES OVERVIEW"
        col_mode = "Game Mode"
        col_obj = "Core Objective"
        col_lives = "Lives"
        col_fmt = "Difficulty & Format"

    rows = []
    for g in live_games:
        gid = g["id"]
        hue = accent_hue_from_hex(g.get("accentHex", "#39ff14"))
        if is_pt:
            name = get_game_locale_field(g, "name", "pt")
            pt_obj, pt_fmt = PT_HOME_TABLE_COPY.get(
                gid,
                (get_game_locale_field(g, "description", "pt"), "Desafio diário verificado"),
            )
            obj = g.get("rulesSummary_pt") or pt_obj
            fmt = g.get("rulesFormat_pt") or pt_fmt
            href = f"/pt/games/{gid}.html"
        elif is_es:
            name = g["name_es"]
            obj = g.get("rulesSummary_es") or g.get("geoSummary_es") or g.get("description_es", "")
            fmt = g.get("rulesFormat_es") or g.get("difficultyFormat_es") or ""
            href = f"games/{gid}.html"
        else:
            name = g["name"]
            obj = g.get("rulesSummary") or g.get("geoSummary") or g.get("description", "")
            fmt = g.get("rulesFormat") or g.get("difficultyFormat") or ""
            href = f"games/{gid}.html"
        lives_str = format_lives_label(g, lang=lang)
        rows.extend(
            [
                "                <tr>",
                f'                    <td class="py-1 pr-2 sm:pr-4 font-bold fa-accent-{hue}"><a href="{href}" class="inline-flex items-center min-h-[44px] hover:underline">{_escape_text(name)}</a></td>',
                f'                    <td class="py-2.5 px-2 sm:py-3 sm:px-4">{_escape_text(obj)}</td>',
                f'                    <td class="py-2.5 px-2 sm:py-3 sm:px-4 text-center font-bold text-on-background whitespace-nowrap">{_escape_text(lives_str)}</td>',
                f'                    <td class="py-2.5 pl-2 sm:py-3 sm:pl-4">{_escape_text(fmt)}</td>',
                "                </tr>",
            ]
        )

    table_html = "\n".join(
        [
            '        <table aria-labelledby="game-modes-overview-heading" class="w-full text-left text-[11px] sm:text-sm font-mono text-on-surface-variant">',
            "            <thead>",
            '                <tr class="border-b border-white/10 text-on-background uppercase text-[10px] sm:text-[11px] tracking-wider">',
            f'                    <th scope="col" class="py-2 pr-2 sm:py-2.5 sm:pr-4">{_escape_text(col_mode)}</th>',
            f'                    <th scope="col" class="py-2 px-2 sm:py-2.5 sm:px-4">{_escape_text(col_obj)}</th>',
            f'                    <th scope="col" class="py-2 px-2 sm:py-2.5 sm:px-4 text-center">{_escape_text(col_lives)}</th>',
            f'                    <th scope="col" class="py-2 pl-2 sm:py-2.5 sm:pl-4">{_escape_text(col_fmt)}</th>',
            "                </tr>",
            "            </thead>",
            '            <tbody class="divide-y divide-white/5">',
            *rows,
            "            </tbody>",
            "        </table>",
        ]
    )
    raw = "\n".join(
        [
            '<section class="space-y-4 min-w-0 max-w-full">',
            f'    <h2 id="game-modes-overview-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{_escape_text(heading)}</h2>',
            render_scrollable_table_wrapper(
                table_html,
                heading_id="game-modes-overview-heading",
                extra_classes="glass-card rounded-2xl p-3 sm:p-6 max-w-full min-w-0",
                indent="    ",
            ),
            "</section>",
        ]
    )
    return _indent_block(raw, indent)


def render_homepage_faqs(games, lang="en", indent="        "):
    is_es = lang == "es"
    is_pt = lang == "pt"
    resolved_lang = "pt" if is_pt else ("es" if is_es else "en")
    heading = (
        "PERGUNTAS FREQUENTES"
        if is_pt
        else ("PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS")
    )
    faqs_src = build_homepage_faqs(games, lang=resolved_lang)

    items = []
    for faq in faqs_src:
        items.extend(
            [
                '        <details class="glass-card rounded-xl px-4 py-1.5 group">',
                f'            <summary class="min-h-[44px] flex items-center font-title text-sm font-bold text-on-background cursor-pointer group-open:text-accent transition-colors">{_escape_text(faq["question"])}</summary>',
                '            <div class="mt-2 pb-2.5 text-on-surface-variant text-sm leading-relaxed">',
                f"                <p>{_escape_text(faq['answer'])}</p>",
                "            </div>",
                "        </details>",
            ]
        )

    section_open = (
        '<section aria-labelledby="pt-faq-heading" class="space-y-6">'
        if is_pt
        else '<section class="space-y-6">'
    )
    heading_attr = ' id="pt-faq-heading"' if is_pt else ""
    raw = "\n".join(
        [
            section_open,
            f'    <h2{heading_attr} class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{_escape_text(heading)}</h2>',
            '    <div class="space-y-4">',
            *items,
            "    </div>",
            "</section>",
        ]
    )
    return _indent_block(raw, indent)


# Canonical registry of all 12 mode strategy guides aligned with games.json.
# Each entry defines (href, footer_label, guide_label) per locale so sitewide
# footers and in-game strategy links share a single source of truth.
MODE_STRATEGY_GUIDE_REGISTRY = (
    (
        "more_or_less",
        {
            "en": (
                "/guides/more-or-less-strategy/",
                "More or Less Strategy",
                "More or Less Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-mas-o-menos/",
                "Estrategia Más o Menos",
                "Guía de Estrategia Más o Menos",
            ),
        },
    ),
    (
        "transfer_destination",
        {
            "en": (
                "/guides/transfer-destination-strategy/",
                "Transfer Destination Strategy",
                "Transfer Destination Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-destino-de-fichaje/",
                "Estrategia Destino de Fichaje",
                "Guía de Estrategia Destino de Fichaje",
            ),
        },
    ),
    (
        "linem_up",
        {
            "en": (
                "/guides/linem-up-strategy/",
                "Lin'em Up Strategy",
                "Lin'em Up Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-once-inicial/",
                "Estrategia Once Inicial",
                "Guía de Estrategia Once Inicial",
            ),
        },
    ),
    (
        "top_transfers",
        {
            "en": (
                "/guides/top-transfers-strategy/",
                "Top Transfers Strategy",
                "Top Transfers Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-top-fichajes/",
                "Estrategia Top Fichajes",
                "Guía de Estrategia Top Fichajes",
            ),
        },
    ),
    (
        "club_connect",
        {
            "en": (
                "/guides/club-connect-strategy/",
                "Club Connect Strategy",
                "Club Connect Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-conexion-de-clubes/",
                "Estrategia Conexión de Clubes",
                "Guía de Estrategia Conexión de Clubes",
            ),
        },
    ),
    (
        "player_chain",
        {
            "en": (
                "/guides/player-chain-strategy/",
                "Player Chain Strategy",
                "Player Chain Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-cadena-de-jugadores/",
                "Estrategia Cadena de Jugadores",
                "Guía de Estrategia Cadena de Jugadores",
            ),
        },
    ),
    (
        "teammates",
        {
            "en": (
                "/guides/teammates-strategy/",
                "Teammates Strategy",
                "Teammates Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-companeros/",
                "Estrategia Compañeros",
                "Guía de Estrategia Compañeros",
            ),
        },
    ),
    (
        "top_scorers",
        {
            "en": (
                "/guides/top-scorers-strategy/",
                "Top Scorers Strategy",
                "Top Scorers Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-maximos-goleadores/",
                "Estrategia Máximos Goleadores",
                "Guía de Estrategia Máximos Goleadores",
            ),
        },
    ),
    (
        "this_and_that",
        {
            "en": (
                "/guides/this-and-that-strategy/",
                "This & That Strategy",
                "This & That Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-esto-y-aquello/",
                "Estrategia Esto y Aquello",
                "Guía de Estrategia Esto y Aquello",
            ),
        },
    ),
    (
        "played_with",
        {
            "en": (
                "/guides/played-with-strategy/",
                "Played With Strategy",
                "Played With Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-jugo-con/",
                "Estrategia Jugó Con",
                "Guía de Estrategia Jugó Con",
            ),
        },
    ),
    (
        "passport_fc",
        {
            "en": (
                "/guides/passport-fc-strategy/",
                "Passport FC Strategy",
                "Passport FC Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-pasaporte-fc/",
                "Estrategia Pasaporte FC",
                "Guía de Estrategia Pasaporte FC",
            ),
        },
    ),
    (
        "anyone_but",
        {
            "en": (
                "/guides/anyone-but-strategy/",
                "Anyone But Strategy",
                "Anyone But Strategy Guide",
            ),
            "es": (
                "/es/guias/estrategia-cualquiera-menos/",
                "Estrategia Cualquiera Menos",
                "Guía de Estrategia Cualquiera Menos",
            ),
        },
    ),
    (
        "footy_grid",
        {
            "en": (
                "/guides/how-to-play/",
                "Footy Grid Guide",
                "Footy Grid Strategy Guide",
            ),
            "es": (
                "/es/guias/como-jugar/",
                "Guía Cuadrícula Fútbol",
                "Guía de Estrategia Cuadrícula Fútbol",
            ),
        },
    ),
    (
        "career_flight",
        {
            "en": (
                "/guides/how-to-play/",
                "Career Flight Guide",
                "Career Flight Strategy Guide",
            ),
            "es": (
                "/es/guias/como-jugar/",
                "Guía Vuelo de Carrera",
                "Guía de Estrategia Vuelo de Carrera",
            ),
        },
    ),
)

MODE_STRATEGY_GUIDES = {
    game_id: {
        "en": (locales["en"][0], locales["en"][2]),
        "es": (locales["es"][0], locales["es"][2]),
    }
    for game_id, locales in MODE_STRATEGY_GUIDE_REGISTRY
}


def get_footer_guide_links(lang="en"):
    """Returns canonical sitewide footer guide links (editorial + all 12 mode strategy guides + alternatives)."""
    lang_key = "es" if lang == "es" else "en"
    if lang_key == "es":
        prefix = [
            ("/es/guias/", "Todas las Guías"),
            ("/es/guias/juegos-wordle-futbol/", "Juegos Wordle de Fútbol"),
            ("/es/guias/como-jugar/", "Cómo Jugar"),
            ("/es/guias/verificacion-datos-fichajes/", "Verificación de Fichajes"),
            ("/es/guias/errores-trivia-futbol/", "Errores y Trampas VAR"),
        ]
        suffix = [
            ("/es/guias/alternativas-trivia-futbol-diaria/", "Alternativas de Trivia Diaria"),
            ("/es/guias/trivia-futbol-2-jugadores/", "Trivia para 2 Jugadores"),
        ]
    else:
        prefix = [
            ("/guides/", "All Guides"),
            ("/guides/football-wordle-games/", "Football Wordle Guide"),
            ("/guides/how-to-play/", "How to Play"),
            ("/guides/transfer-trivia-fact-check/", "Transfer Fact-Check"),
            ("/guides/football-trivia-mistakes/", "Trivia Mistakes & VAR Traps"),
        ]
        suffix = [
            ("/guides/daily-football-trivia-alternatives/", "Daily Trivia Alternatives"),
            ("/guides/2-player-football-trivia/", "2-Player Football Trivia"),
        ]
    mode_links = [
        (locales[lang_key][0], locales[lang_key][1]) for _, locales in MODE_STRATEGY_GUIDE_REGISTRY
    ]
    seen_hrefs = set()
    deduped = []
    for href, label in prefix + mode_links + suffix:
        if href in seen_hrefs:
            continue
        seen_hrefs.add(href)
        deduped.append((href, label))
    return deduped


FOOTER_HUB_LINKS = {
    "en": [
        ("/leagues/", "All Leagues"),
        ("/clubs/", "All 40 Clubs"),
        ("/nations/", "All 16 Nations"),
        ("/leagues/europa-league/", "Europa League Trivia"),
        ("/awards/", "Awards & Honours"),
        ("/awards/ballon-dor/", "Ballon d'Or Winners"),
        ("/awards/champions-league-winners/", "Champions League Winners"),
        ("/awards/world-cup-winners/", "World Cup Winners"),
        ("/play/pass-and-play/", "Pass & Play (2P)"),
        ("/play/online-challenge/", "Online Challenge"),
        ("/play/practice/", "Practice Packs"),
        ("/leagues/premier-league/", "Premier League Trivia"),
        ("/leagues/la-liga/", "La Liga Trivia"),
        ("/leagues/champions-league/", "Champions League Trivia"),
        ("/leagues/serie-a/", "Serie A Trivia"),
        ("/leagues/bundesliga/", "Bundesliga Trivia"),
        ("/leagues/ligue-1/", "Ligue 1 Trivia"),
        ("/leagues/world-cup/", "World Cup Trivia"),
        ("/clubs/real-madrid/", "Real Madrid Hub"),
        ("/clubs/barcelona/", "Barcelona Hub"),
        ("/clubs/arsenal/", "Arsenal Hub"),
        ("/clubs/manchester-united/", "Man United Hub"),
        ("/clubs/liverpool/", "Liverpool Hub"),
        ("/clubs/bayern-munich/", "Bayern Munich Hub"),
        ("/clubs/ac-milan/", "AC Milan Hub"),
        ("/clubs/juventus/", "Juventus Hub"),
        ("/clubs/chelsea/", "Chelsea Hub"),
        ("/clubs/manchester-city/", "Man City Hub"),
        ("/clubs/paris-saint-germain/", "PSG Hub"),
        ("/clubs/inter-milan/", "Inter Milan Hub"),
        ("/clubs/atletico-madrid/", "Atletico Madrid Hub"),
        ("/clubs/borussia-dortmund/", "Dortmund Hub"),
        ("/clubs/tottenham-hotspur/", "Tottenham Hub"),
        ("/clubs/ajax/", "Ajax Hub"),
        ("/nations/brazil/", "Brazil Hub"),
        ("/nations/france/", "France Hub"),
        ("/nations/england/", "England Hub"),
        ("/nations/germany/", "Germany Hub"),
        ("/nations/argentina/", "Argentina Hub"),
        ("/nations/uruguay/", "Uruguay Hub"),
        ("/nations/spain/", "Spain Hub"),
        ("/nations/italy/", "Italy Hub"),
        ("/nations/mexico/", "Mexico Hub"),
        ("/nations/colombia/", "Colombia Hub"),
        ("/nations/usa/", "USA Hub"),
        ("/nations/portugal/", "Portugal Hub"),
        ("/nations/netherlands/", "Netherlands Hub"),
        ("/nations/croatia/", "Croatia Hub"),
        ("/nations/belgium/", "Belgium Hub"),
        ("/nations/morocco/", "Morocco Hub"),
        ("/trivia/", "Football Trivia Bank"),
        ("/answers/", "Yesterday's Answers"),
        *get_footer_guide_links("en"),
    ],
    "es": [
        ("/es/ligas/", "Todas las Ligas"),
        ("/es/clubes/", "Los 40 Clubes"),
        ("/es/selecciones/", "Las 16 Selecciones"),
        ("/es/ligas/europa-league/", "Europa League"),
        ("/es/premios/", "Premios y Honores"),
        ("/es/premios/balon-de-oro/", "Balón de Oro"),
        ("/es/premios/ganadores-champions-league/", "Ganadores Champions"),
        ("/es/premios/ganadores-mundial/", "Campeones del Mundial"),
        ("/es/jugar/pasa-y-juega/", "Pasa y Juega (2P)"),
        ("/es/jugar/reto-online/", "Reto Online"),
        ("/es/jugar/practica/", "Práctica (95 Packs)"),
        ("/es/ligas/premier-league/", "Premier League"),
        ("/es/ligas/la-liga/", "LaLiga / La Liga"),
        ("/es/ligas/champions-league/", "Champions League"),
        ("/es/ligas/serie-a/", "Serie A"),
        ("/es/ligas/bundesliga/", "Bundesliga"),
        ("/es/ligas/ligue-1/", "Ligue 1"),
        ("/es/ligas/mundial/", "Mundial"),
        ("/es/clubes/real-madrid/", "Real Madrid"),
        ("/es/clubes/barcelona/", "Barcelona"),
        ("/es/clubes/arsenal/", "Arsenal"),
        ("/es/clubes/manchester-united/", "Man United"),
        ("/es/clubes/liverpool/", "Liverpool"),
        ("/es/clubes/bayern-munich/", "Bayern Munich"),
        ("/es/clubes/ac-milan/", "AC Milan"),
        ("/es/clubes/juventus/", "Juventus"),
        ("/es/clubes/chelsea/", "Chelsea"),
        ("/es/clubes/manchester-city/", "Man City"),
        ("/es/clubes/paris-saint-germain/", "PSG"),
        ("/es/clubes/inter-milan/", "Inter de Milán"),
        ("/es/clubes/atletico-madrid/", "Atlético de Madrid"),
        ("/es/clubes/borussia-dortmund/", "Dortmund"),
        ("/es/clubes/tottenham-hotspur/", "Tottenham"),
        ("/es/clubes/ajax/", "Ajax"),
        ("/es/selecciones/brasil/", "Brasil"),
        ("/es/selecciones/francia/", "Francia"),
        ("/es/selecciones/inglaterra/", "Inglaterra"),
        ("/es/selecciones/alemania/", "Alemania"),
        ("/es/selecciones/argentina/", "Argentina"),
        ("/es/selecciones/uruguay/", "Uruguay"),
        ("/es/selecciones/espana/", "España"),
        ("/es/selecciones/italia/", "Italia"),
        ("/es/selecciones/mexico/", "México"),
        ("/es/selecciones/colombia/", "Colombia"),
        ("/es/selecciones/estados-unidos/", "Estados Unidos"),
        ("/es/selecciones/portugal/", "Portugal"),
        ("/es/selecciones/paises-bajos/", "Países Bajos"),
        ("/es/selecciones/croacia/", "Croacia"),
        ("/es/selecciones/belgica/", "Bélgica"),
        ("/es/selecciones/marruecos/", "Marruecos"),
        ("/es/trivia/", "Preguntas de Trivia"),
        ("/es/respuestas/", "Respuestas de Ayer"),
        *get_footer_guide_links("es"),
    ],
}

PROMOTED_MODE_LEAGUE_LINKS = {
    "this_and_that": {
        "en": [
            ("/leagues/premier-league/this-and-that/", "Premier League"),
            ("/leagues/la-liga/this-and-that/", "La Liga"),
            ("/leagues/champions-league/this-and-that/", "Champions League"),
            ("/leagues/world-cup/this-and-that/", "World Cup"),
            ("/leagues/serie-a/this-and-that/", "Serie A"),
            ("/leagues/bundesliga/this-and-that/", "Bundesliga"),
            ("/leagues/ligue-1/this-and-that/", "Ligue 1"),
            ("/leagues/europa-league/this-and-that/", "Europa League"),
        ],
        "es": [
            ("/es/ligas/premier-league/esto-y-aquello/", "Premier League"),
            ("/es/ligas/la-liga/esto-y-aquello/", "LaLiga"),
            ("/es/ligas/champions-league/esto-y-aquello/", "Champions League"),
            ("/es/ligas/mundial/esto-y-aquello/", "Mundial"),
            ("/es/ligas/serie-a/esto-y-aquello/", "Serie A"),
            ("/es/ligas/bundesliga/esto-y-aquello/", "Bundesliga"),
            ("/es/ligas/ligue-1/esto-y-aquello/", "Ligue 1"),
            ("/es/ligas/europa-league/esto-y-aquello/", "Europa League"),
        ],
    },
    "player_chain": {
        "en": [
            ("/leagues/premier-league/player-chain/", "Premier League"),
            ("/leagues/la-liga/player-chain/", "La Liga"),
            ("/leagues/champions-league/player-chain/", "Champions League"),
            ("/leagues/world-cup/player-chain/", "World Cup"),
            ("/leagues/serie-a/player-chain/", "Serie A"),
            ("/leagues/bundesliga/player-chain/", "Bundesliga"),
            ("/leagues/ligue-1/player-chain/", "Ligue 1"),
            ("/leagues/europa-league/player-chain/", "Europa League"),
            ("/leagues/brasileirao/player-chain/", "Brasileirão"),
            ("/leagues/copa-libertadores/player-chain/", "Copa Libertadores"),
        ],
        "es": [
            ("/es/ligas/premier-league/cadena-de-jugadores/", "Premier League"),
            ("/es/ligas/la-liga/cadena-de-jugadores/", "LaLiga"),
            ("/es/ligas/champions-league/cadena-de-jugadores/", "Champions League"),
            ("/es/ligas/mundial/cadena-de-jugadores/", "Mundial"),
            ("/es/ligas/serie-a/cadena-de-jugadores/", "Serie A"),
            ("/es/ligas/bundesliga/cadena-de-jugadores/", "Bundesliga"),
            ("/es/ligas/ligue-1/cadena-de-jugadores/", "Ligue 1"),
            ("/es/ligas/europa-league/cadena-de-jugadores/", "Europa League"),
            ("/es/ligas/brasileirao/cadena-de-jugadores/", "Brasileirão"),
            ("/es/ligas/copa-libertadores/cadena-de-jugadores/", "Copa Libertadores"),
        ],
    },
    "club_connect": {
        "en": [
            ("/leagues/premier-league/club-connect/", "Premier League"),
            ("/leagues/la-liga/club-connect/", "La Liga"),
            ("/leagues/champions-league/club-connect/", "Champions League"),
            ("/leagues/serie-a/club-connect/", "Serie A"),
            ("/leagues/bundesliga/club-connect/", "Bundesliga"),
            ("/leagues/ligue-1/club-connect/", "Ligue 1"),
            ("/leagues/europa-league/club-connect/", "Europa League"),
            ("/leagues/brasileirao/club-connect/", "Brasileirão"),
            ("/leagues/copa-libertadores/club-connect/", "Copa Libertadores"),
        ],
        "es": [
            ("/es/ligas/premier-league/conexion-de-clubes/", "Premier League"),
            ("/es/ligas/la-liga/conexion-de-clubes/", "LaLiga"),
            ("/es/ligas/champions-league/conexion-de-clubes/", "Champions League"),
            ("/es/ligas/serie-a/conexion-de-clubes/", "Serie A"),
            ("/es/ligas/bundesliga/conexion-de-clubes/", "Bundesliga"),
            ("/es/ligas/ligue-1/conexion-de-clubes/", "Ligue 1"),
            ("/es/ligas/europa-league/conexion-de-clubes/", "Europa League"),
            ("/es/ligas/brasileirao/conexion-de-clubes/", "Brasileirão"),
            ("/es/ligas/copa-libertadores/conexion-de-clubes/", "Copa Libertadores"),
        ],
    },
    "top_transfers": {
        "en": [
            ("/leagues/premier-league/top-transfers/", "Premier League"),
            ("/leagues/la-liga/top-transfers/", "La Liga"),
            ("/leagues/champions-league/top-transfers/", "Champions League"),
            ("/leagues/world-cup/top-transfers/", "World Cup"),
            ("/leagues/serie-a/top-transfers/", "Serie A"),
            ("/leagues/bundesliga/top-transfers/", "Bundesliga"),
            ("/leagues/ligue-1/top-transfers/", "Ligue 1"),
            ("/leagues/europa-league/top-transfers/", "Europa League"),
            ("/leagues/brasileirao/top-transfers/", "Brasileirão"),
            ("/leagues/copa-libertadores/top-transfers/", "Copa Libertadores"),
        ],
        "es": [
            ("/es/ligas/premier-league/top-fichajes/", "Premier League"),
            ("/es/ligas/la-liga/top-fichajes/", "LaLiga"),
            ("/es/ligas/champions-league/top-fichajes/", "Champions League"),
            ("/es/ligas/mundial/top-fichajes/", "Mundial"),
            ("/es/ligas/serie-a/top-fichajes/", "Serie A"),
            ("/es/ligas/bundesliga/top-fichajes/", "Bundesliga"),
            ("/es/ligas/ligue-1/top-fichajes/", "Ligue 1"),
            ("/es/ligas/europa-league/top-fichajes/", "Europa League"),
            ("/es/ligas/brasileirao/top-fichajes/", "Brasileirão"),
            ("/es/ligas/copa-libertadores/top-fichajes/", "Copa Libertadores"),
        ],
    },
    "top_scorers": {
        "en": [
            ("/leagues/premier-league/top-scorers/", "Premier League"),
            ("/leagues/la-liga/top-scorers/", "La Liga"),
            ("/leagues/champions-league/top-scorers/", "Champions League"),
            ("/leagues/world-cup/top-scorers/", "World Cup"),
            ("/leagues/serie-a/top-scorers/", "Serie A"),
            ("/leagues/bundesliga/top-scorers/", "Bundesliga"),
            ("/leagues/ligue-1/top-scorers/", "Ligue 1"),
            ("/leagues/europa-league/top-scorers/", "Europa League"),
        ],
        "es": [
            ("/es/ligas/premier-league/maximos-goleadores/", "Premier League"),
            ("/es/ligas/la-liga/maximos-goleadores/", "LaLiga"),
            ("/es/ligas/champions-league/maximos-goleadores/", "Champions League"),
            ("/es/ligas/mundial/maximos-goleadores/", "Mundial"),
            ("/es/ligas/serie-a/maximos-goleadores/", "Serie A"),
            ("/es/ligas/bundesliga/maximos-goleadores/", "Bundesliga"),
            ("/es/ligas/ligue-1/maximos-goleadores/", "Ligue 1"),
            ("/es/ligas/europa-league/maximos-goleadores/", "Europa League"),
        ],
    },
    "linem_up": {
        "en": [
            ("/leagues/premier-league/linem-up/", "Premier League"),
            ("/leagues/la-liga/linem-up/", "La Liga"),
            ("/leagues/champions-league/linem-up/", "Champions League"),
            ("/leagues/europa-league/linem-up/", "Europa League"),
            ("/leagues/world-cup/linem-up/", "World Cup"),
            ("/leagues/serie-a/linem-up/", "Serie A"),
            ("/leagues/bundesliga/linem-up/", "Bundesliga"),
            ("/leagues/ligue-1/linem-up/", "Ligue 1"),
        ],
        "es": [
            ("/es/ligas/premier-league/once-inicial/", "Premier League"),
            ("/es/ligas/la-liga/once-inicial/", "LaLiga"),
            ("/es/ligas/champions-league/once-inicial/", "Champions League"),
            ("/es/ligas/europa-league/once-inicial/", "Europa League"),
            ("/es/ligas/mundial/once-inicial/", "Mundial"),
            ("/es/ligas/serie-a/once-inicial/", "Serie A"),
            ("/es/ligas/bundesliga/once-inicial/", "Bundesliga"),
            ("/es/ligas/ligue-1/once-inicial/", "Ligue 1"),
        ],
    },
    "transfer_destination": {
        "en": [
            ("/leagues/premier-league/transfer-destination/", "Premier League"),
            ("/leagues/la-liga/transfer-destination/", "La Liga"),
            ("/leagues/champions-league/transfer-destination/", "Champions League"),
            ("/leagues/world-cup/transfer-destination/", "World Cup"),
            ("/leagues/serie-a/transfer-destination/", "Serie A"),
            ("/leagues/bundesliga/transfer-destination/", "Bundesliga"),
            ("/leagues/ligue-1/transfer-destination/", "Ligue 1"),
            ("/leagues/europa-league/transfer-destination/", "Europa League"),
            ("/leagues/brasileirao/transfer-destination/", "Brasileirão"),
            ("/leagues/copa-libertadores/transfer-destination/", "Copa Libertadores"),
        ],
        "es": [
            ("/es/ligas/premier-league/destino-de-fichaje/", "Premier League"),
            ("/es/ligas/la-liga/destino-de-fichaje/", "LaLiga"),
            ("/es/ligas/champions-league/destino-de-fichaje/", "Champions League"),
            ("/es/ligas/mundial/destino-de-fichaje/", "Mundial"),
            ("/es/ligas/serie-a/destino-de-fichaje/", "Serie A"),
            ("/es/ligas/bundesliga/destino-de-fichaje/", "Bundesliga"),
            ("/es/ligas/ligue-1/destino-de-fichaje/", "Ligue 1"),
            ("/es/ligas/europa-league/destino-de-fichaje/", "Europa League"),
            ("/es/ligas/brasileirao/destino-de-fichaje/", "Brasileirão"),
            ("/es/ligas/copa-libertadores/destino-de-fichaje/", "Copa Libertadores"),
        ],
    },
    "played_with": {
        "en": [
            ("/leagues/premier-league/played-with/", "Premier League"),
            ("/leagues/la-liga/played-with/", "La Liga"),
            ("/leagues/champions-league/played-with/", "Champions League"),
            ("/leagues/world-cup/played-with/", "World Cup"),
            ("/leagues/serie-a/played-with/", "Serie A"),
            ("/leagues/bundesliga/played-with/", "Bundesliga"),
            ("/leagues/ligue-1/played-with/", "Ligue 1"),
            ("/leagues/europa-league/played-with/", "Europa League"),
        ],
        "es": [
            ("/es/ligas/premier-league/jugo-con/", "Premier League"),
            ("/es/ligas/la-liga/jugo-con/", "LaLiga"),
            ("/es/ligas/champions-league/jugo-con/", "Champions League"),
            ("/es/ligas/mundial/jugo-con/", "Mundial"),
            ("/es/ligas/serie-a/jugo-con/", "Serie A"),
            ("/es/ligas/bundesliga/jugo-con/", "Bundesliga"),
            ("/es/ligas/ligue-1/jugo-con/", "Ligue 1"),
            ("/es/ligas/europa-league/jugo-con/", "Europa League"),
        ],
    },
    "teammates": {
        "en": [
            ("/leagues/premier-league/teammates/", "Premier League"),
            ("/leagues/la-liga/teammates/", "La Liga"),
            ("/leagues/champions-league/teammates/", "Champions League"),
            ("/leagues/world-cup/teammates/", "World Cup"),
            ("/leagues/serie-a/teammates/", "Serie A"),
            ("/leagues/bundesliga/teammates/", "Bundesliga"),
            ("/leagues/ligue-1/teammates/", "Ligue 1"),
            ("/leagues/europa-league/teammates/", "Europa League"),
            ("/leagues/brasileirao/teammates/", "Brasileirão"),
            ("/leagues/copa-libertadores/teammates/", "Copa Libertadores"),
        ],
        "es": [
            ("/es/ligas/premier-league/companeros/", "Premier League"),
            ("/es/ligas/la-liga/companeros/", "LaLiga"),
            ("/es/ligas/champions-league/companeros/", "Champions League"),
            ("/es/ligas/mundial/companeros/", "Mundial"),
            ("/es/ligas/serie-a/companeros/", "Serie A"),
            ("/es/ligas/bundesliga/companeros/", "Bundesliga"),
            ("/es/ligas/ligue-1/companeros/", "Ligue 1"),
            ("/es/ligas/europa-league/companeros/", "Europa League"),
            ("/es/ligas/brasileirao/companeros/", "Brasileirão"),
            ("/es/ligas/copa-libertadores/companeros/", "Copa Libertadores"),
        ],
    },
    "passport_fc": {
        "en": [
            ("/leagues/premier-league/passport-fc/", "Premier League"),
            ("/leagues/la-liga/passport-fc/", "La Liga"),
            ("/leagues/champions-league/passport-fc/", "Champions League"),
            ("/leagues/world-cup/passport-fc/", "World Cup"),
            ("/leagues/serie-a/passport-fc/", "Serie A"),
            ("/leagues/bundesliga/passport-fc/", "Bundesliga"),
            ("/leagues/ligue-1/passport-fc/", "Ligue 1"),
            ("/leagues/europa-league/passport-fc/", "Europa League"),
        ],
        "es": [
            ("/es/ligas/premier-league/pasaporte-fc/", "Premier League"),
            ("/es/ligas/la-liga/pasaporte-fc/", "LaLiga"),
            ("/es/ligas/champions-league/pasaporte-fc/", "Champions League"),
            ("/es/ligas/mundial/pasaporte-fc/", "Mundial"),
            ("/es/ligas/serie-a/pasaporte-fc/", "Serie A"),
            ("/es/ligas/bundesliga/pasaporte-fc/", "Bundesliga"),
            ("/es/ligas/ligue-1/pasaporte-fc/", "Ligue 1"),
            ("/es/ligas/europa-league/pasaporte-fc/", "Europa League"),
        ],
    },
    "anyone_but": {
        "en": [
            ("/leagues/premier-league/anyone-but/", "Premier League"),
            ("/leagues/la-liga/anyone-but/", "La Liga"),
            ("/leagues/champions-league/anyone-but/", "Champions League"),
            ("/leagues/world-cup/anyone-but/", "World Cup"),
            ("/leagues/serie-a/anyone-but/", "Serie A"),
            ("/leagues/bundesliga/anyone-but/", "Bundesliga"),
            ("/leagues/ligue-1/anyone-but/", "Ligue 1"),
            ("/leagues/europa-league/anyone-but/", "Europa League"),
            ("/leagues/brasileirao/anyone-but/", "Brasileirão"),
            ("/leagues/copa-libertadores/anyone-but/", "Copa Libertadores"),
        ],
        "es": [
            ("/es/ligas/premier-league/cualquiera-menos/", "Premier League"),
            ("/es/ligas/la-liga/cualquiera-menos/", "LaLiga"),
            ("/es/ligas/champions-league/cualquiera-menos/", "Champions League"),
            ("/es/ligas/mundial/cualquiera-menos/", "Mundial"),
            ("/es/ligas/serie-a/cualquiera-menos/", "Serie A"),
            ("/es/ligas/bundesliga/cualquiera-menos/", "Bundesliga"),
            ("/es/ligas/ligue-1/cualquiera-menos/", "Ligue 1"),
            ("/es/ligas/europa-league/cualquiera-menos/", "Europa League"),
            ("/es/ligas/brasileirao/cualquiera-menos/", "Brasileirão"),
            ("/es/ligas/copa-libertadores/cualquiera-menos/", "Copa Libertadores"),
        ],
    },
    "more_or_less": {
        "en": [
            ("/leagues/premier-league/more-or-less/", "Premier League"),
            ("/leagues/la-liga/more-or-less/", "La Liga"),
            ("/leagues/champions-league/more-or-less/", "Champions League"),
            ("/leagues/world-cup/more-or-less/", "World Cup"),
            ("/leagues/serie-a/more-or-less/", "Serie A"),
            ("/leagues/bundesliga/more-or-less/", "Bundesliga"),
            ("/leagues/ligue-1/more-or-less/", "Ligue 1"),
            ("/leagues/europa-league/more-or-less/", "Europa League"),
            ("/leagues/brasileirao/more-or-less/", "Brasileirão"),
            ("/leagues/copa-libertadores/more-or-less/", "Copa Libertadores"),
        ],
        "es": [
            ("/es/ligas/premier-league/mas-o-menos/", "Premier League"),
            ("/es/ligas/la-liga/mas-o-menos/", "LaLiga"),
            ("/es/ligas/champions-league/mas-o-menos/", "Champions League"),
            ("/es/ligas/mundial/mas-o-menos/", "Mundial"),
            ("/es/ligas/serie-a/mas-o-menos/", "Serie A"),
            ("/es/ligas/bundesliga/mas-o-menos/", "Bundesliga"),
            ("/es/ligas/ligue-1/mas-o-menos/", "Ligue 1"),
            ("/es/ligas/europa-league/mas-o-menos/", "Europa League"),
            ("/es/ligas/brasileirao/mas-o-menos/", "Brasileirão"),
            ("/es/ligas/copa-libertadores/mas-o-menos/", "Copa Libertadores"),
        ],
    },
}

TRUST_FOOTER_PAGES = (
    ("about.html", "en"),
    ("es/about.html", "es"),
    ("pt/about.html", "pt"),
    ("contact.html", "en"),
    ("es/contact.html", "es"),
    ("pt/contact.html", "pt"),
    ("report-bug.html", "en"),
    ("es/report-bug.html", "es"),
    ("pt/report-bug.html", "pt"),
    ("privacy.html", "en"),
    ("es/privacy.html", "es"),
    ("pt/privacy.html", "pt"),
    ("terms.html", "en"),
    ("es/terms.html", "es"),
    ("pt/terms.html", "pt"),
)


def _render_hub_and_guide_footer_lines(lang="en"):
    if lang == "pt":
        pt_rows = [
            [
                ("/pt/", "Arcade PT-BR"),
                ("/pt/ligas/", "Todas as Ligas"),
                ("/pt/clubes/", "Clubes"),
                ("/pt/selecoes/", "Seleções"),
                ("/pt/premios/", "Prêmios e Títulos"),
                ("/pt/trivia/", "Banco de Trivia"),
                ("/pt/respostas/", "Respostas de Ontem"),
                ("/pt/jogar/passa-e-joga/", "Passa e Joga"),
                ("/pt/jogar/desafio-online/", "Desafio Online"),
                ("/pt/jogar/criar/", "Criar Desafio"),
            ],
            [
                ("/pt/guias/", "Guias PT-BR"),
                ("/pt/guias/como-jogar/", "Como Jogar"),
                ("/pt/ligas/brasileirao/", "Brasileirão Série A"),
                ("/pt/ligas/copa-libertadores/", "Copa Libertadores"),
                ("/pt/selecoes/brasil/", "Seleção Brasileira"),
                ("/pt/clubes/flamengo/", "Flamengo"),
                ("/pt/clubes/real-madrid/", "Real Madrid"),
                ("/pt/premios/bola-de-ouro/", "Bola de Ouro"),
                ("/pt/about.html", "Metodologia e Dados"),
            ],
        ]
        lines = []
        for row in pt_rows:
            lines.append('<div class="fa-footer-links mt-2">')
            for idx, (href, label) in enumerate(row):
                if idx > 0:
                    lines.append('    <span aria-hidden="true">·</span>')
                lines.append(
                    f'    <a href="{href}" class="hover:underline hover:text-accent transition-colors">{_escape_text(label)}</a>'
                )
            lines.append("</div>")
        return lines
    lang_key = "es" if lang == "es" else "en"
    hub_links = FOOTER_HUB_LINKS[lang_key]
    guide_prefix = "/es/guias/" if lang_key == "es" else "/guides/"
    hub_row = [item for item in hub_links if not item[0].startswith(guide_prefix)]
    guide_row = [item for item in hub_links if item[0].startswith(guide_prefix)]
    lines = []
    for row in (hub_row, guide_row):
        if not row:
            continue
        lines.append('<div class="fa-footer-links mt-2">')
        for idx, (href, label) in enumerate(row):
            if idx > 0:
                lines.append('    <span aria-hidden="true">·</span>')
            lines.append(
                f'    <a href="{href}" class="hover:underline hover:text-accent transition-colors">{_escape_text(label)}</a>'
            )
        lines.append("</div>")
    return lines


def render_homepage_footer_links(games, lang="en", indent="        "):
    active_ids = set(get_active_games(lang))
    live_games = [g for g in get_live_games(games) if g["id"] in active_ids]
    is_pt = lang == "pt"
    lines = ['<div class="fa-footer-links mt-2">']
    for idx, g in enumerate(live_games):
        gid = g["id"]
        name = get_game_locale_field(g, "name", lang)
        href = f"/pt/games/{gid}.html" if is_pt else f"games/{gid}.html"
        if idx > 0:
            lines.append('    <span aria-hidden="true">·</span>')
        lines.append(
            f'    <a href="{href}" class="hover:underline hover:text-accent transition-colors">{_escape_text(name)}</a>'
        )
    lines.append("</div>")
    lines.extend(_render_hub_and_guide_footer_lines(lang=lang))
    return _indent_block("\n".join(lines), indent)


def _sync_mode_count_copy(content, mode_count, lang="en"):
    """Keeps static mode-count copy in homepage, about, and marketing pages synchronized with games.json."""
    if lang == "es":
        patterns = [
            (r"(Juega gratis a )\d+( juegos diarios)", rf"\g<1>{mode_count}\2"),
            (r"(sin registro: )\d+( juegos diarios)", rf"\g<1>{mode_count}\2"),
            (r"(Cómo Jugar los )\d+( Modos)", rf"\g<1>{mode_count}\2"),
            (r"(en )\d+( juegos diarios de fútbol)", rf"\g<1>{mode_count}\2"),
            (r"(en )\d+( modos diarios de trivia de fútbol)", rf"\g<1>{mode_count}\2"),
            (r"(Con )\d+( modos diarios)", rf"\g<1>{mode_count}\2"),
            (r"(en los )\d+( modos activos)", rf"\g<1>{mode_count}\2"),
            (r"(Los )\d+( modos diarios)", rf"\g<1>{mode_count}\2"),
            (r"(Los )\d+( modos de juego diarios)", rf"\g<1>{mode_count}\2"),
        ]
    elif lang == "pt":
        patterns = [
            (r"(Central de Imprensa do Playmaker: )\d+( jogos diários)", rf"\g<1>{mode_count}\2"),
            (r"(Com )\d+( modos diários)", rf"\g<1>{mode_count}\2"),
            (r"(nos )\d+( modos\b)", rf"\g<1>{mode_count}\2"),
            (r"(Os )\d+( modos diários)", rf"\g<1>{mode_count}\2"),
            (r"(Todos os )\d+( modos diários)", rf"\g<1>{mode_count}\2"),
            (r"(Todos os )\d+( desafios)", rf"\g<1>{mode_count}\2"),
            (r"(reúne )\d+( modos diários)", rf"\g<1>{mode_count}\2"),
            (r"(com )\d+( modos de jogo)", rf"\g<1>{mode_count}\2"),
            (r"(com )\d+( modos no navegador)", rf"\g<1>{mode_count}\2"),
            (r"(com )\d+( jogos grátis)", rf"\g<1>{mode_count}\2"),
            (r"(oferece )\d+( desafios diários)", rf"\g<1>{mode_count}\2"),
            (r"(em todos os )\d+( modos\b)", rf"\g<1>{mode_count}\2"),
            (r"(>)\d+( MODOS DIÁRIOS EM PORTUGUÊS)", rf"\g<1>{mode_count}\2"),
            (r"(>)\d+( Jogos Diários Grátis)", rf"\g<1>{mode_count}\2"),
            (r"(de )\d+( Modos Passa e Joga)", rf"\g<1>{mode_count}\2"),
        ]
    else:
        patterns = [
            (r"(Play )\d+( free daily football)", rf"\g<1>{mode_count}\2"),
            (r"(How to Play All )\d+( Modes)", rf"\g<1>{mode_count}\2"),
            (r"(for )\d+( daily football trivia modes)", rf"\g<1>{mode_count}\2"),
            (r"(across )\d+( daily trivia modes)", rf"\g<1>{mode_count}\2"),
            (r"(across all )\d+( active modes)", rf"\g<1>{mode_count}\2"),
            (r"(with )\d+( daily modes)", rf"\g<1>{mode_count}\2"),
            (r"(All )\d+( daily (?:game )?modes)", rf"\g<1>{mode_count}\2"),
        ]
    for pat, repl in patterns:
        content = re.sub(pat, repl, content)
    return content


def _ensure_html_dir_attr(content, lang="en"):
    """Ensures the root <html> element declares the locale's dir attribute from data/locales.json."""
    cfg = get_locale_config(lang)
    html_lang = cfg["htmlLang"]
    locale_dir = get_locale_dir(lang)

    def _repl(match):
        attrs = re.sub(r'\s+dir="[^"]*"', "", match.group(1) + match.group(2))
        attrs = re.sub(r'\s+lang="[^"]*"', "", attrs)
        return f'<html lang="{html_lang}" dir="{locale_dir}"{attrs}>'

    return re.sub(r'<html\b([^>]*?)\blang="[^"]*"([^>]*?)>', _repl, content, count=1)


def sync_homepage(games, file_path, lang="en", build_date=None):
    with open(file_path, encoding="utf-8") as f:
        content = f.read()

    content = _ensure_html_dir_attr(content, lang=lang)
    mode_count = len(get_live_games(games))
    content = _sync_mode_count_copy(content, mode_count, lang=lang)

    replacements = [
        (
            "<!-- GEO:HOME_JSONLD_START -->",
            "<!-- GEO:HOME_JSONLD_END -->",
            render_homepage_jsonld_script(
                games, lang=lang, indent="    ", date_modified=build_date
            ),
        ),
        (
            "<!-- GEO:HOME_NOSCRIPT_START -->",
            "<!-- GEO:HOME_NOSCRIPT_END -->",
            render_homepage_noscript_cards(games, lang=lang, indent="                "),
        ),
        (
            "<!-- GEO:HOME_TABLE_START -->",
            "<!-- GEO:HOME_TABLE_END -->",
            render_homepage_overview_table(games, lang=lang, indent="        "),
        ),
        (
            "<!-- GEO:HOME_FAQ_START -->",
            "<!-- GEO:HOME_FAQ_END -->",
            render_homepage_faqs(games, lang=lang, indent="        "),
        ),
        (
            "<!-- GEO:HOME_FOOTER_LINKS_START -->",
            "<!-- GEO:HOME_FOOTER_LINKS_END -->",
            render_homepage_footer_links(games, lang=lang, indent="        "),
        ),
    ]

    for start_m, end_m, block in replacements:
        content, matched = _replace_between_markers(content, start_m, end_m, block)
        if not matched:
            raise ValueError(f"Missing GEO markers {start_m}..{end_m} in {file_path}")

    with open(file_path, "w", encoding="utf-8") as f:
        f.write(content)
    return file_path


def render_game_suggestions_fallback(games, current_game_id, lang="en", indent="            "):
    """Pre-renders static fallback sibling game links inside #fa-game-suggestions for non-JS crawlers."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    active_ids = set(get_active_games(lang))
    live_games = [
        g
        for g in get_live_games(games)
        if g.get("id") != current_game_id and g.get("id") in active_ids
    ]
    section_title = (
        "MAIS DESAFIOS DIÁRIOS"
        if is_pt
        else ("MÁS RETOS DIARIOS" if is_es else "MORE DAILY CHALLENGES")
    )
    back_text = (
        "← Voltar ao Playmaker PT-BR"
        if is_pt
        else ("← Volver a Playmaker" if is_es else "← Back to Playmaker")
    )
    home_url = "../"

    card_lines = []
    for g in live_games:
        gid = g["id"]
        hue = accent_hue_from_hex(g.get("accentHex", "#39ff14"))
        icon = g.get("icon", "sports_soccer")
        title = get_game_locale_field(g, "name", lang)
        tagline = (
            PT_PILOT_GAME_META[gid]["tagline"]
            if is_pt and gid in PT_PILOT_GAME_META
            else (
                get_game_locale_field(g, "rulesSummary", lang)
                or get_game_locale_field(g, "geoSummary", lang)
                or get_game_locale_field(g, "description", lang)
            )
        )
        card_lines.extend(
            [
                f'        <a href="{gid}.html" class="fa-suggestion-card" data-game-id="{gid}">',
                f'            <div class="fa-suggestion-icon-wrap fa-accent-{hue}">',
                f'                <span class="material-symbols-outlined fa-suggestion-icon" aria-hidden="true">{_escape_text(icon)}</span>',
                "            </div>",
                '            <div class="fa-suggestion-content">',
                '                <div class="fa-suggestion-title-row">',
                f'                    <span class="fa-suggestion-title fa-accent-{hue}">{_escape_text(title)}</span>',
                "                </div>",
                f'                <p class="fa-suggestion-tagline">{_escape_text(tagline)}</p>',
                "            </div>",
                "        </a>",
            ]
        )

    target_link_classes = (
        "inline-flex items-center justify-center min-w-[24px] min-h-[28px] py-1 px-1.5"
    )
    guide_back_lines = [
        f'        <a href="{home_url}" class="{target_link_classes}">{_escape_text(back_text)}</a>'
    ]
    mode_guide = (
        None
        if is_pt
        else MODE_STRATEGY_GUIDES.get(current_game_id, {}).get("es" if is_es else "en")
    )
    if mode_guide:
        g_href, g_label = mode_guide
        guide_back_lines.append('        <span aria-hidden="true">·</span>')
        guide_back_lines.append(
            f'        <a href="{g_href}" class="{target_link_classes}">{_escape_text(g_label)}</a>'
        )
    if is_pt:
        guide_back_lines.append('        <span aria-hidden="true">·</span>')
        guide_back_lines.append(
            f'        <a href="/pt/ligas/brasileirao/" class="{target_link_classes}">Brasileirão Série A</a>'
        )
        guide_back_lines.append('        <span aria-hidden="true">·</span>')
        guide_back_lines.append(
            f'        <a href="/pt/ligas/copa-libertadores/" class="{target_link_classes}">Copa Libertadores</a>'
        )
    else:
        wordle_href, wordle_label = (
            ("/es/guias/juegos-wordle-futbol/", "Juegos Wordle de Fútbol")
            if is_es
            else ("/guides/football-wordle-games/", "Football Wordle Guide")
        )
        guide_back_lines.append('        <span aria-hidden="true">·</span>')
        guide_back_lines.append(
            f'        <a href="{wordle_href}" class="{target_link_classes}">{_escape_text(wordle_label)}</a>'
        )
        alt_href, alt_label = (
            ("/es/guias/alternativas-trivia-futbol-diaria/", "Alternativas de Trivia Diaria")
            if is_es
            else ("/guides/daily-football-trivia-alternatives/", "Daily Trivia Alternatives")
        )
        guide_back_lines.append('        <span aria-hidden="true">·</span>')
        guide_back_lines.append(
            f'        <a href="{alt_href}" class="{target_link_classes}">{_escape_text(alt_label)}</a>'
        )

    league_strip_lines = []
    league_links = (
        None
        if is_pt
        else PROMOTED_MODE_LEAGUE_LINKS.get(current_game_id, {}).get("es" if is_es else "en")
    )
    if league_links:
        strip_label = "Jugar por Liga:" if is_es else "Play by League:"
        all_leagues_href, all_leagues_label = (
            ("/es/ligas/", "Todas las Ligas") if is_es else ("/leagues/", "All Leagues")
        )
        league_strip_lines.append(
            '    <div class="fa-suggestions-leagues mt-4 pt-4 border-t border-white/10 text-center text-xs font-mono text-on-surface-variant flex flex-wrap items-center justify-center gap-x-2 gap-y-1">'
        )
        league_strip_lines.append(
            f'        <span class="uppercase tracking-wider font-bold text-on-background">{_escape_text(strip_label)}</span>'
        )
        for idx, (l_href, l_label) in enumerate(league_links):
            if idx > 0:
                league_strip_lines.append('        <span aria-hidden="true">·</span>')
            league_strip_lines.append(
                f'        <a href="{l_href}" class="{target_link_classes} text-accent hover:underline font-semibold">{_escape_text(l_label)}</a>'
            )
        league_strip_lines.append('        <span aria-hidden="true">·</span>')
        league_strip_lines.append(
            f'        <a href="{all_leagues_href}" class="{target_link_classes} hover:text-accent hover:underline transition-colors">{_escape_text(all_leagues_label)}</a>'
        )
        league_strip_lines.append("    </div>")

    raw = "\n".join(
        [
            '<section class="fa-suggestions-wrapper">',
            '    <div class="fa-suggestions-header">',
            '        <span class="material-symbols-outlined text-sm text-accent" aria-hidden="true">grid_view</span>',
            f"        <h3>{_escape_text(section_title)}</h3>",
            "    </div>",
            '    <div class="fa-suggestions-grid">',
            *card_lines,
            "    </div>",
            *league_strip_lines,
            '    <div class="fa-suggestions-back mt-4 text-center">',
            *guide_back_lines,
            "    </div>",
            "</section>",
        ]
    )
    return _indent_block(raw, indent)


def render_game_footer_links(games, current_game_id, lang="en", indent="        "):
    """Renders static sibling-mode and localized hub/guide .fa-footer-links rows for a game page footer."""
    active_ids = set(get_active_games(lang))
    live_games = [
        g
        for g in get_live_games(games)
        if g.get("id") != current_game_id and g.get("id") in active_ids
    ]
    lines = ['<div class="fa-footer-links mt-2">']
    for idx, g in enumerate(live_games):
        gid = g["id"]
        name = get_game_locale_field(g, "name", lang)
        if idx > 0:
            lines.append('    <span aria-hidden="true">·</span>')
        lines.append(
            f'    <a href="{gid}.html" class="hover:underline hover:text-accent transition-colors">{_escape_text(name)}</a>'
        )
    lines.append("</div>")
    lines.extend(_render_hub_and_guide_footer_lines(lang=lang))
    return _indent_block("\n".join(lines), indent)


def inject_game_static_links(html_content, games, current_game_id, lang="en"):
    """Injects static sibling cross-game links into #fa-game-suggestions and <footer>."""
    if not games or not current_game_id:
        return html_content

    suggestions_html = render_game_suggestions_fallback(
        games, current_game_id, lang=lang, indent="                "
    )
    footer_links_html = render_game_footer_links(
        games, current_game_id, lang=lang, indent="        "
    )

    updated, matched_sugg = _replace_between_markers(
        html_content,
        "<!-- GEO:SUGGESTIONS_START -->",
        "<!-- GEO:SUGGESTIONS_END -->",
        suggestions_html,
    )
    if not matched_sugg:
        # Fallback if a template has an unmarked empty #fa-game-suggestions div
        updated = re.sub(
            r'(<div\s+id="fa-game-suggestions"[^>]*>)[\s\S]*?(</div>)',
            lambda m: (
                f"{m.group(1)}\n"
                f"            <!-- GEO:SUGGESTIONS_START -->\n"
                f"{suggestions_html}\n"
                f"            <!-- GEO:SUGGESTIONS_END -->\n"
                f"            {m.group(2)}"
            ),
            updated,
            count=1,
        )

    updated, matched_footer = _replace_between_markers(
        updated,
        "<!-- GEO:GAME_FOOTER_LINKS_START -->",
        "<!-- GEO:GAME_FOOTER_LINKS_END -->",
        footer_links_html,
    )
    if not matched_footer:
        # Fallback: insert before closing </footer>
        updated = re.sub(
            r"(\s*</footer>)",
            lambda m: (
                f"\n        <!-- GEO:GAME_FOOTER_LINKS_START -->\n"
                f"{footer_links_html}\n"
                f"        <!-- GEO:GAME_FOOTER_LINKS_END -->"
                f"{m.group(1)}"
            ),
            updated,
            count=1,
        )

    return updated


def _sync_org_description_in_jsonld(
    content, games, lang="en", date_modified=None, include_dataset=False, canonical_url=None
):
    """Updates Organization.description, canonical #website node, optional Dataset node, and page dates inside JSON-LD script blocks."""
    target_desc = build_org_description(games, lang=lang)
    target_contact_point = build_contact_point(lang=lang)
    website_id = get_website_id(lang)
    website_node = build_website_node(lang=lang)
    dataset_node = (
        build_dataset_node(
            lang=lang,
            date_modified=date_modified or DATE_PUBLISHED,
            canonical_url=canonical_url,
        )
        if include_dataset
        else None
    )
    page_types = {"AboutPage", "ContactPage", "WebPage"}

    def _replace_ld(match):
        prefix, raw_json, suffix = match.group(1), match.group(2), match.group(3)
        try:
            data = json.loads(raw_json)
        except json.JSONDecodeError:
            return match.group(0)

        changed = False
        has_graph = isinstance(data, dict) and isinstance(data.get("@graph"), list)
        nodes = data["@graph"] if has_graph else ([data] if isinstance(data, dict) else [])

        has_top_website = False
        has_dataset = False
        org_idx = -1
        website_idx = -1
        for idx, node in enumerate(nodes):
            if not isinstance(node, dict):
                continue
            ntype = node.get("@type")
            if ntype == "Organization":
                org_idx = idx
                if node.get("description") != target_desc:
                    node["description"] = target_desc
                    changed = True
                if node.get("contactPoint") != target_contact_point:
                    node["contactPoint"] = target_contact_point
                    changed = True
            elif ntype == "WebSite":
                has_top_website = True
                website_idx = idx
                if node != website_node:
                    nodes[idx] = website_node
                    changed = True
            elif ntype == "Dataset" and dataset_node is not None:
                has_dataset = True
                if node != dataset_node:
                    nodes[idx] = dataset_node
                    changed = True
            elif ntype in page_types:
                if date_modified:
                    if node.get("datePublished") != DATE_PUBLISHED:
                        node["datePublished"] = DATE_PUBLISHED
                        changed = True
                    if node.get("dateModified") != date_modified:
                        node["dateModified"] = date_modified
                        changed = True
                if node.get("isPartOf") != {"@id": website_id}:
                    node["isPartOf"] = {"@id": website_id}
                    changed = True

        if has_graph and not has_top_website:
            insert_at = org_idx + 1 if org_idx >= 0 else 0
            nodes.insert(insert_at, website_node)
            website_idx = insert_at
            changed = True

        if has_graph and dataset_node is not None and not has_dataset:
            insert_at = (
                (website_idx + 1) if website_idx >= 0 else (org_idx + 1 if org_idx >= 0 else 0)
            )
            nodes.insert(insert_at, dataset_node)
            changed = True

        if not changed:
            return match.group(0)

        # Preserve leading indentation of the JSON block
        lines = raw_json.splitlines()
        indent = "    "
        for line in lines:
            if line.strip():
                indent = line[: len(line) - len(line.lstrip())]
                break
        serialized = _indent_block(json.dumps(data, indent=2, ensure_ascii=False), indent)
        return f"{prefix}\n{serialized}\n{indent}{suffix}"

    return re.sub(
        r'(<script\s+type="application/ld\+json">)([\s\S]*?)(</script>)',
        _replace_ld,
        content,
        flags=re.IGNORECASE,
    )


def sync_legal_footer(games, file_path, lang="en", root_dir=None, build_date=None):
    """Updates the marked footer mode/hub/guide links and canonical JSON-LD in an EN, ES, or PT trust page."""
    with open(file_path, encoding="utf-8") as f:
        content = f.read()

    content = _ensure_html_dir_attr(content, lang=lang)

    base_dir = root_dir or _ROOT_DIR
    rel_path = os.path.relpath(file_path, base_dir).replace(os.sep, "/")

    mode_count = len(get_live_games(games))
    if os.path.basename(file_path) == "about.html":
        content = _sync_mode_count_copy(content, mode_count, lang=lang)

    footer_html = render_homepage_footer_links(games, lang=lang, indent="        ")
    content, matched = _replace_between_markers(
        content,
        "<!-- GEO:LEGAL_FOOTER_LINKS_START -->",
        "<!-- GEO:LEGAL_FOOTER_LINKS_END -->",
        footer_html,
    )
    if not matched:
        raise ValueError(
            f"Missing GEO markers <!-- GEO:LEGAL_FOOTER_LINKS_START -->..<!-- GEO:LEGAL_FOOTER_LINKS_END --> in {file_path}"
        )

    # First sync Organization/WebSite/Dataset nodes without changing dateModified, then compute
    # the normalized content hash (which strips dateModified) to resolve stable lastmod.
    is_about_page = os.path.basename(file_path) == "about.html"
    page_canonical_url = f"{SITE_URL}/{rel_path}"
    content = _sync_org_description_in_jsonld(
        content,
        games,
        lang=lang,
        date_modified=None,
        include_dataset=is_about_page,
        canonical_url=page_canonical_url,
    )
    resolved_lastmod = resolve_manifest_lastmod(
        rel_path,
        html_content=content,
        build_date=build_date,
        root_dir=base_dir,
    )
    content = _sync_org_description_in_jsonld(
        content,
        games,
        lang=lang,
        date_modified=resolved_lastmod,
        include_dataset=is_about_page,
        canonical_url=page_canonical_url,
    )

    with open(file_path, "w", encoding="utf-8") as f:
        f.write(content)
    return file_path


def sync_game_template(
    game_cfg, template_path, games=None, seo_metadata=None, date_modified=None, root_dir=None
):
    """Syncs GEO:ARTICLE and GEO:HOWTO_FAQ blocks inside templates/*_template.html from games.json and seo_metadata.json while keeping GEO:JSONLD markers empty."""
    with open(template_path, encoding="utf-8") as f:
        content = f.read()

    base_dir = root_dir or _ROOT_DIR
    registry = seo_metadata if seo_metadata is not None else load_seo_metadata(root_dir=base_dir)

    article_html = render_game_article(game_cfg, lang="en", indent="            ")
    howto_faq_html = render_game_howto_faq(
        game_cfg, lang="en", indent="            ", seo_metadata=registry
    )

    updated, matched_jsonld = _replace_between_markers(
        content,
        "<!-- GEO:JSONLD_START -->",
        "<!-- GEO:JSONLD_END -->",
        "",
    )
    updated, matched_article = _replace_between_markers(
        updated,
        "<!-- GEO:ARTICLE_START -->",
        "<!-- GEO:ARTICLE_END -->",
        article_html,
    )
    updated, matched_faq = _replace_between_markers(
        updated,
        "<!-- GEO:HOWTO_FAQ_START -->",
        "<!-- GEO:HOWTO_FAQ_END -->",
        howto_faq_html,
    )
    if not matched_jsonld or not matched_article or not matched_faq:
        raise ValueError(
            f"Missing GEO:JSONLD, GEO:ARTICLE, or GEO:HOWTO_FAQ markers in template {template_path}"
        )

    with open(template_path, "w", encoding="utf-8") as f:
        f.write(updated)
    return template_path


def generate_all_geo_surfaces(games, root_dir, build_date=None):
    """Regenerates robots.txt, llms.txt, llms-full.txt, index.html, es/index.html, pt/index.html, templates/*_template.html GEO blocks, and all 15 EN/ES/PT trust page footers deterministically from data/locales.json and games.json."""
    robots_path = write_robots_txt(root_dir)
    llms_path = write_llms_txt(games, root_dir, build_date=build_date)
    llms_full_path = write_llms_full_txt(games, root_dir, build_date=build_date)
    en_home = sync_homepage(
        games, os.path.join(root_dir, "index.html"), lang="en", build_date=build_date
    )
    es_home = sync_homepage(
        games, os.path.join(root_dir, "es", "index.html"), lang="es", build_date=build_date
    )
    pt_home = sync_homepage(
        games, os.path.join(root_dir, "pt", "index.html"), lang="pt", build_date=build_date
    )
    outputs = {
        "robots": robots_path,
        "llms": llms_path,
        "llms_full": llms_full_path,
        "en_home": en_home,
        "es_home": es_home,
        "pt_home": pt_home,
    }
    seo_metadata = load_seo_metadata(root_dir=root_dir)
    for g in get_live_games(games):
        tpl_file = g.get("templateFile")
        if not tpl_file:
            continue
        tpl_path = os.path.join(root_dir, "templates", tpl_file)
        if os.path.exists(tpl_path):
            outputs[f"templates/{tpl_file}"] = sync_game_template(
                g,
                tpl_path,
                games=games,
                seo_metadata=seo_metadata,
                date_modified=build_date,
                root_dir=root_dir,
            )
    for rel_path, lang in TRUST_FOOTER_PAGES:
        trust_path = os.path.join(root_dir, *rel_path.split("/"))
        if os.path.exists(trust_path):
            outputs[rel_path] = sync_legal_footer(
                games, trust_path, lang=lang, root_dir=root_dir, build_date=build_date
            )
    pt_marketing_path = os.path.join(root_dir, "pt", "marketing.html")
    if os.path.exists(pt_marketing_path):
        with open(pt_marketing_path, encoding="utf-8") as f:
            pt_marketing_html = f.read()
        updated_pt_marketing = _sync_mode_count_copy(
            pt_marketing_html, len(get_live_games(games)), lang="pt"
        )
        if updated_pt_marketing != pt_marketing_html:
            with open(pt_marketing_path, "w", encoding="utf-8") as f:
                f.write(updated_pt_marketing)
        outputs["pt/marketing.html"] = pt_marketing_path
    return outputs


def main():
    root_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    games = load_games_registry(os.path.join(root_dir, "games.json"))
    outputs = generate_all_geo_surfaces(games, root_dir)
    print(
        f"✓ Generated GEO surfaces: {outputs['llms']}, {outputs['llms_full']}, "
        f"{outputs['en_home']}, {outputs['es_home']}, {outputs['pt_home']}"
    )


if __name__ == "__main__":
    main()

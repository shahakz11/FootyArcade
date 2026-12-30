#!/usr/bin/env python3
"""
scripts/pt_br_guides_and_leagues.py — PT-BR Leagues Index & Top Guides Renderer
================================================================================
Generates:
  - /pt/ligas/index.html
  - /pt/guias/index.html
  - /pt/guias/jogos-wordle-futebol/index.html
  - /pt/guias/como-jogar/index.html
  - /pt/guias/verificacao-dados-transferencias/index.html
  - /pt/guias/trivia-futebol-2-jogadores/index.html
  - /pt/guias/alternativas-trivia-futebol-diaria/index.html
"""

from __future__ import annotations

import html as html_lib

from scripts.build_geo_surfaces import (
    accent_hue_from_hex,
    format_lives_label,
    get_live_games,
)
from scripts.i18n_locale import get_game_locale_field, get_locale_config
from scripts.jsonld_graph import (
    DATE_PUBLISHED,
    ORG_ID,
    SITE_URL,
    build_breadcrumb_node,
    build_collection_page_graph,
    build_faq_node,
    build_organization_node,
    build_website_node,
    get_website_id,
    resolve_date_modified,
)


def _esc(val) -> str:
    return html_lib.escape(str(val), quote=True)


PT_GUIDE_SPECS: dict[str, dict] = {
    "football_wordle": {
        "en_path": "/guides/football-wordle-games/",
        "es_path": "/es/guias/juegos-wordle-futbol/",
        "pt_path": "/pt/guias/jogos-wordle-futebol/",
        "accent": "#10b981",
        "icon": "grid_on",
        "badge": "GUIA PT-BR · 12 MODOS DIÁRIOS · SEM CADASTRO",
        "title": "Jogos Estilo Wordle de Futebol Grátis (2026) | Playmaker",
        "description": (
            "Descubra os 12 jogos diários estilo Wordle de futebol grátis no Playmaker: "
            "Top Transferências, Artilheiros, Escalação, Cadeia de Jogadores e Mais ou Menos."
        ),
        "h1": 'JOGOS ESTILO <span class="text-primary-container neon-text-glow">WORDLE DE FUTEBOL</span>',
        "subtitle": (
            "Todos os dias às 00:00 UTC o Playmaker libera 12 desafios rápidos de futebol no navegador, "
            "com grade compartilhável sem spoilers, sequência diária e revisão automática do VAR."
        ),
        "sections": [
            (
                "Por que o Playmaker é o Arcade Completo de Futebol Diário",
                (
                    "Em vez de oferecer apenas um quiz por dia, o Playmaker reúne 12 modos complementares "
                    "sobre contratações recordes, trajetórias de carreira, artilheiros, escalações históricas, "
                    "conexões entre clubes e comparações de estatísticas. Cada partida leva de 1 a 3 minutos "
                    "e funciona 100% grátis no celular ou computador, sem cadastro."
                ),
            ),
            (
                "Modos Mais Jogados no Brasil",
                (
                    "Os favoritos da comunidade brasileira são Top Transferências (adivinhar as 10 maiores "
                    "contratações em euros), Escalação (reconstruir o time titular de grandes decisões), "
                    "Destino da Transferência (seguir a carreira de um craque clube a clube) e Mais ou Menos "
                    "(comparar gols, jogos e valores em 10 rodadas)."
                ),
            ),
            (
                "Prática Ilimitada e Duelos com Amigos",
                (
                    "Terminou os 12 tabuleiros do dia? Continue jogando nos 95 pacotes por liga em Prática "
                    "Ilimitada ou desafie amigos no modo Passa e Joga (2 jogadores no mesmo aparelho) e "
                    "Desafio Online com link direto para WhatsApp."
                ),
            ),
        ],
        "faqs": [
            (
                "Qual é o melhor jogo estilo Wordle de futebol em português?",
                "O Playmaker oferece 12 modos diários em português do Brasil — incluindo Top Transferências, Escalação, Artilheiros, Companheiros e Mais ou Menos — grátis e sem cadastro.",
            ),
            (
                "Que horas os novos desafios diários são liberados?",
                "Todos os 12 modos são atualizados diariamente às 00:00 UTC (21h no horário de Brasília), além de manterem os últimos 7 dias jogáveis no arquivo.",
            ),
            (
                "Preciso baixar aplicativo ou criar conta para jogar?",
                "Não. Todos os jogos rodam direto no navegador do celular ou computador e salvam sua sequência localmente sem exigir login.",
            ),
        ],
    },
    "how_to_play": {
        "en_path": "/guides/how-to-play/",
        "es_path": "/es/guias/como-jugar/",
        "pt_path": "/pt/guias/como-jogar/",
        "accent": "#0ea5e9",
        "icon": "menu_book",
        "badge": "MANUAL OFICIAL · REGRAS DOS 12 MODOS · DICAS E VAR",
        "title": "Como Jogar Playmaker: Regras dos 12 Modos | Playmaker",
        "description": (
            "Aprenda como jogar os 12 modos diários do Playmaker: vidas, dicas estratégicas, "
            "revisão automática do VAR, Passa e Joga 2 jogadores e pacotes de ligas."
        ),
        "h1": 'COMO JOGAR <span class="text-primary-container neon-text-glow">PLAYMAKER</span>',
        "subtitle": (
            "Guia rápido das regras, sistema de vidas, dicas, revisão automática do VAR e modos "
            "multijogador para dominar os 12 desafios diários de futebol."
        ),
        "sections": [
            (
                "1. Escolha um dos 12 Desafios Diários",
                (
                    "Cada modo testa um recorte diferente do futebol mundial: transferências em euros "
                    "(Top Transferências e Destino da Transferência), gols por temporada (Artilheiros), "
                    "memória tática (Escalação), conexões de carreira (Cadeia de Jogadores, Jogou Com e "
                    "Companheiros), nacionalidades (Passaporte FC) e comparações rápidas (Mais ou Menos)."
                ),
            ),
            (
                "2. Use o Buscador com Autocompletar e Gerencie suas Vidas",
                (
                    "Digite o nome do jogador ou clube e selecione na lista oficial para evitar erros de "
                    "digitação. Acertos ficam travados no tabuleiro sem custo; cada erro desconta 1 vida "
                    "(exceto em Mais ou Menos, que usa 10 rodadas). Dicas opcionais revelam ano, valor, "
                    "nacionalidade ou posição."
                ),
            ),
            (
                "3. Revise Respostas no VAR e Compartilhe Sem Spoilers",
                (
                    "Se você acreditar que um jogador se encaixa no critério mas não foi aceito, clique em "
                    "Consultar VAR para validar o registro contra a base do Transfermarkt. Ao final, copie "
                    "sua grade de emojis ou gere o cartão PNG para compartilhar com amigos."
                ),
            ),
        ],
        "faqs": [
            (
                "Como funciona o botão Consultar VAR?",
                "Nos modos de resposta aberta, o Consultar VAR verifica em tempo real se o jogador citado atende aos registros oficiais de transferências ou partidas da base do Playmaker.",
            ),
            (
                "Posso jogar os desafios de dias anteriores?",
                "Sim. Use as setas de arquivo no topo de cada jogo para revisitar e jogar os últimos 7 dias de desafios diários.",
            ),
            (
                "Como funciona a pontuação na Classificação Global?",
                "Cada um dos 12 modos gera até 100 pontos diários (máximo de 1.200 pontos por dia) de acordo com precisão, vidas restantes e uso de dicas.",
            ),
        ],
    },
    "transfer_fact_check": {
        "en_path": "/guides/transfer-trivia-fact-check/",
        "es_path": "/es/guias/verificacion-datos-fichajes/",
        "pt_path": "/pt/guias/verificacao-dados-transferencias/",
        "accent": "#f59e0b",
        "icon": "verified",
        "badge": "METODOLOGIA · TRANSFERMARKT · CORTE JUNHO 2026",
        "title": "Verificação de Dados e Transferências | Playmaker",
        "description": (
            "Entenda como o Playmaker verifica taxas de transferência em euros (€), exclusão de "
            "empréstimos, artilharias e escalações históricas até junho de 2026."
        ),
        "h1": 'VERIFICAÇÃO DE <span class="text-primary-container neon-text-glow">DADOS E TRANSFERÊNCIAS</span>',
        "subtitle": (
            "Transparência total sobre nossas fontes oficiais, conversão de moedas para euros (€), "
            "critérios de empréstimo e auditoria automatizada do VAR."
        ),
        "sections": [
            (
                "Taxas em Euros (€) e Exclusão de Empréstimos",
                (
                    "Todos os rankings de Top Transferências e Destino da Transferência utilizam valores "
                    "padronizados em euros (€) conforme registrados no Transfermarkt, garantindo comparação "
                    "justa entre clubes ingleses, espanhóis, italianos, alemães, franceses e sul-americanos. "
                    "Empréstimos e transferências sem custo são excluídos para evitar ambiguidades."
                ),
            ),
            (
                "Cobertura Histórica e Atualização de Junho de 2026",
                (
                    "Nossa base cobre transferências profissionais sênior, jogos de clubes desde 1990, "
                    "artilharias das cinco grandes ligas e competições da UEFA (2012/13–2025/26) e elencos "
                    "oficiais de partidas históricas da Champions League, Copa do Mundo e ligas nacionais."
                ),
            ),
            (
                "Auditoria Contínua e Correções da Comunidade",
                (
                    "Além do motor automático do VAR dentro dos jogos, qualquer torcedor pode reportar "
                    "divergências pela página de Reportar Problema. Todas as correções são validadas contra "
                    "súmulas oficiais da FIFA, UEFA e Transfermarkt antes de entrar nos pacotes."
                ),
            ),
        ],
        "faqs": [
            (
                "Por que os valores das transferências estão em euros (€) e não em reais ou libras?",
                "O euro (€) é o padrão internacional de referência do Transfermarkt, evitando distorções cambiais entre janelas de transferências de diferentes décadas.",
            ),
            (
                "Empréstimos com opção de compra contam em Top Transferências?",
                "Não. Apenas transferências definitivas pagas em nível sênior entram nos rankings de Top Transferências e Destino da Transferência.",
            ),
            (
                "Até que data os dados do Playmaker estão atualizados?",
                "O corte atual dos snapshots verificados do Transfermarkt vai até junho de 2026 em todos os 12 modos diários e 95 pacotes por competição.",
            ),
        ],
    },
    "two_player_trivia": {
        "en_path": "/guides/2-player-football-trivia/",
        "es_path": "/es/guias/trivia-futbol-2-jugadores/",
        "pt_path": "/pt/guias/trivia-futebol-2-jogadores/",
        "accent": "#a855f7",
        "icon": "group",
        "badge": "MULTIPLAYER LOCAL E ONLINE · 2 JOGADORES · SEM CADASTRO",
        "title": "Trivia de Futebol para 2 Jogadores | Playmaker",
        "description": (
            "Como jogar trivia de futebol para 2 jogadores grátis no celular ou computador: "
            "Passa e Joga local, relógio por turno, Desafio Online e Ligas Privadas."
        ),
        "h1": 'TRIVIA DE FUTEBOL <span class="text-primary-container neon-text-glow">PARA 2 JOGADORES</span>',
        "subtitle": (
            "Transforme qualquer partida do Playmaker em um duelo 1v1 no mesmo celular com Passa e Joga "
            "ou envie um link de Desafio Online para competir à distância."
        ),
        "sections": [
            (
                "Passa e Joga: Duelo Local em Um Só Aparelho",
                (
                    "No modo Passa e Joga, dois amigos alternam palpites no mesmo tabuleiro verificado, "
                    "escolhem entre 3, 5 ou 7 vidas e podem ativar cronômetro por turno (15s, 30s ou 45s). "
                    "O placar da série acompanha automaticamente quem vence mais rodadas na sessão."
                ),
            ),
            (
                "Desafio Online Assíncrono pelo WhatsApp",
                (
                    "Prefere jogar à distância? Abra qualquer um dos 12 modos em Desafio Online, complete "
                    "seu tabuleiro e compartilhe o link gerado no WhatsApp. Seu amigo enfrenta exatamente "
                    "a mesma semente de desafio e vê na hora quem pontuou mais."
                ),
            ),
            (
                "Ligas Privadas de Amigos",
                (
                    "Crie um grupo fechado com código de 6 caracteres e link ?league=CODE sem precisar de "
                    "e-mail ou senha. As classificações diárias e semanais somam automaticamente a pontuação "
                    "da turma nos 12 modos."
                ),
            ),
        ],
        "faqs": [
            (
                "Quais modos aceitam Passa e Joga para 2 jogadores?",
                "Todos os modos de tabuleiro por turnos do Playmaker aceitam Passa e Joga no mesmo celular ou computador, com acesso direto em /pt/jogar/pasa-e-joga/.",
            ),
            (
                "Como funciona o desempate no Passa e Joga?",
                "Se os dois jogadores terminarem empatados em pontos, vence quem conservou mais vidas; persistindo o empate, ganha quem usou menos dicas.",
            ),
            (
                "É preciso pagar ou criar conta para jogar com amigos?",
                "Não. Tanto o Passa e Joga quanto o Desafio Online e as Ligas Privadas são 100% gratuitos e sem cadastro.",
            ),
        ],
    },
    "daily_alternatives": {
        "en_path": "/guides/daily-football-trivia-alternatives/",
        "es_path": "/es/guias/alternativas-trivia-futbol-diaria/",
        "pt_path": "/pt/guias/alternativas-trivia-futebol-diaria/",
        "accent": "#06b6d4",
        "icon": "compare",
        "badge": "COMPARATIVO 2026 · 12 MODOS EM UM SÓ LUGAR",
        "title": "Alternativas de Trivia Diária de Futebol | Playmaker",
        "description": (
            "Compare alternativas de trivia diária de futebol em português: carreira, "
            "grade, artilheiros e transferências nos 12 modos grátis do Playmaker."
        ),
        "h1": 'ALTERNATIVAS DE <span class="text-primary-container neon-text-glow">TRIVIA DIÁRIA DE FUTEBOL</span>',
        "subtitle": (
            "Reúna em um só arcade os melhores formatos de quiz diário de futebol em português do "
            "Brasil, com prática ilimitada por liga e cobertura do Brasileirão e Libertadores."
        ),
        "sections": [
            (
                "Todos os Formatos Clássicos em Uma Única Página",
                (
                    "Quem gosta de jogos diários de futebol costuma alternar entre vários sites diferentes "
                    "para jogar grade de clubes, adivinhar carreira, escalação ou comparações de estatísticas. "
                    "O Playmaker unifica 12 formatos em português com a mesma interface rápida e sem anúncios intrusivos."
                ),
            ),
            (
                "Cobertura Brasileira e Sul-Americana",
                (
                    "Além das grandes ligas europeias e da Copa do Mundo, o Playmaker traz hubs dedicados "
                    "ao Brasileirão Série A, Copa Libertadores, Seleção Brasileira, Flamengo, Palmeiras, "
                    "Benfica, FC Porto e Sporting CP."
                ),
            ),
            (
                "Sem Limite de 1 Partida por Dia",
                (
                    "Quando terminar o circuito diário, acesse os 95 pacotes em Prática Ilimitada para "
                    "treinar Premier League, Champions League, LaLiga, Serie A, Bundesliga, Ligue 1, Europa "
                    "League e Copa do Mundo quando quiser."
                ),
            ),
        ],
        "faqs": [
            (
                "O Playmaker tem jogos parecidos com grade de futebol e carreira de jogador?",
                "Sim. Isso e Aquilo traz o formato de grade de futebol, Destino da Transferência e Cadeia de Jogadores testam trajetórias de carreira e Escalação desafia times titulares históricos.",
            ),
            (
                "O Playmaker está totalmente em português do Brasil?",
                "Sim. Todos os 12 jogos diários, os 95 pacotes das principais ligas, os hubs de prática e os destaques do Brasileirão e Libertadores estão disponíveis em português.",
            ),
            (
                "Quanto custa jogar os 12 modos e os pacotes de prática?",
                "É 100% gratuito e não exige assinatura nem login.",
            ),
        ],
    },
}


def render_pt_leagues_index(hubs_mod, games, records_by_league, date_modified=None) -> str:
    """Renders /pt/ligas/index.html linking LatAm hubs and all 8 flagship league-mode packs."""
    from scripts import build_league_mode_pages

    resolved_date = resolve_date_modified(date_modified)
    en_path = "/leagues/"
    es_path = "/es/ligas/"
    pt_path = "/pt/ligas/"
    canonical_url = f"{SITE_URL}{pt_path}"
    asset_prefix = "../../"
    league_count, total_packs, packs_by_slug = hubs_mod.get_league_pack_summary()

    title = "Ligas e Pacotes de Trivia de Futebol | Playmaker"
    description = (
        f"Explore {league_count} grandes competições, {total_packs} pacotes jogáveis, "
        "Brasileirão Série A e Copa Libertadores grátis no navegador."
    )

    latam_cards = [
        (
            "Brasileirão Série A",
            "Transferências verificadas, artilheiros e clubes históricos do futebol brasileiro.",
            "/pt/ligas/brasileirao/",
            "#10b981",
            "HUB BRASIL",
        ),
        (
            "Copa Libertadores",
            "Flamengo, Palmeiras, River Plate, Boca Juniors e lendas da América do Sul.",
            "/pt/ligas/copa-libertadores/",
            "#0ea5e9",
            "HUB LATAM",
        ),
    ]
    latam_html = "\n".join(
        f"""                <a href="{href}" class="glass-card rounded-2xl p-5 border border-white/10 hover:border-accent/50 transition-all flex flex-col justify-between gap-3 group">
                    <div class="space-y-1.5">
                        <span class="font-mono text-[10px] uppercase tracking-widest fa-accent-{accent_hue_from_hex(col)}">{_esc(tag)}</span>
                        <h3 class="font-headline text-2xl italic uppercase text-on-background group-hover:text-accent transition-colors">{_esc(name)}</h3>
                        <p class="text-xs text-on-surface-variant leading-relaxed">{_esc(desc)}</p>
                    </div>
                    <div class="pt-2 border-t border-white/10 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-accent">
                        <span>ABRIR HUB</span>
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>
                    </div>
                </a>"""
        for name, desc, href, col, tag in latam_cards
    )

    # Group all 95 PT-BR flagship league-mode pages by competition
    league_sections = []
    itemlist_items = [(n, f"{SITE_URL}{h}") for n, _, h, _, _ in latam_cards]
    for league_slug in build_league_mode_pages.FLAGSHIP_LEAGUES:
        lmeta = build_league_mode_pages.LEAGUE_META[league_slug]
        lname = lmeta["name_pt"]
        entries = [
            e
            for e in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS
            if e["league_slug"] == league_slug
        ]
        if entries:
            itemlist_items.append(
                (f"{lname} · Top Transferências", f"{SITE_URL}{entries[0]['pt_path']}")
            )
        pills = "\n".join(
            f'                        <a href="{e["pt_path"]}" class="inline-flex items-center min-h-[40px] px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 hover:border-accent/50 hover:text-accent text-xs font-mono transition-colors">{_esc(build_league_mode_pages.PROMOTED_MODES_BY_ID[e["game_id"]]["name_pt"])}</a>'
            for e in entries
        )
        pack_cnt = packs_by_slug.get(league_slug, len(entries))
        league_sections.append(
            f"""                <div class="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
                    <div class="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                        <h3 class="font-headline text-2xl italic uppercase text-on-background">{_esc(lname)}</h3>
                        <span class="font-mono text-[11px] uppercase tracking-wider text-accent">{pack_cnt} PACOTES</span>
                    </div>
                    <div class="flex flex-wrap gap-2">
{pills}
                    </div>
                </div>"""
        )
    flagship_html = "\n".join(league_sections)

    # PT-BR entity hubs (clubs & nations)
    pt_entities = [
        ("/pt/selecoes/brasil/", "Seleção Brasileira", "SELEÇÃO"),
        ("/pt/selecoes/portugal/", "Seleção de Portugal", "SELEÇÃO"),
        ("/pt/clubes/flamengo/", "Flamengo", "CLUBE"),
        ("/pt/clubes/palmeiras/", "Palmeiras", "CLUBE"),
        ("/pt/clubes/benfica/", "Benfica", "CLUBE"),
        ("/pt/clubes/porto/", "FC Porto", "CLUBE"),
        ("/pt/clubes/sporting-cp/", "Sporting CP", "CLUBE"),
    ]
    entities_html = "\n".join(
        f"""                <a href="{href}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-accent/40 transition-colors">
                    <div>
                        <div class="font-mono text-[10px] uppercase tracking-widest text-on-surface-variant">{tag}</div>
                        <div class="font-headline text-lg italic uppercase text-on-background">{_esc(label)}</div>
                    </div>
                    <span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>"""
        for href, label, tag in pt_entities
    )

    live_games = get_live_games(games)
    mode_pills = "\n".join(
        f"""                <a href="/pt/games/{g["id"]}.html" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-accent/40 transition-colors">
                    <span class="font-headline text-lg italic uppercase text-on-background">{_esc(get_game_locale_field(g, "name", "pt"))}</span>
                    <span class="font-mono text-[11px] text-accent">{_esc(format_lives_label(g, lang="pt"))}</span>
                </a>"""
        for g in live_games
    )

    faqs = [
        (
            "Quantos pacotes de ligas estão disponíveis em português?",
            f"O Playmaker oferece {total_packs} pacotes jogáveis nas {league_count} maiores competições do futebol mundial, além de hubs dedicados ao Brasileirão Série A e à Copa Libertadores.",
        ),
        (
            "Os pacotes por liga funcionam sem limite diário?",
            "Sim. Você pode jogar quantas partidas quiser nos pacotes de Premier League, Champions League, Copa do Mundo, LaLiga, Serie A, Bundesliga, Ligue 1 e Europa League sem afetar sua sequência diária.",
        ),
        (
            "Preciso criar conta para acessar os pacotes em português?",
            "Não. Todos os pacotes e hubs de competição são 100% gratuitos, sem cadastro e verificados no Transfermarkt até junho de 2026.",
        ),
    ]
    faq_html = "\n".join(
        f"""                <details class="glass-card rounded-xl px-4 py-1.5 group">
                    <summary class="min-h-[44px] flex items-center font-title text-sm font-bold text-on-background cursor-pointer group-open:text-accent transition-colors">{_esc(q)}</summary>
                    <div class="mt-2 pb-2.5 text-on-surface-variant text-sm leading-relaxed"><p>{_esc(a)}</p></div>
                </details>"""
        for q, a in faqs
    )

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang="pt",
        date_modified=resolved_date,
        itemlist_name="Ligas e Pacotes de Trivia de Futebol",
        itemlist_items=itemlist_items,
        breadcrumb_items=[("Início", f"{SITE_URL}/pt/"), ("Ligas", canonical_url)],
        faqs=faqs,
        games=games,
        breadcrumb_first=True,
    )

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="Navegação" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="/pt/" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">Início</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <span class="text-accent font-semibold">Ligas</span>
            </nav>
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full border fa-accent-badge-emerald font-mono text-[11px] uppercase tracking-widest">
                <span>{total_packs} PACOTES VERIFICADOS · BRASILEIRÃO · LIBERTADORES · EUROPA</span>
            </div>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">LIGAS E PACOTES <span class="text-primary-container neon-text-glow">DE FUTEBOL</span></h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{_esc(description)}</p>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">DESTAQUES DO BRASIL E AMÉRICA DO SUL</h2>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
{latam_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">PACOTES JOGÁVEIS POR COMPETIÇÃO ({total_packs} MODOS)</h2>
            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
{flagship_html}
            </div>
        </section>

        <section class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant">CLUBES E SELEÇÕES EM PORTUGUÊS</h2>
                <div class="flex flex-wrap items-center gap-4">
                    <a href="/pt/clubes/" class="inline-flex items-center min-h-[44px] font-mono text-xs text-accent hover:underline">Todos os clubes →</a>
                    <a href="/pt/selecoes/" class="inline-flex items-center min-h-[44px] font-mono text-xs text-accent hover:underline">Todas as seleções →</a>
                </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
{entities_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">TODOS OS 12 MODOS DIÁRIOS EM PORTUGUÊS</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{mode_pills}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">PERGUNTAS FREQUENTES</h2>
            <div class="space-y-3">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">MAIS MODOS E GUIAS PT-BR</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <a href="/pt/jogar/pasa-e-joga/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-emerald">Passa e Joga (2J)</span>
                    <span class="material-symbols-outlined fa-accent-emerald text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/jogar/desafio-online/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-cyan">Desafio Online</span>
                    <span class="material-symbols-outlined fa-accent-cyan text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/jogar/pratica/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-amber">Prática Ilimitada</span>
                    <span class="material-symbols-outlined fa-accent-amber text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/guias/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-purple">Guias PT-BR</span>
                    <span class="material-symbols-outlined fa-accent-purple text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
            </div>
        </section>"""

    return hubs_mod.render_hub_page_shell(
        lang="pt",
        title=title,
        description=description,
        canonical_path=pt_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="website",
    )


def render_pt_guides_index(hubs_mod, games, date_modified=None) -> str:
    """Renders /pt/guias/index.html linking all graduated PT-BR guides."""
    resolved_date = resolve_date_modified(date_modified)
    en_path = "/guides/"
    es_path = "/es/guias/"
    pt_path = "/pt/guias/"
    canonical_url = f"{SITE_URL}{pt_path}"
    asset_prefix = "../../"
    title = "Guias de Trivia de Futebol em Português | Playmaker"
    description = (
        "Guias completos em português para dominar os 12 modos do Playmaker: regras, "
        "verificação de transferências, jogos estilo Wordle de futebol e modo 2 jogadores."
    )

    cards = []
    itemlist_items = []
    for key, spec in PT_GUIDE_SPECS.items():
        href = spec["pt_path"]
        name = spec["title"].replace(" | Playmaker", "")
        itemlist_items.append((name, f"{SITE_URL}{href}"))
        hue = accent_hue_from_hex(spec["accent"])
        cards.append(
            f"""                <a href="{href}" class="glass-card rounded-2xl p-5 border border-white/10 hover:border-accent/50 transition-all flex flex-col justify-between gap-3 group">
                    <div class="space-y-2">
                        <div class="flex items-center justify-between">
                            <span class="font-mono text-[10px] uppercase tracking-widest fa-accent-{hue}">GUIA PT-BR</span>
                            <span class="material-symbols-outlined text-[18px] fa-accent-{hue}" aria-hidden="true">{spec["icon"]}</span>
                        </div>
                        <h2 class="font-headline text-2xl italic uppercase text-on-background group-hover:text-accent transition-colors">{_esc(name)}</h2>
                        <p class="text-xs text-on-surface-variant leading-relaxed">{_esc(spec["description"])}</p>
                    </div>
                    <div class="pt-2 border-t border-white/10 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-accent">
                        <span>LER GUIA</span>
                        <span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span>
                    </div>
                </a>"""
        )

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang="pt",
        date_modified=resolved_date,
        itemlist_name="Guias de Trivia de Futebol PT-BR",
        itemlist_items=itemlist_items,
        breadcrumb_items=[("Início", f"{SITE_URL}/pt/"), ("Guias", canonical_url)],
        faqs=[],
        games=games,
        breadcrumb_first=True,
    )

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="Navegação" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="/pt/" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">Início</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <span class="text-accent font-semibold">Guias</span>
            </nav>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">GUIAS DE <span class="text-primary-container neon-text-glow">TRIVIA DE FUTEBOL</span></h1>
            <p class="font-title text-base sm:text-lg text-on-surface-variant max-w-2xl mx-auto">{_esc(description)}</p>
        </section>

        <section class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
{chr(10).join(cards)}
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">EXPLORE TAMBÉM EM PORTUGUÊS</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <a href="/pt/ligas/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-emerald">Todas as Ligas</span>
                    <span class="material-symbols-outlined fa-accent-emerald text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/jogar/pasa-e-joga/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-cyan">Passa e Joga</span>
                    <span class="material-symbols-outlined fa-accent-cyan text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/jogar/desafio-online/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-purple">Desafio Online</span>
                    <span class="material-symbols-outlined fa-accent-purple text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/jogar/pratica/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-amber">Prática Ilimitada</span>
                    <span class="material-symbols-outlined fa-accent-amber text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
            </div>
        </section>"""

    return hubs_mod.render_hub_page_shell(
        lang="pt",
        title=title,
        description=description,
        canonical_path=pt_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="website",
    )


def render_pt_guide_page(route_key: str, hubs_mod, games, date_modified=None) -> str:
    """Renders an individual PT-BR guide page from PT_GUIDE_SPECS."""
    spec = PT_GUIDE_SPECS[route_key]
    resolved_date = resolve_date_modified(date_modified)
    en_path = spec["en_path"]
    es_path = spec["es_path"]
    pt_path = spec["pt_path"]
    canonical_url = f"{SITE_URL}{pt_path}"
    asset_prefix = "../../../"
    hue = accent_hue_from_hex(spec["accent"])
    short_name = spec["title"].replace(" | Playmaker", "")

    sections_html = "\n".join(
        f"""        <section class="glass-card rounded-2xl p-6 border border-white/10 space-y-3">
            <h2 class="font-headline text-2xl italic uppercase text-accent">{_esc(sec_title)}</h2>
            <p class="font-body text-sm sm:text-base text-on-surface-variant leading-relaxed">{_esc(sec_body)}</p>
        </section>"""
        for sec_title, sec_body in spec["sections"]
    )

    faq_html = "\n".join(
        f"""                <details class="glass-card rounded-xl px-4 py-1.5 group">
                    <summary class="min-h-[44px] flex items-center font-title text-sm font-bold text-on-background cursor-pointer group-open:text-accent transition-colors">{_esc(q)}</summary>
                    <div class="mt-2 pb-2.5 text-on-surface-variant text-sm leading-relaxed"><p>{_esc(a)}</p></div>
                </details>"""
        for q, a in spec["faqs"]
    )

    sibling_cards = "\n".join(
        f"""                <a href="{other["pt_path"]}" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-base italic uppercase text-on-background">{_esc(other["title"].replace(" | Playmaker", ""))}</span>
                    <span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>"""
        for k, other in PT_GUIDE_SPECS.items()
        if k != route_key
    )

    graph = [
        build_organization_node(games=games, lang="pt"),
        build_website_node(lang="pt"),
        build_breadcrumb_node(
            [
                ("Início", f"{SITE_URL}/pt/"),
                ("Guias", f"{SITE_URL}/pt/guias/"),
                (short_name, canonical_url),
            ]
        ),
        {
            "@type": "Article",
            "@id": f"{canonical_url}#article",
            "headline": short_name,
            "description": spec["description"],
            "inLanguage": get_locale_config("pt")["htmlLang"],
            "author": {"@id": ORG_ID},
            "publisher": {"@id": ORG_ID},
            "isPartOf": {"@id": get_website_id("pt")},
            "datePublished": DATE_PUBLISHED,
            "dateModified": resolved_date,
            "mainEntityOfPage": canonical_url,
        },
        build_faq_node(spec["faqs"]),
    ]
    jsonld_obj = {"@context": "https://schema.org", "@graph": graph}

    main_html = f"""        <section class="text-center max-w-3xl mx-auto space-y-4">
            <nav aria-label="Navegação" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
                <a href="/pt/" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">Início</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <a href="/pt/guias/" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-on-background transition-colors">Guias</a>
                <span aria-hidden="true" class="text-on-surface-variant">/</span>
                <span class="text-accent font-semibold">{_esc(short_name)}</span>
            </nav>
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full border fa-accent-badge-{hue} font-mono text-[11px] uppercase tracking-widest">
                <span class="material-symbols-outlined text-[15px]" aria-hidden="true">{spec["icon"]}</span>
                <span>{_esc(spec["badge"])}</span>
            </div>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background">{spec["h1"]}</h1>
            <p class="font-title text-sm sm:text-base text-on-surface-variant max-w-2xl mx-auto">{_esc(spec["subtitle"])}</p>
        </section>

{sections_html}

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">PERGUNTAS FREQUENTES</h2>
            <div class="space-y-3">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">OUTROS GUIAS E MODOS PT-BR</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
{sibling_cards}
            </div>
        </section>"""

    return hubs_mod.render_hub_page_shell(
        lang="pt",
        title=spec["title"],
        description=spec["description"],
        canonical_path=pt_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        main_html=main_html,
        og_type="article",
    )

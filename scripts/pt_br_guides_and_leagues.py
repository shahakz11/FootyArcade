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
                "Por que o Playmaker é o Arcade Completo de Wordle de Futebol Diário",
                (
                    "Quem procura jogos estilo Wordle de futebol em português costuma encontrar sites com "
                    "apenas um desafio isolado por dia. O Playmaker reúne 12 modos complementares no mesmo "
                    "arcade diário, cobrindo contratações recordes em euros (€), trajetórias de carreira "
                    "clube a clube, artilheiros por temporada, escalações clássicas de grandes decisões, "
                    "conexões entre clubes, companheiros de elenco e comparações rápidas de estatísticas. "
                    "Cada partida dura de 1 a 3 minutos, roda 100% grátis no navegador do celular ou "
                    "computador sem exigir cadastro e entrega uma grade compartilhável sem spoilers para "
                    "enviar no WhatsApp ou X."
                ),
            ),
            (
                "Os Modos Estilo Wordle de Futebol Mais Jogados no Brasil",
                (
                    "Entre a comunidade brasileira, os favoritos combinam lógica de dedução com memória "
                    "futebolística: em Top Transferências você tenta descobrir as 10 maiores contratações "
                    "pagas de um clube ou seleção em euros; em Destino da Transferência você segue a linha "
                    "do tempo reversa de um craque até identificar o jogador misterioso; em Escalação você "
                    "reconstrói o onze titular de finais da Copa do Mundo, Champions League ou clássicos "
                    "europeus; e em Isso e Aquilo você preenche uma grade 3x3 cruzando clubes, títulos e "
                    "nacionalidades — no mesmo espírito de jogos como Futebol 11, Immaculate Footy e Termo, "
                    "mas com 12 variações diárias em português do Brasil."
                ),
            ),
            (
                "Como Funcionam o Reinício às 00:00 UTC, as Vidas e a Sequência Diária",
                (
                    "Todos os 12 tabuleiros diários renovam juntos às 00:00 UTC (21h no horário de "
                    "Brasília), permitindo que amigos no Brasil, em Portugal e no mundo inteiro joguem "
                    "exatamente os mesmos desafios no mesmo dia. Os modos de tabuleiro oferecem de 3 a 6 "
                    "vidas conforme a mecânica, com dicas opcionais que revelam nacionalidade, posição, "
                    "ano ou clube de origem. Suas vitórias, pontuações normalizadas (até 1.200 pontos por "
                    "dia na Classificação Global) e 18 medalhas de marco ficam salvas localmente no "
                    "navegador com total privacidade, sem precisar criar login ou informar e-mail."
                ),
            ),
            (
                "Dados Verificados do Transfermarkt até Junho de 2026 e Revisão do VAR",
                (
                    "Nada estraga mais um jogo diário de futebol do que respostas desatualizadas ou "
                    "critérios confusos. Por isso, todas as transferências em euros (€), exclusões de "
                    "empréstimos, artilharias e registros de partidas sênior desde 1990 no Playmaker são "
                    "auditados contra snapshots verificados do Transfermarkt atualizados até junho de "
                    "2026. Além disso, nos modos de resposta aberta como Isso e Aquilo, Conexão de Clubes, "
                    "Cadeia de Jogadores e Qualquer Um Menos, o botão Consultar VAR permite auditar em "
                    "tempo real qualquer jogador válido que você citar."
                ),
            ),
            (
                "Prática Ilimitada por Liga, Brasileirão, Libertadores e Duelos 2P",
                (
                    "Terminou os 12 tabuleiros diários e quer continuar jogando? Acesse os pacotes de "
                    "Prática Ilimitada filtrados para Copa do Mundo, Liga dos Campeões, Premier League, "
                    "La Liga, Serie A, Bundesliga, Ligue 1 e Liga Europa, ou explore os hubs verificados "
                    "do Brasileirão Série A (17 clubes e 252 jogadores na base BRA1) e da Copa Libertadores "
                    "(32 clubes e 405 jogadores na base CLI). Você também pode ativar o modo Passa e Joga "
                    "para duelar em 2 jogadores no mesmo aparelho ou enviar um link de Desafio Online no "
                    "WhatsApp para competir na mesma semente de desafio."
                ),
            ),
            (
                "Dicas Rápidas para Manter sua Sequência nos Jogos Estilo Wordle de Futebol",
                (
                    "Para proteger sua sequência diária, comece pelos modos em que você tem maior "
                    "segurança — como Artilheiros ou Mais ou Menos — e avance depois para grades abertas "
                    "como Isso e Aquilo e Passaporte FC. Aproveite o buscador com autocompletar para "
                    "confirmar a grafia exata de cada atleta, revise as tabelas verificadas nos hubs de "
                    "ligas quando quiser aquecer a memória e salve o Playmaker na tela inicial do celular "
                    "como aplicativo web gratuito para abrir os 12 desafios do dia em um toque."
                ),
            ),
        ],
        "faqs": [
            (
                "Qual é o melhor jogo estilo Wordle de futebol em português?",
                "O Playmaker oferece 12 modos diários em português do Brasil — incluindo Top Transferências, Escalação, Artilheiros, Isso e Aquilo, Companheiros e Mais ou Menos — grátis e sem cadastro.",
            ),
            (
                "Que horas os novos desafios diários são liberados?",
                "Todos os 13 modos são atualizados diariamente às 00:00 UTC (21h no horário de Brasília), além de manterem os últimos 7 dias jogáveis no arquivo.",
            ),
            (
                "Preciso baixar aplicativo ou criar conta para jogar?",
                "Não. Todos os jogos rodam direto no navegador do celular ou computador e salvam sua sequência localmente sem exigir login.",
            ),
            (
                "O Playmaker tem cobertura do Brasileirão, Copa Libertadores e Copa do Mundo?",
                "Sim. Além dos 12 modos diários, o Playmaker oferece hubs dedicados em português para Copa do Mundo, Liga dos Campeões, Premier League, La Liga, Brasileirão Série A e Copa Libertadores.",
            ),
            (
                "Como funciona a grade compartilhável sem spoilers?",
                "Ao encerrar qualquer partida, clique em Compartilhar para copiar o resumo em emojis ou baixar o cartão PNG com sua pontuação sem revelar os nomes dos jogadores do dia.",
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
                "1. Escolha um dos 12 Desafios Diários de Futebol",
                (
                    "Cada modo do Playmaker testa uma habilidade diferente da sua memória futebolística "
                    "em partidas rápidas de 1 a 3 minutos no navegador. Os modos de mercado (Top "
                    "Transferências e Destino da Transferência) trabalham taxas definitivas em euros (€) "
                    "verificadas no Transfermarkt; Artilheiros cobra o top 10 de gols de grandes ligas; "
                    "Escalação desafia você a completar o onze titular de jogos históricos; Conexão de "
                    "Clubes, Cadeia de Jogadores, Jogou Com e Companheiros exploram vínculos de vestiário; "
                    "Passaporte FC e Isso e Aquilo cruzam nacionalidades e clubes; Qualquer Um Menos exige "
                    "evitar o nome proibido; e Mais ou Menos coloca estatísticas frente a frente."
                ),
            ),
            (
                "2. Use o Buscador com Autocompletar e Gerencie suas Vidas",
                (
                    "Ao abrir qualquer desafio, comece digitando o nome do jogador ou clube no campo de "
                    "busca e selecione o registro oficial na lista de sugestões para evitar erros de "
                    "acentuação ou grafia. Cada acerto fica travado automaticamente no tabuleiro sem "
                    "consumir vidas, enquanto palpites incorretos descontam 1 vida (os modos variam entre "
                    "3, 5 ou 6 vidas, além de Companheiros com 10 rodadas). Quando ficar em dúvida em uma "
                    "casa difícil, ative as dicas opcionais para revelar nacionalidade, posição, temporada "
                    "ou valor de mercado e preservar sua sequência."
                ),
            ),
            (
                "3. Consulte o VAR Automático em Modos de Resposta Aberta",
                (
                    "Nos modos em que vários jogadores podem satisfazer o mesmo critério — como Isso e "
                    "Aquilo, Conexão de Clubes, Cadeia de Jogadores, Passaporte FC e Qualquer Um Menos — "
                    "você nunca fica preso a uma lista fixa escondida. Se digitar um jogador sênior que "
                    "acredita cumprir a regra, clique em Consultar VAR: o verificador audita na hora o "
                    "histórico oficial de jogos e transferências desde 1990 contra os snapshots verificados "
                    "do Transfermarkt atualizados até junho de 2026."
                ),
            ),
            (
                "4. Entenda a Pontuação Global, Raridade e Arquivo de 7 Dias",
                (
                    "Cada um dos 12 modos gera até 100 pontos normalizados por dia, somando no máximo "
                    "1.200 pontos diários na Classificação Global e nas Ligas Privadas de amigos. Em modos "
                    "com múltiplas respostas possíveis, o selo de raridade mostra em tempo real qual "
                    "percentual da comunidade escolheu o mesmo jogador que você. Perdeu algum dia da "
                    "semana? Use o seletor de datas no topo de cada modo para jogar os últimos 7 dias do "
                    "arquivo ou consulte o arquivo de respostas dos últimos 90 dias em /pt/respostas/."
                ),
            ),
            (
                "5. Jogue em 2 Jogadores (Passa e Joga), Desafio Online e Pacotes por Liga",
                (
                    "Depois de concluir o circuito diário, clique em Passa e Joga para alternar palpites "
                    "com um amigo no mesmo celular (com escolha de 3, 5 ou 7 vidas e relógio opcional por "
                    "turno) ou gere um link de Desafio Online para disputar a mesma semente pelo WhatsApp. "
                    "Para treinar competições específicas sem limite diário, abra os hubs em português da "
                    "Copa do Mundo, Liga dos Campeões, Premier League, La Liga, Brasileirão Série A e Copa "
                    "Libertadores — tudo gratuito, sem cadastro e com progresso salvo no seu navegador."
                ),
            ),
            (
                "6. Como Usar o Seletor de Idiomas, Cartões PNG e Medalhas de Marco",
                (
                    "No topo de qualquer página do Playmaker, o seletor EN | ES | PT permite alternar "
                    "instantaneamente entre inglês, espanhol e português do Brasil mantendo você na página "
                    "equivalente de cada jogo, liga ou guia. Ao concluir uma partida diária, você pode "
                    "gerar um cartão PNG pronto para Stories ou copiar a grade de emojis sem spoilers "
                    "para o WhatsApp, enquanto desbloqueia as 18 medalhas de marco por sequência, vitórias "
                    "totais, precisão e exploração dos 12 modos. Todo o progresso é salvo localmente no "
                    "seu navegador com privacidade total, sem cadastro, sem anúncios intrusivos e pronto "
                    "para jogar no celular ou no computador a qualquer hora."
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
            (
                "Preciso criar conta para salvar minha sequência e minhas medalhas?",
                "Não. Sua sequência diária, estatísticas e 18 medalhas de marco ficam salvas localmente no navegador sem exigir login ou senha.",
            ),
            (
                "Posso jogar os pacotes de ligas sem afetar minha pontuação diária?",
                "Sim. Os pacotes temáticos em /pt/ligas/ e os quizzes de 15 perguntas funcionam de forma independente dos 12 desafios diários das 00:00 UTC.",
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
                    "Todos os rankings de Top Transferências, Destino da Transferência e Conexão de Clubes "
                    "utilizam valores padronizados em euros (€) conforme registrados no Transfermarkt, garantindo "
                    "comparação justa entre clubes ingleses, espanhóis, italianos, alemães, franceses, portugueses "
                    "e sul-americanos. Para evitar ambiguidades típicas de janelas de transferências, empréstimos "
                    "gratuitos, empréstimos com taxa temporária, compras não exercidas e transferências sem custo "
                    "são excluídos dos rankings de taxas pagas. Quando um clube exerce uma cláusula de compra "
                    "definitiva após empréstimo, apenas a transferência definitiva paga em nível profissional sênior "
                    "é contabilizada no histórico de contratações."
                ),
            ),
            (
                "Cobertura Histórica e Corte Verificado de Junho de 2026",
                (
                    "Nossa base combina snapshots verificados do Transfermarkt com registros oficiais da FIFA, "
                    "da UEFA e da Wikidata CC0, atualizados até o corte de junho de 2026. Essa cobertura abrange "
                    "transferências definitivas sênior, passagens por clubes desde 1990, rankings de artilharia "
                    "das cinco grandes ligas europeias e competições da UEFA entre 2012/13 e 2025/26, além de "
                    "escalações oficiais de finais e clássicos da Champions League, Copa do Mundo, Brasileirão "
                    "Série A e Copa Libertadores. Cada modo diário e cada pacote temático em /pt/ligas/ lê "
                    "exatamente os mesmos arquivos auditados, eliminando divergências entre web e arquivo."
                ),
            ),
            (
                "Padronização de Cláusulas, Variáveis e Mudanças de Moeda",
                (
                    "Uma das maiores fontes de confusão em quizzes de futebol é misturar valores publicados "
                    "em libras esterlinas pela imprensa britânica com valores em euros ou incluir bônus "
                    "variáveis que nunca foram atingidos. No Playmaker, todas as taxas seguem a conversão "
                    "histórica oficial do Transfermarkt em euros (€) na janela da assinatura. Assim, negócios "
                    "históricos como Neymar pelo Paris Saint-Germain (€222,0M), Philippe Coutinho pelo Barcelona "
                    "(€135,0M) ou Enzo Fernández pelo Chelsea (€121,0M) aparecem sob o mesmo critério monetário, "
                    "permitindo que você compare contratações de diferentes países e décadas sem distorções."
                ),
            ),
            (
                "Nacionalidade FIFA, Honrarias e Registro de Títulos",
                (
                    "Nos modos Passaporte FC, Isso e Aquilo e Qualquer Um Menos, cada atleta é associado à sua "
                    "nacionalidade esportiva principal reconhecida pela FIFA, evitando duplicidades indevidas "
                    "em casos de dupla cidadania sem convocação sênior. Da mesma forma, categorias de honrarias "
                    "como Bola de Ouro (1956–2025), campeões da UEFA Champions League e campeões da Copa do "
                    "Mundo FIFA são cruzadas com o registro verificado da Wikidata CC0 e conferidas contra "
                    "súmulas históricas — lembrando, por exemplo, que entre 1956 e 1994 a Bola de Ouro era "
                    "restrita a atletas europeus, motivo pelo qual Pelé e Diego Maradona não figuram naquela "
                    "categoria específica."
                ),
            ),
            (
                "Como Funciona o Motor Automático de Consulta ao VAR",
                (
                    "Sempre que você discordar de um palpite rejeitado nos modos de resposta aberta — como "
                    "Passaporte FC, Isso e Aquilo, Qualquer Um Menos, Cadeia de Jogadores ou Jogou Com —, o "
                    "botão Consultar VAR permite auditar o jogador em tempo real. O verificador checa o ID "
                    "canônico do atleta, seus clubes com jogos oficiais sênior (excluindo categorias de base "
                    "ou amistosos não oficiais), sua nacionalidade FIFA e seus títulos registrados. Se o "
                    "critério for atendido nos dados canônicos, a resposta é explicada na hora com a justificativa "
                    "exata do motivo da aceitação ou recusa."
                ),
            ),
            (
                "Auditoria Contínua, Identificadores Canônicos e Correções da Comunidade",
                (
                    "Antes de qualquer atualização ir ao ar no rollover diário das 00:00 UTC, nossa suíte "
                    "automatizada valida integridade de chaves de jogadores, ausência de duplicatas de nomes "
                    "homônimos, consistência de clubes em ligas nacionais e zero vazamento de respostas do "
                    "desafio ativo no banco de trivia. Além disso, qualquer torcedor pode enviar uma revisão "
                    "pela página de Reportar Erro em /pt/report-bug.html. Cada sugestão recebida pela comunidade "
                    "passa por checagem documental contra Transfermarkt, FIFA e UEFA antes de ser incorporada "
                    "aos snapshots canônicos do Playmaker."
                ),
            ),
        ],
        "faqs": [
            (
                "Por que os valores das transferências estão em euros (€) e não em reais ou libras?",
                "O euro (€) é o padrão internacional de referência do Transfermarkt, evitando distorções cambiais entre janelas de transferências de diferentes países e décadas.",
            ),
            (
                "Empréstimos com opção de compra contam em Top Transferências?",
                "Não. Apenas transferências definitivas pagas em nível profissional sênior entram nos rankings de Top Transferências, Destino da Transferência e Conexão de Clubes.",
            ),
            (
                "Até que data os dados do Playmaker estão atualizados?",
                "O corte atual dos snapshots verificados do Transfermarkt e da Wikidata vai até junho de 2026 em todos os 12 modos diários, pacotes de ligas e hubs de clubes e seleções.",
            ),
            (
                "Jogadores da base que nunca atuaram no profissional contam no Passaporte FC?",
                "Não. O Playmaker considera apenas jogos oficiais pela equipe profissional sênior do clube para garantir consistência com as súmulas oficiais e o motor do VAR.",
            ),
            (
                "Como reportar uma possível divergência de dados ou nome de jogador?",
                "Use o botão Consultar VAR dentro da partida para conferir a justificativa imediata ou envie os detalhes pela página /pt/report-bug.html para revisão editorial.",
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
                    "No modo Passa e Joga, dois amigos alternam palpites no mesmo celular, tablet ou computador "
                    "sobre exatamente o mesmo tabuleiro verificado do Transfermarkt. Antes de iniciar a partida, "
                    "vocês definem os apelidos, escolhem o total de vidas (3, 5 ou 7 vidas por duelo) e podem "
                    "ativar um cronômetro por turno de 15s, 30s ou 45s para manter o ritmo de jogo de bar ou "
                    "resenha pós-rodada. O placar acumulado da série acompanha automaticamente quem vence mais "
                    "rodadas na sessão, sem exigir cadastro nem download de aplicativo."
                ),
            ),
            (
                "Desafio Online Assíncrono pelo WhatsApp",
                (
                    "Prefere disputar 1v1 com amigos à distância? Abra qualquer um dos 12 modos diários no "
                    "formato Desafio Online em /pt/jogar/desafio-online/, conclua seu tabuleiro e copie o link "
                    "codificado diretamente para o WhatsApp, Discord ou Telegram. Seu adversário carrega "
                    "exatamente a mesma semente de desafio, responde no próprio ritmo e visualiza na hora o "
                    "comparativo de pontuação, vidas restantes e uso de dicas para decidir quem levou a melhor."
                ),
            ),
            (
                "Ligas Privadas de Amigos com Código de 6 Caracteres",
                (
                    "Para grupos maiores de futebol, o Playmaker oferece Ligas Privadas gratuitas sem e-mail "
                    "ou senha. Basta criar uma sala e compartilhar o código de 6 caracteres ou o link direto "
                    "?league=CODE com a turma. As classificações diárias e semanais somam automaticamente os "
                    "pontos de cada integrante nos 12 modos diários (até 1.200 pontos por dia), permitindo "
                    "acompanhar quem lidera a resenha da semana no Brasileirão, Champions League e Copa do Mundo."
                ),
            ),
            (
                "Melhores Modos do Playmaker para Disputas 1v1",
                (
                    "Nem todo modo de trivia tem a mesma dinâmica em dupla. Passaporte FC e Isso e Aquilo "
                    "brilham no Passa e Joga porque cada turno exige criatividade e memória de elencos para "
                    "encontrar interseções raras de clube e nacionalidade. Top Transferências, Artilheiros e "
                    "Companheiros funcionam muito bem com cronômetro de 15s ou 30s, premiando quem domina "
                    "números rápidos. Já Escalação e Cadeia de Jogadores rendem duelos estratégicos em melhor "
                    "de três, ideais para decidir desempates acirrados entre torcedores experientes."
                ),
            ),
            (
                "Regras de Desempate, Dicas e Uso do VAR em Dupla",
                (
                    "Para evitar qualquer discussão na hora de declarar o vencedor, o sistema de pontuação de "
                    "2 jogadores segue critérios claros e automáticos. Cada partida vale até 100 pontos "
                    "conforme acertos, vidas preservadas e bônus sem dicas. Se os dois participantes empatarem "
                    "no placar final, o primeiro critério de desempate é quem conservou mais vidas; persistindo "
                    "a igualdade, vence quem recorreu a menos dicas. Em caso de dúvida sobre um jogador "
                    "rejeitado, ambos podem acionar o Consultar VAR para conferir o registro oficial na hora."
                ),
            ),
            (
                "Como Montar Torneios Caseiros com Pacotes de Ligas e Criador de Desafios",
                (
                    "Quando os 12 tabuleiros diários acabarem, a disputa para 2 jogadores não precisa parar. "
                    "Vocês podem alternar para o modo Prática Ilimitada em /pt/jogar/pratica/, escolher "
                    "pacotes temáticos em /pt/ligas/ — incluindo Brasileirão Série A, Copa Libertadores, "
                    "Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Liga dos Campeões e Copa do Mundo — "
                    "ou montar tabuleiros personalizados no Estúdio de Desafios em /pt/jogar/criar/. Um "
                    "formato muito popular entre amigos é disputar uma série melhor de 5 misturando um "
                    "tabuleiro de liga europeia, um sul-americano, uma rodada de seleções em /pt/selecoes/, "
                    "um clube clássico em /pt/clubes/ e perguntas rápidas do banco verificado em /pt/trivia/. "
                    "Tudo roda direto no navegador do celular, sem instalar aplicativos e com checagem "
                    "imediata pelo motor do VAR a cada rodada."
                ),
            ),
        ],
        "faqs": [
            (
                "Quais modos aceitam Passa e Joga para 2 jogadores?",
                "Todos os modos de tabuleiro por turnos do Playmaker aceitam Passa e Joga no mesmo celular ou computador, com acesso direto em /pt/jogar/passa-e-joga/.",
            ),
            (
                "Como funciona o desempate no Passa e Joga?",
                "Se os dois jogadores terminarem empatados em pontos, vence quem conservou mais vidas; persistindo o empate, ganha quem usou menos dicas.",
            ),
            (
                "É preciso pagar ou criar conta para jogar com amigos?",
                "Não. Tanto o Passa e Joga quanto o Desafio Online, as Ligas Privadas e o Criador de Desafios são 100% gratuitos e funcionam direto no navegador sem cadastro.",
            ),
            (
                "Posso ativar limite de tempo por turno para deixar o duelo mais rápido?",
                "Sim. Ao abrir o Passa e Joga você pode configurar o relógio por turno em 15 segundos, 30 segundos ou 45 segundos — ou jogar sem cronômetro.",
            ),
            (
                "O Desafio Online funciona entre celular Android, iPhone e computador?",
                "Sim. O link do Desafio Online é 100% baseado na web e abre a mesma semente de tabuleiro em qualquer navegador moderno, sem instalar aplicativo.",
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
            "Compare alternativas ao Futebol 11 e trivias diárias de futebol em português: "
            "grade 3x3, carreira, escalação e transferências grátis no Playmaker."
        ),
        "h1": 'ALTERNATIVAS DE <span class="text-primary-container neon-text-glow">TRIVIA DIÁRIA DE FUTEBOL</span>',
        "subtitle": (
            "Procurando alternativas ao Futebol 11, Immaculate Footy ou Football Grid em português? "
            "Reúna em um só arcade 12 modos diários grátis, prática ilimitada por liga e hubs do Brasileirão e Libertadores."
        ),
        "sections": [
            (
                "Todos os Formatos Clássicos de Trivia de Futebol em Uma Única Página",
                (
                    "Quem joga diariamente Futebol 11, Football Grid, Immaculate Footy, Career Path ou "
                    "quizzes estilo Wordle de futebol costuma abrir cinco ou seis sites diferentes todos "
                    "os dias para completar sua rotina. O Playmaker unifica 12 formatos complementares "
                    "100% em português do Brasil na mesma interface rápida, leve e sem anúncios intrusivos: "
                    "você joga grade de cruzamentos (Isso e Aquilo), trajetória de carreira reversa "
                    "(Destino da Transferência), times titulares clássicos (Escalação), maiores "
                    "contratações em euros (Top Transferências), artilharias (Artilheiros), conexões de "
                    "vestiário (Conexão de Clubes, Cadeia de Jogadores, Jogou Com e Companheiros), "
                    "nacionalidades (Passaporte FC), exclusão estratégica (Qualquer Um Menos) e duelos "
                    "de estatísticas (Mais ou Menos)."
                ),
            ),
            (
                "O Que Diferencia o Playmaker de Outras Alternativas ao Futebol 11",
                (
                    "Enquanto a maioria das alternativas entrega apenas uma grade ou um enigma diário e "
                    "encerra a sessão em dois minutos, o Playmaker combina três diferenciais raros: "
                    "(1) todos os valores de transferência em euros (€), exclusões de empréstimos, gols "
                    "e partidas sênior desde 1990 são verificados em snapshots do Transfermarkt até junho "
                    "de 2026; (2) nos modos abertos, o botão Consultar VAR valida na hora respostas "
                    "disputadas sem depender de gabarito rígido; e (3) você pode jogar sozinho ou chamar "
                    "um amigo no modo 2P Passar e Jogar no mesmo celular, além de criar Ligas Privadas "
                    "com código de 6 caracteres sem cadastro."
                ),
            ),
            (
                "Cobertura Brasileira, Sul-Americana e Lusófona Dedicada",
                (
                    "Muitos jogos internacionais de trivia de futebol ignoram clubes brasileiros e "
                    "sul-americanos. No Playmaker, além dos grandes torneios da FIFA e UEFA (Copa do "
                    "Mundo, Liga dos Campeões, Premier League, La Liga, Serie A, Bundesliga, Ligue 1 e "
                    "Liga Europa), você encontra hubs verificados em português para o Brasileirão Série A "
                    "(17 clubes e 252 jogadores na base BRA1), Copa Libertadores (32 clubes e 405 jogadores "
                    "na base CLI), Seleção Brasileira, Seleção de Portugal, Flamengo, Palmeiras, Benfica, "
                    "FC Porto e Sporting CP — cada um com dados oficiais e links diretos para jogar."
                ),
            ),
            (
                "Sem Limite de Uma Partida por Dia: 95 Pacotes e Quizzes de 15 Perguntas",
                (
                    "Bateu vontade de continuar jogando depois de zerar os 12 tabuleiros diários das "
                    "00:00 UTC? Os pacotes temáticos em /pt/ligas/ e /pt/jogar/pratica/ liberam 95 "
                    "pacotes jogáveis por competição sem afetar sua sequência diária, acompanhados de "
                    "quizzes interativos de 15 perguntas verificadas nos hubs de cada liga. Você também "
                    "pode revisitar os últimos 7 dias de tabuleiros diários ou consultar as respostas "
                    "comentadas dos últimos 90 dias no arquivo em /pt/respostas/."
                ),
            ),
            (
                "Como Migrar Sua Rotina Diária de Futebol em Menos de Um Minuto",
                (
                    "Para começar agora, escolha qualquer um dos 12 modos listados acima — todos abrem "
                    "instantaneamente no navegador sem login e sem pagar nada. Uma boa sequência para quem "
                    "vem do Futebol 11 é iniciar por Isso e Aquilo (grade de critérios), seguir para "
                    "Destino da Transferência (carreira clube a clube) e Escalação (onze titular clássico) "
                    "e fechar com Top Transferências ou Mais ou Menos. Ao final, copie sua grade sem "
                    "spoilers para o grupo do WhatsApp e convide a turma para uma Liga Privada."
                ),
            ),
            (
                "Resumo Comparativo: Por Que Jogadores Brasileiros Ficam no Playmaker",
                (
                    "Reunindo 12 jogos diários estilo Wordle de futebol em português, 95 pacotes por "
                    "competição em Prática Ilimitada, quizzes interativos de 15 perguntas nos hubs de "
                    "Copa do Mundo, Liga dos Campeões, Premier League, La Liga, Brasileirão Série A e "
                    "Copa Libertadores, além de revisão automática do VAR e modo 2 jogadores local, o "
                    "Playmaker entrega em uma única aba tudo o que um fã de futebol busca todos os dias "
                    "às 21h (00:00 UTC) sem cadastro, sem paywall e sem precisar trocar de site."
                ),
            ),
        ],
        "faqs": [
            (
                "O Playmaker tem jogos parecidos com Futebol 11, grade de futebol e carreira de jogador?",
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
            (
                "Como o Playmaker evita erros ou respostas faltando nas grades?",
                "Todos os dados são verificados no Transfermarkt até junho de 2026 e os modos de resposta aberta incluem o botão Consultar VAR para auditar jogadores válidos em tempo real.",
            ),
            (
                "Posso jogar com amigos no WhatsApp ou no mesmo celular?",
                "Sim. Use o modo Passa e Joga para duelar em 2 jogadores no mesmo aparelho, envie um link de Desafio Online pelo WhatsApp ou crie uma Liga Privada sem cadastro.",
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

    # Group all PT-BR flagship league-mode pages by competition
    league_sections = []
    itemlist_items = [(n, f"{SITE_URL}{h}") for n, _, h, _, _ in latam_cards]
    seen_itemlist_urls = {url for _, url in itemlist_items}
    for league_slug in build_league_mode_pages.FLAGSHIP_LEAGUES:
        lmeta = build_league_mode_pages.LEAGUE_META[league_slug]
        lname = lmeta["name_pt"]
        hub_href = lmeta["hub_pt"]
        hub_url = f"{SITE_URL}{hub_href}"
        if hub_url not in seen_itemlist_urls:
            itemlist_items.append((lname, hub_url))
            seen_itemlist_urls.add(hub_url)
        entries = [
            e
            for e in build_league_mode_pages.PROMOTED_LEAGUE_MODE_PAIRS
            if e["league_slug"] == league_slug
        ]
        pills = "\n".join(
            f'                        <a href="{e["pt_path"]}" class="inline-flex items-center min-h-[40px] px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 hover:border-accent/50 hover:text-accent text-xs font-mono transition-colors">{_esc(build_league_mode_pages.PROMOTED_MODES_BY_ID[e["game_id"]]["name_pt"])}</a>'
            for e in entries
        )
        pack_cnt = packs_by_slug.get(league_slug, len(entries))
        league_sections.append(
            f"""                <div class="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
                    <div class="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                        <h3 class="font-headline text-2xl italic uppercase"><a href="{hub_href}" class="inline-flex items-center min-h-[44px] text-accent hover:underline transition-colors">{_esc(lname)}</a></h3>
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
            <nav aria-label="Navegação" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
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
                <a href="/pt/jogar/passa-e-joga/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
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
            <nav aria-label="Navegação" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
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
                <a href="/pt/trivia/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-emerald">Banco de Trivia</span>
                    <span class="material-symbols-outlined fa-accent-emerald text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/premios/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-amber">Prêmios e Honrarias</span>
                    <span class="material-symbols-outlined fa-accent-amber text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/clubes/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-cyan">Hubs de Clubes</span>
                    <span class="material-symbols-outlined fa-accent-cyan text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/selecoes/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-purple">Hubs de Seleções</span>
                    <span class="material-symbols-outlined fa-accent-purple text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/ligas/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-lg italic uppercase fa-accent-emerald">Todas as Ligas</span>
                    <span class="material-symbols-outlined fa-accent-emerald text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/jogar/passa-e-joga/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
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

    live_games = get_live_games(games)
    play_cards_html = "\n".join(
        f"""                <a href="/pt/games/{g["id"]}.html" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between gap-2 border border-white/10 hover:border-accent/40 transition-colors group">
                    <div class="min-w-0">
                        <div class="font-headline text-lg italic uppercase text-on-background group-hover:text-accent transition-colors truncate">{_esc(get_game_locale_field(g, "name", "pt"))}</div>
                        <div class="font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">{_esc(format_lives_label(g, lang="pt"))}</div>
                    </div>
                    <span class="material-symbols-outlined text-accent text-[18px] shrink-0" aria-hidden="true">arrow_forward</span>
                </a>"""
        for g in live_games
    )

    sections_html = "\n".join(
        f"""            <section class="glass-card rounded-2xl p-6 border border-white/10 space-y-3">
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
            "image": f"{SITE_URL}/assets/og/default-pt.png",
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
            <nav aria-label="Navegação" data-breadcrumb="true" class="flex flex-wrap items-center justify-center gap-2 font-mono text-xs text-on-surface-variant/80">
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

        <section class="space-y-4">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
                <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant">JOGUE OS 12 MODOS DIÁRIOS EM PORTUGUÊS</h2>
                <a href="/pt/" class="inline-flex items-center min-h-[44px] font-mono text-xs text-accent hover:underline">Abrir Arcade PT-BR →</a>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{play_cards_html}
            </div>
        </section>

        <article class="space-y-5">
{sections_html}
        </article>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">PERGUNTAS FREQUENTES</h2>
            <div class="space-y-3">
{faq_html}
            </div>
        </section>

        <section class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">OUTROS GUIAS E HUBS PT-BR</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
{sibling_cards}
                <a href="/pt/trivia/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-base italic uppercase text-on-background">Banco de Trivia de Futebol</span>
                    <span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/premios/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-base italic uppercase text-on-background">Prêmios e Honrarias (Bola de Ouro, Champions e Copa)</span>
                    <span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/clubes/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-base italic uppercase text-on-background">Diretório de Clubes PT-BR</span>
                    <span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
                <a href="/pt/selecoes/" class="glass-card rounded-xl px-4 py-3 flex items-center justify-between border border-white/10 hover:border-white/25 transition-colors">
                    <span class="font-headline text-base italic uppercase text-on-background">Diretório de Seleções PT-BR</span>
                    <span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span>
                </a>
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

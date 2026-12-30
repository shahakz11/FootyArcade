#!/usr/bin/env python3
"""
scripts/league_mode_pt_content.py — PT-BR Content Helpers for Flagship League x Mode Pages
===========================================================================================
Provides natural Brazilian Portuguese titles, descriptions, tactics, FAQs, HowTo steps,
factoids, and table header localization for promoted League x Mode static pages.
"""

from __future__ import annotations

import html as html_lib

PT_LEAGUE_META: dict[str, dict[str, str]] = {
    "premier-league": {
        "name_pt": "Premier League",
        "short_pt": "Premier League",
        "prep_pt": "da",
        "hub_pt": "/pt/ligas/premier-league/",
        "award_pt": "Chuteira de Ouro",
        "era_pt": "2012/13–2025/26",
    },
    "la-liga": {
        "name_pt": "LaLiga",
        "short_pt": "LaLiga",
        "prep_pt": "da",
        "hub_pt": "/pt/ligas/la-liga/",
        "award_pt": "Pichichi",
        "era_pt": "2012/13–2025/26",
    },
    "champions-league": {
        "name_pt": "Champions League",
        "short_pt": "Champions League",
        "prep_pt": "da",
        "hub_pt": "/pt/ligas/champions-league/",
        "award_pt": "Artilharia da Champions",
        "era_pt": "2012/13–2025/26",
    },
    "europa-league": {
        "name_pt": "UEFA Europa League",
        "short_pt": "Europa League",
        "prep_pt": "da",
        "hub_pt": "/pt/ligas/europa-league/",
        "award_pt": "Artilharia da Europa League",
        "era_pt": "2012/13–2025/26",
    },
    "world-cup": {
        "name_pt": "Copa do Mundo",
        "short_pt": "Copa do Mundo",
        "prep_pt": "da",
        "hub_pt": "/pt/ligas/copa-do-mundo/",
        "award_pt": "Chuteira de Ouro",
        "era_pt": "1998–2022",
    },
    "serie-a": {
        "name_pt": "Serie A",
        "short_pt": "Serie A",
        "prep_pt": "da",
        "hub_pt": "/pt/ligas/serie-a/",
        "award_pt": "Capocannoniere",
        "era_pt": "2012/13–2025/26",
    },
    "bundesliga": {
        "name_pt": "Bundesliga",
        "short_pt": "Bundesliga",
        "prep_pt": "da",
        "hub_pt": "/pt/ligas/bundesliga/",
        "award_pt": "Artilharia da Bundesliga",
        "era_pt": "2012/13–2025/26",
    },
    "ligue-1": {
        "name_pt": "Ligue 1",
        "short_pt": "Ligue 1",
        "prep_pt": "da",
        "hub_pt": "/pt/ligas/ligue-1/",
        "award_pt": "Artilharia da Ligue 1",
        "era_pt": "2012/13–2025/26",
    },
}

_HEADER_EN_TO_PT = {
    "Club": "Clube",
    "Player": "Jogador",
    "Fee": "Valor",
    "Fee (€)": "Valor (€)",
    "Year": "Ano",
    "Season": "Temporada",
    "Goals": "Gols",
    "Goals (Apps)": "Gols (Jogos)",
    "Tournament": "Torneio",
    "Golden Boot Leader": "Artilheiro da Copa",
    "Top Scorer": "Artilheiro",
    "Match": "Partida",
    "Fixture": "Partida",
    "Date": "Data",
    "Venue": "Estádio",
    "Round": "Fase",
    "Formation": "Formação",
    "Formations": "Formações",
    "Score": "Placar",
    "Nationality": "Nacionalidade",
    "Nation": "Seleção",
    "Nation · Pos.": "País · Pos.",
    "Nation · Position": "País · Posição",
    "Position": "Posição",
    "Appearances": "Jogos",
    "Transfers": "Transferências",
    "Moves": "Transferências",
    "Headline Paid Transfer (€)": "Transferência Destaque (€)",
    "Record Signing": "Contratação Recorde",
    "Record Player": "Jogador Recorde",
    "Transfer Path": "Transferência",
    "From": "Origem",
    "From Club": "Clube de Origem",
    "To": "Destino",
    "Stat": "Estatística",
    "Metric": "Métrica",
    "Metric · Value": "Métrica · Valor",
    "Value": "Valor",
    "Teammates": "Companheiros",
    "Frequent Teammates": "Companheiros Frequentes",
    "Top Shared Teammates": "Principais Companheiros",
    "Featured Star": "Destaque Principal",
    "Mystery Player": "Jogador Misterioso",
    "Steps": "Passos",
    "Verified Club Chain": "Cadeia de Clubes Verificada",
    "Clue #1 (Lowest)": "Pista #1 (Menor)",
    "Clue #5 (Highest)": "Pista #5 (Maior)",
    "Year Span": "Período",
    "Criterion A": "Critério A",
    "Criterion B": "Critério B",
    "Valid Players": "Jogadores Válidos",
    "Verified Examples": "Exemplos Verificados",
    "Easy Stamp": "Carimbo Fácil",
    "Medium · Hard": "Médio · Difícil",
    "The Unicorn (1 Player)": "O Unicórnio (1 Jogador)",
    "Excluded Star": "Jogador Excluído",
    "Tables": "Tabuleiros",
    "Featured Prompt": "Critério Destaque",
    "Valid Answers": "Respostas Válidas",
    "Chain Anchor": "Âncora Inicial",
    "Next Chain Matchup": "Próximo Duelo",
    "Rule": "Regra",
    "Category": "Categoria",
    "Sample": "Exemplo",
    "Count": "Total",
    "Peak Value": "Valor Máximo",
    "Clubs": "Clubes",
}


def localize_table_headers_pt(headers: list[str]) -> list[str]:
    return [_HEADER_EN_TO_PT.get(h, h) for h in headers]


def build_title_and_desc_pt(
    league_slug: str, lmeta: dict, mode: dict, pack_total: int
) -> tuple[str, str]:
    lname = lmeta["name_pt"]
    short_lname = lname.replace("UEFA ", "")
    mname = mode["name_pt"]
    prep = lmeta["prep_pt"]
    unit = mode["unit_pt"]
    title = f"{mname} {prep} {short_lname} ({pack_total} Desafios) | Playmaker"
    if len(title) > 60:
        title = f"{mname} {prep} {short_lname} | Playmaker"
    if len(title) > 60:
        title = f"{mname}: {short_lname} | Playmaker"
    desc = (
        f"Jogue {mname} {prep} {short_lname} grátis no navegador: {pack_total} {unit} "
        f"verificados no Transfermarkt, prática ilimitada e sem cadastro."
    )
    if len(desc) > 158:
        desc = (
            f"Jogue {mname} {prep} {short_lname} grátis: {pack_total} {unit} "
            f"verificados no Transfermarkt, prática ilimitada no navegador."
        )
    return title, desc


def build_tactics_pt(league_slug: str, lmeta: dict, mode: dict, pack_total: int) -> str:
    lname = lmeta["name_pt"]
    mname = mode["name_pt"]
    prep = lmeta["prep_pt"]
    unit = mode["unit_pt"]
    gid = mode["game_id"]
    if gid == "top_transfers":
        return (
            f"Em {mname} {prep} {lname}, cada tabuleiro converte valores oficiais para euros (€) "
            f"e exclui empréstimos. Comece pelas contratações recordes mais marcantes dos gigantes "
            f"{prep} {lname} e use as dicas de ano ou valor para fechar o top 10 sem perder vidas."
        )
    if gid == "top_scorers":
        return (
            f"Os {pack_total} {unit} de {mname} {prep} {lname} testam memória de artilheiros e "
            f"pontas decisivos. Garanta primeiro os centroavantes de 15+ gols na temporada e use "
            f"dicas de nacionalidade ou clube para completar as últimas posições do ranking."
        )
    if gid == "linem_up":
        return (
            f"No modo {mname} {prep} {lname}, comece pelo goleiro titular, laterais fixos e "
            f"camisas 9 ou 10 clássicos do confronto. Cruzar o número da camisa com a nacionalidade "
            f"e a formação tática economiza vidas nos jogos históricos."
        )
    if gid == "club_connect":
        return (
            f"Em {mname} {prep} {lname}, use a carta nº 1 (a contratação mais barata em euros) "
            f"como âncora de época para filtrar quais clubes {prep} {lname} contrataram os cinco "
            f"jogadores antes de arriscar suas 3 vidas."
        )
    return (
        f"Este pacote reúne {pack_total} {unit} de {mname} {prep} {lname} com dados verificados "
        f"do Transfermarkt (corte de junho de 2026). Comece por craques de maior destaque na "
        f"competição, utilize as dicas estratégicas apenas nos espaços mais fechados e repita "
        f"quantas vezes quiser sem afetar sua sequência diária."
    )


def build_faqs_pt(
    league_slug: str,
    lmeta: dict,
    mode: dict,
    records: dict,
    pack_total: int,
    lives_label: str,
) -> list[tuple[str, str]]:
    lname = lmeta["name_pt"]
    mname = mode["name_pt"]
    prep = lmeta["prep_pt"]
    unit = mode["unit_pt"]
    top_tr = records["top_transfer"]
    peak = records["peak"]
    return [
        (
            f"Quantos desafios existem no pacote {mname} {prep} {lname}?",
            (
                f"O pacote dedicado de {mname} {prep} {lname} inclui {pack_total} {unit} "
                f"verificados no Transfermarkt, jogáveis sem limite diário e sem cadastro."
            ),
        ),
        (
            f"Quantas vidas tenho em {mname} {prep} {lname}?",
            (
                f"Cada tabuleiro segue as regras oficiais do modo ({lives_label}). "
                f"Acertos travam na grade sem penalidade e o pacote de liga não afeta sua sequência diária."
            ),
        ),
        (
            f"Quais dados reais alimentam os desafios {prep} {lname}?",
            (
                f"Todos os registros vêm de snapshots verificados do Transfermarkt até junho de 2026, "
                f"incluindo marcas como {top_tr['player_name']} ({top_tr['fee_str']}, {top_tr['to_club']}) "
                f"e {peak['scorers']} ({peak['goals']} gols em {peak['season']})."
            ),
        ),
        (
            f"Posso jogar {mname} {prep} {lname} no celular sem criar conta?",
            (
                f"Sim. O modo {mname} {prep} {lname} é 100% gratuito no navegador de celular ou "
                f"computador, sem login e com troca rápida entre pacotes de competição."
            ),
        ),
    ]


def build_howto_pt(lmeta: dict, mode: dict, pack_total: int, lives_label: str) -> dict:
    lname = lmeta["name_pt"]
    mname = mode["name_pt"]
    prep = lmeta["prep_pt"]
    unit = mode["unit_pt"]
    return {
        "name": f"Como Jogar {mname} {prep} {lname}",
        "description": (
            f"Resolva {pack_total} {unit} de {mname} {prep} {lname} no navegador com "
            f"{lives_label} e registros verificados do Transfermarkt."
        ),
        "steps": [
            {
                "name": f"Analise o Tabuleiro {prep} {lname}",
                "text": (
                    f"Confira o tema sorteado entre os {pack_total} {unit} do pacote {prep} {lname} "
                    f"e identifique a época ou clube em destaque."
                ),
            },
            {
                "name": "Envie seus Palpites com Autocompletar",
                "text": (
                    f"Digite nomes de jogadores ou clubes no buscador e selecione a opção correta "
                    f"respeitando o limite do modo ({lives_label})."
                ),
            },
            {
                "name": "Use Dicas e Avance para o Próximo Desafio",
                "text": (
                    "Desbloqueie dicas quando necessário e clique em Próximo Desafio para praticar "
                    "sem esperar o reinício diário às 00:00 UTC."
                ),
            },
        ],
    }


def build_factoids_pt(
    lmeta: dict, mode: dict, records: dict, pack_total: int
) -> tuple[str, list[str]]:
    lname = lmeta["name_pt"]
    mname = mode["name_pt"]
    prep = lmeta["prep_pt"]
    unit = mode["unit_pt"]
    top_tr = records["top_transfer"]
    peak = records["peak"]
    linem_count = records["linem_count"]
    heading = f"Destaques Verificados · {lname} {mname}"
    factoids = [
        f"Pacote completo com {pack_total} {unit} exclusivos {prep} {lname}.",
        f"Contratação destaque no arquivo: {top_tr['player_name']} ({top_tr['fee_str']}, {top_tr['to_club']}, {top_tr['year']}).",
        f"Marca histórica de artilharia: {peak['scorers']} com {peak['goals']} gols ({peak['clubs']}, {peak['season']}).",
        f"Acervo da competição com {linem_count} partidas históricas verificadas no Transfermarkt até junho de 2026.",
    ]
    return heading, factoids


def build_editorial_intro_pt(lmeta: dict, mode: dict, records: dict, pack_total: int) -> str:
    lname = lmeta["name_pt"]
    mname = mode["name_pt"]
    prep = lmeta["prep_pt"]
    unit = mode["unit_pt"]
    peak = records["peak"]
    top_tr = records["top_transfer"]
    linem_count = records["linem_count"]
    return (
        f"O pacote de <strong>{html_lib.escape(mname)} {html_lib.escape(prep)} "
        f"{html_lib.escape(lname)}</strong> reúne <strong>{pack_total} {html_lib.escape(unit)}</strong> "
        f"verificados no Transfermarkt (junho de 2026). Entre os marcos da competição estão "
        f"<strong>{html_lib.escape(peak['scorers'])}</strong> com <strong>{peak['goals']} gols</strong> "
        f"({html_lib.escape(peak['clubs'])}, {html_lib.escape(peak['season'])}), a transferência de "
        f"<strong>{html_lib.escape(top_tr['player_name'])}</strong> ({html_lib.escape(top_tr['fee_str'])}, "
        f"{html_lib.escape(top_tr['to_club'])}, {top_tr['year']}) e <strong>{linem_count} jogos "
        f"históricos</strong> no acervo do Playmaker."
    )

#!/usr/bin/env python3
"""
scripts/build_league_quizzes.py — 15-Question Transfermarkt-Verified Competition Quiz Block
===========================================================================================
Deterministically generates 15 verified multiple-choice questions per competition hub
(World Cup, Premier League, Champions League, La Liga, Serie A, Bundesliga, Ligue 1)
from Playmaker's Transfermarkt & Wikidata records, along with:
  - Interactive 15-question HTML widget (powered by games/league-quiz.js)
  - Static crawlable <details> question & answer summaries for search/AI indexing
  - Valid Schema.org `Quiz` JSON-LD node (`@type: Quiz`, `hasPart: Question[]`)
"""

from __future__ import annotations

import hashlib
import html as html_lib
import json
import os

from scripts.i18n_es import translate_nationality_es
from scripts.i18n_pt import translate_nationality_pt
from scripts.jsonld_graph import SITE_URL


def _esc(val):
    return html_lib.escape(str(val), quote=True)


def _deterministic_options(
    correct: str, distractors: list[str], seed_key: str
) -> tuple[list[str], int]:
    """Builds 4 unique options and deterministically shuffles them based on seed_key."""
    seen = {correct.strip().lower()}
    picked = []
    for d in distractors:
        ds = str(d).strip()
        if not ds or ds.lower() in seen:
            continue
        seen.add(ds.lower())
        picked.append(ds)
        if len(picked) == 3:
            break
    opts = [correct] + picked
    # Deterministic permutation via sha256
    ranked = sorted(
        opts,
        key=lambda o: hashlib.sha256(f"{seed_key}::{o}".encode()).hexdigest(),
    )
    return ranked, ranked.index(correct)


def _load_world_cup_linem_matches(root_dir: str) -> list[dict]:
    path = os.path.join(root_dir, "data", "world_cup_linem_up.json")
    if not os.path.exists(path):
        return []
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def build_competition_quiz_questions(
    cfg: dict,
    records: dict,
    lang: str,
    root_dir: str | None = None,
) -> list[dict]:
    """Deterministically builds exactly 15 Transfermarkt-verified MCQs for a competition hub."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    slug = cfg["slug"]
    league_name = (
        cfg.get("name_pt", cfg["name_en"])
        if is_pt
        else (cfg["name_es"] if is_es else cfg["name_en"])
    )
    award_name = (
        cfg.get("award_pt", cfg["award_en"])
        if is_pt
        else (cfg["award_es"] if is_es else cfg["award_en"])
    )
    questions: list[dict] = []

    if records.get("is_international"):
        # World Cup: build 15 verified questions from champion_transfer_rows, passport_nation_rows, and world_cup_linem_up.json
        champ_rows = records.get("champion_transfer_rows", [])
        passport_rows = records.get("passport_nation_rows", [])
        all_players = [r["player_name"] for r in champ_rows] + [
            "Kylian Mbappé",
            "Neymar",
            "Enzo Fernández",
            "Jude Bellingham",
            "Florian Wirtz",
            "Darwin Núñez",
            "Kepa Arrizabalaga",
            "Sandro Tonali",
        ]
        all_clubs = [r["to_club"] for r in champ_rows] + [
            "Paris Saint-Germain",
            "Real Madrid",
            "Chelsea",
            "Liverpool",
            "Barcelona",
            "Manchester City",
            "Juventus",
            "Newcastle United",
        ]

        # Q1-Q8: Record transfer player for each of the 8 World Cup champion nations
        for i, row in enumerate(champ_rows[:8]):
            nat_lbl = (
                translate_nationality_pt(row["nation"])
                if is_pt
                else (translate_nationality_es(row["nation"]) if is_es else row["nation"])
            )
            correct = row["player_name"]
            opts, cidx = _deterministic_options(
                correct, [p for p in all_players if p != correct], f"wc-nat-player-{i}-{slug}"
            )
            if is_pt:
                prompt = f"Qual jogador de {nat_lbl} detém a transferência mais cara ({row['fee_str']}) no Transfermarkt?"
                expl = f"{correct} lidera as transferências de {nat_lbl} com {row['fee_str']} para o {row['to_club']} ({row['year']})."
            elif is_es:
                prompt = f"¿Qué futbolista de {nat_lbl} ostenta el traspaso más caro ({row['fee_str']}) en Transfermarkt?"
                expl = f"{correct} lidera los fichajes de {nat_lbl} con {row['fee_str']} rumbo a {row['to_club']} ({row['year']})."
            else:
                prompt = f"Which {nat_lbl} international holds their nation's record Transfermarkt fee ({row['fee_str']})?"
                expl = f"{correct} leads {nat_lbl}'s Transfermarkt ledger at {row['fee_str']} to {row['to_club']} ({row['year']})."
            questions.append(
                {
                    "id": f"{slug}-q{len(questions) + 1}",
                    "prompt": prompt,
                    "options": opts,
                    "correctIndex": cidx,
                    "answer": correct,
                    "explanation": expl,
                }
            )

        # Q9-Q12: Destination club for top 4 champion record transfers
        for i, row in enumerate(champ_rows[:4]):
            correct = row["to_club"]
            opts, cidx = _deterministic_options(
                correct, [c for c in all_clubs if c != correct], f"wc-nat-club-{i}-{slug}"
            )
            if is_pt:
                prompt = f"Qual clube contratou {row['player_name']} por {row['fee_str']} em {row['year']}?"
                expl = f"{row['player_name']} assinou com {correct} vindo do {row['from_club']} por {row['fee_str']} ({row['year']})."
            elif is_es:
                prompt = (
                    f"¿A qué club fichó {row['player_name']} por {row['fee_str']} en {row['year']}?"
                )
                expl = f"{row['player_name']} fichó por {correct} procedente de {row['from_club']} por {row['fee_str']} ({row['year']})."
            else:
                prompt = (
                    f"Which club signed {row['player_name']} for {row['fee_str']} in {row['year']}?"
                )
                expl = f"{row['player_name']} joined {correct} from {row['from_club']} for {row['fee_str']} in {row['year']}."
            questions.append(
                {
                    "id": f"{slug}-q{len(questions) + 1}",
                    "prompt": prompt,
                    "options": opts,
                    "correctIndex": cidx,
                    "answer": correct,
                    "explanation": expl,
                }
            )

        # Q13-Q15: World Cup classic matches or Passport FC stamps
        wc_matches = _load_world_cup_linem_matches(root_dir) if root_dir else []
        scores_pool = ["3-3", "4-2", "1-0", "2-1", "2-0", "3-1", "1-1", "3-0"]
        for i, m in enumerate(wc_matches[:3]):
            home_n = m.get("home_club_name", "")
            away_n = m.get("away_club_name", "")
            if is_pt and home_n and away_n:
                clash = f"{translate_nationality_pt(home_n)} x {translate_nationality_pt(away_n)}"
            elif is_es and home_n and away_n:
                clash = f"{translate_nationality_es(home_n)} vs {translate_nationality_es(away_n)}"
            else:
                clash = m.get("clash_name") or f"{home_n} vs {away_n}"
            score_str = f"{m.get('home_club_score', 0)}-{m.get('away_club_score', 0)}"
            opts, cidx = _deterministic_options(
                score_str, [s for s in scores_pool if s != score_str], f"wc-match-{i}-{slug}"
            )
            if is_pt:
                prompt = f"Qual foi o placar oficial no clássico da Copa do Mundo {clash} ({m.get('season', '')})?"
                expl = f"{clash} terminou {score_str} em {m.get('stadium', 'Copa do Mundo')} ({m.get('date', '')})."
            elif is_es:
                prompt = f"¿Cuál fue el marcador oficial en el clásico del Mundial {clash} ({m.get('season', '')})?"
                expl = f"{clash} terminó {score_str} en {m.get('stadium', 'la Copa del Mundo')} ({m.get('date', '')})."
            else:
                prompt = f"What was the official scoreline in the World Cup classic {clash} ({m.get('season', '')})?"
                expl = f"{clash} finished {score_str} at {m.get('stadium', 'the World Cup')} ({m.get('date', '')})."
            questions.append(
                {
                    "id": f"{slug}-q{len(questions) + 1}",
                    "prompt": prompt,
                    "options": opts,
                    "correctIndex": cidx,
                    "answer": score_str,
                    "explanation": expl,
                }
            )

        # Fallback fill from passport_rows if fewer than 15
        for i, pr in enumerate(passport_rows):
            if len(questions) >= 15:
                break
            nat_lbl = (
                translate_nationality_pt(pr["nation"])
                if is_pt
                else (translate_nationality_es(pr["nation"]) if is_es else pr["nation"])
            )
            correct = str(pr["stamps"])
            distractors = [str(pr["stamps"] + d) for d in (4, -3, 9, 12) if pr["stamps"] + d > 0]
            opts, cidx = _deterministic_options(correct, distractors, f"wc-pass-{i}-{slug}")
            if is_pt:
                prompt = f"Quantos selos verificados {nat_lbl} possui na base do Passaporte FC?"
                expl = f"{nat_lbl} soma {correct} selos verificados distribuídos em {pr['club_count']} clubes."
            elif is_es:
                prompt = f"¿Cuántos sellos verificados tiene {nat_lbl} en la base de Pasaporte FC?"
                expl = f"{nat_lbl} cuenta con {correct} sellos verificados repartidos en {pr['club_count']} clubes."
            else:
                prompt = f"How many verified Passport FC stamps does {nat_lbl} have in Playmaker?"
                expl = f"{nat_lbl} has {correct} verified Passport FC stamps across {pr['club_count']} clubs."
            questions.append(
                {
                    "id": f"{slug}-q{len(questions) + 1}",
                    "prompt": prompt,
                    "options": opts,
                    "correctIndex": cidx,
                    "answer": correct,
                    "explanation": expl,
                }
            )
        return questions[:15]

    # Club competitions (Premier League, Champions League, La Liga, Serie A, Bundesliga, Ligue 1)
    season_rows = records.get("season_rows", [])
    transfer_rows = records.get("transfer_rows", [])
    linem_matches = records.get("linem_matches", [])

    scorer_pool = [r["scorers"] for r in season_rows] + [
        "Erling Haaland",
        "Kylian Mbappé",
        "Harry Kane",
        "Robert Lewandowski",
        "Mohamed Salah",
        "Lionel Messi",
        "Cristiano Ronaldo",
        "Karim Benzema",
    ]
    transfer_player_pool = [r["player_name"] for r in transfer_rows] + [
        "Neymar",
        "Jude Bellingham",
        "Declan Rice",
        "Enzo Fernández",
        "Harry Kane",
        "Cristiano Ronaldo",
    ]
    from_club_pool = [r["from_club"] for r in transfer_rows] + [
        "Borussia Dortmund",
        "Benfica",
        "Ajax",
        "Monaco",
        "Napoli",
        "Tottenham",
    ]

    # Q1-Q6: Golden Boot / Top Scorer winners across seasons
    for i, row in enumerate(season_rows[:6]):
        correct = row["scorers"]
        opts, cidx = _deterministic_options(
            correct, [s for s in scorer_pool if s != correct], f"scorer-{slug}-{i}"
        )
        if is_pt:
            prompt = f"Quem venceu o prêmio {award_name} ({league_name}) na temporada {row['season']} com {row['goals']} gols?"
            expl = f"{correct} ({row['clubs']}) liderou a {league_name} {row['season']} com {row['goals']} gols."
        elif is_es:
            prompt = f"¿Quién ganó el {award_name} de {league_name} en la temporada {row['season']} con {row['goals']} goles?"
            expl = f"{correct} ({row['clubs']}) lideró {league_name} {row['season']} con {row['goals']} goles."
        else:
            prompt = (
                f"Who won the {row['season']} {league_name} {award_name} with {row['goals']} goals?"
            )
            expl = f"{correct} ({row['clubs']}) topped the {row['season']} {league_name} charts with {row['goals']} goals."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": correct,
                "explanation": expl,
            }
        )

    # Q7-Q11: Club record signings (player for a given club & fee)
    for i, tr in enumerate(transfer_rows[:5]):
        correct = tr["player_name"]
        opts, cidx = _deterministic_options(
            correct, [p for p in transfer_player_pool if p != correct], f"tr-player-{slug}-{i}"
        )
        if is_pt:
            prompt = f"Qual jogador detém a contratação recorde do {tr['to_club']} ({tr['fee_str']}) no Transfermarkt?"
            expl = f"{correct} chegou ao {tr['to_club']} vindo do {tr['from_club']} por {tr['fee_str']} ({tr['year']})."
        elif is_es:
            prompt = f"¿Qué futbolista ostenta el fichaje récord del {tr['to_club']} ({tr['fee_str']}) en Transfermarkt?"
            expl = f"{correct} llegó al {tr['to_club']} desde {tr['from_club']} por {tr['fee_str']} ({tr['year']})."
        else:
            prompt = f"Which player holds {tr['to_club']}'s verified Transfermarkt record fee ({tr['fee_str']})?"
            expl = f"{correct} joined {tr['to_club']} from {tr['from_club']} for {tr['fee_str']} in {tr['year']}."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": correct,
                "explanation": expl,
            }
        )

    # Q12-Q14: Selling club for top transfers
    for i, tr in enumerate(transfer_rows[:3]):
        correct = tr["from_club"]
        opts, cidx = _deterministic_options(
            correct, [c for c in from_club_pool if c != correct], f"tr-from-{slug}-{i}"
        )
        if is_pt:
            prompt = f"De qual clube o {tr['to_club']} contratou {tr['player_name']} por {tr['fee_str']} ({tr['year']})?"
            expl = f"{tr['player_name']} foi transferido do {correct} para o {tr['to_club']} por {tr['fee_str']}."
        elif is_es:
            prompt = f"¿Desde qué club fichó {tr['player_name']} por el {tr['to_club']} ({tr['fee_str']}, {tr['year']})?"
            expl = f"{tr['player_name']} fue traspasado desde {correct} al {tr['to_club']} por {tr['fee_str']}."
        else:
            prompt = f"From which club did {tr['to_club']} sign {tr['player_name']} for {tr['fee_str']} ({tr['year']})?"
            expl = f"{tr['to_club']} signed {tr['player_name']} from {correct} for {tr['fee_str']} in {tr['year']}."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": correct,
                "explanation": expl,
            }
        )

    # Q15: Peak goal tally or iconic match score
    if linem_matches:
        m = linem_matches[0]
        clash = m.get("clash_name", "")
        score_str = f"{m.get('home_club_score', 0)}-{m.get('away_club_score', 0)}"
        opts, cidx = _deterministic_options(
            score_str,
            [s for s in ("2-1", "3-1", "1-0", "2-2", "3-2", "4-1") if s != score_str],
            f"linem-{slug}-0",
        )
        if is_pt:
            prompt = f"Qual foi o placar oficial no clássico de {league_name} {clash} ({m.get('date', '')})?"
            expl = f"{clash} terminou {score_str} em {m.get('stadium', league_name)}."
        elif is_es:
            prompt = f"¿Cuál fue el resultado oficial en el clásico de {league_name} {clash} ({m.get('date', '')})?"
            expl = f"{clash} finalizó {score_str} en {m.get('stadium', league_name)}."
        else:
            prompt = f"What was the official scoreline in the {league_name} classic {clash} ({m.get('date', '')})?"
            expl = f"{clash} finished {score_str} at {m.get('stadium', league_name)}."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": score_str,
                "explanation": expl,
            }
        )

    # Ensure exactly 15 questions if any dataset had fewer rows
    extra_idx = 6
    while len(questions) < 15 and extra_idx < len(season_rows):
        row = season_rows[extra_idx]
        correct = str(row["goals"])
        distractors = [str(row["goals"] + d) for d in (2, -2, 4, -3, 5) if row["goals"] + d > 0]
        opts, cidx = _deterministic_options(correct, distractors, f"goals-{slug}-{extra_idx}")
        if is_pt:
            prompt = f"Quantos gols {row['scorers']} marcou para conquistar o prêmio {award_name} ({league_name} {row['season']})?"
            expl = f"{row['scorers']} anotou {correct} gols na {league_name} {row['season']}."
        elif is_es:
            prompt = f"¿Cuántos goles marcó {row['scorers']} para ganar el {award_name} de {league_name} {row['season']}?"
            expl = f"{row['scorers']} anotó {correct} goles en {league_name} {row['season']}."
        else:
            prompt = f"How many goals did {row['scorers']} score to win the {row['season']} {league_name} {award_name}?"
            expl = f"{row['scorers']} scored {correct} goals in the {row['season']} {league_name} campaign."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": correct,
                "explanation": expl,
            }
        )
        extra_idx += 1

    return questions[:15]


def build_latam_competition_quiz_questions(
    cfg: dict,
    records: dict,
    lang: str,
) -> list[dict]:
    """Deterministically builds 15 Transfermarkt-verified MCQs for a LatAm competition hub (BRA1 / CLI)."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    slug = cfg["slug"]
    league_name = cfg.get(f"name_{lang}", cfg["name_en"])
    top_transfers = list(records.get("top_transfers") or [])
    standout_players = list(records.get("standout_players") or [])
    club_names = list(records.get("club_names") or [])

    tx_player_pool = [r["player"] for r in top_transfers if r.get("player")] + [
        "Gabriel Barbosa",
        "Pedro",
        "Giorgian de Arrascaeta",
        "Endrick",
        "Estêvão",
        "Bruno Henrique",
        "Gustavo Gómez",
        "Raphael Veiga",
    ]
    tx_club_pool = sorted(
        {r["club"] for r in top_transfers if r.get("club")}
        | set(club_names[:8])
        | {"Flamengo", "Palmeiras", "Botafogo", "River Plate", "Boca Juniors", "Atlético-MG"}
    )
    primary_club_pool = [p["primary_club"] for p in standout_players if p.get("primary_club")] + [
        "Santos",
        "Real Madrid",
        "Barcelona",
        "Liverpool",
        "Manchester City",
        "River Plate",
        "Chelsea",
        "Newcastle United",
    ]
    nation_pool = [p["nationality"] for p in standout_players if p.get("nationality")] + [
        "Brazil",
        "Argentina",
        "Uruguay",
        "Colombia",
        "Chile",
        "Paraguay",
        "Ecuador",
    ]

    questions: list[dict] = []

    # Q1-Q6: Which player was signed by {club} for {fee_display} in {year}?
    for i, tr in enumerate(top_transfers[:6]):
        correct = tr["player"]
        opts, cidx = _deterministic_options(
            correct, [p for p in tx_player_pool if p != correct], f"latam-tx-player-{slug}-{i}"
        )
        if is_pt:
            prompt = f"Qual jogador foi contratado pelo {tr['club']} por {tr['fee_display']} em {tr['year']} na base verificada do Transfermarkt?"
            expl = f"{correct} assinou com o {tr['club']} por {tr['fee_display']} em {tr['year']}, registro verificado no acervo da {league_name}."
        elif is_es:
            prompt = f"¿Qué futbolista fue fichado por {tr['club']} por {tr['fee_display']} en {tr['year']} según el registro verificado de Transfermarkt?"
            expl = f"{correct} llegó a {tr['club']} por {tr['fee_display']} en {tr['year']}, registro verificado en el archivo de {league_name}."
        else:
            prompt = f"Which player was signed by {tr['club']} for {tr['fee_display']} in {tr['year']} in Playmaker's verified Transfermarkt ledger?"
            expl = f"{correct} joined {tr['club']} for {tr['fee_display']} in {tr['year']} in Playmaker's verified {league_name} transfer ledger."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": correct,
                "explanation": expl,
            }
        )

    # Q7-Q10: Which club signed {player} for {fee_display} ({year})?
    for i, tr in enumerate(top_transfers[:4]):
        correct = tr["club"]
        opts, cidx = _deterministic_options(
            correct, [c for c in tx_club_pool if c != correct], f"latam-tx-club-{slug}-{i}"
        )
        if is_pt:
            prompt = f"Qual clube contratou {tr['player']} por {tr['fee_display']} ({tr['year']})?"
            expl = f"{correct} fechou a contratação definitiva de {tr['player']} por {tr['fee_display']} em {tr['year']}."
        elif is_es:
            prompt = f"¿Qué club fichó a {tr['player']} por {tr['fee_display']} ({tr['year']})?"
            expl = f"{correct} completó el fichaje definitivo de {tr['player']} por {tr['fee_display']} en {tr['year']}."
        else:
            prompt = f"Which club signed {tr['player']} for {tr['fee_display']} ({tr['year']})?"
            expl = f"{correct} completed the permanent signing of {tr['player']} for {tr['fee_display']} in {tr['year']}."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": correct,
                "explanation": expl,
            }
        )

    # Q11-Q13: Standout player primary club from Transfermarkt career summary
    for i, p in enumerate(standout_players[:3]):
        correct = p["primary_club"]
        if not correct:
            continue
        opts, cidx = _deterministic_options(
            correct,
            [c for c in primary_club_pool if c != correct],
            f"latam-player-club-{slug}-{i}",
        )
        if is_pt:
            prompt = f"Qual clube aparece como clube principal na carreira verificada de {p['name']} ({p['total_appearances']} jogos, {p['total_goals']} gols)?"
            expl = f"No perfil verificado do Transfermarkt, {p['name']} tem {correct} como clube principal, somando {p['total_goals']} gols em {p['total_appearances']} jogos sênior."
        elif is_es:
            prompt = f"¿Qué club figura como club principal en la carrera verificada de {p['name']} ({p['total_appearances']} partidos, {p['total_goals']} goles)?"
            expl = f"En el perfil verificado de Transfermarkt, {p['name']} registra a {correct} como club principal con {p['total_goals']} goles en {p['total_appearances']} partidos."
        else:
            prompt = f"Which club is listed as the primary career club for {p['name']} ({p['total_appearances']} apps, {p['total_goals']} goals)?"
            expl = f"In Playmaker's verified Transfermarkt career index, {p['name']}'s primary club is {correct}, with {p['total_goals']} goals in {p['total_appearances']} senior appearances."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": correct,
                "explanation": expl,
            }
        )

    # Q14-Q15: Standout player nationality (localized)
    for i, p in enumerate(standout_players[3:7]):
        if len(questions) >= 15:
            break
        raw_nat = p.get("nationality", "")
        if not raw_nat:
            continue
        loc_nat = (
            translate_nationality_pt(raw_nat)
            if is_pt
            else (translate_nationality_es(raw_nat) if is_es else raw_nat)
        )
        distractor_nats = [
            (
                translate_nationality_pt(n)
                if is_pt
                else (translate_nationality_es(n) if is_es else n)
            )
            for n in nation_pool
            if n != raw_nat
        ]
        opts, cidx = _deterministic_options(loc_nat, distractor_nats, f"latam-nat-{slug}-{i}")
        if is_pt:
            prompt = f"Qual é a nacionalidade FIFA de {p['name']} no índice verificado {records.get('competition_id', '')} do Playmaker?"
            expl = f"{p['name']} representa {loc_nat} e soma {p['total_appearances']} jogos e {p['total_goals']} gols no acervo verificado."
        elif is_es:
            prompt = f"¿Cuál es la nacionalidad FIFA de {p['name']} en el índice verificado {records.get('competition_id', '')} de Playmaker?"
            expl = f"{p['name']} representa a {loc_nat} y registra {p['total_appearances']} partidos y {p['total_goals']} goles verificados."
        else:
            prompt = f"What is {p['name']}'s FIFA nationality in Playmaker's verified {records.get('competition_id', '')} index?"
            expl = f"{p['name']} represents {loc_nat} with {p['total_appearances']} appearances and {p['total_goals']} goals in Playmaker's verified catalog."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": loc_nat,
                "explanation": expl,
            }
        )

    # Fallback fill from remaining transfers if needed
    extra_idx = 6
    while len(questions) < 15 and extra_idx < len(top_transfers):
        tr = top_transfers[extra_idx]
        correct = str(tr["year"])
        distractors = [
            str(y) for y in ("2026", "2025", "2024", "2023", "2022") if str(y) != correct
        ]
        opts, cidx = _deterministic_options(correct, distractors, f"latam-yr-{slug}-{extra_idx}")
        if is_pt:
            prompt = f"Em que ano o {tr['club']} contratou {tr['player']} por {tr['fee_display']}?"
            expl = f"{tr['player']} foi contratado pelo {tr['club']} em {correct} por {tr['fee_display']}."
        elif is_es:
            prompt = f"¿En qué año fichó {tr['club']} a {tr['player']} por {tr['fee_display']}?"
            expl = (
                f"{tr['player']} fue fichado por {tr['club']} en {correct} por {tr['fee_display']}."
            )
        else:
            prompt = f"In which year did {tr['club']} sign {tr['player']} for {tr['fee_display']}?"
            expl = f"{tr['club']} signed {tr['player']} in {correct} for {tr['fee_display']}."
        questions.append(
            {
                "id": f"{slug}-q{len(questions) + 1}",
                "prompt": prompt,
                "options": opts,
                "correctIndex": cidx,
                "answer": correct,
                "explanation": expl,
            }
        )
        extra_idx += 1

    return questions[:15]


def build_quiz_jsonld_node(
    canonical_url: str,
    league_name: str,
    questions: list[dict],
    lang: str,
) -> dict:
    """Builds a valid Schema.org Quiz JSON-LD node with all 15 Question parts."""
    is_es = lang == "es"
    is_pt = lang == "pt"
    quiz_name = (
        f"Quiz de 15 Perguntas — {league_name} (Transfermarkt)"
        if is_pt
        else (
            f"Quiz de 15 Preguntas de {league_name} (Transfermarkt)"
            if is_es
            else f"15-Question {league_name} Trivia Quiz (Transfermarkt Verified)"
        )
    )
    parts = []
    for pos, q in enumerate(questions, start=1):
        parts.append(
            {
                "@type": "Question",
                "eduQuestionType": "Multiple choice",
                "position": pos,
                "name": q["prompt"],
                "text": q["prompt"],
                "acceptedAnswer": {
                    "@type": "Answer",
                    "text": q["answer"],
                    "comment": {"@type": "Comment", "text": q["explanation"]},
                },
                "suggestedAnswer": [
                    {"@type": "Answer", "text": opt}
                    for i, opt in enumerate(q["options"])
                    if i != q["correctIndex"]
                ],
            }
        )
    return {
        "@type": "Quiz",
        "@id": f"{canonical_url}#quiz",
        "name": quiz_name,
        "about": {"@type": "SportsOrganization", "name": league_name},
        "inLanguage": "pt-BR" if is_pt else lang,
        "educationalAlignment": {
            "@type": "AlignmentObject",
            "alignmentType": "educationalSubject",
            "targetName": (
                f"Trivia de Futebol — {league_name}"
                if is_pt
                else (
                    f"Trivia de Fútbol de {league_name}"
                    if is_es
                    else f"{league_name} Football Trivia"
                )
            ),
        },
        "numberOfQuestions": len(parts),
        "isAccessibleForFree": True,
        "publisher": {"@id": f"{SITE_URL}/#organization"},
        "hasPart": parts,
    }


def render_league_quiz_section(league_name: str, questions: list[dict], lang: str) -> str:
    """Renders the interactive 15-question quiz block + static crawlable Q&A summary."""
    if not questions:
        return ""
    is_es = lang == "es"
    is_pt = lang == "pt"
    heading = (
        f"QUIZ INTERATIVO DE 15 PERGUNTAS: {league_name.upper()}"
        if is_pt
        else (
            f"QUIZ INTERACTIVO DE 15 PREGUNTAS: {league_name.upper()}"
            if is_es
            else f"15-QUESTION INTERACTIVE {league_name.upper()} QUIZ"
        )
    )
    pill = (
        "VERIFICADO NO TRANSFERMARKT · 15 PERGUNTAS"
        if is_pt
        else (
            "VERIFICADO EN TRANSFERMARKT · 15 PREGUNTAS"
            if is_es
            else "TRANSFERMARKT VERIFIED · 15 QUESTIONS"
        )
    )
    summary_toggle = (
        f"Ver índice estático das {len(questions)} perguntas e respostas verificadas"
        if is_pt
        else (
            f"Ver índice estático de las {len(questions)} preguntas y respuestas verificadas"
            if is_es
            else f"Browse all {len(questions)} verified quiz questions & answers"
        )
    )
    replay_lbl = "Jogar Novamente" if is_pt else ("Jugar de Nuevo" if is_es else "Play Again")
    finished_title = (
        "Quiz Concluído!" if is_pt else ("¡Quiz Completado!" if is_es else "Quiz Complete!")
    )
    finished_sub = (
        "Todas as respostas são verificadas nos registros oficiais do Transfermarkt e Wikidata."
        if is_pt
        else (
            "Todas las respuestas están verificadas con Transfermarkt y Wikidata."
            if is_es
            else "Every answer is grounded in verified Transfermarkt and Wikidata records."
        )
    )
    status_init = (
        "Pergunta 1 de 15" if is_pt else ("Pregunta 1 de 15" if is_es else "Question 1 of 15")
    )
    score_init = "Pontuação: 0/15" if is_pt else ("Puntuación: 0/15" if is_es else "Score: 0/15")
    next_lbl = "Próxima Pergunta" if is_pt else ("Siguiente Pregunta" if is_es else "Next Question")

    payload_json = json.dumps(
        {"lang": lang, "league": league_name, "questions": questions},
        ensure_ascii=False,
    ).replace("</", "<\\/")

    static_list_items = "\n".join(
        f"""                    <li class="py-2.5 border-b border-white/5 last:border-b-0">
                        <div class="font-title text-sm font-semibold text-on-background">{i}. {_esc(q["prompt"])}</div>
                        <div class="text-xs text-on-surface-variant mt-1"><strong class="text-accent">{_esc(q["answer"])}</strong> — {_esc(q["explanation"])}</div>
                    </li>"""
        for i, q in enumerate(questions, start=1)
    )

    return f"""
        <section id="fa-league-quiz" class="glass-card rounded-2xl p-5 sm:p-8 space-y-6 border border-accent/25">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-4 border-b border-white/10">
                <h2 id="fa-league-quiz-heading" class="font-title text-sm font-bold uppercase tracking-widest text-on-background">{_esc(heading)}</h2>
                <span class="font-mono text-xs text-accent uppercase tracking-wider">{_esc(pill)}</span>
            </div>

            <div data-quiz-stage class="space-y-4">
                <div class="flex items-center justify-between font-mono text-xs text-on-surface-variant">
                    <span data-quiz-status>{status_init}</span>
                    <span data-quiz-score class="text-accent font-bold">{score_init}</span>
                </div>
                <h3 data-quiz-prompt tabindex="-1" class="font-title text-lg sm:text-xl font-bold text-on-background leading-snug rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">{_esc(questions[0]["prompt"])}</h3>
                <div data-quiz-options class="grid grid-cols-1 sm:grid-cols-2 gap-3"></div>
                <div data-quiz-feedback role="status" aria-live="polite" aria-atomic="true" class="sr-only"></div>
                <div class="flex justify-end">
                    <button type="button" data-quiz-next class="hidden px-5 py-2.5 rounded-xl bg-accent text-black font-headline text-lg italic uppercase tracking-wide hover:brightness-110 transition-all">{next_lbl}</button>
                </div>
            </div>

            <div data-quiz-summary class="hidden text-center py-6 space-y-4">
                <h3 data-quiz-summary-heading tabindex="-1" class="inline-block font-mono text-xs uppercase tracking-widest text-accent rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent">{_esc(finished_title)}</h3>
                <div data-quiz-final-score class="font-headline text-5xl italic text-on-background">0 / 15</div>
                <p class="text-sm text-on-surface-variant max-w-md mx-auto">{_esc(finished_sub)}</p>
                <button type="button" data-quiz-replay class="px-6 py-2.5 rounded-xl bg-accent text-black font-headline text-lg italic uppercase tracking-wide hover:brightness-110 transition-all">{_esc(replay_lbl)}</button>
            </div>

            <details data-quiz-crawlable="true" class="rounded-xl border border-white/10 bg-surface-container px-4 py-1.5">
                <summary class="min-h-[44px] flex items-center font-mono text-xs uppercase tracking-wider text-on-surface-variant cursor-pointer hover:text-accent transition-colors">{_esc(summary_toggle)}</summary>
                <ol class="mt-3 pb-2.5 space-y-1">
{static_list_items}
                </ol>
            </details>

            <script type="application/json" id="fa-league-quiz-data">{payload_json}</script>
        </section>"""

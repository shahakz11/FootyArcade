#!/usr/bin/env python3
"""
scripts/build_trivia_and_answers.py — Curated Bilingual Trivia Bank & Spoiler-Safe Yesterday Answer Hub
========================================================================================================
Generates 4 static bilingual hub pages grounded strictly in Playmaker's verified Transfermarkt datasets
and games.json, with zero overlap against today's live puzzles (day_offset=0):

  - /trivia/            (trivia/index.html)
  - /es/trivia/         (es/trivia/index.html)
  - /answers/           (answers/index.html)
  - /es/respuestas/     (es/respuestas/index.html)
"""

import csv
import json
import os
import re
import shutil
import sys
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, UTC

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT_DIR not in sys.path:
    sys.path.insert(0, _ROOT_DIR)

from scripts.build_geo_surfaces import accent_hue_from_hex
from scripts.i18n_es import (
    localize_anyone_but_label_es,
    translate_clue_tier_es,
    translate_formation_es,
    translate_match_round,
    translate_nationality_es,
    translate_passport_tier_es,
    translate_position_es,
)
from scripts.i18n_pt import (
    localize_anyone_but_label_pt,
    translate_clue_tier_pt,
    translate_formation_pt,
    translate_match_round_pt,
    translate_nationality_pt,
    translate_passport_tier_pt,
    translate_position_pt,
)
from scripts.jsonld_graph import build_collection_page_graph


TRIVIA_ROUTE = {
    "en_path": "/trivia/",
    "es_path": "/es/trivia/",
    "pt_path": "/pt/trivia/",
}

ANSWERS_ROUTE = {
    "en_path": "/answers/",
    "es_path": "/es/respuestas/",
    "pt_path": "/pt/respostas/",
}


def _norm(text):
    return str(text or "").strip().lower()


def _format_fee(val):
    try:
        num = float(val)
    except (TypeError, ValueError):
        return "Undisclosed"
    if num <= 0:
        return "Free / Loan"
    if num >= 1_000_000:
        m = num / 1_000_000.0
        if abs(m - round(m)) < 0.05:
            return f"€{int(round(m))}M"
        return f"€{m:.1f}M"
    return f"€{int(round(num)):,}"


def _format_fee_es(val):
    s = _format_fee(val)
    if s == "Free / Loan":
        return "Libre / Cesión"
    if s == "Undisclosed":
        return "No revelado"
    return s


def _format_fee_pt(val):
    s = _format_fee(val)
    if s == "Free / Loan":
        return "Livre / Empréstimo"
    if s == "Undisclosed":
        return "Não revelado"
    return s


_MOL_STAT_LABELS_PT = {
    "club.goals": "Gols por Clubes",
    "club.appearances": "Jogos por Clubes",
    "club.assists": "Assistências por Clubes",
    "international.caps": "Jogos pela Seleção",
    "international.goals": "Gols pela Seleção",
    "overall.total_appearances": "Jogos na Carreira",
    "overall.total_goals": "Gols na Carreira",
}


def _year_from_date(raw):
    s = str(raw or "").strip()
    return s[:4] if len(s) >= 4 and s[:4].isdigit() else ""


def _default_puzzle_for_offset(root_dir, base_date=None):
    import fetch_daily
    from scripts.schedule_resolver import resolve_puzzle_ids

    ledger = fetch_daily.load_schedule_ledger()
    cycle_days_by_game = fetch_daily.load_game_cycle_days(
        games_json_path=os.path.join(root_dir, "games.json")
    )
    today_date = base_date or datetime.now(UTC).date()

    def puzzle_for_offset(off, launch_date_str="", game_id="", cycle_days=None):
        target_date = today_date - timedelta(days=off)
        if cycle_days is None and game_id:
            cycle_days = cycle_days_by_game.get(game_id)
        effective_cycle = (
            int(cycle_days) if cycle_days and int(cycle_days) > 0 else fetch_daily.TOTAL_DAYS
        )
        return resolve_puzzle_ids(
            target_date,
            launch_date_str,
            game_id,
            effective_cycle,
            ledger,
            default_cycle_days=fetch_daily.TOTAL_DAYS,
        )

    return puzzle_for_offset


_PUZZLE_NUMBER_RE = re.compile(r"\bconst\s+PUZZLE_NUMBER\s*=\s*(\d+)\b")
_PUZZLE_ID_RE = re.compile(r"\bconst\s+PUZZLE_ID\s*=\s*(\d+)\b")


def read_live_compiled_puzzles(root_dir, games):
    """Reads live (PUZZLE_NUMBER, PUZZLE_ID) from compiled games/{gid}.html files on disk."""
    live_puzzles = {}
    if not root_dir:
        return live_puzzles
    live_games = [g for g in (games or []) if g.get("status") != "coming_soon"]
    for g in live_games:
        gid = g.get("id")
        if not gid:
            continue
        game_path = os.path.join(root_dir, "games", f"{gid}.html")
        if not os.path.isfile(game_path):
            continue
        try:
            with open(game_path, encoding="utf-8") as f:
                html = f.read()
        except OSError:
            continue
        m_num = _PUZZLE_NUMBER_RE.search(html)
        m_id = _PUZZLE_ID_RE.search(html)
        pnum = int(m_num.group(1)) if m_num else None
        pid = int(m_id.group(1)) if m_id else None
        if pnum is not None or pid is not None:
            live_puzzles[gid] = (pnum, pid)
    return live_puzzles


def infer_build_date_from_live_games(root_dir, games, live_puzzles=None):
    """Infers the active build date from live compiled games/{gid}.html and games.json launchDate."""
    puzzles = (
        live_puzzles if live_puzzles is not None else read_live_compiled_puzzles(root_dir, games)
    )
    if not puzzles:
        return None
    date_votes = Counter()
    live_games = [g for g in (games or []) if g.get("status") != "coming_soon"]
    for g in live_games:
        gid = g.get("id")
        launch_str = (g.get("launchDate") or "").strip()
        if not gid or not launch_str or gid not in puzzles:
            continue
        pnum, _pid = puzzles[gid]
        if pnum is None or pnum < 1:
            continue
        try:
            launch_d = date.fromisoformat(launch_str)
        except ValueError:
            continue
        inferred = launch_d + timedelta(days=pnum - 1)
        date_votes[inferred] += 1
    if not date_votes:
        return None
    return max(date_votes.items(), key=lambda item: (item[1], item[0]))[0]


def collect_today_exclusion_context(games, puzzle_for_offset_fn, live_puzzles=None):
    """
    Collects all day_offset=0 (today's live puzzle) game_days and target/answer entities
    across all live modes so neither /trivia/ nor /answers/ ever leaks or overlaps today.
    """
    import fetch_daily

    excluded_days_by_mode = defaultdict(set)
    excluded_entities = set()
    today_targets_by_mode = {}

    live_games = [g for g in games if g.get("status") != "coming_soon"]
    for g in live_games:
        gid = g["id"]
        launch = g.get("launchDate", "")
        _pnum0, cid0 = puzzle_for_offset_fn(0, launch, game_id=gid)
        cids_to_exclude = set()
        if cid0 is not None:
            cids_to_exclude.add(int(cid0))
        if live_puzzles and gid in live_puzzles:
            _live_pnum, live_cid = live_puzzles[gid]
            if live_cid is not None:
                cids_to_exclude.add(int(live_cid))
        if not cids_to_exclude:
            continue
        loader = fetch_daily.GAME_LOADERS.get(gid)
        mode_targets = set()
        for cid in sorted(cids_to_exclude):
            excluded_days_by_mode[gid].add(cid)
            if not loader:
                continue
            gd, _ = loader(cid)
            if not isinstance(gd, dict):
                continue

            if gid == "top_transfers":
                mode_targets.add(_norm(gd.get("name")))
                for t in gd.get("transfers", []):
                    mode_targets.add(_norm(t.get("player_name")))
                    mode_targets.add(_norm(t.get("to_club_name")))
            elif gid == "transfer_destination":
                mode_targets.add(_norm(gd.get("player_name")))
            elif gid == "top_scorers":
                mode_targets.add(_norm(gd.get("name")))
                for s in gd.get("scorers", []):
                    mode_targets.add(_norm(s.get("player_name")))
            elif gid == "club_connect":
                mode_targets.add(_norm(gd.get("club")))
                for p in gd.get("players", []):
                    mode_targets.add(_norm(p.get("player_name")))
            elif gid == "player_chain":
                mode_targets.add(_norm(gd.get("target_player")))
            elif gid == "played_with":
                mode_targets.add(_norm(gd.get("mystery_player")))
            elif gid == "passport_fc":
                mode_targets.add(_norm(gd.get("club")))
            elif gid == "this_and_that":
                mode_targets.add(_norm(gd.get("statement_a")))
                mode_targets.add(_norm(gd.get("statement_b")))
                for n in gd.get("answer_names", []):
                    mode_targets.add(_norm(n))
            elif gid == "anyone_but":
                mode_targets.add(_norm(gd.get("excluded_player")))
            elif gid == "linem_up":
                mode_targets.add(_norm(gd.get("clash_name")))
                mode_targets.add(str(gd.get("game_id", "")))
                for n in gd.get("home_hidden_players", []) + gd.get("away_hidden_players", []):
                    mode_targets.add(_norm(n))
            elif gid == "teammates":
                main_p = gd.get("main_player") or {}
                mode_targets.add(_norm(main_p.get("name")))
                for tm in gd.get("teammates") or []:
                    mode_targets.add(_norm(tm.get("name")))
            elif gid == "more_or_less":
                for node in gd.get("chain") or []:
                    mode_targets.add(_norm(node.get("name")))
            elif gid == "footy_grid":
                for axis in (gd.get("rows") or []) + (gd.get("cols") or []):
                    mode_targets.add(_norm(axis.get("label")))
                    mode_targets.add(_norm(axis.get("label_en")))
                for cell in gd.get("cells") or []:
                    for name in cell.get("sample_players") or []:
                        mode_targets.add(_norm(name))
                    if cell.get("rarest_player"):
                        mode_targets.add(_norm(cell.get("rarest_player")))
            elif gid == "career_flight":
                mode_targets.add(_norm(gd.get("player_name")))

        mode_targets.discard("")
        today_targets_by_mode[gid] = mode_targets
        excluded_entities.update(mode_targets)

    return {
        "excluded_days_by_mode": excluded_days_by_mode,
        "excluded_entities": excluded_entities,
        "today_targets_by_mode": today_targets_by_mode,
    }


def _has_overlap(entities, excluded_entities):
    for e in entities:
        ne = _norm(e)
        if not ne:
            continue
        if ne in excluded_entities:
            return True
        # Word-boundary match for club/player/target mentions inside labels or club lists
        for ex in excluded_entities:
            if len(ex) >= 4 and re.search(rf"(?<!\w){re.escape(ex)}(?!\w)", ne):
                return True
    return False


def build_curated_trivia_questions(root_dir, exclusion_ctx, games=None):
    """
    Deterministically curates 66 verified football trivia questions (22 Easy, 22 Medium, 22 Hard)
    spanning Playmaker's verified daily CSV datasets with strict zero overlap against day_offset=0.
    """
    excl_days = exclusion_ctx["excluded_days_by_mode"]
    excl_ents = exclusion_ctx["excluded_entities"]

    if games is None:
        games_path = os.path.join(root_dir, "games.json")
        if os.path.exists(games_path):
            with open(games_path, encoding="utf-8") as gf:
                games = json.load(gf)
        else:
            games = []
    game_by_id = {g.get("id"): g for g in (games or [])}
    linem_name_en = game_by_id.get("linem_up", {}).get("name", "Lin'em Up")
    linem_name_es = game_by_id.get("linem_up", {}).get("name_es", "Once Inicial")
    linem_name_pt = game_by_id.get("linem_up", {}).get("name_pt", "Escalação")

    # Load all 10 CSV files deterministically
    def _read_csv(fname):
        path = os.path.join(root_dir, fname)
        with open(path, encoding="utf-8") as f:
            return list(csv.DictReader(f))

    transfer_rows = _read_csv("daily_transfer_games.csv")
    nat_transfer_rows = _read_csv("daily_nationality_transfer_games.csv")
    scorer_rows = _read_csv("daily_scorers_games.csv")
    dest_rows = _read_csv("daily_destination_games.csv")
    played_with_rows = _read_csv("daily_played_with_games.csv")
    passport_rows = _read_csv("daily_passport_fc_games.csv")
    chain_rows = _read_csv("daily_player_chain_games.csv")
    anyone_but_rows = _read_csv("daily_anyone_but_games.csv")
    this_that_rows = _read_csv("daily_this_and_that_games.csv")
    linem_rows = _read_csv("daily_linem_up_games.csv")

    easy = []
    medium = []
    hard = []
    used_subjects = set()

    # ── 1. EASY: 6 Club Record Transfers (daily_transfer_games.csv) ──
    transfers_by_day = defaultdict(list)
    for r in transfer_rows:
        gday = int(r.get("game_day", 0))
        if gday in excl_days["top_transfers"] or gday in excl_days["club_connect"]:
            continue
        transfers_by_day[gday].append(r)

    club_records = []
    for gday in sorted(transfers_by_day.keys()):
        rows = transfers_by_day[gday]
        club = rows[0].get("selected_club", "").strip()
        if not club or _norm(club) in used_subjects:
            continue
        best = max(rows, key=lambda x: float(x.get("transfer_fee", 0) or 0))
        fee = float(best.get("transfer_fee", 0) or 0)
        player = best.get("player_name", "").strip()
        from_club = best.get("from_club_name", "").strip()
        year = _year_from_date(best.get("transfer_date", ""))
        if fee < 25_000_000 or not player or not year:
            continue
        if _has_overlap([club, player, from_club], excl_ents):
            continue
        club_records.append((gday, club, player, from_club, fee, year, rows))

    for gday, club, player, from_club, fee, year, _rows in club_records[:6]:
        used_subjects.add(_norm(club))
        used_subjects.add(_norm(player))
        fee_en = _format_fee(fee)
        fee_es = _format_fee_es(fee)
        fee_pt = _format_fee_pt(fee)
        easy.append(
            {
                "difficulty": "easy",
                "topic_en": "Record Transfers",
                "topic_es": "Fichajes Récord",
                "topic_pt": "Transferências Recordes",
                "mode_id": "top_transfers",
                "mode_en": "Top Transfers",
                "mode_es": "Top Fichajes",
                "mode_pt": "Top Transferências",
                "source_csv": "daily_transfer_games.csv",
                "q_en": f"Who is the most expensive permanent signing in {club}'s tracked Transfermarkt leaderboard?",
                "a_en": f"{player} holds {club}'s top tracked permanent transfer fee at {fee_en}, arriving from {from_club} in {year} (Transfermarkt non-loan records updated to June 2026).",
                "q_es": f"¿Quién es el fichaje permanente más caro de {club} en el ranking verificado de Transfermarkt?",
                "a_es": f"{player} lidera los fichajes permanentes registrados de {club} con {fee_es}, procedente de {from_club} en {year} (registros de Transfermarkt sin cesiones actualizados a junio de 2026).",
                "q_pt": f"Quem é a contratação definitiva mais cara do {club} no ranking verificado do Transfermarkt?",
                "a_pt": f"{player} lidera as transferências definitivas registradas do {club} com {fee_pt}, vindo do {from_club} em {year} (registros do Transfermarkt sem empréstimos atualizados até junho de 2026).",
            }
        )

    # ── 2. EASY: 5 Single-Season Golden Boot Leaders (daily_scorers_games.csv) ──
    scorers_by_day = defaultdict(list)
    for r in scorer_rows:
        gday = int(r.get("game_day", 0))
        if gday in excl_days["top_scorers"]:
            continue
        scorers_by_day[gday].append(r)

    scorer_days_used = set()
    for gday in sorted(scorers_by_day.keys()):
        if len([q for q in easy if q["mode_id"] == "top_scorers"]) >= 5:
            break
        rows = sorted(
            scorers_by_day[gday],
            key=lambda x: (-int(x.get("goals", 0) or 0), x.get("player_name", "")),
        )
        target = rows[0].get("selected_target", "").strip()
        top = rows[0]
        player = top.get("player_name", "").strip()
        club = top.get("club_name", "").strip()
        goals = int(top.get("goals", 0) or 0)
        apps = int(top.get("appearances", 0) or 0)
        if not target or not player or goals < 15:
            continue
        if _norm(target) in used_subjects or _norm(player) in used_subjects:
            continue
        if _has_overlap([target, player], excl_ents):
            continue
        # Check for tied top scorers in same season
        tied = [r for r in rows if int(r.get("goals", 0) or 0) == goals]
        if any(_has_overlap([r.get("player_name", "")], excl_ents) for r in tied):
            continue
        used_subjects.add(_norm(target))
        used_subjects.add(_norm(player))
        scorer_days_used.add(gday)
        if len(tied) == 1:
            a_en = f"{player} finished #1 in {target} with {goals} goals in {apps} appearances for {club} (Transfermarkt verified records)."
            a_es = f"{player} terminó #1 en {target} con {goals} goles en {apps} partidos con {club} (registros verificados de Transfermarkt)."
            a_pt = f"{player} terminou em #1 na {target} com {goals} gols em {apps} jogos pelo {club} (registros verificados do Transfermarkt)."
        else:
            names = " & ".join(r.get("player_name", "").strip() for r in tied)
            clubs = " / ".join(r.get("club_name", "").strip() for r in tied)
            a_en = f"{names} shared top spot in {target} with {goals} goals each ({clubs}) in Transfermarkt's verified season table."
            a_es = f"{names} compartieron el liderato en {target} con {goals} goles cada uno ({clubs}) según Transfermarkt."
            a_pt = f"{names} dividiram a artilharia na {target} com {goals} gols cada ({clubs}) segundo o Transfermarkt."
        easy.append(
            {
                "difficulty": "easy",
                "topic_en": "Golden Boot & Goals",
                "topic_es": "Goleadores y Bota de Oro",
                "topic_pt": "Artilheiros e Chuteira de Ouro",
                "mode_id": "top_scorers",
                "mode_en": "Top Scorers",
                "mode_es": "Máximos Goleadores",
                "mode_pt": "Artilheiros",
                "source_csv": "daily_scorers_games.csv",
                "q_en": f"Who finished top of the scoring chart in {target}?",
                "a_en": a_en,
                "q_es": f"¿Quién terminó como máximo goleador de {target}?",
                "a_es": a_es,
                "q_pt": f"Quem terminou como artilheiro de {target}?",
                "a_pt": a_pt,
            }
        )

    # ── 3. EASY: 4 Nationality Record Transfers (daily_nationality_transfer_games.csv) ──
    nat_by_day = defaultdict(list)
    for r in nat_transfer_rows:
        gday = int(r.get("game_day", 0))
        if gday in excl_days["top_transfers"]:
            continue
        nat_by_day[gday].append(r)

    nat_added = 0
    for gday in sorted(nat_by_day.keys()):
        if nat_added >= 4:
            break
        rows = nat_by_day[gday]
        nation = rows[0].get("selected_nationality", "").strip()
        if not nation or _norm(nation) in used_subjects:
            continue
        best = max(rows, key=lambda x: float(x.get("transfer_fee", 0) or 0))
        fee = float(best.get("transfer_fee", 0) or 0)
        player = best.get("player_name", "").strip()
        from_club = best.get("from_club_name", "").strip()
        to_club = best.get("to_club_name", "").strip()
        year = _year_from_date(best.get("transfer_date", ""))
        if fee < 20_000_000 or not player or not year:
            continue
        if (
            _has_overlap([nation, player, from_club, to_club], excl_ents)
            or _norm(player) in used_subjects
        ):
            continue
        used_subjects.add(_norm(nation))
        used_subjects.add(_norm(player))
        nat_added += 1
        nation_es = translate_nationality_es(nation)
        nation_pt = translate_nationality_pt(nation)
        easy.append(
            {
                "difficulty": "easy",
                "topic_en": "Nationality Transfers",
                "topic_es": "Fichajes por Nacionalidad",
                "topic_pt": "Transferências por País",
                "mode_id": "top_transfers",
                "mode_en": "Top Transfers",
                "mode_es": "Top Fichajes",
                "mode_pt": "Top Transferências",
                "source_csv": "daily_nationality_transfer_games.csv",
                "q_en": f"Which footballer holds the record transfer fee for {nation} in Playmaker's Transfermarkt nationality ledger?",
                "a_en": f"{player} leads {nation}'s verified transfer table at {_format_fee(fee)}, moving from {from_club} to {to_club} in {year}.",
                "q_es": f"¿Qué futbolista ostenta el fichaje récord de {nation_es} en la tabla verificada de Transfermarkt?",
                "a_es": f"{player} encabeza la tabla verificada de traspasos de {nation_es} con {_format_fee_es(fee)}, pasando de {from_club} a {to_club} en {year}.",
                "q_pt": f"Qual jogador detém a transferência recorde de {nation_pt} na tabela verificada do Transfermarkt?",
                "a_pt": f"{player} lidera a tabela verificada de transferências de {nation_pt} com {_format_fee_pt(fee)}, saindo do {from_club} para o {to_club} em {year}.",
            }
        )

    # ── 4. EASY: 4 Iconic Starting XI Matches (daily_linem_up_games.csv) ──
    linem_used_days = set()
    linem_easy_added = 0
    for r in linem_rows:
        if linem_easy_added >= 4:
            break
        gday = int(r.get("game_day", 0))
        if gday in excl_days["linem_up"]:
            continue
        clash = r.get("clash_name", "").strip()
        gid_str = str(r.get("game_id", "")).strip()
        home_hidden = json.loads(r.get("home_hidden_players", "[]"))
        away_hidden = json.loads(r.get("away_hidden_players", "[]"))
        all_hidden = home_hidden + away_hidden
        if _has_overlap([clash, gid_str] + all_hidden, excl_ents):
            continue
        linem_used_days.add(gday)
        linem_easy_added += 1
        hclub = r.get("home_club_name", "")
        aclub = r.get("away_club_name", "")
        hscore = r.get("home_club_score", "0")
        ascore = r.get("away_club_score", "0")
        mdate = r.get("date", "")
        stadium = r.get("stadium", "")
        mround = r.get("round", "")
        mround_es = translate_match_round(mround, "es")
        mround_pt = translate_match_round_pt(mround, "pt")
        easy.append(
            {
                "difficulty": "easy",
                "topic_en": "Iconic Lineups",
                "topic_es": "Alineaciones Históricas",
                "topic_pt": "Escalações Históricas",
                "mode_id": "linem_up",
                "mode_en": linem_name_en,
                "mode_es": linem_name_es,
                "mode_pt": linem_name_pt,
                "source_csv": "daily_linem_up_games.csv",
                "q_en": f"What was the final score of the classic {clash} clash ({mround}, {mdate}) at {stadium}, and which 6 stars are featured as hidden starters?",
                "a_en": f"{hclub} {hscore}–{ascore} {aclub}. Hidden starters in Playmaker's verified lineup: {', '.join(home_hidden)} ({hclub}) and {', '.join(away_hidden)} ({aclub}).",
                "q_es": f"¿Cuál fue el marcador final del clásico {clash} ({mround_es}, {mdate}) en {stadium} y qué 6 titulares ocultos protagonizan el reto?",
                "a_es": f"{hclub} {hscore}–{ascore} {aclub}. Titulares ocultos verificados: {', '.join(home_hidden)} ({hclub}) y {', '.join(away_hidden)} ({aclub}).",
                "q_pt": f"Qual foi o placar final do clássico {clash} ({mround_pt}, {mdate}) em {stadium} e quais 6 titulares ocultos aparecem no desafio?",
                "a_pt": f"{hclub} {hscore}–{ascore} {aclub}. Titulares ocultos verificados: {', '.join(home_hidden)} ({hclub}) e {', '.join(away_hidden)} ({aclub}).",
            }
        )

    # ── 5. EASY: 3 #1 Most Frequent Career Teammates (daily_played_with_games.csv) ──
    pw_easy_added = 0
    pw_used_days = set()
    for r in played_with_rows:
        if pw_easy_added >= 3:
            break
        gday = int(r.get("game_day", 0))
        if gday in excl_days["played_with"] or gday in pw_used_days:
            continue
        if int(r.get("step_number", 0)) != 5:
            continue
        mystery = r.get("mystery_player", "").strip()
        mate = r.get("teammate_name", "").strip()
        apps = int(r.get("appearances_together", 0) or 0)
        clubs = json.loads(r.get("shared_clubs", "[]"))
        if apps < 120 or not mystery or not mate:
            continue
        if _norm(mystery) in used_subjects or _has_overlap([mystery, mate, *clubs], excl_ents):
            continue
        used_subjects.add(_norm(mystery))
        pw_used_days.add(gday)
        pw_easy_added += 1
        clubs_str = ", ".join(clubs) if clubs else "club & European competitions"
        clubs_str_es = ", ".join(clubs) if clubs else "competiciones de clubes y europeas"
        clubs_str_pt = ", ".join(clubs) if clubs else "competições de clubes e europeias"
        easy.append(
            {
                "difficulty": "easy",
                "topic_en": "Famous Teammates",
                "topic_es": "Compañeros Célebres",
                "topic_pt": "Companheiros Icônicos",
                "mode_id": "teammates",
                "mode_en": "Teammates",
                "mode_es": "Compañeros",
                "mode_pt": "Companheiros",
                "source_csv": "daily_played_with_games.csv",
                "q_en": f"Who is {mystery}'s #1 most frequent competitive career teammate in Playmaker's Transfermarkt database?",
                "a_en": f"{mate}, sharing {apps} competitive appearances alongside {mystery} at {clubs_str}.",
                "q_es": f"¿Quién es el compañero #1 con más partidos oficiales junto a {mystery} en Transfermarkt?",
                "a_es": f"{mate}, con {apps} partidos oficiales compartidos junto a {mystery} en {clubs_str_es}.",
                "q_pt": f"Quem é o companheiro #1 com mais jogos oficiais ao lado de {mystery} na base do Transfermarkt?",
                "a_pt": f"{mate}, com {apps} jogos oficiais disputados ao lado de {mystery} em {clubs_str_pt}.",
            }
        )

    # ── 6. MEDIUM: 5 Career Path Transfers (daily_destination_games.csv) ──
    dest_by_day = defaultdict(list)
    for r in dest_rows:
        gday = int(r.get("game_day", 0))
        if gday in excl_days["transfer_destination"]:
            continue
        dest_by_day[gday].append(r)

    dest_added = 0
    for gday in sorted(dest_by_day.keys()):
        if dest_added >= 5:
            break
        rows = dest_by_day[gday]
        player = rows[0].get("player_name", "").strip()
        if not player or _norm(player) in used_subjects or _has_overlap([player], excl_ents):
            continue
        # Pick the highest-fee transfer in the player's career path
        best = max(rows, key=lambda x: float(x.get("transfer_fee", 0) or 0))
        fee = float(best.get("transfer_fee", 0) or 0)
        from_club = best.get("from_club_name", "").strip()
        to_club = best.get("to_club_name", "").strip()
        season = best.get("transfer_season", "").strip()
        if fee < 10_000_000 or not from_club or not to_club or _has_overlap([to_club], excl_ents):
            continue
        used_subjects.add(_norm(player))
        dest_added += 1
        medium.append(
            {
                "difficulty": "medium",
                "topic_en": "Career Paths",
                "topic_es": "Trayectorias",
                "topic_pt": "Trajetórias de Carreira",
                "mode_id": "transfer_destination",
                "mode_en": "Transfer Destination",
                "mode_es": "Destino de Fichaje",
                "mode_pt": "Destino da Transferência",
                "source_csv": "daily_destination_games.csv",
                "q_en": f"During the {season} season, which club signed {player} from {from_club}?",
                "a_en": f"{to_club} signed {player} from {from_club} in {season} for {_format_fee(fee)} (verified Transfermarkt career history).",
                "q_es": f"Durante la temporada {season}, ¿qué club fichó a {player} procedente de {from_club}?",
                "a_es": f"{to_club} fichó a {player} procedente de {from_club} en la {season} por {_format_fee_es(fee)} (historial verificado de Transfermarkt).",
                "q_pt": f"Durante a temporada {season}, qual clube contratou {player} junto ao {from_club}?",
                "a_pt": f"{to_club} contratou {player} do {from_club} em {season} por {_format_fee_pt(fee)} (histórico verificado do Transfermarkt).",
            }
        )

    # ── 7. MEDIUM: 5 Dual-Criteria Intersections (daily_this_and_that_games.csv) ──
    tt_added = 0
    for r in this_that_rows:
        if tt_added >= 5:
            break
        gday = int(r.get("game_day", 0))
        if gday in excl_days["this_and_that"]:
            continue
        sa = r.get("statement_a", "").strip()
        sb = r.get("statement_b", "").strip()
        sa_es = (r.get("statement_a_es", "") or sa).strip()
        sb_es = (r.get("statement_b_es", "") or sb).strip()
        ans = json.loads(r.get("answer_names", "[]"))
        if len(ans) < 3 or _has_overlap([sa, sb] + ans, excl_ents):
            continue
        tt_added += 1
        sample = ", ".join(ans[:5])
        more_en = f" (and {len(ans) - 5} more)" if len(ans) > 5 else ""
        more_es = f" (y {len(ans) - 5} más)" if len(ans) > 5 else ""
        more_pt = f" (e mais {len(ans) - 5})" if len(ans) > 5 else ""
        sa_pt = localize_anyone_but_label_pt(sa)
        sb_pt = localize_anyone_but_label_pt(sb)
        medium.append(
            {
                "difficulty": "medium",
                "topic_en": "Dual-Criteria Intersections",
                "topic_es": "Intersecciones de Carrera",
                "topic_pt": "Interseções de Carreira",
                "mode_id": "this_and_that",
                "mode_en": "This & That",
                "mode_es": "Esto y Aquello",
                "mode_pt": "Isso e Aquilo",
                "source_csv": "daily_this_and_that_games.csv",
                "q_en": f"Which footballers satisfy BOTH criteria: {sa} AND {sb}?",
                "a_en": f"{len(ans)} verified players match both statements, including {sample}{more_en}.",
                "q_es": f"¿Qué futbolistas cumplen AMBAS condiciones: {sa_es} Y {sb_es}?",
                "a_es": f"{len(ans)} futbolistas verificados cumplen ambos criterios, entre ellos {sample}{more_es}.",
                "q_pt": f"Quais jogadores cumprem AMBOS os critérios: {sa_pt} E {sb_pt}?",
                "a_pt": f"{len(ans)} jogadores verificados atendem aos dois critérios, incluindo {sample}{more_pt}.",
            }
        )

    # ── 8. MEDIUM: 4 Club Nationality Pools (daily_passport_fc_games.csv) ──
    pp_med_added = 0
    pp_used_days = set()
    for r in passport_rows:
        if pp_med_added >= 4:
            break
        gday = int(r.get("game_day", 0))
        if gday in excl_days["passport_fc"] or gday in pp_used_days:
            continue
        if int(r.get("step_number", 0)) != 2:
            continue
        club = r.get("club", "").strip()
        nation = r.get("nationality", "").strip()
        pool_size = int(r.get("pool_size", 0) or 0)
        samples = json.loads(r.get("sample_players", "[]"))
        if not club or not nation or not samples or _has_overlap([club] + samples, excl_ents):
            continue
        pp_used_days.add(gday)
        pp_med_added += 1
        nation_es = translate_nationality_es(nation)
        nation_pt = translate_nationality_pt(nation)
        medium.append(
            {
                "difficulty": "medium",
                "topic_en": "Club Nationality Passports",
                "topic_es": "Pasaportes de Clubes",
                "topic_pt": "Passaportes de Clubes",
                "mode_id": "passport_fc",
                "mode_en": "Passport FC",
                "mode_es": "Pasaporte FC",
                "mode_pt": "Passaporte FC",
                "source_csv": "daily_passport_fc_games.csv",
                "q_en": f"Name verified {nation} footballers who represented {club} in Playmaker's Passport FC database ({pool_size} eligible players).",
                "a_en": f"Verified {nation} players for {club} include {', '.join(samples[:4])} (out of {pool_size} qualifying senior records since 1990 plus historic legends).",
                "q_es": f"Nombra futbolistas verificados de {nation_es} que jugaron en {club} en la base de Pasaporte FC ({pool_size} elegibles).",
                "a_es": f"Entre los futbolistas verificados de {nation_es} en {club} figuran {', '.join(samples[:4])} (de un total de {pool_size} registros válidos).",
                "q_pt": f"Cite jogadores verificados de {nation_pt} que atuaram pelo {club} na base do Passaporte FC ({pool_size} elegíveis).",
                "a_pt": f"Entre os jogadores verificados de {nation_pt} pelo {club} estão {', '.join(samples[:4])} (de um total de {pool_size} registros válidos).",
            }
        )

    # ── 9. MEDIUM: 4 Multi-Club Career Chains (daily_player_chain_games.csv) ──
    chain_by_day = defaultdict(list)
    for r in chain_rows:
        gday = int(r.get("game_day", 0))
        if gday in excl_days["player_chain"]:
            continue
        chain_by_day[gday].append(r)

    chain_added = 0
    for gday in sorted(chain_by_day.keys()):
        if chain_added >= 4:
            break
        rows = sorted(chain_by_day[gday], key=lambda x: int(x.get("step_number", 0)))
        last = rows[-1]
        target = last.get("target_player", "").strip()
        nation = last.get("target_nationality", "").strip()
        pos = last.get("target_position", "").strip()
        clubs = json.loads(last.get("active_clubs", "[]"))
        if (
            len(clubs) < 3
            or not target
            or _norm(target) in used_subjects
            or _has_overlap([target], excl_ents)
        ):
            continue
        used_subjects.add(_norm(target))
        chain_added += 1
        chain_str = " → ".join(clubs)
        chain_str_es = " → ".join(translate_nationality_es(c) for c in clubs)
        chain_str_pt = " → ".join(translate_nationality_pt(c) for c in clubs)
        nation_es = translate_nationality_es(nation)
        pos_es = translate_position_es(pos)
        nation_pt = translate_nationality_pt(nation)
        pos_pt = translate_position_pt(pos)
        medium.append(
            {
                "difficulty": "medium",
                "topic_en": "Career Chains",
                "topic_es": "Cadenas de Clubes",
                "topic_pt": "Cadeias de Clubes",
                "mode_id": "player_chain",
                "mode_en": "Player Chain",
                "mode_es": "Cadena de Jugadores",
                "mode_pt": "Cadeia de Jogadores",
                "source_csv": "daily_player_chain_games.csv",
                "q_en": f"Which {nation} footballer links this entire career club chain: {chain_str}?",
                "a_en": f"{target} ({nation}, {pos}) connects all clubs in the chain ({chain_str}) in Transfermarkt's verified career ledger.",
                "q_es": f"¿Qué futbolista de {nation_es} conecta toda esta cadena de clubes: {chain_str_es}?",
                "a_es": f"{target} ({nation_es}, {pos_es}) conecta todos los clubes de la cadena ({chain_str_es}) según Transfermarkt.",
                "q_pt": f"Qual jogador de {nation_pt} conecta toda esta cadeia de clubes: {chain_str_pt}?",
                "a_pt": f"{target} ({nation_pt}, {pos_pt}) conecta todos os clubes da cadeia ({chain_str_pt}) segundo o Transfermarkt.",
            }
        )

    # ── 10. MEDIUM: 4 Club Connect Trios (daily_transfer_games.csv) ──
    cc_added = 0
    for gday, club, _player, _from, _fee, _year, rows in club_records[6:]:
        if cc_added >= 4:
            break
        if _norm(club) in used_subjects or len(rows) < 3:
            continue
        top3 = sorted(rows, key=lambda x: -float(x.get("transfer_fee", 0) or 0))[:3]
        names = [r.get("player_name", "").strip() for r in top3]
        if _has_overlap([club] + names, excl_ents):
            continue
        used_subjects.add(_norm(club))
        cc_added += 1
        details_en = ", ".join(
            f"{r['player_name']} ({_format_fee(r['transfer_fee'])}, {_year_from_date(r['transfer_date'])})"
            for r in top3
        )
        details_es = ", ".join(
            f"{r['player_name']} ({_format_fee_es(r['transfer_fee'])}, {_year_from_date(r['transfer_date'])})"
            for r in top3
        )
        details_pt = ", ".join(
            f"{r['player_name']} ({_format_fee_pt(r['transfer_fee'])}, {_year_from_date(r['transfer_date'])})"
            for r in top3
        )
        medium.append(
            {
                "difficulty": "medium",
                "topic_en": "Club Connections",
                "topic_es": "Conexión de Clubes",
                "topic_pt": "Conexão de Clubes",
                "mode_id": "club_connect",
                "mode_en": "Club Connect",
                "mode_es": "Conexión de Clubes",
                "mode_pt": "Conexão de Clubes",
                "source_csv": "daily_transfer_games.csv",
                "q_en": f"Which single football club completed permanent signings for all three of {names[0]}, {names[1]}, and {names[2]}?",
                "a_en": f"{club} signed all three players: {details_en}.",
                "q_es": f"¿Qué único club de fútbol fichó de forma permanente a {names[0]}, {names[1]} y {names[2]}?",
                "a_es": f"{club} fichó a los tres jugadores: {details_es}.",
                "q_pt": f"Qual único clube de futebol contratou em definitivo {names[0]}, {names[1]} e {names[2]}?",
                "a_pt": f"{club} contratou os três jogadores: {details_pt}.",
            }
        )

    # ── 11. HARD: 5 Passport FC Unicorns (daily_passport_fc_games.csv, step 4) ──
    unicorn_added = 0
    for r in passport_rows:
        if unicorn_added >= 5:
            break
        gday = int(r.get("game_day", 0))
        if gday in excl_days["passport_fc"] or gday in pp_used_days:
            continue
        if int(r.get("step_number", 0)) != 4:
            continue
        pool_size = int(r.get("pool_size", 0) or 0)
        if pool_size < 1 or pool_size > 2:
            continue
        club = r.get("club", "").strip()
        nation = r.get("nationality", "").strip()
        valids = json.loads(r.get("valid_players", "[]"))
        if not valids or _has_overlap([club] + valids, excl_ents):
            continue
        pp_used_days.add(gday)
        unicorn_added += 1
        nation_es = translate_nationality_es(nation)
        nation_pt = translate_nationality_pt(nation)
        hard.append(
            {
                "difficulty": "hard",
                "topic_en": "Rare Club Unicorns",
                "topic_es": "Unicornios de Club",
                "topic_pt": "Unicórnios de Clube",
                "mode_id": "passport_fc",
                "mode_en": "Passport FC",
                "mode_es": "Pasaporte FC",
                "mode_pt": "Passaporte FC",
                "source_csv": "daily_passport_fc_games.csv",
                "q_en": f"Passport FC Unicorn: Only {pool_size} verified {nation} {'player appears' if pool_size == 1 else 'players appear'} in {club}'s club passport. Who?",
                "a_en": f"{', '.join(valids)} ({nation} — {club}).",
                "q_es": f"Unicornio de Pasaporte FC: Solo {pool_size} {'futbolista verificado' if pool_size == 1 else 'futbolistas verificados'} de {nation_es} figura en el historial de {club}. ¿Quién es?",
                "a_es": f"{', '.join(valids)} ({nation_es} — {club}).",
                "q_pt": f"Unicórnio do Passaporte FC: Apenas {pool_size} {'jogador verificado' if pool_size == 1 else 'jogadores verificados'} de {nation_pt} aparece no histórico do {club}. Quem é?",
                "a_pt": f"{', '.join(valids)} ({nation_pt} — {club}).",
            }
        )

    # ── 12. HARD: 5 Inverse Trivia / Anyone But (daily_anyone_but_games.csv) ──
    ab_added = 0
    ab_used_days = set()
    for r in anyone_but_rows:
        if ab_added >= 5:
            break
        gday = int(r.get("game_day", 0))
        if gday in excl_days["anyone_but"] or gday in ab_used_days:
            continue
        excl_player = r.get("excluded_player", "").strip()
        label = r.get("table_label", "").strip()
        ans = json.loads(r.get("answers", "[]"))
        if len(ans) < 3 or not excl_player or not label:
            continue
        if _has_overlap([excl_player] + ans, excl_ents):
            continue
        ab_used_days.add(gday)
        ab_added += 1
        sample = ", ".join(ans[:5])
        label_es = localize_anyone_but_label_es(label)
        label_pt = localize_anyone_but_label_pt(label)
        hard.append(
            {
                "difficulty": "hard",
                "topic_en": "Inverse Trivia",
                "topic_es": "Trivia Inversa",
                "topic_pt": "Trivia Inversa",
                "mode_id": "anyone_but",
                "mode_en": "Anyone But",
                "mode_es": "Cualquiera Menos",
                "mode_pt": "Qualquer Um Menos",
                "source_csv": "daily_anyone_but_games.csv",
                "q_en": f"Anyone But {excl_player}: Without naming {excl_player}, who else matches '{label}'?",
                "a_en": f"Verified alternatives ({len(ans)} total) include {sample}.",
                "q_es": f"Cualquiera Menos {excl_player}: Sin nombrar a {excl_player}, ¿qué otros futbolistas cumplen '{label_es}'?",
                "a_es": f"Entre las {len(ans)} alternativas verificadas destacan {sample}.",
                "q_pt": f"Qualquer Um Menos {excl_player}: Sem citar {excl_player}, quais outros jogadores atendem a '{label_pt}'?",
                "a_pt": f"Entre as {len(ans)} alternativas verificadas destacam-se {sample}.",
            }
        )

    # ── 13. HARD: 4 Deep Teammates (daily_played_with_games.csv, step 1 = 20th Most Frequent) ──
    pw_hard_added = 0
    for r in played_with_rows:
        if pw_hard_added >= 4:
            break
        gday = int(r.get("game_day", 0))
        if gday in excl_days["played_with"] or gday in pw_used_days:
            continue
        if int(r.get("step_number", 0)) != 1:
            continue
        mystery = r.get("mystery_player", "").strip()
        mate = r.get("teammate_name", "").strip()
        apps = int(r.get("appearances_together", 0) or 0)
        clubs = json.loads(r.get("shared_clubs", "[]"))
        if not mystery or not mate or apps < 30 or _has_overlap([mystery, mate, *clubs], excl_ents):
            continue
        pw_used_days.add(gday)
        pw_hard_added += 1
        clubs_str = ", ".join(clubs) if clubs else "top European competitions"
        clubs_str_es = ", ".join(clubs) if clubs else "grandes competiciones europeas"
        clubs_str_pt = ", ".join(clubs) if clubs else "grandes competições europeias"
        mate_nat = r.get("teammate_nationality", "")
        mate_pos = r.get("teammate_position", "")
        mate_nat_es = translate_nationality_es(mate_nat)
        mate_pos_es = translate_position_es(mate_pos)
        mate_nat_pt = translate_nationality_pt(mate_nat)
        mate_pos_pt = translate_position_pt(mate_pos)
        hard.append(
            {
                "difficulty": "hard",
                "topic_en": "Deep Teammate Links",
                "topic_es": "Compañeros Ocultos",
                "topic_pt": "Companheiros Profundos",
                "mode_id": "played_with",
                "mode_en": "Played With",
                "mode_es": "Jugó Con",
                "mode_pt": "Jogou Com",
                "source_csv": "daily_played_with_games.csv",
                "q_en": f"Which footballer is {mystery}'s 20th most frequent career teammate with {apps} competitive matches shared at {clubs_str}?",
                "a_en": f"{mate} ({mate_nat}, {mate_pos}) shared {apps} official matches with {mystery} at {clubs_str}.",
                "q_es": f"¿Qué futbolista es el 20.º compañero más frecuente de {mystery} con {apps} partidos oficiales juntos en {clubs_str_es}?",
                "a_es": f"{mate} ({mate_nat_es}, {mate_pos_es}) compartió {apps} partidos oficiales con {mystery} en {clubs_str_es}.",
                "q_pt": f"Qual jogador é o 20.º companheiro mais frequente de {mystery}, com {apps} jogos oficiais juntos em {clubs_str_pt}?",
                "a_pt": f"{mate} ({mate_nat_pt}, {mate_pos_pt}) dividiu {apps} jogos oficiais com {mystery} em {clubs_str_pt}.",
            }
        )

    # ── 14. HARD: 4 Top-10 Scoring Runners-Up (daily_scorers_games.csv) ──
    sc_hard_added = 0
    for gday in sorted(scorers_by_day.keys()):
        if sc_hard_added >= 4:
            break
        if gday in scorer_days_used:
            continue
        rows = sorted(
            scorers_by_day[gday],
            key=lambda x: (-int(x.get("goals", 0) or 0), x.get("player_name", "")),
        )
        if len(rows) < 5:
            continue
        pick = rows[3]  # 4th place scorer
        target = pick.get("selected_target", "").strip()
        player = pick.get("player_name", "").strip()
        club = pick.get("club_name", "").strip()
        goals = int(pick.get("goals", 0) or 0)
        apps = int(pick.get("appearances", 0) or 0)
        nation = pick.get("nationality", "").strip()
        if not target or not player or _has_overlap([target, player], excl_ents):
            continue
        scorer_days_used.add(gday)
        sc_hard_added += 1
        nation_es = translate_nationality_es(nation)
        nation_pt = translate_nationality_pt(nation)
        hard.append(
            {
                "difficulty": "hard",
                "topic_en": "Deep Golden Boot Tables",
                "topic_es": "Tablas de Goleadores",
                "topic_pt": "Tabelas de Artilheiros",
                "mode_id": "top_scorers",
                "mode_en": "Top Scorers",
                "mode_es": "Máximos Goleadores",
                "mode_pt": "Artilheiros",
                "source_csv": "daily_scorers_games.csv",
                "q_en": f"In {target}, which {nation} player scored {goals} goals in {apps} appearances for {club} to finish inside the top 10?",
                "a_en": f"{player} netted {goals} goals in {apps} appearances for {club} in {target} (Transfermarkt verified).",
                "q_es": f"En {target}, ¿qué futbolista de {nation_es} anotó {goals} goles en {apps} partidos con {club} dentro del top 10?",
                "a_es": f"{player} marcó {goals} goles en {apps} partidos para {club} en {target} (verificado en Transfermarkt).",
                "q_pt": f"Em {target}, qual jogador de {nation_pt} marcou {goals} gols em {apps} jogos pelo {club} dentro do top 10?",
                "a_pt": f"{player} marcou {goals} gols em {apps} jogos pelo {club} em {target} (verificado no Transfermarkt).",
            }
        )

    # ── 15. HARD: 4 Historic Lineup Deep Dives (daily_linem_up_games.csv) ──
    linem_hard_added = 0
    for r in linem_rows:
        if linem_hard_added >= 4:
            break
        gday = int(r.get("game_day", 0))
        if gday in excl_days["linem_up"] or gday in linem_used_days:
            continue
        clash = r.get("clash_name", "").strip()
        gid_str = str(r.get("game_id", "")).strip()
        home_hidden = json.loads(r.get("home_hidden_players", "[]"))
        away_hidden = json.loads(r.get("away_hidden_players", "[]"))
        if _has_overlap([clash, gid_str] + home_hidden + away_hidden, excl_ents):
            continue
        linem_used_days.add(gday)
        linem_hard_added += 1
        hclub = r.get("home_club_name", "")
        aclub = r.get("away_club_name", "")
        hform = r.get("home_club_formation", "")
        aform = r.get("away_club_formation", "")
        hform_es = translate_formation_es(hform)
        aform_es = translate_formation_es(aform)
        hform_pt = translate_formation_pt(hform)
        aform_pt = translate_formation_pt(aform)
        mdate = r.get("date", "")
        ref = r.get("referee", "")
        hard.append(
            {
                "difficulty": "hard",
                "topic_en": "Tactical Starting XIs",
                "topic_es": "Onces Iniciales Históricos",
                "topic_pt": "Escalações Táticas Históricas",
                "mode_id": "linem_up",
                "mode_en": linem_name_en,
                "mode_es": linem_name_es,
                "mode_pt": linem_name_pt,
                "source_csv": "daily_linem_up_games.csv",
                "q_en": f"Tactical Lineup Check: In {clash} on {mdate} (referee: {ref}), which 6 starters are hidden across {hclub}'s {hform} and {aclub}'s {aform}?",
                "a_en": f"{hclub} ({hform}): {', '.join(home_hidden)}. {aclub} ({aform}): {', '.join(away_hidden)}.",
                "q_es": f"Reto Táctico de Onces: En {clash} del {mdate} (árbitro: {ref}), ¿qué 6 titulares aparecen ocultos en el {hform_es} de {hclub} y el {aform_es} de {aclub}?",
                "a_es": f"{hclub} ({hform_es}): {', '.join(home_hidden)}. {aclub} ({aform_es}): {', '.join(away_hidden)}.",
                "q_pt": f"Desafio Tático de Escalação: Em {clash} de {mdate} (árbitro: {ref}), quais 6 titulares estão ocultos no {hform_pt} do {hclub} e no {aform_pt} do {aclub}?",
                "a_pt": f"{hclub} ({hform_pt}): {', '.join(home_hidden)}. {aclub} ({aform_pt}): {', '.join(away_hidden)}.",
            }
        )

    # Strict full-text guard: ensure ZERO day_offset=0 target entities appear in any Q or A text
    def _is_card_clean(item):
        return not _has_overlap(
            [
                item["q_en"],
                item["a_en"],
                item["q_es"],
                item["a_es"],
                item.get("q_pt", ""),
                item.get("a_pt", ""),
            ],
            excl_ents,
        )

    easy = [q for q in easy if _is_card_clean(q)]
    medium = [q for q in medium if _is_card_clean(q)]
    hard = [q for q in hard if _is_card_clean(q)]

    # Deterministic backfill so Easy, Medium, and Hard always reach 22 questions each (66 total)
    # even on days when smaller CSVs (like 46-row linem_up) overlap heavily with day_offset=0.
    for gday, club, player, from_club, fee, year, _rows in club_records:
        if len(easy) >= 22:
            break
        if _norm(club) in used_subjects or _norm(player) in used_subjects:
            continue
        card = {
            "difficulty": "easy",
            "topic_en": "Record Transfers",
            "topic_es": "Fichajes Récord",
            "topic_pt": "Transferências Recordes",
            "mode_id": "top_transfers",
            "mode_en": "Top Transfers",
            "mode_es": "Top Fichajes",
            "mode_pt": "Top Transferências",
            "source_csv": "daily_transfer_games.csv",
            "q_en": f"Who is the most expensive permanent signing in {club}'s tracked Transfermarkt leaderboard?",
            "a_en": f"{player} holds {club}'s top tracked permanent transfer fee at {_format_fee(fee)}, arriving from {from_club} in {year} (Transfermarkt non-loan records updated to June 2026).",
            "q_es": f"¿Quién es el fichaje permanente más caro de {club} en el ranking verificado de Transfermarkt?",
            "a_es": f"{player} lidera los fichajes permanentes registrados de {club} con {_format_fee_es(fee)}, procedente de {from_club} en {year} (registros de Transfermarkt sin cesiones actualizados a junio de 2026).",
            "q_pt": f"Quem é a contratação definitiva mais cara do {club} no ranking verificado do Transfermarkt?",
            "a_pt": f"{player} lidera as transferências definitivas registradas do {club} com {_format_fee_pt(fee)}, vindo do {from_club} em {year} (registros do Transfermarkt sem empréstimos atualizados até junho de 2026).",
        }
        if _is_card_clean(card):
            used_subjects.add(_norm(club))
            used_subjects.add(_norm(player))
            easy.append(card)

    for gday in sorted(dest_by_day.keys()):
        if len(medium) >= 22:
            break
        rows = dest_by_day[gday]
        player = rows[0].get("player_name", "").strip()
        if not player or _norm(player) in used_subjects:
            continue
        best = max(rows, key=lambda x: float(x.get("transfer_fee", 0) or 0))
        fee = float(best.get("transfer_fee", 0) or 0)
        from_club = best.get("from_club_name", "").strip()
        to_club = best.get("to_club_name", "").strip()
        season = best.get("transfer_season", "").strip()
        if fee < 5_000_000 or not from_club or not to_club:
            continue
        card = {
            "difficulty": "medium",
            "topic_en": "Career Paths",
            "topic_es": "Trayectorias",
            "topic_pt": "Trajetórias de Carreira",
            "mode_id": "transfer_destination",
            "mode_en": "Transfer Destination",
            "mode_es": "Destino de Fichaje",
            "mode_pt": "Destino da Transferência",
            "source_csv": "daily_destination_games.csv",
            "q_en": f"During the {season} season, which club signed {player} from {from_club}?",
            "a_en": f"{to_club} signed {player} from {from_club} in {season} for {_format_fee(fee)} (verified Transfermarkt career history).",
            "q_es": f"Durante la temporada {season}, ¿qué club fichó a {player} procedente de {from_club}?",
            "a_es": f"{to_club} fichó a {player} procedente de {from_club} en la {season} por {_format_fee_es(fee)} (historial verificado de Transfermarkt).",
            "q_pt": f"Durante a temporada {season}, qual clube contratou {player} junto ao {from_club}?",
            "a_pt": f"{to_club} contratou {player} do {from_club} em {season} por {_format_fee_pt(fee)} (histórico verificado do Transfermarkt).",
        }
        if _is_card_clean(card):
            used_subjects.add(_norm(player))
            medium.append(card)

    for gday in sorted(scorers_by_day.keys()):
        if len(hard) >= 22:
            break
        if gday in scorer_days_used:
            continue
        rows = sorted(
            scorers_by_day[gday],
            key=lambda x: (-int(x.get("goals", 0) or 0), x.get("player_name", "")),
        )
        if len(rows) < 6:
            continue
        pick = rows[4]
        target = pick.get("selected_target", "").strip()
        player = pick.get("player_name", "").strip()
        club = pick.get("club_name", "").strip()
        goals = int(pick.get("goals", 0) or 0)
        apps = int(pick.get("appearances", 0) or 0)
        nation = pick.get("nationality", "").strip()
        if not target or not player:
            continue
        nation_es = translate_nationality_es(nation)
        nation_pt = translate_nationality_pt(nation)
        card = {
            "difficulty": "hard",
            "topic_en": "Deep Golden Boot Tables",
            "topic_es": "Tablas de Goleadores",
            "topic_pt": "Tabelas de Artilheiros",
            "mode_id": "top_scorers",
            "mode_en": "Top Scorers",
            "mode_es": "Máximos Goleadores",
            "mode_pt": "Artilheiros",
            "source_csv": "daily_scorers_games.csv",
            "q_en": f"In {target}, which {nation} player scored {goals} goals in {apps} appearances for {club} to finish inside the top 10?",
            "a_en": f"{player} netted {goals} goals in {apps} appearances for {club} in {target} (Transfermarkt verified).",
            "q_es": f"En {target}, ¿qué futbolista de {nation_es} anotó {goals} goles en {apps} partidos con {club} dentro del top 10?",
            "a_es": f"{player} marcó {goals} goles en {apps} partidos para {club} en {target} (verificado en Transfermarkt).",
            "q_pt": f"Em {target}, qual jogador de {nation_pt} marcou {goals} gols em {apps} jogos pelo {club} dentro do top 10?",
            "a_pt": f"{player} marcou {goals} gols em {apps} jogos pelo {club} em {target} (verificado no Transfermarkt).",
        }
        if _is_card_clean(card):
            scorer_days_used.add(gday)
            hard.append(card)

    # --- More or Less (Career Stats Comparison) — 3 curated medium cards ---
    from more_or_less_generator import STAT_META_BY_KEY, generate_more_or_less_puzzle

    mol_added = 0
    for gday in range(101, 200):
        if mol_added >= 3:
            break
        if gday in excl_days.get("more_or_less", set()):
            continue
        puzzle = generate_more_or_less_puzzle(gday)
        chain = puzzle.get("chain") or []
        if len(chain) < 2:
            continue
        a, b = chain[0], chain[1]
        a_name = a.get("name", "").strip()
        b_name = b.get("name", "").strip()
        if not a_name or not b_name:
            continue
        if _norm(a_name) in used_subjects or _norm(b_name) in used_subjects:
            continue
        a_key = a.get("stat_key", "")
        b_key = b.get("stat_key", "")
        a_meta = STAT_META_BY_KEY.get(a_key, ("", "", a_key, a_key))
        b_meta = STAT_META_BY_KEY.get(b_key, ("", "", b_key, b_key))
        a_lbl_en = a_meta[2]
        b_lbl_en = b_meta[2]
        a_lbl_es = a_meta[3]
        b_lbl_es = b_meta[3]
        a_val = int(a.get("stat_value", 0))
        b_val = int(b.get("stat_value", 0))
        if a_val == b_val:
            continue
        more_en = "More" if b_val > a_val else "Less"
        more_es = "Más" if b_val > a_val else "Menos"
        more_pt = "Mais" if b_val > a_val else "Menos"
        a_lbl_pt = a_lbl_es
        b_lbl_pt = b_lbl_es
        card = {
            "difficulty": "medium",
            "topic_en": "Career Stats Showdown",
            "topic_es": "Duelo de Estadísticas",
            "topic_pt": "Duelo de Estatísticas",
            "mode_id": "more_or_less",
            "mode_en": "More or Less",
            "mode_es": "Más o Menos",
            "mode_pt": "Mais ou Menos",
            "source_csv": "data/player_career_stats_summary.json",
            "q_en": f"Does {b_name} have MORE or LESS {b_lbl_en.lower()} than {a_name}'s {a_val} {a_lbl_en.lower()}?",
            "a_en": f"{more_en}: {b_name} has {b_val} {b_lbl_en.lower()} compared to {a_name}'s {a_val} {a_lbl_en.lower()} (Transfermarkt verified).",
            "q_es": f"¿Tiene {b_name} MÁS o MENOS {b_lbl_es.lower()} que los {a_val} {a_lbl_es.lower()} de {a_name}?",
            "a_es": f"{more_es}: {b_name} registra {b_val} {b_lbl_es.lower()} frente a los {a_val} {a_lbl_es.lower()} de {a_name} (verificado en Transfermarkt).",
            "q_pt": f"{b_name} tem MAIS ou MENOS {b_lbl_pt.lower()} do que os {a_val} {a_lbl_pt.lower()} de {a_name}?",
            "a_pt": f"{more_pt}: {b_name} registra {b_val} {b_lbl_pt.lower()} contra {a_val} {a_lbl_pt.lower()} de {a_name} (verificado no Transfermarkt).",
        }
        if _is_card_clean(card):
            used_subjects.add(_norm(a_name))
            used_subjects.add(_norm(b_name))
            medium.append(card)
            mol_added += 1

    # --- Career Flight (Flight Map Geography) — 3 curated medium cards ---
    import fetch_daily

    cf_added = 0
    for gday in range(101, 220):
        if cf_added >= 3:
            break
        if gday in excl_days.get("career_flight", set()):
            continue
        if gday in excl_days.get("transfer_destination", set()):
            continue
        loaded = fetch_daily.load_career_flight(gday)
        puzzle = loaded[0] if isinstance(loaded, tuple) else loaded
        if not isinstance(puzzle, dict) or not puzzle.get("legs"):
            continue
        pname = (puzzle.get("player_name") or "").strip()
        if not pname or _norm(pname) in used_subjects:
            continue
        legs = puzzle.get("legs") or []
        origin_loc = puzzle.get("origin_loc") or {}
        origin_city = origin_loc.get("city") or puzzle.get("origin_club", "")
        dest_loc = (legs[-1].get("to_loc") or {}) if legs else {}
        dest_city = dest_loc.get("city") or legs[-1].get("to_club", "")
        total_km = int(puzzle.get("total_distance_km") or 0)
        if not origin_city or not dest_city or total_km <= 0:
            continue
        route_cities = [origin_city] + [
            (leg.get("to_loc") or {}).get("city") or leg.get("to_club", "") for leg in legs
        ]
        route_str = " → ".join(c for c in route_cities if c)
        card = {
            "difficulty": "medium",
            "topic_en": "Career Flight Route",
            "topic_es": "Ruta de Vuelo",
            "topic_pt": "Rota de Voo",
            "mode_id": "career_flight",
            "mode_en": "Career Flight",
            "mode_es": "Vuelo de Carrera",
            "mode_pt": "Voo de Carreira",
            "source_csv": "daily_destination_games.csv",
            "q_en": f"Which footballer flew {total_km:,} km across {len(legs)} transfer legs along the route {route_str}?",
            "a_en": f"{pname} completed the {len(legs)}-leg transfer route ({route_str}) totaling {total_km:,} km (Transfermarkt verified).",
            "q_es": f"¿Qué futbolista recorrió {total_km:,} km en {len(legs)} tramos de traspaso siguiendo la ruta {route_str}?",
            "a_es": f"{pname} completó la ruta de {len(legs)} tramos ({route_str}) con un total de {total_km:,} km (verificado en Transfermarkt).",
            "q_pt": f"Qual jogador percorreu {total_km:,} km em {len(legs)} trechos de transferência seguindo a rota {route_str}?",
            "a_pt": f"{pname} completou a rota de {len(legs)} trechos ({route_str}) somando {total_km:,} km (verificado no Transfermarkt).",
        }
        if _is_card_clean(card):
            used_subjects.add(_norm(pname))
            medium.append(card)
            cf_added += 1

    # --- Footy Grid (3x3 Intersection Matrix) — 3 curated medium cards ---
    fg_csv_path = os.path.join(root_dir, "daily_footy_grid_games.csv")
    fg_rows = _read_csv("daily_footy_grid_games.csv") if os.path.isfile(fg_csv_path) else []
    fg_added = 0
    for row in fg_rows:
        if fg_added >= 3:
            break
        try:
            gday = int(row.get("game_day", 0))
        except (TypeError, ValueError):
            continue
        if gday <= 100 or gday in excl_days.get("footy_grid", set()):
            continue
        try:
            rows_meta = json.loads(row.get("rows_json", "[]"))
            cols_meta = json.loads(row.get("cols_json", "[]"))
            cells_meta = json.loads(row.get("cells_json", "[]"))
        except (TypeError, ValueError):
            continue
        if len(rows_meta) < 3 or len(cols_meta) < 3 or not cells_meta:
            continue
        chosen = None
        for cell in cells_meta:
            r_idx = int(cell.get("r", 0))
            c_idx = int(cell.get("c", 0))
            top_players = cell.get("top_players") or []
            if not top_players or r_idx >= len(rows_meta) or c_idx >= len(cols_meta):
                continue
            r_en = str(rows_meta[r_idx].get("label_en", "")).strip()
            c_en = str(cols_meta[c_idx].get("label_en", "")).strip()
            r_es = str(rows_meta[r_idx].get("label_es", r_en)).strip()
            c_es = str(cols_meta[c_idx].get("label_es", c_en)).strip()
            pair_key = _norm(f"{r_en} {c_en}")
            if not r_en or not c_en or pair_key in used_subjects:
                continue
            if any(_norm(p) in used_subjects for p in top_players[:3]):
                continue
            chosen = (
                r_en,
                c_en,
                r_es,
                c_es,
                top_players[:3],
                int(cell.get("total", len(top_players))),
                pair_key,
            )
            break
        if not chosen:
            continue
        r_en, c_en, r_es, c_es, samples, total_cnt, pair_key = chosen
        examples = ", ".join(samples)
        r_pt = translate_nationality_pt(r_en)
        c_pt = translate_nationality_pt(c_en)
        card = {
            "difficulty": "medium",
            "topic_en": "3x3 Grid Intersections",
            "topic_es": "Intersecciones 3x3",
            "topic_pt": "Interseções 3x3",
            "mode_id": "footy_grid",
            "mode_en": "Footy Grid",
            "mode_es": "Cuadrícula Fútbol",
            "mode_pt": "Grade de Futebol",
            "source_csv": "daily_footy_grid_games.csv",
            "q_en": f"Which verified footballers satisfy BOTH {r_en} AND {c_en} in a 3x3 Footy Grid square?",
            "a_en": f"Verified matches include {examples} ({total_cnt} total verified players in the Transfermarkt database).",
            "q_es": f"¿Qué futbolistas verificados cumplen a la vez {r_es} y {c_es} en una casilla de Cuadrícula Fútbol 3x3?",
            "a_es": f"Entre las coincidencias verificadas figuran {examples} ({total_cnt} jugadores verificados en la base de Transfermarkt).",
            "q_pt": f"Quais jogadores verificados atendem ao mesmo tempo {r_pt} e {c_pt} em uma casa da Grade de Futebol 3x3?",
            "a_pt": f"Entre as correspondências verificadas estão {examples} ({total_cnt} jogadores verificados na base do Transfermarkt).",
        }
        if _is_card_clean(card):
            used_subjects.add(pair_key)
            for p in samples:
                used_subjects.add(_norm(p))
            medium.append(card)
            fg_added += 1

    return {"easy": easy, "medium": medium, "hard": hard}


def _summarize_yesterday_mode(gid, gd, is_es=False, compact=False, lang=None):
    """Returns (prompt_summary, answer_bullets_list) for a single mode's archived puzzle."""
    resolved_lang = lang if lang is not None else ("es" if is_es else "en")
    is_es = resolved_lang == "es"
    is_pt = resolved_lang == "pt"

    def _fmt_fee(val):
        if is_pt:
            return _format_fee_pt(val)
        if is_es:
            return _format_fee_es(val)
        return _format_fee(val)

    def _tr_nat(val):
        if is_pt:
            return translate_nationality_pt(val)
        if is_es:
            return translate_nationality_es(val)
        return val

    def _tr_pos(val):
        if is_pt:
            return translate_position_pt(val)
        if is_es:
            return translate_position_es(val)
        return val

    if gid == "top_transfers":
        target = gd.get("name", "")
        target_display = _tr_nat(target)
        if is_pt:
            prompt = f"Top 10 contratações recordes de {target_display}"
        elif is_es:
            prompt = f"Top 10 fichajes récord de {target_display}"
        else:
            prompt = f"Top 10 record signings for {target}"
        target_norm = _norm(target)
        bullets = []
        for idx, t in enumerate(gd.get("transfers", []), start=1):
            fee = _fmt_fee(t.get("transfer_fee"))
            yr = _year_from_date(t.get("transfer_date"))
            from_club = t.get("from_club_name", "")
            to_club = t.get("to_club_name", "")
            if compact and target_norm and _norm(to_club) == target_norm:
                route = from_club
            else:
                route = f"{from_club} → {to_club}"
            bullets.append(f"#{idx} {t.get('player_name', '')} — {route} ({fee}, {yr})")
        return prompt, bullets

    if gid == "transfer_destination":
        player = gd.get("player_name", "")
        nat = gd.get("nationality", "")
        pos = gd.get("position", "")
        nat_display = _tr_nat(nat)
        pos_display = _tr_pos(pos)
        if is_pt:
            prompt = f"Trajetória reversa de {player} ({nat_display}, {pos_display})"
        elif is_es:
            prompt = f"Trayectoria inversa de {player} ({nat_display}, {pos_display})"
        else:
            prompt = f"Reverse career path of {player} ({nat}, {pos})"
        bullets = []
        for idx, t in enumerate(gd.get("transfers", []), start=1):
            yr = _year_from_date(t.get("transfer_date"))
            fee = _fmt_fee(t.get("transfer_fee"))
            bullets.append(
                f"{idx}. {t.get('from_club_name', '')} → {t.get('to_club_name', '')} ({yr}, {fee})"
            )
        return prompt, bullets

    if gid == "top_scorers":
        target = gd.get("name", "")
        if is_pt:
            prompt = f"Top 10 artilheiros de {target}"
        elif is_es:
            prompt = f"Top 10 goleadores de {target}"
        else:
            prompt = f"Top 10 single-season scorers in {target}"
        target_norm = _norm(target)
        bullets = []
        for idx, s in enumerate(gd.get("scorers", []), start=1):
            g_lbl = "gols" if is_pt else ("goles" if is_es else "goals")
            a_lbl = "jogos" if is_pt else ("partidos" if is_es else "apps")
            club_name = s.get("club_name", "")
            club_part = (
                ""
                if (compact and club_name and _norm(club_name) in target_norm)
                else f" ({club_name})"
            )
            bullets.append(
                f"#{idx} {s.get('player_name', '')}{club_part} — {s.get('goals', 0)} {g_lbl} / {s.get('appearances', 0)} {a_lbl}"
            )
        return prompt, bullets

    if gid == "club_connect":
        club = gd.get("club", "")
        players = gd.get("players", [])
        if is_pt:
            prompt = "5 contratações unidas por um clube misterioso"
            header = f"Clube misterioso: {club}"
        elif is_es:
            prompt = "5 futbolistas fichados por un mismo club misterioso"
            header = f"Club misterioso: {club}"
        else:
            prompt = "5 signings united by one mystery buying club"
            header = f"Mystery Club: {club}"
        bullets = [header]
        for idx, p in enumerate(players, start=1):
            fee = _fmt_fee(p.get("transfer_fee"))
            yr = _year_from_date(p.get("transfer_date"))
            bullets.append(
                f"#{idx} {p.get('player_name', '')} ({p.get('from_club_name', '')}, {fee}, {yr})"
            )
        return prompt, bullets

    if gid == "player_chain":
        target = gd.get("target_player", "")
        nat = gd.get("target_nationality", "")
        pos = gd.get("target_position", "")
        nat_display = _tr_nat(nat)
        pos_display = _tr_pos(pos)
        steps = gd.get("steps", [])
        clubs = [s.get("club", "") for s in steps if s.get("club")]
        clubs_display = [_tr_nat(c) for c in clubs] if (is_es or is_pt) else clubs
        if is_pt:
            prompt = f"Cadeia de {len(steps)} clubes até o Jogador Misterioso"
            bullets = [
                f"Jogador Misterioso: {target} ({nat_display}, {pos_display})",
                f"Cadeia de clubes: {' → '.join(clubs_display)}",
            ]
        elif is_es:
            prompt = f"Cadena de {len(steps)} clubes hacia el Jugador Misterioso"
            bullets = [
                f"Jugador Misterioso: {target} ({nat_display}, {pos_display})",
                f"Cadena de clubes: {' → '.join(clubs_display)}",
            ]
        else:
            prompt = f"{len(steps)}-step expanding club chain to the Mystery Player"
            bullets = [
                f"Mystery Player: {target} ({nat}, {pos})",
                f"Club Chain: {' → '.join(clubs)}",
            ]
        return prompt, bullets

    if gid == "played_with":
        mystery = gd.get("mystery_player", "")
        nat = gd.get("mystery_nationality", "")
        pos = gd.get("mystery_position", "")
        nat_display = _tr_nat(nat)
        pos_display = _tr_pos(pos)
        if is_pt:
            prompt = "5 companheiros revelados do 20.º ao #1 em jogos juntos"
            bullets = [f"Jogador Misterioso: {mystery} ({nat_display}, {pos_display})"]
        elif is_es:
            prompt = "5 compañeros revelados del 20.º al #1 en partidos juntos"
            bullets = [f"Jugador Misterioso: {mystery} ({nat_display}, {pos_display})"]
        else:
            prompt = "5 teammates revealed from 20th to #1 most shared matches"
            bullets = [f"Mystery Player: {mystery} ({nat}, {pos})"]
        for s in gd.get("steps", []):
            tier = s.get("clue_tier", "")
            tier_display = (
                translate_clue_tier_pt(tier)
                if is_pt
                else (translate_clue_tier_es(tier) if is_es else tier)
            )
            mate = s.get("teammate_name", "")
            apps = s.get("appearances_together", 0)
            lbl = "jogos juntos" if is_pt else ("partidos juntos" if is_es else "shared matches")
            bullets.append(f"{tier_display}: {mate} ({apps} {lbl})")
        return prompt, bullets

    if gid == "passport_fc":
        club = gd.get("club", "")
        if is_pt:
            prompt = f"4 carimbos progressivos de nacionalidade para {club}"
        elif is_es:
            prompt = f"4 sellos progresivos de nacionalidad para {club}"
        else:
            prompt = f"4 progressive nationality stamps for {club}"
        bullets = []
        for s in gd.get("steps", []):
            diff = s.get("difficulty", "")
            nation = s.get("nationality", "")
            pool = s.get("pool_size", 0)
            samples = s.get("sample_players") or s.get("valid_players", [])[:3]
            if is_pt:
                diff_pt = translate_passport_tier_pt(diff)
                nation_pt = translate_nationality_pt(nation)
                bullets.append(
                    f"Nível {s.get('step_number', '')} ({diff_pt}) — {nation_pt} ({pool}): {', '.join(samples[:3])}"
                )
            elif is_es:
                diff_es = translate_passport_tier_es(diff)
                nation_es = translate_nationality_es(nation)
                bullets.append(
                    f"Nivel {s.get('step_number', '')} ({diff_es}) — {nation_es} ({pool}): {', '.join(samples[:3])}"
                )
            else:
                bullets.append(
                    f"Tier {s.get('step_number', '')} ({diff}) — {nation} ({pool}): {', '.join(samples[:3])}"
                )
        return prompt, bullets

    if gid == "this_and_that":
        if is_pt:
            sa = gd.get("statement_a_pt") or gd.get("statement_a", "")
            sb = gd.get("statement_b_pt") or gd.get("statement_b", "")
        elif is_es:
            sa = gd.get("statement_a_es") or gd.get("statement_a", "")
            sb = gd.get("statement_b_es") or gd.get("statement_b", "")
        else:
            sa = gd.get("statement_a", "")
            sb = gd.get("statement_b", "")
        ans = gd.get("answer_names", [])
        prompt = f"{sa} + {sb}"
        if is_pt:
            bullets = [f"Todas as respostas verificadas ({len(ans)}): {', '.join(ans)}"]
        elif is_es:
            bullets = [f"Total de respuestas verificadas ({len(ans)}): {', '.join(ans)}"]
        else:
            bullets = [f"All verified matches ({len(ans)}): {', '.join(ans)}"]
        return prompt, bullets

    if gid == "anyone_but":
        excl = gd.get("excluded_player", "")
        if is_pt:
            prompt = f"Trivia reversa: qualquer um menos {excl}"
        elif is_es:
            prompt = f"Trivia inversa: cualquiera menos {excl}"
        else:
            prompt = f"Inverse trivia: anyone except {excl}"
        bullets = []
        for t in gd.get("tables", []):
            lbl = t.get("label", "")
            lbl_display = (
                localize_anyone_but_label_pt(lbl)
                if is_pt
                else (localize_anyone_but_label_es(lbl) if is_es else lbl)
            )
            ans = t.get("answers", [])
            bullets.append(
                f"{lbl_display} ({len(ans)}): {', '.join(ans[:6])}" + ("…" if len(ans) > 6 else "")
            )
        return prompt, bullets

    if gid == "linem_up":
        clash = gd.get("clash_name", "")
        mdate = gd.get("date", "")
        stadium = gd.get("stadium", "")
        hclub = gd.get("home_club_name", "")
        aclub = gd.get("away_club_name", "")
        hscore = gd.get("home_club_score", 0)
        ascore = gd.get("away_club_score", 0)
        hform = gd.get("home_club_formation", "")
        aform = gd.get("away_club_formation", "")
        if is_pt:
            hform_display = translate_formation_pt(hform)
            aform_display = translate_formation_pt(aform)
            score_line = f"Placar final: {hclub} {hscore}–{ascore} {aclub}"
        elif is_es:
            hform_display = translate_formation_es(hform)
            aform_display = translate_formation_es(aform)
            score_line = f"Marcador final: {hclub} {hscore}–{ascore} {aclub}"
        else:
            hform_display = hform
            aform_display = aform
            score_line = f"Final Score: {hclub} {hscore}–{ascore} {aclub}"
        prompt = f"{clash} ({mdate}, {stadium})"
        bullets = [
            score_line,
            f"{hclub} ({hform_display}): {', '.join(gd.get('home_hidden_players', []))}",
            f"{aclub} ({aform_display}): {', '.join(gd.get('away_hidden_players', []))}",
        ]
        return prompt, bullets

    if gid == "teammates":
        main = gd.get("main_player") or {}
        main_name = main.get("name", "")
        nat = main.get("nationality", "")
        pos = main.get("position", "")
        nat_display = _tr_nat(nat)
        pos_display = _tr_pos(pos)
        mates = gd.get("teammates") or []
        if is_pt:
            prompt = f"10 companheiros em formato retrato ao lado de {main_name} ({nat_display}, {pos_display})"
        elif is_es:
            prompt = f"10 compañeros en formato retrato junto a {main_name} ({nat_display}, {pos_display})"
        else:
            prompt = f"10 portrait-round teammates who played alongside {main_name} ({nat}, {pos})"
        bullets = []
        for idx, m in enumerate(mates, start=1):
            clubs = ", ".join(m.get("shared_clubs") or [])
            matches = m.get("matches_together", 0)
            lbl = "jogos juntos" if is_pt else ("partidos juntos" if is_es else "shared matches")
            club_part = f" — {clubs}" if clubs else ""
            bullets.append(f"#{idx} {m.get('name', '')}{club_part} ({matches} {lbl})")
        return prompt, bullets

    if gid == "more_or_less":
        from more_or_less_generator import STAT_META_BY_KEY

        chain = gd.get("chain") or []
        total_rounds = int(gd.get("total_rounds") or max(0, len(chain) - 1))
        if is_pt:
            prompt = f"Sequência de {total_rounds} comparações de estatísticas verificadas"
        elif is_es:
            prompt = (
                f"Cadena deslizante de {total_rounds} comparaciones de estadísticas verificadas"
            )
        else:
            prompt = f"{total_rounds}-round sliding chain of verified career football stats"

        def _stat_lbl(stat_key):
            meta = STAT_META_BY_KEY.get(stat_key, ("", "", stat_key, stat_key))
            if is_pt:
                return _MOL_STAT_LABELS_PT.get(stat_key, meta[2])
            if is_es:
                return meta[3]
            return meta[2]

        bullets = []
        round_count = min(total_rounds, max(0, len(chain) - 1))
        if compact and round_count > 0:
            start_item = chain[0]
            start_lbl = _stat_lbl(start_item.get("stat_key", ""))
            base_lbl = "Base" if (is_es or is_pt) else "Start"
            bullets.append(
                f"{base_lbl}: {start_item.get('name', '')} ({start_lbl}: {start_item.get('stat_value', 0)})"
            )
        for idx in range(round_count):
            a = chain[idx]
            b = chain[idx + 1]
            a_lbl = _stat_lbl(a.get("stat_key", ""))
            b_lbl = _stat_lbl(b.get("stat_key", ""))
            if b.get("stat_value", 0) > a.get("stat_value", 0):
                ans = "MAIS" if is_pt else ("MÁS" if is_es else "MORE")
            else:
                ans = "MENOS" if (is_pt or is_es) else "LESS"
            if compact:
                bullets.append(
                    f"R{idx + 1}: {b.get('name', '')} ({b_lbl}: {b.get('stat_value', 0)}) → {ans}"
                )
            else:
                bullets.append(
                    f"R{idx + 1}: {b.get('name', '')} ({b_lbl}: {b.get('stat_value', 0)}) vs {a.get('name', '')} ({a_lbl}: {a.get('stat_value', 0)}) → {ans}"
                )
        return prompt, bullets

    if gid == "career_flight":
        pname = gd.get("player_name", "")
        legs = gd.get("legs") or []
        total_km = int(gd.get("total_distance_km") or 0)
        origin_club = gd.get("origin_club", "")
        if is_pt:
            prompt = f"Deduza o jogador pela rota de {len(legs)} voos ({total_km:,} km a partir de {origin_club})"
            ans_bullet = f"Jogador: {pname} ({total_km:,} km em {len(legs)} trechos)"
        elif is_es:
            prompt = f"Deduce al futbolista por su ruta de {len(legs)} tramos ({total_km:,} km desde {origin_club})"
            ans_bullet = f"Jugador: {pname} ({total_km:,} km en {len(legs)} tramos)"
        else:
            prompt = (
                f"Deduce the mystery footballer from {len(legs)} flight legs "
                f"({total_km:,} km starting from {origin_club})"
            )
            ans_bullet = f"Player: {pname} ({total_km:,} km across {len(legs)} legs)"
        bullets = [ans_bullet]
        for idx, leg in enumerate(legs, start=1):
            from_c = leg.get("from_club", "")
            to_c = leg.get("to_club", "")
            km = int(leg.get("distance_km") or 0)
            bullets.append(f"#{idx} {from_c} → {to_c} ({km:,} km)")
        return prompt, bullets

    if gid == "footy_grid":
        rows = gd.get("rows") or []
        cols = gd.get("cols") or []
        cells = gd.get("cells") or []
        lbl_key = "label_pt" if is_pt else ("label_es" if is_es else "label_en")
        row_labels = [
            str(r.get(lbl_key) or r.get("label") or r.get("label_en") or "") for r in rows
        ]
        col_labels = [
            str(c.get(lbl_key) or c.get("label") or c.get("label_en") or "") for c in cols
        ]
        if is_pt:
            prompt = f"Grade 3×3: {' · '.join(row_labels)} × {' · '.join(col_labels)}"
        elif is_es:
            prompt = f"Cuadrícula 3×3: {' · '.join(row_labels)} × {' · '.join(col_labels)}"
        else:
            prompt = f"3×3 Grid: {' · '.join(row_labels)} × {' · '.join(col_labels)}"
        bullets = []
        for cell in cells:
            r_idx = int(cell.get("r", 0))
            c_idx = int(cell.get("c", 0))
            r_lbl = row_labels[r_idx] if r_idx < len(row_labels) else f"R{r_idx + 1}"
            c_lbl = col_labels[c_idx] if c_idx < len(col_labels) else f"C{c_idx + 1}"
            samples = cell.get("sample_players") or cell.get("top_players") or []
            sample_txt = ", ".join(samples[:2] if compact else samples[:3])
            if sample_txt:
                bullets.append(f"{r_lbl} × {c_lbl}: {sample_txt}")
        return prompt, bullets

    return "", []


def build_yesterday_answers_data(
    games,
    puzzle_for_offset_fn,
    build_date,
    root_dir=None,
    live_puzzles=None,
    retention_days=None,
):
    """
    Loads day_offset=1 answers, day_offset=1..retention_days (default 90) dated solution recaps,
    and day_offset=1..7 playable archive schedule for all live modes.
    Never loads day_offset=0 puzzles or live compiled PUZZLE_NUMBER/PUZZLE_ID puzzles.
    """
    import fetch_daily

    resolved_root = root_dir or _ROOT_DIR
    live_games = [g for g in games if g.get("status") != "coming_soon"]
    yesterday_date = build_date - timedelta(days=1)
    yesterday_str = yesterday_date.strftime("%Y-%m-%d")
    today_str = build_date.strftime("%Y-%m-%d")
    max_days = max(
        int(retention_days if retention_days is not None else DATED_ARCHIVE_RETENTION_DAYS),
        1,
    )

    cards = []
    archive_rows = []
    all_dates = [
        (build_date - timedelta(days=d)).strftime("%Y-%m-%d") for d in range(1, max_days + 1)
    ]
    recap_days = [
        {"offset": d, "date_str": all_dates[d - 1], "entries": []} for d in range(1, max_days + 1)
    ]

    for g in live_games:
        gid = g["id"]
        launch = g.get("launchDate", "")
        loader = fetch_daily.GAME_LOADERS.get(gid)
        live_pnum, live_cid = (live_puzzles or {}).get(gid, (None, None))

        # 7-day playable archive row (d1..d7) and rolling 90-day dated solutions recap (d1..dN)
        days_cells = []
        for d in range(1, max_days + 1):
            pd_num, cid_d = puzzle_for_offset_fn(d, launch, game_id=gid)
            is_live_spoiler = (
                live_pnum is not None and pd_num is not None and int(pd_num) == int(live_pnum)
            ) or (live_cid is not None and cid_d is not None and int(cid_d) == int(live_cid))
            if is_live_spoiler:
                pd_num = None
                cid_d = None
            puzzle_json_rel = (
                os.path.join("games", "puzzles", gid, f"p{pd_num}.json")
                if pd_num is not None
                else None
            )
            has_permalink_json = puzzle_json_rel is not None and os.path.isfile(
                os.path.join(resolved_root, puzzle_json_rel)
            )
            dated_href_en = f"/games/{gid}_p{pd_num}.html" if has_permalink_json else None
            dated_href_es = f"/es/games/{gid}_p{pd_num}.html" if has_permalink_json else None
            dated_href_pt = f"/pt/games/{gid}_p{pd_num}.html" if has_permalink_json else None
            if d <= 7:
                en_rel = os.path.join("games", f"{gid}_d{d}.html")
                es_rel = os.path.join("es", "games", f"{gid}_d{d}.html")
                pt_rel = os.path.join("pt", "games", f"{gid}_d{d}.html")
                en_shell = os.path.join("games", f"{gid}.html")
                es_shell = os.path.join("es", "games", f"{gid}.html")
                pt_shell = os.path.join("pt", "games", f"{gid}.html")
                has_en_d = os.path.isfile(os.path.join(resolved_root, en_rel)) or (
                    has_permalink_json and os.path.isfile(os.path.join(resolved_root, en_shell))
                )
                has_es_d = os.path.isfile(os.path.join(resolved_root, es_rel)) or (
                    has_permalink_json and os.path.isfile(os.path.join(resolved_root, es_shell))
                )
                has_pt_d = os.path.isfile(os.path.join(resolved_root, pt_rel)) or (
                    has_permalink_json and os.path.isfile(os.path.join(resolved_root, pt_shell))
                )
                href_en = f"/games/{gid}_d{d}.html" if pd_num is not None and has_en_d else None
                href_es = f"/es/games/{gid}_d{d}.html" if pd_num is not None and has_es_d else None
                href_pt = f"/pt/games/{gid}_d{d}.html" if pd_num is not None and has_pt_d else None
                days_cells.append(
                    {
                        "offset": d,
                        "puzzle_num": pd_num,
                        "href_en": dated_href_en,
                        "href_es": dated_href_es,
                        "href_pt": dated_href_pt,
                    }
                )
            else:
                href_en = None
                href_es = None
                href_pt = None
            gd_d = None
            if loader and cid_d is not None and pd_num is not None:
                gd_d, _ = loader(cid_d)

            if gd_d:
                prompt_en, bullets_en = _summarize_yesterday_mode(gid, gd_d, lang="en")
                prompt_es, bullets_es = _summarize_yesterday_mode(gid, gd_d, lang="es")
                prompt_pt, bullets_pt = _summarize_yesterday_mode(gid, gd_d, lang="pt")
                date_str = all_dates[d - 1]
                name_pt = g.get("name_pt") or g["name"]
                if d == 1:
                    _, card_bullets_en = _summarize_yesterday_mode(
                        gid, gd_d, lang="en", compact=True
                    )
                    _, card_bullets_es = _summarize_yesterday_mode(
                        gid, gd_d, lang="es", compact=True
                    )
                    _, card_bullets_pt = _summarize_yesterday_mode(
                        gid, gd_d, lang="pt", compact=True
                    )
                    cards.append(
                        {
                            "id": gid,
                            "name_en": g["name"],
                            "name_es": g["name_es"],
                            "name_pt": name_pt,
                            "icon": g.get("icon", "sports_soccer"),
                            "color": g.get("accentHex", "#10b981"),
                            "puzzle_num": pd_num,
                            "content_id": cid_d,
                            "date_str": date_str,
                            "href_en": href_en,
                            "href_es": href_es,
                            "href_pt": href_pt,
                            "prompt_en": prompt_en,
                            "prompt_es": prompt_es,
                            "prompt_pt": prompt_pt,
                            "bullets_en": card_bullets_en,
                            "bullets_es": card_bullets_es,
                            "bullets_pt": card_bullets_pt,
                        }
                    )
                recap_days[d - 1]["entries"].append(
                    {
                        "id": gid,
                        "name_en": g["name"],
                        "name_es": g["name_es"],
                        "name_pt": name_pt,
                        "icon": g.get("icon", "sports_soccer"),
                        "color": g.get("accentHex", "#10b981"),
                        "puzzle_num": pd_num,
                        "date_str": date_str,
                        "href_en": dated_href_en,
                        "href_es": dated_href_es,
                        "href_pt": dated_href_pt,
                        "prompt_en": prompt_en,
                        "prompt_es": prompt_es,
                        "prompt_pt": prompt_pt,
                        "bullets_en": bullets_en,
                        "bullets_es": bullets_es,
                        "bullets_pt": bullets_pt,
                    }
                )

        archive_rows.append(
            {
                "id": gid,
                "name_en": g["name"],
                "name_es": g["name_es"],
                "name_pt": g.get("name_pt") or g["name"],
                "color": g.get("accentHex", "#10b981"),
                "cells": days_cells,
            }
        )

    active_recap_days = [day for day in recap_days if day["entries"]]
    archive_dates = [day["date_str"] for day in active_recap_days]

    return {
        "today_str": today_str,
        "yesterday_str": yesterday_str,
        "cards": cards,
        "archive_dates": archive_dates,
        "archive_rows": archive_rows,
        "recap_days": active_recap_days,
    }


def render_trivia_hub(hubs_mod, questions_by_diff, games, lang="en", date_modified=None):
    esc = hubs_mod.esc
    SITE_URL = hubs_mod.SITE_URL
    resolved_date_modified = hubs_mod.resolve_date_modified(date_modified)

    is_es = lang == "es"
    is_pt = lang == "pt"
    asset_prefix = "../../" if (is_es or is_pt) else "../"
    en_path = TRIVIA_ROUTE["en_path"]
    es_path = TRIVIA_ROUTE["es_path"]
    pt_path = TRIVIA_ROUTE["pt_path"]
    canonical_path = pt_path if is_pt else (es_path if is_es else en_path)
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/pt/" if is_pt else (f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/")
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")

    all_qs = questions_by_diff["easy"] + questions_by_diff["medium"] + questions_by_diff["hard"]
    total_q = len(all_qs)

    live_games = [g for g in games if g.get("status") != "coming_soon"]
    mode_count = len(live_games)
    game_by_id = {g.get("id"): g for g in live_games}
    linem_name = (
        game_by_id.get("linem_up", {}).get("name_pt", "Escalação")
        if is_pt
        else (
            game_by_id.get("linem_up", {}).get("name_es", "Once Inicial")
            if is_es
            else game_by_id.get("linem_up", {}).get("name", "Lin'em Up")
        )
    )
    teammates_name = (
        game_by_id.get("teammates", {}).get("name_pt", "Companheiros")
        if is_pt
        else (
            game_by_id.get("teammates", {}).get("name_es", "Compañeros")
            if is_es
            else game_by_id.get("teammates", {}).get("name", "Teammates")
        )
    )

    if is_pt:
        title = "Trivia de Futebol com Respostas Verificadas | Playmaker"
        description = (
            f"Teste seu conhecimento com {total_q} perguntas de trivia de futebol e respostas verificadas "
            "no Transfermarkt: níveis Fácil, Médio e Difícil, sem spoilers de hoje."
        )
        h1 = "BANCO DE TRIVIA DE FUTEBOL"
        hero_sub = (
            f"{total_q} perguntas verificadas de futebol com respostas ocultas em acordeões nativos, "
            f"baseadas nos dados oficiais do Transfermarkt dos {mode_count} modos do Playmaker e sem spoilers de hoje."
        )
        # Strictly within 134-167 words
        geo_direct_answer = (
            f"O Banco de Trivia de Futebol do Playmaker reúne perguntas e respostas verificadas de futebol "
            f"brasileiro, europeu e internacional extraídas diretamente das tabelas oficiais do Transfermarkt "
            f"que alimentam os {mode_count} modos do nosso arcade diário gratuito. Cada questão é organizada "
            f"nos níveis Fácil, Médio ou Difícil e cobre temas reais do futebol: transferências recordes "
            f"de clubes em euros, traspasos históricos por nacionalidade, rankings de artilheiros por "
            f"temporada de 2012/13 a 2025/26, trajetórias de carreira, conexões de clubes, cadeias de "
            f"jogadores, companheiros com mais partidas juntos, selos raros de passaporte por país, "
            f"interseções duplas e escalações clássicas de {linem_name}. Todas as respostas ficam protegidas "
            f"em acordeões fechados para você testar seu repertório sozinho ou com amigos sem spoilers "
            f"acidentais. Nossa compilação diária das 00:00 UTC exclui automaticamente qualquer alvo dos "
            f"{mode_count} desafios ativos de hoje, incluindo {teammates_name}, garantindo jogo instantâneo "
            f"no navegador sem cadastro."
        )
        faqs = [
            (
                "De onde vêm as respostas do Banco de Trivia de Futebol do Playmaker?",
                f"Todos os valores de transferências, gols por temporada, trajetórias, jogos compartilhados e "
                f"escalações titulares vêm das bases verificadas do Transfermarkt do Playmaker "
                f"(atualizadas até junho de 2026) e de súmulas oficiais da FIFA e da UEFA para {linem_name}.",
            ),
            (
                "As perguntas desta página contêm spoilers dos desafios diários de hoje?",
                f"Não. Em cada compilação diária às 00:00 UTC, o gerador do Playmaker identifica todos "
                f"os alvos e respostas dos {mode_count} desafios ativos de hoje e os remove por completo deste banco.",
            ),
            (
                "Como as perguntas de futebol são divididas por dificuldade?",
                "O banco se divide em três blocos equilibrados: Fácil (transferências recordes, artilheiros "
                "e clássicos históricos), Médio (trajetórias, conexões de clubes, cadeias e passaportes) e "
                "Difícil (unicórnios de 1 ou 2 jogadores, trivia inversa, companheiros profundos e escalações táticas).",
            ),
            (
                "Preciso criar conta ou baixar aplicativo para jogar os modos diários?",
                f"Não. Os {mode_count} jogos diários de futebol do Playmaker são 100% gratuitos no navegador "
                "de celular e computador, sem cadastro nem download, com sequência salva localmente e arquivo de 7 dias.",
            ),
            (
                "Onde posso conferir as respostas dos desafios de ontem sem spoilers de hoje?",
                "Acesse o hub Respostas de Ontem em /pt/respostas/, onde todas as soluções do dia anterior "
                "ficam protegidas em acordeões antiespoiler junto ao arquivo jogável de 7 dias.",
            ),
        ]
    elif is_es:
        title = "Trivia de Fútbol con Respuestas Verificadas | Playmaker"
        description = (
            f"Pon a prueba tu nivel con {total_q} preguntas de trivia de fútbol y respuestas verificadas "
            "en Transfermarkt: Fácil, Medio y Difícil, sin spoilers de hoy."
        )
        h1 = "BANCO DE TRIVIA DE FÚTBOL"
        hero_sub = (
            f"{total_q} preguntas verificadas de fútbol y soccer con respuestas ocultas en acordeones nativos, "
            f"respaldadas por las bases de Transfermarkt de los {mode_count} modos de Playmaker y sin spoilers de hoy."
        )
        # Strictly within 134-167 words
        geo_direct_answer = (
            f"El Banco de Trivia de Fútbol de Playmaker reúne preguntas y respuestas verificadas de fútbol europeo "
            f"e internacional extraídas directamente de las tablas oficiales de Transfermarkt que impulsan los "
            f"{mode_count} modos de nuestro arcade diario. Cada pregunta se clasifica en nivel Fácil, Medio o Difícil "
            f"y cubre temáticas reales: fichajes récord de clubes, traspasos históricos por nacionalidad, tablas de "
            f"máximos goleadores por temporada entre 2012/13 y 2025/26, trayectorias inversas de jugadores, "
            f"conexiones de clubes, cadenas de carreras, compañeros con más partidos juntos, sellos de pasaporte "
            f"por país, intersecciones de doble criterio y alineaciones titulares de {linem_name}. Todas las "
            f"respuestas permanecen cerradas hasta hacer clic en cada desplegable para que puedas ponerte a prueba "
            f"solo o con amigos. Nuestro compilador diario excluye automáticamente cualquier dato de los {mode_count} "
            f"retos activos de hoy a las 00:00 UTC, incluyendo {teammates_name}, garantizando una experiencia sin "
            f"spoilers y acceso gratis en navegador."
        )
        faqs = [
            (
                "¿De dónde provienen las respuestas del Banco de Trivia de Fútbol de Playmaker?",
                f"Todas las cifras de traspasos, goles por temporada, trayectorias, partidos compartidos y "
                f"alineaciones titulares provienen de las bases verificadas de Transfermarkt de Playmaker "
                f"(actualizadas a junio de 2026) y registros oficiales de UEFA y FIFA para {linem_name}.",
            ),
            (
                "¿Las preguntas de trivia incluyen spoilers de los retos diarios de hoy?",
                f"No. Durante cada compilación diaria a las 00:00 UTC, el generador de Playmaker detecta todos "
                f"los objetivos y respuestas de los {mode_count} puzzles activos de hoy y los excluye por completo de esta página.",
            ),
            (
                "¿Cómo están organizadas las preguntas por dificultad?",
                "El banco se divide en tres bloques equilibrados: Fácil (fichajes récord, Botas de Oro y duelos "
                "icónicos), Medio (trayectorias, conexiones de clubes, cadenas y pasaportes) y Difícil "
                "(unicornios de 1 o 2 jugadores, trivia inversa, compañeros profundos y onces tácticos).",
            ),
            (
                "¿Necesito registrarme o descargar una aplicación para jugar los modos diarios?",
                f"No. Los {mode_count} juegos diarios de fútbol de Playmaker son 100% gratuitos en navegador móvil y de "
                "escritorio, sin cuentas ni descargas, con rachas guardadas localmente y archivo jugable de 7 días.",
            ),
            (
                "¿Dónde puedo consultar las respuestas de los puzzles de ayer sin ver los de hoy?",
                "Visita nuestro hub de Respuestas de Ayer en /es/respuestas/, donde cada solución del día anterior "
                "aparece protegida dentro de un desplegable antiespoilers junto al archivo jugable de 7 días.",
            ),
        ]
    else:
        title = "Football Trivia Questions & Answers Bank | Playmaker"
        description = (
            f"Quiz yourself with {total_q} verified football trivia questions & answers across Easy, "
            "Medium, and Hard tiers—Transfermarkt data, zero today spoilers."
        )
        h1 = "FOOTBALL TRIVIA QUESTIONS & ANSWERS"
        hero_sub = (
            f"{total_q} curated football and soccer trivia questions backed by Playmaker's verified Transfermarkt "
            f"datasets across {mode_count} daily modes—click-to-reveal answers and zero overlap with today's puzzles."
        )
        # Strictly within 134-167 words
        geo_direct_answer = (
            f"Playmaker's Football Trivia Bank curates verified football and soccer questions with click-to-reveal "
            f"answers drawn directly from the verified Transfermarkt datasets powering our {mode_count} daily browser "
            f"modes. Questions are organized into Easy, Medium, and Hard difficulty tiers across club record transfer "
            f"fees, nationality transfer benchmarks, single-season Golden Boot leaderboards from 2012/13 through "
            f"2025/26, career path moves, shared club signings, multi-club player chains, career teammate appearances, "
            f"rare club nationality unicorns, dual-criteria intersections, and classic starting XI lineups. Every "
            f"answer sits inside a native HTML toggle so players can quiz themselves or friends without accidental "
            f"spoilers while search engines can verify every citation. Our daily 00:00 UTC build automatically "
            f"excludes every target from today's live puzzles across all {mode_count} modes, ensuring zero spoilers "
            f"alongside direct links to play Top Transfers, Top Scorers, {linem_name}, {teammates_name}, Passport FC, "
            f"and every free daily Playmaker challenge."
        )
        faqs = [
            (
                "Where do Playmaker's football trivia answers come from?",
                f"Every transfer fee, single-season goal tally, career move, shared teammate appearance count, "
                f"and historic starting XI is pulled directly from Playmaker's verified Transfermarkt datasets "
                f"(updated to June 2026) plus official UEFA and FIFA records for {linem_name}.",
            ),
            (
                "Do any questions on this page spoil today's live Playmaker puzzles?",
                f"No. Every 00:00 UTC build scans all {mode_count} live day-0 puzzles and strictly filters out matching "
                "game days, players, clubs, and fixtures so today's daily challenges remain 100% spoiler-free.",
            ),
            (
                "How are the Easy, Medium, and Hard football trivia tiers structured?",
                "Easy focuses on headline club and nationality record signings, Golden Boot winners, and iconic "
                "matches. Medium tests career paths, Club Connect trios, Player Chains, and dual-criteria intersections. "
                "Hard dives into 1- or 2-player Passport FC unicorns, Anyone But inverse pools, and 20th-tier teammates.",
            ),
            (
                "Can I play interactive football trivia games directly from this bank?",
                "Yes. Every trivia card links straight into its matching free daily Playmaker mode—no sign-up, "
                "download, or paywall—complete with local streak tracking, VAR appeals, and a 7-day playable archive.",
            ),
            (
                "Where can I check yesterday's Playmaker puzzle solutions safely?",
                f"Head to Yesterday's Answers at /answers/ to view spoiler-protected solutions for yesterday's "
                f"{mode_count} daily puzzles alongside a 7-day archive table linking to missed boards.",
            ),
        ]

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=resolved_date_modified,
        itemlist_name=(
            "Modos de Jogo Relacionados"
            if is_pt
            else (
                "Modos de Juego Relacionados" if is_es else "Matching Daily Football Trivia Modes"
            )
        ),
        itemlist_items=[
            (
                g.get("name_pt", g["name"]) if is_pt else (g["name_es"] if is_es else g["name"]),
                f"{SITE_URL}{game_prefix}{g['id']}.html",
            )
            for g in live_games
        ],
        breadcrumb_items=[
            ("Início" if is_pt else ("Inicio" if is_es else "Home"), home_url),
            (
                "Trivia de Futebol"
                if is_pt
                else ("Trivia de Fútbol" if is_es else "Football Trivia"),
                canonical_url,
            ),
        ],
        faqs=faqs,
        include_dataset=True,
        games=live_games,
    )

    diff_meta = [
        (
            "easy",
            "NÍVEL FÁCIL" if is_pt else ("NIVEL FÁCIL" if is_es else "EASY TIER"),
            "#10b981",
            (
                "Transferências recordes, artilheiros, companheiros #1 e clássicos inesquecíveis."
                if is_pt
                else (
                    "Fichajes récord, Botas de Oro, compañeros #1 y clásicos inolvidables."
                    if is_es
                    else "Club & nationality record fees, Golden Boot winners, #1 teammates, and iconic clashes."
                )
            ),
        ),
        (
            "medium",
            "NÍVEL MÉDIO" if is_pt else ("NIVEL MEDIO" if is_es else "MEDIUM TIER"),
            "#0ea5e9",
            (
                "Trajetórias de carreira, conexões de clubes, cadeias de jogadores e interseções."
                if is_pt
                else (
                    "Trayectorias inversas, conexiones de clubes, cadenas de carrera e intersecciones."
                    if is_es
                    else "Career path moves, Club Connect trios, multi-club Player Chains, and dual-criteria intersections."
                )
            ),
        ),
        (
            "hard",
            "NÍVEL DIFÍCIL" if is_pt else ("NIVEL DIFÍCIL" if is_es else "HARD TIER"),
            "#f59e0b",
            (
                "Unicórnios de 1 ou 2 jogadores, trivia inversa, companheiros profundos e escalações táticas."
                if is_pt
                else (
                    "Unicornios de 1 o 2 jugadores, trivia inversa, compañeros profundos y onces tácticos."
                    if is_es
                    else "Rare 1- or 2-player Passport FC unicorns, Anyone But inverse pools, 20th-tier teammates, and tactical lineups."
                )
            ),
        ),
    ]

    sections_html = []
    q_counter = 1
    reveal_label = (
        "Ver resposta verificada"
        if is_pt
        else ("Ver respuesta verificada" if is_es else "Reveal verified answer")
    )
    play_prefix = "Jogar" if is_pt else ("Jugar" if is_es else "Play")

    for diff_key, diff_title, diff_color, diff_desc in diff_meta:
        qs = questions_by_diff[diff_key]
        cards = []
        src_lbl = (
            "Fonte: Transfermarkt · Verificado"
            if is_pt
            else (
                "Fuente: Transfermarkt · Verificado"
                if is_es
                else "Source: Transfermarkt · Verified"
            )
        )
        for item in qs:
            q_text = (
                item.get("q_pt", item["q_en"])
                if is_pt
                else (item["q_es"] if is_es else item["q_en"])
            )
            a_text = (
                item.get("a_pt", item["a_en"])
                if is_pt
                else (item["a_es"] if is_es else item["a_en"])
            )
            topic = (
                item.get("topic_pt", item["topic_en"])
                if is_pt
                else (item["topic_es"] if is_es else item["topic_en"])
            )
            mode_name = (
                item.get("mode_pt", item["mode_en"])
                if is_pt
                else (item["mode_es"] if is_es else item["mode_en"])
            )
            mode_href = f"{game_prefix}{item['mode_id']}.html"
            play_lbl = f"{esc(play_prefix)} {esc(mode_name)}"
            cards.append(
                f'<article class="fa-qcard">'
                f'<div class="fa-qmeta">'
                f'<span class="fa-qbadge fa-qbadge-{diff_key}">Q{q_counter} · {esc(topic)}</span>'
                f'<a href="{mode_href}" class="fa-qlink">{play_lbl} <span class="material-symbols-outlined text-[14px]" aria-hidden="true">arrow_forward</span></a>'
                f"</div>"
                f"<details>"
                f'<summary class="fa-qsum"><span>{esc(q_text)}</span><span class="material-symbols-outlined fa-chev" aria-hidden="true">expand_more</span></summary>'
                f'<div class="fa-qbody"><p>{esc(a_text)}</p>'
                f'<div class="fa-qfoot"><span>{src_lbl}</span>'
                f'<a href="{mode_href}" class="fa-qlink-acc">{play_lbl} <span class="material-symbols-outlined text-[14px]" aria-hidden="true">arrow_forward</span></a>'
                f"</div></div></details></article>"
            )
            q_counter += 1

        diff_hue = accent_hue_from_hex(diff_color)
        sections_html.append(
            f'<section id="tier-{diff_key}" class="space-y-5">\n'
            f'<div class="flex flex-col sm:flex-row sm:items-end justify-between gap-2 border-b border-white/10 pb-3">\n'
            f'<div><h2 class="font-headline text-2xl sm:text-3xl italic uppercase fa-accent-{diff_hue}">{esc(diff_title)} ({len(qs)})</h2>'
            f'<p class="font-body text-sm text-on-surface-variant mt-1">{esc(diff_desc)}</p></div>\n'
            f'<span class="font-mono text-xs text-on-surface-variant uppercase tracking-wider">{esc(reveal_label)}</span>\n'
            f"</div>\n"
            f'<div class="grid grid-cols-1 md:grid-cols-2 gap-4">\n'
            + "\n".join(cards)
            + "\n</div>\n</section>"
        )

    faq_html = "\n".join(
        f'<details class="fa-faq"><summary class="fa-qsum"><span>{esc(q)}</span>'
        f'<span class="material-symbols-outlined fa-chev" aria-hidden="true">expand_more</span></summary>'
        f"<p>{esc(a)}</p></details>"
        for q, a in faqs
    )

    strategy_guides = (
        [
            ("/pt/guias/como-jogar/", "Como Jogar Playmaker"),
            ("/pt/guias/verificacao-dados-transferencias/", "Verificação de Dados"),
            ("/pt/guias/alternativas-trivia-futebol-diaria/", "Alternativas de Trivia Diária"),
            ("/pt/guias/trivia-futebol-2-jogadores/", "Trivia para 2 Jogadores"),
            ("/pt/premios/", "Prêmios e Honrarias"),
            ("/pt/clubes/", "Hubs de Clubes PT-BR"),
        ]
        if is_pt
        else (
            [
                ("/es/guias/estrategia-mas-o-menos/", "Estrategia Más o Menos"),
                ("/es/guias/estrategia-destino-de-fichaje/", "Estrategia Destino de Fichaje"),
                ("/es/guias/estrategia-once-inicial/", "Estrategia Once Inicial"),
                ("/es/guias/estrategia-top-fichajes/", "Estrategia Top Fichajes"),
                ("/es/guias/alternativas-trivia-futbol-diaria/", "Alternativas de Trivia Diaria"),
                ("/es/guias/trivia-futbol-2-jugadores/", "Trivia para 2 Jugadores"),
            ]
            if is_es
            else [
                ("/guides/more-or-less-strategy/", "More or Less Strategy"),
                ("/guides/transfer-destination-strategy/", "Transfer Destination Strategy"),
                ("/guides/linem-up-strategy/", "Lin'em Up Strategy"),
                ("/guides/top-transfers-strategy/", "Top Transfers Strategy"),
                ("/guides/daily-football-trivia-alternatives/", "Daily Trivia Alternatives"),
                ("/guides/2-player-football-trivia/", "2-Player Football Trivia"),
            ]
        )
    )
    guides_strip_html = "\n".join(
        f'<a href="{href}" class="fa-dlink">'
        f'<span class="font-title text-sm font-bold text-on-background">{esc(label)}</span>'
        f'<span class="material-symbols-outlined text-accent text-[18px]" aria-hidden="true">arrow_forward</span></a>'
        for href, label in strategy_guides
    )
    guides_heading = (
        "GUIAS, PRÊMIOS E HUBS EM PORTUGUÊS"
        if is_pt
        else ("GUÍAS DE ESTRATEGIA Y ALTERNATIVAS" if is_es else "STRATEGY & ALTERNATIVES GUIDES")
    )

    answers_href = (
        ANSWERS_ROUTE["pt_path"]
        if is_pt
        else (ANSWERS_ROUTE["es_path"] if is_es else ANSWERS_ROUTE["en_path"])
    )
    answers_lbl = (
        "Ver Respostas de Ontem (Sem Spoilers)"
        if is_pt
        else (
            "Ver Respuestas de Ayer (Sin Spoilers)"
            if is_es
            else "Check Yesterday's Spoiler-Safe Answers"
        )
    )

    head_html = hubs_mod.render_head(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        og_type="website",
        compact_jsonld=True,
        extra_stylesheets=(f"{asset_prefix}games/hub-cards.min.css?v={hubs_mod.ASSET_VERSION}",),
    )
    header_html = hubs_mod.render_header(lang, asset_prefix, en_path, es_path, pt_path=pt_path)
    footer_html = hubs_mod.render_footer(lang, asset_prefix)

    nav_aria = "Navegação" if is_pt else ("Ruta de navegación" if is_es else "Breadcrumb")
    home_crumb = "Início" if is_pt else ("Inicio" if is_es else "Home")
    trivia_crumb = (
        "Trivia de Futebol" if is_pt else ("Trivia de Fútbol" if is_es else "Football Trivia")
    )
    hero_badge = (
        "PERGUNTAS VERIFICADAS · SEM SPOILERS DE HOJE"
        if is_pt
        else (
            "PREGUNTAS VERIFICADAS · SIN SPOILERS DE HOY"
            if is_es
            else "VERIFIED QUESTIONS · ZERO TODAY SPOILERS"
        )
    )
    easy_lbl = "Fácil" if (is_pt or is_es) else "Easy"
    med_lbl = "Médio" if is_pt else ("Medio" if is_es else "Medium")
    hard_lbl = "Difícil" if (is_pt or is_es) else "Hard"
    overview_h2 = (
        "RESUMO VERIFICADO DO BANCO DE TRIVIA"
        if is_pt
        else (
            "RESUMEN VERIFICADO DEL BANCO DE TRIVIA"
            if is_es
            else "VERIFIED FOOTBALL TRIVIA OVERVIEW"
        )
    )
    faq_h2 = (
        "PERGUNTAS FREQUENTES"
        if is_pt
        else ("PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS")
    )

    return f"""{head_html}
<body class="bg-background text-on-background font-body antialiased min-h-screen flex flex-col">
{header_html}
    <main class="flex-1 pt-24 pb-12 px-4 sm:px-6 max-w-6xl mx-auto w-full space-y-12">
        <nav aria-label="{nav_aria}" data-breadcrumb="true" class="flex items-center gap-2 font-mono text-xs text-on-surface-variant">
            <a href="{home_href}" class="hover:text-accent transition-colors">{home_crumb}</a>
            <span aria-hidden="true">/</span>
            <span class="text-on-background">{trivia_crumb}</span>
        </nav>

        <section class="hub-hero-glow glass-card rounded-3xl p-6 sm:p-10 border border-white/10 space-y-5">
            <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent/15 border border-accent/40 font-mono text-xs text-accent uppercase tracking-widest">
                <span class="material-symbols-outlined text-[16px]" aria-hidden="true">lightbulb</span>
                <span>{total_q} {hero_badge}</span>
            </div>
            <h1 class="font-headline text-4xl sm:text-5xl md:text-6xl italic uppercase tracking-tight text-on-background neon-text-glow">{esc(h1)}</h1>
            <p class="font-body text-base sm:text-lg text-on-surface-variant max-w-3xl leading-relaxed">{esc(hero_sub)}</p>
            <div class="flex flex-wrap gap-3 pt-1">
                <a href="#tier-easy" class="px-4 py-2 rounded-xl bg-accent/15 border border-accent/40 text-accent font-mono text-xs uppercase tracking-wider hover:bg-accent/25 transition-colors">{easy_lbl} ({len(questions_by_diff["easy"])})</a>
                <a href="#tier-medium" class="px-4 py-2 rounded-xl fa-cta-cyan border font-mono text-xs uppercase tracking-wider transition-colors">{med_lbl} ({len(questions_by_diff["medium"])})</a>
                <a href="#tier-hard" class="px-4 py-2 rounded-xl bg-[#f59e0b]/15 border border-[#f59e0b]/40 text-[#f59e0b] font-mono text-xs uppercase tracking-wider hover:bg-[#f59e0b]/25 transition-colors">{hard_lbl} ({len(questions_by_diff["hard"])})</a>
                <a href="{answers_href}" class="px-4 py-2 rounded-xl bg-white/5 border border-white/15 text-on-background font-mono text-xs uppercase tracking-wider hover:border-accent/40 transition-colors inline-flex items-center gap-1.5">
                    <span class="material-symbols-outlined text-[16px] text-accent" aria-hidden="true">history</span>
                    <span>{esc(answers_lbl)}</span>
                </a>
            </div>
        </section>

        <section id="geo-direct-answer" class="glass-card rounded-2xl p-6 sm:p-8 border border-white/10 space-y-3">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-accent">{overview_h2}</h2>
            <p class="font-body text-base text-on-surface-variant leading-relaxed">{esc(geo_direct_answer)}</p>
        </section>

{chr(10).join(sections_html)}

        <section id="strategy-guides" class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{guides_heading}</h2>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
{guides_strip_html}
            </div>
        </section>

        <section id="faq" class="space-y-4">
            <h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant border-b border-white/10 pb-2">{faq_h2}</h2>
            <div class="space-y-3">
{faq_html}
            </div>
        </section>
    </main>
{footer_html}
"""


def render_answers_hub(hubs_mod, answers_data, lang="en"):
    esc = hubs_mod.esc
    SITE_URL = hubs_mod.SITE_URL

    is_es = lang == "es"
    is_pt = lang == "pt"
    asset_prefix = "../../" if (is_es or is_pt) else "../"
    en_path = ANSWERS_ROUTE["en_path"]
    es_path = ANSWERS_ROUTE["es_path"]
    pt_path = ANSWERS_ROUTE["pt_path"]
    canonical_path = pt_path if is_pt else (es_path if is_es else en_path)
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/pt/" if is_pt else (f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/")
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")

    today_str = answers_data["today_str"]
    yest_str = answers_data["yesterday_str"]
    cards = answers_data["cards"]
    recap_days = answers_data.get("recap_days", [])
    mode_count = len(cards)
    linem_name = next(
        (
            c.get("name_pt", c["name_en"]) if is_pt else (c["name_es"] if is_es else c["name_en"])
            for c in cards
            if c["id"] == "linem_up"
        ),
        "Escalação" if is_pt else ("Once Inicial" if is_es else "Lin'em Up"),
    )
    card_names = [
        c.get("name_pt", c["name_en"]) if is_pt else (c["name_es"] if is_es else c["name_en"])
        for c in cards
    ]
    if len(card_names) > 1:
        conj = " e " if is_pt else (" y " if is_es else ", and ")
        mode_list_str = ", ".join(card_names[:-1]) + conj + card_names[-1]
    else:
        mode_list_str = card_names[0] if card_names else ""

    if is_pt:
        title = f"Respostas de Hoje e Ontem ({yest_str}) | Playmaker"
        description = (
            f"Procurando respostas de hoje? Sem spoilers: confira as soluções de ontem "
            f"({yest_str} UTC) para os {mode_count} modos e guias."
        )
        h1 = "RESPOSTAS DE ONTEM DO PLAYMAKER"
        hero_sub = (
            f"Soluções Transfermarkt dos {mode_count} desafios de {yest_str} (UTC). "
            f"Os puzzles de hoje ({today_str} UTC) estão excluídos."
        )
        spoiler_banner = (
            f"SEM SPOILERS: Apenas soluções de ontem ({yest_str} UTC). "
            f"Nenhuma resposta ou dica de hoje ({today_str} UTC) aparece aqui."
        )
        today_policy_h2 = "PROCURANDO AS RESPOSTAS DE HOJE?"
        today_policy_body = (
            f"As respostas de hoje ({today_str} UTC) ficam ocultas até as 00:00 UTC. "
            f"Consulte nossos guias sem spoilers ou abra as soluções de ontem."
        )
        guides_href = "/pt/guias/"
        guides_cta_lbl = "Guias de Estratégia"
        yest_toggles_lbl = "Soluções de Ontem"
        # Strictly within 134-167 words
        geo_direct_answer = (
            f"O Hub de Respostas de Ontem do Playmaker publica as soluções oficiais e verificadas dos "
            f"{mode_count} jogos diários de futebol de {yest_str} (UTC), mantendo os desafios ativos "
            f"de hoje ({today_str} UTC) protegidos contra spoilers. Cada cartão corresponde a um "
            f"modo oficial do Playmaker — {mode_list_str} — exibindo o número do desafio, a data UTC "
            f"e o tema inicial antes de ocultar a resposta completa em um acordeão fechado por padrão. "
            f"Quem perdeu a rodada de ontem pode abrir primeiro o tabuleiro jogável ou explorar o "
            f"arquivo de sete dias e o histórico mensal de noventa dias com links diretos. Cada puzzle "
            f"reinicia às 00:00 UTC com dados do Transfermarkt atualizados até junho de 2026, súmulas "
            f"UEFA/FIFA para {linem_name} e revisão VAR, sem cadastro."
        )
        faqs = [
            (
                "Onde estão as respostas de hoje?",
                "Elas ficam ocultas enquanto os desafios estão ativos e são liberadas às 00:00 UTC do dia seguinte.",
            ),
            (
                "Posso jogar puzzles antigos antes de ver a resposta?",
                "Sim. Os últimos 7 dias têm tabuleiro jogável grátis e o arquivo guarda 90 dias de resumos.",
            ),
            (
                "Quais fontes verificam as respostas?",
                f"Transfermarkt (junho de 2026) e súmulas UEFA/FIFA ({linem_name}); Revisar VAR nos modos VAR e Reportar Erro nos modos de resposta fixa.",
            ),
            (
                "Quando as respostas de ontem são atualizadas?",
                "Todos os dias às 00:00 UTC, assim que a rodada anterior é arquivada.",
            ),
            (
                "Onde consultar estratégias sem spoilers para hoje?",
                "Visite /pt/guias/ para dicas sem spoilers e guias de jogo de todos os modos do Playmaker.",
            ),
        ]
    elif is_es:
        title = f"Respuestas de Hoy y Ayer ({yest_str}) | Playmaker"
        description = (
            f"¿Buscas respuestas de hoy? Sin spoilers: aquí tienes las soluciones "
            f"de ayer ({yest_str} UTC) para los {mode_count} modos y guías."
        )
        h1 = "RESPUESTAS DE AYER DE PLAYMAKER"
        hero_sub = (
            f"Soluciones Transfermarkt de los {mode_count} retos del {yest_str} (UTC). "
            f"Los puzzles de hoy ({today_str} UTC) están excluidos."
        )
        spoiler_banner = (
            f"SIN SPOILERS: Solo soluciones de ayer ({yest_str} UTC). "
            f"Ninguna respuesta ni pista de hoy ({today_str} UTC) aparece aquí."
        )
        today_policy_h2 = "¿BUSCAS LAS RESPUESTAS DE HOY?"
        today_policy_body = (
            f"Las respuestas de hoy ({today_str} UTC) se ocultan hasta las 00:00 UTC. "
            f"Consulta nuestras guías sin spoilers o los desplegables de ayer."
        )
        guides_href = "/es/guias/"
        guides_cta_lbl = "Guías de Estrategia"
        yest_toggles_lbl = "Desplegables de Ayer"
        # Strictly within 134-167 words
        geo_direct_answer = (
            f"El Hub de Respuestas de Ayer de Playmaker publica las soluciones oficiales y verificadas de los "
            f"{mode_count} juegos diarios de fútbol correspondientes al {yest_str} (UTC), manteniendo los retos activos "
            f"de hoy ({today_str} UTC) completamente protegidos frente a spoilers. Cada tarjeta corresponde a un "
            f"modo oficial de Playmaker —{mode_list_str}— e indica el número de puzzle exacto junto con la "
            f"categoría o pista inicial. Todas las respuestas se muestran ocultas dentro de un desplegable nativo "
            f"cerrado por defecto para evitar revelaciones accidentales. Si prefieres intentar primero un reto que "
            f"te perdiste, nuestra tabla de archivo de siete días enlaza directamente a los tableros jugables "
            f"desde ayer hasta hace una semana, con datos de Transfermarkt actualizados a junio de 2026 y reinicio "
            f"diario a las 00:00 UTC."
        )
        faqs = [
            (
                "¿Dónde están las respuestas de hoy?",
                "Se ocultan mientras siguen activos y se desbloquean a las 00:00 UTC del día siguiente.",
            ),
            (
                "¿Puedo jugar puzzles pasados antes de ver la respuesta?",
                "Sí. Los últimos 7 días tienen tablero jugable gratis y el archivo guarda 90 días.",
            ),
            (
                "¿Qué fuentes verifican las respuestas?",
                f"Transfermarkt (junio de 2026) y actas UEFA/FIFA ({linem_name}); Revisar VAR en modos VAR y Reportar Problema en modos de respuesta fija.",
            ),
            (
                "¿Cuándo se actualizan las respuestas de ayer?",
                "Cada día a las 00:00 UTC al archivar la jornada anterior.",
            ),
            (
                "¿Dónde practicar más trivia sin spoilers?",
                "En /es/trivia/ hay 60+ preguntas verificadas sin spoilers de hoy.",
            ),
        ]
    else:
        title = f"Daily Answers Today & Yesterday ({yest_str}) | Playmaker"
        description = (
            f"Looking for Playmaker's {mode_count} daily answers today? Today's live boards stay "
            f"spoiler-free until 00:00 UTC—check yesterday's ({yest_str}) solutions."
        )
        h1 = "YESTERDAY'S PLAYMAKER ANSWERS"
        hero_sub = (
            f"Verified Transfermarkt solutions for all {mode_count} daily Playmaker puzzles from {yest_str} (UTC). "
            f"Today's live boards ({today_str} UTC) are strictly excluded."
        )
        spoiler_banner = (
            f"SPOILER-SAFE GUARANTEE: This hub covers yesterday's UTC puzzles ({yest_str}) only. "
            f"Zero answers or hints from today's live puzzles ({today_str} UTC) appear anywhere on this page."
        )
        today_policy_h2 = "LOOKING FOR PLAYMAKER DAILY ANSWERS TODAY?"
        today_policy_body = (
            f"Live puzzle answers ({today_str} UTC) stay hidden until 00:00 UTC the next day so streaks "
            f"remain fair. Stuck today? Read our spoiler-free strategy guides or open yesterday's toggles above."
        )
        guides_href = "/guides/"
        guides_cta_lbl = "Strategy Guides"
        yest_toggles_lbl = "Yesterday's Toggles"
        # Strictly within 134-167 words
        geo_direct_answer = (
            f"Playmaker's Yesterday's Answers Hub publishes verified solutions for all {mode_count} daily football "
            f"and soccer puzzles from {yest_str} (UTC) while strictly excluding today's live challenges "
            f"({today_str} UTC) so daily streaks stay 100% spoiler-free. Every card covers one live Playmaker "
            f"mode—{mode_list_str}—displaying its puzzle number, UTC date, and prompt header before hiding the "
            f"full Transfermarkt-backed solution inside a closed HTML spoiler toggle. Players who missed "
            f"yesterday's board can launch the playable archive first or scan the compact seven-day archive "
            f"table linking directly to every archived board from yesterday through seven days ago across all "
            f"{mode_count} modes. Every puzzle resets simultaneously at 00:00 UTC with verified Transfermarkt "
            f"records updated to June 2026, official UEFA and FIFA match sheets for {linem_name}, and built-in "
            f"VAR appeal checks on VAR-enabled modes with zero sign-up."
        )
        faqs = [
            (
                "Where are Playmaker's daily answers today?",
                "Live answers stay hidden until 00:00 UTC the next day; use /guides/ or yesterday's closed toggles.",
            ),
            (
                "Can I play past puzzles before revealing answers?",
                "Yes. The past 7 days link to playable boards and the monthly archive stores 90 days of recaps.",
            ),
            (
                "How are Playmaker's puzzle answers verified?",
                "Solutions come from Transfermarkt CSV datasets (June 2026) and official UEFA/FIFA match sheets.",
            ),
            (
                "When does Yesterday's Answers update?",
                "Every day at 00:00 UTC as part of Playmaker's daily puzzle pipeline.",
            ),
            (
                "Where can I practice more football trivia without spoilers?",
                "Visit /trivia/ for 60+ verified Easy, Medium, and Hard questions with zero overlap with today.",
            ),
        ]

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.replace(" | Playmaker", ""),
        description=description,
        lang=lang,
        date_modified=today_str,
        itemlist_name=(
            f"Respostas do Playmaker ({yest_str})"
            if is_pt
            else (
                f"Respuestas de Playmaker ({yest_str})"
                if is_es
                else f"Playmaker Yesterday's Answers ({yest_str})"
            )
        ),
        itemlist_items=[
            (
                f"{c.get('name_pt', c['name_en']) if is_pt else (c['name_es'] if is_es else c['name_en'])} #{c['puzzle_num']} ({c['date_str']})",
                f"{SITE_URL}{game_prefix}{c['id']}.html",
            )
            for c in cards
        ],
        breadcrumb_items=[
            ("Início" if is_pt else ("Inicio" if is_es else "Home"), home_url),
            (
                "Respostas de Ontem"
                if is_pt
                else ("Respuestas de Ayer" if is_es else "Yesterday's Answers"),
                canonical_url,
            ),
        ],
        faqs=faqs,
        include_dataset=True,
    )

    cards_html = []
    puzzle_lbl = "DESAFIO" if is_pt else ("RETO" if is_es else "PUZZLE")
    for c in cards:
        col = c["color"]
        mname = (
            c.get("name_pt", c["name_en"]) if is_pt else (c["name_es"] if is_es else c["name_en"])
        )
        prompt = (
            c.get("prompt_pt", c["prompt_en"])
            if is_pt
            else (c["prompt_es"] if is_es else c["prompt_en"])
        )
        bullets = (
            c.get("bullets_pt", c["bullets_en"])
            if is_pt
            else (c["bullets_es"] if is_es else c["bullets_en"])
        )
        live_href = f"{game_prefix}{c['id']}.html"
        d1_href = c.get("href_pt") if is_pt else (c.get("href_es") if is_es else c.get("href_en"))
        toggle_lbl = (
            f"Ver solução (#{c['puzzle_num']})"
            if is_pt
            else (
                f"Ver solución (#{c['puzzle_num']})"
                if is_es
                else f"Reveal answer (#{c['puzzle_num']})"
            )
        )
        play_today_lbl = (
            f"Jogar {mname} de Hoje"
            if is_pt
            else (f"Jugar {mname} de Hoy" if is_es else f"Play Today's {mname}")
        )
        play_yest_lbl = "Jogar ontem" if is_pt else ("Jugar ayer" if is_es else "Play yesterday")
        no_archive_lbl = (
            "Sem arquivo" if is_pt else ("Sin archivo" if is_es else "Archive unavailable")
        )
        d1_action_html = (
            f'<a href="{d1_href}" class="fa-actr" aria-label="{esc(play_yest_lbl)}, {esc(mname)}">'
            f'<i class="material-symbols-outlined" aria-hidden="true">history</i>'
            f"{esc(play_yest_lbl)}</a>"
            if d1_href
            else f'<span class="fa-actr opacity-60">'
            f'<i class="material-symbols-outlined" aria-hidden="true">history</i>'
            f"{esc(no_archive_lbl)}</span>"
        )

        bullet_items = "".join(f"<li>{esc(b)}</li>" for b in bullets)
        hue = accent_hue_from_hex(col)
        cards_html.append(
            f'<article class="fa-acard">'
            f'<div class="fa-ahead">'
            f'<div class="fa-aicon fa-accent-badge-{hue}">'
            f'<i class="material-symbols-outlined" aria-hidden="true">{c["icon"]}</i></div>'
            f'<div><h3 class="fa-atitle fa-accent-{hue}">{esc(mname)}</h3>'
            f'<div class="fa-asub">{puzzle_lbl} #{c["puzzle_num"]} · {esc(c["date_str"])} UTC</div></div>'
            f"</div>"
            f'<p class="fa-aprompt">{esc(prompt)}</p>'
            f'<details class="fa-adetails">'
            f'<summary class="fa-asum"><span class="fa-asum-l">'
            f'<i class="material-symbols-outlined fa-accent-{hue}" aria-hidden="true">visibility</i>'
            f"{esc(toggle_lbl)}</span>"
            f'<i class="material-symbols-outlined fa-chev" aria-hidden="true">expand_more</i></summary>'
            f'<ul class="fa-alist">{bullet_items}</ul></details>'
            f'<div class="fa-afoot">'
            f'<a href="{live_href}" class="fa-actl fa-accent-{hue}">{esc(play_today_lbl)}'
            f'<i class="material-symbols-outlined" aria-hidden="true">arrow_forward</i></a>'
            f"{d1_action_html}"
            f"</div></article>"
        )

    dated_archive_prefix = (
        "/pt/respostas/" if is_pt else ("/es/respuestas/" if is_es else "/answers/")
    )
    recap_links_html = []
    older_by_month = {}
    for day in recap_days:
        d_off = day["offset"]
        d_str = day["date_str"]
        entries = day.get("entries", [])
        if not entries:
            continue
        if d_off <= 7:
            day_tag = (
                f"d{d_off} · {'Ontem' if d_off == 1 else f'Há {d_off} dias'}"
                if is_pt
                else (
                    f"d{d_off} · {'Ayer' if d_off == 1 else f'Hace {d_off} días'}"
                    if is_es
                    else f"d{d_off} · {'Yesterday' if d_off == 1 else f'{d_off} days ago'}"
                )
            )
            count_lbl = (
                f"{len(entries)} soluções"
                if is_pt
                else (f"{len(entries)} soluciones" if is_es else f"{len(entries)} solved boards")
            )
            dated_href = f"{dated_archive_prefix}{d_str}/"
            recap_links_html.append(
                f'<a id="recap-d{d_off}" data-recap-date="{esc(d_str)}" href="{dated_href}" class="fa-dlink">'
                f'<div><div class="fa-asub fa-accent-cyan">{esc(day_tag)}</div>'
                f'<div class="fa-dtitle">{esc(d_str)} UTC</div>'
                f'<div class="fa-asub">{esc(count_lbl)}</div></div>'
                f'<i class="material-symbols-outlined" aria-hidden="true">arrow_forward</i></a>'
            )
        else:
            older_by_month.setdefault(d_str[:7], []).append(d_str)

    month_names_en = (
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    )
    month_names_es = (
        "Enero",
        "Febrero",
        "Marzo",
        "Abril",
        "Mayo",
        "Junio",
        "Julio",
        "Agosto",
        "Septiembre",
        "Octubre",
        "Noviembre",
        "Diciembre",
    )
    month_names_pt = (
        "Janeiro",
        "Fevereiro",
        "Março",
        "Abril",
        "Maio",
        "Junho",
        "Julho",
        "Agosto",
        "Setembro",
        "Outubro",
        "Novembro",
        "Dezembro",
    )
    monthly_groups_html = []
    for ym in sorted(older_by_month.keys(), reverse=True):
        yr_str, mo_str = ym.split("-")
        mo_idx = int(mo_str) - 1
        mo_name = (month_names_pt if is_pt else (month_names_es if is_es else month_names_en))[
            mo_idx
        ]
        dates_in_mo = older_by_month[ym]
        days_lbl = (
            f"{len(dates_in_mo)} {'dia' if len(dates_in_mo) == 1 else 'dias'}"
            if is_pt
            else (
                f"{len(dates_in_mo)} {'día' if len(dates_in_mo) == 1 else 'días'}"
                if is_es
                else f"{len(dates_in_mo)} {'day' if len(dates_in_mo) == 1 else 'days'}"
            )
        )
        day_links = "".join(
            f'<li><a href="{esc(ds)}/" aria-label="{esc(ds[8:])} {esc(mo_name)} {esc(yr_str)}">{esc(ds[8:])}</a></li>'
            for ds in dates_in_mo
        )
        monthly_groups_html.append(
            f'<details class="fa-mgrp" data-archive-month="{esc(ym)}">'
            f'<summary class="fa-qsum">{esc(mo_name)} {esc(yr_str)} ({esc(days_lbl)})'
            f'<i class="material-symbols-outlined fa-chev" aria-hidden="true">expand_more</i></summary>'
            f'<ul role="list" class="fa-mdates">{day_links}</ul></details>'
        )
    monthly_archive_html = ""
    if monthly_groups_html:
        monthly_h3 = (
            f"ARQUIVO MENSAL ({len(recap_days)} DIAS)"
            if is_pt
            else (
                f"ARCHIVO MENSUAL ({len(recap_days)} DÍAS)"
                if is_es
                else f"MONTHLY ARCHIVE ({len(recap_days)} DAYS)"
            )
        )
        monthly_archive_html = (
            f'<div id="monthly-archive" class="space-y-3 pt-2">'
            f'<h3 class="fa-shd-sub font-bold">{esc(monthly_h3)}</h3>'
            f'<div class="space-y-2">{"".join(monthly_groups_html)}</div></div>'
        )

    faq_html = "".join(
        f'<details class="fa-faq"><summary class="fa-qsum">{esc(q)}'
        f'<i class="material-symbols-outlined fa-chev" aria-hidden="true">expand_more</i></summary>'
        f"<p>{esc(a)}</p></details>"
        for q, a in faqs
    )

    secondary_cta_href = (
        TRIVIA_ROUTE["pt_path"]
        if is_pt
        else (TRIVIA_ROUTE["es_path"] if is_es else TRIVIA_ROUTE["en_path"])
    )
    secondary_cta_lbl = (
        "Explorar Banco de Trivia (60+ Perguntas)"
        if is_pt
        else (
            "Explorar Banco de Trivia (60+ Preguntas)"
            if is_es
            else "Explore Football Trivia Bank (60+ Q&As)"
        )
    )

    head_html = hubs_mod.render_head(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        og_type="website",
        compact_jsonld=True,
        extra_stylesheets=(f"{asset_prefix}games/hub-cards.min.css?v={hubs_mod.ASSET_VERSION}",),
    )
    head_html = re.sub(r">\n+<", "><", re.sub(r"\n[ \t]+", "\n", head_html)).strip()
    head_html = re.sub(
        r"<style>(.*?)</style>",
        lambda m: (
            "<style>"
            + re.sub(r"\s*([{:;,}])\s*", r"\1", re.sub(r"\s*\n\s*", "", m.group(1)))
            + "</style>"
        ),
        head_html,
        flags=re.S,
    )
    header_html = re.sub(
        r">\n+<",
        "><",
        re.sub(
            r"\n[ \t]+",
            "\n",
            hubs_mod.render_header(lang, asset_prefix, en_path, es_path, pt_path=pt_path),
        ),
    ).strip()
    footer_html = re.sub(
        r' <span aria-hidden="true">·</span> ',
        '<span aria-hidden="true">·</span>',
        re.sub(
            r">\n+<",
            "><",
            re.sub(r"\n[ \t]+", "\n", hubs_mod.render_footer(lang, asset_prefix)),
        ),
    ).strip()

    crumb_aria = (
        "Trilha de navegação" if is_pt else ("Ruta de navegación" if is_es else "Breadcrumb")
    )
    crumb_home = "Início" if is_pt else ("Inicio" if is_es else "Home")
    crumb_here = (
        "Respostas de Ontem"
        if is_pt
        else ("Respuestas de Ayer" if is_es else "Yesterday's Answers")
    )
    badge_prefix = (
        "SEM SPOILERS DE HOJE · RESUMO"
        if is_pt
        else ("SIN SPOILERS DE HOY · RECAP" if is_es else "SPOILER-SAFE RECAP")
    )
    jump_modes_lbl = (
        f"Ver {mode_count} Modos de Ontem"
        if is_pt
        else (f"Ver {mode_count} Modos de Ayer" if is_es else f"Jump to All {mode_count} Modes")
    )
    dated_cta_lbl = (
        "Arquivos por Data (90 Dias)"
        if is_pt
        else ("Archivos por Fecha (90 Días)" if is_es else "90-Day Dated Archives")
    )
    geo_h2 = (
        "RESUMO DIÁRIO SEM SPOILERS"
        if is_pt
        else ("RESUMEN DIARIO SIN SPOILERS" if is_es else "SPOILER-SAFE DAILY ANSWERS OVERVIEW")
    )
    yest_h2 = (
        "SOLUÇÕES DE ONTEM POR MODO"
        if is_pt
        else ("SOLUCIONES DE AYER POR MODO" if is_es else "YESTERDAY'S SOLUTIONS BY MODE")
    )
    yest_sub = (
        "Toque em cada acordeão para revelar"
        if is_pt
        else ("Toca cada desplegable para revelar" if is_es else "Click any toggle to reveal")
    )
    seven_day_h2 = (
        "ARQUIVOS DE RESPOSTAS POR DATA (7 DIAS)"
        if is_pt
        else (
            "ARCHIVOS DE RESPUESTAS POR FECHA (7 DÍAS)" if is_es else "7-DAY DATED ANSWER ARCHIVES"
        )
    )
    seven_day_sub = (
        "Página dedicada por data UTC · Com tabuleiros jogáveis"
        if is_pt
        else (
            "Página dedicada por fecha UTC · Con tableros jugables"
            if is_es
            else "Dedicated UTC archive pages · With playable boards"
        )
    )
    faq_h2 = (
        "PERGUNTAS FREQUENTES"
        if is_pt
        else ("PREGUNTAS FRECUENTES" if is_es else "FREQUENTLY ASKED QUESTIONS")
    )

    main_html = re.sub(
        r">\n+<",
        "><",
        f"""<main class="fa-hub-main">
<nav aria-label="{crumb_aria}" data-breadcrumb="true" class="fa-crumb">
<a href="{home_href}">{crumb_home}</a>
<span aria-hidden="true">/</span>
<span class="text-on-background">{crumb_here}</span>
</nav>
<section class="hub-hero-glow glass-card fa-ahero">
<div class="fa-abadge">
<span class="material-symbols-outlined text-[16px]" aria-hidden="true">shield</span>
<span>{badge_prefix} · {esc(yest_str)} UTC</span>
</div>
<h1 class="fa-ah1 neon-text-glow">{esc(h1)}</h1>
<p class="font-body text-base sm:text-lg text-on-surface-variant max-w-3xl leading-relaxed">{esc(hero_sub)}</p>
<div class="fa-alock">
<span class="material-symbols-outlined text-[#10b981] text-[20px] shrink-0 mt-0.5" aria-hidden="true">lock</span>
<p class="font-mono text-xs text-on-background leading-relaxed">{esc(spoiler_banner)}</p>
</div>
<div class="flex flex-wrap gap-3 pt-1">
<a href="#yesterday-answers" class="fa-cta-acc">{jump_modes_lbl}</a>
<a href="#seven-day-solutions" class="fa-cta-cyan">{dated_cta_lbl}</a>
<a href="{secondary_cta_href}" class="fa-cta-mut"><span class="material-symbols-outlined text-[16px] text-accent" aria-hidden="true">lightbulb</span>{esc(secondary_cta_lbl)}</a>
</div>
</section>
<section id="geo-direct-answer" class="glass-card fa-abox">
<h2 class="font-title text-sm font-bold uppercase tracking-widest text-accent">{geo_h2}</h2>
<p class="font-body text-base text-on-surface-variant leading-relaxed">{esc(geo_direct_answer)}</p>
</section>
<section id="yesterday-answers" class="space-y-5">
<div class="fa-shd">
<h2 class="fa-h2">{yest_h2} ({esc(yest_str)})</h2>
<span class="fa-shd-sub">{yest_sub}</span>
</div>
<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
{"".join(cards_html)}
</div>
</section>
<section id="seven-day-solutions" class="space-y-4">
<div class="fa-shd">
<h2 class="fa-h2">{seven_day_h2}</h2>
<span class="fa-shd-sub">{seven_day_sub}</span>
</div>
<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
{"".join(recap_links_html)}
</div>
{monthly_archive_html}
</section>
<section id="today-answers-policy" class="glass-card fa-abox-ok">
<h2 class="fa-h2">{esc(today_policy_h2)}</h2>
<p class="font-body text-sm text-on-surface-variant leading-relaxed">{esc(today_policy_body)}</p>
<div class="flex flex-wrap gap-3">
<a href="{guides_href}" class="fa-cta-acc">{esc(guides_cta_lbl)}</a>
<a href="#yesterday-answers" class="fa-cta-mut">{esc(yest_toggles_lbl)}</a>
</div>
</section>""",
    )

    faq_section_html = (
        f'<section id="faq" class="space-y-4">'
        f'<h2 class="fa-afaq-hd">'
        f"{faq_h2}</h2>"
        f'<div class="space-y-3">{faq_html}</div></section>'
    )
    return (
        f'{head_html}<body class="bg-background text-on-background font-body antialiased min-h-screen flex flex-col">'
        f"{header_html}{main_html}{faq_section_html}</main>{footer_html}\n"
    )


def render_dated_answers_archive_page(
    hubs_mod, answers_data, day_entry, prev_date=None, next_date=None, lang="en"
):
    """Renders a dedicated dated spoiler-safe recap page at /answers/YYYY-MM-DD/, /es/respuestas/YYYY-MM-DD/, or /pt/respostas/YYYY-MM-DD/."""
    esc = hubs_mod.esc
    SITE_URL = hubs_mod.SITE_URL

    is_es = lang == "es"
    is_pt = lang == "pt"
    d_off = day_entry["offset"]
    d_str = day_entry["date_str"]
    entries = day_entry.get("entries", [])
    today_str = answers_data["today_str"]
    archive_dates = answers_data["archive_dates"]

    asset_prefix = "../../../" if (is_es or is_pt) else "../../"
    en_path = f"/answers/{d_str}/"
    es_path = f"/es/respuestas/{d_str}/"
    pt_path = f"/pt/respostas/{d_str}/"
    canonical_path = pt_path if is_pt else (es_path if is_es else en_path)
    canonical_url = f"{SITE_URL}{canonical_path}"
    home_url = f"{SITE_URL}/pt/" if is_pt else (f"{SITE_URL}/es/" if is_es else f"{SITE_URL}/")
    home_href = "/pt/" if is_pt else ("/es/" if is_es else "/")
    answers_index_path = (
        ANSWERS_ROUTE["pt_path"]
        if is_pt
        else (ANSWERS_ROUTE["es_path"] if is_es else ANSWERS_ROUTE["en_path"])
    )
    answers_index_url = f"{SITE_URL}{answers_index_path}"
    game_prefix = "/pt/games/" if is_pt else ("/es/games/" if is_es else "/games/")
    dated_prefix = "/pt/respostas/" if is_pt else ("/es/respuestas/" if is_es else "/answers/")

    if is_pt:
        title = f"Respostas Playmaker ({d_str}) | Arquivo"
        description = (
            f"Respostas verificadas no Transfermarkt para {len(entries)} tabuleiros arquivados do "
            f"Playmaker de {d_str} UTC, sem spoilers de hoje"
            + (" e com arquivo jogável." if d_off <= 7 else ".")
        )
        h1 = f"RESPOSTAS DO PLAYMAKER · {d_str}"
        day_label = "Ontem" if d_off == 1 else f"Há {d_off} dias"
        hero_sub = (
            f"Resumo verificado com {len(entries)} soluções de {d_str} UTC ({day_label}). "
            f"Os desafios ativos de hoje ({today_str} UTC) estão estritamente excluídos."
        )
        index_lbl = "Todas as Respostas"
        prev_lbl = f"← {prev_date}" if prev_date else ""
        next_lbl = f"{next_date} →" if next_date else ""
    elif is_es:
        title = f"Respuestas Playmaker ({d_str}) | Archivo"
        description = (
            f"Respuestas verificadas en Transfermarkt para {len(entries)} tableros archivados de "
            f"Playmaker del {d_str} UTC, sin spoilers de hoy"
            + (" y con archivo jugable." if d_off <= 7 else ".")
        )
        h1 = f"RESPUESTAS DE PLAYMAKER · {d_str}"
        day_label = "Ayer" if d_off == 1 else f"Hace {d_off} días"
        hero_sub = (
            f"Recap verificado con {len(entries)} soluciones del {d_str} UTC ({day_label}). "
            f"Los retos activos de hoy ({today_str} UTC) están estrictamente excluidos."
        )
        index_lbl = "Todas las Respuestas"
        prev_lbl = f"← {prev_date}" if prev_date else ""
        next_lbl = f"{next_date} →" if next_date else ""
    else:
        title = f"Playmaker Answers ({d_str}) | Daily Archive"
        description = (
            f"Verified Transfermarkt answers for {len(entries)} archived football boards "
            f"from {d_str} UTC. Zero today spoilers"
            + (", plus playable archive links." if d_off <= 7 else ".")
        )
        h1 = f"PLAYMAKER ANSWERS · {d_str}"
        day_label = "Yesterday" if d_off == 1 else f"{d_off} days ago"
        hero_sub = (
            f"Verified spoiler-safe solutions for {len(entries)} archived boards from {d_str} UTC "
            f"({day_label}). Today's live boards ({today_str} UTC) are strictly excluded."
        )
        index_lbl = "All Answers"
        prev_lbl = f"← {prev_date}" if prev_date else ""
        next_lbl = f"{next_date} →" if next_date else ""

    jsonld_obj = build_collection_page_graph(
        canonical_url=canonical_url,
        name=title.split(" | ")[0],
        description=description,
        lang=lang,
        date_modified=d_str,
        itemlist_name=(
            f"Respostas do Playmaker ({d_str} UTC)"
            if is_pt
            else (
                f"Respuestas de Playmaker ({d_str} UTC)"
                if is_es
                else f"Playmaker Answers ({d_str} UTC)"
            )
        ),
        itemlist_items=[
            (
                f"{e.get('name_pt', e['name_en']) if is_pt else (e['name_es'] if is_es else e['name_en'])} #{e['puzzle_num']} ({d_str})",
                f"{SITE_URL}{game_prefix}{e['id']}.html",
            )
            for e in entries
        ],
        breadcrumb_items=[
            ("Início" if is_pt else ("Inicio" if is_es else "Home"), home_url),
            (
                "Respostas de Ontem"
                if is_pt
                else ("Respuestas de Ayer" if is_es else "Yesterday's Answers"),
                answers_index_url,
            ),
            (f"{d_str} UTC", canonical_url),
        ],
        date_published=d_str,
    )

    puzzle_lbl = "DESAFIO" if is_pt else ("RETO" if is_es else "PUZZLE")
    play_arch_lbl = (
        "Jogar arquivo" if is_pt else ("Jugar archivo" if is_es else "Play archive board")
    )
    no_archive_lbl = (
        "Arquivo indisponível"
        if is_pt
        else ("Archivo no disponible" if is_es else "Archive unavailable")
    )
    cards_html = []
    for entry in entries:
        col = entry["color"]
        mname = (
            entry.get("name_pt", entry["name_en"])
            if is_pt
            else (entry["name_es"] if is_es else entry["name_en"])
        )
        prompt = (
            entry.get("prompt_pt", entry["prompt_en"])
            if is_pt
            else (entry["prompt_es"] if is_es else entry["prompt_en"])
        )
        bullets = (
            entry.get("bullets_pt", entry["bullets_en"])
            if is_pt
            else (entry["bullets_es"] if is_es else entry["bullets_en"])
        )
        arch_href = (
            entry.get("href_pt")
            if is_pt
            else (entry.get("href_es") if is_es else entry.get("href_en"))
        )
        live_href = f"{game_prefix}{entry['id']}.html"
        toggle_lbl = (
            f"Revelar solução ({d_str} · #{entry['puzzle_num']})"
            if is_pt
            else (
                f"Revelar solución ({d_str} · #{entry['puzzle_num']})"
                if is_es
                else f"Reveal solution ({d_str} · #{entry['puzzle_num']})"
            )
        )
        play_today_lbl = (
            f"Jogar {mname} de Hoje"
            if is_pt
            else (f"Jugar {mname} de Hoy" if is_es else f"Play Today's {mname}")
        )
        arch_action_html = (
            f'<a href="{arch_href}" class="fa-actr" aria-label="{esc(play_arch_lbl)}, {esc(mname)}">'
            f'<span class="material-symbols-outlined text-[15px]" aria-hidden="true">history</span>'
            f"<span>{esc(play_arch_lbl)}</span></a>"
            if arch_href
            else f'<span class="fa-actr opacity-60">'
            f'<span class="material-symbols-outlined text-[15px]" aria-hidden="true">history</span>'
            f"<span>{esc(no_archive_lbl)}</span></span>"
        )
        bullet_items = "".join(f"<li>{esc(b)}</li>" for b in bullets)
        hue = accent_hue_from_hex(col)
        cards_html.append(
            f'<article class="fa-acard">'
            f"<div>"
            f'<div class="fa-ahead">'
            f'<div class="fa-aicon fa-accent-badge-{hue}">'
            f'<span class="material-symbols-outlined text-[22px]" aria-hidden="true">{entry["icon"]}</span></div>'
            f'<div><h2 class="fa-atitle fa-accent-{hue}">{esc(mname)}</h2>'
            f'<div class="fa-asub">{puzzle_lbl} #{entry["puzzle_num"]} · {esc(d_str)} UTC</div></div>'
            f"</div>"
            f'<p class="fa-aprompt">{esc(prompt)}</p>'
            f'<details class="fa-adetails">'
            f'<summary class="fa-asum"><span class="fa-asum-l">'
            f'<span class="material-symbols-outlined text-[16px] fa-accent-{hue}" aria-hidden="true">visibility</span>'
            f"<span>{esc(toggle_lbl)}</span></span>"
            f'<span class="material-symbols-outlined fa-chev" aria-hidden="true">expand_more</span></summary>'
            f'<ul class="fa-alist">{bullet_items}</ul></details>'
            f"</div>"
            f'<div class="fa-afoot">'
            f'<a href="{live_href}" class="fa-actl fa-accent-{hue}"><span>{esc(play_today_lbl)}</span>'
            f'<span class="material-symbols-outlined text-[16px]" aria-hidden="true">arrow_forward</span></a>'
            f"{arch_action_html}"
            f"</div></article>"
        )

    nav_buttons = []
    if prev_date:
        nav_buttons.append(
            f'<a rel="prev" href="{dated_prefix}{prev_date}/" class="inline-flex items-center min-h-[44px] px-4 py-2 rounded-xl bg-white/5 border border-white/15 text-on-background font-mono text-xs uppercase tracking-wider hover:border-accent/40 transition-colors">{esc(prev_lbl)}</a>'
        )
    nav_buttons.append(
        f'<a href="{answers_index_path}" class="inline-flex items-center min-h-[44px] px-4 py-2 rounded-xl bg-accent/15 border border-accent/40 text-accent font-mono text-xs uppercase tracking-wider hover:bg-accent/25 transition-colors">{esc(index_lbl)}</a>'
    )
    if next_date:
        nav_buttons.append(
            f'<a rel="next" href="{dated_prefix}{next_date}/" class="inline-flex items-center min-h-[44px] px-4 py-2 rounded-xl bg-white/5 border border-white/15 text-on-background font-mono text-xs uppercase tracking-wider hover:border-accent/40 transition-colors">{esc(next_lbl)}</a>'
        )

    date_pills = []
    window_size = 7
    total_dates = len(archive_dates)
    try:
        curr_idx = archive_dates.index(d_str)
    except ValueError:
        curr_idx = 0
    if total_dates <= window_size:
        start_idx, end_idx = 0, total_dates
    else:
        half = window_size // 2
        start_idx = max(0, min(curr_idx - half, total_dates - window_size))
        end_idx = start_idx + window_size
    for offset_idx in range(start_idx, end_idx):
        adate = archive_dates[offset_idx]
        idx = offset_idx + 1
        is_curr = adate == d_str
        cls = (
            "inline-flex items-center min-h-[44px] px-3 py-1.5 rounded-lg bg-accent/20 border border-accent/50 text-accent font-mono text-xs font-bold"
            if is_curr
            else "inline-flex items-center min-h-[44px] px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-on-surface-variant hover:border-accent/40 hover:text-on-background font-mono text-xs transition-colors"
        )
        aria = ' aria-current="page"' if is_curr else ""
        date_pills.append(
            f'<a href="{dated_prefix}{adate}/" class="{cls}"{aria}>d{idx} · {esc(adate)}</a>'
        )

    head_html = hubs_mod.render_head(
        lang=lang,
        title=title,
        description=description,
        canonical_path=canonical_path,
        en_path=en_path,
        es_path=es_path,
        pt_path=pt_path,
        asset_prefix=asset_prefix,
        jsonld_obj=jsonld_obj,
        og_type="website",
        compact_jsonld=True,
        extra_stylesheets=(f"{asset_prefix}games/hub-cards.min.css?v={hubs_mod.ASSET_VERSION}",),
    )
    header_html = hubs_mod.render_header(lang, asset_prefix, en_path, es_path, pt_path=pt_path)
    footer_html = hubs_mod.render_footer(lang, asset_prefix)

    dated_crumb_aria = (
        "Trilha de navegação" if is_pt else ("Ruta de navegación" if is_es else "Breadcrumb")
    )
    dated_crumb_home = "Início" if is_pt else ("Inicio" if is_es else "Home")
    dated_crumb_answers = (
        "Respostas de Ontem"
        if is_pt
        else ("Respuestas de Ayer" if is_es else "Yesterday's Answers")
    )
    dated_badge = (
        "ARQUIVO SEM SPOILERS"
        if is_pt
        else ("ARCHIVO SIN SPOILERS" if is_es else "SPOILER-SAFE ARCHIVE")
    )
    dated_nav_aria = (
        "Navegação por data" if is_pt else ("Navegación por fecha" if is_es else "Date navigation")
    )
    nearby_h2 = (
        "DATAS PRÓXIMAS DO ARQUIVO"
        if is_pt
        else ("FECHAS CERCANAS DEL ARCHIVO" if is_es else "NEARBY ARCHIVE DATES")
    )

    return f"""{head_html}
<body class="bg-background text-on-background font-body antialiased min-h-screen flex flex-col">
{header_html}
<main class="flex-1 pt-24 pb-12 px-4 sm:px-6 max-w-6xl mx-auto w-full space-y-10">
<nav aria-label="{dated_crumb_aria}" data-breadcrumb="true" class="flex flex-wrap items-center gap-2 font-mono text-xs text-on-surface-variant">
<a href="{home_href}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-accent transition-colors">{dated_crumb_home}</a>
<span aria-hidden="true">/</span>
<a href="{answers_index_path}" class="inline-flex items-center justify-center min-w-[44px] min-h-[44px] px-1 hover:text-accent transition-colors">{dated_crumb_answers}</a>
<span aria-hidden="true">/</span>
<span class="text-on-background">{esc(d_str)} UTC</span>
</nav>
<section class="hub-hero-glow glass-card rounded-3xl p-6 sm:p-10 border border-white/10 space-y-5">
<div class="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-accent/15 border border-accent/40 font-mono text-xs text-accent uppercase tracking-widest">
<span class="material-symbols-outlined text-[16px]" aria-hidden="true">calendar_today</span>
<span>{dated_badge} · {esc(d_str)} UTC · d{d_off}</span>
</div>
<h1 class="font-headline text-4xl sm:text-5xl italic uppercase tracking-tight text-on-background neon-text-glow">{esc(h1)}</h1>
<p class="font-body text-base sm:text-lg text-on-surface-variant max-w-3xl leading-relaxed">{esc(hero_sub)}</p>
<nav aria-label="{dated_nav_aria}" class="flex flex-wrap items-center gap-3 pt-1">
{"".join(nav_buttons)}
</nav>
</section>
<section id="dated-answers" data-archive-date="{esc(d_str)}" class="space-y-5">
<div class="grid grid-cols-1 md:grid-cols-2 gap-4">
{chr(10).join(cards_html)}
</div>
</section>
<section class="glass-card rounded-2xl p-5 border border-white/10 space-y-3">
<h2 class="font-title text-sm font-bold uppercase tracking-widest text-on-surface-variant">{nearby_h2}</h2>
<div class="flex flex-wrap gap-2">
{"".join(date_pills)}
</div>
</section>
</main>
{footer_html}
"""


_DATED_ARCHIVE_DIR_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DATED_ARCHIVE_RETENTION_DAYS = 90


def _parse_iso_date(value):
    """Parses a YYYY-MM-DD string or date/datetime object into a date, returning None if invalid."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if hasattr(value, "year") and hasattr(value, "month") and hasattr(value, "day"):
        return value
    if isinstance(value, str) and _DATED_ARCHIVE_DIR_RE.match(value):
        try:
            return date.fromisoformat(value)
        except ValueError:
            return None
    return None


_LEGACY_DATED_REDIRECT_SOURCE_RE = re.compile(
    r"^/(?:answers|es/respuestas|pt/respostas)/\d{4}-\d{2}-\d{2}/?$"
)


def _digit_class(lo: int, hi: int) -> str:
    if lo == hi:
        return str(lo)
    if lo == 0 and hi == 9:
        return r"\d"
    if hi - lo == 1:
        return f"[{lo}{hi}]"
    return f"[{lo}-{hi}]"


def _int_range_lt_branches(n: int, width: int) -> list[str]:
    """Returns RE2 branches matching all zero-padded `width`-digit integers in [0, n)."""
    if n <= 0:
        return []
    s = f"{n:0{width}d}"
    branches = []
    for i, ch in enumerate(s):
        d = int(ch)
        if d == 0:
            continue
        rem = width - i - 1
        suffix = r"\d" * rem if rem <= 1 else rf"\d{{{rem}}}"
        branches.append(f"{s[:i]}{_digit_class(0, d - 1)}{suffix}")
    return branches


def _two_digit_1_to_max(max_val: int) -> str:
    """Returns a compact RE2 pattern matching zero-padded 2-digit integers in [1, max_val]."""
    if max_val < 1:
        return ""
    if max_val <= 9:
        return f"0{_digit_class(1, max_val)}"
    tens = max_val // 10
    ones = max_val % 10
    parts = ["0[1-9]"]
    for t in range(1, tens):
        parts.append(rf"{t}\d")
    parts.append(f"{tens}{_digit_class(0, ones)}")
    return "(?:" + "|".join(parts) + ")"


def build_before_date_re2_pattern(cutoff_dt) -> str:
    """Builds a compact RE2 pattern matching any YYYY-MM-DD strictly before `cutoff_dt`."""
    dt = _parse_iso_date(cutoff_dt)
    if dt is None:
        raise ValueError(f"Invalid cutoff date: {cutoff_dt!r}")
    year_branches = _int_range_lt_branches(dt.year, 4)
    parts = []
    if year_branches:
        year_alt = (
            year_branches[0] if len(year_branches) == 1 else "(?:" + "|".join(year_branches) + ")"
        )
        parts.append(rf"{year_alt}-\d{{2}}-\d{{2}}")
    same_year_parts = []
    if dt.month > 1:
        same_year_parts.append(rf"{_two_digit_1_to_max(dt.month - 1)}-\d{{2}}")
    if dt.day > 1:
        same_year_parts.append(f"{dt.month:02d}-{_two_digit_1_to_max(dt.day - 1)}")
    if same_year_parts:
        sy_alt = (
            same_year_parts[0]
            if len(same_year_parts) == 1
            else "(?:" + "|".join(same_year_parts) + ")"
        )
        parts.append(f"{dt.year:04d}-{sy_alt}")
    return parts[0] if len(parts) == 1 else "(?:" + "|".join(parts) + ")"


def _is_retired_archive_redirect_rule(rule) -> bool:
    if not isinstance(rule, dict):
        return False
    dest = rule.get("destination")
    if dest not in ("/answers/", "/es/respuestas/", "/pt/respostas/"):
        return False
    src = rule.get("source")
    if isinstance(src, str) and _LEGACY_DATED_REDIRECT_SOURCE_RE.match(src):
        return True
    rx = rule.get("regex")
    if isinstance(rx, str) and (
        rx.startswith("^/answers/")
        or rx.startswith("^/es/respuestas/")
        or rx.startswith("^/pt/respostas/")
    ):
        return True
    return False


def register_retired_dated_archive_redirects(root_dir, retired_dates=None, cutoff_date=None):
    """Syncs 3 constant-size RE2 regex 301 rules in firebase.json for dates strictly before cutoff_dt."""
    cutoff_dt = _parse_iso_date(cutoff_date)
    if cutoff_dt is None:
        parsed_retired = [
            dt for d in (retired_dates or ()) if (dt := _parse_iso_date(d)) is not None
        ]
        if not parsed_retired:
            return []
        cutoff_dt = max(parsed_retired) + timedelta(days=1)

    firebase_path = os.path.join(root_dir, "firebase.json")
    if not os.path.isfile(firebase_path):
        return []
    with open(firebase_path, encoding="utf-8") as f:
        config = json.load(f)
    hosting = config.setdefault("hosting", {})
    redirects = hosting.setdefault("redirects", [])

    before_re = build_before_date_re2_pattern(cutoff_dt)
    desired_rules = [
        {
            "regex": f"^/answers/{before_re}/?$",
            "destination": "/answers/",
            "type": 301,
        },
        {
            "regex": f"^/es/respuestas/{before_re}/?$",
            "destination": "/es/respuestas/",
            "type": 301,
        },
        {
            "regex": f"^/pt/respostas/{before_re}/?$",
            "destination": "/pt/respostas/",
            "type": 301,
        },
    ]

    existing_archive_rules = [r for r in redirects if _is_retired_archive_redirect_rule(r)]
    if existing_archive_rules == desired_rules:
        return []

    filtered = [r for r in redirects if not _is_retired_archive_redirect_rule(r)]
    insert_idx = next(
        (
            i
            for i, r in enumerate(filtered)
            if isinstance(r, dict)
            and isinstance(r.get("source"), str)
            and r.get("source").startswith("/templates/")
        ),
        len(filtered),
    )
    for offset, rule in enumerate(desired_rules):
        filtered.insert(insert_idx + offset, rule)
    hosting["redirects"] = filtered
    with open(firebase_path, "w", encoding="utf-8") as f:
        json.dump(config, f, indent=2, ensure_ascii=False)
        f.write("\n")
    return desired_rules


def prune_stale_dated_archives(
    root_dir,
    valid_dates,
    reference_date=None,
    retention_days=DATED_ARCHIVE_RETENTION_DAYS,
    sync_firebase_redirects=True,
):
    """Removes YYYY-MM-DD directories under answers/, es/respuestas/, and pt/respostas/ outside the rolling retention window."""
    keep = set(valid_dates or ())
    ref_dt = _parse_iso_date(reference_date)
    if ref_dt is None:
        parsed_valid = [dt for d in keep if (dt := _parse_iso_date(d)) is not None]
        if parsed_valid:
            ref_dt = max(parsed_valid) + timedelta(days=1)
        else:
            ref_dt = datetime.now(UTC).date()
    cutoff_dt = ref_dt - timedelta(days=max(int(retention_days), 1))

    removed = []
    retired_dates = set()
    for base_rel in ("answers", os.path.join("es", "respuestas"), os.path.join("pt", "respostas")):
        base_dir = os.path.join(root_dir, base_rel)
        if not os.path.isdir(base_dir):
            continue
        for entry in sorted(os.listdir(base_dir)):
            if not _DATED_ARCHIVE_DIR_RE.match(entry):
                continue
            full_path = os.path.join(base_dir, entry)
            if not os.path.isdir(full_path):
                continue
            if entry in keep:
                continue
            entry_dt = _parse_iso_date(entry)
            if entry_dt is not None and cutoff_dt <= entry_dt < ref_dt:
                continue
            shutil.rmtree(full_path)
            removed.append(os.path.join(base_rel, entry))
            if entry_dt is not None and entry_dt < cutoff_dt:
                retired_dates.add(entry)

    if sync_firebase_redirects:
        register_retired_dated_archive_redirects(
            root_dir, sorted(retired_dates), cutoff_date=cutoff_dt
        )
    return removed


def generate_trivia_and_answer_hubs(
    hubs_mod, root_dir, games, puzzle_for_offset_fn=None, build_date=None
):
    live_puzzles = read_live_compiled_puzzles(root_dir, games)
    if build_date is not None:
        resolved_date = build_date
    else:
        resolved_date = (
            infer_build_date_from_live_games(root_dir, games, live_puzzles=live_puzzles)
            or datetime.now(UTC).date()
        )
    resolved_fn = puzzle_for_offset_fn or _default_puzzle_for_offset(
        root_dir, base_date=resolved_date
    )

    exclusion_ctx = collect_today_exclusion_context(games, resolved_fn, live_puzzles=live_puzzles)
    questions_by_diff = build_curated_trivia_questions(root_dir, exclusion_ctx, games=games)
    answers_data = build_yesterday_answers_data(
        games, resolved_fn, resolved_date, root_dir=root_dir, live_puzzles=live_puzzles
    )
    answers_data["games"] = games

    written = []
    date_modified = resolved_date.isoformat()
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            TRIVIA_ROUTE["en_path"],
            lambda dm: render_trivia_hub(
                hubs_mod, questions_by_diff, games, lang="en", date_modified=dm
            ),
            build_date=date_modified,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            TRIVIA_ROUTE["es_path"],
            lambda dm: render_trivia_hub(
                hubs_mod, questions_by_diff, games, lang="es", date_modified=dm
            ),
            build_date=date_modified,
        )
    )
    written.append(
        hubs_mod.write_manifest_page(
            root_dir,
            TRIVIA_ROUTE["pt_path"],
            lambda dm: render_trivia_hub(
                hubs_mod, questions_by_diff, games, lang="pt", date_modified=dm
            ),
            build_date=date_modified,
        )
    )
    written.append(
        hubs_mod.write_page(
            root_dir,
            ANSWERS_ROUTE["en_path"],
            render_answers_hub(hubs_mod, answers_data, lang="en"),
        )
    )
    written.append(
        hubs_mod.write_page(
            root_dir,
            ANSWERS_ROUTE["es_path"],
            render_answers_hub(hubs_mod, answers_data, lang="es"),
        )
    )
    written.append(
        hubs_mod.write_page(
            root_dir,
            ANSWERS_ROUTE["pt_path"],
            render_answers_hub(hubs_mod, answers_data, lang="pt"),
        )
    )

    recap_days = answers_data.get("recap_days", [])
    for idx, day_entry in enumerate(recap_days):
        d_str = day_entry["date_str"]
        # recap_days is ordered d1 (newest) .. dN (oldest)
        next_date = recap_days[idx - 1]["date_str"] if idx > 0 else None
        prev_date = recap_days[idx + 1]["date_str"] if idx + 1 < len(recap_days) else None
        written.append(
            hubs_mod.write_page(
                root_dir,
                f"/answers/{d_str}/",
                render_dated_answers_archive_page(
                    hubs_mod,
                    answers_data,
                    day_entry,
                    prev_date=prev_date,
                    next_date=next_date,
                    lang="en",
                ),
            )
        )
        written.append(
            hubs_mod.write_page(
                root_dir,
                f"/es/respuestas/{d_str}/",
                render_dated_answers_archive_page(
                    hubs_mod,
                    answers_data,
                    day_entry,
                    prev_date=prev_date,
                    next_date=next_date,
                    lang="es",
                ),
            )
        )
        written.append(
            hubs_mod.write_page(
                root_dir,
                f"/pt/respostas/{d_str}/",
                render_dated_answers_archive_page(
                    hubs_mod,
                    answers_data,
                    day_entry,
                    prev_date=prev_date,
                    next_date=next_date,
                    lang="pt",
                ),
            )
        )

    prune_stale_dated_archives(
        root_dir,
        answers_data["archive_dates"],
        reference_date=resolved_date,
    )
    return written

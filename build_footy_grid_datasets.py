#!/usr/bin/env python3
"""
build_footy_grid_datasets.py — Deterministic 360-day 3x3 Football Grid Generator
================================================================================
Reads local verified datasets:
  - .player_career_db.pkl (merged via scripts/player_catalog_cache.py)
  - data/league_membership_index.json
  - data/honours_registry.json
  - all_players.json

Generates 360 unique, deterministic, solvable 3x3 football grids and writes
``daily_footy_grid_games.csv``.

Guarantees for every puzzle:
  - 3 row criteria and 3 column criteria mixing clubs, nationalities, leagues, and honours
  - All 9 cell intersections have >= 5 distinct canonical verified players
  - Every cell contains at least 1 recognizable star player (signal >= 15M EUR)
  - A valid 9-distinct-player bipartite matching exists across the 9 cells
  - Full EN, ES, and PT localized labels for every criterion
"""

from __future__ import annotations

import csv
import json
import os
import random
from typing import Any

from scripts import i18n_locale
from scripts.alias_utils import normalize_entity_id, normalize_search_text
from scripts.dataset_source_loader import get_post_cutoff_clubs_by_player
from scripts.nationality_utils import normalize_nationality
from scripts.player_catalog_cache import (
    load_canonical_all_players,
    load_json_cached,
    load_merged_career_db_cached,
)

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
OUTPUT_CSV = os.path.join(ROOT_DIR, "daily_footy_grid_games.csv")
ALL_PLAYERS_PATH = os.path.join(ROOT_DIR, "all_players.json")
HONOURS_REGISTRY_PATH = os.path.join(ROOT_DIR, "data", "honours_registry.json")
LEAGUE_MEMBERSHIP_INDEX_PATH = os.path.join(ROOT_DIR, "data", "league_membership_index.json")

CYCLE_LENGTH = 360
MIN_CELL_PLAYERS = 5
MIN_STAR_SIGNAL = 15_000_000
RANDOM_SEED = 20260710

# Career DB club key aliases matching build_this_and_that_datasets.py
CLUB_CAREER_DB_ALIASES: dict[str, tuple[str, ...]] = {
    "Athletic Club": ("Athletic", "Athletic Bilbao", "Athletic Club"),
    "Eintracht Frankfurt": ("Frankfurt", "E. Frankfurt", "Eintracht Frankfurt"),
    "VfB Stuttgart": ("Stuttgart", "VfB Stuttgart"),
    "Tottenham Hotspur": ("Tottenham", "Tottenham Hotspur"),
    "Monaco": ("AS Monaco", "Monaco"),
    "Fenerbahçe": ("Fenerbahçe", "Fenerbahce"),
    "Hamburger SV": ("Hamburger", "Hamburg", "Hamburger SV"),
    "Zenit St. Petersburg": ("Zenit S-Pb", "Zenit Saint Petersburg", "Zenit St. Petersburg"),
    "Schalke 04": ("Schalke", "Schalke 04", "FC Schalke 04"),
    "Atletico Madrid": ("Atlético Madrid", "Atletico Madrid"),
    "Roma": ("AS Roma", "Roma"),
    "Lazio": ("SS Lazio", "Lazio"),
    "Marseille": ("Olympique de Marseille", "Marseille"),
    "Lyon": ("Olympique Lyonnais", "Lyon"),
    "Inter": ("Inter Milan", "Inter"),
}

# Curated elite clubs with domestic league tag (to prevent trivial club x own-league cells)
# Tuple: (canonical_name, display_en, display_es, display_pt, domestic_comp_id)
GRID_CLUBS: tuple[tuple[str, str, str, str, str], ...] = (
    ("Real Madrid", "Real Madrid", "Real Madrid", "Real Madrid", "ES1"),
    ("Barcelona", "Barcelona", "Barcelona", "Barcelona", "ES1"),
    ("Atletico Madrid", "Atlético Madrid", "Atlético de Madrid", "Atlético de Madrid", "ES1"),
    ("Sevilla", "Sevilla", "Sevilla", "Sevilla", "ES1"),
    ("Valencia", "Valencia", "Valencia", "Valencia", "ES1"),
    ("Villarreal", "Villarreal", "Villarreal", "Villarreal", "ES1"),
    ("Real Betis", "Real Betis", "Real Betis", "Real Betis", "ES1"),
    ("Real Sociedad", "Real Sociedad", "Real Sociedad", "Real Sociedad", "ES1"),
    ("Manchester United", "Man United", "Man United", "Man United", "GB1"),
    ("Manchester City", "Man City", "Man City", "Man City", "GB1"),
    ("Liverpool", "Liverpool", "Liverpool", "Liverpool", "GB1"),
    ("Chelsea", "Chelsea", "Chelsea", "Chelsea", "GB1"),
    ("Arsenal", "Arsenal", "Arsenal", "Arsenal", "GB1"),
    ("Tottenham Hotspur", "Tottenham", "Tottenham", "Tottenham", "GB1"),
    ("Newcastle United", "Newcastle", "Newcastle", "Newcastle", "GB1"),
    ("Everton", "Everton", "Everton", "Everton", "GB1"),
    ("Aston Villa", "Aston Villa", "Aston Villa", "Aston Villa", "GB1"),
    ("West Ham United", "West Ham", "West Ham", "West Ham", "GB1"),
    ("Leicester City", "Leicester City", "Leicester City", "Leicester City", "GB1"),
    ("Bayern Munich", "Bayern Munich", "Bayern Múnich", "Bayern de Munique", "L1"),
    ("Borussia Dortmund", "Dortmund", "Dortmund", "Dortmund", "L1"),
    ("Bayer Leverkusen", "Leverkusen", "Leverkusen", "Leverkusen", "L1"),
    ("RB Leipzig", "RB Leipzig", "RB Leipzig", "RB Leipzig", "L1"),
    ("Schalke 04", "Schalke 04", "Schalke 04", "Schalke 04", "L1"),
    ("Eintracht Frankfurt", "Frankfurt", "Frankfurt", "Frankfurt", "L1"),
    ("Juventus", "Juventus", "Juventus", "Juventus", "IT1"),
    ("Inter", "Inter Milan", "Inter de Milán", "Inter de Milão", "IT1"),
    ("AC Milan", "AC Milan", "AC Milan", "AC Milan", "IT1"),
    ("Roma", "AS Roma", "AS Roma", "AS Roma", "IT1"),
    ("Napoli", "Napoli", "Nápoles", "Napoli", "IT1"),
    ("Lazio", "Lazio", "Lazio", "Lazio", "IT1"),
    ("Fiorentina", "Fiorentina", "Fiorentina", "Fiorentina", "IT1"),
    ("Atalanta", "Atalanta", "Atalanta", "Atalanta", "IT1"),
    ("Paris Saint-Germain", "PSG", "PSG", "PSG", "FR1"),
    ("Marseille", "Marseille", "Marsella", "Olympique de Marselha", "FR1"),
    ("Lyon", "Lyon", "Lyon", "Lyon", "FR1"),
    ("Monaco", "AS Monaco", "AS Mónaco", "AS Mônaco", "FR1"),
    ("Lille", "Lille", "Lille", "Lille", "FR1"),
    ("Benfica", "Benfica", "Benfica", "Benfica", "PO1"),
    ("Porto", "FC Porto", "FC Porto", "FC Porto", "PO1"),
    ("Sporting CP", "Sporting CP", "Sporting CP", "Sporting CP", "PO1"),
    ("Ajax", "Ajax", "Ajax", "Ajax", "NL1"),
    ("PSV Eindhoven", "PSV", "PSV", "PSV", "NL1"),
    ("Galatasaray", "Galatasaray", "Galatasaray", "Galatasaray", "TR1"),
    ("Fenerbahçe", "Fenerbahçe", "Fenerbahçe", "Fenerbahçe", "TR1"),
)

GRID_NATIONS: tuple[str, ...] = (
    "Spain",
    "France",
    "Brazil",
    "Argentina",
    "England",
    "Germany",
    "Italy",
    "Portugal",
    "Netherlands",
    "Belgium",
    "Croatia",
    "Uruguay",
    "Colombia",
    "Poland",
    "Denmark",
    "Sweden",
    "Switzerland",
    "Serbia",
    "Morocco",
    "Senegal",
    "Nigeria",
    "Ivory Coast",
    "Mexico",
    "USA",
)

# Competitions from data/league_membership_index.json
# Tuple: (comp_id, label_en, label_es, label_pt)
GRID_LEAGUES: tuple[tuple[str, str, str, str], ...] = (
    ("GB1", "Premier League", "Premier League", "Premier League"),
    ("ES1", "La Liga", "La Liga", "La Liga"),
    ("IT1", "Serie A", "Serie A", "Serie A"),
    ("L1", "Bundesliga", "Bundesliga", "Bundesliga"),
    ("FR1", "Ligue 1", "Ligue 1", "Ligue 1"),
    ("MLS1", "MLS", "MLS", "MLS"),
    ("SA1", "Saudi Pro League", "Liga Saudí", "Liga Saudita"),
    ("CL", "Champions League", "Champions League", "Champions League"),
    ("EL", "Europa League", "Europa League", "Europa League"),
    ("BRA1", "Brasileirão", "Brasileirão", "Brasileirão"),
    ("CLI", "Copa Libertadores", "Copa Libertadores", "Copa Libertadores"),
)

# Honours from data/honours_registry.json
# Tuple: (honour_id, label_en, label_es, label_pt)
GRID_HONOURS: tuple[tuple[str, str, str, str], ...] = (
    ("ucl_winner", "UCL Winner", "Campeón UCL", "Campeão da UCL"),
    ("world_cup_winner", "World Cup Winner", "Campeón Mundial", "Campeão Mundial"),
    ("ballon_dor", "Ballon d'Or", "Balón de Oro", "Bola de Ouro"),
)


def _player_signal(rec: dict[str, Any]) -> int:
    """Returns the combined popularity/market signal anchored to autocomplete_weight & peak_market_value."""
    best = 0
    for key in ("autocomplete_weight", "peak_market_value", "MarketValue"):
        raw = rec.get(key)
        if raw is None or isinstance(raw, bool):
            continue
        try:
            val = int(raw)
        except (TypeError, ValueError):
            continue
        if val > best:
            best = val
    return best


def _canonical_pid_key(raw_pid: Any) -> str | None:
    pid = normalize_entity_id(raw_pid)
    if pid is None:
        return None
    s = str(pid).strip()
    return s if s else None


def _coerce_pid_for_json(pid_key: str) -> int | str:
    if pid_key.isdigit():
        return int(pid_key)
    return pid_key


def has_distinct_9_assignment(cell_sets: list[set[str]] | list[frozenset[str]]) -> bool:
    """Returns True iff there exists an injective assignment choosing 1 distinct player per cell."""
    if len(cell_sets) != 9:
        return False
    # Order cells by smallest pool first (MRV heuristic) for instant backtracking/augmenting paths
    order = sorted(range(9), key=lambda i: len(cell_sets[i]))
    match_player_to_cell: dict[str, int] = {}

    def _dfs(cell_idx: int, visited: set[str]) -> bool:
        for pid in cell_sets[cell_idx]:
            if pid in visited:
                continue
            visited.add(pid)
            prev_cell = match_player_to_cell.get(pid)
            if prev_cell is None or _dfs(prev_cell, visited):
                match_player_to_cell[pid] = cell_idx
                return True
        return False

    for ci in order:
        if not cell_sets[ci]:
            return False
        if not _dfs(ci, set()):
            return False
    return len(match_player_to_cell) == 9


def _build_criteria_catalog(
    root_dir: str = ROOT_DIR,
) -> tuple[list[dict[str, Any]], dict[str, dict[str, Any]]]:
    """Loads local datasets and returns (criteria_list, player_meta_by_pid_str)."""
    all_players_path = os.path.join(root_dir, "all_players.json")
    honours_path = os.path.join(root_dir, "data", "honours_registry.json")
    league_idx_path = os.path.join(root_dir, "data", "league_membership_index.json")

    canonical_entries = load_canonical_all_players(all_players_path, root_dir=root_dir)
    # Build canonical pid_str -> player metadata map from all_players.json
    player_meta: dict[str, dict[str, Any]] = {}
    pids_by_norm_name: dict[str, list[str]] = {}
    pids_by_nation: dict[str, set[str]] = {}

    for entry in canonical_entries:
        pid_key = _canonical_pid_key(entry.get("player_id"))
        name = str(entry.get("Name") or entry.get("name") or "").strip()
        if not pid_key or not name:
            continue
        sig = _player_signal(entry)
        nat_raw = str(entry.get("Nationality") or "").strip()
        nat_norm = normalize_nationality(nat_raw) if nat_raw else ""
        existing = player_meta.get(pid_key)
        if existing is None or sig > existing["signal"]:
            player_meta[pid_key] = {
                "pid_key": pid_key,
                "pid_json": _coerce_pid_for_json(pid_key),
                "name": name,
                "nationality": nat_norm or nat_raw,
                "signal": sig,
            }
        norm_name = normalize_search_text(name)
        if norm_name:
            pids_by_norm_name.setdefault(norm_name, []).append(pid_key)
        if nat_norm:
            pids_by_nation.setdefault(nat_norm, set()).add(pid_key)

    # Sort homonym lists by descending signal so honour name resolution picks the iconic player
    for norm_name, pid_list in pids_by_norm_name.items():
        deduped = list(dict.fromkeys(pid_list))
        deduped.sort(key=lambda pk: (-player_meta[pk]["signal"], pk))
        pids_by_norm_name[norm_name] = deduped

    # 1. Clubs from merged career DB (.player_career_db.pkl + historical_careers.json + post-cutoff deltas)
    merged_db = load_merged_career_db_cached(base_dir=root_dir)
    club_to_entities = merged_db[2] if len(merged_db) > 2 else {}
    entity_to_name = merged_db[3] if len(merged_db) > 3 else {}
    post_cutoff_by_club: dict[str, set[str]] = {}
    for pid_str, club_id_map in get_post_cutoff_clubs_by_player(root_dir=root_dir).items():
        if pid_str in player_meta:
            for cname in club_id_map.values():
                if cname:
                    post_cutoff_by_club.setdefault(cname, set()).add(pid_str)

    criteria: list[dict[str, Any]] = []

    for canon_club, label_en, label_es, label_pt, dom_comp in GRID_CLUBS:
        aliases = CLUB_CAREER_DB_ALIASES.get(canon_club, (canon_club,))
        club_pids: set[str] = set()
        for alias_key in aliases:
            raw_entities = club_to_entities.get(alias_key) or ()
            for ent in raw_entities:
                pk = _canonical_pid_key(ent)
                if pk and pk in player_meta:
                    club_pids.add(pk)
                elif ent in entity_to_name:
                    nm = normalize_search_text(entity_to_name[ent])
                    if nm in pids_by_norm_name:
                        club_pids.add(pids_by_norm_name[nm][0])
            club_pids.update(post_cutoff_by_club.get(alias_key, ()))
        if len(club_pids) >= 20:
            criteria.append(
                {
                    "id": f"club:{canon_club}",
                    "type": "club",
                    "label_en": label_en,
                    "label_es": label_es,
                    "label_pt": label_pt,
                    "domestic_comp": dom_comp,
                    "players": frozenset(club_pids),
                }
            )

    # 2. Nationalities from all_players.json
    for nation_en in GRID_NATIONS:
        nat_key = normalize_nationality(nation_en)
        nat_pids = pids_by_nation.get(nat_key, set())
        if len(nat_pids) >= 30:
            criteria.append(
                {
                    "id": f"nation:{nation_en}",
                    "type": "nation",
                    "label_en": nation_en,
                    "label_es": i18n_locale.translate_nationality(nation_en, "es"),
                    "label_pt": i18n_locale.translate_nationality(nation_en, "pt"),
                    "domestic_comp": "",
                    "players": frozenset(nat_pids),
                }
            )

    # 3. Leagues from data/league_membership_index.json
    league_data = load_json_cached(league_idx_path) if os.path.exists(league_idx_path) else {}
    competitions = league_data.get("competitions", {}) if isinstance(league_data, dict) else {}
    for comp_id, label_en, label_es, label_pt in GRID_LEAGUES:
        comp_obj = competitions.get(comp_id)
        if not isinstance(comp_obj, dict):
            continue
        raw_pids = comp_obj.get("player_ids") or []
        league_pids = {
            pk
            for raw_id in raw_pids
            if (pk := _canonical_pid_key(raw_id)) is not None and pk in player_meta
        }
        if len(league_pids) >= 30:
            criteria.append(
                {
                    "id": f"league:{comp_id}",
                    "type": "league",
                    "label_en": label_en,
                    "label_es": label_es,
                    "label_pt": label_pt,
                    "domestic_comp": comp_id,
                    "players": frozenset(league_pids),
                }
            )

    # 4. Honours from data/honours_registry.json
    honours_data = load_json_cached(honours_path) if os.path.exists(honours_path) else {}
    honours_by_id = {
        h.get("id"): h
        for h in (honours_data.get("honours", []) if isinstance(honours_data, dict) else [])
        if isinstance(h, dict) and h.get("id")
    }
    for h_id, label_en, label_es, label_pt in GRID_HONOURS:
        h_obj = honours_by_id.get(h_id)
        if not h_obj:
            continue
        h_pids: set[str] = set()
        raw_entries = h_obj.get("entries")
        if isinstance(raw_entries, list):
            for entry in raw_entries:
                if not isinstance(entry, dict):
                    continue
                pk = _canonical_pid_key(entry.get("player_id"))
                if pk and pk in player_meta:
                    h_pids.add(pk)
        else:
            # Fallback to name lookup only when an honour object has no entries list
            # (for example, in synthetic test fixtures).
            for raw_name in h_obj.get("players") or []:
                nm = normalize_search_text(raw_name)
                if nm and nm in pids_by_norm_name:
                    h_pids.add(pids_by_norm_name[nm][0])
        if len(h_pids) >= 20:
            criteria.append(
                {
                    "id": f"honour:{h_id}",
                    "type": "honour",
                    "label_en": label_en,
                    "label_es": label_es,
                    "label_pt": label_pt,
                    "domestic_comp": "",
                    "players": frozenset(h_pids),
                }
            )

    return criteria, player_meta


def _pair_allowed(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """Rejects redundant or nonsensical row x col axis pairs."""
    if a["id"] == b["id"]:
        return False
    # Never pair a nation with another nation (virtually empty / dual-citizenship ambiguity)
    if a["type"] == "nation" and b["type"] == "nation":
        return False
    # Never pair a club with its own domestic league (trivial subset)
    if a["type"] == "club" and b["type"] == "league" and a["domestic_comp"] == b["domestic_comp"]:
        return False
    if b["type"] == "club" and a["type"] == "league" and b["domestic_comp"] == a["domestic_comp"]:
        return False
    # Avoid pairing two honours on the same cell (e.g. Ballon d'Or x World Cup can be tiny)
    if a["type"] == "honour" and b["type"] == "honour":
        return False
    # Avoid pairing Champions League / Europa League with UCL Winner (redundant subset)
    if {a["id"], b["id"]} == {"league:CL", "honour:ucl_winner"}:
        return False
    return True


def _build_pair_cache(
    criteria: list[dict[str, Any]], player_meta: dict[str, dict[str, Any]]
) -> dict[tuple[str, str], frozenset[str]]:
    """Precomputes all valid (criterion_a, criterion_b) intersections with >= MIN_CELL_PLAYERS and >= 1 star."""
    valid_pairs: dict[tuple[str, str], frozenset[str]] = {}
    n = len(criteria)
    for i in range(n):
        ci = criteria[i]
        for j in range(i + 1, n):
            cj = criteria[j]
            if not _pair_allowed(ci, cj):
                continue
            inter = ci["players"] & cj["players"]
            if len(inter) < MIN_CELL_PLAYERS:
                continue
            if not any(player_meta[pk]["signal"] >= MIN_STAR_SIGNAL for pk in inter):
                continue
            valid_pairs[(ci["id"], cj["id"])] = inter
            valid_pairs[(cj["id"], ci["id"])] = inter
    return valid_pairs


def generate_footy_grid_puzzles(
    total_days: int = CYCLE_LENGTH,
    *,
    root_dir: str = ROOT_DIR,
    seed: int = RANDOM_SEED,
) -> list[dict[str, Any]]:
    """Deterministically generates ``total_days`` verified 3x3 football grids."""
    criteria, player_meta = _build_criteria_catalog(root_dir=root_dir)
    valid_pairs = _build_pair_cache(criteria, player_meta)

    by_type: dict[str, list[dict[str, Any]]] = {
        "club": [],
        "nation": [],
        "league": [],
        "honour": [],
    }
    for c in criteria:
        by_type[c["type"]].append(c)
    for t_list in by_type.values():
        t_list.sort(key=lambda c: c["id"])

    # Precompute adjacency list of compatible criteria per criterion id
    compat_ids: dict[str, set[str]] = {c["id"]: set() for c in criteria}
    for cid_a, cid_b in valid_pairs:
        compat_ids[cid_a].add(cid_b)

    crit_by_id = {c["id"]: c for c in criteria}
    rng = random.Random(seed)

    # Diverse mix of axis archetypes so players see clubs, nations, leagues, and honours
    archetypes: list[tuple[tuple[str, str, str], tuple[str, str, str]]] = [
        (("club", "club", "club"), ("club", "nation", "league")),
        (("club", "club", "nation"), ("club", "club", "league")),
        (("club", "club", "club"), ("club", "nation", "honour")),
        (("club", "club", "league"), ("club", "club", "nation")),
        (("club", "club", "club"), ("club", "league", "honour")),
        (("club", "club", "club"), ("club", "club", "nation")),
        (("club", "club", "club"), ("club", "club", "club")),
        (("club", "club", "nation"), ("club", "league", "honour")),
        (("club", "club", "club"), ("club", "club", "league")),
        (("club", "club", "honour"), ("club", "club", "nation")),
    ]

    puzzles: list[dict[str, Any]] = []
    seen_sigs: set[tuple[frozenset[str], frozenset[str]]] = set()
    recent_usage: dict[str, int] = {}

    def _pick_triple(
        types_req: tuple[str, str, str],
        exclude: set[str],
        day_idx: int,
    ) -> list[dict[str, Any]] | None:
        chosen: list[dict[str, Any]] = []
        used = set(exclude)
        for req_t in types_req:
            pool = [c for c in by_type[req_t] if c["id"] not in used]
            if not pool:
                return None
            # Prefer criteria not used in the last few days
            pool.sort(key=lambda c: (recent_usage.get(c["id"], -999) > day_idx - 4, rng.random()))
            pick = pool[0]
            chosen.append(pick)
            used.add(pick["id"])
        return chosen

    def _find_cols_for_rows(
        rows: list[dict[str, Any]],
        col_types: tuple[str, str, str],
        day_idx: int,
    ) -> list[dict[str, Any]] | None:
        row_ids = {r["id"] for r in rows}
        # Candidates compatible with ALL 3 rows simultaneously
        common_ids = (
            compat_ids[rows[0]["id"]] & compat_ids[rows[1]["id"]] & compat_ids[rows[2]["id"]]
        )
        common_ids = common_ids - row_ids
        if len(common_ids) < 3:
            return None

        chosen: list[dict[str, Any]] = []
        used = set(row_ids)
        for req_t in col_types:
            pool = [
                crit_by_id[cid]
                for cid in common_ids
                if cid not in used and crit_by_id[cid]["type"] == req_t
            ]
            if not pool:
                return None
            pool.sort(key=lambda c: (recent_usage.get(c["id"], -999) > day_idx - 4, rng.random()))
            pick = pool[0]
            chosen.append(pick)
            used.add(pick["id"])
        return chosen

    max_attempts_per_day = 2500
    for day in range(1, total_days + 1):
        arch = archetypes[(day - 1) % len(archetypes)]
        found = None

        for attempt in range(max_attempts_per_day):
            # Fall back to other archetypes if the primary one stalls
            row_types, col_types = arch if attempt < 1200 else archetypes[attempt % len(archetypes)]
            rows = _pick_triple(row_types, set(), day)
            if not rows:
                continue
            cols = _find_cols_for_rows(rows, col_types, day)
            if not cols:
                continue

            row_id_set = frozenset(r["id"] for r in rows)
            col_id_set = frozenset(c["id"] for c in cols)
            sig = (row_id_set, col_id_set)
            rev_sig = (col_id_set, row_id_set)
            if sig in seen_sigs or rev_sig in seen_sigs:
                continue

            cell_sets = [valid_pairs[(r["id"], c["id"])] for r in rows for c in cols]
            if not has_distinct_9_assignment(cell_sets):
                continue

            seen_sigs.add(sig)
            found = (rows, cols, cell_sets)
            break

        if found is None:
            raise RuntimeError(f"Failed to generate valid 3x3 Footy Grid for day {day}")

        rows, cols, cell_sets = found
        for c_item in rows + cols:
            recent_usage[c_item["id"]] = day

        cells_payload = []
        for idx, pid_set in enumerate(cell_sets):
            r_idx, c_idx = divmod(idx, 3)
            sorted_pids = sorted(
                pid_set,
                key=lambda pk: (-player_meta[pk]["signal"], player_meta[pk]["name"], pk),
            )
            top_names = [player_meta[pk]["name"] for pk in sorted_pids[:3]]
            rarest_name = player_meta[sorted_pids[-1]]["name"]
            cells_payload.append(
                {
                    "r": r_idx,
                    "c": c_idx,
                    "player_ids": [player_meta[pk]["pid_json"] for pk in sorted_pids],
                    "total": len(sorted_pids),
                    "top_players": top_names,
                    "rarest_player": rarest_name,
                }
            )

        puzzles.append(
            {
                "game_day": day,
                "rows": [
                    {
                        "id": r["id"],
                        "type": r["type"],
                        "label_en": r["label_en"],
                        "label_es": r["label_es"],
                        "label_pt": r["label_pt"],
                    }
                    for r in rows
                ],
                "cols": [
                    {
                        "id": c["id"],
                        "type": c["type"],
                        "label_en": c["label_en"],
                        "label_es": c["label_es"],
                        "label_pt": c["label_pt"],
                    }
                    for c in cols
                ],
                "cells": cells_payload,
            }
        )

    return puzzles


def write_footy_grid_csv(puzzles: list[dict[str, Any]], output_path: str = OUTPUT_CSV) -> None:
    """Writes generated 3x3 Footy Grid puzzles to CSV."""
    fieldnames = ["game_day", "rows_json", "cols_json", "cells_json"]
    with open(output_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for p in puzzles:
            writer.writerow(
                {
                    "game_day": p["game_day"],
                    "rows_json": json.dumps(p["rows"], ensure_ascii=False, separators=(",", ":")),
                    "cols_json": json.dumps(p["cols"], ensure_ascii=False, separators=(",", ":")),
                    "cells_json": json.dumps(p["cells"], ensure_ascii=False, separators=(",", ":")),
                }
            )


def refresh_existing_footy_grid_csv(
    csv_path: str = OUTPUT_CSV,
    root_dir: str = ROOT_DIR,
) -> list[dict[str, Any]]:
    """Refreshes cells_json in-place for an existing daily_footy_grid_games.csv without changing rows/cols."""
    criteria, player_meta = _build_criteria_catalog(root_dir=root_dir)
    criteria_by_id = {c["id"]: c for c in criteria}

    refreshed: list[dict[str, Any]] = []
    with open(csv_path, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            day = int(row["game_day"])
            rows = json.loads(row["rows_json"])
            cols = json.loads(row["cols_json"])
            existing_cells = json.loads(row["cells_json"])
            existing_by_rc = {(c["r"], c["c"]): c for c in existing_cells}

            cells_payload = []
            for r_idx, r_item in enumerate(rows):
                r_crit = criteria_by_id.get(r_item["id"])
                for c_idx, c_item in enumerate(cols):
                    c_crit = criteria_by_id.get(c_item["id"])
                    if r_crit is not None and c_crit is not None:
                        pid_set = r_crit["players"] & c_crit["players"]
                        sorted_pids = sorted(
                            pid_set,
                            key=lambda pk: (
                                -player_meta[pk]["signal"],
                                player_meta[pk]["name"],
                                pk,
                            ),
                        )
                        top_names = [player_meta[pk]["name"] for pk in sorted_pids[:3]]
                        rarest_name = player_meta[sorted_pids[-1]]["name"] if sorted_pids else ""
                        cells_payload.append(
                            {
                                "r": r_idx,
                                "c": c_idx,
                                "player_ids": [player_meta[pk]["pid_json"] for pk in sorted_pids],
                                "total": len(sorted_pids),
                                "top_players": top_names,
                                "rarest_player": rarest_name,
                            }
                        )
                    else:
                        cells_payload.append(existing_by_rc[(r_idx, c_idx)])

            refreshed.append(
                {
                    "game_day": day,
                    "rows": rows,
                    "cols": cols,
                    "cells": cells_payload,
                }
            )

    write_footy_grid_csv(refreshed, csv_path)
    return refreshed


def main() -> None:
    import argparse

    parser = argparse.ArgumentParser(description="Build or refresh daily Footy Grid 3x3 puzzles.")
    parser.add_argument(
        "--refresh-existing",
        action="store_true",
        help="Preserve existing rows_json/cols_json and refresh cells_json in-place from current career data.",
    )
    args = parser.parse_args()

    if args.refresh_existing:
        print(f"Refreshing cells_json in-place for {OUTPUT_CSV}...")
        puzzles = refresh_existing_footy_grid_csv(OUTPUT_CSV)
        size_kb = os.path.getsize(OUTPUT_CSV) / 1024
        print(f"Refreshed {len(puzzles)} puzzles in {OUTPUT_CSV} ({size_kb:.1f} KB)")
        return

    print(f"Building {CYCLE_LENGTH} deterministic Footy Grid 3x3 puzzles...")
    puzzles = generate_footy_grid_puzzles(total_days=CYCLE_LENGTH)
    write_footy_grid_csv(puzzles, OUTPUT_CSV)
    size_kb = os.path.getsize(OUTPUT_CSV) / 1024
    print(f"Wrote {len(puzzles)} puzzles to {OUTPUT_CSV} ({size_kb:.1f} KB)")
    sample = puzzles[0]
    print("Day 1 rows:", [r["label_en"] for r in sample["rows"]])
    print("Day 1 cols:", [c["label_en"] for c in sample["cols"]])
    print("Day 1 cell sizes:", [cell["total"] for cell in sample["cells"]])


if __name__ == "__main__":
    main()

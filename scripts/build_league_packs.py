#!/usr/bin/env python3
"""
scripts/build_league_packs.py — Deterministic Static League Pack Generator
==========================================================================
Generates compact, verified JSON puzzle packs under:
    games/league-packs/{league_slug}/{game_id}.json

Supports all 7 hubs defined in LEAGUE_CONFIGS (6 domestic/continental leagues
plus the international World Cup hub) across all 5 modes linked on each hub
(35 JSON packs total).
"""

from __future__ import annotations

import csv
import json
import os
import re
import sys
import unicodedata
from collections import defaultdict

_ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT_DIR not in sys.path:
    sys.path.insert(0, _ROOT_DIR)

import fetch_daily

WORLD_CUP_CHAMPION_NATIONS: tuple[str, ...] = (
    "Brazil",
    "France",
    "England",
    "Germany",
    "Argentina",
    "Uruguay",
    "Spain",
    "Italy",
)

DOMESTIC_MODES: tuple[str, ...] = (
    "top_scorers",
    "top_transfers",
    "linem_up",
    "transfer_destination",
    "teammates",
)

INTERNATIONAL_MODES: tuple[str, ...] = (
    "top_transfers",
    "passport_fc",
    "transfer_destination",
    "this_and_that",
    "teammates",
)

# Normalized club-name synonyms for league transfer_clubs filtering
_CLUB_EXTRA_SYNONYMS: dict[str, tuple[str, ...]] = {
    "atletico madrid": ("atletico de madrid", "club atletico de madrid"),
    "inter": ("inter milan", "fc internazionale", "internazionale", "fc internazionale milano"),
    "ac milan": ("milan",),
    "roma": ("as roma",),
    "bayern munich": ("fc bayern munich", "bayern munchen", "fc bayern munchen"),
    "borussia dortmund": ("dortmund", "bvb"),
    "bayer leverkusen": ("bayer 04 leverkusen", "leverkusen"),
    "frankfurt": ("eintracht frankfurt",),
    "wolfsburg": ("vfl wolfsburg",),
    "paris saint-germain": ("psg", "paris sg", "paris saint germain"),
    "as monaco": ("monaco",),
    "marseille": ("olympique marseille", "olympique de marseille", "om"),
    "lyon": ("olympique lyon", "olympique lyonnais", "ol"),
    "rennes": ("stade rennais", "stade rennais fc"),
    "lille": ("losc lille", "lille osc"),
    "barcelona": ("fc barcelona",),
    "real madrid": ("real madrid cf",),
    "valencia": ("valencia cf",),
    "sevilla": ("sevilla fc",),
    "liverpool": ("liverpool fc",),
    "chelsea": ("chelsea fc",),
    "arsenal": ("arsenal fc",),
    "manchester city": ("man city", "manchester city fc"),
    "manchester united": ("man united", "man utd", "manchester united fc"),
    "tottenham hotspur": ("tottenham", "spurs"),
    "juventus": ("juventus fc",),
    "napoli": ("ssc napoli",),
}


def _norm_text(val: str) -> str:
    if not val:
        return ""
    s = val.replace("\u0131", "i").replace("\u0130", "i").lower()
    s = unicodedata.normalize("NFD", s)
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = re.sub(r"[^a-z0-9 ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _slugify(val: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", _norm_text(val)).strip("-")


def _build_club_matcher(transfer_clubs: list[str], alias_map: dict[str, str]) -> set[str]:
    """Return a set of normalized club names matching any club in transfer_clubs."""
    matched: set[str] = set()
    canonical_targets: set[str] = set()
    for club in transfer_clubs:
        norm = _norm_text(club)
        if not norm:
            continue
        matched.add(norm)
        for syn in _CLUB_EXTRA_SYNONYMS.get(norm, ()):
            matched.add(_norm_text(syn))
        canon = alias_map.get(club.lower()) or alias_map.get(norm)
        if canon:
            canonical_targets.add(_norm_text(canon))
            matched.add(_norm_text(canon))
    canonical_targets.update(matched)
    for raw_alias, canon_name in alias_map.items():
        if _norm_text(canon_name) in canonical_targets:
            matched.add(_norm_text(raw_alias))
    return matched


def _club_matches(club_name: str, matcher: set[str], alias_map: dict[str, str]) -> bool:
    if not club_name:
        return False
    norm = _norm_text(club_name)
    if norm in matcher:
        return True
    canon = alias_map.get(club_name.lower()) or alias_map.get(norm)
    if canon and _norm_text(canon) in matcher:
        return True
    return False


def _load_top_scorers_packs(root_dir: str, league_configs: list[dict]) -> dict[str, list[dict]]:
    """Build deduplicated Top Scorers puzzles per domestic/continental league."""
    csv_path = os.path.join(root_dir, "daily_scorers_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        if cfg.get("hub_type") == "international":
            continue
        prefix = cfg.get("scorers_prefix", "")
        if not prefix:
            results[cfg["slug"]] = []
            continue
        seen_targets: dict[str, dict] = {}
        for day in sorted(by_day.keys()):
            rows = by_day[day]
            target = (rows[0].get("selected_target") or "").strip()
            if not target.startswith(prefix + " "):
                continue
            if target in seen_targets:
                continue
            scorers = []
            for r in rows:
                raw_pid = (r.get("player_id") or "").strip()
                if raw_pid:
                    try:
                        player_id = int(float(raw_pid))
                    except (ValueError, TypeError):
                        player_id = raw_pid
                else:
                    player_id = None
                scorers.append(
                    {
                        "player_id": player_id,
                        "player_name": (r.get("player_name") or "").strip(),
                        "club_name": (r.get("club_name") or "").strip(),
                        "goals": int(float(r.get("goals") or 0)),
                        "appearances": int(float(r.get("appearances") or 0)),
                        "nationality": (r.get("nationality") or "").strip(),
                    }
                )
            if scorers:
                season_str = target[len(prefix) + 1 :].strip()
                seen_targets[target] = {
                    "season": season_str,
                    "data": {"name": target, "scorers": scorers},
                }

        # Sort newest season first (e.g., 2024/25 -> 2012/13)
        ordered = sorted(seen_targets.values(), key=lambda x: x["season"], reverse=True)
        puzzles = []
        for idx, item in enumerate(ordered, start=1):
            puzzles.append(
                {
                    "id": _slugify(item["data"]["name"]),
                    "puzzle_num": idx,
                    "data": item["data"],
                }
            )
        results[cfg["slug"]] = puzzles
    return results


def _load_top_transfers_packs(
    root_dir: str, league_configs: list[dict], alias_map: dict[str, str]
) -> dict[str, list[dict]]:
    """Build Top Transfers packs: club records for domestic/continental, nationality records for World Cup."""
    results: dict[str, list[dict]] = {}

    # 1. Club transfers
    club_csv = os.path.join(root_dir, "daily_transfer_games.csv")
    by_day_club: dict[int, list[dict]] = defaultdict(list)
    with open(club_csv, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day_club[day].append(row)

    # Deduplicate club puzzles by club name (keep first occurrence in game_day order)
    club_puzzles_by_name: dict[str, dict] = {}
    for day in sorted(by_day_club.keys()):
        rows = by_day_club[day]
        club = (rows[0].get("selected_club") or "").strip()
        if not club or club in club_puzzles_by_name:
            continue
        transfers = [
            {
                "player_name": (r.get("player_name") or "").strip(),
                "from_club_name": (r.get("from_club_name") or "").strip(),
                "to_club_name": (r.get("to_club_name") or "").strip(),
                "transfer_fee": (r.get("transfer_fee") or "0").strip(),
                "transfer_date": (r.get("transfer_date") or "").strip(),
            }
            for r in rows
        ]
        if transfers:
            club_puzzles_by_name[club] = {
                "mode": "club",
                "name": club,
                "transfers": transfers,
            }

    for cfg in league_configs:
        if cfg.get("hub_type") == "international":
            continue
        matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
        # Preserve configured club order first, then any extra alias matches alphabetically
        ordered_clubs: list[dict] = []
        used_names: set[str] = set()
        for target_club in cfg.get("transfer_clubs", []):
            target_matcher = _build_club_matcher([target_club], alias_map)
            for club_name, pdata in club_puzzles_by_name.items():
                if club_name not in used_names and _club_matches(
                    club_name, target_matcher, alias_map
                ):
                    used_names.add(club_name)
                    ordered_clubs.append(pdata)
        for club_name in sorted(club_puzzles_by_name.keys()):
            if club_name not in used_names and _club_matches(club_name, matcher, alias_map):
                used_names.add(club_name)
                ordered_clubs.append(club_puzzles_by_name[club_name])

        results[cfg["slug"]] = [
            {
                "id": _slugify(pdata["name"]),
                "puzzle_num": idx,
                "data": pdata,
            }
            for idx, pdata in enumerate(ordered_clubs, start=1)
        ]

    # 2. International (World Cup) nationality transfers
    nat_csv = os.path.join(root_dir, "daily_nationality_transfer_games.csv")
    by_day_nat: dict[int, list[dict]] = defaultdict(list)
    with open(nat_csv, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day_nat[day].append(row)

    nat_puzzles_by_name: dict[str, dict] = {}
    for day in sorted(by_day_nat.keys()):
        rows = by_day_nat[day]
        nation = (rows[0].get("selected_nationality") or "").strip()
        if not nation or nation in nat_puzzles_by_name:
            continue
        transfers = [
            {
                "player_name": (r.get("player_name") or "").strip(),
                "from_club_name": (r.get("from_club_name") or "").strip(),
                "to_club_name": (r.get("to_club_name") or "").strip(),
                "transfer_fee": (r.get("transfer_fee") or "0").strip(),
                "transfer_date": (r.get("transfer_date") or "").strip(),
            }
            for r in rows
        ]
        if transfers:
            nat_puzzles_by_name[nation] = {
                "mode": "nationality",
                "name": nation,
                "transfers": transfers,
            }

    # Order World Cup champion nations first, then remaining FIFA nations alphabetically
    champ_order = {n: i for i, n in enumerate(WORLD_CUP_CHAMPION_NATIONS)}
    ordered_nations = sorted(
        nat_puzzles_by_name.values(),
        key=lambda p: (
            0 if p["name"] in champ_order else 1,
            champ_order.get(p["name"], 999),
            p["name"],
        ),
    )
    for cfg in league_configs:
        if cfg.get("hub_type") == "international":
            results[cfg["slug"]] = [
                {
                    "id": _slugify(pdata["name"]),
                    "puzzle_num": idx,
                    "data": pdata,
                }
                for idx, pdata in enumerate(ordered_nations, start=1)
            ]

    return results


def _load_linem_up_packs(root_dir: str, league_configs: list[dict]) -> dict[str, list[dict]]:
    """Build Lin'em Up packs filtered by competition_name, newest match first."""
    linem_json = os.path.join(root_dir, "data", "daily_linem_up_games.json")
    with open(linem_json, "r", encoding="utf-8") as f:
        all_matches = json.load(f)

    by_comp: dict[str, list[dict]] = defaultdict(list)
    for m in all_matches:
        comp = (m.get("competition_name") or "").strip()
        if comp:
            by_comp[comp].append(m)

    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        if cfg.get("hub_type") == "international":
            continue
        comp_key = cfg.get("linem_up_comp", "")
        matches = sorted(
            by_comp.get(comp_key, []),
            key=lambda m: (m.get("date", ""), int(m.get("game_id", 0) or 0)),
            reverse=True,
        )
        seen_ids: set[int] = set()
        puzzles = []
        for m in matches:
            gid = int(m.get("game_id", 0) or 0)
            if gid and gid in seen_ids:
                continue
            if gid:
                seen_ids.add(gid)
            home_hidden = m.get("home_hidden_players", [])
            away_hidden = m.get("away_hidden_players", [])
            game_data = {
                "game_day": int(m.get("game_day", len(puzzles) + 1) or len(puzzles) + 1),
                "game_id": gid,
                "clash_name": m.get("clash_name", ""),
                "competition": m.get("competition", ""),
                "competition_name": m.get("competition_name", ""),
                "season": str(m.get("season", "")),
                "round": m.get("round", ""),
                "date": m.get("date", ""),
                "stadium": m.get("stadium", ""),
                "attendance": int(m.get("attendance", 0) or 0),
                "referee": m.get("referee", ""),
                "home_club_id": int(m.get("home_club_id", 0) or 0),
                "home_club_name": m.get("home_club_name", ""),
                "home_club_crest": m.get("home_club_crest", ""),
                "home_club_score": int(m.get("home_club_score", 0) or 0),
                "home_club_formation": m.get("home_club_formation", "4-3-3"),
                "away_club_id": int(m.get("away_club_id", 0) or 0),
                "away_club_name": m.get("away_club_name", ""),
                "away_club_crest": m.get("away_club_crest", ""),
                "away_club_score": int(m.get("away_club_score", 0) or 0),
                "away_club_formation": m.get("away_club_formation", "4-3-3"),
                "home_hidden_players": home_hidden,
                "away_hidden_players": away_hidden,
                "total_missing": len(home_hidden) + len(away_hidden),
                "home_lineup": m.get("home_lineup", []),
                "away_lineup": m.get("away_lineup", []),
            }
            puzzles.append(
                {
                    "id": str(gid) if gid else f"match-{len(puzzles) + 1}",
                    "match_id": str(gid) if gid else "",
                    "puzzle_num": len(puzzles) + 1,
                    "data": game_data,
                }
            )
        results[cfg["slug"]] = puzzles
    return results


def _load_transfer_destination_packs(
    root_dir: str, league_configs: list[dict], alias_map: dict[str, str]
) -> dict[str, list[dict]]:
    """Build Transfer Destination packs filtered by league transfer_clubs or World Cup champion nations."""
    csv_path = os.path.join(root_dir, "daily_destination_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    # Pre-build cleaned puzzles once across all days, deduplicated by player_id / player_name
    all_puzzles: list[tuple[dict, set[str]]] = []
    seen_players: set[str] = set()
    for day in sorted(by_day.keys()):
        day_rows = by_day[day]
        first = day_rows[0]
        player_name = (first.get("player_name") or "").strip()
        if not player_name:
            continue
        pid = fetch_daily.normalize_entity_id(first.get("player_id"))
        dedupe_key = str(pid) if pid is not None else _norm_text(player_name)
        if dedupe_key in seen_players:
            continue
        seen_players.add(dedupe_key)

        cleaned = fetch_daily.clean_career_transfers(day_rows, alias_map)
        transfers = []
        clubs_touched: set[str] = set()
        for tr in cleaned:
            from_name, from_cid = fetch_daily._resolve_catalog_club(tr.get("from_club_name", ""))
            to_name, to_cid = fetch_daily._resolve_catalog_club(tr.get("to_club_name", ""))
            if not fetch_daily.is_numeric_entity_id(from_cid):
                raw_from = fetch_daily.normalize_entity_id(tr.get("from_club_id"))
                if fetch_daily.is_numeric_entity_id(raw_from):
                    from_cid = raw_from
            if not fetch_daily.is_numeric_entity_id(to_cid):
                raw_to = fetch_daily.normalize_entity_id(tr.get("to_club_id"))
                if fetch_daily.is_numeric_entity_id(raw_to):
                    to_cid = raw_to
            if from_name:
                clubs_touched.add(from_name)
            if to_name:
                clubs_touched.add(to_name)
            transfers.append(
                {
                    "transfer_date": tr.get("transfer_date_str", tr.get("transfer_date", "")),
                    "from_club_name": from_name,
                    "from_club_id": from_cid,
                    "to_club_name": to_name,
                    "to_club_id": to_cid,
                    "transfer_fee": float(tr.get("transfer_fee", 0.0) or 0.0),
                    "market_value_in_eur": float(tr.get("market_value_in_eur", 0.0) or 0.0),
                    "transfer_type": tr.get("transfer_type", ""),
                }
            )
        if not transfers:
            continue
        # Reverse transfers so the game runs from most recent club/transfer back to the first
        transfers.reverse()
        game_data = {
            "player_id": pid,
            "player_name": player_name,
            "nationality": (first.get("country_of_citizenship") or "").strip(),
            "position": (first.get("position") or "").strip(),
            "transfers": transfers,
        }
        all_puzzles.append((game_data, clubs_touched))

    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        matched: list[dict] = []
        if cfg.get("hub_type") == "international":
            for game_data, _ in all_puzzles:
                if game_data["nationality"] in champ_set:
                    matched.append(game_data)
        else:
            matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
            for game_data, clubs_touched in all_puzzles:
                if any(_club_matches(c, matcher, alias_map) for c in clubs_touched):
                    matched.append(game_data)
        results[cfg["slug"]] = [
            {
                "id": str(g["player_id"])
                if g["player_id"] is not None
                else _slugify(g["player_name"]),
                "puzzle_num": idx,
                "data": g,
            }
            for idx, g in enumerate(matched, start=1)
        ]
    return results


def _load_teammates_packs(
    root_dir: str, league_configs: list[dict], alias_map: dict[str, str]
) -> dict[str, list[dict]]:
    """Build Teammates packs filtered by league transfer_clubs or World Cup champion nations."""
    csv_path = os.path.join(root_dir, "daily_teammates_games.csv")
    all_puzzles: list[tuple[dict, set[str]]] = []
    seen_players: set[str] = set()

    with open(csv_path, "r", encoding="utf-8") as f:
        rows = sorted(csv.DictReader(f), key=lambda r: int(r.get("game_day", 0) or 0))

    for row in rows:
        pid = int(row.get("player_id", 0) or 0)
        name = (row.get("name") or "").strip()
        if not name:
            continue
        dedupe_key = str(pid) if pid else _norm_text(name)
        if dedupe_key in seen_players:
            continue
        seen_players.add(dedupe_key)

        teammates = json.loads(row.get("teammates", "[]"))
        clubs_touched: set[str] = set()
        for tm in teammates:
            nat = str(tm.get("nationality", "") or "").strip()
            tm["flag"] = fetch_daily.get_flag_emoji(nat) if nat else ""
            raw_clubs = tm.get("shared_clubs", [])
            if isinstance(raw_clubs, list):
                for c in raw_clubs:
                    if c:
                        clubs_touched.add(str(c).strip())
            elif isinstance(raw_clubs, str) and raw_clubs.strip():
                for c in re.split(r"[|,;]", raw_clubs):
                    if c.strip():
                        clubs_touched.add(c.strip())

        game_data = {
            "game_day": int(row.get("game_day", 0) or 0),
            "main_player": {
                "player_id": pid,
                "name": name,
                "nationality": (row.get("nationality") or "").strip(),
                "position": (row.get("position") or "").strip(),
                "peak_value_eur": int(float(row.get("peak_value_eur", 0) or 0)),
                "image_url": (row.get("image_url") or "").strip(),
            },
            "teammates": teammates,
        }
        all_puzzles.append((game_data, clubs_touched))

    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    results: dict[str, list[dict]] = {}
    for cfg in league_configs:
        matched: list[dict] = []
        if cfg.get("hub_type") == "international":
            for game_data, _ in all_puzzles:
                if game_data["main_player"]["nationality"] in champ_set:
                    matched.append(game_data)
        else:
            matcher = _build_club_matcher(cfg.get("transfer_clubs", []), alias_map)
            for game_data, clubs_touched in all_puzzles:
                if any(_club_matches(c, matcher, alias_map) for c in clubs_touched):
                    matched.append(game_data)
        results[cfg["slug"]] = [
            {
                "id": str(g["main_player"]["player_id"])
                if g["main_player"]["player_id"]
                else _slugify(g["main_player"]["name"]),
                "puzzle_num": idx,
                "data": g,
            }
            for idx, g in enumerate(matched, start=1)
        ]
    return results


def _load_passport_fc_world_cup_pack(root_dir: str) -> list[dict]:
    """Build Passport FC pack for World Cup hub (deduplicated, champion-nation puzzles prioritized)."""
    csv_path = os.path.join(root_dir, "daily_passport_fc_games.csv")
    by_day: dict[int, list[dict]] = defaultdict(list)
    with open(csv_path, "r", encoding="utf-8") as f:
        for row in csv.DictReader(f):
            day = int(row.get("game_day", 0) or 0)
            by_day[day].append(row)

    champ_set = set(WORLD_CUP_CHAMPION_NATIONS)
    entries: list[tuple[int, int, dict]] = []
    seen_sigs: set[tuple] = set()

    for day in sorted(by_day.keys()):
        rows = sorted(by_day[day], key=lambda x: int(x.get("step_number", 1) or 1))
        if not rows:
            continue
        club = (rows[0].get("club") or "").strip()
        nats = tuple((r.get("nationality") or "").strip() for r in rows)
        sig = (club, nats)
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)

        steps = []
        champ_hits = 0
        for r in rows:
            v_players = fetch_daily._dedupe_canonical_names(
                json.loads(r.get("valid_players", "[]"))
            )
            s_players = fetch_daily._dedupe_canonical_names(
                json.loads(r.get("sample_players", "[]"))
            )
            p_size = len(v_players) if v_players else int(r.get("pool_size", 0) or 0)
            step_nat = (r.get("nationality") or "").strip()
            if step_nat in champ_set:
                champ_hits += 1
            v_player_ids = []
            seen_vpids: set[str] = set()
            for vp in v_players:
                for pid in fetch_daily._resolve_catalog_player_ids(vp, step_nat):
                    if str(pid) not in seen_vpids:
                        seen_vpids.add(str(pid))
                        v_player_ids.append(pid)
            steps.append(
                {
                    "step_number": int(r.get("step_number", 1) or 1),
                    "difficulty": (r.get("difficulty") or "").strip(),
                    "nationality": step_nat,
                    "pool_size": p_size,
                    "sample_players": s_players,
                    "valid_players": v_players,
                    "valid_player_ids": v_player_ids,
                }
            )
        game_data = {
            "club": club,
            "total_steps": int(rows[0].get("total_steps", len(steps)) or len(steps)),
            "steps": steps,
        }
        entries.append((-champ_hits, day, game_data))

    entries.sort(key=lambda t: (t[0], t[1]))
    return [
        {
            "id": f"{_slugify(g['club'])}-{idx}",
            "puzzle_num": idx,
            "data": g,
        }
        for idx, (_, _, g) in enumerate(entries, start=1)
    ]


def _load_this_and_that_world_cup_pack(root_dir: str) -> list[dict]:
    """Build This & That pack for World Cup hub filtered to category == 'club_nation'."""
    csv_path = os.path.join(root_dir, "daily_this_and_that_games.csv")
    puzzles: list[dict] = []
    seen_sigs: set[tuple[str, str]] = set()

    with open(csv_path, "r", encoding="utf-8") as f:
        rows = sorted(csv.DictReader(f), key=lambda r: int(r.get("game_day", 0) or 0))

    for row in rows:
        if (row.get("category") or "").strip() != "club_nation":
            continue
        stmt_a = (row.get("statement_a") or "").strip()
        stmt_b = (row.get("statement_b") or "").strip()
        sig = (stmt_a, stmt_b)
        if sig in seen_sigs:
            continue
        seen_sigs.add(sig)

        raw_names = json.loads(row.get("answer_names", "[]"))
        answer_names = fetch_daily._dedupe_canonical_names(raw_names)
        raw_details = json.loads(row.get("answer_details", "[]"))
        answer_details = fetch_daily.dedupe_canonical_records(raw_details, name_key="name")
        if not answer_names:
            continue

        game_data = {
            "category": "club_nation",
            "statement_a": stmt_a,
            "statement_b": stmt_b,
            "statement_a_es": (row.get("statement_a_es") or "").strip(),
            "statement_b_es": (row.get("statement_b_es") or "").strip(),
            "total_answers": len(answer_names),
            "answer_names": answer_names,
            "answer_details": answer_details,
        }
        puzzles.append(
            {
                "id": f"club-nation-{len(puzzles) + 1}",
                "puzzle_num": len(puzzles) + 1,
                "data": game_data,
            }
        )
    return puzzles


def generate_all_league_packs(root_dir: str = _ROOT_DIR) -> list[str]:
    """Generate all 35 deterministic static JSON league packs under games/league-packs/."""
    from scripts import build_content_hubs

    league_configs = build_content_hubs.LEAGUE_CONFIGS
    alias_map = fetch_daily.get_club_alias_map(fetch_daily.load_aliases_config())

    scorers_packs = _load_top_scorers_packs(root_dir, league_configs)
    transfers_packs = _load_top_transfers_packs(root_dir, league_configs, alias_map)
    linem_packs = _load_linem_up_packs(root_dir, league_configs)
    dest_packs = _load_transfer_destination_packs(root_dir, league_configs, alias_map)
    teammates_packs = _load_teammates_packs(root_dir, league_configs, alias_map)
    passport_wc = _load_passport_fc_world_cup_pack(root_dir)
    this_and_that_wc = _load_this_and_that_world_cup_pack(root_dir)

    out_root = os.path.join(root_dir, "games", "league-packs")
    written: list[str] = []

    for cfg in league_configs:
        slug = cfg["slug"]
        is_intl = cfg.get("hub_type") == "international"
        if is_intl:
            mode_map = {
                "top_transfers": transfers_packs.get(slug, []),
                "passport_fc": passport_wc,
                "transfer_destination": dest_packs.get(slug, []),
                "this_and_that": this_and_that_wc,
                "teammates": teammates_packs.get(slug, []),
            }
        else:
            mode_map = {
                "top_scorers": scorers_packs.get(slug, []),
                "top_transfers": transfers_packs.get(slug, []),
                "linem_up": linem_packs.get(slug, []),
                "transfer_destination": dest_packs.get(slug, []),
                "teammates": teammates_packs.get(slug, []),
            }

        league_dir = os.path.join(out_root, slug)
        os.makedirs(league_dir, exist_ok=True)

        for game_id, puzzles in mode_map.items():
            payload = {
                "league": slug,
                "name_en": cfg["name_en"],
                "name_es": cfg["name_es"],
                "hub_en": cfg["en_path"],
                "hub_es": cfg["es_path"],
                "game_id": game_id,
                "count": len(puzzles),
                "puzzles": puzzles,
            }
            out_path = os.path.join(league_dir, f"{game_id}.json")
            with open(out_path, "w", encoding="utf-8") as f:
                json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))
            written.append(out_path)

    return written


def main() -> None:
    written = generate_all_league_packs(_ROOT_DIR)
    total_bytes = sum(os.path.getsize(p) for p in written)
    print(
        f"✓ Generated {len(written)} league packs "
        f"({total_bytes / 1024:.1f} KB total, {total_bytes / (1024 * 1024):.2f} MiB):"
    )
    for p in written:
        with open(p, "r", encoding="utf-8") as f:
            d = json.load(f)
        rel = os.path.relpath(p, _ROOT_DIR)
        print(f"  - {rel}: {d['count']} puzzles ({os.path.getsize(p) / 1024:.1f} KB)")


if __name__ == "__main__":
    main()

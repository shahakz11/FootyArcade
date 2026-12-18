#!/usr/bin/env python3
"""
scripts/extract_linem_up_matches.py — Line'm Up Daily Puzzle Generator
======================================================================
Extracts iconic football matches with 100% complete starting lineups (11 + 11 = 22),
selects 3 missing players per team (1 DEF, 1 MID, 1 FWD with highest recognizability),
and outputs both daily_linem_up_games.csv and data/daily_linem_up_games.json.
"""

import os
import json
import csv
import unicodedata
import pandas as pd

KAGGLE_DIR = os.path.expanduser(
    "~/.cache/kagglehub/datasets/davidcariboo/player-scores/versions/679/"
)
BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
BADGES_DIR = os.path.join(BASE_DIR, "assets", "badges")

# Positional zone mappings
DEF_POSITIONS = {"Centre-Back", "Left-Back", "Right-Back", "Defender", "Sweeper"}
MID_POSITIONS = {
    "Defensive Midfield",
    "Central Midfield",
    "Attacking Midfield",
    "Left Midfield",
    "Right Midfield",
    "Midfield",
    "midfield",
}
FWD_POSITIONS = {"Centre-Forward", "Second Striker", "Left Winger", "Right Winger", "Attack"}


def normalize_str(s):
    if not isinstance(s, str):
        return ""
    n = unicodedata.normalize("NFD", s)
    return "".join(c for c in n if unicodedata.category(c) != "Mn").strip().lower()


def categorize_position(pos):
    if pos == "Goalkeeper":
        return "GK"
    if pos in DEF_POSITIONS:
        return "DEF"
    if pos in MID_POSITIONS:
        return "MID"
    if pos in FWD_POSITIONS:
        return "FWD"
    return "MID"


def resolve_club_badge(club_name, existing_badges):
    norm = normalize_str(club_name).replace(" ", "_").replace("fc", "").replace("cf", "").strip("_")
    # Direct match
    cand = f"{norm}.png"
    if cand in existing_badges:
        return f"assets/badges/{cand}"
    # Partial search
    for b in existing_badges:
        base = b.replace(".png", "")
        if base in norm or norm in base:
            return f"assets/badges/{b}"
    return "assets/badges/mystery_origin.png"


def build_player_catalog():
    players_csv_path = os.path.join(KAGGLE_DIR, "players.csv")
    all_players_path = os.path.join(BASE_DIR, "all_players.json")

    players_df = pd.read_csv(players_csv_path, on_bad_lines="skip", low_memory=False)
    player_meta = players_df.set_index("player_id")[
        [
            "name",
            "country_of_citizenship",
            "position",
            "sub_position",
            "market_value_in_eur",
            "highest_market_value_in_eur",
        ]
    ].to_dict(orient="index")

    ap_lookup = {}
    if os.path.exists(all_players_path):
        with open(all_players_path, "r", encoding="utf-8") as f:
            all_players = json.load(f)
            for p in all_players:
                norm_name = normalize_str(p.get("Name", ""))
                ap_lookup[norm_name] = p
                for alias in p.get("Aliases", []):
                    ap_lookup[normalize_str(alias)] = p

    return player_meta, ap_lookup


def select_lineup_with_missing(club_starters, player_meta, ap_lookup):
    enriched = []
    for _, p in club_starters.iterrows():
        pid = int(p["player_id"])
        pm = player_meta.get(pid, {})
        pname = p["player_name"]
        norm_name = normalize_str(pname)
        ap = ap_lookup.get(norm_name, {})

        nat = pm.get("country_of_citizenship") or ap.get("Nationality", "Unknown")
        mv = pm.get("highest_market_value_in_eur") or ap.get("MarketValue", 0)
        if pd.isna(mv):
            mv = 0.0

        zone = categorize_position(p["position"])

        enriched.append(
            {
                "player_id": pid,
                "player_name": pname,
                "autocomplete_name": ap.get("Name", pname),
                "number": int(p["number"]) if pd.notna(p["number"]) else None,
                "position": p["position"],
                "zone": zone,
                "team_captain": int(p["team_captain"]),
                "nationality": nat,
                "market_value": float(mv),
                "in_autocomplete": bool(ap),
            }
        )

    # Selection rule: Pick 1 DEF, 1 MID, 1 FWD with highest market value
    def_players = sorted(
        [p for p in enriched if p["zone"] == "DEF"], key=lambda x: x["market_value"], reverse=True
    )
    mid_players = sorted(
        [p for p in enriched if p["zone"] == "MID"], key=lambda x: x["market_value"], reverse=True
    )
    fwd_players = sorted(
        [p for p in enriched if p["zone"] == "FWD"], key=lambda x: x["market_value"], reverse=True
    )

    missing_ids = []
    if def_players:
        missing_ids.append(def_players[0]["player_id"])
    if mid_players:
        missing_ids.append(mid_players[0]["player_id"])
    if fwd_players:
        missing_ids.append(fwd_players[0]["player_id"])

    # Fallback to make sure exactly 3 are selected if an unusual formation lacks a zone
    if len(missing_ids) < 3:
        remaining = sorted(
            [p for p in enriched if p["player_id"] not in missing_ids and p["zone"] != "GK"],
            key=lambda x: x["market_value"],
            reverse=True,
        )
        for r in remaining:
            missing_ids.append(r["player_id"])
            if len(missing_ids) == 3:
                break

    for p in enriched:
        p["is_hidden"] = p["player_id"] in missing_ids

    return enriched


def extract_iconic_matches(limit=15):
    games_df = pd.read_csv(
        os.path.join(KAGGLE_DIR, "games.csv"), on_bad_lines="skip", low_memory=False
    )
    lineups_df = pd.read_csv(
        os.path.join(KAGGLE_DIR, "game_lineups.csv"), on_bad_lines="skip", low_memory=False
    )
    existing_badges = set(os.listdir(BADGES_DIR)) if os.path.exists(BADGES_DIR) else set()

    player_meta, ap_lookup = build_player_catalog()

    # Target iconic matches across Champions League Finals, El Clasicos, Premier League Thrillers, Remontadas
    curated_game_ids = [
        2456475,  # 2014 UCL Final: Real Madrid vs Atletico Madrid (La Decima)
        2567502,  # 2015 UCL Final: Juventus vs FC Barcelona (MSN Treble)
        2690027,  # 2016 UCL Final: Real Madrid vs Atletico Madrid (Milan Shootout)
        2853591,  # 2017 UCL Final: Juventus vs Real Madrid (Cardiff Masterclass)
        3038747,  # 2018 UCL Final: Real Madrid vs Liverpool FC (Bale Overhead)
        3183105,  # 2019 UCL Final: Tottenham vs Liverpool FC (Klopp Glory)
        3421017,  # 2020 UCL Final: PSG vs Bayern Munich (Coman Header)
        3562547,  # 2021 UCL Final: Man City vs Chelsea FC (Havertz Winner)
        3812391,  # 2022 UCL Final: Liverpool FC vs Real Madrid (Courtois Wall)
        4077814,  # 2023 UCL Final: Man City vs Inter Milan (Rodri Strike - Treble)
        4343512,  # 2024 UCL Final: Borussia Dortmund vs Real Madrid (Wembley 15th)
        2805651,  # 2017 UCL Round of 16: Barcelona 6-1 PSG (The Remontada)
        3414688,  # 2020 UCL QF: Barcelona 2-8 Bayern Munich (Lisbon Demolition)
        3177025,  # 2019 UCL SF: Liverpool 4-0 Barcelona (Corner taken quickly)
        3838015,  # 2022 Premier League: Man City 6-3 Man United (Haaland & Foden Hat-tricks)
        3838735,  # 2023 Premier League: Liverpool 7-0 Man United (Anfield Rout)
    ]

    selected_games = games_df[games_df["game_id"].isin(curated_game_ids)].sort_values("date")

    match_records = []
    game_day = 1

    for _, g in selected_games.iterrows():
        gid = int(g["game_id"])
        starters = lineups_df[
            (lineups_df["game_id"] == gid) & (lineups_df["type"] == "starting_lineup")
        ]

        h_starters = starters[starters["club_id"] == g["home_club_id"]]
        a_starters = starters[starters["club_id"] == g["away_club_id"]]

        if len(h_starters) != 11 or len(a_starters) != 11:
            continue

        h_lineup = select_lineup_with_missing(h_starters, player_meta, ap_lookup)
        a_lineup = select_lineup_with_missing(a_starters, player_meta, ap_lookup)

        h_hidden = [p["player_name"] for p in h_lineup if p["is_hidden"]]
        a_hidden = [p["player_name"] for p in a_lineup if p["is_hidden"]]

        h_badge = resolve_club_badge(g["home_club_name"], existing_badges)
        a_badge = resolve_club_badge(g["away_club_name"], existing_badges)

        record = {
            "game_day": game_day,
            "game_id": gid,
            "clash_name": f"{g['home_club_name']} vs {g['away_club_name']}",
            "competition": g["competition_id"],
            "competition_name": "UEFA Champions League"
            if g["competition_id"] == "CL"
            else ("Premier League" if g["competition_id"] == "GB1" else g["competition_id"]),
            "season": str(g["season"]),
            "round": str(g["round"]),
            "date": str(g["date"]),
            "stadium": str(g["stadium"]) if pd.notna(g["stadium"]) else "",
            "attendance": int(g["attendance"]) if pd.notna(g["attendance"]) else 0,
            "referee": str(g["referee"]) if pd.notna(g["referee"]) else "",
            "home_club_id": int(g["home_club_id"]),
            "home_club_name": g["home_club_name"],
            "home_club_crest": h_badge,
            "home_club_score": int(g["home_club_goals"]) if pd.notna(g["home_club_goals"]) else 0,
            "home_club_formation": str(g["home_club_formation"])
            if pd.notna(g["home_club_formation"])
            else "4-3-3",
            "away_club_id": int(g["away_club_id"]),
            "away_club_name": g["away_club_name"],
            "away_club_crest": a_badge,
            "away_club_score": int(g["away_club_goals"]) if pd.notna(g["away_club_goals"]) else 0,
            "away_club_formation": str(g["away_club_formation"])
            if pd.notna(g["away_club_formation"])
            else "4-3-3",
            "home_hidden_players": h_hidden,
            "away_hidden_players": a_hidden,
            "total_missing": len(h_hidden) + len(a_hidden),
            "home_lineup": h_lineup,
            "away_lineup": a_lineup,
        }
        match_records.append(record)
        game_day += 1
        if len(match_records) >= limit:
            break

    return match_records


def main():
    records = extract_iconic_matches(limit=16)
    print(f"Extracted {len(records)} iconic match records.")

    # 1. Output CSV (Tabular format with JSON strings for lineups)
    csv_path = os.path.join(BASE_DIR, "daily_linem_up_games.csv")
    fieldnames = [
        "game_day",
        "game_id",
        "clash_name",
        "competition",
        "competition_name",
        "season",
        "round",
        "date",
        "stadium",
        "attendance",
        "referee",
        "home_club_id",
        "home_club_name",
        "home_club_crest",
        "home_club_score",
        "home_club_formation",
        "away_club_id",
        "away_club_name",
        "away_club_crest",
        "away_club_score",
        "away_club_formation",
        "home_hidden_players",
        "away_hidden_players",
        "total_missing",
        "home_lineup",
        "away_lineup",
    ]

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for r in records:
            row = dict(r)
            row["home_hidden_players"] = json.dumps(r["home_hidden_players"])
            row["away_hidden_players"] = json.dumps(r["away_hidden_players"])
            row["home_lineup"] = json.dumps(r["home_lineup"])
            row["away_lineup"] = json.dumps(r["away_lineup"])
            writer.writerow(row)

    print(f"Saved CSV to: {csv_path}")

    # 2. Output sample JSON
    json_path = os.path.join(BASE_DIR, "data", "daily_linem_up_games.json")
    os.makedirs(os.path.dirname(json_path), exist_ok=True)
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(records, f, indent=2, ensure_ascii=False)

    print(f"Saved JSON to: {json_path}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
scripts/build_league_membership_index.py — Build ID-keyed league membership index
=================================================================================
Generates a compact, versioned `data/league_membership_index.json` mapping
Transfermarkt `competition_id` values (`SA1`, `MLS1`, `GB1`, `ES1`, `L1`, `IT1`, `FR1`, `CL`)
to verified numeric Transfermarkt `club_id` sets and `player_id` sets using the free
local Kaggle datasets (`davidcariboo/player-scores` and `xfkzujqjvx97n/football-datasets`).

Usage:
    python3 scripts/build_league_membership_index.py
"""

from __future__ import annotations

import csv
import json
import os
import sys
from collections import defaultdict

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.kaggle_cache import resolve_kaggle_dataset_dir

OUTPUT_PATH = os.path.join(PROJECT_ROOT, "data", "league_membership_index.json")

TARGET_COMPETITIONS: dict[str, str] = {
    "GB1": "Premier League",
    "ES1": "La Liga",
    "L1": "Bundesliga",
    "IT1": "Serie A",
    "FR1": "Ligue 1",
    "MLS1": "MLS",
    "SA1": "Saudi Pro League",
    "CL": "UEFA Champions League",
}

# Verified historical / relegated Transfermarkt club IDs not listed in current-season
# clubs.csv for SA1 and MLS1 (strictly disambiguated by numeric Transfermarkt ID).
HISTORICAL_COMPETITION_CLUB_IDS: dict[str, set[int]] = {
    "SA1": {
        40039,  # Abha Club
        55544,  # Al-Adalah FC
        28597,  # Al-Batin FC
        28848,  # Al-Faisaly FC (Saudi Arabia, NOT 13592 Jordan)
        37372,  # Al-Shoulla FC
        40079,  # Al-Tai FC
    },
    "MLS1": {
        6642,  # Chivas USA (defunct MLS club)
        1145,  # Miami Fusion (MLS 1998-2002, NOT 50175 NPSL)
    },
}

# Competitions whose player membership is derived from verified club transfers
# (appearances.csv only covers European competitions).
TRANSFER_DERIVED_COMPETITIONS: set[str] = {"SA1", "MLS1"}


def _load_catalog_numeric_player_ids(root_dir: str = PROJECT_ROOT) -> set[int]:
    """Return all numeric Transfermarkt player_ids present in all_players.json."""
    ap_path = os.path.join(root_dir, "all_players.json")
    with open(ap_path, encoding="utf-8") as f:
        players = json.load(f)
    pids: set[int] = set()
    for p in players:
        pid = p.get("player_id")
        if isinstance(pid, int) and not isinstance(pid, bool):
            pids.add(pid)
        elif isinstance(pid, str) and pid.isdigit():
            pids.add(int(pid))
    return pids


def build_league_membership_index(
    root_dir: str = PROJECT_ROOT,
    dc_path: str | None = None,
    salimt_path: str | None = None,
) -> dict:
    """Build the ID-keyed competition -> {club_ids, player_ids} index."""
    dc_dir = dc_path or resolve_kaggle_dataset_dir(
        "davidcariboo/player-scores", default_version="679"
    )
    salimt_dir = salimt_path or resolve_kaggle_dataset_dir(
        "xfkzujqjvx97n/football-datasets", default_version="2"
    )

    catalog_pids = _load_catalog_numeric_player_ids(root_dir)
    comp_club_ids: dict[str, set[int]] = {
        comp: set(HISTORICAL_COMPETITION_CLUB_IDS.get(comp, set())) for comp in TARGET_COMPETITIONS
    }
    comp_player_ids: dict[str, set[int]] = {comp: set() for comp in TARGET_COMPETITIONS}

    # 1. clubs.csv -> domestic_competition_id -> club_id
    clubs_csv = os.path.join(dc_dir, "clubs.csv")
    if not os.path.exists(clubs_csv):
        raise FileNotFoundError(f"clubs.csv not found at {clubs_csv}")
    with open(clubs_csv, encoding="utf-8", newline="") as f:
        for row in csv.DictReader(f):
            comp = (row.get("domestic_competition_id") or "").strip()
            cid_raw = (row.get("club_id") or "").strip()
            if comp in comp_club_ids and cid_raw.isdigit():
                comp_club_ids[comp].add(int(cid_raw))

    # Build reverse map for transfer-derived competitions (SA1, MLS1)
    club_to_transfer_comps: dict[int, set[str]] = defaultdict(set)
    for comp in TRANSFER_DERIVED_COMPETITIONS:
        for cid in comp_club_ids[comp]:
            club_to_transfer_comps[cid].add(comp)

    # 2. Davidcariboo appearances.csv -> verified appearance player_ids (and CL club_ids)
    appearances_csv = os.path.join(dc_dir, "appearances.csv")
    if os.path.exists(appearances_csv):
        with open(appearances_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                comp = (row.get("competition_id") or "").strip()
                pid_raw = (row.get("player_id") or "").strip()
                if comp in comp_player_ids and pid_raw.isdigit():
                    pid = int(pid_raw)
                    if pid in catalog_pids:
                        comp_player_ids[comp].add(pid)
                if comp == "CL":
                    cid_raw = (row.get("player_club_id") or row.get("club_id") or "").strip()
                    if cid_raw.isdigit():
                        comp_club_ids[comp].add(int(cid_raw))

    # 3. Davidcariboo transfers.csv -> verified club_id membership for SA1 & MLS1
    transfers_csv = os.path.join(dc_dir, "transfers.csv")
    if os.path.exists(transfers_csv):
        with open(transfers_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                pid_raw = (row.get("player_id") or "").strip()
                if not pid_raw.isdigit():
                    continue
                pid = int(pid_raw)
                if pid not in catalog_pids:
                    continue
                for col in ("from_club_id", "to_club_id"):
                    cid_raw = (row.get(col) or "").strip()
                    if cid_raw.isdigit():
                        for comp in club_to_transfer_comps.get(int(cid_raw), ()):
                            comp_player_ids[comp].add(pid)

    # 4. Salimt transfer_history.csv -> verified team_id membership for SA1 & MLS1
    salimt_transfers_csv = os.path.join(salimt_dir, "transfer_history", "transfer_history.csv")
    if os.path.exists(salimt_transfers_csv):
        with open(salimt_transfers_csv, encoding="utf-8", newline="") as f:
            for row in csv.DictReader(f):
                pid_raw = (row.get("player_id") or "").strip()
                if not pid_raw.isdigit():
                    continue
                pid = int(pid_raw)
                if pid not in catalog_pids:
                    continue
                for col in ("from_team_id", "to_team_id"):
                    cid_raw = (row.get(col) or "").strip()
                    if cid_raw.isdigit():
                        for comp in club_to_transfer_comps.get(int(cid_raw), ()):
                            comp_player_ids[comp].add(pid)

    competitions_payload = {}
    for comp, league_name in TARGET_COMPETITIONS.items():
        competitions_payload[comp] = {
            "league_name": league_name,
            "club_ids": sorted(comp_club_ids[comp]),
            "player_ids": sorted(comp_player_ids[comp]),
        }

    return {
        "version": 1,
        "sources": [
            "davidcariboo/player-scores",
            "xfkzujqjvx97n/football-datasets",
        ],
        "competitions": competitions_payload,
    }


def main() -> None:
    index = build_league_membership_index()
    os.makedirs(os.path.dirname(OUTPUT_PATH), exist_ok=True)
    with open(OUTPUT_PATH, "w", encoding="utf-8") as f:
        json.dump(index, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    size_kb = os.path.getsize(OUTPUT_PATH) / 1024
    print(f"✅ Wrote {OUTPUT_PATH} ({size_kb:.1f} KiB)")
    for comp, info in index["competitions"].items():
        print(
            f"  {comp:4s} ({info['league_name']:16s}): "
            f"{len(info['club_ids']):2d} clubs | {len(info['player_ids']):5d} catalog players"
        )


if __name__ == "__main__":
    main()

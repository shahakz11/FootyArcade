"""Shared co-appearance dataset ingestion helpers for Played With and Teammates builders.

Centralizes:
  - Canonical club map loading from ``clubs.csv`` (``load_canonical_club_map``)
  - Lineup reassignment and career-club cross-validation (``build_validated_game_teams``)
  - Pairwise co-appearance matrix & shared-club aggregation (``build_coappearance_matrix``)

Uses a guarded ``pandas`` import so importing this module in stdlib-only environments
never fails; ``build_coappearance_matrix`` works without ``pandas``.
"""

from __future__ import annotations

import os
from collections import Counter, defaultdict

try:
    import pandas as pd
except ImportError:
    pd = None

try:
    from scripts.alias_utils import (
        build_normalized_club_alias_map,
        canonical_club_name,
        canonicalize_club_key,
        get_club_alias_map,
        load_aliases_config,
    )
    from scripts.player_catalog_cache import load_cached_career_club_index
    from scripts.player_scores_utils import clean_club_name
except ModuleNotFoundError:
    from alias_utils import (
        build_normalized_club_alias_map,
        canonical_club_name,
        canonicalize_club_key,
        get_club_alias_map,
        load_aliases_config,
    )
    from player_catalog_cache import load_cached_career_club_index
    from player_scores_utils import clean_club_name


def _require_pandas():
    if pd is None:
        raise ImportError(
            "pandas is required to load Transfermarkt CSV files; "
            "install requirements.txt to run dataset builders."
        )
    return pd


def load_canonical_club_map(dc_path: str):
    """Load ``clubs.csv`` and return ``(club_map, canon_club_fn)``.

    ``club_map`` maps integer ``club_id`` to canonical display club name.
    ``canon_club_fn`` canonicalizes arbitrary raw club name strings using the
    same alias configuration and cleaning pipeline.
    """
    pandas_mod = _require_pandas()
    aliases_cfg = load_aliases_config()
    club_alias_map = get_club_alias_map(aliases_cfg)
    club_norm_alias_map = build_normalized_club_alias_map(club_alias_map)

    def _canon_club(raw_val) -> str:
        if raw_val is None or pandas_mod.isna(raw_val):
            return ""
        raw_str = str(raw_val).strip()
        if not raw_str:
            return ""
        cleaned = clean_club_name(raw_str) or raw_str
        return (
            canonical_club_name(
                cleaned, alias_map=club_alias_map, normalized_alias_map=club_norm_alias_map
            )
            or cleaned
        )

    df_clubs = pandas_mod.read_csv(os.path.join(dc_path, "clubs.csv"), low_memory=False)
    club_map: dict[int, str] = {}
    for _, row in df_clubs.iterrows():
        cid = row.get("club_id")
        if pandas_mod.notna(cid):
            club_map[int(cid)] = _canon_club(row.get("name", ""))

    return club_map, _canon_club


def build_validated_game_teams(
    dc_path: str,
    df_app,
    club_map: dict[int, str],
    career_club_index: dict | None = None,
):
    """Group match appearances by ``(game_id, club_id)`` after cross-validation.

    Reassigns swapped ``appearances.csv`` club IDs using ``game_lineups.csv`` when
    available, excludes appearance rows whose club is absent from a player's known
    career clubs, logs adjustment totals, and returns ``game_teams``.
    """
    pandas_mod = _require_pandas()
    club_key_map = {
        int(cid): canonicalize_club_key(cname)
        for cid, cname in club_map.items()
        if pandas_mod.notna(cid) and cname
    }

    lineup_club_by_game_player: dict[tuple[int, int], int] = {}
    lineups_csv = os.path.join(dc_path, "game_lineups.csv")
    if os.path.exists(lineups_csv):
        df_lineups = pandas_mod.read_csv(
            lineups_csv,
            usecols=["game_id", "player_id", "club_id"],
            low_memory=False,
        )
        for gid, pid, cid in zip(
            df_lineups["game_id"], df_lineups["player_id"], df_lineups["club_id"]
        ):
            if pandas_mod.notna(gid) and pandas_mod.notna(pid) and pandas_mod.notna(cid):
                lineup_club_by_game_player[(int(gid), int(pid))] = int(cid)

    if career_club_index is None:
        career_club_index = load_cached_career_club_index()["entity_to_clubs"]
    career_club_keys = {
        str(pid_key).strip(): frozenset(canonicalize_club_key(c) for c in clubs if c)
        for pid_key, clubs in career_club_index.items()
    }

    # Group appearances by (game_id, player_club_id) after lineup & career-club cross-validation
    game_teams: dict[tuple[int, int], set[int]] = defaultdict(set)
    lineup_reassigned = 0
    career_excluded = 0
    for gid, cid, pid in zip(df_app["game_id"], df_app["player_club_id"], df_app["player_id"]):
        if pandas_mod.notna(gid) and pandas_mod.notna(cid) and pandas_mod.notna(pid):
            gid_i = int(gid)
            cid_i = int(cid)
            pid_i = int(pid)
            lineup_cid = lineup_club_by_game_player.get((gid_i, pid_i))
            if lineup_cid is not None and lineup_cid != cid_i:
                cid_i = lineup_cid
                lineup_reassigned += 1
            known_clubs = career_club_keys.get(str(pid_i))
            if known_clubs is not None:
                ckey = club_key_map.get(cid_i, "")
                if ckey and ckey not in known_clubs:
                    career_excluded += 1
                    continue
            game_teams[(gid_i, cid_i)].add(pid_i)
    if lineup_reassigned or career_excluded:
        print(
            f"Cross-validation adjustments: {lineup_reassigned} lineup-reassigned, "
            f"{career_excluded} career-excluded appearance rows"
        )

    return game_teams


def build_coappearance_matrix(
    game_teams,
    club_map: dict[int, str],
    target_pids: set[int],
    eligible_teammate_pids: set[int] | None = None,
):
    """Build ``(teammate_matrix, teammate_shared_clubs)`` from validated ``game_teams``.

    When ``eligible_teammate_pids`` is provided, teammates are restricted to that set
    and match groups with fewer than two eligible players are skipped.
    """
    teammate_matrix = defaultdict(Counter)
    teammate_shared_clubs = defaultdict(lambda: defaultdict(set))

    for (_gid, cid), pids_set in game_teams.items():
        targets_in_game = pids_set.intersection(target_pids)
        if not targets_in_game:
            continue
        if eligible_teammate_pids is not None:
            teammates_in_game = pids_set.intersection(eligible_teammate_pids)
            if len(teammates_in_game) < 2:
                continue
        else:
            teammates_in_game = pids_set
        cname = club_map.get(cid, "")
        for target_pid in targets_in_game:
            for other_pid in teammates_in_game:
                if other_pid != target_pid:
                    teammate_matrix[target_pid][other_pid] += 1
                    if cname:
                        teammate_shared_clubs[target_pid][other_pid].add(cname)

    return teammate_matrix, teammate_shared_clubs

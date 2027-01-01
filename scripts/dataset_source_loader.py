"""Unified archive + free incremental delta loader for FootyArcade dataset builders.

Replaces direct runtime ``kagglehub.dataset_download`` calls across all
``build_*_datasets.py`` scripts and ``scripts/player_stats_aggregator.py``:
  1. Resolves the frozen pre-2026-07-01 local archive directories strictly from
     local disk (never invoking ``kagglehub.dataset_download`` at runtime).
  2. Loads validated post-2026-07-01 free delta artifacts from ``data/delta/``
     (Wikidata CC0 ``P54`` stints, Wikimedia Commons ``P18`` portraits, and
     ``football-data.org`` Free Tier squads & top scorers) plus
     ``data/entity_crosswalk.json``.
  3. Provides merge helpers to layer post-2026-07-01 club stints and current-season
     scorers onto frozen archive records without fabricating transfer fees or
     starting lineups.

Zero required third-party dependencies (Python stdlib only; pandas optional).
"""

from __future__ import annotations

import csv
import json
import math
import os
import sys
from collections.abc import Sequence
from typing import Any

try:
    from scripts.alias_utils import is_numeric_entity_id, normalize_entity_id
except ModuleNotFoundError:
    from alias_utils import is_numeric_entity_id, normalize_entity_id
try:
    from scripts.kaggle_cache import resolve_kaggle_dataset_dir
except ModuleNotFoundError:
    from kaggle_cache import resolve_kaggle_dataset_dir

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
ARCHIVE_CUTOFF_DATE = "2026-07-01"
PINNED_PLAYER_SCORES_VERSION = "679"
PINNED_FOOTBALL_DATASETS_VERSION = "2"

DEFAULT_CROSSWALK_RELPATH = os.path.join("data", "entity_crosswalk.json")
DEFAULT_DELTA_RELDIR = os.path.join("data", "delta")


def resolve_archive_dataset_dir(
    dataset_slug: str,
    *,
    dataset_path: str | None = None,
    pinned_version: str | None = None,
    preferred_versions: Sequence[str] | None = None,
    default_version: str | None = None,
    home: str | None = None,
) -> str | None:
    """Resolve a frozen local archive directory without calling ``kagglehub.dataset_download``.

    Returns ``dataset_path`` immediately if explicitly provided; otherwise resolves
    strictly from local cache directories via ``resolve_kaggle_dataset_dir``.
    """
    if dataset_path:
        return dataset_path
    return resolve_kaggle_dataset_dir(
        dataset_slug,
        preferred_versions=preferred_versions,
        default_version=default_version,
        pinned_version=pinned_version,
        home=home,
    )


def resolve_player_scores_archive_dir(
    dataset_path: str | None = None,
    *,
    pinned_version: str | None = PINNED_PLAYER_SCORES_VERSION,
    preferred_versions: Sequence[str] | None = None,
    default_version: str | None = PINNED_PLAYER_SCORES_VERSION,
    home: str | None = None,
) -> str | None:
    """Resolve the frozen pre-2026-07-01 ``davidcariboo/player-scores`` archive locally."""
    return resolve_archive_dataset_dir(
        "davidcariboo/player-scores",
        dataset_path=dataset_path,
        pinned_version=pinned_version if preferred_versions is None else None,
        preferred_versions=preferred_versions,
        default_version=default_version,
        home=home,
    )


def resolve_football_datasets_archive_dir(
    dataset_path: str | None = None,
    *,
    pinned_version: str | None = None,
    preferred_versions: Sequence[str] | None = None,
    default_version: str | None = PINNED_FOOTBALL_DATASETS_VERSION,
    home: str | None = None,
) -> str | None:
    """Resolve the frozen pre-2026-07-01 ``xfkzujqjvx97n/football-datasets`` archive locally."""
    return resolve_archive_dataset_dir(
        "xfkzujqjvx97n/football-datasets",
        dataset_path=dataset_path,
        pinned_version=pinned_version,
        preferred_versions=preferred_versions,
        default_version=default_version,
        home=home,
    )


def _load_json_dict(path: str) -> dict[str, Any]:
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def load_entity_crosswalk(root_dir: str = ROOT_DIR) -> dict[str, Any]:
    """Load ``data/entity_crosswalk.json``."""
    return _load_json_dict(os.path.join(root_dir, DEFAULT_CROSSWALK_RELPATH))


def load_delta_club_stints(root_dir: str = ROOT_DIR) -> list[dict[str, Any]]:
    """Load validated post-2026-07-01 club & national-team stints from ``data/delta/club_stints_delta.json``."""
    payload = _load_json_dict(
        os.path.join(root_dir, DEFAULT_DELTA_RELDIR, "club_stints_delta.json")
    )
    stints = payload.get("stints")
    if not isinstance(stints, list):
        return []
    return [
        s
        for s in stints
        if isinstance(s, dict)
        and s.get("player_id") is not None
        and (s.get("club_name") or s.get("club_id") is not None)
    ]


def load_delta_portraits(root_dir: str = ROOT_DIR) -> dict[str, dict[str, Any]]:
    """Load Wikimedia Commons P18 portrait records keyed by canonical player_id string."""
    payload = _load_json_dict(os.path.join(root_dir, DEFAULT_DELTA_RELDIR, "portraits_delta.json"))
    portraits = payload.get("portraits")
    if not isinstance(portraits, dict):
        return {}
    return {
        str(pid): rec
        for pid, rec in portraits.items()
        if isinstance(rec, dict)
        and rec.get("image_url")
        and "transfermarkt.technology" not in str(rec.get("image_url")).lower()
    }


def load_delta_squads(root_dir: str = ROOT_DIR) -> dict[str, Any]:
    """Load current-season squad records from ``data/delta/squads_delta.json``."""
    payload = _load_json_dict(os.path.join(root_dir, DEFAULT_DELTA_RELDIR, "squads_delta.json"))
    comps = payload.get("competitions")
    return comps if isinstance(comps, dict) else {}


def load_delta_scorers(root_dir: str = ROOT_DIR) -> dict[str, Any]:
    """Load current-season top-scorer records from ``data/delta/scorers_delta.json``."""
    payload = _load_json_dict(os.path.join(root_dir, DEFAULT_DELTA_RELDIR, "scorers_delta.json"))
    comps = payload.get("competitions")
    return comps if isinstance(comps, dict) else {}


def get_post_cutoff_clubs_by_player(root_dir: str = ROOT_DIR) -> dict[str, set[str]]:
    """Return mapping of canonical player_id (str) -> set of post-2026-07-01 club names.

    Merges both Wikidata CC0 ``P54`` stints and ``football-data.org`` current-season
    squad memberships where canonical player_id resolution succeeded.
    """
    clubs_by_player: dict[str, set[str]] = {}
    for stint in load_delta_club_stints(root_dir=root_dir):
        pid = str(stint["player_id"]).strip()
        cname = str(stint.get("club_name") or "").strip()
        if pid and cname:
            clubs_by_player.setdefault(pid, set()).add(cname)

    for comp_data in load_delta_squads(root_dir=root_dir).values():
        if not isinstance(comp_data, dict):
            continue
        for team in comp_data.get("teams") or []:
            if not isinstance(team, dict):
                continue
            tname = str(team.get("name") or "").strip()
            if not tname:
                continue
            for member in team.get("squad") or []:
                if not isinstance(member, dict):
                    continue
                pid = member.get("player_id")
                if pid is not None and member.get("resolution_status") == "matched":
                    clubs_by_player.setdefault(str(pid).strip(), set()).add(tname)

    return clubs_by_player


def _parse_positive_eur(raw_val: Any) -> int:
    """Parse a positive EUR numeric value into an int, returning 0 on invalid/non-positive values."""
    if raw_val is None or raw_val == "":
        return 0
    try:
        val = float(raw_val)
    except (TypeError, ValueError):
        return 0
    if not math.isfinite(val) or val <= 0.0:
        return 0
    return int(val)


def _is_canonical_custom_player_id(pid: Any) -> bool:
    return (
        isinstance(pid, str)
        and pid.startswith("custom:player:")
        and len(pid) > len("custom:player:")
    )


def load_tracked_csv_peak_market_values(root_dir: str = ROOT_DIR) -> dict[str, int]:
    """Deterministically load verified valuation floors keyed strictly by canonical player_id
    from tracked Playmaker CSVs (zero network calls, zero name-only matching).

    Sources:
      - Verified market values (numeric Transfermarkt player_ids only):
        * daily_linem_up_games.csv (home_lineup / away_lineup JSON -> market_value)
        * daily_played_with_games.csv (mystery_id -> mystery_peak_value)
        * daily_destination_games.csv (player_id -> market_value_in_eur)
      - Verified transfer fees (numeric Transfermarkt player_ids AND canonical custom:player: IDs):
        * daily_transfer_games.csv (player_id -> transfer_fee)
        * daily_nationality_transfer_games.csv (player_id -> transfer_fee)
        * daily_destination_games.csv (player_id -> transfer_fee)

    Returns a dict mapping canonical ``str(player_id)`` -> maximum positive integer EUR floor.
    """
    out: dict[str, int] = {}
    csv.field_size_limit(sys.maxsize)

    def _record(raw_pid: Any, raw_val: Any, *, allow_custom_id: bool) -> None:
        pid = normalize_entity_id(raw_pid)
        if pid is None:
            return
        if not is_numeric_entity_id(pid):
            if not (allow_custom_id and _is_canonical_custom_player_id(pid)):
                return
        val = _parse_positive_eur(raw_val)
        if val <= 0:
            return
        pid_key = str(pid)
        if val > out.get(pid_key, 0):
            out[pid_key] = val

    # 1. daily_linem_up_games.csv (verified Transfermarkt lineup market values)
    lu_path = os.path.join(root_dir, "daily_linem_up_games.csv")
    if os.path.isfile(lu_path):
        try:
            with open(lu_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    for col in ("home_lineup", "away_lineup"):
                        raw_lineup = row.get(col)
                        if not raw_lineup:
                            continue
                        try:
                            players_list = json.loads(raw_lineup)
                        except json.JSONDecodeError:
                            continue
                        if not isinstance(players_list, list):
                            continue
                        for p in players_list:
                            if isinstance(p, dict):
                                _record(
                                    p.get("player_id"),
                                    p.get("market_value"),
                                    allow_custom_id=False,
                                )
        except OSError:
            pass

    # 2. daily_played_with_games.csv (verified mystery player peak market values)
    pw_path = os.path.join(root_dir, "daily_played_with_games.csv")
    if os.path.isfile(pw_path):
        try:
            with open(pw_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _record(
                        row.get("mystery_id"),
                        row.get("mystery_peak_value"),
                        allow_custom_id=False,
                    )
        except OSError:
            pass

    # 3. daily_destination_games.csv (verified market values & transfer fees)
    dest_path = os.path.join(root_dir, "daily_destination_games.csv")
    if os.path.isfile(dest_path):
        try:
            with open(dest_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _record(
                        row.get("player_id"),
                        row.get("market_value_in_eur"),
                        allow_custom_id=False,
                    )
                    _record(
                        row.get("player_id"),
                        row.get("transfer_fee"),
                        allow_custom_id=True,
                    )
        except OSError:
            pass

    # 4. daily_transfer_games.csv & daily_nationality_transfer_games.csv (verified transfer fees)
    for fee_csv in ("daily_transfer_games.csv", "daily_nationality_transfer_games.csv"):
        fee_path = os.path.join(root_dir, fee_csv)
        if not os.path.isfile(fee_path):
            continue
        try:
            with open(fee_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _record(
                        row.get("player_id"),
                        row.get("transfer_fee"),
                        allow_custom_id=True,
                    )
        except OSError:
            pass

    return out


def load_unified_sources(root_dir: str = ROOT_DIR) -> dict[str, Any]:
    """Return a bundle of frozen archive paths, entity crosswalk, and free delta payloads."""
    return {
        "cutoff_date": ARCHIVE_CUTOFF_DATE,
        "player_scores_archive_dir": resolve_player_scores_archive_dir(),
        "football_datasets_archive_dir": resolve_football_datasets_archive_dir(),
        "crosswalk": load_entity_crosswalk(root_dir=root_dir),
        "club_stints_delta": load_delta_club_stints(root_dir=root_dir),
        "portraits_delta": load_delta_portraits(root_dir=root_dir),
        "squads_delta": load_delta_squads(root_dir=root_dir),
        "scorers_delta": load_delta_scorers(root_dir=root_dir),
    }

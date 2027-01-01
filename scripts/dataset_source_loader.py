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

import json
import os
from collections.abc import Sequence
from typing import Any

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

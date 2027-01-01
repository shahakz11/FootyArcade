"""
scripts/player_stats_aggregator.py

Unified Football Career Stats Aggregator.
Consolidates club statistics, international match logs, tournament goals,
and player profile metadata into unified, deduplicated career profiles.
Powers Head-to-Head (H2H) comparison carousels, video shorts, and daily game modes.
"""

from __future__ import annotations

import argparse
import os
import re
import json
import sys
import unicodedata
from collections import defaultdict

try:
    import pandas as pd
except ImportError:
    pd = None

# Import alias utilities for text normalization & alias resolution
try:
    from scripts.alias_utils import (
        SENIOR_CLUB_ALLOWLIST,
        build_normalized_club_alias_map,
        canonical_club_name,
        get_club_alias_map,
        is_youth_or_reserve_club_name,
        load_aliases_config,
        normalize_search_text,
    )
except ImportError:
    from alias_utils import (
        SENIOR_CLUB_ALLOWLIST,
        build_normalized_club_alias_map,
        canonical_club_name,
        get_club_alias_map,
        is_youth_or_reserve_club_name,
        load_aliases_config,
        normalize_search_text,
    )

try:
    from scripts.dataset_source_loader import (
        load_delta_portraits,
        resolve_archive_dataset_dir,
    )
except ImportError:
    from dataset_source_loader import (
        load_delta_portraits,
        resolve_archive_dataset_dir,
    )

try:
    from scripts.nationality_utils import (
        VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST,
        normalize_nationality,
    )
except ImportError:
    try:
        from nationality_utils import (
            VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST,
            normalize_nationality,
        )
    except ImportError:
        VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST: dict[str, frozenset[str]] = {}

        def normalize_nationality(value: str, **_kwargs) -> str:
            return value


try:
    from scripts.player_scores_utils import (
        YOUTH_CLUB_NAME_RE,
        clean_club_name as _clean_club_name,
    )
except ImportError:
    from player_scores_utils import (
        YOUTH_CLUB_NAME_RE,
        clean_club_name as _clean_club_name,
    )


MIN_PLAUSIBLE_MINS_PER_APP = 40.0
MAX_PLAUSIBLE_MINS_PER_APP = 95.0
MIN_APPS_FOR_RATIO_CHECK = 20
MIN_DC_COVERAGE_RATIO = 0.85
MIN_PARTIAL_WINDOW_MINUTES = 450.0
MIN_ROW_PLAUSIBLE_MINS_PER_APP = 15.0
MAX_ROW_PLAUSIBLE_MINS_PER_APP = 105.0
MIN_PLAUSIBLE_MINS_PER_GA = 50.0

PERF_AS_OF_DATE = "2025-09-30"
STATS_AS_OF_DATE = "2026-06-30"
MAX_WORLD_CUP_GOALS = 16

CLUB_STATS_SOURCE_SALIMT = "salimt_player_performances"
CLUB_STATS_SOURCE_DC_POST_2012 = "davidcariboo_appearances_post_2012"
CLUB_STATS_SOURCE_NONE = "none"

CLUB_STATS_COMPLETENESS_COMPLETE = "complete"
CLUB_STATS_COMPLETENESS_PARTIAL_POST_2012 = "partial_post_2012"
CLUB_STATS_COMPLETENESS_INCOMPLETE = "incomplete"

VALID_CLUB_STATS_SOURCES: frozenset[str] = frozenset(
    {
        CLUB_STATS_SOURCE_SALIMT,
        CLUB_STATS_SOURCE_DC_POST_2012,
        CLUB_STATS_SOURCE_NONE,
    }
)
VALID_CLUB_STATS_COMPLETENESS: frozenset[str] = frozenset(
    {
        CLUB_STATS_COMPLETENESS_COMPLETE,
        CLUB_STATS_COMPLETENESS_PARTIAL_POST_2012,
        CLUB_STATS_COMPLETENESS_INCOMPLETE,
    }
)
HISTORICAL_GOAL_SHORTFALL_THRESHOLD = 50


def classify_club_stats_completeness(
    club_appearances: int,
    intl_caps: int,
    canonical_clubs: list[str],
    club_stats_source: str,
    overall_total_goals: int | None = None,
    historical_career_goals: int | None = None,
) -> str:
    """
    Deterministically classifies club career completeness from provenance and invariants.

    Profiles sourced from Davidcariboo post-2012 appearances.csv are always tagged
    ``"partial_post_2012"``. Profiles with no club source, ``club.appearances < international.caps``,
    positive club appearances with empty ``club.clubs``, or a 50+ goal shortfall against
    ``data/historical_career_goals.json`` are tagged ``"incomplete"`` (or ``"partial_post_2012"``
    when sourced from ``_dc_appearances_map``).
    """
    if club_stats_source == CLUB_STATS_SOURCE_DC_POST_2012:
        return CLUB_STATS_COMPLETENESS_PARTIAL_POST_2012
    if club_stats_source == CLUB_STATS_SOURCE_NONE:
        return CLUB_STATS_COMPLETENESS_INCOMPLETE
    if club_appearances < intl_caps:
        return CLUB_STATS_COMPLETENESS_INCOMPLETE
    if club_appearances > 0 and not canonical_clubs:
        return CLUB_STATS_COMPLETENESS_INCOMPLETE
    if (
        historical_career_goals is not None
        and overall_total_goals is not None
        and (historical_career_goals - overall_total_goals) >= HISTORICAL_GOAL_SHORTFALL_THRESHOLD
    ):
        return CLUB_STATS_COMPLETENESS_INCOMPLETE
    return CLUB_STATS_COMPLETENESS_COMPLETE


YOUTH_TEAM_NAME_RE = re.compile(
    r"(?:\bU\s?(?:1[5-9]|2[0-3])\b|\bUnder[- ]?(?:1[5-9]|2[0-3])\b|\bOlympic\b)",
    re.IGNORECASE,
)

# Verified senior players whose genuine senior international goals exceed caps
# (418560: Erling Haaland 45 caps / 48 goals; 647384: Thelo Aasgaard 3 caps / 5 goals)
SENIOR_GOALS_EXCEED_CAPS_ALLOWLIST: frozenset[int] = frozenset({418560, 647384})


def _is_plausible_club_minutes(minutes_played: float | None, appearances: int) -> bool:
    """Validates club minutes_played against plausible match-length bounds."""
    if minutes_played is None or appearances <= 0 or minutes_played <= 0:
        return False
    if appearances >= MIN_APPS_FOR_RATIO_CHECK:
        mins_per_app = minutes_played / appearances
        return MIN_PLAUSIBLE_MINS_PER_APP <= mins_per_app <= MAX_PLAUSIBLE_MINS_PER_APP
    return True


def _resolve_kaggle_dataset_dir(
    home: str, dataset_slug: str, preferred_versions: list[str]
) -> str | None:
    """Resolves a local frozen archive directory via dataset_source_loader without runtime downloads."""
    return resolve_archive_dataset_dir(
        dataset_slug,
        preferred_versions=preferred_versions,
        default_version=None,
        home=home,
    )


def _is_youth_team_name(team_name: object) -> bool:
    """Returns True if a national team name represents a youth or Olympic squad."""
    if team_name is None or (isinstance(team_name, float) and pd.isna(team_name)):
        return False
    return bool(YOUTH_TEAM_NAME_RE.search(str(team_name)))


_CLUB_ALIAS_MAPS_CACHE: tuple[dict[str, str], dict[str, str], set[str]] | None = None


def _get_club_alias_maps() -> tuple[dict[str, str], dict[str, str], set[str]]:
    """Lazily loads and caches club alias lookup maps from data/aliases_config.json."""
    global _CLUB_ALIAS_MAPS_CACHE
    if _CLUB_ALIAS_MAPS_CACHE is None:
        cfg = load_aliases_config()
        alias_map = get_club_alias_map(cfg)
        norm_map = build_normalized_club_alias_map(alias_map)
        canonical_displays = set(alias_map.values())
        _CLUB_ALIAS_MAPS_CACHE = (alias_map, norm_map, canonical_displays)
    return _CLUB_ALIAS_MAPS_CACHE


def _canonicalize_club_name(raw_name: object) -> str:
    """Cleans and canonicalizes a club name using data/aliases_config.json (idempotent)."""
    if raw_name is None or (isinstance(raw_name, float) and pd.isna(raw_name)):
        return ""
    raw_str = str(raw_name).strip()
    if not raw_str:
        return ""
    alias_map, norm_map, canonical_displays = _get_club_alias_maps()
    if raw_str in canonical_displays:
        return raw_str
    if raw_str in alias_map:
        return alias_map[raw_str]
    raw_norm = normalize_search_text(raw_str)
    if raw_norm in norm_map:
        return norm_map[raw_norm]
    cleaned = _clean_club_name(raw_str) or raw_str
    return (
        canonical_club_name(cleaned, alias_map=alias_map, normalized_alias_map=norm_map) or cleaned
    )


def _deduplicate_canonical_clubs(raw_clubs: list[str]) -> list[str]:
    """Filters out reserve clubs, canonicalizes each name, and deduplicates preserving order."""
    seen: set[str] = set()
    result: list[str] = []
    for raw in raw_clubs:
        if not raw or _is_youth_or_reserve_club_name(raw):
            continue
        canon = _canonicalize_club_name(raw)
        if not canon or _is_youth_or_reserve_club_name(canon):
            continue
        if canon not in seen:
            seen.add(canon)
            result.append(canon)
    return result


def _is_youth_or_reserve_club_name(club_name: object) -> bool:
    """Returns True if a club name represents a youth, reserve, or B-team squad."""
    if club_name is None or (isinstance(club_name, float) and pd.isna(club_name)):
        return False
    cleaned = str(club_name).strip()
    if not cleaned or re.fullmatch(r"Club\s+[A-Z]", cleaned):
        return False
    folded_lower = "".join(
        ch for ch in unicodedata.normalize("NFKD", cleaned) if unicodedata.category(ch) != "Mn"
    ).lower()
    if cleaned.lower() in SENIOR_CLUB_ALLOWLIST or folded_lower in SENIOR_CLUB_ALLOWLIST:
        return False
    return bool(is_youth_or_reserve_club_name(cleaned) or YOUTH_CLUB_NAME_RE.search(cleaned))


def _sanitize_display_name(raw_name: object) -> str:
    """Strips invisible Unicode format characters (category Cf, e.g. U+200E) and outer whitespace."""
    if raw_name is None:
        return ""
    cleaned = "".join(ch for ch in str(raw_name) if unicodedata.category(ch) != "Cf")
    return cleaned.strip()


def _sorted_multi_tokens(norm_text: str) -> tuple[str, ...] | None:
    """Returns a sorted tuple of tokens for multi-token normalized names, else None."""
    if not norm_text:
        return None
    tokens = norm_text.split()
    if len(tokens) < 2:
        return None
    return tuple(sorted(tokens))


def _compute_plausible_perf_window(group: pd.DataFrame) -> dict | None:
    """Computes a verified partial window from plausible rows of player_performances.csv."""
    valid = group[(group["nb_on_pitch"] > 0) & (group["minutes_played"] > 0)]
    if valid.empty:
        return None
    row_ratio = valid["minutes_played"] / valid["nb_on_pitch"]
    plausible = valid[
        (row_ratio >= MIN_ROW_PLAUSIBLE_MINS_PER_APP)
        & (row_ratio <= MAX_ROW_PLAUSIBLE_MINS_PER_APP)
    ]
    if plausible.empty:
        return None
    sub_apps = int(plausible["nb_on_pitch"].sum())
    sub_mins = float(plausible["minutes_played"].sum())
    sub_ga = int(plausible["goals"].sum() + plausible["assists"].sum())
    if sub_mins < MIN_PARTIAL_WINDOW_MINUTES or sub_ga <= 0:
        return None
    if not _is_plausible_club_minutes(sub_mins, sub_apps):
        return None
    if (sub_mins / sub_ga) < MIN_PLAUSIBLE_MINS_PER_GA:
        return None
    return {
        "appearances": sub_apps,
        "minutes_played": sub_mins,
        "ga": sub_ga,
    }


def _parse_positive_market_value(value: object) -> float | None:
    """Returns a positive finite EUR market value as float, or None when missing/non-positive."""
    if value is None or isinstance(value, bool):
        return None
    try:
        num = float(value)
    except (TypeError, ValueError):
        return None
    if pd.isna(num) or num <= 0:
        return None
    return num


class PlayerStatsAggregator:
    def __init__(self, data_cache_dir: str | None = None, lazy_load: bool = True):
        self.data_cache_dir = data_cache_dir
        self._is_loaded = False
        self._players_df: pd.DataFrame | None = None
        self._player_valuations_peak_map: dict[int, float] = {}
        self._club_stats_map: dict[int, dict] = {}
        self._dc_appearances_map: dict[int, dict] = {}
        self._dc_post_perf_map: dict[int, dict] = {}
        self._senior_nat_map: dict[int, dict] = {}
        self._nat_perf_seen_ids: set[int] = set()
        self._intl_goals_df: pd.DataFrame | None = None
        self._intl_goals_by_team: dict[str, pd.DataFrame] = {}
        self._name_country_to_id: dict[tuple[str, str], int] = {}
        self._name_country_to_ids: dict[tuple[str, str], list[int]] = defaultdict(list)
        self._name_to_ids: dict[str, list[int]] = defaultdict(list)
        self._team_norm_name_to_ids: dict[tuple[str, str], set[int]] = defaultdict(set)
        self._team_token_key_to_ids: dict[tuple[str, tuple[str, ...]], set[int]] = defaultdict(set)
        self._cached_profiles: dict[int, dict] = {}
        self._all_players_nat_map: dict[int, str] = {}
        self._all_players_name_map: dict[int, str] = {}
        self._player_aliases_by_id: dict[int, list[str]] = defaultdict(list)
        self._wikidata_backfill_map: dict[int, dict] = {}
        self._historical_career_goals_map: dict[int, int] = {}
        self._as_of_date: str = STATS_AS_OF_DATE

        if not lazy_load:
            self.load_data()

    def _resolve_paths(self) -> dict[str, str | None]:
        """Resolves file paths for all datasets across local project & kagglehub cache."""
        home = os.path.expanduser("~")

        # 1. Davidcariboo (player-scores)
        dc_path = _resolve_kaggle_dataset_dir(home, "davidcariboo/player-scores", ["679", "671"])

        # 2. Salimt (football-datasets)
        salimt_path = _resolve_kaggle_dataset_dir(
            home, "xfkzujqjvx97n/football-datasets", ["2", "1"]
        )

        # 3. Martj42 (international-football-results-from-1872-to-2017)
        martj42_path = _resolve_kaggle_dataset_dir(
            home, "martj42/international-football-results-from-1872-to-2017", ["137", "1"]
        )

        repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
        return {
            "cache_json": os.path.join(
                repo_root,
                "data",
                "player_career_stats_summary.json",
            ),
            "players_csv": os.path.join(dc_path, "players.csv") if dc_path else None,
            "player_valuations_csv": (
                os.path.join(dc_path, "player_valuations.csv") if dc_path else None
            ),
            "appearances_csv": os.path.join(dc_path, "appearances.csv") if dc_path else None,
            "clubs_csv": os.path.join(dc_path, "clubs.csv") if dc_path else None,
            "all_clubs_json": os.path.join(repo_root, "all_clubs.json"),
            "all_players_json": os.path.join(repo_root, "all_players.json"),
            "aliases_config_json": os.path.join(repo_root, "data", "aliases_config.json"),
            "wikidata_backfill_json": os.path.join(
                repo_root, "data", "wikidata_career_backfill.json"
            ),
            "historical_career_goals_json": os.path.join(
                repo_root, "data", "historical_career_goals.json"
            ),
            "player_performances_csv": os.path.join(
                salimt_path, "player_performances", "player_performances.csv"
            )
            if salimt_path
            else None,
            "player_national_performances_csv": os.path.join(
                salimt_path, "player_national_performances", "player_national_performances.csv"
            )
            if salimt_path
            else None,
            "goalscorers_csv": os.path.join(martj42_path, "goalscorers.csv")
            if martj42_path
            else None,
            "results_csv": os.path.join(martj42_path, "results.csv") if martj42_path else None,
        }

    def load_data(self, force_reload: bool = False):
        """Loads and indexes datasets with entity disambiguation and deduplication."""
        if self._is_loaded and not force_reload:
            return

        if force_reload:
            self._is_loaded = False
            self._players_df = None
            self._player_valuations_peak_map = {}
            self._club_stats_map = {}
            self._dc_appearances_map = {}
            self._dc_post_perf_map = {}
            self._senior_nat_map = {}
            self._nat_perf_seen_ids = set()
            self._intl_goals_df = None
            self._intl_goals_by_team = {}
            self._name_country_to_id = {}
            self._name_country_to_ids = defaultdict(list)
            self._name_to_ids = defaultdict(list)
            self._team_norm_name_to_ids = defaultdict(set)
            self._team_token_key_to_ids = defaultdict(set)
            self._cached_profiles = {}
            self._all_players_nat_map = {}
            self._all_players_name_map = {}
            self._player_aliases_by_id = defaultdict(list)
            self._wikidata_backfill_map = {}
            self._historical_career_goals_map = {}
            self._as_of_date = STATS_AS_OF_DATE

        paths = self._resolve_paths()

        # Check for warm cache first
        if not force_reload and paths.get("cache_json") and os.path.exists(paths["cache_json"]):
            try:
                with open(paths["cache_json"], encoding="utf-8") as f:
                    cache_payload = json.load(f)
                    self._as_of_date = str(cache_payload.get("as_of_date") or STATS_AS_OF_DATE)
                    self._cached_profiles = {
                        int(k): v for k, v in cache_payload.get("profiles", {}).items()
                    }
                    # Index loaded names
                    for p_id, prof in self._cached_profiles.items():
                        norm_name = normalize_search_text(prof["name"])
                        norm_country = normalize_search_text(prof.get("nationality", ""))
                        if norm_name and norm_country:
                            self._name_country_to_id[(norm_name, norm_country)] = p_id
                        if norm_name:
                            self._name_to_ids[norm_name].append(p_id)
                    self._is_loaded = True
                    return
            except Exception:
                pass

        # 0. Load all_players.json nationality fallback and Wikidata CC0 backfill cache
        if paths.get("all_players_json") and os.path.exists(paths["all_players_json"]):
            try:
                with open(paths["all_players_json"], encoding="utf-8") as f:
                    all_players_rows = json.load(f)
                if isinstance(all_players_rows, list):
                    for entry in all_players_rows:
                        if not isinstance(entry, dict):
                            continue
                        raw_pid = entry.get("player_id")
                        is_numeric_pid = isinstance(raw_pid, int) or (
                            isinstance(raw_pid, str) and raw_pid.isdigit()
                        )
                        if not is_numeric_pid:
                            continue
                        pid_int = int(raw_pid)
                        raw_name = _sanitize_display_name(entry.get("Name"))
                        if raw_name:
                            self._all_players_name_map[pid_int] = raw_name
                        raw_nat = str(entry.get("Nationality") or "").strip()
                        if raw_nat and raw_nat.lower() not in ("unknown", "nan", "none"):
                            self._all_players_nat_map[pid_int] = normalize_nationality(raw_nat)
                        raw_aliases = entry.get("Aliases")
                        if isinstance(raw_aliases, list):
                            for raw_alias in raw_aliases:
                                clean_alias = _sanitize_display_name(raw_alias)
                                if (
                                    clean_alias
                                    and clean_alias not in self._player_aliases_by_id[pid_int]
                                ):
                                    self._player_aliases_by_id[pid_int].append(clean_alias)
            except Exception:
                pass

        if paths.get("wikidata_backfill_json") and os.path.exists(paths["wikidata_backfill_json"]):
            try:
                with open(paths["wikidata_backfill_json"], encoding="utf-8") as f:
                    wd_payload = json.load(f)
                for pid_k, rec in (wd_payload.get("players") or {}).items():
                    if str(pid_k).isdigit() and isinstance(rec, dict):
                        caps = int(rec.get("international_caps") or 0)
                        goals = int(rec.get("international_goals") or 0)
                        if caps > 0 and goals >= 0:
                            self._wikidata_backfill_map[int(pid_k)] = {
                                "caps": caps,
                                "goals": goals,
                            }
            except Exception:
                pass

        if paths.get("historical_career_goals_json") and os.path.exists(
            paths["historical_career_goals_json"]
        ):
            try:
                with open(paths["historical_career_goals_json"], encoding="utf-8") as f:
                    hcg_payload = json.load(f)
                for pid_k, rec in (hcg_payload.get("players") or {}).items():
                    if str(pid_k).isdigit() and isinstance(rec, dict):
                        cg = rec.get("career_goals")
                        if isinstance(cg, int) and not isinstance(cg, bool) and cg >= 0:
                            self._historical_career_goals_map[int(pid_k)] = cg
            except Exception:
                pass

        # 1. Load Player Profiles (players.csv)
        known_senior_nat_team_ids: set[int] = set()
        if paths["players_csv"] and os.path.exists(paths["players_csv"]):
            avail_player_cols = list(pd.read_csv(paths["players_csv"], nrows=0).columns)
            base_player_cols = [
                "player_id",
                "name",
                "country_of_citizenship",
                "position",
                "sub_position",
                "highest_market_value_in_eur",
                "image_url",
                "international_caps",
                "international_goals",
            ]
            optional_player_cols = [
                c
                for c in ("current_national_team_id", "date_of_birth", "market_value_in_eur")
                if c in avail_player_cols
            ]
            self._players_df = pd.read_csv(
                paths["players_csv"],
                usecols=base_player_cols + optional_player_cols,
                low_memory=False,
            )
            if "current_national_team_id" in self._players_df.columns:
                known_senior_nat_team_ids = set(
                    pd.to_numeric(self._players_df["current_national_team_id"], errors="coerce")
                    .dropna()
                    .astype(int)
                )
            # Index players by ID, (norm_name, norm_country), and norm_name
            player_index_rows: list[tuple[int, str, str, set[str]]] = []
            for _, row in self._players_df.iterrows():
                p_id = int(row["player_id"])
                name = _sanitize_display_name(row["name"])
                canon_name = self._all_players_name_map.get(p_id) or name
                raw_country = (
                    str(row["country_of_citizenship"])
                    if pd.notna(row["country_of_citizenship"])
                    else ""
                )
                country = self._all_players_nat_map.get(p_id) or (
                    normalize_nationality(raw_country) if raw_country else ""
                )

                norm_name = normalize_search_text(name)
                norm_canon = normalize_search_text(canon_name)
                norm_country = normalize_search_text(country)

                if norm_name and norm_country:
                    self._name_country_to_id[(norm_name, norm_country)] = p_id
                    self._name_country_to_ids[(norm_name, norm_country)].append(p_id)
                if norm_name:
                    self._name_to_ids[norm_name].append(p_id)
                if norm_canon and norm_canon != norm_name:
                    if norm_country:
                        self._name_country_to_id.setdefault((norm_canon, norm_country), p_id)
                        if p_id not in self._name_country_to_ids[(norm_canon, norm_country)]:
                            self._name_country_to_ids[(norm_canon, norm_country)].append(p_id)
                    if p_id not in self._name_to_ids[norm_canon]:
                        self._name_to_ids[norm_canon].append(p_id)

                team_norms: set[str] = set()
                if norm_country:
                    team_norms.add(norm_country)
                for extra_team in VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST.get(str(p_id), ()):
                    norm_extra = normalize_search_text(normalize_nationality(extra_team))
                    if norm_extra:
                        team_norms.add(norm_extra)
                player_index_rows.append((p_id, norm_name, norm_canon, team_norms))

            # Load player aliases from data/aliases_config.json (players.groups)
            if paths.get("aliases_config_json") and os.path.exists(paths["aliases_config_json"]):
                try:
                    with open(paths["aliases_config_json"], encoding="utf-8") as f:
                        aliases_cfg = json.load(f)
                    player_groups = (
                        aliases_cfg.get("players", {}).get("groups", [])
                        if isinstance(aliases_cfg, dict)
                        else []
                    )
                    if isinstance(player_groups, list):
                        for grp in player_groups:
                            if not isinstance(grp, dict) or grp.get("hidden"):
                                continue
                            disp = _sanitize_display_name(grp.get("display_name"))
                            grp_aliases = grp.get("aliases") or []
                            if not isinstance(grp_aliases, list):
                                grp_aliases = []
                            raw_pid = grp.get("player_id")
                            target_pid: int | None = None
                            if isinstance(raw_pid, int) or (
                                isinstance(raw_pid, str) and raw_pid.isdigit()
                            ):
                                target_pid = int(raw_pid)
                            elif disp:
                                matched_ids = list(
                                    dict.fromkeys(
                                        self._name_to_ids.get(normalize_search_text(disp), [])
                                    )
                                )
                                if len(matched_ids) == 1:
                                    target_pid = matched_ids[0]
                            if target_pid is None:
                                continue
                            for candidate_alias in [disp, *grp_aliases]:
                                clean_alias = _sanitize_display_name(candidate_alias)
                                if (
                                    clean_alias
                                    and clean_alias not in self._player_aliases_by_id[target_pid]
                                ):
                                    self._player_aliases_by_id[target_pid].append(clean_alias)
                except Exception:
                    pass

            # Build per-team exact-name and multi-token collision indexes for homonym rejection
            for p_id, norm_name, norm_canon, team_norms in player_index_rows:
                if not team_norms:
                    continue
                all_norms: set[str] = set()
                if norm_name:
                    all_norms.add(norm_name)
                if norm_canon:
                    all_norms.add(norm_canon)
                for alias in self._player_aliases_by_id.get(p_id, ()):
                    norm_alias = normalize_search_text(alias)
                    if norm_alias:
                        all_norms.add(norm_alias)
                token_keys = {
                    tk for tk in (_sorted_multi_tokens(n) for n in all_norms) if tk is not None
                }
                for team_norm in team_norms:
                    for n in all_norms:
                        self._team_norm_name_to_ids[(team_norm, n)].add(p_id)
                    for tk in token_keys:
                        self._team_token_key_to_ids[(team_norm, tk)].add(p_id)

        # 1b. Load Player Valuations peak fallback (player_valuations.csv)
        if paths.get("player_valuations_csv") and os.path.exists(paths["player_valuations_csv"]):
            try:
                val_cols = list(pd.read_csv(paths["player_valuations_csv"], nrows=0).columns)
                if "player_id" in val_cols and "market_value_in_eur" in val_cols:
                    df_vals = pd.read_csv(
                        paths["player_valuations_csv"],
                        usecols=["player_id", "market_value_in_eur"],
                        low_memory=False,
                    )
                    df_vals["player_id"] = pd.to_numeric(df_vals["player_id"], errors="coerce")
                    df_vals["market_value_in_eur"] = pd.to_numeric(
                        df_vals["market_value_in_eur"], errors="coerce"
                    )
                    df_vals = df_vals.dropna(subset=["player_id", "market_value_in_eur"])
                    df_vals = df_vals[df_vals["market_value_in_eur"] > 0]
                    if not df_vals.empty:
                        grouped_peaks = df_vals.groupby(df_vals["player_id"].astype(int))[
                            "market_value_in_eur"
                        ].max()
                        self._player_valuations_peak_map = {
                            int(pid): float(val) for pid, val in grouped_peaks.items()
                        }
            except Exception:
                pass

        # 2. Load Senior National Performances (caps and goals, excluding youth/Olympic teams)
        if paths["player_national_performances_csv"] and os.path.exists(
            paths["player_national_performances_csv"]
        ):
            nat_cols = list(pd.read_csv(paths["player_national_performances_csv"], nrows=0).columns)
            team_name_col = next(
                (c for c in ("team_name", "national_team", "team") if c in nat_cols),
                None,
            )
            use_nat_cols = [
                c for c in ("player_id", "matches", "goals", "career_state") if c in nat_cols
            ]
            if "team_id" in nat_cols:
                use_nat_cols.append("team_id")
            if team_name_col:
                use_nat_cols.append(team_name_col)

            df_nat = pd.read_csv(
                paths["player_national_performances_csv"],
                usecols=use_nat_cols,
                low_memory=False,
            )
            df_nat["player_id"] = pd.to_numeric(df_nat["player_id"], errors="coerce")
            df_nat["matches"] = pd.to_numeric(df_nat["matches"], errors="coerce").fillna(0)
            df_nat["goals"] = pd.to_numeric(df_nat["goals"], errors="coerce").fillna(0)
            df_nat = df_nat[df_nat["player_id"].notna()]
            self._nat_perf_seen_ids = set(df_nat["player_id"].astype(int))

            # Filter out youth/Olympic rows by team name when available
            if team_name_col:
                df_nat = df_nat[~df_nat[team_name_col].apply(_is_youth_team_name)]
            elif "team_id" in df_nat.columns and not df_nat.empty:
                df_nat["team_id"] = pd.to_numeric(df_nat["team_id"], errors="coerce")
                # Identify senior national team_ids via players.csv current_national_team_id
                # union team_ids whose senior cap distribution exceeds youth-team limits
                tid_stats = (
                    df_nat.dropna(subset=["team_id"])
                    .groupby("team_id")
                    .agg(
                        max_matches=("matches", "max"),
                        mean_matches=("matches", "mean"),
                    )
                )
                inferred_senior_tids = set(
                    tid_stats[
                        (tid_stats["max_matches"] >= 50) & (tid_stats["mean_matches"] >= 8.0)
                    ].index.astype(int)
                )
                senior_tids = known_senior_nat_team_ids | inferred_senior_tids
                if senior_tids:
                    df_nat = df_nat[df_nat["team_id"].isin(senior_tids)]

            # Select matches and goals from the same senior row with maximum matches
            if not df_nat.empty:
                if "career_state" in df_nat.columns:
                    df_nat["_is_current"] = (
                        df_nat["career_state"].astype(str) == "CURRENT_NATIONAL_PLAYER"
                    ).astype(int)
                else:
                    df_nat["_is_current"] = 0
                df_nat_sorted = df_nat.sort_values(
                    by=["player_id", "matches", "goals", "_is_current"],
                    ascending=[True, False, False, False],
                )
                top_rows = df_nat_sorted.drop_duplicates(subset=["player_id"], keep="first")
                for row in top_rows.itertuples():
                    self._senior_nat_map[int(row.player_id)] = {
                        "caps": int(row.matches),
                        "goals": int(row.goals),
                    }

        # 3a. Load Club ID -> Name lookup (clubs.csv + all_clubs.json) and Verified Match-Level Club Appearances
        club_id_to_name: dict[int, str] = {}
        if paths.get("clubs_csv") and os.path.exists(paths["clubs_csv"]):
            clubs_cols = list(pd.read_csv(paths["clubs_csv"], nrows=0).columns)
            if "club_id" in clubs_cols and "name" in clubs_cols:
                df_clubs = pd.read_csv(
                    paths["clubs_csv"], usecols=["club_id", "name"], low_memory=False
                )
                df_clubs["club_id"] = pd.to_numeric(df_clubs["club_id"], errors="coerce")
                for row in df_clubs.dropna(subset=["club_id", "name"]).itertuples():
                    cname = str(row.name).strip()
                    if cname:
                        club_id_to_name[int(row.club_id)] = cname

        if paths.get("all_clubs_json") and os.path.exists(paths["all_clubs_json"]):
            try:
                with open(paths["all_clubs_json"], encoding="utf-8") as f:
                    all_clubs_data = json.load(f)
                if isinstance(all_clubs_data, list):
                    for entry in all_clubs_data:
                        if not isinstance(entry, dict):
                            continue
                        raw_cid = entry.get("club_id")
                        cname = str(entry.get("name", "")).strip()
                        if (
                            cname
                            and (
                                isinstance(raw_cid, int)
                                or (isinstance(raw_cid, str) and raw_cid.isdigit())
                            )
                            and int(raw_cid) not in club_id_to_name
                        ):
                            club_id_to_name[int(raw_cid)] = cname
            except Exception:
                pass

        if paths.get("appearances_csv") and os.path.exists(paths["appearances_csv"]):
            app_avail_cols = list(pd.read_csv(paths["appearances_csv"], nrows=0).columns)
            app_usecols = ["player_id", "minutes_played", "goals", "assists"]
            has_club_id = "player_club_id" in app_avail_cols
            has_date = "date" in app_avail_cols
            if has_club_id:
                app_usecols.append("player_club_id")
            if has_date:
                app_usecols.append("date")

            df_app = pd.read_csv(
                paths["appearances_csv"],
                usecols=app_usecols,
                low_memory=False,
            )
            df_app["player_id"] = pd.to_numeric(df_app["player_id"], errors="coerce")
            df_app["minutes_played"] = pd.to_numeric(
                df_app["minutes_played"], errors="coerce"
            ).fillna(0)
            df_app["goals"] = pd.to_numeric(df_app["goals"], errors="coerce").fillna(0)
            df_app["assists"] = pd.to_numeric(df_app["assists"], errors="coerce").fillna(0)
            df_app = df_app[df_app["player_id"].notna() & (df_app["minutes_played"] > 0)]
            if has_date:
                df_app["date"] = df_app["date"].astype(str).str.strip()
                df_app = df_app[df_app["date"] <= STATS_AS_OF_DATE]

            dc_clubs_by_pid: dict[int, list[str]] = defaultdict(list)
            dc_club_counts: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))
            post_clubs_by_pid: dict[int, list[str]] = defaultdict(list)
            if has_club_id and club_id_to_name:
                df_app["player_club_id"] = pd.to_numeric(df_app["player_club_id"], errors="coerce")
                # Exclude youth, reserve, and B-team club appearances before aggregating
                youth_club_ids = {
                    cid
                    for cid, cname in club_id_to_name.items()
                    if _is_youth_or_reserve_club_name(cname)
                }
                if youth_club_ids:
                    df_app = df_app[~df_app["player_club_id"].isin(youth_club_ids)]
                seen_pairs: set[tuple[int, str]] = set()
                seen_post_pairs: set[tuple[int, str]] = set()
                date_iter = df_app["date"] if has_date else [None] * len(df_app)
                for pid_val, cid_val, d_val in zip(
                    df_app["player_id"], df_app["player_club_id"], date_iter, strict=False
                ):
                    if pd.notna(cid_val):
                        raw_cname = club_id_to_name.get(int(cid_val))
                        if raw_cname and not _is_youth_or_reserve_club_name(raw_cname):
                            cname = _canonicalize_club_name(raw_cname)
                            if not cname or _is_youth_or_reserve_club_name(cname):
                                continue
                            pid_int = int(pid_val)
                            dc_club_counts[pid_int][cname] += 1
                            pair = (pid_int, cname)
                            if pair not in seen_pairs:
                                seen_pairs.add(pair)
                                dc_clubs_by_pid[pid_int].append(cname)
                            if (
                                has_date
                                and d_val
                                and d_val > PERF_AS_OF_DATE
                                and pair not in seen_post_pairs
                            ):
                                seen_post_pairs.add(pair)
                                post_clubs_by_pid[pid_int].append(cname)

            dc_grouped = df_app.groupby("player_id").agg(
                appearances=("minutes_played", "count"),
                minutes_played=("minutes_played", "sum"),
                goals=("goals", "sum"),
                assists=("assists", "sum"),
            )
            for row in dc_grouped.itertuples():
                p_id = int(row.Index)
                dc_goals = int(row.goals)
                dc_assists = int(row.assists)
                clubs_list = dc_clubs_by_pid.get(p_id, [])
                counts_for_pid = dc_club_counts.get(p_id)
                primary_club = (
                    max(counts_for_pid.items(), key=lambda item: (item[1], item[0]))[0]
                    if counts_for_pid
                    else (clubs_list[0] if clubs_list else "")
                )
                self._dc_appearances_map[p_id] = {
                    "appearances": int(row.appearances),
                    "minutes_played": float(row.minutes_played),
                    "goals": dc_goals,
                    "assists": dc_assists,
                    "ga": dc_goals + dc_assists,
                    "primary_club": primary_club,
                    "clubs": clubs_list,
                }

            if has_date:
                df_post = df_app[df_app["date"] > PERF_AS_OF_DATE]
                if not df_post.empty:
                    post_grouped = df_post.groupby("player_id").agg(
                        appearances=("minutes_played", "count"),
                        minutes_played=("minutes_played", "sum"),
                        goals=("goals", "sum"),
                        assists=("assists", "sum"),
                    )
                    for row in post_grouped.itertuples():
                        p_id = int(row.Index)
                        p_goals = int(row.goals)
                        p_assists = int(row.assists)
                        self._dc_post_perf_map[p_id] = {
                            "appearances": int(row.appearances),
                            "minutes_played": float(row.minutes_played),
                            "goals": p_goals,
                            "assists": p_assists,
                            "ga": p_goals + p_assists,
                            "clubs": post_clubs_by_pid.get(p_id, []),
                        }

        # 3b. Load Senior Club Career Performances (player_performances.csv, excluding youth/reserve/B-teams)
        if paths["player_performances_csv"] and os.path.exists(paths["player_performances_csv"]):
            df_perf = pd.read_csv(
                paths["player_performances_csv"],
                usecols=[
                    "player_id",
                    "team_name",
                    "nb_on_pitch",
                    "goals",
                    "assists",
                    "minutes_played",
                ],
                low_memory=False,
            )
            for col in ("nb_on_pitch", "goals", "assists", "minutes_played"):
                df_perf[col] = pd.to_numeric(df_perf[col], errors="coerce").fillna(0)

            # Exclude youth, reserve, and B-team squads from senior club totals (deduped over unique names)
            unique_team_names = df_perf["team_name"].dropna().unique()
            reserve_team_names = {t for t in unique_team_names if _is_youth_or_reserve_club_name(t)}
            if reserve_team_names:
                df_perf = df_perf[~df_perf["team_name"].isin(reserve_team_names)]

            # Precompute senior clubs and primary club per player in a single vectorized pass
            # Only include stints where the player actually stepped onto the pitch (nb_on_pitch > 0)
            # so zero-appearance bench stints do not leak into club histories or daily puzzles.
            perf_clubs_by_pid: dict[int, list[str]] = defaultdict(list)
            perf_primary_club_by_pid: dict[int, str] = {}
            df_perf_named = df_perf[df_perf["nb_on_pitch"] > 0].dropna(subset=["team_name"]).copy()
            remaining_unique = df_perf_named["team_name"].unique()
            canon_team_map = {}
            for raw_t in remaining_unique:
                canon_t = _canonicalize_club_name(raw_t)
                canon_team_map[raw_t] = (
                    "" if (not canon_t or _is_youth_or_reserve_club_name(canon_t)) else canon_t
                )
            df_perf_named["team_name"] = df_perf_named["team_name"].map(canon_team_map)
            df_perf_named = df_perf_named[df_perf_named["team_name"] != ""]
            if not df_perf_named.empty:
                club_apps_df = (
                    df_perf_named.groupby(["player_id", "team_name"], as_index=False)["nb_on_pitch"]
                    .sum()
                    .sort_values(
                        by=["player_id", "nb_on_pitch", "team_name"],
                        ascending=[True, False, True],
                    )
                )
                for row in club_apps_df.itertuples(index=False):
                    pid_int = int(row.player_id)
                    tname = row.team_name
                    perf_clubs_by_pid[pid_int].append(tname)
                    if pid_int not in perf_primary_club_by_pid:
                        perf_primary_club_by_pid[pid_int] = tname

            perf_agg = df_perf.groupby("player_id").agg(
                appearances=("nb_on_pitch", "sum"),
                goals=("goals", "sum"),
                assists=("assists", "sum"),
                minutes_played=("minutes_played", "sum"),
            )

            # Identify players needing per-row plausible perf_window fallback
            pids_needing_perf_window: set[int] = set()
            for row in perf_agg.itertuples():
                pid_int = int(row.Index)
                total_apps = int(row.appearances)
                total_goals = int(row.goals)
                total_assists = int(row.assists)
                raw_minutes = float(row.minutes_played)
                unique_clubs = list(perf_clubs_by_pid.get(pid_int, []))
                primary_club = perf_primary_club_by_pid.get(
                    pid_int, unique_clubs[0] if unique_clubs else ""
                )

                dc_stats = self._dc_appearances_map.get(pid_int)
                post_stats = self._dc_post_perf_map.get(pid_int)
                post_apps = post_stats["appearances"] if post_stats else 0
                post_goals = post_stats["goals"] if post_stats else 0
                post_assists = post_stats["assists"] if post_stats else 0
                post_mins = post_stats["minutes_played"] if post_stats else 0.0

                reconciled_apps = max(
                    total_apps + post_apps,
                    dc_stats["appearances"] if dc_stats else 0,
                )
                reconciled_goals = max(
                    total_goals + post_goals,
                    dc_stats["goals"] if dc_stats else 0,
                )
                reconciled_assists = max(
                    total_assists + post_assists,
                    dc_stats["assists"] if dc_stats else 0,
                )
                if post_stats and post_stats.get("clubs"):
                    for post_club in post_stats["clubs"]:
                        if post_club and post_club not in unique_clubs:
                            unique_clubs.append(post_club)
                if not primary_club and dc_stats and dc_stats.get("primary_club"):
                    primary_club = dc_stats["primary_club"]

                verified_minutes: float | None = None
                dc_window: dict | None = None

                if reconciled_apps == total_apps:
                    if _is_plausible_club_minutes(raw_minutes, total_apps):
                        verified_minutes = raw_minutes
                    elif dc_stats and total_apps > 0:
                        coverage = dc_stats["appearances"] / total_apps
                        if coverage >= MIN_DC_COVERAGE_RATIO and _is_plausible_club_minutes(
                            dc_stats["minutes_played"], total_apps
                        ):
                            verified_minutes = dc_stats["minutes_played"]
                        else:
                            dc_window = {
                                "appearances": dc_stats["appearances"],
                                "minutes_played": dc_stats["minutes_played"],
                                "ga": dc_stats["ga"],
                            }
                else:
                    if (
                        post_apps > 0
                        and post_mins > 0
                        and reconciled_apps == total_apps + post_apps
                        and _is_plausible_club_minutes(raw_minutes, total_apps)
                        and _is_plausible_club_minutes(raw_minutes + post_mins, reconciled_apps)
                    ):
                        verified_minutes = raw_minutes + post_mins
                    elif (
                        dc_stats
                        and reconciled_apps > 0
                        and (dc_stats["appearances"] / reconciled_apps) >= MIN_DC_COVERAGE_RATIO
                        and _is_plausible_club_minutes(dc_stats["minutes_played"], reconciled_apps)
                    ):
                        verified_minutes = dc_stats["minutes_played"]
                    elif dc_stats:
                        dc_window = {
                            "appearances": dc_stats["appearances"],
                            "minutes_played": dc_stats["minutes_played"],
                            "ga": dc_stats["ga"],
                        }

                if verified_minutes is None and (
                    not dc_window
                    or dc_window["minutes_played"] < MIN_PARTIAL_WINDOW_MINUTES
                    or dc_window["ga"] <= 0
                ):
                    pids_needing_perf_window.add(pid_int)

                self._club_stats_map[pid_int] = {
                    "appearances": reconciled_apps,
                    "goals": reconciled_goals,
                    "assists": reconciled_assists,
                    "minutes_played": verified_minutes,
                    "dc_window": dc_window,
                    "perf_window": None,
                    "primary_club": primary_club,
                    "clubs": unique_clubs,
                }

            if pids_needing_perf_window:
                sub_perf = df_perf[df_perf["player_id"].isin(pids_needing_perf_window)]
                for p_id, group in sub_perf.groupby("player_id"):
                    self._club_stats_map[int(p_id)]["perf_window"] = _compute_plausible_perf_window(
                        group
                    )

        # 4. Load martj42 Goalscorers & Tournament Context (cutoff-bounded and deduplicated)
        if paths["goalscorers_csv"] and os.path.exists(paths["goalscorers_csv"]):
            df_goals = pd.read_csv(paths["goalscorers_csv"])
            df_goals = df_goals[df_goals["own_goal"] == False]
            if "date" in df_goals.columns:
                df_goals = df_goals[df_goals["date"].astype(str) <= STATS_AS_OF_DATE]
            dedup_cols = [
                c
                for c in ("date", "home_team", "away_team", "team", "scorer", "minute")
                if c in df_goals.columns
            ]
            if dedup_cols:
                df_goals = df_goals.drop_duplicates(subset=dedup_cols, keep="first")
            if paths["results_csv"] and os.path.exists(paths["results_csv"]):
                df_res = pd.read_csv(
                    paths["results_csv"], usecols=["date", "home_team", "away_team", "tournament"]
                )
                df_res = df_res.drop_duplicates(
                    subset=["date", "home_team", "away_team"], keep="first"
                )
                df_goals = pd.merge(
                    df_goals, df_res, on=["date", "home_team", "away_team"], how="left"
                )
            else:
                df_goals["tournament"] = "Unknown"

            df_goals["goal_year"] = pd.to_numeric(
                df_goals["date"].astype(str).str.slice(0, 4), errors="coerce"
            )
            df_goals["norm_scorer"] = df_goals["scorer"].apply(
                lambda x: normalize_search_text(str(x))
            )
            df_goals["norm_tokens"] = df_goals["norm_scorer"].apply(_sorted_multi_tokens)
            df_goals["norm_team"] = df_goals["team"].apply(
                lambda x: normalize_search_text(normalize_nationality(str(x)))
            )
            self._intl_goals_df = df_goals
            self._intl_goals_by_team = {
                str(team_key): group_df for team_key, group_df in df_goals.groupby("norm_team")
            }

        self._is_loaded = True

    def get_player_id(self, name_or_id: int | str, country: str | None = None) -> int | None:
        """Resolves a player name or ID to their canonical Transfermarkt player_id."""
        self.load_data()

        if isinstance(name_or_id, int) or (isinstance(name_or_id, str) and name_or_id.isdigit()):
            p_id = int(name_or_id)
            if p_id in self._cached_profiles:
                return p_id
            if self._players_df is not None and (self._players_df["player_id"] == p_id).any():
                return p_id
            return None

        norm_name = normalize_search_text(str(name_or_id))
        if country:
            norm_country = normalize_search_text(str(country))
            if (norm_name, norm_country) in self._name_country_to_id:
                return self._name_country_to_id[(norm_name, norm_country)]

        candidate_ids = self._name_to_ids.get(norm_name, [])
        if not candidate_ids:
            # Check token permutation (e.g. "Son Heung-min" vs "Heung-min Son")
            norm_tokens = set(norm_name.split())
            if norm_tokens:
                for indexed_norm, p_ids in self._name_to_ids.items():
                    if set(indexed_norm.split()) == norm_tokens:
                        candidate_ids = p_ids
                        break

        if not candidate_ids:
            return None
        if len(candidate_ids) == 1:
            return candidate_ids[0]

        # Disambiguate by highest peak market value
        if self._players_df is not None:
            sub_df = self._players_df[self._players_df["player_id"].isin(candidate_ids)]
            sorted_df = sub_df.sort_values(by="highest_market_value_in_eur", ascending=False)
            if not sorted_df.empty:
                return int(sorted_df.iloc[0]["player_id"])

        return candidate_ids[0]

    def get_player_career_stats(
        self, identifier: int | str, country: str | None = None
    ) -> dict | None:
        """
        Returns the unified, deduplicated career statistics dictionary for a player.
        """
        self.load_data()
        p_id = self.get_player_id(identifier, country)
        if not p_id:
            return None

        if p_id in self._cached_profiles:
            return self._cached_profiles[p_id]

        p_row = self._players_df[self._players_df["player_id"] == p_id].iloc[0]
        canonical_name = self._all_players_name_map.get(p_id) or _sanitize_display_name(
            p_row["name"]
        )
        raw_nationality = (
            str(p_row["country_of_citizenship"]).strip()
            if pd.notna(p_row["country_of_citizenship"])
            else ""
        )
        if p_id in self._all_players_nat_map:
            nationality = self._all_players_nat_map[p_id]
        elif not raw_nationality or raw_nationality.lower() in ("unknown", "nan", "none"):
            nationality = "Unknown"
        else:
            nationality = normalize_nationality(raw_nationality)
        position = str(p_row["position"]) if pd.notna(p_row["position"]) else "Unknown"
        sub_position = str(p_row["sub_position"]) if pd.notna(p_row["sub_position"]) else position
        peak_val = _parse_positive_market_value(p_row.get("highest_market_value_in_eur"))
        if peak_val is None and "market_value_in_eur" in p_row.index:
            peak_val = _parse_positive_market_value(p_row.get("market_value_in_eur"))
        if peak_val is None:
            peak_val = _parse_positive_market_value(self._player_valuations_peak_map.get(p_id))
        portraits_delta = getattr(self, "_portraits_delta_map", None)
        if portraits_delta is None:
            portraits_delta = load_delta_portraits()
            self._portraits_delta_map = portraits_delta
        delta_portrait = portraits_delta.get(str(p_id))
        if isinstance(delta_portrait, dict) and delta_portrait.get("image_url"):
            image_url = str(delta_portrait["image_url"]).strip()
        else:
            raw_img = str(p_row["image_url"]).strip() if pd.notna(p_row["image_url"]) else ""
            image_url = "" if "transfermarkt.technology" in raw_img.lower() else raw_img

        # 1. Club Career Stats (fall back to _dc_appearances_map when absent from player_performances.csv)
        club_data = self._club_stats_map.get(p_id)
        if club_data is not None:
            club_stats_source = CLUB_STATS_SOURCE_SALIMT
        else:
            dc_stats = self._dc_appearances_map.get(p_id)
            if dc_stats and dc_stats["appearances"] > 0:
                club_stats_source = CLUB_STATS_SOURCE_DC_POST_2012
                dc_apps = dc_stats["appearances"]
                dc_mins = dc_stats["minutes_played"]
                verified_dc_mins = dc_mins if _is_plausible_club_minutes(dc_mins, dc_apps) else None
                club_data = {
                    "appearances": dc_apps,
                    "goals": dc_stats["goals"],
                    "assists": dc_stats["assists"],
                    "minutes_played": verified_dc_mins,
                    "dc_window": {
                        "appearances": dc_apps,
                        "minutes_played": dc_mins,
                        "ga": dc_stats["ga"],
                    },
                    "perf_window": None,
                    "primary_club": dc_stats.get("primary_club", ""),
                    "clubs": list(dc_stats.get("clubs", [])),
                }
            else:
                club_stats_source = CLUB_STATS_SOURCE_NONE
                club_data = {
                    "appearances": 0,
                    "goals": 0,
                    "assists": 0,
                    "minutes_played": None,
                    "dc_window": None,
                    "perf_window": None,
                    "primary_club": "",
                    "clubs": [],
                }

        # 2. Senior International Caps & Goals
        has_current_nat_team = "current_national_team_id" in p_row.index and pd.notna(
            p_row["current_national_team_id"]
        )
        senior_nat = self._senior_nat_map.get(p_id, None)
        if senior_nat and senior_nat["caps"] > 0:
            intl_caps = senior_nat["caps"]
            intl_goals = senior_nat["goals"]
        elif p_id in self._nat_perf_seen_ids and not has_current_nat_team:
            # Player appeared in player_national_performances.csv exclusively for youth teams
            intl_caps = 0
            intl_goals = 0
        else:
            p_caps = (
                int(p_row["international_caps"]) if pd.notna(p_row["international_caps"]) else 0
            )
            p_goals = (
                int(p_row["international_goals"]) if pd.notna(p_row["international_goals"]) else 0
            )
            if (
                p_goals > p_caps
                and p_id not in SENIOR_GOALS_EXCEED_CAPS_ALLOWLIST
                and not has_current_nat_team
            ):
                # Guard against unverified youth international records leaked into players.csv
                intl_caps = 0
                intl_goals = 0
            else:
                intl_caps = p_caps
                intl_goals = p_goals

        # Backfill missing senior international caps/goals from deterministic Wikidata CC0 cache
        if intl_caps == 0 and p_id in self._wikidata_backfill_map:
            wd_nat = self._wikidata_backfill_map[p_id]
            intl_caps = wd_nat["caps"]
            intl_goals = wd_nat["goals"]

        # 3. martj42 Tournament Breakdown (guarded against zero-goal profiles, homonyms & over-counting)
        wc_goals = 0
        euro_goals = 0
        copa_goals = 0
        qual_goals = 0
        friendly_goals = 0
        penalties_scored = 0

        if self._intl_goals_df is not None and intl_goals > 0 and intl_caps > 0:
            norm_n = normalize_search_text(canonical_name)
            raw_p_name = _sanitize_display_name(p_row["name"])
            norm_raw = normalize_search_text(raw_p_name)
            norm_c = normalize_search_text(normalize_nationality(nationality))

            allowed_teams: list[str] = []
            if norm_c:
                allowed_teams.append(norm_c)
            for extra_team in VERIFIED_DUAL_CITIZENSHIP_ALLOWLIST.get(str(p_id), ()):
                norm_extra = normalize_search_text(normalize_nationality(extra_team))
                if norm_extra and norm_extra not in allowed_teams:
                    allowed_teams.append(norm_extra)

            alias_norms = {
                normalize_search_text(a) for a in self._player_aliases_by_id.get(p_id, ()) if a
            }
            alias_norms.discard("")

            same_name_country_ids = set(self._name_country_to_ids.get((norm_n, norm_c), [p_id]))
            for team_norm in allowed_teams:
                same_name_country_ids.update(
                    self._team_norm_name_to_ids.get((team_norm, norm_n), set())
                )
            is_homonym = len(same_name_country_ids - {p_id}) > 0

            matched_frames: list[pd.DataFrame] = []
            for team_norm in allowed_teams:
                team_df = self._intl_goals_by_team.get(team_norm)
                if team_df is None or team_df.empty:
                    continue

                eligible_exact: set[str] = set()
                if norm_n:
                    eligible_exact.add(norm_n)
                for secondary_norm in ({norm_raw} | alias_norms) - {norm_n, ""}:
                    colliding = self._team_norm_name_to_ids.get(
                        (team_norm, secondary_norm), set()
                    ) - {p_id}
                    if not colliding:
                        eligible_exact.add(secondary_norm)

                eligible_tokens: set[tuple[str, ...]] = set()
                for candidate_norm in eligible_exact:
                    tok_key = _sorted_multi_tokens(candidate_norm)
                    if tok_key is not None:
                        colliding_toks = self._team_token_key_to_ids.get(
                            (team_norm, tok_key), set()
                        ) - {p_id}
                        if not colliding_toks:
                            eligible_tokens.add(tok_key)

                if not eligible_exact and not eligible_tokens:
                    continue

                mask = team_df["norm_scorer"].isin(eligible_exact)
                if eligible_tokens:
                    mask = mask | team_df["norm_tokens"].isin(eligible_tokens)
                team_matches = team_df[mask]
                if not team_matches.empty:
                    matched_frames.append(team_matches)

            m_goals = (
                pd.concat(matched_frames, ignore_index=True)
                if matched_frames
                else self._intl_goals_df.iloc[0:0]
            )

            # Guard against historical homonyms using date_of_birth when available
            if (
                not m_goals.empty
                and "date_of_birth" in p_row.index
                and pd.notna(p_row["date_of_birth"])
            ):
                dob_str = str(p_row["date_of_birth"]).strip()
                if len(dob_str) >= 4 and dob_str[:4].isdigit():
                    birth_year = int(dob_str[:4])
                    m_goals = m_goals[
                        m_goals["goal_year"].isna()
                        | (
                            (m_goals["goal_year"] >= birth_year + 15)
                            & (m_goals["goal_year"] <= birth_year + 45)
                        )
                    ]

            if not m_goals.empty:
                wc_goals = min(
                    int(len(m_goals[m_goals["tournament"] == "FIFA World Cup"])),
                    MAX_WORLD_CUP_GOALS,
                )
                euro_goals = int(len(m_goals[m_goals["tournament"] == "UEFA Euro"]))
                copa_goals = int(len(m_goals[m_goals["tournament"] == "Copa América"]))
                qual_goals = int(
                    len(
                        m_goals[
                            m_goals["tournament"].str.contains(
                                "qualification|qualif", case=False, na=False
                            )
                        ]
                    )
                )
                friendly_goals = int(len(m_goals[m_goals["tournament"] == "Friendly"]))
                penalties_scored = int(len(m_goals[m_goals["penalty"] == True]))

                sub_sum = wc_goals + euro_goals + copa_goals + qual_goals + friendly_goals
                if sub_sum > intl_goals:
                    if not is_homonym and (
                        sub_sum <= intl_caps or p_id in SENIOR_GOALS_EXCEED_CAPS_ALLOWLIST
                    ):
                        # Reconcile stale Salimt international.goals with verified martj42 totals
                        intl_goals = sub_sum
                    else:
                        # Homonym collision or impossible goal count: reject ambiguous attribution
                        wc_goals = 0
                        euro_goals = 0
                        copa_goals = 0
                        qual_goals = 0
                        friendly_goals = 0
                        penalties_scored = 0

                penalties_scored = min(penalties_scored, intl_goals)

        # 4. Overall Unified Totals & Club-Aligned Efficiency (computed after reconciliation)
        tot_apps = club_data["appearances"] + intl_caps
        tot_goals = club_data["goals"] + intl_goals
        tot_assists = club_data["assists"]
        tot_ga = tot_goals + tot_assists
        goals_per_game = round(tot_goals / tot_apps, 2) if tot_apps > 0 else 0.0

        club_ga = club_data["goals"] + club_data["assists"]
        verified_club_minutes = club_data.get("minutes_played")
        dc_window = club_data.get("dc_window")
        perf_window = club_data.get("perf_window")

        if club_ga <= 0:
            mins_per_ga = None
        elif verified_club_minutes is not None and verified_club_minutes > 0:
            mins_per_ga = round(verified_club_minutes / club_ga, 1)
        elif (
            dc_window
            and dc_window["minutes_played"] >= MIN_PARTIAL_WINDOW_MINUTES
            and dc_window["ga"] > 0
        ):
            mins_per_ga = round(dc_window["minutes_played"] / dc_window["ga"], 1)
        elif (
            perf_window
            and perf_window["minutes_played"] >= MIN_PARTIAL_WINDOW_MINUTES
            and perf_window["ga"] > 0
        ):
            mins_per_ga = round(perf_window["minutes_played"] / perf_window["ga"], 1)
        else:
            mins_per_ga = None

        canonical_clubs = _deduplicate_canonical_clubs(list(club_data.get("clubs") or []))
        raw_primary = club_data.get("primary_club") or ""
        canonical_primary = (
            _canonicalize_club_name(raw_primary)
            if raw_primary and not _is_youth_or_reserve_club_name(raw_primary)
            else ""
        )
        if not canonical_primary or _is_youth_or_reserve_club_name(canonical_primary):
            canonical_primary = canonical_clubs[0] if canonical_clubs else ""

        club_stats_completeness = classify_club_stats_completeness(
            club_appearances=club_data["appearances"],
            intl_caps=intl_caps,
            canonical_clubs=canonical_clubs,
            club_stats_source=club_stats_source,
            overall_total_goals=tot_goals,
            historical_career_goals=self._historical_career_goals_map.get(p_id),
        )

        profile = {
            "player_id": p_id,
            "name": canonical_name,
            "nationality": nationality,
            "position": position,
            "sub_position": sub_position,
            "peak_market_value": peak_val,
            "image_url": image_url,
            "club_stats_source": club_stats_source,
            "club_stats_completeness": club_stats_completeness,
            "club": {
                "appearances": club_data["appearances"],
                "goals": club_data["goals"],
                "assists": club_data["assists"],
                "minutes_played": verified_club_minutes,
                "mins_per_ga": mins_per_ga,
                "distinct_clubs_count": len(canonical_clubs),
                "primary_club": canonical_primary,
                "clubs": canonical_clubs,
            },
            "international": {
                "caps": intl_caps,
                "goals": intl_goals,
                "world_cup_goals": wc_goals,
                "euro_goals": euro_goals,
                "copa_america_goals": copa_goals,
                "qualifier_goals": qual_goals,
                "friendly_goals": friendly_goals,
                "penalties_scored": penalties_scored,
            },
            "overall": {
                "total_appearances": tot_apps,
                "total_goals": tot_goals,
                "total_assists": tot_assists,
                "assists_scope": "club_only",
                "total_ga": tot_ga,
                "goals_per_game": goals_per_game,
                "mins_per_ga": mins_per_ga,
            },
        }

        self._cached_profiles[p_id] = profile
        return profile


def annotate_summary_completeness(
    summary_path: str | None = None,
    historical_goals_path: str | None = None,
    write: bool = True,
) -> dict[str, int]:
    """
    Deterministically annotates ``club_stats_source`` and ``club_stats_completeness``
    on every profile in ``data/player_career_stats_summary.json`` without altering
    any existing numeric ``club``, ``international``, or ``overall`` fields.
    """
    repo_root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    resolved_summary = summary_path or os.path.join(
        repo_root, "data", "player_career_stats_summary.json"
    )
    resolved_hist = historical_goals_path or os.path.join(
        repo_root, "data", "historical_career_goals.json"
    )

    hist_goals_by_pid: dict[str, int] = {}
    if resolved_hist and os.path.exists(resolved_hist):
        with open(resolved_hist, encoding="utf-8") as f:
            hcg_payload = json.load(f)
        for pid_k, rec in (hcg_payload.get("players") or {}).items():
            if isinstance(rec, dict):
                cg = rec.get("career_goals")
                if isinstance(cg, int) and not isinstance(cg, bool) and cg >= 0:
                    hist_goals_by_pid[str(pid_k)] = cg

    with open(resolved_summary, encoding="utf-8") as f:
        payload = json.load(f)

    profiles = payload.get("profiles") or {}
    counts: dict[str, int] = {
        "total": 0,
        CLUB_STATS_COMPLETENESS_COMPLETE: 0,
        CLUB_STATS_COMPLETENESS_PARTIAL_POST_2012: 0,
        CLUB_STATS_COMPLETENESS_INCOMPLETE: 0,
    }

    for pid_key, prof in profiles.items():
        if not isinstance(prof, dict):
            continue
        counts["total"] += 1
        club_sec = prof.get("club") if isinstance(prof.get("club"), dict) else {}
        intl_sec = prof.get("international") if isinstance(prof.get("international"), dict) else {}
        overall_sec = prof.get("overall") if isinstance(prof.get("overall"), dict) else {}

        club_apps = int(club_sec.get("appearances") or 0)
        intl_caps = int(intl_sec.get("caps") or 0)
        clubs_list = club_sec.get("clubs") if isinstance(club_sec.get("clubs"), list) else []
        tot_goals = overall_sec.get("total_goals")
        tot_goals_int = (
            int(tot_goals)
            if isinstance(tot_goals, (int, float)) and not isinstance(tot_goals, bool)
            else None
        )
        hist_goals = hist_goals_by_pid.get(str(prof.get("player_id") or pid_key))

        existing_source = prof.get("club_stats_source")
        if existing_source in VALID_CLUB_STATS_SOURCES:
            source = existing_source
        elif club_apps == 0:
            source = CLUB_STATS_SOURCE_NONE
        elif (
            club_apps < intl_caps
            or (club_apps > 0 and not clubs_list)
            or (
                hist_goals is not None
                and tot_goals_int is not None
                and (hist_goals - tot_goals_int) >= HISTORICAL_GOAL_SHORTFALL_THRESHOLD
            )
        ):
            source = CLUB_STATS_SOURCE_DC_POST_2012
        else:
            source = CLUB_STATS_SOURCE_SALIMT

        completeness = classify_club_stats_completeness(
            club_appearances=club_apps,
            intl_caps=intl_caps,
            canonical_clubs=clubs_list,
            club_stats_source=source,
            overall_total_goals=tot_goals_int,
            historical_career_goals=hist_goals,
        )
        prof["club_stats_source"] = source
        prof["club_stats_completeness"] = completeness
        counts[completeness] = counts.get(completeness, 0) + 1

    if write:
        with open(resolved_summary, "w", encoding="utf-8") as f:
            json.dump(payload, f, indent=2, ensure_ascii=False)
            f.write("\n")

    return counts


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Annotate club_stats_source and club_stats_completeness on player_career_stats_summary.json."
    )
    parser.add_argument(
        "--summary",
        default=None,
        help="Path to player_career_stats_summary.json (defaults to data/player_career_stats_summary.json).",
    )
    parser.add_argument(
        "--historical-goals",
        default=None,
        help="Path to historical_career_goals.json (defaults to data/historical_career_goals.json).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Compute completeness counts without writing to disk.",
    )
    args = parser.parse_args(argv)
    counts = annotate_summary_completeness(
        summary_path=args.summary,
        historical_goals_path=args.historical_goals,
        write=not args.dry_run,
    )
    non_complete = counts.get(CLUB_STATS_COMPLETENESS_PARTIAL_POST_2012, 0) + counts.get(
        CLUB_STATS_COMPLETENESS_INCOMPLETE, 0
    )
    print(
        f"Annotated {counts['total']} profiles "
        f"(complete={counts[CLUB_STATS_COMPLETENESS_COMPLETE]}, "
        f"partial_post_2012={counts[CLUB_STATS_COMPLETENESS_PARTIAL_POST_2012]}, "
        f"incomplete={counts[CLUB_STATS_COMPLETENESS_INCOMPLETE]}, "
        f"total_non_complete={non_complete})."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())

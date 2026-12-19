"""
scripts/player_stats_aggregator.py

Unified Football Career Stats Aggregator.
Consolidates club statistics, international match logs, tournament goals,
and player profile metadata into unified, deduplicated career profiles.
Powers Head-to-Head (H2H) comparison carousels, video shorts, and daily game modes.
"""

import copy
import os
import re
import json
import pandas as pd
from typing import Optional, Union
from collections import defaultdict

# Import alias utilities for text normalization & alias resolution
try:
    from scripts.alias_utils import normalize_search_text
except ImportError:
    from alias_utils import normalize_search_text

try:
    from scripts.nationality_utils import normalize_nationality
except ImportError:
    try:
        from nationality_utils import normalize_nationality
    except ImportError:

        def normalize_nationality(value: str, **_kwargs) -> str:
            return value


MIN_PLAUSIBLE_MINS_PER_APP = 40.0
MAX_PLAUSIBLE_MINS_PER_APP = 95.0
MIN_APPS_FOR_RATIO_CHECK = 20
MIN_DC_COVERAGE_RATIO = 0.85
MIN_PARTIAL_WINDOW_MINUTES = 450.0
MIN_ROW_PLAUSIBLE_MINS_PER_APP = 15.0
MAX_ROW_PLAUSIBLE_MINS_PER_APP = 105.0
MIN_PLAUSIBLE_MINS_PER_GA = 50.0

YOUTH_TEAM_NAME_RE = re.compile(
    r"(?:\bU\s?(?:1[5-9]|2[0-3])\b|\bUnder[- ]?(?:1[5-9]|2[0-3])\b|\bOlympic\b)",
    re.IGNORECASE,
)

# Verified senior players whose genuine senior international goals exceed caps
# (418560: Erling Haaland 45 caps / 48 goals; 647384: Thelo Aasgaard 3 caps / 5 goals)
SENIOR_GOALS_EXCEED_CAPS_ALLOWLIST: frozenset[int] = frozenset({418560, 647384})

CURATED_LEGEND_OVERRIDES: dict[int, dict] = {
    3207: {
        "player_id": 3207,
        "name": "Thierry Henry",
        "nationality": "France",
        "position": "Attack",
        "sub_position": "Centre-Forward",
        "peak_market_value": 45000000.0,
        "image_url": "https://upload.wikimedia.org/wikipedia/commons/thumb/7/73/Thierry_Henry_2011.jpg/800px-Thierry_Henry_2011.jpg",
        "club": {
            "appearances": 794,
            "goals": 360,
            "assists": 174,
            "minutes_played": 64200.0,
            "mins_per_ga": 120.2,
            "distinct_clubs_count": 5,
            "clubs": [
                "Monaco",
                "Juventus",
                "Arsenal",
                "Barcelona",
                "New York Red Bulls",
            ],
        },
        "international": {
            "caps": 123,
            "goals": 51,
            "world_cup_goals": 6,
            "euro_goals": 6,
            "copa_america_goals": 0,
            "qualifier_goals": 12,
            "friendly_goals": 17,
            "penalties_scored": 3,
        },
        "overall": {
            "total_appearances": 917,
            "total_goals": 411,
            "total_assists": 204,
            "total_ga": 615,
            "goals_per_game": 0.45,
            "mins_per_ga": 120.2,
        },
    },
}


def _is_plausible_club_minutes(minutes_played: Optional[float], appearances: int) -> bool:
    """Validates club minutes_played against plausible match-length bounds."""
    if minutes_played is None or appearances <= 0 or minutes_played <= 0:
        return False
    if appearances >= MIN_APPS_FOR_RATIO_CHECK:
        mins_per_app = minutes_played / appearances
        return MIN_PLAUSIBLE_MINS_PER_APP <= mins_per_app <= MAX_PLAUSIBLE_MINS_PER_APP
    return True


def _resolve_kaggle_dataset_dir(
    home: str, dataset_slug: str, preferred_versions: list[str]
) -> Optional[str]:
    """Resolves a local kagglehub dataset directory, falling back to latest cached version."""
    kaggle_cache_root = os.environ.get("KAGGLEHUB_CACHE") or os.path.join(
        home, ".cache", "kagglehub"
    )
    base_dir = os.path.join(kaggle_cache_root, "datasets", dataset_slug, "versions")
    for version in preferred_versions:
        candidate = os.path.join(base_dir, version)
        if os.path.exists(candidate):
            return candidate
    if os.path.isdir(base_dir):
        version_dirs = []
        for entry in os.listdir(base_dir):
            full_path = os.path.join(base_dir, entry)
            if os.path.isdir(full_path):
                sort_key = (1, int(entry)) if entry.isdigit() else (0, entry)
                version_dirs.append((sort_key, full_path))
        if version_dirs:
            version_dirs.sort(key=lambda item: item[0], reverse=True)
            return version_dirs[0][1]
    return None


def _is_youth_team_name(team_name: object) -> bool:
    """Returns True if a national team name represents a youth or Olympic squad."""
    if team_name is None or (isinstance(team_name, float) and pd.isna(team_name)):
        return False
    return bool(YOUTH_TEAM_NAME_RE.search(str(team_name)))


def _compute_plausible_perf_window(group: pd.DataFrame) -> Optional[dict]:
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


class PlayerStatsAggregator:
    def __init__(self, data_cache_dir: Optional[str] = None, lazy_load: bool = True):
        self.data_cache_dir = data_cache_dir
        self._is_loaded = False
        self._players_df: Optional[pd.DataFrame] = None
        self._club_stats_map: dict[int, dict] = {}
        self._dc_appearances_map: dict[int, dict] = {}
        self._senior_nat_map: dict[int, dict] = {}
        self._nat_perf_seen_ids: set[int] = set()
        self._intl_goals_df: Optional[pd.DataFrame] = None
        self._name_country_to_id: dict[tuple[str, str], int] = {}
        self._name_country_to_ids: dict[tuple[str, str], list[int]] = defaultdict(list)
        self._name_to_ids: dict[str, list[int]] = defaultdict(list)
        self._cached_profiles: dict[int, dict] = {}

        if not lazy_load:
            self.load_data()

    def _resolve_paths(self) -> dict[str, Optional[str]]:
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
            "appearances_csv": os.path.join(dc_path, "appearances.csv") if dc_path else None,
            "clubs_csv": os.path.join(dc_path, "clubs.csv") if dc_path else None,
            "all_clubs_json": os.path.join(repo_root, "all_clubs.json"),
            "all_players_json": os.path.join(repo_root, "all_players.json"),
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
            self._club_stats_map = {}
            self._dc_appearances_map = {}
            self._senior_nat_map = {}
            self._nat_perf_seen_ids = set()
            self._intl_goals_df = None
            self._name_country_to_id = {}
            self._name_country_to_ids = defaultdict(list)
            self._name_to_ids = defaultdict(list)
            self._cached_profiles = {}

        paths = self._resolve_paths()

        # Check for warm cache first
        if not force_reload and paths.get("cache_json") and os.path.exists(paths["cache_json"]):
            try:
                with open(paths["cache_json"], "r", encoding="utf-8") as f:
                    cache_payload = json.load(f)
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
                c for c in ("current_national_team_id", "date_of_birth") if c in avail_player_cols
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
            for _, row in self._players_df.iterrows():
                p_id = int(row["player_id"])
                name = str(row["name"])
                raw_country = (
                    str(row["country_of_citizenship"])
                    if pd.notna(row["country_of_citizenship"])
                    else ""
                )
                country = normalize_nationality(raw_country) if raw_country else ""

                norm_name = normalize_search_text(name)
                norm_country = normalize_search_text(country)

                if norm_name and norm_country:
                    self._name_country_to_id[(norm_name, norm_country)] = p_id
                    self._name_country_to_ids[(norm_name, norm_country)].append(p_id)
                if norm_name:
                    self._name_to_ids[norm_name].append(p_id)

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
                with open(paths["all_clubs_json"], "r", encoding="utf-8") as f:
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
            if has_club_id:
                app_usecols.append("player_club_id")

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

            dc_clubs_by_pid: dict[int, list[str]] = defaultdict(list)
            if has_club_id and club_id_to_name:
                df_app["player_club_id"] = pd.to_numeric(df_app["player_club_id"], errors="coerce")
                seen_pairs: set[tuple[int, str]] = set()
                for pid_val, cid_val in zip(
                    df_app["player_id"], df_app["player_club_id"], strict=False
                ):
                    if pd.notna(cid_val):
                        cname = club_id_to_name.get(int(cid_val))
                        if cname:
                            pair = (int(pid_val), cname)
                            if pair not in seen_pairs:
                                seen_pairs.add(pair)
                                dc_clubs_by_pid[int(pid_val)].append(cname)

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
                self._dc_appearances_map[p_id] = {
                    "appearances": int(row.appearances),
                    "minutes_played": float(row.minutes_played),
                    "goals": dc_goals,
                    "assists": dc_assists,
                    "ga": dc_goals + dc_assists,
                    "clubs": dc_clubs_by_pid.get(p_id, []),
                }

        # 3b. Load Club Career Performances (player_performances.csv)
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

            for p_id, group in df_perf.groupby("player_id"):
                pid_int = int(p_id)
                total_apps = int(group["nb_on_pitch"].sum())
                total_goals = int(group["goals"].sum())
                total_assists = int(group["assists"].sum())
                raw_minutes = float(group["minutes_played"].sum())
                unique_clubs = [c for c in group["team_name"].dropna().unique().tolist() if c]

                verified_minutes: Optional[float] = None
                dc_window: Optional[dict] = None
                perf_window: Optional[dict] = None

                if _is_plausible_club_minutes(raw_minutes, total_apps):
                    verified_minutes = raw_minutes
                else:
                    dc_stats = self._dc_appearances_map.get(pid_int)
                    if dc_stats and total_apps > 0:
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
                    if verified_minutes is None and (
                        not dc_window
                        or dc_window["minutes_played"] < MIN_PARTIAL_WINDOW_MINUTES
                        or dc_window["ga"] <= 0
                    ):
                        perf_window = _compute_plausible_perf_window(group)

                self._club_stats_map[pid_int] = {
                    "appearances": total_apps,
                    "goals": total_goals,
                    "assists": total_assists,
                    "minutes_played": verified_minutes,
                    "dc_window": dc_window,
                    "perf_window": perf_window,
                    "clubs": unique_clubs,
                }

        # 4. Load martj42 Goalscorers & Tournament Context
        if paths["goalscorers_csv"] and os.path.exists(paths["goalscorers_csv"]):
            df_goals = pd.read_csv(paths["goalscorers_csv"])
            df_goals = df_goals[df_goals["own_goal"] == False]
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
            df_goals["norm_team"] = df_goals["team"].apply(lambda x: normalize_search_text(str(x)))
            self._intl_goals_df = df_goals

        self._is_loaded = True

    def get_player_id(
        self, name_or_id: Union[int, str], country: Optional[str] = None
    ) -> Optional[int]:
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
        self, identifier: Union[int, str], country: Optional[str] = None
    ) -> Optional[dict]:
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
        canonical_name = str(p_row["name"])
        raw_nationality = (
            str(p_row["country_of_citizenship"])
            if pd.notna(p_row["country_of_citizenship"])
            else "Unknown"
        )
        nationality = (
            normalize_nationality(raw_nationality) if raw_nationality != "Unknown" else "Unknown"
        )
        position = str(p_row["position"]) if pd.notna(p_row["position"]) else "Unknown"
        sub_position = str(p_row["sub_position"]) if pd.notna(p_row["sub_position"]) else position
        peak_val = (
            float(p_row["highest_market_value_in_eur"])
            if pd.notna(p_row["highest_market_value_in_eur"])
            else 0.0
        )
        image_url = str(p_row["image_url"]) if pd.notna(p_row["image_url"]) else ""

        # 1. Club Career Stats (fall back to _dc_appearances_map when absent from player_performances.csv)
        club_data = self._club_stats_map.get(p_id)
        if club_data is None:
            dc_stats = self._dc_appearances_map.get(p_id)
            if dc_stats and dc_stats["appearances"] > 0:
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
                    "clubs": list(dc_stats.get("clubs", [])),
                }
            else:
                club_data = {
                    "appearances": 0,
                    "goals": 0,
                    "assists": 0,
                    "minutes_played": None,
                    "dc_window": None,
                    "perf_window": None,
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

        # 3. martj42 Tournament Breakdown (guarded against zero-goal profiles, homonyms & over-counting)
        wc_goals = 0
        euro_goals = 0
        copa_goals = 0
        qual_goals = 0
        friendly_goals = 0
        penalties_scored = 0

        if self._intl_goals_df is not None and intl_goals > 0 and intl_caps > 0:
            norm_n = normalize_search_text(canonical_name)
            norm_c = normalize_search_text(nationality)
            same_name_country_ids = self._name_country_to_ids.get((norm_n, norm_c), [p_id])
            is_homonym = len(same_name_country_ids) > 1

            m_goals = self._intl_goals_df[
                (self._intl_goals_df["norm_scorer"] == norm_n)
                & (self._intl_goals_df["norm_team"] == norm_c)
            ]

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
                wc_goals = int(len(m_goals[m_goals["tournament"] == "FIFA World Cup"]))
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

        profile = {
            "player_id": p_id,
            "name": canonical_name,
            "nationality": nationality,
            "position": position,
            "sub_position": sub_position,
            "peak_market_value": peak_val,
            "image_url": image_url,
            "club": {
                "appearances": club_data["appearances"],
                "goals": club_data["goals"],
                "assists": club_data["assists"],
                "minutes_played": verified_club_minutes,
                "mins_per_ga": mins_per_ga,
                "distinct_clubs_count": len(club_data["clubs"]),
                "clubs": club_data["clubs"],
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
                "total_ga": tot_ga,
                "goals_per_game": goals_per_game,
                "mins_per_ga": mins_per_ga,
            },
        }

        self._cached_profiles[p_id] = profile
        return profile

    def compare_players(
        self, player_a: Union[int, str], player_b: Union[int, str]
    ) -> Optional[dict]:
        """
        Generates a structured side-by-side Head-to-Head comparison payload.
        """
        stats_a = self.get_player_career_stats(player_a)
        stats_b = self.get_player_career_stats(player_b)

        if not stats_a or not stats_b:
            return None

        # Build comparison metrics matrix
        metrics = [
            {
                "key": "total_appearances",
                "label": "Career Appearances",
                "val_a": stats_a["overall"]["total_appearances"],
                "val_b": stats_b["overall"]["total_appearances"],
                "winner": "a"
                if stats_a["overall"]["total_appearances"] > stats_b["overall"]["total_appearances"]
                else (
                    "b"
                    if stats_b["overall"]["total_appearances"]
                    > stats_a["overall"]["total_appearances"]
                    else "tie"
                ),
            },
            {
                "key": "total_goals",
                "label": "Career Goals",
                "val_a": stats_a["overall"]["total_goals"],
                "val_b": stats_b["overall"]["total_goals"],
                "winner": "a"
                if stats_a["overall"]["total_goals"] > stats_b["overall"]["total_goals"]
                else (
                    "b"
                    if stats_b["overall"]["total_goals"] > stats_a["overall"]["total_goals"]
                    else "tie"
                ),
            },
            {
                "key": "total_assists",
                "label": "Career Assists",
                "val_a": stats_a["overall"]["total_assists"],
                "val_b": stats_b["overall"]["total_assists"],
                "winner": "a"
                if stats_a["overall"]["total_assists"] > stats_b["overall"]["total_assists"]
                else (
                    "b"
                    if stats_b["overall"]["total_assists"] > stats_a["overall"]["total_assists"]
                    else "tie"
                ),
            },
            {
                "key": "total_ga",
                "label": "Total Goal Contributions (G+A)",
                "val_a": stats_a["overall"]["total_ga"],
                "val_b": stats_b["overall"]["total_ga"],
                "winner": "a"
                if stats_a["overall"]["total_ga"] > stats_b["overall"]["total_ga"]
                else (
                    "b"
                    if stats_b["overall"]["total_ga"] > stats_a["overall"]["total_ga"]
                    else "tie"
                ),
            },
            {
                "key": "goals_per_game",
                "label": "Goals per Match",
                "val_a": stats_a["overall"]["goals_per_game"],
                "val_b": stats_b["overall"]["goals_per_game"],
                "winner": "a"
                if stats_a["overall"]["goals_per_game"] > stats_b["overall"]["goals_per_game"]
                else (
                    "b"
                    if stats_b["overall"]["goals_per_game"] > stats_a["overall"]["goals_per_game"]
                    else "tie"
                ),
            },
            {
                "key": "intl_goals",
                "label": "International Goals",
                "val_a": stats_a["international"]["goals"],
                "val_b": stats_b["international"]["goals"],
                "winner": "a"
                if stats_a["international"]["goals"] > stats_b["international"]["goals"]
                else (
                    "b"
                    if stats_b["international"]["goals"] > stats_a["international"]["goals"]
                    else "tie"
                ),
            },
            {
                "key": "intl_caps",
                "label": "International Caps",
                "val_a": stats_a["international"]["caps"],
                "val_b": stats_b["international"]["caps"],
                "winner": "a"
                if stats_a["international"]["caps"] > stats_b["international"]["caps"]
                else (
                    "b"
                    if stats_b["international"]["caps"] > stats_a["international"]["caps"]
                    else "tie"
                ),
            },
        ]

        return {"player_a": stats_a, "player_b": stats_b, "metrics": metrics}

    def find_h2h_matchups(
        self,
        position: Optional[str] = None,
        anchor_stat: str = "total_goals",
        tolerance: float = 0.15,
        min_peak_value: float = 25_000_000,
        limit: int = 20,
    ) -> list[dict]:
        """
        Discovers natural, balanced head-to-head player pairings with close anchor stats.
        """
        # Collect candidate profiles
        profiles = []
        if self._cached_profiles:
            for prof in self._cached_profiles.values():
                if prof.get("peak_market_value", 0) >= min_peak_value:
                    if not position or prof.get("position", "").lower() == position.lower():
                        if prof["overall"]["total_appearances"] >= 200:
                            profiles.append(prof)
        elif self._players_df is not None:
            cand_df = self._players_df[
                self._players_df["highest_market_value_in_eur"] >= min_peak_value
            ].copy()
            if position:
                cand_df = cand_df[cand_df["position"].str.lower() == position.lower()]
            for p_id in cand_df["player_id"].head(300):
                prof = self.get_player_career_stats(p_id)
                if prof and prof["overall"]["total_appearances"] >= 200:
                    profiles.append(prof)

        pairs = []
        used_ids = set()

        for i, p1 in enumerate(profiles):
            val1 = p1["overall"].get(anchor_stat) or p1["international"].get(anchor_stat, 0)
            if val1 == 0:
                continue

            for j in range(i + 1, len(profiles)):
                p2 = profiles[j]
                if (
                    p1["player_id"] == p2["player_id"]
                    or (p1["player_id"], p2["player_id"]) in used_ids
                ):
                    continue

                val2 = p2["overall"].get(anchor_stat) or p2["international"].get(anchor_stat, 0)
                if val2 == 0:
                    continue

                diff_ratio = abs(val1 - val2) / max(val1, val2)
                if diff_ratio <= tolerance:
                    pairs.append(
                        {
                            "player_a": p1["name"],
                            "player_b": p2["name"],
                            "position": p1["position"],
                            "anchor_stat": anchor_stat,
                            "val_a": val1,
                            "val_b": val2,
                            "diff_pct": round(diff_ratio * 100, 1),
                        }
                    )
                    used_ids.add((p1["player_id"], p2["player_id"]))
                    if len(pairs) >= limit:
                        return pairs

        return pairs

    def export_summary_cache(
        self,
        output_path: Optional[str] = None,
        min_market_value: float = 10_000_000,
        min_appearances: int = 50,
        force_reload: bool = False,
    ) -> str:
        """
        Builds and saves precomputed career profiles for all notable players to disk.
        """
        self.load_data(force_reload=force_reload)
        if not output_path:
            output_path = os.path.join(
                os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
                "data",
                "player_career_stats_summary.json",
            )

        os.makedirs(os.path.dirname(output_path), exist_ok=True)

        if self._players_df is None:
            return output_path

        eligible_ids = self._players_df[
            (self._players_df["highest_market_value_in_eur"] >= min_market_value)
            | (self._players_df["international_goals"] >= 5)
        ]["player_id"].unique()

        paths = self._resolve_paths()
        known_player_ids: Optional[set[int]] = None
        all_players_path = paths.get("all_players_json")
        if all_players_path and os.path.exists(all_players_path):
            try:
                with open(all_players_path, "r", encoding="utf-8") as f:
                    all_players_data = json.load(f)
                if isinstance(all_players_data, list):
                    known_player_ids = {
                        int(p["player_id"])
                        for p in all_players_data
                        if isinstance(p, dict)
                        and (
                            isinstance(p.get("player_id"), int)
                            or (isinstance(p.get("player_id"), str) and p["player_id"].isdigit())
                        )
                    }
            except Exception:
                known_player_ids = None

        cached_profiles = {}
        for p_id in eligible_ids:
            pid_int = int(p_id)
            if known_player_ids is not None and pid_int not in known_player_ids:
                continue
            prof = self.get_player_career_stats(pid_int)
            if (
                prof
                and prof["club"]["appearances"] > 0
                and prof["overall"]["total_appearances"] >= min_appearances
            ):
                cached_profiles[pid_int] = prof

        # Preserve verified curated legend overrides (e.g., Thierry Henry player_id=3207)
        for override_id, override_profile in CURATED_LEGEND_OVERRIDES.items():
            if override_id not in cached_profiles:
                cached_profiles[override_id] = copy.deepcopy(override_profile)

        payload = {"version": 1, "count": len(cached_profiles), "profiles": cached_profiles}
        assert payload["count"] == len(payload["profiles"]), (
            f"Summary cache count mismatch: {payload['count']} != {len(payload['profiles'])}"
        )

        with open(output_path, "w", encoding="utf-8") as f:
            json.dump(payload, f, ensure_ascii=False, indent=2)

        return output_path

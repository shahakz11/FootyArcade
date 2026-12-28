#!/usr/bin/env python3
"""
scripts/extract_linem_up_video_payload.py
=========================================
Line'm Up Game Data Extractor Service & Video Payload Compiler.

Extracts iconic football matches from `data/daily_linem_up_games.json`,
pairs 11 clean 1-on-1 starter matchups based on tactical counterpart positions,
enriches players with Transfermarkt CDN images and career statistics from
`data/player_career_stats_summary.json`, resolves club badges from `assets/badges/`,
flags hidden puzzle starters (3 home, 3 away = 6 total), assigns decisions and
avatar motion clips ('avatar_walk_off_left.mp4' / 'avatar_walk_off_right.mp4'),
and compiles fully validated video payloads adhering to `LineUpVideoPayload`.
"""

import os
import sys
import json
import argparse
import tempfile
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from typing import Any

try:
    from scripts.alias_utils import normalize_nfd_text as normalize_str
    from scripts.video_copy_i18n import format_linem_up_subtitle
except ImportError:
    from alias_utils import normalize_nfd_text as normalize_str
    from video_copy_i18n import format_linem_up_subtitle

import numpy as np

try:
    from scipy.optimize import linear_sum_assignment

    HAS_SCIPY = True
except ImportError:
    HAS_SCIPY = False

# Base directory paths
BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
DATA_DIR = os.path.join(BASE_DIR, "data")
ASSETS_DIR = os.path.join(BASE_DIR, "assets")
BADGES_DIR = os.path.join(ASSETS_DIR, "badges")
PORTRAITS_DIR = os.path.join(ASSETS_DIR, "portraits")
PAYLOADS_DIR = os.path.join(DATA_DIR, "video_payloads")
GAMES_JSON_PATH = os.path.join(DATA_DIR, "daily_linem_up_games.json")
STATS_SUMMARY_PATH = os.path.join(DATA_DIR, "player_career_stats_summary.json")

DEFAULT_PORTRAIT_TIMEOUT_SEC = 3.0
DEFAULT_PORTRAIT_MAX_WORKERS = 8
MAX_PORTRAIT_BYTES = 5 * 1024 * 1024
VALID_PORTRAIT_EXTENSIONS = (".jpg", ".jpeg", ".png", ".webp")

# Tactical pitch coordinates: (depth: 0.0=GK -> 1.0=ST, lateral: 0.0=Right -> 1.0=Left)
POSITION_COORDS = {
    "Goalkeeper": (0.0, 0.5),
    "Right-Back": (0.2, 0.1),
    "Right Wing-Back": (0.25, 0.1),
    "Centre-Back": (0.2, 0.5),
    "Left-Back": (0.2, 0.9),
    "Left Wing-Back": (0.25, 0.9),
    "Defender": (0.2, 0.5),
    "Sweeper": (0.15, 0.5),
    "Defensive Midfield": (0.4, 0.5),
    "Central Midfield": (0.5, 0.5),
    "Right Midfield": (0.55, 0.15),
    "Left Midfield": (0.55, 0.85),
    "Attacking Midfield": (0.65, 0.5),
    "Midfield": (0.5, 0.5),
    "Right Winger": (0.8, 0.15),
    "Left Winger": (0.8, 0.85),
    "Second Striker": (0.85, 0.5),
    "Centre-Forward": (0.9, 0.5),
    "Attack": (0.85, 0.5),
}

# Pre-compiled fallback dictionary for players not present in player_career_stats_summary.json
FALLBACK_PLAYERS: dict[int, dict[str, Any]] = {
    3296: {
        "name": "Paul Konchesky",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/3296-1406794775.jpg?lm=1",
        "peak_market_value": 9500000.0,
        "nationality": "England",
        "career_goals": 0,
        "career_apps": 2,
    },
    7109: {
        "name": "Andrea Barzagli",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/7109-1416219029.jpg?lm=1",
        "peak_market_value": 14500000.0,
        "nationality": "Italy",
        "career_goals": 0,
        "career_apps": 73,
    },
    10003: {
        "name": "Wes Morgan",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/10003-1405438663.jpg?lm=1",
        "peak_market_value": 3500000.0,
        "nationality": "Jamaica",
        "career_goals": 0,
        "career_apps": 30,
    },
    16911: {
        "name": "Kasper Schmeichel",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/16911-1659600543.jpg?lm=1",
        "peak_market_value": 12000000.0,
        "nationality": "Denmark",
        "career_goals": 0,
        "career_apps": 120,
    },
    19948: {
        "name": "Willy Caballero",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/19948-1685709633.jpg?lm=1",
        "peak_market_value": 5000000.0,
        "nationality": "Argentina",
        "career_goals": 0,
        "career_apps": 5,
    },
    22969: {
        "name": "Gabi",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/22969-1447152522.jpg?lm=1",
        "peak_market_value": 12000000.0,
        "nationality": "Spain",
        "career_goals": 0,
        "career_apps": 0,
    },
    27807: {
        "name": "Daniele Padelli",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/27807-1630653305.jpg?lm=1",
        "peak_market_value": 2000000.0,
        "nationality": "Italy",
        "career_goals": 0,
        "career_apps": 0,
    },
    27941: {
        "name": "Danijel Subasic",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/27941-1662876077.jpg?lm=1",
        "peak_market_value": 6000000.0,
        "nationality": "Croatia",
        "career_goals": 0,
        "career_apps": 44,
    },
    28845: {
        "name": "Andrea Raggi",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/28845-1489748331.jpg?lm=1",
        "peak_market_value": 4300000.0,
        "nationality": "Italy",
        "career_goals": 0,
        "career_apps": 0,
    },
    33065: {
        "name": "Dean Hammond",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/s_33065_180_2012_1.jpg?lm=1",
        "peak_market_value": 750000.0,
        "nationality": "England",
        "career_goals": 0,
        "career_apps": 0,
    },
    33873: {
        "name": "Asmir Begovic",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/33873-1737919950.jpg?lm=1",
        "peak_market_value": 13000000.0,
        "nationality": "Bosnia-Herzegovina",
        "career_goals": 0,
        "career_apps": 63,
    },
    33947: {
        "name": "Rafinha",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/33947-1669394578.jpg?lm=1",
        "peak_market_value": 12000000.0,
        "nationality": "Brazil",
        "career_goals": 0,
        "career_apps": 4,
    },
    33963: {
        "name": "David Nugent",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/33963-1484036610.jpg?lm=1",
        "peak_market_value": 9000000.0,
        "nationality": "England",
        "career_goals": 1,
        "career_apps": 1,
    },
    34784: {
        "name": "Lasse Schöne",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/34784-1704798405.jpg?lm=1",
        "peak_market_value": 7000000.0,
        "nationality": "Denmark",
        "career_goals": 3,
        "career_apps": 51,
    },
    39151: {
        "name": "Augusto Fernández",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/39151-1447159801.jpg?lm=1",
        "peak_market_value": 8000000.0,
        "nationality": "Argentina",
        "career_goals": 1,
        "career_apps": 16,
    },
    45314: {
        "name": "Federico Fazio",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/45314-1644915146.jpg?lm=1",
        "peak_market_value": 13000000.0,
        "nationality": "Argentina",
        "career_goals": 1,
        "career_apps": 10,
    },
    45672: {
        "name": "Kevin Trapp",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/45672-1724772525.jpg?lm=1",
        "peak_market_value": 12000000.0,
        "nationality": "Germany",
        "career_goals": 0,
        "career_apps": 9,
    },
    48859: {
        "name": "Simon Kjær",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/48859-1661514194.jpg?lm=1",
        "peak_market_value": 13000000.0,
        "nationality": "Denmark",
        "career_goals": 5,
        "career_apps": 132,
    },
    54890: {
        "name": "Leonardo Ulloa",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/54890-1456593762.jpg?lm=1",
        "peak_market_value": 8500000.0,
        "nationality": "Argentina",
        "career_goals": 0,
        "career_apps": 0,
    },
    55687: {
        "name": "Ritchie De Laet",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/55687-1704873434.jpg?lm=1",
        "peak_market_value": 2500000.0,
        "nationality": "Belgium",
        "career_goals": 0,
        "career_apps": 2,
    },
    59027: {
        "name": "Roman Bürki",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/59027-1771787475.jpg?lm=1",
        "peak_market_value": 14000000.0,
        "nationality": "Switzerland",
        "career_goals": 0,
        "career_apps": 9,
    },
    60540: {
        "name": "Valère Germain",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/60540-1664979202.jpg?lm=1",
        "peak_market_value": 10000000.0,
        "nationality": "France",
        "career_goals": 0,
        "career_apps": 1,
    },
    73396: {
        "name": "David Ospina",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/73396-1722444561.JPG?lm=1",
        "peak_market_value": 8000000.0,
        "nationality": "Colombia",
        "career_goals": 0,
        "career_apps": 131,
    },
    85864: {
        "name": "Loris Karius",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/85864-1674210397.jpg?lm=1",
        "peak_market_value": 12000000.0,
        "nationality": "Germany",
        "career_goals": 0,
        "career_apps": 0,
    },
    85941: {
        "name": "Stefan Ortega",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/85941-1668065114.jpg?lm=1",
        "peak_market_value": 9000000.0,
        "nationality": "Germany",
        "career_goals": 0,
        "career_apps": 0,
    },
    121985: {
        "name": "Juan Jesus",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/121985-1630496408.jpg?lm=1",
        "peak_market_value": 14000000.0,
        "nationality": "Brazil",
        "career_goals": 0,
        "career_apps": 4,
    },
    128906: {
        "name": "Liam Moore",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/128906-1414051177.jpg?lm=1",
        "peak_market_value": 7000000.0,
        "nationality": "Jamaica",
        "career_goals": 0,
        "career_apps": 10,
    },
    134414: {
        "name": "Tyler Blackett",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/134414-1664049865.jpg?lm=1",
        "peak_market_value": 2000000.0,
        "nationality": "England",
        "career_goals": 0,
        "career_apps": 0,
    },
    197747: {
        "name": "Alessio Romagnoli",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/197747-1730125586.jpg?lm=1",
        "peak_market_value": 50000000.0,
        "nationality": "Italy",
        "career_goals": 2,
        "career_apps": 13,
    },
    339808: {
        "name": "Theo Hernández",
        "image_url": "https://img.a.transfermarkt.technology/portrait/header/339808-1725532072.jpg?lm=1",
        "peak_market_value": 60000000.0,
        "nationality": "France",
        "career_goals": 2,
        "career_apps": 47,
    },
}


def format_currency_eur(value: float) -> str:
    """Formats market value into clean compact string (e.g. €120M, €8.5M, €500K)."""
    if not value or value <= 0:
        return "€0"
    if value >= 1_000_000:
        val_m = value / 1_000_000
        formatted = f"{val_m:.1f}".rstrip("0").rstrip(".")
        return f"€{formatted}M"
    if value >= 1_000:
        val_k = value / 1_000
        if round(val_k, 1) >= 1_000:
            return "€1M"
        formatted = f"{val_k:.1f}".rstrip("0").rstrip(".")
        return f"€{formatted}K"
    return f"€{int(value)}"


def _is_valid_image_bytes(data: bytes) -> bool:
    """Checks common raster image magic headers so HTML error responses are never cached."""
    if not data or len(data) < 12:
        return False
    if data.startswith(b"\xff\xd8\xff"):  # JPEG
        return True
    if data.startswith(b"\x89PNG\r\n\x1a\n"):  # PNG
        return True
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":  # WebP
        return True
    if data.startswith((b"GIF87a", b"GIF89a")):  # GIF
        return True
    return False


def _infer_portrait_extension(remote_url: str, content_type: str = "") -> str:
    """Infers a normalized lowercase image extension from URL path or Content-Type."""
    parsed_path = urllib.parse.urlparse(remote_url).path
    _, ext = os.path.splitext(parsed_path)
    ext_lower = ext.lower()
    if ext_lower == ".jpeg":
        return ".jpg"
    if ext_lower in VALID_PORTRAIT_EXTENSIONS:
        return ext_lower

    ct = (content_type or "").lower()
    if "png" in ct:
        return ".png"
    if "webp" in ct:
        return ".webp"
    return ".jpg"


class LineUpVideoExtractor:
    """Service to load Line'm Up games, pair 1-on-1 matchups, and compile video payloads."""

    def __init__(
        self,
        games_path: str = GAMES_JSON_PATH,
        stats_path: str = STATS_SUMMARY_PATH,
        portraits_dir: str = PORTRAITS_DIR,
        cache_portraits: bool = True,
        portrait_timeout: float = DEFAULT_PORTRAIT_TIMEOUT_SEC,
        portrait_max_workers: int = DEFAULT_PORTRAIT_MAX_WORKERS,
        url_opener: Any | None = None,
    ):
        self.games_path = games_path
        self.stats_path = stats_path
        self.portraits_dir = portraits_dir
        self.cache_portraits = cache_portraits
        self.portrait_timeout = portrait_timeout
        self.portrait_max_workers = max(1, int(portrait_max_workers))
        self._url_opener = url_opener
        self._games_cache: list[dict[str, Any]] | None = None
        self._stats_cache: dict[str, Any] | None = None

    def _load_games(self) -> list[dict[str, Any]]:
        if self._games_cache is None:
            if not os.path.exists(self.games_path):
                raise FileNotFoundError(f"Line'm Up games file not found: {self.games_path}")
            with open(self.games_path, encoding="utf-8") as f:
                self._games_cache = json.load(f)
        return self._games_cache

    def _load_stats(self) -> dict[str, Any]:
        if self._stats_cache is None:
            if os.path.exists(self.stats_path):
                with open(self.stats_path, encoding="utf-8") as f:
                    data = json.load(f)
                    self._stats_cache = data.get("profiles", {})
            else:
                self._stats_cache = {}
        return self._stats_cache

    def get_game_by_day(self, game_day: int) -> dict[str, Any]:
        games = self._load_games()
        for g in games:
            if g.get("game_day") == game_day:
                return g
        raise ValueError(
            f"Game day {game_day} not found in {self.games_path} (Available days: 1..{len(games)})"
        )

    def _resolve_badge_path(self, crest_path: str) -> str:
        """Resolves local club badge path, verifying file existence with mystery fallback."""
        if crest_path and os.path.exists(os.path.join(BASE_DIR, crest_path)):
            return crest_path
        if crest_path and os.path.exists(crest_path):
            return os.path.relpath(crest_path, BASE_DIR)
        fallback = "assets/badges/mystery_origin.png"
        return fallback

    def _portrait_relpath(self, file_path: str) -> str:
        """Converts a cached portrait disk path into a POSIX relative asset path."""
        try:
            rel = os.path.relpath(file_path, BASE_DIR)
            if not rel.startswith(".."):
                return rel.replace(os.sep, "/")
        except ValueError:
            pass
        return f"assets/portraits/{os.path.basename(file_path)}"

    def _find_cached_portrait(self, pid: int) -> str | None:
        """Returns the relative asset path if a non-empty cached portrait already exists on disk."""
        for ext in VALID_PORTRAIT_EXTENSIONS:
            candidate = os.path.join(self.portraits_dir, f"tm_{pid}{ext}")
            if os.path.isfile(candidate) and os.path.getsize(candidate) > 0:
                return self._portrait_relpath(candidate)
        return None

    def _cache_player_portrait(self, pid: int, remote_url: str, allow_download: bool = True) -> str:
        """Downloads and caches a Transfermarkt portrait locally under assets/portraits/."""
        if not remote_url:
            return ""
        if not (remote_url.startswith("http://") or remote_url.startswith("https://")):
            return remote_url

        cached_path = self._find_cached_portrait(pid)
        if cached_path:
            return cached_path

        if not self.cache_portraits or not allow_download:
            return remote_url

        tmp_path: str | None = None
        try:
            req = urllib.request.Request(
                remote_url,
                headers={"User-Agent": "Mozilla/5.0 (compatible; PlaymakerVideoBot/1.0)"},
            )
            opener = self._url_opener or urllib.request.urlopen
            with opener(req, timeout=self.portrait_timeout) as resp:
                data = resp.read(MAX_PORTRAIT_BYTES + 1)
                headers = getattr(resp, "headers", None)
                content_type = headers.get("Content-Type", "") if headers else ""

            if len(data) > MAX_PORTRAIT_BYTES or not _is_valid_image_bytes(data):
                return remote_url

            ext = _infer_portrait_extension(remote_url, content_type)
            os.makedirs(self.portraits_dir, exist_ok=True)
            dest_path = os.path.join(self.portraits_dir, f"tm_{pid}{ext}")
            fd, tmp_path = tempfile.mkstemp(
                prefix=f".tm_{pid}_", suffix=ext, dir=self.portraits_dir
            )
            try:
                with os.fdopen(fd, "wb") as f:
                    f.write(data)
                os.replace(tmp_path, dest_path)
                tmp_path = None
            finally:
                if tmp_path and os.path.exists(tmp_path):
                    os.remove(tmp_path)
            return self._portrait_relpath(dest_path)
        except Exception:
            if tmp_path and os.path.exists(tmp_path):
                try:
                    os.remove(tmp_path)
                except OSError:
                    pass
            return remote_url

    @staticmethod
    def _is_hidden_starter(starter: dict[str, Any], hidden_names_normalized: set[str]) -> bool:
        """Determines whether a starter is hidden in the daily puzzle."""
        norm_name = normalize_str(starter.get("player_name", ""))
        return bool(starter.get("is_hidden")) or (norm_name in hidden_names_normalized)

    @staticmethod
    def _resolve_remote_portrait_url(
        pid: int, profile: dict[str, Any], fallback: dict[str, Any]
    ) -> str:
        """Resolves the canonical remote Transfermarkt portrait URL for a player."""
        return (
            profile.get("image_url")
            or fallback.get("image_url")
            or f"https://img.a.transfermarkt.technology/portrait/header/{pid}.jpg"
        )

    def _prefetch_visible_portraits(
        self,
        lineups: list[tuple[list[dict[str, Any]], set[str]]],
    ) -> dict[int, str]:
        """Pre-fetches missing portraits for visible starters concurrently with bounded workers."""
        if not self.cache_portraits:
            return {}

        stats_profiles = self._load_stats()
        resolved: dict[int, str] = {}
        tasks: dict[int, str] = {}

        for starters, hidden_names_normalized in lineups:
            for starter in starters:
                if self._is_hidden_starter(starter, hidden_names_normalized):
                    continue
                pid = starter["player_id"]
                if pid in resolved or pid in tasks:
                    continue
                profile = stats_profiles.get(str(pid), {})
                fallback = FALLBACK_PLAYERS.get(pid, {})
                remote_url = self._resolve_remote_portrait_url(pid, profile, fallback)
                if not remote_url or not (
                    remote_url.startswith("http://") or remote_url.startswith("https://")
                ):
                    resolved[pid] = remote_url
                    continue
                cached_path = self._find_cached_portrait(pid)
                if cached_path:
                    resolved[pid] = cached_path
                    continue
                tasks[pid] = remote_url

        if not tasks:
            return resolved

        os.makedirs(self.portraits_dir, exist_ok=True)
        worker_count = min(self.portrait_max_workers, len(tasks))
        with ThreadPoolExecutor(max_workers=worker_count) as executor:
            futures = {
                pid: executor.submit(
                    self._cache_player_portrait, pid, remote_url, allow_download=True
                )
                for pid, remote_url in tasks.items()
            }
            for pid, future in futures.items():
                try:
                    resolved[pid] = future.result()
                except Exception:
                    resolved[pid] = tasks[pid]

        return resolved

    def _enrich_player(
        self,
        starter: dict[str, Any],
        club_name: str,
        club_crest: str,
        hidden_names_normalized: set,
        prefetched_portraits: dict[int, str] | None = None,
    ) -> dict[str, Any]:
        """Enriches starting lineup player object with career statistics, peak value, and cached portrait."""
        pid = starter["player_id"]
        pid_str = str(pid)
        stats_profiles = self._load_stats()
        profile = stats_profiles.get(pid_str, {})
        fallback = FALLBACK_PLAYERS.get(pid, {})

        # Player name & autocomplete
        player_name = starter.get("player_name", "")
        autocomplete_name = starter.get("autocomplete_name") or profile.get("name") or player_name

        # Determine if hidden starter (check starter['is_hidden'] or normalized name match)
        is_hidden_starter = self._is_hidden_starter(starter, hidden_names_normalized)

        # Image URL resolution (cache Transfermarkt portrait locally under assets/portraits/)
        remote_image_url = self._resolve_remote_portrait_url(pid, profile, fallback)
        if prefetched_portraits is not None and pid in prefetched_portraits:
            image_url = prefetched_portraits[pid]
        else:
            image_url = self._cache_player_portrait(
                pid,
                remote_image_url,
                allow_download=not is_hidden_starter,
            )

        # Market values
        market_value_eur = float(starter.get("market_value") or 0.0)
        peak_market_value = (
            profile.get("peak_market_value")
            or fallback.get("peak_market_value")
            or market_value_eur
        )
        if peak_market_value is None or peak_market_value <= 0:
            peak_market_value = market_value_eur

        # Career stats from profile overall
        overall = profile.get("overall", {})
        career_goals = overall.get("total_goals")
        if career_goals is None:
            career_goals = fallback.get("career_goals", 0)
        career_apps = overall.get("total_appearances")
        if career_apps is None:
            career_apps = fallback.get("career_apps", 0)
        career_assists = overall.get("total_assists", 0)

        formatted_mv = format_currency_eur(market_value_eur)
        formatted_peak_mv = format_currency_eur(peak_market_value)

        # Build canonical snake_case PlayerCard dictionary
        card = {
            "player_id": pid,
            "name": player_name,
            "autocomplete_name": autocomplete_name,
            "club_name": club_name,
            "club_crest": club_crest,
            "position": starter.get("position", "Midfield"),
            "zone": starter.get("zone", "MID"),
            "shirt_number": starter.get("number"),
            "nationality": starter.get("nationality")
            or profile.get("nationality")
            or fallback.get("nationality")
            or "Unknown",
            "flag": starter.get("flag", ""),
            "age_at_match": starter.get("age_at_match"),
            "market_value_eur": market_value_eur,
            "formatted_market_value": formatted_mv,
            "peak_market_value": float(peak_market_value),
            "formatted_peak_market_value": formatted_peak_mv,
            "image_url": image_url,
            "is_hidden_starter": is_hidden_starter,
            "career_goals": int(career_goals),
            "career_apps": int(career_apps),
            "career_assists": int(career_assists),
        }
        return card

    def _pair_lineups(
        self, home_players: list[dict[str, Any]], away_players: list[dict[str, Any]]
    ) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        """
        Pairs 11 home starters with 11 away starters 1-to-1 based on tactical counterpart positions.
        Returns a list of 11 (home_player, away_player) tuples sorted in tactical pitch progression.
        """
        if len(home_players) != len(away_players):
            raise ValueError(
                f"Lineup length mismatch: home has {len(home_players)}, away has {len(away_players)}"
            )

        num_players = len(home_players)
        cost_matrix = np.zeros((num_players, num_players))
        for i, h in enumerate(home_players):
            h_coord = POSITION_COORDS.get(h["position"], (0.5, 0.5))
            h_zone = h["zone"]
            for j, a in enumerate(away_players):
                a_coord = POSITION_COORDS.get(a["position"], (0.5, 0.5))
                a_zone = a["zone"]

                # Hard constraint: GK vs non-GK has massive penalty
                if (h_zone == "GK") != (a_zone == "GK"):
                    cost = 10000.0
                else:
                    dy = abs(h_coord[0] - a_coord[0])
                    dx = abs(h_coord[1] - a_coord[1])
                    zone_pen = (
                        20.0
                        if (h_zone == "DEF" and a_zone == "FWD")
                        or (h_zone == "FWD" and a_zone == "DEF")
                        else 0.0
                    )
                    cost = dy * 3.0 + dx * 2.0 + zone_pen
                    # Exact position match bonus
                    if h["position"] == a["position"]:
                        cost -= 0.25
                cost_matrix[i, j] = cost

        if HAS_SCIPY:
            row_ind, col_ind = linear_sum_assignment(cost_matrix)
        else:
            # Greedy matching fallback if scipy is not installed
            row_ind, col_ind = [], []
            used_cols = set()
            for r in range(num_players):
                best_c = -1
                best_cost = float("inf")
                for c in range(num_players):
                    if c not in used_cols and cost_matrix[r, c] < best_cost:
                        best_cost = cost_matrix[r, c]
                        best_c = c
                row_ind.append(r)
                col_ind.append(best_c)
                used_cols.add(best_c)

        # Compute sorting metric based on tactical depth (GK first, then DEF, MID, FWD)
        pairs_with_metric = []
        for r, c in zip(row_ind, col_ind):
            h = home_players[r]
            a = away_players[c]
            h_coord = POSITION_COORDS.get(h["position"], (0.5, 0.5))
            a_coord = POSITION_COORDS.get(a["position"], (0.5, 0.5))
            avg_depth = (h_coord[0] + a_coord[0]) / 2.0
            avg_lateral = (h_coord[1] + a_coord[1]) / 2.0
            pairs_with_metric.append((avg_depth, avg_lateral, h, a))

        # Sort: GK first (depth 0.0), then defenders, midfielders, attackers
        pairs_with_metric.sort(key=lambda x: (x[0], x[1]))
        return [(h, a) for _, _, h, a in pairs_with_metric]

    ROUND_LABEL_ES_MAP: dict[str, str] = {
        "GOALKEEPER BATTLE": "DUELO DE PORTEROS",
        "CENTRE-BACK CLASH": "CHOQUE DE CENTRALES",
        "RIGHT-BACK SHOWDOWN": "DUELO DE LATERALES DERECHOS",
        "LEFT-BACK SHOWDOWN": "DUELO DE LATERALES IZQUIERDOS",
        "FULL-BACK SHOWDOWN": "DUELO DE LATERALES",
        "DEFENSIVE ROCK": "MURO DEFENSIVO",
        "DEFENSIVE MIDFIELD ANCHOR": "DUELO DE PIVOTES",
        "ATTACKING MIDFIELD CREATOR": "DUELO DE MEDIAPUNTAS",
        "MIDFIELD MAESTRO": "DUELO DE MEDIOCAMPISTAS",
        "MIDFIELD ENGINE": "MOTOR DEL MEDIOCAMPO",
        "MIDFIELD BATTLE": "DUELO EN EL MEDIOCAMPO",
        "WING WIZARD SHOWDOWN": "DUELO DE EXTREMOS",
        "STRIKE FORCE CLASH": "CHOQUE DE DELANTEROS",
        "FORWARD FIREPOWER CLASH": "DUELO DE ATACANTES",
        "CLASH OF TITANS": "CHOQUE DE TITANES",
        "FLANK BATTLE": "DUELO POR LA BANDA",
        "TACTICAL SHOWDOWN": "DUELO TÁCTICO",
    }

    ROUND_LABEL_PT_MAP: dict[str, str] = {
        "GOALKEEPER BATTLE": "DUELO DE GOLEIROS",
        "CENTRE-BACK CLASH": "CHOQUE DE ZAGUEIROS",
        "RIGHT-BACK SHOWDOWN": "DUELO DE LATERAIS DIREITOS",
        "LEFT-BACK SHOWDOWN": "DUELO DE LATERAIS ESQUERDOS",
        "FULL-BACK SHOWDOWN": "DUELO DE LATERAIS",
        "DEFENSIVE ROCK": "MURALHA DEFENSIVA",
        "DEFENSIVE MIDFIELD ANCHOR": "DUELO DE VOLANTES",
        "ATTACKING MIDFIELD CREATOR": "DUELO DE MEIAS OFENSIVOS",
        "MIDFIELD MAESTRO": "DUELO DE MEIO-CAMPISTAS",
        "MIDFIELD ENGINE": "MOTOR DO MEIO-CAMPO",
        "MIDFIELD BATTLE": "DUELO NO MEIO-CAMPO",
        "WING WIZARD SHOWDOWN": "DUELO DE PONTAS",
        "STRIKE FORCE CLASH": "CHOQUE DE ATACANTES",
        "FORWARD FIREPOWER CLASH": "DUELO DE ATACANTES",
        "CLASH OF TITANS": "CHOQUE DE TITÃS",
        "FLANK BATTLE": "DUELO PELAS PONTAS",
        "TACTICAL SHOWDOWN": "DUELO TÁTICO",
    }

    @staticmethod
    def _norm_lang(lang: str = "en") -> str:
        raw = str(lang or "").strip().replace("_", "-").lower()
        if raw == "es" or raw.startswith("es-"):
            return "es"
        if raw == "pt" or raw.startswith("pt-"):
            return "pt"
        return "en"

    def _determine_round_label(
        self, h: dict[str, Any], a: dict[str, Any], lang: str = "en"
    ) -> tuple[str, str]:
        """Generates localized round label and overall position zone (GK, DEF, MID, FWD)."""
        norm_lang = self._norm_lang(lang)
        h_pos = h["position"]
        a_pos = a["position"]
        h_zone = h["zone"]
        a_zone = a["zone"]

        is_puzzle = h["is_hidden_starter"] or a["is_hidden_starter"]
        puzzle_tag = (
            (" (OCULTO)" if norm_lang in ("es", "pt") else " (MISSING)") if is_puzzle else ""
        )

        def _localize(base_label: str) -> str:
            if norm_lang == "es":
                translated = self.ROUND_LABEL_ES_MAP.get(base_label, base_label)
            elif norm_lang == "pt":
                translated = self.ROUND_LABEL_PT_MAP.get(base_label, base_label)
            else:
                translated = base_label
            return f"{translated}{puzzle_tag}"

        if h_zone == "GK" and a_zone == "GK":
            return _localize("GOALKEEPER BATTLE"), "GK"

        if h_zone == "DEF" and a_zone == "DEF":
            if h_pos == "Centre-Back" and a_pos == "Centre-Back":
                label = "CENTRE-BACK CLASH"
            elif "Right" in h_pos and "Right" in a_pos:
                label = "RIGHT-BACK SHOWDOWN"
            elif "Left" in h_pos and "Left" in a_pos:
                label = "LEFT-BACK SHOWDOWN"
            elif ("Right" in h_pos and "Left" in a_pos) or ("Left" in h_pos and "Right" in a_pos):
                label = "FULL-BACK SHOWDOWN"
            else:
                label = "DEFENSIVE ROCK"
            return _localize(label), "DEF"

        if h_zone == "MID" and a_zone == "MID":
            if h_pos == "Defensive Midfield" and a_pos == "Defensive Midfield":
                label = "DEFENSIVE MIDFIELD ANCHOR"
            elif h_pos == "Attacking Midfield" and a_pos == "Attacking Midfield":
                label = "ATTACKING MIDFIELD CREATOR"
            elif h_pos == "Central Midfield" and a_pos == "Central Midfield":
                label = "MIDFIELD MAESTRO"
            elif "Right" in h_pos or "Left" in h_pos or "Right" in a_pos or "Left" in a_pos:
                label = "MIDFIELD ENGINE"
            else:
                label = "MIDFIELD BATTLE"
            return _localize(label), "MID"

        if h_zone == "FWD" and a_zone == "FWD":
            h_is_winger = "Winger" in h_pos
            a_is_winger = "Winger" in a_pos
            h_is_striker = (
                "Centre-Forward" in h_pos or "Center-Forward" in h_pos or "Second Striker" in h_pos
            )
            a_is_striker = (
                "Centre-Forward" in a_pos or "Center-Forward" in a_pos or "Second Striker" in a_pos
            )
            if h_is_winger and a_is_winger:
                label = "WING WIZARD SHOWDOWN"
            elif h_is_striker and a_is_striker:
                label = "STRIKE FORCE CLASH"
            elif (h_is_winger and a_is_striker) or (h_is_striker and a_is_winger):
                label = "FORWARD FIREPOWER CLASH"
            else:
                label = "CLASH OF TITANS"
            return _localize(label), "FWD"

        # Cross-zone pairings (e.g. Winger vs Wide Midfielder)
        if ("Winger" in h_pos or "Winger" in a_pos) and (
            "Midfield" in h_pos or "Midfield" in a_pos
        ):
            return _localize("FLANK BATTLE"), "FWD"

        primary_zone = h_zone if h_zone != "GK" else a_zone
        return _localize("TACTICAL SHOWDOWN"), primary_zone

    def _calculate_decision(
        self, player_left: dict[str, Any], player_right: dict[str, Any], lang: str = "en"
    ) -> dict[str, Any]:
        """
        Determines round winner based on peak market value, or career G+A if tied.
        Returns decision dictionary with winning side, localized criterion, and stat margin.
        """
        norm_lang = self._norm_lang(lang)
        is_es = norm_lang == "es"
        is_pt = norm_lang == "pt"
        left_val = float(
            player_left.get("peak_market_value") or player_left.get("market_value_eur") or 0.0
        )
        right_val = float(
            player_right.get("peak_market_value") or player_right.get("market_value_eur") or 0.0
        )

        if left_val > right_val:
            selected_side = "left"
            winner = player_left
            diff = left_val - right_val
            margin_str = (
                f"+{format_currency_eur(diff)} valor máximo"
                if (is_es or is_pt)
                else f"+{format_currency_eur(diff)} peak value"
            )
            criterion = (
                "Valor Máximo de Mercado" if (is_es or is_pt) else "Career Peak Market Value"
            )
        elif right_val > left_val:
            selected_side = "right"
            winner = player_right
            diff = right_val - left_val
            margin_str = (
                f"+{format_currency_eur(diff)} valor máximo"
                if (is_es or is_pt)
                else f"+{format_currency_eur(diff)} peak value"
            )
            criterion = (
                "Valor Máximo de Mercado" if (is_es or is_pt) else "Career Peak Market Value"
            )
        else:
            # Tied on peak market value: compare career total goals + assists
            left_ga = player_left.get("career_goals", 0) + player_left.get("career_assists", 0)
            right_ga = player_right.get("career_goals", 0) + player_right.get("career_assists", 0)

            if left_ga > right_ga:
                selected_side = "left"
                winner = player_left
                diff = left_ga - right_ga
                margin_str = (
                    f"+{diff} G+A en carrera"
                    if is_es
                    else (f"+{diff} G+A na carreira" if is_pt else f"+{diff} career G+A")
                )
                criterion = (
                    "Goles + Asistencias"
                    if is_es
                    else ("Gols + Assistências" if is_pt else "Career Goals + Assists")
                )
            elif right_ga > left_ga:
                selected_side = "right"
                winner = player_right
                diff = right_ga - left_ga
                margin_str = (
                    f"+{diff} G+A en carrera"
                    if is_es
                    else (f"+{diff} G+A na carreira" if is_pt else f"+{diff} career G+A")
                )
                criterion = (
                    "Goles + Asistencias"
                    if is_es
                    else ("Gols + Assistências" if is_pt else "Career Goals + Assists")
                )
            else:
                # Still tied: compare career appearances or default to home player
                left_apps = player_left.get("career_apps", 0)
                right_apps = player_right.get("career_apps", 0)
                if right_apps > left_apps:
                    selected_side = "right"
                    winner = player_right
                    diff = right_apps - left_apps
                    margin_str = (
                        f"+{diff} partidos"
                        if is_es
                        else (f"+{diff} jogos" if is_pt else f"+{diff} career apps")
                    )
                    criterion = (
                        "Partidos Jugados"
                        if is_es
                        else ("Jogos na Carreira" if is_pt else "Career Appearances")
                    )
                else:
                    selected_side = "left"
                    winner = player_left
                    margin_str = (
                        "Estadísticas empatadas"
                        if is_es
                        else ("Estatísticas empatadas" if is_pt else "Equal career stats")
                    )
                    criterion = (
                        "Ventaja de Local"
                        if is_es
                        else ("Vantagem de Mandante" if is_pt else "Home Ground Advantage")
                    )

        return {
            "selected_side": selected_side,
            "winning_player_name": winner["name"],
            "winning_player_id": winner["player_id"],
            "criterion": criterion,
            "stat_margin": margin_str,
        }

    def extract_payload(self, game_day: int = 1, lang: str = "en") -> dict[str, Any]:
        """
        Compiles the full LineUpVideoPayload for the requested game day.
        Contains rounds, rich player stats, club crests, and outro CTA.
        """
        norm_lang = self._norm_lang(lang)
        is_es = norm_lang == "es"
        is_pt = norm_lang == "pt"
        game = self.get_game_by_day(game_day)

        home_club_name = game.get("home_club_name", "Home FC")
        away_club_name = game.get("away_club_name", "Away FC")
        home_crest = self._resolve_badge_path(game.get("home_club_crest", ""))
        away_crest = self._resolve_badge_path(game.get("away_club_crest", ""))

        # Prepare normalized hidden names sets for 100% robust diacritic-insensitive matching
        home_hidden_norm = {normalize_str(n) for n in game.get("home_hidden_players", [])}
        away_hidden_norm = {normalize_str(n) for n in game.get("away_hidden_players", [])}

        # Pre-fetch missing portraits for visible starters concurrently
        home_lineup = game.get("home_lineup", [])
        away_lineup = game.get("away_lineup", [])
        prefetched_portraits = self._prefetch_visible_portraits(
            [
                (home_lineup, home_hidden_norm),
                (away_lineup, away_hidden_norm),
            ]
        )

        # Enrich home & away starters in deterministic order
        enriched_home_all = [
            self._enrich_player(
                p, home_club_name, home_crest, home_hidden_norm, prefetched_portraits
            )
            for p in home_lineup
        ]
        enriched_away_all = [
            self._enrich_player(
                p, away_club_name, away_crest, away_hidden_norm, prefetched_portraits
            )
            for p in away_lineup
        ]

        # Filter out hidden puzzle players so the video doesn't spoil today's puzzle
        enriched_home = [p for p in enriched_home_all if not p.get("is_hidden_starter")]
        enriched_away = [p for p in enriched_away_all if not p.get("is_hidden_starter")]

        # Pair visible starters 1-on-1 (typically 8 pairs)
        paired_starters = self._pair_lineups(enriched_home, enriched_away)

        # Build rounds with tightened H2H pacing schedule
        # Intro: 0.0s to 1.2s
        # 8 rounds * 2.4s = 19.2s (1.2s to 20.4s), decision at +1.1s
        # Outro CTA: 20.4s to 23.2s (2.8s)
        intro_duration = 1.2
        round_duration = 2.4
        decision_offset = 1.1

        rounds_list = []
        for idx, (p_left, p_right) in enumerate(paired_starters, 1):
            start_sec = round(intro_duration + (idx - 1) * round_duration, 2)
            decision_sec = round(start_sec + decision_offset, 2)
            end_sec = round(start_sec + round_duration, 2)

            round_label, position_zone = self._determine_round_label(
                p_left, p_right, lang=norm_lang
            )
            decision = self._calculate_decision(p_left, p_right, lang=norm_lang)

            # Assign avatar_clip matching winning side
            # Left wins -> avatar_point_left.mp4, Right wins -> avatar_point_right.mp4
            if decision["selected_side"] == "left":
                avatar_clip = "avatar_point_left.mp4"
            else:
                avatar_clip = "avatar_point_right.mp4"

            round_obj = {
                "round_index": idx,
                "round_label": round_label,
                "position_zone": position_zone,
                "start_sec": start_sec,
                "decision_sec": decision_sec,
                "end_sec": end_sec,
                "player_left": p_left,
                "player_right": p_right,
                "decision": decision,
                "avatar_clip": avatar_clip,
            }
            rounds_list.append(round_obj)

        outro_start = rounds_list[-1]["end_sec"]
        outro_duration = 2.8
        total_duration = round(outro_start + outro_duration, 2)

        # Club info objects
        home_club_obj = {
            "id": game.get("home_club_id"),
            "name": home_club_name,
            "crest_path": home_crest,
            "score": game.get("home_club_score", 0),
            "formation": game.get("home_club_formation", "4-3-3"),
        }
        away_club_obj = {
            "id": game.get("away_club_id"),
            "name": away_club_name,
            "crest_path": away_crest,
            "score": game.get("away_club_score", 0),
            "formation": game.get("away_club_formation", "4-4-2"),
        }

        # Outro CTA
        if is_es:
            outro_cta_obj = {
                "start_sec": outro_start,
                "duration_sec": outro_duration,
                "headline": "¿QUIÉN GANA ESTE DUELO H2H?",
                "subheadline": "Deja tu opinión más polémica en los comentarios 👇",
                "url": "https://playmaker.best/es",
                "badge_label": "PLAYMAKER",
            }
        elif is_pt:
            outro_cta_obj = {
                "start_sec": outro_start,
                "duration_sec": outro_duration,
                "headline": "QUEM VENCE ESTE DUELO H2H?",
                "subheadline": "Deixe seu palpite polêmico nos comentários 👇",
                "url": "https://playmaker.best/pt",
                "badge_label": "PLAYMAKER",
            }
        else:
            outro_cta_obj = {
                "start_sec": outro_start,
                "duration_sec": outro_duration,
                "headline": "WHO TAKES THIS H2H CLASH?",
                "subheadline": "Drop your controversial pick in the comments 👇",
                "url": "https://playmaker.best",
                "badge_label": "PLAYMAKER",
            }

        video_id = f"linemup_day_{game_day}_{game.get('game_id', 0)}"
        title = game.get("clash_name", f"{home_club_name} vs {away_club_name}")
        subtitle = format_linem_up_subtitle(
            game.get("competition_name") or game.get("competition", "Football"),
            season=game.get("season", ""),
            match_round=game.get("round", ""),
            lang=norm_lang,
        )

        payload = {
            "video_id": video_id,
            "game_day": game_day,
            "game_id": game.get("game_id"),
            "lang": norm_lang,
            "title": title,
            "subtitle": subtitle,
            "competition": game.get("competition", ""),
            "competition_name": game.get("competition_name", ""),
            "season": game.get("season", ""),
            "round": game.get("round", ""),
            "match_date": game.get("date", ""),
            "stadium": game.get("stadium", ""),
            "duration_sec": total_duration,
            "home_club": home_club_obj,
            "away_club": away_club_obj,
            "rounds": rounds_list,
            "outro_cta": outro_cta_obj,
        }
        return payload


def extract_lineup_video_payload(
    game_day: int = 1,
    out_path: str | None = None,
    print_stdout: bool = False,
    lang: str = "en",
) -> dict[str, Any]:
    """Top-level helper function to extract and save or print the payload."""
    norm_lang = LineUpVideoExtractor._norm_lang(lang)
    extractor = LineUpVideoExtractor()
    payload = extractor.extract_payload(game_day=game_day, lang=norm_lang)

    # Determine output path
    if out_path is None:
        filename = (
            f"linemup_day_{game_day}_{norm_lang}.json"
            if norm_lang in ("es", "pt")
            else f"linemup_day_{game_day}.json"
        )
        target_path = os.path.join(PAYLOADS_DIR, filename)
    else:
        target_path = out_path

    os.makedirs(os.path.dirname(os.path.abspath(target_path)), exist_ok=True)
    with open(target_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False, separators=(",", ":"))

    if print_stdout:
        print(json.dumps(payload, indent=2, ensure_ascii=False))

    return payload


def main():
    parser = argparse.ArgumentParser(
        description="Extract and compile 11-round Line'm Up video payloads for automated short video rendering."
    )
    parser.add_argument("--day", type=int, default=1, help="Game day number (1..46, default: 1)")
    parser.add_argument(
        "--out",
        type=str,
        default=None,
        help="Output JSON destination path (default: data/video_payloads/linemup_day_{day}.json)",
    )
    parser.add_argument(
        "--print",
        dest="print_stdout",
        action="store_true",
        help="Print compiled JSON payload to stdout",
    )
    parser.add_argument(
        "--lang",
        type=str,
        default="en",
        choices=["en", "es", "pt"],
        help="Content language for payload copy (en, es, or pt)",
    )

    args = parser.parse_args()

    try:
        payload = extract_lineup_video_payload(
            game_day=args.day, out_path=args.out, print_stdout=args.print_stdout, lang=args.lang
        )
        default_name = (
            f"linemup_day_{args.day}_{args.lang}.json"
            if args.lang in ("es", "pt")
            else f"linemup_day_{args.day}.json"
        )
        dest = args.out or os.path.join(PAYLOADS_DIR, default_name)
        if not args.print_stdout:
            print(f"✓ Successfully extracted Day {args.day} ({payload['title']}) to {dest}")
            print(f"  Rounds: {len(payload['rounds'])} | Duration: {payload['duration_sec']}s")
            # Print sample rounds
            for r in payload["rounds"][:3]:
                print(
                    f"  R{r['round_index']} [{r['round_label']}]: {r['player_left']['name']} vs {r['player_right']['name']} -> {r['decision']['winning_player_name']} ({r['avatar_clip']})"
                )
    except Exception as e:
        sys.stderr.write(f"Error extracting payload for day {args.day}: {e}\n")
        sys.exit(1)


if __name__ == "__main__":
    main()

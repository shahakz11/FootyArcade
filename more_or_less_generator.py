"""
Deterministic daily chain generator for the "More or Less" football stats puzzle.

Generates fixed-length chains of (player, stat_key, stat_value) nodes strictly from
verified career profiles in ``data/player_career_stats_summary.json``.
"""

from __future__ import annotations

import hashlib
import os
import random
import re
import unicodedata
from collections import defaultdict
from typing import Any

from scripts.player_catalog_cache import load_json_cached

ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_STATS_PATH = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
DEFAULT_ALL_PLAYERS_PATH = os.path.join(ROOT_DIR, "all_players.json")

DEFAULT_CHAIN_ROUNDS = 10  # 10 comparisons => 11 nodes in the sliding chain
MIN_STAR_PEAK_VALUE = 25_000_000

# Comparable integer count stats allowed in consecutive comparisons
COMPARABLE_STATS: tuple[tuple[str, str, str, str, str], ...] = (
    # (stat_key, section, field, label_en, label_es)
    ("club.goals", "club", "goals", "Club Goals", "Goles en Clubes"),
    ("club.appearances", "club", "appearances", "Club Appearances", "Partidos en Clubes"),
    ("club.assists", "club", "assists", "Club Assists", "Asistencias en Clubes"),
    (
        "international.caps",
        "international",
        "caps",
        "International Caps",
        "Partidos Internacionales",
    ),
    (
        "international.goals",
        "international",
        "goals",
        "International Goals",
        "Goles Internacionales",
    ),
    (
        "overall.total_appearances",
        "overall",
        "total_appearances",
        "Career Appearances",
        "Partidos Totales",
    ),
    ("overall.total_goals", "overall", "total_goals", "Career Goals", "Goles Totales"),
)

COMPARABLE_STAT_KEYS: tuple[str, ...] = tuple(item[0] for item in COMPARABLE_STATS)
STAT_META_BY_KEY: dict[str, tuple[str, str, str, str]] = {
    key: (section, field, label_en, label_es)
    for key, section, field, label_en, label_es in COMPARABLE_STATS
}

_CACHED_PROFILES: dict[tuple[Any, ...], list[dict[str, Any]]] = {}
_CACHED_ALL_PLAYERS_PIDS_BY_NAME: dict[tuple[str, int, int], dict[str, set[str]]] = {}

# Verified Transfermarkt player portrait URL pattern (rejects empty strings,
# default.jpg silhouettes, placeholders, and broken external thumbnails).
VALID_PORTRAIT_URL_RE = re.compile(
    r"^https://img\.a\.transfermarkt\.technology/portrait/(?:header|big)/"
    r"(?:s_)?\d+(?:[-_]\d+)*\.(?:jpe?g|png)(?:\?lm=\d+)?$",
    re.IGNORECASE,
)


def is_valid_portrait_url(url: Any) -> bool:
    """Returns True iff ``url`` is a verified, non-placeholder player portrait URL."""
    cleaned = str(url or "").strip()
    if not cleaned:
        return False
    return bool(VALID_PORTRAIT_URL_RE.match(cleaned))


def _extract_stat_int(profile: dict[str, Any], stat_key: str) -> int | None:
    meta = STAT_META_BY_KEY.get(stat_key)
    if not meta:
        return None
    section, field, _, _ = meta
    sec_obj = profile.get(section)
    if not isinstance(sec_obj, dict):
        return None
    raw_val = sec_obj.get(field)
    if raw_val is None or isinstance(raw_val, bool):
        return None
    try:
        val = int(raw_val)
    except (TypeError, ValueError):
        return None
    if val < 0:
        return None
    return val


def _normalize_name_key(name: str) -> str:
    """Normalizes a player name for homonym detection (accent-insensitive, case-folded)."""
    cleaned = "".join(ch for ch in str(name or "") if unicodedata.category(ch) != "Cf")
    decomposed = unicodedata.normalize("NFKD", cleaned)
    ascii_only = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(ascii_only.lower().split())


def _load_all_players_pids_by_name(
    all_players_path: str | None = DEFAULT_ALL_PLAYERS_PATH,
) -> dict[str, set[str]]:
    """Returns cached mapping of normalized name -> set of distinct numeric player_id strings."""
    if not all_players_path or not os.path.exists(all_players_path):
        return {}
    resolved = os.path.abspath(all_players_path)
    st = os.stat(resolved)
    cache_key = (resolved, st.st_mtime_ns, st.st_size)
    if cache_key in _CACHED_ALL_PLAYERS_PIDS_BY_NAME:
        return _CACHED_ALL_PLAYERS_PIDS_BY_NAME[cache_key]

    rows = load_json_cached(resolved)
    pids_by_norm: dict[str, set[str]] = defaultdict(set)
    if isinstance(rows, list):
        for entry in rows:
            if not isinstance(entry, dict):
                continue
            raw_pid = entry.get("player_id")
            if raw_pid is None or isinstance(raw_pid, bool):
                continue
            pid_str = str(raw_pid).strip()
            if not pid_str:
                continue
            nk = _normalize_name_key(entry.get("Name") or entry.get("name") or "")
            if nk:
                pids_by_norm[nk].add(pid_str)

    stale_keys = [k for k in _CACHED_ALL_PLAYERS_PIDS_BY_NAME if k[0] == resolved]
    for k in stale_keys:
        del _CACHED_ALL_PLAYERS_PIDS_BY_NAME[k]
    _CACHED_ALL_PLAYERS_PIDS_BY_NAME[cache_key] = pids_by_norm
    return pids_by_norm


def get_homonym_name_keys(
    stats_path: str = DEFAULT_STATS_PATH,
    all_players_path: str | None = DEFAULT_ALL_PLAYERS_PATH,
) -> frozenset[str]:
    """
    Returns normalized names shared by more than one distinct player_id across
    all profiles in ``stats_path`` plus ``all_players.json``.
    """
    resolved = os.path.abspath(stats_path)
    payload = load_json_cached(resolved)
    profiles_map = payload.get("profiles") or {}

    pids_by_norm: dict[str, set[str]] = defaultdict(set)
    for pid_key, profile in profiles_map.items():
        if not isinstance(profile, dict):
            continue
        name = str(profile.get("name") or "").strip()
        if not name:
            continue
        pid = profile.get("player_id")
        pid_str = str(pid if pid is not None else pid_key).strip()
        nk = _normalize_name_key(name)
        if nk and pid_str:
            pids_by_norm[nk].add(pid_str)

    if all_players_path and os.path.exists(all_players_path):
        ap_map = _load_all_players_pids_by_name(all_players_path)
        for nk, pids in pids_by_norm.items():
            if nk in ap_map:
                pids.update(ap_map[nk])

    return frozenset(nk for nk, pids in pids_by_norm.items() if len(pids) > 1)


def load_eligible_profiles(
    stats_path: str = DEFAULT_STATS_PATH,
    all_players_path: str | None = DEFAULT_ALL_PLAYERS_PATH,
) -> list[dict[str, Any]]:
    """Loads and caches sorted eligible player profiles from player_career_stats_summary.json."""
    resolved = os.path.abspath(stats_path)
    st = os.stat(resolved)
    ap_resolved = (
        os.path.abspath(all_players_path)
        if all_players_path and os.path.exists(all_players_path)
        else ""
    )
    ap_sig = (
        (os.stat(ap_resolved).st_mtime_ns, os.stat(ap_resolved).st_size) if ap_resolved else (0, 0)
    )
    cache_key = (resolved, st.st_mtime_ns, st.st_size, ap_resolved, ap_sig)
    if cache_key in _CACHED_PROFILES:
        return _CACHED_PROFILES[cache_key]

    payload = load_json_cached(resolved)

    profiles_map = payload.get("profiles") or {}
    stars: list[dict[str, Any]] = []
    fallback: list[dict[str, Any]] = []
    all_summary_pids_by_norm: dict[str, set[str]] = defaultdict(set)

    for pid_key, profile in profiles_map.items():
        if not isinstance(profile, dict):
            continue
        name = str(profile.get("name") or "").strip()
        if not name:
            continue
        pid = profile.get("player_id")
        if pid is None:
            try:
                pid = int(pid_key)
            except (TypeError, ValueError):
                pid = pid_key

        nk_all = _normalize_name_key(name)
        if nk_all:
            all_summary_pids_by_norm[nk_all].add(str(pid))

        stats: dict[str, int] = {}
        for stat_key in COMPARABLE_STAT_KEYS:
            val = _extract_stat_int(profile, stat_key)
            if val is not None:
                stats[stat_key] = val

        # Need at least 2 positive comparable stats to participate cleanly
        positive_keys = [k for k, v in stats.items() if v > 0]
        if len(positive_keys) < 2:
            continue

        club_sec = profile.get("club") if isinstance(profile.get("club"), dict) else {}
        clubs_list = club_sec.get("clubs") if isinstance(club_sec.get("clubs"), list) else []
        primary_club = str(
            club_sec.get("primary_club") or (clubs_list[0] if clubs_list else "")
        ).strip()
        birth_year = profile.get("birth_year")

        entry = {
            "player_id": pid,
            "name": name,
            "nationality": str(profile.get("nationality") or "").strip(),
            "position": str(profile.get("position") or "").strip(),
            "peak_market_value": float(profile.get("peak_market_value") or 0.0),
            "image_url": str(profile.get("image_url") or "").strip(),
            "primary_club": primary_club,
            "clubs": [str(c).strip() for c in clubs_list if str(c or "").strip()],
            "birth_year": birth_year,
            "stats": stats,
        }
        if not is_valid_portrait_url(entry["image_url"]):
            continue
        fallback.append(entry)
        if entry["peak_market_value"] >= MIN_STAR_PEAK_VALUE:
            stars.append(entry)

    pool = stars if len(stars) >= 50 else fallback
    pool.sort(key=lambda item: (str(item["player_id"]), item["name"]))
    # Compute disambiguating hints for any normalized name shared across all summary profiles
    # or colliding with another distinct player_id in all_players.json
    ap_pids_by_norm = _load_all_players_pids_by_name(ap_resolved) if ap_resolved else {}
    homonym_keys: set[str] = set()
    for nk, pids in all_summary_pids_by_norm.items():
        combined = pids | ap_pids_by_norm.get(nk, set())
        if len(combined) > 1:
            homonym_keys.add(nk)

    for item in pool:
        if _normalize_name_key(item["name"]) in homonym_keys:
            hint = item.get("primary_club") or (
                f"b. {item['birth_year']}" if item.get("birth_year") else ""
            )
            item["disambiguation"] = hint or item.get("nationality") or str(item["player_id"])
        else:
            item["disambiguation"] = ""

    stale_keys = [k for k in _CACHED_PROFILES if isinstance(k, tuple) and k[0] == resolved]
    for k in stale_keys:
        del _CACHED_PROFILES[k]
    _CACHED_PROFILES[cache_key] = pool
    return pool


def _pick_next_node(
    pool: list[dict[str, Any]],
    rng: random.Random,
    used_player_ids: set[str],
    prev_node: dict[str, Any] | None,
) -> dict[str, Any]:
    """Selects the next node ensuring distinct player, distinct stat_key, and unequal stat_value."""
    prev_pid = str(prev_node["player_id"]) if prev_node else None
    prev_stat_key = prev_node["stat_key"] if prev_node else None
    prev_val = prev_node["stat_value"] if prev_node else None

    # First pass: sample candidates preferring interesting, non-trivial comparisons (val > 0)
    # and a balanced mix of ratios when prev_node is present.
    candidate_indices = rng.sample(range(len(pool)), min(80, len(pool)))
    preferred_choices: list[tuple[dict[str, Any], str, int]] = []
    valid_choices: list[tuple[dict[str, Any], str, int]] = []

    for idx in candidate_indices:
        p = pool[idx]
        pid_str = str(p["player_id"])
        if pid_str in used_player_ids or pid_str == prev_pid:
            continue
        stat_keys = [k for k in COMPARABLE_STAT_KEYS if k in p["stats"] and k != prev_stat_key]
        rng.shuffle(stat_keys)
        for sk in stat_keys:
            val = p["stats"][sk]
            if prev_val is not None and val == prev_val:
                continue
            if val <= 0:
                continue
            valid_choices.append((p, sk, val))
            if prev_val is not None:
                lo = min(prev_val, val)
                hi = max(prev_val, val)
                # Prefer closer, more thought-provoking stat matchups (within 3.5x ratio)
                if lo > 0 and (hi / lo) <= 3.5:
                    preferred_choices.append((p, sk, val))
            else:
                preferred_choices.append((p, sk, val))
            break

    if preferred_choices:
        chosen_p, chosen_sk, chosen_val = rng.choice(preferred_choices)
    elif valid_choices:
        chosen_p, chosen_sk, chosen_val = rng.choice(valid_choices)
    else:
        # Deterministic exhaustive fallback over the full pool
        chosen_p = chosen_sk = chosen_val = None
        for p in pool:
            pid_str = str(p["player_id"])
            if pid_str in used_player_ids or pid_str == prev_pid:
                continue
            for sk in COMPARABLE_STAT_KEYS:
                if sk == prev_stat_key or sk not in p["stats"]:
                    continue
                val = p["stats"][sk]
                if prev_val is not None and val == prev_val:
                    continue
                chosen_p, chosen_sk, chosen_val = p, sk, val
                break
            if chosen_p is not None:
                break
        if chosen_p is None or chosen_sk is None or chosen_val is None:
            raise RuntimeError("Unable to construct valid non-tied More or Less chain node")

    node: dict[str, Any] = {
        "player_id": chosen_p["player_id"],
        "name": chosen_p["name"],
        "nationality": chosen_p["nationality"],
        "position": chosen_p["position"],
        "image_url": chosen_p["image_url"],
        "stat_key": chosen_sk,
        "stat_value": int(chosen_val),
    }
    if chosen_p.get("disambiguation"):
        node["disambiguation"] = chosen_p["disambiguation"]
    return node


def generate_more_or_less_puzzle_from_pool(
    pool: list[dict[str, Any]],
    puzzle_num: int,
    seed_prefix: str = "playmaker:more_or_less:v1",
    rounds: int = DEFAULT_CHAIN_ROUNDS,
) -> dict[str, Any]:
    """Deterministically builds a fixed-length More or Less puzzle from a provided profile pool."""
    if int(puzzle_num) < 1:
        raise ValueError(f"puzzle_num must be >= 1, got {puzzle_num}")
    if int(rounds) < 1:
        raise ValueError(f"rounds must be >= 1, got {rounds}")
    if len(pool) < int(rounds) + 1:
        raise ValueError(f"pool must contain at least {int(rounds) + 1} profiles, got {len(pool)}")

    digest = hashlib.sha256(f"{seed_prefix}:day:{int(puzzle_num)}".encode("utf-8"))
    rng = random.Random(int.from_bytes(digest.digest()[:8], "big"))

    chain: list[dict[str, Any]] = []
    used_player_ids: set[str] = set()
    prev_node: dict[str, Any] | None = None

    for _ in range(int(rounds) + 1):
        node = _pick_next_node(pool, rng, used_player_ids, prev_node)
        used_player_ids.add(str(node["player_id"]))
        chain.append(node)
        prev_node = node

    return {
        "game_day": int(puzzle_num),
        "total_rounds": int(rounds),
        "chain": chain,
    }


def generate_more_or_less_puzzle(
    puzzle_num: int,
    rounds: int = DEFAULT_CHAIN_ROUNDS,
    stats_path: str = DEFAULT_STATS_PATH,
) -> dict[str, Any]:
    """
    Deterministically builds a fixed-length More or Less puzzle for ``puzzle_num``.

    Returns a dict with:
      - ``game_day``: int(puzzle_num)
      - ``total_rounds``: rounds (default 10)
      - ``chain``: list of ``rounds + 1`` node dicts
    """
    pool = load_eligible_profiles(stats_path)
    return generate_more_or_less_puzzle_from_pool(
        pool=pool,
        puzzle_num=puzzle_num,
        seed_prefix="playmaker:more_or_less:v1",
        rounds=rounds,
    )

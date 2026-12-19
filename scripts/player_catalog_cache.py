"""
scripts/player_catalog_cache.py

Shared process-local, mtime/size-keyed cache for raw and canonicalized
`all_players.json` catalog views.

Zero third-party dependencies (Python stdlib only).

Exposes:
  - load_raw_all_players(path=None)
  - load_canonical_all_players(path=None, alias_config=None, root_dir=None)
  - load_sorted_canonical_all_players(path=None, alias_config=None, root_dir=None)
  - get_player_catalog_cache_key(path=None, alias_config=None, root_dir=None)
  - clear_player_catalog_cache()
"""

import json
import os

try:
    from scripts.alias_utils import (
        filter_and_canonicalize_players,
        get_config_path,
        load_aliases_config,
    )
except ImportError:
    from alias_utils import (
        filter_and_canonicalize_players,
        get_config_path,
        load_aliases_config,
    )

_DEFAULT_ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
_DEFAULT_ALL_PLAYERS_PATH = os.path.join(_DEFAULT_ROOT_DIR, "all_players.json")

# Cache maps:
#   _RAW_CACHE: (abs_path, mtime_ns, size) -> tuple of raw parsed entries
#   _CANONICAL_CACHE: (abs_path, mtime_ns, size, alias_config_key) -> tuple of canonicalized entries
#   _SORTED_CANONICAL_CACHE: (abs_path, mtime_ns, size, alias_config_key) -> tuple of sorted canonicalized entries
_RAW_CACHE = {}
_CANONICAL_CACHE = {}
_SORTED_CANONICAL_CACHE = {}


def _resolve_players_path(path=None):
    if path is None:
        return _DEFAULT_ALL_PLAYERS_PATH
    return os.path.abspath(path)


def _file_stat_key(abs_path):
    st = os.stat(abs_path)
    return (abs_path, st.st_mtime_ns, st.st_size)


def _alias_config_key(alias_config=None, root_dir=None):
    if alias_config is not None:
        return ("inline", json.dumps(alias_config, sort_keys=True, ensure_ascii=False))
    cfg_path = os.path.abspath(get_config_path(root_dir))
    try:
        st = os.stat(cfg_path)
        return ("file", cfg_path, st.st_mtime_ns, st.st_size)
    except FileNotFoundError:
        return ("missing", cfg_path)


def _evict_stale_path_entries(cache, abs_path, keep_key):
    stale_keys = [k for k in cache if k[0] == abs_path and k != keep_key]
    for k in stale_keys:
        del cache[k]


def _sorted_player_key(player):
    if isinstance(player, dict):
        name = str(player.get("Name") or player.get("name") or player.get("player_name") or "")
        return (
            -float(player.get("MarketValue") or player.get("market_value") or 0),
            name.lower(),
            name,
        )
    s = str(player)
    return (0.0, s.lower(), s)


def get_player_catalog_cache_key(path=None, alias_config=None, root_dir=None):
    """Returns the composite cache key (abs_path, mtime_ns, size, alias_config_key)."""
    abs_path = _resolve_players_path(path)
    stat_key = _file_stat_key(abs_path)
    cfg_key = _alias_config_key(alias_config=alias_config, root_dir=root_dir)
    return (*stat_key, cfg_key)


def load_raw_all_players(path=None):
    """
    Loads and caches raw uncanonicalized rows from `all_players.json`, keyed by
    `(abspath, mtime_ns, size)`.

    Callers must treat the returned sequence and its dict items as read-only.
    """
    abs_path = _resolve_players_path(path)
    key = _file_stat_key(abs_path)
    cached = _RAW_CACHE.get(key)
    if cached is not None:
        return cached

    with open(abs_path, "r", encoding="utf-8") as f:
        raw_data = json.load(f)

    result = tuple(raw_data) if isinstance(raw_data, list) else raw_data
    _evict_stale_path_entries(_RAW_CACHE, abs_path, key)
    _RAW_CACHE[key] = result
    return result


def load_canonical_all_players(path=None, alias_config=None, root_dir=None):
    """
    Loads and caches canonicalized player rows by running
    `filter_and_canonicalize_players()` once per `(abspath, mtime_ns, size, alias_config_key)`.

    Callers must treat the returned sequence and its dict items as read-only
    (copy a dict before mutating fields).
    """
    abs_path = _resolve_players_path(path)
    stat_key = _file_stat_key(abs_path)
    cfg_key = _alias_config_key(alias_config=alias_config, root_dir=root_dir)
    key = (*stat_key, cfg_key)

    cached = _CANONICAL_CACHE.get(key)
    if cached is not None:
        return cached

    raw_players = load_raw_all_players(abs_path)
    cfg = alias_config if alias_config is not None else load_aliases_config(root_dir)
    canonical = tuple(filter_and_canonicalize_players(raw_players, cfg))
    _evict_stale_path_entries(_CANONICAL_CACHE, abs_path, key)
    _CANONICAL_CACHE[key] = canonical
    return canonical


def load_sorted_canonical_all_players(path=None, alias_config=None, root_dir=None):
    """
    Loads and caches canonicalized player rows sorted by descending MarketValue
    then Name (matching `fetch_daily.get_processed_all_players()`).

    Callers must treat the returned sequence and its dict items as read-only.
    """
    abs_path = _resolve_players_path(path)
    stat_key = _file_stat_key(abs_path)
    cfg_key = _alias_config_key(alias_config=alias_config, root_dir=root_dir)
    key = (*stat_key, cfg_key)

    cached = _SORTED_CANONICAL_CACHE.get(key)
    if cached is not None:
        return cached

    canonical = load_canonical_all_players(
        path=abs_path,
        alias_config=alias_config,
        root_dir=root_dir,
    )
    sorted_players = tuple(sorted(canonical, key=_sorted_player_key))
    _evict_stale_path_entries(_SORTED_CANONICAL_CACHE, abs_path, key)
    _SORTED_CANONICAL_CACHE[key] = sorted_players
    return sorted_players


def clear_player_catalog_cache():
    """Clears all cached raw, canonicalized, and sorted player catalog entries."""
    _RAW_CACHE.clear()
    _CANONICAL_CACHE.clear()
    _SORTED_CANONICAL_CACHE.clear()

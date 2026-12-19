"""
scripts/player_catalog_cache.py

Shared process-local, mtime/size-keyed cache for:
  - raw, canonicalized, and sorted `all_players.json` catalog views
  - `.player_career_db.pkl` career database 5-tuple
  - read-only shared JSON registries (e.g. `all_clubs.json`, `aliases_config.json`,
    `player_career_stats_summary.json`, `historical_careers.json`, `honours_registry.json`)
  - derived full-catalog player indexes and stat-keyed lookup sets

Zero third-party dependencies (Python stdlib only).

Exposes:
  - load_raw_all_players(path=None)
  - load_canonical_all_players(path=None, alias_config=None, root_dir=None)
  - load_sorted_canonical_all_players(path=None, alias_config=None, root_dir=None)
  - load_canonical_player_indexes(path=None, alias_config=None, root_dir=None)
  - load_career_db_cached(path=None)
  - load_json_cached(path)
  - evict_json_cache_path(path)
  - load_cached_derived_stat_view(view_name, path, builder)
  - get_player_catalog_cache_key(path=None, alias_config=None, root_dir=None)
  - clear_player_catalog_cache()
"""

import json
import os
import pickle
import re

try:
    from scripts.alias_utils import (
        canonicalize_country,
        filter_and_canonicalize_players,
        get_config_path,
        load_aliases_config,
        normalize_entity_id,
        normalize_search_text,
    )
except ImportError:
    from alias_utils import (
        canonicalize_country,
        filter_and_canonicalize_players,
        get_config_path,
        load_aliases_config,
        normalize_entity_id,
        normalize_search_text,
    )

try:
    from scripts.nationality_utils import normalize_nationality
except ImportError:
    from nationality_utils import normalize_nationality

_DEFAULT_ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
_DEFAULT_ALL_PLAYERS_PATH = os.path.join(_DEFAULT_ROOT_DIR, "all_players.json")
_DEFAULT_CAREER_DB_PATH = os.path.join(_DEFAULT_ROOT_DIR, ".player_career_db.pkl")

_MISSING = object()
_INVISIBLE_MARKS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\ufeff]")
_TRAILING_PAREN_ALL_RE = re.compile(r"\s*\(\s*all\s*\)$", re.IGNORECASE)
_TRAILING_WORD_ALL_RE = re.compile(r"\s+all$", re.IGNORECASE)

# Cache maps:
#   _RAW_CACHE: (abs_path, mtime_ns, size) -> tuple of raw parsed entries
#   _CANONICAL_CACHE: (abs_path, mtime_ns, size, alias_config_key) -> tuple of canonicalized entries
#   _SORTED_CANONICAL_CACHE: (abs_path, mtime_ns, size, alias_config_key) -> tuple of sorted canonicalized entries
#   _CANONICAL_INDEX_CACHE: (abs_path, mtime_ns, size, alias_config_key) -> dict of derived full-catalog indexes
#   _CAREER_DB_CACHE: (abs_path, mtime_ns, size) -> unpickled .player_career_db.pkl payload
#   _JSON_CACHE: (abs_path, mtime_ns, size) -> parsed JSON payload
#   _DERIVED_STAT_CACHE: view_name -> {(abs_path, mtime_ns, size): derived_value}
_RAW_CACHE = {}
_CANONICAL_CACHE = {}
_SORTED_CANONICAL_CACHE = {}
_CANONICAL_INDEX_CACHE = {}
_CAREER_DB_CACHE = {}
_JSON_CACHE = {}
_DERIVED_STAT_CACHE = {}


def _resolve_players_path(path=None):
    if path is None:
        return _DEFAULT_ALL_PLAYERS_PATH
    return os.path.abspath(path)


def _resolve_career_db_path(path=None):
    if path is None:
        return _DEFAULT_CAREER_DB_PATH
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


def _clean_display_name(name):
    if not name or not isinstance(name, str):
        return ""
    return _INVISIBLE_MARKS_RE.sub("", name).strip()


def _strip_trailing_all(norm_text):
    if not norm_text:
        return ""
    if norm_text.endswith("all") or norm_text.endswith(")"):
        s = _TRAILING_PAREN_ALL_RE.sub("", norm_text)
        s = _TRAILING_WORD_ALL_RE.sub("", s)
        return s.strip()
    return norm_text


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


def load_json_cached(path):
    """
    Loads and caches a read-only JSON file keyed by `(abspath, mtime_ns, size)`.

    Callers must treat returned dicts/lists as read-only and copy before mutating.
    """
    abs_path = os.path.abspath(path)
    key = _file_stat_key(abs_path)
    cached = _JSON_CACHE.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    with open(abs_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    _evict_stale_path_entries(_JSON_CACHE, abs_path, key)
    _JSON_CACHE[key] = data
    return data


def evict_json_cache_path(path):
    """Evicts any cached JSON entries for `path` (useful immediately after atomic writes)."""
    abs_path = os.path.abspath(path)
    _evict_stale_path_entries(_JSON_CACHE, abs_path, None)
    for view_cache in _DERIVED_STAT_CACHE.values():
        _evict_stale_path_entries(view_cache, abs_path, None)


def load_career_db_cached(path=None):
    """
    Loads and caches `.player_career_db.pkl` keyed by `(abspath, mtime_ns, size)`.

    Callers must treat the returned 5-tuple and its nested dicts/sets as read-only.
    """
    abs_path = _resolve_career_db_path(path)
    key = _file_stat_key(abs_path)
    cached = _CAREER_DB_CACHE.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    with open(abs_path, "rb") as f:
        data = pickle.load(f)

    _evict_stale_path_entries(_CAREER_DB_CACHE, abs_path, key)
    _CAREER_DB_CACHE[key] = data
    return data


def load_cached_derived_stat_view(view_name, path, builder):
    """
    Caches a read-only derived view for `path` keyed by `(abspath, mtime_ns, size)`.
    Stale entries for `abs_path` under `view_name` are evicted automatically.
    """
    abs_path = os.path.abspath(path)
    key = _file_stat_key(abs_path)
    view_cache = _DERIVED_STAT_CACHE.setdefault(view_name, {})
    cached = view_cache.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    value = builder(abs_path)
    _evict_stale_path_entries(view_cache, abs_path, key)
    view_cache[key] = value
    return value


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


def load_canonical_player_indexes(path=None, alias_config=None, root_dir=None):
    """
    Builds and caches all shared full-catalog player lookup views in a single pass
    over `load_sorted_canonical_all_players()`, keyed by `get_player_catalog_cache_key()`.

    Returns a read-only dict with:
      - "tat": (by_name, by_id) for `build_this_and_that_datasets.load_player_whitelists`
      - "anyone_but": (players, by_id, by_norm_name_nat) for
        `build_anyone_but_datasets.load_player_whitelist_with_lookups`
      - "fetch_daily": (by_name_nat, by_name, by_id) for `fetch_daily._get_player_catalog_index`
    """
    abs_path = _resolve_players_path(path)
    key = get_player_catalog_cache_key(path=abs_path, alias_config=alias_config, root_dir=root_dir)
    cached = _CANONICAL_INDEX_CACHE.get(key)
    if cached is not None:
        return cached

    players = load_sorted_canonical_all_players(
        path=abs_path,
        alias_config=alias_config,
        root_dir=root_dir,
    )

    tat_by_name = {}
    tat_by_id = {}

    ab_players = {}
    ab_by_id = {}
    ab_by_norm_name_nat = {}

    fd_by_name_nat = {}
    fd_by_name = {}
    fd_by_id = {}

    nat_canon_cache = {}
    fd_nat_norm_cache = {}

    for p in players:
        if not isinstance(p, dict):
            continue

        raw_nat = p.get("Nationality", "")
        canon_nat = nat_canon_cache.get(raw_nat)
        if canon_nat is None:
            canon_nat = normalize_nationality(raw_nat)
            nat_canon_cache[raw_nat] = canon_nat

        fd_nat_norm = fd_nat_norm_cache.get(raw_nat)
        if fd_nat_norm is None:
            fd_nat_norm = _strip_trailing_all(normalize_search_text(canonicalize_country(raw_nat)))
            fd_nat_norm_cache[raw_nat] = fd_nat_norm

        # 1. This & That whitelist view (dict copy preserves canonical cache isolation)
        p_norm = dict(p)
        p_norm["Nationality"] = canon_nat
        raw_name = p_norm.get("Name", "")
        mv_raw = p_norm.get("MarketValue", 0)
        if raw_name not in tat_by_name or mv_raw > tat_by_name[raw_name].get("MarketValue", 0):
            tat_by_name[raw_name] = p_norm
        raw_pid = p_norm.get("player_id")
        if raw_pid is not None and raw_pid != "":
            tat_by_id[raw_pid] = p_norm
            tat_by_id[str(raw_pid)] = p_norm

        # 2. fetch_daily catalog index view
        if raw_pid is not None:
            fd_by_id[str(raw_pid)] = p
        fd_aliases = p.get("Aliases") or []
        fd_name_list = [raw_name] + list(fd_aliases)
        norm_search_by_raw = {}
        for nm in fd_name_list:
            ns = normalize_search_text(nm)
            norm_search_by_raw[nm] = ns
            nn = _strip_trailing_all(ns)
            if not nn:
                continue
            fd_by_name.setdefault(nn, []).append(p)
            if fd_nat_norm:
                fd_by_name_nat.setdefault((nn, fd_nat_norm), []).append(p)

        # 3. Anyone But whitelist lookup view
        clean_name = _clean_display_name(raw_name)
        if not clean_name:
            continue
        mv = float(mv_raw or 0)
        norm_pid = normalize_entity_id(raw_pid)
        rec = {
            "name": clean_name,
            "nationality": canon_nat,
            "position": p.get("Position", ""),
            "market_value": mv,
            "player_id": norm_pid,
        }
        if norm_pid is not None:
            pid_key = str(norm_pid)
            if pid_key not in ab_by_id or mv > ab_by_id[pid_key].get("market_value", 0.0):
                ab_by_id[pid_key] = rec
        if clean_name not in ab_players or mv > ab_players[clean_name].get("market_value", 0.0):
            ab_players[clean_name] = rec
        if canon_nat:
            ab_aliases = [clean_name] + list(p.get("Aliases") or p.get("aliases") or [])
            for alias in ab_aliases:
                ns = norm_search_by_raw.get(alias)
                if ns is None:
                    ns = normalize_search_text(alias)
                if not ns:
                    continue
                ab_key = (ns, canon_nat)
                existing = ab_by_norm_name_nat.get(ab_key)
                if existing is None or mv > existing.get("market_value", 0.0):
                    ab_by_norm_name_nat[ab_key] = rec

    indexes = {
        "tat": (tat_by_name, tat_by_id),
        "anyone_but": (ab_players, ab_by_id, ab_by_norm_name_nat),
        "fetch_daily": (fd_by_name_nat, fd_by_name, fd_by_id),
    }
    _evict_stale_path_entries(_CANONICAL_INDEX_CACHE, abs_path, key)
    _CANONICAL_INDEX_CACHE[key] = indexes
    return indexes


def clear_player_catalog_cache():
    """Clears all cached player catalog, career DB, JSON registry, and derived index entries."""
    _RAW_CACHE.clear()
    _CANONICAL_CACHE.clear()
    _SORTED_CANONICAL_CACHE.clear()
    _CANONICAL_INDEX_CACHE.clear()
    _CAREER_DB_CACHE.clear()
    _JSON_CACHE.clear()
    _DERIVED_STAT_CACHE.clear()

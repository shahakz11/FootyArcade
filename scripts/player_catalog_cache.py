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
  - load_unified_player_catalog_snapshot(path=None, alias_config=None, root_dir=None)
  - load_cached_player_pids_by_norm_name(path=None, alias_config=None, root_dir=None)
  - load_canonical_player_indexes(path=None, alias_config=None, root_dir=None)
  - load_cached_club_catalog_snapshot(path=None, alias_config=None, root_dir=None)
  - load_cached_club_catalog_index(path=None, alias_config=None, root_dir=None)
  - load_career_db_cached(path=None)
  - load_json_cached(path)
  - evict_json_cache_path(path)
  - load_cached_derived_stat_view(view_name, path, builder)
  - load_cached_verifier_club_indexes(path, builder=None)
  - load_cached_verifier_player_indexes(path=None, builder=None)
  - load_cached_player_resolver(path=None, alias_config=None, root_dir=None)
  - load_cached_shard_player_ids(shard_dir=None)
  - load_cached_career_club_index(base_dir=None)
  - load_merged_career_db_cached(base_dir=None, pkl_path=None)
  - merge_career_db_with_shared_club_index(career_db, base_dir=None)
  - load_cached_passport_career_club_index(base_dir=None, builder=None)
  - get_player_catalog_cache_key(path=None, alias_config=None, root_dir=None)
  - clear_player_catalog_cache()
"""

import gc
import json
import os
import pickle
import re
from types import MappingProxyType
import unicodedata

try:
    from scripts.alias_utils import (
        INVISIBLE_CHARS_RE,
        CanonicalPlayerResolver,
        _PAREN_ALL_SUFFIX_RE,
        _extract_group_player_ids,
        _has_non_ascii,
        _merge_aliases,
        canonicalize_country,
        filter_and_canonicalize_clubs,
        filter_and_canonicalize_players,
        get_club_alias_map,
        get_config_path,
        get_hidden_players,
        get_player_alias_groups,
        get_player_alias_map,
        get_player_id_alias_groups,
        is_numeric_entity_id,
        load_aliases_config,
        make_custom_player_id,
        normalize_entity_id,
        normalize_search_text,
        normalize_verifier_text,
    )
except ImportError:
    from alias_utils import (
        INVISIBLE_CHARS_RE,
        CanonicalPlayerResolver,
        _PAREN_ALL_SUFFIX_RE,
        _extract_group_player_ids,
        _has_non_ascii,
        _merge_aliases,
        canonicalize_country,
        filter_and_canonicalize_clubs,
        filter_and_canonicalize_players,
        get_club_alias_map,
        get_config_path,
        get_hidden_players,
        get_player_alias_groups,
        get_player_alias_map,
        get_player_id_alias_groups,
        is_numeric_entity_id,
        load_aliases_config,
        make_custom_player_id,
        normalize_entity_id,
        normalize_search_text,
        normalize_verifier_text,
    )

try:
    from scripts.nationality_utils import get_canonical_nationalities, normalize_nationality
except ImportError:
    from nationality_utils import get_canonical_nationalities, normalize_nationality


def _canonical_path(path):
    return os.path.realpath(path)


_DEFAULT_ROOT_DIR = _canonical_path(os.path.join(os.path.dirname(_canonical_path(__file__)), ".."))
_DEFAULT_ALL_PLAYERS_PATH = os.path.join(_DEFAULT_ROOT_DIR, "all_players.json")
_DEFAULT_ALL_CLUBS_PATH = os.path.join(_DEFAULT_ROOT_DIR, "all_clubs.json")
_DEFAULT_CAREER_DB_PATH = os.path.join(_DEFAULT_ROOT_DIR, ".player_career_db.pkl")
_DEFAULT_SHARD_DIR = os.path.join(_DEFAULT_ROOT_DIR, "games", "catalog", "players")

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
#   _PLAYER_RESOLVER_CACHE: (abs_path, mtime_ns, size, alias_config_key, abs_root_dir) -> CanonicalPlayerResolver
#   _SHARD_PLAYER_IDS_CACHE: (abs_shard_dir, sorted_file_stat_signature) -> frozenset of player_id strings
#   _CAREER_CLUB_INDEX_CACHE: (pkl_stat, hist_stat, stats_stat, alias_config_key) -> MappingProxyType of read-only three-source club indexes
#   _CAREER_SNAPSHOT_CACHE: (pkl_stat, hist_stat, stats_stat, alias_config_key) -> MappingProxyType of unified career snapshot
#   _MERGED_CAREER_DB_CACHE: (pkl_stat, hist_stat, stats_stat, all_players_stat, alias_config_key) -> merged 5-tuple
#   _PASSPORT_CAREER_CLUB_INDEX_CACHE: (pkl_stat, hist_stat, stats_stat, alias_config_key) -> (entity_to_clubs, club_alias_norm)
#   _PLAYER_CATALOG_SNAPSHOT_CACHE: (abs_path, mtime_ns, size, alias_config_key) -> MappingProxyType of unified player snapshot
#   _CLUB_CATALOG_SNAPSHOT_CACHE: (abs_clubs_path, mtime_ns, size, alias_config_key) -> MappingProxyType of unified club snapshot
_RAW_CACHE = {}
_CANONICAL_CACHE = {}
_SORTED_CANONICAL_CACHE = {}
_CANONICAL_INDEX_CACHE = {}
_CAREER_DB_CACHE = {}
_JSON_CACHE = {}
_DERIVED_STAT_CACHE = {}
_PLAYER_RESOLVER_CACHE = {}
_SHARD_PLAYER_IDS_CACHE = {}
_CAREER_CLUB_INDEX_CACHE = {}
_CAREER_SNAPSHOT_CACHE = {}
_MERGED_CAREER_DB_CACHE = {}
_PASSPORT_CAREER_CLUB_INDEX_CACHE = {}
_PLAYER_CATALOG_SNAPSHOT_CACHE = {}
_CLUB_CATALOG_SNAPSHOT_CACHE = {}


def _resolve_players_path(path=None):
    if path is None:
        return _DEFAULT_ALL_PLAYERS_PATH
    return _canonical_path(path)


def _resolve_clubs_path(path=None):
    if path is None:
        return _DEFAULT_ALL_CLUBS_PATH
    return _canonical_path(path)


def _resolve_career_db_path(path=None):
    if path is None:
        return _DEFAULT_CAREER_DB_PATH
    return _canonical_path(path)


def _file_stat_key(abs_path):
    st = os.stat(abs_path)
    return (abs_path, st.st_mtime_ns, st.st_size)


def _optional_file_stat_key(abs_path):
    try:
        st = os.stat(abs_path)
        return (abs_path, st.st_mtime_ns, st.st_size)
    except FileNotFoundError:
        return ("missing", abs_path)


def _stat_key_path(entry):
    if not isinstance(entry, tuple) or not entry:
        return None
    if entry[0] in ("file", "missing"):
        return entry[1] if len(entry) >= 2 else None
    if entry[0] == "inline":
        return None
    return entry[0]


def _key_path_signature(key):
    return tuple(_stat_key_path(entry) for entry in key)


def _composite_key_references_path(key, abs_path):
    return any(_stat_key_path(entry) == abs_path for entry in key)


def _evict_stale_stat_tuple_entries(cache, keep_key):
    target_paths = _key_path_signature(keep_key)
    stale_keys = [k for k in cache if k != keep_key and _key_path_signature(k) == target_paths]
    for k in stale_keys:
        del cache[k]


def _alias_config_key(alias_config=None, root_dir=None):
    if alias_config is not None:
        return ("inline", json.dumps(alias_config, sort_keys=True, ensure_ascii=False))
    cfg_path = _canonical_path(get_config_path(root_dir))
    try:
        st = os.stat(cfg_path)
        return ("file", cfg_path, st.st_mtime_ns, st.st_size)
    except FileNotFoundError:
        return ("missing", cfg_path)


def _evict_stale_path_entries(cache, abs_path, keep_key):
    stale_keys = [k for k in cache if k[0] == abs_path and k != keep_key]
    for k in stale_keys:
        del cache[k]


def _evict_path_or_config_entries(cache, abs_path):
    stale_keys = [
        k for k in cache if k[0] == abs_path or (len(k) >= 4 and _stat_key_path(k[3]) == abs_path)
    ]
    for k in stale_keys:
        del cache[k]


def _normalize_homonym_name_key(name):
    """Normalizes a player name for homonym detection (accent-insensitive, case-folded)."""
    s = name if type(name) is str else str(name or "")
    if not s:
        return ""
    if s.isascii():
        return " ".join(s.lower().split())
    cleaned = "".join(ch for ch in s if unicodedata.category(ch) != "Cf")
    decomposed = unicodedata.normalize("NFKD", cleaned)
    ascii_only = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    return " ".join(ascii_only.lower().split())


def _clean_display_name(name):
    if not name or not isinstance(name, str):
        return ""
    if name.isascii():
        return name.strip()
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
    abs_path = _canonical_path(path)
    key = _file_stat_key(abs_path)
    cached = _JSON_CACHE.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    with open(abs_path, encoding="utf-8") as f:
        data = json.load(f)

    _evict_stale_path_entries(_JSON_CACHE, abs_path, key)
    _JSON_CACHE[key] = data
    return data


def evict_json_cache_path(path):
    """Evicts any cached JSON and derived entries for `path` (useful immediately after atomic writes)."""
    abs_path = _canonical_path(path)
    _evict_stale_path_entries(_JSON_CACHE, abs_path, None)
    _evict_stale_path_entries(_RAW_CACHE, abs_path, None)
    _evict_path_or_config_entries(_CANONICAL_CACHE, abs_path)
    _evict_path_or_config_entries(_SORTED_CANONICAL_CACHE, abs_path)
    _evict_path_or_config_entries(_CANONICAL_INDEX_CACHE, abs_path)
    _evict_path_or_config_entries(_PLAYER_CATALOG_SNAPSHOT_CACHE, abs_path)
    _evict_path_or_config_entries(_CLUB_CATALOG_SNAPSHOT_CACHE, abs_path)
    _evict_path_or_config_entries(_PLAYER_RESOLVER_CACHE, abs_path)
    for view_cache in _DERIVED_STAT_CACHE.values():
        _evict_stale_path_entries(view_cache, abs_path, None)
    stale_career_club_keys = [
        k for k in _CAREER_CLUB_INDEX_CACHE if _composite_key_references_path(k, abs_path)
    ]
    for k in stale_career_club_keys:
        del _CAREER_CLUB_INDEX_CACHE[k]
    stale_career_snapshot_keys = [
        k for k in _CAREER_SNAPSHOT_CACHE if _composite_key_references_path(k, abs_path)
    ]
    for k in stale_career_snapshot_keys:
        del _CAREER_SNAPSHOT_CACHE[k]
    stale_merged_db_keys = [
        k for k in _MERGED_CAREER_DB_CACHE if _composite_key_references_path(k, abs_path)
    ]
    for k in stale_merged_db_keys:
        del _MERGED_CAREER_DB_CACHE[k]
    stale_passport_keys = [
        k for k in _PASSPORT_CAREER_CLUB_INDEX_CACHE if _composite_key_references_path(k, abs_path)
    ]
    for k in stale_passport_keys:
        del _PASSPORT_CAREER_CLUB_INDEX_CACHE[k]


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
    abs_path = _canonical_path(path)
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

    with open(abs_path, encoding="utf-8") as f:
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


def _build_canonical_indexes_from_sorted(players):
    """Builds the `(tat, anyone_but, fetch_daily)` index views from a sorted canonical player sequence."""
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
            canon_nat = normalize_nationality(raw_nat) if raw_nat else ""
            nat_canon_cache[raw_nat] = canon_nat

        fd_nat_norm = fd_nat_norm_cache.get(raw_nat)
        if fd_nat_norm is None:
            fd_nat_norm = (
                _strip_trailing_all(normalize_search_text(canonicalize_country(raw_nat)))
                if raw_nat
                else ""
            )
            fd_nat_norm_cache[raw_nat] = fd_nat_norm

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

    return {
        "tat": (tat_by_name, tat_by_id),
        "anyone_but": (ab_players, ab_by_id, ab_by_norm_name_nat),
        "fetch_daily": (fd_by_name_nat, fd_by_name, fd_by_id),
    }


def _build_unified_player_catalog_snapshot(raw_players, cfg):
    """
    Builds all shared player lookup views in a single pass over `raw_players`:
      - `verifier_player_indexes`: immutable PuzzleVerifier bundle
      - `pids_by_norm_name`: immutable MappingProxyType[str, frozenset[str]] for More-or-Less homonyms
      - `resolver_preindexed`: pre-indexed maps for CanonicalPlayerResolver
      - `canonical_players` / `sorted_canonical_players` / `canonical_indexes` (tat, anyone_but, fetch_daily)
    """
    # 1. Verifier player index accumulators
    player_ids_in_all = set()
    player_ids = set()
    players_by_id = {}
    nationality_set = set()
    player_nationalities_by_norm = {}
    player_exact_names = set()
    player_exact_nationalities = {}
    player_set = set()
    pid_to_nationality = {}
    homonyms_by_norm_nat = {}
    raw_nationalities = set()

    # 2. More-or-Less homonym accumulator
    pids_by_norm_name = {}

    # 3. CanonicalPlayerResolver pre-indexed accumulators
    res_id_to_name = {}
    res_id_to_record = {}
    res_exact_name_to_records = {}
    res_norm_name_to_records = {}
    res_alias_to_records = {}
    res_id_to_norm_aliases = {}
    res_config_alias_map = {}
    res_config_group_norms = {}
    res_config_id_group_norms = {}

    for group in (cfg or {}).get("players", {}).get("groups", []):
        dn = INVISIBLE_CHARS_RE.sub("", str(group.get("display_name") or "")).strip()
        if not dn:
            continue
        members = [dn] + [
            INVISIBLE_CHARS_RE.sub("", str(a or "")).strip()
            for a in (group.get("aliases") or [])
            if str(a or "").strip()
        ]
        norm_members = {normalize_search_text(m) for m in members if normalize_search_text(m)}
        scoped_ids = _extract_group_player_ids(group)
        if scoped_ids:
            for spid in scoped_ids:
                res_config_id_group_norms.setdefault(spid, set()).update(norm_members)
                res_id_to_norm_aliases.setdefault(spid, set()).update(norm_members)
        else:
            for nm in norm_members:
                res_config_alias_map[nm] = dn
                res_config_group_norms.setdefault(nm, set()).update(norm_members)

    # 4. Canonical players + canonical indexes (tat, anyone_but, fetch_daily) accumulators
    alias_map = get_player_alias_map(cfg)
    player_groups = get_player_alias_groups(cfg)
    player_id_groups = get_player_id_alias_groups(cfg)
    hidden_players = get_hidden_players(cfg)
    hidden_lower = {h.lower() for h in hidden_players}

    canon_result = []
    seen_by_id = {}
    seen_by_name_nat = {}
    seen_custom_by_name_nat = {}
    seen_str = set()
    seen_names = set()
    seen_real_names = set()
    had_canonical_merges = False

    tat_by_name = {}
    tat_by_id = {}
    ab_players = {}
    ab_by_id = {}
    ab_by_norm_name_nat = {}
    fd_by_name_nat = {}
    fd_by_name = {}
    fd_by_id = {}

    nat_norm_cache = {}
    canon_nat_cache = {}
    fd_nat_norm_cache = {}

    def _index_canonical_record(c_item, canon_nat_val, fd_nat_norm_val, pre_norm_name=None):
        p_norm = c_item.copy()
        p_norm["Nationality"] = canon_nat_val
        c_name = p_norm.get("Name", "")
        mv_raw = p_norm.get("MarketValue", 0)
        prev_tat = tat_by_name.get(c_name)
        if prev_tat is None or mv_raw > prev_tat.get("MarketValue", 0):
            tat_by_name[c_name] = p_norm
        c_pid = p_norm.get("player_id")
        if c_pid is not None and c_pid != "":
            tat_by_id[c_pid] = p_norm
            c_pid_str = str(c_pid)
            tat_by_id[c_pid_str] = p_norm
            fd_by_id[c_pid_str] = c_item
        elif c_pid is not None:
            fd_by_id[str(c_pid)] = c_item

        c_aliases = c_item.get("Aliases")
        norm_search_by_raw = None

        ns_primary = pre_norm_name if pre_norm_name is not None else normalize_search_text(c_name)
        nn_primary = _strip_trailing_all(ns_primary)
        if nn_primary:
            fd_lst = fd_by_name.get(nn_primary)
            if fd_lst is None:
                fd_by_name[nn_primary] = [c_item]
            else:
                fd_lst.append(c_item)
            if fd_nat_norm_val:
                fdk = (nn_primary, fd_nat_norm_val)
                fdn_lst = fd_by_name_nat.get(fdk)
                if fdn_lst is None:
                    fd_by_name_nat[fdk] = [c_item]
                else:
                    fdn_lst.append(c_item)

        if c_aliases:
            norm_search_by_raw = {c_name: ns_primary}
            for nm in c_aliases:
                ns = normalize_search_text(nm)
                norm_search_by_raw[nm] = ns
                nn = _strip_trailing_all(ns)
                if not nn:
                    continue
                fd_lst = fd_by_name.get(nn)
                if fd_lst is None:
                    fd_by_name[nn] = [c_item]
                else:
                    fd_lst.append(c_item)
                if fd_nat_norm_val:
                    fdk = (nn, fd_nat_norm_val)
                    fdn_lst = fd_by_name_nat.get(fdk)
                    if fdn_lst is None:
                        fd_by_name_nat[fdk] = [c_item]
                    else:
                        fdn_lst.append(c_item)

        clean_name = (
            c_name.strip()
            if (type(c_name) is str and c_name.isascii())
            else _clean_display_name(c_name)
        )
        if not clean_name:
            return
        mv = float(mv_raw or 0)
        raw_pmv = c_item.get("peak_market_value")
        try:
            pmv = float(raw_pmv) if raw_pmv is not None else 0.0
        except (TypeError, ValueError):
            pmv = 0.0
        norm_c_pid = c_pid if (type(c_pid) is int and c_pid > 0) else normalize_entity_id(c_pid)
        rec = {
            "name": clean_name,
            "nationality": canon_nat_val,
            "position": c_item.get("Position", ""),
            "market_value": mv,
            "peak_market_value": pmv,
            "player_id": norm_c_pid,
        }
        if norm_c_pid is not None:
            pid_k = str(norm_c_pid)
            prev_ab_id = ab_by_id.get(pid_k)
            if prev_ab_id is None or mv > prev_ab_id["market_value"]:
                ab_by_id[pid_k] = rec
        prev_ab_p = ab_players.get(clean_name)
        if prev_ab_p is None or mv > prev_ab_p["market_value"]:
            ab_players[clean_name] = rec
        if canon_nat_val:
            ns_clean = (
                ns_primary
                if clean_name == c_name
                else (
                    norm_search_by_raw.get(clean_name)
                    if norm_search_by_raw is not None
                    else normalize_search_text(clean_name)
                )
            )
            if ns_clean is None:
                ns_clean = normalize_search_text(clean_name)
            if ns_clean:
                ab_key = (ns_clean, canon_nat_val)
                existing_ab = ab_by_norm_name_nat.get(ab_key)
                if (
                    existing_ab is None
                    or mv > existing_ab["market_value"]
                    or (
                        mv == existing_ab["market_value"]
                        and (clean_name.lower(), clean_name)
                        < (existing_ab["name"].lower(), existing_ab["name"])
                    )
                ):
                    ab_by_norm_name_nat[ab_key] = rec
            ab_extra_aliases = c_aliases or c_item.get("aliases")
            if ab_extra_aliases:
                for alias in ab_extra_aliases:
                    ns = norm_search_by_raw.get(alias) if norm_search_by_raw is not None else None
                    if ns is None:
                        ns = normalize_search_text(alias)
                    if not ns:
                        continue
                    ab_key = (ns, canon_nat_val)
                    existing_ab = ab_by_norm_name_nat.get(ab_key)
                    if (
                        existing_ab is None
                        or mv > existing_ab["market_value"]
                        or (
                            mv == existing_ab["market_value"]
                            and (clean_name.lower(), clean_name)
                            < (existing_ab["name"].lower(), existing_ab["name"])
                        )
                    ):
                        ab_by_norm_name_nat[ab_key] = rec

    gc_was_enabled = gc.isenabled()
    if gc_was_enabled:
        gc.disable()
    try:
        for p in raw_players or ():
            if isinstance(p, str):
                player_set.add(normalize_verifier_text(p))
                c_str = p.strip()
                if c_str:
                    canonical_str = alias_map.get(c_str, c_str)
                    if canonical_str.lower() not in hidden_lower:
                        c_norm = normalize_search_text(canonical_str)
                        if c_norm not in seen_str:
                            seen_str.add(c_norm)
                            seen_names.add(c_norm)
                            canon_result.append(canonical_str)
                continue
            if not isinstance(p, dict):
                canon_result.append(p)
                continue

            raw_pid = p.get("player_id")
            pid_stripped = ""
            norm_pid = None
            if raw_pid is not None:
                pid_str = str(raw_pid)
                player_ids_in_all.add(pid_str)
                pid_stripped = pid_str.strip()
                if pid_stripped:
                    player_ids.add(pid_stripped)
                    players_by_id[pid_stripped] = p
                if type(raw_pid) is int and raw_pid > 0:
                    norm_pid = raw_pid
                else:
                    norm_pid = normalize_entity_id(raw_pid)

            raw_name = p.get("Name") or ""
            is_ascii_name = type(raw_name) is str and raw_name.isascii()
            pname = raw_name.strip()
            if pname:
                player_exact_names.add(pname)
            if raw_name:
                if is_ascii_name:
                    p_name_norm = pname.lower()
                else:
                    p_name_norm = normalize_verifier_text(raw_name)
                player_set.add(p_name_norm)
            else:
                p_name_norm = ""

            # More-or-Less homonym map (Name or name, non-bool player_id)
            if raw_pid is not None and not isinstance(raw_pid, bool) and pid_stripped:
                if raw_name:
                    if (
                        is_ascii_name
                        and "  " not in p_name_norm
                        and "\t" not in p_name_norm
                        and "\n" not in p_name_norm
                    ):
                        nk = p_name_norm
                    else:
                        nk = _normalize_homonym_name_key(raw_name)
                else:
                    alt_mol_name = p.get("name") or ""
                    nk = _normalize_homonym_name_key(alt_mol_name) if alt_mol_name else ""
                if nk:
                    mol_bucket = pids_by_norm_name.get(nk)
                    if mol_bucket is None:
                        pids_by_norm_name[nk] = {pid_stripped}
                    else:
                        mol_bucket.add(pid_stripped)

            # Nationality (computed once per unique raw nationality)
            raw_nat = p.get("Nationality")
            if raw_nat:
                raw_nationalities.add(raw_nat)
                norm_nat = nat_norm_cache.get(raw_nat)
                if norm_nat is None:
                    norm_nat = normalize_verifier_text(raw_nat)
                    nat_norm_cache[raw_nat] = norm_nat
                nationality_set.add(norm_nat)

            p_nat = (raw_nat or "").strip()
            canon_nat = ""
            if p_nat:
                canon_nat = canon_nat_cache.get(p_nat)
                if canon_nat is None:
                    canon_nat = normalize_nationality(p_nat)
                    canon_nat_cache[p_nat] = canon_nat
                if p_name_norm:
                    pn_bucket = player_nationalities_by_norm.get(p_name_norm)
                    if pn_bucket is None:
                        player_nationalities_by_norm[p_name_norm] = {canon_nat}
                    else:
                        pn_bucket.add(canon_nat)
                if pname and canon_nat:
                    pe_bucket = player_exact_nationalities.get(pname)
                    if pe_bucket is None:
                        player_exact_nationalities[pname] = {canon_nat}
                    else:
                        pe_bucket.add(canon_nat)

            # Search-normalized name (computed once, reused across verifier homonyms, resolver, canonical)
            res_name = (
                pname
                if (pname and pname.isascii())
                else INVISIBLE_CHARS_RE.sub("", str(raw_name)).strip()
            )
            norm_pname = normalize_search_text(pname) if pname else ""
            if res_name == pname:
                res_norm_name = norm_pname
            else:
                res_norm_name = normalize_search_text(res_name) if res_name else ""

            if p_nat and raw_pid is not None and canon_nat:
                pid_to_nationality[pid_stripped] = canon_nat
                if norm_pid is not None:
                    norm_pid_key = str(norm_pid)
                    if norm_pid_key != pid_stripped:
                        pid_to_nationality[norm_pid_key] = canon_nat
                    if pname:
                        hk = (norm_pname, canon_nat)
                        h_bucket = homonyms_by_norm_nat.get(hk)
                        if h_bucket is None:
                            homonyms_by_norm_nat[hk] = {norm_pid_key}
                        else:
                            h_bucket.add(norm_pid_key)

            # Aliases for verifier
            aliases_v = p.get("Aliases") or p.get("aliases")
            if aliases_v:
                for alias in aliases_v:
                    if not alias:
                        continue
                    alias_norm = (
                        alias.lower().strip()
                        if (type(alias) is str and alias.isascii())
                        else normalize_verifier_text(alias)
                    )
                    if raw_name:
                        player_set.add(alias_norm)
                    if p_nat and alias_norm:
                        pn_bucket = player_nationalities_by_norm.get(alias_norm)
                        if pn_bucket is None:
                            player_nationalities_by_norm[alias_norm] = {canon_nat}
                        else:
                            pn_bucket.add(canon_nat)

            # CanonicalPlayerResolver indexing
            if res_name:
                res_pid_key = str(norm_pid) if norm_pid is not None else None
                if res_pid_key is not None and res_pid_key not in res_id_to_name:
                    res_id_to_name[res_pid_key] = res_name
                    res_id_to_record[res_pid_key] = p

                exact_lst = res_exact_name_to_records.get(res_name)
                if exact_lst is None:
                    res_exact_name_to_records[res_name] = [p]
                else:
                    exact_lst.append(p)

                if res_norm_name:
                    norm_lst = res_norm_name_to_records.get(res_norm_name)
                    if norm_lst is None:
                        res_norm_name_to_records[res_norm_name] = [p]
                    else:
                        norm_lst.append(p)

                norm_tokens = {res_norm_name} if res_norm_name else set()
                seen_alias_norms = set()
                res_aliases = p.get("Aliases")
                if res_aliases:
                    for alias in res_aliases:
                        a_str = alias if type(alias) is str else str(alias or "")
                        a_clean = (
                            a_str.strip()
                            if a_str.isascii()
                            else INVISIBLE_CHARS_RE.sub("", a_str).strip()
                        )
                        a_norm = normalize_search_text(a_clean)
                        if a_norm:
                            norm_tokens.add(a_norm)
                            if a_norm not in seen_alias_norms:
                                seen_alias_norms.add(a_norm)
                                a_lst = res_alias_to_records.get(a_norm)
                                if a_lst is None:
                                    res_alias_to_records[a_norm] = [p]
                                else:
                                    a_lst.append(p)

                if res_norm_name and res_norm_name in res_config_group_norms:
                    for cfg_norm in res_config_group_norms[res_norm_name]:
                        norm_tokens.add(cfg_norm)
                        if cfg_norm != res_norm_name and cfg_norm not in seen_alias_norms:
                            seen_alias_norms.add(cfg_norm)
                            res_alias_to_records.setdefault(cfg_norm, []).append(p)

                if res_pid_key is not None and res_pid_key in res_config_id_group_norms:
                    for cfg_norm in res_config_id_group_norms[res_pid_key]:
                        norm_tokens.add(cfg_norm)
                        if cfg_norm != res_norm_name and cfg_norm not in seen_alias_norms:
                            seen_alias_norms.add(cfg_norm)
                            res_alias_to_records.setdefault(cfg_norm, []).append(p)

                if res_pid_key is not None:
                    id_na_bucket = res_id_to_norm_aliases.get(res_pid_key)
                    if id_na_bucket is None:
                        res_id_to_norm_aliases[res_pid_key] = norm_tokens
                    else:
                        id_na_bucket.update(norm_tokens)

            # Canonical player list + canonical indexes
            c_raw_name = pname if pname else (p.get("name") or p.get("player_name") or "").strip()
            if not c_raw_name:
                continue
            c_pid = norm_pid if raw_pid is not None else normalize_entity_id(p.get("id"))
            pid_is_num = (type(c_pid) is int and c_pid > 0) or is_numeric_entity_id(c_pid)
            mapped_name = alias_map.get(c_raw_name, c_raw_name)
            mapped_is_all = "(" in mapped_name and bool(_PAREN_ALL_SUFFIX_RE.search(mapped_name))

            if c_pid is not None and mapped_is_all:
                canonical = c_raw_name
                is_all_wildcard = False
            else:
                canonical = mapped_name
                is_all_wildcard = mapped_is_all

            if hidden_lower and (
                canonical.lower() in hidden_lower or c_raw_name.lower() in hidden_lower
            ):
                continue

            if is_all_wildcard:
                c_canon_nat = ""
                raw_pos = ""
                role_bucket = ""
            else:
                if raw_nat is not None:
                    c_canon_nat = canon_nat
                else:
                    alt_nat = (p.get("nationality") or "").strip()
                    if alt_nat:
                        c_canon_nat = canon_nat_cache.get(alt_nat)
                        if c_canon_nat is None:
                            c_canon_nat = normalize_nationality(alt_nat)
                            canon_nat_cache[alt_nat] = c_canon_nat
                    else:
                        c_canon_nat = ""
                raw_pos = (p.get("Position") or p.get("position") or "").strip()
                role_bucket = "gk" if raw_pos.lower() == "goalkeeper" else "outfield"

            try:
                val = float(p.get("MarketValue") or p.get("market_value") or 0)
            except (TypeError, ValueError):
                val = 0.0

            c_norm_name = norm_pname if canonical == pname else normalize_search_text(canonical)
            name_nat_key = (c_norm_name, c_canon_nat.lower(), role_bucket)

            target_idx = None
            if pid_is_num:
                c_pid_str = str(c_pid)
                if c_pid_str in seen_by_id:
                    target_idx = seen_by_id[c_pid_str]
                elif name_nat_key in seen_custom_by_name_nat:
                    target_idx = seen_custom_by_name_nat[name_nat_key]
            else:
                if name_nat_key in seen_by_name_nat:
                    target_idx = seen_by_name_nat[name_nat_key]

            incoming_aliases = list(aliases_v) if aliases_v else []
            if not (c_pid is not None and mapped_is_all):
                if canonical in player_groups:
                    incoming_aliases.extend(player_groups[canonical])
                if c_pid is not None and str(c_pid) in player_id_groups:
                    incoming_aliases.extend(player_id_groups[str(c_pid)])

            if target_idx is None:
                c_item = dict(p)
                if "Name" in c_item:
                    c_item["Name"] = canonical
                elif "name" in c_item:
                    c_item["name"] = canonical
                elif "player_name" in c_item:
                    c_item["player_name"] = canonical

                if is_all_wildcard:
                    if "Nationality" in c_item:
                        c_item["Nationality"] = ""
                    if "nationality" in c_item:
                        c_item["nationality"] = ""
                    if "Position" in c_item:
                        c_item["Position"] = ""
                    if "position" in c_item:
                        c_item["position"] = ""
                else:
                    if "Nationality" in c_item or c_canon_nat:
                        c_item["Nationality"] = c_canon_nat
                    if "nationality" in c_item:
                        c_item["nationality"] = c_canon_nat

                assigned_pid = (
                    c_pid
                    if c_pid is not None
                    else make_custom_player_id(canonical, c_canon_nat, raw_pos)
                )
                c_item["player_id"] = assigned_pid

                if incoming_aliases:
                    merged_aliases = _merge_aliases([], incoming_aliases, canonical)
                    if merged_aliases:
                        c_item["Aliases"] = merged_aliases

                idx = len(canon_result)
                if pid_is_num:
                    seen_by_id[str(c_pid)] = idx
                else:
                    seen_custom_by_name_nat[name_nat_key] = idx
                if name_nat_key not in seen_by_name_nat:
                    seen_by_name_nat[name_nat_key] = idx
                seen_names.add(c_norm_name)
                if not is_all_wildcard and c_pid is not None:
                    seen_real_names.add(c_norm_name)
                canon_result.append(c_item)

                if not had_canonical_merges:
                    fd_nat_norm_val = fd_nat_norm_cache.get(c_canon_nat)
                    if fd_nat_norm_val is None:
                        fd_nat_norm_val = (
                            _strip_trailing_all(normalize_search_text(c_canon_nat))
                            if c_canon_nat
                            else ""
                        )
                        fd_nat_norm_cache[c_canon_nat] = fd_nat_norm_val
                    _index_canonical_record(
                        c_item,
                        c_canon_nat,
                        fd_nat_norm_val,
                        pre_norm_name=c_norm_name if "Name" in c_item else None,
                    )
            else:
                had_canonical_merges = True
                existing = canon_result[target_idx]
                existing_pid_is_num = is_numeric_entity_id(existing.get("player_id"))
                try:
                    existing_val = float(
                        existing.get("MarketValue") or existing.get("market_value") or 0
                    )
                except (TypeError, ValueError):
                    existing_val = 0.0

                existing_name = (
                    existing.get("Name")
                    or existing.get("name")
                    or existing.get("player_name")
                    or ""
                ).strip()
                existing_pos = (existing.get("Position") or existing.get("position") or "").strip()

                if pid_is_num and not existing_pid_is_num:
                    existing["player_id"] = c_pid
                    seen_by_id[str(c_pid)] = target_idx
                    seen_custom_by_name_nat.pop(name_nat_key, None)
                    seen_by_name_nat[name_nat_key] = target_idx
                    if not is_all_wildcard:
                        seen_real_names.add(c_norm_name)
                    if raw_pos and raw_pos.lower() != "player":
                        if "Position" in existing or "Position" in p:
                            existing["Position"] = raw_pos
                        elif "position" in existing:
                            existing["position"] = raw_pos

                if val > existing_val:
                    if "MarketValue" in existing or "MarketValue" in p:
                        existing["MarketValue"] = p.get("MarketValue", p.get("market_value", val))
                    elif "market_value" in existing:
                        existing["market_value"] = p.get("market_value", val)
                    if (
                        (pid_is_num or not existing_pid_is_num)
                        and raw_pos
                        and raw_pos.lower() != "player"
                    ):
                        if "Position" in existing or "Position" in p:
                            existing["Position"] = raw_pos
                        elif "position" in existing:
                            existing["position"] = raw_pos
                elif (
                    (not existing_pos or existing_pos.lower() == "player")
                    and raw_pos
                    and raw_pos.lower() != "player"
                ):
                    if "Position" in existing or "Position" in p:
                        existing["Position"] = raw_pos
                    elif "position" in existing:
                        existing["position"] = raw_pos

                best_name = existing_name
                if _has_non_ascii(canonical) and not _has_non_ascii(existing_name):
                    best_name = canonical
                    if "Name" in existing:
                        existing["Name"] = best_name
                    elif "name" in existing:
                        existing["name"] = best_name
                    elif "player_name" in existing:
                        existing["player_name"] = best_name

                if p.get("Disambiguator") and not existing.get("Disambiguator"):
                    existing["Disambiguator"] = p["Disambiguator"]

                p_pmv = p.get("peak_market_value")
                if p_pmv is not None:
                    ex_pmv = existing.get("peak_market_value")
                    try:
                        if ex_pmv is None or float(p_pmv) > float(ex_pmv):
                            existing["peak_market_value"] = p_pmv
                    except (TypeError, ValueError):
                        if ex_pmv is None:
                            existing["peak_market_value"] = p_pmv

                merged_aliases = _merge_aliases(
                    existing.get("Aliases") or existing.get("aliases") or [],
                    incoming_aliases,
                    best_name,
                )
                if merged_aliases:
                    existing["Aliases"] = merged_aliases

        # Configured non-wildcard player groups not already present
        for g in (cfg or {}).get("players", {}).get("groups", []):
            d_name = g.get("display_name", "").strip()
            if not d_name or d_name.lower() in hidden_lower:
                continue
            is_all_group = bool(_PAREN_ALL_SUFFIX_RE.search(d_name))
            base_name = _PAREN_ALL_SUFFIX_RE.sub("", d_name).strip()
            d_norm = normalize_search_text(base_name if is_all_group else d_name)
            if is_all_group and d_norm in seen_real_names:
                continue
            if d_norm not in seen_names:
                seen_names.add(d_norm)
                g_item = {
                    "player_id": make_custom_player_id(d_name),
                    "Name": d_name,
                    "Nationality": "",
                    "Position": "",
                    "MarketValue": 0,
                    "peak_market_value": None,
                    "Aliases": g.get("aliases", []),
                }
                canon_result.append(g_item)
                if not had_canonical_merges:
                    _index_canonical_record(g_item, "", "")

        # Sort multi-element resolver buckets
        def _rec_sort_key(r):
            try:
                mv = float(r.get("MarketValue") or 0.0)
            except Exception:
                mv = 0.0
            rpid = normalize_entity_id(r.get("player_id"))
            return (mv, 1 if is_numeric_entity_id(rpid) else 0, str(rpid or ""))

        for bucket in (
            res_exact_name_to_records,
            res_norm_name_to_records,
            res_alias_to_records,
        ):
            for lst in bucket.values():
                if len(lst) > 1:
                    lst.sort(key=_rec_sort_key, reverse=True)

        canonical_tuple = tuple(canon_result)
        sorted_canonical_tuple = tuple(sorted(canonical_tuple, key=_sorted_player_key))

        if had_canonical_merges:
            canonical_indexes = _build_canonical_indexes_from_sorted(sorted_canonical_tuple)
        else:
            for lst in fd_by_name.values():
                if len(lst) > 1:
                    lst.sort(key=_sorted_player_key)
            for lst in fd_by_name_nat.values():
                if len(lst) > 1:
                    lst.sort(key=_sorted_player_key)
            canonical_indexes = {
                "tat": (tat_by_name, tat_by_id),
                "anyone_but": (ab_players, ab_by_id, ab_by_norm_name_nat),
                "fetch_daily": (fd_by_name_nat, fd_by_name, fd_by_id),
            }

        verifier_player_indexes = MappingProxyType(
            {
                "player_ids_in_all": frozenset(player_ids_in_all),
                "_player_ids": frozenset(player_ids),
                "players_by_id": MappingProxyType(players_by_id),
                "nationality_set": frozenset(nationality_set),
                "_player_nationalities_by_norm": MappingProxyType(
                    {k: frozenset(v) for k, v in player_nationalities_by_norm.items()}
                ),
                "player_exact_names": frozenset(player_exact_names),
                "player_exact_nationalities": MappingProxyType(
                    {k: frozenset(v) for k, v in player_exact_nationalities.items()}
                ),
                "player_set": frozenset(player_set),
                "pid_to_nationality": MappingProxyType(pid_to_nationality),
                "homonyms_by_norm_nat": MappingProxyType(
                    {k: frozenset(v) for k, v in homonyms_by_norm_nat.items()}
                ),
                "raw_nationalities": frozenset(raw_nationalities),
            }
        )
        pids_by_norm_name_ro = MappingProxyType(
            {k: frozenset(v) for k, v in pids_by_norm_name.items()}
        )
        resolver_preindexed = MappingProxyType(
            {
                "id_to_name": res_id_to_name,
                "id_to_record": res_id_to_record,
                "exact_name_to_records": res_exact_name_to_records,
                "norm_name_to_records": res_norm_name_to_records,
                "alias_to_records": res_alias_to_records,
                "id_to_norm_aliases": res_id_to_norm_aliases,
                "config_alias_map": res_config_alias_map,
                "config_group_norms": res_config_group_norms,
                "config_id_group_norms": res_config_id_group_norms,
            }
        )
    finally:
        if gc_was_enabled:
            gc.enable()

    return MappingProxyType(
        {
            "verifier_player_indexes": verifier_player_indexes,
            "pids_by_norm_name": pids_by_norm_name_ro,
            "resolver_preindexed": resolver_preindexed,
            "canonical_players": canonical_tuple,
            "sorted_canonical_players": sorted_canonical_tuple,
            "canonical_indexes": canonical_indexes,
        }
    )


def load_unified_player_catalog_snapshot(path=None, alias_config=None, root_dir=None):
    """
    Loads and caches the unified single-pass player catalog snapshot keyed by
    `(abs_path, mtime_ns, size, alias_config_key)`.
    """
    abs_path = _resolve_players_path(path)
    key = get_player_catalog_cache_key(path=abs_path, alias_config=alias_config, root_dir=root_dir)
    cached = _PLAYER_CATALOG_SNAPSHOT_CACHE.get(key)
    if cached is not None:
        return cached

    raw_players = load_raw_all_players(abs_path)
    cfg = alias_config if alias_config is not None else load_aliases_config(root_dir)
    snapshot = _build_unified_player_catalog_snapshot(raw_players, cfg)

    _evict_stale_path_entries(_PLAYER_CATALOG_SNAPSHOT_CACHE, abs_path, key)
    _PLAYER_CATALOG_SNAPSHOT_CACHE[key] = snapshot

    if key not in _CANONICAL_CACHE:
        _evict_stale_path_entries(_CANONICAL_CACHE, abs_path, key)
        _CANONICAL_CACHE[key] = snapshot["canonical_players"]
    if key not in _SORTED_CANONICAL_CACHE:
        _evict_stale_path_entries(_SORTED_CANONICAL_CACHE, abs_path, key)
        _SORTED_CANONICAL_CACHE[key] = snapshot["sorted_canonical_players"]

    return snapshot


def _find_cached_player_snapshot_by_stat(abs_path):
    stat_key = _file_stat_key(abs_path)
    for k, snap in _PLAYER_CATALOG_SNAPSHOT_CACHE.items():
        if k[:3] == stat_key:
            return snap
    return None


def _build_player_pids_by_norm_name(raw_players):
    """
    Lightweight single-pass builder for More-or-Less homonym detection.
    Returns a read-only MappingProxyType[str, frozenset[str]] using the exact
    player_id, Name, and name rules from `_build_unified_player_catalog_snapshot`.
    """
    pids_by_norm_name = {}
    for p in raw_players or ():
        if not isinstance(p, dict):
            continue

        raw_pid = p.get("player_id")
        if raw_pid is None or isinstance(raw_pid, bool):
            continue
        pid_stripped = str(raw_pid).strip()
        if not pid_stripped:
            continue

        raw_name = p.get("Name") or ""
        if raw_name:
            if type(raw_name) is str and raw_name.isascii():
                p_name_norm = raw_name.strip().lower()
                if "  " not in p_name_norm and "\t" not in p_name_norm and "\n" not in p_name_norm:
                    nk = p_name_norm
                else:
                    nk = _normalize_homonym_name_key(raw_name)
            else:
                nk = _normalize_homonym_name_key(raw_name)
        else:
            alt_mol_name = p.get("name") or ""
            nk = _normalize_homonym_name_key(alt_mol_name) if alt_mol_name else ""

        if nk:
            mol_bucket = pids_by_norm_name.get(nk)
            if mol_bucket is None:
                pids_by_norm_name[nk] = {pid_stripped}
            else:
                mol_bucket.add(pid_stripped)

    return MappingProxyType({k: frozenset(v) for k, v in pids_by_norm_name.items()})


def load_cached_player_pids_by_norm_name(path=None, alias_config=None, root_dir=None):
    """
    Returns a cached read-only mapping of accent-folded normalized player name ->
    frozenset of distinct player_id strings.

    Reuses a warm unified player catalog snapshot when present for the same file
    stat key; on a cold miss, builds and caches only the lightweight
    `pids_by_norm_name` projection from `load_raw_all_players`.
    """
    abs_path = _resolve_players_path(path)
    existing = _find_cached_player_snapshot_by_stat(abs_path)
    if existing is not None:
        return existing["pids_by_norm_name"]
    return load_cached_derived_stat_view(
        "pids_by_norm_name",
        abs_path,
        lambda p: _build_player_pids_by_norm_name(load_raw_all_players(p)),
    )


def load_canonical_player_indexes(path=None, alias_config=None, root_dir=None):
    """
    Derives and caches all shared full-catalog player lookup views from the unified
    single-pass player catalog snapshot, keyed by `get_player_catalog_cache_key()`.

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

    snapshot = load_unified_player_catalog_snapshot(
        path=abs_path,
        alias_config=alias_config,
        root_dir=root_dir,
    )
    # O(1) cache hit; keeps load_sorted_canonical_all_players populated and observable
    load_sorted_canonical_all_players(
        path=abs_path,
        alias_config=alias_config,
        root_dir=root_dir,
    )
    indexes = snapshot["canonical_indexes"]
    _evict_stale_path_entries(_CANONICAL_INDEX_CACHE, abs_path, key)
    _CANONICAL_INDEX_CACHE[key] = indexes
    return indexes


def build_verifier_player_indexes(all_players):
    """Builds a read-only player lookup bundle for PuzzleVerifier from a player sequence."""
    player_ids_in_all = set()
    player_ids = set()
    players_by_id = {}
    nationality_set = set()
    player_nationalities_by_norm = {}
    player_exact_names = set()
    player_exact_nationalities = {}
    player_set = set()
    pid_to_nationality = {}
    homonyms_by_norm_nat = {}
    raw_nationalities = set()
    nat_norm_cache = {}
    canon_nat_cache = {}

    for p in all_players:
        if isinstance(p, str):
            player_set.add(normalize_verifier_text(p))
            continue
        if not isinstance(p, dict):
            continue
        raw_pid = p.get("player_id")
        pid_stripped = ""
        norm_pid = None
        if raw_pid is not None:
            pid_str = str(raw_pid)
            player_ids_in_all.add(pid_str)
            pid_stripped = pid_str.strip()
            if pid_stripped:
                player_ids.add(pid_stripped)
                players_by_id[pid_stripped] = p
            if isinstance(raw_pid, int) and not isinstance(raw_pid, bool) and raw_pid > 0:
                norm_pid = raw_pid
            else:
                norm_pid = normalize_entity_id(raw_pid)
        raw_name = p.get("Name") or ""
        pname = raw_name.strip()
        if pname:
            player_exact_names.add(pname)
        p_name_norm = normalize_verifier_text(raw_name) if raw_name else ""
        if raw_name:
            player_set.add(p_name_norm)
        raw_nat = p.get("Nationality")
        if raw_nat:
            raw_nationalities.add(raw_nat)
            norm_nat = nat_norm_cache.get(raw_nat)
            if norm_nat is None:
                norm_nat = normalize_verifier_text(raw_nat)
                nat_norm_cache[raw_nat] = norm_nat
            nationality_set.add(norm_nat)
        p_nat = (raw_nat or "").strip()
        canon_nat = ""
        if p_nat:
            canon_nat = canon_nat_cache.get(p_nat)
            if canon_nat is None:
                canon_nat = normalize_nationality(p_nat)
                canon_nat_cache[p_nat] = canon_nat
            if p_name_norm:
                player_nationalities_by_norm.setdefault(p_name_norm, set()).add(canon_nat)
            if pname and canon_nat:
                player_exact_nationalities.setdefault(pname, set()).add(canon_nat)
            if raw_pid is not None and canon_nat:
                pid_to_nationality[pid_stripped] = canon_nat
                if norm_pid is not None:
                    norm_pid_key = str(norm_pid)
                    if norm_pid_key != pid_stripped:
                        pid_to_nationality[norm_pid_key] = canon_nat
                    if pname:
                        homonyms_by_norm_nat.setdefault(
                            (normalize_search_text(pname), canon_nat), set()
                        ).add(norm_pid_key)
        aliases = p.get("Aliases") or p.get("aliases")
        if aliases:
            for alias in aliases:
                if not alias:
                    continue
                alias_norm = normalize_verifier_text(alias)
                if raw_name:
                    player_set.add(alias_norm)
                if p_nat and alias_norm:
                    player_nationalities_by_norm.setdefault(alias_norm, set()).add(canon_nat)

    return MappingProxyType(
        {
            "player_ids_in_all": frozenset(player_ids_in_all),
            "_player_ids": frozenset(player_ids),
            "players_by_id": MappingProxyType(players_by_id),
            "nationality_set": frozenset(nationality_set),
            "_player_nationalities_by_norm": MappingProxyType(
                {k: frozenset(v) for k, v in player_nationalities_by_norm.items()}
            ),
            "player_exact_names": frozenset(player_exact_names),
            "player_exact_nationalities": MappingProxyType(
                {k: frozenset(v) for k, v in player_exact_nationalities.items()}
            ),
            "player_set": frozenset(player_set),
            "pid_to_nationality": MappingProxyType(pid_to_nationality),
            "homonyms_by_norm_nat": MappingProxyType(
                {k: frozenset(v) for k, v in homonyms_by_norm_nat.items()}
            ),
            "raw_nationalities": frozenset(raw_nationalities),
        }
    )


def load_cached_club_catalog_snapshot(path=None, alias_config=None, root_dir=None):
    """
    Builds and caches a unified single-pass club catalog snapshot keyed by
    `(abs_clubs_path, mtime_ns, size, alias_config_key)`.

    Returns a read-only MappingProxyType with:
      - `verifier_club_indexes`: immutable PuzzleVerifier club index bundle
      - `fetch_daily_club_index`: `(by_norm, by_canon)` lookup maps for `fetch_daily._get_club_catalog_index`
      - `processed_clubs`: tuple of canonicalized club dicts matching `filter_and_canonicalize_clubs(..., as_objects=True)`
    """
    abs_path = _resolve_clubs_path(path)
    effective_root = root_dir if root_dir is not None else os.path.dirname(abs_path)
    stat_key = _file_stat_key(abs_path)
    cfg_key = _alias_config_key(alias_config=alias_config, root_dir=effective_root)
    key = (*stat_key, cfg_key)
    cached = _CLUB_CATALOG_SNAPSHOT_CACHE.get(key)
    if cached is not None:
        return cached

    raw_clubs = load_json_cached(abs_path)
    cfg = alias_config if alias_config is not None else load_aliases_config(effective_root)
    snapshot_out = {}
    gc_was_enabled = gc.isenabled()
    if gc_was_enabled:
        gc.disable()
    try:
        processed = filter_and_canonicalize_clubs(
            raw_clubs,
            cfg,
            as_objects=True,
            snapshot_out=snapshot_out,
        )
    finally:
        if gc_was_enabled:
            gc.enable()

    snapshot = MappingProxyType(
        {
            "verifier_club_indexes": snapshot_out["verifier_club_indexes"],
            "fetch_daily_club_index": snapshot_out["fetch_daily_club_index"],
            "processed_clubs": tuple(processed),
        }
    )
    _evict_stale_path_entries(_CLUB_CATALOG_SNAPSHOT_CACHE, abs_path, key)
    _CLUB_CATALOG_SNAPSHOT_CACHE[key] = snapshot
    return snapshot


def load_cached_club_catalog_index(path=None, alias_config=None, root_dir=None):
    """
    Returns the cached `(by_norm, by_canon)` club lookup maps from the unified
    single-pass club catalog snapshot.
    """
    return load_cached_club_catalog_snapshot(
        path=path,
        alias_config=alias_config,
        root_dir=root_dir,
    )["fetch_daily_club_index"]


def _default_verifier_club_index_builder(clubs_path):
    abs_path = _resolve_clubs_path(clubs_path)
    stat_key = _file_stat_key(abs_path)
    for k, snap in _CLUB_CATALOG_SNAPSHOT_CACHE.items():
        if k[:3] == stat_key:
            return snap["verifier_club_indexes"]
    return load_cached_club_catalog_snapshot(
        path=abs_path,
        root_dir=os.path.dirname(abs_path),
    )["verifier_club_indexes"]


def load_cached_verifier_club_indexes(path, builder=None):
    """
    Caches a read-only PuzzleVerifier club index bundle for `path` keyed by
    `(abspath, mtime_ns, size)`, backed by the unified club catalog snapshot.
    """
    build_fn = builder if builder is not None else _default_verifier_club_index_builder
    return load_cached_derived_stat_view("verifier_club_indexes", path, build_fn)


def _default_verifier_player_index_builder(players_path):
    abs_path = _resolve_players_path(players_path)
    existing = _find_cached_player_snapshot_by_stat(abs_path)
    if existing is not None:
        return existing["verifier_player_indexes"]
    return load_unified_player_catalog_snapshot(
        path=abs_path,
        root_dir=os.path.dirname(abs_path),
    )["verifier_player_indexes"]


def load_cached_verifier_player_indexes(path=None, builder=None):
    """
    Caches a read-only PuzzleVerifier player index bundle for `path` keyed by
    `(abspath, mtime_ns, size)`, derived from the unified player catalog snapshot.
    """
    abs_path = _resolve_players_path(path)
    build_fn = builder if builder is not None else _default_verifier_player_index_builder
    return load_cached_derived_stat_view("verifier_player_indexes", abs_path, build_fn)


def load_cached_player_resolver(path=None, alias_config=None, root_dir=None):
    """
    Builds and caches a shared read-only `CanonicalPlayerResolver` keyed by
    `(abs_players_path, mtime_ns, size, alias_config_key, abs_root_dir)` using
    pre-indexed lookup maps from the unified player catalog snapshot.
    """
    abs_path = _resolve_players_path(path)
    abs_root = _canonical_path(root_dir) if root_dir is not None else _DEFAULT_ROOT_DIR
    catalog_key = get_player_catalog_cache_key(
        path=abs_path,
        alias_config=alias_config,
        root_dir=abs_root,
    )
    key = (*catalog_key, abs_root)
    cached = _PLAYER_RESOLVER_CACHE.get(key)
    if cached is not None:
        return cached

    snapshot = load_unified_player_catalog_snapshot(
        path=abs_path,
        alias_config=alias_config,
        root_dir=abs_root,
    )
    resolver = CanonicalPlayerResolver(
        root_dir=abs_root,
        preindexed=snapshot["resolver_preindexed"],
    )
    _evict_stale_path_entries(_PLAYER_RESOLVER_CACHE, abs_path, key)
    _PLAYER_RESOLVER_CACHE[key] = resolver
    return resolver


def load_cached_shard_player_ids(shard_dir=None):
    """
    Loads and caches the `frozenset` of unpacked player_id strings from
    `games/catalog/players/*.json`, keyed by `(abs_shard_dir, sorted_file_stat_signature)`
    computed in a single `os.scandir` pass.
    """
    abs_dir = _canonical_path(shard_dir) if shard_dir is not None else _DEFAULT_SHARD_DIR
    if not os.path.isdir(abs_dir):
        _evict_stale_path_entries(_SHARD_PLAYER_IDS_CACHE, abs_dir, None)
        return frozenset()

    entries = []
    with os.scandir(abs_dir) as it:
        for entry in it:
            fname = entry.name
            if not fname.endswith(".json") or fname.startswith("_"):
                continue
            try:
                if not entry.is_file():
                    continue
                st = entry.stat()
            except OSError:
                continue
            entries.append((fname, st.st_mtime_ns, st.st_size))
    entries.sort()

    key = (abs_dir, tuple(entries))
    cached = _SHARD_PLAYER_IDS_CACHE.get(key)
    if cached is not None:
        return cached

    ids = set()
    for fname, _mtime_ns, _size in entries:
        fpath = os.path.join(abs_dir, fname)
        try:
            with open(fpath, encoding="utf-8") as f:
                rows = json.load(f)
        except Exception:
            continue
        if not isinstance(rows, list):
            continue
        for row in rows:
            if not isinstance(row, list) or len(row) < 4:
                continue
            has_explicit = (
                len(row) > 4
                and not isinstance(row[4], list)
                and row[4] is not None
                and row[4] != ""
            )
            if has_explicit:
                pid = (
                    make_custom_player_id(row[0] or "", row[1] or "", row[2] or "")
                    if row[4] == "p"
                    else row[4]
                )
            else:
                pid = make_custom_player_id(row[0] or "", row[1] or "", row[2] or "")
            ids.add(str(pid))

    result = frozenset(ids)
    _evict_stale_path_entries(_SHARD_PLAYER_IDS_CACHE, abs_dir, key)
    _SHARD_PLAYER_IDS_CACHE[key] = result
    return result


def _build_unified_career_snapshot(abs_base_dir, abs_pkl_path=None):
    """
    Build a unified three-source career snapshot in one pass over:
      1. `.player_career_db.pkl` (`entity_clubs` / `club_to_entities`)
      2. `historical_careers.json` (`clubs` by canonical `player_id`)
      3. `data/player_career_stats_summary.json` (`profiles[pid].club.clubs` by canonical `player_id`)

    Produces both:
      - `career_club_index`: immutable MappingProxyType for `load_cached_career_club_index`
      - `supplemental_entity_clubs`, `supplemental_club_to_entities`, `supplemental_entity_names`:
        compact delta maps from `historical_careers.json` + `player_career_stats_summary.json`
        so `load_merged_career_db_cached` avoids re-merging all `.player_career_db.pkl` entries.
    """
    from build_player_chain_datasets import clean_club_name

    try:
        from scripts.player_scores_utils import YOUTH_CLUB_NAME_RE
    except ImportError:
        from player_scores_utils import YOUTH_CLUB_NAME_RE

    tax_path = os.path.join(abs_base_dir, "data", "nationality_taxonomy.json")
    canon_nats = (
        get_canonical_nationalities(root_dir=abs_base_dir)
        if os.path.exists(tax_path)
        else get_canonical_nationalities()
    )
    non_monaco_nats = set(canon_nats) - {"Monaco"}
    cfg = load_aliases_config(abs_base_dir)
    club_alias_map = get_club_alias_map(cfg)

    clean_cache = {}
    clean_cache_get = clean_cache.get

    def _clean_senior_club(raw_club):
        cached = clean_cache_get(raw_club)
        if cached is not None:
            return cached
        if not isinstance(raw_club, str):
            return ""
        raw_str = raw_club.strip()
        if not raw_str or YOUTH_CLUB_NAME_RE.search(raw_str):
            clean_cache[raw_club] = ""
            return ""
        cleaned = clean_club_name(raw_str)
        if not cleaned:
            clean_cache[raw_club] = ""
            return ""
        aliased = club_alias_map.get(cleaned) or club_alias_map.get(raw_str)
        if aliased:
            aliased_clean = clean_club_name(aliased)
            if aliased_clean:
                cleaned = aliased_clean
        if cleaned in non_monaco_nats:
            clean_cache[raw_club] = ""
            return ""
        clean_cache[raw_club] = cleaned
        return cleaned

    entity_to_clubs_mut = {}
    club_to_entities_mut = {}
    entity_names_mut = {}

    supp_entity_clubs_mut = {}
    supp_club_to_entities_mut = {}
    supp_entity_names_mut = {}
    source_career_db = None

    def _record_cleaned_clubs(raw_pid, clubs_iter, *, raw_name=None):
        """Record clubs after YOUTH_CLUB_NAME_RE + clean_club_name + alias filtering."""
        if type(raw_pid) is int:
            if raw_pid <= 0:
                return
            neid = raw_pid
            pid_key = str(raw_pid)
        else:
            neid = normalize_entity_id(raw_pid)
            if neid is None or (isinstance(neid, int) and neid <= 0):
                return
            pid_key = str(neid)
        if raw_name:
            name_str = str(raw_name).strip()
            if name_str:
                if pid_key not in entity_names_mut:
                    entity_names_mut[pid_key] = name_str
                if neid not in supp_entity_names_mut:
                    supp_entity_names_mut[neid] = name_str
        if not clubs_iter:
            return
        bucket = entity_to_clubs_mut.get(pid_key)
        supp_bucket = supp_entity_clubs_mut.get(neid)
        for raw_club in clubs_iter:
            cleaned = clean_cache_get(raw_club)
            if cleaned is None:
                cleaned = _clean_senior_club(raw_club)
            if not cleaned:
                continue
            if bucket is None:
                bucket = set()
                entity_to_clubs_mut[pid_key] = bucket
            bucket.add(cleaned)
            if supp_bucket is None:
                supp_bucket = set()
                supp_entity_clubs_mut[neid] = supp_bucket
            supp_bucket.add(cleaned)
            club_bucket = club_to_entities_mut.get(cleaned)
            if club_bucket is None:
                club_to_entities_mut[cleaned] = {neid}
            else:
                club_bucket.add(neid)
            supp_cb = supp_club_to_entities_mut.get(cleaned)
            if supp_cb is None:
                supp_club_to_entities_mut[cleaned] = {neid}
            else:
                supp_cb.add(neid)

    gc_was_enabled = gc.isenabled()
    if gc_was_enabled:
        gc.disable()
    try:
        # 1. `.player_career_db.pkl` (already canonicalized during DB build; keep verbatim)
        pkl_path = (
            abs_pkl_path
            if abs_pkl_path is not None
            else os.path.join(abs_base_dir, ".player_career_db.pkl")
        )
        if os.path.exists(pkl_path):
            career_db = load_career_db_cached(pkl_path)
            if isinstance(career_db, tuple) and len(career_db) >= 5:
                source_career_db = career_db
                pkl_c2e = career_db[2] or {}
                pkl_entity_name = career_db[3] or {}
                pkl_entity_clubs = career_db[4] or {}

                all_positive_int_eids = True
                has_non_str_or_empty_club = False
                for eid, clubs in pkl_entity_clubs.items():
                    if not clubs:
                        continue
                    if type(eid) is int:
                        if eid <= 0:
                            all_positive_int_eids = False
                            continue
                        neid = eid
                        pid_key = str(eid)
                    else:
                        all_positive_int_eids = False
                        neid = normalize_entity_id(eid)
                        if neid is None or (isinstance(neid, int) and neid <= 0):
                            continue
                        pid_key = str(neid)
                    raw_nm = pkl_entity_name.get(eid)
                    if raw_nm and pid_key not in entity_names_mut:
                        entity_names_mut[pid_key] = str(raw_nm).strip()
                    if type(clubs) is set:
                        filtered = clubs - non_monaco_nats
                        if "" in filtered:
                            filtered.discard("")
                            has_non_str_or_empty_club = True
                    else:
                        filtered = {
                            c
                            for c in clubs
                            if isinstance(c, str) and c and c not in non_monaco_nats
                        }
                        if len(filtered) != len(clubs):
                            has_non_str_or_empty_club = True
                    if filtered:
                        existing_bucket = entity_to_clubs_mut.get(pid_key)
                        if existing_bucket is None:
                            entity_to_clubs_mut[pid_key] = filtered
                        else:
                            existing_bucket.update(filtered)

                # Fast path: reuse career_db[2] (`club_to_entities`) when eids are standard positive ints
                if all_positive_int_eids and pkl_c2e and not has_non_str_or_empty_club:
                    for club, eids in pkl_c2e.items():
                        if isinstance(club, str) and club and club not in non_monaco_nats and eids:
                            club_to_entities_mut[club] = set(eids)
                else:
                    # Fallback: invert `entity_to_clubs_mut` (handles synthetic fixtures with empty/string c2e)
                    for eid, clubs in pkl_entity_clubs.items():
                        if not clubs:
                            continue
                        if type(eid) is int:
                            if eid <= 0:
                                continue
                            neid = eid
                        else:
                            neid = normalize_entity_id(eid)
                            if neid is None or (isinstance(neid, int) and neid <= 0):
                                continue
                        for club in clubs:
                            if not isinstance(club, str) or not club or club in non_monaco_nats:
                                continue
                            club_bucket = club_to_entities_mut.get(club)
                            if club_bucket is None:
                                club_to_entities_mut[club] = {neid}
                            else:
                                club_bucket.add(neid)

        # 2. `historical_careers.json`
        hist_path = os.path.join(abs_base_dir, "historical_careers.json")
        if os.path.exists(hist_path):
            hist_careers = load_json_cached(hist_path)
            if isinstance(hist_careers, dict):
                for h_name, data in hist_careers.items():
                    if not isinstance(data, dict):
                        continue
                    clubs = data.get("clubs")
                    if not clubs:
                        continue
                    _record_cleaned_clubs(
                        data.get("player_id"),
                        clubs,
                        raw_name=h_name,
                    )

        # 3. `data/player_career_stats_summary.json` (filter youth/reserve/non-club labels)
        stats_path = os.path.join(abs_base_dir, "data", "player_career_stats_summary.json")
        if os.path.exists(stats_path):
            stats_data = load_json_cached(stats_path)
            profiles = stats_data.get("profiles", {}) if isinstance(stats_data, dict) else {}
            if isinstance(profiles, dict):
                for pid_str, prof in profiles.items():
                    if not isinstance(prof, dict):
                        continue
                    clubs = (prof.get("club") or {}).get("clubs")
                    if not clubs:
                        continue
                    _record_cleaned_clubs(
                        prof.get("player_id", pid_str),
                        clubs,
                        raw_name=prof.get("name"),
                    )

        entity_to_clubs_ro = MappingProxyType(
            {k: frozenset(v) for k, v in entity_to_clubs_mut.items()}
        )
        club_to_entities_ro = MappingProxyType(
            {k: frozenset(v) for k, v in club_to_entities_mut.items()}
        )
        entity_names_ro = MappingProxyType(entity_names_mut)
        career_club_index = MappingProxyType(
            {
                "entity_to_clubs": entity_to_clubs_ro,
                "club_to_entities": club_to_entities_ro,
                "entity_names": entity_names_ro,
            }
        )
        supp_entity_clubs_ro = MappingProxyType(
            {k: frozenset(v) for k, v in supp_entity_clubs_mut.items()}
        )
        supp_club_to_entities_ro = MappingProxyType(
            {k: frozenset(v) for k, v in supp_club_to_entities_mut.items()}
        )
        supp_entity_names_ro = MappingProxyType(supp_entity_names_mut)
    finally:
        if gc_was_enabled:
            gc.enable()

    return MappingProxyType(
        {
            "career_club_index": career_club_index,
            "source_career_db": source_career_db,
            "supplemental_entity_clubs": supp_entity_clubs_ro,
            "supplemental_club_to_entities": supp_club_to_entities_ro,
            "supplemental_entity_names": supp_entity_names_ro,
        }
    )


def _load_unified_career_snapshot(abs_base_dir, abs_pkl_path=None):
    pkl_path = (
        abs_pkl_path
        if abs_pkl_path is not None
        else _canonical_path(os.path.join(abs_base_dir, ".player_career_db.pkl"))
    )
    hist_path = _canonical_path(os.path.join(abs_base_dir, "historical_careers.json"))
    stats_path = _canonical_path(
        os.path.join(abs_base_dir, "data", "player_career_stats_summary.json")
    )
    key = (
        _optional_file_stat_key(pkl_path),
        _optional_file_stat_key(hist_path),
        _optional_file_stat_key(stats_path),
        _alias_config_key(root_dir=abs_base_dir),
    )
    cached = _CAREER_SNAPSHOT_CACHE.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    snapshot = _build_unified_career_snapshot(abs_base_dir, abs_pkl_path=pkl_path)
    _evict_stale_stat_tuple_entries(_CAREER_SNAPSHOT_CACHE, key)
    _CAREER_SNAPSHOT_CACHE[key] = snapshot
    if key not in _CAREER_CLUB_INDEX_CACHE:
        _evict_stale_stat_tuple_entries(_CAREER_CLUB_INDEX_CACHE, key)
        _CAREER_CLUB_INDEX_CACHE[key] = snapshot["career_club_index"]
    return snapshot


def merge_career_db_with_shared_club_index(career_db, base_dir=None, *, _career_snapshot=None):
    """
    Return a fresh `(p_clubs, player_metadata, club_to_entities, entity_name, entity_clubs)`
    5-tuple enriched with the shared three-source career club index from
    `load_cached_career_club_index(base_dir)` without mutating cached inputs.
    """
    abs_base_dir = _canonical_path(base_dir) if base_dir is not None else _DEFAULT_ROOT_DIR
    raw_p_clubs, raw_player_metadata, raw_c2e, raw_ename, raw_eclubs = career_db
    snapshot = (
        _career_snapshot
        if _career_snapshot is not None
        else _load_unified_career_snapshot(abs_base_dir)
    )

    pid_to_nat = {}
    all_players_path = os.path.join(abs_base_dir, "all_players.json")
    if os.path.exists(all_players_path):
        try:
            pid_to_nat = load_cached_verifier_player_indexes(all_players_path)["pid_to_nationality"]
        except Exception:
            pid_to_nat = {}

    gc_was_enabled = gc.isenabled()
    if gc_was_enabled:
        gc.disable()
    try:
        merged_c2e = {k: set(v) for k, v in (raw_c2e or {}).items()}
        merged_ename = dict(raw_ename or {})
        merged_eclubs = {k: set(v) for k, v in (raw_eclubs or {}).items()}
        merged_pclubs = {k: set(v) for k, v in (raw_p_clubs or {}).items()}

        # Fast path: when `career_db` is the same on-disk `.player_career_db.pkl` already indexed
        # by the unified snapshot, apply ONLY the supplemental delta (historical_careers + stats_summary)
        # and nationality enrichment without re-merging all 100k+ `.pkl` records.
        if career_db is snapshot["source_career_db"]:
            for club, eids in snapshot["supplemental_club_to_entities"].items():
                bucket = merged_c2e.get(club)
                if bucket is None:
                    merged_c2e[club] = set(eids)
                else:
                    bucket.update(eids)

            supp_names = snapshot["supplemental_entity_names"]
            for neid, clubs in snapshot["supplemental_entity_clubs"].items():
                ebucket = merged_eclubs.get(neid)
                if ebucket is None:
                    ebucket = set(clubs)
                    merged_eclubs[neid] = ebucket
                else:
                    ebucket.update(clubs)
                if neid not in merged_ename:
                    nm = supp_names.get(neid, "")
                    if nm:
                        merged_ename[neid] = nm
                pname = merged_ename.get(neid)
                if pname:
                    prev = merged_pclubs.get(pname)
                    if prev is None or len(ebucket) > len(prev):
                        merged_pclubs[pname] = set(ebucket)

            if pid_to_nat:
                p2n_get = pid_to_nat.get
                for neid, ebucket in merged_eclubs.items():
                    nat = p2n_get(str(neid))
                    if nat:
                        if nat not in ebucket:
                            ebucket.add(nat)
                            pname = merged_ename.get(neid)
                            if pname:
                                prev = merged_pclubs.get(pname)
                                if prev is None or len(ebucket) > len(prev):
                                    merged_pclubs[pname] = set(ebucket)
                        nbucket = merged_c2e.get(nat)
                        if nbucket is None:
                            merged_c2e[nat] = {neid}
                        else:
                            nbucket.add(neid)
                    else:
                        pname = merged_ename.get(neid)
                        if pname:
                            prev = merged_pclubs.get(pname)
                            if prev is None or len(ebucket) > len(prev):
                                merged_pclubs[pname] = set(ebucket)
        else:
            shared_idx = snapshot["career_club_index"]
            for club, eids in shared_idx["club_to_entities"].items():
                bucket = merged_c2e.get(club)
                if bucket is None:
                    merged_c2e[club] = set(eids)
                else:
                    bucket.update(eids)

            entity_names = shared_idx["entity_names"]
            for pid_key, clubs in shared_idx["entity_to_clubs"].items():
                neid = normalize_entity_id(pid_key)
                if neid is None:
                    continue
                ebucket = merged_eclubs.get(neid)
                if ebucket is None:
                    ebucket = set(clubs)
                    merged_eclubs[neid] = ebucket
                else:
                    ebucket.update(clubs)
                nat = pid_to_nat.get(pid_key)
                if nat:
                    ebucket.add(nat)
                    nbucket = merged_c2e.get(nat)
                    if nbucket is None:
                        merged_c2e[nat] = {neid}
                    else:
                        nbucket.add(neid)
                if neid not in merged_ename:
                    nm = entity_names.get(pid_key, "")
                    if nm:
                        merged_ename[neid] = nm
                pname = merged_ename.get(neid)
                if pname:
                    prev = merged_pclubs.get(pname)
                    if prev is None or len(ebucket) > len(prev):
                        merged_pclubs[pname] = set(ebucket)
    finally:
        if gc_was_enabled:
            gc.enable()

    return (
        merged_pclubs,
        raw_player_metadata,
        merged_c2e,
        merged_ename,
        merged_eclubs,
    )


def load_merged_career_db_cached(base_dir=None, pkl_path=None):
    """
    Loads `.player_career_db.pkl` via `load_career_db_cached` and returns a cached
    5-tuple enriched with the shared three-source career club index from the
    unified career snapshot.
    """
    abs_base_dir = _canonical_path(base_dir) if base_dir is not None else _DEFAULT_ROOT_DIR
    abs_pkl_path = (
        _canonical_path(pkl_path)
        if pkl_path is not None
        else _canonical_path(os.path.join(abs_base_dir, ".player_career_db.pkl"))
    )
    hist_path = _canonical_path(os.path.join(abs_base_dir, "historical_careers.json"))
    stats_path = _canonical_path(
        os.path.join(abs_base_dir, "data", "player_career_stats_summary.json")
    )
    all_players_path = _canonical_path(os.path.join(abs_base_dir, "all_players.json"))
    key = (
        _file_stat_key(abs_pkl_path),
        _optional_file_stat_key(hist_path),
        _optional_file_stat_key(stats_path),
        _optional_file_stat_key(all_players_path),
        _alias_config_key(root_dir=abs_base_dir),
    )
    cached = _MERGED_CAREER_DB_CACHE.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    career_db = load_career_db_cached(abs_pkl_path)
    snapshot = _load_unified_career_snapshot(abs_base_dir, abs_pkl_path=abs_pkl_path)
    value = merge_career_db_with_shared_club_index(
        career_db,
        base_dir=abs_base_dir,
        _career_snapshot=snapshot,
    )
    _evict_stale_stat_tuple_entries(_MERGED_CAREER_DB_CACHE, key)
    _MERGED_CAREER_DB_CACHE[key] = value
    return value


def load_cached_career_club_index(base_dir=None):
    """
    Caches the shared read-only three-source senior career club index merging
    `.player_career_db.pkl`, `historical_careers.json`, and
    `data/player_career_stats_summary.json` keyed strictly by canonical `player_id`.

    Cache key: `(pkl_stat, hist_stat, stats_stat, alias_config_key)`.
    Returns an immutable `MappingProxyType` with keys:
      - `entity_to_clubs`: `MappingProxyType[str, frozenset[str]]`
      - `club_to_entities`: `MappingProxyType[str, frozenset[int | str]]`
      - `entity_names`: `MappingProxyType[str, str]`
    """
    abs_base_dir = _canonical_path(base_dir) if base_dir is not None else _DEFAULT_ROOT_DIR
    pkl_path = _canonical_path(os.path.join(abs_base_dir, ".player_career_db.pkl"))
    hist_path = _canonical_path(os.path.join(abs_base_dir, "historical_careers.json"))
    stats_path = _canonical_path(
        os.path.join(abs_base_dir, "data", "player_career_stats_summary.json")
    )
    key = (
        _optional_file_stat_key(pkl_path),
        _optional_file_stat_key(hist_path),
        _optional_file_stat_key(stats_path),
        _alias_config_key(root_dir=abs_base_dir),
    )
    cached = _CAREER_CLUB_INDEX_CACHE.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    snapshot = _load_unified_career_snapshot(abs_base_dir, abs_pkl_path=pkl_path)
    value = snapshot["career_club_index"]
    _evict_stale_stat_tuple_entries(_CAREER_CLUB_INDEX_CACHE, key)
    _CAREER_CLUB_INDEX_CACHE[key] = value
    return value


def load_cached_passport_career_club_index(base_dir=None, builder=None):
    """
    Caches the derived read-only Passport FC career club index
    `(entity_to_clubs, club_alias_norm)` keyed by the canonical
    `(abs_path, mtime_ns, size)` or missing-file marker of
    `.player_career_db.pkl`, `historical_careers.json`, and
    `data/player_career_stats_summary.json`, and `_alias_config_key`.
    """
    abs_base_dir = _canonical_path(base_dir) if base_dir is not None else _DEFAULT_ROOT_DIR
    pkl_path = _canonical_path(os.path.join(abs_base_dir, ".player_career_db.pkl"))
    hist_path = _canonical_path(os.path.join(abs_base_dir, "historical_careers.json"))
    stats_path = _canonical_path(
        os.path.join(abs_base_dir, "data", "player_career_stats_summary.json")
    )
    key = (
        _optional_file_stat_key(pkl_path),
        _optional_file_stat_key(hist_path),
        _optional_file_stat_key(stats_path),
        _alias_config_key(root_dir=abs_base_dir),
    )
    cached = _PASSPORT_CAREER_CLUB_INDEX_CACHE.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    if builder is None:
        from build_passport_fc_datasets import _build_offline_career_club_index

        builder = _build_offline_career_club_index

    value = builder(abs_base_dir)
    _evict_stale_stat_tuple_entries(_PASSPORT_CAREER_CLUB_INDEX_CACHE, key)
    _PASSPORT_CAREER_CLUB_INDEX_CACHE[key] = value
    return value


def clear_player_catalog_cache():
    """Clears all cached player catalog, career DB, JSON registry, and derived index entries."""
    _RAW_CACHE.clear()
    _CANONICAL_CACHE.clear()
    _SORTED_CANONICAL_CACHE.clear()
    _CANONICAL_INDEX_CACHE.clear()
    _CAREER_DB_CACHE.clear()
    _JSON_CACHE.clear()
    _DERIVED_STAT_CACHE.clear()
    _PLAYER_RESOLVER_CACHE.clear()
    _SHARD_PLAYER_IDS_CACHE.clear()
    _CAREER_CLUB_INDEX_CACHE.clear()
    _CAREER_SNAPSHOT_CACHE.clear()
    _MERGED_CAREER_DB_CACHE.clear()
    _PASSPORT_CAREER_CLUB_INDEX_CACHE.clear()
    _PLAYER_CATALOG_SNAPSHOT_CACHE.clear()
    _CLUB_CATALOG_SNAPSHOT_CACHE.clear()

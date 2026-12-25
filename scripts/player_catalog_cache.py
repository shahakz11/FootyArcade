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

try:
    from scripts.alias_utils import (
        CanonicalPlayerResolver,
        canonicalize_club_key,
        canonicalize_country,
        filter_and_canonicalize_players,
        get_club_alias_map,
        get_config_path,
        load_aliases_config,
        make_custom_player_id,
        normalize_entity_id,
        normalize_search_text,
        normalize_verifier_text,
    )
except ImportError:
    from alias_utils import (
        CanonicalPlayerResolver,
        canonicalize_club_key,
        canonicalize_country,
        filter_and_canonicalize_players,
        get_club_alias_map,
        get_config_path,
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
#   _CAREER_CLUB_INDEX_CACHE: (abs_base_dir, pkl_stat, hist_stat, stats_stat, alias_config_key) -> MappingProxyType of read-only three-source club indexes
#   _MERGED_CAREER_DB_CACHE: (abs_base_dir, pkl_stat, hist_stat, stats_stat, all_players_stat, alias_config_key) -> merged 5-tuple
#   _PASSPORT_CAREER_CLUB_INDEX_CACHE: (abs_base_dir, pkl_stat, hist_stat, stats_stat, alias_config_key) -> (entity_to_clubs, club_alias_norm)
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
_MERGED_CAREER_DB_CACHE = {}
_PASSPORT_CAREER_CLUB_INDEX_CACHE = {}


def _resolve_players_path(path=None):
    if path is None:
        return _DEFAULT_ALL_PLAYERS_PATH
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


def _passport_career_index_key_references_path(key, abs_path):
    if key[0] == abs_path:
        return True
    for file_key in key[1:4]:
        if file_key[0] == abs_path or (file_key[0] == "missing" and file_key[1] == abs_path):
            return True
    cfg_key = key[4]
    if len(cfg_key) >= 2 and cfg_key[0] in ("file", "missing") and cfg_key[1] == abs_path:
        return True
    return False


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
    _evict_stale_path_entries(_CANONICAL_CACHE, abs_path, None)
    _evict_stale_path_entries(_SORTED_CANONICAL_CACHE, abs_path, None)
    _evict_stale_path_entries(_CANONICAL_INDEX_CACHE, abs_path, None)
    _evict_stale_path_entries(_PLAYER_RESOLVER_CACHE, abs_path, None)
    for view_cache in _DERIVED_STAT_CACHE.values():
        _evict_stale_path_entries(view_cache, abs_path, None)
    stale_career_club_keys = [
        k
        for k in _CAREER_CLUB_INDEX_CACHE
        if _passport_career_index_key_references_path(k, abs_path)
    ]
    for k in stale_career_club_keys:
        del _CAREER_CLUB_INDEX_CACHE[k]
    stale_merged_db_keys = [
        k
        for k in _MERGED_CAREER_DB_CACHE
        if k[0] == abs_path
        or any(fk[0] == abs_path or (fk[0] == "missing" and fk[1] == abs_path) for fk in k[1:5])
        or (len(k[5]) >= 2 and k[5][0] in ("file", "missing") and k[5][1] == abs_path)
    ]
    for k in stale_merged_db_keys:
        del _MERGED_CAREER_DB_CACHE[k]
    stale_passport_keys = [
        k
        for k in _PASSPORT_CAREER_CLUB_INDEX_CACHE
        if _passport_career_index_key_references_path(k, abs_path)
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


def _default_verifier_club_index_builder(clubs_path):
    all_clubs = load_json_cached(clubs_path)
    primary_by_name = {}
    primary_by_canon = {}
    club_primary_names = set()
    for c in all_clubs:
        if isinstance(c, dict) and c.get("name"):
            name = c["name"].strip()
            if name:
                club_primary_names.add(name)
            cid = normalize_entity_id(
                c.get("club_id") if c.get("club_id") is not None else c.get("id")
            )
            entry = MappingProxyType(
                {
                    "name": name,
                    "club_id": cid,
                    "aliases": tuple(c.get("aliases") or ()),
                }
            )
            primary_by_name[name] = entry
            ckey = canonicalize_club_key(name)
            if ckey and ckey not in primary_by_canon:
                primary_by_canon[ckey] = entry
        elif isinstance(c, str) and c.strip():
            name = c.strip()
            entry = MappingProxyType({"name": name, "club_id": None, "aliases": ()})
            primary_by_name[name] = entry
            ckey = canonicalize_club_key(name)
            if ckey and ckey not in primary_by_canon:
                primary_by_canon[ckey] = entry
    return MappingProxyType(
        {
            "primary_clubs_by_name": MappingProxyType(primary_by_name),
            "primary_clubs_by_canon": MappingProxyType(primary_by_canon),
            "club_primary_names": frozenset(club_primary_names),
            "_selectable_club_norms": frozenset(),
            "_selectable_club_canons": frozenset(),
        }
    )


def load_cached_verifier_club_indexes(path, builder=None):
    """
    Caches a read-only PuzzleVerifier club index bundle for `path` keyed by
    `(abspath, mtime_ns, size)`.
    """
    build_fn = builder if builder is not None else _default_verifier_club_index_builder
    return load_cached_derived_stat_view("verifier_club_indexes", path, build_fn)


def load_cached_verifier_player_indexes(path=None, builder=None):
    """
    Caches a read-only PuzzleVerifier player index bundle for `path` keyed by
    `(abspath, mtime_ns, size)`.
    """
    abs_path = _resolve_players_path(path)
    build_fn = (
        builder
        if builder is not None
        else (lambda p: build_verifier_player_indexes(load_raw_all_players(p)))
    )
    return load_cached_derived_stat_view("verifier_player_indexes", abs_path, build_fn)


def load_cached_player_resolver(path=None, alias_config=None, root_dir=None):
    """
    Builds and caches a shared read-only `CanonicalPlayerResolver` keyed by
    `(abs_players_path, mtime_ns, size, alias_config_key, abs_root_dir)`.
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

    raw_players = load_raw_all_players(abs_path)
    cfg = alias_config if alias_config is not None else load_aliases_config(abs_root)
    resolver = CanonicalPlayerResolver(
        all_players=raw_players,
        aliases_config=cfg,
        root_dir=abs_root,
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


def _build_three_source_career_club_index(abs_base_dir):
    """
    Build a read-only three-source senior career club index by merging:
      1. `.player_career_db.pkl` (`entity_clubs`)
      2. `historical_careers.json` (`clubs` by canonical `player_id`)
      3. `data/player_career_stats_summary.json` (`profiles[pid].club.clubs` by canonical `player_id`)

    Joins strictly by canonical `player_id` via `normalize_entity_id` (never fuzzy name matching),
    filters youth/reserve/non-club labels via `YOUTH_CLUB_NAME_RE` and `clean_club_name`, and
    excludes non-Monaco country tokens.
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
        if cleaned != "Monaco" and cleaned in canon_nats:
            clean_cache[raw_club] = ""
            return ""
        clean_cache[raw_club] = cleaned
        return cleaned

    entity_to_clubs_mut = {}
    club_to_entities_mut = {}
    entity_names_mut = {}

    def _record_raw_clubs(raw_pid, clubs_iter, *, raw_name=None):
        """Record already-canonical clubs from .player_career_db.pkl (excluding non-Monaco country tokens)."""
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
        if raw_name and pid_key not in entity_names_mut:
            entity_names_mut[pid_key] = str(raw_name).strip()
        if not clubs_iter:
            return
        bucket = entity_to_clubs_mut.get(pid_key)
        for club in clubs_iter:
            if not isinstance(club, str) or not club:
                continue
            if club != "Monaco" and club in canon_nats:
                continue
            if bucket is None:
                bucket = set()
                entity_to_clubs_mut[pid_key] = bucket
            bucket.add(club)
            club_bucket = club_to_entities_mut.get(club)
            if club_bucket is None:
                club_to_entities_mut[club] = {neid}
            else:
                club_bucket.add(neid)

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
        if raw_name and pid_key not in entity_names_mut:
            entity_names_mut[pid_key] = str(raw_name).strip()
        if not clubs_iter:
            return
        bucket = entity_to_clubs_mut.get(pid_key)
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
            club_bucket = club_to_entities_mut.get(cleaned)
            if club_bucket is None:
                club_to_entities_mut[cleaned] = {neid}
            else:
                club_bucket.add(neid)

    gc_was_enabled = gc.isenabled()
    if gc_was_enabled:
        gc.disable()
    try:
        # 1. `.player_career_db.pkl` (already canonicalized during DB build; keep verbatim)
        pkl_path = os.path.join(abs_base_dir, ".player_career_db.pkl")
        if os.path.exists(pkl_path):
            career_db = load_career_db_cached(pkl_path)
            if isinstance(career_db, tuple) and len(career_db) >= 5:
                pkl_entity_name = career_db[3] or {}
                pkl_entity_clubs = career_db[4] or {}
                for eid, clubs in pkl_entity_clubs.items():
                    if not clubs:
                        continue
                    _record_raw_clubs(
                        eid,
                        clubs,
                        raw_name=pkl_entity_name.get(eid),
                    )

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
    finally:
        if gc_was_enabled:
            gc.enable()

    entity_to_clubs_ro = MappingProxyType({k: frozenset(v) for k, v in entity_to_clubs_mut.items()})
    club_to_entities_ro = MappingProxyType(
        {k: frozenset(v) for k, v in club_to_entities_mut.items()}
    )
    entity_names_ro = MappingProxyType(entity_names_mut)
    return MappingProxyType(
        {
            "entity_to_clubs": entity_to_clubs_ro,
            "club_to_entities": club_to_entities_ro,
            "entity_names": entity_names_ro,
        }
    )


def merge_career_db_with_shared_club_index(career_db, base_dir=None):
    """
    Return a fresh `(p_clubs, player_metadata, club_to_entities, entity_name, entity_clubs)`
    5-tuple enriched with the shared three-source career club index from
    `load_cached_career_club_index(base_dir)` without mutating cached inputs.
    """
    abs_base_dir = _canonical_path(base_dir) if base_dir is not None else _DEFAULT_ROOT_DIR
    raw_p_clubs, raw_player_metadata, raw_c2e, raw_ename, raw_eclubs = career_db
    shared_idx = load_cached_career_club_index(abs_base_dir)

    merged_c2e = {k: set(v) for k, v in (raw_c2e or {}).items()}
    merged_ename = dict(raw_ename or {})
    merged_eclubs = {k: set(v) for k, v in (raw_eclubs or {}).items()}
    merged_pclubs = {k: set(v) for k, v in (raw_p_clubs or {}).items()}

    pid_to_nat = {}
    all_players_path = os.path.join(abs_base_dir, "all_players.json")
    if os.path.exists(all_players_path):
        try:
            pid_to_nat = load_cached_verifier_player_indexes(all_players_path)["pid_to_nationality"]
        except Exception:
            pid_to_nat = {}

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
    5-tuple enriched with the shared three-source career club index from
    `load_cached_career_club_index(base_dir)`.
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
        abs_base_dir,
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
    value = merge_career_db_with_shared_club_index(career_db, base_dir=abs_base_dir)
    _evict_stale_path_entries(_MERGED_CAREER_DB_CACHE, abs_base_dir, key)
    _MERGED_CAREER_DB_CACHE[key] = value
    return value


def load_cached_career_club_index(base_dir=None):
    """
    Caches the shared read-only three-source senior career club index merging
    `.player_career_db.pkl`, `historical_careers.json`, and
    `data/player_career_stats_summary.json` keyed strictly by canonical `player_id`.

    Cache key: `(abs_base_dir, pkl_stat, hist_stat, stats_stat, alias_config_key)`.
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
        abs_base_dir,
        _optional_file_stat_key(pkl_path),
        _optional_file_stat_key(hist_path),
        _optional_file_stat_key(stats_path),
        _alias_config_key(root_dir=abs_base_dir),
    )
    cached = _CAREER_CLUB_INDEX_CACHE.get(key, _MISSING)
    if cached is not _MISSING:
        return cached

    value = _build_three_source_career_club_index(abs_base_dir)
    _evict_stale_path_entries(_CAREER_CLUB_INDEX_CACHE, abs_base_dir, key)
    _CAREER_CLUB_INDEX_CACHE[key] = value
    return value


def load_cached_passport_career_club_index(base_dir=None, builder=None):
    """
    Caches the derived read-only Passport FC career club index
    `(entity_to_clubs, club_alias_norm)` keyed by `abs_base_dir`, the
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
        abs_base_dir,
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
    _evict_stale_path_entries(_PASSPORT_CAREER_CLUB_INDEX_CACHE, abs_base_dir, key)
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
    _MERGED_CAREER_DB_CACHE.clear()
    _PASSPORT_CAREER_CLUB_INDEX_CACHE.clear()

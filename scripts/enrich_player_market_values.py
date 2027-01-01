import argparse
import collections
import csv
import json
import logging
import os
import pickle
import re
import sys

logger = logging.getLogger(__name__)

try:
    import pandas as pd
except ImportError:
    pd = None

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

try:
    from scripts.alias_utils import (
        canonicalize_country,
        is_numeric_entity_id,
        make_custom_player_id,
        normalize_entity_id,
        normalize_search_text,
    )
except ImportError:
    from alias_utils import (
        canonicalize_country,
        is_numeric_entity_id,
        make_custom_player_id,
        normalize_entity_id,
        normalize_search_text,
    )
try:
    from scripts.dataset_source_loader import load_tracked_csv_peak_market_values
except ImportError:
    from dataset_source_loader import load_tracked_csv_peak_market_values
try:
    from scripts.kaggle_cache import resolve_kaggle_dataset_file
except ImportError:
    from kaggle_cache import resolve_kaggle_dataset_file
from scripts.name_normalization import strip_invisible_chars
from scripts.nationality_utils import normalize_nationality


def collapse_whitespace(text):
    """Strips invisible Unicode chars and collapses consecutive whitespace to single spaces."""
    return re.sub(r"\s+", " ", strip_invisible_chars(str(text or ""))).strip()


def normalize_name(name):
    if not name:
        return ""
    name = collapse_whitespace(name)
    name = re.sub(r"\s*\(\d+\)$", "", name).strip()
    return normalize_search_text(name)


def to_macro_pos(pos, *, context=None, log_missing=True):
    p = (pos or "").lower().strip()
    if not p or p in ("player", "missing", "unknown"):
        if log_missing:
            ctx = f" ({context})" if context else ""
            logger.error("Unresolved missing player position%s: %r", ctx, pos)
        return ""
    if "goal" in p or p == "gk":
        return "Goalkeeper"
    if "mid" in p:
        return "Midfield"
    if "def" in p or "back" in p:
        return "Defender"
    if "att" in p or "forward" in p or "wing" in p or "striker" in p:
        return "Attack"
    return pos.capitalize() if pos else ""


def role_bucket(pos):
    """Separates goalkeepers from outfield players so same-nationality GK/outfield homonyms stay distinct."""
    return "gk" if to_macro_pos(pos, log_missing=False).lower() == "goalkeeper" else "outfield"


def _is_unknown_pos(pos):
    p = (pos or "").strip().lower()
    return not p or p in ("player", "unknown", "missing")


def resolve_role_bucket_pid(
    norm,
    norm_nat,
    macro_pos,
    players_by_id,
    role_to_pid,
    tuple_to_pid=None,
    local_by_nnp=None,
    local_by_nn=None,
    local_by_name=None,
    local_by_id=None,
    claimed_local_ids=None,
    nn_to_pids=None,
):
    """
    Step 4c player_id resolution for non-numeric/custom records:
    1. Match existing records in players_by_id by (norm, norm_nat, role_bucket)
       (or exact tuple_to_pid) so custom duplicates merge into numeric Transfermarkt IDs.
    2. Reconcile generic/unknown position ('Player') overlaps against existing numeric
       records sharing (norm, norm_nat) without merging distinct GK vs outfield homonyms.
    3. Fall back to unclaimed local Transfermarkt IDs matching the same role_bucket.
    4. Return None to let the caller mint/retain a deterministic custom:player:<slug>.
    """
    rb = role_bucket(macro_pos)
    norm_pos = normalize_name(macro_pos)
    incoming_unknown = _is_unknown_pos(macro_pos)
    claimed = claimed_local_ids if claimed_local_ids is not None else set()

    if not incoming_unknown:
        rkey = (norm, norm_nat, rb)
        if rkey in role_to_pid and role_to_pid[rkey] in players_by_id:
            existing_rec = players_by_id[role_to_pid[rkey]]
            if not _is_unknown_pos(existing_rec.get("Position")):
                return existing_rec["player_id"]

    if tuple_to_pid and not incoming_unknown:
        tkey = (norm, norm_nat, norm_pos)
        if tkey in tuple_to_pid and tuple_to_pid[tkey] in players_by_id:
            return players_by_id[tuple_to_pid[tkey]]["player_id"]

    # Reconcile unknown-position ('Player') overlaps:
    # - If incoming has unknown position ('Player'), merge into an existing numeric record with same (norm, norm_nat).
    # - If an existing numeric record has unknown position ('Player'), merge incoming specific-position record into it.
    if nn_to_pids and norm_nat:
        nn_candidates = [
            players_by_id[pk]
            for pk in nn_to_pids.get((norm, norm_nat), [])
            if pk in players_by_id and is_numeric_entity_id(players_by_id[pk]["player_id"])
        ]
        if incoming_unknown and nn_candidates:
            nn_candidates.sort(key=lambda r: (-int(r.get("MarketValue") or 0), int(r["player_id"])))
            return nn_candidates[0]["player_id"]
        if not incoming_unknown:
            unknown_pos_nums = [r for r in nn_candidates if _is_unknown_pos(r.get("Position"))]
            if unknown_pos_nums:
                unknown_pos_nums.sort(
                    key=lambda r: (-int(r.get("MarketValue") or 0), int(r["player_id"]))
                )
                return unknown_pos_nums[0]["player_id"]

    # Fallback to role_to_pid even if existing was unknown (when nn_to_pids not provided by caller)
    rkey = (norm, norm_nat, rb)
    if rkey in role_to_pid and role_to_pid[rkey] in players_by_id:
        return players_by_id[role_to_pid[rkey]]["player_id"]

    def _matches_role(cid):
        if not local_by_id or cid not in local_by_id:
            return True
        cpos = local_by_id[cid].get("Position", "")
        if _is_unknown_pos(cpos) or incoming_unknown:
            return True
        return role_bucket(cpos) == rb

    if local_by_nnp and not incoming_unknown:
        candidates = local_by_nnp.get((norm, norm_nat, norm_pos)) or []
        unclaimed = [c for c in candidates if c not in claimed and _matches_role(c)]
        if unclaimed:
            return unclaimed[0]

    if local_by_nn and norm_nat:
        candidates = local_by_nn.get((norm, norm_nat)) or []
        unclaimed = [c for c in candidates if c not in claimed and _matches_role(c)]
        if unclaimed:
            return unclaimed[0]

    return None


# Known alternate display names / puzzle aliases that map to canonical player records
KNOWN_PLAYER_ALIASES = {
    ("ahmed elmohamady", "egypt"): ["Ahmed El Mohamady"],
    ("ben gannon doak", "scotland"): ["Ben Doak"],
    ("yassine bounou", "morocco"): ["Bono"],
    ("fabio ruggeri", "italy"): ["Fabio Andrea Ruggeri"],
    ("joyce anacoura", "italy"): ["Francesco Joyce Anacoura"],
    ("boschilia", "brazil"): ["Gabriel Boschilia"],
    ("gabriel magalhaes", "brazil"): ["Gabriel"],
    ("johnny heitinga", "netherlands"): ["John Heitinga"],
    ("trezeguet", "egypt"): ["Mahmoud Trezeguet"],
    ("maximiliano pereira", "uruguay"): ["Maxi Pereira"],
    ("nathaniel phillips", "england"): ["Nat Phillips"],
    ("odin thiago holm", "norway"): ["Odin Holm"],
    ("papiss cisse", "senegal"): ["Papiss Demba Cissé"],
    ("rasmus nissen kristensen", "denmark"): ["Rasmus Kristensen"],
    ("henrique sereno", "portugal"): ["Sereno"],
    ("silvestre varela", "portugal"): ["Varela"],
    ("zaidu sanusi", "nigeria"): ["Zaidu"],
}


def _merge_alias_lists(existing, incoming, primary_name):
    out = []
    seen = set()
    clean_primary = collapse_whitespace(primary_name)
    for src in (existing or [], incoming or []):
        for a in src:
            a_str = collapse_whitespace(a)
            if not a_str or a_str == clean_primary:
                continue
            k = a_str.lower()
            if k not in seen:
                seen.add(k)
                out.append(a_str)
    return out


def _load_local_transfermarkt_player_ids(base_dir):
    """
    Collects authoritative Transfermarkt player_ids and metadata from tracked local
    datasets so enrichment preserves real numeric IDs even when Kaggle CSVs are absent.
    Returns:
      - by_id: dict[int, dict(Name, Nationality, Position, MarketValue, Aliases)]
      - by_name_nat_pos: dict[(norm_name, norm_nat, norm_pos), list[int]]
      - by_name_nat: dict[(norm_name, norm_nat), list[int]]
      - by_name: dict[norm_name, list[int]]
    """
    by_id = {}

    def _upsert(pid, name, nat="", pos="", mv=0, alias=None, authoritative_meta=False):
        pid = normalize_entity_id(pid)
        if not is_numeric_entity_id(pid):
            return
        name = collapse_whitespace(name)
        name = re.sub(r"\s*\(\d+\)$", "", name).strip()
        if not name:
            return
        nat = canonicalize_country(str(nat or "").strip())
        pos = to_macro_pos(str(pos or "").strip())
        mv = int(float(mv or 0))
        rec = by_id.get(pid)
        if rec is None:
            rec = {
                "player_id": pid,
                "Name": name,
                "Nationality": nat,
                "Position": pos,
                "MarketValue": mv,
                "Aliases": [],
                "authoritative_meta": bool(authoritative_meta),
            }
            if alias and alias != name:
                rec["Aliases"].append(alias)
            by_id[pid] = rec
        else:
            if authoritative_meta:
                rec["authoritative_meta"] = True
            # Prefer more specific/longer full name (e.g., "Gabriel Magalhães" over "Gabriel")
            if len(name) > len(rec["Name"]) and normalize_name(rec["Name"]) in normalize_name(name):
                rec["Aliases"] = _merge_alias_lists(rec["Aliases"], [rec["Name"]], name)
                rec["Name"] = name
            elif name != rec["Name"]:
                rec["Aliases"] = _merge_alias_lists(rec["Aliases"], [name], rec["Name"])
            if alias and alias != rec["Name"]:
                rec["Aliases"] = _merge_alias_lists(rec["Aliases"], [alias], rec["Name"])
            if not rec["Nationality"] and nat:
                rec["Nationality"] = nat
            if (not rec["Position"] or rec["Position"] == "Player") and pos and pos != "Player":
                rec["Position"] = pos
            if mv > rec["MarketValue"]:
                rec["MarketValue"] = mv

    # 1. data/player_career_stats_summary.json
    stats_path = os.path.join(base_dir, "data", "player_career_stats_summary.json")
    if os.path.exists(stats_path):
        try:
            with open(stats_path, encoding="utf-8") as f:
                stats_data = json.load(f)
            for pid_str, prof in (stats_data.get("profiles") or {}).items():
                if isinstance(prof, dict):
                    _upsert(
                        prof.get("player_id", pid_str),
                        prof.get("name", ""),
                        prof.get("nationality", ""),
                        prof.get("position", ""),
                        prof.get("peak_market_value", 0),
                        authoritative_meta=True,
                    )
        except Exception:
            pass

    # 2. daily_linem_up_games.csv (contains real Transfermarkt player_id including 435338 Gabriel Magalhães)
    lu_path = os.path.join(base_dir, "daily_linem_up_games.csv")
    if os.path.exists(lu_path):
        try:
            with open(lu_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    for col in ("home_lineup", "away_lineup"):
                        for p in json.loads(row.get(col) or "[]"):
                            if isinstance(p, dict):
                                _upsert(
                                    p.get("player_id"),
                                    p.get("player_name") or p.get("autocomplete_name"),
                                    p.get("nationality", ""),
                                    p.get("position", ""),
                                    p.get("market_value", 0),
                                    alias=p.get("autocomplete_name"),
                                    authoritative_meta=True,
                                )
        except Exception:
            pass

    # 3. daily_destination_games.csv
    dest_path = os.path.join(base_dir, "daily_destination_games.csv")
    if os.path.exists(dest_path):
        try:
            with open(dest_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _upsert(
                        row.get("player_id"),
                        row.get("player_name"),
                        row.get("country_of_citizenship", ""),
                        row.get("position", ""),
                        row.get("market_value_in_eur", 0),
                        authoritative_meta=True,
                    )
        except Exception:
            pass

    # 4. daily_played_with_games.csv
    pw_path = os.path.join(base_dir, "daily_played_with_games.csv")
    if os.path.exists(pw_path):
        try:
            with open(pw_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _upsert(
                        row.get("mystery_id"),
                        row.get("mystery_player"),
                        row.get("mystery_nationality", ""),
                        row.get("mystery_position", ""),
                        row.get("mystery_peak_value", 0),
                        authoritative_meta=True,
                    )
                    _upsert(
                        row.get("teammate_id"),
                        row.get("teammate_name"),
                        row.get("teammate_nationality", ""),
                        row.get("teammate_position", ""),
                        0,
                        authoritative_meta=True,
                    )
        except Exception:
            pass

    # 5. daily_anyone_but_games.csv
    ab_path = os.path.join(base_dir, "daily_anyone_but_games.csv")
    if os.path.exists(ab_path):
        try:
            with open(ab_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _upsert(row.get("excluded_player_id"), row.get("excluded_player"))
        except Exception:
            pass

    # 6. .player_career_db.pkl (101,123 Transfermarkt player_id -> name mappings)
    # Note: db[1] is keyed by display name only and mixes homonyms, so we never attach
    # name-keyed nationality/position from db[1] onto numeric Transfermarkt IDs.
    pkl_path = os.path.join(base_dir, ".player_career_db.pkl")
    if os.path.exists(pkl_path):
        try:
            with open(pkl_path, "rb") as f:
                db = pickle.load(f)
            if isinstance(db, tuple) and len(db) >= 4 and isinstance(db[3], dict):
                for pid, pname in db[3].items():
                    _upsert(pid, pname, "", "", 0, authoritative_meta=False)
        except Exception:
            pass

    by_name_nat_pos = {}
    by_name_nat = {}
    by_name = {}
    for pid, rec in by_id.items():
        names = [rec["Name"]] + list(rec.get("Aliases") or [])
        n_nat = normalize_name(rec["Nationality"])
        n_pos = normalize_name(rec["Position"])
        for nm in names:
            n_nm = normalize_name(nm)
            if not n_nm:
                continue
            by_name.setdefault(n_nm, [])
            if pid not in by_name[n_nm]:
                by_name[n_nm].append(pid)
            if n_nat:
                by_name_nat.setdefault((n_nm, n_nat), [])
                if pid not in by_name_nat[(n_nm, n_nat)]:
                    by_name_nat[(n_nm, n_nat)].append(pid)
                if n_pos and n_pos != "player":
                    by_name_nat_pos.setdefault((n_nm, n_nat, n_pos), [])
                    if pid not in by_name_nat_pos[(n_nm, n_nat, n_pos)]:
                        by_name_nat_pos[(n_nm, n_nat, n_pos)].append(pid)

    return by_id, by_name_nat_pos, by_name_nat, by_name


def _load_verified_stats_peak_market_values(base_dir):
    """Loads verified Transfermarkt peak_market_value keyed strictly by numeric player_id from player_career_stats_summary.json."""
    stats_path = os.path.join(base_dir, "data", "player_career_stats_summary.json")
    out = {}
    if not os.path.exists(stats_path):
        return out
    try:
        with open(stats_path, encoding="utf-8") as f:
            stats_data = json.load(f)
        for pid_str, prof in (stats_data.get("profiles") or {}).items():
            if not isinstance(prof, dict):
                continue
            pid = normalize_entity_id(prof.get("player_id", pid_str))
            if not is_numeric_entity_id(pid):
                continue
            raw_pmv = prof.get("peak_market_value")
            if raw_pmv is None:
                continue
            try:
                pmv_int = int(float(raw_pmv))
            except (TypeError, ValueError):
                continue
            if pmv_int > 0:
                out[pid] = pmv_int
    except Exception:
        pass
    return out


def _load_wikidata_metadata_cache(base_dir):
    """Loads cached CC0 Wikidata P2446 (Transfermarkt player_id) metadata keyed strictly by numeric ID."""
    cache_path = os.path.join(base_dir, "data", "wikidata_player_metadata_cache.json")
    out = {}
    if not os.path.exists(cache_path):
        return out
    try:
        with open(cache_path, encoding="utf-8") as f:
            raw = json.load(f)
        if isinstance(raw, dict):
            for pid_str, rec in raw.items():
                pid = normalize_entity_id(pid_str)
                if not is_numeric_entity_id(pid) or not isinstance(rec, dict):
                    continue
                nat = canonicalize_country(str(rec.get("Nationality") or "").strip())
                pos = to_macro_pos(str(rec.get("Position") or "").strip(), log_missing=False)
                out[pid] = {
                    "Nationality": nat,
                    "Position": pos if pos != "Player" else "",
                }
    except Exception:
        pass
    return out


def _load_player_metadata_overrides(base_dir):
    """Loads versioned player metadata overrides keyed by canonical player_id (numeric or custom:player:*)."""
    override_path = os.path.join(base_dir, "data", "player_metadata_overrides.json")
    out = {}
    if not os.path.exists(override_path):
        return out
    try:
        with open(override_path, encoding="utf-8") as f:
            raw = json.load(f)
        if isinstance(raw, dict):
            for pid_str, rec in raw.items():
                if not isinstance(rec, dict):
                    continue
                nat = canonicalize_country(str(rec.get("Nationality") or "").strip())
                pos = to_macro_pos(str(rec.get("Position") or "").strip(), log_missing=False)
                disambig = collapse_whitespace(str(rec.get("Disambiguator") or ""))
                out[str(pid_str).strip()] = {
                    "Nationality": nat,
                    "Position": pos if pos != "Player" else "",
                    "Disambiguator": disambig,
                }
    except Exception:
        pass
    return out


def apply_player_metadata_override(pid, nationality, macro_pos, metadata_overrides_by_id):
    """Applies ID-keyed overrides from player_metadata_overrides.json over existing non-empty metadata."""
    if pid is None or not metadata_overrides_by_id:
        return nationality, macro_pos, False
    orec = metadata_overrides_by_id.get(str(pid).strip())
    if not isinstance(orec, dict):
        return nationality, macro_pos, False
    applied = False
    o_nat = canonicalize_country(str(orec.get("Nationality") or "").strip())
    if o_nat:
        nationality = o_nat
        applied = True
    o_pos = to_macro_pos(str(orec.get("Position") or "").strip(), log_missing=False)
    if o_pos and o_pos != "Player":
        macro_pos = o_pos
        applied = True
    return nationality, macro_pos, applied


def _load_extra_clubs_by_id(base_dir, hist_careers=None):
    """Loads fallback senior clubs keyed by str(player_id) from historical_careers.json and player_career_stats_summary.json."""
    extra_clubs = collections.defaultdict(list)

    def _add_clubs(pid_val, clubs_iter):
        norm_pid = normalize_entity_id(pid_val)
        if norm_pid is None:
            return
        pk = str(norm_pid)
        seen = {normalize_name(c) for c in extra_clubs[pk]}
        for club in clubs_iter or ():
            cname = collapse_whitespace(str(club or ""))
            cnorm = normalize_name(cname)
            if cname and cnorm and cnorm not in seen:
                extra_clubs[pk].append(cname)
                seen.add(cnorm)

    if isinstance(hist_careers, dict):
        for _name, info in hist_careers.items():
            if isinstance(info, dict) and info.get("player_id") is not None:
                _add_clubs(info.get("player_id"), info.get("clubs"))

    stats_path = os.path.join(base_dir, "data", "player_career_stats_summary.json")
    if os.path.exists(stats_path):
        try:
            with open(stats_path, encoding="utf-8") as f:
                stats_data = json.load(f)
            for pid_str, prof in (stats_data.get("profiles") or {}).items():
                if not isinstance(prof, dict):
                    continue
                club_info = prof.get("club") or {}
                if not isinstance(club_info, dict):
                    continue
                clubs_list = list(club_info.get("clubs") or [])
                primary_club = club_info.get("primary_club")
                if primary_club and primary_club not in clubs_list:
                    clubs_list.insert(0, primary_club)
                _add_clubs(prof.get("player_id", pid_str), clubs_list)
        except Exception:
            pass

    return dict(extra_clubs)


YOUTH_OR_RESERVE_CLUB_RE = re.compile(
    r"(?:\b(?:u\d{2}|y\d{2}|s\d{2}|b|ii|iii|jgd|jun|giov|youth|reserves?|akademie|aka|23)\b|\s+u\d{2}$)",
    re.IGNORECASE,
)


def _load_club_prominence_and_pkl_clubs(base_dir):
    """Loads club market values from all_clubs.json and player_id -> clubs from .player_career_db.pkl."""
    club_mv_by_norm = {}
    clubs_path = os.path.join(base_dir, "all_clubs.json")
    if os.path.exists(clubs_path):
        try:
            with open(clubs_path, encoding="utf-8") as f:
                clubs_data = json.load(f)
            for c in clubs_data:
                if not isinstance(c, dict):
                    continue
                mv = int(float(c.get("market_value") or 0))
                for nm in [c.get("name", "")] + list(c.get("aliases") or []):
                    k = normalize_name(nm)
                    if k and mv > club_mv_by_norm.get(k, 0):
                        club_mv_by_norm[k] = mv
        except Exception:
            pass

    pkl_clubs_by_id = {}
    pkl_path = os.path.join(base_dir, ".player_career_db.pkl")
    if os.path.exists(pkl_path):
        try:
            with open(pkl_path, "rb") as f:
                db = pickle.load(f)
            if isinstance(db, tuple) and len(db) >= 5 and isinstance(db[4], dict):
                for pid, club_set in db[4].items():
                    norm_pid = normalize_entity_id(pid)
                    if is_numeric_entity_id(norm_pid) and club_set:
                        pkl_clubs_by_id[norm_pid] = {
                            str(c).strip() for c in club_set if str(c).strip()
                        }
        except Exception:
            pass

    return club_mv_by_norm, pkl_clubs_by_id


# Verified .player_catalog_cache.json anomalies whose cache club histories carry wrong
# namesake nationality/position metadata (Aldair 4151 -> Guinea-Bissau/Attack; Jorginho 102017 -> Brazil).
HOMONYM_CACHE_ANOMALY_ALLOWLIST = frozenset({4151, 102017})


def _load_catalog_cache_records(base_dir):
    """Loads cached player profiles from .player_catalog_cache.json when present."""
    cache_path = os.path.join(base_dir, ".player_catalog_cache.json")
    if not os.path.exists(cache_path):
        return []
    try:
        with open(cache_path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except Exception:
        return []


def reconcile_homonym_metadata_from_cache(
    players_by_id,
    pkl_clubs_by_id,
    catalog_cache_records,
    *,
    country_norms=None,
    authoritative_meta_pids=None,
    allowlist_ids=HOMONYM_CACHE_ANOMALY_ALLOWLIST,
    club_cleaner=None,
):
    """Deterministically reconcile swapped Nationality/Position across numeric homonym groups.

    Matches numeric homonyms against .player_catalog_cache.json by normalized name and at least
    2 unique overlapping senior clubs from .player_career_db.pkl. Updates Nationality and broad
    Position (via to_macro_pos) only when a single cache record wins with strictly higher club
    overlap, its nationality belongs to the homonym group's nationality set and differs from the
    current nationality, and the player_id is neither allowlisted nor already authoritative.
    """
    if not players_by_id or not pkl_clubs_by_id or not catalog_cache_records:
        return 0

    if club_cleaner is None:
        try:
            from build_player_chain_datasets import clean_club_name as _clean_club_name

            club_cleaner = _clean_club_name
        except Exception:
            club_cleaner = None

    if country_norms is None:
        country_norms = _build_country_norm_set(players_by_id.values())
    allowlist = {int(x) for x in (allowlist_ids or ())}
    auth_pids = {str(x) for x in (authoritative_meta_pids or ())}

    by_norm = collections.defaultdict(list)
    for rec in players_by_id.values():
        if not isinstance(rec, dict):
            continue
        pid = normalize_entity_id(rec.get("player_id"))
        if not is_numeric_entity_id(pid):
            continue
        nm = normalize_name(rec.get("Name", ""))
        if nm:
            by_norm[nm].append(rec)

    homonym_groups = {nm: recs for nm, recs in by_norm.items() if len(recs) >= 2}
    if not homonym_groups:
        return 0

    def _norm_club_set(raw_clubs):
        clubs_out = set()
        for raw_c in raw_clubs:
            c_str = str(raw_c or "").strip()
            if not c_str:
                continue
            cleaned = (club_cleaner(c_str) or c_str) if club_cleaner is not None else c_str
            nc = normalize_name(cleaned)
            if nc and nc not in country_norms:
                clubs_out.add(nc)
        return clubs_out

    cache_by_norm = collections.defaultdict(list)
    for c in catalog_cache_records:
        if not isinstance(c, dict):
            continue
        cn = normalize_name(c.get("Name") or c.get("norm_name") or "")
        if cn and cn in homonym_groups:
            clubs_raw = c.get("Clubs") or ""
            if isinstance(clubs_raw, str):
                parts = [x.strip() for x in clubs_raw.split(",") if x.strip()]
            elif isinstance(clubs_raw, (list, tuple, set)):
                parts = list(clubs_raw)
            else:
                parts = []
            c_clubs = _norm_club_set(parts)
            if len(c_clubs) < 2:
                continue
            c_nat = normalize_nationality(str(c.get("Nationality") or "").strip())
            c_pos = to_macro_pos(str(c.get("Position") or "").strip(), log_missing=False)
            cache_by_norm[cn].append((c_clubs, c_nat, c_pos))

    reconciled = 0
    for nm, recs in homonym_groups.items():
        cands = cache_by_norm.get(nm)
        if not cands:
            continue
        group_nats = {
            normalize_nationality(str(r.get("Nationality") or "").strip())
            for r in recs
            if normalize_nationality(str(r.get("Nationality") or "").strip())
        }
        if len(group_nats) < 2:
            continue

        for rec in recs:
            pid = normalize_entity_id(rec.get("player_id"))
            if not is_numeric_entity_id(pid) or pid in allowlist or str(pid) in auth_pids:
                continue
            p_clubs = _norm_club_set(pkl_clubs_by_id.get(pid) or ())
            if len(p_clubs) < 2:
                continue

            best_ov = 0
            best_cands = []
            for c_clubs, c_nat, c_pos in cands:
                ov = len(p_clubs & c_clubs)
                if ov < 2:
                    continue
                if ov > best_ov:
                    best_ov = ov
                    best_cands = [(c_nat, c_pos)]
                elif ov == best_ov:
                    best_cands.append((c_nat, c_pos))

            # Strictly higher single-record winner required (no ties)
            if len(best_cands) != 1:
                continue

            win_nat, win_pos = best_cands[0]
            cur_nat = normalize_nationality(str(rec.get("Nationality") or "").strip())
            if not win_nat or win_nat not in group_nats or win_nat == cur_nat:
                continue

            rec["Nationality"] = win_nat
            if win_pos and win_pos != "Player":
                rec["Position"] = win_pos
            reconciled += 1

    return reconciled


def _build_country_norm_set(players_iterable):
    """Builds a normalized set of country / national team names to filter out when picking player clubs."""
    countries = set()
    for p in players_iterable:
        nat = canonicalize_country(str(p.get("Nationality") or "").strip())
        if nat:
            countries.add(normalize_name(nat))
    # Common national team / country aliases that may appear in career DB club sets
    for extra in (
        "england",
        "scotland",
        "wales",
        "northern ireland",
        "brazil",
        "argentina",
        "spain",
        "portugal",
        "france",
        "germany",
        "italy",
        "netherlands",
        "belgium",
        "turkey",
        "angola",
        "mexico",
        "uruguay",
        "colombia",
        "chile",
        "croatia",
        "serbia",
        "russia",
        "ukraine",
        "denmark",
        "sweden",
        "norway",
        "poland",
        "united states",
        "usa",
        "south korea",
        "japan",
        "nigeria",
        "ghana",
        "senegal",
        "morocco",
        "egypt",
        "ivory coast",
        "cameroon",
        "algeria",
        "mali",
        "romania",
        "greece",
        "switzerland",
        "austria",
        "czech republic",
        "hungary",
        "bosnia and herzegovina",
    ):
        countries.add(normalize_name(extra))
    return countries


def _player_senior_clubs(pid, pkl_clubs_by_id, country_norms):
    if not is_numeric_entity_id(pid):
        return []
    raw_clubs = pkl_clubs_by_id.get(pid) or set()
    return [c for c in raw_clubs if normalize_name(c) not in country_norms]


def _player_club_prominence(pid, pkl_clubs_by_id, club_mv_by_norm, country_norms):
    clubs = _player_senior_clubs(pid, pkl_clubs_by_id, country_norms)
    if not clubs:
        return (0, 0)
    max_mv = max((club_mv_by_norm.get(normalize_name(c), 0) for c in clubs), default=0)
    senior_cnt = sum(1 for c in clubs if not YOUTH_OR_RESERVE_CLUB_RE.search(c))
    return (max_mv, senior_cnt)


def resolve_legend_player_id(
    legend_name,
    legend_nat,
    legend_pos,
    players_by_id,
    market_val_by_id,
    pkl_clubs_by_id,
    club_mv_by_norm,
    country_norms,
    legend_clubs=None,
    name_to_pids=None,
    explicit_player_id=None,
):
    """
    Maps an icon or historical_careers.json legend to a SINGLE canonical player_id
    instead of broadcasting tuple valuation floors across homonyms.
    Requires senior club overlap (overlap > 0) before binding to any numeric ID
    when legend_clubs are provided, unless an explicit verified crosswalk player_id
    is supplied.
    """
    if explicit_player_id is not None and str(explicit_player_id).strip():
        norm_explicit = normalize_entity_id(explicit_player_id)
        if norm_explicit is not None:
            return norm_explicit

    norm = normalize_name(legend_name)
    norm_nat = normalize_name(normalize_nationality(legend_nat))
    macro_pos = to_macro_pos(legend_pos)
    norm_pos = normalize_name(macro_pos)
    rb = role_bucket(macro_pos)
    legend_club_norms = {normalize_name(c) for c in (legend_clubs or []) if normalize_name(c)}

    if name_to_pids is not None:
        raw_candidates = [
            players_by_id[pk] for pk in name_to_pids.get(norm, []) if pk in players_by_id
        ]
    else:
        raw_candidates = [
            rec
            for rec in players_by_id.values()
            if norm
            in {
                normalize_name(n)
                for n in ([rec.get("Name", "")] + list(rec.get("Aliases") or []))
                if n
            }
        ]

    candidates = []
    for rec in raw_candidates:
        rec_nat = normalize_name(rec.get("Nationality", ""))
        if norm_nat and rec_nat and rec_nat != norm_nat:
            continue
        rec_pos = to_macro_pos(rec.get("Position", ""))
        if not _is_unknown_pos(macro_pos) and not _is_unknown_pos(rec_pos):
            if role_bucket(rec_pos) != rb:
                continue
        pid = rec["player_id"]
        if legend_club_norms and is_numeric_entity_id(pid):
            p_clubs = {
                normalize_name(c) for c in _player_senior_clubs(pid, pkl_clubs_by_id, country_norms)
            }
            if len(legend_club_norms & p_clubs) == 0:
                continue
        candidates.append(rec)

    if not candidates:
        return make_custom_player_id(legend_name, normalize_nationality(legend_nat), macro_pos)

    def _score(rec):
        pid = rec["player_id"]
        is_num = 1 if is_numeric_entity_id(pid) else 0
        exact_name = 1 if normalize_name(rec.get("Name", "")) == norm else 0
        exact_pos = 1 if normalize_name(to_macro_pos(rec.get("Position", ""))) == norm_pos else 0
        overlap = 0
        if legend_club_norms and is_num:
            p_clubs = {
                normalize_name(c) for c in _player_senior_clubs(pid, pkl_clubs_by_id, country_norms)
            }
            overlap = len(legend_club_norms & p_clubs)
        auth_mv = int(market_val_by_id.get(pid, 0)) if is_num else 0
        max_club_mv, senior_cnt = _player_club_prominence(
            pid, pkl_clubs_by_id, club_mv_by_norm, country_norms
        )
        existing_mv = int(rec.get("MarketValue") or 0)
        return (
            overlap,
            exact_pos,
            exact_name,
            auth_mv,
            max_club_mv,
            senior_cnt,
            is_num,
            existing_mv,
        )

    candidates.sort(key=_score, reverse=True)
    return candidates[0]["player_id"]


def sanitize_cloned_homonym_valuations(
    players_by_id,
    authoritative_mv_by_id,
    legend_pids,
    pkl_clubs_by_id,
    club_mv_by_norm,
    country_norms,
    base_mv_by_id=None,
    threshold=5000000,
):
    """
    Eliminates stale cloned high-tier MarketValue (>= threshold) across same-name homonyms
    that were previously polluted by tuple-keyed valuation floors.
    Retains the valuation only on the authoritative/canonical owner(s) and resets polluted
    non-owners to their authoritative player_id-keyed valuation (or 0).
    """
    base_mv_by_id = base_mv_by_id or {}
    by_name = collections.defaultdict(list)
    for rec in players_by_id.values():
        nm = normalize_name(rec.get("Name", ""))
        if nm:
            by_name[nm].append(rec)

    reset_count = 0
    for _nm, recs in by_name.items():
        if len(recs) < 2:
            continue
        mv_buckets = collections.defaultdict(list)
        for r in recs:
            mv = int(r.get("MarketValue") or 0)
            if mv >= threshold:
                mv_buckets[mv].append(r)

        for mv_val, colliding in mv_buckets.items():
            if len(colliding) < 2:
                continue

            auth_owners = [
                r
                for r in colliding
                if r["player_id"] in legend_pids
                or int(authoritative_mv_by_id.get(r["player_id"], 0)) >= mv_val
            ]
            if auth_owners:
                owner_ids = {r["player_id"] for r in auth_owners}
                for r in colliding:
                    if r["player_id"] not in owner_ids:
                        r["MarketValue"] = int(authoritative_mv_by_id.get(r["player_id"], 0))
                        reset_count += 1
                # If multiple same-name legends tied on an identical flat floor (e.g. two Rafinhas at 80M),
                # keep the floor on the top owner and restore real pre-legend ID-keyed values on the others.
                if len(auth_owners) >= 2:
                    auth_owners.sort(
                        key=lambda r: (
                            int(base_mv_by_id.get(r["player_id"], 0)),
                            _player_club_prominence(
                                r["player_id"], pkl_clubs_by_id, club_mv_by_norm, country_norms
                            ),
                            1 if is_numeric_entity_id(r["player_id"]) else 0,
                        ),
                        reverse=True,
                    )
                    for idx_o, r in enumerate(auth_owners[1:], start=1):
                        real_base = int(base_mv_by_id.get(r["player_id"], 0))
                        if 0 < real_base < mv_val:
                            r["MarketValue"] = real_base
                        else:
                            r["MarketValue"] = max(0, mv_val - idx_o * 1000000)
                        reset_count += 1
                continue

            # No member has an explicit authoritative MV >= mv_val; rank by club prominence.
            scored = []
            for r in colliding:
                pid = r["player_id"]
                max_club_mv, senior_cnt = _player_club_prominence(
                    pid, pkl_clubs_by_id, club_mv_by_norm, country_norms
                )
                is_num = 1 if is_numeric_entity_id(pid) else 0
                auth_mv = int(authoritative_mv_by_id.get(pid, 0))
                scored.append(((auth_mv, max_club_mv, senior_cnt, is_num), r))
            scored.sort(key=lambda x: x[0], reverse=True)

            top_score, top_rec = scored[0]
            # If the top candidate has a distinct real club signal (max_club_mv > 0 or auth_mv > 0),
            # keep mv_val on the single canonical owner and reset the rest; if nobody has club signal,
            # reset all non-owners (or all if tied at 0) so no cloned >= 5M values remain.
            if top_score[0] > 0 or top_score[1] > 0:
                for _sc, r in scored[1:]:
                    r["MarketValue"] = int(authoritative_mv_by_id.get(r["player_id"], 0))
                    reset_count += 1
            else:
                for _sc, r in scored:
                    r["MarketValue"] = int(authoritative_mv_by_id.get(r["player_id"], 0))
                    reset_count += 1

        # Second pass: scrub non-identical high-tier (>= threshold) homonym leaks
        # when another namesake holds a high valuation or is in legend_pids.
        high_or_legend_pids = {
            r["player_id"]
            for r in recs
            if r["player_id"] in legend_pids or int(r.get("MarketValue") or 0) >= threshold
        }
        if len(high_or_legend_pids) >= 2:
            for r in recs:
                pid = r["player_id"]
                mv = int(r.get("MarketValue") or 0)
                if mv < threshold or pid in legend_pids:
                    continue
                auth_mv = int(authoritative_mv_by_id.get(pid, 0))
                if auth_mv >= mv:
                    continue
                max_club_mv, senior_cnt = _player_club_prominence(
                    pid, pkl_clubs_by_id, club_mv_by_norm, country_norms
                )
                if max_club_mv == 0 or senior_cnt == 0:
                    r["MarketValue"] = auth_mv
                    reset_count += 1

    return reset_count


def attach_homonym_disambiguators(
    players,
    pkl_clubs_by_id,
    club_mv_by_norm,
    country_norms,
    metadata_overrides_by_id=None,
    extra_clubs_by_id=None,
    existing_disambig_by_id=None,
):
    """
    Computes a concise, distinct 'Disambiguator' string (explicit override, then most prominent
    unique senior club from .player_career_db.pkl, historical_careers.json, or
    player_career_stats_summary.json, falling back to '#<player_id>') ONLY for players belonging
    to colliding (Name, Nationality, Position) groups. Removes 'Disambiguator' from non-colliding
    players.
    """
    metadata_overrides_by_id = metadata_overrides_by_id or {}
    extra_clubs_by_id = extra_clubs_by_id or {}
    existing_disambig_by_id = existing_disambig_by_id or {}
    for p in players:
        p.pop("Disambiguator", None)

    by_nnp = collections.defaultdict(list)
    for p in players:
        key = (
            normalize_name(p.get("Name", "")),
            canonicalize_country(str(p.get("Nationality") or "").strip()).lower(),
            str(p.get("Position") or "").strip().lower(),
        )
        if key[0]:
            by_nnp[key].append(p)

    disambiguated_groups = 0
    for _key, group in by_nnp.items():
        if len(group) < 2:
            continue
        disambiguated_groups += 1
        # Collect each player's non-national-team clubs (pkl first, then fallback sources)
        member_clubs = {}
        club_freq = collections.Counter()
        for p in group:
            pid = p.get("player_id")
            clubs = _player_senior_clubs(pid, pkl_clubs_by_id, country_norms)
            if not clubs:
                fallback_clubs = extra_clubs_by_id.get(str(pid)) or []
                clubs = [
                    c
                    for c in fallback_clubs
                    if normalize_name(c) and normalize_name(c) not in country_norms
                ]
            member_clubs[str(pid)] = clubs
            for c_norm in {normalize_name(c) for c in clubs}:
                club_freq[c_norm] += 1

        used_labels = set()
        # Assign canonical stars (higher MarketValue) first so they get their most iconic club
        ordered = sorted(
            group,
            key=lambda x: (-int(x.get("MarketValue") or 0), str(x.get("player_id"))),
        )
        for p in ordered:
            pid = p.get("player_id")
            override_rec = metadata_overrides_by_id.get(str(pid).strip()) or {}
            override_disambig = collapse_whitespace(str(override_rec.get("Disambiguator") or ""))
            chosen = ""
            if override_disambig and normalize_name(override_disambig) not in used_labels:
                chosen = override_disambig
                used_labels.add(normalize_name(chosen))
            else:
                clubs = member_clubs.get(str(pid), [])
                ranked_clubs = sorted(
                    clubs,
                    key=lambda c: (
                        0 if club_freq[normalize_name(c)] == 1 else 1,
                        1 if YOUTH_OR_RESERVE_CLUB_RE.search(c) else 0,
                        -club_mv_by_norm.get(normalize_name(c), 0),
                        len(c),
                        c.lower(),
                    ),
                )
                for c in ranked_clubs:
                    if normalize_name(c) not in used_labels:
                        chosen = c
                        used_labels.add(normalize_name(c))
                        break
            if not chosen:
                prev_disambig = collapse_whitespace(
                    str(existing_disambig_by_id.get(str(pid)) or "")
                )
                if (
                    prev_disambig
                    and not prev_disambig.startswith("#")
                    and normalize_name(prev_disambig) not in used_labels
                ):
                    chosen = prev_disambig
                    used_labels.add(normalize_name(chosen))
            if not chosen:
                fallback = f"#{pid}"
                chosen = fallback
                used_labels.add(normalize_name(chosen))
            p["Disambiguator"] = chosen

    return disambiguated_groups


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Enrich all_players.json with strict player_id-keyed market values and homonym disambiguators."
    )
    parser.add_argument(
        "--clean-rebuild",
        action="store_true",
        help="Ignore prior MarketValue values in all_players.json when Kaggle CSVs are available and rebuild strictly from authoritative ID-keyed sources.",
    )
    args = parser.parse_args(argv)

    base_dir = BASE_DIR
    all_players_path = os.path.join(base_dir, "all_players.json")
    historical_path = os.path.join(base_dir, "historical_careers.json")

    print(f"Loading existing all_players.json from {all_players_path}...")
    with open(all_players_path, encoding="utf-8") as f:
        existing_players = json.load(f)
    print(f"Total existing players: {len(existing_players)}")

    # 1. Ingest davidcariboo players, transfers & salimt profiles (if Kaggle cache + pandas available)
    latest_player_file = (
        resolve_kaggle_dataset_file("davidcariboo/player-scores", "players.csv")
        if pd is not None
        else None
    )
    latest_transfer_file = (
        resolve_kaggle_dataset_file("davidcariboo/player-scores", "transfers.csv")
        if pd is not None
        else None
    )
    latest_salimt_file = (
        resolve_kaggle_dataset_file(
            "xfkzujqjvx97n/football-datasets",
            os.path.join("player_profiles", "player_profiles.csv"),
        )
        if pd is not None
        else None
    )

    market_val_by_id = {}  # strict player_id -> autocomplete ranking weight (MarketValue)
    verified_peak_mv_by_id = {}  # strict numeric player_id -> verified Transfermarkt peak_market_value
    nat_lookup_by_name_pos = {}  # (norm_name, norm_pos) -> set of canonical nationalities
    nat_lookup_by_name = {}  # norm_name -> set of canonical nationalities

    def _record_known_nat(raw_name, raw_nat, raw_pos=""):
        canon_nat = normalize_nationality(raw_nat)
        if not canon_nat:
            return
        n_key = normalize_name(raw_name)
        if not n_key:
            return
        nat_lookup_by_name.setdefault(n_key, set()).add(canon_nat)
        if raw_pos:
            p_key = normalize_name(to_macro_pos(raw_pos))
            if p_key and p_key != "player":
                nat_lookup_by_name_pos.setdefault((n_key, p_key), set()).add(canon_nat)

    df_players = None
    if latest_player_file:
        print(f"Loading players from {latest_player_file}...")
        df_players = pd.read_csv(latest_player_file, low_memory=False)
        for _, row in df_players.iterrows():
            raw_name = str(row["name"]) if pd.notna(row["name"]) else ""
            if not raw_name:
                continue
            pid = normalize_entity_id(row.get("player_id"))
            val1 = (
                float(row["highest_market_value_in_eur"])
                if pd.notna(row["highest_market_value_in_eur"])
                else 0.0
            )
            val2 = (
                float(row["market_value_in_eur"]) if pd.notna(row["market_value_in_eur"]) else 0.0
            )
            val = max(val1, val2)

            if is_numeric_entity_id(pid) and val > market_val_by_id.get(pid, 0):
                market_val_by_id[pid] = int(val)
            if is_numeric_entity_id(pid) and val1 > verified_peak_mv_by_id.get(pid, 0):
                verified_peak_mv_by_id[pid] = int(val1)

            canon_nat = (
                normalize_nationality(str(row["country_of_citizenship"]))
                if pd.notna(row["country_of_citizenship"])
                else ""
            )
            raw_pos = str(row["position"]) if pd.notna(row["position"]) else ""
            macro_pos = to_macro_pos(raw_pos)
            _record_known_nat(raw_name, canon_nat, macro_pos)

    if latest_salimt_file:
        print(f"Loading salimt profiles from {latest_salimt_file}...")
        df_salimt = pd.read_csv(
            latest_salimt_file, usecols=["player_name", "citizenship", "position"], low_memory=False
        )
        for _, row in df_salimt.iterrows():
            raw_name = str(row["player_name"]) if pd.notna(row["player_name"]) else ""
            if not raw_name or raw_name == "nan":
                continue
            raw_nat = str(row["citizenship"]) if pd.notna(row["citizenship"]) else ""
            raw_pos = str(row["position"]) if pd.notna(row["position"]) else ""
            _record_known_nat(raw_name, raw_nat, raw_pos)

    # 2. Ingest davidcariboo transfers (transfer_fee as valuation floor, keyed strictly by player_id)
    if latest_transfer_file:
        print(f"Loading transfer fees from {latest_transfer_file}...")
        df_transfers = pd.read_csv(latest_transfer_file, low_memory=False)
        df_transfers["transfer_fee"] = pd.to_numeric(
            df_transfers["transfer_fee"], errors="coerce"
        ).fillna(0.0)
        for _, row in df_transfers.iterrows():
            fee = float(row["transfer_fee"])
            if fee <= 0:
                continue
            pid = normalize_entity_id(row.get("player_id"))
            if is_numeric_entity_id(pid) and fee > market_val_by_id.get(pid, 0):
                market_val_by_id[pid] = int(fee)

    # 3. Load all-time historical icons & historical_careers.json metadata (applied to single resolved player_id in Step 4d)
    top_tier_icons = {
        ("Lionel Messi", "Argentina", "Attack"): 180000000,
        ("Cristiano Ronaldo", "Portugal", "Attack"): 180000000,
        ("Pelé", "Brazil", "Attack"): 180000000,
        ("Diego Maradona", "Argentina", "Attack"): 180000000,
        ("Johan Cruyff", "Netherlands", "Attack"): 170000000,
        ("Zinedine Zidane", "France", "Midfield"): 170000000,
        ("Zinédine Zidane", "France", "Midfield"): 170000000,
        ("Ronaldo", "Brazil", "Attack"): 170000000,
        ("Ronaldinho", "Brazil", "Attack"): 160000000,
        ("Franz Beckenbauer", "Germany", "Defender"): 160000000,
        ("Alfredo Di Stéfano", "Argentina", "Attack"): 150000000,
        ("Ferenc Puskás", "Hungary", "Attack"): 150000000,
        ("Michel Platini", "France", "Midfield"): 150000000,
        ("Gerd Müller", "Germany", "Attack"): 150000000,
        ("Marco van Basten", "Netherlands", "Attack"): 150000000,
        ("Paolo Maldini", "Italy", "Defender"): 150000000,
        ("Roberto Baggio", "Italy", "Attack"): 140000000,
        ("Thierry Henry", "France", "Attack"): 140000000,
        ("Kaká", "Brazil", "Midfield"): 140000000,
        ("Andrés Iniesta", "Spain", "Midfield"): 140000000,
        ("Xavi", "Spain", "Midfield"): 140000000,
        ("Dennis Bergkamp", "Netherlands", "Attack"): 130000000,
        ("David Beckham", "England", "Midfield"): 130000000,
        ("Ruud Gullit", "Netherlands", "Midfield"): 130000000,
        ("George Best", "Northern Ireland", "Attack"): 130000000,
        ("Garrincha", "Brazil", "Attack"): 130000000,
        ("Eusébio", "Portugal", "Attack"): 130000000,
        ("Lev Yashin", "Russia", "Goalkeeper"): 120000000,
        ("Franco Baresi", "Italy", "Defender"): 120000000,
        ("Bobby Charlton", "England", "Midfield"): 120000000,
        ("Lothar Matthäus", "Germany", "Midfield"): 120000000,
        ("Gianluigi Buffon", "Italy", "Goalkeeper"): 120000000,
        ("Iker Casillas", "Spain", "Goalkeeper"): 120000000,
        ("Wayne Rooney", "England", "Attack"): 120000000,
        ("Raúl", "Spain", "Attack"): 120000000,
        ("Luis Figo", "Portugal", "Attack"): 120000000,
        ("Rivaldo", "Brazil", "Attack"): 120000000,
        ("Romário", "Brazil", "Attack"): 120000000,
        ("Steven Gerrard", "England", "Midfield"): 110000000,
        ("Frank Lampard", "England", "Midfield"): 110000000,
        ("Andrea Pirlo", "Italy", "Midfield"): 110000000,
        ("Carles Puyol", "Spain", "Defender"): 100000000,
        ("Alessandro Del Piero", "Italy", "Attack"): 100000000,
        ("Francesco Totti", "Italy", "Attack"): 100000000,
        ("Didier Drogba", "Ivory Coast", "Attack"): 100000000,
        ("Samuel Eto'o", "Cameroon", "Attack"): 100000000,
        ("Clarence Seedorf", "Netherlands", "Midfield"): 100000000,
        ("Patrick Vieira", "France", "Midfield"): 100000000,
        ("Paul Scholes", "England", "Midfield"): 100000000,
        ("Ryan Giggs", "Wales", "Midfield"): 100000000,
        ("Ruud van Nistelrooy", "Netherlands", "Attack"): 100000000,
        ("Andriy Shevchenko", "Ukraine", "Attack"): 100000000,
        ("Michael Ballack", "Germany", "Midfield"): 100000000,
        ("Pavel Nedvěd", "Czech Republic", "Midfield"): 100000000,
        ("Fabio Cannavaro", "Italy", "Defender"): 100000000,
        ("Roberto Carlos", "Brazil", "Defender"): 100000000,
        ("Cafu", "Brazil", "Defender"): 100000000,
        ("Javier Zanetti", "Argentina", "Defender"): 100000000,
    }

    for icon_name, icon_nat, icon_pos in top_tier_icons:
        _record_known_nat(icon_name, normalize_nationality(icon_nat), icon_pos)

    hist_careers = {}
    if os.path.exists(historical_path):
        with open(historical_path, encoding="utf-8") as f:
            hist_careers = json.load(f)
        for legend_name, info in hist_careers.items():
            canon_hist_nat = normalize_nationality(info.get("nationality", ""))
            macro_pos = to_macro_pos(info.get("position", "Player"))
            _record_known_nat(legend_name, canon_hist_nat, macro_pos)

    # Load local Transfermarkt IDs and club histories from repo datasets
    local_by_id, local_by_nnp, local_by_nn, local_by_name = _load_local_transfermarkt_player_ids(
        base_dir
    )
    wikidata_meta_by_id = _load_wikidata_metadata_cache(base_dir)
    metadata_overrides_by_id = _load_player_metadata_overrides(base_dir)
    club_mv_by_norm, pkl_clubs_by_id = _load_club_prominence_and_pkl_clubs(base_dir)
    print(f"Loaded {len(local_by_id):,} authoritative local Transfermarkt player IDs.")

    # Load verified Transfermarkt peak_market_value strictly from player_career_stats_summary.json
    # (authoritative whenever present so peak_market_value never exceeds verified stats summary)
    stats_peak_mv_by_id = _load_verified_stats_peak_market_values(base_dir)
    for pid, pmv_int in stats_peak_mv_by_id.items():
        verified_peak_mv_by_id[pid] = pmv_int

    # Backfill verified valuation floors from tracked repository CSVs ONLY for players absent
    # from both player_career_stats_summary.json and local Kaggle players.csv.
    tracked_csv_peak_mv_by_id = load_tracked_csv_peak_market_values(root_dir=base_dir)
    tracked_csv_backfilled = 0
    for pid_str, floor_int in tracked_csv_peak_mv_by_id.items():
        norm_pid = normalize_entity_id(pid_str)
        if norm_pid is None or floor_int <= 0:
            continue
        if norm_pid not in verified_peak_mv_by_id:
            verified_peak_mv_by_id[norm_pid] = int(floor_int)
            tracked_csv_backfilled += 1
    if tracked_csv_backfilled:
        print(
            f"Backfilled {tracked_csv_backfilled:,} verified peak_market_value floor(s) from tracked CSVs."
        )

    for pid, lrec in local_by_id.items():
        if lrec["MarketValue"] > market_val_by_id.get(pid, 0):
            market_val_by_id[pid] = int(lrec["MarketValue"])

    def _resolve_blank_nationality(pid=None):
        """Resolves blank nationality strictly by canonical player_id (no name-only homonym guessing)."""
        if pid is not None:
            orec = metadata_overrides_by_id.get(str(pid).strip())
            if orec and orec.get("Nationality"):
                return orec["Nationality"]
        if not is_numeric_entity_id(pid):
            return ""
        lrec = local_by_id.get(pid)
        if lrec and lrec.get("authoritative_meta") and lrec.get("Nationality"):
            return lrec["Nationality"]
        wrec = wikidata_meta_by_id.get(pid)
        if wrec and wrec.get("Nationality"):
            return wrec["Nationality"]
        return ""

    # 4. Deduplicate strictly by player_id (never merging distinct numeric Transfermarkt homonyms)
    players_by_id = {}  # str(player_id) -> player_dict
    tuple_to_pid = {}  # (norm_name, norm_nat, norm_pos) -> str(player_id)
    role_to_pid = {}  # (norm_name, norm_nat, role_bucket) -> str(player_id)
    nn_to_pids = {}  # (norm_name, norm_nat) -> list[str(player_id)]
    claimed_local_ids = set()  # int player_ids already assigned to a player row
    authoritative_meta_pids = set()  # str(player_id) seeded from authoritative per-ID sources

    def _upsert_player(
        pid,
        name,
        nat,
        pos,
        mv,
        aliases=None,
        incoming_is_numeric=None,
        authoritative_mv=False,
        authoritative_meta=False,
    ):
        name = collapse_whitespace(name)
        name = re.sub(r"\s*\(\d+\)$", "", name).strip()
        if not name:
            return
        nat = canonicalize_country(str(nat or "").strip())
        macro_pos = to_macro_pos(pos)
        norm = normalize_name(name)
        norm_nat = normalize_name(nat)
        norm_pos = normalize_name(macro_pos)
        rb = role_bucket(macro_pos)
        if incoming_is_numeric is None:
            incoming_is_numeric = is_numeric_entity_id(pid)

        # Strict player_id-keyed valuation only (no tuple floor broadcasting across homonyms)
        if is_numeric_entity_id(pid) and pid in market_val_by_id:
            val_int = (
                max(int(mv or 0), int(market_val_by_id[pid]))
                if authoritative_mv
                else int(market_val_by_id[pid])
            )
        else:
            val_int = int(mv or 0)

        pid_key = str(pid)
        extra_aliases = [collapse_whitespace(a) for a in (aliases or [])]
        known_al = KNOWN_PLAYER_ALIASES.get((norm, norm_nat))
        if known_al:
            extra_aliases.extend(known_al)

        verified_pmv = (
            int(verified_peak_mv_by_id[pid]) if verified_peak_mv_by_id.get(pid, 0) > 0 else None
        )

        if pid_key not in players_by_id:
            rec = {
                "player_id": pid,
                "Name": name,
                "Nationality": nat,
                "Position": macro_pos,
                "MarketValue": val_int,
                "autocomplete_weight": val_int,
                "peak_market_value": verified_pmv,
            }
            merged_al = _merge_alias_lists([], extra_aliases, rec["Name"])
            if merged_al:
                rec["Aliases"] = merged_al
            players_by_id[pid_key] = rec
            if authoritative_meta:
                authoritative_meta_pids.add(pid_key)
            if is_numeric_entity_id(pid):
                claimed_local_ids.add(pid)
            tkey = (norm, norm_nat, norm_pos)
            if tkey not in tuple_to_pid or (
                is_numeric_entity_id(pid)
                and not is_numeric_entity_id(players_by_id[tuple_to_pid[tkey]]["player_id"])
            ):
                tuple_to_pid[tkey] = pid_key
            rkey = (norm, norm_nat, rb)
            if rkey not in role_to_pid or (
                is_numeric_entity_id(pid)
                and not is_numeric_entity_id(players_by_id[role_to_pid[rkey]]["player_id"])
            ):
                role_to_pid[rkey] = pid_key
            nn_key = (norm, norm_nat)
            if pid_key not in nn_to_pids.setdefault(nn_key, []):
                nn_to_pids[nn_key].append(pid_key)
        else:
            existing = players_by_id[pid_key]
            existing_is_num = is_numeric_entity_id(existing["player_id"])
            existing_has_auth_meta = pid_key in authoritative_meta_pids
            if authoritative_meta:
                authoritative_meta_pids.add(pid_key)
            if authoritative_mv:
                if val_int > existing["MarketValue"]:
                    existing["MarketValue"] = val_int
            elif is_numeric_entity_id(pid) and pid in market_val_by_id:
                existing["MarketValue"] = int(market_val_by_id[pid])
            elif val_int > existing["MarketValue"]:
                existing["MarketValue"] = val_int
                # Preserve authoritative per-ID positions when merging non-authoritative rows
                if (
                    not existing_has_auth_meta
                    and (incoming_is_numeric or not existing_is_num)
                    and macro_pos
                    and macro_pos != "Player"
                ):
                    existing["Position"] = macro_pos
            existing["autocomplete_weight"] = existing["MarketValue"]
            existing["peak_market_value"] = (
                int(verified_peak_mv_by_id[existing["player_id"]])
                if verified_peak_mv_by_id.get(existing["player_id"], 0) > 0
                else None
            )
            if not existing["Nationality"] and nat:
                existing["Nationality"] = nat
            if (
                not existing["Position"] or existing["Position"] == "Player"
            ) and macro_pos != "Player":
                existing["Position"] = macro_pos
            if len(name) > len(existing["Name"]) and normalize_name(existing["Name"]) in norm:
                extra_aliases.append(existing["Name"])
                existing["Name"] = name
            elif name != existing["Name"]:
                extra_aliases.append(name)
            merged_al = _merge_alias_lists(existing.get("Aliases"), extra_aliases, existing["Name"])
            if merged_al:
                existing["Aliases"] = merged_al

    # 4a. Ingest Kaggle df_players by numeric player_id first if available
    if df_players is not None:
        for _, row in df_players.iterrows():
            raw_name = str(row["name"]) if pd.notna(row["name"]) else ""
            if not raw_name or raw_name == "nan":
                continue
            raw_name = collapse_whitespace(raw_name)
            raw_name = re.sub(r"\s*\(\d+\)$", "", raw_name).strip()
            if not raw_name:
                continue
            pid = normalize_entity_id(row.get("player_id"))
            raw_nat = (
                str(row["country_of_citizenship"])
                if pd.notna(row["country_of_citizenship"])
                else ""
            )
            nat = normalize_nationality(raw_nat)
            pos = str(row["position"]) if pd.notna(row["position"]) else "Player"
            sub_pos = str(row["sub_position"]) if pd.notna(row["sub_position"]) else ""
            display_pos = to_macro_pos(pos if pos != "Player" else sub_pos)
            val1 = (
                float(row["highest_market_value_in_eur"])
                if pd.notna(row["highest_market_value_in_eur"])
                else 0.0
            )
            val2 = (
                float(row["market_value_in_eur"]) if pd.notna(row["market_value_in_eur"]) else 0.0
            )
            val = int(max(val1, val2))
            if not nat:
                nat = _resolve_blank_nationality(pid)
            if pid is None:
                pid = make_custom_player_id(raw_name, nat, display_pos)
            _upsert_player(
                pid, raw_name, nat, display_pos, val, authoritative_mv=True, authoritative_meta=True
            )

    # 4b. Seed ALL numeric IDs from authoritative local_by_id sources
    # (data/player_career_stats_summary.json and daily CSVs) before ingesting all_players.json
    # so Position and Nationality reconcile strictly by numeric player_id while preserving
    # existing canonical display names (with consecutive whitespace collapsed).
    existing_name_by_id = {}
    for p in existing_players:
        ep = normalize_entity_id(p.get("player_id"))
        if is_numeric_entity_id(ep) and ep not in existing_name_by_id:
            en = collapse_whitespace(p.get("Name", ""))
            en = re.sub(r"\s*\(\d+\)$", "", en).strip()
            if en:
                existing_name_by_id[ep] = en

    for pid, lrec in local_by_id.items():
        if lrec.get("authoritative_meta") or lrec["MarketValue"] > 0 or pid == 435338:
            seed_name = existing_name_by_id.get(pid) or lrec["Name"]
            seed_aliases = list(lrec.get("Aliases") or [])
            if lrec["Name"] and lrec["Name"] != seed_name:
                seed_aliases.append(lrec["Name"])
            _upsert_player(
                pid,
                seed_name,
                lrec["Nationality"],
                lrec["Position"],
                lrec["MarketValue"],
                seed_aliases,
                authoritative_mv=bool(lrec["MarketValue"] > 0),
                authoritative_meta=bool(lrec.get("authoritative_meta")),
            )

    # 4c. Ingest existing_players: process numeric Transfermarkt IDs first so they claim
    # their (norm, norm_nat, role_bucket) slots before non-numeric/custom records are resolved.
    numeric_existing = []
    custom_existing = []
    for p in existing_players:
        if is_numeric_entity_id(normalize_entity_id(p.get("player_id"))):
            numeric_existing.append(p)
        else:
            custom_existing.append(p)

    # Hijacked modern Transfermarkt numeric IDs previously polluted by retired-legend name matches.
    # Restore their true modern metadata/market values instead of mutating them into legends.
    hijacked_modern_metadata = {
        48930: {"Nationality": "Portugal", "Position": "Midfield"},
        387925: {"Nationality": "Brazil", "Position": "Goalkeeper"},
        522090: {"Nationality": "Brazil", "Position": "Midfield"},
    }
    hijacked_modern_ids = {
        14133,
        14390,
        24946,
        48930,
        68807,
        71174,
        118714,
        178734,
        194603,
        236886,
        283863,
        296234,
        387925,
        445368,
        466279,
        522090,
        539252,
        640411,
        687347,
        697716,
        719927,
        975128,
        1046580,
        1054542,
        1086479,
        1093922,
        1174407,
        1187784,
        1312154,
    }
    retired_custom_dupes = {
        "custom:player:ronaldo-nazario-brazil-attack",
        "custom:player:dani-carvajal-spain-defender",
        "custom:player:rafael-alcantara-brazil-midfield",
    }

    for p in numeric_existing + custom_existing:
        raw_name = strip_invisible_chars(str(p.get("Name", "")))
        if not raw_name:
            continue
        orig_pid = normalize_entity_id(p.get("player_id"))
        if str(orig_pid) in retired_custom_dupes:
            continue
        nationality = normalize_nationality(str(p.get("Nationality", "")).strip())
        position = str(p.get("Position", "")).strip()

        if is_numeric_entity_id(orig_pid) and orig_pid in hijacked_modern_metadata:
            restored = hijacked_modern_metadata[orig_pid]
            nationality = restored["Nationality"]
            position = restored["Position"]

        macro_pos = to_macro_pos(position, context=f"player_id={orig_pid}, name={raw_name}")
        nationality, macro_pos, _override_applied = apply_player_metadata_override(
            orig_pid, nationality, macro_pos, metadata_overrides_by_id
        )
        mv = int(float(p.get("MarketValue") or p.get("market_value") or 0))
        if is_numeric_entity_id(orig_pid) and orig_pid in hijacked_modern_ids and mv >= 50000000:
            mv = int(market_val_by_id.get(orig_pid, 0))
        norm = normalize_name(raw_name)
        norm_pos = normalize_name(macro_pos)
        if not nationality:
            nationality = _resolve_blank_nationality(orig_pid)
        if not macro_pos or macro_pos == "Player":
            w_pos = (
                (wikidata_meta_by_id.get(orig_pid) or {}).get("Position")
                if is_numeric_entity_id(orig_pid)
                else ""
            )
            if w_pos and w_pos != "Player":
                macro_pos = w_pos
                norm_pos = normalize_name(macro_pos)
        norm_nat = normalize_name(nationality)
        existing_aliases = list(p.get("Aliases") or p.get("aliases") or [])

        # Special case: Gabriel (Brazil, Defender, 75M) is Transfermarkt 435338 (Gabriel Magalhães)
        pid = orig_pid
        orig_is_numeric = is_numeric_entity_id(orig_pid)
        if (
            not orig_is_numeric
            and norm == "gabriel"
            and norm_nat == "brazil"
            and norm_pos == "defender"
            and mv >= 50000000
        ):
            pid = 435338
            raw_name = "Gabriel Magalhães"
            existing_aliases.append("Gabriel")
            orig_is_numeric = True

        if not orig_is_numeric:
            matched_pid = resolve_role_bucket_pid(
                norm=norm,
                norm_nat=norm_nat,
                macro_pos=macro_pos,
                players_by_id=players_by_id,
                role_to_pid=role_to_pid,
                tuple_to_pid=tuple_to_pid,
                local_by_nnp=local_by_nnp,
                local_by_nn=local_by_nn,
                local_by_name=local_by_name,
                local_by_id=local_by_id,
                claimed_local_ids=claimed_local_ids,
                nn_to_pids=nn_to_pids,
            )
            if matched_pid is not None:
                pid = matched_pid
            else:
                if isinstance(orig_pid, str) and orig_pid.startswith("custom:player:"):
                    base_custom = orig_pid
                else:
                    base_custom = make_custom_player_id(raw_name, nationality, macro_pos)
                pid = base_custom
                # Ensure distinct rows with same custom slug (rare) never silently collide
                if str(pid) in players_by_id:
                    existing_rec = players_by_id[str(pid)]
                    if (
                        normalize_name(existing_rec["Name"]) != norm
                        or normalize_name(existing_rec["Nationality"]) != norm_nat
                        or role_bucket(existing_rec["Position"]) != role_bucket(macro_pos)
                    ):
                        suffix = 2
                        while f"{base_custom}-{suffix}" in players_by_id:
                            suffix += 1
                        pid = f"{base_custom}-{suffix}"

        # In clean-rebuild mode with Kaggle CSVs, do not carry over stale existing MarketValues
        effective_mv = 0 if (args.clean_rebuild and df_players is not None) else mv
        _upsert_player(
            pid,
            raw_name,
            nationality,
            macro_pos,
            effective_mv,
            existing_aliases,
            incoming_is_numeric=orig_is_numeric,
            authoritative_mv=False,
        )

    # 4c-ii. Deterministically reconcile numeric homonym Nationality/Position swaps from
    # .player_catalog_cache.json using >= 2 overlapping senior clubs before manual overrides.
    catalog_cache_records = _load_catalog_cache_records(base_dir)
    reconciled_homonyms = reconcile_homonym_metadata_from_cache(
        players_by_id=players_by_id,
        pkl_clubs_by_id=pkl_clubs_by_id,
        catalog_cache_records=catalog_cache_records,
        authoritative_meta_pids=authoritative_meta_pids,
    )
    if reconciled_homonyms:
        print(
            f"Reconciled {reconciled_homonyms} numeric homonym record(s) from .player_catalog_cache.json."
        )

    # Enforce explicit ID-keyed overrides from data/player_metadata_overrides.json over any
    # pre-existing non-empty Nationality/Position seeded in steps 4a-4c.
    for pk, rec in players_by_id.items():
        ov_nat, ov_pos, ov_applied = apply_player_metadata_override(
            rec.get("player_id"),
            rec.get("Nationality", ""),
            rec.get("Position", ""),
            metadata_overrides_by_id,
        )
        if ov_applied:
            rec["Nationality"] = ov_nat
            rec["Position"] = ov_pos
            authoritative_meta_pids.add(pk)

    country_norms = _build_country_norm_set(players_by_id.values())
    legend_pids = set()
    base_mv_by_id = dict(market_val_by_id)

    # Pre-index players_by_id by normalized Name/Alias for O(1) legend resolution
    name_to_pids = collections.defaultdict(list)
    for pk, rec in players_by_id.items():
        for nm in [rec.get("Name", "")] + list(rec.get("Aliases") or []):
            n_nm = normalize_name(nm)
            if n_nm and pk not in name_to_pids[n_nm]:
                name_to_pids[n_nm].append(pk)

    def _index_legend_pid(pid_val, display_name):
        pk = str(pid_val)
        n_nm = normalize_name(display_name)
        if n_nm and pk not in name_to_pids[n_nm]:
            name_to_pids[n_nm].append(pk)

    # 4d. Apply top_tier_icons, guaranteed_legends, and historical_careers.json floors
    # strictly to ONE resolved canonical player_id per icon/legend (never broadcasting to homonyms)
    guaranteed_legends = [
        {"Name": "Pelé", "Nationality": "Brazil", "Position": "Attack", "MarketValue": 180000000},
        {
            "Name": "Diego Maradona",
            "Nationality": "Argentina",
            "Position": "Attack",
            "MarketValue": 180000000,
        },
        {
            "Name": "Johan Cruyff",
            "Nationality": "Netherlands",
            "Position": "Attack",
            "MarketValue": 160000000,
        },
        {
            "Name": "Ronaldo",
            "Nationality": "Brazil",
            "Position": "Attack",
            "MarketValue": 170000000,
            "Aliases": ["Ronaldo Nazário"],
        },
        {
            "Name": "Garrincha",
            "Nationality": "Brazil",
            "Position": "Attack",
            "MarketValue": 130000000,
        },
        {
            "Name": "Lev Yashin",
            "Nationality": "Russia",
            "Position": "Goalkeeper",
            "MarketValue": 120000000,
        },
        {
            "Name": "Alfredo Di Stéfano",
            "Nationality": "Argentina",
            "Position": "Attack",
            "MarketValue": 150000000,
        },
        {
            "Name": "Ferenc Puskás",
            "Nationality": "Hungary",
            "Position": "Attack",
            "MarketValue": 150000000,
        },
        {
            "Name": "Bobby Charlton",
            "Nationality": "England",
            "Position": "Midfield",
            "MarketValue": 120000000,
        },
        {
            "Name": "George Best",
            "Nationality": "Northern Ireland",
            "Position": "Attack",
            "MarketValue": 130000000,
        },
        {
            "Name": "Dino Zoff",
            "Nationality": "Italy",
            "Position": "Goalkeeper",
            "MarketValue": 100000000,
        },
        # Ensure Émerson Conceição (Lille / Benfica, Brazil, Defender) is present in catalog
        {
            "Name": "Émerson Conceição",
            "Nationality": "Brazil",
            "Position": "Defender",
            "MarketValue": 3000000,
        },
    ]

    for (icon_name, icon_nat, icon_pos), icon_val in top_tier_icons.items():
        canon_nat = normalize_nationality(icon_nat)
        macro_pos = to_macro_pos(icon_pos)
        hist_info = hist_careers.get(icon_name) or {}
        target_pid = resolve_legend_player_id(
            icon_name,
            canon_nat,
            macro_pos,
            players_by_id,
            market_val_by_id,
            pkl_clubs_by_id,
            club_mv_by_norm,
            country_norms,
            legend_clubs=hist_info.get("clubs"),
            name_to_pids=name_to_pids,
            explicit_player_id=hist_info.get("player_id"),
        )
        legend_pids.add(target_pid)
        market_val_by_id[target_pid] = max(int(market_val_by_id.get(target_pid, 0)), int(icon_val))
        _upsert_player(
            target_pid,
            icon_name,
            canon_nat,
            macro_pos,
            icon_val,
            incoming_is_numeric=is_numeric_entity_id(target_pid),
            authoritative_mv=True,
        )
        _index_legend_pid(target_pid, icon_name)

    for g in guaranteed_legends:
        g_nat = normalize_nationality(g["Nationality"])
        g_pos = to_macro_pos(g["Position"])
        hist_info = hist_careers.get(g["Name"]) or {}
        target_pid = resolve_legend_player_id(
            g["Name"],
            g_nat,
            g_pos,
            players_by_id,
            market_val_by_id,
            pkl_clubs_by_id,
            club_mv_by_norm,
            country_norms,
            legend_clubs=hist_info.get("clubs"),
            name_to_pids=name_to_pids,
            explicit_player_id=hist_info.get("player_id"),
        )
        legend_pids.add(target_pid)
        market_val_by_id[target_pid] = max(
            int(market_val_by_id.get(target_pid, 0)), int(g["MarketValue"])
        )
        _upsert_player(
            target_pid,
            g["Name"],
            g_nat,
            g_pos,
            g["MarketValue"],
            aliases=g.get("Aliases"),
            incoming_is_numeric=is_numeric_entity_id(target_pid),
            authoritative_mv=True,
        )
        _index_legend_pid(target_pid, g["Name"])

    for legend_name, info in hist_careers.items():
        nat = normalize_nationality(info.get("nationality", ""))
        pos = to_macro_pos(info.get("position", "Player"))
        explicit_pid = info.get("player_id")
        target_pid = resolve_legend_player_id(
            legend_name,
            nat,
            pos,
            players_by_id,
            market_val_by_id,
            pkl_clubs_by_id,
            club_mv_by_norm,
            country_norms,
            legend_clubs=info.get("clubs"),
            name_to_pids=name_to_pids,
            explicit_player_id=explicit_pid,
        )
        legend_pids.add(target_pid)
        market_val_by_id[target_pid] = max(int(market_val_by_id.get(target_pid, 0)), 80000000)
        _upsert_player(
            target_pid,
            legend_name,
            nat,
            pos,
            80000000,
            incoming_is_numeric=is_numeric_entity_id(target_pid),
            authoritative_mv=True,
        )
        # Enforce verified crosswalk nationality & position on custom IDs (e.g. Felix) and
        # non-authoritative numeric records (e.g. Aílton 516 / Cris 3165 previously carrying
        # another namesake's metadata), without contradicting authoritative per-ID metadata
        # already seeded in step 4a/4b/overrides.
        if (
            explicit_pid is not None
            and str(target_pid) in players_by_id
            and (
                not is_numeric_entity_id(target_pid)
                or str(target_pid) not in authoritative_meta_pids
            )
        ):
            if nat:
                players_by_id[str(target_pid)]["Nationality"] = nat
            if pos and pos != "Player":
                players_by_id[str(target_pid)]["Position"] = pos
        _index_legend_pid(target_pid, legend_name)

    # 4e. Sanitize any residual cloned high-tier MarketValue (>= €5M) across same-name homonyms
    sanitized = sanitize_cloned_homonym_valuations(
        players_by_id=players_by_id,
        authoritative_mv_by_id=market_val_by_id,
        legend_pids=legend_pids,
        pkl_clubs_by_id=pkl_clubs_by_id,
        club_mv_by_norm=club_mv_by_norm,
        country_norms=country_norms,
        base_mv_by_id=base_mv_by_id,
    )
    if sanitized:
        print(f"Sanitized {sanitized} cloned high-tier homonym valuation(s).")

    clean_players = list(players_by_id.values())
    for p in clean_players:
        weight = int(p.get("MarketValue") or 0)
        p["MarketValue"] = weight
        p["autocomplete_weight"] = weight
        pid = p.get("player_id")
        p["peak_market_value"] = (
            int(verified_peak_mv_by_id[pid]) if verified_peak_mv_by_id.get(pid, 0) > 0 else None
        )

    # 4f. Attach concise, distinct club disambiguators ONLY to colliding (Name, Nationality, Position) groups
    existing_disambig_by_id = {}
    for p in existing_players:
        ep = normalize_entity_id(p.get("player_id"))
        ed = collapse_whitespace(str(p.get("Disambiguator") or ""))
        if ep is not None and ed and not ed.startswith("#"):
            existing_disambig_by_id[str(ep)] = ed
    extra_clubs_by_id = _load_extra_clubs_by_id(base_dir, hist_careers=hist_careers)
    disambig_groups = attach_homonym_disambiguators(
        clean_players,
        pkl_clubs_by_id=pkl_clubs_by_id,
        club_mv_by_norm=club_mv_by_norm,
        country_norms=country_norms,
        metadata_overrides_by_id=metadata_overrides_by_id,
        extra_clubs_by_id=extra_clubs_by_id,
        existing_disambig_by_id=existing_disambig_by_id,
    )
    print(f"Attached distinct disambiguators to {disambig_groups} colliding homonym group(s).")

    clean_players.sort(
        key=lambda x: (-x["autocomplete_weight"], x["Name"].lower(), str(x["player_id"]))
    )

    enriched_count = sum(1 for p in clean_players if p["MarketValue"] > 0)
    tm_count = sum(1 for p in clean_players if is_numeric_entity_id(p["player_id"]))
    print(
        f"Enriched {enriched_count} / {len(clean_players)} players ({tm_count:,} numeric Transfermarkt IDs, {len(clean_players) - tm_count:,} custom IDs)."
    )
    print("Top 10 players by MarketValue:")
    for p in clean_players[:10]:
        print(
            f"  [{p['player_id']}] {p['Name']} ({p['Nationality']} · {p['Position']}) — €{p['MarketValue']:,}"
        )

    unresolved_pos = [
        p
        for p in clean_players
        if not (p.get("Position") or "").strip() or p.get("Position") == "Player"
    ]
    unresolved_nat = [p for p in clean_players if not (p.get("Nationality") or "").strip()]
    if unresolved_pos or unresolved_nat:
        logger.error(
            "Unresolved player metadata before writing all_players.json: "
            "%d missing/placeholder positions, %d blank nationalities.",
            len(unresolved_pos),
            len(unresolved_nat),
        )

    with open(all_players_path, "w", encoding="utf-8") as f:
        json.dump(clean_players, f, ensure_ascii=False, indent=2)

    print(f"Successfully wrote {len(clean_players)} enriched players to {all_players_path}")


if __name__ == "__main__":
    main()

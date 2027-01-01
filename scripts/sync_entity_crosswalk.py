#!/usr/bin/env python3
"""
scripts/sync_entity_crosswalk.py — Deterministic Cross-Source Entity Crosswalk
==============================================================================
Builds ``data/entity_crosswalk.json`` mapping canonical numeric ``club_id`` and
``player_id`` values from ``all_clubs.json`` and ``all_players.json`` to:
  - ``wikidata_qid``     (via Wikidata CC0 SPARQL P7223 / P2446)
  - ``football_data_id`` (via football-data.org Free Tier / crest registry)
  - ``transfermarkt_id`` (canonical numeric Transfermarkt ID string)

Deterministic resolution rules (mirroring ``scripts/sync_honours_registry.py``):
  1. Primary key: Transfermarkt ID (Wikidata ``P2446`` for players, ``P7223`` for clubs)
     mapped directly to numeric ``player_id`` / ``club_id``.
  2. Secondary disambiguators (only when primary key is absent): normalized name +
     ``data/aliases_config.json`` filtered by ``P569`` date of birth, normalized
     ``P27``/``P1532`` nationality, and ``P413`` position bucket.
  3. Strict homonym rejection: if multiple canonical candidates remain after
     disambiguation, the collision is logged in ``unresolved_homonyms`` for manual
     review in ``data/aliases_config.json`` and the script exits non-zero rather
     than guessing by name alone.

Zero paid APIs or paid datasets are used (stdlib only).
"""

from __future__ import annotations

import argparse
import datetime
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from typing import Any

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.alias_utils import (
    canonicalize_club_key,
    get_club_alias_map,
    get_player_alias_map,
    is_numeric_entity_id,
    load_aliases_config,
    normalize_search_text,
)
from scripts.nationality_utils import normalize_nationality
from scripts.sync_honours_registry import (
    map_wikidata_position_bucket,
    normalize_wikidata_nationality,
)

WIKIDATA_SPARQL_ENDPOINT = "https://query.wikidata.org/sparql"
USER_AGENT = (
    "FootyArcadeCrosswalkSync/1.0 (https://github.com/shahakz11/FootyArcade; CC0 open data)"
)
ARCHIVE_CUTOFF_DATE = "2026-07-01"
DEFAULT_OUTPUT_PATH = os.path.join(PROJECT_ROOT, "data", "entity_crosswalk.json")
TOP5_COMP_CODES = ("PL", "PD", "SA", "BL1", "FL1")
CREST_ID_RE = re.compile(r"crests\.football-data\.org/(\d+)\.(?:png|svg)", re.IGNORECASE)
QID_RE = re.compile(r"(Q\d+)$")


def extract_qid(uri_or_qid: str | None) -> str:
    """Extract canonical Wikidata QID (e.g. 'Q8682') from a URI or raw QID string."""
    raw = str(uri_or_qid or "").strip()
    if not raw:
        return ""
    m = QID_RE.search(raw)
    return m.group(1) if m else ""


def run_sparql_query(
    query: str,
    *,
    retries: int = 3,
    timeout: int = 55,
    user_agent: str = USER_AGENT,
) -> list[dict[str, Any]]:
    """Execute a rate-safe sequential SPARQL query against Wikidata Query Service (CC0 1.0)."""
    payload = urllib.parse.urlencode({"query": query, "format": "json"}).encode("utf-8")
    req = urllib.request.Request(
        WIKIDATA_SPARQL_ENDPOINT,
        data=payload,
        headers={
            "User-Agent": user_agent,
            "Accept": "application/sparql-results+json",
            "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        },
        method="POST",
    )
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                data = json.loads(resp.read().decode("utf-8"))
                return data.get("results", {}).get("bindings", [])
        except urllib.error.HTTPError as exc:
            last_err = exc
            if attempt < retries - 1:
                if exc.code == 429:
                    retry_after = exc.headers.get("Retry-After") if exc.headers else None
                    try:
                        wait_s = max(float(retry_after), 5.0) if retry_after else 30.0
                    except ValueError:
                        wait_s = 30.0
                    time.sleep(min(wait_s, 90.0))
                else:
                    time.sleep(2.5 * (attempt + 1))
        except Exception as exc:
            last_err = exc
            if attempt < retries - 1:
                time.sleep(2.5 * (attempt + 1))
    raise RuntimeError(f"Wikidata SPARQL query failed after {retries} attempts: {last_err}")


def extract_badge_manager_football_data_ids() -> dict[str, int]:
    """Extract normalized club name -> football-data.org team ID from scripts/badge_manager.py."""
    mapping: dict[str, int] = {}
    try:
        from scripts import badge_manager

        crest_map = getattr(badge_manager, "CLUB_BADGE_URLS", None) or getattr(
            badge_manager, "PREDEFINED_BADGES", {}
        )
        if isinstance(crest_map, dict):
            for name, url in crest_map.items():
                m = CREST_ID_RE.search(str(url or ""))
                if not m:
                    continue
                fd_id = int(m.group(1))
                norm = normalize_search_text(name)
                canon = canonicalize_club_key(name)
                if norm:
                    mapping[norm] = fd_id
                if canon:
                    mapping[canon] = fd_id
    except Exception:
        pass
    return mapping


def build_club_lookup_indices(
    all_clubs: list[dict[str, Any]],
    alias_cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build deterministic lookup structures over all_clubs.json."""
    by_id: dict[str, dict[str, Any]] = {}
    by_norm: dict[str, list[dict[str, Any]]] = defaultdict(list)
    by_canon: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for club in all_clubs:
        if not isinstance(club, dict):
            continue
        cid = club.get("club_id")
        if cid is None:
            continue
        cid_str = str(cid).strip()
        if not cid_str:
            continue
        by_id[cid_str] = club
        names = [str(club.get("name") or "").strip()]
        for alias in club.get("aliases") or []:
            if isinstance(alias, str) and alias.strip():
                names.append(alias.strip())
        seen_n: set[str] = set()
        seen_c: set[str] = set()
        for nm in names:
            if not nm:
                continue
            n_key = normalize_search_text(nm)
            c_key = canonicalize_club_key(nm)
            if n_key and n_key not in seen_n:
                by_norm[n_key].append(club)
                seen_n.add(n_key)
            if c_key and c_key not in seen_c:
                by_canon[c_key].append(club)
                seen_c.add(c_key)

    club_alias_map = get_club_alias_map(alias_cfg or {})
    norm_alias_target: dict[str, str] = {}
    for variant, canonical_display in club_alias_map.items():
        v_norm = normalize_search_text(variant)
        if v_norm:
            norm_alias_target[v_norm] = canonical_display

    return {
        "by_id": by_id,
        "by_norm": by_norm,
        "by_canon": by_canon,
        "norm_alias_target": norm_alias_target,
    }


def build_player_lookup_indices(
    all_players: list[dict[str, Any]],
    alias_cfg: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build deterministic lookup structures over all_players.json."""
    by_id: dict[str, dict[str, Any]] = {}
    by_norm: dict[str, list[dict[str, Any]]] = defaultdict(list)

    for player in all_players:
        if not isinstance(player, dict):
            continue
        pid = player.get("player_id")
        if pid is None:
            continue
        pid_str = str(pid).strip()
        if not pid_str:
            continue
        by_id[pid_str] = player
        names = [str(player.get("Name") or "").strip()]
        for alias in player.get("Aliases") or []:
            if isinstance(alias, str) and alias.strip():
                names.append(alias.strip())
        seen_n: set[str] = set()
        for nm in names:
            if not nm:
                continue
            n_key = normalize_search_text(nm)
            if n_key and n_key not in seen_n:
                by_norm[n_key].append(player)
                seen_n.add(n_key)

    player_alias_map = get_player_alias_map(alias_cfg or {})
    norm_alias_target: dict[str, str] = {}
    for variant, canonical_display in player_alias_map.items():
        v_norm = normalize_search_text(variant)
        if v_norm:
            norm_alias_target[v_norm] = canonical_display

    return {
        "by_id": by_id,
        "by_norm": by_norm,
        "norm_alias_target": norm_alias_target,
    }


def resolve_club_candidate(
    *,
    name: str,
    club_indices: dict[str, Any],
    transfermarkt_id: str | int | None = None,
) -> tuple[str, dict[str, Any] | list[str]]:
    """Deterministically resolve a club record against all_clubs.json.

    Returns ``("matched", club_dict)``, ``("ambiguous", [cid, ...])``, or ``("unmatched", [])``.
    """
    by_id = club_indices["by_id"]
    if transfermarkt_id is not None:
        tm_str = str(transfermarkt_id).strip()
        if tm_str and tm_str in by_id:
            return ("matched", by_id[tm_str])

    clean_name = str(name or "").strip()
    if not clean_name:
        return ("unmatched", [])

    # Check aliases_config.json explicit mapping first
    norm_key = normalize_search_text(clean_name)
    alias_target = club_indices["norm_alias_target"].get(norm_key)
    search_names = [alias_target, clean_name] if alias_target else [clean_name]

    for candidate_name in search_names:
        n_key = normalize_search_text(candidate_name)
        c_key = canonicalize_club_key(candidate_name)
        for bucket in (club_indices["by_norm"].get(n_key), club_indices["by_canon"].get(c_key)):
            if not bucket:
                continue
            # Prefer numeric club_id entries if exactly one numeric entry exists
            numeric = [c for c in bucket if is_numeric_entity_id(c.get("club_id"))]
            pool = numeric if numeric else bucket
            if len(pool) == 1:
                return ("matched", pool[0])
            if len(pool) > 1:
                return ("ambiguous", [str(c.get("club_id")) for c in pool])

    return ("unmatched", [])


def resolve_player_candidate(
    *,
    name: str,
    player_indices: dict[str, Any],
    transfermarkt_id: str | int | None = None,
    date_of_birth: str | None = None,
    nationalities: list[str] | None = None,
    position_labels: list[str] | None = None,
) -> tuple[str, dict[str, Any] | list[str]]:
    """Deterministically resolve a player record against all_players.json.

    Primary key: Transfermarkt player_id (Wikidata P2446).
    Secondary disambiguators: DOB (P569), normalized nationality (P27/P1532),
    and position bucket (P413).
    Never guesses on unresolved homonyms: returns ``("ambiguous", [pid, ...])``.
    """
    by_id = player_indices["by_id"]
    if transfermarkt_id is not None:
        tm_str = str(transfermarkt_id).strip()
        if tm_str and tm_str in by_id:
            return ("matched", by_id[tm_str])

    clean_name = str(name or "").strip()
    if not clean_name:
        return ("unmatched", [])

    norm_key = normalize_search_text(clean_name)
    alias_target = player_indices["norm_alias_target"].get(norm_key)
    lookup_key = normalize_search_text(alias_target) if alias_target else norm_key

    candidates = list(player_indices["by_norm"].get(lookup_key) or [])
    if not candidates and alias_target:
        candidates = list(player_indices["by_norm"].get(norm_key) or [])

    if not candidates:
        return ("unmatched", [])

    # Deduplicate candidates by player_id
    deduped: dict[str, dict[str, Any]] = {}
    for cand in candidates:
        deduped[str(cand["player_id"])] = cand
    pool = list(deduped.values())

    if len(pool) == 1:
        # Even for single-name match, verify nationality doesn't directly contradict when provided
        if nationalities:
            norm_nats = {
                normalize_wikidata_nationality(n)
                for n in nationalities
                if normalize_wikidata_nationality(n)
            }
            cand_nat = normalize_nationality(str(pool[0].get("Nationality") or ""))
            if norm_nats and cand_nat and cand_nat not in norm_nats:
                return ("unmatched", [])
        return ("matched", pool[0])

    # Apply secondary disambiguators strictly
    filtered = list(pool)

    # 1. Date of birth (P569) when candidate has BirthDate / date_of_birth / birth_year
    dob_str = str(date_of_birth or "").strip()[:10]
    if dob_str and len(dob_str) >= 4:
        dob_year = dob_str[:4]
        exact_dob = [
            c
            for c in filtered
            if str(c.get("date_of_birth") or c.get("BirthDate") or "").strip()[:10] == dob_str
        ]
        if exact_dob:
            filtered = exact_dob
        else:
            year_dob = [
                c
                for c in filtered
                if str(c.get("date_of_birth") or c.get("BirthDate") or c.get("birth_year") or "")[
                    :4
                ]
                == dob_year
            ]
            if year_dob:
                filtered = year_dob

    if len(filtered) == 1:
        return ("matched", filtered[0])

    # 2. Normalized nationality (P27 / P1532)
    if nationalities:
        norm_nats = {
            normalize_wikidata_nationality(n)
            for n in nationalities
            if normalize_wikidata_nationality(n)
        }
        if norm_nats:
            nat_matches = [
                c
                for c in filtered
                if normalize_nationality(str(c.get("Nationality") or "")) in norm_nats
            ]
            if nat_matches:
                filtered = nat_matches

    if len(filtered) == 1:
        return ("matched", filtered[0])

    # 3. Position bucket (P413)
    if position_labels:
        pos_buckets = map_wikidata_position_bucket(position_labels)
        if pos_buckets:
            pos_matches = [c for c in filtered if str(c.get("Position") or "") in pos_buckets]
            if pos_matches:
                filtered = pos_matches

    if len(filtered) == 1:
        return ("matched", filtered[0])

    # Strict homonym rejection: do NOT guess by name alone
    return ("ambiguous", sorted(str(c["player_id"]) for c in filtered))


def query_wikidata_clubs_by_p7223(
    tm_ids: list[str],
    *,
    batch_size: int = 120,
    sleep_seconds: float = 0.6,
) -> dict[str, dict[str, Any]]:
    """Query Wikidata CC0 SPARQL sequentially for clubs matching Transfermarkt club ID (P7223)."""
    results: dict[str, dict[str, Any]] = {}
    unique_ids = sorted({str(i).strip() for i in tm_ids if str(i).strip().isdigit()})
    for start in range(0, len(unique_ids), batch_size):
        batch = unique_ids[start : start + batch_size]
        values = " ".join(f'"{tid}"' for tid in batch)
        query = f"""
        SELECT ?item ?tmId ?itemLabel WHERE {{
          VALUES ?tmId {{ {values} }}
          ?item wdt:P7223 ?tmId .
          SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
        }}
        """
        bindings = run_sparql_query(query)
        for row in bindings:
            tm_id = str((row.get("tmId") or {}).get("value") or "").strip()
            qid = extract_qid((row.get("item") or {}).get("value"))
            label = str((row.get("itemLabel") or {}).get("value") or "").strip()
            if tm_id and qid and tm_id not in results:
                results[tm_id] = {"wikidata_qid": qid, "label": label}
        if start + batch_size < len(unique_ids) and sleep_seconds > 0:
            time.sleep(sleep_seconds)
    return results


def query_wikidata_players_by_p2446(
    tm_ids: list[str],
    *,
    batch_size: int = 200,
    sleep_seconds: float = 0.6,
) -> dict[str, dict[str, Any]]:
    """Query Wikidata CC0 SPARQL sequentially for players matching Transfermarkt ID (P2446)."""
    results: dict[str, dict[str, Any]] = {}
    unique_ids = sorted({str(i).strip() for i in tm_ids if str(i).strip().isdigit()})
    for start in range(0, len(unique_ids), batch_size):
        batch = unique_ids[start : start + batch_size]
        values = " ".join(f'"{tid}"' for tid in batch)
        query = f"""
        SELECT ?item ?tmId ?dob WHERE {{
          VALUES ?tmId {{ {values} }}
          ?item wdt:P2446 ?tmId .
          OPTIONAL {{ ?item wdt:P569 ?dob . }}
        }}
        """
        bindings = run_sparql_query(query)
        for row in bindings:
            tm_id = str((row.get("tmId") or {}).get("value") or "").strip()
            qid = extract_qid((row.get("item") or {}).get("value"))
            dob = str((row.get("dob") or {}).get("value") or "").strip()[:10]
            if tm_id and qid and tm_id not in results:
                results[tm_id] = {"wikidata_qid": qid, "date_of_birth": dob or None}
        if start + batch_size < len(unique_ids) and sleep_seconds > 0:
            time.sleep(sleep_seconds)
    return results


def collect_active_top5_clubs(
    all_clubs: list[dict[str, Any]],
    club_indices: dict[str, Any],
    *,
    football_data_raw_path: str,
    top_n_extra_clubs: int = 120,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, int]]:
    """Collect active Top 5 league clubs from football_data_raw.json plus top market-value clubs."""
    top5_clubs: dict[str, dict[str, Any]] = {}
    fd_ids_by_club_id: dict[str, int] = {}
    badge_fd_ids = extract_badge_manager_football_data_ids()

    if os.path.exists(football_data_raw_path):
        with open(football_data_raw_path, encoding="utf-8") as f:
            raw = json.load(f)
        comps = raw.get("competitions") if isinstance(raw.get("competitions"), dict) else raw
        for comp in TOP5_COMP_CODES:
            comp_obj = comps.get(comp) if isinstance(comps, dict) else None
            matches = comp_obj.get("matches", []) if isinstance(comp_obj, dict) else []
            for m in matches:
                if not isinstance(m, dict):
                    continue
                for side in ("homeTeam", "awayTeam"):
                    team = m.get(side) or {}
                    t_name = str(team.get("name") or "").strip()
                    t_fd_id = team.get("id")
                    if not t_name:
                        continue
                    status, resolved = resolve_club_candidate(
                        name=t_name,
                        club_indices=club_indices,
                    )
                    if status == "matched" and isinstance(resolved, dict):
                        cid_str = str(resolved["club_id"])
                        top5_clubs[cid_str] = resolved
                        if isinstance(t_fd_id, int):
                            fd_ids_by_club_id[cid_str] = t_fd_id

    # Also include top market-value numeric clubs from all_clubs.json
    extra_clubs: dict[str, dict[str, Any]] = dict(top5_clubs)
    numeric_clubs = [
        c for c in all_clubs if isinstance(c, dict) and is_numeric_entity_id(c.get("club_id"))
    ]
    numeric_clubs.sort(key=lambda c: -int(c.get("market_value") or 0))
    for club in numeric_clubs[:top_n_extra_clubs]:
        extra_clubs[str(club["club_id"])] = club

    # Attach football_data_id from badge_manager crest registry where available
    for cid_str, club in extra_clubs.items():
        if cid_str in fd_ids_by_club_id:
            continue
        names = [str(club.get("name") or "").strip()] + [
            str(a).strip() for a in (club.get("aliases") or []) if isinstance(a, str)
        ]
        for nm in names:
            n_key = normalize_search_text(nm)
            c_key = canonicalize_club_key(nm)
            if n_key in badge_fd_ids:
                fd_ids_by_club_id[cid_str] = badge_fd_ids[n_key]
                break
            if c_key in badge_fd_ids:
                fd_ids_by_club_id[cid_str] = badge_fd_ids[c_key]
                break

    return list(top5_clubs.values()), list(extra_clubs.values()), fd_ids_by_club_id


def collect_prominent_players(
    all_players: list[dict[str, Any]],
    *,
    career_stats_path: str,
    max_players: int = 4000,
) -> list[dict[str, Any]]:
    """Collect prominent active/profiled players (all career_stats profiles + top market value)."""
    by_id: dict[str, dict[str, Any]] = {}
    for p in all_players:
        if isinstance(p, dict) and is_numeric_entity_id(p.get("player_id")):
            by_id[str(p["player_id"])] = p

    selected: dict[str, dict[str, Any]] = {}
    if os.path.exists(career_stats_path):
        try:
            with open(career_stats_path, encoding="utf-8") as f:
                pcs = json.load(f)
            for pid_str in (pcs.get("profiles") or {}).keys():
                if pid_str in by_id:
                    selected[pid_str] = by_id[pid_str]
        except (OSError, json.JSONDecodeError):
            pass

    # Add top market-value players from all_players.json up to max_players
    ranked = sorted(
        by_id.values(),
        key=lambda p: (
            -int(p.get("MarketValue") or 0),
            -int(p.get("peak_market_value") or 0),
            int(p["player_id"]),
        ),
    )
    for p in ranked:
        if len(selected) >= max_players:
            break
        selected.setdefault(str(p["player_id"]), p)

    return list(selected.values())


def build_entity_crosswalk(
    *,
    root_dir: str = PROJECT_ROOT,
    max_players: int = 4000,
    offline: bool = False,
    existing_crosswalk_path: str | None = None,
    sparql_club_fetcher=None,
    sparql_player_fetcher=None,
) -> dict[str, Any]:
    """Build the complete deterministic entity crosswalk dictionary."""
    all_clubs_path = os.path.join(root_dir, "all_clubs.json")
    all_players_path = os.path.join(root_dir, "all_players.json")
    raw_api_path = os.path.join(root_dir, "data", "raw_api", "football_data_raw.json")
    career_stats_path = os.path.join(root_dir, "data", "player_career_stats_summary.json")

    with open(all_clubs_path, encoding="utf-8") as f:
        all_clubs = json.load(f)
    with open(all_players_path, encoding="utf-8") as f:
        all_players = json.load(f)

    alias_cfg = load_aliases_config(root_dir)
    club_indices = build_club_lookup_indices(all_clubs, alias_cfg)
    top5_clubs, target_clubs, fd_ids_by_club_id = collect_active_top5_clubs(
        all_clubs,
        club_indices,
        football_data_raw_path=raw_api_path,
    )
    target_players = collect_prominent_players(
        all_players,
        career_stats_path=career_stats_path,
        max_players=max_players,
    )

    existing_clubs: dict[str, Any] = {}
    existing_players: dict[str, Any] = {}
    if existing_crosswalk_path and os.path.exists(existing_crosswalk_path):
        try:
            with open(existing_crosswalk_path, encoding="utf-8") as f:
                existing = json.load(f)
            existing_clubs = existing.get("clubs") or {}
            existing_players = existing.get("players") or {}
        except (OSError, json.JSONDecodeError):
            pass

    club_tm_ids = [
        str(c["club_id"]) for c in target_clubs if is_numeric_entity_id(c.get("club_id"))
    ]
    player_tm_ids = [
        str(p["player_id"]) for p in target_players if is_numeric_entity_id(p.get("player_id"))
    ]

    if offline:
        wd_clubs = {
            cid: {"wikidata_qid": rec.get("wikidata_qid", "")}
            for cid, rec in existing_clubs.items()
            if isinstance(rec, dict) and rec.get("wikidata_qid")
        }
        wd_players = {
            pid: {
                "wikidata_qid": rec.get("wikidata_qid", ""),
                "date_of_birth": rec.get("date_of_birth"),
            }
            for pid, rec in existing_players.items()
            if isinstance(rec, dict) and rec.get("wikidata_qid")
        }
    else:
        club_fn = sparql_club_fetcher or query_wikidata_clubs_by_p7223
        player_fn = sparql_player_fetcher or query_wikidata_players_by_p2446
        wd_clubs = club_fn(club_tm_ids)
        wd_players = player_fn(player_tm_ids)

    def _entity_sort_key(val: Any) -> tuple[int, int | str]:
        if is_numeric_entity_id(val):
            return (0, int(str(val).strip()))
        return (1, str(val).strip())

    clubs_out: dict[str, dict[str, Any]] = {}
    seen_club_qids: dict[str, str] = {}
    unresolved_homonyms: list[dict[str, Any]] = []

    for club in sorted(target_clubs, key=lambda c: _entity_sort_key(c["club_id"])):
        raw_cid = club["club_id"]
        cid_str = str(raw_cid).strip()
        is_num_cid = is_numeric_entity_id(raw_cid)
        wd_info = wd_clubs.get(cid_str) or {}
        qid = wd_info.get("wikidata_qid") or (existing_clubs.get(cid_str) or {}).get("wikidata_qid")
        if qid:
            if qid in seen_club_qids and seen_club_qids[qid] != cid_str:
                unresolved_homonyms.append(
                    {
                        "entity_type": "club",
                        "wikidata_qid": qid,
                        "candidate_ids": [seen_club_qids[qid], cid_str],
                        "reason": "duplicate_wikidata_qid",
                    }
                )
                qid = None
            else:
                seen_club_qids[qid] = cid_str
        fd_id = fd_ids_by_club_id.get(cid_str) or (existing_clubs.get(cid_str) or {}).get(
            "football_data_id"
        )
        clubs_out[cid_str] = {
            "club_id": int(cid_str) if is_num_cid else cid_str,
            "name": str(club.get("name") or "").strip(),
            "transfermarkt_id": cid_str if is_num_cid else None,
            "wikidata_qid": qid or None,
            "football_data_id": int(fd_id) if fd_id is not None else None,
        }

    players_out: dict[str, dict[str, Any]] = {}
    seen_player_qids: dict[str, str] = {}
    for player in sorted(target_players, key=lambda p: _entity_sort_key(p["player_id"])):
        raw_pid = player["player_id"]
        pid_str = str(raw_pid).strip()
        is_num_pid = is_numeric_entity_id(raw_pid)
        wd_info = wd_players.get(pid_str) or {}
        qid = wd_info.get("wikidata_qid") or (existing_players.get(pid_str) or {}).get(
            "wikidata_qid"
        )
        dob = wd_info.get("date_of_birth") or (existing_players.get(pid_str) or {}).get(
            "date_of_birth"
        )
        if qid:
            if qid in seen_player_qids and seen_player_qids[qid] != pid_str:
                unresolved_homonyms.append(
                    {
                        "entity_type": "player",
                        "wikidata_qid": qid,
                        "candidate_ids": [seen_player_qids[qid], pid_str],
                        "reason": "duplicate_wikidata_qid",
                    }
                )
                qid = None
            else:
                seen_player_qids[qid] = pid_str
        fd_id = (existing_players.get(pid_str) or {}).get("football_data_id")
        players_out[pid_str] = {
            "player_id": int(pid_str) if is_num_pid else pid_str,
            "name": str(player.get("Name") or "").strip(),
            "nationality": str(player.get("Nationality") or "").strip(),
            "position": str(player.get("Position") or "").strip(),
            "date_of_birth": dob or None,
            "transfermarkt_id": pid_str if is_num_pid else None,
            "wikidata_qid": qid or None,
            "football_data_id": int(fd_id) if fd_id is not None else None,
        }

    top5_ids = {str(c["club_id"]) for c in top5_clubs}
    top5_mapped = sum(
        1
        for cid in top5_ids
        if cid in clubs_out
        and (clubs_out[cid].get("wikidata_qid") or clubs_out[cid].get("football_data_id"))
    )
    top5_pct = round(100.0 * top5_mapped / len(top5_ids), 2) if top5_ids else 0.0

    players_mapped = sum(1 for rec in players_out.values() if rec.get("wikidata_qid"))
    players_pct = round(100.0 * players_mapped / len(players_out), 2) if players_out else 0.0

    return {
        "version": 1,
        "generated_at": datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "cutoff_date": ARCHIVE_CUTOFF_DATE,
        "sources": {
            "wikidata": "https://query.wikidata.org/sparql (CC0 1.0)",
            "football_data": "https://api.football-data.org/v4 (Free Tier, attribution required)",
        },
        "coverage": {
            "top5_clubs_total": len(top5_ids),
            "top5_clubs_mapped": top5_mapped,
            "top5_clubs_pct": top5_pct,
            "clubs_total": len(clubs_out),
            "clubs_mapped_wikidata": sum(
                1 for rec in clubs_out.values() if rec.get("wikidata_qid")
            ),
            "clubs_mapped_football_data": sum(
                1 for rec in clubs_out.values() if rec.get("football_data_id")
            ),
            "prominent_players_total": len(players_out),
            "prominent_players_mapped": players_mapped,
            "prominent_players_pct": players_pct,
        },
        "clubs": clubs_out,
        "players": players_out,
        "unresolved_homonyms": unresolved_homonyms,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Build deterministic cross-source entity crosswalk (data/entity_crosswalk.json)."
    )
    parser.add_argument(
        "--output",
        default=DEFAULT_OUTPUT_PATH,
        help="Output path for entity_crosswalk.json",
    )
    parser.add_argument(
        "--max-players",
        type=int,
        default=4000,
        help="Maximum number of prominent players to include in crosswalk (default: 4000)",
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="Skip live Wikidata SPARQL calls and preserve existing mappings",
    )
    parser.add_argument(
        "--allow-ambiguous",
        action="store_true",
        help="Exit 0 even if unresolved_homonyms are detected (default: fail non-zero)",
    )
    args = parser.parse_args(argv)

    crosswalk = build_entity_crosswalk(
        root_dir=PROJECT_ROOT,
        max_players=args.max_players,
        offline=args.offline,
        existing_crosswalk_path=args.output,
    )

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(crosswalk, f, ensure_ascii=False, indent=2)
        f.write("\n")

    cov = crosswalk["coverage"]
    print(
        f"✅ Wrote {args.output}: "
        f"Top 5 clubs mapped={cov['top5_clubs_mapped']}/{cov['top5_clubs_total']} ({cov['top5_clubs_pct']}%), "
        f"Prominent players mapped={cov['prominent_players_mapped']}/{cov['prominent_players_total']} ({cov['prominent_players_pct']}%), "
        f"Unresolved homonyms={len(crosswalk['unresolved_homonyms'])}"
    )

    if crosswalk["unresolved_homonyms"] and not args.allow_ambiguous:
        print(
            f"❌ Found {len(crosswalk['unresolved_homonyms'])} unresolved homonym collision(s); "
            "review in data/aliases_config.json before proceeding.",
            file=sys.stderr,
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

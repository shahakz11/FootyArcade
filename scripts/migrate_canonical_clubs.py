#!/usr/bin/env python3
"""Deterministic, idempotent migration to normalize club tokens across Playmaker datasets.

Normalizes club names via the single authoritative canonicalizer in ``scripts/alias_utils.py`` across:
  - ``all_clubs.json`` (preserving prior display names in ``aliases`` and deduplicating collisions)
  - ``data/aliases_config.json`` (preserving replaced display names as lookup aliases)
  - ``historical_careers.json``
  - Daily puzzle CSVs (``daily_*_games.csv``)
  - All 12 league-pack modes under ``games/league-packs/**/*.json`` (including ``world-cup/top_scorers``)
  - ``data/fixtures_calendar.json``
  - ``games/catalog/clubs/*.json`` shards (regenerated when ``all_clubs.json`` changes)

Zero third-party dependencies (Python stdlib only).
"""

from __future__ import annotations

import argparse
import csv
import glob
import html
import json
import os
import pickle
import re
import sys

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from fetch_daily import translate_this_and_that_statement_pt  # noqa: E402
from scripts.alias_utils import (  # noqa: E402
    CLUB_YOUTH_PATTERNS,
    build_normalized_club_alias_map,
    canonicalize_club_name,
    get_club_alias_map,
    is_cross_club_alias_leak,
    is_numeric_entity_id,
    load_aliases_config,
    make_custom_club_id,
    normalize_search_text,
    save_aliases_config,
    validate_aliases_config,
)
from scripts.i18n_locale import localize_anyone_but_label  # noqa: E402
from scripts.nationality_utils import get_canonical_nationalities  # noqa: E402

try:
    csv.field_size_limit(sys.maxsize)
except OverflowError:
    csv.field_size_limit(2**31 - 1)

INTERNATIONAL_COMPETITIONS = frozenset(
    {
        "UEFA Nations League",
        "Nations League",
        "World Cup",
        "FIFA World Cup",
        "UEFA Euro",
        "Copa America",
        "AFC Asian Cup",
        "CONCACAF Gold Cup",
        "AFCON",
        "International",
    }
)


def _canonicalize_token(
    val: str, canonical_nats: set[str], alias_map: dict, norm_alias_map: dict
) -> str:
    raw = html.unescape(str(val or "")).strip()
    if not raw:
        return raw
    if raw in canonical_nats and raw != "Monaco":
        return raw
    canon = canonicalize_club_name(
        raw,
        alias_map=alias_map,
        normalized_alias_map=norm_alias_map,
        filter_youth=False,
        filter_non_clubs=False,
        use_config_aliases=True,
    )
    return canon or raw


def _rewrite_anyone_but_label(
    label: str, canonical_nats: set[str], alias_map: dict, norm_alias_map: dict, replaced: dict
) -> str:
    lbl = str(label or "")
    m_both = re.match(r"^(Played for BOTH )(.+?)( & )(.+)$", lbl)
    if m_both:
        c1_raw, c2_raw = m_both.group(2).strip(), m_both.group(4).strip()
        c1 = _canonicalize_token(c1_raw, canonical_nats, alias_map, norm_alias_map)
        c2 = _canonicalize_token(c2_raw, canonical_nats, alias_map, norm_alias_map)
        if c1 != c1_raw:
            replaced.setdefault(c1, set()).add(c1_raw)
        if c2 != c2_raw:
            replaced.setdefault(c2, set()).add(c2_raw)
        return f"{m_both.group(1)}{c1}{m_both.group(3)}{c2}"
    m_who = re.match(r"^(.+ who played for )(.+)$", lbl)
    if m_who:
        c_raw = m_who.group(2).strip()
        c_new = _canonicalize_token(c_raw, canonical_nats, alias_map, norm_alias_map)
        if c_new != c_raw:
            replaced.setdefault(c_new, set()).add(c_raw)
        return f"{m_who.group(1)}{c_new}"
    return lbl


def _rewrite_this_and_that_stmt(
    stmt: str, canonical_nats: set[str], alias_map: dict, norm_alias_map: dict, replaced: dict
) -> tuple[str, str, str]:
    """Return (updated_stmt, old_club, new_club)."""
    s = str(stmt or "")
    if s.startswith("Played for "):
        c_raw = s[len("Played for ") :].strip()
        c_new = _canonicalize_token(c_raw, canonical_nats, alias_map, norm_alias_map)
        if c_new != c_raw:
            replaced.setdefault(c_new, set()).add(c_raw)
            return f"Played for {c_new}", c_raw, c_new
    return s, "", ""


def _rewrite_es_club_ref(es_text: str, old_club: str, new_club: str) -> str:
    if not es_text or not old_club or not new_club or old_club == new_club:
        return es_text
    if old_club in es_text:
        return es_text.replace(old_club, new_club)
    return es_text


def _dedupe_preserve_order(items: list[str]) -> list[str]:
    seen = set()
    out = []
    for item in items:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out


def migrate_all_clubs(
    root_dir: str,
    canonical_nats: set[str],
    alias_map: dict,
    norm_alias_map: dict,
    replaced: dict,
    dry_run: bool = False,
) -> tuple[int, int]:
    """Normalize all_clubs.json names, preserve old names in aliases, and merge exact canonical collisions."""
    path = os.path.join(root_dir, "all_clubs.json")
    if not os.path.exists(path):
        return 0, 0
    with open(path, encoding="utf-8") as f:
        clubs = json.load(f)

    # First pass: determine canonical name for every entry and group by normalized canonical name
    grouped: dict[str, list[tuple[int, dict, str]]] = {}
    renamed_count = 0
    for idx, entry in enumerate(clubs):
        if not isinstance(entry, dict):
            continue
        raw_name = str(entry.get("name") or "").strip()
        if CLUB_YOUTH_PATTERNS.search(raw_name):
            canon_name = raw_name
        else:
            canon_name = _canonicalize_token(raw_name, canonical_nats, alias_map, norm_alias_map)
        if canon_name != raw_name:
            renamed_count += 1
            replaced.setdefault(canon_name, set()).add(raw_name)
        key = normalize_search_text(canon_name) or canon_name.lower()
        grouped.setdefault(key, []).append((idx, entry, canon_name))

    def _entry_rank(item: tuple[int, dict, str]) -> tuple[int, int, int]:
        idx, entry, _canon = item
        cid = entry.get("club_id")
        is_num = 1 if is_numeric_entity_id(cid) else 0
        try:
            mv = int(float(entry.get("market_value") or 0))
        except Exception:
            mv = 0
        # Higher is better for is_num and mv; earlier index breaks ties
        return (is_num, mv, -idx)

    merged_count = 0
    new_clubs: list[dict] = []
    # Preserve original ordering by first appearance index of the winning record
    ordered_winners: list[tuple[int, dict]] = []

    for _key, items in grouped.items():
        if len(items) == 1:
            idx, entry, canon_name = items[0]
            raw_name = str(entry.get("name") or "").strip()
            unescaped_raw = html.unescape(raw_name).strip()
            updated = dict(entry)
            orig_aliases = list(updated.get("aliases") or [])
            cleaned_aliases = [
                html.unescape(str(a)).strip()
                for a in orig_aliases
                if a
                and str(a).strip()
                and not is_cross_club_alias_leak(
                    canon_name, html.unescape(str(a)).strip(), updated.get("club_id")
                )
            ]
            if canon_name != raw_name:
                updated["name"] = canon_name
                if isinstance(updated.get("club_id"), str) and updated["club_id"].startswith(
                    "custom:club:"
                ):
                    updated["club_id"] = make_custom_club_id(canon_name)
                if (
                    unescaped_raw
                    and unescaped_raw != canon_name
                    and unescaped_raw not in cleaned_aliases
                ):
                    cleaned_aliases.append(unescaped_raw)
            cleaned_aliases = [
                a for a in _dedupe_preserve_order(cleaned_aliases) if a != canon_name
            ]
            if cleaned_aliases != orig_aliases:
                if canon_name == raw_name:
                    renamed_count += 1
            if cleaned_aliases:
                updated["aliases"] = cleaned_aliases
            elif "aliases" in updated:
                del updated["aliases"]
            ordered_winners.append((idx, updated))
        else:
            merged_count += len(items) - 1
            items_sorted = sorted(items, key=_entry_rank, reverse=True)
            win_idx, win_entry, canon_name = items_sorted[0]
            updated = dict(win_entry)
            updated["name"] = canon_name
            if isinstance(updated.get("club_id"), str) and updated["club_id"].startswith(
                "custom:club:"
            ):
                updated["club_id"] = make_custom_club_id(canon_name)
            aliases = [
                html.unescape(str(a)).strip()
                for a in (updated.get("aliases") or [])
                if a and str(a).strip()
            ]
            win_raw = html.unescape(str(win_entry.get("name") or "")).strip()
            if win_raw and win_raw != canon_name:
                aliases.append(win_raw)
            best_mv = int(float(updated.get("market_value") or 0))
            for _other_idx, other_entry, _other_canon in items_sorted[1:]:
                other_raw = html.unescape(str(other_entry.get("name") or "")).strip()
                if other_raw and other_raw != canon_name:
                    aliases.append(other_raw)
                    replaced.setdefault(canon_name, set()).add(other_raw)
                for a in other_entry.get("aliases") or []:
                    a_clean = html.unescape(str(a)).strip()
                    if a_clean and a_clean != canon_name:
                        aliases.append(a_clean)
                try:
                    other_mv = int(float(other_entry.get("market_value") or 0))
                except Exception:
                    other_mv = 0
                if other_mv > best_mv:
                    best_mv = other_mv
            if best_mv:
                updated["market_value"] = best_mv
            aliases = [
                a
                for a in _dedupe_preserve_order(aliases)
                if a != canon_name
                and not is_cross_club_alias_leak(canon_name, a, updated.get("club_id"))
            ]
            if aliases:
                updated["aliases"] = aliases
            elif "aliases" in updated:
                del updated["aliases"]
            ordered_winners.append((win_idx, updated))

    ordered_winners.sort(key=lambda x: x[0])
    new_clubs = [entry for _idx, entry in ordered_winners]

    if (renamed_count or merged_count) and not dry_run:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(new_clubs, f, ensure_ascii=False, indent=2)
            f.write("\n")

    return renamed_count, merged_count


def migrate_historical_careers(
    root_dir: str,
    canonical_nats: set[str],
    alias_map: dict,
    norm_alias_map: dict,
    replaced: dict,
    dry_run: bool = False,
) -> int:
    path = os.path.join(root_dir, "historical_careers.json")
    if not os.path.exists(path):
        return 0
    with open(path, encoding="utf-8") as f:
        data = json.load(f)

    changes = 0
    for _lname, info in data.items():
        if not isinstance(info, dict) or not isinstance(info.get("clubs"), list):
            continue
        new_clubs = []
        changed_here = False
        for c in info["clubs"]:
            c_raw = str(c or "").strip()
            c_new = _canonicalize_token(c_raw, canonical_nats, alias_map, norm_alias_map)
            if c_new != c_raw:
                changes += 1
                changed_here = True
                replaced.setdefault(c_new, set()).add(c_raw)
            if c_new:
                new_clubs.append(c_new)
        deduped = _dedupe_preserve_order(new_clubs)
        if changed_here or len(deduped) != len(info["clubs"]):
            info["clubs"] = deduped

    if changes and not dry_run:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
    return changes


def migrate_daily_csvs(
    root_dir: str,
    canonical_nats: set[str],
    alias_map: dict,
    norm_alias_map: dict,
    replaced: dict,
    dry_run: bool = False,
) -> dict[str, int]:
    csv_changes: dict[str, int] = {}
    csv_files = sorted(glob.glob(os.path.join(root_dir, "daily_*_games.csv")))

    for path in csv_files:
        fname = os.path.basename(path)
        with open(path, encoding="utf-8", newline="") as f:
            reader = csv.DictReader(f)
            fieldnames = reader.fieldnames or []
            rows = list(reader)

        changes = 0
        for row in rows:
            # Direct single-club columns
            for col in (
                "from_club_name",
                "to_club_name",
                "selected_club",
                "club_name",
                "home_club_name",
                "away_club_name",
                "club",
            ):
                if col in row and row[col]:
                    raw = row[col].strip()
                    canon = _canonicalize_token(raw, canonical_nats, alias_map, norm_alias_map)
                    if canon != raw:
                        row[col] = canon
                        changes += 1
                        replaced.setdefault(canon, set()).add(raw)

            # JSON-list or pipe-delimited club columns
            for col in ("active_clubs", "shared_clubs"):
                if col in row and row[col]:
                    raw_val = row[col].strip()
                    if raw_val.startswith("["):
                        try:
                            arr = json.loads(raw_val)
                        except Exception:
                            arr = None
                        if isinstance(arr, list):
                            new_arr = []
                            arr_changed = False
                            for item in arr:
                                s = str(item or "").strip()
                                c = _canonicalize_token(
                                    s, canonical_nats, alias_map, norm_alias_map
                                )
                                if c != s:
                                    arr_changed = True
                                    changes += 1
                                    replaced.setdefault(c, set()).add(s)
                                new_arr.append(c)
                            if arr_changed:
                                row[col] = json.dumps(
                                    _dedupe_preserve_order(new_arr), ensure_ascii=False
                                )
                    else:
                        parts = [p.strip() for p in raw_val.split("|") if p.strip()]
                        new_parts = []
                        p_changed = False
                        for p in parts:
                            c = _canonicalize_token(p, canonical_nats, alias_map, norm_alias_map)
                            if c != p:
                                p_changed = True
                                changes += 1
                                replaced.setdefault(c, set()).add(p)
                            new_parts.append(c)
                        if p_changed:
                            row[col] = "|".join(_dedupe_preserve_order(new_parts))

            # Nested teammates JSON
            if "teammates" in row and row["teammates"]:
                try:
                    tms = json.loads(row["teammates"])
                except Exception:
                    tms = None
                if isinstance(tms, list):
                    tm_changed = False
                    for tm in tms:
                        if not isinstance(tm, dict) or not isinstance(tm.get("shared_clubs"), list):
                            continue
                        new_sc = []
                        sc_changed = False
                        for sc in tm["shared_clubs"]:
                            s = str(sc or "").strip()
                            c = _canonicalize_token(s, canonical_nats, alias_map, norm_alias_map)
                            if c != s:
                                sc_changed = True
                                tm_changed = True
                                changes += 1
                                replaced.setdefault(c, set()).add(s)
                            new_sc.append(c)
                        if sc_changed:
                            tm["shared_clubs"] = _dedupe_preserve_order(new_sc)
                    if tm_changed:
                        row["teammates"] = json.dumps(tms, ensure_ascii=False)

            # Anyone But table_label
            if "table_label" in row and row["table_label"]:
                old_lbl = row["table_label"]
                new_lbl = _rewrite_anyone_but_label(
                    old_lbl, canonical_nats, alias_map, norm_alias_map, replaced
                )
                if new_lbl != old_lbl:
                    row["table_label"] = new_lbl
                    if "table_label_es" in row and row["table_label_es"]:
                        row["table_label_es"] = localize_anyone_but_label(new_lbl, "es")
                    if "table_label_pt" in row and row["table_label_pt"]:
                        row["table_label_pt"] = localize_anyone_but_label(new_lbl, "pt")
                    changes += 1

            # This & That statements & answer_details
            if "statement_a" in row and "statement_b" in row:
                for sk, es_sk, pt_sk in (
                    ("statement_a", "statement_a_es", "statement_a_pt"),
                    ("statement_b", "statement_b_es", "statement_b_pt"),
                ):
                    old_s = row.get(sk, "")
                    new_s, old_c, new_c = _rewrite_this_and_that_stmt(
                        old_s, canonical_nats, alias_map, norm_alias_map, replaced
                    )
                    if new_s != old_s:
                        row[sk] = new_s
                        changes += 1
                        if es_sk in row and row[es_sk]:
                            row[es_sk] = _rewrite_es_club_ref(row[es_sk], old_c, new_c)
                        if pt_sk in row and row[pt_sk]:
                            row[pt_sk] = _rewrite_es_club_ref(row[pt_sk], old_c, new_c)
                if row.get("answer_details"):
                    try:
                        details = json.loads(row["answer_details"])
                    except Exception:
                        details = None
                    if isinstance(details, list):
                        det_changed = False
                        for det in details:
                            if not isinstance(det, dict):
                                continue
                            for dk, es_dk in (
                                ("detail_a", "detail_a_es"),
                                ("detail_b", "detail_b_es"),
                            ):
                                old_d = det.get(dk, "")
                                new_d, old_c, new_c = _rewrite_this_and_that_stmt(
                                    old_d, canonical_nats, alias_map, norm_alias_map, replaced
                                )
                                if new_d != old_d:
                                    det[dk] = new_d
                                    det_changed = True
                                    changes += 1
                                    if es_dk in det and det[es_dk]:
                                        det[es_dk] = _rewrite_es_club_ref(det[es_dk], old_c, new_c)
                        if det_changed:
                            row["answer_details"] = json.dumps(details, ensure_ascii=False)

        if changes:
            csv_changes[fname] = changes
            if not dry_run:
                with open(path, "w", encoding="utf-8", newline="") as f:
                    writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator="\n")
                    writer.writeheader()
                    writer.writerows(rows)

    return csv_changes


def migrate_league_packs(
    root_dir: str,
    canonical_nats: set[str],
    alias_map: dict,
    norm_alias_map: dict,
    replaced: dict,
    dry_run: bool = False,
) -> dict[str, int]:
    packs_dir = os.path.join(root_dir, "games", "league-packs")
    if not os.path.isdir(packs_dir):
        return {}

    mode_changes: dict[str, int] = {}
    pack_files = sorted(glob.glob(os.path.join(packs_dir, "*", "*", "c*.json")))

    def _norm_field(obj: dict, key: str) -> int:
        raw = str(obj.get(key) or "").strip()
        if not raw:
            return 0
        canon = _canonicalize_token(raw, canonical_nats, alias_map, norm_alias_map)
        if canon != raw:
            obj[key] = canon
            replaced.setdefault(canon, set()).add(raw)
            return 1
        return 0

    def _norm_list_field(obj: dict, key: str) -> int:
        arr = obj.get(key)
        if not isinstance(arr, list):
            return 0
        cnt = 0
        new_arr = []
        for item in arr:
            raw = str(item or "").strip()
            canon = _canonicalize_token(raw, canonical_nats, alias_map, norm_alias_map)
            if canon != raw:
                cnt += 1
                replaced.setdefault(canon, set()).add(raw)
            new_arr.append(canon)
        if cnt:
            obj[key] = _dedupe_preserve_order(new_arr)
        return cnt

    for path in pack_files:
        rel = os.path.relpath(path, packs_dir).replace(os.sep, "/")
        parts = rel.split("/")
        mode = parts[1] if len(parts) >= 2 else "unknown"

        with open(path, encoding="utf-8") as f:
            payload = json.load(f)
        puzzles = payload.get("puzzles") if isinstance(payload, dict) else None
        if not isinstance(puzzles, list):
            continue

        file_changes = 0
        for raw_pz in puzzles:
            if not isinstance(raw_pz, dict):
                continue
            gdata = raw_pz.get("data") if isinstance(raw_pz.get("data"), dict) else raw_pz

            if mode == "player_chain":
                for st in gdata.get("steps", []) or []:
                    if isinstance(st, dict):
                        file_changes += _norm_field(st, "club")
                        file_changes += _norm_list_field(st, "active_clubs")
            elif mode == "top_scorers":
                for sc in gdata.get("scorers", []) or []:
                    if isinstance(sc, dict):
                        file_changes += _norm_field(sc, "club_name")
            elif mode == "linem_up":
                file_changes += _norm_field(gdata, "home_club_name")
                file_changes += _norm_field(gdata, "away_club_name")
            elif mode == "top_transfers":
                if str(gdata.get("mode") or "").strip().lower() == "club":
                    file_changes += _norm_field(gdata, "name")
                for tr in gdata.get("transfers", []) or []:
                    if isinstance(tr, dict):
                        file_changes += _norm_field(tr, "from_club_name")
                        file_changes += _norm_field(tr, "to_club_name")
            elif mode == "transfer_destination":
                for tr in gdata.get("transfers", []) or []:
                    if isinstance(tr, dict):
                        file_changes += _norm_field(tr, "from_club_name")
                        file_changes += _norm_field(tr, "to_club_name")
            elif mode == "passport_fc":
                file_changes += _norm_field(gdata, "club")
            elif mode == "club_connect":
                file_changes += _norm_field(gdata, "club")
                for pl in gdata.get("players", []) or []:
                    if isinstance(pl, dict):
                        file_changes += _norm_field(pl, "from_club_name")
            elif mode == "anyone_but":
                for tbl in gdata.get("tables", []) or []:
                    if isinstance(tbl, dict) and tbl.get("label"):
                        old_lbl = tbl["label"]
                        new_lbl = _rewrite_anyone_but_label(
                            old_lbl, canonical_nats, alias_map, norm_alias_map, replaced
                        )
                        if new_lbl != old_lbl:
                            tbl["label"] = new_lbl
                            tbl["label_es"] = localize_anyone_but_label(new_lbl, "es")
                            tbl["label_pt"] = localize_anyone_but_label(new_lbl, "pt")
                            file_changes += 1
            elif mode == "this_and_that":
                for sk, es_sk, pt_sk in (
                    ("statement_a", "statement_a_es", "statement_a_pt"),
                    ("statement_b", "statement_b_es", "statement_b_pt"),
                ):
                    old_s = gdata.get(sk, "")
                    new_s, old_c, new_c = _rewrite_this_and_that_stmt(
                        old_s, canonical_nats, alias_map, norm_alias_map, replaced
                    )
                    if new_s != old_s:
                        gdata[sk] = new_s
                        file_changes += 1
                        if gdata.get(es_sk):
                            gdata[es_sk] = _rewrite_es_club_ref(gdata[es_sk], old_c, new_c)
                        if gdata.get(pt_sk):
                            updated_pt = _rewrite_es_club_ref(gdata[pt_sk], old_c, new_c)
                            gdata[pt_sk] = (
                                updated_pt
                                if updated_pt != gdata[pt_sk]
                                else translate_this_and_that_statement_pt(new_s)
                            )
                        elif pt_sk in gdata:
                            gdata[pt_sk] = translate_this_and_that_statement_pt(new_s)
                for det in gdata.get("answer_details", []) or []:
                    if not isinstance(det, dict):
                        continue
                    for dk, es_dk in (("detail_a", "detail_a_es"), ("detail_b", "detail_b_es")):
                        old_d = det.get(dk, "")
                        new_d, old_c, new_c = _rewrite_this_and_that_stmt(
                            old_d, canonical_nats, alias_map, norm_alias_map, replaced
                        )
                        if new_d != old_d:
                            det[dk] = new_d
                            file_changes += 1
                            if det.get(es_dk):
                                det[es_dk] = _rewrite_es_club_ref(det[es_dk], old_c, new_c)
            elif mode == "played_with":
                for st in gdata.get("steps", []) or []:
                    if isinstance(st, dict):
                        file_changes += _norm_list_field(st, "shared_clubs")
            elif mode == "teammates":
                for tm in gdata.get("teammates", []) or []:
                    if isinstance(tm, dict):
                        file_changes += _norm_list_field(tm, "shared_clubs")
            elif mode == "more_or_less":
                for c_key in ("club", "club_name"):
                    if gdata.get(c_key):
                        file_changes += _norm_field(gdata, c_key)
                for item in gdata.get("chain", []) or []:
                    if isinstance(item, dict):
                        for c_key in ("club", "club_name", "disambiguation"):
                            if item.get(c_key):
                                file_changes += _norm_field(item, c_key)

        if file_changes:
            mode_changes[mode] = mode_changes.get(mode, 0) + file_changes
            if not dry_run:
                with open(path, "w", encoding="utf-8") as f:
                    json.dump(payload, f, ensure_ascii=False, separators=(",", ":"))

    return mode_changes


def migrate_fixtures_calendar(
    root_dir: str,
    canonical_nats: set[str],
    alias_map: dict,
    norm_alias_map: dict,
    replaced: dict,
    dry_run: bool = False,
) -> int:
    path = os.path.join(root_dir, "data", "fixtures_calendar.json")
    if not os.path.exists(path):
        return 0
    with open(path, encoding="utf-8") as f:
        fixtures = json.load(f)
    changes = 0
    for ev in fixtures:
        if not isinstance(ev, dict):
            continue
        comp = str(ev.get("competition") or "").strip()
        if comp in INTERNATIONAL_COMPETITIONS:
            continue
        for side in ("home_club", "away_club"):
            raw = str(ev.get(side) or "").strip()
            if not raw:
                continue
            canon = _canonicalize_token(raw, canonical_nats, alias_map, norm_alias_map)
            if canon != raw:
                ev[side] = canon
                changes += 1
                replaced.setdefault(canon, set()).add(raw)
    if changes and not dry_run:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(fixtures, f, ensure_ascii=False, indent=2)
            f.write("\n")
    return changes


def update_aliases_config_with_replaced(
    root_dir: str,
    replaced: dict[str, set[str]],
    dry_run: bool = False,
) -> int:
    """Preserve replaced club display names as lookup aliases in data/aliases_config.json."""
    if not replaced:
        return 0
    cfg = load_aliases_config(root_dir)
    groups = cfg.setdefault("clubs", {}).setdefault("groups", [])

    # Build lookup of existing display_name (normalized) -> group, and existing alias/display norms
    by_disp_norm: dict[str, dict] = {}
    claimed_norms: set[str] = set()
    for g in groups:
        dn = str(g.get("display_name") or "").strip()
        if dn:
            dn_norm = normalize_search_text(dn)
            by_disp_norm[dn_norm] = g
            claimed_norms.add(dn_norm)
            for a in g.get("aliases") or []:
                an = normalize_search_text(a)
                if an:
                    claimed_norms.add(an)

    # Load updated all_clubs.json if available so validate_aliases_config checks pass
    all_clubs_path = os.path.join(root_dir, "all_clubs.json")
    all_clubs = None
    if os.path.exists(all_clubs_path):
        with open(all_clubs_path, encoding="utf-8") as f:
            all_clubs = json.load(f)

    added = 0
    for canon_name in sorted(replaced):
        old_names = sorted(replaced[canon_name])
        dn_norm = normalize_search_text(canon_name)
        if not dn_norm:
            continue
        target_group = by_disp_norm.get(dn_norm)
        created_new = False
        if target_group is None:
            # Skip if canon_name is already claimed as an alias of another group
            if dn_norm in claimed_norms:
                continue
            target_group = {"display_name": canon_name, "aliases": [], "hidden": False}
            created_new = True

        existing_aliases = list(target_group.get("aliases") or [])
        existing_alias_norms = {normalize_search_text(a) for a in existing_aliases if a}
        added_here = []
        for old_name in old_names:
            old_clean = str(old_name or "").strip()
            if not old_clean or old_clean == canon_name:
                continue
            old_norm = normalize_search_text(old_clean)
            if not old_norm or old_norm == dn_norm:
                continue
            if old_norm in existing_alias_norms or old_norm in claimed_norms:
                continue
            existing_aliases.append(old_clean)
            existing_alias_norms.add(old_norm)
            claimed_norms.add(old_norm)
            added_here.append(old_clean)

        if added_here:
            target_group["aliases"] = existing_aliases
            if created_new:
                groups.append(target_group)
                by_disp_norm[dn_norm] = target_group
                claimed_norms.add(dn_norm)
            added += len(added_here)

    if added and not dry_run:
        c2e = None
        pkl_path = os.path.join(root_dir, ".player_career_db.pkl")
        if os.path.exists(pkl_path):
            try:
                with open(pkl_path, "rb") as pf:
                    loaded_db = pickle.load(pf)
                if isinstance(loaded_db, tuple) and len(loaded_db) >= 3:
                    c2e = loaded_db[2]
            except Exception:
                c2e = None
        violations = validate_aliases_config(cfg, all_clubs=all_clubs, club_to_entities=c2e)
        if violations:
            bad_groups = {v.get("group") for v in violations if v.get("group")}
            if bad_groups:
                print(
                    f"  ⚠️ Skipping aliases_config additions with validation conflicts: {sorted(bad_groups)}"
                )
                cfg["clubs"]["groups"] = [
                    g for g in cfg["clubs"]["groups"] if g.get("display_name") not in bad_groups
                ]
        save_aliases_config(cfg, root_dir)

    return added


def migrate_player_career_stats_summary(
    root_dir: str,
    canonical_nats: set[str],
    alias_map: dict,
    norm_alias_map: dict,
    dry_run: bool = False,
) -> int:
    """Deduplicate canonicalized club lists inside data/player_career_stats_summary.json."""
    path = os.path.join(root_dir, "data", "player_career_stats_summary.json")
    if not os.path.exists(path):
        return 0
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    profiles = data.get("profiles") if isinstance(data, dict) else None
    if not isinstance(profiles, dict):
        return 0

    changes = 0
    for _pid, prof in profiles.items():
        if not isinstance(prof, dict):
            continue
        for pk in ("primary_club", "current_club"):
            raw_pc = str(prof.get(pk) or "").strip()
            if raw_pc:
                canon_pc = _canonicalize_token(raw_pc, canonical_nats, alias_map, norm_alias_map)
                if canon_pc != raw_pc:
                    prof[pk] = canon_pc
                    changes += 1
        club_section = prof.get("club")
        if isinstance(club_section, dict):
            for pk in ("primary_club", "current_club"):
                raw_pc = str(club_section.get(pk) or "").strip()
                if raw_pc:
                    canon_pc = _canonicalize_token(
                        raw_pc, canonical_nats, alias_map, norm_alias_map
                    )
                    if canon_pc != raw_pc:
                        club_section[pk] = canon_pc
                        changes += 1
        if not isinstance(club_section, dict) or not isinstance(club_section.get("clubs"), list):
            continue
        clubs = club_section["clubs"]
        seen_canons = set()
        new_clubs = []
        changed_here = False
        for c in clubs:
            raw = str(c or "").strip()
            canon = _canonicalize_token(raw, canonical_nats, alias_map, norm_alias_map)
            key = normalize_search_text(canon) or canon.lower()
            if key in seen_canons:
                changed_here = True
                changes += 1
                continue
            seen_canons.add(key)
            if canon != raw:
                changed_here = True
                changes += 1
            new_clubs.append(canon)
        if changed_here:
            club_section["clubs"] = new_clubs
            if "distinct_clubs_count" in club_section:
                club_section["distinct_clubs_count"] = len(new_clubs)

    if changes and not dry_run:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    return changes


def migrate_world_cup_top_scorers(
    root_dir: str,
    canonical_nats: set[str],
    alias_map: dict,
    norm_alias_map: dict,
    replaced: dict,
    dry_run: bool = False,
) -> int:
    """Normalize club_name entries inside data/world_cup_top_scorers.json."""
    path = os.path.join(root_dir, "data", "world_cup_top_scorers.json")
    if not os.path.exists(path):
        return 0
    with open(path, encoding="utf-8") as f:
        data = json.load(f)

    tournaments = (
        data
        if isinstance(data, list)
        else (data.get("tournaments", []) if isinstance(data, dict) else [])
    )
    changes = 0
    for tour in tournaments:
        if not isinstance(tour, dict):
            continue
        for scorer in tour.get("scorers") or []:
            if not isinstance(scorer, dict):
                continue
            raw = str(scorer.get("club_name") or "").strip()
            if not raw:
                continue
            canon = _canonicalize_token(raw, canonical_nats, alias_map, norm_alias_map)
            if canon != raw:
                scorer["club_name"] = canon
                changes += 1
                replaced.setdefault(canon, set()).add(raw)

    if changes and not dry_run:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
    return changes


def migrate_more_or_less_json(
    root_dir: str,
    canonical_nats: set[str],
    alias_map: dict,
    norm_alias_map: dict,
    replaced: dict,
    dry_run: bool = False,
) -> int:
    """Normalize club disambiguation entries inside data/daily_more_or_less_games.json."""
    path = os.path.join(root_dir, "data", "daily_more_or_less_games.json")
    if not os.path.exists(path):
        return 0
    with open(path, encoding="utf-8") as f:
        data = json.load(f)

    puzzles = (
        data
        if isinstance(data, list)
        else (data.get("puzzles", []) if isinstance(data, dict) else [])
    )
    changes = 0
    for pz in puzzles:
        if not isinstance(pz, dict):
            continue
        for item in pz.get("chain") or []:
            if not isinstance(item, dict):
                continue
            for c_key in ("club", "club_name", "disambiguation"):
                raw = str(item.get(c_key) or "").strip()
                if not raw:
                    continue
                canon = _canonicalize_token(raw, canonical_nats, alias_map, norm_alias_map)
                if canon != raw:
                    item[c_key] = canon
                    changes += 1
                    replaced.setdefault(canon, set()).add(raw)

    if changes and not dry_run:
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")
    return changes


def run_migration(root_dir: str = PROJECT_ROOT, dry_run: bool = False) -> dict:
    canonical_nats = get_canonical_nationalities()
    cfg = load_aliases_config(root_dir)
    alias_map = get_club_alias_map(cfg)
    norm_alias_map = build_normalized_club_alias_map(alias_map)

    replaced: dict[str, set[str]] = {}
    ac_renamed, ac_merged = migrate_all_clubs(
        root_dir, canonical_nats, alias_map, norm_alias_map, replaced, dry_run=dry_run
    )
    hc_changes = migrate_historical_careers(
        root_dir, canonical_nats, alias_map, norm_alias_map, replaced, dry_run=dry_run
    )
    csv_changes = migrate_daily_csvs(
        root_dir, canonical_nats, alias_map, norm_alias_map, replaced, dry_run=dry_run
    )
    wc_scorers_changes = migrate_world_cup_top_scorers(
        root_dir, canonical_nats, alias_map, norm_alias_map, replaced, dry_run=dry_run
    )
    mol_changes = migrate_more_or_less_json(
        root_dir, canonical_nats, alias_map, norm_alias_map, replaced, dry_run=dry_run
    )
    lp_changes = migrate_league_packs(
        root_dir, canonical_nats, alias_map, norm_alias_map, replaced, dry_run=dry_run
    )
    fx_changes = migrate_fixtures_calendar(
        root_dir, canonical_nats, alias_map, norm_alias_map, replaced, dry_run=dry_run
    )
    stats_changes = migrate_player_career_stats_summary(
        root_dir, canonical_nats, alias_map, norm_alias_map, dry_run=dry_run
    )
    alias_additions = update_aliases_config_with_replaced(root_dir, replaced, dry_run=dry_run)

    # Regenerate sharded club catalog if all_clubs.json changed
    if (ac_renamed or ac_merged) and not dry_run:
        import fetch_daily

        fetch_daily.export_static_libraries(force_rebuild=False)

    return {
        "all_clubs_renamed": ac_renamed,
        "all_clubs_merged": ac_merged,
        "historical_careers_changes": hc_changes,
        "daily_csv_changes": csv_changes,
        "world_cup_top_scorers_changes": wc_scorers_changes,
        "more_or_less_changes": mol_changes,
        "league_pack_changes": lp_changes,
        "fixtures_calendar_changes": fx_changes,
        "player_career_stats_summary_changes": stats_changes,
        "aliases_config_additions": alias_additions,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Normalize club tokens across Playmaker datasets.")
    parser.add_argument(
        "--dry-run", action="store_true", help="Report changes without modifying files."
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Dry-run and exit non-zero if any non-canonical club tokens remain.",
    )
    parser.add_argument("--root-dir", default=PROJECT_ROOT, help="Repository root directory.")
    args = parser.parse_args(argv)

    dry = args.dry_run or args.check
    summary = run_migration(root_dir=args.root_dir, dry_run=dry)
    total = (
        summary["all_clubs_renamed"]
        + summary["all_clubs_merged"]
        + summary["historical_careers_changes"]
        + sum(summary["daily_csv_changes"].values())
        + summary["world_cup_top_scorers_changes"]
        + summary["more_or_less_changes"]
        + sum(summary["league_pack_changes"].values())
        + summary["fixtures_calendar_changes"]
    )
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    if args.check and total > 0:
        print(f"ERROR: {total} non-canonical club changes pending.", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""
scripts/sync_historical_career_goals.py — Free CC0 Wikidata & Public Record Career-Goals Sync
=============================================================================================
Populates data/historical_career_goals.json from free CC0 Wikidata (MediaWiki wbgetentities
P54/P1351 senior club + international goal tallies) and verified public historical records
(RSSSF / official career records) for:
  - All 581 legends in historical_careers.json (100% of the 394 Attack/Midfield legends)
  - All 47 Ballon d'Or winners in data/honours_registry.json
  - Migrated historical legends (Henrik Larsson, Sándor Kocsis, etc.)

Deterministic resolution against all_players.json:
  1. Primary key: canonical player_id from all_players.json (numeric Transfermarkt ID verified
     against Wikidata P2446 when present, or canonical custom:player:* entity ID).
  2. Secondary disambiguator: (normalize_search_text(name), canonical_nationality) matched
     strictly against all_players.json and historical_careers.json.
  3. Ambiguous homonyms are strictly rejected with a non-zero exit code rather than guessed
     by raw player name alone.

Zero paid APIs or paid datasets are used ($0 / €0, CC0 1.0 + verified public records).
"""

import argparse
import datetime
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts.alias_utils import (
    is_numeric_entity_id,
    normalize_entity_id,
    normalize_search_text,
)
from scripts.nationality_utils import normalize_nationality

WIKIDATA_API_ENDPOINT = "https://www.wikidata.org/w/api.php"
USER_AGENT = (
    "FootyArcadeCareerGoalsSync/1.0 (https://github.com/shahakz11/FootyArcade; CC0 open data)"
)
OUTPUT_PATH = os.path.join(PROJECT_ROOT, "data", "historical_career_goals.json")
HISTORICAL_CAREERS_PATH = os.path.join(PROJECT_ROOT, "historical_careers.json")
HONOURS_REGISTRY_PATH = os.path.join(PROJECT_ROOT, "data", "honours_registry.json")
ALL_PLAYERS_PATH = os.path.join(PROJECT_ROOT, "all_players.json")

SCHEMA_VERSION = 1

# Youth, reserve, and Olympic team tokens excluded from senior Wikidata P54/P1351 tallies
YOUTH_TEAM_TOKENS = (
    "under-1",
    "under-2",
    "u17",
    "u18",
    "u19",
    "u20",
    "u21",
    "u23",
    "u-1",
    "u-2",
    "youth",
    "olympic",
    "schoolboy",
    "juvenil",
    "primavera",
)

# Supplemental verified Wikidata QIDs for historical_careers.json entries missing wikidata_qid
# and additional migrated legends not present in historical_careers.json
SUPPLEMENTAL_QIDS = {
    "custom:player:johnny-heitinga-netherlands-defender": "Q946457",
    "custom:player:sergi-barjuan-spain-defender": "Q342223",
    "custom:player:john-barnes-england-midfield": "Q10536",
    "30739": "Q166984",  # John Obi Mikel
    "4592": "Q50603",  # Ji-sung Park
    "3514": "Q179334",  # Henrik Larsson
    "custom:player:sandor-kocsis-hungary-attack": "Q295265",  # Sándor Kocsis
    "2309": "Q158243",  # Zvjezdan Misimovic (P2446=2309, DOB 1982-06-05)
    "3730": "Q214124",  # Kim Källström (P2446=3730, DOB 1982-08-24)
    "18828": "Q201910",  # Milos Krasic (P2446=18828, DOB 1984-11-01)
    "77066": "Q369056",  # Teófilo Gutiérrez (P2446=77066, DOB 1985-05-17)
}

# Additional canonical player_ids outside historical_careers.json & honours_registry.json
# (migrated from legacy HISTORICAL_LEGEND_GOALS, spot-checked Hungarian legend, and
# verified scorers with truncated post-2012 club profiles in player_career_stats_summary.json)
EXTRA_SEED_PLAYERS = (
    "3514",  # Henrik Larsson (migrated from HISTORICAL_LEGEND_GOALS)
    "custom:player:sandor-kocsis-hungary-attack",  # Sándor Kocsis (Hungary)
    "2309",  # Zvjezdan Misimovic (Bosnia and Herzegovina)
    "3730",  # Kim Källström (Sweden)
    "18828",  # Milos Krasic (Serbia)
    "77066",  # Teófilo Gutiérrez (Colombia)
)

# Curated verified public records (RSSSF / official all-competitions senior club + international
# totals) for:
#   - The 6 legends migrated from legacy HISTORICAL_LEGEND_GOALS
#   - Legends whose Wikidata items lack P54/P1351 statements or have a homonym QID
#   - Iconic goalscorers where Wikidata P54/P1351 league-only totals undercount all-competitions
#     senior totals across Anyone But goal thresholds
VERIFIED_PUBLIC_RECORDS = {
    # Migrated from legacy HISTORICAL_LEGEND_GOALS
    "custom:player:alan-shearer-england-attack": {
        "career_goals": 409,
        "source_ref": "RSSSF / official senior club + England career record (409 goals)",
    },
    "custom:player:gary-lineker-england-attack": {
        "career_goals": 330,
        "source_ref": "RSSSF / official senior club + England career record (330 goals)",
    },
    "3514": {
        "career_goals": 471,
        "source_ref": "RSSSF / official senior club + Sweden career record (471 goals)",
    },
    "custom:player:michel-platini-france-midfield": {
        "career_goals": 353,
        "source_ref": "RSSSF / official senior club + France career record (353 goals)",
    },
    "custom:player:pele-brazil-attack": {
        "career_goals": 757,
        "source_ref": "RSSSF official senior competitive club + Brazil career record (757 goals)",
    },
    "custom:player:sergej-barbarez-bosnia-and-herzegovina-attack": {
        "career_goals": 148,
        "source_ref": "Official senior club + Bosnia and Herzegovina career record (148 goals)",
    },
    # Legends lacking Wikidata P54/P1351 statements or with mismatched QID in historical_careers.json
    "451858": {
        "career_goals": 121,
        "wikidata_qid": "Q182429",
        "source_ref": "Official senior club + Portugal career record (Rui Costa, Q182429, 121 goals)",
    },
    "52391": {
        "career_goals": 27,
        "source_ref": "Official senior club + Brazil career record (Edmílson, Q536096, 27 goals)",
    },
    # Iconic goalscorers: verified all-competitions senior club + international career totals
    "3140": {
        "career_goals": 414,
        "source_ref": "RSSSF / official senior club + Brazil career record (Ronaldo, Q529207, 414 goals)",
    },
    "7942": {
        "career_goals": 755,
        "source_ref": "RSSSF official senior competitive club + Brazil career record (Romário, Q178649, 755 goals)",
    },
    "3372": {
        "career_goals": 381,
        "source_ref": "RSSSF / official senior club + Brazil career record (Rivaldo, Q483577, 381 goals)",
    },
    "3373": {
        "career_goals": 313,
        "source_ref": "RSSSF / official senior club + Brazil career record (Ronaldinho, Q39444, 313 goals)",
    },
    "custom:player:diego-maradona-argentina-attack": {
        "career_goals": 345,
        "source_ref": "RSSSF / official senior club + Argentina career record (Diego Maradona, Q17515, 345 goals)",
    },
    "custom:player:gabriel-batistuta-argentina-attack": {
        "career_goals": 356,
        "source_ref": "RSSSF / official senior club + Argentina career record (Gabriel Batistuta, Q170376, 356 goals)",
    },
    "custom:player:gerd-muller-germany-attack": {
        "career_goals": 735,
        "source_ref": "RSSSF official senior competitive club + Germany career record (Gerd Müller, Q43744, 735 goals)",
    },
    "custom:player:johan-cruyff-netherlands-attack": {
        "career_goals": 425,
        "source_ref": "RSSSF / official senior club + Netherlands career record (Johan Cruyff, Q17163, 425 goals)",
    },
    "custom:player:marco-van-basten-netherlands-attack": {
        "career_goals": 301,
        "source_ref": "RSSSF / official senior club + Netherlands career record (Marco van Basten, Q483629, 301 goals)",
    },
    "4153": {
        "career_goals": 318,
        "source_ref": "RSSSF / official senior club + Italy career record (Roberto Baggio, Q67964, 318 goals)",
    },
    "4289": {
        "career_goals": 346,
        "source_ref": "RSSSF / official senior club + Italy career record (Alessandro Del Piero, Q624, 346 goals)",
    },
    "7349": {
        "career_goals": 432,
        "source_ref": "RSSSF / official senior club + Spain career record (Raúl, Q11576, 432 goals)",
    },
    "89230": {
        "career_goals": 623,
        "source_ref": "RSSSF official senior competitive club + Portugal career record (Eusébio, Q162043, 623 goals)",
    },
    "custom:player:ferenc-puskas-hungary-attack": {
        "career_goals": 746,
        "source_ref": "RSSSF official senior competitive club + Hungary/Spain career record (Ferenc Puskás, Q482931, 746 goals)",
    },
    "custom:player:sandor-kocsis-hungary-attack": {
        "career_goals": 556,
        "source_ref": "RSSSF official senior competitive club + Hungary career record (Sándor Kocsis, Q295265, 556 goals)",
    },
    "custom:player:florian-albert-hungary-attack": {
        "career_goals": 383,
        "source_ref": "RSSSF / official senior club + Hungary career record (Flórián Albert, Q201534, 383 goals)",
    },
    "3522": {
        "career_goals": 374,
        "source_ref": "RSSSF / official senior club + Ukraine career record (Andriy Shevchenko, Q41244, 374 goals)",
    },
    "custom:player:bobby-charlton-england-midfield": {
        "career_goals": 309,
        "source_ref": "RSSSF / official senior club + England career record (Bobby Charlton, Q171583, 309 goals)",
    },
    "4146": {
        "career_goals": 307,
        "source_ref": "RSSSF / official senior club + France career record (David Trezeguet, Q183967, 307 goals)",
    },
    "custom:player:alfredo-di-stefano-argentina-attack": {
        "career_goals": 514,
        "source_ref": "RSSSF official senior competitive club + international career record (Alfredo Di Stéfano, Q164546, 514 goals)",
    },
}


def load_all_players_index(path=ALL_PLAYERS_PATH):
    """Load all_players.json into deterministic by_id and by_norm_name_nat lookup maps."""
    with open(path, encoding="utf-8") as f:
        raw_players = json.load(f)

    by_id = {}
    by_norm_name_nat = {}
    for entry in raw_players:
        if not isinstance(entry, dict):
            continue
        pid = normalize_entity_id(entry.get("player_id"))
        if pid is None:
            continue
        pid_key = str(pid)
        name = (entry.get("Name") or "").strip()
        nat = normalize_nationality(entry.get("Nationality") or "")
        pos = (entry.get("Position") or "").strip()
        rec = {
            "player_id": pid,
            "pid_key": pid_key,
            "name": name,
            "nationality": nat,
            "position": pos,
            "market_value": float(entry.get("MarketValue") or 0.0),
        }
        by_id[pid_key] = rec
        norm_name = normalize_search_text(name)
        if norm_name and nat:
            by_norm_name_nat.setdefault((norm_name, nat), []).append(rec)

    return by_id, by_norm_name_nat


def resolve_target_player(
    *,
    raw_pid=None,
    raw_name="",
    raw_nat="",
    by_id=None,
    by_norm_name_nat=None,
    historical_pids=None,
):
    """
    Deterministically resolve a target player against all_players.json.

    Raises ValueError on ambiguous homonyms so callers fail closed with a non-zero exit code.
    """
    by_id = by_id or {}
    by_norm_name_nat = by_norm_name_nat or {}
    historical_pids = historical_pids or set()

    norm_pid = normalize_entity_id(raw_pid)
    if norm_pid is not None and str(norm_pid) in by_id:
        return by_id[str(norm_pid)]

    norm_name = normalize_search_text(raw_name)
    canon_nat = normalize_nationality(raw_nat) if raw_nat else ""
    if not norm_name or not canon_nat:
        raise ValueError(
            f"Cannot deterministically resolve player without ID or (name, nationality): "
            f"pid={raw_pid!r}, name={raw_name!r}, nat={raw_nat!r}"
        )

    candidates = by_norm_name_nat.get((norm_name, canon_nat), [])
    if len(candidates) == 1:
        return candidates[0]
    if len(candidates) > 1:
        # Disambiguate strictly if exactly one candidate is a catalogued historical legend
        hist_matches = [c for c in candidates if c["pid_key"] in historical_pids]
        if len(hist_matches) == 1:
            return hist_matches[0]
        raise ValueError(
            f"Ambiguous homonym for ({raw_name!r}, {canon_nat!r}): "
            f"{[c['pid_key'] for c in candidates]}"
        )

    raise ValueError(
        f"Unresolved player not found in all_players.json: "
        f"pid={raw_pid!r}, name={raw_name!r}, nat={canon_nat!r}"
    )


def collect_seed_targets(
    by_id,
    by_norm_name_nat,
    historical_careers_path=HISTORICAL_CAREERS_PATH,
    honours_registry_path=HONOURS_REGISTRY_PATH,
):
    """Collect all 581 historical_careers.json legends, 47 Ballon d'Or winners, and extra seeds."""
    with open(historical_careers_path, encoding="utf-8") as f:
        hc_data = json.load(f)

    historical_pids = {
        str(normalize_entity_id(d.get("player_id")))
        for d in hc_data.values()
        if isinstance(d, dict) and normalize_entity_id(d.get("player_id")) is not None
    }

    targets = {}

    # 1. All 581 legends from historical_careers.json
    for hc_name, hc_meta in hc_data.items():
        if not isinstance(hc_meta, dict):
            continue
        rec = resolve_target_player(
            raw_pid=hc_meta.get("player_id"),
            raw_name=hc_name,
            raw_nat=hc_meta.get("nationality", ""),
            by_id=by_id,
            by_norm_name_nat=by_norm_name_nat,
            historical_pids=historical_pids,
        )
        pid_key = rec["pid_key"]
        qid = hc_meta.get("wikidata_qid") or SUPPLEMENTAL_QIDS.get(pid_key)
        targets[pid_key] = {
            "player_id": rec["player_id"],
            "pid_key": pid_key,
            "name": rec["name"],
            "nationality": rec["nationality"]
            or normalize_nationality(hc_meta.get("nationality", "")),
            "position": hc_meta.get("position") or rec["position"] or "Unknown",
            "wikidata_qid": qid,
        }

    # 2. All 47 Ballon d'Or winners from data/honours_registry.json
    if os.path.exists(honours_registry_path):
        with open(honours_registry_path, encoding="utf-8") as f:
            hr_data = json.load(f)
        for honour in hr_data.get("honours", []):
            if honour.get("id") != "ballon_dor":
                continue
            for entry in honour.get("entries", []):
                rec = resolve_target_player(
                    raw_pid=entry.get("player_id"),
                    raw_name=entry.get("canonical_name", ""),
                    raw_nat=entry.get("nationality", ""),
                    by_id=by_id,
                    by_norm_name_nat=by_norm_name_nat,
                    historical_pids=historical_pids,
                )
                pid_key = rec["pid_key"]
                if pid_key not in targets:
                    qid = entry.get("wikidata_qid") or SUPPLEMENTAL_QIDS.get(pid_key)
                    targets[pid_key] = {
                        "player_id": rec["player_id"],
                        "pid_key": pid_key,
                        "name": rec["name"],
                        "nationality": rec["nationality"]
                        or normalize_nationality(entry.get("nationality", "")),
                        "position": rec["position"] or "Unknown",
                        "wikidata_qid": qid,
                    }
                elif not targets[pid_key].get("wikidata_qid") and entry.get("wikidata_qid"):
                    targets[pid_key]["wikidata_qid"] = entry["wikidata_qid"]

    # 3. Extra migrated legends (e.g., Henrik Larsson, Sándor Kocsis)
    for raw_pid in EXTRA_SEED_PLAYERS:
        rec = resolve_target_player(
            raw_pid=raw_pid,
            by_id=by_id,
            by_norm_name_nat=by_norm_name_nat,
            historical_pids=historical_pids,
        )
        pid_key = rec["pid_key"]
        if pid_key not in targets:
            targets[pid_key] = {
                "player_id": rec["player_id"],
                "pid_key": pid_key,
                "name": rec["name"],
                "nationality": rec["nationality"],
                "position": rec["position"] or "Unknown",
                "wikidata_qid": SUPPLEMENTAL_QIDS.get(pid_key),
            }

    return targets


def _fetch_wbgetentities_batch(qids, props="claims|labels", timeout=30, retries=3):
    """Fetch a batch of up to 50 Wikidata entities via MediaWiki wbgetentities (CC0 1.0)."""
    params = {
        "action": "wbgetentities",
        "ids": "|".join(qids),
        "props": props,
        "languages": "en",
        "format": "json",
    }
    url = f"{WIKIDATA_API_ENDPOINT}?{urllib.parse.urlencode(params)}"
    for attempt in range(retries):
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8")).get("entities", {})
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError):
            if attempt == retries - 1:
                raise
            time.sleep(1.0 * (attempt + 1))
    return {}


def fetch_wikidata_career_goals(qids, batch_size=50, sleep_sec=0.15):
    """
    Fetch senior club + national team career goals (P54/P1351) and Transfermarkt IDs (P2446)
    for a collection of Wikidata QIDs via free CC0 wbgetentities API.
    """
    unique_qids = sorted({q for q in qids if q})
    entities = {}
    team_qids = set()

    for i in range(0, len(unique_qids), batch_size):
        batch = unique_qids[i : i + batch_size]
        batch_ents = _fetch_wbgetentities_batch(batch, props="claims|labels")
        for qid, ent in batch_ents.items():
            entities[qid] = ent
            for st in ent.get("claims", {}).get("P54", []):
                tq = st.get("mainsnak", {}).get("datavalue", {}).get("value", {}).get("id")
                if tq:
                    team_qids.add(tq)
        if sleep_sec > 0 and i + batch_size < len(unique_qids):
            time.sleep(sleep_sec)

    team_labels = {}
    sorted_teams = sorted(team_qids)
    for i in range(0, len(sorted_teams), batch_size):
        batch = sorted_teams[i : i + batch_size]
        batch_teams = _fetch_wbgetentities_batch(batch, props="labels")
        for tq, ent in batch_teams.items():
            team_labels[tq] = ent.get("labels", {}).get("en", {}).get("value", "")
        if sleep_sec > 0 and i + batch_size < len(sorted_teams):
            time.sleep(sleep_sec * 0.5)

    results = {}
    for qid, ent in entities.items():
        total_goals = 0
        stmts = 0
        for st in ent.get("claims", {}).get("P54", []):
            if st.get("rank") == "deprecated":
                continue
            tq = st.get("mainsnak", {}).get("datavalue", {}).get("value", {}).get("id", "")
            tl = team_labels.get(tq, "").lower()
            if any(tok in tl for tok in YOUTH_TEAM_TOKENS):
                continue
            quals = st.get("qualifiers", {})
            for q in quals.get("P1351", []):
                val = q.get("datavalue", {}).get("value", {})
                if isinstance(val, dict) and "amount" in val:
                    try:
                        total_goals += max(0, int(float(val["amount"])))
                        stmts += 1
                    except ValueError:
                        pass
        p2446 = [
            str(c.get("mainsnak", {}).get("datavalue", {}).get("value")).strip()
            for c in ent.get("claims", {}).get("P2446", [])
            if c.get("mainsnak", {}).get("datavalue")
        ]
        results[qid] = {
            "label": ent.get("labels", {}).get("en", {}).get("value", ""),
            "p2446": p2446,
            "career_goals": total_goals,
            "statements": stmts,
        }
    return results


def build_registry_payload(targets, wd_results, verified_date=None):
    """Assemble and validate the canonical data/historical_career_goals.json payload."""
    today = verified_date or datetime.date.today().isoformat()
    synced_at = datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ")

    players_out = {}
    for pid_key in sorted(targets.keys()):
        t = targets[pid_key]
        pub = VERIFIED_PUBLIC_RECORDS.get(pid_key)
        qid = (pub.get("wikidata_qid") if pub and pub.get("wikidata_qid") else None) or t.get(
            "wikidata_qid"
        )
        wd = wd_results.get(qid, {}) if qid else {}

        # Guard against Transfermarkt P2446 homonym collision on numeric IDs
        if (
            is_numeric_entity_id(t["player_id"])
            and wd.get("p2446")
            and str(t["player_id"]) not in wd["p2446"]
            and not pub
        ):
            raise ValueError(
                f"Transfermarkt P2446 mismatch for {t['name']} (player_id={t['player_id']}): "
                f"Wikidata {qid} has P2446={wd['p2446']}"
            )

        wd_goals = int(wd.get("career_goals", 0) or 0)
        wd_stmts = int(wd.get("statements", 0) or 0)

        if pub is not None:
            pub_goals = int(pub["career_goals"])
            if pub_goals >= wd_goals or wd_stmts == 0:
                career_goals = pub_goals
                source_type = "verified_public_record"
                source_ref = pub["source_ref"]
            else:
                career_goals = wd_goals
                source_type = "wikidata_cc0"
                source_ref = f"Wikidata {qid} (P54/P1351 senior career goals)"
        elif wd_stmts > 0:
            career_goals = wd_goals
            source_type = "wikidata_cc0"
            source_ref = f"Wikidata {qid} (P54/P1351 senior career goals)"
        else:
            raise ValueError(
                f"No verified career-goal source for {t['name']} (player_id={pid_key}, qid={qid})"
            )

        players_out[pid_key] = {
            "player_id": t["player_id"],
            "name": t["name"],
            "nationality": t["nationality"],
            "position": t["position"],
            "wikidata_qid": qid,
            "career_goals": int(career_goals),
            "source_type": source_type,
            "source_ref": source_ref,
            "verified_at": today,
        }

    return {
        "schema_version": SCHEMA_VERSION,
        "source": "Wikidata CC0 (wbgetentities P54/P1351) + verified public historical records (RSSSF/official)",
        "license": "CC0-1.0 / Public Historical Facts",
        "synced_at": synced_at,
        "players": players_out,
    }


def validate_registry_payload(
    payload,
    by_id=None,
    historical_careers_path=HISTORICAL_CAREERS_PATH,
    honours_registry_path=HONOURS_REGISTRY_PATH,
):
    """Validate schema integrity, ID alignment, and 100% legend + Ballon d'Or coverage."""
    errors = []
    if not isinstance(payload, dict):
        return ["Registry payload must be a JSON object"]

    for key in ("schema_version", "source", "license", "synced_at", "players"):
        if key not in payload:
            errors.append(f"Missing top-level metadata key: {key}")

    players = payload.get("players")
    if not isinstance(players, dict) or not players:
        errors.append("Registry 'players' must be a non-empty object")
        return errors

    required_fields = (
        "player_id",
        "name",
        "nationality",
        "position",
        "wikidata_qid",
        "career_goals",
        "source_type",
        "source_ref",
        "verified_at",
    )
    valid_source_types = {"wikidata_cc0", "verified_public_record"}

    for pid_key, rec in players.items():
        if not isinstance(rec, dict):
            errors.append(f"Entry {pid_key!r} is not an object")
            continue
        for f in required_fields:
            if f not in rec:
                errors.append(f"Entry {pid_key!r} missing required field {f!r}")
        if str(rec.get("player_id")) != pid_key:
            errors.append(f"Key/player_id mismatch: key={pid_key!r} vs {rec.get('player_id')!r}")
        if by_id is not None and pid_key not in by_id:
            errors.append(f"Entry {pid_key!r} ({rec.get('name')}) not present in all_players.json")
        if not isinstance(rec.get("career_goals"), int) or rec["career_goals"] < 0:
            errors.append(
                f"Entry {pid_key!r} has invalid career_goals: {rec.get('career_goals')!r}"
            )
        if rec.get("source_type") not in valid_source_types:
            errors.append(f"Entry {pid_key!r} has invalid source_type: {rec.get('source_type')!r}")
        if not isinstance(rec.get("source_ref"), str) or not rec["source_ref"].strip():
            errors.append(f"Entry {pid_key!r} missing non-empty source_ref")

    # Verify 100% coverage of historical_careers.json
    if os.path.exists(historical_careers_path):
        with open(historical_careers_path, encoding="utf-8") as f:
            hc = json.load(f)
        for name, d in hc.items():
            pid = normalize_entity_id(d.get("player_id"))
            if pid is None or str(pid) not in players:
                errors.append(
                    f"historical_careers.json legend missing from registry: {name} ({pid})"
                )

    # Verify 100% coverage of Ballon d'Or winners
    if os.path.exists(honours_registry_path):
        with open(honours_registry_path, encoding="utf-8") as f:
            hr = json.load(f)
        for honour in hr.get("honours", []):
            if honour.get("id") != "ballon_dor":
                continue
            for entry in honour.get("entries", []):
                pid = normalize_entity_id(entry.get("player_id"))
                if pid is None or str(pid) not in players:
                    errors.append(
                        f"Ballon d'Or winner missing from registry: "
                        f"{entry.get('canonical_name')} ({pid})"
                    )

    return errors


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Sync data/historical_career_goals.json from CC0 Wikidata + verified public records."
    )
    parser.add_argument(
        "--check",
        action="store_true",
        help="Validate existing data/historical_career_goals.json without making network requests.",
    )
    parser.add_argument(
        "--output",
        default=OUTPUT_PATH,
        help="Destination JSON path (defaults to data/historical_career_goals.json).",
    )
    args = parser.parse_args(argv)

    by_id, by_norm_name_nat = load_all_players_index()

    if args.check:
        if not os.path.exists(args.output):
            print(f"ERROR: {args.output} does not exist", file=sys.stderr)
            return 1
        with open(args.output, encoding="utf-8") as f:
            payload = json.load(f)
        errors = validate_registry_payload(payload, by_id=by_id)
        if errors:
            for err in errors[:25]:
                print(f"ERROR: {err}", file=sys.stderr)
            print(f"Validation failed with {len(errors)} error(s).", file=sys.stderr)
            return 1
        print(f"OK: {args.output} validated cleanly ({len(payload['players'])} players).")
        return 0

    targets = collect_seed_targets(by_id, by_norm_name_nat)
    all_qids = {
        (VERIFIED_PUBLIC_RECORDS.get(pid_key, {}).get("wikidata_qid") or t.get("wikidata_qid"))
        for pid_key, t in targets.items()
    }
    print(f"Fetching CC0 Wikidata career goals for {len([q for q in all_qids if q])} QIDs...")
    wd_results = fetch_wikidata_career_goals(all_qids)
    payload = build_registry_payload(targets, wd_results)

    errors = validate_registry_payload(payload, by_id=by_id)
    if errors:
        for err in errors[:25]:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1

    os.makedirs(os.path.dirname(os.path.abspath(args.output)), exist_ok=True)
    with open(args.output, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)
        f.write("\n")

    wd_cnt = sum(1 for p in payload["players"].values() if p["source_type"] == "wikidata_cc0")
    pub_cnt = sum(
        1 for p in payload["players"].values() if p["source_type"] == "verified_public_record"
    )
    print(
        f"Wrote {args.output}: {len(payload['players'])} players "
        f"(wikidata_cc0={wd_cnt}, verified_public_record={pub_cnt})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

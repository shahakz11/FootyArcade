#!/usr/bin/env python3
"""
scripts/reconcile_wikidata_career_stats.py

Deterministic $0 Wikidata CC0 reconciliation pass for missing senior
international caps/goals (and cross-checked historical clubs).

Matches players STRICTLY by Transfermarkt ID (Wikidata property P2446)
verified against date of birth (P569) and nationality (P27 / P1532).
Never uses fuzzy name-only matching.

Writes a deterministic, sorted local cache to:
    data/wikidata_career_backfill.json
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

try:
    from scripts.nationality_utils import normalize_nationality
except ImportError:
    from nationality_utils import normalize_nationality

WIKIDATA_SPARQL_ENDPOINT = "https://query.wikidata.org/sparql"
USER_AGENT = "PlaymakerFootyArcade/1.0 (https://playmaker.best; data-integrity-bot)"
DEFAULT_OUTPUT_PATH = os.path.join(REPO_ROOT, "data", "wikidata_career_backfill.json")

NON_SENIOR_NAT_TEAM_RE = re.compile(
    r"(?:\bunder[- ]?\d+\b|\bU[- ]?\d+\b|\bolympic\b|\byouth\b|\bjunior\b|\bamateur\b|"
    r"\bB\s+national\b|\bnational\s+B\b|\bschoolboys\b|\bfutsal\b|\bbeach\b|\bwomen\b|"
    r"\b(?:Catalonia|Galicia|Basque|Andalusia|Navarre|Asturias|Aragon|Cantabria|"
    r"Valencian|Murcia|Extremadura|Castile|Canary Islands|Balearic|Corsica|Brittany|"
    r"Occitania|Padania|Sardinia|Sicily|Silesia|Bavaria)\b)",
    re.IGNORECASE,
)

CUTOFF_DATE = "2025-09-30"

# Verified senior players whose genuine senior international goals exceed caps
SENIOR_GOALS_EXCEED_CAPS_ALLOWLIST: frozenset[int] = frozenset({418560, 647384})


def _is_senior_national_team_label(label: str) -> bool:
    if not label:
        return False
    low = label.lower()
    if "national" not in low:
        return False
    if NON_SENIOR_NAT_TEAM_RE.search(label):
        return False
    return True


def _query_wikidata_batch(
    tm_ids: list[int],
    timeout: int = 45,
    retries: int = 3,
) -> list[dict]:
    values_clause = " ".join(f'"{pid}"' for pid in tm_ids)
    query = f"""
SELECT ?tmId ?item ?dob ?citizenshipLabel ?sportCountryLabel ?team ?teamLabel ?matches ?goals ?startTime WHERE {{
  VALUES ?tmId {{ {values_clause} }}
  ?item wdt:P2446 ?tmId .
  OPTIONAL {{ ?item wdt:P569 ?dob . }}
  OPTIONAL {{ ?item wdt:P27 ?citizenship . }}
  OPTIONAL {{ ?item wdt:P1532 ?sportCountry . }}
  ?item p:P54 ?stmt .
  ?stmt ps:P54 ?team .
  ?team wdt:P31/wdt:P279* wd:Q6979593 .
  OPTIONAL {{ ?stmt pq:P1350 ?matches . }}
  OPTIONAL {{ ?stmt pq:P1351 ?goals . }}
  OPTIONAL {{ ?stmt pq:P580 ?startTime . }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}
"""
    url = (
        WIKIDATA_SPARQL_ENDPOINT + "?" + urllib.parse.urlencode({"query": query, "format": "json"})
    )
    headers = {
        "User-Agent": USER_AGENT,
        "Accept": "application/sparql-results+json",
    }
    last_exc: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
                return payload.get("results", {}).get("bindings", [])
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            last_exc = exc
            time.sleep(2.0 * (attempt + 1))
    raise RuntimeError(f"Wikidata SPARQL batch query failed after {retries} attempts: {last_exc}")


def _extract_dob_date(raw_dob: str | None) -> str:
    if not raw_dob:
        return ""
    s = str(raw_dob).strip()
    m = re.match(r"(\d{4}-\d{2}-\d{2})", s)
    return m.group(1) if m else ""


def _nat_matches(expected_nat: str, candidate_nats: set[str]) -> bool:
    if not expected_nat or expected_nat.lower() == "unknown" or not candidate_nats:
        return True
    norm_exp = normalize_nationality(expected_nat).lower()
    for cand in candidate_nats:
        if not cand:
            continue
        norm_c = normalize_nationality(cand).lower()
        if norm_c == norm_exp:
            return True
        # Handle United Kingdom / Home Nations alignment (England, Scotland, Wales, Northern Ireland)
        if norm_exp in {"england", "scotland", "wales", "northern ireland"} and norm_c in {
            "united kingdom",
            "great britain",
        }:
            return True
        # Handle Kingdom of the Netherlands -> Netherlands
        if norm_exp == "netherlands" and "netherlands" in norm_c:
            return True
    return False


def reconcile_zero_cap_players(
    output_path: str = DEFAULT_OUTPUT_PATH,
    min_peak_value: float = 10_000_000.0,
    batch_size: int = 35,
    sleep_seconds: float = 0.8,
) -> dict:
    """
    Finds players in data/player_career_stats_summary.json with 0 international caps
    (and peak_market_value >= min_peak_value), reconciles them against Wikidata CC0
    strictly via Transfermarkt ID (P2446) + DOB/nationality verification, cross-checks
    historical_careers.json, and writes data/wikidata_career_backfill.json.
    """
    summary_path = os.path.join(REPO_ROOT, "data", "player_career_stats_summary.json")
    with open(summary_path, "r", encoding="utf-8") as f:
        summary = json.load(f)
    profiles = summary.get("profiles", {})

    # Load historical_careers.json for QID cross-check
    hist_qid_by_pid: dict[int, str] = {}
    hist_path = os.path.join(REPO_ROOT, "historical_careers.json")
    if os.path.exists(hist_path):
        with open(hist_path, "r", encoding="utf-8") as f:
            hist_data = json.load(f)
        if isinstance(hist_data, dict):
            for entry in hist_data.values():
                if isinstance(entry, dict) and entry.get("player_id") and entry.get("wikidata_qid"):
                    try:
                        hist_qid_by_pid[int(entry["player_id"])] = str(entry["wikidata_qid"])
                    except (TypeError, ValueError):
                        pass

    # Load all_players.json for nationality fallback
    all_players_nat: dict[int, str] = {}
    ap_path = os.path.join(REPO_ROOT, "all_players.json")
    if os.path.exists(ap_path):
        with open(ap_path, "r", encoding="utf-8") as f:
            for p in json.load(f):
                if isinstance(p, dict) and p.get("player_id") is not None:
                    try:
                        pid = int(p["player_id"])
                        nat = str(p.get("Nationality") or "").strip()
                        if nat:
                            all_players_nat[pid] = normalize_nationality(nat)
                    except (TypeError, ValueError):
                        pass

    # Load date_of_birth from players.csv if available via KAGGLEHUB_CACHE
    dob_by_pid: dict[int, str] = {}
    try:
        import pandas as pd
        from scripts.kaggle_cache import resolve_kaggle_dataset_dir

        dc_dir = resolve_kaggle_dataset_dir(
            "davidcariboo/player-scores", preferred_versions=["679", "671"]
        )
        if dc_dir and os.path.exists(os.path.join(dc_dir, "players.csv")):
            df_p = pd.read_csv(
                os.path.join(dc_dir, "players.csv"),
                usecols=["player_id", "date_of_birth"],
                low_memory=False,
            )
            for row in df_p.dropna(subset=["player_id", "date_of_birth"]).itertuples():
                dob_by_pid[int(row.player_id)] = _extract_dob_date(row.date_of_birth)
    except Exception:
        pass

    # Candidate player_ids: 0 international caps in summary (prioritize More or Less pool >=25M, then >=min_peak_value)
    candidates: list[int] = []
    for pid_str, prof in profiles.items():
        try:
            pid = int(pid_str)
        except ValueError:
            continue
        intl = prof.get("international") or {}
        caps = int(intl.get("caps") or 0)
        peak_mv = float(prof.get("peak_market_value") or 0.0)
        if caps == 0 and peak_mv >= min_peak_value:
            candidates.append(pid)

    candidates.sort()
    print(f"Querying Wikidata CC0 (P2446) for {len(candidates)} zero-cap players...")

    raw_by_pid: dict[int, list[dict]] = defaultdict(list)
    for start in range(0, len(candidates), batch_size):
        batch = candidates[start : start + batch_size]
        bindings = _query_wikidata_batch(batch)
        for row in bindings:
            tm_val = row.get("tmId", {}).get("value", "")
            if tm_val.isdigit():
                raw_by_pid[int(tm_val)].append(row)
        print(
            f"  Batch {start // batch_size + 1}/{(len(candidates) + batch_size - 1) // batch_size}: "
            f"{len(bindings)} bindings"
        )
        time.sleep(sleep_seconds)

    backfill_players: dict[str, dict] = {}
    verified_count = 0
    rejected_dob = 0
    rejected_nat = 0

    for pid in candidates:
        rows = raw_by_pid.get(pid)
        if not rows:
            continue

        prof = profiles.get(str(pid), {})
        expected_dob = dob_by_pid.get(pid, "")
        expected_nat = prof.get("nationality") or all_players_nat.get(pid, "")
        if str(expected_nat).lower() == "unknown":
            expected_nat = all_players_nat.get(pid, "")

        # Group by Wikidata QID (in case of multiple items, pick verified one)
        by_qid: dict[str, list[dict]] = defaultdict(list)
        for r in rows:
            item_uri = r.get("item", {}).get("value", "")
            qid = item_uri.rsplit("/", 1)[-1]
            if qid:
                by_qid[qid].append(r)

        chosen_qid = None
        chosen_rows = None
        expected_hist_qid = hist_qid_by_pid.get(pid)

        for qid, q_rows in sorted(by_qid.items()):
            if expected_hist_qid and qid != expected_hist_qid and expected_hist_qid in by_qid:
                continue
            wd_dobs = {_extract_dob_date(r.get("dob", {}).get("value")) for r in q_rows}
            wd_dobs.discard("")
            if expected_dob and wd_dobs and expected_dob not in wd_dobs:
                rejected_dob += 1
                continue

            wd_nats = set()
            for r in q_rows:
                for k in ("citizenshipLabel", "sportCountryLabel"):
                    val = r.get(k, {}).get("value", "").strip()
                    if val:
                        wd_nats.add(val)
            if not _nat_matches(expected_nat, wd_nats):
                rejected_nat += 1
                continue

            chosen_qid = qid
            chosen_rows = q_rows
            break

        if not chosen_qid or not chosen_rows:
            continue

        # Aggregate senior national team rows (deduplicated by team URI -> max matches/goals)
        senior_teams: dict[str, tuple[str, int, int]] = {}
        for r in chosen_rows:
            team_uri = r.get("team", {}).get("value", "")
            team_label = r.get("teamLabel", {}).get("value", "")
            if not _is_senior_national_team_label(team_label):
                continue
            start_date = _extract_dob_date(r.get("startTime", {}).get("value"))
            if start_date and start_date > CUTOFF_DATE:
                continue
            m_raw = r.get("matches", {}).get("value")
            g_raw = r.get("goals", {}).get("value")
            if m_raw is None:
                continue
            try:
                m_int = int(float(m_raw))
                g_int = int(float(g_raw)) if g_raw is not None else 0
            except (TypeError, ValueError):
                continue
            if m_int <= 0 or g_int < 0:
                continue
            prev = senior_teams.get(team_uri)
            if prev is None or (m_int, g_int) > (prev[1], prev[2]):
                senior_teams[team_uri] = (team_label, m_int, g_int)

        if not senior_teams:
            continue

        total_caps = sum(t[1] for t in senior_teams.values())
        total_goals = sum(t[2] for t in senior_teams.values())
        if total_caps <= 0 or total_caps > 250:
            continue
        if total_goals > total_caps and pid not in SENIOR_GOALS_EXCEED_CAPS_ALLOWLIST:
            continue

        backfill_players[str(pid)] = {
            "player_id": pid,
            "name": prof.get("name", ""),
            "wikidata_qid": chosen_qid,
            "international_caps": total_caps,
            "international_goals": total_goals,
            "senior_teams": sorted(t[0] for t in senior_teams.values()),
        }
        verified_count += 1

    payload = {
        "version": 1,
        "source": "Wikidata CC0 (strict P2446 Transfermarkt ID + DOB + nationality verification)",
        "as_of_date": "2025-09-30",
        "count": len(backfill_players),
        "players": backfill_players,
    }
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(
        f"Wrote {verified_count} verified Wikidata CC0 backfill records to {output_path} "
        f"(rejected_dob={rejected_dob}, rejected_nat={rejected_nat})"
    )
    return payload


def main() -> int:
    parser = argparse.ArgumentParser(description="Deterministic Wikidata CC0 career stats backfill")
    parser.add_argument("--output", default=DEFAULT_OUTPUT_PATH)
    parser.add_argument("--min-peak-value", type=float, default=10_000_000.0)
    parser.add_argument("--batch-size", type=int, default=35)
    parser.add_argument("--sleep", type=float, default=0.8)
    args = parser.parse_args()
    reconcile_zero_cap_players(
        output_path=args.output,
        min_peak_value=args.min_peak_value,
        batch_size=args.batch_size,
        sleep_seconds=args.sleep,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

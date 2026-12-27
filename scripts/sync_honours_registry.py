#!/usr/bin/env python3
"""
scripts/sync_honours_registry.py — Free CC0 Wikidata Honours Registry Sync
==========================================================================
Populates data/honours_registry.json from free CC0 Wikidata SPARQL queries for:
  - ucl_winner       (UEFA Champions League / European Cup winners, 1990–2026 + catalog legends)
  - world_cup_winner (FIFA World Cup winners, 1990–2026 + catalog legends)
  - ballon_dor       (Ballon d'Or winners, 1956–2025, historic legends + modern winners)

Deterministic resolution against all_players.json:
  1. Primary key: Transfermarkt player ID (Wikidata P2446) -> numeric player_id in all_players.json
  2. Secondary disambiguators: normalize_search_text(name) + data/aliases_config.json +
     all_players.json Aliases, filtered by normalized nationality (P1532/P27), position bucket (P413),
     and historical_careers.json legend membership.
  3. Ambiguous homonyms are strictly rejected rather than guessed by name alone. Any ambiguous
     match fails the sync report (non-zero exit code) for explicit review in data/aliases_config.json.

Zero paid APIs or paid datasets are used.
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
    get_player_alias_map,
    is_numeric_entity_id,
    load_aliases_config,
    normalize_search_text,
)
from scripts.nationality_utils import normalize_nationality

WIKIDATA_SPARQL_ENDPOINT = "https://query.wikidata.org/sparql"
USER_AGENT = "FootyArcadeHonoursSync/1.0 (https://github.com/shahakz11/FootyArcade; CC0 open data)"
OUTPUT_PATH = os.path.join(PROJECT_ROOT, "data", "honours_registry.json")

HONOUR_DEFINITIONS = [
    {
        "id": "ucl_winner",
        "en": "Won the UEFA Champions League",
        "es": "Ganó la UEFA Champions League",
        "coverage": "1990–2026 UEFA Champions League winners (plus cataloged European Cup legends)",
        "coverage_es": "Campeones de la UEFA Champions League 1990–2026 (más leyendas catalogadas)",
        "query_type": "mwapi_category",
        "category": "Category:UEFA Champions League–winning players",
    },
    {
        "id": "world_cup_winner",
        "en": "Won the FIFA World Cup",
        "es": "Ganó la Copa del Mundo",
        "coverage": "1990–2026 FIFA World Cup winners (plus cataloged historic legends)",
        "coverage_es": "Campeones de la Copa del Mundo FIFA 1990–2026 (más leyendas históricas catalogadas)",
        "query_type": "mwapi_category",
        "category": "Category:FIFA World Cup–winning players",
    },
    {
        "id": "ballon_dor",
        "en": "Won the Ballon d'Or",
        "es": "Ganó el Balón de Oro",
        "coverage": "1956–2025 Ballon d'Or winners (historic legends through 2025)",
        "coverage_es": "Ganadores del Balón de Oro 1956–2025 (leyendas históricas hasta 2025)",
        "query_type": "ballon_dor_p1346",
        "max_year": 2025,
    },
]

# Wikidata nationality labels that map to our canonical taxonomy
WIKIDATA_NAT_OVERRIDES = {
    "west germany": "Germany",
    "east germany": "Germany",
    "federal republic of germany": "Germany",
    "german democratic republic": "Germany",
    "soviet union": "Russia",
    "czechoslovakia": "Czech Republic",
    "yugoslavia": "Serbia",
    "socialist federal republic of yugoslavia": "Serbia",
    "kingdom of the netherlands": "Netherlands",
    "people's republic of china": "China",
    "republic of ireland": "Ireland",
    "ivory coast": "Ivory Coast",
    "côte d'ivoire": "Ivory Coast",
    "united states of america": "United States",
    "united kingdom": "England",
}


def map_wikidata_position_bucket(pos_labels):
    """Map Wikidata P413 position labels to all_players.json Position buckets."""
    buckets = set()
    for lbl in pos_labels:
        low = (lbl or "").lower()
        if "goalkeeper" in low:
            buckets.add("Goalkeeper")
        elif any(k in low for k in ("defender", "back", "sweeper", "stopper")):
            buckets.add("Defender")
        elif any(k in low for k in ("midfielder", "midfield")):
            buckets.add("Midfield")
        elif any(k in low for k in ("forward", "striker", "winger", "attacker")):
            buckets.add("Attack")
    return buckets


def normalize_wikidata_nationality(raw_nat):
    if not raw_nat:
        return ""
    low = raw_nat.strip().lower()
    if low in WIKIDATA_NAT_OVERRIDES:
        return normalize_nationality(WIKIDATA_NAT_OVERRIDES[low])
    return normalize_nationality(raw_nat)


def run_sparql_query(query, retries=3, timeout=60):
    """Execute a SPARQL query against the free CC0 Wikidata Query Service."""
    url = (
        WIKIDATA_SPARQL_ENDPOINT + "?" + urllib.parse.urlencode({"query": query, "format": "json"})
    )
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/sparql-results+json",
        },
    )
    last_err = None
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
                        wait_s = max(float(retry_after), 5.0) if retry_after else 65.0
                    except ValueError:
                        wait_s = 65.0
                    time.sleep(min(wait_s, 120.0))
                else:
                    time.sleep(2.0 * (attempt + 1))
        except (urllib.error.URLError, TimeoutError) as exc:
            last_err = exc
            if attempt < retries - 1:
                time.sleep(2.0 * (attempt + 1))
    raise RuntimeError(f"Wikidata SPARQL query failed after {retries} attempts: {last_err}")


def fetch_mwapi_category_winners(category_title):
    """Fetch all Wikidata items for an English Wikipedia category via wikibase:mwapi."""
    query = f"""
SELECT DISTINCT ?item ?itemLabel ?tmId ?dob ?sportNatLabel ?citizenLabel ?posLabel WHERE {{
  SERVICE wikibase:mwapi {{
    bd:serviceParam wikibase:api "Generator" ;
                    wikibase:endpoint "en.wikipedia.org" ;
                    mwapi:generator "categorymembers" ;
                    mwapi:gcmtitle "{category_title}" ;
                    mwapi:gcmnamespace "0" ;
                    mwapi:gcmlimit "max" .
    ?item wikibase:apiOutputItem mwapi:item .
  }}
  ?item wdt:P31 wd:Q5 .
  OPTIONAL {{ ?item wdt:P2446 ?tmId . }}
  OPTIONAL {{ ?item wdt:P569 ?dob . }}
  OPTIONAL {{ ?item wdt:P1532 ?sportNat . }}
  OPTIONAL {{ ?item wdt:P27 ?citizen . }}
  OPTIONAL {{ ?item wdt:P413 ?pos . }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}
"""
    return _aggregate_bindings(run_sparql_query(query))


def build_ballon_dor_sparql_query(max_year=2025):
    """Build SPARQL query for Ballon d'Or & FIFA Ballon d'Or winners via P1346 on Q166177/Q2291862."""
    return f"""
SELECT DISTINCT ?item ?itemLabel ?tmId ?dob ?sportNatLabel ?citizenLabel ?posLabel ?year WHERE {{
  VALUES ?award {{ wd:Q166177 wd:Q2291862 }}
  ?award p:P1346 ?stmt .
  ?stmt wikibase:rank ?rank .
  FILTER(?rank != wikibase:DeprecatedRank)
  ?stmt ps:P1346 ?item .
  ?stmt pq:P585 ?date .
  BIND(YEAR(?date) AS ?year)
  FILTER(?year <= {int(max_year)})
  FILTER NOT EXISTS {{
    ?stmt pq:P166 ?subAward .
    FILTER(?subAward != wd:Q166177 && ?subAward != wd:Q2291862)
  }}
  FILTER NOT EXISTS {{
    ?stmt pq:P518 ?subPart .
    FILTER(?subPart != wd:Q166177 && ?subPart != wd:Q2291862)
  }}
  FILTER NOT EXISTS {{
    ?stmt pq:P642 ?subOf .
    FILTER(?subOf != wd:Q166177 && ?subOf != wd:Q2291862)
  }}
  FILTER NOT EXISTS {{
    ?stmt pq:P1013 ?subCriterion .
    FILTER(?subCriterion != wd:Q166177 && ?subCriterion != wd:Q2291862)
  }}
  ?item wdt:P31 wd:Q5 .
  OPTIONAL {{ ?item wdt:P2446 ?tmId . }}
  OPTIONAL {{ ?item wdt:P569 ?dob . }}
  OPTIONAL {{ ?item wdt:P1532 ?sportNat . }}
  OPTIONAL {{ ?item wdt:P27 ?citizen . }}
  OPTIONAL {{ ?item wdt:P413 ?pos . }}
  SERVICE wikibase:label {{ bd:serviceParam wikibase:language "en". }}
}}
"""


def fetch_ballon_dor_winners(max_year=2025):
    """Fetch Ballon d'Or & FIFA Ballon d'Or winners via P1346 (winner) on Q166177/Q2291862."""
    query = build_ballon_dor_sparql_query(max_year=max_year)
    return _aggregate_bindings(run_sparql_query(query))


def _aggregate_bindings(bindings):
    """Collapse multi-valued SPARQL rows into one record per Wikidata QID."""
    records = {}
    for b in bindings:
        uri = b.get("item", {}).get("value", "")
        if not uri:
            continue
        qid = uri.rsplit("/", 1)[-1]
        rec = records.setdefault(
            qid,
            {
                "qid": qid,
                "label": "",
                "tm_ids": set(),
                "birth_year": None,
                "nationalities": set(),
                "positions": set(),
                "years": set(),
            },
        )
        lbl = (b.get("itemLabel", {}).get("value") or "").strip()
        if lbl and lbl != qid:
            rec["label"] = lbl
        tm = (b.get("tmId", {}).get("value") or "").strip()
        if tm.isdigit():
            rec["tm_ids"].add(int(tm))
        dob = (b.get("dob", {}).get("value") or "").strip()
        if len(dob) >= 4 and dob[:4].isdigit():
            rec["birth_year"] = int(dob[:4])
        for nat_key in ("sportNatLabel", "citizenLabel"):
            nat = (b.get(nat_key, {}).get("value") or "").strip()
            if nat and not nat.startswith("Q"):
                rec["nationalities"].add(normalize_wikidata_nationality(nat))
        pos = (b.get("posLabel", {}).get("value") or "").strip()
        if pos and not pos.startswith("Q"):
            rec["positions"].add(pos)
        yr = (b.get("year", {}).get("value") or "").strip()
        if yr.isdigit():
            rec["years"].add(int(yr))
    return list(records.values())


class CatalogResolver:
    """
    Deterministic resolver mapping Wikidata winner records to canonical all_players.json entries.
    Primary key: Transfermarkt player_id (P2446).
    Secondary disambiguators: normalize_search_text + aliases_config + nationality + position + legend status.
    Strictly rejects ambiguous homonyms rather than guessing by name alone.
    """

    def __init__(
        self, all_players, alias_map=None, historical_legends=None, historical_career_pids=None
    ):
        self.all_players = all_players
        self.alias_map = alias_map or {}
        self.alias_map_norm = {normalize_search_text(k): v for k, v in self.alias_map.items() if k}
        self.historical_legends_norm = {
            normalize_search_text(n) for n in (historical_legends or set()) if n
        }
        self.historical_career_pids = {str(pid) for pid in (historical_career_pids or set()) if pid}

        self.by_tm_id = {}
        self.by_norm_name = {}
        for p in all_players:
            name = (p.get("Name") or "").strip()
            if not name:
                continue
            p_copy = dict(p)
            p_copy["_norm_nat"] = normalize_nationality(p.get("Nationality", ""))
            p_copy["_norm_name"] = normalize_search_text(name)
            pid = p.get("player_id")
            if is_numeric_entity_id(pid):
                self.by_tm_id[int(pid)] = p_copy

            keys = {p_copy["_norm_name"]}
            for alias in p.get("Aliases") or p.get("aliases") or []:
                ak = normalize_search_text(alias)
                if ak:
                    keys.add(ak)
            for k in keys:
                if k:
                    self.by_norm_name.setdefault(k, []).append(p_copy)

    def resolve(self, wd_record):
        """
        Resolve a Wikidata record to (status, matched_player_or_None, method_or_reason).
        Statuses:
          - 'resolved': deterministically matched to a single all_players.json record
          - 'not_in_catalog': player does not exist in all_players.json (e.g. historic/pre-1990)
          - 'ambiguous': multiple incompatible homonyms matched; rejected for explicit alias review
        """
        # 1. Primary key: Transfermarkt player_id (Wikidata P2446)
        wd_tm_ids = sorted(wd_record.get("tm_ids") or [])
        for tm_id in wd_tm_ids:
            if tm_id in self.by_tm_id:
                return "resolved", self.by_tm_id[tm_id], "p2446_transfermarkt_id"

        # 2. Secondary lookup via normalize_search_text + aliases_config
        label = (wd_record.get("label") or "").strip()
        if not label:
            return "not_in_catalog", None, "missing_label_and_tm_id"

        norm_label = normalize_search_text(label)
        candidate_keys = [norm_label]
        if label in self.alias_map:
            candidate_keys.append(normalize_search_text(self.alias_map[label]))
        if norm_label in self.alias_map_norm:
            candidate_keys.append(normalize_search_text(self.alias_map_norm[norm_label]))

        seen_pids = set()
        candidates = []
        for ck in candidate_keys:
            for c in self.by_norm_name.get(ck, []):
                pid_key = str(c.get("player_id", c["Name"]))
                if pid_key not in seen_pids:
                    seen_pids.add(pid_key)
                    candidates.append(c)

        if not candidates:
            return "not_in_catalog", None, "no_catalog_match"

        # When historical_career_pids is populated, require non-numeric custom:player:* records
        # to have verified senior club records in historical_careers.json so clubless catalog
        # records (e.g. pre-1966 World Cup top scorers) do not leak into honours_registry.json.
        if self.historical_career_pids:
            candidates = [
                c
                for c in candidates
                if is_numeric_entity_id(c.get("player_id"))
                or str(c.get("player_id")) in self.historical_career_pids
            ]
            if not candidates:
                return "not_in_catalog", None, "custom_player_no_career_record"

        # If Wikidata supplied a Transfermarkt P2446 ID that did NOT exist in all_players.json,
        # strictly reject candidates that carry a DIFFERENT numeric Transfermarkt player_id
        # (provably a different person). Only verified non-numeric custom:player:* legend records
        # may match via fallback.
        if wd_tm_ids:
            compatible = [c for c in candidates if not is_numeric_entity_id(c.get("player_id"))]
            if not compatible:
                return "not_in_catalog", None, "tm_id_mismatch_homonym_rejected"
            candidates = compatible

        # Disambiguate by nationality (required whenever Wikidata provides nationality)
        wd_nats = {n for n in (wd_record.get("nationalities") or set()) if n}
        if wd_nats:
            nat_filtered = [c for c in candidates if c["_norm_nat"] in wd_nats]
            if not nat_filtered:
                # Homonym exists in catalog with a DIFFERENT nationality (e.g., 1960 Spanish Luis Suárez vs Uruguayan Luis Suárez)
                return "not_in_catalog", None, "nationality_mismatch_homonym_rejected"
            candidates = nat_filtered

        if len(candidates) == 1:
            return "resolved", candidates[0], "normalized_name_nationality"

        # Disambiguate by position bucket (Wikidata P413 vs all_players.json Position)
        wd_pos_buckets = map_wikidata_position_bucket(wd_record.get("positions") or set())
        if wd_pos_buckets:
            pos_filtered = [c for c in candidates if (c.get("Position") or "") in wd_pos_buckets]
            if len(pos_filtered) == 1:
                return "resolved", pos_filtered[0], "normalized_name_nationality_position"
            if pos_filtered:
                candidates = pos_filtered

        # Disambiguate if all remaining candidates share the exact same canonical Name
        unique_names = {c["Name"] for c in candidates}
        if len(unique_names) == 1:
            # Check if one is clearly a historical legend / top-valued entry for the exact same player
            # Wait: two distinct players can share the same Name + Nationality + Position (homonyms)!
            # Only resolve if one is in historical_careers.json AND birth_year < 1985
            birth_year = wd_record.get("birth_year")
            if (
                birth_year
                and birth_year < 1985
                and normalize_search_text(next(iter(unique_names))) in self.historical_legends_norm
            ):
                top_cand = max(candidates, key=lambda c: float(c.get("MarketValue") or 0))
                if float(top_cand.get("MarketValue") or 0) >= 50_000_000:
                    return "resolved", top_cand, "historical_legend_disambiguated"

        return "ambiguous", None, f"ambiguous_homonyms({len(candidates)} candidates)"


def sync_honours_registry(
    all_players_path=None,
    historical_path=None,
    output_path=OUTPUT_PATH,
    strict=True,
):
    all_players_path = all_players_path or os.path.join(PROJECT_ROOT, "all_players.json")
    historical_path = historical_path or os.path.join(PROJECT_ROOT, "historical_careers.json")

    with open(all_players_path, encoding="utf-8") as f:
        all_players = json.load(f)

    historical_legends = set()
    historical_career_pids = set()
    if os.path.exists(historical_path):
        with open(historical_path, encoding="utf-8") as f:
            hist_data = json.load(f)
            historical_legends = set(hist_data.keys())
            historical_career_pids = {
                str(v.get("player_id"))
                for v in hist_data.values()
                if isinstance(v, dict) and v.get("player_id") is not None
            }

    alias_cfg = load_aliases_config(PROJECT_ROOT)
    alias_map = get_player_alias_map(alias_cfg)
    resolver = CatalogResolver(
        all_players,
        alias_map=alias_map,
        historical_legends=historical_legends,
        historical_career_pids=historical_career_pids,
    )

    honours_out = []
    ambiguous_failures = []

    for hdef in HONOUR_DEFINITIONS:
        hid = hdef["id"]
        print(f"Syncing {hid} from Wikidata SPARQL...")
        if hdef["query_type"] == "mwapi_category":
            wd_records = fetch_mwapi_category_winners(hdef["category"])
        elif hdef["query_type"] == "ballon_dor_p1346":
            wd_records = fetch_ballon_dor_winners(max_year=hdef.get("max_year", 2025))
        else:
            raise ValueError(f"Unknown query_type: {hdef['query_type']}")

        resolved_by_name = {}
        not_in_catalog = 0
        ambiguous = []

        for rec in wd_records:
            status, match, method = resolver.resolve(rec)
            if status == "resolved":
                canon_name = match["Name"]
                # Keep deterministic entry per canonical name (prefer p2446_transfermarkt_id)
                existing = resolved_by_name.get(canon_name)
                if existing is None or (
                    existing["match_method"] != "p2446_transfermarkt_id"
                    and method == "p2446_transfermarkt_id"
                ):
                    resolved_by_name[canon_name] = {
                        "canonical_name": canon_name,
                        "player_id": match.get("player_id"),
                        "wikidata_qid": rec["qid"],
                        "wikidata_label": rec["label"] or canon_name,
                        "nationality": match.get("_norm_nat", ""),
                        "birth_year": rec.get("birth_year"),
                        "match_method": method,
                    }
            elif status == "ambiguous":
                ambiguous.append(
                    {
                        "honour_id": hid,
                        "qid": rec["qid"],
                        "label": rec["label"],
                        "tm_ids": sorted(rec["tm_ids"]),
                        "nationalities": sorted(rec["nationalities"]),
                        "birth_year": rec["birth_year"],
                        "reason": method,
                    }
                )
            else:
                not_in_catalog += 1

        sorted_names = sorted(resolved_by_name.keys())
        sorted_entries = [resolved_by_name[n] for n in sorted_names]
        print(
            f"  ✓ {hid}: {len(wd_records)} Wikidata records -> "
            f"{len(sorted_names)} resolved, {not_in_catalog} not in catalog, {len(ambiguous)} ambiguous"
        )
        ambiguous_failures.extend(ambiguous)

        honours_out.append(
            {
                "id": hid,
                "en": hdef["en"],
                "es": hdef["es"],
                "coverage": hdef["coverage"],
                "coverage_es": hdef["coverage_es"],
                "source_query": hdef.get("category") or "wd:Q166177/wd:Q2291862 p:P1346",
                "total_resolved": len(sorted_names),
                "players": sorted_names,
                "entries": sorted_entries,
            }
        )

    if ambiguous_failures:
        print(
            f"\n❌ {len(ambiguous_failures)} ambiguous homonym(s) require explicit review in data/aliases_config.json:"
        )
        for item in ambiguous_failures:
            print(
                f"  - [{item['honour_id']}] {item['label']} ({item['qid']}, TM={item['tm_ids']}, nat={item['nationalities']}): {item['reason']}"
            )
        if strict:
            sys.exit(1)

    payload = {
        "schema_version": 1,
        "source": "Wikidata Query Service (SPARQL)",
        "license": "CC0 1.0 Universal",
        "coverage_window": "1990–2026 (plus historic Ballon d'Or legends 1956–2025)",
        "synced_at": datetime.datetime.now(datetime.UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "honours": honours_out,
    }

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    tmp_path = output_path + ".tmp"
    with open(tmp_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, indent=2, ensure_ascii=False)
    os.replace(tmp_path, output_path)
    print(f"\n✅ Saved honours registry → {output_path}")
    return payload


def main():
    parser = argparse.ArgumentParser(description="Sync free CC0 Wikidata honours registry")
    parser.add_argument("--output", default=OUTPUT_PATH, help="Output JSON path")
    parser.add_argument(
        "--allow-ambiguous", action="store_true", help="Do not exit non-zero on ambiguous matches"
    )
    args = parser.parse_args()
    sync_honours_registry(output_path=args.output, strict=not args.allow_ambiguous)


if __name__ == "__main__":
    main()

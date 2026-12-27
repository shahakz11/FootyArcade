import os
import sys
import csv
import html
import json
import re

try:
    import pandas as pd
except ImportError:
    pd = None

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

try:
    from scripts.alias_utils import (
        canonicalize_club_key,
        filter_and_canonicalize_clubs,
        is_cross_club_alias_leak,
        is_numeric_entity_id,
        is_placeholder_or_punctuation_club_name,
        is_youth_or_reserve_club_name,
        load_aliases_config,
        make_custom_club_id,
        normalize_entity_id,
        normalize_search_text,
    )
except ImportError:
    from alias_utils import (
        canonicalize_club_key,
        filter_and_canonicalize_clubs,
        is_cross_club_alias_leak,
        is_numeric_entity_id,
        is_placeholder_or_punctuation_club_name,
        is_youth_or_reserve_club_name,
        load_aliases_config,
        make_custom_club_id,
        normalize_entity_id,
        normalize_search_text,
    )

try:
    from scripts.kaggle_cache import resolve_kaggle_dataset_file
except ImportError:
    from kaggle_cache import resolve_kaggle_dataset_file


def normalize_name(name):
    if not name:
        return ""
    name = re.sub(r"\s*\(\d+\)$", "", str(name)).strip()
    return normalize_search_text(name)


def _build_club_id_crosswalk(base_dir):
    """
    Builds a deterministic ID-first club crosswalk from local Transfermarkt CSVs
    (clubs.csv, players.csv, transfers.csv when present in local Kaggle cache) and
    daily puzzle CSVs (daily_linem_up_games.csv, daily_destination_games.csv).

    For every numeric Transfermarkt club_id observed across these sources:
      - Collects all observed legal and short names (excluding youth/reserve squads).
      - Picks a deterministic preferred display name per club_id (preferring concise
        daily puzzle display names over verbose Transfermarkt legal names).
      - Indexes every observed name by both exact normalized name (`by_norm`) and
        canonical club key (`by_canon`) -> (int_club_id, preferred_name).

    Returns: dict with keys:
      - "by_norm": dict[norm_name, (int_club_id, preferred_name)]
      - "by_canon": dict[canonical_club_key, (int_club_id, preferred_name)]
      - "by_id": dict[int_club_id, {"name": preferred_name, "observed_names": list[str]}]
    """
    # Per-club_id aggregation: cid -> {"names": dict[str, dict], "best_priority": int}
    # Lower priority number = higher preference for display name
    # Priority 1: daily_linem_up_games.csv (curated top-flight short names)
    # Priority 2: daily_destination_games.csv (curated daily transfer puzzle short names)
    # Priority 3: Transfermarkt clubs.csv (authoritative legal names)
    # Priority 4: Transfermarkt players.csv / transfers.csv
    id_records = {}

    def _observe(raw_cid, raw_name, source_priority, authoritative=True):
        cid = normalize_entity_id(raw_cid)
        name = html.unescape(str(raw_name or "")).strip()
        if not is_numeric_entity_id(cid) or not name or name.lower() == "nan":
            return
        if is_youth_or_reserve_club_name(name):
            return
        rec = id_records.setdefault(cid, {"names": {}, "authoritative": False})
        if authoritative:
            rec["authoritative"] = True
        meta = rec["names"].setdefault(
            name, {"count": 0, "priority": source_priority, "authoritative": authoritative}
        )
        meta["count"] += 1
        if source_priority < meta["priority"]:
            meta["priority"] = source_priority
        if authoritative:
            meta["authoritative"] = True

    # 1. Transfermarkt clubs.csv from local Kaggle cache
    clubs_csv = resolve_kaggle_dataset_file("davidcariboo/player-scores", "clubs.csv")
    if clubs_csv:
        try:
            with open(clubs_csv, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _observe(
                        row.get("club_id"), row.get("name"), source_priority=3, authoritative=True
                    )
        except Exception:
            pass

    # 2. Transfermarkt players.csv and transfers.csv from local Kaggle cache (legal name observations)
    players_csv = resolve_kaggle_dataset_file("davidcariboo/player-scores", "players.csv")
    if players_csv:
        try:
            with open(players_csv, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _observe(
                        row.get("current_club_id"),
                        row.get("current_club_name"),
                        source_priority=4,
                        authoritative=True,
                    )
        except Exception:
            pass

    transfers_csv = resolve_kaggle_dataset_file("davidcariboo/player-scores", "transfers.csv")
    if transfers_csv:
        try:
            with open(transfers_csv, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    for id_col, name_col in (
                        ("from_club_id", "from_club_name"),
                        ("to_club_id", "to_club_name"),
                    ):
                        _observe(
                            row.get(id_col),
                            row.get(name_col),
                            source_priority=4,
                            authoritative=False,
                        )
        except Exception:
            pass

    # 3. daily_linem_up_games.csv (authoritative top-flight senior club IDs & concise names)
    lu_path = os.path.join(base_dir, "daily_linem_up_games.csv")
    if os.path.exists(lu_path):
        try:
            with open(lu_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _observe(
                        row.get("home_club_id"),
                        row.get("home_club_name"),
                        source_priority=1,
                        authoritative=True,
                    )
                    _observe(
                        row.get("away_club_id"),
                        row.get("away_club_name"),
                        source_priority=1,
                        authoritative=True,
                    )
        except Exception:
            pass

    # 4. daily_destination_games.csv (daily puzzle club IDs & concise names)
    dest_path = os.path.join(base_dir, "daily_destination_games.csv")
    if os.path.exists(dest_path):
        try:
            with open(dest_path, encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    for id_col, name_col in (
                        ("from_club_id", "from_club_name"),
                        ("to_club_id", "to_club_name"),
                    ):
                        _observe(
                            row.get(id_col),
                            row.get(name_col),
                            source_priority=2,
                            authoritative=False,
                        )
        except Exception:
            pass

    by_id = {}
    norm_candidates = {}  # norm -> dict[cid, (is_auth, count, best_priority)]
    canon_candidates = {}  # ckey -> dict[cid, (is_auth, count, best_priority)]

    for cid, rec in id_records.items():
        # Pick preferred display name for this club_id: lowest source_priority, then highest count, then shortest name
        preferred_name, _ = min(
            rec["names"].items(),
            key=lambda kv: (kv[1]["priority"], -kv[1]["count"], len(kv[0]), kv[0].lower()),
        )
        observed_names = sorted(
            rec["names"].keys(),
            key=lambda n: (rec["names"][n]["priority"], -rec["names"][n]["count"], n.lower()),
        )
        by_id[cid] = {"name": preferred_name, "observed_names": observed_names}

        for obs_name, meta in rec["names"].items():
            norm = normalize_search_text(obs_name)
            ckey = canonicalize_club_key(obs_name)
            score = (
                0 if rec["authoritative"] else 1,
                meta["priority"],
                -meta["count"],
                cid,
            )
            if norm:
                prev = norm_candidates.setdefault(norm, {}).get(cid)
                if prev is None or score < prev:
                    norm_candidates[norm][cid] = score
            if ckey:
                prev = canon_candidates.setdefault(ckey, {}).get(cid)
                if prev is None or score < prev:
                    canon_candidates[ckey][cid] = score

    by_norm = {}
    for norm, cid_scores in norm_candidates.items():
        best_cid = min(cid_scores.items(), key=lambda kv: kv[1])[0]
        by_norm[norm] = (best_cid, by_id[best_cid]["name"])

    by_canon = {}
    for ckey, cid_scores in canon_candidates.items():
        best_cid = min(cid_scores.items(), key=lambda kv: kv[1])[0]
        by_canon[ckey] = (best_cid, by_id[best_cid]["name"])

    return {"by_norm": by_norm, "by_canon": by_canon, "by_id": by_id}


def _load_local_transfermarkt_club_ids(base_dir):
    """
    Collects authoritative senior Transfermarkt club_ids deterministically via
    the ID-first club crosswalk.
    Returns: dict[canonical_club_key, (int_club_id, preferred_name)]
    """
    return _build_club_id_crosswalk(base_dir)["by_canon"]


def main():
    base_dir = BASE_DIR
    all_clubs_path = os.path.join(base_dir, "all_clubs.json")
    alias_cfg = load_aliases_config(base_dir)

    print(f"Loading existing all_clubs.json from {all_clubs_path}...")
    existing_clubs = []
    if os.path.exists(all_clubs_path):
        with open(all_clubs_path, encoding="utf-8") as f:
            raw_data = json.load(f)
            for item in raw_data:
                if isinstance(item, dict):
                    name = (item.get("name") or item.get("Name") or "").strip()
                    if name:
                        existing_clubs.append(
                            {
                                "club_id": normalize_entity_id(
                                    item.get("club_id")
                                    if item.get("club_id") is not None
                                    else item.get("id")
                                ),
                                "name": name,
                                "market_value": int(
                                    item.get("market_value") or item.get("MarketValue") or 0
                                ),
                                "aliases": list(item.get("aliases") or item.get("Aliases") or []),
                            }
                        )
                elif isinstance(item, str) and item.strip():
                    existing_clubs.append(
                        {
                            "club_id": None,
                            "name": item.strip(),
                            "market_value": 0,
                            "aliases": [],
                        }
                    )
    print(f"Total raw clubs in all_clubs.json: {len(existing_clubs)}")

    # 1. Ingest davidcariboo datasets (aggregated by club_id when Kaggle cache + pandas available)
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

    market_val_by_cid = {}
    market_val_by_canon = {}

    if latest_player_file:
        print(f"Aggregating squad valuations by club_id from {latest_player_file}...")
        df_players = pd.read_csv(latest_player_file, low_memory=False)
        for _, row in df_players.iterrows():
            c_name = str(row["current_club_name"]) if pd.notna(row.get("current_club_name")) else ""
            c_id = normalize_entity_id(row.get("current_club_id"))
            val1 = (
                float(row["market_value_in_eur"])
                if pd.notna(row.get("market_value_in_eur"))
                else 0.0
            )
            val2 = (
                float(row["highest_market_value_in_eur"])
                if pd.notna(row.get("highest_market_value_in_eur"))
                else 0.0
            )
            val = val1 if val1 > 0 else (val2 * 0.5)
            if val <= 0:
                continue
            if c_id is not None:
                market_val_by_cid[c_id] = market_val_by_cid.get(c_id, 0) + val
            if c_name and c_name != "nan":
                ckey = canonicalize_club_key(c_name)
                if ckey:
                    market_val_by_canon[ckey] = market_val_by_canon.get(ckey, 0) + val

    if latest_transfer_file:
        print(f"Aggregating transfer volumes by club_id from {latest_transfer_file}...")
        df_transfers = pd.read_csv(latest_transfer_file, low_memory=False)
        df_transfers["transfer_fee"] = pd.to_numeric(
            df_transfers["transfer_fee"], errors="coerce"
        ).fillna(0.0)
        for _, row in df_transfers.iterrows():
            fee = float(row["transfer_fee"])
            if fee <= 0:
                continue
            contrib = fee * 0.1
            for id_col, name_col in (
                ("from_club_id", "from_club_name"),
                ("to_club_id", "to_club_name"),
            ):
                c_id = normalize_entity_id(row.get(id_col))
                c_name = str(row[name_col]) if pd.notna(row.get(name_col)) else ""
                if c_id is not None:
                    market_val_by_cid[c_id] = market_val_by_cid.get(c_id, 0) + contrib
                if c_name and c_name != "nan":
                    ckey = canonicalize_club_key(c_name)
                    if ckey:
                        market_val_by_canon[ckey] = market_val_by_canon.get(ckey, 0) + contrib

    # 2. Curated powerhouse & historic world club benchmarks (keyed canonically so variants never split)
    curated_benchmarks = {
        "Real Madrid": 1500000000,
        "Manchester City": 1450000000,
        "Arsenal": 1400000000,
        "Barcelona": 1350000000,
        "Bayern Munich": 1300000000,
        "Paris Saint-Germain": 1300000000,
        "Liverpool": 1250000000,
        "Chelsea": 1200000000,
        "Manchester United": 1000000000,
        "Tottenham Hotspur": 850000000,
        "Inter Milan": 800000000,
        "Juventus": 750000000,
        "Atlético Madrid": 750000000,
        "Borussia Dortmund": 700000000,
        "AC Milan": 700000000,
        "Aston Villa": 650000000,
        "Newcastle United": 650000000,
        "Bayer Leverkusen": 650000000,
        "RB Leipzig": 600000000,
        "Sporting CP": 550000000,
        "Benfica": 550000000,
        "FC Porto": 500000000,
        "Ajax": 500000000,
        "AS Roma": 500000000,
        "Napoli": 500000000,
        "Lazio": 450000000,
        "Atalanta": 450000000,
        "Olympique Marseille": 450000000,
        "AS Monaco": 450000000,
        "Olympique Lyon": 400000000,
        "Sevilla": 400000000,
        "Real Sociedad": 400000000,
        "Real Betis": 400000000,
        "Athletic Bilbao": 400000000,
        "Villarreal": 400000000,
        "Valencia": 400000000,
        "Fiorentina": 350000000,
        "West Ham United": 400000000,
        "Brighton": 400000000,
        "Brentford": 350000000,
        "Crystal Palace": 350000000,
        "Fulham": 350000000,
        "Everton": 350000000,
        "Wolverhampton Wanderers": 350000000,
        "Flamengo": 300000000,
        "Palmeiras": 300000000,
        "Boca Juniors": 250000000,
        "River Plate": 250000000,
        "Santos": 200000000,
        "São Paulo": 200000000,
        "Corinthians": 200000000,
        "Grêmio": 200000000,
        "Internacional": 200000000,
        "Galatasaray": 300000000,
        "Fenerbahçe": 300000000,
        "Beşiktaş": 250000000,
        "Celtic": 250000000,
        "Rangers": 200000000,
        "Al-Hilal": 300000000,
        "Al-Nassr": 300000000,
        "Al-Ittihad": 250000000,
        "Inter Miami": 250000000,
        "LA Galaxy": 200000000,
    }

    for c_name, bench_val in curated_benchmarks.items():
        ckey = canonicalize_club_key(c_name)
        market_val_by_canon[ckey] = max(market_val_by_canon.get(ckey, 0), bench_val)

    # Build deterministic ID-first club crosswalk across Transfermarkt & daily puzzle CSVs
    crosswalk = _build_club_id_crosswalk(base_dir)
    crosswalk_by_norm = crosswalk["by_norm"]
    local_club_ids = crosswalk["by_canon"]
    crosswalk_by_id = crosswalk["by_id"]
    print(
        f"Loaded ID-first club crosswalk: {len(crosswalk_by_id):,} numeric Transfermarkt IDs, "
        f"{len(crosswalk_by_norm):,} normalized names, {len(local_club_ids):,} canonical keys."
    )

    # Attach Transfermarkt club_ids and valuations before canonical merging
    raw_with_ids = []
    for item in existing_clubs:
        name = html.unescape(str(item["name"])).strip()
        norm_name = normalize_search_text(name)
        ckey = canonicalize_club_key(name)
        orig_cid = item.get("club_id")
        cid = orig_cid
        item_aliases = [
            html.unescape(str(a)).strip()
            for a in (item.get("aliases") or [])
            if a
            and str(a).strip()
            and not is_cross_club_alias_leak(name, html.unescape(str(a)).strip(), orig_cid)
        ]
        is_auth_senior = False
        matched_crosswalk = crosswalk_by_norm.get(norm_name) or local_club_ids.get(ckey)
        if matched_crosswalk:
            cid, auth_name = matched_crosswalk
            is_auth_senior = True
            if not is_numeric_entity_id(orig_cid) and auth_name and auth_name != name:
                item_aliases.append(name)
                name = auth_name
        val = int(item.get("market_value") or 0)
        if is_numeric_entity_id(cid) and cid in market_val_by_cid:
            val = max(val, int(market_val_by_cid[cid]))
        if ckey in market_val_by_canon:
            val = max(val, int(market_val_by_canon[ckey]))
        raw_with_ids.append(
            {
                "club_id": cid,
                "name": name,
                "market_value": val,
                "aliases": item_aliases,
                "authoritative_senior_id": is_auth_senior,
            }
        )

    # Ensure curated benchmarks are present
    for c_name, bench_val in curated_benchmarks.items():
        ckey = canonicalize_club_key(c_name)
        cid = local_club_ids[ckey][0] if ckey in local_club_ids else None
        raw_with_ids.append(
            {
                "club_id": cid,
                "name": c_name,
                "market_value": int(bench_val),
                "aliases": [],
                "authoritative_senior_id": cid is not None,
            }
        )

    # Ensure valid historic senior clubs referenced in World Cup top scorers packs exist in catalog
    for historic_club in (
        "Fall River Marksmen",
        "Sportivo Buenos Aires",
        "Racing de Montevideo",
        "Dukla Pardubice",
        "ČH Bratislava",
    ):
        raw_with_ids.append(
            {
                "club_id": None,
                "name": historic_club,
                "market_value": 0,
                "aliases": [],
                "authoritative_senior_id": False,
            }
        )

    # Ensure all clubs referenced in local Transfermarkt & daily CSVs are present with observed legal aliases
    for cid, meta in crosswalk_by_id.items():
        cname = meta["name"]
        ckey = canonicalize_club_key(cname)
        obs_aliases = [n for n in meta["observed_names"] if n != cname]
        raw_with_ids.append(
            {
                "club_id": cid,
                "name": cname,
                "market_value": int(market_val_by_cid.get(cid, market_val_by_canon.get(ckey, 0))),
                "aliases": obs_aliases,
                "authoritative_senior_id": True,
            }
        )

    # Merge all club aliases & spelling variants into one canonical record per club_id
    enriched_clubs = filter_and_canonicalize_clubs(raw_with_ids, alias_cfg, as_objects=True)
    # Drop punctuation-only names and unknown placeholders before assigning custom IDs
    enriched_clubs = [
        c for c in enriched_clubs if not is_placeholder_or_punctuation_club_name(c.get("name", ""))
    ]

    # Guarantee every club has a unique non-null club_id
    used_ids = set()
    for c in enriched_clubs:
        cid = c.get("club_id")
        expected_custom = make_custom_club_id(c["name"])
        if (
            cid is None
            or str(cid) in used_ids
            or (isinstance(cid, str) and cid.startswith("custom:club:") and cid != expected_custom)
        ):
            base_cid = expected_custom
            cid = base_cid
            suffix = 2
            while str(cid) in used_ids:
                cid = f"{base_cid}-{suffix}"
                suffix += 1
            c["club_id"] = cid
        used_ids.add(str(cid))
        # Omit empty aliases list to keep JSON compact
        if not c.get("aliases"):
            c.pop("aliases", None)

    # Sort descending by market_value, then alphabetical by name
    enriched_clubs.sort(key=lambda x: (-x["market_value"], x["name"].lower(), str(x["club_id"])))

    tm_count = sum(1 for c in enriched_clubs if is_numeric_entity_id(c["club_id"]))
    print(
        f"Writing {len(enriched_clubs)} enriched clubs ({tm_count:,} numeric Transfermarkt IDs, {len(enriched_clubs) - tm_count:,} custom IDs) to {all_clubs_path}..."
    )
    with open(all_clubs_path, "w", encoding="utf-8") as f:
        json.dump(enriched_clubs, f, ensure_ascii=False, indent=2)

    top_10 = enriched_clubs[:10]
    print("\nTop 10 Enriched Clubs by Market Value:")
    for i, c in enumerate(top_10, 1):
        print(f"  {i}. [{c['club_id']}] {c['name']} - €{c['market_value']:,}")

    print("\nEnrichment complete successfully!")


if __name__ == "__main__":
    main()

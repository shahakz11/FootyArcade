import os
import sys
import csv
import glob
import json
import pickle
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
from scripts.name_normalization import strip_invisible_chars
from scripts.nationality_utils import normalize_nationality


def normalize_name(name):
    if not name:
        return ""
    name = strip_invisible_chars(str(name))
    name = re.sub(r"\s*\(\d+\)$", "", name).strip()
    return normalize_search_text(name)


def to_macro_pos(pos):
    p = (pos or "").lower().strip()
    if not p or p == "player" or p == "missing":
        return "Player"
    if "goal" in p or p == "gk":
        return "Goalkeeper"
    if "mid" in p:
        return "Midfield"
    if "def" in p or "back" in p:
        return "Defender"
    if "att" in p or "forward" in p or "wing" in p or "striker" in p:
        return "Attack"
    return pos.capitalize() if pos else "Player"


def role_bucket(pos):
    """Separates goalkeepers from outfield players so same-nationality GK/outfield homonyms stay distinct."""
    return "gk" if to_macro_pos(pos).lower() == "goalkeeper" else "outfield"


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
):
    """
    Step 4c player_id resolution for non-numeric/custom records:
    1. Match existing records in players_by_id by (norm, norm_nat, role_bucket)
       (or exact tuple_to_pid) so custom duplicates merge into numeric Transfermarkt IDs.
    2. Fall back to unclaimed local Transfermarkt IDs matching the same role_bucket.
    3. Return None to let the caller mint/retain a deterministic custom:player:<slug>.
    """
    rb = role_bucket(macro_pos)
    norm_pos = normalize_name(macro_pos)
    claimed = claimed_local_ids if claimed_local_ids is not None else set()

    rkey = (norm, norm_nat, rb)
    if rkey in role_to_pid and role_to_pid[rkey] in players_by_id:
        return players_by_id[role_to_pid[rkey]]["player_id"]

    if tuple_to_pid:
        tkey = (norm, norm_nat, norm_pos)
        if tkey in tuple_to_pid and tuple_to_pid[tkey] in players_by_id:
            return players_by_id[tuple_to_pid[tkey]]["player_id"]

    def _matches_role(cid):
        if not local_by_id or cid not in local_by_id:
            return True
        cpos = local_by_id[cid].get("Position", "")
        if not cpos or cpos == "Player":
            return True
        return role_bucket(cpos) == rb

    if local_by_nnp:
        candidates = local_by_nnp.get((norm, norm_nat, norm_pos)) or []
        unclaimed = [c for c in candidates if c not in claimed and _matches_role(c)]
        if unclaimed:
            return unclaimed[0]

    if local_by_nn:
        candidates = local_by_nn.get((norm, norm_nat)) or []
        unclaimed = [c for c in candidates if c not in claimed and _matches_role(c)]
        if unclaimed:
            return unclaimed[0]

    if local_by_name:
        candidates = local_by_name.get(norm) or []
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
    clean_primary = strip_invisible_chars(str(primary_name or ""))
    for src in (existing or [], incoming or []):
        for a in src:
            a_str = strip_invisible_chars(str(a or ""))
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

    def _upsert(pid, name, nat="", pos="", mv=0, alias=None):
        pid = normalize_entity_id(pid)
        if not is_numeric_entity_id(pid):
            return
        name = strip_invisible_chars(str(name or ""))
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
            }
            if alias and alias != name:
                rec["Aliases"].append(alias)
            by_id[pid] = rec
        else:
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
            with open(stats_path, "r", encoding="utf-8") as f:
                stats_data = json.load(f)
            for pid_str, prof in (stats_data.get("profiles") or {}).items():
                if isinstance(prof, dict):
                    _upsert(
                        prof.get("player_id", pid_str),
                        prof.get("name", ""),
                        prof.get("nationality", ""),
                        prof.get("position", ""),
                        prof.get("peak_market_value", 0),
                    )
        except Exception:
            pass

    # 2. daily_linem_up_games.csv (contains real Transfermarkt player_id including 435338 Gabriel Magalhães)
    lu_path = os.path.join(base_dir, "daily_linem_up_games.csv")
    if os.path.exists(lu_path):
        try:
            with open(lu_path, "r", encoding="utf-8") as f:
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
                                )
        except Exception:
            pass

    # 3. daily_destination_games.csv
    dest_path = os.path.join(base_dir, "daily_destination_games.csv")
    if os.path.exists(dest_path):
        try:
            with open(dest_path, "r", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _upsert(
                        row.get("player_id"),
                        row.get("player_name"),
                        row.get("country_of_citizenship", ""),
                        row.get("position", ""),
                        row.get("market_value_in_eur", 0),
                    )
        except Exception:
            pass

    # 4. daily_played_with_games.csv
    pw_path = os.path.join(base_dir, "daily_played_with_games.csv")
    if os.path.exists(pw_path):
        try:
            with open(pw_path, "r", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _upsert(
                        row.get("mystery_id"),
                        row.get("mystery_player"),
                        row.get("mystery_nationality", ""),
                        row.get("mystery_position", ""),
                        row.get("mystery_peak_value", 0),
                    )
                    _upsert(
                        row.get("teammate_id"),
                        row.get("teammate_name"),
                        row.get("teammate_nationality", ""),
                        row.get("teammate_position", ""),
                        0,
                    )
        except Exception:
            pass

    # 5. daily_anyone_but_games.csv
    ab_path = os.path.join(base_dir, "daily_anyone_but_games.csv")
    if os.path.exists(ab_path):
        try:
            with open(ab_path, "r", encoding="utf-8") as f:
                for row in csv.DictReader(f):
                    _upsert(row.get("excluded_player_id"), row.get("excluded_player"))
        except Exception:
            pass

    # 6. .player_career_db.pkl (101,123 Transfermarkt player_id -> name mappings)
    pkl_path = os.path.join(base_dir, ".player_career_db.pkl")
    if os.path.exists(pkl_path):
        try:
            with open(pkl_path, "rb") as f:
                db = pickle.load(f)
            if isinstance(db, tuple) and len(db) >= 4 and isinstance(db[3], dict):
                name_meta = db[1] if isinstance(db[1], dict) else {}
                for pid, pname in db[3].items():
                    meta = name_meta.get(pname) if isinstance(name_meta, dict) else None
                    nat = meta.get("nationality", "") if isinstance(meta, dict) else ""
                    pos = meta.get("position", "") if isinstance(meta, dict) else ""
                    _upsert(pid, pname, nat, pos, 0)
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


def main():
    base_dir = BASE_DIR
    all_players_path = os.path.join(base_dir, "all_players.json")
    historical_path = os.path.join(base_dir, "historical_careers.json")

    print(f"Loading existing all_players.json from {all_players_path}...")
    with open(all_players_path, "r", encoding="utf-8") as f:
        existing_players = json.load(f)
    print(f"Total existing players: {len(existing_players)}")

    # 1. Ingest davidcariboo players, transfers & salimt profiles (if Kaggle cache + pandas available)
    dc_dir = os.path.expanduser("~/.cache/kagglehub/datasets/davidcariboo/player-scores/versions")
    player_files = (
        sorted(glob.glob(dc_dir + "/**/players.csv", recursive=True)) if pd is not None else []
    )
    transfer_files = (
        sorted(glob.glob(dc_dir + "/**/transfers.csv", recursive=True)) if pd is not None else []
    )
    salimt_dir = os.path.expanduser(
        "~/.cache/kagglehub/datasets/xfkzujqjvx97n/football-datasets/versions"
    )
    salimt_profile_files = (
        sorted(glob.glob(salimt_dir + "/**/player_profiles.csv", recursive=True))
        if pd is not None
        else []
    )

    market_val_by_id = {}  # player_id -> max_val
    market_val_by_tuple = {}  # (norm_name, norm_nat, norm_pos) -> max_val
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
    if player_files:
        latest_player_file = player_files[-1]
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

            if pid is not None and val > market_val_by_id.get(pid, 0):
                market_val_by_id[pid] = val

            norm = normalize_name(raw_name)
            canon_nat = (
                normalize_nationality(str(row["country_of_citizenship"]))
                if pd.notna(row["country_of_citizenship"])
                else ""
            )
            nat = normalize_name(canon_nat)
            raw_pos = str(row["position"]) if pd.notna(row["position"]) else ""
            macro_pos = to_macro_pos(raw_pos)
            pos = normalize_name(macro_pos)
            _record_known_nat(raw_name, canon_nat, macro_pos)
            key_tuple = (norm, nat, pos)
            if val > market_val_by_tuple.get(key_tuple, 0):
                market_val_by_tuple[key_tuple] = val

    if salimt_profile_files:
        latest_salimt_file = salimt_profile_files[-1]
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

    # 2. Ingest davidcariboo transfers (transfer_fee as valuation floor, keyed by player_id)
    if transfer_files:
        latest_transfer_file = transfer_files[-1]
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
            if pid is not None and fee > market_val_by_id.get(pid, 0):
                market_val_by_id[pid] = fee

    # 3. Benchmark all-time historical icons & legends with their specific nationality & position
    top_tier_icons = {
        ("Lionel Messi", "Argentina", "Attack"): 180000000,
        ("Cristiano Ronaldo", "Portugal", "Attack"): 180000000,
        ("Pelé", "Brazil", "Attack"): 180000000,
        ("Diego Maradona", "Argentina", "Attack"): 180000000,
        ("Johan Cruyff", "Netherlands", "Attack"): 170000000,
        ("Zinedine Zidane", "France", "Midfield"): 170000000,
        ("Zinédine Zidane", "France", "Midfield"): 170000000,
        ("Ronaldo", "Brazil", "Attack"): 170000000,
        ("Ronaldo Nazário", "Brazil", "Attack"): 170000000,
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

    for (icon_name, icon_nat, icon_pos), icon_val in top_tier_icons.items():
        norm = normalize_name(icon_name)
        canon_icon_nat = normalize_nationality(icon_nat)
        norm_nat = normalize_name(canon_icon_nat)
        norm_pos = normalize_name(icon_pos)
        _record_known_nat(icon_name, canon_icon_nat, icon_pos)
        tuple_key = (norm, norm_nat, norm_pos)
        market_val_by_tuple[tuple_key] = max(market_val_by_tuple.get(tuple_key, 0), icon_val)

    hist_careers = {}
    if os.path.exists(historical_path):
        with open(historical_path, "r", encoding="utf-8") as f:
            hist_careers = json.load(f)
        for legend_name, info in hist_careers.items():
            norm = normalize_name(legend_name)
            canon_hist_nat = normalize_nationality(info.get("nationality", ""))
            nat = normalize_name(canon_hist_nat)
            macro_pos = to_macro_pos(info.get("position", "Player"))
            pos = normalize_name(macro_pos)
            _record_known_nat(legend_name, canon_hist_nat, macro_pos)
            tuple_key = (norm, nat, pos)
            market_val_by_tuple[tuple_key] = max(market_val_by_tuple.get(tuple_key, 0), 80000000)

    # Load local Transfermarkt IDs from repo datasets
    local_by_id, local_by_nnp, local_by_nn, local_by_name = _load_local_transfermarkt_player_ids(
        base_dir
    )
    print(f"Loaded {len(local_by_id):,} authoritative local Transfermarkt player IDs.")

    # Record non-blank nationalities from local datasets and existing_players for blank-nationality backfilling
    for lrec in local_by_id.values():
        if lrec["Name"] and lrec["Nationality"]:
            _record_known_nat(lrec["Name"], lrec["Nationality"], lrec["Position"])
    for p in existing_players:
        raw_name = str(p.get("Name", "")).strip()
        raw_nat = str(p.get("Nationality", "")).strip()
        raw_pos = str(p.get("Position", "")).strip()
        if raw_name and raw_nat:
            _record_known_nat(raw_name, raw_nat, raw_pos)

    def _resolve_blank_nationality(norm_name_val, norm_pos_val):
        if norm_pos_val and norm_pos_val != "player":
            pos_nats = nat_lookup_by_name_pos.get((norm_name_val, norm_pos_val), set())
            if len(pos_nats) == 1:
                return next(iter(pos_nats))
        name_nats = nat_lookup_by_name.get(norm_name_val, set())
        if len(name_nats) == 1:
            return next(iter(name_nats))
        if len(name_nats) > 1:
            pos_nats = nat_lookup_by_name_pos.get((norm_name_val, norm_pos_val), set())
            if pos_nats:
                return sorted(pos_nats)[0]
            return sorted(name_nats)[0]
        return ""

    # 4. Deduplicate strictly by player_id (never merging distinct numeric Transfermarkt homonyms)
    players_by_id = {}  # str(player_id) -> player_dict
    tuple_to_pid = {}  # (norm_name, norm_nat, norm_pos) -> str(player_id)
    role_to_pid = {}  # (norm_name, norm_nat, role_bucket) -> str(player_id)
    claimed_local_ids = set()  # int player_ids already assigned to a player row

    def _upsert_player(pid, name, nat, pos, mv, aliases=None, incoming_is_numeric=None):
        name = strip_invisible_chars(str(name or ""))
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

        # Apply icon/legend tuple valuation floors
        floor_val = market_val_by_tuple.get((norm, norm_nat, norm_pos), 0)
        if is_numeric_entity_id(pid):
            floor_val = max(floor_val, market_val_by_id.get(pid, 0))
        val_int = max(int(mv or 0), int(floor_val or 0))

        pid_key = str(pid)
        extra_aliases = [strip_invisible_chars(str(a or "")) for a in (aliases or [])]
        known_al = KNOWN_PLAYER_ALIASES.get((norm, norm_nat))
        if known_al:
            extra_aliases.extend(known_al)

        if pid_key not in players_by_id:
            rec = {
                "player_id": pid,
                "Name": name,
                "Nationality": nat,
                "Position": macro_pos,
                "MarketValue": val_int,
            }
            merged_al = _merge_alias_lists([], extra_aliases, rec["Name"])
            if merged_al:
                rec["Aliases"] = merged_al
            players_by_id[pid_key] = rec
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
        else:
            existing = players_by_id[pid_key]
            existing_is_num = is_numeric_entity_id(existing["player_id"])
            if val_int > existing["MarketValue"]:
                existing["MarketValue"] = val_int
                # Preserve numeric Transfermarkt positions when merging a custom duplicate with higher MarketValue
                if (
                    (incoming_is_numeric or not existing_is_num)
                    and macro_pos
                    and macro_pos != "Player"
                ):
                    existing["Position"] = macro_pos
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
            raw_name = strip_invisible_chars(raw_name)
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
                nat = _resolve_blank_nationality(
                    normalize_name(raw_name), normalize_name(display_pos)
                )
            if pid is None:
                pid = make_custom_player_id(raw_name, nat, display_pos)
            _upsert_player(pid, raw_name, nat, display_pos, val)

    # 4b. Seed high-authority local Transfermarkt records (e.g., Lin'em Up starters like Gabriel Magalhães 435338)
    for pid, lrec in local_by_id.items():
        if lrec["MarketValue"] > 0 or pid == 435338:
            _upsert_player(
                pid,
                lrec["Name"],
                lrec["Nationality"],
                lrec["Position"],
                lrec["MarketValue"],
                lrec.get("Aliases"),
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

    for p in numeric_existing + custom_existing:
        raw_name = strip_invisible_chars(str(p.get("Name", "")))
        if not raw_name:
            continue
        nationality = normalize_nationality(str(p.get("Nationality", "")).strip())
        position = str(p.get("Position", "")).strip()

        # Fix specific historical mismatches
        if raw_name == "Pelé" and nationality == "Portugal":
            nationality = "Brazil"
            position = "Attack"
        elif raw_name == "Roberto Baggio" and nationality == "Brazil":
            nationality = "Italy"
            position = "Attack"

        macro_pos = to_macro_pos(position)
        mv = int(float(p.get("MarketValue") or p.get("market_value") or 0))
        norm = normalize_name(raw_name)
        norm_pos = normalize_name(macro_pos)
        if not nationality:
            nationality = _resolve_blank_nationality(norm, norm_pos)
        norm_nat = normalize_name(nationality)
        existing_aliases = list(p.get("Aliases") or p.get("aliases") or [])

        # Special case: Gabriel (Brazil, Defender, 75M) is Transfermarkt 435338 (Gabriel Magalhães)
        orig_pid = normalize_entity_id(p.get("player_id"))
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
            )
            if matched_pid is not None:
                pid = matched_pid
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

        _upsert_player(
            pid,
            raw_name,
            nationality,
            macro_pos,
            mv,
            existing_aliases,
            incoming_is_numeric=orig_is_numeric,
        )

    # 4d. Ensure missing iconic all-time legends & historical careers are included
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
            "Name": "Ronaldo Nazário",
            "Nationality": "Brazil",
            "Position": "Attack",
            "MarketValue": 170000000,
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

    for g in guaranteed_legends:
        g_nat = normalize_nationality(g["Nationality"])
        g_pos = to_macro_pos(g["Position"])
        rkey = (normalize_name(g["Name"]), normalize_name(g_nat), role_bucket(g_pos))
        tkey = (normalize_name(g["Name"]), normalize_name(g_nat), normalize_name(g_pos))
        if rkey in role_to_pid:
            pid = players_by_id[role_to_pid[rkey]]["player_id"]
        elif tkey in tuple_to_pid:
            pid = players_by_id[tuple_to_pid[tkey]]["player_id"]
        else:
            pid = make_custom_player_id(g["Name"], g_nat, g_pos)
        _upsert_player(pid, g["Name"], g_nat, g_pos, g["MarketValue"], incoming_is_numeric=False)

    for legend_name, info in hist_careers.items():
        nat = normalize_nationality(info.get("nationality", ""))
        pos = to_macro_pos(info.get("position", "Player"))
        rkey = (normalize_name(legend_name), normalize_name(nat), role_bucket(pos))
        tkey = (normalize_name(legend_name), normalize_name(nat), normalize_name(pos))
        if rkey in role_to_pid:
            pid = players_by_id[role_to_pid[rkey]]["player_id"]
        elif tkey in tuple_to_pid:
            pid = players_by_id[tuple_to_pid[tkey]]["player_id"]
        else:
            pid = make_custom_player_id(legend_name, nat, pos)
        _upsert_player(pid, legend_name, nat, pos, 80000000, incoming_is_numeric=False)

    clean_players = list(players_by_id.values())
    clean_players.sort(key=lambda x: (-x["MarketValue"], x["Name"].lower(), str(x["player_id"])))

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

    with open(all_players_path, "w", encoding="utf-8") as f:
        json.dump(clean_players, f, ensure_ascii=False, indent=2)

    print(f"Successfully wrote {len(clean_players)} enriched players to {all_players_path}")


if __name__ == "__main__":
    main()

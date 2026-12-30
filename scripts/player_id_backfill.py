#!/usr/bin/env python3
"""
Deterministic canonical player_id backfill for daily puzzle CSVs.

Populates canonical player_id values (verified against all_players.json and
exported games/catalog/players/*.json shards) without altering preserved
Days 1..N targets, answer lists, or rankings:
  - daily_transfer_games.csv             -> player_id
  - daily_nationality_transfer_games.csv -> player_id
  - daily_player_chain_games.csv         -> target_player_id, valid_player_ids
  - daily_anyone_but_games.csv           -> answer_player_ids (alongside excluded_player_id)
  - daily_this_and_that_games.csv        -> valid_player_ids, answer_details[].player_id
"""

import csv
import json
import os
import pickle
import re
import sys
from collections import defaultdict

csv.field_size_limit(sys.maxsize)

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

from scripts.alias_utils import (  # noqa: E402
    canonicalize_club_key,
    make_custom_player_id,
    normalize_entity_id,
    normalize_nationality,
    normalize_search_text,
)
from scripts.nationality_utils import (  # noqa: E402
    get_canonical_nationalities,
    is_entity_allowed_for_country,
)

_AB_CLUB_CLUB_RE = re.compile(r"^Played for BOTH (.+?) & (.+)$", re.I)
_AB_NAT_CLUB_RE = re.compile(r"^(.+?)\s+(?:players\s+)?who played for\s+(.+)$", re.I)
_AB_CLUB_VALUE_RE = re.compile(
    r"^Played for (.+?)\s*\(peak market value\s*[≥>=]+\s*€(\d+)M\)$", re.I
)
_AB_NAT_GOALS_RE = re.compile(r"^(.+?)\s+(?:players\s+)?with\s+(\d+)\+\s+career goals$", re.I)
_TAT_PLAYED_FOR_RE = re.compile(r"^Played for (.+)$")
_TAT_NATION_RE = re.compile(r"^Represented (.+?) internationally$")


def _load_shard_player_ids(root_dir=ROOT_DIR):
    """Load all unpacked player_id string keys present in games/catalog/players/*.json."""
    shard_dir = os.path.join(root_dir, "games", "catalog", "players")
    ids = set()
    if not os.path.isdir(shard_dir):
        return ids
    for fname in os.listdir(shard_dir):
        if not fname.endswith(".json") or fname.startswith("_"):
            continue
        fpath = os.path.join(shard_dir, fname)
        try:
            with open(fpath, encoding="utf-8") as f:
                rows = json.load(f)
        except Exception:
            continue
        if not isinstance(rows, list):
            continue
        for item in rows:
            pid = None
            if isinstance(item, list):
                if len(item) >= 7 and item[6] is not None and str(item[6]).strip() != "":
                    pid = normalize_entity_id(item[6])
                elif len(item) >= 1 and item[0]:
                    nat = item[1] if len(item) >= 2 else ""
                    pid = make_custom_player_id(item[0], nat)
            elif isinstance(item, dict):
                pid = normalize_entity_id(item.get("player_id"))
            if pid is not None:
                ids.add(str(pid))
    return ids


def _load_demonym_map(root_dir=ROOT_DIR):
    """Build demonym -> canonical nationality map from nationality_taxonomy.json."""
    path = os.path.join(root_dir, "data", "nationality_taxonomy.json")
    mapping = {}
    if os.path.exists(path):
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        for dem, nat in (data.get("demonyms") or {}).items():
            mapping[normalize_search_text(dem)] = normalize_nationality(nat)
        for nat in data.get("canonical_countries") or []:
            canon = normalize_nationality(nat)
            mapping[normalize_search_text(canon)] = canon
    # Common fallbacks used in Anyone But labels
    fallback = {
        "argentine": "Argentina",
        "argentinian": "Argentina",
        "brazilian": "Brazil",
        "french": "France",
        "spanish": "Spain",
        "german": "Germany",
        "italian": "Italy",
        "english": "England",
        "portuguese": "Portugal",
        "dutch": "Netherlands",
        "belgian": "Belgium",
        "croatian": "Croatia",
        "uruguayan": "Uruguay",
        "colombian": "Colombia",
        "serbian": "Serbia",
        "polish": "Poland",
        "swedish": "Sweden",
        "danish": "Denmark",
        "norwegian": "Norway",
        "swiss": "Switzerland",
        "austrian": "Austria",
        "scottish": "Scotland",
        "welsh": "Wales",
        "irish": "Ireland",
        "turkish": "Turkey",
        "moroccan": "Morocco",
        "senegalese": "Senegal",
        "nigerian": "Nigeria",
        "ivorian": "Ivory Coast",
        "egyptian": "Egypt",
        "ghanaian": "Ghana",
        "cameroonian": "Cameroon",
        "algerian": "Algeria",
        "japanese": "Japan",
        "south korean": "South Korea",
        "korean": "South Korea",
        "mexican": "Mexico",
        "american": "United States",
        "canadian": "Canada",
        "chilean": "Chile",
        "ecuadorian": "Ecuador",
        "paraguayan": "Paraguay",
        "peruvian": "Peru",
        "ukrainian": "Ukraine",
        "czech": "Czech Republic",
        "slovak": "Slovakia",
        "hungarian": "Hungary",
        "greek": "Greece",
        "russian": "Russia",
        "australian": "Australia",
        "bosnian": "Bosnia-Herzegovina",
        "slovenian": "Slovenia",
        "romanian": "Romania",
        "bulgarian": "Bulgaria",
        "finnish": "Finland",
        "icelandic": "Iceland",
        "mali": "Mali",
        "malian": "Mali",
        "guinean": "Guinea",
    }
    for k, v in fallback.items():
        mapping.setdefault(normalize_search_text(k), normalize_nationality(v))
    return mapping


class PlayerIdResolver:
    """Deterministic canonical player_id resolver backed by workspace datasets."""

    def __init__(self, root_dir=ROOT_DIR):
        self.root_dir = root_dir
        self.shard_ids = _load_shard_player_ids(root_dir)
        self.demonym_map = _load_demonym_map(root_dir)

        # Load all_players.json
        ap_path = os.path.join(root_dir, "all_players.json")
        with open(ap_path, encoding="utf-8") as f:
            all_players = json.load(f)

        self.by_id = {}
        self.by_exact_name = defaultdict(list)
        self.by_norm_name = defaultdict(list)
        self.by_alias_norm = defaultdict(list)

        for rec in all_players:
            if not isinstance(rec, dict):
                continue
            pid = normalize_entity_id(rec.get("player_id"))
            name = (rec.get("Name") or "").strip()
            if pid is None or not name:
                continue
            pid_key = str(pid)
            nat = normalize_nationality(rec.get("Nationality") or "")
            pos = (rec.get("Position") or "").strip()
            mv = float(rec.get("MarketValue") or 0)
            info = {
                "player_id": pid,
                "pid_key": pid_key,
                "name": name,
                "norm_name": normalize_search_text(name),
                "nationality": nat,
                "norm_nat": normalize_search_text(nat),
                "position": pos,
                "norm_pos": pos.lower(),
                "market_value": mv,
                "in_shards": (not self.shard_ids) or (pid_key in self.shard_ids),
            }
            self.by_id[pid_key] = info
            self.by_exact_name[name].append(info)
            if info["norm_name"]:
                self.by_norm_name[info["norm_name"]].append(info)
            for alias in rec.get("Aliases") or []:
                anorm = normalize_search_text(str(alias))
                if anorm:
                    self.by_alias_norm[anorm].append(info)

        # Load .player_career_db.pkl (5-tuple)
        self.club_to_entities = {}
        self.entity_name = {}
        self.entity_clubs = {}
        self.entity_clubs_norm = {}
        self.entity_clubs_canon = {}
        pkl_path = os.path.join(root_dir, ".player_career_db.pkl")
        if os.path.exists(pkl_path):
            with open(pkl_path, "rb") as f:
                db = pickle.load(f)
            if isinstance(db, tuple) and len(db) >= 5:
                self.club_to_entities = db[2] or {}
                self.entity_name = db[3] or {}
                self.entity_clubs = db[4] or {}
                for eid, clubs in self.entity_clubs.items():
                    ekey = str(normalize_entity_id(eid))
                    c_norm = set()
                    c_canon = set()
                    for c in clubs or ():
                        nc = normalize_search_text(str(c))
                        if nc:
                            c_norm.add(nc)
                        ck = canonicalize_club_key(str(c))
                        if ck:
                            c_canon.add(ck)
                    self.entity_clubs_norm[ekey] = c_norm
                    self.entity_clubs_canon[ekey] = c_canon

        # Load historical_careers.json legend crosswalk
        self.legend_by_norm = {}
        self.legend_clubs_by_pid = {}
        hc_path = os.path.join(root_dir, "historical_careers.json")
        if os.path.exists(hc_path):
            with open(hc_path, encoding="utf-8") as f:
                hc = json.load(f)
            for lname, ldata in (hc or {}).items():
                if not isinstance(ldata, dict):
                    continue
                lpid = normalize_entity_id(ldata.get("player_id"))
                if lpid is None:
                    continue
                lkey = str(lpid)
                self.legend_by_norm[normalize_search_text(lname)] = lpid
                clubs = ldata.get("clubs") or []
                c_norm = self.entity_clubs_norm.setdefault(lkey, set())
                c_canon = self.entity_clubs_canon.setdefault(lkey, set())
                for c in clubs:
                    nc = normalize_search_text(str(c))
                    if nc:
                        c_norm.add(nc)
                    ck = canonicalize_club_key(str(c))
                    if ck:
                        c_canon.add(ck)

        # Load honours_registry.json
        self.honour_stmt_to_pids = {}
        honours_path = os.path.join(root_dir, "data", "honours_registry.json")
        if os.path.exists(honours_path):
            with open(honours_path, encoding="utf-8") as f:
                hdata = json.load(f)
            for hobj in hdata.get("honours") or []:
                en = (hobj.get("en") or "").strip()
                if en:
                    self.honour_stmt_to_pids[en] = {
                        str(normalize_entity_id(e.get("player_id")))
                        for e in (hobj.get("entries") or [])
                        if e.get("player_id") is not None
                    }

        # Load player_career_stats_summary.json for career goals
        self.career_goals_by_pid = {}
        stats_path = os.path.join(root_dir, "data", "player_career_stats_summary.json")
        if os.path.exists(stats_path):
            with open(stats_path, encoding="utf-8") as f:
                sdata = json.load(f)
            profiles_dict = (
                (sdata.get("profiles") or sdata.get("players")) if isinstance(sdata, dict) else None
            )
            if isinstance(profiles_dict, dict):
                for k, v in profiles_dict.items():
                    if isinstance(v, dict):
                        pid = normalize_entity_id(v.get("player_id") or k)
                        if pid is not None:
                            direct_g = int(v.get("goals") or 0)
                            club_g = int((v.get("club") or {}).get("goals") or 0)
                            total_g = int((v.get("overall") or {}).get("total_goals") or 0)
                            self.career_goals_by_pid[str(pid)] = max(direct_g, club_g, total_g)
            elif isinstance(sdata, list):
                for v in sdata:
                    if isinstance(v, dict):
                        pid = normalize_entity_id(v.get("player_id"))
                        if pid is not None:
                            direct_g = int(v.get("goals") or 0)
                            club_g = int((v.get("club") or {}).get("goals") or 0)
                            total_g = int((v.get("overall") or {}).get("total_goals") or 0)
                            self.career_goals_by_pid[str(pid)] = max(direct_g, club_g, total_g)

        # Merge data/historical_career_goals.json for historical legend career-goal parity
        hist_goals_path = os.path.join(root_dir, "data", "historical_career_goals.json")
        if os.path.exists(hist_goals_path):
            with open(hist_goals_path, encoding="utf-8") as f:
                hdata = json.load(f)
            hist_players = hdata.get("players") if isinstance(hdata, dict) else None
            if isinstance(hist_players, dict):
                for k, v in hist_players.items():
                    if not isinstance(v, dict):
                        continue
                    pid = normalize_entity_id(v.get("player_id") or k)
                    if pid is not None:
                        hist_g = int(v.get("career_goals") or 0)
                        pid_key = str(pid)
                        if hist_g > self.career_goals_by_pid.get(pid_key, 0):
                            self.career_goals_by_pid[pid_key] = hist_g

    def _candidates_for_name(self, name):
        """Return deduplicated list of catalog candidate dicts for a player name."""
        name = (name or "").strip()
        if not name:
            return []
        cands = []
        seen = set()
        for bucket in (
            self.by_exact_name.get(name, ()),
            self.by_norm_name.get(normalize_search_text(name), ()),
            self.by_alias_norm.get(normalize_search_text(name), ()),
        ):
            for info in bucket:
                if info["pid_key"] not in seen:
                    seen.add(info["pid_key"])
                    cands.append(info)
        # Prefer candidates present in exported shards
        in_shards = [c for c in cands if c["in_shards"]]
        return in_shards if in_shards else cands

    def _club_overlap_score(self, pid_key, clubs):
        """Compute deterministic club overlap score between a player_id and expected clubs."""
        if not clubs:
            return 0
        p_norm = self.entity_clubs_norm.get(pid_key) or set()
        p_canon = self.entity_clubs_canon.get(pid_key) or set()
        if not p_norm and not p_canon:
            return 0
        score = 0
        for club in clubs:
            if not club:
                continue
            nc = normalize_search_text(str(club))
            ck = canonicalize_club_key(str(club))
            if (nc and nc in p_norm) or (ck and ck in p_canon):
                score += 4
            elif nc and len(nc) >= 4 and any(nc in pc or pc in nc for pc in p_norm if len(pc) >= 4):
                score += 2
            elif (
                ck and len(ck) >= 4 and any(ck in pc or pc in ck for pc in p_canon if len(pc) >= 4)
            ):
                score += 1
        return score

    def resolve(
        self,
        name,
        *,
        clubs=None,
        nationality=None,
        position=None,
        honour_pids=None,
        min_market_value=None,
        min_goals=None,
        exclude_ids=None,
        prefer_legend=False,
        preferred_entity_ids=None,
    ):
        """Resolve a player name to a single canonical player_id deterministically."""
        cands = self._candidates_for_name(name)
        if not cands:
            raise ValueError(f"No catalog candidate found in all_players.json for '{name}'")

        exclude_keys = {str(normalize_entity_id(x)) for x in (exclude_ids or ()) if x is not None}
        filtered = [c for c in cands if c["pid_key"] not in exclude_keys]
        if filtered:
            cands = filtered

        norm_nat = normalize_search_text(normalize_nationality(nationality or ""))
        if norm_nat:
            exact_nat_cands = [c for c in cands if c["norm_nat"] == norm_nat]
            if exact_nat_cands:
                cands = exact_nat_cands
            else:
                blank_nat_cands = [c for c in cands if not c["norm_nat"]]
                if blank_nat_cands:
                    cands = blank_nat_cands
                else:
                    cand_summary = sorted({f"{c['pid_key']}({c['nationality']})" for c in cands})
                    raise ValueError(
                        f"No catalog candidate for '{name}' is compatible with nationality "
                        f"'{nationality}' (candidates: {cand_summary})"
                    )

        if len(cands) == 1:
            return cands[0]["player_id"]

        norm_name = normalize_search_text(name)
        norm_pos = (position or "").strip().lower()
        pref_keys = {
            str(normalize_entity_id(x)) for x in (preferred_entity_ids or ()) if x is not None
        }
        legend_pid = self.legend_by_norm.get(norm_name)
        legend_key = str(legend_pid) if legend_pid is not None else None

        def _score(c):
            pk = c["pid_key"]
            exact_name_match = 1 if c["name"] == name.strip() else 0
            norm_name_match = 1 if c["norm_name"] == norm_name else 0
            pref_hit = 1 if (pref_keys and pk in pref_keys) else 0
            honour_hit = 1 if (honour_pids and pk in honour_pids) else 0
            club_score = self._club_overlap_score(pk, clubs)
            nat_hit = 0
            if norm_nat:
                if c["norm_nat"] == norm_nat:
                    nat_hit = 2
                elif not c["norm_nat"]:
                    nat_hit = 0
                else:
                    nat_hit = -2
            pos_hit = 1 if (norm_pos and c["norm_pos"] == norm_pos) else 0
            mv_hit = 1 if (min_market_value and c["market_value"] >= min_market_value) else 0
            goals_hit = 1 if (min_goals and self.career_goals_by_pid.get(pk, 0) >= min_goals) else 0
            legend_hit = 1 if (prefer_legend and legend_key and pk == legend_key) else 0
            is_numeric = 1 if isinstance(c["player_id"], int) else 0
            return (
                pref_hit,
                honour_hit,
                club_score,
                nat_hit,
                legend_hit,
                mv_hit,
                goals_hit,
                pos_hit,
                exact_name_match,
                norm_name_match,
                c["market_value"],
                is_numeric,
                -int(c["player_id"]) if isinstance(c["player_id"], int) else 0,
            )

        best = max(cands, key=_score)
        return best["player_id"]


def backfill_transfer_csv_player_ids(
    csv_path,
    *,
    mode="club",
    resolver=None,
    root_dir=ROOT_DIR,
):
    """Backfill canonical player_id column into daily_transfer_games.csv or daily_nationality_transfer_games.csv."""
    if resolver is None:
        resolver = PlayerIdResolver(root_dir=root_dir)

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        orig_fields = list(reader.fieldnames or [])
        rows = list(reader)

    if not rows:
        return 0

    out_fields = list(orig_fields)
    if "player_id" not in out_fields:
        # Insert player_id right after player_name (or at end)
        if "player_name" in out_fields:
            idx = out_fields.index("player_name") + 1
            out_fields.insert(idx, "player_id")
        else:
            out_fields.append("player_id")

    used_per_day = defaultdict(set)
    updated = 0
    for r in rows:
        day = int(float(r.get("game_day", 0) or 0))
        pname = (r.get("player_name") or "").strip()
        clubs = [
            c
            for c in (
                (r.get("from_club_name") or "").strip(),
                (r.get("to_club_name") or "").strip(),
                (r.get("selected_club") or "").strip() if mode == "club" else "",
            )
            if c
        ]
        nat = (
            (r.get("selected_nationality") or r.get("nationality_name") or "").strip()
            if mode == "nationality"
            else ""
        )
        preferred_eids = None
        existing_pid = normalize_entity_id(r.get("player_id"))
        if existing_pid is not None and existing_pid not in used_per_day[day]:
            existing_info = resolver.by_id.get(str(existing_pid))
            if existing_info is not None:
                cand_keys = {c["pid_key"] for c in resolver._candidates_for_name(pname)}
                name_matches = existing_info["pid_key"] in cand_keys
                norm_row_nat = normalize_search_text(normalize_nationality(nat)) if nat else ""
                nat_matches = (not norm_row_nat) or (existing_info["norm_nat"] == norm_row_nat)
                if name_matches and nat_matches:
                    preferred_eids = [existing_pid]

        pid = resolver.resolve(
            pname,
            clubs=clubs,
            nationality=nat,
            exclude_ids=used_per_day[day],
            preferred_entity_ids=preferred_eids,
        )
        used_per_day[day].add(pid)
        if str(r.get("player_id") or "").strip() != str(pid):
            updated += 1
        r["player_id"] = str(pid)

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=out_fields)
        writer.writeheader()
        writer.writerows(rows)

    return updated


def backfill_player_chain_csv_player_ids(
    csv_path,
    *,
    resolver=None,
    root_dir=ROOT_DIR,
):
    """Backfill target_player_id and valid_player_ids into daily_player_chain_games.csv."""
    if resolver is None:
        resolver = PlayerIdResolver(root_dir=root_dir)

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        orig_fields = list(reader.fieldnames or [])
        rows = list(reader)

    if not rows:
        return 0

    out_fields = list(orig_fields)
    if "target_player_id" not in out_fields:
        if "target_player" in out_fields:
            out_fields.insert(out_fields.index("target_player") + 1, "target_player_id")
        else:
            out_fields.append("target_player_id")
    if "valid_player_ids" not in out_fields:
        out_fields.append("valid_player_ids")

    rows_by_day = defaultdict(list)
    for r in rows:
        rows_by_day[int(float(r.get("game_day", 0) or 0))].append(r)

    updated = 0
    for _day, day_rows in sorted(rows_by_day.items()):
        day_rows.sort(key=lambda r: int(r.get("step_number", 1) or 1))
        first = day_rows[0]
        last = day_rows[-1]
        target_name = (first.get("target_player") or "").strip()
        target_nat = (first.get("target_nationality") or "").strip()
        target_pos = (first.get("target_position") or "").strip()
        all_target_clubs = json.loads(last.get("active_clubs", "[]"))

        # Find entity_ids that played for ALL clubs in the final step
        pref_target_eids = None
        if all_target_clubs and all(c in resolver.club_to_entities for c in all_target_clubs):
            inter = set(resolver.club_to_entities[all_target_clubs[0]])
            for c in all_target_clubs[1:]:
                inter &= resolver.club_to_entities[c]
            if inter:
                pref_target_eids = inter

        target_pid = resolver.resolve(
            target_name,
            clubs=all_target_clubs,
            nationality=target_nat,
            position=target_pos,
            preferred_entity_ids=pref_target_eids,
            prefer_legend=True,
        )
        target_norm = normalize_search_text(target_name)

        # Populate each step's parallel (valid_players, valid_player_ids) preserving all qualifying homonym IDs
        canonical_countries = get_canonical_nationalities(root_dir=resolver.root_dir)
        prev_step_pids = None
        for r in day_rows:
            active_clubs = json.loads(r.get("active_clubs", "[]"))
            valid_players = json.loads(r.get("valid_players", "[]"))
            country_constraints = [
                c for c in active_clubs if c in canonical_countries and c != "Monaco"
            ]

            def _passes_country_constraints(info_rec):
                if not country_constraints or not info_rec:
                    return True
                rec_nat = info_rec.get("nationality") or ""
                if not rec_nat:
                    return True
                return all(
                    is_entity_allowed_for_country(
                        info_rec.get("pid_key"),
                        ct,
                        canonical_nationality=rec_nat,
                        root_dir=resolver.root_dir,
                    )
                    for ct in country_constraints
                )

            step_inter = None
            if active_clubs and all(c in resolver.club_to_entities for c in active_clubs):
                inter = set(resolver.club_to_entities[active_clubs[0]])
                for c in active_clubs[1:]:
                    inter &= resolver.club_to_entities[c]
                step_inter = inter

            inter_by_norm = defaultdict(list)
            if step_inter:
                for eid in step_inter:
                    neid = normalize_entity_id(eid)
                    if neid is None:
                        continue
                    info = resolver.by_id.get(str(neid))
                    if not info or not _passes_country_constraints(info):
                        continue
                    inter_by_norm[info["norm_name"]].append(info)
                    raw_en = resolver.entity_name.get(eid, "")
                    en_norm = normalize_search_text(raw_en)
                    if en_norm and en_norm != info["norm_name"]:
                        inter_by_norm[en_norm].append(info)

            pairs_by_pid = {}
            seen_vp_norms = set()
            for vp in valid_players:
                vp_norm = normalize_search_text(vp)
                if not vp_norm or vp_norm in seen_vp_norms:
                    continue
                seen_vp_norms.add(vp_norm)
                matched = inter_by_norm.get(vp_norm, [])
                if matched:
                    for info in matched:
                        pk = info["pid_key"]
                        if pk not in pairs_by_pid:
                            pairs_by_pid[pk] = (info["name"], info["player_id"])
                if vp_norm == target_norm:
                    pairs_by_pid[str(target_pid)] = (target_name, target_pid)
                elif not matched:
                    pref_eids = step_inter if step_inter else prev_step_pids
                    if prev_step_pids is not None:
                        pref_eids = prev_step_pids
                    try:
                        vpid = resolver.resolve(
                            vp,
                            clubs=active_clubs,
                            nationality=country_constraints[0]
                            if len(country_constraints) == 1
                            else "",
                            preferred_entity_ids=pref_eids,
                        )
                    except ValueError:
                        if country_constraints:
                            continue
                        raise
                    pk = str(vpid)
                    info = resolver.by_id.get(pk)
                    if info and not _passes_country_constraints(info):
                        continue
                    if pk not in pairs_by_pid:
                        disp = info["name"] if info else vp
                        pairs_by_pid[pk] = (disp, vpid)

            target_pk = str(target_pid)
            pairs_by_pid[target_pk] = (target_name, target_pid)

            if prev_step_pids is not None:
                pairs_by_pid = {
                    pk: pair
                    for pk, pair in pairs_by_pid.items()
                    if pk in prev_step_pids or pk == target_pk
                }
                if target_pk not in pairs_by_pid:
                    pairs_by_pid[target_pk] = (target_name, target_pid)

            sorted_pairs = sorted(pairs_by_pid.values(), key=lambda pair: (pair[0], str(pair[1])))
            new_valid_players = [pair[0] for pair in sorted_pairs]
            new_valid_pids = [pair[1] for pair in sorted_pairs]
            prev_step_pids = set(pairs_by_pid.keys())

            r["target_player_id"] = target_pk
            r["valid_players"] = json.dumps(new_valid_players, ensure_ascii=False)
            r["valid_player_ids"] = json.dumps(new_valid_pids, ensure_ascii=False)
            updated += 1

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=out_fields)
        writer.writeheader()
        writer.writerows(rows)

    return updated


def backfill_anyone_but_csv_player_ids(
    csv_path,
    *,
    resolver=None,
    root_dir=ROOT_DIR,
):
    """Backfill answer_player_ids into daily_anyone_but_games.csv alongside excluded_player_id."""
    if resolver is None:
        resolver = PlayerIdResolver(root_dir=root_dir)

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        orig_fields = list(reader.fieldnames or [])
        rows = list(reader)

    if not rows:
        return 0

    out_fields = list(orig_fields)
    if "answer_player_ids" not in out_fields:
        if "answers" in out_fields:
            out_fields.insert(out_fields.index("answers") + 1, "answer_player_ids")
        else:
            out_fields.append("answer_player_ids")

    updated = 0
    for r in rows:
        excl_pid = normalize_entity_id(r.get("excluded_player_id"))
        label = (r.get("table_label") or "").strip()
        answers = json.loads(r.get("answers", "[]"))

        clubs = []
        req_nat = None
        min_mv = None
        min_goals = None

        m_cc = _AB_CLUB_CLUB_RE.match(label)
        m_nc = _AB_NAT_CLUB_RE.match(label)
        m_cv = _AB_CLUB_VALUE_RE.match(label)
        m_ng = _AB_NAT_GOALS_RE.match(label)

        if m_cc:
            clubs = [m_cc.group(1).strip(), m_cc.group(2).strip()]
        elif m_nc:
            dem = m_nc.group(1).strip()
            req_nat = resolver.demonym_map.get(normalize_search_text(dem), dem)
            clubs = [m_nc.group(2).strip()]
        elif m_cv:
            clubs = [m_cv.group(1).strip()]
            min_mv = int(m_cv.group(2)) * 1_000_000
        elif m_ng:
            dem = m_ng.group(1).strip()
            req_nat = resolver.demonym_map.get(normalize_search_text(dem), dem)
            min_goals = int(m_ng.group(2))

        pref_eids = None
        if clubs and all(c in resolver.club_to_entities for c in clubs):
            inter = set(resolver.club_to_entities[clubs[0]])
            for c in clubs[1:]:
                inter &= resolver.club_to_entities[c]
            pref_eids = inter

        answer_pids = []
        used = {excl_pid} if excl_pid is not None else set()
        for ans in answers:
            apid = resolver.resolve(
                ans,
                clubs=clubs,
                nationality=req_nat,
                min_market_value=min_mv,
                min_goals=min_goals,
                exclude_ids=used,
                preferred_entity_ids=pref_eids,
                prefer_legend=True,
            )
            used.add(apid)
            answer_pids.append(apid)

        r["answer_player_ids"] = json.dumps(answer_pids, ensure_ascii=False)
        updated += 1

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=out_fields)
        writer.writeheader()
        writer.writerows(rows)

    return updated


def backfill_this_and_that_csv_player_ids(
    csv_path,
    *,
    resolver=None,
    root_dir=ROOT_DIR,
):
    """Backfill valid_player_ids and answer_details[].player_id into daily_this_and_that_games.csv."""
    if resolver is None:
        resolver = PlayerIdResolver(root_dir=root_dir)

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        orig_fields = list(reader.fieldnames or [])
        rows = list(reader)

    if not rows:
        return 0

    out_fields = list(orig_fields)
    if "valid_player_ids" not in out_fields:
        if "answer_names" in out_fields:
            out_fields.insert(out_fields.index("answer_names") + 1, "valid_player_ids")
        else:
            out_fields.append("valid_player_ids")

    updated = 0
    for r in rows:
        st_a = (r.get("statement_a") or "").strip()
        st_b = (r.get("statement_b") or "").strip()
        answer_names = json.loads(r.get("answer_names", "[]"))
        answer_details = json.loads(r.get("answer_details", "[]"))

        clubs = []
        req_nat = None
        honour_pids = None

        for st in (st_a, st_b):
            mc = _TAT_PLAYED_FOR_RE.match(st)
            mn = _TAT_NATION_RE.match(st)
            if mc:
                clubs.append(mc.group(1).strip())
            elif mn:
                req_nat = normalize_nationality(mn.group(1).strip())
            elif st in resolver.honour_stmt_to_pids:
                honour_pids = resolver.honour_stmt_to_pids[st]

        pref_eids = None
        if clubs and all(c in resolver.club_to_entities for c in clubs):
            inter = set(resolver.club_to_entities[clubs[0]])
            for c in clubs[1:]:
                inter &= resolver.club_to_entities[c]
            pref_eids = inter

        details_by_norm = {}
        for d in answer_details:
            if isinstance(d, dict) and d.get("name"):
                details_by_norm[normalize_search_text(d["name"])] = d

        valid_pids = []
        used = set()
        for idx, ans in enumerate(answer_names):
            detail = (
                answer_details[idx]
                if idx < len(answer_details)
                and isinstance(answer_details[idx], dict)
                and normalize_search_text(answer_details[idx].get("name", ""))
                == normalize_search_text(ans)
                else details_by_norm.get(normalize_search_text(ans), {})
            )
            d_nat = req_nat or (detail.get("nationality") or "").strip()
            d_pos = (detail.get("position") or "").strip()
            pid = resolver.resolve(
                ans,
                clubs=clubs,
                nationality=d_nat,
                position=d_pos,
                honour_pids=honour_pids,
                exclude_ids=used,
                preferred_entity_ids=pref_eids,
                prefer_legend=True,
            )
            used.add(pid)
            valid_pids.append(pid)
            if isinstance(detail, dict) and detail:
                detail["player_id"] = pid

        # Ensure every answer_details record carries player_id
        for d in answer_details:
            if isinstance(d, dict) and d.get("player_id") is None and d.get("name"):
                d["player_id"] = resolver.resolve(
                    d["name"],
                    clubs=clubs,
                    nationality=req_nat or (d.get("nationality") or "").strip(),
                    position=(d.get("position") or "").strip(),
                    honour_pids=honour_pids,
                    preferred_entity_ids=pref_eids,
                    prefer_legend=True,
                )

        r["valid_player_ids"] = json.dumps(valid_pids, ensure_ascii=False)
        r["answer_details"] = json.dumps(answer_details, ensure_ascii=False)
        updated += 1

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=out_fields)
        writer.writeheader()
        writer.writerows(rows)

    return updated


def backfill_all_daily_csvs(root_dir=ROOT_DIR):
    """Run deterministic player_id backfill across all five daily CSVs."""
    resolver = PlayerIdResolver(root_dir=root_dir)
    results = {}
    results["daily_transfer_games.csv"] = backfill_transfer_csv_player_ids(
        os.path.join(root_dir, "daily_transfer_games.csv"),
        mode="club",
        resolver=resolver,
        root_dir=root_dir,
    )
    results["daily_nationality_transfer_games.csv"] = backfill_transfer_csv_player_ids(
        os.path.join(root_dir, "daily_nationality_transfer_games.csv"),
        mode="nationality",
        resolver=resolver,
        root_dir=root_dir,
    )
    results["daily_player_chain_games.csv"] = backfill_player_chain_csv_player_ids(
        os.path.join(root_dir, "daily_player_chain_games.csv"),
        resolver=resolver,
        root_dir=root_dir,
    )
    results["daily_anyone_but_games.csv"] = backfill_anyone_but_csv_player_ids(
        os.path.join(root_dir, "daily_anyone_but_games.csv"),
        resolver=resolver,
        root_dir=root_dir,
    )
    results["daily_this_and_that_games.csv"] = backfill_this_and_that_csv_player_ids(
        os.path.join(root_dir, "daily_this_and_that_games.csv"),
        resolver=resolver,
        root_dir=root_dir,
    )
    return results


if __name__ == "__main__":
    summary = backfill_all_daily_csvs(ROOT_DIR)
    for fname, count in summary.items():
        print(f"Backfilled {fname}: {count} rows updated")

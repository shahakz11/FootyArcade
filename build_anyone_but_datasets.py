#!/usr/bin/env python3
"""
build_anyone_but_datasets.py — Generate & enrich daily Anyone But puzzles for Playmaker.

Each puzzle features an iconic EXCLUDED PLAYER and 3 tables of criteria.
Players must guess anyone who fits each criterion — EXCEPT the excluded player.

Output: daily_anyone_but_games.csv  (3 rows per game_day, 180 game_days)

Criterion types:
  nat_club   – "{Nationality adj.} who played for {club}"
  club_club  – "Played for BOTH {club_a} & {club_b}"
  club_value – "Played for {club} (peak market value ≥ €{n}M)"
  nat_goals  – "{Nationality adj.} with {n}+ career goals"

Holistic architecture:
  - Uses .player_career_db.pkl (Davidcariboo + Salimt + historical_careers.json + manual legends)
  - Answers are strictly whitelisted against all_players.json (ensuring UI autocomplete parity)
  - NO peak market value floor for answer player eligibility
  - Merges historical career goals from Davidcariboo and Salimt
"""

import os
import sys
import json
import csv
import re
import random
import itertools
from collections import defaultdict

try:
    import pandas as pd
except ImportError:
    pd = None

# Flush prints immediately
sys.stdout.reconfigure(line_buffering=True)

# Reuse the canonical club-name normaliser & db builder from build_player_chain_datasets
ROOT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT_DIR)
from build_player_chain_datasets import clean_club_name, build_player_career_database
from scripts.dataset_source_loader import (
    load_tracked_csv_peak_market_values,
    resolve_football_datasets_archive_dir,
    resolve_player_scores_archive_dir,
)
from scripts.alias_utils import (
    get_canonical_player_resolver,
    normalize_entity_id,
    normalize_search_text,
)
from scripts.csv_prefix_utils import read_existing_csv_prefix
from scripts.name_normalization import normalize_player_name
from scripts.nationality_utils import (
    normalize_nationality,
    get_demonym,
    get_nation_from_demonym,
    is_known_nationality,
)
from scripts.player_catalog_cache import (
    load_canonical_player_indexes,
    load_json_cached,
    load_merged_career_db_cached,
    merge_career_db_with_shared_club_index,
)


# ── Tuning constants ─────────────────────────────────────────────────────

SEED = 42
TARGET_PUZZLES = 360
MIN_ANSWERS = 3  # per column
MAX_ANSWERS = 25  # per column (matches tests/test_anyone_but_dataset.py)
MIN_TOTAL_UNIQUE = 8  # across all 3 columns
MAX_TOTAL_UNIQUE = 50
MIN_EXCLUDED_VAL = 30_000_000  # excluded player peak value floor
MIN_MAJOR_CLUBS = 2  # excluded player must have ≥2 major clubs

VALUE_THRESHOLDS = [30_000_000, 50_000_000, 80_000_000, 90_000_000, 100_000_000]
GOAL_THRESHOLDS = [30, 50, 75, 100, 150, 200, 250, 300]

_INVISIBLE_MARKS_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\ufeff]")


def _clean_display_name(name):
    """Strips invisible Unicode control/directionality marks from display names."""
    if not name or not isinstance(name, str):
        return ""
    return _INVISIBLE_MARKS_RE.sub("", name).strip()


# ── Nationality demonyms (delegated to shared data/nationality_taxonomy.json) ──
# Legacy compatibility alias: historical legend goal counts now live in
# data/historical_career_goals.json (keyed by canonical player_id).
HISTORICAL_LEGEND_GOALS = {}


# ── Major clubs (canonical names matching club_to_entities) ──────────────

RAW_MAJOR_CLUBS = {
    # England
    "Arsenal",
    "Aston Villa",
    "Chelsea",
    "Everton",
    "Leeds United",
    "Leicester City",
    "Liverpool",
    "Manchester City",
    "Manchester United",
    "Newcastle United",
    "Southampton",
    "Tottenham Hotspur",
    "West Ham United",
    # Spain
    "Atletico Madrid",
    "Barcelona",
    "Real Betis",
    "Real Madrid",
    "Real Sociedad",
    "Sevilla",
    "Valencia",
    "Villarreal",
    "Athletic Bilbao",
    # Germany
    "Bayer Leverkusen",
    "Bayern Munich",
    "Borussia Dortmund",
    "RB Leipzig",
    "Schalke",
    "VfL Wolfsburg",
    "Eintracht Frankfurt",
    # Italy
    "AC Milan",
    "Fiorentina",
    "Roma",
    "Atalanta",
    "Inter",
    "Juventus",
    "Lazio",
    "Napoli",
    # France
    "Monaco",
    "Lille",
    "Lyon",
    "Marseille",
    "Paris Saint-Germain",
    # Portugal / Netherlands / Belgium
    "Ajax",
    "Anderlecht",
    "Benfica",
    "Club Brugge",
    "Porto",
    "Feyenoord",
    "PSV Eindhoven",
    "Sporting CP",
    # Other Europe
    "Besiktas",
    "Celtic",
    "Dynamo Kyiv",
    "Fenerbahce",
    "Galatasaray",
    "Rangers",
    "Red Bull Salzburg",
    "Shakhtar Donetsk",
    "Zenit St. Petersburg",
    # South America
    "Boca Juniors",
    "Corinthians",
    "Flamengo",
    "Gremio",
    "Internacional",
    "Palmeiras",
    "River Plate",
    "Santos FC",
    "Sao Paulo FC",
    # Rest of world
    "Al-Hilal",
    "Al-Nassr",
    "Inter Miami",
    "LA Galaxy",
}

MAJOR_CLUBS = {clean_club_name(c) or c for c in RAW_MAJOR_CLUBS}


# ── Data loading ─────────────────────────────────────────────────────────


def load_career_database():
    """Load unified career database (.player_career_db.pkl) enriched with shared three-source + post-cutoff clubs."""
    cache_path = os.path.join(ROOT_DIR, ".player_career_db.pkl")
    if os.path.exists(cache_path):
        data = load_merged_career_db_cached(base_dir=ROOT_DIR, pkl_path=cache_path)
        print(f"Loaded career database from {cache_path}")
        return data
    print("Building career database via build_player_career_database()...")
    return merge_career_db_with_shared_club_index(build_player_career_database(), base_dir=ROOT_DIR)


def load_player_whitelist_with_lookups(whitelist_file=None):
    """Load all_players.json and return (players_by_name, by_id, by_norm_name_nat)."""
    if whitelist_file is None:
        whitelist_file = os.path.join(ROOT_DIR, "all_players.json")
    players, by_id, by_norm_name_nat = load_canonical_player_indexes(path=whitelist_file)[
        "anyone_but"
    ]
    print(f"Loaded {len(players)} players ({len(by_id)} IDs) from {whitelist_file}")
    return players, by_id, by_norm_name_nat


def load_player_whitelist(whitelist_file=None):
    """Load all_players.json whitelist mapping canonical name -> dict."""
    players, _, _ = load_player_whitelist_with_lookups(whitelist_file)
    return players


def load_dc_market_values(whitelist=None, by_id=None):
    """Augment with Transfermarkt peak values from frozen archive keyed strictly by player_id."""
    dc_path = resolve_player_scores_archive_dir(default_version="679")

    p_file = os.path.join(dc_path, "players.csv")
    if pd is None or not os.path.exists(p_file):
        return {}

    df = pd.read_csv(p_file, usecols=["player_id", "highest_market_value_in_eur"], low_memory=False)
    dc_mv = {}
    for r in df.itertuples(index=False):
        if pd.isna(r.player_id) or pd.isna(r.highest_market_value_in_eur):
            continue
        pid = normalize_entity_id(r.player_id)
        if pid is None:
            continue
        pid_key = str(pid)
        if by_id is not None and pid_key not in by_id:
            continue
        val = float(r.highest_market_value_in_eur)
        dc_mv[pid_key] = max(dc_mv.get(pid_key, 0.0), val)
    return dc_mv


def load_stats_market_values(by_id=None, stats_path=None):
    """Load verified Transfermarkt peak market values from data/player_career_stats_summary.json keyed strictly by player_id."""
    if stats_path is None:
        stats_path = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
    if not os.path.exists(stats_path):
        return {}
    try:
        payload = load_json_cached(stats_path)
    except Exception:
        return {}
    profiles = payload.get("profiles") if isinstance(payload, dict) else None
    if not isinstance(profiles, dict):
        return {}
    stats_mv = {}
    for pid_str, prof in profiles.items():
        if not isinstance(prof, dict):
            continue
        pid = normalize_entity_id(prof.get("player_id", pid_str))
        if pid is None:
            continue
        pid_key = str(pid)
        if by_id is not None and pid_key not in by_id:
            continue
        raw_pmv = prof.get("peak_market_value")
        if raw_pmv is None:
            continue
        try:
            val = float(raw_pmv)
        except (TypeError, ValueError):
            continue
        if val > 0.0:
            stats_mv[pid_key] = max(stats_mv.get(pid_key, 0.0), val)
    return stats_mv


def _resolve_whitelisted_player(pid, raw_name, raw_nat, whitelist, by_id, by_norm_name_nat):
    """
    Resolve a player record to a whitelisted (player_id_key, canonical_name, canon_nat)
    strictly preserving player_id and nationality alignment (never crossing homonyms).
    """
    canon_nat = normalize_nationality(raw_nat) if raw_nat else ""
    norm_pid = normalize_entity_id(pid)

    if norm_pid is not None and by_id:
        rec = by_id.get(str(norm_pid))
        if rec:
            rec_nat = rec.get("nationality", "")
            if not canon_nat or not rec_nat or rec_nat == canon_nat:
                return str(norm_pid), rec["name"], (rec_nat or canon_nat)
            # If the ID exists in all_players.json with an authoritative nationality, trust its ID metadata
            return str(norm_pid), rec["name"], rec_nat

    clean_name = _clean_display_name(re.sub(r"\s*\(\d+\)$", "", str(raw_name or "")))
    norm_name = normalize_search_text(clean_name)
    if norm_name and canon_nat and by_norm_name_nat:
        rec = by_norm_name_nat.get((norm_name, canon_nat))
        if rec:
            rec_pid = rec.get("player_id")
            pid_key = str(rec_pid) if rec_pid is not None else f"name:{norm_name}:{canon_nat}"
            return pid_key, rec["name"], rec["nationality"]

    if clean_name in whitelist:
        rec = whitelist[clean_name]
        rec_nat = rec.get("nationality", "")
        if canon_nat and rec_nat and rec_nat != canon_nat:
            return None
        rec_pid = rec.get("player_id")
        pid_key = (
            str(rec_pid)
            if rec_pid is not None
            else (str(norm_pid) if norm_pid is not None else f"name:{norm_name}:{rec_nat}")
        )
        return pid_key, rec["name"], (rec_nat or canon_nat)

    return None


def _record_id_goals(id_goals, pid_key, name, nat, goals):
    """Record career goals keyed strictly by canonical player_id (never aggregating across raw names)."""
    g = int(goals or 0)
    if g <= 0 or not pid_key or not name or not nat:
        return
    existing = id_goals.get(pid_key)
    if existing is None:
        id_goals[pid_key] = {
            "player_id": pid_key,
            "name": name,
            "nationality": nat,
            "goals": g,
        }
    elif existing["nationality"] == nat:
        if g > existing["goals"]:
            existing["goals"] = g


def load_career_goals(whitelist, by_id=None, by_norm_name_nat=None):
    """
    Aggregate career goals strictly by canonical Transfermarkt player_id across
    Davidcariboo, Salimt, data/player_career_stats_summary.json, and verified
    historical legends. Returns dict[str, dict] keyed by canonical player_id.
    """
    if by_id is None or by_norm_name_nat is None:
        by_id = {}
        by_norm_name_nat = {}
        for name, rec in whitelist.items():
            pid = normalize_entity_id(rec.get("player_id"))
            nat = normalize_nationality(rec.get("nationality", ""))
            if pid is not None:
                by_id[str(pid)] = rec
            norm_name = normalize_search_text(name)
            if norm_name and nat:
                by_norm_name_nat[(norm_name, nat)] = rec

    id_goals = {}

    # 1. Frozen player-scores archive appearances (keyed by player_id + country_of_citizenship)
    dc_path = resolve_player_scores_archive_dir(default_version="679")
    if pd is not None and os.path.exists(dc_path):
        p_file = os.path.join(dc_path, "players.csv")
        app_file = os.path.join(dc_path, "appearances.csv")
        if os.path.exists(p_file) and os.path.exists(app_file):
            df_p = pd.read_csv(
                p_file,
                usecols=lambda c: c in {"player_id", "name", "country_of_citizenship"},
                low_memory=False,
            )
            dc_meta = {}
            for r in df_p.itertuples(index=False):
                pid = normalize_entity_id(getattr(r, "player_id", None))
                if pid is None:
                    continue
                raw_name = getattr(r, "name", "")
                raw_nat = getattr(r, "country_of_citizenship", "")
                if pd.isna(raw_name):
                    raw_name = ""
                if pd.isna(raw_nat):
                    raw_nat = ""
                dc_meta[pid] = (str(raw_name), str(raw_nat))

            df_app = pd.read_csv(app_file, usecols=["player_id", "goals"], low_memory=False)
            dc_sum = df_app.groupby("player_id")["goals"].sum().to_dict()
            for raw_pid, g in dc_sum.items():
                pid = normalize_entity_id(raw_pid)
                if pid is None or pid not in dc_meta:
                    continue
                raw_name, raw_nat = dc_meta[pid]
                resolved = _resolve_whitelisted_player(
                    pid, raw_name, raw_nat, whitelist, by_id, by_norm_name_nat
                )
                if resolved:
                    pid_key, canon_name, canon_nat = resolved
                    _record_id_goals(id_goals, pid_key, canon_name, canon_nat, int(g))

    # 2. Frozen football-datasets archive performances (keyed by player_id + citizenship)
    salimt_path = resolve_football_datasets_archive_dir(default_version="2")
    if pd is not None and os.path.exists(salimt_path):
        prof_file = os.path.join(salimt_path, "player_profiles", "player_profiles.csv")
        perf_file = os.path.join(salimt_path, "player_performances", "player_performances.csv")
        if os.path.exists(prof_file) and os.path.exists(perf_file):
            df_prof = pd.read_csv(
                prof_file,
                usecols=lambda c: (
                    c in {"player_id", "player_name", "citizenship", "country_of_citizenship"}
                ),
                low_memory=False,
            )
            s_meta = {}
            for r in df_prof.itertuples(index=False):
                pid = normalize_entity_id(getattr(r, "player_id", None))
                if pid is None:
                    continue
                raw_name = getattr(r, "player_name", "")
                raw_nat = getattr(r, "citizenship", getattr(r, "country_of_citizenship", ""))
                if pd.isna(raw_name):
                    raw_name = ""
                if pd.isna(raw_nat):
                    raw_nat = ""
                s_meta[pid] = (str(raw_name), str(raw_nat))

            df_perf = pd.read_csv(perf_file, usecols=["player_id", "goals"], low_memory=False)
            s_sum = df_perf.groupby("player_id")["goals"].sum().to_dict()
            for raw_pid, g in s_sum.items():
                pid = normalize_entity_id(raw_pid)
                if pid is None or pid not in s_meta:
                    continue
                raw_name, raw_nat = s_meta[pid]
                resolved = _resolve_whitelisted_player(
                    pid, raw_name, raw_nat, whitelist, by_id, by_norm_name_nat
                )
                if resolved:
                    pid_key, canon_name, canon_nat = resolved
                    _record_id_goals(id_goals, pid_key, canon_name, canon_nat, int(g))

    # 3. Local tracked career stats summary (keyed by canonical Transfermarkt player_id)
    stats_summary_path = os.path.join(ROOT_DIR, "data", "player_career_stats_summary.json")
    if os.path.exists(stats_summary_path):
        profiles = load_json_cached(stats_summary_path).get("profiles", {})
        for pid_str, prof in profiles.items():
            raw_pid = prof.get("player_id", pid_str)
            raw_name = prof.get("name", "").strip()
            raw_nat = prof.get("nationality", "")
            club_g = int(prof.get("club", {}).get("goals", 0) or 0)
            total_g = int(prof.get("overall", {}).get("total_goals", 0) or 0)
            g = max(club_g, total_g)
            if g <= 0:
                continue
            resolved = _resolve_whitelisted_player(
                raw_pid, raw_name, raw_nat, whitelist, by_id, by_norm_name_nat
            )
            if resolved:
                pid_key, canon_name, canon_nat = resolved
                _record_id_goals(id_goals, pid_key, canon_name, canon_nat, g)

    # 4. Verified historical career-goals registry (keyed by canonical player_id)
    hist_goals_path = os.path.join(ROOT_DIR, "data", "historical_career_goals.json")
    if os.path.exists(hist_goals_path):
        hist_players = load_json_cached(hist_goals_path).get("players", {})
        if isinstance(hist_players, dict):
            for pid_str, rec in hist_players.items():
                if not isinstance(rec, dict):
                    continue
                raw_pid = rec.get("player_id", pid_str)
                raw_name = (rec.get("name") or "").strip()
                raw_nat = rec.get("nationality", "")
                g = int(rec.get("career_goals", 0) or 0)
                if g <= 0:
                    continue
                resolved = _resolve_whitelisted_player(
                    raw_pid, raw_name, raw_nat, whitelist, by_id, by_norm_name_nat
                )
                if resolved:
                    pid_key, canon_name, canon_nat = resolved
                    _record_id_goals(id_goals, pid_key, canon_name, canon_nat, g)

    # 5. Legacy compatibility hook if callers inject entries into HISTORICAL_LEGEND_GOALS
    for lname, meta in HISTORICAL_LEGEND_GOALS.items():
        if isinstance(meta, dict):
            lg = int(meta.get("goals", 0) or 0)
            lnat = meta.get("nationality", "")
        else:
            lg = int(meta or 0)
            lnat = whitelist.get(lname, {}).get("nationality", "")
        resolved = _resolve_whitelisted_player(
            None, lname, lnat, whitelist, by_id, by_norm_name_nat
        )
        if resolved:
            pid_key, canon_name, canon_nat = resolved
            _record_id_goals(id_goals, pid_key, canon_name, canon_nat, lg)

    print(f"Aggregated ID-keyed career goals for {len(id_goals)} player IDs")
    return id_goals


def get_player_goals_by_identity(
    name, nationality, player_goals, by_norm_name_nat=None, player_id=None
):
    """Look up verified career goals for a specific player_id or (name, nationality) without homonym leakage."""
    if not player_goals:
        return 0
    # Backward compatibility if a raw {name: int} dict is passed
    sample_val = next(iter(player_goals.values()), None)
    if isinstance(sample_val, (int, float)):
        return int(player_goals.get(name, 0) or 0) if name else 0

    canon_nat = normalize_nationality(nationality) if nationality else ""
    if player_id is not None:
        norm_pid = normalize_entity_id(player_id)
        if norm_pid is not None:
            grec = player_goals.get(str(norm_pid))
            if grec is None:
                return 0
            if canon_nat and grec.get("nationality") and grec.get("nationality") != canon_nat:
                return 0
            return int(grec.get("goals", 0) or 0)

    if not name:
        return 0
    norm_name = normalize_search_text(name)

    if by_norm_name_nat and norm_name and canon_nat:
        rec = by_norm_name_nat.get((norm_name, canon_nat))
        if rec and rec.get("player_id") is not None:
            grec = player_goals.get(str(rec["player_id"]))
            if grec and grec.get("nationality") == canon_nat:
                return int(grec.get("goals", 0) or 0)

    best = 0
    for grec in player_goals.values():
        if normalize_search_text(grec.get("name", "")) == norm_name:
            if not canon_nat or grec.get("nationality") == canon_nat:
                best = max(best, int(grec.get("goals", 0) or 0))
    return best


# ── Fast Inverted Indexes ────────────────────────────────────────────────


class PlayerIndex:
    def __init__(
        self,
        players,
        p_clubs,
        club_to_entities,
        entity_name,
        entity_clubs,
        player_goals,
        dc_market_values=None,
        by_id=None,
        by_norm_name_nat=None,
        stats_market_values=None,
        tracked_csv_market_values=None,
    ):
        self.players = players
        self.p_clubs = p_clubs
        self.club_to_entities = club_to_entities
        self.entity_name = entity_name
        self.entity_clubs = entity_clubs
        self.player_goals = player_goals
        self.dc_mv = dc_market_values or {}
        self.stats_mv = stats_market_values or {}
        self.tracked_csv_mv = tracked_csv_market_values or {}
        self.by_id = by_id or {}
        self.by_norm_name_nat = by_norm_name_nat or {}

        if not self.by_id:
            for name, rec in players.items():
                pid = normalize_entity_id(rec.get("player_id"))
                if pid is not None:
                    self.by_id[str(pid)] = rec
        if not self.by_norm_name_nat:
            for name, rec in players.items():
                nat = normalize_nationality(rec.get("nationality", ""))
                nk = normalize_search_text(name)
                if nk and nat:
                    self.by_norm_name_nat[(nk, nat)] = rec

        # Eligible answers: all players in whitelist (NO peak market value floor!)
        self.eligible_answers = set(players.keys())

        # club -> set of whitelisted entity_ids (strictly ID-verified when by_id is available)
        self.club_entities = defaultdict(set)
        for club, eids in club_to_entities.items():
            for eid in eids:
                if self.by_id:
                    if str(eid) in self.by_id:
                        self.club_entities[club].add(eid)
                else:
                    pname = _clean_display_name(entity_name.get(eid, ""))
                    if pname and pname in self.eligible_answers:
                        self.club_entities[club].add(eid)

        # nationality -> set of player names (canonicalized)
        self.nat_players = defaultdict(set)
        for name, m in players.items():
            nat = normalize_nationality(m.get("nationality", ""))
            if nat:
                self.nat_players[nat].add(name)

        # Load verified historical_careers.json crosswalk player_ids for deterministic legend binding
        self.legend_crosswalk_pids = {}
        hist_path = os.path.join(
            os.path.dirname(os.path.abspath(__file__)), "historical_careers.json"
        )
        if os.path.exists(hist_path):
            try:
                for hname, hdata in load_json_cached(hist_path).items():
                    hpid = normalize_entity_id(hdata.get("player_id"))
                    if hpid is not None:
                        self.legend_crosswalk_pids[normalize_search_text(hname)] = hpid
            except Exception:
                pass

        self.resolver = get_canonical_player_resolver(root_dir=ROOT_DIR)

        # Single-entity lookup: entity_id -> clubs, and canonical name -> single best entity_id
        self.name_to_eids = defaultdict(list)
        for eid, raw_n in entity_name.items():
            cn = self.resolver.resolve_name(player_id=eid, name=_clean_display_name(raw_n))
            if cn:
                self.name_to_eids[normalize_search_text(cn)].append(eid)

        # (club, thresh) -> set of (player_id, canonical_name) evaluated strictly per entity_id
        self.club_thresh_players = defaultdict(set)
        for club, eids in self.club_entities.items():
            for t in VALUE_THRESHOLDS:
                matched = set()
                for eid in eids:
                    rec = self.by_id.get(str(eid))
                    if rec is None:
                        continue
                    pid = normalize_entity_id(rec.get("player_id", eid))
                    raw_ename = _clean_display_name(rec["name"])
                    ename = self.resolver.resolve_name(player_id=pid, name=raw_ename)
                    if not ename:
                        continue
                    if self.get_player_peak_value(ename, player_id=pid) >= t:
                        matched.add((pid, ename))
                self.club_thresh_players[(club, t)] = matched

        # (nat, thresh) -> set of (player_id, canonical_name), indexed strictly from canonical player_id goal records
        self.nat_goals_players = defaultdict(set)
        self._id_goals_by_nat = defaultdict(list)
        sample_val = next(iter(player_goals.values()), None) if player_goals else None
        if isinstance(sample_val, dict):
            for rec_pid, rec in player_goals.items():
                nat = normalize_nationality(rec.get("nationality", ""))
                pid = normalize_entity_id(rec.get("player_id", rec_pid))
                if self.by_id and (pid is None or str(pid) not in self.by_id):
                    continue
                if self.by_id and pid is not None:
                    cat_nat = normalize_nationality(self.by_id[str(pid)].get("nationality", ""))
                    if cat_nat and nat and cat_nat != nat:
                        continue
                raw_name = _clean_display_name(rec.get("name", ""))
                name = self.resolver.resolve_name(
                    player_id=pid,
                    name=raw_name,
                    nationality=nat,
                )
                goals = int(rec.get("goals", 0) or 0)
                if not nat or not name or goals <= 0:
                    continue
                self._id_goals_by_nat[nat].append((pid, name, goals))
                for t in GOAL_THRESHOLDS:
                    if goals >= t:
                        self.nat_goals_players[(nat, t)].add((pid, name))
        else:
            for nat, names in self.nat_players.items():
                for name in names:
                    goals = int(self.player_goals.get(name, 0) or 0)
                    pid = self.resolve_canonical_entity_id(name)
                    if goals > 0:
                        self._id_goals_by_nat[nat].append((pid, name, goals))
                    for t in GOAL_THRESHOLDS:
                        if goals >= t:
                            self.nat_goals_players[(nat, t)].add((pid, name))

    def get_player_peak_value(self, name=None, player_id=None):
        """Returns verified peak market value / tracked-CSV valuation floor in EUR keyed strictly by player_id.
        Never falls back to catalog MarketValue / autocomplete_weight fame floors; returns 0.0 for unprofiled players."""
        pid = normalize_entity_id(player_id)
        if pid is None and name:
            pid = self.resolve_canonical_entity_id(name)
        if pid is None:
            return 0.0
        pid_key = str(pid)
        stats_val = float(self.stats_mv.get(pid_key, 0.0) or 0.0)
        if stats_val > 0.0:
            return stats_val
        dc_val = float(self.dc_mv.get(pid_key, 0.0) or 0.0)
        cat_pmv = float(self.by_id.get(pid_key, {}).get("peak_market_value") or 0.0)
        csv_val = float(self.tracked_csv_mv.get(pid_key, 0.0) or 0.0)
        return max(dc_val, cat_pmv, csv_val)

    def get_player_prominence_weight(self, name=None, player_id=None):
        """Returns fame/prominence ranking weight for non-MV candidate ordering & tie-breaking."""
        pid = normalize_entity_id(player_id)
        if pid is None and name:
            pid = self.resolve_canonical_entity_id(name)
        peak_val = self.get_player_peak_value(name, player_id=pid)
        if pid is None:
            return peak_val
        pid_key = str(pid)
        cat_weight = float(self.by_id.get(pid_key, {}).get("market_value", 0.0) or 0.0)
        return max(peak_val, cat_weight)

    def resolve_canonical_entity_id(self, name, existing_pid=None):
        """Resolve a player display name to its single canonical entity_id (prefers crosswalk & catalog ID)."""
        nk = normalize_search_text(name)
        if nk in self.legend_crosswalk_pids:
            return self.legend_crosswalk_pids[nk]
        rec = self.players.get(name)
        if rec and rec.get("player_id") is not None:
            return normalize_entity_id(rec["player_id"])
        if existing_pid is not None:
            norm_ex = normalize_entity_id(existing_pid)
            if norm_ex is not None and str(norm_ex) in self.by_id:
                return norm_ex
        eids = self.name_to_eids.get(nk, [])
        if eids:
            return max(eids, key=lambda e: len(self.entity_clubs.get(e, set())))
        return normalize_entity_id(existing_pid)

    def get_entity_clubs(self, name, existing_pid=None):
        """Return the club set for a SINGLE canonical entity_id (never a homonym union)."""
        eid = self.resolve_canonical_entity_id(name, existing_pid=existing_pid)
        raw = None
        if eid is not None:
            if eid in self.entity_clubs:
                raw = self.entity_clubs[eid]
            elif str(eid) in self.entity_clubs:
                raw = self.entity_clubs[str(eid)]
        if raw is None:
            raw = self.p_clubs.get(name, set())
        out = set()
        for c in raw:
            if not c:
                continue
            out.add(c)
            cleaned = clean_club_name(c)
            if cleaned:
                out.add(cleaned)
        return out

    def canonicalize_and_filter_answers(
        self, raw_answers, excluded_name, excluded_pid=None, nationality=None
    ):
        """Resolve answers by player_id/alias, exclude featured star by ID & alias group,
        and return parallel (answers, answer_player_ids) lists deduplicated by ID."""
        excl_pid = self.resolve_canonical_entity_id(excluded_name, existing_pid=excluded_pid)
        excl_norm = normalize_player_name(excluded_name)
        seen_keys = set()
        by_norm_name = {}
        for item in raw_answers:
            if isinstance(item, tuple) and len(item) == 2:
                raw_pid, raw_name = item
            else:
                raw_pid, raw_name = None, item
            clean_raw = _clean_display_name(raw_name)
            if not clean_raw and raw_pid is None:
                continue
            ans_pid = self.resolver.resolve_player_id(
                player_id=raw_pid, name=clean_raw, nationality=nationality
            )
            canon_name = self.resolver.resolve_name(
                player_id=ans_pid, name=clean_raw, nationality=nationality
            )
            if not canon_name:
                continue
            if normalize_player_name(canon_name) == excl_norm or self.resolver.is_same_player(
                pid_a=ans_pid, name_a=canon_name, pid_b=excl_pid, name_b=excluded_name
            ):
                continue
            ident_key = self.resolver.canonical_identity_key(
                player_id=ans_pid, name=canon_name, nationality=nationality
            )
            if ident_key in seen_keys:
                continue
            seen_keys.add(ident_key)
            norm_n = normalize_player_name(canon_name)
            rank = (
                self.get_player_prominence_weight(canon_name, player_id=ans_pid),
                1 if isinstance(ans_pid, int) else 0,
                -ans_pid if isinstance(ans_pid, int) else 0,
            )
            prev = by_norm_name.get(norm_n)
            if prev is None or rank > prev[0]:
                by_norm_name[norm_n] = (rank, canon_name, ans_pid)
        resolved_pairs = [(n, p) for _, n, p in by_norm_name.values()]
        resolved_pairs.sort(key=lambda pair: (pair[0], str(pair[1]) if pair[1] is not None else ""))
        return [n for n, _ in resolved_pairs], [p for _, p in resolved_pairs]

    def crit_nat_club(self, nat, club, xname, excluded_pid=None):
        canon_nat = normalize_nationality(nat)
        label = f"{get_demonym(canon_nat)} who played for {club}"
        eids = self.club_entities.get(club, set())
        raw_ans = []
        for e in eids:
            rec = self.by_id.get(str(e))
            if rec is None:
                continue
            if normalize_nationality(rec.get("nationality", "")) == canon_nat:
                raw_ans.append((rec.get("player_id", e), _clean_display_name(rec["name"])))
        answers, answer_pids = self.canonicalize_and_filter_answers(
            raw_ans, xname, excluded_pid=excluded_pid, nationality=canon_nat
        )
        return label, answers, answer_pids

    def crit_club_club(self, ca, cb, xname, excluded_pid=None):
        label = f"Played for BOTH {ca} & {cb}"
        both_eids = self.club_entities.get(ca, set()) & self.club_entities.get(cb, set())
        raw_ans = []
        for e in both_eids:
            rec = self.by_id.get(str(e))
            if rec is not None:
                raw_ans.append((rec.get("player_id", e), _clean_display_name(rec["name"])))
            else:
                raw_ans.append((e, _clean_display_name(self.entity_name.get(e, ""))))
        answers, answer_pids = self.canonicalize_and_filter_answers(
            raw_ans, xname, excluded_pid=excluded_pid
        )
        return label, answers, answer_pids

    def crit_club_value(self, club, thresh, xname, excluded_pid=None):
        label = f"Played for {club} (peak market value ≥ €{thresh // 1_000_000}M)"
        if (club, thresh) in self.club_thresh_players:
            raw_ans = list(self.club_thresh_players[(club, thresh)])
        else:
            raw_ans = []
            for eid in self.club_entities.get(club, set()):
                rec = self.by_id.get(str(eid))
                if rec is None:
                    continue
                pid = normalize_entity_id(rec.get("player_id", eid))
                ename = self.resolver.resolve_name(
                    player_id=pid, name=_clean_display_name(rec["name"])
                )
                if ename and self.get_player_peak_value(ename, player_id=pid) >= thresh:
                    raw_ans.append((pid, ename))
        answers, answer_pids = self.canonicalize_and_filter_answers(
            raw_ans, xname, excluded_pid=excluded_pid
        )
        return label, answers, answer_pids

    def crit_nat_goals(self, nat, thresh, xname, excluded_pid=None):
        canon_nat = normalize_nationality(nat)
        label = f"{get_demonym(canon_nat)} with {thresh}+ career goals"
        if (canon_nat, thresh) in self.nat_goals_players:
            candidates = list(self.nat_goals_players[(canon_nat, thresh)])
        else:
            candidates = [
                (pid, name)
                for pid, name, g in self._id_goals_by_nat.get(canon_nat, [])
                if g >= thresh
            ]
        answers, answer_pids = self.canonicalize_and_filter_answers(
            candidates, xname, excluded_pid=excluded_pid, nationality=canon_nat
        )
        return label, answers, answer_pids


# ── Puzzle generation ────────────────────────────────────────────────────


def _load_catalog_club_names():
    """Return canonical club names from all_clubs.json for non-major fallback criteria."""
    clubs_path = os.path.join(ROOT_DIR, "all_clubs.json")
    if not os.path.exists(clubs_path):
        return set()
    try:
        data = load_json_cached(clubs_path)
        return {
            c["name"].strip()
            for c in data
            if isinstance(c, dict) and isinstance(c.get("name"), str) and c["name"].strip()
        }
    except Exception:
        return set()


def _all_criteria(pname, players, pc, pg, index, excluded_pid=None, allow_non_major_fallback=False):
    """Generate every valid criterion (MIN_ANSWERS–MAX_ANSWERS) for an excluded player."""
    excl_pid = index.resolve_canonical_entity_id(pname, existing_pid=excluded_pid)
    m = (
        index.by_id.get(str(excl_pid))
        if excl_pid is not None and str(excl_pid) in index.by_id
        else players.get(pname)
    )
    if m is None:
        return []
    clubs = index.get_entity_clubs(pname, existing_pid=excl_pid)
    nat = m.get("nationality", "")
    majors = sorted(clubs & MAJOR_CLUBS)
    if allow_non_major_fallback:
        catalog_clubs = _load_catalog_club_names()
        extra = sorted(
            c
            for c in clubs
            if c not in MAJOR_CLUBS and c in catalog_clubs and c != nat and clean_club_name(c) == c
        )
        candidate_clubs = majors + extra
    else:
        candidate_clubs = majors
    out = []

    # 1. nat_club
    if nat:
        for club in candidate_clubs:
            lbl, ans, pids = index.crit_nat_club(nat, club, pname, excluded_pid=excl_pid)
            if MIN_ANSWERS <= len(ans) <= MAX_ANSWERS:
                out.append(("nat_club", lbl, ans, pids))

    # 2. club_club
    for i, ca in enumerate(candidate_clubs):
        for cb in candidate_clubs[i + 1 :]:
            lbl, ans, pids = index.crit_club_club(ca, cb, pname, excluded_pid=excl_pid)
            if MIN_ANSWERS <= len(ans) <= MAX_ANSWERS:
                out.append(("club_club", lbl, ans, pids))

    # 3. club_value
    for club in candidate_clubs:
        for t in VALUE_THRESHOLDS:
            if index.get_player_peak_value(pname, player_id=excl_pid) >= t:
                lbl, ans, pids = index.crit_club_value(club, t, pname, excluded_pid=excl_pid)
                if MIN_ANSWERS <= len(ans) <= MAX_ANSWERS:
                    out.append(("club_value", lbl, ans, pids))

    # 4. nat_goals
    if nat:
        excl_goals = get_player_goals_by_identity(
            pname, nat, pg, index.by_norm_name_nat, player_id=excl_pid
        )
        for t in GOAL_THRESHOLDS:
            if excl_goals >= t:
                lbl, ans, pids = index.crit_nat_goals(nat, t, pname, excluded_pid=excl_pid)
                if MIN_ANSWERS <= len(ans) <= MAX_ANSWERS:
                    out.append(("nat_goals", lbl, ans, pids))

    return out


def _score_combo(c1, c2, c3):
    """Higher = better puzzle. Returns −999 for invalid combos."""
    t1, _, a1_list, _ = c1
    t2, _, a2_list, _ = c2
    t3, _, a3_list, _ = c3
    a1, a2, a3 = set(a1_list), set(a2_list), set(a3_list)

    union = a1 | a2 | a3
    total = len(union)
    if total < MIN_TOTAL_UNIQUE or total > MAX_TOTAL_UNIQUE:
        return -999

    # Reject near-identical columns (Jaccard > 0.7)
    for x, y in [(a1, a2), (a1, a3), (a2, a3)]:
        u = len(x | y)
        if u and len(x & y) / u > 0.7:
            return -999

    types = len({t1, t2, t3})
    score = types * 5
    sizes = sorted([len(a1), len(a2), len(a3)])
    score -= sizes[2] - sizes[0]
    xovers = sum(1 for p in union if sum(p in s for s in [a1, a2, a3]) >= 2)
    score += min(xovers, 4) * 2
    score += total

    return score


def best_puzzle_for(pname, players, pc, pg, index, excluded_pid=None):
    """Return the best (c1, c2, c3) tuple or None."""
    for allow_fallback in (False, True):
        crits = _all_criteria(
            pname,
            players,
            pc,
            pg,
            index,
            excluded_pid=excluded_pid,
            allow_non_major_fallback=allow_fallback,
        )
        if len(crits) < 3:
            continue

        combos = list(itertools.combinations(range(len(crits)), 3))
        if len(combos) > 400:
            random.Random(pname).shuffle(combos)
            combos = combos[:400]

        best, best_s = None, -999
        for i, j, k in combos:
            s = _score_combo(crits[i], crits[j], crits[k])
            if s > best_s:
                best_s, best = s, (crits[i], crits[j], crits[k])

        if best_s > -999:
            return best
    return None


# ── Tiered scheduling ────────────────────────────────────────────────────


def schedule(puzzles, rng):
    """Assign game_day 1–180 with weekly tier rotation."""
    t1 = [p for p in puzzles if p["val"] >= 90_000_000]
    t2 = [p for p in puzzles if 50_000_000 <= p["val"] < 90_000_000]
    t3 = [p for p in puzzles if p["val"] < 50_000_000]
    for tier in (t1, t2, t3):
        rng.shuffle(tier)
    print(f"  Tiers: T1(≥90M)={len(t1)}  T2(50-89M)={len(t2)}  T3(<50M)={len(t3)}")

    pattern = ["t1", "t2", "t3", "t2", "t1", "t3", "t2"]
    iters = {"t1": iter(t1), "t2": iter(t2), "t3": iter(t3)}

    out = []
    for day in range(1, TARGET_PUZZLES + 1):
        slot = pattern[(day - 1) % len(pattern)]
        p = next(iters[slot], None)
        if p is None:
            for fb in ("t2", "t3", "t1"):
                p = next(iters[fb], None)
                if p:
                    break
        if p is None:
            break
        p["game_day"] = day
        out.append(p)
    return out


# ── CSV writer ───────────────────────────────────────────────────────────

FIELDS = [
    "game_day",
    "excluded_player",
    "excluded_player_id",
    "table_number",
    "total_tables",
    "table_label",
    "answers",
    "answer_player_ids",
    "answer_count",
]


def write_csv(puzzles, path):
    needs_backfill = False
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for p in puzzles:
            for idx, tbl in enumerate(p["tables"], 1):
                answers = tbl["answers"]
                answer_pids = tbl.get("answer_player_ids")
                if not isinstance(answer_pids, list) or len(answer_pids) != len(answers):
                    needs_backfill = True
                    answer_pids = []
                w.writerow(
                    {
                        "game_day": p["game_day"],
                        "excluded_player": p["excluded_player"],
                        "excluded_player_id": p["excluded_player_id"],
                        "table_number": idx,
                        "total_tables": len(p["tables"]),
                        "table_label": tbl["label"],
                        "answers": json.dumps(answers, ensure_ascii=False),
                        "answer_player_ids": json.dumps(answer_pids, ensure_ascii=False),
                        "answer_count": len(answers),
                    }
                )
    if needs_backfill:
        from scripts.player_id_backfill import backfill_anyone_but_csv_player_ids

        backfill_anyone_but_csv_player_ids(path)


# ── Holistic Enrichment Engine ───────────────────────────────────────────


def _classify_label(lbl):
    if re.match(r"^Played for BOTH (.+?) & (.+)$", lbl):
        return "club_club"
    if re.match(r"^(.+?)\s+who played for\s+(.+)$", lbl):
        return "nat_club"
    if re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", lbl):
        return "nat_goals"
    if "peak market value" in lbl:
        return "club_value"
    return "other"


def _pick_bounded_replacement(excluded, other_tables, players, p_clubs, index, excluded_pid=None):
    """
    Deterministically select a naturally bounded nat_club, club_club, club_value, or nat_goals
    replacement criterion for `excluded` that satisfies all table and puzzle bounds.
    Returns (label, answers, answer_player_ids) or None.
    """
    excl_pid = index.resolve_canonical_entity_id(excluded, existing_pid=excluded_pid)
    m = (
        index.by_id.get(str(excl_pid))
        if excl_pid is not None and str(excl_pid) in index.by_id
        else players.get(excluded)
    )
    if m is None:
        return None
    existing_labels = {t["label"] for t in other_tables}
    existing_types = {_classify_label(t["label"]) for t in other_tables}
    other_sets = [set(t["answers"]) for t in other_tables]

    clubs = index.get_entity_clubs(excluded, existing_pid=excl_pid)
    nat = m.get("nationality", "")
    majors = sorted(clubs & MAJOR_CLUBS)

    candidates = []
    if nat:
        for club in majors:
            lbl, ans, pids = index.crit_nat_club(nat, club, excluded, excluded_pid=excl_pid)
            if MIN_ANSWERS <= len(ans) <= MAX_ANSWERS and lbl not in existing_labels:
                candidates.append(("nat_club", lbl, ans, pids))

    for i, ca in enumerate(majors):
        for cb in majors[i + 1 :]:
            lbl, ans, pids = index.crit_club_club(ca, cb, excluded, excluded_pid=excl_pid)
            if MIN_ANSWERS <= len(ans) <= MAX_ANSWERS and lbl not in existing_labels:
                candidates.append(("club_club", lbl, ans, pids))

    for club in majors:
        for t in VALUE_THRESHOLDS:
            if index.get_player_peak_value(excluded, player_id=excl_pid) >= t:
                lbl, ans, pids = index.crit_club_value(club, t, excluded, excluded_pid=excl_pid)
                if MIN_ANSWERS <= len(ans) <= MAX_ANSWERS and lbl not in existing_labels:
                    candidates.append(("club_value", lbl, ans, pids))

    if nat:
        excl_goals = get_player_goals_by_identity(
            excluded, nat, index.player_goals, index.by_norm_name_nat, player_id=excl_pid
        )
        for t in GOAL_THRESHOLDS:
            if excl_goals >= t:
                lbl, ans, pids = index.crit_nat_goals(nat, t, excluded, excluded_pid=excl_pid)
                if MIN_ANSWERS <= len(ans) <= MAX_ANSWERS and lbl not in existing_labels:
                    candidates.append(("nat_goals", lbl, ans, pids))

    has_unbounded_sibling = any(
        (not t.get("valid_for_excluded", True))
        or len(t["answers"]) < MIN_ANSWERS
        or len(t["answers"]) > MAX_ANSWERS
        for t in other_tables
    )
    best = None
    best_score = (-10_000, "")
    for ctype, lbl, ans, pids in candidates:
        ans_set = set(ans)
        if not has_unbounded_sibling:
            union_all = set(ans_set)
            for s in other_sets:
                union_all |= s
            total_unique = len(union_all)
            if total_unique < MIN_TOTAL_UNIQUE or total_unique > MAX_TOTAL_UNIQUE:
                continue

        max_jaccard = 0.0
        for s in other_sets:
            u = len(ans_set | s)
            if u:
                max_jaccard = max(max_jaccard, len(ans_set & s) / u)
        if max_jaccard > 0.7:
            continue

        type_bonus = 10 if ctype not in existing_types else 0
        # Prefer balanced table sizes around 8–14 answers
        size_score = 15 - abs(len(ans) - 10)
        score = (type_bonus + size_score, -max_jaccard, lbl)
        if best is None or score > best_score:
            best_score = score
            best = (lbl, ans, pids)

    return best


def _excluded_satisfies_label(lbl, excluded, excl_pid, index):
    """Return True iff excluded_player_id genuinely satisfies the parsed table rule."""
    if excl_pid is None:
        return True
    pid_key = str(excl_pid)
    rec = index.by_id.get(pid_key)
    excl_nat = normalize_nationality(rec.get("nationality", "")) if rec else ""
    excl_clubs = index.get_entity_clubs(excluded, existing_pid=excl_pid)

    m_cc = re.match(r"^Played for BOTH (.+?) & (.+)$", lbl)
    m_nc = re.match(r"^(.+?)\s+(?:players\s+)?who played for\s+(.+)$", lbl)
    m_ng = re.match(r"^(.+?)\s+(?:players\s+)?with\s+(\d+)\+\s*career goals$", lbl)
    m_cv = re.match(r"^Played for (.+?)\s*\(peak market value\s*[≥>=]+\s*€(\d+)M\)$", lbl)

    if m_ng:
        nat = get_nation_from_demonym(m_ng.group(1).strip())
        n = int(m_ng.group(2))
        if nat and excl_nat != nat:
            return False
        excl_goals = get_player_goals_by_identity(
            excluded,
            nat or excl_nat,
            index.player_goals,
            index.by_norm_name_nat,
            player_id=excl_pid,
        )
        return excl_goals >= n
    if m_nc:
        nat = get_nation_from_demonym(m_nc.group(1).strip())
        club = clean_club_name(m_nc.group(2).strip()) or m_nc.group(2).strip()
        if nat and excl_nat != nat:
            return False
        return club in excl_clubs
    if m_cc:
        ca = clean_club_name(m_cc.group(1).strip()) or m_cc.group(1).strip()
        cb = clean_club_name(m_cc.group(2).strip()) or m_cc.group(2).strip()
        return ca in excl_clubs and cb in excl_clubs
    if m_cv:
        club = clean_club_name(m_cv.group(1).strip()) or m_cv.group(1).strip()
        thresh = int(m_cv.group(2)) * 1_000_000
        if club not in excl_clubs:
            return False
        return index.get_player_peak_value(excluded, player_id=excl_pid) >= thresh
    return True


def enrich_dataset(csv_path="daily_anyone_but_games.csv"):
    """
    Enriches all 360 puzzles in daily_anyone_but_games.csv:
    - Uses canonical player_id career-goal, career-club, and peak market value lookups
    - Recomputes every nat_goals, nat_club, club_club, and club_value table cleanly by player_id
    - Naturally bounds any table outside [MIN_ANSWERS, MAX_ANSWERS] or puzzle outside
      [MIN_TOTAL_UNIQUE, MAX_TOTAL_UNIQUE]
    - Preserves all 360 scheduled game_day assignments and excluded_player values
    - Writes synchronized answers, answer_player_ids, and answer_count columns
    """
    if not os.path.exists(csv_path):
        print(f"Error: {csv_path} not found.")
        return False

    print(f"\n🔄 Running ID-keyed Anyone But enrichment on {csv_path}...")
    p_clubs, player_meta, club_to_entities, entity_name, entity_clubs = load_career_database()
    players, by_id, by_norm_name_nat = load_player_whitelist_with_lookups()
    dc_mv = load_dc_market_values(players, by_id=by_id)
    stats_mv = load_stats_market_values(by_id=by_id)
    tracked_csv_mv = load_tracked_csv_peak_market_values(root_dir=ROOT_DIR)
    player_goals = load_career_goals(players, by_id=by_id, by_norm_name_nat=by_norm_name_nat)
    index = PlayerIndex(
        players,
        p_clubs,
        club_to_entities,
        entity_name,
        entity_clubs,
        player_goals,
        dc_mv,
        by_id=by_id,
        by_norm_name_nat=by_norm_name_nat,
        stats_market_values=stats_mv,
        tracked_csv_market_values=tracked_csv_mv,
    )

    with open(csv_path, encoding="utf-8") as f:
        rows = list(csv.DictReader(f))

    # Group rows by game_day while preserving exact order
    day_order = []
    by_day = defaultdict(list)
    for r in rows:
        gday = r["game_day"]
        if gday not in by_day:
            day_order.append(gday)
        by_day[gday].append(r)

    updated_rows = []
    total_added = 0
    rebound_count = 0
    used_excluded_norm = {
        normalize_player_name(r.get("excluded_player", "")).lower()
        for r in rows
        if r.get("excluded_player")
    }
    replacement_cands = None

    for gday in day_order:
        day_rows = by_day[gday]
        processed = []

        for r in day_rows:
            lbl = r["table_label"]
            raw_excl_pid = r.get("excluded_player_id")
            excl_pid = index.resolve_canonical_entity_id(
                r["excluded_player"], existing_pid=raw_excl_pid
            )
            excluded = index.resolver.resolve_name(player_id=excl_pid, name=r["excluded_player"])
            r["excluded_player"] = excluded
            if excl_pid is not None:
                r["excluded_player_id"] = str(excl_pid)
            cur_ans = json.loads(r["answers"])
            cur_pids = json.loads(r.get("answer_player_ids") or "[]")

            m_cc = re.match(r"^Played for BOTH (.+?) & (.+)$", lbl)
            m_nc = re.match(r"^(.+?)\s+(?:players\s+)?who played for\s+(.+)$", lbl)
            m_ng = re.match(r"^(.+?)\s+(?:players\s+)?with\s+(\d+)\+\s*career goals$", lbl)
            m_cv = re.match(r"^Played for (.+?)\s*\(peak market value\s*[≥>=]+\s*€(\d+)M\)$", lbl)

            if m_ng:
                adj = m_ng.group(1).strip()
                n = int(m_ng.group(2))
                nat = get_nation_from_demonym(adj)
                if nat:
                    lbl, deduped, deduped_pids = index.crit_nat_goals(
                        nat, n, excluded, excluded_pid=excl_pid
                    )
                else:
                    deduped, deduped_pids = [], []
            elif m_nc:
                adj = m_nc.group(1).strip()
                club = clean_club_name(m_nc.group(2).strip()) or m_nc.group(2).strip()
                nat = get_nation_from_demonym(adj)
                if nat:
                    _, deduped, deduped_pids = index.crit_nat_club(
                        nat, club, excluded, excluded_pid=excl_pid
                    )
                else:
                    raw_pairs = (
                        list(zip(cur_pids, cur_ans))
                        if len(cur_pids) == len(cur_ans)
                        else list(cur_ans)
                    )
                    deduped, deduped_pids = index.canonicalize_and_filter_answers(
                        raw_pairs, excluded, excluded_pid=excl_pid
                    )
            elif m_cc:
                ca = clean_club_name(m_cc.group(1).strip()) or m_cc.group(1).strip()
                cb = clean_club_name(m_cc.group(2).strip()) or m_cc.group(2).strip()
                _, deduped, deduped_pids = index.crit_club_club(
                    ca, cb, excluded, excluded_pid=excl_pid
                )
            elif m_cv:
                club = clean_club_name(m_cv.group(1).strip()) or m_cv.group(1).strip()
                thresh = int(m_cv.group(2)) * 1_000_000
                _, deduped, deduped_pids = index.crit_club_value(
                    club, thresh, excluded, excluded_pid=excl_pid
                )
            else:
                raw_pairs = (
                    list(zip(cur_pids, cur_ans)) if len(cur_pids) == len(cur_ans) else list(cur_ans)
                )
                deduped, deduped_pids = index.canonicalize_and_filter_answers(
                    raw_pairs, excluded, excluded_pid=excl_pid
                )

            valid_for_excluded = _excluded_satisfies_label(lbl, excluded, excl_pid, index)
            processed.append(
                {
                    "row": r,
                    "orig_count": len(cur_ans),
                    "label": lbl,
                    "answers": deduped,
                    "answer_player_ids": deduped_pids,
                    "excl_pid": excl_pid,
                    "valid_for_excluded": valid_for_excluded,
                }
            )

        # Natural bounding & excluded-player criteria repair pass
        for idx, item in enumerate(processed):
            lbl = item["label"]
            answers = item["answers"]
            excluded = item["row"]["excluded_player"]
            excl_pid = item["excl_pid"]
            valid_for_excluded = item.get("valid_for_excluded", True)

            if valid_for_excluded and MIN_ANSWERS <= len(answers) <= MAX_ANSWERS:
                continue

            other_tables = [p for j, p in enumerate(processed) if j != idx]
            other_labels = {p["label"] for p in other_tables}
            replaced = False

            m_ng = re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", lbl)
            if valid_for_excluded and m_ng and len(answers) > MAX_ANSWERS:
                adj = m_ng.group(1).strip()
                cur_n = int(m_ng.group(2))
                nat = get_nation_from_demonym(adj)
                if nat:
                    excl_goals = get_player_goals_by_identity(
                        excluded, nat, player_goals, by_norm_name_nat, player_id=excl_pid
                    )
                    for next_t in GOAL_THRESHOLDS:
                        if next_t <= cur_n:
                            continue
                        if excl_goals < next_t:
                            break
                        new_lbl, new_ans, new_pids = index.crit_nat_goals(
                            nat, next_t, excluded, excluded_pid=excl_pid
                        )
                        if (
                            MIN_ANSWERS <= len(new_ans) <= MAX_ANSWERS
                            and new_lbl not in other_labels
                        ):
                            print(
                                f"  Day {gday} T{item['row']['table_number']} ({excluded}): raised '{lbl}' ({len(answers)}) -> '{new_lbl}' ({len(new_ans)})"
                            )
                            item["label"] = new_lbl
                            item["answers"] = new_ans
                            item["answer_player_ids"] = new_pids
                            item["valid_for_excluded"] = True
                            replaced = True
                            rebound_count += 1
                            break

            if not replaced:
                sub = _pick_bounded_replacement(
                    excluded, other_tables, players, p_clubs, index, excluded_pid=excl_pid
                )
                if sub is not None:
                    new_lbl, new_ans, new_pids = sub
                    reason_tag = "repaired invalid" if not valid_for_excluded else "substituted"
                    print(
                        f"  Day {gday} T{item['row']['table_number']} ({excluded}): {reason_tag} '{lbl}' ({len(answers)}) -> '{new_lbl}' ({len(new_ans)})"
                    )
                    item["label"] = new_lbl
                    item["answers"] = new_ans
                    item["answer_player_ids"] = new_pids
                    item["valid_for_excluded"] = True
                    rebound_count += 1
                else:
                    print(
                        f"  WARNING: Day {gday} T{item['row']['table_number']} ({excluded}) '{lbl}' (valid_for_excluded={valid_for_excluded}, count={len(answers)}) needs full 3-table regeneration"
                    )

        # Fallback: if any table remains invalid for excluded_player or out of bounds, regenerate the 3-table combo
        needs_full_regen = any(
            (not item.get("valid_for_excluded", True))
            or not (MIN_ANSWERS <= len(item["answers"]) <= MAX_ANSWERS)
            for item in processed
        )
        if needs_full_regen and processed:
            excluded = processed[0]["row"]["excluded_player"]
            excl_pid = processed[0]["excl_pid"]
            combo = best_puzzle_for(
                excluded, players, p_clubs, player_goals, index, excluded_pid=excl_pid
            )
            if combo is not None and len(combo) == len(processed):
                print(
                    f"  Day {gday} ({excluded}): regenerated 3-table combo -> {[c[1] for c in combo]}"
                )
                for item, (_, new_lbl, new_ans, new_pids) in zip(processed, combo):
                    item["label"] = new_lbl
                    item["answers"] = new_ans
                    item["answer_player_ids"] = new_pids
                    item["valid_for_excluded"] = True
                rebound_count += len(processed)
            else:
                if replacement_cands is None:
                    replacement_cands = sorted(
                        (
                            p
                            for p, m in players.items()
                            if index.get_player_prominence_weight(p) >= 10_000_000
                            and len(index.get_entity_clubs(p) & MAJOR_CLUBS) >= MIN_MAJOR_CLUBS
                            and is_known_nationality(m.get("nationality", ""))
                        ),
                        key=lambda p: (-index.get_player_prominence_weight(p), p.lower()),
                    )
                for cand_name in replacement_cands:
                    cnorm = normalize_player_name(cand_name).lower()
                    if cnorm in used_excluded_norm:
                        continue
                    cand_pid = index.resolve_canonical_entity_id(cand_name)
                    cand_combo = best_puzzle_for(
                        cand_name, players, p_clubs, player_goals, index, excluded_pid=cand_pid
                    )
                    if cand_combo is not None and len(cand_combo) == len(processed):
                        used_excluded_norm.add(cnorm)
                        print(
                            f"  Day {gday}: replaced unregenerable excluded_player '{excluded}' -> '{cand_name}' "
                            f"({cand_pid}) -> {[c[1] for c in cand_combo]}"
                        )
                        for item, (_, new_lbl, new_ans, new_pids) in zip(processed, cand_combo):
                            item["row"]["excluded_player"] = cand_name
                            item["row"]["excluded_player_id"] = str(cand_pid or 0)
                            item["excl_pid"] = cand_pid
                            item["label"] = new_lbl
                            item["answers"] = new_ans
                            item["answer_player_ids"] = new_pids
                            item["valid_for_excluded"] = True
                        rebound_count += len(processed)
                        break

        # Puzzle-level bounding pass: keep total unique answers across the 3 tables in [MIN_TOTAL_UNIQUE, MAX_TOTAL_UNIQUE]
        for _ in range(len(processed)):
            total_unique = len(set().union(*(p["answers"] for p in processed)))
            if MIN_TOTAL_UNIQUE <= total_unique <= MAX_TOTAL_UNIQUE:
                break
            fixed_unique = False
            if total_unique > MAX_TOTAL_UNIQUE:
                order = sorted(range(len(processed)), key=lambda i: -len(processed[i]["answers"]))
            else:
                order = sorted(range(len(processed)), key=lambda i: len(processed[i]["answers"]))
            for idx in order:
                item = processed[idx]
                lbl = item["label"]
                answers = item["answers"]
                excluded = item["row"]["excluded_player"]
                excl_pid = item["excl_pid"]
                other_tables = [p for j, p in enumerate(processed) if j != idx]
                other_labels = {p["label"] for p in other_tables}
                other_union = set().union(*(p["answers"] for p in other_tables))

                m_ng = re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", lbl)
                if m_ng and total_unique > MAX_TOTAL_UNIQUE:
                    adj = m_ng.group(1).strip()
                    cur_n = int(m_ng.group(2))
                    nat = get_nation_from_demonym(adj)
                    if nat:
                        excl_goals = get_player_goals_by_identity(
                            excluded, nat, player_goals, by_norm_name_nat, player_id=excl_pid
                        )
                        for next_t in GOAL_THRESHOLDS:
                            if next_t <= cur_n:
                                continue
                            if excl_goals < next_t:
                                break
                            new_lbl, new_ans, new_pids = index.crit_nat_goals(
                                nat, next_t, excluded, excluded_pid=excl_pid
                            )
                            if (
                                MIN_ANSWERS <= len(new_ans) <= MAX_ANSWERS
                                and new_lbl not in other_labels
                                and MIN_TOTAL_UNIQUE
                                <= len(other_union | set(new_ans))
                                <= MAX_TOTAL_UNIQUE
                            ):
                                print(
                                    f"  Day {gday} T{item['row']['table_number']} ({excluded}): raised '{lbl}' ({len(answers)}) -> '{new_lbl}' ({len(new_ans)}) to cap unique <= {MAX_TOTAL_UNIQUE}"
                                )
                                item["label"] = new_lbl
                                item["answers"] = new_ans
                                item["answer_player_ids"] = new_pids
                                rebound_count += 1
                                fixed_unique = True
                                break
                if fixed_unique:
                    break

                sub = _pick_bounded_replacement(
                    excluded, other_tables, players, p_clubs, index, excluded_pid=excl_pid
                )
                if sub is not None:
                    new_lbl, new_ans, new_pids = sub
                    print(
                        f"  Day {gday} T{item['row']['table_number']} ({excluded}): substituted '{lbl}' ({len(answers)}) -> '{new_lbl}' ({len(new_ans)}) to bound unique in [{MIN_TOTAL_UNIQUE}, {MAX_TOTAL_UNIQUE}]"
                    )
                    item["label"] = new_lbl
                    item["answers"] = new_ans
                    item["answer_player_ids"] = new_pids
                    rebound_count += 1
                    fixed_unique = True
                    break
            if not fixed_unique:
                break

        total_unique = len(set().union(*(p["answers"] for p in processed)))
        if not (MIN_TOTAL_UNIQUE <= total_unique <= MAX_TOTAL_UNIQUE) and processed:
            excluded = processed[0]["row"]["excluded_player"]
            excl_pid = processed[0]["excl_pid"]
            combo = best_puzzle_for(
                excluded, players, p_clubs, player_goals, index, excluded_pid=excl_pid
            )
            if combo is not None and len(combo) == len(processed):
                print(
                    f"  Day {gday} ({excluded}): regenerated full 3-table combo to bound unique "
                    f"{total_unique} -> {len(set().union(*(c[2] for c in combo)))} in "
                    f"[{MIN_TOTAL_UNIQUE}, {MAX_TOTAL_UNIQUE}]"
                )
                for item, (_, new_lbl, new_ans, new_pids) in zip(processed, combo):
                    item["label"] = new_lbl
                    item["answers"] = new_ans
                    item["answer_player_ids"] = new_pids
                    item["valid_for_excluded"] = True
                rebound_count += len(processed)

        # Keep same-nationality nat_goals tables in ascending threshold order within a puzzle
        nat_goal_slots = []
        for idx, item in enumerate(processed):
            m_ng = re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", item["label"])
            if m_ng:
                nat_goal_slots.append((idx, m_ng.group(1).strip(), int(m_ng.group(2))))
        if len(nat_goal_slots) >= 2:
            by_adj = defaultdict(list)
            for idx, adj, thresh in nat_goal_slots:
                by_adj[adj].append((idx, thresh))
            for adj, group in by_adj.items():
                if len(group) >= 2:
                    indices = [idx for idx, _ in group]
                    sorted_payloads = [
                        (
                            processed[idx]["label"],
                            processed[idx]["answers"],
                            processed[idx]["answer_player_ids"],
                        )
                        for idx, _ in sorted(group, key=lambda pair: pair[1])
                    ]
                    for idx, (new_lbl, new_ans, new_pids) in zip(indices, sorted_payloads):
                        processed[idx]["label"] = new_lbl
                        processed[idx]["answers"] = new_ans
                        processed[idx]["answer_player_ids"] = new_pids

        for item in processed:
            r = item["row"]
            sorted_ans = item["answers"]
            sorted_pids = item["answer_player_ids"]
            total_added += len(sorted_ans) - item["orig_count"]
            resolved_ex_id = index.resolve_canonical_entity_id(
                r["excluded_player"], existing_pid=r.get("excluded_player_id")
            )
            if resolved_ex_id is not None:
                r["excluded_player_id"] = str(resolved_ex_id)
                r["excluded_player"] = index.resolver.resolve_name(
                    player_id=resolved_ex_id, name=r["excluded_player"]
                )
            r["table_label"] = item["label"]
            r["answers"] = json.dumps(sorted_ans, ensure_ascii=False)
            r["answer_player_ids"] = json.dumps(sorted_pids, ensure_ascii=False)
            r["answer_count"] = str(len(sorted_ans))
            updated_rows.append(r)

    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        w.writerows(updated_rows)

    print(
        f"✅ Successfully enriched {len(updated_rows)} tables (delta {total_added:+d} answers, {rebound_count} tables naturally bounded)"
    )
    return True


def _read_existing_anyone_but_prefix(csv_path, preserve_max_day=180):
    used_excluded = set()

    def _collect_excluded(row, col_index):
        used_excluded.add(normalize_player_name(row[col_index["excluded_player"]]).lower())

    raw_prefix, header, max_day = read_existing_csv_prefix(
        csv_path, preserve_max_day=preserve_max_day, on_row=_collect_excluded
    )
    return raw_prefix, header, max_day, used_excluded


def append_expand_dataset(
    csv_path="daily_anyone_but_games.csv", target_days=TARGET_PUZZLES, preserve_days=180
):
    raw_prefix, existing_cols, existing_max_day, used_excluded_norm = (
        _read_existing_anyone_but_prefix(csv_path, preserve_max_day=preserve_days)
    )
    needed = max(0, target_days - existing_max_day)
    if needed <= 0:
        print(f"Already at {existing_max_day} days (target={target_days}).")
        return True

    print(
        f"\n🔄 Append-expanding Anyone But from Day {existing_max_day + 1} to Day {target_days} ({needed} new puzzles)..."
    )
    rng = random.Random(SEED + 180)
    p_clubs, player_meta, club_to_entities, entity_name, entity_clubs = load_career_database()
    players, by_id, by_norm_name_nat = load_player_whitelist_with_lookups()
    dc_mv = load_dc_market_values(players, by_id=by_id)
    stats_mv = load_stats_market_values(by_id=by_id)
    tracked_csv_mv = load_tracked_csv_peak_market_values(root_dir=ROOT_DIR)
    player_goals = load_career_goals(players, by_id=by_id, by_norm_name_nat=by_norm_name_nat)
    index = PlayerIndex(
        players,
        p_clubs,
        club_to_entities,
        entity_name,
        entity_clubs,
        player_goals,
        dc_mv,
        by_id=by_id,
        by_norm_name_nat=by_norm_name_nat,
        stats_market_values=stats_mv,
        tracked_csv_market_values=tracked_csv_mv,
    )

    # Primary tier (>= 30M) + secondary tier (>= 10M) sorted by prominence weight
    # (keeps legends eligible for non-MV criteria while club_value strictly checks verified peak MV)
    cands = sorted(
        (
            p
            for p, m in players.items()
            if index.get_player_prominence_weight(p) >= 10_000_000
            and len(index.get_entity_clubs(p) & MAJOR_CLUBS) >= MIN_MAJOR_CLUBS
            and is_known_nationality(m.get("nationality", ""))
            and normalize_player_name(p).lower() not in used_excluded_norm
        ),
        key=lambda p: -index.get_player_prominence_weight(p),
    )
    print(f"New excluded-player candidates: {len(cands)}")

    new_puzzles = []
    used = set(used_excluded_norm)
    for pname in cands:
        if len(new_puzzles) >= needed:
            break
        pnorm = normalize_player_name(pname).lower()
        if pnorm in used:
            continue
        combo = best_puzzle_for(pname, players, p_clubs, player_goals, index)
        if combo is None:
            continue
        ex_pid = index.resolve_canonical_entity_id(pname) or 0
        new_puzzles.append(
            {
                "excluded_player": pname,
                "excluded_player_id": ex_pid,
                "val": index.get_player_peak_value(pname, player_id=ex_pid),
                "tables": [
                    {
                        "label": c[1],
                        "answers": c[2],
                        "answer_player_ids": c[3],
                    }
                    for c in combo
                ],
            }
        )
        used.add(pnorm)

    scheduled = schedule(new_puzzles, rng)
    cols = existing_cols or FIELDS
    new_rows = []
    for idx_p, puz in enumerate(scheduled):
        gday = existing_max_day + idx_p + 1
        for tnum, tbl in enumerate(puz["tables"], start=1):
            ans = tbl["answers"]
            ans_pids = tbl.get("answer_player_ids", [])
            new_rows.append(
                {
                    "game_day": gday,
                    "excluded_player": puz["excluded_player"],
                    "excluded_player_id": puz.get("excluded_player_id", 0),
                    "table_number": tnum,
                    "total_tables": len(puz["tables"]),
                    "table_label": tbl["label"],
                    "answer_count": len(ans),
                    "answers": json.dumps(ans, ensure_ascii=False),
                    "answer_player_ids": json.dumps(ans_pids, ensure_ascii=False),
                }
            )

    with open(csv_path, "w", encoding="utf-8", newline="") as f_out:
        f_out.write(raw_prefix)
        writer = csv.DictWriter(f_out, fieldnames=cols, extrasaction="ignore")
        writer.writerows(new_rows)

    print(
        f"✅ Appended {len(scheduled)} new Anyone But puzzles (total {existing_max_day + len(scheduled)} days, preserved 1..{existing_max_day}) to {csv_path}"
    )
    return True


# ── Main ─────────────────────────────────────────────────────────────────


def canonicalize_existing_puzzles(csv_path="daily_anyone_but_games.csv"):
    """
    Offline canonicalization pass for daily_anyone_but_games.csv:
    - Resolves excluded_player by excluded_player_id against all_players.json
    - Resolves every answer to its exact canonical Name in all_players.json
    - Strips excluded-player leaks by player_id and alias group
    - Deduplicates table answers by canonical player_id and alias group
    - Preserves all scheduled game_day assignments and table_label criteria
    """
    if not os.path.exists(csv_path):
        raise FileNotFoundError(f"{csv_path} not found")

    resolver = get_canonical_player_resolver(root_dir=os.path.dirname(os.path.abspath(csv_path)))
    with open(csv_path, "rb") as fb:
        lt = "\r\n" if b"\r\n" in fb.read(4096) else "\n"

    with open(csv_path, encoding="utf-8", newline="") as f:
        reader = csv.DictReader(f)
        fieldnames = reader.fieldnames or FIELDS
        rows = list(reader)

    updated_excluded = 0
    updated_answers = 0
    removed_leaks = 0
    removed_dupes = 0

    for r in rows:
        raw_ex_name = (r.get("excluded_player") or "").strip()
        ex_pid = resolver.resolve_player_id(player_id=r.get("excluded_player_id"), name=raw_ex_name)
        canon_ex_name = resolver.resolve_name(player_id=ex_pid, name=raw_ex_name)
        if canon_ex_name and canon_ex_name != raw_ex_name:
            r["excluded_player"] = canon_ex_name
            updated_excluded += 1
        if ex_pid is not None:
            r["excluded_player_id"] = str(ex_pid)

        lbl = (r.get("table_label") or "").strip()
        row_nat = None
        m_nc = re.match(r"^(.+?)\s+who played for\s+(.+)$", lbl)
        m_ng = re.match(r"^(.+?)\s+with\s+(\d+)\+\s*career goals$", lbl)
        if m_nc:
            row_nat = get_nation_from_demonym(m_nc.group(1).strip())
        elif m_ng:
            row_nat = get_nation_from_demonym(m_ng.group(1).strip())

        orig_ans = json.loads(r.get("answers") or "[]")
        raw_pids = json.loads(r.get("answer_player_ids") or "[]")
        has_aligned_pids = isinstance(raw_pids, list) and len(raw_pids) == len(orig_ans)
        ex_norm = normalize_player_name(canon_ex_name or raw_ex_name)
        seen_keys = set()
        by_norm_name = {}
        for idx_a, raw_a in enumerate(orig_ans):
            clean_a = _clean_display_name(raw_a)
            raw_aid = raw_pids[idx_a] if has_aligned_pids else None
            if not clean_a and raw_aid is None:
                continue
            ans_pid = resolver.resolve_player_id(
                player_id=raw_aid, name=clean_a, nationality=row_nat
            )
            canon_a = resolver.resolve_name(player_id=ans_pid, name=clean_a, nationality=row_nat)
            if not canon_a:
                continue
            if normalize_player_name(canon_a) == ex_norm or resolver.is_same_player(
                pid_a=ans_pid, name_a=canon_a, pid_b=ex_pid, name_b=canon_ex_name
            ):
                removed_leaks += 1
                continue
            ident_key = resolver.canonical_identity_key(
                player_id=ans_pid, name=canon_a, nationality=row_nat
            )
            if ident_key in seen_keys:
                removed_dupes += 1
                continue
            seen_keys.add(ident_key)
            if canon_a != raw_a:
                updated_answers += 1
            norm_a = normalize_player_name(canon_a)
            rec = resolver.id_to_record.get(str(ans_pid)) if ans_pid is not None else None
            mv = float(rec.get("MarketValue") or 0.0) if isinstance(rec, dict) else 0.0
            rank = (
                mv,
                1 if isinstance(ans_pid, int) else 0,
                -ans_pid if isinstance(ans_pid, int) else 0,
            )
            prev = by_norm_name.get(norm_a)
            if prev is None:
                by_norm_name[norm_a] = (rank, canon_a, ans_pid)
            else:
                removed_dupes += 1
                if rank > prev[0]:
                    by_norm_name[norm_a] = (rank, canon_a, ans_pid)

        new_pairs = [(n, p) for _, n, p in by_norm_name.values()]
        new_pairs.sort(key=lambda pair: (pair[0], str(pair[1]) if pair[1] is not None else ""))
        deduped = [n for n, _ in new_pairs]
        deduped_pids = [p for _, p in new_pairs]
        r["answers"] = json.dumps(deduped, ensure_ascii=False)
        if "answer_player_ids" in fieldnames:
            r["answer_player_ids"] = json.dumps(deduped_pids, ensure_ascii=False)
        r["answer_count"] = str(len(deduped))

    with open(csv_path, "w", encoding="utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames, lineterminator=lt)
        writer.writeheader()
        writer.writerows(rows)

    print(
        f"Canonicalized {csv_path}: {updated_excluded} excluded names, "
        f"{updated_answers} answer names, {removed_leaks} excluded leaks removed, "
        f"{removed_dupes} duplicate slots removed"
    )
    return rows


def main():
    base_dir = os.path.dirname(os.path.abspath(__file__))
    os.chdir(base_dir)

    csv_path = os.path.join(base_dir, "daily_anyone_but_games.csv")
    if "--canonicalize-existing" in sys.argv:
        canonicalize_existing_puzzles(csv_path)
        return
    if "--append-expand" in sys.argv:
        append_expand_dataset(csv_path, target_days=TARGET_PUZZLES, preserve_days=180)
        return

    # By default, enrich existing dataset to preserve launched puzzles
    if os.path.exists(csv_path) and "--regenerate" not in sys.argv:
        enrich_dataset(csv_path)
        return

    # Full regeneration mode (only if --regenerate is passed)
    rng = random.Random(SEED)
    p_clubs, player_meta, club_to_entities, entity_name, entity_clubs = load_career_database()
    players, by_id, by_norm_name_nat = load_player_whitelist_with_lookups()
    dc_mv = load_dc_market_values(players, by_id=by_id)
    stats_mv = load_stats_market_values(by_id=by_id)
    tracked_csv_mv = load_tracked_csv_peak_market_values(root_dir=ROOT_DIR)
    player_goals = load_career_goals(players, by_id=by_id, by_norm_name_nat=by_norm_name_nat)
    index = PlayerIndex(
        players,
        p_clubs,
        club_to_entities,
        entity_name,
        entity_clubs,
        player_goals,
        dc_mv,
        by_id=by_id,
        by_norm_name_nat=by_norm_name_nat,
        stats_market_values=stats_mv,
        tracked_csv_market_values=tracked_csv_mv,
    )

    cands = sorted(
        (
            p
            for p, m in players.items()
            if index.get_player_prominence_weight(p) >= MIN_EXCLUDED_VAL
            and len(index.get_entity_clubs(p) & MAJOR_CLUBS) >= MIN_MAJOR_CLUBS
            and is_known_nationality(m.get("nationality", ""))
        ),
        key=lambda p: -index.get_player_prominence_weight(p),
    )
    print(f"Excluded-player candidates: {len(cands)}")

    puzzles = []
    used = set()
    for pname in cands:
        if len(puzzles) >= TARGET_PUZZLES:
            break
        if pname in used:
            continue
        combo = best_puzzle_for(pname, players, p_clubs, player_goals, index)
        if combo is None:
            continue
        ex_pid = index.resolve_canonical_entity_id(pname) or 0
        puzzles.append(
            {
                "excluded_player": pname,
                "excluded_player_id": ex_pid,
                "val": index.get_player_peak_value(pname, player_id=ex_pid),
                "tables": [
                    {
                        "label": c[1],
                        "answers": c[2],
                        "answer_player_ids": c[3],
                    }
                    for c in combo
                ],
            }
        )
        used.add(pname)

    scheduled = schedule(puzzles, rng)
    write_csv(scheduled, csv_path)
    print(f"Wrote {csv_path}")


if __name__ == "__main__":
    main()

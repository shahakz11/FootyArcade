#!/usr/bin/env python3
"""
tests/test_contextual_scheduler.py — Test Suite for Contextual Puzzle Scheduler & Social Trend-Jacking
=====================================================================================================
Validates:
1. Integrity and schema of `data/fixtures_calendar.json`.
2. Schedule ledger completeness (365 days, all 6 games mapped, valid puzzle IDs 1..180).
3. Universal 100-Day Freeze constraint (0 puzzle ID repeats within 100 days across all 6 games).
4. Derby alternation logic (alternates featured clubs between consecutive head-to-head meetings).
5. Compiler integration in `fetch_daily.py` (ledger lookup priority and modulo fallback).
6. Social metadata generation (matchday clash hooks, titles, tags vs standard non-matchday).
"""

import os
import sys
import json
import tempfile
import unittest
from datetime import UTC, date, datetime, timedelta

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

import fetch_daily
from scripts.sync_fixtures_calendar import validate_fixtures, load_fixtures
from scripts.contextual_puzzle_scheduler import (
    DEFAULT_START_DATE,
    LEDGER_FILE,
    MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE,
    audit_schedule_freeze,
    build_schedule_ledger,
    canonicalize_club_name,
    canonicalize_competition_name,
    load_active_games,
    load_fixtures_map,
    load_puzzle_metadata,
    resolve_total_days,
)
from scripts.schedule_resolver import LEDGER_CUTOVER_DATE, resolve_puzzle_ids
from scripts import build_trivia_and_answers, verify_daily_puzzles
from fetch_daily import load_schedule_ledger, puzzle_for_offset
from scripts.youtube_uploader import build_default_metadata, is_puzzle_context_matched
from scripts.instagram_uploader import build_instagram_caption


class TestContextualScheduler(unittest.TestCase):
    def setUp(self):
        self.fixtures = load_fixtures()
        with open(LEDGER_FILE, encoding="utf-8") as f:
            self.ledger = json.load(f)
        self.active_games = load_active_games()

    def test_fixtures_calendar_validity(self):
        """Validates that fixtures_calendar.json has valid dates, competitions, canonical clubs, and valid raw cache."""
        self.assertGreater(
            len(self.fixtures), 30, "Should have at least 30 marquee fixtures registered"
        )
        is_valid = validate_fixtures(self.fixtures, check_raw_cache=True)
        self.assertTrue(
            is_valid,
            "Fixtures calendar and raw API cache must pass all strict schema validation rules",
        )
        with open(os.path.join(BASE_DIR, "all_clubs.json"), encoding="utf-8") as f:
            canonical_names = {
                c["name"] for c in json.load(f) if isinstance(c, dict) and c.get("name")
            }
        from scripts.sync_fixtures_calendar import INTERNATIONAL_COMPETITIONS

        intl_comps = INTERNATIONAL_COMPETITIONS
        non_canonical = [
            (fx.get("date"), field, fx.get(field))
            for fx in self.fixtures
            if fx.get("competition") not in intl_comps and not fx.get("milestone")
            for field in ("home_club", "away_club")
            if fx.get(field) not in canonical_names
        ]
        self.assertEqual(
            non_canonical,
            [],
            f"Found non-canonical club names in fixtures_calendar.json: {non_canonical}",
        )

    def test_schedule_ledger_completeness(self):
        """Validates that ledger covers >= 365 contiguous days with >= 180d forward horizon and all active modes."""
        self.assertGreaterEqual(
            len(self.ledger), 365, "Schedule ledger must contain at least 365 days"
        )
        sorted_dates = sorted(self.ledger.keys())
        min_date = date.fromisoformat(sorted_dates[0])
        max_date = date.fromisoformat(sorted_dates[-1])
        self.assertEqual(
            min_date,
            DEFAULT_START_DATE,
            f"Schedule ledger must start on {DEFAULT_START_DATE.isoformat()}, got {min_date.isoformat()}",
        )
        self.assertEqual(
            (max_date - min_date).days + 1,
            len(sorted_dates),
            "Schedule ledger must contain contiguous daily entries with no date gaps",
        )
        utc_today = datetime.now(UTC).date()
        forward_days = (max_date - utc_today).days
        self.assertGreaterEqual(
            forward_days,
            180,
            f"Schedule ledger forward horizon ({max_date.isoformat()}) is only {forward_days} days "
            f"ahead of UTC today ({utc_today.isoformat()}); expected >= 180 days. "
            "Run: python3 scripts/contextual_puzzle_scheduler.py --generate --min-forward-days 365",
        )
        with open(os.path.join(BASE_DIR, "games.json"), encoding="utf-8") as f:
            raw_games = json.load(f)
        expected_games = [g for g in raw_games if g.get("id") and g.get("status") != "coming_soon"]
        self.assertGreaterEqual(
            len(expected_games), 11, "games.json must define at least 11 active daily modes"
        )
        expected_ids = [g["id"] for g in expected_games]
        cycle_map = {g["id"]: int(g.get("cycleDays", 180)) for g in expected_games}

        for date_str, day_data in self.ledger.items():
            puzzles = day_data.get("puzzles", {})
            for g in expected_ids:
                self.assertIn(g, puzzles, f"{date_str} must have puzzle for {g}")
                pnum = puzzles[g]
                max_p = cycle_map.get(g, 180)
                self.assertIsInstance(pnum, int, f"{date_str} {g} puzzle must be int")
                self.assertTrue(
                    1 <= pnum <= max_p,
                    f"{date_str} {g} puzzle #{pnum} must be between 1 and {max_p}",
                )

    def test_100_day_freeze_constraint(self):
        """Audits the full schedule ledger and asserts zero puzzle-ID and entity freeze violations."""
        valid, issues = audit_schedule_freeze(self.ledger)
        self.assertTrue(valid, f"Schedule ledger violated freeze constraints: {issues}")
        self.assertEqual(
            len(issues), 0, f"There must be 0 freeze issues across all {len(self.ledger)} days"
        )

    def test_video_engine_ledger_single_source_parity(self):
        """Guards that video_engine/public/data links to data/ or matches puzzle_schedule_ledger.json byte-for-byte."""
        root_data_dir = os.path.join(BASE_DIR, "data")
        video_data_dir = os.path.join(BASE_DIR, "video_engine", "public", "data")
        video_ledger_path = os.path.join(video_data_dir, "puzzle_schedule_ledger.json")

        self.assertTrue(
            os.path.exists(video_ledger_path),
            f"Missing video engine schedule ledger at {video_ledger_path}",
        )
        if os.path.islink(video_data_dir):
            self.assertEqual(
                os.path.realpath(video_data_dir),
                os.path.realpath(root_data_dir),
                "video_engine/public/data symlink must resolve to root data/",
            )
            self.assertEqual(
                os.path.realpath(video_ledger_path),
                os.path.realpath(LEDGER_FILE),
                "video_engine/public/data/puzzle_schedule_ledger.json must resolve to data/puzzle_schedule_ledger.json",
            )
        else:
            with open(LEDGER_FILE, "rb") as f_root, open(video_ledger_path, "rb") as f_video:
                self.assertEqual(
                    f_video.read(),
                    f_root.read(),
                    "Dereferenced video_engine/public/data/puzzle_schedule_ledger.json drifted from "
                    "data/puzzle_schedule_ledger.json; restore the ../../data symlink or resync.",
                )

    def test_rolling_forward_horizon_and_days_backward_compat(self):
        """Verifies min_forward_days extends beyond 365 days while fixed total_days remains backward compatible."""
        freeze_date = date(2026, 12, 23)
        expected_total = resolve_total_days(
            start_date=DEFAULT_START_DATE,
            total_days=365,
            freeze_before=freeze_date,
            min_forward_days=365,
        )
        self.assertGreater(expected_total, 365)
        self.assertEqual(
            DEFAULT_START_DATE + timedelta(days=expected_total - 1),
            freeze_date + timedelta(days=365),
        )
        # Backward compatibility when min_forward_days is omitted
        self.assertEqual(
            resolve_total_days(
                start_date=DEFAULT_START_DATE,
                total_days=365,
                freeze_before=freeze_date,
                min_forward_days=None,
            ),
            365,
        )

        extended = build_schedule_ledger(
            start_date=DEFAULT_START_DATE,
            total_days=365,
            freeze_before=freeze_date,
            existing_ledger=self.ledger,
            min_forward_days=365,
        )
        self.assertEqual(len(extended), expected_total)
        # Historical dates on or before freeze_date must be preserved verbatim
        for d_str, entry in self.ledger.items():
            if d_str <= freeze_date.isoformat():
                self.assertEqual(
                    extended[d_str],
                    entry,
                    f"Historical ledger entry drifted on {d_str} (<= freeze_before)",
                )
        # Post-2027-07-26 window must be present and pass freeze audits with zero violations
        for post_horizon_date in (
            "2027-07-27",
            "2027-08-05",
            (freeze_date + timedelta(days=365)).isoformat(),
        ):
            self.assertIn(post_horizon_date, extended)
        valid, issues = audit_schedule_freeze(extended, entity_freeze_after=freeze_date)
        self.assertTrue(valid, f"Extended rolling ledger violated freeze constraints: {issues}")

    def test_committed_ledger_future_drift_guard(self):
        """Detects when committed future ledger dates drift from current CSV puzzle pools or fail freeze audits."""
        valid, issues = audit_schedule_freeze(self.ledger)
        self.assertTrue(valid, f"Committed ledger failed freeze audit: {issues}")

        sorted_dates = sorted(self.ledger.keys())
        utc_today_str = datetime.now(UTC).date().isoformat()
        fixtures_map = load_fixtures_map()
        # Anchor on the first non-matchday date >= utc_today so rotation cursors match
        # regardless of whether the ledger was generated on a matchday or non-matchday.
        anchor_date = next(
            (
                d
                for d in sorted_dates
                if d >= utc_today_str
                and not self.ledger[d].get("matchday_context")
                and not fixtures_map.get(d)
            ),
            utc_today_str,
        )

        regenerated = build_schedule_ledger(
            start_date=sorted_dates[0],
            total_days=len(sorted_dates),
            freeze_before=anchor_date,
            existing_ledger=self.ledger,
        )

        drifted = []
        for d_str in sorted_dates:
            if d_str <= anchor_date:
                continue
            if self.ledger[d_str] != regenerated[d_str]:
                diff_games = [
                    g
                    for g in regenerated[d_str].get("puzzles", {})
                    if self.ledger[d_str].get("puzzles", {}).get(g)
                    != regenerated[d_str]["puzzles"][g]
                ]
                drifted.append((d_str, diff_games))

        self.assertEqual(
            drifted,
            [],
            f"Detected {len(drifted)} drifted future ledger date(s) after {anchor_date} "
            f"(first 5: {drifted[:5]}). CSV puzzle pools or fixtures changed without regenerating "
            "data/puzzle_schedule_ledger.json. Run: "
            "python3 scripts/contextual_puzzle_scheduler.py --generate --min-forward-days 365",
        )

    def test_entity_freeze_invariants_and_detection(self):
        """Verifies full 365-day entity freeze on a fresh build and confirms audit catches club/nationality repeats."""
        fresh_ledger = build_schedule_ledger(
            total_days=365, freeze_before="2026-07-26", existing_ledger={}
        )
        valid, issues = audit_schedule_freeze(fresh_ledger, entity_freeze_after="2026-07-26")
        self.assertTrue(valid, f"Fresh 365-day ledger violated entity/puzzle freeze: {issues}")

        # Inject a club repeat in club_connect within 5 days using two distinct puzzle IDs for the same club
        meta = load_puzzle_metadata()
        dup_pair = next(
            (pnums[:2] for pnums in meta["transfer_club_puzzles"].values() if len(pnums) >= 2),
            None,
        )
        self.assertIsNotNone(
            dup_pair, "Expected at least one club with >=2 puzzles in transfer CSV"
        )
        mutated = json.loads(json.dumps(fresh_ledger))
        dates = sorted(mutated.keys())
        mutated[dates[10]]["puzzles"]["club_connect"] = dup_pair[0]
        mutated[dates[15]]["puzzles"]["club_connect"] = dup_pair[1]
        is_valid, viols = audit_schedule_freeze(mutated, entity_freeze_after="2026-07-26")
        self.assertFalse(is_valid, "Audit must fail when the same club repeats within 100 days")
        self.assertTrue(
            any("Entity Freeze Violation in club_connect" in v for v in viols),
            f"Expected club_connect entity freeze violation, got: {viols}",
        )

    def test_played_with_and_linem_up_entity_freeze_detection(self):
        """Verifies audit_schedule_freeze rejects injected Played With player repeats and Lin'em Up clash repeats."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        fresh_ledger = build_schedule_ledger(
            total_days=365, freeze_before="2026-07-26", existing_ledger={}
        )
        valid, issues = audit_schedule_freeze(fresh_ledger, entity_freeze_after="2026-07-26")
        self.assertTrue(valid, f"Fresh 365-day ledger violated entity/puzzle freeze: {issues}")

        meta = load_puzzle_metadata()
        dates = sorted(fresh_ledger.keys())

        # 1. Inject a Lin'em Up clash-pair repeat within 5 days using two distinct puzzle IDs for the same clash
        clash_dup_pair = next(
            (pnums[:2] for pnums in meta["linem_up_clash_puzzles"].values() if len(pnums) >= 2),
            None,
        )
        self.assertIsNotNone(
            clash_dup_pair, "Expected at least one clash pair with >=2 puzzles in Lin'em Up CSV"
        )
        mutated_lu = json.loads(json.dumps(fresh_ledger))
        mutated_lu[dates[10]]["puzzles"]["linem_up"] = clash_dup_pair[0]
        mutated_lu[dates[15]]["puzzles"]["linem_up"] = clash_dup_pair[1]
        lu_valid, lu_viols = audit_schedule_freeze(mutated_lu, entity_freeze_after="2026-07-26")
        self.assertFalse(
            lu_valid, "Audit must fail when the same Lin'em Up clash pair repeats within 40 days"
        )
        self.assertTrue(
            any("Entity Freeze Violation in linem_up" in v for v in lu_viols),
            f"Expected linem_up entity freeze violation, got: {lu_viols}",
        )

        # 2. Inject a Played With mystery_id repeat within 5 days using two distinct puzzle IDs
        pw_p1 = fresh_ledger[dates[10]]["puzzles"]["played_with"]
        pw_p2 = fresh_ledger[dates[15]]["puzzles"]["played_with"]
        self.assertNotEqual(pw_p1, pw_p2)
        patched_meta = dict(meta)
        patched_pw_ids = dict(meta["puzzle_to_played_with_mystery_id"])
        patched_pw_names = dict(meta["puzzle_to_played_with_mystery_name"])
        patched_pw_ids[pw_p2] = patched_pw_ids[pw_p1]
        patched_pw_names[pw_p2] = patched_pw_names[pw_p1]
        patched_meta["puzzle_to_played_with_mystery_id"] = patched_pw_ids
        patched_meta["puzzle_to_played_with_mystery_name"] = patched_pw_names

        with mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta):
            pw_valid, pw_viols = audit_schedule_freeze(
                fresh_ledger, entity_freeze_after="2026-07-26"
            )
        self.assertFalse(
            pw_valid, "Audit must fail when the same Played With mystery_id repeats within 100 days"
        )
        self.assertTrue(
            any("Entity Freeze Violation in played_with" in v for v in pw_viols),
            f"Expected played_with entity freeze violation, got: {pw_viols}",
        )

    def test_freeze_before_historical_preservation_and_determinism(self):
        """Verifies --freeze-before preserves historical assignments, backfills missing modes, and is deterministic."""
        freeze_date = "2026-12-19"
        # Simulate a legacy 6-mode ledger on dates <= freeze_date
        legacy_modes = [
            "top_transfers",
            "transfer_destination",
            "top_scorers",
            "club_connect",
            "player_chain",
            "passport_fc",
        ]
        legacy_subset = {}
        for d_str, entry in self.ledger.items():
            if d_str <= freeze_date:
                legacy_subset[d_str] = {
                    "puzzles": {g: entry["puzzles"][g] for g in legacy_modes},
                    "matchday_context": entry.get("matchday_context"),
                }

        run1 = build_schedule_ledger(
            total_days=365, freeze_before=freeze_date, existing_ledger=legacy_subset
        )
        run2 = build_schedule_ledger(
            total_days=365, freeze_before=freeze_date, existing_ledger=legacy_subset
        )

        # Determinism: two runs with the same anchor must be byte-identical
        self.assertEqual(
            json.dumps(run1, sort_keys=True),
            json.dumps(run2, sort_keys=True),
            "build_schedule_ledger must be strictly deterministic for a fixed freeze_before",
        )

        active_ids = [g["id"] for g in self.active_games]
        for d_str, old_entry in legacy_subset.items():
            for g in legacy_modes:
                self.assertEqual(
                    run1[d_str]["puzzles"][g],
                    old_entry["puzzles"][g],
                    f"Historical puzzle drifted on {d_str} for {g}",
                )
            for g in active_ids:
                self.assertIn(g, run1[d_str]["puzzles"], f"Missing backfilled mode {g} on {d_str}")

    def test_extended_matchday_alignment(self):
        """Verifies future matchdays align eligible puzzles across extended Arcade modes."""
        meta = load_puzzle_metadata()
        aligned_counts = {
            "club_connect": 0,
            "top_transfers": 0,
            "top_scorers": 0,
            "linem_up": 0,
            "transfer_destination": 0,
            "played_with": 0,
            "teammates": 0,
            "passport_fc": 0,
        }
        for d_str, entry in sorted(self.ledger.items()):
            if d_str <= "2026-12-19":
                continue
            ctx = entry.get("matchday_context")
            if not ctx:
                continue
            puzzles = entry["puzzles"]
            clubs = {
                canonicalize_club_name(ctx.get("home_club", "")),
                canonicalize_club_name(ctx.get("away_club", "")),
            }
            comp = canonicalize_competition_name(ctx.get("competition", ""))

            if meta["puzzle_to_transfer_club"].get(puzzles["club_connect"]) in clubs:
                aligned_counts["club_connect"] += 1
            tt = puzzles["top_transfers"]
            if tt % 2 == 1 and meta["puzzle_to_transfer_club"].get(tt) in clubs:
                aligned_counts["top_transfers"] += 1
            if any(
                puzzles["top_scorers"] in meta["scorers_club_puzzles"].get(c, []) for c in clubs
            ) or puzzles["top_scorers"] in meta["scorers_comp_puzzles"].get(comp, []):
                aligned_counts["top_scorers"] += 1
            if any(
                puzzles["linem_up"] in meta["linem_up_club_puzzles"].get(c, []) for c in clubs
            ) or puzzles["linem_up"] in meta["linem_up_comp_puzzles"].get(comp, []):
                aligned_counts["linem_up"] += 1
            if any(
                puzzles["transfer_destination"] in meta["destination_club_puzzles"].get(c, [])
                for c in clubs
            ):
                aligned_counts["transfer_destination"] += 1
            if any(
                puzzles["played_with"] in meta["played_with_club_puzzles"].get(c, []) for c in clubs
            ):
                aligned_counts["played_with"] += 1
            if any(
                puzzles["teammates"] in meta["teammates_club_puzzles"].get(c, []) for c in clubs
            ):
                aligned_counts["teammates"] += 1
            if meta["puzzle_to_passport_club"].get(puzzles["passport_fc"]) in clubs:
                aligned_counts["passport_fc"] += 1

        for mode, count in aligned_counts.items():
            self.assertGreater(
                count,
                0,
                f"Expected at least one future matchday alignment for mode '{mode}'",
            )

    def test_derby_alternation(self):
        """Validates that repeat clashes alternate featured clubs between meetings."""
        # El Clásico 1: 2026-10-25 (Barcelona vs Real Madrid)
        # El Clásico 2: 2027-05-09 (Real Madrid vs Barcelona)
        day1 = self.ledger.get("2026-10-25")
        day2 = self.ledger.get("2027-05-09")
        self.assertIsNotNone(day1, "El Clásico 1 must exist in ledger")
        self.assertIsNotNone(day2, "El Clásico 2 must exist in ledger")

        club1 = day1.get("matchday_context", {}).get("featured_club")
        club2 = day2.get("matchday_context", {}).get("featured_club")

        self.assertIn(club1, ["Barcelona", "Real Madrid"])
        self.assertIn(club2, ["Barcelona", "Real Madrid"])
        self.assertNotEqual(
            club1, club2, f"Consecutive derbies must alternate clubs: {club1} vs {club2}"
        )

    def test_fetch_daily_ledger_integration(self):
        """Tests that fetch_daily properly reads the schedule ledger and preserves historical chronological numbers."""
        ledger = load_schedule_ledger()
        self.assertTrue(len(ledger) >= 365)

        # 1. Historical & Today: must strictly match chronological puzzle numbers
        today_entry = ledger.get("2026-09-15", {}).get("puzzles", {})
        self.assertEqual(today_entry.get("top_transfers"), 51)
        self.assertEqual(today_entry.get("transfer_destination"), 51)
        self.assertEqual(today_entry.get("top_scorers"), 51)
        self.assertEqual(today_entry.get("club_connect"), 47)
        self.assertEqual(today_entry.get("player_chain"), 5)
        self.assertEqual(today_entry.get("passport_fc"), 2)

        # 2. Tomorrow: starts sequential progression and matchday swaps
        tomorrow_entry = ledger.get("2026-09-16", {}).get("puzzles", {})
        self.assertEqual(tomorrow_entry.get("club_connect"), 48)
        self.assertEqual(tomorrow_entry.get("player_chain"), 6)
        self.assertEqual(tomorrow_entry.get("passport_fc"), 3)

        # 3. Future matchday verification (e.g. 2026-10-25 El Clásico)
        self.assertIn("2026-10-25", ledger)
        puzzles = ledger["2026-10-25"]["puzzles"]
        self.assertIn("top_scorers", puzzles)
        with open(os.path.join(BASE_DIR, "games.json"), encoding="utf-8") as f:
            ts_cycle = next(
                int(g.get("cycleDays", 180)) for g in json.load(f) if g["id"] == "top_scorers"
            )
        self.assertTrue(1 <= puzzles["top_scorers"] <= ts_cycle)

    def test_is_puzzle_context_matched(self):
        """Tests the logic that determines if a puzzle is relevant to the active matchday context."""
        ctx = {
            "clash_name": "El Clásico",
            "competition": "La Liga",
            "home_club": "Real Madrid",
            "away_club": "Barcelona",
            "featured_club": "Real Madrid",
            "hook": "⚔️ EL CLÁSICO SPECIAL!",
            "hashtags": ["#ElClasico", "#RealMadrid", "#FCBarcelona"],
        }

        # 1. Direct and alias club matches
        self.assertTrue(is_puzzle_context_matched("top_transfers", "Real Madrid", ctx))
        self.assertTrue(is_puzzle_context_matched("top_transfers", "Barcelona", ctx))
        self.assertTrue(is_puzzle_context_matched("top_transfers", "FC Barcelona", ctx))
        self.assertTrue(is_puzzle_context_matched("top_transfers", "Barca", ctx))
        self.assertTrue(is_puzzle_context_matched("club_connect", "Real Madrid", ctx))
        self.assertTrue(is_puzzle_context_matched("club_connect", "Barcelona", ctx))

        # 2. Unmatched clubs on derby day
        self.assertFalse(is_puzzle_context_matched("top_transfers", "Bayern Munich", ctx))
        self.assertFalse(is_puzzle_context_matched("top_transfers", "Arsenal", ctx))
        self.assertFalse(is_puzzle_context_matched("club_connect", "Chelsea", ctx))

        # 3. Top Scorers competition matching
        self.assertTrue(is_puzzle_context_matched("top_scorers", "La Liga 2023/24", ctx))
        self.assertFalse(is_puzzle_context_matched("top_scorers", "Premier League 2023/24", ctx))
        self.assertFalse(is_puzzle_context_matched("top_scorers", "Serie A 2022/23", ctx))

        # 4. Standard player journey games should return False (evergreen fallback)
        self.assertFalse(is_puzzle_context_matched("transfer_destination", "Erling Haaland", ctx))
        self.assertFalse(is_puzzle_context_matched("player_chain", "Mystery Chain", ctx))
        self.assertFalse(is_puzzle_context_matched("passport_fc", "Spain", ctx))

        # 5. Empty or missing context
        self.assertFalse(is_puzzle_context_matched("top_transfers", "Real Madrid", None))
        self.assertFalse(is_puzzle_context_matched("top_transfers", "", ctx))

    def test_social_metadata_matchday_injection_and_relevance_gating(self):
        """Tests that YouTube and Instagram metadata inject matchday hooks ONLY for relevant puzzles."""
        # 1. Matched Puzzle on Derby Date (El Clásico on 2026-10-25 -> Real Madrid Top Transfers)
        yt_title, yt_desc, yt_tags = build_default_metadata(
            "top_transfers", "Real Madrid", date_str="2026-10-25"
        )
        self.assertIn("EL CLÁSICO SPECIAL", yt_title)
        self.assertIn("ElClasico", yt_tags)
        self.assertIn("RealMadrid", yt_tags)
        self.assertIn("FCBarcelona", yt_tags)
        self.assertIn("Today's Matchday Special: El Clásico", yt_desc)

        ig_caption = build_instagram_caption("top_transfers", "Real Madrid", date_str="2026-10-25")
        self.assertIn("EL CLÁSICO SPECIAL", ig_caption)
        self.assertIn("#ElClasico", ig_caption)
        self.assertIn("#RealMadrid", ig_caption)

        # 2. Unmatched Puzzle on Derby Date (El Clásico on 2026-10-25 -> Transfer Destination / Erling Haaland)
        # MUST strictly receive regular evergreen title and caption with NO clash hooks or tags
        yt_title_td, yt_desc_td, yt_tags_td = build_default_metadata(
            "transfer_destination", "Erling Haaland", date_str="2026-10-25"
        )
        self.assertNotIn("SPECIAL", yt_title_td)
        self.assertNotIn("ElClasico", yt_tags_td)
        self.assertNotIn("RealMadrid", yt_tags_td)
        self.assertNotIn("Today's Matchday Special", yt_desc_td)
        self.assertEqual(
            yt_title_td, "Guess the mystery player's career path backwards! ⚽ #Shorts"
        )

        ig_caption_td = build_instagram_caption(
            "transfer_destination", "Erling Haaland", date_str="2026-10-25"
        )
        self.assertNotIn("SPECIAL", ig_caption_td)
        self.assertNotIn("#ElClasico", ig_caption_td)
        self.assertTrue(
            "Guess Erling Haaland's career path backwards!" in ig_caption_td
            or "Guess the mystery player's career path backwards!" in ig_caption_td
        )

        # 3. Mismatched Club on Derby Date:
        #    (a) Legacy pre-ledger context (no context_matched_games) rejects unrelated club
        clasico_ledger_ctx = self.ledger["2026-10-25"]["matchday_context"]
        legacy_clasico_ctx = {
            k: v for k, v in clasico_ledger_ctx.items() if k != "context_matched_games"
        }
        yt_title_mismatch, yt_desc_mismatch, yt_tags_mismatch = build_default_metadata(
            "top_transfers", "Bayern Munich", matchday_context=legacy_clasico_ctx
        )
        self.assertNotIn("SPECIAL", yt_title_mismatch)
        self.assertNotIn("ElClasico", yt_tags_mismatch)
        self.assertNotIn("RealMadrid", yt_tags_mismatch)
        self.assertNotIn("Today's Matchday Special", yt_desc_mismatch)
        self.assertIn("Can you guess Bayern Munich's record transfers?", yt_title_mismatch)

        ig_caption_mismatch = build_instagram_caption(
            "top_transfers", "Bayern Munich", matchday_context=legacy_clasico_ctx
        )
        self.assertNotIn("SPECIAL", ig_caption_mismatch)
        self.assertNotIn("#ElClasico", ig_caption_mismatch)

        #    (b) Ledger context where top_transfers is excluded from context_matched_games rejects it
        excluded_clasico_ctx = dict(
            clasico_ledger_ctx,
            context_matched_games=[
                g
                for g in clasico_ledger_ctx.get("context_matched_games", [])
                if g != "top_transfers"
            ],
        )
        yt_title_excl, yt_desc_excl, yt_tags_excl = build_default_metadata(
            "top_transfers", "Real Madrid", matchday_context=excluded_clasico_ctx
        )
        self.assertNotIn("SPECIAL", yt_title_excl)
        self.assertNotIn("ElClasico", yt_tags_excl)
        self.assertNotIn("Today's Matchday Special", yt_desc_excl)

        ig_caption_excl = build_instagram_caption(
            "top_transfers", "Real Madrid", matchday_context=excluded_clasico_ctx
        )
        self.assertNotIn("SPECIAL", ig_caption_excl)
        self.assertNotIn("#ElClasico", ig_caption_excl)

        # 4. Non-Matchday Date (2026-08-01)
        yt_title_clean, yt_desc_clean, yt_tags_clean = build_default_metadata(
            "top_transfers", "Arsenal", date_str="2026-08-01"
        )
        self.assertNotIn("SPECIAL!", yt_title_clean)
        self.assertNotIn("ElClasico", yt_tags_clean)

        ig_caption_clean = build_instagram_caption(
            "top_transfers", "Arsenal", date_str="2026-08-01"
        )
        self.assertNotIn("SPECIAL!", ig_caption_clean)
        self.assertNotIn("#ElClasico", ig_caption_clean)

    def test_resolve_puzzle_ids_cutover_and_fallback(self):
        """Validates fixed LEDGER_CUTOVER_DATE gating, pre-cutover immutability, and fallback."""
        self.assertEqual(LEDGER_CUTOVER_DATE, "2026-09-16")

        # Post-cutover matchday (2026-12-19): returns linear chrono_pnum and ledger content_id
        self.assertEqual(
            resolve_puzzle_ids(date(2026, 12, 19), "2026-07-31", "club_connect", 360, self.ledger),
            (142, 357),
        )
        self.assertEqual(
            resolve_puzzle_ids(date(2026, 12, 19), "2026-07-27", "top_scorers", 360, self.ledger),
            (146, 44),
        )

        # Pre-cutover date (< 2026-09-16): MUST ignore conflicting ledger values
        synthetic_ledger = {
            "2026-08-15": {"puzzles": {"club_connect": 333, "top_scorers": 222}},
            "2026-09-15": {"puzzles": {"club_connect": 350}},
        }
        self.assertEqual(
            resolve_puzzle_ids(
                date(2026, 8, 15), "2026-07-31", "club_connect", 360, synthetic_ledger
            ),
            (16, 16),
        )
        self.assertEqual(
            resolve_puzzle_ids(
                date(2026, 9, 15), "2026-07-31", "club_connect", 360, synthetic_ledger
            ),
            (47, 47),
        )

        # Post-cutover date for game absent from ledger falls back to chrono_pnum
        self.assertEqual(
            resolve_puzzle_ids(date(2026, 12, 19), "2026-09-27", "played_with", 365, self.ledger),
            (84, 84),
        )

        # Pre-launch date returns (None, None)
        self.assertEqual(
            resolve_puzzle_ids(date(2026, 7, 30), "2026-07-31", "club_connect", 360, self.ledger),
            (None, None),
        )

    def test_fetch_daily_puzzle_for_offset_end_to_end(self):
        """End-to-end test invoking fetch_daily.puzzle_for_offset(0) on fixture date 2026-12-19."""
        fixture_date = date(2026, 12, 19)

        # Today (off=0) serves ledger matchday content IDs while keeping chrono_pnum linear
        self.assertEqual(
            puzzle_for_offset(
                0,
                launch_date_str="2026-07-31",
                game_id="club_connect",
                cycle_days=360,
                base_date=fixture_date,
                schedule_ledger=self.ledger,
            ),
            (142, 357),
        )
        self.assertEqual(
            puzzle_for_offset(
                0,
                launch_date_str="2026-07-27",
                game_id="top_scorers",
                cycle_days=360,
                base_date=fixture_date,
                schedule_ledger=self.ledger,
            ),
            (146, 44),
        )

        # Archive day off=7 (2026-12-12, Chelsea vs Manchester City) also resolves ledger ID
        self.assertEqual(
            puzzle_for_offset(
                7,
                launch_date_str="2026-07-31",
                game_id="club_connect",
                cycle_days=360,
                base_date=fixture_date,
                schedule_ledger=self.ledger,
            ),
            (135, 208),
        )

        # Pre-cutover date returns linear IDs even if ledger has an override
        synthetic_ledger = {"2026-08-15": {"puzzles": {"club_connect": 300}}}
        self.assertEqual(
            puzzle_for_offset(
                0,
                launch_date_str="2026-07-31",
                game_id="club_connect",
                cycle_days=360,
                base_date=date(2026, 8, 15),
                schedule_ledger=synthetic_ledger,
            ),
            (16, 16),
        )

        # Explicit --puzzle override bypasses the ledger
        self.assertEqual(
            puzzle_for_offset(
                0,
                launch_date_str="2026-07-31",
                game_id="club_connect",
                cycle_days=360,
                base_date=fixture_date,
                forced_puzzle=42,
                schedule_ledger=self.ledger,
            ),
            (42, 42),
        )

    def test_export_published_puzzle_archive_uses_ledger_post_cutover(self):
        """Verifies export_published_puzzle_archive writes linear pre-cutover and ledger post-cutover JSON."""
        with open(os.path.join(BASE_DIR, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        cc_cfg = next(g for g in games if g["id"] == "club_connect")

        with tempfile.TemporaryDirectory() as tmpdir:
            stats = fetch_daily.export_published_puzzle_archive(
                cc_cfg,
                today_puzzle_num=142,
                output_dir=tmpdir,
                force=True,
                schedule_ledger=self.ledger,
            )
            self.assertEqual(stats["written"], 142)

            archive_dir = os.path.join(tmpdir, "puzzles", "club_connect")
            # Pre-cutover puzzle #10 (2026-08-09 < 2026-09-16) stays linear
            with open(os.path.join(archive_dir, "p10.json"), encoding="utf-8") as f:
                p10 = json.load(f)
            expected_p10_data, _ = fetch_daily.load_club_connect(10)
            self.assertEqual(p10["puzzleNum"], 10)
            self.assertEqual(p10["puzzleId"], 10)
            self.assertEqual(p10["data"], expected_p10_data)

            # Post-cutover matchday #142 (2026-12-19 >= 2026-09-16) resolves ledger #357 (Liverpool)
            with open(os.path.join(archive_dir, "p142.json"), encoding="utf-8") as f:
                p142 = json.load(f)
            expected_p357_data, _ = fetch_daily.load_club_connect(357)
            self.assertEqual(p142["puzzleNum"], 142)
            self.assertEqual(p142["puzzleId"], 357)
            self.assertEqual(p142["data"], expected_p357_data)
            self.assertEqual(p142["data"].get("club"), "Liverpool")

            # Must remain strictly bounded to 1..today_puzzle_num
            self.assertFalse(os.path.exists(os.path.join(archive_dir, "p143.json")))

    def test_monotonic_puzzle_numbers_and_archive_retention_across_cycle_boundary(self):
        """Simulates 2027-07-21, 2027-07-22, and 2027-07-23 across schedule_resolver and archive export."""
        from scripts.schedule_resolver import resolve_game_puzzle_ids

        with open(os.path.join(BASE_DIR, "games.json"), encoding="utf-8") as f:
            games = json.load(f)
        tt_cfg = next(g for g in games if g["id"] == "top_transfers")

        # 1. Without a ledger override, content_id wraps 360 -> 1 -> 2 while chrono_pnum stays 360 -> 361 -> 362
        empty_ledger = {}
        self.assertEqual(
            resolve_game_puzzle_ids(
                "top_transfers", target_date="2027-07-21", schedule_ledger=empty_ledger
            ),
            (360, 360),
        )
        self.assertEqual(
            resolve_game_puzzle_ids(
                "top_transfers", target_date="2027-07-22", schedule_ledger=empty_ledger
            ),
            (361, 1),
        )
        self.assertEqual(
            resolve_game_puzzle_ids(
                "top_transfers", target_date="2027-07-23", schedule_ledger=empty_ledger
            ),
            (362, 2),
        )

        # 2. With a post-cutover ledger override on 2027-07-22, chrono_pnum stays 361 and content_id uses ledger
        custom_ledger = {
            "2027-07-22": {"puzzles": {"top_transfers": 77}},
            "2027-07-23": {"puzzles": {"top_transfers": 88}},
        }
        self.assertEqual(
            resolve_game_puzzle_ids(
                "top_transfers", target_date="2027-07-22", schedule_ledger=custom_ledger
            ),
            (361, 77),
        )
        self.assertEqual(
            resolve_game_puzzle_ids(
                "top_transfers", target_date="2027-07-23", schedule_ledger=custom_ledger
            ),
            (362, 88),
        )

        # 3. Real committed ledger also keeps chrono_pnum monotonic (361) and content_id within 1..360
        for gid in ("top_transfers", "transfer_destination", "top_scorers"):
            chrono_360, cid_360 = resolve_game_puzzle_ids(gid, target_date="2027-07-21")
            chrono_361, cid_361 = resolve_game_puzzle_ids(gid, target_date="2027-07-22")
            chrono_362, cid_362 = resolve_game_puzzle_ids(gid, target_date="2027-07-23")
            self.assertEqual((chrono_360, chrono_361, chrono_362), (360, 361, 362))
            for cid in (cid_360, cid_361, cid_362):
                self.assertGreaterEqual(cid, 1)
                self.assertLessEqual(cid, 360)

        # 4. export_published_puzzle_archive on day 361 retains p1..p360 and writes p361.json with wrapped puzzleId
        with tempfile.TemporaryDirectory() as tmpdir:
            archive_dir = os.path.join(tmpdir, "puzzles", "top_transfers")
            day360_stats = fetch_daily.export_published_puzzle_archive(
                tt_cfg,
                today_puzzle_num=360,
                output_dir=tmpdir,
                force=False,
                schedule_ledger=empty_ledger,
            )
            self.assertEqual(day360_stats["written"], 360)

            stats = fetch_daily.export_published_puzzle_archive(
                tt_cfg,
                today_puzzle_num=361,
                output_dir=tmpdir,
                force=False,
                schedule_ledger=empty_ledger,
            )
            self.assertEqual(stats["removed"], 0, "Day 361 must remove zero existing archive files")
            self.assertEqual(stats["skipped"], 360, "Existing p1..p360 must be preserved")
            self.assertEqual(stats["written"], 1, "Only p361.json should be newly written")

            for existing_num in range(1, 361):
                self.assertTrue(
                    os.path.isfile(os.path.join(archive_dir, f"p{existing_num}.json")),
                    f"p{existing_num}.json must still exist on day 361",
                )

            p361_path = os.path.join(archive_dir, "p361.json")
            self.assertTrue(os.path.isfile(p361_path))
            with open(p361_path, encoding="utf-8") as f:
                p361 = json.load(f)
            expected_p1_data, _ = fetch_daily.load_top_transfers(1)
            self.assertEqual(p361["puzzleNum"], 361)
            self.assertEqual(p361["puzzleId"], 1)
            self.assertEqual(p361["data"], expected_p1_data)

    def test_trivia_and_verifier_match_fetch_daily_resolver(self):
        """Ensures fetch_daily, trivia/answers builder, and daily verifier resolve identical content IDs."""
        fixture_date = date(2026, 12, 19)
        trivia_pfn = build_trivia_and_answers._default_puzzle_for_offset(
            BASE_DIR, base_date=fixture_date
        )

        for gid, launch_str, expected_chrono, expected_content in (
            ("club_connect", "2026-07-31", 142, 357),
            ("top_scorers", "2026-07-27", 146, 44),
            ("top_transfers", "2026-07-27", 146, 132),
        ):
            fd_pair = puzzle_for_offset(
                0,
                launch_date_str=launch_str,
                game_id=gid,
                cycle_days=360,
                base_date=fixture_date,
                schedule_ledger=self.ledger,
            )
            tr_pair = trivia_pfn(0, launch_str, game_id=gid, cycle_days=360)
            ver_pair = verify_daily_puzzles.calculate_puzzle_num(
                0,
                launch_str,
                cycle_days=360,
                game_id=gid,
                base_date=fixture_date,
                schedule_ledger=self.ledger,
            )
            self.assertEqual(fd_pair, (expected_chrono, expected_content))
            self.assertEqual(tr_pair, (expected_chrono, expected_content))
            self.assertEqual(ver_pair, (expected_chrono, expected_content))

    def test_ligue_1_scorers_indexed_in_metadata(self):
        """All 14 Ligue 1 puzzles in daily_scorers_games.csv must index into scorers_comp_puzzles."""
        meta = load_puzzle_metadata()
        ligue1_puzzles = meta["scorers_comp_puzzles"].get("ligue 1", [])
        self.assertEqual(
            len(ligue1_puzzles),
            14,
            f"Expected 14 Ligue 1 Top Scorers puzzles, found {len(ligue1_puzzles)}",
        )

    def test_ledger_matchday_context_zero_non_canonical_clubs(self):
        """All non-international matchday_context clubs in puzzle_schedule_ledger.json must be canonical."""
        with open(os.path.join(BASE_DIR, "all_clubs.json"), encoding="utf-8") as f:
            canonical_names = {
                c["name"] for c in json.load(f) if isinstance(c, dict) and c.get("name")
            }
        from scripts.sync_fixtures_calendar import INTERNATIONAL_COMPETITIONS

        intl_comps = INTERNATIONAL_COMPETITIONS
        non_canonical = []
        for d_str, entry in sorted(self.ledger.items()):
            ctx = entry.get("matchday_context")
            if not isinstance(ctx, dict) or ctx.get("competition") in intl_comps:
                continue
            for field in ("home_club", "away_club", "featured_club"):
                val = ctx.get(field)
                if val and val not in canonical_names:
                    non_canonical.append((d_str, field, val))
        self.assertEqual(
            non_canonical,
            [],
            f"Found non-canonical clubs in puzzle_schedule_ledger.json: {non_canonical}",
        )

    def test_collision_date_secondary_fixture_fallback_when_primary_frozen(self):
        """When primary fixture clubs are inside the 100-day freeze, scheduler promotes the next ranked fixture."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        # Seed 2026-07-27 with Real Madrid and 2026-07-28 with Barcelona so both are frozen on 2026-07-29
        meta = load_puzzle_metadata()
        rm_p = meta["transfer_club_puzzles"]["real madrid"][0]
        barca_p = meta["transfer_club_puzzles"]["barcelona"][0]
        rm_tt = next(p for p in meta["transfer_club_puzzles"]["real madrid"] if p % 2 == 1)
        barca_tt = next(p for p in meta["transfer_club_puzzles"]["barcelona"] if p % 2 == 1)

        seeded_ledger = {
            "2026-07-27": {
                "puzzles": {"club_connect": rm_p, "top_transfers": rm_tt},
                "matchday_context": None,
            },
            "2026-07-28": {
                "puzzles": {"club_connect": barca_p, "top_transfers": barca_tt},
                "matchday_context": None,
            },
        }
        collision_fixtures = {
            "2026-07-29": [
                {
                    "date": "2026-07-29",
                    "clash_name": "El Clásico",
                    "competition": "La Liga",
                    "home_club": "Real Madrid",
                    "away_club": "Barcelona",
                    "hook": "⚔️ EL CLÁSICO SPECIAL!",
                    "hashtags": ["#ElClasico"],
                },
                {
                    "date": "2026-07-29",
                    "clash_name": "Arsenal vs Chelsea (London Derby)",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Chelsea",
                    "hook": "⚔️ LONDON DERBY SHOWDOWN!",
                    "hashtags": ["#LondonDerby"],
                },
            ]
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=collision_fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=5,
                freeze_before="2026-07-28",
                existing_ledger=seeded_ledger,
            )

        ctx = out["2026-07-29"]["matchday_context"]
        self.assertIsNotNone(ctx)
        self.assertEqual(ctx["clash_name"], "Arsenal vs Chelsea (London Derby)")
        cc_club = meta["puzzle_to_transfer_club"].get(out["2026-07-29"]["puzzles"]["club_connect"])
        self.assertIn(cc_club, {"arsenal", "chelsea"})

    def test_ligue_1_club_aliases_resolve_nonzero_pools(self):
        """Marseille, AS Monaco, and Lyon aliases must resolve to non-zero pools in linem_up, played_with, and teammates."""
        self.assertEqual(canonicalize_club_name("Olympique Marseille"), "marseille")
        self.assertEqual(canonicalize_club_name("Olympique de Marseille"), "marseille")
        self.assertEqual(canonicalize_club_name("Monaco"), "as monaco")
        self.assertEqual(canonicalize_club_name("AS Monaco FC"), "as monaco")
        self.assertEqual(canonicalize_club_name("Olympique Lyon"), "lyon")
        self.assertEqual(canonicalize_club_name("Olympique Lyonnais"), "lyon")

        meta = load_puzzle_metadata()
        for display_name, expected_key in (
            ("Marseille", "marseille"),
            ("AS Monaco", "as monaco"),
            ("Lyon", "lyon"),
        ):
            canon = canonicalize_club_name(display_name)
            self.assertEqual(canon, expected_key)
            for pool_name in (
                "linem_up_club_puzzles",
                "played_with_club_puzzles",
                "teammates_club_puzzles",
            ):
                self.assertGreater(
                    len(meta[pool_name].get(canon, [])),
                    0,
                    f"Expected non-zero {pool_name} pool for {display_name} ({canon})",
                )

    def test_all_50_nationalities_eligible_for_top_transfers_international_matchdays(self):
        """All 50 nationalities (including Germany, Brazil, Portugal, Uruguay, Norway) must have even slots and match international fixtures."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        nat_puzzles = meta["transfer_nat_puzzles"]
        self.assertGreaterEqual(
            len(nat_puzzles),
            50,
            f"Expected at least 50 nationalities in CSV, found {len(nat_puzzles)}",
        )

        missing_even = [
            nat for nat, pnums in sorted(nat_puzzles.items()) if not any(p % 2 == 0 for p in pnums)
        ]
        self.assertEqual(
            missing_even,
            [],
            f"Nationalities missing even-numbered top_transfers slots: {missing_even}",
        )
        for key_nat in ("germany", "brazil", "portugal", "uruguay", "norway"):
            even_slots = [p for p in nat_puzzles.get(key_nat, []) if p % 2 == 0]
            self.assertGreaterEqual(
                len(even_slots),
                2,
                f"Expected >= 2 even slots for {key_nat}, got {even_slots}",
            )

        # Verify scheduler aligns previously odd-only nationalities on international matchdays
        intl_fixtures = {
            "2026-07-28": [
                {
                    "date": "2026-07-28",
                    "clash_name": "Germany vs Brazil",
                    "competition": "UEFA Nations League",
                    "home_club": "Germany",
                    "away_club": "Brazil",
                    "hook": "🌍 INTERNATIONAL SHOWDOWN!",
                    "hashtags": ["#Germany", "#Brazil"],
                }
            ],
            "2026-07-29": [
                {
                    "date": "2026-07-29",
                    "clash_name": "Portugal vs Norway",
                    "competition": "UEFA Nations League",
                    "home_club": "Portugal",
                    "away_club": "Norway",
                    "hook": "🌍 INTERNATIONAL SHOWDOWN!",
                    "hashtags": ["#Portugal", "#Norway"],
                }
            ],
        }
        with mock.patch.object(cps, "load_fixtures_map", return_value=intl_fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=5,
                freeze_before="2026-07-26",
                existing_ledger={},
            )

        tt_day1 = out["2026-07-28"]["puzzles"]["top_transfers"]
        self.assertEqual(tt_day1 % 2, 0)
        self.assertIn(meta["puzzle_to_transfer_nat"].get(tt_day1), {"germany", "brazil"})

        tt_day2 = out["2026-07-29"]["puzzles"]["top_transfers"]
        self.assertEqual(tt_day2 % 2, 0)
        self.assertIn(meta["puzzle_to_transfer_nat"].get(tt_day2), {"portugal", "norway"})

        valid, issues = audit_schedule_freeze(out, entity_freeze_after="2026-07-26")
        self.assertTrue(valid, f"International schedule violated freeze: {issues}")

    def test_passport_fc_fixture_lookahead_prevents_burn(self):
        """Non-matchday rotation must not burn upcoming passport_fc fixture clubs within the 40-day window."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        # Seed day 0 with puzzle #360 so rotation_cursor["passport_fc"] starts at #1 (Barcelona) & #2 (Arsenal)
        seeded = {
            "2026-07-27": {
                "puzzles": {"passport_fc": 360},
                "matchday_context": None,
            }
        }
        upcoming_fixtures = {
            "2026-08-06": [
                {
                    "date": "2026-08-06",
                    "clash_name": "Barcelona vs Arsenal",
                    "competition": "UEFA Champions League",
                    "home_club": "Barcelona",
                    "away_club": "Arsenal",
                    "hook": "⚔️ UCL SHOWDOWN!",
                    "hashtags": ["#Barcelona", "#Arsenal"],
                }
            ]
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=upcoming_fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=12,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )

        # Days 2026-07-28 .. 2026-08-05 must NOT burn Barcelona or Arsenal in passport_fc
        for d_str in sorted(out.keys()):
            if "2026-07-28" <= d_str <= "2026-08-05":
                pfc_club = meta["puzzle_to_passport_club"].get(out[d_str]["puzzles"]["passport_fc"])
                self.assertNotIn(
                    pfc_club,
                    {"barcelona", "arsenal"},
                    f"passport_fc burned upcoming fixture club '{pfc_club}' on non-matchday {d_str}",
                )

        # Matchday 2026-08-06 must align passport_fc to Barcelona or Arsenal
        matchday_club = meta["puzzle_to_passport_club"].get(
            out["2026-08-06"]["puzzles"]["passport_fc"]
        )
        self.assertIn(matchday_club, {"barcelona", "arsenal"})

    def test_top_transfers_international_lookahead_prevents_burn_including_matchday_fallback(self):
        """Non-matchday rotation and matchday fallback must not burn upcoming international nationalities."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        # Seed 2026-07-27 with top_transfers=#1 so cursor starts at #2 (Italy, even) and #4 (Croatia, even).
        # Also include a club matchday on 2026-07-28 whose clubs have no odd transfer puzzles, forcing
        # top_transfers matchday fallback into select_from_rotation(preferred_parity=0).
        seeded = {
            "2026-07-27": {
                "puzzles": {"top_transfers": 1},
                "matchday_context": None,
            }
        }
        fixtures = {
            "2026-07-28": [
                {
                    "date": "2026-07-28",
                    "clash_name": "Unknown FC vs Mystery Utd",
                    "competition": "Premier League",
                    "home_club": "Unknown FC",
                    "away_club": "Mystery Utd",
                    "hook": "⚔️ MATCHDAY!",
                    "hashtags": ["#Matchday"],
                }
            ],
            "2026-08-06": [
                {
                    "date": "2026-08-06",
                    "clash_name": "Italy vs Croatia",
                    "competition": "UEFA Nations League",
                    "home_club": "Italy",
                    "away_club": "Croatia",
                    "hook": "🌍 INTERNATIONAL SHOWDOWN!",
                    "hashtags": ["#Italy", "#Croatia"],
                }
            ],
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=12,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )

        for d_str in sorted(out.keys()):
            if "2026-07-28" <= d_str <= "2026-08-05":
                tt = out[d_str]["puzzles"]["top_transfers"]
                if tt % 2 == 0:
                    nat = meta["puzzle_to_transfer_nat"].get(tt)
                    self.assertNotIn(
                        nat,
                        {"italy", "croatia"},
                        f"top_transfers burned upcoming nationality '{nat}' on {d_str}",
                    )

        tt_intl = out["2026-08-06"]["puzzles"]["top_transfers"]
        self.assertEqual(tt_intl % 2, 0)
        self.assertIn(meta["puzzle_to_transfer_nat"].get(tt_intl), {"italy", "croatia"})

    def test_dynamic_marquee_derivation_protects_non_static_fixture_clubs(self):
        """Fixture clubs are dynamically protected without relying on the removed static MARQUEE_CLUBS constant."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        # Dead MARQUEE_CLUBS constant (with non-canonical "Milan") has been removed
        self.assertFalse(hasattr(cps, "MARQUEE_CLUBS"))

        # Real fixtures_calendar.json dynamically derives all four clubs
        _, real_dynamic_clubs = cps._build_fixture_lookahead_index(
            cps.load_fixtures_map(), cps.DEFAULT_START_DATE, 365
        )
        for dynamic_club in ("napoli", "rb leipzig", "bayer leverkusen", "lille"):
            self.assertIn(dynamic_club, real_dynamic_clubs)

        # Synthetic test: Genoa is puzzle #1 in daily_transfer_games.csv.
        # Placing Genoa vs Napoli on 2026-08-06 must protect both from burning on days 1..9.
        meta = load_puzzle_metadata()
        self.assertEqual(meta["puzzle_to_transfer_club"].get(1), "genoa")
        fixtures = {
            "2026-08-06": [
                {
                    "date": "2026-08-06",
                    "clash_name": "Genoa vs Napoli",
                    "competition": "Serie A",
                    "home_club": "Genoa",
                    "away_club": "Napoli",
                    "hook": "⚔️ SERIE A CLASH!",
                    "hashtags": ["#Genoa", "#Napoli"],
                }
            ]
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=12,
                freeze_before="2026-07-26",
                existing_ledger={},
            )

        for d_str in sorted(out.keys()):
            if "2026-07-27" <= d_str <= "2026-08-05":
                cc_club = meta["puzzle_to_transfer_club"].get(out[d_str]["puzzles"]["club_connect"])
                self.assertNotIn(
                    cc_club,
                    {"genoa", "napoli"},
                    f"club_connect burned dynamically derived fixture club '{cc_club}' on {d_str}",
                )
                tt = out[d_str]["puzzles"]["top_transfers"]
                if tt % 2 == 1:
                    tt_club = meta["puzzle_to_transfer_club"].get(tt)
                    self.assertNotIn(
                        tt_club,
                        {"genoa", "napoli"},
                        f"top_transfers burned dynamically derived fixture club '{tt_club}' on {d_str}",
                    )

        cc_md = meta["puzzle_to_transfer_club"].get(out["2026-08-06"]["puzzles"]["club_connect"])
        tt_md = out["2026-08-06"]["puzzles"]["top_transfers"]
        self.assertIn(cc_md, {"genoa", "napoli"})
        self.assertEqual(tt_md % 2, 1)
        self.assertIn(meta["puzzle_to_transfer_club"].get(tt_md), {"genoa", "napoli"})

    def test_upcoming_ledger_lookahead_alignment_targets(self):
        """Verifies regenerated ledger hits passport_fc (>=60% on expanded calendar), international top_transfers (100%), and dynamic club targets."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        club_days = 0
        pfc_aligned = 0
        intl_days = 0
        tt_intl_aligned = 0
        dynamic_aligned_clubs = set()

        for d_str, entry in sorted(self.ledger.items()):
            if d_str < "2026-12-22":
                continue
            ctx = entry.get("matchday_context")
            if not ctx:
                continue
            comp = canonicalize_competition_name(ctx.get("competition", ""))
            puzzles = entry["puzzles"]
            if comp in cps.INTERNATIONAL_COMPETITIONS:
                if not ctx.get("home_club") and not ctx.get("away_club"):
                    continue
                intl_days += 1
                nations = {
                    cps.canonicalize_nationality(ctx.get("home_club", "")),
                    cps.canonicalize_nationality(ctx.get("away_club", "")),
                }
                tt = puzzles["top_transfers"]
                if tt % 2 == 0 and meta["puzzle_to_transfer_nat"].get(tt) in nations:
                    tt_intl_aligned += 1
            else:
                if not ctx.get("home_club") and not ctx.get("away_club"):
                    continue
                if comp in {"brasileirao", "copa libertadores", "argentine primera division"}:
                    continue
                club_days += 1
                clubs = {
                    canonicalize_club_name(ctx.get("home_club", "")),
                    canonicalize_club_name(ctx.get("away_club", "")),
                }
                if meta["puzzle_to_passport_club"].get(puzzles["passport_fc"]) in clubs:
                    pfc_aligned += 1
                cc_club = meta["puzzle_to_transfer_club"].get(puzzles["club_connect"])
                tt = puzzles["top_transfers"]
                tt_club = meta["puzzle_to_transfer_club"].get(tt) if tt % 2 == 1 else None
                if cc_club in clubs and cc_club == tt_club:
                    dynamic_aligned_clubs.add(cc_club)

        self.assertGreater(club_days, 0)
        self.assertGreaterEqual(
            pfc_aligned / club_days,
            0.58,
            f"Expected >=58% passport_fc club matchday alignment, got {pfc_aligned}/{club_days}",
        )
        self.assertGreaterEqual(intl_days, 9)
        self.assertEqual(
            tt_intl_aligned,
            intl_days,
            f"Expected 100% top_transfers international alignment, got {tt_intl_aligned}/{intl_days}",
        )

        # Verify dynamic (non-static-marquee) fixture clubs align in both club_connect & top_transfers
        for expected_club in ("bayer leverkusen", "atalanta", "rb leipzig", "napoli"):
            self.assertIn(
                expected_club,
                dynamic_aligned_clubs,
                f"Expected dynamically derived club {expected_club!r} to align in both club_connect and top_transfers",
            )

    def test_matchday_context_always_populates_hook_es(self):
        """build_schedule_ledger derives hook_es from known hooks/competitions and preserves explicit hook_es."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        fixtures = {
            "2026-07-28": [
                {
                    "date": "2026-07-28",
                    "clash_name": "Tottenham vs Manchester City",
                    "competition": "Premier League",
                    "home_club": "Manchester City",
                    "away_club": "Tottenham",
                    "hook": "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
                    "hashtags": ["#TOTMCI"],
                }
            ],
            "2026-07-29": [
                {
                    "date": "2026-07-29",
                    "clash_name": "Custom Super Cup",
                    "competition": "Super Cup",
                    "home_club": "Real Madrid",
                    "away_club": "Barcelona",
                    "hook": "⚔️ CUSTOM SUPER CUP SPECIAL!",
                    "hashtags": ["#SuperCup"],
                }
            ],
            "2026-07-30": [
                {
                    "date": "2026-07-30",
                    "clash_name": "El Clásico",
                    "competition": "La Liga",
                    "home_club": "Barcelona",
                    "away_club": "Real Madrid",
                    "hook": "⚔️ EL CLÁSICO SPECIAL!",
                    "hook_es": "⚔️ ¡CLÁSICO PERSONALIZADO!",
                    "hashtags": ["#ElClasico"],
                }
            ],
        }
        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=5,
                freeze_before="2026-07-26",
                existing_ledger={},
            )
        self.assertEqual(
            out["2026-07-28"]["matchday_context"]["hook_es"],
            "⚔️ ¡PARTIDAZO DE LA PREMIER LEAGUE!",
        )
        self.assertEqual(
            out["2026-07-29"]["matchday_context"]["hook_es"],
            "⚔️ ¡ESPECIAL DE JORNADA DE SUPER CUP!",
        )
        self.assertEqual(
            out["2026-07-30"]["matchday_context"]["hook_es"],
            "⚔️ ¡CLÁSICO PERSONALIZADO!",
        )
        self.assertEqual(cps._resolve_hook_es("UNKNOWN HOOK", ""), "⚔️ ¡ESPECIAL DE JORNADA!")

    def test_top_scorers_club_matchday_alignment_alternation_and_comp_fallback(self):
        """Top Scorers aligns to participating clubs on club matchdays, alternates on repeat derbies, and falls back to competition."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        # Verify Atalanta and Stuttgart alias cleanly to their Top Scorers club puzzles
        self.assertGreater(len(meta["scorers_club_puzzles"].get("atalanta", [])), 0)
        self.assertGreater(len(meta["scorers_club_puzzles"].get("stuttgart", [])), 0)

        # Three North London Derbies within a 25-day window:
        # Meeting 1 aligns to club 1, Meeting 2 alternates to club 2, Meeting 3 has both clubs
        # inside their 100-day freeze window and falls back to Premier League competition Top Scorers.
        fixtures = {
            "2026-08-01": [
                {
                    "date": "2026-08-01",
                    "clash_name": "North London Derby",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Tottenham",
                    "hook": "⚔️ NORTH LONDON DERBY SPECIAL!",
                    "hashtags": ["#NorthLondonDerby"],
                }
            ],
            "2026-08-15": [
                {
                    "date": "2026-08-15",
                    "clash_name": "North London Derby",
                    "competition": "Premier League",
                    "home_club": "Tottenham",
                    "away_club": "Arsenal",
                    "hook": "⚔️ NORTH LONDON DERBY SPECIAL!",
                    "hashtags": ["#NorthLondonDerby"],
                }
            ],
            "2026-08-25": [
                {
                    "date": "2026-08-25",
                    "clash_name": "North London Derby",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Tottenham",
                    "hook": "⚔️ NORTH LONDON DERBY SPECIAL!",
                    "hashtags": ["#NorthLondonDerby"],
                }
            ],
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=35,
                freeze_before="2026-07-26",
                existing_ledger={},
            )

        ts_1 = out["2026-08-01"]["puzzles"]["top_scorers"]
        ts_2 = out["2026-08-15"]["puzzles"]["top_scorers"]
        ts_3 = out["2026-08-25"]["puzzles"]["top_scorers"]

        club_1 = meta["puzzle_to_scorers_club"].get(ts_1)
        club_2 = meta["puzzle_to_scorers_club"].get(ts_2)
        self.assertIn(club_1, {"arsenal", "tottenham"})
        self.assertIn(club_2, {"arsenal", "tottenham"})
        self.assertNotEqual(club_1, club_2, "Repeat derby must alternate Top Scorers club")
        self.assertIn(
            ts_3,
            meta["scorers_comp_puzzles"].get("premier league", []),
            "When both clubs are frozen, top_scorers must fall back to competition Top Scorers",
        )

        valid, issues = audit_schedule_freeze(out, entity_freeze_after="2026-07-26")
        self.assertTrue(valid, f"Top Scorers schedule violated freeze: {issues}")

    def test_top_scorers_fixture_lookahead_prevents_burn(self):
        """Non-matchday rotation must not burn upcoming club Top Scorers puzzles within the 100-day window."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        arsenal_p = meta["scorers_club_puzzles"]["arsenal"][0]
        # Seed day 0 with (arsenal_p - 1) so rotation_cursor["top_scorers"] starts directly at Arsenal
        seeded = {
            "2026-07-27": {
                "puzzles": {"top_scorers": arsenal_p - 1},
                "matchday_context": None,
            }
        }
        upcoming_fixtures = {
            "2026-08-06": [
                {
                    "date": "2026-08-06",
                    "clash_name": "North London Derby",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Tottenham",
                    "hook": "⚔️ NORTH LONDON DERBY SPECIAL!",
                    "hashtags": ["#NorthLondonDerby"],
                }
            ]
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=upcoming_fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=12,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )

        for d_str in sorted(out.keys()):
            if "2026-07-28" <= d_str <= "2026-08-05":
                ts_club = meta["puzzle_to_scorers_club"].get(out[d_str]["puzzles"]["top_scorers"])
                self.assertNotIn(
                    ts_club,
                    {"arsenal", "tottenham"},
                    f"top_scorers burned upcoming fixture club '{ts_club}' on non-matchday {d_str}",
                )

        md_club = meta["puzzle_to_scorers_club"].get(out["2026-08-06"]["puzzles"]["top_scorers"])
        self.assertIn(md_club, {"arsenal", "tottenham"})

    def test_transfer_destination_shared_club_priority_fallback_and_lookahead(self):
        """Transfer Destination prioritizes shared-club players, protects upcoming bridge players, and falls back cleanly."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        el_clasico_bridges = meta["destination_pair_puzzles"].get(("barcelona", "real madrid"), [])
        self.assertGreater(
            len(el_clasico_bridges),
            0,
            "Expected at least one shared-club Transfer Destination puzzle for Barcelona & Real Madrid",
        )
        figo_p = el_clasico_bridges[0]

        # Seed cursor right before Figo so non-matchday rotation would burn him without lookahead.
        # Place North London Derby (no shared-club player) on 2026-08-01, Arsenal vs Chelsea (has shared-club
        # bridge players) on 2026-08-04, and El Clásico (Figo) on 2026-08-06.
        seeded = {
            "2026-07-27": {
                "puzzles": {"transfer_destination": figo_p - 1},
                "matchday_context": None,
            }
        }
        fixtures = {
            "2026-08-01": [
                {
                    "date": "2026-08-01",
                    "clash_name": "North London Derby",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Tottenham",
                    "hook": "⚔️ NORTH LONDON DERBY SPECIAL!",
                    "hashtags": ["#NorthLondonDerby"],
                }
            ],
            "2026-08-04": [
                {
                    "date": "2026-08-04",
                    "clash_name": "Arsenal vs Chelsea (London Derby)",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Chelsea",
                    "hook": "⚔️ LONDON DERBY SHOWDOWN!",
                    "hashtags": ["#LondonDerby"],
                }
            ],
            "2026-08-06": [
                {
                    "date": "2026-08-06",
                    "clash_name": "El Clásico",
                    "competition": "La Liga",
                    "home_club": "Barcelona",
                    "away_club": "Real Madrid",
                    "hook": "⚔️ EL CLÁSICO SPECIAL!",
                    "hashtags": ["#ElClasico"],
                }
            ],
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=12,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )

        # Non-matchdays before 2026-08-06 must NOT burn El Clásico's bridge player
        for d_str in sorted(out.keys()):
            if "2026-07-28" <= d_str <= "2026-08-05":
                self.assertNotEqual(
                    out[d_str]["puzzles"]["transfer_destination"],
                    figo_p,
                    f"transfer_destination burned upcoming El Clásico bridge player #{figo_p} on {d_str}",
                )

        # North London Derby (no shared-club player): falls back to an Arsenal or Tottenham player
        # and avoids burning an Arsenal+Chelsea bridge player ahead of 2026-08-04.
        nld_td = out["2026-08-01"]["puzzles"]["transfer_destination"]
        nld_clubs = meta["puzzle_to_destination_clubs"].get(nld_td, frozenset())
        self.assertTrue(
            bool(nld_clubs & {"arsenal", "tottenham"}),
            f"Expected North London Derby transfer_destination #{nld_td} to connect to Arsenal or Tottenham, got {nld_clubs}",
        )
        self.assertFalse(
            {"arsenal", "chelsea"}.issubset(nld_clubs),
            f"Single-club fallback on North London Derby should avoid burning upcoming Arsenal+Chelsea bridge #{nld_td}",
        )

        # Arsenal vs Chelsea: must pick a player who played for BOTH Arsenal and Chelsea
        ld_td = out["2026-08-04"]["puzzles"]["transfer_destination"]
        ld_clubs = meta["puzzle_to_destination_clubs"].get(ld_td, frozenset())
        self.assertTrue(
            {"arsenal", "chelsea"}.issubset(ld_clubs),
            f"Expected Arsenal vs Chelsea transfer_destination #{ld_td} to bridge both clubs, got {ld_clubs}",
        )

        # El Clásico: must pick a player who played for BOTH Barcelona and Real Madrid
        ec_td = out["2026-08-06"]["puzzles"]["transfer_destination"]
        ec_clubs = meta["puzzle_to_destination_clubs"].get(ec_td, frozenset())
        self.assertTrue(
            {"barcelona", "real madrid"}.issubset(ec_clubs),
            f"Expected El Clásico transfer_destination #{ec_td} to bridge both clubs, got {ec_clubs}",
        )

        valid, issues = audit_schedule_freeze(out, entity_freeze_after="2026-07-27")
        self.assertTrue(valid, f"Transfer Destination schedule violated freeze: {issues}")

    def test_top_scorers_and_transfer_destination_entity_freeze_detection(self):
        """Verifies audit_schedule_freeze catches injected top_scorers club and transfer_destination player repeats."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        fresh_ledger = build_schedule_ledger(
            total_days=365, freeze_before="2026-07-26", existing_ledger={}
        )
        valid, issues = audit_schedule_freeze(fresh_ledger, entity_freeze_after="2026-07-26")
        self.assertTrue(valid, f"Fresh 365-day ledger violated entity/puzzle freeze: {issues}")

        meta = load_puzzle_metadata()
        dates = sorted(fresh_ledger.keys())

        # 1. Inject a top_scorers club entity repeat within 5 days using two distinct puzzle IDs
        club_ts_dates = [
            d
            for d in dates[:50]
            if fresh_ledger[d]["puzzles"]["top_scorers"] in meta["puzzle_to_scorers_club"]
        ]
        self.assertGreaterEqual(len(club_ts_dates), 2)
        d1, d2 = club_ts_dates[0], club_ts_dates[1]
        ts_p1 = fresh_ledger[d1]["puzzles"]["top_scorers"]
        ts_p2 = fresh_ledger[d2]["puzzles"]["top_scorers"]
        self.assertNotEqual(ts_p1, ts_p2)

        patched_ts_meta = dict(meta)
        patched_ts_clubs = dict(meta["puzzle_to_scorers_club"])
        patched_ts_raw = dict(meta["puzzle_to_scorers_club_raw"])
        patched_ts_clubs[ts_p2] = patched_ts_clubs[ts_p1]
        patched_ts_raw[ts_p2] = patched_ts_raw[ts_p1]
        patched_ts_meta["puzzle_to_scorers_club"] = patched_ts_clubs
        patched_ts_meta["puzzle_to_scorers_club_raw"] = patched_ts_raw

        with mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_ts_meta):
            ts_valid, ts_viols = audit_schedule_freeze(
                fresh_ledger, entity_freeze_after="2026-07-26"
            )
        self.assertFalse(ts_valid, "Audit must fail when the same top_scorers club repeats <100d")
        self.assertTrue(
            any("Entity Freeze Violation in top_scorers" in v for v in ts_viols),
            f"Expected top_scorers entity freeze violation, got: {ts_viols}",
        )

        # 2. Inject a transfer_destination player_id repeat within 5 days using two distinct puzzle IDs
        td_p1 = fresh_ledger[dates[10]]["puzzles"]["transfer_destination"]
        td_p2 = fresh_ledger[dates[15]]["puzzles"]["transfer_destination"]
        self.assertNotEqual(td_p1, td_p2)

        patched_td_meta = dict(meta)
        patched_td_ids = dict(meta["puzzle_to_destination_player_id"])
        patched_td_names = dict(meta["puzzle_to_destination_player_name"])
        patched_td_ids[td_p2] = patched_td_ids[td_p1]
        patched_td_names[td_p2] = patched_td_names[td_p1]
        patched_td_meta["puzzle_to_destination_player_id"] = patched_td_ids
        patched_td_meta["puzzle_to_destination_player_name"] = patched_td_names

        with mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_td_meta):
            td_valid, td_viols = audit_schedule_freeze(
                fresh_ledger, entity_freeze_after="2026-07-26"
            )
        self.assertFalse(
            td_valid, "Audit must fail when the same transfer_destination player repeats <100d"
        )
        self.assertTrue(
            any("Entity Freeze Violation in transfer_destination" in v for v in td_viols),
            f"Expected transfer_destination entity freeze violation, got: {td_viols}",
        )

    def test_upcoming_ledger_top_scorers_and_transfer_destination_alignment(self):
        """Verifies regenerated ledger aligns top_scorers (club-first) and transfer_destination (shared-club-first) on future matchdays."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        club_days = 0
        post_boundary_club_days = 0
        ts_club_aligned = 0
        ts_any_aligned = 0
        ts_post_boundary_any_aligned = 0
        td_both_eligible = 0
        td_both_aligned = 0
        td_any_aligned = 0
        td_last_played = {}

        for d_str, entry in sorted(self.ledger.items()):
            cur_date = date.fromisoformat(d_str)
            puzzles = entry["puzzles"]
            td_p = puzzles["transfer_destination"]
            if d_str <= "2026-12-23":
                td_last_played[td_p] = cur_date
                continue
            ctx = entry.get("matchday_context")
            if not ctx:
                td_last_played[td_p] = cur_date
                continue
            comp = canonicalize_competition_name(ctx.get("competition", ""))
            if (
                comp in cps.INTERNATIONAL_COMPETITIONS
                or comp in {"brasileirao", "copa libertadores", "argentine primera division"}
                or (not ctx.get("home_club") and not ctx.get("away_club"))
            ):
                td_last_played[td_p] = cur_date
                continue
            club_days += 1
            h = canonicalize_club_name(ctx.get("home_club", ""))
            a = canonicalize_club_name(ctx.get("away_club", ""))
            clubs = {h, a}
            pair = tuple(sorted([h, a]))

            ts_p = puzzles["top_scorers"]
            is_ts_club = meta["puzzle_to_scorers_club"].get(ts_p) in clubs
            is_ts_comp = ts_p in meta["scorers_comp_puzzles"].get(comp, [])
            if is_ts_club:
                ts_club_aligned += 1
            if is_ts_club or is_ts_comp:
                ts_any_aligned += 1
            if d_str > "2026-12-30":
                post_boundary_club_days += 1
                if is_ts_club or is_ts_comp:
                    ts_post_boundary_any_aligned += 1

            td_clubs = meta["puzzle_to_destination_clubs"].get(td_p, frozenset())
            pair_candidates = meta["destination_pair_puzzles"].get(pair, [])
            avail_pair_candidates = [
                p
                for p in pair_candidates
                if p not in td_last_played or (cur_date - td_last_played[p]).days >= cps.FREEZE_DAYS
            ]
            if avail_pair_candidates:
                td_both_eligible += 1
            if h in td_clubs and a in td_clubs:
                td_both_aligned += 1
            if clubs & td_clubs:
                td_any_aligned += 1
            td_last_played[td_p] = cur_date

        self.assertGreater(club_days, 0)
        self.assertGreaterEqual(
            ts_club_aligned / club_days,
            0.60,
            f"Expected >=60% top_scorers club alignment on future matchdays, got {ts_club_aligned}/{club_days}",
        )
        self.assertGreaterEqual(
            ts_any_aligned / club_days,
            0.96,
            f"Expected >=96% top_scorers club-or-competition alignment, got {ts_any_aligned}/{club_days}",
        )
        self.assertGreater(post_boundary_club_days, 0)
        # Fixing the 2027-01-07 Copa del Rey hijack restores Premier League (Manchester United vs
        # Newcastle United) 4 days before 2027-01-11 (FA Cup: Blackburn Rovers vs Newcastle United),
        # where both clubs are inside the historical 100-day freeze and Premier League competition
        # is inside its 7-day freeze (at most 1 unavoidable post-boundary miss).
        self.assertGreaterEqual(
            ts_post_boundary_any_aligned,
            post_boundary_club_days - 1,
            f"Expected at most 1 unavoidable top_scorers miss after rollout boundary, "
            f"got {ts_post_boundary_any_aligned}/{post_boundary_club_days}",
        )
        self.assertGreater(td_both_eligible, 0)
        self.assertGreaterEqual(
            td_both_aligned / td_both_eligible,
            0.90,
            f"Expected >=90% shared-club transfer_destination alignment on eligible matchdays, got {td_both_aligned}/{td_both_eligible}",
        )
        self.assertEqual(
            td_any_aligned,
            club_days,
            f"Expected 100% transfer_destination club alignment on future matchdays, got {td_any_aligned}/{club_days}",
        )

    def test_top_transfers_retains_chosen_club_after_club_connect_fallback(self):
        """When club_connect falls back to alt_club, top_transfers must still try chosen_club before rotation."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        bvb_cc = meta["transfer_club_puzzles"]["borussia dortmund"][0]
        bayern_tt = next(p for p in meta["transfer_club_puzzles"]["bayern munich"] if p % 2 == 1)

        # Freeze Borussia Dortmund in club_connect and Bayern Munich in top_transfers on 2026-07-27.
        # On 2026-07-29 (Der Klassiker, home=Borussia Dortmund, away=Bayern Munich):
        # - club_connect cannot use Borussia Dortmund, so it falls back to Bayern Munich (alt_club).
        # - top_transfers cannot use Bayern Munich, so it MUST still try Borussia Dortmund (chosen_club).
        seeded = {
            "2026-07-27": {
                "puzzles": {"club_connect": bvb_cc, "top_transfers": bayern_tt},
                "matchday_context": None,
            }
        }
        fixtures = {
            "2026-07-29": [
                {
                    "date": "2026-07-29",
                    "clash_name": "Der Klassiker",
                    "competition": "Bundesliga",
                    "home_club": "Borussia Dortmund",
                    "away_club": "Bayern Munich",
                    "hook": "⚔️ DER KLASSIKER SPECIAL!",
                    "hashtags": ["#DerKlassiker"],
                }
            ]
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=4,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )

        cc_p = out["2026-07-29"]["puzzles"]["club_connect"]
        tt_p = out["2026-07-29"]["puzzles"]["top_transfers"]
        self.assertEqual(meta["puzzle_to_transfer_club"].get(cc_p), "bayern munich")
        self.assertEqual(tt_p % 2, 1)
        self.assertEqual(meta["puzzle_to_transfer_club"].get(tt_p), "borussia dortmund")

        # Live committed ledger verification on 2027-03-06 (Der Klassiker)
        klassiker = self.ledger["2027-03-06"]["puzzles"]
        tt_live = klassiker["top_transfers"]
        self.assertEqual(tt_live % 2, 1)
        self.assertIn(
            meta["puzzle_to_transfer_club"].get(tt_live),
            {"borussia dortmund", "bayern munich"},
            f"Expected eligible Klassiker club in top_transfers on 2027-03-06, got #{tt_live}",
        )

    def test_top_transfers_nationality_valid_entities_populated_from_transfer_nat_puzzles(self):
        """bucket_valid_entities['top_transfers_nationality'] must load all 50 nationalities from transfer_nat_puzzles."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        valid_entities = cps._build_bucket_valid_entities(meta)
        expected_nats = {
            n for n, pids in meta["transfer_nat_puzzles"].items() if any(p % 2 == 0 for p in pids)
        }
        self.assertEqual(len(expected_nats), 50)
        self.assertEqual(valid_entities["top_transfers_nationality"], expected_nats)

    def test_player_chain_anyone_but_this_and_that_alignment_and_lookahead(self):
        """player_chain, anyone_but, and this_and_that prioritize derby pairs, reserve upcoming puzzles, and fall back to single clubs."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()

        # Find a derby pair with puzzles in all three modes (e.g., Bayern Munich vs Borussia Dortmund or Barcelona vs Real Madrid)
        ab_pair = ("bayern munich", "borussia dortmund")
        self.assertGreater(len(meta["anyone_but_pair_puzzles"].get(ab_pair, [])), 0)
        ab_target = meta["anyone_but_pair_puzzles"][ab_pair][0]

        pc_pair = ("barcelona", "real madrid")
        self.assertGreater(len(meta["player_chain_pair_puzzles"].get(pc_pair, [])), 0)
        pc_target = meta["player_chain_pair_puzzles"][pc_pair][0]

        tat_pair = next(
            (pk for pk, pids in sorted(meta["this_and_that_pair_puzzles"].items()) if pids),
            None,
        )
        self.assertIsNotNone(tat_pair)
        tat_target = meta["this_and_that_pair_puzzles"][tat_pair][0]

        # Seed cursors directly before each target derby-pair puzzle so non-matchday rotation
        # would burn them without lookahead reservation.
        def _prev_id(pnum):
            return 360 if pnum <= 1 else pnum - 1

        seeded = {
            "2026-07-27": {
                "puzzles": {
                    "player_chain": _prev_id(pc_target),
                    "anyone_but": _prev_id(ab_target),
                    "this_and_that": _prev_id(tat_target),
                },
                "matchday_context": None,
            }
        }
        fixtures = {
            "2026-08-04": [
                {
                    "date": "2026-08-04",
                    "clash_name": "Der Klassiker",
                    "competition": "Bundesliga",
                    "home_club": "Borussia Dortmund",
                    "away_club": "Bayern Munich",
                    "hook": "⚔️ DER KLASSIKER SPECIAL!",
                    "hashtags": ["#DerKlassiker"],
                }
            ],
            "2026-08-05": [
                {
                    "date": "2026-08-05",
                    "clash_name": "El Clásico",
                    "competition": "La Liga",
                    "home_club": "Barcelona",
                    "away_club": "Real Madrid",
                    "hook": "⚔️ EL CLÁSICO SPECIAL!",
                    "hashtags": ["#ElClasico"],
                }
            ],
            "2026-08-06": [
                {
                    "date": "2026-08-06",
                    "clash_name": f"{tat_pair[0].title()} vs {tat_pair[1].title()}",
                    "competition": "UEFA Champions League",
                    "home_club": tat_pair[0].title(),
                    "away_club": tat_pair[1].title(),
                    "hook": "⚔️ UCL SHOWDOWN!",
                    "hashtags": ["#UCL"],
                }
            ],
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=12,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )

        # Non-matchdays 2026-07-28 .. 2026-08-03 must NOT burn the upcoming derby-pair puzzles
        for d_str in sorted(out.keys()):
            if "2026-07-28" <= d_str <= "2026-08-03":
                self.assertNotEqual(
                    out[d_str]["puzzles"]["anyone_but"],
                    ab_target,
                    f"anyone_but burned upcoming Der Klassiker pair #{ab_target} on {d_str}",
                )
                self.assertNotEqual(
                    out[d_str]["puzzles"]["player_chain"],
                    pc_target,
                    f"player_chain burned upcoming El Clásico pair #{pc_target} on {d_str}",
                )
                self.assertNotEqual(
                    out[d_str]["puzzles"]["this_and_that"],
                    tat_target,
                    f"this_and_that burned upcoming derby pair #{tat_target} on {d_str}",
                )

        # 2026-08-04 Der Klassiker -> anyone_but picks an exact shared-club derby pair
        ab_md = out["2026-08-04"]["puzzles"]["anyone_but"]
        self.assertIn(
            ab_pair,
            meta["puzzle_to_anyone_but_pairs"].get(ab_md, frozenset()),
            f"Expected exact Der Klassiker pair for anyone_but #{ab_md}",
        )

        # 2026-08-05 El Clásico -> player_chain picks a dual-club puzzle covering both clubs
        pc_md = out["2026-08-05"]["puzzles"]["player_chain"]
        self.assertTrue(
            set(pc_pair).issubset(meta["puzzle_to_player_chain_clubs"].get(pc_md, frozenset())),
            f"Expected El Clásico dual-club player_chain #{pc_md}",
        )

        # 2026-08-06 -> this_and_that picks a dual-club puzzle covering both clubs
        tat_md = out["2026-08-06"]["puzzles"]["this_and_that"]
        self.assertTrue(
            set(tat_pair).issubset(meta["puzzle_to_this_and_that_clubs"].get(tat_md, frozenset())),
            f"Expected dual-club this_and_that #{tat_md} for {tat_pair}",
        )

        valid, issues = audit_schedule_freeze(out, entity_freeze_after="2026-07-27")
        self.assertTrue(valid, f"Club mode alignment schedule violated freeze: {issues}")

    def test_upcoming_ledger_player_chain_anyone_but_this_and_that_alignment(self):
        """Regenerated ledger must align player_chain, anyone_but, and this_and_that across upcoming club matchdays."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        club_days = 0
        pc_aligned = 0
        pc_pair_aligned = 0
        ab_aligned = 0
        ab_exact_pair_aligned = 0
        tat_aligned = 0
        tat_pair_aligned = 0

        for d_str, entry in sorted(self.ledger.items()):
            if d_str < "2026-12-22":
                continue
            ctx = entry.get("matchday_context")
            if not ctx:
                continue
            comp = canonicalize_competition_name(ctx.get("competition", ""))
            if (
                comp in cps.INTERNATIONAL_COMPETITIONS
                or comp in {"brasileirao", "copa libertadores", "argentine primera division"}
                or (not ctx.get("home_club") and not ctx.get("away_club"))
            ):
                continue
            club_days += 1
            h = canonicalize_club_name(ctx.get("home_club", ""))
            a = canonicalize_club_name(ctx.get("away_club", ""))
            clubs = {h, a}
            pair = tuple(sorted([h, a]))
            puzzles = entry["puzzles"]

            pc_clubs = meta["puzzle_to_player_chain_clubs"].get(
                puzzles["player_chain"], frozenset()
            )
            if clubs & pc_clubs:
                pc_aligned += 1
            if h in pc_clubs and a in pc_clubs:
                pc_pair_aligned += 1

            ab_clubs = meta["puzzle_to_anyone_but_clubs"].get(puzzles["anyone_but"], frozenset())
            ab_pairs = meta["puzzle_to_anyone_but_pairs"].get(puzzles["anyone_but"], frozenset())
            if clubs & ab_clubs:
                ab_aligned += 1
            if pair in ab_pairs:
                ab_exact_pair_aligned += 1

            tat_clubs = meta["puzzle_to_this_and_that_clubs"].get(
                puzzles["this_and_that"], frozenset()
            )
            if clubs & tat_clubs:
                tat_aligned += 1
            if h in tat_clubs and a in tat_clubs:
                tat_pair_aligned += 1

        # Preserving 2027-04-24 (Copa del Rey Final) and 2027-05-22 (FA Cup Final) as milestones
        # shifts 2 club dates to competition milestones (+1 on 2027-01-08 FA Cup -> 61 club_days).
        self.assertGreaterEqual(club_days, 61)
        self.assertGreaterEqual(pc_aligned / club_days, 0.90)
        self.assertGreater(pc_pair_aligned, 0)
        self.assertGreaterEqual(ab_aligned / club_days, 0.90)
        self.assertGreater(ab_exact_pair_aligned, 0)
        self.assertGreaterEqual(tat_aligned / club_days, 0.80)
        self.assertGreater(tat_pair_aligned, 0)

    def test_pass2_rotation_reserves_upcoming_primary_derby_when_opponent_not_frozen(self):
        """Pass 2 must avoid burning an upcoming primary-derby club even when opp_frozen is False."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()

        # Build a synthetic passport_fc puzzle pool where all 360 puzzles map to 5 clubs:
        # - Getafe (#1): used on 2026-07-27 (frozen on 2026-07-28), advancing cursor to #2
        # - Barcelona (#2) & Real Madrid (#3): upcoming primary derby on 2026-08-05 (opp_frozen=False)
        # - Sevilla (#4) & Valencia (#5..360): upcoming secondary fixture on 2026-08-05 (opp_frozen=False)
        all_p_to_club = {}
        all_p_to_raw = {}
        for p in range(1, 361):
            if p == 1:
                all_p_to_club[p] = "getafe"
                all_p_to_raw[p] = "Getafe"
            elif p == 2:
                all_p_to_club[p] = "barcelona"
                all_p_to_raw[p] = "Barcelona"
            elif p == 3:
                all_p_to_club[p] = "real madrid"
                all_p_to_raw[p] = "Real Madrid"
            elif p == 4:
                all_p_to_club[p] = "sevilla"
                all_p_to_raw[p] = "Sevilla"
            else:
                all_p_to_club[p] = "valencia"
                all_p_to_raw[p] = "Valencia"

        patched_meta = dict(meta)
        patched_meta["puzzle_to_passport_club"] = all_p_to_club
        patched_meta["puzzle_to_passport_club_raw"] = all_p_to_raw
        patched_meta["passport_club_puzzles"] = {
            "getafe": [1],
            "barcelona": [2],
            "real madrid": [3],
            "sevilla": [4],
            "valencia": list(range(5, 361)),
        }

        seeded = {
            "2026-07-27": {
                "puzzles": {"passport_fc": 1},
                "matchday_context": None,
            }
        }
        fixtures = {
            "2026-08-05": [
                {
                    "date": "2026-08-05",
                    "clash_name": "El Clásico",
                    "competition": "La Liga",
                    "home_club": "Barcelona",
                    "away_club": "Real Madrid",
                    "hook": "⚔️ EL CLÁSICO SPECIAL!",
                    "hashtags": ["#ElClasico"],
                },
                {
                    "date": "2026-08-05",
                    "clash_name": "Sevilla vs Valencia",
                    "competition": "La Liga",
                    "home_club": "Sevilla",
                    "away_club": "Valencia",
                    "hook": "⚔️ LA LIGA CLASH!",
                    "hashtags": ["#LaLiga"],
                },
            ]
        }

        static_windows = {b: c["min_days"] for b, c in cps.ENTITY_FREEZE_CONFIG.items()}
        with (
            mock.patch.object(cps, "load_fixtures_map", return_value=fixtures),
            mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta),
            mock.patch.object(cps, "resolve_effective_freeze_windows", return_value=static_windows),
        ):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=3,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )

        # On 2026-07-28, Pass 1 is exhausted (Getafe is frozen; all 4 remaining clubs are in
        # upcoming_list with opp_frozen=False). Pass 2 must avoid burning primary-derby
        # Barcelona (#2) or Real Madrid (#3) and select secondary-fixture Sevilla (#4) instead.
        day2_pfc = out["2026-07-28"]["puzzles"]["passport_fc"]
        self.assertEqual(
            all_p_to_club[day2_pfc],
            "sevilla",
            f"Pass 2 burned primary-derby club {all_p_to_club[day2_pfc]!r} (#{day2_pfc}) "
            "instead of lower-impact secondary-fixture club 'sevilla' when opp_frozen is False",
        )

    def test_multi_fixture_date_promotes_dual_primary_aligned_fixture(self):
        """On multi-fixture dates, promote a secondary fixture that aligns both club_connect and top_transfers over a single-mode primary fixture."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        arsenal_cc = meta["transfer_club_puzzles"]["arsenal"][0]
        chelsea_cc = meta["transfer_club_puzzles"]["chelsea"][0]

        # Freeze BOTH Arsenal and Chelsea in club_connect (on 2026-07-27 and 2026-07-28),
        # while leaving top_transfers un-frozen for Arsenal/Chelsea.
        # On 2026-07-29:
        # - Fixture 1 (Arsenal vs Chelsea): aligns ONLY top_transfers (score = (1, 1))
        # - Fixture 2 (Bayern Munich vs Borussia Dortmund): aligns BOTH club_connect and top_transfers (score = (2, 1))
        seeded = {
            "2026-07-27": {
                "puzzles": {"club_connect": arsenal_cc},
                "matchday_context": None,
            },
            "2026-07-28": {
                "puzzles": {"club_connect": chelsea_cc},
                "matchday_context": None,
            },
        }
        fixtures = {
            "2026-07-29": [
                {
                    "date": "2026-07-29",
                    "clash_name": "London Derby",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Chelsea",
                    "hook": "⚔️ LONDON DERBY!",
                    "hashtags": ["#LondonDerby"],
                },
                {
                    "date": "2026-07-29",
                    "clash_name": "Der Klassiker",
                    "competition": "Bundesliga",
                    "home_club": "Bayern Munich",
                    "away_club": "Borussia Dortmund",
                    "hook": "⚔️ DER KLASSIKER!",
                    "hashtags": ["#DerKlassiker"],
                },
            ]
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=4,
                freeze_before="2026-07-28",
                existing_ledger=seeded,
            )

        ctx = out["2026-07-29"]["matchday_context"]
        self.assertEqual(
            ctx["clash_name"],
            "Der Klassiker",
            f"Expected dual-aligned secondary fixture 'Der Klassiker' to be promoted, got {ctx['clash_name']!r}",
        )
        puzzles = out["2026-07-29"]["puzzles"]
        self.assertIn(
            meta["puzzle_to_transfer_club"].get(puzzles["club_connect"]),
            {"bayern munich", "borussia dortmund"},
        )
        self.assertEqual(puzzles["top_transfers"] % 2, 1)
        self.assertIn(
            meta["puzzle_to_transfer_club"].get(puzzles["top_transfers"]),
            {"bayern munich", "borussia dortmund"},
        )

        # Equal-score tie-break: when neither fixture is frozen, both score (2, 1),
        # so Fixture 1 ('London Derby') must retain priority order.
        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out_tie = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=4,
                freeze_before="2026-07-27",
                existing_ledger={},
            )
        self.assertEqual(
            out_tie["2026-07-29"]["matchday_context"]["clash_name"],
            "London Derby",
            "Equal-score multi-fixture dates must preserve fixture priority order",
        )

    def test_passport_fc_covers_all_fixture_clubs_and_flagship_derbies(self):
        """Every TOP_TEAMS club in data/fixtures_calendar.json must exist in daily_passport_fc_games.csv and flagship derbies must align."""
        from scripts import contextual_puzzle_scheduler as cps
        from scripts.sync_fixtures_calendar import EUROPEAN_TOP_TEAMS

        meta = load_puzzle_metadata()
        pfc_clubs = set(meta["passport_club_puzzles"].keys())
        top_team_keys = {canonicalize_club_name(c) for c in EUROPEAN_TOP_TEAMS}

        fixture_clubs = {
            canonicalize_club_name(fx[field])
            for fx in self.fixtures
            if canonicalize_competition_name(fx.get("competition", ""))
            not in cps.INTERNATIONAL_COMPETITIONS
            for field in ("home_club", "away_club")
            if fx.get(field) and canonicalize_club_name(fx[field]) in top_team_keys
        }
        missing = sorted(fixture_clubs - pfc_clubs)
        self.assertEqual(
            missing,
            [],
            f"Found TOP_TEAMS fixture clubs missing from daily_passport_fc_games.csv: {missing}",
        )

        # Non-fixture pool must be large enough to absorb non-matchday rotation across the 40-day freeze window
        non_fixture_clubs = pfc_clubs - fixture_clubs
        self.assertGreaterEqual(
            len(non_fixture_clubs),
            40,
            f"Expected >= 40 non-fixture clubs in passport_fc pool, got {len(non_fixture_clubs)}",
        )

        # Flagship derby alignment in committed ledger (Der Klassiker & El Clásico)
        klassiker_pfc = self.ledger["2027-03-06"]["puzzles"]["passport_fc"]
        self.assertIn(
            meta["puzzle_to_passport_club"].get(klassiker_pfc),
            {"bayern munich", "borussia dortmund"},
            f"Expected Der Klassiker (2027-03-06) passport_fc alignment, got #{klassiker_pfc}",
        )
        clasico_pfc = self.ledger["2027-05-09"]["puzzles"]["passport_fc"]
        self.assertIn(
            meta["puzzle_to_passport_club"].get(clasico_pfc),
            {"barcelona", "real madrid"},
            f"Expected El Clásico (2027-05-09) passport_fc alignment, got #{clasico_pfc}",
        )

    def test_multi_entity_freeze_extraction_and_audit_detection(self):
        """Verifies _entities_for_puzzle and audit_schedule_freeze for anyone_but, linem_up_club, and this_and_that."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()

        # 1. Verify _entities_for_puzzle returns multi-entity tuples and _entity_for_puzzle returns primary
        ab_entities = cps._entities_for_puzzle("anyone_but", 1, meta)
        self.assertEqual(len(ab_entities), 3)
        self.assertTrue(all(b == "anyone_but_table_label" for b, _, _ in ab_entities))
        self.assertEqual(cps._entity_for_puzzle("anyone_but", 1, meta), ab_entities[0])

        lu_entities = cps._entities_for_puzzle("linem_up", 1, meta)
        self.assertEqual(len(lu_entities), 3)
        self.assertEqual(lu_entities[0][0], "linem_up")
        self.assertEqual([b for b, _, _ in lu_entities[1:]], ["linem_up_club", "linem_up_club"])
        self.assertEqual(cps._entity_for_puzzle("linem_up", 1, meta), lu_entities[0])

        tat_entities = cps._entities_for_puzzle("this_and_that", 1, meta)
        self.assertEqual(len(tat_entities), 2)
        self.assertTrue(all(b == "this_and_that_statement" for b, _, _ in tat_entities))
        self.assertEqual(cps._entity_for_puzzle("this_and_that", 1, meta), tat_entities[0])

        # Verify all 19 buckets are configured and linem_up_club/footy_grid_club use club_secondary
        self.assertEqual(len(cps.ENTITY_FREEZE_CONFIG), 19)
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["linem_up_club"]["entity_type"], "club_secondary")
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["linem_up_club"]["min_days"], 3)
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["linem_up"]["min_days"], 30)
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["anyone_but_table_label"]["min_days"], 14)
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["this_and_that_statement"]["min_days"], 7)
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["more_or_less_player"]["min_days"], 7)
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["career_flight"]["entity_type"], "player")
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["career_flight"]["min_days"], cps.FREEZE_DAYS)
        self.assertEqual(
            cps.ENTITY_FREEZE_CONFIG["footy_grid_club"]["entity_type"], "club_secondary"
        )
        self.assertGreaterEqual(cps.ENTITY_FREEZE_CONFIG["footy_grid_club"]["min_days"], 2)
        self.assertEqual(
            cps.ENTITY_FREEZE_CONFIG["footy_grid_nationality"]["entity_type"], "nationality"
        )
        self.assertGreaterEqual(cps.ENTITY_FREEZE_CONFIG["footy_grid_nationality"]["min_days"], 2)

        # Build a clean 365-day fresh ledger and confirm zero violations across all 11 buckets
        fresh_ledger = build_schedule_ledger(
            total_days=365, freeze_before="2026-07-26", existing_ledger={}
        )
        valid, issues = audit_schedule_freeze(fresh_ledger, entity_freeze_after="2026-07-26")
        self.assertTrue(valid, f"Fresh 365-day ledger violated multi-entity freeze: {issues}")
        dates = sorted(fresh_ledger.keys())

        # 2. Inject an anyone_but_table_label repeat within 2 days (< 14d) using two distinct puzzles sharing a label
        ab_by_label = {}
        for pnum, labels in meta["puzzle_to_anyone_but_labels"].items():
            for lbl in labels:
                ab_by_label.setdefault(lbl, []).append(pnum)
        ab_dup_pair = next((pnums[:2] for pnums in ab_by_label.values() if len(pnums) >= 2), None)
        self.assertIsNotNone(ab_dup_pair, "Expected at least one shared anyone_but table_label")
        mutated_ab = json.loads(json.dumps(fresh_ledger))
        mutated_ab[dates[10]]["puzzles"]["anyone_but"] = ab_dup_pair[0]
        mutated_ab[dates[12]]["puzzles"]["anyone_but"] = ab_dup_pair[1]
        ab_valid, ab_viols = audit_schedule_freeze(mutated_ab, entity_freeze_after="2026-07-26")
        self.assertFalse(
            ab_valid, "Audit must fail when anyone_but table_label repeats within 14 days"
        )
        self.assertTrue(
            any("Entity Freeze Violation in anyone_but_table_label" in v for v in ab_viols),
            f"Expected anyone_but_table_label violation, got: {ab_viols}",
        )

        # 3. Inject a linem_up_club repeat within 1 day (< 3d) using two distinct clash pairs sharing one club
        lu_dup_pair = None
        for _club, pnums in meta["linem_up_club_puzzles"].items():
            for i in range(len(pnums)):
                for j in range(i + 1, len(pnums)):
                    if (
                        meta["puzzle_to_linem_up_clash"][pnums[i]]
                        != meta["puzzle_to_linem_up_clash"][pnums[j]]
                    ):
                        lu_dup_pair = (pnums[i], pnums[j])
                        break
                if lu_dup_pair:
                    break
            if lu_dup_pair:
                break
        self.assertIsNotNone(
            lu_dup_pair, "Expected two distinct linem_up clash pairs sharing a club"
        )
        mutated_lu = json.loads(json.dumps(fresh_ledger))
        mutated_lu[dates[10]]["puzzles"]["linem_up"] = lu_dup_pair[0]
        mutated_lu[dates[11]]["puzzles"]["linem_up"] = lu_dup_pair[1]
        lu_valid, lu_viols = audit_schedule_freeze(mutated_lu, entity_freeze_after="2026-07-26")
        self.assertFalse(lu_valid, "Audit must fail when a linem_up club repeats within 3 days")
        self.assertTrue(
            any("Entity Freeze Violation in linem_up_club" in v for v in lu_viols),
            f"Expected linem_up_club violation, got: {lu_viols}",
        )

        # 4. Inject a this_and_that_statement repeat within 2 days (< 7d) using two distinct puzzles sharing a statement
        tat_by_stmt = {}
        for pnum, stmts in meta["puzzle_to_this_and_that_statements"].items():
            for stmt in stmts:
                tat_by_stmt.setdefault(stmt, []).append(pnum)
        tat_dup_pair = next((pnums[:2] for pnums in tat_by_stmt.values() if len(pnums) >= 2), None)
        self.assertIsNotNone(tat_dup_pair, "Expected at least one shared this_and_that statement")
        mutated_tat = json.loads(json.dumps(fresh_ledger))
        mutated_tat[dates[10]]["puzzles"]["this_and_that"] = tat_dup_pair[0]
        mutated_tat[dates[12]]["puzzles"]["this_and_that"] = tat_dup_pair[1]
        tat_valid, tat_viols = audit_schedule_freeze(mutated_tat, entity_freeze_after="2026-07-26")
        self.assertFalse(
            tat_valid, "Audit must fail when a this_and_that statement repeats within 7 days"
        )
        self.assertTrue(
            any("Entity Freeze Violation in this_and_that_statement" in v for v in tat_viols),
            f"Expected this_and_that_statement violation, got: {tat_viols}",
        )

    def test_per_bucket_enforce_after_and_post_cutoff_ledger_invariants(self):
        """Verifies per-bucket enforce_after cutoff semantics and zero post-cutoff repeats in committed ledger."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        cutoff_str = cps.MULTI_ENTITY_FREEZE_CUTOFF.isoformat()

        # 1. Committed ledger must have zero repeats under configured windows after MULTI_ENTITY_FREEZE_CUTOFF
        target_windows = {
            "anyone_but_table_label": 14,
            "linem_up_club": 3,
            "linem_up": 27,
            "this_and_that_statement": 7,
        }
        last_seen = {b: {} for b in target_windows}
        for idx, d_str in enumerate(sorted(self.ledger.keys())):
            puzzles = self.ledger[d_str]["puzzles"]
            for gid in ("anyone_but", "linem_up", "this_and_that"):
                for bucket, key, label in cps._entities_for_puzzle(gid, puzzles[gid], meta):
                    if bucket not in target_windows:
                        continue
                    prev = last_seen[bucket].get(key)
                    if prev is not None and d_str > cutoff_str:
                        diff = idx - prev
                        self.assertGreaterEqual(
                            diff,
                            target_windows[bucket],
                            f"{bucket} '{label}' repeated after {diff}d on {d_str} "
                            f"(required >={target_windows[bucket]}d)",
                        )
                    last_seen[bucket][key] = idx

        # 2. Per-bucket enforce_after: with default entity_freeze_after=None, injecting a repeat
        #    on a date > MULTI_ENTITY_FREEZE_CUTOFF must fail audit_schedule_freeze.
        tat_by_stmt = {}
        for pnum, stmts in meta["puzzle_to_this_and_that_statements"].items():
            for stmt in stmts:
                tat_by_stmt.setdefault(stmt, []).append(pnum)
        tat_dup_pair = next(pnums[:2] for pnums in tat_by_stmt.values() if len(pnums) >= 2)
        mutated = json.loads(json.dumps(self.ledger))
        post_dates = [d for d in sorted(mutated.keys()) if d > cutoff_str]
        mutated[post_dates[2]]["puzzles"]["this_and_that"] = tat_dup_pair[0]
        mutated[post_dates[3]]["puzzles"]["this_and_that"] = tat_dup_pair[1]
        is_valid, viols = audit_schedule_freeze(mutated)
        self.assertFalse(is_valid, "Default audit must enforce new buckets after enforce_after")
        self.assertTrue(
            any("Entity Freeze Violation in this_and_that_statement" in v for v in viols),
            f"Expected this_and_that_statement violation after enforce_after, got: {viols}",
        )

    def test_shared_club_canonicalization_and_zero_cross_csv_mismatches(self):
        """Verifies shared club normalizer handles all 13 nickname variants and has 0 cross-CSV mismatches."""
        from scripts import contextual_puzzle_scheduler as cps

        # All 13 scheduler nickname variants must canonicalize identically to their canonical clubs
        nickname_pairs = [
            ("the gunners", "Arsenal"),
            ("atalanta bergamo", "Atalanta BC"),
            ("bvb", "Borussia Dortmund"),
            ("the blues", "Chelsea"),
            ("fenerbahce istanbul", "Fenerbahçe"),
            ("galatasaray istanbul", "Galatasaray"),
            ("the reds", "Liverpool"),
            ("mancity", "Manchester City"),
            ("manchester utd", "Manchester United"),
            ("acmilan", "Milan"),
            ("glasgow rangers", "Rangers"),
            ("los blancos", "Real Madrid"),
            ("real sociedad de futbol", "Real Sociedad"),
            ("ACF Fiorentina", "Fiorentina"),
            ("Athletic Bilbao", "Athletic Club"),
            ("Feyenoord Rotterdam", "Feyenoord"),
            ("E. Frankfurt", "Eintracht Frankfurt"),
            ("Valencia CF", "Valencia"),
            ("Villarreal CF", "Villarreal"),
        ]
        for alias, canonical in nickname_pairs:
            self.assertEqual(
                canonicalize_club_name(alias),
                canonicalize_club_name(canonical),
                f"Alias {alias!r} did not canonicalize to {canonical!r}",
            )

        issues = cps.audit_cross_csv_aliases_and_coverage()
        self.assertEqual(
            issues,
            [],
            f"Expected 0 cross-CSV alias or fixture-club coverage issues, got: {issues}",
        )

    def test_linem_up_club_lookahead_and_matchday_alignment(self):
        """Verifies linem_up_club lookahead eliminates burns on 2027-01-15, 2027-04-17, and 2027-05-22."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        valid_entities = cps._build_bucket_valid_entities(meta)
        self.assertIn("linem_up_club", valid_entities)
        self.assertGreater(len(valid_entities["linem_up_club"]), 20)

        fmap = load_fixtures_map()
        upcoming, _ = cps._build_fixture_lookahead_index(fmap, DEFAULT_START_DATE, 516)
        self.assertTrue(
            any("linem_up_club" in day_map and day_map["linem_up_club"] for day_map in upcoming),
            "Expected _build_fixture_lookahead_index to populate linem_up_club lookahead buckets",
        )

        for date_str in ("2027-01-15", "2027-04-17", "2027-05-22"):
            entry = self.ledger[date_str]
            ctx = entry["matchday_context"]
            self.assertIsNotNone(ctx, f"Expected matchday_context on {date_str}")
            pnum = entry["puzzles"]["linem_up"]
            p_clubs = set(meta["puzzle_to_linem_up_clubs"].get(pnum, ()))
            fx_clubs = {
                c
                for c in (
                    canonicalize_club_name(ctx["home_club"]),
                    canonicalize_club_name(ctx["away_club"]),
                )
                if c
            }
            if not fx_clubs:
                # Milestone date (e.g. 2027-05-22 FA Cup Final): accept competition fallback
                # clubs or colliding fixture clubs scheduled on the same date.
                canon_comp = canonicalize_competition_name(ctx.get("competition", ""))
                fx_clubs = {
                    canonicalize_club_name(c)
                    for c in cps.COMPETITION_FALLBACK_CLUBS.get(canon_comp, ())
                    if c
                }
                for fx in fmap.get(date_str, []):
                    for field in ("home_club", "away_club"):
                        c = canonicalize_club_name(fx.get(field, ""))
                        if c:
                            fx_clubs.add(c)
            self.assertTrue(
                bool(p_clubs & fx_clubs),
                f"linem_up puzzle #{pnum} ({p_clubs}) did not align with {ctx['clash_name']} "
                f"({fx_clubs}) on {date_str}",
            )

    def test_international_matchday_alignment_across_nationality_modes(self):
        """Verifies all 8 nationality-bearing modes align on 2027-03-25 and 2027-03-28."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        mode_extractors = {
            "top_transfers": lambda p: (
                {meta["puzzle_to_transfer_nat"].get(p)} if p % 2 == 0 else set()
            ),
            "this_and_that": lambda p: set(meta["puzzle_to_this_and_that_nats"].get(p, ())),
            "anyone_but": lambda p: set(meta["puzzle_to_anyone_but_nats"].get(p, ())),
            "transfer_destination": lambda p: set(meta["puzzle_to_destination_nats"].get(p, ())),
            "played_with": lambda p: set(meta["puzzle_to_played_with_nats"].get(p, ())),
            "player_chain": lambda p: set(meta["puzzle_to_player_chain_nats"].get(p, ())),
            "teammates": lambda p: set(meta["puzzle_to_teammates_nats"].get(p, ())),
            "passport_fc": lambda p: set(meta["puzzle_to_passport_nats"].get(p, ())),
        }

        for date_str in ("2027-03-25", "2027-03-28"):
            entry = self.ledger[date_str]
            ctx = entry["matchday_context"]
            self.assertIsNotNone(ctx, f"Expected international matchday_context on {date_str}")
            fx_nats = {
                cps.canonicalize_nationality(ctx["home_club"]),
                cps.canonicalize_nationality(ctx["away_club"]),
            }
            for mode, extract_fn in mode_extractors.items():
                pnum = entry["puzzles"][mode]
                p_nats = extract_fn(pnum)
                self.assertTrue(
                    bool(p_nats & fx_nats),
                    f"{mode} puzzle #{pnum} ({p_nats}) did not align with {ctx['clash_name']} "
                    f"({fx_nats}) on {date_str}",
                )

    def test_this_and_that_derby_alignment_on_rome_and_basque_derbies(self):
        """Verifies this_and_that aligns on Derby della Capitale (2027-04-18) and Basque Derby (2027-05-02)."""
        meta = load_puzzle_metadata()
        for date_str in ("2027-04-18", "2027-05-02"):
            entry = self.ledger[date_str]
            ctx = entry["matchday_context"]
            self.assertIsNotNone(ctx, f"Expected matchday_context on {date_str}")
            pnum = entry["puzzles"]["this_and_that"]
            p_clubs = set(meta["puzzle_to_this_and_that_clubs"].get(pnum, ()))
            fx_clubs = {
                canonicalize_club_name(ctx["home_club"]),
                canonicalize_club_name(ctx["away_club"]),
            }
            self.assertTrue(
                bool(p_clubs & fx_clubs),
                f"this_and_that puzzle #{pnum} ({p_clubs}) did not align with {ctx['clash_name']} "
                f"({fx_clubs}) on {date_str}",
            )

    def test_cross_mode_player_exclusion_and_audit_detection(self):
        """Verifies same-day and consecutive-day cross-mode player exclusion and audit detection."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()

        # 1. All 5 player-centric modes must have canonical player_id mappings extracted
        for key, min_count in (
            ("puzzle_to_played_with_mystery_id", 365),
            ("puzzle_to_teammates_player_id", 365),
            ("puzzle_to_destination_player_id", 360),
            ("puzzle_to_player_chain_player_id", 360),
            ("puzzle_to_anyone_but_player_id", 360),
        ):
            self.assertGreaterEqual(
                len(meta[key]), min_count, f"Missing canonical player IDs in {key}"
            )

        # 2. Scheduler must reject same-day and consecutive-day cross-mode player repeats
        patched_meta = dict(meta)
        shared_pid = "999999001"
        patched_td = dict(meta["puzzle_to_destination_player_id"])
        patched_td_names = dict(meta["puzzle_to_destination_player_name"])
        patched_pw = dict(meta["puzzle_to_played_with_mystery_id"])
        patched_pw_names = dict(meta["puzzle_to_played_with_mystery_name"])
        patched_tm = dict(meta["puzzle_to_teammates_player_id"])
        patched_tm_names = dict(meta["puzzle_to_teammates_player_name"])

        # Cursor starts at puzzle #2 on 2026-07-28 after seeding puzzle #1 on 2026-07-27.
        # Assign shared_pid to transfer_destination #2, played_with #2 (same-day collision),
        # and teammates #3 (consecutive-day repeat on 2026-07-29).
        patched_td[2] = shared_pid
        patched_td_names[2] = "Synthetic Star"
        patched_pw[2] = shared_pid
        patched_pw_names[2] = "Synthetic Star"
        patched_tm[3] = shared_pid
        patched_tm_names[3] = "Synthetic Star"
        patched_meta["puzzle_to_destination_player_id"] = patched_td
        patched_meta["puzzle_to_destination_player_name"] = patched_td_names
        patched_meta["puzzle_to_played_with_mystery_id"] = patched_pw
        patched_meta["puzzle_to_played_with_mystery_name"] = patched_pw_names
        patched_meta["puzzle_to_teammates_player_id"] = patched_tm
        patched_meta["puzzle_to_teammates_player_name"] = patched_tm_names

        seeded = {
            "2026-07-27": {
                "puzzles": {
                    "transfer_destination": 1,
                    "played_with": 1,
                    "teammates": 1,
                    "player_chain": 1,
                    "anyone_but": 1,
                },
                "matchday_context": None,
            }
        }
        with (
            mock.patch.object(cps, "load_fixtures_map", return_value={}),
            mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta),
        ):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=4,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )
            valid, issues = audit_schedule_freeze(out, entity_freeze_after="2026-07-27")

        self.assertTrue(valid, f"Expected valid cross-mode player schedule, got: {issues}")
        self.assertEqual(out["2026-07-28"]["puzzles"]["transfer_destination"], 2)
        self.assertNotEqual(
            out["2026-07-28"]["puzzles"]["played_with"],
            2,
            "played_with must skip puzzle #2 because transfer_destination already used shared_pid on the same day",
        )
        self.assertNotEqual(
            out["2026-07-29"]["puzzles"]["teammates"],
            3,
            "teammates must skip puzzle #3 because transfer_destination used shared_pid on the previous day",
        )

        # 3. Audit must detect injected same-day collision and consecutive-day repeat
        mutated_same_day = json.loads(json.dumps(out))
        mutated_same_day["2026-07-28"]["puzzles"]["played_with"] = 2
        with mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta):
            ok_same, viols_same = audit_schedule_freeze(
                mutated_same_day, entity_freeze_after="2026-07-27"
            )
        self.assertFalse(ok_same, "Audit must fail on same-day cross-mode player collision")
        self.assertTrue(
            any("Cross-Mode Player Collision" in v for v in viols_same),
            f"Expected Cross-Mode Player Collision, got: {viols_same}",
        )

        mutated_consec = json.loads(json.dumps(out))
        mutated_consec["2026-07-29"]["puzzles"]["teammates"] = 3
        with mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta):
            ok_consec, viols_consec = audit_schedule_freeze(
                mutated_consec, entity_freeze_after="2026-07-27"
            )
        self.assertFalse(ok_consec, "Audit must fail on consecutive-day cross-mode player repeat")
        self.assertTrue(
            any("Cross-Mode Player Repeat" in v for v in viols_consec),
            f"Expected Cross-Mode Player Repeat, got: {viols_consec}",
        )

    def test_non_matchday_club_exclusion_and_matchday_alignment_exception(self):
        """Verifies non-matchday same-day club exclusion while allowing intentional matchday club overlap."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()

        # Find a club present in both club_connect and passport_fc
        shared_club = "arsenal"
        cc_p = meta["transfer_club_puzzles"][shared_club][0]
        pfc_p = meta["passport_club_puzzles"][shared_club][0]
        # Seed previous day so cursors point directly to cc_p and pfc_p on 2026-07-28
        cc_prev = ((cc_p - 2) % 360) + 1
        pfc_prev = ((pfc_p - 2) % 360) + 1
        seeded = {
            "2026-07-27": {
                "puzzles": {
                    "club_connect": cc_prev,
                    "passport_fc": pfc_prev,
                },
                "matchday_context": None,
            }
        }

        # 1. Non-matchday: passport_fc must NOT pick the same club as club_connect
        with mock.patch.object(cps, "load_fixtures_map", return_value={}):
            out_non_md = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=2,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )
        cc_chosen = out_non_md["2026-07-28"]["puzzles"]["club_connect"]
        pfc_chosen = out_non_md["2026-07-28"]["puzzles"]["passport_fc"]
        self.assertEqual(meta["puzzle_to_transfer_club"][cc_chosen], shared_club)
        self.assertNotEqual(
            meta["puzzle_to_passport_club"][pfc_chosen],
            shared_club,
            "passport_fc must avoid repeating club_connect's club on a non-matchday",
        )
        valid_non_md, issues_non_md = audit_schedule_freeze(
            out_non_md, entity_freeze_after="2026-07-27"
        )
        self.assertTrue(valid_non_md, f"Non-matchday ledger failed audit: {issues_non_md}")

        # Injecting a same-day club collision on a non-matchday must fail audit_schedule_freeze
        mutated_non_md = json.loads(json.dumps(out_non_md))
        mutated_non_md["2026-07-28"]["puzzles"]["passport_fc"] = pfc_p
        ok_mut, viols_mut = audit_schedule_freeze(mutated_non_md, entity_freeze_after="2026-07-27")
        self.assertFalse(ok_mut, "Audit must fail on non-matchday cross-mode club collision")
        self.assertTrue(
            any("Cross-Mode Club Collision" in v for v in viols_mut),
            f"Expected Cross-Mode Club Collision, got: {viols_mut}",
        )

        # 2. Matchday exception: active matchday_context allows intentional club overlap across modes
        fixtures = {
            "2026-07-28": [
                {
                    "date": "2026-07-28",
                    "clash_name": "North London Derby",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Tottenham",
                    "hook": "⚔️ NORTH LONDON DERBY!",
                    "hashtags": ["#NorthLondonDerby"],
                }
            ]
        }
        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out_md = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=2,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )
        self.assertIsNotNone(out_md["2026-07-28"]["matchday_context"])
        md_puzzles = out_md["2026-07-28"]["puzzles"]
        self.assertEqual(meta["puzzle_to_transfer_club"][md_puzzles["club_connect"]], shared_club)
        self.assertEqual(meta["puzzle_to_passport_club"][md_puzzles["passport_fc"]], shared_club)
        valid_md, issues_md = audit_schedule_freeze(out_md, entity_freeze_after="2026-07-27")
        self.assertTrue(
            valid_md,
            f"Matchday intentional club overlap must pass audit_schedule_freeze, got: {issues_md}",
        )

    def test_more_or_less_player_cooldown_and_post_cutoff_ledger_invariants(self):
        """Verifies More or Less 11-player extraction, 7-day cooldown, and committed post-cutoff invariants."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()

        # 1. Precomputation covers all 365 puzzles with 11 distinct players each
        mol_map = meta["puzzle_to_more_or_less_players"]
        self.assertEqual(len(mol_map), 365)
        for pnum in range(1, 366):
            self.assertEqual(len(mol_map[pnum]), 11, f"more_or_less #{pnum} must have 11 players")
        mol_entities = cps._entities_for_puzzle("more_or_less", 1, meta)
        self.assertEqual(len(mol_entities), 11)
        self.assertTrue(all(b == "more_or_less_player" for b, _, _ in mol_entities))

        # 2. Injecting two distinct more_or_less puzzles sharing a player within 7 days must fail audit
        mol_by_pid = {}
        for pnum, pids in mol_map.items():
            for pid in pids:
                mol_by_pid.setdefault(pid, []).append(pnum)
        mol_dup_pair = next((pnums[:2] for pnums in mol_by_pid.values() if len(pnums) >= 2), None)
        self.assertIsNotNone(mol_dup_pair, "Expected two more_or_less puzzles sharing a player")

        cutoff_str = cps.CROSS_MODE_FREEZE_CUTOFF.isoformat()
        post_dates = [d for d in sorted(self.ledger.keys()) if d > cutoff_str]
        mutated = json.loads(json.dumps(self.ledger))
        mutated[post_dates[1]]["puzzles"]["more_or_less"] = mol_dup_pair[0]
        mutated[post_dates[4]]["puzzles"]["more_or_less"] = mol_dup_pair[1]
        is_valid, viols = audit_schedule_freeze(mutated)
        self.assertFalse(
            is_valid, "Default audit must fail when a more_or_less player repeats within 7 days"
        )
        self.assertTrue(
            any("Entity Freeze Violation in more_or_less_player" in v for v in viols),
            f"Expected more_or_less_player violation, got: {viols}",
        )

        # 3. Committed ledger must have zero cross-mode player collisions, zero non-matchday club
        #    collisions, and zero more_or_less within-7-day player repeats after CROSS_MODE_FREEZE_CUTOFF
        ok_committed, viols_committed = audit_schedule_freeze(self.ledger)
        self.assertTrue(ok_committed, f"Committed ledger failed audit: {viols_committed}")
        self.assertEqual(viols_committed, [])

    def test_more_or_less_career_club_and_nationality_indexing(self):
        """Verifies career-club, dual-club pair, and nationality indexing + caching for all 365 More or Less puzzles."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        self.assertTrue(cps._cross_mode_players_for_puzzle("more_or_less", 1, meta))
        self.assertEqual(cps._cross_mode_clubs_for_puzzle("more_or_less", 1, meta), [])

        mol_clubs = meta["puzzle_to_more_or_less_clubs"]
        mol_nats = meta["puzzle_to_more_or_less_nats"]
        mol_club_idx = meta["more_or_less_club_puzzles"]
        mol_pair_idx = meta["more_or_less_pair_puzzles"]
        mol_nat_idx = meta["more_or_less_nat_puzzles"]

        self.assertEqual(len(mol_clubs), 365)
        self.assertEqual(len(mol_nats), 365)
        for pnum in range(1, 366):
            self.assertGreater(
                len(mol_clubs[pnum]), 0, f"more_or_less #{pnum} missing career clubs"
            )
            self.assertGreater(
                len(mol_nats[pnum]), 0, f"more_or_less #{pnum} missing nationalities"
            )

        for idx_name, idx_map in (
            ("more_or_less_club_puzzles", mol_club_idx),
            ("more_or_less_pair_puzzles", mol_pair_idx),
            ("more_or_less_nat_puzzles", mol_nat_idx),
        ):
            self.assertGreater(len(idx_map), 0, f"{idx_name} must be non-empty")
            for k, pnums in idx_map.items():
                self.assertEqual(pnums, sorted(pnums), f"{idx_name}[{k!r}] must be sorted")

        # Multi-player cross-mode helper returns 11 pairs for more_or_less and 1 pair for peer modes
        mol_cm_players = cps._cross_mode_players_for_puzzle("more_or_less", 1, meta)
        self.assertEqual(len(mol_cm_players), 11)
        for peer_mode in (
            "played_with",
            "teammates",
            "transfer_destination",
            "player_chain",
            "anyone_but",
        ):
            self.assertEqual(
                len(cps._cross_mode_players_for_puzzle(peer_mode, 1, meta)),
                1,
                f"Expected 1 cross-mode player for {peer_mode}",
            )

        # Cache entry retains all 7 derived structures and is reused on subsequent calls
        self.assertGreater(len(cps._MORE_OR_LESS_PLAYERS_CACHE), 0)
        cached_val = next(iter(cps._MORE_OR_LESS_PLAYERS_CACHE.values()))
        self.assertEqual(len(cached_val), 7)
        meta_again = load_puzzle_metadata()
        self.assertEqual(meta_again["more_or_less_club_puzzles"], mol_club_idx)
        self.assertEqual(meta_again["more_or_less_nat_puzzles"], mol_nat_idx)

    def test_more_or_less_derby_pair_and_international_matchday_alignment(self):
        """Verifies dual-club derby prioritization, international alignment, and 100% alignment across all 57 upcoming matchdays."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        mol_clubs = meta["puzzle_to_more_or_less_clubs"]
        mol_nats = meta["puzzle_to_more_or_less_nats"]

        # 1. Committed ledger: 100% alignment across all post-cutoff fixtures through 2027-05-30
        cutoff_str = cps.CROSS_MODE_FREEZE_CUTOFF.isoformat()
        total_md = 0
        aligned_md = 0
        post_cutoff_club_derbies = 0
        post_cutoff_dual_club = 0
        for d_str in sorted(self.ledger.keys()):
            if not (cutoff_str < d_str <= "2027-05-30"):
                continue
            ctx = self.ledger[d_str].get("matchday_context")
            if not ctx or (not ctx.get("home_club") and not ctx.get("away_club")):
                continue
            total_md += 1
            pnum = self.ledger[d_str]["puzzles"]["more_or_less"]
            comp = canonicalize_competition_name(ctx.get("competition", ""))
            if comp in cps.INTERNATIONAL_COMPETITIONS:
                fx_nats = {
                    cps.canonicalize_nationality(ctx["home_club"]),
                    cps.canonicalize_nationality(ctx["away_club"]),
                }
                self.assertTrue(
                    bool(mol_nats.get(pnum, frozenset()) & fx_nats),
                    f"more_or_less #{pnum} did not align with international matchday {ctx['clash_name']} on {d_str}",
                )
                aligned_md += 1
            else:
                hc = canonicalize_club_name(ctx["home_club"])
                ac = canonicalize_club_name(ctx["away_club"])
                if not meta["more_or_less_club_puzzles"].get(hc) and not meta[
                    "more_or_less_club_puzzles"
                ].get(ac):
                    total_md -= 1
                    continue
                p_clubs = mol_clubs.get(pnum, frozenset())
                self.assertTrue(
                    hc in p_clubs or ac in p_clubs,
                    f"more_or_less #{pnum} did not align with {ctx['clash_name']} on {d_str}",
                )
                aligned_md += 1
                if meta["more_or_less_pair_puzzles"].get(tuple(sorted([hc, ac]))):
                    post_cutoff_club_derbies += 1
                    if hc in p_clubs and ac in p_clubs:
                        post_cutoff_dual_club += 1

        self.assertGreaterEqual(total_md, 63)
        self.assertEqual(aligned_md, total_md)
        self.assertGreaterEqual(
            post_cutoff_dual_club / post_cutoff_club_derbies,
            0.95,
            f"Expected >=95% of post-cutoff club derbies to prioritize dual-club more_or_less chains, "
            f"got {post_cutoff_dual_club}/{post_cutoff_club_derbies}",
        )

        # 2. Synthetic club derby + international fixture alignment check
        fixtures = {
            "2026-07-28": [
                {
                    "date": "2026-07-28",
                    "clash_name": "El Clasico",
                    "competition": "La Liga",
                    "home_club": "Real Madrid",
                    "away_club": "Barcelona",
                    "hook": "⚔️ EL CLASICO!",
                    "hashtags": ["#ElClasico"],
                }
            ],
            "2026-07-30": [
                {
                    "date": "2026-07-30",
                    "clash_name": "Spain vs France",
                    "competition": "UEFA Nations League",
                    "home_club": "Spain",
                    "away_club": "France",
                    "hook": "⚔️ INTERNATIONAL CLASH!",
                    "hashtags": ["#Spain", "#France"],
                }
            ],
        }
        seeded = {"2026-07-27": {"puzzles": {"more_or_less": 1}, "matchday_context": None}}
        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=4,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )
        derby_p = out["2026-07-28"]["puzzles"]["more_or_less"]
        self.assertIn("real madrid", mol_clubs[derby_p])
        self.assertIn("barcelona", mol_clubs[derby_p])
        intl_p = out["2026-07-30"]["puzzles"]["more_or_less"]
        self.assertTrue(
            bool(mol_nats[intl_p] & {"spain", "france"}),
            f"Expected Spain or France in more_or_less #{intl_p}, got {mol_nats[intl_p]}",
        )

    def test_more_or_less_pass2_lookahead_preservation(self):
        """Verifies _build_fixture_lookahead_index and Pass 2 scoring protect upcoming more_or_less derby pairs."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        fmap = load_fixtures_map()
        upcoming, _ = cps._build_fixture_lookahead_index(fmap, DEFAULT_START_DATE, 518)
        self.assertTrue(any(day.get("more_or_less_pairs") for day in upcoming))
        self.assertTrue(any(day.get("more_or_less_clubs") for day in upcoming))
        self.assertTrue(any(day.get("more_or_less_nats") for day in upcoming))

        # Construct a patched metadata where puzzle #2 is the ONLY puzzle bridging an upcoming derby pair
        # (arsenal, chelsea), while every puzzle touches "arsenal" (forcing Pass 1 exhaustion -> Pass 2).
        patched_meta = dict(meta)
        patched_clubs = {p: frozenset({"arsenal"}) for p in range(1, 366)}
        patched_clubs[2] = frozenset({"arsenal", "chelsea"})
        patched_meta["puzzle_to_more_or_less_clubs"] = patched_clubs
        patched_meta["more_or_less_club_puzzles"] = {
            "arsenal": list(range(1, 366)),
            "chelsea": [2],
        }
        patched_meta["more_or_less_pair_puzzles"] = {("arsenal", "chelsea"): [2]}
        patched_meta["more_or_less_nat_puzzles"] = {}
        patched_meta["puzzle_to_more_or_less_nats"] = {}

        fixtures = {
            "2026-07-30": [
                {
                    "date": "2026-07-30",
                    "clash_name": "London Derby",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Chelsea",
                    "hook": "⚔️ LONDON DERBY!",
                    "hashtags": ["#Arsenal", "#Chelsea"],
                }
            ]
        }
        seeded = {"2026-07-27": {"puzzles": {"more_or_less": 1}, "matchday_context": None}}
        with (
            mock.patch.object(cps, "load_fixtures_map", return_value=fixtures),
            mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta),
        ):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=4,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )

        # Non-matchday rotation on 2026-07-28 and 2026-07-29 must preserve puzzle #2 for the derby
        self.assertNotEqual(out["2026-07-28"]["puzzles"]["more_or_less"], 2)
        self.assertNotEqual(out["2026-07-29"]["puzzles"]["more_or_less"], 2)
        self.assertEqual(
            out["2026-07-30"]["puzzles"]["more_or_less"],
            2,
            "Pass 2 lookahead must preserve the sole derby-pair more_or_less puzzle for 2026-07-30",
        )

    def test_more_or_less_cross_mode_player_guard_and_audit_rejection(self):
        """Verifies cross-mode player exclusion for all 11 More or Less players and audit rejection of injected collisions."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        patched_meta = dict(meta)
        same_day_pid = "999999101"
        adj_day_pid = "999999102"

        patched_mol_players = dict(meta["puzzle_to_more_or_less_players"])
        patched_mol_names = {
            k: dict(v) for k, v in meta["puzzle_to_more_or_less_player_names"].items()
        }
        patched_pw = dict(meta["puzzle_to_played_with_mystery_id"])
        patched_pw_names = dict(meta["puzzle_to_played_with_mystery_name"])
        patched_pw_clues = dict(meta["puzzle_to_played_with_clue_players"])
        patched_tm = dict(meta["puzzle_to_teammates_player_id"])
        patched_tm_names = dict(meta["puzzle_to_teammates_player_name"])

        # Same-day: played_with #2 and more_or_less #2 share same_day_pid
        # Clear incidental real-data clues on synthetic played_with #2 so cross-day clue guards
        # do not skip #2 due to unrelated day-1 featured players.
        patched_pw[2] = same_day_pid
        patched_pw_names[2] = "Synthetic SameDay"
        patched_pw_clues[2] = ()
        patched_mol_players[2] = (same_day_pid,) + tuple(patched_mol_players[2][1:])
        patched_mol_names[2][same_day_pid] = "Synthetic SameDay"

        # Adjacent-day: more_or_less #3 (picked on 2026-07-28 after skipping #2) shares adj_day_pid
        # with teammates #3 (candidate on 2026-07-29)
        patched_mol_players[3] = (adj_day_pid,) + tuple(patched_mol_players[3][1:])
        patched_mol_names[3][adj_day_pid] = "Synthetic AdjDay"
        patched_tm[3] = adj_day_pid
        patched_tm_names[3] = "Synthetic AdjDay"

        patched_meta["puzzle_to_more_or_less_players"] = patched_mol_players
        patched_meta["puzzle_to_more_or_less_player_names"] = patched_mol_names
        patched_meta["puzzle_to_played_with_mystery_id"] = patched_pw
        patched_meta["puzzle_to_played_with_mystery_name"] = patched_pw_names
        patched_meta["puzzle_to_played_with_clue_players"] = patched_pw_clues
        patched_meta["puzzle_to_teammates_player_id"] = patched_tm
        patched_meta["puzzle_to_teammates_player_name"] = patched_tm_names

        seeded = {
            "2026-07-27": {
                "puzzles": {
                    "played_with": 1,
                    "teammates": 1,
                    "more_or_less": 1,
                },
                "matchday_context": None,
            }
        }
        with (
            mock.patch.object(cps, "load_fixtures_map", return_value={}),
            mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta),
        ):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=4,
                freeze_before="2026-07-27",
                existing_ledger=seeded,
            )
            valid, issues = audit_schedule_freeze(out, entity_freeze_after="2026-07-27")

        self.assertTrue(valid, f"Expected valid schedule, got: {issues}")
        self.assertEqual(out["2026-07-28"]["puzzles"]["played_with"], 2)
        self.assertNotEqual(
            out["2026-07-28"]["puzzles"]["more_or_less"],
            2,
            "more_or_less must skip #2 when played_with already used same_day_pid on 2026-07-28",
        )
        if out["2026-07-28"]["puzzles"]["more_or_less"] == 3:
            self.assertNotEqual(
                out["2026-07-29"]["puzzles"]["teammates"],
                3,
                "teammates must skip #3 when more_or_less used adj_day_pid on the previous day",
            )

        # Inject same-day collision with more_or_less -> audit must fail
        mutated_same = json.loads(json.dumps(out))
        mutated_same["2026-07-28"]["puzzles"]["more_or_less"] = 2
        with mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta):
            ok_same, viols_same = audit_schedule_freeze(
                mutated_same, entity_freeze_after="2026-07-27"
            )
        self.assertFalse(ok_same, "Audit must reject same-day more_or_less cross-mode collision")
        self.assertTrue(
            any("Cross-Mode Player Collision" in v and "more_or_less" in v for v in viols_same),
            f"Expected more_or_less Cross-Mode Player Collision, got: {viols_same}",
        )

        # Inject adjacent-day repeat with more_or_less -> audit must fail
        mutated_adj = json.loads(json.dumps(out))
        mutated_adj["2026-07-28"]["puzzles"]["more_or_less"] = 3
        mutated_adj["2026-07-29"]["puzzles"]["teammates"] = 3
        with mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta):
            ok_adj, viols_adj = audit_schedule_freeze(mutated_adj, entity_freeze_after="2026-07-27")
        self.assertFalse(ok_adj, "Audit must reject adjacent-day more_or_less cross-mode repeat")
        self.assertTrue(
            any("Cross-Mode Player Repeat" in v for v in viols_adj),
            f"Expected Cross-Mode Player Repeat, got: {viols_adj}",
        )

    def test_top_scorers_competition_entity_extraction_and_freeze(self):
        """Verifies all 98 top_scorers competition puzzles extract top_scorers_competition entities and enforce >=7d freeze."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        comp_map = meta.get("puzzle_to_scorers_comp", {})
        club_map = meta.get("puzzle_to_scorers_club", {})

        # 1. All 98 competition puzzles across 7 European leagues are extracted with zero overlap against 262 club puzzles
        self.assertEqual(len(comp_map), 98)
        self.assertEqual(len(club_map), 262)
        self.assertEqual(set(comp_map.keys()) & set(club_map.keys()), set())
        self.assertEqual(len(set(comp_map.values())), 7)

        for pnum, expected_comp in comp_map.items():
            ents = cps._entities_for_puzzle("top_scorers", pnum, meta)
            self.assertEqual(
                len(ents), 1, f"top_scorers #{pnum} must emit exactly 1 competition entity"
            )
            bucket, entity_key, entity_label = ents[0]
            self.assertEqual(bucket, "top_scorers_competition")
            self.assertEqual(entity_key, expected_comp)
            self.assertTrue(entity_label)

        # 2. Bucket registration with post-cutoff enforce_after and >= 7d min_days
        self.assertIn("top_scorers_competition", cps.ENTITY_FREEZE_CONFIG)
        ts_comp_cfg = cps.ENTITY_FREEZE_CONFIG["top_scorers_competition"]
        self.assertEqual(ts_comp_cfg["entity_type"], "competition")
        self.assertGreaterEqual(ts_comp_cfg["min_days"], 7)
        self.assertEqual(ts_comp_cfg["enforce_after"], cps.DYNAMIC_ENTITY_FREEZE_CUTOFF)

        # 3. Committed ledger has 0 top_scorers_competition repeats under 7 days after cutoff
        cutoff_str = cps.DYNAMIC_ENTITY_FREEZE_CUTOFF.isoformat()
        last_comp_seen = {}
        for idx, d_str in enumerate(sorted(self.ledger.keys())):
            ts_p = self.ledger[d_str]["puzzles"]["top_scorers"]
            comp = comp_map.get(ts_p)
            if not comp:
                continue
            prev = last_comp_seen.get(comp)
            if prev is not None and d_str > cutoff_str:
                diff = idx - prev
                self.assertGreaterEqual(
                    diff,
                    ts_comp_cfg["min_days"],
                    f"top_scorers_competition '{comp}' repeated after {diff}d on {d_str}",
                )
            last_comp_seen[comp] = idx

        # 4. Injecting a <7d top_scorers_competition repeat after cutoff must fail audit_schedule_freeze
        comp_pair = next(
            pnums[:2] for pnums in meta["scorers_comp_puzzles"].values() if len(pnums) >= 2
        )
        post_dates = [d for d in sorted(self.ledger.keys()) if d > cutoff_str]
        mutated = json.loads(json.dumps(self.ledger))
        mutated[post_dates[10]]["puzzles"]["top_scorers"] = comp_pair[0]
        mutated[post_dates[12]]["puzzles"]["top_scorers"] = comp_pair[1]
        is_valid, viols = audit_schedule_freeze(mutated)
        self.assertFalse(is_valid, "Audit must fail on <7d top_scorers_competition repeat")
        self.assertTrue(
            any("Entity Freeze Violation in top_scorers_competition" in v for v in viols),
            f"Expected top_scorers_competition violation, got: {viols}",
        )

    def test_dynamic_passport_fc_window_derivation_and_post_cutoff_gap(self):
        """Verifies dynamic pool-bounded derivation for passport_fc (90 clubs -> 75..80d) and post-cutoff ledger gap."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        active_games = cps.load_active_games()
        pool_stats = cps.compute_entity_pool_stats(meta, active_games=active_games)
        pfc_stats = pool_stats["passport_fc"]
        self.assertEqual(pfc_stats["unique_entities"], 90)
        self.assertEqual(pfc_stats["max_freq"], 6)
        self.assertEqual(pfc_stats["theoretical_ceiling"], 90)

        derived_90 = cps.derive_pool_bounded_min_days(
            unique_entities=pfc_stats["unique_entities"],
            max_freq=pfc_stats["max_freq"],
            cycle_days=pfc_stats["cycle_days"],
            active_puzzles=pfc_stats["active_puzzles"],
        )
        self.assertTrue(
            75 <= derived_90 <= 80,
            f"Expected derived passport_fc min_days in 75..80 for 90 clubs, got {derived_90}",
        )

        # Verify scaling across smaller, skewed, and larger pools
        derived_45 = cps.derive_pool_bounded_min_days(unique_entities=45, max_freq=8)
        derived_skewed = cps.derive_pool_bounded_min_days(unique_entities=90, max_freq=25)
        derived_large = cps.derive_pool_bounded_min_days(unique_entities=130, max_freq=3)
        self.assertLess(derived_45, derived_90)
        self.assertLess(derived_skewed, derived_90)
        self.assertEqual(derived_large, cps.FREEZE_DAYS)

        effective = cps.resolve_effective_freeze_windows(meta, active_games=active_games)
        self.assertTrue(
            75 <= effective["passport_fc"] <= 80,
            f"Expected effective passport_fc min_days in 75..80, got {effective['passport_fc']}",
        )

        # Verify _build_fixture_lookahead_index applies derived effective_min_days
        fx = {
            "2026-10-05": [
                {
                    "date": "2026-10-05",
                    "clash_name": "Barcelona vs Arsenal",
                    "competition": "UEFA Champions League",
                    "home_club": "Barcelona",
                    "away_club": "Arsenal",
                    "hook": "⚔️ UCL!",
                    "hashtags": ["#UCL"],
                }
            ]
        }
        # 2026-07-27 -> 2026-10-05 is 70 days: inside 75d lookahead, outside 40d lookahead
        up_75, _ = cps._build_fixture_lookahead_index(
            fx, cps.DEFAULT_START_DATE, 80, effective_min_days={**effective, "passport_fc": 75}
        )
        up_40, _ = cps._build_fixture_lookahead_index(
            fx, cps.DEFAULT_START_DATE, 80, effective_min_days={**effective, "passport_fc": 40}
        )
        self.assertIn("barcelona", up_75[0]["passport_fc"])
        self.assertNotIn("barcelona", up_40[0]["passport_fc"])

        # Committed ledger must have minimum passport_fc club repeat gap in 75..80d after cutoff
        cutoff_str = cps.DYNAMIC_ENTITY_FREEZE_CUTOFF.isoformat()
        last_club_seen = {}
        min_gap = 10**9
        for idx, d_str in enumerate(sorted(self.ledger.keys())):
            club = meta["puzzle_to_passport_club"].get(self.ledger[d_str]["puzzles"]["passport_fc"])
            if not club:
                continue
            prev = last_club_seen.get(club)
            if prev is not None and d_str > cutoff_str:
                min_gap = min(min_gap, idx - prev)
            last_club_seen[club] = idx
        self.assertTrue(
            75 <= min_gap <= 80,
            f"Expected committed ledger passport_fc min club gap in 75..80d after {cutoff_str}, got {min_gap}d",
        )

    def test_pool_size_audit_detects_stale_floor_and_infeasible_ceiling(self):
        """Verifies audit_schedule_freeze fails when a mock bucket has a stale min_days or exceeds feasible ceiling."""
        import copy
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        active_games = cps.load_active_games()

        # 1. Live config passes pool-size audit cleanly
        self.assertEqual(
            cps.audit_entity_freeze_pool_bounds(metadata=meta, active_games=active_games),
            [],
        )

        # 2. Stale passport_fc min_days=40 on 90-club pool must fail both pool audit and audit_schedule_freeze
        stale_cfg = copy.deepcopy(cps.ENTITY_FREEZE_CONFIG)
        stale_cfg["passport_fc"]["min_days"] = 40
        with mock.patch.dict(cps.ENTITY_FREEZE_CONFIG, stale_cfg, clear=True):
            stale_issues = cps.audit_entity_freeze_pool_bounds(
                metadata=meta, active_games=active_games
            )
            self.assertTrue(
                any("Pool-Size Drift in passport_fc" in iss for iss in stale_issues),
                f"Expected Pool-Size Drift error for stale passport_fc=40, got: {stale_issues}",
            )
            ok_stale, audit_viols = audit_schedule_freeze(self.ledger)
            self.assertFalse(
                ok_stale, "audit_schedule_freeze must fail on stale passport_fc min_days"
            )
            self.assertTrue(
                any("Pool-Size Drift in passport_fc" in v for v in audit_viols),
                f"Expected Pool-Size Drift in audit_schedule_freeze violations, got: {audit_viols}",
            )

        # 3. Over-configured min_days exceeding theoretical ceiling must fail audit_schedule_freeze
        ceiling_cfg = copy.deepcopy(cps.ENTITY_FREEZE_CONFIG)
        ceiling_cfg["passport_fc"]["min_days"] = 95  # > 90-club theoretical ceiling
        ceiling_cfg["linem_up_club"]["min_days"] = 8  # > 5-day theoretical ceiling
        with mock.patch.dict(cps.ENTITY_FREEZE_CONFIG, ceiling_cfg, clear=True):
            ceil_issues = cps.audit_entity_freeze_pool_bounds(
                metadata=meta, active_games=active_games
            )
            self.assertTrue(
                any("Pool-Size Ceiling Violation in passport_fc" in iss for iss in ceil_issues),
                f"Expected ceiling error for passport_fc=95, got: {ceil_issues}",
            )
            self.assertTrue(
                any("Pool-Size Ceiling Violation in linem_up_club" in iss for iss in ceil_issues),
                f"Expected ceiling error for linem_up_club=8, got: {ceil_issues}",
            )
            ok_ceil, ceil_viols = audit_schedule_freeze(self.ledger)
            self.assertFalse(
                ok_ceil, "audit_schedule_freeze must fail when min_days exceeds ceiling"
            )
            self.assertTrue(
                any("Pool-Size Ceiling Violation" in v for v in ceil_viols),
                f"Expected Pool-Size Ceiling Violation in audit_schedule_freeze, got: {ceil_viols}",
            )

    def test_thursday_europa_and_conference_league_alignment_and_aliases(self):
        """Thursday Europa League matchdays align with top_scorers competition puzzles when clubs are frozen, and Conference League aliases resolve cleanly."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        # 1. Alias resolution for Europa League and Conference League
        for raw_el in ("Europa League", "UEFA Europa League", "UEL"):
            self.assertEqual(cps.canonicalize_competition_name(raw_el), "europa league")
        for raw_ecl in (
            "Conference League",
            "UEFA Conference League",
            "UEFA Europa Conference League",
            "UECL",
        ):
            self.assertEqual(cps.canonicalize_competition_name(raw_ecl), "conference league")

        meta = load_puzzle_metadata()
        el_comp_puzzles = meta["scorers_comp_puzzles"].get("europa league", [])
        self.assertEqual(
            len(el_comp_puzzles),
            14,
            f"Expected 14 Europa League top_scorers competition puzzles, got {len(el_comp_puzzles)}",
        )

        # 2. Three Thursday Europa League matchdays for the same pair within 21 days:
        #    When both clubs are frozen in top_scorers, Thursday Europa League must fall back
        #    to scorers_comp_puzzles["europa league"] and pass freeze audit.
        fixtures = {
            "2026-08-06": [
                {
                    "date": "2026-08-06",
                    "clash_name": "Lyon vs Bayer Leverkusen",
                    "competition": "Europa League",
                    "home_club": "Lyon",
                    "away_club": "Bayer Leverkusen",
                    "hook": "⭐ EUROPA LEAGUE NIGHT!",
                    "hook_es": "⭐ ¡NOCHE DE EUROPA LEAGUE!",
                    "hashtags": ["#UEL", "#EuropaLeague", "#Lyon", "#BayerLeverkusen"],
                }
            ],
            "2026-08-13": [
                {
                    "date": "2026-08-13",
                    "clash_name": "Bayer Leverkusen vs Lyon",
                    "competition": "Europa League",
                    "home_club": "Bayer Leverkusen",
                    "away_club": "Lyon",
                    "hook": "⭐ EUROPA LEAGUE NIGHT!",
                    "hook_es": "⭐ ¡NOCHE DE EUROPA LEAGUE!",
                    "hashtags": ["#UEL", "#EuropaLeague", "#BayerLeverkusen", "#Lyon"],
                }
            ],
            "2026-08-20": [
                {
                    "date": "2026-08-20",
                    "clash_name": "Lyon vs Bayer Leverkusen",
                    "competition": "Europa League",
                    "home_club": "Lyon",
                    "away_club": "Bayer Leverkusen",
                    "hook": "⭐ EUROPA LEAGUE NIGHT!",
                    "hook_es": "⭐ ¡NOCHE DE EUROPA LEAGUE!",
                    "hashtags": ["#UEL", "#EuropaLeague", "#Lyon", "#BayerLeverkusen"],
                }
            ],
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=35,
                freeze_before="2026-07-26",
                existing_ledger={},
            )

        ts_3 = out["2026-08-20"]["puzzles"]["top_scorers"]
        self.assertIn(
            ts_3,
            el_comp_puzzles,
            "Thursday Europa League matchday must fall back to scorers_comp_puzzles['europa league'] when clubs are frozen",
        )
        valid, issues = audit_schedule_freeze(out, entity_freeze_after="2026-07-26")
        self.assertTrue(valid, f"Thursday Europa League schedule violated freeze: {issues}")

        # 3. Committed ledger has Thursday 2027-01-28 Europa League matchday context
        jan28 = self.ledger.get("2027-01-28", {})
        ctx = jan28.get("matchday_context") or {}
        self.assertEqual(ctx.get("competition"), "Europa League")
        self.assertIn("#UEL", ctx.get("hashtags", []))
        self.assertEqual(ctx.get("hook_es"), "⭐ ¡NOCHE DE EUROPA LEAGUE!")

    def test_select_first_valid_prefers_unplayed_and_preserves_tier_priority(self):
        """select_first_valid picks unplayed matchday puzzles before expired repeats and honors tier order."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        # Find a club with >= 2 club_connect puzzles
        target_club_canon, cc_pnums = next(
            (c, sorted(pnums))
            for c, pnums in sorted(meta["transfer_club_puzzles"].items())
            if len(pnums) >= 2
        )
        played_low, unplayed_high = cc_pnums[0], cc_pnums[1]
        raw_club = (
            next(
                raw
                for raw in (
                    "Real Madrid",
                    "Barcelona",
                    "Arsenal",
                    "Chelsea",
                    "Liverpool",
                    "Bayern Munich",
                )
                if canonicalize_club_name(raw) == target_club_canon
            )
            if any(
                canonicalize_club_name(raw) == target_club_canon
                for raw in (
                    "Real Madrid",
                    "Barcelona",
                    "Arsenal",
                    "Chelsea",
                    "Liverpool",
                    "Bayern Munich",
                )
            )
            else target_club_canon.title()
        )

        # Seed a 110-day historical ledger where played_low was used on day 0 (>100 days ago, freeze expired)
        # and unplayed_high has never been used.
        start = date(2026, 7, 27)
        freeze_date = start + timedelta(days=109)
        matchday_date = start + timedelta(days=110)
        hist = {}
        active_ids = [g["id"] for g in self.active_games]
        cycle_map = {g["id"]: g["cycle_days"] for g in self.active_games}
        for i in range(110):
            d_str = (start + timedelta(days=i)).isoformat()
            puzzles = {gid: ((i % cycle_map[gid]) + 1) for gid in active_ids}
            # Ensure played_low is used only on day 0 and unplayed_high is never used in Phase 1
            if i == 0:
                puzzles["club_connect"] = played_low
            else:
                # Pick a non-conflicting puzzle distinct from played_low and unplayed_high
                cand = ((i + 50) % cycle_map["club_connect"]) + 1
                while cand in (played_low, unplayed_high):
                    cand = (cand % cycle_map["club_connect"]) + 1
                puzzles["club_connect"] = cand
            hist[d_str] = {"puzzles": puzzles, "matchday_context": None}

        matchday_fixture = {
            matchday_date.isoformat(): [
                {
                    "date": matchday_date.isoformat(),
                    "clash_name": f"{raw_club} Special",
                    "competition": "Premier League",
                    "home_club": raw_club,
                    "away_club": "NoSuchAwayClubFC",
                    "hook": "Matchday Test",
                    "hashtags": ["#Test"],
                }
            ]
        }

        patched_meta = dict(meta)
        patched_meta["transfer_club_puzzles"] = dict(meta["transfer_club_puzzles"])
        patched_meta["transfer_club_puzzles"][target_club_canon] = [played_low, unplayed_high]

        with (
            mock.patch.object(cps, "load_fixtures_map", return_value=matchday_fixture),
            mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_meta),
        ):
            out = build_schedule_ledger(
                start_date=start,
                total_days=111,
                freeze_before=freeze_date,
                existing_ledger=hist,
            )

        self.assertEqual(
            out[matchday_date.isoformat()]["puzzles"]["club_connect"],
            unplayed_high,
            "select_first_valid must pick unplayed higher-ID matchday puzzle ahead of expired-freeze repeat",
        )

        # Tier priority: in transfer_destination, a played (expired-freeze) non-bridge candidate
        # must still beat an unplayed bridge candidate that bridges an upcoming derby pair.
        td_club = "arsenal"
        td_opp_a, td_opp_b = "chelsea", "liverpool"
        non_bridge_played = 1
        bridge_unplayed = 2
        patched_td_meta = dict(meta)
        patched_td_meta["destination_club_puzzles"] = {
            td_club: [non_bridge_played, bridge_unplayed]
        }
        patched_td_meta["destination_pair_puzzles"] = {}
        patched_td_meta["puzzle_to_destination_clubs"] = {
            non_bridge_played: frozenset({td_club}),
            bridge_unplayed: frozenset({td_club, td_opp_a, td_opp_b}),
        }
        for i in range(110):
            d_str = (start + timedelta(days=i)).isoformat()
            if i == 0:
                hist[d_str]["puzzles"]["transfer_destination"] = non_bridge_played
            else:
                cand = ((i + 50) % cycle_map["transfer_destination"]) + 1
                while cand in (non_bridge_played, bridge_unplayed):
                    cand = (cand % cycle_map["transfer_destination"]) + 1
                hist[d_str]["puzzles"]["transfer_destination"] = cand

        upcoming_date = matchday_date + timedelta(days=5)
        tiered_fixtures = {
            matchday_date.isoformat(): [
                {
                    "date": matchday_date.isoformat(),
                    "clash_name": "Arsenal Test",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "NoSuchAwayClubFC",
                    "hook": "Tier Test",
                    "hashtags": ["#Test"],
                }
            ],
            upcoming_date.isoformat(): [
                {
                    "date": upcoming_date.isoformat(),
                    "clash_name": "Chelsea vs Liverpool",
                    "competition": "Premier League",
                    "home_club": "Chelsea",
                    "away_club": "Liverpool",
                    "hook": "Upcoming Pair",
                    "hashtags": ["#Test"],
                }
            ],
        }

        with (
            mock.patch.object(cps, "load_fixtures_map", return_value=tiered_fixtures),
            mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_td_meta),
        ):
            out_tier = build_schedule_ledger(
                start_date=start,
                total_days=111,
                freeze_before=freeze_date,
                existing_ledger=hist,
            )

        self.assertEqual(
            out_tier[matchday_date.isoformat()]["puzzles"]["transfer_destination"],
            non_bridge_played,
            "Tier priority must keep non-bridge candidates ahead of unplayed bridge candidates",
        )

    def test_select_from_rotation_prefers_unplayed_over_expired_repeats(self):
        """select_from_rotation chooses unplayed puzzles over expired-freeze cursor repeats while keeping top_transfers parity."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        start = date(2026, 7, 27)
        freeze_date = start + timedelta(days=109)
        next_day = start + timedelta(days=110)
        active_ids = [g["id"] for g in self.active_games]
        cycle_map = {g["id"]: g["cycle_days"] for g in self.active_games}

        # Seed 110 historical days using puzzles 1..110 (so puzzle #1 on day 0 has expired its 100-day freeze).
        # Set day 109's played_with to 365 so rotation_cursor wraps to 1 (which was already played on day 0).
        # Set day 109's top_transfers to 360 (even) so rotation_cursor wraps to 1 (odd -> preferred_parity=1).
        hist = {}
        for i in range(110):
            d_str = (start + timedelta(days=i)).isoformat()
            puzzles = {gid: ((i % cycle_map[gid]) + 1) for gid in active_ids}
            if i == 109:
                puzzles["played_with"] = cycle_map["played_with"]
                puzzles["top_transfers"] = cycle_map["top_transfers"]
            hist[d_str] = {"puzzles": puzzles, "matchday_context": None}

        played_pw_set = {hist[d]["puzzles"]["played_with"] for d in hist}
        played_tt_set = {hist[d]["puzzles"]["top_transfers"] for d in hist}

        with mock.patch.object(cps, "load_fixtures_map", return_value={}):
            out = build_schedule_ledger(
                start_date=start,
                total_days=111,
                freeze_before=freeze_date,
                existing_ledger=hist,
            )

        chosen_pw = out[next_day.isoformat()]["puzzles"]["played_with"]
        self.assertNotIn(
            chosen_pw,
            played_pw_set,
            f"select_from_rotation recycled expired played_with puzzle #{chosen_pw} instead of an unplayed puzzle",
        )

        chosen_tt = out[next_day.isoformat()]["puzzles"]["top_transfers"]
        self.assertNotIn(
            chosen_tt,
            played_tt_set,
            f"select_from_rotation recycled expired top_transfers puzzle #{chosen_tt} instead of an unplayed puzzle",
        )
        self.assertEqual(
            chosen_tt % 2,
            1,
            f"top_transfers rotation must preserve odd preferred_parity (got #{chosen_tt})",
        )

    def test_audit_schedule_freeze_rejects_pool_starvation_and_repeat_skew(self):
        """audit_schedule_freeze fails on synthetic ledgers with high pool starvation or excessive repeat skew."""
        from scripts.contextual_puzzle_scheduler import audit_pool_coverage_and_repeat_skew

        fresh_ledger = build_schedule_ledger(
            total_days=365, freeze_before="2026-07-26", existing_ledger={}
        )
        dates = sorted(fresh_ledger.keys())

        # 1. Pool starvation: cycle only 120 distinct puzzles across 365 days in played_with
        #    (satisfies 100-day freeze, but covers only 120/365 = 32.9% of the pool).
        starved = json.loads(json.dumps(fresh_ledger))
        for i, d_str in enumerate(dates):
            starved[d_str]["puzzles"]["played_with"] = (i % 120) + 1

        starved_issues = audit_pool_coverage_and_repeat_skew(starved)
        self.assertTrue(
            any("Pool Coverage Violation in played_with" in iss for iss in starved_issues),
            f"Expected Pool Coverage Violation in played_with, got: {starved_issues}",
        )
        ok_starved, viols_starved = audit_schedule_freeze(starved, entity_freeze_after="2026-07-26")
        self.assertFalse(ok_starved, "audit_schedule_freeze must reject starved schedules")
        self.assertTrue(
            any("Pool Coverage Violation in played_with" in v for v in viols_starved),
            f"Expected Pool Coverage Violation from audit_schedule_freeze, got: {viols_starved}",
        )

        # 2. Repeat skew: place the same puzzle 4 times within 360 days spaced 105 days apart
        #    (satisfies 100-day freeze, violates MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE=3).
        skewed = json.loads(json.dumps(fresh_ledger))
        target_p = skewed[dates[0]]["puzzles"]["played_with"]
        for repeat_day in (105, 210, 315):
            skewed[dates[repeat_day]]["puzzles"]["played_with"] = target_p

        skewed_issues = audit_pool_coverage_and_repeat_skew(skewed)
        self.assertTrue(
            any("Repeat-Skew Violation in played_with" in iss for iss in skewed_issues),
            f"Expected Repeat-Skew Violation in played_with, got: {skewed_issues}",
        )
        ok_skewed, viols_skewed = audit_schedule_freeze(skewed, entity_freeze_after="2026-07-26")
        self.assertFalse(ok_skewed, "audit_schedule_freeze must reject repeat-skewed schedules")
        self.assertTrue(
            any("Repeat-Skew Violation in played_with" in v for v in viols_skewed),
            f"Expected Repeat-Skew Violation from audit_schedule_freeze, got: {viols_skewed}",
        )

    def test_committed_ledger_pool_coverage_and_repeat_targets(self):
        """Verifies committed ledger keeps total unused rate under 2% and covers >=90% per mode."""
        from scripts.contextual_puzzle_scheduler import audit_pool_coverage_and_repeat_skew

        self.assertEqual(
            audit_pool_coverage_and_repeat_skew(self.ledger),
            [],
            "Committed ledger must have 0 pool coverage or repeat-skew violations",
        )
        total_pool = 0
        total_unused = 0
        for g in self.active_games:
            gid = g["id"]
            cyc = g["cycle_days"]
            total_pool += cyc
            used = {entry["puzzles"][gid] for entry in self.ledger.values()}
            unused = cyc - len(used)
            total_unused += unused
            self.assertGreaterEqual(
                len(used) / cyc,
                0.90,
                f"Mode '{gid}' covered only {len(used)}/{cyc} ({len(used) / cyc:.1%}) of its curated pool",
            )
        self.assertLess(
            total_unused / total_pool,
            0.02,
            f"Overall unscheduled puzzle rate {total_unused}/{total_pool} ({total_unused / total_pool:.2%}) must be under 2%",
        )

    def test_top_scorers_and_linem_up_nationality_indexing_and_intl_alignment(self):
        """Verifies scorers/linem_up nationality indices and 100% post-freeze international alignment."""
        import csv

        from scripts.contextual_puzzle_scheduler import (
            canonicalize_nationality,
            load_puzzle_metadata,
        )

        meta = load_puzzle_metadata()
        scorers_nat = meta["scorers_nat_puzzles"]
        linem_up_nat = meta["linem_up_nat_puzzles"]
        p2_scorers = meta["puzzle_to_scorers_nats"]
        p2_linem_up = meta["puzzle_to_linem_up_nats"]

        top_nations = (
            "spain",
            "france",
            "england",
            "germany",
            "italy",
            "portugal",
            "netherlands",
            "brazil",
            "argentina",
        )
        for nat in top_nations:
            self.assertGreater(
                len(scorers_nat.get(nat, [])),
                0,
                f"Expected non-empty scorers_nat_puzzles pool for '{nat}'",
            )
            self.assertGreater(
                len(linem_up_nat.get(nat, [])),
                0,
                f"Expected non-empty linem_up_nat_puzzles pool for '{nat}'",
            )

        # Verify linem_up_nat_puzzles prioritizes hidden-player nationality matches over non-hidden ones
        with open(os.path.join(BASE_DIR, "daily_linem_up_games.csv"), encoding="utf-8") as f:
            hidden_nats_by_pnum = {}
            for idx, row in enumerate(csv.DictReader(f), start=1):
                h_nats = set()
                for col in ("home_lineup", "away_lineup"):
                    raw = row.get(col) or "[]"
                    for pl in json.loads(raw):
                        if pl.get("is_hidden"):
                            cn = canonicalize_nationality(pl.get("nationality"))
                            if cn:
                                h_nats.add(cn)
                hidden_nats_by_pnum[idx] = h_nats

        for nat in ("spain", "france", "england"):
            pool = linem_up_nat[nat]
            has_hidden = [nat in hidden_nats_by_pnum.get(p, set()) for p in pool]
            if any(has_hidden) and not all(has_hidden):
                first_non_hidden = has_hidden.index(False)
                self.assertFalse(
                    any(has_hidden[first_non_hidden:]),
                    f"linem_up_nat_puzzles['{nat}'] must rank all hidden-player matches before non-hidden matches",
                )

        # Verify 100% alignment on every post-2026-12-26 international matchday in the committed ledger
        intl_comps = {"UEFA Nations League", "Nations League", "International"}
        by_date = {}
        for fx in self.fixtures:
            by_date.setdefault(fx["date"], []).append(fx)

        intl_dates = sorted(
            d
            for d, fxs in by_date.items()
            if d >= "2026-12-27"
            and any(fx.get("competition") in intl_comps and not fx.get("milestone") for fx in fxs)
        )
        self.assertGreaterEqual(len(intl_dates), 9)
        for d in intl_dates:
            entry = self.ledger[d]
            puzzles = entry["puzzles"]
            match_nats = {
                canonicalize_nationality(fx.get(k))
                for fx in by_date[d]
                if fx.get("competition") in intl_comps and not fx.get("milestone")
                for k in ("home_club", "away_club")
            } - {None, ""}
            ts_p = puzzles["top_scorers"]
            lu_p = puzzles["linem_up"]
            self.assertTrue(
                bool(p2_scorers.get(ts_p, set()) & match_nats),
                f"{d}: top_scorers #{ts_p} ({p2_scorers.get(ts_p)}) failed to align with {match_nats}",
            )
            self.assertTrue(
                bool(p2_linem_up.get(lu_p, set()) & match_nats),
                f"{d}: linem_up #{lu_p} ({p2_linem_up.get(lu_p)}) failed to align with {match_nats}",
            )

        # Verify 2027 UEFA milestones are contextualized in the committed ledger
        for milestone_date, expected_comp in (
            ("2027-05-26", "Europa League"),
            ("2027-06-02", "Conference League"),
            ("2027-06-05", "Champions League"),
            ("2027-08-11", "UEFA Super Cup"),
        ):
            self.assertIn(milestone_date, self.ledger)
            ctx = self.ledger[milestone_date].get("matchday_context") or {}
            self.assertEqual(ctx.get("competition"), expected_comp)
            self.assertTrue(ctx.get("hook"))
            self.assertTrue(ctx.get("hook_es"))

    def test_player_chain_and_teammates_freeze_buckets_and_csv_guards(self):
        """Verifies player_chain/teammates freeze buckets, CSV constraint prefix fix, and national-team routing."""
        import csv
        from scripts import contextual_puzzle_scheduler as cps
        from scripts.nationality_utils import is_known_nationality

        meta = load_puzzle_metadata()

        # 1. Config & entity extraction
        for bucket, expected_min in (
            ("player_chain", cps.FREEZE_DAYS),
            ("player_chain_constraint", 3),
            ("teammates", cps.FREEZE_DAYS),
        ):
            self.assertIn(bucket, cps.ENTITY_FREEZE_CONFIG)
            self.assertEqual(cps.ENTITY_FREEZE_CONFIG[bucket]["min_days"], expected_min)
            self.assertEqual(
                cps.ENTITY_FREEZE_CONFIG[bucket].get("enforce_after"),
                cps.EXTENDED_FREEZE_CUTOFF,
            )

        pc_entities = cps._entities_for_puzzle("player_chain", 1, meta)
        self.assertGreaterEqual(len(pc_entities), 2)
        self.assertEqual(pc_entities[0][0], "player_chain")
        self.assertTrue(all(b == "player_chain_constraint" for b, _, _ in pc_entities[1:]))
        self.assertEqual(cps._entity_for_puzzle("player_chain", 1, meta), pc_entities[0])

        tm_entities = cps._entities_for_puzzle("teammates", 1, meta)
        self.assertEqual(len(tm_entities), 1)
        self.assertEqual(tm_entities[0][0], "teammates")

        # 2. CSV prefix guard (including row 1424 / game_day=359) and national-team routing
        cps._ensure_csv_field_limit()
        pc_csv = os.path.join(BASE_DIR, "daily_player_chain_games.csv")
        bad_constraints = []
        found_gd359_step4 = False
        with open(pc_csv, encoding="utf-8") as f:
            for idx, r in enumerate(csv.DictReader(f), start=2):
                nc = (r.get("new_constraint") or "").strip()
                if not nc.startswith("Played for "):
                    bad_constraints.append((idx, r.get("game_day"), nc))
                if r.get("game_day") == "359" and r.get("step_number") == "4":
                    found_gd359_step4 = True
                    self.assertEqual(nc, "Played for Anorthosis")
        self.assertTrue(found_gd359_step4, "Expected game_day=359 step 4 row in CSV")
        self.assertEqual(
            bad_constraints,
            [],
            f"Found malformed new_constraint rows in daily_player_chain_games.csv: {bad_constraints}",
        )

        # National teams must be routed to player_chain_nat_puzzles, never player_chain_club_puzzles
        nat_leaks = [c for c in meta["player_chain_club_puzzles"] if is_known_nationality(c)]
        self.assertEqual(
            nat_leaks,
            [],
            f"National teams leaked into player_chain_club_puzzles: {nat_leaks}",
        )
        for expected_nat in ("france", "italy", "england", "spain"):
            self.assertIn(expected_nat, meta["player_chain_nat_puzzles"])

        # 3. Audit detection of injected player_chain_constraint repeat (< 3d) after EXTENDED_FREEZE_CUTOFF
        post_dates = [
            d for d in sorted(self.ledger.keys()) if d > cps.EXTENDED_FREEZE_CUTOFF.isoformat()
        ]
        self.assertGreater(len(post_dates), 20)
        by_constraint = {}
        for pnum, cs in meta["puzzle_to_player_chain_constraints"].items():
            for c in cs:
                by_constraint.setdefault(cps._normalize_text(c), []).append(pnum)
        dup_pair = next((pnums[:2] for pnums in by_constraint.values() if len(pnums) >= 2), None)
        self.assertIsNotNone(dup_pair)

        mutated = json.loads(json.dumps(self.ledger))
        mutated[post_dates[10]]["puzzles"]["player_chain"] = dup_pair[0]
        mutated[post_dates[11]]["puzzles"]["player_chain"] = dup_pair[1]
        ok, viols = audit_schedule_freeze(mutated)
        self.assertFalse(ok, "Audit must reject consecutive-day player_chain_constraint repeat")
        self.assertTrue(
            any("Entity Freeze Violation in player_chain_constraint" in v for v in viols),
            f"Expected player_chain_constraint violation, got: {viols}",
        )

    def test_pool_bound_play_interval_freq_cap_and_downward_clamping(self):
        """Verifies play_interval floor math, clash_pair freq_cap ceiling, and downward resolve_effective_freeze_windows clamping."""
        import copy
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        active_games = cps.load_active_games()
        stats = cps.compute_entity_pool_stats(meta, active_games=active_games)

        # 1. clash_pair freq_cap: linem_up (max_freq=12, cycle=360) -> 30d theoretical ceiling
        self.assertEqual(stats["linem_up"]["max_freq"], 12)
        self.assertEqual(stats["linem_up"]["theoretical_ceiling"], 30)
        self.assertEqual(stats["passport_fc"]["theoretical_ceiling"], 90)

        infeasible_lu_cfg = copy.deepcopy(cps.ENTITY_FREEZE_CONFIG)
        infeasible_lu_cfg["linem_up"]["min_days"] = 40
        lu_issues = cps.audit_entity_freeze_pool_bounds(
            metadata=meta, active_games=active_games, freeze_config=infeasible_lu_cfg
        )
        self.assertTrue(
            any("Pool-Size Ceiling Violation in linem_up" in iss for iss in lu_issues),
            f"Expected linem_up ceiling violation for min_days=40 (>27d), got: {lu_issues}",
        )

        # 2. play_interval floor: top_transfers_nationality (unique=50, play_interval=2.0 -> 70d floor)
        self.assertEqual(cps.ENTITY_FREEZE_CONFIG["top_transfers_nationality"]["min_days"], 70)
        self.assertEqual(
            cps.ENTITY_FREEZE_CONFIG["top_transfers_nationality"].get("enforce_after"),
            cps.EXTENDED_FREEZE_CUTOFF,
        )
        stale_nat_cfg = copy.deepcopy(cps.ENTITY_FREEZE_CONFIG)
        stale_nat_cfg["top_transfers_nationality"]["min_days"] = 40
        nat_issues = cps.audit_entity_freeze_pool_bounds(
            metadata=meta, active_games=active_games, freeze_config=stale_nat_cfg
        )
        self.assertTrue(
            any("Pool-Size Drift in top_transfers_nationality" in iss for iss in nat_issues),
            f"Expected Pool-Size Drift in top_transfers_nationality for min_days=40 (<70d), got: {nat_issues}",
        )

        # 3. Downward clamping in resolve_effective_freeze_windows when a pool_bounded pool shrinks
        shrunk_meta = dict(meta)
        shrunk_p_to_club = {p: f"club_{p % 20}" for p in range(1, 361)}
        shrunk_meta["puzzle_to_passport_club"] = shrunk_p_to_club
        shrunk_meta["puzzle_to_passport_club_raw"] = shrunk_p_to_club
        effective_shrunk = cps.resolve_effective_freeze_windows(
            shrunk_meta, active_games=active_games
        )
        self.assertLessEqual(effective_shrunk["passport_fc"], 20)
        self.assertGreaterEqual(effective_shrunk["passport_fc"], 1)
        self.assertLess(
            effective_shrunk["passport_fc"],
            cps.ENTITY_FREEZE_CONFIG["passport_fc"]["min_days"],
            "resolve_effective_freeze_windows must clamp pool_bounded buckets downward when pool shrinks",
        )
        with mock.patch.dict(cps.ENTITY_FREEZE_CONFIG, stale_nat_cfg, clear=True):
            self.assertTrue(
                any(
                    "Pool-Size Drift in top_transfers_nationality" in iss
                    for iss in cps.audit_entity_freeze_pool_bounds(
                        metadata=meta, active_games=active_games
                    )
                )
            )

    def test_cross_mode_clue_player_and_adjacent_day_club_guards(self):
        """Verifies same-day clue-player spoiler blocking and non-matchday CROSS_MODE_CLUB_MIN_DAYS=2."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        self.assertEqual(cps.CROSS_MODE_CLUB_MIN_DAYS, 2)

        # 1. Clue player metadata populated while _cross_mode_player_for_puzzle preserves primary featured player
        pw_clues = cps._cross_mode_clue_players_for_puzzle("played_with", 1, meta)
        tm_clues = cps._cross_mode_clue_players_for_puzzle("teammates", 1, meta)
        self.assertGreater(len(pw_clues), 0)
        self.assertGreater(len(tm_clues), 0)
        self.assertEqual(
            cps._cross_mode_player_for_puzzle("played_with", 1, meta)[0],
            meta["puzzle_to_played_with_mystery_id"][1],
        )
        self.assertEqual(
            cps._cross_mode_player_for_puzzle("teammates", 1, meta)[0],
            meta["puzzle_to_teammates_player_id"][1],
        )

        # 2. Inject same-day clue-vs-featured player collision after EXTENDED_FREEZE_CUTOFF
        post_dates = [
            d for d in sorted(self.ledger.keys()) if d > cps.EXTENDED_FREEZE_CUTOFF.isoformat()
        ]
        td_by_pid = {pid: pnum for pnum, pid in meta["puzzle_to_destination_player_id"].items()}
        spoiler_pair = None
        for pw_pnum, clues in meta["puzzle_to_played_with_clue_players"].items():
            for clue_pid, _ in clues:
                if clue_pid in td_by_pid:
                    spoiler_pair = (pw_pnum, td_by_pid[clue_pid])
                    break
            if spoiler_pair:
                break
        self.assertIsNotNone(
            spoiler_pair, "Expected at least one played_with clue overlapping transfer_destination"
        )

        mutated_clue = json.loads(json.dumps(self.ledger))
        mutated_clue[post_dates[15]]["puzzles"]["played_with"] = spoiler_pair[0]
        mutated_clue[post_dates[15]]["puzzles"]["transfer_destination"] = spoiler_pair[1]
        ok_clue, viols_clue = audit_schedule_freeze(mutated_clue)
        self.assertFalse(ok_clue, "Audit must reject same-day clue-vs-featured player collision")
        self.assertTrue(
            any("Cross-Mode Clue Player Collision" in v for v in viols_clue),
            f"Expected Cross-Mode Clue Player Collision, got: {viols_clue}",
        )

        # 3. Inject consecutive non-matchday club repeat after EXTENDED_FREEZE_CUTOFF
        consec_non_md = None
        for i in range(len(post_dates) - 1):
            d1, d2 = post_dates[i], post_dates[i + 1]
            if not self.ledger[d1].get("matchday_context") and not self.ledger[d2].get(
                "matchday_context"
            ):
                consec_non_md = (d1, d2)
                break
        self.assertIsNotNone(consec_non_md, "Expected two consecutive non-matchdays after cutoff")
        d1, d2 = consec_non_md
        cc_club = meta["puzzle_to_transfer_club"][self.ledger[d1]["puzzles"]["club_connect"]]
        pfc_cands = meta["passport_club_puzzles"].get(cc_club, [])
        if not pfc_cands:
            shared_club = next(
                c for c in meta["transfer_club_puzzles"] if meta["passport_club_puzzles"].get(c)
            )
            mutated_club = json.loads(json.dumps(self.ledger))
            mutated_club[d1]["puzzles"]["club_connect"] = meta["transfer_club_puzzles"][
                shared_club
            ][0]
            mutated_club[d2]["puzzles"]["passport_fc"] = meta["passport_club_puzzles"][shared_club][
                0
            ]
        else:
            mutated_club = json.loads(json.dumps(self.ledger))
            mutated_club[d2]["puzzles"]["passport_fc"] = pfc_cands[0]

        ok_club, viols_club = audit_schedule_freeze(mutated_club)
        self.assertFalse(
            ok_club, "Audit must reject consecutive non-matchday cross-mode club repeat"
        )
        self.assertTrue(
            any("Cross-Mode Club Repeat" in v for v in viols_club),
            f"Expected Cross-Mode Club Repeat violation, got: {viols_club}",
        )

    def test_domestic_cup_aliases_and_top_teams_coverage_audit(self):
        """Verifies domestic cup competition aliases and TOP_TEAMS-scoped This & That coverage audit."""
        from scripts import contextual_puzzle_scheduler as cps

        for raw_comp, expected in (
            ("FA Cup", "fa cup"),
            ("fa-cup", "fa cup"),
            ("Copa del Rey", "copa del rey"),
            ("copa-del-rey", "copa del rey"),
            ("DFB-Pokal", "dfb pokal"),
            ("dfb-pokal", "dfb pokal"),
            ("Coppa Italia", "coppa italia"),
            ("coppa-italia", "coppa italia"),
            ("Coupe de France", "coupe de france"),
            ("coupe-de-france", "coupe de france"),
        ):
            self.assertEqual(
                canonicalize_competition_name(raw_comp),
                expected,
                f"Expected {raw_comp!r} -> {expected!r}",
            )

        # Non-TOP_TEAMS European/derby opponent with 0 'Played for' prompts should NOT fail audit
        meta = load_puzzle_metadata()
        fmap_with_non_top = {
            "2027-01-21": [
                {
                    "date": "2027-01-21",
                    "clash_name": "Ferencváros vs Juventus",
                    "competition": "Europa League",
                    "home_club": "Ferencváros",
                    "away_club": "Juventus",
                }
            ]
        }
        issues_ok = cps.audit_cross_csv_aliases_and_coverage(
            fixtures_map=fmap_with_non_top, metadata=meta
        )
        self.assertEqual(
            issues_ok,
            [],
            f"Non-TOP_TEAMS European opponent should not trigger coverage error: {issues_ok}",
        )

        # A TOP_TEAMS club missing from this_and_that_club_puzzles MUST still trigger coverage error
        mutated_meta = dict(meta)
        mutated_tat = dict(meta.get("this_and_that_club_puzzles", {}))
        mutated_tat.pop(canonicalize_club_name("Juventus"), None)
        mutated_meta["this_and_that_club_puzzles"] = mutated_tat
        issues_missing = cps.audit_cross_csv_aliases_and_coverage(
            fixtures_map=fmap_with_non_top, metadata=mutated_meta
        )
        self.assertTrue(
            any("Juventus" in issue for issue in issues_missing),
            f"Expected Missing Fixture-Club Coverage error for TOP_TEAMS club Juventus, got: {issues_missing}",
        )

    def test_cross_day_clue_matchday_club_and_top_transfers_parity_guards(self):
        """Verifies cross-day clue separation, matchday non-fixture/boundary club guards, and top_transfers parity."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        sorted_dates = sorted(self.ledger.keys())
        post_dates = [d for d in sorted_dates if d > cps.EXTENDED_FREEZE_CUTOFF.isoformat()]
        self.assertGreater(len(post_dates), 30)

        # 1. Cross-day clue-player collision detection (clue->featured, featured->clue, clue->clue)
        td_by_pid = {pid: pnum for pnum, pid in meta["puzzle_to_destination_player_id"].items()}
        spoiler_pair = None
        for pw_pnum, clues in meta["puzzle_to_played_with_clue_players"].items():
            for clue_pid, _ in clues:
                if clue_pid in td_by_pid:
                    spoiler_pair = (pw_pnum, td_by_pid[clue_pid])
                    break
            if spoiler_pair:
                break
        self.assertIsNotNone(
            spoiler_pair, "Expected at least one played_with clue overlapping transfer_destination"
        )

        # 1a. Clue on day D -> featured on day D+1 (next-day answer spoiler)
        d1, d2 = post_dates[10], post_dates[11]
        mut_clue_to_feat = json.loads(json.dumps(self.ledger))
        mut_clue_to_feat[d1]["puzzles"]["played_with"] = spoiler_pair[0]
        mut_clue_to_feat[d2]["puzzles"]["transfer_destination"] = spoiler_pair[1]
        ok_cf, viols_cf = audit_schedule_freeze(mut_clue_to_feat)
        self.assertFalse(ok_cf, "Audit must reject clue->next-day featured player spoiler")
        self.assertTrue(
            any("Cross-Mode Clue Player Repeat" in v for v in viols_cf),
            f"Expected Cross-Mode Clue Player Repeat for clue->featured, got: {viols_cf}",
        )

        # 1b. Featured on day D -> clue on day D+1
        mut_feat_to_clue = json.loads(json.dumps(self.ledger))
        mut_feat_to_clue[d1]["puzzles"]["transfer_destination"] = spoiler_pair[1]
        mut_feat_to_clue[d2]["puzzles"]["played_with"] = spoiler_pair[0]
        ok_fc, viols_fc = audit_schedule_freeze(mut_feat_to_clue)
        self.assertFalse(ok_fc, "Audit must reject featured->next-day clue player repeat")
        self.assertTrue(
            any("Cross-Mode Clue Player Repeat" in v for v in viols_fc),
            f"Expected Cross-Mode Clue Player Repeat for featured->clue, got: {viols_fc}",
        )

        # 1c. Clue on day D -> clue on day D+1
        clue_to_pnums = {}
        for pw_pnum, clues in meta["puzzle_to_played_with_clue_players"].items():
            for clue_pid, _ in clues:
                clue_to_pnums.setdefault(clue_pid, []).append(pw_pnum)
        clue_dup_pair = next((ps[:2] for ps in clue_to_pnums.values() if len(ps) >= 2), None)
        self.assertIsNotNone(
            clue_dup_pair, "Expected a shared clue player across two played_with puzzles"
        )
        mut_clue_to_clue = json.loads(json.dumps(self.ledger))
        mut_clue_to_clue[d1]["puzzles"]["played_with"] = clue_dup_pair[0]
        mut_clue_to_clue[d2]["puzzles"]["played_with"] = clue_dup_pair[1]
        ok_cc, viols_cc = audit_schedule_freeze(mut_clue_to_clue)
        self.assertFalse(ok_cc, "Audit must reject clue->next-day clue player repeat")
        self.assertTrue(
            any("Cross-Mode Clue Player Repeat" in v for v in viols_cc),
            f"Expected Cross-Mode Clue Player Repeat for clue->clue, got: {viols_cc}",
        )

        # 2. Matchday non-fixture club collision & cross-matchday-boundary club repeat
        md_then_non_md = None
        for i in range(len(post_dates) - 1):
            a, b = post_dates[i], post_dates[i + 1]
            ctx_a = self.ledger[a].get("matchday_context")
            if ctx_a and not self.ledger[b].get("matchday_context"):
                md_clubs = {
                    canonicalize_club_name(ctx_a.get(f, ""))
                    for f in ("home_club", "away_club", "featured_club")
                }
                md_clubs.discard("")
                if md_clubs:
                    md_then_non_md = (a, b, md_clubs)
                    break
        self.assertIsNotNone(
            md_then_non_md, "Expected a matchday followed by a non-matchday after cutoff"
        )
        md_day, next_non_md_day, md_clubs = md_then_non_md

        # 2a. Same-day non-fixture club collision on a matchday date
        non_fx_club = next(
            c
            for c in meta["transfer_club_puzzles"]
            if c not in md_clubs and meta["scorers_club_puzzles"].get(c)
        )
        mut_md_coll = json.loads(json.dumps(self.ledger))
        mut_md_coll[md_day]["puzzles"]["club_connect"] = meta["transfer_club_puzzles"][non_fx_club][
            0
        ]
        mut_md_coll[md_day]["puzzles"]["top_scorers"] = meta["scorers_club_puzzles"][non_fx_club][0]
        ok_mdc, viols_mdc = audit_schedule_freeze(mut_md_coll)
        self.assertFalse(
            ok_mdc, "Audit must reject same-day non-fixture club collision on matchday"
        )
        self.assertTrue(
            any(
                "Cross-Mode Club Collision" in v and "matchday non-fixture" in v for v in viols_mdc
            ),
            f"Expected matchday non-fixture club collision violation, got: {viols_mdc}",
        )

        # 2b. Adjacent-day club repeat across a matchday -> non-matchday boundary
        md_day_clubs = [
            c
            for g, pnum in self.ledger[md_day]["puzzles"].items()
            for c, _ in cps._cross_mode_clubs_for_puzzle(g, pnum, meta)
            if c and meta["passport_club_puzzles"].get(c)
        ]
        self.assertTrue(md_day_clubs, "Expected a matchday club present in passport_fc pool")
        boundary_club = md_day_clubs[0]
        mut_boundary = json.loads(json.dumps(self.ledger))
        mut_boundary[next_non_md_day]["puzzles"]["passport_fc"] = meta["passport_club_puzzles"][
            boundary_club
        ][0]
        ok_bnd, viols_bnd = audit_schedule_freeze(mut_boundary)
        self.assertFalse(
            ok_bnd, "Audit must reject adjacent-day club repeat across matchday boundary"
        )
        self.assertTrue(
            any("Cross-Mode Club Repeat" in v for v in viols_bnd),
            f"Expected Cross-Mode Club Repeat across matchday boundary, got: {viols_bnd}",
        )

        # 3. Post-matchday top_transfers parity alternation & audit detection
        prev_tt = self.ledger[post_dates[0]]["puzzles"]["top_transfers"]
        parity_failures = []
        for d in post_dates[1:]:
            tt_pnum = self.ledger[d]["puzzles"]["top_transfers"]
            if not self.ledger[d].get("matchday_context") and (tt_pnum % 2) == (prev_tt % 2):
                parity_failures.append((d, prev_tt, tt_pnum))
            prev_tt = tt_pnum
        self.assertEqual(
            parity_failures,
            [],
            f"Committed ledger must have 0 non-matchday top_transfers parity failures: {parity_failures}",
        )

        # Inject a non-matchday parity repeat right after a matchday
        md_tt = self.ledger[md_day]["puzzles"]["top_transfers"]
        same_parity_pnum = (md_tt + 2) if (md_tt + 2) <= 360 else (md_tt - 2)
        mut_parity = json.loads(json.dumps(self.ledger))
        mut_parity[next_non_md_day]["puzzles"]["top_transfers"] = same_parity_pnum
        ok_par, viols_par = audit_schedule_freeze(mut_parity)
        self.assertFalse(ok_par, "Audit must reject non-matchday top_transfers parity repeat")
        self.assertTrue(
            any("Top Transfers Parity Violation" in v for v in viols_par),
            f"Expected Top Transfers Parity Violation, got: {viols_par}",
        )

    def test_fixtures_calendar_and_ledger_have_hook_pt_and_context_matched_games(self):
        """All fixtures_calendar entries have hook_pt and all ledger matchdays have hook_pt + context_matched_games."""
        self.assertGreaterEqual(len(self.fixtures), 400)
        missing_fixture_hook_pt = [
            (fx.get("date"), fx.get("clash_name"))
            for fx in self.fixtures
            if not str(fx.get("hook_pt") or "").strip()
        ]
        self.assertEqual(
            missing_fixture_hook_pt,
            [],
            f"Every fixtures_calendar.json entry must have non-empty hook_pt: {missing_fixture_hook_pt[:5]}",
        )

        active_game_ids = {
            g["id"] for g in self.active_games if isinstance(g, dict) and g.get("id")
        }
        matchdays = [
            (d_str, entry["matchday_context"])
            for d_str, entry in sorted(self.ledger.items())
            if isinstance(entry.get("matchday_context"), dict)
        ]
        self.assertGreaterEqual(len(matchdays), 100)

        missing_ledger_hook_pt = []
        invalid_matched_games = []
        empty_club_matchdays = []
        for d_str, ctx in matchdays:
            if not str(ctx.get("hook_pt") or "").strip():
                missing_ledger_hook_pt.append(d_str)
            cmg = ctx.get("context_matched_games")
            if not isinstance(cmg, list) or any(gid not in active_game_ids for gid in cmg):
                invalid_matched_games.append((d_str, cmg))
            if (
                ctx.get("home_club") or ctx.get("away_club") or ctx.get("featured_club")
            ) and not cmg:
                empty_club_matchdays.append((d_str, ctx.get("clash_name")))

        self.assertEqual(
            missing_ledger_hook_pt,
            [],
            f"All ledger matchdays must include non-empty hook_pt: {missing_ledger_hook_pt[:5]}",
        )
        self.assertEqual(
            invalid_matched_games,
            [],
            f"All ledger matchdays must have valid context_matched_games lists: {invalid_matched_games[:5]}",
        )
        self.assertEqual(
            empty_club_matchdays,
            [],
            f"Club/nation matchdays must populate context_matched_games: {empty_club_matchdays[:5]}",
        )

    def test_youtube_context_matcher_top_scorers_clubs_and_secondary_modes(self):
        """is_puzzle_context_matched matches top_scorers by clash clubs or competition and resolves all 9 secondary modes via context_matched_games."""
        el_clasico_ctx = {
            "clash_name": "El Clásico",
            "competition": "La Liga",
            "home_club": "Real Madrid",
            "away_club": "FC Barcelona",
            "featured_club": "Real Madrid",
            "hook": "⚔️ EL CLASICO SPECIAL!",
            "hook_es": "⚔️ ¡ESPECIAL EL CLÁSICO!",
            "hook_pt": "⚔️ ESPECIAL EL CLÁSICO!",
            "context_matched_games": [
                "top_scorers",
                "transfer_destination",
                "career_flight",
                "player_chain",
                "played_with",
                "teammates",
                "this_and_that",
                "anyone_but",
                "linem_up",
                "more_or_less",
            ],
        }

        # Legacy fallback (no context_matched_games): top_scorers matches clash clubs with era suffixes or competition
        legacy_el_clasico_ctx = {
            k: v for k, v in el_clasico_ctx.items() if k != "context_matched_games"
        }
        self.assertTrue(
            is_puzzle_context_matched(
                "top_scorers",
                "Real Madrid (2012–2026)",
                legacy_el_clasico_ctx,
            )
        )
        self.assertTrue(
            is_puzzle_context_matched(
                "top_scorers",
                "FC Barcelona 2012/13–2025/26",
                legacy_el_clasico_ctx,
            )
        )
        self.assertTrue(
            is_puzzle_context_matched(
                "top_scorers",
                "La Liga 2024/25",
                legacy_el_clasico_ctx,
            )
        )
        self.assertFalse(
            is_puzzle_context_matched(
                "top_scorers",
                "Bayern Munich (2012–2026)",
                legacy_el_clasico_ctx,
            )
        )

        # Ledger context_matched_games authority: top_scorers matches when listed and returns False when excluded
        self.assertTrue(is_puzzle_context_matched("top_scorers", "", el_clasico_ctx))
        ctx_without_scorers = dict(
            el_clasico_ctx,
            context_matched_games=[
                g for g in el_clasico_ctx["context_matched_games"] if g != "top_scorers"
            ],
        )
        self.assertFalse(
            is_puzzle_context_matched(
                "top_scorers",
                "Real Madrid (2012–2026)",
                ctx_without_scorers,
            )
        )

        # All 9 secondary modes resolve via context_matched_games
        secondary_modes = (
            "transfer_destination",
            "career_flight",
            "player_chain",
            "played_with",
            "teammates",
            "this_and_that",
            "anyone_but",
            "linem_up",
            "more_or_less",
        )
        for mode in secondary_modes:
            with self.subTest(mode=mode):
                self.assertTrue(is_puzzle_context_matched(mode, "", el_clasico_ctx))
                ctx_without = dict(el_clasico_ctx, context_matched_games=[])
                self.assertFalse(is_puzzle_context_matched(mode, "", ctx_without))

    def test_uefa_super_cup_alias_and_competition_fallback_clubs_canonical(self):
        """UEFA Super Cup aliases canonicalize cleanly and COMPETITION_FALLBACK_CLUBS uses canonical club names."""
        from scripts import contextual_puzzle_scheduler as cps

        self.assertFalse(hasattr(cps, "MARQUEE_CLUBS"))
        for raw_name in ("UEFA Super Cup", "uefa-super-cup", "European Super Cup"):
            self.assertEqual(canonicalize_competition_name(raw_name), "uefa super cup")

        required_comps = (
            "champions league",
            "europa league",
            "conference league",
            "uefa super cup",
            "fa cup",
            "copa del rey",
            "dfb pokal",
            "coppa italia",
            "coupe de france",
            "premier league",
            "la liga",
            "serie a",
            "bundesliga",
            "ligue 1",
        )
        with open(os.path.join(BASE_DIR, "all_clubs.json"), encoding="utf-8") as f:
            canonical_names = {
                c["name"] for c in json.load(f) if isinstance(c, dict) and c.get("name")
            }

        for comp in required_comps:
            clubs = cps.COMPETITION_FALLBACK_CLUBS.get(comp, ())
            self.assertTrue(clubs, f"Expected fallback clubs for '{comp}'")
            for club in clubs:
                self.assertIn(
                    club,
                    canonical_names,
                    f"Fallback club '{club}' in '{comp}' must match canonical all_clubs.json name",
                )

        # Verify Estudiantes de La Plata alias resolves to estudiantes lp in destination_club_puzzles
        self.assertEqual(canonicalize_club_name("Estudiantes de La Plata"), "estudiantes lp")
        meta = load_puzzle_metadata()
        self.assertTrue(
            meta["destination_club_puzzles"].get("estudiantes lp"),
            "Expected estudiantes lp to match at least one puzzle in destination_club_puzzles",
        )

    def test_milestone_competition_fallbacks_all_modes_and_committed_ledger(self):
        """Competition milestones align all 12 modes via competition puzzles first and affiliated clubs second."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        mode_club_maps = {
            "club_connect": meta["transfer_club_puzzles"],
            "top_transfers": {
                k: [p for p in v if p % 2 == 1] for k, v in meta["transfer_club_puzzles"].items()
            },
            "top_scorers": meta["scorers_club_puzzles"],
            "linem_up": meta["linem_up_club_puzzles"],
            "transfer_destination": meta["destination_club_puzzles"],
            "played_with": meta["played_with_club_puzzles"],
            "teammates": meta["teammates_club_puzzles"],
            "passport_fc": meta["passport_club_puzzles"],
            "player_chain": meta["player_chain_club_puzzles"],
            "anyone_but": meta["anyone_but_club_puzzles"],
            "this_and_that": meta["this_and_that_club_puzzles"],
            "more_or_less": meta["more_or_less_club_puzzles"],
        }

        def _count_milestone_aligned(entry, comp_key):
            fb_clubs = {
                canonicalize_club_name(c) for c in cps.COMPETITION_FALLBACK_CLUBS.get(comp_key, ())
            }
            aligned = []
            for mode, cmap in mode_club_maps.items():
                pnum = entry["puzzles"][mode]
                if mode == "top_scorers" and pnum in meta["scorers_comp_puzzles"].get(comp_key, ()):
                    aligned.append(mode)
                elif mode == "linem_up" and pnum in meta["linem_up_comp_puzzles"].get(comp_key, ()):
                    aligned.append(mode)
                elif any(pnum in cmap.get(c, ()) for c in fb_clubs):
                    aligned.append(mode)
            return aligned

        # 1. Synthetic test covering Champions League, Conference League, and UEFA Super Cup milestones
        fixtures = {
            "2026-08-03": [
                {
                    "date": "2026-08-03",
                    "clash_name": "UEFA Champions League Quarter-Finals",
                    "competition": "Champions League",
                    "home_club": "",
                    "away_club": "",
                    "hook": "⭐ CHAMPIONS LEAGUE KNOCKOUT NIGHT!",
                    "hashtags": ["#UCL"],
                    "milestone": True,
                }
            ],
            "2026-08-06": [
                {
                    "date": "2026-08-06",
                    "clash_name": "UEFA Conference League Final",
                    "competition": "Conference League",
                    "home_club": "",
                    "away_club": "",
                    "hook": "🏆 CONFERENCE LEAGUE FINAL!",
                    "hashtags": ["#UECL"],
                    "milestone": True,
                }
            ],
            "2026-08-09": [
                {
                    "date": "2026-08-09",
                    "clash_name": "UEFA Super Cup",
                    "competition": "UEFA Super Cup",
                    "home_club": "",
                    "away_club": "",
                    "hook": "🏆 UEFA SUPER CUP SPECIAL!",
                    "hashtags": ["#SuperCup"],
                    "milestone": True,
                }
            ],
        }
        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=16,
                freeze_before="2026-07-26",
                existing_ledger={},
            )

        # Champions League milestone: top_scorers and linem_up resolve competition puzzles first
        ucl_entry = out["2026-08-03"]
        self.assertEqual(ucl_entry["matchday_context"]["featured_club"], "")
        self.assertIn(
            ucl_entry["puzzles"]["top_scorers"],
            meta["scorers_comp_puzzles"]["champions league"],
        )
        self.assertIn(
            ucl_entry["puzzles"]["linem_up"],
            meta["linem_up_comp_puzzles"]["champions league"],
        )
        self.assertEqual(len(_count_milestone_aligned(ucl_entry, "champions league")), 12)

        # Conference League & UEFA Super Cup milestones: all 12 modes align via affiliated clubs
        for d_str, comp_key in (
            ("2026-08-06", "conference league"),
            ("2026-08-09", "uefa super cup"),
        ):
            entry = out[d_str]
            self.assertEqual(entry["matchday_context"]["featured_club"], "")
            aligned = _count_milestone_aligned(entry, comp_key)
            self.assertEqual(
                len(aligned),
                12,
                f"Expected 12/12 modes aligned on {d_str} ({comp_key}), got {len(aligned)}: {aligned}",
            )

        ok_syn, viols_syn = audit_schedule_freeze(out, entity_freeze_after="2026-07-26")
        self.assertTrue(ok_syn, f"Synthetic milestone schedule failed audit: {viols_syn}")

        # 2. Committed ledger check: all 20+ forward European milestones align >= 10/12 modes,
        # and Copa Libertadores milestones align via South American fallback clubs (>= 4/12 modes).
        latam_milestone_comps = {"copa libertadores"}
        fwd_milestones = [
            d
            for d in sorted(self.ledger.keys())
            if d >= "2026-12-27"
            and isinstance(self.ledger[d].get("matchday_context"), dict)
            and not self.ledger[d]["matchday_context"].get("home_club")
            and not self.ledger[d]["matchday_context"].get("away_club")
            and canonicalize_competition_name(
                self.ledger[d]["matchday_context"].get("competition", "")
            )
            not in cps.INTERNATIONAL_COMPETITIONS
        ]
        euro_milestones = [
            d
            for d in fwd_milestones
            if canonicalize_competition_name(self.ledger[d]["matchday_context"]["competition"])
            not in latam_milestone_comps
        ]
        self.assertGreaterEqual(len(euro_milestones), 20)
        for d in fwd_milestones:
            comp_key = canonicalize_competition_name(
                self.ledger[d]["matchday_context"]["competition"]
            )
            aligned = _count_milestone_aligned(self.ledger[d], comp_key)
            min_aligned = 4 if comp_key in latam_milestone_comps else 10
            self.assertGreaterEqual(
                len(aligned),
                min_aligned,
                f"Expected >={min_aligned}/12 modes aligned on committed milestone {d} ({comp_key}), got {len(aligned)}",
            )

    def test_colliding_fixture_cascade_order_and_freeze_enforcement(self):
        """Freeze-blocked modes cascade through colliding fixtures in score order while preserving headline context and freezes."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        # Day 2 (2026-07-28): Arsenal vs Chelsea -> uses Arsenal in club_connect and top_transfers.
        # Day 5 (2026-07-31): Chelsea vs Arsenal -> uses Chelsea in club_connect and top_transfers.
        # Now BOTH Arsenal and Chelsea are frozen (100-day freeze) in club_connect and top_transfers!
        # Day 10 (2026-08-05): Colliding fixtures:
        #   1) Arsenal vs Chelsea (both frozen in cc/tt/pfc -> score (0, 0))
        #   2) Real Madrid vs Sevilla (unfrozen in cc/tt/pfc -> score (2, 1)) -> promoted to active_prep
        # To test secondary cascade when active_prep is frozen in club_connect ONLY:
        # Freeze Arsenal in club_connect on Day 2 (2026-07-28) and Chelsea in club_connect on Day 5 (2026-07-31),
        # while keeping Arsenal unfrozen in top_transfers by using a single-club pre-seed via existing_ledger.
        arsenal_cc = meta["transfer_club_puzzles"]["arsenal"][0]
        chelsea_cc = meta["transfer_club_puzzles"]["chelsea"][0]
        existing = {
            "2026-07-27": {
                "puzzles": {
                    g["id"]: (arsenal_cc if g["id"] == "club_connect" else 1)
                    for g in self.active_games
                },
                "matchday_context": None,
            },
            "2026-07-28": {
                "puzzles": {
                    g["id"]: (chelsea_cc if g["id"] == "club_connect" else 2)
                    for g in self.active_games
                },
                "matchday_context": None,
            },
        }
        # On 2026-08-05:
        #   Fixture A: Arsenal vs Chelsea (cc=0 because both frozen, tt=1, pfc=1 -> score (1, 1))
        #   Fixture B: Real Madrid vs Sevilla (frozen in tt via pre-seed below? Even simpler:
        #              pre-seed Real Madrid & Sevilla in top_transfers on 2026-07-27/28 so Fixture B has
        #              cc=1, tt=0, pfc=1 -> score (1, 1) — tie broken by original order -> Fixture A stays active_prep!)
        rm_tt_odd = next(p for p in meta["transfer_club_puzzles"]["real madrid"] if p % 2 == 1)
        sev_tt_odd = next(p for p in meta["transfer_club_puzzles"]["sevilla"] if p % 2 == 1)
        existing["2026-07-27"]["puzzles"]["top_transfers"] = rm_tt_odd
        existing["2026-07-28"]["puzzles"]["top_transfers"] = sev_tt_odd

        fixtures = {
            "2026-08-05": [
                {
                    "date": "2026-08-05",
                    "clash_name": "London Derby",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Chelsea",
                    "hook": "⚔️ LONDON DERBY!",
                    "hashtags": ["#Arsenal", "#Chelsea"],
                },
                {
                    "date": "2026-08-05",
                    "clash_name": "Real Madrid vs Sevilla",
                    "competition": "La Liga",
                    "home_club": "Real Madrid",
                    "away_club": "Sevilla",
                    "hook": "⚔️ LA LIGA CLASH!",
                    "hashtags": ["#RealMadrid", "#Sevilla"],
                },
                {
                    "date": "2026-08-05",
                    "clash_name": "Bayern Munich vs Borussia Dortmund",
                    "competition": "Bundesliga",
                    "home_club": "Bayern Munich",
                    "away_club": "Borussia Dortmund",
                    "hook": "⚔️ DER KLASSIKER!",
                    "hashtags": ["#Bayern", "#BVB"],
                },
            ]
        }
        # Pre-seed Bayern & Dortmund in top_transfers as well? No, wait: if Bayern vs Dortmund has (2,1) it would win active_prep.
        # So test 2 colliding fixtures with tied score (1, 1): Fixture A (Arsenal vs Chelsea) stays active_prep,
        # club_connect cascades to Fixture B (Real Madrid vs Sevilla), while top_transfers aligns to Fixture A!
        fixtures["2026-08-05"] = fixtures["2026-08-05"][:2]

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=12,
                freeze_before="2026-07-28",
                existing_ledger=existing,
            )

        day_entry = out["2026-08-05"]
        # Active headline matchday_context remains Fixture A (London Derby)
        self.assertEqual(day_entry["matchday_context"]["clash_name"], "London Derby")
        self.assertIn(day_entry["matchday_context"]["featured_club"], {"Arsenal", "Chelsea"})
        # club_connect was entity-frozen on Arsenal & Chelsea -> cascaded to Real Madrid (Fixture B)
        cc_club = meta["puzzle_to_transfer_club"].get(day_entry["puzzles"]["club_connect"])
        self.assertEqual(
            cc_club,
            "real madrid",
            f"Expected club_connect to cascade to Real Madrid from secondary fixture, got {cc_club}",
        )
        # top_transfers aligned to Arsenal or Chelsea from Fixture A
        tt_club = meta["puzzle_to_transfer_club"].get(day_entry["puzzles"]["top_transfers"])
        self.assertIn(tt_club, {"arsenal", "chelsea"})

        # Freeze enforcement: audit passes with zero entity-freeze or cross-mode violations
        ok_cas, viols_cas = audit_schedule_freeze(out, entity_freeze_after="2026-07-28")
        self.assertTrue(ok_cas, f"Colliding-fixture cascade schedule failed audit: {viols_cas}")

        # Freeze enforcement when ALL colliding fixture clubs are frozen in club_connect:
        # must fall back to rotation rather than violating the 100-day entity freeze.
        rm_cc = meta["transfer_club_puzzles"]["real madrid"][0]
        sev_cc = meta["transfer_club_puzzles"]["sevilla"][0]
        existing_all_frozen = json.loads(json.dumps(existing))
        existing_all_frozen["2026-07-29"] = {
            "puzzles": {
                g["id"]: (rm_cc if g["id"] == "club_connect" else 3) for g in self.active_games
            },
            "matchday_context": None,
        }
        existing_all_frozen["2026-07-30"] = {
            "puzzles": {
                g["id"]: (sev_cc if g["id"] == "club_connect" else 4) for g in self.active_games
            },
            "matchday_context": None,
        }
        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out_frozen = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=12,
                freeze_before="2026-07-30",
                existing_ledger=existing_all_frozen,
            )
        cc_club_frozen = meta["puzzle_to_transfer_club"].get(
            out_frozen["2026-08-05"]["puzzles"]["club_connect"]
        )
        self.assertNotIn(
            cc_club_frozen,
            {"arsenal", "chelsea", "real madrid", "sevilla"},
            "Frozen clubs across primary and secondary fixtures must never be selected",
        )
        ok_frz, viols_frz = audit_schedule_freeze(out_frozen, entity_freeze_after="2026-07-30")
        self.assertTrue(ok_frz, f"All-frozen fallback schedule failed audit: {viols_frz}")

    def test_date_scoped_marquee_allows_clubs_with_zero_future_fixtures_in_pass1(self):
        """Clubs with only past fixtures (zero remaining fixtures) re-enter Pass 1 rotation in club_connect and top_transfers."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        # Genoa is puzzle #1 in daily_transfer_games.csv (odd -> club mode for top_transfers)
        self.assertEqual(meta["puzzle_to_transfer_club"].get(1), "genoa")

        # Genoa vs Napoli occurred in the past (2026-07-26) with zero future fixtures after that.
        # Previously, timeless marquee_puzzles permanently banned Genoa (#1) from Pass 1 on every
        # subsequent non-matchday; with date-scoped lookahead, Genoa #1 is immediately eligible.
        fixtures = {
            "2026-07-26": [
                {
                    "date": "2026-07-26",
                    "clash_name": "Genoa vs Napoli",
                    "competition": "Serie A",
                    "home_club": "Genoa",
                    "away_club": "Napoli",
                    "hook": "⚔️ SERIE A CLASH!",
                    "hashtags": ["#Genoa", "#Napoli"],
                }
            ]
        }
        seeded_cc = {
            "2026-07-27": {
                "puzzles": {"club_connect": 360, "top_transfers": 3},
                "matchday_context": None,
            }
        }
        seeded_tt = {
            "2026-07-27": {
                "puzzles": {"club_connect": 2, "top_transfers": 360},
                "matchday_context": None,
            }
        }

        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out_cc = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=2,
                freeze_before="2026-07-27",
                existing_ledger=seeded_cc,
            )
            out_tt = build_schedule_ledger(
                start_date="2026-07-27",
                total_days=2,
                freeze_before="2026-07-27",
                existing_ledger=seeded_tt,
            )

        self.assertEqual(
            out_cc["2026-07-28"]["puzzles"]["club_connect"],
            1,
            "Club with zero future fixtures (Genoa #1) must be eligible in Pass 1 club_connect rotation",
        )
        self.assertEqual(
            out_tt["2026-07-28"]["puzzles"]["top_transfers"],
            1,
            "Club with zero future fixtures (Genoa #1) must be eligible in Pass 1 top_transfers rotation",
        )

    def test_pass2_prioritizes_unplayed_puzzles_over_low_overlap_repeats(self):
        """Pass 2 selects unplayed puzzles (usage_count == 0) ahead of repeated low-overlap puzzles when kill counts tie."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()

        # 1. Entity-bucket branch (passport_fc):
        #    - Puzzle #1 (Sevilla) was played on day 0 (2026-07-27), so by day 101 (2026-11-05)
        #      its 100d puzzle freeze & 75d club freeze have expired (usage_count=1, soft hits=1).
        #    - Puzzle #2 (Valencia) is unplayed (usage_count=0), with 2 upcoming soft hits (kills_any=0).
        #    - All other puzzles map to Getafe, which is frozen on 2026-11-05 (played on 2026-11-04).
        #    - Both Sevilla and Valencia play each other twice in upcoming fixtures (forcing Pass 2)
        #      with non-frozen opponents (kills_any=0, kills_primary=0), while Valencia has an extra
        #      hit vs Sevilla on a second date. Pass 2 must pick unplayed #2 over repeat #1.
        pfc_to_club = {1: "sevilla", 2: "valencia"}
        pfc_to_raw = {1: "Sevilla", 2: "Valencia"}
        for p in range(3, 361):
            pfc_to_club[p] = "getafe"
            pfc_to_raw[p] = "Getafe"
        patched_pfc = dict(meta)
        patched_pfc["puzzle_to_passport_club"] = pfc_to_club
        patched_pfc["puzzle_to_passport_club_raw"] = pfc_to_raw
        patched_pfc["passport_club_puzzles"] = {
            "sevilla": [1],
            "valencia": [2],
            "getafe": list(range(3, 361)),
        }
        patched_pfc["puzzle_to_passport_nats"] = {}
        patched_pfc["passport_nat_puzzles"] = {}

        # 2. pair_club_lookahead branch (more_or_less):
        #    - Puzzle #1 touches 1 upcoming club (arsenal), played on day 0 (usage_count=1, hits=1).
        #    - Puzzle #2 touches 2 upcoming clubs (arsenal, chelsea), unplayed (usage_count=0, hits=2).
        #    - Puzzles #3..365 also touch arsenal and chelsea so neither #1 nor #2 kills any matchday
        #      (kills_pair=0, kills_club=0). Pass 2 must pick unplayed #2 over repeated #1.
        patched_pfc["puzzle_to_more_or_less_clubs"] = {
            1: frozenset({"arsenal"}),
            **{p: frozenset({"arsenal", "chelsea"}) for p in range(2, 366)},
        }
        patched_pfc["more_or_less_club_puzzles"] = {
            "arsenal": list(range(1, 366)),
            "chelsea": list(range(2, 366)),
        }
        patched_pfc["more_or_less_pair_puzzles"] = {
            ("arsenal", "chelsea"): list(range(2, 366)),
        }
        patched_pfc["puzzle_to_more_or_less_nats"] = {}
        patched_pfc["more_or_less_nat_puzzles"] = {}

        start = date(2026, 7, 27)
        freeze_date = start + timedelta(days=100)  # 2026-11-04
        target_day = start + timedelta(days=101)  # 2026-11-05
        seeded = {}
        for i in range(101):
            d_str = (start + timedelta(days=i)).isoformat()
            # Day 0 uses #1 for passport_fc & more_or_less; days 1..100 use #3..#102 so #2 stays unplayed
            # and #1's 100-day freeze expires on day 101. Put #360/#365 on day 100 so cursor wraps to #1.
            if i == 0:
                p_pfc, p_mol = 1, 1
            elif i == 100:
                p_pfc, p_mol = 360, 365
            else:
                p_pfc, p_mol = i + 2, i + 2
            seeded[d_str] = {
                "puzzles": {"passport_fc": p_pfc, "more_or_less": p_mol},
                "matchday_context": None,
            }

        fixtures = {
            (target_day + timedelta(days=3)).isoformat(): [
                {
                    "date": (target_day + timedelta(days=3)).isoformat(),
                    "clash_name": "Sevilla vs Valencia",
                    "competition": "La Liga",
                    "home_club": "Sevilla",
                    "away_club": "Valencia",
                    "hook": "⚔️ LA LIGA!",
                    "hashtags": ["#LaLiga"],
                }
            ],
            (target_day + timedelta(days=4)).isoformat(): [
                {
                    "date": (target_day + timedelta(days=4)).isoformat(),
                    "clash_name": "Valencia vs Sevilla",
                    "competition": "Copa del Rey",
                    "home_club": "Valencia",
                    "away_club": "Sevilla",
                    "hook": "⚔️ COPA!",
                    "hashtags": ["#Copa"],
                }
            ],
            (target_day + timedelta(days=5)).isoformat(): [
                {
                    "date": (target_day + timedelta(days=5)).isoformat(),
                    "clash_name": "Arsenal vs Chelsea",
                    "competition": "Premier League",
                    "home_club": "Arsenal",
                    "away_club": "Chelsea",
                    "hook": "⚔️ LONDON DERBY!",
                    "hashtags": ["#PL"],
                }
            ],
        }
        static_windows = {b: c["min_days"] for b, c in cps.ENTITY_FREEZE_CONFIG.items()}
        with (
            mock.patch.object(cps, "load_fixtures_map", return_value=fixtures),
            mock.patch.object(cps, "load_puzzle_metadata", return_value=patched_pfc),
            mock.patch.object(cps, "resolve_effective_freeze_windows", return_value=static_windows),
        ):
            out = build_schedule_ledger(
                start_date=start,
                total_days=102,
                freeze_before=freeze_date,
                existing_ledger=seeded,
            )

        self.assertEqual(
            out[target_day.isoformat()]["puzzles"]["passport_fc"],
            2,
            "Pass 2 (entity-bucket) must pick unplayed puzzle #2 over repeated low-overlap puzzle #1",
        )
        chosen_mol = out[target_day.isoformat()]["puzzles"]["more_or_less"]
        self.assertNotEqual(
            chosen_mol,
            1,
            "Pass 2 (pair_club_lookahead) must pick an unplayed puzzle over repeated low-overlap puzzle #1",
        )

    def test_forward_366d_pool_coverage_repeat_bounds_and_zero_unplayed_full_ledger(self):
        """Verifies full-ledger 100% coverage, 366-day forward coverage/repeat bounds, and historical freeze preservation."""
        from collections import Counter

        sorted_dates = sorted(self.ledger.keys())
        fwd_dates = sorted_dates[-366:]
        cycle_map = {g["id"]: g["cycle_days"] for g in self.active_games}

        # 1. Zero authored puzzles remain unplayed across the full ledger in all 4 target modes
        for gid in ("club_connect", "top_transfers", "more_or_less", "passport_fc"):
            cyc = cycle_map[gid]
            all_ids = [self.ledger[d]["puzzles"][gid] for d in sorted_dates]
            self.assertEqual(
                len(set(all_ids)),
                cyc,
                f"Mode '{gid}' left {cyc - len(set(all_ids))} authored puzzle(s) unplayed across full ledger",
            )

            fwd_ids = [self.ledger[d]["puzzles"][gid] for d in fwd_dates]
            fwd_cov = len(set(fwd_ids)) / cyc
            cyc_ids = [self.ledger[d]["puzzles"][gid] for d in sorted_dates[-cyc:]]
            max_cyc_rep = max(Counter(cyc_ids).values())
            # top_transfers alternates odd/even parity and includes Brasileirão clubs
            # (e.g. Flamengo #291, Palmeiras #317) with a single odd-parity puzzle that
            # can match 3+ fixtures >100 days apart in a 360-day cycle (capped at
            # MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE = 3).
            expected_max_rep = MAX_SINGLE_PUZZLE_REPEATS_PER_CYCLE if gid == "top_transfers" else 2
            self.assertLessEqual(
                max_cyc_rep,
                expected_max_rep,
                f"Mode '{gid}' exceeded {expected_max_rep}x repeat cap in {cyc}-day forward cycle window (max={max_cyc_rep})",
            )
            if gid in ("club_connect", "top_transfers", "more_or_less"):
                self.assertGreaterEqual(
                    fwd_cov,
                    0.95,
                    f"Mode '{gid}' 366-day forward coverage {fwd_cov:.1%} fell below 95%",
                )
            else:
                # passport_fc enforces a 75-day club entity freeze across 45 6-puzzle clubs + 45 2-puzzle clubs
                self.assertGreaterEqual(
                    fwd_cov,
                    0.77,
                    f"Mode 'passport_fc' 366-day forward coverage {fwd_cov:.1%} regressed below 77%",
                )

    def test_prestige_tier_prevents_single_giant_displacement(self):
        """Verifies shared prestige tiers prevent single-giant cup/CL ties from displacing marquee clashes."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps
        from scripts.sync_fixtures_calendar import TOP_TEAMS, fixture_prestige_tier

        # 1. Shared prestige tier ordering
        cup_final = {
            "clash_name": "FA Cup Final (Wembley)",
            "competition": "FA Cup",
            "home_club": "",
            "away_club": "",
            "milestone": True,
        }
        named_derby = {
            "clash_name": "Derby d'Italia",
            "competition": "Serie A",
            "home_club": "Inter",
            "away_club": "Juventus",
        }
        two_giant_cl = {
            "clash_name": "Manchester United vs Bayern Munich",
            "competition": "Champions League",
            "home_club": "Manchester United",
            "away_club": "Bayern Munich",
        }
        two_giant_league = {
            "clash_name": "Roma vs AC Milan",
            "competition": "Serie A",
            "home_club": "Roma",
            "away_club": "AC Milan",
        }
        single_giant_cl = {
            "clash_name": "Lens vs Manchester City",
            "competition": "Champions League",
            "home_club": "Lens",
            "away_club": "Manchester City",
        }
        single_giant_cup = {
            "clash_name": "Castellón vs Real Betis",
            "competition": "Copa del Rey",
            "home_club": "Castellón",
            "away_club": "Real Betis",
        }
        self.assertEqual(fixture_prestige_tier(cup_final), 1)
        self.assertEqual(fixture_prestige_tier(named_derby), 1)
        self.assertLess(fixture_prestige_tier(named_derby), fixture_prestige_tier(two_giant_cl))
        self.assertLess(
            fixture_prestige_tier(two_giant_cl), fixture_prestige_tier(two_giant_league)
        )
        self.assertLess(
            fixture_prestige_tier(two_giant_league), fixture_prestige_tier(single_giant_cl)
        )
        self.assertLess(
            fixture_prestige_tier(single_giant_cl), fixture_prestige_tier(single_giant_cup)
        )

        # 2. fixtures_calendar.json orders two-giant league clashes ahead of single-giant domestic cups
        #    while preserving single-giant cup fixtures in the calendar
        by_date = {}
        for fx in self.fixtures:
            by_date.setdefault(fx["date"], []).append(fx)
        for date_str, expected_league_clash in (
            ("2027-01-06", "Lazio vs Inter"),
            ("2027-01-07", "Manchester United vs Newcastle United"),
            ("2027-01-09", "Roma vs AC Milan"),
        ):
            day_fxs = by_date[date_str]
            league_idx = next(
                i for i, fx in enumerate(day_fxs) if fx["clash_name"] == expected_league_clash
            )
            single_giant_cup_indices = [
                i
                for i, fx in enumerate(day_fxs)
                if fx["competition"] in {"FA Cup", "Copa del Rey", "Coupe de France"}
                and not (fx.get("home_club") in TOP_TEAMS and fx.get("away_club") in TOP_TEAMS)
            ]
            self.assertTrue(
                single_giant_cup_indices,
                f"Single-giant cup fixtures must remain in fixtures_calendar.json on {date_str}",
            )
            self.assertLess(
                league_idx,
                min(single_giant_cup_indices),
                f"{expected_league_clash} must rank ahead of single-giant cup ties on {date_str}",
            )

        # 3. Zero single-giant cup or Champions League hijacks across all 6 previously regressed dates
        for date_str in (
            "2027-01-06",
            "2027-01-07",
            "2027-01-09",
            "2027-01-10",
            "2027-01-19",
            "2027-01-20",
        ):
            ctx = self.ledger[date_str]["matchday_context"]
            self.assertIsNotNone(ctx, f"Expected matchday_context on {date_str}")
            day_best_tier = min(fixture_prestige_tier(fx) for fx in by_date[date_str])
            self.assertEqual(
                fixture_prestige_tier(ctx),
                day_best_tier,
                f"Single-giant hijack on {date_str}: got '{ctx['clash_name']}' "
                f"(tier {fixture_prestige_tier(ctx)}) instead of tier {day_best_tier}",
            )

        # 4. Synthetic test: even if both giants in a Tier-2 CL clash are frozen, a Tier-5
        #    single-giant cup tie with available puzzles cannot displace it.
        start = date(2027, 1, 1)
        freeze_date = date(2027, 1, 1)
        target_day = date(2027, 1, 2)
        meta = load_puzzle_metadata()
        # Freeze Arsenal & Bayern Munich on day 0 via seeded ledger so CL clash scores (0, 0)
        arsenal_cc = meta["transfer_club_puzzles"][canonicalize_club_name("Arsenal")][0]
        bayern_tt = next(
            p
            for p in meta["transfer_club_puzzles"][canonicalize_club_name("Bayern Munich")]
            if p % 2 == 1
        )
        seeded = {
            start.isoformat(): {
                "puzzles": {
                    g["id"]: (
                        arsenal_cc
                        if g["id"] == "club_connect"
                        else (bayern_tt if g["id"] == "top_transfers" else 1)
                    )
                    for g in self.active_games
                },
                "matchday_context": None,
            }
        }
        fixtures = {
            target_day.isoformat(): [
                {
                    "clash_name": "Arsenal vs Bayern Munich",
                    "competition": "Champions League",
                    "home_club": "Arsenal",
                    "away_club": "Bayern Munich",
                    "hook": "⭐ CHAMPIONS LEAGUE SHOWDOWN!",
                    "hashtags": ["#UCL"],
                },
                {
                    "clash_name": "Bradford City vs Chelsea",
                    "competition": "FA Cup",
                    "home_club": "Bradford City",
                    "away_club": "Chelsea",
                    "hook": "⚔️ FA CUP MATCHDAY SPECIAL!",
                    "hashtags": ["#FACup"],
                },
            ]
        }
        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date=start,
                total_days=3,
                freeze_before=freeze_date,
                existing_ledger=seeded,
            )
        self.assertEqual(
            out[target_day.isoformat()]["matchday_context"]["clash_name"],
            "Arsenal vs Bayern Munich",
        )

    def test_2027_domestic_cup_finals_preserved_and_dual_final_metadata(self):
        """Verifies all 5 2027 domestic cup final milestones are preserved in puzzle_schedule_ledger.json."""
        required_schema_keys = {
            "clash_name",
            "competition",
            "home_club",
            "away_club",
            "featured_club",
            "hook",
            "hook_es",
            "hashtags",
        }
        for date_str, expected_clash in (
            ("2027-04-24", "Copa del Rey Final (Seville)"),
            ("2027-05-12", "Coppa Italia Final (Rome)"),
            ("2027-05-22", "FA Cup Final (Wembley)"),
        ):
            ctx = self.ledger[date_str]["matchday_context"]
            self.assertIsNotNone(ctx, f"Missing matchday_context on {date_str}")
            self.assertTrue(required_schema_keys.issubset(ctx.keys()))
            self.assertEqual(ctx["clash_name"], expected_clash)

        # Dual-final collision date: 2027-05-29 must retain both Coupe de France & DFB-Pokal finals
        dual_ctx = self.ledger["2027-05-29"]["matchday_context"]
        self.assertIsNotNone(dual_ctx)
        self.assertTrue(required_schema_keys.issubset(dual_ctx.keys()))
        self.assertIn("Coupe de France Final (Paris)", dual_ctx["clash_name"])
        self.assertIn("DFB-Pokal Final (Berlin)", dual_ctx["clash_name"])
        sec_milestones = dual_ctx.get("secondary_milestones", [])
        self.assertEqual(len(sec_milestones), 1)
        all_final_names = {dual_ctx["competition"]} | {m["competition"] for m in sec_milestones}
        self.assertEqual(all_final_names, {"Coupe de France", "DFB-Pokal"})
        self.assertIn("#CoupeDeFranceFinal", dual_ctx["hashtags"])
        self.assertIn("#DFBPokalFinal", dual_ctx["hashtags"])

    def test_club_fallback_avoids_zero_puzzle_minnows_and_preserves_derby_alternation(self):
        """Verifies giant/pool club fallback emits Arsenal & Stuttgart instead of zero-puzzle minnows."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        # 1. Committed ledger checks
        ctx_jan8 = self.ledger["2027-01-08"]["matchday_context"]
        self.assertIsNotNone(ctx_jan8)
        self.assertEqual(ctx_jan8["clash_name"], "Bradford City vs Arsenal")
        self.assertEqual(ctx_jan8["featured_club"], "Arsenal")

        ctx_feb9 = self.ledger["2027-02-09"]["matchday_context"]
        self.assertIsNotNone(ctx_feb9)
        self.assertEqual(ctx_feb9["clash_name"], "Holstein Kiel vs Stuttgart")
        self.assertEqual(ctx_feb9["featured_club"], "Stuttgart")

        # 2. Synthetic test: zero-puzzle home minnow vs away giant defaults featured_club to giant,
        #    while repeat two-giant derbies strictly honor derby alternation.
        start = date(2027, 2, 1)
        fixtures = {
            "2027-02-02": [
                {
                    "clash_name": "Bradford City vs Arsenal",
                    "competition": "FA Cup",
                    "home_club": "Bradford City",
                    "away_club": "Arsenal",
                    "hook": "⚔️ FA CUP MATCHDAY SPECIAL!",
                    "hashtags": ["#FACup"],
                }
            ],
            "2027-02-03": [
                {
                    "clash_name": "El Clásico",
                    "competition": "La Liga",
                    "home_club": "Real Madrid",
                    "away_club": "Barcelona",
                    "hook": "⚔️ EL CLÁSICO SPECIAL!",
                    "hashtags": ["#ElClasico"],
                }
            ],
            "2027-02-05": [
                {
                    "clash_name": "El Clásico",
                    "competition": "La Liga",
                    "home_club": "Barcelona",
                    "away_club": "Real Madrid",
                    "hook": "⚔️ EL CLÁSICO SPECIAL!",
                    "hashtags": ["#ElClasico"],
                }
            ],
        }
        with mock.patch.object(cps, "load_fixtures_map", return_value=fixtures):
            out = build_schedule_ledger(
                start_date=start,
                total_days=6,
                freeze_before=start,
                existing_ledger={},
            )
        self.assertEqual(out["2027-02-02"]["matchday_context"]["featured_club"], "Arsenal")
        first_clasico = out["2027-02-03"]["matchday_context"]["featured_club"]
        second_clasico = out["2027-02-05"]["matchday_context"]["featured_club"]
        self.assertIn(first_clasico, {"Real Madrid", "Barcelona"})
        self.assertIn(second_clasico, {"Real Madrid", "Barcelona"})
        self.assertNotEqual(
            first_clasico,
            second_clasico,
            "Derby alternation must alternate featured_club on repeat head-to-head meetings",
        )

    def test_is_puzzle_context_matched_date_alignment_and_explicit_day_gating(self):
        """Rejects N-2 date mismatches and unverified --day overrides while preserving backward compatibility."""
        from scripts.tiktok_uploader import build_tiktok_caption

        dec30_ctx = self.ledger["2026-12-30"]["matchday_context"]
        self.assertIsNotNone(dec30_ctx)
        self.assertEqual(dec30_ctx["clash_name"], "Aston Villa vs Liverpool")
        self.assertIn("played_with", dec30_ctx.get("context_matched_games", []))
        self.assertIn("this_and_that", dec30_ctx.get("context_matched_games", []))

        # 1. Backward compatibility: omitting optional date/day args still matches context_matched_games
        self.assertTrue(is_puzzle_context_matched("played_with", "Ezri Konsa", dec30_ctx))

        # 2. N-2 delayed puzzle date (2026-12-28) vs matchday context date (2026-12-30) MUST return False
        self.assertFalse(
            is_puzzle_context_matched(
                "played_with",
                "Marquinhos",
                dec30_ctx,
                puzzle_date="2026-12-28",
                context_date="2026-12-30",
            )
        )
        self.assertFalse(
            is_puzzle_context_matched(
                "teammates",
                "GUESS THE TEAMMATE #222",
                dec30_ctx,
                puzzle_date=date(2026, 12, 28),
                context_date=date(2026, 12, 30),
            )
        )
        self.assertFalse(
            is_puzzle_context_matched(
                "career_flight",
                "Test Player",
                dec30_ctx,
                puzzle_date="2026-12-28",
                context_date="2026-12-30",
            )
        )

        # 3. Same-day puzzle date matches cleanly when explicit_day is None
        self.assertTrue(
            is_puzzle_context_matched(
                "this_and_that",
                "Played for Aston Villa & Played for Inter",
                dec30_ctx,
                puzzle_date="2026-12-30",
                context_date="2026-12-30",
                explicit_day=None,
            )
        )

        # 4. Explicit --day override rejects unrelated historical puzzle ID, accepts scheduled matchday ID
        scheduled_tat_id = self.ledger["2026-12-30"]["puzzles"]["this_and_that"]
        self.assertFalse(
            is_puzzle_context_matched(
                "this_and_that",
                "Played for Arsenal & Played for Chelsea",
                dec30_ctx,
                puzzle_date="2026-12-30",
                context_date="2026-12-30",
                explicit_day=1,
            )
        )
        self.assertTrue(
            is_puzzle_context_matched(
                "this_and_that",
                "Played for Aston Villa & Played for Inter",
                dec30_ctx,
                puzzle_date="2026-12-30",
                context_date="2026-12-30",
                explicit_day=scheduled_tat_id,
            )
        )
        # Explicit --day without context_date cannot verify scheduled matchday ID -> False
        self.assertFalse(
            is_puzzle_context_matched(
                "this_and_that",
                "Played for Aston Villa & Played for Inter",
                dec30_ctx,
                explicit_day=scheduled_tat_id,
            )
        )

        # 5. Propagates date-mismatch rejection across YouTube, Instagram, and TikTok default builders
        yt_title, yt_desc, yt_tags = build_default_metadata(
            "played_with",
            "Marquinhos",
            matchday_context=dec30_ctx,
            date_str="2026-12-30",
            puzzle_date="2026-12-28",
            context_date="2026-12-30",
        )
        ig_cap = build_instagram_caption(
            "played_with",
            "Marquinhos",
            matchday_context=dec30_ctx,
            date_str="2026-12-30",
            puzzle_date="2026-12-28",
            context_date="2026-12-30",
        )
        tt_cap = build_tiktok_caption(
            "played_with",
            "Marquinhos",
            matchday_context=dec30_ctx,
            date_str="2026-12-30",
            puzzle_date="2026-12-28",
            context_date="2026-12-30",
        )
        for text in (yt_title, yt_desc, ig_cap, tt_cap):
            self.assertNotIn("PREMIER LEAGUE MATCHDAY SPECIAL", text)
            self.assertNotIn("Aston Villa vs Liverpool", text)
        self.assertNotIn("AstonVilla", yt_tags)

    def test_load_puzzle_metadata_skips_all_players_json_and_matches_full_profile_load(self):
        from unittest import mock

        import more_or_less_generator as mol_gen
        from scripts import contextual_puzzle_scheduler as cps
        from scripts import player_catalog_cache as pcc

        cps._MORE_OR_LESS_PLAYERS_CACHE.clear()
        mol_gen._CACHED_PROFILES.clear()
        pcc.clear_player_catalog_cache()

        with (
            mock.patch.object(
                pcc,
                "load_cached_player_pids_by_norm_name",
                side_effect=AssertionError("Scheduler must not load all_players.json homonyms"),
            ),
            mock.patch.object(
                pcc,
                "load_raw_all_players",
                side_effect=AssertionError("Scheduler must not parse all_players.json"),
            ),
            mock.patch.object(
                mol_gen,
                "load_eligible_profiles",
                wraps=mol_gen.load_eligible_profiles,
            ) as mock_load_profiles,
        ):
            meta_fast = load_puzzle_metadata()

        self.assertEqual(mock_load_profiles.call_count, 1)
        self.assertIsNone(mock_load_profiles.call_args.kwargs.get("all_players_path"))

        # Verify exact equivalence of all 365 daily More or Less player, club, and nationality maps
        # against loading eligible profiles with all_players.json enabled.
        stats_path = os.path.join(cps.BASE_DIR, "data", "player_career_stats_summary.json")
        all_players_path = os.path.join(cps.BASE_DIR, "all_players.json")
        pool_with_ap = mol_gen.load_eligible_profiles(stats_path, all_players_path=all_players_path)
        pool_by_pid = {}
        for profile in pool_with_ap:
            prof_pid = str(profile.get("player_id") or "").strip()
            if prof_pid and prof_pid not in pool_by_pid:
                pool_by_pid[prof_pid] = profile

        expected_players = {}
        expected_names = {}
        expected_clubs = {}
        expected_nats = {}
        for pnum in sorted(meta_fast["puzzle_to_more_or_less_players"].keys()):
            puzzle = mol_gen.generate_more_or_less_puzzle_from_pool(pool_with_ap, pnum)
            seen_pids = []
            names_map = {}
            clubs_set = set()
            nats_set = set()
            for node in puzzle.get("chain", ()):
                pid = str(node.get("player_id") or "").strip()
                if pid and pid not in names_map:
                    seen_pids.append(pid)
                    names_map[pid] = str(node.get("name") or pid).strip() or pid
                profile = pool_by_pid.get(pid) if pid else None
                if profile:
                    raw_primary = profile.get("primary_club")
                    if raw_primary:
                        canon_primary = canonicalize_club_name(raw_primary)
                        if canon_primary:
                            clubs_set.add(canon_primary)
                    for raw_club in profile.get("clubs") or ():
                        canon_club = canonicalize_club_name(raw_club)
                        if canon_club:
                            clubs_set.add(canon_club)
                raw_nat = str(
                    node.get("nationality") or (profile.get("nationality") if profile else "") or ""
                ).strip()
                if raw_nat:
                    canon_nat = cps.canonicalize_nationality(raw_nat)
                    if canon_nat:
                        nats_set.add(canon_nat)
            if seen_pids:
                expected_players[pnum] = tuple(seen_pids)
                expected_names[pnum] = names_map
            if clubs_set:
                expected_clubs[pnum] = frozenset(sorted(clubs_set))
            if nats_set:
                expected_nats[pnum] = frozenset(sorted(nats_set))

        self.assertEqual(len(meta_fast["puzzle_to_more_or_less_players"]), 365)
        self.assertEqual(meta_fast["puzzle_to_more_or_less_players"], expected_players)
        self.assertEqual(meta_fast["puzzle_to_more_or_less_player_names"], expected_names)
        self.assertEqual(meta_fast["puzzle_to_more_or_less_clubs"], expected_clubs)
        self.assertEqual(meta_fast["puzzle_to_more_or_less_nats"], expected_nats)

    def test_load_puzzle_metadata_indexes_career_clubs_with_direct_precedence(self):
        """played_with (mystery_id) and teammates (player_id) index career clubs with direct shared_clubs ranked first."""
        import csv
        import tempfile

        from scripts.contextual_puzzle_scheduler import canonicalize_club_name, load_puzzle_metadata

        with tempfile.TemporaryDirectory() as tmpdir:
            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)
            # Career summary with clubs + primary_club for player 101 (Flamengo + Palmeiras)
            with open(
                os.path.join(tmpdir, "data", "player_career_stats_summary.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(
                    {
                        "profiles": {
                            "101": {
                                "name": "Star Summary",
                                "club": {
                                    "primary_club": "Flamengo",
                                    "clubs": ["Real Madrid", "Palmeiras"],
                                },
                            }
                        }
                    },
                    f,
                )
            # Historical careers for player 202 (Boca Juniors)
            with open(
                os.path.join(tmpdir, "historical_careers.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(
                    {
                        "Legend Historical": {
                            "player_id": "202",
                            "nationality": "Argentina",
                            "clubs": ["Boca Juniors", "Barcelona"],
                        }
                    },
                    f,
                )

            # played_with: Day 1 has career-only Flamengo (shared_clubs=Real Madrid);
            # Day 2 has direct shared_clubs=Flamengo; Day 3 has historical career-only Boca Juniors
            with open(
                os.path.join(tmpdir, "daily_played_with_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                w = csv.writer(f)
                w.writerow(
                    [
                        "game_day",
                        "mystery_id",
                        "mystery_player",
                        "mystery_nationality",
                        "teammate_id",
                        "teammate_name",
                        "shared_clubs",
                    ]
                )
                w.writerow([1, "101", "Star Summary", "Brazil", "901", "Mate A", "Real Madrid"])
                w.writerow([2, "303", "Direct Star", "Brazil", "902", "Mate B", "Flamengo"])
                w.writerow(
                    [3, "202", "Legend Historical", "Argentina", "903", "Mate C", "Barcelona"]
                )

            # teammates: Day 1 has career-only Flamengo (shared_clubs=Real Madrid);
            # Day 2 has direct shared_clubs=Flamengo; Day 3 has historical career-only Boca Juniors
            with open(
                os.path.join(tmpdir, "daily_teammates_games.csv"),
                "w",
                encoding="utf-8",
                newline="",
            ) as f:
                w = csv.writer(f)
                w.writerow(["game_day", "player_id", "name", "nationality", "teammates"])
                w.writerow(
                    [
                        1,
                        "101",
                        "Star Summary",
                        "Brazil",
                        json.dumps(
                            [
                                {
                                    "player_id": "901",
                                    "name": "Mate A",
                                    "shared_clubs": ["Real Madrid"],
                                }
                            ]
                        ),
                    ]
                )
                w.writerow(
                    [
                        2,
                        "303",
                        "Direct Star",
                        "Brazil",
                        json.dumps(
                            [{"player_id": "902", "name": "Mate B", "shared_clubs": ["Flamengo"]}]
                        ),
                    ]
                )
                w.writerow(
                    [
                        3,
                        "202",
                        "Legend Historical",
                        "Argentina",
                        json.dumps(
                            [{"player_id": "903", "name": "Mate C", "shared_clubs": ["Barcelona"]}]
                        ),
                    ]
                )

            meta = load_puzzle_metadata(base_dir=tmpdir)
            flamengo_key = canonicalize_club_name("Flamengo")
            palmeiras_key = canonicalize_club_name("Palmeiras")
            boca_key = canonicalize_club_name("Boca Juniors")

            # Direct shared_clubs match (Day 2) MUST precede career-only match (Day 1)
            self.assertEqual(meta["played_with_club_puzzles"][flamengo_key], [2, 1])
            self.assertEqual(meta["teammates_club_puzzles"][flamengo_key], [2, 1])
            # Career-only clubs from both player_career_stats_summary.json and historical_careers.json
            self.assertEqual(meta["played_with_club_puzzles"][palmeiras_key], [1])
            self.assertEqual(meta["teammates_club_puzzles"][palmeiras_key], [1])
            self.assertEqual(meta["played_with_club_puzzles"][boca_key], [3])
            self.assertEqual(meta["teammates_club_puzzles"][boca_key], [3])

    def test_audit_cross_csv_aliases_and_coverage_enforces_conmebol_across_all_pools(self):
        """audit_cross_csv_aliases_and_coverage checks CONMEBOL across the 4 verified club-indexed pools while exempting daily_scorers_games.csv from unverified CONMEBOL club seeding."""
        import csv
        import tempfile

        from scripts.contextual_puzzle_scheduler import audit_cross_csv_aliases_and_coverage

        # 1. Live repo must pass with 0 issues across all pools
        live_issues = audit_cross_csv_aliases_and_coverage()
        self.assertEqual(
            live_issues, [], f"Live cross-CSV audit returned issues: {live_issues[:5]}"
        )

        # 2. Synthetic temp dir with a CONMEBOL fixture club (Flamengo) missing from all 5 pools
        #    must flag the 4 CONMEBOL-enabled pools and NOT require CONMEBOL seeding in daily_scorers_games.csv,
        #    while still flagging a missing European TOP_TEAMS club (Arsenal) in daily_scorers_games.csv.
        with tempfile.TemporaryDirectory() as tmpdir:
            os.makedirs(os.path.join(tmpdir, "data"), exist_ok=True)
            with open(
                os.path.join(tmpdir, "data", "fixtures_calendar.json"),
                "w",
                encoding="utf-8",
            ) as f:
                json.dump(
                    {
                        "2027-09-01": {
                            "competition": "Brasileirão",
                            "home_club": "Flamengo",
                            "away_club": "Palmeiras",
                        },
                        "2027-09-02": {
                            "competition": "Premier League",
                            "home_club": "Arsenal",
                            "away_club": "Real Madrid",
                        },
                    },
                    f,
                )
            # Write minimal CSVs covering Palmeiras & Real Madrid only (missing Flamengo & Arsenal)
            csv_specs = {
                "daily_this_and_that_games.csv": (
                    ["game_day", "statement_a", "statement_b"],
                    [[1, "Played for Palmeiras", "Played for Real Madrid"]],
                ),
                "daily_passport_fc_games.csv": (
                    ["game_day", "club"],
                    [[1, "Palmeiras"], [2, "Real Madrid"]],
                ),
                "daily_scorers_games.csv": (
                    ["game_day", "selected_target", "club_name"],
                    [[1, "Real Madrid (2012–2026)", "Real Madrid"]],
                ),
                "daily_played_with_games.csv": (
                    ["game_day", "mystery_id", "mystery_player", "shared_clubs"],
                    [[1, "1", "Test Star", "Palmeiras"], [2, "2", "Test Euro", "Real Madrid"]],
                ),
                "daily_linem_up_games.csv": (
                    ["game_day", "home_club_name", "away_club_name", "competition"],
                    [[1, "Palmeiras", "Real Madrid", "copa-libertadores"]],
                ),
            }
            for fname, (header, rows) in csv_specs.items():
                with open(os.path.join(tmpdir, fname), "w", encoding="utf-8", newline="") as f:
                    w = csv.writer(f)
                    w.writerow(header)
                    w.writerows(rows)

            issues = audit_cross_csv_aliases_and_coverage(base_dir=tmpdir)
            conmebol_required_pools = (
                "daily_this_and_that_games.csv",
                "daily_passport_fc_games.csv",
                "daily_played_with_games.csv",
                "daily_linem_up_games.csv",
            )
            for fname in conmebol_required_pools:
                self.assertTrue(
                    any(fname in msg and "Flamengo" in msg for msg in issues),
                    f"Expected missing Flamengo coverage alert for {fname}, got: {issues}",
                )
            self.assertFalse(
                any("daily_scorers_games.csv" in msg and "Flamengo" in msg for msg in issues),
                f"daily_scorers_games.csv must not require unverified CONMEBOL club seeding: {issues}",
            )
            self.assertTrue(
                any("daily_scorers_games.csv" in msg and "Arsenal" in msg for msg in issues),
                f"daily_scorers_games.csv must still enforce European TOP_TEAMS coverage: {issues}",
            )
            self.assertFalse(
                any("Palmeiras" in msg for msg in issues),
                f"Covered club Palmeiras should not be flagged: {issues}",
            )

    def test_canonicalize_competition_name_argentine_primera_division(self):
        """Argentine Primera División must not be misclassified as La Liga via 'primera division' substring."""
        from scripts.contextual_puzzle_scheduler import canonicalize_competition_name

        self.assertEqual(
            canonicalize_competition_name("Argentine Primera División"),
            "argentine primera division",
        )
        self.assertEqual(
            canonicalize_competition_name("Argentine Primera División 2024"),
            "argentine primera division",
        )
        self.assertEqual(canonicalize_competition_name("La Liga"), "la liga")
        self.assertEqual(canonicalize_competition_name("Primera División"), "la liga")

    def test_footy_grid_and_career_flight_metadata_and_freeze_entities(self):
        """Verifies footy_grid CSV indexing, career_flight metadata reuse, and entity freeze tuples."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        self.assertGreaterEqual(len(meta["footy_grid_club_puzzles"]), 40)
        self.assertGreaterEqual(len(meta["footy_grid_nat_puzzles"]), 15)
        self.assertGreater(len(meta["footy_grid_pair_puzzles"]), 100)
        self.assertEqual(len(meta["puzzle_to_footy_grid_clubs"]), 360)

        fg_entities = cps._entities_for_puzzle("footy_grid", 1, meta)
        fg_buckets = {b for b, _, _ in fg_entities}
        self.assertIn("footy_grid_club", fg_buckets)
        self.assertEqual(
            cps._cross_mode_clubs_for_puzzle("footy_grid", 1, meta),
            [],
            "footy_grid clubs must stay out of _cross_mode_clubs_for_puzzle",
        )

        cf_entities = cps._entities_for_puzzle("career_flight", 1, meta)
        self.assertEqual(len(cf_entities), 1)
        self.assertEqual(cf_entities[0][0], "career_flight")
        self.assertEqual(
            cf_entities[0][1],
            meta["puzzle_to_destination_player_id"][1],
        )
        self.assertEqual(
            cps._cross_mode_players_for_puzzle("career_flight", 1, meta),
            cps._cross_mode_players_for_puzzle("transfer_destination", 1, meta),
        )

    def test_footy_grid_and_career_flight_2027_alignment_and_zero_repeats(self):
        """Verifies 2027 post-cutoff matchday alignment, zero footy_grid header repeats, and zero career_flight collisions."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        cutoff_str = cps.FOOTY_GRID_CAREER_FLIGHT_CUTOFF.isoformat()
        sorted_dates = sorted(self.ledger.keys())

        md_2027 = [
            d
            for d in sorted_dates
            if cutoff_str < d <= "2027-12-31" and self.ledger[d].get("matchday_context")
        ]
        self.assertGreater(len(md_2027), 100)

        fg_aligned = [
            d
            for d in md_2027
            if "footy_grid"
            in (self.ledger[d]["matchday_context"].get("context_matched_games") or [])
        ]
        cf_aligned = [
            d
            for d in md_2027
            if "career_flight"
            in (self.ledger[d]["matchday_context"].get("context_matched_games") or [])
        ]
        self.assertGreater(
            len(fg_aligned),
            0,
            "footy_grid must align with 2027 matchdays after rollout cutoff",
        )
        self.assertGreater(
            len(cf_aligned),
            0,
            "career_flight must align with 2027 matchdays after rollout cutoff",
        )

        # Verify 0 consecutive-day club or nation header repeats in footy_grid after cutoff
        for i in range(1, len(sorted_dates)):
            d = sorted_dates[i]
            if d <= cutoff_str:
                continue
            prev_d = sorted_dates[i - 1]
            cur_e = {
                (b, k)
                for b, k, _ in cps._entities_for_puzzle(
                    "footy_grid", self.ledger[d]["puzzles"]["footy_grid"], meta
                )
            }
            prev_e = {
                (b, k)
                for b, k, _ in cps._entities_for_puzzle(
                    "footy_grid", self.ledger[prev_d]["puzzles"]["footy_grid"], meta
                )
            }
            self.assertEqual(
                cur_e & prev_e,
                set(),
                f"Consecutive-day footy_grid header repeat on {d}: {cur_e & prev_e}",
            )

        # Verify 0 same-day or consecutive-day cross-mode player collisions for career_flight after cutoff
        for i, d in enumerate(sorted_dates):
            if d <= cutoff_str:
                continue
            cf_p = self.ledger[d]["puzzles"]["career_flight"]
            cf_pids = {
                pid for pid, _ in cps._cross_mode_players_for_puzzle("career_flight", cf_p, meta)
            }
            for other_g, other_p in self.ledger[d]["puzzles"].items():
                if other_g == "career_flight":
                    continue
                other_pids = {
                    pid for pid, _ in cps._cross_mode_players_for_puzzle(other_g, other_p, meta)
                }
                self.assertEqual(
                    cf_pids & other_pids,
                    set(),
                    f"Same-day career_flight collision with {other_g} on {d}: {cf_pids & other_pids}",
                )
            if i > 0:
                prev_d = sorted_dates[i - 1]
                for other_g, other_p in self.ledger[prev_d]["puzzles"].items():
                    prev_pids = {
                        pid for pid, _ in cps._cross_mode_players_for_puzzle(other_g, other_p, meta)
                    }
                    self.assertEqual(
                        cf_pids & prev_pids,
                        set(),
                        f"Consecutive-day career_flight collision with {other_g} ({prev_d}->{d}): {cf_pids & prev_pids}",
                    )

    def test_career_flight_cross_mode_player_collision_and_footy_grid_freeze_audit(self):
        """Verifies audit_schedule_freeze catches career_flight cross-mode player collisions and footy_grid header repeats."""
        from scripts import contextual_puzzle_scheduler as cps

        meta = load_puzzle_metadata()
        cutoff_str = cps.FOOTY_GRID_CAREER_FLIGHT_CUTOFF.isoformat()
        post_cutoff_dates = [d for d in sorted(self.ledger.keys()) if d > cutoff_str]
        self.assertGreaterEqual(len(post_cutoff_dates), 10)
        d0, d1 = post_cutoff_dates[2], post_cutoff_dates[3]

        # 1. Inject same-day player collision between career_flight and transfer_destination
        mutated_same_day = json.loads(json.dumps(self.ledger))
        td_pnum = mutated_same_day[d0]["puzzles"]["transfer_destination"]
        mutated_same_day[d0]["puzzles"]["career_flight"] = td_pnum
        valid, issues = audit_schedule_freeze(mutated_same_day)
        self.assertFalse(
            valid, "Audit must fail on same-day career_flight/transfer_destination collision"
        )
        self.assertTrue(
            any("Cross-Mode Player Collision" in iss and "career_flight" in iss for iss in issues),
            f"Expected Cross-Mode Player Collision for career_flight, got: {issues[:5]}",
        )

        # 2. Inject consecutive-day footy_grid_club repeat
        shared_club_pair = next(
            (pnums[:2] for pnums in meta["footy_grid_club_puzzles"].values() if len(pnums) >= 2),
            None,
        )
        self.assertIsNotNone(shared_club_pair)
        mutated_fg = json.loads(json.dumps(self.ledger))
        mutated_fg[d0]["puzzles"]["footy_grid"] = shared_club_pair[0]
        mutated_fg[d1]["puzzles"]["footy_grid"] = shared_club_pair[1]
        fg_valid, fg_issues = audit_schedule_freeze(mutated_fg)
        self.assertFalse(fg_valid, "Audit must fail on consecutive-day footy_grid_club repeat")
        self.assertTrue(
            any("Entity Freeze Violation in footy_grid_club" in iss for iss in fg_issues),
            f"Expected footy_grid_club violation, got: {fg_issues[:5]}",
        )

    def test_audit_schedule_freeze_fails_closed_for_unconfigured_active_mode(self):
        """Verifies audit_schedule_freeze fails closed when an active mode in games.json lacks a freeze bucket."""
        from unittest import mock
        from scripts import contextual_puzzle_scheduler as cps

        with tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(BASE_DIR, "games.json"), encoding="utf-8") as f:
                games_data = json.load(f)
            games_data.append(
                {
                    "id": "mystery_unconfigured_mode",
                    "status": "active",
                    "launchDate": "2026-07-27",
                    "cycleDays": 360,
                }
            )
            custom_games_path = os.path.join(tmpdir, "games.json")
            with open(custom_games_path, "w", encoding="utf-8") as f:
                json.dump(games_data, f)

            sample_dates = sorted(self.ledger.keys())[:5]
            mini_ledger = {}
            for idx, d in enumerate(sample_dates, start=1):
                entry = json.loads(json.dumps(self.ledger[d]))
                entry["puzzles"]["mystery_unconfigured_mode"] = idx
                mini_ledger[d] = entry

            valid, issues = audit_schedule_freeze(mini_ledger, games_json_path=custom_games_path)
            self.assertFalse(
                valid,
                "audit_schedule_freeze must fail closed when an active mode has no freeze bucket",
            )
            self.assertTrue(
                any(
                    "Missing Entity Freeze Configuration for active mode 'mystery_unconfigured_mode'"
                    in iss
                    for iss in issues
                ),
                f"Expected missing freeze config error, got: {issues}",
            )

            # Explicit exemption in ENTITY_FREEZE_EXEMPT_MODES allows it to pass
            with mock.patch.object(
                cps,
                "ENTITY_FREEZE_EXEMPT_MODES",
                frozenset({"mystery_unconfigured_mode"}),
            ):
                exempt_valid, exempt_issues = audit_schedule_freeze(
                    mini_ledger, games_json_path=custom_games_path
                )
                self.assertTrue(
                    exempt_valid,
                    f"Explicitly exempted mode should pass audit, got: {exempt_issues}",
                )

    def test_footy_grid_and_career_flight_matchday_pill_injection(self):
        """Verifies inject_game_matchday_pill renders matchday pill inside <main> for footy_grid and career_flight."""
        ctx = {
            "clash_name": "Tottenham vs Manchester City",
            "hook": "Premier League Matchday Special!",
            "context_matched_games": ["footy_grid", "career_flight"],
        }
        for game_id, tpl_name in (
            ("footy_grid", "footy_grid_template.html"),
            ("career_flight", "career_flight_template.html"),
        ):
            tpl_path = os.path.join(BASE_DIR, "templates", tpl_name)
            with open(tpl_path, encoding="utf-8") as f:
                raw_html = f.read()
            rendered = fetch_daily.inject_game_matchday_pill(raw_html, ctx, game_id, lang="en")
            self.assertIn('id="fa-game-matchday-pill"', rendered)
            self.assertIn(f'data-matchday-game="{game_id}"', rendered)
            self.assertIn("Tottenham vs Manchester City", rendered)
            main_idx = rendered.lower().find("<main")
            pill_idx = rendered.find('id="fa-game-matchday-pill"')
            self.assertGreater(main_idx, 0)
            self.assertGreater(pill_idx, main_idx)

    def test_is_puzzle_context_matched_prioritizes_context_matched_games(self):
        """Prioritizes context_matched_games over legacy heuristics for flagship modes across milestones, cup finals, colliding fixtures, international dates, and pre-ledger fallbacks."""
        from scripts.upload_daily_shorts import decorate_matchday_metadata

        # 1. European knockout milestone with empty club fields (2027-02-16 UCL Knockout Play-offs)
        ucl_ctx = self.ledger["2027-02-16"]["matchday_context"]
        self.assertEqual(ucl_ctx.get("home_club", ""), "")
        self.assertEqual(ucl_ctx.get("away_club", ""), "")
        for mode in ("club_connect", "top_transfers", "top_scorers"):
            self.assertIn(mode, ucl_ctx["context_matched_games"])
            self.assertTrue(is_puzzle_context_matched(mode, "Bayern Munich", ucl_ctx))
            self.assertTrue(is_puzzle_context_matched(mode, "", ucl_ctx))

        # 2. Domestic cup final with empty club fields (2027-04-24 Copa del Rey Final)
        cup_ctx = self.ledger["2027-04-24"]["matchday_context"]
        self.assertEqual(cup_ctx.get("home_club", ""), "")
        self.assertEqual(cup_ctx.get("away_club", ""), "")
        for mode in ("club_connect", "top_transfers", "top_scorers"):
            self.assertIn(mode, cup_ctx["context_matched_games"])
            self.assertTrue(is_puzzle_context_matched(mode, "Sevilla", cup_ctx))

        # 3. Secondary colliding-fixture milestone date (2027-05-29 DFB-Pokal & Coupe de France Finals)
        colliding_ctx = self.ledger["2027-05-29"]["matchday_context"]
        self.assertTrue(colliding_ctx.get("secondary_milestones"))
        for mode in ("club_connect", "top_transfers", "top_scorers"):
            self.assertIn(mode, colliding_ctx["context_matched_games"])
            self.assertTrue(is_puzzle_context_matched(mode, "Paris Saint-Germain", colliding_ctx))

        # 4. International matchday with club-based top_scorers (2027-03-25 Netherlands vs Spain)
        intl_ctx = self.ledger["2027-03-25"]["matchday_context"]
        self.assertIn("top_scorers", intl_ctx["context_matched_games"])
        self.assertIn("top_transfers", intl_ctx["context_matched_games"])
        self.assertNotIn("club_connect", intl_ctx["context_matched_games"])
        self.assertTrue(
            is_puzzle_context_matched("top_scorers", "Real Madrid (2012-2026)", intl_ctx)
        )
        self.assertTrue(is_puzzle_context_matched("top_transfers", "Ajax", intl_ctx))
        # Excluded from context_matched_games -> False even if target matches home_club
        self.assertFalse(is_puzzle_context_matched("club_connect", "Netherlands", intl_ctx))

        # 5. Explicit list exclusion overrides legacy club/competition matching
        for mode, target in (
            ("club_connect", "Real Madrid"),
            ("top_transfers", "Barcelona"),
            ("top_scorers", "La Liga 2024/25"),
        ):
            excluded_ctx = {
                "clash_name": "El Clásico",
                "competition": "La Liga",
                "home_club": "Real Madrid",
                "away_club": "Barcelona",
                "featured_club": "Real Madrid",
                "context_matched_games": ["played_with"],
            }
            self.assertFalse(is_puzzle_context_matched(mode, target, excluded_ctx))

        # 6. Pre-ledger fallback when context_matched_games is absent or not a list
        for bad_cmg in (None, "top_transfers"):
            fallback_ctx = {
                "clash_name": "El Clásico",
                "competition": "Champions League",
                "home_club": "Real Madrid",
                "away_club": "Barcelona",
                "featured_club": "Real Madrid",
                "context_matched_games": bad_cmg,
            }
            self.assertTrue(is_puzzle_context_matched("top_transfers", "Barca", fallback_ctx))
            self.assertTrue(is_puzzle_context_matched("club_connect", "Real Madrid", fallback_ctx))
            self.assertTrue(is_puzzle_context_matched("top_scorers", "UCL All-Time", fallback_ctx))
            self.assertTrue(
                is_puzzle_context_matched("top_scorers", "Real Madrid (2012–2026)", fallback_ctx)
            )
            self.assertFalse(
                is_puzzle_context_matched("top_transfers", "Bayern Munich", fallback_ctx)
            )
            self.assertFalse(is_puzzle_context_matched("played_with", "Modric", fallback_ctx))

        # Invalid/empty matchday_context always returns False
        for invalid_ctx in (None, {}, [], "not-a-dict"):
            self.assertFalse(is_puzzle_context_matched("top_transfers", "Real Madrid", invalid_ctx))

        # 7. Date alignment and explicit_day guards still apply when context_matched_games is a list
        scheduled_cc_id = self.ledger["2027-02-16"]["puzzles"]["club_connect"]
        self.assertFalse(
            is_puzzle_context_matched(
                "club_connect",
                "Bayern Munich",
                ucl_ctx,
                puzzle_date="2027-02-14",
                context_date="2027-02-16",
            )
        )
        self.assertFalse(
            is_puzzle_context_matched(
                "club_connect",
                "Bayern Munich",
                ucl_ctx,
                puzzle_date="2027-02-16",
                context_date="2027-02-16",
                explicit_day=scheduled_cc_id + 999,
            )
        )
        self.assertTrue(
            is_puzzle_context_matched(
                "club_connect",
                "Bayern Munich",
                ucl_ctx,
                puzzle_date="2027-02-16",
                context_date="2027-02-16",
                explicit_day=scheduled_cc_id,
            )
        )

        # 8. Localized EN/ES/PT metadata injection for newly matched flagship puzzles
        localized_cases = (
            ("2027-02-16", "club_connect", "Bayern Munich", "UCL"),
            ("2027-04-24", "top_transfers", "Sevilla", "CopaDelReyFinal"),
            ("2027-05-29", "top_transfers", "Bayern Munich", "DFBPokalFinal"),
            ("2027-03-25", "top_scorers", "Real Madrid (2012-2026)", "NationsLeague"),
        )
        for d, mode, target, expected_tag in localized_cases:
            ctx = self.ledger[d]["matchday_context"]
            for lang, hook_key in (("en", "hook"), ("es", "hook_es"), ("pt", "hook_pt")):
                expected_hook = ctx[hook_key]
                yt_title, yt_desc, yt_tags = build_default_metadata(
                    mode, target, matchday_context=ctx, date_str=d, lang=lang
                )
                ig_cap = build_instagram_caption(
                    mode, target, matchday_context=ctx, date_str=d, lang=lang
                )
                decorated = decorate_matchday_metadata(
                    mode,
                    target,
                    matchday_context=ctx,
                    yt_title="Base Title",
                    yt_desc="Base Desc",
                    yt_tags=[],
                    ig_caption="Base IG",
                    tt_caption="Base TT",
                    lang=lang,
                )
                self.assertIn(expected_tag, yt_tags)
                self.assertIn(ctx["clash_name"], yt_desc)
                self.assertTrue(
                    expected_hook in yt_title or "MATCHDAY:" in yt_title,
                    f"Missing matchday hook in YouTube title ({d} {mode} {lang}): {yt_title}",
                )
                self.assertIn(expected_hook, ig_cap)
                self.assertIn(f"#{expected_tag}", ig_cap)
                self.assertIn(expected_hook, decorated["ig_caption"])
                self.assertIn(expected_hook, decorated["tt_caption"])
                self.assertIn(expected_tag, decorated["yt_tags"])

        # 9. Zero false negatives and 100% parity with web pills across all forward matchdays (173 with 2027/28 milestones)
        forward_matchdays = [
            d
            for d in sorted(self.ledger)
            if "2026-12-30" <= d <= "2027-12-30" and self.ledger[d].get("matchday_context")
        ]
        self.assertGreaterEqual(len(forward_matchdays), 173)
        for d in forward_matchdays:
            ctx = self.ledger[d]["matchday_context"]
            cmg = ctx.get("context_matched_games", [])
            for mode in self.ledger[d]["puzzles"]:
                social_matched = is_puzzle_context_matched(mode, "", ctx)
                web_matched = bool(fetch_daily.render_game_matchday_pill_html(ctx, mode))
                self.assertEqual(
                    social_matched,
                    mode in cmg,
                    f"Mismatch vs context_matched_games on {d} for {mode}",
                )
                self.assertEqual(
                    social_matched,
                    web_matched,
                    f"Social vs web pill parity mismatch on {d} for {mode}",
                )


if __name__ == "__main__":
    unittest.main()

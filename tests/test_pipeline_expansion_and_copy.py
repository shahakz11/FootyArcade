#!/usr/bin/env python3
"""
tests/test_pipeline_expansion_and_copy.py
=========================================
Verifies all 8 requirements for expanding single-source pipelines and aligning mode copy:
  1. Ligue 1 (FL1), French TOP_TEAMS, and Le Classique in sync_fixtures_calendar.py
  2. Removal of fabricated May/June 2027 finals in fixtures_calendar.json
  3. Lin'em Up expansion to >=180 matches with FR1>=10, IT1>=15, L1>=15, 2024/25 & 2025/26
  4. Lin'em Up flags (zero globe flags, Türkiye/Kenya/Syria present) & 100% hidden starter autocomplete
  5. Top Scorers dynamic 2025/26 across all 7 competitions + >=180 unique targets across 180 days
  6. Zero blank club_name & normalized club names + aligned Top Scorers copy
  7. Per-game cycleDays=365 for played_with in games.json and fetch_daily.py (Days 181-365 reachable)
  8. Played With minutes_played > 0 filter & aligned EN/ES post-2012 club co-appearance copy
"""

import contextlib
import csv
import datetime
import io
import json
import os
import sys
import tempfile
import threading
import time
import unittest
import urllib.error
from unittest import mock

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, ROOT_DIR)

from scripts import sync_fixtures_calendar


class TestPipelineExpansionAndCopy(unittest.TestCase):
    def test_sync_fixtures_fl1_and_le_classique_and_no_fabricated_2027_finals(self):
        # 1. Verify Le Classique branding with canonical Marseille display name
        self.assertEqual(
            sync_fixtures_calendar.normalize_club_name("Olympique de Marseille"), "Marseille"
        )
        clash, hook, tags = sync_fixtures_calendar.get_derby_metadata(
            "Paris Saint-Germain", "Marseille", "Ligue 1"
        )
        self.assertEqual(clash, "Le Classique")
        self.assertIn("LE CLASSIQUE", hook)
        self.assertIn("#LeClassique", tags)
        self.assertIn("#Ligue1", tags)

        # 2. Verify no fabricated May/June 2027 finals in CURATED_TOURNAMENT_FIXTURES or fixtures_calendar.json
        #    (competition-level verified milestones with milestone=True and empty clubs are allowed on 2027-05-26)
        strict_forbidden_dates = {"2027-05-19", "2027-06-04", "2027-06-06"}
        for ev in sync_fixtures_calendar.CURATED_TOURNAMENT_FIXTURES:
            self.assertNotIn(
                ev["date"], strict_forbidden_dates, f"Fabricated 2027 final still present: {ev}"
            )
            if ev["date"] == "2027-05-26":
                self.assertTrue(
                    ev.get("milestone") and not ev.get("home_club") and not ev.get("away_club"),
                    f"Fabricated club pairing on 2027-05-26: {ev}",
                )

        with open(os.path.join(ROOT_DIR, "data", "fixtures_calendar.json"), encoding="utf-8") as f:
            cal = json.load(f)
        for ev in cal:
            self.assertNotIn(
                ev["date"], strict_forbidden_dates, f"Fabricated 2027 final in calendar: {ev}"
            )
            if ev["date"] == "2027-05-26" and ev.get("competition") == "Europa League":
                self.assertTrue(
                    ev.get("milestone") or (ev.get("home_club") and ev.get("away_club")),
                    f"Invalid 2027-05-26 Europa League fixture: {ev}",
                )

        # 3. Verify FL1 API sync populates raw cache & outputs Ligue 1 / Le Classique
        mock_fl1_payload = {
            "matches": [
                {
                    "utcDate": "2026-10-25T19:45:00Z",
                    "homeTeam": {"name": "Olympique de Marseille"},
                    "awayTeam": {"name": "Paris Saint-Germain FC"},
                },
                {
                    "utcDate": "2026-11-08T19:45:00Z",
                    "homeTeam": {"name": "AS Monaco FC"},
                    "awayTeam": {"name": "Olympique Lyonnais"},
                },
            ]
        }

        class FakeResp:
            def __init__(self, payload):
                self._data = json.dumps(payload).encode("utf-8")

            def read(self):
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            # Seed cache with existing 7 fresh comps + fresh optional domestic cups so only FL1 is missing
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "CL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                        "EL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                        "ECL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                        "PD": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                        "SA": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                        "BL1": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                        "PL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                        **{
                            cup: {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"}
                            for cup in sync_fixtures_calendar.OPTIONAL_COMPETITIONS
                        },
                    },
                    f,
                )

            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch(
                    "urllib.request.urlopen", return_value=FakeResp(mock_fl1_payload)
                ) as mock_open,
                mock.patch("time.sleep") as mock_sleep,
            ):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key="test-key", raw_cache_path=raw_cache
                )

            self.assertEqual(mock_open.call_count, 1)
            self.assertIn("/competitions/FL1/matches", mock_open.call_args[0][0].full_url)
            mock_sleep.assert_not_called()

            with open(raw_cache, encoding="utf-8") as f:
                updated_raw = json.load(f)
            self.assertIn("FL1", updated_raw)
            self.assertEqual(len(updated_raw["FL1"]["matches"]), 2)

            with open(out_cal, encoding="utf-8") as f:
                saved_cal = json.load(f)
            ligue1_events = [
                e for e in saved_cal if e["competition"] == "Ligue 1" and not e.get("milestone")
            ]
            self.assertEqual(len(ligue1_events), 2)
            self.assertTrue(any(e["clash_name"] == "Le Classique" for e in ligue1_events))

    def test_linem_up_expanded_quotas_flags_and_autocomplete(self):
        csv_path = os.path.join(ROOT_DIR, "daily_linem_up_games.csv")
        json_path = os.path.join(ROOT_DIR, "data", "daily_linem_up_games.json")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))
        with open(json_path, encoding="utf-8") as f:
            jrows = json.load(f)

        self.assertGreaterEqual(len(rows), 180)
        self.assertEqual(len(rows), len(jrows))

        comps = {}
        seasons = set()
        for r in rows:
            comps[r["competition"]] = comps.get(r["competition"], 0) + 1
            seasons.add(str(r["season"]))
            for side in ("home_lineup", "away_lineup"):
                for p in json.loads(r[side]):
                    self.assertNotEqual(
                        p.get("flag"),
                        "🌐",
                        f"Globe flag for {p['player_name']} on Day {r['game_day']}",
                    )
                    if p.get("is_hidden"):
                        self.assertTrue(
                            p.get("in_autocomplete"),
                            f"Hidden starter {p['player_name']} not in autocomplete",
                        )

        self.assertGreaterEqual(comps.get("FR1", 0), 10)
        self.assertGreaterEqual(comps.get("IT1", 0), 15)
        self.assertGreaterEqual(comps.get("L1", 0), 15)
        self.assertIn("2024", seasons)
        self.assertIn("2025", seasons)

    def test_top_scorers_2025_26_unique_targets_and_clean_clubs(self):
        csv_path = os.path.join(ROOT_DIR, "daily_scorers_games.csv")
        with open(csv_path, encoding="utf-8") as f:
            rows = list(csv.DictReader(f))

        targets_by_day = {}
        for r in rows:
            club = (r.get("club_name") or "").strip()
            self.assertNotEqual(
                club, "", f"Blank club_name on Day {r['game_day']} for {r['player_name']}"
            )
            self.assertNotIn("Associazione Sportiva Roma", club)
            self.assertNotIn("Società Sportiva Lazio", club)
            targets_by_day[int(r["game_day"])] = r["selected_target"]

        self.assertGreaterEqual(len(targets_by_day), 180)
        unique_targets = set(targets_by_day.values())
        self.assertEqual(
            len(unique_targets),
            len(targets_by_day),
            "Top Scorers targets must not repeat across 180 days",
        )

        expected_2025_26 = {
            "Premier League 2025/26",
            "La Liga 2025/26",
            "Serie A 2025/26",
            "Bundesliga 2025/26",
            "Ligue 1 2025/26",
            "UEFA Champions League 2025/26",
            "UEFA Europa League 2025/26",
        }
        self.assertTrue(
            expected_2025_26.issubset(unique_targets),
            f"Missing 2025/26 comps: {expected_2025_26 - unique_targets}",
        )

    def test_games_json_copy_and_cycle_days(self):
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            games = {g["id"]: g for g in json.load(f)}

        ts = games["top_scorers"]
        self.assertIn("2025/26", ts["description"])
        self.assertIn("2025/26", ts["description_es"])
        self.assertIn("club-era", ts["description"].lower())

        pw = games["played_with"]
        self.assertEqual(pw.get("cycleDays"), 365)
        self.assertIn("post-2012", pw["note"].lower())
        self.assertIn("desde 2012", pw["note_es"].lower())
        self.assertNotIn("selecciones", pw["note_es"].lower())

    def test_sync_fixtures_ttl_refresh_and_offline_safety(self):
        """Verify per-competition fetched_at TTL refresh, --refresh all-8, and offline/no-key safety."""

        class FakeResp:
            def __init__(self, payload):
                self._data = json.dumps(payload).encode("utf-8")

            def read(self):
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            seeded = {
                "CL": {"matches": [], "fetched_at": "2020-01-01T00:00:00Z"},
                "EL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "ECL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "PD": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "SA": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "BL1": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "PL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "FL1": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                **{
                    cup: {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"}
                    for cup in sync_fixtures_calendar.OPTIONAL_COMPETITIONS
                },
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)

            sample_match = {
                "utcDate": "2026-10-25T19:45:00Z",
                "status": "SCHEDULED",
                "homeTeam": {"name": "Real Madrid CF"},
                "awayTeam": {"name": "FC Barcelona"},
            }

            # 1. TTL refresh only fetches expired CL
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch(
                    "urllib.request.urlopen",
                    side_effect=lambda *a, **kw: FakeResp({"matches": [dict(sample_match)]}),
                ) as mock_open,
                mock.patch("time.sleep") as mock_sleep,
            ):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key="test-key", raw_cache_path=raw_cache, ttl_hours=24
                )
            self.assertEqual(mock_open.call_count, 1)
            self.assertIn("/competitions/CL/matches", mock_open.call_args[0][0].full_url)
            mock_sleep.assert_not_called()

            with open(raw_cache, encoding="utf-8") as f:
                after_ttl = json.load(f)
            self.assertNotEqual(after_ttl["CL"]["fetched_at"], "2020-01-01T00:00:00Z")

            # 2. --refresh forces all competitions to refresh: 6 via Football-Data.org (5 inter-call 6.5s delays,
            #    no trailing sleep) and ESPN-only competitions directly via ESPN in parallel without extra sleeps.
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch(
                    "urllib.request.urlopen",
                    side_effect=lambda *a, **kw: FakeResp({"matches": [dict(sample_match)]}),
                ) as mock_open_all,
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_espn_competition_matches",
                    side_effect=lambda comp, now_utc=None: {
                        "competition": {"code": comp},
                        "source": "espn",
                        "matches": [dict(sample_match)],
                    },
                ) as mock_espn_all,
                mock.patch("time.sleep") as mock_sleep_all,
            ):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key="test-key", raw_cache_path=raw_cache, refresh=True
                )
            self.assertEqual(mock_open_all.call_count, 6)
            self.assertEqual(mock_sleep_all.call_count, 5)
            self.assertEqual(
                mock_espn_all.call_count, len(sync_fixtures_calendar.ESPN_ONLY_COMPETITIONS)
            )
            espn_comps = [c[0][0] for c in mock_espn_all.call_args_list]
            self.assertEqual(
                set(espn_comps),
                set(sync_fixtures_calendar.ESPN_ONLY_COMPETITIONS),
            )
            fetched_urls = [c[0][0].full_url for c in mock_open_all.call_args_list]
            for comp in ("CL", "PD", "SA", "BL1", "PL", "FL1"):
                self.assertTrue(any(f"/competitions/{comp}/matches" in u for u in fetched_urls))
            for comp in ("EL", "ECL"):
                self.assertFalse(any(f"/competitions/{comp}/matches" in u for u in fetched_urls))

            # 3. Offline error with no API key exits cleanly without corrupting cache
            with open(raw_cache, encoding="utf-8") as f:
                before_offline = f.read()
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch("urllib.request.urlopen", side_effect=urllib.error.URLError("offline")),
                mock.patch("time.sleep"),
                mock.patch.dict(os.environ, {}, clear=False),
            ):
                os.environ.pop("FOOTBALL_DATA_API_KEY", None)
                sync_fixtures_calendar.sync_football_data_api(
                    api_key=None, raw_cache_path=raw_cache, refresh=True
                )
            with open(raw_cache, encoding="utf-8") as f:
                self.assertEqual(f.read(), before_offline)

    def test_all_raw_api_clubs_map_to_canonical_all_clubs(self):
        """Every team in data/raw_api/football_data_raw.json must map to an all_clubs.json name."""
        with open(os.path.join(ROOT_DIR, "all_clubs.json"), encoding="utf-8") as f:
            canonical_names = {
                c["name"] for c in json.load(f) if isinstance(c, dict) and c.get("name")
            }
        with open(
            os.path.join(ROOT_DIR, "data", "raw_api", "football_data_raw.json"),
            encoding="utf-8",
        ) as f:
            raw_data = json.load(f)

        unmapped = set()
        for comp_data in raw_data.values():
            if not isinstance(comp_data, dict):
                continue
            for m in comp_data.get("matches", []):
                for side in ("homeTeam", "awayTeam"):
                    raw_name = (m.get(side) or {}).get("name", "")
                    if raw_name:
                        norm = sync_fixtures_calendar.normalize_club_name(raw_name)
                        if norm not in canonical_names:
                            unmapped.add((raw_name, norm))
        self.assertEqual(
            sorted(unmapped),
            [],
            f"Found unmapped clubs in football_data_raw.json: {sorted(unmapped)}",
        )

    def test_multi_fixture_collision_dates_preserved_in_priority_order(self):
        """data/fixtures_calendar.json preserves colliding marquee clashes and passes validation."""
        fixtures = sync_fixtures_calendar.load_fixtures()
        self.assertTrue(sync_fixtures_calendar.validate_fixtures(fixtures))

        by_date = {}
        for ev in fixtures:
            by_date.setdefault(ev["date"], []).append(ev)

        collision_dates = {d: evs for d, evs in by_date.items() if len(evs) > 1}
        self.assertGreaterEqual(
            len(collision_dates),
            16,
            f"Expected >= 16 collision dates preserved, found {len(collision_dates)}",
        )
        secondary_count = sum(len(evs) - 1 for evs in collision_dates.values())
        self.assertGreaterEqual(
            secondary_count,
            17,
            f"Expected >= 17 colliding marquee clashes preserved, found {secondary_count}",
        )

        # Verify newly added TOP_TEAMS clubs participate in calendar fixtures
        clubs_in_cal = {ev["home_club"] for ev in fixtures} | {ev["away_club"] for ev in fixtures}
        for club in ("Napoli", "Bayer Leverkusen", "RB Leipzig"):
            self.assertIn(club, clubs_in_cal, f"Expected {club} in fixtures_calendar.json")

    def test_is_cache_entry_stale_treats_missing_fetched_at_as_stale(self):
        """Untimestamped or invalid cache entries must be treated as stale even when ttl_hours is None."""
        now_utc = datetime.datetime(2026, 12, 21, 12, 0, 0, tzinfo=datetime.UTC)
        self.assertTrue(
            sync_fixtures_calendar._is_cache_entry_stale(
                {"matches": []}, ttl_hours=None, now_utc=now_utc
            )
        )
        self.assertTrue(
            sync_fixtures_calendar._is_cache_entry_stale(
                {"matches": [], "fetched_at": None}, ttl_hours=None, now_utc=now_utc
            )
        )
        self.assertTrue(
            sync_fixtures_calendar._is_cache_entry_stale(
                {"matches": [], "fetched_at": "not-a-timestamp"}, ttl_hours=None, now_utc=now_utc
            )
        )
        self.assertTrue(
            sync_fixtures_calendar._is_cache_entry_stale(
                {"matches": [], "fetched_at": None}, ttl_hours=144, now_utc=now_utc
            )
        )
        # Fresh entry within default 168h TTL is not stale
        self.assertFalse(
            sync_fixtures_calendar._is_cache_entry_stale(
                {"matches": [], "fetched_at": "2026-12-20T12:00:00Z"},
                ttl_hours=None,
                now_utc=now_utc,
            )
        )
        # Entry older than 168h default TTL is stale
        self.assertTrue(
            sync_fixtures_calendar._is_cache_entry_stale(
                {"matches": [], "fetched_at": "2026-12-10T12:00:00Z"},
                ttl_hours=None,
                now_utc=now_utc,
            )
        )

    def test_sync_fixtures_retries_http_429_and_5xx_and_preserves_cache_on_failure(self):
        """Verify bounded exponential backoff on HTTP 429 (with Retry-After cap) and 5xx, and no cache corruption."""

        class FakeResp:
            def __init__(self, payload):
                self._data = json.dumps(payload).encode("utf-8")

            def read(self):
                return self._data

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        err_429 = urllib.error.HTTPError(
            "https://api.football-data.org/v4/competitions/CL/matches",
            429,
            "Too Many Requests",
            {"Retry-After": "120"},
            None,
        )
        err_503 = urllib.error.HTTPError(
            "https://api.football-data.org/v4/competitions/CL/matches",
            503,
            "Service Unavailable",
            {},
            None,
        )
        err_401 = urllib.error.HTTPError(
            "https://api.football-data.org/v4/competitions/PD/matches",
            401,
            "Unauthorized",
            {},
            None,
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            existing_pd_match = {
                "utcDate": "2026-10-25T19:45:00Z",
                "homeTeam": {"name": "Real Madrid CF"},
                "awayTeam": {"name": "FC Barcelona"},
            }
            seeded = {
                "CL": {"matches": [], "fetched_at": "2020-01-01T00:00:00Z"},
                "EL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "ECL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "PD": {"matches": [existing_pd_match], "fetched_at": "2020-01-01T00:00:00Z"},
                "SA": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "BL1": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "PL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "FL1": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)

            # CL fails with 429 (Retry-After: 120 -> capped to API_MAX_RETRY_WAIT_SECONDS),
            # then 503 (exponential backoff 10.0s), then succeeds on attempt 3.
            # PD fails immediately on non-retryable 401 on primary and ESPN fallback fails,
            # keeping its cached entry under non-strict sync without corrupting cache.
            side_effects = [
                err_429,
                err_503,
                FakeResp({"matches": [dict(existing_pd_match)]}),
                err_401,
            ]
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch("urllib.request.urlopen", side_effect=side_effects) as mock_open,
                mock.patch.object(
                    sync_fixtures_calendar, "_fetch_espn_competition_matches", return_value=None
                ),
                mock.patch("time.sleep") as mock_sleep,
            ):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key="test-key", raw_cache_path=raw_cache, ttl_hours=24, strict_sync=False
                )

            self.assertEqual(mock_open.call_count, 4)
            sleep_args = [c[0][0] for c in mock_sleep.call_args_list]
            self.assertEqual(
                sleep_args,
                [
                    sync_fixtures_calendar.API_MAX_RETRY_WAIT_SECONDS,
                    sync_fixtures_calendar.API_BASE_BACKOFF_SECONDS * 2,
                    6.5,
                ],
            )
            with open(raw_cache, encoding="utf-8") as f:
                updated_raw = json.load(f)
            self.assertNotEqual(updated_raw["CL"]["fetched_at"], "2020-01-01T00:00:00Z")
            self.assertEqual(updated_raw["CL"]["source"], "football-data.org")
            # Failed PD entry retains its original cached match and timestamp
            self.assertEqual(updated_raw["PD"]["fetched_at"], "2020-01-01T00:00:00Z")
            self.assertEqual(updated_raw["PD"]["matches"], [existing_pd_match])

    def test_sync_fixtures_strict_sync_exits_nonzero_on_partial_or_total_failures_and_supports_fallback(
        self,
    ):
        """--strict-sync exits 1 on partial/total failures without overwriting cache, and succeeds via ESPN fallback when key is missing."""
        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            seeded = {
                "CL": {"matches": [], "fetched_at": "2020-01-01T00:00:00Z"},
                "EL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "ECL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "PD": {"matches": [], "fetched_at": "2020-01-01T00:00:00Z"},
                "SA": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "BL1": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "PL": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                "FL1": {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"},
                **{
                    cup: {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"}
                    for cup in sync_fixtures_calendar.OPTIONAL_COMPETITIONS
                },
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)
            original_bytes = open(raw_cache, "rb").read()

            sample_cl_match = {
                "utcDate": "2027-01-20T20:00:00Z",
                "status": "SCHEDULED",
                "homeTeam": {"name": "Arsenal"},
                "awayTeam": {"name": "Inter"},
            }

            # 1. Partial failure under strict_sync=True (CL succeeds, PD fails primary & fallback)
            #    -> must exit 1 and NOT overwrite raw_cache
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_competition_matches",
                    side_effect=lambda comp, headers: (
                        {"matches": [dict(sample_cl_match)]} if comp == "CL" else None
                    ),
                ),
                mock.patch.object(
                    sync_fixtures_calendar, "_fetch_espn_competition_matches", return_value=None
                ),
                mock.patch("time.sleep"),
            ):
                with self.assertRaises(SystemExit) as ctx:
                    sync_fixtures_calendar.sync_football_data_api(
                        api_key="test-key", raw_cache_path=raw_cache, ttl_hours=24, strict_sync=True
                    )
                self.assertEqual(ctx.exception.code, 1)
            self.assertEqual(
                open(raw_cache, "rb").read(),
                original_bytes,
                "strict_sync failure must not overwrite raw_cache_path",
            )

            # 2. Missing API key while stale -> falls back to free zero-key ESPN adapter and exits 0
            espn_payload = {
                "competition": {"code": "PD"},
                "source": "espn",
                "matches": [
                    {
                        "utcDate": "2027-02-14T19:00:00Z",
                        "status": "SCHEDULED",
                        "homeTeam": {"name": "Sevilla"},
                        "awayTeam": {"name": "Real Betis"},
                    }
                ],
            }
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_espn_competition_matches",
                    side_effect=lambda comp, now_utc=None: (
                        dict(espn_payload)
                        if comp == "PD"
                        else {
                            "competition": {"code": comp},
                            "source": "espn",
                            "matches": [dict(sample_cl_match)],
                        }
                    ),
                ) as mock_espn,
                mock.patch.dict(os.environ, {}, clear=False),
            ):
                os.environ.pop("FOOTBALL_DATA_API_KEY", None)
                sync_fixtures_calendar.sync_football_data_api(
                    api_key=None, raw_cache_path=raw_cache, ttl_hours=24, strict_sync=True
                )
            self.assertEqual(mock_espn.call_count, 2)
            with open(raw_cache, encoding="utf-8") as f:
                refreshed = json.load(f)
            self.assertEqual(refreshed["CL"]["source"], "espn")
            self.assertEqual(refreshed["PD"]["source"], "espn")
            self.assertNotEqual(refreshed["PD"]["fetched_at"], "2020-01-01T00:00:00Z")
            with open(out_cal, encoding="utf-8") as f:
                cal_out = json.load(f)
            self.assertTrue(
                any(ev.get("clash_name") == "Seville Derby" for ev in cal_out),
                f"Expected Seville Derby in synced calendar, got: {cal_out}",
            )

            # 3. Missing API key + fallback fails -> exits 1
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar, "_fetch_espn_competition_matches", return_value=None
                ),
                mock.patch.dict(os.environ, {}, clear=False),
            ):
                os.environ.pop("FOOTBALL_DATA_API_KEY", None)
                with self.assertRaises(SystemExit) as ctx:
                    sync_fixtures_calendar.sync_football_data_api(
                        api_key=None, raw_cache_path=raw_cache, ttl_hours=24, strict_sync=True
                    )
                self.assertEqual(ctx.exception.code, 1)

            # 4. Default raw_cache_path points to DEFAULT_RAW_CACHE_FILE regardless of working directory
            import inspect

            sig = inspect.signature(sync_fixtures_calendar.sync_football_data_api)
            self.assertEqual(
                sig.parameters["raw_cache_path"].default,
                sync_fixtures_calendar.DEFAULT_RAW_CACHE_FILE,
            )

            # 5. CLI --strict-sync wires through to sync_football_data_api
            with (
                mock.patch.object(
                    sys,
                    "argv",
                    [
                        "sync_fixtures_calendar.py",
                        "--sync-api",
                        "--strict-sync",
                        "--ttl-hours",
                        "144",
                    ],
                ),
                mock.patch.object(sync_fixtures_calendar, "sync_football_data_api") as mock_sync,
            ):
                sync_fixtures_calendar.main()
            mock_sync.assert_called_once_with(
                None, ttl_hours=144.0, refresh=False, strict_sync=True
            )

    def test_weekly_fixtures_sync_workflow_exists_and_configured(self):
        """Verify weekly fixtures sync workflow schedules sync, ledger regen, tests, and verifier."""
        wf_path = os.path.join(ROOT_DIR, ".github", "workflows", "weekly_fixtures_sync.yml")
        self.assertTrue(os.path.exists(wf_path), "weekly_fixtures_sync.yml must exist")
        with open(wf_path, encoding="utf-8") as f:
            content = f.read()
        for token in (
            "schedule:",
            "workflow_dispatch:",
            "scripts/sync_fixtures_calendar.py",
            "--strict-sync",
            "scripts/contextual_puzzle_scheduler.py",
            "tests/test_contextual_scheduler.py",
            "scripts/verify_daily_puzzles.py",
            "FOOTBALL_DATA_API_KEY",
            "PR_AUTO_UPDATE_TOKEN",
            "::warning::",
            "uses: ./.github/actions/sync-automation-pr",
            "branch: chore/weekly-fixtures-sync",
        ):
            self.assertIn(token, content, f"weekly_fixtures_sync.yml missing {token!r}")
        self.assertIn("--strict-raw-cache", content)

        action_path = os.path.join(
            ROOT_DIR, ".github", "actions", "sync-automation-pr", "action.yml"
        )
        self.assertTrue(os.path.exists(action_path), "sync-automation-pr action.yml must exist")
        with open(action_path, encoding="utf-8") as f:
            action_content = f.read()
        for token in (
            "git ls-remote",
            '--force-with-lease="refs/heads/$BRANCH:$REMOTE_SHA"',
        ):
            self.assertIn(token, action_content, f"sync-automation-pr action missing {token!r}")

    def test_two_day_deduplication_retains_api_date_and_merges_curated_metadata(self):
        """+/-2-day deduplication retains API date/clubs and merges curated display metadata."""
        api_events = [
            {
                "date": "2026-10-31",
                "clash_name": "Milan vs Inter",
                "competition": "Serie A",
                "home_club": "Milan",
                "away_club": "Inter",
                "hashtags": ["#Milan", "#Inter", "#SerieA"],
                "hook": "⚔️ SERIE A MATCHDAY SPECIAL!",
            },
            {
                "date": "2027-05-01",
                "clash_name": "Chelsea vs Liverpool",
                "competition": "Premier League",
                "home_club": "Liverpool",
                "away_club": "Chelsea",
                "hashtags": ["#CHELIV", "#Liverpool", "#Chelsea", "#PremierLeague"],
                "hook": "⚔️ PREMIER LEAGUE BLOCKBUSTER!",
            },
            # Second leg 7 days later must NOT be deduplicated
            {
                "date": "2027-05-08",
                "clash_name": "Chelsea vs Liverpool",
                "competition": "Premier League",
                "home_club": "Chelsea",
                "away_club": "Liverpool",
                "hashtags": ["#CHELIV"],
                "hook": "⚔️ RETURN CLASH!",
            },
        ]
        curated_events = [
            # 1-day off from API Milan vs Inter -> merge metadata onto 2026-10-31
            {
                "date": "2026-11-01",
                "clash_name": "Derby della Madonnina",
                "competition": "Serie A",
                "home_club": "Inter",
                "away_club": "Milan",
                "hashtags": ["#InterMilan", "#DerbyMilano", "#SerieA"],
                "hook": "⚔️ DERBY DELLA MADONNINA SPECIAL!",
            },
            # 1-day off from API Liverpool vs Chelsea (reversed home/away) -> merge onto 2027-05-01
            {
                "date": "2027-05-02",
                "clash_name": "Chelsea vs Liverpool Special",
                "competition": "Premier League",
                "home_club": "Chelsea",
                "away_club": "Liverpool",
                "hashtags": ["#CHELIV", "#Special"],
                "hook": "⚔️ CURATED BLOCKBUSTER!",
            },
            # Distinct clash on 2027-05-02 must be preserved
            {
                "date": "2027-05-02",
                "clash_name": "Milan vs Lazio",
                "competition": "Serie A",
                "home_club": "Milan",
                "away_club": "Lazio",
                "hashtags": ["#Milan", "#Lazio", "#SerieA"],
                "hook": "⚔️ SERIE A MATCHDAY SPECIAL!",
            },
        ]

        deduped = sync_fixtures_calendar.deduplicate_fixtures(
            api_events, curated_events, window_days=2
        )
        self.assertEqual(len(deduped), 4)

        milan_inter = [
            e for e in deduped if {e["home_club"], e["away_club"]} == {"AC Milan", "Inter"}
        ]
        self.assertEqual(len(milan_inter), 1)
        self.assertEqual(milan_inter[0]["date"], "2026-10-31")
        self.assertEqual(milan_inter[0]["clash_name"], "Derby della Madonnina")
        self.assertEqual(milan_inter[0]["hook"], "⚔️ DERBY DELLA MADONNINA SPECIAL!")
        self.assertEqual(milan_inter[0]["hashtags"], ["#InterMilan", "#DerbyMilano", "#SerieA"])

        che_liv = [
            e for e in deduped if {e["home_club"], e["away_club"]} == {"Chelsea", "Liverpool"}
        ]
        self.assertEqual(len(che_liv), 2)
        self.assertEqual([e["date"] for e in che_liv], ["2027-05-01", "2027-05-08"])
        self.assertEqual(che_liv[0]["clash_name"], "Chelsea vs Liverpool Special")
        self.assertEqual(che_liv[0]["home_club"], "Liverpool")

    def test_validate_fixtures_detects_duplicates_collisions_and_raw_cache_gaps(self):
        """validate_fixtures catches +/-2-day duplicates, international-vs-club collisions, and raw cache errors."""
        # 1. Duplicate within 2 days fails validation
        dup_fixtures = [
            {
                "date": "2026-10-31",
                "clash_name": "Derby della Madonnina",
                "competition": "Serie A",
                "home_club": "Milan",
                "away_club": "Inter",
            },
            {
                "date": "2026-11-01",
                "clash_name": "Derby della Madonnina",
                "competition": "Serie A",
                "home_club": "Inter",
                "away_club": "Milan",
            },
        ]
        self.assertFalse(
            sync_fixtures_calendar.validate_fixtures(dup_fixtures, raw_cache_path=None)
        )

        # 2. Curated international date colliding with club fixture fails validation
        colliding_intl = [
            {
                "date": "2026-10-10",
                "clash_name": "Italy vs Belgium",
                "competition": "UEFA Nations League",
                "home_club": "Italy",
                "away_club": "Belgium",
            },
            {
                "date": "2026-10-10",
                "clash_name": "Tottenham vs Manchester United",
                "competition": "Premier League",
                "home_club": "Tottenham",
                "away_club": "Manchester United",
            },
        ]
        self.assertFalse(
            sync_fixtures_calendar.validate_fixtures(colliding_intl, raw_cache_path=None)
        )

        # 3. validate_raw_api_cache rejects missing FL1 or null fetched_at, and passes when all 6 are valid
        with tempfile.TemporaryDirectory() as tmpdir:
            bad_cache = os.path.join(tmpdir, "bad_raw.json")
            with open(bad_cache, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "PL": {"matches": [], "fetched_at": None},
                        "PD": {"matches": [], "fetched_at": "2026-12-20T00:00:00Z"},
                        "SA": {"matches": [], "fetched_at": "2026-12-20T00:00:00Z"},
                        "BL1": {"matches": [], "fetched_at": "2026-12-20T00:00:00Z"},
                        "CL": {"matches": [], "fetched_at": "2026-12-20T00:00:00Z"},
                    },
                    f,
                )
            ok, errs = sync_fixtures_calendar.validate_raw_api_cache(bad_cache)
            self.assertFalse(ok)
            self.assertTrue(any("FL1" in e for e in errs))
            self.assertTrue(any("PL" in e and "fetched_at" in e for e in errs))
            self.assertFalse(
                sync_fixtures_calendar.validate_fixtures(
                    [], raw_cache_path=bad_cache, check_raw_cache=True
                )
            )

            sample_cached_match = {
                "utcDate": "2027-02-14T19:00:00Z",
                "status": "SCHEDULED",
                "homeTeam": {"name": "Arsenal"},
                "awayTeam": {"name": "Chelsea"},
            }
            good_cache = os.path.join(tmpdir, "good_raw.json")
            with open(good_cache, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        comp: {
                            "matches": [dict(sample_cached_match)],
                            "fetched_at": "2026-12-20T00:00:00Z",
                        }
                        for comp in sync_fixtures_calendar.REQUIRED_COMPETITIONS
                    },
                    f,
                )
            ok_good, errs_good = sync_fixtures_calendar.validate_raw_api_cache(good_cache)
            self.assertTrue(ok_good, f"Expected valid cache, got: {errs_good}")
            self.assertTrue(
                sync_fixtures_calendar.validate_fixtures(
                    [], raw_cache_path=good_cache, check_raw_cache=True
                )
            )

            # 3b. validate_raw_api_cache rejects entries older than max_age_hours
            stale_cache = os.path.join(tmpdir, "stale_raw.json")
            with open(stale_cache, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        comp: {
                            "matches": [dict(sample_cached_match)],
                            "fetched_at": "2020-01-01T00:00:00Z"
                            if comp == "FL1"
                            else "2099-01-01T00:00:00Z",
                        }
                        for comp in sync_fixtures_calendar.REQUIRED_COMPETITIONS
                    },
                    f,
                )
            ok_stale, errs_stale = sync_fixtures_calendar.validate_raw_api_cache(
                stale_cache, max_age_hours=168
            )
            self.assertFalse(ok_stale)
            self.assertTrue(any("FL1" in e and "stale" in e for e in errs_stale))
            self.assertFalse(
                sync_fixtures_calendar.validate_fixtures(
                    [], raw_cache_path=stale_cache, check_raw_cache=True, max_cache_age_hours=168
                )
            )

        # 3c. Non-canonical home_club / away_club fails validation WITHOUT mutating fixture dicts
        non_canon_fixture = {
            "date": "2027-02-14",
            "clash_name": "El Clásico",
            "competition": "La Liga",
            "home_club": "Real Madrid CF",
            "away_club": "FC Barcelona",
        }
        self.assertFalse(
            sync_fixtures_calendar.validate_fixtures([non_canon_fixture], raw_cache_path=None)
        )
        self.assertEqual(non_canon_fixture["home_club"], "Real Madrid CF")
        self.assertEqual(non_canon_fixture["away_club"], "FC Barcelona")

        # 4. Committed fixtures_calendar.json removes phantom 2027-05-02 Chelsea vs Liverpool
        #    and has zero curated Nations League dates colliding with club matchdays
        cal = sync_fixtures_calendar.load_fixtures()
        may2 = [e for e in cal if e["date"] == "2027-05-02"]
        self.assertTrue(
            all(e["competition"] in {"Serie A", "La Liga"} for e in may2),
            f"Expected only real Serie A / La Liga fixtures on 2027-05-02, got: {may2}",
        )
        self.assertFalse(
            any({e["home_club"], e["away_club"]} == {"Chelsea", "Liverpool"} for e in may2)
        )
        for bad_intl_date in ("2026-10-09", "2026-10-10", "2026-10-13"):
            self.assertFalse(
                any(
                    e["date"] == bad_intl_date
                    and e["competition"] in sync_fixtures_calendar.INTERNATIONAL_COMPETITIONS
                    for e in cal
                ),
                f"Colliding Nations League entry still present on {bad_intl_date}",
            )

    def test_empty_payload_preserves_cache_triggers_fallback_and_fails_strict_sync(self):
        """Empty or non-list matches payloads trigger ESPN fallback, preserve cache on total failure, and exit 1 under --strict-sync."""
        existing_cl_match = {
            "utcDate": "2027-01-20T20:00:00Z",
            "status": "SCHEDULED",
            "homeTeam": {"name": "Arsenal"},
            "awayTeam": {"name": "Inter"},
        }
        existing_pd_match = {
            "utcDate": "2027-02-14T19:00:00Z",
            "status": "SCHEDULED",
            "homeTeam": {"name": "Real Madrid CF"},
            "awayTeam": {"name": "FC Barcelona"},
        }
        espn_cl_match = {
            "utcDate": "2027-01-27T20:00:00Z",
            "status": "SCHEDULED",
            "homeTeam": {"name": "Liverpool"},
            "awayTeam": {"name": "Milan"},
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            seeded = {
                "CL": {
                    "matches": [existing_cl_match],
                    "fetched_at": "2020-01-01T00:00:00Z",
                    "source": "football-data.org",
                },
                "PD": {
                    "matches": [existing_pd_match],
                    "fetched_at": "2020-01-01T00:00:00Z",
                    "source": "football-data.org",
                },
                "SA": {"matches": [existing_pd_match], "fetched_at": "2099-01-01T00:00:00Z"},
                "BL1": {"matches": [existing_pd_match], "fetched_at": "2099-01-01T00:00:00Z"},
                "PL": {"matches": [existing_pd_match], "fetched_at": "2099-01-01T00:00:00Z"},
                "FL1": {"matches": [existing_pd_match], "fetched_at": "2099-01-01T00:00:00Z"},
                "EL": {"matches": [existing_pd_match], "fetched_at": "2099-01-01T00:00:00Z"},
                "ECL": {"matches": [existing_pd_match], "fetched_at": "2099-01-01T00:00:00Z"},
                **{
                    cup: {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"}
                    for cup in sync_fixtures_calendar.OPTIONAL_COMPETITIONS
                },
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)

            # 1. Primary returns empty matches for CL and non-list matches for PD.
            #    CL recovers via ESPN fallback; PD also gets empty ESPN payload -> preserves cached PD matches.
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_competition_matches",
                    side_effect=lambda comp, headers: (
                        {"matches": []} if comp == "CL" else {"matches": None}
                    ),
                ),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_espn_competition_matches",
                    side_effect=lambda comp, now_utc=None: (
                        {
                            "competition": {"code": "CL"},
                            "source": "espn",
                            "matches": [espn_cl_match],
                        }
                        if comp == "CL"
                        else {"competition": {"code": "PD"}, "source": "espn", "matches": []}
                    ),
                ) as mock_espn,
                mock.patch("time.sleep"),
            ):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key="test-key", raw_cache_path=raw_cache, ttl_hours=24, strict_sync=False
                )

            self.assertEqual(mock_espn.call_count, 2)
            with open(raw_cache, encoding="utf-8") as f:
                after_non_strict = json.load(f)
            # CL was updated from ESPN fallback
            self.assertEqual(after_non_strict["CL"]["source"], "espn")
            self.assertEqual(after_non_strict["CL"]["matches"], [espn_cl_match])
            self.assertNotEqual(after_non_strict["CL"]["fetched_at"], "2020-01-01T00:00:00Z")
            # PD preserved its previous cached matches and timestamp (no 0-match wipe)
            self.assertEqual(after_non_strict["PD"]["matches"], [existing_pd_match])
            self.assertEqual(after_non_strict["PD"]["fetched_at"], "2020-01-01T00:00:00Z")

            # 2. Under strict_sync=True, empty ESPN payload exits 1 and leaves raw_cache untouched
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)
            before_strict_bytes = open(raw_cache, "rb").read()
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_competition_matches",
                    return_value={"matches": []},
                ),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_espn_competition_matches",
                    return_value={"competition": {"code": "CL"}, "source": "espn", "matches": []},
                ),
                mock.patch("time.sleep"),
            ):
                with self.assertRaises(SystemExit) as ctx:
                    sync_fixtures_calendar.sync_football_data_api(
                        api_key="test-key", raw_cache_path=raw_cache, ttl_hours=24, strict_sync=True
                    )
                self.assertEqual(ctx.exception.code, 1)
            self.assertEqual(open(raw_cache, "rb").read(), before_strict_bytes)

    def test_validate_raw_api_cache_rejects_zero_match_and_invalid_matches_entries(self):
        """validate_raw_api_cache rejects empty, missing, or non-list matches even with fresh fetched_at."""
        sample_match = {
            "utcDate": "2027-02-14T19:00:00Z",
            "status": "SCHEDULED",
            "homeTeam": {"name": "Arsenal"},
            "awayTeam": {"name": "Chelsea"},
        }
        with tempfile.TemporaryDirectory() as tmpdir:
            zero_match_cache = os.path.join(tmpdir, "zero_match_raw.json")
            payload = {
                comp: {"matches": [dict(sample_match)], "fetched_at": "2099-01-01T00:00:00Z"}
                for comp in sync_fixtures_calendar.REQUIRED_COMPETITIONS
            }
            payload["CL"]["matches"] = []
            payload["PD"].pop("matches")
            payload["SA"]["matches"] = None
            with open(zero_match_cache, "w", encoding="utf-8") as f:
                json.dump(payload, f)

            ok, errs = sync_fixtures_calendar.validate_raw_api_cache(zero_match_cache)
            self.assertFalse(ok)
            for comp in ("CL", "PD", "SA"):
                self.assertTrue(
                    any(comp in e and "matches" in e for e in errs),
                    f"Expected empty/missing matches error for {comp}, got: {errs}",
                )
            self.assertFalse(
                sync_fixtures_calendar.validate_fixtures(
                    [], raw_cache_path=zero_match_cache, check_raw_cache=True, ledger_path=None
                )
            )

    def test_non_playable_statuses_excluded_from_calendar_and_club_collision_dates(self):
        """POSTPONED, CANCELLED, and SUSPENDED matches (any case/whitespace) are excluded; playable and missing statuses remain."""
        self.assertEqual(
            sync_fixtures_calendar.NON_PLAYABLE_STATUSES,
            frozenset({"POSTPONED", "CANCELLED", "SUSPENDED"}),
        )
        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            pl_matches = [
                {
                    "utcDate": "2027-04-03T15:00:00Z",
                    "status": "POSTPONED",
                    "homeTeam": {"name": "Arsenal"},
                    "awayTeam": {"name": "Chelsea"},
                },
                {
                    "utcDate": "2027-04-04T15:00:00Z",
                    "status": " cancelled ",
                    "homeTeam": {"name": "Liverpool"},
                    "awayTeam": {"name": "Manchester City"},
                },
                {
                    "utcDate": "2027-04-05T15:00:00Z",
                    "status": "Suspended",
                    "homeTeam": {"name": "Manchester United"},
                    "awayTeam": {"name": "Tottenham"},
                },
                {
                    "utcDate": "2027-04-10T15:00:00Z",
                    "status": "scheduled",
                    "homeTeam": {"name": "Arsenal"},
                    "awayTeam": {"name": "Liverpool"},
                },
                {
                    "utcDate": "2027-04-11T15:00:00Z",
                    # Missing status defaults to playable
                    "homeTeam": {"name": "Chelsea"},
                    "awayTeam": {"name": "Manchester City"},
                },
            ]
            other_match = {
                "utcDate": "2027-04-12T19:00:00Z",
                "status": "SCHEDULED",
                "homeTeam": {"name": "Real Madrid"},
                "awayTeam": {"name": "Barcelona"},
            }
            cache_payload = {
                comp: {
                    "matches": pl_matches if comp == "PL" else [dict(other_match)],
                    "fetched_at": "2099-01-01T00:00:00Z",
                }
                for comp in sync_fixtures_calendar.REQUIRED_COMPETITIONS
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(cache_payload, f)

            with mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key="test-key", raw_cache_path=raw_cache
                )

            with open(out_cal, encoding="utf-8") as f:
                cal = json.load(f)
            pl_dates = {ev["date"] for ev in cal if ev["competition"] == "Premier League"}
            self.assertNotIn("2027-04-03", pl_dates)
            self.assertNotIn("2027-04-04", pl_dates)
            self.assertNotIn("2027-04-05", pl_dates)
            self.assertIn("2027-04-10", pl_dates)
            self.assertIn("2027-04-11", pl_dates)

            # _load_raw_api_club_match_dates must also skip non-playable matches
            club_dates = sync_fixtures_calendar._load_raw_api_club_match_dates(raw_cache)
            self.assertNotIn("2027-04-03", club_dates)
            self.assertNotIn("2027-04-04", club_dates)
            self.assertNotIn("2027-04-05", club_dates)
            self.assertIn("2027-04-10", club_dates)
            self.assertIn("2027-04-11", club_dates)

            # An international fixture on a postponed-only club date should NOT collide
            intl_on_postponed_day = [
                {
                    "date": "2027-04-03",
                    "clash_name": "France vs Italy",
                    "competition": "UEFA Nations League",
                    "home_club": "France",
                    "away_club": "Italy",
                }
            ]
            self.assertTrue(
                sync_fixtures_calendar.validate_fixtures(
                    intl_on_postponed_day,
                    raw_cache_path=raw_cache,
                    check_raw_cache=True,
                    ledger_path=None,
                )
            )

    def test_validate_fixtures_emits_non_blocking_horizon_warnings(self):
        """validate_fixtures emits non-blocking horizon warnings when cache or curated dates trail the ledger."""
        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "raw.json")
            ledger_path = os.path.join(tmpdir, "ledger.json")
            with open(ledger_path, "w", encoding="utf-8") as f:
                json.dump({"2027-01-01": {}, "2027-12-24": {}}, f)

            cache_payload = {
                comp: {
                    "matches": [
                        {
                            "utcDate": "2027-01-27T20:00:00Z"
                            if comp == "CL"
                            else "2027-12-24T20:00:00Z",
                            "status": "SCHEDULED",
                            "homeTeam": {"name": "Arsenal"},
                            "awayTeam": {"name": "Chelsea"},
                        }
                    ],
                    "fetched_at": "2099-01-01T00:00:00Z",
                }
                for comp in sync_fixtures_calendar.REQUIRED_COMPETITIONS
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(cache_payload, f)

            short_curated = [
                {
                    "date": "2027-11-29",
                    "clash_name": "Copa Libertadores 2027 Final",
                    "competition": "Copa Libertadores",
                    "home_club": "",
                    "away_club": "",
                    "milestone": True,
                }
            ]
            buf = io.StringIO()
            with (
                mock.patch.object(
                    sync_fixtures_calendar, "CURATED_TOURNAMENT_FIXTURES", short_curated
                ),
                contextlib.redirect_stdout(buf),
            ):
                is_valid = sync_fixtures_calendar.validate_fixtures(
                    [],
                    raw_cache_path=raw_cache,
                    check_raw_cache=True,
                    ledger_path=ledger_path,
                )
            output = buf.getvalue()
            self.assertTrue(is_valid, "Horizon warnings must be non-blocking")
            self.assertIn("Coverage horizon warnings", output)
            self.assertIn("Competition 'CL'", output)
            self.assertIn("2027-01-27", output)
            self.assertIn("2027-12-24", output)
            self.assertIn("CURATED_TOURNAMENT_FIXTURES", output)
            # Competitions covering up to 2027-12-24 should NOT warn
            self.assertNotIn("Competition 'PL'", output)

    def test_2027_28_milestones_hooks_and_zero_horizon_warnings(self):
        """2027/28 UEFA/Big-5/FIFA milestones have distinct EN/ES/PT hooks and clear all horizon warnings."""
        curated = sync_fixtures_calendar.CURATED_TOURNAMENT_FIXTURES
        h2_2027_milestones = [
            ev for ev in curated if ev.get("milestone") and ev.get("date", "") >= "2027-08-14"
        ]
        self.assertGreaterEqual(len(h2_2027_milestones), 30)
        for ev in h2_2027_milestones:
            self.assertEqual(ev.get("home_club"), "", f"Milestone must have empty home_club: {ev}")
            self.assertEqual(ev.get("away_club"), "", f"Milestone must have empty away_club: {ev}")
            hook = str(ev.get("hook") or "").strip()
            hook_es = str(ev.get("hook_es") or "").strip()
            hook_pt = str(ev.get("hook_pt") or "").strip()
            self.assertTrue(hook and hook_es and hook_pt, f"Missing localized hooks in {ev}")
            self.assertEqual(
                len({hook, hook_es, hook_pt}),
                3,
                f"Expected distinct EN/ES/PT hooks in {ev}",
            )

        # Verify UEFA 2027/28 League Phase MD1-MD6 are all present for UCL, UEL, and UECL
        for comp_name in ("Champions League", "Europa League", "Conference League"):
            md_names = {
                ev["clash_name"] for ev in h2_2027_milestones if ev.get("competition") == comp_name
            }
            for md in range(1, 7):
                self.assertTrue(
                    any(f"MD{md}" in name for name in md_names),
                    f"Missing 2027/28 {comp_name} MD{md} milestone",
                )

        # Verify _collect_horizon_warnings returns 0 warnings on committed cache + ledger
        warnings = sync_fixtures_calendar._collect_horizon_warnings(
            sync_fixtures_calendar.DEFAULT_RAW_CACHE_FILE,
            ledger_path=sync_fixtures_calendar.DEFAULT_LEDGER_FILE,
        )
        self.assertEqual(warnings, [], f"Expected 0 horizon warnings, got: {warnings}")

    def test_europa_and_conference_league_espn_routing_filtering_and_intl_windows(self):
        """Verify 8-competition registration, direct ESPN routing for EL/ECL, TOP_TEAMS filtering, and 2027 international windows."""
        self.assertEqual(
            set(sync_fixtures_calendar.REQUIRED_COMPETITIONS),
            {"PL", "PD", "SA", "BL1", "FL1", "CL", "EL", "ECL"},
        )
        self.assertEqual(sync_fixtures_calendar.ESPN_COMPETITION_SLUGS["EL"], "uefa.europa")
        self.assertEqual(sync_fixtures_calendar.ESPN_COMPETITION_SLUGS["ECL"], "uefa.europa.conf")

        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            seeded = {
                comp: {"matches": [], "fetched_at": "2099-01-01T00:00:00Z"}
                for comp in (
                    "CL",
                    "PD",
                    "SA",
                    "BL1",
                    "PL",
                    "FL1",
                    *sync_fixtures_calendar.OPTIONAL_COMPETITIONS,
                )
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)

            el_matches = [
                {
                    "utcDate": "2027-01-28T20:00:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "Juventus"},
                    "awayTeam": {"name": "Real Sociedad"},
                },
                {
                    "utcDate": "2027-01-28T20:00:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "Union St.-Gilloise"},
                    "awayTeam": {"name": "Hapoel Be'er"},
                },
            ]
            ecl_matches = [
                {
                    "utcDate": "2027-02-18T20:00:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "Ajax"},
                    "awayTeam": {"name": "Atalanta BC"},
                },
                {
                    "utcDate": "2027-02-18T20:00:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "KuPS Kuopio"},
                    "awayTeam": {"name": "Egnatia"},
                },
            ]

            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar, "_fetch_competition_matches"
                ) as mock_primary,
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_espn_competition_matches",
                    side_effect=lambda comp, now_utc=None: {
                        "competition": {"code": comp},
                        "source": "espn",
                        "matches": el_matches if comp == "EL" else ecl_matches,
                    },
                ) as mock_espn,
                mock.patch("time.sleep") as mock_sleep,
            ):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key="test-key", raw_cache_path=raw_cache, strict_sync=True
                )

            # EL and ECL bypass Football-Data.org and rate-limit sleep even when api_key is set
            mock_primary.assert_not_called()
            mock_sleep.assert_not_called()
            self.assertEqual(mock_espn.call_count, 2)
            self.assertEqual({c[0][0] for c in mock_espn.call_args_list}, {"EL", "ECL"})

            with open(out_cal, encoding="utf-8") as f:
                cal = json.load(f)
            el_ev = [
                e for e in cal if e["competition"] == "Europa League" and not e.get("milestone")
            ]
            ecl_ev = [
                e for e in cal if e["competition"] == "Conference League" and not e.get("milestone")
            ]
            self.assertEqual(len(el_ev), 1)
            self.assertEqual(el_ev[0]["clash_name"], "Juventus vs Real Sociedad")
            self.assertIn("#UEL", el_ev[0]["hashtags"])
            self.assertEqual(el_ev[0]["hook_es"], "⭐ ¡NOCHE DE EUROPA LEAGUE!")
            self.assertEqual(len(ecl_ev), 1)
            self.assertEqual(ecl_ev[0]["clash_name"], "Ajax vs Atalanta")
            self.assertIn("#UECL", ecl_ev[0]["hashtags"])
            self.assertEqual(ecl_ev[0]["hook_es"], "⭐ ¡NOCHE DE CONFERENCE LEAGUE!")

            # validate_raw_api_cache enforces EL and ECL presence
            missing_el_cache = os.path.join(tmpdir, "missing_el.json")
            with open(raw_cache, encoding="utf-8") as f:
                full_raw = json.load(f)
            for comp in ("CL", "PD", "SA", "BL1", "PL", "FL1"):
                full_raw[comp]["matches"] = [dict(el_matches[0])]
            full_raw.pop("EL")
            full_raw["ECL"]["matches"] = []
            with open(missing_el_cache, "w", encoding="utf-8") as f:
                json.dump(full_raw, f)
            ok, errs = sync_fixtures_calendar.validate_raw_api_cache(missing_el_cache)
            self.assertFalse(ok)
            self.assertTrue(any("'EL'" in e for e in errs))
            self.assertTrue(any("'ECL'" in e and "matches" in e for e in errs))

        # Verify committed raw cache and calendar contain EL, ECL, and expanded 2027 international windows
        with open(sync_fixtures_calendar.DEFAULT_RAW_CACHE_FILE, encoding="utf-8") as f:
            committed_raw = json.load(f)
        for comp in ("EL", "ECL"):
            self.assertIn(comp, committed_raw)
            self.assertEqual(committed_raw[comp].get("source"), "espn")
            self.assertGreater(len(committed_raw[comp].get("matches", [])), 0)

        committed_cal = sync_fixtures_calendar.load_fixtures()
        self.assertTrue(
            any(
                e["competition"] == "Europa League" and "#UEL" in e.get("hashtags", [])
                for e in committed_cal
            ),
            "Committed calendar must include Europa League fixtures with #UEL",
        )
        self.assertTrue(
            any(
                e["competition"] == "Conference League" and "#UECL" in e.get("hashtags", [])
                for e in committed_cal
            ),
            "Committed calendar must include Conference League fixtures with #UECL",
        )
        intl_2027_late = [
            e
            for e in committed_cal
            if e["competition"] in sync_fixtures_calendar.INTERNATIONAL_COMPETITIONS
            and e["date"] >= "2027-06-01"
        ]
        self.assertGreaterEqual(
            len(intl_2027_late),
            5,
            "Expected expanded 2027 FIFA international window fixtures beyond March 2027",
        )

    def test_2027_uefa_milestones_superseding_and_espn_cross_season_rollover(self):
        """Verifies 2027 UEFA milestones, automatic superseding by real API draws, and ESPN 365-day rollover."""
        from datetime import UTC, datetime

        # 1. Verify 2027 UEFA finals, Super Cup, and marquee top-pool international clashes
        curated = sync_fixtures_calendar.CURATED_TOURNAMENT_FIXTURES
        by_date_comp = {(ev["date"], ev["competition"]): ev for ev in curated}
        for key in (
            ("2027-05-26", "Europa League"),
            ("2027-06-02", "Conference League"),
            ("2027-06-05", "Champions League"),
            ("2027-08-11", "UEFA Super Cup"),
        ):
            self.assertIn(key, by_date_comp, f"Missing curated 2027 UEFA milestone {key}")
            ev = by_date_comp[key]
            self.assertTrue(ev.get("milestone"))
            self.assertEqual(ev.get("home_club"), "")
            self.assertEqual(ev.get("away_club"), "")

        top_nations = {
            "Spain",
            "France",
            "England",
            "Germany",
            "Italy",
            "Portugal",
            "Netherlands",
            "Brazil",
            "Argentina",
        }
        late_intl = [
            ev
            for ev in curated
            if ev["competition"] == "International" and ev["date"] >= "2027-06-01"
        ]
        self.assertGreaterEqual(len(late_intl), 7)
        for ev in late_intl:
            self.assertIn(ev["home_club"], top_nations, f"Expected marquee nation in {ev}")
            self.assertIn(ev["away_club"], top_nations, f"Expected marquee nation in {ev}")

        # 2. Verify deduplicate_fixtures supersedes a milestone when a real API match arrives within +/- 2d
        milestone_ucl = {
            "date": "2027-04-06",
            "clash_name": "UEFA Champions League Quarter-Finals",
            "competition": "Champions League",
            "home_club": "",
            "away_club": "",
            "milestone": True,
            "hook": "⭐ CHAMPIONS LEAGUE QUARTER-FINALS!",
            "hook_es": "⭐ ¡CUARTOS DE FINAL DE CHAMPIONS!",
            "hashtags": ["#UCL", "#ChampionsLeague"],
        }
        milestone_uel = {
            "date": "2027-04-08",
            "clash_name": "UEFA Europa League Quarter-Finals",
            "competition": "Europa League",
            "home_club": "",
            "away_club": "",
            "milestone": True,
            "hook": "⭐ EUROPA LEAGUE QUARTER-FINALS!",
            "hook_es": "⭐ ¡CUARTOS DE FINAL DE EUROPA LEAGUE!",
            "hashtags": ["#UEL", "#EuropaLeague"],
        }
        real_ucl_draw = {
            "date": "2027-04-07",
            "clash_name": "Real Madrid vs Bayern Munich",
            "competition": "Champions League",
            "home_club": "Real Madrid",
            "away_club": "Bayern Munich",
            "hook": "⭐ CHAMPIONS LEAGUE BLOCKBUSTER!",
            "hook_es": "⭐ ¡PARTIDAZO DE CHAMPIONS!",
            "hashtags": ["#UCL", "#ChampionsLeague"],
        }
        deduped = sync_fixtures_calendar.deduplicate_fixtures(
            [milestone_ucl, milestone_uel, real_ucl_draw], window_days=2
        )
        self.assertEqual(len(deduped), 2)
        self.assertFalse(
            any(e.get("milestone") and e["competition"] == "Champions League" for e in deduped),
            "UCL milestone should be superseded by real UCL fixture within +/- 2 days",
        )
        self.assertTrue(
            any(e.get("milestone") and e["competition"] == "Europa League" for e in deduped),
            "UEL milestone should remain when only a UCL fixture arrives",
        )
        self.assertTrue(
            sync_fixtures_calendar.validate_fixtures(deduped, check_raw_cache=False),
            "Deduplicated milestones + real fixtures should pass validate_fixtures",
        )
        self.assertFalse(
            sync_fixtures_calendar.validate_fixtures(
                [milestone_ucl, real_ucl_draw], check_raw_cache=False
            ),
            "validate_fixtures must fail if a milestone overlaps a real fixture in the same competition",
        )

        # 3. Verify _fetch_espn_competition_matches queries season_start_year + 2 across July 1 rollover
        #    and retains August 2027 / early 2028 matches within the 365-day horizon.
        queried_urls = []

        def fake_urlopen(req, timeout=20):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            queried_urls.append(url)
            if "dates=2027&" in url:
                payload = {
                    "events": [
                        {
                            "id": "e1",
                            "date": "2027-05-15T15:00Z",
                            "competitions": [
                                {
                                    "competitors": [
                                        {"homeAway": "home", "team": {"displayName": "Arsenal"}},
                                        {"homeAway": "away", "team": {"displayName": "Liverpool"}},
                                    ]
                                }
                            ],
                        },
                        {
                            "id": "e2",
                            "date": "2027-08-14T15:00Z",
                            "competitions": [
                                {
                                    "competitors": [
                                        {"homeAway": "home", "team": {"displayName": "Chelsea"}},
                                        {"homeAway": "away", "team": {"displayName": "Arsenal"}},
                                    ]
                                }
                            ],
                        },
                    ]
                }
            elif "dates=2028&" in url:
                payload = {
                    "events": [
                        {
                            "id": "e3",
                            "date": "2028-02-10T15:00Z",
                            "competitions": [
                                {
                                    "competitors": [
                                        {"homeAway": "home", "team": {"displayName": "Chelsea"}},
                                        {"homeAway": "away", "team": {"displayName": "Liverpool"}},
                                    ]
                                }
                            ],
                        },
                        {
                            "id": "e4",
                            "date": "2028-05-20T15:00Z",
                            "competitions": [
                                {
                                    "competitors": [
                                        {"homeAway": "home", "team": {"displayName": "Arsenal"}},
                                        {"homeAway": "away", "team": {"displayName": "Chelsea"}},
                                    ]
                                }
                            ],
                        },
                    ]
                }
            else:
                payload = {"events": []}

            class _FakeResp:
                def __init__(self, data):
                    self._bytes = json.dumps(data).encode("utf-8")

                def read(self):
                    return self._bytes

                def __enter__(self):
                    return self

                def __exit__(self, *args):
                    return False

            return _FakeResp(payload)

        fake_now = datetime(2027, 4, 15, 12, 0, tzinfo=UTC)
        with mock.patch("urllib.request.urlopen", side_effect=fake_urlopen):
            res = sync_fixtures_calendar._fetch_espn_competition_matches(
                "PL", now_utc=fake_now, forward_horizon_days=365
            )
        self.assertTrue(any("dates=2026&" in u for u in queried_urls))
        self.assertTrue(any("dates=2027&" in u for u in queried_urls))
        self.assertTrue(any("dates=2028&" in u for u in queried_urls))
        dates = [m["utcDate"][:10] for m in res["matches"]]
        self.assertIn("2027-05-15", dates)
        self.assertIn("2027-08-14", dates)
        self.assertIn("2028-02-10", dates)
        self.assertNotIn(
            "2028-05-20", dates, "Matches beyond 365-day forward horizon must be filtered"
        )

        # 4. Verify unpublished season_start_year + 2 error is non-fatal
        def fake_urlopen_future_404(req, timeout=20):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "dates=2028&" in url:
                raise RuntimeError("HTTP 404 future season not published")
            return fake_urlopen(req, timeout=timeout)

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_urlopen_future_404),
            mock.patch("time.sleep"),
        ):
            res_partial = sync_fixtures_calendar._fetch_espn_competition_matches(
                "PL", now_utc=fake_now, forward_horizon_days=365, max_attempts=1
            )
        self.assertEqual(
            [m["utcDate"][:10] for m in res_partial["matches"]], ["2027-05-15", "2027-08-14"]
        )

    def test_tiered_fixture_filtering_and_derby_bypass(self):
        """Verify tiered EL/ECL single-giant filtering, domestic league derby bypass, and canonical gate."""
        canonical = sync_fixtures_calendar._get_canonical_club_names()

        # EL / ECL: single TOP_TEAMS club admitted if both clubs are canonical
        self.assertTrue(
            sync_fixtures_calendar.should_include_fixture(
                "EL", "Ferencváros", "Juventus", canonical_clubs=canonical
            )
        )
        self.assertTrue(
            sync_fixtures_calendar.should_include_fixture(
                "ECL", "Fiorentina", "Celtic", canonical_clubs=canonical
            )
        )
        # Non-canonical club rejected even in EL/ECL
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "EL", "Juventus", "Nonexistent Amateur FC", canonical_clubs=canonical
            )
        )
        # Neither club in TOP_TEAMS rejected in EL/ECL
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "EL", "Union SG", "Celtic", canonical_clubs=canonical
            )
        )

        # Domestic leagues: named derbies admitted; routine single-giant matches rejected
        for comp_code, home, away in (
            ("PL", "Liverpool", "Everton"),
            ("PD", "Barcelona", "Espanyol"),
            ("SA", "Juventus", "Torino"),
            ("PL", "Chelsea", "Fulham"),
        ):
            self.assertTrue(
                sync_fixtures_calendar.should_include_fixture(
                    comp_code, home, away, canonical_clubs=canonical
                ),
                f"Named derby {home} vs {away} ({comp_code}) must be admitted",
            )
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "PL", "Arsenal", "Fulham", canonical_clubs=canonical
            )
        )
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "PD", "Real Madrid", "Espanyol", canonical_clubs=canonical
            )
        )
        # Champions League and domestic cups admit single-giant canonical matches,
        # while rejecting neither-in-TOP_TEAMS and non-canonical clubs
        self.assertTrue(
            sync_fixtures_calendar.should_include_fixture(
                "CL", "Liverpool", "Everton", canonical_clubs=canonical
            )
        )
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "CL", "Union SG", "Celtic", canonical_clubs=canonical
            )
        )
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "CL", "Juventus", "Nonexistent Amateur FC", canonical_clubs=canonical
            )
        )
        for cup_code, home, away in (
            ("FAC", "Bradford City", "Arsenal"),
            ("CDR", "Sporting Gijón", "Barcelona"),
            ("DFB", "Augsburg", "Bayern Munich"),
            ("CIT", "Inter", "Bologna"),
            ("CDF", "Lille", "Troyes"),
        ):
            self.assertTrue(
                sync_fixtures_calendar.should_include_fixture(
                    cup_code, home, away, canonical_clubs=canonical
                ),
                f"Single-giant domestic cup match {home} vs {away} ({cup_code}) must be admitted",
            )
            self.assertFalse(
                sync_fixtures_calendar.should_include_fixture(
                    cup_code, "Arsenal", "Nonexistent Amateur FC", canonical_clubs=canonical
                ),
                f"Non-canonical opponent in {cup_code} must be rejected",
            )
            self.assertFalse(
                sync_fixtures_calendar.should_include_fixture(
                    cup_code, "Union SG", "Celtic", canonical_clubs=canonical
                ),
                f"Non-giant domestic cup match in {cup_code} must be rejected",
            )

        # Committed fixtures_calendar.json meets EL/ECL and named derby coverage targets
        committed_cal = sync_fixtures_calendar.load_fixtures()
        non_ms = [e for e in committed_cal if not e.get("milestone")]
        el_matches = [e for e in non_ms if e["competition"] == "Europa League"]
        ecl_matches = [e for e in non_ms if e["competition"] == "Conference League"]
        self.assertGreaterEqual(len(el_matches), 51)
        self.assertEqual(len([e for e in el_matches if e["date"] == "2027-01-21"]), 7)
        self.assertGreaterEqual(len(ecl_matches), 17)

        for derby_name in (
            "Merseyside Derby",
            "Derbi Barceloní",
            "Derby della Mole",
            "West London Derby",
        ):
            derby_fixtures = [e for e in non_ms if e["clash_name"] == derby_name]
            self.assertEqual(
                len(derby_fixtures),
                2,
                f"Expected 2 fixtures for {derby_name} in data/fixtures_calendar.json",
            )
            for ev in derby_fixtures:
                self.assertNotEqual(ev["hook"], ev["hook_es"])
                self.assertIn(ev["hook"], sync_fixtures_calendar.HOOK_ES_MAP)

    def test_rivalry_branding_and_distinct_spanish_hooks(self):
        """Verify custom branding and distinct Spanish hooks for all 10 new derbies & rivalries."""
        cases = [
            ("Liverpool", "Everton", "Premier League", "Merseyside Derby", "#MerseysideDerby"),
            ("Barcelona", "Espanyol", "La Liga", "Derbi Barceloní", "#DerbiBarceloni"),
            ("Juventus", "Torino", "Serie A", "Derby della Mole", "#DerbyDellaMole"),
            ("Chelsea", "Fulham", "Premier League", "West London Derby", "#WestLondonDerby"),
            ("Napoli", "Roma", "Serie A", "Derby del Sole", "#DerbyDelSole"),
            ("Marseille", "Lyon", "Ligue 1", "Olympico", "#Olympico"),
            (
                "Bayern Munich",
                "Bayer Leverkusen",
                "Bundesliga",
                "Bayern Munich vs Bayer Leverkusen",
                "#FCBB04",
            ),
            (
                "Paris Saint-Germain",
                "Lyon",
                "Ligue 1",
                "Paris Saint-Germain vs Lyon",
                "#PSGOL",
            ),
            ("Inter", "Napoli", "Serie A", "Inter vs Napoli", "#InterNapoli"),
            ("Juventus", "Napoli", "Serie A", "Juventus vs Napoli", "#JuveNapoli"),
        ]
        seen_hooks_en = set()
        seen_hooks_es = set()
        for home, away, comp, expected_clash, expected_tag in cases:
            clash, hook, tags = sync_fixtures_calendar.get_derby_metadata(home, away, comp)
            self.assertEqual(clash, expected_clash)
            self.assertNotIn("MATCHDAY SPECIAL", hook)
            self.assertIn(expected_tag, tags)
            self.assertIn(hook, sync_fixtures_calendar.HOOK_ES_MAP)
            hook_es = sync_fixtures_calendar.generate_hook_es(
                hook, clash_name=clash, competition=comp
            )
            self.assertNotEqual(hook_es, hook)
            self.assertNotIn(hook, seen_hooks_en, f"Duplicate English hook {hook!r}")
            self.assertNotIn(hook_es, seen_hooks_es, f"Duplicate Spanish hook {hook_es!r}")
            seen_hooks_en.add(hook)
            seen_hooks_es.add(hook_es)

        # FA Cup clash between Premier League giants receives FA Cup branding, not Premier League
        fa_clash, fa_hook, fa_tags = sync_fixtures_calendar.get_derby_metadata(
            "Manchester United", "Chelsea", "FA Cup"
        )
        self.assertEqual(fa_clash, "Manchester United vs Chelsea")
        self.assertEqual(fa_hook, "⚔️ FA CUP MATCHDAY SPECIAL!")
        self.assertIn("#FACup", fa_tags)
        self.assertEqual(
            sync_fixtures_calendar.generate_hook_es(
                fa_hook, clash_name=fa_clash, competition="FA Cup"
            ),
            "⚔️ ¡ESPECIAL DE LA FA CUP!",
        )

    def test_domestic_cup_espn_slugs_normalization_filtering_and_graceful_degradation(self):
        """Verify domestic cup ESPN registration, event normalization, strict filtering, and graceful failure."""
        expected_cups = {
            "FAC": ("eng.fa", "FA Cup"),
            "CDR": ("esp.copa_del_rey", "Copa del Rey"),
            "DFB": ("ger.dfb_pokal", "DFB-Pokal"),
            "CIT": ("ita.coppa_italia", "Coppa Italia"),
            "CDF": ("fra.coupe_de_france", "Coupe de France"),
        }
        for code, (slug, comp_name) in expected_cups.items():
            self.assertEqual(sync_fixtures_calendar.ESPN_COMPETITION_SLUGS.get(code), slug)
            self.assertIn(code, sync_fixtures_calendar.ESPN_ONLY_COMPETITIONS)
            self.assertEqual(sync_fixtures_calendar.COMP_NAMES.get(code), comp_name)

        # ESPN event normalization for a domestic cup tie
        normalized = sync_fixtures_calendar._normalize_espn_event(
            {
                "id": "cup-1",
                "date": "2027-01-10T15:00Z",
                "status": {"type": {"name": "STATUS_SCHEDULED"}},
                "competitions": [
                    {
                        "competitors": [
                            {"homeAway": "home", "team": {"displayName": "Arsenal"}},
                            {"homeAway": "away", "team": {"displayName": "Liverpool"}},
                        ]
                    }
                ],
            }
        )
        self.assertEqual(
            normalized,
            {
                "utcDate": "2027-01-10T15:00:00Z",
                "status": "SCHEDULED",
                "homeTeam": {"name": "Arsenal"},
                "awayTeam": {"name": "Liverpool"},
            },
        )

        # Domestic cup filtering admits single-giant canonical ties, rejects non-giant & non-canonical ties
        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            seeded = {
                comp: {
                    "matches": [
                        {
                            "utcDate": "2027-02-07T15:00:00Z",
                            "status": "SCHEDULED",
                            "homeTeam": {"name": "Arsenal"},
                            "awayTeam": {"name": "Chelsea"},
                        }
                    ],
                    "fetched_at": "2099-01-01T00:00:00Z",
                }
                for comp in sync_fixtures_calendar.REQUIRED_COMPETITIONS
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)

            fac_matches = [
                {
                    "utcDate": "2027-01-10T15:00:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "Arsenal"},
                    "awayTeam": {"name": "Liverpool"},
                },
                {
                    "utcDate": "2027-01-10T17:30:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "Liverpool"},
                    "awayTeam": {"name": "Everton"},
                },
                {
                    "utcDate": "2027-01-10T12:30:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "Arsenal"},
                    "awayTeam": {"name": "Everton"},
                },
                {
                    "utcDate": "2027-01-10T14:00:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "Arsenal"},
                    "awayTeam": {"name": "Nonexistent Amateur FC"},
                },
                {
                    "utcDate": "2027-01-10T12:30:00Z",
                    "status": "SCHEDULED",
                    "homeTeam": {"name": "Boreham Wood"},
                    "awayTeam": {"name": "Accrington Stanley"},
                },
            ]

            def fake_espn(comp, now_utc=None):
                if comp == "FAC":
                    return {
                        "competition": {"code": "FAC"},
                        "source": "espn",
                        "matches": fac_matches,
                    }
                # Simulate other 4 domestic cup feeds temporarily empty/unavailable between rounds
                return {"competition": {"code": comp}, "source": "espn", "matches": []}

            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar, "_fetch_espn_competition_matches", side_effect=fake_espn
                ),
            ):
                # Must succeed even under strict_sync=True when optional cup feeds return empty
                sync_fixtures_calendar.sync_football_data_api(
                    api_key=None, raw_cache_path=raw_cache, strict_sync=True
                )

            with open(out_cal, encoding="utf-8") as f:
                cal = json.load(f)
            fa_real_events = [
                e for e in cal if e["competition"] == "FA Cup" and not e.get("milestone")
            ]
            self.assertEqual(len(fa_real_events), 3)
            fa_clashes = {e["clash_name"] for e in fa_real_events}
            self.assertEqual(
                fa_clashes, {"Arsenal vs Liverpool", "Merseyside Derby", "Arsenal vs Everton"}
            )
            fa_milestones = [e for e in cal if e["competition"] == "FA Cup" and e.get("milestone")]
            self.assertEqual(len(fa_milestones), 1)
            self.assertEqual(fa_milestones[0]["date"], "2027-05-22")

            # Core 8 strict raw cache validation still passes when optional cups are empty/missing
            ok, errs = sync_fixtures_calendar.validate_raw_api_cache(raw_cache)
            self.assertTrue(ok, f"Expected strict raw cache validation to pass, got: {errs}")

    def test_2027_domestic_cup_final_milestones_supersession_and_forward_coverage(self):
        """Verify 2027 domestic cup final milestones, auto-supersession, and >=25 forward cup fixtures."""
        expected_finals = {
            ("2027-04-24", "Copa del Rey"): ("Real Madrid", "Barcelona"),
            ("2027-05-12", "Coppa Italia"): ("Inter", "Juventus"),
            ("2027-05-22", "FA Cup"): ("Arsenal", "Manchester City"),
            ("2027-05-29", "DFB-Pokal"): ("Bayern Munich", "Borussia Dortmund"),
            ("2027-05-29", "Coupe de France"): ("Paris Saint-Germain", "Marseille"),
        }

        curated = sync_fixtures_calendar.CURATED_TOURNAMENT_FIXTURES
        by_date_comp = {(ev["date"], ev["competition"]): ev for ev in curated}
        cup_milestones = []
        for key in expected_finals:
            self.assertIn(key, by_date_comp, f"Missing curated 2027 domestic cup final {key}")
            ev = by_date_comp[key]
            self.assertTrue(ev.get("milestone"))
            self.assertEqual(ev.get("home_club"), "")
            self.assertEqual(ev.get("away_club"), "")
            self.assertTrue(ev.get("hook"))
            self.assertTrue(ev.get("hook_es"))
            self.assertNotEqual(ev["hook"], ev["hook_es"])
            self.assertIn(ev["hook"], sync_fixtures_calendar.HOOK_ES_MAP)
            cup_milestones.append(ev)

        # Verify deduplicate_fixtures supersedes each domestic cup final milestone when real final syncs
        for (date_str, comp_name), (home, away) in expected_finals.items():
            real_final = {
                "date": date_str,
                "clash_name": f"{home} vs {away}",
                "competition": comp_name,
                "home_club": home,
                "away_club": away,
                "hook": f"🏆 {comp_name.upper()} FINAL SPECIAL!",
                "hook_es": f"🏆 ¡FINAL DE {comp_name.upper()}!",
                "hashtags": ["#" + comp_name.replace(" ", "")],
            }
            deduped = sync_fixtures_calendar.deduplicate_fixtures(
                [real_final],
                cup_milestones,
                window_days=sync_fixtures_calendar.DEDUP_WINDOW_DAYS,
            )
            self.assertEqual(len(deduped), len(cup_milestones))
            self.assertFalse(
                any(e.get("milestone") and e["competition"] == comp_name for e in deduped),
                f"{comp_name} final milestone should be superseded by real final fixture",
            )
            self.assertTrue(
                any(not e.get("milestone") and e["competition"] == comp_name for e in deduped),
                f"Real {comp_name} final fixture should be retained after superseding milestone",
            )
            self.assertTrue(
                sync_fixtures_calendar.validate_fixtures(deduped, check_raw_cache=False),
                f"Deduplicated calendar with real {comp_name} final should pass validate_fixtures",
            )

            # Un-superseded overlap must fail validate_fixtures
            target_ms = by_date_comp[(date_str, comp_name)]
            self.assertFalse(
                sync_fixtures_calendar.validate_fixtures(
                    [target_ms, real_final], check_raw_cache=False
                ),
                f"validate_fixtures must reject overlapping {comp_name} milestone and real final",
            )

        # Verify committed data/fixtures_calendar.json has all 5 domestic cups (>=25 forward) + 5 finals
        committed_cal = sync_fixtures_calendar.load_fixtures()
        self.assertTrue(
            sync_fixtures_calendar.validate_fixtures(committed_cal, check_raw_cache=False),
            "Committed fixtures_calendar.json must pass validate_fixtures",
        )
        total_fwd_cups = 0
        for date_str, comp_name in expected_finals:
            real_fwd = [
                e
                for e in committed_cal
                if e["competition"] == comp_name
                and not e.get("milestone")
                and e["date"] >= "2026-12-27"
            ]
            self.assertGreater(
                len(real_fwd),
                0,
                f"Expected forward fixtures for {comp_name} in data/fixtures_calendar.json",
            )
            total_fwd_cups += len(real_fwd)

            matching_ms = [
                e
                for e in committed_cal
                if e["competition"] == comp_name and e.get("milestone") and e["date"] == date_str
            ]
            self.assertEqual(
                len(matching_ms),
                1,
                f"Expected 2027 final milestone for {comp_name} on {date_str} in fixtures_calendar.json",
            )
        self.assertGreaterEqual(
            total_fwd_cups,
            25,
            f"Expected at least 25 forward domestic cup fixtures, got {total_fwd_cups}",
        )

    @staticmethod
    def _import_youtube_uploader():
        import importlib
        import types

        try:
            return importlib.import_module("scripts.youtube_uploader")
        except ModuleNotFoundError:
            stub_names = [
                "google",
                "google.auth",
                "google.auth.transport",
                "google.auth.transport.requests",
                "google_auth_oauthlib",
                "google_auth_oauthlib.flow",
                "googleapiclient",
                "googleapiclient.discovery",
                "googleapiclient.errors",
                "googleapiclient.http",
            ]
            for name in stub_names:
                if name not in sys.modules:
                    mod = types.ModuleType(name)
                    if name == "googleapiclient.http":
                        mod.MediaFileUpload = mock.MagicMock()
                    if name == "googleapiclient.errors":

                        class _StubHttpError(Exception):
                            def __init__(self, resp, content=b"", uri=None):
                                self.resp = resp
                                self.content = content
                                self.uri = uri
                                super().__init__(f"HTTP {getattr(resp, 'status', '')}")

                        mod.HttpError = _StubHttpError
                    if name == "google.auth.transport.requests":
                        mod.Request = mock.MagicMock()
                    sys.modules[name] = mod
                    if "." in name:
                        parent, child = name.rsplit(".", 1)
                        if parent in sys.modules:
                            setattr(sys.modules[parent], child, mod)
            return importlib.import_module("scripts.youtube_uploader")

    def test_spanish_matchday_hook_helper_and_social_uploaders(self):
        """Verify resolve_matchday_hook and localized YouTube/Instagram/TikTok hooks across EN, ES, fallbacks, and ledger matchdays."""
        yt_mod = self._import_youtube_uploader()
        from scripts.instagram_uploader import build_instagram_caption
        from scripts.social_uploader_utils import resolve_matchday_hook
        from scripts.tiktok_uploader import build_tiktok_caption

        # 1. Unit checks for resolve_matchday_hook
        sample_ctx = {
            "clash_name": "Real Madrid vs Barcelona",
            "competition": "La Liga",
            "home_club": "Real Madrid",
            "away_club": "Barcelona",
            "featured_club": "Real Madrid",
            "hook": "  ⚔️ EL CLASICO SPECIAL!  ",
            "hook_es": "  ⚔️ ¡ESPECIAL EL CLÁSICO!  ",
            "hashtags": ["#ElClasico", "#LaLiga"],
        }
        self.assertEqual(resolve_matchday_hook(sample_ctx, lang="es"), "⚔️ ¡ESPECIAL EL CLÁSICO!")
        self.assertEqual(resolve_matchday_hook(sample_ctx, lang="en"), "⚔️ EL CLASICO SPECIAL!")
        self.assertEqual(resolve_matchday_hook(None, lang="es"), "⚔️ ¡ESPECIAL DE JORNADA!")
        self.assertEqual(resolve_matchday_hook(None, lang="en"), "⚔️ MATCHDAY SPECIAL!")

        # 2. Explicit hook_es vs English hook across YouTube, Instagram, and TikTok
        yt_es_title, yt_es_desc, _ = yt_mod.build_default_metadata(
            "top_transfers", "Real Madrid", matchday_context=sample_ctx, lang="es"
        )
        ig_es_cap = build_instagram_caption(
            "top_transfers", "Real Madrid", matchday_context=sample_ctx, lang="es"
        )
        tt_es_cap = build_tiktok_caption(
            "top_transfers", "Real Madrid", matchday_context=sample_ctx, lang="es"
        )
        self.assertTrue(yt_es_title.startswith("⚔️ ¡ESPECIAL EL CLÁSICO! "))
        self.assertNotIn("EL CLASICO SPECIAL", yt_es_title)
        self.assertIn("Especial de Jornada: Real Madrid vs Barcelona (La Liga)", yt_es_desc)
        self.assertTrue(ig_es_cap.startswith("⚔️ ¡ESPECIAL EL CLÁSICO!\n"))
        self.assertNotIn("EL CLASICO SPECIAL", ig_es_cap)
        self.assertTrue(tt_es_cap.startswith("⚔️ ¡ESPECIAL EL CLÁSICO!\n"))
        self.assertNotIn("EL CLASICO SPECIAL", tt_es_cap)

        # 3. English metadata remains unchanged
        yt_en_title, yt_en_desc, _ = yt_mod.build_default_metadata(
            "top_transfers", "Real Madrid", matchday_context=sample_ctx, lang="en"
        )
        ig_en_cap = build_instagram_caption(
            "top_transfers", "Real Madrid", matchday_context=sample_ctx, lang="en"
        )
        tt_en_cap = build_tiktok_caption(
            "top_transfers", "Real Madrid", matchday_context=sample_ctx, lang="en"
        )
        self.assertTrue(yt_en_title.startswith("⚔️ EL CLASICO SPECIAL! "))
        self.assertIn("Today's Matchday Special: Real Madrid vs Barcelona (La Liga)", yt_en_desc)
        self.assertTrue(ig_en_cap.startswith("⚔️ EL CLASICO SPECIAL!\n"))
        self.assertTrue(tt_en_cap.startswith("⚔️ EL CLASICO SPECIAL!\n"))

        # 4. Missing, None, empty, or whitespace-only hook_es must fall back to Spanish default and never leak English hook
        for missing_label, hook_es_val in [
            ("missing", ...),
            ("none", None),
            ("empty", ""),
            ("whitespace", "   \t\n  "),
        ]:
            ctx_missing = {k: v for k, v in sample_ctx.items() if k != "hook_es"}
            if hook_es_val is not ...:
                ctx_missing["hook_es"] = hook_es_val

            with self.subTest(hook_es_case=missing_label):
                self.assertEqual(
                    resolve_matchday_hook(ctx_missing, lang="es"), "⚔️ ¡ESPECIAL DE JORNADA!"
                )
                yt_title, _, _ = yt_mod.build_default_metadata(
                    "top_transfers", "Real Madrid", matchday_context=ctx_missing, lang="es"
                )
                ig_cap = build_instagram_caption(
                    "top_transfers", "Real Madrid", matchday_context=ctx_missing, lang="es"
                )
                tt_cap = build_tiktok_caption(
                    "top_transfers", "Real Madrid", matchday_context=ctx_missing, lang="es"
                )
                self.assertTrue(yt_title.startswith("⚔️ ¡ESPECIAL DE JORNADA! "))
                self.assertNotIn("EL CLASICO SPECIAL", yt_title)
                self.assertTrue(ig_cap.startswith("⚔️ ¡ESPECIAL DE JORNADA!\n"))
                self.assertNotIn("EL CLASICO SPECIAL", ig_cap)
                self.assertTrue(tt_cap.startswith("⚔️ ¡ESPECIAL DE JORNADA!\n"))
                self.assertNotIn("EL CLASICO SPECIAL", tt_cap)

        # 5. Unmatched puzzle must not prepend matchday hook in either EN or ES
        yt_unmatched_es, _, _ = yt_mod.build_default_metadata(
            "top_transfers", "Arsenal", matchday_context=sample_ctx, lang="es"
        )
        ig_unmatched_es = build_instagram_caption(
            "top_transfers", "Arsenal", matchday_context=sample_ctx, lang="es"
        )
        self.assertNotIn("ESPECIAL", yt_unmatched_es)
        self.assertNotIn("CLASICO", yt_unmatched_es)
        self.assertNotIn("ESPECIAL", ig_unmatched_es)
        self.assertNotIn("CLASICO", ig_unmatched_es)

        # 6. All scheduled matchdays in data/puzzle_schedule_ledger.json use hook_es and never leak English hook
        ledger_path = os.path.join(ROOT_DIR, "data", "puzzle_schedule_ledger.json")
        with open(ledger_path, encoding="utf-8") as f:
            ledger = json.load(f)

        matchday_entries = [
            (date_key, entry["matchday_context"])
            for date_key, entry in ledger.items()
            if isinstance(entry, dict) and isinstance(entry.get("matchday_context"), dict)
        ]
        self.assertGreaterEqual(len(matchday_entries), 101)

        for date_key, ctx in matchday_entries:
            hook_en = str(ctx.get("hook") or "").strip()
            hook_es = str(ctx.get("hook_es") or "").strip()
            self.assertTrue(hook_es, f"Missing hook_es for matchday {date_key}")
            self.assertNotEqual(
                hook_es, hook_en, f"hook_es matches English hook for matchday {date_key}"
            )

            target_club = (
                ctx.get("featured_club") or ctx.get("home_club") or ctx.get("away_club") or ""
            ).strip()
            comp_target = f"{ctx.get('competition', '')} 2025/26".strip()
            matched_games = ctx.get("context_matched_games")
            if isinstance(matched_games, list):
                if matched_games:
                    if target_club and "top_transfers" in matched_games:
                        game_id = "top_transfers"
                    elif "top_scorers" in matched_games:
                        game_id = "top_scorers"
                    else:
                        game_id = matched_games[0]
                    target_name = target_club or comp_target
                    effective_ctx = ctx
                else:
                    game_id = "top_transfers" if target_club else "top_scorers"
                    target_name = target_club or comp_target
                    # Empty context_matched_games must gate out matchday hooks
                    self.assertFalse(
                        yt_mod.is_puzzle_context_matched(
                            game_id, target_name, matchday_context=ctx
                        ),
                        f"Empty context_matched_games should not match on {date_key}",
                    )
                    effective_ctx = {**ctx, "context_matched_games": [game_id]}
            else:
                if target_club:
                    game_id = "top_transfers"
                    target_name = target_club
                else:
                    game_id = "top_scorers"
                    target_name = comp_target
                effective_ctx = ctx

            yt_title, _, _ = yt_mod.build_default_metadata(
                game_id, target_name, matchday_context=effective_ctx, lang="es"
            )
            ig_cap = build_instagram_caption(
                game_id, target_name, matchday_context=effective_ctx, lang="es"
            )
            tt_cap = build_tiktok_caption(
                game_id, target_name, matchday_context=effective_ctx, lang="es"
            )

            self.assertLessEqual(
                len(yt_title),
                100,
                f"YouTube ES title exceeded 100 chars on {date_key}: {yt_title}",
            )
            self.assertTrue(
                yt_title.startswith(f"{hook_es} ") or yt_title.startswith("⚔️ JORNADA: "),
                f"YouTube ES title leaked/missed localized hook on {date_key}: {yt_title}",
            )
            self.assertNotIn(hook_en, yt_title, f"YouTube ES title leaked EN hook on {date_key}")
            self.assertTrue(
                ig_cap.startswith(f"{hook_es}\n"),
                f"Instagram ES caption leaked/missed hook_es on {date_key}: {ig_cap.splitlines()[0]}",
            )
            self.assertNotIn(hook_en, ig_cap, f"Instagram ES caption leaked EN hook on {date_key}")
            self.assertTrue(
                tt_cap.startswith(f"{hook_es}\n"),
                f"TikTok ES caption leaked/missed hook_es on {date_key}: {tt_cap.splitlines()[0]}",
            )
            self.assertNotIn(hook_en, tt_cap, f"TikTok ES caption leaked EN hook on {date_key}")

    def test_latam_espn_slugs_canonicalization_inclusion_derbies_and_graceful_degradation(self):
        """Verify ESPN LatAm slugs, canonical club normalization, Libertadores inclusion, derbies, and graceful degradation."""
        expected_latam = {
            "BSA": ("bra.1", "Brasileirão"),
            "LIB": ("conmebol.libertadores", "Copa Libertadores"),
            "ARG": ("arg.1", "Argentine Primera División"),
        }
        for code, (slug, comp_name) in expected_latam.items():
            self.assertEqual(sync_fixtures_calendar.ESPN_COMPETITION_SLUGS.get(code), slug)
            self.assertIn(code, sync_fixtures_calendar.ESPN_ONLY_COMPETITIONS)
            self.assertEqual(sync_fixtures_calendar.COMP_NAMES.get(code), comp_name)
            self.assertNotIn(code, sync_fixtures_calendar.REQUIRED_COMPETITIONS)

        canonical_clubs = sync_fixtures_calendar._get_canonical_club_names()
        for club in sync_fixtures_calendar.SOUTH_AMERICAN_TOP_TEAMS:
            self.assertIn(club, canonical_clubs, f"SA TOP_TEAMS club not in all_clubs.json: {club}")
            self.assertIn(club, sync_fixtures_calendar.TOP_TEAMS)

        # Canonicalization of ESPN LatAm display names & ASCII variants
        for raw, expected in (
            ("Atletico Mineiro", "Atlético-MG"),
            ("Atlético Mineiro", "Atlético-MG"),
            ("Sao Paulo", "São Paulo"),
            ("Gremio", "Grêmio"),
            ("Vasco da Gama", "Vasco Da Gama"),
            ("Liga de Quito", "LDU Quito"),
            ("Melgar", "FBC Melgar"),
        ):
            self.assertEqual(sync_fixtures_calendar.normalize_club_name(raw), expected)

        # Copa Libertadores disambiguates Liverpool (Uruguay) -> Liverpool Montevideo
        lib_liv = sync_fixtures_calendar._normalize_espn_event(
            {
                "id": "lib-1",
                "date": "2027-02-18T00:30Z",
                "status": {"type": {"name": "STATUS_SCHEDULED"}},
                "competitions": [
                    {
                        "competitors": [
                            {"homeAway": "home", "team": {"displayName": "Liverpool"}},
                            {"homeAway": "away", "team": {"displayName": "Peñarol"}},
                        ]
                    }
                ],
            },
            comp="LIB",
        )
        self.assertEqual(lib_liv["homeTeam"]["name"], "Liverpool Montevideo")
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "LIB", "Liverpool Montevideo", "Peñarol", canonical_clubs=canonical_clubs
            )
        )

        # Single-giant and two-giant inclusion for Copa Libertadores (LIB)
        self.assertTrue(
            sync_fixtures_calendar.should_include_fixture(
                "LIB", "Flamengo", "Peñarol", canonical_clubs=canonical_clubs
            )
        )
        self.assertTrue(
            sync_fixtures_calendar.should_include_fixture(
                "LIB", "Flamengo", "River Plate", canonical_clubs=canonical_clubs
            )
        )
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "LIB", "Flamengo", "Unknown Club FC", canonical_clubs=canonical_clubs
            )
        )

        # Two-giant inclusion for Brasileirão (BSA) and Argentine Primera (ARG)
        self.assertTrue(
            sync_fixtures_calendar.should_include_fixture(
                "BSA", "Flamengo", "Palmeiras", canonical_clubs=canonical_clubs
            )
        )
        self.assertFalse(
            sync_fixtures_calendar.should_include_fixture(
                "BSA", "Flamengo", "Mirassol", canonical_clubs=canonical_clubs
            )
        )
        self.assertTrue(
            sync_fixtures_calendar.should_include_fixture(
                "ARG", "River Plate", "Boca Juniors", canonical_clubs=canonical_clubs
            )
        )

        # South American derby metadata & distinct Spanish hooks
        sc_clash, sc_hook, sc_tags = sync_fixtures_calendar.get_derby_metadata(
            "River Plate", "Boca Juniors", "Argentine Primera División"
        )
        self.assertEqual(sc_clash, "Superclásico")
        self.assertIn("#Superclasico", sc_tags)
        self.assertEqual(
            sync_fixtures_calendar.generate_hook_es(
                sc_hook, clash_name=sc_clash, competition="Argentine Primera División"
            ),
            "⚔️ ¡ESPECIAL DEL SUPERCLÁSICO!",
        )

        ff_clash, ff_hook, ff_tags = sync_fixtures_calendar.get_derby_metadata(
            "Flamengo", "Fluminense", "Brasileirão"
        )
        self.assertEqual(ff_clash, "Fla-Flu")
        self.assertIn("#FlaFlu", ff_tags)
        self.assertEqual(
            sync_fixtures_calendar.generate_hook_es(
                ff_hook, clash_name=ff_clash, competition="Brasileirão"
            ),
            "⚔️ ¡ESPECIAL DEL CLÁSICO FLA-FLU!",
        )

        # Graceful degradation under strict_sync=True when optional LatAm feeds fail
        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            seeded = {
                comp: {
                    "matches": [
                        {
                            "utcDate": "2027-02-07T15:00:00Z",
                            "status": "SCHEDULED",
                            "homeTeam": {"name": "Arsenal"},
                            "awayTeam": {"name": "Chelsea"},
                        }
                    ],
                    "fetched_at": "2099-01-01T00:00:00Z",
                }
                for comp in (
                    *sync_fixtures_calendar.REQUIRED_COMPETITIONS,
                    *sync_fixtures_calendar.DOMESTIC_CUP_COMPETITIONS,
                )
            }
            with open(raw_cache, "w", encoding="utf-8") as f:
                json.dump(seeded, f)

            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_espn_competition_matches",
                    return_value=None,
                ),
            ):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key=None, raw_cache_path=raw_cache, strict_sync=True
                )

            ok, errs = sync_fixtures_calendar.validate_raw_api_cache(raw_cache)
            self.assertTrue(ok, f"Expected strict raw cache validation to pass, got: {errs}")

    def test_2027_international_tournaments_collision_scoping_and_h2_coverage(self):
        """Verify 2027 tournament registration, collision scoping, and H2 2027 matchday coverage."""
        from scripts import contextual_puzzle_scheduler as cps

        # International competition labels registered in both sync and scheduler
        for label, sched_canon in (
            ("AFC Asian Cup", "afc asian cup"),
            ("CONCACAF Gold Cup", "concacaf gold cup"),
            ("AFCON", "afcon"),
            ("UEFA Nations League", "nations league"),
        ):
            self.assertIn(label, sync_fixtures_calendar.INTERNATIONAL_COMPETITIONS)
            self.assertEqual(cps.canonicalize_competition_name(label), sched_canon)
            self.assertIn(sched_canon, cps.INTERNATIONAL_COMPETITIONS)

        # Continental tournaments (e.g. AFC Asian Cup, AFCON) do NOT fail when out-of-confederation
        # domestic club leagues play on the same date, whereas FIFA-window UEFA Nations League MUST fail
        # when colliding with a European league fixture.
        continental_with_club = [
            {
                "date": "2027-01-12",
                "clash_name": "Japan vs South Korea",
                "competition": "AFC Asian Cup",
                "home_club": "Japan",
                "away_club": "South Korea",
            },
            {
                "date": "2027-01-12",
                "clash_name": "Arsenal vs Chelsea",
                "competition": "Premier League",
                "home_club": "Arsenal",
                "away_club": "Chelsea",
            },
        ]
        self.assertTrue(
            sync_fixtures_calendar.validate_fixtures(continental_with_club, raw_cache_path=None)
        )

        fifa_window_with_euro_club = [
            {
                "date": "2027-06-11",
                "clash_name": "Spain vs England",
                "competition": "International",
                "home_club": "Spain",
                "away_club": "England",
            },
            {
                "date": "2027-06-11",
                "clash_name": "Real Madrid vs Barcelona",
                "competition": "La Liga",
                "home_club": "Real Madrid",
                "away_club": "Barcelona",
            },
        ]
        self.assertFalse(
            sync_fixtures_calendar.validate_fixtures(
                fifa_window_with_euro_club, raw_cache_path=None
            )
        )

        # Committed fixtures_calendar.json meets H2 2027 coverage targets (>= 50 distinct matchdays
        # and non-zero club fixtures in every month June through December 2027)
        cal = sync_fixtures_calendar.load_fixtures()
        h2 = [e for e in cal if "2027-06-06" <= e["date"] <= "2027-12-27"]
        h2_dates = {e["date"] for e in h2}
        self.assertGreaterEqual(
            len(h2_dates),
            50,
            f"Expected >= 50 distinct matchdays in H2 2027, got {len(h2_dates)}",
        )
        h2_comps = {e["competition"] for e in h2}
        for expected_comp in (
            "Brasileirão",
            "Copa Libertadores",
            "CONCACAF Gold Cup",
            "AFCON",
            "UEFA Nations League",
        ):
            self.assertIn(expected_comp, h2_comps, f"Missing {expected_comp} in H2 2027 calendar")
        self.assertTrue(
            any(e["competition"] == "AFC Asian Cup" for e in cal),
            "Missing 2027 AFC Asian Cup entries in committed calendar",
        )
        for month in ("2027-06", "2027-07", "2027-08", "2027-09", "2027-10", "2027-11", "2027-12"):
            month_clubs = [
                e
                for e in h2
                if e["date"].startswith(month)
                and e["competition"] not in sync_fixtures_calendar.INTERNATIONAL_COMPETITIONS
                and not e.get("milestone")
            ]
            self.assertGreater(
                len(month_clubs), 0, f"Expected non-zero club fixtures in {month}, got 0"
            )

    def test_espn_parallel_fetch_overlap_bounded_concurrency_and_determinism(self):
        """Verify parallel ESPN year/competition fetches overlap, respect ESPN_FETCH_MAX_WORKERS, preserve deterministic output, and overlap with Football-Data pacing."""
        real_sleep = time.sleep
        fake_now = datetime.datetime(2027, 4, 15, 12, 0, tzinfo=datetime.UTC)

        class _FakeResp:
            def __init__(self, data):
                self._bytes = json.dumps(data).encode("utf-8")

            def read(self):
                return self._bytes

            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

        def _make_event(event_id, date_str, home, away):
            return {
                "id": event_id,
                "date": date_str,
                "competitions": [
                    {
                        "competitors": [
                            {"homeAway": "home", "team": {"displayName": home}},
                            {"homeAway": "away", "team": {"displayName": away}},
                        ]
                    }
                ],
            }

        # 1. Per-year fetches inside _fetch_espn_competition_matches must execute concurrently
        #    (barrier of 3 fails with BrokenBarrierError if reverted to serial execution) and
        #    produce exact deduplicated, sorted matches.
        year_barrier = threading.Barrier(3, timeout=3.0)

        def fake_year_urlopen(req, timeout=15):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            year_barrier.wait()
            if "dates=2026&" in url:
                payload = {
                    "events": [
                        _make_event("dup-1", "2026-10-10T15:00Z", "Arsenal", "Chelsea"),
                        _make_event("ev-b", "2026-09-01T15:00Z", "Liverpool", "Arsenal"),
                    ]
                }
            elif "dates=2027&" in url:
                payload = {
                    "events": [
                        _make_event("dup-1", "2026-10-10T15:00Z", "Arsenal", "Chelsea"),
                        _make_event("ev-c", "2027-08-20T15:00Z", "Chelsea", "Liverpool"),
                    ]
                }
            else:
                payload = {
                    "events": [
                        _make_event("ev-d", "2028-01-15T15:00Z", "Arsenal", "Liverpool"),
                    ]
                }
            return _FakeResp(payload)

        with mock.patch("urllib.request.urlopen", side_effect=fake_year_urlopen):
            res = sync_fixtures_calendar._fetch_espn_competition_matches(
                "PL", now_utc=fake_now, forward_horizon_days=365
            )
        self.assertIsNotNone(res)
        self.assertEqual(res["source"], "espn")
        self.assertEqual(
            [(m["utcDate"], m["homeTeam"]["name"], m["awayTeam"]["name"]) for m in res["matches"]],
            [
                ("2026-09-01T15:00:00Z", "Liverpool", "Arsenal"),
                ("2026-10-10T15:00:00Z", "Arsenal", "Chelsea"),
                ("2027-08-20T15:00:00Z", "Chelsea", "Liverpool"),
                ("2028-01-15T15:00:00Z", "Arsenal", "Liverpool"),
            ],
        )

        # 2. If a required year (season_start_year or season_start_year + 1) fails while sibling
        #    years succeed, _fetch_espn_competition_matches returns None so cache stays intact.
        def fake_required_year_failure(req, timeout=15):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            if "dates=2027&" in url:
                raise RuntimeError("HTTP 500 required year failure")
            return _FakeResp(
                {"events": [_make_event("ev-ok", "2026-09-01T15:00Z", "Arsenal", "Chelsea")]}
            )

        with (
            mock.patch("urllib.request.urlopen", side_effect=fake_required_year_failure),
            mock.patch("time.sleep"),
        ):
            failed_res = sync_fixtures_calendar._fetch_espn_competition_matches(
                "PL", now_utc=fake_now, forward_horizon_days=365, max_attempts=1
            )
        self.assertIsNone(failed_res)

        # 3. Full 16-competition zero-key refresh executes ESPN fetches concurrently while capping
        #    active in-flight ESPN requests at ESPN_FETCH_MAX_WORKERS.
        lock = threading.Lock()
        in_flight = 0
        max_in_flight = 0

        def fake_bounded_urlopen(req, timeout=15):
            nonlocal in_flight, max_in_flight
            with lock:
                in_flight += 1
                if in_flight > max_in_flight:
                    max_in_flight = in_flight
            try:
                real_sleep(0.02)
                return _FakeResp(
                    {
                        "events": [
                            _make_event("ev-1", "2026-10-15T15:00Z", "Arsenal", "Chelsea"),
                        ]
                    }
                )
            finally:
                with lock:
                    in_flight -= 1

        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch("urllib.request.urlopen", side_effect=fake_bounded_urlopen),
                mock.patch.dict(os.environ, {}, clear=False),
            ):
                os.environ.pop("FOOTBALL_DATA_API_KEY", None)
                sync_fixtures_calendar.sync_football_data_api(
                    api_key=None, raw_cache_path=raw_cache, refresh=True
                )
            self.assertGreater(
                max_in_flight,
                1,
                "Expected concurrent ESPN requests across competitions/years",
            )
            self.assertLessEqual(
                max_in_flight,
                sync_fixtures_calendar.ESPN_FETCH_MAX_WORKERS,
                f"Active in-flight ESPN requests ({max_in_flight}) exceeded ESPN_FETCH_MAX_WORKERS "
                f"({sync_fixtures_calendar.ESPN_FETCH_MAX_WORKERS})",
            )

        # 4. With an API key configured, ESPN-only competitions start concurrently while
        #    Football-Data pacing is still running, and no trailing 6.5s sleep occurs.
        espn_started = threading.Event()
        fd_saw_espn_overlap = False
        sample_match = {
            "utcDate": "2026-10-15T15:00:00Z",
            "status": "SCHEDULED",
            "homeTeam": {"name": "Arsenal"},
            "awayTeam": {"name": "Chelsea"},
        }

        def fake_espn_overlap(comp, now_utc=None):
            espn_started.set()
            real_sleep(0.01)
            return {
                "competition": {"code": comp},
                "source": "espn",
                "matches": [dict(sample_match)],
            }

        def fake_fd_overlap(comp, headers):
            nonlocal fd_saw_espn_overlap
            if espn_started.wait(timeout=3.0):
                fd_saw_espn_overlap = True
            return {"matches": [dict(sample_match)]}

        with tempfile.TemporaryDirectory() as tmpdir:
            raw_cache = os.path.join(tmpdir, "football_data_raw.json")
            out_cal = os.path.join(tmpdir, "fixtures_calendar.json")
            with (
                mock.patch.object(sync_fixtures_calendar, "FIXTURES_FILE", out_cal),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_competition_matches",
                    side_effect=fake_fd_overlap,
                ),
                mock.patch.object(
                    sync_fixtures_calendar,
                    "_fetch_espn_competition_matches",
                    side_effect=fake_espn_overlap,
                ),
                mock.patch("time.sleep") as mock_sleep,
            ):
                sync_fixtures_calendar.sync_football_data_api(
                    api_key="test-key", raw_cache_path=raw_cache, refresh=True
                )
            self.assertTrue(
                fd_saw_espn_overlap,
                "Expected ESPN-only fetches to overlap with Football-Data pacing",
            )
            self.assertEqual(mock_sleep.call_count, 5)
            self.assertTrue(all(c[0][0] == 6.5 for c in mock_sleep.call_args_list))


if __name__ == "__main__":
    unittest.main()

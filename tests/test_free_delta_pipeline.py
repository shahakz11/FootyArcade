"""Unit tests for the $0 free football data incremental delta pipeline."""

from __future__ import annotations

import ast
import json
import os
import sys
import tempfile
import unittest
from unittest import mock

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from more_or_less_generator import is_valid_portrait_url  # noqa: E402
from scripts import dataset_source_loader as dsl  # noqa: E402
from scripts import player_image_manager as pim  # noqa: E402
from scripts import sync_entity_crosswalk as cw  # noqa: E402
from scripts import sync_free_delta_sources as ds  # noqa: E402
from scripts.verify_daily_puzzles import PuzzleVerifier  # noqa: E402


class TestFreeDeltaArtifacts(unittest.TestCase):
    """Validate committed data/delta/*.json artifacts and zero Transfermarkt hotlinks."""

    def test_delta_files_exist_with_as_of_date(self) -> None:
        for fname in (
            "club_stints_delta.json",
            "portraits_delta.json",
            "squads_delta.json",
            "scorers_delta.json",
        ):
            path = os.path.join(PROJECT_ROOT, "data", "delta", fname)
            self.assertTrue(os.path.exists(path), f"Missing delta artifact: {path}")
            with open(path, encoding="utf-8") as fh:
                payload = json.load(fh)
            self.assertTrue(payload.get("as_of_date"), f"Missing as_of_date in {fname}")
            self.assertEqual(payload.get("version"), 1)

    def test_portraits_delta_uses_wikimedia_commons_and_no_transfermarkt(self) -> None:
        portraits = dsl.load_delta_portraits()
        self.assertGreater(len(portraits), 1000)
        for pid, rec in portraits.items():
            url = str(rec.get("image_url") or "")
            self.assertNotIn("transfermarkt.technology", url.lower(), f"Hotlink found for {pid}")
            self.assertTrue(
                url.startswith("https://commons.wikimedia.org/wiki/Special:FilePath/"),
                f"Unexpected portrait URL for {pid}: {url}",
            )

    def test_club_stints_delta_active_on_or_after_cutoff(self) -> None:
        path = os.path.join(PROJECT_ROOT, "data", "delta", "club_stints_delta.json")
        with open(path, encoding="utf-8") as fh:
            payload = json.load(fh)
        cutoff = payload.get("cutoff_date", "2026-07-01")
        stints = payload.get("stints") or []
        self.assertGreater(len(stints), 0)
        for stint in stints:
            start_date = str(stint.get("start_date") or "")
            end_date = stint.get("end_date")
            self.assertTrue(
                start_date >= cutoff or end_date is None or str(end_date) >= cutoff,
                f"Stint ended before cutoff {cutoff}: {stint}",
            )
            self.assertIsNotNone(stint.get("player_id"))
            self.assertTrue(
                stint.get("club_id") is not None or bool(stint.get("club_name")),
                f"Stint missing both club_id and club_name: {stint}",
            )

    def test_attribution_present_in_all_required_pages(self) -> None:
        required_phrase = "Football data provided by the Football-Data.org API"
        for rel_path in ("index.html", "about.html", "es/index.html", "es/about.html"):
            full_path = os.path.join(PROJECT_ROOT, rel_path)
            with open(full_path, encoding="utf-8") as fh:
                html = fh.read()
            self.assertIn(
                required_phrase,
                html,
                f"Missing required Football-Data.org attribution in {rel_path}",
            )


class TestRateLimitedFootballDataClient(unittest.TestCase):
    """Verify >=6.5s spacing and zero-key behavior for football-data.org Free Tier."""

    def test_enforces_minimum_interval_between_requests(self) -> None:
        clock = [100.0]
        sleeps: list[float] = []

        def fake_monotonic() -> float:
            return clock[0]

        def fake_sleep(seconds: float) -> None:
            sleeps.append(seconds)
            clock[0] += seconds

        class DummyResp:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self) -> bytes:
                return b'{"ok": true}'

        client = ds.RateLimitedFootballDataClient(
            api_key="test-key",
            min_interval_seconds=6.5,
            sleep_fn=fake_sleep,
            monotonic_fn=fake_monotonic,
            urlopen_fn=lambda req, timeout=30: DummyResp(),
        )
        self.assertEqual(client.get_json("/competitions/PL/teams"), {"ok": True})
        self.assertEqual(sleeps, [])
        clock[0] += 1.0
        self.assertEqual(client.get_json("/competitions/PL/scorers"), {"ok": True})
        self.assertEqual(len(sleeps), 1)
        self.assertAlmostEqual(sleeps[0], 5.5, places=2)

    def test_normalizes_squads_and_scorers_with_crosswalk(self) -> None:
        players = [
            {
                "player_id": 418560,
                "Name": "Erling Haaland",
                "date_of_birth": "2000-07-21",
                "Nationality": "Norway",
                "Position": "Attack",
            }
        ]
        clubs = [{"club_id": 281, "name": "Manchester City"}]
        p_idx = cw.build_player_lookup_indices(players)
        c_idx = cw.build_club_lookup_indices(clubs)
        fd_map = {65: "281"}

        squads_payload = {
            "season": {"startDate": "2026-08-15", "endDate": "2027-05-23"},
            "teams": [
                {
                    "id": 65,
                    "name": "Manchester City FC",
                    "squad": [
                        {
                            "id": 38101,
                            "name": "Erling Haaland",
                            "dateOfBirth": "2000-07-21",
                            "nationality": "Norway",
                            "position": "Centre-Forward",
                        }
                    ],
                }
            ],
        }
        norm_squads = ds.normalize_football_data_squads(
            "PL",
            squads_payload,
            club_indices=c_idx,
            player_indices=p_idx,
            fd_club_id_to_canonical=fd_map,
        )
        self.assertEqual(len(norm_squads["teams"]), 1)
        self.assertEqual(norm_squads["teams"][0]["club_id"], 281)
        self.assertEqual(norm_squads["teams"][0]["squad"][0]["player_id"], 418560)

        scorers_payload = {
            "season": {"startDate": "2026-08-15", "endDate": "2027-05-23"},
            "scorers": [
                {
                    "player": {
                        "id": 38101,
                        "name": "Erling Haaland",
                        "dateOfBirth": "2000-07-21",
                        "nationality": "Norway",
                    },
                    "team": {"id": 65, "name": "Manchester City FC"},
                    "goals": 27,
                    "assists": 6,
                    "penalties": 4,
                    "playedMatches": 30,
                }
            ],
        }
        norm_scorers = ds.normalize_football_data_scorers(
            "PL",
            scorers_payload,
            club_indices=c_idx,
            player_indices=p_idx,
            fd_club_id_to_canonical=fd_map,
        )
        self.assertEqual(len(norm_scorers["scorers"]), 1)
        self.assertEqual(norm_scorers["scorers"][0]["player_id"], 418560)
        self.assertEqual(norm_scorers["scorers"][0]["goals"], 27)


class TestDatasetSourceLoaderAndPortraits(unittest.TestCase):
    """Ensure no runtime kagglehub download and Wikimedia portrait priority."""

    def test_dataset_source_loader_never_imports_or_calls_kagglehub(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            with (
                mock.patch.dict(sys.modules, {"kagglehub": None}),
                mock.patch.dict(os.environ, {}, clear=False),
            ):
                os.environ.pop("PLAYMAKER_PLAYER_SCORES_DIR", None)
                resolved = dsl.resolve_player_scores_archive_dir(home=tmpdir)
            self.assertTrue(
                resolved is None or str(resolved).endswith(os.path.join("versions", "679")),
                f"Unexpected resolution result: {resolved}",
            )

    def test_build_scripts_have_zero_kagglehub_dataset_download_calls(self) -> None:
        builder_files = [
            "scripts/dataset_source_loader.py",
            "scripts/kaggle_cache.py",
            "scripts/player_scores_utils.py",
            "scripts/player_stats_aggregator.py",
            "build_transfer_datasets.py",
            "build_linem_up_datasets.py",
            "build_passport_fc_datasets.py",
            "build_played_with_datasets.py",
            "build_player_chain_datasets.py",
            "build_anyone_but_datasets.py",
            "build_this_and_that_datasets.py",
            "build_teammates_datasets.py",
        ]
        for rel_path in builder_files:
            with open(os.path.join(PROJECT_ROOT, rel_path), encoding="utf-8") as fh:
                tree = ast.parse(fh.read(), filename=rel_path)
            for node in ast.walk(tree):
                if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                    self.assertNotEqual(
                        node.func.attr,
                        "dataset_download",
                        f"Runtime dataset_download() call still present in {rel_path}",
                    )

    def test_player_image_manager_rejects_transfermarkt_and_accepts_wikimedia(self) -> None:
        tm_url = "https://img.a.transfermarkt.technology/portrait/header/28003-1710080339.jpg"
        wm_url = "https://commons.wikimedia.org/wiki/Special:FilePath/Lionel-Messi-Argentina-2022-FIFA-World-Cup.jpg?width=400"
        self.assertTrue(pim.is_transfermarkt_hotlink(tm_url))
        self.assertFalse(pim.is_transfermarkt_hotlink(wm_url))
        self.assertFalse(is_valid_portrait_url(tm_url))
        self.assertTrue(is_valid_portrait_url(wm_url))

    def test_verifier_audit_free_delta_pipeline_detects_violations(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            data_dir = os.path.join(tmpdir, "data")
            delta_dir = os.path.join(data_dir, "delta")
            os.makedirs(delta_dir, exist_ok=True)
            with open(os.path.join(data_dir, "entity_crosswalk.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "version": 1,
                        "generated_at": "2027-01-01T00:00:00Z",
                        "coverage": {
                            "top5_clubs_pct": 80.0,
                            "prominent_players_pct": 99.0,
                        },
                        "unresolved_homonyms": [{"name": "Collision FC"}],
                        "clubs": {},
                        "players": {},
                    },
                    fh,
                )
            with open(os.path.join(delta_dir, "portraits_delta.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "version": 1,
                        "as_of_date": "2027-01-01",
                        "portraits": {
                            "1": {
                                "image_url": "https://img.a.transfermarkt.technology/portrait/header/1.jpg"
                            }
                        },
                    },
                    fh,
                )
            verifier = PuzzleVerifier(dry_run=True)
            count = verifier.audit_free_delta_pipeline(root_dir=tmpdir)
            self.assertGreaterEqual(count, 3)
            messages = [iss["message"] for iss in verifier.issues]
            self.assertTrue(any("unresolved homonym" in m for m in messages))
            self.assertTrue(any("top5_clubs_pct" in m for m in messages))
            self.assertTrue(any("Transfermarkt hotlink" in m for m in messages))


class TestClubCanonicalizationAndAdditiveOverlays(unittest.TestCase):
    """Test club stint canonicalization, filtering, crosswalk joins, portraits, and Tier 1 guards."""

    def test_committed_club_stints_delta_is_100_percent_canonical_and_filtered(self) -> None:
        with open(os.path.join(PROJECT_ROOT, "all_clubs.json"), encoding="utf-8") as fh:
            all_clubs = json.load(fh)
        canonical_names = {c["name"] for c in all_clubs if isinstance(c, dict) and c.get("name")}

        with open(
            os.path.join(PROJECT_ROOT, "data", "delta", "club_stints_delta.json"),
            encoding="utf-8",
        ) as fh:
            stints = json.load(fh).get("stints") or []

        self.assertGreater(len(stints), 0)
        for stint in stints:
            self.assertIsNotNone(stint.get("club_id"), f"club_id is null: {stint}")
            cname = str(stint.get("club_name") or "")
            self.assertIn(cname, canonical_names, f"Uncanonicalized club_name: {stint}")
            self.assertFalse(
                ds.is_excluded_club_stint_name(cname),
                f"Excluded national/youth/women's team leaked: {stint}",
            )
            self.assertGreater(int(stint.get("appearances") or 0), 0, f"Zero/null apps: {stint}")

    def test_canonicalize_and_filter_club_stints_excludes_invalid_and_keeps_corroborated(
        self,
    ) -> None:
        all_clubs = [
            {"club_id": 31, "name": "Liverpool", "aliases": ["Liverpool F.C."]},
            {"club_id": 46, "name": "Inter", "aliases": ["Inter Milan"]},
            {"club_id": 289, "name": "Sunderland AFC", "aliases": ["Sunderland A.F.C."]},
        ]
        crosswalk = {
            "clubs": {
                "31": {"wikidata_qid": "Q1130849", "name": "Liverpool"},
                "46": {"wikidata_qid": "Q631", "name": "Inter"},
                "289": {"wikidata_qid": "Q18739", "name": "Sunderland AFC"},
            }
        }
        squads = {
            "SA": {
                "teams": [
                    {
                        "club_id": 46,
                        "name": "Inter",
                        "squad": [
                            {
                                "player_id": 50001,
                                "name": "Curtis Jones",
                                "resolution_status": "matched",
                            }
                        ],
                    }
                ]
            }
        }
        raw_stints = [
            # Valid stint resolved by club_id (raw Wikidata label -> canonical all_clubs.json name)
            {
                "player_id": 100986,
                "club_id": 289,
                "club_wikidata_qid": "Q18739",
                "club_name": "Sunderland A.F.C.",
                "start_date": "2026-07-01",
                "end_date": None,
                "appearances": 6,
                "goals": 0,
            },
            # Zero-appearance stint CORROBORATED by active squad -> KEPT & canonicalized via QID
            {
                "player_id": 50001,
                "club_id": None,
                "club_wikidata_qid": "Q631",
                "club_name": "Inter Milan",
                "start_date": "2026-08-01",
                "end_date": None,
                "appearances": 0,
                "goals": 0,
            },
            # Uncorroborated zero-appearance stint -> EXCLUDED
            {
                "player_id": 99999,
                "club_id": 31,
                "club_wikidata_qid": "Q1130849",
                "club_name": "Liverpool F.C.",
                "start_date": "2026-07-01",
                "end_date": None,
                "appearances": 0,
                "goals": 0,
            },
            # National team -> EXCLUDED
            {
                "player_id": 100986,
                "club_id": 3375,
                "club_wikidata_qid": "Q42267",
                "club_name": "Spain men's national football team",
                "start_date": "2026-07-01",
                "end_date": None,
                "appearances": 12,
                "goals": 2,
            },
            # Youth / reserve team -> EXCLUDED
            {
                "player_id": 100986,
                "club_id": 8733,
                "club_wikidata_qid": "Q2311865",
                "club_name": "RC Celta Fortuna",
                "start_date": "2026-07-01",
                "end_date": None,
                "appearances": 10,
                "goals": 1,
            },
            # Unresolved club_id: null -> EXCLUDED
            {
                "player_id": 44017,
                "club_id": None,
                "club_wikidata_qid": "Q60318566",
                "club_name": "Unknown FC",
                "start_date": "2026-07-01",
                "end_date": None,
                "appearances": 10,
                "goals": 0,
            },
        ]

        cleaned = ds.canonicalize_and_filter_club_stints(
            raw_stints,
            all_clubs=all_clubs,
            crosswalk=crosswalk,
            alias_config={},
            squads_by_comp=squads,
        )
        self.assertEqual(len(cleaned), 2)
        by_pid = {s["player_id"]: s for s in cleaned}
        self.assertEqual(by_pid[100986]["club_name"], "Sunderland AFC")
        self.assertEqual(by_pid[100986]["club_id"], 289)
        self.assertEqual(by_pid[50001]["club_name"], "Inter")
        self.assertEqual(by_pid[50001]["club_id"], 46)

    def test_get_post_cutoff_clubs_by_player_returns_canonical_ids_and_names(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            delta_dir = os.path.join(tmpdir, "data", "delta")
            os.makedirs(delta_dir, exist_ok=True)
            with open(os.path.join(tmpdir, "all_clubs.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    [
                        {"club_id": 46, "name": "Inter"},
                        {"club_id": 281, "name": "Manchester City"},
                    ],
                    fh,
                )
            with open(
                os.path.join(tmpdir, "data", "entity_crosswalk.json"), "w", encoding="utf-8"
            ) as fh:
                json.dump(
                    {
                        "version": 1,
                        "clubs": {
                            "46": {"wikidata_qid": "Q631", "name": "Inter"},
                            "281": {
                                "wikidata_qid": "Q50602",
                                "football_data_id": 65,
                                "name": "Manchester City",
                            },
                        },
                        "players": {
                            "418560": {"wikidata_qid": "Q47169766", "name": "Erling Haaland"},
                            "50001": {"wikidata_qid": "Q55081234", "name": "Curtis Jones"},
                        },
                    },
                    fh,
                )
            with open(
                os.path.join(delta_dir, "club_stints_delta.json"), "w", encoding="utf-8"
            ) as fh:
                json.dump(
                    {
                        "version": 1,
                        "as_of_date": "2027-01-01",
                        "stints": [
                            {
                                "player_id": 50001,
                                "club_id": None,
                                "club_wikidata_qid": "Q631",
                                "club_name": "Inter Milan",
                                "appearances": 5,
                            },
                            {
                                "player_id": 50001,
                                "club_id": 3375,
                                "club_name": "Spain men's national football team",
                                "appearances": 10,
                            },
                        ],
                    },
                    fh,
                )
            with open(os.path.join(delta_dir, "squads_delta.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "version": 1,
                        "as_of_date": "2027-01-01",
                        "competitions": {
                            "PL": {
                                "teams": [
                                    {
                                        "club_id": None,
                                        "football_data_team_id": 65,
                                        "name": "Manchester City FC",
                                        "squad": [
                                            {
                                                "player_id": 418560,
                                                "resolution_status": "matched",
                                            }
                                        ],
                                    }
                                ]
                            }
                        },
                    },
                    fh,
                )

            result = dsl.get_post_cutoff_clubs_by_player(root_dir=tmpdir)
            self.assertEqual(
                result, {"50001": {"46": "Inter"}, "418560": {"281": "Manchester City"}}
            )

    def test_teammates_portrait_resolution_and_zero_transfermarkt_hotlinks_committed(self) -> None:
        import glob
        import build_teammates_datasets as btd

        portraits = {
            "28003": {
                "image_url": "https://commons.wikimedia.org/wiki/Special:FilePath/Messi.jpg?width=300"
            }
        }
        self.assertEqual(
            btd.resolve_teammate_portrait_url(28003, portraits),
            "https://commons.wikimedia.org/wiki/Special:FilePath/Messi.jpg?width=300",
        )
        self.assertEqual(
            btd.resolve_teammate_portrait_url(999999999, portraits),
            btd.LOCAL_FALLBACK_PORTRAIT_URL,
        )
        self.assertFalse(
            btd.is_valid_image_url(
                "https://img.a.transfermarkt.technology/portrait/header/28003.jpg"
            )
        )
        self.assertTrue(btd.is_valid_image_url(btd.LOCAL_FALLBACK_PORTRAIT_URL))

        # Committed daily_teammates_games.csv and all Teammates league packs have 0 Transfermarkt URLs
        with open(os.path.join(PROJECT_ROOT, "daily_teammates_games.csv"), encoding="utf-8") as fh:
            self.assertNotIn("transfermarkt.technology", fh.read().lower())

        lp_files = sorted(
            glob.glob(
                os.path.join(PROJECT_ROOT, "games", "league-packs", "*", "teammates", "*.json")
            )
        )
        self.assertGreaterEqual(len(lp_files), 66)
        for lp_path in lp_files:
            with open(lp_path, encoding="utf-8") as fh:
                self.assertNotIn(
                    "transfermarkt.technology",
                    fh.read().lower(),
                    f"Prohibited Transfermarkt hotlink found in {lp_path}",
                )

    def test_verifier_rejects_teammates_hotlinks_uncanonicalized_stints_and_empty_deltas(
        self,
    ) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            delta_dir = os.path.join(tmpdir, "data", "delta")
            lp_dir = os.path.join(tmpdir, "games", "league-packs", "premier-league", "teammates")
            os.makedirs(delta_dir, exist_ok=True)
            os.makedirs(lp_dir, exist_ok=True)

            with open(os.path.join(tmpdir, "all_clubs.json"), "w", encoding="utf-8") as fh:
                json.dump([{"club_id": 31, "name": "Liverpool"}], fh)
            with open(
                os.path.join(delta_dir, "club_stints_delta.json"), "w", encoding="utf-8"
            ) as fh:
                json.dump(
                    {
                        "version": 1,
                        "as_of_date": "2027-01-01",
                        "stints": [
                            {
                                "player_id": 1,
                                "club_id": 31,
                                "club_name": "Liverpool F.C.",
                                "appearances": 5,
                            },
                            {
                                "player_id": 2,
                                "club_id": None,
                                "club_name": "Spain men's national football team",
                                "appearances": 10,
                            },
                        ],
                    },
                    fh,
                )
            with open(os.path.join(delta_dir, "squads_delta.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "version": 1,
                        "as_of_date": "2027-01-01",
                        "mode": "zero_key_cached",
                        "competitions": {"PL": {"teams": []}},
                    },
                    fh,
                )
            with open(os.path.join(delta_dir, "scorers_delta.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "version": 1,
                        "as_of_date": "2027-01-01",
                        "mode": "live_free_tier",
                        "competitions": {"PL": {"scorers": []}},
                    },
                    fh,
                )
            with open(
                os.path.join(tmpdir, "daily_teammates_games.csv"), "w", encoding="utf-8"
            ) as fh:
                fh.write(
                    "game_day,player_id,name,image_url\n"
                    "1,10,Player,https://img.a.transfermarkt.technology/portrait/header/10.jpg\n"
                )
            with open(os.path.join(lp_dir, "c0.json"), "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "puzzles": [
                            {
                                "data": {
                                    "main_player": {
                                        "image_url": "https://img.a.transfermarkt.technology/portrait/header/10.jpg"
                                    }
                                }
                            }
                        ]
                    },
                    fh,
                )

            verifier = PuzzleVerifier(dry_run=True)
            verifier.audit_free_delta_pipeline(root_dir=tmpdir)
            errors = [iss["message"] for iss in verifier.issues if iss["severity"] == "ERROR"]
            warnings = [iss["message"] for iss in verifier.issues if iss["severity"] == "WARNING"]

            self.assertTrue(any("uncanonicalized club_name" in m for m in errors))
            self.assertTrue(any("unresolved club_id=None" in m for m in errors))
            self.assertTrue(any("prohibited national/non-senior team" in m for m in errors))
            self.assertTrue(any("daily_teammates_games.csv" in m for m in errors))
            self.assertTrue(any("premier-league/teammates/c0.json" in m for m in errors))
            self.assertTrue(any("scorers_delta.json: 0 scorers" in m for m in errors))
            self.assertTrue(any("squads_delta.json: 0 teams" in m for m in warnings))

    def test_merge_post_cutoff_verified_transfers_never_fabricates_fees(self):
        import types
        from unittest import mock
        import build_transfer_datasets as btd

        with tempfile.TemporaryDirectory() as tmpdir:
            delta_dir = os.path.join(tmpdir, "data", "delta")
            os.makedirs(delta_dir, exist_ok=True)
            with open(os.path.join(tmpdir, "all_clubs.json"), "w", encoding="utf-8") as fh:
                json.dump({"11": "Arsenal", "418": "Real Madrid"}, fh)
            with open(
                os.path.join(delta_dir, "club_stints_delta.json"), "w", encoding="utf-8"
            ) as fh:
                json.dump(
                    {
                        "version": 1,
                        "stints": [
                            {
                                "player_id": 100,
                                "player_name": "Free Agent",
                                "club_id": 11,
                                "club_name": "Arsenal",
                                "start_date": "2026-08-01",
                                "transfer_fee": None,
                            },
                            {
                                "player_id": 101,
                                "player_name": "Zero Fee",
                                "club_id": 11,
                                "club_name": "Arsenal",
                                "start_date": "2026-08-02",
                                "transfer_fee": 0,
                            },
                            {
                                "player_id": 102,
                                "player_name": "Verified Signing",
                                "club_id": 418,
                                "club_name": "Real Madrid",
                                "from_club_name": "Arsenal",
                                "start_date": "2026-08-15",
                                "transfer_fee": 45000000,
                            },
                        ],
                    },
                    fh,
                )

            fake_pd = types.SimpleNamespace(
                DataFrame=lambda rows: list(rows),
                concat=lambda parts, ignore_index=True: parts[0] + parts[1],
            )
            with mock.patch.object(btd, "pd", fake_pd):
                merged = btd.merge_post_cutoff_verified_transfers(
                    [{"player_id": 1, "to_club_name": "Arsenal", "transfer_fee": 10000000.0}],
                    root_dir=tmpdir,
                )

            self.assertEqual(len(merged), 2)
            self.assertEqual(merged[1]["player_id"], 102)
            self.assertEqual(merged[1]["to_club_name"], "Real Madrid")
            self.assertEqual(merged[1]["transfer_fee"], 45000000.0)


if __name__ == "__main__":
    unittest.main()

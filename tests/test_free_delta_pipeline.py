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


if __name__ == "__main__":
    unittest.main()

"""Unit tests for the cross-source entity crosswalk (Wikidata CC0 + football-data.org)."""

from __future__ import annotations

import json
import os
import sys
import unittest

PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if PROJECT_ROOT not in sys.path:
    sys.path.insert(0, PROJECT_ROOT)

from scripts import sync_entity_crosswalk as cw  # noqa: E402


class TestEntityCrosswalkFile(unittest.TestCase):
    """Validate the committed data/entity_crosswalk.json artifact."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.crosswalk_path = os.path.join(PROJECT_ROOT, "data", "entity_crosswalk.json")
        with open(cls.crosswalk_path, encoding="utf-8") as fh:
            cls.data = json.load(fh)

    def test_required_top_level_schema(self) -> None:
        self.assertEqual(self.data.get("version"), 1)
        self.assertTrue(self.data.get("generated_at"))
        self.assertTrue(self.data.get("cutoff_date"))
        self.assertIn("clubs", self.data)
        self.assertIn("players", self.data)
        self.assertIn("coverage", self.data)
        self.assertIn("unresolved_homonyms", self.data)

    def test_coverage_exceeds_95_percent(self) -> None:
        cov = self.data["coverage"]
        self.assertGreaterEqual(
            float(cov.get("top5_clubs_pct", 0.0)),
            95.0,
            f"Active Top 5 clubs coverage below 95%: {cov}",
        )
        self.assertGreaterEqual(
            float(cov.get("prominent_players_pct", 0.0)),
            95.0,
            f"Prominent players coverage below 95%: {cov}",
        )

    def test_zero_unresolved_homonyms(self) -> None:
        self.assertEqual(
            self.data.get("unresolved_homonyms"),
            [],
            "Crosswalk must contain zero unresolved homonym collisions",
        )

    def test_zero_duplicate_wikidata_qids_or_transfermarkt_ids(self) -> None:
        for bucket_name in ("clubs", "players"):
            bucket = self.data[bucket_name]
            seen_qids: dict[str, str] = {}
            seen_tm: dict[int, str] = {}
            for canonical_id, rec in bucket.items():
                qid = rec.get("wikidata_qid")
                if qid:
                    self.assertNotIn(
                        qid,
                        seen_qids,
                        f"Duplicate wikidata_qid {qid} in {bucket_name}: {seen_qids.get(qid)} vs {canonical_id}",
                    )
                    seen_qids[qid] = canonical_id
                tm_id = rec.get("transfermarkt_id")
                if tm_id is not None:
                    self.assertNotIn(
                        tm_id,
                        seen_tm,
                        f"Duplicate transfermarkt_id {tm_id} in {bucket_name}: {seen_tm.get(tm_id)} vs {canonical_id}",
                    )
                    seen_tm[tm_id] = canonical_id


class TestEntityCrosswalkResolver(unittest.TestCase):
    """Test deterministic primary P2446/P7223 + secondary DOB/nationality/position disambiguation."""

    def setUp(self) -> None:
        self.players = [
            {
                "player_id": 1001,
                "Name": "Gabriel Silva",
                "date_of_birth": "1991-05-13",
                "Nationality": "Brazil",
                "Position": "Defender",
            },
            {
                "player_id": 1002,
                "Name": "Gabriel Silva",
                "date_of_birth": "2002-03-22",
                "Nationality": "Brazil",
                "Position": "Attack",
            },
            {
                "player_id": 2001,
                "Name": "Kylian Mbappé",
                "date_of_birth": "1998-12-20",
                "Nationality": "France",
                "Position": "Attack",
            },
        ]
        self.clubs = [
            {"club_id": 418, "name": "Real Madrid"},
            {"club_id": 131, "name": "FC Barcelona"},
            {"club_id": 9001, "name": "Liverpool FC"},
            {"club_id": 9002, "name": "Liverpool FC"},
        ]
        self.player_indices = cw.build_player_lookup_indices(self.players)
        self.club_indices = cw.build_club_lookup_indices(self.clubs)

    def test_primary_transfermarkt_id_resolves_homonym_deterministically(self) -> None:
        status, payload = cw.resolve_player_candidate(
            name="Gabriel Silva",
            player_indices=self.player_indices,
            transfermarkt_id=1002,
        )
        self.assertEqual(status, "matched")
        assert isinstance(payload, dict)
        self.assertEqual(payload["player_id"], 1002)

    def test_secondary_dob_and_position_disambiguates_homonym(self) -> None:
        status, payload = cw.resolve_player_candidate(
            name="Gabriel Silva",
            player_indices=self.player_indices,
            date_of_birth="1991-05-13",
            nationalities=["Brazil"],
            position_labels=["Defender"],
        )
        self.assertEqual(status, "matched")
        assert isinstance(payload, dict)
        self.assertEqual(payload["player_id"], 1001)

    def test_ambiguous_homonym_without_secondary_signals_is_rejected(self) -> None:
        status, payload = cw.resolve_player_candidate(
            name="Gabriel Silva",
            player_indices=self.player_indices,
            nationalities=["Brazil"],
        )
        self.assertEqual(status, "ambiguous")
        self.assertIsInstance(payload, list)
        self.assertEqual(sorted(str(x) for x in payload), ["1001", "1002"])

    def test_diacritic_normalized_player_match(self) -> None:
        status, payload = cw.resolve_player_candidate(
            name="Kylian Mbappe",
            player_indices=self.player_indices,
        )
        self.assertEqual(status, "matched")
        assert isinstance(payload, dict)
        self.assertEqual(payload["player_id"], 2001)

    def test_club_homonym_rejected_without_primary_id(self) -> None:
        status, payload = cw.resolve_club_candidate(
            name="Liverpool FC",
            club_indices=self.club_indices,
        )
        self.assertEqual(status, "ambiguous")
        self.assertEqual(sorted(str(x) for x in payload), ["9001", "9002"])

    def test_club_primary_id_resolves_homonym(self) -> None:
        status, payload = cw.resolve_club_candidate(
            name="Liverpool FC",
            club_indices=self.club_indices,
            transfermarkt_id="9001",
        )
        self.assertEqual(status, "matched")
        assert isinstance(payload, dict)
        self.assertEqual(payload["club_id"], 9001)


if __name__ == "__main__":
    unittest.main()

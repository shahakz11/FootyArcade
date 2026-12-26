"""Offline unit tests for Transfermarkt club-ID collision guard and homonym regression checks."""

from __future__ import annotations

import csv
import json
import os
import pickle
import tempfile
import types
import unittest
from collections import defaultdict
from unittest.mock import patch

import build_player_chain_datasets as bpcd
from scripts.verify_daily_puzzles import PuzzleVerifier


class _FakeSeries:
    """Minimal stdlib stand-in for a pandas Series used in offline unit tests."""

    def __init__(self, values):
        self._values = list(values)

    def fillna(self, val):
        return _FakeSeries([val if v is None else v for v in self._values])

    def astype(self, typ):
        return _FakeSeries([typ(v) for v in self._values])

    @property
    def str(self):
        return self

    def replace(self, pattern, repl, regex=False):
        import re

        if regex:
            return _FakeSeries([re.sub(pattern, repl, str(v)) for v in self._values])
        return _FakeSeries([str(v).replace(pattern, repl) for v in self._values])

    def isna(self):
        return _FakeSeries([v is None or v == "" for v in self._values])

    def __le__(self, other):
        return _FakeSeries(
            [True if (v is None or v == "") else str(v) <= str(other) for v in self._values]
        )

    def __or__(self, other):
        return _FakeSeries([a or b for a, b in zip(self._values, other._values)])

    def __iter__(self):
        return iter(self._values)


class _FakeDataFrame:
    """Minimal stdlib stand-in for a pandas DataFrame backed by CSV rows."""

    def __init__(self, rows: list[dict[str, object]]):
        self._rows = [dict(r) for r in rows]

    def __getitem__(self, key):
        if isinstance(key, _FakeSeries):
            return _FakeDataFrame([r for r, keep in zip(self._rows, key._values) if keep])
        return _FakeSeries([r.get(key) for r in self._rows])

    def __setitem__(self, key, series):
        vals = list(series)
        for r, v in zip(self._rows, vals):
            r[key] = v

    def itertuples(self, index=False):
        for r in self._rows:
            yield types.SimpleNamespace(**r)


def _make_fake_pandas():
    """Return a minimal pandas-compatible module backed by stdlib csv.DictReader."""

    def read_csv(path, usecols=None, low_memory=False):
        rows = []
        with open(path, newline="", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                if usecols:
                    row = {k: row.get(k) for k in usecols}
                for k, v in list(row.items()):
                    if v == "":
                        row[k] = None
                    elif k.endswith("_id") and v is not None and str(v).isdigit():
                        row[k] = int(v)
                rows.append(row)
        return _FakeDataFrame(rows)

    def notna(val):
        return val is not None and val != "" and val == val

    def to_datetime(series, errors="coerce"):
        return series

    return types.SimpleNamespace(read_csv=read_csv, notna=notna, to_datetime=to_datetime)


class TestClubIdCollisionGuard(unittest.TestCase):
    """Verify Transfermarkt club-ID overrides, collision isolation, and Tier 1 verifier checks."""

    def test_shared_override_map_contains_required_homonym_ids_and_al_ittihad_alignment(self):
        overrides = bpcd.TRANSFERMARKT_CLUB_ID_OVERRIDES
        self.assertEqual(overrides[2199], "Liverpool Montevideo")
        self.assertEqual(overrides[10663], "Liverpool Montevideo")
        self.assertEqual(overrides[2210], "Barcelona Guayaquil")
        self.assertEqual(overrides[3523], "Barcelona Guayaquil")
        self.assertEqual(overrides[4673], "Arsenal de Sarandí")
        self.assertEqual(overrides[9789], "Everton de Viña")
        self.assertEqual(overrides[7020], "Everton de Viña")
        self.assertEqual(overrides[4662], "Newcastle Jets")
        self.assertEqual(overrides[5551], "Newcastle Jets")
        self.assertEqual(overrides[76228], "Athletic-MG")
        self.assertEqual(overrides[64918], "Athletic-MG")
        self.assertEqual(overrides[13505], "Al-Ittihad Tripoli")
        self.assertEqual(overrides[8023], "Al-Ittihad")

    def test_authoritative_index_loads_all_clubs_and_prefers_senior_club_by_market_value(self):
        auth = bpcd._load_authoritative_club_id_index()
        self.assertEqual(auth["Barcelona"], 131)
        self.assertEqual(auth["Everton"], 29)
        self.assertEqual(auth["Liverpool"], 31)
        self.assertEqual(auth["Arsenal"], 11)
        self.assertEqual(auth["Al-Ittihad"], 8023)
        # Senior clubs must win over Primavera/Futures duplicates in all_clubs.json
        self.assertEqual(auth["Verona"], 276)
        self.assertEqual(auth["RSC Anderlecht"], 58)

    def test_resolve_transfer_club_name_isolates_known_and_synthetic_collisions(self):
        auth = {
            "Barcelona": 131,
            "Everton": 29,
            "Liverpool": 31,
            "Arsenal": 11,
            "Al-Ittihad": 8023,
        }
        # Known homonym IDs map to explicit disambiguated names
        self.assertEqual(
            bpcd.resolve_transfer_club_name(2210, "Barcelona", authoritative_club_ids=auth),
            "Barcelona Guayaquil",
        )
        self.assertEqual(
            bpcd.resolve_transfer_club_name(9789, "Everton", authoritative_club_ids=auth),
            "Everton de Viña",
        )
        self.assertEqual(
            bpcd.resolve_transfer_club_name(2199, "Liverpool FC", authoritative_club_ids=auth),
            "Liverpool Montevideo",
        )
        self.assertEqual(
            bpcd.resolve_transfer_club_name(4673, "Arsenal", authoritative_club_ids=auth),
            "Arsenal de Sarandí",
        )
        self.assertEqual(
            bpcd.resolve_transfer_club_name(13505, "Al-Ittihad", authoritative_club_ids=auth),
            "Al-Ittihad Tripoli",
        )
        # Unmapped synthetic club ID colliding with Barcelona resolves to Barcelona (TM:999999)
        self.assertEqual(
            bpcd.resolve_transfer_club_name(999999, "Barcelona", authoritative_club_ids=auth),
            "Barcelona (TM:999999)",
        )
        # Authoritative club IDs resolve cleanly without suffix
        self.assertEqual(
            bpcd.resolve_transfer_club_name(131, "Barcelona", authoritative_club_ids=auth),
            "Barcelona",
        )
        self.assertEqual(
            bpcd.resolve_transfer_club_name(8023, "Al-Ittihad", authoritative_club_ids=auth),
            "Al-Ittihad",
        )
        # Verified upstream mis-tagging override for Dario Baccin (15453, 8023)
        self.assertEqual(
            bpcd.resolve_transfer_club_name(
                8023, "Al-Ittihad", player_id=15453, authoritative_club_ids=auth
            ),
            "Al-Ittihad Tripoli",
        )

    def test_build_player_career_database_offline_isolates_colliding_transfer_rows(self):
        """End-to-end offline test of build_player_career_database() with mocked transfer CSVs."""
        with tempfile.TemporaryDirectory() as tmp:
            all_players = [
                {
                    "player_id": 1001,
                    "Name": "Ecu Player",
                    "Nationality": "Ecuador",
                    "Position": "Attack",
                },
                {
                    "player_id": 1002,
                    "Name": "Chi Player",
                    "Nationality": "Chile",
                    "Position": "Midfield",
                },
                {
                    "player_id": 1003,
                    "Name": "Uru Player",
                    "Nationality": "Uruguay",
                    "Position": "Attack",
                },
                {
                    "player_id": 1004,
                    "Name": "Arg Player",
                    "Nationality": "Argentina",
                    "Position": "Defender",
                },
                {
                    "player_id": 1005,
                    "Name": "Lib Player",
                    "Nationality": "Libya",
                    "Position": "Midfield",
                },
                {
                    "player_id": 1006,
                    "Name": "Syn Player",
                    "Nationality": "Brazil",
                    "Position": "Attack",
                },
                {
                    "player_id": 1007,
                    "Name": "Real Barca",
                    "Nationality": "Spain",
                    "Position": "Midfield",
                },
            ]
            all_clubs = [
                {"club_id": 131, "name": "Barcelona", "market_value": 900000000},
                {"club_id": 29, "name": "Everton", "market_value": 400000000},
                {"club_id": 31, "name": "Liverpool", "market_value": 950000000},
                {"club_id": 11, "name": "Arsenal", "market_value": 950000000},
                {"club_id": 8023, "name": "Al-Ittihad", "market_value": 250000000},
            ]
            with open(os.path.join(tmp, "all_players.json"), "w", encoding="utf-8") as f:
                json.dump(all_players, f)
            with open(os.path.join(tmp, "all_clubs.json"), "w", encoding="utf-8") as f:
                json.dump(all_clubs, f)

            dc_dir = os.path.join(tmp, "dc")
            sal_dir = os.path.join(tmp, "sal")
            os.makedirs(os.path.join(sal_dir, "player_profiles"), exist_ok=True)
            os.makedirs(os.path.join(sal_dir, "transfer_history"), exist_ok=True)
            os.makedirs(dc_dir, exist_ok=True)

            with open(os.path.join(dc_dir, "players.csv"), "w", newline="", encoding="utf-8") as f:
                w = csv.writer(f)
                w.writerow(
                    ["player_id", "name", "country_of_citizenship", "position", "sub_position"]
                )
                for p in all_players:
                    w.writerow(
                        [p["player_id"], p["Name"], p["Nationality"], p["Position"], p["Position"]]
                    )

            with open(
                os.path.join(dc_dir, "transfers.csv"), "w", newline="", encoding="utf-8"
            ) as f:
                w = csv.writer(f)
                w.writerow(
                    [
                        "player_id",
                        "player_name",
                        "from_club_id",
                        "to_club_id",
                        "from_club_name",
                        "to_club_name",
                        "transfer_date",
                    ]
                )
                w.writerow(
                    [1001, "Ecu Player", 2210, 50001, "Barcelona", "LDU Quito", "2022-01-01"]
                )
                w.writerow([1002, "Chi Player", 9789, 50002, "Everton", "Colo-Colo", "2022-01-01"])
                w.writerow(
                    [1003, "Uru Player", 2199, 50003, "Liverpool FC", "Peñarol", "2022-01-01"]
                )
                w.writerow([1004, "Arg Player", 4673, 50004, "Arsenal", "Banfield", "2022-01-01"])
                w.writerow(
                    [
                        1005,
                        "Lib Player",
                        13505,
                        50005,
                        "Al-Ittihad",
                        "Al-Ahli Tripoli",
                        "2022-01-01",
                    ]
                )
                w.writerow([1006, "Syn Player", 999999, 50006, "Barcelona", "Santos", "2022-01-01"])
                w.writerow([1007, "Real Barca", 131, 50007, "Barcelona", "Valencia", "2022-01-01"])

            with open(
                os.path.join(sal_dir, "player_profiles", "player_profiles.csv"),
                "w",
                newline="",
                encoding="utf-8",
            ) as f:
                w = csv.writer(f)
                w.writerow(["player_id", "player_name"])
                for p in all_players:
                    w.writerow([p["player_id"], p["Name"]])

            with open(
                os.path.join(sal_dir, "transfer_history", "transfer_history.csv"),
                "w",
                newline="",
                encoding="utf-8",
            ) as f:
                w = csv.writer(f)
                w.writerow(
                    [
                        "player_id",
                        "from_team_id",
                        "from_team_name",
                        "to_team_id",
                        "to_team_name",
                        "transfer_date",
                    ]
                )
                w.writerow([1001, 2210, "Barcelona", 50001, "LDU Quito", "2022-01-01"])
                w.writerow([1006, 999999, "Barcelona", 50006, "Santos", "2022-01-01"])

            def _fake_resolve(slug, **_kwargs):
                return dc_dir if "player-scores" in slug else sal_dir

            cache_path = os.path.join(tmp, ".player_career_db.pkl")
            with (
                patch.object(bpcd, "pd", _make_fake_pandas()),
                patch.object(bpcd, "resolve_kaggle_dataset_dir", side_effect=_fake_resolve),
                patch.object(bpcd, "MANUAL_LEGENDS", []),
                patch.object(bpcd, "reconcile_legend_records"),
            ):
                _pc, _pm, c2e, _en, ec = bpcd.build_player_career_database(cache_path=cache_path)

            # None of the colliding homonym or synthetic players may appear under major clubs
            self.assertNotIn(1001, c2e.get("Barcelona", set()))
            self.assertNotIn(1002, c2e.get("Everton", set()))
            self.assertNotIn(1003, c2e.get("Liverpool", set()))
            self.assertNotIn(1004, c2e.get("Arsenal", set()))
            self.assertNotIn(1005, c2e.get("Al-Ittihad", set()))
            self.assertNotIn(1006, c2e.get("Barcelona", set()))

            # Synthetic unmapped ID 999999 resolves to "Barcelona (TM:999999)"
            self.assertIn("Barcelona (TM:999999)", ec[1006])

            # Legitimate authoritative club_id 131 still resolves to "Barcelona"
            self.assertIn(1007, c2e.get("Barcelona", set()))
            self.assertIn("Barcelona", ec[1007])

    def test_verifier_tier1_rejects_known_homonym_false_positives_in_compiled_puzzles(self):
        """PuzzleVerifier.audit_club_homonym_regressions() must reject corrupted career DB, CSVs, and packs."""
        with tempfile.TemporaryDirectory() as tmp:
            # 1. Corrupted career DB with Dario Baccin -> Al-Ittihad and Barcelona + Ecuador overlap
            c2e = defaultdict(
                set, {"Al-Ittihad": {15453}, "Barcelona": {468174}, "Ecuador": {468174}}
            )
            ec = defaultdict(set, {15453: {"Al-Ittihad"}, 468174: {"Barcelona", "Ecuador"}})
            with open(os.path.join(tmp, ".player_career_db.pkl"), "wb") as f:
                pickle.dump(({}, {}, c2e, {15453: "Dario Baccin", 468174: "Félix Torres"}, ec), f)

            # 2. Corrupted Passport FC CSV with Barcelona + Ecuador
            with open(
                os.path.join(tmp, "daily_passport_fc_games.csv"), "w", newline="", encoding="utf-8"
            ) as f:
                w = csv.writer(f)
                w.writerow(["game_day", "club", "nationality", "valid_player_ids"])
                w.writerow([328, "Barcelona", "Ecuador", json.dumps([468174])])

            # 3. Corrupted This & That CSV with Dario Baccin and Luciano Rodríguez
            with open(
                os.path.join(tmp, "daily_this_and_that_games.csv"),
                "w",
                newline="",
                encoding="utf-8",
            ) as f:
                w = csv.writer(f)
                w.writerow(["game_day", "statement_a", "statement_b", "valid_player_ids"])
                w.writerow(
                    [
                        161,
                        "Played for Napoli",
                        "Played in the Saudi Pro League",
                        json.dumps([15453]),
                    ]
                )
                w.writerow(
                    [
                        251,
                        "Played for Liverpool",
                        "Played in the Saudi Pro League",
                        json.dumps([856143]),
                    ]
                )

            # 4. Corrupted league pack chunk
            lp_dir = os.path.join(tmp, "games", "league-packs", "serie-a", "this_and_that")
            os.makedirs(lp_dir, exist_ok=True)
            with open(os.path.join(lp_dir, "c3.json"), "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "puzzles": [
                            {
                                "id": "serie-a-tat-31",
                                "data": {
                                    "statement_a": "Played for Napoli",
                                    "statement_b": "Played in the Saudi Pro League",
                                    "valid_player_ids": [15453],
                                },
                            }
                        ]
                    },
                    f,
                )

            verifier = PuzzleVerifier(dry_run=True)
            count = verifier.audit_club_homonym_regressions(root_dir=tmp)
            self.assertGreaterEqual(count, 6)
            messages = "\n".join(i["message"] for i in verifier.issues)
            self.assertIn("15453", messages)
            self.assertIn("856143", messages)
            self.assertIn("Barcelona + Ecuador", messages)
            self.assertIn("serie-a-tat-31", messages)

    def test_live_repository_passes_club_homonym_regression_audit(self):
        """Production datasets and league packs must pass audit_club_homonym_regressions with zero issues."""
        verifier = PuzzleVerifier(dry_run=True)
        count = verifier.audit_club_homonym_regressions()
        self.assertEqual(count, 0, f"Unexpected homonym issues: {verifier.issues}")


if __name__ == "__main__":
    unittest.main()

"""Unit tests for scripts/coappearance_dataset_utils.py and builder integration."""

from __future__ import annotations

import builtins
import csv
import importlib
import io
import math
import os
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

import build_played_with_datasets as bpw
import build_teammates_datasets as btd
from scripts import coappearance_dataset_utils as cdu


def _is_na(val) -> bool:
    if val is None:
        return True
    if isinstance(val, float) and math.isnan(val):
        return True
    return False


class _StubSeries:
    """Minimal pandas Series stub for stdlib-only environments."""

    def __init__(self, values):
        self._values = list(values)

    def __iter__(self):
        return iter(self._values)

    def __len__(self):
        return len(self._values)

    def fillna(self, value):
        return _StubSeries([value if _is_na(v) else v for v in self._values])

    def dropna(self):
        return _StubSeries([v for v in self._values if not _is_na(v)])

    def astype(self, typ):
        return _StubSeries([typ(v) for v in self._values])

    def isin(self, allowed):
        allowed_set = set(allowed)
        return [v in allowed_set for v in self._values]

    def __gt__(self, other):
        return [v > other for v in self._values]

    def __ge__(self, other):
        return [v >= other for v in self._values]


class _StubDataFrame:
    """Minimal pandas DataFrame stub supporting iterrows, column access, and masking."""

    def __init__(self, rows: list[dict]):
        self._rows = [dict(r) for r in rows]

    def iterrows(self):
        for idx, row in enumerate(self._rows):
            yield idx, row

    def copy(self):
        return _StubDataFrame(self._rows)

    def __getitem__(self, key):
        if isinstance(key, str):
            return _StubSeries([r.get(key) for r in self._rows])
        return _StubDataFrame([r for r, keep in zip(self._rows, key) if keep])

    def __setitem__(self, key, value):
        for row, v in zip(self._rows, value):
            row[key] = v


def _make_stub_pandas():
    """Create a lightweight pandas stub that parses numeric CSV fields and empty cells as NaN."""
    stub = types.ModuleType("pandas")
    stub.isna = _is_na
    stub.notna = lambda val: not _is_na(val)

    def _to_numeric(series, errors="raise"):
        out = []
        for v in series:
            if _is_na(v) or (isinstance(v, str) and not v.strip()):
                out.append(float("nan"))
                continue
            try:
                out.append(float(v))
            except (TypeError, ValueError):
                if errors == "coerce":
                    out.append(float("nan"))
                else:
                    raise
        return _StubSeries(out)

    def _read_csv(path, usecols=None, low_memory=False):
        del low_memory
        rows = []
        with open(path, encoding="utf-8", newline="") as f:
            for raw_row in csv.DictReader(f):
                row = {}
                for k, v in raw_row.items():
                    if usecols is not None and k not in usecols:
                        continue
                    if v == "":
                        row[k] = float("nan")
                    else:
                        try:
                            row[k] = int(v)
                        except ValueError:
                            row[k] = v
                rows.append(row)
        return _StubDataFrame(rows)

    stub.to_numeric = _to_numeric
    stub.read_csv = _read_csv
    return stub


class TestCoappearanceDatasetUtils(unittest.TestCase):
    def _pandas_context(self):
        """Use real pandas when installed, or fall back to the lightweight stub."""
        if cdu.pd is not None:
            return patch.object(cdu, "pd", cdu.pd)
        stub = _make_stub_pandas()
        return patch.object(cdu, "pd", stub)

    def test_module_imports_with_stdlib_only_and_guards_pandas_calls(self):
        real_import = builtins.__import__

        def _guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
            root = name.split(".", 1)[0]
            if root in {"pandas", "kagglehub"}:
                raise ImportError(f"blocked optional dependency: {name}")
            return real_import(name, globals, locals, fromlist, level)

        saved = sys.modules.pop("scripts.coappearance_dataset_utils", None)
        try:
            with patch("builtins.__import__", side_effect=_guarded_import):
                reloaded = importlib.import_module("scripts.coappearance_dataset_utils")
            self.assertIsNone(reloaded.pd)
            self.assertTrue(callable(reloaded.load_canonical_club_map))
            self.assertTrue(callable(reloaded.build_validated_game_teams))
            self.assertTrue(callable(reloaded.build_coappearance_matrix))

            with self.assertRaises(ImportError):
                reloaded.load_canonical_club_map("/tmp")
            with self.assertRaises(ImportError):
                reloaded.build_validated_game_teams("/tmp", {}, {})

            # Pure-Python build_coappearance_matrix works without pandas
            matrix, shared = reloaded.build_coappearance_matrix(
                {(100, 1): {10, 20}}, {1: "Roma"}, {10}
            )
            self.assertEqual(matrix[10][20], 1)
            self.assertEqual(shared[10][20], {"Roma"})
        finally:
            if saved is not None:
                sys.modules["scripts.coappearance_dataset_utils"] = saved

    def test_load_canonical_club_map_and_canon_club_fn(self):
        with self._pandas_context(), tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, "clubs.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "club_id,name\n"
                    "1,Associazione Sportiva Roma\n"
                    "2,Società Sportiva Lazio S.p.A.\n"
                    "3,Brugge KV\n"
                    "4,\n"
                    ",Missing ID FC\n"
                )
            club_map, canon_club = cdu.load_canonical_club_map(tmpdir)
            self.assertEqual(
                club_map,
                {
                    1: "Roma",
                    2: "Lazio",
                    3: "Club Brugge",
                    4: "",
                },
            )
            self.assertEqual(canon_club("Associazione Sportiva Roma"), "Roma")
            self.assertEqual(canon_club("Brugge KV"), "Club Brugge")
            self.assertEqual(canon_club(""), "")
            self.assertEqual(canon_club(None), "")
            self.assertEqual(canon_club(float("nan")), "")

    def test_build_validated_game_teams_reassigns_lineups_excludes_career_and_logs(self):
        with self._pandas_context(), tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, "appearances.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "game_id,player_id,player_club_id,minutes_played\n"
                    "200,10,2,90\n"
                    "200,20,2,90\n"
                    "200,30,2,90\n"
                    "201,10,3,90\n"
                    "201,20,3,90\n"
                )
            with open(os.path.join(tmpdir, "game_lineups.csv"), "w", encoding="utf-8") as f:
                f.write("game_id,player_id,club_id\n200,10,1\n200,20,1\n200,30,2\n")
            df_app = cdu.pd.read_csv(os.path.join(tmpdir, "appearances.csv"), low_memory=False)
            club_map = {1: "Arsenal", 2: "Vorskla Poltava", 3: "Chelsea"}
            career_index = {
                "10": frozenset({"Arsenal"}),
                "20": frozenset({"Arsenal"}),
                "30": frozenset({"Vorskla Poltava"}),
            }

            buf = io.StringIO()
            with redirect_stdout(buf):
                game_teams = cdu.build_validated_game_teams(
                    tmpdir, df_app, club_map, career_club_index=career_index
                )

            self.assertEqual(dict(game_teams), {(200, 1): {10, 20}, (200, 2): {30}})
            self.assertIn(
                "Cross-validation adjustments: 2 lineup-reassigned, "
                "2 career-excluded appearance rows",
                buf.getvalue(),
            )

    def test_build_validated_game_teams_loads_cached_career_index_when_none(self):
        with self._pandas_context(), tempfile.TemporaryDirectory() as tmpdir:
            with open(os.path.join(tmpdir, "appearances.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "game_id,player_id,player_club_id,minutes_played\n"
                    "300,10,1,90\n"
                    "300,20,1,90\n"
                    "301,10,2,90\n"
                )
            df_app = cdu.pd.read_csv(os.path.join(tmpdir, "appearances.csv"), low_memory=False)
            club_map = {1: "Arsenal", 2: "Chelsea"}
            fake_cache = {"entity_to_clubs": {"10": ["Arsenal"]}}

            with patch.object(
                cdu, "load_cached_career_club_index", return_value=fake_cache
            ) as mock_cache:
                buf = io.StringIO()
                with redirect_stdout(buf):
                    game_teams = cdu.build_validated_game_teams(
                        tmpdir, df_app, club_map, career_club_index=None
                    )

            mock_cache.assert_called_once_with()
            self.assertEqual(dict(game_teams), {(300, 1): {10, 20}})
            self.assertIn(
                "Cross-validation adjustments: 0 lineup-reassigned, "
                "1 career-excluded appearance rows",
                buf.getvalue(),
            )

    def test_build_coappearance_matrix_unfiltered_and_eligible_filtered_modes(self):
        game_teams = {
            (100, 1): {10, 20, 30},  # 10 (target), 20 (eligible), 30 (ineligible)
            (101, 2): {10, 30},  # only 1 eligible player (10) -> skipped in filtered mode
            (102, 99): {10, 20},  # unknown club id -> empty club name not added to shared_clubs
        }
        club_map = {1: "Roma", 2: "Lazio"}

        # Played With mode (unfiltered teammates)
        matrix_pw, shared_pw = cdu.build_coappearance_matrix(game_teams, club_map, {10})
        self.assertEqual(dict(matrix_pw[10]), {20: 2, 30: 2})
        self.assertEqual(shared_pw[10][20], {"Roma"})
        self.assertEqual(shared_pw[10][30], {"Roma", "Lazio"})

        # Teammates mode (filtered to eligible_teammate_pids, skipping groups with < 2 eligible)
        matrix_tm, shared_tm = cdu.build_coappearance_matrix(
            game_teams, club_map, {10}, eligible_teammate_pids={10, 20}
        )
        self.assertEqual(dict(matrix_tm[10]), {20: 2})
        self.assertNotIn(30, matrix_tm[10])
        self.assertEqual(shared_tm[10][20], {"Roma"})

    def test_both_builders_produce_consistent_coappearance_results_on_synthetic_fixture(self):
        stub = cdu.pd if cdu.pd is not None else _make_stub_pandas()
        with (
            patch.object(cdu, "pd", stub),
            patch.object(bpw, "pd", stub),
            patch.object(btd, "pd", stub),
            tempfile.TemporaryDirectory() as tmpdir,
        ):
            with open(os.path.join(tmpdir, "competitions.csv"), "w", encoding="utf-8") as f:
                f.write("competition_id\nIT1\n")
            with open(os.path.join(tmpdir, "clubs.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "club_id,name\n"
                    "1,Associazione Sportiva Roma\n"
                    "2,Società Sportiva Lazio S.p.A.\n"
                    "3,Chelsea FC\n"
                )
            with open(os.path.join(tmpdir, "players.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "player_id,name,country_of_citizenship,position,sub_position,"
                    "highest_market_value_in_eur,current_club_name,image_url\n"
                    "10,Main Star,Italy,Midfield,Central Midfield,60000000,Associazione Sportiva Roma,https://img.a.com/10.jpg\n"
                    "20,Eligible Mate,Italy,Attack,Centre-Forward,20000000,Società Sportiva Lazio S.p.A.,https://img.a.com/20.jpg\n"
                    "30,Low Value Mate,Italy,Defender,Centre-Back,5000000,Associazione Sportiva Roma,https://img.a.com/30.jpg\n"
                )
            # Match 100: player 20 swapped to Lazio (2) in appearances, corrected to Roma (1) in lineups
            # Match 101: player 10 & 20 corrupted to Chelsea (3) outside career DB -> excluded
            with open(os.path.join(tmpdir, "appearances.csv"), "w", encoding="utf-8") as f:
                f.write(
                    "game_id,player_id,player_club_id,competition_id,minutes_played\n"
                    "100,10,1,IT1,90\n"
                    "100,20,2,IT1,90\n"
                    "100,30,1,IT1,90\n"
                    "101,10,3,IT1,90\n"
                    "101,20,3,IT1,90\n"
                )
            with open(os.path.join(tmpdir, "game_lineups.csv"), "w", encoding="utf-8") as f:
                f.write("game_id,player_id,club_id\n100,10,1\n100,20,1\n100,30,1\n")

            career_index = {
                "10": frozenset({"Roma"}),
                "20": frozenset({"Roma", "Lazio"}),
                "30": frozenset({"Roma"}),
            }

            with redirect_stdout(io.StringIO()):
                pw_info, pw_targets, pw_matrix, pw_shared = bpw.load_dataset(
                    dc_path=tmpdir, career_club_index=career_index
                )
                tm_info, tm_mains, tm_matrix, tm_shared = btd.load_dataset(
                    dc_path=tmpdir, career_club_index=career_index
                )

            self.assertEqual(pw_info[10]["current_club"], "Roma")
            self.assertEqual(pw_info[20]["current_club"], "Lazio")
            self.assertEqual(pw_info[10]["name"], tm_info[10]["name"])
            self.assertEqual(pw_targets, {10})
            self.assertEqual(tm_mains, {10})

            # Both builders agree on eligible teammate 20 and exclude Chelsea (3)
            self.assertEqual(pw_matrix[10][20], 1)
            self.assertEqual(tm_matrix[10][20], 1)
            self.assertEqual(pw_shared[10][20], {"Roma"})
            self.assertEqual(tm_shared[10][20], {"Roma"})

            # Played With includes low-value teammate 30; Teammates filters by >10M eligibility
            self.assertEqual(pw_matrix[10][30], 1)
            self.assertNotIn(30, tm_matrix[10])


if __name__ == "__main__":
    unittest.main()

"""Unit tests for scripts/csv_prefix_utils.py and the six dataset builder prefix wrappers."""

from __future__ import annotations

import csv
import json
import os
import sys
import tempfile
import types
import unittest
from unittest import mock

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if ROOT_DIR not in sys.path:
    sys.path.insert(0, ROOT_DIR)

try:
    import pandas as pd
except ImportError:
    pd = None

import build_anyone_but_datasets
import build_passport_fc_datasets
import build_player_chain_datasets
import build_this_and_that_datasets
import build_transfer_datasets
from scripts import csv_prefix_utils


class _StubSeries:
    """Minimal pandas Series stub for stdlib-only CI environments."""

    def __init__(self, values):
        self._values = list(values)

    def __le__(self, other):
        return [float(v) <= other for v in self._values]


class _StubDataFrame:
    """Minimal pandas DataFrame stub supporting game_day filtering and .copy()."""

    def __init__(self, rows=None):
        self.rows = list(rows) if rows is not None else []
        self.copied = False

    @property
    def empty(self):
        return len(self.rows) == 0

    def __len__(self):
        return len(self.rows)

    def __getitem__(self, key):
        if isinstance(key, str):
            return _StubSeries([r[key] for r in self.rows])
        return _StubDataFrame([r for r, keep in zip(self.rows, key) if keep])

    def copy(self):
        cloned = _StubDataFrame([dict(r) for r in self.rows])
        cloned.copied = True
        return cloned


def _make_stub_pandas(read_csv_calls=None):
    """Build a lightweight stub pandas module for stdlib-only tests."""
    stub = types.ModuleType("pandas")
    stub.DataFrame = _StubDataFrame

    def _read_csv(path):
        if read_csv_calls is not None:
            read_csv_calls.append(path)
        with open(path, encoding="utf-8", newline="") as f:
            rows = []
            for row in csv.DictReader(f):
                parsed = dict(row)
                if "game_day" in parsed and parsed["game_day"] != "":
                    parsed["game_day"] = float(parsed["game_day"])
                rows.append(parsed)
        return _StubDataFrame(rows)

    stub.read_csv = _read_csv
    return stub


class TestReadExistingCsvPrefix(unittest.TestCase):
    def test_missing_file_returns_empty_tuple(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            missing = os.path.join(tmpdir, "does_not_exist.csv")
            self.assertEqual(
                csv_prefix_utils.read_existing_csv_prefix(missing, preserve_max_day=10),
                ("", None, 0),
            )

    def test_empty_file_returns_empty_tuple(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            empty_csv = os.path.join(tmpdir, "empty.csv")
            with open(empty_csv, "w", encoding="utf-8"):
                pass
            self.assertEqual(
                csv_prefix_utils.read_existing_csv_prefix(empty_csv, preserve_max_day=10),
                ("", None, 0),
            )

    def test_zero_or_negative_preserve_max_day_short_circuits_without_opening_file(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "sample.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write("game_day,name\n1,Alpha\n")

            for preserve_day in (0, -1, -180):
                with mock.patch("builtins.open", side_effect=AssertionError("should not open")):
                    result = csv_prefix_utils.read_existing_csv_prefix(
                        csv_path, preserve_max_day=preserve_day
                    )
                self.assertEqual(result, ("", None, 0))

    def test_float_game_day_blank_lines_and_verbatim_preservation(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "float_days.csv")
            content = (
                "game_day,player,note\r\n"
                '1.0,Lionel Messi,"World Cup, 2022"\r\n'
                "\r\n"
                "2.0,Kylian Mbappé,Paris\r\n"
                "3.0,Excluded Row,Skip\r\n"
            )
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write(content)

            seen = []
            raw_prefix, header, max_day = csv_prefix_utils.read_existing_csv_prefix(
                csv_path,
                preserve_max_day=2,
                on_row=lambda row, cols: seen.append((row[cols["player"]], cols["game_day"])),
            )

            expected_prefix = (
                "game_day,player,note\r\n"
                '1.0,Lionel Messi,"World Cup, 2022"\r\n'
                "2.0,Kylian Mbappé,Paris\r\n"
            )
            self.assertEqual(raw_prefix, expected_prefix)
            self.assertEqual(header, ["game_day", "player", "note"])
            self.assertEqual(max_day, 2)
            self.assertEqual(seen, [("Lionel Messi", 0), ("Kylian Mbappé", 0)])

    def test_normalizes_missing_trailing_newline(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "no_trailing_nl.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write("game_day,val\n1,a\n2,b")

            raw_prefix, header, max_day = csv_prefix_utils.read_existing_csv_prefix(
                csv_path, preserve_max_day=2
            )
            self.assertEqual(raw_prefix, "game_day,val\n1,a\n2,b\n")
            self.assertEqual(header, ["game_day", "val"])
            self.assertEqual(max_day, 2)

    def test_does_not_import_pandas_for_core_helper(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "stdlib_only.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write("game_day,val\n1,ok\n")

            with mock.patch.dict(sys.modules, {"pandas": None}):
                raw_prefix, header, max_day = csv_prefix_utils.read_existing_csv_prefix(
                    csv_path, preserve_max_day=5
                )
            self.assertEqual(raw_prefix, "game_day,val\n1,ok\n")
            self.assertEqual(header, ["game_day", "val"])
            self.assertEqual(max_day, 1)


class TestReadExistingCsvPrefixDfStub(unittest.TestCase):
    """Tests read_existing_csv_prefix_df and builder wrappers without requiring pandas."""

    def test_df_helper_slicing_and_short_circuit_with_stub_pandas(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "df_sample.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write("game_day,club\n1.0,Arsenal\n2.0,Barcelona\n3.0,Chelsea\n")

            read_calls = []
            stub_pd = _make_stub_pandas(read_csv_calls=read_calls)

            with mock.patch.dict(sys.modules, {"pandas": stub_pd}):
                # Short-circuit on preserve_max_day=0 without opening file or calling read_csv
                with mock.patch("builtins.open", side_effect=AssertionError("should not open")):
                    prefix0, cols0, max0, df0 = build_transfer_datasets._read_existing_csv_prefix(
                        csv_path, preserve_max_day=0
                    )
                self.assertEqual((prefix0, cols0, max0), ("", None, 0))
                self.assertTrue(df0.empty)
                self.assertEqual(read_calls, [])

                # Normal slicing via build_passport_fc_datasets wrapper
                prefix, cols, max_day, df = (
                    build_passport_fc_datasets._read_existing_passport_prefix(
                        csv_path, preserve_max_day=2
                    )
                )
                self.assertEqual(prefix, "game_day,club\n1.0,Arsenal\n2.0,Barcelona\n")
                self.assertEqual(cols, ["game_day", "club"])
                self.assertEqual(max_day, 2)
                self.assertEqual(len(df), 2)
                self.assertTrue(df.copied)
                self.assertEqual([r["club"] for r in df.rows], ["Arsenal", "Barcelona"])
                self.assertEqual(read_calls, [csv_path])

    def test_linem_up_prefix_json_filtering_with_stub_pandas(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "linem_up.csv")
            json_path = os.path.join(tmpdir, "linem_up.json")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write("game_day,game_id\n1,1001\n2,1002\n3,1003\n")
            with open(json_path, "w", encoding="utf-8") as f:
                json.dump(
                    [
                        {"game_day": 1, "id": "m1"},
                        {"game_day": 2, "id": "m2"},
                        {"game_day": 3, "id": "m3"},
                    ],
                    f,
                )

            read_calls = []
            stub_pd = _make_stub_pandas(read_csv_calls=read_calls)

            with mock.patch.dict(sys.modules, {"pandas": stub_pd}):
                import build_linem_up_datasets

                # Early exit on preserve_max_day=0 must not read CSV or JSON
                with mock.patch("builtins.open", side_effect=AssertionError("should not open")):
                    p0, h0, j0, m0, d0 = build_linem_up_datasets._read_existing_linem_up_prefix(
                        csv_path, json_path, preserve_max_day=0
                    )
                self.assertEqual((p0, h0, j0, m0), ("", None, [], 0))
                self.assertTrue(d0.empty)
                self.assertEqual(read_calls, [])

                # Normal prefix + JSON filtering
                p, h, j, m, d = build_linem_up_datasets._read_existing_linem_up_prefix(
                    csv_path, json_path, preserve_max_day=2
                )
                self.assertEqual(p, "game_day,game_id\n1,1001\n2,1002\n")
                self.assertEqual(h, ["game_day", "game_id"])
                self.assertEqual(j, [{"game_day": 1, "id": "m1"}, {"game_day": 2, "id": "m2"}])
                self.assertEqual(m, 2)
                self.assertEqual(len(d), 2)

                # Missing companion JSON returns empty list
                p2, h2, j2, m2, d2 = build_linem_up_datasets._read_existing_linem_up_prefix(
                    csv_path, os.path.join(tmpdir, "missing.json"), preserve_max_day=2
                )
                self.assertEqual(p2, "game_day,game_id\n1,1001\n2,1002\n")
                self.assertEqual(h2, ["game_day", "game_id"])
                self.assertEqual(j2, [])
                self.assertEqual(m2, 2)
                self.assertEqual(len(d2), 2)


class TestBuilderCallbackWrappers(unittest.TestCase):
    def test_anyone_but_wrapper_collects_excluded_players(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "anyone_but.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write(
                    "game_day,excluded_player\n1,Lionel Messi\n2,Kylian Mbappé\n3,Erling Haaland\n"
                )

            raw, cols, max_day, used = build_anyone_but_datasets._read_existing_anyone_but_prefix(
                csv_path, preserve_max_day=2
            )
            self.assertEqual(raw, "game_day,excluded_player\n1,Lionel Messi\n2,Kylian Mbappé\n")
            self.assertEqual(cols, ["game_day", "excluded_player"])
            self.assertEqual(max_day, 2)
            self.assertEqual(used, {"lionel messi", "kylian mbappe"})

            # Zero-day guard
            self.assertEqual(
                build_anyone_but_datasets._read_existing_anyone_but_prefix(
                    csv_path, preserve_max_day=0
                ),
                ("", None, 0, set()),
            )

    def test_player_chain_wrapper_collects_target_players(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "player_chain.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write("game_day,target_player\n1,Zinedine Zidane\n2,Kaká\n3,Ronaldinho\n")

            raw, cols, max_day, used = build_player_chain_datasets._read_existing_chain_prefix(
                csv_path, preserve_max_day=2
            )
            self.assertEqual(raw, "game_day,target_player\n1,Zinedine Zidane\n2,Kaká\n")
            self.assertEqual(cols, ["game_day", "target_player"])
            self.assertEqual(max_day, 2)
            self.assertEqual(used, {"zinedine zidane", "kaka"})

            self.assertEqual(
                build_player_chain_datasets._read_existing_chain_prefix(
                    csv_path, preserve_max_day=0
                ),
                ("", None, 0, set()),
            )

    def test_this_and_that_wrapper_collects_sorted_statement_pairs(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "tat.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write(
                    "game_day,statement_a,statement_b\n"
                    "1, Played for Real Madrid , Played for Chelsea \n"
                    "2,Played for Arsenal,Played for Barcelona\n"
                    "3,Played for Inter,Played for Milan\n"
                )

            raw, cols, max_day, used = build_this_and_that_datasets._read_existing_tat_prefix(
                csv_path, preserve_max_day=2
            )
            self.assertEqual(
                raw,
                "game_day,statement_a,statement_b\n"
                "1, Played for Real Madrid , Played for Chelsea \n"
                "2,Played for Arsenal,Played for Barcelona\n",
            )
            self.assertEqual(cols, ["game_day", "statement_a", "statement_b"])
            self.assertEqual(max_day, 2)
            self.assertEqual(
                used,
                {
                    ("Played for Chelsea", "Played for Real Madrid"),
                    ("Played for Arsenal", "Played for Barcelona"),
                },
            )

            self.assertEqual(
                build_this_and_that_datasets._read_existing_tat_prefix(
                    csv_path, preserve_max_day=0
                ),
                ("", None, 0, set()),
            )


@unittest.skipIf(pd is None, "pandas not installed")
class TestReadExistingCsvPrefixRealPandas(unittest.TestCase):
    """End-to-end tests with real pandas DataFrames (executed in python-pipeline-tests)."""

    def test_real_pandas_slicing_and_transfer_zero_day_guard(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "real_df.csv")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write("game_day,selected_club\n1.0,Arsenal\n2.0,Liverpool\n3.0,Chelsea\n")

            with (
                mock.patch("builtins.open", side_effect=AssertionError("should not open")),
                mock.patch.object(pd, "read_csv", side_effect=AssertionError("should not read")),
            ):
                p0, c0, m0, df0 = build_transfer_datasets._read_existing_csv_prefix(
                    csv_path, preserve_max_day=0
                )
            self.assertEqual((p0, c0, m0), ("", None, 0))
            self.assertIsInstance(df0, pd.DataFrame)
            self.assertTrue(df0.empty)

            p, c, m, df = build_transfer_datasets._read_existing_csv_prefix(
                csv_path, preserve_max_day=2
            )
            self.assertEqual(p, "game_day,selected_club\n1.0,Arsenal\n2.0,Liverpool\n")
            self.assertEqual(c, ["game_day", "selected_club"])
            self.assertEqual(m, 2)
            self.assertIsInstance(df, pd.DataFrame)
            self.assertEqual(df["selected_club"].tolist(), ["Arsenal", "Liverpool"])

    def test_real_pandas_linem_up_json_filter(self):
        import build_linem_up_datasets

        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "linem_up.csv")
            json_path = os.path.join(tmpdir, "linem_up.json")
            with open(csv_path, "w", encoding="utf-8", newline="") as f:
                f.write("game_day,game_id\n1,10\n2,20\n3,30\n")
            with open(json_path, "w", encoding="utf-8") as f:
                json.dump([{"game_day": 1}, {"game_day": 2}, {"game_day": 3}], f)

            p, h, j, m, df = build_linem_up_datasets._read_existing_linem_up_prefix(
                csv_path, json_path, preserve_max_day=2
            )
            self.assertEqual(p, "game_day,game_id\n1,10\n2,20\n")
            self.assertEqual(h, ["game_day", "game_id"])
            self.assertEqual(j, [{"game_day": 1}, {"game_day": 2}])
            self.assertEqual(m, 2)
            self.assertIsInstance(df, pd.DataFrame)
            self.assertEqual(df["game_id"].tolist(), [10, 20])


if __name__ == "__main__":
    unittest.main()

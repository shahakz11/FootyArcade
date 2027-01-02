"""Dataset integrity and deterministic rarity tests for Footy Grid (3x3 daily grid)."""

from __future__ import annotations

import csv
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import build_footy_grid_datasets as fg  # noqa: E402
import fetch_daily  # noqa: E402
from scripts import sync_honours_registry  # noqa: E402
from scripts.verify_daily_puzzles import PuzzleVerifier  # noqa: E402

CSV_PATH = ROOT / "daily_footy_grid_games.csv"
MIN_PLAYERS_PER_CELL = 5
EXPECTED_CYCLE_DAYS = 360


def _has_perfect_9_matching(cell_pid_lists: list[list[str]]) -> bool:
    """Return True iff there exists an assignment of 9 distinct player IDs to the 9 cells."""
    if len(cell_pid_lists) != 9:
        return False
    match_to_cell: dict[str, int] = {}

    def dfs(cell_idx: int, visited: set[str]) -> bool:
        for pid in cell_pid_lists[cell_idx]:
            if pid in visited:
                continue
            visited.add(pid)
            if pid not in match_to_cell or dfs(match_to_cell[pid], visited):
                match_to_cell[pid] = cell_idx
                return True
        return False

    for idx in range(9):
        if not dfs(idx, set()):
            return False
    return len(match_to_cell) == 9


class TestFootyGridDataset(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        assert CSV_PATH.exists(), f"Missing dataset CSV: {CSV_PATH}"
        with CSV_PATH.open("r", encoding="utf-8", newline="") as fh:
            cls.rows = list(csv.DictReader(fh))

    def test_360_sequential_daily_puzzles(self) -> None:
        self.assertEqual(len(self.rows), EXPECTED_CYCLE_DAYS)
        days = [int(r["game_day"]) for r in self.rows]
        self.assertEqual(days, list(range(1, EXPECTED_CYCLE_DAYS + 1)))

    def test_every_puzzle_has_valid_axes_min_5_players_and_perfect_matching(self) -> None:
        for row in self.rows:
            day = int(row["game_day"])
            rows_meta = json.loads(row["rows_json"])
            cols_meta = json.loads(row["cols_json"])
            cells_meta = json.loads(row["cells_json"])

            self.assertEqual(len(rows_meta), 3, f"Day {day}: expected 3 row criteria")
            self.assertEqual(len(cols_meta), 3, f"Day {day}: expected 3 col criteria")
            self.assertEqual(len(cells_meta), 9, f"Day {day}: expected 9 cells")

            axis_ids = [a["id"] for a in rows_meta] + [a["id"] for a in cols_meta]
            self.assertEqual(len(set(axis_ids)), 6, f"Day {day}: duplicate criteria on axes")

            for axis in rows_meta + cols_meta:
                for key in ("id", "type", "label_en", "label_es", "label_pt"):
                    self.assertTrue(
                        str(axis.get(key, "")).strip(),
                        f"Day {day}: missing {key} in axis {axis}",
                    )

            pid_lists: list[list[str]] = []
            for idx, cell in enumerate(cells_meta):
                pids = [str(p).strip() for p in cell.get("player_ids", []) if str(p).strip()]
                self.assertEqual(
                    len(pids),
                    len(set(pids)),
                    f"Day {day} cell {idx}: duplicate player IDs",
                )
                self.assertGreaterEqual(
                    len(pids),
                    MIN_PLAYERS_PER_CELL,
                    f"Day {day} cell {idx}: expected >= {MIN_PLAYERS_PER_CELL} players, got {len(pids)}",
                )
                pid_lists.append(pids)

            self.assertTrue(
                _has_perfect_9_matching(pid_lists),
                f"Day {day}: failed 9-distinct-player bipartite matching",
            )

    def test_load_footy_grid_deterministic_rarity_encoding(self) -> None:
        p1, extra1 = fetch_daily.load_footy_grid(1)
        p1_again, extra1_again = fetch_daily.load_footy_grid(1)
        self.assertEqual(p1, p1_again, "load_footy_grid must be deterministic")
        self.assertEqual(extra1, extra1_again)
        self.assertIsInstance(extra1, dict)

        self.assertEqual(p1["game_day"], 1)
        self.assertEqual(len(p1["rows"]), 3)
        self.assertEqual(len(p1["cols"]), 3)
        self.assertEqual(len(p1["cells"]), 9)
        self.assertEqual(p1["rarity_buckets"], list(fetch_daily.RARITY_BUCKETS))

        for idx, cell in enumerate(p1["cells"]):
            pids = cell["pids"]
            rw = cell["rw"]
            self.assertEqual(len(rw), len(pids), f"Cell {idx}: rw length mismatch")
            self.assertTrue(all(ch.isdigit() for ch in rw), f"Cell {idx}: non-digit rw")
            self.assertEqual(cell["total"], len(pids))

    def test_compiled_html_pages_exist_across_locales_and_archive(self) -> None:
        fb = json.loads((ROOT / "firebase.json").read_text(encoding="utf-8"))
        rewrites = {
            (r.get("source"), r.get("destination"))
            for r in fb.get("hosting", {}).get("rewrites", [])
            if isinstance(r, dict)
        }
        for prefix in ("games", os.path.join("es", "games"), os.path.join("pt", "games")):
            today_path = ROOT / prefix / "footy_grid.html"
            self.assertTrue(today_path.exists(), f"Missing {today_path}")
            url_prefix = "/" + prefix.replace(os.sep, "/")
            self.assertIn(
                (f"{url_prefix}/footy_grid_d*.html", f"{url_prefix}/footy_grid.html"),
                rewrites,
                f"Missing dynamic _d*.html rewrite for {url_prefix}/footy_grid",
            )
            for d in range(1, 8):
                arch_path = ROOT / prefix / f"footy_grid_d{d}.html"
                self.assertFalse(arch_path.exists(), f"Stale static archive page {arch_path}")

    def test_honour_criteria_uses_canonical_player_ids_and_disambiguates_homonyms(self) -> None:
        criteria, _player_meta = fg._build_criteria_catalog(root_dir=str(ROOT))
        crit_by_id = {c["id"]: c["players"] for c in criteria}

        ucl_pids = crit_by_id["honour:ucl_winner"]
        wc_pids = crit_by_id["honour:world_cup_winner"]

        # Genuine champions resolve by canonical entries[].player_id
        for pid in ("5343", "3624", "102017", "34495", "33947", "129473"):
            self.assertIn(pid, ucl_pids, f"Expected UCL winner PID {pid} in honour:ucl_winner")
        for pid in ("5343", "17166", "30421"):
            self.assertIn(pid, wc_pids, f"Expected WC winner PID {pid} in honour:world_cup_winner")

        # Non-winning homonyms must never be bound to honours
        for wrong_pid in ("52391", "451858", "5876", "17166"):
            self.assertNotIn(
                wrong_pid, ucl_pids, f"Non-winning homonym PID {wrong_pid} leaked into ucl_winner"
            )
        for wrong_pid in ("52391", "14129", "102017"):
            self.assertNotIn(
                wrong_pid,
                wc_pids,
                f"Non-winning homonym PID {wrong_pid} leaked into world_cup_winner",
            )

    def test_honour_criteria_fallback_to_names_only_when_entries_absent(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_root = Path(tmpdir)
            (tmp_root / "data").mkdir()

            # Build 20 synthetic players + 1 higher-signal non-winning homonym ("Rafinha")
            players = [
                {
                    "player_id": 999999,
                    "Name": "Rafinha",
                    "Nationality": "Brazil",
                    "MarketValue": 90_000_000,
                },
                {
                    "player_id": 33947,
                    "Name": "Rafinha",
                    "Nationality": "Brazil",
                    "MarketValue": 12_000_000,
                },
                {
                    "player_id": 129473,
                    "Name": "Rafinha",
                    "Nationality": "Brazil",
                    "MarketValue": 28_000_000,
                },
            ]
            for i in range(1, 21):
                players.append(
                    {
                        "player_id": 1000 + i,
                        "Name": f"Player {i}",
                        "Nationality": "Spain",
                        "MarketValue": 10_000_000,
                    }
                )
            (tmp_root / "all_players.json").write_text(json.dumps(players), encoding="utf-8")

            honours_payload = {
                "honours": [
                    {
                        "id": "ucl_winner",
                        "players": ["Rafinha"] + [f"Player {i}" for i in range(1, 21)],
                        "entries": [
                            {"canonical_name": "Rafinha", "player_id": 33947},
                            {"canonical_name": "Rafinha", "player_id": 129473},
                            *[
                                {"canonical_name": f"Player {i}", "player_id": 1000 + i}
                                for i in range(1, 21)
                            ],
                        ],
                    },
                    {
                        # Synthetic fixture without entries list -> falls back to players[]
                        "id": "ballon_dor",
                        "players": ["Rafinha"] + [f"Player {i}" for i in range(1, 21)],
                    },
                ]
            }
            (tmp_root / "data" / "honours_registry.json").write_text(
                json.dumps(honours_payload), encoding="utf-8"
            )
            (tmp_root / "data" / "league_membership_index.json").write_text(
                json.dumps({"competitions": {}}), encoding="utf-8"
            )

            with (
                patch.object(fg, "load_canonical_all_players", return_value=players),
                patch.object(fg, "load_merged_career_db_cached", return_value=({}, {}, {}, {}, {})),
            ):
                criteria, _meta = fg._build_criteria_catalog(root_dir=str(tmp_root))

            crit_by_id = {c["id"]: c["players"] for c in criteria}
            # entries[] present -> uses exact player_ids (33947 & 129473), NOT 999999
            self.assertIn("33947", crit_by_id["honour:ucl_winner"])
            self.assertIn("129473", crit_by_id["honour:ucl_winner"])
            self.assertNotIn("999999", crit_by_id["honour:ucl_winner"])
            # entries[] absent -> synthetic fallback resolves highest-signal homonym (999999)
            self.assertIn("999999", crit_by_id["honour:ballon_dor"])

    def test_sync_honours_registry_deduplicates_by_player_id_not_canonical_name(self) -> None:
        mock_all_players = [
            {
                "player_id": 33947,
                "Name": "Rafinha",
                "Nationality": "Brazil",
                "Position": "Defender",
                "MarketValue": 12_000_000,
            },
            {
                "player_id": 129473,
                "Name": "Rafinha",
                "Nationality": "Brazil",
                "Position": "Midfield",
                "MarketValue": 28_000_000,
            },
        ]
        mock_wd_ucl = [
            {
                "qid": "Q174926",
                "label": "Rafinha",
                "tm_ids": {33947},
                "nationalities": {"Brazil"},
                "birth_year": 1985,
                "position_bucket": "outfield",
            },
            {
                "qid": "Q455611",
                "label": "Rafinha",
                "tm_ids": {129473},
                "nationalities": {"Brazil"},
                "birth_year": 1993,
                "position_bucket": "outfield",
            },
        ]

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            all_players_path = tmp_path / "all_players.json"
            historical_path = tmp_path / "historical_careers.json"
            out_path = tmp_path / "honours_registry.json"
            all_players_path.write_text(json.dumps(mock_all_players), encoding="utf-8")
            historical_path.write_text(json.dumps({}), encoding="utf-8")
            with (
                patch.object(
                    sync_honours_registry,
                    "load_aliases_config",
                    return_value={"player_aliases": {}},
                ),
                patch.object(sync_honours_registry, "get_player_alias_map", return_value={}),
                patch.object(
                    sync_honours_registry,
                    "fetch_mwapi_category_winners",
                    side_effect=lambda cat: mock_wd_ucl if "Champions" in cat else [],
                ),
                patch.object(sync_honours_registry, "fetch_ballon_dor_winners", return_value=[]),
            ):
                payload = sync_honours_registry.sync_honours_registry(
                    all_players_path=str(all_players_path),
                    historical_path=str(historical_path),
                    output_path=str(out_path),
                    strict=True,
                )

            ucl = next(h for h in payload["honours"] if h["id"] == "ucl_winner")
            self.assertEqual(ucl["total_resolved"], 2)
            self.assertEqual(len(ucl["entries"]), 2)
            self.assertEqual(len(ucl["players"]), 2)
            self.assertEqual({e["player_id"] for e in ucl["entries"]}, {33947, 129473})

    def test_all_360_days_honour_cells_match_registry_and_include_rafinha(self) -> None:
        honours_data = json.loads(
            (ROOT / "data" / "honours_registry.json").read_text(encoding="utf-8")
        )
        honour_reg_pids: dict[str, set[str]] = {}
        for h in honours_data.get("honours", []):
            hid = h["id"]
            honour_reg_pids[hid] = {
                pk
                for e in h.get("entries", [])
                if (pk := fg._canonical_pid_key(e.get("player_id"))) is not None
            }

        # Both Rafinhas must exist in data/honours_registry.json under ucl_winner
        self.assertIn("33947", honour_reg_pids["ucl_winner"])
        self.assertIn("129473", honour_reg_pids["ucl_winner"])

        criteria, player_meta = fg._build_criteria_catalog(root_dir=str(ROOT))
        crit_by_id = {c["id"]: c["players"] for c in criteria}

        rafinha_33947_cells = 0
        rafinha_129473_cells = 0
        honour_cells_checked = 0

        for row in self.rows:
            day = int(row["game_day"])
            rows_meta = json.loads(row["rows_json"])
            cols_meta = json.loads(row["cols_json"])
            cells_meta = json.loads(row["cells_json"])
            for idx, cell in enumerate(cells_meta):
                r_idx, c_idx = divmod(idx, 3)
                ra = rows_meta[r_idx]
                ca = cols_meta[c_idx]
                if ra["type"] != "honour" and ca["type"] != "honour":
                    continue
                honour_cells_checked += 1
                h_axis = ra if ra["type"] == "honour" else ca
                o_axis = ca if ra["type"] == "honour" else ra
                hid = h_axis["id"].removeprefix("honour:")
                cell_pids = {str(p).strip() for p in cell.get("player_ids", []) if str(p).strip()}

                # Zero unregistered / wrong homonym player IDs
                unregistered = cell_pids - honour_reg_pids[hid]
                self.assertEqual(
                    unregistered,
                    set(),
                    f"Day {day} cell {idx} ({ra['id']} x {ca['id']}) has unregistered honour PIDs: {unregistered}",
                )

                # Zero missing verified honour winners
                expected = (honour_reg_pids[hid] & set(player_meta)) & crit_by_id[o_axis["id"]]
                missing = expected - cell_pids
                self.assertEqual(
                    missing,
                    set(),
                    f"Day {day} cell {idx} ({ra['id']} x {ca['id']}) missing verified honour PIDs: {missing}",
                )

                if hid == "ucl_winner":
                    if "33947" in cell_pids:
                        rafinha_33947_cells += 1
                    if "129473" in cell_pids:
                        rafinha_129473_cells += 1

        self.assertGreater(honour_cells_checked, 0)
        self.assertGreater(rafinha_33947_cells, 0, "Bayern Rafinha (33947) missing from UCL cells")
        self.assertGreater(
            rafinha_129473_cells, 0, "Barcelona Rafinha (129473) missing from UCL cells"
        )

    def test_audit_footy_grid_fails_when_non_winning_homonym_injected(self) -> None:
        # Pick the first real honour-axis day from daily_footy_grid_games.csv
        target_row = None
        target_cell_idx = None
        for row in self.rows:
            rows_meta = json.loads(row["rows_json"])
            cols_meta = json.loads(row["cols_json"])
            for idx in range(9):
                r_idx, c_idx = divmod(idx, 3)
                if rows_meta[r_idx]["type"] == "honour" or cols_meta[c_idx]["type"] == "honour":
                    target_row = row
                    target_cell_idx = idx
                    break
            if target_row is not None:
                break

        self.assertIsNotNone(target_row)
        assert target_row is not None and target_cell_idx is not None
        day_num = int(target_row["game_day"])

        # Baseline valid row passes with zero ERRORs
        verifier_ok = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier_ok.audit_footy_grid(day_num)
        ok_errors = [i for i in verifier_ok.issues if i["severity"] == "ERROR"]
        self.assertEqual(ok_errors, [], f"Expected zero errors on valid day {day_num}: {ok_errors}")

        # Inject a known non-winning homonym PID (Edmílson 52391) into the honour cell
        corrupted_row = dict(target_row)
        corrupted_cells = json.loads(corrupted_row["cells_json"])
        corrupted_cells[target_cell_idx]["player_ids"] = list(
            corrupted_cells[target_cell_idx]["player_ids"]
        ) + [52391]
        corrupted_row["cells_json"] = json.dumps(corrupted_cells)

        verifier_bad = PuzzleVerifier(fix_mode=False, dry_run=True)
        verifier_bad._footy_grid_rows_by_day = {day_num: corrupted_row}
        verifier_bad.audit_footy_grid(day_num)
        bad_errors = [i for i in verifier_bad.issues if i["severity"] == "ERROR"]
        self.assertTrue(
            any("52391" in i["message"] for i in bad_errors),
            f"Expected audit_footy_grid() to reject injected homonym PID 52391; got: {bad_errors}",
        )


if __name__ == "__main__":
    unittest.main()

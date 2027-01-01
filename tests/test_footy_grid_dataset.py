"""Dataset integrity and deterministic rarity tests for Footy Grid (3x3 daily grid)."""

from __future__ import annotations

import csv
import json
import os
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import fetch_daily  # noqa: E402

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


if __name__ == "__main__":
    unittest.main()

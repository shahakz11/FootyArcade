import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import scripts.verify_daily_puzzles as vdp  # noqa: E402


class TestLeaguePackAiAuditSampling(unittest.TestCase):
    """Unit tests for rotating league-pack sampling, 12-mode Tier 2 adapters, reporting, and CI workflow."""

    def test_deterministic_rotation_across_consecutive_dates_and_weeks(self):
        sample_day1_a, seed1 = vdp.select_league_pack_sample(12, seed_key="2026-12-29")
        sample_day1_b, seed1_b = vdp.select_league_pack_sample(12, seed_key="2026-12-29")
        sample_day2, seed2 = vdp.select_league_pack_sample(12, seed_key="2026-12-30")
        sample_day3, seed3 = vdp.select_league_pack_sample(12, seed_key="2026-12-31")
        sample_wk1, _ = vdp.select_league_pack_sample(12, seed_key="2026-W52")
        sample_wk2, _ = vdp.select_league_pack_sample(12, seed_key="2026-W53")

        self.assertEqual(seed1, "2026-12-29")
        self.assertEqual(seed1_b, "2026-12-29")
        self.assertEqual(seed2, "2026-12-30")
        self.assertEqual(seed3, "2026-12-31")

        ids_day1_a = [(r["game_id"], r["league_puzzle_id"]) for r in sample_day1_a]
        ids_day1_b = [(r["game_id"], r["league_puzzle_id"]) for r in sample_day1_b]
        ids_day2 = [(r["game_id"], r["league_puzzle_id"]) for r in sample_day2]
        ids_day3 = [(r["game_id"], r["league_puzzle_id"]) for r in sample_day3]
        ids_wk1 = [(r["game_id"], r["league_puzzle_id"]) for r in sample_wk1]
        ids_wk2 = [(r["game_id"], r["league_puzzle_id"]) for r in sample_wk2]

        # Identical seed produces identical ordered output
        self.assertEqual(len(ids_day1_a), 12)
        self.assertEqual(ids_day1_a, ids_day1_b)

        # Consecutive dates cover completely disjoint puzzles without state files
        self.assertEqual(set(ids_day1_a) & set(ids_day2), set())
        self.assertEqual(set(ids_day2) & set(ids_day3), set())
        self.assertEqual(set(ids_day1_a) & set(ids_day3), set())

        # Consecutive ISO weeks also cover disjoint puzzles
        self.assertEqual(set(ids_wk1) & set(ids_wk2), set())

        # Every sampled ID matches league:<slug>:<raw_id>
        for _, lp_id in ids_day1_a + ids_day2 + ids_day3:
            slug, raw_id = vdp.parse_league_mode_puzzle_id(lp_id)
            self.assertIsNotNone(slug, f"Invalid namespaced league puzzle ID: {lp_id}")
            self.assertTrue(raw_id, f"Missing raw_id in: {lp_id}")

    def test_high_dispute_league_packs_receive_priority_weight(self):
        high_set = set(vdp.HIGH_DISPUTE_LEAGUE_PACKS)
        std_set = set(vdp.STANDARD_LEAGUE_PACKS)
        expected_high = len(high_set) * vdp.HIGH_DISPUTE_LEAGUE_WEIGHT
        expected_std = len(std_set) * vdp.STANDARD_LEAGUE_WEIGHT
        cycle_size = expected_high + expected_std

        # Over 1 exact cycle (4*2 high + 6*1 standard = 14)
        sample_cycle, _ = vdp.select_league_pack_sample(cycle_size, seed_key="2026-12-29")
        high_count_cycle = sum(1 for r in sample_cycle if r["league_slug"] in high_set)
        std_count_cycle = sum(1 for r in sample_cycle if r["league_slug"] in std_set)
        self.assertEqual(high_count_cycle, expected_high)
        self.assertEqual(std_count_cycle, expected_std)

        # Over the default 12-item batch, high-dispute packs receive a strict majority (>= 7 of 12)
        sample_12, _ = vdp.select_league_pack_sample(12, seed_key="2026-12-29")
        high_count_12 = sum(1 for r in sample_12 if r["league_slug"] in high_set)
        self.assertGreaterEqual(high_count_12, 7)

        # Over a 10-item batch, high-dispute packs still get at least half (>= 5 of 10)
        sample_10, _ = vdp.select_league_pack_sample(10, seed_key="2026-12-29")
        high_count_10 = sum(1 for r in sample_10 if r["league_slug"] in high_set)
        self.assertGreaterEqual(high_count_10, 5)
        # Mode diversity: proportional interleaving spans multiple game modes
        distinct_modes = {r["game_id"] for r in sample_10}
        self.assertGreaterEqual(len(distinct_modes), 5)

    def test_leagues_filter_and_unknown_slug_rejection(self):
        filtered, _ = vdp.select_league_pack_sample(
            6,
            seed_key="2026-12-29",
            leagues_filter="premier-league,world-cup",
        )
        self.assertEqual(len(filtered), 6)
        self.assertTrue(all(r["league_slug"] in {"premier-league", "world-cup"} for r in filtered))

        with self.assertRaises(ValueError):
            vdp.select_league_pack_sample(
                5,
                seed_key="2026-12-29",
                leagues_filter="premier-league,nonexistent-league",
            )

    def test_adapter_maps_all_12_real_league_pack_modes_to_tier2_tasks(self):
        """Every one of the 12 game modes in games/league-packs/premier-league/ maps cleanly to Tier 2 tasks."""
        verifier = vdp.PuzzleVerifier(fix_mode=False, dry_run=True)
        game_meta = {}
        adapted_modes = set()

        for mode in vdp.LEAGUE_PACK_GAME_MODES:
            c0_path = REPO_ROOT / "games" / "league-packs" / "premier-league" / mode / "c0.json"
            self.assertTrue(c0_path.is_file(), f"Missing fixture {c0_path}")
            chunk = json.loads(c0_path.read_text(encoding="utf-8"))
            puzzles = chunk.get("puzzles") or []
            self.assertTrue(puzzles, f"Empty puzzles in {c0_path}")

            adapted = vdp.build_league_pack_tier2_entry(
                "premier-league",
                mode,
                puzzles[0],
                root_dir=str(REPO_ROOT),
                players_by_id=verifier.players_by_id,
            )
            self.assertIsNotNone(adapted, f"Adapter returned None for mode={mode}")
            lp_id, question, summary_str, meta = adapted
            slug, raw_id = vdp.parse_league_mode_puzzle_id(lp_id)
            self.assertEqual(slug, "premier-league")
            self.assertTrue(raw_id)
            self.assertTrue(question)
            self.assertTrue(summary_str)
            self.assertEqual(meta.get("league_puzzle_id"), lp_id)

            # Verify player_chain compact step-1 pool decoding resolved players
            if mode == "player_chain":
                steps = meta.get("steps") or []
                self.assertTrue(steps)
                self.assertGreater(
                    len(steps[0]["valid_players"]),
                    0,
                    "player_chain step 1 compact _pools/ reference must decode valid_players",
                )

            vdp.record_game_meta_entry(game_meta, mode, lp_id, question, summary_str, meta)
            adapted_modes.add(mode)

        self.assertEqual(adapted_modes, set(vdp.LEAGUE_PACK_GAME_MODES))

        tasks = vdp.build_tier2_tasks(game_meta, include_step1=False)
        self.assertGreater(len(tasks), 0)

        # Standard modes must produce valid prompts via build_fact_check_prompts
        standard_tasks = [t for t in tasks if t["kind"] == "standard"]
        pool_tasks = [t for t in tasks if t["kind"] != "standard"]
        self.assertEqual(len(standard_tasks), 8)
        self.assertGreater(len(pool_tasks), 0)

        for task in standard_tasks:
            sys_prompt, user_prompt = vdp.build_fact_check_prompts(
                task["game_id"],
                task["puzzle_num"],
                task["question"],
                task["summary_str"],
            )
            self.assertIn(task["puzzle_num"], user_prompt)
            self.assertIn("Playmaker Football trivia", sys_prompt)

        for task in pool_tasks:
            self.assertIn(
                task["kind"],
                {"player_chain_step", "passport_fc_step", "anyone_but_table", "this_and_that_pool"},
            )
            slug, raw_id = vdp.parse_league_mode_puzzle_id(task["puzzle_num"])
            self.assertEqual(slug, "premier-league")
            self.assertTrue(raw_id)

    def test_execute_tier2_tasks_never_mutates_csv_for_league_pack_ids(self):
        verifier = vdp.PuzzleVerifier(fix_mode=True, dry_run=False)
        sample_pid = next(iter(verifier.players_by_id.keys()))
        canon_name = verifier.players_by_id[sample_pid]["Name"]

        game_meta = {}
        vdp.record_game_meta_entry(
            game_meta,
            "anyone_but",
            "league:premier-league:test-ab-1",
            "[League Pack: premier-league] Excluded player test",
            "Excluded Player: Test Star\n- Table 1 (Played for Arsenal): 1 answers",
            {
                "type": "anyone_but",
                "excluded_player": "Test Star",
                "tables": [
                    {
                        "table_number": 1,
                        "label": "Played for Arsenal",
                        "answers": ["Existing Player"],
                    }
                ],
            },
        )
        vdp.record_game_meta_entry(
            game_meta,
            "top_transfers",
            "league:premier-league:liverpool",
            "[League Pack: premier-league] Top signings for Liverpool?",
            "Target club: Liverpool\n- Test Signing (Club A -> Liverpool, €50,000,000, 2024-07-01)",
            {"type": "standard"},
        )

        pool_result = {
            "status": "complete",
            "confirmed_discrepancy": True,
            "missing_added": [canon_name],
            "suggested_corrections": [
                {
                    "field": "answers (Table 1)",
                    "current": "Missing from Table 1",
                    "correct": canon_name,
                    "reason": "Confirmed by 2 models",
                }
            ],
            "notes": "Missing player confirmed",
        }
        fact_result = {
            "consensus": True,
            "all_factual": False,
            "confirmed_discrepancy": True,
            "primary_model": "gemini-2.5-flash",
            "secondary_model": "gemini-2.5-flash-lite",
            "model1_discrepancies": ["Fee mismatch"],
            "model2_discrepancies": ["Fee mismatch"],
            "suggested_corrections": [
                {
                    "field": "transfer_fee",
                    "current": "50000000",
                    "correct": "55000000",
                    "reason": "Official transfer fee was €55M",
                }
            ],
            "notes": "Both models confirmed fee mismatch",
        }

        with (
            patch.object(vdp, "cross_examine_pool_with_ai", return_value=pool_result) as mock_pool,
            patch.object(vdp, "cross_examine_fact_with_ai", return_value=fact_result) as mock_fact,
            patch.object(vdp, "update_anyone_but_pools") as mock_update_ab,
        ):
            vdp.execute_tier2_tasks(
                verifier,
                game_meta,
                max_workers=1,
                dry_run=False,
                fix_mode=True,
            )

        mock_pool.assert_called_once()
        mock_fact.assert_called_once()
        # Defensive advisory guard: league:* IDs must NEVER trigger daily CSV mutations
        mock_update_ab.assert_not_called()
        self.assertEqual(len(verifier.fixes), 0)

        checked_ids = {c["puzzle_num"] for c in verifier.ai_checks}
        self.assertEqual(
            checked_ids,
            {"league:premier-league:test-ab-1", "league:premier-league:liverpool"},
        )

    def test_cli_league_pack_sample_reports_flagged_reviews_with_namespaced_ids(self):
        captured_webhook = {}

        def _fake_webhook(**kwargs):
            captured_webhook.update(kwargs)
            return True

        def _fake_fact(game_id, puzzle_num, question, summary, **_kwargs):
            return {
                "consensus": True,
                "all_factual": False,
                "confirmed_discrepancy": True,
                "primary_model": "gemini-2.5-flash",
                "secondary_model": "gemini-2.5-flash-lite",
                "model1_discrepancies": ["Test discrepancy"],
                "model2_discrepancies": ["Test discrepancy"],
                "suggested_corrections": [
                    {
                        "field": "transfer_fee",
                        "current": "10000000",
                        "correct": "12000000",
                        "reason": "Mocked factual correction",
                    }
                ],
                "notes": "Mocked discrepancy",
            }

        def _fake_pool(game_id, puzzle_num, step_num, criteria_desc, existing_players, **_kwargs):
            return {
                "status": "complete",
                "confirmed_discrepancy": False,
                "missing_added": [],
                "notes": "Pool verified",
            }

        argv = [
            "verify_daily_puzzles.py",
            "--league-pack-sample",
            "4",
            "--league-pack-seed",
            "2026-12-29",
            "--league-pack-leagues",
            "premier-league",
            "--game",
            "top_transfers",
            "--no-fix",
            "--dry-run",
            "--report-sheet",
            "--exit-zero",
        ]
        with (
            patch.object(sys, "argv", argv),
            patch.object(vdp, "get_gemini_api_key", return_value="fake-key"),
            patch.object(vdp, "get_admin_api_token", return_value="fake-admin-token"),
            patch.object(vdp, "cross_examine_fact_with_ai", side_effect=_fake_fact) as mock_fact,
            patch.object(vdp, "cross_examine_pool_with_ai", side_effect=_fake_pool),
            patch.object(vdp, "send_webhook_report", side_effect=_fake_webhook) as mock_wh,
        ):
            vdp.main()

        self.assertEqual(mock_fact.call_count, 4)
        mock_wh.assert_called_once()
        flagged = captured_webhook.get("flagged_reviews") or []
        self.assertEqual(len(flagged), 4)
        for row in flagged:
            self.assertEqual(row["game_id"], "top_transfers")
            slug, raw_id = vdp.parse_league_mode_puzzle_id(row["puzzle_num"])
            self.assertEqual(slug, "premier-league")
            self.assertTrue(raw_id)
            self.assertEqual(row["field"], "transfer_fee")
        self.assertIn("[League Pack Sample N=4 seed=2026-12-29]", captured_webhook["summary"])
        self.assertTrue(str(captured_webhook["puzzle_num"]).startswith("league:premier-league:"))

    def test_league_pack_workflow_contract_and_daily_workflow_untouched(self):
        lp_wf_path = REPO_ROOT / ".github" / "workflows" / "league_pack_ai_audit.yml"
        self.assertTrue(lp_wf_path.is_file(), "league_pack_ai_audit.yml must exist")
        lp_text = lp_wf_path.read_text(encoding="utf-8")

        self.assertNotIn("\n  push:", lp_text)
        self.assertIn("schedule:", lp_text)
        self.assertRegex(lp_text, r"cron:\s*['\"][^'\"]+['\"]")
        self.assertIn("workflow_dispatch:", lp_text)
        self.assertIn("sample_size:", lp_text)
        self.assertIn("runs-on: ubuntu-latest", lp_text)
        self.assertIn("timeout-minutes: 15", lp_text)
        self.assertIn("GEMINI_API_KEY", lp_text)
        self.assertIn("ADMIN_API_TOKEN", lp_text)
        self.assertIn("GEMINI_AUDIT_MODELS", lp_text)
        self.assertIn("--league-pack-sample", lp_text)
        self.assertIn("--no-fix", lp_text)
        self.assertIn("--report-sheet", lp_text)
        self.assertIn("reports/audit_*.json", lp_text)
        self.assertIn("retention-days: 14", lp_text)
        self.assertIn("github.run_attempt", lp_text)

        # Existing daily_puzzle_ai_audit.yml remains intact
        daily_wf_path = REPO_ROOT / ".github" / "workflows" / "daily_puzzle_ai_audit.yml"
        daily_text = daily_wf_path.read_text(encoding="utf-8")
        self.assertIn(
            'python scripts/verify_daily_puzzles.py --offsets "${OFFSETS}" --no-fix --report-sheet --fail-on-ai-outage',
            daily_text,
        )

    def test_resolve_compact_pool_with_synthetic_delta_file(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            pools_dir = Path(tmpdir) / "games" / "league-packs" / "_pools"
            pools_dir.mkdir(parents=True)
            (pools_dir / "pc_test123.json").write_text(
                json.dumps(
                    {
                        "valid_id_deltas": [10, 5, 100],
                        "valid_custom_ids": ["custom:player:pele-brazil-attack"],
                        "valid_names_no_id": ["Legacy Star"],
                    }
                ),
                encoding="utf-8",
            )
            players_by_id = {
                "10": {"Name": "Player Ten"},
                "15": {"Name": "Player Fifteen"},
                "115": {"Name": "Player OneFifteen"},
                "custom:player:pele-brazil-attack": {"Name": "Pelé"},
            }
            step = {"step_number": 1, "valid_players_pool": {"id": "pc_test123", "v": "test123"}}
            resolved = vdp._resolve_league_pack_player_chain_step_players(
                step, root_dir=tmpdir, players_by_id=players_by_id
            )
            self.assertEqual(
                resolved,
                ["Player Ten", "Player Fifteen", "Player OneFifteen", "Pelé", "Legacy Star"],
            )


if __name__ == "__main__":
    unittest.main()

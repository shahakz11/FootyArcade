"""Regression tests for deploy.yml UTC cron, UTC date parity, --fix offset guard, and archive lang switchers."""

from __future__ import annotations

import ast
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest
from datetime import UTC, datetime
from pathlib import Path
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import fetch_daily
from scripts import deploy_gas, verify_daily_puzzles

DEPLOY_WORKFLOW_PATH = REPO_ROOT / ".github" / "workflows" / "deploy.yml"
FETCH_DAILY_PATH = REPO_ROOT / "fetch_daily.py"
VERIFY_DAILY_PATH = REPO_ROOT / "scripts" / "verify_daily_puzzles.py"
GAMES_JSON_PATH = REPO_ROOT / "games.json"

LANG_SWITCHER_RE = re.compile(
    r'<div\b[^>]*\bid="lang-switcher"[^>]*>(.*?)</div>',
    re.DOTALL | re.IGNORECASE,
)


def _active_games() -> list[dict]:
    games = json.loads(GAMES_JSON_PATH.read_text(encoding="utf-8"))
    return [
        g for g in games if g.get("status") != "coming_soon" and g["id"] in fetch_daily.GAME_LOADERS
    ]


class TestDeployWorkflowSchedule(unittest.TestCase):
    def test_deploy_workflow_consolidates_midnight_cronjob_dispatch_and_stateful_auto_detect_gas(
        self,
    ):
        from scripts import setup_cronjob_org

        workflow_text = DEPLOY_WORKFLOW_PATH.read_text(encoding="utf-8")

        # 1. No duplicate GitHub Actions schedule trigger (consolidated onto cron-job.org at 00:00 UTC)
        self.assertNotRegex(
            workflow_text,
            r"(?m)^  schedule:\s*$",
            "deploy.yml must not declare a duplicate schedule trigger",
        )
        self.assertNotIn("cron: '2 0 * * *'", workflow_text)

        # 2. workflow_dispatch defines optional boolean auto_detect_gas defaulting to false
        self.assertRegex(
            workflow_text,
            r"workflow_dispatch:\n    inputs:\n(?:      .*\n)*?      auto_detect_gas:\n(?:        .*\n)*?        type: boolean\n        required: false\n        default: false",
            "deploy.yml must define optional boolean workflow_dispatch input auto_detect_gas defaulting to false",
        )

        # 3. scripts/setup_cronjob_org.py dispatches deploy.yml at 00:00 UTC with auto_detect_gas="true"
        deploy_specs = [
            spec for spec in setup_cronjob_org.JOB_SPECS if spec.get("workflow") == "deploy.yml"
        ]
        self.assertEqual(len(deploy_specs), 1)
        midnight_spec = deploy_specs[0]
        self.assertEqual(midnight_spec["title"], "⚽ Playmaker 3: Midnight Firebase Deploy")
        self.assertEqual(midnight_spec["schedule"]["timezone"], "UTC")
        self.assertEqual(midnight_spec["schedule"]["hours"], [0])
        self.assertEqual(midnight_spec["schedule"]["minutes"], [0])
        self.assertEqual(
            midnight_spec["body"],
            {"ref": "main", "inputs": {"auto_detect_gas": "true"}},
        )

        # 4. Split concurrency: top-level cancels pull_request only and isolates push/workflow_dispatch per run;
        # pre-deploy jobs cancel superseded pushes while isolating workflow_dispatch via github.run_id;
        # production publishing jobs serialize with cancel-in-progress: false.
        self.assertRegex(
            workflow_text,
            r"(?ms)^concurrency:\n"
            r"  group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.event_name == 'pull_request' && format\('pr-\{0\}', github\.head_ref\) \|\| format\('run-\{0\}', github\.run_id\) \}\}\n"
            r"  cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}$",
            "deploy.yml top-level concurrency must only cancel pull_request runs and isolate non-PR runs by run_id",
        )
        self.assertIn("group: deploy-prod-gas-${{ github.ref }}", workflow_text)
        self.assertIn("group: deploy-prod-outreach-${{ github.ref }}", workflow_text)
        self.assertIn("group: deploy-prod-hosting-${{ github.ref }}", workflow_text)
        self.assertIn("cancel-in-progress: ${{ github.event_name == 'push' }}", workflow_text)
        self.assertIn("cancel-in-progress: false", workflow_text)

        # 5. detect_changes passes DISPATCH_AUTO_DETECT_GAS and delegates to --detect-changes
        detect_start = workflow_text.index("\n  detect_changes:")
        detect_end = workflow_text.index("\n  deploy_gas:", detect_start)
        detect_block = workflow_text[detect_start:detect_end]
        self.assertIn("python3 scripts/deploy_gas.py --detect-changes", detect_block)
        self.assertIn("python3 scripts/deploy_gas_outreach.py --detect-changes", detect_block)
        self.assertEqual(
            detect_block.count("DISPATCH_AUTO_DETECT_GAS: ${{ inputs.auto_detect_gas }}"),
            2,
            "detect_changes must pass DISPATCH_AUTO_DETECT_GAS to both GAS and outreach detect steps",
        )
        self.assertNotIn('"$EVENT_NAME" = "schedule"', detect_block)

        # Unchanged Apps Script files on workflow_dispatch with auto_detect_gas="true" -> False
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.resolve_push_base_sha",
                return_value=("abc1234", "last_successful_deploy"),
            ) as mock_resolve_base,
            mock.patch(
                "scripts.clasp_deploy_utils.list_changed_paths",
                return_value=[],
            ) as mock_list_changed,
        ):
            should_deploy, changed_files, source = deploy_gas.detect_gas_changes(
                event_name="workflow_dispatch",
                current_sha="HEAD",
                before_sha="",
                auto_detect_gas="true",
            )
        self.assertFalse(should_deploy)
        self.assertEqual(changed_files, [])
        self.assertEqual(source, "last_successful_deploy")
        mock_resolve_base.assert_called_once()
        mock_list_changed.assert_called_once()
        self.assertEqual(mock_list_changed.call_args.kwargs["base_sha"], "abc1234")

        # Changed Apps Script files on workflow_dispatch with auto_detect_gas="true" -> True
        with (
            mock.patch(
                "scripts.clasp_deploy_utils.resolve_push_base_sha",
                return_value=("abc1234", "last_successful_deploy"),
            ) as mock_resolve_base,
            mock.patch(
                "scripts.clasp_deploy_utils.list_changed_paths",
                return_value=["google-apps-script.js"],
            ) as mock_list_changed,
        ):
            should_deploy, changed_files, source = deploy_gas.detect_gas_changes(
                event_name="workflow_dispatch",
                current_sha="HEAD",
                before_sha="",
                auto_detect_gas="true",
            )
        self.assertTrue(should_deploy)
        self.assertEqual(changed_files, ["google-apps-script.js"])
        self.assertEqual(source, "last_successful_deploy")
        mock_resolve_base.assert_called_once()
        mock_list_changed.assert_called_once()
        self.assertEqual(mock_list_changed.call_args.kwargs["base_sha"], "abc1234")

        # Manual workflow_dispatch with default auto_detect_gas="false" skips stateful detection
        with mock.patch("scripts.clasp_deploy_utils.resolve_push_base_sha") as mock_resolve_base:
            should_deploy, changed_files, source = deploy_gas.detect_gas_changes(
                event_name="workflow_dispatch",
                current_sha="HEAD",
                before_sha="",
                auto_detect_gas="false",
            )
        self.assertFalse(should_deploy)
        self.assertEqual(changed_files, [])
        self.assertEqual(source, "workflow_dispatch")
        mock_resolve_base.assert_not_called()

        # 6. deploy_gas job only runs when detect_changes outputs deploy_gas == 'true'
        deploy_gas_start = detect_end
        deploy_gas_end = workflow_text.index("\n  compile_and_stage:", deploy_gas_start)
        deploy_gas_block = workflow_text[deploy_gas_start:deploy_gas_end]
        self.assertIn(
            "needs.detect_changes.outputs.deploy_gas == 'true'",
            deploy_gas_block,
        )

        # 7. deploy job runs on non-PR events and allows skipped deploy_gas
        deploy_start = workflow_text.index("\n  deploy:")
        next_job_match = re.search(r"(?m)^  [a-zA-Z0-9_-]+:", workflow_text[deploy_start + 10 :])
        deploy_end = (
            deploy_start + 10 + next_job_match.start() if next_job_match else len(workflow_text)
        )
        deploy_block = workflow_text[deploy_start:deploy_end]
        self.assertIn("github.event_name != 'pull_request'", deploy_block)
        self.assertIn("needs.deploy_gas.result == 'skipped'", deploy_block)


class TestUtcDateParity(unittest.TestCase):
    def _find_naive_datetime_calls(self, path: Path) -> list[tuple[int, str]]:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        findings: list[tuple[int, str]] = []
        for node in ast.walk(tree):
            if not isinstance(node, ast.Call):
                continue
            func = node.func
            if not isinstance(func, ast.Attribute):
                continue
            if not (isinstance(func.value, ast.Name) and func.value.id == "datetime"):
                continue
            if func.attr == "today":
                findings.append((node.lineno, "datetime.today()"))
            elif func.attr == "now" and not node.args and not node.keywords:
                findings.append((node.lineno, "datetime.now()"))
        return findings

    def test_no_naive_local_datetime_calls_in_fetch_or_verifier(self):
        self.assertEqual(
            self._find_naive_datetime_calls(FETCH_DAILY_PATH),
            [],
            "fetch_daily.py must not use naive local datetime.today() or datetime.now()",
        )
        self.assertEqual(
            self._find_naive_datetime_calls(VERIFY_DAILY_PATH),
            [],
            "scripts/verify_daily_puzzles.py must not use naive local datetime.today() or datetime.now()",
        )

    def test_utc_date_parity_across_non_utc_timezones(self):
        probe_code = """
import json
from datetime import UTC, datetime
import fetch_daily
from scripts import build_trivia_and_answers, verify_daily_puzzles

with open("games.json", "r", encoding="utf-8") as f:
    games = [g for g in json.load(f) if g.get("status") != "coming_soon"]

hub_fn = build_trivia_and_answers._default_puzzle_for_offset(".")
results = {}
for g in games:
    gid = g["id"]
    launch = g.get("launchDate", "")
    cycle = g.get("cycleDays")
    fd_pnum, fd_cid = fetch_daily.puzzle_for_offset(0, launch, game_id=gid, cycle_days=cycle)
    vd_pnum, vd_cid = verify_daily_puzzles.calculate_puzzle_num(0, launch, cycle_days=cycle, game_id=gid)
    hub_pnum, hub_cid = hub_fn(0, launch, game_id=gid, cycle_days=cycle)
    results[gid] = {
        "fetch_daily": [fd_pnum, fd_cid],
        "verify_daily": [vd_pnum, vd_cid],
        "answer_hub": [hub_pnum, hub_cid],
    }
print(json.dumps({"utc_date": datetime.now(UTC).date().isoformat(), "games": results}, sort_keys=True))
"""
        outputs = {}
        for tz_name in ("UTC", "Pacific/Kiritimati", "Pacific/Honolulu"):
            env = os.environ.copy()
            env["TZ"] = tz_name
            proc = subprocess.run(
                [sys.executable, "-c", probe_code],
                cwd=REPO_ROOT,
                env=env,
                capture_output=True,
                text=True,
                check=True,
            )
            outputs[tz_name] = json.loads(proc.stdout.strip())

        # All three timezones must agree on UTC date and every game's puzzle IDs
        self.assertEqual(outputs["UTC"], outputs["Pacific/Kiritimati"])
        self.assertEqual(outputs["UTC"], outputs["Pacific/Honolulu"])

        # Within each run, fetch_daily, verify_daily_puzzles, and build_trivia_and_answers must match
        for gid, vals in outputs["UTC"]["games"].items():
            self.assertEqual(
                vals["fetch_daily"],
                vals["answer_hub"],
                f"fetch_daily vs build_trivia_and_answers mismatch for {gid}",
            )
            self.assertEqual(
                vals["verify_daily"],
                vals["fetch_daily"],
                f"verify_daily_puzzles vs fetch_daily mismatch for {gid}",
            )

    def test_utc_boundary_timestamp_matches_across_modules(self):
        # 2026-10-15T23:30:00Z is already 2026-10-16 in UTC+14 and 2026-10-15 in UTC-10.
        fixed_utc_now = datetime(2026, 10, 15, 23, 30, 0, tzinfo=UTC)

        class _FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is None:
                    raise AssertionError("Naive datetime.now() must not be called")
                return fixed_utc_now.astimezone(tz)

            @classmethod
            def today(cls):
                raise AssertionError("Naive datetime.today() must not be called")

        with (
            mock.patch.object(fetch_daily, "datetime", _FrozenDatetime),
            mock.patch.object(verify_daily_puzzles, "datetime", _FrozenDatetime),
        ):
            fd_pnum, fd_cid = fetch_daily.puzzle_for_offset(
                0, "2026-07-27", game_id="top_scorers", cycle_days=360
            )
            vd_pnum, vd_cid = verify_daily_puzzles.calculate_puzzle_num(
                0, "2026-07-27", cycle_days=360, game_id="top_scorers"
            )
            self.assertEqual((fd_pnum, fd_cid), (vd_pnum, vd_cid))
            self.assertIsNotNone(fd_pnum)


class TestVerifyDailyPuzzlesFixOffsetGuard(unittest.TestCase):
    def test_recompile_fixed_games_offset_rules(self):
        sample_games = [{"id": "top_scorers", "maxBackDays": 7}]
        puzzles = {"top_scorers": (149, 46)}

        # Forward offset (+1): must skip compile_game completely
        calls = []
        res = verify_daily_puzzles.recompile_fixed_games(
            sample_games,
            puzzles,
            offset=1,
            compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: calls.append(
                (g["id"], p, day_offset, content_puzzle_id)
            ),
        )
        self.assertEqual(calls, [])
        self.assertEqual(res, [])

        # Today (0): must compile day_offset=0 with distinct chrono_pnum and content_puzzle_id
        calls.clear()
        res_today = verify_daily_puzzles.recompile_fixed_games(
            sample_games,
            puzzles,
            offset=0,
            compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: calls.append(
                (g["id"], p, day_offset, content_puzzle_id)
            ),
        )
        self.assertEqual(calls, [("top_scorers", 149, 0, 46)])
        self.assertEqual(res_today, [("top_scorers", 149, 0, 46)])

        # Past archive (-1 and -7): must compile day_offset=1 and day_offset=7
        for past_off, expected_day_offset in ((-1, 1), (-7, 7)):
            calls.clear()
            verify_daily_puzzles.recompile_fixed_games(
                sample_games,
                puzzles,
                offset=past_off,
                compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: calls.append(
                    (g["id"], p, day_offset, content_puzzle_id)
                ),
            )
            self.assertEqual(calls, [("top_scorers", 149, expected_day_offset, 46)])

        # Outside archive window (-8 > maxBackDays=7): must skip compile_game
        calls.clear()
        verify_daily_puzzles.recompile_fixed_games(
            sample_games,
            puzzles,
            offset=-8,
            compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: calls.append(
                (g["id"], p, day_offset, content_puzzle_id)
            ),
        )
        self.assertEqual(calls, [])

        # Non-integer range string (from --all-days): must skip compile_game
        calls.clear()
        verify_daily_puzzles.recompile_fixed_games(
            sample_games,
            {"top_scorers": "1..360"},
            offset=0,
            compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: calls.append(
                (g["id"], p, day_offset, content_puzzle_id)
            ),
        )
        self.assertEqual(calls, [])

        # Pre-launch (None, None) or non-positive IDs: must skip without raising TypeError
        calls.clear()
        for skipped_val in ((None, None), (None, 46), (149, None), (0, 46), (149, 0)):
            verify_daily_puzzles.recompile_fixed_games(
                sample_games,
                {"top_scorers": skipped_val},
                offset=0,
                compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: calls.append(
                    (g["id"], p, day_offset, content_puzzle_id)
                ),
            )
        self.assertEqual(calls, [])

        # Bare integer must be rejected clearly instead of silently conflating chrono and content IDs
        with self.assertRaises(TypeError):
            verify_daily_puzzles.recompile_fixed_games(
                sample_games,
                {"top_scorers": 46},
                offset=0,
                compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: calls.append(
                    (g["id"], p, day_offset, content_puzzle_id)
                ),
            )

    def test_main_fix_forward_offset_skips_compile_game_and_preserves_d1_archive(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            d1_path = Path(tmpdir) / "top_scorers_d1.html"
            d1_path.write_text("<!-- sentinel d1 archive -->", encoding="utf-8")

            fake_verifier = mock.MagicMock()
            fake_verifier.issues = []
            fake_verifier.fixes = ["fixed entity"]
            fake_verifier.ai_checks = []
            fake_verifier.skipped_league_checks = []
            fake_verifier.audit_supporting_datasets.return_value = 0
            fake_verifier.run_deterministic_audit.return_value = ("q", "s", {})
            fake_verifier.save_fixes.return_value = 1

            with (
                mock.patch.object(
                    sys,
                    "argv",
                    [
                        "verify_daily_puzzles.py",
                        "--fix",
                        "--offset",
                        "1",
                        "--game",
                        "top_scorers",
                        "--no-ai-guard",
                        "--no-report-sheet",
                    ],
                ),
                mock.patch.object(verify_daily_puzzles, "GAMES_JSON", str(GAMES_JSON_PATH)),
                mock.patch.object(
                    verify_daily_puzzles, "PuzzleVerifier", return_value=fake_verifier
                ),
                mock.patch.object(verify_daily_puzzles, "sync_approved_reviews"),
                mock.patch.object(verify_daily_puzzles, "sync_approved_overrides"),
                mock.patch.object(
                    verify_daily_puzzles, "verify_nationality_taxonomy", return_value=[]
                ),
                mock.patch.object(verify_daily_puzzles, "compile_game") as mock_compile,
            ):
                orig_cwd = os.getcwd()
                try:
                    os.chdir(tmpdir)
                    verify_daily_puzzles.main()
                finally:
                    os.chdir(orig_cwd)

            mock_compile.assert_not_called()
            self.assertEqual(d1_path.read_text(encoding="utf-8"), "<!-- sentinel d1 archive -->")

    def test_main_fix_zero_and_negative_offsets_compile_expected_slot(self):
        real_ledger = verify_daily_puzzles.load_schedule_ledger()
        for cli_offset, expected_day_offset in (("0", 0), ("-2", 2)):
            with tempfile.TemporaryDirectory() as tmpdir:
                fake_verifier = mock.MagicMock()
                fake_verifier.issues = []
                fake_verifier.fixes = ["fixed entity"]
                fake_verifier.ai_checks = []
                fake_verifier.skipped_league_checks = []
                fake_verifier.audit_supporting_datasets.return_value = 0
                fake_verifier.run_deterministic_audit.return_value = ("q", "s", {})
                fake_verifier.save_fixes.return_value = 1

                with (
                    mock.patch.object(
                        sys,
                        "argv",
                        [
                            "verify_daily_puzzles.py",
                            "--fix",
                            "--offset",
                            cli_offset,
                            "--game",
                            "top_scorers",
                            "--no-ai-guard",
                            "--no-report-sheet",
                        ],
                    ),
                    mock.patch.object(
                        verify_daily_puzzles, "load_schedule_ledger", return_value=real_ledger
                    ),
                    mock.patch.object(verify_daily_puzzles, "GAMES_JSON", str(GAMES_JSON_PATH)),
                    mock.patch.object(
                        verify_daily_puzzles, "PuzzleVerifier", return_value=fake_verifier
                    ),
                    mock.patch.object(verify_daily_puzzles, "sync_approved_reviews"),
                    mock.patch.object(verify_daily_puzzles, "sync_approved_overrides"),
                    mock.patch.object(
                        verify_daily_puzzles, "verify_nationality_taxonomy", return_value=[]
                    ),
                    mock.patch.object(verify_daily_puzzles, "compile_game") as mock_compile,
                ):
                    orig_cwd = os.getcwd()
                    try:
                        os.chdir(tmpdir)
                        verify_daily_puzzles.main()
                    finally:
                        os.chdir(orig_cwd)

                mock_compile.assert_called_once()
                args_call, kwargs = mock_compile.call_args
                self.assertEqual(kwargs.get("day_offset"), expected_day_offset)
                games_data = json.loads(GAMES_JSON_PATH.read_text(encoding="utf-8"))
                ts_cfg = next(g for g in games_data if g["id"] == "top_scorers")
                expected_chrono, expected_content = verify_daily_puzzles.calculate_puzzle_num(
                    int(cli_offset),
                    ts_cfg.get("launchDate", ""),
                    cycle_days=ts_cfg.get("cycleDays"),
                    game_id="top_scorers",
                )
                self.assertEqual(args_call[1], expected_chrono)
                self.assertEqual(kwargs.get("content_puzzle_id"), expected_content)

    def test_main_fix_manual_puzzle_resolves_scheduled_offset_and_skips_unscheduled(self):
        fixed_utc_now = datetime(2026, 12, 22, 12, 0, 0, tzinfo=UTC)

        class _FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed_utc_now.astimezone(tz) if tz is not None else fixed_utc_now

        fake_ledger = {
            "2026-12-20": {"puzzles": {"top_scorers": 44}},
            "2026-12-22": {"puzzles": {"top_scorers": 46}},
        }

        for manual_puzzle, expected_call in (
            ("44", (147, 2, 44)),
            ("99", None),
        ):
            with tempfile.TemporaryDirectory() as tmpdir:
                fake_verifier = mock.MagicMock()
                fake_verifier.issues = []
                fake_verifier.fixes = ["fixed entity"]
                fake_verifier.ai_checks = []
                fake_verifier.skipped_league_checks = []
                fake_verifier.audit_supporting_datasets.return_value = 0
                fake_verifier.run_deterministic_audit.return_value = ("q", "s", {})
                fake_verifier.save_fixes.return_value = 1

                with (
                    mock.patch.object(
                        sys,
                        "argv",
                        [
                            "verify_daily_puzzles.py",
                            "--fix",
                            "--puzzle",
                            manual_puzzle,
                            "--game",
                            "top_scorers",
                            "--no-ai-guard",
                            "--no-report-sheet",
                        ],
                    ),
                    mock.patch.object(verify_daily_puzzles, "datetime", _FrozenDatetime),
                    mock.patch.object(
                        verify_daily_puzzles, "load_schedule_ledger", return_value=fake_ledger
                    ),
                    mock.patch.object(
                        verify_daily_puzzles,
                        "_load_schedule_ledger_cached",
                        return_value=fake_ledger,
                    ),
                    mock.patch.object(verify_daily_puzzles, "GAMES_JSON", str(GAMES_JSON_PATH)),
                    mock.patch.object(
                        verify_daily_puzzles, "PuzzleVerifier", return_value=fake_verifier
                    ),
                    mock.patch.object(verify_daily_puzzles, "sync_approved_reviews"),
                    mock.patch.object(verify_daily_puzzles, "sync_approved_overrides"),
                    mock.patch.object(
                        verify_daily_puzzles, "verify_nationality_taxonomy", return_value=[]
                    ),
                    mock.patch.object(verify_daily_puzzles, "compile_game") as mock_compile,
                ):
                    orig_cwd = os.getcwd()
                    try:
                        os.chdir(tmpdir)
                        verify_daily_puzzles.main()
                    finally:
                        os.chdir(orig_cwd)

                if expected_call is None:
                    mock_compile.assert_not_called()
                else:
                    mock_compile.assert_called_once()
                    args_call, kwargs = mock_compile.call_args
                    self.assertEqual(
                        (args_call[1], kwargs.get("day_offset"), kwargs.get("content_puzzle_id")),
                        expected_call,
                    )

    def test_main_fix_pre_launch_date_skips_recompilation_without_error(self):
        pre_launch_utc = datetime(2026, 7, 20, 12, 0, 0, tzinfo=UTC)

        class _FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return pre_launch_utc.astimezone(tz) if tz is not None else pre_launch_utc

        with tempfile.TemporaryDirectory() as tmpdir:
            fake_verifier = mock.MagicMock()
            fake_verifier.issues = []
            fake_verifier.fixes = ["fixed entity"]
            fake_verifier.ai_checks = []
            fake_verifier.skipped_league_checks = []
            fake_verifier.audit_supporting_datasets.return_value = 0
            fake_verifier.run_deterministic_audit.return_value = ("q", "s", {})
            fake_verifier.save_fixes.return_value = 1

            with (
                mock.patch.object(
                    sys,
                    "argv",
                    [
                        "verify_daily_puzzles.py",
                        "--fix",
                        "--offset",
                        "0",
                        "--game",
                        "top_scorers",
                        "--no-ai-guard",
                        "--no-report-sheet",
                    ],
                ),
                mock.patch.object(verify_daily_puzzles, "datetime", _FrozenDatetime),
                mock.patch.object(verify_daily_puzzles, "GAMES_JSON", str(GAMES_JSON_PATH)),
                mock.patch.object(
                    verify_daily_puzzles, "PuzzleVerifier", return_value=fake_verifier
                ),
                mock.patch.object(verify_daily_puzzles, "sync_approved_reviews"),
                mock.patch.object(verify_daily_puzzles, "sync_approved_overrides"),
                mock.patch.object(
                    verify_daily_puzzles, "verify_nationality_taxonomy", return_value=[]
                ),
                mock.patch.object(verify_daily_puzzles, "compile_game") as mock_compile,
            ):
                orig_cwd = os.getcwd()
                try:
                    os.chdir(tmpdir)
                    verify_daily_puzzles.main()
                finally:
                    os.chdir(orig_cwd)

            mock_compile.assert_not_called()

    def test_parse_offsets_arg_negative_and_mixed_ranges(self):
        self.assertEqual(
            verify_daily_puzzles.parse_offsets_arg("-7-0", 1),
            [-7, -6, -5, -4, -3, -2, -1, 0],
        )
        self.assertEqual(
            verify_daily_puzzles.parse_offsets_arg("-7--1", 1),
            [-7, -6, -5, -4, -3, -2, -1],
        )
        self.assertEqual(
            verify_daily_puzzles.parse_offsets_arg("-3-2", 1),
            [-3, -2, -1, 0, 1, 2],
        )
        self.assertEqual(
            verify_daily_puzzles.parse_offsets_arg("0-7", 1),
            [0, 1, 2, 3, 4, 5, 6, 7],
        )
        self.assertEqual(verify_daily_puzzles.parse_offsets_arg("-2", 1), [-2])
        self.assertEqual(
            verify_daily_puzzles.parse_offsets_arg("-5--3, 0, 2-3", 1),
            [-5, -4, -3, 0, 2, 3],
        )
        for bad_spec in ("-1--7", "5-2", "0--2", "--2", "-7-", "abc"):
            with self.assertRaises(ValueError, msg=f"Expected ValueError for {bad_spec!r}"):
                verify_daily_puzzles.parse_offsets_arg(bad_spec, 1)

    def test_main_skips_pre_launch_offsets_without_false_freshness_error(self):
        # more_or_less launchDate is 2026-12-19; on 2026-12-21 offsets -7..-3 are pre-launch
        # while -2, -1, 0 resolve to chronological puzzles #1, #2, #3.
        fixed_utc_now = datetime(2026, 12, 21, 12, 0, 0, tzinfo=UTC)

        class _FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed_utc_now.astimezone(tz) if tz is not None else fixed_utc_now

        with tempfile.TemporaryDirectory() as tmpdir:
            fake_verifier = mock.MagicMock()
            fake_verifier.issues = []
            fake_verifier.fixes = []
            fake_verifier.ai_checks = []
            fake_verifier.skipped_league_checks = []
            fake_verifier.audit_supporting_datasets.return_value = 0
            fake_verifier.run_deterministic_audit.return_value = ("q", "s", {})
            fake_verifier.save_fixes.return_value = 0

            with (
                mock.patch.object(
                    sys,
                    "argv",
                    [
                        "verify_daily_puzzles.py",
                        "--offsets=-7-0",
                        "--game",
                        "more_or_less",
                        "--no-ai-guard",
                        "--no-report-sheet",
                    ],
                ),
                mock.patch.object(verify_daily_puzzles, "datetime", _FrozenDatetime),
                mock.patch.object(verify_daily_puzzles, "load_schedule_ledger", return_value={}),
                mock.patch.object(
                    verify_daily_puzzles, "_load_schedule_ledger_cached", return_value={}
                ),
                mock.patch.object(verify_daily_puzzles, "GAMES_JSON", str(GAMES_JSON_PATH)),
                mock.patch.object(
                    verify_daily_puzzles, "PuzzleVerifier", return_value=fake_verifier
                ),
                mock.patch.object(
                    verify_daily_puzzles, "verify_nationality_taxonomy", return_value=[]
                ),
            ):
                orig_cwd = os.getcwd()
                try:
                    os.chdir(tmpdir)
                    verify_daily_puzzles.main()
                finally:
                    os.chdir(orig_cwd)

            audited_pnums = [
                call.args for call in fake_verifier.run_deterministic_audit.call_args_list
            ]
            self.assertEqual(
                audited_pnums,
                [("more_or_less", 1), ("more_or_less", 2), ("more_or_less", 3)],
            )
            fake_verifier.log_issue.assert_not_called()

            # Report should populate puzzles_verified using the first scheduled offset (-2 -> #1)
            report_files = list((Path(tmpdir) / "reports").glob("audit_*.json"))
            self.assertEqual(len(report_files), 1)
            report = json.loads(report_files[0].read_text(encoding="utf-8"))
            self.assertEqual(
                report["puzzles"].get("more_or_less"),
                {"chrono_puzzle_num": 1, "content_id": 1},
            )

    def test_main_fix_multi_offset_recompiles_all_slots_and_refreshes_archive_once(self):
        # On 2026-12-21, more_or_less (launchDate 2026-12-19) has scheduled slots at -2 (#1), -1 (#2), 0 (#3).
        fixed_utc_now = datetime(2026, 12, 21, 12, 0, 0, tzinfo=UTC)

        class _FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return fixed_utc_now.astimezone(tz) if tz is not None else fixed_utc_now

        with tempfile.TemporaryDirectory() as tmpdir:
            fake_verifier = mock.MagicMock()
            fake_verifier.issues = []
            fake_verifier.fixes = ["fixed entity"]
            fake_verifier.ai_checks = []
            fake_verifier.skipped_league_checks = []
            fake_verifier.audit_supporting_datasets.return_value = 0
            fake_verifier.run_deterministic_audit.return_value = ("q", "s", {})
            fake_verifier.save_fixes.return_value = 1

            with (
                mock.patch.object(
                    sys,
                    "argv",
                    [
                        "verify_daily_puzzles.py",
                        "--fix",
                        "--offsets=-7-0",
                        "--game",
                        "more_or_less",
                        "--no-ai-guard",
                        "--no-report-sheet",
                    ],
                ),
                mock.patch.object(verify_daily_puzzles, "datetime", _FrozenDatetime),
                mock.patch.object(verify_daily_puzzles, "load_schedule_ledger", return_value={}),
                mock.patch.object(
                    verify_daily_puzzles, "_load_schedule_ledger_cached", return_value={}
                ),
                mock.patch.object(verify_daily_puzzles, "GAMES_JSON", str(GAMES_JSON_PATH)),
                mock.patch.object(
                    verify_daily_puzzles, "PuzzleVerifier", return_value=fake_verifier
                ),
                mock.patch.object(verify_daily_puzzles, "sync_approved_reviews"),
                mock.patch.object(verify_daily_puzzles, "sync_approved_overrides"),
                mock.patch.object(
                    verify_daily_puzzles, "verify_nationality_taxonomy", return_value=[]
                ),
                mock.patch.object(verify_daily_puzzles, "compile_game") as mock_compile,
                mock.patch.object(
                    verify_daily_puzzles, "export_published_puzzle_archive"
                ) as mock_export,
            ):
                orig_cwd = os.getcwd()
                try:
                    os.chdir(tmpdir)
                    verify_daily_puzzles.main()
                finally:
                    os.chdir(orig_cwd)

            compile_calls = [
                (
                    call.args[0]["id"],
                    call.args[1],
                    call.kwargs.get("day_offset"),
                    call.kwargs.get("content_puzzle_id"),
                )
                for call in mock_compile.call_args_list
            ]
            self.assertEqual(
                compile_calls,
                [
                    ("more_or_less", 1, 2, 1),
                    ("more_or_less", 2, 1, 2),
                    ("more_or_less", 3, 0, 3),
                ],
            )
            # Archive export must be deduplicated to a single call using today's (offset 0) chrono_pnum=3
            mock_export.assert_called_once()
            export_args, export_kwargs = mock_export.call_args
            self.assertEqual(export_args[0]["id"], "more_or_less")
            self.assertEqual(export_args[1], 3)
            self.assertTrue(export_kwargs.get("force"))

    def test_recompile_helpers_refresh_permalink_archive_with_today_pnum_and_force_true(self):
        sample_game = {
            "id": "more_or_less",
            "launchDate": "2026-12-19",
            "cycleDays": 365,
            "maxBackDays": 7,
        }
        compile_calls = []
        export_calls = []

        # Past offset (-2) on 2026-12-24 (today offset 0 -> chrono_pnum=6, past offset -2 -> chrono_pnum=4)
        exported_games = set()
        verify_daily_puzzles.recompile_fixed_games(
            [sample_game],
            {"more_or_less": (4, 4)},
            offset=-2,
            compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: compile_calls.append(
                (g["id"], p, day_offset, content_puzzle_id)
            ),
            export_archive_fn=lambda g, today_pnum, force=False, schedule_ledger=None: (
                export_calls.append((g["id"], today_pnum, force))
            ),
            base_date="2026-12-24",
            schedule_ledger={},
            exported_games=exported_games,
        )
        # Second call for offset 0 sharing exported_games must compile HTML but skip redundant archive export
        verify_daily_puzzles.recompile_fixed_games(
            [sample_game],
            {"more_or_less": (6, 6)},
            offset=0,
            compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: compile_calls.append(
                (g["id"], p, day_offset, content_puzzle_id)
            ),
            export_archive_fn=lambda g, today_pnum, force=False, schedule_ledger=None: (
                export_calls.append((g["id"], today_pnum, force))
            ),
            base_date="2026-12-24",
            schedule_ledger={},
            exported_games=exported_games,
        )
        self.assertEqual(
            compile_calls,
            [("more_or_less", 4, 2, 4), ("more_or_less", 6, 0, 6)],
        )
        self.assertEqual(export_calls, [("more_or_less", 6, True)])

        # recompile_scheduled_days_for_content_id: scheduled content_id exports once with today's pnum=6
        compile_calls.clear()
        export_calls.clear()
        verify_daily_puzzles.recompile_scheduled_days_for_content_id(
            sample_game,
            4,
            base_date="2026-12-24",
            schedule_ledger={},
            compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: compile_calls.append(
                (g["id"], p, day_offset, content_puzzle_id)
            ),
            export_archive_fn=lambda g, today_pnum, force=False, schedule_ledger=None: (
                export_calls.append((g["id"], today_pnum, force))
            ),
        )
        self.assertEqual(compile_calls, [("more_or_less", 4, 2, 4)])
        self.assertEqual(export_calls, [("more_or_less", 6, True)])

        # Unscheduled content_id must skip both compile and archive export
        compile_calls.clear()
        export_calls.clear()
        verify_daily_puzzles.recompile_scheduled_days_for_content_id(
            sample_game,
            99,
            base_date="2026-12-24",
            schedule_ledger={},
            compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: compile_calls.append(
                (g["id"], p, day_offset, content_puzzle_id)
            ),
            export_archive_fn=lambda g, today_pnum, force=False, schedule_ledger=None: (
                export_calls.append((g["id"], today_pnum, force))
            ),
        )
        self.assertEqual(compile_calls, [])
        self.assertEqual(export_calls, [])

        # Passing compile_fn without export_archive_fn must not invoke real export_published_puzzle_archive
        with mock.patch.object(
            verify_daily_puzzles, "export_published_puzzle_archive"
        ) as mock_real_export:
            verify_daily_puzzles.recompile_scheduled_days_for_content_id(
                sample_game,
                4,
                base_date="2026-12-24",
                schedule_ledger={},
                compile_fn=lambda g, p, day_offset=0, content_puzzle_id=None: None,
            )
            mock_real_export.assert_not_called()


class TestArchiveLangSwitcherParity(unittest.TestCase):
    def test_compile_game_preserves_archive_suffix_in_static_lang_switcher_for_all_active_games(
        self,
    ):
        games = _active_games()
        self.assertGreaterEqual(len(games), 11, "Expected at least 11 active games")

        with tempfile.TemporaryDirectory() as tmpdir:
            en_dir = Path(tmpdir) / "games"
            es_dir = Path(tmpdir) / "es" / "games"
            with (
                mock.patch.object(fetch_daily, "OUTPUT_DIR", str(en_dir)),
                mock.patch.object(fetch_daily, "ES_OUTPUT_DIR", str(es_dir)),
            ):
                for game_cfg in games:
                    gid = game_cfg["id"]

                    # Today (day_offset=0): no _d suffix
                    ok_today = fetch_daily.compile_game(
                        game_cfg,
                        puzzle_num=10,
                        day_offset=0,
                        max_back_days=7,
                        content_puzzle_id=10,
                        all_games=games,
                    )
                    self.assertTrue(ok_today, f"compile_game failed for {gid} day_offset=0")
                    for lang, path in (
                        ("en", en_dir / f"{gid}.html"),
                        ("es", es_dir / f"{gid}.html"),
                    ):
                        content = path.read_text(encoding="utf-8")
                        sw = LANG_SWITCHER_RE.search(content)
                        self.assertIsNotNone(sw, f"Missing #lang-switcher in {lang} {gid}.html")
                        assert sw is not None
                        self.assertIn(f'href="/games/{gid}.html"', sw.group(1))
                        self.assertIn(f'href="/es/games/{gid}.html"', sw.group(1))

                    # Archives (day_offset=1 and 7): both EN and ES links must include _d{N}.html
                    for day_off in (1, 7):
                        ok_arch = fetch_daily.compile_game(
                            game_cfg,
                            puzzle_num=10 - day_off,
                            day_offset=day_off,
                            max_back_days=7,
                            content_puzzle_id=10 - day_off,
                            all_games=games,
                        )
                        self.assertTrue(
                            ok_arch, f"compile_game failed for {gid} day_offset={day_off}"
                        )
                        for lang, path, expected_canonical in (
                            (
                                "en",
                                en_dir / f"{gid}_d{day_off}.html",
                                f'<link rel="canonical" href="https://playmaker.best/games/{gid}.html"',
                            ),
                            (
                                "es",
                                es_dir / f"{gid}_d{day_off}.html",
                                f'<link rel="canonical" href="https://playmaker.best/es/games/{gid}.html"',
                            ),
                        ):
                            content = path.read_text(encoding="utf-8")
                            sw = LANG_SWITCHER_RE.search(content)
                            self.assertIsNotNone(
                                sw, f"Missing #lang-switcher in {lang} {gid}_d{day_off}.html"
                            )
                            assert sw is not None
                            self.assertIn(
                                f'href="/games/{gid}_d{day_off}.html"',
                                sw.group(1),
                                f"{lang} {gid}_d{day_off}.html EN switcher link dropped _d{day_off}",
                            )
                            self.assertIn(
                                f'href="/es/games/{gid}_d{day_off}.html"',
                                sw.group(1),
                                f"{lang} {gid}_d{day_off}.html ES switcher link dropped _d{day_off}",
                            )
                            # Canonical and noindex, follow rules must remain unchanged
                            self.assertIn(expected_canonical, content)
                            self.assertIn(
                                '<meta name="robots" content="noindex, follow"/>', content
                            )

    def test_render_game_html_for_locale_es_standalone_preserves_archive_suffix(self):
        games = _active_games()
        game_cfg = next(g for g in games if g["id"] == "top_scorers")
        template_html = fetch_daily.expand_template_partials(
            (REPO_ROOT / "templates" / "top_scorers_template.html").read_text(encoding="utf-8"),
            game_cfg,
        )
        es_html = fetch_daily.render_game_html_for_locale(
            template_html,
            game_cfg,
            "es",
            puzzle_num=10,
            is_back_in_time=True,
            all_games=games,
            day_offset=3,
        )
        sw = LANG_SWITCHER_RE.search(es_html)
        self.assertIsNotNone(sw)
        assert sw is not None
        self.assertIn('href="/games/top_scorers_d3.html"', sw.group(1))
        self.assertIn('href="/es/games/top_scorers_d3.html"', sw.group(1))


class TestMonotonicPuzzleNumbersCycleBoundary(unittest.TestCase):
    def test_resolve_game_puzzle_ids_monotonic_chrono_wrapped_content(self):
        """Simulates 2027-07-21, 2027-07-22, and 2027-07-23 across resolve_game_puzzle_ids."""
        from scripts.schedule_resolver import resolve_game_puzzle_ids

        # Without ledger overrides, chrono_pnum increments 360 -> 361 -> 362 while content_id wraps 360 -> 1 -> 2
        self.assertEqual(
            resolve_game_puzzle_ids("top_transfers", target_date="2027-07-21", schedule_ledger={}),
            (360, 360),
        )
        self.assertEqual(
            resolve_game_puzzle_ids("top_transfers", target_date="2027-07-22", schedule_ledger={}),
            (361, 1),
        )
        self.assertEqual(
            resolve_game_puzzle_ids("top_transfers", target_date="2027-07-23", schedule_ledger={}),
            (362, 2),
        )

        # Ledger override applies on/after cutover while keeping chrono_pnum monotonic
        custom_ledger = {
            "2027-07-22": {"puzzles": {"top_transfers": 77}},
            "2027-07-23": {"puzzles": {"top_transfers": 88}},
        }
        self.assertEqual(
            resolve_game_puzzle_ids(
                "top_transfers", target_date="2027-07-22", schedule_ledger=custom_ledger
            ),
            (361, 77),
        )
        self.assertEqual(
            resolve_game_puzzle_ids(
                "top_transfers", target_date="2027-07-23", schedule_ledger=custom_ledger
            ),
            (362, 88),
        )

        # Pre-cutover immutability preserved (< 2026-09-16)
        pre_cutover_ledger = {"2026-08-10": {"puzzles": {"top_transfers": 250}}}
        self.assertEqual(
            resolve_game_puzzle_ids(
                "top_transfers", target_date="2026-08-10", schedule_ledger=pre_cutover_ledger
            ),
            (15, 15),
        )

    def test_export_published_puzzle_archive_retains_p1_to_p360_on_day_361(self):
        """Day 361 export removes zero files from p1..p360 and writes p361.json with wrapped puzzleId."""
        games = _active_games()
        tt_cfg = next(g for g in games if g["id"] == "top_transfers")

        with tempfile.TemporaryDirectory() as tmpdir:
            archive_dir = Path(tmpdir) / "puzzles" / "top_transfers"
            day360_stats = fetch_daily.export_published_puzzle_archive(
                tt_cfg,
                today_puzzle_num=360,
                output_dir=tmpdir,
                force=False,
                schedule_ledger={},
            )
            self.assertEqual(day360_stats["written"], 360)

            stats = fetch_daily.export_published_puzzle_archive(
                tt_cfg,
                today_puzzle_num=361,
                output_dir=tmpdir,
                force=False,
                schedule_ledger={},
            )
            self.assertEqual(stats["removed"], 0)
            self.assertEqual(stats["skipped"], 360)
            self.assertEqual(stats["written"], 1)

            for existing_num in range(1, 361):
                self.assertTrue((archive_dir / f"p{existing_num}.json").is_file())

            p361 = json.loads((archive_dir / "p361.json").read_text(encoding="utf-8"))
            expected_p1_data, _ = fetch_daily.load_top_transfers(1)
            self.assertEqual(p361["puzzleNum"], 361)
            self.assertEqual(p361["puzzleId"], 1)
            self.assertEqual(p361["data"], expected_p1_data)


class TestDay7PermalinkBridge(unittest.TestCase):
    def test_inject_static_day_nav_hrefs_bridges_d7_to_permalink_and_disables_at_p1(self):
        sample_html = (
            '<a id="nav-back-btn" class="hidden" title="Prev">Prev</a>'
            '<a id="nav-front-btn" class="hidden" title="Next">Next</a>'
        )
        # off == max_back (7) with puzzle_num > 1 -> bridges to _p{p_num - 1}.html
        bridged = fetch_daily.inject_static_day_nav_hrefs(
            sample_html,
            game_id="top_transfers",
            day_offset=7,
            max_back_days=7,
            puzzle_num=25,
        )
        self.assertIn('id="nav-back-btn" href="top_transfers_p24.html"', bridged)
        self.assertNotIn('id="nav-back-btn" aria-disabled="true"', bridged)
        self.assertIn('id="nav-front-btn" href="top_transfers_d6.html"', bridged)

        # off == max_back (7) with puzzle_num == 1 -> disabled with aria-disabled="true"
        disabled = fetch_daily.inject_static_day_nav_hrefs(
            sample_html,
            game_id="more_or_less",
            day_offset=7,
            max_back_days=7,
            puzzle_num=1,
        )
        self.assertIn('id="nav-back-btn" aria-disabled="true" tabindex="-1"', disabled)
        self.assertNotIn("more_or_less_p0.html", disabled)
        self.assertIn('id="nav-front-btn" href="more_or_less_d6.html"', disabled)

    def test_all_compiled_en_and_es_d7_pages_have_valid_static_back_bridge(self):
        games = _active_games()
        self.assertEqual(len(games), 14)
        fb = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        rewrites = {
            (r.get("source"), r.get("destination"))
            for r in fb.get("hosting", {}).get("rewrites", [])
            if isinstance(r, dict)
        }
        back_tag_re = re.compile(r'<a\b[^>]*\bid=["\']nav-back-btn["\'][^>]*>', re.IGNORECASE)

        for game_cfg in games:
            gid = game_cfg["id"]
            for prefix, rel_dir in (
                ("/games", REPO_ROOT / "games"),
                ("/es/games", REPO_ROOT / "es" / "games"),
                ("/pt/games", REPO_ROOT / "pt" / "games"),
            ):
                self.assertIn(
                    (f"{prefix}/{gid}_d*.html", f"{prefix}/{gid}.html"),
                    rewrites,
                    f"Missing dynamic _d*.html rewrite for {prefix}/{gid}",
                )
                self.assertFalse(
                    (rel_dir / f"{gid}_d7.html").exists(),
                    f"Stale static archive file must not exist: {rel_dir / f'{gid}_d7.html'}",
                )
                path = rel_dir / f"{gid}.html"
                self.assertTrue(path.is_file(), f"Missing compiled {path}")
                html = path.read_text(encoding="utf-8")
                m_tag = back_tag_re.search(html)
                self.assertIsNotNone(m_tag, f"Missing #nav-back-btn in {path}")
                assert m_tag is not None
                self.assertIn(f'href="{gid}_d1.html"', m_tag.group(0))

    def test_strip_patterns_remove_stale_puzzle_date_declarations_for_all_12_games(self):
        games = _active_games()
        self.assertEqual(len(games), 14)
        sample = (
            '<script id="daily-game-data">\n'
            "        const PUZZLE_NUMBER    = 150;\n"
            "        const PUZZLE_ID        = 150;\n"
            '        const PUZZLE_DATE      = "2026-12-20";\n'
            "        window.PUZZLE_DATE     = PUZZLE_DATE;\n"
            "        const IS_BACK_IN_TIME  = false;\n"
            "</script>"
        )
        for game_cfg in games:
            gid = game_cfg["id"]
            patterns = fetch_daily.STRIP_PATTERNS.get(gid, [])
            stripped = sample
            for pat in patterns:
                stripped = re.sub(pat, "", stripped)
            self.assertNotIn(
                "PUZZLE_DATE",
                stripped,
                f"STRIP_PATTERNS[{gid!r}] must remove both const PUZZLE_DATE and window.PUZZLE_DATE",
            )

    def test_all_12_compiled_games_emit_valid_iso_puzzle_date_across_locales(self):
        games = _active_games()
        self.assertEqual(len(games), 14)
        iso_const_re = re.compile(r'const\s+PUZZLE_DATE\s*=\s*"(\d{4}-\d{2}-\d{2})";')
        win_assign_re = re.compile(r"window\.PUZZLE_DATE\s*=\s*PUZZLE_DATE;")

        for game_cfg in games:
            gid = game_cfg["id"]
            for rel_dir in (
                REPO_ROOT / "games",
                REPO_ROOT / "es" / "games",
                REPO_ROOT / "pt" / "games",
            ):
                path = rel_dir / f"{gid}.html"
                self.assertTrue(path.is_file(), f"Missing compiled {path}")
                html = path.read_text(encoding="utf-8")
                self.assertIsNotNone(
                    iso_const_re.search(html),
                    f"{path} must emit const PUZZLE_DATE = 'YYYY-MM-DD';",
                )
                self.assertIsNotNone(
                    win_assign_re.search(html),
                    f"{path} must emit window.PUZZLE_DATE = PUZZLE_DATE;",
                )

    def test_main_cleans_up_stale_pt_back_in_time_archive_files(self):
        """When pnum_past is None for a back-in-time offset, fetch_daily.main() deletes stale EN, ES, and PT archive files."""
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            en_dir = tmp / "games"
            es_dir = tmp / "es" / "games"
            pt_dir = tmp / "pt" / "games"
            for d in (en_dir, es_dir, pt_dir):
                d.mkdir(parents=True, exist_ok=True)

            gid = "top_transfers"
            stale_en = en_dir / f"{gid}_d1.html"
            stale_es = es_dir / f"{gid}_d1.html"
            stale_pt = pt_dir / f"{gid}_d1.html"
            for p in (stale_en, stale_es, stale_pt):
                p.write_text("<html>stale</html>", encoding="utf-8")

            fake_games = [
                {
                    "id": gid,
                    "name": "Top Transfers",
                    "name_es": "Top Fichajes",
                    "status": "live",
                    "startDate": "2026-12-20",
                    "startNumber": 1,
                }
            ]

            games_json_path = tmp / "games.json"
            games_json_path.write_text(json.dumps(fake_games), encoding="utf-8")

            def _fake_puzzle_for_offset(off, **_kwargs):
                return (1, 1) if off == 0 else (None, None)

            with (
                mock.patch.object(
                    sys, "argv", ["fetch_daily.py", "--game", gid, "--max-back-days", "1"]
                ),
                mock.patch.object(fetch_daily, "GAMES_JSON", str(games_json_path)),
                mock.patch.object(fetch_daily, "OUTPUT_DIR", str(en_dir)),
                mock.patch.object(fetch_daily, "ES_OUTPUT_DIR", str(es_dir)),
                mock.patch.object(fetch_daily, "PT_OUTPUT_DIR", str(pt_dir)),
                mock.patch.object(
                    fetch_daily, "puzzle_for_offset", side_effect=_fake_puzzle_for_offset
                ),
                mock.patch.object(fetch_daily, "export_static_libraries"),
                mock.patch.object(fetch_daily, "verify_puzzle_entity_integrity", return_value=[]),
                mock.patch.object(fetch_daily, "compile_game", return_value=(None, None)),
                mock.patch.object(
                    fetch_daily,
                    "export_published_puzzle_archive",
                    return_value={"written": 0, "skipped": 0, "removed": 0},
                ),
                mock.patch.object(fetch_daily, "load_schedule_ledger", return_value={}),
                mock.patch.object(fetch_daily, "load_game_cycle_days", return_value={}),
            ):
                fetch_daily.main()

            self.assertFalse(stale_en.exists(), "Stale EN _d1 archive must be removed")
            self.assertFalse(stale_es.exists(), "Stale ES _d1 archive must be removed")
            self.assertFalse(stale_pt.exists(), "Stale PT _d1 archive must be removed")


if __name__ == "__main__":
    unittest.main()

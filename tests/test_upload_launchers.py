"""Unit tests for the shared upload launcher helper and root macOS .command wrappers."""

from __future__ import annotations

import json
import os
import shutil
import stat
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
COMMON_HELPER = REPO_ROOT / "scripts" / "upload_launcher_common.sh"

LAUNCHER_SPECS: tuple[dict[str, object], ...] = (
    {
        "filename": "UploadEveningShort.command",
        "title": "   ⚽  PLAYMAKER — EVENING SHORT UPLOAD (TRANSFER DESTINATION)",
        "banner_lines": (
            "1. Checks YouTube Channel & Instagram Account",
            "2. Renders 9:16 vertical video with commentary & SFX",
            "3. Uploads LIVE IMMEDIATELY to YouTube Shorts & Instagram Reels",
        ),
        "prompt": (
            "Press [Enter] to render & upload Transfer Destination LIVE now "
            "(or Ctrl+C to cancel)..."
        ),
        "sync_secrets": False,
        "uploader_args": ["--evening"],
    },
    {
        "filename": "UploadMiddayShort.command",
        "title": "    ⚽  PLAYMAKER — MIDDAY SHORT UPLOAD (TOP TRANSFERS)",
        "banner_lines": (
            "1. Checks YouTube Channel & Instagram Account",
            "2. Renders 9:16 vertical video with commentary & SFX",
            "3. Uploads LIVE IMMEDIATELY to YouTube Shorts & Instagram Reels",
        ),
        "prompt": (
            "Press [Enter] to render & upload Top Transfers LIVE now (or Ctrl+C to cancel)..."
        ),
        "sync_secrets": False,
        "uploader_args": ["--midday"],
    },
    {
        "filename": "UploadMorningCareerFlight.command",
        "title": "   ✈️🌍  PLAYMAKER — MORNING CAREER FLIGHT MAP SHORT",
        "banner_lines": (
            "1. Checks YouTube Channel & Instagram Business Account",
            "2. Resolves n-2 Transfer Destination in chronological sequence",
            "3. Renders 3D Globe Flight Animation (great-circle arcs, badges, SFX)",
            "4. Uploads LIVE to YouTube Shorts & Instagram Reels with rich SEO",
        ),
        "prompt": (
            "Press [Enter] to render & upload Career Flight Short LIVE now (or Ctrl+C to cancel)..."
        ),
        "sync_secrets": False,
        "uploader_args": ["--mode", "career_flight"],
    },
    {
        "filename": "UploadTodayShorts.command",
        "title": "    ⚽  PLAYMAKER — DAILY SHORTS & REELS LIVE PIPELINE",
        "banner_lines": (
            "1. Checks YouTube Channel & Instagram Business Account",
            "2. Renders 9:16 vertical videos with high-energy audio",
            "3. Uploads LIVE IMMEDIATELY (no queue delays / no sample pool starvation)",
            "   • Midday: Top Transfers",
            "   • Evening: Transfer Destination",
        ),
        "prompt": "Press [Enter] to start batch render & upload (or Ctrl+C to cancel)...",
        "sync_secrets": True,
        "uploader_args": [],
    },
)

STUB_SCRIPT_TEMPLATE = textwrap.dedent(
    """\
    import json
    import os
    import sys

    log_path = os.environ["LAUNCHER_TEST_LOG"]
    with open(log_path, "a", encoding="utf-8") as fh:
        fh.write(
            json.dumps(
                {
                    "script": os.path.basename(__file__),
                    "args": sys.argv[1:],
                    "cwd": os.getcwd(),
                    "zshrc_loaded": os.environ.get("TEST_ZSHRC_LOADED", ""),
                }
            )
            + "\\n"
        )
    exit_code = int(os.environ.get("__EXIT_ENV__", "0"))
    sys.exit(exit_code)
    """
)


class TestUploadLaunchers(unittest.TestCase):
    """Verify executable bits, bash syntax, and stubbed execution for upload launchers."""

    def test_executable_bits_set(self) -> None:
        all_scripts = [COMMON_HELPER] + [
            REPO_ROOT / str(spec["filename"]) for spec in LAUNCHER_SPECS
        ]
        for script_path in all_scripts:
            with self.subTest(script=script_path.name):
                self.assertTrue(script_path.is_file(), f"Missing script: {script_path}")
                mode = script_path.stat().st_mode
                self.assertTrue(
                    bool(mode & stat.S_IXUSR),
                    f"{script_path} must have user executable bit set",
                )
                self.assertTrue(
                    os.access(script_path, os.X_OK),
                    f"{script_path} must be executable",
                )

    def test_bash_syntax_valid(self) -> None:
        all_scripts = [COMMON_HELPER] + [
            REPO_ROOT / str(spec["filename"]) for spec in LAUNCHER_SPECS
        ]
        for script_path in all_scripts:
            with self.subTest(script=script_path.name):
                result = subprocess.run(
                    ["bash", "-n", str(script_path)],
                    capture_output=True,
                    text=True,
                    check=False,
                )
                self.assertEqual(
                    result.returncode,
                    0,
                    f"bash -n failed for {script_path}: {result.stderr}",
                )

    def _run_stubbed_launcher(
        self,
        filename: str,
        *,
        yt_exit: int = 0,
        ig_exit: int = 0,
    ) -> tuple[subprocess.CompletedProcess[str], list[dict[str, object]], Path]:
        with tempfile.TemporaryDirectory(prefix="footy arcade test ") as tmp_root:
            workspace = Path(tmp_root) / "Playmaker Repo"
            scripts_dir = workspace / "scripts"
            scripts_dir.mkdir(parents=True)

            shutil.copy2(COMMON_HELPER, scripts_dir / "upload_launcher_common.sh")
            launcher_copy = workspace / filename
            shutil.copy2(REPO_ROOT / filename, launcher_copy)

            stub_files = {
                "youtube_uploader.py": "STUB_YT_EXIT",
                "instagram_uploader.py": "STUB_IG_EXIT",
                "sync_secrets_to_github.py": "STUB_SYNC_EXIT",
                "upload_daily_shorts.py": "STUB_UPLOAD_EXIT",
            }
            for stub_name, exit_env in stub_files.items():
                (scripts_dir / stub_name).write_text(
                    STUB_SCRIPT_TEMPLATE.replace("__EXIT_ENV__", exit_env),
                    encoding="utf-8",
                )

            fake_home = Path(tmp_root) / "home"
            fake_home.mkdir()
            (fake_home / ".zshrc").write_text(
                'export TEST_ZSHRC_LOADED="yes"\n',
                encoding="utf-8",
            )

            log_file = Path(tmp_root) / "invocations.jsonl"
            env = os.environ.copy()
            env.update(
                {
                    "HOME": str(fake_home),
                    "LAUNCHER_TEST_LOG": str(log_file),
                    "STUB_YT_EXIT": str(yt_exit),
                    "STUB_IG_EXIT": str(ig_exit),
                }
            )

            result = subprocess.run(
                [str(launcher_copy)],
                cwd=tmp_root,
                input="\n\n",
                capture_output=True,
                text=True,
                env=env,
                check=False,
            )
            calls = [
                json.loads(line)
                for line in log_file.read_text(encoding="utf-8").splitlines()
                if line.strip()
            ]
            return result, calls, workspace.resolve()

    def test_all_launchers_execution_order_and_banners(self) -> None:
        for spec in LAUNCHER_SPECS:
            filename = str(spec["filename"])
            with self.subTest(launcher=filename):
                wrapper_text = (REPO_ROOT / filename).read_text(encoding="utf-8")
                self.assertIn(str(spec["prompt"]), wrapper_text)
                self.assertIn("upload_launcher_common.sh", wrapper_text)

                result, calls, resolved_workspace = self._run_stubbed_launcher(filename)
                self.assertEqual(
                    result.returncode,
                    0,
                    f"{filename} exited {result.returncode}: stderr={result.stderr}",
                )

                self.assertIn(str(spec["title"]), result.stdout)
                for line in spec["banner_lines"]:  # type: ignore[attr-defined]
                    self.assertIn(str(line), result.stdout)
                self.assertIn("Finished! Press any key to close this window...", result.stdout)

                expected_calls = [
                    ("youtube_uploader.py", ["--channel"]),
                    ("instagram_uploader.py", ["--check"]),
                ]
                if spec["sync_secrets"]:
                    expected_calls.append(("sync_secrets_to_github.py", []))
                expected_calls.append(
                    ("upload_daily_shorts.py", list(spec["uploader_args"]))  # type: ignore[arg-type]
                )

                actual_calls = [(call["script"], call["args"]) for call in calls]
                self.assertEqual(actual_calls, expected_calls)

                for call in calls:
                    self.assertEqual(Path(str(call["cwd"])).resolve(), resolved_workspace)
                    self.assertEqual(call["zshrc_loaded"], "yes")

    def test_auth_check_failures_warn_and_continue(self) -> None:
        result, calls, _ = self._run_stubbed_launcher(
            "UploadEveningShort.command",
            yt_exit=1,
            ig_exit=1,
        )
        self.assertEqual(result.returncode, 0, f"stderr={result.stderr}")
        self.assertIn(
            "⚠️ Setup required: Browser will open once for YouTube authentication.",
            result.stdout,
        )
        self.assertIn(
            "⚠️ Instagram check failed. Please check private/instagram_config.json.",
            result.stdout,
        )
        self.assertEqual(
            [(call["script"], call["args"]) for call in calls],
            [
                ("youtube_uploader.py", ["--channel"]),
                ("instagram_uploader.py", ["--check"]),
                ("upload_daily_shorts.py", ["--evening"]),
            ],
        )

    def test_common_helper_rejects_missing_required_args(self) -> None:
        result = subprocess.run(
            [str(COMMON_HELPER), "--unknown-flag"],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(result.returncode, 2)
        self.assertIn("Unknown argument", result.stderr)

        missing_required = subprocess.run(
            [str(COMMON_HELPER), "--title", "Only Title"],
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(missing_required.returncode, 2)
        self.assertIn("Usage:", missing_required.stderr)


if __name__ == "__main__":
    unittest.main()

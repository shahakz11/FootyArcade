"""Repository hygiene and dead-file regression tests.

Ensures deleted mockups, Firebase cache artifacts, root preview JPEGs, dead root
scratch files, and unreferenced assets do not reappear in the repository or git
index, and verifies gitignore and preview output guardrails remain intact.

Uses only the Python standard library so it runs in lightweight CI jobs.
"""

from __future__ import annotations

import subprocess
import unittest
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

BLOCKED_PATHS: tuple[str, ...] = (
    ".firebase/hosting..cache",
    "mockups",
    "appsscript.json",
    "Copy of Welcome To Colab.ipynb",
    "test_players.csv",
    "test_sheet.csv",
    "assets/playmaker_full_logo.png",
    "assets/playmaker_logo_transparent.png",
    "assets/camp_nou_aerial.jpg",
    "assets/camp_nou_full.jpg",
    "assets/map/earth_lights_2048.png",
)

REQUIRED_KEPT_PATHS: tuple[str, ...] = (
    "gas/appsscript.json",
    "assets/map/earth_day_2048.jpg",
    "assets/map/airplane.png",
    "assets/map/car.png",
)


class TestRepoHygiene(unittest.TestCase):
    def test_blocked_files_and_directories_do_not_exist(self):
        for rel_path in BLOCKED_PATHS:
            target = REPO_ROOT / rel_path
            self.assertFalse(
                target.exists(),
                f"Blocked dead artifact must not exist in repository: {rel_path}",
            )

        root_previews = sorted(p.name for p in REPO_ROOT.glob("preview_career_flight_*.jpg"))
        self.assertEqual(
            root_previews,
            [],
            f"Root preview_career_flight_*.jpg files must not exist: {root_previews}",
        )

    def test_blocked_files_are_not_tracked_in_git(self):
        if not (REPO_ROOT / ".git").exists():
            self.skipTest(".git directory not present")

        patterns = [
            ".firebase/",
            "mockups/",
            "appsscript.json",
            "Copy of Welcome To Colab.ipynb",
            "test_players.csv",
            "test_sheet.csv",
            "preview_career_flight_*.jpg",
            "assets/playmaker_full_logo.png",
            "assets/playmaker_logo_transparent.png",
            "assets/camp_nou_aerial.jpg",
            "assets/camp_nou_full.jpg",
            "assets/map/earth_lights_2048.png",
        ]
        result = subprocess.run(
            ["git", "ls-files", "--", *patterns],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            check=True,
        )
        tracked = [line for line in result.stdout.splitlines() if line.strip()]
        self.assertEqual(
            tracked,
            [],
            f"Blocked files must not be tracked in git: {tracked}",
        )

    def test_gitignore_blocks_firebase_cache_and_preview_images(self):
        gitignore_lines = {
            line.strip()
            for line in (REPO_ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
            if line.strip() and not line.strip().startswith("#")
        }
        self.assertIn(".firebase/", gitignore_lines)
        self.assertIn("preview_career_flight_*.jpg", gitignore_lines)

    def test_career_flight_preview_writes_to_output_shorts(self):
        source = (REPO_ROOT / "render_career_flight_short.py").read_text(encoding="utf-8")
        self.assertIn('os.path.join(BASE_DIR, "output_shorts")', source)
        self.assertIn('os.path.join(preview_dir, f"preview_career_flight_{sanitized}.jpg")', source)
        self.assertNotIn('os.path.join(BASE_DIR, f"preview_career_flight_{sanitized}.jpg")', source)

    def test_required_runtime_assets_remain_present(self):
        for rel_path in REQUIRED_KEPT_PATHS:
            target = REPO_ROOT / rel_path
            self.assertTrue(
                target.is_file(),
                f"Required asset must remain intact: {rel_path}",
            )


if __name__ == "__main__":
    unittest.main()

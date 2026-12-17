"""Tests for scripts/stage_hosting_dist.py and Firebase Hosting allowlist staging."""

import json
import os
import tempfile
import unittest
from pathlib import Path

from scripts.stage_hosting_dist import (
    ALLOWED_PUBLIC_DIRS,
    ALLOWED_ROOT_FILES,
    FORBIDDEN_EXTENSIONS,
    main,
    stage_hosting_dist,
    verify_staged_dist,
)

REPO_ROOT = Path(__file__).resolve().parent.parent


class TestStageHostingDist(unittest.TestCase):
    def test_stage_real_repo_and_verify(self):
        """Staging the real repository populates only allowlisted public files and passes verification."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            stage_hosting_dist(repo_root=REPO_ROOT, dist_dir=dist_dir)

            errors, stats = verify_staged_dist(dist_dir)
            self.assertEqual(errors, [], f"Unexpected verification errors: {errors}")
            self.assertGreater(stats["files"], 100)
            self.assertGreater(stats["sitemap_routes"], 20)
            self.assertGreater(stats["sw_assets"], 5)

            # Confirm all 12 core root files plus about.html and offline.html exist
            for fname in ALLOWED_ROOT_FILES:
                self.assertTrue((dist_dir / fname).is_file(), f"Missing {fname} in dist/")

            # Confirm all public directories exist
            for dname in ALLOWED_PUBLIC_DIRS:
                self.assertTrue((dist_dir / dname).is_dir(), f"Missing {dname}/ in dist/")

            # Confirm internal directories and root files are absent
            forbidden_dirs = [
                "scripts",
                "gas",
                "gas_outreach",
                "video_engine",
                "mockups",
                "docs",
                "supabase",
                ".github",
                ".stitch",
                ".firebase",
                "templates",
                "tests",
                "data",
                "private",
                "reports",
                "src",
            ]
            for dname in forbidden_dirs:
                self.assertFalse((dist_dir / dname).exists(), f"Leaked directory in dist/: {dname}")

            forbidden_root_files = [
                "admin_tiktok.html",
                "tight_header_stadium.html",
                "appsscript.json",
                "package.json",
                "package-lock.json",
                "requirements.txt",
                "puzzle_calendar_ledger.json",
                "google-apps-script.js",
                "all_players.json",
                "all_clubs.json",
                "historical_careers.json",
            ]
            for fname in forbidden_root_files:
                self.assertFalse((dist_dir / fname).exists(), f"Leaked root file in dist/: {fname}")

            for entry in dist_dir.iterdir():
                self.assertFalse(
                    entry.name.startswith("preview_career_flight_"),
                    f"Leaked preview image in dist/: {entry.name}",
                )

            # Confirm minified runtime bundles are staged and unminified sources are excluded
            for min_name in ("footy-ui.min.js", "footy-i18n.min.js", "footy-lobby.min.js", "footy-ui.min.css"):
                self.assertTrue((dist_dir / "games" / min_name).is_file(), f"Missing games/{min_name} in dist/")
            for src_name in ("footy-ui.js", "footy-i18n.js", "footy-lobby.js", "footy-ui.css"):
                self.assertFalse((dist_dir / "games" / src_name).exists(), f"Leaked unminified games/{src_name} in dist/")

    def test_verify_fails_when_required_file_missing(self):
        """Verification exits non-zero when a required public root file is missing."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            stage_hosting_dist(repo_root=REPO_ROOT, dist_dir=dist_dir)
            (dist_dir / "games.json").unlink()

            exit_code = main(["--output", str(dist_dir), "--verify-only"])
            self.assertNotEqual(exit_code, 0)

    def test_verify_fails_on_forbidden_extensions_and_dotfiles(self):
        """Verification rejects every forbidden extension and hidden dotfile in dist/."""
        with tempfile.TemporaryDirectory() as tmp:
            dist_dir = Path(tmp) / "dist"
            stage_hosting_dist(repo_root=REPO_ROOT, dist_dir=dist_dir)

            for ext in sorted(FORBIDDEN_EXTENSIONS):
                leaked = dist_dir / "games" / f"leaked{ext}"
                leaked.write_text("secret", encoding="utf-8")
                errors, _ = verify_staged_dist(dist_dir)
                self.assertTrue(
                    any(ext in err for err in errors),
                    f"Expected verification error for forbidden extension {ext}, got {errors}",
                )
                leaked.unlink()

            ds_store = dist_dir / "assets" / ".DS_Store"
            ds_store.write_text("junk", encoding="utf-8")
            errors, _ = verify_staged_dist(dist_dir)
            self.assertTrue(
                any(".DS_Store" in err for err in errors),
                f"Expected verification error for .DS_Store, got {errors}",
            )

    def test_new_top_level_directory_and_dotfiles_excluded_automatically(self):
        """Any new top-level directory or dotfile in public dirs is excluded by default."""
        with tempfile.TemporaryDirectory() as tmp:
            fake_root = Path(tmp) / "repo"
            fake_root.mkdir()
            for fname in ALLOWED_ROOT_FILES:
                if fname == "sitemap.xml":
                    (fake_root / fname).write_text(
                        '<?xml version="1.0" encoding="UTF-8"?>'
                        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
                        "<url><loc>https://playmaker.best/</loc></url>"
                        "</urlset>",
                        encoding="utf-8",
                    )
                elif fname == "sw.js":
                    (fake_root / fname).write_text(
                        "const PRECACHE_ASSETS = ['./', './index.html'];",
                        encoding="utf-8",
                    )
                else:
                    (fake_root / fname).write_text("ok", encoding="utf-8")

            for dname in ALLOWED_PUBLIC_DIRS:
                d = fake_root / dname
                d.mkdir()
                (d / "sample.html").write_text("ok", encoding="utf-8")
                (d / ".DS_Store").write_text("ignore-me", encoding="utf-8")

            # Add a brand-new internal directory and scratch file at repo root
            new_internal = fake_root / "new_ml_pipeline"
            new_internal.mkdir()
            (new_internal / "train.py").write_text("print('secret')", encoding="utf-8")
            (fake_root / "scratch_notes.txt").write_text("secret", encoding="utf-8")

            dist_dir = fake_root / "dist"
            exit_code = main(["--root", str(fake_root), "--output", str(dist_dir)])
            self.assertEqual(exit_code, 0)
            self.assertFalse((dist_dir / "new_ml_pipeline").exists())
            self.assertFalse((dist_dir / "scratch_notes.txt").exists())
            for dname in ALLOWED_PUBLIC_DIRS:
                self.assertFalse((dist_dir / dname / ".DS_Store").exists())

    def test_firebase_json_and_gitignore_contract(self):
        """Verify firebase.json points to dist and .gitignore ignores dist/ and .firebase/."""
        fb = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        self.assertEqual(fb["hosting"]["public"], "dist")
        self.assertEqual(
            fb["hosting"]["ignore"],
            ["firebase.json", "**/.*", "**/node_modules/**"],
        )
        self.assertGreaterEqual(len(fb["hosting"].get("redirects", [])), 8)

        gitignore_lines = {
            line.strip()
            for line in (REPO_ROOT / ".gitignore").read_text(encoding="utf-8").splitlines()
        }
        self.assertIn("dist/", gitignore_lines)
        self.assertIn(".firebase/", gitignore_lines)


if __name__ == "__main__":
    unittest.main()

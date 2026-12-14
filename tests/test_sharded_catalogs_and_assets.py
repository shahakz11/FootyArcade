import glob
import gzip
import json
import os
import re
import unittest

import fetch_daily
from scripts.verify_this_and_that_llm import load_all_players_catalog

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestShardedCatalogsAndAssets(unittest.TestCase):
    def test_catalog_shards_exist_and_stay_within_limits(self):
        players_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        clubs_dir = os.path.join(ROOT_DIR, "games", "catalog", "clubs")
        self.assertTrue(os.path.isdir(players_dir), "Missing games/catalog/players")
        self.assertTrue(os.path.isdir(clubs_dir), "Missing games/catalog/clubs")

        p_files = sorted(glob.glob(os.path.join(players_dir, "*.json")))
        c_files = sorted(glob.glob(os.path.join(clubs_dir, "*.json")))
        total_files = len(p_files) + len(c_files)
        self.assertLess(total_files, 1200, f"Too many catalog JSON files: {total_files}")

        # Seed files must exist and have <= 500 entries
        for seed_path in (
            os.path.join(players_dir, "_seed.json"),
            os.path.join(clubs_dir, "_seed.json"),
        ):
            self.assertTrue(os.path.isfile(seed_path), f"Missing {seed_path}")
            with open(seed_path, "r", encoding="utf-8") as f:
                seed_data = json.load(f)
            self.assertGreater(len(seed_data), 100)
            self.assertLessEqual(len(seed_data), 500)

        # Average player shard gzipped size must stay under 10 KB
        p_shards = [f for f in p_files if not f.endswith("_seed.json")]
        self.assertGreater(len(p_shards), 400)
        gz_sizes = []
        for f in p_shards:
            with open(f, "rb") as fh:
                gz_sizes.append(len(gzip.compress(fh.read())))
        avg_kb = (sum(gz_sizes) / len(gz_sizes)) / 1024.0
        self.assertLess(avg_kb, 10.0, f"Average player shard gzipped size too large: {avg_kb:.2f} KB")

        # Legacy monolithic JS catalogs must not exist
        self.assertFalse(os.path.exists(os.path.join(ROOT_DIR, "games", "footy-players.js")))
        self.assertFalse(os.path.exists(os.path.join(ROOT_DIR, "games", "footy-clubs.js")))

    def test_compiled_tailwind_exists(self):
        tw_path = os.path.join(ROOT_DIR, "games", "tailwind.min.css")
        self.assertTrue(os.path.isfile(tw_path), "Missing games/tailwind.min.css")
        self.assertGreater(os.path.getsize(tw_path), 10000)

    def test_no_cdn_tailwind_or_monolithic_catalogs_in_pages(self):
        targets = (
            [
                os.path.join(ROOT_DIR, "index.html"),
                os.path.join(ROOT_DIR, "es", "index.html"),
                os.path.join(ROOT_DIR, "privacy.html"),
                os.path.join(ROOT_DIR, "terms.html"),
                os.path.join(ROOT_DIR, "marketing.html"),
                os.path.join(ROOT_DIR, "404.html"),
            ]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
        )
        for path in targets:
            with open(path, "r", encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            self.assertNotIn("cdn.tailwindcss.com", html, f"Tailwind CDN still present in {rel}")
            self.assertNotIn("footy-players.js", html, f"footy-players.js still referenced in {rel}")
            self.assertNotIn("footy-clubs.js", html, f"footy-clubs.js still referenced in {rel}")

    def test_unused_club_catalog_removed_from_linem_up_and_this_and_that(self):
        for name in ("linem_up_template.html", "this_and_that_template.html"):
            path = os.path.join(ROOT_DIR, "templates", name)
            with open(path, "r", encoding="utf-8") as f:
                html = f.read()
            self.assertNotIn("footy-clubs", html)
            self.assertNotIn("catalogType: 'clubs'", html)

    def test_unified_asset_version_across_index_and_compiled_games(self):
        expected_v = fetch_daily.ASSET_VERSION
        asset_re = re.compile(
            r'(?:href|src)=["\'](?:\.\./)*games/(tailwind\.min\.css|footy-ui\.css|footy-ui\.js|footy-i18n\.js)(\?v=[^"\']*)?["\']'
        )
        pages = (
            [os.path.join(ROOT_DIR, "index.html"), os.path.join(ROOT_DIR, "es", "index.html")]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
        )
        for path in pages:
            with open(path, "r", encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            matches = asset_re.findall(html)
            found_assets = {m[0] for m in matches}
            self.assertEqual(
                found_assets,
                {"tailwind.min.css", "footy-ui.css", "footy-ui.js", "footy-i18n.js"},
                f"Missing shared assets in {rel}: {found_assets}",
            )
            for asset, qs in matches:
                self.assertEqual(
                    qs,
                    f"?v={expected_v}",
                    f"Mismatched version for {asset} in {rel}: got {qs!r}, expected '?v={expected_v}'",
                )

    def test_service_worker_and_firebase_caching(self):
        with open(os.path.join(ROOT_DIR, "sw.js"), "r", encoding="utf-8") as f:
            sw = f.read()
        self.assertIn("./games/tailwind.min.css", sw)
        self.assertIn("/games/catalog/", sw)
        self.assertIn("ignoreSearch: true", sw)

        with open(os.path.join(ROOT_DIR, "firebase.json"), "r", encoding="utf-8") as f:
            fb = json.load(f)
        headers = fb.get("hosting", {}).get("headers", [])
        header_map = {h["source"]: {kv["key"]: kv["value"] for kv in h["headers"]} for h in headers}
        self.assertEqual(
            header_map.get("/games/catalog/**", {}).get("Cache-Control"),
            "public, max-age=31536000, immutable",
        )
        self.assertEqual(
            header_map.get("/games/*.@(css|js)", {}).get("Cache-Control"),
            "public, max-age=86400",
        )
        self.assertEqual(
            header_map.get("**/*.html", {}).get("Cache-Control"),
            "public, max-age=0, must-revalidate",
        )

    def test_llm_verifier_reads_all_players_json_directly(self):
        catalog = load_all_players_catalog()
        self.assertGreater(len(catalog), 100000)
        self.assertIn("lionel messi", catalog)


if __name__ == "__main__":
    unittest.main()

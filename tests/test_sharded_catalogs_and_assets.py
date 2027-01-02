import glob
import gzip
import hashlib
import json
import os
import re
import subprocess
import tempfile
import unittest
from unittest import mock

import fetch_daily
from scripts.verify_this_and_that_llm import load_all_players_catalog

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _resolve_catalog_shard_prefix(query, manifest=None):
    """Mirrors FootyCatalog.getShardPrefix(query, manifest) in games/footy-ui.js."""
    norm = fetch_daily.normalize_catalog_str(query)
    if not norm:
        return None
    raw_words = norm.split()
    tok = None
    tok_idx = -1
    for idx, word in enumerate(raw_words):
        clean_word = fetch_daily._NON_ALNUM_RE.sub("", word)
        if len(clean_word) >= 2:
            tok = clean_word
            tok_idx = idx
            break
    if tok is None:
        collapsed = fetch_daily._NON_ALNUM_RE.sub("", norm)
        if len(collapsed) >= 2:
            tok = collapsed
            tok_idx = len(raw_words) - 1
    if tok is None:
        return None
    p2 = tok[:2]
    if not fetch_daily._ALPHA2_RE.fullmatch(p2):
        return "_other"
    split2 = set(manifest.get("split2") or []) if isinstance(manifest, dict) else set()
    if p2 not in split2:
        return p2
    if len(tok) == 2:
        return f"{p2}_" if tok_idx < len(raw_words) - 1 else p2
    c3 = tok[2]
    p3 = p2 + (c3 if "a" <= c3 <= "z" else "_")
    split3 = set(manifest.get("split3") or []) if isinstance(manifest, dict) else set()
    if p3 not in split3:
        return p3
    if len(tok) == 3:
        return f"{p3}_" if tok_idx < len(raw_words) - 1 else p3
    c4 = tok[3]
    return p3 + (c4 if "a" <= c4 <= "z" else "_")


class TestShardedCatalogsAndAssets(unittest.TestCase):
    def test_catalog_shards_exist_and_stay_within_limits(self):
        players_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        clubs_dir = os.path.join(ROOT_DIR, "games", "catalog", "clubs")
        self.assertTrue(os.path.isdir(players_dir), "Missing games/catalog/players")
        self.assertTrue(os.path.isdir(clubs_dir), "Missing games/catalog/clubs")

        p_files = sorted(glob.glob(os.path.join(players_dir, "*.json")))
        c_files = sorted(glob.glob(os.path.join(clubs_dir, "*.json")))
        total_files = len(p_files) + len(c_files)
        self.assertLess(total_files, 4000, f"Too many catalog JSON files: {total_files}")

        # Adaptive manifest must exist for players with sorted split2 and split3 arrays
        manifest_path = os.path.join(players_dir, "_manifest.json")
        self.assertTrue(
            os.path.isfile(manifest_path), "Missing games/catalog/players/_manifest.json"
        )
        with open(manifest_path, encoding="utf-8") as f:
            manifest = json.load(f)
        self.assertIsInstance(manifest.get("split2"), list)
        self.assertIsInstance(manifest.get("split3"), list)
        self.assertEqual(manifest["split2"], sorted(manifest["split2"]))
        self.assertEqual(manifest["split3"], sorted(manifest["split3"]))
        self.assertIn("ma", manifest["split2"])
        self.assertIn("mar", manifest["split3"])
        self.assertFalse(
            os.path.exists(os.path.join(clubs_dir, "_manifest.json")),
            "Club catalog should not generate an adaptive manifest",
        )

        # Seed files must exist and have <= 500 entries
        for seed_path in (
            os.path.join(players_dir, "_seed.json"),
            os.path.join(clubs_dir, "_seed.json"),
        ):
            self.assertTrue(os.path.isfile(seed_path), f"Missing {seed_path}")
            with open(seed_path, encoding="utf-8") as f:
                seed_data = json.load(f)
            self.assertGreater(len(seed_data), 100)
            self.assertLessEqual(len(seed_data), 500)

        # Average player shard gzipped size must stay under 10 KB, and no single shard may exceed size caps
        p_shards = [
            f for f in p_files if not f.endswith("_seed.json") and not f.endswith("_manifest.json")
        ]
        self.assertGreater(len(p_shards), 400)
        gz_sizes = []
        max_raw = (0, "")
        max_gz = (0, "")
        max_2_raw = (0, "")
        max_3_raw = (0, "")
        for f in p_shards:
            with open(f, "rb") as fh:
                raw = fh.read()
            gz_len = len(gzip.compress(raw, compresslevel=6))
            gz_sizes.append(gz_len)
            fname = os.path.basename(f)
            prefix = fname[:-5]
            if len(raw) > max_raw[0]:
                max_raw = (len(raw), fname)
            if gz_len > max_gz[0]:
                max_gz = (gz_len, fname)
            if len(prefix) == 2 and len(raw) > max_2_raw[0]:
                max_2_raw = (len(raw), fname)
            elif len(prefix) == 3 and len(raw) > max_3_raw[0]:
                max_3_raw = (len(raw), fname)
        avg_kb = (sum(gz_sizes) / len(gz_sizes)) / 1024.0
        self.assertLess(
            avg_kb, 10.0, f"Average player shard gzipped size too large: {avg_kb:.2f} KB"
        )
        self.assertLessEqual(
            max_raw[0],
            100 * 1024,
            f"Largest player shard {max_raw[1]} exceeds 100 KB raw: {max_raw[0] / 1024.0:.1f} KB",
        )
        self.assertLessEqual(
            max_gz[0],
            30 * 1024,
            f"Largest player shard {max_gz[1]} exceeds 30 KB gzipped: {max_gz[0] / 1024.0:.1f} KB",
        )
        self.assertLessEqual(
            max_2_raw[0],
            42 * 1024,
            f"Largest two-letter player shard {max_2_raw[1]} exceeds 42 KB raw: {max_2_raw[0] / 1024.0:.1f} KB",
        )
        self.assertLessEqual(
            max_3_raw[0],
            45 * 1024,
            f"Largest three-letter player shard {max_3_raw[1]} exceeds 45 KB raw: {max_3_raw[0] / 1024.0:.1f} KB",
        )

        # Hot preview shard ma.json must remain compact (~500 items)
        ma_path = os.path.join(players_dir, "ma.json")
        with open(ma_path, "rb") as fh:
            ma_raw = fh.read()
        ma_items = json.loads(ma_raw)
        self.assertLessEqual(
            len(ma_items), 520, f"ma.json preview shard too large: {len(ma_items)} items"
        )
        self.assertLessEqual(
            len(ma_raw),
            30 * 1024,
            f"ma.json preview exceeds 30 KB raw: {len(ma_raw) / 1024.0:.1f} KB",
        )
        self.assertLessEqual(
            len(gzip.compress(ma_raw, compresslevel=6)),
            10 * 1024,
            "ma.json preview exceeds 10 KB gzipped",
        )

        # Legacy monolithic JS catalogs must not exist
        self.assertFalse(os.path.exists(os.path.join(ROOT_DIR, "games", "footy-players.js")))
        self.assertFalse(os.path.exists(os.path.join(ROOT_DIR, "games", "footy-clubs.js")))

    def test_all_players_and_aliases_resolve_through_adaptive_manifest(self):
        players_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        with open(os.path.join(players_dir, "_manifest.json"), encoding="utf-8") as f:
            manifest = json.load(f)

        shard_names = {}
        for path in glob.glob(os.path.join(players_dir, "*.json")):
            base = os.path.basename(path)
            if base in ("_seed.json", "_manifest.json"):
                continue
            prefix = base[:-5]
            with open(path, encoding="utf-8") as f:
                shard_names[prefix] = {row[0] for row in json.load(f)}

        players = json.loads(fetch_daily.get_processed_all_players())
        self.assertGreater(len(players), 100000)

        missing = []
        for p in players:
            canonical_name = p.get("Name", "")
            texts = [canonical_name] + list(p.get("Aliases") or [])
            for text in texts:
                prefix = _resolve_catalog_shard_prefix(text, manifest)
                if not prefix:
                    continue
                if prefix not in shard_names or canonical_name not in shard_names[prefix]:
                    missing.append((canonical_name, text, prefix))
                    if len(missing) >= 10:
                        break
            if len(missing) >= 10:
                break
        self.assertEqual(missing, [], f"Players/aliases missing from adaptive shards: {missing}")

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
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            self.assertNotIn("cdn.tailwindcss.com", html, f"Tailwind CDN still present in {rel}")
            self.assertNotIn(
                "footy-players.js", html, f"footy-players.js still referenced in {rel}"
            )
            self.assertNotIn("footy-clubs.js", html, f"footy-clubs.js still referenced in {rel}")

    def test_unused_club_catalog_removed_from_linem_up_and_this_and_that(self):
        for name in ("linem_up_template.html", "this_and_that_template.html"):
            path = os.path.join(ROOT_DIR, "templates", name)
            with open(path, encoding="utf-8") as f:
                html = f.read()
            self.assertNotIn("footy-clubs", html)
            self.assertNotIn("catalogType: 'clubs'", html)

    def test_unified_asset_version_across_index_and_compiled_games(self):
        expected_v = fetch_daily.ASSET_VERSION
        asset_re = re.compile(
            r'(?:href|src)=["\'](?:\.\./)*games/(tailwind\.min\.css|footy-ui\.min\.css|footy-lobby-critical\.min\.css|footy-ui-deferred\.min\.css|footy-lobby-deferred\.min\.css|footy-gameplay-deferred\.min\.css|footy-shell\.min\.js|footy-ui\.min\.js|footy-i18n\.(?:en|es)\.min\.js|footy-lobby\.min\.js|footy-top10-engine\.min\.js|footy-engine-kit\.min\.js)(\?v=[^"\']*)?["\']'
        )
        homepages = {
            os.path.join(ROOT_DIR, "index.html"),
            os.path.join(ROOT_DIR, "es", "index.html"),
        }
        pages = (
            [os.path.join(ROOT_DIR, "index.html"), os.path.join(ROOT_DIR, "es", "index.html")]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
        )
        for path in pages:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            self.assertNotIn(
                "footy-consent-init.js",
                html,
                f"External footy-consent-init.js tag must be inlined in {rel}",
            )
            self.assertIn(
                "<script data-footy-consent-init>",
                html,
                f"Missing inline consent bootstrap tag in {rel}",
            )
            matches = asset_re.findall(html)
            found_assets = {m[0] for m in matches}
            is_es_page = rel.replace(os.sep, "/").startswith("es/")
            expected_assets = {
                "tailwind.min.css",
                "footy-ui.min.css",
                "footy-ui-deferred.min.css",
                "footy-shell.min.js" if path in homepages else "footy-ui.min.js",
                "footy-i18n.es.min.js" if is_es_page else "footy-i18n.en.min.js",
            }
            if path in homepages:
                expected_assets.add("footy-lobby.min.js")
                expected_assets.add("footy-lobby-critical.min.css")
                expected_assets.add("footy-lobby-deferred.min.css")
            base_name = os.path.basename(path)
            if path not in homepages:
                expected_assets.add("footy-engine-kit.min.js")
                expected_assets.add("footy-gameplay-deferred.min.css")
            if base_name.startswith("top_transfers") or base_name.startswith("top_scorers"):
                expected_assets.add("footy-top10-engine.min.js")
            self.assertEqual(
                found_assets,
                expected_assets,
                f"Missing shared assets in {rel}: {found_assets}",
            )
            for asset, qs in matches:
                self.assertEqual(
                    qs,
                    f"?v={expected_v}",
                    f"Mismatched version for {asset} in {rel}: got {qs!r}, expected '?v={expected_v}'",
                )

    def test_inject_asset_version_bumps_lobby_deferred_css_on_homepages(self):
        next_v = str(int(fetch_daily.ASSET_VERSION) + 1)
        asset_re = re.compile(
            r'(?:href|src)=["\'](?:\.\./)*games/(tailwind\.min\.css|footy-ui\.min\.css|footy-lobby-critical\.min\.css|footy-ui-deferred\.min\.css|footy-lobby-deferred\.min\.css|footy-shell\.min\.js|footy-ui\.min\.js|footy-i18n\.(?:en|es)\.min\.js|footy-lobby\.min\.js|footy-top10-engine\.min\.js|footy-engine-kit\.min\.js)(\?v=[^"\']*)?["\']'
        )
        homepages = [
            os.path.join(ROOT_DIR, "index.html"),
            os.path.join(ROOT_DIR, "es", "index.html"),
        ]
        for path in homepages:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            updated = fetch_daily.inject_asset_version(html, version=next_v)
            matches = asset_re.findall(updated)
            self.assertTrue(matches, f"No versioned assets found in {rel}")
            lobby_css_matches = [
                qs for asset, qs in matches if asset == "footy-lobby-deferred.min.css"
            ]
            self.assertEqual(
                len(lobby_css_matches),
                2,
                f"Expected async and <noscript> footy-lobby-deferred.min.css links in {rel}",
            )
            for asset, qs in matches:
                self.assertEqual(
                    qs,
                    f"?v={next_v}",
                    f"Asset {asset} in {rel} was not bumped to ?v={next_v}: got {qs!r}",
                )

        # Edge cases: unversioned and stale query strings across relative and parent-relative paths
        sample_html = (
            '<link rel="stylesheet" href="games/footy-lobby-deferred.min.css" media="print" onload="this.media=\'all\'"/>'
            '<link rel="stylesheet" href="../games/footy-lobby-deferred.min.css?v=1"/>'
        )
        bumped_sample = fetch_daily.inject_asset_version(sample_html, version=next_v)
        self.assertIn(f'href="games/footy-lobby-deferred.min.css?v={next_v}"', bumped_sample)
        self.assertIn(f'href="../games/footy-lobby-deferred.min.css?v={next_v}"', bumped_sample)

        # Service worker sync allowlist also keeps footy-lobby-deferred.min.css aligned
        with tempfile.TemporaryDirectory() as tmpdir:
            sw_path = os.path.join(tmpdir, "sw.js")
            with open(sw_path, "w", encoding="utf-8") as f:
                f.write(
                    "const CACHE_NAME = 'playmaker-v1';\n"
                    "const PRECACHE_ASSETS = [\n"
                    "  './games/footy-lobby-deferred.min.css?v=1',\n"
                    "  '/games/footy-lobby-deferred.min.css',\n"
                    "];\n"
                )
            fetch_daily.sync_service_worker_and_homepages(root_dir=tmpdir, version=next_v)
            with open(sw_path, encoding="utf-8") as f:
                sw_updated = f.read()
            self.assertIn(f"const CACHE_NAME = 'playmaker-v{next_v}';", sw_updated)
            self.assertIn(f"'./games/footy-lobby-deferred.min.css?v={next_v}'", sw_updated)
            self.assertIn(f"'/games/footy-lobby-deferred.min.css?v={next_v}'", sw_updated)

    def test_inject_asset_version_bumps_font_preloads_on_static_pages(self):
        expected_v = fetch_daily.ASSET_VERSION
        next_v = str(int(expected_v) + 1)
        font_re = re.compile(
            r'href=["\'](?:\.\./|/)*games/(fonts/[a-z0-9_-]+\.woff2)(\?v=[^"\']*)?["\']'
        )
        registry = fetch_daily.load_locales_registry()
        static_pages = [
            os.path.join(ROOT_DIR, *page.split("/"))
            for entry in registry.get("locales", ())
            for page in entry.get("staticPages", ())
        ]
        self.assertTrue(static_pages, "Expected staticPages entries in locales registry")
        for path in static_pages:
            if not os.path.exists(path):
                continue
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            matches = font_re.findall(html)
            self.assertTrue(matches, f"Expected font preload links in {rel}")
            for font_asset, qs in matches:
                self.assertEqual(
                    qs,
                    f"?v={expected_v}",
                    f"Font preload {font_asset} in {rel} has {qs!r}, expected '?v={expected_v}'",
                )
            bumped = fetch_daily.inject_asset_version(html, version=next_v)
            for font_asset, qs in font_re.findall(bumped):
                self.assertEqual(
                    qs,
                    f"?v={next_v}",
                    f"Font preload {font_asset} in {rel} was not bumped to ?v={next_v}: got {qs!r}",
                )

    def test_service_worker_and_firebase_caching(self):
        expected_v = fetch_daily.ASSET_VERSION
        with open(os.path.join(ROOT_DIR, "sw.js"), encoding="utf-8") as f:
            sw = f.read()

        # CACHE_NAME must stay synced with fetch_daily.ASSET_VERSION
        cache_match = re.search(r"const\s+CACHE_NAME\s*=\s*'playmaker-v(\d+)'", sw)
        self.assertIsNotNone(cache_match, "CACHE_NAME not found in sw.js")
        self.assertEqual(cache_match.group(1), str(expected_v))

        # Static Cache-First branch must not bypass ?v= query strings with ignoreSearch: true
        self.assertIn("/games/catalog/", sw)
        self.assertNotIn("ignoreSearch: true", sw)

        # Core shell bundles, static footy-ui ESM chunks, and localized offline fallbacks must be precached;
        # deferred CSS, Pass & Play, and lazy UI chunks are cached on demand instead of precached.
        static_ui_chunks = fetch_daily.get_static_footy_ui_chunks(ROOT_DIR)
        precache_ui_chunks = fetch_daily.get_precache_footy_ui_chunks(ROOT_DIR)
        self.assertGreaterEqual(
            len(static_ui_chunks),
            1,
            "Expected at least one static ESM chunk imported by games/footy-ui.min.js",
        )
        self.assertTrue(
            set(static_ui_chunks).issubset(set(precache_ui_chunks)),
            "Precached footy-ui ESM chunks must include all static entry chunks",
        )
        for boot_prefix in fetch_daily.PRECACHE_BOOT_CHUNK_PREFIXES:
            self.assertTrue(
                any(chunk.startswith(f"{boot_prefix}-") for chunk in precache_ui_chunks),
                f"Boot chunk {boot_prefix}-*.js must be in precache_ui_chunks",
            )
        for lazy_prefix in fetch_daily.OFFLINE_ESSENTIAL_CHUNK_PREFIXES:
            self.assertFalse(
                any(chunk.startswith(f"{lazy_prefix}-") for chunk in precache_ui_chunks),
                f"Lazy UI chunk {lazy_prefix}-*.js must not be in precache_ui_chunks",
            )
        precache_match = re.search(r"const\s+PRECACHE_ASSETS\s*=\s*\[(.*?)\];", sw, re.DOTALL)
        self.assertIsNotNone(precache_match, "PRECACHE_ASSETS not found in sw.js")
        precache_entries = re.findall(r"'([^']+)'", precache_match.group(1))
        expected_precache_entries = [
            "./offline.html",
            "./es/offline.html",
            "./pt/offline.html",
            "./manifest.json",
            "./es/manifest.json",
            "./pt/manifest.json",
            "./favicon.ico",
            "./assets/favicon-192.png",
            f"./games/tailwind.min.css?v={expected_v}",
            f"./games/footy-ui.min.css?v={expected_v}",
            f"./games/fonts/material-symbols-outlined.woff2?v={expected_v}",
            f"./games/footy-i18n-shell.en.min.js?v={expected_v}",
            f"./games/footy-i18n-shell.es.min.js?v={expected_v}",
            f"./games/footy-i18n-shell.pt.min.js?v={expected_v}",
            f"./games/footy-shell.min.js?v={expected_v}",
            f"./games/footy-ui.min.js?v={expected_v}",
            *[f"./games/chunks/{chunk}" for chunk in precache_ui_chunks],
            f"./games/footy-lobby.min.js?v={expected_v}",
            f"./games/footy-sfx.min.js?v={expected_v}",
        ]
        self.assertEqual(
            precache_entries,
            expected_precache_entries,
            "sw.js PRECACHE_ASSETS must match core shell, static ESM chunks, icon font, and offline fallback entries",
        )
        # Lazy UI, deferred, network-only, and optional non-core chunks must never be precached
        all_disk_chunks = sorted(
            os.path.basename(p)
            for p in glob.glob(os.path.join(ROOT_DIR, "games", "chunks", "*.js"))
        )
        for excluded_prefix in (
            *fetch_daily.OFFLINE_ESSENTIAL_CHUNK_PREFIXES,
            "feedback",
            "challenge",
            "var",
            "pwa",
            "scorecard-image",
        ):
            self.assertFalse(
                any(
                    entry.startswith(f"./games/chunks/{excluded_prefix}-")
                    for entry in precache_entries
                ),
                f"Lazy/optional chunk {excluded_prefix}-*.js must not be precached in sw.js",
            )
        for chunk_name in all_disk_chunks:
            if chunk_name not in precache_ui_chunks:
                self.assertNotIn(
                    f"./games/chunks/{chunk_name}",
                    precache_entries,
                    f"Non-static chunk {chunk_name} must not be precached in sw.js",
                )
        for removed_entry in (
            "./",
            "./es/",
            "./games.json",
            "./assets/favicon.png",
            f"./games/footy-ui-deferred.min.css?v={expected_v}",
            f"./games/footy-lobby-deferred.min.css?v={expected_v}",
            f"./games/footy-pass-and-play.min.js?v={expected_v}",
            f"./games/footy-i18n.min.js?v={expected_v}",
            f"./games/footy-i18n.en.min.js?v={expected_v}",
            f"./games/footy-i18n.es.min.js?v={expected_v}",
            f"./games/footy-permalink.min.js?v={expected_v}",
            f"./games/footy-league-mode.min.js?v={expected_v}",
            f"./games/footy-engine-kit.min.js?v={expected_v}",
            f"./games/footy-top10-engine.min.js?v={expected_v}",
            "./games/more_or_less.html",
            "./es/games/more_or_less.html",
            f"./games/engines/more_or_less.min.js?v={expected_v}",
        ):
            self.assertNotIn(
                removed_entry,
                precache_entries,
                f"Non-essential entry {removed_entry} must not be precached in sw.js",
            )

        # Regression cap: total gzipped precache payload must stay at or below 175 KiB
        # (includes PT-BR offline/manifest/shell-i18n parity, PR #1125's offline
        # Daily Leaderboard replay hook in delegated-analytics.js, and PR #1132's
        # all_clubs.json aliases synced into CLUB_ALIASES with compacted shorthands)
        total_precache_gzip_bytes = 0
        for entry in precache_entries:
            rel_path = entry.split("?", 1)[0].lstrip("./")
            if rel_path == "" or rel_path.endswith("/"):
                rel_path = os.path.join(rel_path, "index.html")
            full_path = os.path.join(ROOT_DIR, rel_path)
            self.assertTrue(
                os.path.isfile(full_path),
                f"Precache asset missing on disk: {entry} -> {rel_path}",
            )
            with open(full_path, "rb") as asset_f:
                total_precache_gzip_bytes += len(gzip.compress(asset_f.read(), compresslevel=9))
        max_precache_gzip_bytes = 175 * 1024
        self.assertLessEqual(
            total_precache_gzip_bytes,
            max_precache_gzip_bytes,
            f"sw.js PRECACHE_ASSETS gzipped total ({total_precache_gzip_bytes} B) exceeds {max_precache_gzip_bytes} B",
        )
        self.assertIn(
            "url.pathname.includes('/games/league-packs/')",
            sw,
            "sw.js must route /games/league-packs/ JSON packs through cache-first isCatalogShard",
        )
        self.assertNotIn(
            "footy-consent-init.js",
            sw,
            "sw.js must not precache inlined footy-consent-init.js",
        )
        self.assertNotIn(
            "'./games/footy-top10-engine.js'",
            sw,
            "sw.js must not precache unminified footy-top10-engine.js",
        )
        self.assertNotIn(
            "'./games/footy-engine-kit.js'",
            sw,
            "sw.js must not precache unminified footy-engine-kit.js",
        )
        self.assertIn("url.searchParams.has('v')", sw)
        self.assertIn("const isImmutableChunk =", sw)
        self.assertIn("url.pathname.includes('/games/chunks/') && url.pathname.endsWith('.js')", sw)
        self.assertIn("!isCatalogShard && !isVersionedAsset && !isImmutableChunk", sw)

        # Daily pack lazy chunk parity: games/footy-lobby.js DAILY_PACK_LAZY_CHUNKS must stay
        # synced with the core offline lazy chunks and transitive non-precached static deps.
        expected_core_prefixes = (
            "daily-scorecard-share",
            "modal",
            "onboarding",
            "pwa",
            "settings",
            "share",
            "shell-i18n",
            "stats",
            "var",
        )
        for prefix in expected_core_prefixes:
            self.assertIn(
                prefix,
                fetch_daily.OFFLINE_ESSENTIAL_CHUNK_PREFIXES,
                f"Expected {prefix} in fetch_daily.OFFLINE_ESSENTIAL_CHUNK_PREFIXES",
            )

        expected_daily_pack_lazy_chunks = fetch_daily.get_daily_pack_lazy_chunks(ROOT_DIR)
        lobby_js_path = os.path.join(ROOT_DIR, "games", "footy-lobby.js")
        with open(lobby_js_path, encoding="utf-8") as lobby_f:
            lobby_js = lobby_f.read()
        daily_pack_chunks_match = re.search(
            r"const\s+DAILY_PACK_LAZY_CHUNKS\s*=\s*\[(.*?)\];", lobby_js, re.DOTALL
        )
        self.assertIsNotNone(
            daily_pack_chunks_match,
            "DAILY_PACK_LAZY_CHUNKS not found in games/footy-lobby.js",
        )
        lobby_daily_pack_chunks = re.findall(r"'([^']+)'", daily_pack_chunks_match.group(1))
        self.assertEqual(
            lobby_daily_pack_chunks,
            expected_daily_pack_lazy_chunks,
            "games/footy-lobby.js DAILY_PACK_LAZY_CHUNKS drifted from built games/chunks/ graph; run `npm run build:runtime`",
        )
        for prefix in expected_core_prefixes:
            self.assertTrue(
                any(chunk.startswith(f"{prefix}-") for chunk in lobby_daily_pack_chunks),
                f"Expected core offline lazy chunk {prefix}-*.js in DAILY_PACK_LAZY_CHUNKS",
            )
        for chunk_name in lobby_daily_pack_chunks:
            self.assertIn(
                chunk_name,
                all_disk_chunks,
                f"DAILY_PACK_LAZY_CHUNKS entry missing on disk: games/chunks/{chunk_name}",
            )
            self.assertNotIn(
                chunk_name,
                precache_ui_chunks,
                f"Precached static chunk {chunk_name} must not be duplicated in DAILY_PACK_LAZY_CHUNKS",
            )
        for network_only_prefix in (
            "challenge",
            "leaderboard",
            "feedback",
            "scorecard-image",
        ):
            self.assertFalse(
                any(
                    chunk.startswith(f"{network_only_prefix}-") for chunk in lobby_daily_pack_chunks
                ),
                f"Network-only/optional chunk {network_only_prefix}-*.js must not be in DAILY_PACK_LAZY_CHUNKS",
            )
        self.assertIn(
            "DAILY_PACK_LAZY_CHUNKS.forEach((chunk) => add(`/games/chunks/${chunk}`));",
            lobby_js,
            "buildDailyPackUrls() must append bare /games/chunks/<filename> without ?v=",
        )

        # scripts/build_content_hubs.py must share fetch_daily.ASSET_VERSION
        from scripts import build_content_hubs

        self.assertEqual(build_content_hubs.ASSET_VERSION, expected_v)

        # Localized offline fallback pages must exist, be self-contained, and use root-relative links
        for rel_path, expected_lang, expected_home, expected_manifest in (
            ("offline.html", 'lang="en"', 'href="/"', 'href="/manifest.json"'),
            (
                os.path.join("es", "offline.html"),
                'lang="es"',
                'href="/es/"',
                'href="/es/manifest.json"',
            ),
        ):
            full_path = os.path.join(ROOT_DIR, rel_path)
            self.assertTrue(os.path.isfile(full_path), f"Missing {rel_path}")
            with open(full_path, encoding="utf-8") as f:
                offline_html = f.read()
            self.assertIn(expected_lang, offline_html)
            self.assertIn(expected_home, offline_html)
            self.assertIn(expected_manifest, offline_html)
            self.assertIn('href="/assets/apple-touch-icon.png"', offline_html)
            self.assertIn("<style>", offline_html)
            self.assertNotIn(
                'rel="stylesheet"', offline_html, f"{rel_path} must not depend on external CSS"
            )
            self.assertNotIn(
                "<script src=", offline_html, f"{rel_path} must not depend on external JS"
            )

        with open(os.path.join(ROOT_DIR, "firebase.json"), encoding="utf-8") as f:
            fb = json.load(f)
        headers = fb.get("hosting", {}).get("headers", [])
        header_map = {h["source"]: {kv["key"]: kv["value"] for kv in h["headers"]} for h in headers}
        self.assertEqual(
            header_map.get("/assets/**", {}).get("Cache-Control"),
            "public, max-age=2592000",
        )
        self.assertNotIn(
            "https://cdn.tailwindcss.com",
            header_map.get("**", {}).get("Content-Security-Policy", ""),
            "firebase.json CSP must not allow unused https://cdn.tailwindcss.com",
        )
        self.assertEqual(
            header_map.get("**", {}).get("Strict-Transport-Security"),
            "max-age=31536000; includeSubDomains",
        )
        self.assertEqual(
            header_map.get("/games/catalog/**", {}).get("Cache-Control"),
            "public, max-age=31536000, immutable",
        )
        self.assertEqual(
            header_map.get("/games/puzzles/**", {}).get("Cache-Control"),
            "public, max-age=300, stale-while-revalidate=86400",
        )
        self.assertEqual(
            header_map.get("/games/league-packs/**/index.json", {}).get("Cache-Control"),
            "public, max-age=300, stale-while-revalidate=86400",
        )
        self.assertEqual(
            header_map.get("/games/league-packs/**/c*.json", {}).get("Cache-Control"),
            "public, max-age=31536000, immutable",
        )
        self.assertEqual(
            header_map.get("/games/league-packs/_pools/*.json", {}).get("Cache-Control"),
            "public, max-age=31536000, immutable",
        )
        self.assertEqual(
            header_map.get("/games/fonts/**", {}).get("Cache-Control"),
            "public, max-age=31536000, immutable",
        )
        self.assertEqual(
            header_map.get("/games/**/*.@(css|js)", {}).get("Cache-Control"),
            "public, max-age=86400",
        )
        self.assertEqual(
            header_map.get("/sw.js", {}).get("Cache-Control"),
            "no-cache",
        )
        self.assertEqual(
            header_map.get("**/*.html", {}).get("Cache-Control"),
            "public, max-age=0, must-revalidate",
        )

    def test_fast_diacritic_map_parity_and_turkish_player_shards(self):
        from scripts.alias_utils import normalize_search_text

        footy_ui_path = os.path.join(ROOT_DIR, "games", "footy-ui.js")
        with open(footy_ui_path, encoding="utf-8") as f:
            js = f.read()

        match = re.search(r"const\s+FAST_DIACRITIC_MAP\s*=\s*\{(.*?)\};", js, re.S)
        self.assertIsNotNone(match, "FAST_DIACRITIC_MAP not found in games/footy-ui.js")
        pairs = [
            (q_key or bare_key, val)
            for q_key, bare_key, val in re.findall(
                r"(?:'([^']+)'|([^\s:,{}'\"]+))\s*:\s*'([^']+)'", match.group(1)
            )
        ]
        self.assertGreaterEqual(
            len(pairs), 173, f"Expected at least 173 FAST_DIACRITIC_MAP keys, found {len(pairs)}"
        )

        mismatches = []
        for char, expected in pairs:
            got_catalog = fetch_daily.normalize_catalog_str(char)
            got_alias = normalize_search_text(char)
            if got_catalog != expected or got_alias != expected:
                mismatches.append((char, hex(ord(char)), expected, got_catalog, got_alias))
        self.assertEqual(mismatches, [], f"FAST_DIACRITIC_MAP parity mismatches: {mismatches}")

        # Verify Turkish dotless-i players are sharded under yi.json (not mis-sharded into yl.json)
        yi_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "yi.json")
        with open(yi_path, encoding="utf-8") as f:
            yi_names = {row[0] for row in json.load(f)}
        for expected_player in ("Kenan Yıldız", "Rıdvan Yılmaz", "Çınar Yıldızlı"):
            self.assertIn(
                expected_player,
                yi_names,
                f"{expected_player} missing from games/catalog/players/yi.json",
            )

        yl_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "yl.json")
        if os.path.isfile(yl_path):
            with open(yl_path, encoding="utf-8") as f:
                yl_names = {row[0] for row in json.load(f)}
            self.assertNotIn(
                "Kenan Yıldız", yl_names, "Kenan Yıldız should not be mis-sharded into yl.json"
            )

    def test_llm_verifier_reads_all_players_json_directly(self):
        catalog = load_all_players_catalog()
        self.assertGreater(len(catalog), 100000)
        self.assertIn("lionel messi", catalog)

    def test_minified_runtime_bundles_parity_and_budgets(self):
        """Verify all 4 minified shared runtime bundles exist, meet size budgets, export globals, resolve /catalog, and replace unminified tags across deployed pages."""
        expected_v = fetch_daily.ASSET_VERSION
        self.assertFalse(
            os.path.exists(os.path.join(ROOT_DIR, "games", "footy-i18n.min.js")),
            "Legacy bilingual games/footy-i18n.min.js must not be shipped",
        )
        for locale_i18n in (
            "footy-i18n.en.min.js",
            "footy-i18n.es.min.js",
            "footy-i18n.pt.min.js",
        ):
            pairs = [
                ("footy-ui.js", "footy-ui.min.js"),
                ("footy-i18n.js", locale_i18n),
                ("footy-lobby.js", "footy-lobby.min.js"),
                ("footy-ui.css", "footy-ui.min.css"),
                ("footy-lobby-critical.css", "footy-lobby-critical.min.css"),
                ("footy-ui-deferred.css", "footy-ui-deferred.min.css"),
                ("footy-lobby-deferred.css", "footy-lobby-deferred.min.css"),
                ("footy-gameplay-deferred.css", "footy-gameplay-deferred.min.css"),
            ]
            total_src_raw = 0
            total_src_gz = 0
            total_min_raw = 0
            total_min_gz = 0

            for src_name, min_name in pairs:
                src_path = os.path.join(ROOT_DIR, "games", src_name)
                min_path = os.path.join(ROOT_DIR, "games", min_name)
                self.assertTrue(
                    os.path.isfile(src_path), f"Missing readable source games/{src_name}"
                )
                self.assertTrue(
                    os.path.isfile(min_path), f"Missing minified bundle games/{min_name}"
                )

                with open(src_path, "rb") as f:
                    src_bytes = f.read()
                with open(min_path, "rb") as f:
                    min_bytes = f.read()

                self.assertGreater(len(min_bytes), 0, f"games/{min_name} must not be empty")
                self.assertLess(
                    len(min_bytes),
                    len(src_bytes),
                    f"games/{min_name} must be smaller than games/{src_name}",
                )

                total_src_raw += len(src_bytes)
                total_src_gz += len(gzip.compress(src_bytes, compresslevel=6))
                total_min_raw += len(min_bytes)
                total_min_gz += len(gzip.compress(min_bytes, compresslevel=6))

            # Size budget and savings assertions (combined across all 4 bundles per locale)
            raw_kb = total_min_raw / 1024.0
            gz_kb = total_min_gz / 1024.0
            raw_reduction = 1.0 - (total_min_raw / total_src_raw)
            gz_reduction = 1.0 - (total_min_gz / total_src_gz)
            self.assertLess(
                raw_kb,
                350.0,
                f"Combined minified raw size ({locale_i18n}) too large: {raw_kb:.2f} KB",
            )
            self.assertLess(
                gz_kb,
                112.0,
                f"Combined minified gz6 size ({locale_i18n}) too large: {gz_kb:.2f} KB",
            )
            self.assertGreater(
                raw_reduction,
                0.40,
                f"Expected >40% raw reduction ({locale_i18n}), got {raw_reduction * 100:.1f}%",
            )
            self.assertGreater(
                gz_reduction,
                0.25,
                f"Expected >25% gz6 reduction ({locale_i18n}), got {gz_reduction * 100:.1f}%",
            )

        def _report_bundle_headroom(label: str, size_bytes: int, cap_bytes: int) -> None:
            remaining = cap_bytes - size_bytes
            pct = (size_bytes / cap_bytes) * 100.0
            print(
                f"[budget] {label}: {size_bytes} B / {cap_bytes} B ({pct:.1f}% used, {remaining} B headroom)"
            )
            if size_bytes / cap_bytes > 0.90:
                print(
                    f"::warning::Bundle budget >90%: {label} is at {size_bytes} B / {cap_bytes} B "
                    f"({pct:.1f}%, {remaining} B remaining)"
                )

        # Separate size budget check for footy-top10-engine.min.js (kept outside the 4-bundle core budget;
        # raised from 8.0 KB to 8.5 KB after PR #531 added Pass & Play hint-cap and reveal turn-passing logic)
        top10_src_path = os.path.join(ROOT_DIR, "games", "footy-top10-engine.js")
        top10_min_path = os.path.join(ROOT_DIR, "games", "footy-top10-engine.min.js")
        self.assertTrue(os.path.isfile(top10_src_path), "Missing games/footy-top10-engine.js")
        self.assertTrue(os.path.isfile(top10_min_path), "Missing games/footy-top10-engine.min.js")
        with open(top10_src_path, "rb") as f:
            top10_src_bytes = f.read()
        with open(top10_min_path, "rb") as f:
            top10_min_bytes = f.read()
        top10_raw_reduction = 1.0 - (len(top10_min_bytes) / len(top10_src_bytes))
        top10_gz_bytes = len(gzip.compress(top10_min_bytes, compresslevel=6))
        top10_gz_kb = top10_gz_bytes / 1024.0
        _report_bundle_headroom(
            "games/footy-top10-engine.min.js (gz6)", top10_gz_bytes, int(8.5 * 1024)
        )
        self.assertGreaterEqual(
            top10_raw_reduction,
            0.40,
            f"Expected >=40% raw reduction for footy-top10-engine.min.js, got {top10_raw_reduction * 100:.1f}%",
        )
        self.assertLess(
            top10_gz_kb,
            8.5,
            f"footy-top10-engine.min.js gz6 size too large: {top10_gz_kb:.2f} KB",
        )

        # Separate size budget check for footy-engine-kit.min.js (kept outside the 4-bundle core budget;
        # raised from 5.2 KB to 5.5 KB after PR #531 added Pass & Play hint/reveal helpers, to
        # 5.8 KB when loadPassAndPlay/bindPassAndPlay bootstrap was centralized from 5 engines, to
        # 7.0 KB after PR #862 added live per-slot pick rarity recomputation and UI status rendering,
        # to 7.5 KB after PR #1001 added shared guessHistory schema normalization/append helpers
        # while keeping modal timeline rendering inside the lazy modal.js chunk, to 7.75 KB
        # after PR #1063 added provisional pendingLoss persistence and reload recovery hooks,
        # and to 8.0 KB after adding PT-BR rarity tooltip and benchmark title locale maps)
        kit_src_path = os.path.join(ROOT_DIR, "games", "footy-engine-kit.js")
        kit_min_path = os.path.join(ROOT_DIR, "games", "footy-engine-kit.min.js")
        self.assertTrue(os.path.isfile(kit_src_path), "Missing games/footy-engine-kit.js")
        self.assertTrue(os.path.isfile(kit_min_path), "Missing games/footy-engine-kit.min.js")
        with open(kit_src_path, "rb") as f:
            kit_src_bytes = f.read()
        with open(kit_min_path, "rb") as f:
            kit_min_bytes = f.read()
        kit_raw_reduction = 1.0 - (len(kit_min_bytes) / len(kit_src_bytes))
        kit_gz_bytes = len(gzip.compress(kit_min_bytes, compresslevel=6))
        kit_gz_kb = kit_gz_bytes / 1024.0
        _report_bundle_headroom(
            "games/footy-engine-kit.min.js (gz6)", kit_gz_bytes, int(8.0 * 1024)
        )
        self.assertGreaterEqual(
            kit_raw_reduction,
            0.40,
            f"Expected >=40% raw reduction for footy-engine-kit.min.js, got {kit_raw_reduction * 100:.1f}%",
        )
        self.assertLess(
            kit_gz_kb,
            8.0,
            f"footy-engine-kit.min.js gz6 size too large: {kit_gz_kb:.2f} KB",
        )

        # CSS custom properties must be preserved in footy-ui.min.css
        with open(os.path.join(ROOT_DIR, "games", "footy-ui.min.css"), encoding="utf-8") as f:
            min_css = f.read()
        with open(
            os.path.join(ROOT_DIR, "games", "footy-lobby-critical.min.css"), encoding="utf-8"
        ) as f:
            lobby_critical_min_css = f.read()
        with open(
            os.path.join(ROOT_DIR, "games", "footy-ui-deferred.min.css"), encoding="utf-8"
        ) as f:
            deferred_min_css = f.read()
        with open(
            os.path.join(ROOT_DIR, "games", "footy-lobby-deferred.min.css"), encoding="utf-8"
        ) as f:
            lobby_deferred_min_css = f.read()
        with open(
            os.path.join(ROOT_DIR, "games", "footy-gameplay-deferred.min.css"), encoding="utf-8"
        ) as f:
            gameplay_deferred_min_css = f.read()
        with open(os.path.join(ROOT_DIR, "games", "hub-cards.min.css"), encoding="utf-8") as f:
            hub_cards_min_css = f.read()
        for prop in ("--fa-accent-rgb", "--fa-consent-height"):
            self.assertIn(
                prop, min_css, f"Missing CSS custom property {prop} in games/footy-ui.min.css"
            )

        # Critical CSS budget & route-scoped lobby-split regression guardrail
        # (lobby-only critical CSS extracted to games/footy-lobby-critical.min.css so
        # global games/footy-ui.min.css stays well under the 9,500 B gz9 mobile target)
        critical_raw_bytes = len(min_css.encode("utf-8"))
        critical_gz_bytes = len(gzip.compress(min_css.encode("utf-8"), compresslevel=9))
        self.assertLess(
            critical_raw_bytes,
            42000,
            f"Critical games/footy-ui.min.css raw size exceeded 42,000 B budget: {critical_raw_bytes} B",
        )
        self.assertLess(
            critical_gz_bytes,
            9500,
            f"Critical games/footy-ui.min.css gzip9 size exceeded 9,500 B mobile budget: {critical_gz_bytes} B",
        )
        lobby_critical_raw_bytes = len(lobby_critical_min_css.encode("utf-8"))
        lobby_critical_gz_bytes = len(
            gzip.compress(lobby_critical_min_css.encode("utf-8"), compresslevel=9)
        )
        self.assertLessEqual(
            lobby_critical_raw_bytes,
            15000,
            f"Lobby critical games/footy-lobby-critical.min.css raw size exceeded 15,000 B budget: {lobby_critical_raw_bytes} B",
        )
        self.assertLessEqual(
            lobby_critical_gz_bytes,
            3400,
            f"Lobby critical games/footy-lobby-critical.min.css gzip9 size exceeded 3,400 B budget: {lobby_critical_gz_bytes} B",
        )
        hub_cards_raw_bytes = len(hub_cards_min_css.encode("utf-8"))
        hub_cards_gz_bytes = len(gzip.compress(hub_cards_min_css.encode("utf-8"), compresslevel=9))
        self.assertLessEqual(
            hub_cards_raw_bytes,
            14000,
            f"Hub cards games/hub-cards.min.css raw size exceeded 14,000 B budget: {hub_cards_raw_bytes} B",
        )
        self.assertLessEqual(
            hub_cards_gz_bytes,
            2400,
            f"Hub cards games/hub-cards.min.css gzip9 size exceeded 2,400 B budget: {hub_cards_gz_bytes} B",
        )
        # Deferred CSS budget & gameplay-split regression guardrail
        # (streak-risk-banner.css rerouted to lobby-deferred + lazy stats.js chunk;
        # post-game-bar.css rerouted to lazy modal.js chunk)
        deferred_raw_bytes = len(deferred_min_css.encode("utf-8"))
        deferred_gz_bytes = len(gzip.compress(deferred_min_css.encode("utf-8"), compresslevel=9))
        self.assertLessEqual(
            deferred_raw_bytes,
            13500,
            f"Deferred games/footy-ui-deferred.min.css raw size exceeded 13,500 B budget: {deferred_raw_bytes} B",
        )
        self.assertLessEqual(
            deferred_gz_bytes,
            3300,
            f"Deferred games/footy-ui-deferred.min.css gzip9 size exceeded 3,300 B budget: {deferred_gz_bytes} B",
        )
        gameplay_deferred_raw_bytes = len(gameplay_deferred_min_css.encode("utf-8"))
        gameplay_deferred_gz_bytes = len(
            gzip.compress(gameplay_deferred_min_css.encode("utf-8"), compresslevel=9)
        )
        # Gameplay deferred CSS budget (raw cap raised from 12,500 B to 13,000 B for
        # high-contrast Editorial Sports gameplay.css overrides added in PR #1167)
        self.assertLessEqual(
            gameplay_deferred_raw_bytes,
            13000,
            f"Gameplay deferred games/footy-gameplay-deferred.min.css raw size exceeded 13,000 B budget: {gameplay_deferred_raw_bytes} B",
        )
        self.assertLessEqual(
            gameplay_deferred_gz_bytes,
            3000,
            f"Gameplay deferred games/footy-gameplay-deferred.min.css gzip9 size exceeded 3,000 B budget: {gameplay_deferred_gz_bytes} B",
        )
        lobby_deferred_raw_bytes = len(lobby_deferred_min_css.encode("utf-8"))
        lobby_deferred_gz_bytes = len(
            gzip.compress(lobby_deferred_min_css.encode("utf-8"), compresslevel=9)
        )
        # Lobby deferred CSS budget (includes extracted pre-hydration leaderboard-shell.css
        # so #fa-daily-leaderboard-section renders styled before lazy leaderboard.js hydrates)
        self.assertLessEqual(
            lobby_deferred_raw_bytes,
            18000,
            f"Lobby deferred games/footy-lobby-deferred.min.css raw size exceeded 18,000 B budget: {lobby_deferred_raw_bytes} B",
        )
        self.assertLessEqual(
            lobby_deferred_gz_bytes,
            4000,
            f"Lobby deferred games/footy-lobby-deferred.min.css gzip9 size exceeded 4,000 B budget: {lobby_deferred_gz_bytes} B",
        )
        for deferred_selector in (
            ".fa-suggestions-wrapper{",
            "#fa-toast-container{",
            ".fa-consent-banner{",
            ".fa-footer-links{",
            ".fa-faq-item[open]{",
            ".fa-rollover-banner{",
            ".fa-support-status--ok{",
        ):
            self.assertNotIn(
                deferred_selector,
                min_css,
                f"Deferred selector {deferred_selector} must not re-enter critical games/footy-ui.min.css",
            )
            self.assertIn(
                deferred_selector,
                deferred_min_css,
                f"Deferred selector {deferred_selector} missing from games/footy-ui-deferred.min.css",
            )
            self.assertNotIn(
                deferred_selector,
                lobby_deferred_min_css,
                f"Shared deferred selector {deferred_selector} must not duplicate into games/footy-lobby-deferred.min.css",
            )
            self.assertNotIn(
                deferred_selector,
                gameplay_deferred_min_css,
                f"Shared deferred selector {deferred_selector} must not duplicate into games/footy-gameplay-deferred.min.css",
            )
        chunks_dir = os.path.join(ROOT_DIR, "games", "chunks")
        lazy_chunks_text = ""
        if os.path.isdir(chunks_dir):
            for fname in sorted(os.listdir(chunks_dir)):
                if fname.endswith(".js"):
                    with open(os.path.join(chunks_dir, fname), encoding="utf-8") as cf:
                        lazy_chunks_text += cf.read()
        for streak_risk_selector in (
            ".fa-streak-risk-banner{",
            ".fa-streak-risk-cta{",
        ):
            self.assertNotIn(
                streak_risk_selector,
                min_css,
                f"Streak-risk selector {streak_risk_selector} must not enter critical games/footy-ui.min.css",
            )
            self.assertNotIn(
                streak_risk_selector,
                deferred_min_css,
                f"Streak-risk selector {streak_risk_selector} must not remain in global games/footy-ui-deferred.min.css",
            )
            self.assertNotIn(
                streak_risk_selector,
                gameplay_deferred_min_css,
                f"Streak-risk selector {streak_risk_selector} must not leak into games/footy-gameplay-deferred.min.css",
            )
            self.assertNotIn(
                streak_risk_selector,
                lobby_deferred_min_css,
                f"Streak-risk selector {streak_risk_selector} must not remain in games/footy-lobby-deferred.min.css",
            )
            self.assertIn(
                streak_risk_selector,
                lazy_chunks_text,
                f"Streak-risk selector {streak_risk_selector} missing from lazy games/chunks/*.js bundle",
            )
        for gameplay_selector in (
            ".fa-dropdown-listbox{",
            ".fa-dropdown-row{",
            ".fa-wrong-badge{",
            ".fa-outcome-badge{",
            ".fa-leaderboard-table button:focus-visible{",
            "#hint-pos-btn,",
        ):
            self.assertNotIn(
                gameplay_selector,
                min_css,
                f"Gameplay selector {gameplay_selector} must not enter critical games/footy-ui.min.css",
            )
            self.assertNotIn(
                gameplay_selector,
                deferred_min_css,
                f"Gameplay selector {gameplay_selector} must not leak into shared games/footy-ui-deferred.min.css",
            )
            self.assertNotIn(
                gameplay_selector,
                lobby_deferred_min_css,
                f"Gameplay selector {gameplay_selector} must not leak into games/footy-lobby-deferred.min.css",
            )
            self.assertIn(
                gameplay_selector,
                gameplay_deferred_min_css,
                f"Gameplay selector {gameplay_selector} missing from games/footy-gameplay-deferred.min.css",
            )
        for game_only_deferred_token in (".fa-leaderboard-table", "#hint-pos-btn"):
            self.assertIn(
                game_only_deferred_token,
                gameplay_deferred_min_css,
                f"Expected {game_only_deferred_token} in games/footy-gameplay-deferred.min.css",
            )
            self.assertNotIn(
                game_only_deferred_token,
                deferred_min_css,
                f"Game-only selector {game_only_deferred_token} must not appear in games/footy-ui-deferred.min.css",
            )
        # Compact shell i18n bundles must stay under 4 KiB gzipped and omit game glossaries
        # for EVERY locale registered in data/locales.json (including pt).
        with open(os.path.join(ROOT_DIR, "data", "locales.json"), encoding="utf-8") as lf:
            locales_registry = json.load(lf)
        registered_locales = [entry["code"] for entry in locales_registry["locales"]]
        self.assertGreaterEqual(len(registered_locales), 3)
        for loc_code in registered_locales:
            shell_i18n_name = f"footy-i18n-shell.{loc_code}.min.js"
            shell_i18n_path = os.path.join(ROOT_DIR, "games", shell_i18n_name)
            self.assertTrue(os.path.isfile(shell_i18n_path), f"Missing games/{shell_i18n_name}")
            with open(shell_i18n_path, "rb") as sf:
                shell_i18n_bytes = sf.read()
            shell_i18n_gz9 = len(gzip.compress(shell_i18n_bytes, compresslevel=9))
            self.assertLess(
                shell_i18n_gz9,
                4096,
                f"games/{shell_i18n_name} gzip9 size exceeded 4 KiB budget: {shell_i18n_gz9} B",
            )
            shell_i18n_text = shell_i18n_bytes.decode("utf-8")
            for forbidden_glossary in (
                "POSITIONS_ES",
                "NATIONALITIES_ES",
                "DEMONYMS_ES",
                "MATCH_ROUNDS_ES",
                "FORM_MODS_ES",
            ):
                self.assertNotIn(
                    forbidden_glossary,
                    shell_i18n_text,
                    f"games/{shell_i18n_name} must omit glossary map {forbidden_glossary}",
                )
            modal_i18n_name = f"footy-i18n-modals.{loc_code}.min.js"
            self.assertTrue(
                os.path.isfile(os.path.join(ROOT_DIR, "games", modal_i18n_name)),
                f"Missing lazy modal i18n chunk games/{modal_i18n_name}",
            )
        for critical_strip_selector in (
            ".fa-daily-strip{",
            ".fa-daily-strip-main{",
            ".fa-lobby-game-card{",
            ".fa-offline-pill{",
        ):
            self.assertIn(
                critical_strip_selector,
                lobby_critical_min_css,
                f"Above-the-fold lobby selector {critical_strip_selector} missing from games/footy-lobby-critical.min.css",
            )
            self.assertNotIn(
                critical_strip_selector,
                min_css,
                f"Lobby-only selector {critical_strip_selector} must not re-enter global games/footy-ui.min.css",
            )
            self.assertNotIn(
                critical_strip_selector,
                deferred_min_css,
                f"Strip selector {critical_strip_selector} must not duplicate into games/footy-ui-deferred.min.css",
            )
            self.assertNotIn(
                critical_strip_selector,
                lobby_deferred_min_css,
                f"Strip selector {critical_strip_selector} must not duplicate into games/footy-lobby-deferred.min.css",
            )
        for lobby_selector in (
            ".fa-filter-chip-oc{",
            ".fa-oc-ico{",
        ):
            self.assertNotIn(
                lobby_selector,
                min_css,
                f"Lobby selector {lobby_selector} must not enter critical games/footy-ui.min.css",
            )
            self.assertNotIn(
                lobby_selector,
                deferred_min_css,
                f"Lobby selector {lobby_selector} must not leak into shared games/footy-ui-deferred.min.css",
            )
            self.assertNotIn(
                lobby_selector,
                gameplay_deferred_min_css,
                f"Lobby selector {lobby_selector} must not leak into games/footy-gameplay-deferred.min.css",
            )
            self.assertIn(
                lobby_selector,
                lobby_deferred_min_css,
                f"Lobby selector {lobby_selector} missing from games/footy-lobby-deferred.min.css",
            )

        # On-demand modal & feature CSS must be co-located inside lazy chunks under games/chunks/
        # and absent from critical, shared deferred, lobby deferred, and gameplay deferred bundles.
        chunk_contents = {}
        for chunk_path in sorted(glob.glob(os.path.join(ROOT_DIR, "games", "chunks", "*.js"))):
            with open(chunk_path, encoding="utf-8") as cf:
                chunk_contents[os.path.basename(chunk_path)] = cf.read()
        all_chunks_text = "\n".join(chunk_contents.values())
        for lazy_modal_selector in (
            ".fa-modal-card{",
            ".fa-dialog-backdrop{",
            ".fa-bit-link{",
            ".fa-bit-status--won{",
            ".fa-confirm-backdrop{",
            ".fa-feedback-modal-backdrop{",
            ".fa-var-btn{",
            ".fa-pwa-banner-wrap{",
            "#stats-modal{",
            ".fa-modal-daily-progress{",
            ".htp-cd{",
            "#fa-settings-modal{",
            "#fa-challenge-banner{",
            ".fa-lb-modal-panel{",
            "#fa-post-game-bar{",
            "#fa-reopen-modal-btn{",
        ):
            self.assertNotIn(
                lazy_modal_selector,
                min_css,
                f"Lazy modal selector {lazy_modal_selector} must not enter critical games/footy-ui.min.css",
            )
            self.assertNotIn(
                lazy_modal_selector,
                deferred_min_css,
                f"Lazy modal selector {lazy_modal_selector} must not re-enter games/footy-ui-deferred.min.css",
            )
            self.assertNotIn(
                lazy_modal_selector,
                lobby_deferred_min_css,
                f"Lazy modal selector {lazy_modal_selector} must not leak into games/footy-lobby-deferred.min.css",
            )
            self.assertNotIn(
                lazy_modal_selector,
                gameplay_deferred_min_css,
                f"Lazy modal selector {lazy_modal_selector} must not leak into games/footy-gameplay-deferred.min.css",
            )
            self.assertIn(
                lazy_modal_selector,
                all_chunks_text,
                f"Lazy modal selector {lazy_modal_selector} missing from lazy chunks under games/chunks/",
            )
        # Stats modal lazy chunk bundles streak-risk-banner.css alongside stats-modal.css
        # so #stats-streak-risk-banner renders identically on non-lobby routes
        self.assertIn(
            ".fa-streak-risk-banner--stats{",
            all_chunks_text,
            "Stats modal lazy chunk under games/chunks/ missing .fa-streak-risk-banner--stats{",
        )
        self.assertIn(
            ".fa-streak-risk-banner{",
            all_chunks_text,
            "Stats modal lazy chunk under games/chunks/ missing base .fa-streak-risk-banner{",
        )
        # Static leaderboard shell rules live in leaderboard-shell.css and are bundled into both
        # games/footy-lobby-deferred.min.css (pre-hydration lobby shell) and lazy leaderboard chunk
        # (self-contained game-page modals), while staying absent from critical/shared/gameplay CSS.
        for lb_shell_selector in (
            ".fa-lb-card{",
            ".fa-lb-title{",
            ".fa-lb-tab.is-active{",
            ".fa-lb-scope-pill{",
        ):
            self.assertNotIn(
                lb_shell_selector,
                min_css,
                f"Leaderboard shell selector {lb_shell_selector} must not enter critical games/footy-ui.min.css",
            )
            self.assertNotIn(
                lb_shell_selector,
                deferred_min_css,
                f"Leaderboard shell selector {lb_shell_selector} must not enter shared games/footy-ui-deferred.min.css",
            )
            self.assertNotIn(
                lb_shell_selector,
                gameplay_deferred_min_css,
                f"Leaderboard shell selector {lb_shell_selector} must not leak into games/footy-gameplay-deferred.min.css",
            )
            self.assertIn(
                lb_shell_selector,
                lobby_deferred_min_css,
                f"Leaderboard shell selector {lb_shell_selector} missing from games/footy-lobby-deferred.min.css",
            )
            self.assertIn(
                lb_shell_selector,
                all_chunks_text,
                f"Leaderboard shell selector {lb_shell_selector} missing from lazy chunks under games/chunks/",
            )

        # Shared modals.css, modal-shell.css, and lazy-tokens.css rules must be emitted once in a single deduplicated chunk
        for shared_modal_token in (
            ".fa-modal-card{",
            ".fa-dialog-backdrop{",
            "@keyframes fa-modal-card-in{",
            "--fa-card-shadow:",
            "--fa-stats-bar-bg:",
        ):
            matching_chunks = [
                name for name, text in chunk_contents.items() if shared_modal_token in text
            ]
            self.assertEqual(
                len(matching_chunks),
                1,
                f"Expected shared lazy CSS token {shared_modal_token} in exactly 1 lazy chunk, found in {matching_chunks}",
            )

        # Leaderboard lazy chunk must import modal-shell.css without pulling in modals.css
        modals_css_chunks = [
            name for name, text in chunk_contents.items() if ".fa-modal-card{" in text
        ]
        modal_shell_chunks = [
            name for name, text in chunk_contents.items() if ".fa-dialog-backdrop{" in text
        ]
        leaderboard_chunks = [
            name for name, text in chunk_contents.items() if ".fa-lb-modal-panel{" in text
        ]
        self.assertEqual(
            len(leaderboard_chunks), 1, f"Expected 1 leaderboard chunk, got {leaderboard_chunks}"
        )
        lb_chunk_text = chunk_contents[leaderboard_chunks[0]]
        self.assertIn(
            modal_shell_chunks[0],
            lb_chunk_text,
            f"Leaderboard chunk {leaderboard_chunks[0]} must import modal-shell chunk {modal_shell_chunks[0]}",
        )
        self.assertNotIn(
            modals_css_chunks[0],
            lb_chunk_text,
            f"Leaderboard chunk {leaderboard_chunks[0]} must not depend on modals.css chunk {modals_css_chunks[0]}",
        )

        # Every HTML page loading footy-ui.min.css must load footy-ui-deferred.min.css asynchronously + <noscript>;
        # only lobby hub routes (index.html, es/index.html, pt/index.html) may load footy-lobby-deferred.min.css.
        async_deferred_re = re.compile(
            rf'<link\s+rel="stylesheet"\s+href="(?:\.\./|/)*games/footy-ui-deferred\.min\.css\?v={re.escape(str(expected_v))}"\s+media="print"\s+onload="this\.media=\'all\'"\s*/>'
        )
        noscript_deferred_re = re.compile(
            rf'<noscript>[^<]*<link\s+rel="stylesheet"\s+href="(?:\.\./|/)*games/footy-ui-deferred\.min\.css\?v={re.escape(str(expected_v))}"\s*/>',
            re.DOTALL,
        )
        lobby_critical_re = re.compile(
            rf'<link\s+rel="stylesheet"\s+href="(?:\.\./|/)*games/footy-lobby-critical\.min\.css\?v={re.escape(str(expected_v))}"\s*/>'
        )
        async_lobby_deferred_re = re.compile(
            rf'<link\s+rel="stylesheet"\s+href="(?:\.\./|/)*games/footy-lobby-deferred\.min\.css\?v={re.escape(str(expected_v))}"\s+media="print"\s+onload="this\.media=\'all\'"\s*/>'
        )
        noscript_lobby_deferred_re = re.compile(
            rf'<noscript>.*?<link\s+rel="stylesheet"\s+href="(?:\.\./|/)*games/footy-lobby-deferred\.min\.css\?v={re.escape(str(expected_v))}"\s*/>.*?</noscript>',
            re.DOTALL,
        )
        async_gameplay_deferred_re = re.compile(
            rf'<link\s+rel="stylesheet"\s+href="(?:\.\./|/)*games/footy-gameplay-deferred\.min\.css\?v={re.escape(str(expected_v))}"\s+media="print"\s+onload="this\.media=\'all\'"\s*/>'
        )
        noscript_gameplay_deferred_re = re.compile(
            rf'<noscript>[^<]*<link\s+rel="stylesheet"\s+href="(?:\.\./|/)*games/footy-gameplay-deferred\.min\.css\?v={re.escape(str(expected_v))}"\s*/>',
            re.DOTALL,
        )
        lobby_hub_rels = {"index.html", "es/index.html", "pt/index.html"}
        for dirpath, dirnames, filenames in os.walk(ROOT_DIR):
            dirnames[:] = [
                d for d in dirnames if d not in (".git", "node_modules", "dist", "video_engine")
            ]
            for fn in sorted(filenames):
                if not fn.endswith(".html"):
                    continue
                full = os.path.join(dirpath, fn)
                with open(full, encoding="utf-8") as fh:
                    page_html = fh.read()
                if "footy-ui.min.css" not in page_html:
                    continue
                rel = os.path.relpath(full, ROOT_DIR).replace(os.sep, "/")
                self.assertRegex(
                    page_html,
                    async_deferred_re,
                    f"{rel} missing async media='print' onload footy-ui-deferred.min.css?v={expected_v}",
                )
                self.assertRegex(
                    page_html,
                    noscript_deferred_re,
                    f"{rel} missing <noscript> fallback for footy-ui-deferred.min.css?v={expected_v}",
                )
                if rel in lobby_hub_rels:
                    self.assertRegex(
                        page_html,
                        lobby_critical_re,
                        f"{rel} missing render-blocking footy-lobby-critical.min.css?v={expected_v}",
                    )
                    self.assertLess(
                        page_html.index("footy-ui.min.css"),
                        page_html.index("footy-lobby-critical.min.css"),
                        f"{rel} must load footy-lobby-critical.min.css after footy-ui.min.css",
                    )
                    self.assertRegex(
                        page_html,
                        async_lobby_deferred_re,
                        f"{rel} missing async media='print' onload footy-lobby-deferred.min.css?v={expected_v}",
                    )
                    self.assertRegex(
                        page_html,
                        noscript_lobby_deferred_re,
                        f"{rel} missing <noscript> fallback for footy-lobby-deferred.min.css?v={expected_v}",
                    )
                else:
                    self.assertNotIn(
                        "footy-lobby-critical.min.css",
                        page_html,
                        f"Non-lobby route {rel} must not load footy-lobby-critical.min.css",
                    )
                    self.assertNotIn(
                        "footy-lobby-deferred.min.css",
                        page_html,
                        f"Non-lobby route {rel} must not load footy-lobby-deferred.min.css",
                    )
                is_game_page = "footy-ui.min.js" in page_html
                if is_game_page:
                    self.assertRegex(
                        page_html,
                        async_gameplay_deferred_re,
                        f"{rel} missing async media='print' onload footy-gameplay-deferred.min.css?v={expected_v}",
                    )
                    self.assertRegex(
                        page_html,
                        noscript_gameplay_deferred_re,
                        f"{rel} missing <noscript> fallback for footy-gameplay-deferred.min.css?v={expected_v}",
                    )
                    self.assertLess(
                        page_html.index("footy-ui-deferred.min.css"),
                        page_html.index("footy-gameplay-deferred.min.css"),
                        f"{rel} must load footy-gameplay-deferred.min.css after footy-ui-deferred.min.css",
                    )
                else:
                    self.assertNotIn(
                        "footy-gameplay-deferred.min.css",
                        page_html,
                        f"Non-game route {rel} must not load footy-gameplay-deferred.min.css",
                    )
                    for i18n_tag in re.findall(r"<script[^>]*footy-i18n[^>]*>", page_html):
                        self.assertIn(
                            "defer",
                            i18n_tag,
                            f"Non-game route {rel} must load footy-i18n with defer: {i18n_tag}",
                        )
                    if rel not in lobby_hub_rels:
                        self.assertIn(
                            "footy-i18n-shell.",
                            page_html,
                            f"Static non-game route {rel} must load compact footy-i18n-shell bundle",
                        )

        # Verify Node execution exports window.FootyI18n, window.FootyUI, window.FootyLobby
        # and resolves /catalog from footy-ui.min.js?v=<ASSET_VERSION> (both via script tag and import.meta.url)
        node_script = f"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const {{ pathToFileURL }} = require('url');

function makeSandbox(scriptSrc) {{
  const store = {{}};
  const storage = {{
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {{ store[k] = String(v); }},
    removeItem: (k) => {{ delete store[k]; }},
  }};
  const doc = {{
    readyState: 'loading',
    documentElement: {{ lang: 'en', style: {{ setProperty() {{}} }} }},
    head: {{ appendChild() {{}} }},
    body: {{ appendChild() {{}}, classList: {{ add() {{}}, remove() {{}} }} }},
    scripts: scriptSrc ? [{{ getAttribute: (a) => (a === 'src' ? scriptSrc : null), src: scriptSrc }}] : [],
    currentScript: null,
    addEventListener() {{}},
    querySelector() {{ return null; }},
    querySelectorAll() {{ return []; }},
    getElementById() {{ return null; }},
    createElement() {{ return {{ style: {{}}, setAttribute() {{}}, appendChild() {{}}, remove() {{}}, classList: {{ add() {{}} }} }}; }},
  }};
  const fetchedUrls = [];
  const sandbox = {{
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    fetch: async (url) => {{
      fetchedUrls.push(url);
      return {{ ok: true, status: 200, json: async () => [] }};
    }},
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    navigator: {{ language: 'en-US', userAgent: 'node-test' }},
    location: {{ pathname: '/games/top_transfers.html', search: '', origin: 'https://playmaker.best', href: 'https://playmaker.best/games/top_transfers.html' }},
    matchMedia: () => ({{ matches: false, addEventListener() {{}} }}),
    addEventListener() {{}},
  }};
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  return {{ sandbox, fetchedUrls }};
}}

const i18nEnCode = fs.readFileSync('games/footy-i18n.en.min.js', 'utf8');
const i18nEsCode = fs.readFileSync('games/footy-i18n.es.min.js', 'utf8');
const lobbyCode = fs.readFileSync('games/footy-lobby.min.js', 'utf8');
const top10Code = fs.readFileSync('games/footy-top10-engine.min.js', 'utf8');
const engineKitCode = fs.readFileSync('games/footy-engine-kit.min.js', 'utf8');
const uiMinHref = pathToFileURL(path.resolve('games/footy-ui.min.js')).href;
const shellMinHref = pathToFileURL(path.resolve('games/footy-shell.min.js')).href;

async function loadFootyUiEsm(scriptSrc, caseTag, runDependents = false, i18nBundle = i18nEnCode) {{
  const {{ sandbox, fetchedUrls }} = makeSandbox(scriptSrc);
  vm.runInContext(i18nBundle, sandbox);
  const g = globalThis;
  g.window = g;
  g.self = g;
  g.document = sandbox.document;
  g.localStorage = sandbox.localStorage;
  g.sessionStorage = sandbox.sessionStorage;
  g.location = sandbox.location;
  g.matchMedia = sandbox.matchMedia;
  g.addEventListener = sandbox.addEventListener;
  g.FootyI18n = sandbox.window.FootyI18n;
  Object.defineProperty(g, 'navigator', {{ value: sandbox.navigator, configurable: true, writable: true }});
  Object.defineProperty(g, 'fetch', {{ value: sandbox.fetch, configurable: true, writable: true }});
  delete g.FootyUI;
  delete g.FootyLobby;
  delete g.FootyTop10;
  delete g.FootyEngineKit;

  await import(uiMinHref + '?v={expected_v}&case=' + caseTag);
  if (runDependents) {{
    sandbox.window.FootyUI = g.FootyUI;
    vm.runInContext(lobbyCode, sandbox);
    vm.runInContext(top10Code, sandbox);
    vm.runInContext(engineKitCode, sandbox);
  }}
  return {{ windowObj: runDependents ? sandbox.window : g, fetchedUrls }};
}}

(async () => {{
  const {{ windowObj: w1, fetchedUrls: urls1 }} = await loadFootyUiEsm('../games/footy-ui.min.js?v={expected_v}', 'en', true, i18nEnCode);

  assert.strictEqual(typeof w1.FootyI18n, 'object', 'window.FootyI18n missing');
  assert.strictEqual(typeof w1.FootyUI, 'object', 'window.FootyUI missing');
  assert.strictEqual(typeof w1.FootyLobby, 'object', 'window.FootyLobby missing');
  assert.strictEqual(typeof w1.FootyTop10, 'object', 'window.FootyTop10 missing');
  assert.strictEqual(typeof w1.FootyTop10.init, 'function', 'window.FootyTop10.init missing');
  assert.strictEqual(typeof w1.FootyEngineKit, 'object', 'window.FootyEngineKit missing');
  for (const fn of ['onReady', 'createStandardUI', 'bindGiveUpButton', 'bindGuessEnter', 'createPersistenceLifecycle']) {{
    assert.strictEqual(typeof w1.FootyEngineKit[fn], 'function', 'window.FootyEngineKit.' + fn + ' missing');
  }}
  assert.strictEqual(typeof w1.FootyUI.FootyCatalog, 'object', 'FootyUI.FootyCatalog missing');

  await w1.FootyUI.FootyCatalog.loadShard('players', 'me');
  assert.strictEqual(urls1[0], '../games/catalog/players/me.json?v={expected_v}', 'Unexpected EN shard URL: ' + urls1[0]);

  const {{ windowObj: w2, fetchedUrls: urls2 }} = await loadFootyUiEsm('../../games/footy-ui.min.js?v={expected_v}', 'es', false, i18nEsCode);
  await w2.FootyUI.FootyCatalog.loadShard('clubs', 'ba');
  assert.strictEqual(urls2[0], '../../games/catalog/clubs/ba.json?v={expected_v}', 'Unexpected ES shard URL: ' + urls2[0]);

  const {{ windowObj: w3, fetchedUrls: urls3 }} = await loadFootyUiEsm('/games/footy-ui.min.js?v={expected_v}', 'root', false, i18nEnCode);
  await w3.FootyUI.FootyCatalog.loadShard('players', 'pe');
  assert.strictEqual(urls3[0], '/games/catalog/players/pe.json?v={expected_v}', 'Unexpected root shard URL: ' + urls3[0]);

  // Verify import.meta.url fallback when document.currentScript is null and document.scripts has no match
  const {{ windowObj: w4, fetchedUrls: urls4 }} = await loadFootyUiEsm(null, 'meta');
  await w4.FootyUI.FootyCatalog.loadShard('players', 'me');
  assert.ok(
    urls4[0].endsWith('/games/catalog/players/me.json?v={expected_v}'),
    'Unexpected import.meta.url fallback shard URL: ' + urls4[0]
  );

  // Verify footy-shell.min.js executes cleanly as ESM with footy-lobby.min.js and lazy feedback calls
  const {{ sandbox: sbShell }} = makeSandbox('games/footy-shell.min.js?v={expected_v}');
  sbShell.location.pathname = '/';
  sbShell.location.href = 'https://playmaker.best/';
  vm.runInContext(i18nEnCode, sbShell);
  const gShell = globalThis;
  gShell.window = gShell;
  gShell.self = gShell;
  gShell.document = sbShell.document;
  gShell.localStorage = sbShell.localStorage;
  gShell.sessionStorage = sbShell.sessionStorage;
  gShell.location = sbShell.location;
  gShell.matchMedia = sbShell.matchMedia;
  gShell.addEventListener = sbShell.addEventListener;
  gShell.FootyI18n = sbShell.window.FootyI18n;
  Object.defineProperty(gShell, 'navigator', {{ value: sbShell.navigator, configurable: true, writable: true }});
  Object.defineProperty(gShell, 'fetch', {{ value: sbShell.fetch, configurable: true, writable: true }});
  delete gShell.FootyUI;
  delete gShell.FootyConsent;
  await import(shellMinHref + '?v={expected_v}&case=shell');
  sbShell.window.FootyUI = gShell.FootyUI;
  sbShell.window.FootyConsent = gShell.FootyConsent;
  vm.runInContext(lobbyCode, sbShell);
  assert.strictEqual(typeof sbShell.window.FootyUI, 'object', 'Shell window.FootyUI missing');
  assert.strictEqual(typeof sbShell.window.FootyConsent, 'object', 'Shell window.FootyConsent missing');
  assert.strictEqual(typeof sbShell.window.FootyLobby, 'object', 'Shell window.FootyLobby missing');
  for (const fn of [
    'FootyDailyProgress',
    'FootyStorage',
    'getGamePuzzleNum',
    'initAccentColor',
    'isNewGame',
    'trackEvent',
    'submitFeedbackPayload',
    'initSupportForms',
    'remapEmojiGrid',
    'toast',
  ]) {{
    assert.ok(sbShell.window.FootyUI[fn], 'Shell FootyUI.' + fn + ' missing');
  }}
  for (const excluded of [
    'FootyCatalog',
    'FootyDropdown',
    'FootyLives',
    'FootyModal',
    'startVarReview',
    'normalizeStr',
    'CLUB_ALIASES',
    'initHowToPlay',
    'initStatsModal',
    'initChallenge',
    'share',
  ]) {{
    assert.strictEqual(
      sbShell.window.FootyUI[excluded],
      undefined,
      'Gameplay-only API FootyUI.' + excluded + ' must not be exported by footy-shell.min.js'
    );
  }}
  sbShell.window.FootyUI.trackEvent('shell_smoke_test', {{ page: 'lobby' }});
  sbShell.location.hostname = 'localhost';
  const fbRes = await sbShell.window.FootyUI.submitFeedbackPayload({{ message: 'test' }});
  assert.strictEqual(fbRes.skipped, true, 'submitFeedbackPayload should skip on localhost');
}})().catch((err) => {{
  console.error(err);
  process.exit(1);
}});
"""
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=ROOT_DIR,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            res.returncode, 0, f"Node vm parity check failed:\n{res.stderr}\n{res.stdout}"
        )

        # Verify all deployed HTML pages load .min.* assets with zero unminified runtime tags
        unmin_tag_re = re.compile(
            r'(?:href|src)=["\'][^"\']*/?games/(?:footy-ui\.css|footy-ui\.js|footy-shell\.js|footy-i18n\.js|footy-lobby\.js|footy-top10-engine\.js|footy-engine-kit\.js)(?:\?[^"\']*)?["\']'
        )
        min_tag_re = re.compile(
            r'(?:href|src)=["\'][^"\']*/?games/(?:footy-ui\.min\.css|footy-ui\.min\.js|footy-shell\.min\.js|footy-i18n\.(?:en|es)\.min\.js|footy-lobby\.min\.js)(?:\?[^"\']*)?["\']'
        )
        non_game_pages = (
            [
                os.path.join(ROOT_DIR, p)
                for p in (
                    "index.html",
                    "es/index.html",
                    "about.html",
                    "es/about.html",
                    "contact.html",
                    "es/contact.html",
                    "report-bug.html",
                    "es/report-bug.html",
                    "privacy.html",
                    "es/privacy.html",
                    "terms.html",
                    "es/terms.html",
                    "marketing.html",
                    "es/marketing.html",
                    "404.html",
                )
                if os.path.isfile(os.path.join(ROOT_DIR, p))
            ]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "leagues", "*", "index.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "ligas", "*", "index.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "guides", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(os.path.join(ROOT_DIR, "es", "guias", "**", "*.html"), recursive=True)
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "trivia", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(os.path.join(ROOT_DIR, "es", "trivia", "**", "*.html"), recursive=True)
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "answers", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(
                    os.path.join(ROOT_DIR, "es", "respuestas", "**", "*.html"), recursive=True
                )
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "clubs", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(os.path.join(ROOT_DIR, "es", "clubes", "**", "*.html"), recursive=True)
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "nations", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(
                    os.path.join(ROOT_DIR, "es", "selecciones", "**", "*.html"), recursive=True
                )
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "awards", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(os.path.join(ROOT_DIR, "es", "premios", "**", "*.html"), recursive=True)
            )
        )
        self.assertEqual(
            len(non_game_pages),
            381,
            f"Expected 381 non-game HTML pages, found {len(non_game_pages)}",
        )
        for path in non_game_pages:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            self.assertIn(
                f"games/footy-shell.min.js?v={expected_v}",
                html,
                f"Non-game page {rel} must load games/footy-shell.min.js?v={expected_v}",
            )
            self.assertNotIn(
                "footy-ui.min.js",
                html,
                f"Non-game page {rel} must not load monolithic games/footy-ui.min.js",
            )
        league_mode_pages = sorted(
            glob.glob(os.path.join(ROOT_DIR, "leagues", "*", "*", "index.html"))
        ) + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "ligas", "*", "*", "index.html")))
        self.assertEqual(
            len(league_mode_pages),
            218,
            f"Expected 218 curated playable League x Mode pages, found {len(league_mode_pages)}",
        )
        deployed_pages = (
            non_game_pages
            + league_mode_pages
            + sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
        )
        self.assertGreaterEqual(
            len(deployed_pages), 182, f"Expected >=182 deployed pages, found {len(deployed_pages)}"
        )
        for path in deployed_pages:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            self.assertIsNone(
                unmin_tag_re.search(html), f"Unminified runtime asset tag found in {rel}"
            )
            self.assertIsNotNone(
                min_tag_re.search(html), f"Expected minified runtime asset tag in {rel}"
            )

    def test_extracted_minified_game_engines_and_html_budgets(self):
        expected_v = fetch_daily.ASSET_VERSION
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as f:
            live_game_ids = [g["id"] for g in json.load(f) if g.get("status") != "coming_soon"]
        self.assertEqual(len(live_game_ids), 14)

        # 1. Verify shared top10 engine and all 11 per-game engines have readable + minified files
        top10_src = os.path.join(ROOT_DIR, "games", "footy-top10-engine.js")
        top10_min = os.path.join(ROOT_DIR, "games", "footy-top10-engine.min.js")
        self.assertTrue(os.path.isfile(top10_src))
        self.assertTrue(os.path.isfile(top10_min))
        self.assertLess(os.path.getsize(top10_min), os.path.getsize(top10_src))

        for gid in live_game_ids:
            src_path = os.path.join(ROOT_DIR, "src", "engines", f"{gid}.js")
            min_path = os.path.join(ROOT_DIR, "games", "engines", f"{gid}.min.js")
            self.assertTrue(os.path.isfile(src_path), f"Missing {src_path}")
            self.assertTrue(os.path.isfile(min_path), f"Missing {min_path}")
            self.assertLess(
                os.path.getsize(min_path),
                os.path.getsize(src_path),
                f"Expected minified {gid}.min.js to be smaller than src/engines/{gid}.js",
            )

        # 2. Verify all compiled EN/ES game pages reference versioned minified engines,
        #    have zero inline engine scripts > 2 KB, and stay under the 15.5 KB avg gz6 budget
        #    (13.5 KB baseline + ~0.6 KB gz6 inlined consent bootstrap + headroom when
        #    multiple ~55 KB national-team player_chain puzzles fall in the 7-day archive)
        game_pages = sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html"))) + sorted(
            glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html"))
        )
        self.assertGreaterEqual(len(game_pages), 22)

        script_re = re.compile(r"<script([^>]*)>(.*?)</script>", re.DOTALL | re.IGNORECASE)
        gz_sizes = []
        for path in game_pages:
            rel = os.path.relpath(path, ROOT_DIR)
            base = os.path.basename(path)
            gid = re.sub(r"_(?:d\d+|p\d+)\.html$", "", base).removesuffix(".html")
            with open(path, "rb") as f:
                raw_bytes = f.read()
            gz_sizes.append(len(gzip.compress(raw_bytes, compresslevel=6)))
            html = raw_bytes.decode("utf-8")

            self.assertIn(
                f"games/engines/{gid}.min.js?v={expected_v}",
                html,
                f"{rel} missing versioned engines/{gid}.min.js?v={expected_v}",
            )
            self.assertNotIn(
                "footy-top10-engine.js",
                html,
                f"{rel} must not load unminified footy-top10-engine.js",
            )
            self.assertNotIn(
                "footy-engine-kit.js",
                html,
                f"{rel} must not load unminified footy-engine-kit.js",
            )
            self.assertIn(
                f"games/footy-engine-kit.min.js?v={expected_v}",
                html,
                f"{rel} missing versioned footy-engine-kit.min.js?v={expected_v}",
            )
            if gid in ("top_transfers", "top_scorers"):
                self.assertIn(
                    f"games/footy-top10-engine.min.js?v={expected_v}",
                    html,
                    f"{rel} missing versioned footy-top10-engine.min.js?v={expected_v}",
                )

            for attrs, body in script_re.findall(html):
                if re.search(r"\bsrc\s*=", attrs, re.I):
                    continue
                if re.search(r'\bid\s*=\s*["\']daily-game-data["\']', attrs, re.I):
                    continue
                if re.search(r'\btype\s*=\s*["\']application/ld\+json["\']', attrs, re.I):
                    continue
                self.assertLessEqual(
                    len(body.encode("utf-8")),
                    2048,
                    f"{rel} has oversized inline script ({len(body.encode('utf-8'))} bytes)",
                )

        # Cap raised from 15.5 KB to 15.65 KB (+0.15 KB) for the compact synchronous <head>
        # PWA event buffer shim inlined via games/footy-consent-init.min.js, to 15.75 KB
        # (+0.10 KB) after PR #592 added 4 strategy guide links to GEO:GAME_FOOTER_LINKS,
        # to 16.0 KB (+0.25 KB) for PR #593 Pass & Play VideoGame playMode/numberOfPlayers
        # JSON-LD, 4th FAQ, 2-player guide footer link, and PR #595 54-route promoted league links,
        # and to 17.0 KB for PR #777 83-route promoted league links across all 12 modes and 32 entity hubs,
        # and to 17.05 KB (+0.05 KB) for 3-digit ASSET_VERSION (?v=101+) and modulepreload chunk hash
        # gzip entropy headroom above main's 16.998 KB baseline (no HTML content growth),
        # and to 17.10 KB (+0.05 KB) for PR #1089 trilingual hreflang="pt-BR" + EN|ES|PT switcher on
        # the 96 pilot game pages and "Portuguese" in Organization availableLanguage,
        # and to 17.20 KB (+0.10 KB) for the eager gameplay-only streak-core chunk modulepreload link
        # and 7-day archive variance when three ~55 KB national-team player_chain puzzles (d0/d2/d7)
        # overlap simultaneously above main's 17.098 KB baseline,
        # and to 17.30 KB (+0.10 KB) for the 14 CONMEBOL (Brasileirão + Copa Libertadores) promoted
        # league-mode cross-links added to PROMOTED_MODE_LEAGUE_LINKS on the 7 CONMEBOL modes,
        # and to 17.35 KB (+0.05 KB) for the WCAG 2.2 SC 2.1.1 focusable .fa-scroll-region wrapper
        # (tabindex="0" role="region" aria-labelledby="quick-facts-heading") on Quick Facts tables,
        # and to 17.40 KB (+0.05 KB) for the 13th daily mode (Footy Grid) suggestion link across all
        # compiled game pages.
        avg_gz_kb = (sum(gz_sizes) / len(gz_sizes)) / 1024.0
        self.assertLess(
            avg_gz_kb,
            17.40,
            f"Average compiled game HTML gz6 size {avg_gz_kb:.2f} KB exceeds 17.40 KB budget",
        )

    def test_embedded_players_manifest_parity(self):
        """Verify games/footy-ui.js and games/footy-ui.min.js embed games/catalog/players/_manifest.json accurately."""
        manifest_path = os.path.join(ROOT_DIR, "games", "catalog", "players", "_manifest.json")
        with open(manifest_path, encoding="utf-8") as f:
            expected_manifest = json.load(f)

        node_script = f"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const {{ pathToFileURL }} = require('url');

const expected = {json.dumps(expected_manifest)};

async function checkBundle(bundlePath, isEsm) {{
  const fetchedUrls = [];
  const store = {{}};
  const storage = {{
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {{ store[k] = String(v); }},
    removeItem: (k) => {{ delete store[k]; }},
  }};
  const doc = {{
    readyState: 'loading',
    documentElement: {{ lang: 'en', style: {{ setProperty() {{}} }} }},
    head: {{ appendChild() {{}} }},
    body: {{ appendChild() {{}}, classList: {{ add() {{}}, remove() {{}} }} }},
    scripts: [{{ getAttribute: (a) => (a === 'src' ? '../games/footy-ui.min.js?v=1' : null), src: '../games/footy-ui.min.js?v=1' }}],
    currentScript: null,
    addEventListener() {{}},
    querySelector() {{ return null; }},
    querySelectorAll() {{ return []; }},
    getElementById() {{ return null; }},
    createElement() {{ return {{ style: {{}}, setAttribute() {{}}, appendChild() {{}}, classList: {{ add() {{}} }} }}; }},
  }};
  const fetchFn = async (url) => {{
    fetchedUrls.push(url);
    return {{ ok: true, status: 200, json: async () => [] }};
  }};
  let catalog;
  if (isEsm) {{
    const g = globalThis;
    g.window = g;
    g.self = g;
    g.document = doc;
    g.localStorage = storage;
    g.sessionStorage = storage;
    g.location = {{ pathname: '/games/top_transfers.html', search: '', origin: 'https://playmaker.best', href: 'https://playmaker.best/games/top_transfers.html' }};
    g.matchMedia = () => ({{ matches: false, addEventListener() {{}} }});
    g.addEventListener = () => {{}};
    Object.defineProperty(g, 'navigator', {{ value: {{ language: 'en-US', userAgent: 'node-test' }}, configurable: true, writable: true }});
    Object.defineProperty(g, 'fetch', {{ value: fetchFn, configurable: true, writable: true }});
    delete g.FootyUI;
    await import(pathToFileURL(path.resolve(bundlePath)).href + '?v=1');
    catalog = g.FootyUI.FootyCatalog;
  }} else {{
    const sandbox = {{
      console,
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams,
      encodeURIComponent,
      decodeURIComponent,
      fetch: fetchFn,
      document: doc,
      localStorage: storage,
      sessionStorage: storage,
      navigator: {{ language: 'en-US', userAgent: 'node-test' }},
      location: {{ pathname: '/games/top_transfers.html', search: '', origin: 'https://playmaker.best', href: 'https://playmaker.best/games/top_transfers.html' }},
      matchMedia: () => ({{ matches: false, addEventListener() {{}} }}),
      addEventListener() {{}},
    }};
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(fs.readFileSync(bundlePath, 'utf8'), sandbox);
    catalog = sandbox.window.FootyUI.FootyCatalog;
  }}

  const res = await catalog.loadManifest('players');
  assert.strictEqual(res.ok, true, bundlePath + ': loadManifest must return ok: true');
  assert.strictEqual(res.cached, true, bundlePath + ': embedded manifest must be pre-cached');
  assert.deepStrictEqual(
    Array.from(res.manifest.split2).sort(),
    expected.split2,
    bundlePath + ': embedded split2 must match games/catalog/players/_manifest.json'
  );
  assert.deepStrictEqual(
    Array.from(res.manifest.split3).sort(),
    expected.split3,
    bundlePath + ': embedded split3 must match games/catalog/players/_manifest.json'
  );
  assert.strictEqual((await catalog.resolveShardPrefix('players', 'me')).prefix, 'me');
  assert.strictEqual((await catalog.resolveShardPrefix('players', 'ma')).prefix, 'ma');
  assert.strictEqual((await catalog.resolveShardPrefix('players', 'mar')).prefix, 'mar');
  assert.strictEqual((await catalog.resolveShardPrefix('players', 'marc')).prefix, 'marc');
  assert.strictEqual((await catalog.resolveShardPrefix('players', 'Pele')).prefix, 'pel');
  assert.strictEqual(
    fetchedUrls.length,
    0,
    bundlePath + ': manifest resolution must trigger 0 network fetches, got ' + JSON.stringify(fetchedUrls)
  );
}}

(async () => {{
  await checkBundle('games/footy-ui.js', false);
  await checkBundle('games/footy-ui.min.js', true);
}})().catch((err) => {{
  console.error(err);
  process.exit(1);
}});
"""
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=ROOT_DIR,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            res.returncode, 0, f"Embedded manifest parity check failed:\n{res.stderr}\n{res.stdout}"
        )

    def test_static_entry_chunk_graph_counts_bare_and_transitive_imports(self):
        """Verify fetch_daily.get_static_entry_chunks traverses bare and nested static imports for budget accounting."""
        with tempfile.TemporaryDirectory() as tmp_dir:
            chunks_dir = os.path.join(tmp_dir, "games", "chunks")
            os.makedirs(chunks_dir, exist_ok=True)

            entry_bytes = (
                b'import{a}from"./chunks/chunk-DIRECT.js";'
                b'import"./chunks/chunk-BARE.js";'
                b'const lazy=()=>import("./chunks/modal-LAZY.js");'
                b"console.log(a,lazy);\n"
            )
            direct_bytes = (
                b'import{n}from"./chunk-NESTED-FROM.js";export const a=n+1;' + b"//pad-direct-" * 30
            )
            bare_bytes = b'import"./chunk-NESTED-BARE.js";window.__b=1;' + b"//pad-bare-" * 30
            nested_from_bytes = b"export const n=41;" + b"//pad-nested-from-" * 40
            nested_bare_bytes = b"window.__nb=2;" + b"//pad-nested-bare-" * 40
            lazy_bytes = b"export const ignored=true;" + b"//pad-lazy-" * 50

            with open(os.path.join(tmp_dir, "games", "footy-shell.min.js"), "wb") as f:
                f.write(entry_bytes)
            for name, payload in (
                ("chunk-DIRECT.js", direct_bytes),
                ("chunk-BARE.js", bare_bytes),
                ("chunk-NESTED-FROM.js", nested_from_bytes),
                ("chunk-NESTED-BARE.js", nested_bare_bytes),
                ("modal-LAZY.js", lazy_bytes),
            ):
                with open(os.path.join(chunks_dir, name), "wb") as f:
                    f.write(payload)

            discovered = fetch_daily.get_static_entry_chunks(
                entry_rel_path="games/footy-shell.min.js",
                root_dir=tmp_dir,
            )
            self.assertEqual(
                discovered,
                [
                    "chunk-BARE.js",
                    "chunk-DIRECT.js",
                    "chunk-NESTED-BARE.js",
                    "chunk-NESTED-FROM.js",
                ],
                "get_static_entry_chunks must include bare and transitive static imports while excluding dynamic imports",
            )

            expected_raw = (
                len(entry_bytes)
                + len(direct_bytes)
                + len(bare_bytes)
                + len(nested_from_bytes)
                + len(nested_bare_bytes)
            )
            expected_gz6 = sum(
                len(gzip.compress(b, compresslevel=6))
                for b in (
                    entry_bytes,
                    direct_bytes,
                    bare_bytes,
                    nested_from_bytes,
                    nested_bare_bytes,
                )
            )
            graph_raw = len(entry_bytes)
            graph_gz6 = len(gzip.compress(entry_bytes, compresslevel=6))
            for chunk_name in discovered:
                with open(os.path.join(chunks_dir, chunk_name), "rb") as f:
                    cbytes = f.read()
                graph_raw += len(cbytes)
                graph_gz6 += len(gzip.compress(cbytes, compresslevel=6))

            self.assertEqual(graph_raw, expected_raw)
            self.assertEqual(graph_gz6, expected_gz6)

    def test_footy_shell_bundle_budget_and_non_game_pages(self):
        """Verify games/footy-shell.min.js size budgets, Node vm parity with lobby/feedback, and adoption across all 65 non-game pages."""
        expected_v = fetch_daily.ASSET_VERSION
        shell_src_path = os.path.join(ROOT_DIR, "games", "footy-shell.js")
        shell_min_path = os.path.join(ROOT_DIR, "games", "footy-shell.min.js")
        self.assertTrue(os.path.isfile(shell_src_path), "Missing games/footy-shell.js")
        self.assertTrue(os.path.isfile(shell_min_path), "Missing games/footy-shell.min.js")

        with open(shell_src_path, "rb") as f:
            shell_src_bytes = f.read()
        with open(shell_min_path, "rb") as f:
            shell_min_bytes = f.read()
        with open(os.path.join(ROOT_DIR, "games", "footy-ui.min.js"), "rb") as f:
            ui_min_bytes = f.read()
        chunk_paths = sorted(glob.glob(os.path.join(ROOT_DIR, "games", "chunks", "*.js")))
        ui_total_raw_bytes = len(ui_min_bytes)
        ui_total_gz_bytes = len(gzip.compress(ui_min_bytes, compresslevel=6))
        for chunk_path in chunk_paths:
            with open(chunk_path, "rb") as f:
                cbytes = f.read()
            ui_total_raw_bytes += len(cbytes)
            ui_total_gz_bytes += len(gzip.compress(cbytes, compresslevel=6))

        shell_min_text = shell_min_bytes.decode("utf-8")
        shell_static_chunks = fetch_daily.get_static_entry_chunks(
            entry_rel_path="games/footy-shell.min.js",
            root_dir=ROOT_DIR,
        )
        shell_dynamic_chunks = sorted(
            set(re.findall(r'import\("\./chunks/([^"]+\.js)"\)', shell_min_text))
        )
        ui_static_chunks = fetch_daily.get_static_entry_chunks(
            entry_rel_path="games/footy-ui.min.js",
            root_dir=ROOT_DIR,
        )

        self.assertGreater(
            len(shell_static_chunks),
            0,
            "games/footy-shell.min.js must statically import shared core chunk(s) from ./chunks/",
        )
        self.assertTrue(
            set(shell_static_chunks).issubset(set(ui_static_chunks)),
            f"games/footy-shell.min.js ({shell_static_chunks}) static core chunks must be shared with games/footy-ui.min.js ({ui_static_chunks})",
        )
        gameplay_only_static_chunks = sorted(set(ui_static_chunks) - set(shell_static_chunks))
        self.assertLessEqual(
            len(gameplay_only_static_chunks),
            1,
            f"Expected at most 1 gameplay-only static chunk (streak-core) in games/footy-ui.min.js; got {gameplay_only_static_chunks}",
        )
        for feature in ("feedback", "settings"):
            self.assertTrue(
                any(c.startswith(f"{feature}-") for c in shell_dynamic_chunks),
                f"Expected dynamic import for {feature} chunk in games/footy-shell.min.js; got {shell_dynamic_chunks}",
            )
            self.assertFalse(
                any(c.startswith(f"{feature}-") for c in shell_static_chunks),
                f"Modal chunk {feature} must not be statically imported by games/footy-shell.min.js",
            )

        shell_initial_raw_bytes = len(shell_min_bytes)
        shell_initial_gz_bytes = len(gzip.compress(shell_min_bytes, compresslevel=6))
        shell_initial_texts = [shell_min_text]
        for chunk_name in shell_static_chunks:
            chunk_path = os.path.join(ROOT_DIR, "games", "chunks", chunk_name)
            self.assertTrue(os.path.isfile(chunk_path), f"Missing static shell chunk {chunk_name}")
            with open(chunk_path, "rb") as f:
                cbytes = f.read()
            shell_initial_raw_bytes += len(cbytes)
            shell_initial_gz_bytes += len(gzip.compress(cbytes, compresslevel=6))
            shell_initial_texts.append(cbytes.decode("utf-8"))

        shell_raw_kb = len(shell_min_bytes) / 1024.0
        shell_gz_kb = len(gzip.compress(shell_min_bytes, compresslevel=6)) / 1024.0
        shell_initial_raw_kb = shell_initial_raw_bytes / 1024.0
        shell_initial_gz_kb = shell_initial_gz_bytes / 1024.0
        ui_total_gz_kb = ui_total_gz_bytes / 1024.0

        self.assertLess(
            len(shell_min_bytes),
            len(shell_src_bytes),
            "games/footy-shell.min.js must be smaller than games/footy-shell.js",
        )
        self.assertLess(
            shell_raw_kb,
            6.0,
            f"footy-shell.min.js ESM entry raw size too large: {shell_raw_kb:.2f} KB (cap 6 KB)",
        )
        self.assertLess(
            shell_gz_kb,
            3.0,
            f"footy-shell.min.js ESM entry gz6 size too large: {shell_gz_kb:.2f} KB (cap 3 KB)",
        )
        ui_initial_raw_bytes = len(ui_min_bytes)
        ui_initial_gz_bytes = len(gzip.compress(ui_min_bytes, compresslevel=6))
        for chunk_name in ui_static_chunks:
            chunk_path = os.path.join(ROOT_DIR, "games", "chunks", chunk_name)
            with open(chunk_path, "rb") as f:
                cbytes = f.read()
            ui_initial_raw_bytes += len(cbytes)
            ui_initial_gz_bytes += len(gzip.compress(cbytes, compresslevel=6))

        # Eager gameplay-only streak-core static chunk (+7.4 KB raw / +3.1 KB gz6) is included
        # in footy-ui.min.js (never footy-shell.min.js) to eliminate cold-boot/offline streak races.
        ui_initial_raw_cap = 136000
        ui_initial_gz_cap = 58950
        for _label, _sz, _cap in (
            (
                "games/footy-shell.min.js initial graph (raw)",
                shell_initial_raw_bytes,
                int(68.5 * 1024),
            ),
            (
                "games/footy-shell.min.js initial graph (gz6)",
                shell_initial_gz_bytes,
                int(27.5 * 1024),
            ),
            (
                "games/footy-ui.min.js initial ESM graph (raw)",
                ui_initial_raw_bytes,
                ui_initial_raw_cap,
            ),
            (
                "games/footy-ui.min.js initial ESM graph (gz6)",
                ui_initial_gz_bytes,
                ui_initial_gz_cap,
            ),
        ):
            _rem = _cap - _sz
            _pct = (_sz / _cap) * 100.0
            print(f"[budget] {_label}: {_sz} B / {_cap} B ({_pct:.1f}% used, {_rem} B headroom)")
            if _sz / _cap > 0.90:
                print(
                    f"::warning::Bundle budget >90%: {_label} is at {_sz} B / {_cap} B "
                    f"({_pct:.1f}%, {_rem} B remaining)"
                )

        self.assertLessEqual(
            ui_initial_raw_bytes,
            ui_initial_raw_cap,
            f"footy-ui.min.js initial ESM graph raw size too large: {ui_initial_raw_bytes} B (cap {ui_initial_raw_cap} B)",
        )
        self.assertLessEqual(
            ui_initial_gz_bytes,
            ui_initial_gz_cap,
            f"footy-ui.min.js initial ESM graph gz6 size too large: {ui_initial_gz_bytes} B (cap {ui_initial_gz_cap} B)",
        )
        self.assertLess(
            shell_initial_raw_kb,
            68.5,
            f"footy-shell.min.js initial graph raw size too large: {shell_initial_raw_kb:.2f} KB (cap 68.5 KB)",
        )
        self.assertLess(
            shell_initial_gz_kb,
            27.5,
            f"footy-shell.min.js initial graph gz6 size too large: {shell_initial_gz_kb:.2f} KB (cap 27.5 KB)",
        )
        self.assertGreaterEqual(
            ui_total_gz_kb - shell_initial_gz_kb,
            35.0,
            f"footy-shell.min.js initial graph must save >=35 KB gz6 vs full footy-ui ESM runtime (saved {ui_total_gz_kb - shell_initial_gz_kb:.2f} KB)",
        )
        self.assertGreaterEqual(
            1.0 - (shell_initial_raw_bytes / ui_total_raw_bytes),
            0.55,
            "footy-shell.min.js initial graph must cut raw JS by >=55% vs full footy-ui ESM runtime",
        )
        self.assertGreaterEqual(
            1.0 - (shell_initial_gz_kb / ui_total_gz_kb),
            0.55,
            "footy-shell.min.js initial graph must cut gz6 JS by >=55% vs full footy-ui ESM runtime",
        )

        shell_initial_combined = "\n".join(shell_initial_texts)
        for gameplay_token in (
            "FAST_DIACRITIC_MAP",
            "FootyCatalog",
            "FootyDropdown",
            "FootyLives",
            "FootyModal",
            "startVarReview",
            "initHowToPlay",
            "initStatsModal",
            "initChallenge",
            "CLUB_ALIASES",
            "streak_freeze_used",
            "frozen_grace",
            "repair_available",
            "lastEarnedAtStreak",
        ):
            self.assertNotIn(
                gameplay_token,
                shell_initial_combined,
                f"Gameplay-only symbol {gameplay_token} leaked into games/footy-shell.min.js or its static chunks",
            )

        node_script = f"""
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');
const {{ pathToFileURL }} = require('url');

const store = {{}};
const storage = {{
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => {{ store[k] = String(v); }},
  removeItem: (k) => {{ delete store[k]; }},
}};
const doc = {{
  readyState: 'loading',
  documentElement: {{ lang: 'en', style: {{ setProperty() {{}} }} }},
  head: {{ appendChild() {{}} }},
  body: {{ appendChild() {{}}, classList: {{ add() {{}}, remove() {{}} }} }},
  scripts: [{{ getAttribute: (a) => (a === 'src' ? 'games/footy-shell.min.js?v={expected_v}' : null), src: 'games/footy-shell.min.js?v={expected_v}' }}],
  currentScript: null,
  addEventListener() {{}},
  querySelector() {{ return null; }},
  querySelectorAll() {{ return []; }},
  getElementById() {{ return null; }},
  createElement() {{ return {{ style: {{}}, setAttribute() {{}}, appendChild() {{}}, remove() {{}}, classList: {{ add() {{}}, remove() {{}} }} }}; }},
}};
const sandbox = {{
  console,
  setTimeout: () => 0,
  clearTimeout: () => {{}},
  requestAnimationFrame: () => 0,
  URL,
  URLSearchParams,
  encodeURIComponent,
  decodeURIComponent,
  fetch: async () => ({{ ok: true, status: 200, json: async () => [] }}),
  document: doc,
  localStorage: storage,
  sessionStorage: storage,
  navigator: {{ language: 'en-US', userAgent: 'node-test' }},
  location: {{ hostname: 'playmaker.best', pathname: '/', search: '', origin: 'https://playmaker.best', href: 'https://playmaker.best/' }},
  matchMedia: () => ({{ matches: false, addEventListener() {{}} }}),
  addEventListener() {{}},
}};
sandbox.window = sandbox;
sandbox.self = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

(async () => {{
  vm.runInContext(fs.readFileSync('games/footy-i18n.en.min.js', 'utf8'), sandbox);
  const g = globalThis;
  g.window = g;
  g.self = g;
  g.document = doc;
  g.localStorage = storage;
  g.sessionStorage = storage;
  g.location = sandbox.location;
  g.matchMedia = sandbox.matchMedia;
  g.addEventListener = sandbox.addEventListener;
  g.FootyI18n = sandbox.window.FootyI18n;
  Object.defineProperty(g, 'navigator', {{ value: sandbox.navigator, configurable: true, writable: true }});
  Object.defineProperty(g, 'fetch', {{ value: sandbox.fetch, configurable: true, writable: true }});
  await import(pathToFileURL(path.resolve('games/footy-shell.min.js')).href);
  sandbox.window.FootyUI = g.FootyUI;
  sandbox.window.FootyConsent = g.FootyConsent;
  vm.runInContext(fs.readFileSync('games/footy-lobby.min.js', 'utf8'), sandbox);

  assert.strictEqual(typeof sandbox.window.FootyUI, 'object', 'Shell window.FootyUI missing');
  assert.strictEqual(typeof sandbox.window.FootyConsent, 'object', 'Shell window.FootyConsent missing');
  assert.strictEqual(typeof sandbox.window.FootyLobby, 'object', 'Shell window.FootyLobby missing');
  for (const fn of [
    'FootyDailyProgress',
    'FootyStorage',
    'getGamePuzzleNum',
    'initAccentColor',
    'isNewGame',
    'trackEvent',
    'submitFeedbackPayload',
    'initSupportForms',
    'remapEmojiGrid',
    'toast',
  ]) {{
    assert.ok(sandbox.window.FootyUI[fn], 'Shell FootyUI.' + fn + ' missing');
  }}
  for (const excluded of [
    'FootyCatalog',
    'FootyDropdown',
    'FootyLives',
    'FootyModal',
    'startVarReview',
    'normalizeStr',
    'CLUB_ALIASES',
    'initHowToPlay',
    'initStatsModal',
    'initChallenge',
    'share',
  ]) {{
    assert.strictEqual(
      sandbox.window.FootyUI[excluded],
      undefined,
      'Gameplay-only API FootyUI.' + excluded + ' must not be exported by footy-shell.min.js'
    );
  }}
  sandbox.window.FootyUI.trackEvent('shell_smoke_test', {{ page: 'lobby' }});
  sandbox.location.hostname = 'localhost';
  const fbRes = await sandbox.window.FootyUI.submitFeedbackPayload({{ message: 'test' }});
  assert.strictEqual(fbRes.skipped, true, 'submitFeedbackPayload should skip on localhost');
}})().catch((err) => {{
  console.error(err);
  process.exit(1);
}});
"""
        res = subprocess.run(
            ["node", "-e", node_script],
            cwd=ROOT_DIR,
            capture_output=True,
            text=True,
            check=False,
        )
        self.assertEqual(
            res.returncode, 0, f"Shell Node vm parity check failed:\n{res.stderr}\n{res.stdout}"
        )

        non_game_pages = (
            [
                os.path.join(ROOT_DIR, p)
                for p in (
                    "index.html",
                    "es/index.html",
                    "about.html",
                    "es/about.html",
                    "contact.html",
                    "es/contact.html",
                    "report-bug.html",
                    "es/report-bug.html",
                    "privacy.html",
                    "es/privacy.html",
                    "terms.html",
                    "es/terms.html",
                    "marketing.html",
                    "es/marketing.html",
                    "404.html",
                    "leagues/index.html",
                    "es/ligas/index.html",
                )
                if os.path.isfile(os.path.join(ROOT_DIR, p))
            ]
            + sorted(glob.glob(os.path.join(ROOT_DIR, "leagues", "*", "index.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "ligas", "*", "index.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "guides", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(os.path.join(ROOT_DIR, "es", "guias", "**", "*.html"), recursive=True)
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "trivia", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(os.path.join(ROOT_DIR, "es", "trivia", "**", "*.html"), recursive=True)
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "answers", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(
                    os.path.join(ROOT_DIR, "es", "respuestas", "**", "*.html"), recursive=True
                )
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "clubs", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(os.path.join(ROOT_DIR, "es", "clubes", "**", "*.html"), recursive=True)
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "nations", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(
                    os.path.join(ROOT_DIR, "es", "selecciones", "**", "*.html"), recursive=True
                )
            )
            + sorted(glob.glob(os.path.join(ROOT_DIR, "awards", "**", "*.html"), recursive=True))
            + sorted(
                glob.glob(os.path.join(ROOT_DIR, "es", "premios", "**", "*.html"), recursive=True)
            )
        )
        self.assertEqual(
            len(non_game_pages),
            383,
            f"Expected 383 non-game HTML pages, found {len(non_game_pages)}",
        )
        shell_mod_re = re.compile(
            r'<script\s+type="module"\s+src="[^"]*games/footy-shell\.min\.js\?v='
            + re.escape(str(expected_v))
            + r'"\s*></script>'
        )
        league_hub_dep_re = re.compile(
            r'<script\b([^>]*)src="([^"]*games/footy-league-hub\.min\.js\?v='
            + re.escape(str(expected_v))
            + r')"([^>]*)>'
        )
        league_hub_paths = {
            "leagues/premier-league/index.html",
            "leagues/la-liga/index.html",
            "leagues/champions-league/index.html",
            "leagues/serie-a/index.html",
            "leagues/bundesliga/index.html",
            "leagues/ligue-1/index.html",
            "leagues/world-cup/index.html",
            "es/ligas/premier-league/index.html",
            "es/ligas/la-liga/index.html",
            "es/ligas/champions-league/index.html",
            "es/ligas/serie-a/index.html",
            "es/ligas/bundesliga/index.html",
            "es/ligas/ligue-1/index.html",
            "es/ligas/mundial/index.html",
        }
        shell_static_chunks = fetch_daily.get_static_footy_shell_chunks(ROOT_DIR)
        self.assertGreaterEqual(
            len(shell_static_chunks),
            1,
            "Expected at least one static chunk for games/footy-shell.min.js",
        )
        shell_preload_re = re.compile(
            r'<link\s+rel="modulepreload"\s+href="([^"]*games/chunks/([^"]+\.js))"\s*/?>'
        )
        for path in non_game_pages:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            rel_posix = rel.replace(os.sep, "/")
            expected_prefix = "/" if rel_posix == "404.html" else "../" * rel_posix.count("/")
            head_end = html.lower().find("</head>")
            self.assertGreater(head_end, 0, f"{rel} missing </head>")
            head_html = html[:head_end]
            found_preload_hrefs = [m.group(1) for m in shell_preload_re.finditer(head_html)]
            expected_preload_hrefs = [
                f"{expected_prefix}games/chunks/{c}" for c in shell_static_chunks
            ]
            self.assertEqual(
                found_preload_hrefs,
                expected_preload_hrefs,
                f"{rel} <head> modulepreload links must match static footy-shell.min.js chunks with prefix {expected_prefix!r}",
            )
            m_shell = shell_mod_re.search(html)
            self.assertIsNotNone(
                m_shell,
                f'Non-game page {rel} must load games/footy-shell.min.js?v={expected_v} with type="module"',
            )
            self.assertNotIn(
                "footy-league-mode.min.js",
                html,
                f"Non-game page {rel} must not load full games/footy-league-mode.min.js",
            )
            hub_matches = list(league_hub_dep_re.finditer(html))
            if rel_posix in league_hub_paths:
                self.assertEqual(
                    len(hub_matches),
                    1,
                    f"{rel}: league hub must load games/footy-league-hub.min.js?v={expected_v} once",
                )
            for m_dep in hub_matches:
                attrs = (m_dep.group(1) or "") + " " + (m_dep.group(3) or "")
                self.assertRegex(
                    attrs,
                    r"\bdefer\b",
                    f"{rel}: footy-league-hub.min.js must have defer attribute",
                )
                self.assertGreater(
                    m_dep.start(),
                    m_shell.start(),
                    f"{rel}: footy-league-hub.min.js must appear after footy-shell.min.js",
                )
            self.assertNotIn(
                "footy-ui.min.js",
                html,
                f"Non-game page {rel} must not load monolithic games/footy-ui.min.js",
            )
            rel_posix = rel.replace(os.sep, "/")
            is_lobby_page = rel_posix in ("index.html", "es/index.html")
            i18n_prefix = "footy-i18n" if is_lobby_page else "footy-i18n-shell"
            if rel_posix == "404.html":
                self.assertIn(f"/games/footy-i18n-shell.en.min.js?v={expected_v}", html)
                self.assertIn(f"/games/footy-i18n-shell.es.min.js?v={expected_v}", html)
                self.assertNotIn("footy-i18n.min.js", html)
                self.assertNotIn("footy-i18n.en.min.js", html)
                self.assertNotIn("footy-i18n.es.min.js", html)
            elif rel_posix.startswith("es/"):
                self.assertIn(
                    f"games/{i18n_prefix}.es.min.js?v={expected_v}",
                    html,
                    f"Spanish page {rel_posix} must load games/{i18n_prefix}.es.min.js?v={expected_v}",
                )
                self.assertNotIn(
                    "footy-i18n.en.min.js",
                    html,
                    f"Spanish page {rel_posix} must not load English i18n bundle",
                )
                self.assertNotIn(
                    "footy-i18n-shell.en.min.js",
                    html,
                    f"Spanish page {rel_posix} must not load English shell i18n bundle",
                )
                self.assertNotIn("footy-i18n.min.js", html)
            else:
                self.assertIn(
                    f"games/{i18n_prefix}.en.min.js?v={expected_v}",
                    html,
                    f"English page {rel_posix} must load games/{i18n_prefix}.en.min.js?v={expected_v}",
                )
                self.assertNotIn(
                    "footy-i18n.es.min.js",
                    html,
                    f"English page {rel_posix} must not load Spanish i18n bundle",
                )
                self.assertNotIn(
                    "footy-i18n-shell.es.min.js",
                    html,
                    f"English page {rel_posix} must not load Spanish shell i18n bundle",
                )
                self.assertNotIn("footy-i18n.min.js", html)

    def test_footy_ui_esm_code_splitting_and_script_order(self):
        """Verify ESM code-split entry reduction, modal chunk isolation, and module/defer script order across all game pages."""
        baseline_raw = 194025
        baseline_gz = 69878

        entry_path = os.path.join(ROOT_DIR, "games", "footy-ui.min.js")
        with open(entry_path, "rb") as f:
            entry_bytes = f.read()
        entry_text = entry_bytes.decode("utf-8")
        entry_raw = len(entry_bytes)
        entry_gz = len(gzip.compress(entry_bytes, compresslevel=6))

        # Entry chunk alone must drop by >=25% raw and >=25% gz6 vs 168afeed
        self.assertGreaterEqual(
            1.0 - (entry_raw / baseline_raw),
            0.25,
            f"footy-ui.min.js raw size {entry_raw} B must drop >=25% vs {baseline_raw} B",
        )
        self.assertGreaterEqual(
            1.0 - (entry_gz / baseline_gz),
            0.25,
            f"footy-ui.min.js gz6 size {entry_gz} B must drop >=25% vs {baseline_gz} B",
        )

        # Entry + statically imported shared core chunks must also drop by >=25% raw and gz6
        static_chunks = sorted(set(re.findall(r'from"\./chunks/([^"]+\.js)"', entry_text)))
        dynamic_chunks = sorted(set(re.findall(r'import\("\./chunks/([^"]+\.js)"\)', entry_text)))
        initial_raw = entry_raw
        initial_gz = entry_gz
        for chunk_name in static_chunks:
            chunk_path = os.path.join(ROOT_DIR, "games", "chunks", chunk_name)
            self.assertTrue(os.path.isfile(chunk_path), f"Missing static chunk {chunk_name}")
            with open(chunk_path, "rb") as f:
                cbytes = f.read()
            initial_raw += len(cbytes)
            initial_gz += len(gzip.compress(cbytes, compresslevel=6))

        self.assertGreaterEqual(
            1.0 - (initial_raw / baseline_raw),
            0.25,
            f"Initial ESM graph raw size {initial_raw} B must drop >=25% vs {baseline_raw} B",
        )
        self.assertGreaterEqual(
            1.0 - (initial_gz / baseline_gz),
            0.20,
            f"Initial ESM graph gz6 size {initial_gz} B must drop >=20.0% vs {baseline_gz} B",
        )

        # Lazy-loaded FootyModal facade budget: total initial ESM graph (entry + static chunks)
        # accounts for the client-side analytics batch queue added to analytics.js in PR #525,
        # the inline clear button / two-step Escape reset added to dropdown.js in PR #532,
        # the Open Challenge header trigger / lazy-loader facade added to index.js in PR #539,
        # the Transfermarkt club alias groups plus evidenceMentionsClub parity added to
        # normalization.js in PR #562, the centralized Pass & Play analytics mode gate / custom
        # parameters added to analytics.js and index.js in PR #570, the Lokomotiv Moscow /
        # Red Bull Salzburg club alias groups added to normalization.js in PR #594, the
        # focus-only skip link / header nav landmarks added to accessibility.js in PR #650,
        # the catalog memoization / exact-match Map indexes added to catalog.js and dropdown.js
        # in PR #651, the 28px suggestions target classes added to daily-progress.js in PR #713,
        # the 20 split-club alias groups added to normalization.js in PR #711, the Global
        # Daily/Weekly Leaderboard facade added to index.js in PR #716, the expanded adaptive
        # player catalog manifest (split2 33->86, split3 4->26) embedded in PR #725, composite
        # VAR check keys (player_id + step_number) added to state.js and lives.js in PR #726,
        # the 6 legal-club alias groups added to normalization.js in PR #729, the centralized
        # 38-country NATIONALITY_GROUPS table / isNationalityMatch helper moved from
        # passport_fc.js and top_transfers.js into normalization.js in PR #723, the compact
        # mobile game header / lazy header-overflow facade added in PR #748, the club
        # alias groups added to normalization.js in PR #751, the UTC puzzle date anchoring,
        # storage cache invalidation, and midnight rollover sync added to registry.js,
        # storage.js, and daily-progress.js in PR #794, the Open Challenge scope & post-game
        # modal hierarchy updates in PR #796 and PR #809, the archive modal routing & status
        # badge updates added to lives.js and storage.js in PR #795, the streak freeze /
        # yesterday repair hooks added to storage.js and index.js in PR #801, the 22 live
        # club alias groups added to normalization.js in PR #830, the boot-time session
        # mode latching and daily_return_click telemetry added in PR #843, and replacing
        # the 38-nation NATIONALITY_GROUPS with the generated 230-nation NATIONALITY_MAP
        # (~5.7 KB packed spec from data/nationality_taxonomy.json) in normalization.js,
        # the synchronous VAR unload-flush, provisional pendingLoss storage persistence,
        # and lazy-modal game_end beacon pre-tracking added to lives.js, storage.js, index.js,
        # analytics.js, and state.js in PR #1063, syncing all catalog club aliases from
        # all_clubs.json into CLUB_ALIASES in normalization.js, the push-reminder
        # offline/replay updates in PR #1272, and resume-first, affinity-aware,
        # daily-rotating next-game routing in registry.js, daily-progress.js, and
        # analytics.js (plus +/-10 B gzip variance across dynamic lazy-chunk filename hashes).
        # Measuring the full initial graph (rather than entry alone) keeps the guard
        # accurate now that footy-shell.min.js shares the core chunks and gameplay-only
        # helpers live in footy-ui.min.js instead of the shared core chunks.
        self.assertLessEqual(
            initial_raw,
            133827 - 1200,
            f"footy-ui.min.js initial graph raw size {initial_raw} B must stay <= {133827 - 1200} B with lazy FootyModal",
        )
        self.assertLessEqual(
            initial_gz,
            52294 + 3620,
            f"footy-ui.min.js initial graph gz6 size {initial_gz} B must stay <= {52294 + 3620} B with lazy FootyModal",
        )

        # All 8 modal feature chunks must be dynamically imported and never statically imported by entry
        for feature in (
            "modal",
            "settings",
            "stats",
            "onboarding",
            "feedback",
            "share",
            "challenge",
            "var",
        ):
            self.assertTrue(
                any(c.startswith(f"{feature}-") for c in dynamic_chunks),
                f"Expected dynamic import for {feature} chunk in games/footy-ui.min.js; got {dynamic_chunks}",
            )
            self.assertFalse(
                any(c.startswith(f"{feature}-") for c in static_chunks),
                f"Modal chunk {feature} must not be statically imported by games/footy-ui.min.js",
            )

        # Every game page, template, and league x mode page must load footy-ui.min.js with type="module"
        # and dependent runtime/engine scripts with defer in strict document order.
        expected_v = fetch_daily.ASSET_VERSION
        game_pages = (
            sorted(glob.glob(os.path.join(ROOT_DIR, "games", "*.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "games", "*.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "leagues", "*", "*", "index.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "es", "ligas", "*", "*", "index.html")))
            + sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
        )
        self.assertGreaterEqual(
            len(game_pages), 200, f"Unexpectedly few game pages: {len(game_pages)}"
        )

        ui_mod_re = re.compile(
            r'<script\s+type="module"\s+src="[^"]*footy-ui\.min\.js(?:\?v=(?:'
            + re.escape(str(expected_v))
            + r'|\{\{ASSET_VERSION\}\}))"\s*></script>'
        )
        dep_script_re = re.compile(
            r'<script\b([^>]*)src="([^"]*(?:footy-permalink\.min\.js|footy-league-mode\.min\.js|footy-engine-kit\.min\.js|footy-top10-engine\.min\.js|games/engines/[^"]+\.min\.js)[^"]*)"([^>]*)>'
        )
        preload_re = re.compile(
            r'<link\s+rel="modulepreload"\s+href="([^"]*games/chunks/([^"]+\.js))"\s*/?>'
        )
        ui_preload_chunks = fetch_daily.get_static_footy_ui_chunks(ROOT_DIR)
        for path in game_pages:
            with open(path, encoding="utf-8") as f:
                html = f.read()
            rel = os.path.relpath(path, ROOT_DIR)
            if "footy-ui.min.js" not in html:
                continue
            rel_posix = rel.replace(os.sep, "/")
            if rel_posix.startswith("es/ligas/"):
                expected_prefix = "../../../../"
            elif rel_posix.startswith("leagues/"):
                expected_prefix = "../../../"
            elif rel_posix.startswith("es/games/"):
                expected_prefix = "../../"
            else:
                expected_prefix = "../"

            head_end = html.lower().find("</head>")
            self.assertGreater(head_end, 0, f"{rel} missing </head>")
            head_html = html[:head_end]
            found_preload_hrefs = [m.group(1) for m in preload_re.finditer(head_html)]
            expected_preload_hrefs = [
                f"{expected_prefix}games/chunks/{c}" for c in ui_preload_chunks
            ]
            self.assertEqual(
                found_preload_hrefs,
                expected_preload_hrefs,
                f"{rel} <head> modulepreload links must match static footy-ui.min.js chunks with depth prefix {expected_prefix!r}",
            )

            m_ui = ui_mod_re.search(html)
            self.assertIsNotNone(
                m_ui,
                f'{rel} must load footy-ui.min.js with type="module"',
            )
            ui_pos = m_ui.start()
            for m_dep in dep_script_re.finditer(html):
                attrs = (m_dep.group(1) or "") + " " + (m_dep.group(3) or "")
                dep_src = m_dep.group(2)
                self.assertRegex(
                    attrs,
                    r"\bdefer\b",
                    f"{rel}: dependent script {dep_src} must have defer attribute",
                )
                self.assertGreater(
                    m_dep.start(),
                    ui_pos,
                    f"{rel}: dependent script {dep_src} must appear after footy-ui.min.js",
                )

    def test_static_chunk_modulepreload_and_sw_sync_propagation(self):
        """Verify fetch_daily and build_league_mode_pages preserve and sync static chunk modulepreloads and sw.js precache."""
        import tempfile

        from scripts.build_league_mode_pages import _rewrite_relative_paths

        static_chunks = fetch_daily.get_static_footy_ui_chunks(ROOT_DIR)
        self.assertGreaterEqual(len(static_chunks), 1)
        sample_chunk = static_chunks[0]

        sample_en_head = (
            '<!DOCTYPE html><html lang="en"><head>\n'
            '    <link rel="stylesheet" href="../games/footy-ui.min.css?v=21"/>\n'
            '    <link rel="modulepreload" href="../games/chunks/chunk-STALE000.js"/>\n'
            '</head><body><script type="module" src="../games/footy-ui.min.js?v=21"></script></body></html>'
        )
        synced_en = fetch_daily.inject_static_chunk_modulepreloads(
            sample_en_head, ROOT_DIR, static_chunks=static_chunks
        )
        self.assertNotIn("chunk-STALE000.js", synced_en)
        self.assertIn(
            f'<link rel="modulepreload" href="../games/chunks/{sample_chunk}"/>', synced_en
        )

        # Spanish localization rewrites ../games/ -> ../../games/
        es_html = synced_en.replace('href="../games/', 'href="../../games/')
        synced_es = fetch_daily.inject_static_chunk_modulepreloads(
            es_html, ROOT_DIR, static_chunks=static_chunks
        )
        self.assertIn(
            f'<link rel="modulepreload" href="../../games/chunks/{sample_chunk}"/>', synced_es
        )

        # League x Mode relative path rewriting upgrades depth 1 -> 3 (EN) and depth 2 -> 4 (ES)
        en_league_html = _rewrite_relative_paths(synced_en, is_es=False)
        self.assertIn(
            f'<link rel="modulepreload" href="../../../games/chunks/{sample_chunk}"/>',
            en_league_html,
        )
        es_league_html = _rewrite_relative_paths(synced_es, is_es=True)
        self.assertIn(
            f'<link rel="modulepreload" href="../../../../games/chunks/{sample_chunk}"/>',
            es_league_html,
        )

        # Every live game ID in games.json must rewrite to locale-absolute /games/, /es/games/, and /pt/games/
        with open(os.path.join(ROOT_DIR, "games.json"), encoding="utf-8") as gf:
            live_game_ids = [g["id"] for g in json.load(gf) if isinstance(g, dict) and g.get("id")]
        self.assertGreaterEqual(len(live_game_ids), 14)
        sibling_fixture = "".join(
            f'<a href="{gid}.html">{gid}</a>'
            f"<a href='{gid}.html'>{gid}</a>"
            f'<a href="{gid}_d1.html">{gid} d1</a>'
            for gid in live_game_ids
        )
        for is_es_flag, lang_code, expected_prefix in (
            (False, "en", "/games/"),
            (True, "es", "/es/games/"),
            (False, "pt", "/pt/games/"),
        ):
            rewritten_games = _rewrite_relative_paths(
                sibling_fixture, is_es=is_es_flag, lang=lang_code
            )
            for gid in live_game_ids:
                self.assertIn(f'href="{expected_prefix}{gid}.html"', rewritten_games)
                self.assertIn(f"href='{expected_prefix}{gid}.html'", rewritten_games)
                self.assertIn(f'href="{expected_prefix}{gid}_d1.html"', rewritten_games)
                self.assertNotIn(f'href="{gid}.html"', rewritten_games)
                self.assertNotIn(f"href='{gid}.html'", rewritten_games)

        # Simulated future game ID passed via game_ids must also rewrite across locales
        future_fixture = '<a href="simulated_new_mode.html">New</a>'
        for is_es_flag, lang_code, expected_prefix in (
            (False, "en", "/games/"),
            (True, "es", "/es/games/"),
            (False, "pt", "/pt/games/"),
        ):
            rewritten_future = _rewrite_relative_paths(
                future_fixture,
                is_es=is_es_flag,
                lang=lang_code,
                game_ids=[*live_game_ids, "simulated_new_mode"],
            )
            self.assertIn(f'href="{expected_prefix}simulated_new_mode.html"', rewritten_future)
            self.assertNotIn('href="simulated_new_mode.html"', rewritten_future)

        # sync_service_worker_and_homepages replaces stale chunk entries with static + offline-essential chunks
        # while keeping HTML modulepreload strictly limited to static entry chunks
        with tempfile.TemporaryDirectory() as tmpdir:
            os.makedirs(os.path.join(tmpdir, "games", "chunks"), exist_ok=True)
            with open(os.path.join(tmpdir, "games", "footy-ui.min.js"), "w", encoding="utf-8") as f:
                f.write(
                    'import{a}from"./chunks/chunk-NEW11111.js";'
                    'import("./chunks/modal-AAA11111.js");'
                    'import("./chunks/share-BBB22222.js");'
                    'import("./chunks/var-LAZY.js");'
                    'import("./chunks/feedback-LAZY.js");'
                    'import("./chunks/challenge-LAZY.js");'
                    'import("./chunks/pwa-LAZY.js");'
                )
            with open(
                os.path.join(tmpdir, "games", "chunks", "share-BBB22222.js"), "w", encoding="utf-8"
            ) as f:
                f.write('import{s}from"./chunk-SHARED99.js";import("./scorecard-image-LAZY.js");')
            with open(os.path.join(tmpdir, "sw.js"), "w", encoding="utf-8") as f:
                f.write(
                    "const CACHE_NAME = 'playmaker-v20';\n"
                    "const PRECACHE_ASSETS = [\n"
                    "  './games.json',\n"
                    "  './games/footy-ui.min.css?v=20',\n"
                    "  './games/footy-ui.min.js?v=20',\n"
                    "  './games/chunks/chunk-OLD00000.js',\n"
                    "  './games/footy-lobby.min.js?v=20',\n"
                    "  './games/footy-sfx.min.js',\n"
                    "];\n"
                )
            fetch_daily.sync_service_worker_and_homepages(root_dir=tmpdir, version="21")
            with open(os.path.join(tmpdir, "sw.js"), encoding="utf-8") as f:
                updated_sw = f.read()
            self.assertIn("'./games/footy-ui.min.css?v=21'", updated_sw)
            self.assertIn("'./games/footy-sfx.min.js?v=21'", updated_sw)
            self.assertIn("'./games/chunks/chunk-NEW11111.js'", updated_sw)
            self.assertNotIn("chunk-OLD00000.js", updated_sw)
            for excluded in (
                "chunk-SHARED99.js",
                "modal-AAA11111.js",
                "share-BBB22222.js",
                "var-LAZY.js",
                "feedback-LAZY.js",
                "challenge-LAZY.js",
                "pwa-LAZY.js",
                "scorecard-image-LAZY.js",
            ):
                self.assertNotIn(excluded, updated_sw)

            # HTML modulepreload must only inject static chunks, never lazy offline-essential chunks
            tmp_static = fetch_daily.get_static_footy_ui_chunks(root_dir=tmpdir)
            self.assertEqual(tmp_static, ["chunk-NEW11111.js"])
            tmp_html = fetch_daily.inject_static_chunk_modulepreloads(
                sample_en_head, root_dir=tmpdir
            )
            self.assertIn("chunk-NEW11111.js", tmp_html)
            self.assertNotIn("modal-AAA11111.js", tmp_html)
            self.assertNotIn("share-BBB22222.js", tmp_html)

            # Shell entry static chunk extraction & modulepreload injection across all prefix depths
            with open(
                os.path.join(tmpdir, "games", "footy-shell.min.js"), "w", encoding="utf-8"
            ) as f:
                f.write(
                    'import{a}from"./chunks/chunk-SHELL1.js";'
                    'import("./chunks/feedback-LAZY.js");'
                    'import("./chunks/stats-LAZY.js");'
                    'import("./chunks/settings-LAZY.js");'
                    'import("./chunks/pwa-LAZY.js");'
                )
            with open(
                os.path.join(tmpdir, "games", "chunks", "chunk-SHELL1.js"), "w", encoding="utf-8"
            ) as f:
                f.write('import{b}from"./chunk-SHELL2.js";')
            tmp_shell_static = fetch_daily.get_static_footy_shell_chunks(root_dir=tmpdir)
            self.assertEqual(tmp_shell_static, ["chunk-SHELL1.js", "chunk-SHELL2.js"])
            for prefix in ("", "/", "../", "../../", "../../../"):
                shell_html = (
                    '<!DOCTYPE html><html lang="en"><head>\n'
                    f'    <link rel="stylesheet" href="{prefix}games/footy-ui.min.css?v=35"/>\n'
                    f'    <link rel="modulepreload" href="{prefix}games/chunks/chunk-STALE.js"/>\n'
                    f'</head><body><script type="module" src="{prefix}games/footy-shell.min.js?v=35"></script></body></html>'
                )
                synced_shell = fetch_daily.inject_static_chunk_modulepreloads(
                    shell_html, root_dir=tmpdir
                )
                self.assertNotIn("chunk-STALE.js", synced_shell)
                for c in tmp_shell_static:
                    self.assertIn(
                        f'<link rel="modulepreload" href="{prefix}games/chunks/{c}"/>',
                        synced_shell,
                    )
                for lazy_chunk in (
                    "feedback-LAZY.js",
                    "stats-LAZY.js",
                    "settings-LAZY.js",
                    "pwa-LAZY.js",
                ):
                    self.assertNotIn(lazy_chunk, synced_shell)
                # Idempotent on second run
                self.assertEqual(
                    synced_shell,
                    fetch_daily.inject_static_chunk_modulepreloads(synced_shell, root_dir=tmpdir),
                )

    def test_compiled_daily_and_archive_pages_emit_static_nav_hrefs(self):
        """Compiled EN and ES daily/archive pages must carry static fallback hrefs on #nav-back-btn / #nav-front-btn."""
        anchor_games = (
            "top_transfers",
            "top_scorers",
            "anyone_but",
            "club_connect",
            "linem_up",
            "more_or_less",
            "passport_fc",
            "played_with",
            "player_chain",
            "teammates",
            "this_and_that",
            "transfer_destination",
        )
        nav_tag_re = {
            "back": re.compile(r'<a\b[^>]*\bid="nav-back-btn"[^>]*>', re.IGNORECASE),
            "front": re.compile(r'<a\b[^>]*\bid="nav-front-btn"[^>]*>', re.IGNORECASE),
        }
        href_re = re.compile(r'\bhref="([^"]+)"', re.IGNORECASE)

        checked_pages = 0
        for prefix_dir in ("games", os.path.join("es", "games")):
            for game_id in anchor_games:
                for path in sorted(
                    glob.glob(os.path.join(ROOT_DIR, prefix_dir, f"{game_id}*.html"))
                ):
                    base = os.path.basename(path)
                    if base == f"{game_id}.html":
                        day_offset = 0
                    else:
                        m_day = re.match(rf"^{re.escape(game_id)}_d(\d+)\.html$", base)
                        if not m_day:
                            continue
                        day_offset = int(m_day.group(1))

                    with open(path, encoding="utf-8") as f:
                        html = f.read()
                    rel = os.path.relpath(path, ROOT_DIR)
                    m_pnum = re.search(r"const\s+PUZZLE_NUMBER\s*=\s*(\d+)\s*;", html)
                    m_max = re.search(r"const\s+MAX_BACK_DAYS\s*=\s*(\d+)\s*;", html)
                    self.assertIsNotNone(m_pnum, f"Missing PUZZLE_NUMBER in {rel}")
                    self.assertIsNotNone(m_max, f"Missing MAX_BACK_DAYS in {rel}")
                    puzzle_num = int(m_pnum.group(1))
                    max_back_days = int(m_max.group(1))

                    if day_offset + 1 <= max_back_days and puzzle_num > 1:
                        expected_back = f"{game_id}_d{day_offset + 1}.html"
                    elif day_offset >= max_back_days and puzzle_num > 1:
                        expected_back = f"{game_id}_p{puzzle_num - 1}.html"
                    else:
                        expected_back = None
                    if day_offset > 1:
                        expected_front = f"{game_id}_d{day_offset - 1}.html"
                    elif day_offset == 1:
                        expected_front = f"{game_id}.html"
                    else:
                        expected_front = None

                    back_tag = nav_tag_re["back"].search(html)
                    front_tag = nav_tag_re["front"].search(html)
                    self.assertIsNotNone(back_tag, f"Missing #nav-back-btn in {rel}")
                    self.assertIsNotNone(front_tag, f"Missing #nav-front-btn in {rel}")

                    back_href_m = href_re.search(back_tag.group(0))
                    front_href_m = href_re.search(front_tag.group(0))
                    if expected_back is not None:
                        self.assertIsNotNone(
                            back_href_m, f"Missing static href on #nav-back-btn in {rel}"
                        )
                        self.assertEqual(
                            back_href_m.group(1),
                            expected_back,
                            f"Wrong #nav-back-btn href in {rel}",
                        )
                    else:
                        self.assertIsNone(
                            back_href_m, f"Boundary #nav-back-btn should omit href in {rel}"
                        )
                        self.assertIn('aria-disabled="true"', back_tag.group(0))

                    if expected_front is not None:
                        self.assertIsNotNone(
                            front_href_m, f"Missing static href on #nav-front-btn in {rel}"
                        )
                        self.assertEqual(
                            front_href_m.group(1),
                            expected_front,
                            f"Wrong #nav-front-btn href in {rel}",
                        )
                    else:
                        self.assertIsNone(
                            front_href_m, f"Boundary #nav-front-btn should omit href in {rel}"
                        )
                        self.assertIn('aria-disabled="true"', front_tag.group(0))
                    checked_pages += 1

        self.assertEqual(
            checked_pages,
            len(anchor_games) * 2,
            f"Expected {len(anchor_games) * 2} compiled EN/ES daily shells checked, got {checked_pages}",
        )

    def test_runtime_cache_manifest_guardrail(self):
        """Verify data/runtime_cache_manifest.json matches disk chunks/bundles and ASSET_VERSION."""
        manifest_path = os.path.join(ROOT_DIR, "data", "runtime_cache_manifest.json")
        self.assertTrue(
            os.path.isfile(manifest_path),
            "Missing data/runtime_cache_manifest.json — run `npm run build:runtime`",
        )
        with open(manifest_path, encoding="utf-8") as f:
            manifest = json.load(f)

        expected_v = str(fetch_daily.ASSET_VERSION)
        self.assertEqual(
            str(manifest.get("assetVersion")),
            expected_v,
            f"data/runtime_cache_manifest.json assetVersion={manifest.get('assetVersion')!r} "
            f"does not match fetch_daily.ASSET_VERSION={expected_v!r}",
        )

        disk_chunks = sorted(
            os.path.basename(p)
            for p in glob.glob(os.path.join(ROOT_DIR, "games", "chunks", "*.js"))
        )
        self.assertGreater(len(disk_chunks), 0, "Expected hashed ESM chunks under games/chunks/")
        self.assertEqual(
            manifest.get("chunks"),
            disk_chunks,
            "games/chunks/*.js filenames changed without updating data/runtime_cache_manifest.json "
            "and bumping fetch_daily.ASSET_VERSION",
        )

        tracked_bundles = manifest.get("bundles")
        self.assertIsInstance(tracked_bundles, dict)
        self.assertIn("games/footy-ui.min.js", tracked_bundles)
        self.assertIn("games/footy-i18n.en.min.js", tracked_bundles)
        self.assertIn("games/footy-top10-engine.min.js", tracked_bundles)
        self.assertIn("games/footy-pass-and-play.min.js", tracked_bundles)
        self.assertIn("games/footy-sfx.min.js", tracked_bundles)

        computed_bundles = {}
        for rel_path in tracked_bundles:
            abs_path = os.path.join(ROOT_DIR, rel_path)
            self.assertTrue(os.path.isfile(abs_path), f"Tracked runtime bundle missing: {rel_path}")
            with open(abs_path, "rb") as f:
                digest = hashlib.sha256(f.read()).hexdigest()[:16]
            computed_bundles[rel_path] = digest
            self.assertEqual(
                tracked_bundles[rel_path],
                digest,
                f"Runtime bundle {rel_path} changed without bumping ASSET_VERSION and refreshing "
                f"data/runtime_cache_manifest.json",
            )

        expected_fp = hashlib.sha256(
            json.dumps(
                {"chunks": disk_chunks, "bundles": computed_bundles},
                separators=(",", ":"),
            ).encode("utf-8")
        ).hexdigest()[:16]
        self.assertEqual(manifest.get("runtimeFingerprint"), expected_fp)

        # Verify guardrail catches unbumped chunk rotation and unbumped bundle changes
        def _validate_bump(committed, candidate):
            changed = (
                committed.get("chunks") != candidate.get("chunks")
                or committed.get("bundles") != candidate.get("bundles")
                or committed.get("runtimeFingerprint") != candidate.get("runtimeFingerprint")
            )
            if changed and str(committed.get("assetVersion")) == str(candidate.get("assetVersion")):
                return False
            return True

        rotated_chunk_manifest = json.loads(json.dumps(manifest))
        rotated_chunk_manifest["chunks"][0] = "chunk-ROTATED00.js"
        self.assertFalse(
            _validate_bump(manifest, rotated_chunk_manifest),
            "Guardrail must reject rotated games/chunks/* filenames when ASSET_VERSION is unchanged",
        )

        bumped_manifest = json.loads(json.dumps(rotated_chunk_manifest))
        bumped_manifest["assetVersion"] = str(int(expected_v) + 1)
        self.assertTrue(
            _validate_bump(manifest, bumped_manifest),
            "Guardrail must allow chunk rotation when ASSET_VERSION is incremented",
        )

    def test_share_chunk_excludes_challenge_ui_and_stays_within_budget(self):
        """Verify games/chunks/share-*.js plus non-core static imports stay <= 28 KB raw and exclude challenge UI."""
        codec_path = os.path.join(ROOT_DIR, "src", "footy-ui", "js", "challenge-codec.js")
        share_src_path = os.path.join(ROOT_DIR, "src", "footy-ui", "js", "share.js")
        self.assertTrue(os.path.isfile(codec_path), "Missing src/footy-ui/js/challenge-codec.js")

        with open(codec_path, encoding="utf-8") as f:
            codec_src = f.read()
        self.assertIsNone(
            re.search(r"""(?:^|\n)\s*import\b[^;]*from\s+['"]\./""", codec_src),
            "src/footy-ui/js/challenge-codec.js must not import other src/footy-ui/js/ modules",
        )

        with open(share_src_path, encoding="utf-8") as f:
            share_src = f.read()
        self.assertIsNone(
            re.search(r"""from\s+['"]\./challenge\.js['"]""", share_src),
            "src/footy-ui/js/share.js must not import from ./challenge.js",
        )

        entry_path = os.path.join(ROOT_DIR, "games", "footy-ui.min.js")
        with open(entry_path, encoding="utf-8") as f:
            entry_text = f.read()

        core_chunks = set(re.findall(r'from"\./chunks/([^"]+\.js)"', entry_text))
        share_chunks = sorted(
            c
            for c in set(re.findall(r'import\("\./chunks/([^"]+\.js)"\)', entry_text))
            if c.startswith("share-")
        )
        self.assertEqual(
            len(share_chunks),
            1,
            f"Expected exactly one dynamic share chunk in games/footy-ui.min.js; got {share_chunks}",
        )

        # Collect share-*.js and all non-core transitive static imports
        visited = set()
        queue = [share_chunks[0]]
        while queue:
            cur = queue.pop(0)
            if cur in visited or cur in core_chunks:
                continue
            visited.add(cur)
            chunk_path = os.path.join(ROOT_DIR, "games", "chunks", cur)
            self.assertTrue(os.path.isfile(chunk_path), f"Missing share graph chunk {cur}")
            with open(chunk_path, encoding="utf-8") as f:
                chunk_text = f.read()
            for dep in re.findall(r'from"\./([^"]+\.js)"', chunk_text):
                if dep not in core_chunks and dep not in visited:
                    queue.append(dep)

        total_raw = 0
        forbidden_challenge_ui_tokens = (
            "openOpenChallengeModal",
            "fa-oc-modal",
            "createOpenChallenge",
            "renderOpenChallengeBanner",
            "fa-challenge-banner",
        )
        for chunk_name in sorted(visited):
            chunk_path = os.path.join(ROOT_DIR, "games", "chunks", chunk_name)
            with open(chunk_path, "rb") as f:
                cbytes = f.read()
            total_raw += len(cbytes)
            ctext = cbytes.decode("utf-8")
            for token in forbidden_challenge_ui_tokens:
                self.assertNotIn(
                    token,
                    ctext,
                    f"Share chunk graph file {chunk_name} must not bundle challenge UI symbol {token!r}",
                )

        self.assertLessEqual(
            total_raw,
            28500,
            f"Share chunk graph ({sorted(visited)}) raw size {total_raw} B must stay <= 28500 B",
        )

    def test_catalog_build_manifest_cache_hit_on_committed_shards(self):
        manifest_path = os.path.join(ROOT_DIR, "data", "catalog_build_manifest.json")
        self.assertTrue(
            os.path.isfile(manifest_path),
            "Missing data/catalog_build_manifest.json",
        )
        with open(manifest_path, encoding="utf-8") as f:
            manifest = json.load(f)
        self.assertEqual(manifest.get("schema_version"), fetch_daily.CATALOG_SCHEMA_VERSION)

        players_dir = os.path.join(ROOT_DIR, "games", "catalog", "players")
        clubs_dir = os.path.join(ROOT_DIR, "games", "catalog", "clubs")

        with (
            mock.patch.object(
                fetch_daily, "ALL_PLAYERS_FILE", os.path.join(ROOT_DIR, "all_players.json")
            ),
            mock.patch.object(
                fetch_daily, "ALL_CLUBS_FILE", os.path.join(ROOT_DIR, "all_clubs.json")
            ),
            mock.patch.object(
                fetch_daily,
                "ALIASES_CONFIG_FILE",
                os.path.join(ROOT_DIR, "data", "aliases_config.json"),
            ),
            mock.patch.object(fetch_daily, "CATALOG_BUILD_MANIFEST_FILE", manifest_path),
            mock.patch.object(fetch_daily, "OUTPUT_DIR", os.path.join(ROOT_DIR, "games")),
            mock.patch.object(
                fetch_daily, "CATALOG_DIR", os.path.join(ROOT_DIR, "games", "catalog")
            ),
            mock.patch.object(
                fetch_daily,
                "_write_catalog_shards",
                wraps=fetch_daily._write_catalog_shards,
            ) as write_spy,
        ):
            self.assertEqual(
                manifest["players"]["fingerprint"],
                fetch_daily._compute_catalog_fingerprint("players"),
            )
            self.assertEqual(
                manifest["clubs"]["fingerprint"],
                fetch_daily._compute_catalog_fingerprint("clubs"),
            )
            self.assertTrue(
                fetch_daily._verify_catalog_output_integrity(
                    players_dir,
                    manifest["players"]["file_count"],
                    require_adaptive_manifest=True,
                )
            )
            self.assertTrue(
                fetch_daily._verify_catalog_output_integrity(
                    clubs_dir,
                    manifest["clubs"]["file_count"],
                    require_adaptive_manifest=False,
                )
            )

            fetch_daily.export_static_libraries()
            write_spy.assert_not_called()

    def test_export_static_libraries_invalidation_integrity_and_force_rebuild(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            output_dir = os.path.join(tmpdir, "games")
            catalog_dir = os.path.join(output_dir, "catalog")
            players_dir = os.path.join(catalog_dir, "players")
            clubs_dir = os.path.join(catalog_dir, "clubs")
            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)

            players_file = os.path.join(tmpdir, "all_players.json")
            clubs_file = os.path.join(tmpdir, "all_clubs.json")
            aliases_file = os.path.join(data_dir, "aliases_config.json")
            manifest_file = os.path.join(data_dir, "catalog_build_manifest.json")

            players_payload = [
                {
                    "Name": "Lionel Messi",
                    "PlayerID": "28003",
                    "MarketValue": 50000000,
                    "Aliases": ["Leo Messi"],
                },
                {
                    "Name": "Kylian Mbappé",
                    "PlayerID": "342229",
                    "MarketValue": 180000000,
                    "Aliases": ["Mbappe"],
                },
            ]
            clubs_payload = [
                {
                    "name": "FC Barcelona",
                    "club_id": "131",
                    "market_value": 900000000,
                    "aliases": ["Barca"],
                },
                {
                    "name": "Real Madrid",
                    "club_id": "418",
                    "market_value": 1000000000,
                    "aliases": ["Los Blancos"],
                },
            ]
            aliases_payload = {"player_aliases": {}, "club_aliases": {}}

            def _write_json(path, payload):
                with open(path, "w", encoding="utf-8") as f:
                    json.dump(payload, f, ensure_ascii=False)

            _write_json(players_file, players_payload)
            _write_json(clubs_file, clubs_payload)
            _write_json(aliases_file, aliases_payload)

            def _load_players():
                with open(players_file, encoding="utf-8") as f:
                    return json.load(f)

            def _load_clubs():
                with open(clubs_file, encoding="utf-8") as f:
                    return json.load(f)

            with (
                mock.patch.object(fetch_daily, "OUTPUT_DIR", output_dir),
                mock.patch.object(fetch_daily, "CATALOG_DIR", catalog_dir),
                mock.patch.object(fetch_daily, "CATALOG_BUILD_MANIFEST_FILE", manifest_file),
                mock.patch.object(fetch_daily, "ALL_PLAYERS_FILE", players_file),
                mock.patch.object(fetch_daily, "ALL_CLUBS_FILE", clubs_file),
                mock.patch.object(fetch_daily, "ALIASES_CONFIG_FILE", aliases_file),
                mock.patch.object(
                    fetch_daily, "get_processed_all_players_list", side_effect=_load_players
                ),
                mock.patch.object(
                    fetch_daily, "get_processed_all_clubs_list", side_effect=_load_clubs
                ),
                mock.patch.object(
                    fetch_daily,
                    "_write_catalog_shards",
                    wraps=fetch_daily._write_catalog_shards,
                ) as write_spy,
            ):
                # 1. Cold build (no manifest yet) rebuilds both catalogs
                fetch_daily.export_static_libraries()
                self.assertEqual(
                    [call.args[0] for call in write_spy.call_args_list],
                    [players_dir, clubs_dir],
                )
                self.assertTrue(os.path.isfile(manifest_file))
                self.assertFalse(os.path.exists(os.path.join(clubs_dir, "_manifest.json")))

                # 2. Clean cache hit skips both catalogs and still removes legacy monolithic JS files
                write_spy.reset_mock()
                legacy_players = os.path.join(output_dir, "footy-players.js")
                legacy_clubs = os.path.join(output_dir, "footy-clubs.js")
                for legacy_path in (legacy_players, legacy_clubs):
                    with open(legacy_path, "w", encoding="utf-8") as f:
                        f.write("// legacy")
                fetch_daily.export_static_libraries()
                write_spy.assert_not_called()
                self.assertFalse(os.path.exists(legacy_players))
                self.assertFalse(os.path.exists(legacy_clubs))

                # 3. Single-catalog invalidation: modifying all_clubs.json rebuilds only clubs
                write_spy.reset_mock()
                clubs_payload.append(
                    {
                        "name": "Arsenal",
                        "club_id": "11",
                        "market_value": 850000000,
                        "aliases": ["Gunners"],
                    }
                )
                _write_json(clubs_file, clubs_payload)
                fetch_daily.export_static_libraries()
                self.assertEqual([call.args[0] for call in write_spy.call_args_list], [clubs_dir])

                # 4. Single-catalog invalidation: modifying all_players.json rebuilds only players
                write_spy.reset_mock()
                players_payload.append(
                    {
                        "Name": "Lamine Yamal",
                        "PlayerID": "937958",
                        "MarketValue": 150000000,
                        "Aliases": [],
                    }
                )
                _write_json(players_file, players_payload)
                fetch_daily.export_static_libraries()
                self.assertEqual([call.args[0] for call in write_spy.call_args_list], [players_dir])

                # 5. Shared aliases_config.json invalidates both catalogs
                write_spy.reset_mock()
                aliases_payload["club_aliases"]["fcb"] = "FC Barcelona"
                _write_json(aliases_file, aliases_payload)
                fetch_daily.export_static_libraries()
                self.assertEqual(
                    [call.args[0] for call in write_spy.call_args_list],
                    [players_dir, clubs_dir],
                )

                # 6. Missing players/_manifest.json triggers player-only rebuild
                write_spy.reset_mock()
                os.remove(os.path.join(players_dir, "_manifest.json"))
                fetch_daily.export_static_libraries()
                self.assertEqual([call.args[0] for call in write_spy.call_args_list], [players_dir])
                self.assertTrue(os.path.isfile(os.path.join(players_dir, "_manifest.json")))

                # 7. Missing player shard triggers player-only rebuild
                write_spy.reset_mock()
                player_shards = [
                    fname
                    for fname in sorted(os.listdir(players_dir))
                    if fname.endswith(".json") and fname not in ("_seed.json", "_manifest.json")
                ]
                self.assertTrue(player_shards)
                os.remove(os.path.join(players_dir, player_shards[0]))
                fetch_daily.export_static_libraries()
                self.assertEqual([call.args[0] for call in write_spy.call_args_list], [players_dir])
                self.assertTrue(os.path.isfile(os.path.join(players_dir, player_shards[0])))

                # 8. Unexpected clubs/_manifest.json triggers club-only rebuild
                write_spy.reset_mock()
                with open(os.path.join(clubs_dir, "_manifest.json"), "w", encoding="utf-8") as f:
                    f.write("{}")
                fetch_daily.export_static_libraries()
                self.assertEqual([call.args[0] for call in write_spy.call_args_list], [clubs_dir])
                self.assertFalse(os.path.exists(os.path.join(clubs_dir, "_manifest.json")))

                # 9. Malformed catalog_build_manifest.json fails closed to full rebuild
                write_spy.reset_mock()
                with open(manifest_file, "w", encoding="utf-8") as f:
                    f.write("{not valid json")
                fetch_daily.export_static_libraries()
                self.assertEqual(
                    [call.args[0] for call in write_spy.call_args_list],
                    [players_dir, clubs_dir],
                )

                # 10. force_rebuild=True bypasses valid manifest and regenerates both catalogs
                write_spy.reset_mock()
                fetch_daily.export_static_libraries(force_rebuild=True)
                self.assertEqual(
                    [call.args[0] for call in write_spy.call_args_list],
                    [players_dir, clubs_dir],
                )

    def test_main_forwards_force_catalog_rebuild_flag(self):
        for argv, expected_force in (
            (["fetch_daily.py", "--game", "top_transfers"], False),
            (["fetch_daily.py", "--game", "top_transfers", "--force-catalog-rebuild"], True),
        ):
            with (
                mock.patch("sys.argv", argv),
                mock.patch.object(
                    fetch_daily,
                    "export_static_libraries",
                    side_effect=RuntimeError("stop-after-export"),
                ) as export_mock,
                mock.patch.object(fetch_daily, "load_schedule_ledger", return_value={}),
                mock.patch.object(fetch_daily, "load_game_cycle_days", return_value={}),
            ):
                with self.assertRaisesRegex(RuntimeError, "stop-after-export"):
                    fetch_daily.main()
                export_mock.assert_called_once_with(force_rebuild=expected_force)

    def test_css_selector_route_ownership_parity(self):
        """CI parity guard: every tracked selector must live in a bundle loaded by its rendering route(s)."""
        css_bundles = {}
        for bundle_name in (
            "footy-ui.min.css",
            "footy-lobby-critical.min.css",
            "footy-ui-deferred.min.css",
            "footy-lobby-deferred.min.css",
            "footy-gameplay-deferred.min.css",
        ):
            with open(os.path.join(ROOT_DIR, "games", bundle_name), encoding="utf-8") as f:
                css_bundles[bundle_name] = f.read()

        chunk_texts = []
        for chunk_path in sorted(glob.glob(os.path.join(ROOT_DIR, "games", "chunks", "*.js"))):
            with open(chunk_path, encoding="utf-8") as cf:
                chunk_texts.append(cf.read())
        all_chunks_text = "\n".join(chunk_texts)

        # Map each representative built route to the exact CSS bundles it actually loads in HTML.
        route_classes = {
            "lobby": ("index.html", "es/index.html"),
            "game": (
                "games/club_connect.html",
                "es/games/club_connect.html",
                "games/top_scorers.html",
                "games/top_transfers.html",
                "games/player_chain.html",
                "games/played_with.html",
            ),
            "static": ("privacy.html", "es/privacy.html"),
        }
        route_loaded_bundles = {}
        for route_class, rel_paths in route_classes.items():
            for rel_path in rel_paths:
                full_path = os.path.join(ROOT_DIR, rel_path)
                self.assertTrue(os.path.isfile(full_path), f"Missing built route {rel_path}")
                with open(full_path, encoding="utf-8") as hf:
                    html = hf.read()
                loaded = [name for name in css_bundles if name in html]
                route_loaded_bundles[(route_class, rel_path)] = loaded

        # Tracked selector -> (required_route_classes, allow_lazy_chunks)
        tracked_ownership = {
            # End-game #result-modal Back-in-Time archive pills (game routes via lazy modal chunk)
            ".fa-bit-link{": (("game",), True),
            ".fa-bit-link--today{": (("game",), True),
            ".fa-bit-status--won{": (("game",), True),
            ".fa-bit-status--partial{": (("game",), True),
            ".fa-bit-status--loss{": (("game",), True),
            ".fa-bit-status--in_progress{": (("game",), True),
            # Lobby Online Challenge filter chip (lobby routes only)
            ".fa-filter-chip-oc{": (("lobby",), False),
            ".fa-filter-chip-oc.is-active{": (("lobby",), False),
            ".fa-oc-ico{": (("lobby",), False),
            # Game-route Online Challenge lobby trigger button
            ".fa-oc-lobby-btn{": (("game",), False),
            "#fa-oc-lobby-btn{": (("game",), False),
            # Game-only leaderboard table reflow & mobile hint/skip button touch targets
            ".fa-leaderboard-table button:focus-visible{": (("game",), False),
            "#hint-pos-btn,": (("game",), False),
            "#skip-step-btn,": (("game",), False),
            "#skip-clue-btn,": (("game",), False),
            ".reveal-matches-btn{": (("game",), False),
            # Streak-risk banner (lazy-loaded on lobby routes and inside lazy stats modal)
            ".fa-streak-risk-banner{": (("lobby",), True),
            ".fa-streak-risk-cta{": (("lobby",), True),
            # Shared & route-specific anchor selectors
            ".fa-lobby-game-card{": (("lobby",), False),
            "#fa-post-game-bar{": (("game",), True),
            "#fa-toast-container{": (("lobby", "game", "static"), False),
        }

        for selector, (required_classes, allow_lazy) in tracked_ownership.items():
            defining_bundles = [
                name for name, content in css_bundles.items() if selector in content
            ]
            if allow_lazy and selector in all_chunks_text:
                defining_bundles.append("games/chunks/*.js")

            self.assertTrue(
                defining_bundles,
                f"Tracked selector {selector!r} was not found in any compiled CSS bundle or lazy chunk",
            )

            for req_class in required_classes:
                for rel_path in route_classes[req_class]:
                    loaded = route_loaded_bundles[(req_class, rel_path)]
                    has_css_match = any(selector in css_bundles[b] for b in loaded)
                    has_lazy_match = allow_lazy and (selector in all_chunks_text)
                    self.assertTrue(
                        has_css_match or has_lazy_match,
                        f"Selector {selector!r} is orphaned on {req_class} route {rel_path}: "
                        f"defined only in {defining_bundles}, but route loads {loaded}",
                    )

    def test_no_legacy_light_theme_selectors_in_source_or_templates(self):
        """Light mode is the bare CSS default; forbid [data-theme='light'] selectors in src/ and templates/."""
        pattern = re.compile(r"""data-theme=['"]light['"]""")
        offenders = []
        for base_dir in ("src", "templates"):
            full_base = os.path.join(ROOT_DIR, base_dir)
            for walk_root, _dirs, files in os.walk(full_base):
                for fname in sorted(files):
                    fpath = os.path.join(walk_root, fname)
                    rel = os.path.relpath(fpath, ROOT_DIR)
                    with open(fpath, encoding="utf-8", errors="ignore") as f:
                        for lineno, line in enumerate(f, start=1):
                            if pattern.search(line):
                                offenders.append(f"{rel}:{lineno}: {line.strip()}")
        self.assertEqual(
            offenders,
            [],
            "Found legacy [data-theme='light'] selectors in src/ or templates/:\n"
            + "\n".join(offenders),
        )

    def test_game_templates_use_empty_consent_and_route_prefetch_markers(self):
        """All 13 game templates must keep empty consent-init and route-prefetch marker tags filled at compile time."""
        templates = sorted(glob.glob(os.path.join(ROOT_DIR, "templates", "*_template.html")))
        self.assertEqual(len(templates), 14, f"Expected 14 game templates, found {len(templates)}")

        consent_re = re.compile(
            r"<script\b[^>]*\bdata-footy-consent-init\b[^>]*>(.*?)</script>",
            flags=re.IGNORECASE | re.DOTALL,
        )
        prefetch_re = re.compile(
            r"<script\b[^>]*\bdata-footy-route-prefetch\b[^>]*>(.*?)</script>",
            flags=re.IGNORECASE | re.DOTALL,
        )
        expected_consent_tag = fetch_daily.render_inline_consent_init_tag(ROOT_DIR)
        expected_prefetch_tag = fetch_daily.render_inline_route_prefetch_tag(ROOT_DIR)

        for path in templates:
            rel = os.path.relpath(path, ROOT_DIR)
            with open(path, encoding="utf-8") as f:
                html = f.read()

            consent_matches = list(consent_re.finditer(html))
            self.assertEqual(
                len(consent_matches),
                1,
                f"{rel} must contain exactly one <script data-footy-consent-init> marker tag",
            )
            self.assertEqual(
                consent_matches[0].group(0),
                "<script data-footy-consent-init></script>",
                f"{rel} must keep an empty <script data-footy-consent-init></script> marker tag "
                f"(found {len(consent_matches[0].group(1))} bytes inside tag)",
            )

            prefetch_matches = list(prefetch_re.finditer(html))
            self.assertEqual(
                len(prefetch_matches),
                1,
                f"{rel} must contain exactly one <script data-footy-route-prefetch> marker tag",
            )
            self.assertEqual(
                prefetch_matches[0].group(0),
                "<script data-footy-route-prefetch></script>",
                f"{rel} must keep an empty <script data-footy-route-prefetch></script> marker tag "
                f"(found {len(prefetch_matches[0].group(1))} bytes inside tag)",
            )

            injected = fetch_daily.inject_inline_route_prefetch(
                fetch_daily.inject_inline_consent_init(html, ROOT_DIR),
                ROOT_DIR,
            )
            self.assertIn(
                expected_consent_tag,
                injected,
                f"inject_inline_consent_init did not produce canonical tag for {rel}",
            )
            self.assertIn(
                expected_prefetch_tag,
                injected,
                f"inject_inline_route_prefetch did not produce canonical tag for {rel}",
            )

    def test_homepages_defer_footy_lobby_and_gate_bootstrap_on_domcontentloaded(self):
        """All three localized homepages must defer footy-lobby.min.js, have zero sync external scripts, and gate FootyLobby.init on DOMContentLoaded."""
        expected_v = fetch_daily.ASSET_VERSION
        next_v = str(int(expected_v) + 1)
        script_tag_re = re.compile(r"<script\b[^>]*>", re.IGNORECASE)
        inline_script_re = re.compile(
            r"<script\b(?![^>]*\bsrc=)[^>]*>(.*?)</script>", re.IGNORECASE | re.DOTALL
        )
        homepages = (
            (os.path.join(ROOT_DIR, "index.html"), "en", "games/"),
            (os.path.join(ROOT_DIR, "es", "index.html"), "es", "../games/"),
            (os.path.join(ROOT_DIR, "pt", "index.html"), "pt", "../games/"),
        )
        for path, lang, prefix in homepages:
            rel = os.path.relpath(path, ROOT_DIR)
            with open(path, encoding="utf-8") as f:
                html = f.read()

            tags = script_tag_re.findall(html)
            external_tags = [t for t in tags if re.search(r"\bsrc\s*=", t, re.IGNORECASE)]
            sync_external = [
                t
                for t in external_tags
                if not re.search(
                    r'\b(?:defer|async)\b|\btype\s*=\s*["\']module["\']', t, re.IGNORECASE
                )
            ]
            self.assertEqual(
                sync_external,
                [],
                f"{rel} must have zero synchronous external scripts, found: {sync_external}",
            )

            expected_i18n = f'<script defer src="{prefix}footy-i18n.{lang}.min.js?v={expected_v}">'
            expected_shell = (
                f'<script type="module" src="{prefix}footy-shell.min.js?v={expected_v}">'
            )
            expected_lobby = f'<script defer src="{prefix}footy-lobby.min.js?v={expected_v}">'
            self.assertIn(expected_i18n, tags, f"{rel} missing deferred i18n script tag")
            self.assertIn(expected_shell, tags, f"{rel} missing module shell script tag")
            self.assertIn(expected_lobby, tags, f"{rel} missing deferred footy-lobby script tag")
            self.assertLess(
                tags.index(expected_i18n),
                tags.index(expected_shell),
                f"{rel} must load footy-i18n before footy-shell",
            )
            self.assertLess(
                tags.index(expected_shell),
                tags.index(expected_lobby),
                f"{rel} must load footy-shell before footy-lobby",
            )

            init_scripts = [
                body for body in inline_script_re.findall(html) if "FootyLobby.init(" in body
            ]
            self.assertEqual(
                len(init_scripts),
                1,
                f"{rel} must contain exactly one inline FootyLobby.init bootstrap script",
            )
            init_body = init_scripts[0]
            self.assertIn("typeof FootyLobby !== 'undefined'", init_body)
            self.assertIn("document.readyState === 'loading'", init_body)
            self.assertIn("DOMContentLoaded", init_body)
            self.assertIn("{ once: true }", init_body)

            bumped = fetch_daily.inject_asset_version(html, version=next_v)
            self.assertIn(
                f'<script defer src="{prefix}footy-lobby.min.js?v={next_v}"></script>',
                bumped,
                f"inject_asset_version failed to preserve defer on footy-lobby.min.js in {rel}",
            )


if __name__ == "__main__":
    unittest.main()

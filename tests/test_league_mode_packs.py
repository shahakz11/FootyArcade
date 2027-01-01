"""Tests for static JSON league packs and bilingual league hub links."""

from __future__ import annotations

import csv
import gzip
import html as html_lib
import json
import math
import re
import unittest
from pathlib import Path

from scripts import build_content_hubs, build_league_packs
from scripts.stage_hosting_dist import (
    EXPECTED_LEAGUE_PACK_COUNT,
    MAX_LEAGUE_PACKS_BYTES,
    MAX_LEAGUE_PACKS_FILES,
)

REPO_ROOT = Path(__file__).resolve().parent.parent
PACKS_ROOT = REPO_ROOT / "games" / "league-packs"


class TestLeagueModePacksAndHubs(unittest.TestCase):
    def _load_pack_puzzles(self, slug: str, mode: str) -> tuple[dict, list[dict]]:
        pack_dir = PACKS_ROOT / slug / mode
        manifest_path = pack_dir / "index.json"
        self.assertTrue(manifest_path.is_file(), f"Missing league pack manifest: {manifest_path}")
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        chunk_size = manifest.get("chunk_size")
        self.assertEqual(chunk_size, build_league_packs.LEAGUE_PACK_CHUNK_SIZE)
        chunks = manifest.get("chunks")
        self.assertIsInstance(chunks, list)
        expected_chunks = math.ceil(manifest["count"] / chunk_size)
        self.assertEqual(len(chunks), expected_chunks)

        all_puzzles: list[dict] = []
        for idx in range(expected_chunks):
            chunk_path = pack_dir / f"c{idx}.json"
            self.assertTrue(chunk_path.is_file(), f"Missing chunk file: {chunk_path}")
            chunk = json.loads(chunk_path.read_text(encoding="utf-8"))
            self.assertIsInstance(chunk.get("puzzles"), list)
            all_puzzles.extend(chunk["puzzles"])
        return manifest, all_puzzles

    def test_all_83_league_packs_exist_and_contain_verified_league_puzzles(self):
        configs = build_content_hubs.LEAGUE_CONFIGS
        self.assertEqual(len(configs), 8)

        qualifier_set = set(build_league_packs.WORLD_CUP_QUALIFIER_NATIONS)
        pools_dir = PACKS_ROOT / "_pools"
        name_pools_dir = REPO_ROOT / "games" / "pools"
        self.assertTrue(pools_dir.is_dir(), "Missing shared _pools/ directory")
        self.assertTrue(name_pools_dir.is_dir(), "Missing shared games/pools/ directory")
        pool_cache: dict[str, int] = {}
        total_pc_pool_raw = 0
        total_pc_pool_gz = 0
        max_pc_pool_raw = 0
        max_pc_pool_gz = 0
        for pool_file in sorted(pools_dir.glob("*.json")):
            raw_bytes = pool_file.read_bytes()
            gz_bytes = len(gzip.compress(raw_bytes, compresslevel=9))
            total_pc_pool_raw += len(raw_bytes)
            total_pc_pool_gz += gz_bytes
            max_pc_pool_raw = max(max_pc_pool_raw, len(raw_bytes))
            max_pc_pool_gz = max(max_pc_pool_gz, gz_bytes)
            payload = json.loads(raw_bytes.decode("utf-8"))
            self.assertIsInstance(payload, dict, f"Expected compact pool dict: {pool_file}")
            deltas = payload.get("valid_id_deltas")
            custom_ids = payload.get("valid_custom_ids", [])
            no_id_names = payload.get("valid_names_no_id", [])
            self.assertIsInstance(deltas, list, f"Missing valid_id_deltas in pool: {pool_file}")
            self.assertIsInstance(custom_ids, list)
            self.assertIsInstance(no_id_names, list)
            total_ids = len(deltas) + len(custom_ids) + len(no_id_names)
            self.assertGreater(total_ids, 0, f"Empty compact pool file: {pool_file}")
            self.assertNotIn("valid_players", payload)
            self.assertNotIn("valid_player_ids", payload)
            self.assertGreater(payload.get("valid_players_count", 0), 0)
            names_ref = payload.get("valid_names_pool")
            self.assertIsInstance(names_ref, dict, f"Missing valid_names_pool in {pool_file}")
            names_pool_path = name_pools_dir / f"{names_ref['id']}.json"
            self.assertTrue(
                names_pool_path.is_file(),
                f"Missing lazy name pool {names_pool_path} referenced by {pool_file}",
            )
            pool_cache[pool_file.stem] = total_ids
        self.assertGreater(len(pool_cache), 0)
        self.assertLess(
            total_pc_pool_raw,
            280 * 1024,
            f"Compact _pools/pc_*.json raw total ({total_pc_pool_raw / 1024:.1f} KB) must stay under 280 KB",
        )
        self.assertLess(
            total_pc_pool_gz,
            135 * 1024,
            f"Compact _pools/pc_*.json gz total ({total_pc_pool_gz / 1024:.1f} KB) must stay under 135 KB",
        )
        self.assertLess(
            max_pc_pool_raw,
            40 * 1024,
            f"Largest compact pool ({max_pc_pool_raw / 1024:.1f} KB raw) must stay under 40 KB",
        )
        self.assertLess(
            max_pc_pool_gz,
            16 * 1024,
            f"Largest compact pool ({max_pc_pool_gz / 1024:.1f} KB gz) must stay under 16 KB",
        )

        alias_map = build_league_packs._build_expanded_alias_map(str(REPO_ROOT))
        league_matchers = build_league_packs._build_league_club_matchers(
            str(REPO_ROOT), configs, alias_map
        )

        pack_count = 0
        for cfg in configs:
            slug = cfg["slug"]
            is_intl = cfg.get("hub_type") == "international"
            modes = (
                build_league_packs.INTERNATIONAL_MODES
                if is_intl
                else build_league_packs.DOMESTIC_MODES
            )
            self.assertEqual(len(modes), 11 if is_intl else 12)
            if is_intl:
                self.assertEqual(cfg.get("excluded_modes"), ["club_connect"])
                self.assertEqual(build_league_packs.CLUB_ONLY_MODES, ("club_connect",))
                self.assertNotIn("club_connect", modes)
                self.assertFalse((PACKS_ROOT / slug / "club_connect").exists())

            # Ensure no legacy monolithic {mode}.json files remain
            legacy_files = list((PACKS_ROOT / slug).glob("*.json"))
            self.assertEqual(
                legacy_files,
                [],
                f"Legacy monolithic league pack files must be removed in {slug}/: {legacy_files}",
            )

            for mode in modes:
                pack_count += 1
                manifest, puzzles = self._load_pack_puzzles(slug, mode)
                self.assertEqual(manifest.get("league"), slug)
                self.assertEqual(manifest.get("game_id"), mode)
                self.assertEqual(manifest.get("name_en"), cfg["name_en"])
                self.assertEqual(manifest.get("name_es"), cfg["name_es"])
                self.assertEqual(manifest.get("name_pt"), cfg["name_pt"])
                self.assertEqual(manifest.get("hub_en"), cfg["en_path"])
                self.assertEqual(manifest.get("hub_es"), cfg["es_path"])
                self.assertEqual(manifest.get("hub_pt"), cfg["pt_path"])
                self.assertTrue(manifest.get("version"), f"Missing version hash in {slug}/{mode}")

                self.assertGreater(len(puzzles), 0, f"Empty league pack: {slug}/{mode}")
                self.assertEqual(manifest.get("count"), len(puzzles))

                # Spot-check domain filtering invariants on every puzzle in the pack
                if mode == "top_scorers":
                    prefix = cfg["scorers_prefix"]
                    matcher = None if is_intl else league_matchers[slug]
                    seen_club_era = False
                    for entry in puzzles:
                        data = entry["data"]
                        name = data["name"]
                        if name.startswith(prefix + " "):
                            self.assertFalse(
                                seen_club_era,
                                f"{slug}/top_scorers has season target '{name}' after club-era target",
                            )
                        else:
                            self.assertFalse(
                                is_intl,
                                f"{slug}/top_scorers contains non-matching target: {name}",
                            )
                            self.assertIn(
                                " (",
                                name,
                                f"{slug}/top_scorers contains non-matching target: {name}",
                            )
                            club_name = name.split(" (", 1)[0].strip()
                            self.assertTrue(
                                build_league_packs._club_matches(club_name, matcher, alias_map),
                                f"{slug}/top_scorers club target '{name}' does not match league_matchers",
                            )
                            seen_club_era = True
                        self.assertGreater(len(data.get("scorers", [])), 0)
                elif mode == "linem_up":
                    comp = cfg["linem_up_comp"]
                    expected_match_ids = []
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertEqual(
                            data.get("competition_name"),
                            comp,
                            f"{slug}/linem_up contains wrong competition: {data.get('competition_name')}",
                        )
                        self.assertTrue(
                            entry.get("match_id"), f"Missing match_id in {slug}/linem_up"
                        )
                        expected_match_ids.append(str(entry["match_id"]))
                    self.assertEqual(
                        manifest.get("match_ids"),
                        expected_match_ids,
                        f"{slug}/linem_up index.json match_ids must match chunk puzzle order",
                    )
                elif mode == "top_transfers":
                    expected_mode = "nationality" if is_intl else "club"
                    if not is_intl:
                        self.assertGreaterEqual(
                            len(puzzles),
                            9,
                            f"{slug}/top_transfers should have >= 9 expanded clubs, got {len(puzzles)}",
                        )
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertEqual(data.get("mode"), expected_mode)
                        self.assertGreater(len(data.get("transfers", [])), 0)
                    if slug == "bundesliga":
                        club_names = {entry["data"]["name"] for entry in puzzles}
                        self.assertIn(
                            "RB Leipzig",
                            club_names,
                            f"bundesliga/top_transfers missing RB Leipzig: {sorted(club_names)}",
                        )
                elif mode == "club_connect":
                    self.assertFalse(is_intl)
                    self.assertGreaterEqual(len(puzzles), 9)
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(data.get("club"))
                        self.assertGreater(len(data.get("players", [])), 0)
                elif mode == "this_and_that":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_THIS_AND_THAT_PUZZLES_PER_LEAGUE,
                    )
                    for entry in puzzles:
                        data = entry["data"]
                        if is_intl:
                            self.assertEqual(data.get("category"), "club_nation")
                            combined = (
                                f"{data.get('statement_a', '')} {data.get('statement_b', '')}"
                            )
                            self.assertIsNotNone(
                                build_league_packs._WORLD_CUP_QUALIFIER_NATION_OR_DEMONYM_RE.search(
                                    combined
                                ),
                                f"world-cup/this_and_that references non-qualifier nation: {combined!r}",
                            )
                        for pt_field, en_field in (
                            ("statement_a_pt", "statement_a"),
                            ("statement_b_pt", "statement_b"),
                        ):
                            pt_val = str(data.get(pt_field, "")).strip()
                            en_val = str(data.get(en_field, "")).strip()
                            self.assertTrue(
                                pt_val,
                                f"{slug}/this_and_that puzzle {entry.get('puzzle_num')} missing non-empty {pt_field}",
                            )
                            self.assertNotEqual(
                                pt_val,
                                en_val,
                                f"{slug}/this_and_that puzzle {entry.get('puzzle_num')} {pt_field} was not localized from {en_field}: {en_val!r}",
                            )
                        self.assertGreater(len(data.get("answer_names", [])), 0)
                elif mode == "passport_fc":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_PASSPORT_FC_PUZZLES_PER_LEAGUE,
                    )
                    prev_qual_hits = None
                    for entry in puzzles:
                        data = entry["data"]
                        steps = data.get("steps", [])
                        self.assertGreater(len(steps), 0)
                        if is_intl:
                            qual_hits = sum(
                                1 for s in steps if s.get("nationality") in qualifier_set
                            )
                            self.assertGreaterEqual(
                                qual_hits,
                                2,
                                f"world-cup/passport_fc puzzle below >=2 qualifier threshold: {data.get('club')}",
                            )
                            if prev_qual_hits is not None:
                                self.assertLessEqual(
                                    qual_hits,
                                    prev_qual_hits,
                                    "world-cup/passport_fc must be ordered by descending qualifier-nation count",
                                )
                            prev_qual_hits = qual_hits
                elif mode == "player_chain":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_PLAYER_CHAIN_PUZZLES_PER_LEAGUE,
                    )
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(data.get("target_player"))
                        steps = data.get("steps", [])
                        self.assertGreater(len(steps), 0)
                        step0 = steps[0]
                        self.assertNotIn(
                            "valid_players",
                            step0,
                            f"{slug}/player_chain step[0] must externalize valid_players to _pools/",
                        )
                        self.assertNotIn(
                            "valid_player_ids",
                            step0,
                            f"{slug}/player_chain step[0] must externalize valid_player_ids to _pools/",
                        )
                        pool_ref = step0.get("valid_players_pool")
                        self.assertIsInstance(pool_ref, dict)
                        pool_id = pool_ref.get("id")
                        self.assertIn(
                            pool_id,
                            pool_cache,
                            f"{slug}/player_chain references missing pool {pool_id}",
                        )
                        self.assertTrue(pool_ref.get("v"))
                        if is_intl:
                            self.assertIn(data.get("target_nationality"), qualifier_set)
                elif mode == "played_with":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_PLAYED_WITH_PUZZLES_PER_LEAGUE,
                    )
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(data.get("mystery_player"))
                        self.assertGreater(len(data.get("steps", [])), 0)
                        if is_intl:
                            self.assertIn(data.get("mystery_nationality"), qualifier_set)
                elif mode == "anyone_but":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_ANYONE_BUT_PUZZLES_PER_LEAGUE,
                    )
                    prev_ab_hits = None
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(data.get("excluded_player"))
                        tables = data.get("tables", [])
                        self.assertGreater(len(tables), 0)
                        for t_idx, tbl in enumerate(tables, start=1):
                            en_label = str(tbl.get("label", "")).strip()
                            self.assertTrue(
                                en_label,
                                f"{slug}/anyone_but puzzle {entry.get('puzzle_num')} table {t_idx} missing label",
                            )
                            for loc_field in ("label_es", "label_pt"):
                                loc_val = str(tbl.get(loc_field, "")).strip()
                                self.assertTrue(
                                    loc_val,
                                    f"{slug}/anyone_but puzzle {entry.get('puzzle_num')} table {t_idx} missing non-empty {loc_field}",
                                )
                                self.assertNotEqual(
                                    loc_val,
                                    en_label,
                                    f"{slug}/anyone_but puzzle {entry.get('puzzle_num')} table {t_idx} {loc_field} was not localized from label: {en_label!r}",
                                )
                        if is_intl:
                            ab_hits = sum(
                                1
                                for tbl in tables
                                if build_league_packs._WORLD_CUP_QUALIFIER_DEMONYM_RE.search(
                                    tbl.get("label", "")
                                )
                            )
                            self.assertGreaterEqual(
                                ab_hits,
                                2,
                                f"world-cup/anyone_but puzzle below >=2 qualifier demonym threshold: {data.get('excluded_player')}",
                            )
                            if prev_ab_hits is not None:
                                self.assertLessEqual(
                                    ab_hits,
                                    prev_ab_hits,
                                    "world-cup/anyone_but must be ordered by descending qualifier demonym count",
                                )
                            prev_ab_hits = ab_hits
                elif mode == "transfer_destination":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_TRANSFER_DESTINATION_PUZZLES_PER_LEAGUE,
                    )
                    if is_intl:
                        for entry in puzzles:
                            data = entry["data"]
                            self.assertIn(
                                data.get("nationality"),
                                qualifier_set,
                                f"world-cup/transfer_destination has non-qualifier nation: {data.get('nationality')}",
                            )
                elif mode == "teammates":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_TEAMMATES_PUZZLES_PER_LEAGUE,
                    )
                    if is_intl:
                        for entry in puzzles:
                            data = entry["data"]
                            self.assertIn(
                                data["main_player"].get("nationality"),
                                qualifier_set,
                                f"world-cup/teammates has non-qualifier nation: {data['main_player'].get('nationality')}",
                            )
                elif mode == "more_or_less":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_MORE_OR_LESS_PUZZLES_PER_LEAGUE,
                    )
                    for entry in puzzles:
                        data = entry["data"]
                        chain = data.get("chain", [])
                        self.assertEqual(len(chain), data.get("total_rounds", 10) + 1)
                        seen_pids = set()
                        for idx, node in enumerate(chain):
                            pid_str = str(node.get("player_id"))
                            self.assertNotIn(pid_str, seen_pids)
                            seen_pids.add(pid_str)
                            if is_intl:
                                self.assertIn(
                                    node.get("nationality"),
                                    qualifier_set,
                                    f"world-cup/more_or_less has non-qualifier nation: {node.get('nationality')}",
                                )
                            if idx > 0:
                                prev = chain[idx - 1]
                                self.assertNotEqual(prev.get("stat_key"), node.get("stat_key"))
                                self.assertNotEqual(prev.get("stat_value"), node.get("stat_value"))

        self.assertEqual(pack_count, 95)

    def test_league_pack_chunk_size_total_budget_and_firebase_cache_headers(self):
        total_bytes = 0
        total_files = 0
        for p in PACKS_ROOT.rglob("*.json"):
            sz = p.stat().st_size
            total_bytes += sz
            total_files += 1
            parts = p.relative_to(PACKS_ROOT).parts
            if len(parts) == 3 and parts[1] != "player_chain" and p.name.startswith("c"):
                self.assertLessEqual(
                    sz,
                    80 * 1024,
                    f"Chunk {p.relative_to(PACKS_ROOT)} exceeds 80 KiB raw ({sz} B)",
                )
                gz_sz = len(gzip.compress(p.read_bytes(), compresslevel=9))
                self.assertLessEqual(
                    gz_sz,
                    16 * 1024,
                    f"Chunk {p.relative_to(PACKS_ROOT)} exceeds 16 KiB gzip ({gz_sz} B)",
                )

        self.assertLess(
            total_files,
            MAX_LEAGUE_PACKS_FILES,
            f"Too many league-packs files: {total_files} (ceiling: {MAX_LEAGUE_PACKS_FILES})",
        )
        self.assertLess(
            total_bytes,
            MAX_LEAGUE_PACKS_BYTES,
            f"Total games/league-packs/ size ({total_bytes} B) must stay below {MAX_LEAGUE_PACKS_BYTES} B",
        )

        fb = json.loads((REPO_ROOT / "firebase.json").read_text(encoding="utf-8"))
        header_map = {
            h["source"]: {kv["key"]: kv["value"] for kv in h["headers"]}
            for h in fb.get("hosting", {}).get("headers", [])
        }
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
            header_map.get("/games/pools/*.json", {}).get("Cache-Control"),
            "public, max-age=31536000, immutable",
        )
        self.assertNotIn("/games/league-packs/**", header_map)

    def test_daily_player_chain_compact_inline_payload_ceiling_and_round_trip(self):
        import fetch_daily

        # Puzzle 101 has a large nationality opening step (~4,926 players)
        raw_game, _ = fetch_daily.load_player_chain(101)
        self.assertIsNotNone(raw_game)
        step0_raw = raw_game["steps"][0]
        self.assertGreaterEqual(len(step0_raw["valid_players"]), 500)

        compacted = fetch_daily.compact_player_chain_game_data(raw_game, write_pools=False)
        step0_compact = compacted["steps"][0]
        self.assertNotIn("valid_players", step0_compact)
        self.assertNotIn("valid_player_ids", step0_compact)
        self.assertIn("valid_id_deltas", step0_compact)
        self.assertIn("valid_names_pool", step0_compact)
        self.assertIn("rarity_benchmarks", step0_compact)

        # Decode deltas + custom IDs and verify exact ID set equivalence
        decoded_ids: set[str] = set()
        acc = 0
        for d in step0_compact["valid_id_deltas"]:
            acc += d
            decoded_ids.add(str(acc))
        for cid in step0_compact.get("valid_custom_ids", []):
            decoded_ids.add(str(cid))
        expected_ids = {
            str(fetch_daily.normalize_entity_id(pid))
            for pid in step0_raw["valid_player_ids"]
            if fetch_daily.normalize_entity_id(pid) is not None
        }
        self.assertEqual(decoded_ids, expected_ids)

        compact_bytes = json.dumps(compacted, ensure_ascii=False, separators=(",", ":")).encode(
            "utf-8"
        )
        compact_gz = len(gzip.compress(compact_bytes, compresslevel=9))
        self.assertLess(
            len(compact_bytes),
            25 * 1024,
            f"Compacted daily inline JSON ({len(compact_bytes) / 1024:.1f} KB) must stay under 25 KB",
        )
        self.assertLess(
            compact_gz,
            11 * 1024,
            f"Compacted daily inline JSON gz ({compact_gz / 1024:.1f} KB) must stay under 11 KB",
        )

    def test_compact_player_chain_threshold_100_and_round_trip(self):
        """Steps with >=100 aligned players compact to delta IDs + lazy name pool while <100 stay inline."""
        import os
        import tempfile

        import fetch_daily

        self.assertEqual(fetch_daily.COMPACT_PLAYER_CHAIN_MIN_PLAYERS, 100)

        names_100 = [f"Player {i:03d}" for i in range(1, 101)]
        ids_100 = [1000 + i * 7 for i in range(1, 101)]
        weights_100 = "2" * 100

        names_99 = [f"Small Player {i:02d}" for i in range(1, 100)]
        ids_99 = [5000 + i for i in range(1, 100)]
        weights_99 = "3" * 99

        raw_game = {
            "target_player": "Player 001",
            "steps": [
                {
                    "step_number": 1,
                    "club": "Brazil",
                    "valid_players": names_100,
                    "valid_player_ids": ids_100,
                    "rarity_weights": weights_100,
                },
                {
                    "step_number": 2,
                    "club": "Real Madrid",
                    "valid_players": names_99,
                    "valid_player_ids": ids_99,
                    "rarity_weights": weights_99,
                },
            ],
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            compacted = fetch_daily.compact_player_chain_game_data(
                raw_game, pools_dir=tmpdir, write_pools=True
            )
            step1, step2 = compacted["steps"]

            # 100-player step is compacted
            self.assertNotIn("valid_players", step1)
            self.assertNotIn("valid_player_ids", step1)
            self.assertIn("valid_id_deltas", step1)
            self.assertIn("valid_names_pool", step1)
            self.assertEqual(step1["valid_players_count"], 100)

            # Decode deltas and verify exact ID round-trip
            decoded_ids = []
            acc = 0
            for delta in step1["valid_id_deltas"]:
                acc += delta
                decoded_ids.append(acc)
            self.assertEqual(decoded_ids, ids_100)

            # Verify lazy name pool file was written with all 100 names and rarity weights
            pool_id = step1["valid_names_pool"]["id"]
            pool_path = os.path.join(tmpdir, f"{pool_id}.json")
            self.assertTrue(os.path.isfile(pool_path))
            with open(pool_path, encoding="utf-8") as f:
                pool_payload = json.load(f)
            self.assertEqual(pool_payload["names"], names_100)
            self.assertEqual(pool_payload["rarity_weights"], weights_100)

            # 99-player step stays inline
            self.assertEqual(step2["valid_players"], names_99)
            self.assertEqual(step2["valid_player_ids"], ids_99)
            self.assertNotIn("valid_id_deltas", step2)
            self.assertNotIn("valid_names_pool", step2)

    def test_all_14_league_hubs_link_challenge_cards_and_iconic_matches_with_league_params(self):
        for cfg in build_content_hubs.LEAGUE_CONFIGS:
            slug = cfg["slug"]
            is_intl = cfg.get("hub_type") == "international"
            modes = (
                build_league_packs.HUB_INTERNATIONAL_MODES
                if is_intl
                else build_league_packs.HUB_DOMESTIC_MODES
            )
            linem_match_ids = set()
            if not is_intl:
                linem_manifest = json.loads(
                    (PACKS_ROOT / slug / "linem_up" / "index.json").read_text(encoding="utf-8")
                )
                linem_match_ids = {str(mid) for mid in linem_manifest.get("match_ids", [])}

            for lang, rel_dir, game_prefix in (
                ("en", cfg["en_path"].lstrip("/"), "/games/"),
                ("es", cfg["es_path"].lstrip("/"), "/es/games/"),
            ):
                hub_path = REPO_ROOT / rel_dir / "index.html"
                self.assertTrue(hub_path.is_file(), f"Missing hub page: {hub_path}")
                html = hub_path.read_text(encoding="utf-8")

                # Every challenge card must link to its promoted static canonical URL or ?league={slug}
                from scripts import build_league_mode_pages

                expected_mode_count = 11 if is_intl else 12
                self.assertEqual(len(modes), expected_mode_count)
                for mode in modes:
                    promoted = build_league_mode_pages.get_promoted_league_mode_href(
                        slug, mode, is_es=(lang == "es")
                    )
                    expected_href = (
                        f'href="{promoted}"'
                        if promoted
                        else f'href="{game_prefix}{mode}.html?league={slug}"'
                    )
                    self.assertIn(
                        expected_href,
                        html,
                        f"{hub_path} ({lang}) missing league-filtered challenge link {expected_href}",
                    )
                expected_pill = (
                    f"{expected_mode_count} MODOS INSTANTÁNEOS"
                    if lang == "es"
                    else f"{expected_mode_count} INSTANT-PLAY MODES"
                )
                self.assertIn(
                    expected_pill,
                    html,
                    f"{hub_path} ({lang}) missing mode count pill {expected_pill!r}",
                )
                rendered_card_modes = re.findall(
                    rf'data-league-slug="{re.escape(slug)}"\s+data-game-id="([a-z0-9_]+)"',
                    html,
                )
                self.assertEqual(
                    rendered_card_modes,
                    list(modes),
                    f"{hub_path} ({lang}) rendered card modes do not match built league packs",
                )

                # JSON-LD ItemList must match all rendered ?league={slug} cards
                ld_match = re.search(
                    r'<script type="application/ld\+json">(.*?)</script>', html, flags=re.S
                )
                self.assertIsNotNone(ld_match, f"Missing JSON-LD in {hub_path}")
                ld_data = json.loads(ld_match.group(1))
                graph = ld_data.get("@graph", [])
                item_lists = [n for n in graph if n.get("@type") == "ItemList"]
                self.assertEqual(len(item_lists), 1)
                self.assertEqual(item_lists[0].get("numberOfItems"), expected_mode_count)
                ld_urls = [el["url"] for el in item_lists[0].get("itemListElement", [])]
                self.assertEqual(len(ld_urls), expected_mode_count)
                promoted_urls = {
                    f"https://playmaker.best{build_league_mode_pages.get_promoted_league_mode_href(slug, m, is_es=(lang == 'es'))}"
                    for m in modes
                    if build_league_mode_pages.get_promoted_league_mode_href(
                        slug, m, is_es=(lang == "es")
                    )
                }
                for url in ld_urls:
                    self.assertTrue(
                        url.endswith(f"?league={slug}") or url in promoted_urls,
                        f"JSON-LD ItemList URL missing ?league={slug} or promoted path in {hub_path}: {url}",
                    )

                # Iconic match cards in domestic/continental hubs must link to ?league={slug}&match={game_id}
                if not is_intl:
                    match_hrefs = re.findall(
                        rf'href="({re.escape(game_prefix)}linem_up\.html\?league={re.escape(slug)}&(?:amp;)?match=(\d+))"',
                        html,
                    )
                    self.assertGreater(
                        len(match_hrefs),
                        0,
                        f"{hub_path} missing iconic match deep links with ?league={slug}&match=<game_id>",
                    )
                    for raw_href, gid in match_hrefs:
                        decoded = html_lib.unescape(raw_href)
                        self.assertIn(f"?league={slug}&match={gid}", decoded)
                        self.assertIn(
                            gid,
                            linem_match_ids,
                            f"{hub_path} links to match {gid} not found in {slug}/linem_up.json",
                        )

    def test_game_canonical_urls_remain_bare_and_load_league_mode_helper(self):
        hub_modes = build_league_packs.DOMESTIC_MODES
        self.assertEqual(len(hub_modes), 12)
        for mode in hub_modes:
            for rel_path, expected_canonical in (
                (f"games/{mode}.html", f"https://playmaker.best/games/{mode}.html"),
                (f"es/games/{mode}.html", f"https://playmaker.best/es/games/{mode}.html"),
            ):
                html = (REPO_ROOT / rel_path).read_text(encoding="utf-8")
                self.assertIn(
                    f'<link rel="canonical" href="{expected_canonical}"',
                    html,
                    f"Canonical URL changed in {rel_path}",
                )
                self.assertIn(
                    "footy-permalink.min.js",
                    html,
                    f"{rel_path} missing footy-permalink.min.js script",
                )
                self.assertNotIn(
                    "footy-league-mode.min.js",
                    html,
                    f"{rel_path} must lazy-load footy-league-mode.min.js instead of a static script tag",
                )

        # All 12 game templates and all EN/ES daily & archive game HTML pages must omit static footy-league-mode.min.js
        for tmpl_path in sorted((REPO_ROOT / "templates").glob("*_template.html")):
            self.assertNotIn(
                "footy-league-mode.min.js",
                tmpl_path.read_text(encoding="utf-8"),
                f"{tmpl_path.relative_to(REPO_ROOT)} must not statically include footy-league-mode.min.js",
            )
        for game_html_dir in (REPO_ROOT / "games", REPO_ROOT / "es" / "games"):
            for page_path in sorted(game_html_dir.glob("*.html")):
                self.assertNotIn(
                    "footy-league-mode.min.js",
                    page_path.read_text(encoding="utf-8"),
                    f"{page_path.relative_to(REPO_ROOT)} must not statically include footy-league-mode.min.js",
                )

        # All 14 league hub pages must load standalone footy-league-hub.min.js and never footy-league-mode.min.js
        for cfg in build_content_hubs.LEAGUE_CONFIGS:
            for rel_dir in (cfg["en_path"].lstrip("/"), cfg["es_path"].lstrip("/")):
                hub_path = REPO_ROOT / rel_dir / "index.html"
                hub_html = hub_path.read_text(encoding="utf-8")
                self.assertIn(
                    "games/footy-league-hub.min.js",
                    hub_html,
                    f"{hub_path.relative_to(REPO_ROOT)} must load static games/footy-league-hub.min.js",
                )
                self.assertNotIn(
                    "footy-league-mode.min.js",
                    hub_html,
                    f"{hub_path.relative_to(REPO_ROOT)} must not include full footy-league-mode.min.js",
                )

        # Verify games/footy-league-mode.js mode lists match built league packs
        lm_js = (REPO_ROOT / "games" / "footy-league-mode.js").read_text(encoding="utf-8")
        dom_match = re.search(r"DOMESTIC_LEAGUE_MODES\s*=\s*\[(.*?)\];", lm_js, flags=re.S)
        wc_match = re.search(r"'world-cup'\s*:\s*\[(.*?)\]", lm_js, flags=re.S)
        self.assertIsNotNone(dom_match)
        self.assertIsNotNone(wc_match)
        js_domestic = re.findall(r"'([a-z0-9_]+)'", dom_match.group(1))
        js_world_cup = re.findall(r"'([a-z0-9_]+)'", wc_match.group(1))
        self.assertEqual(js_domestic, list(build_league_packs.DOMESTIC_MODES))
        self.assertEqual(js_world_cup, list(build_league_packs.INTERNATIONAL_MODES))

    def test_all_83_league_packs_match_fresh_builder_output(self):
        fresh_files = build_league_packs.build_all_league_pack_files(str(REPO_ROOT))
        manifest_keys = [k for k in fresh_files if k.endswith("/index.json")]
        self.assertEqual(len(manifest_keys), EXPECTED_LEAGUE_PACK_COUNT)

        committed_files = {
            p.relative_to(PACKS_ROOT).as_posix(): p.read_bytes()
            for p in sorted(PACKS_ROOT.rglob("*.json"))
        }

        missing = sorted(set(fresh_files.keys()) - set(committed_files.keys()))
        extra = sorted(set(committed_files.keys()) - set(fresh_files.keys()))
        mismatched = sorted(
            k
            for k in (set(fresh_files.keys()) & set(committed_files.keys()))
            if committed_files[k] != fresh_files[k]
        )

        self.assertEqual(
            (missing, extra, mismatched),
            ([], [], []),
            f"League packs out of sync with scripts/build_league_packs.py "
            f"(missing={missing[:10]}, extra={extra[:10]}, mismatched={mismatched[:10]}). "
            "Run `python3 scripts/build_league_packs.py` to regenerate.",
        )

    def test_all_83_league_packs_have_zero_player_id_catalog_mismatches(self):
        from scripts.alias_utils import get_canonical_player_resolver, normalize_entity_id

        resolver = get_canonical_player_resolver(str(REPO_ROOT))
        id_name_pairs = (
            ("player_id", "name"),
            ("player_id", "player_name"),
            ("player_id", "target_player"),
            ("target_player_id", "target_player"),
            ("mystery_id", "mystery_player"),
            ("teammate_id", "teammate_name"),
            ("excluded_player_id", "excluded_player"),
        )
        mismatches = []

        def _walk(obj, rel_path, json_path):
            if isinstance(obj, dict):
                if "player_id" in obj and "autocomplete_name" in obj:
                    pid = normalize_entity_id(obj.get("player_id"))
                    canon = resolver.canonical_name_for_id(pid) if pid is not None else None
                    ac_name = str(obj.get("autocomplete_name") or "").strip()
                    if canon and ac_name != canon:
                        mismatches.append(
                            f"{rel_path}{json_path}: player_id={pid} autocomplete_name={ac_name!r} != {canon!r}"
                        )
                else:
                    for ik, nk in id_name_pairs:
                        if ik in obj and nk in obj:
                            pid = normalize_entity_id(obj.get(ik))
                            canon = resolver.canonical_name_for_id(pid) if pid is not None else None
                            nm = str(obj.get(nk) or "").strip()
                            if canon and nm and nm != canon:
                                mismatches.append(
                                    f"{rel_path}{json_path}: {ik}={pid} {nk}={nm!r} != {canon!r}"
                                )
                for k, v in obj.items():
                    _walk(v, rel_path, f"{json_path}.{k}")
            elif isinstance(obj, list):
                for idx, v in enumerate(obj):
                    _walk(v, rel_path, f"{json_path}[{idx}]")

        pack_files = sorted(PACKS_ROOT.rglob("*.json"))
        manifest_files = [p for p in pack_files if p.name == "index.json"]
        self.assertEqual(len(manifest_files), EXPECTED_LEAGUE_PACK_COUNT)
        for pack_path in pack_files:
            rel_path = str(pack_path.relative_to(REPO_ROOT))
            payload = json.loads(pack_path.read_text(encoding="utf-8"))
            _walk(payload, rel_path, "")

        self.assertEqual(
            mismatches,
            [],
            f"Found {len(mismatches)} player_id->Name mismatches in league packs: {mismatches[:10]}",
        )

    def test_big5_domestic_transfer_packs_recover_all_17_clubs_with_zero_duplicates(self):
        # 1. Zero duplicate raw club spellings in daily_transfer_games.csv
        with (REPO_ROOT / "daily_transfer_games.csv").open("r", encoding="utf-8") as f:
            for row in csv.DictReader(f):
                for col in ("selected_club", "to_club_name", "from_club_name"):
                    val = (row.get(col) or "").strip()
                    self.assertNotIn(
                        val,
                        {"E. Frankfurt", "Forest"},
                        f"Duplicate raw club spelling {val!r} still present in daily_transfer_games.csv ({col})",
                    )

        # 2. Aliases config and build_league_packs synonyms mirror both spellings
        aliases_cfg = json.loads((REPO_ROOT / "data" / "aliases_config.json").read_text("utf-8"))
        groups = {g["display_name"]: g.get("aliases", []) for g in aliases_cfg["clubs"]["groups"]}
        self.assertIn("Forest", groups.get("Nottingham Forest", []))
        self.assertIn("E. Frankfurt", groups.get("Eintracht Frankfurt", []))
        self.assertIn(
            "forest", build_league_packs._CLUB_EXTRA_SYNONYMS.get("nottingham forest", ())
        )
        self.assertIn(
            "e frankfurt", build_league_packs._CLUB_EXTRA_SYNONYMS.get("eintracht frankfurt", ())
        )

        # 3. All 17 recovered Big-5 clubs are present in both top_transfers and club_connect
        expected_big5 = build_league_packs.BIG5_EXTRA_CLUBS
        self.assertEqual(sum(len(v) for v in expected_big5.values()), 17)

        for slug, recovered_clubs in expected_big5.items():
            _, tt_puzzles = self._load_pack_puzzles(slug, "top_transfers")
            _, cc_puzzles = self._load_pack_puzzles(slug, "club_connect")
            tt_names = [entry["data"]["name"] for entry in tt_puzzles]
            cc_names = [entry["data"]["club"] for entry in cc_puzzles]

            # Zero duplicate spellings in either pack
            self.assertEqual(
                len(tt_names), len(set(tt_names)), f"Duplicate club in {slug}/top_transfers"
            )
            self.assertEqual(
                len(cc_names), len(set(cc_names)), f"Duplicate club in {slug}/club_connect"
            )
            for forbidden in ("E. Frankfurt", "Forest"):
                self.assertNotIn(forbidden, tt_names)
                self.assertNotIn(forbidden, cc_names)

            for club in recovered_clubs:
                self.assertIn(
                    club,
                    tt_names,
                    f"{slug}/top_transfers missing recovered Big-5 club {club!r}",
                )
                self.assertIn(
                    club,
                    cc_names,
                    f"{slug}/club_connect missing recovered Big-5 club {club!r}",
                )

        # Verify Eintracht Frankfurt and Nottingham Forest appear once each
        _, b_tt = self._load_pack_puzzles("bundesliga", "top_transfers")
        _, b_cc = self._load_pack_puzzles("bundesliga", "club_connect")
        self.assertEqual([p["data"]["name"] for p in b_tt].count("Eintracht Frankfurt"), 1)
        self.assertEqual([p["data"]["club"] for p in b_cc].count("Eintracht Frankfurt"), 1)

        _, pl_tt = self._load_pack_puzzles("premier-league", "top_transfers")
        _, pl_cc = self._load_pack_puzzles("premier-league", "club_connect")
        self.assertEqual([p["data"]["name"] for p in pl_tt].count("Nottingham Forest"), 1)
        self.assertEqual([p["data"]["club"] for p in pl_cc].count("Nottingham Forest"), 1)

    def test_transfer_and_club_connect_packs_have_no_flat_6m_clusters_or_identical_clues(self):
        """Every compiled top_transfers pack avoids >=5 flat €6M fees and every club_connect pack has progressive fees."""
        for cfg in build_content_hubs.LEAGUE_CONFIGS:
            slug = cfg["slug"]
            _, tt_puzzles = self._load_pack_puzzles(slug, "top_transfers")
            for entry in tt_puzzles:
                transfers = entry["data"].get("transfers", [])
                flat_6m = sum(
                    1
                    for tr in transfers
                    if abs(float(tr.get("transfer_fee") or 0) - 6_000_000.0) < 1e-6
                )
                self.assertLess(
                    flat_6m,
                    5,
                    f"{slug}/top_transfers puzzle '{entry['data'].get('name')}' has {flat_6m} flat €6.0M rows",
                )

            if cfg.get("hub_type") == "international" or "club_connect" in cfg.get(
                "excluded_modes", []
            ):
                continue
            _, cc_puzzles = self._load_pack_puzzles(slug, "club_connect")
            for entry in cc_puzzles:
                players = entry["data"].get("players", [])
                self.assertGreaterEqual(len(players), 5)
                fees = [round(float(p.get("transfer_fee") or 0), 2) for p in players[:5]]
                self.assertEqual(
                    fees,
                    sorted(fees),
                    f"{slug}/club_connect puzzle '{entry['data'].get('club')}' fees not ascending: {fees}",
                )
                self.assertGreater(
                    len(set(fees)),
                    1,
                    f"{slug}/club_connect puzzle '{entry['data'].get('club')}' has 5 identical fees: {fees}",
                )

    def test_world_cup_packs_enforce_qualifier_filter_and_multi_hit_thresholds(self):
        champ_set = set(build_league_packs.WORLD_CUP_CHAMPION_NATIONS)
        qualifier_set = set(build_league_packs.WORLD_CUP_QUALIFIER_NATIONS)

        # 1. world-cup/top_transfers: Mali excluded, 49 verified World Cup qualifiers, champions first
        _, wc_tt = self._load_pack_puzzles("world-cup", "top_transfers")
        nations = [entry["data"]["name"] for entry in wc_tt]
        self.assertEqual(len(nations), 49)
        self.assertNotIn("Mali", nations)
        for nation in nations:
            self.assertIn(nation, qualifier_set)
        self.assertEqual(
            nations[: len(champ_set)], list(build_league_packs.WORLD_CUP_CHAMPION_NATIONS)
        )

        # 2. world-cup/passport_fc: zero single-hit puzzles (>= 2 qualifier nation steps)
        _, wc_pfc = self._load_pack_puzzles("world-cup", "passport_fc")
        self.assertGreater(len(wc_pfc), 0)
        for entry in wc_pfc:
            hits = sum(1 for s in entry["data"]["steps"] if s.get("nationality") in qualifier_set)
            self.assertGreaterEqual(hits, 2)

        # 3. world-cup/anyone_but: zero single-hit puzzles (>= 2 qualifier demonym tables)
        _, wc_ab = self._load_pack_puzzles("world-cup", "anyone_but")
        self.assertGreater(len(wc_ab), 0)
        for entry in wc_ab:
            hits = sum(
                1
                for tbl in entry["data"]["tables"]
                if build_league_packs._WORLD_CUP_QUALIFIER_DEMONYM_RE.search(tbl.get("label", ""))
            )
            self.assertGreaterEqual(hits, 2)

        # 4. Player modes include non-champion World Cup qualifiers alongside champion nations
        player_mode_extractors = (
            ("teammates", lambda d: d["main_player"]["nationality"]),
            ("transfer_destination", lambda d: d["nationality"]),
            ("played_with", lambda d: d["mystery_nationality"]),
            ("player_chain", lambda d: d["target_nationality"]),
        )
        for mode, get_nat in player_mode_extractors:
            _, puzzles = self._load_pack_puzzles("world-cup", mode)
            nats = [get_nat(p["data"]) for p in puzzles]
            self.assertTrue(
                all(n in qualifier_set for n in nats), f"Non-qualifier in world-cup/{mode}"
            )
            champ_flags = [n in champ_set for n in nats]
            self.assertTrue(any(champ_flags), f"No champion-nation players in world-cup/{mode}")
            self.assertTrue(
                any(not f for f in champ_flags),
                f"No non-champion World Cup qualifier players in world-cup/{mode}",
            )
            # Champion nations are ordered before non-champion qualifiers
            first_non_champ = champ_flags.index(False)
            self.assertTrue(
                all(not f for f in champ_flags[first_non_champ:]),
                f"Champion-nation players must be prioritized first in world-cup/{mode}",
            )
            if mode == "player_chain":
                self.assertEqual(
                    len(puzzles), build_league_packs.MAX_PLAYER_CHAIN_PUZZLES_PER_LEAGUE
                )
                self.assertGreaterEqual(
                    sum(champ_flags),
                    36,
                    f"world-cup/player_chain must prioritize champion nations before slicing (>=36, got {sum(champ_flags)})",
                )

        # 5. world-cup/top_scorers and world-cup/linem_up ship verified deterministic World Cup packs
        _, wc_ts = self._load_pack_puzzles("world-cup", "top_scorers")
        self.assertEqual(len(wc_ts), 22)
        expected_wc_years = [
            "2022",
            "2018",
            "2014",
            "2010",
            "2006",
            "2002",
            "1998",
            "1994",
            "1990",
            "1986",
            "1982",
            "1978",
            "1974",
            "1970",
            "1966",
            "1962",
            "1958",
            "1954",
            "1950",
            "1938",
            "1934",
            "1930",
        ]
        self.assertEqual(
            [entry["data"]["name"] for entry in wc_ts],
            [f"FIFA World Cup {yr}" for yr in expected_wc_years],
        )
        all_players_ids = {
            str(p["player_id"])
            for p in json.loads((REPO_ROOT / "all_players.json").read_text(encoding="utf-8"))
        }
        for entry in wc_ts:
            self.assertTrue(entry["data"]["name"].startswith("FIFA World Cup "))
            self.assertEqual(len(entry["data"]["scorers"]), 10)
            for sc in entry["data"]["scorers"]:
                self.assertIsNotNone(sc.get("player_id"))
                self.assertIn(
                    str(sc["player_id"]),
                    all_players_ids,
                    f"World Cup scorer {sc.get('player_name')} ({sc.get('player_id')}) missing from all_players.json",
                )

        _, wc_lu = self._load_pack_puzzles("world-cup", "linem_up")
        self.assertGreaterEqual(len(wc_lu), 8)
        for entry in wc_lu:
            data = entry["data"]
            self.assertEqual(data.get("competition_name"), "fifa-world-cup")
            self.assertEqual(len(data.get("home_lineup", [])), 11)
            self.assertEqual(len(data.get("away_lineup", [])), 11)
            self.assertEqual(data.get("total_missing"), 6)

        # 6. world-cup/more_or_less includes both champion and non-champion qualifiers
        _, wc_mol = self._load_pack_puzzles("world-cup", "more_or_less")
        mol_nats = [node["nationality"] for p in wc_mol for node in p["data"]["chain"]]
        self.assertTrue(all(n in qualifier_set for n in mol_nats))
        self.assertTrue(any(n in champ_set for n in mol_nats))
        self.assertTrue(any(n not in champ_set for n in mol_nats))

    def test_build_all_league_pack_files_hoists_catalog_index_lookups(self):
        from unittest import mock

        import fetch_daily

        with (
            mock.patch.object(
                fetch_daily,
                "_get_player_catalog_index",
                wraps=fetch_daily._get_player_catalog_index,
            ) as mock_player_idx,
            mock.patch.object(
                fetch_daily,
                "_get_club_catalog_index",
                wraps=fetch_daily._get_club_catalog_index,
            ) as mock_club_idx,
        ):
            files = build_league_packs.build_all_league_pack_files(str(REPO_ROOT))

        self.assertGreater(len(files), 0)
        self.assertLessEqual(
            mock_player_idx.call_count,
            1,
            f"Expected O(1) _get_player_catalog_index calls during build, got {mock_player_idx.call_count}",
        )
        self.assertLessEqual(
            mock_club_idx.call_count,
            1,
            f"Expected O(1) _get_club_catalog_index calls during build, got {mock_club_idx.call_count}",
        )

    def test_resolve_catalog_helpers_accept_preloaded_indexes(self):
        from unittest import mock

        import fetch_daily

        player_index = fetch_daily._get_player_catalog_index()
        club_index = fetch_daily._get_club_catalog_index()

        expected_pids = fetch_daily._resolve_catalog_player_ids("Lionel Messi", "Argentina")
        expected_club = fetch_daily._resolve_catalog_club("Arsenal")

        with (
            mock.patch.object(
                fetch_daily,
                "_get_player_catalog_index",
                side_effect=AssertionError("Should not reload player index when preloaded"),
            ),
            mock.patch.object(
                fetch_daily,
                "_get_club_catalog_index",
                side_effect=AssertionError("Should not reload club index when preloaded"),
            ),
        ):
            self.assertEqual(
                fetch_daily._resolve_catalog_player_ids(
                    "Lionel Messi", "Argentina", player_index=player_index
                ),
                expected_pids,
            )
            self.assertEqual(
                fetch_daily._resolve_catalog_club("Arsenal", club_index=club_index),
                expected_club,
            )

    def test_build_league_club_matchers_precomputes_alias_reverse_index_once(self):
        from unittest import mock

        from scripts import build_content_hubs

        alias_map = {
            "the gunners": "Arsenal",
            "arsenal fc": "Arsenal",
            "spurs": "Tottenham Hotspur",
            "barca": "FC Barcelona",
            "atleti": "Atlético Madrid",
        }
        with mock.patch.object(
            build_league_packs,
            "_build_alias_reverse_index",
            wraps=build_league_packs._build_alias_reverse_index,
        ) as mock_rev_idx:
            matchers = build_league_packs._build_league_club_matchers(
                str(REPO_ROOT), build_content_hubs.LEAGUE_CONFIGS, alias_map
            )

        self.assertEqual(
            mock_rev_idx.call_count,
            1,
            f"Expected single _build_alias_reverse_index call, got {mock_rev_idx.call_count}",
        )
        self.assertIn("the gunners", matchers["premier-league"])
        self.assertIn("barca", matchers["la-liga"])

        # Backward compatibility: calling _build_club_matcher without alias_reverse_index matches exactly
        rev_idx = build_league_packs._build_alias_reverse_index(alias_map)
        without_idx = build_league_packs._build_club_matcher(
            ["Arsenal", "Tottenham Hotspur"], alias_map
        )
        with_idx = build_league_packs._build_club_matcher(
            ["Arsenal", "Tottenham Hotspur"], alias_map, alias_reverse_index=rev_idx
        )
        self.assertEqual(without_idx, with_idx)

    def test_world_cup_linem_up_dataset_and_pack_valuations_and_crests(self):
        expected_flags = {
            "Argentina": "assets/badges/flag_argentina.png",
            "Brazil": "assets/badges/flag_brazil.png",
            "Croatia": "assets/badges/flag_croatia.png",
            "France": "assets/badges/flag_france.png",
            "Germany": "assets/badges/flag_germany.png",
            "Italy": "assets/badges/flag_italy.png",
            "Netherlands": "assets/badges/flag_netherlands.png",
            "Spain": "assets/badges/flag_spain.png",
        }
        for nation, rel_flag in expected_flags.items():
            self.assertTrue(
                (REPO_ROOT / rel_flag).is_file(),
                f"Missing national-team flag badge for {nation}: {rel_flag}",
            )

        profiles = json.loads(
            (REPO_ROOT / "data" / "player_career_stats_summary.json").read_text(encoding="utf-8")
        )["profiles"]
        raw_matches = json.loads(
            (REPO_ROOT / "data" / "world_cup_linem_up.json").read_text(encoding="utf-8")
        )
        _, pack_puzzles = self._load_pack_puzzles("world-cup", "linem_up")
        pack_matches = [entry["data"] for entry in pack_puzzles]

        for label, matches in (
            ("data/world_cup_linem_up.json", raw_matches),
            ("world-cup/linem_up pack", pack_matches),
        ):
            self.assertGreaterEqual(len(matches), 20, f"{label} expected >= 20 World Cup matches")
            for match in matches:
                for crest_key in ("home_club_crest", "away_club_crest"):
                    crest = str(match.get(crest_key) or "")
                    self.assertNotIn(
                        "mystery_origin.png", crest, f"{label}: placeholder {crest_key}"
                    )
                    self.assertTrue(
                        (REPO_ROOT / crest).is_file(),
                        f"{label}: missing crest asset {crest}",
                    )
                for side in ("home_lineup", "away_lineup"):
                    for slot in match.get(side, []):
                        mv = slot.get("market_value")
                        if mv is None:
                            continue
                        self.assertGreater(mv, 0, f"{label}: non-positive market_value on {slot}")
                        prof = profiles.get(str(slot.get("player_id")))
                        peak = prof.get("peak_market_value") if isinstance(prof, dict) else None
                        if peak:
                            self.assertLessEqual(
                                mv,
                                peak,
                                f"{label}: {slot.get('player_name')} mv={mv} > peak={peak}",
                            )
                        else:
                            self.assertLess(
                                mv,
                                80_000_000,
                                f"{label}: unprofiled synthetic tier mv={mv} on {slot.get('player_name')}",
                            )

    def test_verifier_flags_world_cup_linem_up_valuation_and_crest_faults(self):
        import tempfile

        from scripts.verify_daily_puzzles import PuzzleVerifier

        bad_match = {
            "clash_name": "Argentina vs France",
            "date": "2022-12-18",
            "home_club_name": "Argentina",
            "away_club_name": "France",
            "home_club_crest": "assets/badges/mystery_origin.png",
            "away_club_crest": "assets/badges/does_not_exist_flag.png",
            "home_lineup": [
                {
                    "player_id": 12282,
                    "player_name": "Daley Blind",
                    "autocomplete_name": "Daley Blind",
                    "market_value": 80_000_000.0,  # inflated above peak_market_value (25M)
                },
                {
                    "player_id": "custom:player:zinedine-zidane-france-midfield",
                    "player_name": "Zinedine Zidane",
                    "autocomplete_name": "Zinedine Zidane",
                    "market_value": 170_000_000.0,  # unprofiled synthetic >= 80M
                },
            ],
            "away_lineup": [
                {
                    "player_id": 5757,
                    "player_name": "Gianluca Zambrotta",
                    "autocomplete_name": "Gianluca Zambrotta",
                    "market_value": 0.0,  # zero valuation
                },
                {
                    "player_id": "custom:player:nonexistent-wc-linemup-9999",
                    "player_name": "Ghost Player",
                    "autocomplete_name": "Ghost Player",
                    "market_value": None,
                },
            ],
        }

        with tempfile.TemporaryDirectory() as tmpdir:
            import shutil

            tmp_path = Path(tmpdir)
            (tmp_path / "data").mkdir(parents=True, exist_ok=True)
            shutil.copyfile(
                REPO_ROOT / "data" / "nationality_taxonomy.json",
                tmp_path / "data" / "nationality_taxonomy.json",
            )
            (tmp_path / "data" / "world_cup_linem_up.json").write_text(
                json.dumps([bad_match]), encoding="utf-8"
            )
            pack_dir = tmp_path / "games" / "league-packs" / "world-cup" / "linem_up"
            pack_dir.mkdir(parents=True, exist_ok=True)
            (pack_dir / "c0.json").write_text(
                json.dumps({"puzzles": [{"puzzle_num": 1, "data": bad_match}]}),
                encoding="utf-8",
            )

            v_raw = PuzzleVerifier(strict_league_data=False)
            v_raw.audit_supporting_datasets(root_dir=tmpdir)
            raw_msgs = [i["message"] for i in v_raw.issues if i["game_id"] == "world_cup_linem_up"]
            self.assertTrue(any("placeholder crest" in m for m in raw_msgs), raw_msgs)
            self.assertTrue(any("does not exist" in m for m in raw_msgs), raw_msgs)
            self.assertTrue(
                any("exceeds verified peak_market_value" in m for m in raw_msgs), raw_msgs
            )
            self.assertTrue(
                any("unprofiled synthetic legend-tier" in m for m in raw_msgs), raw_msgs
            )
            self.assertTrue(any("non-positive market_value=0.0" in m for m in raw_msgs), raw_msgs)
            self.assertTrue(
                any("missing from all_players.json catalog" in m for m in raw_msgs), raw_msgs
            )

            v_pack = PuzzleVerifier(strict_league_data=False)
            v_pack.audit_league_packs(root_dir=tmpdir)
            pack_msgs = [i["message"] for i in v_pack.issues if i["game_id"] == "league_packs"]
            self.assertTrue(any("placeholder crest" in m for m in pack_msgs), pack_msgs)
            self.assertTrue(
                any("exceeds verified peak_market_value" in m for m in pack_msgs), pack_msgs
            )
            self.assertTrue(
                any("unprofiled synthetic legend-tier" in m for m in pack_msgs), pack_msgs
            )
            self.assertTrue(any("non-positive market_value=0.0" in m for m in pack_msgs), pack_msgs)
            self.assertTrue(
                any("missing from all_players.json catalog" in m for m in pack_msgs), pack_msgs
            )

    def test_champions_league_passport_fc_ships_60_puzzles_across_european_clubs(self):
        from scripts import build_content_hubs

        manifest, puzzles = self._load_pack_puzzles("champions-league", "passport_fc")
        self.assertEqual(manifest["count"], build_league_packs.MAX_PASSPORT_FC_PUZZLES_PER_LEAGUE)
        self.assertEqual(len(puzzles), 60)

        clubs = [entry["data"]["club"] for entry in puzzles]
        distinct_clubs = set(clubs)
        self.assertGreaterEqual(
            len(distinct_clubs),
            20,
            f"Expected >= 20 distinct clubs in champions-league/passport_fc, got {len(distinct_clubs)}",
        )
        for expected_club in ("Bayern Munich", "Inter", "AC Milan"):
            self.assertIn(
                expected_club,
                distinct_clubs,
                f"Expected non-core European club {expected_club!r} in champions-league/passport_fc",
            )

        cl_cfg = next(
            cfg for cfg in build_content_hubs.LEAGUE_CONFIGS if cfg["slug"] == "champions-league"
        )
        alias_map = build_league_packs._build_expanded_alias_map(str(REPO_ROOT))
        core_matcher = build_league_packs._build_club_matcher(
            cl_cfg.get("transfer_clubs", []), alias_map
        )
        core_flags = [
            build_league_packs._club_matches(club, core_matcher, alias_map) for club in clubs
        ]
        self.assertTrue(any(core_flags), "Expected core clubs in champions-league/passport_fc")
        self.assertTrue(
            any(not flag for flag in core_flags),
            "Expected non-core clubs in champions-league/passport_fc",
        )
        first_non_core = core_flags.index(False)
        self.assertTrue(
            all(not flag for flag in core_flags[first_non_core:]),
            "Core Champions League clubs must remain prioritized before non-core clubs",
        )

    def test_build_league_club_matchers_reads_membership_index_with_clean_fallback(self):
        import tempfile
        from unittest import mock

        from scripts import build_content_hubs

        # 1. Real repository loads domestic clubs from data/league_membership_index.json
        alias_map = build_league_packs._build_expanded_alias_map(str(REPO_ROOT))
        with mock.patch.object(
            build_league_packs,
            "_build_alias_reverse_index",
            wraps=build_league_packs._build_alias_reverse_index,
        ) as mock_rev_idx:
            matchers = build_league_packs._build_league_club_matchers(
                str(REPO_ROOT), build_content_hubs.LEAGUE_CONFIGS, alias_map
            )
        self.assertEqual(mock_rev_idx.call_count, 1)
        self.assertTrue(
            build_league_packs._club_matches("Luton", matchers["premier-league"], alias_map)
        )
        self.assertTrue(
            build_league_packs._club_matches("Real Zaragoza", matchers["la-liga"], alias_map)
        )

        # 2. Isolated directory with CL + GB1 entries in league_membership_index.json
        minimal_configs = [
            {
                "slug": "premier-league",
                "scorers_prefix": "Premier League",
                "linem_up_comp": "premier-league",
                "transfer_clubs": ["Arsenal"],
            },
            {
                "slug": "champions-league",
                "scorers_prefix": "Champions League",
                "linem_up_comp": "champions-league",
                "transfer_clubs": ["Real Madrid"],
            },
        ]
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            (tmp_path / "data").mkdir(parents=True, exist_ok=True)
            (tmp_path / "all_clubs.json").write_text(
                json.dumps(
                    [
                        {"club_id": 1031, "name": "Luton"},
                        {"club_id": 27, "name": "Bayern Munich"},
                        {"club_id": "custom:club:non-numeric", "name": "Ignored Custom Club"},
                    ]
                ),
                encoding="utf-8",
            )
            (tmp_path / "data" / "league_membership_index.json").write_text(
                json.dumps(
                    {
                        "version": 1,
                        "competitions": {
                            "GB1": {"league_name": "Premier League", "club_ids": [1031]},
                            "CL": {"league_name": "UEFA Champions League", "club_ids": [27]},
                        },
                    }
                ),
                encoding="utf-8",
            )
            isolated_matchers = build_league_packs._build_league_club_matchers(
                tmpdir, minimal_configs, {}
            )
            self.assertIn("luton", isolated_matchers["premier-league"])
            self.assertIn("arsenal", isolated_matchers["premier-league"])
            self.assertIn("bayern munich", isolated_matchers["champions-league"])
            self.assertIn("real madrid", isolated_matchers["champions-league"])

            # 3. Clean fallback when CL key is absent or membership index is missing
            (tmp_path / "data" / "league_membership_index.json").unlink()
            fallback_matchers = build_league_packs._build_league_club_matchers(
                tmpdir, minimal_configs, {}
            )
            self.assertIn("arsenal", fallback_matchers["premier-league"])
            self.assertIn("real madrid", fallback_matchers["champions-league"])
            self.assertNotIn("bayern munich", fallback_matchers["champions-league"])

    def test_build_league_membership_index_populates_cl_from_appearances(self):
        import tempfile

        from scripts import build_league_membership_index

        self.assertEqual(
            build_league_membership_index.TARGET_COMPETITIONS.get("CL"),
            "UEFA Champions League",
        )

        with tempfile.TemporaryDirectory() as tmpdir:
            tmp_path = Path(tmpdir)
            dc_dir = tmp_path / "dc"
            salimt_dir = tmp_path / "salimt"
            dc_dir.mkdir(parents=True, exist_ok=True)
            salimt_dir.mkdir(parents=True, exist_ok=True)

            (tmp_path / "all_players.json").write_text(
                json.dumps([{"player_id": 101}, {"player_id": 202}]),
                encoding="utf-8",
            )
            (dc_dir / "clubs.csv").write_text(
                "club_id,domestic_competition_id\n11,GB1\n",
                encoding="utf-8",
            )
            (dc_dir / "appearances.csv").write_text(
                "competition_id,player_id,player_club_id\n"
                "CL,101,27\n"
                "CL,202,418\n"
                "CL,999,5\n"
                "GB1,101,11\n",
                encoding="utf-8",
            )

            index = build_league_membership_index.build_league_membership_index(
                root_dir=tmpdir,
                dc_path=str(dc_dir),
                salimt_path=str(salimt_dir),
            )
            cl_entry = index["competitions"]["CL"]
            self.assertEqual(cl_entry["league_name"], "UEFA Champions League")
            self.assertEqual(cl_entry["club_ids"], [5, 27, 418])
            self.assertEqual(cl_entry["player_ids"], [101, 202])
            self.assertEqual(index["competitions"]["GB1"]["club_ids"], [11])
            self.assertEqual(index["competitions"]["GB1"]["player_ids"], [101])

    def test_resolve_override_daily_puzzle_num_skips_namespaced_league_ids(self):
        from scripts.verify_daily_puzzles import _resolve_override_daily_puzzle_num

        self.assertEqual(
            _resolve_override_daily_puzzle_num(
                {"gameId": "anyone_but", "puzzleId": "league:bundesliga:63", "puzzleNum": 63}
            ),
            (None, True),
        )
        self.assertEqual(
            _resolve_override_daily_puzzle_num(
                {
                    "gameId": "transfer_destination",
                    "puzzleId": "league:bundesliga:10",
                    "puzzleNum": 10,
                }
            ),
            (None, True),
        )
        self.assertEqual(
            _resolve_override_daily_puzzle_num(
                {"gameId": "anyone_but", "puzzleId": "63", "puzzleNum": 63}
            ),
            (63, False),
        )

    def test_zero_effective_override_id_collisions_across_daily_and_league_packs(self):
        import csv
        import sys

        csv.field_size_limit(sys.maxsize)

        daily_csv_to_game = {
            "daily_anyone_but_games.csv": "anyone_but",
            "daily_destination_games.csv": "transfer_destination",
            "daily_linem_up_games.csv": "linem_up",
            "daily_passport_fc_games.csv": "passport_fc",
            "daily_played_with_games.csv": "played_with",
            "daily_player_chain_games.csv": "player_chain",
            "daily_scorers_games.csv": "top_scorers",
            "daily_teammates_games.csv": "teammates",
            "daily_this_and_that_games.csv": "this_and_that",
            "daily_transfer_games.csv": "top_transfers",
        }
        seen_keys: dict[tuple[str, str], str] = {}
        for csv_name, game_id in daily_csv_to_game.items():
            csv_path = REPO_ROOT / csv_name
            if not csv_path.exists():
                continue
            with csv_path.open(newline="", encoding="utf-8") as fh:
                reader = csv.DictReader(fh)
                if "game_day" in (reader.fieldnames or []):
                    for row in reader:
                        day = str(row.get("game_day") or "").strip()
                        if day:
                            seen_keys[(game_id, day)] = csv_name
                else:
                    for idx, _row in enumerate(reader, start=1):
                        seen_keys[(game_id, str(idx))] = csv_name

        collisions = []
        over_limit = []
        for idx_path in sorted(PACKS_ROOT.glob("*/*/index.json")):
            league_slug = idx_path.parent.parent.name
            game_id = idx_path.parent.name
            for chunk_path in sorted(idx_path.parent.glob("c*.json")):
                payload = json.loads(chunk_path.read_text(encoding="utf-8"))
                for pos, entry in enumerate(payload.get("puzzles", [])):
                    pnum = entry.get("puzzle_num")
                    if not (isinstance(pnum, int) and pnum > 0):
                        pnum = pos + 1
                    raw_id = entry.get("id") or pnum
                    effective_id = f"league:{league_slug}:{raw_id}"
                    if len(effective_id) > 120:
                        over_limit.append((effective_id, len(effective_id)))
                    key = (game_id, effective_id)
                    src = str(chunk_path.relative_to(REPO_ROOT))
                    if key in seen_keys:
                        collisions.append((key, seen_keys[key], src))
                    seen_keys[key] = src

        self.assertEqual(
            collisions,
            [],
            f"Found effective override ID collisions across Daily/League packs: {collisions[:5]}",
        )
        self.assertEqual(
            over_limit,
            [],
            f"Found namespaced League Mode puzzleIds exceeding 120 chars: {over_limit[:5]}",
        )

    def test_big5_club_pack_depth_and_cl_el_overlap_guardrails(self):
        """Enforce >=25 puzzles in Big-5 top_transfers/club_connect and <35% CL/EL overlap."""
        big5_slugs = ("premier-league", "la-liga", "bundesliga", "serie-a", "ligue-1")
        for slug in big5_slugs:
            for mode in ("top_transfers", "club_connect"):
                manifest, puzzles = self._load_pack_puzzles(slug, mode)
                self.assertGreaterEqual(
                    manifest["count"],
                    25,
                    f"{slug}/{mode} count ({manifest['count']}) must be >= 25",
                )
                self.assertEqual(len(puzzles), manifest["count"])

        # Zero intra-pack duplicate clubs across all domestic/continental packs
        for cfg in build_content_hubs.LEAGUE_CONFIGS:
            if cfg.get("hub_type") == "international":
                continue
            slug = cfg["slug"]
            for mode, name_key in (("top_transfers", "name"), ("club_connect", "club")):
                _, puzzles = self._load_pack_puzzles(slug, mode)
                ids = [p["id"] for p in puzzles]
                names = [p["data"][name_key] for p in puzzles]
                self.assertEqual(
                    len(ids),
                    len(set(ids)),
                    f"Duplicate puzzle IDs detected in {slug}/{mode}",
                )
                self.assertEqual(
                    len(names),
                    len(set(names)),
                    f"Duplicate club names detected in {slug}/{mode}",
                )

        # CL/EL overlap must remain strictly below 35% in all four core modes
        for mode in ("top_transfers", "club_connect", "top_scorers", "player_chain"):
            _, cl_puzzles = self._load_pack_puzzles("champions-league", mode)
            _, el_puzzles = self._load_pack_puzzles("europa-league", mode)
            if mode == "player_chain":
                cl_keys = {
                    p["data"].get("target_player_id") or p["data"].get("target_player")
                    for p in cl_puzzles
                }
                el_keys = {
                    p["data"].get("target_player_id") or p["data"].get("target_player")
                    for p in el_puzzles
                }
            else:
                cl_keys = {p["id"] for p in cl_puzzles}
                el_keys = {p["id"] for p in el_puzzles}
            overlap = cl_keys & el_keys
            pct_cl = (len(overlap) / len(cl_keys)) * 100.0 if cl_keys else 0.0
            pct_el = (len(overlap) / len(el_keys)) * 100.0 if el_keys else 0.0
            self.assertLess(
                pct_cl,
                35.0,
                f"CL/EL overlap in {mode} too high: {len(overlap)}/{len(cl_keys)} ({pct_cl:.1f}% of CL)",
            )
            self.assertLess(
                pct_el,
                35.0,
                f"CL/EL overlap in {mode} too high: {len(overlap)}/{len(el_keys)} ({pct_el:.1f}% of EL)",
            )

        # Europa League retains >= 25 valid puzzles per club-based mode and excludes CL giants
        el_club_modes = (
            "top_transfers",
            "club_connect",
            "top_scorers",
            "player_chain",
            "passport_fc",
            "this_and_that",
            "teammates",
            "transfer_destination",
            "played_with",
            "anyone_but",
            "more_or_less",
        )
        for mode in el_club_modes:
            manifest, _ = self._load_pack_puzzles("europa-league", mode)
            self.assertGreaterEqual(
                manifest["count"],
                25,
                f"europa-league/{mode} dropped below 25 puzzles ({manifest['count']})",
            )

        cl_giants = {"Barcelona", "Liverpool", "Chelsea", "Arsenal", "AC Milan"}
        for mode, name_key in (("top_transfers", "name"), ("club_connect", "club")):
            _, el_puzzles = self._load_pack_puzzles("europa-league", mode)
            el_names = {p["data"][name_key] for p in el_puzzles}
            self.assertEqual(
                el_names & cl_giants,
                set(),
                f"CL giants leaked into europa-league/{mode}: {sorted(el_names & cl_giants)}",
            )

        # Supplemental Big-5 dataset must only reference canonical primary club names in all_clubs.json
        all_clubs_primary = {
            str(c.get("name") or "").strip()
            for c in json.loads((REPO_ROOT / "all_clubs.json").read_text(encoding="utf-8"))
            if isinstance(c, dict) and str(c.get("name") or "").strip()
        }
        supp_payload = json.loads(
            (REPO_ROOT / "data" / "big5_supplemental_club_transfers.json").read_text(
                encoding="utf-8"
            )
        )
        uncatalogued: list[str] = []
        for club_entry in supp_payload.get("clubs", []):
            cname = str(club_entry.get("club_name") or "").strip()
            if cname not in all_clubs_primary:
                uncatalogued.append(f"club_name={cname!r}")
            for tr in club_entry.get("transfers", []):
                fc = str(tr.get("from_club_name") or "").strip()
                if fc and fc not in all_clubs_primary:
                    uncatalogued.append(f"{cname}/{tr.get('player_name')}:from_club_name={fc!r}")
        self.assertEqual(
            uncatalogued,
            [],
            f"Supplemental Big-5 dataset contains non-canonical/uncatalogued clubs: {uncatalogued[:10]}",
        )

    def test_el_primary_tier_filter_and_supplemental_big5_ingestion(self):
        """Unit test EL season-share filtering and Big-5 supplemental transfer deduplication."""
        import tempfile

        with tempfile.TemporaryDirectory(prefix="test_el_and_sup_") as tmpdir:
            tmp = Path(tmpdir)
            (tmp / "data").mkdir(parents=True, exist_ok=True)
            (tmp / "all_clubs.json").write_text(
                json.dumps(
                    [
                        {"club_id": 131, "name": "Barcelona"},
                        {"club_id": 1050, "name": "Villarreal"},
                        {"club_id": 415, "name": "Toulouse"},
                    ]
                ),
                encoding="utf-8",
            )
            (tmp / "data" / "league_membership_index.json").write_text(
                json.dumps(
                    {
                        "version": 1,
                        "competitions": {
                            "CL": {
                                "club_ids": [131, 1050],
                                "club_season_counts": {"131": 14, "1050": 2},
                            },
                            "EL": {
                                "club_ids": [131, 1050],
                                "club_season_counts": {"131": 2, "1050": 7},
                            },
                            "FR1": {"club_ids": [415]},
                        },
                    }
                ),
                encoding="utf-8",
            )
            excluded: set[str] = set()
            mem = build_league_packs._load_membership_index_clubs(
                str(tmp), el_excluded_out=excluded
            )
            self.assertIn("Villarreal", mem["europa-league"])
            self.assertNotIn("Barcelona", mem["europa-league"])
            self.assertIn("Barcelona", excluded)
            self.assertIn("Toulouse", mem["ligue-1"])


class TestBuildPerformanceRegressions(unittest.TestCase):
    def test_fetch_daily_aliases_main_module_during_script_execution(self):
        import subprocess
        import sys

        probe = (
            "import argparse, runpy, sys\n"
            "seen = {}\n"
            "def _stop(self, *a, **kw):\n"
            "    seen['aliased'] = sys.modules.get('fetch_daily') is sys.modules.get('__main__')\n"
            "    raise SystemExit(0)\n"
            "argparse.ArgumentParser.parse_args = _stop\n"
            "sys.argv = ['fetch_daily.py']\n"
            "try:\n"
            "    runpy.run_path('fetch_daily.py', run_name='__main__')\n"
            "except SystemExit:\n"
            "    pass\n"
            "assert seen.get('aliased') is True, f'Expected fetch_daily alias, got {seen}'\n"
        )
        proc = subprocess.run(
            [sys.executable, "-c", probe],
            cwd=str(REPO_ROOT),
            capture_output=True,
            text=True,
        )
        self.assertEqual(
            proc.returncode,
            0,
            f"fetch_daily __main__ alias check failed:\nSTDOUT: {proc.stdout}\nSTDERR: {proc.stderr}",
        )

    def test_shared_player_chain_puzzles_compacted_once_across_leagues(self):
        import copy
        from unittest import mock

        import fetch_daily

        shared_data = {
            "target_player": "Thierry Henry",
            "target_player_id": 3207,
            "target_nationality": "France",
            "target_position": "Forward",
            "total_steps": 1,
            "steps": [
                {
                    "step_number": 1,
                    "new_constraint": "Arsenal",
                    "club": "Arsenal",
                    "active_constraints": ["Arsenal"],
                    "active_clubs": ["Arsenal"],
                    "valid_players": ["Thierry Henry", "Dennis Bergkamp"],
                    "valid_player_ids": [3207, 3187],
                }
            ],
        }
        league_a = [{"id": "thierry-henry-1", "puzzle_num": 1, "data": shared_data}]
        league_b = [{"id": "thierry-henry-1", "puzzle_num": 1, "data": shared_data}]
        league_c = [{"id": "thierry-henry-1", "puzzle_num": 1, "data": copy.deepcopy(shared_data)}]

        pools_by_id: dict[str, tuple[str, bytes]] = {}
        name_pools_by_id: dict[str, tuple[str, bytes]] = {}
        compact_step_cache: dict = {}

        with mock.patch.object(
            fetch_daily,
            "build_compact_player_chain_step",
            wraps=fetch_daily.build_compact_player_chain_step,
        ) as spy:
            out_a, used_a, pp_a = build_league_packs._externalize_player_chain_puzzles(
                league_a,
                pools_by_id,
                name_pools_by_id=name_pools_by_id,
                compact_step_cache=compact_step_cache,
            )
            out_b, used_b, pp_b = build_league_packs._externalize_player_chain_puzzles(
                league_b,
                pools_by_id,
                name_pools_by_id=name_pools_by_id,
                compact_step_cache=compact_step_cache,
            )
            out_c, used_c, pp_c = build_league_packs._externalize_player_chain_puzzles(
                league_c,
                pools_by_id,
                name_pools_by_id=name_pools_by_id,
                compact_step_cache=compact_step_cache,
            )

        self.assertEqual(spy.call_count, 1)
        self.assertEqual(used_a, used_b)
        self.assertEqual(used_a, used_c)
        self.assertEqual(pp_a, pp_b)
        self.assertEqual(pp_a, pp_c)
        self.assertEqual(
            out_a[0]["data"]["steps"][0]["valid_players_pool"],
            out_b[0]["data"]["steps"][0]["valid_players_pool"],
        )
        self.assertEqual(
            out_a[0]["data"]["steps"][0]["valid_players_pool"],
            out_c[0]["data"]["steps"][0]["valid_players_pool"],
        )
        self.assertEqual(len(pools_by_id), 1)
        self.assertEqual(len(name_pools_by_id), 1)

    def test_load_player_chain_packs_defers_json_loads_for_unselected_days(self):
        import tempfile
        from unittest import mock

        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "daily_player_chain_games.csv"
            fieldnames = [
                "game_day",
                "step_number",
                "target_player",
                "target_player_id",
                "target_nationality",
                "target_position",
                "total_steps",
                "new_constraint",
                "club",
                "active_constraints",
                "active_clubs",
                "valid_players",
                "valid_player_ids",
            ]
            with csv_path.open("w", newline="", encoding="utf-8") as fh:
                writer = csv.DictWriter(fh, fieldnames=fieldnames)
                writer.writeheader()
                for day in range(1, 5):
                    writer.writerow(
                        {
                            "game_day": day,
                            "step_number": 1,
                            "target_player": f"Player {day}",
                            "target_player_id": 1000 + day,
                            "target_nationality": "England",
                            "target_position": "Forward",
                            "total_steps": 1,
                            "new_constraint": "Arsenal",
                            "club": "Arsenal",
                            "active_constraints": '["Arsenal"]',
                            "active_clubs": '["Arsenal"]',
                            "valid_players": f'["Player {day}"]',
                            "valid_player_ids": f"[{1000 + day}]",
                        }
                    )

            league_configs = [
                {
                    "slug": "premier-league",
                    "hub_type": "domestic",
                    "transfer_clubs": ["Arsenal"],
                }
            ]
            with mock.patch.object(
                build_league_packs.json, "loads", wraps=build_league_packs.json.loads
            ) as spy:
                packs = build_league_packs._load_player_chain_packs(
                    tmpdir,
                    league_configs,
                    alias_map={},
                    league_matchers={"premier-league": {"arsenal"}},
                    max_per_league=1,
                )

            self.assertEqual(len(packs["premier-league"]), 1)
            self.assertEqual(packs["premier-league"][0]["data"]["target_player"], "Player 1")
            # 1 selected day x 1 step x 4 JSON columns = 4 calls (not 16 for all 4 days)
            self.assertEqual(spy.call_count, 4)

    def test_league_mode_override_ledger_replay_is_byte_identical(self):
        """In-place League Mode patching + ledger recording produces byte-identical chunk, pool, and manifest files as a full build_all_league_pack_files rebuild."""
        import shutil
        import tempfile

        from scripts import verify_daily_puzzles as vdp

        with tempfile.TemporaryDirectory(prefix="test_league_replay_") as tmpdir:
            packs_root = Path(tmpdir) / "games" / "league-packs"
            pools_root = Path(tmpdir) / "games" / "pools"
            ledger_path = Path(tmpdir) / "approved_override_ledger.json"

            for gid in ("player_chain", "club_connect", "top_transfers"):
                shutil.copytree(
                    PACKS_ROOT / "premier-league" / gid,
                    packs_root / "premier-league" / gid,
                )
            shutil.copytree(PACKS_ROOT / "_pools", packs_root / "_pools")
            shutil.copytree(REPO_ROOT / "games" / "pools", pools_root)

            overrides = [
                {
                    "rowIndex": 201,
                    "gameId": "player_chain",
                    "puzzleId": "league:premier-league:gylfi-sigurdsson-1",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "step_number": 2,
                },
                {
                    "rowIndex": 202,
                    "gameId": "club_connect",
                    "puzzleId": "league:premier-league:liverpool",
                    "player_name": "Bayern Munich",
                },
                {
                    "rowIndex": 203,
                    "gameId": "top_transfers",
                    "puzzleId": "league:premier-league:liverpool",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "from_club": "Real Madrid",
                    "to_club": "Liverpool",
                    "fee_amount": 99000000,
                    "year": "2024",
                },
            ]
            for item in overrides:
                ok, msg = vdp.apply_approved_override_to_league_pack(
                    item,
                    ledger_path=str(ledger_path),
                    league_packs_root=str(packs_root),
                    name_pools_dir=str(pools_root),
                )
                self.assertTrue(ok, f"In-place apply failed for {item['gameId']}: {msg}")

            rebuilt_name_pools: dict[str, tuple[str, bytes]] = {}
            rebuilt_files = build_league_packs.build_all_league_pack_files(
                root_dir=str(REPO_ROOT),
                name_pools_out=rebuilt_name_pools,
                ledger_path=str(ledger_path),
            )

            for gid in ("player_chain", "club_connect", "top_transfers"):
                patched_c0 = (packs_root / "premier-league" / gid / "c0.json").read_bytes()
                patched_idx = (packs_root / "premier-league" / gid / "index.json").read_bytes()
                self.assertEqual(
                    rebuilt_files[f"premier-league/{gid}/c0.json"],
                    patched_c0,
                    f"Rebuilt premier-league/{gid}/c0.json must be byte-identical to in-place patched chunk",
                )
                self.assertEqual(
                    rebuilt_files[f"premier-league/{gid}/index.json"],
                    patched_idx,
                    f"Rebuilt premier-league/{gid}/index.json must be byte-identical to in-place patched manifest",
                )

            # Verify player_chain step-0 shared pool & lazy name pool bytes are also byte-identical
            patched_pc_c0 = json.loads(
                (packs_root / "premier-league" / "player_chain" / "c0.json").read_text(
                    encoding="utf-8"
                )
            )
            pool_id = patched_pc_c0["puzzles"][0]["data"]["steps"][0]["valid_players_pool"]["id"]
            patched_pool_bytes = (packs_root / "_pools" / f"{pool_id}.json").read_bytes()
            self.assertEqual(
                rebuilt_files[f"_pools/{pool_id}.json"],
                patched_pool_bytes,
                f"Rebuilt _pools/{pool_id}.json must be byte-identical to in-place patched pool",
            )
            name_pool_id = json.loads(patched_pool_bytes.decode("utf-8"))["valid_names_pool"]["id"]
            patched_name_pool_bytes = (pools_root / f"{name_pool_id}.json").read_bytes()
            self.assertIn(name_pool_id, rebuilt_name_pools)
            self.assertEqual(
                rebuilt_name_pools[name_pool_id][1],
                patched_name_pool_bytes,
                f"Rebuilt games/pools/{name_pool_id}.json must be byte-identical to in-place patched name pool",
            )

    def test_europa_league_linem_up_dataset_and_pack(self):
        el_dataset_path = REPO_ROOT / "data" / "europa_league_linem_up.json"
        self.assertTrue(el_dataset_path.is_file(), "Missing data/europa_league_linem_up.json")
        el_matches = json.loads(el_dataset_path.read_text(encoding="utf-8"))
        self.assertIsInstance(el_matches, list)
        self.assertGreaterEqual(len(el_matches), 20)
        for match in el_matches:
            self.assertEqual(match.get("competition"), "EL")
            self.assertEqual(match.get("competition_name"), "uefa-europa-league")
            home_lineup = match.get("home_lineup", [])
            away_lineup = match.get("away_lineup", [])
            self.assertEqual(len(home_lineup), 11)
            self.assertEqual(len(away_lineup), 11)
            self.assertEqual(sum(1 for p in home_lineup if p.get("is_hidden")), 3)
            self.assertEqual(sum(1 for p in away_lineup if p.get("is_hidden")), 3)
            self.assertEqual(len(match.get("home_hidden_players", [])), 3)
            self.assertEqual(len(match.get("away_hidden_players", [])), 3)

        pack_dir = PACKS_ROOT / "europa-league" / "linem_up"
        manifest = json.loads((pack_dir / "index.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest.get("league"), "europa-league")
        self.assertEqual(manifest.get("game_id"), "linem_up")
        self.assertGreaterEqual(manifest.get("count", 0), 20)
        puzzles = []
        for idx in range(len(manifest.get("chunks", []))):
            chunk = json.loads((pack_dir / f"c{idx}.json").read_text(encoding="utf-8"))
            puzzles.extend(chunk.get("puzzles", []))
        self.assertEqual(manifest.get("count"), len(puzzles))

        self.assertTrue(
            (REPO_ROOT / "leagues" / "europa-league" / "linem-up" / "index.html").is_file()
        )
        self.assertTrue(
            (REPO_ROOT / "es" / "ligas" / "europa-league" / "once-inicial" / "index.html").is_file()
        )

    def test_single_reference_player_chain_override_unlinks_orphaned_pool_and_matches_builder(self):
        """Replacing a single-reference player_chain pool unlinks the orphaned _pools/pc_*.json so extra == [] against build_all_league_pack_files()."""
        import shutil
        import tempfile

        from scripts import verify_daily_puzzles as vdp

        with tempfile.TemporaryDirectory(prefix="test_league_orphan_pool_") as tmpdir:
            packs_root = Path(tmpdir) / "games" / "league-packs"
            pools_root = Path(tmpdir) / "games" / "pools"
            ledger_path = Path(tmpdir) / "approved_override_ledger.json"

            shutil.copytree(PACKS_ROOT, packs_root)
            shutil.copytree(REPO_ROOT / "games" / "pools", pools_root)

            # Locate a truly single-reference pool in bundesliga/player_chain across all hubs
            pool_ref_counts: dict[str, int] = {}
            for idx_path in sorted(packs_root.glob("*/player_chain/index.json")):
                idx_payload = json.loads(idx_path.read_text(encoding="utf-8"))
                for pid in idx_payload.get("puzzle_pools", []):
                    if pid:
                        pool_ref_counts[pid] = pool_ref_counts.get(pid, 0) + 1

            bundesliga_idx = json.loads(
                (packs_root / "bundesliga" / "player_chain" / "index.json").read_text(
                    encoding="utf-8"
                )
            )
            single_ref_pos = next(
                (
                    i
                    for i, pid in enumerate(bundesliga_idx["puzzle_pools"])
                    if pid and pool_ref_counts.get(pid, 0) == 1
                ),
                None,
            )
            self.assertIsNotNone(
                single_ref_pos, "Expected at least one single-reference pool in bundesliga"
            )
            old_pool_id = bundesliga_idx["puzzle_pools"][single_ref_pos]
            old_pool_path = packs_root / "_pools" / f"{old_pool_id}.json"
            self.assertTrue(old_pool_path.is_file())
            chunk_size = int(bundesliga_idx["chunk_size"])
            chunk_idx = single_ref_pos // chunk_size
            in_chunk_idx = single_ref_pos % chunk_size
            bundesliga_chunk = json.loads(
                (packs_root / "bundesliga" / "player_chain" / f"c{chunk_idx}.json").read_text(
                    encoding="utf-8"
                )
            )
            target_raw_id = bundesliga_chunk["puzzles"][in_chunk_idx]["id"]

            ok, msg = vdp.apply_approved_override_to_league_pack(
                {
                    "rowIndex": 401,
                    "gameId": "player_chain",
                    "puzzleId": f"league:bundesliga:{target_raw_id}",
                    "player_name": "Casemiro",
                    "player_id": "16306",
                    "step_number": 1,
                },
                ledger_path=str(ledger_path),
                league_packs_root=str(packs_root),
                name_pools_dir=str(pools_root),
            )
            self.assertTrue(ok, f"Single-reference player_chain override failed: {msg}")
            self.assertFalse(
                old_pool_path.exists(),
                f"Orphaned single-reference pool {old_pool_path.name} should be unlinked after validation",
            )

            fresh_files = build_league_packs.build_all_league_pack_files(
                root_dir=str(REPO_ROOT),
                ledger_path=str(ledger_path),
            )
            patched_files = {
                p.relative_to(packs_root).as_posix(): p.read_bytes()
                for p in sorted(packs_root.rglob("*.json"))
            }
            missing = sorted(set(fresh_files.keys()) - set(patched_files.keys()))
            extra = sorted(set(patched_files.keys()) - set(fresh_files.keys()))
            mismatched = sorted(
                k
                for k in (set(fresh_files.keys()) & set(patched_files.keys()))
                if patched_files[k] != fresh_files[k]
            )
            self.assertEqual((missing, extra, mismatched), ([], [], []))

    def test_latam_league_packs_and_trilingual_hubs(self):
        expected_modes = (
            "top_transfers",
            "transfer_destination",
            "teammates",
            "more_or_less",
            "club_connect",
            "player_chain",
            "anyone_but",
            "passport_fc",
            "this_and_that",
            "played_with",
        )
        empty_modes = (
            "top_scorers",
            "linem_up",
        )
        self.assertEqual(len(build_content_hubs.LATAM_LEAGUE_CONFIGS), 2)
        for cfg in build_content_hubs.LATAM_LEAGUE_CONFIGS:
            slug = cfg["slug"]
            total_puzzles = 0
            for mode in expected_modes:
                pack_dir = PACKS_ROOT / slug / mode
                manifest_path = pack_dir / "index.json"
                self.assertTrue(manifest_path.is_file(), f"Missing LatAm manifest: {manifest_path}")
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
                self.assertEqual(manifest.get("league"), slug)
                self.assertEqual(manifest.get("game_id"), mode)
                self.assertEqual(manifest.get("name_en"), cfg["name_en"])
                self.assertEqual(manifest.get("name_es"), cfg["name_es"])
                self.assertEqual(manifest.get("name_pt"), cfg["name_pt"])
                self.assertEqual(manifest.get("hub_en"), cfg["en_path"])
                self.assertEqual(manifest.get("hub_es"), cfg["es_path"])
                self.assertEqual(manifest.get("hub_pt"), cfg["pt_path"])
                puzzles = []
                for chunk_idx in range(len(manifest.get("chunks") or [])):
                    chunk_path = pack_dir / f"c{chunk_idx}.json"
                    self.assertTrue(chunk_path.is_file(), f"Missing LatAm chunk: {chunk_path}")
                    chunk = json.loads(chunk_path.read_text(encoding="utf-8"))
                    puzzles.extend(chunk.get("puzzles") or [])
                self.assertEqual(manifest.get("count"), len(puzzles))
                self.assertGreater(len(puzzles), 0, f"Empty LatAm pack: {slug}/{mode}")
                total_puzzles += len(puzzles)
            self.assertGreaterEqual(total_puzzles, 100, f"Unexpectedly low puzzle count for {slug}")
            for empty_mode in empty_modes:
                self.assertFalse(
                    (PACKS_ROOT / slug / empty_mode).exists(),
                    f"Empty mode {slug}/{empty_mode} must not emit a pack directory",
                )

            for lang_code, path_key, game_prefix in (
                ("en", "en_path", "/games/"),
                ("es", "es_path", "/es/games/"),
                ("pt", "pt_path", "/pt/games/"),
            ):
                hub_file = REPO_ROOT / cfg[path_key].lstrip("/") / "index.html"
                self.assertTrue(hub_file.is_file(), f"Missing LatAm hub HTML: {hub_file}")
                html_text = hub_file.read_text(encoding="utf-8")
                self.assertIn('id="fa-league-hub-progress"', html_text, f"{hub_file}")
                self.assertIn('id="fa-league-hub-mode-toggle"', html_text, f"{hub_file}")
                self.assertIn("footy-league-hub.min.js", html_text, f"{hub_file}")
                self.assertIn("footy-league-hub.min.css", html_text, f"{hub_file}")
                from scripts import build_league_mode_pages

                for mode in expected_modes:
                    promoted_href = build_league_mode_pages.get_promoted_league_mode_href(
                        slug, mode, is_es=(lang_code == "es"), lang=lang_code
                    )
                    expected_href = (
                        f'href="{promoted_href}"'
                        if promoted_href
                        else f'href="{game_prefix}{mode}.html?league={slug}"'
                    )
                    self.assertIn(expected_href, html_text, f"{hub_file} missing {expected_href}")
                    self.assertIn(
                        f'data-league-slug="{slug}" data-game-id="{mode}"',
                        html_text,
                        f"{hub_file} missing pack card for {mode}",
                    )
                for empty_mode in empty_modes:
                    self.assertNotIn(
                        f'data-league-slug="{slug}" data-game-id="{empty_mode}"',
                        html_text,
                        f"{hub_file} must not render card for empty mode {empty_mode}",
                    )

    def test_this_and_that_pack_loader_prefers_csv_pt_overrides_and_falls_back(self):
        import csv
        import tempfile

        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "daily_this_and_that_games.csv"
            fieldnames = [
                "game_day",
                "category",
                "statement_a",
                "statement_b",
                "statement_a_es",
                "statement_b_es",
                "statement_a_pt",
                "statement_b_pt",
                "answer_names",
                "answer_details",
                "valid_player_ids",
            ]
            with csv_path.open("w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=fieldnames)
                writer.writeheader()
                writer.writerow(
                    {
                        "game_day": "1",
                        "category": "club_club",
                        "statement_a": "Played for Arsenal",
                        "statement_b": "Played for Chelsea",
                        "statement_a_es": "Jugó en el Arsenal",
                        "statement_b_es": "Jugó en el Chelsea",
                        "statement_a_pt": "Atuou pelo Arsenal (override)",
                        "statement_b_pt": "",
                        "answer_names": json.dumps(["Ashley Cole"]),
                        "answer_details": json.dumps([{"name": "Ashley Cole"}]),
                        "valid_player_ids": json.dumps([]),
                    }
                )
            cfg = [
                {
                    "slug": "premier-league",
                    "hub_type": "domestic",
                    "transfer_clubs": ["Arsenal", "Chelsea"],
                }
            ]
            alias_map: dict[str, str] = {}
            matcher = build_league_packs._build_club_matcher(["Arsenal", "Chelsea"], alias_map)
            packs = build_league_packs._load_this_and_that_packs(
                tmpdir,
                cfg,
                alias_map,
                {"premier-league": matcher},
                max_per_league=10,
            )
            self.assertEqual(len(packs["premier-league"]), 1)
            data = packs["premier-league"][0]["data"]
            self.assertEqual(data["statement_a_pt"], "Atuou pelo Arsenal (override)")
            self.assertEqual(data["statement_b_pt"], "Jogou pelo Chelsea")

    def test_anyone_but_pack_loader_emits_localized_labels_and_prefers_csv_overrides(self):
        import csv
        import tempfile

        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = Path(tmpdir) / "daily_anyone_but_games.csv"
            fieldnames = [
                "game_day",
                "excluded_player",
                "excluded_player_id",
                "total_tables",
                "table_number",
                "table_label",
                "table_label_es",
                "table_label_pt",
                "answers",
                "answer_player_ids",
            ]
            with csv_path.open("w", encoding="utf-8", newline="") as f:
                writer = csv.DictWriter(f, fieldnames=fieldnames)
                writer.writeheader()
                writer.writerow(
                    {
                        "game_day": "1",
                        "excluded_player": "Thierry Henry",
                        "excluded_player_id": "3207",
                        "total_tables": "2",
                        "table_number": "1",
                        "table_label": "Played for BOTH Arsenal & Chelsea",
                        "table_label_es": "Override ES Arsenal & Chelsea",
                        "table_label_pt": "",
                        "answers": json.dumps(["Ashley Cole"]),
                        "answer_player_ids": json.dumps([3182]),
                    }
                )
                writer.writerow(
                    {
                        "game_day": "1",
                        "excluded_player": "Thierry Henry",
                        "excluded_player_id": "3207",
                        "total_tables": "2",
                        "table_number": "2",
                        "table_label": "French who played for Arsenal",
                        "table_label_es": "",
                        "table_label_pt": "",
                        "answers": json.dumps(["Robert Pires"]),
                        "answer_player_ids": json.dumps([3185]),
                    }
                )
            cfg = [
                {
                    "slug": "premier-league",
                    "hub_type": "domestic",
                    "transfer_clubs": ["Arsenal", "Chelsea"],
                }
            ]
            alias_map: dict[str, str] = {}
            matcher = build_league_packs._build_club_matcher(["Arsenal", "Chelsea"], alias_map)
            packs = build_league_packs._load_anyone_but_packs(
                tmpdir,
                cfg,
                alias_map,
                {"premier-league": matcher},
                max_per_league=10,
            )
            self.assertEqual(len(packs["premier-league"]), 1)
            tables = packs["premier-league"][0]["data"]["tables"]
            self.assertEqual(len(tables), 2)
            self.assertEqual(tables[0]["label"], "Played for BOTH Arsenal & Chelsea")
            self.assertEqual(tables[0]["label_es"], "Override ES Arsenal & Chelsea")
            self.assertEqual(tables[0]["label_pt"], "Jogou tanto por Arsenal quanto por Chelsea")
            self.assertEqual(tables[1]["label_es"], "Francés que jugó en Arsenal")
            self.assertEqual(tables[1]["label_pt"], "Francês que jogou por Arsenal")

    def test_build_league_mode_pages_supports_pt_statements(self):
        from scripts import build_league_mode_pages

        _, _, rows_pt = build_league_mode_pages._build_mode_record_table(
            str(REPO_ROOT),
            "premier-league",
            "this_and_that",
            {},
            lang="pt",
        )
        self.assertGreater(len(rows_pt), 0)
        first_a, first_b, _, _ = rows_pt[0]
        self.assertFalse(
            first_a.startswith("Played for "), f"Expected PT statement_a, got {first_a!r}"
        )
        self.assertFalse(
            first_b.startswith("Played for "), f"Expected PT statement_b, got {first_b!r}"
        )

        _, factoids_pt = build_league_mode_pages._build_verified_factoids(
            str(REPO_ROOT),
            "premier-league",
            "this_and_that",
            {},
            is_es=False,
            lang="pt",
        )
        self.assertGreater(len(factoids_pt), 0)
        self.assertTrue(
            any("Jogou pelo " in f or "Representou " in f or "Venceu " in f for f in factoids_pt),
            f"Expected PT statement criteria in factoids: {factoids_pt}",
        )

    def test_migrate_canonical_clubs_refreshes_es_and_pt_pack_fields(self):
        import tempfile

        from scripts import migrate_canonical_clubs

        with tempfile.TemporaryDirectory() as tmpdir:
            ab_dir = Path(tmpdir) / "games" / "league-packs" / "premier-league" / "anyone_but"
            tt_dir = Path(tmpdir) / "games" / "league-packs" / "premier-league" / "this_and_that"
            ab_dir.mkdir(parents=True)
            tt_dir.mkdir(parents=True)

            ab_file = ab_dir / "c0.json"
            ab_file.write_text(
                json.dumps(
                    {
                        "puzzles": [
                            {
                                "id": "ab-1",
                                "puzzle_num": 1,
                                "data": {
                                    "tables": [
                                        {
                                            "label": "Played for BOTH Man Utd & Arsenal",
                                            "label_es": "Jugó tanto en Man Utd como en Arsenal",
                                            "label_pt": "Jogou tanto por Man Utd quanto por Arsenal",
                                            "answers": ["Robin van Persie"],
                                        }
                                    ]
                                },
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )
            tt_file = tt_dir / "c0.json"
            tt_file.write_text(
                json.dumps(
                    {
                        "puzzles": [
                            {
                                "id": "tt-1",
                                "puzzle_num": 1,
                                "data": {
                                    "statement_a": "Played for Man Utd",
                                    "statement_b": "Played for Arsenal",
                                    "statement_a_es": "Jugó en el Man Utd",
                                    "statement_b_es": "Jugó en el Arsenal",
                                    "statement_a_pt": "Jogou pelo Man Utd",
                                    "statement_b_pt": "Jogou pelo Arsenal",
                                },
                            }
                        ]
                    }
                ),
                encoding="utf-8",
            )

            alias_map = {"Man Utd": "Manchester United"}
            norm_alias_map = {"man utd": "Manchester United"}
            replaced: dict[str, set[str]] = {}
            migrate_canonical_clubs.migrate_league_packs(
                tmpdir, set(), alias_map, norm_alias_map, replaced, dry_run=False
            )

            ab_after = json.loads(ab_file.read_text(encoding="utf-8"))
            tbl = ab_after["puzzles"][0]["data"]["tables"][0]
            self.assertEqual(tbl["label"], "Played for BOTH Manchester United & Arsenal")
            self.assertEqual(tbl["label_es"], "Jugó tanto en Manchester United como en Arsenal")
            self.assertEqual(
                tbl["label_pt"], "Jogou tanto por Manchester United quanto por Arsenal"
            )

            tt_after = json.loads(tt_file.read_text(encoding="utf-8"))
            tdata = tt_after["puzzles"][0]["data"]
            self.assertEqual(tdata["statement_a"], "Played for Manchester United")
            self.assertEqual(tdata["statement_a_es"], "Jugó en el Manchester United")
            self.assertEqual(tdata["statement_a_pt"], "Jogou pelo Manchester United")

    def test_top_scorers_unit_labels_world_cup_guard_and_es_pl_quiz_title(self) -> None:
        """Non-World-Cup top-scorer pages use season+club board labels, World Cup keeps tournament units, and ES Premier League keeps Quiz."""
        non_wc_leagues = (
            "premier-league",
            "la-liga",
            "champions-league",
            "europa-league",
            "serie-a",
            "bundesliga",
            "ligue-1",
        )
        for slug in non_wc_leagues:
            manifest = json.loads(
                (PACKS_ROOT / slug / "top_scorers" / "index.json").read_text(encoding="utf-8")
            )
            pack_total = manifest["count"]
            club_boards = pack_total - 14

            en_html = (REPO_ROOT / "leagues" / slug / "top-scorers" / "index.html").read_text(
                encoding="utf-8"
            )
            es_html = (
                REPO_ROOT / "es" / "ligas" / slug / "maximos-goleadores" / "index.html"
            ).read_text(encoding="utf-8")
            pt_html = (REPO_ROOT / "pt" / "ligas" / slug / "artilheiros" / "index.html").read_text(
                encoding="utf-8"
            )

            # Accurate season and club board unit labels across EN, ES, PT
            self.assertIn(f"{pack_total} season and club boards", en_html)
            self.assertIn(f"{pack_total} tablas de temporadas y clubes", es_html)
            self.assertIn(f"{pack_total} tabelas de temporadas e clubes", pt_html)

            # Never mislabel pack_total as seasons/campaigns on any non-World-Cup page
            for bad_en in (
                f"{pack_total} seasons",
                f"{pack_total} consecutive",
                f"{pack_total} verified Transfermarkt seasons",
                f"{pack_total} complete ",
                f"{pack_total} verified ",
            ):
                if bad_en == f"{pack_total} verified ":
                    self.assertNotIn(f"{pack_total} verified Spanish campaigns", en_html)
                    self.assertNotIn(f"{pack_total} verified Bundesliga seasons", en_html)
                    self.assertNotIn(f"{pack_total} verified Ligue 1 seasons", en_html)
                else:
                    self.assertNotIn(bad_en, en_html, f"EN {slug} mislabeled pack_total: {bad_en}")
            for bad_es in (
                f"{pack_total} temporadas",
                f"{pack_total} campañas",
            ):
                self.assertNotIn(bad_es, es_html, f"ES {slug} mislabeled pack_total: {bad_es}")
            self.assertNotIn(
                f"{pack_total} temporadas",
                pt_html,
                f"PT {slug} mislabeled pack_total as temporadas",
            )

            # EN and ES FAQs report 14 verified seasons plus club_boards
            self.assertIn(f"{club_boards} club boards", en_html)
            self.assertIn(f"{club_boards} tablas de clubes", es_html)

            # Meta descriptions stay within 100..160 chars
            for lang_code, page_html in (("en", en_html), ("es", es_html), ("pt", pt_html)):
                desc_m = re.search(r'<meta name="description" content="(.*?)"', page_html, re.S)
                self.assertIsNotNone(desc_m, f"{lang_code} {slug} missing meta description")
                desc_val = html_lib.unescape(desc_m.group(1))
                self.assertGreaterEqual(
                    len(desc_val), 100, f"{lang_code} {slug} description too short: {desc_val}"
                )
                self.assertLessEqual(
                    len(desc_val), 160, f"{lang_code} {slug} description too long: {desc_val}"
                )

        # World Cup top-scorers pages keep tournament/edition units across EN, ES, PT
        wc_en = (REPO_ROOT / "leagues" / "world-cup" / "top-scorers" / "index.html").read_text(
            encoding="utf-8"
        )
        wc_es = (
            REPO_ROOT / "es" / "ligas" / "mundial" / "maximos-goleadores" / "index.html"
        ).read_text(encoding="utf-8")
        wc_pt = (
            REPO_ROOT / "pt" / "ligas" / "copa-do-mundo" / "artilheiros" / "index.html"
        ).read_text(encoding="utf-8")
        self.assertIn("World Cup tournaments", wc_en)
        self.assertNotIn("season and club boards", wc_en)
        self.assertIn("ediciones mundialistas", wc_es)
        self.assertNotIn("tablas de temporadas y clubes", wc_es)
        self.assertIn("torneios da Copa do Mundo", wc_pt)
        self.assertNotIn("tabelas de temporadas e clubes", wc_pt)

        # Spanish Premier League top-scorers restores Quiz within 60 chars
        es_pl = (
            REPO_ROOT / "es" / "ligas" / "premier-league" / "maximos-goleadores" / "index.html"
        ).read_text(encoding="utf-8")
        pl_title_m = re.search(r"<title>(.*?)</title>", es_pl, re.S)
        self.assertIsNotNone(pl_title_m)
        pl_title = pl_title_m.group(1).strip()
        self.assertEqual(pl_title, "Quiz Máximos Goleadores Premier League | Playmaker")
        self.assertLessEqual(len(pl_title), 60)


if __name__ == "__main__":
    unittest.main()

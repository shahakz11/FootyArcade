"""Tests for static JSON league packs and bilingual league hub links."""

from __future__ import annotations

import html as html_lib
import json
import re
import unittest
from pathlib import Path

from scripts import build_content_hubs, build_league_packs

REPO_ROOT = Path(__file__).resolve().parent.parent
PACKS_ROOT = REPO_ROOT / "games" / "league-packs"


class TestLeagueModePacksAndHubs(unittest.TestCase):
    def test_all_74_league_packs_exist_and_contain_verified_league_puzzles(self):
        configs = build_content_hubs.LEAGUE_CONFIGS
        self.assertEqual(len(configs), 7)

        champ_set = set(build_league_packs.WORLD_CUP_CHAMPION_NATIONS)
        pack_count = 0

        for cfg in configs:
            slug = cfg["slug"]
            is_intl = cfg.get("hub_type") == "international"
            modes = (
                build_league_packs.INTERNATIONAL_MODES
                if is_intl
                else build_league_packs.DOMESTIC_MODES
            )
            self.assertEqual(len(modes), 8 if is_intl else 11)

            for mode in modes:
                pack_path = PACKS_ROOT / slug / f"{mode}.json"
                self.assertTrue(pack_path.is_file(), f"Missing league pack: {pack_path}")
                pack_count += 1

                pack = json.loads(pack_path.read_text(encoding="utf-8"))
                self.assertEqual(pack.get("league"), slug)
                self.assertEqual(pack.get("game_id"), mode)
                self.assertEqual(pack.get("name_en"), cfg["name_en"])
                self.assertEqual(pack.get("name_es"), cfg["name_es"])
                self.assertEqual(pack.get("hub_en"), cfg["en_path"])
                self.assertEqual(pack.get("hub_es"), cfg["es_path"])

                puzzles = pack.get("puzzles")
                self.assertIsInstance(puzzles, list)
                self.assertGreater(len(puzzles), 0, f"Empty league pack: {pack_path}")
                self.assertEqual(pack.get("count"), len(puzzles))

                # Spot-check domain filtering invariants on every puzzle in the pack
                if mode == "top_scorers":
                    prefix = cfg["scorers_prefix"]
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(
                            data["name"].startswith(prefix + " "),
                            f"{slug}/top_scorers contains non-matching target: {data['name']}",
                        )
                        self.assertGreater(len(data.get("scorers", [])), 0)
                elif mode == "linem_up":
                    comp = cfg["linem_up_comp"]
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
                            "Leipzig",
                            club_names,
                            f"bundesliga/top_transfers missing Leipzig: {sorted(club_names)}",
                        )
                elif mode == "club_connect":
                    self.assertFalse(is_intl)
                    self.assertGreaterEqual(len(puzzles), 9)
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(data.get("club"))
                        self.assertGreater(len(data.get("players", [])), 0)
                elif mode == "this_and_that":
                    for entry in puzzles:
                        data = entry["data"]
                        if is_intl:
                            self.assertEqual(data.get("category"), "club_nation")
                        self.assertGreater(len(data.get("answer_names", [])), 0)
                elif mode == "passport_fc":
                    prev_champ_hits = None
                    for entry in puzzles:
                        data = entry["data"]
                        steps = data.get("steps", [])
                        self.assertGreater(len(steps), 0)
                        if is_intl:
                            champ_hits = sum(1 for s in steps if s.get("nationality") in champ_set)
                            self.assertGreater(
                                champ_hits,
                                0,
                                f"world-cup/passport_fc contains zero-champion-nation puzzle: {data.get('club')}",
                            )
                            if prev_champ_hits is not None:
                                self.assertLessEqual(
                                    champ_hits,
                                    prev_champ_hits,
                                    "world-cup/passport_fc must be ordered by descending champion-nation count",
                                )
                            prev_champ_hits = champ_hits
                elif mode == "player_chain":
                    self.assertLessEqual(
                        len(puzzles),
                        build_league_packs.MAX_PLAYER_CHAIN_PUZZLES_PER_LEAGUE,
                    )
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(data.get("target_player"))
                        self.assertGreater(len(data.get("steps", [])), 0)
                        if is_intl:
                            self.assertIn(data.get("target_nationality"), champ_set)
                elif mode == "played_with":
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(data.get("mystery_player"))
                        self.assertGreater(len(data.get("steps", [])), 0)
                        if is_intl:
                            self.assertIn(data.get("mystery_nationality"), champ_set)
                elif mode == "anyone_but":
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertTrue(data.get("excluded_player"))
                        self.assertGreater(len(data.get("tables", [])), 0)
                elif mode == "transfer_destination" and is_intl:
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertIn(
                            data.get("nationality"),
                            champ_set,
                            f"world-cup/transfer_destination has non-champion nation: {data.get('nationality')}",
                        )
                elif mode == "teammates" and is_intl:
                    for entry in puzzles:
                        data = entry["data"]
                        self.assertIn(
                            data["main_player"].get("nationality"),
                            champ_set,
                            f"world-cup/teammates has non-champion nation: {data['main_player'].get('nationality')}",
                        )

        self.assertEqual(pack_count, 74)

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
                linem_pack = json.loads(
                    (PACKS_ROOT / slug / "linem_up.json").read_text(encoding="utf-8")
                )
                linem_match_ids = {str(p["match_id"]) for p in linem_pack["puzzles"]}

            for lang, rel_dir, game_prefix in (
                ("en", cfg["en_path"].lstrip("/"), "/games/"),
                ("es", cfg["es_path"].lstrip("/"), "/es/games/"),
            ):
                hub_path = REPO_ROOT / rel_dir / "index.html"
                self.assertTrue(hub_path.is_file(), f"Missing hub page: {hub_path}")
                html = hub_path.read_text(encoding="utf-8")

                # Every challenge card must link to ?league={slug}
                for mode in modes:
                    expected_href = f'href="{game_prefix}{mode}.html?league={slug}"'
                    self.assertIn(
                        expected_href,
                        html,
                        f"{hub_path} ({lang}) missing league-filtered challenge link {expected_href}",
                    )

                # JSON-LD ItemList must match the updated ?league={slug} URLs
                ld_match = re.search(
                    r'<script type="application/ld\+json">(.*?)</script>', html, flags=re.S
                )
                self.assertIsNotNone(ld_match, f"Missing JSON-LD in {hub_path}")
                ld_data = json.loads(ld_match.group(1))
                graph = ld_data.get("@graph", [])
                item_lists = [n for n in graph if n.get("@type") == "ItemList"]
                self.assertEqual(len(item_lists), 1)
                ld_urls = [el["url"] for el in item_lists[0].get("itemListElement", [])]
                self.assertEqual(len(ld_urls), 5)
                for url in ld_urls:
                    self.assertTrue(
                        url.endswith(f"?league={slug}"),
                        f"JSON-LD ItemList URL missing ?league={slug} in {hub_path}: {url}",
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
        self.assertEqual(len(hub_modes), 11)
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
                    "footy-league-mode.min.js",
                    html,
                    f"{rel_path} missing footy-league-mode.min.js script",
                )

    def test_all_74_league_packs_match_fresh_builder_output(self):
        fresh_payloads = build_league_packs.build_all_league_pack_payloads(str(REPO_ROOT))
        self.assertEqual(len(fresh_payloads), 74)

        mismatched = []
        for (slug, game_id), expected_payload in sorted(fresh_payloads.items()):
            pack_path = PACKS_ROOT / slug / f"{game_id}.json"
            self.assertTrue(pack_path.is_file(), f"Missing league pack: {pack_path}")
            committed = json.loads(pack_path.read_text(encoding="utf-8"))
            if committed != expected_payload:
                mismatched.append(f"{slug}/{game_id}.json")

        self.assertEqual(
            mismatched,
            [],
            f"League packs out of sync with scripts/build_league_packs.py: {mismatched}. "
            "Run `python3 scripts/build_league_packs.py` to regenerate.",
        )

    def test_all_74_league_packs_have_zero_player_id_catalog_mismatches(self):
        from scripts.alias_utils import get_canonical_player_resolver, normalize_entity_id

        resolver = get_canonical_player_resolver(str(REPO_ROOT))
        id_name_pairs = (
            ("player_id", "name"),
            ("player_id", "player_name"),
            ("player_id", "target_player"),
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

        pack_files = sorted(PACKS_ROOT.glob("*/*.json"))
        self.assertEqual(len(pack_files), 74)
        for pack_path in pack_files:
            rel_path = str(pack_path.relative_to(REPO_ROOT))
            payload = json.loads(pack_path.read_text(encoding="utf-8"))
            _walk(payload, rel_path, "")

        self.assertEqual(
            mismatches,
            [],
            f"Found {len(mismatches)} player_id->Name mismatches in league packs: {mismatches[:10]}",
        )


if __name__ == "__main__":
    unittest.main()

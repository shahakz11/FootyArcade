"""Unit tests for deterministic build-time rarity scores in fetch_daily.py."""

import os
import re
import unittest

import fetch_daily

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class TestDeterministicRarityBuild(unittest.TestCase):
    def test_market_value_and_pool_size_monotonicity(self):
        mv_map = {
            "superstar": 150_000_000,
            "regular": 10_000_000,
            "obscure": 100_000,
            "unpriced legend": 0,
        }
        w_super = fetch_daily.compute_player_rarity_weight("Superstar", 20, mv_map=mv_map)
        w_reg = fetch_daily.compute_player_rarity_weight("Regular", 20, mv_map=mv_map)
        w_obs = fetch_daily.compute_player_rarity_weight("Obscure", 20, mv_map=mv_map)
        w_unpriced = fetch_daily.compute_player_rarity_weight("Unpriced Legend", 20, mv_map=mv_map)
        w_missing = fetch_daily.compute_player_rarity_weight("Not In Catalog", 20, mv_map=mv_map)

        # Deterministic across repeated calls
        self.assertEqual(
            w_super, fetch_daily.compute_player_rarity_weight("Superstar", 20, mv_map=mv_map)
        )
        # All weights strictly in [1, 99]
        for w in (w_super, w_reg, w_obs, w_unpriced, w_missing):
            self.assertGreaterEqual(w, 1)
            self.assertLessEqual(w, 99)

        # Monotonic: superstar > regular > obscure
        self.assertGreater(w_super, w_reg)
        self.assertGreater(w_reg, w_obs)

        # MarketValue == 0 (or missing) ALWAYS gets neutral fallback weight 50 (never rarest bucket)
        self.assertEqual(w_unpriced, 50)
        self.assertEqual(w_missing, 50)
        self.assertGreater(w_unpriced, w_obs)

        # Larger pool size makes the same non-zero player at least as rare (lower or equal weight)
        w_small_pool = fetch_daily.compute_player_rarity_weight("Obscure", 2, mv_map=mv_map)
        w_large_pool = fetch_daily.compute_player_rarity_weight("Obscure", 400, mv_map=mv_map)
        self.assertLessEqual(w_large_pool, w_small_pool)

    def test_encode_rarity_weights_length_and_digits(self):
        mv_map = {"a": 100_000_000, "b": 0, "c": 100_000}
        encoded = fetch_daily.encode_rarity_weights(["A", "B", "C"], pool_size=30, mv_map=mv_map)
        self.assertEqual(len(encoded), 3)
        self.assertRegex(encoded, r"^[0-9]{3}$")
        self.assertEqual(int(encoded[1]), fetch_daily.NEUTRAL_RARITY_BUCKET_IDX)

    def test_all_four_open_answer_loaders_emit_valid_rarity_payloads(self):
        # 1. Player Chain
        pc_data, _ = fetch_daily.load_player_chain(1)
        self.assertIsNotNone(pc_data)
        self.assertEqual(pc_data.get("rarity_buckets"), list(fetch_daily.RARITY_BUCKETS))
        self.assertTrue(pc_data.get("steps"))
        for step in pc_data["steps"]:
            weights = step.get("rarity_weights")
            self.assertIsInstance(weights, str)
            self.assertEqual(len(weights), len(step["valid_players"]))
            if weights:
                self.assertRegex(weights, r"^[0-9]+$")

        # 2. Passport FC
        pf_data, _ = fetch_daily.load_passport_fc(1)
        self.assertIsNotNone(pf_data)
        self.assertEqual(pf_data.get("rarity_buckets"), list(fetch_daily.RARITY_BUCKETS))
        self.assertTrue(pf_data.get("steps"))
        for step in pf_data["steps"]:
            weights = step.get("rarity_weights")
            self.assertIsInstance(weights, str)
            self.assertEqual(len(weights), len(step["valid_players"]))
            if weights:
                self.assertRegex(weights, r"^[0-9]+$")

        # 3. Anyone But
        ab_data, _ = fetch_daily.load_anyone_but(1)
        self.assertIsNotNone(ab_data)
        self.assertEqual(ab_data.get("rarity_buckets"), list(fetch_daily.RARITY_BUCKETS))
        self.assertTrue(ab_data.get("tables"))
        for tbl in ab_data["tables"]:
            weights = tbl.get("rarity_weights")
            self.assertIsInstance(weights, str)
            self.assertEqual(len(weights), len(tbl["answers"]))
            if weights:
                self.assertRegex(weights, r"^[0-9]+$")

        # 4. This & That
        tat_data, _ = fetch_daily.load_this_and_that(1)
        self.assertIsNotNone(tat_data)
        self.assertEqual(tat_data.get("rarity_buckets"), list(fetch_daily.RARITY_BUCKETS))
        weights = tat_data.get("rarity_weights")
        self.assertIsInstance(weights, str)
        self.assertEqual(len(weights), len(tat_data["answer_names"]))
        if weights:
            self.assertRegex(weights, r"^[0-9]+$")

    def test_i18n_has_all_rarity_keys_in_en_and_es_and_spanish_localization_preserves_payload(self):
        i18n_path = os.path.join(ROOT_DIR, "games", "footy-i18n.js")
        with open(i18n_path, encoding="utf-8") as f:
            i18n_js = f.read()

        required_keys = (
            "rarity_score",
            "rarity_rarest_pick",
            "rarity_tooltip",
            "rarity_tooltip_live",
            "rarity_status_live",
            "rarity_status_live_generic",
            "rarity_status_estimated",
            "rarity_est",
            "rarity_badge_pick_live_sr",
            "rarity_badge_popular_live_sr",
            "rarity_badge_rarest_live_sr",
            "rarity_share_line",
            "rarity_tier_unicorn",
            "rarity_tier_deep_cut",
            "rarity_tier_cult_hero",
            "rarity_tier_crowd_fav",
            "rarity_tier_household",
        )
        for key in required_keys:
            matches = re.findall(rf"\b{key}\s*:", i18n_js)
            self.assertGreaterEqual(
                len(matches),
                2,
                f"Expected both EN and ES translations for '{key}' in games/footy-i18n.js",
            )

        # Verify render_game_html_for_locale(..., "es", ...) preserves embedded rarity payload keys intact
        sample_html = (
            '<html lang="en"><head><title>Passport FC</title>'
            '<link rel="canonical" href="https://playmaker.best/games/passport_fc.html">'
            "</head><body><script>"
            'const DAILY_PASSPORT_GAME = {"club":"Valencia","rarity_buckets":[5,10,15,25,35,50,65,75,85,95],'
            '"steps":[{"valid_players":["Miguel"],"rarity_weights":"5"}]};'
            "</script></body></html>"
        )
        game_cfg = {"id": "passport_fc", "title": "Passport FC", "title_es": "Pasaporte FC"}
        es_html = fetch_daily.render_game_html_for_locale(sample_html, game_cfg, "es", 1, False)
        self.assertIn('"rarity_buckets":[5,10,15,25,35,50,65,75,85,95]', es_html)
        self.assertIn('"rarity_weights":"5"', es_html)


if __name__ == "__main__":
    unittest.main()

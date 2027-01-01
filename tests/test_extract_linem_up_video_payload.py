#!/usr/bin/env python3
"""
tests/test_extract_linem_up_video_payload.py
============================================
Comprehensive test suite for the Line'm Up Game Data Extractor Service.
Validates 1-on-1 tactical pairing, player enrichment, hidden puzzle flags,
decision calculations, avatar motion clips, and CLI execution.
"""

import os
import sys
import json
import time
import threading
import unittest
import tempfile
import subprocess

BASE_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts.extract_linem_up_video_payload import (
    LineUpVideoExtractor,
    format_currency_eur,
)


class TestExtractLinemUpVideoPayload(unittest.TestCase):
    def setUp(self):
        self._tmp_portraits_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp_portraits_dir.cleanup)
        self.extractor = LineUpVideoExtractor(
            portraits_dir=self._tmp_portraits_dir.name,
            cache_portraits=False,
        )

    def test_extraction_days_1_through_5(self):
        """Verifies successful payload extraction and schema integrity for Days 1 through 5."""
        for day in range(1, 6):
            payload = self.extractor.extract_payload(game_day=day)

            # Mandatory top-level keys
            for key in [
                "video_id",
                "game_day",
                "game_id",
                "title",
                "subtitle",
                "competition",
                "match_date",
                "stadium",
                "duration_sec",
                "home_club",
                "away_club",
                "rounds",
                "outro_cta",
            ]:
                self.assertIn(key, payload, f"Day {day} missing key: {key}")

            # Verify canonical snake_case keys only (zero camelCase aliases)
            def _collect_camel_keys(obj, prefix=""):
                found = []
                if isinstance(obj, dict):
                    for k, v in obj.items():
                        path = f"{prefix}.{k}" if prefix else k
                        if any(ch.isupper() for ch in k):
                            found.append(path)
                        found.extend(_collect_camel_keys(v, path))
                elif isinstance(obj, list):
                    for idx, item in enumerate(obj):
                        found.extend(_collect_camel_keys(item, f"{prefix}[{idx}]"))
                return found

            self.assertEqual(
                _collect_camel_keys(payload),
                [],
                f"Day {day} payload must contain only snake_case keys",
            )

            self.assertEqual(payload["game_day"], day)
            self.assertTrue(payload["title"], f"Day {day} title must not be empty")
            self.assertGreater(payload["duration_sec"], 20.0, f"Day {day} duration too short")

    def test_exactly_8_rounds_per_match(self):
        """Verifies that every match produces exactly 8 visible rounds with sequential index and timing."""
        for day in range(1, 6):
            payload = self.extractor.extract_payload(game_day=day)
            rounds = payload["rounds"]

            self.assertEqual(
                len(rounds), 8, f"Day {day} must have exactly 8 rounds, got {len(rounds)}"
            )

            prev_end = 0.0
            for idx, r in enumerate(rounds, 1):
                self.assertEqual(r["round_index"], idx, f"Day {day} Round {idx} index mismatch")

                # Timing validation
                start = r["start_sec"]
                decision = r["decision_sec"]
                end = r["end_sec"]

                self.assertGreaterEqual(start, prev_end, f"Day {day} R{idx} start before prev end")
                self.assertGreater(
                    decision, start, f"Day {day} R{idx} decision must be after start"
                )
                self.assertGreater(end, decision, f"Day {day} R{idx} end must be after decision")
                prev_end = end

    def test_format_currency_eur_single_suffix_and_edge_cases(self):
        """Verifies format_currency_eur handles zero, sub-1K, K/M integers, fractionals, and rounding edges without duplicate suffixes."""
        cases = [
            (0, "€0"),
            (-500, "€0"),
            (500, "€500"),
            (999, "€999"),
            (1_000, "€1K"),
            (500_000, "€500K"),
            (750_500, "€750.5K"),
            (750_040, "€750K"),
            (999_949, "€999.9K"),
            (999_950, "€1M"),
            (1_000_000, "€1M"),
            (10_000_000, "€10M"),
            (14_500_000, "€14.5M"),
            (14_040_000, "€14M"),
            (45_500_000, "€45.5M"),
            (120_000_000, "€120M"),
        ]
        for amount, expected in cases:
            with self.subTest(amount=amount):
                result = format_currency_eur(amount)
                self.assertEqual(result, expected)
                self.assertNotIn("MM", result)
                self.assertNotIn("KK", result)

    def test_round_player_data_integrity(self):
        """Verifies that each player in each round has valid names, positions, and CDN image URLs."""
        for day in range(1, 6):
            payload = self.extractor.extract_payload(game_day=day)
            for r in payload["rounds"]:
                idx = r["round_index"]
                p_left = r["player_left"]
                p_right = r["player_right"]

                for side, p in [("left", p_left), ("right", p_right)]:
                    self.assertTrue(p["name"], f"Day {day} R{idx} {side} player name is empty")
                    self.assertTrue(
                        p["position"], f"Day {day} R{idx} {side} player position is empty"
                    )
                    self.assertIn(
                        p["zone"],
                        {"GK", "DEF", "MID", "FWD"},
                        f"Day {day} R{idx} {side} invalid zone",
                    )

                    # Portrait image path check (locally cached under assets/portraits/, Wikimedia Commons, or legacy CDN fallback)
                    img_url = p["image_url"]
                    is_local_portrait = img_url.startswith("assets/portraits/")
                    is_wikimedia = img_url.startswith("http") and (
                        "commons.wikimedia.org" in img_url.lower()
                        or "upload.wikimedia.org" in img_url.lower()
                    )
                    is_tm_cdn = img_url.startswith("http") and "transfermarkt" in img_url.lower()
                    self.assertTrue(
                        is_local_portrait or is_wikimedia or is_tm_cdn,
                        f"Day {day} R{idx} {side} player {p['name']} image URL invalid: {img_url}",
                    )

                    # Market value sanity
                    self.assertGreaterEqual(p["market_value_eur"], 0.0)
                    self.assertGreaterEqual(p["peak_market_value"], 0.0)
                    self.assertTrue(p["formatted_market_value"].startswith("€"))
                    self.assertTrue(p["formatted_peak_market_value"].startswith("€"))
                    self.assertNotIn("MM", p["formatted_market_value"])
                    self.assertNotIn("KK", p["formatted_market_value"])
                    self.assertNotIn("MM", p["formatted_peak_market_value"])
                    self.assertNotIn("KK", p["formatted_peak_market_value"])

    def test_tactical_gk_round_one_pairing(self):
        """Verifies that Round 1 is always the Goalkeeper battle between both clubs."""
        for day in range(1, 6):
            payload = self.extractor.extract_payload(game_day=day)
            r1 = payload["rounds"][0]

            self.assertEqual(r1["position_zone"], "GK")
            self.assertEqual(r1["player_left"]["zone"], "GK")
            self.assertEqual(r1["player_right"]["zone"], "GK")
            self.assertIn("GOALKEEPER", r1["round_label"])

    def test_hidden_starters_excluded_from_video(self):
        """Verifies that hidden starters are 100% excluded from video rounds to avoid spoiling the daily puzzle."""
        for day in range(1, 6):
            payload = self.extractor.extract_payload(game_day=day)
            home_hidden_count = 0
            away_hidden_count = 0

            for r in payload["rounds"]:
                hl = r["player_left"]["is_hidden_starter"]
                hr = r["player_right"]["is_hidden_starter"]

                if hl:
                    home_hidden_count += 1
                if hr:
                    away_hidden_count += 1

            self.assertEqual(
                home_hidden_count,
                0,
                f"Day {day} expected 0 home hidden starters in video, got {home_hidden_count}",
            )
            self.assertEqual(
                away_hidden_count,
                0,
                f"Day {day} expected 0 away hidden starters in video, got {away_hidden_count}",
            )

    def test_decision_and_avatar_motion_assignment(self):
        """Verifies that decision winning side directly matches avatar_clip motion primitive."""
        for day in range(1, 6):
            payload = self.extractor.extract_payload(game_day=day)
            for r in payload["rounds"]:
                idx = r["round_index"]
                decision = r["decision"]
                selected_side = decision["selected_side"]

                self.assertIn(
                    selected_side, ("left", "right"), f"Day {day} R{idx} invalid selected_side"
                )

                clip = r["avatar_clip"]

                if selected_side == "left":
                    self.assertEqual(
                        clip,
                        "avatar_point_left.mp4",
                        f"Day {day} R{idx} Left winner must assign avatar_point_left.mp4",
                    )
                    self.assertEqual(decision["winning_player_name"], r["player_left"]["name"])
                    self.assertEqual(decision["winning_player_id"], r["player_left"]["player_id"])
                else:
                    self.assertEqual(
                        clip,
                        "avatar_point_right.mp4",
                        f"Day {day} R{idx} Right winner must assign avatar_point_right.mp4",
                    )
                    self.assertEqual(decision["winning_player_name"], r["player_right"]["name"])
                    self.assertEqual(decision["winning_player_id"], r["player_right"]["player_id"])

                self.assertTrue(decision["criterion"])
                self.assertTrue(decision["stat_margin"])
                self.assertNotIn("MM", decision["stat_margin"])
                self.assertNotIn("KK", decision["stat_margin"])

    def test_club_crests_exist_on_disk(self):
        """Verifies that home and away club crest files exist on local filesystem."""
        for day in range(1, 6):
            payload = self.extractor.extract_payload(game_day=day)
            home_crest = payload["home_club"]["crest_path"]
            away_crest = payload["away_club"]["crest_path"]

            self.assertTrue(
                os.path.exists(os.path.join(BASE_DIR, home_crest)),
                f"Day {day} Home club crest missing: {home_crest}",
            )
            self.assertTrue(
                os.path.exists(os.path.join(BASE_DIR, away_crest)),
                f"Day {day} Away club crest missing: {away_crest}",
            )

    def test_outro_cta_completeness(self):
        """Verifies that the outro CTA contains necessary conversion prompts."""
        payload = self.extractor.extract_payload(game_day=1)
        cta = payload["outro_cta"]

        self.assertTrue(cta["headline"])
        self.assertTrue(cta["subheadline"])
        self.assertIn("playmaker.best", cta["url"])
        self.assertGreater(cta["duration_sec"], 0.0)

    def test_invalid_game_day_error_handling(self):
        """Verifies that invalid game days (<= 0 or out of range) raise a clear ValueError."""
        with self.assertRaises(ValueError):
            self.extractor.extract_payload(game_day=0)

        with self.assertRaises(ValueError):
            self.extractor.extract_payload(game_day=999)

    def test_cli_execution_and_file_output(self):
        """Tests CLI execution using subprocess for default, custom output path, and stdout printing."""
        script_path = os.path.join(BASE_DIR, "scripts", "extract_linem_up_video_payload.py")

        # 1. Test CLI with --day 1 and custom --out
        with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as tmp:
            tmp_path = tmp.name

        try:
            res = subprocess.run(
                [sys.executable, script_path, "--day", "1", "--out", tmp_path],
                capture_output=True,
                text=True,
                cwd=BASE_DIR,
            )
            self.assertEqual(res.returncode, 0, f"CLI execution failed: {res.stderr}")
            self.assertTrue(os.path.exists(tmp_path))

            with open(tmp_path, encoding="utf-8") as f:
                data = json.load(f)
            self.assertEqual(data["game_day"], 1)
            self.assertEqual(len(data["rounds"]), 8)
        finally:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)

        # 2. Test CLI with --print flag (use temp --out so tracked data/video_payloads/ is not mutated)
        with tempfile.NamedTemporaryFile(suffix=".json", delete=False) as tmp_print:
            tmp_print_path = tmp_print.name

        try:
            res_print = subprocess.run(
                [sys.executable, script_path, "--day", "2", "--out", tmp_print_path, "--print"],
                capture_output=True,
                text=True,
                cwd=BASE_DIR,
            )
            self.assertEqual(res_print.returncode, 0)
            data_stdout = json.loads(res_print.stdout)
            self.assertEqual(data_stdout["game_day"], 2)
            self.assertEqual(len(data_stdout["rounds"]), 8)
        finally:
            if os.path.exists(tmp_print_path):
                os.remove(tmp_print_path)

        # 3. Test CLI invalid day error exit
        res_invalid = subprocess.run(
            [sys.executable, script_path, "--day", "999"],
            capture_output=True,
            text=True,
            cwd=BASE_DIR,
        )
        self.assertNotEqual(res_invalid.returncode, 0)
        self.assertIn("not found", res_invalid.stderr.lower())

    def test_portrait_caching_idempotent_and_fallback(self):
        """Verifies portraits download once to disk, reuse cached files without re-fetching, and fall back cleanly on error."""
        fake_jpeg = b"\xff\xd8\xff\xe0" + b"\x00" * 32
        fetch_calls: list[str] = []

        class _FakeResp:
            headers = {"Content-Type": "image/jpeg"}

            def __init__(self, payload: bytes):
                self._payload = payload

            def read(self, _n: int = -1) -> bytes:
                return self._payload

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        def fake_opener(req, timeout=None):
            url = req.full_url if hasattr(req, "full_url") else str(req)
            fetch_calls.append(url)
            if "fail_player" in url:
                raise OSError("Simulated network failure")
            return _FakeResp(fake_jpeg)

        with tempfile.TemporaryDirectory() as tmpdir:
            extractor = LineUpVideoExtractor(
                portraits_dir=tmpdir,
                cache_portraits=True,
                portrait_timeout=1.0,
                url_opener=fake_opener,
            )

            # First fetch downloads and caches locally
            ok_url = "https://img.a.transfermarkt.technology/portrait/header/12345.jpg?lm=1"
            first_result = extractor._cache_player_portrait(12345, ok_url)
            self.assertEqual(first_result, "assets/portraits/tm_12345.jpg")
            self.assertTrue(os.path.isfile(os.path.join(tmpdir, "tm_12345.jpg")))
            self.assertEqual(len(fetch_calls), 1)

            # Second fetch is idempotent and does NOT hit network again
            second_result = extractor._cache_player_portrait(12345, ok_url)
            self.assertEqual(second_result, "assets/portraits/tm_12345.jpg")
            self.assertEqual(len(fetch_calls), 1)

            # Failed download falls back cleanly to original URL without writing a broken file
            fail_url = "https://img.a.transfermarkt.technology/portrait/header/fail_player.jpg"
            fallback_result = extractor._cache_player_portrait(99999, fail_url)
            self.assertEqual(fallback_result, fail_url)
            self.assertFalse(os.path.exists(os.path.join(tmpdir, "tm_99999.jpg")))

    def test_concurrent_portrait_caching_skips_hidden_and_handles_errors(self):
        """Verifies visible starters cache in parallel, hidden starters are skipped, and network errors fall back cleanly."""
        fake_jpeg = b"\xff\xd8\xff\xe0" + b"\x00" * 32
        lock = threading.Lock()
        active_calls = 0
        max_concurrent = 0
        fetched_urls: list[str] = []

        class _FakeResp:
            headers = {"Content-Type": "image/jpeg"}

            def __init__(self, payload: bytes):
                self._payload = payload

            def read(self, _n: int = -1) -> bytes:
                return self._payload

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        # Pick one real visible starter from Day 1 to simulate a network error
        day1_game = self.extractor.get_game_by_day(1)
        home_hidden_norm = {n.lower() for n in day1_game.get("home_hidden_players", [])}
        visible_home = [
            p
            for p in day1_game["home_lineup"]
            if not p.get("is_hidden") and p["player_name"].lower() not in home_hidden_norm
        ]
        hidden_home = [
            p
            for p in day1_game["home_lineup"]
            if p.get("is_hidden") or p["player_name"].lower() in home_hidden_norm
        ]
        self.assertGreater(len(visible_home), 2)
        self.assertGreater(len(hidden_home), 0)

        failing_pid = visible_home[1]["player_id"]
        stats_profiles = self.extractor._load_stats()
        failing_url = LineUpVideoExtractor._resolve_remote_portrait_url(
            failing_pid,
            stats_profiles.get(str(failing_pid), {}),
            {},
        )
        hidden_pids = {p["player_id"] for p in hidden_home}

        def concurrent_opener(req, timeout=None):
            nonlocal active_calls, max_concurrent
            url = req.full_url if hasattr(req, "full_url") else str(req)
            with lock:
                active_calls += 1
                if active_calls > max_concurrent:
                    max_concurrent = active_calls
                fetched_urls.append(url)
            try:
                time.sleep(0.05)
                if url == failing_url or f"/{failing_pid}-" in url or f"/{failing_pid}." in url:
                    raise OSError("Simulated CDN error")
                return _FakeResp(fake_jpeg)
            finally:
                with lock:
                    active_calls -= 1

        with tempfile.TemporaryDirectory() as tmpdir:
            extractor = LineUpVideoExtractor(
                portraits_dir=tmpdir,
                cache_portraits=True,
                portrait_timeout=2.0,
                portrait_max_workers=8,
                url_opener=concurrent_opener,
            )
            payload = extractor.extract_payload(game_day=1)

            # Confirm concurrent execution occurred across multiple visible starters
            self.assertGreater(
                max_concurrent,
                1,
                f"Expected parallel portrait downloads (>1 concurrent), observed {max_concurrent}",
            )

            # Confirm each visible starter was fetched once (16 visible starters total, no serial retry on failure)
            self.assertEqual(len(fetched_urls), 16)

            # Confirm hidden starters were NOT downloaded or cached on disk
            for h_pid in hidden_pids:
                self.assertFalse(
                    os.path.exists(os.path.join(tmpdir, f"tm_{h_pid}.jpg")),
                    f"Hidden starter {h_pid} must not be cached on disk",
                )

            # Confirm failing visible starter fell back to remote URL and did not write an empty/broken file
            self.assertFalse(os.path.exists(os.path.join(tmpdir, f"tm_{failing_pid}.jpg")))
            cached_count = 0
            fallback_count = 0
            for r in payload["rounds"]:
                for p in (r["player_left"], r["player_right"]):
                    if p["player_id"] == failing_pid:
                        self.assertTrue(p["image_url"].startswith("https://"))
                        fallback_count += 1
                    else:
                        self.assertTrue(
                            p["image_url"].startswith("assets/portraits/tm_"),
                            f"Expected cached local portrait for {p['name']}, got {p['image_url']}",
                        )
                        cached_count += 1
            self.assertEqual(fallback_count, 1)
            self.assertEqual(cached_count, 15)

    def test_spanish_payload_localization_has_zero_english_labels_or_decisions(self):
        """Verifies lang='es' emits localized round labels, missing-starter tags, criteria, and stat margins."""
        forbidden_english = (
            "BATTLE",
            "SHOWDOWN",
            "CLASH",
            "ANCHOR",
            "CREATOR",
            "MAESTRO",
            "ENGINE",
            "DEFENSIVE ROCK",
            "(MISSING)",
            "Career Peak",
            "peak value",
            "career G+A",
            "career apps",
            "Home Ground Advantage",
            "Equal career stats",
        )
        for day in range(1, 6):
            payload = self.extractor.extract_payload(game_day=day, lang="es")
            self.assertEqual(payload["lang"], "es")
            self.assertGreaterEqual(payload["outro_cta"]["duration_sec"], 2.8)
            for r in payload["rounds"]:
                label = r["round_label"]
                criterion = r["decision"]["criterion"]
                margin = r["decision"]["stat_margin"]
                for token in forbidden_english:
                    self.assertNotIn(token, label, f"Day {day} ES round_label leaked: {label}")
                    self.assertNotIn(
                        token, criterion, f"Day {day} ES criterion leaked: {criterion}"
                    )
                    self.assertNotIn(token, margin, f"Day {day} ES stat_margin leaked: {margin}")

        # Verify missing-starter tag and all tie-breaker branches localize in Spanish
        dummy_left = {
            "player_id": 1,
            "name": "Player A",
            "position": "Right-Back",
            "zone": "DEF",
            "is_hidden_starter": True,
            "peak_market_value": 10_000_000,
            "career_goals": 5,
            "career_assists": 5,
            "career_apps": 100,
        }
        dummy_right = {
            "player_id": 2,
            "name": "Player B",
            "position": "Right-Back",
            "zone": "DEF",
            "is_hidden_starter": False,
            "peak_market_value": 10_000_000,
            "career_goals": 5,
            "career_assists": 5,
            "career_apps": 100,
        }
        es_label, zone = self.extractor._determine_round_label(dummy_left, dummy_right, lang="es")
        self.assertEqual(zone, "DEF")
        self.assertEqual(es_label, "DUELO DE LATERALES DERECHOS (OCULTO)")

        es_tie = self.extractor._calculate_decision(dummy_left, dummy_right, lang="es")
        self.assertEqual(es_tie["criterion"], "Ventaja de Local")
        self.assertEqual(es_tie["stat_margin"], "Estadísticas empatadas")

    def test_tightened_8_round_h2h_pacing_timing(self):
        """Verifies tightened 8-round H2H timings (~23.2s total, 1.2s intro, 2.4s rounds, 1.1s decision, 2.8s outro)."""
        for lang in ("en", "es"):
            payload = self.extractor.extract_payload(game_day=1, lang=lang)
            rounds = payload["rounds"]
            self.assertEqual(len(rounds), 8)
            self.assertAlmostEqual(rounds[0]["start_sec"], 1.2, places=2)
            for idx, r in enumerate(rounds):
                expected_start = round(1.2 + idx * 2.4, 2)
                self.assertAlmostEqual(r["start_sec"], expected_start, places=2)
                self.assertAlmostEqual(r["decision_sec"] - r["start_sec"], 1.1, places=2)
                self.assertAlmostEqual(r["end_sec"] - r["start_sec"], 2.4, places=2)
            cta = payload["outro_cta"]
            self.assertAlmostEqual(cta["start_sec"], 20.4, places=2)
            self.assertAlmostEqual(cta["duration_sec"], 2.8, places=2)
            self.assertAlmostEqual(payload["duration_sec"], 23.2, places=2)
            self.assertGreaterEqual(payload["duration_sec"], 22.0)
            self.assertLessEqual(payload["duration_sec"], 24.0)

    def test_forward_round_labels_distinguish_wingers_strikers_and_mixed_pairings(self):
        """Verifies WING WIZARD SHOWDOWN requires both wingers, STRIKE FORCE CLASH both strikers, and mixed uses FORWARD FIREPOWER CLASH."""

        def _fwd(pos: str) -> dict:
            return {"position": pos, "zone": "FWD", "is_hidden_starter": False}

        # Both wingers
        self.assertEqual(
            self.extractor._determine_round_label(_fwd("Left Winger"), _fwd("Right Winger"), "en"),
            ("WING WIZARD SHOWDOWN", "FWD"),
        )
        self.assertEqual(
            self.extractor._determine_round_label(_fwd("Left Winger"), _fwd("Right Winger"), "es"),
            ("DUELO DE EXTREMOS", "FWD"),
        )

        # Both central strikers
        self.assertEqual(
            self.extractor._determine_round_label(
                _fwd("Centre-Forward"), _fwd("Second Striker"), "en"
            ),
            ("STRIKE FORCE CLASH", "FWD"),
        )
        self.assertEqual(
            self.extractor._determine_round_label(
                _fwd("Centre-Forward"), _fwd("Centre-Forward"), "es"
            ),
            ("CHOQUE DE DELANTEROS", "FWD"),
        )

        # Mixed winger vs central striker (both directions)
        self.assertEqual(
            self.extractor._determine_round_label(
                _fwd("Centre-Forward"), _fwd("Right Winger"), "en"
            ),
            ("FORWARD FIREPOWER CLASH", "FWD"),
        )
        self.assertEqual(
            self.extractor._determine_round_label(
                _fwd("Left Winger"), _fwd("Centre-Forward"), "es"
            ),
            ("DUELO DE ATACANTES", "FWD"),
        )

    def test_clean_bilingual_outro_cta_copy_without_html_path(self):
        """Verifies EN and ES outro CTAs strip .html paths and use H2H debate copy instead of 6 missing starters."""
        payload_en = self.extractor.extract_payload(game_day=1, lang="en")
        cta_en = payload_en["outro_cta"]
        self.assertEqual(cta_en["url"], "https://playmaker.best")
        self.assertNotIn(".html", cta_en["url"])
        self.assertNotIn("6 MISSING STARTERS", cta_en["headline"].upper())
        self.assertIn("H2H", cta_en["headline"].upper())
        self.assertIn("comment", cta_en["subheadline"].lower())

        payload_es = self.extractor.extract_payload(game_day=1, lang="es")
        cta_es = payload_es["outro_cta"]
        self.assertEqual(cta_es["url"], "https://playmaker.best/es")
        self.assertNotIn(".html", cta_es["url"])
        self.assertNotIn("6 TITULARES", cta_es["headline"].upper())
        self.assertIn("H2H", cta_es["headline"].upper())
        self.assertIn("comentarios", cta_es["subheadline"].lower())


if __name__ == "__main__":
    unittest.main()

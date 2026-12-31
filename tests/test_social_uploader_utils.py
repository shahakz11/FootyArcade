#!/usr/bin/env python3
"""
tests/test_social_uploader_utils.py
===================================
Unit tests for scripts/social_uploader_utils.py and preserved thin-wrapper bindings
on scripts/instagram_uploader.py and scripts/tiktok_uploader.py.
"""

import datetime
import io
import json
import os
import re
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from unittest.mock import patch
from zoneinfo import ZoneInfo

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

from scripts import (
    instagram_uploader,
    schedule_resolver,
    send_stitch_loop_streams,
    social_uploader_utils,
    sync_fixtures_calendar,
    tiktok_uploader,
)
from scripts.social_uploader_utils import (
    GAME_DEDUP_PATTERNS,
    PLAYMAKER_TZ,
    append_unique_hashtags,
    apply_matchday_metadata,
    build_ledger_key,
    fit_youtube_title,
    get_operational_date,
    load_json_config,
    load_json_file,
    load_matchday_context_for_date,
    log_uploader_message,
    merge_unique_tags,
    normalize_lang,
    record_posted_ledger_entry,
    save_json_file,
    to_playmaker_date_str,
)


class TestSocialUploaderUtils(unittest.TestCase):
    def test_playmaker_tz_is_utc(self):
        self.assertEqual(PLAYMAKER_TZ, ZoneInfo("UTC"))
        self.assertIs(instagram_uploader.PLAYMAKER_TZ, PLAYMAKER_TZ)

    def test_get_operational_date_stays_on_utc_across_late_evening_ist_and_idt_windows(self):
        cases = [
            # Winter (IST, UTC+2): 21:30 UTC and 23:30 UTC stay on the same UTC date
            (
                "winter_2130_utc",
                datetime.datetime(2026, 1, 15, 21, 30, 0, tzinfo=datetime.UTC),
                datetime.date(2026, 1, 15),
            ),
            (
                "winter_2330_utc",
                datetime.datetime(2026, 1, 15, 23, 30, 0, tzinfo=datetime.UTC),
                datetime.date(2026, 1, 15),
            ),
            (
                "winter_0005_utc",
                datetime.datetime(2026, 1, 16, 0, 5, 0, tzinfo=datetime.UTC),
                datetime.date(2026, 1, 16),
            ),
            # Summer (IDT, UTC+3): 21:30 UTC and 23:59 UTC stay on the same UTC date
            (
                "summer_2130_utc",
                datetime.datetime(2026, 7, 15, 21, 30, 0, tzinfo=datetime.UTC),
                datetime.date(2026, 7, 15),
            ),
            (
                "summer_2359_utc",
                datetime.datetime(2026, 7, 15, 23, 59, 0, tzinfo=datetime.UTC),
                datetime.date(2026, 7, 15),
            ),
            (
                "summer_0002_utc",
                datetime.datetime(2026, 7, 16, 0, 2, 0, tzinfo=datetime.UTC),
                datetime.date(2026, 7, 16),
            ),
        ]
        for label, utc_instant, expected_date in cases:
            with self.subTest(case=label):

                class _FakeDateTime(datetime.datetime):
                    @classmethod
                    def now(cls, tz=None):
                        if tz is not None:
                            return utc_instant.astimezone(tz)
                        return utc_instant.replace(tzinfo=None)

                with patch.object(social_uploader_utils.datetime, "datetime", _FakeDateTime):
                    self.assertEqual(get_operational_date(), expected_date)

    def test_game_dedup_patterns_schema_and_reconciled_modes(self):
        expected_modes = {
            "top_transfers",
            "transfer_destination",
            "career_flight",
            "player_chain",
            "club_connect",
            "top_scorers",
            "passport_fc",
            "h2h_carousel",
            "played_with",
            "this_and_that",
            "linem_up",
        }
        self.assertEqual(set(GAME_DEDUP_PATTERNS.keys()), expected_modes)
        self.assertIs(instagram_uploader.GAME_DEDUP_PATTERNS, GAME_DEDUP_PATTERNS)
        self.assertEqual(GAME_DEDUP_PATTERNS.get("unknown_game_mode", ()), ())

        for mode, patterns in GAME_DEDUP_PATTERNS.items():
            self.assertIsInstance(patterns, tuple, f"{mode} patterns must be a tuple")
            self.assertGreater(len(patterns), 0, f"{mode} must have at least one pattern")
            self.assertEqual(
                len(patterns),
                len(set(patterns)),
                f"{mode} must not contain duplicate patterns",
            )
            for pattern in patterns:
                self.assertIsInstance(pattern, str)
                self.assertTrue(pattern.strip(), f"{mode} contains blank pattern")
                self.assertEqual(
                    pattern,
                    pattern.lower(),
                    f"{mode} pattern {pattern!r} must be lowercase",
                )

        # Reconciled union coverage for the three previously drifted modes
        self.assertIn("fichaje #1", GAME_DEDUP_PATTERNS["top_transfers"])
        self.assertIn("fichajes récord", GAME_DEDUP_PATTERNS["top_transfers"])
        self.assertIn("fichajes record", GAME_DEDUP_PATTERNS["top_transfers"])

        self.assertIn("carrera de", GAME_DEDUP_PATTERNS["transfer_destination"])
        self.assertIn(
            "carrera del jugador misterioso",
            GAME_DEDUP_PATTERNS["transfer_destination"],
        )

        self.assertIn("flight path", GAME_DEDUP_PATTERNS["career_flight"])
        self.assertIn("ruta de vuelos", GAME_DEDUP_PATTERNS["career_flight"])
        self.assertIn("where did he play", GAME_DEDUP_PATTERNS["career_flight"])
        self.assertIn("¿dónde jugó?", GAME_DEDUP_PATTERNS["career_flight"])

    def test_to_playmaker_date_str_conversions_and_fallbacks(self):
        self.assertEqual(to_playmaker_date_str(""), "")
        self.assertEqual(to_playmaker_date_str(None), "")

        # Summer IDT window: 22:15 UTC on 2026-09-20 stays on UTC date 2026-09-20
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00Z"), "2026-09-20")
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00+0000"), "2026-09-20")
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00+00:00"), "2026-09-20")
        # Non-UTC offset converts back to UTC date (colon and compact formats)
        self.assertEqual(to_playmaker_date_str("2026-09-21T01:15:00+03:00"), "2026-09-20")
        self.assertEqual(to_playmaker_date_str("2026-09-21T01:15:00+0200"), "2026-09-20")
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00+0200"), "2026-09-20")
        # Naive timestamp treated as UTC
        self.assertEqual(to_playmaker_date_str("2026-09-20T22:15:00"), "2026-09-20")

        # Winter IST window: 21:30 UTC and 22:30 UTC both stay on UTC date 2026-01-15
        self.assertEqual(to_playmaker_date_str("2026-01-15T21:30:00Z"), "2026-01-15")
        self.assertEqual(to_playmaker_date_str("2026-01-15T22:30:00Z"), "2026-01-15")
        self.assertEqual(to_playmaker_date_str("2026-01-16T00:05:00Z"), "2026-01-16")

        # Malformed timestamp falls back to first 10 characters
        self.assertEqual(to_playmaker_date_str("2026-11-03 not-a-timestamp"), "2026-11-03")
        self.assertEqual(to_playmaker_date_str("  invalid-value  "), "invalid-va")

    def test_load_matchday_context_for_date(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            data_dir = os.path.join(tmpdir, "data")
            os.makedirs(data_dir, exist_ok=True)
            ledger_path = os.path.join(data_dir, "puzzle_schedule_ledger.json")
            expected_context = {
                "hook": "⚔️ EL CLASICO SPECIAL!",
                "hashtags": ["#ElClasico", "#LaLiga"],
            }
            with open(ledger_path, "w", encoding="utf-8") as f:
                json.dump({"2026-10-25": {"matchday_context": expected_context}}, f)

            self.assertEqual(
                load_matchday_context_for_date("2026-10-25", base_dir=tmpdir),
                expected_context,
            )
            self.assertIsNone(load_matchday_context_for_date("2026-10-26", base_dir=tmpdir))

            # Default date_str=None uses operational today's date
            today_str = get_operational_date().strftime("%Y-%m-%d")
            with open(ledger_path, "w", encoding="utf-8") as f:
                json.dump({today_str: {"matchday_context": expected_context}}, f)
            self.assertEqual(
                load_matchday_context_for_date(base_dir=tmpdir),
                expected_context,
            )

            # Malformed JSON returns None
            with open(ledger_path, "w", encoding="utf-8") as f:
                f.write("{not valid json")
            self.assertIsNone(load_matchday_context_for_date("2026-10-25", base_dir=tmpdir))

            # Missing ledger file returns None
            os.remove(ledger_path)
            self.assertIsNone(load_matchday_context_for_date("2026-10-25", base_dir=tmpdir))

    def test_load_json_file_valid_missing_and_malformed(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            valid_path = os.path.join(tmpdir, "valid.json")
            with open(valid_path, "w", encoding="utf-8") as f:
                json.dump({"a": 1}, f)
            self.assertEqual(load_json_file(valid_path), {"a": 1})

            missing_path = os.path.join(tmpdir, "missing.json")
            first_default = load_json_file(missing_path)
            second_default = load_json_file(missing_path)
            self.assertEqual(first_default, {})
            self.assertIsNot(first_default, second_default)
            self.assertEqual(load_json_file(missing_path, default=[]), [])

            malformed_path = os.path.join(tmpdir, "malformed.json")
            with open(malformed_path, "w", encoding="utf-8") as f:
                f.write("{broken")
            self.assertEqual(load_json_file(malformed_path), {})
            self.assertEqual(load_json_file(malformed_path, default=[]), [])

    def test_save_json_file_creates_parent_directories_and_formats(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            nested_path = os.path.join(tmpdir, "nested", "dir", "state.json")
            payload = {"key": "value", "items": [1, 2]}
            save_json_file(nested_path, payload)

            self.assertTrue(os.path.isfile(nested_path))
            with open(nested_path, encoding="utf-8") as f:
                raw = f.read()
            self.assertEqual(raw, json.dumps(payload, indent=2))

            explicit_dir = os.path.join(tmpdir, "explicit_parent")
            explicit_path = os.path.join(explicit_dir, "cfg.json")
            save_json_file(explicit_path, {"ok": True}, parent_dir=explicit_dir)
            self.assertEqual(load_json_file(explicit_path), {"ok": True})

    def test_load_json_config_success_and_missing_message(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            cfg_path = os.path.join(tmpdir, "config.json")
            with open(cfg_path, "w", encoding="utf-8") as f:
                json.dump({"token": "abc"}, f)
            self.assertEqual(load_json_config(cfg_path, "custom missing"), {"token": "abc"})

            missing_path = os.path.join(tmpdir, "absent.json")
            with self.assertRaises(FileNotFoundError) as ctx:
                load_json_config(missing_path, "Exact missing error text")
            self.assertEqual(str(ctx.exception), "Exact missing error text")

    def test_log_uploader_message_formats_stdout_and_appends_file(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            log_dir = os.path.join(tmpdir, "logs")
            log_file = os.path.join(log_dir, "uploader.log")

            buf = io.StringIO()
            with redirect_stdout(buf):
                log_uploader_message("Hello uploader", log_file, log_dir=log_dir)

            stdout_line = buf.getvalue().strip()
            self.assertRegex(
                stdout_line,
                r"^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] Hello uploader$",
            )
            with open(log_file, encoding="utf-8") as f:
                file_lines = f.read().splitlines()
            self.assertEqual(file_lines, [stdout_line])

            # File write errors are swallowed without breaking stdout logging
            buf2 = io.StringIO()
            with (
                patch.object(social_uploader_utils, "open", side_effect=OSError("disk full")),
                redirect_stdout(buf2),
            ):
                log_uploader_message("Still printed", log_file, log_dir=log_dir)
            self.assertTrue(
                re.match(
                    r"^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] Still printed$",
                    buf2.getvalue().strip(),
                )
            )

    def test_normalize_lang(self):
        self.assertEqual(normalize_lang(), "en")
        self.assertEqual(normalize_lang("en"), "en")
        self.assertEqual(normalize_lang("EN"), "en")
        self.assertEqual(normalize_lang("  en  "), "en")
        self.assertEqual(normalize_lang("es"), "es")
        self.assertEqual(normalize_lang("ES"), "es")
        self.assertEqual(normalize_lang("  Es \n"), "es")
        self.assertEqual(normalize_lang(""), "en")
        self.assertEqual(normalize_lang(None), "en")
        self.assertEqual(normalize_lang("fr"), "en")

    def test_build_ledger_key(self):
        self.assertEqual(build_ledger_key("2026-10-13", "played_with"), "2026-10-13_played_with")
        self.assertEqual(
            build_ledger_key("2026-10-13", "played_with", lang="en"),
            "2026-10-13_played_with",
        )
        self.assertEqual(
            build_ledger_key("2026-10-13", "played_with", lang="  EN "),
            "2026-10-13_played_with",
        )
        self.assertEqual(
            build_ledger_key("2026-10-13", "played_with", lang="es"),
            "2026-10-13_played_with_es",
        )
        self.assertEqual(
            build_ledger_key("2026-10-13", "played_with", lang=" ES "),
            "2026-10-13_played_with_es",
        )
        self.assertEqual(
            build_ledger_key("2026-10-13", "played_with", lang=None),
            "2026-10-13_played_with",
        )

    def test_record_posted_ledger_entry_en_and_es(self):
        ledger_store = {"2026-10-12_existing": {"game_id": "existing", "date": "2026-10-12"}}
        saved_snapshots = []

        def _load():
            return dict(ledger_store)

        def _save(updated):
            ledger_store.clear()
            ledger_store.update(updated)
            saved_snapshots.append(dict(updated))

        fixed_now = datetime.datetime(2026, 10, 13, 18, 30, 0, tzinfo=datetime.UTC)

        class _FakeDateTime(datetime.datetime):
            @classmethod
            def now(cls, tz=None):
                if tz is not None:
                    return fixed_now.astimezone(tz)
                return fixed_now.replace(tzinfo=None)

        with patch.object(social_uploader_utils.datetime, "datetime", _FakeDateTime):
            record_posted_ledger_entry(
                _load,
                _save,
                "played_with",
                "2026-10-13",
                {"permalink": "https://www.instagram.com/reel/EnPost/", "ig_media_id": "ig_en_1"},
                lang=" EN ",
            )
            record_posted_ledger_entry(
                _load,
                _save,
                "played_with",
                "2026-10-13",
                {
                    "publish_id": "pub_es_1",
                    "target_name": "¿QUIÉN SOY? #1",
                    "post_data": {"status": "PUBLISH_COMPLETE"},
                },
                lang=" ES ",
            )

        self.assertEqual(len(saved_snapshots), 2)
        self.assertIn("2026-10-12_existing", ledger_store)
        self.assertEqual(
            ledger_store["2026-10-13_played_with"],
            {
                "game_id": "played_with",
                "date": "2026-10-13",
                "lang": "en",
                "permalink": "https://www.instagram.com/reel/EnPost/",
                "ig_media_id": "ig_en_1",
                "posted_at": "2026-10-13T18:30:00+00:00",
            },
        )
        self.assertEqual(
            ledger_store["2026-10-13_played_with_es"],
            {
                "game_id": "played_with",
                "date": "2026-10-13",
                "lang": "es",
                "publish_id": "pub_es_1",
                "target_name": "¿QUIÉN SOY? #1",
                "post_data": {"status": "PUBLISH_COMPLETE"},
                "posted_at": "2026-10-13T18:30:00+00:00",
            },
        )

    def test_uploader_wrappers_respect_module_globals_and_error_messages(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            ig_cfg = os.path.join(tmpdir, "ig_cfg.json")
            ig_ledger = os.path.join(tmpdir, "ig_ledger.json")
            ig_queue = os.path.join(tmpdir, "ig_queue.json")
            ig_log = os.path.join(tmpdir, "ig.log")

            with (
                patch.object(instagram_uploader, "PRIVATE_DIR", tmpdir),
                patch.object(instagram_uploader, "CONFIG_FILE", ig_cfg),
                patch.object(instagram_uploader, "LEDGER_FILE", ig_ledger),
                patch.object(instagram_uploader, "QUEUE_FILE", ig_queue),
                patch.object(instagram_uploader, "LOG_FILE", ig_log),
            ):
                with self.assertRaises(FileNotFoundError) as ig_ctx:
                    instagram_uploader.load_config()
                self.assertEqual(
                    str(ig_ctx.exception),
                    f"❌ Instagram configuration not found at {ig_cfg}!\n"
                    "Please ensure private/instagram_config.json exists with your Meta tokens.",
                )

                self.assertEqual(instagram_uploader._load_ledger(), {})
                instagram_uploader._save_ledger({"2026-10-01_top_transfers": {"id": "1"}})
                self.assertEqual(
                    instagram_uploader._load_ledger(),
                    {"2026-10-01_top_transfers": {"id": "1"}},
                )

                self.assertEqual(instagram_uploader._load_queue(), [])
                instagram_uploader._save_queue([{"game_id": "top_transfers"}])
                self.assertEqual(instagram_uploader._load_queue(), [{"game_id": "top_transfers"}])

                with redirect_stdout(io.StringIO()):
                    instagram_uploader.log_message("IG test line")
                self.assertTrue(os.path.isfile(ig_log))

            tt_cfg = os.path.join(tmpdir, "tt_cfg.json")
            tt_ledger = os.path.join(tmpdir, "tt_ledger.json")
            tt_log = os.path.join(tmpdir, "tt.log")

            with (
                patch.object(tiktok_uploader, "PRIVATE_DIR", tmpdir),
                patch.object(tiktok_uploader, "CONFIG_FILE", tt_cfg),
                patch.object(tiktok_uploader, "LEDGER_FILE", tt_ledger),
                patch.object(tiktok_uploader, "LOG_FILE", tt_log),
            ):
                with self.assertRaises(FileNotFoundError) as tt_ctx:
                    tiktok_uploader.load_config()
                self.assertEqual(
                    str(tt_ctx.exception),
                    f"❌ TikTok configuration not found at {tt_cfg}!\n"
                    "Please run scripts/exchange_tiktok_token.py or configure private/tiktok_config.json.",
                )

                tiktok_uploader.save_config({"access_token": "tok"})
                self.assertEqual(tiktok_uploader.load_config(), {"access_token": "tok"})

                self.assertEqual(tiktok_uploader._load_ledger(), {})
                tiktok_uploader._save_ledger({"2026-10-01_player_chain": {"publish_id": "p1"}})
                self.assertEqual(
                    tiktok_uploader._load_ledger(),
                    {"2026-10-01_player_chain": {"publish_id": "p1"}},
                )

                with redirect_stdout(io.StringIO()):
                    tiktok_uploader.log_message("TT test line")
                self.assertTrue(os.path.isfile(tt_log))


class TestMatchdayMetadataDecoration(unittest.TestCase):
    def test_fit_youtube_title_preserves_shorts_suffix_under_100_chars(self):
        short_title = "Short Title #Shorts"
        self.assertEqual(fit_youtube_title(short_title), short_title)

        without_shorts = "Guess the mystery player"
        self.assertEqual(fit_youtube_title(without_shorts), "Guess the mystery player #Shorts")

        long_title = (
            "⚔️ EL CLASICO SPECIAL! Name ONE player for Real Madrid & FC Barcelona "
            "(No one else will say this legendary name) ⚽️ #Shorts"
        )
        fitted = fit_youtube_title(long_title, max_len=100)
        self.assertLessEqual(len(fitted), 100)
        self.assertTrue(fitted.endswith("#Shorts"))
        self.assertTrue(fitted.startswith("⚔️ EL CLASICO SPECIAL!"))

    def test_merge_unique_tags_deduplicates_case_insensitively(self):
        merged = merge_unique_tags(
            ["#ElClasico", "Real Madrid", "#LaLiga"],
            ["Shorts", "elclasico", "real madrid", "football"],
        )
        self.assertEqual(merged, ["ElClasico", "Real Madrid", "LaLiga", "Shorts", "football"])

    def test_append_unique_hashtags_deduplicates_case_insensitively(self):
        base = "Play now!\n\n#football #laliga #playmaker"
        decorated = append_unique_hashtags(base, ["#ElClasico", "#LaLiga", "#RealMadrid"])
        self.assertIn("#ElClasico", decorated)
        self.assertIn("#RealMadrid", decorated)
        self.assertEqual(decorated.lower().count("#laliga"), 1)

    def test_apply_matchday_metadata_matched_vs_unmatched(self):
        ctx = {
            "hook": "⚔️ EL CLASICO SPECIAL!",
            "clash_name": "Real Madrid vs FC Barcelona",
            "competition": "La Liga",
            "home_club": "Real Madrid",
            "away_club": "FC Barcelona",
            "hashtags": ["#ElClasico", "#LaLiga", "#RealMadrid"],
        }
        base_kwargs = {
            "yt_title": "Name ONE player for Real Madrid & Barcelona ⚽️ #Shorts",
            "yt_desc": "Play today!\n\n#Shorts #football #laliga",
            "yt_tags": ["Shorts", "LaLiga", "football"],
            "ig_caption": "Drop your guess!\n\n#reels #laliga #football",
            "tt_caption": "Drop your guess!\n\n#fyp #laliga #football",
            "matchday_context": ctx,
        }

        unmatched = apply_matchday_metadata(**base_kwargs, is_matched=False)
        self.assertEqual(unmatched["yt_title"], base_kwargs["yt_title"])
        self.assertEqual(unmatched["yt_desc"], base_kwargs["yt_desc"])
        self.assertEqual(unmatched["yt_tags"], base_kwargs["yt_tags"])
        self.assertEqual(unmatched["ig_caption"], base_kwargs["ig_caption"])
        self.assertEqual(unmatched["tt_caption"], base_kwargs["tt_caption"])

        matched = apply_matchday_metadata(**base_kwargs, is_matched=True, lang="en")
        self.assertTrue(matched["yt_title"].startswith("⚔️ EL CLASICO SPECIAL!"))
        self.assertLessEqual(len(matched["yt_title"]), 100)
        self.assertTrue(matched["yt_title"].endswith("#Shorts"))
        self.assertIn(
            "Today's Matchday Special: Real Madrid vs FC Barcelona (La Liga)", matched["yt_desc"]
        )
        self.assertIn("#ElClasico", matched["yt_desc"])
        self.assertEqual(matched["yt_desc"].lower().count("#laliga"), 1)
        self.assertEqual(len([t for t in matched["yt_tags"] if t.lower() == "laliga"]), 1)
        self.assertIn("Real Madrid", matched["yt_tags"])
        self.assertTrue(matched["ig_caption"].startswith("⚔️ EL CLASICO SPECIAL!\n"))
        self.assertIn("#ElClasico", matched["ig_caption"])
        self.assertEqual(matched["ig_caption"].lower().count("#laliga"), 1)
        self.assertTrue(matched["tt_caption"].startswith("⚔️ EL CLASICO SPECIAL!\n"))
        self.assertIn("#ElClasico", matched["tt_caption"])
        self.assertEqual(matched["tt_caption"].lower().count("#laliga"), 1)

        matched_es = apply_matchday_metadata(**base_kwargs, is_matched=True, lang="es")
        self.assertIn(
            "Especial de Jornada: Real Madrid vs FC Barcelona (La Liga)", matched_es["yt_desc"]
        )
        # Without hook_es in ctx, Spanish must fall back to Spanish default_hook and never leak English hook
        self.assertTrue(matched_es["yt_title"].startswith("⚔️ ¡ESPECIAL DE JORNADA!"))
        self.assertTrue(matched_es["ig_caption"].startswith("⚔️ ¡ESPECIAL DE JORNADA!\n"))
        self.assertTrue(matched_es["tt_caption"].startswith("⚔️ ¡ESPECIAL DE JORNADA!\n"))
        self.assertNotIn("EL CLASICO SPECIAL", matched_es["yt_title"])
        self.assertNotIn("EL CLASICO SPECIAL", matched_es["ig_caption"])
        self.assertNotIn("EL CLASICO SPECIAL", matched_es["tt_caption"])

        # With hook_es present, Spanish uses hook_es
        ctx_with_es = dict(ctx, hook_es="⚔️ ¡ESPECIAL EL CLÁSICO!")
        matched_es_hook = apply_matchday_metadata(
            **{**base_kwargs, "matchday_context": ctx_with_es}, is_matched=True, lang="es"
        )
        self.assertTrue(matched_es_hook["yt_title"].startswith("⚔️ ¡ESPECIAL EL CLÁSICO!"))
        self.assertTrue(matched_es_hook["ig_caption"].startswith("⚔️ ¡ESPECIAL EL CLÁSICO!\n"))
        self.assertTrue(matched_es_hook["tt_caption"].startswith("⚔️ ¡ESPECIAL EL CLÁSICO!\n"))

    def test_all_ledger_matchdays_have_hook_es_and_decorate_spanish_cleanly(self):
        ledger_path = os.path.join(BASE_DIR, "data", "puzzle_schedule_ledger.json")
        with open(ledger_path, encoding="utf-8") as f:
            ledger = json.load(f)

        matchday_entries = [
            (date_key, entry["matchday_context"])
            for date_key, entry in ledger.items()
            if isinstance(entry, dict) and isinstance(entry.get("matchday_context"), dict)
        ]
        self.assertGreaterEqual(len(matchday_entries), 72)

        for date_key, ctx in matchday_entries:
            hook_en = str(ctx.get("hook") or "").strip()
            hook_es = str(ctx.get("hook_es") or "").strip()
            self.assertTrue(hook_es, f"Missing hook_es for matchday {date_key}")
            self.assertNotEqual(
                hook_es, hook_en, f"hook_es matches English hook for matchday {date_key}"
            )

            decorated = apply_matchday_metadata(
                yt_title="Adivina el jugador misterioso ⚽ #Shorts",
                yt_desc="Juega hoy en playmaker.best/es/\n\n#Shorts #futbol",
                yt_tags=["Shorts", "futbol"],
                ig_caption="¡Comenta tu respuesta!\n\n#reels #futbol",
                tt_caption="¡Comenta tu respuesta!\n\n#fyp #futbol",
                matchday_context=ctx,
                is_matched=True,
                lang="es",
            )
            self.assertTrue(
                decorated["yt_title"].startswith(hook_es),
                f"yt_title did not start with hook_es for {date_key}: {decorated['yt_title']}",
            )
            self.assertTrue(
                decorated["ig_caption"].startswith(f"{hook_es}\n"),
                f"ig_caption did not start with hook_es for {date_key}",
            )
            self.assertTrue(
                decorated["tt_caption"].startswith(f"{hook_es}\n"),
                f"tt_caption did not start with hook_es for {date_key}",
            )
            self.assertNotIn(hook_en, decorated["ig_caption"])
            self.assertNotIn(hook_en, decorated["tt_caption"])

    def test_get_operational_date_overrides_and_schedule_resolver_to_date(self):
        self.assertEqual(get_operational_date("2026-09-20"), datetime.date(2026, 9, 20))
        self.assertEqual(
            get_operational_date(datetime.date(2026, 9, 20)), datetime.date(2026, 9, 20)
        )
        self.assertEqual(
            get_operational_date(datetime.datetime(2026, 9, 20, 12, 0, tzinfo=datetime.UTC)),
            datetime.date(2026, 9, 20),
        )
        with self.assertRaises(ValueError):
            get_operational_date("not-a-date")

        self.assertEqual(schedule_resolver._to_date("2026-09-20"), datetime.date(2026, 9, 20))
        self.assertEqual(schedule_resolver._to_date(" 2026-09-20 "), datetime.date(2026, 9, 20))
        self.assertEqual(
            schedule_resolver._to_date(datetime.date(2026, 9, 20)), datetime.date(2026, 9, 20)
        )
        self.assertEqual(
            schedule_resolver._to_date(datetime.datetime(2026, 9, 20, 8, 30, tzinfo=datetime.UTC)),
            datetime.date(2026, 9, 20),
        )
        with self.assertRaises(ValueError):
            schedule_resolver._to_date("invalid-date")
        with self.assertRaises(TypeError):
            schedule_resolver._to_date(12345)

    def test_parse_iso_utc_helpers_handle_z_compact_offset_naive_and_malformed(self):
        expected_utc = datetime.datetime(2026, 9, 20, 22, 15, 0, tzinfo=datetime.UTC)
        for name, parser in (
            ("send_stitch_loop_streams", send_stitch_loop_streams._parse_iso_utc),
            ("sync_fixtures_calendar", sync_fixtures_calendar._parse_iso_utc),
        ):
            with self.subTest(parser=name):
                self.assertEqual(parser("2026-09-20T22:15:00Z"), expected_utc)
                self.assertEqual(parser("  2026-09-20T22:15:00Z  "), expected_utc)
                self.assertEqual(parser("2026-09-21T00:15:00+0200"), expected_utc)
                self.assertEqual(parser("2026-09-21T00:15:00+02:00"), expected_utc)
                self.assertEqual(parser("2026-09-20T22:15:00"), expected_utc)
                self.assertIsNone(parser("not-a-timestamp"))
                self.assertIsNone(parser(""))
                self.assertIsNone(parser("   "))
                self.assertIsNone(parser(None))

    def test_instagram_queue_parses_z_compact_offset_and_malformed_timestamps(self):
        queue_items = [
            {
                "status": "pending",
                "scheduled_utc": "2020-01-01T00:00:00Z",
                "game_id": "top_transfers",
                "date_str": "2026-09-20",
                "video_path": "a.mp4",
            },
            {
                "status": "pending",
                "scheduled_utc": "2020-01-01T02:00:00+0200",
                "game_id": "club_connect",
                "date_str": "2026-09-20",
                "video_path": "b.mp4",
            },
            {
                "status": "pending",
                "scheduled_utc": "malformed-timestamp",
                "game_id": "passport_fc",
                "date_str": "2026-09-20",
                "video_path": "c.mp4",
            },
            {
                "status": "pending",
                "scheduled_utc": "2099-01-01T00:00:00Z",
                "game_id": "top_scorers",
                "date_str": "2026-09-20",
                "video_path": "d.mp4",
            },
        ]
        saved_queues = []

        with (
            patch.object(instagram_uploader, "_load_queue", return_value=queue_items),
            patch.object(instagram_uploader, "_save_queue", side_effect=saved_queues.append),
            patch.object(instagram_uploader, "is_already_posted", return_value=(True, "existing")),
            patch.object(instagram_uploader, "log_message"),
        ):
            results = instagram_uploader.process_queue()

        self.assertEqual(
            [r["game_id"] for r in results],
            ["top_transfers", "club_connect", "passport_fc"],
        )
        self.assertEqual(len(saved_queues), 1)
        self.assertEqual([item["game_id"] for item in saved_queues[0]], ["top_scorers"])

    def test_portuguese_lang_normalization_ledger_keys_and_dedup_patterns(self):
        self.assertEqual(normalize_lang("pt"), "pt")
        self.assertEqual(normalize_lang("pt-BR"), "pt")
        self.assertEqual(normalize_lang("pt_br"), "pt")
        self.assertEqual(normalize_lang("PT-PT"), "pt")
        self.assertEqual(normalize_lang("es"), "es")
        self.assertEqual(normalize_lang("en"), "en")
        self.assertEqual(normalize_lang("fr"), "en")

        self.assertEqual(
            build_ledger_key("2026-12-28", "played_with", lang="en"), "2026-12-28_played_with"
        )
        self.assertEqual(
            build_ledger_key("2026-12-28", "played_with", lang="es"), "2026-12-28_played_with_es"
        )
        self.assertEqual(
            build_ledger_key("2026-12-28", "played_with", lang="pt"), "2026-12-28_played_with_pt"
        )
        self.assertEqual(
            build_ledger_key("2026-12-28", "played_with", lang="pt-BR"), "2026-12-28_played_with_pt"
        )

        self.assertIn("quem sou eu?", GAME_DEDUP_PATTERNS["played_with"])
        self.assertIn("rota de voos", GAME_DEDUP_PATTERNS["career_flight"])
        self.assertIn("isso e aquilo", GAME_DEDUP_PATTERNS["this_and_that"])
        self.assertIn("contratação #1", GAME_DEDUP_PATTERNS["top_transfers"])

    def test_resolve_matchday_hook_and_metadata_pt_br(self):
        ctx = {
            "clash_name": "El Clásico",
            "competition": "La Liga",
            "hook": "⚔️ EL CLASICO SPECIAL!",
            "hook_es": "⚔️ ¡ESPECIAL EL CLÁSICO!",
            "hook_pt": "⚔️ ESPECIAL EL CLÁSICO!",
            "hashtags": ["#ElClasico", "#LaLiga"],
        }
        self.assertEqual(
            social_uploader_utils.resolve_matchday_hook(ctx, lang="pt"),
            "⚔️ ESPECIAL EL CLÁSICO!",
        )
        self.assertEqual(
            social_uploader_utils.resolve_matchday_hook(ctx, lang="pt-BR"),
            "⚔️ ESPECIAL EL CLÁSICO!",
        )
        self.assertEqual(
            social_uploader_utils.resolve_matchday_hook(ctx, lang="es"),
            "⚔️ ¡ESPECIAL EL CLÁSICO!",
        )
        self.assertEqual(
            social_uploader_utils.resolve_matchday_hook(ctx, lang="en"),
            "⚔️ EL CLASICO SPECIAL!",
        )

        # Fallback when hook_pt is missing, blank, or ctx is None
        self.assertEqual(
            social_uploader_utils.resolve_matchday_hook({}, lang="pt"),
            "⚔️ ESPECIAL DE RODADA!",
        )
        self.assertEqual(
            social_uploader_utils.resolve_matchday_hook({"hook_pt": "   "}, lang="pt"),
            "⚔️ ESPECIAL DE RODADA!",
        )
        self.assertEqual(
            social_uploader_utils.resolve_matchday_hook(None, lang="pt"),
            "⚔️ ESPECIAL DE RODADA!",
        )

        decorated = apply_matchday_metadata(
            yt_title="Quem Sou Eu? #42",
            yt_desc="Jogue em playmaker.futbol",
            yt_tags=["Futebol"],
            ig_caption="Quem Sou Eu? #42",
            tt_caption="Quem Sou Eu? #42",
            matchday_context=ctx,
            is_matched=True,
            lang="pt",
        )
        self.assertTrue(decorated["yt_title"].startswith("⚔️ ESPECIAL EL CLÁSICO!"))
        self.assertIn("⚔️ Especial de Rodada: El Clásico (La Liga)", decorated["yt_desc"])
        self.assertIn("ElClasico", decorated["yt_tags"])
        self.assertTrue(decorated["ig_caption"].startswith("⚔️ ESPECIAL EL CLÁSICO!"))
        self.assertTrue(decorated["tt_caption"].startswith("⚔️ ESPECIAL EL CLÁSICO!"))

    def test_web_matchday_banner_and_game_pill_injection(self):
        import fetch_daily

        ctx = {
            "clash_name": "Derbi Barceloní",
            "competition": "La Liga",
            "hook": "⚔️ DERBI BARCELONI SPECIAL!",
            "hook_es": "⚔️ ¡ESPECIAL DERBI BARCELONÍ!",
            "hook_pt": "⚔️ ESPECIAL DERBI BARCELONÍ!",
            "context_matched_games": ["played_with", "top_scorers"],
        }
        lobby_template = (
            "<html><body><!-- MATCHDAY_BANNER_START --><!-- MATCHDAY_BANNER_END -->"
            "<!-- Daily Progress Strip --></body></html>"
        )

        # Localized lobby banners on matchday
        for lang, expected_hook in (
            ("en", "⚔️ DERBI BARCELONI SPECIAL!"),
            ("es", "⚔️ ¡ESPECIAL DERBI BARCELONÍ!"),
            ("pt", "⚔️ ESPECIAL DERBI BARCELONÍ!"),
        ):
            with self.subTest(lang=lang):
                rendered = fetch_daily.inject_lobby_matchday_banner(lobby_template, ctx, lang=lang)
                self.assertIn('id="fa-matchday-banner"', rendered)
                self.assertIn(expected_hook, rendered)
                self.assertIn("Derbi Barceloní", rendered)
                self.assertIn('data-matchday-games="played_with,top_scorers"', rendered)
                # Idempotent on second pass
                self.assertEqual(
                    fetch_daily.inject_lobby_matchday_banner(rendered, ctx, lang=lang),
                    rendered,
                )
                # Cleanly removed on non-matchday
                cleared = fetch_daily.inject_lobby_matchday_banner(rendered, None, lang=lang)
                self.assertNotIn("fa-matchday-banner", cleared)

        # Game page matchday pill: aligned vs unaligned vs non-matchday
        game_html = "<html><body><main class='game'><h1>Game</h1></main></body></html>"
        aligned_pt = fetch_daily.inject_game_matchday_pill(game_html, ctx, "played_with", lang="pt")
        self.assertIn('id="fa-game-matchday-pill"', aligned_pt)
        self.assertIn("⚔️ ESPECIAL DERBI BARCELONÍ!", aligned_pt)
        self.assertIn("Derbi Barceloní", aligned_pt)
        # Idempotent
        self.assertEqual(
            fetch_daily.inject_game_matchday_pill(aligned_pt, ctx, "played_with", lang="pt"),
            aligned_pt,
        )
        # Unaligned game gets no pill
        unaligned = fetch_daily.inject_game_matchday_pill(game_html, ctx, "club_connect", lang="en")
        self.assertNotIn("fa-game-matchday-pill", unaligned)
        # Non-matchday strips any existing pill
        non_md = fetch_daily.inject_game_matchday_pill(aligned_pt, None, "played_with", lang="pt")
        self.assertNotIn("fa-game-matchday-pill", non_md)

    def test_league_mode_page_strips_daily_matchday_pill(self):
        """Static League x Mode pages must strip daily matchday pills inherited from game templates."""
        import fetch_daily
        from scripts import build_league_mode_pages

        ctx = {
            "clash_name": "Aston Villa vs Liverpool",
            "hook": "⚔️ PREMIER LEAGUE MATCHDAY SPECIAL!",
            "hook_es": "⚔️ ¡ESPECIAL DE JORNADA DE LA PREMIER!",
            "hook_pt": "⚔️ ESPECIAL DE RODADA DA PREMIER!",
            "context_matched_games": ["player_chain"],
        }
        base_html = "<html><body><main class='game'><section>Board</section></main></body></html>"
        formatted_with_pill = fetch_daily.inject_game_matchday_pill(
            base_html, ctx, "player_chain", lang="es"
        )
        self.assertIn('id="fa-game-matchday-pill"', formatted_with_pill)
        stripped_formatted = build_league_mode_pages._strip_daily_matchday_pill(formatted_with_pill)
        self.assertNotIn("fa-game-matchday-pill", stripped_formatted)
        self.assertNotIn("Aston Villa vs Liverpool", stripped_formatted)
        self.assertEqual(stripped_formatted, base_html)

        # Minified single-line HTML (as produced on disk by fetch_daily.py)
        minified_with_pill = formatted_with_pill.replace("\n        ", "")
        stripped_minified = build_league_mode_pages._strip_daily_matchday_pill(minified_with_pill)
        self.assertNotIn("fa-game-matchday-pill", stripped_minified)
        self.assertEqual(stripped_minified, base_html)

    def test_fit_youtube_title_word_boundary_and_dangling_punctuation(self):
        """fit_youtube_title never cuts mid-word and strips dangling punctuation/connectors."""
        cases = [
            (
                "⚔️ PREMIER LEAGUE MATCHDAY SPECIAL! Name ONE player who played for Aston Villa & played for Inter ⚽️ #Shorts",
                "played f...",
            ),
            (
                "Name ONE player who played for Manchester United & played for Atletico Madrid in the UEFA Champions League #Shorts",
                "Champ...",
            ),
            (
                "Can you guess every single player who won the Ballon d'Or & played for Real Madrid - Milan: (Legend Edition) #Shorts",
                "(...",
            ),
            (
                "Who played for Aston Villa & Liverpool & Chelsea & Arsenal & Manchester City & Tottenham Hotspur & Everton #Shorts",
                "&...",
            ),
        ]
        for raw_title, forbidden_fragment in cases:
            with self.subTest(raw_title=raw_title[:45]):
                fitted = fit_youtube_title(raw_title, max_len=100)
                self.assertLessEqual(len(fitted), 100)
                self.assertTrue(
                    fitted.endswith("... #Shorts"), f"Expected ellipsis + #Shorts: {fitted!r}"
                )
                self.assertNotIn(forbidden_fragment, fitted)
                prefix = fitted[: -len("... #Shorts")]
                # Must not end with dangling punctuation/connectors
                self.assertFalse(
                    prefix[-1] in "&-:([—–,;/|+¿¡",
                    f"Prefix ended with dangling connector: {fitted!r}",
                )
                # Final token in prefix must be a complete word from the original title
                raw_base = re.sub(r"(?i)\s*#shorts\b", "", raw_title).strip()
                self.assertTrue(
                    raw_base.startswith(prefix),
                    f"Truncated prefix {prefix!r} is not a prefix of {raw_base!r}",
                )
                if len(prefix) < len(raw_base):
                    next_char = raw_base[len(prefix)]
                    self.assertTrue(
                        next_char.isspace() or next_char in "&-:([—–,;/|+¿¡",
                        f"Mid-word cut detected at {prefix!r} | next={next_char!r}",
                    )

    def test_apply_matchday_metadata_tiered_budgeting_and_this_and_that_59(self):
        """Tiered budgeting uses full hook, then compact badge (EN/ES/PT), then omits prefix without losing clues."""
        from scripts.video_copy_i18n import format_this_and_that_youtube_title

        dec30_ctx = load_matchday_context_for_date("2026-12-30")
        self.assertIsNotNone(dec30_ctx)

        # 1. This & That #59 on 2026-12-30: full hook overflows 100 chars, so compact badge keeps both clubs intact
        for lang, expected_badge in (
            ("en", "⚔️ MATCHDAY:"),
            ("es", "⚔️ JORNADA:"),
            ("pt", "⚔️ RODADA:"),
        ):
            with self.subTest(lang=lang, tier="compact_badge"):
                base_title = format_this_and_that_youtube_title(
                    "Played for Aston Villa", "Played for Inter", lang=lang
                )
                decorated = apply_matchday_metadata(
                    yt_title=base_title,
                    yt_desc="Base description\n\n#Shorts #football",
                    yt_tags=["Shorts", "football"],
                    ig_caption="Base IG caption",
                    tt_caption="Base TT caption",
                    matchday_context=dec30_ctx,
                    is_matched=True,
                    lang=lang,
                )
                yt_title = decorated["yt_title"]
                self.assertLessEqual(len(yt_title), 100)
                self.assertTrue(yt_title.endswith("#Shorts"))
                self.assertTrue(yt_title.startswith(f"{expected_badge} "), yt_title)
                self.assertIn("Aston Villa", yt_title)
                self.assertIn("Inter", yt_title)
                self.assertNotIn("...", yt_title)
                # Full localized hook & banner still preserved in description, tags, IG, TT
                full_hook = social_uploader_utils.resolve_matchday_hook(dec30_ctx, lang=lang)
                self.assertIn("Aston Villa vs Liverpool", decorated["yt_desc"])
                self.assertIn("AstonVilla", decorated["yt_tags"])
                self.assertTrue(decorated["ig_caption"].startswith(f"{full_hook}\n"))
                self.assertTrue(decorated["tt_caption"].startswith(f"{full_hook}\n"))

        # 2. Very long base title (93 chars): even compact badge overflows, so prefix is omitted from yt_title
        very_long_base = "Name ONE player who played for Wolverhampton Wanderers & played for Nottingham Forest #Shorts"
        self.assertGreater(len(very_long_base), 88)
        self.assertLessEqual(len(very_long_base), 100)
        omitted = apply_matchday_metadata(
            yt_title=very_long_base,
            yt_desc="Base description\n\n#Shorts #football",
            yt_tags=["Shorts", "football"],
            ig_caption="Base IG caption",
            tt_caption="Base TT caption",
            matchday_context=dec30_ctx,
            is_matched=True,
            lang="en",
        )
        self.assertEqual(omitted["yt_title"], very_long_base)
        self.assertLessEqual(len(omitted["yt_title"]), 100)
        self.assertIn("Aston Villa vs Liverpool", omitted["yt_desc"])
        self.assertIn("AstonVilla", omitted["yt_tags"])
        self.assertTrue(omitted["ig_caption"].startswith(f"{dec30_ctx['hook']}\n"))
        self.assertTrue(omitted["tt_caption"].startswith(f"{dec30_ctx['hook']}\n"))

    def test_upcoming_152_matchdays_title_fitting_zero_mid_word_cuts_en_es_pt(self):
        """Sweeps all 152 upcoming matchdays (>= 2026-12-30) across EN, ES, PT with zero mid-word cuts or >100-char titles."""
        from scripts.video_copy_i18n import format_this_and_that_youtube_title

        ledger_path = os.path.join(BASE_DIR, "data", "puzzle_schedule_ledger.json")
        with open(ledger_path, encoding="utf-8") as f:
            ledger = json.load(f)

        upcoming_matchdays = [
            (d, entry["matchday_context"])
            for d, entry in sorted(ledger.items())
            if d >= "2026-12-30" and isinstance(entry.get("matchday_context"), dict)
        ]
        self.assertGreaterEqual(len(upcoming_matchdays), 152)

        sample_titles_by_lang = {
            "en": [
                "WHO AM I? #93 — Guess from 5 Teammates! ⚽ #Shorts",
                format_this_and_that_youtube_title(
                    "Played for Aston Villa", "Played for Inter", lang="en"
                ),
                "Real Madrid vs Atletico Madrid: Who was BETTER in their prime? ⚔️ #Shorts",
                "Name ONE player for Real Madrid & FC Barcelona (No one else will say) ⚽️ #Shorts",
            ],
            "es": [
                "¿QUIÉN SOY? #93 — ¡Adivina con 5 compañeros! ⚽ #Shorts",
                format_this_and_that_youtube_title(
                    "Played for Aston Villa", "Played for Inter", lang="es"
                ),
                "Real Madrid vs Atletico Madrid: ¿Quién fue MEJOR en su prime? ⚔️ #Shorts",
                "Nombra UN jugador de Real Madrid y FC Barcelona (Nadie más lo dirá) ⚽️ #Shorts",
            ],
            "pt": [
                "QUEM SOU EU? #93 — Adivinhe com 5 companheiros! ⚽ #Shorts",
                format_this_and_that_youtube_title(
                    "Played for Aston Villa", "Played for Inter", lang="pt"
                ),
                "Real Madrid vs Atletico Madrid: Quem foi MELHOR no auge? ⚔️ #Shorts",
                "Cite UM jogador de Real Madrid e FC Barcelona (Ninguém mais vai dizer) ⚽️ #Shorts",
            ],
        }

        for date_key, ctx in upcoming_matchdays:
            for lang, base_titles in sample_titles_by_lang.items():
                for base_title in base_titles:
                    decorated = apply_matchday_metadata(
                        yt_title=base_title,
                        matchday_context=ctx,
                        is_matched=True,
                        lang=lang,
                    )
                    yt_title = decorated["yt_title"]
                    self.assertLessEqual(
                        len(yt_title),
                        100,
                        f"{date_key} [{lang}] exceeded 100 chars: {yt_title!r}",
                    )
                    self.assertTrue(
                        yt_title.endswith("#Shorts"),
                        f"{date_key} [{lang}] missing #Shorts: {yt_title!r}",
                    )
                    self.assertNotIn(
                        "...",
                        yt_title,
                        f"{date_key} [{lang}] truncated base title unnecessarily: {yt_title!r}",
                    )


if __name__ == "__main__":
    unittest.main()

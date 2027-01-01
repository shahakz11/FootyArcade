"""Unit tests for scripts/fetch_footballer_broll.py."""

from __future__ import annotations

import csv
import datetime
import json
import os
import tempfile
import unittest
from unittest import mock

from scripts import fetch_footballer_broll as fb
from scripts.broll_manager import PREFERRED_BROLL_HEIGHT, PREFERRED_BROLL_WIDTH


def _make_clean_moving_frames(
    count: int = 5,
    height: int = 80,
    width: int = 45,
) -> list[list[list[float]]]:
    """Builds synthetic moving portrait frames with rich content and no bars/watermarks."""
    frames: list[list[list[float]]] = []
    for t in range(count):
        grid: list[list[float]] = []
        for y in range(height):
            row: list[float] = []
            for x in range(width):
                # Smoothly shifting wave pattern across the entire frame (moving everywhere)
                val = 80.0 + 60.0 * (((x + y + t * 7) % 16) / 15.0)
                row.append(val)
            grid.append(row)
        frames.append(grid)
    return frames


class TestFootballerSourcingAndDeduplication(unittest.TestCase):
    def test_slug_normalization_handles_accents_and_punctuation(self):
        self.assertEqual(fb.player_name_to_slug("Ángel Di María"), "angel_di_maria")
        self.assertEqual(fb.player_name_to_slug("İlkay Gündoğan"), "ilkay_gundogan")
        self.assertEqual(fb.player_name_to_slug("Jürgen Klinsmann"), "jurgen_klinsmann")
        self.assertEqual(fb.player_name_to_slug("Kylian Mbappé"), "kylian_mbappe")
        self.assertEqual(fb.player_name_to_slug("N'Golo Kanté"), "n_golo_kante")
        self.assertEqual(fb.clip_filename_for_slug("kylian_mbappe"), "clip_kylian_mbappe.mp4")
        self.assertEqual(fb.clip_filename_for_slug("kylian_mbappe", 2), "clip_kylian_mbappe_2.mp4")

    def test_parse_players_arg_and_file_deduplicate_accented_variants(self):
        parsed = fb.parse_players_arg("Angel Di Maria, Ángel Di María, Pedri")
        self.assertEqual(parsed, ["Ángel Di María", "Pedri"])

        with tempfile.TemporaryDirectory() as tmpdir:
            pfile = os.path.join(tmpdir, "players.txt")
            with open(pfile, "w", encoding="utf-8") as fh:
                fh.write("# Featured players\n")
                fh.write("Lamine Yamal\n")
                fh.write("Kylian Mbappe, Kylian Mbappé # duplicate variant\n")
                fh.write("\nPedri\n")
            loaded = fb.load_players_file(pfile)
            self.assertEqual(loaded, ["Lamine Yamal", "Kylian Mbappé", "Pedri"])

    def test_existing_broll_slug_deduplication(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            for fname in ("clip_luisdiaz.mp4", "clip_totti2.mp4", "clip_kylian_mbappe.mp4"):
                with open(os.path.join(tmpdir, fname), "wb") as fh:
                    fh.write(b"\x00" * 1024)
            # Temp downloads must be ignored
            with open(os.path.join(tmpdir, "temp_pedri.mp4"), "wb") as fh:
                fh.write(b"\x00" * 1024)

            slugs = fb.discover_existing_broll_slugs(broll_dir=tmpdir)
            self.assertTrue(fb.has_existing_clip("Luis Díaz", slugs))
            self.assertTrue(fb.has_existing_clip("Totti", slugs))
            self.assertTrue(fb.has_existing_clip("Kylian Mbappé", slugs))
            self.assertFalse(fb.has_existing_clip("Pedri", slugs))
            self.assertFalse(fb.has_existing_clip("Lamine Yamal", slugs))

    def test_discover_scheduled_footballers_from_puzzle_csvs_and_ledger(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            os.makedirs(broll_dir, exist_ok=True)
            # Existing clip for João Félix should be filtered out
            with open(os.path.join(broll_dir, "clip_joao_felix.mp4"), "wb") as fh:
                fh.write(b"\x00" * 1024)

            games_json = os.path.join(tmpdir, "games.json")
            with open(games_json, "w", encoding="utf-8") as fh:
                json.dump(
                    [
                        {"id": "played_with", "launchDate": "2026-07-27", "cycleDays": 180},
                        {"id": "teammates", "launchDate": "2026-07-27", "cycleDays": 180},
                    ],
                    fh,
                )

            ledger_path = os.path.join(tmpdir, "ledger.json")
            with open(ledger_path, "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "2026-10-01": {"puzzles": {"played_with": 1, "teammates": 1}},
                        "2026-10-02": {"puzzles": {"played_with": 2, "teammates": 2}},
                    },
                    fh,
                )

            with open(
                os.path.join(tmpdir, "daily_played_with_games.csv"),
                "w",
                newline="",
                encoding="utf-8",
            ) as fh:
                w = csv.writer(fh)
                w.writerow(["game_day", "mystery_player"])
                w.writerow(["1", "João Félix"])
                w.writerow(["2", "Lamine Yamal"])

            with open(
                os.path.join(tmpdir, "daily_teammates_games.csv"),
                "w",
                newline="",
                encoding="utf-8",
            ) as fh:
                w = csv.writer(fh)
                w.writerow(["game_day", "name"])
                w.writerow(["1", "Khvicha Kvaratskhelia"])
                w.writerow(["2", "Pedri"])

            found = fb.discover_scheduled_footballers(
                base_dir=tmpdir,
                broll_dir=broll_dir,
                reference_date=datetime.date(2026, 10, 1),
                days_back=0,
                days_ahead=1,
                games_json_path=games_json,
                ledger_path=ledger_path,
            )
            # João Félix is already in broll_dir -> excluded
            self.assertEqual(found, ["Khvicha Kvaratskhelia", "Lamine Yamal", "Pedri"])

            found_all = fb.discover_scheduled_footballers(
                base_dir=tmpdir,
                broll_dir=broll_dir,
                reference_date=datetime.date(2026, 10, 1),
                days_back=0,
                days_ahead=1,
                include_existing=True,
                games_json_path=games_json,
                ledger_path=ledger_path,
            )
            self.assertEqual(
                found_all,
                ["João Félix", "Khvicha Kvaratskhelia", "Lamine Yamal", "Pedri"],
            )

    def test_load_csv_players_handles_large_json_fields(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "daily_large.csv")
            with open(csv_path, "w", newline="", encoding="utf-8") as fh:
                w = csv.writer(fh)
                w.writerow(["game_day", "target_player", "valid_players"])
                w.writerow(["1", "Ronaldo", "x" * 200_000])
            by_day = fb._load_csv_players_by_day(csv_path, "game_day", "target_player")
            self.assertEqual(by_day, {1: ["Ronaldo"]})


class TestWatermarkMetadataPreFiltering(unittest.TestCase):
    def test_extract_host_strips_only_www_prefix_and_preserves_w_prefixed_domains(self):
        self.assertEqual(fb._extract_host("https://www.wikimedia.org/a"), "wikimedia.org")
        self.assertEqual(fb._extract_host("https://wikimedia.org/a"), "wikimedia.org")
        self.assertEqual(fb._extract_host("https://www.youtube.com/shorts/abc"), "youtube.com")
        self.assertEqual(fb._extract_host("https://weibo.com/u/12345"), "weibo.com")
        self.assertEqual(fb._extract_host("https://www2.example.com/clip"), "www2.example.com")
        self.assertEqual(fb._extract_host("https://WWW.TikTok.com/@user/video/1"), "tiktok.com")
        self.assertEqual(fb._extract_host(""), "")

    def test_accepts_clean_portrait_hd_candidate(self):
        entry = {
            "webpage_url": "https://www.youtube.com/shorts/abc123XYZ",
            "extractor": "youtube",
            "title": "Lamine Yamal training pitch warm up raw footage",
            "description": "Clean vertical warm up drill before matchday.",
            "uploader": "Football Pitch Archive",
            "tags": ["football", "training", "vertical"],
            "width": 1080,
            "height": 1920,
            "duration": 18,
        }
        ok, reason = fb.evaluate_candidate_metadata(entry)
        self.assertTrue(ok, f"Expected clean candidate to pass, got: {reason}")

    def test_rejects_watermarked_domains_and_extractors(self):
        for url in (
            "https://www.tiktok.com/@footy/video/123456",
            "https://www.shutterstock.com/video/clip-12345",
            "https://www.gettyimages.com/detail/video/football/123",
            "https://www.capcut.com/template/123",
        ):
            ok, reason = fb.evaluate_candidate_metadata(
                {
                    "webpage_url": url,
                    "title": "Clean football drill",
                    "width": 1080,
                    "height": 1920,
                    "duration": 12,
                }
            )
            self.assertFalse(ok, f"Expected {url} to be rejected")
            self.assertIn("blocked watermarked domain", reason)

        ok, reason = fb.evaluate_candidate_metadata(
            {
                "webpage_url": "https://example.com/v/1",
                "extractor": "TikTok",
                "title": "Pedri skills",
            }
        )
        self.assertFalse(ok)
        self.assertIn("blocked watermarked extractor", reason)

    def test_rejects_repost_capcut_overlay_and_gameplay_keywords(self):
        bad_entries = [
            {"title": "Pedri insane edit #tiktok repost", "expected": "tiktok_repost"},
            {"title": "Mbappe CapCut Template 2026", "expected": "capcut_template"},
            {
                "title": "Yamal skills with lyrics and subtitles",
                "expected": "text_or_lyrics_overlay",
            },
            {"description": "Follow @footyeditz for more!", "expected": "social_repost_promo"},
            {"tags": ["shutterstock", "football"], "expected": "stock_agency"},
            {"uploader": "KineMaster Footy Edits", "expected": "editor_brand"},
            {"title": "EA FC 25 Mbappé skills gameplay", "expected": "non_match_gameplay"},
            {"title": "Watermarked stock preview clip", "expected": "watermark_notice"},
        ]
        for case in bad_entries:
            entry = {
                "webpage_url": "https://www.youtube.com/shorts/xyz999",
                "title": case.get("title", "Football clip"),
                "description": case.get("description", ""),
                "uploader": case.get("uploader", "FootyCam"),
                "tags": case.get("tags", []),
                "width": 1080,
                "height": 1920,
                "duration": 15,
            }
            ok, reason = fb.evaluate_candidate_metadata(entry)
            self.assertFalse(ok, f"Expected rejection for {case}")
            self.assertIn(case["expected"], reason)

    def test_rejects_landscape_and_low_res_in_metadata(self):
        landscape = {
            "webpage_url": "https://www.youtube.com/watch?v=123",
            "title": "Mbappe training raw",
            "width": 1920,
            "height": 1080,
            "duration": 15,
        }
        ok, reason = fb.evaluate_candidate_metadata(landscape)
        self.assertFalse(ok)
        self.assertIn("not portrait", reason)

        low_res = {
            "webpage_url": "https://www.youtube.com/shorts/123",
            "title": "Mbappe training raw",
            "width": 540,
            "height": 960,
            "duration": 15,
        }
        ok, reason = fb.evaluate_candidate_metadata(low_res)
        self.assertFalse(ok)
        self.assertIn(f"{PREFERRED_BROLL_WIDTH}x{PREFERRED_BROLL_HEIGHT}", reason)


class TestFrameInspection(unittest.TestCase):
    def test_accepts_clean_moving_portrait_frames(self):
        frames = _make_clean_moving_frames()
        ok, reason = fb.analyze_sampled_frames(frames)
        self.assertTrue(ok, f"Expected clean frames to pass, got: {reason}")

    def test_rejects_letterboxing_black_bars(self):
        frames = _make_clean_moving_frames(count=4, height=80, width=45)
        for grid in frames:
            for y in range(10):
                grid[y] = [2.0] * 45
            for y in range(70, 80):
                grid[y] = [2.0] * 45
        ok, reason = fb.analyze_sampled_frames(frames)
        self.assertFalse(ok)
        self.assertIn("letterboxing", reason)

    def test_rejects_pillarboxing_black_bars(self):
        frames = _make_clean_moving_frames(count=4, height=80, width=45)
        for grid in frames:
            for y in range(80):
                for x in range(6):
                    grid[y][x] = 1.0
                for x in range(39, 45):
                    grid[y][x] = 1.0
        ok, reason = fb.analyze_sampled_frames(frames)
        self.assertFalse(ok)
        self.assertIn("pillarboxing", reason)

    def test_rejects_static_corner_watermark_overlay(self):
        frames = _make_clean_moving_frames(count=5, height=80, width=45)
        # Stamp a high-contrast static logo block in the top-right corner across all frames
        for grid in frames:
            for y in range(11):
                for x in range(35, 45):
                    grid[y][x] = 250.0 if (x + y) % 2 == 0 else 10.0
        ok, reason = fb.analyze_sampled_frames(frames)
        self.assertFalse(ok)
        self.assertIn("static corner watermark", reason)
        self.assertIn("top-right", reason)

    def test_rejects_corrupt_blank_and_frozen_streams(self):
        ok, reason = fb.analyze_sampled_frames([])
        self.assertFalse(ok)
        self.assertIn("corrupt", reason)

        black_frames = [[[0.0] * 40 for _ in range(70)] for _ in range(3)]
        ok, reason = fb.analyze_sampled_frames(black_frames)
        self.assertFalse(ok)
        self.assertIn("blank", reason)

        still_frame = _make_clean_moving_frames(count=1, height=70, width=40)[0]
        ok, reason = fb.analyze_sampled_frames([still_frame, still_frame, still_frame])
        self.assertFalse(ok)
        self.assertIn("frozen", reason)


class TestFfmpegCommandsAndPipeline(unittest.TestCase):
    def test_build_trim_ffmpeg_cmd_stream_copy_and_libx264_fallback(self):
        copy_cmd = fb.build_trim_ffmpeg_cmd(
            "/tmp/in.mp4",
            "/tmp/out.mp4",
            max_duration_sec=9.0,
            stream_copy=True,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(copy_cmd[0], "/usr/bin/ffmpeg")
        self.assertIn("-an", copy_cmd)
        self.assertIn("-t", copy_cmd)
        self.assertEqual(copy_cmd[copy_cmd.index("-t") + 1], "9")
        self.assertIn("-c:v", copy_cmd)
        self.assertEqual(copy_cmd[copy_cmd.index("-c:v") + 1], "copy")
        self.assertIn("-movflags", copy_cmd)
        self.assertIn("+faststart", copy_cmd)
        self.assertNotIn("mp4v", copy_cmd)

        encode_cmd = fb.build_trim_ffmpeg_cmd(
            "/tmp/in.webm",
            "/tmp/out.mp4",
            max_duration_sec=8.5,
            stream_copy=False,
            ffmpeg_exe="/usr/bin/ffmpeg",
        )
        self.assertEqual(encode_cmd[encode_cmd.index("-c:v") + 1], "libx264")
        self.assertEqual(encode_cmd[encode_cmd.index("-pix_fmt") + 1], "yuv420p")
        self.assertEqual(encode_cmd[encode_cmd.index("-t") + 1], "8.5")
        self.assertIn("-an", encode_cmd)
        self.assertIn("+faststart", encode_cmd)
        self.assertNotIn("mp4v", encode_cmd)

    def test_trim_and_encode_falls_back_from_copy_to_libx264(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            in_path = os.path.join(tmpdir, "input.mp4")
            out_path = os.path.join(tmpdir, "clip_pedri.mp4")
            with open(in_path, "wb") as fh:
                fh.write(b"fake")

            calls: list[list[str]] = []

            def fake_run(cmd, **_kwargs):
                calls.append(cmd)
                if "copy" in cmd:
                    return mock.Mock(returncode=1, stderr="copy failed")
                # Write valid-sized output on libx264 fallback
                with open(cmd[-1], "wb") as out_fh:
                    out_fh.write(b"\x00" * 150_000)
                return mock.Mock(returncode=0, stderr="")

            with mock.patch.object(fb.subprocess, "run", side_effect=fake_run):
                ok, mode, reason = fb.trim_and_encode_clip(
                    in_path,
                    out_path,
                    max_duration_sec=9.0,
                    codec_name="h264",
                    ffmpeg_exe="ffmpeg",
                )

            self.assertTrue(ok, reason)
            self.assertEqual(mode, "libx264")
            self.assertEqual(len(calls), 2)
            self.assertIn("copy", calls[0])
            self.assertIn("libx264", calls[1])
            self.assertTrue(os.path.exists(out_path))

    def test_cli_dry_run_writes_json_summary_without_downloading(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            os.makedirs(broll_dir, exist_ok=True)
            with open(os.path.join(broll_dir, "clip_pedri.mp4"), "wb") as fh:
                fh.write(b"\x00" * 1024)
            summary_path = os.path.join(tmpdir, "summary.json")

            with mock.patch.object(fb, "search_ytdlp_candidates") as mock_search:
                rc = fb.main(
                    [
                        "--players",
                        "Pedri, Lamine Yamal",
                        "--broll-dir",
                        broll_dir,
                        "--manifest",
                        os.path.join(tmpdir, "manifest.json"),
                        "--dry-run",
                        "--json-summary",
                        summary_path,
                    ]
                )

            self.assertEqual(rc, 0)
            mock_search.assert_not_called()
            with open(summary_path, encoding="utf-8") as fh:
                data = json.load(fh)
            self.assertTrue(data["dry_run"])
            self.assertEqual(len(data["skipped_existing"]), 1)
            self.assertEqual(data["skipped_existing"][0]["slug"], "pedri")
            self.assertEqual(len(data["planned_queries"]), 1)
            self.assertEqual(data["planned_queries"][0]["target_filename"], "clip_lamine_yamal.mp4")

    def test_pipeline_cleans_up_temp_files_on_frame_rejection(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            manifest_path = os.path.join(tmpdir, "manifest.json")
            created_temp_dirs: list[str] = []

            real_mkdtemp = tempfile.mkdtemp

            def track_mkdtemp(*args, **kwargs):
                d = real_mkdtemp(*args, **kwargs)
                created_temp_dirs.append(d)
                return d

            def fake_download(_url, temp_dir, **_kwargs):
                p = os.path.join(temp_dir, "candidate_1.mp4")
                with open(p, "wb") as fh:
                    fh.write(b"fake video bytes")
                return p

            clean_candidate = {
                "webpage_url": "https://www.youtube.com/shorts/clean1",
                "extractor": "youtube",
                "title": "Lamine Yamal training raw",
                "width": 1080,
                "height": 1920,
                "duration": 15,
            }

            with (
                mock.patch.object(fb.tempfile, "mkdtemp", side_effect=track_mkdtemp),
                mock.patch.object(fb, "search_ytdlp_candidates", return_value=[clean_candidate]),
                mock.patch.object(fb, "download_candidate_video", side_effect=fake_download),
                mock.patch.object(
                    fb,
                    "probe_video_stream",
                    return_value={"width": 1080, "height": 1920, "codec_name": "h264"},
                ),
                mock.patch.object(
                    fb,
                    "inspect_video_frames",
                    return_value=(False, "letterboxing black bars detected"),
                ),
            ):
                report = fb.run_pipeline(
                    ["Lamine Yamal"],
                    broll_dir=broll_dir,
                    manifest_path=manifest_path,
                    limit=1,
                )

            self.assertEqual(len(report.accepted), 0)
            self.assertEqual(len(report.rejected), 1)
            self.assertIn("letterboxing", report.rejected[0]["reason"])
            self.assertTrue(created_temp_dirs)
            for d in created_temp_dirs:
                self.assertFalse(os.path.exists(d), f"Temp dir {d} was not cleaned up")
            self.assertEqual(os.listdir(broll_dir), [])

    def test_search_and_download_pass_cookies_record_errors_and_redact_paths(self):
        secret_cookie_path = "/tmp/runner_secret_ytdlp_cookies_98765.txt"
        captured_cmds: list[list[str]] = []

        def fake_run(cmd, **_kwargs):
            captured_cmds.append(cmd)
            return mock.Mock(
                returncode=1,
                stdout="",
                stderr=(
                    f"ERROR: [youtube] Failed with --cookies {secret_cookie_path}: "
                    "Sign in to confirm you're not a bot. Cookie: SID=supersecret123"
                ),
            )

        search_errors: list[str] = []
        with (
            mock.patch.dict(os.environ, {fb.YTDLP_COOKIES_ENV_VAR: secret_cookie_path}),
            mock.patch.object(fb.subprocess, "run", side_effect=fake_run),
        ):
            candidates = fb.search_ytdlp_candidates("Lamine Yamal football", errors=search_errors)

        self.assertEqual(candidates, [])
        self.assertEqual(len(search_errors), 1)
        self.assertIn("--cookies", captured_cmds[0])
        self.assertEqual(
            captured_cmds[0][captured_cmds[0].index("--cookies") + 1],
            secret_cookie_path,
        )
        self.assertNotIn(secret_cookie_path, search_errors[0])
        self.assertNotIn("runner_secret_ytdlp_cookies_98765.txt", search_errors[0])
        self.assertNotIn("SID=supersecret123", search_errors[0])
        self.assertIn("[REDACTED_COOKIES_PATH]", search_errors[0])

        dl_errors: list[str] = []
        with tempfile.TemporaryDirectory() as tmpdir:
            with mock.patch.object(fb.subprocess, "run", side_effect=fake_run):
                result = fb.download_candidate_video(
                    "https://www.youtube.com/shorts/abc123",
                    tmpdir,
                    cookies_file=secret_cookie_path,
                    errors=dl_errors,
                )

        self.assertIsNone(result)
        self.assertEqual(len(dl_errors), 1)
        self.assertIn("--cookies", captured_cmds[1])
        self.assertNotIn(secret_cookie_path, dl_errors[0])
        self.assertNotIn("SID=supersecret123", dl_errors[0])
        self.assertIn("[REDACTED_COOKIES_PATH]", dl_errors[0])

    def test_circuit_breaker_stops_early_after_consecutive_blocking_failures(self):
        players = [
            "Lamine Yamal",
            "Pedri",
            "Jude Bellingham",
            "Bukayo Saka",
            "Florian Wirtz",
            "Jamal Musiala",
        ]
        call_count = 0

        def fake_run(cmd, **_kwargs):
            nonlocal call_count
            call_count += 1
            return mock.Mock(
                returncode=1,
                stdout="",
                stderr="ERROR: [youtube] HTTP Error 429: Too Many Requests",
            )

        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            manifest_path = os.path.join(tmpdir, "manifest.json")
            with mock.patch.object(fb.subprocess, "run", side_effect=fake_run):
                report = fb.run_pipeline(
                    players,
                    broll_dir=broll_dir,
                    manifest_path=manifest_path,
                    limit=5,
                    max_consecutive_blocking_failures=3,
                )

        # Must stop after 3 players (1 failing query each) instead of 6 players * 3 queries = 18
        self.assertEqual(call_count, 3)
        self.assertEqual(len(report.accepted), 0)
        self.assertTrue(any("circuit breaker tripped" in err for err in report.errors))

    def test_main_returns_nonzero_on_errors_or_zero_accepted_clips_in_live_run(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            manifest_path = os.path.join(tmpdir, "manifest.json")
            summary_path = os.path.join(tmpdir, "summary.json")
            secret_cookie_path = "/tmp/secret_live_cookies_42.txt"

            def fake_run_bot_block(_cmd, **_kwargs):
                return mock.Mock(
                    returncode=1,
                    stdout="",
                    stderr=(
                        f"ERROR: --cookies {secret_cookie_path}: "
                        "Sign in to confirm you're not a bot"
                    ),
                )

            with mock.patch.object(fb.subprocess, "run", side_effect=fake_run_bot_block):
                rc_err = fb.main(
                    [
                        "--players",
                        "Lamine Yamal, Pedri, Bukayo Saka, Florian Wirtz",
                        "--broll-dir",
                        broll_dir,
                        "--manifest",
                        manifest_path,
                        "--cookies",
                        secret_cookie_path,
                        "--json-summary",
                        summary_path,
                    ]
                )

            self.assertEqual(rc_err, 1)
            with open(summary_path, encoding="utf-8") as fh:
                summary_data = json.load(fh)
            self.assertTrue(summary_data["errors"])
            for err in summary_data["errors"]:
                self.assertNotIn(secret_cookie_path, err)

            # Live run with 0 yt-dlp errors but 0 accepted clips across eligible players -> exit 1
            with mock.patch.object(fb, "search_ytdlp_candidates", return_value=[]):
                rc_zero = fb.main(
                    [
                        "--players",
                        "Lamine Yamal",
                        "--broll-dir",
                        broll_dir,
                        "--manifest",
                        manifest_path,
                        "--json-summary",
                        summary_path,
                    ]
                )

            self.assertEqual(rc_zero, 1)
            with open(summary_path, encoding="utf-8") as fh:
                zero_data = json.load(fh)
            self.assertTrue(
                any("zero footballer b-roll clips accepted" in err for err in zero_data["errors"])
            )


def _make_textured_photo(height: int = 80, width: int = 45) -> list[list[float]]:
    """Builds a rich non-periodic 2D textured photo (simulating a footballer portrait)."""
    import math

    grid: list[list[float]] = []
    for y in range(height):
        row: list[float] = []
        for x in range(width):
            # Layered blobs + smooth gradients + sharp jersey-like edges
            val = (
                110.0
                + 45.0 * math.sin(x * 0.27) * math.cos(y * 0.19)
                + 35.0 * math.cos((x - 18) * 0.14 + (y - 35) * 0.11)
            )
            if 14 <= x <= 30 and 22 <= y <= 55:
                val += 40.0
            if (x - 22) ** 2 + (y - 16) ** 2 <= 36:
                val = 210.0
            row.append(max(20.0, min(240.0, val)))
        grid.append(row)
    return grid


def _warp_photo_ken_burns(
    photo: list[list[float]],
    *,
    scale: float = 1.0,
    dx: float = 0.0,
    dy: float = 0.0,
) -> list[list[float]]:
    """Applies a pure 2D zoom + pan Ken Burns transform to a still photo."""
    h = len(photo)
    w = len(photo[0])
    cy = (h - 1) * 0.5
    cx = (w - 1) * 0.5
    inv_s = 1.0 / scale
    out: list[list[float]] = []
    for y in range(h):
        row: list[float] = []
        for x in range(w):
            sy = cy + (y - cy - dy) * inv_s
            sx = cx + (x - cx - dx) * inv_s
            row.append(fb._bilinear_sample(photo, sy, sx))
        out.append(row)
    return out


def _make_real_dynamic_action_frames(
    count: int = 5, height: int = 80, width: int = 45
) -> list[list[list[float]]]:
    """
    Simulates genuine on-pitch football action: a moving pitch/crowd camera view with
    an independently moving player silhouette and ball moving in opposite/non-rigid
    trajectories so no single global zoom/pan can cancel the motion.
    """
    frames: list[list[list[float]]] = []
    for t in range(count):
        # Moving stadium pitch/crowd background (prevents false static corner watermark)
        bg = [
            [90.0 + 40.0 * (((x + y + t * 5) % 14) / 13.0) for x in range(width)]
            for y in range(height)
        ]
        px = 8 + t * 6
        py = 22 + (t % 2) * 5
        bx = 36 - t * 6
        by = 60 - t * 6
        for y in range(height):
            for x in range(width):
                # Player body moving right
                if px <= x <= px + 10 and py <= y <= py + 22:
                    bg[y][x] = 235.0 if ((x + y + t * 3) % 4 < 2) else 35.0
                # Football moving left & up
                if (x - bx) ** 2 + (y - by) ** 2 <= 16:
                    bg[y][x] = 245.0
        frames.append(bg)
    return frames


class TestKenBurnsAndActionContentFiltering(unittest.TestCase):
    def test_rejects_ken_burns_zoom_only_video(self):
        photo = _make_textured_photo(height=80, width=45)
        frames = [
            _warp_photo_ken_burns(photo, scale=1.0 + 0.04 * t, dx=0.0, dy=0.0) for t in range(5)
        ]
        ok, reason = fb.analyze_sampled_frames(frames)
        self.assertFalse(ok, "Expected zoom-only Ken Burns video to be rejected")
        self.assertIn("Ken Burns", reason)

    def test_rejects_ken_burns_zoom_and_pan_video(self):
        photo = _make_textured_photo(height=80, width=45)
        frames = [
            _warp_photo_ken_burns(photo, scale=1.0 + 0.03 * t, dx=0.9 * t, dy=-0.6 * t)
            for t in range(5)
        ]
        ok, reason = fb.analyze_sampled_frames(frames)
        self.assertFalse(ok, "Expected zoom+pan Ken Burns video to be rejected")
        self.assertIn("Ken Burns", reason)

    def test_rejects_multi_photo_ken_burns_slideshow(self):
        photo_a = _make_textured_photo(height=80, width=45)
        # Second distinct photo (inverted brightness)
        photo_b = [[255.0 - val for val in row] for row in photo_a]
        frames = [
            _warp_photo_ken_burns(photo_a, scale=1.0, dx=0.0, dy=0.0),
            _warp_photo_ken_burns(photo_a, scale=1.04, dx=0.5, dy=0.0),
            _warp_photo_ken_burns(photo_b, scale=1.0, dx=0.0, dy=0.0),
            _warp_photo_ken_burns(photo_b, scale=1.04, dx=-0.5, dy=0.0),
            _warp_photo_ken_burns(photo_b, scale=1.08, dx=-1.0, dy=0.0),
        ]
        ok, reason = fb.analyze_sampled_frames(frames)
        self.assertFalse(ok, "Expected multi-photo Ken Burns slideshow to be rejected")
        self.assertIn("Ken Burns", reason)

    def test_accepts_real_dynamic_football_action_motion(self):
        frames = _make_real_dynamic_action_frames(count=5, height=80, width=45)
        ok, reason = fb.analyze_sampled_frames(frames)
        self.assertTrue(ok, f"Expected real dynamic action frames to pass, got: {reason}")

    def test_rejects_interviews_podcasts_slideshows_gaming_and_unrelated_footage(self):
        bad_cases = [
            (
                {"title": "Kylian Mbappe post-match interview about Real Madrid"},
                "talking_head_or_interview",
            ),
            (
                {"title": "Lamine Yamal speaks on Champions League studio talk"},
                "talking_head_or_interview",
            ),
            (
                {"title": "Pedri photo dump slideshow 2026"},
                "static_slideshow_or_photo",
            ),
            (
                {"title": "Erling Haaland 4K wallpaper portrait photo"},
                "static_slideshow_or_photo",
            ),
            (
                {"title": "Jude Bellingham FIFA 25 career mode pack opening"},
                "non_match_gameplay",
            ),
            (
                {"title": "Football Manager 26 wonderkid tier list"},
                "non_match_gameplay",
            ),
            (
                {"title": "Erling Haaland luxury car collection house tour"},
                "non_action_graphic_or_lifestyle",
            ),
            (
                {"title": "Cooking pasta in Madrid travel vlog", "tags": ["food", "vlog"]},
                "unrelated non-football content",
            ),
        ]
        for overrides, expected_substr in bad_cases:
            entry = {
                "webpage_url": "https://www.youtube.com/shorts/action999",
                "extractor": "youtube",
                "title": overrides.get("title", "Football clip"),
                "description": overrides.get("description", ""),
                "uploader": "SportsCam",
                "tags": overrides.get("tags", []),
                "width": 1080,
                "height": 1920,
                "duration": 18,
            }
            ok, reason = fb.evaluate_candidate_metadata(entry)
            self.assertFalse(ok, f"Expected rejection for {overrides}")
            self.assertIn(expected_substr, reason)

    def test_prefers_genuine_football_action_moments_in_ranking(self):
        goal_clip = {
            "title": "Lamine Yamal insane dribble and goal celebration Champions League highlights",
            "description": "Match footage on pitch",
            "tags": ["football", "goal", "skills"],
            "duration": 22,
        }
        generic_clip = {
            "title": "Lamine Yamal stadium tunnel walk football",
            "description": "Pre match",
            "tags": ["football"],
            "duration": 90,
        }
        self.assertGreater(
            fb.score_football_action_candidate(goal_clip),
            fb.score_football_action_candidate(generic_clip),
        )


class TestPeakMarketValueAndOneClipPerPlayer(unittest.TestCase):
    def test_peak_market_value_strictly_greater_than_50m_boundaries(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            catalog_path = os.path.join(tmpdir, "all_players.json")
            with open(catalog_path, "w", encoding="utf-8") as fh:
                json.dump(
                    [
                        {"player_id": 1, "Name": "Exact Fifty", "MarketValue": 50_000_000},
                        {"player_id": 2, "Name": "Fifty Point One", "MarketValue": 50_100_000},
                        {"player_id": 3, "Name": "Fifty One Star", "MarketValue": 51_000_000},
                        {"player_id": 4, "Name": "Forty Five", "MarketValue": 45_000_000},
                        {"player_id": 5, "Name": "Zero Value", "MarketValue": 0},
                        {"player_id": 6, "Name": "Null Value", "MarketValue": None},
                        # Homonym pair: lower value first, higher value second -> max(85M) wins
                        {"player_id": 7, "Name": "Luis Díaz", "MarketValue": 0},
                        {"player_id": 8, "Name": "Luis Díaz", "MarketValue": 85_000_000},
                    ],
                    fh,
                )

            eligible, excluded = fb.filter_players_by_peak_market_value(
                [
                    "Exact Fifty",
                    "Fifty Point One",
                    "Fifty One Star",
                    "Forty Five",
                    "Zero Value",
                    "Null Value",
                    "Unknown Missing Player",
                    "Luis Diaz",
                ],
                players_catalog_path=catalog_path,
            )
            self.assertEqual(eligible, ["Fifty Point One", "Fifty One Star", "Luis Diaz"])
            excluded_names = [item["player"] for item in excluded]
            self.assertEqual(
                excluded_names,
                ["Exact Fifty", "Forty Five", "Zero Value", "Null Value", "Unknown Missing Player"],
            )

    def test_discover_scheduled_footballers_excludes_players_at_or_below_50m(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            os.makedirs(broll_dir, exist_ok=True)
            catalog_path = os.path.join(tmpdir, "all_players.json")
            with open(catalog_path, "w", encoding="utf-8") as fh:
                json.dump(
                    [
                        {"player_id": 1, "Name": "Boundary Fifty", "MarketValue": 50_000_000},
                        {"player_id": 2, "Name": "Under Fifty", "MarketValue": 45_000_000},
                        {"player_id": 3, "Name": "Star Above Fifty", "MarketValue": 55_000_000},
                    ],
                    fh,
                )
            games_json = os.path.join(tmpdir, "games.json")
            with open(games_json, "w", encoding="utf-8") as fh:
                json.dump(
                    [
                        {"id": "played_with", "launchDate": "2026-07-27", "cycleDays": 180},
                        {"id": "teammates", "launchDate": "2026-07-27", "cycleDays": 180},
                    ],
                    fh,
                )
            ledger_path = os.path.join(tmpdir, "ledger.json")
            with open(ledger_path, "w", encoding="utf-8") as fh:
                json.dump(
                    {
                        "2026-10-01": {"puzzles": {"played_with": 1, "teammates": 1}},
                        "2026-10-02": {"puzzles": {"played_with": 2, "teammates": 2}},
                    },
                    fh,
                )
            with open(
                os.path.join(tmpdir, "daily_played_with_games.csv"),
                "w",
                newline="",
                encoding="utf-8",
            ) as fh:
                w = csv.writer(fh)
                w.writerow(["game_day", "mystery_player"])
                w.writerow(["1", "Boundary Fifty"])
                w.writerow(["2", "Star Above Fifty"])
            with open(
                os.path.join(tmpdir, "daily_teammates_games.csv"),
                "w",
                newline="",
                encoding="utf-8",
            ) as fh:
                w = csv.writer(fh)
                w.writerow(["game_day", "name"])
                w.writerow(["1", "Under Fifty"])
                w.writerow(["2", "Missing From Catalog"])

            found = fb.discover_scheduled_footballers(
                base_dir=tmpdir,
                broll_dir=broll_dir,
                reference_date=datetime.date(2026, 10, 1),
                days_back=0,
                days_ahead=1,
                games_json_path=games_json,
                ledger_path=ledger_path,
                players_catalog_path=catalog_path,
            )
            self.assertEqual(found, ["Star Above Fifty"])

    def test_pipeline_enforces_max_one_clip_per_player_and_skips_below_50m(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            manifest_path = os.path.join(tmpdir, "manifest.json")
            catalog_path = os.path.join(tmpdir, "all_players.json")
            with open(catalog_path, "w", encoding="utf-8") as fh:
                json.dump(
                    [
                        {"player_id": 1, "Name": "Lamine Yamal", "MarketValue": 200_000_000},
                        {"player_id": 2, "Name": "Boundary Fifty", "MarketValue": 50_000_000},
                    ],
                    fh,
                )

            candidates = [
                {
                    "webpage_url": f"https://www.youtube.com/shorts/yamal_{i}",
                    "extractor": "youtube",
                    "title": f"Lamine Yamal goal dribble football highlights #{i}",
                    "width": 1080,
                    "height": 1920,
                    "duration": 15,
                }
                for i in range(1, 4)
            ]

            def fake_download(url, temp_dir, **_kwargs):
                vid_id = url.rsplit("/", 1)[-1]
                p = os.path.join(temp_dir, f"candidate_{vid_id}.mp4")
                with open(p, "wb") as fh:
                    fh.write(b"fake video bytes")
                return p

            def fake_trim(_inp, out_path, **_kwargs):
                with open(out_path, "wb") as fh:
                    fh.write(b"\x00" * 150_000)
                return (True, "copy", "ok")

            with (
                mock.patch.object(fb, "search_ytdlp_candidates", return_value=candidates),
                mock.patch.object(fb, "download_candidate_video", side_effect=fake_download),
                mock.patch.object(
                    fb,
                    "probe_video_stream",
                    return_value={"width": 1080, "height": 1920, "codec_name": "h264"},
                ),
                mock.patch.object(fb, "inspect_video_frames", return_value=(True, "ok")),
                mock.patch.object(fb, "trim_and_encode_clip", side_effect=fake_trim),
            ):
                # Even if caller passes max_per_player=3, strictly cap at 1 clip per player
                report = fb.run_pipeline(
                    ["Lamine Yamal", "Boundary Fifty"],
                    broll_dir=broll_dir,
                    manifest_path=manifest_path,
                    limit=5,
                    max_per_player=3,
                    players_catalog_path=catalog_path,
                )

            self.assertEqual(len(report.accepted), 1)
            self.assertEqual(report.accepted[0]["player"], "Lamine Yamal")
            self.assertEqual(len(report.skipped_market_value), 1)
            self.assertEqual(report.skipped_market_value[0]["player"], "Boundary Fifty")
            self.assertEqual(os.listdir(broll_dir), ["clip_lamine_yamal.mp4"])

    def test_wikimedia_player_queries_cap_at_one_clip_per_player_and_dedupe_ytdlp(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            manifest_path = os.path.join(tmpdir, "manifest.json")
            catalog_path = os.path.join(tmpdir, "all_players.json")
            with open(catalog_path, "w", encoding="utf-8") as fh:
                json.dump(
                    [{"player_id": 1, "Name": "Alexander Isak", "MarketValue": 140_000_000}],
                    fh,
                )

            wiki_cands = [
                {
                    "source": "wikimedia",
                    "media_type": "video",
                    "slug": f"wikimedia_isak_goal_{i}",
                    "label": f"Alexander Isak goal {i}.mp4",
                    "download_url": f"https://upload.wikimedia.org/isak_{i}.mp4",
                    "source_url": f"https://commons.wikimedia.org/wiki/File:Isak_{i}.mp4",
                    "width": 1080,
                    "height": 1920,
                    "license": "CC BY 4.0",
                    "attribution": "Wiki Sports",
                    "metadata": {"title": f"Alexander Isak goal {i}", "description": "Match goal"},
                }
                for i in range(1, 4)
            ]

            def fake_dl(_url, dest):
                with open(dest, "wb") as fh:
                    fh.write(b"\x00" * 150_000)

            def fake_trim(_inp, out_path, **_kwargs):
                with open(out_path, "wb") as fh:
                    fh.write(b"\x00" * 150_000)
                return (True, "copy", "ok")

            def fake_wiki_search(query, **_kwargs):
                return wiki_cands if "Alexander Isak" in query else []

            with (
                mock.patch.object(fb, "search_wikimedia_candidates", side_effect=fake_wiki_search),
                mock.patch.object(fb, "_download_http_stream", side_effect=fake_dl),
                mock.patch.object(
                    fb,
                    "probe_video_stream",
                    return_value={"width": 1080, "height": 1920, "codec_name": "h264"},
                ),
                mock.patch.object(fb, "inspect_video_frames", return_value=(True, "ok")),
                mock.patch.object(fb, "trim_and_encode_clip", side_effect=fake_trim),
                mock.patch.object(fb, "search_ytdlp_candidates") as mock_ytdlp,
            ):
                report = fb.run_pipeline(
                    ["Alexander Isak"],
                    broll_dir=broll_dir,
                    manifest_path=manifest_path,
                    limit=5,
                    max_per_player=3,
                    sources=("wikimedia", "ytdlp"),
                    players_catalog_path=catalog_path,
                )

            self.assertEqual(len(report.accepted), 1)
            self.assertEqual(report.accepted[0]["player"], "Alexander Isak")
            self.assertEqual(report.accepted[0]["slug"], "alexander_isak")
            # ytdlp must skip Alexander Isak because Wikimedia already saved 1 clip for him
            mock_ytdlp.assert_not_called()

    def test_cli_rejects_max_per_player_greater_than_one_and_workflow_enforces_one(self):
        with self.assertRaises(SystemExit) as ctx:
            fb.main(["--players", "Lamine Yamal", "--max-per-player", "2", "--dry-run"])
        self.assertEqual(ctx.exception.code, 2)

        workflow_path = os.path.join(
            fb.BASE_DIR, ".github", "workflows", "fetch_footballer_broll.yml"
        )
        with open(workflow_path, encoding="utf-8") as fh:
            wf_text = fh.read()
        self.assertIn("--max-per-player 1", wf_text)
        self.assertIn("--min-peak-market-value 50000000", wf_text)
        self.assertIn('(must be 1)"', wf_text)

    def test_main_multi_source_attempts_cookieless_ytdlp_and_trips_blocking_circuit_breaker(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            manifest_path = os.path.join(tmpdir, "manifest.json")
            summary_path = os.path.join(tmpdir, "summary.json")
            searched_queries: list[str] = []

            def fake_blocked_search(query, *, errors=None, **_kwargs):
                searched_queries.append(query)
                if errors is not None:
                    errors.append("ERROR: Sign in to confirm you're not a bot")
                return []

            with (
                mock.patch.dict(
                    os.environ,
                    {"PEXELS_API_KEY": "", "PIXABAY_API_KEY": "", "YTDLP_COOKIES_FILE": ""},
                    clear=False,
                ),
                mock.patch.object(fb, "search_wikimedia_candidates", return_value=[]),
                mock.patch.object(fb, "search_ytdlp_candidates", side_effect=fake_blocked_search),
            ):
                rc = fb.main(
                    [
                        "--players",
                        "Lamine Yamal, Pedri, Bukayo Saka, Jude Bellingham",
                        "--limit",
                        "3",
                        "--sources",
                        "pexels,pixabay,wikimedia,ytdlp",
                        "--min-peak-market-value",
                        "0",
                        "--broll-dir",
                        broll_dir,
                        "--manifest",
                        manifest_path,
                        "--json-summary",
                        summary_path,
                    ]
                )

            self.assertEqual(rc, 1)
            # Circuit breaker trips after 3 consecutive blocked players (4th player is not queried)
            self.assertEqual(len(searched_queries), fb.DEFAULT_MAX_CONSECUTIVE_BLOCKING_FAILURES)
            with open(summary_path, encoding="utf-8") as fh:
                summary = json.load(fh)
            self.assertEqual(summary["source_counts"]["ytdlp"]["errors"], 3)
            self.assertTrue(
                any("circuit breaker tripped" in err for err in summary.get("errors", []))
            )


if __name__ == "__main__":
    unittest.main()

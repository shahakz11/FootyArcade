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


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""
Offline unit tests for the multi-source royalty-free B-roll & audio pipeline:
- Pexels & Pixabay multi-source adapters (missing-key skip, secret redaction, off-brand rejection)
- Wikimedia Commons CC0/CC-BY license filtering, attribution manifest, video
- Procedural pitch & stadium floodlight fallback generation and command structure
- Royalty-free audio ingestion & -14 LUFS normalization (Pixabay, Wikimedia, procedural, SFX/size/duration guards)
- broll_manager.py and audio_manager.py 10-slot same-day non-repeat, source quota balancing, and pool health warnings
"""

from __future__ import annotations

import email.message
import io
import json
import os
import struct
import sys
import tempfile
import unittest
import urllib.error
import urllib.parse
import wave
from contextlib import redirect_stdout
from unittest import mock

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

from scripts import audio_manager, broll_manager, fetch_audio, fetch_footballer_broll as fb  # noqa: E402
from scripts import procedural_broll  # noqa: E402


def _make_mp4_box(box_type: bytes, payload: bytes) -> bytes:
    return struct.pack(">I4s", 8 + len(payload), box_type) + payload


def _make_synthetic_mp4(width: int = 720, height: int = 1280, min_size: int = 120_000) -> bytes:
    matrix = (1 << 16, 0, 0, 0, 1 << 16, 0, 0, 0, 1 << 30)
    tkhd = _make_mp4_box(
        b"tkhd",
        bytes([0])
        + (b"\x00" * 39)
        + struct.pack(">9i", *matrix)
        + struct.pack(">II", width << 16, height << 16),
    )
    hdlr = _make_mp4_box(b"hdlr", (b"\x00" * 8) + b"vide" + (b"\x00" * 12))
    mdia = _make_mp4_box(b"mdia", hdlr)
    trak = _make_mp4_box(b"trak", tkhd + mdia)
    moov = _make_mp4_box(b"moov", trak)
    ftyp = _make_mp4_box(b"ftyp", b"isom\x00\x00\x02\x00isom")
    pad_len = max(0, min_size - len(ftyp) - len(moov) - 8)
    mdat = _make_mp4_box(b"mdat", b"\x00" * pad_len)
    return ftyp + moov + mdat


def _write_wav(path: str, duration_sec: float = 8.0, sample_rate: int = 22050) -> None:
    n_frames = int(round(duration_sec * sample_rate))
    with wave.open(path, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(b"\x00\x00" * n_frames)


class TestPexelsPixabayAdapters(unittest.TestCase):
    def test_missing_api_keys_gracefully_skip_without_errors(self):
        with (
            tempfile.TemporaryDirectory() as tmpdir,
            mock.patch.dict(os.environ, {"PEXELS_API_KEY": "", "PIXABAY_API_KEY": ""}, clear=False),
            mock.patch.object(fb, "_fetch_json") as mock_fetch,
        ):
            report = fb.run_pipeline(
                [],
                broll_dir=tmpdir,
                manifest_path=os.path.join(tmpdir, "manifest.json"),
                limit=3,
                sources=("pexels", "pixabay"),
            )
            mock_fetch.assert_not_called()
            self.assertEqual(report.accepted, [])
            self.assertEqual(report.errors, [])
            self.assertEqual(report.source_counts["pexels"]["skipped"], 1)
            self.assertEqual(report.source_counts["pixabay"]["skipped"], 1)

    def test_pexels_adapter_filters_off_brand_and_redacts_api_key_on_error(self):
        secret_key = "pexels_super_secret_token_999"
        err_list: list[str] = []
        with mock.patch.object(
            fb,
            "_fetch_json",
            side_effect=urllib.error.URLError(f"HTTP 429 Authorization: {secret_key}"),
        ):
            cands = fb.search_pexels_candidates(
                "football stadium", api_key=secret_key, errors=err_list
            )
        self.assertEqual(cands, [])
        self.assertEqual(len(err_list), 1)
        self.assertNotIn(secret_key, err_list[0])
        self.assertIn("[REDACTED", err_list[0])

        payload = {
            "videos": [
                {
                    "id": 101,
                    "url": "https://www.pexels.com/video/beach-soccer-101/",
                    "user": {"name": "BeachCam"},
                    "video_files": [
                        {
                            "link": "https://cdn.pexels.com/101.mp4",
                            "file_type": "video/mp4",
                            "width": 1080,
                            "height": 1920,
                        }
                    ],
                },
                {
                    "id": 202,
                    "url": "https://www.pexels.com/video/stadium-training-202/",
                    "user": {"name": "PitchPro"},
                    "video_files": [
                        {
                            "link": "https://cdn.pexels.com/202.mp4",
                            "file_type": "video/mp4",
                            "width": 1080,
                            "height": 1920,
                        }
                    ],
                },
            ]
        }
        with mock.patch.object(fb, "_fetch_json", return_value=payload):
            cands = fb.search_pexels_candidates("football stadium", api_key=secret_key)
        self.assertEqual(len(cands), 1)
        self.assertEqual(cands[0]["slug"], "pexels_202")
        self.assertEqual(cands[0]["source"], "pexels")

    def test_pixabay_adapter_ingests_clean_clip_and_redacts_key_param(self):
        secret_key = "pixabay_secret_key_777"
        err_list: list[str] = []
        with mock.patch.object(
            fb,
            "_fetch_json",
            side_effect=urllib.error.URLError(
                f"failed https://pixabay.com/api/videos/?key={secret_key}&q=soccer"
            ),
        ):
            cands = fb.search_pixabay_candidates(
                "soccer pitch", api_key=secret_key, errors=err_list
            )
        self.assertEqual(cands, [])
        self.assertNotIn(secret_key, err_list[0])

        payload = {
            "hits": [
                {
                    "id": 505,
                    "tags": "foosball, table football",
                    "pageURL": "https://pixabay.com/videos/505/",
                    "user": "GameRoom",
                    "videos": {
                        "large": {
                            "url": "https://cdn.pixabay.com/505.mp4",
                            "width": 1080,
                            "height": 1920,
                        }
                    },
                },
                {
                    "id": 606,
                    "tags": "football, stadium, grass",
                    "pageURL": "https://pixabay.com/videos/606/",
                    "user": "StadiumLens",
                    "videos": {
                        "large": {
                            "url": "https://cdn.pixabay.com/606.mp4",
                            "width": 720,
                            "height": 1280,
                        }
                    },
                },
            ]
        }
        with tempfile.TemporaryDirectory() as tmpdir:
            manifest_path = os.path.join(tmpdir, "manifest.json")

            def fake_dl(_url, dest):
                with open(dest, "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))

            def fake_trim(_inp, out, **_kwargs):
                with open(out, "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))
                return (True, "libx264", "ok")

            with (
                mock.patch.object(fb, "_fetch_json", return_value=payload),
                mock.patch.object(fb, "_download_http_stream", side_effect=fake_dl),
                mock.patch.object(
                    fb,
                    "probe_video_stream",
                    return_value={"width": 720, "height": 1280, "codec_name": "h264"},
                ),
                mock.patch.object(fb, "inspect_video_frames", return_value=(True, "ok")),
                mock.patch.object(fb, "trim_and_encode_clip", side_effect=fake_trim),
            ):
                report = fb.run_pipeline(
                    [],
                    broll_dir=tmpdir,
                    manifest_path=manifest_path,
                    limit=1,
                    sources=("pixabay",),
                    pixabay_api_key=secret_key,
                )

            self.assertEqual(len(report.accepted), 1)
            self.assertEqual(report.accepted[0]["source"], "pixabay")
            self.assertEqual(report.source_counts["pixabay"]["accepted"], 1)
            self.assertTrue(os.path.exists(os.path.join(tmpdir, "clip_pixabay_606.mp4")))


class TestWikimediaCommonsAdapter(unittest.TestCase):
    def test_license_filtering_accepts_cc0_and_cc_by_and_rejects_nc_nd(self):
        self.assertTrue(fb.is_allowed_wikimedia_license("CC0")[0])
        self.assertTrue(fb.is_allowed_wikimedia_license("Public domain")[0])
        self.assertTrue(fb.is_allowed_wikimedia_license("CC BY 4.0")[0])
        self.assertTrue(fb.is_allowed_wikimedia_license("CC-BY-SA-3.0")[0])
        self.assertFalse(fb.is_allowed_wikimedia_license("CC BY-NC 4.0")[0])
        self.assertFalse(fb.is_allowed_wikimedia_license("CC BY-ND 3.0")[0])
        self.assertFalse(fb.is_allowed_wikimedia_license("All rights reserved")[0])
        self.assertFalse(fb.is_allowed_wikimedia_license("")[0])

    def test_wikimedia_rejects_still_images_and_accepts_cc_by_video_with_attribution(self):
        wiki_payload = {
            "query": {
                "pages": {
                    "1": {
                        "title": "File:NonCommercial_Player.mp4",
                        "imageinfo": [
                            {
                                "url": "https://upload.wikimedia.org/nc.mp4",
                                "mime": "video/mp4",
                                "width": 1080,
                                "height": 1920,
                                "extmetadata": {
                                    "LicenseShortName": {"value": "CC BY-NC 4.0"},
                                    "Artist": {"value": "NC Videographer"},
                                },
                            }
                        ],
                    },
                    "2": {
                        "title": "File:Stadium_Night_Pitch_Portrait.jpg",
                        "imageinfo": [
                            {
                                "url": "https://upload.wikimedia.org/pitch.jpg",
                                "descriptionurl": "https://commons.wikimedia.org/wiki/File:Stadium_Night_Pitch_Portrait.jpg",
                                "mime": "image/jpeg",
                                "width": 1200,
                                "height": 2000,
                                "extmetadata": {
                                    "LicenseShortName": {"value": "CC BY 4.0"},
                                    "Artist": {"value": "Still Photog"},
                                    "ImageDescription": {
                                        "value": "Night stadium floodlights over grass pitch"
                                    },
                                },
                            }
                        ],
                    },
                    "3": {
                        "title": "File:Champions_League_Goal_Action.mp4",
                        "imageinfo": [
                            {
                                "url": "https://upload.wikimedia.org/goal_action.mp4",
                                "descriptionurl": "https://commons.wikimedia.org/wiki/File:Champions_League_Goal_Action.mp4",
                                "mime": "video/mp4",
                                "width": 1080,
                                "height": 1920,
                                "extmetadata": {
                                    "LicenseShortName": {"value": "CC BY 4.0"},
                                    "LicenseUrl": {
                                        "value": "https://creativecommons.org/licenses/by/4.0"
                                    },
                                    "Artist": {"value": "<a href='#'>Jane Football</a>"},
                                    "ImageDescription": {
                                        "value": "Vertical match footage of goal celebration on pitch"
                                    },
                                },
                            }
                        ],
                    },
                }
            }
        }
        with tempfile.TemporaryDirectory() as tmpdir:
            manifest_path = os.path.join(tmpdir, "manifest.json")

            def fake_dl(_url, dest):
                with open(dest, "wb") as fh:
                    fh.write(_make_synthetic_mp4(1080, 1920))

            def fake_trim(_inp, out, **_kwargs):
                with open(out, "wb") as fh:
                    fh.write(_make_synthetic_mp4(1080, 1920))
                return (True, "copy", "ok")

            seen_urls: list[str] = []

            def fake_fetch(url: str):
                seen_urls.append(url)
                return wiki_payload

            with (
                mock.patch.object(fb, "_fetch_json", side_effect=fake_fetch),
                mock.patch.object(fb, "_download_http_stream", side_effect=fake_dl),
                mock.patch.object(
                    fb,
                    "probe_video_stream",
                    return_value={"width": 1080, "height": 1920, "codec_name": "h264"},
                ),
                mock.patch.object(fb, "inspect_video_frames", return_value=(True, "ok")),
                mock.patch.object(fb, "trim_and_encode_clip", side_effect=fake_trim),
            ):
                # Still image must never appear in search results, and query must include filetype:video
                cands = fb.search_wikimedia_candidates("UEFA Champions League football")
                self.assertEqual(len(cands), 1)
                self.assertEqual(cands[0]["media_type"], "video")
                self.assertNotIn("pitch.jpg", cands[0]["download_url"])
                parsed_qs = urllib.parse.parse_qs(urllib.parse.urlparse(seen_urls[0]).query)
                self.assertEqual(
                    parsed_qs["gsrsearch"], ["UEFA Champions League football filetype:video"]
                )

                report = fb.run_pipeline(
                    [],
                    broll_dir=tmpdir,
                    manifest_path=manifest_path,
                    limit=1,
                    sources=("wikimedia",),
                )

            self.assertEqual(len(report.accepted), 1)
            self.assertEqual(report.accepted[0]["source"], "wikimedia")
            self.assertEqual(report.accepted[0]["license"], "CC BY 4.0")
            self.assertEqual(report.accepted[0]["attribution"], "Jane Football")
            with open(manifest_path, encoding="utf-8") as fh:
                manifest = json.load(fh)
            clip_meta = next(iter(manifest["clips"].values()))
            self.assertEqual(clip_meta["source"], "wikimedia")
            self.assertEqual(clip_meta["media_type"], "video")
            self.assertEqual(clip_meta["license"], "CC BY 4.0")
            self.assertEqual(clip_meta["attribution"], "Jane Football")

    def test_wikimedia_loop_paces_requests_and_trips_rate_limit_circuit_breaker_on_429(self):
        seen_urls: list[str] = []
        sleeps: list[float] = []

        def fake_429(url: str):
            seen_urls.append(url)
            raise urllib.error.HTTPError(
                url, 429, "Too Many Requests", email.message.Message(), None
            )

        with (
            tempfile.TemporaryDirectory() as tmpdir,
            mock.patch.object(fb, "_fetch_json", side_effect=fake_429),
        ):
            report = fb.run_pipeline(
                [],
                broll_dir=tmpdir,
                manifest_path=os.path.join(tmpdir, "manifest.json"),
                limit=3,
                sources=("wikimedia",),
                wikimedia_request_delay_sec=0.75,
                wikimedia_max_rate_limit_failures=2,
                sleep_fn=sleeps.append,
            )

        self.assertEqual(report.accepted, [])
        # Stops after 2 consecutive HTTP 429 responses instead of hammering all 10 queries
        self.assertEqual(len(seen_urls), 2)
        self.assertEqual(sleeps, [0.75])
        for url in seen_urls:
            qs = urllib.parse.parse_qs(urllib.parse.urlparse(url).query)
            self.assertIn("filetype:video", qs["gsrsearch"][0])
        self.assertTrue(any("circuit breaker tripped" in err for err in report.errors))


class TestProceduralFallbackAndMultiSourcePipeline(unittest.TestCase):
    def test_procedural_ffmpeg_command_uses_h264_yuv420p_an_faststart(self):
        preset = procedural_broll.get_procedural_preset("stadium_floodlights")
        cmd = procedural_broll.build_procedural_stadium_ffmpeg_cmd(
            "/tmp/out.mp4", preset=preset, ffmpeg_exe="/usr/bin/ffmpeg"
        )
        self.assertEqual(cmd[0], "/usr/bin/ffmpeg")
        self.assertIn("-an", cmd)
        self.assertEqual(cmd[cmd.index("-c:v") + 1], "libx264")
        self.assertEqual(cmd[cmd.index("-pix_fmt") + 1], "yuv420p")
        self.assertIn("+faststart", cmd)

    def test_pipeline_with_unset_cookies_falls_back_to_procedural_and_writes_source_counts(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            manifest_path = os.path.join(tmpdir, "manifest.json")
            summary_path = os.path.join(tmpdir, "summary.json")

            def fake_proc(out_path, *, preset_slug=None, **_kwargs):
                with open(out_path, "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))
                return (
                    True,
                    {
                        "source": "procedural",
                        "preset": preset_slug,
                        "width": 720,
                        "height": 1280,
                        "codec_mode": "libx264",
                        "license": "CC0-1.0",
                        "attribution": "Playmaker Procedural Stadium Motion",
                    },
                    "ok",
                )

            def fake_blocked_ytdlp(_query, *, errors=None, **_kwargs):
                if errors is not None:
                    errors.append("Sign in to confirm you're not a bot")
                return []

            with (
                mock.patch.dict(
                    os.environ,
                    {"PEXELS_API_KEY": "", "PIXABAY_API_KEY": "", "YTDLP_COOKIES_FILE": ""},
                    clear=False,
                ),
                mock.patch.object(fb, "search_wikimedia_candidates", return_value=[]),
                mock.patch.object(
                    fb,
                    "search_ytdlp_candidates",
                    side_effect=fake_blocked_ytdlp,
                ) as mock_ytdlp_search,
                mock.patch.object(fb, "generate_procedural_broll_clip", side_effect=fake_proc),
                mock.patch.object(fb, "inspect_video_frames", return_value=(True, "ok")),
            ):
                rc = fb.main(
                    [
                        "--players",
                        "Lamine Yamal",
                        "--limit",
                        "3",
                        "--sources",
                        "pexels,pixabay,wikimedia,ytdlp,procedural",
                        "--broll-dir",
                        broll_dir,
                        "--manifest",
                        manifest_path,
                        "--json-summary",
                        summary_path,
                    ]
                )

            self.assertEqual(rc, 0)
            mock_ytdlp_search.assert_called()
            with open(summary_path, encoding="utf-8") as fh:
                summary = json.load(fh)
            self.assertEqual(len(summary["accepted"]), 3)
            self.assertEqual(summary["source_counts"]["procedural"]["accepted"], 3)
            self.assertGreaterEqual(summary["source_counts"]["ytdlp"]["errors"], 1)
            self.assertEqual(summary["source_counts"]["pexels"]["skipped"], 1)
            self.assertEqual(summary["source_counts"]["pixabay"]["skipped"], 1)
            diag_text = "\n".join(summary.get("setup_diagnostics") or [])
            self.assertIn("PEXELS_API_KEY", diag_text)
            self.assertIn("PIXABAY_API_KEY", diag_text)
            self.assertIn("YTDLP_COOKIES_B64", diag_text)

    def test_require_cookies_for_ytdlp_flag_skips_ytdlp_when_cookies_unset(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            manifest_path = os.path.join(tmpdir, "manifest.json")
            summary_path = os.path.join(tmpdir, "summary.json")

            def fake_proc(out_path, *, preset_slug=None, **_kwargs):
                with open(out_path, "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))
                return (
                    True,
                    {
                        "source": "procedural",
                        "preset": preset_slug,
                        "width": 720,
                        "height": 1280,
                        "codec_mode": "libx264",
                        "license": "CC0-1.0",
                        "attribution": "Playmaker Procedural Stadium Motion",
                    },
                    "ok",
                )

            with (
                mock.patch.dict(
                    os.environ,
                    {"PEXELS_API_KEY": "", "PIXABAY_API_KEY": "", "YTDLP_COOKIES_FILE": ""},
                    clear=False,
                ),
                mock.patch.object(fb, "search_wikimedia_candidates", return_value=[]),
                mock.patch.object(fb, "search_ytdlp_candidates") as mock_ytdlp_search,
                mock.patch.object(fb, "generate_procedural_broll_clip", side_effect=fake_proc),
                mock.patch.object(fb, "inspect_video_frames", return_value=(True, "ok")),
            ):
                rc = fb.main(
                    [
                        "--players",
                        "Lamine Yamal",
                        "--limit",
                        "2",
                        "--sources",
                        "pexels,pixabay,wikimedia,ytdlp,procedural",
                        "--require-cookies-for-ytdlp",
                        "--broll-dir",
                        broll_dir,
                        "--manifest",
                        manifest_path,
                        "--json-summary",
                        summary_path,
                    ]
                )

            self.assertEqual(rc, 0)
            mock_ytdlp_search.assert_not_called()
            with open(summary_path, encoding="utf-8") as fh:
                summary = json.load(fh)
            self.assertEqual(summary["source_counts"]["ytdlp"]["skipped"], 1)


class TestAudioIngestionPipeline(unittest.TestCase):
    def test_normalize_audio_cmd_applies_minus_14_lufs(self):
        cmd = fetch_audio.build_normalize_audio_cmd(
            "/tmp/in.wav", "/tmp/out.mp3", target_lufs=-14.0, ffmpeg_exe="/usr/bin/ffmpeg"
        )
        self.assertIn("-af", cmd)
        af_val = cmd[cmd.index("-af") + 1]
        self.assertIn("loudnorm=I=-14.0", af_val)
        self.assertIn("libmp3lame", cmd)

    def test_audio_license_and_sfx_and_size_guards(self):
        self.assertTrue(fetch_audio.is_allowed_audio_license("CC0")[0])
        self.assertTrue(fetch_audio.is_allowed_audio_license("CC BY 4.0")[0])
        self.assertFalse(fetch_audio.is_allowed_audio_license("CC BY-NC 4.0")[0])

        with tempfile.TemporaryDirectory() as tmpdir:
            in_wav = os.path.join(tmpdir, "in.wav")
            _write_wav(in_wav, duration_sec=6.0)
            ok, _dur, _sz, reason = fetch_audio.normalize_audio_track(
                in_wav, os.path.join(tmpdir, "whoosh_sfx.mp3")
            )
            self.assertFalse(ok)
            self.assertIn("SFX", reason)

    def test_procedural_wav_synthesizer_and_pipeline_discovery(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            audio_dir = os.path.join(tmpdir, "audio")
            manifest_path = os.path.join(tmpdir, "audio_manifest.json")
            raw_wav = os.path.join(tmpdir, "sample.wav")
            spec = fetch_audio.PROCEDURAL_AUDIO_PRESETS[0]
            dur = fetch_audio.synthesize_procedural_wav(raw_wav, spec)
            self.assertGreaterEqual(dur, 5.0)
            self.assertGreater(os.path.getsize(raw_wav), audio_manager.MIN_TRACK_SIZE_BYTES)

            def fake_norm(_inp, out_path, **_kwargs):
                with open(out_path, "wb") as fh:
                    fh.write(b"\x00" * 50_000)
                return (True, 12.0, 50_000, "ok")

            with (
                mock.patch.dict(os.environ, {"PIXABAY_API_KEY": ""}, clear=False),
                mock.patch.object(
                    fetch_audio, "search_wikimedia_audio_candidates", return_value=[]
                ),
                mock.patch.object(fetch_audio, "normalize_audio_track", side_effect=fake_norm),
            ):
                report = fetch_audio.run_audio_pipeline(
                    audio_dir=audio_dir,
                    manifest_path=manifest_path,
                    limit=3,
                    sources=("pixabay", "wikimedia", "procedural"),
                )

            self.assertEqual(len(report.accepted), 3)
            self.assertEqual(report.source_counts["procedural"]["accepted"], 3)
            self.assertEqual(report.source_counts["pixabay"]["skipped"], 1)


class TestTenDailySlotsAndPoolHealthWarnings(unittest.TestCase):
    def test_ten_consecutive_daily_slots_zero_repeats_broll_and_audio(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            audio_dir = os.path.join(tmpdir, "audio")
            priv_dir = os.path.join(tmpdir, "private")
            os.makedirs(broll_dir, exist_ok=True)
            os.makedirs(audio_dir, exist_ok=True)
            os.makedirs(priv_dir, exist_ok=True)

            # Create 12 HD B-roll clips across mixed sources (10 real + 2 procedural, compatible with 0.25 quota)
            for idx in range(10):
                with open(os.path.join(broll_dir, f"clip_hd_pitch_{idx}.mp4"), "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))
            for idx in range(2):
                with open(os.path.join(broll_dir, f"clip_procedural_preset_{idx}.mp4"), "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))

            # Create 12 valid WAV tracks across mixed sources
            for idx in range(6):
                _write_wav(os.path.join(audio_dir, f"anthem_beat_{idx}.wav"), duration_sec=8.0)
                _write_wav(os.path.join(audio_dir, f"procedural_beat_{idx}.wav"), duration_sec=8.0)

            with (
                mock.patch.object(broll_manager, "BROLL_DIR", broll_dir),
                mock.patch.object(broll_manager, "PRIVATE_DIR", priv_dir),
                mock.patch.object(
                    broll_manager, "HISTORY_FILE", os.path.join(priv_dir, "broll_history.json")
                ),
                mock.patch.dict(sys.modules, {"cv2": None}),
                mock.patch.object(audio_manager, "AUDIO_DIR", audio_dir),
                mock.patch.object(audio_manager, "PRIVATE_DIR", priv_dir),
                mock.patch.object(
                    audio_manager, "HISTORY_FILE", os.path.join(priv_dir, "audio_history.json")
                ),
            ):
                broll_picks = [
                    os.path.basename(broll_manager.select_broll_clip(game_id=f"slot_{i}"))
                    for i in range(10)
                ]
                audio_picks = [
                    os.path.basename(audio_manager.select_audio_track(game_id=f"slot_{i}"))
                    for i in range(10)
                ]

            self.assertEqual(
                len(set(broll_picks)), 10, f"B-roll repeated within 10 slots: {broll_picks}"
            )
            self.assertEqual(
                len(set(audio_picks)), 10, f"Audio repeated within 10 slots: {audio_picks}"
            )

    def test_pool_health_warnings_when_below_thresholds(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            audio_dir = os.path.join(tmpdir, "audio")
            os.makedirs(broll_dir, exist_ok=True)
            os.makedirs(audio_dir, exist_ok=True)

            # 5 HD B-roll clips (< 20 threshold) and 4 music tracks (< 12 threshold)
            for idx in range(5):
                with open(os.path.join(broll_dir, f"clip_hd_stock_{idx}.mp4"), "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))
            for idx in range(4):
                _write_wav(os.path.join(audio_dir, f"music_track_{idx}.wav"), duration_sec=8.0)

            broll_buf = io.StringIO()
            audio_buf = io.StringIO()
            with (
                mock.patch.object(broll_manager, "BROLL_DIR", broll_dir),
                mock.patch.dict(sys.modules, {"cv2": None}),
                redirect_stdout(broll_buf),
            ):
                broll_health = broll_manager.get_broll_pool_health(broll_dir=broll_dir)

            with (
                mock.patch.object(audio_manager, "AUDIO_DIR", audio_dir),
                redirect_stdout(audio_buf),
            ):
                audio_health = audio_manager.get_audio_pool_health()

            self.assertFalse(broll_health["healthy"])
            self.assertEqual(broll_health["preferred_hd_count"], 5)
            self.assertIn("B-Roll Pool Health", broll_buf.getvalue())

            self.assertFalse(audio_health["healthy"])
            self.assertEqual(audio_health["total_valid"], 4)
            self.assertIn("Audio Pool Health", audio_buf.getvalue())

    def test_replenishment_mode_raises_limit_when_real_pools_below_target(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            broll_dir = os.path.join(tmpdir, "broll")
            audio_dir = os.path.join(tmpdir, "audio")
            os.makedirs(broll_dir, exist_ok=True)
            os.makedirs(audio_dir, exist_ok=True)

            # 11 real HD + 9 procedural HD -> deficit of 9 real HD clips
            for idx in range(11):
                with open(os.path.join(broll_dir, f"clip_hd_stock_{idx}.mp4"), "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))
            for idx in range(9):
                with open(os.path.join(broll_dir, f"clip_procedural_p_{idx}.mp4"), "wb") as fh:
                    fh.write(_make_synthetic_mp4(720, 1280))

            # 4 real + 8 procedural tracks -> deficit of 8 real tracks
            for idx in range(4):
                _write_wav(os.path.join(audio_dir, f"curated_{idx}.wav"), duration_sec=8.0)
            for idx in range(8):
                _write_wav(os.path.join(audio_dir, f"procedural_{idx}.wav"), duration_sec=8.0)

            with mock.patch.dict(sys.modules, {"cv2": None}):
                broll_limit = fb.resolve_replenishment_limit(3, broll_dir=broll_dir)
            audio_limit = fetch_audio.resolve_audio_replenishment_limit(4, audio_dir=audio_dir)

            self.assertEqual(broll_limit, 9)
            self.assertEqual(audio_limit, 8)

    def test_fetch_workflow_omits_procedural_sources_and_reports_pool_health(self):
        workflow_path = os.path.join(BASE_DIR, ".github", "workflows", "fetch_footballer_broll.yml")
        with open(workflow_path, encoding="utf-8") as fh:
            text = fh.read()
        script_path = os.path.join(BASE_DIR, "scripts", "format_broll_workflow_outputs.py")
        with open(script_path, encoding="utf-8") as fh:
            script_text = fh.read()

        self.assertIn("--sources 'pexels,pixabay,wikimedia,ytdlp'", text)
        self.assertNotIn("--sources 'pexels,pixabay,wikimedia,ytdlp,procedural'", text)
        self.assertIn("--sources 'pixabay,wikimedia'", text)
        self.assertNotIn("--sources 'pixabay,wikimedia,procedural'", text)
        self.assertIn("--replenish", text)
        self.assertIn("scripts/format_broll_workflow_outputs.py step-summary", text)
        self.assertIn("scripts/format_broll_workflow_outputs.py pr-body", text)
        self.assertNotIn("<<'PY'", text)
        self.assertIn("get_broll_pool_health", script_text)
        self.assertIn("get_audio_pool_health", script_text)
        self.assertIn("id: broll_fetch", text)
        self.assertIn("continue-on-error: true", text)
        self.assertIn("id: audio_refresh", text)
        self.assertIn("Verify post-refresh replenishment status", text)
        self.assertIn("Optional Secret Setup Diagnostics", script_text)

    def test_format_broll_workflow_outputs_step_summary_and_pr_body(self):
        import pathlib

        from scripts import format_broll_workflow_outputs as fmt

        fake_broll_health = {
            "real_preferred_hd_count": 18,
            "procedural_preferred_hd_count": 2,
            "total_valid": 20,
            "min_hd_clips": 20,
            "healthy": False,
            "by_source": {"pexels": 10, "wikimedia": 8},
        }
        fake_audio_health = {
            "real_count": 12,
            "procedural_count": 0,
            "total_valid": 12,
            "min_tracks": 12,
            "healthy": True,
            "by_source": {"wikimedia": 12},
        }

        with (
            tempfile.TemporaryDirectory() as tmpdir,
            mock.patch.object(fmt, "get_broll_pool_health", return_value=fake_broll_health),
            mock.patch.object(fmt, "get_audio_pool_health", return_value=fake_audio_health),
        ):
            tmp = pathlib.Path(tmpdir)
            missing_broll = tmp / "missing_broll.json"
            missing_audio = tmp / "missing_audio.json"
            empty_broll = tmp / "empty_broll.json"
            empty_broll.write_text("", encoding="utf-8")
            invalid_broll = tmp / "invalid_broll.json"
            invalid_broll.write_text("{not valid json", encoding="utf-8")

            # Unset GITHUB_STEP_SUMMARY exits 0 cleanly without writing
            with mock.patch.dict(os.environ, {"GITHUB_STEP_SUMMARY": ""}, clear=False):
                rc = fmt.main(
                    [
                        "step-summary",
                        "--broll-summary",
                        str(missing_broll),
                        "--audio-summary",
                        str(missing_audio),
                    ]
                )
                self.assertEqual(rc, 0)

            # Missing, empty, and invalid JSON inputs all exit 0 and emit diagnostics
            for label, broll_path, expected_fragment in (
                ("missing", missing_broll, "No summary JSON generated"),
                ("empty", empty_broll, "is empty"),
                ("invalid", invalid_broll, "is invalid JSON"),
            ):
                step_out = tmp / f"step_{label}.md"
                with mock.patch.dict(
                    os.environ,
                    {
                        "GITHUB_STEP_SUMMARY": str(step_out),
                        "PEXELS_CONFIGURED": "false",
                        "PIXABAY_CONFIGURED": "false",
                        "YTDLP_COOKIES_CONFIGURED": "false",
                        "INPUT_DRY_RUN": "false",
                        "BROLL_FETCH_OUTCOME": "failure",
                        "AUDIO_REFRESH_OUTCOME": "success",
                    },
                    clear=False,
                ):
                    rc = fmt.main(
                        [
                            "step-summary",
                            "--broll-summary",
                            str(broll_path),
                            "--audio-summary",
                            str(missing_audio),
                        ]
                    )
                self.assertEqual(rc, 0)
                rendered = step_out.read_text(encoding="utf-8")
                self.assertIn(expected_fragment, rendered)
                self.assertIn("Optional Secret Setup Diagnostics", rendered)
                self.assertIn("`PEXELS_API_KEY`", rendered)
                self.assertIn("`PIXABAY_API_KEY`", rendered)
                self.assertIn("`YTDLP_COOKIES_B64`", rendered)

            # Valid broll + audio summaries render tables, accepted items, and PR body
            valid_broll = tmp / "valid_broll.json"
            valid_broll.write_text(
                json.dumps(
                    {
                        "dry_run": False,
                        "requested_players": ["Pedri"],
                        "skipped_existing": [],
                        "skipped_market_value": [],
                        "accepted": [
                            {
                                "output_path": "assets/broll/pedri.mp4",
                                "source": "pexels",
                                "player": "Pedri",
                                "width": 1080,
                                "height": 1920,
                                "codec_mode": "h264",
                            }
                        ],
                        "rejected": [{"player": "Pedri", "reason": "watermark"}],
                        "errors": ["transient timeout"],
                        "source_counts": {
                            "pexels": {
                                "attempted": 2,
                                "accepted": 1,
                                "rejected": 1,
                                "skipped": 0,
                                "errors": 0,
                            }
                        },
                        "setup_diagnostics": ["Custom setup hint"],
                    }
                ),
                encoding="utf-8",
            )
            valid_audio = tmp / "valid_audio.json"
            valid_audio.write_text(
                json.dumps(
                    {
                        "accepted": [
                            {
                                "output_path": "assets/audio/anthem.wav",
                                "title": "Stadium Anthem",
                                "source": "wikimedia",
                            }
                        ],
                        "rejected": [],
                        "source_counts": {"wikimedia": 1},
                    }
                ),
                encoding="utf-8",
            )

            valid_step = tmp / "step_valid.md"
            with mock.patch.dict(
                os.environ,
                {
                    "GITHUB_STEP_SUMMARY": str(valid_step),
                    "PEXELS_CONFIGURED": "true",
                    "PIXABAY_CONFIGURED": "true",
                    "YTDLP_COOKIES_CONFIGURED": "true",
                    "INPUT_DRY_RUN": "false",
                },
                clear=False,
            ):
                rc = fmt.main(
                    [
                        "step-summary",
                        "--broll-summary",
                        str(valid_broll),
                        "--audio-summary",
                        str(valid_audio),
                    ]
                )
            self.assertEqual(rc, 0)
            valid_step_text = valid_step.read_text(encoding="utf-8")
            self.assertIn("assets/broll/pedri.mp4", valid_step_text)
            self.assertIn("### Audio Refresh Summary", valid_step_text)
            self.assertIn("Custom setup hint", valid_step_text)
            self.assertNotIn("Missing optional secret:", valid_step_text)

            pr_out = tmp / "pr_body.md"
            rc_pr = fmt.main(
                [
                    "pr-body",
                    "--broll-summary",
                    str(valid_broll),
                    "--audio-summary",
                    str(valid_audio),
                    "--output",
                    str(pr_out),
                ]
            )
            self.assertEqual(rc_pr, 0)
            pr_text = pr_out.read_text(encoding="utf-8")
            self.assertIn("### Newly Added Clips", pr_text)
            self.assertIn("assets/broll/pedri.mp4", pr_text)
            self.assertIn("Rejected candidates during filtering: **1**", pr_text)
            self.assertIn("### Newly Added Background Audio Tracks", pr_text)
            self.assertIn("Stadium Anthem", pr_text)

            # PR body also tolerates invalid JSON cleanly
            pr_invalid_out = tmp / "pr_body_invalid.md"
            rc_pr_invalid = fmt.main(
                [
                    "pr-body",
                    "--broll-summary",
                    str(invalid_broll),
                    "--audio-summary",
                    str(missing_audio),
                    "--output",
                    str(pr_invalid_out),
                ]
            )
            self.assertEqual(rc_pr_invalid, 0)
            self.assertIn("### Quality & Filtering Guarantees", pr_invalid_out.read_text("utf-8"))


if __name__ == "__main__":
    unittest.main()

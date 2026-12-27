#!/usr/bin/env python3
"""
Unit tests for scripts/audio_manager.py.

Verifies:
- Real assets/audio/ filtering excludes all short SFX clips and retains full-length music tracks.
- Short WAVs (> 10KB but < MIN_TRACK_DURATION_SEC) and corrupt WAVs are rejected.
- SFX-named compressed files are excluded even when ffprobe is unavailable.
- Compressed files probed by ffprobe respect MIN_TRACK_DURATION_SEC.
- Empty/all-invalid audio directories return [] from get_all_available_audio() and None from select_audio_track().
- select_audio_track() rotates through valid music tracks and ignores stale SFX keys in audio_history.json.
"""

import json
import os
import subprocess
import sys
import tempfile
import unittest
import wave
from unittest.mock import patch

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if BASE_DIR not in sys.path:
    sys.path.insert(0, BASE_DIR)

import scripts.audio_manager as audio_manager


def _write_wav(path, duration_sec, sample_rate=22050):
    """Writes a valid mono 16-bit PCM WAV file of the requested duration."""
    n_frames = int(round(duration_sec * sample_rate))
    with wave.open(path, "wb") as wav_file:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(sample_rate)
        wav_file.writeframes(b"\x00\x00" * n_frames)


class TestAudioManagerFiltering(unittest.TestCase):
    def test_real_assets_audio_returns_only_music_tracks(self):
        tracks = audio_manager.get_all_available_audio()
        basenames = {os.path.basename(t) for t in tracks}

        expected_music = {
            "brazilian_phonk_drift.wav",
            "modern_trap_pulse.wav",
            "stadium_hype_anthem.wav",
            "track_pulse_phonk.wav",
        }
        excluded_sfx = {
            "whoosh_sound.wav",
            "modern_whoosh.wav",
            "modern_impact.wav",
            "correct_chime.wav",
            "tick_sound.wav",
        }

        self.assertTrue(
            expected_music.issubset(basenames),
            f"Expected core music tracks {expected_music} in assets/audio/, found {basenames}",
        )
        self.assertGreaterEqual(
            len(basenames),
            12,
            f"Expected at least 12 valid music tracks in assets/audio/, found {len(basenames)}",
        )
        self.assertTrue(basenames.isdisjoint(excluded_sfx))

    def test_rejects_short_and_corrupt_wavs(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            long_wav = os.path.join(tmpdir, "anthem_beat.wav")
            short_wav = os.path.join(tmpdir, "short_clip.wav")
            corrupt_wav = os.path.join(tmpdir, "corrupt_track.wav")

            _write_wav(long_wav, duration_sec=6.0)
            # 0.5s at 44100Hz 16-bit mono is ~44KB (> 10KB) but shorter than 5.0s
            _write_wav(short_wav, duration_sec=0.5, sample_rate=44100)
            with open(corrupt_wav, "wb") as f:
                f.write(b"NOT_A_VALID_WAV" * 2000)

            self.assertGreater(os.path.getsize(short_wav), audio_manager.MIN_TRACK_SIZE_BYTES)
            self.assertGreater(os.path.getsize(corrupt_wav), audio_manager.MIN_TRACK_SIZE_BYTES)

            with patch.object(audio_manager, "AUDIO_DIR", tmpdir):
                tracks = audio_manager.get_all_available_audio()

            self.assertEqual([os.path.basename(t) for t in tracks], ["anthem_beat.wav"])

    def test_excludes_sfx_named_compressed_files_without_ffprobe(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            for name in ("whoosh_sound.mp3", "correct_chime.ogg", "modern_impact.m4a", "beat.mp3"):
                with open(os.path.join(tmpdir, name), "wb") as f:
                    f.write(b"\x00" * 20_000)

            with (
                patch.object(audio_manager, "AUDIO_DIR", tmpdir),
                patch.object(audio_manager.shutil, "which", return_value=None),
            ):
                tracks = audio_manager.get_all_available_audio()

            self.assertEqual([os.path.basename(t) for t in tracks], ["beat.mp3"])

    def test_ffprobe_rejects_short_compressed_files_and_keeps_long_ones(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            short_mp3 = os.path.join(tmpdir, "clip_short.mp3")
            long_mp3 = os.path.join(tmpdir, "clip_long.mp3")
            for p in (short_mp3, long_mp3):
                with open(p, "wb") as f:
                    f.write(b"\x00" * 20_000)

            def fake_run(cmd, **kwargs):
                target = cmd[-1]
                dur = "1.25\n" if target == short_mp3 else "12.5\n"
                return subprocess.CompletedProcess(cmd, returncode=0, stdout=dur, stderr="")

            with (
                patch.object(audio_manager, "AUDIO_DIR", tmpdir),
                patch.object(audio_manager.shutil, "which", return_value="/usr/bin/ffprobe"),
                patch.object(audio_manager.subprocess, "run", side_effect=fake_run),
            ):
                tracks = audio_manager.get_all_available_audio()

            self.assertEqual([os.path.basename(t) for t in tracks], ["clip_long.mp3"])

    def test_returns_empty_and_none_when_all_files_invalid_or_short(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            _write_wav(os.path.join(tmpdir, "short_clip.wav"), duration_sec=0.4, sample_rate=44100)
            with open(os.path.join(tmpdir, "corrupt.wav"), "wb") as f:
                f.write(b"\x00" * 20_000)
            with open(os.path.join(tmpdir, "whoosh_sound.mp3"), "wb") as f:
                f.write(b"\x00" * 20_000)

            priv_dir = os.path.join(tmpdir, "private")
            with (
                patch.object(audio_manager, "AUDIO_DIR", tmpdir),
                patch.object(audio_manager, "PRIVATE_DIR", priv_dir),
                patch.object(
                    audio_manager, "HISTORY_FILE", os.path.join(priv_dir, "audio_history.json")
                ),
            ):
                self.assertEqual(audio_manager.get_all_available_audio(), [])
                self.assertIsNone(audio_manager.select_audio_track(game_id="player_chain"))

    def test_select_audio_track_rotates_music_and_ignores_stale_sfx_history(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            audio_dir = os.path.join(tmpdir, "audio")
            priv_dir = os.path.join(tmpdir, "private")
            os.makedirs(audio_dir, exist_ok=True)
            os.makedirs(priv_dir, exist_ok=True)

            _write_wav(os.path.join(audio_dir, "music_one.wav"), duration_sec=7.5)
            _write_wav(os.path.join(audio_dir, "music_two.wav"), duration_sec=10.0)
            _write_wav(
                os.path.join(audio_dir, "whoosh_sound.wav"), duration_sec=0.22, sample_rate=44100
            )
            _write_wav(
                os.path.join(audio_dir, "correct_chime.wav"), duration_sec=0.51, sample_rate=44100
            )

            history_file = os.path.join(priv_dir, "audio_history.json")
            with open(history_file, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "whoosh_sound.wav": {"count": 0, "last_used": "2020-01-01T00:00:00Z"},
                        "correct_chime.wav": {"count": 0, "last_used": "2020-01-01T00:00:00Z"},
                        "music_one.wav": {"count": 3, "last_used": "2026-01-01T00:00:00Z"},
                        "music_two.wav": {"count": 2, "last_used": "2026-01-01T00:00:00Z"},
                    },
                    f,
                )

            with (
                patch.object(audio_manager, "AUDIO_DIR", audio_dir),
                patch.object(audio_manager, "PRIVATE_DIR", priv_dir),
                patch.object(audio_manager, "HISTORY_FILE", history_file),
            ):
                first = audio_manager.select_audio_track(game_id="player_chain")
                second = audio_manager.select_audio_track(game_id="played_with")
                third = audio_manager.select_audio_track(game_id="passport_fc")

            # music_two had count=2 vs music_one count=3, so music_two must be chosen first
            self.assertEqual(os.path.basename(first), "music_two.wav")
            # Now both music_one and music_two have count=3; neither SFX is ever selected
            self.assertIn(os.path.basename(second), {"music_one.wav", "music_two.wav"})
            self.assertIn(os.path.basename(third), {"music_one.wav", "music_two.wav"})
            # Over two consecutive selections from tied counts, both tracks rotate cleanly
            self.assertEqual(
                {os.path.basename(second), os.path.basename(third)},
                {"music_one.wav", "music_two.wav"},
            )

    def test_all_seven_python_renderers_import_and_call_select_audio_track(self):
        import ast

        renderers = [
            "render_ugc_short.py",
            "render_played_with_short.py",
            "render_teammates_short.py",
            "render_arcade_short.py",
            "render_career_flight_short.py",
            "record_real_ui_short.py",
            "render_this_and_that_final_video.py",
        ]
        for rel_path in renderers:
            full_path = os.path.join(BASE_DIR, rel_path)
            with open(full_path, encoding="utf-8") as fh:
                tree = ast.parse(fh.read(), filename=rel_path)

            imported = any(
                isinstance(node, ast.ImportFrom)
                and node.module == "scripts.audio_manager"
                and any(alias.name == "select_audio_track" for alias in node.names)
                for node in ast.walk(tree)
            )
            called = any(
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Name)
                and node.func.id == "select_audio_track"
                for node in ast.walk(tree)
            )
            self.assertTrue(imported, f"{rel_path} must import select_audio_track")
            self.assertTrue(called, f"{rel_path} must call select_audio_track")


class TestAudioManagerQuotaAndSourceAlternation(unittest.TestCase):
    def test_enforces_default_procedural_quota_and_alternates_with_higher_curated_counts(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            audio_dir = os.path.join(tmpdir, "audio")
            priv_dir = os.path.join(tmpdir, "private")
            os.makedirs(audio_dir, exist_ok=True)
            os.makedirs(priv_dir, exist_ok=True)

            curated_names = [f"curated_anthem_{i}.wav" for i in range(4)]
            procedural_names = [f"procedural_beat_{i}.wav" for i in range(8)]
            for name in curated_names + procedural_names:
                _write_wav(os.path.join(audio_dir, name), duration_sec=6.0)

            history_file = os.path.join(priv_dir, "audio_history.json")
            # Mirror live state: curated tracks have count=4 from a prior day while
            # newly added procedural tracks start at count=0.
            history = {
                name: {"count": 4, "last_used": f"2026-01-01T0{i}:00:00+00:00"}
                for i, name in enumerate(curated_names)
            }
            with open(history_file, "w", encoding="utf-8") as f:
                json.dump(history, f)

            with (
                patch.object(audio_manager, "AUDIO_DIR", audio_dir),
                patch.object(audio_manager, "PRIVATE_DIR", priv_dir),
                patch.object(audio_manager, "HISTORY_FILE", history_file),
            ):
                picks = [
                    os.path.basename(audio_manager.select_audio_track(game_id=f"slot_{i}"))
                    for i in range(10)
                ]

            self.assertEqual(len(set(picks)), 10, f"Expected zero same-day repeats, got: {picks}")
            sources = [audio_manager.classify_audio_source(name) for name in picks]
            proc_count = sum(1 for src in sources if src == "procedural")
            curated_count = sum(1 for src in sources if src == "curated")

            self.assertEqual(curated_count, 4, f"All 4 curated tracks should be used: {picks}")
            self.assertLessEqual(
                proc_count / len(picks),
                audio_manager.DEFAULT_PROCEDURAL_AUDIO_QUOTA,
                f"Procedural share {proc_count}/{len(picks)} exceeded quota: {picks}",
            )
            # While both sources remain available (first 8 slots), consecutive picks alternate.
            for idx in range(1, 8):
                self.assertNotEqual(
                    sources[idx],
                    sources[idx - 1],
                    f"Expected source alternation at slot {idx}: {sources}",
                )

    def test_custom_procedural_quota_holds_when_curated_counts_are_higher(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            audio_dir = os.path.join(tmpdir, "audio")
            priv_dir = os.path.join(tmpdir, "private")
            os.makedirs(audio_dir, exist_ok=True)
            os.makedirs(priv_dir, exist_ok=True)

            curated_names = [f"curated_anthem_{i}.wav" for i in range(6)]
            procedural_names = [f"procedural_beat_{i}.wav" for i in range(6)]
            for name in curated_names + procedural_names:
                _write_wav(os.path.join(audio_dir, name), duration_sec=6.0)

            history_file = os.path.join(priv_dir, "audio_history.json")
            history = {
                name: {"count": 5, "last_used": f"2026-01-01T0{i}:00:00+00:00"}
                for i, name in enumerate(curated_names)
            }
            with open(history_file, "w", encoding="utf-8") as f:
                json.dump(history, f)

            with (
                patch.object(audio_manager, "AUDIO_DIR", audio_dir),
                patch.object(audio_manager, "PRIVATE_DIR", priv_dir),
                patch.object(audio_manager, "HISTORY_FILE", history_file),
            ):
                picks = [
                    os.path.basename(
                        audio_manager.select_audio_track(
                            game_id=f"slot_{i}", max_procedural_quota=0.35
                        )
                    )
                    for i in range(6)
                ]

            self.assertEqual(len(set(picks)), 6, f"Expected zero same-day repeats, got: {picks}")
            proc_count = sum(
                1 for name in picks if audio_manager.classify_audio_source(name) == "procedural"
            )
            self.assertLessEqual(
                proc_count / len(picks),
                0.35,
                f"Procedural share {proc_count}/{len(picks)} exceeded 0.35 quota: {picks}",
            )

    def test_falls_back_to_unused_procedural_when_curated_excluded(self):
        import datetime

        with tempfile.TemporaryDirectory() as tmpdir:
            audio_dir = os.path.join(tmpdir, "audio")
            priv_dir = os.path.join(tmpdir, "private")
            os.makedirs(audio_dir, exist_ok=True)
            os.makedirs(priv_dir, exist_ok=True)

            curated_paths = []
            for i in range(2):
                p = os.path.join(audio_dir, f"curated_anthem_{i}.wav")
                _write_wav(p, duration_sec=6.0)
                curated_paths.append(p)
            for i in range(3):
                _write_wav(os.path.join(audio_dir, f"procedural_beat_{i}.wav"), duration_sec=6.0)

            today_iso = datetime.datetime.now(datetime.UTC).isoformat()
            history_file = os.path.join(priv_dir, "audio_history.json")
            with open(history_file, "w", encoding="utf-8") as f:
                json.dump(
                    {
                        "procedural_beat_0.wav": {"count": 1, "last_used": today_iso},
                        "curated_anthem_0.wav": {"count": 4, "last_used": "2026-01-01T00:00:00Z"},
                        "curated_anthem_1.wav": {"count": 4, "last_used": "2026-01-01T01:00:00Z"},
                    },
                    f,
                )

            with (
                patch.object(audio_manager, "AUDIO_DIR", audio_dir),
                patch.object(audio_manager, "PRIVATE_DIR", priv_dir),
                patch.object(audio_manager, "HISTORY_FILE", history_file),
            ):
                picked = audio_manager.select_audio_track(
                    exclude_paths=curated_paths, game_id="slot_fallback"
                )

            self.assertIn(
                os.path.basename(picked),
                {"procedural_beat_1.wav", "procedural_beat_2.wav"},
            )

    def test_audio_pool_health_separates_real_and_procedural_tracks(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            audio_dir = os.path.join(tmpdir, "audio")
            os.makedirs(audio_dir, exist_ok=True)
            for i in range(4):
                _write_wav(os.path.join(audio_dir, f"curated_anthem_{i}.wav"), duration_sec=6.0)
            for i in range(8):
                _write_wav(os.path.join(audio_dir, f"procedural_beat_{i}.wav"), duration_sec=6.0)

            with patch.object(audio_manager, "AUDIO_DIR", audio_dir):
                health = audio_manager.get_audio_pool_health()

            self.assertFalse(health["healthy"])
            self.assertEqual(health["total_valid"], 12)
            self.assertEqual(health["real_count"], 4)
            self.assertEqual(health["procedural_count"], 8)
            self.assertEqual(health["by_source"], {"curated": 4, "procedural": 8})

            # Adding 8 more real tracks brings real_count to 12 -> healthy
            for i in range(8):
                _write_wav(os.path.join(audio_dir, f"wikimedia_track_{i}.wav"), duration_sec=6.0)

            with patch.object(audio_manager, "AUDIO_DIR", audio_dir):
                healthy_after = audio_manager.get_audio_pool_health()

            self.assertTrue(healthy_after["healthy"])
            self.assertEqual(healthy_after["real_count"], 12)
            self.assertEqual(healthy_after["procedural_count"], 8)
            self.assertEqual(healthy_after["total_valid"], 20)

    def test_real_repo_audio_pool_meets_healthy_real_track_floor(self):
        health = audio_manager.get_audio_pool_health()
        self.assertTrue(health["healthy"], f"Expected healthy real audio pool, got: {health}")
        self.assertGreaterEqual(health["real_count"], audio_manager.MIN_HEALTHY_AUDIO_POOL)


if __name__ == "__main__":
    unittest.main()

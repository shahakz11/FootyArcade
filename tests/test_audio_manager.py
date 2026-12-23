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

        self.assertEqual(basenames, expected_music)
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


class TestCuratedMusicBedIntegration(unittest.TestCase):
    def test_build_audio_track_loads_curated_wav_loops_trims_and_preserves_44k(self):
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        curated_wav = os.path.join(BASE_DIR, "assets", "audio", "track_pulse_phonk.wav")
        self.assertTrue(os.path.exists(curated_wav))

        with tempfile.TemporaryDirectory() as tmpdir:
            # 1) Longer duration (10.0s) requires looping the 7.5s curated bed
            looped_out = os.path.join(tmpdir, "looped.wav")
            audio_sfx.build_audio_track(
                [("whoosh", 0.5)],
                10.0,
                looped_out,
                music_bed_path=curated_wav,
            )
            sr_loop, data_loop = wavfile.read(looped_out)
            self.assertEqual(sr_loop, audio_sfx.SAMPLE_RATE)
            self.assertEqual(data_loop.ndim, 1)
            self.assertEqual(len(data_loop), int(audio_sfx.SAMPLE_RATE * 10.5))
            # Tail beyond 7.5s must still contain looped audio energy
            tail_rms = float(
                np.sqrt(
                    np.mean((data_loop[int(8.0 * sr_loop) :].astype(np.float32) / 32768.0) ** 2)
                )
            )
            self.assertGreater(tail_rms, 0.005)

            # 2) Shorter duration (2.0s) trims cleanly and differs from procedural fallback
            trimmed_out = os.path.join(tmpdir, "trimmed.wav")
            proc_out = os.path.join(tmpdir, "proc.wav")
            audio_sfx.build_audio_track([], 2.0, trimmed_out, music_bed_path=curated_wav)
            audio_sfx.build_audio_track([], 2.0, proc_out, music_bed_path=None)
            sr_trim, data_trim = wavfile.read(trimmed_out)
            _, data_proc = wavfile.read(proc_out)
            self.assertEqual(sr_trim, audio_sfx.SAMPLE_RATE)
            self.assertEqual(len(data_trim), len(data_proc))
            self.assertFalse(np.array_equal(data_trim, data_proc))

    def test_build_audio_track_resamples_and_downmixes_stereo_bed(self):
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        with tempfile.TemporaryDirectory() as tmpdir:
            stereo_22k = os.path.join(tmpdir, "stereo_22k.wav")
            sr_in = 22050
            t = np.linspace(0.0, 1.0, sr_in, endpoint=False, dtype=np.float32)
            left = 0.5 * np.sin(2.0 * np.pi * 440.0 * t)
            right = 0.5 * np.sin(2.0 * np.pi * 660.0 * t)
            stereo = np.stack([left, right], axis=1)
            wavfile.write(stereo_22k, sr_in, (stereo * 32767).astype(np.int16))

            out_wav = os.path.join(tmpdir, "out.wav")
            audio_sfx.build_audio_track([], 2.0, out_wav, music_bed_path=stereo_22k)
            sr_out, data_out = wavfile.read(out_wav)
            self.assertEqual(sr_out, audio_sfx.SAMPLE_RATE)
            self.assertEqual(data_out.ndim, 1)
            self.assertEqual(len(data_out), int(audio_sfx.SAMPLE_RATE * 2.5))
            rms = float(np.sqrt(np.mean((data_out.astype(np.float32) / 32768.0) ** 2)))
            self.assertGreater(rms, 0.02)

    def test_build_audio_track_falls_back_when_bed_missing_or_corrupt(self):
        import numpy as np
        from scipy.io import wavfile
        import audio_sfx

        with tempfile.TemporaryDirectory() as tmpdir:
            base_out = os.path.join(tmpdir, "base.wav")
            missing_out = os.path.join(tmpdir, "missing.wav")
            corrupt_bed = os.path.join(tmpdir, "corrupt.wav")
            corrupt_out = os.path.join(tmpdir, "corrupt_out.wav")

            with open(corrupt_bed, "wb") as fh:
                fh.write(b"NOT_A_WAV_FILE" * 100)

            with patch.object(
                audio_sfx,
                "generate_background_rhythm_bed",
                wraps=audio_sfx.generate_background_rhythm_bed,
            ) as spy_rhythm:
                np.random.seed(42)
                audio_sfx.build_audio_track([], 1.5, base_out, music_bed_path=None)
                np.random.seed(42)
                audio_sfx.build_audio_track(
                    [], 1.5, missing_out, music_bed_path=os.path.join(tmpdir, "does_not_exist.wav")
                )
                np.random.seed(42)
                audio_sfx.build_audio_track([], 1.5, corrupt_out, music_bed_path=corrupt_bed)
                self.assertEqual(spy_rhythm.call_count, 3)

            _, d_base = wavfile.read(base_out)
            _, d_missing = wavfile.read(missing_out)
            _, d_corrupt = wavfile.read(corrupt_out)
            self.assertTrue(np.array_equal(d_base, d_missing))
            self.assertTrue(np.array_equal(d_base, d_corrupt))

    def test_synthesize_career_audio_uses_curated_bed_and_falls_back(self):
        import numpy as np
        from scipy.io import wavfile
        import render_career_flight_short as rcfs

        curated_wav = os.path.join(BASE_DIR, "assets", "audio", "stadium_hype_anthem.wav")
        timeline = {
            "total_duration": 3.0,
            "intro_frames": 30,
            "leg_duration": 1.0,
            "legs": [{"travel_method": "flight"}],
        }
        with tempfile.TemporaryDirectory() as tmpdir:
            curated_out = os.path.join(tmpdir, "curated.wav")
            fallback_out = os.path.join(tmpdir, "fallback.wav")
            missing_out = os.path.join(tmpdir, "missing.wav")

            with patch.object(
                rcfs,
                "generate_background_rhythm_bed",
                wraps=rcfs.generate_background_rhythm_bed,
            ) as spy_rhythm:
                np.random.seed(42)
                rcfs.synthesize_career_audio(timeline, curated_out, music_bed_path=curated_wav)
                self.assertEqual(spy_rhythm.call_count, 0)

                np.random.seed(42)
                rcfs.synthesize_career_audio(timeline, fallback_out, music_bed_path=None)
                np.random.seed(42)
                rcfs.synthesize_career_audio(
                    timeline, missing_out, music_bed_path=os.path.join(tmpdir, "nope.wav")
                )
                self.assertEqual(spy_rhythm.call_count, 2)

            sr_c, d_c = wavfile.read(curated_out)
            _, d_f = wavfile.read(fallback_out)
            _, d_m = wavfile.read(missing_out)
            self.assertEqual(sr_c, rcfs.SAMPLE_RATE)
            self.assertFalse(np.array_equal(d_c, d_f))
            self.assertTrue(np.array_equal(d_f, d_m))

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
            with open(full_path, "r", encoding="utf-8") as fh:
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


if __name__ == "__main__":
    unittest.main()

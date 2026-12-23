import asyncio
import subprocess
import sys
import unittest
import os
import tempfile
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
import scipy.io.wavfile as wavfile
import narration_tts
from narration_tts import (
    DEFAULT_RATE,
    SAMPLE_RATE,
    _clean_text_for_speech,
    format_fee_spoken,
    generate_narration_audio_track,
    generate_narration_audio_track_from_cues,
    get_game_voice_script,
    pre_synthesize_voice_script,
    synthesize_text_to_wav,
)
from audio_sfx import apply_dynamic_ducking, build_audio_track
from record_real_ui_short import (
    compute_hold_frames_for_cue,
    filter_voice_script_for_ui_recorder,
)
from render_arcade_short import build_arcade_timeline


def _write_constant_wav(path, duration_sec, amplitude, sample_rate=SAMPLE_RATE):
    num_samples = int(round(duration_sec * sample_rate))
    samples = np.full(num_samples, int(amplitude * 32767), dtype=np.int16)
    wavfile.write(path, sample_rate, samples)
    return path


class TestShortVideoTiming(unittest.TestCase):
    def test_default_tts_speed_rate(self):
        self.assertEqual(
            DEFAULT_RATE, "+28%", "TTS rate must be +22% for high-energy sports commentary pacing"
        )

    def test_voice_scripts_concise_and_circular(self):
        from fetch_daily import GAME_LOADERS

        game_ids = list(GAME_LOADERS.keys())
        self.assertEqual(len(game_ids), 12)
        self.assertIn("more_or_less", game_ids)
        sample_extra = {
            "transfers": [
                {
                    "player_name": "Jude Bellingham",
                    "from_club_name": "Dortmund",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 103000000,
                },
                {
                    "player_name": "Eden Hazard",
                    "from_club_name": "Chelsea",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 115000000,
                },
                {
                    "player_name": "Cristiano Ronaldo",
                    "from_club_name": "Man Utd",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 94000000,
                },
                {
                    "player_name": "Gareth Bale",
                    "from_club_name": "Tottenham",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 101000000,
                },
                {
                    "player_name": "Zinedine Zidane",
                    "from_club_name": "Juventus",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 77500000,
                },
            ],
            "scorers": [
                {"player_name": "Cristiano Ronaldo", "club_name": "Real Madrid", "goals": 450},
                {"player_name": "Karim Benzema", "club_name": "Real Madrid", "goals": 354},
                {"player_name": "Raul", "club_name": "Real Madrid", "goals": 323},
                {"player_name": "Alfredo Di Stefano", "club_name": "Real Madrid", "goals": 308},
                {"player_name": "Santillana", "club_name": "Real Madrid", "goals": 290},
            ],
            "players": ["Cristiano Ronaldo", "Karim Benzema"],
            "steps": [
                {
                    "club": "Real Madrid",
                    "nationality": "France",
                    "valid_players": ["Karim Benzema", "Zinedine Zidane"],
                    "sample_players": ["Karim Benzema"],
                },
                {
                    "active_clubs": ["Real Madrid", "Juventus"],
                    "nationality": "Portugal",
                    "valid_players": ["Cristiano Ronaldo"],
                    "sample_players": ["Cristiano Ronaldo"],
                },
            ],
            "excluded_player": "Lionel Messi",
            "categories": [
                {"title": "Barcelona Legends"},
                {"title": "World Cup Winners"},
            ],
            "match_title": "2005 Istanbul Final",
            "home_team": "AC Milan",
            "away_team": "Liverpool",
            "main_player": {"name": "Luka Modric"},
            "teammates": [
                {"name": "Toni Kroos", "shared_clubs": ["Real Madrid"]},
                {"name": "Gareth Bale", "shared_clubs": ["Tottenham"]},
            ],
            "statement_a": "Real Madrid",
            "statement_b": "Bayern Munich",
            "chain": [
                {"name": "Kylian Mbappe", "stat_key": "career_goals", "stat_value": 310},
                {"name": "Erling Haaland", "stat_key": "career_goals", "stat_value": 280},
                {"name": "Harry Kane", "stat_key": "career_goals", "stat_value": 410},
            ],
        }

        fallback_script = get_game_voice_script("unknown_nonexistent_mode")
        seen_intros = set()

        for game_id in game_ids:
            script = get_game_voice_script(game_id, "Real Madrid", extra_data=sample_extra)
            self.assertIn("intro", script, f"Missing intro in script for {game_id}")
            self.assertIn("cliffhanger", script, f"Missing cliffhanger in script for {game_id}")
            self.assertNotEqual(
                script,
                fallback_script,
                f"Game mode '{game_id}' fell back to generic voice script",
            )
            self.assertNotIn(
                script["intro"],
                seen_intros,
                f"Duplicate intro detected for '{game_id}': {script['intro']}",
            )
            seen_intros.add(script["intro"])

            # Check that each cue is concise (<= 16 words)
            for key, text in script.items():
                word_count = len(text.split())
                self.assertLessEqual(
                    word_count,
                    16,
                    f"Cue '{key}' for {game_id} is too long ({word_count} words): '{text}'",
                )

            # Check that cliffhanger contains loop hook
            cliffhanger = script["cliffhanger"].lower()
            self.assertTrue(
                "loop" in cliffhanger or "comment" in cliffhanger or "guess" in cliffhanger
            )

        # Verify more_or_less uses chain player names
        mol_script = get_game_voice_script("more_or_less", extra_data=sample_extra)
        self.assertIn("Kylian Mbappe", mol_script["intro"])
        self.assertIn("Erling Haaland", mol_script["intro"])
        self.assertIn("Harry Kane", mol_script["clue_2"])

    def test_clean_text_for_speech_pronunciation_dictionary(self):
        cleaned = _clean_text_for_speech(
            "Play on playmaker.best! PSG, RB Leipzig, AC Milan, AS Roma, VfB Stuttgart, TSG Hoffenheim, SC Freiburg, Starting XI vs FC Barcelona in UCL and PL with CR7 #10 as a test."
        )
        self.assertIn("Playmaker dot best", cleaned)
        self.assertIn("Paris Saint-Germain", cleaned)
        self.assertIn("R B Leipzig", cleaned)
        self.assertIn("A C Milan", cleaned)
        self.assertIn("A S Roma", cleaned)
        self.assertIn("V f B Stuttgart", cleaned)
        self.assertIn("T S G Hoffenheim", cleaned)
        self.assertIn("S C Freiburg", cleaned)
        self.assertIn("Starting eleven", cleaned)
        self.assertIn("F C Barcelona", cleaned)
        self.assertIn("Champions League", cleaned)
        self.assertIn("Premier League", cleaned)
        self.assertIn("Cristiano Ronaldo", cleaned)
        self.assertIn("number 10", cleaned)
        # Ensure lowercase 'as' is not erroneously expanded
        self.assertIn("as a test", cleaned)

    def test_spanish_voice_scripts_parity_all_modes(self):
        from fetch_daily import GAME_LOADERS

        game_ids = list(GAME_LOADERS.keys())
        self.assertEqual(len(game_ids), 12)
        self.assertIn("more_or_less", game_ids)

        sample_extra = {
            "transfers": [
                {
                    "player_name": "Jude Bellingham",
                    "from_club_name": "Dortmund",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 103000000,
                },
                {
                    "player_name": "Eden Hazard",
                    "from_club_name": "Chelsea",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 115000000,
                },
                {
                    "player_name": "Cristiano Ronaldo",
                    "from_club_name": "Man Utd",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 94000000,
                },
                {
                    "player_name": "Gareth Bale",
                    "from_club_name": "Tottenham",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 101000000,
                },
                {
                    "player_name": "Zinedine Zidane",
                    "from_club_name": "Juventus",
                    "to_club_name": "Real Madrid",
                    "transfer_fee": 77500000,
                },
            ],
            "scorers": [
                {"player_name": "Cristiano Ronaldo", "club_name": "Real Madrid", "goals": 450},
                {"player_name": "Karim Benzema", "club_name": "Real Madrid", "goals": 354},
                {"player_name": "Raul", "club_name": "Real Madrid", "goals": 323},
                {"player_name": "Alfredo Di Stefano", "club_name": "Real Madrid", "goals": 308},
                {"player_name": "Santillana", "club_name": "Real Madrid", "goals": 290},
            ],
            "players": ["Cristiano Ronaldo", "Karim Benzema"],
            "steps": [
                {"club": "Real Madrid", "nationality": "Francia"},
                {"active_clubs": ["Real Madrid", "Juventus"], "nationality": "Portugal"},
            ],
            "excluded_player": "Lionel Messi",
            "categories": [
                {"title": "Leyendas del Barcelona"},
                {"title": "Campeones del Mundo"},
            ],
            "match_title": "Final Estambul 2005",
            "home_team": "AC Milan",
            "away_team": "Liverpool",
            "main_player": {"name": "Luka Modric"},
            "teammates": [
                {"name": "Toni Kroos", "shared_clubs": ["Real Madrid"]},
                {"name": "Gareth Bale", "shared_clubs": ["Tottenham"]},
            ],
            "statement_a": "Real Madrid",
            "statement_b": "Bayern Munich",
            "chain": [
                {"name": "Kylian Mbappe", "stat_key": "career_goals", "stat_value": 310},
                {"name": "Erling Haaland", "stat_key": "career_goals", "stat_value": 280},
                {"name": "Harry Kane", "stat_key": "career_goals", "stat_value": 410},
            ],
        }

        fallback_es = get_game_voice_script("unknown_nonexistent_mode", lang="es")
        seen_intros = set()

        for game_id in game_ids:
            script = get_game_voice_script(
                game_id, "Real Madrid", extra_data=sample_extra, lang="es"
            )
            self.assertIn("intro", script, f"Missing intro in Spanish script for {game_id}")
            self.assertIn(
                "cliffhanger", script, f"Missing cliffhanger in Spanish script for {game_id}"
            )
            self.assertNotEqual(
                script,
                fallback_es,
                f"Spanish game mode '{game_id}' fell back to generic voice script",
            )
            self.assertNotIn(
                script["intro"],
                seen_intros,
                f"Duplicate Spanish intro detected for '{game_id}': {script['intro']}",
            )
            seen_intros.add(script["intro"])

            for key, text in script.items():
                word_count = len(text.split())
                self.assertLessEqual(
                    word_count,
                    16,
                    f"Spanish cue '{key}' for {game_id} is too long ({word_count} words): '{text}'",
                )

            cliffhanger = script["cliffhanger"].lower()
            self.assertTrue(
                any(
                    hook in cliffhanger
                    for hook in ("bucle", "comenta", "comentarios", "adivina", "repita")
                ),
                f"Spanish cliffhanger for '{game_id}' missing loop/comment hook: {script['cliffhanger']}",
            )

        # Verify Spanish more_or_less has 5 cues and uses chain player names
        mol_es = get_game_voice_script("more_or_less", extra_data=sample_extra, lang="es")
        self.assertEqual(list(mol_es.keys()), ["intro", "clue_1", "clue_2", "cliffhanger", "outro"])
        self.assertIn("Kylian Mbappe", mol_es["intro"])
        self.assertIn("Erling Haaland", mol_es["intro"])
        self.assertIn("Kylian Mbappe", mol_es["clue_1"])
        self.assertIn("Erling Haaland", mol_es["clue_1"])
        self.assertIn("Harry Kane", mol_es["clue_2"])

        # Verify empty/short chain lists fall back cleanly without empty strings
        mol_es_empty = get_game_voice_script("more_or_less", extra_data={"chain": []}, lang="es")
        self.assertEqual(len(mol_es_empty), 5)
        self.assertIn("esta estrella", mol_es_empty["intro"])
        self.assertIn("el rival", mol_es_empty["intro"])
        self.assertIn("el siguiente crack", mol_es_empty["clue_2"])

        mol_es_short = get_game_voice_script(
            "more_or_less",
            extra_data={"chain": [{"name": "Pedri"}, {"name": "   "}]},
            lang="es",
        )
        self.assertIn("Pedri", mol_es_short["intro"])
        self.assertIn("el rival", mol_es_short["intro"])
        self.assertIn("el siguiente crack", mol_es_short["clue_2"])

    def test_played_with_teammate_name_lookup_and_blank_normalization(self):
        # teammate_name-only schema from daily_played_with_games.csv
        csv_schema_extra = {
            "teammates": [
                {"teammate_name": "Toni Kroos"},
                {"teammate_name": "Luka Modric"},
            ]
        }
        en_script = get_game_voice_script("played_with", extra_data=csv_schema_extra, lang="en")
        es_script = get_game_voice_script("played_with", extra_data=csv_schema_extra, lang="es")
        self.assertIn("Toni Kroos", en_script["clue_1"])
        self.assertIn("Luka Modric", en_script["clue_2"])
        self.assertIn("Toni Kroos", es_script["clue_1"])
        self.assertIn("Luka Modric", es_script["clue_2"])

        # Blank or whitespace 'name' must fall back to 'teammate_name'
        blank_name_extra = {
            "teammates": [
                {"name": "", "teammate_name": "Sergio Ramos"},
                {"name": "   ", "teammate_name": "  Marcelo  "},
            ]
        }
        en_blank = get_game_voice_script("played_with", extra_data=blank_name_extra, lang="en")
        es_blank = get_game_voice_script("played_with", extra_data=blank_name_extra, lang="es")
        self.assertIn("Sergio Ramos", en_blank["clue_1"])
        self.assertIn("Marcelo", en_blank["clue_2"])
        self.assertIn("Sergio Ramos", es_blank["clue_1"])
        self.assertIn("Marcelo", es_blank["clue_2"])

        # Non-blank 'name' takes precedence over 'teammate_name'; all-blank uses placeholder
        precedence_extra = {
            "teammates": [
                {"name": "Karim Benzema", "teammate_name": "Ignored Name"},
                {"name": "  ", "teammate_name": "   "},
            ]
        }
        en_prec = get_game_voice_script("played_with", extra_data=precedence_extra, lang="en")
        es_prec = get_game_voice_script("played_with", extra_data=precedence_extra, lang="es")
        self.assertIn("Karim Benzema", en_prec["clue_1"])
        self.assertIn("another star", en_prec["clue_2"])
        self.assertIn("Karim Benzema", es_prec["clue_1"])
        self.assertIn("otra estrella", es_prec["clue_2"])

    def test_clean_text_for_speech_spanish_club_phonetics(self):
        cleaned_es = _clean_text_for_speech(
            "VfB Stuttgart contra TSG Hoffenheim en playmaker.best", lang="es"
        )
        self.assertIn("uve efe be Stuttgart", cleaned_es)
        self.assertIn("te ese ge Hoffenheim", cleaned_es)
        self.assertNotIn("V f B", cleaned_es)
        self.assertNotIn("T S G", cleaned_es)
        self.assertIn("Playmaker punto best", cleaned_es)

        # English pronunciation must remain unchanged
        cleaned_en = _clean_text_for_speech("VfB Stuttgart vs TSG Hoffenheim", lang="en")
        self.assertIn("V f B Stuttgart", cleaned_en)
        self.assertIn("T S G Hoffenheim", cleaned_en)

    def test_synthesize_text_to_wav_enforces_edge_tts_and_ffmpeg_timeouts(self):
        class _HangingCommunicate:
            def __init__(self, *args, **kwargs):
                pass

            async def save(self, path):
                await asyncio.sleep(5.0)

        class _FastCommunicate:
            def __init__(self, *args, **kwargs):
                pass

            async def save(self, path):
                with open(path, "wb") as f:
                    f.write(b"\x00" * 256)

        with tempfile.TemporaryDirectory() as tmp_dir:
            out_wav = os.path.join(tmp_dir, "timed_out.wav")
            fake_edge_hang = SimpleNamespace(Communicate=_HangingCommunicate)
            with patch.dict(sys.modules, {"edge_tts": fake_edge_hang}):
                res = asyncio.run(synthesize_text_to_wav("Quick test", out_wav, tts_timeout=0.05))
            self.assertIsNone(res)
            self.assertFalse(os.path.exists(out_wav + ".tmp.mp3"))

            seen_timeouts = []

            def _timeout_run(cmd, **kwargs):
                seen_timeouts.append(kwargs.get("timeout"))
                raise subprocess.TimeoutExpired(cmd=cmd, timeout=kwargs.get("timeout", 0))

            fake_edge_fast = SimpleNamespace(Communicate=_FastCommunicate)
            with (
                patch.dict(sys.modules, {"edge_tts": fake_edge_fast}),
                patch("narration_tts.subprocess.run", side_effect=_timeout_run),
            ):
                res2 = asyncio.run(
                    synthesize_text_to_wav("Quick test", out_wav, ffmpeg_timeout=0.25)
                )
            self.assertIsNone(res2)
            self.assertEqual(seen_timeouts, [0.25])
            self.assertFalse(os.path.exists(out_wav + ".tmp.mp3"))

    def test_dynamic_ducking_attenuates_during_voice_and_restores_in_silence(self):
        sr = SAMPLE_RATE
        dur_sec = 3.0
        n = int(sr * dur_sec)
        t = np.linspace(0, dur_sec, n, endpoint=False)
        # Constant-amplitude SFX sine bed (amplitude 0.4)
        sfx = (0.4 * np.sin(2 * np.pi * 440.0 * t)).astype(np.float32)
        # Voice active only between 1.0s and 2.0s (constant 0.25 DC/tone burst)
        voice = np.zeros(n, dtype=np.float32)
        voice[int(1.0 * sr) : int(2.0 * sr)] = (
            0.25 * np.sin(2 * np.pi * 220.0 * t[int(1.0 * sr) : int(2.0 * sr)])
        ).astype(np.float32)

        mixed = apply_dynamic_ducking(sfx, voice, sample_rate=sr, duck_gain=0.30)
        # Extract residual SFX component by subtracting the known voice signal
        sfx_residual = mixed - voice

        # Silent gap before speech (0.2s..0.8s) and after release (2.5s..2.9s)
        rms_pre = float(np.sqrt(np.mean(sfx_residual[int(0.2 * sr) : int(0.8 * sr)] ** 2)))
        rms_speech = float(np.sqrt(np.mean(sfx_residual[int(1.2 * sr) : int(1.8 * sr)] ** 2)))
        rms_post = float(np.sqrt(np.mean(sfx_residual[int(2.5 * sr) : int(2.9 * sr)] ** 2)))

        # SFX must be significantly attenuated during speech vs silent intervals
        self.assertLess(rms_speech, rms_pre * 0.5)
        self.assertGreater(rms_post, rms_speech * 1.8)
        self.assertGreater(rms_post, rms_pre * 0.85)

    def test_spoiler_free_pre_countdown_cues(self):
        transfers = [
            {
                "player_name": "Jude Bellingham",
                "from_club_name": "Borussia Dortmund",
                "to_club_name": "Real Madrid",
                "transfer_fee": 103000000,
            },
            {
                "player_name": "Eden Hazard",
                "from_club_name": "Chelsea FC",
                "to_club_name": "Real Madrid",
                "transfer_fee": 115000000,
            },
            {
                "player_name": "Cristiano Ronaldo",
                "from_club_name": "Man Utd",
                "to_club_name": "Real Madrid",
                "transfer_fee": 94000000,
            },
            {
                "player_name": "Gareth Bale",
                "from_club_name": "Tottenham",
                "to_club_name": "Real Madrid",
                "transfer_fee": 101000000,
            },
            {
                "player_name": "Zinedine Zidane",
                "from_club_name": "Juventus",
                "to_club_name": "Real Madrid",
                "transfer_fee": 77500000,
            },
        ]
        tt_script = get_game_voice_script(
            "top_transfers", "Real Madrid", extra_data={"transfers": transfers}
        )
        self.assertNotIn("Zinedine Zidane", tt_script["guess_5"])
        self.assertNotIn("Eden Hazard", tt_script["guess_2"])
        self.assertIn("Zinedine Zidane", tt_script["guess_5_reveal"])
        self.assertIn("Eden Hazard", tt_script["guess_2_reveal"])

        td_script = get_game_voice_script(
            "transfer_destination", "Jude Bellingham", extra_data={"transfers": transfers}
        )
        self.assertNotIn("Borussia Dortmund", td_script["step_1"])
        self.assertNotIn("Chelsea FC", td_script["step_1"])
        self.assertNotIn("Borussia Dortmund", td_script["step_2"])
        self.assertNotIn("Chelsea FC", td_script["step_2"])
        self.assertIn("Borussia Dortmund", td_script["step_1_reveal"])
        self.assertIn("Chelsea FC", td_script["step_2_reveal"])

    def test_format_fee_spoken(self):
        self.assertEqual(format_fee_spoken(0), "free")
        self.assertEqual(format_fee_spoken(-5000), "free")
        self.assertEqual(format_fee_spoken(1), "1 thousand")
        self.assertEqual(format_fee_spoken(500), "1 thousand")
        self.assertEqual(format_fee_spoken(1000), "1 thousand")
        self.assertEqual(format_fee_spoken(250000), "250 thousand")
        self.assertEqual(format_fee_spoken(500000), "500 thousand")
        self.assertEqual(format_fee_spoken(500001), "1 million")
        self.assertEqual(format_fee_spoken(1000000), "1 million")
        self.assertEqual(format_fee_spoken(77500000), "78 million")
        self.assertEqual(format_fee_spoken(115000000), "115 million")
        self.assertEqual(format_fee_spoken(None), "record fee")
        self.assertEqual(format_fee_spoken("not_a_number"), "record fee")
        self.assertEqual(format_fee_spoken(float("nan")), "record fee")

    def test_duration_aware_scheduler_prevents_overlap_and_returns_timeline(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            clip_a = _write_constant_wav(os.path.join(tmp_dir, "a.wav"), 1.0, 0.4)
            clip_b = _write_constant_wav(os.path.join(tmp_dir, "b.wav"), 0.8, 0.25)
            clip_c = _write_constant_wav(os.path.join(tmp_dir, "c.wav"), 0.5, 0.3)
            out_wav = os.path.join(tmp_dir, "master.wav")

            # Deliberately pass unsorted, colliding timestamps
            placements = [
                (clip_b, 0.6),
                (clip_a, 0.2),
                (clip_c, 0.65),
            ]
            res_path, timeline = generate_narration_audio_track_from_cues(
                placements,
                total_duration=4.0,
                output_wav_path=out_wav,
                min_gap_sec=0.2,
                return_timeline=True,
            )
            self.assertEqual(res_path, out_wav)
            self.assertTrue(os.path.exists(out_wav))
            self.assertEqual(len(timeline), 3)

            # Sorted by requested start time: a (0.2), b (0.6), c (0.65)
            self.assertEqual([item["wav_path"] for item in timeline], [clip_a, clip_b, clip_c])

            for prev_item, next_item in zip(timeline, timeline[1:]):
                self.assertGreaterEqual(
                    next_item["start"],
                    prev_item["end"] + 0.2 - 1e-4,
                    f"Overlapping cues detected: {prev_item} vs {next_item}",
                )

            sr, data = wavfile.read(out_wav)
            self.assertEqual(sr, SAMPLE_RATE)
            self.assertEqual(data.ndim, 1)
            self.assertEqual(data.dtype, np.int16)

            # Verify silence in the gap between clip_a and clip_b (no summed overlap)
            gap_start = int(round((timeline[0]["end"] + 0.02) * SAMPLE_RATE))
            gap_end = int(round((timeline[1]["start"] - 0.02) * SAMPLE_RATE))
            self.assertTrue(np.all(data[gap_start:gap_end] == 0))

            # Verify peak amplitude never exceeds single clip amplitude (not summed to 0.65)
            peak_float = np.max(np.abs(data.astype(np.float32) / 32767.0))
            self.assertLess(peak_float, 0.45)

            # Default return_timeline=False remains backward-compatible string path
            compat_path = generate_narration_audio_track_from_cues(
                placements, total_duration=4.0, output_wav_path=out_wav
            )
            self.assertEqual(compat_path, out_wav)

    def test_arcade_short_outro_finishes_before_total_duration(self):
        for game_id in ("top_transfers", "transfer_destination"):
            mock_cues = {
                "intro": {"wav_path": "/tmp/intro.wav", "duration": 3.0},
                "guess_5": {"wav_path": "/tmp/g5.wav", "duration": 2.4},
                "guess_5_reveal": {"wav_path": "/tmp/g5r.wav", "duration": 1.1},
                "guess_2": {"wav_path": "/tmp/g2.wav", "duration": 2.4},
                "guess_2_reveal": {"wav_path": "/tmp/g2r.wav", "duration": 1.1},
                "step_1": {"wav_path": "/tmp/s1.wav", "duration": 2.4},
                "step_1_reveal": {"wav_path": "/tmp/s1r.wav", "duration": 1.1},
                "step_2": {"wav_path": "/tmp/s2.wav", "duration": 2.4},
                "step_2_reveal": {"wav_path": "/tmp/s2r.wav", "duration": 1.1},
                "cliffhanger": {"wav_path": "/tmp/cliff.wav", "duration": 3.2},
                "outro": {"wav_path": "/tmp/outro.wav", "duration": 4.2},
            }
            cue_timeline, _, resolved_schedule, total_duration = build_arcade_timeline(
                game_id, mock_cues
            )
            self.assertGreater(len(cue_timeline), 0)
            outro_entries = [e for e in resolved_schedule if e["key"] == "outro"]
            self.assertEqual(len(outro_entries), 1)
            self.assertLess(
                outro_entries[0]["end"],
                total_duration,
                f"Outro end {outro_entries[0]['end']} must be strictly before TOTAL_DURATION {total_duration}",
            )
            for prev_item, next_item in zip(resolved_schedule, resolved_schedule[1:]):
                self.assertGreaterEqual(next_item["start"], prev_item["end"])

    def test_pre_synthesize_runs_concurrently_with_bounded_concurrency(self):
        in_flight = 0
        max_in_flight = 0

        async def _fake_synth(text, output_wav_path, voice=None, rate=None):
            nonlocal in_flight, max_in_flight
            in_flight += 1
            max_in_flight = max(max_in_flight, in_flight)
            await asyncio.sleep(0.05)
            _write_constant_wav(output_wav_path, 0.25, 0.2)
            in_flight -= 1
            return output_wav_path

        script = {f"cue_{i}": f"Line number {i}" for i in range(6)}

        async def _run():
            with tempfile.TemporaryDirectory() as tmp_dir:
                with patch.object(narration_tts, "synthesize_text_to_wav", side_effect=_fake_synth):
                    res = await pre_synthesize_voice_script(script, tmp_dir, max_concurrency=3)
                    self.assertEqual(list(res.keys()), list(script.keys()))
                    for info in res.values():
                        self.assertIsNotNone(info["wav_path"])
                        self.assertAlmostEqual(info["duration"], 0.25, places=2)

                    # Also verify generate_narration_audio_track uses scheduler + graceful fallback
                    out_wav = os.path.join(tmp_dir, "combined.wav")
                    events = [("Line A", 0.1), ("Line B", 0.15)]
                    wav_path, timeline = await generate_narration_audio_track(
                        events, 3.0, out_wav, max_concurrency=2, return_timeline=True
                    )
                    self.assertEqual(wav_path, out_wav)
                    self.assertEqual(len(timeline), 2)
                    self.assertGreaterEqual(timeline[1]["start"], timeline[0]["end"])

        asyncio.run(_run())
        self.assertGreaterEqual(
            max_in_flight, 2, "pre_synthesize_voice_script must run synthesis concurrently"
        )
        self.assertLessEqual(
            max_in_flight, 3, "pre_synthesize_voice_script must respect max_concurrency bound"
        )

    def test_ui_recorder_skips_unused_cues_and_pads_holds(self):
        for game_id in ("top_transfers", "transfer_destination", "anyone_but", "linem_up"):
            full_script = get_game_voice_script(game_id, "Real Madrid")
            filtered = filter_voice_script_for_ui_recorder(game_id, full_script)
            self.assertNotIn("outro", filtered, f"Unused outro cue must be skipped for {game_id}")
            self.assertIn("intro", filtered)
            self.assertIn("cliffhanger", filtered)

        # Dynamic capture_hold padding
        self.assertEqual(compute_hold_frames_for_cue(45, 0.5, fps=30), 45)
        self.assertGreater(compute_hold_frames_for_cue(45, 2.5, fps=30, gap_sec=0.15), 45)
        self.assertEqual(compute_hold_frames_for_cue(45, 2.5, fps=30, gap_sec=0.15), 80)

    def test_sfx_and_audio_track_builder(self):
        with tempfile.TemporaryDirectory() as tmp_dir:
            out_wav = os.path.join(tmp_dir, "test_audio.wav")
            events = [
                ("tick_3", 0.5),
                ("tick_2", 1.0),
                ("tick_1", 1.5),
                ("tick_go", 2.0),
                ("correct", 2.5),
                ("wrong", 5.0),
            ]
            total_duration = 14.0
            res = build_audio_track(events, total_duration, out_wav)
            self.assertEqual(res, out_wav)
            self.assertTrue(os.path.exists(out_wav))

            sr, data = wavfile.read(out_wav)
            self.assertEqual(sr, 44100)
            self.assertGreater(len(data), 0)
            self.assertFalse(np.isnan(data).any())

    def test_short_timing_budget(self):
        fps = 30
        intro_frames = 6 + int(1.5 * fps)
        stage1_frames = int(1.2 * fps) + (15 * 3 + 6) + 12 + 18 + 6
        stage2_frames = int(1.2 * fps) + (15 * 3 + 6) + 12 + 18 + 6
        cliffhanger_frames = int(1.8 * fps) + 66

        total_frames = intro_frames + stage1_frames + stage2_frames + cliffhanger_frames
        total_sec = total_frames / fps

        self.assertGreaterEqual(total_sec, 12.0)
        self.assertLessEqual(total_sec, 16.0)


if __name__ == "__main__":
    unittest.main()

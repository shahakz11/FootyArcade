#!/usr/bin/env python3
"""
tests/test_teammates_short.py

Hermetic unit & integration tests for render_teammates_short.py.
Uses mock puzzle data and offline placeholder portraits so tests run fast without network.
"""

import asyncio
import os
import sys
import csv
import json
import shutil
import tempfile
import unittest
import subprocess
from unittest.mock import AsyncMock, patch

import numpy as np
import scipy.io.wavfile as wavfile
from PIL import Image

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

import render_teammates_short as rts


def make_sample_puzzle(puzzle_num: int = 1) -> dict:
    teammates = []
    for i in range(1, 11):
        teammates.append(
            {
                "round": i,
                "player_id": 1000 + i,
                "name": f"Test Teammate {i}" if i != 5 else "Luka Modrić",
                "nationality": "Croatia" if i == 5 else "Spain",
                "position": "Midfield",
                "peak_value_eur": (11 - i) * 10_000_000,
                "image_url": "https://img.a.transfermarkt.technology/portrait/header/default.jpg",
                "shared_clubs": ["Real Madrid", "Tottenham Hotspur"] if i == 5 else ["Real Madrid"],
                "matches_together": 120 - i * 5,
            }
        )
    return {
        "puzzle_num": puzzle_num,
        "main_player": {
            "player_id": 999,
            "name": "Gareth Bale",
            "nationality": "Wales",
            "position": "Attack",
            "peak_value_eur": 90_000_000,
            "image_url": "",
        },
        "teammates": teammates,
    }


class TestTeammatesShortUnit(unittest.TestCase):
    def test_format_market_value(self):
        self.assertEqual(rts.format_market_value(90_000_000), "€90M")
        self.assertEqual(rts.format_market_value(45_500_000), "€45.5M")
        self.assertEqual(rts.format_market_value(750_000), "€750K")
        self.assertEqual(rts.format_market_value(0), "N/A")
        self.assertEqual(rts.format_market_value(None), "N/A")

    def test_difficulty_tiers(self):
        self.assertEqual(rts.get_difficulty_tier(1)[0], "EASY")
        self.assertEqual(rts.get_difficulty_tier(5)[0], "MEDIUM")
        self.assertEqual(rts.get_difficulty_tier(8)[0], "HARD")
        self.assertEqual(rts.get_difficulty_tier(10)[0], "EXPERT")

    def test_portrait_placeholder_fallback_offline(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            img = rts.download_or_cache_portrait(
                "http://127.0.0.1:9/nonexistent.jpg",
                player_id=12345,
                player_name="Luka Modrić",
                cache_dir=tmpdir,
                size=440,
                timeout=0.5,
            )
            self.assertIsInstance(img, Image.Image)
            self.assertEqual(img.size, (440, 440))

            # Also test default.jpg / empty URL
            img2 = rts.download_or_cache_portrait(
                "https://img.a.transfermarkt.technology/portrait/header/default.jpg",
                player_id=12346,
                player_name="Test Player",
                cache_dir=tmpdir,
                size=440,
            )
            self.assertEqual(img2.size, (440, 440))

    def test_load_teammates_puzzle_from_mock_csv(self):
        sample = make_sample_puzzle(puzzle_num=1)
        with tempfile.TemporaryDirectory() as tmpdir:
            csv_path = os.path.join(tmpdir, "daily_teammates_games.csv")
            with open(csv_path, "w", newline="", encoding="utf-8") as f:
                writer = csv.DictWriter(
                    f,
                    fieldnames=[
                        "puzzle_num",
                        "main_player_id",
                        "main_player_name",
                        "main_player_nationality",
                        "main_player_position",
                        "main_player_peak_value_eur",
                        "main_player_image_url",
                        "teammates_json",
                    ],
                )
                writer.writeheader()
                writer.writerow(
                    {
                        "puzzle_num": 1,
                        "main_player_id": sample["main_player"]["player_id"],
                        "main_player_name": sample["main_player"]["name"],
                        "main_player_nationality": sample["main_player"]["nationality"],
                        "main_player_position": sample["main_player"]["position"],
                        "main_player_peak_value_eur": sample["main_player"]["peak_value_eur"],
                        "main_player_image_url": sample["main_player"]["image_url"],
                        "teammates_json": json.dumps(sample["teammates"]),
                    }
                )

            loaded = rts.load_teammates_puzzle(puzzle_num=1, csv_path=csv_path)
            self.assertEqual(loaded["puzzle_num"], 1)
            self.assertEqual(loaded["main_player"]["name"], "Gareth Bale")
            self.assertEqual(len(loaded["teammates"]), 10)
            self.assertEqual(loaded["teammates"][4]["name"], "Luka Modrić")

            loaded_by_date = rts.load_teammates_puzzle(date_str="2026-09-27", csv_path=csv_path)
            self.assertEqual(loaded_by_date["main_player"]["name"], "Gareth Bale")

    def test_social_copy(self):
        sample = make_sample_puzzle(puzzle_num=7)
        copy = rts.generate_social_copy(sample, round_num=5)
        self.assertLess(len(copy["youtube_title"]), 95)
        self.assertIn("#7", copy["youtube_title"])
        self.assertIn("playmaker.best", copy["caption"].lower())
        self.assertIn("Real Madrid", copy["caption"])
        self.assertTrue(all(t.startswith("#") for t in copy["hashtags"]))

    def test_render_frames_all_phases(self):
        sample = make_sample_puzzle()
        portrait = rts.create_placeholder_portrait("Luka Modrić", size=440)
        for frame_idx in (0, 60, 150, 260):
            frame = rts.render_teammates_frame(
                None,
                sample,
                portrait_img=portrait,
                round_num=5,
                frame_idx=frame_idx,
                total_frames=300,
            )
            self.assertEqual(frame.size, (1080, 1920))

        # Verify optional caption_text renders cleanly on 1080x1920 frame
        frame_with_cap = rts.render_teammates_frame(
            None,
            sample,
            portrait_img=portrait,
            round_num=5,
            frame_idx=240,
            total_frames=300,
            caption_text="They played together at Real Madrid, Tottenham Hotspur.",
            caption_cache={},
        )
        self.assertEqual(frame_with_cap.size, (1080, 1920))

    def test_synthesize_teammates_voice_uses_pre_synthesize_and_wires_captions(self):
        sample = make_sample_puzzle(puzzle_num=1)

        with tempfile.TemporaryDirectory() as tmpdir:

            async def _fake_pre_synth(script_dict, temp_dir, **kwargs):
                out = {}
                for key, text in script_dict.items():
                    wav_p = os.path.join(temp_dir, f"cue_{key}.wav")
                    samples = np.full(int(44100 * 0.35), 4000, dtype=np.int16)
                    wavfile.write(wav_p, 44100, samples)
                    out[key] = {"text": text, "wav_path": wav_p, "duration": 0.35}
                return out

            with patch.object(
                rts, "pre_synthesize_voice_script", new=AsyncMock(side_effect=_fake_pre_synth)
            ) as mock_pre:
                voice_wav, caption_schedule = asyncio.run(
                    rts._synthesize_teammates_voice(
                        sample, round_num=5, duration=2.0, temp_dir=tmpdir
                    )
                )

            mock_pre.assert_awaited_once()
            self.assertIsNotNone(voice_wav)
            self.assertTrue(os.path.exists(voice_wav))
            self.assertEqual(len(caption_schedule), 3)
            self.assertEqual([c["key"] for c in caption_schedule], ["intro", "clue", "reveal"])
            self.assertIn("Gareth Bale", caption_schedule[0]["text"])
            self.assertIn("Luka Modrić", caption_schedule[2]["text"])

            # Verify render_teammates_video forwards active caption cues into render_teammates_frame
            seen_captions = []
            real_render_frame = rts.render_teammates_frame

            def _spy_render_frame(*args, **kwargs):
                seen_captions.append(kwargs.get("caption_text"))
                return real_render_frame(*args, **kwargs)

            out_mp4 = os.path.join(tmpdir, "captioned_teammates.mp4")
            with (
                patch.object(
                    rts, "pre_synthesize_voice_script", new=AsyncMock(side_effect=_fake_pre_synth)
                ),
                patch.object(rts, "render_teammates_frame", side_effect=_spy_render_frame),
            ):
                rts.render_teammates_video(
                    puzzle_data=sample,
                    output_path=out_mp4,
                    round_num=5,
                    bg_clip="",
                    duration=2.0,
                    fps=15,
                    no_tts=False,
                    offline_portrait=True,
                )

            non_empty_captions = [c for c in seen_captions if c]
            self.assertGreater(len(non_empty_captions), 0)
            self.assertTrue(any("Gareth Bale" in c for c in non_empty_captions))
            self.assertTrue(any("Luka Modrić" in c for c in non_empty_captions))


class TestTeammatesShortRenderMP4(unittest.TestCase):
    def test_render_mp4_hermetic_and_ffprobe(self):
        sample = make_sample_puzzle(puzzle_num=1)
        with tempfile.TemporaryDirectory() as tmpdir:
            out_mp4 = os.path.join(tmpdir, "test_teammates_short.mp4")
            result = rts.render_teammates_video(
                puzzle_data=sample,
                output_path=out_mp4,
                round_num=5,
                bg_clip="",
                duration=1.5,
                fps=30,
                no_tts=True,
                offline_portrait=True,
            )
            self.assertEqual(result, out_mp4)
            self.assertTrue(os.path.exists(out_mp4))
            self.assertGreater(os.path.getsize(out_mp4), 10_000)

            ffprobe_exe = shutil.which("ffprobe")
            if ffprobe_exe:
                cmd = [
                    ffprobe_exe,
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_type,width,height,r_frame_rate",
                    "-of",
                    "json",
                    out_mp4,
                ]
                proc = subprocess.run(cmd, capture_output=True, check=True)
                info = json.loads(proc.stdout.decode("utf-8"))
                streams = info.get("streams", [])
                video_streams = [s for s in streams if s.get("codec_type") == "video"]
                audio_streams = [s for s in streams if s.get("codec_type") == "audio"]
                self.assertEqual(len(video_streams), 1)
                self.assertEqual(video_streams[0]["width"], 1080)
                self.assertEqual(video_streams[0]["height"], 1920)
                self.assertEqual(video_streams[0]["r_frame_rate"], "30/1")
                self.assertEqual(len(audio_streams), 1)


if __name__ == "__main__":
    unittest.main()

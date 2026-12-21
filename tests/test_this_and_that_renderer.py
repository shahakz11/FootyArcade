#!/usr/bin/env python3
"""
tests/test_this_and_that_renderer.py

Unit and integration tests for render_this_and_that_final_video.py:
- <base href> injection and EN/ES HTML localization
- resolve_criteria_info and format_position_pill in EN and ES
- Non-overlapping cue scheduling and dynamic duration sizing
- Single-pass rawvideo (rgb24) FFmpeg pipe with CRF 18, yuv420p, loudnorm, +faststart
- Zero JPEG files written to disk
- Graceful fallback when edge-tts is unavailable
- scripts/upload_daily_shorts.py forwarding lang=norm_lang to render_video
"""

from __future__ import annotations

import asyncio
import glob
import io
import os
from pathlib import Path
import struct
import sys
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

import numpy as np
from PIL import Image
from scipy.io import wavfile

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, BASE_DIR)

import render_this_and_that_final_video as tat
from scripts import upload_daily_shorts as uds


def _find_top_level_mp4_atoms(path: str) -> list[str]:
    atoms: list[str] = []
    file_size = os.path.getsize(path)
    with open(path, "rb") as f:
        offset = 0
        while offset + 8 <= file_size:
            f.seek(offset)
            header = f.read(8)
            if len(header) < 8:
                break
            size, box_type = struct.unpack(">I4s", header)
            atoms.append(box_type.decode("ascii", errors="replace"))
            if size == 1:
                ext = f.read(8)
                if len(ext) < 8:
                    break
                size = struct.unpack(">Q", ext)[0]
            elif size == 0:
                break
            if size < 8:
                break
            offset += size
    return atoms


def _make_dummy_wav(path: str, duration_sec: float = 0.6, sr: int = 24000) -> str:
    n = max(1, int(sr * duration_sec))
    t = np.linspace(0, duration_sec, n, endpoint=False)
    samples = (np.sin(2 * np.pi * 440.0 * t) * 8000).astype(np.int16)
    wavfile.write(path, sr, samples)
    return path


class TestThisAndThatLocalizationAndHtml(unittest.TestCase):
    def test_inject_base_href_resolves_repo_root_file_uri(self):
        html = "<!DOCTYPE html><html><head><meta charset='utf-8'></head><body></body></html>"
        out = tat.inject_base_href(html, base_dir=BASE_DIR)
        expected_uri = Path(os.path.abspath(BASE_DIR)).as_uri().rstrip("/") + "/"
        self.assertIn(f'<base href="{expected_uri}">', out)
        # Idempotent if already present
        self.assertEqual(tat.inject_base_href(out, base_dir=BASE_DIR), out)

    def test_resolve_criteria_info_en_and_es(self):
        en_club = tat.resolve_criteria_info("Played for Chelsea", lang="en")
        self.assertEqual(en_club["type"], "club")
        self.assertEqual(en_club["sub"], "PLAYED FOR")
        self.assertEqual(en_club["main"], "Chelsea")
        self.assertIsNotNone(en_club["badge_path"])

        es_club_from_es = tat.resolve_criteria_info("Jugó en el Chelsea", lang="es")
        self.assertEqual(es_club_from_es["type"], "club")
        self.assertEqual(es_club_from_es["sub"], "JUGÓ EN")
        self.assertEqual(es_club_from_es["main"], "Chelsea")
        self.assertIsNotNone(es_club_from_es["badge_path"])

        es_club_from_en = tat.resolve_criteria_info("Played for Bayern Munich", lang="es")
        self.assertEqual(es_club_from_en["sub"], "JUGÓ EN")
        self.assertEqual(es_club_from_en["main"], "Bayern Munich")

        en_nat = tat.resolve_criteria_info("Represented Germany internationally", lang="en")
        self.assertEqual(en_nat["sub"], "REPRESENTED")
        self.assertEqual(en_nat["emoji"], "🇩🇪")

        es_nat = tat.resolve_criteria_info("Representó a Alemania a nivel internacional", lang="es")
        self.assertEqual(es_nat["sub"], "SELECCIÓN")
        self.assertEqual(es_nat["main"], "Alemania")
        self.assertEqual(es_nat["emoji"], "🇩🇪")

        es_nat_from_en = tat.resolve_criteria_info("Represented Spain internationally", lang="es")
        self.assertEqual(es_nat_from_en["sub"], "SELECCIÓN")
        self.assertEqual(es_nat_from_en["main"], "España")
        self.assertEqual(es_nat_from_en["emoji"], "🇪🇸")

        en_trophy = tat.resolve_criteria_info("Won the FIFA World Cup", lang="en")
        self.assertEqual(en_trophy["sub"], "WON THE")
        self.assertEqual(en_trophy["emoji"], "🏆")

        es_trophy = tat.resolve_criteria_info("Ganó la Copa del Mundo", lang="es")
        self.assertEqual(es_trophy["sub"], "GANÓ")
        self.assertEqual(es_trophy["main"], "Copa del Mundo")
        self.assertEqual(es_trophy["emoji"], "🏆")

        en_league = tat.resolve_criteria_info("Played in the Saudi Pro League", lang="en")
        self.assertEqual(en_league["sub"], "PLAYED IN")
        self.assertEqual(en_league["emoji"], "⚽")

        es_league = tat.resolve_criteria_info("Jugó en la Liga Pro Saudí", lang="es")
        self.assertEqual(es_league["sub"], "JUGÓ EN")
        self.assertEqual(es_league["main"], "Liga Pro Saudí")
        self.assertEqual(es_league["emoji"], "⚽")

    def test_format_position_pill_en_and_es(self):
        self.assertEqual(tat.format_position_pill("Attack", "en"), "FWD")
        self.assertEqual(tat.format_position_pill("Midfield", "en"), "MID")
        self.assertEqual(tat.format_position_pill("Defender", "en"), "DEF")
        self.assertEqual(tat.format_position_pill("Goalkeeper", "en"), "DEF")

        self.assertEqual(tat.format_position_pill("Attack", "es"), "DEL")
        self.assertEqual(tat.format_position_pill("Midfield", "es"), "MED")
        self.assertEqual(tat.format_position_pill("Defender", "es"), "DEF")
        self.assertEqual(tat.format_position_pill("Goalkeeper", "es"), "DEF")

    def test_prepare_stadium_html_localizes_copy_and_preserves_3d_perspective(self):
        template = (Path(BASE_DIR) / "tight_header_stadium.html").read_text(encoding="utf-8")
        self.assertIn("perspective: 1200px", template)
        self.assertIn("rotateX(34deg)", template)
        self.assertNotIn("fonts.googleapis.com", template)

        for lang, expected_prompt, expected_btn in [
            ("en", tat.UI_COPY["en"]["header_prompt"], tat.UI_COPY["en"]["footer_btn_text"]),
            ("es", tat.UI_COPY["es"]["header_prompt"], tat.UI_COPY["es"]["footer_btn_text"]),
        ]:
            rendered = tat.prepare_stadium_html(
                template,
                card_icon_a='<div class="crit-emoji">⚽</div>',
                card_icon_b='<div class="crit-emoji">🏆</div>',
                crit_a={"sub": "SUB A", "main": "MAIN A"},
                crit_b={"sub": "SUB B", "main": "MAIN B"},
                prepared_players=[],
                sil_b64="",
                lang=lang,
                base_dir=BASE_DIR,
            )
            self.assertIn("<base href=", rendered)
            self.assertIn(f'<html lang="{lang}">', rendered)
            self.assertIn(expected_prompt, rendered)
            self.assertIn(expected_btn, rendered)
            self.assertNotIn("{html_lang}", rendered)
            self.assertNotIn("{connector_and}", rendered)
            self.assertNotIn("{header_prompt}", rendered)
            self.assertNotIn("{footer_cta_text}", rendered)
            self.assertNotIn("{footer_btn_text}", rendered)


class TestThisAndThatTimelineAndDuration(unittest.TestCase):
    def test_timeline_schedules_non_overlapping_cues_and_extends_duration(self):
        cues = {
            "intro": {"text": "Intro line", "wav_path": "/tmp/a.wav", "duration": 2.4},
            "clue_1": {"text": "Clue 1 line", "wav_path": "/tmp/b.wav", "duration": 2.2},
            "clue_2": {"text": "Clue 2 line", "wav_path": "/tmp/c.wav", "duration": 2.2},
            "cliffhanger": {"text": "Cliff line", "wav_path": "/tmp/d.wav", "duration": 2.4},
            "outro": {"text": "Outro line", "wav_path": "/tmp/e.wav", "duration": 2.6},
        }
        cue_timeline, sfx_timeline, resolved, total_dur = tat.build_this_and_that_timeline(cues)
        self.assertEqual(len(cue_timeline), 5)
        self.assertEqual(len(resolved), 5)
        self.assertEqual(sfx_timeline, list(tat.DEFAULT_SOUND_EVENTS))

        # Cues must be strictly non-overlapping
        for prev, curr in zip(resolved, resolved[1:]):
            self.assertGreaterEqual(curr["start"], prev["end"])

        # Total duration must dynamically extend past default 9.0s to fit the outro cleanly
        self.assertGreater(total_dur, tat.DURATION_SEC)
        self.assertGreaterEqual(total_dur, resolved[-1]["end"] + tat.OUTRO_TAIL_BUFFER_SEC - 0.05)

    def test_timeline_keeps_base_duration_when_cues_empty(self):
        cue_timeline, sfx_timeline, resolved, total_dur = tat.build_this_and_that_timeline({})
        self.assertEqual(cue_timeline, [])
        self.assertEqual(resolved, [])
        self.assertEqual(total_dur, tat.DURATION_SEC)
        self.assertEqual(sfx_timeline, list(tat.DEFAULT_SOUND_EVENTS))


class TestThisAndThatSinglePassRender(unittest.TestCase):
    def _make_fake_playwright(self):
        buf = io.BytesIO()
        Image.new("RGBA", (1080, 1920), (14, 14, 14, 255)).save(buf, format="PNG")
        png_bytes = buf.getvalue()

        fake_page = AsyncMock()
        fake_page.screenshot.return_value = png_bytes
        fake_page.evaluate.return_value = [
            {"family": fam, "weight": wt, "status": "loaded"}
            for fam, wt in tat.EXPECTED_BRAND_FONT_FACES
        ]
        fake_browser = AsyncMock()
        fake_browser.new_page.return_value = fake_page
        fake_pw = AsyncMock()
        fake_pw.chromium.launch.return_value = fake_browser

        class FakeAsyncPlaywright:
            async def __aenter__(self):
                return fake_pw

            async def __aexit__(self, *args):
                return False

        return FakeAsyncPlaywright(), fake_page

    def test_render_video_en_and_es_single_pass_no_jpegs_and_faststart(self):
        for lang in ("en", "es"):
            with self.subTest(lang=lang), tempfile.TemporaryDirectory() as out_dir:
                out_mp4 = os.path.join(out_dir, f"tat_{lang}.mp4")
                fake_pw_ctx, fake_page = self._make_fake_playwright()
                captured_cmds: list[list[str]] = []
                observed_temp_jpegs: list[str] = []

                orig_build_cmd = tat.build_rawvideo_pipe_cmd
                orig_open_pipe = tat.open_rawvideo_ffmpeg_pipe

                def spy_build_cmd(*args, **kwargs):
                    cmd = orig_build_cmd(*args, **kwargs)
                    captured_cmds.append(cmd)
                    return cmd

                def spy_open_pipe(cmd):
                    # Check no .jpg files exist in any active this_and_that_render_* temp dir
                    for td in glob.glob(
                        os.path.join(tempfile.gettempdir(), "this_and_that_render_*")
                    ):
                        observed_temp_jpegs.extend(
                            glob.glob(os.path.join(td, "**", "*.jpg"), recursive=True)
                        )
                    return orig_open_pipe(cmd)

                async def fake_pre_synth(script_dict, temp_dir, lang="en", **_kwargs):
                    cues = {}
                    for k, text in script_dict.items():
                        wav_p = _make_dummy_wav(os.path.join(temp_dir, f"cue_{k}.wav"), 0.5)
                        cues[k] = {"text": text, "wav_path": wav_p, "duration": 0.5}
                    return cues

                with (
                    patch.object(tat, "async_playwright", return_value=fake_pw_ctx),
                    patch.object(tat, "pre_synthesize_voice_script", side_effect=fake_pre_synth),
                    patch.object(tat, "build_rawvideo_pipe_cmd", side_effect=spy_build_cmd),
                    patch.object(tat, "open_rawvideo_ffmpeg_pipe", side_effect=spy_open_pipe),
                ):
                    result = asyncio.run(
                        tat.render_video(game_day=2, output_mp4=out_mp4, lang=lang)
                    )

                self.assertEqual(result, out_mp4)
                self.assertTrue(os.path.exists(out_mp4))
                self.assertGreater(os.path.getsize(out_mp4), 1000)

                # Zero JPEG files written anywhere
                self.assertEqual(observed_temp_jpegs, [])
                self.assertEqual(glob.glob(os.path.join(out_dir, "*.jpg")), [])
                # Screenshot was captured in memory as PNG (no path argument)
                for call in fake_page.screenshot.call_args_list:
                    self.assertEqual(call.kwargs.get("type"), "png")
                    self.assertNotIn("path", call.kwargs)

                # Single-pass FFmpeg flags
                self.assertEqual(len(captured_cmds), 1)
                cmd = captured_cmds[0]
                self.assertIn("libx264", cmd)
                self.assertIn("-crf", cmd)
                self.assertEqual(cmd[cmd.index("-crf") + 1], "18")
                self.assertIn("-pix_fmt", cmd)
                self.assertIn("yuv420p", cmd)
                self.assertIn("-af", cmd)
                self.assertIn("loudnorm=I=-14:TP=-1.5:LRA=11", cmd)
                self.assertIn("-movflags", cmd)
                self.assertEqual(cmd[cmd.index("-movflags") + 1], "+faststart")

                # Verify moov before mdat in output MP4
                atoms = _find_top_level_mp4_atoms(out_mp4)
                self.assertIn("moov", atoms)
                self.assertIn("mdat", atoms)
                self.assertLess(atoms.index("moov"), atoms.index("mdat"))

    def test_render_video_graceful_fallback_when_tts_raises(self):
        with tempfile.TemporaryDirectory() as out_dir:
            out_mp4 = os.path.join(out_dir, "tat_fallback.mp4")
            fake_pw_ctx, _ = self._make_fake_playwright()

            with (
                patch.object(tat, "async_playwright", return_value=fake_pw_ctx),
                patch.object(
                    tat,
                    "pre_synthesize_voice_script",
                    new=AsyncMock(side_effect=RuntimeError("edge-tts offline")),
                ),
            ):
                result = asyncio.run(tat.render_video(game_day=2, output_mp4=out_mp4, lang="en"))

            self.assertEqual(result, out_mp4)
            self.assertTrue(os.path.exists(out_mp4))
            atoms = _find_top_level_mp4_atoms(out_mp4)
            self.assertLess(atoms.index("moov"), atoms.index("mdat"))


class TestUploadDailyShortsPassesLangToThisAndThat(unittest.IsolatedAsyncioTestCase):
    async def test_upload_daily_shorts_forwards_lang_en_and_es(self):
        for target_lang in ("en", "es"):
            with self.subTest(lang=target_lang):
                captured = {}

                async def _fake_render_video(game_day, output_mp4, lang="en"):
                    captured["game_day"] = game_day
                    captured["output_mp4"] = output_mp4
                    captured["lang"] = lang
                    os.makedirs(os.path.dirname(output_mp4), exist_ok=True)
                    with open(output_mp4, "wb") as f:
                        f.write(b"mock")
                    return output_mp4

                with (
                    patch(
                        "render_this_and_that_final_video.render_video",
                        new=AsyncMock(side_effect=_fake_render_video),
                    ),
                    patch.object(uds, "ensure_server_running", return_value=None),
                    patch.object(uds, "is_youtube_already_uploaded", return_value=False),
                    patch.object(uds, "is_ig_already_posted", return_value=False),
                ):
                    await uds.process_all_games(
                        mode="this_and_that",
                        selected_game="this_and_that",
                        date="2026-12-20",
                        lang=target_lang,
                        dry_run=True,
                        no_youtube=True,
                        no_instagram=True,
                        no_tiktok=True,
                    )

                self.assertEqual(captured.get("lang"), target_lang)
                if captured.get("output_mp4") and os.path.exists(captured["output_mp4"]):
                    os.remove(captured["output_mp4"])


if __name__ == "__main__":
    unittest.main()

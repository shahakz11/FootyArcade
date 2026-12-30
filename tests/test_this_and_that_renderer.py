#!/usr/bin/env python3
"""
tests/test_this_and_that_renderer.py

Unit and integration tests for render_this_and_that_final_video.py:
- <base href> injection and EN/ES HTML localization
- resolve_criteria_info and format_position_pill in EN and ES
- SFX timeline and fixed base duration without narration
- Single-pass rawvideo (rgb24) FFmpeg pipe with CRF 18, yuv420p, loudnorm, +faststart
- Zero JPEG files written to disk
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

from PIL import Image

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
        self.assertIn("rotateX(18deg)", template)
        self.assertIn("top: 0;", template)
        self.assertIn("height: 1920px;", template)
        self.assertNotIn("fonts.googleapis.com", template)

        for lang, expected_html_lang, expected_reveal, expected_locked_nat in [
            ("en", "en", "REVEAL", "🔒 NAT"),
            ("es", "es", "SOLUCIÓN", "🔒 PAÍS"),
            ("pt", "pt-BR", "RESPOSTA", "🔒 PAÍS"),
        ]:
            expected_prompt = tat.UI_COPY[lang]["header_prompt"]
            expected_btn = tat.UI_COPY[lang]["footer_btn_text"]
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
            self.assertIn(f'<html lang="{expected_html_lang}">', rendered)
            self.assertIn(expected_prompt, rendered)
            self.assertIn(expected_btn, rendered)
            self.assertIn(f"const revealLabel = {tat.json.dumps(expected_reveal)};", rendered)
            self.assertIn(f"const lockedPosLabel = {tat.json.dumps('🔒 POS')};", rendered)
            self.assertIn(
                f"const lockedNatLabel = {tat.json.dumps(expected_locked_nat)};", rendered
            )
            self.assertIn("countdownFill.style.width = '0%';", rendered)
            self.assertNotIn("countdownFill.style.width = '100%';", rendered)
            for legacy_go in ('"GO!"', '"¡YA!"', '"VAI!"'):
                self.assertNotIn(legacy_go, rendered)
            self.assertNotIn("{html_lang}", rendered)
            self.assertNotIn("{connector_and}", rendered)
            self.assertNotIn("{header_prompt}", rendered)
            self.assertNotIn("{footer_cta_text}", rendered)
            self.assertNotIn("{footer_btn_text}", rendered)


class TestThisAndThatTimelineAndDuration(unittest.TestCase):
    def test_timeline_returns_default_sfx_and_base_duration(self):
        sfx_timeline, total_dur = tat.build_this_and_that_timeline()
        self.assertEqual(total_dur, tat.DURATION_SEC)
        self.assertEqual(sfx_timeline, list(tat.DEFAULT_SOUND_EVENTS))

    def test_default_sound_events_timestamps_match_drop_countdown_and_reveals(self):
        self.assertEqual(
            tat.DEFAULT_SOUND_EVENTS,
            [
                ("whoosh", 0.10),
                ("whoosh", 0.45),
                ("whoosh", 0.80),
                ("tick_3", 1.2),
                ("tick_2", 2.2),
                ("tick_1", 3.2),
                ("tick_go", 4.2),
                ("correct", 4.2),
                ("correct", 5.4),
            ],
        )

    def test_compute_frame_visual_state_transitions_across_all_phases(self):
        players = [
            {
                "idx": i,
                "pair_group": i // 2,
                "name": f"Player {i}",
                "reveal_time": tat.get_reveal_schedule(6).get(i),
            }
            for i in range(6)
        ]

        # Opening empty hold ends at 0.10s
        drops_0, cd_0, rev_0, pulse_0 = tat.compute_frame_visual_state(0, players)
        self.assertEqual(drops_0[0][0], "0")
        self.assertEqual(cd_0, ("hidden", 0))
        self.assertEqual(rev_0, ("hidden",) * 6)
        self.assertEqual(pulse_0, -1)

        # At 0.5s: pair 0 landed (0.10 + 0.30 = 0.40s), pair 1 mid-drop (0.45s), pair 2 hidden (0.80s)
        drops_05, cd_05, rev_05, _ = tat.compute_frame_visual_state(int(0.5 * tat.FPS), players)
        self.assertEqual(drops_05[0], ("1", "1.000"))
        self.assertEqual(drops_05[1], ("1", "1.000"))
        self.assertEqual(drops_05[2][0], "1")
        self.assertEqual(drops_05[4][0], "0")
        self.assertEqual(cd_05, ("hidden", 0))
        self.assertEqual(rev_05, ("hidden",) * 6)

        # All 6 slots landed by 1.20s (pair 2 finishes at 0.80 + 0.30 = 1.10s)
        drops_12, _, _, _ = tat.compute_frame_visual_state(round(1.2 * tat.FPS), players)
        self.assertTrue(all(d == ("1", "1.000") for d in drops_12))

        # Synced 3-2-1 countdown during 1.2s..4.2s
        _, cd_12, _, _ = tat.compute_frame_visual_state(round(1.2 * tat.FPS), players)
        _, cd_22, _, _ = tat.compute_frame_visual_state(round(2.2 * tat.FPS), players)
        _, cd_32, _, _ = tat.compute_frame_visual_state(round(3.2 * tat.FPS), players)
        self.assertEqual(cd_12[0], "3")
        self.assertEqual(cd_22[0], "2")
        self.assertEqual(cd_32[0], "1")
        self.assertGreater(cd_12[1], cd_22[1])
        self.assertGreater(cd_22[1], cd_32[1])

        # First reveal at 4.2s (flipping -> revealed by 4.5s), second reveal at 5.4s
        _, cd_42, rev_42, pulse_42 = tat.compute_frame_visual_state(round(4.2 * tat.FPS), players)
        self.assertEqual(cd_42, ("reveal", 0))
        self.assertTrue(rev_42[0].startswith("flip:"))
        self.assertEqual(rev_42[1], "hidden")
        self.assertGreaterEqual(pulse_42, 0)

        _, _, rev_45, _ = tat.compute_frame_visual_state(round(4.5 * tat.FPS), players)
        self.assertEqual(rev_45[0], "revealed")
        self.assertEqual(rev_45[1], "hidden")

        _, _, rev_58, pulse_58 = tat.compute_frame_visual_state(round(5.8 * tat.FPS), players)
        self.assertEqual(rev_58[0], "revealed")
        self.assertEqual(rev_58[1], "revealed")
        self.assertEqual(rev_58[2:], ("hidden", "hidden", "hidden", "hidden"))

        # Pulse phase progresses during 4.2s..9.0s so unrevealed slots never freeze
        pulse_phases = {
            tat.compute_frame_visual_state(f, players)[3]
            for f in range(round(4.2 * tat.FPS), tat.TOTAL_FRAMES)
        }
        self.assertEqual(pulse_phases, set(range(tat.PULSE_PHASE_BINS)))
        self.assertIn(pulse_58, pulse_phases)

    def test_safe_fallback_when_player_count_under_three(self):
        self.assertEqual(tat.get_reveal_schedule(0), {})
        self.assertEqual(tat.get_reveal_schedule(1), {0: 4.2})
        self.assertEqual(tat.get_reveal_schedule(2), {0: 4.2})
        self.assertEqual(tat.get_reveal_schedule(3), {0: 4.2, 1: 5.4})

        timeline_2, dur_2 = tat.build_this_and_that_timeline(player_count=2)
        self.assertEqual(dur_2, tat.DURATION_SEC)
        correct_events = [ts for ev, ts in timeline_2 if ev == "correct"]
        self.assertEqual(correct_events, [4.2])

        players_2 = [{"idx": i, "pair_group": i // 2} for i in range(2)]
        _, _, rev_80, _ = tat.compute_frame_visual_state(int(8.0 * tat.FPS), players_2)
        self.assertEqual(rev_80, ("revealed", "hidden"))

    def test_format_nameplate_text_and_footer_cta_text(self):
        self.assertEqual(tat.format_nameplate_text("Arjen Robben"), "ARJEN ROBBEN")
        self.assertEqual(tat.format_nameplate_text("Pierre-Emerick Aubameyang"), "P. AUBAMEYANG")
        self.assertLessEqual(
            len(tat.format_nameplate_text("Verylongfirstname Verylonglastname")), 18
        )
        self.assertEqual(tat.format_nameplate_text(""), "???")

        self.assertIn("4", tat.format_footer_cta_text(4, lang="en"))
        self.assertIn("4", tat.format_footer_cta_text(4, lang="es"))
        self.assertIn("LAST", tat.format_footer_cta_text(1, lang="en"))
        self.assertIn("ÚLTIMO", tat.format_footer_cta_text(1, lang="es"))
        self.assertEqual(
            tat.format_footer_cta_text(0, lang="en"), tat.UI_COPY["en"]["footer_cta_text"]
        )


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

                with (
                    patch.object(tat, "async_playwright", return_value=fake_pw_ctx),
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


class TestUploadDailyShortsPassesLangToThisAndThat(unittest.IsolatedAsyncioTestCase):
    async def test_upload_daily_shorts_renders_english_only(self):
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
                dry_run=True,
                no_youtube=True,
                no_instagram=True,
                no_tiktok=True,
            )

        self.assertEqual(captured.get("lang"), "en")
        if captured.get("output_mp4") and os.path.exists(captured["output_mp4"]):
            os.remove(captured["output_mp4"])


if __name__ == "__main__":
    unittest.main()

#!/usr/bin/env python3
"""
Automated Hermetic Verification Test Suite for Milestone 3:
Remotion Dynamic Overlay Engine & Video Composition.
"""

import json
import os
import re
import subprocess
import unittest
from pathlib import Path
import numpy as np
from PIL import Image

WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
VIDEO_ENGINE_DIR = WORKSPACE_ROOT / "video_engine"
OUTPUT_DIR = WORKSPACE_ROOT / "output_shorts"


class TestRemotionComposition(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

    def test_01_package_setup_and_components_exist(self):
        """Verify package.json, remotion.config.ts, and all required 5-layer components exist."""
        pkg_json_path = VIDEO_ENGINE_DIR / "package.json"
        self.assertTrue(pkg_json_path.exists(), "video_engine/package.json must exist")

        with open(pkg_json_path, "r", encoding="utf-8") as f:
            pkg_data = json.load(f)

        deps = pkg_data.get("dependencies", {})
        self.assertIn("remotion", deps, "remotion must be in dependencies")
        self.assertIn("@remotion/cli", deps, "@remotion/cli must be in dependencies")
        self.assertIn("react", deps, "react must be in dependencies")
        self.assertIn("react-dom", deps, "react-dom must be in dependencies")

        # Config check
        config_path = VIDEO_ENGINE_DIR / "remotion.config.ts"
        self.assertTrue(config_path.exists(), "video_engine/remotion.config.ts must exist")
        config_content = config_path.read_text(encoding="utf-8")
        self.assertIn("overrideWidth(1080)", config_content)
        self.assertIn("overrideHeight(1920)", config_content)
        self.assertIn("overrideFps(30)", config_content)
        self.assertIn("swangle", config_content.lower())
        self.assertIn("angle", config_content.lower())
        self.assertIn("setChromiumOpenGlRenderer", config_content)

        # Public symlinks
        public_assets = VIDEO_ENGINE_DIR / "public" / "assets"
        public_data = VIDEO_ENGINE_DIR / "public" / "data"
        self.assertTrue(public_assets.exists(), "video_engine/public/assets symlink must exist")
        self.assertTrue(public_data.exists(), "video_engine/public/data symlink must exist")

        # Components check
        components_dir = VIDEO_ENGINE_DIR / "src" / "components"
        required_components = [
            "BackgroundLayer.tsx",
            "AvatarLayer.tsx",
            "ComparisonCard.tsx",
            "HUDOverlay.tsx",
            "AudioMixer.tsx",
        ]
        for comp in required_components:
            comp_path = components_dir / comp
            self.assertTrue(
                comp_path.exists(), f"Component {comp} must exist in video_engine/src/components/"
            )

        # Root and Composition
        self.assertTrue((VIDEO_ENGINE_DIR / "src" / "LineMUpComposition.tsx").exists())
        self.assertTrue((VIDEO_ENGINE_DIR / "src" / "index.ts").exists())
        self.assertTrue((VIDEO_ENGINE_DIR / "src" / "Root.tsx").exists())
        self.assertTrue((VIDEO_ENGINE_DIR / "src" / "types.ts").exists())

    def test_02_typescript_interfaces_and_audio_assets(self):
        """Verify types.ts supports dual-case fields and audio assets exist."""
        types_path = VIDEO_ENGINE_DIR / "src" / "types.ts"
        content = types_path.read_text(encoding="utf-8")
        self.assertIn("LineUpVideoPayload", content)
        self.assertIn("Round", content)
        self.assertIn("PlayerCard", content)
        self.assertIn("Club", content)
        self.assertIn("Decision", content)
        self.assertIn("OutroCTA", content)

        # Check required active audio files
        audio_dir = WORKSPACE_ROOT / "assets" / "audio"
        for sfx in [
            "brazilian_phonk_drift.wav",
            "modern_whoosh.wav",
            "modern_impact.wav",
        ]:
            self.assertTrue(
                (audio_dir / sfx).exists(), f"Audio asset {sfx} must exist in assets/audio/"
            )

        # Check active avatar clips
        avatar_dir = WORKSPACE_ROOT / "assets" / "avatar_clips"
        for clip in [
            "avatar_point_up_idle.mp4",
            "avatar_point_left.mp4",
            "avatar_point_right.mp4",
            "avatar_neutral_idle.mp4",
        ]:
            self.assertTrue(
                (avatar_dir / clip).exists(),
                f"Avatar clip {clip} must exist in assets/avatar_clips/",
            )

    def test_03_remotion_bundle_compilation(self):
        """Verify Remotion bundle compiles cleanly without Webpack or TypeScript errors."""
        cmd = ["npx", "remotion", "bundle", "src/index.ts"]
        env = {**os.environ, "CI": "true"}
        res = subprocess.run(
            cmd,
            cwd=str(VIDEO_ENGINE_DIR),
            input="n\n",
            capture_output=True,
            text=True,
            env=env,
            timeout=90,
        )
        self.assertEqual(
            res.returncode,
            0,
            f"Remotion bundle failed with exit code {res.returncode}.\nSTDOUT: {res.stdout}\nSTDERR: {res.stderr}",
        )

    def test_04_render_still_frame(self):
        """Render a still frame at decision point (frame 90 = 3.0s in Round 1) to verify zero rendering errors."""
        test_frame_path = OUTPUT_DIR / "test_frame.png"
        if test_frame_path.exists():
            test_frame_path.unlink()

        cmd = [
            "npx",
            "remotion",
            "still",
            "src/index.ts",
            "LineMUpMatch",
            str(test_frame_path),
            "--frame=90",
            "--props=../data/video_payloads/linemup_day_1.json",
        ]
        env = {**os.environ, "CI": "true"}

        res = subprocess.run(
            cmd,
            cwd=str(VIDEO_ENGINE_DIR),
            input="n\n",
            capture_output=True,
            text=True,
            env=env,
            timeout=120,
        )
        self.assertEqual(
            res.returncode,
            0,
            f"Remotion still rendering failed with exit code {res.returncode}.\nSTDOUT: {res.stdout}\nSTDERR: {res.stderr}",
        )
        self.assertTrue(test_frame_path.exists(), "test_frame.png must be created")
        file_size = test_frame_path.stat().st_size
        self.assertGreater(
            file_size, 50000, f"Rendered frame should be > 50KB, got {file_size} bytes"
        )

        # Verify resolution with ffprobe
        probe_cmd = [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height",
            "-of",
            "csv=s=x:p=0",
            str(test_frame_path),
        ]
        probe_res = subprocess.run(probe_cmd, stdout=subprocess.PIPE, text=True)
        self.assertEqual(
            probe_res.stdout.strip(), "1080x1920", "Rendered frame must be exactly 1080x1920"
        )

    def test_05_render_intro_and_outro_frames(self):
        """Verify intro hook (frame 15) and outro CTA (frame 910) render successfully."""
        env = {**os.environ, "CI": "true"}

        for frame_idx, filename in [(15, "test_intro_frame.png"), (910, "test_outro_frame.png")]:
            target_path = OUTPUT_DIR / filename
            if target_path.exists():
                target_path.unlink()

            cmd = [
                "npx",
                "remotion",
                "still",
                "src/index.ts",
                "LineMUpMatch",
                str(target_path),
                f"--frame={frame_idx}",
                "--props=../data/video_payloads/linemup_day_1.json",
            ]

            res = subprocess.run(
                cmd,
                cwd=str(VIDEO_ENGINE_DIR),
                input="n\n",
                capture_output=True,
                text=True,
                env=env,
                timeout=120,
            )
            self.assertEqual(res.returncode, 0, f"Rendering frame {frame_idx} failed: {res.stderr}")
            self.assertTrue(target_path.exists(), f"{filename} must be created")
            self.assertGreater(target_path.stat().st_size, 50000)

    def test_06_avatar_chroma_key_opacity_and_playback_sync(self):
        """Verify Marco's avatar has solid opacity (> 0.8) and video playback synchronization."""
        avatar_layer_path = VIDEO_ENGINE_DIR / "src" / "components" / "AvatarLayer.tsx"
        self.assertTrue(avatar_layer_path.exists(), "AvatarLayer.tsx must exist")
        code = avatar_layer_path.read_text(encoding="utf-8")

        # 1. Verify tuned SVG filter coefficients and transfer parameters
        self.assertTrue(
            bool(re.search(r"0\.7\s+-1\.6\s+0\.7\s+0\.0\s+0\.8", code)),
            "AvatarLayer.tsx must use tuned feColorMatrix coefficients [0.7 -1.6 0.7 0.0 0.8]",
        )
        self.assertIn('slope="5.0"', code, "feFuncA must use slope=5.0")
        self.assertIn('intercept="-2.0"', code, "feFuncA must use intercept=-2.0")

        # 2. Verify sequence and loop synchronization without 2x speed artifact
        self.assertIn("<Sequence", code, "AvatarLayer must use Sequence for timeline segments")
        self.assertIn("<Loop", code, "AvatarLayer must use Loop for clip duration looping")
        self.assertNotIn(
            "startFrom={startFrom}", code, "AvatarLayer must not pass dynamic startFrom to Video"
        )

        # 3. Quantitative simulation on anchor frame
        anchor_path = WORKSPACE_ROOT / "assets" / "avatar_clips" / "marco_casual_still_anchor.png"
        self.assertTrue(anchor_path.exists(), "marco_casual_still_anchor.png must exist")
        im = Image.open(anchor_path)
        arr = np.array(im).astype(float) / 255.0
        R, G, B = arr[:, :, 0], arr[:, :, 1], arr[:, :, 2]
        is_bg = (G > 0.4) & (G > R + 0.1) & (G > B + 0.1)
        is_marco = ~is_bg

        # Apply SVG chroma-key filter formula
        mask = 0.7 * R - 1.6 * G + 0.7 * B + 0.8
        alpha = np.clip(5.0 * mask - 2.0, 0.0, 1.0)

        mean_alpha = float(np.mean(alpha[is_marco]))
        solid_ratio = float(np.sum(alpha[is_marco] > 0.8) / np.sum(is_marco))
        bg_clean_ratio = float(np.sum(alpha[is_bg] == 0.0) / np.sum(is_bg))

        self.assertGreater(
            mean_alpha, 0.8, f"Marco presenter mean alpha must be > 0.8, got {mean_alpha:.3f}"
        )
        self.assertGreater(
            solid_ratio,
            0.95,
            f"Over 95% of Marco pixels must be solid (alpha > 0.8), got {solid_ratio * 100:.1f}%",
        )
        self.assertGreater(
            bg_clean_ratio,
            0.99,
            f"Over 99% of green screen background must be completely keyed out, got {bg_clean_ratio * 100:.1f}%",
        )

        # 4. Check rendered test_frame.png
        test_frame_path = OUTPUT_DIR / "test_frame.png"
        self.assertTrue(test_frame_path.exists(), "output_shorts/test_frame.png must exist")
        tf_im = Image.open(test_frame_path)
        tf_arr = np.array(tf_im)

        # Marco's torso spatial bounding box in 1080x1920 layout
        torso = tf_arr[1100:1500, 400:680]
        torso_std = float(np.std(torso))
        self.assertGreater(
            torso_std,
            10.0,
            f"Rendered test frame Marco torso should have detailed clothing structure (std > 10.0), got {torso_std:.2f}",
        )

    def test_07_dynamic_payload_metadata_and_source_contracts(self):
        """Verify Root.tsx, LineMUpComposition.tsx, ComparisonCard.tsx, and AudioMixer.tsx implement dynamic contracts."""
        root_code = (VIDEO_ENGINE_DIR / "src" / "Root.tsx").read_text(encoding="utf-8")
        self.assertIn("calculateMetadata", root_code)

        comp_code = (VIDEO_ENGINE_DIR / "src" / "LineMUpComposition.tsx").read_text(
            encoding="utf-8"
        )
        self.assertNotIn("8-ROUND HISTORIC CLASH", comp_code)
        self.assertIn("-ROUND HISTORIC CLASH", comp_code)
        self.assertIn("decisionOffsetFrames", comp_code)

        card_code = (VIDEO_ENGINE_DIR / "src" / "components" / "ComparisonCard.tsx").read_text(
            encoding="utf-8"
        )
        self.assertIn("decisionOffsetFrames", card_code)
        self.assertNotIn("localFrame - 36", card_code)
        self.assertIn("onError", card_code)
        self.assertIn("staticFile(", card_code)

        audio_code = (VIDEO_ENGINE_DIR / "src" / "components" / "AudioMixer.tsx").read_text(
            encoding="utf-8"
        )
        self.assertIn("totalDurationFrames", audio_code)
        self.assertIn("interpolate(", audio_code)

    def test_08_dynamic_round_count_and_broken_portrait_fallback(self):
        """Verify a 5-round payload with a local cached portrait and broken portrait URL renders cleanly."""
        day1_path = WORKSPACE_ROOT / "data" / "video_payloads" / "linemup_day_1.json"
        with open(day1_path, "r", encoding="utf-8") as f:
            payload = json.load(f)

        payload["rounds"] = payload["rounds"][:5]
        for idx, r in enumerate(payload["rounds"], 1):
            start = round(2.0 + (idx - 1) * 3.6, 2)
            decision = round(start + 0.8, 2)
            end = round(start + 3.6, 2)
            r["start_sec"] = r["startSec"] = start
            r["decision_sec"] = r["decisionSec"] = decision
            r["end_sec"] = r["endSec"] = end
            # Left uses an existing local portrait asset; right uses a broken URL to test silhouette fallback
            for key in ("player_left", "playerLeft"):
                r[key]["image_url"] = "assets/portraits/tm_288230.jpg"
                r[key]["imageUrl"] = "assets/portraits/tm_288230.jpg"
            for key in ("player_right", "playerRight"):
                r[key]["image_url"] = "assets/portraits/nonexistent_portrait_404.jpg"
                r[key]["imageUrl"] = "assets/portraits/nonexistent_portrait_404.jpg"

        payload["outro_cta"]["start_sec"] = payload["outro_cta"]["startSec"] = 20.0
        payload["outro_cta"]["duration_sec"] = payload["outro_cta"]["durationSec"] = 3.0
        payload["outroCta"] = payload["outro_cta"]
        payload["duration_sec"] = payload["durationSec"] = 23.0

        props_path = OUTPUT_DIR / "test_dynamic_5rounds.json"
        out_frame = OUTPUT_DIR / "test_dynamic_decision_frame.png"
        props_path.write_text(json.dumps(payload), encoding="utf-8")
        if out_frame.exists():
            out_frame.unlink()

        try:
            cmd = [
                "npx",
                "remotion",
                "still",
                "src/index.ts",
                "LineMUpMatch",
                str(out_frame),
                "--frame=90",
                f"--props={props_path}",
            ]
            env = {**os.environ, "CI": "true"}
            res = subprocess.run(
                cmd,
                cwd=str(VIDEO_ENGINE_DIR),
                input="n\n",
                capture_output=True,
                text=True,
                env=env,
                timeout=120,
            )
            self.assertEqual(
                res.returncode,
                0,
                f"Dynamic 5-round render with broken portrait fallback failed:\nSTDOUT: {res.stdout}\nSTDERR: {res.stderr}",
            )
            self.assertTrue(out_frame.exists(), "Dynamic decision frame must be created")
            self.assertGreater(out_frame.stat().st_size, 50000)
        finally:
            if props_path.exists():
                props_path.unlink()
            if out_frame.exists():
                out_frame.unlink()

    def test_09_spanish_localization_audio_mixer_and_caption_contracts(self):
        """Verify types.ts, ComparisonCard.tsx, AudioMixer.tsx, and LineMUpComposition.tsx contracts."""
        from scripts.extract_linem_up_video_payload import LineUpVideoExtractor, POSITION_COORDS

        types_code = (VIDEO_ENGINE_DIR / "src" / "types.ts").read_text(encoding="utf-8")
        card_code = (VIDEO_ENGINE_DIR / "src" / "components" / "ComparisonCard.tsx").read_text(
            encoding="utf-8"
        )
        audio_code = (VIDEO_ENGINE_DIR / "src" / "components" / "AudioMixer.tsx").read_text(
            encoding="utf-8"
        )
        comp_code = (VIDEO_ENGINE_DIR / "src" / "LineMUpComposition.tsx").read_text(
            encoding="utf-8"
        )

        # Every round label key from Python extractor exists in TypeScript ROUND_LABEL_ES_MAP
        for en_label in LineUpVideoExtractor.ROUND_LABEL_ES_MAP:
            self.assertIn(
                f"'{en_label}'",
                types_code,
                f"ROUND_LABEL_ES_MAP in types.ts missing key: {en_label}",
            )
        self.assertIn(r"\(MISSING\)", types_code)
        self.assertIn("(OCULTO)", types_code)

        # Every position in POSITION_COORDS exists in TypeScript POSITION_ES_MAP
        for pos in POSITION_COORDS:
            self.assertIn(
                pos.lower(),
                types_code,
                f"POSITION_ES_MAP in types.ts missing position: {pos}",
            )

        # ComparisonCard localizes position, age suffix, and fallback criterion
        self.assertIn("getPlayerPosition", card_code)
        self.assertIn("formatPlayerAge", card_code)
        self.assertNotIn("player.position || 'Player'", card_code)
        self.assertNotIn("{player.ageAtMatch}y", card_code)
        self.assertIn("Valor Máximo", card_code)

        # AudioMixer reads rotated musicTrack from props with default fallback (no narrationAudio)
        self.assertIn("musicTrack", audio_code)
        self.assertNotIn("narrationAudio", audio_code)
        self.assertIn("DEFAULT_MUSIC_TRACK", audio_code)
        self.assertNotIn("staticFile('assets/audio/brazilian_phonk_drift.wav')", audio_code)
        self.assertIn("DEFAULT_MUSIC_TRACK = 'assets/audio/brazilian_phonk_drift.wav'", types_code)

        # LineMUpComposition passes musicTrack without narrationAudio or burned-in subtitle captions
        self.assertNotIn("getCaptions", comp_code)
        self.assertNotIn("activeCaption", comp_code)
        self.assertNotIn("CaptionCue", types_code)
        self.assertNotIn("getCaptions", types_code)
        self.assertNotIn("captions?:", types_code)
        self.assertIn("musicTrack={musicTrack}", comp_code)
        self.assertNotIn("narrationAudio", comp_code)


if __name__ == "__main__":
    unittest.main()

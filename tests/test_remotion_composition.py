#!/usr/bin/env python3
"""
Automated Hermetic Verification Test Suite for Milestone 3:
Remotion Dynamic Overlay Engine & Video Composition.
"""

import json
import os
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

        with open(pkg_json_path, encoding="utf-8") as f:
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
        """Verify types.ts declares canonical snake_case interfaces and audio assets exist."""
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

        # Check active avatar clips (source MP4s and pre-keyed transparent WebMs)
        avatar_dir = WORKSPACE_ROOT / "assets" / "avatar_clips"
        for clip in [
            "avatar_point_up_idle.mp4",
            "avatar_point_left.mp4",
            "avatar_point_right.mp4",
            "avatar_neutral_idle.mp4",
            "avatar_point_up_idle.webm",
            "avatar_point_left.webm",
            "avatar_point_right.webm",
            "avatar_neutral_idle.webm",
            "avatar_walk_off_left.webm",
            "avatar_walk_off_right.webm",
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

        # Verify resolution with Pillow
        with Image.open(test_frame_path) as rendered_im:
            self.assertEqual(
                rendered_im.size,
                (1080, 1920),
                f"Rendered frame must be exactly 1080x1920, got {rendered_im.size}",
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
        """Verify live SVG chroma-key is removed, pre-keyed WebM alpha clips are clean, and playback stays synced."""
        import tempfile

        from scripts.prekey_avatar_clips import ALL_AVATAR_CLIPS, resolve_media_binary

        avatar_layer_path = VIDEO_ENGINE_DIR / "src" / "components" / "AvatarLayer.tsx"
        self.assertTrue(avatar_layer_path.exists(), "AvatarLayer.tsx must exist")
        code = avatar_layer_path.read_text(encoding="utf-8")

        # 1. Verify live SVG chroma-key filter is removed and OffthreadVideo uses transparent WebM
        self.assertNotIn(
            "avatar-chroma-key",
            code,
            "AvatarLayer.tsx must not define or reference the live #avatar-chroma-key SVG filter",
        )
        self.assertNotIn(
            "<feColorMatrix",
            code,
            "AvatarLayer.tsx must not run per-frame SVG feColorMatrix chroma-keying",
        )
        self.assertIn(
            "transparent",
            code,
            "AvatarLayer.tsx must enable the transparent prop on <OffthreadVideo>",
        )
        self.assertIn(
            ".webm",
            code,
            "AvatarLayer.tsx must load pre-keyed .webm avatar clips",
        )

        # 2. Verify sequence and loop synchronization without 2x speed artifact
        self.assertIn("<Sequence", code, "AvatarLayer must use Sequence for timeline segments")
        self.assertIn("<Loop", code, "AvatarLayer must use Loop for clip duration looping")
        self.assertNotIn(
            "startFrom={startFrom}", code, "AvatarLayer must not pass dynamic startFrom to Video"
        )

        # 3. Verify VP9 codec, 1080x1920 dimensions, alpha_mode=1 metadata, and RGBA alpha channel quality
        avatar_dir = WORKSPACE_ROOT / "assets" / "avatar_clips"
        ffprobe_exe = resolve_media_binary("ffprobe", workspace_root=WORKSPACE_ROOT)
        ffmpeg_exe = resolve_media_binary("ffmpeg", workspace_root=WORKSPACE_ROOT)

        for mp4_name in ALL_AVATAR_CLIPS:
            webm_path = avatar_dir / f"{Path(mp4_name).stem}.webm"
            self.assertTrue(webm_path.exists(), f"Pre-keyed WebM clip missing: {webm_path}")
            self.assertGreater(
                webm_path.stat().st_size,
                50000,
                f"Pre-keyed WebM clip {webm_path.name} is suspiciously small",
            )

            probe = subprocess.run(
                [
                    ffprobe_exe,
                    "-v",
                    "error",
                    "-show_entries",
                    "stream=codec_name,width,height:stream_tags=alpha_mode",
                    "-of",
                    "json",
                    str(webm_path),
                ],
                capture_output=True,
                text=True,
                check=True,
                timeout=30,
            )
            probe_data = json.loads(probe.stdout)
            v_stream = next(
                (s for s in probe_data.get("streams", []) if s.get("codec_name") == "vp9"),
                None,
            )
            self.assertIsNotNone(v_stream, f"{webm_path.name} must contain a VP9 video stream")
            self.assertEqual(v_stream.get("width"), 1080, f"{webm_path.name} width must be 1080")
            self.assertEqual(v_stream.get("height"), 1920, f"{webm_path.name} height must be 1920")
            self.assertEqual(
                str((v_stream.get("tags") or {}).get("alpha_mode", "")),
                "1",
                f"{webm_path.name} must declare Matroska alpha_mode=1",
            )

        # Extract frame 0 with libvpx-vp9 from the core clips to verify solid Marco torso & clean background alpha
        with tempfile.TemporaryDirectory() as tmpdir:
            for core_webm in (
                "avatar_point_up_idle.webm",
                "avatar_point_left.webm",
                "avatar_point_right.webm",
                "avatar_neutral_idle.webm",
            ):
                webm_path = avatar_dir / core_webm
                out_png = Path(tmpdir) / f"{webm_path.stem}_f0.png"
                subprocess.run(
                    [
                        ffmpeg_exe,
                        "-y",
                        "-v",
                        "error",
                        "-c:v",
                        "libvpx-vp9",
                        "-i",
                        str(webm_path),
                        "-vframes",
                        "1",
                        str(out_png),
                    ],
                    capture_output=True,
                    check=True,
                    timeout=30,
                )
                with Image.open(out_png) as frame_im:
                    self.assertEqual(
                        frame_im.mode,
                        "RGBA",
                        f"{core_webm} decoded frame must have an RGBA alpha channel",
                    )
                    arr = np.array(frame_im)
                alpha = arr[:, :, 3].astype(float) / 255.0
                torso_alpha = alpha[1100:1500, 400:680]
                corner_alpha = alpha[0:200, 0:200]
                self.assertGreater(
                    float(np.mean(torso_alpha)),
                    0.95,
                    f"{core_webm} Marco torso mean alpha must be > 0.95",
                )
                self.assertLess(
                    float(np.mean(corner_alpha)),
                    0.02,
                    f"{core_webm} top-left background alpha must be keyed out (< 0.02)",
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
        with open(day1_path, encoding="utf-8") as f:
            payload = json.load(f)

        payload["rounds"] = payload["rounds"][:5]
        for idx, r in enumerate(payload["rounds"], 1):
            start = round(2.0 + (idx - 1) * 3.6, 2)
            decision = round(start + 0.8, 2)
            end = round(start + 3.6, 2)
            r["start_sec"] = start
            r["decision_sec"] = decision
            r["end_sec"] = end
            # Left uses an existing local portrait asset; right uses a broken URL to test silhouette fallback
            r["player_left"]["image_url"] = "assets/portraits/tm_288230.jpg"
            r["player_right"]["image_url"] = "assets/portraits/nonexistent_portrait_404.jpg"

        payload["outro_cta"]["start_sec"] = 20.0
        payload["outro_cta"]["duration_sec"] = 3.0
        payload["duration_sec"] = 23.0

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

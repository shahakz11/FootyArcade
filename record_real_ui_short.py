#!/usr/bin/env python3
import asyncio
import datetime
import os
import sys
import re
import math
import fcntl
import tempfile
import argparse
import cv2
import numpy as np

try:
    from playwright.async_api import async_playwright
except ModuleNotFoundError:  # pragma: no cover - optional in non-browser pipeline tests
    async_playwright = None
from audio_sfx import build_audio_track, mux_audio_to_video
from narration_tts import (
    DEFAULT_MIN_CUE_GAP_SEC,
    get_game_voice_script,
    pre_synthesize_voice_script,
    generate_narration_audio_track_from_cues,
)
from scripts.audio_manager import select_audio_track
from scripts.brand_tokens import (
    FRAME_HEIGHT,
    FRAME_WIDTH,
    MUTED_SLATE,
    PITCH_BLACK,
    PITCH_NEON,
    SAFE_BOTTOM,
    SAFE_LEFT,
    SAFE_RIGHT,
    SAFE_TOP,
    TEXT_CRISP,
)
from scripts.render_helpers import (
    FFMPEG_EXE,
    build_rawvideo_pipe_cmd,
    composite_caption_on_bgr_frame,
    get_active_caption_text,
    open_rawvideo_ffmpeg_pipe,
    render_caption_overlay,
)
from scripts.schedule_resolver import resolve_game_puzzle_ids
from scripts.social_uploader_utils import get_operational_date

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PRIVATE_DIR = os.path.join(BASE_DIR, "private")
RECORDING_LOCK_FILE = os.path.join(PRIVATE_DIR, "record_short_video.lock")

VIEWPORT_WIDTH = 430
VIEWPORT_HEIGHT = 932


def compute_ui_safe_css_offsets(
    viewport_width: int = VIEWPORT_WIDTH,
    viewport_height: int = VIEWPORT_HEIGHT,
) -> dict[str, int]:
    """Derives CSS safe-zone offsets for the 430x932 Playwright viewport from brand_tokens."""
    scale_x = FRAME_WIDTH / viewport_width
    scale_y = FRAME_HEIGHT / viewport_height
    body_padding_top = max(120, math.ceil(SAFE_TOP / scale_y) + 4)
    timer_top = max(124, math.ceil(SAFE_TOP / scale_y) + 7)
    timer_right = max(72, math.ceil((FRAME_WIDTH - SAFE_RIGHT) / scale_x) + 8)
    cta_bottom = max(205, math.ceil((FRAME_HEIGHT - SAFE_BOTTOM) / scale_y) + 10)
    cta_left = max(20, math.ceil(SAFE_LEFT / scale_x))
    cta_right = timer_right
    return {
        "body_padding_top_px": body_padding_top,
        "timer_top_px": timer_top,
        "timer_right_px": timer_right,
        "cta_bottom_px": cta_bottom,
        "cta_left_px": cta_left,
        "cta_right_px": cta_right,
    }


def acquire_recording_lock():
    """Ensures only one video recording runs at a time to prevent port/file collision."""
    os.makedirs(PRIVATE_DIR, exist_ok=True)
    lock_fd = open(RECORDING_LOCK_FILE, "a+")
    try:
        fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        lock_fd.truncate(0)
        lock_fd.write(str(os.getpid()))
        lock_fd.flush()
        return lock_fd
    except (OSError, BlockingIOError):
        print("⚠️ Another video recording process is already running! Waiting for it to finish...")
        fcntl.flock(lock_fd, fcntl.LOCK_EX)
        lock_fd.truncate(0)
        lock_fd.write(str(os.getpid()))
        lock_fd.flush()
        return lock_fd


def release_recording_lock(lock_fd):
    if lock_fd:
        try:
            fcntl.flock(lock_fd, fcntl.LOCK_UN)
            lock_fd.close()
        except Exception:
            pass


def sanitize_filename(name):
    s = str(name).strip().replace(" ", "_")
    return re.sub(r"[^\w\-]", "", s)


def _decode_png_to_bgr_bytes(png_bytes, width, height):
    """Decodes PNG screenshot bytes once, resizes if needed, and returns contiguous BGR24 bytes."""
    nparr = np.frombuffer(png_bytes, np.uint8)
    frame = cv2.imdecode(nparr, cv2.IMREAD_COLOR)
    if frame is None:
        raise RuntimeError("Failed to decode PNG screenshot bytes")
    if frame.shape[1] != width or frame.shape[0] != height:
        frame = cv2.resize(frame, (width, height))
    return np.ascontiguousarray(frame).tobytes()


def get_ui_recorder_cue_keys(game_id):
    """Returns the exact voice cue keys triggered by record_real_ui_short.py for game_id."""
    if game_id in ("top_transfers", "top_scorers"):
        return (
            "intro",
            "guess_5",
            "guess_5_reveal",
            "guess_2",
            "guess_2_reveal",
            "cliffhanger",
        )
    if game_id == "club_connect":
        return ("intro", "clue_1", "clue_2", "cliffhanger")
    if game_id in ("transfer_destination", "player_chain", "passport_fc"):
        return (
            "intro",
            "step_1",
            "step_1_reveal",
            "step_2",
            "step_2_reveal",
            "cliffhanger",
        )
    return ("intro", "cliffhanger")


def filter_voice_script_for_ui_recorder(game_id, voice_script):
    """Filters a game voice script down to only the cue keys actually triggered by the UI recorder."""
    allowed_keys = set(get_ui_recorder_cue_keys(game_id))
    return {k: v for k, v in voice_script.items() if k in allowed_keys}


def compute_hold_frames_for_cue(
    min_frames, cue_duration_sec, fps=30, gap_sec=DEFAULT_MIN_CUE_GAP_SEC
):
    """Computes capture_hold frame count so visuals stay aligned with non-overlapping cue audio."""
    base_frames = max(0, int(min_frames))
    if not cue_duration_sec or cue_duration_sec <= 0:
        return base_frames
    needed_frames = int(math.ceil((float(cue_duration_sec) + max(0.0, float(gap_sec))) * fps))
    return max(base_frames, needed_frames)


async def record_short_video(
    game_id="top_transfers",
    day_offset=0,
    fast_mode=False,
    port=8080,
    force=False,
    lang="en",
    audio_path=None,
):
    norm_lang = "es" if str(lang or "").strip().lower() == "es" else "en"
    is_es = norm_lang == "es"
    lang_suffix = "_es" if is_es else ""

    lock_fd = acquire_recording_lock()
    try:
        if game_id == "this_and_that":
            from render_this_and_that_final_video import render_video
            import pandas as pd

            df = pd.read_csv("daily_this_and_that_games.csv")
            today = get_operational_date() + datetime.timedelta(days=day_offset)
            _, content_id = resolve_game_puzzle_ids("this_and_that", target_date=today)
            game_day = content_id if content_id is not None else 1
            row = (
                df[df["game_day"] == game_day].iloc[0]
                if len(df[df["game_day"] == game_day]) > 0
                else df.iloc[0]
            )
            target_name = f"{row['statement_a']} & {row['statement_b']}"
            out_file = f"output_shorts/this_and_that_day_{game_day}_{today.strftime('%Y-%m-%d')}{lang_suffix}.mp4"
            os.makedirs("output_shorts", exist_ok=True)
            print(
                f"🚀 Using 3D Animated Arena Renderer for 'this_and_that' (Day {game_day}, lang={norm_lang}: {target_name})..."
            )
            final_mp4 = await render_video(game_day=game_day, output_mp4=out_file, lang=norm_lang)
            return final_mp4, target_name

        if game_id in ["top_transfers", "transfer_destination"]:
            from render_arcade_short import render_arcade_video, load_game_payload

            payload = load_game_payload(game_id)
            target_name = payload["target_name"]
            print(
                f"🚀 Using Next-Gen Arcade Video Renderer for '{game_id}' ({target_name}, lang={norm_lang})..."
            )
            final_mp4 = await render_arcade_video(game_id=game_id, force=force, lang=norm_lang)
            return final_mp4, target_name

        url = (
            f"http://127.0.0.1:{port}/es/games/{game_id}.html"
            if is_es
            else f"http://127.0.0.1:{port}/games/{game_id}.html"
        )
        WIDTH, HEIGHT = 1080, 1920
        FPS = 30

        print(
            f"🎬 Initializing Universal Video Generator (Game: {game_id}, Day Offset: {day_offset}, Lang: {norm_lang})..."
        )

        if async_playwright is None:
            raise ModuleNotFoundError(
                "playwright is required to record UI short frames; install playwright to run record_short_video."
            )

        async with async_playwright() as p:
            browser = await p.chromium.launch(headless=True)
            context = await browser.new_context(
                viewport={"width": 430, "height": 932},
                device_scale_factor=2.0,
                is_mobile=True,
                has_touch=True,
            )
            page = await context.new_page()

            # Use wait_until="domcontentloaded" to avoid waiting indefinitely for external CDN fonts or analytics scripts
            response = await page.goto(url, wait_until="domcontentloaded", timeout=15000)
            if not response or response.status >= 400:
                print(
                    f"❌ Error: Page {url} failed to load (status {response.status if response else 'None'})."
                )
                await browser.close()
                return None, None

            await page.wait_for_selector("#guess-input", timeout=10000)
            try:
                await page.evaluate("document.fonts.ready")
            except Exception:
                pass

            if day_offset < 0:
                for _ in range(abs(day_offset)):
                    await page.click("#nav-back-btn")
                    await page.wait_for_timeout(150)
            elif day_offset > 0:
                for _ in range(day_offset):
                    await page.click("#nav-front-btn")
                    await page.wait_for_timeout(150)

            css_offsets = compute_ui_safe_css_offsets()
            await page.add_style_tag(
                content=f"""
                header, footer, #how-to-play, #game-note-bar, section.text-center > p, main > section:last-child, #nav-back-btn, #nav-front-btn, #puzzle-badge, div:has(> #puzzle-badge), #toast-container, .toast {{
                    display: none !important;
                }}
                body {{
                    padding-top: {css_offsets["body_padding_top_px"]}px !important; /* Clears SAFE_TOP=240 on 1080x1920 */
                    padding-bottom: 240px !important;
                    background-color: {PITCH_BLACK} !important;
                }}
                main {{
                    padding-top: 5px !important;
                    max-width: 100% !important;
                }}
                #target-name, #player-name-display {{
                    font-size: 32px !important;
                    margin-bottom: 5px !important;
                }}
                table th, table td {{
                    padding: 10px 8px !important;
                    font-size: 14px !important;
                }}
                #short-cta-banner {{
                    position: fixed;
                    bottom: {css_offsets["cta_bottom_px"]}px; /* Derived from SAFE_BOTTOM=1520 -> bottom: 205px */
                    left: {css_offsets["cta_left_px"]}px;
                    right: {css_offsets["cta_right_px"]}px; /* Clears right action rail (x <= 920 on 1080x1920) */
                    background: rgba(19, 19, 19, 0.94);
                    backdrop-filter: blur(16px);
                    border: 2px solid {PITCH_NEON};
                    border-radius: 18px;
                    padding: 12px;
                    text-align: center;
                    z-index: 9999;
                    pointer-events: none;
                    box-shadow: 0 10px 30px rgba(57, 255, 20, 0.35);
                }}
                #video-timer-widget {{
                    position: fixed;
                    top: {css_offsets["timer_top_px"]}px; /* Derived from SAFE_TOP=240 -> top: 124px */
                    right: {css_offsets["timer_right_px"]}px; /* Clears SAFE_RIGHT=920 on 1080x1920 */
                    z-index: 10000;
                    background: rgba(19, 19, 19, 0.92);
                    backdrop-filter: blur(12px);
                    border: 2.5px solid {PITCH_NEON};
                    border-radius: 16px;
                    padding: 8px 16px;
                    display: flex;
                    align-items: center;
                    gap: 10px;
                    pointer-events: none;
                    box-shadow: 0 8px 25px rgba(57, 255, 20, 0.35), 0 0 12px rgba(0, 0, 0, 0.6);
                    transition: all 0.2s ease-in-out;
                }}
                #timer-badge-icon {{
                    font-size: 22px;
                    line-height: 1;
                }}
                #timer-text-container {{
                    display: flex;
                    flex-direction: column;
                    align-items: flex-end;
                }}
                #timer-label {{
                    font-family: 'Space Grotesk', sans-serif;
                    font-size: 10px;
                    text-transform: uppercase;
                    letter-spacing: 1.2px;
                    color: {MUTED_SLATE};
                    font-weight: 700;
                }}
                #timer-value {{
                    font-family: 'Anton', sans-serif;
                    font-size: 28px;
                    color: {PITCH_NEON};
                    line-height: 1;
                    text-shadow: 0 0 12px rgba(57, 255, 20, 0.6);
                }}
                #middle-feedback-modal {{
                    position: fixed;
                    top: 42%;
                    left: 50%;
                    transform: translate(-50%, -50%) scale(0.85);
                    z-index: 100000;
                    opacity: 0;
                    pointer-events: none;
                    transition: all 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
                    background: rgba(19, 19, 19, 0.96);
                    backdrop-filter: blur(20px);
                    border: 3.5px solid {PITCH_NEON};
                    border-radius: 24px;
                    padding: 24px 36px;
                    text-align: center;
                    box-shadow: 0 15px 45px rgba(57, 255, 20, 0.5), 0 0 25px rgba(0, 0, 0, 0.8);
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    justify-content: center;
                    gap: 8px;
                    min-width: 280px;
                }}
            """
            )

            if is_es:
                if game_id in ["top_transfers", "top_scorers"]:
                    cta_title = "¿PUEDES ADIVINAR EL #1 Y EL #3? 🤔"
                elif game_id in ["transfer_destination", "club_connect"]:
                    cta_title = "¿PUEDES ADIVINAR LOS CLUBES MISTERIOSOS? 🤔"
                elif game_id == "player_chain":
                    cta_title = "¿PUEDES RESOLVER LA CADENA? ⛓️"
                elif game_id == "passport_fc":
                    cta_title = "¿PUEDES COMPLETAR EL PASAPORTE? ✈️"
                else:
                    cta_title = "¿PUEDES RESOLVER EL RETO MISTERIOSO? 🤔"
                cta_subtitle = "¡Comenta abajo o juega en playmaker.best/es!"
                timer_label_default = "ADIVINA EN"
                modal_title_default = "¡CORRECTO!"
                modal_sub_default = "¡GRAN ACIERTO!"
            else:
                if game_id in ["top_transfers", "top_scorers"]:
                    cta_title = "CAN YOU GUESS #1 AND #3? 🤔"
                elif game_id in ["transfer_destination", "club_connect"]:
                    cta_title = "CAN YOU GUESS THE MYSTERY CLUBS? 🤔"
                elif game_id == "player_chain":
                    cta_title = "CAN YOU CRACK THE CAREER CHAIN? ⛓️"
                elif game_id == "passport_fc":
                    cta_title = "CAN YOU COMPLETE THE PASSPORT? ✈️"
                else:
                    cta_title = "CAN YOU SOLVE THE MYSTERY PUZZLE? 🤔"
                cta_subtitle = "Comment below or play live at playmaker.best!"
                timer_label_default = "GUESS IN"
                modal_title_default = "CORRECT!"
                modal_sub_default = "GREAT GUESS!"

            await page.evaluate(f"""
                const cta = document.createElement("div");
                cta.id = "short-cta-banner";
                cta.innerHTML = `
                    <div style="font-family:'Anton', sans-serif; font-size:20px; color:{TEXT_CRISP}; font-style:italic; text-transform:uppercase;">{cta_title}</div>
                    <div style="font-family:'Space Grotesk', sans-serif; font-size:13px; color:{PITCH_NEON}; font-weight:bold; margin-top:3px;">{cta_subtitle}</div>
                `;
                document.body.appendChild(cta);

                const timerWidget = document.createElement("div");
                timerWidget.id = "video-timer-widget";
                timerWidget.innerHTML = `
                    <div id="timer-badge-icon">⏱️</div>
                    <div id="timer-text-container">
                        <span id="timer-label">{timer_label_default}</span>
                        <span id="timer-value">3s</span>
                    </div>
                `;
                document.body.appendChild(timerWidget);

                const feedbackModal = document.createElement("div");
                feedbackModal.id = "middle-feedback-modal";
                feedbackModal.innerHTML = `
                    <div id="modal-icon" style="font-size: 54px; line-height: 1;">✔</div>
                    <div id="modal-title" style="font-family: 'Anton', sans-serif; font-size: 38px; color: {TEXT_CRISP}; letter-spacing: 1.5px; text-transform: uppercase;">{modal_title_default}</div>
                    <div id="modal-sub" style="font-family: 'Space Grotesk', sans-serif; font-size: 18px; color: {PITCH_NEON}; font-weight: bold;">{modal_sub_default}</div>
                `;
                document.body.appendChild(feedbackModal);
            """)

            frame_count = 0
            audio_events = []
            pipe_stdin = None
            caption_schedule = []
            caption_overlays = {}

            def add_frame(png_bytes):
                nonlocal frame_count
                raw_bytes = _decode_png_to_bgr_bytes(png_bytes, WIDTH, HEIGHT)
                active_caption = get_active_caption_text(caption_schedule, frame_count / FPS)
                if active_caption:
                    overlay = caption_overlays.get(active_caption)
                    if overlay is not None:
                        base_bgr = np.frombuffer(raw_bytes, dtype=np.uint8).reshape(
                            (HEIGHT, WIDTH, 3)
                        )
                        raw_bytes = np.ascontiguousarray(
                            composite_caption_on_bgr_frame(base_bgr, overlay)
                        ).tobytes()
                pipe_stdin.write(raw_bytes)
                frame_count += 1

            async def capture_hold(num_frames):
                nonlocal frame_count
                if num_frames <= 0:
                    return
                png_bytes = await page.screenshot(type="png", full_page=False, timeout=10000)
                raw_bytes = _decode_png_to_bgr_bytes(png_bytes, WIDTH, HEIGHT)
                if not caption_schedule:
                    for _ in range(num_frames):
                        pipe_stdin.write(raw_bytes)
                        frame_count += 1
                    return

                base_bgr = None
                hold_cache = {None: raw_bytes}
                for _ in range(num_frames):
                    active_caption = get_active_caption_text(caption_schedule, frame_count / FPS)
                    frame_bytes = hold_cache.get(active_caption)
                    if frame_bytes is None:
                        overlay = caption_overlays.get(active_caption)
                        if overlay is not None:
                            if base_bgr is None:
                                base_bgr = np.frombuffer(raw_bytes, dtype=np.uint8).reshape(
                                    (HEIGHT, WIDTH, 3)
                                )
                            frame_bytes = np.ascontiguousarray(
                                composite_caption_on_bgr_frame(base_bgr, overlay)
                            ).tobytes()
                        else:
                            frame_bytes = raw_bytes
                        hold_cache[active_caption] = frame_bytes
                    pipe_stdin.write(frame_bytes)
                    frame_count += 1

            async def set_timer_visible(visible=True):
                op = "1" if visible else "0"
                tf = "translateY(0)" if visible else "translateY(-12px)"
                await page.evaluate(f"""
                    const widget = document.getElementById("video-timer-widget");
                    if (widget) {{
                        widget.style.opacity = "{op}";
                        widget.style.transform = "{tf}";
                    }}
                """)

            async def set_timer_state(
                label_text, value_text, color=PITCH_NEON, border_color=PITCH_NEON, icon="⏱️"
            ):
                await page.evaluate(f"""
                    const label = document.getElementById("timer-label");
                    const val = document.getElementById("timer-value");
                    const widget = document.getElementById("video-timer-widget");
                    const iconEl = document.getElementById("timer-badge-icon");
                    if (label && val && widget && iconEl) {{
                        label.textContent = "{label_text}";
                        val.textContent = "{value_text}";
                        val.style.color = "{color}";
                        val.style.textShadow = "0 0 12px {color}aa";
                        widget.style.borderColor = "{border_color}";
                        widget.style.boxShadow = "0 8px 25px {border_color}66";
                        iconEl.textContent = "{icon}";
                    }}
                """)

            async def show_middle_feedback(is_correct=True, message=""):
                if is_es:
                    title_text = "¡CORRECTO!" if is_correct else "¡INCORRECTO!"
                    default_sub = "¡GRAN ACIERTO!" if is_correct else "¡NO ESTÁ EN LA LISTA!"
                else:
                    title_text = "CORRECT!" if is_correct else "WRONG!"
                    default_sub = "GREAT GUESS!" if is_correct else "NOT ON THE LIST!"
                sub_text = message if message else default_sub
                color = PITCH_NEON if is_correct else "#ef4444"
                border_color = PITCH_NEON if is_correct else "#ef4444"
                icon_symbol = "✔" if is_correct else "✖"
                shadow_style = f"0 15px 45px {color}66, 0 0 30px rgba(0, 0, 0, 0.9)"

                await page.evaluate(f"""
                    const m = document.getElementById("middle-feedback-modal");
                    if (m) {{
                        m.style.borderColor = "{border_color}";
                        m.style.boxShadow = "{shadow_style}";
                        m.innerHTML = `
                            <div style="font-size: 54px; line-height: 1; color: {color};">{icon_symbol}</div>
                            <div style="font-family: 'Anton', sans-serif; font-size: 38px; color: #ffffff; letter-spacing: 1.5px; text-transform: uppercase;">{title_text}</div>
                            <div style="font-family: 'Space Grotesk', sans-serif; font-size: 18px; color: {color}; font-weight: bold;">{sub_text}</div>
                        `;
                        m.style.opacity = "1";
                        m.style.transform = "translate(-50%, -50%) scale(1)";
                    }}
                """)

            async def hide_middle_feedback():
                await page.evaluate("""
                    const m = document.getElementById("middle-feedback-modal");
                    if (m) {
                        m.style.opacity = "0";
                        m.style.transform = "translate(-50%, -50%) scale(0.85)";
                    }
                """)

            async def run_countdown(seconds=3):
                """Runs a synchronized 2.0s visual countdown timer (20 frames per tick) and emits SFX audio ticks."""
                await set_timer_visible(True)
                colors = {3: PITCH_NEON, 2: "#fbbf24", 1: "#ef4444"}
                borders = {3: PITCH_NEON, 2: "#fbbf24", 1: "#ef4444"}

                for sec in range(seconds, 0, -1):
                    color = colors.get(sec, PITCH_NEON)
                    border = borders.get(sec, PITCH_NEON)
                    await set_timer_state(
                        "ADIVINA EN" if is_es else "GUESS IN",
                        f"{sec}s",
                        color=color,
                        border_color=border,
                        icon="⏱️",
                    )

                    current_t = frame_count / FPS
                    audio_events.append((f"tick_{sec}", current_t))
                    await capture_hold(20)  # 0.67s hold per tick @ 30 FPS (2.0s total)

                await set_timer_state(
                    "¡TIEMPO!" if is_es else "TIME'S UP!",
                    "¡YA!" if is_es else "GO!",
                    color="#ef4444",
                    border_color="#ef4444",
                    icon="🚨",
                )
                current_t = frame_count / FPS
                audio_events.append(("tick_go", current_t))
                await capture_hold(8)  # 0.26s alert hold

            target_name = ""
            if game_id == "player_chain":
                target_name = await page.evaluate(
                    "typeof DAILY_CHAIN_GAME !== 'undefined' ? DAILY_CHAIN_GAME.target_player : 'player_chain'"
                )
            elif game_id == "passport_fc":
                target_name = await page.evaluate(
                    "typeof DAILY_PASSPORT_GAME !== 'undefined' ? DAILY_PASSPORT_GAME.club : 'passport_fc'"
                )
            elif await page.locator("#target-name").count() > 0:
                target_name = await page.inner_text("#target-name")
            elif await page.locator("#player-name-display").count() > 0:
                text = await page.inner_text("#player-name-display")
                target_name = text if "?" not in text else game_id.upper()
            else:
                target_name = game_id.upper()

            target_clean = sanitize_filename(target_name)
            target_date = (get_operational_date() + datetime.timedelta(days=day_offset)).strftime(
                "%Y-%m-%d"
            )

            repo_dir = os.path.dirname(os.path.abspath(__file__))
            output_mp4 = os.path.join(
                repo_dir, f"output_{game_id}_{target_clean}_{target_date}{lang_suffix}.mp4"
            )

            print(f"🎯 Target Theme: {target_name} ({target_date})")
            print(f"📁 Output File: {output_mp4}")

            if not force and os.path.exists(output_mp4) and os.path.getsize(output_mp4) > 1000000:
                print(
                    f"⚡ Video file already exists and is complete: {output_mp4}. Skipping re-render!"
                )
                await browser.close()
                return output_mp4, target_name

            # Extract game-specific extra data from DOM for personalized commentary
            extra_data = {}
            if game_id == "top_transfers":
                try:
                    raw_transfers = await page.evaluate(
                        "typeof DAILY_TRANSFER_GAME !== 'undefined' ? DAILY_TRANSFER_GAME.transfers : []"
                    )
                    sorted_transfers = sorted(
                        raw_transfers, key=lambda x: float(x.get("transfer_fee", 0)), reverse=True
                    )
                    extra_data["transfers"] = sorted_transfers
                except Exception as e:
                    print(f"⚠️ Error extracting transfer extra_data: {e}")
            elif game_id == "top_scorers":
                try:
                    raw_scorers = await page.evaluate(
                        "typeof DAILY_SCORERS_GAME !== 'undefined' ? DAILY_SCORERS_GAME.scorers : []"
                    )
                    sorted_scorers = sorted(
                        raw_scorers, key=lambda x: int(x.get("goals", 0)), reverse=True
                    )
                    extra_data["scorers"] = sorted_scorers
                except Exception as e:
                    print(f"⚠️ Error extracting scorers extra_data: {e}")
            elif game_id == "transfer_destination":
                try:
                    extra_data["transfers"] = await page.evaluate(
                        "typeof DAILY_DESTINATION_GAME !== 'undefined' ? DAILY_DESTINATION_GAME.transfers : []"
                    )
                except Exception as e:
                    print(f"⚠️ Error extracting destination extra_data: {e}")
            elif game_id == "club_connect":
                try:
                    extra_data["players"] = await page.evaluate(
                        "typeof DAILY_CLUBCONNECT_GAME !== 'undefined' ? DAILY_CLUBCONNECT_GAME.players : []"
                    )
                except Exception as e:
                    print(f"⚠️ Error extracting club connect extra_data: {e}")
            elif game_id == "player_chain":
                try:
                    extra_data["steps"] = await page.evaluate(
                        "typeof DAILY_CHAIN_GAME !== 'undefined' ? DAILY_CHAIN_GAME.steps : []"
                    )
                except Exception as e:
                    print(f"⚠️ Error extracting chain extra_data: {e}")
            elif game_id == "passport_fc":
                try:
                    extra_data["steps"] = await page.evaluate(
                        "typeof DAILY_PASSPORT_GAME !== 'undefined' ? DAILY_PASSPORT_GAME.steps : []"
                    )
                except Exception as e:
                    print(f"⚠️ Error extracting passport extra_data: {e}")

            # Pre-synthesize only the voice clips triggered by the UI recorder (skipping unused cues like outro)
            full_voice_script = get_game_voice_script(
                game_id, target_name, extra_data=extra_data, lang=norm_lang
            )
            voice_script = filter_voice_script_for_ui_recorder(game_id, full_voice_script)
            cue_placements = []

            with tempfile.TemporaryDirectory(
                prefix=f"ui_short_{game_id}_{os.getpid()}_"
            ) as render_temp_dir:
                voice_temp_dir = os.path.join(render_temp_dir, "voice_cues")
                os.makedirs(voice_temp_dir, exist_ok=True)
                raw_video_path = os.path.join(render_temp_dir, "raw_video.mp4")
                wav_track_path = os.path.join(render_temp_dir, "master_audio.wav")
                voice_wav_path = os.path.join(render_temp_dir, "voice.wav")

                print("🎙️ Pre-synthesizing dynamic commentary cues...")
                synthesized_cues = await pre_synthesize_voice_script(
                    voice_script, voice_temp_dir, lang=norm_lang
                )
                for k, info in synthesized_cues.items():
                    print(f'   [{k}]: "{info["text"]}" ({info["duration"]:.2f}s)')
                    txt = info.get("text", "")
                    if txt and txt not in caption_overlays:
                        caption_overlays[txt] = render_caption_overlay(
                            txt,
                            width=WIDTH,
                            height=HEIGHT,
                        )

                last_caption_end_sec = None

                def trigger_voice_cue(cue_key):
                    """Triggers synthesized voice cue at current timestamp and returns its duration."""
                    nonlocal last_caption_end_sec
                    if cue_key and cue_key in synthesized_cues:
                        info = synthesized_cues[cue_key]
                        if info.get("wav_path") and os.path.exists(info["wav_path"]):
                            t_sec = frame_count / FPS
                            dur = float(info.get("duration", 0.0))
                            cue_placements.append((info["wav_path"], t_sec))
                            start_sec = (
                                t_sec
                                if last_caption_end_sec is None
                                else max(t_sec, last_caption_end_sec + DEFAULT_MIN_CUE_GAP_SEC)
                            )
                            end_sec = start_sec + dur
                            last_caption_end_sec = end_sec
                            cue_text = info.get("text", "")
                            if cue_text:
                                caption_schedule.append(
                                    {"start": start_sec, "end": end_sec, "text": cue_text}
                                )
                            return dur
                    return 0.0

                async def make_guess(
                    name, is_correct=True, do_countdown=True, cue_key=None, reveal_cue_key=None
                ):
                    # 1. Announce spoiler-free clue before countdown
                    clue_start_frame = frame_count
                    clue_dur = trigger_voice_cue(cue_key) if cue_key else 0.0

                    # 2. Visual countdown widget
                    if do_countdown:
                        await run_countdown(3)

                    # Hide top-right timer widget once countdown ends and typing starts
                    await set_timer_visible(False)

                    input_el = page.locator("#guess-input")
                    await input_el.focus()
                    await input_el.fill("")

                    # Fast responsive typing (~15ms per char)
                    for i in range(len(name)):
                        char = name[i]
                        await input_el.type(char, delay=0)
                        if i % 2 == 0 or i == len(name) - 1:
                            png = await page.screenshot(type="png", timeout=10000)
                            add_frame(png)
                        await page.wait_for_timeout(15)

                    await page.wait_for_timeout(40)

                    try:
                        await page.wait_for_selector(
                            "#autocomplete-list div", state="visible", timeout=1500
                        )
                        await capture_hold(2)
                        dropdown_items = page.locator("#autocomplete-list div")
                        count = await dropdown_items.count()
                        clicked = False
                        for i in range(count):
                            text = await dropdown_items.nth(i).text_content()
                            if name.split()[0].lower() in text.lower():
                                await dropdown_items.nth(i).click()
                                clicked = True
                                break
                        if not clicked and count > 0:
                            await dropdown_items.first.click()
                    except Exception:
                        await input_el.fill(name)

                    await capture_hold(2)
                    await page.click("#submit-btn")

                    # Ensure pre-countdown clue finishes before triggering reveal narration
                    if clue_dur > 0:
                        clue_end_frame = clue_start_frame + compute_hold_frames_for_cue(
                            0, clue_dur, fps=FPS
                        )
                        if frame_count < clue_end_frame:
                            await capture_hold(clue_end_frame - frame_count)

                    # Emit audio SFX event for correct / wrong answer
                    current_t = frame_count / FPS
                    audio_events.append(("correct" if is_correct else "wrong", current_t))

                    # 3. Trigger answer reveal cue ONLY after countdown finishes and guess submits
                    resolved_reveal_key = reveal_cue_key
                    if not resolved_reveal_key and cue_key:
                        candidate_reveal = f"{cue_key}_reveal"
                        if candidate_reveal in synthesized_cues:
                            resolved_reveal_key = candidate_reveal
                    reveal_dur = (
                        trigger_voice_cue(resolved_reveal_key) if resolved_reveal_key else 0.0
                    )

                    # Display prominent centered modal feedback overlay (dynamically padded for reveal cue)
                    if is_es:
                        sub_title = "¡GRAN ACIERTO!" if is_correct else "¡NO ESTÁ EN LA LISTA!"
                    else:
                        sub_title = "GREAT GUESS!" if is_correct else "NOT ON THE LIST!"
                    await show_middle_feedback(is_correct=is_correct, message=sub_title)
                    await capture_hold(compute_hold_frames_for_cue(22, reveal_dur, fps=FPS))
                    await hide_middle_feedback()
                    await capture_hold(6)  # 0.2s transition hold

                ffmpeg_cmd = build_rawvideo_pipe_cmd(
                    raw_video_path,
                    width=WIDTH,
                    height=HEIGHT,
                    fps=FPS,
                    audio_input=None,
                    input_pix_fmt="bgr24",
                    loop_audio=False,
                    faststart=True,
                    ffmpeg_exe=FFMPEG_EXE,
                )

                try:
                    with open_rawvideo_ffmpeg_pipe(ffmpeg_cmd) as pipe_stdin:
                        # Intro stage (dynamically padded to fit full intro hook narration without overlap)
                        intro_dur = trigger_voice_cue("intro")
                        await capture_hold(compute_hold_frames_for_cue(45, intro_dur, fps=FPS))

                        # ----------------------------------------------------
                        # Game-Specific Automation Logic (2-Clue Lightning Format)
                        # ----------------------------------------------------
                        if game_id == "club_connect":
                            mystery_club = await page.evaluate("DAILY_CLUBCONNECT_GAME.club")
                            print(f"💡 Target Mystery Club (Hidden from viewer): {mystery_club}")

                            wrong_clubs_pool = [
                                "Real Madrid",
                                "Chelsea",
                                "Arsenal",
                                "Barcelona",
                                "Bayern Munich",
                                "Juventus",
                            ]
                            wrong_guesses = [
                                c for c in wrong_clubs_pool if c.lower() != mystery_club.lower()
                            ][:2]

                            for idx, wrong_club in enumerate(wrong_guesses, 1):
                                print(f"  ➜ Clue {idx}/2 Unlock Guess: {wrong_club}")
                                await make_guess(
                                    wrong_club,
                                    is_correct=False,
                                    do_countdown=True,
                                    cue_key=f"clue_{idx}",
                                )

                            cliff_dur = trigger_voice_cue("cliffhanger")
                            await capture_hold(compute_hold_frames_for_cue(120, cliff_dur, fps=FPS))

                        elif game_id == "top_transfers":
                            top5 = extra_data.get("transfers", [])[:5]
                            # 2-Clue reveal: Guess #5 and Guess #2
                            if len(top5) > 4:
                                p5_name = top5[4]["player_name"]
                                print(f"  ➜ Guessing #5: {p5_name}")
                                await make_guess(
                                    p5_name,
                                    is_correct=True,
                                    do_countdown=True,
                                    cue_key="guess_5",
                                    reveal_cue_key="guess_5_reveal",
                                )

                            if len(top5) > 1:
                                p2_name = top5[1]["player_name"]
                                print(f"  ➜ Guessing #2: {p2_name}")
                                await make_guess(
                                    p2_name,
                                    is_correct=True,
                                    do_countdown=True,
                                    cue_key="guess_2",
                                    reveal_cue_key="guess_2_reveal",
                                )

                            await page.evaluate("""
                                const tbody = document.getElementById("table-body");
                                if (tbody && tbody.children.length >= 3) {
                                    tbody.children[0].style.filter = "blur(8px)";
                                    tbody.children[0].style.opacity = "0.4";
                                    tbody.children[2].style.filter = "blur(8px)";
                                    tbody.children[2].style.opacity = "0.4";
                                }
                            """)
                            cliff_dur = trigger_voice_cue("cliffhanger")
                            await capture_hold(compute_hold_frames_for_cue(120, cliff_dur, fps=FPS))

                        elif game_id == "transfer_destination":
                            transfers = extra_data.get("transfers", [])
                            if len(transfers) > 0:
                                prev_club_1 = transfers[0]["from_club_name"]
                                print(f"  ➜ Destination Step 1 Previous Club: {prev_club_1}")
                                await make_guess(
                                    prev_club_1,
                                    is_correct=True,
                                    do_countdown=True,
                                    cue_key="step_1",
                                    reveal_cue_key="step_1_reveal",
                                )

                            if len(transfers) > 1:
                                prev_club_2 = transfers[1]["from_club_name"]
                                print(f"  ➜ Destination Step 2 Previous Club: {prev_club_2}")
                                await make_guess(
                                    prev_club_2,
                                    is_correct=True,
                                    do_countdown=True,
                                    cue_key="step_2",
                                    reveal_cue_key="step_2_reveal",
                                )

                            cliff_dur = trigger_voice_cue("cliffhanger")
                            await capture_hold(compute_hold_frames_for_cue(120, cliff_dur, fps=FPS))

                        elif game_id == "top_scorers":
                            top5 = extra_data.get("scorers", [])[:5]
                            if len(top5) > 4:
                                p5_name = top5[4]["player_name"]
                                print(f"  ➜ Guessing #5: {p5_name}")
                                await make_guess(
                                    p5_name, is_correct=True, do_countdown=True, cue_key="guess_5"
                                )

                            if len(top5) > 1:
                                p2_name = top5[1]["player_name"]
                                print(f"  ➜ Guessing #2: {p2_name}")
                                await make_guess(
                                    p2_name, is_correct=True, do_countdown=True, cue_key="guess_2"
                                )

                            await page.evaluate("""
                                const tbody = document.getElementById("table-body");
                                if (tbody && tbody.children.length >= 3) {
                                    tbody.children[0].style.filter = "blur(8px)";
                                    tbody.children[0].style.opacity = "0.4";
                                    tbody.children[2].style.filter = "blur(8px)";
                                    tbody.children[2].style.opacity = "0.4";
                                }
                            """)
                            cliff_dur = trigger_voice_cue("cliffhanger")
                            await capture_hold(compute_hold_frames_for_cue(120, cliff_dur, fps=FPS))

                        elif game_id == "player_chain":
                            chain_data = await page.evaluate("DAILY_CHAIN_GAME")
                            target_player = chain_data.get("target_player", "")
                            steps = chain_data.get("steps", [])
                            print(f"💡 Target Mystery Player (Hidden): {target_player}")

                            if len(steps) > 0:
                                step1 = steps[0]
                                step1_players = [
                                    p
                                    for p in step1.get("valid_players", [])
                                    if p.lower() != target_player.lower()
                                ]
                                step1_guess = step1_players[0] if step1_players else "Andrea Pirlo"
                                print(f"  ➜ Step 1 Guess ({step1.get('club')}): {step1_guess}")
                                await make_guess(
                                    step1_guess,
                                    is_correct=True,
                                    do_countdown=True,
                                    cue_key="step_1",
                                )

                            if len(steps) > 1:
                                step2 = steps[1]
                                step2_players = [
                                    p
                                    for p in step2.get("valid_players", [])
                                    if p.lower() != target_player.lower()
                                ]
                                step2_guess = (
                                    step2_players[0] if step2_players else "Clarence Seedorf"
                                )
                                print(f"  ➜ Step 2 Guess: {step2_guess}")
                                await make_guess(
                                    step2_guess,
                                    is_correct=True,
                                    do_countdown=True,
                                    cue_key="step_2",
                                )

                            cliff_dur = trigger_voice_cue("cliffhanger")
                            await capture_hold(compute_hold_frames_for_cue(120, cliff_dur, fps=FPS))

                        elif game_id == "passport_fc":
                            passport_data = await page.evaluate("DAILY_PASSPORT_GAME")
                            club = passport_data.get("club", "Mystery Club")
                            steps = passport_data.get("steps", [])
                            print(f"✈️ Anchor Club: {club}")

                            if len(steps) > 0:
                                step1 = steps[0]
                                step1_players = step1.get("sample_players", []) or step1.get(
                                    "valid_players", []
                                )
                                step1_guess = step1_players[0] if step1_players else "Thierry Henry"
                                print(
                                    f"  ➜ Step 1 Guess ({step1.get('nationality')}): {step1_guess}"
                                )
                                await make_guess(
                                    step1_guess,
                                    is_correct=True,
                                    do_countdown=True,
                                    cue_key="step_1",
                                )

                            if len(steps) > 1:
                                step2 = steps[1]
                                step2_players = step2.get("sample_players", []) or step2.get(
                                    "valid_players", []
                                )
                                step2_guess = step2_players[0] if step2_players else "Lionel Messi"
                                print(
                                    f"  ➜ Step 2 Guess ({step2.get('nationality')}): {step2_guess}"
                                )
                                await make_guess(
                                    step2_guess,
                                    is_correct=True,
                                    do_countdown=True,
                                    cue_key="step_2",
                                )

                            cliff_dur = trigger_voice_cue("cliffhanger")
                            await capture_hold(compute_hold_frames_for_cue(120, cliff_dur, fps=FPS))
                finally:
                    await browser.close()

                # Pipe is now closed and raw_video_path is finalized; synthesize audio and mux
                total_dur = frame_count / FPS

                print(
                    f"🎙️ Building master narration track from {len(cue_placements)} cue placements..."
                )
                synthesized_voice = None
                try:
                    synthesized_voice = generate_narration_audio_track_from_cues(
                        cue_placements, total_dur, voice_wav_path
                    )
                    if synthesized_voice:
                        print(f"✅ Voiceover track ready: {synthesized_voice}")
                except Exception as e:
                    print(f"⚠️ Voiceover synthesis error: {e}. Falling back to pure SFX.")

                music_bed = audio_path if (audio_path and os.path.exists(audio_path)) else None
                if music_bed is None:
                    music_bed = select_audio_track(game_id=game_id)

                print(f"🔊 Synthesizing audio track ({len(audio_events)} SFX events)...")
                build_audio_track(
                    audio_events,
                    total_dur,
                    wav_track_path,
                    voice_wav_path=synthesized_voice,
                    music_bed_path=music_bed,
                )

                print(
                    f"📹 Muxing {frame_count} streamed video frames with audio into {output_mp4}..."
                )
                muxed_path = mux_audio_to_video(raw_video_path, wav_track_path, output_mp4)
                if muxed_path != output_mp4 or not os.path.exists(output_mp4):
                    raise RuntimeError(f"FFmpeg audio muxing failed for {output_mp4}")

                print(f"✨ Video successfully created with audio: {output_mp4}")
                return output_mp4, target_name
    finally:
        release_recording_lock(lock_fd)


def ensure_server_running(port=8080):
    """Checks if server is running on port; if not, starts a lightweight background HTTP server."""
    import urllib.request
    import subprocess
    import time

    try:
        with urllib.request.urlopen(
            f"http://127.0.0.1:{port}/games/top_transfers.html", timeout=1.2
        ) as resp:
            if resp.status < 400:
                return None  # Server is already running externally
    except Exception:
        pass

    print(
        f"📡 No local server detected on 127.0.0.1:{port}. Auto-starting background HTTP server..."
    )
    base_dir = os.path.dirname(os.path.abspath(__file__))
    proc = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1"],
        cwd=base_dir,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    time.sleep(1.5)
    return proc


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Generate Playmaker Social Media Video Shorts")
    parser.add_argument(
        "--game",
        default="top_transfers",
        help="Game ID (top_transfers, transfer_destination, top_scorers, club_connect, etc.)",
    )
    parser.add_argument(
        "--day",
        type=int,
        default=0,
        help="Day offset: -1 for yesterday, 0 for today, 1 for tomorrow",
    )
    parser.add_argument("--port", type=int, default=8080, help="Local server port (default: 8080)")
    parser.add_argument("--fast", action="store_true", help="Fast mode for quick rendering tests")
    parser.add_argument(
        "--force",
        action="store_true",
        help="Force re-rendering even if output video already exists",
    )
    parser.add_argument(
        "--upload", action="store_true", help="Upload generated video directly to YouTube Shorts"
    )
    parser.add_argument(
        "--privacy",
        default="public",
        choices=["public", "private", "unlisted"],
        help="YouTube Shorts privacy status",
    )
    parser.add_argument(
        "--lang",
        default="en",
        choices=["en", "es"],
        help="Target language for video rendering and narration (default: en)",
    )
    parser.add_argument(
        "--audio",
        type=str,
        default=None,
        help="Optional path to custom background music WAV bed",
    )
    args = parser.parse_args()

    server_proc = ensure_server_running(args.port)
    try:
        video_path, target_name = asyncio.run(
            record_short_video(
                game_id=args.game,
                day_offset=args.day,
                fast_mode=args.fast,
                port=args.port,
                force=args.force,
                lang=args.lang,
                audio_path=args.audio,
            )
        )
    finally:
        if server_proc:
            server_proc.terminate()
            print("📡 Background HTTP server stopped.")

    if args.upload and video_path and os.path.exists(video_path):
        from scripts.youtube_uploader import upload_short, build_default_metadata

        title, desc, tags = build_default_metadata(game_id=args.game, target_name=target_name)
        upload_short(
            video_path, title=title, description=desc, tags=tags, privacy_status=args.privacy
        )

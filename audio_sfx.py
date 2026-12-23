#!/usr/bin/env python3
import math
import os
import subprocess
import numpy as np
import scipy.io.wavfile as wavfile
import imageio_ffmpeg

from scripts.render_helpers import DEFAULT_LOUDNORM_FILTER

SAMPLE_RATE = 44100


def generate_tick_sound(is_tok=False):
    """Generates a crisp 40ms clock tick ('tik' or 'tok') impulse sound."""
    duration = 0.045
    num_samples = int(SAMPLE_RATE * duration)
    t = np.linspace(0, duration, num_samples, endpoint=False)

    freq = 900.0 if is_tok else 1350.0
    # Pitch drop decay
    pitch = freq * np.exp(-t * 60)
    phase = 2 * np.pi * np.cumsum(pitch) / SAMPLE_RATE

    # Sharp exponential attack and fast decay
    envelope = np.exp(-t * 120)
    wave = np.sin(phase) * envelope * 0.7

    # Add a touch of noise for mechanical wood-block feel
    noise = (np.random.rand(num_samples) * 2 - 1) * np.exp(-t * 200) * 0.25
    audio = wave + noise
    return audio


def generate_correct_sound():
    """Generates an uplifting 3-note arcade chime (C5 -> E5 -> G5)."""
    notes = [523.25, 659.25, 783.99]  # C5, E5, G5
    note_dur = 0.12
    total_samples = int(SAMPLE_RATE * (note_dur * 3 + 0.15))
    audio = np.zeros(total_samples)

    for idx, freq in enumerate(notes):
        start_sample = int(idx * note_dur * SAMPLE_RATE)
        dur = 0.25
        num_s = int(SAMPLE_RATE * dur)
        t = np.linspace(0, dur, num_s, endpoint=False)

        # Fundamental + harmonic
        sig = np.sin(2 * np.pi * freq * t) * 0.6 + np.sin(2 * np.pi * freq * 2 * t) * 0.25
        envelope = np.exp(-t * 12)
        tone = sig * envelope

        end_s = min(start_sample + num_s, total_samples)
        valid_len = end_s - start_sample
        audio[start_sample:end_s] += tone[:valid_len]

    return audio * 0.75


def generate_wrong_sound():
    """Generates a low retro game error buzzer sound."""
    dur = 0.35
    num_s = int(SAMPLE_RATE * dur)
    t = np.linspace(0, dur, num_s, endpoint=False)

    # Dual low frequencies with vibrato/buzz
    f1, f2 = 145.0, 110.0
    sig1 = np.sign(np.sin(2 * np.pi * f1 * t))  # Square wave buzz
    sig2 = np.sign(np.sin(2 * np.pi * f2 * t))

    envelope = np.exp(-t * 6)
    audio = (sig1 + sig2) * 0.3 * envelope
    return audio


def generate_whoosh_sound():
    """Generates a dynamic 220ms whoosh card slide SFX."""
    dur = 0.22
    num_s = int(SAMPLE_RATE * dur)
    t = np.linspace(0, dur, num_s, endpoint=False)
    # Bandpassed swept noise
    noise = np.random.randn(num_s)
    env = np.sin(np.pi * (t / dur)) ** 2
    f_center = 400 + 1800 * np.sin(np.pi * (t / dur))
    mod = np.sin(2 * np.pi * f_center * t)
    audio = (noise * 0.35 + mod * 0.25) * env * 0.6
    return audio


def generate_car_drive_sound():
    """Generates a dynamic 220ms car acceleration / drive-by engine sound."""
    dur = 0.22
    num_s = int(SAMPLE_RATE * dur)
    t = np.linspace(0, dur, num_s, endpoint=False)
    # Pitched engine growl with rising rev
    f_rev = 120.0 + 160.0 * (t / dur) ** 1.5
    phase = 2 * np.pi * np.cumsum(f_rev) / SAMPLE_RATE
    # Engine harmonics + exhaust rumble
    harmonics = np.sin(phase) * 0.4 + np.sin(2 * phase) * 0.3 + np.sin(3 * phase) * 0.15
    exhaust_noise = (np.random.rand(num_s) * 2 - 1) * 0.15
    env = np.sin(np.pi * (t / dur)) ** 1.8
    audio = (harmonics + exhaust_noise) * env * 0.8
    return audio


def generate_sub_drop_sound():
    """Generates an impactful 0.6s sub-bass drop / heartbeat for mystery countdown suspense."""
    dur = 0.65
    num_s = int(SAMPLE_RATE * dur)
    t = np.linspace(0, dur, num_s, endpoint=False)
    # Pitch drop from 95Hz down to 38Hz
    freq = 95.0 * np.exp(-t * 1.6)
    phase = 2 * np.pi * np.cumsum(freq) / SAMPLE_RATE
    env = np.exp(-t * 2.8)
    sub = np.sin(phase) * env * 0.85
    # Second harmonic punch
    sub += np.sin(2 * phase) * env * 0.25
    return sub


def generate_background_rhythm_bed(total_duration, bpm=128):
    """Generates a driving, subtle sports drum pulse bed at 128 BPM."""
    total_samples = int(SAMPLE_RATE * total_duration)
    bed = np.zeros(total_samples, dtype=np.float32)
    beat_interval = 60.0 / bpm
    step_samples = int(beat_interval * SAMPLE_RATE)

    # 4-on-the-floor subtle kick pulse
    kick_dur = 0.08
    kick_n = int(SAMPLE_RATE * kick_dur)
    t_k = np.linspace(0, kick_dur, kick_n, endpoint=False)
    kick_f = 110 * np.exp(-t_k * 45)
    kick_sig = np.sin(2 * np.pi * np.cumsum(kick_f) / SAMPLE_RATE) * np.exp(-t_k * 35) * 0.18

    # Hi-hat tick
    hat_dur = 0.03
    hat_n = int(SAMPLE_RATE * hat_dur)
    t_h = np.linspace(0, hat_dur, hat_n, endpoint=False)
    hat_sig = np.random.randn(hat_n) * np.exp(-t_h * 150) * 0.06

    pos = 0
    beat_count = 0
    while pos + kick_n < total_samples:
        bed[pos : pos + kick_n] += kick_sig
        # Add hi-hat on off-beats
        hat_pos = pos + int(step_samples * 0.5)
        if hat_pos + hat_n < total_samples:
            bed[hat_pos : hat_pos + hat_n] += hat_sig
        pos += step_samples
        beat_count += 1

    return bed


def apply_dynamic_ducking(
    sfx_track,
    voice_track,
    *,
    sample_rate=SAMPLE_RATE,
    duck_gain=0.35,
    threshold=0.015,
    attack_ms=25.0,
    release_ms=180.0,
    rms_window_ms=30.0,
    hop_ms=5.0,
):
    """
    Dynamically ducks sfx_track when voice_track is active using a smooth
    attack/release envelope follower, restoring full SFX gain during silent gaps.
    Returns the mixed float32 track (ducked SFX + voice).
    """
    sfx = np.asarray(sfx_track, dtype=np.float32)
    total_samples = len(sfx)
    if total_samples == 0:
        return sfx.copy()

    voice = np.asarray(voice_track, dtype=np.float32)
    if voice.ndim > 1:
        voice = np.mean(voice, axis=1).astype(np.float32)

    voice_aligned = np.zeros(total_samples, dtype=np.float32)
    v_len = min(len(voice), total_samples)
    if v_len > 0:
        voice_aligned[:v_len] = voice[:v_len]

    # Fast O(N) short-time RMS via cumulative sum of squared voice samples
    win_samples = max(1, int(round(sample_rate * (rms_window_ms / 1000.0))))
    sq = voice_aligned.astype(np.float64) ** 2
    csum = np.concatenate(([0.0], np.cumsum(sq)))
    half = win_samples // 2
    idx = np.arange(total_samples)
    lo = np.maximum(0, idx - half)
    hi = np.minimum(total_samples, idx + (win_samples - half))
    rms = np.sqrt(np.maximum(0.0, (csum[hi] - csum[lo]) / np.maximum(1, hi - lo)))

    # Compute control envelope at hop_ms resolution for fast smooth attack/release
    hop_samples = max(1, int(round(sample_rate * (hop_ms / 1000.0))))
    block_indices = np.arange(0, total_samples, hop_samples)
    if block_indices[-1] != total_samples - 1:
        block_indices = np.append(block_indices, total_samples - 1)

    rms_ctrl = rms[block_indices]
    # Soft-knee target gain: 1.0 below 0.5*threshold, duck_gain above 1.5*threshold
    low_t = threshold * 0.5
    high_t = max(threshold * 1.5, low_t + 1e-6)
    speech_activity = np.clip((rms_ctrl - low_t) / (high_t - low_t), 0.0, 1.0)
    target_gains = 1.0 - speech_activity * (1.0 - float(duck_gain))

    hop_sec = hop_samples / float(sample_rate)
    attack_coeff = math.exp(-hop_sec / max(1e-4, attack_ms / 1000.0))
    release_coeff = math.exp(-hop_sec / max(1e-4, release_ms / 1000.0))

    smoothed = np.empty_like(target_gains, dtype=np.float64)
    env = float(target_gains[0])
    for i, tgt in enumerate(target_gains):
        coeff = attack_coeff if tgt < env else release_coeff
        env = coeff * env + (1.0 - coeff) * float(tgt)
        smoothed[i] = env

    gain_curve = np.interp(
        np.arange(total_samples, dtype=np.float64),
        block_indices.astype(np.float64),
        smoothed,
    ).astype(np.float32)

    return sfx * gain_curve + voice_aligned


def load_music_bed(music_bed_path, target_samples, *, sample_rate=SAMPLE_RATE):
    """
    Loads a curated WAV music bed, converts to mono float32 in [-1.0, 1.0],
    resamples cleanly to `sample_rate` (44.1 kHz) when needed, and loops or trims
    to exact `target_samples`. Returns None when `music_bed_path` is missing or unreadable.
    """
    target_n = int(target_samples)
    if target_n <= 0:
        return np.zeros(0, dtype=np.float32)
    if not music_bed_path or not os.path.exists(music_bed_path):
        return None

    try:
        src_sr, raw_data = wavfile.read(music_bed_path)
        if src_sr <= 0 or raw_data is None or len(raw_data) == 0:
            return None

        if raw_data.dtype == np.int16:
            bed = raw_data.astype(np.float32) / 32768.0
        elif raw_data.dtype == np.int32:
            bed = raw_data.astype(np.float32) / 2147483648.0
        elif raw_data.dtype == np.uint8:
            bed = (raw_data.astype(np.float32) - 128.0) / 128.0
        else:
            bed = raw_data.astype(np.float32)

        if bed.ndim > 1:
            bed = np.mean(bed, axis=1).astype(np.float32)

        if len(bed) == 0:
            return None

        if int(src_sr) != int(sample_rate):
            from scipy.signal import resample_poly

            gcd = math.gcd(int(sample_rate), int(src_sr))
            up = int(sample_rate) // gcd
            down = int(src_sr) // gcd
            bed = resample_poly(bed, up, down).astype(np.float32)
            if len(bed) == 0:
                return None

        if len(bed) < target_n:
            reps = int(math.ceil(target_n / float(len(bed))))
            bed = np.tile(bed, reps)[:target_n]
        else:
            bed = bed[:target_n]

        return np.ascontiguousarray(bed, dtype=np.float32)
    except Exception as e:
        print(f"⚠️ Warning: Could not load curated music bed ({e}). Using procedural rhythm bed.")
        return None


def build_audio_track(
    events,
    total_duration,
    output_wav_path,
    voice_wav_path=None,
    music_bed_path=None,
    music_bed_gain=0.25,
):
    """
    Builds a composite audio track from timeline events, an optional curated WAV music bed,
    and an optional voice narration track:
    events = [
        ('tick_3', timestamp_sec),
        ('tick_2', timestamp_sec),
        ('tick_1', timestamp_sec),
        ('correct', timestamp_sec),
        ('wrong', timestamp_sec)
    ]
    voice_wav_path: Optional path to synthesized voiceover WAV track.
    music_bed_path: Optional path to curated 44.1 kHz WAV music bed; falls back to
        `generate_background_rhythm_bed` when None, missing, or unreadable.
    """
    total_samples = int(SAMPLE_RATE * (total_duration + 0.5))
    sfx_track = np.zeros(total_samples, dtype=np.float32)

    tick_sound = generate_tick_sound(is_tok=False)
    tok_sound = generate_tick_sound(is_tok=True)
    correct_sound = generate_correct_sound()
    wrong_sound = generate_wrong_sound()
    whoosh_sound = generate_whoosh_sound()
    sub_drop_sound = generate_sub_drop_sound()

    # Layer in curated WAV music bed (or fall back to procedural rhythm bed)
    curated_bed = load_music_bed(music_bed_path, total_samples, sample_rate=SAMPLE_RATE)
    if curated_bed is not None:
        sfx_track += curated_bed * float(music_bed_gain)
    else:
        sfx_track += generate_background_rhythm_bed(total_duration + 0.5) * 0.35

    for ev_type, time_sec in events:
        start_idx = int(time_sec * SAMPLE_RATE)
        if start_idx < 0 or start_idx >= total_samples:
            continue

        if ev_type in ["tick_3", "tick_1"]:
            clip = tick_sound
        elif ev_type in ["tick_2", "tick_go"]:
            clip = tok_sound
        elif ev_type == "correct":
            clip = correct_sound
        elif ev_type == "wrong":
            clip = wrong_sound
        elif ev_type == "whoosh":
            clip = whoosh_sound
        elif ev_type == "sub_drop":
            clip = sub_drop_sound
        else:
            continue

        end_idx = min(start_idx + len(clip), total_samples)
        length = end_idx - start_idx
        sfx_track[start_idx:end_idx] += clip[:length]

    # Scale SFX when voiceover is present so narration is crystal clear
    if voice_wav_path and os.path.exists(voice_wav_path):
        try:
            _, v_data = wavfile.read(voice_wav_path)
            if v_data.dtype == np.int16:
                v_float = v_data.astype(np.float32) / 32768.0
            elif v_data.dtype == np.int32:
                v_float = v_data.astype(np.float32) / 2147483648.0
            else:
                v_float = v_data.astype(np.float32)
            if len(v_float.shape) > 1:
                v_float = np.mean(v_float, axis=1)

            # Dynamically duck SFX during active speech and restore full SFX during pauses
            audio_track = apply_dynamic_ducking(sfx_track, v_float, sample_rate=SAMPLE_RATE)
        except Exception as e:
            print(f"⚠️ Warning: Could not mix voice track ({e}). Using pure SFX.")
            audio_track = sfx_track
    else:
        audio_track = sfx_track

    # Clip to prevent distortion & normalize
    max_val = np.max(np.abs(audio_track))
    if max_val > 0.95:
        audio_track = audio_track / max_val * 0.95

    # Convert to 16-bit PCM WAV
    audio_pcm = (audio_track * 32767).astype(np.int16)
    wavfile.write(output_wav_path, SAMPLE_RATE, audio_pcm)
    return output_wav_path


def mux_audio_to_video(video_path, wav_path, final_output_path, loudnorm=True):
    """Muxes the generated WAV audio track into the MP4 video file using FFmpeg."""
    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    temp_out = final_output_path + ".tmp.mp4"

    cmd = [
        ffmpeg_exe,
        "-y",
        "-i",
        video_path,
        "-i",
        wav_path,
        "-c:v",
        "copy",
    ]
    if loudnorm:
        cmd.extend(["-af", DEFAULT_LOUDNORM_FILTER])
    cmd.extend(
        [
            "-c:a",
            "aac",
            "-b:a",
            "192k",
            "-movflags",
            "+faststart",
            "-shortest",
            temp_out,
        ]
    )

    res = subprocess.run(cmd, capture_output=True)
    if res.returncode == 0 and os.path.exists(temp_out):
        os.replace(temp_out, final_output_path)
        if os.path.exists(video_path) and video_path != final_output_path:
            try:
                os.remove(video_path)
            except Exception:
                pass
        return final_output_path
    else:
        print(f"⚠️ Warning: FFmpeg audio muxing failed ({res.stderr.decode('utf-8')})")
        return video_path

#!/usr/bin/env python3
import math
import os
import subprocess
import numpy as np
import scipy.io.wavfile as wavfile
import imageio_ffmpeg

from scripts.render_helpers import build_audio_filter_chain

SAMPLE_RATE = 44100


def generate_tick_sound(is_tok=False, rng: np.random.Generator | None = None):
    """Generates a crisp 40ms clock tick ('tik' or 'tok') impulse sound."""
    if rng is None:
        rng = np.random.default_rng()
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
    noise = (rng.random(num_samples) * 2 - 1) * np.exp(-t * 200) * 0.25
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


def generate_whoosh_sound(rng: np.random.Generator | None = None):
    """Generates a dynamic 220ms whoosh card slide SFX."""
    if rng is None:
        rng = np.random.default_rng()
    dur = 0.22
    num_s = int(SAMPLE_RATE * dur)
    t = np.linspace(0, dur, num_s, endpoint=False)
    # Bandpassed swept noise
    noise = rng.standard_normal(num_s)
    env = np.sin(np.pi * (t / dur)) ** 2
    f_center = 400 + 1800 * np.sin(np.pi * (t / dur))
    mod = np.sin(2 * np.pi * f_center * t)
    audio = (noise * 0.35 + mod * 0.25) * env * 0.6
    return audio


def generate_car_drive_sound(rng: np.random.Generator | None = None):
    """Generates a dynamic 220ms car acceleration / drive-by engine sound."""
    if rng is None:
        rng = np.random.default_rng()
    dur = 0.22
    num_s = int(SAMPLE_RATE * dur)
    t = np.linspace(0, dur, num_s, endpoint=False)
    # Pitched engine growl with rising rev
    f_rev = 120.0 + 160.0 * (t / dur) ** 1.5
    phase = 2 * np.pi * np.cumsum(f_rev) / SAMPLE_RATE
    # Engine harmonics + exhaust rumble
    harmonics = np.sin(phase) * 0.4 + np.sin(2 * phase) * 0.3 + np.sin(3 * phase) * 0.15
    exhaust_noise = (rng.random(num_s) * 2 - 1) * 0.15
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


def generate_background_rhythm_bed(total_duration, bpm=128, rng: np.random.Generator | None = None):
    """Generates a driving, subtle sports drum pulse bed at 128 BPM."""
    if rng is None:
        rng = np.random.default_rng()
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
    hat_sig = rng.standard_normal(hat_n) * np.exp(-t_h * 150) * 0.06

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


def _decode_audio_with_ffmpeg(music_bed_path, sample_rate, *, timeout=30):
    """
    Decodes an audio file to a contiguous writable mono float32 array at `sample_rate`
    by piping little-endian 32-bit PCM from FFmpeg.
    """
    target_sr = int(sample_rate)
    if target_sr <= 0:
        raise ValueError(f"Invalid sample_rate: {sample_rate}")

    ffmpeg_exe = imageio_ffmpeg.get_ffmpeg_exe()
    cmd = [
        ffmpeg_exe,
        "-nostdin",
        "-v",
        "error",
        "-i",
        os.fspath(music_bed_path),
        "-f",
        "f32le",
        "-acodec",
        "pcm_f32le",
        "-ac",
        "1",
        "-ar",
        str(target_sr),
        "pipe:1",
    ]
    res = subprocess.run(cmd, capture_output=True, timeout=timeout, check=False)
    if res.returncode != 0:
        stderr_msg = (
            res.stderr.decode("utf-8", errors="replace").strip()
            if isinstance(res.stderr, (bytes, bytearray))
            else str(res.stderr or "").strip()
        )
        raise RuntimeError(
            f"FFmpeg decode failed (exit {res.returncode})"
            + (f": {stderr_msg}" if stderr_msg else "")
        )

    raw_bytes = res.stdout or b""
    usable_bytes = len(raw_bytes) - (len(raw_bytes) % 4)
    if usable_bytes <= 0:
        raise ValueError("FFmpeg decoded empty PCM stream")

    bed = np.frombuffer(raw_bytes[:usable_bytes], dtype="<f4").astype(np.float32, copy=True)
    if bed.size == 0 or not np.all(np.isfinite(bed)):
        raise ValueError("FFmpeg decoded empty or non-finite audio samples")

    return np.ascontiguousarray(bed, dtype=np.float32)


def _decode_wav_with_scipy(music_bed_path, sample_rate):
    """Fast-path WAV loader using scipy.io.wavfile, returning mono float32 at `sample_rate`."""
    src_sr, raw_data = wavfile.read(music_bed_path)
    if src_sr <= 0 or raw_data is None or len(raw_data) == 0:
        raise ValueError("Empty or invalid WAV stream")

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
        raise ValueError("Empty WAV audio buffer")

    target_sr = int(sample_rate)
    if int(src_sr) != target_sr:
        from scipy.signal import resample_poly

        gcd = math.gcd(target_sr, int(src_sr))
        up = target_sr // gcd
        down = int(src_sr) // gcd
        bed = resample_poly(bed, up, down).astype(np.float32)
        if len(bed) == 0:
            raise ValueError("Resampled WAV audio buffer is empty")

    if not np.all(np.isfinite(bed)):
        raise ValueError("WAV audio contains non-finite samples")

    return bed


def load_music_bed(music_bed_path, target_samples, *, sample_rate=SAMPLE_RATE):
    """
    Loads a curated music bed (WAV, MP3, M4A, AAC, OGG, or other FFmpeg-supported
    formats), converts to mono float32 in [-1.0, 1.0], resamples cleanly to
    `sample_rate` (44.1 kHz) when needed, and loops or trims to exact `target_samples`.
    Returns None when `music_bed_path` is missing or unreadable.
    """
    target_n = int(target_samples)
    if target_n <= 0:
        return np.zeros(0, dtype=np.float32)
    if not music_bed_path or not os.path.exists(music_bed_path):
        return None

    try:
        target_sr = int(sample_rate)
        if target_sr <= 0:
            raise ValueError(f"Invalid sample_rate: {sample_rate}")

        ext = os.path.splitext(os.fspath(music_bed_path))[1].lower()
        if ext == ".wav":
            try:
                bed = _decode_wav_with_scipy(music_bed_path, target_sr)
            except Exception:
                bed = _decode_audio_with_ffmpeg(music_bed_path, target_sr)
        else:
            bed = _decode_audio_with_ffmpeg(music_bed_path, target_sr)

        if bed is None or len(bed) == 0 or not np.all(np.isfinite(bed)):
            return None

        if len(bed) < target_n:
            reps = int(math.ceil(target_n / float(len(bed))))
            bed = np.tile(bed, reps)[:target_n]
        else:
            bed = bed[:target_n]

        result = np.ascontiguousarray(bed, dtype=np.float32)
        if not result.flags.writeable:
            result = result.copy()
        return result
    except Exception as e:
        print(f"⚠️ Warning: Could not load curated music bed ({e}). Using procedural rhythm bed.")
        return None


def apply_linear_fade_out(
    audio_track,
    content_duration_sec,
    fade_out_sec: float = 1.5,
    *,
    sample_rate: int = SAMPLE_RATE,
):
    """Applies a linear fade-out ending at content_duration_sec and zeroes any trailing padding."""
    if (
        fade_out_sec is None
        or fade_out_sec <= 0
        or content_duration_sec is None
        or content_duration_sec <= 0
        or len(audio_track) == 0
    ):
        return audio_track

    total_samples = len(audio_track)
    content_end = max(0, min(int(round(float(content_duration_sec) * sample_rate)), total_samples))
    if content_end <= 0:
        return audio_track

    effective_fade = min(float(fade_out_sec), float(content_duration_sec))
    fade_samples = min(int(round(effective_fade * sample_rate)), content_end)
    if fade_samples > 1:
        fade_start = content_end - fade_samples
        ramp = np.linspace(1.0, 0.0, fade_samples, dtype=np.float32)
        audio_track[fade_start:content_end] *= ramp
    elif fade_samples == 1:
        audio_track[content_end - 1] = 0.0

    if content_end < total_samples:
        audio_track[content_end:] = 0.0

    return audio_track


def build_audio_track(
    events,
    total_duration,
    output_wav_path,
    music_bed_path=None,
    music_bed_gain=0.25,
    fade_out_sec: float = 1.5,
    rng: np.random.Generator | None = None,
):
    """
    Builds a composite audio track from timeline SFX events and an optional curated music bed:
    events = [
        ('tick_3', timestamp_sec),
        ('tick_2', timestamp_sec),
        ('tick_1', timestamp_sec),
        ('correct', timestamp_sec),
        ('wrong', timestamp_sec)
    ]
    music_bed_path: Optional path to a curated music bed (WAV, MP3, M4A, AAC, OGG, etc.);
        decoded and resampled to 44.1 kHz mono, falling back to
        `generate_background_rhythm_bed` when None, missing, or unreadable.
    fade_out_sec: Duration in seconds for the linear end fade-out ending at `total_duration`
        (clamped to `total_duration`, skipped when <= 0). Trailing buffer samples are zeroed.
    """
    if rng is None:
        rng = np.random.default_rng()
    total_samples = int(SAMPLE_RATE * (total_duration + 0.5))
    sfx_track = np.zeros(total_samples, dtype=np.float32)

    tick_sound = generate_tick_sound(is_tok=False, rng=rng)
    tok_sound = generate_tick_sound(is_tok=True, rng=rng)
    correct_sound = generate_correct_sound()
    wrong_sound = generate_wrong_sound()
    whoosh_sound = generate_whoosh_sound(rng=rng)
    sub_drop_sound = generate_sub_drop_sound()

    # Layer in curated music bed (or fall back to procedural rhythm bed)
    curated_bed = load_music_bed(music_bed_path, total_samples, sample_rate=SAMPLE_RATE)
    if curated_bed is not None:
        sfx_track += curated_bed * float(music_bed_gain)
    else:
        sfx_track += generate_background_rhythm_bed(total_duration + 0.5, rng=rng) * 0.35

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

    audio_track = sfx_track

    # Clip to prevent distortion & normalize
    max_val = np.max(np.abs(audio_track))
    if max_val > 0.95:
        audio_track = audio_track / max_val * 0.95

    audio_track = apply_linear_fade_out(
        audio_track,
        total_duration,
        fade_out_sec=fade_out_sec,
        sample_rate=SAMPLE_RATE,
    )

    # Convert to 16-bit PCM WAV
    audio_pcm = (audio_track * 32767).astype(np.int16)
    wavfile.write(output_wav_path, SAMPLE_RATE, audio_pcm)
    return output_wav_path


def mux_audio_to_video(
    video_path,
    wav_path,
    final_output_path,
    loudnorm=True,
    fade_out_sec: float | None = None,
    duration_sec: float | None = None,
):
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
    af_chain = build_audio_filter_chain(
        loudnorm=loudnorm,
        fade_out_sec=fade_out_sec,
        audio_duration_sec=duration_sec,
    )
    if af_chain:
        cmd.extend(["-af", af_chain])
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

/**
 * footy-sfx.js — Playmaker Zero-Asset Web Audio Synthesizer & Haptics
 *
 * Lazily loaded on first user gesture or gameplay cue when Sound Effects are enabled.
 * Synthesizes short gain-ramped cues via Web Audio API and dispatches subtle
 * navigator.vibrate pulses gated behind prefers-reduced-motion.
 */
(function (global) {
  'use strict';

  // [notes: [freq, dur, delay, gain, isSine?], vibrate]
  const CUE_DEFS = {
    correct: [
      [
        [523.25, 0.08, 0, 0.11],
        [659.25, 0.12, 0.065, 0.12],
      ],
      [12],
    ],
    wrong: [
      [
        [220, 0.09, 0, 0.1],
        [155.56, 0.14, 0.075, 0.1],
      ],
      [30, 40, 30],
    ],
    bonus: [
      [
        [659.25, 0.075, 0, 0.1, 1],
        [830.61, 0.075, 0.06, 0.11, 1],
        [987.77, 0.13, 0.12, 0.12, 1],
      ],
      [15, 30, 20],
    ],
    win: [
      [
        [523.25, 0.09, 0, 0.11],
        [659.25, 0.09, 0.08, 0.11],
        [783.99, 0.1, 0.16, 0.12],
        [1046.5, 0.22, 0.24, 0.13],
      ],
      [20, 40, 20, 40, 40],
    ],
    partial: [
      [
        [523.25, 0.09, 0, 0.1, 1],
        [659.25, 0.1, 0.085, 0.11, 1],
        [783.99, 0.16, 0.17, 0.11, 1],
      ],
      [18, 35, 18],
    ],
    loss: [
      [
        [329.63, 0.11, 0, 0.1],
        [293.66, 0.11, 0.1, 0.095],
        [246.94, 0.2, 0.2, 0.09],
      ],
      [45, 50, 45],
    ],
    shareCopy: [
      [
        [659.25, 0.055, 0, 0.09, 1],
        [880, 0.09, 0.045, 0.1, 1],
      ],
      [10],
    ],
    streak: [
      [
        [587.33, 0.08, 0, 0.11],
        [739.99, 0.085, 0.065, 0.115],
        [880, 0.16, 0.13, 0.125, 1],
      ],
      [15, 30, 25],
    ],
    milestone: [
      [
        [523.25, 0.085, 0, 0.11],
        [659.25, 0.085, 0.07, 0.115],
        [783.99, 0.09, 0.14, 0.12],
        [987.77, 0.1, 0.21, 0.125, 1],
        [1046.5, 0.24, 0.29, 0.135, 1],
      ],
      [20, 35, 20, 35, 50],
    ],
    dailySweep: [
      [
        [523.25, 0.085, 0, 0.11],
        [659.25, 0.085, 0.07, 0.115],
        [783.99, 0.09, 0.14, 0.12],
        [1046.5, 0.11, 0.22, 0.13],
        [1318.51, 0.12, 0.31, 0.125, 1],
        [1567.98, 0.28, 0.4, 0.135, 1],
      ],
      [25, 35, 25, 35, 25, 45, 70],
    ],
  };

  let audioCtx = null;
  let unlockListenersBound = false;

  function isEnabled() {
    try {
      if (global.FootyUI && typeof global.FootyUI.getDisplayPrefs === 'function') {
        return global.FootyUI.getDisplayPrefs().sound !== 'off';
      }
      if (typeof localStorage !== 'undefined' && localStorage) {
        const raw = localStorage.getItem('footy_v2_display_prefs');
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && parsed.sound === 'off') return false;
        }
      }
    } catch (_) {}
    return true;
  }

  function isReducedMotion() {
    try {
      if (global.FootyUI && typeof global.FootyUI.prefersReducedMotion === 'function') {
        return Boolean(global.FootyUI.prefersReducedMotion());
      }
      if (typeof global.matchMedia === 'function') {
        return Boolean(global.matchMedia('(prefers-reduced-motion: reduce)').matches);
      }
    } catch (_) {}
    return false;
  }

  function ensureContext() {
    if (audioCtx) return audioCtx;
    const AudioCtx = global.AudioContext || global.webkitAudioContext;
    if (typeof AudioCtx !== 'function') return null;
    try {
      audioCtx = new AudioCtx();
    } catch (_) {
      audioCtx = null;
    }
    return audioCtx;
  }

  function detachUnlockListeners() {
    if (!unlockListenersBound || typeof document === 'undefined') return;
    unlockListenersBound = false;
    try {
      document.removeEventListener('pointerdown', onFirstGesture, true);
      document.removeEventListener('keydown', onFirstGesture, true);
    } catch (_) {}
  }

  function unlock() {
    if (!isEnabled()) return null;
    const ctx = ensureContext();
    if (!ctx) return null;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') {
        const res = ctx.resume();
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
      if (ctx.state === 'running') {
        detachUnlockListeners();
      }
    } catch (_) {}
    return ctx;
  }

  function onFirstGesture() {
    unlock();
    if (audioCtx && audioCtx.state === 'running') {
      detachUnlockListeners();
    }
  }

  function bindUnlockListeners() {
    if (unlockListenersBound || typeof document === 'undefined' || !document.addEventListener) {
      return;
    }
    unlockListenersBound = true;
    try {
      document.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
      document.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
    } catch (_) {
      unlockListenersBound = false;
    }
  }

  function playToneSequence(ctx, notes) {
    try {
      const baseTime = typeof ctx.currentTime === 'number' ? ctx.currentTime : 0;
      for (let i = 0; i < notes.length; i++) {
        const [freq, dur, delay, gain, isSine] = notes[i];
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();
        const start = baseTime + (delay || 0);
        const end = start + dur;
        const attackEnd = Math.min(start + 0.012, start + dur * 0.4);
        const peak = gain || 0.1;

        osc.type = isSine ? 'sine' : 'triangle';
        if (osc.frequency && typeof osc.frequency.setValueAtTime === 'function') {
          osc.frequency.setValueAtTime(freq, start);
        } else if (osc.frequency) {
          osc.frequency.value = freq;
        }

        if (gainNode.gain && typeof gainNode.gain.setValueAtTime === 'function') {
          gainNode.gain.setValueAtTime(0.0001, start);
          if (typeof gainNode.gain.linearRampToValueAtTime === 'function') {
            gainNode.gain.linearRampToValueAtTime(peak, attackEnd);
          } else {
            gainNode.gain.setValueAtTime(peak, attackEnd);
          }
          if (typeof gainNode.gain.exponentialRampToValueAtTime === 'function') {
            gainNode.gain.exponentialRampToValueAtTime(0.0001, end);
          } else {
            gainNode.gain.setValueAtTime(0.0001, end);
          }
        }

        osc.connect(gainNode);
        gainNode.connect(ctx.destination);
        osc.start(start);
        osc.stop(end + 0.01);
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  function triggerHaptic(pattern) {
    if (!pattern || isReducedMotion()) return false;
    try {
      const nav = global.navigator;
      if (nav && typeof nav.vibrate === 'function') {
        nav.vibrate(pattern);
        return true;
      }
    } catch (_) {}
    return false;
  }

  function play(cue) {
    if (!cue || !Object.prototype.hasOwnProperty.call(CUE_DEFS, cue) || !isEnabled()) {
      return false;
    }
    const [notes, vibrate] = CUE_DEFS[cue];
    let playedAudio = false;
    const ctx = unlock();
    if (ctx && ctx.state === 'running') {
      playedAudio = playToneSequence(ctx, notes);
    }
    const vibrated = triggerHaptic(vibrate);
    return playedAudio || vibrated;
  }

  bindUnlockListeners();

  global.FootySfx = {
    play,
    unlock,
    isEnabled,
    CUES: Object.freeze(Object.keys(CUE_DEFS)),
  };
})(typeof window !== 'undefined' ? window : globalThis);

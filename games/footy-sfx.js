/**
 * footy-sfx.js — Playmaker Zero-Asset Web Audio Synthesizer & Haptics
 *
 * Lazily loaded on first user gesture or gameplay cue when Sound Effects are enabled.
 * Synthesizes short gain-ramped cues via Web Audio API and dispatches subtle
 * navigator.vibrate pulses gated behind prefers-reduced-motion.
 */
(function (global) {
  'use strict';

  const CUE_DEFS = {
    correct: {
      notes: [
        { freq: 523.25, dur: 0.08, delay: 0, type: 'triangle', gain: 0.11 },
        { freq: 659.25, dur: 0.12, delay: 0.065, type: 'triangle', gain: 0.12 },
      ],
      vibrate: [12],
    },
    wrong: {
      notes: [
        { freq: 220, dur: 0.09, delay: 0, type: 'triangle', gain: 0.1 },
        { freq: 155.56, dur: 0.14, delay: 0.075, type: 'triangle', gain: 0.1 },
      ],
      vibrate: [30, 40, 30],
    },
    bonus: {
      notes: [
        { freq: 659.25, dur: 0.075, delay: 0, type: 'sine', gain: 0.1 },
        { freq: 830.61, dur: 0.075, delay: 0.06, type: 'sine', gain: 0.11 },
        { freq: 987.77, dur: 0.13, delay: 0.12, type: 'sine', gain: 0.12 },
      ],
      vibrate: [15, 30, 20],
    },
    win: {
      notes: [
        { freq: 523.25, dur: 0.09, delay: 0, type: 'triangle', gain: 0.11 },
        { freq: 659.25, dur: 0.09, delay: 0.08, type: 'triangle', gain: 0.11 },
        { freq: 783.99, dur: 0.1, delay: 0.16, type: 'triangle', gain: 0.12 },
        { freq: 1046.5, dur: 0.22, delay: 0.24, type: 'triangle', gain: 0.13 },
      ],
      vibrate: [20, 40, 20, 40, 40],
    },
    partial: {
      notes: [
        { freq: 523.25, dur: 0.09, delay: 0, type: 'sine', gain: 0.1 },
        { freq: 659.25, dur: 0.1, delay: 0.085, type: 'sine', gain: 0.11 },
        { freq: 783.99, dur: 0.16, delay: 0.17, type: 'sine', gain: 0.11 },
      ],
      vibrate: [18, 35, 18],
    },
    loss: {
      notes: [
        { freq: 329.63, dur: 0.11, delay: 0, type: 'triangle', gain: 0.1 },
        { freq: 293.66, dur: 0.11, delay: 0.1, type: 'triangle', gain: 0.095 },
        { freq: 246.94, dur: 0.2, delay: 0.2, type: 'triangle', gain: 0.09 },
      ],
      vibrate: [45, 50, 45],
    },
    shareCopy: {
      notes: [
        { freq: 659.25, dur: 0.055, delay: 0, type: 'sine', gain: 0.09 },
        { freq: 880, dur: 0.09, delay: 0.045, type: 'sine', gain: 0.1 },
      ],
      vibrate: [10],
    },
    streak: {
      notes: [
        { freq: 587.33, dur: 0.08, delay: 0, type: 'triangle', gain: 0.11 },
        { freq: 739.99, dur: 0.085, delay: 0.065, type: 'triangle', gain: 0.115 },
        { freq: 880.0, dur: 0.16, delay: 0.13, type: 'sine', gain: 0.125 },
      ],
      vibrate: [15, 30, 25],
    },
    milestone: {
      notes: [
        { freq: 523.25, dur: 0.085, delay: 0, type: 'triangle', gain: 0.11 },
        { freq: 659.25, dur: 0.085, delay: 0.07, type: 'triangle', gain: 0.115 },
        { freq: 783.99, dur: 0.09, delay: 0.14, type: 'triangle', gain: 0.12 },
        { freq: 987.77, dur: 0.1, delay: 0.21, type: 'sine', gain: 0.125 },
        { freq: 1046.5, dur: 0.24, delay: 0.29, type: 'sine', gain: 0.135 },
      ],
      vibrate: [20, 35, 20, 35, 50],
    },
    dailySweep: {
      notes: [
        { freq: 523.25, dur: 0.085, delay: 0, type: 'triangle', gain: 0.11 },
        { freq: 659.25, dur: 0.085, delay: 0.07, type: 'triangle', gain: 0.115 },
        { freq: 783.99, dur: 0.09, delay: 0.14, type: 'triangle', gain: 0.12 },
        { freq: 1046.5, dur: 0.11, delay: 0.22, type: 'triangle', gain: 0.13 },
        { freq: 1318.51, dur: 0.12, delay: 0.31, type: 'sine', gain: 0.125 },
        { freq: 1567.98, dur: 0.28, delay: 0.4, type: 'sine', gain: 0.135 },
      ],
      vibrate: [25, 35, 25, 35, 25, 45, 70],
    },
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
        const n = notes[i];
        const osc = ctx.createOscillator();
        const gainNode = ctx.createGain();
        const start = baseTime + (n.delay || 0);
        const end = start + n.dur;
        const attackEnd = Math.min(start + 0.012, start + n.dur * 0.4);
        const peak = n.gain || 0.1;

        osc.type = n.type || 'triangle';
        if (osc.frequency && typeof osc.frequency.setValueAtTime === 'function') {
          osc.frequency.setValueAtTime(n.freq, start);
        } else if (osc.frequency) {
          osc.frequency.value = n.freq;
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
    const def = CUE_DEFS[cue];
    let playedAudio = false;
    const ctx = unlock();
    if (ctx && ctx.state === 'running') {
      playedAudio = playToneSequence(ctx, def.notes);
    }
    const vibrated = triggerHaptic(def.vibrate);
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

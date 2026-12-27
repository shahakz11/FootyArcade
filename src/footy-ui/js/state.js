// Shared mutable runtime state across FootyUI modules
import { normalizeStr } from './normalization.js';

export const runtimeState = {
  lastEndGameOpts: null,
  activeLivesController: null,
  hasTrackedPageView: false,
  hasTrackedGameStart: false,
  hasRestoredCompletedPuzzle: false,
  activeChallenge: null,
  activeOpenChallenge: null,
  pendingRematchParent: null,
  challengeInitPromise: null,
  refreshModalChallengeCards: null,
  entryScriptUrl: '',
  delegatedTriggers: false,
  hasPendingVarLoss: false,
  forceGameEndBeacon: false,
  gameEndTrackedCount: 0,
};

let bootBitVal = null;
let bootBitPath = '';
const _bp = (p) => p ?? (typeof window < 'u' && window.location?.pathname) ?? '';

export function setBootIsBackInTime(val, path) {
  const ok = typeof val === 'boolean';
  bootBitPath = ok ? _bp(path) : '';
  return (bootBitVal = ok ? val : null);
}

export const getBootBit = (path) =>
  bootBitVal !== null && bootBitPath === _bp(path) ? bootBitVal : null;

// ── VAR System State (shared between core wrong-guess badges & lazy VAR modal) ──
export const varState = {
  checkedPlayers: new Set(),
  tokens: 1, // Player starts with 1 token!
  successfulUses: 0, // Number of successful appeals
  maxSuccess: 3, // Hard cap: max 3 successful reviews per game
};

export const activeWrongGuessesInstances = new Set();

export function buildVarCheckKey(input) {
  if (!input) return '';
  if (typeof input === 'string') return normalizeStr(input);
  const pid = `${input.player_id ?? ''}`.trim();
  const base =
    pid && pid !== '0' ? `id:${pid}` : normalizeStr(input.guess ?? input.guessName ?? '');
  const step = parseInt(input.step_number, 10);
  return base ? (step > 0 ? `${base}|step:${step}` : base) : '';
}

export function canAppealGuessWithVar(input) {
  const checkKey = buildVarCheckKey(input);
  return (
    !!checkKey &&
    varState.tokens > 0 &&
    varState.successfulUses < varState.maxSuccess &&
    !varState.checkedPlayers.has(checkKey)
  );
}

export function resetVarState(s) {
  varState.checkedPlayers.clear();
  for (const p of s?.checkedPlayers || []) varState.checkedPlayers.add(p);
  const f = (v, d) => (typeof v === 'number' ? v : d);
  varState.tokens = f(s?.tokens, 1);
  varState.successfulUses = f(s?.successfulUses, 0);
  varState.maxSuccess = f(s?.maxSuccess, 3);
  activeWrongGuessesInstances.forEach((i) => i?.refreshVarButtons?.());
  return varState;
}

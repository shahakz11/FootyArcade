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
  challengeInitPromise: null,
  refreshModalChallengeCards: null,
  entryScriptUrl: '',
  delegatedTriggers: false,
  bootIsBackInTime: null,
  bootIsBackInTimePath: '',
};

export function setBootIsBackInTime(val, path) {
  const p = path ?? (typeof window !== 'undefined' && window.location?.pathname) ?? '';
  runtimeState.bootIsBackInTime = typeof val === 'boolean' ? val : null;
  runtimeState.bootIsBackInTimePath = typeof val === 'boolean' ? p : '';
}

export function getLatchedBootIsBackInTime(path) {
  const p = path ?? (typeof window !== 'undefined' && window.location?.pathname) ?? '';
  return runtimeState.bootIsBackInTime !== null && runtimeState.bootIsBackInTimePath === p
    ? runtimeState.bootIsBackInTime
    : null;
}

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

export function resetVarState(snapshot) {
  varState.checkedPlayers.clear();
  if (snapshot && snapshot.checkedPlayers) {
    for (const p of snapshot.checkedPlayers) {
      varState.checkedPlayers.add(p);
    }
  }
  varState.tokens = snapshot && typeof snapshot.tokens === 'number' ? snapshot.tokens : 1;
  varState.successfulUses =
    snapshot && typeof snapshot.successfulUses === 'number' ? snapshot.successfulUses : 0;
  varState.maxSuccess =
    snapshot && typeof snapshot.maxSuccess === 'number' ? snapshot.maxSuccess : 3;
  activeWrongGuessesInstances.forEach((inst) => inst?.refreshVarButtons?.());
  return varState;
}

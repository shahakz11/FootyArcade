// Shared mutable runtime state across FootyUI modules
export const runtimeState = {
  lastEndGameOpts: null,
  activeLivesController: null,
  hasTrackedPageView: false,
  hasTrackedGameStart: false,
  hasRestoredCompletedPuzzle: false,
  activeChallenge: null,
  activeOpenChallenge: null,
  entryScriptUrl: '',
  delegatedTriggers: false,
};

// ── VAR System State (shared between core wrong-guess badges & lazy VAR modal) ──
export const varState = {
  checkedPlayers: new Set(),
  tokens: 1, // Player starts with 1 token!
  successfulUses: 0, // Number of successful appeals
  maxSuccess: 3, // Hard cap: max 3 successful reviews per game
};

export const activeWrongGuessesInstances = new Set();

export function canAppealGuessWithVar(normGuess) {
  if (!normGuess) return false;
  return (
    varState.tokens > 0 &&
    varState.successfulUses < varState.maxSuccess &&
    !varState.checkedPlayers.has(normGuess)
  );
}

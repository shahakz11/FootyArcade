/*
 * Playmaker / FootyArcade — Shared League Progress Storage Helpers
 * Zero-dependency ES module bundled into footy-league-mode and footy-league-hub.
 */

export function readLeagueStorage(gameId, slug) {
  try {
    const raw =
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(`footy_v2_${gameId}_league_${slug}`);
    const parsed = raw ? JSON.parse(raw) : null;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

export function getSolvedPuzzleNums(data) {
  const solved = new Set();
  const hist = data && data.history && typeof data.history === 'object' ? data.history : {};
  for (const k of Object.keys(hist)) {
    if (!k.startsWith('bit_')) {
      const n = parseInt(k, 10);
      if (Number.isFinite(n) && n >= 1) solved.add(n);
    }
  }
  return solved;
}

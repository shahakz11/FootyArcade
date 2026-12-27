/*
 * Playmaker / FootyArcade — Shared League Pack Cache & Step-0 Pool Hydration Helpers
 * Bundled into footy-league-mode and footy-pass-and-play at build time.
 */

export const COMPACT_POOL_KEYS = ['valid_id_deltas', 'valid_custom_ids', 'valid_names_no_id'];

export function getSharedPackCache(fallbackCache) {
  if (typeof window !== 'undefined' && window) {
    if (!window.__faLeaguePackCache || typeof window.__faLeaguePackCache !== 'object') {
      window.__faLeaguePackCache = Object.create(null);
    }
    return window.__faLeaguePackCache;
  }
  return fallbackCache || Object.create(null);
}

export function getSharedPackEntry(leagueSlug, gameId, fallbackCache) {
  const cache = getSharedPackCache(fallbackCache);
  const cacheKey = `${leagueSlug}:${gameId}`;
  let entry = cache[cacheKey];
  if (!entry || typeof entry !== 'object') {
    entry = {
      manifest: null,
      manifestPromise: null,
      chunks: Object.create(null),
      chunkPromises: Object.create(null),
    };
    cache[cacheKey] = entry;
  } else {
    if (!entry.chunks || typeof entry.chunks !== 'object') {
      entry.chunks = Object.create(null);
    }
    if (!entry.chunkPromises || typeof entry.chunkPromises !== 'object') {
      entry.chunkPromises = Object.create(null);
    }
  }
  return entry;
}

export function resolveLeaguePoolUrl(packsBase, poolId, poolHash) {
  const base = String(packsBase || '').replace(/\/+$/, '');
  const q = poolHash ? `?v=${encodeURIComponent(poolHash)}` : '';
  return `${base}/_pools/${encodeURIComponent(poolId)}.json${q}`;
}

export function isCompactPoolPayload(poolData) {
  return Boolean(
    poolData &&
    typeof poolData === 'object' &&
    !Array.isArray(poolData) &&
    COMPACT_POOL_KEYS.some((k) => Array.isArray(poolData[k]))
  );
}

export function isValidPoolPayload(poolData) {
  return (
    isCompactPoolPayload(poolData) ||
    Array.isArray(poolData) ||
    Array.isArray(poolData?.valid_players)
  );
}

export function hydrateStep0Pool(step0, poolData) {
  if (!step0 || !isValidPoolPayload(poolData)) {
    return false;
  }
  if (isCompactPoolPayload(poolData)) {
    for (const k of COMPACT_POOL_KEYS) {
      if (Array.isArray(poolData[k])) step0[k] = poolData[k];
    }
    if (typeof poolData.valid_players_count === 'number') {
      step0.valid_players_count = poolData.valid_players_count;
    }
    if (poolData.valid_names_pool) {
      step0.valid_names_pool = poolData.valid_names_pool;
    }
    if (typeof poolData.rarity_weights === 'string') {
      step0.rarity_weights = poolData.rarity_weights;
    }
    if (poolData.rarity_benchmarks && typeof poolData.rarity_benchmarks === 'object') {
      step0.rarity_benchmarks = poolData.rarity_benchmarks;
    }
  } else {
    step0.valid_players = Array.isArray(poolData) ? poolData : poolData.valid_players;
    if (!Array.isArray(poolData) && Array.isArray(poolData.valid_player_ids)) {
      step0.valid_player_ids = poolData.valid_player_ids;
    }
  }
  delete step0.valid_players_pool;
  return true;
}

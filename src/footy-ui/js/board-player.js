// Lazy-loaded async board-aware player resolver (used on typed guess submission)
export async function resolveBoardAwarePlayer({
  rawGuess,
  selected,
  targets,
  secondaryTargets,
  pools,
  fallback,
} = {}) {
  if (selected) return selected;
  const _extractPid = (v) => {
    if (!v || typeof v !== 'object') return null;
    const raw = v.player_id ?? v.id;
    return raw === null || raw === undefined || raw === '' ? null : String(raw);
  };
  const _bpStr = (v) =>
    typeof v === 'object' ? v.Name || v.name || v.player_name || '' : String(v);
  const ui = (typeof window < 'u' && window.FootyUI) || globalThis.FootyUI;
  const raw = typeof rawGuess === 'string' ? rawGuess.trim() : '';
  const normRaw = raw && ui.normalizeStr(raw);
  const runFb = () => (typeof fallback === 'function' ? fallback() : null);
  if (!normRaw) return runFb();

  const cat = ui?.FootyCatalog?.getLoadedItems?.('players');
  const poolList = [
    ...(Array.isArray(pools) ? pools : pools ? [pools] : []),
    ...(Array.isArray(cat) && cat.length ? [cat] : []),
  ].filter(Boolean);

  const findByPids = (pids, check) => {
    for (const pool of poolList) {
      if (pool instanceof Map) {
        for (const pid of pids) {
          const rec = pool.get(pid);
          if (rec && (!check || check(rec))) return rec;
        }
      } else if (Array.isArray(pool)) {
        for (const p of pool) {
          const pid = p && _extractPid(p);
          if (pid !== null && pids.has(pid) && (!check || check(p))) return p;
        }
      }
    }
    return null;
  };
  const withName = (rec, fbName = '') => (rec.Name ? rec : { ...rec, Name: _bpStr(rec) || fbName });

  const matchList = (list) => {
    if (!Array.isArray(list) || !list.length) return null;
    const pids = new Set();
    for (const t of list) {
      if (!t) continue;
      const pid = _extractPid(t);
      if (pid !== null) pids.add(pid);
      const tName = _bpStr(t);
      if ((tName && ui.normalizeStr(tName) === normRaw) || ui.isPlayerMatch(raw, t)) {
        const hyd = pid !== null && findByPids(new Set([pid]));
        if (hyd) return withName(hyd, tName);
        if (typeof t === 'object') {
          return {
            ...t,
            Name: tName,
            ...(pid !== null && t.player_id == null ? { player_id: t.id ?? pid } : null),
          };
        }
        return tName ? { Name: tName } : null;
      }
    }
    const hit = pids.size && findByPids(pids, (rec) => ui.isPlayerMatch(raw, rec));
    return hit ? withName(hit) : null;
  };

  return matchList(targets) || matchList(secondaryTargets) || runFb();
}

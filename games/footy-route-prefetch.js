/* ============================================================
   footy-route-prefetch.js — Playmaker Head Route JSON Prefetcher
   Inlined synchronously in <head> on game pages to start archive
   permalink (_pN.html) and League Mode (?league=<slug>) JSON
   fetches in parallel with deferred game scripts.
   ============================================================ */
(() => {
  if (typeof window === 'undefined' || typeof fetch !== 'function' || !window.location) return;
  try {
    const W = window;
    const loc = W.location;
    const pathname = loc.pathname || '';
    const m = pathname.match(/\/([a-z]{2}\/)?games\/([\w-]+?)(?:_(p|d)(\d+))?\.html$/i);
    if (!m) return;
    const [, langDir, gameId, rawMode, rawNum] = m;
    const mode = rawMode?.toLowerCase();
    const prefix = `${langDir ? '../..' : '..'}/games/`;
    const noop = () => {};
    const enc = encodeURIComponent;
    const qv = (v) => (v ? `?v=${enc(v)}` : '');
    const fetchJson = (url) => {
      const p = fetch(url).then((r) => (r?.ok ? r.json() : Promise.reject(r?.status || 0)));
      p.catch(noop);
      return p;
    };

    const cssHref =
      (typeof document !== 'undefined' &&
        document.querySelector?.('link[href*="footy-ui.min.css"]')?.getAttribute?.('href')) ||
      '';
    const vQuery = qv(cssHref.match(/[?&]v=([^&#]+)/)?.[1]);

    if (mode) {
      const num = +rawNum;
      const todayNum =
        mode === 'd' && num >= 1 && num <= 7
          ? (W.PUZZLE_NUMBER > 0 ? +W.PUZZLE_NUMBER : W.FootyUI?.getGamePuzzleNum?.(gameId)) || 0
          : 0;
      const puzzleNum = mode === 'p' ? num : todayNum - num;
      if (puzzleNum >= 1) {
        const url = `${prefix}puzzles/${gameId}/p${puzzleNum}.json${vQuery}`;
        W.__faRoutePrefetch = { type: 'permalink', url, jsonPromise: fetchJson(url) };
      }
      return;
    }

    const search = loc.search || '';
    if (!search) return;

    const params = new URLSearchParams(search);
    const get = (k) => (params.get(k) || '').trim();
    const slug = get('league')
      .toLowerCase()
      .replace(/^(?:mundial|copa-do-mundo)$/, 'world-cup');
    const isLatamMode =
      /^(?:t(?:op_transfers|ransfer_destination|eammates)|more_or_less|club_connect|player_chain|anyone_but)$/.test(
        gameId
      );
    if (
      !slug ||
      (!isLatamMode &&
        !/^(?:top_scorers|linem_up|p(?:assport_fc|layed_with)|this_and_that)$/.test(gameId)) ||
      (!/^(?:(?:premier|champions|europa)-league|la-liga|serie-a|bundesliga|ligue-1)$/.test(slug) &&
        !(isLatamMode && /^(?:brasileirao|copa-libertadores)$/.test(slug)) &&
        (slug !== 'world-cup' || gameId === 'club_connect'))
    ) {
      return;
    }

    const matchParam = get('match');
    const base = `${prefix}league-packs`;
    const packDir = `${base}/${slug}/${gameId}`;
    const manifestUrl = `${packDir}/index.json${vQuery}`;

    const manifestPromise = fetchJson(manifestUrl);
    const entry = { type: 'league', manifestUrl, manifestPromise };

    manifestPromise
      .then((manifest) => {
        const total = +manifest?.count;
        if (!(total > 0)) return null;
        let idx = Math.min(total - 1, Math.max(0, (parseInt(get('p') || get('idx'), 10) || 1) - 1));
        const mIdx = matchParam
          ? manifest.match_ids?.findIndex?.((id) => `${id ?? ''}` === matchParam)
          : -1;
        if (mIdx >= 0) idx = mIdx;
        const chunkIdx = (idx / (+manifest.chunk_size || 10)) | 0;
        const chunkUrl = `${packDir}/c${chunkIdx}.json${qv(manifest.chunks?.[chunkIdx] || manifest.version || '')}`;
        const poolId = manifest.puzzle_pools?.[idx];
        const poolUrl = poolId
          ? `${base}/_pools/${enc(poolId)}.json${qv(manifest.pools?.[poolId])}`
          : '';
        entry.chunkUrl = chunkUrl;
        entry.poolUrl = poolUrl;
        return Promise.all([
          (entry.chunkPromise = fetchJson(chunkUrl)),
          (entry.poolPromise = poolUrl ? fetchJson(poolUrl) : Promise.resolve(null)),
        ]);
      })
      .catch(noop);
    W.__faRoutePrefetch = entry;
  } catch (_) {}
})();

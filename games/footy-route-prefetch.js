/* ============================================================
   footy-route-prefetch.js — Playmaker Head Route JSON Prefetcher
   Inlined synchronously in <head> on game pages to start archive
   permalink (_pN.html) and League Mode (?league=<slug>) JSON
   fetches in parallel with deferred game scripts.
   ============================================================ */
(() => {
  if (typeof window === 'undefined' || typeof fetch !== 'function' || !window.location) return;
  try {
    const loc = window.location;
    const pathname = loc.pathname || '';
    const m = pathname.match(/\/(?:es\/)?games\/([a-zA-Z0-9_-]+?)(?:_(p|d)(\d+))?\.html$/i);
    if (!m) return;
    const gameId = m[1];
    const mode = m[2] ? m[2].toLowerCase() : '';
    const prefix = pathname.includes('/es/games/') ? '../../games/' : '../games/';
    const noop = () => {};
    const enc = encodeURIComponent;
    const qv = (v) => (v ? `?v=${enc(v)}` : '');
    const fetchJson = (url) => {
      const p = fetch(url).then((resp) => {
        if (!resp?.ok) throw 0;
        return resp.json();
      });
      p.catch(noop);
      return p;
    };

    const cssHref =
      (typeof document !== 'undefined' &&
        document.querySelector?.('link[href*="footy-ui.min.css"]')?.getAttribute?.('href')) ||
      '';
    const vMatch = cssHref.match(/[?&]v=([^&#]+)/);
    const vQuery = vMatch ? `?v=${vMatch[1]}` : '';

    if (mode === 'p') {
      const puzzleNum = +m[3];
      if (!(puzzleNum >= 1)) return;
      const url = `${prefix}puzzles/${gameId}/p${puzzleNum}.json${vQuery}`;
      window.__faRoutePrefetch = { type: 'permalink', url, jsonPromise: fetchJson(url) };
      return;
    }

    const search = loc.search || '';
    if (mode === 'd' || !search) return;

    const params = new URLSearchParams(search);
    const rawSlug = (params.get('league') || '').trim().toLowerCase();
    const slug = rawSlug === 'mundial' ? 'world-cup' : rawSlug;
    if (
      !slug ||
      !/^(?:top_scorers|top_transfers|linem_up|transfer_destination|teammates|more_or_less|passport_fc|this_and_that|club_connect|player_chain|played_with|anyone_but)$/.test(
        gameId
      ) ||
      (!/^(?:premier-league|la-liga|champions-league|serie-a|bundesliga|ligue-1)$/.test(slug) &&
        (slug !== 'world-cup' || gameId === 'club_connect') &&
        (slug !== 'europa-league' || gameId === 'linem_up'))
    ) {
      return;
    }

    const matchParam = (params.get('match') || '').trim();
    const parsedPage = parseInt(params.get('p') || params.get('idx') || '1', 10);
    const page = parsedPage >= 1 ? parsedPage : 1;

    const base = `${prefix}league-packs`;
    const packDir = `${base}/${slug}/${gameId}`;
    const manifestUrl = `${packDir}/index.json${vQuery}`;

    const manifestPromise = fetchJson(manifestUrl);
    const entry = { type: 'league', manifestUrl, manifestPromise };

    manifestPromise
      .then((manifest) => {
        const total = +manifest?.count || 0;
        if (total <= 0) return null;
        const chunkSize = +manifest?.chunk_size > 0 ? +manifest.chunk_size : 10;
        let idx = Math.max(0, Math.min(total - 1, page - 1));
        if (matchParam && manifest.match_ids?.findIndex) {
          const mIdx = manifest.match_ids.findIndex((id) => id != null && `${id}` === matchParam);
          if (mIdx !== -1) idx = mIdx;
        }
        const chunkIdx = Math.floor(idx / chunkSize);
        const chunkHash = manifest.chunks?.[chunkIdx] || manifest.version || '';
        const chunkUrl = `${packDir}/c${chunkIdx}.json${qv(chunkHash)}`;

        const poolId = manifest.puzzle_pools?.[idx] ? `${manifest.puzzle_pools[idx]}` : '';
        const poolUrl = poolId
          ? `${base}/_pools/${enc(poolId)}.json${qv(manifest.pools?.[poolId] || '')}`
          : '';

        entry.chunkUrl = chunkUrl;
        entry.chunkPromise = fetchJson(chunkUrl);
        entry.poolUrl = poolUrl;
        entry.poolPromise = poolUrl ? fetchJson(poolUrl) : Promise.resolve(null);
        return Promise.all([entry.chunkPromise, entry.poolPromise]);
      })
      .catch(noop);
    window.__faRoutePrefetch = entry;
  } catch (_) {}
})();

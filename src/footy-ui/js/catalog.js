// On-demand sharded player & club catalog loader
import { normalizeStr, canonicalizeCountry, isClubMatch, isPlayerMatch } from './normalization.js';

// ────────────────────────────────────────────────────────
// 0.5. FootyCatalog — Prefix-sharded async catalog client
// ────────────────────────────────────────────────────────
export const FootyCatalog = (function () {
  const shardCache = { players: new Map(), clubs: new Map() };
  const inflight = { players: new Map(), clubs: new Map() };
  const seedCache = { players: null, clubs: null };
  const seedInflight = { players: null, clubs: null };
  const EMBEDDED_PLAYERS_MANIFEST = __FOOTY_PLAYERS_MANIFEST__;
  function createManifest(data) {
    const obj = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
    if (!obj) return null;
    return {
      split2: new Set(Array.isArray(obj.split2) ? obj.split2 : []),
      split3: new Set(Array.isArray(obj.split3) ? obj.split3 : []),
    };
  }
  const manifestCache = {
    players: createManifest(EMBEDDED_PLAYERS_MANIFEST),
    clubs: null,
  };
  const manifestInflight = { players: null, clubs: null };
  const EMPTY_MANIFEST = { split2: new Set(), split3: new Set() };
  let resolvedConfig = null;

  function getConfig() {
    if (resolvedConfig) return resolvedConfig;
    let baseUrl = '../games/catalog';
    let version = '';
    try {
      let scriptSrc = '';
      if (typeof document !== 'undefined') {
        if (document.currentScript && document.currentScript.src) {
          scriptSrc = document.currentScript.src;
        } else if (document.scripts && document.scripts.length) {
          for (let i = document.scripts.length - 1; i >= 0; i--) {
            const src = document.scripts[i].getAttribute
              ? document.scripts[i].getAttribute('src') || document.scripts[i].src || ''
              : document.scripts[i].src || '';
            if (src && /(?:^|\/)footy-ui(?:\.min)?\.js(?:\?|$)/.test(src)) {
              scriptSrc = src;
              break;
            }
          }
        }
      }
      if (scriptSrc) {
        const qIdx = scriptSrc.indexOf('?');
        if (qIdx !== -1) {
          const qs = scriptSrc.slice(qIdx + 1);
          const m = qs.match(/(?:^|&)v=([^&]+)/);
          if (m) version = decodeURIComponent(m[1]);
        }
        const cleanSrc = qIdx !== -1 ? scriptSrc.slice(0, qIdx) : scriptSrc;
        baseUrl = cleanSrc.replace(/\/footy-ui(?:\.min)?\.js$/, '/catalog');
      }
    } catch (e) {}
    resolvedConfig = { baseUrl, version };
    return resolvedConfig;
  }

  function buildUrl(entityType, fileName) {
    const cfg = getConfig();
    const q = cfg.version ? `?v=${encodeURIComponent(cfg.version)}` : '';
    return `${cfg.baseUrl}/${entityType}/${fileName}.json${q}`;
  }

  function toPrefixSet(val) {
    if (!val) return null;
    if (val instanceof Set) return val;
    if (Array.isArray(val)) return new Set(val);
    return null;
  }

  function getShardPrefix(query, manifest) {
    const norm = normalizeStr(query);
    if (!norm) return null;
    const rawWords = norm.split(/\s+/);
    let tok = null;
    let tokIdx = -1;
    for (let i = 0; i < rawWords.length; i++) {
      const clean = rawWords[i].replace(/[^a-z0-9]/g, '');
      if (clean.length >= 2) {
        tok = clean;
        tokIdx = i;
        break;
      }
    }
    if (tok === null) {
      const collapsed = norm.replace(/[^a-z0-9]/g, '');
      if (collapsed.length >= 2) {
        tok = collapsed;
        tokIdx = rawWords.length - 1;
      }
    }
    if (!tok) return null;
    const p2 = tok.slice(0, 2);
    if (!/^[a-z]{2}$/.test(p2)) return '_other';

    const split2 = manifest ? toPrefixSet(manifest.split2) : null;
    if (!split2 || !split2.has(p2)) return p2;

    if (tok.length === 2) {
      return tokIdx < rawWords.length - 1 ? `${p2}_` : p2;
    }
    const c3 = tok.charAt(2);
    const p3 = p2 + (/^[a-z]$/.test(c3) ? c3 : '_');

    const split3 = manifest ? toPrefixSet(manifest.split3) : null;
    if (!split3 || !split3.has(p3)) return p3;

    if (tok.length === 3) {
      return tokIdx < rawWords.length - 1 ? `${p3}_` : p3;
    }
    const c4 = tok.charAt(3);
    return p3 + (/^[a-z]$/.test(c4) ? c4 : '_');
  }

  function makeEntitySlug(text) {
    const norm = normalizeStr(text);
    const slug = norm.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return slug || 'unknown';
  }

  function makeCustomPlayerId(name, nat, pos) {
    const parts = [makeEntitySlug(name)];
    const natSlug = nat ? makeEntitySlug(canonicalizeCountry(nat)) : '';
    const posSlug = pos && String(pos).toLowerCase() !== 'player' ? makeEntitySlug(pos) : '';
    if (natSlug && natSlug !== 'unknown') parts.push(natSlug);
    if (posSlug && posSlug !== 'unknown') parts.push(posSlug);
    return 'custom:player:' + parts.join('-');
  }

  function makeCustomClubId(name) {
    return 'custom:club:' + makeEntitySlug(name);
  }

  function unpackTuple(entityType, row) {
    if (!Array.isArray(row)) return row;
    if (entityType === 'clubs') {
      // Support [name, mv], [name, mv, aliases], [name, mv, club_id], [name, mv, club_id, aliases]
      const hasExplicitId =
        row.length > 2 &&
        !Array.isArray(row[2]) &&
        row[2] !== null &&
        row[2] !== undefined &&
        row[2] !== '';
      const name = row[0] || '';
      const obj = {
        club_id: hasExplicitId
          ? row[2] === 'c'
            ? makeCustomClubId(name)
            : row[2]
          : makeCustomClubId(name),
        name,
        market_value: Number(row[1]) || 0,
        aliases: Array.isArray(row[2]) ? row[2] : Array.isArray(row[3]) ? row[3] : [],
      };
      return obj;
    }
    // Support [name, nat, pos, mv], [name, nat, pos, mv, aliases], [name, nat, pos, mv, player_id],
    // [name, nat, pos, mv, player_id, aliases], [name, nat, pos, mv, player_id, disambiguator],
    // [name, nat, pos, mv, player_id, aliases, disambiguator]
    const hasExplicitPid =
      row.length > 4 &&
      !Array.isArray(row[4]) &&
      row[4] !== null &&
      row[4] !== undefined &&
      row[4] !== '';
    const name = row[0] || '';
    const nat = row[1] || '';
    const pos = row[2] || '';
    const obj = {
      player_id: hasExplicitPid
        ? row[4] === 'p'
          ? makeCustomPlayerId(name, nat, pos)
          : row[4]
        : makeCustomPlayerId(name, nat, pos),
      Name: name,
      Nationality: nat,
      Position: pos,
      MarketValue: Number(row[3]) || 0,
    };
    const aliases = Array.isArray(row[4]) ? row[4] : Array.isArray(row[5]) ? row[5] : null;
    if (Array.isArray(aliases) && aliases.length > 0) {
      obj.Aliases = aliases;
    }
    const disambiguator =
      typeof row[6] === 'string' && row[6]
        ? row[6]
        : hasExplicitPid && typeof row[5] === 'string' && row[5]
          ? row[5]
          : '';
    if (disambiguator) {
      obj.Disambiguator = disambiguator;
    }
    return obj;
  }

  function unpackList(entityType, rows) {
    if (!Array.isArray(rows)) return [];
    const out = new Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      out[i] = unpackTuple(entityType, rows[i]);
    }
    return out;
  }

  async function fetchJson(url) {
    if (typeof fetch !== 'function') {
      return { ok: false, notFound: false, data: [] };
    }
    try {
      const res = await fetch(url);
      if (res.status === 404) {
        return { ok: true, notFound: true, data: [] };
      }
      if (!res.ok) {
        return { ok: false, notFound: false, data: [] };
      }
      const data = await res.json();
      return { ok: true, notFound: false, data };
    } catch (e) {
      return { ok: false, notFound: false, data: [] };
    }
  }

  async function loadSeedResult(entityType) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    if (seedCache[type] !== null) {
      return { ok: true, notFound: false, items: seedCache[type], cached: true };
    }
    if (seedInflight[type]) return seedInflight[type];
    const p = fetchJson(buildUrl(type, '_seed')).then((res) => {
      seedInflight[type] = null;
      if (res.ok) {
        const items = unpackList(type, res.data);
        seedCache[type] = items;
        return { ok: true, notFound: Boolean(res.notFound), items, cached: false };
      }
      return { ok: false, notFound: false, items: [], cached: false };
    });
    seedInflight[type] = p;
    return p;
  }

  async function loadSeed(entityType) {
    const res = await loadSeedResult(entityType);
    return res.items;
  }

  async function loadShardResult(entityType, prefix) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    if (!prefix) return loadSeedResult(type);
    if (shardCache[type].has(prefix)) {
      return { ok: true, notFound: false, items: shardCache[type].get(prefix), cached: true };
    }
    if (inflight[type].has(prefix)) return inflight[type].get(prefix);

    const p = fetchJson(buildUrl(type, prefix)).then((res) => {
      inflight[type].delete(prefix);
      if (res.ok) {
        const items = unpackList(type, res.data);
        shardCache[type].set(prefix, items);
        return { ok: true, notFound: Boolean(res.notFound), items, cached: false };
      }
      return { ok: false, notFound: false, items: [], cached: false };
    });
    inflight[type].set(prefix, p);
    return p;
  }

  async function loadManifest(entityType) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    if (type !== 'players') {
      return { ok: true, manifest: EMPTY_MANIFEST, cached: true };
    }
    if (manifestCache[type] !== null) {
      return { ok: true, manifest: manifestCache[type], cached: true };
    }
    if (manifestInflight[type]) return manifestInflight[type];

    const p = fetchJson(buildUrl(type, '_manifest')).then((res) => {
      manifestInflight[type] = null;
      if (res.ok) {
        const manifest = createManifest(res.data) || { split2: new Set(), split3: new Set() };
        manifestCache[type] = manifest;
        return { ok: true, manifest, cached: false };
      }
      return { ok: false, manifest: EMPTY_MANIFEST, cached: false };
    });
    manifestInflight[type] = p;
    return p;
  }

  async function resolveShardPrefix(entityType, query) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    const basePrefix = getShardPrefix(query, null);
    if (!basePrefix) {
      return { ok: true, prefix: null };
    }
    if (type !== 'players') {
      return { ok: true, prefix: basePrefix };
    }
    const mRes = await loadManifest(type);
    if (!mRes.ok) {
      return { ok: false, prefix: basePrefix };
    }
    return { ok: true, prefix: getShardPrefix(query, mRes.manifest) };
  }

  async function loadQueryResult(entityType, query) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    const resolved = await resolveShardPrefix(type, query);
    if (!resolved.ok) {
      return { ok: false, notFound: false, items: [], cached: false };
    }
    if (!resolved.prefix) {
      return loadSeedResult(type);
    }
    return loadShardResult(type, resolved.prefix);
  }

  async function loadShard(entityType, prefix) {
    const res = await loadShardResult(entityType, prefix);
    return res.ok ? res.items : null;
  }

  function getCachedForQuery(entityType, query) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    const manifest = manifestCache[type];
    const prefix = getShardPrefix(query, manifest);
    if (prefix) {
      return shardCache[type].has(prefix) ? shardCache[type].get(prefix) : null;
    }
    return seedCache[type];
  }

  function getLoadedItems(entityType) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    const combined = [];
    if (Array.isArray(seedCache[type])) {
      for (let i = 0; i < seedCache[type].length; i++) combined.push(seedCache[type][i]);
    }
    shardCache[type].forEach((items) => {
      for (let i = 0; i < items.length; i++) combined.push(items[i]);
    });
    return combined;
  }

  function matchInList(entityType, list, rawName) {
    if (!Array.isArray(list) || !rawName) return null;
    const normTarget = normalizeStr(rawName);
    if (!normTarget) return null;
    const matchFn = entityType === 'clubs' ? isClubMatch : isPlayerMatch;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (!item) continue;
      const label = typeof item === 'object' ? item.Name || item.name || '' : String(item);
      if (normalizeStr(label) === normTarget) return item;
    }
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (item && matchFn(item, rawName)) return item;
    }
    return null;
  }

  function findCached(entityType, rawName) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    const prefix = getShardPrefix(rawName, manifestCache[type]);
    if (prefix && shardCache[type].has(prefix)) {
      const hit = matchInList(type, shardCache[type].get(prefix), rawName);
      if (hit) return hit;
    }
    if (Array.isArray(seedCache[type])) {
      const hit = matchInList(type, seedCache[type], rawName);
      if (hit) return hit;
    }
    return matchInList(type, getLoadedItems(type), rawName);
  }

  async function resolveMatch(entityType, rawQuery, localItems) {
    const type = entityType === 'clubs' ? 'clubs' : 'players';
    const q = String(rawQuery || '').trim();
    if (!q) return null;
    const localHit = matchInList(type, localItems, q);
    if (localHit) return localHit;
    const cachedHit = findCached(type, q);
    if (cachedHit) return cachedHit;
    const res = await loadQueryResult(type, q);
    const items = res && res.ok ? res.items : null;
    if (Array.isArray(items) && items.length) {
      const hit = matchInList(type, items, q);
      if (hit) return hit;
    }
    return null;
  }

  function configure(opts) {
    const cur = getConfig();
    resolvedConfig = {
      baseUrl: opts && opts.baseUrl ? opts.baseUrl : cur.baseUrl,
      version: opts && typeof opts.version === 'string' ? opts.version : cur.version,
    };
  }

  function clearCache() {
    shardCache.players.clear();
    shardCache.clubs.clear();
    inflight.players.clear();
    inflight.clubs.clear();
    seedCache.players = null;
    seedCache.clubs = null;
    seedInflight.players = null;
    seedInflight.clubs = null;
    manifestCache.players = null;
    manifestCache.clubs = null;
    manifestInflight.players = null;
    manifestInflight.clubs = null;
  }

  return {
    getShardPrefix,
    loadManifest,
    resolveShardPrefix,
    loadQueryResult,
    unpackTuple,
    loadSeed,
    loadSeedResult,
    loadShard,
    loadShardResult,
    getCachedForQuery,
    getLoadedItems,
    findCached,
    resolveMatch,
    getConfig,
    configure,
    clearCache,
  };
})();

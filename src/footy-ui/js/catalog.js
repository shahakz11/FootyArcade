// On-demand sharded player & club catalog loader
import {
  normalizeStr,
  canonicalizeCountry,
  canonicalClub,
  isClubMatch,
  isPlayerMatch,
} from './normalization.js';
import { runtimeState } from './state.js';

const exactListCache = { players: new WeakMap(), clubs: new WeakMap() };

function defaultPrimaryLabel(item, isClub) {
  if (item && typeof item === 'object') {
    return (
      (isClub
        ? item.name || item.Name || item.club_name
        : item.Name || item.name || item.player_name) || ''
    );
  }
  return String(item || '');
}

export function createExactIndex(isClub) {
  return {
    len: 0,
    count: 0,
    primary: new Map(),
    alias: new Map(),
    canon: isClub ? new Map() : null,
    aliasOrd: isClub ? new Map() : null,
    canonOrd: isClub ? new Map() : null,
  };
}

export function addItemsToExactIndex(idx, items, isClub, labelFn) {
  if (!idx || !Array.isArray(items)) return idx;
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const ord = idx.count++;
    if (!item) continue;
    const isObj = typeof item === 'object';
    const primaryRaw = labelFn ? labelFn(item) : defaultPrimaryLabel(item, isClub);
    const normPrimary = normalizeStr(primaryRaw);
    if (normPrimary && !idx.primary.has(normPrimary)) {
      idx.primary.set(normPrimary, item);
    }

    const strG = isObj
      ? (isClub ? item.name || item.Name : item.Name || item.name || item.player_name) || ''
      : String(item);
    if (!strG) continue;

    const normG = normalizeStr(strG);
    if (normG && !idx.alias.has(normG)) {
      idx.alias.set(normG, item);
      if (isClub) idx.aliasOrd.set(normG, ord);
    }
    if (isClub) {
      const canonG = canonicalClub(strG);
      if (canonG && !idx.canon.has(canonG)) {
        idx.canon.set(canonG, item);
        idx.canonOrd.set(canonG, ord);
      }
    }

    const aliases =
      isObj && Array.isArray(item.Aliases || item.aliases) ? item.Aliases || item.aliases : null;
    if (aliases) {
      for (let j = 0; j < aliases.length; j++) {
        const a = aliases[j];
        const normA = normalizeStr(a);
        if (!normA) continue;
        if (!idx.alias.has(normA)) {
          idx.alias.set(normA, item);
          if (isClub) idx.aliasOrd.set(normA, ord);
        }
        if (isClub) {
          const canonA = canonicalClub(a);
          if (canonA && !idx.canon.has(canonA)) {
            idx.canon.set(canonA, item);
            idx.canonOrd.set(canonA, ord);
          }
        }
      }
    }
  }
  idx.len = idx.count;
  return idx;
}

export function lookupExactIndex(idx, isClub, rawName, normTarget) {
  if (!idx || !normTarget) return null;
  const primaryHit = idx.primary.get(normTarget);
  if (primaryHit) return primaryHit;
  const aliasHit = idx.alias.get(normTarget) || null;
  if (!isClub) return aliasHit;
  const canonTarget = canonicalClub(rawName);
  const canonHit = canonTarget ? idx.canon.get(canonTarget) || null : null;
  if (!aliasHit) return canonHit;
  if (!canonHit || aliasHit === canonHit) return aliasHit;
  return idx.aliasOrd.get(normTarget) <= idx.canonOrd.get(canonTarget) ? aliasHit : canonHit;
}

export function matchExactInList(entityType, list, rawName) {
  if (!Array.isArray(list) || !list.length || !rawName) return null;
  const normTarget = normalizeStr(rawName);
  if (!normTarget) return null;
  const type = entityType === 'clubs' ? 'clubs' : 'players';
  const isClub = type === 'clubs';
  if (typeof rawName !== 'string') {
    const matchFn = isClub ? isClubMatch : isPlayerMatch;
    return (
      list.find((it) => it && normalizeStr(defaultPrimaryLabel(it, isClub)) === normTarget) ||
      list.find((it) => it && matchFn(it, rawName)) ||
      null
    );
  }
  const cache = exactListCache[type];
  let idx = cache.get(list);
  if (!idx || idx.len !== list.length) {
    idx = addItemsToExactIndex(createExactIndex(isClub), list, isClub);
    cache.set(list, idx);
  }
  return lookupExactIndex(idx, isClub, rawName, normTarget);
}

// ────────────────────────────────────────────────────────
// 0.5. FootyCatalog — Prefix-sharded async catalog client
// ────────────────────────────────────────────────────────
export const FootyCatalog = (function () {
  const shardCache = { players: new Map(), clubs: new Map() };
  const inflight = { players: new Map(), clubs: new Map() };
  const seedCache = { players: null, clubs: null };
  const seedInflight = { players: null, clubs: null };
  const loadedItemsCache = { players: null, clubs: null };
  const loadedExactIndex = { players: null, clubs: null };
  const EMBEDDED_PLAYERS_MANIFEST = __FOOTY_PLAYERS_MANIFEST__;
  function createManifest(data) {
    const obj = data && typeof data === 'object' && !Array.isArray(data) ? data : null;
    if (!obj) return null;
    return {
      split2: new Set(Array.isArray(obj.split2) ? obj.split2 : []),
      split3: new Set(Array.isArray(obj.split3) ? obj.split3 : []),
    };
  }
  const embeddedPlayersManifest = createManifest(EMBEDDED_PLAYERS_MANIFEST);
  const manifestCache = {
    players: embeddedPlayersManifest,
    clubs: null,
  };
  const manifestInflight = { players: null, clubs: null };
  const EMPTY_MANIFEST = { split2: new Set(), split3: new Set() };
  const FOOTY_UI_SCRIPT_RE = /(?:^|\/)footy-ui(?:\.min)?\.js(?:\?|$)/;
  const FOOTY_UI_PATH_RE = /\/(?:footy-ui(?:\.min)?\.js|chunks\/[^/]+\.js)$/;
  const curScriptSrc = () => {
    const s = typeof document !== 'undefined' && document.currentScript?.src;
    return s && FOOTY_UI_SCRIPT_RE.test(s) ? s : '';
  };
  const initialScriptSrc = curScriptSrc();
  let resolvedConfig = null;

  function getConfig() {
    if (resolvedConfig) return resolvedConfig;
    let baseUrl = '../games/catalog';
    let version = '';
    try {
      let scriptSrc = initialScriptSrc || curScriptSrc();
      if (!scriptSrc && typeof document !== 'undefined' && document.scripts?.length) {
        for (let i = document.scripts.length - 1; i >= 0; i--) {
          const el = document.scripts[i];
          const src = el.getAttribute?.('src') || el.src || '';
          if (src && FOOTY_UI_SCRIPT_RE.test(src)) {
            scriptSrc = src;
            break;
          }
        }
      }
      if (!scriptSrc) {
        const metaUrl = runtimeState.entryScriptUrl || import.meta.url || '';
        if (metaUrl) scriptSrc = metaUrl;
      }
      if (scriptSrc) {
        const qIdx = scriptSrc.indexOf('?');
        if (qIdx !== -1) {
          const qs = scriptSrc.slice(qIdx + 1);
          const m = qs.match(/(?:^|&)v=([^&]+)/);
          if (m) version = decodeURIComponent(m[1]);
        }
        const cleanSrc = qIdx !== -1 ? scriptSrc.slice(0, qIdx) : scriptSrc;
        if (FOOTY_UI_PATH_RE.test(cleanSrc)) {
          baseUrl = cleanSrc.replace(FOOTY_UI_PATH_RE, '/catalog');
        }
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

    let prefix = p2;
    for (const [len, splitKey] of [
      [2, 'split2'],
      [3, 'split3'],
    ]) {
      const splitSet = manifest ? toPrefixSet(manifest[splitKey]) : null;
      if (!splitSet || !splitSet.has(prefix)) return prefix;
      if (tok.length === len) return tokIdx < rawWords.length - 1 ? `${prefix}_` : prefix;
      const ch = tok.charAt(len);
      prefix += /^[a-z]$/.test(ch) ? ch : '_';
    }
    return prefix;
  }

  function isSplitPrefix(entityType, query) {
    if (normType(entityType) !== 'players') return false;
    const m = manifestCache.players || embeddedPlayersManifest;
    const p = m && getShardPrefix(query, m);
    return Boolean(p && (m.split2.has(p) || m.split3.has(p)));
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

  const normType = (t) => (t === 'clubs' ? 'clubs' : 'players');
  const hasExplicitId = (v) => v != null && v !== '' && !Array.isArray(v);
  const failResult = () => ({ ok: false, notFound: false, items: [], cached: false });

  function unpackTuple(entityType, row) {
    if (!Array.isArray(row)) return row;
    const name = row[0] || '';
    if (entityType === 'clubs') {
      const explicit = row.length > 2 && hasExplicitId(row[2]);
      return {
        club_id: explicit && row[2] !== 'c' ? row[2] : makeCustomClubId(name),
        name,
        market_value: Number(row[1]) || 0,
        aliases: Array.isArray(row[2]) ? row[2] : Array.isArray(row[3]) ? row[3] : [],
      };
    }
    const explicit = row.length > 4 && hasExplicitId(row[4]);
    const nat = row[1] || '';
    const pos = row[2] || '';
    const obj = {
      player_id: explicit && row[4] !== 'p' ? row[4] : makeCustomPlayerId(name, nat, pos),
      Name: name,
      Nationality: nat,
      Position: pos,
      MarketValue: Number(row[3]) || 0,
    };
    const aliases = Array.isArray(row[4]) ? row[4] : Array.isArray(row[5]) ? row[5] : null;
    if (aliases?.length) obj.Aliases = aliases;
    const disambiguator =
      (typeof row[6] === 'string' && row[6]) ||
      (explicit && typeof row[5] === 'string' && row[5]) ||
      '';
    if (disambiguator) obj.Disambiguator = disambiguator;
    return obj;
  }

  const unpackList = (entityType, rows) =>
    Array.isArray(rows) ? rows.map((r) => unpackTuple(entityType, r)) : [];

  async function fetchJson(url) {
    const err = { ok: false, notFound: false, data: [] };
    if (typeof fetch !== 'function') return err;
    try {
      const res = await fetch(url);
      if (res.status === 404) return { ok: true, notFound: true, data: [] };
      return res.ok ? { ok: true, notFound: false, data: await res.json() } : err;
    } catch (_) {
      return err;
    }
  }

  const okResult = (items, cached, notFound = false) => ({ ok: true, notFound, items, cached });

  async function loadSeedResult(entityType) {
    const type = normType(entityType);
    if (seedCache[type] !== null) return okResult(seedCache[type], true);
    if (seedInflight[type]) return seedInflight[type];
    const p = fetchJson(buildUrl(type, '_seed')).then((res) => {
      seedInflight[type] = null;
      if (!res.ok) return failResult();
      const items = unpackList(type, res.data);
      seedCache[type] = items;
      loadedItemsCache[type] = null;
      if (shardCache[type].size === 0) {
        if (!loadedExactIndex[type]) loadedExactIndex[type] = createExactIndex(type === 'clubs');
        addItemsToExactIndex(loadedExactIndex[type], items, type === 'clubs');
      } else {
        loadedExactIndex[type] = null;
      }
      return okResult(items, false, Boolean(res.notFound));
    });
    seedInflight[type] = p;
    return p;
  }

  async function loadSeed(entityType) {
    return (await loadSeedResult(entityType)).items;
  }

  async function loadShardResult(entityType, prefix) {
    const type = normType(entityType);
    if (!prefix) return loadSeedResult(type);
    if (shardCache[type].has(prefix)) return okResult(shardCache[type].get(prefix), true);
    if (inflight[type].has(prefix)) return inflight[type].get(prefix);

    const p = fetchJson(buildUrl(type, prefix)).then((res) => {
      inflight[type].delete(prefix);
      if (!res.ok) return failResult();
      const items = unpackList(type, res.data);
      shardCache[type].set(prefix, items);
      loadedItemsCache[type] = null;
      if (!loadedExactIndex[type] && seedCache[type] === null && shardCache[type].size === 1) {
        loadedExactIndex[type] = createExactIndex(type === 'clubs');
      }
      if (loadedExactIndex[type]) {
        addItemsToExactIndex(loadedExactIndex[type], items, type === 'clubs');
      }
      return okResult(items, false, Boolean(res.notFound));
    });
    inflight[type].set(prefix, p);
    return p;
  }

  async function loadManifest(entityType) {
    const type = normType(entityType);
    if (type !== 'players') return { ok: true, manifest: EMPTY_MANIFEST, cached: true };
    if (manifestCache[type] !== null) {
      return { ok: true, manifest: manifestCache[type], cached: true };
    }
    if (manifestInflight[type]) return manifestInflight[type];

    const p = fetchJson(buildUrl(type, '_manifest')).then((res) => {
      manifestInflight[type] = null;
      if (!res.ok) return { ok: false, manifest: EMPTY_MANIFEST, cached: false };
      const manifest = createManifest(res.data) || { split2: new Set(), split3: new Set() };
      manifestCache[type] = manifest;
      return { ok: true, manifest, cached: false };
    });
    manifestInflight[type] = p;
    return p;
  }

  async function resolveShardPrefix(entityType, query) {
    const type = normType(entityType);
    const basePrefix = getShardPrefix(query, null);
    if (!basePrefix || type !== 'players') return { ok: true, prefix: basePrefix };
    const mRes = await loadManifest(type);
    if (!mRes.ok) return { ok: false, prefix: basePrefix };
    return { ok: true, prefix: getShardPrefix(query, mRes.manifest) };
  }

  async function loadQueryResult(entityType, query) {
    const type = normType(entityType);
    const resolved = await resolveShardPrefix(type, query);
    if (!resolved.ok) return failResult();
    return resolved.prefix ? loadShardResult(type, resolved.prefix) : loadSeedResult(type);
  }

  async function loadShard(entityType, prefix) {
    const res = await loadShardResult(entityType, prefix);
    return res.ok ? res.items : null;
  }

  function getCachedForQuery(entityType, query) {
    const type = normType(entityType);
    const prefix = getShardPrefix(query, manifestCache[type]);
    return prefix ? (shardCache[type].get(prefix) ?? null) : seedCache[type];
  }

  function getLoadedExactIndex(type) {
    if (loadedExactIndex[type]) return loadedExactIndex[type];
    const isClub = type === 'clubs';
    const idx = createExactIndex(isClub);
    if (Array.isArray(seedCache[type])) {
      addItemsToExactIndex(idx, seedCache[type], isClub);
    }
    shardCache[type].forEach((items) => {
      addItemsToExactIndex(idx, items, isClub);
    });
    loadedExactIndex[type] = idx;
    return idx;
  }

  function getLoadedItems(entityType) {
    const type = normType(entityType);
    if (loadedItemsCache[type] !== null) return loadedItemsCache[type];
    const combined = Array.isArray(seedCache[type]) ? [...seedCache[type]] : [];
    shardCache[type].forEach((items) => {
      for (let i = 0; i < items.length; i++) combined.push(items[i]);
    });
    loadedItemsCache[type] = combined;
    return combined;
  }

  function matchInList(entityType, list, rawName) {
    const type = normType(entityType);
    if (loadedItemsCache[type] && list === loadedItemsCache[type] && typeof rawName === 'string') {
      const normTarget = normalizeStr(rawName);
      return normTarget
        ? lookupExactIndex(getLoadedExactIndex(type), type === 'clubs', rawName, normTarget)
        : null;
    }
    return matchExactInList(type, list, rawName);
  }

  function findCached(entityType, rawName) {
    if (!rawName) return null;
    const normTarget = normalizeStr(rawName);
    if (!normTarget) return null;
    const type = normType(entityType);
    const prefix = getShardPrefix(rawName, manifestCache[type]);
    const shardHit =
      prefix && shardCache[type].has(prefix)
        ? matchExactInList(type, shardCache[type].get(prefix), rawName)
        : null;
    if (shardHit) return shardHit;
    const seedHit = Array.isArray(seedCache[type])
      ? matchExactInList(type, seedCache[type], rawName)
      : null;
    if (seedHit) return seedHit;
    if (typeof rawName !== 'string') return matchExactInList(type, getLoadedItems(type), rawName);
    return lookupExactIndex(getLoadedExactIndex(type), type === 'clubs', rawName, normTarget);
  }

  async function resolveMatch(entityType, rawQuery, localItems) {
    const type = normType(entityType);
    const q = String(rawQuery || '').trim();
    if (!q) return null;
    const hit = matchInList(type, localItems, q) || findCached(type, q);
    if (hit) return hit;
    const res = await loadQueryResult(type, q);
    return res?.ok && res.items?.length ? matchInList(type, res.items, q) : null;
  }

  function configure(opts) {
    const cur = getConfig();
    resolvedConfig = {
      baseUrl: opts?.baseUrl || cur.baseUrl,
      version: typeof opts?.version === 'string' ? opts.version : cur.version,
    };
  }

  function clearCache() {
    for (const k of ['players', 'clubs']) {
      shardCache[k].clear();
      inflight[k].clear();
      seedCache[k] = seedInflight[k] = manifestCache[k] = manifestInflight[k] = null;
      loadedItemsCache[k] = null;
      loadedExactIndex[k] = null;
    }
  }

  return {
    getShardPrefix,
    isSplitPrefix,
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

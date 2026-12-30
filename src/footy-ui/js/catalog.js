// On-demand sharded player & club catalog loader
import {
  normalizeStr,
  canonicalizeCountry,
  canonicalClub,
  isClubMatch,
  isPlayerMatch,
} from './normalization.js';
import { runtimeState } from './state.js';

const isCatArr = Array.isArray;
const normType = (t) => (t === 'clubs' ? 'clubs' : 'players');
const exactListCache = { players: new WeakMap(), clubs: new WeakMap() };
const putFirst = (m, k, v) => k && !m.has(k) && m.set(k, v);

const baseItemLabel = (item, isClub, includeClubName) =>
  item && typeof item === 'object'
    ? (isClub
        ? item.name || item.Name || (includeClubName && item.club_name)
        : item.Name || item.name || item.player_name) || ''
    : String(item || '');

function buildExactIndex(items, isClub, labelFn) {
  const idx = { n: 0, p: new Map(), a: new Map(), c: isClub ? new Map() : null };
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const ord = idx.n++;
    if (!item) continue;
    putFirst(
      idx.p,
      normalizeStr(labelFn ? labelFn(item) : baseItemLabel(item, isClub, true)),
      item
    );
    const strG = baseItemLabel(item, isClub, false);
    if (!strG) continue;
    const val = isClub ? [item, ord] : item;
    const aliases = typeof item === 'object' && (item.Aliases || item.aliases);
    for (let j = -1, len = isCatArr(aliases) ? aliases.length : 0; j < len; j++) {
      const s = j < 0 ? strG : aliases[j];
      const nk = normalizeStr(s);
      if (!nk) continue;
      putFirst(idx.a, nk, val);
      if (isClub) putFirst(idx.c, canonicalClub(s), val);
    }
  }
  return idx;
}

export function matchExactInList(entityType, list, rawName, labelFn, cacheMap) {
  if (!isCatArr(list) || !list.length || !rawName) return null;
  const normTarget = normalizeStr(rawName);
  if (!normTarget) return null;
  const type = normType(entityType);
  const isClub = type === 'clubs';
  if (typeof rawName !== 'string') {
    const matchFn = isClub ? isClubMatch : isPlayerMatch;
    const lbl = labelFn || ((it) => baseItemLabel(it, isClub, true));
    return (
      list.find((it) => it && normalizeStr(lbl(it)) === normTarget) ||
      list.find((it) => it && matchFn(it, rawName)) ||
      null
    );
  }
  const cache = cacheMap || exactListCache[type];
  let idx = cache.get(list);
  if (!idx || idx.n !== list.length) {
    idx = buildExactIndex(list, isClub, labelFn);
    cache.set(list, idx);
  }
  const p = idx.p.get(normTarget);
  if (p) return p;
  const a = idx.a.get(normTarget);
  if (!isClub) return a || null;
  const c = idx.c.get(canonicalClub(rawName));
  return !a ? (c ? c[0] : null) : !c || a[1] <= c[1] ? a[0] : c[0];
}

// ────────────────────────────────────────────────────────
// 0.5. FootyCatalog — Prefix-sharded async catalog client
// ────────────────────────────────────────────────────────
export const FootyCatalog = (function () {
  const mkPair = (f) => ({ players: f(), clubs: f() });
  const shardCache = mkPair(() => new Map());
  const inflight = mkPair(() => new Map());
  const seedCache = mkPair(() => null);
  const seedInflight = mkPair(() => null);
  const loadedItemsCache = mkPair(() => null);
  function createManifest(data) {
    return data && typeof data === 'object' && !isCatArr(data)
      ? {
          split2: new Set(isCatArr(data.split2) ? data.split2 : []),
          split3: new Set(isCatArr(data.split3) ? data.split3 : []),
        }
      : null;
  }
  const embeddedPlayersManifest = createManifest(__FOOTY_PLAYERS_MANIFEST__);
  const manifestCache = { players: embeddedPlayersManifest, clubs: null };
  const manifestInflight = mkPair(() => null);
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
      const scripts = !scriptSrc && typeof document !== 'undefined' && document.scripts;
      for (let i = scripts ? scripts.length - 1 : -1; i >= 0; i--) {
        const src = scripts[i].getAttribute?.('src') || scripts[i].src || '';
        if (src && FOOTY_UI_SCRIPT_RE.test(src)) {
          scriptSrc = src;
          break;
        }
      }
      scriptSrc ||= runtimeState.entryScriptUrl || import.meta.url || '';
      if (scriptSrc) {
        const [cleanSrc, qs = ''] = scriptSrc.split('?');
        const m = qs.match(/(?:^|&)v=([^&]+)/);
        if (m) version = decodeURIComponent(m[1]);
        if (FOOTY_UI_PATH_RE.test(cleanSrc)) {
          baseUrl = cleanSrc.replace(FOOTY_UI_PATH_RE, '/catalog');
        }
      }
    } catch (_) {}
    return (resolvedConfig = { baseUrl, version });
  }

  function buildUrl(entityType, fileName) {
    const { baseUrl, version } = getConfig();
    return `${baseUrl}/${entityType}/${fileName}.json${version ? `?v=${encodeURIComponent(version)}` : ''}`;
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
    if (!tok) {
      const collapsed = norm.replace(/[^a-z0-9]/g, '');
      if (collapsed.length < 2) return null;
      tok = collapsed;
      tokIdx = rawWords.length - 1;
    }
    let prefix = tok.slice(0, 2);
    if (!/^[a-z]{2}$/.test(prefix)) return '_other';

    for (const [len, splitKey] of [
      [2, 'split2'],
      [3, 'split3'],
    ]) {
      const raw = manifest?.[splitKey];
      const splitSet = raw instanceof Set ? raw : isCatArr(raw) ? new Set(raw) : null;
      if (!splitSet?.has(prefix)) return prefix;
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
    return !!(p && (m.split2.has(p) || m.split3.has(p)));
  }

  const makeEntitySlug = (text) =>
    normalizeStr(text)
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'unknown';

  function makeCustomPlayerId(name, nat, pos) {
    const parts = [makeEntitySlug(name)];
    for (const s of [
      nat && makeEntitySlug(canonicalizeCountry(nat)),
      pos && String(pos).toLowerCase() !== 'player' && makeEntitySlug(pos),
    ]) {
      if (s && s !== 'unknown') parts.push(s);
    }
    return 'custom:player:' + parts.join('-');
  }

  const hasExplicitId = (v) => v != null && v !== '' && !isCatArr(v);
  const failResult = () => ({ ok: false, notFound: false, items: [], cached: false });
  const okResult = (items, cached, notFound = false) => ({ ok: true, notFound, items, cached });

  function unpackTuple(entityType, row) {
    if (!isCatArr(row)) return row;
    const name = row[0] || '';
    if (entityType === 'clubs') {
      const explicit = row.length > 2 && hasExplicitId(row[2]);
      return {
        club_id: explicit && row[2] !== 'c' ? row[2] : 'custom:club:' + makeEntitySlug(name),
        name,
        market_value: Number(row[1]) || 0,
        aliases: isCatArr(row[2]) ? row[2] : isCatArr(row[3]) ? row[3] : [],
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
    const aliases = isCatArr(row[4]) ? row[4] : isCatArr(row[5]) ? row[5] : null;
    if (aliases?.length) obj.Aliases = aliases;
    const disambiguator =
      (typeof row[6] === 'string' && row[6]) ||
      (explicit && typeof row[5] === 'string' && row[5]) ||
      '';
    if (disambiguator) obj.Disambiguator = disambiguator;
    return obj;
  }

  const unpackList = (entityType, rows) =>
    isCatArr(rows) ? rows.map((r) => unpackTuple(entityType, r)) : [];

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

  const finishLoad = (type, res, save) => {
    if (!res.ok) return failResult();
    const items = unpackList(type, res.data);
    save(items);
    loadedItemsCache[type] = null;
    return okResult(items, false, !!res.notFound);
  };

  async function loadSeedResult(entityType) {
    const type = normType(entityType);
    if (seedCache[type] !== null) return okResult(seedCache[type], true);
    return (
      seedInflight[type] ||
      (seedInflight[type] = fetchJson(buildUrl(type, '_seed')).then((res) => {
        seedInflight[type] = null;
        return finishLoad(type, res, (items) => (seedCache[type] = items));
      }))
    );
  }

  const loadSeed = (entityType) => loadSeedResult(entityType).then((r) => r.items);

  async function loadShardResult(entityType, prefix) {
    const type = normType(entityType);
    if (!prefix) return loadSeedResult(type);
    if (shardCache[type].has(prefix)) return okResult(shardCache[type].get(prefix), true);
    if (inflight[type].has(prefix)) return inflight[type].get(prefix);

    const p = fetchJson(buildUrl(type, prefix)).then((res) => {
      inflight[type].delete(prefix);
      return finishLoad(type, res, (items) => shardCache[type].set(prefix, items));
    });
    inflight[type].set(prefix, p);
    return p;
  }

  const mRes = (manifest, cached, ok = true) => ({ ok, manifest, cached });

  async function loadManifest(entityType) {
    const type = normType(entityType);
    if (type !== 'players') return mRes(EMPTY_MANIFEST, true);
    if (manifestCache[type] !== null) return mRes(manifestCache[type], true);
    return (
      manifestInflight[type] ||
      (manifestInflight[type] = fetchJson(buildUrl(type, '_manifest')).then((res) => {
        manifestInflight[type] = null;
        if (!res.ok) return mRes(EMPTY_MANIFEST, false, false);
        return mRes((manifestCache[type] = createManifest(res.data) || EMPTY_MANIFEST), false);
      }))
    );
  }

  async function resolveShardPrefix(entityType, query) {
    const type = normType(entityType);
    const prefix = getShardPrefix(query, null);
    if (!prefix || type !== 'players') return { ok: true, prefix };
    const m = await loadManifest(type);
    return { ok: m.ok, prefix: m.ok ? getShardPrefix(query, m.manifest) : prefix };
  }

  async function loadQueryResult(entityType, query) {
    const type = normType(entityType);
    const resolved = await resolveShardPrefix(type, query);
    return resolved.ok ? loadShardResult(type, resolved.prefix) : failResult();
  }

  const loadShard = (entityType, prefix) =>
    loadShardResult(entityType, prefix).then((r) => (r.ok ? r.items : null));

  function getCachedForQuery(entityType, query) {
    const type = normType(entityType);
    const prefix = getShardPrefix(query, manifestCache[type]);
    return prefix ? (shardCache[type].get(prefix) ?? null) : seedCache[type];
  }

  function getLoadedItems(entityType) {
    const type = normType(entityType);
    if (loadedItemsCache[type] !== null) return loadedItemsCache[type];
    const combined = isCatArr(seedCache[type]) ? [...seedCache[type]] : [];
    shardCache[type].forEach((items) => {
      for (const it of items) combined.push(it);
    });
    return (loadedItemsCache[type] = combined);
  }

  function findCached(entityType, rawName) {
    if (!rawName) return null;
    const type = normType(entityType);
    const prefix = getShardPrefix(rawName, manifestCache[type]);
    const shard = prefix && shardCache[type].get(prefix);
    return (
      (shard && matchExactInList(type, shard, rawName)) ||
      (seedCache[type] && matchExactInList(type, seedCache[type], rawName)) ||
      matchExactInList(type, getLoadedItems(type), rawName)
    );
  }

  async function resolveMatch(entityType, rawQuery, localItems) {
    const type = normType(entityType);
    const q = String(rawQuery || '').trim();
    if (!q) return null;
    const hit = matchExactInList(type, localItems, q) || findCached(type, q);
    if (hit) return hit;
    const res = await loadQueryResult(type, q);
    if (res?.ok) return res.items?.length ? matchExactInList(type, res.items, q) : null;
    await loadSeedResult(type);
    return findCached(type, q);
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
      loadedItemsCache[k] =
        seedCache[k] =
        seedInflight[k] =
        manifestCache[k] =
        manifestInflight[k] =
          null;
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

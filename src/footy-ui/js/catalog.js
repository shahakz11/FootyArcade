// On-demand sharded player & club catalog loader
import { normalizeStr, canonicalizeCountry, isClubMatch, isPlayerMatch } from './normalization.js';
import { runtimeState } from './state.js';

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
  const embeddedPlayersManifest = createManifest(EMBEDDED_PLAYERS_MANIFEST);
  const manifestCache = {
    players: embeddedPlayersManifest,
    clubs: null,
  };
  const manifestInflight = { players: null, clubs: null };
  const EMPTY_MANIFEST = { split2: new Set(), split3: new Set() };
  const FOOTY_UI_SCRIPT_RE = /(?:^|\/)footy-ui(?:\.min)?\.js(?:\?|$)/;
  const FOOTY_UI_PATH_RE = /\/(?:footy-ui(?:\.min)?\.js|chunks\/[^/]+\.js)$/;
  const initialScriptSrc =
    typeof document !== 'undefined' &&
    document.currentScript &&
    document.currentScript.src &&
    FOOTY_UI_SCRIPT_RE.test(document.currentScript.src)
      ? document.currentScript.src
      : '';
  let resolvedConfig = null;

  function getConfig() {
    if (resolvedConfig) return resolvedConfig;
    let baseUrl = '../games/catalog';
    let version = '';
    try {
      let scriptSrc = initialScriptSrc;
      if (!scriptSrc && typeof document !== 'undefined') {
        const curSrc =
          document.currentScript && document.currentScript.src ? document.currentScript.src : '';
        if (curSrc && FOOTY_UI_SCRIPT_RE.test(curSrc)) {
          scriptSrc = curSrc;
        } else if (document.scripts && document.scripts.length) {
          for (let i = document.scripts.length - 1; i >= 0; i--) {
            const src = document.scripts[i].getAttribute
              ? document.scripts[i].getAttribute('src') || document.scripts[i].src || ''
              : document.scripts[i].src || '';
            if (src && FOOTY_UI_SCRIPT_RE.test(src)) {
              scriptSrc = src;
              break;
            }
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
    if (typeof fetch !== 'function') return { ok: false, notFound: false, data: [] };
    try {
      const res = await fetch(url);
      if (res.status === 404) return { ok: true, notFound: true, data: [] };
      if (!res.ok) return { ok: false, notFound: false, data: [] };
      return { ok: true, notFound: false, data: await res.json() };
    } catch (e) {
      return { ok: false, notFound: false, data: [] };
    }
  }

  async function loadSeedResult(entityType) {
    const type = normType(entityType);
    if (seedCache[type] !== null) {
      return { ok: true, notFound: false, items: seedCache[type], cached: true };
    }
    if (seedInflight[type]) return seedInflight[type];
    const p = fetchJson(buildUrl(type, '_seed')).then((res) => {
      seedInflight[type] = null;
      if (!res.ok) return failResult();
      const items = unpackList(type, res.data);
      seedCache[type] = items;
      return { ok: true, notFound: Boolean(res.notFound), items, cached: false };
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
    if (shardCache[type].has(prefix)) {
      return { ok: true, notFound: false, items: shardCache[type].get(prefix), cached: true };
    }
    if (inflight[type].has(prefix)) return inflight[type].get(prefix);

    const p = fetchJson(buildUrl(type, prefix)).then((res) => {
      inflight[type].delete(prefix);
      if (!res.ok) return failResult();
      const items = unpackList(type, res.data);
      shardCache[type].set(prefix, items);
      return { ok: true, notFound: Boolean(res.notFound), items, cached: false };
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

  function getLoadedItems(entityType) {
    const type = normType(entityType);
    const combined = Array.isArray(seedCache[type]) ? [...seedCache[type]] : [];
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
    return (
      list.find(
        (it) =>
          it &&
          normalizeStr(typeof it === 'object' ? it.Name || it.name || '' : String(it)) ===
            normTarget
      ) ||
      list.find((it) => it && matchFn(it, rawName)) ||
      null
    );
  }

  function findCached(entityType, rawName) {
    const type = normType(entityType);
    const prefix = getShardPrefix(rawName, manifestCache[type]);
    return (
      (prefix &&
        shardCache[type].has(prefix) &&
        matchInList(type, shardCache[type].get(prefix), rawName)) ||
      (Array.isArray(seedCache[type]) && matchInList(type, seedCache[type], rawName)) ||
      matchInList(type, getLoadedItems(type), rawName)
    );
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

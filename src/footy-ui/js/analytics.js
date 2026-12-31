// Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher
import {
  $id,
  FEEDBACK_WEBHOOK_URL,
  getDisplayMode,
  getLocale,
  getLocalePrefix,
  getSupportedLocales,
  stripLocalePrefix,
} from './core.js';
import { runtimeState, getBootBit, setBootIsBackInTime } from './state.js';
import { GAMES_REGISTRY, resolveIsBackInTime } from './registry.js';
import { FootyConsent } from './consent.js';

export const csv = (s) => s.split(',');
const kv = (s) => Object.fromEntries(csv(s).map((p) => p.split(':')));
export const isAnalyticsFn = (v) => typeof v === 'function';
export const isAStr = (v) => typeof v === 'string';
export const isAObj = (v) => !!v && typeof v === 'object';
export const attr = (el, n) => el?.getAttribute?.(n) ?? null;
export const stripQH = (s) => s.split(/[?#]/)[0];
const toSnake = (s) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
export const safeTry = (fn, fb) => {
  try {
    return fn();
  } catch (_) {
    return fb;
  }
};
const ATTRIBUTION_STORAGE_KEYS = csv('url_source,utm_medium,utm_campaign,utm_content,utm_term').map(
  (k) => `fa_${k}`
);
const ATTRIBUTION_EXPIRY_KEY = 'fa_attr_expires_at';
const ATTRIBUTION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export const W = () => (typeof window < 'u' ? window : null);
export const D = () => (typeof document < 'u' ? document : null);
const SS = () => (typeof sessionStorage < 'u' ? sessionStorage : null);
const LS = () => (typeof localStorage < 'u' ? localStorage : null);

const getConsent = () => FootyConsent.getConsent();
const parseJson = (s, fb = null) => (s ? safeTry(() => JSON.parse(s), fb) : fb);
const withSession = (fn, fb = '') => safeTry(() => (SS() ? fn(SS()) : fb), fb);
const withLocal = (fn, fb = '') => safeTry(() => (LS() ? fn(LS()) : fb), fb);
const getSess = (key) => withSession((s) => s.getItem(key) || '');
const setSess = (key, value) =>
  withSession((s) => (value ? s.setItem(key, value) : s.removeItem(key)));
const clearLocalAttr = () =>
  withLocal((s) => {
    ATTRIBUTION_STORAGE_KEYS.forEach((key) => s.removeItem(key));
    s.removeItem(ATTRIBUTION_EXPIRY_KEY);
  });
export const clearAttributionStorage = () => {
  withSession((s) => ATTRIBUTION_STORAGE_KEYS.forEach((key) => s.removeItem(key)));
  clearLocalAttr();
};
const readLocalAttr = () =>
  getConsent() !== 'granted'
    ? null
    : withLocal((s) => {
        const exp = Number(s.getItem(ATTRIBUTION_EXPIRY_KEY) || 0);
        if (!Number.isFinite(exp) || Date.now() > exp) {
          if (exp || ATTRIBUTION_STORAGE_KEYS.some((k) => s.getItem(k))) clearLocalAttr();
          return null;
        }
        const urlSource = s.getItem('fa_url_source') || '';
        return urlSource
          ? {
              urlSource,
              utmMedium: s.getItem('fa_utm_medium') || '',
              utmCampaign: s.getItem('fa_utm_campaign') || '',
              utmContent: s.getItem('fa_utm_content') || '',
              utmTerm: s.getItem('fa_utm_term') || '',
            }
          : null;
      }, null);
const writeLocalAttr = (ctx, refreshExpiry) => {
  if (getConsent() !== 'granted' || !ctx.urlSource) return;
  withLocal((s) => {
    const vals = [ctx.urlSource, ctx.utmMedium, ctx.utmCampaign, ctx.utmContent, ctx.utmTerm];
    ATTRIBUTION_STORAGE_KEYS.forEach((key, idx) =>
      vals[idx] ? s.setItem(key, vals[idx]) : s.removeItem(key)
    );
    const curExp = Number(s.getItem(ATTRIBUTION_EXPIRY_KEY) || 0);
    if (refreshExpiry || !Number.isFinite(curExp) || curExp <= Date.now()) {
      s.setItem(ATTRIBUTION_EXPIRY_KEY, String(Date.now() + ATTRIBUTION_TTL_MS));
    }
  });
};

const PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;

function resolveReferrerSource() {
  const ref = trimLow(D()?.referrer),
    win = W();
  if (!ref) return '';
  const currentHost = trimLow(win?.location?.hostname),
    refHost = safeTry(() => trimLow(new URL(ref).hostname), '');
  if (
    refHost
      ? refHost === currentHost || PROD_HOST_RE.test(refHost)
      : currentHost && ref.startsWith(win.location.origin)
  )
    return '';

  for (const entry of 'google:~.|instagram:$,instagr.am|tiktok:$|youtube:$,youtu.be|twitter:$,t.co,x.com|facebook:$,fb.com,fb.me|threads:~.net|whatsapp:~,wa.me|reddit:$,redd.it|linkedin:$,lnkd.in|telegram:~.org,t.me|discord:$,discord.gg|bing:$|yahoo:~.co|duckduckgo:$|pinterest:$,pin.it'.split(
    '|'
  )) {
    const [src, pats] = entry.split(':');
    if (
      csv(pats).some(
        (p) => (
          (p = p === '$' ? `${src}.com` : p.replace('~', src)),
          refHost.includes(p) || ref.includes(p)
        )
      )
    )
      return src;
  }

  return refHost.replace(/^www\./, '');
}

const emptyAttr = () => kv('urlSource:,utmMedium:,utmCampaign:,utmContent:,utmTerm:');

const readRawParam = (key, hashFirst, loc = W()?.location) =>
  safeTry(() => {
    if (!loc) return null;
    const g = (s) => new URLSearchParams(s).get(key),
      h = (loc.hash || '').replace(/^#/, '');
    return hashFirst ? (g(h) ?? g(loc.search)) : (g(loc.search) ?? g(h));
  }, null);

export const readRawChallengeParam = (loc) => readRawParam('c', true, loc);

export const readRawOpenChallengeParam = (loc) => readRawParam('oc', false, loc);

const CLICK_ID_MAP = kv(
  'gclid:google_ads,fbclid:facebook,ttclid:tiktok,twclid:twitter,msclkid:bing'
);

/**
 * Captures and returns non-identifying landing campaign attribution
 * (urlSource, utmMedium, utmCampaign, utmContent, utmTerm) in tab-scoped sessionStorage,
 * and persists it for 7 days in localStorage when consent is explicitly granted.
 * Never writes storage when consent is explicitly denied; never writes localStorage unless granted.
 */
function getAttributionContext() {
  const loc = W()?.location;
  if (!loc || getConsent() === 'denied') return emptyAttr();
  return safeTry(() => {
    const params = new URLSearchParams(loc.search);
    const g = (k) => params.get(k);
    let explicitUrlSource =
      trimLow(g('utm_source') || g('ref') || g('source') || g('referrer')) ||
      CLICK_ID_MAP[Object.keys(CLICK_ID_MAP).find(g)] ||
      '';

    const prevStoredSource = getSess('fa_url_source');
    const localAttr = !explicitUrlSource && !prevStoredSource ? readLocalAttr() : null;
    const usedLocalFallback = Boolean(localAttr);
    let urlSource =
      explicitUrlSource || prevStoredSource || localAttr?.urlSource || resolveReferrerSource();
    let isChallengeFallback = false;
    if (!urlSource) {
      const rawC = readRawChallengeParam();
      const rawOc = !rawC && readRawOpenChallengeParam();
      const rawLeague = !rawC && !rawOc && (readRawParam('league', false, loc) || '').trim();
      urlSource =
        rawC && rawC.length % 4 !== 1 && /^[\w-]{1,200}$/.test(rawC)
          ? 'challenge_link'
          : rawOc && /^[\w-]{6,24}$/.test(rawOc.trim())
            ? 'open_challenge_link'
            : rawLeague && /^[a-z0-9]{6}$/i.test(rawLeague) && !normalizeLeagueId(rawLeague)
              ? 'private_league_invite'
              : '';
      isChallengeFallback = !!urlSource;
    }
    if (urlSource) setSess('fa_url_source', urlSource);

    const sourceChanged =
      explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource;
    const hasExplicitUtm = Boolean(
      explicitUrlSource || g('utm_medium') || g('utm_campaign') || g('utm_content') || g('utm_term')
    );
    const syncUtm = (k, raw = g(`utm_${k}`), localFallback = '') => {
      const val = trimLow(raw);
      const sk = `fa_utm_${k}`;
      if (val || sourceChanged) return (setSess(sk, val), val);
      const sessVal = getSess(sk);
      if (sessVal) return sessVal;
      if (localFallback) return (setSess(sk, localFallback), localFallback);
      return '';
    };

    const resolvedMedium =
      g('utm_medium') ||
      (isChallengeFallback && !getSess('fa_utm_medium') && !localAttr?.utmMedium
        ? 'social_share'
        : '');

    const ctx = {
      urlSource,
      utmMedium: syncUtm('medium', resolvedMedium, localAttr?.utmMedium),
      utmCampaign: syncUtm('campaign', g('utm_campaign'), localAttr?.utmCampaign),
      utmContent: syncUtm('content', g('utm_content'), localAttr?.utmContent),
      utmTerm: syncUtm('term', g('utm_term'), localAttr?.utmTerm),
    };
    if (urlSource) writeLocalAttr(ctx, !usedLocalFallback && (hasExplicitUtm || !prevStoredSource));
    return ctx;
  }, emptyAttr());
}

export const captureLandingAttribution = getAttributionContext;
export const getUrlSource = () => getAttributionContext().urlSource;

// ── Visitor & Session Identification ─────────────────────
function getOrCreateStorageId(storage, key, prefix) {
  if (getConsent() !== 'granted') return null;
  let id = safeTry(() => storage?.getItem(key));
  if (!id) {
    id =
      (typeof crypto < 'u' && crypto.randomUUID?.()) ||
      prefix + Math.random().toString(36).slice(2, 11) + Date.now().toString(36);
    safeTry(() => storage?.setItem(key, id));
  }
  return id;
}

export const getVisitorId = () => getOrCreateStorageId(LS(), 'footy_visitor_id', 'v_');

export const getSessionId = () => getOrCreateStorageId(SS(), 'footy_session_id', 's_');

// ── Feedback System ──────────────────────────────────────
export const ROUTE_PREFIXES = csv('guides,play,leagues,answers,clubs,nations,awards,trivia');
const LOCALE_ROUTE_MAP = kv(
  'guias:0,jugar:1,jogar:1,ligas:2,respuestas:3,respostas:3,clubes:4,selecciones:5,selecoes:5,premios:6'
);
const SIMPLE_STANDALONE_ROUTES = new Set(csv('contact,about,privacy,terms,marketing,404'));

export function classifyNonGameRoute(pathname) {
  const s = isAStr(pathname)
    ? stripLocalePrefix(`/${trimLow(pathname)}`.replace(/\/{2,}/g, '/'))
    : '';
  if (!s || s === '/' || s === '/index.html') return 'lobby';
  const seg = s.split('/')[1] || '';
  const mapped = ROUTE_PREFIXES[LOCALE_ROUTE_MAP[seg]] || seg;
  if (ROUTE_PREFIXES.includes(mapped)) return mapped;
  const key = s.replace(/^\/|\/+$|\.html$/g, '');
  return key === 'report-bug' ? 'report_bug' : SIMPLE_STANDALONE_ROUTES.has(key) ? key : 'lobby';
}

export const getPathname = () => {
  const p = W()?.location?.pathname;
  return isAStr(p) ? p : '';
};

const ARCHIVE_DATE_RE = /(?:^|\/)(?:resp(?:ue|o)stas|answers)\/(\d{4}-\d{2}-\d{2})(?:\/|$|[?#])/i;
export const pathSeg2 = (p) => {
  const s = stripLocalePrefix(trimLow(p)).split('/')[2] || '';
  return /^[a-z0-9-]+$/.test(s) && s !== 'index' ? s : '';
};
export const resolveArchiveDateSlug = (p) => trimLow(p).match(ARCHIVE_DATE_RE)?.[1] || '';

export const trimLow = (v) => `${v || ''}`.trim().toLowerCase();

const LEAGUE_SLUGS = new Set(
  csv(
    'premier-league,la-liga,champions-league,europa-league,serie-a,bundesliga,ligue-1,world-cup,brasileirao,copa-libertadores'
  )
);
export const LEAGUE_PATH_RE =
  /(?:^|\/)(?:ligas|leagues)\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?(?:\/(?:index\.html)?)?$/i;
export const ES_SLUGS = kv(
  'mundial:world-cup,copa-do-mundo:world-cup,juegos-wordle-futbol:football-wordle-games,como-jugar:how-to-play,alemania:germany,belgica:belgium,brasil:brazil,croacia:croatia,espana:spain,estados-unidos:usa,francia:france,inglaterra:england,italia:italy,marruecos:morocco,paises-bajos:netherlands'
);

export const dataAttr = (el, k) =>
  trimLow(
    attr(el, `data-${k}`) || el?.dataset?.[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
  );
export const isKnownGameId = (id) => !!(id && GAMES_REGISTRY.some((g) => g.id === id));

export function normalizeLeagueId(raw) {
  const s = trimLow(raw);
  const mapped = ES_SLUGS[s] || s;
  return LEAGUE_SLUGS.has(mapped) ? mapped : '';
}

function sanitizeAnalyticsUrl(rawUrl) {
  if (!isAStr(rawUrl) || !rawUrl) return '';
  return safeTry(() => {
    const u = new URL(rawUrl, 'https://a');
    u.pathname = u.pathname.replace(/\/index\.html$/i, '/');
    const scrub = (q, h) => {
      if (!q.includes('=')) return q;
      const sp = new URLSearchParams(q);
      if (h && sp.has('c')) return '';
      for (const [k, v] of [...sp]) {
        const kl = trimLow(k);
        if (kl === 'c' || kl in CLICK_ID_MAP || (kl === 'league' && !normalizeLeagueId(v))) {
          sp.delete(k, v);
        }
      }
      return `${sp}`;
    };
    if (u.search) u.search = scrub(u.search.slice(1));
    if (u.hash) u.hash = scrub(u.hash.slice(1), 1);
    return rawUrl[0] === '/' && rawUrl[1] !== '/' ? u.pathname + u.search + u.hash : `${u}`;
  }, rawUrl);
}

export function getActiveGameMetadata() {
  const path = getPathname();
  const win = W();
  const gameIdMatch = path.match(/\/games\/([\w-]+?)(?:_(?:d|p)\d+)?\.html/);
  const locale = trimLow(path).match(/^\/([a-z]{2})(?:\/|$)/)?.[1] || 'en';

  let gameId = gameIdMatch ? gameIdMatch[1] : '';
  let leagueId = '';
  let parsedLeague = null;
  if (gameIdMatch && !/_(?:p|d)\d+\.html$/i.test(path)) {
    const search = win?.location?.search || '';
    if (isAStr(search) && search.includes('league=')) {
      const sp = safeTry(() => new URLSearchParams(search));
      leagueId = normalizeLeagueId(sp?.get('league'));
      if (leagueId) {
        const lm = win.FootyLeagueMode;
        if (lm?.parseLeagueParams) {
          if (!(parsedLeague = lm.parseLeagueParams(search, path, gameId))) leagueId = '';
        } else if (win.FootyUI?.hasPendingLeagueParam?.(search, path, gameId) === false) {
          leagueId = '';
        }
        if (leagueId && !parsedLeague && sp) {
          parsedLeague = { replay: /^(?:1|true)$/.test(trimLow(sp.get('replay'))) };
        }
      }
    }
  } else if (!gameIdMatch) {
    const body = D()?.body || null;
    const bodyMode = dataAttr(body, 'league-mode');
    const bodySlug = normalizeLeagueId(dataAttr(body, 'league-slug'));
    gameId = bodySlug && isKnownGameId(bodyMode) ? bodyMode : classifyNonGameRoute(path);
    leagueId = bodySlug || normalizeLeagueId(stripQH(path).match(LEAGUE_PATH_RE)?.[1]);
  }

  const permNum = +(path.match(/_p(\d+)\.html$/)?.[1] || 0);
  let puzzleNum = +(($id('puzzle-badge')?.textContent || '').match(/#(\d+)/)?.[1] || permNum || 0);
  let puzzleId = 0;
  if (win) {
    puzzleNum = win.PUZZLE_NUMBER ?? (typeof PUZZLE_NUMBER < 'u' ? PUZZLE_NUMBER : puzzleNum);
    puzzleId = win.PUZZLE_ID ?? (typeof PUZZLE_ID < 'u' ? PUZZLE_ID : puzzleId);
  }
  if (permNum > 0 && +puzzleNum !== permNum) {
    puzzleNum = permNum;
    puzzleId = permNum;
  }
  puzzleId ||= puzzleNum;
  const al = win?.FootyLeagueMode?.active;
  const hasAl = !!(al?.slug && (!al.gameId || al.gameId === gameId));
  const isBackInTime =
    getBootBit(path) ?? setBootIsBackInTime(resolveIsBackInTime(path, gameId, puzzleNum), path);
  return {
    gameId,
    isBackInTime,
    locale,
    puzzleNum,
    puzzleId,
    league_id: leagueId,
    leagueSlug: hasAl ? trimLow(al.slug) : '',
    is_replay: hasAl ? !!al.isReplay : !!parsedLeague?.replay,
  };
}

export const getActiveLocale = (params = {}) =>
  (isAStr(params?.locale) && trimLow(params.locale)) || getLocale();

const GAME_START_TRIGGER_EVENTS = new Set([
  'guess',
  'hint',
  'skip',
  'give_up',
  'extra_life',
  'game_end',
]);

export const isPassAndPlayActive = () =>
  safeTry(() => !!W()?.FootyPassAndPlay?.isActive?.(), false);
const NAVIGATION_EVENTS = new Set(
  csv(
    'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,league_daily_cta_click,archive_replay_click,daily_return_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click,pass_and_play_switch_game,daily_leaderboard_cta_click,daily_reminder_push_click,streak_repair_cta_click'
  )
);
const PRE_CONSENT_QUEUE_MAX = 20;
const PRE_CONSENT_QUEUE_KEY = 'fa_pre_consent_queue';
const OFFLINE_Q_KEY = 'playmaker_offline_telemetry_queue';
const OFFLINE_Q_LOCK_KEY = 'playmaker_offline_telemetry_replay_lock';
const OFFLINE_Q_LOCK_TTL_MS = 15000;
const OFFLINE_Q_MAX = 100;
const n0 = (v) => (typeof v === 'number' ? v : 0);
const isOffLine = () => typeof navigator < 'u' && navigator?.onLine === false;
const isEv = (it) => isAStr(it?.eventName) && it.eventName;
const ls = (m, ...a) => safeTry(() => LS()?.[m](...a), null);
const rmOfflineQ = () => ls('removeItem', OFFLINE_Q_KEY);
const getOfflineQRaw = () => ls('getItem', OFFLINE_Q_KEY);
const writeOfflineQ = (q) => ls('setItem', OFFLINE_Q_KEY, JSON.stringify(q.slice(-OFFLINE_Q_MAX)));
const isValidOfflineEv = (it, now) => isEv(it) && now - Date.parse(it.timestamp) <= 6048e5;
const parseOfflineQ = () => {
  const raw = getOfflineQRaw(),
    items = parseJson(raw);
  return isAArr(items) ? items : (raw && rmOfflineQ(), null);
};
const readOfflineQ = () => {
  const items = parseOfflineQ(),
    now = Date.now();
  return items ? items.filter((it) => isValidOfflineEv(it, now)).slice(-OFFLINE_Q_MAX) : null;
};
const PROTECTED_PRE_CONSENT_EVENTS = new Set(
  csv(
    'page_view,game_start,game_end,daily_sweep_completed,streak_milestone_reached,streak_repaired,challenge_link_opened,challenge_completed,challenge_link_invalid,share,give_up,how_to_play_auto_open,how_to_play_strip_shown,milestone_unlocked,milestone_badge_share,daily_scorecard_share,reminder_cta_click,pwa_installed_success,offline_pack_ready'
  )
);
const isProtectedPreConsent = (e) =>
  PROTECTED_PRE_CONSENT_EVENTS.has(e) ||
  /^(?:open_challenge|pass_and_play|private_league|backup|var|streak_freeze|daily_(?:leaderboard|reminder))_/.test(
    e
  );
const BATCH_MAX_COUNT = 10;
const BATCH_FLUSH_DELAY_MS = 5000;
const BATCH_MAX_BYTES = 50000;
const BATCH_SERVER_MAX_EVENTS = 50;
const preConsentQueue = [];
const outboundBatchQueue = [];
let hasQueuedPageView = false;
let hasQueuedGameStart = false;
let heldEvents = null;
let batchFlushTimer = null;
let batchHoldDepth = 0;
let pendingBatchUseBeacon = false;
let hasBoundAnalyticsFlushListeners = false;
let replayingPriorPreConsent = false;
let preConsentHydrated = false;

const isAArr = Array.isArray;
const nowIso = () => new Date().toISOString();
const persistPreConsentQueue = () =>
  setSess(PRE_CONSENT_QUEUE_KEY, preConsentQueue.length ? JSON.stringify(preConsentQueue) : '');

function hydratePreConsentQueue() {
  if (preConsentHydrated) return;
  preConsentHydrated = true;
  const parsed = parseJson(getSess(PRE_CONSENT_QUEUE_KEY));
  if (isAArr(parsed)) {
    for (const it of parsed.slice(0, PRE_CONSENT_QUEUE_MAX)) {
      if (isAArr(it) && isAStr(it[0]) && it[0]) {
        preConsentQueue.push([
          it[0],
          isAObj(it[1]) ? it[1] : {},
          isAStr(it[2]) ? it[2] : nowIso(),
          1,
        ]);
      }
    }
  }
}

const batchBytes = (events) => {
  const s = serializeBatchEnvelope(events);
  return safeTry(() => encodeURIComponent(s).replace(/%../g, 'x').length, s.length * 3);
};

function canDispatchAnalytics(allowDisabled) {
  const win = W();
  if (
    (!allowDisabled && win?.__FA_DISABLE_WEBHOOK_DISPATCH__ === true) ||
    !FEEDBACK_WEBHOOK_URL ||
    FEEDBACK_WEBHOOK_URL.includes('XXXX')
  )
    return false;
  const loc = win?.location;
  return !(
    loc &&
    (!PROD_HOST_RE.test(loc.hostname) || /\/templates\/|_template\.html$/.test(loc.pathname))
  );
}

const stripOfflineMeta = (e) => {
  if (!isAObj(e) || !('_oqId' in e || '_oqRaw' in e)) return e;
  const clean = { ...e };
  delete clean._oqId;
  delete clean._oqRaw;
  return clean;
};

const serializeBatchEnvelope = (events) =>
  JSON.stringify({
    type: 'analytics_batch',
    action: 'analytics_batch',
    events: events.map(stripOfflineMeta),
  });

const overBatchCap = (arr) =>
  arr.length > BATCH_SERVER_MAX_EVENTS || batchBytes(arr) > BATCH_MAX_BYTES;

const clearBatchFlushTimer = () =>
  batchFlushTimer !== null &&
  (safeTry(() => clearTimeout(batchFlushTimer)), (batchFlushTimer = null));

let activeReplayItemMeta = null;
let activeReplayLockToken = null;
let activeReplayDeliveries = null;
let offlineQSeq = 0;

const nextOfflineQId = () =>
  `oq_${Date.now().toString(36)}_${(++offlineQSeq).toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

const hasOfflineQId = (e) => isAStr(e?._oqId) && !!e._oqId;

const readOfflineReplayLock = () => parseJson(ls('getItem', OFFLINE_Q_LOCK_KEY));

const acquireOfflineReplayLock = () => {
  if (activeReplayLockToken) return null;
  const now = Date.now(),
    existing = readOfflineReplayLock();
  if (isAObj(existing) && typeof existing.exp === 'number' && existing.exp > now) return null;
  const token = nextOfflineQId();
  ls('setItem', OFFLINE_Q_LOCK_KEY, JSON.stringify({ token, exp: now + OFFLINE_Q_LOCK_TTL_MS }));
  const stored = readOfflineReplayLock();
  if (isAObj(stored) && isAStr(stored.token) && stored.token !== token) return null;
  activeReplayLockToken = token;
  return token;
};

const releaseOfflineReplayLock = (token) => {
  if (!token || activeReplayLockToken !== token) return;
  activeReplayLockToken = activeReplayDeliveries = null;
  const stored = readOfflineReplayLock();
  if (!isAObj(stored) || stored.token === token) ls('removeItem', OFFLINE_Q_LOCK_KEY);
};

const finalizeOfflineReplayLock = () => {
  const token = activeReplayLockToken,
    deliveries = activeReplayDeliveries;
  activeReplayDeliveries = null;
  if (!deliveries || !token) return;
  if (deliveries.length) Promise.all(deliveries).finally(() => releaseOfflineReplayLock(token));
  else releaseOfflineReplayLock(token);
};

const persistOfflineQ = (events) => {
  if (!events?.length || getConsent() !== 'granted') return;
  const q = readOfflineQ() || [];
  for (const e of events) {
    if (isEv(e)) q.push({ ...stripOfflineMeta(e), _oqId: nextOfflineQId() });
  }
  writeOfflineQ(q);
};

const pruneOfflineQItems = (confirmedItems) => {
  if (!confirmedItems?.length) return;
  if (getConsent() !== 'granted') return rmOfflineQ();
  const stored = parseOfflineQ();
  if (!stored) return;
  const confirmedIds = new Set(),
    confirmedLegacy = new Map();
  for (const item of confirmedItems) {
    const rawKey = item._oqRaw;
    if (isAStr(rawKey) && rawKey)
      confirmedLegacy.set(rawKey, (confirmedLegacy.get(rawKey) || 0) + 1);
    else if (hasOfflineQId(item)) confirmedIds.add(item._oqId);
  }
  const now = Date.now(),
    remaining = [];
  for (const it of stored) {
    if (!isValidOfflineEv(it, now)) continue;
    if (hasOfflineQId(it) && confirmedIds.delete(it._oqId)) continue;
    if (!hasOfflineQId(it) && confirmedLegacy.size) {
      const key = safeTry(() => JSON.stringify(it), ''),
        cnt = confirmedLegacy.get(key) || 0;
      if (cnt > 0) {
        if (cnt > 1) confirmedLegacy.set(key, cnt - 1);
        else confirmedLegacy.delete(key);
        continue;
      }
    }
    remaining.push(it);
  }
  if (remaining.length) writeOfflineQ(remaining);
  else rmOfflineQ();
};

async function validateBatchResponse(res) {
  if (
    !res ||
    res.ok === false ||
    (typeof res.status === 'number' && (res.status < 200 || res.status >= 300))
  ) {
    return false;
  }
  let data;
  if (isAnalyticsFn(res.text)) {
    const raw = await res.text();
    if (!isAStr(raw) || !raw.trim()) return true;
    data = parseJson(raw);
  } else if (isAnalyticsFn(res.json)) {
    data = await res.json();
    if (data == null) return true;
  } else {
    return true;
  }
  return (
    isAObj(data) &&
    data.code !== 'lock_timeout' &&
    data.retryable !== true &&
    ['success', 'ignored', undefined].includes(data.status)
  );
}

function dispatchBatchPayload(chunkEvents, useBeacon, allowKa = true) {
  const serializedPayload = serializeBatchEnvelope(chunkEvents);
  const replayItems = [],
    liveEvents = [];
  for (const ev of chunkEvents) (hasOfflineQId(ev) ? replayItems : liveEvents).push(ev);
  const onResult = (delivered) => (
    delivered ? pruneOfflineQItems(replayItems) : persistOfflineQ(liveEvents),
    delivered
  );
  const onErr = (err) => (console.error('Track:', err), onResult(false));
  let p;
  if (
    useBeacon &&
    safeTry(() => navigator?.sendBeacon?.(FEEDBACK_WEBHOOK_URL, serializedPayload))
  ) {
    p = Promise.resolve(onResult(true));
  } else if (typeof fetch !== 'function') {
    p = Promise.resolve(false);
  } else {
    const ac = safeTry(() => new AbortController()),
      t = ac && setTimeout(() => safeTry(() => ac.abort()), 10000);
    t?.unref?.();
    try {
      p = fetch(FEEDBACK_WEBHOOK_URL, {
        method: 'POST',
        mode: 'cors',
        keepalive: allowKa && serializedPayload.length < 30000,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: serializedPayload,
        ...(ac && { signal: ac.signal }),
      })
        .then(validateBatchResponse)
        .then(onResult, onErr)
        .finally(() => t && clearTimeout(t));
    } catch (err) {
      if (t) clearTimeout(t);
      p = Promise.resolve(onErr(err));
    }
  }
  if (replayItems.length && activeReplayDeliveries) activeReplayDeliveries.push(p);
  return p;
}

export function clearAnalyticsBatchQueue() {
  outboundBatchQueue.length = 0;
  clearBatchFlushTimer();
  pendingBatchUseBeacon = false;
}

export function flushAnalyticsBatch(options = {}) {
  clearBatchFlushTimer();
  const useBeacon = !!(options?.useBeacon || pendingBatchUseBeacon);
  pendingBatchUseBeacon = false;
  const consent = getConsent();
  if (consent === 'denied') rmOfflineQ();

  if (consent !== 'granted' || !outboundBatchQueue.length || !canDispatchAnalytics()) {
    outboundBatchQueue.length = 0;
    return 0;
  }

  const pending = outboundBatchQueue.splice(0);
  if (isOffLine()) {
    persistOfflineQ(pending.filter((e) => !hasOfflineQId(e)));
    return 0;
  }
  let sentChunks = 0,
    chunk = [];
  const send = (c) => dispatchBatchPayload(c, useBeacon, !sentChunks++);
  for (const item of pending) {
    if (chunk.length && overBatchCap([...chunk, item])) {
      send(chunk);
      chunk = [];
    }
    chunk.push(item);
  }
  if (chunk.length) send(chunk);
  return sentChunks;
}

const flushWithBeacon = (useBeacon) => flushAnalyticsBatch({ useBeacon });

export function withBatchHold(fn, { flushOnExit = true } = {}) {
  batchHoldDepth++;
  try {
    return fn();
  } finally {
    if (!--batchHoldDepth) {
      if (flushOnExit && outboundBatchQueue.length) {
        flushWithBeacon(pendingBatchUseBeacon);
      }
      finalizeOfflineReplayLock();
    }
  }
}

export function bindAnalyticsFlushListeners() {
  if (hasBoundAnalyticsFlushListeners) return;
  hasBoundAnalyticsFlushListeners = true;
  const flush = () => flushWithBeacon(true),
    doc = D();
  doc?.addEventListener?.('visibilitychange', () => doc.visibilityState === 'hidden' && flush());
  W()?.addEventListener?.('pagehide', flush);
}

function enqueueAnalyticsEvent(payload, useBeacon, forceFlush) {
  if (useBeacon) pendingBatchUseBeacon = true;
  if (outboundBatchQueue.length && overBatchCap([...outboundBatchQueue, payload])) {
    flushWithBeacon(pendingBatchUseBeacon);
  }
  outboundBatchQueue.push(payload);
  const limit = batchHoldDepth ? BATCH_SERVER_MAX_EVENTS : BATCH_MAX_COUNT;
  if (
    (!batchHoldDepth && forceFlush) ||
    outboundBatchQueue.length >= limit ||
    batchBytes(outboundBatchQueue) >= BATCH_MAX_BYTES
  ) {
    flushWithBeacon(useBeacon || pendingBatchUseBeacon);
    return;
  }
  if (!batchHoldDepth && batchFlushTimer === null && typeof setTimeout === 'function') {
    batchFlushTimer = setTimeout(
      () => ((batchFlushTimer = null), flushAnalyticsBatch()),
      BATCH_FLUSH_DELAY_MS
    );
  }
}

export function withEventHold(fn, beforeFlush) {
  const q = (heldEvents = []);
  try {
    fn();
  } finally {
    heldEvents = null;
  }
  withBatchHold(() => {
    beforeFlush?.();
    for (const e of q) trackEvent(...e);
  });
}

export function replayOfflineTelemetryQueue() {
  const c = getConsent();
  if (c === 'denied') return (rmOfflineQ(), 0);
  const token = c === 'granted' && !isOffLine() && getOfflineQRaw() && acquireOfflineReplayLock();
  if (!token) return 0;
  const valid = readOfflineQ();
  if (!valid?.length) return (valid && rmOfflineQ(), releaseOfflineReplayLock(token), 0);
  activeReplayDeliveries = [];
  try {
    withBatchHold(() => {
      const origin = W()?.location?.origin || '';
      for (const it of valid) {
        const hasId = hasOfflineQId(it);
        activeReplayItemMeta = {
          _oqId: hasId ? it._oqId : nextOfflineQId(),
          ...(!hasId && { _oqRaw: safeTry(() => JSON.stringify(it), '') }),
        };
        trackEvent(
          it.eventName,
          {
            ...it,
            ...(isAObj(it.params) && it.params),
            gameId: it.gameId || 'offline',
            puzzleNum: n0(it.puzzleNum),
            puzzleId: n0(it.puzzleId),
            isBackInTime: !!it.isBackInTime,
            ...((it.url || origin) && {
              url: it.url || `${origin}${it.locale ? getLocalePrefix(it.locale) : ''}/offline.html`,
            }),
          },
          it.timestamp
        );
      }
    });
  } finally {
    activeReplayItemMeta = null;
    if (!batchHoldDepth) finalizeOfflineReplayLock();
  }
  return valid.length;
}

export function clearPreConsentEvents() {
  preConsentQueue.length = 0;
  hasQueuedPageView = hasQueuedGameStart = runtimeState._qgs = false;
  preConsentHydrated = true;
  persistPreConsentQueue();
}

export function flushPreConsentEvents() {
  if (getConsent() !== 'granted') return;
  hydratePreConsentQueue();
  const queued = preConsentQueue.slice();
  clearPreConsentEvents();
  if (!queued.length) return;
  withBatchHold(() => {
    try {
      for (const [ev, p, ts, prior] of queued) {
        replayingPriorPreConsent = !!prior;
        trackEvent(ev, p, ts);
      }
    } finally {
      replayingPriorPreConsent = false;
    }
  });
}

export const isInteractiveControlDisabled = (el) =>
  !el ||
  el.disabled === true ||
  !!el.hasAttribute?.('disabled') ||
  attr(el, 'aria-disabled') === 'true';

export function trackEvent(eventName, params = {}, queuedTimestamp = '') {
  const isOff = !!activeReplayItemMeta;
  const isStart = eventName === 'game_start';
  if ((isStart || GAME_START_TRIGGER_EVENTS.has(eventName)) && !isOff && isPassAndPlayActive()) {
    return;
  }
  params = isAObj(params) ? params : {};
  const resolveEventMeta = (m) => {
    const puzzleNum = params.puzzleNum ?? params.puzzle_num ?? m.puzzleNum;
    return {
      gameId: params.gameId || params.game_id || m.gameId,
      puzzleNum,
      puzzleId: params.puzzleId ?? params.contentPuzzleId ?? m.puzzleId ?? puzzleNum,
      isBackInTime: params.isBackInTime ?? m.isBackInTime,
    };
  };
  if (heldEvents) {
    heldEvents.push([eventName, { ...params }, queuedTimestamp]);
    return;
  }
  const isPageView = eventName === 'page_view';
  const ts = queuedTimestamp || nowIso();
  const consent = getConsent();
  if (consent !== 'granted') {
    if (consent === 'denied') {
      clearPreConsentEvents();
      rmOfflineQ();
    } else if (consent === null) {
      hydratePreConsentQueue();
      if (isPageView && (hasQueuedPageView || runtimeState.hasTrackedPageView)) return;
      if (isStart && (hasQueuedGameStart || runtimeState.hasTrackedGameStart)) return;
      if (preConsentQueue.length >= PRE_CONSENT_QUEUE_MAX) {
        if (!isProtectedPreConsent(eventName)) return;
        const i = preConsentQueue.findIndex((q) => !isProtectedPreConsent(q[0]));
        if (i < 0) return;
        preConsentQueue.splice(i, 1);
      }
      const activeMeta = getActiveGameMetadata();
      const queuedUrl = sanitizeAnalyticsUrl(params.url || W()?.location?.href || '');
      const queuedLeagueId = params.league_id ?? (params.leagueId || activeMeta.league_id);
      preConsentQueue.push([
        eventName,
        {
          ...params,
          ...resolveEventMeta(activeMeta),
          ...(queuedUrl && { url: queuedUrl }),
          locale: getActiveLocale(params),
          referrer: sanitizeAnalyticsUrl(params.referrer ?? D()?.referrer ?? ''),
          ...(queuedLeagueId && { league_id: queuedLeagueId }),
          ...((params.is_replay ?? params.isReplay ?? activeMeta.is_replay) && { is_replay: true }),
        },
        ts,
      ]);
      persistPreConsentQueue();
      hasQueuedPageView ||= isPageView;
      hasQueuedGameStart ||= isStart;
      runtimeState._qgs = hasQueuedGameStart;
    }
    return;
  }

  if (!canDispatchAnalytics(1)) return;

  const skipStartGuard = replayingPriorPreConsent || isOff;
  if (isPageView && !skipStartGuard) {
    if (runtimeState.hasTrackedPageView) return;
    runtimeState.hasTrackedPageView = true;
  }
  if (isStart) {
    if (!skipStartGuard) {
      if (runtimeState.hasTrackedGameStart) return;
      runtimeState.hasTrackedGameStart = true;
      runtimeState._detachStart?.();
    }
  } else if (
    !skipStartGuard &&
    GAME_START_TRIGGER_EVENTS.has(eventName) &&
    !runtimeState.hasTrackedGameStart
  ) {
    const startParams = {};
    for (const k of csv(
      'gameId,puzzleNum,puzzleId,contentPuzzleId,locale,isBackInTime,league_id,is_replay'
    )) {
      if (params[k] !== undefined) startParams[k] = params[k];
    }
    trackEvent('game_start', startParams, queuedTimestamp);
  }

  const meta = skipStartGuard
    ? { gameId: isOff ? 'offline' : '', puzzleNum: 0, puzzleId: 0, isBackInTime: false }
    : getActiveGameMetadata();
  const attrCtx = getAttributionContext();
  const { urlSource } = attrCtx;
  const shareChannel = params.shareChannel || params.share_channel || '';
  const shareSurface = params.shareSurface || params.share_surface || '';
  const shareUrl = sanitizeAnalyticsUrl(params.shareUrl || params.share_url);
  const locale = getActiveLocale(params);
  const displayMode = params.display_mode || getDisplayMode();

  const isDuplicate = params.isDuplicate ?? params.is_duplicate;
  const hintType = params.hintType ?? params.hint_type;
  const hintText = params.hintText ?? params.hint_text;

  let extraDetails = params.extraDetails || '';
  const priorPath =
    replayingPriorPreConsent && params.url
      ? safeTry(() => new URL(params.url, 'https://a').pathname, '')
      : '';
  const path = priorPath || getPathname();
  const pathRoute = priorPath ? classifyNonGameRoute(priorPath) : meta.gameId;
  for (const [k, v] of [
    ['guide', pathRoute === 'guides' && pathSeg2(path)],
    ['archive_date', pathRoute === 'answers' && resolveArchiveDateSlug(path)],
    ['source', urlSource],
    ['method', params.method],
    ['hintType', hintType],
    ['hintText', hintText],
    ['duplicate', isDuplicate === true && 'true'],
  ]) {
    if (v && !extraDetails.includes(`${k}:`)) {
      extraDetails += (extraDetails ? ' | ' : '') + `${k}: ${v}`;
    }
  }

  const cleanEventUrl = sanitizeAnalyticsUrl(
    (skipStartGuard && params.url) || window.location.href
  );

  const payload = {
    type: 'event',
    eventName,
    visitorId: getVisitorId(),
    sessionId: getSessionId(),
    ...resolveEventMeta(meta),
    score: params.score,
    maxScore: params.maxScore,
    lives: params.lives ?? params.livesLeft,
    won: params.won,
    outcome: params.outcome,
    locale,
    display_mode: displayMode,
    guess: params.guess,
    isCorrect: params.isCorrect ?? params.correct,
    isDuplicate,
    hintType,
    hintText,
    step: params.step ?? params.slot,
    target: params.target,
    extraDetails,
    url: cleanEventUrl,
    ...attrCtx,
    source: urlSource,
    trafficSource: urlSource,
    referrer: skipStartGuard
      ? isAStr(params.referrer)
        ? params.referrer
        : ''
      : D()?.referrer || '',
    method: params.method || '',
    shareUrl,
    timestamp: ts,
  };

  const EXTRA_EVENT_KEYS =
    'consent_status,from_game,to_game,daily_completed,target_status,cta_slot,pick_rank,rec_reason,sort_rank,card_status,days_ago,streak,is_returning_player,first_visit_date,days_since_last_visit,is_returning_day,arcade_streak,session_games_completed,source_locale,target_locale,is_auto_open,duration_ms,share_surface,join_surface,challenge_result,challenge_id,parent_challenge_id,retry_after_sec,retry_count,solve_time_sec,challenger_solve_time_sec,league_id,setting,value,rarity_score,rarity_tier,rarest_pick,is_live_rarity,is_replay,tie_breaker,challenger_rarity,outcome_reason,platform,install_method,ios_browser,cached_game_count,league_pack,lives_per_player,winner,p1_score,p2_score,reason,round_number,entry_source,shot_clock_seconds,question_count,cached_count,total_count,ready,date_key,trigger_source,surface,streak_freezes_remaining,backup_source'.split(
      ','
    );
  if (shareChannel) payload.shareChannel = shareChannel;
  if (shareSurface) payload.share_surface = shareSurface;
  if (params.slot_picks !== undefined) payload.slot_picks = params.slot_picks;
  for (const k of EXTRA_EVENT_KEYS) {
    if (params[k] !== undefined) payload[k] = params[k];
  }
  const fbLeague = params.leagueId || meta.league_id;
  if (payload.league_id === undefined && fbLeague) payload.league_id = fbLeague;
  if (payload.is_replay === undefined && (params.isReplay ?? meta.is_replay)) {
    payload.is_replay = true;
  }
  if (isOff) {
    payload._oqId = activeReplayItemMeta._oqId;
    if (activeReplayItemMeta._oqRaw) payload._oqRaw = activeReplayItemMeta._oqRaw;
  }

  const isEnd = eventName === 'game_end';
  if (isEnd && !isOff) runtimeState.gameEndTrackedCount++;
  const useBeacon = !!(
    NAVIGATION_EVENTS.has(eventName) ||
    params.useBeacon ||
    params.keepalive ||
    (isEnd && runtimeState.forceGameEndBeacon)
  );

  // Bridge to Google Analytics 4 (gtag)
  // Skip manual page_view forwarding because gtag("config", "G-8BC1041NX3")
  // already emits an automatic GA4 page_view on every public page load.
  const gtagFn = W()?.gtag;
  if (!isPageView && isAnalyticsFn(gtagFn)) {
    safeTry(() => {
      const gtagParams = {};
      for (const [keys, mode] of [
        [
          csv(
            'gameId,puzzleId,puzzleNum,won,outcome,locale,display_mode,score,maxScore,lives,isCorrect,isBackInTime,trafficSource,method,extraDetails'
          ),
          0,
        ],
        [csv('step,target,isDuplicate,hintType,hintText').concat(EXTRA_EVENT_KEYS), 1],
        [csv('utmMedium,utmCampaign,utmContent,utmTerm,shareChannel,shareUrl'), 2],
      ]) {
        for (const pk of keys) {
          const v = payload[pk];
          if (!mode || (mode > 1 ? v : v !== undefined)) gtagParams[toSnake(pk)] = v;
        }
      }
      if (cleanEventUrl) gtagParams.page_location = cleanEventUrl;
      if (useBeacon) gtagParams.transport_type = 'beacon';
      gtagFn('event', eventName, gtagParams);
    });
  }

  if (canDispatchAnalytics()) enqueueAnalyticsEvent(payload, useBeacon, isEnd || useBeacon);
}

// ── Language Switcher ────────────────────────────────────
export function initLanguageSwitcher(containerId = 'lang-switcher') {
  runtimeState._initDelegatedAnalytics?.();
  if (typeof FootyI18n > 'u') return;
  const i = FootyI18n,
    de = typeof document < 'u' && document.documentElement;
  if (de && !de.dir) de.dir = i.getLocaleMeta?.()?.dir || 'ltr';
  const container = $id(containerId);
  if (!container || container.hasAttribute?.('data-preserve')) return;
  container.innerHTML = i.renderLanguageSwitcher
    ? i
        .renderLanguageSwitcher()
        .replace(/^<div[^>]*>|<\/div>$/g, '')
        .replace(/setLang\('(\w+)'\)"/g, '$& data-target-lang="$1"')
    : getSupportedLocales()
        .map((c) => `<a href="${i.getCounterpartUrl(c)}" data-target-lang="${c}">${c}</a>`)
        .join('');
  for (const link of container.querySelectorAll?.('a') || []) {
    link?.addEventListener?.('click', (event) => runtimeState._handleLangSwitch?.(link, event));
  }
}

export { bootstrapFootyRuntime } from './runtime-bootstrap.js';

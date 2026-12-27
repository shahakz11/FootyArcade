// Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher
import { $id, FEEDBACK_WEBHOOK_URL, isSpanishLocale, getDisplayMode } from './core.js';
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
const ATTRIBUTION_STORAGE_KEYS = [
  'fa_url_source',
  ...csv('medium,campaign,content,term').map((k) => `fa_utm_${k}`),
];

export const W = () => (typeof window < 'u' ? window : null);
export const D = () => (typeof document < 'u' ? document : null);
const SS = () => (typeof sessionStorage < 'u' ? sessionStorage : null);

const withSession = (fn, fb = '') =>
  safeTry(() => {
    const s = SS();
    return s ? fn(s) : fb;
  }, fb);
const getSess = (key) => withSession((s) => s.getItem(key) || '');
const setSess = (key, value) =>
  withSession((s) => (value ? s.setItem(key, value) : s.removeItem(key)));
export const clearAttributionStorage = () =>
  withSession((s) => ATTRIBUTION_STORAGE_KEYS.forEach((key) => s.removeItem(key)));

const PROD_HOST_RE = /^(?:www\.)?playmaker\.best$/;

function resolveReferrerSource() {
  const doc = D(),
    win = W();
  if (!doc?.referrer) return '';
  const ref = trimLow(doc.referrer);
  const currentHost = trimLow(win?.location?.hostname);
  const refHost = safeTry(() => trimLow(new URL(doc.referrer).hostname), '');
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

const emptyAttr = () => ({
  urlSource: '',
  utmMedium: '',
  utmCampaign: '',
  utmContent: '',
  utmTerm: '',
});

const readRawParam = (key, hashFirst, loc = W()?.location || null) =>
  safeTry(() => {
    if (!loc) return null;
    const g = (s) => new URLSearchParams(s || '').get(key);
    const h = (loc.hash || '').replace(/^#/, '');
    return hashFirst ? (g(h) ?? g(loc.search)) : (g(loc.search) ?? g(h));
  }, null);

export const readRawChallengeParam = (loc) => readRawParam('c', true, loc);

export const readRawOpenChallengeParam = (loc) => readRawParam('oc', false, loc);

/**
 * Captures and returns non-identifying landing campaign attribution
 * (urlSource, utmMedium, utmCampaign, utmContent, utmTerm) in tab-scoped sessionStorage.
 * Never writes storage when consent is explicitly denied.
 */
function getAttributionContext() {
  const loc = W()?.location;
  if (!loc || FootyConsent.getConsent() === 'denied') return emptyAttr();
  return safeTry(() => {
    const params = new URLSearchParams(loc.search);
    const g = (k) => params.get(k);
    let explicitUrlSource = trimLow(g('utm_source') || g('ref') || g('source') || g('referrer'));
    if (!explicitUrlSource) {
      const hit = csv('gclid:google_ads,fbclid:facebook,ttclid:tiktok,twclid:twitter,msclkid:bing')
        .map((p) => p.split(':'))
        .find(([k]) => g(k));
      if (hit) explicitUrlSource = hit[1];
    }

    const prevStoredSource = getSess('fa_url_source');
    const refSource = resolveReferrerSource();
    let urlSource = explicitUrlSource || prevStoredSource || refSource;
    let isChallengeFallback = false;
    if (!urlSource) {
      const rawC = readRawChallengeParam();
      const rawOc = !rawC && readRawOpenChallengeParam();
      const rawLeague = !rawC && !rawOc && readRawParam('league', false, loc);
      const trimmedLeague = rawLeague ? rawLeague.trim() : '';
      urlSource =
        rawC && rawC.length % 4 !== 1 && /^[\w-]{1,200}$/.test(rawC)
          ? 'challenge_link'
          : rawOc && /^[\w-]{6,24}$/.test(rawOc.trim())
            ? 'open_challenge_link'
            : trimmedLeague &&
                /^[a-z0-9]{6}$/i.test(trimmedLeague) &&
                !normalizeLeagueId(trimmedLeague)
              ? 'private_league_invite'
              : '';
      isChallengeFallback = !!urlSource;
    }
    if (urlSource) setSess('fa_url_source', urlSource);

    const sourceChanged =
      explicitUrlSource && prevStoredSource && explicitUrlSource !== prevStoredSource;
    const syncUtm = (k, raw = g(`utm_${k}`)) => {
      const val = trimLow(raw);
      const sk = `fa_utm_${k}`;
      return val || sourceChanged ? (setSess(sk, val), val) : getSess(sk);
    };

    const resolvedMedium =
      g('utm_medium') || (isChallengeFallback && !getSess('fa_utm_medium') ? 'social_share' : '');

    return {
      urlSource,
      utmMedium: syncUtm('medium', resolvedMedium),
      utmCampaign: syncUtm('campaign'),
      utmContent: syncUtm('content'),
      utmTerm: syncUtm('term'),
    };
  }, emptyAttr());
}

export function captureLandingAttribution() {
  return getAttributionContext();
}

/**
 * Detects incoming traffic source from URL query parameters (utm_source, ref, source, referrer, click IDs)
 * or session storage, or document.referrer (google, instagram, tiktok, youtube, twitter, facebook, etc.).
 */
export function getUrlSource() {
  return getAttributionContext().urlSource;
}

// ── Visitor & Session Identification ─────────────────────
function getOrCreateStorageId(storage, key, prefix) {
  if (FootyConsent.getConsent() !== 'granted') return null;
  let id = safeTry(() => storage?.getItem(key), null) || null;
  if (!id) {
    id =
      typeof crypto < 'u' && crypto.randomUUID
        ? crypto.randomUUID()
        : prefix + Math.random().toString(36).slice(2, 11) + Date.now().toString(36);
    safeTry(() => storage?.setItem(key, id));
  }
  return id;
}

export const getVisitorId = () =>
  getOrCreateStorageId(typeof localStorage < 'u' ? localStorage : null, 'footy_visitor_id', 'v_');

export const getSessionId = () => getOrCreateStorageId(SS(), 'footy_session_id', 's_');

// ── Feedback System ──────────────────────────────────────
export const ROUTE_PREFIXES = csv('guides,play,leagues,answers,clubs,nations,trivia');
const ES_ROUTE_PREFIXES = csv('guias,jugar,ligas,respuestas,clubes,selecciones');
const SIMPLE_STANDALONE_ROUTES = new Set(csv('contact,about,privacy,terms,marketing,404'));

export function classifyNonGameRoute(pathname) {
  let normalized = isAStr(pathname) ? trimLow(pathname) : '';
  if (!normalized) return 'lobby';
  normalized = ('/' + normalized).replace(/\/{2,}/g, '/');
  if (/^\/(?:(?:es\/)?index\.html|es\/?)?$/.test(normalized)) return 'lobby';

  const stripped = normalized.replace(/^\/es(?=\/)/, '');
  const seg = stripped.split('/')[1] || '';
  const mapped = ROUTE_PREFIXES[ES_ROUTE_PREFIXES.indexOf(seg)] || seg;
  if (ROUTE_PREFIXES.includes(mapped)) return mapped;

  const key = stripped.replace(/\/+$/, '').replace(/^\/|\.html$/g, '');
  return key === 'report-bug' ? 'report_bug' : SIMPLE_STANDALONE_ROUTES.has(key) ? key : 'lobby';
}

export const getPathname = () => {
  const p = W()?.location?.pathname;
  return isAStr(p) ? p : '';
};

const ARCHIVE_DATE_RE = /(?:^|\/)(?:respuestas|answers)\/(\d{4}-\d{2}-\d{2})(?:\/|$|[?#])/i;
export const pathSeg2 = (p) => {
  const s =
    trimLow(p)
      .replace(/^\/es(?=\/)/, '')
      .split('/')[2] || '';
  return /^[a-z0-9-]+$/.test(s) && s !== 'index' ? s : '';
};
export const resolveArchiveDateSlug = (p) => trimLow(p).match(ARCHIVE_DATE_RE)?.[1] || '';

export const trimLow = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();

const LEAGUE_SLUGS = new Set(
  csv('premier-league,la-liga,champions-league,europa-league,serie-a,bundesliga,ligue-1,world-cup')
);
export const LEAGUE_PATH_RE =
  /(?:^|\/)(?:ligas|leagues)\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?(?:\/(?:index\.html)?)?$/i;
export const ES_SLUGS = kv(
  'mundial:world-cup,juegos-wordle-futbol:football-wordle-games,como-jugar:how-to-play,alemania:germany,belgica:belgium,brasil:brazil,croacia:croatia,espana:spain,estados-unidos:usa,francia:france,inglaterra:england,italia:italy,marruecos:morocco,paises-bajos:netherlands'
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

const isEsPath = (p) => p === '/es' || p.startsWith('/es/');

export function getActiveGameMetadata() {
  const path = getPathname();
  const win = W();
  const gameIdMatch = path.match(/\/games\/([\w-]+?)(?:_(?:d|p)\d+)?\.html/);
  const locale = isEsPath(path) ? 'es' : 'en';

  let gameId = gameIdMatch ? gameIdMatch[1] : '';
  let leagueId = '';
  let parsedLeague = null;
  if (gameIdMatch && !/_(?:p|d)\d+\.html$/i.test(path)) {
    const search = win?.location?.search || '';
    if (isAStr(search) && search.includes('league=')) {
      let sp = null;
      safeTry(() => {
        sp = new URLSearchParams(search);
        leagueId = normalizeLeagueId(sp.get('league'));
      });
      if (leagueId) {
        const lm = win.FootyLeagueMode;
        if (lm?.parseLeagueParams) {
          parsedLeague = lm.parseLeagueParams(search, path, gameId);
          if (!parsedLeague) leagueId = '';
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

  let puzzleNum = +(
    ($id('puzzle-badge')?.textContent || '').match(/#(\d+)/)?.[1] ||
    path.match(/_p(\d+)\.html$/)?.[1] ||
    0
  );
  let puzzleId = 0;
  if (win) {
    puzzleNum = win.PUZZLE_NUMBER ?? (typeof PUZZLE_NUMBER < 'u' ? PUZZLE_NUMBER : puzzleNum);
    puzzleId = win.PUZZLE_ID ?? (typeof PUZZLE_ID < 'u' ? PUZZLE_ID : puzzleId);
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

export function getActiveLocale(params = {}) {
  const p = isAStr(params?.locale) && trimLow(params.locale);
  if (p) return p;
  const lang = safeTry(() => typeof FootyI18n < 'u' && FootyI18n.getLang?.());
  return lang
    ? trimLow(lang)
    : isEsPath(getPathname())
      ? 'es'
      : trimLow(D()?.documentElement?.lang).slice(0, 2) || 'en';
}

const GAME_START_TRIGGER_EVENTS = new Set([
  'guess',
  'hint',
  'skip',
  'give_up',
  'extra_life',
  'game_end',
]);
const SOLO_GAMEPLAY_EVENTS = new Set(['game_start', ...GAME_START_TRIGGER_EVENTS]);

export const isPassAndPlayActive = () =>
  safeTry(() => !!W()?.FootyPassAndPlay?.isActive?.(), false);
const NAVIGATION_EVENTS = new Set(
  csv(
    'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,league_daily_cta_click,archive_replay_click,daily_return_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click,pass_and_play_switch_game,daily_leaderboard_cta_click'
  )
);
const PRE_CONSENT_QUEUE_MAX = 20;
const PRE_CONSENT_QUEUE_KEY = 'fa_pre_consent_queue';
const PROTECTED_PRE_CONSENT_EVENTS = new Set(
  csv(
    'page_view,game_start,game_end,daily_sweep_completed,streak_milestone_reached,challenge_link_opened,challenge_completed,challenge_link_invalid,share,var_appeal,var_decision,var_error,give_up,how_to_play_auto_open,milestone_unlocked,milestone_badge_share,daily_scorecard_share,backup_export,backup_restore'
  )
);
const isProtectedPreConsent = (e) =>
  PROTECTED_PRE_CONSENT_EVENTS.has(e) ||
  /^(?:open_challenge|pass_and_play|daily_leaderboard|private_league|daily_reminder)_/.test(e);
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
let replayingOffline = false;
let replayingPriorPreConsent = false;
let preConsentHydrated = false;

const isAArr = Array.isArray;
const nowIso = () => new Date().toISOString();
const persistPreConsentQueue = () =>
  setSess(PRE_CONSENT_QUEUE_KEY, preConsentQueue.length ? JSON.stringify(preConsentQueue) : '');

function hydratePreConsentQueue() {
  if (preConsentHydrated) return;
  preConsentHydrated = true;
  const raw = getSess(PRE_CONSENT_QUEUE_KEY);
  if (raw) {
    safeTry(() => {
      const parsed = JSON.parse(raw);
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
    });
  }
}

const batchBytes = (events) => {
  const s = serializeBatchEnvelope(events);
  return safeTry(() => encodeURIComponent(s).replace(/%../g, 'x').length, s.length * 3);
};

function canDispatchAnalytics() {
  if (!FEEDBACK_WEBHOOK_URL || FEEDBACK_WEBHOOK_URL.includes('XXXX')) return false;
  const loc = W()?.location;
  return !(
    loc &&
    (!PROD_HOST_RE.test(loc.hostname) || /\/templates\/|_template\.html$/.test(loc.pathname))
  );
}

function serializeBatchEnvelope(events) {
  return JSON.stringify({
    type: 'analytics_batch',
    action: 'analytics_batch',
    events,
  });
}

const overBatchCap = (arr) =>
  arr.length > BATCH_SERVER_MAX_EVENTS || batchBytes(arr) > BATCH_MAX_BYTES;

function clearBatchFlushTimer() {
  if (batchFlushTimer !== null) {
    safeTry(() => clearTimeout(batchFlushTimer));
    batchFlushTimer = null;
  }
}

let activeReplayPromises = null;

function dispatchBatchPayload(serializedPayload, useBeacon) {
  let p;
  if (
    useBeacon &&
    safeTry(() => navigator?.sendBeacon?.(FEEDBACK_WEBHOOK_URL, serializedPayload))
  ) {
    p = Promise.resolve(true);
  } else if (typeof fetch !== 'function') {
    p = Promise.resolve(false);
  } else {
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const t = ac ? setTimeout(() => safeTry(() => ac.abort()), 10000) : null;
    t?.unref?.();
    try {
      p = fetch(FEEDBACK_WEBHOOK_URL, {
        method: 'POST',
        mode: 'no-cors',
        keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: serializedPayload,
        ...(ac ? { signal: ac.signal } : null),
      })
        .then(
          () => true,
          (err) => (console.error('Track:', err), false)
        )
        .finally(() => t && clearTimeout(t));
    } catch (err) {
      if (t) clearTimeout(t);
      console.error('Track:', err);
      p = Promise.resolve(false);
    }
  }
  activeReplayPromises?.push(p);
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

  if (
    FootyConsent.getConsent() !== 'granted' ||
    !outboundBatchQueue.length ||
    !canDispatchAnalytics()
  ) {
    outboundBatchQueue.length = 0;
    return 0;
  }

  const pending = outboundBatchQueue.splice(0);
  let sentChunks = 0,
    chunk = [];
  const send = (c) => (dispatchBatchPayload(serializeBatchEnvelope(c), useBeacon), sentChunks++);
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
    if (!--batchHoldDepth && flushOnExit && outboundBatchQueue.length) {
      flushWithBeacon(pendingBatchUseBeacon);
    }
  }
}

export function bindAnalyticsFlushListeners() {
  if (hasBoundAnalyticsFlushListeners) return;
  hasBoundAnalyticsFlushListeners = true;
  const flush = () => flushWithBeacon(true);
  const doc = D();
  doc?.addEventListener?.('visibilitychange', () => {
    if (doc.visibilityState === 'hidden') flush();
  });
  W()?.addEventListener?.('pagehide', flush);
}

function enqueueAnalyticsEvent(payload, useBeacon, forceFlush) {
  if (useBeacon) pendingBatchUseBeacon = true;
  if (outboundBatchQueue.length && overBatchCap([...outboundBatchQueue, payload])) {
    flushWithBeacon(pendingBatchUseBeacon);
  }
  outboundBatchQueue.push(payload);
  const limit = batchHoldDepth > 0 ? BATCH_SERVER_MAX_EVENTS : BATCH_MAX_COUNT;
  if (
    (batchHoldDepth <= 0 && forceFlush) ||
    outboundBatchQueue.length >= limit ||
    batchBytes(outboundBatchQueue) >= BATCH_MAX_BYTES
  ) {
    flushWithBeacon(useBeacon || pendingBatchUseBeacon);
    return;
  }
  if (batchHoldDepth <= 0 && batchFlushTimer === null && typeof setTimeout === 'function') {
    batchFlushTimer = setTimeout(() => {
      batchFlushTimer = null;
      flushAnalyticsBatch();
    }, BATCH_FLUSH_DELAY_MS);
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
    for (const e of q) trackEvent(e[0], e[1], e[2]);
  });
}

export function replayOfflineTelemetryQueue() {
  const c = FootyConsent.getConsent(),
    qKey = 'playmaker_offline_telemetry_queue',
    rm = () => safeTry(() => localStorage.removeItem(qKey));
  if (c === 'denied') return (rm(), 0);
  if (c !== 'granted' || navigator?.onLine === false) return 0;
  const raw = safeTry(() => localStorage.getItem(qKey));
  if (!raw) return 0;
  let items;
  try {
    items = JSON.parse(raw);
  } catch (_) {
    return (rm(), 0);
  }
  if (!isAArr(items)) return (rm(), 0);
  const now = Date.now(),
    n0 = (v) => (typeof v === 'number' ? v : 0),
    valid = items
      .filter(
        (it) => isAStr(it?.eventName) && it.eventName && now - Date.parse(it.timestamp) <= 6048e5
      )
      .slice(-20);
  if (!valid.length) return (rm(), 0);
  const deliveries = [];
  activeReplayPromises = deliveries;
  try {
    withBatchHold(() => {
      const origin = W()?.location?.origin || '';
      replayingOffline = true;
      try {
        for (const it of valid) {
          const p = {
            ...(isAObj(it.params) ? it.params : null),
            gameId: it.gameId || 'offline',
            puzzleNum: n0(it.puzzleNum),
            puzzleId: n0(it.puzzleId),
            isBackInTime: false,
          };
          if (it.url || origin) {
            p.url = it.url || `${origin}${it.locale === 'es' ? '/es' : ''}/offline.html`;
          }
          if (it.locale) p.locale = it.locale;
          if (it.display_mode) p.display_mode = it.display_mode;
          trackEvent(it.eventName, p, it.timestamp);
        }
      } finally {
        replayingOffline = false;
      }
    });
  } finally {
    activeReplayPromises = null;
  }
  if (deliveries.length) {
    Promise.all(deliveries).then((rs) => rs.every(Boolean) && rm());
  }
  return valid.length;
}

export function clearPreConsentEvents() {
  preConsentQueue.length = 0;
  hasQueuedPageView = hasQueuedGameStart = false;
  preConsentHydrated = true;
  persistPreConsentQueue();
}

export function flushPreConsentEvents() {
  if (FootyConsent.getConsent() !== 'granted') return;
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

export function isInteractiveControlDisabled(el) {
  return (
    !el ||
    el.disabled === true ||
    !!el.hasAttribute?.('disabled') ||
    attr(el, 'aria-disabled') === 'true'
  );
}

const toggleStartListeners = (method) => {
  const doc = D();
  doc?.[method]?.('click', detectGameStart, true);
  doc?.[method]?.('keydown', detectGameStart, true);
};
export const detachGameStartListeners = () => toggleStartListeners('removeEventListener');

export function trackEvent(eventName, params = {}, queuedTimestamp = '') {
  if (SOLO_GAMEPLAY_EVENTS.has(eventName) && isPassAndPlayActive()) {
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
  const consent = FootyConsent.getConsent();
  if (consent !== 'granted') {
    if (consent === 'denied') {
      clearPreConsentEvents();
    } else if (consent === null) {
      hydratePreConsentQueue();
      const isPageView = eventName === 'page_view';
      const isStart = eventName === 'game_start';
      if (isPageView && (hasQueuedPageView || runtimeState.hasTrackedPageView)) return;
      if (isStart && (hasQueuedGameStart || runtimeState.hasTrackedGameStart)) return;
      if (preConsentQueue.length >= PRE_CONSENT_QUEUE_MAX) {
        if (!isProtectedPreConsent(eventName)) return;
        const i = preConsentQueue.findIndex((q) => !isProtectedPreConsent(q[0]));
        if (i < 0) return;
        preConsentQueue.splice(i, 1);
      }
      preConsentQueue.push([
        eventName,
        { ...params, ...resolveEventMeta(getActiveGameMetadata()) },
        queuedTimestamp || nowIso(),
      ]);
      persistPreConsentQueue();
      if (isPageView) hasQueuedPageView = true;
      if (isStart) hasQueuedGameStart = true;
    }
    return;
  }

  if (!canDispatchAnalytics()) return;

  if (eventName === 'page_view') {
    if (runtimeState.hasTrackedPageView) return;
    runtimeState.hasTrackedPageView = true;
  }

  if (eventName === 'game_start') {
    if (!replayingPriorPreConsent) {
      if (runtimeState.hasTrackedGameStart) return;
      runtimeState.hasTrackedGameStart = true;
      detachGameStartListeners();
    }
  } else if (
    !replayingPriorPreConsent &&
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

  const isOff = replayingOffline;
  const meta = isOff
    ? { gameId: 'offline', puzzleNum: 0, puzzleId: 0, isBackInTime: false }
    : getActiveGameMetadata();
  const attrCtx = getAttributionContext();
  const { urlSource } = attrCtx;
  const shareChannel = params.shareChannel || params.share_channel || '';
  const shareSurface = params.shareSurface || params.share_surface || '';
  const shareUrl = params.shareUrl || params.share_url || '';
  const locale = getActiveLocale(params);
  const displayMode = params.display_mode || getDisplayMode();

  const isDuplicate = params.isDuplicate ?? params.is_duplicate;
  const hintType = params.hintType ?? params.hint_type;
  const hintText = params.hintText ?? params.hint_text;

  let extraDetails = params.extraDetails || '';
  const path = getPathname();
  for (const [k, v] of [
    ['guide', meta.gameId === 'guides' && pathSeg2(path)],
    ['archive_date', meta.gameId === 'answers' && resolveArchiveDateSlug(path)],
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

  let cleanEventUrl = (isOff && params.url) || window.location.href;
  safeTry(() => {
    const u = new URL(cleanEventUrl);
    u.searchParams.delete('c');
    if (u.searchParams.has('league')) {
      const allLeagues = u.searchParams.getAll('league');
      const validLeagues = allLeagues.filter((v) => normalizeLeagueId(v));
      if (validLeagues.length !== allLeagues.length) {
        u.searchParams.delete('league');
        for (const v of validLeagues) u.searchParams.append('league', v);
      }
    }
    if (u.hash) {
      const hp = new URLSearchParams(u.hash.slice(1));
      if (hp.has('c')) {
        u.hash = '';
      } else if (hp.has('league')) {
        const allHashLeagues = hp.getAll('league');
        const validHashLeagues = allHashLeagues.filter((v) => normalizeLeagueId(v));
        if (validHashLeagues.length !== allHashLeagues.length) {
          hp.delete('league');
          for (const v of validHashLeagues) hp.append('league', v);
          const nextHash = hp.toString();
          u.hash = nextHash ? `#${nextHash}` : '';
        }
      }
    }
    cleanEventUrl = u.toString();
  });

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
    referrer: D()?.referrer || '',
    method: params.method || '',
    shareUrl,
    timestamp: queuedTimestamp || nowIso(),
  };

  const EXTRA_EVENT_KEYS =
    'consent_status,from_game,to_game,daily_completed,target_status,sort_rank,card_status,days_ago,streak,is_returning_player,first_visit_date,days_since_last_visit,is_returning_day,arcade_streak,session_games_completed,source_locale,target_locale,is_auto_open,duration_ms,share_surface,challenge_result,challenge_id,parent_challenge_id,retry_after_sec,retry_count,solve_time_sec,challenger_solve_time_sec,league_id,setting,value,rarity_score,rarity_tier,rarest_pick,is_live_rarity,is_replay,tie_breaker,challenger_rarity,outcome_reason,platform,install_method,cached_game_count,league_pack,lives_per_player,winner,p1_score,p2_score,reason,round_number,entry_source,shot_clock_seconds,question_count,cached_count,total_count,ready,date_key,trigger_source,surface,streak_freezes_remaining,backup_source'.split(
      ','
    );
  if (shareChannel) payload.shareChannel = shareChannel;
  if (shareSurface) payload.share_surface = shareSurface;
  if (params.slot_picks !== undefined) payload.slot_picks = params.slot_picks;
  for (const k of EXTRA_EVENT_KEYS) {
    if (params[k] !== undefined) payload[k] = params[k];
  }
  if (payload.league_id === undefined) {
    const fallbackLeague = params.leagueId ?? meta.league_id;
    if (fallbackLeague) payload.league_id = fallbackLeague;
  }
  if (payload.is_replay === undefined && (params.isReplay ?? meta.is_replay)) {
    payload.is_replay = true;
  }

  if (eventName === 'game_end') runtimeState.gameEndTrackedCount++;
  const useBeacon = !!(
    NAVIGATION_EVENTS.has(eventName) ||
    params.useBeacon ||
    params.keepalive ||
    (eventName === 'game_end' && runtimeState.forceGameEndBeacon)
  );

  // Bridge to Google Analytics 4 (gtag)
  // Skip manual page_view forwarding because gtag("config", "G-8BC1041NX3")
  // already emits an automatic GA4 page_view on every public page load.
  const gtagFn = W()?.gtag;
  if (eventName !== 'page_view' && isAnalyticsFn(gtagFn)) {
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
          if (!mode || (mode > 1 ? payload[pk] : payload[pk] !== undefined)) {
            gtagParams[toSnake(pk)] = payload[pk];
          }
        }
      }
      if (useBeacon) gtagParams.transport_type = 'beacon';
      gtagFn('event', eventName, gtagParams);
    });
  }

  enqueueAnalyticsEvent(payload, useBeacon, eventName === 'game_end' || useBeacon);
}

// Auto game start detection
function detectGameStart(e) {
  if (isPassAndPlayActive() || runtimeState.hasRestoredCompletedPuzzle) return;
  if (runtimeState.hasTrackedGameStart) return detachGameStartListeners();
  const sel = { keydown: '#guess-input', click: '#btn-more, #btn-less' }[e?.type];
  if (!sel || isInteractiveControlDisabled(e.target?.closest?.(sel))) return;
  const c = FootyConsent.getConsent();
  if (c === 'denied' || (c === null && hasQueuedGameStart)) return;
  trackEvent('game_start');
}

export const bindGameStartListeners = () => toggleStartListeners('addEventListener');

export function resolveHeaderArchiveDaysAgo(control, direction, href) {
  const h = stripQH(href);
  const m = h.match(/_d(\d+)\.html$/i);
  if (m) return +m[1];
  if (direction === 'next' && /(?:^|\/)[\w-]+\.html$/i.test(h) && !/_(?:d|p)\d+\.html$/i.test(h)) {
    return 0;
  }
  const d = getPathname().match(/_d(\d+)\.html$/i);
  const o = +W()?.DAY_OFFSET;
  const cur = d ? +d[1] : Number.isFinite(o) && o >= 0 ? o : 0;
  return direction === 'prev' ? cur + 1 : Math.max(0, cur - 1);
}

export function trackHeaderArchiveNavClick(navControl, gId, href) {
  const dir = /back|prev/.test(navControl.id) ? 'prev' : 'next';
  const daysAgo = resolveHeaderArchiveDaysAgo(navControl, dir, href);
  if (daysAgo <= 0) return;
  trackEvent('archive_replay_click', {
    game_id: gId,
    days_ago: daysAgo,
    extraDetails: `surface: header_nav | direction: ${dir}`,
  });
}

// ── Language Switcher ────────────────────────────────────
export function initLanguageSwitcher(containerId = 'lang-switcher') {
  runtimeState._initDelegatedAnalytics?.();
  if (typeof FootyI18n > 'u') return;
  const container = $id(containerId);
  if (container && !container.hasAttribute?.('data-preserve')) {
    const cur = FootyI18n.getLang?.() || (isSpanishLocale() ? 'es' : 'en');
    const mkLink = (code, active, langName, hreflang) => {
      const up = code.toUpperCase();
      const label = active ? up : `<span lang="${code}">${up}</span>`;
      const cls = active
        ? 'bg-accent/20 text-accent font-bold shadow-sm'
        : 'text-on-surface-variant hover:text-white';
      return `<a href="${FootyI18n.getCounterpartUrl(code)}" onclick="FootyI18n.setLang('${code}')" data-target-lang="${code}" class="px-2 py-0.5 rounded transition-all ${cls}" title="${FootyI18n.t(`switch_to_${code}_title`, `Switch to ${langName}`)}" hreflang="${hreflang || code}">${label}</a>`;
    };
    const sep = '<span class="text-white/20 text-[10px] select-none">|</span>';
    const showPt = Boolean(FootyI18n.hasPortugueseCounterpart?.() || cur === 'pt');
    const ptPart = showPt ? `${sep}${mkLink('pt', cur === 'pt', 'Portuguese', 'pt-BR')}` : '';
    container.innerHTML = `${mkLink('en', cur === 'en', 'English')}${sep}${mkLink('es', cur === 'es', 'Spanish')}${ptPart}`;
    for (const link of container.querySelectorAll?.('a') || []) {
      link?.addEventListener?.('click', (event) => runtimeState._handleLangSwitch?.(link, event));
    }
  }
}

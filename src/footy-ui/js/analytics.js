// Attribution, visitor/session tracking, analytics events, puzzle overrides, and language switcher
import { $id, FEEDBACK_WEBHOOK_URL, isSpanishLocale, getDisplayMode } from './core.js';
import { runtimeState } from './state.js';
import { GAMES_REGISTRY, resolveIsBackInTime } from './registry.js';
import { FootyConsent } from './consent.js';

const csv = (s) => s.split(',');
const isAnalyticsFn = (v) => typeof v === 'function';
const isAStr = (v) => typeof v === 'string';
const isAObj = (v) => !!v && typeof v === 'object';
const attr = (el, n) => el?.getAttribute?.(n) ?? null;
const stripQH = (s) => s.split(/[?#]/)[0];
const toSnake = (s) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const safeTry = (fn, fb) => {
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

const W = () => (typeof window < 'u' ? window : null);
const D = () => (typeof document < 'u' ? document : null);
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
      urlSource =
        rawC && rawC.length % 4 !== 1 && /^[\w-]{1,200}$/.test(rawC)
          ? 'challenge_link'
          : rawOc && /^[\w-]{6,24}$/.test(rawOc.trim())
            ? 'open_challenge_link'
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
const ROUTE_PREFIX_RE =
  /^\/(?:(guides|guias)|(leagues|ligas)|(answers|respuestas)|(trivia)|(clubs|clubes)|(nations|selecciones)|(play|jugar))(?:\/|$)/;
const SIMPLE_STANDALONE_ROUTES = new Set(csv('contact,about,privacy,terms,marketing,404'));

function classifyNonGameRoute(pathname) {
  let normalized = isAStr(pathname) ? trimLow(pathname) : '';
  if (!normalized) return 'lobby';
  normalized = ('/' + normalized).replace(/\/{2,}/g, '/');
  if (/^\/(?:(?:es\/)?index\.html|es\/?)?$/.test(normalized)) return 'lobby';

  const stripped = normalized.replace(/^\/es(?=\/)/, '');
  const pm = stripped.match(ROUTE_PREFIX_RE);
  if (pm) {
    return pm[1]
      ? 'guides'
      : pm[2]
        ? 'leagues'
        : pm[3]
          ? 'answers'
          : pm[4]
            ? 'trivia'
            : pm[5]
              ? 'clubs'
              : pm[6]
                ? 'nations'
                : 'play';
  }

  const key = stripped.replace(/\/+$/, '').replace(/^\/|\.html$/g, '');
  return key === 'report-bug' ? 'report_bug' : SIMPLE_STANDALONE_ROUTES.has(key) ? key : 'lobby';
}

const getPathname = () => {
  const p = W()?.location?.pathname;
  return isAStr(p) ? p : '';
};

const ARCHIVE_DATE_RE = /(?:^|\/)(?:es\/respuestas|answers)\/(\d{4}-\d{2}-\d{2})(?:\/|$|[?#])/i;

function resolveGuideSlug(pathname) {
  const m = trimLow(pathname).match(/^\/(?:es\/guias|guides)\/([a-z0-9-]+)(?:\/|$)/);
  return m && m[1] !== 'index' ? m[1] : '';
}

function resolveArchiveDateSlug(pathname) {
  return trimLow(pathname).match(ARCHIVE_DATE_RE)?.[1] || '';
}

const trimLow = (v) =>
  String(v || '')
    .trim()
    .toLowerCase();

const LEAGUE_SLUGS = new Set(
  csv('premier-league,la-liga,champions-league,serie-a,bundesliga,ligue-1,world-cup')
);
const LEAGUE_PATH_RE =
  /(?:^|\/)(?:es\/ligas|leagues)\/([a-z0-9-]+)(?:\/([a-z0-9-]+))?(?:\/(?:index\.html)?)?(?:[?#].*)?$/i;
const ES_NATION_SLUGS = {
  alemania: 'germany',
  belgica: 'belgium',
  brasil: 'brazil',
  croacia: 'croatia',
  espana: 'spain',
  'estados-unidos': 'usa',
  francia: 'france',
  inglaterra: 'england',
  italia: 'italy',
  marruecos: 'morocco',
  'paises-bajos': 'netherlands',
};

function resolveEntityHubSlug(pathname) {
  const m = trimLow(pathname).match(
    /^\/(?:es\/(?:clubes|selecciones)|(?:clubs|nations))\/([a-z0-9-]+)(?:\/|$)/
  );
  if (!m || m[1] === 'index') return '';
  return ES_NATION_SLUGS[m[1]] || m[1];
}

const ES_MODE_SLUGS = {
  'cadena-de-jugadores': 'player_chain',
  companeros: 'teammates',
  'conexion-de-clubes': 'club_connect',
  'cualquiera-menos': 'anyone_but',
  'destino-de-fichaje': 'transfer_destination',
  'esto-y-aquello': 'this_and_that',
  'jugo-con': 'played_with',
  'mas-o-menos': 'more_or_less',
  'maximos-goleadores': 'top_scorers',
  'once-inicial': 'linem_up',
  'pasaporte-fc': 'passport_fc',
  'top-fichajes': 'top_transfers',
};

const dataAttr = (el, k) =>
  trimLow(
    attr(el, `data-${k}`) || el?.dataset?.[k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
  );
const isKnownGameId = (id) => !!(id && GAMES_REGISTRY.some((g) => g.id === id));
const resolveLeagueModeSlug = (s) => {
  const m = ES_MODE_SLUGS[s] || s.replace(/-/g, '_');
  return isKnownGameId(m) ? m : '';
};

function normalizeLeagueId(raw) {
  const s = trimLow(raw);
  const mapped = s === 'mundial' ? 'world-cup' : s;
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
  if (gameIdMatch) {
    if (!/_(?:p|d)\d+\.html$/i.test(path)) {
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
    }
  } else {
    const body = D()?.body || null;
    const bodyMode = dataAttr(body, 'league-mode');
    const bodySlug = normalizeLeagueId(dataAttr(body, 'league-slug'));
    gameId = bodySlug && isKnownGameId(bodyMode) ? bodyMode : classifyNonGameRoute(path);
    leagueId = bodySlug || normalizeLeagueId(path.match(LEAGUE_PATH_RE)?.[1]);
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
  return {
    gameId,
    isBackInTime: resolveIsBackInTime(path, gameId, puzzleNum),
    locale,
    puzzleNum,
    puzzleId,
    league_id: leagueId,
    leagueSlug: hasAl ? trimLow(al.slug) : '',
    is_replay: hasAl ? !!al.isReplay : !!parsedLeague?.replay,
  };
}

export function getActiveLocale(params = {}) {
  if (isAStr(params?.locale) && trimLow(params.locale)) return trimLow(params.locale);
  const lang = safeTry(() => typeof FootyI18n < 'u' && FootyI18n.getLang?.());
  if (lang) return trimLow(lang);
  if (isEsPath(getPathname())) return 'es';
  const docLang = trimLow(D()?.documentElement?.lang);
  return docLang ? docLang.slice(0, 2) : 'en';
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
    'lobby_game_click,next_game_cta_click,all_done_hub_cta_click,league_next_puzzle_cta_click,league_hub_cta_click,league_daily_cta_click,archive_replay_click,game_suggestion_click,language_switch_click,content_cta_click,press_kit_download,outbound_social_click,pass_and_play_switch_game'
  )
);
const PRE_CONSENT_QUEUE_MAX = 20;
const PRE_CONSENT_QUEUE_KEY = 'fa_pre_consent_queue';
const PROTECTED_PRE_CONSENT_EVENTS = new Set(
  csv(
    'page_view,game_start,game_end,challenge_link_opened,challenge_completed,challenge_link_invalid,share,var_appeal,var_decision,var_error,give_up,how_to_play_auto_open'
  )
);
const isProtectedPreConsent = (e) =>
  PROTECTED_PRE_CONSENT_EVENTS.has(e) || /^(?:open_challenge|pass_and_play)_/.test(e);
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
    if (typeof clearTimeout === 'function') clearTimeout(batchFlushTimer);
    batchFlushTimer = null;
  }
}

function dispatchBatchPayload(serializedPayload, useBeacon) {
  if (
    useBeacon &&
    typeof navigator < 'u' &&
    safeTry(() => navigator.sendBeacon?.(FEEDBACK_WEBHOOK_URL, serializedPayload))
  )
    return;
  if (typeof fetch !== 'function') return;
  fetch(FEEDBACK_WEBHOOK_URL, {
    method: 'POST',
    mode: 'no-cors',
    keepalive: true,
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: serializedPayload,
  }).catch((err) => console.error('Track:', err));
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
    qKey = 'playmaker_offline_telemetry_queue';
  const items = safeTry(() => {
    if (c === 'denied') return localStorage.removeItem(qKey);
    if (c !== 'granted' || (typeof navigator < 'u' && navigator.onLine === false)) return;
    const raw = localStorage.getItem(qKey);
    if (raw) return (localStorage.removeItem(qKey), JSON.parse(raw));
  });
  if (!isAArr(items)) return 0;
  const now = Date.now(),
    n0 = (v) => (typeof v === 'number' ? v : 0),
    valid = items
      .filter(
        (it) => isAStr(it?.eventName) && it.eventName && now - Date.parse(it.timestamp) <= 6048e5
      )
      .slice(-20);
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

function isInteractiveControlDisabled(el) {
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
    ['guide', meta.gameId === 'guides' && resolveGuideSlug(path)],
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
    if (u.hash && new URLSearchParams(u.hash.slice(1)).has('c')) u.hash = '';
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
    isCorrect: params.isCorrect ?? params.correct,
    isDuplicate,
    hintType,
    hintText,
    guess: params.guess,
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
    'consent_status,from_game,to_game,daily_completed,target_status,sort_rank,card_status,days_ago,streak,is_returning_player,first_visit_date,days_since_last_visit,is_returning_day,arcade_streak,session_games_completed,source_locale,target_locale,is_auto_open,duration_ms,share_surface,challenge_result,challenge_id,solve_time_sec,challenger_solve_time_sec,league_id,setting,value,rarity_score,rarity_tier,rarest_pick,is_replay,tie_breaker,challenger_rarity,outcome_reason,platform,install_method,cached_game_count,league_pack,lives_per_player,winner,p1_score,p2_score,reason,round_number,entry_source,shot_clock_seconds,question_count,cached_count,total_count,ready,date_key,trigger_source'.split(
      ','
    );
  if (shareChannel) payload.shareChannel = shareChannel;
  if (shareSurface) payload.share_surface = shareSurface;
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

  const useBeacon = !!(NAVIGATION_EVENTS.has(eventName) || params.useBeacon || params.keepalive);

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
        ],
        [csv('step,target,isDuplicate,hintType,hintText').concat(EXTRA_EVENT_KEYS), 0],
        [csv('utmMedium,utmCampaign,utmContent,utmTerm,shareChannel,shareUrl'), 1],
      ]) {
        for (const pk of keys) {
          if (mode === undefined || (mode ? payload[pk] : payload[pk] !== undefined)) {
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
  if (
    !sel ||
    !isAnalyticsFn(e.target?.closest) ||
    isInteractiveControlDisabled(e.target.closest(sel))
  )
    return;
  const c = FootyConsent.getConsent();
  if (c === 'denied' || (c === null && hasQueuedGameStart)) return;
  trackEvent('game_start');
  if (runtimeState.hasTrackedGameStart) detachGameStartListeners();
}

export const bindGameStartListeners = () => toggleStartListeners('addEventListener');

// ── Language Switcher & Delegated CTA Tracking ───────────
let hasBoundDelegatedAnalyticsTracking = false;

function resolveLanguageSwitchTargetLocale(linkEl) {
  if (!linkEl) return '';
  const isLang = (v) => v === 'en' || v === 'es';
  const exp = (
    dataAttr(linkEl, 'target-lang') || trimLow(attr(linkEl, 'hreflang') || attr(linkEl, 'lang'))
  ).slice(0, 2);
  if (isLang(exp)) return exp;
  const m = (attr(linkEl, 'onclick') || '').match(/setLang\(\s*['"](en|es)['"]\s*\)/i);
  if (m) return m[1].toLowerCase();
  if (/(?:^|\/)es(?:\/|$)/i.test(attr(linkEl, 'href') || linkEl.href || '')) return 'es';
  const text = trimLow(linkEl.textContent);
  return isLang(text) ? text : getActiveLocale() === 'es' ? 'en' : 'es';
}

function handleLanguageSwitcherClick(linkEl, event) {
  if (!linkEl || event?.__faLangSwitchTracked) return;
  if (isAObj(event)) event.__faLangSwitchTracked = true;
  const sourceLocale = getActiveLocale();
  const targetLocale = resolveLanguageSwitchTargetLocale(linkEl);
  const meta = getActiveGameMetadata();
  trackEvent('language_switch_click', {
    gameId: meta.gameId,
    locale: sourceLocale,
    source_locale: sourceLocale,
    target_locale: targetLocale,
    extraDetails: `from: ${sourceLocale} | to: ${targetLocale}`,
  });
}

const HEADER_ARCHIVE_NAV_SELECTOR =
  '#nav-back-btn, #nav-front-btn, #prev-puzzle-btn, #next-puzzle-btn';
const HEADER_NAV_RE = /^(?:nav-(?:back|front)|(?:prev|next)-puzzle)-btn$/;

function hasCssClass(el, token) {
  if (el.classList?.contains) return el.classList.contains(token);
  return isAStr(el.className) && el.className.trim().split(/\s+/).includes(token);
}

function getControlTargetHref(el) {
  if (!el) return '';
  const raw =
    tagOf(el) === 'A'
      ? (attr(el, 'href') ?? el.href)
      : (attr(el, 'data-href') ?? el.dataset?.href ?? attr(el, 'href'));
  return String(raw ?? '').trim();
}

function isHeaderArchiveControlInactive(el) {
  if (
    isInteractiveControlDisabled(el) ||
    el.hidden ||
    el.hasAttribute?.('hidden') ||
    hasCssClass(el, 'hidden') ||
    hasCssClass(el, 'pointer-events-none')
  )
    return true;
  const h = tagOf(el) === 'A' ? getControlTargetHref(el) : 'x';
  return !h || h === '#' || /^javascript:/i.test(h);
}

function resolveHeaderArchiveDaysAgo(control, direction) {
  const h = stripQH(getControlTargetHref(control));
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

const findClosestControl = (target, selector) =>
  !target
    ? null
    : isAnalyticsFn(target.closest)
      ? target.closest(selector)
      : findAncestor(target, (node) => {
          const tag = tagOf(node);
          if (selector === '[data-copy-target]') return !!dataAttr(node, 'copy-target');
          return selector === HEADER_ARCHIVE_NAV_SELECTOR
            ? (tag === 'A' || tag === 'BUTTON') && HEADER_NAV_RE.test(node.id)
            : tag === 'A' &&
                (selector === 'a[href]'
                  ? (attr(node, 'href') ?? node.href)
                  : selector !== '#lang-switcher a' ||
                    findAncestor(
                      node.parentElement || node.parentNode,
                      (p) => p.id === 'lang-switcher'
                    ));
        });

const SOCIAL_HOST_RE =
  /(?:^|\.)(?:(instagram\.com|instagr\.am)|(tiktok\.com)|(youtube\.com|youtu\.be))$/;
const GAME_HREF_RE = /(?:^|\/)(?:es\/)?games\/([\w-]+)\.html(?:[?#].*)?$/i;
const ARCHIVE_HREF_RE = /(?:^|\/)(?:es\/)?games\/([\w-]+)_(d|p)(\d+)\.html(?:[?#].*)?$/i;
const LOBBY_HREF_RE = /^\/(?:es\/?)?(?:[?#].*)?$/i;
const PLAY_OPEN_CHALLENGE_HREF_RE =
  /(?:^|\/)(?:(?:es\/)?jugar\/reto-online|play\/online-challenge)(?:\/(?:index\.html)?)?(?:[?#].*)?$/i;
const CONTENT_CTA_ROUTES = new Set(
  csv('guides,trivia,marketing,answers,leagues,clubs,nations,play')
);
const tagOf = (el) => String(el?.tagName || '').toUpperCase();
const getAnswersSurface = () =>
  `answers_${resolveArchiveDateSlug(getPathname()) ? 'archive' : 'hub'}`;
const matchDailyGame = (h) => {
  const m = h.match(GAME_HREF_RE);
  return m && !/_(?:d|p)\d+$/i.test(m[1]) ? m[1] : '';
};

function findAncestor(el, pred) {
  for (let n = el, g = 0; n && g < 16; n = n.parentElement || n.parentNode, g++) {
    if (pred(n)) return n;
  }
  return null;
}

const resolveSocialPlatform = (href) =>
  /^https?:\/\//i.test(href)
    ? safeTry(() => {
        const m = trimLow(new URL(href).hostname).match(SOCIAL_HOST_RE);
        return m ? (m[1] ? 'instagram' : m[2] ? 'tiktok' : 'youtube') : '';
      }, '')
    : '';

export function initDelegatedAnalyticsTracking() {
  if (hasBoundDelegatedAnalyticsTracking) return;
  const doc = D();
  const delegateRoot = doc?.body?.addEventListener ? doc.body : doc?.addEventListener ? doc : null;
  if (!delegateRoot) return;
  hasBoundDelegatedAnalyticsTracking = true;

  delegateRoot.addEventListener(
    'click',
    (event) => {
      const target = event?.target;
      if (!target) return;

      const langLink = findClosestControl(target, '#lang-switcher a');
      if (langLink) return handleLanguageSwitcherClick(langLink, event);

      const meta = getActiveGameMetadata();
      const gId = meta.gameId;
      const trackFrom = (ev, target, surface, rest) =>
        trackEvent(ev, { from_game: gId, target, extraDetails: `surface: ${surface}`, ...rest });
      const anchor = findClosestControl(target, 'a[href]');
      if (anchor) {
        if (hasCssClass(anchor, 'fa-suggestion-card') || anchor.matches?.('.fa-suggestion-card')) {
          return;
        }
        const href = getControlTargetHref(anchor);
        const social = resolveSocialPlatform(href);
        if (social) {
          return trackFrom('outbound_social_click', social, `${gId} | platform: ${social}`, {
            method: 'outbound_social',
          });
        }

        if (
          gId === 'lobby' &&
          findAncestor(anchor, (n) =>
            /^explor[ae]-(?:l(?:eagues|igas)|ent(?:ities|idades))$/.test(n.id)
          )
        ) {
          const pn = '/' + stripQH(href).replace(/^(?:https?:\/\/[^/?#]+)?\/+/i, '');
          const lg = normalizeLeagueId(pn.match(LEAGUE_PATH_RE)?.[1]);
          const gs = !lg && resolveGuideSlug(pn);
          const es = !lg && !gs && resolveEntityHubSlug(pn);
          const rt = !lg && !gs && !es ? classifyNonGameRoute(pn) : '';
          const exploreTarget =
            lg ||
            es ||
            (gs
              ? { 'juegos-wordle-futbol': 'football-wordle-games', 'como-jugar': 'how-to-play' }[
                  gs
                ] || gs
              : /^(?:leagues|trivia|answers|clubs|nations)$/.test(rt)
                ? rt
                : '');
          if (exploreTarget) {
            return trackFrom('content_cta_click', exploreTarget, 'lobby_explore', {
              method: 'lobby_explore_grid',
              ...(lg ? { league_id: lg } : {}),
            });
          }
        }

        if (gId === 'answers') {
          const surface = getAnswersSurface();
          const m = href.match(ARCHIVE_HREF_RE);
          if (m) {
            const n = +m[3];
            return trackEvent('archive_replay_click', {
              game_id: m[1],
              extraDetails: `surface: ${surface}`,
              ...(m[2].toLowerCase() === 'd' ? { days_ago: n } : { puzzleNum: n }),
            });
          }
          const archiveTarget = resolveArchiveDateSlug(href);
          if (archiveTarget) {
            return trackFrom('content_cta_click', archiveTarget, surface, {
              method: 'archive_date_nav',
            });
          }
        }

        if (gId === 'leagues') {
          const gm = href.match(GAME_HREF_RE);
          const qm = gm && href.split('#')[0].match(/[?&]league=([a-z0-9-]+)/i);
          const cm = !qm && href.match(LEAGUE_PATH_RE);
          if (qm || cm?.[2]) {
            const ag = cm && dataAttr(anchor, 'game-id');
            const toGame = qm
              ? gm[1]
              : isKnownGameId(ag)
                ? ag
                : resolveLeagueModeSlug(cm[2].toLowerCase());
            const lg =
              (qm
                ? normalizeLeagueId(qm[1])
                : normalizeLeagueId(dataAttr(anchor, 'league-slug')) || normalizeLeagueId(cm[1])) ||
              meta.league_id;
            if (toGame && lg) {
              return trackEvent('league_hub_game_click', {
                from_game: 'leagues',
                to_game: toGame,
                league_id: lg,
                useBeacon: true,
                extraDetails: `surface: league_hub | league: ${lg}`,
              });
            }
          }
        }

        if (gId === 'marketing') {
          if (anchor.hasAttribute?.('download') || attr(anchor, 'download') != null) {
            const asset = stripQH(href).split('/').pop() || '';
            if (asset) {
              return trackFrom(
                'press_kit_download',
                asset,
                `marketing_press_kit | asset: ${asset}`,
                {
                  method: 'download',
                }
              );
            }
          }
          if (PLAY_OPEN_CHALLENGE_HREF_RE.test(href)) {
            return trackFrom('content_cta_click', 'open_challenge', 'marketing_hero_cta', {
              to_game: 'play',
              method: 'marketing_hero_cta',
            });
          }
        }

        if (CONTENT_CTA_ROUTES.has(gId)) {
          const isBreadcrumb = !!findAncestor(
            anchor,
            (n) => tagOf(n) === 'NAV' && /breadcrumb|ruta/i.test(attr(n, 'aria-label') || '')
          );
          const dailyGame = matchDailyGame(href);
          const lm = !dailyGame && !isBreadcrumb && href.match(LEAGUE_PATH_RE);
          const leagueModeGame = lm?.[2] ? resolveLeagueModeSlug(lm[2].toLowerCase()) : '';
          const leagueModeId = leagueModeGame ? normalizeLeagueId(lm[1]) : '';
          const toGame =
            dailyGame ||
            (leagueModeGame && leagueModeId ? leagueModeGame : '') ||
            (LOBBY_HREF_RE.test(href) &&
            !isBreadcrumb &&
            findAncestor(anchor, (n) => tagOf(n) === 'MAIN')
              ? 'lobby'
              : '');
          if (toGame) {
            return trackFrom(
              'content_cta_click',
              toGame,
              `${gId}_cta${toGame === 'lobby' ? ' | cta: lobby_hero' : ''}`,
              { to_game: toGame, ...(leagueModeId ? { league_id: leagueModeId } : {}) }
            );
          }
        }
      }

      if (gId === 'marketing') {
        const copyBtn = findClosestControl(target, '[data-copy-target]');
        if (copyBtn && !isInteractiveControlDisabled(copyBtn)) {
          const copyTarget = dataAttr(copyBtn, 'copy-target');
          if (copyTarget) {
            return trackFrom(
              'press_snippet_copy',
              copyTarget,
              `marketing_press_kit | snippet: ${copyTarget}`,
              {
                method: 'copy_button',
              }
            );
          }
        }
      }

      if (!GAME_HREF_RE.test(getPathname())) return;

      const navControl = findClosestControl(target, HEADER_ARCHIVE_NAV_SELECTOR);
      if (!navControl || isHeaderArchiveControlInactive(navControl) || event?.__faArchiveTracked)
        return;
      if (isAObj(event)) event.__faArchiveTracked = true;

      const dir = /back|prev/.test(navControl.id) ? 'prev' : 'next';
      const daysAgo = resolveHeaderArchiveDaysAgo(navControl, dir);
      if (daysAgo <= 0) return;
      trackEvent('archive_replay_click', {
        game_id: gId,
        days_ago: daysAgo,
        extraDetails: `surface: header_nav | direction: ${dir}`,
      });
    },
    true
  );

  delegateRoot.addEventListener(
    'toggle',
    (event) => {
      const d = event?.target;
      if (tagOf(d) !== 'DETAILS' || d.open !== true || hasCssClass(d, 'fa-faq')) return;
      const meta = getActiveGameMetadata();
      const gId = meta.gameId;
      if (gId === 'leagues' && dataAttr(d, 'quiz-crawlable') === 'true') {
        const lg = meta.league_id || normalizeLeagueId(getPathname().match(LEAGUE_PATH_RE)?.[1]);
        if (lg) {
          return trackEvent('spoiler_reveal', {
            from_game: 'leagues',
            league_id: lg,
            target: lg,
            method: 'details_toggle',
            extraDetails: `surface: league_quiz | league: ${lg}`,
          });
        }
        return;
      }
      const cls =
        gId === 'answers' && hasCssClass(d, 'fa-adetails')
          ? 'fa-acard'
          : gId === 'trivia'
            ? 'fa-qcard'
            : '';
      const card = cls && findAncestor(d, (n) => tagOf(n) === 'ARTICLE' && hasCssClass(n, cls));
      for (const a of card?.querySelectorAll?.('a[href]') || []) {
        const mode = matchDailyGame(getControlTargetHref(a));
        if (mode) {
          return trackEvent('spoiler_reveal', {
            from_game: gId,
            to_game: mode,
            target: mode,
            method: 'details_toggle',
            extraDetails: `surface: ${gId === 'answers' ? getAnswersSurface() : 'trivia_hub'}`,
          });
        }
      }
    },
    true
  );
}

export function initLanguageSwitcher(containerId = 'lang-switcher') {
  initDelegatedAnalyticsTracking();
  if (typeof FootyI18n > 'u') return;
  const container = $id(containerId);
  if (container && !container.hasAttribute?.('data-preserve')) {
    const isEs = isSpanishLocale();
    const mkLink = (code, active, title) => {
      const up = code.toUpperCase();
      const label = active ? up : `<span lang="${code}">${up}</span>`;
      const cls = active
        ? 'bg-accent/20 text-accent font-bold shadow-sm'
        : 'text-on-surface-variant hover:text-white';
      return `<a href="${FootyI18n.getCounterpartUrl(code)}" onclick="FootyI18n.setLang('${code}')" data-target-lang="${code}" class="px-2 py-0.5 rounded transition-all ${cls}" title="${title}" hreflang="${code}">${label}</a>`;
    };
    container.innerHTML = `${mkLink('en', !isEs, FootyI18n.t('switch_to_en_title', 'Switch to English'))}<span class="text-white/20 text-[10px] select-none">|</span>${mkLink('es', isEs, FootyI18n.t('switch_to_es_title', 'Switch to Spanish'))}`;
    for (const link of container.querySelectorAll?.('a') || []) {
      link?.addEventListener?.('click', (event) => handleLanguageSwitcherClick(link, event));
    }
  }
}

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log('=== Testing Centralized Onboarding Controller & Visual Rules Registry ===');

const ROOT_DIR = path.join(__dirname, '..');
const I18N_CODE = fs.readFileSync(path.join(ROOT_DIR, 'games', 'footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(ROOT_DIR, 'games', 'footy-ui.js'), 'utf8');

function createDomHarness({
  pathname = '/games/anyone_but.html',
  search = '',
  lang = 'en',
  gameIdAttr = null,
  windowGameId = undefined,
  initialStorage = {},
  consent = 'granted',
  hostname = 'playmaker.best',
  footyLeagueMode = undefined,
} = {}) {
  const store = new Map(Object.entries(initialStorage));
  if (consent) {
    store.set('playmaker_cookie_consent', consent);
  }
  const sessionStore = new Map();
  const mockById = new Map();
  const docListeners = {};
  const fetchCalls = [];
  const gtagCalls = [];
  let activeElement = null;

  function makeClassList(initial = []) {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (set.has(c)) {
            set.delete(c);
            return false;
          }
          set.add(c);
          return true;
        }
        if (force) set.add(c);
        else set.delete(c);
        return force;
      },
      toArray: () => Array.from(set),
    };
  }

  function createEl(id, tagName = 'div', classes = []) {
    const attrs = {};
    const listeners = {};
    let _innerHTML = '';
    const el = {
      id,
      tagName: tagName.toUpperCase(),
      style: { setProperty: () => {} },
      dataset: {},
      classList: makeClassList(classes),
      children: [],
      parentNode: null,
      disabled: false,
      isConnected: true,
      textContent: '',
      get firstElementChild() {
        return el.children[0] || null;
      },
      get innerHTML() {
        return _innerHTML;
      },
      set innerHTML(val) {
        _innerHTML = String(val);
        const idRe = /<([a-zA-Z0-9-]+)[^>]*\bid="([^"]+)"/g;
        let m;
        while ((m = idRe.exec(_innerHTML)) !== null) {
          if (!mockById.has(m[2])) {
            const child = createEl(m[2], m[1]);
            el.appendChild(child);
          }
        }
      },
      focus: () => {
        activeElement = el;
      },
      setAttribute: (k, v) => {
        attrs[k] = String(v);
        if (k === 'id') {
          el.id = String(v);
          mockById.set(el.id, el);
        }
      },
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      removeAttribute: (k) => {
        delete attrs[k];
      },
      hasAttribute: (k) => k in attrs,
      appendChild: (child) => {
        child.parentNode = el;
        el.children.push(child);
        if (child.id) mockById.set(child.id, child);
        return child;
      },
      insertBefore: (newNode, refNode) => {
        newNode.parentNode = el;
        const idx = el.children.indexOf(refNode);
        if (idx === -1) el.children.push(newNode);
        else el.children.splice(idx, 0, newNode);
        if (newNode.id) mockById.set(newNode.id, newNode);
        return newNode;
      },
      remove: () => {
        if (el.parentNode) {
          el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
        }
      },
      contains: (target) => {
        if (target === el) return true;
        return el.children.some((c) => c.contains && c.contains(target));
      },
      querySelector: (sel) => {
        if (sel === ':scope > div') {
          return el.children.find((c) => c.tagName === 'DIV') || null;
        }
        return el.querySelectorAll(sel)[0] || null;
      },
      querySelectorAll: (sel) => {
        const parts = sel.split(',').map((s) => s.trim());
        const results = [];
        function matches(node) {
          return parts.some((p) => {
            if (p.startsWith('#')) return node.id === p.slice(1);
            if (p.startsWith('.')) return node.classList.contains(p.slice(1));
            if (p.startsWith('[')) {
              const m = p.match(/^\[([^=\]]+)(?:="([^"]*)")?\]$/);
              if (!m) return false;
              const attrVal = node.getAttribute(m[1]);
              return m[2] !== undefined ? attrVal === m[2] : attrVal !== null;
            }
            if (p.startsWith('button')) return node.tagName === 'BUTTON' && !node.disabled;
            return node.tagName === p.toUpperCase();
          });
        }
        function walk(node) {
          for (const child of node.children) {
            if (matches(child)) results.push(child);
            walk(child);
          }
        }
        walk(el);
        return results;
      },
      addEventListener: (evt, handler) => {
        if (!listeners[evt]) listeners[evt] = [];
        listeners[evt].push(handler);
      },
      removeEventListener: (evt, handler) => {
        if (!listeners[evt]) return;
        listeners[evt] = listeners[evt].filter((h) => h !== handler);
      },
      _dispatch: (evt, eventObj = {}) => {
        eventObj.target = eventObj.target || el;
        (listeners[evt] || []).forEach((h) => h(eventObj));
      },
    };
    if (el.id) mockById.set(el.id, el);
    return el;
  }

  const body = createEl('body', 'body');
  const main = createEl('main', 'main');
  const htpBtn = createEl('how-to-play-btn', 'button');
  main.appendChild(htpBtn);
  body.appendChild(main);

  if (gameIdAttr) {
    const sugg = createEl('fa-game-suggestions', 'section');
    sugg.setAttribute('data-current-game', gameIdAttr);
    main.appendChild(sugg);
  }

  const htpModal = createEl('how-to-play-modal', 'div', ['hidden']);
  const htpCard = createEl('', 'div');
  const htpClose1 = createEl('close-how-to-play-btn', 'button');
  const htpTitle = createEl('how-to-play-title', 'h3');
  htpTitle.textContent = lang === 'es' ? 'CÓMO JUGAR' : 'HOW TO PLAY';
  const legacyText = createEl('', 'div');
  legacyText.textContent = 'Legacy text';
  const htpClose2 = createEl('close-how-to-play-btn2', 'button');
  htpClose2.textContent = lang === 'es' ? 'ENTENDIDO' : 'GOT IT';
  htpCard.appendChild(htpClose1);
  htpCard.appendChild(htpTitle);
  htpCard.appendChild(legacyText);
  htpCard.appendChild(htpClose2);
  htpModal.appendChild(htpCard);
  body.appendChild(htpModal);

  const win = {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    requestAnimationFrame: (cb) => cb(),
    GAME_ID: windowGameId,
    FootyLeagueMode: footyLeagueMode,
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v));
      },
      removeItem: (k) => {
        store.delete(k);
      },
    },
    sessionStorage: {
      getItem: (k) => (sessionStore.has(k) ? sessionStore.get(k) : null),
      setItem: (k, v) => {
        sessionStore.set(k, String(v));
      },
      removeItem: (k) => {
        sessionStore.delete(k);
      },
    },
    gtag: (...args) => {
      gtagCalls.push(args);
    },
    location: {
      hostname,
      search,
      pathname,
      href: `https://${hostname}${pathname}${search}`,
    },
  };

  const doc = {
    readyState: 'complete',
    documentElement: { lang, style: { setProperty: () => {} } },
    body,
    get activeElement() {
      return activeElement;
    },
    set activeElement(v) {
      activeElement = v;
    },
    getElementById: (id) => mockById.get(id) || null,
    createElement: (tag) => createEl('', tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (evt, handler) => {
      if (!docListeners[evt]) docListeners[evt] = [];
      docListeners[evt].push(handler);
    },
    removeEventListener: () => {},
    _dispatch: (evt, eventObj = {}) => {
      eventObj.target = eventObj.target || activeElement || body;
      (docListeners[evt] || []).forEach((h) => h(eventObj));
    },
  };

  global.window = win;
  global.document = doc;
  Object.defineProperty(global, 'navigator', {
    value: { userAgent: 'Mozilla/5.0' },
    configurable: true,
    writable: true,
  });
  global.location = win.location;
  global.localStorage = win.localStorage;
  global.sessionStorage = win.sessionStorage;
  global.gtag = win.gtag;
  global.fetch = (url, opts = {}) => {
    let payload = null;
    try {
      payload = opts && opts.body ? JSON.parse(opts.body) : null;
    } catch (_) {}
    if (payload && payload.type === 'analytics_batch' && Array.isArray(payload.events)) {
      for (const ev of payload.events) {
        fetchCalls.push({ url, payload: ev });
      }
    } else {
      fetchCalls.push({ url, payload });
    }
    return Promise.resolve({
      ok: true,
      text: () => Promise.resolve('{}'),
      json: () => Promise.resolve({}),
    });
  };

  eval(I18N_CODE);
  global.FootyI18n = win.FootyI18n;
  eval(UI_CODE);

  return {
    FootyUI: win.FootyUI,
    doc,
    win,
    store,
    sessionStore,
    htpBtn,
    htpModal,
    htpCard,
    htpClose1,
    htpClose2,
    legacyText,
    fetchCalls,
    gtagCalls,
  };
}

// ── Test 1: ONBOARDING_REGISTRY covers all 11 games with exact lives, VAR, EN/ES rules & examples ──
{
  const h = createDomHarness({ pathname: '/games/anyone_but.html' });
  const gamesJson = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'games.json'), 'utf8'));
  const reg = h.FootyUI.ONBOARDING_REGISTRY;
  assert(reg && typeof reg === 'object', 'ONBOARDING_REGISTRY must be exported on FootyUI');

  for (const g of gamesJson) {
    const entry = reg[g.id];
    assert(entry, `ONBOARDING_REGISTRY missing entry for ${g.id}`);
    assert.strictEqual(
      entry.initialLives,
      g.initialLives,
      `${g.id}: initialLives mismatch (${entry.initialLives} vs ${g.initialLives})`
    );
    assert.strictEqual(
      Boolean(entry.hasVar),
      Boolean(g.supportsVar),
      `${g.id}: hasVar mismatch (${entry.hasVar} vs ${g.supportsVar})`
    );
    assert(entry.example && entry.example.kind, `${g.id}: missing visual example descriptor`);
    assert(Array.isArray(entry.rules.en) && entry.rules.en.length === 3, `${g.id}: 3 EN rules`);
    assert(Array.isArray(entry.rules.es) && entry.rules.es.length === 3, `${g.id}: 3 ES rules`);
  }
  assert.strictEqual(reg.club_connect.initialLives, 3, 'club_connect must have 3 lives');
  assert.strictEqual(reg.top_scorers.initialLives, 6, 'top_scorers must have 6 lives');
  assert.strictEqual(reg.anyone_but.initialLives, 5, 'anyone_but must have 5 lives');
  assert.strictEqual(reg.anyone_but.hasVar, true, 'anyone_but must have VAR enabled');
  console.log('✓ Test 1 passed: ONBOARDING_REGISTRY covers all 11 modes with accurate metadata');
}

// ── Test 2: First-visit auto-open, visual hydration, analytics event, and dismissal persistence ──
{
  const h = createDomHarness({ pathname: '/games/anyone_but.html', lang: 'en' });
  assert(!h.htpModal.classList.contains('hidden'), 'First visit must auto-open #how-to-play-modal');
  assert(h.legacyText.classList.contains('hidden'), 'Legacy text body should be hidden');
  const bodyHost = h.htpCard.querySelector('[data-htp-body="true"]');
  assert(bodyHost, 'Hydrated onboarding body host must exist');
  assert(bodyHost.innerHTML.includes('5 LIVES'), 'Must render 5 LIVES badge');
  assert(bodyHost.innerHTML.includes('VAR APPEALS ON'), 'Must render VAR APPEALS ON badge');
  assert(
    bodyHost.innerHTML.includes('EXCLUDED: Cristiano Ronaldo'),
    'Must render visual excluded star example'
  );
  assert(bodyHost.innerHTML.includes('Multi-Hit'), 'Must render multi-hit crossover caption');

  h.FootyUI.flushAnalyticsBatch();
  const autoEvents = h.fetchCalls.filter(
    (c) => c.payload && c.payload.eventName === 'how_to_play_auto_open'
  );
  assert.strictEqual(
    autoEvents.length,
    1,
    'Must emit how_to_play_auto_open on first-visit auto-open'
  );

  // Dismiss via GOT IT button -> persists seen flag
  h.htpClose2._dispatch('click');
  assert(h.htpModal.classList.contains('hidden'), 'GOT IT button must close modal');
  assert.strictEqual(
    h.store.get('footy_v2_anyone_but_htp_seen'),
    '1',
    'Dismissal must persist footy_v2_anyone_but_htp_seen'
  );

  // Manual re-open via #how-to-play-btn emits how_to_play_open (not auto_open)
  h.htpBtn._dispatch('click');
  h.FootyUI.flushAnalyticsBatch();
  assert(!h.htpModal.classList.contains('hidden'), 'Manual button must re-open modal');
  const manualEvents = h.fetchCalls.filter(
    (c) => c.payload && c.payload.eventName === 'how_to_play_open'
  );
  assert.strictEqual(manualEvents.length, 1, 'Manual click must emit how_to_play_open');

  // Escape closes modal
  h.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} });
  assert(h.htpModal.classList.contains('hidden'), 'Escape must close modal');
  console.log('✓ Test 2 passed: First-visit auto-open, visual rendering, analytics, and dismissal');
}

// ── Test 3: Dismissal via close button, backdrop click, and reload suppression ──
{
  const hBackdrop = createDomHarness({ pathname: '/games/club_connect.html', lang: 'en' });
  assert(
    !hBackdrop.htpModal.classList.contains('hidden'),
    'Club Connect auto-opens on first visit'
  );
  const bodyHost = hBackdrop.htpCard.querySelector('[data-htp-body="true"]');
  assert(bodyHost.innerHTML.includes('3 LIVES'), 'Club Connect must show 3 LIVES badge');
  assert(bodyHost.innerHTML.includes('VAR APPEALS ON'), 'Club Connect must show VAR badge');

  hBackdrop.htpModal._dispatch('click', { target: hBackdrop.htpModal });
  assert(hBackdrop.htpModal.classList.contains('hidden'), 'Backdrop click closes modal');
  assert.strictEqual(
    hBackdrop.store.get('footy_v2_club_connect_htp_seen'),
    '1',
    'Backdrop dismissal persists seen flag'
  );

  // Simulate page reload with seen flag set
  const hReload = createDomHarness({
    pathname: '/games/club_connect.html',
    lang: 'en',
    initialStorage: { footy_v2_club_connect_htp_seen: '1' },
  });
  assert(
    hReload.htpModal.classList.contains('hidden'),
    'Reload after dismissal must NOT auto-open'
  );
  console.log('✓ Test 3 passed: Club Connect 3 LIVES, backdrop dismissal, and reload suppression');
}

// ── Test 4: Returning-player suppression via FootyStorage (played > 0 or active in-progress) ──
{
  const hPlayed = createDomHarness({
    pathname: '/games/passport_fc.html',
    initialStorage: {
      footy_v2_passport_fc: JSON.stringify({ played: 2, won: 1, streak: 1, history: {} }),
    },
  });
  assert(
    hPlayed.htpModal.classList.contains('hidden'),
    'Returning player with played > 0 must NOT see auto-open modal'
  );

  const today = new Date().toISOString().slice(0, 10);
  const hInProg = createDomHarness({
    pathname: '/games/passport_fc.html',
    initialStorage: {
      footy_v2_passport_fc_inprogress: JSON.stringify({
        date: today,
        puzzleNum: 10,
        state: { lives: 4 },
      }),
    },
  });
  assert(
    hInProg.htpModal.classList.contains('hidden'),
    'Player with active in-progress puzzle must NOT see auto-open modal'
  );
  console.log('✓ Test 4 passed: Returning-player suppression (played > 0 and in-progress)');
}

// ── Test 5: Game ID resolution priority (#fa-game-suggestions, window.GAME_ID, Back-in-Time ES path) ──
{
  const hAttr = createDomHarness({
    pathname: '/custom-route.html',
    gameIdAttr: 'top_scorers',
  });
  assert.strictEqual(hAttr.FootyUI.resolveOnboardingGameId(), 'top_scorers');
  const bodyHost = hAttr.htpCard.querySelector('[data-htp-body="true"]');
  assert(bodyHost.innerHTML.includes('6 LIVES'), 'Top Scorers must render 6 LIVES badge');

  const hWin = createDomHarness({
    pathname: '/custom-route.html',
    windowGameId: 'linem_up',
  });
  assert.strictEqual(hWin.FootyUI.resolveOnboardingGameId(), 'linem_up');

  const hEsBit = createDomHarness({
    pathname: '/es/games/anyone_but_d3.html',
    lang: 'es',
  });
  assert.strictEqual(hEsBit.FootyUI.resolveOnboardingGameId(), 'anyone_but');
  const esBody = hEsBit.htpCard.querySelector('[data-htp-body="true"]');
  assert(esBody.innerHTML.includes('5 VIDAS'), 'Spanish page must render 5 VIDAS badge');
  assert(
    esBody.innerHTML.includes('APELACIÓN VAR ACTIVA'),
    'Spanish page must render APELACIÓN VAR ACTIVA badge'
  );
  assert(
    esBody.innerHTML.includes('EXCLUIDO: Cristiano Ronaldo'),
    'Spanish page must localize mini-board example'
  );
  console.log('✓ Test 5 passed: Game ID resolution & Spanish localization verified');
}

// ── Test 6: Pre-consent (consent = null) auto-open & close across all 4 paths, then grant replays in order ──
{
  const closeActions = [
    ['cta_button', (h) => h.htpClose2._dispatch('click')],
    ['close_button', (h) => h.htpClose1._dispatch('click')],
    ['backdrop', (h) => h.htpModal._dispatch('click', { target: h.htpModal })],
    ['escape', (h) => h.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} })],
  ];

  for (const [expectedMethod, triggerClose] of closeActions) {
    const h = createDomHarness({
      pathname: '/games/anyone_but.html',
      lang: 'en',
      consent: null,
    });
    assert(
      !h.htpModal.classList.contains('hidden'),
      `Pre-consent (${expectedMethod}): #how-to-play-modal must auto-open`
    );
    assert.strictEqual(
      h.fetchCalls.length,
      0,
      `Pre-consent (${expectedMethod}): auto-open must trigger zero fetch calls`
    );
    assert.strictEqual(
      h.gtagCalls.filter((c) => c[0] === 'event').length,
      0,
      `Pre-consent (${expectedMethod}): auto-open must trigger zero gtag events`
    );
    assert.strictEqual(
      h.store.get('footy_visitor_id'),
      undefined,
      `Pre-consent (${expectedMethod}): must not write footy_visitor_id`
    );
    assert.strictEqual(
      h.sessionStore.get('footy_session_id'),
      undefined,
      `Pre-consent (${expectedMethod}): must not write footy_session_id`
    );

    triggerClose(h);
    assert(
      h.htpModal.classList.contains('hidden'),
      `Pre-consent (${expectedMethod}): dismissal must hide modal`
    );
    assert.strictEqual(
      h.store.get('footy_v2_anyone_but_htp_seen'),
      '1',
      `Pre-consent (${expectedMethod}): dismissal must persist seen flag`
    );
    assert.strictEqual(
      h.fetchCalls.length,
      0,
      `Pre-consent (${expectedMethod}): dismissal must trigger zero fetch calls`
    );
    assert.strictEqual(
      h.gtagCalls.filter((c) => c[0] === 'event').length,
      0,
      `Pre-consent (${expectedMethod}): dismissal must trigger zero gtag events`
    );

    h.FootyUI.FootyConsent.setConsent('granted');
    const webhookNames = h.fetchCalls.map((c) => c.payload && c.payload.eventName);
    assert.deepStrictEqual(
      webhookNames,
      ['page_view', 'how_to_play_auto_open', 'how_to_play_close', 'cookie_consent_decision'],
      `Grant after pre-consent (${expectedMethod}) must replay events in chronological order`
    );

    const closeWebhook = h.fetchCalls[2].payload;
    assert.strictEqual(closeWebhook.method, expectedMethod);
    assert.strictEqual(closeWebhook.is_auto_open, true);
    assert.strictEqual(typeof closeWebhook.duration_ms, 'number');
    assert(closeWebhook.duration_ms >= 0, 'duration_ms must be non-negative');
    assert.strictEqual(closeWebhook.gameId, 'anyone_but');

    const gtagEvents = h.gtagCalls.filter((c) => c[0] === 'event');
    assert.deepStrictEqual(
      gtagEvents.map((c) => c[1]),
      ['how_to_play_auto_open', 'how_to_play_close', 'cookie_consent_decision'],
      `GA4 gtag after grant (${expectedMethod}) must receive replayed events without duplicate page_view`
    );
    const closeGtagParams = gtagEvents[1][2];
    assert.strictEqual(closeGtagParams.method, expectedMethod);
    assert.strictEqual(closeGtagParams.is_auto_open, true);
    assert.strictEqual(typeof closeGtagParams.duration_ms, 'number');
    assert(closeGtagParams.duration_ms >= 0, 'gtag duration_ms must be non-negative');
  }
  console.log(
    '✓ Test 6 passed: Pre-consent auto-open & dismissal across all 4 paths stay silent until grant, then replay in order'
  );
}

// ── Test 7: Pre-consent deny clears RAM queue and subsequent grant does not replay pre-denial events ──
{
  const h = createDomHarness({
    pathname: '/games/club_connect.html',
    lang: 'en',
    consent: null,
  });
  assert(!h.htpModal.classList.contains('hidden'), 'Modal auto-opens before consent');
  h.htpClose2._dispatch('click');
  assert.strictEqual(h.fetchCalls.length, 0);

  h.FootyUI.FootyConsent.setConsent('denied');
  assert.strictEqual(h.fetchCalls.length, 0, 'setConsent("denied") must send zero webhook calls');
  assert.strictEqual(
    h.gtagCalls.filter((c) => c[0] === 'event').length,
    0,
    'setConsent("denied") must send zero gtag events'
  );

  h.FootyUI.FootyConsent.setConsent('granted');
  const webhookNames = h.fetchCalls.map((c) => c.payload && c.payload.eventName);
  assert.deepStrictEqual(
    webhookNames,
    ['page_view', 'cookie_consent_decision'],
    'Grant after prior denial must NOT replay pre-denial onboarding events'
  );
  console.log(
    '✓ Test 7 passed: setConsent("denied") clears pre-consent queue so later grant never replays pre-denial events'
  );
}

// ── Test 8: Manual opens under granted consent emit how_to_play_open & how_to_play_close (is_auto_open: false) for all 4 methods ──
{
  const h = createDomHarness({
    pathname: '/games/passport_fc.html',
    lang: 'en',
    consent: 'granted',
    initialStorage: { footy_v2_passport_fc_htp_seen: '1' },
  });
  assert(h.htpModal.classList.contains('hidden'), 'Seen flag suppresses auto-open');

  const paths = [
    ['close_button', () => h.htpClose1._dispatch('click')],
    ['cta_button', () => h.htpClose2._dispatch('click')],
    ['backdrop', () => h.htpModal._dispatch('click', { target: h.htpModal })],
    ['escape', () => h.doc._dispatch('keydown', { key: 'Escape', preventDefault: () => {} })],
  ];

  for (const [method, triggerClose] of paths) {
    h.FootyUI.flushAnalyticsBatch();
    h.fetchCalls.length = 0;
    h.gtagCalls.length = 0;

    h.htpBtn._dispatch('click');
    triggerClose();
    h.FootyUI.flushAnalyticsBatch();

    const webhookNames = h.fetchCalls.map((c) => c.payload && c.payload.eventName);
    assert.deepStrictEqual(
      webhookNames,
      ['how_to_play_open', 'how_to_play_close'],
      `Manual open + ${method} close must emit how_to_play_open and how_to_play_close`
    );
    const closePayload = h.fetchCalls[1].payload;
    assert.strictEqual(closePayload.method, method);
    assert.strictEqual(closePayload.is_auto_open, false);
    assert.strictEqual(typeof closePayload.duration_ms, 'number');
    assert(closePayload.duration_ms >= 0);

    const closeGtag = h.gtagCalls.find((c) => c[0] === 'event' && c[1] === 'how_to_play_close');
    assert(closeGtag, `GA4 gtag must receive how_to_play_close for ${method}`);
    assert.strictEqual(closeGtag[2].method, method);
    assert.strictEqual(closeGtag[2].is_auto_open, false);
    assert.strictEqual(typeof closeGtag[2].duration_ms, 'number');
    assert(closeGtag[2].duration_ms >= 0);

    // Triggering close while modal is already hidden must emit zero additional events
    h.fetchCalls.length = 0;
    h.gtagCalls.length = 0;
    triggerClose();
    assert.strictEqual(
      h.fetchCalls.length,
      0,
      `Repeated ${method} close when hidden must emit zero webhook events`
    );
    assert.strictEqual(
      h.gtagCalls.filter((c) => c[0] === 'event').length,
      0,
      `Repeated ${method} close when hidden must emit zero gtag events`
    );
  }
  console.log(
    '✓ Test 8 passed: Manual opens emit how_to_play_open and all 4 close paths emit how_to_play_close (is_auto_open: false)'
  );
}

// ── Test 9: Permalink _p{N}.html URL resolves gameId without DOM or window overrides ──
{
  const hPerm = createDomHarness({
    pathname: '/games/anyone_but_p42.html',
    lang: 'en',
    gameIdAttr: null,
    windowGameId: undefined,
  });
  assert.strictEqual(
    hPerm.FootyUI.resolveOnboardingGameId(),
    'anyone_but',
    'resolveOnboardingGameId() must strip _p42 suffix and return anyone_but'
  );
  const bodyHost = hPerm.htpCard.querySelector('[data-htp-body="true"]');
  assert(bodyHost, 'Permalink route must hydrate visual onboarding modal');
  assert(bodyHost.innerHTML.includes('5 LIVES'), 'Permalink route must render anyone_but rules');
  console.log('✓ Test 9 passed: Permalink _p42 URL resolves gameId and hydrates rules modal');
}

// ── Test 10: Deferred onboarding in League Mode, manual-interaction dedup, and daily fallback ──
{
  const makeMockLeagueMode = () => ({
    active: null,
    parseLeagueParams(search) {
      const slug = new URLSearchParams(search || '').get('league');
      return slug ? { slug } : null;
    },
  });

  // 10a. Pending ?league= defers how_to_play_auto_open until league hydration finishes
  const hLeague = createDomHarness({
    pathname: '/games/anyone_but.html',
    search: '?league=premier-league&p=7',
    lang: 'en',
    consent: 'granted',
    footyLeagueMode: makeMockLeagueMode(),
  });
  assert(
    hLeague.htpModal.classList.contains('hidden'),
    'Modal must remain hidden while ?league= pack is pending hydration'
  );
  assert.strictEqual(
    hLeague.fetchCalls.filter((c) => c.payload && c.payload.eventName === 'how_to_play_auto_open')
      .length,
    0,
    'how_to_play_auto_open must not fire before league pack hydration'
  );

  // Hydrate League Mode metadata and trigger deferred initHowToPlay
  hLeague.win.FootyLeagueMode.active = { slug: 'premier-league', gameId: 'anyone_but' };
  hLeague.win.PUZZLE_NUMBER = 7;
  hLeague.win.PUZZLE_ID = 'pl-7';
  hLeague.FootyUI.initHowToPlay();

  assert(
    !hLeague.htpModal.classList.contains('hidden'),
    'Modal must auto-open after league hydration calls initHowToPlay()'
  );
  hLeague.FootyUI.flushAnalyticsBatch();
  const autoOpens = hLeague.fetchCalls.filter(
    (c) => c.payload && c.payload.eventName === 'how_to_play_auto_open'
  );
  assert.strictEqual(autoOpens.length, 1, 'Exactly one how_to_play_auto_open must be emitted');
  assert.strictEqual(autoOpens[0].payload.puzzleNum, 7);
  assert.strictEqual(autoOpens[0].payload.puzzleId, 'pl-7');
  assert.strictEqual(autoOpens[0].payload.league_id, 'premier-league');

  // Calling initHowToPlay() again must not emit duplicate auto-open
  hLeague.FootyUI.initHowToPlay();
  assert.strictEqual(
    hLeague.fetchCalls.filter((c) => c.payload && c.payload.eventName === 'how_to_play_auto_open')
      .length,
    1,
    'Repeated initHowToPlay() calls must not duplicate how_to_play_auto_open'
  );

  // 10b. Manual open/close before league hydration suppresses deferred auto-open
  const hManual = createDomHarness({
    pathname: '/games/anyone_but.html',
    search: '?league=premier-league&p=2',
    lang: 'en',
    consent: 'granted',
    footyLeagueMode: makeMockLeagueMode(),
  });
  hManual.htpBtn._dispatch('click');
  hManual.htpClose1._dispatch('click');
  hManual.win.FootyLeagueMode.active = { slug: 'premier-league', gameId: 'anyone_but' };
  hManual.win.PUZZLE_NUMBER = 2;
  hManual.win.PUZZLE_ID = 'pl-2';
  hManual.FootyUI.initHowToPlay();
  assert(
    hManual.htpModal.classList.contains('hidden'),
    'Manual rules interaction before hydration must suppress deferred auto-open'
  );
  assert.strictEqual(
    hManual.fetchCalls.filter((c) => c.payload && c.payload.eventName === 'how_to_play_auto_open')
      .length,
    0,
    'Manual open/close before hydration must not emit how_to_play_auto_open'
  );

  // 10c. Daily fallback (search stripped of ?league=) triggers deferred auto-open with empty league_id
  const hFallback = createDomHarness({
    pathname: '/games/anyone_but.html',
    search: '?league=premier-league&p=2',
    lang: 'en',
    consent: 'granted',
    footyLeagueMode: makeMockLeagueMode(),
  });
  assert(hFallback.htpModal.classList.contains('hidden'));
  hFallback.win.location.search = '';
  hFallback.win.PUZZLE_NUMBER = 42;
  hFallback.win.PUZZLE_ID = 42;
  hFallback.FootyUI.initHowToPlay();
  assert(!hFallback.htpModal.classList.contains('hidden'), 'Daily fallback must trigger auto-open');
  hFallback.FootyUI.flushAnalyticsBatch();
  const fbAuto = hFallback.fetchCalls.find(
    (c) => c.payload && c.payload.eventName === 'how_to_play_auto_open'
  );
  assert(fbAuto, 'Daily fallback must emit how_to_play_auto_open');
  assert.strictEqual(fbAuto.payload.puzzleNum, 42);
  assert.strictEqual(fbAuto.payload.league_id || '', '');

  console.log(
    '✓ Test 10 passed: League Mode defers how_to_play_auto_open, avoids duplicates after manual open, and triggers on daily fallback'
  );
}

// ── Test 11: Teammates uses timelapse icon, deduplicates 10 ROUNDS / 10 RONDAS, and omits 0 LIVES badge ──
{
  // 11a. English Teammates modal
  const hEn = createDomHarness({ pathname: '/games/teammates.html', lang: 'en' });
  assert(!hEn.htpModal.classList.contains('hidden'), 'Teammates EN must auto-open on first visit');
  const bodyEn = hEn.htpCard.querySelector('[data-htp-body="true"]');
  assert(bodyEn, 'Teammates EN hydrated body must exist');
  assert(
    bodyEn.innerHTML.includes('>timelapse</span>'),
    'Teammates EN must render timelapse icon instead of favorite'
  );
  assert(
    !bodyEn.innerHTML.includes('>favorite</span>'),
    'Teammates EN must NOT render favorite heart icon'
  );
  const enRoundsMatches = bodyEn.innerHTML.match(/10 rounds/gi) || [];
  assert.strictEqual(
    enRoundsMatches.length,
    1,
    `Teammates EN must render "10 ROUNDS" exactly once, found ${enRoundsMatches.length}`
  );
  assert(
    bodyEn.innerHTML.includes('EASIEST → HARDEST'),
    'Teammates EN example header must show EASIEST → HARDEST'
  );
  assert(
    bodyEn.innerHTML.includes('Unlimited guesses or skip.'),
    'Teammates EN rule 3 must describe unlimited guesses or skip'
  );

  // 11b. Spanish Teammates modal
  const hEs = createDomHarness({ pathname: '/es/games/teammates.html', lang: 'es' });
  assert(!hEs.htpModal.classList.contains('hidden'), 'Teammates ES must auto-open on first visit');
  const bodyEs = hEs.htpCard.querySelector('[data-htp-body="true"]');
  assert(bodyEs, 'Teammates ES hydrated body must exist');
  assert(
    bodyEs.innerHTML.includes('>timelapse</span>'),
    'Teammates ES must render timelapse icon instead of favorite'
  );
  assert(
    !bodyEs.innerHTML.includes('>favorite</span>'),
    'Teammates ES must NOT render favorite heart icon'
  );
  const esRondasMatches = bodyEs.innerHTML.match(/10 rondas/gi) || [];
  assert.strictEqual(
    esRondasMatches.length,
    1,
    `Teammates ES must render "10 RONDAS" exactly once, found ${esRondasMatches.length}`
  );
  assert(
    bodyEs.innerHTML.includes('MÁS FÁCIL → MÁS DIFÍCIL'),
    'Teammates ES example header must show MÁS FÁCIL → MÁS DIFÍCIL'
  );
  assert(
    bodyEs.innerHTML.includes('Intentos ilimitados o salta.'),
    'Teammates ES rule 3 must describe unlimited guesses or skip'
  );

  // 11c. Lives-based mode reusing r10 (more_or_less) keeps favorite heart icon and 5 LIVES badge
  const hMol = createDomHarness({ pathname: '/games/more_or_less.html', lang: 'en' });
  const bodyMol = hMol.htpCard.querySelector('[data-htp-body="true"]');
  assert(bodyMol.innerHTML.includes('>favorite</span>'), 'more_or_less must keep favorite icon');
  assert(bodyMol.innerHTML.includes('5 LIVES'), 'more_or_less must keep 5 LIVES badge');
  assert(
    bodyMol.innerHTML.includes('10 ROUNDS'),
    'more_or_less must keep 10 ROUNDS example header'
  );

  // 11d. Mode with initialLives === 0 and no livesLabel omits lives badge pill (never renders 0 LIVES / 0 VIDAS)
  const hZero = createDomHarness({ pathname: '/games/teammates.html', lang: 'en' });
  hZero.FootyUI.ONBOARDING_REGISTRY.zero_lives_no_label = {
    initialLives: 0,
    hasVar: false,
    example: { kind: 'chain', h: 'DEMO', n: [['#1', 'h']], ar: '→' },
    rules: { en: ['Rule 1.', 'Rule 2.', 'Rule 3.'], es: ['Regla 1.', 'Regla 2.', 'Regla 3.'] },
  };
  hZero.win.GAME_ID = 'zero_lives_no_label';
  delete hZero.htpModal.dataset.htp;
  hZero.FootyUI.initHowToPlay();
  const bodyZero = hZero.htpCard.querySelector('[data-htp-body="true"]');
  assert(!bodyZero.innerHTML.includes('0 LIVES'), 'Must never render 0 LIVES badge');
  assert(!bodyZero.innerHTML.includes('0 VIDAS'), 'Must never render 0 VIDAS badge');
  assert(!bodyZero.innerHTML.includes('>favorite</span>'), 'Must not render favorite icon');
  assert(
    !bodyZero.innerHTML.includes('>timelapse</span>'),
    'Must not render timelapse icon without livesLabel'
  );
  assert(
    !bodyZero.innerHTML.includes('class="htp-k"'),
    'Must omit lives badge pill when initialLives is 0 and livesLabel is absent'
  );

  console.log(
    '✓ Test 11 passed: Teammates uses timelapse icon, deduplicates rounds copy (EN/ES), preserves lives modes, and omits 0 LIVES badge'
  );
}

console.log('\n🎉 ALL ONBOARDING CONTROLLER TESTS PASSED!');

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
  lang = 'en',
  gameIdAttr = null,
  windowGameId = undefined,
  initialStorage = {},
  consent = 'granted',
  hostname = 'playmaker.best',
} = {}) {
  const store = new Map(Object.entries(initialStorage));
  if (consent) {
    store.set('playmaker_cookie_consent', consent);
  }
  const sessionStore = new Map();
  const mockById = new Map();
  const docListeners = {};
  const fetchCalls = [];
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
    },
    location: {
      hostname,
      search: '',
      pathname,
      href: `https://${hostname}${pathname}`,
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
  global.fetch = (url, opts = {}) => {
    let payload = null;
    try {
      payload = opts && opts.body ? JSON.parse(opts.body) : null;
    } catch (_) {}
    fetchCalls.push({ url, payload });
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
    htpBtn,
    htpModal,
    htpCard,
    htpClose1,
    htpClose2,
    legacyText,
    fetchCalls,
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
  assert(!bodyHost.innerHTML.includes('VAR APPEALS ON'), 'Club Connect must not show VAR badge');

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

console.log('\n🎉 ALL ONBOARDING CONTROLLER TESTS PASSED!');

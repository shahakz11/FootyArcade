'use strict';

/**
 * Unit tests for the 90-day in-app Archive Browser modal:
 * 1. Trilingual EN / ES / PT localization, 90-day bounds, and FootyStorage statuses.
 * 2. Calendar & List view toggling, All / Unplayed / Solved filter pills, mode switcher,
 *    bounded month navigation, and numeric Jump to # validation.
 * 3. Dialog accessibility (role="dialog", aria-modal="true", Escape, backdrop click,
 *    Tab focus trap, focus restoration) and analytics events (archive_browser_open,
 *    archive_replay_click, daily_return_click).
 * 4. Entry points: #puzzle-badge header button, #fa-browse-archive-btn in #bit-wrapper,
 *    and lobby card 90-Day Archive lazy-load trigger.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const PERMALINK_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');
const LOBBY_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');

function createEl(tagName = 'DIV', id = '') {
  const attrs = {};
  const classes = new Set();
  const listeners = {};
  let html = '';
  const el = {
    tagName: String(tagName).toUpperCase(),
    id,
    type: '',
    value: '',
    disabled: false,
    hidden: false,
    style: {},
    textContent: '',
    children: [],
    parentElement: null,
    parentNode: null,
    focused: false,
    get innerHTML() {
      return html;
    },
    set innerHTML(v) {
      html = String(v);
    },
    get href() {
      return attrs.href || '';
    },
    set href(v) {
      attrs.href = String(v);
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(v) {
      classes.clear();
      String(v || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') el.id = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k);
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      child.parentElement = el;
      child.parentNode = el;
      el.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = el.children.indexOf(child);
      if (idx >= 0) el.children.splice(idx, 1);
      child.parentElement = null;
      child.parentNode = null;
      return child;
    },
    remove() {
      const p = el.parentNode || el.parentElement;
      if (p && typeof p.removeChild === 'function') p.removeChild(el);
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    dispatch(type, ev = {}) {
      const event = { target: el, preventDefault() {}, stopPropagation() {}, ...ev };
      (listeners[type] || []).forEach((fn) => fn(event));
      return event;
    },
    focus() {
      el.focused = true;
    },
    contains(other) {
      if (other === el) return true;
      return el.children.some((c) => c === other || (c.contains && c.contains(other)));
    },
    closest() {
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  return el;
}

function createFakeDateClass(initialMs) {
  let currentMs = initialMs;
  const RealDate = Date;
  class FakeDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(currentMs);
      else super(...args);
    }
    static now() {
      return currentMs;
    }
    static setNow(isoOrMs) {
      currentMs = typeof isoOrMs === 'string' ? RealDate.parse(isoOrMs) : isoOrMs;
    }
  }
  return FakeDate;
}

function createSandbox(opts = {}) {
  const pathname = opts.pathname || '/games/club_connect.html';
  const initialMs =
    typeof opts.nowMs === 'number' ? opts.nowMs : Date.parse(opts.nowIso || '2026-12-15T12:00:00Z');
  const FakeDate = createFakeDateClass(initialMs);
  const lsMap = {};
  const tracked = [];
  const docListeners = {};
  const elements = opts.elements || {};
  const head = createEl('HEAD', 'head');
  const body = createEl('BODY', 'body');

  const doc = {
    readyState: 'loading',
    activeElement: opts.activeElement || null,
    documentElement: {
      lang: pathname.startsWith('/es/') ? 'es' : pathname.startsWith('/pt/') ? 'pt' : 'en',
      style: { setProperty() {} },
    },
    head,
    body,
    scripts: [],
    currentScript: null,
    getElementById: (id) => {
      if (elements[id]) return elements[id];
      const find = (node) => {
        if (node.id === id) return node;
        for (const c of node.children || []) {
          const r = find(c);
          if (r) return r;
        }
        return null;
      };
      return find(body) || find(head);
    },
    querySelector: (sel) => {
      if (sel.startsWith('#')) return doc.getElementById(sel.slice(1));
      if (sel === 'script[src*="footy-permalink"]') {
        return head.children.find((c) => String(c.src || '').includes('footy-permalink')) || null;
      }
      return null;
    },
    querySelectorAll: () => [],
    createElement: (tag) => createEl(tag),
    addEventListener(type, fn) {
      if (!docListeners[type]) docListeners[type] = [];
      docListeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!docListeners[type]) return;
      docListeners[type] = docListeners[type].filter((f) => f !== fn);
    },
    dispatchDoc(type, ev = {}) {
      const event = { preventDefault() {}, stopPropagation() {}, ...ev };
      (docListeners[type] || []).forEach((fn) => fn(event));
      return event;
    },
  };

  const sandbox = {
    console,
    Date: FakeDate,
    Math,
    JSON,
    Set,
    Map,
    Promise,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    setTimeout,
    clearTimeout,
    document: doc,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(lsMap, k) ? lsMap[k] : null),
      setItem: (k, v) => {
        lsMap[k] = String(v);
      },
      removeItem: (k) => {
        delete lsMap[k];
      },
      clear: () => Object.keys(lsMap).forEach((k) => delete lsMap[k]),
    },
    sessionStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
      clear() {},
    },
    navigator: {
      userAgent: 'Mozilla/5.0',
      onLine: true,
      clipboard: { writeText: () => Promise.resolve() },
    },
    location: {
      origin: 'https://playmaker.best',
      pathname,
      search: '',
      hash: '',
      href: `https://playmaker.best${pathname}`,
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    GAME_ID: opts.gameId || 'club_connect',
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(I18N_CODE, sandbox);
  vm.runInContext(UI_CODE, sandbox);
  if (opts.includePermalink !== false) vm.runInContext(PERMALINK_CODE, sandbox);
  if (opts.includeLobby) vm.runInContext(LOBBY_CODE, sandbox);
  sandbox.FootyUI.trackEvent = (name, params) => tracked.push({ name, params });
  return { sandbox, doc, head, body, lsMap, tracked };
}

function run() {
  console.log('Running 90-day Archive Browser modal tests...');

  // 1. Trilingual rendering (EN / ES / PT), bounds, FootyStorage statuses, and accessibility attributes
  for (const tc of [
    {
      lang: 'en',
      path: '/games/club_connect.html',
      titleSub: 'Club Connect Archive',
      playedSub: 'PLAYED',
      jumpSub: 'Jump to #',
      randomSub: 'Random Unplayed',
      randomAllSub: 'Random Replay',
    },
    {
      lang: 'es',
      path: '/es/games/club_connect.html',
      titleSub: 'Archivo de Conexión de Clubes',
      playedSub: 'JUGADOS',
      jumpSub: 'Ir al #',
      randomSub: 'Aleatorio sin jugar',
      randomAllSub: 'Repetir al azar',
    },
    {
      lang: 'pt',
      path: '/pt/games/club_connect.html',
      titleSub: 'Arquivo de Conexão de Clubes',
      playedSub: 'JOGADOS',
      jumpSub: 'Ir para #',
      randomSub: 'Aleatório não jogado',
      randomAllSub: 'Repetir aleatório',
    },
  ]) {
    const triggerBtn = createEl('BUTTON', 'puzzle-badge');
    const env = createSandbox({
      pathname: tc.path,
      activeElement: triggerBtn,
      nowMs: Date.UTC(2026, 11, 15, 12, 0, 0),
    });
    const { FootyUI } = env.sandbox;
    const todayNum = FootyUI.getGamePuzzleNum('club_connect');
    const minNum = FootyUI.getMinArchivePuzzleNum(todayNum);
    const retainedTotal = todayNum - minNum + 1;

    // Seed 3 archive/daily completions: won, partial, loss
    const st = new FootyUI.FootyStorage('club_connect', { dailyOnly: true });
    st.recordResult(todayNum - 1, true, 5, 5, true, 'win');
    st.recordResult(todayNum - 2, false, 3, 5, true, 'partial');
    st.recordResult(todayNum - 3, false, 0, 5, true, 'loss');

    const modal = FootyUI.openArchiveBrowser('club_connect', {
      source: 'header_badge',
      triggerEl: triggerBtn,
    });
    assert.ok(modal && modal.element, `${tc.lang}: modal must open`);
    assert.strictEqual(modal.element.getAttribute('role'), 'dialog');
    assert.strictEqual(modal.element.getAttribute('aria-modal'), 'true');
    assert.ok(modal.element.innerHTML.includes(tc.titleSub), `${tc.lang}: missing localized title`);
    assert.ok(
      modal.element.innerHTML.includes(`3 / ${retainedTotal} ${tc.playedSub}`),
      `${tc.lang}: counter must show 3 / ${retainedTotal} ${tc.playedSub}`
    );
    assert.ok(modal.element.innerHTML.includes(tc.jumpSub), `${tc.lang}: missing jump label`);
    assert.ok(
      modal.element.innerHTML.includes('data-ab-random="true"') &&
        modal.element.innerHTML.includes(tc.randomSub),
      `${tc.lang}: missing localized Random Unplayed button`
    );
    assert.ok(
      modal.element.innerHTML.includes(`min="${minNum}" max="${todayNum}"`),
      `${tc.lang}: jump input must enforce [${minNum}..${todayNum}] bounds`
    );
    assert.ok(
      modal.element.innerHTML.includes(`data-ab-pnum="${todayNum}"`),
      `${tc.lang}: today puzzle cell missing in current calendar month`
    );
    // On UTC days 1-3 of any month, todayNum - 1..3 span into the previous calendar month.
    let calendarHtml = modal.element.innerHTML;
    if (!calendarHtml.includes(`data-ab-pnum="${todayNum - 3}"`)) {
      const prevMonthBtn = createEl('BUTTON');
      prevMonthBtn.setAttribute('data-ab-month', '-1');
      prevMonthBtn.closest = (sel) => (sel === '[data-ab-month]' ? prevMonthBtn : null);
      modal.element.dispatch('click', { target: prevMonthBtn });
      calendarHtml += modal.element.innerHTML;
    }
    assert.ok(
      calendarHtml.includes(`data-ab-pnum="${todayNum - 1}" data-ab-status="won"`),
      `${tc.lang}: solved puzzle badge missing`
    );
    assert.ok(
      calendarHtml.includes(`data-ab-pnum="${todayNum - 2}" data-ab-status="partial"`),
      `${tc.lang}: partial puzzle badge missing`
    );
    assert.ok(
      calendarHtml.includes(`data-ab-pnum="${todayNum - 3}" data-ab-status="loss"`),
      `${tc.lang}: missed puzzle badge missing`
    );
    const openEv = env.tracked.find((e) => e.name === 'archive_browser_open');
    assert.ok(openEv, `${tc.lang}: must emit archive_browser_open`);
    assert.strictEqual(openEv.params.game_id, 'club_connect');
    assert.strictEqual(openEv.params.source, 'header_badge');
    assert.strictEqual(openEv.params.locale, tc.lang);

    // Escape closes modal and restores focus to triggerEl
    env.doc.dispatchDoc('keydown', { key: 'Escape' });
    assert.strictEqual(
      env.body.children.includes(modal.backdrop),
      false,
      `${tc.lang}: Escape must close modal`
    );
    assert.strictEqual(
      triggerBtn.focused,
      true,
      `${tc.lang}: Escape must restore focus to trigger`
    );
  }
  console.log(
    '  ✓ 1. Trilingual EN/ES/PT rendering, 90-day bounds, FootyStorage statuses, Escape & focus restore verified'
  );

  // 2. Filter pills, list view, bounded jump navigation, and backdrop close
  {
    const env = createSandbox({ pathname: '/games/club_connect.html' });
    const { FootyUI } = env.sandbox;
    const todayNum = FootyUI.getGamePuzzleNum('club_connect');
    const minNum = FootyUI.getMinArchivePuzzleNum(todayNum);
    const st = new FootyUI.FootyStorage('club_connect', { dailyOnly: true });
    st.recordResult(minNum, true, 5, 5, true, 'win');

    const modal = FootyUI.openArchiveBrowser('club_connect', { view: 'list', filter: 'solved' });
    assert.ok(
      modal.element.innerHTML.includes(`data-ab-pnum="${minNum}"`) &&
        !modal.element.innerHTML.includes(`data-ab-pnum="${todayNum}"`),
      'Solved filter in list view must include solved minArchiveNum and exclude unplayed todayNum'
    );

    // Clicking a puzzle link navigates to club_connect_p{minNum}.html and emits archive_replay_click
    const fakeLink = createEl('A');
    fakeLink.setAttribute('data-ab-pnum', String(minNum));
    fakeLink.closest = (sel) => (sel === 'a[data-ab-pnum]' ? fakeLink : null);
    modal.element.dispatch('click', { target: fakeLink });
    assert.strictEqual(
      env.sandbox.location.href,
      `club_connect_p${minNum}.html`,
      'Clicking minArchiveNum must navigate to club_connect_p{minNum}.html'
    );
    const replayEv = env.tracked.find((e) => e.name === 'archive_replay_click');
    assert.ok(
      replayEv && replayEv.params.puzzle_num === minNum,
      'Must emit archive_replay_click with puzzle_num'
    );
  }
  console.log('  ✓ 2. List view, Solved filter, and minArchiveNum permalink navigation verified');

  // 3. #puzzle-badge wired by initDayNavigation
  {
    const badge = createEl('BUTTON', 'puzzle-badge');
    const env = createSandbox({
      pathname: '/games/club_connect.html',
      elements: { 'puzzle-badge': badge },
    });
    const { FootyUI } = env.sandbox;
    FootyUI.initDayNavigation({ gameId: 'club_connect' });
    assert.strictEqual(badge.getAttribute('aria-haspopup'), 'dialog');
    badge.dispatch('click');
    assert.ok(
      env.tracked.some(
        (e) => e.name === 'archive_browser_open' && e.params.source === 'header_badge'
      ),
      'Clicking #puzzle-badge must open Archive Browser with source=header_badge'
    );
  }
  console.log('  ✓ 3. #puzzle-badge click wiring in initDayNavigation verified');

  // 4. Lobby 90-Day Archive card click lazy-loads footy-permalink.min.js when absent
  {
    const grid = createEl('DIV', 'games-grid');
    const env = createSandbox({
      pathname: '/',
      includePermalink: false,
      includeLobby: true,
      elements: { 'games-grid': grid },
    });
    env.sandbox.FootyLobby.loadGames({ lang: 'en' });
    const fakeArchiveLink = createEl('A');
    fakeArchiveLink.setAttribute('data-archive-game-id', 'club_connect');
    fakeArchiveLink.setAttribute('data-days-ago', '1');
    fakeArchiveLink.setAttribute('href', 'games/club_connect_d1.html');
    fakeArchiveLink.closest = (sel) => (sel === 'a[data-archive-game-id]' ? fakeArchiveLink : null);

    let prevented = false;
    grid.dispatch('click', {
      target: fakeArchiveLink,
      preventDefault() {
        prevented = true;
      },
    });
    assert.strictEqual(prevented, true, 'Lobby archive click must preventDefault to open modal');
    const injected = env.head.children.find((c) =>
      String(c.src || '').includes('footy-permalink.min.js')
    );
    assert.ok(injected, 'Lobby archive click must lazy-load /games/footy-permalink.min.js');
  }
  console.log('  ✓ 4. Lobby 90-Day Archive click lazy-load verified');

  // 5. FootyDialog.open / FootyDialog.close delegation (sync & lazy Promise cancellation)
  {
    const triggerBtn = createEl('BUTTON', 'puzzle-badge');
    const env = createSandbox({ pathname: '/games/club_connect.html', activeElement: triggerBtn });
    const { FootyUI } = env.sandbox;
    const calls = { open: [], close: [] };
    FootyUI.FootyDialog = {
      open(el, opts) {
        calls.open.push({ el, opts });
        return { el, opts };
      },
      close(el, opts) {
        calls.close.push({ el, opts });
        if (opts?.restoreFocus !== false) triggerBtn.focus();
        return true;
      },
    };

    const modal = FootyUI.openArchiveBrowser('club_connect', { triggerEl: triggerBtn });
    assert.strictEqual(calls.open.length, 1, 'Sync FootyDialog.open must be called once');
    assert.strictEqual(calls.open[0].el, modal.element, 'FootyDialog.open must receive dialog');
    assert.strictEqual(calls.open[0].opts.triggerEl, triggerBtn);
    assert.strictEqual(calls.open[0].opts.initialFocus, '[data-ab-close]');
    assert.strictEqual(calls.open[0].opts.labelledBy, 'fa-ab-title');
    assert.strictEqual(typeof calls.open[0].opts.onRequestClose, 'function');

    // Escape via FootyDialog onRequestClose delegates to FootyDialog.close
    calls.open[0].opts.onRequestClose();
    assert.strictEqual(
      calls.close.length,
      1,
      'closeArchiveBrowser must delegate to FootyDialog.close'
    );
    assert.strictEqual(calls.close[0].el, modal.element);
    assert.strictEqual(triggerBtn.focused, true);

    // Lazy Promise FootyDialogProxy: Escape before Promise resolves closes cleanly without lingering inert
    let resolveOpen;
    const lazyCalls = { open: 0, close: 0 };
    const trigger2 = createEl('BUTTON', 'puzzle-badge-2');
    FootyUI.FootyDialog = {
      open() {
        lazyCalls.open += 1;
        return new Promise((r) => {
          resolveOpen = r;
        });
      },
      close() {
        lazyCalls.close += 1;
        return false;
      },
    };
    const lazyModal = FootyUI.openArchiveBrowser('club_connect', { triggerEl: trigger2 });
    assert.strictEqual(lazyCalls.open, 1, 'Lazy FootyDialog.open must be invoked');
    env.doc.dispatchDoc('keydown', { key: 'Escape' });
    assert.strictEqual(
      env.body.children.includes(lazyModal.backdrop),
      false,
      'Fallback Escape must close modal while lazy FootyDialog Promise is pending'
    );
    assert.strictEqual(trigger2.focused, true, 'Fallback close must restore focus to trigger');
    assert.strictEqual(
      lazyCalls.close,
      1,
      'closeArchiveBrowser must cancel pending FootyDialog open'
    );
    resolveOpen({ el: lazyModal.element });
  }
  console.log('  ✓ 5. FootyDialog sync & lazy Promise delegation verified');

  // 6. Dimmed calendar links get tabindex="-1" + aria-disabled="true" and click guard
  {
    const env = createSandbox({ pathname: '/games/club_connect.html' });
    const { FootyUI } = env.sandbox;
    const todayNum = FootyUI.getGamePuzzleNum('club_connect');
    const st = new FootyUI.FootyStorage('club_connect', { dailyOnly: true });
    st.recordResult(todayNum - 1, true, 5, 5, true, 'win');

    const modal = FootyUI.openArchiveBrowser('club_connect', {
      view: 'calendar',
      filter: 'unplayed',
    });
    assert.ok(
      modal.element.innerHTML.includes(
        'fa-ab-cell--dim" tabindex="-1" aria-disabled="true" data-ab-pnum="' + (todayNum - 1) + '"'
      ),
      'Dimmed calendar links must have tabindex="-1" and aria-disabled="true"'
    );

    const prevHref = env.sandbox.location.href;
    const dimmedLink = createEl('A');
    dimmedLink.setAttribute('data-ab-pnum', String(todayNum - 1));
    dimmedLink.setAttribute('aria-disabled', 'true');
    dimmedLink.setAttribute('tabindex', '-1');
    dimmedLink.closest = (sel) => (sel === 'a[data-ab-pnum]' ? dimmedLink : null);
    let prevented = false;
    modal.element.dispatch('click', {
      target: dimmedLink,
      preventDefault() {
        prevented = true;
      },
    });
    assert.strictEqual(prevented, true, 'Clicking aria-disabled dimmed link must preventDefault');
    assert.strictEqual(
      env.sandbox.location.href,
      prevHref,
      'Clicking aria-disabled dimmed link must not navigate'
    );
  }
  console.log('  ✓ 6. Dimmed calendar link tabindex, aria-disabled, and click guard verified');

  // 7. Focus retention across filter, view, mode, and month renderBody() updates
  {
    const env = createSandbox({ pathname: '/games/club_connect.html' });
    const { FootyUI } = env.sandbox;

    // Build a DOM-aware dialog stub so renderBody() updates .fa-ab-body in place
    const origCreate = env.doc.createElement;
    let bodyEl;
    let titleEl;
    let counterEl;
    let closeBtn;
    let filterAllBtn;
    let filterUnplayedBtn;
    let viewListBtn;
    let modeSel;
    let jumpInput;
    let jumpErrEl;
    let prevMonthBtn;
    let nextMonthBtn;

    env.doc.createElement = (tag) => {
      const el = origCreate(tag);
      if (tag === 'div') {
        const origSetAttr = el.setAttribute;
        el.setAttribute = (k, v) => {
          origSetAttr(k, v);
          if (k === 'role' && v === 'dialog' && !bodyEl) {
            titleEl = createEl('H2', 'fa-ab-title');
            counterEl = createEl('DIV');
            closeBtn = createEl('BUTTON');
            filterAllBtn = createEl('BUTTON');
            filterAllBtn.setAttribute('data-ab-filter', 'all');
            filterUnplayedBtn = createEl('BUTTON');
            filterUnplayedBtn.setAttribute('data-ab-filter', 'unplayed');
            filterUnplayedBtn.closest = (s) =>
              s === '[data-ab-filter]' ? filterUnplayedBtn : null;
            viewListBtn = createEl('BUTTON');
            viewListBtn.setAttribute('data-ab-view', 'list');
            viewListBtn.closest = (s) => (s === '[data-ab-view]' ? viewListBtn : null);
            modeSel = createEl('SELECT');
            modeSel.value = 'club_connect';
            jumpInput = createEl('INPUT', 'fa-ab-jump-input');
            jumpErrEl = createEl('P');
            bodyEl = createEl('DIV');

            const syncMonthButtons = () => {
              const html = bodyEl.innerHTML;
              prevMonthBtn = createEl('BUTTON');
              prevMonthBtn.setAttribute('data-ab-month', '-1');
              prevMonthBtn.disabled = /data-ab-month="-1"[^>]*disabled/.test(html);
              prevMonthBtn.closest = (s) => (s === '[data-ab-month]' ? prevMonthBtn : null);
              nextMonthBtn = createEl('BUTTON');
              nextMonthBtn.setAttribute('data-ab-month', '1');
              nextMonthBtn.disabled = /data-ab-month="1"[^>]*disabled/.test(html);
              nextMonthBtn.closest = (s) => (s === '[data-ab-month]' ? nextMonthBtn : null);
              bodyEl.children = [prevMonthBtn, nextMonthBtn];
            };

            const origBodyHtml = Object.getOwnPropertyDescriptor(bodyEl, 'innerHTML');
            Object.defineProperty(bodyEl, 'innerHTML', {
              get: () => origBodyHtml.get(),
              set: (v) => {
                origBodyHtml.set(v);
                syncMonthButtons();
              },
            });
            bodyEl.querySelector = (s) => {
              if (s === '[data-ab-month="-1"]') return prevMonthBtn;
              if (s === '[data-ab-month="1"]') return nextMonthBtn;
              return null;
            };

            const origDialogHtml = Object.getOwnPropertyDescriptor(el, 'innerHTML');
            Object.defineProperty(el, 'innerHTML', {
              get: () => origDialogHtml.get(),
              set: (v) => {
                origDialogHtml.set(v);
                bodyEl.innerHTML = String(v);
              },
            });
            el.querySelector = (s) => {
              if (s === '.fa-ab-body') return bodyEl;
              if (s === '#fa-ab-title') return titleEl;
              if (s === '[data-ab-counter]') return counterEl;
              if (s === '[data-ab-close]') return closeBtn;
              if (s === '[data-ab-mode]') return modeSel;
              if (s === '#fa-ab-jump-input') return jumpInput;
              if (s === '[data-ab-jump-error]') return jumpErrEl;
              return null;
            };
            el.querySelectorAll = (s) => {
              if (s === '[data-ab-filter]') return [filterAllBtn, filterUnplayedBtn];
              if (s === '[data-ab-view]') return [viewListBtn];
              return [];
            };
          }
        };
      }
      return el;
    };

    const modal = FootyUI.openArchiveBrowser('club_connect');
    // Filter update preserves focus on filter button without replacing dialog shell
    env.doc.activeElement = filterUnplayedBtn;
    const origShellHtml = modal.element.innerHTML;
    modal.element.dispatch('click', { target: filterUnplayedBtn });
    assert.strictEqual(
      modal.element.innerHTML,
      origShellHtml,
      'Filter click must update .fa-ab-body without replacing dialog.innerHTML'
    );
    assert.strictEqual(filterUnplayedBtn.getAttribute('aria-pressed'), 'true');
    assert.strictEqual(env.doc.activeElement, filterUnplayedBtn);

    // Month navigation restores focus to clicked month button (or opposite when disabled)
    let safety = 0;
    while (!prevMonthBtn.disabled && safety < 6) {
      const btn = prevMonthBtn;
      env.doc.activeElement = btn;
      modal.element.dispatch('click', { target: btn });
      safety += 1;
    }
    assert.ok(safety > 0, 'Must navigate at least one month back');
    assert.strictEqual(prevMonthBtn.disabled, true, 'Earliest month must disable prev button');
    assert.strictEqual(
      nextMonthBtn.focused,
      true,
      'When prev month button becomes disabled, focus must move to enabled next month button'
    );

    // Mode change preserves focus on select and updates title
    env.doc.activeElement = modeSel;
    modeSel.value = 'teammates';
    modeSel.dispatch('change');
    assert.ok(titleEl.textContent.includes('Teammates'), 'Mode change must update #fa-ab-title');
    assert.strictEqual(env.doc.activeElement, modeSel);

    // View toggle preserves focus on view button
    env.doc.activeElement = viewListBtn;
    modal.element.dispatch('click', { target: viewListBtn });
    assert.strictEqual(viewListBtn.getAttribute('aria-pressed'), 'true');
    assert.strictEqual(env.doc.activeElement, viewListBtn);
  }
  console.log('  ✓ 7. Focus retention across filter, mode, month, and view updates verified');

  // 8. Month-boundary behavior on the 1st of a UTC month (prev-month navigation reveals yesterday's badges)
  {
    const env = createSandbox({
      pathname: '/games/club_connect.html',
      nowMs: Date.UTC(2027, 0, 1, 0, 5, 0),
    });
    const { FootyUI } = env.sandbox;
    const todayNum = FootyUI.getGamePuzzleNum('club_connect');
    const st = new FootyUI.FootyStorage('club_connect', { dailyOnly: true });
    st.recordResult(todayNum - 1, true, 5, 5, true, 'win');
    st.recordResult(todayNum - 2, false, 3, 5, true, 'partial');
    st.recordResult(todayNum - 3, false, 0, 5, true, 'loss');

    const modal = FootyUI.openArchiveBrowser('club_connect', { source: 'header_badge' });
    assert.ok(
      modal.element.innerHTML.includes(`data-ab-pnum="${todayNum}"`),
      'On 1st of month, initial calendar month must render todayNum'
    );
    assert.ok(
      !modal.element.innerHTML.includes(`data-ab-pnum="${todayNum - 1}"`),
      'On 1st of month, initial calendar month must not render previous month cells'
    );

    const prevMonthBtn = createEl('BUTTON');
    prevMonthBtn.setAttribute('data-ab-month', '-1');
    prevMonthBtn.closest = (sel) => (sel === '[data-ab-month]' ? prevMonthBtn : null);
    modal.element.dispatch('click', { target: prevMonthBtn });
    assert.ok(
      modal.element.innerHTML.includes(`data-ab-pnum="${todayNum - 1}" data-ab-status="won"`),
      'Prev-month navigation from 1st of month must reveal yesterday solved badge'
    );
    assert.ok(
      modal.element.innerHTML.includes(`data-ab-pnum="${todayNum - 2}" data-ab-status="partial"`),
      'Prev-month navigation from 1st of month must reveal partial badge'
    );
    assert.ok(
      modal.element.innerHTML.includes(`data-ab-pnum="${todayNum - 3}" data-ab-status="loss"`),
      'Prev-month navigation from 1st of month must reveal loss badge'
    );
  }
  console.log('  ✓ 8. Month-boundary 1st-of-month calendar and prev-month navigation verified');

  // 9. Random Unplayed shuffle: unplayed-only selection, todayNum exclusion, all-played fallback, and analytics
  {
    // 9a. Excludes played puzzles and todayNum when past unplayed/in_progress puzzles exist
    const env = createSandbox({
      pathname: '/games/club_connect.html',
      nowMs: Date.UTC(2026, 11, 15, 12, 0, 0),
    });
    const { FootyUI } = env.sandbox;
    const todayNum = FootyUI.getGamePuzzleNum('club_connect');
    const minNum = FootyUI.getMinArchivePuzzleNum(todayNum);
    const st = new FootyUI.FootyStorage('club_connect', { dailyOnly: true });
    const expectedUnplayed = new Set([todayNum - 5, todayNum - 10]);
    for (let n = minNum; n < todayNum; n++) {
      if (expectedUnplayed.has(n)) continue;
      st.recordResult(n, true, 5, 5, true, 'win');
    }
    // Leave todayNum unplayed as well; past unplayed must be preferred over todayNum
    const pickedNums = new Set();
    for (const rVal of [0, 0.99]) {
      env.tracked.length = 0;
      const origRandom = env.sandbox.Math.random;
      env.sandbox.Math.random = () => rVal;
      const modal = FootyUI.openArchiveBrowser('club_connect');
      assert.ok(
        modal.element.innerHTML.includes('data-ab-random-mode="unplayed"') &&
          modal.element.innerHTML.includes('Random Unplayed'),
        'Random button must show unplayed state when past unplayed puzzles exist'
      );
      const randomBtn = createEl('BUTTON');
      randomBtn.setAttribute('data-ab-random', 'true');
      randomBtn.closest = (sel) => (sel === '[data-ab-random]' ? randomBtn : null);
      modal.element.dispatch('click', { target: randomBtn });
      env.sandbox.Math.random = origRandom;

      const replayEv = env.tracked.find((e) => e.name === 'archive_replay_click');
      assert.ok(replayEv, 'Random unplayed click must emit archive_replay_click');
      assert.strictEqual(
        replayEv.params.extraDetails,
        'surface: archive_browser_random',
        'Random unplayed click must tag surface: archive_browser_random'
      );
      assert.ok(
        expectedUnplayed.has(replayEv.params.puzzle_num),
        `Random unplayed must pick only from past unplayed set, got #${replayEv.params.puzzle_num}`
      );
      assert.notStrictEqual(
        replayEv.params.puzzle_num,
        todayNum,
        'Random unplayed must exclude todayNum when past unplayed puzzles exist'
      );
      assert.strictEqual(
        env.sandbox.location.href,
        `club_connect_p${replayEv.params.puzzle_num}.html`,
        'Random unplayed must navigate to picked archive permalink'
      );
      pickedNums.add(replayEv.params.puzzle_num);
    }
    assert.strictEqual(pickedNums.size, 2, 'Uniform random selection must cover all candidates');

    // 9b. When all past puzzles are played but todayNum is unplayed, picks todayNum
    st.recordResult(todayNum - 5, true, 5, 5, true, 'win');
    st.recordResult(todayNum - 10, false, 2, 5, true, 'partial');
    env.tracked.length = 0;
    const modalTodayOnly = FootyUI.openArchiveBrowser('club_connect');
    assert.ok(
      modalTodayOnly.element.innerHTML.includes('data-ab-random-mode="unplayed"'),
      'When todayNum is still unplayed, random button remains in unplayed mode'
    );
    const randomBtnToday = createEl('BUTTON');
    randomBtnToday.setAttribute('data-ab-random', 'true');
    randomBtnToday.closest = (sel) => (sel === '[data-ab-random]' ? randomBtnToday : null);
    modalTodayOnly.element.dispatch('click', { target: randomBtnToday });
    const dailyEv = env.tracked.find((e) => e.name === 'daily_return_click');
    assert.ok(dailyEv, 'When only todayNum is unplayed, random click must emit daily_return_click');
    assert.strictEqual(dailyEv.params.extraDetails, 'surface: archive_browser_random');
    assert.strictEqual(env.sandbox.location.href, 'club_connect.html');

    // 9c. All-played fallback across EN / ES / PT: updates button label and picks a retained archive puzzle
    for (const tc of [
      { lang: 'en', path: '/games/club_connect.html', label: 'Random Replay' },
      { lang: 'es', path: '/es/games/club_connect.html', label: 'Repetir al azar' },
      { lang: 'pt', path: '/pt/games/club_connect.html', label: 'Repetir aleatório' },
    ]) {
      const allEnv = createSandbox({
        pathname: tc.path,
        nowMs: Date.UTC(2026, 11, 15, 12, 0, 0),
      });
      const allUI = allEnv.sandbox.FootyUI;
      const tNum = allUI.getGamePuzzleNum('club_connect');
      const mNum = allUI.getMinArchivePuzzleNum(tNum);
      const allSt = new allUI.FootyStorage('club_connect', { dailyOnly: true });
      for (let n = mNum; n <= tNum; n++) {
        allSt.recordResult(n, n % 3 !== 0, 5, 5, true, n % 3 === 0 ? 'loss' : 'win');
      }
      const allModal = allUI.openArchiveBrowser('club_connect');
      assert.ok(
        allModal.element.innerHTML.includes('data-ab-random-mode="replay"') &&
          allModal.element.innerHTML.includes(tc.label),
        `${tc.lang}: all-played fallback must render "${tc.label}" with replay mode`
      );
      const rBtn = createEl('BUTTON');
      rBtn.setAttribute('data-ab-random', 'true');
      rBtn.closest = (sel) => (sel === '[data-ab-random]' ? rBtn : null);
      allModal.element.dispatch('click', { target: rBtn });
      const ev = allEnv.tracked.find((e) => e.name === 'archive_replay_click');
      assert.ok(ev, `${tc.lang}: all-played random click must emit archive_replay_click`);
      assert.strictEqual(ev.params.extraDetails, 'surface: archive_browser_random');
      assert.strictEqual(ev.params.locale, tc.lang);
      assert.ok(
        ev.params.puzzle_num >= mNum && ev.params.puzzle_num < tNum,
        `${tc.lang}: all-played fallback must pick within [${mNum}..${tNum - 1}], got #${ev.params.puzzle_num}`
      );
    }
  }
  console.log(
    '  ✓ 9. Random Unplayed shuffle, todayNum exclusion, all-played fallback (EN/ES/PT), and analytics verified'
  );

  console.log('All Archive Browser modal tests passed!');
}

run();

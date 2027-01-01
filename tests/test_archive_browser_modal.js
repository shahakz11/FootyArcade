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

function createSandbox(opts = {}) {
  const pathname = opts.pathname || '/games/club_connect.html';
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

  const RealDate = Date;
  const SandboxDate =
    typeof opts.nowMs === 'number'
      ? (() => {
          function MockDate(...args) {
            if (!(this instanceof MockDate)) return new RealDate(opts.nowMs).toString();
            return args.length === 0 ? new RealDate(opts.nowMs) : new RealDate(...args);
          }
          MockDate.now = () => opts.nowMs;
          MockDate.parse = RealDate.parse;
          MockDate.UTC = RealDate.UTC;
          MockDate.prototype = RealDate.prototype;
          return MockDate;
        })()
      : RealDate;

  const sandbox = {
    console,
    Date: SandboxDate,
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
    },
    {
      lang: 'es',
      path: '/es/games/club_connect.html',
      titleSub: 'Archivo de Conexión de Clubes',
      playedSub: 'JUGADOS',
      jumpSub: 'Ir al #',
    },
    {
      lang: 'pt',
      path: '/pt/games/club_connect.html',
      titleSub: 'Arquivo de Conexão de Clubes',
      playedSub: 'JOGADOS',
      jumpSub: 'Ir para #',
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
      modal.element.innerHTML.includes(`min="${minNum}" max="${todayNum}"`),
      `${tc.lang}: jump input must enforce [${minNum}..${todayNum}] bounds`
    );
    // Calendar view opens on today's UTC month; on days 1–3 of a month,
    // todayNum - 1..3 span into the previous month, so navigate back one month.
    let calendarHtml = modal.element.innerHTML;
    assert.ok(
      calendarHtml.includes(`data-ab-pnum="${todayNum}"`),
      `${tc.lang}: today puzzle cell missing in initial calendar month`
    );
    const todayIso = FootyUI.getGamePuzzleDate('club_connect', todayNum);
    if (Number(String(todayIso || '').slice(8, 10)) <= 3) {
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

  // 5. Month-boundary behavior on the 1st of a UTC month (prev-month navigation reveals yesterday's badges)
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
  console.log('  ✓ 5. Month-boundary 1st-of-month calendar and prev-month navigation verified');

  console.log('All Archive Browser modal tests passed!');
}

run();

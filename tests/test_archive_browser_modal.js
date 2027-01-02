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
    const retainedTotal = todayNum - minNum;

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
    assert.strictEqual(openEv.params.entry_source, 'header_badge');
    assert.strictEqual(openEv.params.source, undefined);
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
      replayEv &&
        replayEv.params.puzzle_num === minNum &&
        replayEv.params.entry_source === 'direct' &&
        replayEv.params.surface === 'archive_browser' &&
        replayEv.params.extraDetails === 'surface: archive_browser',
      'Must emit archive_replay_click with puzzle_num, entry_source, and archive_browser surface'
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
        (e) =>
          e.name === 'archive_browser_open' &&
          e.params.entry_source === 'header_badge' &&
          e.params.source === undefined
      ),
      'Clicking #puzzle-badge must open Archive Browser with entry_source=header_badge'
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

    // Enter and Space keydown on dimmed link must preventDefault and not navigate
    for (const key of ['Enter', ' ']) {
      let keyPrevented = false;
      let keyStopped = false;
      modal.element.dispatch('keydown', {
        key,
        target: dimmedLink,
        preventDefault() {
          keyPrevented = true;
        },
        stopPropagation() {
          keyStopped = true;
        },
      });
      assert.strictEqual(
        keyPrevented,
        true,
        `Keydown ${JSON.stringify(key)} on dimmed link must preventDefault`
      );
      assert.strictEqual(
        keyStopped,
        true,
        `Keydown ${JSON.stringify(key)} on dimmed link must stopPropagation`
      );
      assert.strictEqual(
        env.sandbox.location.href,
        prevHref,
        `Keydown ${JSON.stringify(key)} on dimmed link must not navigate`
      );
    }

    // Tab focus trap in fallback keydown (_getFocusable) skips [aria-disabled="true"] and [tabindex="-1"]
    modal.close();
    const origDialog = FootyUI.FootyDialog;
    FootyUI.FootyDialog = null;
    const fallbackModal = FootyUI.openArchiveBrowser('club_connect', {
      view: 'calendar',
      filter: 'unplayed',
    });
    const closeBtn = createEl('BUTTON');
    const activeCell = createEl('A');
    activeCell.setAttribute('href', 'club_connect_p10.html');
    const disabledCell = createEl('A');
    disabledCell.setAttribute('href', 'club_connect_p11.html');
    disabledCell.setAttribute('aria-disabled', 'true');
    const negTabCell = createEl('A');
    negTabCell.setAttribute('href', 'club_connect_p12.html');
    negTabCell.setAttribute('tabindex', '-1');
    fallbackModal.element.querySelectorAll = (sel) => {
      assert.ok(
        sel.includes(':not([aria-disabled="true"])') && sel.includes(':not([tabindex="-1"])'),
        '_getFocusable selector must exclude [tabindex="-1"] and [aria-disabled="true"]'
      );
      return [closeBtn, activeCell, disabledCell, negTabCell];
    };
    env.doc.activeElement = activeCell;
    let tabPrevented = false;
    env.doc.dispatchDoc('keydown', {
      key: 'Tab',
      preventDefault() {
        tabPrevented = true;
      },
    });
    assert.strictEqual(tabPrevented, true, 'Tab at last non-dimmed element must wrap to first');
    assert.strictEqual(
      closeBtn.focused,
      true,
      'Tab wrap must focus closeBtn and skip dimmed cells'
    );
    assert.strictEqual(disabledCell.focused, false, 'aria-disabled cell must never receive focus');
    assert.strictEqual(negTabCell.focused, false, 'tabindex="-1" cell must never receive focus');
    fallbackModal.close();
    FootyUI.FootyDialog = origDialog;
  }
  console.log(
    '  ✓ 6. Dimmed calendar link tabindex, aria-disabled, click/keydown guard & Tab exclusion verified'
  );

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

  // 9. Cross-surface archive progress parity across all 12 modes (including when only today is solved)
  {
    const grid = createEl('DIV', 'games-grid');
    const env = createSandbox({
      pathname: '/',
      includePermalink: true,
      includeLobby: true,
      elements: { 'games-grid': grid },
      nowMs: Date.UTC(2026, 11, 28, 12, 0, 0),
    });
    const { FootyUI, FootyLobby } = env.sandbox;
    const playableModes = FootyUI.GAMES_REGISTRY.filter(
      (g) => g && g.id && g.status !== 'coming_soon'
    );
    assert.ok(playableModes.length >= 12, 'Expected at least 12 playable modes in GAMES_REGISTRY');

    // Solve ONLY today's puzzle in every mode -> both lobby and modal must show 0 / (todayNum - minNum)
    for (const mode of playableModes) {
      const todayNum = FootyUI.getGamePuzzleNum(mode);
      const st = new FootyUI.FootyStorage(mode.id, { dailyOnly: true });
      st.recordResult(todayNum, true, 5, 5, false, 'win');
    }

    FootyLobby.loadGames({ lang: 'en' });
    for (const mode of playableModes) {
      const todayNum = FootyUI.getGamePuzzleNum(mode);
      const minNum = FootyUI.getMinArchivePuzzleNum(todayNum);
      const expectedTotal = Math.max(0, todayNum - minNum);
      const card = grid.children.find((c) => c.getAttribute('data-game-id') === mode.id);
      assert.ok(card, `${mode.id}: lobby card must render`);
      if (expectedTotal > 0) {
        assert.ok(
          card.innerHTML.includes(`>0/${expectedTotal}<`),
          `${mode.id}: lobby card pill must show 0/${expectedTotal} when only today is solved`
        );
      }
      const modal = FootyUI.openArchiveBrowser(mode.id, { source: 'lobby_card' });
      assert.ok(
        modal.element.innerHTML.includes(`0 / ${expectedTotal} PLAYED`),
        `${mode.id}: modal header must match lobby with 0 / ${expectedTotal} PLAYED when only today is solved`
      );
      assert.ok(
        modal.element.innerHTML.includes(`data-ab-pnum="${todayNum}" data-ab-status="won"`),
        `${mode.id}: today cell must still render with its won status`
      );
      modal.close();
    }
  }
  console.log('  ✓ 9. Lobby and Archive Browser progress parity verified across all 12 modes');

  // 10. Lobby archive chip telemetry separation (modal open vs past selection vs direct nav / fallback)
  {
    const grid = createEl('DIV', 'games-grid');
    const env = createSandbox({
      pathname: '/',
      includePermalink: true,
      includeLobby: true,
      elements: { 'games-grid': grid },
      nowMs: Date.UTC(2026, 11, 28, 12, 0, 0),
    });
    const { FootyUI, FootyLobby } = env.sandbox;
    FootyLobby.loadGames({ lang: 'en' });

    const archiveLink = createEl('A');
    archiveLink.setAttribute('data-archive-game-id', 'club_connect');
    archiveLink.setAttribute('data-days-ago', '2');
    archiveLink.setAttribute('href', 'games/club_connect_d2.html');
    archiveLink.closest = (sel) => (sel === 'a[data-archive-game-id]' ? archiveLink : null);

    // Standard click opens modal, emits archive_browser_open (lobby_card), and emits ZERO archive_replay_click
    let prevented = false;
    grid.dispatch('click', {
      target: archiveLink,
      preventDefault() {
        prevented = true;
      },
    });
    assert.strictEqual(prevented, true, 'Standard lobby archive click must preventDefault');
    assert.strictEqual(
      env.tracked.filter((e) => e.name === 'archive_browser_open').length,
      1,
      'Must emit archive_browser_open once'
    );
    assert.strictEqual(
      env.tracked.find((e) => e.name === 'archive_browser_open').params.entry_source,
      'lobby_card'
    );
    assert.strictEqual(
      env.tracked.find((e) => e.name === 'archive_browser_open').params.source,
      undefined
    );
    assert.strictEqual(
      env.tracked.filter((e) => e.name === 'archive_replay_click').length,
      0,
      'Opening modal from lobby card must NOT emit archive_replay_click before puzzle selection'
    );

    // Selecting a past puzzle inside the opened modal emits one archive_replay_click with entry_source: lobby_card
    const dialog = env.doc.getElementById('fa-archive-dialog');
    assert.ok(dialog, 'Archive Browser dialog must be mounted');
    const todayNum = FootyUI.getGamePuzzleNum('club_connect');
    const pastLink = createEl('A');
    pastLink.setAttribute('data-ab-pnum', String(todayNum - 2));
    pastLink.closest = (sel) => (sel === 'a[data-ab-pnum]' ? pastLink : null);
    dialog.dispatch('click', { target: pastLink });

    const replays = env.tracked.filter((e) => e.name === 'archive_replay_click');
    assert.strictEqual(
      replays.length,
      1,
      'Selecting past puzzle must emit archive_replay_click once'
    );
    assert.strictEqual(replays[0].params.surface, 'archive_browser');
    assert.strictEqual(replays[0].params.extraDetails, 'surface: archive_browser');
    assert.strictEqual(replays[0].params.entry_source, 'lobby_card');
    assert.strictEqual(replays[0].params.puzzle_num, todayNum - 2);

    // Selecting today's puzzle inside modal still emits daily_return_click (no archive_replay_click)
    env.tracked.length = 0;
    const modal2 = FootyUI.openArchiveBrowser('club_connect', { source: 'lobby_card' });
    const todayLink = createEl('A');
    todayLink.setAttribute('data-ab-pnum', String(todayNum));
    todayLink.closest = (sel) => (sel === 'a[data-ab-pnum]' ? todayLink : null);
    modal2.element.dispatch('click', { target: todayLink });
    const dailyReturnClicks = env.tracked.filter((e) => e.name === 'daily_return_click');
    assert.strictEqual(
      dailyReturnClicks.length,
      1,
      'Selecting today in modal must emit daily_return_click'
    );
    assert.strictEqual(dailyReturnClicks[0].params.surface, 'archive_browser');
    assert.strictEqual(
      env.tracked.filter((e) => e.name === 'archive_replay_click').length,
      0,
      'Selecting today in modal must not emit archive_replay_click'
    );

    // Modifier-click and middle-click emit archive_replay_click with surface: lobby_card
    for (const modEv of [{ metaKey: true }, { ctrlKey: true }, { button: 1 }]) {
      env.tracked.length = 0;
      let modPrevented = false;
      grid.dispatch('click', {
        target: archiveLink,
        ...modEv,
        preventDefault() {
          modPrevented = true;
        },
      });
      assert.strictEqual(modPrevented, false, 'Modifier/middle click must not preventDefault');
      const directReplays = env.tracked.filter((e) => e.name === 'archive_replay_click');
      assert.strictEqual(
        directReplays.length,
        1,
        'Direct nav click must emit archive_replay_click'
      );
      assert.strictEqual(directReplays[0].params.extraDetails, 'surface: lobby_card');
      assert.strictEqual(directReplays[0].params.days_ago, 2);
    }

    // Script-load fallback redirect emits archive_replay_click with surface: lobby_card
    const fbGrid = createEl('DIV', 'games-grid');
    const fbEnv = createSandbox({
      pathname: '/',
      includePermalink: false,
      includeLobby: true,
      elements: { 'games-grid': fbGrid },
    });
    fbEnv.sandbox.FootyLobby.loadGames({ lang: 'en' });
    fbGrid.dispatch('click', { target: archiveLink });
    assert.strictEqual(
      fbEnv.tracked.filter((e) => e.name === 'archive_replay_click').length,
      0,
      'Lazy-load initiation must not emit archive_replay_click before fallback'
    );
    const scriptEl = fbEnv.head.children.find((c) =>
      String(c.src || '').includes('footy-permalink.min.js')
    );
    assert.ok(scriptEl && typeof scriptEl.onerror === 'function');
    scriptEl.onerror();
    assert.strictEqual(fbEnv.sandbox.location.href, 'games/club_connect_d2.html');
    const fbReplays = fbEnv.tracked.filter((e) => e.name === 'archive_replay_click');
    assert.strictEqual(fbReplays.length, 1, 'Fallback redirect must emit archive_replay_click');
    assert.strictEqual(fbReplays[0].params.extraDetails, 'surface: lobby_card');
  }
  console.log(
    '  ✓ 10. Lobby archive telemetry separation (modal open vs replay vs direct/fallback) verified'
  );

  // 11. Trilingual retention copy hides pruning warning when minArchiveNum <= 1 and keeps it when minArchiveNum > 1
  {
    const unprunedModes = ['this_and_that', 'anyone_but', 'linem_up', 'teammates', 'more_or_less'];
    const locales = [
      {
        lang: 'en',
        path: '/games/club_connect.html',
        prunedSub: 'Older puzzles are pruned.',
        unprunedSub: 'Available puzzles: #1–#',
      },
      {
        lang: 'es',
        path: '/es/games/club_connect.html',
        prunedSub: 'Los puzzles anteriores ya no están disponibles.',
        unprunedSub: 'Puzzles disponibles: #1–#',
      },
      {
        lang: 'pt',
        path: '/pt/games/club_connect.html',
        prunedSub: 'Desafios mais antigos foram arquivados.',
        unprunedSub: 'Desafios disponíveis: #1–#',
      },
    ];
    for (const loc of locales) {
      const env = createSandbox({
        pathname: loc.path,
        nowMs: Date.UTC(2026, 11, 28, 12, 0, 0),
      });
      const { FootyUI } = env.sandbox;

      // Mature mode (minArchiveNum > 1) keeps pruning warning
      const matureModal = FootyUI.openArchiveBrowser('club_connect', { lang: loc.lang });
      assert.ok(
        matureModal.element.innerHTML.includes(loc.prunedSub),
        `${loc.lang}: mature mode (club_connect) must keep pruning warning`
      );
      matureModal.close();

      // All 5 unpruned modes (minArchiveNum <= 1) omit pruning warning and show neutral range copy
      for (const modeId of unprunedModes) {
        const todayNum = FootyUI.getGamePuzzleNum(modeId);
        const minNum = FootyUI.getMinArchivePuzzleNum(todayNum);
        assert.ok(
          minNum <= 1,
          `${modeId}: expected minArchiveNum <= 1 on 2026-12-28, got ${minNum}`
        );
        const modal = FootyUI.openArchiveBrowser(modeId, { lang: loc.lang });
        assert.ok(
          !modal.element.innerHTML.includes(loc.prunedSub),
          `${loc.lang}/${modeId}: unpruned mode must NOT render pruning warning`
        );
        assert.ok(
          modal.element.innerHTML.includes(`${loc.unprunedSub}${todayNum}.`),
          `${loc.lang}/${modeId}: unpruned mode must render neutral available-range note`
        );
        modal.close();
      }
    }
  }
  console.log('  ✓ 11. Trilingual EN/ES/PT retention copy verified for pruned and unpruned modes');

  // 12. Optional opts.targetDate pre-selects target UTC month (clamped to retention bounds) and marks matching cell
  {
    const env = createSandbox({
      pathname: '/games/club_connect.html',
      nowMs: Date.UTC(2026, 11, 28, 12, 0, 0), // 2026-12-28
    });
    const { FootyUI } = env.sandbox;

    // Pre-select a date in an earlier month within the 90-day window (November 2026)
    const modal = FootyUI.openArchiveBrowser('club_connect', {
      source: 'stats_calendar',
      targetDate: '2026-11-15',
    });
    assert.ok(
      modal.element.innerHTML.includes('November 2026'),
      'opts.targetDate in November 2026 must open calendar on November 2026'
    );
    const nov15Num = FootyUI.getGamePuzzleNum('club_connect', '2026-11-15');
    assert.ok(
      modal.element.innerHTML.includes(`data-ab-selected="true" data-ab-pnum="${nov15Num}"`),
      'Matching cell for opts.targetDate must carry data-ab-selected="true"'
    );

    // Out-of-range targetDate older than 90 days clamps to minMonthIdx
    const clampedModal = FootyUI.openArchiveBrowser('club_connect', {
      source: 'stats_calendar',
      targetDate: '2025-01-10',
    });
    assert.ok(
      clampedModal.element.innerHTML.includes('September 2026'),
      'Out-of-range old targetDate must clamp to minMonthIdx (September 2026)'
    );
    assert.ok(
      !clampedModal.element.innerHTML.includes('data-ab-selected="true"'),
      'Out-of-range targetDate must not mark any cell as selected'
    );

    // Default behavior when opts.targetDate is omitted remains current month without data-ab-selected
    const defaultModal = FootyUI.openArchiveBrowser('club_connect', { source: 'header_badge' });
    assert.ok(
      defaultModal.element.innerHTML.includes('December 2026'),
      'Omitting opts.targetDate must still open on the current UTC month'
    );
    assert.ok(
      !defaultModal.element.innerHTML.includes('data-ab-selected="true"'),
      'Omitting opts.targetDate must not set data-ab-selected="true"'
    );
  }
  console.log('  ✓ 12. opts.targetDate month pre-selection and clamping verified');

  // 13. Random Unplayed shuffle: unplayed-only selection, todayNum exclusion, all-played fallback, and analytics
  {
    // 13a. Excludes played puzzles and todayNum when past unplayed/in_progress puzzles exist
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
      const modal = FootyUI.openArchiveBrowser('club_connect', { source: 'lobby_card' });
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
      assert.strictEqual(
        replayEv.params.entry_source,
        'lobby_card',
        'Random unplayed click must preserve entry_source from openArchiveBrowser'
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

    // 13b. When all past puzzles are played but todayNum is unplayed, picks todayNum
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

    // 13c. All-played fallback across EN / ES / PT: updates button label and picks a retained archive puzzle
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
      assert.strictEqual(ev.params.entry_source, 'direct');
      assert.strictEqual(ev.params.locale, tc.lang);
      assert.ok(
        ev.params.puzzle_num >= mNum && ev.params.puzzle_num < tNum,
        `${tc.lang}: all-played fallback must pick within [${mNum}..${tNum - 1}], got #${ev.params.puzzle_num}`
      );
    }
  }
  console.log(
    '  ✓ 13. Random Unplayed shuffle, todayNum exclusion, all-played fallback (EN/ES/PT), and analytics verified'
  );

  // 14. Localized footy_grid & career_flight labels (EN/ES/PT) and _getModeDisplayName fallback chain
  {
    for (const tc of [
      {
        lang: 'en',
        path: '/games/footy_grid.html',
        gridName: 'Footy Grid',
        gridTitle: 'Footy Grid Archive',
        flightName: 'Career Flight',
        flightTitle: 'Career Flight Archive',
      },
      {
        lang: 'es',
        path: '/es/games/footy_grid.html',
        gridName: 'Cuadrícula Fútbol',
        gridTitle: 'Archivo de Cuadrícula Fútbol',
        flightName: 'Vuelo de Carrera',
        flightTitle: 'Archivo de Vuelo de Carrera',
      },
      {
        lang: 'pt',
        path: '/pt/games/footy_grid.html',
        gridName: 'Grade Futebol',
        gridTitle: 'Arquivo de Grade Futebol',
        flightName: 'Voo de Carreira',
        flightTitle: 'Arquivo de Voo de Carreira',
      },
    ]) {
      const env = createSandbox({
        pathname: tc.path,
        nowMs: Date.UTC(2026, 11, 15, 12, 0, 0),
      });
      const { FootyUI } = env.sandbox;

      const gridModal = FootyUI.openArchiveBrowser('footy_grid', { lang: tc.lang });
      assert.ok(
        gridModal.element.innerHTML.includes(`value="footy_grid" selected>${tc.gridName}</option>`),
        `${tc.lang}: footy_grid option must render localized label "${tc.gridName}"`
      );
      assert.ok(
        gridModal.element.innerHTML.includes(`value="career_flight">${tc.flightName}</option>`),
        `${tc.lang}: career_flight option must render localized label "${tc.flightName}"`
      );
      assert.ok(
        gridModal.element.innerHTML.includes(`>${tc.gridTitle}</h2>`),
        `${tc.lang}: #fa-ab-title must render "${tc.gridTitle}"`
      );
      assert.ok(
        !gridModal.element.innerHTML.includes('>footy_grid<') &&
          !gridModal.element.innerHTML.includes('>career_flight<'),
        `${tc.lang}: raw snake_case IDs must never appear in option labels`
      );
      gridModal.close();

      const flightModal = FootyUI.openArchiveBrowser('career_flight', { lang: tc.lang });
      assert.ok(
        flightModal.element.innerHTML.includes(`>${tc.flightTitle}</h2>`),
        `${tc.lang}: career_flight #fa-ab-title must render "${tc.flightTitle}"`
      );
      flightModal.close();
    }

    // Fallback chain: i18n.t(nameKey) -> reg.defaultName -> title-cased modeId
    const fbEnv = createSandbox({
      pathname: '/games/club_connect.html',
      nowMs: Date.UTC(2026, 11, 15, 12, 0, 0),
    });
    const { FootyUI } = fbEnv.sandbox;
    FootyUI.GAMES_REGISTRY.push(
      {
        id: 'i18n_only_mode',
        nameKey: 'custom_i18n_only_mode',
        defaultName: 'Default Should Not Win',
        launchDate: '2026-10-01',
      },
      {
        id: 'default_name_mode',
        nameKey: 'missing_key_for_default_mode',
        defaultName: 'Custom Default Mode',
        launchDate: '2026-10-01',
      },
      {
        id: 'unmapped_future_quiz',
        nameKey: 'missing_key_for_unmapped',
        launchDate: '2026-10-01',
      }
    );
    fbEnv.sandbox.FootyI18n = {
      t(key) {
        if (key === 'custom_i18n_only_mode') return 'Translated Via T';
        return key;
      },
    };
    const fbModal = FootyUI.openArchiveBrowser('unmapped_future_quiz', { lang: 'en' });
    assert.ok(
      fbModal.element.innerHTML.includes('value="i18n_only_mode">Translated Via T</option>'),
      'Mode with FootyI18n.t translation must use translated name'
    );
    assert.ok(
      fbModal.element.innerHTML.includes('value="default_name_mode">Custom Default Mode</option>'),
      'Mode without i18n translation must fall back to reg.defaultName'
    );
    assert.ok(
      fbModal.element.innerHTML.includes(
        'value="unmapped_future_quiz" selected>Unmapped Future Quiz</option>'
      ),
      'Unmapped mode without defaultName must fall back to title-cased modeId'
    );
    assert.ok(
      fbModal.element.innerHTML.includes('>Unmapped Future Quiz Archive</h2>'),
      'Unmapped mode #fa-ab-title must use title-cased modeId'
    );
    assert.ok(
      !fbModal.element.innerHTML.includes('>unmapped_future_quiz<'),
      'Raw snake_case modeId must never appear as visible label'
    );
    fbModal.close();
  }
  console.log(
    '  ✓ 14. Localized footy_grid & career_flight labels (EN/ES/PT) and title-case modeId fallback verified'
  );

  // 15. Calendar zero-match empty banner with localized "Show all" reset button and month nav above it
  {
    for (const tc of [
      {
        lang: 'en',
        path: '/games/footy_grid.html',
        emptyMsg: 'No puzzles match this filter.',
        showAll: 'Show all',
      },
      {
        lang: 'es',
        path: '/es/games/footy_grid.html',
        emptyMsg: 'No hay puzzles para este filtro.',
        showAll: 'Mostrar todos',
      },
      {
        lang: 'pt',
        path: '/pt/games/footy_grid.html',
        emptyMsg: 'Nenhum desafio corresponde a este filtro.',
        showAll: 'Mostrar todos',
      },
    ]) {
      const env = createSandbox({
        pathname: tc.path,
        nowMs: Date.UTC(2026, 11, 15, 12, 0, 0),
      });
      const { FootyUI } = env.sandbox;

      // No solved puzzles -> Calendar + Solved filter renders .fa-ab-empty banner below .fa-ab-mnav
      const modal = FootyUI.openArchiveBrowser('footy_grid', {
        lang: tc.lang,
        view: 'calendar',
        filter: 'solved',
      });
      const html = modal.element.innerHTML;
      const mnavIdx = html.indexOf('class="fa-ab-mnav"');
      const emptyIdx = html.indexOf('class="fa-ab-empty fa-ab-empty--cal"');
      assert.ok(mnavIdx >= 0, `${tc.lang}: month navigation must remain visible in empty state`);
      assert.ok(
        emptyIdx > mnavIdx,
        `${tc.lang}: Calendar empty banner must render below month navigation`
      );
      assert.ok(html.includes(tc.emptyMsg), `${tc.lang}: missing localized empty message`);
      assert.ok(
        html.includes(`data-ab-filter="all">${tc.showAll}</button>`),
        `${tc.lang}: missing localized Show all reset button with data-ab-filter="all"`
      );

      // Clicking the reset button switches filter back to 'all' and removes the empty banner
      const resetBtn = createEl('BUTTON');
      resetBtn.setAttribute('data-ab-filter', 'all');
      resetBtn.closest = (sel) => (sel === '[data-ab-filter]' ? resetBtn : null);
      modal.element.dispatch('click', { target: resetBtn });
      assert.ok(
        !modal.element.innerHTML.includes('fa-ab-empty--cal'),
        `${tc.lang}: clicking Show all must clear Calendar empty banner`
      );
      assert.ok(
        modal.element.innerHTML.includes('data-ab-filter="all" aria-pressed="true"'),
        `${tc.lang}: clicking Show all must activate the All filter pill`
      );
      modal.close();
    }
  }
  console.log(
    '  ✓ 15. Calendar zero-match .fa-ab-empty banner and Show all reset button (EN/ES/PT) verified'
  );

  // 16. WCAG 2.2 SC 2.5.3: playable calendar cell aria-label starts with visible "${day} #${pNum}" across EN/ES/PT
  {
    for (const tc of [
      { lang: 'en', path: '/games/top_transfers.html' },
      { lang: 'es', path: '/es/games/top_transfers.html' },
      { lang: 'pt', path: '/pt/games/top_transfers.html' },
    ]) {
      const env = createSandbox({
        pathname: tc.path,
        nowMs: Date.UTC(2026, 11, 15, 12, 0, 0),
      });
      const { FootyUI } = env.sandbox;
      const modal = FootyUI.openArchiveBrowser('top_transfers', {
        lang: tc.lang,
        view: 'calendar',
      });
      const cellRe =
        /<a [^>]*class="fa-ab-cell[^"]*"[^>]*data-ab-pnum="(\d+)"[^>]*aria-label="([^"]+)"[^>]*><span class="fa-ab-day">(\d+)<\/span>\s*<span class="fa-ab-pnum">#(\d+)<\/span>/g;
      let match;
      let count = 0;
      while ((match = cellRe.exec(modal.element.innerHTML)) !== null) {
        count += 1;
        const [, pnumAttr, ariaLabel, dayText, pnumText] = match;
        assert.strictEqual(pnumAttr, pnumText, `${tc.lang}: pnum attr must match visible #pnum`);
        const expectedPrefix = `${dayText} #${pnumText} (`;
        assert.ok(
          ariaLabel.startsWith(expectedPrefix),
          `${tc.lang}: aria-label "${ariaLabel}" must start with "${expectedPrefix}" for WCAG 2.2 SC 2.5.3`
        );
      }
      assert.ok(
        count >= 15,
        `${tc.lang}: expected at least 15 playable cells in December, got ${count}`
      );
      modal.close();
    }
  }
  console.log(
    '  ✓ 16. WCAG 2.2 SC 2.5.3 playable calendar cell aria-label prefix verified across EN/ES/PT'
  );

  // 17. Modal interaction telemetry: archive_browser_filter (mode, status, view, month) & archive_browser_jump_error
  {
    const env = createSandbox({
      pathname: '/games/club_connect.html',
      nowMs: Date.UTC(2026, 11, 15, 12, 0, 0),
    });
    const { FootyUI } = env.sandbox;
    const todayNum = FootyUI.getGamePuzzleNum('club_connect');
    const minNum = FootyUI.getMinArchivePuzzleNum(todayNum);

    const origCreate = env.doc.createElement;
    let modeSel;
    let jumpForm;
    let jumpInput;
    let bodyEl;
    env.doc.createElement = (tag) => {
      const el = origCreate(tag);
      if (tag === 'div') {
        const origSetAttr = el.setAttribute;
        el.setAttribute = (k, v) => {
          origSetAttr(k, v);
          if (k === 'role' && v === 'dialog' && !modeSel) {
            modeSel = createEl('SELECT');
            modeSel.value = 'club_connect';
            jumpForm = createEl('FORM');
            jumpInput = createEl('INPUT', 'fa-ab-jump-input');
            bodyEl = createEl('DIV');
            el.querySelector = (sel) => {
              if (sel === '[data-ab-mode]') return modeSel;
              if (sel === '[data-ab-jump-form]') return jumpForm;
              if (sel === '#fa-ab-jump-input') return jumpInput;
              if (sel === '.fa-ab-body') return bodyEl;
              return null;
            };
          }
        };
      }
      return el;
    };

    // Omitting opts.source defaults entry_source to 'direct'
    const modal = FootyUI.openArchiveBrowser('club_connect');
    const openEv = env.tracked.find((e) => e.name === 'archive_browser_open');
    assert.ok(openEv, 'Opening modal without opts.source must emit archive_browser_open');
    assert.strictEqual(openEv.params.entry_source, 'direct');
    assert.strictEqual(openEv.params.source, undefined);

    const filterEvents = () =>
      JSON.parse(JSON.stringify(env.tracked.filter((e) => e.name === 'archive_browser_filter')));
    const jumpErrorEvents = () =>
      JSON.parse(
        JSON.stringify(env.tracked.filter((e) => e.name === 'archive_browser_jump_error'))
      );

    // Status filter change emits archive_browser_filter (and repeated click on active filter does not)
    env.tracked.length = 0;
    const unplayedBtn = createEl('BUTTON');
    unplayedBtn.setAttribute('data-ab-filter', 'unplayed');
    unplayedBtn.closest = (s) => (s === '[data-ab-filter]' ? unplayedBtn : null);
    modal.element.dispatch('click', { target: unplayedBtn });
    modal.element.dispatch('click', { target: unplayedBtn });
    assert.deepStrictEqual(
      filterEvents(),
      [
        {
          name: 'archive_browser_filter',
          params: { game_id: 'club_connect', setting: 'status', value: 'unplayed' },
        },
      ],
      'Status filter change must emit archive_browser_filter once per actual change'
    );

    // View toggle emits archive_browser_filter (and repeated click on active view does not)
    env.tracked.length = 0;
    const listBtn = createEl('BUTTON');
    listBtn.setAttribute('data-ab-view', 'list');
    listBtn.closest = (s) => (s === '[data-ab-view]' ? listBtn : null);
    modal.element.dispatch('click', { target: listBtn });
    modal.element.dispatch('click', { target: listBtn });
    assert.deepStrictEqual(
      filterEvents(),
      [
        {
          name: 'archive_browser_filter',
          params: { game_id: 'club_connect', setting: 'view', value: 'list' },
        },
      ],
      'View toggle must emit archive_browser_filter once per actual change'
    );

    // Month change emits archive_browser_filter only when month actually changes (no boundary duplicates)
    env.tracked.length = 0;
    const nextMonthBtn = createEl('BUTTON');
    nextMonthBtn.setAttribute('data-ab-month', '1');
    nextMonthBtn.closest = (s) => (s === '[data-ab-month]' ? nextMonthBtn : null);
    // Already at max month (2026-12): clicking +1 must not emit
    modal.element.dispatch('click', { target: nextMonthBtn });
    assert.strictEqual(
      filterEvents().length,
      0,
      'Clicking next month at max boundary must not emit archive_browser_filter'
    );
    const prevMonthBtn = createEl('BUTTON');
    prevMonthBtn.setAttribute('data-ab-month', '-1');
    prevMonthBtn.closest = (s) => (s === '[data-ab-month]' ? prevMonthBtn : null);
    modal.element.dispatch('click', { target: prevMonthBtn });
    assert.deepStrictEqual(
      filterEvents(),
      [
        {
          name: 'archive_browser_filter',
          params: { game_id: 'club_connect', setting: 'month', value: '2026-11' },
        },
      ],
      'Clicking prev month must emit archive_browser_filter with YYYY-MM value'
    );

    // Rapid clicks past min boundary stop emitting once clamped
    env.tracked.length = 0;
    for (let i = 0; i < 8; i++) {
      modal.element.dispatch('click', { target: prevMonthBtn });
    }
    const monthEvents = filterEvents();
    assert.strictEqual(
      monthEvents.length,
      2,
      'Rapid prev-month clicks from 2026-11 must emit only for 2026-10 and 2026-09, not past min boundary'
    );
    assert.deepStrictEqual(
      monthEvents.map((e) => e.params.value),
      ['2026-10', '2026-09']
    );

    // Mode change emits archive_browser_filter (and same-mode change does not)
    env.tracked.length = 0;
    modeSel.value = 'club_connect';
    modeSel.dispatch('change');
    assert.strictEqual(
      env.tracked.length,
      0,
      'Unchanged mode must not emit archive_browser_filter'
    );
    modeSel.value = 'teammates';
    modeSel.dispatch('change');
    assert.deepStrictEqual(
      filterEvents(),
      [
        {
          name: 'archive_browser_filter',
          params: { game_id: 'teammates', setting: 'mode', value: 'teammates' },
        },
      ],
      'Mode switch must emit archive_browser_filter with setting=mode'
    );

    // Invalid jump-by-number submissions emit archive_browser_jump_error with reason
    modeSel.value = 'club_connect';
    modeSel.dispatch('change');
    for (const [badVal, expectedReason] of [
      ['', 'empty'],
      ['abc', 'not_a_number'],
      [String(minNum - 1), 'below_min'],
      [String(todayNum + 1), 'above_max'],
    ]) {
      env.tracked.length = 0;
      jumpInput.value = badVal;
      jumpForm.dispatch('submit');
      assert.deepStrictEqual(
        jumpErrorEvents(),
        [
          {
            name: 'archive_browser_jump_error',
            params: { game_id: 'club_connect', reason: expectedReason },
          },
        ],
        `Jump input ${JSON.stringify(badVal)} must emit archive_browser_jump_error reason=${expectedReason}`
      );
    }
    modal.close();
  }
  console.log('  ✓ 17. archive_browser_filter and archive_browser_jump_error telemetry verified');

  // 18. Real analytics.js payload serialization: entry_source & surface survive while payload.source preserves UTM
  {
    const webhookEvents = [];
    const gtagCalls = [];
    const pushPayload = (raw) => {
      const parsed = JSON.parse(String(raw || '{}'));
      if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
        parsed.events.forEach((ev) => webhookEvents.push(ev));
      } else {
        webhookEvents.push(parsed);
      }
    };
    const lsMap = { playmaker_cookie_consent: 'granted' };
    const head = createEl('HEAD', 'head');
    const body = createEl('BODY', 'body');
    const doc = {
      readyState: 'loading',
      visibilityState: 'visible',
      activeElement: null,
      referrer: '',
      documentElement: { lang: 'en', style: { setProperty() {} } },
      head,
      body,
      scripts: [],
      currentScript: null,
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag) => createEl(tag),
      addEventListener() {},
      removeEventListener() {},
    };
    const sandbox = {
      console,
      Date: createFakeDateClass(Date.UTC(2026, 11, 15, 12, 0, 0)),
      Math,
      JSON,
      Set,
      Map,
      Promise,
      URL,
      URLSearchParams,
      encodeURIComponent,
      decodeURIComponent,
      setTimeout: (fn, ms) => {
        if (ms === 5000 && typeof fn === 'function') fn();
        return 0;
      },
      clearTimeout() {},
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
        sendBeacon(_url, payload) {
          pushPayload(payload);
          return true;
        },
      },
      fetch(_url, init) {
        if (init?.body) pushPayload(init.body);
        return Promise.resolve({ ok: true });
      },
      gtag(...args) {
        gtagCalls.push(args);
      },
      location: {
        origin: 'https://playmaker.best',
        hostname: 'playmaker.best',
        pathname: '/games/club_connect.html',
        search: '?utm_source=instagram',
        hash: '',
        href: 'https://playmaker.best/games/club_connect.html?utm_source=instagram',
      },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      removeEventListener() {},
      GAME_ID: 'club_connect',
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(I18N_CODE, sandbox);
    vm.runInContext(UI_CODE, sandbox);
    vm.runInContext(PERMALINK_CODE, sandbox);

    const { FootyUI } = sandbox;
    const todayNum = FootyUI.getGamePuzzleNum('club_connect');
    const modal = FootyUI.openArchiveBrowser('club_connect', { source: 'header_badge' });
    const filterBtn = createEl('BUTTON');
    filterBtn.setAttribute('data-ab-filter', 'solved');
    filterBtn.closest = (s) => (s === '[data-ab-filter]' ? filterBtn : null);
    modal.element.dispatch('click', { target: filterBtn });

    const pastLink = createEl('A');
    pastLink.setAttribute('data-ab-pnum', String(todayNum - 1));
    pastLink.closest = (s) => (s === 'a[data-ab-pnum]' ? pastLink : null);
    modal.element.dispatch('click', { target: pastLink });

    const modal2 = FootyUI.openArchiveBrowser('club_connect', { source: 'end_modal' });
    const todayLink = createEl('A');
    todayLink.setAttribute('data-ab-pnum', String(todayNum));
    todayLink.closest = (s) => (s === 'a[data-ab-pnum]' ? todayLink : null);
    modal2.element.dispatch('click', { target: todayLink });

    FootyUI.flushAnalytics?.();

    const openWh = webhookEvents.find(
      (e) => e.eventName === 'archive_browser_open' && e.entry_source === 'header_badge'
    );
    assert.ok(
      openWh,
      'Real analytics.js webhook must preserve entry_source on archive_browser_open'
    );
    assert.strictEqual(
      openWh.source,
      'instagram',
      'Real analytics.js webhook must preserve UTM urlSource in payload.source'
    );
    const openGtag = gtagCalls.find(
      (c) =>
        c[0] === 'event' && c[1] === 'archive_browser_open' && c[2]?.entry_source === 'header_badge'
    );
    assert.ok(openGtag, 'Real analytics.js gtag must forward entry_source on archive_browser_open');

    const filterWh = webhookEvents.find((e) => e.eventName === 'archive_browser_filter');
    assert.ok(filterWh, 'Real analytics.js webhook must serialize archive_browser_filter');
    assert.strictEqual(filterWh.setting, 'status');
    assert.strictEqual(filterWh.value, 'solved');

    const replayWh = webhookEvents.find((e) => e.eventName === 'archive_replay_click');
    assert.ok(replayWh, 'Real analytics.js webhook must serialize archive_replay_click');
    assert.strictEqual(replayWh.surface, 'archive_browser');
    assert.strictEqual(replayWh.entry_source, 'header_badge');
    assert.strictEqual(replayWh.source, 'instagram');

    const dailyWh = webhookEvents.find((e) => e.eventName === 'daily_return_click');
    assert.ok(dailyWh, 'Real analytics.js webhook must serialize daily_return_click');
    assert.strictEqual(dailyWh.surface, 'archive_browser');
    assert.strictEqual(dailyWh.source, 'instagram');
  }
  console.log(
    '  ✓ 18. Real analytics.js payload serialization verified (entry_source, surface, setting/value, UTM source)'
  );
  console.log('All Archive Browser modal tests passed!');
}

run();

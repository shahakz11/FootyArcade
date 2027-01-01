/**
 * Unit & integration tests for full milestone badge and Trophy Shelf lifecycle telemetry:
 * 1. Live `milestone_unlocked` emission vs backfill & archive/league/pass-and-play suppression
 * 2. Post-game `milestone_banner_shown` once-per-render emission for non-league daily completions
 * 3. Direct Trophy Shelf opens (`#fa-hub-badges-chip` & delegated `[data-action="open-trophy-shelf"]`)
 *    emitting `stats_modal_open` with `game_id: 'lobby'`, `target: 'trophies'`, and distinct `entry_source`,
 *    while preserving desktop `#stats-btn` `entry_source: undefined`
 * 4. `shareMilestoneCard` outcome telemetry: `milestone_badge_share`, `native_share_cancelled`,
 *    `image_download_failed`, and `image_error` with sanitized `outcome_reason`
 * 5. Pre-consent queue protection under >20 events for `milestone_unlocked`, `milestone_badge_share`,
 *    `daily_scorecard_share`, `backup_export`, `backup_restore`, and `daily_reminder_*`, plus
 *    immediate clear on denied consent
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const SHELL_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');
const LOBBY_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');

const ALL_12_GAMES = [
  'top_scorers',
  'top_transfers',
  'club_connect',
  'played_with',
  'passport_fc',
  'linem_up',
  'teammates',
  'player_chain',
  'more_or_less',
  'this_and_that',
  'anyone_but',
  'career_flight',
  'transfer_destination',
];

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) {
      return store.has(String(k)) ? store.get(String(k)) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(String(k));
    },
    clear() {
      store.clear();
    },
    get length() {
      return store.size;
    },
    key(i) {
      return Array.from(store.keys())[i] ?? null;
    },
  };
}

function createMockElement(tagName, id = '', doc = null) {
  const classes = new Set();
  const attrs = new Map();
  const listeners = new Map();
  const children = [];
  const dataset = {};

  const el = {
    tagName: String(tagName || 'DIV').toUpperCase(),
    nodeType: 1,
    style: {},
    dataset,
    children,
    parentNode: null,
    parentElement: null,
    disabled: false,
    _innerHTML: '',
    _textContent: '',
    get id() {
      return attrs.get('id') || '';
    },
    set id(v) {
      if (v) {
        attrs.set('id', String(v));
        doc?._registerEl?.(String(v), el);
      }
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
      toggle: (c, force) => {
        const shouldAdd = force === undefined ? !classes.has(c) : Boolean(force);
        if (shouldAdd) classes.add(c);
        else classes.delete(c);
        return shouldAdd;
      },
    },
    get innerHTML() {
      return el._innerHTML;
    },
    set innerHTML(v) {
      el._innerHTML = String(v || '');
    },
    get textContent() {
      return el._textContent;
    },
    set textContent(v) {
      el._textContent = String(v || '');
    },
    get firstChild() {
      return children[0] || null;
    },
    get nextSibling() {
      if (!el.parentNode) return null;
      const idx = el.parentNode.children.indexOf(el);
      return idx >= 0 ? el.parentNode.children[idx + 1] || null : null;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'id') doc?._registerEl?.(String(v), el);
      if (k.startsWith('data-')) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        dataset[camel] = String(v);
      }
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = el;
      child.parentElement = el;
      children.push(child);
      if (child.id) doc?._registerEl?.(child.id, child);
      return child;
    },
    insertBefore(newNode, refNode) {
      if (!newNode) return newNode;
      newNode.parentNode = el;
      newNode.parentElement = el;
      const idx = children.indexOf(refNode);
      if (idx >= 0) children.splice(idx, 0, newNode);
      else children.push(newNode);
      if (newNode.id) doc?._registerEl?.(newNode.id, newNode);
      return newNode;
    },
    remove() {
      if (el.parentNode) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
      }
      el.parentNode = null;
      el.parentElement = null;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    matches(sel) {
      return String(sel)
        .split(',')
        .map((s) => s.trim())
        .some((part) => {
          if (part.startsWith('#')) return el.id === part.slice(1);
          const attrMatch = part.match(/^\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/);
          if (attrMatch) return el.getAttribute(attrMatch[1]) === attrMatch[2];
          if (part.startsWith('.')) return classes.has(part.slice(1));
          return el.tagName.toLowerCase() === part.toLowerCase();
        });
    },
    closest(sel) {
      let cur = el;
      while (cur) {
        if (typeof cur.matches === 'function' && cur.matches(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchEvent(evt) {
      const e = evt || { type: 'click', target: el };
      if (!e.target) e.target = el;
      if (!e.preventDefault) e.preventDefault = () => {};
      if (!e.stopPropagation) {
        e._stopped = false;
        e.stopPropagation = () => {
          e._stopped = true;
        };
      }
      const list = listeners.get(e.type) || [];
      for (const fn of list) fn(e);
      if (e.type === 'click' && typeof el.onclick === 'function') {
        el.onclick(e);
      }
      if (!e._stopped && el.parentNode && el.parentNode.dispatchEvent) {
        el.parentNode.dispatchEvent(e);
      } else if (!e._stopped && doc && doc._dispatchDocEvent) {
        doc._dispatchDocEvent(e);
      }
    },
    click() {
      el.dispatchEvent({ type: 'click', target: el });
    },
    focus() {
      if (doc) doc.activeElement = el;
    },
    querySelector(sel) {
      if (!sel) return null;
      if (sel.startsWith('#')) {
        const targetId = sel.slice(1);
        const found = doc?.getElementById?.(targetId);
        if (found) return found;
        if (el._innerHTML.includes(`id="${targetId}"`)) {
          const stub = createMockElement('button', targetId, doc);
          stub.parentNode = el;
          stub.parentElement = el;
          return stub;
        }
      }
      const stack = [...children];
      while (stack.length) {
        const cur = stack.shift();
        if (cur.matches?.(sel)) return cur;
        if (cur.children?.length) stack.push(...cur.children);
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      const stack = [...children];
      while (stack.length) {
        const cur = stack.shift();
        if (!sel || cur.matches?.(sel)) out.push(cur);
        if (cur.children?.length) stack.push(...cur.children);
      }
      return out;
    },
  };
  if (id) el.id = id;
  return el;
}

function createRuntimeEnv(opts = {}) {
  const url = opts.url || 'https://playmaker.best/games/transfer_destination.html';
  const parsedUrl = new URL(url);
  const localStorage = createMemoryStorage();
  const sessionStorage = createMemoryStorage();
  if (opts.consent === 'granted') localStorage.setItem('footy_analytics_consent', 'granted');
  else if (opts.consent === 'denied') localStorage.setItem('footy_analytics_consent', 'denied');

  const elementsById = new Map();
  const docListeners = new Map();
  const doc = {
    readyState: 'complete',
    referrer: '',
    visibilityState: 'visible',
    activeElement: null,
    documentElement: {
      lang: opts.lang || 'en',
      getAttribute: () => null,
      setAttribute: () => {},
      classList: { contains: () => false, add: () => {}, remove: () => {} },
    },
    _registerEl(id, el) {
      elementsById.set(id, el);
    },
    _dispatchDocEvent(e) {
      const list = docListeners.get(e.type) || [];
      for (const fn of list) fn(e);
    },
    createElement(tag) {
      return createMockElement(tag, '', doc);
    },
    getElementById(id) {
      return elementsById.get(id) || null;
    },
    querySelector(sel) {
      if (sel && sel.startsWith('#')) return elementsById.get(sel.slice(1)) || null;
      return doc.body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return doc.body.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };
  doc.body = createMockElement('body', 'body', doc);
  doc.head = createMockElement('head', 'head', doc);

  const emittedEvents = [];
  const fetch = (fetchUrl, fetchOpts) => {
    try {
      const parsed = JSON.parse(fetchOpts?.body || '{}');
      if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
        emittedEvents.push(...parsed.events);
      } else if (parsed.eventName) {
        emittedEvents.push(parsed);
      }
    } catch (_) {}
    return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
  };

  const pendingTimers = new Set();
  const sandbox = {
    console,
    URL,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Promise,
    Error,
    TypeError,
    setTimeout: (fn) => {
      const handle = { unref() {}, _fn: fn };
      pendingTimers.add(handle);
      return handle;
    },
    clearTimeout: (handle) => {
      pendingTimers.delete(handle);
    },
    setInterval: () => ({ unref() {} }),
    clearInterval: () => {},
    localStorage,
    sessionStorage,
    document: doc,
    location: {
      href: parsedUrl.href,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
      hash: parsedUrl.hash,
    },
    navigator: {
      onLine: true,
      sendBeacon: (beaconUrl, body) => {
        try {
          const parsed = JSON.parse(String(body || '{}'));
          if (parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
            emittedEvents.push(...parsed.events);
          } else if (parsed.eventName) {
            emittedEvents.push(parsed);
          }
        } catch (_) {}
        return true;
      },
    },
    fetch,
    innerWidth: 1280,
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    removeEventListener: () => {},
    scrollTo: () => {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const ctx = vm.createContext(sandbox);
  const code = opts.useShell ? SHELL_CODE : UI_CODE;
  vm.runInContext(code, ctx);
  if (opts.consent === 'granted' || opts.consent === 'denied') {
    ctx.FootyConsent?.setConsent?.(opts.consent);
  }
  if (opts.loadLobby) {
    vm.runInContext(LOBBY_CODE, ctx);
  }

  // Drain any queued outbound analytics batches via pending timers
  const flush = () => {
    const timers = Array.from(pendingTimers);
    pendingTimers.clear();
    for (const t of timers) {
      if (typeof t._fn === 'function') t._fn();
    }
  };
  const clearEvents = () => {
    flush();
    emittedEvents.length = 0;
  };
  const getEvents = (name) => {
    flush();
    return name ? emittedEvents.filter((e) => e.eventName === name) : emittedEvents.slice();
  };

  return { ctx, doc, localStorage, sessionStorage, getEvents, clearEvents, flush };
}

async function runTests() {
  console.log('▶ Running Milestone & Trophy Shelf Lifecycle Telemetry Tests...\n');

  // ---------------------------------------------------------------------------
  // 1. Live `milestone_unlocked` vs backfill & archive/league/pass-and-play suppression
  // ---------------------------------------------------------------------------
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/transfer_destination.html',
      consent: 'granted',
    });
    const { ctx, localStorage, clearEvents, getEvents } = env;
    const day = '2026-04-10';
    for (let i = 0; i < ALL_12_GAMES.length - 1; i++) {
      localStorage.setItem(
        `footy_v2_${ALL_12_GAMES[i]}`,
        JSON.stringify({
          played: 1,
          won: 1,
          currentStreak: 1,
          bestStreak: 1,
          lastPlayedDate: day,
          history: {
            [300 + i]: { date: day, won: true, outcome: 'win', score: 8, maxScore: 10 },
          },
        })
      );
    }
    localStorage.setItem(
      'footy_v2_footy_grid',
      JSON.stringify({
        played: 1,
        won: 1,
        currentStreak: 1,
        bestStreak: 1,
        lastPlayedDate: day,
        history: {
          311: { date: day, won: true, outcome: 'win', score: 9, maxScore: 9 },
        },
      })
    );

    clearEvents();

    // Historical backfill via footy-shell must emit ZERO milestone_unlocked events
    const backfillEnv = createRuntimeEnv({
      url: 'https://playmaker.best/',
      consent: 'granted',
      useShell: true,
    });
    for (let i = 0; i < ALL_12_GAMES.length - 1; i++) {
      backfillEnv.localStorage.setItem(
        `footy_v2_${ALL_12_GAMES[i]}`,
        JSON.stringify({
          played: 1,
          won: 1,
          currentStreak: 1,
          bestStreak: 1,
          lastPlayedDate: day,
          history: {
            [300 + i]: { date: day, won: true, outcome: 'win', score: 8, maxScore: 10 },
          },
        })
      );
    }
    backfillEnv.clearEvents();
    const backfilled = backfillEnv.ctx.FootyUI.ensureMilestonesBackfilled(day);
    assert.ok(backfilled.unlocked.wins_10, 'Backfill should unlock historical wins_10');
    assert.strictEqual(
      backfillEnv.getEvents('milestone_unlocked').length,
      0,
      'Backfill must emit zero milestone_unlocked events'
    );

    // Excluded modes must emit ZERO milestone_unlocked events
    const StorageCtor = ctx.FootyUI.FootyStorage;
    const archiveStorage = new StorageCtor('bit_transfer_destination');
    archiveStorage.recordResult(true, 10, 10, null, { isBackInTime: true });
    const leagueStorage = new StorageCtor('transfer_destination_league_ucl');
    leagueStorage.recordResult(true, 10, 10);
    const pnpStorage = new StorageCtor('pass_and_play');
    pnpStorage.recordResult(true, 10, 10);
    assert.strictEqual(
      getEvents('milestone_unlocked').length,
      0,
      'Archive, league pack, and pass-and-play modes must emit zero milestone_unlocked events'
    );

    // Live daily completion of 12th mode on un-backfilled storage:
    // backfills historical wins_10 silently (0 events) and emits milestone_unlocked ONLY for fresh sweep_1 + explorer_12
    const realDate = ctx.Date;
    const fixedNow = new Date('2026-04-10T15:00:00Z');
    ctx.Date = class extends realDate {
      constructor(...args) {
        if (args.length === 0) return new realDate(fixedNow.getTime());
        return new realDate(...args);
      }
      static now() {
        return fixedNow.getTime();
      }
    };
    try {
      // Pass & Play active runtime guard must suppress milestone_unlocked even on a daily gameId
      ctx.FootyPassAndPlay = { isActive: () => true };
      const pnpLiveStorage = new StorageCtor('transfer_destination');
      pnpLiveStorage.recordResult(409, true, 10, 10, false, 'win', { puzzleDate: '2026-04-09' });
      assert.strictEqual(
        getEvents('milestone_unlocked').length,
        0,
        'Active Pass & Play runtime must suppress milestone_unlocked'
      );
      delete ctx.FootyPassAndPlay;

      const liveStorage = new StorageCtor('transfer_destination');
      const result = liveStorage.recordResult(410, true, 10, 10, false, 'win', {
        puzzleDate: day,
      });
      assert.strictEqual(result.newlyUnlockedMilestones.length, 2);
      const unlockEvents = getEvents('milestone_unlocked');
      assert.strictEqual(
        unlockEvents.length,
        2,
        'Live daily completion crossing 2 thresholds must emit 2 milestone_unlocked events (and 0 for backfilled wins_10)'
      );
      const byTarget = Object.fromEntries(unlockEvents.map((e) => [e.target, e]));
      assert.ok(byTarget.sweep_1, 'Expected milestone_unlocked for sweep_1');
      assert.ok(byTarget.explorer_12, 'Expected milestone_unlocked for explorer_12');
      assert.strictEqual(
        byTarget.wins_10,
        undefined,
        'Backfilled wins_10 must not emit milestone_unlocked'
      );
      assert.strictEqual(byTarget.sweep_1.total_count, 3, 'total_count must equal total unlocked');
      assert.strictEqual(
        byTarget.explorer_12.total_count,
        3,
        'total_count must equal total unlocked'
      );
      assert.ok(
        String(byTarget.sweep_1.extraDetails).includes('category: sweep'),
        'milestone_unlocked must include badge category'
      );
      assert.ok(
        String(byTarget.explorer_12.extraDetails).includes('category: explorer'),
        'milestone_unlocked must include badge category'
      );
    } finally {
      ctx.Date = realDate;
    }
    console.log(
      '✓ 1. Live milestone_unlocked emitted once per badge; backfill & non-daily modes suppressed'
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Post-game `milestone_banner_shown` once-per-render for non-league daily completions
  // ---------------------------------------------------------------------------
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/games/transfer_destination.html',
      consent: 'granted',
    });
    const { ctx, doc, clearEvents, getEvents } = env;

    // Set up minimal #result-modal DOM
    const modal = doc.createElement('div');
    modal.id = 'result-modal';
    const card = doc.createElement('div');
    card.className = 'fa-modal-card';
    modal.appendChild(card);
    doc.body.appendChild(modal);

    const modalInstance = new ctx.FootyUI.FootyModal({ modalId: 'result-modal' });

    clearEvents();
    modalInstance.show({
      gameId: 'transfer_destination',
      puzzleNum: 410,
      won: true,
      score: 10,
      maxScore: 10,
      newlyUnlockedMilestones: [
        { id: 'sweep_1', category: 'sweep', icon: 'shield', accent: 'green', target: 1 },
        { id: 'explorer_12', category: 'explorer', icon: 'compass', accent: 'green', target: 12 },
      ],
    });

    const bannerEvents = getEvents('milestone_banner_shown');
    assert.strictEqual(
      bannerEvents.length,
      1,
      'Rendering the milestone banner must emit milestone_banner_shown once'
    );
    assert.strictEqual(bannerEvents[0].target, 'sweep_1', 'target must be primary badge id');
    assert.strictEqual(
      bannerEvents[0].total_count,
      2,
      'total_count must be count of newly unlocked badges'
    );
    assert.ok(
      String(bannerEvents[0].extraDetails).includes('category: sweep'),
      'milestone_banner_shown must include primary badge category'
    );

    // League mode must NOT render banner or emit milestone_banner_shown
    clearEvents();
    ctx.FootyLeagueMode = { active: { slug: 'premier-league', leagueName: 'Premier League' } };
    modalInstance.show({
      gameId: 'transfer_destination',
      puzzleNum: 410,
      won: true,
      score: 10,
      maxScore: 10,
      newlyUnlockedMilestones: [
        { id: 'wins_10', category: 'wins', icon: 'trophy', accent: 'green', target: 10 },
      ],
    });
    delete ctx.FootyLeagueMode;
    assert.strictEqual(
      getEvents('milestone_banner_shown').length,
      0,
      'League mode must not emit milestone_banner_shown'
    );
    console.log(
      '✓ 2. milestone_banner_shown emitted once per render for non-league daily completions'
    );
  }

  // ---------------------------------------------------------------------------
  // 3. Direct Trophy Shelf opens (`#fa-hub-badges-chip` & delegated `[data-action="open-trophy-shelf"]`)
  // ---------------------------------------------------------------------------
  {
    // 3a. Lobby badges chip in footy-lobby.js + footy-ui.js
    const lobbyEnv = createRuntimeEnv({
      url: 'https://playmaker.best/',
      consent: 'granted',
      loadLobby: true,
    });
    const { ctx: lobbyCtx, doc: lobbyDoc, clearEvents, getEvents } = lobbyEnv;

    const strip = lobbyDoc.createElement('div');
    strip.id = 'fa-daily-progress-strip';
    lobbyDoc.body.appendChild(strip);

    lobbyCtx.FootyLobby.renderDailyProgressStrip({
      lang: 'en',
      snapshot: {
        completed: 2,
        total: 12,
        allCompleted: false,
        games: [],
      },
      arcadeStreak: 3,
      dateStr: '2026-04-10',
    });

    const chip = lobbyDoc.createElement('button');
    chip.id = 'fa-hub-badges-chip';
    chip.setAttribute('data-action', 'open-lobby-stats');
    chip.setAttribute('data-view', 'trophies');
    chip.setAttribute('data-entry-source', 'lobby_badges_chip');
    strip.appendChild(chip);

    // Re-render so click listener binds to chip element
    lobbyCtx.FootyLobby.renderDailyProgressStrip({
      lang: 'en',
      snapshot: {
        completed: 2,
        total: 12,
        allCompleted: false,
        games: [],
      },
      arcadeStreak: 3,
      dateStr: '2026-04-10',
    });

    clearEvents();
    chip.click();
    const chipOpens = getEvents('stats_modal_open');
    assert.strictEqual(chipOpens.length, 1, 'Clicking #fa-hub-badges-chip must open stats modal');
    assert.strictEqual(chipOpens[0].gameId, 'lobby');
    assert.strictEqual(chipOpens[0].target, 'trophies');
    assert.strictEqual(chipOpens[0].entry_source, 'lobby_badges_chip');

    // 3b. Delegated [data-action="open-trophy-shelf"] in footy-shell.js
    const shellEnv = createRuntimeEnv({
      url: 'https://playmaker.best/about.html',
      consent: 'granted',
      useShell: true,
    });
    const shelfBtn = shellEnv.doc.createElement('button');
    shelfBtn.setAttribute('data-action', 'open-trophy-shelf');
    shellEnv.doc.body.appendChild(shelfBtn);

    shellEnv.clearEvents();
    shelfBtn.click();
    const shellOpens = shellEnv.getEvents('stats_modal_open');
    assert.strictEqual(
      shellOpens.length,
      1,
      'Delegated [data-action="open-trophy-shelf"] must emit stats_modal_open'
    );
    assert.strictEqual(shellOpens[0].gameId, 'lobby');
    assert.strictEqual(shellOpens[0].target, 'trophies');
    assert.strictEqual(shellOpens[0].entry_source, 'trophy_shelf_trigger');
    assert.notStrictEqual(
      shellOpens[0].entry_source,
      chipOpens[0].entry_source,
      'Badges chip and delegated Trophy Shelf trigger must have distinct entry_source values'
    );

    // 3c. Lobby overview open emits target: 'overview' and preserves desktop #stats-btn unset entry_source
    shellEnv.clearEvents();
    const headerStatsBtn = shellEnv.doc.createElement('button');
    headerStatsBtn.id = 'stats-btn';
    shellEnv.ctx.FootyUI.openStatsModal('lobby', headerStatsBtn);
    const overviewOpens = shellEnv.getEvents('stats_modal_open');
    assert.strictEqual(overviewOpens.length, 1);
    assert.strictEqual(overviewOpens[0].gameId, 'lobby');
    assert.strictEqual(overviewOpens[0].target, 'overview');
    assert.strictEqual(
      overviewOpens[0].entry_source,
      undefined,
      'Direct desktop click on #stats-btn must keep entry_source undefined'
    );

    console.log(
      '✓ 3. Direct Trophy Shelf opens emit game_id: lobby, target: trophies, and distinct entry_source'
    );
  }

  // ---------------------------------------------------------------------------
  // 4. `shareMilestoneCard` outcome telemetry (success, cancel, download failed, error)
  // ---------------------------------------------------------------------------
  {
    const env = createRuntimeEnv({
      url: 'https://playmaker.best/',
      consent: 'granted',
      useShell: true,
    });
    const { ctx, clearEvents, getEvents } = env;

    // 4a. Cancelled native share from trophy_shelf -> native_share_cancelled, zero milestone_badge_share
    clearEvents();
    await ctx.FootyUI.shareMilestoneCard('streak_3', {
      shareSurface: 'trophy_shelf',
      loadRenderer: async () => ({
        renderAndShareMilestoneCard: async () => ({ method: 'cancelled', filename: 'x.png' }),
      }),
    });
    assert.strictEqual(
      getEvents('milestone_badge_share').length,
      0,
      'Cancelled native share must emit zero milestone_badge_share events'
    );
    const cancelShelf = getEvents('native_share_cancelled');
    assert.strictEqual(cancelShelf.length, 1);
    assert.strictEqual(cancelShelf[0].target, 'streak_3');
    assert.strictEqual(cancelShelf[0].share_surface, 'trophy_shelf');
    assert.strictEqual(cancelShelf[0].method, 'cancelled');

    // 4b. Cancelled native share from end_modal -> native_share_cancelled, zero milestone_badge_share
    clearEvents();
    await ctx.FootyUI.shareMilestoneCard('sweep_1', {
      shareSurface: 'end_modal',
      loadRenderer: async () => ({
        renderAndShareMilestoneCard: async () => ({ method: 'cancelled', filename: 'x.png' }),
      }),
    });
    assert.strictEqual(getEvents('milestone_badge_share').length, 0);
    const cancelModal = getEvents('native_share_cancelled');
    assert.strictEqual(cancelModal.length, 1);
    assert.strictEqual(cancelModal[0].target, 'sweep_1');
    assert.strictEqual(cancelModal[0].share_surface, 'end_modal');

    // 4c. Native Web Share success -> milestone_badge_share
    clearEvents();
    await ctx.FootyUI.shareMilestoneCard('wins_10', {
      shareSurface: 'trophy_shelf',
      loadRenderer: async () => ({
        renderAndShareMilestoneCard: async () => ({ method: 'web_share_image', filename: 'x.png' }),
      }),
    });
    const webShares = getEvents('milestone_badge_share');
    assert.strictEqual(webShares.length, 1);
    assert.strictEqual(webShares[0].target, 'wins_10');
    assert.strictEqual(webShares[0].method, 'web_share_image');
    assert.strictEqual(webShares[0].share_surface, 'trophy_shelf');

    // 4d. PNG download success -> milestone_badge_share
    clearEvents();
    await ctx.FootyUI.shareMilestoneCard('wins_10', {
      shareSurface: 'end_modal',
      loadRenderer: async () => ({
        renderAndShareMilestoneCard: async () => ({
          method: 'image_download',
          downloaded: true,
          filename: 'x.png',
        }),
      }),
    });
    const dlShares = getEvents('milestone_badge_share');
    assert.strictEqual(dlShares.length, 1);
    assert.strictEqual(dlShares[0].method, 'image_download');
    assert.strictEqual(dlShares[0].share_surface, 'end_modal');

    // 4e. PNG download failure (downloaded: false) -> image_download_failed, zero milestone_badge_share
    clearEvents();
    await ctx.FootyUI.shareMilestoneCard('precision_5', {
      shareSurface: 'trophy_shelf',
      loadRenderer: async () => ({
        renderAndShareMilestoneCard: async () => ({
          method: 'image_download',
          downloaded: false,
          filename: 'x.png',
        }),
      }),
    });
    assert.strictEqual(getEvents('milestone_badge_share').length, 0);
    const dlFailed = getEvents('image_download_failed');
    assert.strictEqual(dlFailed.length, 1);
    assert.strictEqual(dlFailed[0].target, 'precision_5');
    assert.strictEqual(dlFailed[0].share_surface, 'trophy_shelf');
    assert.strictEqual(dlFailed[0].outcome_reason, 'download_unavailable');

    // 4f. Thrown render/export error -> image_error with sanitized outcome_reason & no PII
    clearEvents();
    const sensitiveErr = new Error('user@example.com failed on secret text');
    sensitiveErr.name = 'SecurityError: bad canvas!';
    await ctx.FootyUI.shareMilestoneCard('explorer_12', {
      shareSurface: 'end_modal',
      loadRenderer: async () => ({
        renderAndShareMilestoneCard: async () => {
          throw sensitiveErr;
        },
      }),
    });
    assert.strictEqual(getEvents('milestone_badge_share').length, 0);
    const imgErrors = getEvents('image_error');
    assert.strictEqual(imgErrors.length, 1);
    assert.strictEqual(imgErrors[0].target, 'explorer_12');
    assert.strictEqual(imgErrors[0].share_surface, 'end_modal');
    assert.strictEqual(imgErrors[0].outcome_reason, 'SecurityError__bad_canvas_');
    assert.ok(
      !JSON.stringify(imgErrors[0]).includes('user@example.com'),
      'image_error payload must not contain PII from err.message'
    );

    console.log(
      '✓ 4. shareMilestoneCard emits clean milestone_badge_share, native_share_cancelled, image_download_failed, and sanitized image_error'
    );
  }

  // ---------------------------------------------------------------------------
  // 5. Pre-consent queue protection under >20 events & immediate clear on denied consent
  // ---------------------------------------------------------------------------
  {
    const preEnv = createRuntimeEnv({
      url: 'https://playmaker.best/',
      consent: null,
    });
    const { ctx, getEvents } = preEnv;

    // Fill queue with 20 unprotected events
    for (let i = 0; i < 20; i++) {
      ctx.FootyUI.trackEvent('guess', { guess: `unprotected_${i}` });
    }

    const protectedEvents = [
      ['milestone_unlocked', { target: 'streak_3', total_count: 1 }],
      ['milestone_badge_share', { target: 'streak_3', share_surface: 'trophy_shelf' }],
      ['daily_scorecard_share', { method: 'web_share_image' }],
      ['backup_export', { method: 'json' }],
      ['backup_restore', { method: 'json', value: 5 }],
      ['daily_reminder_time_change', { value: '09:00' }],
      ['daily_reminder_ics_download', { method: 'ics' }],
      ['daily_reminder_gcal_click', { method: 'gcal' }],
    ];

    for (const [evName, evParams] of protectedEvents) {
      ctx.FootyUI.trackEvent(evName, evParams);
    }

    // Add more unprotected events after queue is full -> must be dropped, not evict protected events
    for (let i = 0; i < 5; i++) {
      ctx.FootyUI.trackEvent('guess', { guess: `late_unprotected_${i}` });
    }

    assert.strictEqual(
      getEvents().length,
      0,
      'Pre-consent events must not dispatch before consent is granted'
    );

    ctx.FootyConsent.setConsent('granted');
    const flushed = getEvents();
    const flushedNames = flushed.map((e) => e.eventName);
    for (const [evName] of protectedEvents) {
      assert.ok(
        flushedNames.includes(evName),
        `Protected event ${evName} must survive >20-event pre-consent FIFO eviction`
      );
    }

    // Verify denied consent clears queued protected events immediately
    const denyEnv = createRuntimeEnv({
      url: 'https://playmaker.best/',
      consent: null,
    });
    denyEnv.ctx.FootyUI.trackEvent('milestone_unlocked', { target: 'wins_10', total_count: 2 });
    denyEnv.ctx.FootyUI.trackEvent('backup_export', { method: 'code' });
    denyEnv.ctx.FootyConsent.setConsent('denied');
    assert.strictEqual(denyEnv.sessionStorage.getItem('fa_pre_consent_queue'), null);
    denyEnv.ctx.FootyConsent.setConsent('granted');
    const afterDenyEvents = denyEnv
      .getEvents()
      .filter((e) => e.eventName === 'milestone_unlocked' || e.eventName === 'backup_export');
    assert.strictEqual(
      afterDenyEvents.length,
      0,
      'Denied consent must clear queued events immediately'
    );

    console.log(
      '✓ 5. Pre-consent queue protects milestone, scorecard share, backup, and daily reminder events and clears on denied consent'
    );
  }

  console.log('\n✅ ALL MILESTONE & TROPHY SHELF TELEMETRY TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Milestone & Trophy Shelf telemetry test failed:', err);
  process.exit(1);
});

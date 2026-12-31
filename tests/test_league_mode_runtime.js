'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const STORAGE_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const PERMALINK_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');
const LEAGUE_MODE_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-mode.js'), 'utf8');
const LEAGUE_HUB_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-hub.js'), 'utf8');
const SW_CODE = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

function makeChunkedPackResponder(pack, { chunkSize = 10, pools = {} } = {}) {
  const puzzles = pack.puzzles || [];
  const chunkCount = Math.max(1, Math.ceil(puzzles.length / chunkSize));
  const chunks = [];
  const chunkHashes = [];
  for (let i = 0; i < chunkCount; i++) {
    chunks.push({ puzzles: puzzles.slice(i * chunkSize, (i + 1) * chunkSize) });
    chunkHashes.push(`h${i}abcdef12`);
  }
  const manifest = {
    league: pack.league,
    name_en: pack.name_en,
    name_es: pack.name_es,
    hub_en: pack.hub_en,
    hub_es: pack.hub_es,
    game_id: pack.game_id,
    count: puzzles.length,
    chunk_size: chunkSize,
    chunks: chunkHashes,
    version: 'vmanifest1234',
  };
  if (pack.game_id === 'linem_up') {
    manifest.match_ids = puzzles.map((p) => String(p.match_id || (p.data && p.data.game_id) || ''));
  }
  if (pack.pools) manifest.pools = pack.pools;
  if (pack.puzzle_pools) manifest.puzzle_pools = pack.puzzle_pools;

  return async (url) => {
    const cleanPath = String(url).split('?')[0];
    if (cleanPath.endsWith('/index.json')) {
      return { ok: true, json: async () => manifest };
    }
    const chunkMatch = cleanPath.match(/\/c(\d+)\.json$/);
    if (chunkMatch) {
      const idx = parseInt(chunkMatch[1], 10);
      if (chunks[idx]) return { ok: true, json: async () => chunks[idx] };
    }
    const poolMatch = cleanPath.match(/\/_pools\/([^/]+)\.json$/);
    if (poolMatch && Object.prototype.hasOwnProperty.call(pools, poolMatch[1])) {
      return { ok: true, json: async () => pools[poolMatch[1]] };
    }
    return { ok: false, status: 404 };
  };
}

function makeElement(tag) {
  const attrs = {};
  const classes = new Set();
  const children = [];
  const listeners = {};
  const el = {
    tagName: String(tag || 'DIV').toUpperCase(),
    id: '',
    innerHTML: '',
    textContent: '',
    style: {},
    children,
    parentNode: null,
    get firstChild() {
      return children[0] || null;
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') el.id = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = el;
      const idx = children.indexOf(ref);
      if (idx === -1) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
      child.parentNode = null;
      return child;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener(type, fn) {
      if (!listeners[type]) listeners[type] = [];
      listeners[type].push(fn);
    },
    dispatchEvent(type, ev) {
      (listeners[type] || []).forEach((fn) => fn(ev));
    },
    classList: {
      add(...cls) {
        cls.forEach((c) => classes.add(c));
      },
      remove(...cls) {
        cls.forEach((c) => classes.delete(c));
      },
      contains(c) {
        return classes.has(c);
      },
    },
  };
  return el;
}

function createSandbox({ pathname, search, hash = '', lang = 'en', fetchImpl }) {
  const store = {};
  const replaceStateCalls = [];
  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };

  const head = makeElement('head');
  const main = makeElement('main');
  const body = makeElement('body');
  const badge = makeElement('span');
  badge.id = 'puzzle-badge';
  badge.textContent = 'PUZZLE #42';
  const navBack = makeElement('a');
  navBack.id = 'nav-back-btn';
  const navFront = makeElement('a');
  navFront.id = 'nav-front-btn';

  const byId = new Map([
    ['puzzle-badge', badge],
    ['nav-back-btn', navBack],
    ['nav-front-btn', navFront],
  ]);

  const doc = {
    readyState: 'loading',
    documentElement: { lang, style: { setProperty() {} } },
    head,
    body,
    scripts: [],
    addEventListener() {},
    querySelector(sel) {
      if (sel === 'main') return main;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    getElementById(id) {
      if (byId.has(id)) return byId.get(id);
      for (const container of [head, main, body]) {
        for (const ch of container.children) {
          if (ch.id === id) return ch;
        }
      }
      return null;
    },
    createElement(tag) {
      return makeElement(tag);
    },
  };

  const sandbox = {
    console,
    setTimeout: (fn) => {
      fn();
      return 0;
    },
    clearTimeout() {},
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    document: doc,
    localStorage,
    sessionStorage: localStorage,
    navigator: { language: lang === 'es' ? 'es-ES' : 'en-US', userAgent: 'node-test' },
    location: {
      pathname,
      search,
      hash,
      origin: 'https://playmaker.best',
      href: `https://playmaker.best${pathname}${search}${hash}`,
    },
    history: {
      replaceState(_state, _title, nextUrl) {
        replaceStateCalls.push(nextUrl);
        const parsed = new URL(nextUrl, 'https://playmaker.best');
        sandbox.location.pathname = parsed.pathname;
        sandbox.location.search = parsed.search;
        sandbox.location.hash = parsed.hash;
        sandbox.location.href = parsed.href;
      },
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    FootyI18n: {
      getLang: () => lang,
      isSpanish: () => lang === 'es',
      t: (k) => k,
    },
    fetch: fetchImpl || (async () => ({ ok: false, status: 404 })),
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(STORAGE_CODE, sandbox);
  doc.readyState = 'complete';
  vm.runInContext(PERMALINK_CODE, sandbox);
  vm.runInContext(LEAGUE_MODE_CODE, sandbox);

  return { sandbox, store, main, badge, navBack, navFront, replaceStateCalls };
}

(async () => {
  // 1. Missing ?league= falls back to embedded daily data without fetching any pack
  {
    let fetchCalls = 0;
    const { sandbox } = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '',
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: true, json: async () => ({}) };
      },
    });
    let started = null;
    sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'top_scorers',
        embeddedData: { name: 'Daily League 2024/25', scorers: [] },
        embeddedPuzzleNum: 42,
      },
      (ctx) => {
        started = ctx;
      }
    );
    assert.strictEqual(fetchCalls, 0, 'Daily route must not fetch league pack');
    assert.strictEqual(started.gameData.name, 'Daily League 2024/25');
    assert.strictEqual(started.puzzleNum, 42);
    assert.strictEqual(sandbox.FootyLeagueMode.active, null);
    assert.strictEqual(sandbox.FootyLeagueMode.getStorageScope('top_scorers'), '');
  }

  // 2. Invalid ?league=unknown falls back cleanly to embedded daily data
  {
    let fetchCalls = 0;
    const { sandbox } = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=unknown-league',
      fetchImpl: async () => {
        fetchCalls += 1;
        return { ok: true, json: async () => ({}) };
      },
    });
    let started = null;
    sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'top_scorers',
        embeddedData: { name: 'Daily Fallback', scorers: [] },
        embeddedPuzzleNum: 42,
      },
      (ctx) => {
        started = ctx;
      }
    );
    assert.strictEqual(fetchCalls, 0, 'Invalid league slug must not fetch pack');
    assert.strictEqual(started.gameData.name, 'Daily Fallback');
    assert.strictEqual(sandbox.FootyLeagueMode.active, null);
  }

  // 3. Valid EN ?league=premier-league loads pack, renders context bar, and scopes FootyStorage
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_scorers',
      count: 2,
      puzzles: [
        { id: 'pl-24-25', puzzle_num: 1, data: { name: 'Premier League 2024/25', scorers: [] } },
        { id: 'pl-23-24', puzzle_num: 2, data: { name: 'Premier League 2023/24', scorers: [] } },
      ],
    };
    const fetchedUrls = [];
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store, main, badge } = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league',
      lang: 'en',
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return responder(url);
      },
    });

    // Seed existing daily storage to verify it stays untouched
    store.footy_v2_top_scorers = JSON.stringify({
      played: 5,
      won: 5,
      streak: 5,
      bestStreak: 5,
      lastPlayedDate: '2026-12-19',
      lastPuzzleNum: 42,
      history: {},
    });

    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'top_scorers',
        embeddedData: { name: 'Daily Unrelated', scorers: [] },
        embeddedPuzzleNum: 42,
      },
      (ctx) => {
        started = ctx;
        const st = new sandbox.FootyUI.FootyStorage('top_scorers');
        st.recordResult(ctx.puzzleNum, true, 10, 10, false, 'win');
      }
    );

    assert.strictEqual(fetchedUrls.length, 2);
    assert.strictEqual(
      fetchedUrls[0],
      '../games/league-packs/premier-league/top_scorers/index.json'
    );
    assert.strictEqual(
      fetchedUrls[1],
      '../games/league-packs/premier-league/top_scorers/c0.json?v=h0abcdef12'
    );
    assert.strictEqual(started.gameData.name, 'Premier League 2024/25');
    assert.strictEqual(started.puzzleNum, 1);
    assert.strictEqual(
      sandbox.FootyLeagueMode.getStorageScope('top_scorers'),
      '_league_premier-league'
    );
    assert.strictEqual(sandbox.FootyLeagueMode.active.prevHref, null);
    assert.strictEqual(sandbox.FootyLeagueMode.active.nextIndex, 1);
    assert.strictEqual(
      sandbox.FootyLeagueMode.active.nextHref,
      'top_scorers.html?league=premier-league&p=2'
    );
    assert.strictEqual(typeof sandbox.FootyLeagueMode.active.getPackProgress, 'function');
    const plProgress = sandbox.FootyLeagueMode.active.getPackProgress();
    assert.strictEqual(plProgress.solved, 1);
    assert.strictEqual(plProgress.total, 2);
    assert.strictEqual(plProgress.remaining, 1);
    assert.strictEqual(plProgress.nextIndex, 1);
    assert.strictEqual(plProgress.nextHref, 'top_scorers.html?league=premier-league&p=2');

    // Daily storage must be completely untouched, while league storage holds the new result
    const dailyParsed = JSON.parse(store.footy_v2_top_scorers);
    assert.strictEqual(dailyParsed.played, 5, 'Daily storage must not be overwritten');
    assert.strictEqual(dailyParsed.streak, 5, 'Daily streak must not be overwritten');
    assert.ok(
      store['footy_v2_top_scorers_league_premier-league'],
      'League-scoped FootyStorage key must be written'
    );
    const leagueParsed = JSON.parse(store['footy_v2_top_scorers_league_premier-league']);
    assert.strictEqual(leagueParsed.played, 1);

    // Context bar rendered in <main> with EN labels, counter, hub link, daily link, and Next link
    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar, 'League mode context bar must be mounted in <main>');
    assert.ok(bar.innerHTML.includes('Premier League'));
    assert.ok(bar.innerHTML.includes('1 / 2'));
    assert.ok(bar.innerHTML.includes('/leagues/premier-league/'));
    assert.ok(bar.innerHTML.includes('Daily Puzzle'));
    assert.ok(bar.innerHTML.includes('top_scorers.html?league=premier-league&amp;p=2'));
    assert.ok(
      badge.classList.contains('hidden') && badge.getAttribute('data-fa-lm-hidden') === '1',
      'Duplicate #puzzle-badge must be hidden while #fa-league-mode-bar is mounted'
    );
    assert.ok(
      !badge.textContent.includes('PREMIER LEAGUE'),
      'League progress string must not duplicate inside #puzzle-badge'
    );

    // Share URL must preserve League Mode query params instead of rewriting to _p1.html
    const enLeagueShareUrl = sandbox.FootyUI.buildShareUrl(
      undefined,
      'share',
      'top_scorers',
      started.puzzleNum
    );
    assert.strictEqual(
      enLeagueShareUrl,
      'https://playmaker.best/games/top_scorers.html?league=premier-league&p=1&utm_source=share&utm_medium=social_share&utm_campaign=top_scorers'
    );
  }

  // 4. Spanish World Cup ?league=world-cup resolves ../../games/league-packs and renders ES labels
  {
    const mockPack = {
      league: 'world-cup',
      name_en: 'World Cup',
      name_es: 'Mundial',
      hub_en: '/leagues/world-cup/',
      hub_es: '/es/ligas/mundial/',
      game_id: 'this_and_that',
      count: 3,
      puzzles: [
        {
          id: 'cn-1',
          puzzle_num: 1,
          data: { category: 'club_nation', statement_a: 'A1', statement_b: 'B1' },
        },
        {
          id: 'cn-2',
          puzzle_num: 2,
          data: { category: 'club_nation', statement_a: 'A2', statement_b: 'B2' },
        },
        {
          id: 'cn-3',
          puzzle_num: 3,
          data: { category: 'club_nation', statement_a: 'A3', statement_b: 'B3' },
        },
      ],
    };
    const fetchedUrls = [];
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, main } = createSandbox({
      pathname: '/es/games/this_and_that.html',
      search: '?league=world-cup&p=2',
      lang: 'es',
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return responder(url);
      },
    });
    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'this_and_that',
        embeddedData: { category: 'club_club' },
        embeddedPuzzleNum: 10,
      },
      (ctx) => {
        started = ctx;
      }
    );
    assert.strictEqual(
      fetchedUrls[0],
      '../../games/league-packs/world-cup/this_and_that/index.json'
    );
    assert.strictEqual(
      fetchedUrls[1],
      '../../games/league-packs/world-cup/this_and_that/c0.json?v=h0abcdef12'
    );
    assert.strictEqual(started.gameData.statement_a, 'A2');
    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar.innerHTML.includes('Mundial'));
    assert.ok(bar.innerHTML.includes('2 / 3'));
    assert.ok(bar.innerHTML.includes('/es/ligas/mundial/'));
    assert.ok(bar.innerHTML.includes('Reto Diario'));

    const esLeagueShareUrl = sandbox.FootyUI.buildShareUrl(
      undefined,
      'whatsapp',
      'this_and_that',
      started.puzzleNum
    );
    assert.strictEqual(
      esLeagueShareUrl,
      'https://playmaker.best/es/games/this_and_that.html?league=world-cup&p=2&utm_source=whatsapp&utm_medium=social_share&utm_campaign=this_and_that'
    );
  }

  // 4b. WCAG 2.2 SC 2.5.3 Label in Name: active #fa-lm-prev and #fa-lm-next aria-label starts with visible label (EN & ES p=2)
  {
    const extractActiveLinkMeta = (html, id) => {
      const re = new RegExp(`<a\\s+id="${id}"[^>]*aria-label="([^"]+)"[^>]*>([\\s\\S]*?)</a>`, 'i');
      const match = html.match(re);
      assert.ok(match, `Active <a> link #${id} with aria-label must be rendered`);
      const ariaLabel = match[1];
      const inner = match[2].replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/span>/gi, '');
      const spanMatch = inner.match(/<span>([^<]+)<\/span>/i);
      assert.ok(spanMatch, `Active <a> link #${id} must contain visible <span> label`);
      return { ariaLabel, visibleText: spanMatch[1].trim() };
    };

    const cases = [
      {
        lang: 'en',
        pathname: '/games/top_scorers.html',
        search: '?league=premier-league&p=2',
        mockPack: {
          league: 'premier-league',
          name_en: 'Premier League',
          name_es: 'Premier League',
          hub_en: '/leagues/premier-league/',
          hub_es: '/es/ligas/premier-league/',
          game_id: 'top_scorers',
          count: 3,
          puzzles: [
            { id: 'pl-1', puzzle_num: 1, data: { name: 'PL 1', scorers: [] } },
            { id: 'pl-2', puzzle_num: 2, data: { name: 'PL 2', scorers: [] } },
            { id: 'pl-3', puzzle_num: 3, data: { name: 'PL 3', scorers: [] } },
          ],
        },
        expectedPrev: { visibleText: 'Previous', ariaLabel: 'Previous league puzzle' },
        expectedNext: { visibleText: 'Next', ariaLabel: 'Next league puzzle' },
      },
      {
        lang: 'es',
        pathname: '/es/games/this_and_that.html',
        search: '?league=world-cup&p=2',
        mockPack: {
          league: 'world-cup',
          name_en: 'World Cup',
          name_es: 'Mundial',
          hub_en: '/leagues/world-cup/',
          hub_es: '/es/ligas/mundial/',
          game_id: 'this_and_that',
          count: 3,
          puzzles: [
            {
              id: 'wc-1',
              puzzle_num: 1,
              data: { category: 'club_nation', statement_a: 'A1', statement_b: 'B1' },
            },
            {
              id: 'wc-2',
              puzzle_num: 2,
              data: { category: 'club_nation', statement_a: 'A2', statement_b: 'B2' },
            },
            {
              id: 'wc-3',
              puzzle_num: 3,
              data: { category: 'club_nation', statement_a: 'A3', statement_b: 'B3' },
            },
          ],
        },
        expectedPrev: { visibleText: 'Anterior', ariaLabel: 'Anterior puzzle de la liga' },
        expectedNext: { visibleText: 'Siguiente', ariaLabel: 'Siguiente puzzle de la liga' },
      },
    ];

    for (const tc of cases) {
      const responder = makeChunkedPackResponder(tc.mockPack);
      const { sandbox, main } = createSandbox({
        pathname: tc.pathname,
        search: tc.search,
        lang: tc.lang,
        fetchImpl: async (url) => responder(url),
      });
      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId: tc.mockPack.game_id,
          embeddedData: {},
          embeddedPuzzleNum: 1,
        },
        () => {}
      );
      const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
      assert.ok(bar, `Context bar must render for ${tc.lang} p=2`);

      const prevMeta = extractActiveLinkMeta(bar.innerHTML, 'fa-lm-prev');
      assert.strictEqual(prevMeta.visibleText, tc.expectedPrev.visibleText);
      assert.strictEqual(prevMeta.ariaLabel, tc.expectedPrev.ariaLabel);
      assert.ok(
        prevMeta.ariaLabel.startsWith(prevMeta.visibleText),
        `${tc.lang} #fa-lm-prev aria-label "${prevMeta.ariaLabel}" must start with visible label "${prevMeta.visibleText}"`
      );

      const nextMeta = extractActiveLinkMeta(bar.innerHTML, 'fa-lm-next');
      assert.strictEqual(nextMeta.visibleText, tc.expectedNext.visibleText);
      assert.strictEqual(nextMeta.ariaLabel, tc.expectedNext.ariaLabel);
      assert.ok(
        nextMeta.ariaLabel.startsWith(nextMeta.visibleText),
        `${tc.lang} #fa-lm-next aria-label "${nextMeta.ariaLabel}" must start with visible label "${nextMeta.visibleText}"`
      );
    }
  }

  // 4c. Mobile <=639px CSS keeps .fa-lm-actions non-wrapping with 36px icon chevrons while preserving WCAG 2.2 SC 2.5.3 labels
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_transfers',
      count: 3,
      puzzles: [
        { id: 'pl-1', puzzle_num: 1, data: { name: 'Liverpool', transfers: [] } },
        { id: 'pl-2', puzzle_num: 2, data: { name: 'Arsenal', transfers: [] } },
        { id: 'pl-3', puzzle_num: 3, data: { name: 'Chelsea', transfers: [] } },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, main } = createSandbox({
      pathname: '/games/top_transfers.html',
      search: '?league=premier-league&p=2',
      lang: 'en',
      fetchImpl: async (url) => responder(url),
    });
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'top_transfers',
        embeddedData: {},
        embeddedPuzzleNum: 1,
      },
      () => {}
    );
    const styleEl = sandbox.document.getElementById('fa-league-mode-styles');
    assert.ok(styleEl && typeof styleEl.textContent === 'string', 'Injected style tag must exist');
    const css = styleEl.textContent;
    assert.ok(
      css.includes('var(--fa-strip-bg)') &&
        css.includes('var(--fa-strip-shadow)') &&
        css.includes('var(--fa-input-border-resting)') &&
        css.includes('var(--fa-text-primary)') &&
        css.includes('var(--fa-error-banner-bg)') &&
        css.includes('var(--fa-error-banner-border)') &&
        css.includes('var(--fa-error-banner-text)') &&
        css.includes('var(--fa-cta-start)') &&
        css.includes('var(--fa-cta-text)'),
      'League mode styles must use semantic --fa-* tokens'
    );
    assert.ok(
      !css.includes('#fa-league-hub-progress') && !css.includes('.fa-lm-card-progress'),
      'League mode styles must omit hub-only CSS rules'
    );
    const mobileIdx = css.indexOf('@media(max-width:639px){');
    assert.ok(mobileIdx !== -1, 'Mobile media query must use @media(max-width:639px)');
    assert.strictEqual(
      css.indexOf('@media(max-width:640px){'),
      -1,
      'Legacy @media(max-width:640px) query must be replaced by max-width:639px'
    );
    const mobileCss = css.slice(mobileIdx);
    assert.ok(
      /#fa-league-mode-bar\s+\.fa-lm-actions\{[^}]*flex-wrap:nowrap/.test(mobileCss),
      'Mobile .fa-lm-actions must enforce flex-wrap:nowrap'
    );
    assert.ok(
      mobileCss.includes('#fa-league-mode-bar #fa-lm-prev,#fa-league-mode-bar #fa-lm-next{') &&
        mobileCss.includes('flex:0 0 44px') &&
        mobileCss.includes('min-width:44px') &&
        mobileCss.includes('min-height:44px'),
      'Mobile #fa-lm-prev and #fa-lm-next must be fixed 44px square icon buttons'
    );
    assert.ok(
      mobileCss.includes('#fa-lm-prev>span:not(.material-symbols-outlined)') &&
        mobileCss.includes('#fa-lm-next>span:not(.material-symbols-outlined)') &&
        mobileCss.includes('clip:rect(0,0,0,0)'),
      'Mobile #fa-lm-prev and #fa-lm-next text spans must be visually hidden via CSS'
    );
    assert.ok(
      mobileCss.includes('#fa-league-mode-bar #fa-lm-hub,#fa-league-mode-bar #fa-lm-daily{') &&
        mobileCss.includes('min-width:44px') &&
        mobileCss.includes('min-height:44px'),
      'Mobile #fa-lm-hub and #fa-lm-daily must maintain >=44px touch targets on the single-row league bar'
    );

    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar, 'Context bar must render');
    assert.ok(
      bar.innerHTML.includes('aria-label="Previous league puzzle"') &&
        bar.innerHTML.includes('<span>Previous</span>'),
      '#fa-lm-prev must preserve unmodified <span> label and aria-label for WCAG 2.2 SC 2.5.3'
    );
    assert.ok(
      bar.innerHTML.includes('aria-label="Next league puzzle"') &&
        bar.innerHTML.includes('<span>Next</span>'),
      '#fa-lm-next must preserve unmodified <span> label and aria-label for WCAG 2.2 SC 2.5.3'
    );
  }

  // 5. Iconic match deep link ?league=premier-league&match=3838015 selects exact match in linem_up
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'linem_up',
      count: 2,
      puzzles: [
        {
          id: '111',
          match_id: '111',
          puzzle_num: 1,
          data: { game_id: 111, clash_name: 'Match A' },
        },
        {
          id: '3838015',
          match_id: '3838015',
          puzzle_num: 2,
          data: { game_id: 3838015, clash_name: 'Arsenal vs Man City' },
        },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, main } = createSandbox({
      pathname: '/games/linem_up.html',
      search: '?league=premier-league&match=3838015',
      lang: 'en',
      fetchImpl: async (url) => responder(url),
    });
    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'linem_up',
        embeddedData: { game_id: 999, clash_name: 'Unrelated Daily' },
        embeddedPuzzleNum: 1,
      },
      (ctx) => {
        started = ctx;
      }
    );
    assert.strictEqual(started.gameData.game_id, 3838015);
    assert.strictEqual(started.gameData.clash_name, 'Arsenal vs Man City');
    assert.strictEqual(
      sandbox.FootyLeagueMode.active.prevHref,
      'linem_up.html?league=premier-league&match=111'
    );
    assert.strictEqual(sandbox.FootyLeagueMode.active.nextHref, null);
    assert.strictEqual(sandbox.FootyLeagueMode.active.nextIndex, null);
    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar.innerHTML.includes('2 / 2'));
    assert.ok(bar.innerHTML.includes('linem_up.html?league=premier-league&amp;match=111'));

    const matchShareUrl = sandbox.FootyUI.buildShareUrl(
      undefined,
      'share',
      'linem_up',
      started.puzzleNum
    );
    assert.strictEqual(
      matchShareUrl,
      'https://playmaker.best/games/linem_up.html?league=premier-league&match=3838015&utm_source=share&utm_medium=social_share&utm_campaign=linem_up'
    );
  }

  // 6. Non-production host preserves window.location.search and strips stale UTMs in League Mode share URLs
  {
    const { sandbox } = createSandbox({
      pathname: '/games/top_transfers.html',
      search: '?league=la-liga&p=4&utm_source=old&ref=stale',
      lang: 'en',
    });
    sandbox.location.hostname = 'localhost';
    sandbox.location.origin = 'http://localhost:8000';
    sandbox.location.href =
      'http://localhost:8000/games/top_transfers.html?league=la-liga&p=4&utm_source=old&ref=stale';

    const localShareUrl = sandbox.FootyUI.buildShareUrl(undefined, 'copy', 'top_transfers', 4);
    assert.strictEqual(
      localShareUrl,
      'https://playmaker.best/games/top_transfers.html?league=la-liga&p=4&utm_source=copy&utm_medium=social_share&utm_campaign=top_transfers'
    );
  }

  // 7. Newly wired modes (club_connect, player_chain, played_with, anyone_but) boot and isolate storage
  for (const modeSpec of [
    {
      gameId: 'club_connect',
      slug: 'premier-league',
      pathname: '/games/club_connect.html',
      lang: 'en',
      data: { club: 'Liverpool', club_id: 31, players: [] },
    },
    {
      gameId: 'player_chain',
      slug: 'bundesliga',
      pathname: '/games/player_chain.html',
      lang: 'en',
      data: { target_player: 'Toni Kroos', total_steps: 4, steps: [] },
    },
    {
      gameId: 'played_with',
      slug: 'la-liga',
      pathname: '/games/played_with.html',
      lang: 'en',
      data: { mystery_player: 'Luka Modric', total_steps: 5, steps: [] },
    },
    {
      gameId: 'anyone_but',
      slug: 'world-cup',
      pathname: '/es/games/anyone_but.html',
      lang: 'es',
      data: { excluded_player: 'Lionel Messi', total_tables: 3, tables: [] },
    },
    {
      gameId: 'more_or_less',
      slug: 'premier-league',
      pathname: '/games/more_or_less.html',
      lang: 'en',
      data: { game_day: 1, total_rounds: 10, chain: [] },
    },
    {
      gameId: 'more_or_less',
      slug: 'world-cup',
      pathname: '/es/games/more_or_less.html',
      lang: 'es',
      data: { game_day: 1, total_rounds: 10, chain: [] },
    },
  ]) {
    const mockPack = {
      league: modeSpec.slug,
      name_en: modeSpec.slug,
      name_es: modeSpec.slug,
      hub_en: `/leagues/${modeSpec.slug}/`,
      hub_es: `/es/ligas/${modeSpec.slug}/`,
      game_id: modeSpec.gameId,
      count: 1,
      puzzles: [{ id: 'p-1', puzzle_num: 1, data: modeSpec.data }],
    };
    const fetchedUrls = [];
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store, main } = createSandbox({
      pathname: modeSpec.pathname,
      search: `?league=${modeSpec.slug}`,
      lang: modeSpec.lang,
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return responder(url);
      },
    });
    const dailyKey = `footy_v2_${modeSpec.gameId}`;
    store[dailyKey] = JSON.stringify({ played: 3, won: 3, streak: 3, history: {} });

    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: modeSpec.gameId,
        embeddedData: { fallback: true },
        embeddedPuzzleNum: 99,
      },
      (ctx) => {
        started = ctx;
        const st = new sandbox.FootyUI.FootyStorage(modeSpec.gameId);
        st.recordResult(ctx.puzzleNum, true, 5, 5, false, 'win');
      }
    );

    const expectedPrefix =
      modeSpec.lang === 'es' ? '../../games/league-packs' : '../games/league-packs';
    assert.strictEqual(
      fetchedUrls[0],
      `${expectedPrefix}/${modeSpec.slug}/${modeSpec.gameId}/index.json`
    );
    assert.strictEqual(
      fetchedUrls[1],
      `${expectedPrefix}/${modeSpec.slug}/${modeSpec.gameId}/c0.json?v=h0abcdef12`
    );
    assert.strictEqual(started.puzzleNum, 1);
    assert.strictEqual(
      sandbox.FootyLeagueMode.getStorageScope(modeSpec.gameId),
      `_league_${modeSpec.slug}`
    );
    assert.strictEqual(JSON.parse(store[dailyKey]).streak, 3, 'Daily streak must stay isolated');
    assert.ok(
      store[`${dailyKey}_league_${modeSpec.slug}`],
      `Scoped storage key must exist for ${modeSpec.gameId}`
    );
    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar, `Context bar must render for ${modeSpec.gameId}`);
  }

  // 8. Domestic hubs also allow passport_fc and this_and_that, while world-cup rejects club_connect
  {
    const { sandbox } = createSandbox({ pathname: '/games/passport_fc.html', search: '' });
    assert.ok(
      sandbox.FootyLeagueMode.parseLeagueParams(
        '?league=premier-league',
        '/games/passport_fc.html',
        'passport_fc'
      )
    );
    assert.ok(
      sandbox.FootyLeagueMode.parseLeagueParams(
        '?league=bundesliga',
        '/games/this_and_that.html',
        'this_and_that'
      )
    );
    assert.strictEqual(
      sandbox.FootyLeagueMode.parseLeagueParams(
        '?league=world-cup',
        '/games/club_connect.html',
        'club_connect'
      ),
      null
    );
  }

  // 9. Failed league pack fetch renders localized EN/ES error banner instead of silently booting Daily Mode
  {
    let fetchAttempt = 0;
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_scorers',
      count: 1,
      puzzles: [{ id: 'pl-1', puzzle_num: 1, data: { name: 'PL 2024/25', scorers: [] } }],
    };
    const { sandbox, main } = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league',
      lang: 'en',
      fetchImpl: async () => {
        fetchAttempt += 1;
        if (fetchAttempt === 1) throw new Error('Network down');
        return { ok: true, json: async () => mockPack };
      },
    });

    // Enhance element querySelector/listeners in this test to verify Retry & Daily click handlers
    const btnListeners = new Map();
    const origCreate = sandbox.document.createElement.bind(sandbox.document);
    sandbox.document.createElement = (tag) => {
      const el = origCreate(tag);
      el.querySelector = (sel) => {
        if (sel === '#fa-lm-retry-btn' || sel === '#fa-lm-error-daily') {
          return {
            addEventListener(evt, fn) {
              btnListeners.set(sel, fn);
            },
          };
        }
        return null;
      };
      return el;
    };

    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'top_scorers',
        embeddedData: { name: 'Daily Fallback', scorers: [] },
        embeddedPuzzleNum: 99,
      },
      (ctx) => {
        started = ctx;
      }
    );

    assert.strictEqual(started, null, 'Failed pack fetch must NOT silently boot Daily Mode');
    const banner = main.children.find((c) => c.id === 'fa-league-error-banner');
    assert.ok(banner, 'Error recovery banner must be mounted in <main>');
    assert.strictEqual(banner.getAttribute('role'), 'alert');
    assert.ok(banner.innerHTML.includes('/leagues/premier-league/'));
    assert.ok(banner.innerHTML.includes('Retry'));
    assert.ok(banner.innerHTML.includes('Play Daily Puzzle Instead'));

    // Clicking Retry re-fetches and boots League Mode
    assert.ok(btnListeners.has('#fa-lm-retry-btn'), 'Retry button handler must be attached');
    await btnListeners.get('#fa-lm-retry-btn')();
    // Wait a microtask for retry promise
    await new Promise((r) => setImmediate(r));
    assert.ok(started && started.gameData.name === 'PL 2024/25', 'Retry should boot league pack');
    assert.strictEqual(sandbox.FootyLeagueMode.active.slug, 'premier-league');
  }

  // 10. Spanish World Cup fetch failure shows Spanish recovery banner and explicit Daily fallback works
  {
    const { sandbox, main } = createSandbox({
      pathname: '/es/games/this_and_that.html',
      search: '?league=world-cup',
      lang: 'es',
      fetchImpl: async () => ({ ok: false, status: 503 }),
    });
    const btnListeners = new Map();
    const origCreate = sandbox.document.createElement.bind(sandbox.document);
    sandbox.document.createElement = (tag) => {
      const el = origCreate(tag);
      el.querySelector = (sel) => {
        if (sel === '#fa-lm-retry-btn' || sel === '#fa-lm-error-daily') {
          return {
            addEventListener(evt, fn) {
              btnListeners.set(sel, fn);
            },
          };
        }
        return null;
      };
      return el;
    };

    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'this_and_that',
        embeddedData: { category: 'daily_fallback' },
        embeddedPuzzleNum: 55,
      },
      (ctx) => {
        started = ctx;
      }
    );

    assert.strictEqual(started, null, 'Spanish pack fetch failure must not silently boot Daily');
    const banner = main.children.find((c) => c.id === 'fa-league-error-banner');
    assert.ok(banner, 'Spanish error banner must render');
    assert.ok(banner.innerHTML.includes('/es/ligas/mundial/'));
    assert.ok(banner.innerHTML.includes('Reintentar'));
    assert.ok(banner.innerHTML.includes('Jugar Reto Diario'));

    // Explicit Daily fallback boots Daily Mode
    btnListeners.get('#fa-lm-error-daily')();
    assert.ok(started && started.gameData.category === 'daily_fallback');
    assert.strictEqual(sandbox.FootyLeagueMode.active, null);
  }

  // 11. Hub progress hydrator hydrates EN and ES league hubs from localStorage
  {
    const { sandbox, store } = createSandbox({
      pathname: '/leagues/premier-league/',
      search: '',
      lang: 'en',
    });

    store['footy_v2_top_scorers_league_premier-league'] = JSON.stringify({
      played: 3,
      won: 3,
      history: {
        1: { won: true, score: 10, maxScore: 10, date: '2026-12-19' },
        2: { won: true, score: 10, maxScore: 10, date: '2026-12-19' },
        3: { won: true, score: 10, maxScore: 10, date: '2026-12-19' },
      },
    });
    store['footy_v2_top_transfers_league_premier-league'] = JSON.stringify({
      played: 2,
      won: 2,
      history: {
        1: { won: true, score: 10, maxScore: 10, date: '2026-12-19' },
        2: { won: true, score: 10, maxScore: 10, date: '2026-12-19' },
      },
    });

    function makeHubCard(gameId, title, packTotal, color) {
      const card = makeElement('a');
      card.setAttribute('href', `/games/${gameId}.html?league=premier-league`);
      card.setAttribute('data-league-slug', 'premier-league');
      card.setAttribute('data-game-id', gameId);
      card.setAttribute('data-pack-total', String(packTotal));
      card.setAttribute('data-accent-color', color);
      const inner = makeElement('div');
      const topRow = makeElement('div');
      const iconBox = makeElement('div');
      const tagSpan = makeElement('span');
      topRow.appendChild(iconBox);
      topRow.appendChild(tagSpan);
      const h3 = makeElement('h3');
      h3.textContent = title;
      inner.appendChild(topRow);
      inner.appendChild(h3);
      const ctaRow = makeElement('div');
      const ctaSpan = makeElement('span');
      ctaSpan.textContent = 'PLAY CHALLENGE';
      ctaRow.appendChild(ctaSpan);
      card.appendChild(inner);
      card.appendChild(ctaRow);
      card.querySelector = (sel) => {
        if (sel === 'h3') return h3;
        if (sel === '[data-lm-cta-label]') return ctaSpan;
        if (sel === '.fa-lm-card-progress') {
          return card.children.find((c) => c.className === 'fa-lm-card-progress') || null;
        }
        if (sel === '.fa-lm-completed-badge') {
          return topRow.children.find((c) => c.className === 'fa-lm-badge-group') || null;
        }
        return null;
      };
      return { card, ctaSpan, topRow };
    }

    const c1 = makeHubCard('top_scorers', 'TOP SCORERS', 14, '#f59e0b');
    const c2 = makeHubCard('top_transfers', 'TOP TRANSFERS', 2, '#00f0ff');
    const c3 = makeHubCard('teammates', 'TEAMMATES', 50, '#06b6d4');

    const strip = makeElement('section');
    strip.id = 'fa-league-hub-progress';
    strip.classList.add('hidden');
    strip.setAttribute('data-league-slug', 'premier-league');
    strip.setAttribute('data-league-name', 'Premier League');
    sandbox.document.body.appendChild(strip);
    sandbox.document.querySelectorAll = (sel) => {
      if (sel.includes('data-league-slug')) return [c1.card, c2.card, c3.card];
      return [];
    };

    vm.runInContext(LEAGUE_HUB_CODE, sandbox, { filename: 'games/footy-league-hub.js' });
    const summary = sandbox.FootyLeagueHub.hydrateLeagueHub();
    assert.strictEqual(summary.totalSolved, 5);
    assert.strictEqual(summary.totalPuzzles, 66);
    assert.strictEqual(strip.classList.contains('hidden'), false);
    assert.ok(strip.innerHTML.includes('5 / 66 PUZZLES SOLVED'));
    assert.ok(strip.innerHTML.includes('CONTINUE: TOP SCORERS #4'));
    assert.strictEqual(
      c1.card.getAttribute('href'),
      '/games/top_scorers.html?league=premier-league&p=4'
    );
    assert.strictEqual(c1.ctaSpan.textContent, 'CONTINUE #4');
    assert.strictEqual(c2.ctaSpan.textContent, 'REPLAY PACK');
    assert.strictEqual(
      c2.card.getAttribute('href'),
      '/games/top_transfers.html?league=premier-league&p=1&replay=1'
    );
    assert.ok(
      c2.topRow.children.some((ch) => ch.className === 'fa-lm-badge-group'),
      'Completed pack must receive COMPLETED badge'
    );
    const badgeGroup = c2.topRow.children.find((ch) => ch.className === 'fa-lm-badge-group');
    const doneBadge = badgeGroup && badgeGroup.children[0];
    assert.ok(doneBadge, 'Completed badge element must be created');
    assert.strictEqual(
      doneBadge.className,
      'fa-lm-completed-badge fa-accent-badge-cyan',
      'Completed badge must use semantic .fa-accent-badge-<hue> class'
    );
    assert.strictEqual(
      doneBadge.style.color,
      undefined,
      'No inline CSSOM color on completed badge'
    );
    assert.strictEqual(
      doneBadge.style.background,
      undefined,
      'No inline CSSOM background on completed badge'
    );
    assert.strictEqual(
      doneBadge.style.borderColor,
      undefined,
      'No inline CSSOM borderColor on completed badge'
    );

    const c1Prog = c1.card.children.find((ch) => ch.className === 'fa-lm-card-progress');
    assert.ok(c1Prog, 'In-progress card must render progress row');
    assert.ok(
      c1Prog.innerHTML.includes('--fa-lm-fill:var(--fa-accent-amber)'),
      'In-progress card fill must use --fa-lm-fill semantic token'
    );
    assert.ok(
      c1Prog.innerHTML.includes('class="fa-lm-card-count fa-accent-amber"'),
      'In-progress card count must use semantic .fa-accent-<hue> class'
    );
    assert.ok(
      !c1Prog.innerHTML.includes('background:#') && !c1Prog.innerHTML.includes('color:#'),
      'Card progress HTML must not inject raw hex inline styles'
    );

    const c3Prog = c3.card.children.find((ch) => ch.className === 'fa-lm-card-progress');
    assert.ok(c3Prog, 'Zero-solved card must render progress row');
    assert.ok(
      c3Prog.innerHTML.includes('--fa-lm-fill:var(--fa-accent-teal)'),
      'Zero-solved card fill must resolve #06b6d4 to teal token'
    );
    assert.ok(
      c3Prog.innerHTML.includes('class="fa-lm-card-count"') &&
        !c3Prog.innerHTML.includes('fa-lm-card-count fa-accent-'),
      'Zero-solved card count must omit accent class so it uses --fa-text-muted'
    );

    // Unknown hex falls back cleanly to green; existing .fa-accent-* class takes precedence
    const cUnknown = makeHubCard('unknown_mode', 'UNKNOWN MODE', 1, '#123456');
    const cClassAccent = makeHubCard('class_mode', 'CLASS MODE', 1, '#123456');
    cClassAccent.card.className = 'group fa-accent-rose';
    store['footy_v2_unknown_mode_league_premier-league'] = JSON.stringify({
      played: 1,
      won: 1,
      history: { 1: { won: true, score: 10, maxScore: 10, date: '2026-12-19' } },
    });
    store['footy_v2_class_mode_league_premier-league'] = JSON.stringify({
      played: 1,
      won: 1,
      history: { 1: { won: true, score: 10, maxScore: 10, date: '2026-12-19' } },
    });
    sandbox.document.querySelectorAll = (sel) => {
      if (sel.includes('data-league-slug')) return [cUnknown.card, cClassAccent.card];
      return [];
    };
    sandbox.FootyLeagueHub.hydrateLeagueHub();
    const unknownBadge = cUnknown.topRow.children.find((ch) => ch.className === 'fa-lm-badge-group')
      .children[0];
    assert.strictEqual(
      unknownBadge.className,
      'fa-lm-completed-badge fa-accent-badge-green',
      'Unknown hex accent must fall back to green'
    );
    const classBadge = cClassAccent.topRow.children.find(
      (ch) => ch.className === 'fa-lm-badge-group'
    ).children[0];
    assert.strictEqual(
      classBadge.className,
      'fa-lm-completed-badge fa-accent-badge-rose',
      'Existing .fa-accent-* class must resolve semantic hue'
    );

    const injectedStyle = sandbox.document.getElementById('fa-league-hub-styles');
    assert.strictEqual(
      injectedStyle,
      null,
      'League hub styles must be loaded statically via games/footy-league-hub.min.css, not injected at runtime'
    );
    const staticHubCss = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-league-hub.min.css'),
      'utf8'
    );
    assert.ok(
      staticHubCss.includes('var(--fa-strip-bg)') &&
        staticHubCss.includes('var(--fa-strip-shadow)') &&
        staticHubCss.includes('var(--fa-stats-bar-bg') &&
        staticHubCss.includes('var(--fa-input-border-resting)') &&
        staticHubCss.includes('var(--fa-text-strong)') &&
        staticHubCss.includes('var(--fa-text-muted)') &&
        staticHubCss.includes('var(--fa-cta-start)') &&
        staticHubCss.includes('var(--fa-cta-text)') &&
        staticHubCss.includes('border-color:currentColor'),
      'Static hub stylesheet must use semantic --fa-* tokens and currentColor badge borders'
    );
    assert.ok(
      /\.fa-lm-hub-cta\{[^}]*min-height:44px/.test(staticHubCss),
      '.fa-lm-hub-cta must enforce a 44px+ touch target height'
    );
    assert.ok(
      !staticHubCss.includes('#39ff14') && !staticHubCss.includes('rgba(255,255,255,.1)'),
      'Static hub stylesheet must not contain hardcoded #39ff14 or dark-only track rgba'
    );

    const hubRelPaths = [
      'leagues/premier-league/index.html',
      'leagues/la-liga/index.html',
      'leagues/champions-league/index.html',
      'leagues/serie-a/index.html',
      'leagues/bundesliga/index.html',
      'leagues/ligue-1/index.html',
      'leagues/world-cup/index.html',
      'leagues/index.html',
      'es/ligas/premier-league/index.html',
      'es/ligas/la-liga/index.html',
      'es/ligas/champions-league/index.html',
      'es/ligas/serie-a/index.html',
      'es/ligas/bundesliga/index.html',
      'es/ligas/ligue-1/index.html',
      'es/ligas/mundial/index.html',
      'es/ligas/index.html',
    ];
    for (const relPath of hubRelPaths) {
      const html = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      assert.ok(
        !html.includes('text-white/25'),
        `${relPath} must not hardcode text-white/25 on breadcrumb separators`
      );
      assert.ok(
        html.includes('<span aria-hidden="true" class="text-on-surface-variant">/</span>'),
        `${relPath} must use theme-aware text-on-surface-variant on breadcrumb slashes`
      );
    }
    assert.strictEqual(c3.ctaSpan.textContent, 'START PACK');
  }

  // 12. Deferred page_view in League Mode (pack load + explicit daily fallback) and synchronous on daily
  {
    const runBootPageViewTest = async ({ search, packOk }) => {
      const store = { playmaker_cookie_consent: 'granted' };
      const tracked = [];
      const docListeners = {};
      const btnListeners = new Map();
      const localStorage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => {
          store[k] = String(v);
        },
        removeItem: (k) => {
          delete store[k];
        },
      };
      const head = makeElement('head');
      const main = makeElement('main');
      const body = makeElement('body');
      const doc = {
        readyState: 'loading',
        documentElement: { lang: 'en', style: { setProperty() {} } },
        head,
        body,
        scripts: [],
        addEventListener(ev, fn) {
          if (!docListeners[ev]) docListeners[ev] = [];
          docListeners[ev].push(fn);
        },
        removeEventListener() {},
        querySelector: (sel) => (sel === 'main' ? main : null),
        querySelectorAll: () => [],
        getElementById: () => null,
        createElement: (tag) => {
          const el = makeElement(tag);
          el.querySelector = (sel) => {
            if (sel === '#fa-lm-retry-btn' || sel === '#fa-lm-error-daily') {
              return {
                addEventListener(evt, fn) {
                  btnListeners.set(sel, fn);
                },
              };
            }
            return makeElement('div');
          };
          return el;
        },
      };
      const sandbox = {
        console,
        setTimeout: (fn) => {
          fn();
          return 0;
        },
        clearTimeout() {},
        URL,
        URLSearchParams,
        encodeURIComponent,
        decodeURIComponent,
        document: doc,
        localStorage,
        sessionStorage: localStorage,
        navigator: { language: 'en-US', userAgent: 'node-test' },
        location: {
          hostname: 'playmaker.best',
          pathname: '/games/top_scorers.html',
          search,
          origin: 'https://playmaker.best',
          href: `https://playmaker.best/games/top_scorers.html${search}`,
        },
        PUZZLE_NUMBER: 99,
        PUZZLE_ID: 99,
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        addEventListener() {},
        FootyI18n: { getLang: () => 'en', isSpanish: () => false, t: (k) => k },
        fetch: async (url, opts) => {
          if (opts && opts.body) {
            const parsed = JSON.parse(opts.body);
            if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              tracked.push(...parsed.events);
            } else {
              tracked.push(parsed);
            }
            return { ok: true, json: async () => ({ status: 'success' }) };
          }
          if (!packOk) return { ok: false, status: 500 };
          return makeChunkedPackResponder({
            league: 'premier-league',
            name_en: 'Premier League',
            hub_en: '/leagues/premier-league/',
            game_id: 'top_scorers',
            puzzles: [{ id: 'pl-2025', puzzle_num: 1, data: { name: 'PL 24/25', scorers: [] } }],
          })(url);
        },
      };
      sandbox.window = sandbox;
      sandbox.self = sandbox;
      sandbox.globalThis = sandbox;
      vm.createContext(sandbox);
      vm.runInContext(STORAGE_CODE, sandbox);
      vm.runInContext(PERMALINK_CODE, sandbox);
      vm.runInContext(LEAGUE_MODE_CODE, sandbox);

      // Fire DOMContentLoaded before pack fetch completes
      doc.readyState = 'complete';
      (docListeners.DOMContentLoaded || []).forEach((fn) => fn());
      sandbox.FootyUI?.flushAnalyticsBatch?.();
      const syncPageViews = tracked.filter((e) => e.eventName === 'page_view').length;

      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId: 'top_scorers',
          embeddedData: { name: 'Daily', scorers: [] },
          embeddedPuzzleNum: 99,
        },
        () => {}
      );
      return {
        syncPageViews,
        main,
        btnListeners,
        getPageViews: () => {
          sandbox.FootyUI?.flushAnalyticsBatch?.();
          return tracked.filter((e) => e.eventName === 'page_view');
        },
      };
    };

    // Valid league pack: deferred on DOMContentLoaded, then fires once with league puzzle metadata
    const validRes = await runBootPageViewTest({ search: '?league=premier-league', packOk: true });
    assert.strictEqual(
      validRes.syncPageViews,
      0,
      'League Mode must defer synchronous page_view on DOMContentLoaded'
    );
    const validPageViews = validRes.getPageViews();
    assert.strictEqual(validPageViews.length, 1);
    assert.strictEqual(validPageViews[0].puzzleNum, 1);
    assert.strictEqual(validPageViews[0].puzzleId, 'league:premier-league:pl-2025');
    assert.strictEqual(validPageViews[0].league_id, 'premier-league');

    // Failed league pack fetch: shows error banner without silent daily page_view; explicit Daily click emits page_view once
    const failRes = await runBootPageViewTest({ search: '?league=premier-league', packOk: false });
    assert.strictEqual(failRes.syncPageViews, 0);
    assert.ok(
      failRes.main.children.find((c) => c.id === 'fa-league-error-banner'),
      'Failed league pack fetch must render error banner'
    );
    assert.strictEqual(failRes.getPageViews().length, 0);
    failRes.btnListeners.get('#fa-lm-error-daily')();
    const fallbackPageViews = failRes.getPageViews();
    assert.strictEqual(fallbackPageViews.length, 1);
    assert.strictEqual(fallbackPageViews[0].puzzleNum, 99);
    assert.strictEqual(fallbackPageViews[0].league_id, '');

    // Daily route: still fires page_view synchronously on DOMContentLoaded
    const dailyRes = await runBootPageViewTest({ search: '', packOk: true });
    assert.strictEqual(dailyRes.syncPageViews, 1);
    const dailyPageViews = dailyRes.getPageViews();
    assert.strictEqual(dailyPageViews.length, 1);
    assert.strictEqual(dailyPageViews[0].puzzleNum, 99);
  }

  // 13. FootyStorage scope hook isolates stats.js, modal.js game_end, daily-progress.js, and post-game CTAs
  {
    const today = new Date().toISOString().slice(0, 10);
    const mockPack = {
      league: 'world-cup',
      name_en: 'World Cup',
      name_es: 'Mundial',
      hub_en: '/leagues/world-cup/',
      hub_es: '/es/ligas/mundial/',
      game_id: 'top_transfers',
      count: 2,
      puzzles: [
        { id: 'wc-1', puzzle_num: 1, data: { name: 'WC 1' } },
        { id: 'wc-2', puzzle_num: 2, data: { name: 'WC 2' } },
      ],
    };
    const tracked = [];
    const beacons = [];
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store, main } = createSandbox({
      pathname: '/es/games/top_transfers.html',
      search: '?league=world-cup&p=2',
      lang: 'es',
      fetchImpl: async (url, opts) => {
        if (opts && opts.body) {
          const parsed = JSON.parse(opts.body);
          if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
            tracked.push(...parsed.events);
          } else {
            tracked.push(parsed);
          }
          return { ok: true, json: async () => ({ status: 'success' }) };
        }
        return responder(url);
      },
    });
    sandbox.location.hostname = 'playmaker.best';
    sandbox.navigator.sendBeacon = (u, b) => {
      const parsed = JSON.parse(b);
      if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
        beacons.push(...parsed.events);
      } else {
        beacons.push(parsed);
      }
      return true;
    };
    store.playmaker_cookie_consent = 'granted';

    // Seed daily storage with high streak & played count (must NOT leak into League Mode)
    store.footy_v2_top_transfers = JSON.stringify({
      played: 15,
      won: 14,
      streak: 9,
      bestStreak: 12,
      lastPlayedDate: today,
      lastPuzzleNum: 88,
      history: { 88: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today } },
    });

    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_transfers', embeddedData: {}, embeddedPuzzleNum: 88 },
      (ctx) => {
        const st = new sandbox.FootyUI.FootyStorage('top_transfers');
        st.recordResult(ctx.puzzleNum, true, 10, 10, false, 'win');
      }
    );

    // stats.js computeGameStatsData reads league-scoped storage (played=1, streak=1), not daily (15, 9)
    const statsData = sandbox.FootyUI.computeGameStatsData('top_transfers');
    assert.strictEqual(statsData.played, 1, 'Stats modal must report league played count');
    assert.strictEqual(statsData.streak, 1, 'Stats modal must report league streak');
    assert.strictEqual(JSON.parse(store.footy_v2_top_transfers).played, 15);

    // modal.js FootyModal.show logs league-scoped streak & is_returning_player on game_end
    const modal = new sandbox.FootyUI.FootyModal({ modalId: 'missing-modal' });
    modal.show({
      gameId: 'top_transfers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
    });
    const gameEndEvt = tracked.find((e) => e.eventName === 'game_end');
    assert.ok(gameEndEvt, 'game_end event must be tracked');
    assert.strictEqual(gameEndEvt.streak, 1, 'game_end must log league streak, not daily streak');
    assert.strictEqual(
      gameEndEvt.is_returning_player,
      true,
      'Returning daily player playing League Mode must emit is_returning_player=true'
    );
    assert.strictEqual(gameEndEvt.league_id, 'world-cup');

    // FootyDailyProgress filters to World Cup's 11 supported modes, appends ?league=world-cup, and routes hub to /es/ligas/mundial/
    const snap = sandbox.FootyUI.FootyDailyProgress.getSnapshot({
      excludeGameId: 'top_transfers',
      context: 'game',
      lang: 'es',
    });
    assert.strictEqual(
      snap.total,
      11,
      'World Cup snapshot must include only its 11 supported games (excluding club_connect)'
    );
    assert.strictEqual(
      snap.completed,
      1,
      'Only world-cup top_transfers should be marked completed'
    );
    assert.ok(
      snap.nextGame && snap.nextGame.url.endsWith('?league=world-cup'),
      `Next game CTA must preserve ?league=world-cup, got ${snap.nextGame && snap.nextGame.url}`
    );
    assert.strictEqual(
      sandbox.FootyUI.FootyDailyProgress.resolveHubUrl({ context: 'game', lang: 'es' }),
      '/es/ligas/mundial/',
      'All-done hub CTA must route to active league hub URL'
    );

    // League bar click tracking (#fa-lm-prev, #fa-lm-hub, #fa-lm-daily; disabled #fa-lm-next ignored)
    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar);
    for (const [id, tag, expectedMethod] of [
      ['fa-lm-prev', 'A', 'prev'],
      ['fa-lm-next', 'SPAN', null],
      ['fa-lm-hub', 'A', 'hub'],
      ['fa-lm-daily', 'A', 'daily'],
    ]) {
      const beforeCount = beacons.length;
      bar.dispatchEvent('click', {
        target: {
          id,
          tagName: tag,
          getAttribute: (k) => (tag === 'SPAN' && k === 'aria-disabled' ? 'true' : null),
          classList: { contains: (c) => tag === 'SPAN' && c === 'fa-lm-disabled' },
        },
      });
      if (expectedMethod) {
        assert.strictEqual(beacons.length, beforeCount + 1, `${id} click must send beacon`);
        const evt = beacons[beacons.length - 1];
        assert.strictEqual(evt.eventName, 'league_nav_click');
        assert.strictEqual(evt.league_id, 'world-cup');
        assert.strictEqual(evt.method, expectedMethod);
      } else {
        assert.strictEqual(beacons.length, beforeCount, `Disabled ${id} must not emit event`);
      }
    }
  }

  // 11. Windowed chunk calculation (?p=12 -> c1.json) and linem_up ?match= deep link across chunks
  {
    const puzzles = Array.from({ length: 15 }, (_, i) => ({
      id: `m-${1000 + i}`,
      match_id: String(1000 + i),
      puzzle_num: i + 1,
      data: { game_id: 1000 + i, clash_name: `Match ${i + 1}` },
    }));
    const mockPack = {
      league: 'champions-league',
      name_en: 'Champions League',
      name_es: 'Champions League',
      hub_en: '/leagues/champions-league/',
      hub_es: '/es/ligas/champions-league/',
      game_id: 'linem_up',
      puzzles,
    };
    const fetchedUrls = [];
    const responder = makeChunkedPackResponder(mockPack, { chunkSize: 10 });
    const { sandbox, main } = createSandbox({
      pathname: '/games/linem_up.html',
      search: '?league=champions-league&match=1011',
      lang: 'en',
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return responder(url);
      },
    });
    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'linem_up', embeddedData: {}, embeddedPuzzleNum: 1 },
      (ctx) => {
        started = ctx;
      }
    );
    assert.strictEqual(
      fetchedUrls.length,
      2,
      'Deep link must fetch only index.json + target chunk'
    );
    assert.strictEqual(
      fetchedUrls[0],
      '../games/league-packs/champions-league/linem_up/index.json'
    );
    assert.strictEqual(
      fetchedUrls[1],
      '../games/league-packs/champions-league/linem_up/c1.json?v=h1abcdef12'
    );
    assert.strictEqual(started.gameData.game_id, 1011);
    assert.strictEqual(started.puzzleNum, 12);
    assert.strictEqual(
      sandbox.FootyLeagueMode.active.prevHref,
      'linem_up.html?league=champions-league&match=1010'
    );
    assert.strictEqual(
      sandbox.FootyLeagueMode.active.nextHref,
      'linem_up.html?league=champions-league&match=1012'
    );
    assert.strictEqual(sandbox.FootyLeagueMode.active.nextIndex, 12);
    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar.innerHTML.includes('12 / 15'));
    assert.ok(bar.innerHTML.includes('linem_up.html?league=champions-league&amp;match=1010'));
    assert.ok(bar.innerHTML.includes('linem_up.html?league=champions-league&amp;match=1012'));
  }

  // 12. player_chain fetches chunk and shared _pools/{poolId}.json in parallel and hydrates steps[0].valid_players
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'player_chain',
      pools: { pc_deadbeef1234: 'deadbeef1234' },
      puzzle_pools: ['pc_deadbeef1234'],
      puzzles: [
        {
          id: 'kdb-1',
          puzzle_num: 1,
          data: {
            target_player: 'Kevin De Bruyne',
            total_steps: 2,
            steps: [
              {
                step_number: 1,
                club: 'Chelsea',
                valid_players_pool: { id: 'pc_deadbeef1234', v: 'deadbeef1234' },
              },
              {
                step_number: 2,
                club: 'Manchester City',
                valid_players: ['Kevin De Bruyne', 'Raheem Sterling'],
              },
            ],
          },
        },
      ],
    };
    const fetchedUrls = [];
    const responder = makeChunkedPackResponder(mockPack, {
      pools: {
        pc_deadbeef1234: {
          valid_players: ['Eden Hazard', 'Kevin De Bruyne', 'Frank Lampard'],
          valid_player_ids: ['101', '202', '303'],
        },
      },
    });
    const { sandbox } = createSandbox({
      pathname: '/games/player_chain.html',
      search: '?league=premier-league',
      lang: 'en',
      fetchImpl: async (url) => {
        fetchedUrls.push(url);
        return responder(url);
      },
    });
    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'player_chain', embeddedData: {}, embeddedPuzzleNum: 1 },
      (ctx) => {
        started = ctx;
      }
    );
    assert.strictEqual(fetchedUrls.length, 3, 'Must fetch index.json, chunk, and shared pool');
    assert.strictEqual(
      fetchedUrls[0],
      '../games/league-packs/premier-league/player_chain/index.json'
    );
    assert.strictEqual(
      fetchedUrls[1],
      '../games/league-packs/premier-league/player_chain/c0.json?v=h0abcdef12'
    );
    assert.strictEqual(
      fetchedUrls[2],
      '../games/league-packs/_pools/pc_deadbeef1234.json?v=deadbeef1234'
    );
    assert.deepStrictEqual(started.gameData.steps[0].valid_players, [
      'Eden Hazard',
      'Kevin De Bruyne',
      'Frank Lampard',
    ]);
    assert.deepStrictEqual(started.gameData.steps[0].valid_player_ids, ['101', '202', '303']);
    assert.strictEqual(started.gameData.steps[0].valid_players_pool, undefined);
  }

  // 12b. player_chain hydrates compact delta-encoded ID pool without requiring valid_players array
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'player_chain',
      pools: { pc_compact123456: 'compact123456' },
      puzzle_pools: ['pc_compact123456'],
      puzzles: [
        {
          id: 'kdb-compact-1',
          puzzle_num: 1,
          data: {
            target_player: 'Kevin De Bruyne',
            total_steps: 2,
            steps: [
              {
                step_number: 1,
                club: 'Belgium',
                valid_players_pool: { id: 'pc_compact123456', v: 'compact123456' },
              },
              {
                step_number: 2,
                club: 'Manchester City',
                valid_players: ['Kevin De Bruyne'],
                valid_player_ids: ['88755'],
              },
            ],
          },
        },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack, {
      pools: {
        pc_compact123456: {
          valid_id_deltas: [101, 101, 101],
          valid_custom_ids: ['custom:player:legend'],
          valid_players_count: 4,
          valid_names_pool: { id: 'pc_names_aabbccddeeff', v: 'aabbccddeeff' },
        },
      },
    });
    const { sandbox } = createSandbox({
      pathname: '/games/player_chain.html',
      search: '?league=premier-league',
      lang: 'en',
      fetchImpl: responder,
    });
    let started = null;
    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'player_chain', embeddedData: {}, embeddedPuzzleNum: 1 },
      (ctx) => {
        started = ctx;
      }
    );
    const hydratedStep0 = started.gameData.steps[0];
    assert.deepStrictEqual(hydratedStep0.valid_id_deltas, [101, 101, 101]);
    assert.deepStrictEqual(hydratedStep0.valid_custom_ids, ['custom:player:legend']);
    assert.strictEqual(hydratedStep0.valid_players_count, 4);
    assert.deepStrictEqual(hydratedStep0.valid_names_pool, {
      id: 'pc_names_aabbccddeeff',
      v: 'aabbccddeeff',
    });
    assert.strictEqual(hydratedStep0.valid_players, undefined);
    assert.strictEqual(hydratedStep0.valid_players_pool, undefined);
  }

  // 13. sw.js caching regression: SWR for index.json, immutable Cache-First for ?v= chunks/pools, background revalidation for unversioned league packs
  {
    const cachesByName = new Map();
    const listeners = {};
    const fetchCalls = [];
    let manifestVersion = 1;
    let unversionedVersion = 1;

    function getStore(name) {
      if (!cachesByName.has(name)) cachesByName.set(name, new Map());
      return cachesByName.get(name);
    }

    const swSandbox = {
      self: {
        location: { origin: 'https://playmaker.best' },
        skipWaiting: () => Promise.resolve(),
        clients: { claim: () => Promise.resolve() },
        addEventListener(type, fn) {
          listeners[type] = fn;
        },
      },
      caches: {
        open: async (name) => {
          const store = getStore(name);
          return {
            match: async (req) => store.get(typeof req === 'string' ? req : req.url) || undefined,
            put: async (req, res) => {
              store.set(typeof req === 'string' ? req : req.url, res);
            },
            addAll: async () => {},
          };
        },
        match: async (req) => {
          const key = typeof req === 'string' ? req : req.url;
          for (const store of cachesByName.values()) {
            if (store.has(key)) return store.get(key);
          }
          return undefined;
        },
        keys: async () => Array.from(cachesByName.keys()),
        delete: async (name) => cachesByName.delete(name),
      },
      fetch: async (req) => {
        const u = typeof req === 'string' ? req : req.url;
        fetchCalls.push(u);
        const body = u.includes('/index.json')
          ? JSON.stringify({ version: `m${manifestVersion++}` })
          : u.includes('unversioned')
            ? JSON.stringify({ version: `u${unversionedVersion++}` })
            : JSON.stringify({ ok: true });
        return {
          status: 200,
          body,
          clone() {
            return Object.assign({}, this);
          },
        };
      },
      Response: function MockResponse(body, init) {
        this.body = body;
        this.status = (init && init.status) || 200;
        this.clone = () => Object.assign({}, this);
      },
      URL,
      console,
    };
    vm.runInNewContext(SW_CODE, swSandbox);

    async function swFetch(url) {
      let respPromise = null;
      const waits = [];
      listeners.fetch({
        request: { method: 'GET', url, mode: 'cors', destination: '' },
        respondWith(p) {
          respPromise = p;
        },
        waitUntil(p) {
          waits.push(p);
        },
      });
      const res = await respPromise;
      if (waits.length) await Promise.all(waits);
      return res;
    }

    // a) index.json uses Stale-While-Revalidate (revalidates in background on repeat visit)
    const manifestUrl =
      'https://playmaker.best/games/league-packs/premier-league/top_scorers/index.json?v=18';
    const m1 = await swFetch(manifestUrl);
    assert.strictEqual(JSON.parse(m1.body).version, 'm1');
    assert.strictEqual(fetchCalls.length, 1);
    const m2 = await swFetch(manifestUrl);
    assert.strictEqual(JSON.parse(m2.body).version, 'm1', 'SWR serves cached manifest immediately');
    assert.strictEqual(fetchCalls.length, 2, 'SWR must revalidate index.json in background');
    const m3 = await swFetch(manifestUrl);
    assert.strictEqual(JSON.parse(m3.body).version, 'm2', 'Next visit gets revalidated manifest');

    // b) Versioned chunk c0.json?v=... and pool _pools/pc_1.json?v=... skip background revalidation (0 extra network calls)
    const chunkUrl =
      'https://playmaker.best/games/league-packs/premier-league/top_scorers/c0.json?v=abc123';
    const poolUrl = 'https://playmaker.best/games/league-packs/_pools/pc_1.json?v=def456';
    const beforeChunk = fetchCalls.length;
    await swFetch(chunkUrl);
    assert.strictEqual(fetchCalls.length, beforeChunk + 1);
    await swFetch(chunkUrl);
    assert.strictEqual(
      fetchCalls.length,
      beforeChunk + 1,
      'Versioned chunk must hit Cache-First with zero extra network requests'
    );
    await swFetch(poolUrl);
    assert.strictEqual(fetchCalls.length, beforeChunk + 2);
    await swFetch(poolUrl);
    assert.strictEqual(
      fetchCalls.length,
      beforeChunk + 2,
      'Versioned pool must hit Cache-First with zero extra network requests'
    );

    // c) Unversioned league-pack JSON revalidates in background instead of pinning forever
    const unversionedUrl =
      'https://playmaker.best/games/league-packs/premier-league/top_scorers/unversioned.json';
    const beforeUnv = fetchCalls.length;
    await swFetch(unversionedUrl);
    assert.strictEqual(fetchCalls.length, beforeUnv + 1);
    const u2 = await swFetch(unversionedUrl);
    assert.strictEqual(JSON.parse(u2.body).version, 'u1');
    assert.strictEqual(
      fetchCalls.length,
      beforeUnv + 2,
      'Unversioned league pack must revalidate in background'
    );
    const u3 = await swFetch(unversionedUrl);
    assert.strictEqual(JSON.parse(u3.body).version, 'u2');
  }

  // 14. League Mode runtime invokes FootyUI.initChallenge() after pack resolves and isolates fetch-failure fallback
  {
    const runLeagueChallengeRuntime = async ({ pathname, search, hash, pack, packOk = true }) => {
      const store = { playmaker_cookie_consent: 'granted' };
      const tracked = [];
      const docListeners = {};
      const btnListeners = new Map();
      const storage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => {
          store[k] = String(v);
        },
        removeItem: (k) => {
          delete store[k];
        },
      };
      const head = makeElement('head');
      const main = makeElement('main');
      const body = makeElement('body');
      const doc = {
        readyState: 'loading',
        documentElement: { lang: 'en', style: { setProperty() {} } },
        head,
        body,
        scripts: [],
        addEventListener(ev, fn) {
          if (!docListeners[ev]) docListeners[ev] = [];
          docListeners[ev].push(fn);
        },
        removeEventListener() {},
        querySelector: (sel) => (sel === 'main' ? main : null),
        querySelectorAll: () => [],
        getElementById: (id) => main.children.find((c) => c.id === id) || null,
        createElement: (tag) => {
          const el = makeElement(tag);
          el.querySelector = (sel) => {
            if (sel === '#fa-lm-retry-btn' || sel === '#fa-lm-error-daily') {
              return {
                addEventListener(evt, fn) {
                  btnListeners.set(sel, fn);
                },
              };
            }
            return makeElement('div');
          };
          return el;
        },
      };
      const sandbox = {
        console,
        setTimeout: (fn) => {
          fn();
          return 0;
        },
        clearTimeout() {},
        URL,
        URLSearchParams,
        encodeURIComponent,
        decodeURIComponent,
        document: doc,
        localStorage: storage,
        sessionStorage: storage,
        navigator: { language: 'en-US', userAgent: 'node-test' },
        location: {
          hostname: 'playmaker.best',
          pathname,
          search,
          hash,
          origin: 'https://playmaker.best',
          href: `https://playmaker.best${pathname}${search}${hash}`,
        },
        PUZZLE_NUMBER: 99,
        PUZZLE_ID: 99,
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        addEventListener() {},
        FootyI18n: { getLang: () => 'en', isSpanish: () => false, t: (k) => k },
        fetch: async (url, opts) => {
          if (opts && opts.body) {
            const parsed = JSON.parse(opts.body);
            if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              tracked.push(...parsed.events);
            } else {
              tracked.push(parsed);
            }
            return { ok: true, json: async () => ({ status: 'success' }) };
          }
          if (!packOk) return { ok: false, status: 503 };
          return makeChunkedPackResponder(pack)(url);
        },
      };
      sandbox.window = sandbox;
      sandbox.self = sandbox;
      sandbox.globalThis = sandbox;
      vm.createContext(sandbox);
      vm.runInContext(STORAGE_CODE, sandbox);
      vm.runInContext(PERMALINK_CODE, sandbox);
      vm.runInContext(LEAGUE_MODE_CODE, sandbox);

      doc.readyState = 'complete';
      (docListeners.DOMContentLoaded || []).forEach((fn) => fn());
      sandbox.FootyUI?.flushAnalyticsBatch?.();
      const syncChallengeOpens = tracked.filter((e) => e.eventName === 'challenge_link_opened');
      const syncActiveChallenge = sandbox.FootyUI.getActiveChallenge();

      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId: pack.game_id,
          embeddedData: { name: 'Daily' },
          embeddedPuzzleNum: 99,
        },
        () => {}
      );
      sandbox.FootyUI?.flushAnalyticsBatch?.();

      return {
        sandbox,
        store,
        tracked,
        btnListeners,
        syncChallengeOpens,
        syncActiveChallenge,
      };
    };

    const seed = createSandbox({ pathname: '/games/top_scorers.html', search: '' });
    const encoded = seed.sandbox.FootyUI.encodeChallengePayload({
      score: 7,
      maxScore: 10,
      lives: 2,
      outcome: 'partial',
      name: 'Maya',
    });

    // 14a. linem_up ?match= defers on DOMContentLoaded and hydrates under resolved match puzzleNum
    const linemUpRes = await runLeagueChallengeRuntime({
      pathname: '/games/linem_up.html',
      search: '?league=premier-league&match=3838015',
      hash: `#c=${encoded}`,
      pack: {
        league: 'premier-league',
        name_en: 'Premier League',
        hub_en: '/leagues/premier-league/',
        game_id: 'linem_up',
        puzzles: [
          { id: '111', match_id: '111', puzzle_num: 1, data: { game_id: 111 } },
          { id: '3838015', match_id: '3838015', puzzle_num: 2, data: { game_id: 3838015 } },
        ],
      },
    });
    assert.strictEqual(linemUpRes.syncChallengeOpens.length, 0);
    assert.strictEqual(linemUpRes.syncActiveChallenge, null);
    assert.ok(linemUpRes.store['fa_challenge_linem_up_league_premier-league_2']);
    assert.strictEqual(linemUpRes.store.fa_challenge_linem_up_99, undefined);
    const linemUpOpens = linemUpRes.tracked.filter((e) => e.eventName === 'challenge_link_opened');
    assert.strictEqual(linemUpOpens.length, 1);
    assert.strictEqual(linemUpOpens[0].puzzleNum, 2);
    assert.strictEqual(linemUpOpens[0].league_id, 'premier-league');

    // 14b. Fetch failure + explicit daily fallback leaves no league challenge attached
    const failRes = await runLeagueChallengeRuntime({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league&p=1',
      hash: `#c=${encoded}`,
      pack: {
        league: 'premier-league',
        name_en: 'Premier League',
        hub_en: '/leagues/premier-league/',
        game_id: 'top_scorers',
        puzzles: [{ id: 'pl-1', puzzle_num: 1, data: { name: 'PL' } }],
      },
      packOk: false,
    });
    assert.strictEqual(failRes.syncChallengeOpens.length, 0);
    failRes.btnListeners.get('#fa-lm-error-daily')();
    assert.strictEqual(failRes.sandbox.FootyLeagueMode.active, null);
    assert.strictEqual(failRes.sandbox.FootyUI.getActiveChallenge('top_scorers', 99), null);
    assert.strictEqual(failRes.store.fa_challenge_top_scorers_99, undefined);
    assert.strictEqual(
      failRes.tracked.filter((e) => e.eventName === 'challenge_link_opened').length,
      0
    );
  }

  // 15. League Mode evergreen pack persistence: UTC midnight rollover, duplicate-play guard, multi-puzzle in-progress isolation, and daily isolation
  {
    const todayStr = new Date().toISOString().slice(0, 10);
    const yesterdayStr = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_scorers',
      count: 3,
      puzzles: [
        { id: 'pl-1', puzzle_num: 1, data: { name: 'PL 2024/25', scorers: [] } },
        { id: 'pl-2', puzzle_num: 2, data: { name: 'PL 2023/24', scorers: [] } },
        { id: 'pl-3', puzzle_num: 3, data: { name: 'PL 2022/23', scorers: [] } },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store } = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league&p=1',
      lang: 'en',
      fetchImpl: async (url) => responder(url),
    });

    // Seed yesterday's completed puzzle #1 in league storage AND yesterday's completed puzzle #1 in daily storage
    store['footy_v2_top_scorers_league_premier-league'] = JSON.stringify({
      played: 1,
      won: 1,
      streak: 1,
      bestStreak: 1,
      lastPlayedDate: yesterdayStr,
      lastPuzzleNum: 1,
      history: {
        1: { won: true, outcome: 'win', score: 10, maxScore: 10, date: yesterdayStr },
      },
    });
    store.footy_v2_top_scorers = JSON.stringify({
      played: 4,
      won: 4,
      streak: 4,
      bestStreak: 4,
      lastPlayedDate: yesterdayStr,
      lastPuzzleNum: 1,
      history: {
        1: { won: true, outcome: 'win', score: 10, maxScore: 10, date: yesterdayStr },
      },
    });
    // Seed yesterday's mid-game progress for league puzzle #2
    store['footy_v2_top_scorers_league_premier-league_inprogress'] = JSON.stringify({
      2: {
        puzzleNum: 2,
        date: yesterdayStr,
        updatedAt: Date.now() - 86400000,
        state: { guesses: ['Haaland'], lives: 4, hintsUsed: 1 },
      },
    });

    let bootedCtx = null;
    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_scorers', embeddedData: { name: 'Daily' }, embeddedPuzzleNum: 50 },
      (ctx) => {
        bootedCtx = ctx;
      }
    );

    // League Mode must keep isBackInTime === false for analytics and feedback badges
    assert.strictEqual(bootedCtx.isBackInTime, false);
    assert.strictEqual(sandbox.IS_BACK_IN_TIME, false);

    const leagueStorage = new sandbox.FootyUI.FootyStorage('top_scorers');
    const dailyStorage = new sandbox.FootyUI.FootyStorage('top_scorers', { dailyOnly: true });

    // Puzzle #1 completed yesterday stays completed in League Mode, while daily storage expires yesterday's result
    const persistedRes = leagueStorage.getPuzzleResult(1, false);
    assert.ok(
      persistedRes,
      'League Mode puzzle completed on Day 1 must persist after UTC midnight'
    );
    assert.strictEqual(persistedRes.score, 10);
    assert.strictEqual(persistedRes.date, yesterdayStr);
    assert.strictEqual(
      dailyStorage.getPuzzleResult(1, false),
      null,
      'Daily storage must still expire yesterday results after UTC midnight'
    );

    // Replaying puzzle #1 on Day 2 must not double-count played or won
    const afterReplay = leagueStorage.recordResult(1, true, 10, 10, false, 'win');
    assert.strictEqual(
      afterReplay.played,
      1,
      'Replaying completed league puzzle must not double-count played'
    );
    assert.strictEqual(
      afterReplay.won,
      1,
      'Replaying completed league puzzle must not double-count won'
    );

    // Mid-game state for puzzle #2 survives UTC midnight AND switching to puzzle #3 preserves both independently
    const clone = (v) => JSON.parse(JSON.stringify(v));
    assert.deepStrictEqual(
      clone(leagueStorage.getInProgress(2, false)),
      { guesses: ['Haaland'], lives: 4, hintsUsed: 1 },
      'League mid-game state must survive UTC midnight rollover'
    );
    assert.strictEqual(
      leagueStorage.getInProgress(3, false),
      null,
      'Opening unstarted puzzle #3 must return null without clearing puzzle #2'
    );
    leagueStorage.saveInProgress(3, { guesses: ['Salah'], lives: 5 }, false);
    assert.deepStrictEqual(
      clone(leagueStorage.getInProgress(2, false)),
      { guesses: ['Haaland'], lives: 4, hintsUsed: 1 },
      'Returning to puzzle #2 must restore exact mid-game progress'
    );
    assert.deepStrictEqual(
      clone(leagueStorage.getInProgress(3, false)),
      { guesses: ['Salah'], lives: 5 },
      'Puzzle #3 must retain its own separate mid-game state'
    );

    // Completing puzzle #2 clears only puzzle #2 in-progress and records numeric key '2'
    const afterP2 = leagueStorage.recordResult(2, true, 9, 10, false, 'win');
    assert.strictEqual(afterP2.played, 2);
    assert.strictEqual(afterP2.won, 2);
    assert.strictEqual(leagueStorage.getInProgress(2, false), null);
    assert.deepStrictEqual(clone(leagueStorage.getInProgress(3, false)), {
      guesses: ['Salah'],
      lives: 5,
    });
    const leagueRaw = JSON.parse(store['footy_v2_top_scorers_league_premier-league']);
    assert.strictEqual(leagueRaw.history['1'].date, yesterdayStr);
    assert.strictEqual(leagueRaw.history['2'].date, todayStr);
    assert.strictEqual(JSON.parse(store.footy_v2_top_scorers).played, 4);
  }

  // 16. ScopedFootyStorage fallback wrapper passes persistentPack: true when setScopeResolver is absent
  {
    const receivedCalls = [];
    const fallbackSandbox = {
      console,
      URL,
      URLSearchParams,
      encodeURIComponent,
      decodeURIComponent,
      document: {
        readyState: 'complete',
        documentElement: { lang: 'en' },
        querySelectorAll: () => [],
      },
      location: {
        pathname: '/games/top_scorers.html',
        search: '?league=premier-league',
      },
      FootyUI: {
        FootyStorage: function MockStorage(id, opts) {
          receivedCalls.push({ id, opts });
          this.id = id;
          this.opts = opts;
        },
        bootGamePermalink: () => {},
      },
    };
    fallbackSandbox.window = fallbackSandbox;
    fallbackSandbox.self = fallbackSandbox;
    fallbackSandbox.globalThis = fallbackSandbox;
    vm.createContext(fallbackSandbox);
    vm.runInContext(LEAGUE_MODE_CODE, fallbackSandbox);

    fallbackSandbox.FootyLeagueMode.active = {
      slug: 'premier-league',
      gameId: 'top_scorers',
      storageGameId: 'top_scorers_league_premier-league',
    };

    const leagueInst = new fallbackSandbox.FootyUI.FootyStorage('top_scorers');
    const dailyInst = new fallbackSandbox.FootyUI.FootyStorage('top_scorers', { dailyOnly: true });
    assert.strictEqual(leagueInst.id, 'top_scorers_league_premier-league');
    assert.strictEqual(leagueInst.opts.persistentPack, true);
    assert.strictEqual(dailyInst.id, 'top_scorers');
    assert.strictEqual(dailyInst.opts.dailyOnly, true);
    assert.strictEqual(dailyInst.opts.persistentPack, undefined);
    assert.strictEqual(receivedCalls.length, 2);
  }

  // 17. Brand-new player in League Mode (world-cup) emits is_returning_player: false on 1st game, true on 2nd
  {
    const tracked = [];
    const mockPack = {
      league: 'world-cup',
      name_en: 'World Cup',
      name_es: 'Mundial',
      hub_en: '/leagues/world-cup/',
      hub_es: '/es/ligas/mundial/',
      game_id: 'top_transfers',
      puzzles: [
        { id: 'wc-1', puzzle_num: 1, data: { question: 'WC Q1' } },
        { id: 'wc-2', puzzle_num: 2, data: { question: 'WC Q2' } },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store } = createSandbox({
      pathname: '/games/top_transfers.html',
      search: '?league=world-cup&p=1',
      lang: 'en',
      fetchImpl: async (url, opts) => {
        if (opts && opts.body) {
          const parsed = JSON.parse(opts.body);
          if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
            tracked.push(...parsed.events);
          } else {
            tracked.push(parsed);
          }
          return { ok: true, json: async () => ({ status: 'success' }) };
        }
        return responder(url);
      },
    });
    sandbox.location.hostname = 'playmaker.best';
    store.playmaker_cookie_consent = 'granted';

    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_transfers', embeddedData: {}, embeddedPuzzleNum: 88 },
      (ctx) => {
        const st = new sandbox.FootyUI.FootyStorage('top_transfers');
        st.recordResult(ctx.puzzleNum, true, 10, 10, false, 'win');
      }
    );

    const modal = new sandbox.FootyUI.FootyModal({ modalId: 'missing-modal' });
    modal.show({
      gameId: 'top_transfers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
    });
    const firstEnd = tracked.filter((e) => e.eventName === 'game_end').pop();
    assert.strictEqual(
      firstEnd.is_returning_player,
      false,
      'Brand-new player on 1st League Mode game must emit is_returning_player=false'
    );

    // Record a 2nd League Mode game (in another World Cup mode) -> totalPlayed becomes 2 -> returning=true
    new sandbox.FootyUI.FootyStorage('passport_fc').recordResult(1, true, 5, 5, false, 'win');
    modal.resetTracking();
    modal.show({
      gameId: 'top_transfers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
    });
    const secondEnd = tracked.filter((e) => e.eventName === 'game_end').pop();
    assert.strictEqual(
      secondEnd.is_returning_player,
      true,
      'Player on 2nd League Mode game must emit is_returning_player=true'
    );
  }

  // 18. League Mode suggestion cards & daily_completed reflect league-scoped progress (even across UTC midnight) without daily leakage
  {
    const tracked = [];
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const today = new Date().toISOString().slice(0, 10);
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_scorers',
      puzzles: [{ id: 'pl-1', puzzle_num: 1, data: { question: 'PL Q1' } }],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store } = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league&p=1',
      lang: 'en',
      fetchImpl: async (url, opts) => {
        if (opts && opts.body) {
          const parsed = JSON.parse(opts.body);
          if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
            tracked.push(...parsed.events);
          } else {
            tracked.push(parsed);
          }
          return { ok: true, json: async () => ({ status: 'success' }) };
        }
        return responder(url);
      },
    });
    sandbox.location.hostname = 'playmaker.best';
    store.playmaker_cookie_consent = 'granted';

    // Seed daily completion for top_transfers (must NOT leak into Premier League suggestions)
    store.footy_v2_top_transfers = JSON.stringify({
      played: 1,
      won: 1,
      streak: 1,
      bestStreak: 1,
      lastPlayedDate: today,
      lastPuzzleNum: 10,
      history: { 10: { won: true, outcome: 'win', score: 10, maxScore: 10, date: today } },
    });
    // Seed prior-day Premier League completion for passport_fc (must appear as won/SOLVED across midnight)
    store['footy_v2_passport_fc_league_premier-league'] = JSON.stringify({
      played: 1,
      won: 1,
      streak: 1,
      bestStreak: 1,
      lastPlayedDate: yesterday,
      lastPuzzleNum: 1,
      history: { 1: { won: true, outcome: 'win', score: 5, maxScore: 5, date: yesterday } },
    });
    // Seed Premier League in-progress for club_connect
    store['footy_v2_club_connect_league_premier-league_inprogress'] = JSON.stringify({
      1: { puzzleNum: 1, date: yesterday, updatedAt: Date.now() - 86400000, state: { step: 2 } },
    });

    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_scorers', embeddedData: {}, embeddedPuzzleNum: 88 },
      () => {}
    );

    const snap = sandbox.FootyUI.FootyDailyProgress.getSnapshot({
      context: 'game',
      lang: 'en',
    });
    const byId = Object.fromEntries(snap.games.map((g) => [g.id, g.status]));
    assert.strictEqual(byId.passport_fc, 'won', 'Prior-day league completion must resolve to won');
    assert.strictEqual(
      byId.club_connect,
      'in_progress',
      'League in-progress must resolve to in_progress'
    );
    assert.strictEqual(
      byId.top_transfers,
      'unplayed',
      'Daily completion must NOT leak into League Mode snapshot'
    );
    assert.strictEqual(snap.completed, 1, 'Only league-completed passport_fc counts');

    // Render suggestions and verify badges + game_suggestion_click target_status
    const suggEl = makeElement('div');
    suggEl.id = 'fa-game-suggestions';
    const cardEls = [];
    suggEl.querySelectorAll = (sel) => (sel === '.fa-suggestion-card' ? cardEls : []);
    sandbox.document.body.appendChild(suggEl);
    sandbox.FootyUI.initGameSuggestions({
      containerId: 'fa-game-suggestions',
      currentGame: 'top_scorers',
    });
    assert.ok(
      suggEl.innerHTML.includes('data-game-id="passport_fc" data-status="won"'),
      'Suggestion card for passport_fc must have data-status="won"'
    );
    assert.ok(
      suggEl.innerHTML.includes('data-game-id="club_connect" data-status="in_progress"'),
      'Suggestion card for club_connect must have data-status="in_progress"'
    );
    assert.ok(
      suggEl.innerHTML.includes('data-game-id="top_transfers" data-status="unplayed"'),
      'Suggestion card for top_transfers must not leak daily won status'
    );

    // game_end must report league daily_completed = 1 (passport_fc)
    const modal = new sandbox.FootyUI.FootyModal({ modalId: 'missing-modal' });
    modal.show({
      gameId: 'top_scorers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
    });
    const endEvt = tracked.find((e) => e.eventName === 'game_end');
    assert.strictEqual(endEvt.daily_completed, 1, 'game_end daily_completed must use league scope');
  }

  // 19. Error-card daily fallback and no-fetch fallback strip league params, preserve unrelated params + hash, and clear league_id
  {
    // 19a. Error-card #fa-lm-error-daily click strips league params and preserves utm_source, ref, c, #hash
    const trackedA = [];
    const envA = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?utm_source=x&league=premier-league&p=3&idx=2&match=99&ref=nav&c=abc',
      hash: '#play-area',
      lang: 'en',
      fetchImpl: async (url, opts) => {
        if (opts && opts.body) {
          const parsed = JSON.parse(opts.body);
          if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
            trackedA.push(...parsed.events);
          } else {
            trackedA.push(parsed);
          }
          return { ok: true, json: async () => ({ status: 'success' }) };
        }
        return { ok: false, status: 500 };
      },
    });
    envA.sandbox.location.hostname = 'playmaker.best';
    envA.store.playmaker_cookie_consent = 'granted';
    const dailyFallbackBtn = makeElement('button');
    dailyFallbackBtn.id = 'fa-lm-error-daily';
    const origCreateEl = envA.sandbox.document.createElement;
    envA.sandbox.document.createElement = (tag) => {
      const el = origCreateEl(tag);
      el.querySelector = (sel) => (sel === '#fa-lm-error-daily' ? dailyFallbackBtn : null);
      return el;
    };
    let dailyStartedA = false;
    await envA.sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_scorers', embeddedData: { daily: true }, embeddedPuzzleNum: 42 },
      () => {
        dailyStartedA = true;
      }
    );
    dailyFallbackBtn.dispatchEvent('click', {});
    assert.strictEqual(dailyStartedA, true, 'Clicking #fa-lm-error-daily must boot daily game');
    assert.strictEqual(envA.replaceStateCalls.length, 1);
    assert.strictEqual(
      envA.sandbox.location.search,
      '?utm_source=x&ref=nav&c=abc',
      'Error-card daily fallback must strip league/p/idx/match and keep utm_source/ref/c'
    );
    assert.strictEqual(
      envA.sandbox.location.hash,
      '#play-area',
      'Error-card daily fallback must preserve hash fragment'
    );
    envA.sandbox.FootyUI.trackEvent('game_start', { gameId: 'top_scorers', puzzleNum: 42 });
    envA.sandbox.FootyUI.flushAnalyticsBatch();
    const startEvtA = trackedA.find((e) => e.eventName === 'game_start');
    assert.ok(startEvtA, 'Daily game_start must fire after fallback');
    assert.strictEqual(
      startEvtA.league_id || '',
      '',
      'Daily game_start after fallback must have empty league_id'
    );

    // 19b. No-fetch fallback also strips league params and preserves unrelated params + hash
    const envB = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?utm_medium=social&league=la-liga&p=5&ref=share',
      hash: '#board',
      lang: 'en',
    });
    envB.sandbox.fetch = undefined;
    let dailyStartedB = false;
    await envB.sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_scorers', embeddedData: { daily: true }, embeddedPuzzleNum: 42 },
      () => {
        dailyStartedB = true;
      }
    );
    assert.strictEqual(dailyStartedB, true, 'No-fetch fallback must boot daily game');
    assert.strictEqual(envB.replaceStateCalls.length, 1);
    assert.strictEqual(envB.sandbox.location.search, '?utm_medium=social&ref=share');
    assert.strictEqual(envB.sandbox.location.hash, '#board');
  }

  // 20. Clicking #fa-modal-league-daily-link emits league_daily_cta_click via sendBeacon with league_id & locale
  {
    const beacons = [];
    const mockPack = {
      league: 'champions-league',
      name_en: 'Champions League',
      name_es: 'Champions League',
      hub_en: '/leagues/champions-league/',
      hub_es: '/es/ligas/champions-league/',
      game_id: 'top_transfers',
      puzzles: [{ id: 'ucl-1', puzzle_num: 1, data: { question: 'UCL Q1' } }],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store } = createSandbox({
      pathname: '/es/games/top_transfers.html',
      search: '?league=champions-league&p=1',
      lang: 'es',
      fetchImpl: async (url) => responder(url),
    });
    sandbox.location.hostname = 'playmaker.best';
    store.playmaker_cookie_consent = 'granted';
    sandbox.navigator.sendBeacon = (_u, b) => {
      const parsed = JSON.parse(b);
      if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
        beacons.push(...parsed.events);
      } else {
        beacons.push(parsed);
      }
      return true;
    };

    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_transfers', embeddedData: {}, embeddedPuzzleNum: 88 },
      (ctx) => {
        new sandbox.FootyUI.FootyStorage('top_transfers').recordResult(
          ctx.puzzleNum,
          true,
          10,
          10,
          false,
          'win'
        );
      }
    );

    const modalEl = makeElement('div');
    modalEl.id = 'result-modal';
    const modalCard = makeElement('div');
    const progressEl = makeElement('div');
    progressEl.id = 'fa-modal-daily-progress';
    const nextWrap = makeElement('div');
    nextWrap.id = 'fa-modal-next-game-wrap';
    const dailyLink = makeElement('a');
    dailyLink.id = 'fa-modal-league-daily-link';
    nextWrap.querySelector = (sel) => (sel === '#fa-modal-league-daily-link' ? dailyLink : null);
    modalCard.querySelector = (sel) =>
      sel === '#fa-modal-next-game-wrap'
        ? nextWrap
        : sel === '#fa-modal-daily-progress'
          ? progressEl
          : null;
    modalEl.appendChild(modalCard);
    modalEl.firstElementChild = modalCard;
    modalEl.querySelector = modalCard.querySelector;
    sandbox.document.body.appendChild(modalEl);
    sandbox.document.body.appendChild(progressEl);
    sandbox.document.body.appendChild(nextWrap);

    const modal = new sandbox.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal.show({
      gameId: 'top_transfers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      isRestore: true,
    });

    dailyLink.dispatchEvent('click', {});
    const ctaEvt = beacons.find((e) => e.eventName === 'league_daily_cta_click');
    assert.ok(
      ctaEvt,
      'Clicking #fa-modal-league-daily-link must emit league_daily_cta_click via sendBeacon'
    );
    assert.strictEqual(ctaEvt.from_game, 'top_transfers');
    assert.strictEqual(ctaEvt.to_game, 'top_transfers');
    assert.strictEqual(ctaEvt.league_id, 'champions-league');
    assert.strictEqual(ctaEvt.locale, 'es');
  }

  // 21. Static League x Mode page binding (data-league-slug + nested /leagues/ and /es/ligas/ paths)
  {
    const testCases = [
      {
        pathname: '/leagues/premier-league/club-connect/',
        lang: 'en',
        leagueSlug: 'premier-league',
        assetPrefix: '../../../',
        expectedBase: '../../../games/league-packs',
        expectedDailyUrl: '/games/club_connect.html',
      },
      {
        pathname: '/es/ligas/champions-league/maximos-goleadores/',
        lang: 'es',
        leagueSlug: 'champions-league',
        assetPrefix: '../../../../',
        expectedBase: '../../../../games/league-packs',
        expectedDailyUrl: '/es/games/top_scorers.html',
      },
    ];
    for (const tc of testCases) {
      const fetchedUrls = [];
      const staticSandbox = {
        console,
        setTimeout,
        clearTimeout,
        URLSearchParams,
        fetch: async (url) => {
          fetchedUrls.push(url);
          return {
            ok: true,
            json: async () =>
              url.includes('index.json')
                ? {
                    league: tc.leagueSlug,
                    name_en: tc.leagueSlug,
                    name_es: tc.leagueSlug,
                    hub_en: `/leagues/${tc.leagueSlug}/`,
                    hub_es: `/es/ligas/${tc.leagueSlug}/`,
                    game_id: 'club_connect',
                    count: 1,
                    chunk_size: 10,
                    chunks: ['chunk0'],
                  }
                : { puzzles: [{ id: '1', puzzle_num: 1, data: { club: 'Arsenal', players: [] } }] },
          };
        },
        document: {
          readyState: 'complete',
          documentElement: { lang: tc.lang },
          body: {
            dataset: { leagueSlug: tc.leagueSlug, assetPrefix: tc.assetPrefix },
            getAttribute: (attr) => {
              if (attr === 'data-league-slug') return tc.leagueSlug;
              if (attr === 'data-asset-prefix') return tc.assetPrefix;
              return null;
            },
          },
          querySelector: () => null,
          querySelectorAll: () => [],
          getElementById: () => null,
          createElement: () => ({
            id: '',
            className: '',
            innerHTML: '',
            setAttribute: () => {},
            querySelector: () => null,
            querySelectorAll: () => [],
            addEventListener: () => {},
          }),
        },
        location: {
          pathname: tc.pathname,
          search: '',
        },
        FootyUI: {
          FootyStorage: function MockStorage(id, opts) {
            this.id = id;
            this.opts = opts;
          },
          bootGamePermalink: () => {},
        },
      };
      staticSandbox.window = staticSandbox;
      staticSandbox.self = staticSandbox;
      staticSandbox.globalThis = staticSandbox;
      vm.createContext(staticSandbox);
      vm.runInContext(LEAGUE_MODE_CODE, staticSandbox);

      const parsed = staticSandbox.FootyLeagueMode.parseLeagueParams();
      assert.strictEqual(parsed.league, tc.leagueSlug);
      assert.strictEqual(parsed.isStatic, true);
      assert.strictEqual(
        staticSandbox.FootyLeagueMode.buildPuzzleHref('club_connect', tc.leagueSlug, 2),
        '?p=3'
      );
      let booted = null;
      await staticSandbox.FootyUI.bootGamePermalink(
        { gameId: 'club_connect', embeddedData: {}, embeddedPuzzleNum: 1 },
        (payload) => {
          booted = payload;
        }
      );
      assert.ok(booted, `Static page ${tc.pathname} must boot league pack`);
      assert.ok(
        fetchedUrls.some((u) => u.startsWith(`${tc.expectedBase}/${tc.leagueSlug}/club_connect/`)),
        `Expected pack fetch starting with ${tc.expectedBase}/${tc.leagueSlug}/club_connect/, got ${JSON.stringify(fetchedUrls)}`
      );
    }
  }

  // 22. parseLeagueParams parses replay=1 / replay=true and buildPuzzleHref preserves &replay=1 (including linem_up ?match=)
  {
    const { sandbox } = createSandbox({ pathname: '/games/top_scorers.html', search: '' });
    assert.strictEqual(
      sandbox.FootyLeagueMode.parseLeagueParams(
        '?league=premier-league&p=1&replay=1',
        '/games/top_scorers.html',
        'top_scorers'
      ).replay,
      true
    );
    assert.strictEqual(
      sandbox.FootyLeagueMode.parseLeagueParams(
        '?league=premier-league&p=2&replay=TRUE',
        '/games/top_scorers.html',
        'top_scorers'
      ).replay,
      true
    );
    assert.strictEqual(
      sandbox.FootyLeagueMode.parseLeagueParams(
        '?league=premier-league&p=1&replay=0',
        '/games/top_scorers.html',
        'top_scorers'
      ).replay,
      false
    );
    assert.strictEqual(
      sandbox.FootyLeagueMode.parseLeagueParams(
        '?league=premier-league&p=1',
        '/games/top_scorers.html',
        'top_scorers'
      ).replay,
      false
    );

    assert.strictEqual(
      sandbox.FootyLeagueMode.buildPuzzleHref('top_scorers', 'premier-league', 0, null, true),
      'top_scorers.html?league=premier-league&p=1&replay=1'
    );
    assert.strictEqual(
      sandbox.FootyLeagueMode.buildPuzzleHref(
        'linem_up',
        'premier-league',
        1,
        { match_ids: ['111', '3838015'] },
        true
      ),
      'linem_up.html?league=premier-league&match=3838015&replay=1'
    );
  }

  // 23. hydrateLeagueHub appends p=1&replay=1 to completed cards and 100% hub banner (EN & ES) and strips stale params
  {
    for (const lang of ['en', 'es']) {
      const { sandbox, store } = createSandbox({
        pathname: lang === 'es' ? '/es/ligas/premier-league/' : '/leagues/premier-league/',
        search: '',
        lang,
      });
      store['footy_v2_top_scorers_league_premier-league'] = JSON.stringify({
        played: 2,
        won: 2,
        history: {
          1: { won: true, score: 10, maxScore: 10, date: '2026-12-20' },
          2: { won: true, score: 10, maxScore: 10, date: '2026-12-20' },
        },
      });

      const card = makeElement('a');
      card.setAttribute('data-league-slug', 'premier-league');
      card.setAttribute('data-game-id', 'top_scorers');
      card.setAttribute('data-pack-total', '2');
      card.setAttribute('href', '/leagues/premier-league/top-scorers/?p=9&replay=1');
      const h3 = makeElement('h3');
      h3.textContent = lang === 'es' ? 'MAXIMOS GOLEADORES' : 'TOP SCORERS';
      const ctaSpan = makeElement('span');
      ctaSpan.setAttribute('data-lm-cta-label', '');
      card.querySelector = (sel) => {
        if (sel === 'h3') return h3;
        if (sel === '[data-lm-cta-label]') return ctaSpan;
        return null;
      };

      const strip = makeElement('section');
      strip.id = 'fa-league-hub-progress';
      strip.setAttribute('data-league-slug', 'premier-league');
      strip.setAttribute('data-league-name', 'Premier League');
      sandbox.document.body.appendChild(strip);
      sandbox.document.querySelectorAll = (sel) => (sel.includes('data-league-slug') ? [card] : []);

      vm.runInContext(LEAGUE_HUB_CODE, sandbox, { filename: 'games/footy-league-hub.js' });
      sandbox.FootyLeagueHub.hydrateLeagueHub();
      assert.strictEqual(
        card.getAttribute('data-base-href'),
        '/leagues/premier-league/top-scorers/'
      );
      assert.strictEqual(
        card.getAttribute('href'),
        '/leagues/premier-league/top-scorers/?p=1&replay=1'
      );
      assert.strictEqual(ctaSpan.textContent, lang === 'es' ? 'REPETIR PACK' : 'REPLAY PACK');
      assert.ok(
        strip.innerHTML.includes('href="/leagues/premier-league/top-scorers/?p=1&amp;replay=1"'),
        '100% completed hub banner CTA must link to ?p=1&replay=1'
      );
      assert.ok(
        strip.innerHTML.includes(
          lang === 'es' ? 'REPETIR: MAXIMOS GOLEADORES' : 'REPLAY: TOP SCORERS'
        )
      );

      // Re-hydrating must stay idempotent and never duplicate p or replay params
      sandbox.FootyLeagueHub.hydrateLeagueHub();
      assert.strictEqual(
        card.getAttribute('href'),
        '/leagues/premier-league/top-scorers/?p=1&replay=1'
      );
    }
  }

  // 23b. FootyLeagueHub 2P Pass & Play toggle: link rewriting (preserving p & replay), CTA labels (EN/ES), aria-pressed, and ?mode=pass-and-play init
  {
    for (const lang of ['en', 'es']) {
      const store = {
        'footy_v2_top_scorers_league_premier-league': JSON.stringify({
          played: 2,
          won: 2,
          history: {
            1: { won: true, score: 10, maxScore: 10 },
            2: { won: true, score: 10, maxScore: 10 },
          },
        }),
        'footy_v2_top_transfers_league_premier-league': JSON.stringify({
          played: 1,
          won: 1,
          history: { 1: { won: true, score: 10, maxScore: 10 } },
        }),
      };

      function build2pSandbox(searchQuery) {
        const { sandbox, store: sandboxStore } = createSandbox({
          pathname: lang === 'es' ? '/es/ligas/premier-league/' : '/leagues/premier-league/',
          search: searchQuery || '',
          lang,
        });
        Object.assign(sandboxStore, store);

        function makeCard(gameId, slugPath, packTotal, title) {
          const card = makeElement('a');
          card.setAttribute('href', slugPath);
          card.setAttribute('data-league-slug', 'premier-league');
          card.setAttribute('data-game-id', gameId);
          card.setAttribute('data-pack-total', String(packTotal));
          const h3 = makeElement('h3');
          h3.textContent = title;
          const ctaSpan = makeElement('span');
          ctaSpan.setAttribute('data-lm-cta-label', '');
          ctaSpan.textContent = lang === 'es' ? 'JUGAR RETO' : 'PLAY CHALLENGE';
          card.querySelector = (sel) => {
            if (sel === 'h3') return h3;
            if (sel === '[data-lm-cta-label]') return ctaSpan;
            return null;
          };
          return { card, ctaSpan };
        }

        const cInProgress = makeCard(
          'top_scorers',
          lang === 'es'
            ? '/es/ligas/premier-league/goleadores/'
            : '/leagues/premier-league/top-scorers/',
          14,
          'TOP SCORERS'
        );
        const cCompleted = makeCard(
          'top_transfers',
          lang === 'es'
            ? '/es/ligas/premier-league/fichajes/'
            : '/leagues/premier-league/top-transfers/',
          1,
          'TOP TRANSFERS'
        );
        const cFresh = makeCard(
          'teammates',
          lang === 'es'
            ? '/es/ligas/premier-league/companeros/'
            : '/leagues/premier-league/teammates/',
          10,
          'TEAMMATES'
        );

        const strip = makeElement('section');
        strip.id = 'fa-league-hub-progress';
        strip.setAttribute('data-league-slug', 'premier-league');
        strip.setAttribute('data-league-name', 'Premier League');
        sandbox.document.body.appendChild(strip);

        const continueCta = makeElement('a');
        continueCta.id = 'fa-lm-hub-continue-cta';
        continueCta.setAttribute('href', `${cInProgress.card.getAttribute('href')}?p=3`);
        sandbox.document.body.appendChild(continueCta);

        const toggleWrap = makeElement('div');
        toggleWrap.id = 'fa-league-hub-mode-toggle';
        const soloBtn = makeElement('button');
        soloBtn.setAttribute('type', 'button');
        soloBtn.setAttribute('data-lm-mode', 'solo');
        soloBtn.setAttribute('aria-pressed', 'true');
        const pnpBtn = makeElement('button');
        pnpBtn.setAttribute('type', 'button');
        pnpBtn.setAttribute('data-lm-mode', 'pass-and-play');
        pnpBtn.setAttribute('aria-pressed', 'false');
        toggleWrap.appendChild(soloBtn);
        toggleWrap.appendChild(pnpBtn);
        toggleWrap.querySelectorAll = (sel) =>
          sel.includes('data-lm-mode') ? [soloBtn, pnpBtn] : [];
        sandbox.document.body.appendChild(toggleWrap);

        sandbox.document.querySelectorAll = (sel) => {
          if (sel.includes('data-league-slug')) {
            return [cInProgress.card, cCompleted.card, cFresh.card];
          }
          if (sel.includes('data-lm-mode')) return [soloBtn, pnpBtn];
          return [];
        };

        vm.runInContext(LEAGUE_HUB_CODE, sandbox, { filename: 'games/footy-league-hub.js' });
        return { sandbox, cInProgress, cCompleted, cFresh, continueCta, soloBtn, pnpBtn };
      }

      // Default Solo load -> click 2P -> click Solo
      const s1 = build2pSandbox('');
      assert.strictEqual(s1.soloBtn.getAttribute('aria-pressed'), 'true');
      assert.strictEqual(s1.pnpBtn.getAttribute('aria-pressed'), 'false');
      assert.strictEqual(
        s1.cInProgress.ctaSpan.textContent,
        lang === 'es' ? 'CONTINUAR #3' : 'CONTINUE #3'
      );
      assert.strictEqual(
        s1.cCompleted.ctaSpan.textContent,
        lang === 'es' ? 'REPETIR PACK' : 'REPLAY PACK'
      );
      assert.strictEqual(
        s1.cFresh.ctaSpan.textContent,
        lang === 'es' ? 'EMPEZAR PACK' : 'START PACK'
      );

      // Toggle to 2P Pass & Play via click
      s1.pnpBtn.dispatchEvent('click');
      assert.strictEqual(s1.soloBtn.getAttribute('aria-pressed'), 'false');
      assert.strictEqual(s1.pnpBtn.getAttribute('aria-pressed'), 'true');
      assert.ok(
        s1.cInProgress.card.getAttribute('href').includes('p=3') &&
          s1.cInProgress.card.getAttribute('href').includes('mode=pass-and-play'),
        'In-progress card must keep p=3 and add mode=pass-and-play'
      );
      assert.ok(
        s1.cCompleted.card.getAttribute('href').includes('p=1') &&
          s1.cCompleted.card.getAttribute('href').includes('replay=1') &&
          s1.cCompleted.card.getAttribute('href').includes('mode=pass-and-play'),
        'Completed card must keep p=1&replay=1 and add mode=pass-and-play'
      );
      assert.ok(
        s1.cFresh.card.getAttribute('href').endsWith('?mode=pass-and-play'),
        'Fresh card must append ?mode=pass-and-play'
      );
      assert.ok(
        s1.continueCta.getAttribute('href').includes('p=3') &&
          s1.continueCta.getAttribute('href').includes('mode=pass-and-play'),
        '#fa-lm-hub-continue-cta must preserve p and add mode=pass-and-play'
      );
      const expected2pLabel = lang === 'es' ? 'JUGAR 2P PASA Y JUEGA' : 'PLAY 2P PASS & PLAY';
      assert.strictEqual(s1.cInProgress.ctaSpan.textContent, expected2pLabel);
      assert.strictEqual(s1.cCompleted.ctaSpan.textContent, expected2pLabel);
      assert.strictEqual(s1.cFresh.ctaSpan.textContent, expected2pLabel);

      // Toggle back to Solo -> restores hrefs (without mode) and Solo CTA labels
      s1.soloBtn.dispatchEvent('click');
      assert.strictEqual(s1.soloBtn.getAttribute('aria-pressed'), 'true');
      assert.strictEqual(s1.pnpBtn.getAttribute('aria-pressed'), 'false');
      assert.ok(
        s1.cInProgress.card.getAttribute('href').endsWith('?p=3') &&
          !s1.cInProgress.card.getAttribute('href').includes('mode='),
        'Toggling back to Solo must remove mode param while keeping p=3'
      );
      assert.ok(
        s1.cCompleted.card.getAttribute('href').endsWith('?p=1&replay=1') &&
          !s1.cCompleted.card.getAttribute('href').includes('mode='),
        'Toggling back to Solo must remove mode param while keeping p=1&replay=1'
      );
      assert.ok(
        !s1.continueCta.getAttribute('href').includes('mode='),
        '#fa-lm-hub-continue-cta must remove mode param when toggled back to Solo'
      );
      assert.strictEqual(
        s1.cInProgress.ctaSpan.textContent,
        lang === 'es' ? 'CONTINUAR #3' : 'CONTINUE #3'
      );
      assert.strictEqual(
        s1.cCompleted.ctaSpan.textContent,
        lang === 'es' ? 'REPETIR PACK' : 'REPLAY PACK'
      );
      assert.strictEqual(
        s1.cFresh.ctaSpan.textContent,
        lang === 'es' ? 'EMPEZAR PACK' : 'START PACK'
      );

      // URL initialization with ?mode=pass-and-play activates 2P immediately on load
      const s2 = build2pSandbox('?mode=pass-and-play');
      assert.strictEqual(s2.soloBtn.getAttribute('aria-pressed'), 'false');
      assert.strictEqual(s2.pnpBtn.getAttribute('aria-pressed'), 'true');
      assert.ok(
        s2.cFresh.card.getAttribute('href').includes('mode=pass-and-play'),
        'URL ?mode=pass-and-play must initialize cards in 2P mode'
      );
      assert.strictEqual(s2.cFresh.ctaSpan.textContent, expected2pLabel);
    }
  }

  // 24. Replay FootyStorage wrapper: pre/post-boot construction, in-memory session, localStorage preservation, dailyOnly bypass
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_scorers',
      count: 3,
      puzzles: [
        { id: 'pl-1', puzzle_num: 1, data: { name: 'PL 1', scorers: [] } },
        { id: 'pl-2', puzzle_num: 2, data: { name: 'PL 2', scorers: [] } },
        { id: 'pl-3', puzzle_num: 3, data: { name: 'PL 3', scorers: [] } },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store } = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league&p=1&replay=1',
      lang: 'en',
      fetchImpl: async (url) => responder(url),
    });

    const today = new Date().toISOString().slice(0, 10);
    const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const originalLeaguePayload = JSON.stringify({
      played: 3,
      won: 3,
      streak: 3,
      bestStreak: 3,
      lastPlayedDate: yesterday,
      lastPuzzleNum: 3,
      history: {
        1: { won: true, outcome: 'win', score: 10, maxScore: 10, date: yesterday },
        2: { won: true, outcome: 'win', score: 10, maxScore: 10, date: yesterday },
        3: { won: true, outcome: 'win', score: 10, maxScore: 10, date: yesterday },
      },
    });
    const originalDailyPayload = JSON.stringify({
      played: 7,
      won: 6,
      streak: 4,
      bestStreak: 6,
      lastPlayedDate: today,
      lastPuzzleNum: 42,
      history: {
        42: { won: true, outcome: 'win', score: 9, maxScore: 10, date: today },
      },
    });
    store['footy_v2_top_scorers_league_premier-league'] = originalLeaguePayload;
    store.footy_v2_top_scorers = originalDailyPayload;

    // Construct storage BEFORE bootGamePermalink (mimicking top10/pre-boot patterns)
    const preBootStorage = new sandbox.FootyUI.FootyStorage('top_scorers');
    let postBootStorage = null;

    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_scorers', embeddedData: {}, embeddedPuzzleNum: 42 },
      (ctx) => {
        // Construct storage AFTER bootGamePermalink (mimicking FootyEngineKit)
        postBootStorage = new sandbox.FootyUI.FootyStorage('top_scorers');

        // Both instances must see fresh unplayed puzzle on boot
        assert.strictEqual(preBootStorage.getPuzzleResult(ctx.puzzleNum, false), null);
        assert.strictEqual(preBootStorage.hasPlayedPuzzle(ctx.puzzleNum, false), false);
        assert.strictEqual(postBootStorage.getPuzzleResult(ctx.puzzleNum, false), null);
        assert.strictEqual(postBootStorage.hasPlayedPuzzle(ctx.puzzleNum, false), false);

        // In-progress save/read stays in memory without writing localStorage
        postBootStorage.saveInProgress(ctx.puzzleNum, { step: 2 }, false);
        assert.deepStrictEqual(preBootStorage.getInProgress(ctx.puzzleNum, false), { step: 2 });
        assert.strictEqual(
          store['footy_v2_top_scorers_league_premier-league_inprogress'],
          undefined,
          'Replay saveInProgress must not write localStorage'
        );

        // Record replay result (loss 4/10) — stays in memory, does not overwrite saved 10/10 win
        postBootStorage.recordResult(ctx.puzzleNum, false, 4, 10, false, 'loss');
        assert.strictEqual(postBootStorage.getInProgress(ctx.puzzleNum, false), null);
        const replayRes = preBootStorage.getPuzzleResult(ctx.puzzleNum, false);
        assert.ok(replayRes, 'Reopen modal must see in-memory replay result');
        assert.strictEqual(replayRes.score, 4);
        assert.strictEqual(replayRes.won, false);
      }
    );

    // Saved localStorage league history and daily history must be 100% preserved
    assert.strictEqual(
      store['footy_v2_top_scorers_league_premier-league'],
      originalLeaguePayload,
      'Replay mode must not mutate saved league localStorage'
    );
    assert.strictEqual(
      store.footy_v2_top_scorers,
      originalDailyPayload,
      'Replay mode must not mutate daily localStorage'
    );

    // dailyOnly: true must bypass replay interception and read daily storage directly
    const dailyStorage = new sandbox.FootyUI.FootyStorage('top_scorers', { dailyOnly: true });
    assert.strictEqual(dailyStorage.getStats().streak, 4);
    assert.strictEqual(dailyStorage.getStats().played, 7);
  }

  // 25. Sequential getPackProgress in replay mode + PLAY NEXT with &replay=1 + context bar REPLAY/REPETICIÓN badge
  {
    for (const tc of [
      { lang: 'en', pathname: '/games/linem_up.html', expectedBadge: 'REPLAY' },
      { lang: 'es', pathname: '/es/games/linem_up.html', expectedBadge: 'REPETICIÓN' },
    ]) {
      const mockPack = {
        league: 'premier-league',
        name_en: 'Premier League',
        name_es: 'Premier League',
        hub_en: '/leagues/premier-league/',
        hub_es: '/es/ligas/premier-league/',
        game_id: 'linem_up',
        count: 3,
        puzzles: [
          { id: '101', match_id: '101', puzzle_num: 1, data: { game_id: 101 } },
          { id: '202', match_id: '202', puzzle_num: 2, data: { game_id: 202 } },
          { id: '303', match_id: '303', puzzle_num: 3, data: { game_id: 303 } },
        ],
      };
      const responder = makeChunkedPackResponder(mockPack);
      const { sandbox, store, main } = createSandbox({
        pathname: tc.pathname,
        search: '?league=premier-league&match=202&replay=1',
        lang: tc.lang,
        fetchImpl: async (url) => responder(url),
      });
      // Mark all 3 puzzles solved in localStorage
      store['footy_v2_linem_up_league_premier-league'] = JSON.stringify({
        played: 3,
        won: 3,
        history: {
          1: { won: true, score: 6, maxScore: 6, date: '2026-12-20' },
          2: { won: true, score: 6, maxScore: 6, date: '2026-12-20' },
          3: { won: true, score: 6, maxScore: 6, date: '2026-12-20' },
        },
      });

      await sandbox.FootyUI.bootGamePermalink(
        { gameId: 'linem_up', embeddedData: {}, embeddedPuzzleNum: 1 },
        () => {}
      );

      assert.strictEqual(sandbox.FootyLeagueMode.active.isReplay, true);
      assert.strictEqual(
        sandbox.FootyLeagueMode.active.prevHref,
        'linem_up.html?league=premier-league&match=101&replay=1'
      );
      assert.strictEqual(
        sandbox.FootyLeagueMode.active.nextHref,
        'linem_up.html?league=premier-league&match=303&replay=1'
      );

      const prog = sandbox.FootyLeagueMode.active.getPackProgress();
      assert.strictEqual(prog.solved, 2);
      assert.strictEqual(prog.total, 3);
      assert.strictEqual(prog.remaining, 1);
      assert.strictEqual(prog.allCompleted, false);
      assert.strictEqual(prog.nextIndex, 2);
      assert.strictEqual(prog.nextHref, 'linem_up.html?league=premier-league&match=303&replay=1');

      const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
      assert.ok(bar, 'Context bar must render in replay mode');
      assert.ok(
        bar.innerHTML.includes(
          `<span id="fa-lm-replay-badge" class="fa-lm-replay-badge">${tc.expectedBadge}</span>`
        ),
        `Context bar must render ${tc.expectedBadge} badge`
      );
      assert.ok(
        bar.innerHTML.includes('linem_up.html?league=premier-league&amp;match=303&amp;replay=1')
      );

      // Modal on non-final replay puzzle must render PLAY NEXT with &replay=1 and NOT #fa-modal-league-replay-link
      const modalEl = makeElement('div');
      modalEl.id = 'result-modal';
      const modalCard = makeElement('div');
      const progressEl = makeElement('div');
      progressEl.id = 'fa-modal-daily-progress';
      const nextWrap = makeElement('div');
      nextWrap.id = 'fa-modal-next-game-wrap';
      modalEl.appendChild(modalCard);
      modalEl.firstElementChild = modalCard;
      sandbox.document.body.appendChild(modalEl);
      sandbox.document.body.appendChild(progressEl);
      sandbox.document.body.appendChild(nextWrap);

      const modal = new sandbox.FootyUI.FootyModal({ modalId: 'result-modal' });
      modal.show({ gameId: 'linem_up', won: true, outcome: 'win', score: 6, maxScore: 6 });
      assert.ok(
        nextWrap.innerHTML.includes('fa-modal-next-league-cta'),
        'Non-final replay modal must render PLAY NEXT CTA'
      );
      assert.ok(
        nextWrap.innerHTML.includes(
          'linem_up.html?league=premier-league&amp;match=303&amp;replay=1'
        ),
        'Non-final replay PLAY NEXT CTA must preserve &replay=1'
      );
      assert.strictEqual(
        nextWrap.children.find((c) => c.id === 'fa-modal-league-replay-link'),
        undefined,
        'Non-final replay modal must not inject REPLAY PACK link'
      );
    }
  }

  // 26. 100% completion modal injects #fa-modal-league-replay-link (EN & ES) and emits league_nav_click (method: replay_pack)
  {
    for (const tc of [
      {
        lang: 'en',
        pathname: '/games/top_scorers.html',
        search: '?league=premier-league&p=2&replay=1',
        expectedLabel: 'REPLAY PACK',
        expectedHref: 'top_scorers.html?league=premier-league&p=1&replay=1',
      },
      {
        lang: 'es',
        pathname: '/es/games/top_scorers.html',
        search: '?league=premier-league&p=2',
        expectedLabel: 'REPETIR PACK',
        expectedHref: 'top_scorers.html?league=premier-league&p=1&replay=1',
      },
    ]) {
      const beacons = [];
      const mockPack = {
        league: 'premier-league',
        name_en: 'Premier League',
        name_es: 'Premier League',
        hub_en: '/leagues/premier-league/',
        hub_es: '/es/ligas/premier-league/',
        game_id: 'top_scorers',
        count: 2,
        puzzles: [
          { id: 'pl-1', puzzle_num: 1, data: { name: 'PL 1', scorers: [] } },
          { id: 'pl-2', puzzle_num: 2, data: { name: 'PL 2', scorers: [] } },
        ],
      };
      const responder = makeChunkedPackResponder(mockPack);
      const { sandbox, store } = createSandbox({
        pathname: tc.pathname,
        search: tc.search,
        lang: tc.lang,
        fetchImpl: async (url) => responder(url),
      });
      sandbox.location.hostname = 'playmaker.best';
      store.playmaker_cookie_consent = 'granted';
      store['footy_v2_top_scorers_league_premier-league'] = JSON.stringify({
        played: 2,
        won: 2,
        history: {
          1: { won: true, score: 10, maxScore: 10, date: '2026-12-20' },
          2: { won: true, score: 10, maxScore: 10, date: '2026-12-20' },
        },
      });
      sandbox.navigator.sendBeacon = (_u, b) => {
        const parsed = JSON.parse(b);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          parsed.events.forEach((ev) => beacons.push(ev));
        } else {
          beacons.push(parsed);
        }
        return true;
      };

      await sandbox.FootyUI.bootGamePermalink(
        { gameId: 'top_scorers', embeddedData: {}, embeddedPuzzleNum: 42 },
        () => {}
      );

      const modalEl = makeElement('div');
      modalEl.id = 'result-modal';
      const modalCard = makeElement('div');
      const progressEl = makeElement('div');
      progressEl.id = 'fa-modal-daily-progress';
      const nextWrap = makeElement('div');
      nextWrap.id = 'fa-modal-next-game-wrap';
      modalEl.appendChild(modalCard);
      modalEl.firstElementChild = modalCard;
      sandbox.document.body.appendChild(modalEl);
      sandbox.document.body.appendChild(progressEl);
      sandbox.document.body.appendChild(nextWrap);

      const modal = new sandbox.FootyUI.FootyModal({ modalId: 'result-modal' });
      modal.show({ gameId: 'top_scorers', won: true, outcome: 'win', score: 10, maxScore: 10 });
      // Calling show() twice must not duplicate the injected replay link
      modal.show({ gameId: 'top_scorers', won: true, outcome: 'win', score: 10, maxScore: 10 });

      const replayLinks = nextWrap.children.filter((c) => c.id === 'fa-modal-league-replay-link');
      assert.strictEqual(replayLinks.length, 1, 'Must inject exactly one replay link on 100%');
      const replayLink = replayLinks[0];
      assert.strictEqual(replayLink.getAttribute('href'), tc.expectedHref);
      assert.ok(replayLink.innerHTML.includes(tc.expectedLabel));
      assert.ok(replayLink.innerHTML.includes('rotate_right'));

      replayLink.dispatchEvent('click', {});
      const navEvt = beacons.find(
        (e) => e.eventName === 'league_nav_click' && e.method === 'replay_pack'
      );
      assert.ok(
        navEvt,
        'Clicking #fa-modal-league-replay-link must emit league_nav_click with method replay_pack'
      );
      assert.strictEqual(navEvt.league_id, 'premier-league');
      assert.strictEqual(navEvt.to_game, 'top_scorers');
    }
  }

  // 31. Head route prefetcher allowlist parity & wrappedBootGamePermalink handoff (no duplicate fetches)
  {
    const PREFETCH_CODE = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-route-prefetch.js'),
      'utf8'
    );
    const { sandbox: paritySb } = createSandbox({
      pathname: '/games/player_chain.html',
      search: '',
    });
    const leagueModes = paritySb.FootyLeagueMode.LEAGUE_MODES;
    const allSlugs = Object.keys(leagueModes);
    const allGameIds = Array.from(new Set(allSlugs.flatMap((slug) => leagueModes[slug])));
    for (const slug of allSlugs) {
      for (const gid of allGameIds) {
        const expectedSupported = leagueModes[slug].includes(gid);
        const fetched = [];
        const { sandbox: sb } = createSandbox({
          pathname: `/games/${gid}.html`,
          search: `?league=${slug}`,
          fetchImpl: async (url) => {
            fetched.push(url);
            return { ok: false, status: 404 };
          },
        });
        vm.runInContext(PREFETCH_CODE, sb);
        if (expectedSupported) {
          assert.ok(
            sb.__faRoutePrefetch && sb.__faRoutePrefetch.type === 'league',
            `Prefetcher must support ${slug}/${gid}`
          );
          assert.strictEqual(fetched.length, 1);
        } else {
          assert.strictEqual(
            sb.__faRoutePrefetch,
            undefined,
            `Prefetcher must reject unsupported ${slug}/${gid}`
          );
          assert.strictEqual(fetched.length, 0);
        }
      }
    }

    // Full handoff: manifest + chunk + pool fetched in head, zero duplicate fetches in wrappedBootGamePermalink
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'player_chain',
      count: 1,
      pools: { pc_testpool: 'poolhash1' },
      puzzle_pools: ['pc_testpool'],
      puzzles: [
        {
          id: 'pl-pc-1',
          puzzle_num: 1,
          data: {
            target_player: 'Wayne Rooney',
            steps: [{ step_number: 1, valid_players_pool: { id: 'pc_testpool', v: 'poolhash1' } }],
          },
        },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack, {
      pools: {
        pc_testpool: {
          valid_players: ['Wayne Rooney', 'Alan Shearer'],
          valid_player_ids: ['3332', '3110'],
        },
      },
    });
    const fetchLog = [];
    const { sandbox } = createSandbox({
      pathname: '/games/player_chain.html',
      search: '?league=premier-league',
      fetchImpl: async (url) => {
        fetchLog.push(url);
        return responder(url);
      },
    });
    // Provide link[href*="footy-ui.min.css?v=19"] matching FootyCatalog version
    const origQS = sandbox.document.querySelector;
    sandbox.document.querySelector = (sel) => {
      if (String(sel).includes('footy-ui.min.css')) {
        return { getAttribute: () => '../games/footy-ui.min.css?v=19' };
      }
      return origQS ? origQS.call(sandbox.document, sel) : null;
    };
    sandbox.document.scripts = [
      {
        getAttribute: (a) => (a === 'src' ? '../games/footy-ui.min.js?v=19' : null),
        src: '../games/footy-ui.min.js?v=19',
      },
    ];

    vm.runInContext(PREFETCH_CODE, sandbox);
    assert.ok(sandbox.__faRoutePrefetch && sandbox.__faRoutePrefetch.type === 'league');
    // Allow manifest -> chunk+pool microtask chain to fire
    await sandbox.__faRoutePrefetch.manifestPromise;
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(
      fetchLog.length,
      3,
      'Head prefetcher should fetch index.json, chunk c0.json, and pool JSON'
    );

    let booted = null;
    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'player_chain', embeddedData: {}, embeddedPuzzleNum: 1 },
      (cfg) => {
        booted = cfg;
      }
    );
    assert.strictEqual(
      fetchLog.length,
      3,
      'wrappedBootGamePermalink must consume prefetched manifest/chunk/pool with zero duplicate fetches'
    );
    assert.strictEqual(
      sandbox.__faRoutePrefetch,
      null,
      'Consumed window.__faRoutePrefetch must be cleared'
    );
    assert.strictEqual(booted.gameData.target_player, 'Wayne Rooney');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(booted.gameData.steps[0].valid_players)), [
      'Wayne Rooney',
      'Alan Shearer',
    ]);
  }

  // 32. _bootFootyUI skips initChallenge & autoInitSuggestions on pending league load and invokes them on fallback
  {
    const docListeners = {};
    const store = {};
    const suggestionsEl = makeElement('div');
    suggestionsEl.id = 'fa-game-suggestions';
    suggestionsEl.setAttribute('data-current-game', 'player_chain');
    const bodyEl = makeElement('body');
    bodyEl.appendChild(suggestionsEl);

    const sb = {
      console,
      URLSearchParams,
      URL,
      setTimeout,
      clearTimeout,
      navigator: { userAgent: 'Mozilla/5.0' },
      location: {
        pathname: '/games/player_chain.html',
        search: '?league=premier-league',
        hash: '',
        href: 'https://playmaker.best/games/player_chain.html?league=premier-league',
        hostname: 'playmaker.best',
      },
      history: { state: null, replaceState() {} },
      localStorage: {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => {
          store[k] = String(v);
        },
        removeItem: (k) => {
          delete store[k];
        },
      },
      sessionStorage: {
        getItem: () => null,
        setItem() {},
        removeItem() {},
      },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      document: {
        readyState: 'loading',
        title: 'Player Chain | Playmaker',
        documentElement: { lang: 'en', style: { setProperty() {} } },
        head: makeElement('head'),
        body: bodyEl,
        scripts: [],
        addEventListener(ev, fn) {
          if (!docListeners[ev]) docListeners[ev] = [];
          docListeners[ev].push(fn);
        },
        getElementById(id) {
          if (id === 'fa-game-suggestions') return suggestionsEl;
          if (String(id).startsWith('fa-feedback')) return makeElement('form');
          return null;
        },
        querySelector() {
          return null;
        },
        querySelectorAll() {
          return [];
        },
        createElement: makeElement,
      },
    };
    sb.window = sb;
    vm.createContext(sb);
    vm.runInContext(STORAGE_CODE, sb);
    vm.runInContext(PERMALINK_CODE, sb);
    vm.runInContext(LEAGUE_MODE_CODE, sb);

    let challengeCalls = 0;
    let suggestionsCalls = 0;
    const origInitChallenge = sb.FootyUI.initChallenge;
    const origInitSuggestions = sb.FootyUI.initGameSuggestions;
    sb.FootyUI.initChallenge = (...args) => {
      challengeCalls++;
      return origInitChallenge.apply(sb.FootyUI, args);
    };
    sb.FootyUI.initGameSuggestions = (...args) => {
      suggestionsCalls++;
      return origInitSuggestions.apply(sb.FootyUI, args);
    };

    // Fire DOMContentLoaded while league load is pending -> _bootFootyUI must skip daily challenge & suggestions
    sb.document.readyState = 'interactive';
    (docListeners.DOMContentLoaded || []).forEach((fn) => fn());
    assert.strictEqual(
      suggestionsEl.innerHTML,
      '',
      '_bootFootyUI must skip autoInitSuggestions while league load is pending'
    );
    assert.strictEqual(
      challengeCalls,
      0,
      '_bootFootyUI must skip initChallenge while league load is pending'
    );

    // Fallback to daily when fetch is unavailable -> must skip challenge init when no signal is present,
    // and still invoke initGameSuggestions
    let dailyStarted = false;
    sb.FootyUI.bootGamePermalink(
      { gameId: 'player_chain', embeddedData: { target_player: 'Daily' }, embeddedPuzzleNum: 1 },
      () => {
        dailyStarted = true;
      }
    );
    assert.strictEqual(dailyStarted, true);
    assert.strictEqual(
      challengeCalls,
      0,
      'fallbackToDaily must skip FootyUI.initChallenge when no challenge signal is present'
    );
    assert.strictEqual(
      suggestionsCalls,
      1,
      'fallbackToDaily must invoke FootyUI.initGameSuggestions when league pack falls back to daily'
    );
  }

  // 34. Engine startFn() sync exception removes #fa-league-mode-bar, resets active state,
  //     propagates the error, and does NOT render #fa-league-error-banner
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'played_with',
      count: 2,
      puzzles: [
        { id: 'pl-pw-1', puzzle_num: 1, data: { mystery_player: 'Test Player' } },
        { id: 'pl-pw-2', puzzle_num: 2, data: { mystery_player: 'Test Player 2' } },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, main } = createSandbox({
      pathname: '/games/played_with.html',
      search: '?league=premier-league',
      lang: 'en',
      fetchImpl: async (url) => responder(url),
    });

    await assert.rejects(
      () =>
        sandbox.FootyUI.bootGamePermalink(
          { gameId: 'played_with', embeddedData: {}, embeddedPuzzleNum: 1 },
          () => {
            assert.ok(
              main.children.some((c) => c.id === 'fa-league-mode-bar'),
              '#fa-league-mode-bar should be mounted before startFn runs'
            );
            throw new ReferenceError("Cannot access 'persistence' before initialization");
          }
        ),
      (err) =>
        err instanceof ReferenceError &&
        err.message.includes("Cannot access 'persistence' before initialization"),
      'Sync startFn() exception must propagate instead of being swallowed as a network error'
    );

    assert.strictEqual(
      sandbox.FootyLeagueMode.active,
      null,
      'window.FootyLeagueMode.active must be reset to null after startFn() throws'
    );
    assert.strictEqual(
      sandbox.FootyLeagueMode.pendingLoad,
      false,
      'pendingLoad must be false after startFn() throws'
    );
    assert.strictEqual(
      main.children.find((c) => c.id === 'fa-league-mode-bar'),
      undefined,
      '#fa-league-mode-bar must be removed from DOM when startFn() throws'
    );
    assert.strictEqual(
      main.children.find((c) => c.id === 'fa-league-error-banner'),
      undefined,
      '#fa-league-error-banner must NOT be rendered for engine startup exceptions'
    );
  }

  // 35. Engine startFn() async rejection removes #fa-league-mode-bar, resets active state,
  //     propagates the rejection, and does NOT render #fa-league-error-banner
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'played_with',
      count: 1,
      puzzles: [{ id: 'pl-pw-1', puzzle_num: 1, data: { mystery_player: 'Test Player' } }],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, main } = createSandbox({
      pathname: '/games/played_with.html',
      search: '?league=premier-league',
      lang: 'en',
      fetchImpl: async (url) => responder(url),
    });

    await assert.rejects(
      () =>
        sandbox.FootyUI.bootGamePermalink(
          { gameId: 'played_with', embeddedData: {}, embeddedPuzzleNum: 1 },
          async () => {
            throw new Error('Async engine boot failure');
          }
        ),
      /Async engine boot failure/,
      'Async startFn() rejection must propagate instead of being swallowed as a network error'
    );

    assert.strictEqual(sandbox.FootyLeagueMode.active, null);
    assert.strictEqual(
      main.children.find((c) => c.id === 'fa-league-mode-bar'),
      undefined
    );
    assert.strictEqual(
      main.children.find((c) => c.id === 'fa-league-error-banner'),
      undefined
    );
  }

  // 36. HTTP 503 pack-fetch failure removes any existing #fa-league-mode-bar and renders #fa-league-error-banner
  {
    const { sandbox, main } = createSandbox({
      pathname: '/games/played_with.html',
      search: '?league=premier-league',
      lang: 'en',
      fetchImpl: async () => ({ ok: false, status: 503 }),
    });
    const staleBar = makeElement('nav');
    staleBar.id = 'fa-league-mode-bar';
    main.appendChild(staleBar);

    let started = false;
    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'played_with', embeddedData: {}, embeddedPuzzleNum: 1 },
      () => {
        started = true;
      }
    );

    assert.strictEqual(started, false, 'HTTP 503 must not invoke startFn');
    assert.strictEqual(sandbox.FootyLeagueMode.active, null);
    assert.strictEqual(
      main.children.find((c) => c.id === 'fa-league-mode-bar'),
      undefined,
      'HTTP 503 failure must remove any orphaned #fa-league-mode-bar'
    );
    assert.ok(
      main.children.find((c) => c.id === 'fa-league-error-banner'),
      'HTTP 503 failure must render #fa-league-error-banner'
    );
  }

  // Helper for lazy-load tests: loads footy-ui.js + footy-permalink.js WITHOUT pre-loading footy-league-mode.js
  function createLazySandbox({
    pathname,
    search = '',
    lang = 'en',
    permalinkScriptSrc = '../games/footy-permalink.min.js?v=19',
    fetchImpl,
  }) {
    const store = { playmaker_cookie_consent: 'granted' };
    const replaceStateCalls = [];
    const appendedScripts = [];
    const domReadyCallbacks = [];
    const localStorage = {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    };

    const head = makeElement('head');
    const origAppend = head.appendChild.bind(head);
    head.appendChild = (child) => {
      if (child && child.tagName === 'SCRIPT') appendedScripts.push(child);
      return origAppend(child);
    };
    const main = makeElement('main');
    const body = makeElement('body');
    const badge = makeElement('span');
    badge.id = 'puzzle-badge';
    badge.textContent = 'PUZZLE #42';
    const feedbackModal = makeElement('div');
    feedbackModal.id = 'fa-feedback-modal';

    const permalinkScriptEl = makeElement('script');
    permalinkScriptEl.setAttribute('src', permalinkScriptSrc);

    const doc = {
      readyState: 'loading',
      currentScript: permalinkScriptEl,
      documentElement: { lang, style: { setProperty() {} } },
      head,
      body,
      scripts: [permalinkScriptEl],
      addEventListener(type, fn) {
        if (type === 'DOMContentLoaded') domReadyCallbacks.push(fn);
      },
      querySelector(sel) {
        if (sel === 'main') return main;
        if (sel === 'script[src*="footy-permalink"]') return permalinkScriptEl;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      getElementById(id) {
        if (id === 'puzzle-badge') return badge;
        if (id === 'fa-feedback-modal') return feedbackModal;
        for (const container of [head, main, body]) {
          for (const ch of container.children) {
            if (ch.id === id) return ch;
          }
        }
        return null;
      },
      createElement(tag) {
        return makeElement(tag);
      },
    };

    const trackedEvents = [];
    const sandbox = {
      console,
      setTimeout: (fn) => {
        fn();
        return 0;
      },
      clearTimeout() {},
      URL,
      URLSearchParams,
      encodeURIComponent,
      decodeURIComponent,
      document: doc,
      localStorage,
      sessionStorage: localStorage,
      navigator: { language: lang === 'es' ? 'es-ES' : 'en-US', userAgent: 'node-test' },
      location: {
        pathname,
        search,
        hash: '',
        protocol: 'https:',
        hostname: 'playmaker.best',
        origin: 'https://playmaker.best',
        href: `https://playmaker.best${pathname}${search}`,
      },
      history: {
        replaceState(_state, _title, nextUrl) {
          replaceStateCalls.push(nextUrl);
          const parsed = new URL(nextUrl, 'https://playmaker.best');
          sandbox.location.pathname = parsed.pathname;
          sandbox.location.search = parsed.search;
          sandbox.location.hash = parsed.hash;
          sandbox.location.href = parsed.href;
        },
      },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener() {},
      gtag(cmd, name, params) {
        if (cmd === 'event') {
          trackedEvents.push({ name, params: params ? { ...params } : {} });
        }
      },
      FootyI18n: {
        getLang: () => lang,
        isSpanish: () => lang === 'es',
        t: (k) => k,
      },
      fetch: async (url, init) => {
        if (init && init.method === 'POST' && typeof init.body === 'string') {
          try {
            const parsed = JSON.parse(init.body);
            if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
              for (const ev of parsed.events) {
                if (ev && ev.eventName) trackedEvents.push({ name: ev.eventName, params: ev });
              }
              return { ok: true, json: async () => ({ ok: true }) };
            }
            if (parsed && parsed.type === 'event' && parsed.eventName) {
              trackedEvents.push({ name: parsed.eventName, params: parsed });
              return { ok: true, json: async () => ({ ok: true }) };
            }
          } catch (_) {}
        }
        return fetchImpl ? fetchImpl(url, init) : { ok: false, status: 404 };
      },
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    vm.createContext(sandbox);
    vm.runInContext(STORAGE_CODE, sandbox);
    vm.runInContext(PERMALINK_CODE, sandbox);
    doc.currentScript = null;

    const fireDomReady = () => {
      doc.readyState = 'complete';
      while (domReadyCallbacks.length) {
        domReadyCallbacks.shift()();
      }
    };

    return { sandbox, store, appendedScripts, trackedEvents, replaceStateCalls, fireDomReady };
  }

  // 37. Lazy-load: daily mode triggers 0 dynamic script loads for footy-league-mode.min.js
  {
    const { sandbox, appendedScripts, trackedEvents, fireDomReady } = createLazySandbox({
      pathname: '/games/anyone_but.html',
      search: '',
      lang: 'en',
      permalinkScriptSrc: '../games/footy-permalink.min.js?v=19',
    });

    assert.strictEqual(sandbox.FootyLeagueMode, undefined);
    assert.strictEqual(appendedScripts.length, 0, 'Daily mode must not append league mode script');
    assert.strictEqual(sandbox.FootyUI.hasPendingLeagueParam(), false);

    let booted = null;
    sandbox.FootyUI.bootGamePermalink(
      { gameId: 'anyone_but', embeddedData: { daily: true }, embeddedPuzzleNum: 52 },
      (payload) => {
        booted = payload;
      }
    );
    assert.deepStrictEqual(JSON.parse(JSON.stringify(booted)), {
      gameData: { daily: true },
      puzzleNum: 52,
      puzzleId: 52,
      isBackInTime: false,
      dayOffset: 0,
      maxBackDays: 7,
    });
    assert.strictEqual(appendedScripts.length, 0);

    fireDomReady();
    assert.strictEqual(
      trackedEvents.filter((e) => e.name === 'page_view').length,
      1,
      'Daily mode must emit page_view on DOMContentLoaded'
    );
  }

  // 38. Lazy-load: valid ?league=premier-league (EN & ES) dynamically loads footy-league-mode.min.js,
  //     defers page_view until League Mode activates, and isolates league storage
  for (const cfg of [
    {
      lang: 'en',
      pathname: '/games/anyone_but.html',
      permalinkSrc: '../games/footy-permalink.min.js?v=19',
      expectedScriptSrc: '../games/footy-league-mode.min.js?v=19',
    },
    {
      lang: 'es',
      pathname: '/es/games/anyone_but.html',
      permalinkSrc: '../../games/footy-permalink.min.js?v=19',
      expectedScriptSrc: '../../games/footy-league-mode.min.js?v=19',
    },
  ]) {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'anyone_but',
      count: 1,
      puzzles: [{ id: 'pl-ab-1', puzzle_num: 1, data: { leaguePuzzle: true } }],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox, store, appendedScripts, trackedEvents, fireDomReady } = createLazySandbox({
      pathname: cfg.pathname,
      search: '?league=premier-league',
      lang: cfg.lang,
      permalinkScriptSrc: cfg.permalinkSrc,
      fetchImpl: async (url) => responder(url),
    });

    assert.strictEqual(sandbox.FootyUI.hasPendingLeagueParam(), true);
    assert.strictEqual(appendedScripts.length, 1, `Expected 1 eager script load for ${cfg.lang}`);
    assert.strictEqual(appendedScripts[0].src, cfg.expectedScriptSrc);

    // Firing DOMContentLoaded before footy-league-mode.min.js finishes loading must NOT emit daily page_view
    fireDomReady();
    assert.strictEqual(
      trackedEvents.filter((e) => e.name === 'page_view').length,
      0,
      'Premature daily page_view must be suppressed while League Mode script is loading'
    );

    let booted = null;
    const bootPromise = sandbox.FootyUI.bootGamePermalink(
      { gameId: 'anyone_but', embeddedData: { daily: true }, embeddedPuzzleNum: 52 },
      (payload) => {
        booted = payload;
      }
    );

    // Simulate script finishing download & evaluation
    vm.runInContext(LEAGUE_MODE_CODE, sandbox);
    appendedScripts[0].onload();
    await bootPromise;

    assert.ok(booted && booted.gameData && booted.gameData.leaguePuzzle === true);
    assert.ok(sandbox.FootyLeagueMode && sandbox.FootyLeagueMode.active);
    assert.strictEqual(sandbox.FootyLeagueMode.active.slug, 'premier-league');
    assert.strictEqual(sandbox.FootyLeagueMode.active.gameId, 'anyone_but');

    const storage = new sandbox.FootyUI.FootyStorage('anyone_but');
    storage.recordResult(1, true, 5, 5, false);
    assert.ok(
      Object.prototype.hasOwnProperty.call(store, 'footy_v2_anyone_but_league_premier-league'),
      'League Mode storage must remain isolated after dynamic load'
    );
    assert.strictEqual(
      Object.prototype.hasOwnProperty.call(store, 'footy_v2_anyone_but'),
      false,
      'Daily storage key must remain untouched'
    );

    const pvEvents = trackedEvents.filter((e) => e.name === 'page_view');
    assert.strictEqual(pvEvents.length, 1);
    assert.strictEqual(pvEvents[0].params.league_id, 'premier-league');
  }

  // 39. Lazy-load: invalid ?league=, unsupported world-cup+club_connect, and _pN/_dN archive routes trigger 0 loads
  for (const tc of [
    { pathname: '/games/anyone_but.html', search: '?league=not-a-league', gameId: 'anyone_but' },
    { pathname: '/games/club_connect.html', search: '?league=world-cup', gameId: 'club_connect' },
    {
      pathname: '/games/anyone_but_p12.html',
      search: '?league=premier-league',
      gameId: 'anyone_but',
    },
    {
      pathname: '/games/anyone_but_d1.html',
      search: '?league=premier-league',
      gameId: 'anyone_but',
    },
  ]) {
    const { sandbox, appendedScripts } = createLazySandbox({
      pathname: tc.pathname,
      search: tc.search,
      lang: 'en',
    });
    assert.strictEqual(
      appendedScripts.length,
      0,
      `Expected 0 dynamic script loads for ${tc.pathname}${tc.search}`
    );
    assert.strictEqual(
      sandbox.FootyUI.hasPendingLeagueParam(tc.search, tc.pathname, tc.gameId),
      false
    );
    if (!/_(?:p|d)\d+\.html$/.test(tc.pathname)) {
      const meta = sandbox.FootyUI.getActiveGameMetadata();
      assert.strictEqual(
        meta.league_id,
        '',
        `Expected empty league_id in getActiveGameMetadata for ${tc.pathname}${tc.search}`
      );
    }
  }

  // 39b. Lazy-load: world-cup now supports top_scorers and linem_up (only club_connect is excluded)
  for (const tc of [
    { pathname: '/games/top_scorers.html', search: '?league=world-cup', gameId: 'top_scorers' },
    { pathname: '/games/linem_up.html', search: '?league=world-cup', gameId: 'linem_up' },
  ]) {
    const { sandbox, appendedScripts } = createLazySandbox({
      pathname: tc.pathname,
      search: tc.search,
      lang: 'en',
    });
    assert.strictEqual(
      appendedScripts.length,
      1,
      `Expected 1 dynamic script load for ${tc.pathname}${tc.search}`
    );
    assert.strictEqual(
      sandbox.FootyUI.hasPendingLeagueParam(tc.search, tc.pathname, tc.gameId),
      true
    );
  }

  // 40. Lazy-load: dynamic script load failure falls back cleanly to daily mode and emits page_view with league_id: ''
  {
    const { sandbox, appendedScripts, trackedEvents, replaceStateCalls, fireDomReady } =
      createLazySandbox({
        pathname: '/games/anyone_but.html',
        search: '?league=premier-league&p=3',
        lang: 'en',
      });

    assert.strictEqual(appendedScripts.length, 1);
    fireDomReady();
    assert.strictEqual(trackedEvents.filter((e) => e.name === 'page_view').length, 0);

    let booted = null;
    const bootPromise = sandbox.FootyUI.bootGamePermalink(
      { gameId: 'anyone_but', embeddedData: { dailyFallback: true }, embeddedPuzzleNum: 52 },
      (payload) => {
        booted = payload;
      }
    );

    // Simulate network drop / script load failure
    appendedScripts[0].onerror();
    await bootPromise;

    assert.deepStrictEqual(JSON.parse(JSON.stringify(booted)), {
      gameData: { dailyFallback: true },
      puzzleNum: 52,
      puzzleId: 52,
      isBackInTime: false,
      dayOffset: 0,
      maxBackDays: 7,
    });
    assert.strictEqual(sandbox.FootyUI.hasPendingLeagueParam(), false);
    assert.strictEqual(sandbox.location.search, '');
    assert.strictEqual(replaceStateCalls.length, 1);
    const pvEvents = trackedEvents.filter((e) => e.name === 'page_view');
    assert.strictEqual(pvEvents.length, 1);
    assert.strictEqual(pvEvents[0].params.league_id, '');
  }

  // 41. League Mode boot and fallbackToDaily call initOpenChallenge() after initChallenge()
  {
    // 41a. League Mode boot with ?league=premier-league&p=1&oc=oc_ab12cd34
    const callOrder = [];
    const { sandbox } = createSandbox({
      pathname: '/games/top_transfers.html',
      search: '?league=premier-league&p=1&oc=oc_ab12cd34',
      fetchImpl: makeChunkedPackResponder({
        league: 'premier-league',
        name_en: 'Premier League',
        name_es: 'Premier League',
        hub_en: '/leagues/premier-league.html',
        hub_es: '/es/leagues/premier-league.html',
        game_id: 'top_transfers',
        puzzles: [{ id: 'pl_tt_1', data: { test: true } }],
      }),
    });
    sandbox.FootyUI.initChallenge = () => callOrder.push('initChallenge');
    sandbox.FootyUI.initOpenChallenge = () => callOrder.push('initOpenChallenge');
    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_transfers', embeddedData: { daily: true }, embeddedPuzzleNum: 10 },
      () => {}
    );
    assert.deepStrictEqual(
      callOrder,
      ['initChallenge', 'initOpenChallenge'],
      'League Mode boot must call initOpenChallenge immediately after initChallenge'
    );

    // 41b. fallbackToDaily with ?league=premier-league&oc=oc_ab12cd34 preserves ?oc= and calls initOpenChallenge
    const fallbackOrder = [];
    const fb = createSandbox({
      pathname: '/games/top_transfers.html',
      search: '?league=premier-league&p=1&oc=oc_ab12cd34',
    });
    fb.sandbox.fetch = undefined;
    fb.sandbox.FootyUI.initChallenge = () => fallbackOrder.push('initChallenge');
    fb.sandbox.FootyUI.initOpenChallenge = () => fallbackOrder.push('initOpenChallenge');
    fb.sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_transfers', embeddedData: { daily: true }, embeddedPuzzleNum: 10 },
      () => {}
    );
    assert.deepStrictEqual(
      fallbackOrder,
      ['initChallenge', 'initOpenChallenge'],
      'fallbackToDaily must call initOpenChallenge immediately after initChallenge'
    );
    assert.ok(
      fb.replaceStateCalls.some((u) => u.includes('oc=oc_ab12cd34') && !u.includes('league=')),
      'fallbackToDaily must strip league params while preserving ?oc= for daily Open Challenge'
    );
  }

  // 42. wrappedInitDayNav strips href, hides, and disables #nav-back-btn and #nav-front-btn in League Mode (query & static routes)
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'club_connect',
      count: 1,
      puzzles: [{ id: 'pl-cc-1', puzzle_num: 1, data: { club: 'Arsenal', players: [] } }],
    };

    for (const tc of [
      {
        label: 'query mode (?league=premier-league)',
        pathname: '/games/club_connect.html',
        search: '?league=premier-league',
        staticAttrs: null,
      },
      {
        label: 'static league subpage',
        pathname: '/leagues/premier-league/club-connect/',
        search: '',
        staticAttrs: { league: 'premier-league', mode: 'club_connect' },
      },
    ]) {
      const responder = makeChunkedPackResponder(mockPack);
      const { sandbox } = createSandbox({
        pathname: tc.pathname,
        search: tc.search,
        fetchImpl: async (url) => responder(url),
      });
      if (tc.staticAttrs) {
        sandbox.document.body.setAttribute('data-league-slug', tc.staticAttrs.league);
        sandbox.document.body.setAttribute('data-league-mode', tc.staticAttrs.mode);
      }
      const navBack = sandbox.document.getElementById('nav-back-btn');
      const navFront = sandbox.document.getElementById('nav-front-btn');
      navBack.setAttribute('href', 'club_connect_d1.html');
      navFront.setAttribute('href', 'club_connect.html');

      await sandbox.FootyUI.bootGamePermalink(
        { gameId: 'club_connect', embeddedData: { daily: true }, embeddedPuzzleNum: 10 },
        () => {}
      );
      const navResult = sandbox.FootyUI.initDayNavigation({ gameId: 'club_connect' });
      assert.deepStrictEqual(
        JSON.parse(JSON.stringify(navResult)),
        { backHref: null, frontHref: null, mode: 'league' },
        `${tc.label}: initDayNavigation must return league mode sentinel`
      );
      for (const [name, el] of [
        ['nav-back-btn', navBack],
        ['nav-front-btn', navFront],
      ]) {
        assert.strictEqual(
          el.classList.contains('hidden'),
          true,
          `${tc.label}: #${name} must have hidden class`
        );
        assert.strictEqual(
          el.getAttribute('href'),
          null,
          `${tc.label}: #${name} must have href removed`
        );
        assert.strictEqual(
          el.getAttribute('aria-disabled'),
          'true',
          `${tc.label}: #${name} must set aria-disabled="true"`
        );
        assert.strictEqual(
          el.getAttribute('tabindex'),
          '-1',
          `${tc.label}: #${name} must set tabindex="-1"`
        );
      }
    }

    // Daily mode (no ?league= param) must preserve static href and not be hidden by wrappedInitDayNav
    const daily = createSandbox({
      pathname: '/games/club_connect.html',
      search: '',
    });
    const dailyBack = daily.sandbox.document.getElementById('nav-back-btn');
    dailyBack.setAttribute('href', 'club_connect_d1.html');
    daily.sandbox.FootyUI.initDayNavigation({ gameId: 'club_connect' });
    assert.strictEqual(
      dailyBack.getAttribute('href'),
      'club_connect_d1.html',
      'Daily mode must preserve #nav-back-btn href'
    );
    assert.strictEqual(
      dailyBack.classList.contains('hidden'),
      false,
      'Daily mode must not hide #nav-back-btn via League Mode wrapper'
    );
  }

  // 43. Emitted static <head> prefetcher runs in parallel on EN/ES default visits and hands off with zero duplicate fetches
  {
    const extractStaticPrefetch = (relPath) => {
      const html = fs.readFileSync(path.join(ROOT, relPath), 'utf8');
      const m = html.match(/<script\s+data-footy-route-prefetch[^>]*>([\s\S]*?)<\/script>/i);
      assert.ok(m, `Missing <script data-footy-route-prefetch> in ${relPath}`);
      assert.ok(
        Buffer.byteLength(m[1], 'utf8') < 900,
        `Static prefetcher in ${relPath} exceeds 900 bytes (${Buffer.byteLength(m[1], 'utf8')} B)`
      );
      const vMatch = html.match(/footy-ui\.min\.css\?v=([^"'&\s]+)/i);
      return { code: m[1], assetVersion: vMatch ? vMatch[1] : '' };
    };

    const runStaticPrefetchBootTest = async ({
      label,
      relHtmlPath,
      pathname,
      search,
      lang,
      leagueSlug,
      gameId,
      assetPrefix,
      expectedChunkIdx,
      expectParallelBeforeManifestResolves,
    }) => {
      const { code: prefetchCode, assetVersion } = extractStaticPrefetch(relHtmlPath);
      const packDir = path.join(ROOT, 'games', 'league-packs', leagueSlug, gameId);
      const manifest = JSON.parse(fs.readFileSync(path.join(packDir, 'index.json'), 'utf8'));
      const c0 = JSON.parse(fs.readFileSync(path.join(packDir, 'c0.json'), 'utf8'));
      const c1Path = path.join(packDir, `c${expectedChunkIdx}.json`);
      const targetChunk = JSON.parse(fs.readFileSync(c1Path, 'utf8'));

      const fetchedUrls = [];
      let resolveManifest = null;
      const manifestDeferred = new Promise((resolve) => {
        resolveManifest = resolve;
      });

      const fetchImpl = async (url) => {
        fetchedUrls.push(String(url));
        const clean = String(url).split('?')[0];
        if (clean.endsWith('/index.json')) {
          return manifestDeferred;
        }
        if (clean.endsWith(`/c${expectedChunkIdx}.json`)) {
          return { ok: true, json: async () => targetChunk };
        }
        if (clean.endsWith('/c0.json')) {
          return { ok: true, json: async () => c0 };
        }
        return { ok: false, status: 404 };
      };

      const { sandbox } = createSandbox({ pathname, search, lang, fetchImpl });
      sandbox.document.body.setAttribute('data-league-slug', leagueSlug);
      sandbox.document.body.setAttribute('data-league-mode', gameId);
      sandbox.document.body.setAttribute('data-asset-prefix', assetPrefix);
      if (assetVersion) {
        sandbox.document.scripts = [
          {
            getAttribute: (k) =>
              k === 'src' ? `${assetPrefix}games/footy-ui.min.js?v=${assetVersion}` : null,
          },
        ];
      }

      // Execute the real emitted inline <head> prefetcher before boot
      vm.runInContext(prefetchCode, sandbox);

      assert.ok(
        sandbox.__faRoutePrefetch && sandbox.__faRoutePrefetch.type === 'league',
        `${label}: window.__faRoutePrefetch must be populated with type="league"`
      );
      if (expectParallelBeforeManifestResolves) {
        assert.strictEqual(
          fetchedUrls.length,
          2,
          `${label}: default visit must fire index.json and c0.json in parallel before manifest resolves (got ${JSON.stringify(fetchedUrls)})`
        );
        assert.ok(
          fetchedUrls.some((u) => u.includes('/index.json')) &&
            fetchedUrls.some((u) => u.includes('/c0.json')),
          `${label}: parallel fetches must include index.json and c0.json`
        );
        assert.ok(
          sandbox.__faRoutePrefetch.chunkPromise,
          `${label}: chunkPromise must be started immediately on default visit`
        );
      } else {
        assert.strictEqual(
          fetchedUrls.length,
          1,
          `${label}: deep link must fetch only index.json before manifest resolves (got ${JSON.stringify(fetchedUrls)})`
        );
        assert.ok(
          fetchedUrls[0].includes('/index.json'),
          `${label}: first fetch must be index.json`
        );
      }

      // Resolve index.json now and boot via wrappedBootGamePermalink
      resolveManifest({ ok: true, json: async () => manifest });
      let bootedPayload = null;
      await sandbox.FootyUI.bootGamePermalink(
        { gameId, embeddedData: {}, embeddedPuzzleNum: 0 },
        (payload) => {
          bootedPayload = payload;
        }
      );

      assert.ok(bootedPayload && bootedPayload.gameData, `${label}: game must boot cleanly`);
      assert.strictEqual(
        fetchedUrls.filter((u) => u.includes('/index.json')).length,
        1,
        `${label}: index.json must be fetched exactly once (zero duplicates)`
      );
      assert.strictEqual(
        fetchedUrls.filter((u) => u.includes(`/c${expectedChunkIdx}.json`)).length,
        1,
        `${label}: c${expectedChunkIdx}.json must be fetched exactly once (zero duplicates)`
      );
      assert.strictEqual(
        fetchedUrls.length,
        2,
        `${label}: total league JSON fetches must be exactly 2 (got ${JSON.stringify(fetchedUrls)})`
      );
      assert.strictEqual(
        sandbox.__faRoutePrefetch,
        null,
        `${label}: window.__faRoutePrefetch must be cleared after consumption`
      );
      return bootedPayload;
    };

    // 43a. EN default visit -> parallel index.json + c0.json
    await runStaticPrefetchBootTest({
      label: 'EN default static visit',
      relHtmlPath: 'leagues/premier-league/top-scorers/index.html',
      pathname: '/leagues/premier-league/top-scorers/',
      search: '',
      lang: 'en',
      leagueSlug: 'premier-league',
      gameId: 'top_scorers',
      assetPrefix: '../../../',
      expectedChunkIdx: 0,
      expectParallelBeforeManifestResolves: true,
    });

    // 43b. ES default visit -> parallel index.json + c0.json
    await runStaticPrefetchBootTest({
      label: 'ES default static visit',
      relHtmlPath: 'es/ligas/premier-league/once-inicial/index.html',
      pathname: '/es/ligas/premier-league/once-inicial/',
      search: '',
      lang: 'es',
      leagueSlug: 'premier-league',
      gameId: 'linem_up',
      assetPrefix: '../../../../',
      expectedChunkIdx: 0,
      expectParallelBeforeManifestResolves: true,
    });

    // 43c. ?p=12 deep link outside chunk 0 -> serial index.json -> c1.json with zero duplicate fetches
    const p12Payload = await runStaticPrefetchBootTest({
      label: 'EN ?p=12 deep link',
      relHtmlPath: 'leagues/premier-league/top-scorers/index.html',
      pathname: '/leagues/premier-league/top-scorers/',
      search: '?p=12',
      lang: 'en',
      leagueSlug: 'premier-league',
      gameId: 'top_scorers',
      assetPrefix: '../../../',
      expectedChunkIdx: 1,
      expectParallelBeforeManifestResolves: false,
    });
    assert.strictEqual(p12Payload.leagueMode.index, 11, '?p=12 must boot 0-based index 11');

    // 43d. ?match=<id> deep link in chunk 1 -> serial index.json -> c1.json with zero duplicate fetches
    const plLineupManifest = JSON.parse(
      fs.readFileSync(
        path.join(ROOT, 'games', 'league-packs', 'premier-league', 'linem_up', 'index.json'),
        'utf8'
      )
    );
    const targetMatchId = String(plLineupManifest.match_ids[12]);
    const matchPayload = await runStaticPrefetchBootTest({
      label: 'ES ?match= deep link',
      relHtmlPath: 'es/ligas/premier-league/once-inicial/index.html',
      pathname: '/es/ligas/premier-league/once-inicial/',
      search: `?match=${targetMatchId}`,
      lang: 'es',
      leagueSlug: 'premier-league',
      gameId: 'linem_up',
      assetPrefix: '../../../../',
      expectedChunkIdx: 1,
      expectParallelBeforeManifestResolves: false,
    });
    assert.strictEqual(
      matchPayload.leagueMode.index,
      12,
      `?match=${targetMatchId} must resolve to index 12`
    );
  }

  // 44. #fa-lm-error-daily on static league pages navigates to canonical daily game route (EN & ES)
  {
    for (const tc of [
      {
        label: 'EN static error daily button',
        pathname: '/leagues/premier-league/top-scorers/',
        lang: 'en',
        leagueSlug: 'premier-league',
        gameId: 'top_scorers',
        expectedTarget: '/games/top_scorers.html',
      },
      {
        label: 'ES static error daily button',
        pathname: '/es/ligas/world-cup/once-inicial/',
        lang: 'es',
        leagueSlug: 'world-cup',
        gameId: 'linem_up',
        expectedTarget: '/es/games/linem_up.html',
      },
    ]) {
      const { sandbox } = createSandbox({
        pathname: tc.pathname,
        search: '',
        lang: tc.lang,
        fetchImpl: async () => ({ ok: false, status: 503 }),
      });
      sandbox.document.body.setAttribute('data-league-slug', tc.leagueSlug);
      sandbox.document.body.setAttribute('data-league-mode', tc.gameId);

      const dailyBtn = makeElement('button');
      dailyBtn.id = 'fa-lm-error-daily';
      const origCreate = sandbox.document.createElement.bind(sandbox.document);
      sandbox.document.createElement = (tag) => {
        const el = origCreate(tag);
        el.querySelector = (sel) => (sel === '#fa-lm-error-daily' ? dailyBtn : null);
        return el;
      };

      const assignedUrls = [];
      sandbox.location.assign = (url) => {
        assignedUrls.push(url);
        sandbox.location.href = url;
      };

      let dailyFallbackCalled = false;
      await sandbox.FootyUI.bootGamePermalink(
        { gameId: tc.gameId, embeddedData: {}, embeddedPuzzleNum: 0 },
        () => {
          dailyFallbackCalled = true;
        }
      );

      dailyBtn.dispatchEvent('click');
      assert.strictEqual(
        dailyFallbackCalled,
        false,
        `${tc.label}: static route must not call fallbackToDaily with stripped embedded data`
      );
      assert.deepStrictEqual(
        assignedUrls,
        [tc.expectedTarget],
        `${tc.label}: clicking #fa-lm-error-daily must navigate to ${tc.expectedTarget}`
      );
    }
  }

  // 45. Pack fetch failures (manifest, chunk, pool, PII-bearing network error) emit sanitized league_pack_load_error (EN & ES)
  {
    const cases = [
      {
        label: 'EN manifest HTTP 503',
        lang: 'en',
        pathname: '/games/top_scorers.html',
        search: '?league=premier-league',
        gameId: 'top_scorers',
        expectedLeague: 'premier-league',
        expectedReason: 'manifest_http_503',
        fetchImpl: async () => ({ ok: false, status: 503 }),
      },
      {
        label: 'ES chunk HTTP 404',
        lang: 'es',
        pathname: '/es/games/this_and_that.html',
        search: '?league=world-cup',
        gameId: 'this_and_that',
        expectedLeague: 'world-cup',
        expectedReason: 'chunk_http_404',
        fetchImpl: async (url) => {
          if (String(url).includes('/index.json')) {
            return {
              ok: true,
              json: async () => ({
                league: 'world-cup',
                name_en: 'World Cup',
                name_es: 'Mundial',
                hub_en: '/leagues/world-cup/',
                hub_es: '/es/ligas/mundial/',
                game_id: 'this_and_that',
                count: 1,
                chunk_size: 10,
                chunks: ['h0'],
              }),
            };
          }
          return { ok: false, status: 404 };
        },
      },
      {
        label: 'EN player_chain invalid pool payload',
        lang: 'en',
        pathname: '/games/player_chain.html',
        search: '?league=la-liga',
        gameId: 'player_chain',
        expectedLeague: 'la-liga',
        expectedReason: 'pool_invalid_pool_payload',
        fetchImpl: async (url) => {
          const clean = String(url).split('?')[0];
          if (clean.endsWith('/index.json')) {
            return {
              ok: true,
              json: async () => ({
                league: 'la-liga',
                name_en: 'La Liga',
                name_es: 'LaLiga',
                hub_en: '/leagues/la-liga/',
                hub_es: '/es/ligas/la-liga/',
                game_id: 'player_chain',
                count: 1,
                chunk_size: 10,
                chunks: ['h0'],
              }),
            };
          }
          if (clean.endsWith('/c0.json')) {
            return {
              ok: true,
              json: async () => ({
                puzzles: [
                  {
                    id: 'll-pc-1',
                    puzzle_num: 1,
                    data: { steps: [{ valid_players_pool: 'pool_bad' }] },
                  },
                ],
              }),
            };
          }
          return { ok: true, json: async () => ({ malformed: true }) };
        },
      },
      {
        label: 'ES manifest network error strips stack trace and PII',
        lang: 'es',
        pathname: '/es/games/top_scorers.html',
        search: '?league=world-cup',
        gameId: 'top_scorers',
        expectedLeague: 'world-cup',
        expectedReason: 'manifest_network_error',
        fetchImpl: async () => {
          const err = new TypeError(
            'Failed to fetch https://user:secret@example.com/alice@example.com?token=abc\n    at loadPack (https://playmaker.best/games/footy-league-mode.js:12:3)'
          );
          throw err;
        },
      },
    ];

    for (const tc of cases) {
      const tracked = [];
      const { sandbox, main } = createSandbox({
        pathname: tc.pathname,
        search: tc.search,
        lang: tc.lang,
        fetchImpl: tc.fetchImpl,
      });
      sandbox.FootyUI.trackEvent = (name, params) => {
        tracked.push({ name, params: params || {} });
      };

      await sandbox.FootyUI.bootGamePermalink(
        { gameId: tc.gameId, embeddedData: { daily: true }, embeddedPuzzleNum: 12 },
        () => {}
      );

      const banner = main.children.find((c) => c.id === 'fa-league-error-banner');
      assert.ok(banner, `${tc.label}: error banner must mount`);

      const errEvents = tracked.filter((e) => e.name === 'league_pack_load_error');
      assert.strictEqual(
        errEvents.length,
        1,
        `${tc.label}: must emit exactly 1 league_pack_load_error`
      );
      assert.strictEqual(errEvents[0].params.league_id, tc.expectedLeague);
      assert.strictEqual(errEvents[0].params.game_id, tc.gameId);
      assert.strictEqual(errEvents[0].params.reason, tc.expectedReason);
      assert.ok(
        !/[@\n\r]|https?:|secret|token|footy-league-mode/i.test(
          `${errEvents[0].params.reason} ${errEvents[0].params.extraDetails || ''}`
        ),
        `${tc.label}: reason/extraDetails must never contain PII or stack traces`
      );
    }
  }

  // 46. Error banner recovery controls (#fa-lm-retry-btn, #fa-lm-error-hub, #fa-lm-error-daily) emit beacon league_nav_click (EN, ES & PT)
  {
    for (const tc of [
      {
        lang: 'en',
        pathname: '/games/top_scorers.html',
        search: '?league=premier-league',
        gameId: 'top_scorers',
        expectedLeague: 'premier-league',
        expectedHubHref: '/leagues/premier-league/',
      },
      {
        lang: 'es',
        pathname: '/es/games/this_and_that.html',
        search: '?league=world-cup',
        gameId: 'this_and_that',
        expectedLeague: 'world-cup',
        expectedHubHref: '/es/ligas/mundial/',
      },
      {
        lang: 'pt',
        pathname: '/pt/games/top_scorers.html',
        search: '?league=world-cup',
        gameId: 'top_scorers',
        expectedLeague: 'world-cup',
        expectedHubHref: '/pt/ligas/copa-do-mundo/',
      },
      {
        lang: 'pt',
        pathname: '/pt/games/this_and_that.html',
        search: '?league=premier-league',
        gameId: 'this_and_that',
        expectedLeague: 'premier-league',
        expectedHubHref: '/pt/ligas/premier-league/',
      },
    ]) {
      const tracked = [];
      let attempt = 0;
      const { sandbox, main } = createSandbox({
        pathname: tc.pathname,
        search: tc.search,
        lang: tc.lang,
        fetchImpl: async () => {
          attempt += 1;
          return { ok: false, status: 503 };
        },
      });
      sandbox.FootyUI.trackEvent = (name, params) => {
        tracked.push({ name, params: params || {} });
      };

      const btnListeners = new Map();
      const origCreate = sandbox.document.createElement.bind(sandbox.document);
      sandbox.document.createElement = (tag) => {
        const el = origCreate(tag);
        el.querySelector = (sel) => {
          if (
            sel === '#fa-lm-retry-btn' ||
            sel === '#fa-lm-error-hub' ||
            sel === '#fa-lm-error-daily'
          ) {
            return {
              addEventListener(evt, fn) {
                if (evt === 'click') btnListeners.set(sel, fn);
              },
            };
          }
          return null;
        };
        return el;
      };

      let bootedDaily = null;
      await sandbox.FootyUI.bootGamePermalink(
        { gameId: tc.gameId, embeddedData: { dailyFallback: true }, embeddedPuzzleNum: 77 },
        (ctx) => {
          bootedDaily = ctx;
        }
      );

      const banner = main.children.find((c) => c.id === 'fa-league-error-banner');
      assert.ok(banner);
      assert.ok(
        banner.innerHTML.includes(
          `id="fa-lm-error-hub" class="fa-lm-err-btn" href="${tc.expectedHubHref}"`
        ),
        `${tc.lang}/${tc.expectedLeague}: #fa-lm-error-hub must point to ${tc.expectedHubHref}, got: ${banner.innerHTML}`
      );
      if (tc.lang === 'pt') {
        assert.ok(
          banner.innerHTML.includes('/pt/ligas/'),
          `${tc.lang}/${tc.expectedLeague}: #fa-lm-error-hub must point to a live /pt/ligas/ hub`
        );
      }
      assert.ok(btnListeners.has('#fa-lm-retry-btn'));
      assert.ok(btnListeners.has('#fa-lm-error-hub'));
      assert.ok(btnListeners.has('#fa-lm-error-daily'));

      // 1) Hub link click emits league_nav_click with method: 'error_hub' and useBeacon: true
      tracked.length = 0;
      btnListeners.get('#fa-lm-error-hub')();
      const hubEv = tracked.find((e) => e.name === 'league_nav_click');
      assert.ok(hubEv, `${tc.lang}: #fa-lm-error-hub must emit league_nav_click`);
      assert.strictEqual(hubEv.params.league_id, tc.expectedLeague);
      assert.strictEqual(hubEv.params.method, 'error_hub');
      assert.strictEqual(hubEv.params.to_game, 'leagues');
      assert.strictEqual(hubEv.params.useBeacon, true);

      // 2) Retry button click emits league_nav_click with method: 'error_retry' and useBeacon: true
      tracked.length = 0;
      const beforeAttempts = attempt;
      btnListeners.get('#fa-lm-retry-btn')();
      await new Promise((r) => setImmediate(r));
      const retryEv = tracked.find((e) => e.name === 'league_nav_click');
      assert.ok(retryEv, `${tc.lang}: #fa-lm-retry-btn must emit league_nav_click`);
      assert.strictEqual(retryEv.params.league_id, tc.expectedLeague);
      assert.strictEqual(retryEv.params.method, 'error_retry');
      assert.strictEqual(retryEv.params.useBeacon, true);
      assert.ok(attempt > beforeAttempts, `${tc.lang}: Retry must re-attempt pack fetch`);

      // 3) Daily fallback button emits league_nav_click (error_daily_fallback) before fallbackToDaily page_view
      tracked.length = 0;
      btnListeners.get('#fa-lm-error-daily')();
      assert.deepStrictEqual(
        tracked.map((e) => e.name),
        ['league_nav_click', 'page_view'],
        `${tc.lang}: #fa-lm-error-daily must emit league_nav_click before fallbackToDaily page_view`
      );
      assert.strictEqual(tracked[0].params.league_id, tc.expectedLeague);
      assert.strictEqual(tracked[0].params.method, 'error_daily_fallback');
      assert.strictEqual(tracked[0].params.to_game, tc.gameId);
      assert.strictEqual(tracked[0].params.useBeacon, true);
      assert.strictEqual(tracked[1].params.league_id, '');
      assert.ok(bootedDaily && bootedDaily.gameData && bootedDaily.gameData.dailyFallback === true);
    }
  }

  // 50. Signal-gated silent lazy boot for League Mode and fallbackToDaily
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_transfers',
      puzzles: [{ id: 'pl_tt_1', puzzle_num: 1, data: { test: true } }],
    };

    const runGatedCase = async ({
      search = '?league=premier-league&p=1',
      hash = '',
      sessionKeys = {},
      fallback = false,
      hasHtpModal = false,
      htpSeen = true,
    }) => {
      const { sandbox, store } = createSandbox({
        pathname: '/games/top_transfers.html',
        search,
        hash,
        fetchImpl: fallback ? undefined : makeChunkedPackResponder(mockPack),
      });
      if (fallback) sandbox.fetch = undefined;
      if (htpSeen) store.footy_v2_top_transfers_htp_seen = '1';

      const ssStore = { ...sessionKeys };
      sandbox.sessionStorage = {
        get length() {
          return Object.keys(ssStore).length;
        },
        key: (i) => Object.keys(ssStore)[i] ?? null,
        getItem: (k) => (Object.prototype.hasOwnProperty.call(ssStore, k) ? ssStore[k] : null),
        setItem: (k, v) => {
          ssStore[k] = String(v);
        },
        removeItem: (k) => {
          delete ssStore[k];
        },
      };

      if (hasHtpModal) {
        const modal = makeElement('div');
        modal.id = 'how-to-play-modal';
        modal.dataset = {};
        sandbox.document.body.appendChild(modal);
      }

      const calls = [];
      const origAutoChallenge = sandbox.FootyUI.autoInitChallenge;
      const origAutoHtp = sandbox.FootyUI.autoInitHowToPlay;
      sandbox.FootyUI.autoInitChallenge = () => {
        calls.push('autoInitChallenge');
        return origAutoChallenge();
      };
      sandbox.FootyUI.autoInitHowToPlay = () => {
        calls.push('autoInitHowToPlay');
        return origAutoHtp();
      };
      sandbox.FootyUI.initChallenge = () => calls.push('initChallenge');
      sandbox.FootyUI.initOpenChallenge = () => calls.push('initOpenChallenge');
      sandbox.FootyUI.initHowToPlay = () => calls.push('initHowToPlay');

      await sandbox.FootyUI.bootGamePermalink(
        { gameId: 'top_transfers', embeddedData: { daily: true }, embeddedPuzzleNum: 10 },
        () => {}
      );
      return calls;
    };

    // 50a. Ordinary League Mode boot with no challenge signal skips challenge init and seen HTP
    const plainLeague = await runGatedCase({ hasHtpModal: true, htpSeen: true });
    assert.strictEqual(
      plainLeague.includes('autoInitChallenge'),
      false,
      'Ordinary League Mode boot must not invoke autoInitChallenge without a challenge signal'
    );
    assert.strictEqual(
      plainLeague.includes('initChallenge'),
      false,
      'Ordinary League Mode boot must not invoke initChallenge without a challenge signal'
    );
    assert.strictEqual(
      plainLeague.includes('initOpenChallenge'),
      false,
      'Ordinary League Mode boot must not invoke initOpenChallenge without a challenge signal'
    );
    assert.strictEqual(
      plainLeague.includes('initHowToPlay'),
      false,
      'Ordinary League Mode boot must not invoke initHowToPlay when HTP is already seen'
    );

    // 50b. Ordinary fallbackToDaily with no challenge signal skips challenge init
    const plainFallback = await runGatedCase({ fallback: true, hasHtpModal: true, htpSeen: true });
    assert.strictEqual(
      plainFallback.includes('autoInitChallenge'),
      false,
      'fallbackToDaily must not invoke autoInitChallenge without a challenge signal'
    );
    assert.strictEqual(
      plainFallback.includes('initChallenge'),
      false,
      'fallbackToDaily must not invoke initChallenge without a challenge signal'
    );

    // 50c. Active challenge signals (?c=, ?oc=, #oc=, #c=, ?mode=open-challenge, sessionStorage) trigger silent autoInitChallenge
    const signalCases = [
      { label: '?c=', search: '?league=premier-league&p=1&c=abc123' },
      { label: '?oc=', search: '?league=premier-league&p=1&oc=oc_ab12cd34' },
      { label: '#oc=', search: '?league=premier-league&p=1', hash: '#oc=oc_ab12cd34' },
      { label: '#c=', search: '?league=premier-league&p=1', hash: '#c=abc123' },
      { label: '?mode=open-challenge', search: '?league=premier-league&p=1&mode=open-challenge' },
      {
        label: 'sessionStorage fa_challenge_*',
        search: '?league=premier-league&p=1',
        sessionKeys: { fa_challenge_top_transfers_league_premier_league_1: '{}' },
      },
      {
        label: 'sessionStorage fa_oc_scope_*',
        search: '?league=premier-league&p=1',
        sessionKeys: { fa_oc_scope_top_transfers_league_premier_league_1: '{}' },
      },
    ];

    for (const sc of signalCases) {
      for (const fallback of [false, true]) {
        const calls = await runGatedCase({ ...sc, fallback });
        assert.strictEqual(
          calls.includes('autoInitChallenge'),
          true,
          `${fallback ? 'fallbackToDaily' : 'League boot'} must invoke autoInitChallenge for ${sc.label}`
        );
        assert.strictEqual(
          calls.includes('initChallenge'),
          true,
          `${fallback ? 'fallbackToDaily' : 'League boot'} must run initChallenge for ${sc.label}`
        );
        assert.strictEqual(
          calls.includes('initOpenChallenge'),
          true,
          `${fallback ? 'fallbackToDaily' : 'League boot'} must run initOpenChallenge for ${sc.label}`
        );
      }
    }

    // 50d. Unseen HTP with modal present calls autoInitHowToPlay (header cue only) without auto-invoking initHowToPlay
    const firstVisitCalls = await runGatedCase({ hasHtpModal: true, htpSeen: false });
    assert.strictEqual(
      firstVisitCalls.includes('autoInitHowToPlay'),
      true,
      'First-visit League Mode boot must invoke autoInitHowToPlay to sync header cue'
    );
    assert.strictEqual(
      firstVisitCalls.includes('initHowToPlay'),
      false,
      'First-visit League Mode boot must NOT auto-invoke initHowToPlay (on-demand only)'
    );
    const ocFirstVisitCalls = await runGatedCase({
      search: '?league=premier-league&p=1&oc=oc_ab12cd34',
      hasHtpModal: true,
      htpSeen: false,
    });
    assert.strictEqual(
      ocFirstVisitCalls.includes('initHowToPlay'),
      false,
      'League Mode boot with ?oc= must suppress automatic How to Play'
    );
  }

  // 51. FootyLeagueMode.isReplayMode(gameId) reflects active replay state and gameId scoping
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'anyone_but',
      puzzles: [{ puzzle_num: 1, data: { tables: [] } }],
    };

    // 51a. Daily page (no league mode) -> false
    const dailyEnv = createSandbox({
      pathname: '/games/anyone_but.html',
      search: '',
    });
    assert.strictEqual(dailyEnv.sandbox.FootyLeagueMode.isReplayMode('anyone_but'), false);
    assert.strictEqual(dailyEnv.sandbox.FootyLeagueMode.isReplayMode(), false);

    // 51b. Non-replay league boot -> false
    const normalEnv = createSandbox({
      pathname: '/games/anyone_but.html',
      search: '?league=premier-league&p=1',
      fetchImpl: makeChunkedPackResponder(mockPack),
    });
    await normalEnv.sandbox.FootyUI.bootGamePermalink(
      { gameId: 'anyone_but', embeddedData: { tables: [] }, embeddedPuzzleNum: 1 },
      () => {}
    );
    assert.strictEqual(normalEnv.sandbox.FootyLeagueMode.isReplayMode('anyone_but'), false);
    assert.strictEqual(normalEnv.sandbox.FootyLeagueMode.isReplayMode(), false);

    // 51c. Replay league boot -> true for matching or omitted gameId, false for other games
    const replayEnv = createSandbox({
      pathname: '/games/anyone_but.html',
      search: '?league=premier-league&p=1&replay=1',
      fetchImpl: makeChunkedPackResponder(mockPack),
    });
    await replayEnv.sandbox.FootyUI.bootGamePermalink(
      { gameId: 'anyone_but', embeddedData: { tables: [] }, embeddedPuzzleNum: 1 },
      () => {}
    );
    assert.strictEqual(replayEnv.sandbox.FootyLeagueMode.isReplayMode('anyone_but'), true);
    assert.strictEqual(replayEnv.sandbox.FootyLeagueMode.isReplayMode(), true);
    assert.strictEqual(replayEnv.sandbox.FootyLeagueMode.isReplayMode('passport_fc'), false);
  }

  // 52. Replay sessions in all five engines with supplemental storage writes preserve
  //     pre-existing localStorage snapshots/progress keys byte-for-byte, while non-replay
  //     completion still persists (or cleans up) those keys normally.
  {
    const ENGINE_KIT_CODE = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-engine-kit.js'),
      'utf8'
    );
    const I18N_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');

    const loadEmbeddedFixture = (gameId) => {
      const html = fs.readFileSync(path.join(ROOT, 'games', `${gameId}.html`), 'utf8');
      const m = html.match(/const\s+(DAILY_[A-Z_]+|TEAMMATES_DATA)\s*=\s*(\{[\s\S]*?\});/);
      assert.ok(m, `Expected embedded puzzle JSON in games/${gameId}.html`);
      return { varName: m[1], data: JSON.parse(m[2]) };
    };

    const makeLazyEl = (tag, id = '') => {
      const el = makeElement(tag);
      el.id = id;
      el.value = '';
      el.disabled = false;
      el.dataset = {};
      el.style = { setProperty() {}, removeProperty() {} };
      el.classList.toggle = (c, force) => {
        if (force === undefined) {
          if (el.classList.contains(c)) {
            el.classList.remove(c);
            return false;
          }
          el.classList.add(c);
          return true;
        }
        if (force) el.classList.add(c);
        else el.classList.remove(c);
        return Boolean(force);
      };
      el.focus = () => {};
      el.blur = () => {};
      el.scrollIntoView = () => {};
      el.closest = () => null;
      el.contains = (other) => other === el;
      el.hasAttribute = (k) => el.getAttribute(k) !== null;
      el.getBoundingClientRect = () => ({
        top: 0,
        left: 0,
        bottom: 0,
        right: 0,
        width: 0,
        height: 0,
      });
      el.remove = () => {
        if (el.parentNode) el.parentNode.removeChild(el);
      };
      return el;
    };

    const fiveEngines = [
      {
        gameId: 'anyone_but',
        search: '?league=premier-league&p=1',
        seededSupplemental: {
          'footy_v2_anyone_but_league_premier-league_completed_1': JSON.stringify({
            puzzleNum: 1,
            won: true,
            outcome: 'win',
            guessedPlayers: ['Original Player'],
          }),
        },
        expectedNonReplayKeys: ['footy_v2_anyone_but_league_premier-league_completed_1'],
        expectRemovedInNonReplay: [],
      },
      {
        gameId: 'passport_fc',
        search: '?league=premier-league&p=1',
        seededSupplemental: {
          'passport_fc_league_premier-league_steps_1': JSON.stringify([
            { step: 1, player: 'Original Passport Player', solved: true },
          ]),
        },
        expectedNonReplayKeys: ['passport_fc_league_premier-league_steps_1'],
        expectRemovedInNonReplay: [],
      },
      {
        gameId: 'player_chain',
        search: '?league=premier-league&p=1',
        seededSupplemental: {
          'player_chain_league_premier-league_steps_1': JSON.stringify([
            { step: 1, player: 'Original Chain Player', solved: true },
          ]),
          'player_chain_league_premier-league_guessed_1': JSON.stringify(['Original Chain Player']),
        },
        expectedNonReplayKeys: [
          'player_chain_league_premier-league_steps_1',
          'player_chain_league_premier-league_guessed_1',
        ],
        expectRemovedInNonReplay: [],
      },
      {
        gameId: 'this_and_that',
        search: '?league=premier-league&p=1',
        seededSupplemental: {
          'footy_v2_this_and_that_league_premier-league_completed_1': JSON.stringify({
            score: 5,
            won: true,
            outcome: 'win',
            guessed: ['Original Dual Player'],
          }),
        },
        expectedNonReplayKeys: ['footy_v2_this_and_that_league_premier-league_completed_1'],
        expectRemovedInNonReplay: [],
      },
      {
        gameId: 'linem_up',
        search: '?league=premier-league&p=1',
        seededSupplemental: {
          'footy_v2_linem_up_league_premier-league_progress_1': JSON.stringify({
            solved: [0, 1],
            preserved: true,
          }),
        },
        expectedNonReplayKeys: [],
        expectRemovedInNonReplay: ['footy_v2_linem_up_league_premier-league_progress_1'],
      },
    ];

    const runEngineSession = async (spec, { replay }) => {
      const fixture = loadEmbeddedFixture(spec.gameId);
      const packEntry =
        spec.gameId === 'linem_up'
          ? { puzzle_num: 1, match_id: 'match-1', data: fixture.data }
          : { puzzle_num: 1, data: fixture.data };
      const mockPack = {
        league: 'premier-league',
        name_en: 'Premier League',
        name_es: 'Premier League',
        hub_en: '/leagues/premier-league/',
        hub_es: '/es/ligas/premier-league/',
        game_id: spec.gameId,
        puzzles: [packEntry],
      };

      const store = {};
      if (replay) {
        store[`footy_v2_${spec.gameId}_league_premier-league`] = JSON.stringify({
          played: 1,
          won: 1,
          streak: 1,
          bestStreak: 1,
          history: {
            1: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-12-20' },
          },
        });
        Object.assign(store, spec.seededSupplemental);
      } else if (spec.expectRemovedInNonReplay.length > 0) {
        Object.assign(store, spec.seededSupplemental);
      }
      const beforeSnapshot = JSON.stringify(store);

      const localStorage = {
        getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => {
          store[k] = String(v);
        },
        removeItem: (k) => {
          delete store[k];
        },
      };

      const head = makeLazyEl('head');
      const main = makeLazyEl('main');
      const body = makeLazyEl('body');
      body.appendChild(main);
      const cache = new Map();
      const dynamicOnlyIds = new Set([
        'fa-league-mode-bar',
        'fa-league-error-banner',
        'fa-modal-league-replay-link',
        'how-to-play-modal',
      ]);
      const doc = {
        readyState: 'complete',
        documentElement: { lang: 'en', style: { setProperty() {} } },
        head,
        body,
        scripts: [],
        addEventListener() {},
        querySelector(sel) {
          if (sel === 'main') return main;
          return null;
        },
        querySelectorAll() {
          return [];
        },
        getElementById(id) {
          if (dynamicOnlyIds.has(id)) return null;
          if (!cache.has(id)) {
            cache.set(id, makeLazyEl(id.includes('input') ? 'input' : 'div', id));
          }
          return cache.get(id);
        },
        createElement(tag) {
          return makeLazyEl(tag);
        },
        createTextNode(text) {
          return { nodeType: 3, textContent: String(text || '') };
        },
      };

      const search = replay ? `${spec.search}&replay=1` : spec.search;
      const sessionStore = {};
      const sessionStorage = {
        getItem: (k) =>
          Object.prototype.hasOwnProperty.call(sessionStore, k) ? sessionStore[k] : null,
        setItem: (k, v) => {
          sessionStore[k] = String(v);
        },
        removeItem: (k) => {
          delete sessionStore[k];
        },
      };
      const sandbox = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout: () => 0,
        clearTimeout() {},
        requestAnimationFrame: (fn) => fn(),
        URL,
        URLSearchParams,
        encodeURIComponent,
        decodeURIComponent,
        document: doc,
        localStorage,
        sessionStorage,
        navigator: { language: 'en-US', userAgent: 'node-test' },
        location: {
          pathname: `/games/${spec.gameId}.html`,
          search,
          hash: '',
          origin: 'https://playmaker.best',
          href: `https://playmaker.best/games/${spec.gameId}.html${search}`,
        },
        history: {
          replaceState() {},
        },
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        addEventListener() {},
        fetch: makeChunkedPackResponder(mockPack),
        [fixture.varName]: fixture.data,
        ALL_PLAYERS: [],
        ALL_CLUBS: [],
        ANSWER_CLUBS: [],
        PUZZLE_NUMBER: 1,
        PUZZLE_ID: `${spec.gameId}_1`,
        PUZZLE_DATE: '2026-12-24',
        IS_BACK_IN_TIME: false,
        MAX_BACK_DAYS: 7,
        DAY_OFFSET: 0,
      };
      sandbox.window = sandbox;
      sandbox.self = sandbox;
      sandbox.globalThis = sandbox;

      vm.createContext(sandbox);
      vm.runInContext(I18N_CODE, sandbox);
      vm.runInContext(STORAGE_CODE, sandbox);
      vm.runInContext(ENGINE_KIT_CODE, sandbox);
      vm.runInContext(PERMALINK_CODE, sandbox);
      vm.runInContext(LEAGUE_MODE_CODE, sandbox);

      // Capture the engine's give-up confirmation callback so we can deterministically complete the game
      let capturedGiveUpConfirm = null;
      const origBindGiveUp = sandbox.FootyEngineKit.bindGiveUpButton;
      sandbox.FootyEngineKit.bindGiveUpButton = (opts) => {
        if (opts && typeof opts.onConfirm === 'function') {
          capturedGiveUpConfirm = opts.onConfirm;
        }
        return origBindGiveUp(opts);
      };

      const engineCode = fs.readFileSync(
        path.join(ROOT, 'src', 'engines', `${spec.gameId}.js`),
        'utf8'
      );
      vm.runInContext(engineCode, sandbox, { filename: `src/engines/${spec.gameId}.js` });

      // Wait for async league pack fetch & engine boot
      for (let i = 0; i < 15 && !capturedGiveUpConfirm; i++) {
        await new Promise((r) => setImmediate(r));
      }
      assert.strictEqual(
        typeof capturedGiveUpConfirm,
        'function',
        `${spec.gameId} (${replay ? 'replay' : 'normal'}) must register give-up handler on boot`
      );
      assert.strictEqual(
        sandbox.FootyLeagueMode.isReplayMode(spec.gameId),
        replay,
        `${spec.gameId} isReplayMode must be ${replay}`
      );

      // Complete the puzzle via the engine's real give-up -> endGame() path
      capturedGiveUpConfirm();

      return { store, beforeSnapshot };
    };

    for (const spec of fiveEngines) {
      // Replay mode: every pre-existing localStorage key must remain byte-for-byte identical
      const replayRes = await runEngineSession(spec, { replay: true });
      assert.strictEqual(
        JSON.stringify(replayRes.store),
        replayRes.beforeSnapshot,
        `${spec.gameId}: completing a ?replay=1 league session must leave all localStorage keys byte-for-byte identical`
      );

      // Non-replay mode: supplemental keys must still be persisted (or cleaned up for linem_up)
      const normalRes = await runEngineSession(spec, { replay: false });
      for (const key of spec.expectedNonReplayKeys) {
        assert.ok(
          Object.prototype.hasOwnProperty.call(normalRes.store, key),
          `${spec.gameId}: non-replay completion must persist ${key}`
        );
      }
      for (const key of spec.expectRemovedInNonReplay) {
        assert.strictEqual(
          Object.prototype.hasOwnProperty.call(normalRes.store, key),
          false,
          `${spec.gameId}: non-replay completion must remove legacy key ${key}`
        );
      }
    }
  }

  // Namespaced League Mode puzzleId isolation (league:<slug>:<rawId>) vs bare Daily puzzleId
  {
    const runNamespaceBoot = async ({ gameId, league, entry }) => {
      const pack = {
        league,
        name_en: league,
        name_es: league,
        hub_en: `/leagues/${league}/`,
        hub_es: `/es/leagues/${league}/`,
        game_id: gameId,
        puzzles: [entry],
      };
      const { sandbox } = createSandbox({
        pathname: `/games/${gameId}.html`,
        search: `?league=${league}`,
        fetchImpl: makeChunkedPackResponder(pack),
      });
      const tracked = [];
      sandbox.FootyUI.trackEvent = (name, params) => tracked.push({ name, params });

      let receivedStartOpts = null;
      await sandbox.FootyUI.bootGamePermalink(
        {
          gameId,
          embeddedData: { daily: true },
          embeddedPuzzleNum: 63,
          embeddedPuzzleId: 63,
        },
        (opts) => {
          receivedStartOpts = opts;
        }
      );

      return {
        active: sandbox.FootyLeagueMode.active,
        windowPuzzleId: sandbox.PUZZLE_ID,
        receivedStartOpts,
        pageViews: tracked.filter((e) => e.name === 'page_view'),
      };
    };

    // 1. Cross-league passport_fc collision: same raw entry.id across two leagues gets distinct namespaced IDs
    const clBoot = await runNamespaceBoot({
      gameId: 'passport_fc',
      league: 'champions-league',
      entry: { id: 'real-madrid-17', puzzle_num: 17, data: { club: 'Real Madrid', steps: [] } },
    });
    const llBoot = await runNamespaceBoot({
      gameId: 'passport_fc',
      league: 'la-liga',
      entry: { id: 'real-madrid-17', puzzle_num: 17, data: { club: 'Real Madrid', steps: [] } },
    });
    assert.strictEqual(clBoot.active.puzzleId, 'league:champions-league:real-madrid-17');
    assert.strictEqual(clBoot.windowPuzzleId, 'league:champions-league:real-madrid-17');
    assert.strictEqual(clBoot.receivedStartOpts.puzzleId, 'league:champions-league:real-madrid-17');
    assert.strictEqual(
      clBoot.pageViews[0].params.puzzleId,
      'league:champions-league:real-madrid-17'
    );
    assert.strictEqual(llBoot.active.puzzleId, 'league:la-liga:real-madrid-17');
    assert.strictEqual(llBoot.windowPuzzleId, 'league:la-liga:real-madrid-17');
    assert.strictEqual(llBoot.receivedStartOpts.puzzleId, 'league:la-liga:real-madrid-17');
    assert.notStrictEqual(clBoot.active.puzzleId, llBoot.active.puzzleId);

    // 2. Fallback to puzzleNum when entry.id is absent, preserving puzzleNum and storageGameId
    const bundesligaBoot = await runNamespaceBoot({
      gameId: 'anyone_but',
      league: 'bundesliga',
      entry: { puzzle_num: 63, data: { excluded_player: 'Michael Ballack', tables: [] } },
    });
    assert.strictEqual(bundesligaBoot.active.puzzleId, 'league:bundesliga:63');
    assert.strictEqual(bundesligaBoot.windowPuzzleId, 'league:bundesliga:63');
    assert.strictEqual(bundesligaBoot.receivedStartOpts.puzzleId, 'league:bundesliga:63');
    assert.strictEqual(bundesligaBoot.pageViews[0].params.puzzleId, 'league:bundesliga:63');
    assert.strictEqual(bundesligaBoot.active.puzzleNum, 63);
    assert.strictEqual(bundesligaBoot.active.storageGameId, 'anyone_but_league_bundesliga');

    // 3. Daily boot keeps bare puzzleId unchanged
    const { sandbox: dailySandbox } = createSandbox({
      pathname: '/games/anyone_but.html',
      search: '',
    });
    let dailyStartOpts = null;
    await dailySandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'anyone_but',
        embeddedData: { excluded_player: 'Daily Player', tables: [] },
        embeddedPuzzleNum: 63,
        embeddedPuzzleId: 63,
      },
      (opts) => {
        dailyStartOpts = opts;
      }
    );
    assert.strictEqual(dailyStartOpts.puzzleId, 63);
  }

  // 22. League pack rematch URL (?league=premier-league&oc_rematch=1) suppresses How-To-Play and boots Open Challenge after load
  {
    const mockPack = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_transfers',
      count: 1,
      puzzles: [
        {
          id: 'pl-1',
          puzzle_num: 1,
          data: { club: 'Arsenal', transfers: [] },
        },
      ],
    };
    const responder = makeChunkedPackResponder(mockPack);
    const { sandbox } = createSandbox({
      pathname: '/games/top_transfers.html',
      search: '?league=premier-league&oc_rematch=1&oc_parent=oc_round1',
      lang: 'en',
      fetchImpl: async (url) => responder(url),
    });
    let initOpenChallengeCalls = 0;
    let initHowToPlayCalls = 0;
    sandbox.FootyUI.initOpenChallenge = () => {
      initOpenChallengeCalls += 1;
    };
    sandbox.FootyUI.initHowToPlay = () => {
      initHowToPlayCalls += 1;
    };
    sandbox.FootyUI.shouldAutoOpenHowToPlay = () => true;
    sandbox.FootyUI.resolveOnboardingGameId = () => 'top_transfers';
    const origGetById = sandbox.document.getElementById;
    sandbox.document.getElementById = (id) =>
      id === 'how-to-play-modal' ? { id, dataset: {} } : origGetById(id);

    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'top_transfers',
        embeddedData: { club: 'Daily Club', transfers: [] },
        embeddedPuzzleNum: 1,
      },
      () => {}
    );
    assert.strictEqual(
      initOpenChallengeCalls,
      1,
      '?league=premier-league&oc_rematch=1 must initialize Open Challenge after league load'
    );
    assert.strictEqual(
      initHowToPlayCalls,
      0,
      '?league=premier-league&oc_rematch=1 must suppress How-To-Play modal'
    );
  }

  // Test: Spanish ?league=mundial resolves to world-cup and renders accented REPETICIÓN replay badge
  {
    const wcPack = {
      league: 'world-cup',
      name_en: 'World Cup',
      name_es: 'Mundial',
      hub_en: '/leagues/world-cup/',
      hub_es: '/es/ligas/mundial/',
      game_id: 'top_scorers',
      puzzles: [
        {
          id: 'fifa-world-cup-2022',
          puzzle_num: 1,
          data: {
            name: 'FIFA World Cup 2022',
            scorers: [{ player_name: 'Kylian Mbappé', goals: 8 }],
          },
        },
        {
          id: 'fifa-world-cup-2018',
          puzzle_num: 2,
          data: { name: 'FIFA World Cup 2018', scorers: [{ player_name: 'Harry Kane', goals: 6 }] },
        },
      ],
    };

    const { sandbox, main } = createSandbox({
      pathname: '/es/games/top_scorers.html',
      search: '?league=mundial&replay=1',
      lang: 'es',
      fetchImpl: makeChunkedPackResponder(wcPack),
    });

    // hasPendingLeagueParam must also accept ?league=mundial so footy-league-mode.min.js is lazy-loaded
    assert.strictEqual(
      sandbox.FootyUI.hasPendingLeagueParam(
        '?league=mundial&replay=1',
        '/es/games/top_scorers.html',
        'top_scorers'
      ),
      true,
      'hasPendingLeagueParam should return true for ?league=mundial on top_scorers'
    );
    assert.strictEqual(
      sandbox.FootyUI.hasPendingLeagueParam(
        '?league=mundial',
        '/es/games/club_connect.html',
        'club_connect'
      ),
      false,
      'hasPendingLeagueParam must return false for ?league=mundial on club_connect'
    );

    // parseLeagueParams normalizes ?league=mundial -> world-cup for allowed modes
    const parsedAllowed = sandbox.FootyLeagueMode.parseLeagueParams(
      '?league=mundial&replay=1',
      '/es/games/top_scorers.html',
      'top_scorers'
    );
    assert.ok(parsedAllowed, 'parseLeagueParams should resolve ?league=mundial for top_scorers');
    assert.strictEqual(parsedAllowed.league, 'world-cup');
    assert.strictEqual(parsedAllowed.replay, true);

    // parseLeagueParams still rejects disallowed game modes on mundial (club_connect is excluded for world-cup)
    const parsedDisallowed = sandbox.FootyLeagueMode.parseLeagueParams(
      '?league=mundial',
      '/es/games/club_connect.html',
      'club_connect'
    );
    assert.strictEqual(
      parsedDisallowed,
      null,
      'parseLeagueParams must still return null for club_connect on mundial'
    );

    // parseLeagueParams still returns null for unsupported league slugs
    const parsedUnknown = sandbox.FootyLeagueMode.parseLeagueParams(
      '?league=copa-inventada',
      '/es/games/top_scorers.html',
      'top_scorers'
    );
    assert.strictEqual(parsedUnknown, null, 'parseLeagueParams must return null for unknown slugs');

    // Booting with ?league=mundial&replay=1 in Spanish renders the League Mode bar with REPETICIÓN
    let startedOpts = null;
    await sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'top_scorers',
        embeddedData: { name: 'Daily Fallback', scorers: [] },
        embeddedPuzzleNum: 99,
        embeddedPuzzleId: 99,
      },
      (opts) => {
        startedOpts = opts;
      }
    );

    assert.ok(sandbox.FootyLeagueMode.active, 'League mode should activate for ?league=mundial');
    assert.strictEqual(sandbox.FootyLeagueMode.active.slug, 'world-cup');
    assert.strictEqual(sandbox.FootyLeagueMode.active.isReplay, true);
    assert.strictEqual(startedOpts.gameData.name, 'FIFA World Cup 2022');

    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar, 'League mode top bar should be rendered for ?league=mundial');
    assert.strictEqual(bar.getAttribute('data-league'), 'world-cup');
    assert.ok(
      bar.innerHTML.includes('>REPETICIÓN<'),
      `Expected accented REPETICIÓN badge in Spanish replay bar, got: ${bar.innerHTML}`
    );
    assert.ok(
      !bar.innerHTML.includes('>REPETICION<'),
      'Spanish replay bar must not render unaccented REPETICION'
    );
  }

  // N+1. buildPuzzleHref preserves mode=pass-and-play across static, query-param, linem_up,
  // replay, getPackProgress, and League Mode bar callers while omitting it in Solo mode
  {
    const matchManifest = { match_ids: ['m-101', 'm-202', 'm-303'] };
    const matchPuzzles = [{ match_id: 'm-101' }, { match_id: 'm-202' }, { match_id: 'm-303' }];

    // A. Query-parameter route with mode=pass-and-play
    const pnpQueryEnv = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league&p=2&mode=pass-and-play',
    });
    const buildPnpQuery = pnpQueryEnv.sandbox.FootyLeagueMode.buildPuzzleHref;
    assert.strictEqual(
      buildPnpQuery('top_scorers', 'premier-league', 1, null, false),
      'top_scorers.html?league=premier-league&p=2&mode=pass-and-play'
    );
    assert.strictEqual(
      buildPnpQuery('top_scorers', 'premier-league', 1, null, true),
      'top_scorers.html?league=premier-league&p=2&replay=1&mode=pass-and-play'
    );
    assert.strictEqual(
      buildPnpQuery('linem_up', 'premier-league', 1, matchManifest, false),
      'linem_up.html?league=premier-league&match=m-202&mode=pass-and-play'
    );
    assert.strictEqual(
      buildPnpQuery('linem_up', 'premier-league', 1, matchPuzzles, true),
      'linem_up.html?league=premier-league&match=m-202&replay=1&mode=pass-and-play'
    );

    // B. Static canonical league route with mode=pass-and-play
    const pnpStaticEnv = createSandbox({
      pathname: '/leagues/premier-league/top-scorers/index.html',
      search: '?mode=pass-and-play',
    });
    pnpStaticEnv.sandbox.document.body.setAttribute('data-league-slug', 'premier-league');
    const buildPnpStatic = pnpStaticEnv.sandbox.FootyLeagueMode.buildPuzzleHref;
    assert.strictEqual(
      buildPnpStatic('top_scorers', 'premier-league', 1, null, false),
      '?p=2&mode=pass-and-play'
    );
    assert.strictEqual(
      buildPnpStatic('top_scorers', 'premier-league', 1, null, true),
      '?p=2&replay=1&mode=pass-and-play'
    );
    assert.strictEqual(
      buildPnpStatic('linem_up', 'premier-league', 1, matchManifest, false),
      '?match=m-202&mode=pass-and-play'
    );
    assert.strictEqual(
      buildPnpStatic('linem_up', 'premier-league', 1, matchPuzzles, true),
      '?match=m-202&replay=1&mode=pass-and-play'
    );

    // C. Solo mode (no mode=pass-and-play) must keep URLs unchanged
    const soloQueryEnv = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league&p=1',
    });
    const buildSoloQuery = soloQueryEnv.sandbox.FootyLeagueMode.buildPuzzleHref;
    assert.strictEqual(
      buildSoloQuery('top_scorers', 'premier-league', 1, null, false),
      'top_scorers.html?league=premier-league&p=2'
    );
    assert.strictEqual(
      buildSoloQuery('top_scorers', 'premier-league', 1, null, true),
      'top_scorers.html?league=premier-league&p=2&replay=1'
    );
    assert.strictEqual(
      buildSoloQuery('linem_up', 'premier-league', 1, matchManifest, false),
      'linem_up.html?league=premier-league&match=m-202'
    );

    // D. Missing window.location must not throw and omits mode=pass-and-play
    const noLocEnv = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league&mode=pass-and-play',
    });
    noLocEnv.sandbox.location = undefined;
    assert.strictEqual(
      noLocEnv.sandbox.FootyLeagueMode.buildPuzzleHref(
        'top_scorers',
        'premier-league',
        1,
        null,
        false
      ),
      'top_scorers.html?league=premier-league&p=2'
    );

    // E. Full boot caller verification: League Mode bar (#fa-lm-prev / #fa-lm-next),
    // activeState prevHref/nextHref, and getPackProgress().nextHref preserve mode=pass-and-play once
    const pack3 = {
      league: 'premier-league',
      name_en: 'Premier League',
      name_es: 'Premier League',
      hub_en: '/leagues/premier-league/',
      hub_es: '/es/ligas/premier-league/',
      game_id: 'top_scorers',
      puzzles: [
        { puzzle_num: 1, data: { name: 'PL 1', scorers: [{ player_name: 'A', goals: 20 }] } },
        { puzzle_num: 2, data: { name: 'PL 2', scorers: [{ player_name: 'B', goals: 22 }] } },
        { puzzle_num: 3, data: { name: 'PL 3', scorers: [{ player_name: 'C', goals: 24 }] } },
      ],
    };
    const bootEnv = createSandbox({
      pathname: '/games/top_scorers.html',
      search: '?league=premier-league&p=2&mode=pass-and-play',
      fetchImpl: makeChunkedPackResponder(pack3),
    });
    await bootEnv.sandbox.FootyUI.bootGamePermalink(
      {
        gameId: 'top_scorers',
        embeddedData: { name: 'Daily Fallback', scorers: [] },
        embeddedPuzzleNum: 99,
        embeddedPuzzleId: 99,
      },
      () => {}
    );
    const active = bootEnv.sandbox.FootyLeagueMode.active;
    assert.ok(active, 'League mode should be active for p=2&mode=pass-and-play');
    assert.strictEqual(
      active.prevHref,
      'top_scorers.html?league=premier-league&p=1&mode=pass-and-play'
    );
    assert.strictEqual(
      active.nextHref,
      'top_scorers.html?league=premier-league&p=3&mode=pass-and-play'
    );
    const progress = bootEnv.sandbox.FootyLeagueMode.getPackProgress('top_scorers');
    assert.strictEqual(
      progress.nextHref,
      'top_scorers.html?league=premier-league&p=3&mode=pass-and-play'
    );
    const bar = bootEnv.main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar, 'League mode bar should render');
    assert.ok(
      bar.innerHTML.includes(
        'href="top_scorers.html?league=premier-league&amp;p=1&amp;mode=pass-and-play"'
      ),
      `Expected #fa-lm-prev to preserve mode=pass-and-play, got: ${bar.innerHTML}`
    );
    assert.ok(
      bar.innerHTML.includes(
        'href="top_scorers.html?league=premier-league&amp;p=3&amp;mode=pass-and-play"'
      ),
      `Expected #fa-lm-next to preserve mode=pass-and-play, got: ${bar.innerHTML}`
    );
    assert.strictEqual(
      (active.nextHref.match(/mode=pass-and-play/g) || []).length,
      1,
      'mode=pass-and-play must not be duplicated'
    );
  }

  // 56. resolveLeagueHubUrl resolves every LEAGUE_MODES slug across EN/ES/PT to an existing index.html on disk
  {
    const { sandbox } = createSandbox({
      pathname: '/pt/games/top_scorers.html',
      search: '?league=premier-league',
      lang: 'pt',
    });
    const { LEAGUE_MODES, resolveLeagueHubUrl } = sandbox.FootyLeagueMode;
    assert.strictEqual(
      typeof resolveLeagueHubUrl,
      'function',
      'FootyLeagueMode.resolveLeagueHubUrl must be exported'
    );

    const slugs = Object.keys(LEAGUE_MODES);
    assert.ok(slugs.length > 0, 'LEAGUE_MODES must contain league slugs');

    for (const lang of ['en', 'es', 'pt']) {
      for (const slug of slugs) {
        const hubUrl = resolveLeagueHubUrl(slug, lang);
        assert.ok(
          hubUrl.startsWith('/') && hubUrl.endsWith('/'),
          `${lang}/${slug}: hub URL must start and end with "/", got ${hubUrl}`
        );
        const relPath = hubUrl.replace(/^\//, '');
        const indexPath = path.join(ROOT, relPath, 'index.html');
        assert.ok(
          fs.existsSync(indexPath),
          `${lang}/${slug}: resolved hub URL ${hubUrl} must exist on disk at ${indexPath}`
        );
        if (lang === 'en') {
          assert.strictEqual(hubUrl, `/leagues/${slug}/`);
        } else if (lang === 'es') {
          assert.strictEqual(hubUrl, `/es/ligas/${slug === 'world-cup' ? 'mundial' : slug}/`);
        } else if (lang === 'pt') {
          assert.strictEqual(hubUrl, `/pt/ligas/${slug === 'world-cup' ? 'copa-do-mundo' : slug}/`);
        }
      }

      // Unknown slugs outside LEAGUE_MODES fall back to locale root
      const unknownUrl = resolveLeagueHubUrl('unknown-league', lang);
      assert.strictEqual(unknownUrl, lang === 'en' ? '/' : `/${lang}/`);
    }
  }

  // 57. LatAm slugs (brasileirao, copa-libertadores) load supported modes in League Mode & route-prefetch, and skip unsupported modes
  {
    const LATAM_SUPPORTED = [
      'top_transfers',
      'transfer_destination',
      'teammates',
      'more_or_less',
      'club_connect',
      'player_chain',
      'anyone_but',
    ];
    const LATAM_UNSUPPORTED = [
      'top_scorers',
      'linem_up',
      'passport_fc',
      'this_and_that',
      'played_with',
    ];
    const prefetchSrc = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-route-prefetch.js'),
      'utf8'
    );

    for (const slug of ['brasileirao', 'copa-libertadores']) {
      for (const gid of LATAM_SUPPORTED) {
        const { sandbox } = createSandbox({
          pathname: `/pt/games/${gid}.html`,
          search: `?league=${slug}`,
          lang: 'pt',
        });
        const parsed = sandbox.FootyLeagueMode.parseLeagueParams(
          `?league=${slug}`,
          `/pt/games/${gid}.html`,
          gid
        );
        assert.ok(parsed, `Expected parseLeagueParams to accept ${slug}/${gid}`);
        assert.strictEqual(parsed.league, slug);

        const prefetchedUrls = [];
        const prefetchSandbox = {
          window: {
            location: {
              pathname: `/pt/games/${gid}.html`,
              search: `?league=${slug}`,
            },
          },
          document: {
            querySelector: () => ({ getAttribute: () => '../../games/footy-ui.min.css?v=172' }),
          },
          URLSearchParams,
          fetch: (url) => {
            prefetchedUrls.push(url);
            return Promise.resolve({
              ok: true,
              json: () => Promise.resolve({ count: 3, chunk_size: 10, chunks: ['abc'] }),
            });
          },
        };
        vm.runInNewContext(prefetchSrc, prefetchSandbox);
        assert.ok(
          prefetchSandbox.window.__faRoutePrefetch &&
            prefetchSandbox.window.__faRoutePrefetch.type === 'league',
          `Expected footy-route-prefetch to prefetch ${slug}/${gid}`
        );
        assert.ok(
          prefetchedUrls[0].includes(`/league-packs/${slug}/${gid}/index.json`),
          `Unexpected prefetch URL for ${slug}/${gid}: ${prefetchedUrls[0]}`
        );
      }

      for (const gid of LATAM_UNSUPPORTED) {
        const { sandbox } = createSandbox({
          pathname: `/pt/games/${gid}.html`,
          search: `?league=${slug}`,
          lang: 'pt',
        });
        const parsed = sandbox.FootyLeagueMode.parseLeagueParams(
          `?league=${slug}`,
          `/pt/games/${gid}.html`,
          gid
        );
        assert.strictEqual(
          parsed,
          null,
          `Expected parseLeagueParams to reject unsupported ${slug}/${gid}`
        );

        const prefetchSandbox = {
          window: {
            location: {
              pathname: `/pt/games/${gid}.html`,
              search: `?league=${slug}`,
            },
          },
          document: { querySelector: () => null },
          URLSearchParams,
          fetch: () => {
            throw new Error(`Must not prefetch unsupported ${slug}/${gid}`);
          },
        };
        vm.runInNewContext(prefetchSrc, prefetchSandbox);
        assert.strictEqual(
          prefetchSandbox.window.__faRoutePrefetch,
          undefined,
          `Expected no prefetch for unsupported ${slug}/${gid}`
        );
      }
    }
  }

  // 58. copa-do-mundo alias resolves to world-cup in FootyLeagueMode & footy-route-prefetch and renders PT-BR name_pt / hub_pt
  {
    const mockPack = {
      league: 'world-cup',
      name_en: 'World Cup',
      name_es: 'Mundial',
      name_pt: 'Copa do Mundo',
      hub_en: '/leagues/world-cup/',
      hub_es: '/es/ligas/mundial/',
      hub_pt: '/pt/ligas/copa-do-mundo/',
      game_id: 'top_scorers',
      count: 2,
      chunk_size: 25,
      chunks: ['c0.json'],
      version: 'pt-test-v1',
    };
    const mockChunk = {
      puzzles: [
        { id: 'wc-1', data: { name: 'World Cup 2022', players: [] } },
        { id: 'wc-2', data: { name: 'World Cup 2018', players: [] } },
      ],
    };
    const { sandbox, main } = createSandbox({
      pathname: '/pt/games/top_scorers.html',
      search: '?league=copa-do-mundo',
      lang: 'pt',
      fetchImpl: async (url) => {
        if (String(url).includes('/world-cup/top_scorers/index.json')) {
          return { ok: true, json: async () => mockPack };
        }
        if (String(url).includes('/world-cup/top_scorers/c0.json')) {
          return { ok: true, json: async () => mockChunk };
        }
        return { ok: false, status: 404 };
      },
    });
    await sandbox.FootyUI.bootGamePermalink(
      { gameId: 'top_scorers', embeddedData: { dailyFallback: true }, embeddedPuzzleNum: 1 },
      () => {}
    );
    const active = sandbox.FootyLeagueMode.active;
    assert.ok(active && active.slug === 'world-cup', 'copa-do-mundo must resolve to world-cup');
    const bar = main.children.find((c) => c.id === 'fa-league-mode-bar');
    assert.ok(bar, 'PT-BR context bar must render for ?league=copa-do-mundo');
    assert.ok(
      bar.innerHTML.includes('Copa do Mundo'),
      `PT-BR context bar must display name_pt "Copa do Mundo", got: ${bar.innerHTML}`
    );
    assert.ok(
      bar.innerHTML.includes('href="/pt/ligas/copa-do-mundo/"'),
      `PT-BR context bar must link to hub_pt "/pt/ligas/copa-do-mundo/", got: ${bar.innerHTML}`
    );

    // Also verify footy-route-prefetch.min.js prefetches world-cup pack for /pt/games/top_scorers.html?league=copa-do-mundo
    const prefetchCode = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-route-prefetch.min.js'),
      'utf8'
    );
    const prefetchedUrls = [];
    const pfSandbox = {
      window: {
        location: {
          pathname: '/pt/games/top_scorers.html',
          search: '?league=copa-do-mundo',
          hash: '',
          href: 'https://playmaker.best/pt/games/top_scorers.html?league=copa-do-mundo',
        },
        navigator: {},
      },
      fetch: (url) => {
        prefetchedUrls.push(String(url));
        return Promise.resolve({ ok: true, json: async () => mockPack });
      },
      URLSearchParams,
      Promise,
    };
    pfSandbox.window.fetch = pfSandbox.fetch;
    pfSandbox.globalThis = pfSandbox.window;
    vm.runInNewContext(prefetchCode, pfSandbox);
    assert.ok(
      prefetchedUrls.some((u) =>
        u.includes('/games/league-packs/world-cup/top_scorers/index.json')
      ),
      `footy-route-prefetch must prefetch world-cup pack for PT-BR ?league=copa-do-mundo, got: ${JSON.stringify(prefetchedUrls)}`
    );
  }

  console.log('✓ All league mode runtime tests passed');
})();

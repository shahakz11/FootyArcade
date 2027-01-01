/**
 * Unit tests for 2-player lobby discovery:
 * - games.json & FALLBACK_GAMES (source and minified) supportsPassAndPlay metadata
 * - 2-Player / 2 Jugadores filter pill in EN & ES lobbies
 * - Compact 2P badges on qualifying cards without displacing NEW or completion status badges
 * - Deep-link rewriting (?mode=pass-and-play) and CTA text switching/restoration
 * - Composition with "Unplayed only" filter
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const EXPECTED_PNP_IDS = [
  'anyone_but',
  'club_connect',
  'footy_grid',
  'linem_up',
  'more_or_less',
  'passport_fc',
  'played_with',
  'player_chain',
  'teammates',
  'this_and_that',
  'top_scorers',
  'top_transfers',
  'transfer_destination',
].sort();

function createMockElement(tagName) {
  const attrs = Object.create(null);
  const classes = new Set();
  const listeners = Object.create(null);
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    id: '',
    type: '',
    href: '',
    hidden: false,
    textContent: '',
    _innerHTML: '',
    children: [],
    parentNode: null,
    style: {},
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) classes.has(c) ? classes.delete(c) : classes.add(c);
        else if (force) classes.add(c);
        else classes.delete(c);
      },
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(val) {
      classes.clear();
      String(val || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get innerHTML() {
      return this._innerHTML;
    },
    set innerHTML(val) {
      this._innerHTML = String(val || '');
      if (this._innerHTML === '') {
        this.children = [];
      }
      // Track CTA span for card updates
      const ctaMatch = this._innerHTML.match(/data-card-cta="true"[^>]*>([^<]*)<\/span>/);
      if (ctaMatch) {
        this._ctaNode = { textContent: ctaMatch[1] };
      }
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'id') this.id = String(v);
      if (k === 'href') this.href = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    appendChild(child) {
      if (!child) return child;
      if (child._isFragment) {
        child.children.forEach((c) => {
          c.parentNode = this;
          this.children.push(c);
        });
        child.children = [];
        return child;
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    contains(node) {
      if (node === this) return true;
      return this.children.some((c) =>
        typeof c.contains === 'function' ? c.contains(node) : c === node
      );
    },
    querySelector(sel) {
      if (sel === '[data-card-cta]') return this._ctaNode || null;
      if (sel.startsWith('button[data-category="')) {
        const cat = sel.slice('button[data-category="'.length, -2);
        return findFirst(
          this,
          (n) => n.tagName === 'BUTTON' && n.getAttribute('data-category') === cat
        );
      }
      return null;
    },
    closest(sel) {
      let cur = this;
      while (cur) {
        if (
          sel === 'button[data-category]' &&
          cur.tagName === 'BUTTON' &&
          cur.getAttribute('data-category')
        ) {
          return cur;
        }
        if (
          sel === 'button[data-filter-unplayed]' &&
          cur.tagName === 'BUTTON' &&
          cur.getAttribute('data-filter-unplayed')
        ) {
          return cur;
        }
        if (sel === 'a[data-game-id]' && cur.tagName === 'A' && cur.getAttribute('data-game-id')) {
          return cur;
        }
        cur = cur.parentNode;
      }
      return null;
    },
    addEventListener(evt, fn) {
      if (!listeners[evt]) listeners[evt] = [];
      listeners[evt].push(fn);
    },
    dispatchClick(target) {
      (listeners.click || []).forEach((fn) => fn({ target: target || this, preventDefault() {} }));
    },
    focus() {},
  };
  return el;
}

function findFirst(root, pred) {
  if (!root) return null;
  if (pred(root)) return root;
  for (const ch of root.children || []) {
    const found = findFirst(ch, pred);
    if (found) return found;
  }
  return null;
}

function loadLobbyRuntime({ minified = false, completedIds = [] } = {}) {
  const srcPath = path.join(ROOT, 'games', minified ? 'footy-lobby.min.js' : 'footy-lobby.js');
  const src = fs.readFileSync(srcPath, 'utf8');
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');

  const grid = createMockElement('div');
  grid.id = 'games-grid';
  const filterEl = createMockElement('div');
  filterEl.id = 'fa-lobby-filters';

  const completedSet = new Set(completedIds);

  class MockStorage {
    constructor(gameId) {
      this.gameId = gameId;
    }
    getLobbyState() {
      const won = completedSet.has(this.gameId);
      return {
        todayStatus: won ? { status: 'won', score: 10, maxScore: 10 } : { status: 'unplayed' },
        stats: {
          played: won ? 1 : 0,
          won: won ? 1 : 0,
          streak: won ? 2 : 0,
          bestStreak: won ? 2 : 0,
        },
      };
    }
  }

  const document = {
    readyState: 'complete',
    documentElement: { lang: 'en' },
    getElementById(id) {
      if (id === 'games-grid') return grid;
      if (id === 'fa-lobby-filters') return filterEl;
      return null;
    },
    createElement: createMockElement,
    createDocumentFragment() {
      return {
        _isFragment: true,
        children: [],
        appendChild(c) {
          this.children.push(c);
          return c;
        },
      };
    },
    addEventListener() {},
  };

  const windowObj = {
    document,
    location: { pathname: '/index.html', search: '', href: 'https://playmaker.best/' },
    addEventListener() {},
    FootyUI: {
      FootyStorage: MockStorage,
      trackEvent() {},
    },
  };
  windowObj.window = windowObj;
  windowObj.globalThis = windowObj;

  const ctx = vm.createContext({
    window: windowObj,
    globalThis: windowObj,
    document,
    FootyUI: windowObj.FootyUI,
    URLSearchParams,
    console,
    setTimeout,
    clearTimeout,
  });

  vm.runInContext(i18nSrc, ctx);
  ctx.FootyI18n = windowObj.FootyI18n;
  vm.runInContext(src, ctx);

  return { lobby: windowObj.FootyLobby, i18n: windowObj.FootyI18n, grid, filterEl };
}

function runTests() {
  // 1. games.json metadata check
  {
    const games = JSON.parse(fs.readFileSync(path.join(ROOT, 'games.json'), 'utf8'));
    const pnpGames = games
      .filter((g) => g.supportsPassAndPlay === true)
      .map((g) => g.id)
      .sort();
    assert.deepStrictEqual(
      pnpGames,
      EXPECTED_PNP_IDS,
      'games.json must set supportsPassAndPlay: true on exactly the 10 Pass & Play games'
    );
  }

  // 2. FALLBACK_GAMES check (both source and minified footy-lobby.min.js)
  for (const minified of [false, true]) {
    const { lobby } = loadLobbyRuntime({ minified });
    const fbPnp = Array.from(lobby.FALLBACK_GAMES)
      .filter((g) => g.supportsPassAndPlay === true)
      .map((g) => g.id)
      .sort();
    assert.deepStrictEqual(
      fbPnp,
      EXPECTED_PNP_IDS,
      `FALLBACK_GAMES (${minified ? 'min' : 'src'}) must set supportsPassAndPlay: true on exactly the 10 Pass & Play games`
    );
    assert.ok(
      lobby.CATEGORIES.includes('two_player'),
      `CATEGORIES (${minified ? 'min' : 'src'}) must include two_player`
    );
  }

  // 3. withPassAndPlayMode helper
  {
    const { lobby } = loadLobbyRuntime();
    assert.strictEqual(
      lobby.withPassAndPlayMode('games/top_transfers.html', true),
      'games/top_transfers.html?mode=pass-and-play'
    );
    assert.strictEqual(
      lobby.withPassAndPlayMode('games/top_transfers.html?mode=pass-and-play', true),
      'games/top_transfers.html?mode=pass-and-play'
    );
    assert.strictEqual(
      lobby.withPassAndPlayMode('games/top_transfers.html?mode=pass-and-play#top', false),
      'games/top_transfers.html#top'
    );
    assert.strictEqual(
      lobby.withPassAndPlayMode('games/top_transfers.html?foo=1', true),
      'games/top_transfers.html?foo=1&mode=pass-and-play'
    );
  }

  // 4. EN & ES lobby filtering, 2P badges, deep-link rewriting, and Unplayed-only composition
  for (const lang of ['en', 'es']) {
    const { lobby, grid, filterEl } = loadLobbyRuntime({
      completedIds: ['top_transfers'],
    });
    lobby.loadGames({ lang });

    const cards = grid.children.filter((c) => c.getAttribute('data-game-id'));
    assert.strictEqual(cards.length, 14, `${lang}: should render 14 game cards`);

    // Exactly 10 cards carry 2P badge, and completed + NEW cards keep their existing badges
    const badgedIds = cards
      .filter((c) => c.innerHTML.includes('data-pnp-badge="true"') && c.innerHTML.includes('>2P<'))
      .map((c) => c.getAttribute('data-game-id'))
      .sort();
    assert.deepStrictEqual(
      badgedIds,
      EXPECTED_PNP_IDS,
      `${lang}: exactly the 10 qualifying cards must show the 2P badge`
    );

    const topTransfersCard = cards.find((c) => c.getAttribute('data-game-id') === 'top_transfers');
    assert.ok(
      topTransfersCard.innerHTML.includes('fa-status-badge-won') &&
        topTransfersCard.innerHTML.includes('data-pnp-badge="true"'),
      `${lang}: 2P badge must not displace daily completion status badge`
    );

    const moreOrLessCard = cards.find((c) => c.getAttribute('data-game-id') === 'more_or_less');
    assert.ok(
      moreOrLessCard.innerHTML.includes('fa-new-game-tag') &&
        moreOrLessCard.innerHTML.includes('data-pnp-badge="true"'),
      `${lang}: 2P badge must not displace NEW badge`
    );

    // Filter pill label check
    const twoPlayerBtn = filterEl._faFilterNodes.chipsByCat.two_player;
    assert.ok(twoPlayerBtn, `${lang}: two_player filter button must exist`);
    assert.strictEqual(
      filterEl._faFilterNodes.chipLabelsByCat.two_player.textContent,
      lang === 'es' ? '2 Jugadores' : '2-Player'
    );

    // Default 'all' filter: solo hrefs (no ?mode=pass-and-play)
    cards.forEach((c) => {
      assert.ok(
        !c.href.includes('mode=pass-and-play'),
        `${lang}: default filter must keep standard solo href (${c.href})`
      );
    });

    // Click 2-Player filter pill
    filterEl.dispatchClick(twoPlayerBtn);
    const visible2p = cards.filter((c) => !c.hidden);
    assert.strictEqual(visible2p.length, 13, `${lang}: 2-Player filter must show exactly 13 cards`);
    assert.strictEqual(
      filterEl._faFilterNodes.countEl.textContent,
      lang === 'es' ? 'Mostrando 13 de 14' : 'Showing 13 of 14'
    );
    visible2p.forEach((c) => {
      assert.ok(
        c.href.endsWith('?mode=pass-and-play'),
        `${lang}: qualifying card href must include ?mode=pass-and-play when 2-Player filter is active (${c.href})`
      );
      assert.strictEqual(
        c.querySelector('[data-card-cta]').textContent,
        lang === 'es' ? 'JUGAR 2J PASAR Y JUGAR' : 'PLAY 2P PASS & PLAY'
      );
    });

    // Compose with "Unplayed only" toggle (top_transfers is completed -> 12 visible)
    filterEl.dispatchClick(filterEl._faFilterNodes.toggleBtn);
    const visible2pUnplayed = cards.filter((c) => !c.hidden);
    assert.strictEqual(
      visible2pUnplayed.length,
      12,
      `${lang}: 2-Player + Unplayed only must hide completed top_transfers (12 visible)`
    );
    assert.strictEqual(
      filterEl._faFilterNodes.countEl.textContent,
      lang === 'es' ? 'Mostrando 12 de 14' : 'Showing 12 of 14'
    );

    // Toggle Unplayed off and switch back to All -> solo hrefs and solo CTA restored
    filterEl.dispatchClick(filterEl._faFilterNodes.toggleBtn);
    filterEl.dispatchClick(filterEl._faFilterNodes.chipsByCat.all);
    assert.strictEqual(cards.filter((c) => !c.hidden).length, 14);
    cards.forEach((c) => {
      assert.ok(
        !c.href.includes('mode=pass-and-play'),
        `${lang}: switching back to All must restore standard solo href (${c.href})`
      );
    });
    assert.strictEqual(
      moreOrLessCard.querySelector('[data-card-cta]').textContent,
      lang === 'es' ? 'JUGAR RETO' : 'PLAY CHALLENGE'
    );
  }

  console.log('✓ All 2-player lobby discovery tests passed!');
}

runTests();

/**
 * Unit tests for Open Challenge site-lobby discovery:
 * - CATEGORIES includes 'open_challenge' and FootyLobby.withOpenChallengeMode() helper
 * - Open Challenge / Reto Abierto filter pill & #fa-lobby-oc-callout banner in EN & ES lobbies
 * - Deep-link rewriting (?mode=open-challenge) and CTA switching/restoration across all 12 live games
 * - Callout toggle button (data-oc-callout-toggle) and composition with "Unplayed only"
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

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
      const ctaMatch = this._innerHTML.match(/data-card-cta="true"[^>]*>([^<]*)<\/span>/);
      if (ctaMatch) {
        this._ctaNode = { textContent: ctaMatch[1] };
      }
      if (this._innerHTML.includes('data-oc-callout-toggle="true"')) {
        this._ocBadgeLabel = createMockElement('b');
        this._ocDescEl = createMockElement('span');
        this._ocActionBtn = createMockElement('button');
        this._ocActionBtn.type = 'button';
        this._ocActionBtn.setAttribute('data-oc-callout-toggle', 'true');
        this._ocActionBtn.parentNode = this;
        this.children.push(this._ocBadgeLabel, this._ocDescEl, this._ocActionBtn);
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
      if (sel === 'b') return this._ocBadgeLabel || null;
      if (sel === 'div>span:last-child') return this._ocDescEl || null;
      if (sel === 'button') return this._ocActionBtn || null;
      if (sel === '#fa-lobby-oc-callout') {
        return findFirst(this, (n) => n.id === 'fa-lobby-oc-callout');
      }
      if (sel.startsWith('button[data-category="')) {
        const cat = sel.slice('button[data-category="'.length, -2);
        return findFirst(
          this,
          (n) => n.tagName === 'BUTTON' && n.getAttribute('data-category') === cat
        );
      }
      if (sel === 'button[data-oc-callout-toggle]') {
        return findFirst(
          this,
          (n) => n.tagName === 'BUTTON' && n.getAttribute('data-oc-callout-toggle')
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
          sel === 'button[data-oc-callout-toggle]' &&
          cur.tagName === 'BUTTON' &&
          cur.getAttribute('data-oc-callout-toggle')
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

  const trackedEvents = [];
  const windowObj = {
    document,
    location: { pathname: '/index.html', search: '', href: 'https://playmaker.best/' },
    addEventListener() {},
    FootyUI: {
      FootyStorage: MockStorage,
      trackEvent(eventName, params) {
        trackedEvents.push({ eventName, params });
      },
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

  return { lobby: windowObj.FootyLobby, i18n: windowObj.FootyI18n, grid, filterEl, trackedEvents };
}

function runTests() {
  for (const minified of [false, true]) {
    const label = minified ? 'minified' : 'source';

    // 1. withOpenChallengeMode helper & CATEGORIES export
    const { lobby } = loadLobbyRuntime({ minified });
    assert.ok(
      lobby.CATEGORIES.includes('open_challenge'),
      `CATEGORIES (${label}) must include open_challenge`
    );
    assert.strictEqual(
      lobby.withOpenChallengeMode('games/club_connect.html', true),
      'games/club_connect.html?mode=open-challenge'
    );
    assert.strictEqual(
      lobby.withOpenChallengeMode('games/club_connect.html?foo=1#top', true),
      'games/club_connect.html?foo=1&mode=open-challenge#top'
    );
    assert.strictEqual(
      lobby.withOpenChallengeMode('games/club_connect.html?mode=open-challenge&foo=1', false),
      'games/club_connect.html?foo=1'
    );

    // 2. EN & ES filter pill, callout banner, deep-link rewriting & CTA switching
    for (const lang of ['en', 'es']) {
      const rt = loadLobbyRuntime({
        minified,
        completedIds: ['club_connect'],
      });
      const games = JSON.parse(fs.readFileSync(path.join(ROOT, 'games.json'), 'utf8'));
      const liveGames = games.filter((g) => !g.comingSoon);
      rt.lobby.loadGames({ lang });

      const ocChip = rt.filterEl.querySelector('button[data-category="open_challenge"]');
      assert.ok(ocChip, `Open Challenge filter chip must render (${label}, ${lang})`);
      assert.ok(
        ocChip.className.includes('fa-filter-chip-oc'),
        `Open Challenge chip must have fa-filter-chip-oc class (${label}, ${lang})`
      );
      const expectedChipLabel = lang === 'es' ? 'Reto Abierto' : 'Open Challenge';
      const chipLabelNode = ocChip.children[1] || ocChip;
      assert.strictEqual(chipLabelNode.textContent, expectedChipLabel);

      const callout = rt.filterEl.querySelector('#fa-lobby-oc-callout');
      assert.ok(callout, `#fa-lobby-oc-callout must render (${label}, ${lang})`);
      const calloutBtn = callout.querySelector('button');
      assert.ok(calloutBtn, 'Callout toggle button must exist');
      assert.strictEqual(
        calloutBtn.textContent,
        lang === 'es' ? 'Retar Amigos' : 'Challenge Friends'
      );

      // Click callout button -> activates open_challenge mode across all 12 live games
      rt.filterEl.dispatchClick(calloutBtn);
      assert.ok(ocChip.classList.contains('is-active'), 'OC chip must become active');
      assert.ok(callout.classList.contains('is-active'), 'OC callout must become active');
      assert.strictEqual(calloutBtn.textContent, lang === 'es' ? 'Ver Todos' : 'Show All');
      const calloutActivateEv = rt.trackedEvents[rt.trackedEvents.length - 1];
      assert.strictEqual(calloutActivateEv.eventName, 'lobby_filter_change');
      assert.strictEqual(
        calloutActivateEv.params.setting,
        'oc_callout',
        `Callout toggle must emit setting: oc_callout (${label}, ${lang})`
      );
      assert.strictEqual(calloutActivateEv.params.value, 'open_challenge');

      const cards = rt.grid.children.filter((c) => c.getAttribute('data-game-id'));
      const visibleCards = cards.filter((c) => !c.hidden);
      assert.strictEqual(
        visibleCards.length,
        liveGames.length,
        `All ${liveGames.length} live games must be visible in Open Challenge mode (${label}, ${lang})`
      );
      const expectedOcCta = lang === 'es' ? 'CREAR RETO ABIERTO' : 'CREATE OPEN CHALLENGE';
      visibleCards.forEach((card) => {
        assert.ok(
          card.href.includes('mode=open-challenge'),
          `Card ${card.getAttribute('data-game-id')} href must include mode=open-challenge (${card.href})`
        );
        const cta = card.querySelector('[data-card-cta]');
        assert.strictEqual(cta.textContent, expectedOcCta);
      });

      // Compose with Unplayed only -> hides completed club_connect
      const unplayedBtn = findFirst(
        rt.filterEl,
        (n) => n.tagName === 'BUTTON' && n.getAttribute('data-filter-unplayed')
      );
      rt.filterEl.dispatchClick(unplayedBtn);
      const unplayedVisible = cards.filter((c) => !c.hidden);
      assert.strictEqual(unplayedVisible.length, liveGames.length - 1);
      assert.ok(
        !unplayedVisible.some((c) => c.getAttribute('data-game-id') === 'club_connect'),
        'Completed game must be hidden when Unplayed only is combined with Open Challenge'
      );

      // Click callout button again -> resets back to All and restores base hrefs
      rt.filterEl.dispatchClick(calloutBtn);
      const calloutResetEv = rt.trackedEvents[rt.trackedEvents.length - 1];
      assert.strictEqual(calloutResetEv.eventName, 'lobby_filter_change');
      assert.strictEqual(calloutResetEv.params.setting, 'oc_callout');
      assert.strictEqual(calloutResetEv.params.value, 'all');
      assert.ok(!ocChip.classList.contains('is-active'), 'OC chip must deactivate');
      assert.ok(!callout.classList.contains('is-active'), 'OC callout must deactivate');
      cards.forEach((card) => {
        assert.ok(
          !card.href.includes('mode=open-challenge'),
          `Card ${card.getAttribute('data-game-id')} href must restore without mode=open-challenge`
        );
      });

      // Clicking category chip still emits setting: category (distinct from oc_callout)
      rt.filterEl.dispatchClick(ocChip);
      const chipClickEv = rt.trackedEvents[rt.trackedEvents.length - 1];
      assert.strictEqual(chipClickEv.eventName, 'lobby_filter_change');
      assert.strictEqual(chipClickEv.params.setting, 'category');
      assert.strictEqual(chipClickEv.params.value, 'open_challenge');
    }
  }

  console.log('✓ All Open Challenge lobby discovery tests passed!');
}

runTests();

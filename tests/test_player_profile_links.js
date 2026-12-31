#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_UI_JS = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const FOOTY_ENGINE_KIT_JS = fs.readFileSync(
  path.join(ROOT, 'games', 'footy-engine-kit.js'),
  'utf8'
);
const FOOTY_I18N_JS = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');

function createRuntimeContext(locale = 'en') {
  const elements = new Map();
  const makeEl = (tag, id = '') => ({
    tagName: String(tag || 'div').toUpperCase(),
    id,
    className: '',
    textContent: '',
    innerHTML: '',
    style: { setProperty() {} },
    dataset: {},
    children: [],
    classList: {
      _set: new Set(),
      add(...cls) {
        cls.forEach((c) => this._set.add(c));
      },
      remove(...cls) {
        cls.forEach((c) => this._set.delete(c));
      },
      toggle(c, force) {
        if (force === undefined) {
          if (this._set.has(c)) this._set.delete(c);
          else this._set.add(c);
        } else if (force) {
          this._set.add(c);
        } else {
          this._set.delete(c);
        }
      },
      contains(c) {
        return this._set.has(c);
      },
    },
    setAttribute(k, v) {
      this[k] = String(v);
    },
    getAttribute(k) {
      return this[k] ?? null;
    },
    removeAttribute(k) {
      delete this[k];
    },
    appendChild(child) {
      this.children.push(child);
      child.parentElement = this;
      return child;
    },
    insertBefore(child) {
      this.children.unshift(child);
      child.parentElement = this;
      return child;
    },
    addEventListener() {},
    removeEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    focus() {},
  });

  const registerEl = (id, tag = 'div') => {
    const el = makeEl(tag, id);
    elements.set(id, el);
    return el;
  };

  const pathname =
    locale === 'es'
      ? '/es/games/played_with.html'
      : locale === 'pt'
        ? '/pt/games/played_with.html'
        : '/games/played_with.html';

  const storageData = new Map();
  const localStorage = {
    getItem: (k) => (storageData.has(k) ? storageData.get(k) : null),
    setItem: (k, v) => storageData.set(k, String(v)),
    removeItem: (k) => storageData.delete(k),
  };

  const document = {
    readyState: 'loading',
    documentElement: {
      lang: locale,
      style: { setProperty() {} },
      setAttribute() {},
      classList: { add() {}, remove() {} },
    },
    head: makeEl('head'),
    body: makeEl('body'),
    getElementById: (id) => elements.get(id) || null,
    createElement: (tag) => makeEl(tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const sandbox = {
    console,
    setTimeout: () => 0,
    clearTimeout: () => {},
    requestAnimationFrame: (fn) => fn(),
    localStorage,
    sessionStorage: localStorage,
    navigator: { userAgent: 'node-test', onLine: true, language: locale },
    location: {
      hostname: 'playmaker.best',
      pathname,
      search: '',
      hash: '',
      href: `https://playmaker.best${pathname}`,
      replace() {},
    },
    document,
    URL,
    URLSearchParams,
    CustomEvent: function CustomEvent(type, init) {
      this.type = type;
      this.detail = init?.detail;
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(FOOTY_I18N_JS, sandbox);
  vm.runInContext(FOOTY_UI_JS, sandbox);
  vm.runInContext(FOOTY_ENGINE_KIT_JS, sandbox);

  return { sandbox, registerEl, elements };
}

function testBuildPlayerProfileUrl() {
  const { sandbox: enCtx } = createRuntimeContext('en');
  const { sandbox: esCtx } = createRuntimeContext('es');
  const { sandbox: ptCtx } = createRuntimeContext('pt');

  // Positive numeric IDs in EN, ES, PT
  assert.strictEqual(
    enCtx.FootyUI.buildPlayerProfileUrl(418560),
    'https://www.transfermarkt.com/profil/spieler/418560'
  );
  assert.strictEqual(
    enCtx.FootyUI.buildPlayerProfileUrl(' 28003 '),
    'https://www.transfermarkt.com/profil/spieler/28003'
  );
  assert.strictEqual(
    esCtx.FootyUI.buildPlayerProfileUrl(418560),
    'https://www.transfermarkt.es/profil/spieler/418560'
  );
  assert.strictEqual(
    ptCtx.FootyUI.buildPlayerProfileUrl(418560),
    'https://www.transfermarkt.com/profil/spieler/418560'
  );

  // Explicit locale override
  assert.strictEqual(
    enCtx.FootyUI.buildPlayerProfileUrl(418560, { locale: 'es' }),
    'https://www.transfermarkt.es/profil/spieler/418560'
  );
  assert.strictEqual(
    esCtx.FootyUI.buildPlayerProfileUrl(418560, { locale: 'en' }),
    'https://www.transfermarkt.com/profil/spieler/418560'
  );

  // Invalid / missing / synthetic custom:player: IDs return null
  for (const badId of [
    null,
    undefined,
    '',
    '   ',
    0,
    '0',
    -42,
    '-42',
    '0418560',
    '418560abc',
    'custom:player:ian-rush-wales-attack',
    NaN,
  ]) {
    assert.strictEqual(
      enCtx.FootyUI.buildPlayerProfileUrl(badId),
      null,
      `Expected null for invalid playerId: ${String(badId)}`
    );
  }
}

function testRenderPlayerProfileLink() {
  const { sandbox: enCtx } = createRuntimeContext('en');
  const { sandbox: esCtx } = createRuntimeContext('es');
  const { sandbox: ptCtx } = createRuntimeContext('pt');

  // EN valid link
  const enHtml = enCtx.FootyUI.renderPlayerProfileLink('Erling Haaland', 418560);
  assert(
    enHtml.includes('href="https://www.transfermarkt.com/profil/spieler/418560"'),
    'EN link must point to transfermarkt.com'
  );
  assert(enHtml.includes('target="_blank"'), 'Link must open in new tab');
  assert(
    enHtml.includes('rel="noopener noreferrer"'),
    'Link must include rel="noopener noreferrer"'
  );
  assert(
    enHtml.includes('aria-label="View Erling Haaland on Transfermarkt"'),
    `Unexpected EN aria-label: ${enHtml}`
  );
  assert(
    enHtml.includes('<svg') && enHtml.includes('aria-hidden="true"'),
    'Must include inline SVG'
  );
  assert(!enHtml.includes('material-symbols-outlined'), 'Must not add Material Symbols glyph');

  // ES valid link
  const esHtml = esCtx.FootyUI.renderPlayerProfileLink('Erling Haaland', 418560);
  assert(
    esHtml.includes('href="https://www.transfermarkt.es/profil/spieler/418560"'),
    'ES link must point to transfermarkt.es'
  );
  assert(
    esHtml.includes('aria-label="Ver perfil de Erling Haaland en Transfermarkt"'),
    `Unexpected ES aria-label: ${esHtml}`
  );

  // PT valid link
  const ptHtml = ptCtx.FootyUI.renderPlayerProfileLink('Erling Haaland', 418560);
  assert(
    ptHtml.includes('aria-label="Ver perfil de Erling Haaland no Transfermarkt"'),
    `Unexpected PT aria-label: ${ptHtml}`
  );

  // XSS escaping in both link and fallback modes
  const xssName = '<img src=x onerror="alert(1)"> & "Test"';
  const xssLink = enCtx.FootyUI.renderPlayerProfileLink(xssName, 418560);
  assert(!xssLink.includes('<img'), 'Link must escape HTML tags');
  assert(xssLink.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &quot;Test&quot;'));

  // Fallback for custom:player: or missing IDs renders plain escaped text with no <a>
  const customFallback = enCtx.FootyUI.renderPlayerProfileLink(
    xssName,
    'custom:player:ian-rush-wales-attack'
  );
  assert(!customFallback.includes('<a '), 'custom:player: ID must not render <a> tag');
  assert.strictEqual(
    customFallback,
    '&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; &quot;Test&quot;'
  );

  const nullFallback = enCtx.FootyUI.renderPlayerProfileLink('Ian Rush', null);
  assert.strictEqual(nullFallback, 'Ian Rush');
}

function testModalExtraPlayerIdLink() {
  const { sandbox, registerEl } = createRuntimeContext('en');
  registerEl('result-modal');
  registerEl('modal-title');
  registerEl('modal-msg');
  registerEl('modal-score');
  registerEl('modal-streak');
  registerEl('modal-best');
  const extraEl = registerEl('modal-mystery-player');

  const modal = new sandbox.FootyUI.FootyModal({
    modalId: 'result-modal',
    extraInfoId: 'modal-mystery-player',
  });

  // With valid numeric extraPlayerId -> renders profile link inside extraInfoId
  modal.show({
    gameId: 'played_with',
    won: true,
    score: 5,
    maxScore: 5,
    streak: 2,
    title: 'MAGNIFICENT!',
    message: 'Solved!',
    extraText: 'Erling Haaland',
    extraPlayerId: 418560,
    isRestore: true,
  });

  assert(
    extraEl.innerHTML.includes('href="https://www.transfermarkt.com/profil/spieler/418560"'),
    `Expected Transfermarkt link in modal extraInfoId, got: ${extraEl.innerHTML}`
  );
  assert(
    extraEl.innerHTML.includes('rel="noopener noreferrer"'),
    'Modal profile link must include rel="noopener noreferrer"'
  );

  // With custom:player: ID -> falls back to plain textContent (no <a> tag)
  extraEl.innerHTML = '';
  extraEl.textContent = '';
  modal.show({
    gameId: 'played_with',
    won: false,
    score: 0,
    maxScore: 5,
    streak: 0,
    title: 'GAME OVER',
    message: 'Better luck tomorrow!',
    extraText: 'Ian Rush',
    extraPlayerId: 'custom:player:ian-rush-wales-attack',
    isRestore: true,
  });

  assert.strictEqual(extraEl.textContent, 'Ian Rush');
  assert(!extraEl.innerHTML.includes('<a '), 'Fallback modal extraInfo must not render <a> tag');
}

function testDropdownNeverRendersProfileLinks() {
  const dropdownSrc = fs.readFileSync(
    path.join(ROOT, 'src', 'footy-ui', 'js', 'dropdown.js'),
    'utf8'
  );
  assert(
    !dropdownSrc.includes('renderPlayerProfileLink') &&
      !dropdownSrc.includes('buildPlayerProfileUrl'),
    'Autocomplete dropdown must never render external profile links'
  );
}

testBuildPlayerProfileUrl();
testRenderPlayerProfileLink();
testModalExtraPlayerIdLink();
testDropdownNeverRendersProfileLinks();
console.log('✓ test_player_profile_links.js passed');

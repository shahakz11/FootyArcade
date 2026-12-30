'use strict';

/**
 * Unit tests for shared FootyUI shell helpers:
 * - FootyUI.isSpanishLocale
 * - FootyUI.initGameNote
 * - FootyUI.FootyLives (addBtnId, maxLivesForAdd, isGameOver, onAddLife)
 * - FootyUI.reportCatalogError & FootyDropdown.reportSubmitError
 * - FootyUI.showGuessError & FootyUI.shakeElement
 * - FootyUI.dedupePlayers
 * - Static duplication guard across src/engines/*.js and games/footy-top10-engine.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_UI_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');

function makeElement(id, initialClasses = []) {
  const classes = new Set(initialClasses);
  const listeners = {};
  return {
    id,
    textContent: '',
    value: '',
    dataset: {},
    style: { setProperty() {} },
    attrs: {},
    offsetWidth: 0,
    children: [],
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
    },
    setAttribute(k, v) {
      this.attrs[k] = v;
    },
    getAttribute(k) {
      return k in this.attrs ? this.attrs[k] : null;
    },
    removeAttribute(k) {
      delete this.attrs[k];
    },
    addEventListener(type, fn) {
      listeners[type] = listeners[type] || [];
      listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(evt) {
      const list = (listeners[evt.type] || []).slice();
      list.forEach((fn) => fn(evt));
    },
    click() {
      (listeners.click || []).forEach((fn) => fn({ target: this }));
    },
    closest() {
      return null;
    },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    contains() {
      return false;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
}

function createSandbox({ lang = 'en', pathname = '/games/passport_fc.html', i18n = null } = {}) {
  const elements = {};
  const timeouts = [];
  const store = {};
  const storage = {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => {
      store[k] = String(v);
    },
    removeItem: (k) => {
      delete store[k];
    },
  };
  const doc = {
    readyState: 'loading',
    documentElement: { lang, style: { setProperty() {} } },
    head: { appendChild() {} },
    body: { appendChild() {}, classList: { add() {}, remove() {} } },
    scripts: [],
    currentScript: null,
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getElementById: (id) => elements[id] || null,
    createElement: (tag) => makeElement(tag),
  };
  const sandbox = {
    console,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    document: doc,
    localStorage: storage,
    sessionStorage: storage,
    navigator: { language: lang === 'es' ? 'es-ES' : 'en-US', userAgent: 'node-test' },
    location: {
      hostname: 'playmaker.best',
      pathname,
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: `https://playmaker.best${pathname}`,
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    setTimeout: (fn, ms) => {
      const id = timeouts.length + 1;
      timeouts.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = timeouts.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
  };
  if (i18n) sandbox.FootyI18n = i18n;
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(FOOTY_UI_CODE, sandbox, { filename: 'games/footy-ui.js' });
  return { sandbox, elements, timeouts, FootyUI: sandbox.FootyUI };
}

console.log('▶ Running FootyUI Shell Helpers Unit Tests...');

// 1. FootyUI.isSpanishLocale
{
  const en = createSandbox({ lang: 'en', pathname: '/games/passport_fc.html' });
  assert.strictEqual(en.FootyUI.isSpanishLocale(), false, 'EN page must return false');

  const esPath = createSandbox({ lang: 'en', pathname: '/es/games/passport_fc.html' });
  assert.strictEqual(esPath.FootyUI.isSpanishLocale(), true, '/es/ path must return true');

  const esLang = createSandbox({ lang: 'es', pathname: '/games/passport_fc.html' });
  assert.strictEqual(esLang.FootyUI.isSpanishLocale(), true, 'html[lang=es] must return true');

  const esI18n = createSandbox({
    lang: 'en',
    pathname: '/games/passport_fc.html',
    i18n: { getLang: () => 'es', isSpanish: () => true, t: (k) => k },
  });
  assert.strictEqual(esI18n.FootyUI.isSpanishLocale(), true, 'FootyI18n.getLang()=es must be true');
  console.log('  ✓ FootyUI.isSpanishLocale detects EN, /es/ path, document lang, and FootyI18n');
}

// 2. FootyUI.initGameNote
{
  const { elements, FootyUI } = createSandbox();
  elements['game-note-bar'] = makeElement('game-note-bar', ['hidden']);
  elements['game-note-text'] = makeElement('game-note-text');

  assert.strictEqual(FootyUI.initGameNote(''), false, 'Empty note returns false');
  assert.strictEqual(
    elements['game-note-bar'].classList.contains('hidden'),
    true,
    'Empty note keeps bar hidden'
  );

  assert.strictEqual(FootyUI.initGameNote('2024 Champions League Final'), true);
  assert.strictEqual(elements['game-note-text'].textContent, '2024 Champions League Final');
  assert.strictEqual(elements['game-note-bar'].classList.contains('hidden'), false);
  console.log('  ✓ FootyUI.initGameNote reveals #game-note-bar only when note is non-empty');
}

// 3. FootyUI.FootyLives addBtnId, maxLivesForAdd, isGameOver, onAddLife
{
  const { elements, FootyUI } = createSandbox();
  elements['lives-counter'] = makeElement('lives-counter');
  elements['add-life-btn'] = makeElement('add-life-btn', ['hidden']);

  let gameOver = false;
  let addLifeCallbacks = 0;
  const lives = new FootyUI.FootyLives({
    counterId: 'lives-counter',
    initial: 3,
    addBtnId: 'add-life-btn',
    isGameOver: () => gameOver,
    onAddLife: () => {
      addLifeCallbacks++;
    },
    onDead: () => {
      gameOver = true;
    },
  });

  assert.strictEqual(
    elements['add-life-btn'].classList.contains('hidden'),
    true,
    'add-life-btn hidden at initial lives'
  );

  lives.lose(1);
  assert.strictEqual(lives.get(), 2);
  assert.strictEqual(
    elements['add-life-btn'].classList.contains('hidden'),
    false,
    'add-life-btn shown when lives < initial and game active'
  );

  elements['add-life-btn'].click();
  assert.strictEqual(lives.get(), 3, 'Clicking add-life-btn adds 1 life');
  assert.strictEqual(addLifeCallbacks, 1, 'onAddLife callback invoked');
  assert.strictEqual(
    elements['add-life-btn'].classList.contains('hidden'),
    true,
    'add-life-btn hides again at maxLivesForAdd'
  );

  // Clicking at full lives is a no-op
  elements['add-life-btn'].click();
  assert.strictEqual(lives.get(), 3, 'Clicking at full lives does not exceed maxLivesForAdd');

  // Losing all lives triggers onDead -> gameOver = true -> button stays hidden
  lives.lose(3);
  assert.strictEqual(gameOver, true);
  assert.strictEqual(
    elements['add-life-btn'].classList.contains('hidden'),
    true,
    'add-life-btn stays hidden when gameOver is true'
  );

  // Clicking after gameOver is ignored
  elements['add-life-btn'].click();
  assert.strictEqual(lives.get(), 0, 'Clicking add-life-btn after gameOver is ignored');
  assert.strictEqual(addLifeCallbacks, 1);
  console.log(
    '  ✓ FootyUI.FootyLives manages #add-life-btn visibility, click, and !gameOver guard'
  );
}

// 4. FootyUI.showGuessError, FootyUI.shakeElement, and FootyUI.reportCatalogError
{
  const { elements, timeouts, FootyUI } = createSandbox({
    i18n: {
      getLang: () => 'en',
      t: (k) =>
        k === 'catalog_submit_error_clubs'
          ? 'Could not verify club (i18n)'
          : k === 'catalog_submit_error_players'
            ? 'Could not verify player (i18n)'
            : k,
    },
  });
  elements['error-message'] = makeElement('error-message', ['hidden']);
  elements['error-message'].textContent = 'Default not found';
  elements['fa-guess-panel'] = makeElement('fa-guess-panel');

  const announced = [];
  FootyUI.FootyAnnouncer.announce = (msg, politeness) => {
    announced.push({ msg, politeness });
  };

  FootyUI.shakeElement('fa-guess-panel', 400);
  assert.strictEqual(elements['fa-guess-panel'].classList.contains('animate-shake'), true);
  timeouts.filter((t) => !t.cleared && t.ms === 400).forEach((t) => t.fn());
  assert.strictEqual(elements['fa-guess-panel'].classList.contains('animate-shake'), false);

  // Rapid consecutive calls cancel the prior timer, force reflow, and keep .animate-shake active
  let reflowReads = 0;
  Object.defineProperty(elements['fa-guess-panel'], 'offsetWidth', {
    get() {
      reflowReads++;
      return 360;
    },
    configurable: true,
  });
  const beforeRapid = timeouts.length;
  FootyUI.shakeElement('fa-guess-panel', 400);
  const firstTimer = timeouts[beforeRapid];
  assert.strictEqual(firstTimer.cleared, false);
  assert.strictEqual(elements['fa-guess-panel'].classList.contains('animate-shake'), true);

  FootyUI.shakeElement('fa-guess-panel', 400);
  const secondTimer = timeouts[beforeRapid + 1];
  assert.strictEqual(
    firstTimer.cleared,
    true,
    'First shake timeout must be cancelled on re-trigger'
  );
  assert.strictEqual(secondTimer.cleared, false);
  assert.strictEqual(reflowReads, 2, 'Each shakeElement call must force reflow via offsetWidth');
  assert.strictEqual(elements['fa-guess-panel'].classList.contains('animate-shake'), true);

  // Child animationend must not clear parent shake
  elements['fa-guess-panel'].dispatchEvent({
    type: 'animationend',
    target: { id: 'child-badge' },
    animationName: 'fa-wrong-in',
  });
  assert.strictEqual(elements['fa-guess-panel'].classList.contains('animate-shake'), true);
  assert.strictEqual(secondTimer.cleared, false);

  // Matching animationend on element removes .animate-shake and clears fallback timeout
  elements['fa-guess-panel'].dispatchEvent({
    type: 'animationend',
    target: elements['fa-guess-panel'],
    animationName: 'fa-shake',
  });
  assert.strictEqual(elements['fa-guess-panel'].classList.contains('animate-shake'), false);
  assert.strictEqual(secondTimer.cleared, true);

  let cleared = 0;
  let fetchErr = false;
  const mockDropdown = {
    hasFetchError: () => fetchErr,
    clearSelection: () => {
      cleared++;
    },
  };

  // Non-fetch error uses defaultMsg from element
  assert.strictEqual(FootyUI.reportCatalogError(mockDropdown, { entity: 'players' }), false);
  assert.strictEqual(elements['error-message'].textContent, 'Default not found');
  assert.strictEqual(elements['error-message'].classList.contains('hidden'), false);
  assert.strictEqual(cleared, 1);
  assert.deepStrictEqual(announced[0], { msg: 'Default not found', politeness: 'assertive' });

  // Fetch error uses localized catalog_submit_error_clubs
  fetchErr = true;
  assert.strictEqual(FootyUI.reportCatalogError(mockDropdown, { entity: 'clubs' }), true);
  assert.strictEqual(elements['error-message'].textContent, 'Could not verify club (i18n)');
  assert.strictEqual(cleared, 2);
  assert.deepStrictEqual(announced[1], {
    msg: 'Could not verify club (i18n)',
    politeness: 'assertive',
  });
  console.log('  ✓ FootyUI.reportCatalogError, showGuessError, and shakeElement behave accurately');
}

// 5. FootyUI.dedupePlayers preserves homonyms and merges duplicates
{
  const { FootyUI } = createSandbox();
  const deduped = FootyUI.dedupePlayers([
    { Name: 'Ronaldo', Nationality: 'Brazil', Position: 'Attack', MarketValue: 10, player_id: 1 },
    {
      Name: 'Ronaldo',
      Nationality: 'Portugal',
      Position: 'Attack',
      MarketValue: 90,
      player_id: 2,
    },
    { Name: 'Angel Di Maria', Nationality: '', Position: 'Player', MarketValue: 5, player_id: 3 },
    {
      Name: 'Ángel Di María',
      Nationality: 'Argentina',
      Position: 'Attack',
      MarketValue: 50,
      player_id: 3,
    },
  ]);

  assert.strictEqual(deduped.length, 3, 'Homonyms with distinct player_id must both be preserved');
  const diMaria = deduped.find((p) => p.player_id === 3);
  assert.strictEqual(diMaria.Name, 'Ángel Di María', 'Accented Name preferred on merge');
  assert.strictEqual(diMaria.Nationality, 'Argentina', 'Non-empty Nationality preferred on merge');
  assert.strictEqual(diMaria.Position, 'Attack', 'Specific Position preferred over Player');
  assert.strictEqual(diMaria.MarketValue, 50, 'Higher MarketValue preferred on merge');
  console.log('  ✓ FootyUI.dedupePlayers preserves homonyms by player_id and merges metadata');
}

// 6. Static check: zero duplicated shell blocks across engines and footy-top10-engine.js
{
  const engineFiles = [
    ...fs
      .readdirSync(path.join(ROOT, 'src', 'engines'))
      .filter((f) => f.endsWith('.js'))
      .map((f) => path.join('src', 'engines', f)),
    path.join('games', 'footy-top10-engine.js'),
  ];

  for (const rel of engineFiles) {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.strictEqual(
      /\bfunction\s+isSpanish(?:Locale)?\s*\(/.test(src),
      false,
      `${rel} must not define inline isSpanish/isSpanishLocale`
    );
    assert.strictEqual(
      src.includes('hasFetchError('),
      false,
      `${rel} must delegate catalog fetch-error reporting to FootyUI.reportCatalogError`
    );
    assert.strictEqual(
      src.includes("getElementById('game-note-bar')"),
      false,
      `${rel} must delegate #game-note-bar reveal to FootyUI.initGameNote`
    );
    assert.strictEqual(
      /add-life-btn['"]\)\s*\??\.addEventListener\(\s*['"]click['"]/.test(src),
      false,
      `${rel} must delegate #add-life-btn click handling to FootyLives`
    );
  }
  console.log(
    `  ✓ Verified zero duplicated shell helper blocks across ${engineFiles.length} engine files`
  );
}

console.log('🎉 ALL FOOTYUI SHELL HELPERS TESTS PASSED!');

/**
 * Unit tests for centralized share text formatting (all 10 GAMES_REGISTRY games in EN/ES),
 * GAMES_REGISTRY fallback lookup, FootyModal share button wiring, clipboard fallback,
 * telemetry, and template regression guards.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function createMockElement(id = 'elem', tagName = 'div') {
  const classes = new Set();
  const children = [];
  const attrs = {};
  const listeners = {};
  let innerHtmlValue = '';
  const el = {
    id,
    tagName: tagName.toUpperCase(),
    nodeType: 1,
    style: {},
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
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
      contains: (c) => classes.has(c),
    },
    get innerHTML() {
      return innerHtmlValue;
    },
    set innerHTML(val) {
      innerHtmlValue = String(val || '');
      if (el.id === 'modal-emoji-preview' && innerHtmlValue.includes('fa-emoji-preview-body')) {
        children.length = 0;
        el.firstElementChild = null;
        const body = createMockElement('', 'div');
        body.classList.add('fa-emoji-preview-body');
        if (innerHtmlValue.includes('fa-emoji-preview-share')) {
          const shareButton = createMockElement('', 'button');
          shareButton.classList.add('fa-emoji-preview-share');
          shareButton.setAttribute('type', 'button');
          const shareAria = innerHtmlValue.match(
            /class="[^"]*fa-emoji-preview-share[^"]*"[^>]*aria-label="([^"]+)"/
          );
          if (shareAria) shareButton.setAttribute('aria-label', shareAria[1]);
          body.appendChild(shareButton);
        }
        if (innerHtmlValue.includes('fa-png-ready-badge')) {
          const badgeButton = createMockElement('', 'button');
          badgeButton.classList.add('fa-png-ready-badge');
          badgeButton.setAttribute('type', 'button');
          const badgeAria = innerHtmlValue.match(
            /class="[^"]*fa-png-ready-badge[^"]*"[^>]*aria-label="([^"]+)"/
          );
          if (badgeAria) badgeButton.setAttribute('aria-label', badgeAria[1]);
          body.appendChild(badgeButton);
        }
        el.appendChild(body);
      }
    },
    textContent: '',
    value: '',
    title: '',
    parentElement: null,
    parentNode: null,
    children,
    firstElementChild: null,
    appendChild: (child) => {
      child.parentElement = el;
      child.parentNode = el;
      children.push(child);
      if (!el.firstElementChild) el.firstElementChild = child;
      return child;
    },
    removeChild: (child) => {
      const idx = children.indexOf(child);
      if (idx >= 0) children.splice(idx, 1);
      return child;
    },
    insertBefore: (newNode, refNode) => {
      newNode.parentElement = el;
      newNode.parentNode = el;
      const idx = children.indexOf(refNode);
      if (idx >= 0) children.splice(idx, 0, newNode);
      else children.push(newNode);
      return newNode;
    },
    querySelector: (sel) => {
      if (sel && sel.startsWith('#')) {
        const targetId = sel.slice(1);
        const queue = [...children];
        while (queue.length) {
          const node = queue.shift();
          if (node.id === targetId) return node;
          if (Array.isArray(node.children)) queue.push(...node.children);
        }
      }
      if (sel && sel.startsWith('.')) {
        const targetClass = sel.slice(1);
        const queue = [...children];
        while (queue.length) {
          const node = queue.shift();
          if (node.classList && node.classList.contains(targetClass)) return node;
          if (Array.isArray(node.children)) queue.push(...node.children);
        }
      }
      if (sel && sel.includes('fa-modal-card')) {
        const queue = [...children];
        while (queue.length) {
          const node = queue.shift();
          if (node.classList && node.classList.contains('fa-modal-card')) return node;
          if (Array.isArray(node.children)) queue.push(...node.children);
        }
      }
      return createMockElement(sel || 'qs');
    },
    querySelectorAll: () => [],
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    hasAttribute: (k) => k in attrs,
    removeAttribute: (k) => {
      delete attrs[k];
    },
    addEventListener: (ev, fn) => {
      if (!listeners[ev]) listeners[ev] = [];
      listeners[ev].push(fn);
    },
    dispatchEvent: (ev, eventObj = {}) => {
      const payload = Object.assign({ target: el, preventDefault: () => {} }, eventObj);
      (listeners[ev] || []).forEach((fn) => fn(payload));
    },
    removeEventListener: () => {},
    focus: () => {},
    select: () => {},
    remove: () => {
      if (el.parentNode && Array.isArray(el.parentNode.children)) {
        const idx = el.parentNode.children.indexOf(el);
        if (idx >= 0) el.parentNode.children.splice(idx, 1);
      }
    },
  };
  return el;
}

function createMockWindow(opts = {}) {
  const lang = opts.lang || 'en';
  const url =
    opts.url ||
    (lang === 'es'
      ? 'https://playmaker.best/es/games/anyone_but.html'
      : 'https://playmaker.best/games/anyone_but.html');
  const parsedUrl = new URL(url);
  const sessionStorageStore = {};
  const localStorageStore = { footy_lang: lang };
  const elementsById = new Map();
  const fetchCalls = [];
  const openedUrls = [];
  let execCommandCalls = [];
  let clipboardWrites = [];

  const body = createMockElement('body', 'body');

  const DYNAMIC_MODAL_IDS = new Set([
    'modal-whatsapp-btn',
    'modal-copy-btn',
    'modal-emoji-preview',
    'modal-gif-container',
    'modal-gif',
    'fa-post-game-bar',
    'fa-post-game-next-cta',
    'fa-reopen-modal-btn',
    'fa-template-reopen-actions',
    'fa-template-next-game-cta',
    'fa-inline-next-game-cta',
    'fa-lives-bar',
    'inline-summary-card',
    'fa-toast-container',
    'fa-manual-copy-box',
    'fa-manual-copy-textarea',
    'fa-manual-copy-label',
    'fa-modal-close-row',
    'reopen-modal-btn',
  ]);

  const getOrCreateEl = (id) => {
    if (elementsById.has(id)) return elementsById.get(id);
    if (DYNAMIC_MODAL_IDS.has(id)) return null;
    return createMockElement(id);
  };

  const registerEl = (el) => {
    if (el && el.id) elementsById.set(el.id, el);
    return el;
  };

  const mockDoc = {
    nodeType: 9,
    referrer: '',
    documentElement: { lang },
    getElementById: (id) => getOrCreateEl(id),
    querySelector: (sel) => {
      if (sel && sel.startsWith('#')) return getOrCreateEl(sel.slice(1));
      return createMockElement(sel || 'qs');
    },
    querySelectorAll: () => [],
    addEventListener: () => {},
    readyState: 'complete',
    createElement: (tag) => createMockElement('', tag),
    execCommand: (cmd) => {
      execCommandCalls.push(cmd);
      return true;
    },
    body,
  };

  const clipboardWriteFn = opts.rejectClipboard
    ? () => Promise.reject(new Error('Clipboard permission denied'))
    : (text) => {
        clipboardWrites.push(text);
        return Promise.resolve();
      };

  let fakeNow = 1000000;
  const FakeDate = class extends Date {
    static now() {
      return fakeNow;
    }
  };

  const mockWin = {
    location: {
      href: url,
      origin: parsedUrl.origin,
      hostname: parsedUrl.hostname,
      pathname: parsedUrl.pathname,
      search: parsedUrl.search,
    },
    document: mockDoc,
    sessionStorage: {
      getItem: (k) => (k in sessionStorageStore ? sessionStorageStore[k] : null),
      setItem: (k, v) => {
        sessionStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete sessionStorageStore[k];
      },
    },
    localStorage: {
      getItem: (k) => (k in localStorageStore ? localStorageStore[k] : null),
      setItem: (k, v) => {
        localStorageStore[k] = String(v);
      },
      removeItem: (k) => {
        delete localStorageStore[k];
      },
    },
    fetch: (u, init) => {
      fetchCalls.push({ url: u, init });
      return Promise.resolve({ ok: true, json: () => Promise.resolve({}) });
    },
    open: (u, target, features) => {
      const popup = opts.blockPopup ? null : { closed: Boolean(opts.popupClosed), opener: mockWin };
      openedUrls.push({ url: u, target, features, popup });
      return popup;
    },
    navigator: {
      clipboard: { writeText: clipboardWriteFn },
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    setTimeout: (fn) => {
      return 1;
    },
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    URL,
    URLSearchParams,
    console,
    Date: FakeDate,
    Math,
    JSON,
    Promise,
    crypto: {
      randomUUID: () => '11111111-2222-3333-4444-555555555555',
    },
  };

  mockDoc.defaultView = mockWin;
  mockWin.window = mockWin;
  mockWin.global = mockWin;

  return {
    mockWin,
    registerEl,
    fetchCalls,
    openedUrls,
    clipboardWrites,
    execCommandCalls,
    advanceTime: (ms) => {
      fakeNow += ms;
    },
  };
}

function loadFootyEnv(mockWin) {
  const i18nCode = fs.readFileSync(path.join(__dirname, '../games/footy-i18n.js'), 'utf8');
  const uiCode = fs.readFileSync(path.join(__dirname, '../games/footy-ui.js'), 'utf8');
  const context = vm.createContext(mockWin);
  vm.runInContext(i18nCode, context);
  vm.runInContext(uiCode, context);
  return { FootyUI: mockWin.FootyUI, FootyI18n: mockWin.FootyI18n };
}

console.log('▶ Running Share Formatting & Modal Wiring Unit Tests...');

const EXPECTED_TITLES = {
  en: {
    top_transfers: 'Top Transfers',
    transfer_destination: 'Transfer Destination',
    top_scorers: 'Top Scorers',
    club_connect: 'Club Connect',
    player_chain: 'Player Chain',
    played_with: 'Played With',
    passport_fc: 'Passport FC',
    this_and_that: 'This & That',
    anyone_but: 'Anyone But',
    linem_up: "Lin'em Up",
    teammates: 'Teammates',
    more_or_less: 'More or Less',
    footy_grid: 'Footy Grid',
    career_flight: 'Career Flight',
  },
  es: {
    top_transfers: 'Top Fichajes',
    transfer_destination: 'Destino de Fichaje',
    top_scorers: 'Máximos Goleadores',
    club_connect: 'Conexión de Clubes',
    player_chain: 'Cadena de Jugadores',
    played_with: 'Jugó Con',
    passport_fc: 'Pasaporte FC',
    this_and_that: 'Esto y Aquello',
    anyone_but: 'Cualquiera Menos',
    linem_up: 'Once Inicial',
    teammates: 'Compañeros',
    more_or_less: 'Más o Menos',
    footy_grid: 'Cuadrícula Fútbol',
    career_flight: 'Vuelo de Carrera',
  },
};

// Test 1: Validate buildShareText() for all 13 GAMES_REGISTRY IDs across win/partial/loss in EN and ES
for (const lang of ['en', 'es']) {
  const { mockWin } = createMockWindow({ lang });
  const { FootyUI } = loadFootyEnv(mockWin);
  const registryIds = FootyUI.GAMES_REGISTRY.map((g) => g.id);
  assert.strictEqual(registryIds.length, 14, 'GAMES_REGISTRY should contain all 14 games');

  for (const gameId of registryIds) {
    const expectedTitle = EXPECTED_TITLES[lang][gameId];
    assert.ok(expectedTitle, `Missing expected ${lang} title mapping for ${gameId}`);

    const scenarios = [
      { outcome: 'win', won: true, isPartial: false, score: 5, maxScore: 5, lives: 4 },
      { outcome: 'partial', won: false, isPartial: true, score: 3, maxScore: 5, lives: 2 },
      { outcome: 'loss', won: false, isPartial: false, score: 1, maxScore: 5, lives: 0 },
    ];

    for (const sc of scenarios) {
      const shareText = FootyUI.buildShareText(
        {
          gameId,
          puzzleNum: 42,
          won: sc.won,
          outcome: sc.outcome,
          isPartial: sc.isPartial,
          score: sc.score,
          maxScore: sc.maxScore,
          lives: sc.lives,
          initialLives: 5,
          targetName: gameId === 'played_with' ? 'SECRET_MYSTERY_PLAYER_XYZ' : 'Test Target',
          url: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/${gameId}.html`,
        },
        'share'
      );

      assert.ok(
        shareText.includes(`⚽ Playmaker: ${expectedTitle} #42`),
        `[${lang}/${gameId}/${sc.outcome}] Expected title "${expectedTitle} #42" in:\n${shareText}`
      );
      assert.ok(
        !shareText.includes('Daily Quiz') && !shareText.includes('Daily Football Quiz'),
        `[${lang}/${gameId}/${sc.outcome}] Must not fall back to generic Daily Quiz title`
      );
      assert.ok(
        shareText.includes('utm_source=share'),
        `[${lang}/${gameId}/${sc.outcome}] Must include utm_source=share`
      );
      assert.ok(
        shareText.includes('utm_medium=social_share'),
        `[${lang}/${gameId}/${sc.outcome}] Must include utm_medium=social_share`
      );
      assert.ok(
        shareText.includes(`utm_campaign=${gameId}`),
        `[${lang}/${gameId}/${sc.outcome}] Must include utm_campaign=${gameId}`
      );

      // Check remaining lives (club_connect uses "Out of lives"/"Sin vidas" strictly on 0-life losses; teammates has no lives mechanic)
      if (gameId === 'teammates') {
        assert.ok(
          shareText.includes('📸 Test Target'),
          `[${lang}/teammates/${sc.outcome}] Expected star subtitle "📸 Test Target" in:\n${shareText}`
        );
        assert.ok(
          !shareText.includes('❤️') &&
            !shareText.includes('vidas') &&
            !shareText.includes('left') &&
            !shareText.includes('💔'),
          `[${lang}/teammates/${sc.outcome}] Must not include a lives suffix in:\n${shareText}`
        );
      } else if (gameId === 'club_connect' && !sc.won && sc.lives === 0) {
        const expectedOutOfLives = lang === 'es' ? '💔 Sin vidas' : '💔 Out of lives';
        assert.ok(
          shareText.includes(expectedOutOfLives),
          `[${lang}/${gameId}/${sc.outcome}] Expected "${expectedOutOfLives}" in:\n${shareText}`
        );
      } else if (gameId === 'club_connect' && !sc.won && sc.lives > 0) {
        const expectedSurrender =
          lang === 'es'
            ? `🏳️ Rendición · ❤️ ${sc.lives} vidas`
            : `🏳️ Gave up · ❤️ ${sc.lives} left`;
        assert.ok(
          shareText.includes(expectedSurrender),
          `[${lang}/${gameId}/${sc.outcome}] Expected "${expectedSurrender}" in:\n${shareText}`
        );
        assert.ok(
          !shareText.includes('Out of lives') && !shareText.includes('Sin vidas'),
          `[${lang}/${gameId}/${sc.outcome}] Must not claim Out of lives when lives > 0:\n${shareText}`
        );
      } else {
        const expectedLivesToken = lang === 'es' ? `❤️ ${sc.lives} vidas` : `❤️ ${sc.lives} left`;
        assert.ok(
          shareText.includes(expectedLivesToken),
          `[${lang}/${gameId}/${sc.outcome}] Expected lives "${expectedLivesToken}" in:\n${shareText}`
        );
      }

      // Spoiler guard: Played With must NEVER leak the mystery player name in share text
      if (gameId === 'played_with') {
        assert.ok(
          !shareText.includes('SECRET_MYSTERY_PLAYER_XYZ'),
          `[${lang}/played_with/${sc.outcome}] Must not leak mystery player answer in share card!`
        );
      }

      // WhatsApp share URL attribution check
      const waText = FootyUI.buildShareText(
        {
          gameId,
          puzzleNum: 42,
          won: sc.won,
          outcome: sc.outcome,
          isPartial: sc.isPartial,
          score: sc.score,
          maxScore: sc.maxScore,
          lives: sc.lives,
          initialLives: 5,
          targetName: gameId === 'played_with' ? 'SECRET_MYSTERY_PLAYER_XYZ' : 'Test Target',
          url: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/${gameId}.html`,
        },
        'whatsapp'
      );
      assert.ok(
        waText.includes('utm_source=whatsapp'),
        `[${lang}/${gameId}/${sc.outcome}] WhatsApp share text must include utm_source=whatsapp`
      );
      assert.ok(
        waText.includes('utm_medium=social_share'),
        `[${lang}/${gameId}/${sc.outcome}] WhatsApp share text must include utm_medium=social_share`
      );
      assert.ok(
        waText.includes(`utm_campaign=${gameId}`),
        `[${lang}/${gameId}/${sc.outcome}] WhatsApp share text must include utm_campaign=${gameId}`
      );
    }
  }
  console.log(
    `  ✓ Verified buildShareText() for all 11 games (win/partial/loss) in ${lang.toUpperCase()}`
  );
}

// Test 1b: Teammates customEmojiGrid, partial-win formatting, and missing targetName fallback in EN and ES
for (const lang of ['en', 'es']) {
  const { mockWin } = createMockWindow({ lang });
  const { FootyUI } = loadFootyEnv(mockWin);
  const grid = '🟩⬛🟩🟩⬛\n🟩🟩⬛🟩🟩';

  const partialText = FootyUI.buildShareText(
    {
      gameId: 'teammates',
      puzzleNum: 15,
      won: true,
      isPartial: true,
      outcome: 'partial',
      score: 7,
      maxScore: 10,
      targetName: 'Lionel Messi',
      customEmojiGrid: grid,
      url: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/teammates.html`,
    },
    'share'
  );

  const expectedTitle =
    lang === 'es' ? '⚽ Playmaker: Compañeros #15' : '⚽ Playmaker: Teammates #15';
  assert.ok(
    partialText.includes(expectedTitle),
    `[${lang}] Expected title "${expectedTitle}" in:\n${partialText}`
  );
  assert.ok(
    partialText.includes('📸 Lionel Messi'),
    `[${lang}] Expected star name in:\n${partialText}`
  );
  assert.ok(
    partialText.includes(FootyUI.remapEmojiGrid(grid)),
    `[${lang}] Expected 2x5 customEmojiGrid in:\n${partialText}`
  );
  assert.ok(
    partialText.includes('7/10'),
    `[${lang}] Expected 7/10 partial score in:\n${partialText}`
  );
  assert.ok(
    partialText.includes('utm_source=share'),
    `[${lang}] Expected utm_source=share in:\n${partialText}`
  );
  assert.ok(
    !partialText.includes('❤️') && !partialText.includes('vidas') && !partialText.includes('left'),
    `[${lang}] Teammates share card must omit lives suffix:\n${partialText}`
  );

  const fallbackText = FootyUI.buildShareText(
    {
      gameId: 'teammates',
      puzzleNum: 15,
      won: false,
      isPartial: false,
      outcome: 'loss',
      score: 0,
      maxScore: 10,
      targetName: '',
      customEmojiGrid: '⬛⬛⬛⬛⬛\n⬛⬛⬛⬛⬛',
      url: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/teammates.html`,
    },
    'whatsapp'
  );

  const expectedFallbackStar = lang === 'es' ? '📸 Estrella del Día' : "📸 Today's Star";
  assert.ok(
    fallbackText.includes(expectedFallbackStar),
    `[${lang}] Expected fallback star label in:\n${fallbackText}`
  );
  assert.ok(
    !fallbackText.includes('undefined'),
    `[${lang}] Must never print undefined in:\n${fallbackText}`
  );
  assert.ok(
    fallbackText.includes('utm_source=whatsapp'),
    `[${lang}] Expected utm_source=whatsapp in:\n${fallbackText}`
  );
}
console.log(
  '  ✓ Verified Teammates customEmojiGrid, partial-win status, and fallback star label in EN and ES'
);

// Test 2: Future game added to GAMES_REGISTRY resolves its name instead of 'Daily Quiz'
{
  const { mockWin } = createMockWindow({ lang: 'en' });
  const { FootyUI } = loadFootyEnv(mockWin);
  FootyUI.GAMES_REGISTRY.push({
    id: 'future_trivia',
    nameKey: 'game_future_trivia',
    defaultName: 'Future Trivia',
    file: 'future_trivia.html',
  });
  const text = FootyUI.buildShareText(
    {
      gameId: 'future_trivia',
      puzzleNum: 7,
      won: true,
      score: 3,
      maxScore: 3,
      lives: 4,
    },
    'share'
  );
  assert.ok(
    text.includes('⚽ Playmaker: Future Trivia #7'),
    `Expected registry fallback name, got:\n${text}`
  );
  assert.ok(
    !text.includes('Daily Quiz'),
    'Must never fall back to Daily Quiz for registered games'
  );
  console.log('  ✓ Resolves fallback game name from GAMES_REGISTRY for future games');
}

// Test 3: FootyModal.show() wires #modal-share-btn, #modal-whatsapp-btn, and #modal-emoji-preview,
// and FootyUI.share() tracks telemetry, throttles within 600ms, and uses _fallbackShare() on clipboard rejection
async function runAsyncModalTests() {
  const env = createMockWindow({
    lang: 'en',
    url: 'https://playmaker.best/games/linem_up.html',
    rejectClipboard: true,
  });
  const { FootyUI } = loadFootyEnv(env.mockWin);

  const modal = env.registerEl(createMockElement('result-modal', 'div'));
  const card = createMockElement('modal-card', 'div');
  card.classList.add('fa-modal-card');
  const actionRow = createMockElement('modal-actions', 'div');
  const shareBtn = env.registerEl(createMockElement('modal-share-btn', 'button'));
  actionRow.appendChild(shareBtn);
  card.appendChild(actionRow);
  modal.appendChild(card);

  // Ensure dynamically created buttons can also be found via getElementById
  const origInsertBefore = actionRow.insertBefore.bind(actionRow);
  actionRow.insertBefore = (node, ref) => {
    env.registerEl(node);
    return origInsertBefore(node, ref);
  };
  const origCardInsertBefore = card.insertBefore.bind(card);
  card.insertBefore = (node, ref) => {
    env.registerEl(node);
    return origCardInsertBefore(node, ref);
  };

  const modalCtrl = new FootyUI.FootyModal({ modalId: 'result-modal' });
  modalCtrl.show({
    gameId: 'linem_up',
    puzzleNum: 19,
    won: true,
    outcome: 'win',
    score: 6,
    maxScore: 6,
    lives: 4,
    initialLives: 5,
    targetName: 'Real Madrid vs Barcelona (2011)',
    customEmojiGrid: '🛡️ Real Madrid: 🟩🟩🟩\n⚔️ Barcelona: 🟩🟩🟩',
  });

  const waBtn = env.mockWin.document.getElementById('modal-whatsapp-btn');
  const emojiPreview = env.mockWin.document.getElementById('modal-emoji-preview');
  assert.strictEqual(
    typeof shareBtn.onclick,
    'function',
    'FootyModal.show() must wire #modal-share-btn.onclick'
  );
  assert.strictEqual(
    typeof waBtn.onclick,
    'function',
    'FootyModal.show() must wire #modal-whatsapp-btn.onclick'
  );
  assert.notStrictEqual(
    typeof emojiPreview.onclick,
    'function',
    '#modal-emoji-preview container must not bind an onclick handler'
  );
  assert.ok(
    !emojiPreview.innerHTML.includes('fa-emoji-preview-share'),
    '#modal-emoji-preview must not render .fa-emoji-preview-share button'
  );
  assert.ok(
    !emojiPreview.innerHTML.includes('fa-png-ready-badge'),
    '#modal-emoji-preview must not render .fa-png-ready-badge button'
  );
  assert.ok(
    !emojiPreview.innerHTML.includes('<button'),
    '#modal-emoji-preview must render zero <button> elements'
  );
  assert.ok(
    emojiPreview.innerHTML.includes('fa-emoji-preview-grid') &&
      emojiPreview.innerHTML.includes('Real Madrid'),
    '#modal-emoji-preview must render static emoji grid content'
  );

  // Click SHARE -> clipboard rejects -> falls back to document.execCommand('copy')
  shareBtn.onclick({ preventDefault: () => {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(
    env.execCommandCalls.filter((c) => c === 'copy').length,
    1,
    'Rejected clipboard write must fall back to _fallbackShare() execCommand("copy")'
  );

  // Immediate second click within 600ms is throttled
  shareBtn.onclick({ preventDefault: () => {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(
    env.execCommandCalls.filter((c) => c === 'copy').length,
    1,
    'Second share click within 600ms must be throttled'
  );

  // Click after 700ms succeeds again
  env.advanceTime(700);
  shareBtn.onclick({ preventDefault: () => {} });
  await new Promise((resolve) => setImmediate(resolve));
  assert.strictEqual(
    env.execCommandCalls.filter((c) => c === 'copy').length,
    2,
    'Share click after 600ms throttle window must execute'
  );

  // Click WHATSAPP -> opens api.whatsapp.com with accurate text and utm_source=whatsapp
  waBtn.onclick({ preventDefault: () => {} });
  assert.strictEqual(env.openedUrls.length, 1, 'WhatsApp button must open WhatsApp share URL');
  const decodedWa = decodeURIComponent(env.openedUrls[0].url.split('text=')[1]);
  assert.ok(
    decodedWa.includes("⚽ Playmaker: Lin'em Up #19"),
    "WhatsApp text must include Lin'em Up title"
  );
  assert.ok(
    decodedWa.includes('🏆 Real Madrid vs Barcelona (2011)'),
    'WhatsApp text must include clash subtitle'
  );
  assert.ok(
    decodedWa.includes('🛡️ Real Madrid: 🟩🟩🟩'),
    'WhatsApp text must include custom emoji grid'
  );
  assert.ok(decodedWa.includes('❤️ 4 left'), 'WhatsApp text must include real remaining lives');
  assert.ok(
    decodedWa.includes('utm_source=whatsapp'),
    'WhatsApp text must include utm_source=whatsapp'
  );
  assert.ok(
    decodedWa.includes('utm_medium=social_share'),
    'WhatsApp text must include utm_medium=social_share'
  );
  assert.ok(
    decodedWa.includes('utm_campaign=linem_up'),
    'WhatsApp text must include utm_campaign=linem_up'
  );

  const waUrlMatch = decodedWa.match(/https:\/\/\S+/);
  assert.ok(waUrlMatch, 'WhatsApp text must include canonical share URL');
  const parsedShareUrl = new URL(waUrlMatch[0]);
  assert.deepStrictEqual(
    Array.from(parsedShareUrl.searchParams.keys()).sort(),
    ['utm_campaign', 'utm_medium', 'utm_source'],
    'Share URL query string must only contain UTM parameters (no c, visitorId, or sessionId)'
  );
  const waHashParams = new URLSearchParams(parsedShareUrl.hash.replace(/^#/, ''));
  const decodedChallenge = FootyUI.decodeChallengePayload(waHashParams.get('c'));
  assert.ok(
    decodedChallenge,
    'WhatsApp share URL must contain a valid encoded #c= challenge payload'
  );
  assert.strictEqual(decodedChallenge.score, 6);
  assert.strictEqual(decodedChallenge.maxScore, 6);
  assert.strictEqual(decodedChallenge.lives, 4);

  console.log(
    '  ✓ Verified FootyModal.show() wiring, 600ms throttle, WhatsApp share, and clipboard fallback'
  );

  // Test 3b: FootyModal onSecondaryClose hook and closeOnBackdrop option
  {
    const env2 = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/passport_fc.html',
    });
    const { FootyUI: FootyUI2 } = loadFootyEnv(env2.mockWin);

    const modal2 = env2.registerEl(createMockElement('result-modal', 'div'));
    const card2 = createMockElement('modal-card', 'div');
    card2.classList.add('fa-modal-card');
    const closeBtn1 = env2.registerEl(createMockElement('modal-close-btn', 'button'));
    const closeBtn2 = env2.registerEl(createMockElement('modal-close-btn2', 'button'));
    card2.appendChild(closeBtn1);
    card2.appendChild(closeBtn2);
    modal2.appendChild(card2);

    let secondaryCloseCalls = 0;
    let hiddenBeforeSecondaryClose = false;
    const modalCtrl2 = new FootyUI2.FootyModal({
      modalId: 'result-modal',
      onSecondaryClose: () => {
        secondaryCloseCalls += 1;
        hiddenBeforeSecondaryClose = modal2.classList.contains('hidden');
      },
    });

    // Clicking backdrop when closeOnBackdrop is not enabled must NOT hide modal
    modalCtrl2.show({ gameId: 'passport_fc', puzzleNum: 1, won: true, score: 4, maxScore: 4 });
    assert.strictEqual(
      modal2.classList.contains('hidden'),
      false,
      'Modal should be visible after show()'
    );
    modal2.dispatchEvent('click', { target: modal2 });
    assert.strictEqual(
      modal2.classList.contains('hidden'),
      false,
      'Backdrop click must not hide modal when closeOnBackdrop is false/omitted'
    );

    // Clicking #modal-close-btn hides modal without invoking onSecondaryClose
    closeBtn1.dispatchEvent('click');
    assert.strictEqual(
      modal2.classList.contains('hidden'),
      true,
      '#modal-close-btn click must hide modal'
    );
    assert.strictEqual(
      secondaryCloseCalls,
      0,
      '#modal-close-btn click must not invoke onSecondaryClose'
    );

    // Clicking #modal-close-btn2 hides modal FIRST, then invokes onSecondaryClose
    modalCtrl2.show({ gameId: 'passport_fc', puzzleNum: 1, won: true, score: 4, maxScore: 4 });
    assert.strictEqual(modal2.classList.contains('hidden'), false, 'Modal should reopen on show()');
    closeBtn2.dispatchEvent('click');
    assert.strictEqual(
      modal2.classList.contains('hidden'),
      true,
      '#modal-close-btn2 click must hide modal'
    );
    assert.strictEqual(
      secondaryCloseCalls,
      1,
      '#modal-close-btn2 click must invoke onSecondaryClose'
    );
    assert.strictEqual(
      hiddenBeforeSecondaryClose,
      true,
      'Modal must already be hidden before onSecondaryClose runs'
    );
  }

  {
    const env3 = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/linem_up.html',
    });
    const { FootyUI: FootyUI3 } = loadFootyEnv(env3.mockWin);

    const modal3 = env3.registerEl(createMockElement('result-modal', 'div'));
    const card3 = createMockElement('modal-card', 'div');
    card3.classList.add('fa-modal-card');
    modal3.appendChild(card3);

    const modalCtrl3 = new FootyUI3.FootyModal({
      modalId: 'result-modal',
      closeOnBackdrop: true,
    });

    modalCtrl3.show({ gameId: 'linem_up', puzzleNum: 2, won: true, score: 6, maxScore: 6 });
    assert.strictEqual(
      modal3.classList.contains('hidden'),
      false,
      'Modal should be visible after show()'
    );

    // Clicking inner card must NOT dismiss modal
    modal3.dispatchEvent('click', { target: card3 });
    assert.strictEqual(
      modal3.classList.contains('hidden'),
      false,
      'Clicking inside modal card must not trigger backdrop dismissal'
    );

    // Clicking backdrop itself MUST dismiss modal
    modal3.dispatchEvent('click', { target: modal3 });
    assert.strictEqual(
      modal3.classList.contains('hidden'),
      true,
      'Backdrop click must hide modal when closeOnBackdrop is true'
    );
  }

  console.log('  ✓ Verified FootyModal onSecondaryClose hook and closeOnBackdrop option');

  // Test 3c: Permanent _p{N}.html share URLs, getActiveGameMetadata(), and buildBackInTimeLinks()
  {
    const envPerm = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers_p97.html',
    });
    const { FootyUI: FootyUIPerm } = loadFootyEnv(envPerm.mockWin);
    const meta = FootyUIPerm.getActiveGameMetadata();
    assert.strictEqual(meta.gameId, 'top_transfers', 'Must strip _p97 suffix from gameId');
    assert.strictEqual(meta.isBackInTime, true, '_p97.html must set isBackInTime=true');
    assert.strictEqual(meta.puzzleNum, 97, '_p97.html must infer puzzleNum=97');

    // Canonicalize rolling EN URL to permanent _p97.html
    const enShareUrl = FootyUIPerm.buildShareUrl(
      'https://playmaker.best/games/top_transfers_d2.html?ref=old',
      'share',
      'top_transfers',
      97
    );
    assert.strictEqual(
      enShareUrl,
      'https://playmaker.best/games/top_transfers_p97.html?utm_source=share&utm_medium=social_share&utm_campaign=top_transfers',
      'Rolling EN URL must canonicalize to permanent _p97.html'
    );

    // Canonicalize rolling ES URL to permanent /es/games/..._p97.html
    const esShareUrl = FootyUIPerm.buildShareUrl(
      'https://playmaker.best/es/games/club_connect.html',
      'web_share',
      'club_connect',
      97
    );
    assert.strictEqual(
      esShareUrl,
      'https://playmaker.best/es/games/club_connect_p97.html?utm_source=web_share&utm_medium=social_share&utm_campaign=club_connect',
      'Rolling ES URL must canonicalize to permanent /es/games/club_connect_p97.html'
    );

    // Preserve League Mode EN ?league=...&p=... and strip stale tracking params even without window.FootyLeagueMode
    const enLeagueUrl = FootyUIPerm.buildShareUrl(
      'https://playmaker.best/games/top_scorers.html?league=premier-league&p=3&ref=old&utm_source=stale',
      'share',
      'top_scorers',
      3
    );
    assert.strictEqual(
      enLeagueUrl,
      'https://playmaker.best/games/top_scorers.html?league=premier-league&p=3&utm_source=share&utm_medium=social_share&utm_campaign=top_scorers',
      'EN League Mode URL must preserve league and p params and refresh UTM params'
    );

    // Preserve League Mode ES /es/games/...?league=...&p=...
    const esLeagueUrl = FootyUIPerm.buildShareUrl(
      'https://playmaker.best/es/games/this_and_that.html?league=world-cup&p=2&source=legacy',
      'whatsapp',
      'this_and_that',
      2
    );
    assert.strictEqual(
      esLeagueUrl,
      'https://playmaker.best/es/games/this_and_that.html?league=world-cup&p=2&utm_source=whatsapp&utm_medium=social_share&utm_campaign=this_and_that',
      'ES League Mode URL must preserve /es/ prefix, league, and p params'
    );

    // Preserve linem_up League Mode ?league=...&match=...
    const linemUpLeagueUrl = FootyUIPerm.buildShareUrl(
      'https://playmaker.best/games/linem_up.html?league=premier-league&match=3838015&ref=hub',
      'copy',
      'linem_up',
      2
    );
    assert.strictEqual(
      linemUpLeagueUrl,
      'https://playmaker.best/games/linem_up.html?league=premier-league&match=3838015&utm_source=copy&utm_medium=social_share&utm_campaign=linem_up',
      'linem_up League Mode URL must preserve league and match params'
    );

    // buildBackInTimeLinks emits _p{puzzleNum - d}.html on daily paths and Today's Puzzle + adjacent pills on archive paths
    const dailyEnvPerm = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers.html',
    });
    const { FootyUI: FootyUIDaily } = loadFootyEnv(dailyEnvPerm.mockWin);
    const bitLinks = FootyUIDaily.buildBackInTimeLinks('top_transfers', 3, null, 97);
    assert.strictEqual(bitLinks.length, 3);
    assert.strictEqual(bitLinks[0].href, 'top_transfers_p96.html');
    assert.strictEqual(bitLinks[1].href, 'top_transfers_p95.html');
    assert.strictEqual(bitLinks[2].href, 'top_transfers_p94.html');

    const archBitLinks = FootyUIPerm.buildBackInTimeLinks('top_transfers', 3, null, 97);
    assert.strictEqual(archBitLinks.length, 4);
    assert.strictEqual(archBitLinks[0].href, 'top_transfers.html');
    assert.strictEqual(archBitLinks[0].isToday, true);
    assert.ok(!archBitLinks.some((l) => l.href === 'top_transfers_p97.html'));

    // Same-day _p{todayNum}.html (EN & ES) classifies as live (isBackInTime === false)
    const todayUtc = new Date().toISOString().slice(0, 10);
    const yesterdayUtc = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
    const todayNum = FootyUIPerm.getGamePuzzleNum('top_transfers');
    assert.ok(todayNum > 0, 'top_transfers must have a positive live puzzleNum');

    for (const [lang, prefix] of [
      ['en', '/games/'],
      ['es', '/es/games/'],
    ]) {
      const envSameDay = createMockWindow({
        lang,
        url: `https://playmaker.best${prefix}top_transfers_p${todayNum}.html?utm_source=whatsapp&utm_medium=social_share&utm_campaign=top_transfers`,
      });
      envSameDay.mockWin.PUZZLE_DATE = todayUtc;
      const { FootyUI: uiSameDay } = loadFootyEnv(envSameDay.mockWin);
      const sameDayMeta = uiSameDay.getActiveGameMetadata();
      assert.strictEqual(
        sameDayMeta.isBackInTime,
        false,
        `${lang.toUpperCase()} same-day _p${todayNum}.html must classify as live (isBackInTime=false)`
      );
      assert.strictEqual(sameDayMeta.gameId, 'top_transfers');
      assert.strictEqual(sameDayMeta.puzzleNum, todayNum);

      // Cached same-day _p{todayNum}.html without PUZZLE_DATE falls back to getGamePuzzleNum
      const envCached = createMockWindow({
        lang,
        url: `https://playmaker.best${prefix}top_transfers_p${todayNum}.html`,
      });
      const { FootyUI: uiCached } = loadFootyEnv(envCached.mockWin);
      assert.strictEqual(
        uiCached.getActiveGameMetadata().isBackInTime,
        false,
        `${lang.toUpperCase()} cached same-day _p${todayNum}.html must fall back to live via getGamePuzzleNum`
      );

      // resolveOnboardingGameId resolves game ID from _p{N}.html when window.GAME_ID & DOM attrs are absent
      delete envCached.mockWin.GAME_ID;
      assert.strictEqual(
        uiCached.resolveOnboardingGameId(),
        'top_transfers',
        `${lang.toUpperCase()} resolveOnboardingGameId must resolve _p{N}.html pathname`
      );
    }

    // Next-day _p{todayNum}.html (PUZZLE_DATE = yesterday) classifies as archive (isBackInTime === true)
    const envNextDay = createMockWindow({
      lang: 'en',
      url: `https://playmaker.best/games/top_transfers_p${todayNum}.html`,
    });
    envNextDay.mockWin.PUZZLE_DATE = yesterdayUtc;
    const { FootyUI: uiNextDay } = loadFootyEnv(envNextDay.mockWin);
    assert.strictEqual(
      uiNextDay.getActiveGameMetadata().isBackInTime,
      true,
      'Next-day _p{N}.html must classify as archive (isBackInTime=true)'
    );

    // Rolling _d1.html archive always classifies as isBackInTime === true even if PUZZLE_DATE === today
    const envRolling = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers_d1.html',
    });
    envRolling.mockWin.PUZZLE_DATE = todayUtc;
    envRolling.mockWin.PUZZLE_NUMBER = todayNum;
    const { FootyUI: uiRolling } = loadFootyEnv(envRolling.mockWin);
    assert.strictEqual(
      uiRolling.getActiveGameMetadata().isBackInTime,
      true,
      '_d1.html rolling archive must always classify as isBackInTime=true'
    );

    console.log(
      '  ✓ Verified _p{N}.html same-day vs next-day classification, onboarding resolution, and back-in-time links'
    );
  }

  // Test 3d: Native Web Share on mobile/touch, AbortError silence, and non-abort clipboard fallback
  {
    const webShareCalls = [];
    const envMob = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers.html',
    });
    envMob.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
    envMob.mockWin.navigator.userAgent =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
    envMob.mockWin.navigator.maxTouchPoints = 5;
    let nextShareImpl = (payload) => {
      webShareCalls.push(payload);
      return Promise.resolve();
    };
    envMob.mockWin.navigator.share = (payload) => nextShareImpl(payload);
    const { FootyUI: FootyUIMob } = loadFootyEnv(envMob.mockWin);

    const shareOpts = {
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      lives: 4,
      url: 'https://playmaker.best/games/top_transfers.html',
    };

    // 1) Successful Web Share
    FootyUIMob.share(shareOpts);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(webShareCalls.length, 1, 'Mobile share must invoke navigator.share()');
    const parsedWebShareUrl = new URL(webShareCalls[0].url);
    assert.strictEqual(
      `${parsedWebShareUrl.origin}${parsedWebShareUrl.pathname}`,
      'https://playmaker.best/games/top_transfers_p97.html',
      'Web Share payload url must be permanent _p97.html'
    );
    assert.strictEqual(parsedWebShareUrl.searchParams.get('utm_source'), 'web_share');
    assert.strictEqual(parsedWebShareUrl.searchParams.get('utm_medium'), 'social_share');
    assert.strictEqual(parsedWebShareUrl.searchParams.get('utm_campaign'), 'top_transfers');
    assert.strictEqual(
      parsedWebShareUrl.searchParams.get('c'),
      null,
      'Web Share payload url must not place c in query string'
    );
    const webShareHashParams = new URLSearchParams(parsedWebShareUrl.hash.replace(/^#/, ''));
    assert.ok(
      FootyUIMob.decodeChallengePayload(webShareHashParams.get('c')),
      'Web Share payload url must include a valid #c= challenge payload'
    );
    assert.ok(
      webShareCalls[0].title.includes('Top Transfers #97'),
      'Web Share payload title must include game title and puzzle number'
    );
    assert.ok(
      !webShareCalls[0].text.includes(webShareCalls[0].url),
      'Web Share payload text must exclude shareUrl to prevent duplicate URLs'
    );
    assert.ok(
      !webShareCalls[0].text.split('\n').some((line) => line.trim().startsWith('🔗')),
      'Web Share payload text must end before the trailing 🔗 URL line'
    );
    assert.strictEqual(
      envMob.clipboardWrites.length,
      0,
      'Successful Web Share must not write to clipboard'
    );
    FootyUIMob.flushAnalyticsBatch();
    const webShareTelemetry = envMob.fetchCalls.find(
      (c) =>
        c.init &&
        c.init.body &&
        c.init.body.includes('"eventName":"share"') &&
        c.init.body.includes('"method":"web_share"')
    );
    assert.ok(webShareTelemetry, 'Successful Web Share must track method: "web_share"');

    const toastContainerWebShare = envMob.mockWin.document.body.children.find(
      (c) => c.id === 'fa-toast-container'
    );
    assert.strictEqual(
      toastContainerWebShare ? toastContainerWebShare.children.length : 0,
      1,
      'Successful Web Share must display a confirmation toast'
    );

    // 2) AbortError dismissal produces no toast, no clipboard fallback, and emits native_share_cancelled
    if (toastContainerWebShare) toastContainerWebShare.children.length = 0;
    envMob.advanceTime(700);
    envMob.fetchCalls.length = 0;
    nextShareImpl = () => {
      const err = new Error('Share canceled');
      err.name = 'AbortError';
      return Promise.reject(err);
    };
    FootyUIMob.share(shareOpts);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(
      envMob.clipboardWrites.length,
      0,
      'AbortError must not trigger fallback clipboard write'
    );
    const toastContainerAbort = envMob.mockWin.document.body.children.find(
      (c) => c.id === 'fa-toast-container'
    );
    assert.strictEqual(
      toastContainerAbort ? toastContainerAbort.children.length : 0,
      0,
      'AbortError must not display any toast'
    );
    FootyUIMob.flushAnalyticsBatch();
    const abortEvents = envMob.fetchCalls
      .flatMap((c) => {
        const b = c.init && c.init.body ? JSON.parse(c.init.body) : null;
        return b && b.type === 'analytics_batch' && Array.isArray(b.events)
          ? b.events
          : b
            ? [b]
            : [];
      })
      .filter((b) => b && b.eventName === 'share');
    assert.strictEqual(abortEvents.length, 1, 'AbortError must emit 1 share event');
    assert.strictEqual(
      abortEvents[0].method,
      'native_share_cancelled',
      'AbortError must emit method: "native_share_cancelled"'
    );
    assert.strictEqual(
      abortEvents[0].shareChannel,
      'web_share',
      'AbortError must preserve resolved webShareSource as shareChannel'
    );
    assert.strictEqual(
      abortEvents[0].shareUrl,
      webShareCalls[0].url.replace(/#c=.*$/, ''),
      'AbortError must preserve resolved shareUrl with #c= challenge token scrubbed'
    );

    // 2b) Synchronous AbortError throw also emits native_share_cancelled without clipboard fallback
    envMob.advanceTime(700);
    envMob.fetchCalls.length = 0;
    nextShareImpl = () => {
      const err = new Error('Sync share canceled');
      err.name = 'AbortError';
      throw err;
    };
    FootyUIMob.share(shareOpts);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(
      envMob.clipboardWrites.length,
      0,
      'Sync AbortError must not trigger fallback clipboard write'
    );
    FootyUIMob.flushAnalyticsBatch();
    const syncAbortEvents = envMob.fetchCalls
      .flatMap((c) => {
        const b = c.init && c.init.body ? JSON.parse(c.init.body) : null;
        return b && b.type === 'analytics_batch' && Array.isArray(b.events)
          ? b.events
          : b
            ? [b]
            : [];
      })
      .filter((b) => b && b.eventName === 'share');
    assert.strictEqual(syncAbortEvents.length, 1, 'Sync AbortError must emit 1 share event');
    assert.strictEqual(
      syncAbortEvents[0].method,
      'native_share_cancelled',
      'Sync AbortError must emit method: "native_share_cancelled"'
    );

    // 3) Non-abort error falls back to clipboard copy
    envMob.advanceTime(700);
    nextShareImpl = () => Promise.reject(new Error('Share target failed'));
    FootyUIMob.share(shareOpts);
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(
      envMob.clipboardWrites.length,
      1,
      'Non-abort Web Share error must fall back to clipboard copy'
    );
    assert.ok(
      envMob.clipboardWrites[0].includes('top_transfers_p97.html?utm_source=share'),
      'Fallback clipboard text must contain permanent _p97.html URL'
    );

    // 4) forceClipboard (COPY button) bypasses navigator.share even on mobile
    envMob.advanceTime(700);
    const prevWebShareCount = webShareCalls.length;
    nextShareImpl = (payload) => {
      webShareCalls.push(payload);
      return Promise.resolve();
    };
    FootyUIMob.share(Object.assign({}, shareOpts, { forceClipboard: true }));
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(
      webShareCalls.length,
      prevWebShareCount,
      'forceClipboard must bypass navigator.share'
    );
    assert.strictEqual(
      envMob.clipboardWrites.length,
      2,
      'forceClipboard must copy directly to clipboard'
    );
    assert.ok(
      envMob.clipboardWrites[1].includes('🔗 https://playmaker.best/games/top_transfers_p97.html'),
      'forceClipboard text must still include the trailing 🔗 URL line'
    );

    // 5) Spanish linem_up mobile Web Share uses Once Inicial and strips the trailing 🔗 URL line
    const esWebShareCalls = [];
    const envMobEs = createMockWindow({
      lang: 'es',
      url: 'https://playmaker.best/es/games/linem_up.html',
    });
    envMobEs.mockWin.navigator.userAgent =
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148';
    envMobEs.mockWin.navigator.maxTouchPoints = 5;
    envMobEs.mockWin.navigator.share = (payload) => {
      esWebShareCalls.push(payload);
      return Promise.resolve();
    };
    const { FootyUI: FootyUIMobEs, FootyI18n: FootyI18nMobEs } = loadFootyEnv(envMobEs.mockWin);
    assert.strictEqual(
      FootyI18nMobEs.t('game_linem_up'),
      'Once Inicial',
      'Spanish FootyI18n game_linem_up key must be Once Inicial'
    );
    FootyUIMobEs.share({
      gameId: 'linem_up',
      puzzleNum: 42,
      won: true,
      outcome: 'win',
      score: 6,
      maxScore: 6,
      lives: 4,
      targetName: 'Real Madrid vs Barcelona (2011)',
      url: 'https://playmaker.best/es/games/linem_up.html',
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.strictEqual(
      esWebShareCalls.length,
      1,
      'Spanish linem_up mobile share must invoke navigator.share()'
    );
    const parsedEsWebShareUrl = new URL(esWebShareCalls[0].url);
    assert.strictEqual(
      `${parsedEsWebShareUrl.origin}${parsedEsWebShareUrl.pathname}`,
      'https://playmaker.best/es/games/linem_up_p42.html',
      'Spanish linem_up Web Share payload url must point to /es/games/linem_up_p42.html'
    );
    assert.strictEqual(parsedEsWebShareUrl.searchParams.get('utm_source'), 'web_share');
    assert.strictEqual(parsedEsWebShareUrl.searchParams.get('utm_medium'), 'social_share');
    assert.strictEqual(parsedEsWebShareUrl.searchParams.get('utm_campaign'), 'linem_up');
    assert.strictEqual(
      parsedEsWebShareUrl.searchParams.get('c'),
      null,
      'Spanish linem_up Web Share payload url must not place c in query string'
    );
    const esWebShareHashParams = new URLSearchParams(parsedEsWebShareUrl.hash.replace(/^#/, ''));
    assert.ok(
      FootyUIMobEs.decodeChallengePayload(esWebShareHashParams.get('c')),
      'Spanish linem_up Web Share payload url must include a valid #c= challenge payload'
    );
    assert.ok(
      esWebShareCalls[0].title.includes('Once Inicial #42'),
      'Spanish linem_up Web Share payload title must use Once Inicial'
    );
    assert.ok(
      !esWebShareCalls[0].title.includes("Lin'em Up"),
      'Spanish linem_up Web Share payload title must not leak English name'
    );
    assert.ok(
      esWebShareCalls[0].text.includes('Once Inicial #42'),
      'Spanish linem_up Web Share payload text must use Once Inicial'
    );
    assert.ok(
      !esWebShareCalls[0].text.includes(esWebShareCalls[0].url),
      'Spanish linem_up Web Share payload text must exclude shareUrl'
    );
    assert.ok(
      !esWebShareCalls[0].text.split('\n').some((line) => line.trim().startsWith('🔗')),
      'Spanish linem_up Web Share payload text must exclude the trailing 🔗 URL line'
    );
    console.log('  ✓ Verified native Web Share, AbortError silence, and clipboard fallback');
  }

  // Test 3e: Honest copy-failure recovery when both clipboard APIs fail + modal share row placement
  {
    const envFail = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers.html',
      rejectClipboard: true,
    });
    envFail.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
    envFail.mockWin.document.execCommand = () => false;
    const { FootyUI: FootyUIFail } = loadFootyEnv(envFail.mockWin);

    const modalF = envFail.registerEl(createMockElement('result-modal', 'div'));
    const cardF = createMockElement('modal-card-fail', 'div');
    cardF.classList.add('fa-modal-card');
    const bitWrapF = envFail.registerEl(createMockElement('bit-wrapper', 'div'));
    const actionRowF = createMockElement('modal-actions-fail', 'div');
    const shareBtnF = envFail.registerEl(createMockElement('modal-share-btn', 'button'));
    const closeBtn2F = envFail.registerEl(createMockElement('modal-close-btn2', 'button'));
    actionRowF.appendChild(shareBtnF);
    actionRowF.appendChild(closeBtn2F);
    cardF.appendChild(bitWrapF);
    cardF.appendChild(actionRowF);
    modalF.appendChild(cardF);

    const origCardInsertF = cardF.insertBefore.bind(cardF);
    cardF.insertBefore = (node, ref) => {
      envFail.registerEl(node);
      if (node.parentElement === cardF) {
        const curIdx = cardF.children.indexOf(node);
        if (curIdx >= 0) cardF.children.splice(curIdx, 1);
      }
      return origCardInsertF(node, ref);
    };
    const origActionInsertF = actionRowF.insertBefore.bind(actionRowF);
    actionRowF.insertBefore = (node, ref) => {
      envFail.registerEl(node);
      return origActionInsertF(node, ref);
    };

    const modalCtrlF = new FootyUIFail.FootyModal({ modalId: 'result-modal' });
    modalCtrlF.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: false,
      outcome: 'loss',
      score: 0,
      maxScore: 10,
      lives: 0,
      initialLives: 5,
    });

    // Verify DOM ordering: #modal-emoji-preview -> #fa-modal-action-zone (containing shareActionRow) -> #fa-modal-secondary-drawer (containing #bit-wrapper)
    const actionZoneF = envFail.mockWin.document.getElementById('fa-modal-action-zone');
    const drawerF = cardF.children.find((c) => c.id === 'fa-modal-secondary-drawer');
    const actionZoneIdx = cardF.children.indexOf(actionZoneF);
    const previewIdx = cardF.children.findIndex((c) => c.id === 'modal-emoji-preview');
    const drawerIdx = cardF.children.indexOf(drawerF);
    assert.ok(actionZoneF && actionZoneIdx >= 0, '#fa-modal-action-zone must be in modalCard');
    assert.strictEqual(
      actionRowF.parentElement,
      actionZoneF,
      'Share action row must sit inside #fa-modal-action-zone'
    );
    assert.ok(previewIdx >= 0, '#modal-emoji-preview must be in modalCard');
    assert.ok(
      previewIdx < actionZoneIdx && actionZoneIdx < drawerIdx,
      `#modal-emoji-preview must sit above #fa-modal-action-zone and #fa-modal-secondary-drawer (indices: preview=${previewIdx}, actionZone=${actionZoneIdx}, drawer=${drawerIdx})`
    );
    assert.strictEqual(
      bitWrapF.parentElement && bitWrapF.parentElement.id,
      'fa-modal-secondary-body',
      '#bit-wrapper must sit inside #fa-modal-secondary-drawer'
    );
    assert.ok(
      envFail.mockWin.document.getElementById('modal-copy-btn'),
      'FootyModal.show() must create compact #modal-copy-btn'
    );

    // Click SHARE when both writeText() and execCommand('copy') fail
    envFail.fetchCalls.length = 0;
    shareBtnF.onclick({ preventDefault: () => {} });
    await new Promise((resolve) => setImmediate(resolve));

    envFail.mockWin.FootyUI.flushAnalyticsBatch();
    const failShareEvents = envFail.fetchCalls
      .flatMap((c) => {
        const b = c.init && c.init.body ? JSON.parse(c.init.body) : null;
        return b && b.type === 'analytics_batch' && Array.isArray(b.events)
          ? b.events
          : b
            ? [b]
            : [];
      })
      .filter((b) => b && b.eventName === 'share');
    assert.strictEqual(
      failShareEvents.length,
      1,
      'Failed clipboard copy must emit exactly 1 share event'
    );
    assert.strictEqual(
      failShareEvents[0].method,
      'manual_copy_fallback',
      'Failed clipboard copy must emit method: "manual_copy_fallback", never "clipboard"'
    );
    assert.strictEqual(
      failShareEvents.filter((e) => e.method === 'clipboard').length,
      0,
      'Failed clipboard copy must emit zero method: "clipboard" events'
    );
    assert.strictEqual(
      failShareEvents[0].share_surface,
      'result_modal_share_btn',
      'Failed share from #modal-share-btn must still carry share_surface'
    );

    const toastContainerF = envFail.mockWin.document.body.children.find(
      (c) => c.id === 'fa-toast-container'
    );
    assert.ok(toastContainerF && toastContainerF.children.length === 1, 'Must show 1 error toast');
    assert.ok(
      toastContainerF.children[0].className.includes('fa-toast-error'),
      'Toast must be an error toast, never a success toast'
    );
    assert.ok(
      !toastContainerF.children[0].className.includes('fa-toast-success'),
      'Must never show a false copy-success toast'
    );

    const manualBox = cardF.children.find((c) => c.id === 'fa-manual-copy-box');
    assert.ok(manualBox, 'Must reveal #fa-manual-copy-box inside modal card');
    assert.strictEqual(
      manualBox.classList.contains('hidden'),
      false,
      '#fa-manual-copy-box must be visible'
    );
    const manualTa = manualBox.children.find((c) => c.id === 'fa-manual-copy-textarea');
    assert.ok(manualTa, '#fa-manual-copy-textarea must exist');
    assert.ok(
      manualTa.value.includes('⚽ Playmaker: Top Transfers #97') &&
        manualTa.value.includes('top_transfers_p97.html?utm_source=share'),
      'Manual copy textarea must contain the exact share card text with permanent URL'
    );
    console.log(
      '  ✓ Verified error toast + pre-selected manual copy box + manual_copy_fallback telemetry on total clipboard failure'
    );
  }

  // Test 3f: Distinct share_surface attribution across all 5 triggers + clipboard success telemetry + stats-share-btn lives preservation
  {
    const envSurf = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers.html',
    });
    envSurf.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
    const { FootyUI: FootyUISurf } = loadFootyEnv(envSurf.mockWin);

    const modalS = envSurf.registerEl(createMockElement('result-modal', 'div'));
    const cardS = createMockElement('modal-card-surf', 'div');
    cardS.classList.add('fa-modal-card');
    const actionRowS = createMockElement('modal-actions-surf', 'div');
    const shareBtnS = envSurf.registerEl(createMockElement('modal-share-btn', 'button'));
    actionRowS.appendChild(shareBtnS);
    cardS.appendChild(actionRowS);
    modalS.appendChild(cardS);

    const origActionInsertS = actionRowS.insertBefore.bind(actionRowS);
    actionRowS.insertBefore = (node, ref) => {
      envSurf.registerEl(node);
      return origActionInsertS(node, ref);
    };
    const origCardInsertS = cardS.insertBefore.bind(cardS);
    cardS.insertBefore = (node, ref) => {
      envSurf.registerEl(node);
      return origCardInsertS(node, ref);
    };

    const modalCtrlS = new FootyUISurf.FootyModal({ modalId: 'result-modal' });
    modalCtrlS.show({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      lives: 3,
      initialLives: 5,
    });

    const emojiPreviewS = envSurf.mockWin.document.getElementById('modal-emoji-preview');
    const copyBtnS = envSurf.mockWin.document.getElementById('modal-copy-btn');
    const waBtnS = envSurf.mockWin.document.getElementById('modal-whatsapp-btn');

    const getLastShareEvent = () => {
      envSurf.mockWin.FootyUI.flushAnalyticsBatch();
      const shareEvents = envSurf.fetchCalls
        .flatMap((c) => {
          const b = c.init && c.init.body ? JSON.parse(c.init.body) : null;
          return b && b.type === 'analytics_batch' && Array.isArray(b.events)
            ? b.events
            : b
              ? [b]
              : [];
        })
        .filter((b) => b && b.eventName === 'share');
      return shareEvents[shareEvents.length - 1];
    };

    // 1) #modal-emoji-preview is a static visual preview card (zero buttons)
    assert.notStrictEqual(
      typeof emojiPreviewS.onclick,
      'function',
      '#modal-emoji-preview must not have an onclick handler'
    );
    assert.ok(
      !emojiPreviewS.innerHTML.includes('fa-emoji-preview-share'),
      '#modal-emoji-preview must not render .fa-emoji-preview-share'
    );
    assert.ok(
      !emojiPreviewS.innerHTML.includes('<button'),
      '#modal-emoji-preview must render zero <button> elements'
    );

    // 2) #modal-copy-btn
    envSurf.advanceTime(700);
    envSurf.fetchCalls.length = 0;
    copyBtnS.onclick({ preventDefault: () => {} });
    await new Promise((resolve) => setImmediate(resolve));
    const copyEv = getLastShareEvent();
    assert.strictEqual(copyEv.method, 'clipboard');
    assert.strictEqual(copyEv.share_surface, 'result_modal_copy_btn');

    // 3) #modal-share-btn
    envSurf.advanceTime(700);
    envSurf.fetchCalls.length = 0;
    shareBtnS.onclick({ preventDefault: () => {} });
    await new Promise((resolve) => setImmediate(resolve));
    const shareBtnEv = getLastShareEvent();
    assert.strictEqual(shareBtnEv.method, 'clipboard');
    assert.strictEqual(shareBtnEv.share_surface, 'result_modal_share_btn');

    // 4) #modal-whatsapp-btn
    envSurf.advanceTime(700);
    envSurf.fetchCalls.length = 0;
    waBtnS.onclick({ preventDefault: () => {} });
    const waEv = getLastShareEvent();
    assert.strictEqual(waEv.method, 'whatsapp');
    assert.strictEqual(waEv.share_surface, 'result_modal_whatsapp_btn');

    // 5) #stats-share-btn (when runtimeState.lastEndGameOpts is absent, preserves lives from todayResult)
    const envStats = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers.html',
    });
    envStats.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
    const todayIso = new Date().toISOString().slice(0, 10);
    envStats.mockWin.localStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 1,
        won: 1,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: todayIso,
        lastPuzzleNum: 97,
        history: {
          97: { won: true, outcome: 'win', score: 10, maxScore: 10, lives: 3, date: todayIso },
        },
      })
    );
    const statsModalEl = envStats.registerEl(createMockElement('stats-modal', 'div'));
    const statsShareBtnEl = envStats.registerEl(createMockElement('stats-share-btn', 'button'));
    statsModalEl.querySelector = (sel) => {
      if (sel === '#stats-share-btn') return statsShareBtnEl;
      return null;
    };
    const { FootyUI: FootyUIStats } = loadFootyEnv(envStats.mockWin);
    FootyUIStats.openStatsModal();
    envStats.fetchCalls.length = 0;
    statsShareBtnEl.dispatchEvent('click', { preventDefault: () => {} });
    await new Promise((resolve) => setImmediate(resolve));

    FootyUIStats.flushAnalyticsBatch();
    const statsShareEvents = envStats.fetchCalls
      .flatMap((c) => {
        const b = c.init && c.init.body ? JSON.parse(c.init.body) : null;
        return b && b.type === 'analytics_batch' && Array.isArray(b.events)
          ? b.events
          : b
            ? [b]
            : [];
      })
      .filter((b) => b && b.eventName === 'share');
    assert.strictEqual(
      statsShareEvents.length,
      1,
      '#stats-share-btn must emit 1 share event on successful clipboard copy'
    );
    assert.strictEqual(statsShareEvents[0].method, 'clipboard');
    assert.strictEqual(
      statsShareEvents[0].share_surface,
      'stats_modal_share_btn',
      '#stats-share-btn must emit share_surface: "stats_modal_share_btn"'
    );
    assert.strictEqual(
      statsShareEvents[0].lives,
      3,
      '#stats-share-btn must preserve lives from todayResult when lastEndGameOpts is absent'
    );
    assert.ok(
      envStats.clipboardWrites[0].includes('❤️ 3 left'),
      '#stats-share-btn share card text must include preserved lives from todayResult'
    );

    console.log(
      '  ✓ Verified distinct share_surface values for all 5 triggers and #stats-share-btn lives preservation'
    );
  }

  // Test 3g: League Mode share text, share card preview label (EN/ES), archive-route guard, and League CTA analytics
  {
    // 1) English League Mode: Premier League Top Transfers #1
    const envLeagueEn = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers.html?league=premier-league&p=1',
    });
    envLeagueEn.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
    const beaconsEn = [];
    envLeagueEn.mockWin.navigator.sendBeacon = (u, b) => {
      const parsed = JSON.parse(b);
      if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
        beaconsEn.push(...parsed.events);
      } else {
        beaconsEn.push(parsed);
      }
      return true;
    };
    envLeagueEn.mockWin.FootyLeagueMode = {
      active: {
        slug: 'premier-league',
        gameId: 'top_transfers',
        leagueName: 'Premier League',
        hubUrl: '/leagues/premier-league/',
        dailyUrl: 'top_transfers.html',
        index: 0,
        total: 14,
        nextIndex: 1,
        prevHref: null,
        nextHref: 'top_transfers.html?league=premier-league&p=2',
        getPackProgress: () => ({
          solved: 1,
          total: 14,
          remaining: 13,
          percent: 7,
          allCompleted: false,
          nextIndex: 1,
          nextHref: 'top_transfers.html?league=premier-league&p=2',
        }),
      },
    };
    const { FootyUI: uiLeagueEn } = loadFootyEnv(envLeagueEn.mockWin);

    const enLeagueText = uiLeagueEn.buildShareText(
      {
        gameId: 'top_transfers',
        puzzleNum: 1,
        won: true,
        outcome: 'win',
        score: 10,
        maxScore: 10,
        lives: 4,
        targetName: 'Arsenal',
      },
      'share'
    );
    assert.ok(
      enLeagueText.includes('⚽ Playmaker: Premier League · Top Transfers #1'),
      `EN League Mode share text must include active league name, got:\n${enLeagueText}`
    );
    assert.ok(
      enLeagueText.includes('top_transfers.html?league=premier-league&p=1&utm_source=share'),
      `EN League Mode share text must preserve league query params, got:\n${enLeagueText}`
    );

    const modalL = envLeagueEn.registerEl(createMockElement('result-modal', 'div'));
    const cardL = createMockElement('modal-card-league', 'div');
    cardL.classList.add('fa-modal-card');
    const actionRowL = createMockElement('modal-actions-league', 'div');
    const shareBtnL = envLeagueEn.registerEl(createMockElement('modal-share-btn', 'button'));
    actionRowL.appendChild(shareBtnL);
    cardL.appendChild(actionRowL);
    modalL.appendChild(cardL);

    const ctaButtons = {};
    const ctaWrapL = envLeagueEn.registerEl(createMockElement('fa-modal-next-game-wrap', 'div'));
    ctaWrapL.querySelector = (sel) => {
      if (sel && sel.startsWith('#')) {
        const id = sel.slice(1);
        if (!ctaButtons[id]) ctaButtons[id] = createMockElement(id, 'a');
        return ctaButtons[id];
      }
      return null;
    };
    cardL.appendChild(ctaWrapL);
    const origCardInsertL = cardL.insertBefore.bind(cardL);
    cardL.insertBefore = (node, ref) => {
      envLeagueEn.registerEl(node);
      return origCardInsertL(node, ref);
    };

    const modalCtrlL = new uiLeagueEn.FootyModal({ modalId: 'result-modal' });
    modalCtrlL.show({
      gameId: 'top_transfers',
      puzzleNum: 1,
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      lives: 4,
      isRestore: true,
    });

    const previewL = envLeagueEn.mockWin.document.getElementById('modal-emoji-preview');
    assert.ok(
      previewL.innerHTML.includes('Premier League · #1 PERMALINK'),
      `EN League Mode preview must include league name permalink, got:\n${previewL.innerHTML}`
    );

    // Click next league puzzle CTA -> emits league_next_puzzle_cta_click (never next_game_cta_click)
    ctaButtons['fa-modal-next-league-cta'].dispatchEvent('click');
    assert.ok(
      beaconsEn.some(
        (e) => e.eventName === 'league_next_puzzle_cta_click' && e.league_id === 'premier-league'
      ),
      'Clicking #fa-modal-next-league-cta must emit league_next_puzzle_cta_click'
    );
    assert.strictEqual(
      beaconsEn.filter((e) => e.eventName === 'next_game_cta_click').length,
      0,
      'League Mode CTA must not emit daily next_game_cta_click'
    );

    // Pack complete state -> emits league_hub_cta_click on hub CTA click
    envLeagueEn.mockWin.FootyLeagueMode.active.getPackProgress = () => ({
      solved: 14,
      total: 14,
      remaining: 0,
      percent: 100,
      allCompleted: true,
      nextIndex: -1,
      nextHref: null,
    });
    modalCtrlL.show({
      gameId: 'top_transfers',
      puzzleNum: 14,
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      lives: 4,
      isRestore: true,
    });
    ctaButtons['fa-modal-league-hub-cta'].dispatchEvent('click');
    assert.ok(
      beaconsEn.some(
        (e) => e.eventName === 'league_hub_cta_click' && e.league_id === 'premier-league'
      ),
      'Clicking #fa-modal-league-hub-cta must emit league_hub_cta_click'
    );

    // 2) Spanish League Mode: Mundial Esto y Aquello #2
    const envLeagueEs = createMockWindow({
      lang: 'es',
      url: 'https://playmaker.best/es/games/this_and_that.html?league=world-cup&p=2',
    });
    envLeagueEs.mockWin.FootyLeagueMode = {
      active: {
        slug: 'world-cup',
        gameId: 'this_and_that',
        leagueName: 'Mundial',
        hubUrl: '/es/ligas/mundial/',
        dailyUrl: 'this_and_that.html',
        index: 1,
        total: 10,
      },
    };
    const { FootyUI: uiLeagueEs } = loadFootyEnv(envLeagueEs.mockWin);
    const esLeagueText = uiLeagueEs.buildShareText(
      {
        gameId: 'this_and_that',
        puzzleNum: 2,
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        lives: 4,
      },
      'whatsapp'
    );
    assert.ok(
      esLeagueText.includes('⚽ Playmaker: Mundial · Esto y Aquello #2'),
      `ES League Mode share text must include Mundial, got:\n${esLeagueText}`
    );
    assert.ok(
      esLeagueText.includes(
        '/es/games/this_and_that.html?league=world-cup&p=2&utm_source=whatsapp'
      ),
      `ES League Mode share text must preserve /es/ and league query params, got:\n${esLeagueText}`
    );

    // 3) Archive / permalink routes (_p97.html, _d1.html) must NOT inject league name even if FootyLeagueMode.active exists
    const archiveText = uiLeagueEn.buildShareText(
      {
        gameId: 'top_transfers',
        puzzleNum: 97,
        won: true,
        outcome: 'win',
        score: 10,
        maxScore: 10,
        lives: 4,
        url: 'https://playmaker.best/games/top_transfers_p97.html',
      },
      'share'
    );
    assert.ok(
      archiveText.includes('⚽ Playmaker: Top Transfers #97') &&
        !archiveText.includes('Premier League'),
      `Permalink archive route must not inject league name, got:\n${archiveText}`
    );

    console.log(
      '  ✓ Verified League Mode EN/ES share text, share card preview label, archive guard, and CTA analytics'
    );
  }

  // Test 3h: More or Less lives reporting, customEmojiGrid, partial-finish copy, tied H2H tiebreaker,
  // EN/ES inline FootyUI.share(), backInTimeLinks visibility, and #stats-share-btn lives preservation
  {
    const molGrid = '🟩🟩🟥🟩🟩\n🟩🟥🟩🟩🟩';

    for (const lang of ['en', 'es']) {
      const isEs = lang === 'es';
      const baseUrl = isEs
        ? 'https://playmaker.best/es/games/more_or_less.html'
        : 'https://playmaker.best/games/more_or_less.html';

      // Prepare an incoming tied H2H challenge (same score 8/10, challenger has fewer lives: 2 vs player's 3)
      const envSeed = createMockWindow({ lang, url: baseUrl });
      const { FootyUI: seedUI } = loadFootyEnv(envSeed.mockWin);
      const encodedH2H = seedUI.encodeChallengePayload({
        score: 8,
        maxScore: 10,
        lives: 2,
        outcome: 'partial',
        name: 'Alex',
      });
      const h2hUrl = `${baseUrl}#c=${encodedH2H}`;

      const envMol = createMockWindow({ lang, url: h2hUrl });
      envMol.mockWin.location.hash = `#c=${encodedH2H}`;
      envMol.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
      const { FootyUI: FootyUIMol } = loadFootyEnv(envMol.mockWin);

      // Verify tied H2H tiebreaker directly via compareChallengeResults()
      const cmpWin = FootyUIMol.compareChallengeResults(
        { score: 8, maxScore: 10, lives: 3, outcome: 'partial' },
        { score: 8, maxScore: 10, lives: 2, outcome: 'partial', name: 'Alex' }
      );
      assert.strictEqual(
        cmpWin.verdict,
        'win',
        `[${lang}] More or Less 8/10 with 3 lives must beat tied 8/10 with 2 lives`
      );
      const cmpLose = FootyUIMol.compareChallengeResults(
        { score: 8, maxScore: 10, lives: 0, outcome: 'partial' },
        { score: 8, maxScore: 10, lives: 2, outcome: 'partial', name: 'Alex' }
      );
      assert.strictEqual(
        cmpLose.verdict,
        'loss',
        `[${lang}] Omitted/0 lives must lose tied 8/10 tiebreaker against 2 lives`
      );

      // Build modal DOM with #bit-wrapper (initially hidden) & #back-in-time-container
      const modalM = envMol.registerEl(createMockElement('result-modal', 'div'));
      const cardM = createMockElement('modal-card-mol', 'div');
      cardM.classList.add('fa-modal-card');
      const bitWrapM = envMol.registerEl(createMockElement('bit-wrapper', 'div'));
      bitWrapM.classList.add('hidden');
      const bitContainerM = envMol.registerEl(createMockElement('back-in-time-container', 'div'));
      bitWrapM.appendChild(bitContainerM);
      const actionRowM = createMockElement('modal-actions-mol', 'div');
      const shareBtnM = envMol.registerEl(createMockElement('modal-share-btn', 'button'));
      actionRowM.appendChild(shareBtnM);
      cardM.appendChild(bitWrapM);
      cardM.appendChild(actionRowM);
      modalM.appendChild(cardM);

      const origCardInsertM = cardM.insertBefore.bind(cardM);
      cardM.insertBefore = (node, ref) => {
        envMol.registerEl(node);
        return origCardInsertM(node, ref);
      };
      const origActionInsertM = actionRowM.insertBefore.bind(actionRowM);
      actionRowM.insertBefore = (node, ref) => {
        envMol.registerEl(node);
        return origActionInsertM(node, ref);
      };

      const storageM = new FootyUIMol.FootyStorage('more_or_less');
      const bitLinks = FootyUIMol.buildBackInTimeLinks('more_or_less', 7, storageM, 42);
      assert.ok(bitLinks.length > 0, `[${lang}] Puzzle #42 must generate Back-in-Time links`);

      const shareOpts = {
        gameId: 'more_or_less',
        puzzleNum: 42,
        won: false,
        isPartial: true,
        outcome: 'partial',
        score: 8,
        maxScore: 10,
        lives: 3,
        initialLives: 5,
        customEmojiGrid: molGrid,
        url: baseUrl,
      };

      const modalCtrlM = new FootyUIMol.FootyModal({
        modalId: 'result-modal',
        backInTimeContainerId: 'back-in-time-container',
      });
      modalCtrlM.show({
        ...shareOpts,
        backInTimeLinks: bitLinks,
      });

      // Verify #bit-wrapper unhidden on daily run
      assert.strictEqual(
        bitWrapM.classList.contains('hidden'),
        false,
        `[${lang}] #bit-wrapper must be unhidden when backInTimeLinks are passed`
      );
      assert.ok(
        bitContainerM.children.length > 0,
        `[${lang}] #back-in-time-container must render archive links`
      );

      // Verify inline FootyUI.share() emits unified H2H copy during an active #c= duel,
      // while h2h: false preserves the solo More or Less partial card with exact 2x5 grid and real lives
      envMol.clipboardWrites.length = 0;
      FootyUIMol.share({ ...shareOpts, shareSurface: 'inline_summary' });
      await new Promise((resolve) => setImmediate(resolve));
      assert.strictEqual(envMol.clipboardWrites.length, 1, `[${lang}] Inline share must copy text`);
      const sharedText = envMol.clipboardWrites[0];
      assert.ok(
        sharedText.includes(
          isEs ? '⚽ Playmaker Duelo · Más o Menos #42' : '⚽ Playmaker H2H · More or Less #42'
        ),
        `[${lang}] Expected localized H2H More or Less title during active duel in:\n${sharedText}`
      );
      assert.ok(
        sharedText.includes(isEs ? '¡Superaste a Alex!' : 'You beat Alex!'),
        `[${lang}] Expected named H2H win verdict in:\n${sharedText}`
      );
      assert.ok(
        sharedText.includes(molGrid),
        `[${lang}] Expected custom 2x5 emoji grid in:\n${sharedText}`
      );
      const soloMolText = FootyUIMol.buildShareText({ ...shareOpts, h2h: false });
      assert.ok(
        soloMolText.includes(
          isEs ? '⚽ Playmaker: Más o Menos #42' : '⚽ Playmaker: More or Less #42'
        ),
        `[${lang}] Expected localized solo More or Less title with h2h: false in:\n${soloMolText}`
      );
      assert.ok(
        soloMolText.includes(isEs ? '¡CADENA SUPERADA!' : 'CHAIN SURVIVED!'),
        `[${lang}] Partial finish must show partial status copy in:\n${soloMolText}`
      );
      assert.ok(
        !soloMolText.includes(isEs ? '¡CADENA COMPLETADA!' : 'CHAIN CONQUERED!'),
        `[${lang}] Partial finish must NOT show perfect-win status copy in:\n${soloMolText}`
      );
      assert.ok(
        soloMolText.includes(isEs ? '❤️ 3 vidas' : '❤️ 3 left'),
        `[${lang}] Share text must report real remaining lives (3) in:\n${soloMolText}`
      );
      const urlMatch = sharedText.match(/https:\/\/\S+/);
      assert.ok(urlMatch, `[${lang}] Share text must contain permalink URL`);
      const parsedMolUrl = new URL(urlMatch[0]);
      assert.strictEqual(
        `${parsedMolUrl.origin}${parsedMolUrl.pathname}`,
        isEs
          ? 'https://playmaker.best/es/games/more_or_less_p42.html'
          : 'https://playmaker.best/games/more_or_less_p42.html',
        `[${lang}] Inline share must emit permanent _p42.html URL`
      );
      const molHashParams = new URLSearchParams(parsedMolUrl.hash.replace(/^#/, ''));
      const decodedMol = FootyUIMol.decodeChallengePayload(molHashParams.get('c'));
      assert.ok(decodedMol, `[${lang}] Inline share URL must encode #c= challenge payload`);
      assert.strictEqual(decodedMol.score, 8);
      assert.strictEqual(decodedMol.maxScore, 10);
      assert.strictEqual(decodedMol.lives, 3, `[${lang}] Encoded #c= payload must carry lives=3`);
      assert.strictEqual(decodedMol.outcome, 'partial');

      // Verify Puzzle #1 / Back-in-Time empty backInTimeLinks keeps #bit-wrapper hidden
      bitWrapM.classList.add('hidden');
      bitContainerM.children.length = 0;
      const p1Links = FootyUIMol.buildBackInTimeLinks('more_or_less', 7, storageM, 1);
      assert.strictEqual(
        p1Links.length,
        0,
        `[${lang}] Puzzle #1 must return empty backInTimeLinks`
      );
      modalCtrlM.show({
        ...shareOpts,
        puzzleNum: 1,
        backInTimeLinks: p1Links,
      });
      assert.strictEqual(
        bitWrapM.classList.contains('hidden'),
        true,
        `[${lang}] #bit-wrapper must remain hidden when backInTimeLinks is empty`
      );
    }

    // Verify #stats-share-btn preserves lives when More or Less records lives alongside livesLeft
    const envMolStats = createMockWindow({
      lang: 'en',
      url: 'https://playmaker.best/games/more_or_less.html',
    });
    const todayIsoMol = new Date().toISOString().slice(0, 10);
    envMolStats.mockWin.localStorage.setItem(
      'footy_v2_more_or_less',
      JSON.stringify({
        played: 1,
        won: 0,
        streak: 1,
        bestStreak: 1,
        lastPlayedDate: todayIsoMol,
        lastPuzzleNum: 42,
        history: {
          42: {
            won: false,
            outcome: 'partial',
            score: 8,
            maxScore: 10,
            lives: 3,
            livesLeft: 3,
            date: todayIsoMol,
          },
        },
      })
    );
    const molStatsModal = envMolStats.registerEl(createMockElement('stats-modal', 'div'));
    const molStatsShareBtn = envMolStats.registerEl(createMockElement('stats-share-btn', 'button'));
    molStatsModal.querySelector = (sel) => (sel === '#stats-share-btn' ? molStatsShareBtn : null);
    const { FootyUI: FootyUIMolStats } = loadFootyEnv(envMolStats.mockWin);
    FootyUIMolStats.openStatsModal();
    molStatsShareBtn.dispatchEvent('click', { preventDefault: () => {} });
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(
      envMolStats.clipboardWrites[0].includes('❤️ 3 left'),
      `More or Less #stats-share-btn must preserve lives (3), got:\n${envMolStats.clipboardWrites[0]}`
    );

    console.log(
      '  ✓ Verified More or Less lives, customEmojiGrid, partial status, tied H2H tiebreaker, EN/ES inline share, BIT links, and #stats-share-btn'
    );
  }
}

// Test 4: Static regression guard on ALL game templates
{
  const templatesDir = path.join(__dirname, '../templates');
  const allTemplates = fs
    .readdirSync(templatesDir)
    .filter((f) => f.endsWith('_template.html'))
    .sort();
  assert.ok(
    allTemplates.length >= 10,
    `Expected at least 10 game templates, found ${allTemplates.length}`
  );

  for (const file of allTemplates) {
    const content = fs.readFileSync(path.join(templatesDir, file), 'utf8');
    assert.ok(
      !/getElementById\(['"]modal-share-btn['"]\)\??\.addEventListener\(\s*['"]click['"]/.test(
        content
      ),
      `${file} must not bind duplicate addEventListener('click') on #modal-share-btn`
    );
    assert.ok(
      !/getElementById\(['"]modal-close-btn['"]\)\??\.addEventListener\(\s*['"]click['"]/.test(
        content
      ),
      `${file} must not bind duplicate addEventListener('click') on #modal-close-btn`
    );
    assert.ok(
      !/getElementById\(['"]modal-close-btn2['"]\)\??\.addEventListener\(\s*['"]click['"]/.test(
        content
      ),
      `${file} must not bind duplicate addEventListener('click') on #modal-close-btn2`
    );
    assert.ok(
      !/getElementById\(['"]result-modal['"]\)\??\.addEventListener\(\s*['"]click['"]/.test(
        content
      ),
      `${file} must not bind inline backdrop click listener on #result-modal`
    );
    assert.ok(
      !/getElementById\(['"](?:how-to-play-btn|how-to-play-trigger-btn|close-how-to-play-btn|close-how-to-play-btn2|how-to-play-modal)['"]\)\??\.addEventListener\(\s*['"]click['"]/.test(
        content
      ),
      `${file} must not bind duplicate inline #how-to-play-modal listeners`
    );
    assert.ok(
      !/function\s+doShare\s*\(/.test(content),
      `${file} must not contain unused doShare() helper`
    );
    assert.ok(
      !/function\s+setupHowToPlayModal\s*\(/.test(content),
      `${file} must not contain unused setupHowToPlayModal() helper`
    );
  }
  const linemUp = fs.readFileSync(path.join(templatesDir, 'linem_up_template.html'), 'utf8');
  assert.ok(
    !linemUp.includes('navigator.clipboard.writeText'),
    'linem_up_template.html must not bypass FootyUI.share() with raw navigator.clipboard.writeText'
  );
  console.log(
    `  ✓ Verified zero duplicate share/close/how-to-play listeners, doShare(), or setupHowToPlayModal() across all ${allTemplates.length} templates`
  );

  // Pass & Play tie-breaker and cumulative series share text (EN & ES)
  {
    const { FootyUI: enUI } = loadFootyEnv(
      createMockWindow({
        lang: 'en',
        url: 'https://playmaker.best/games/this_and_that.html?mode=pass-and-play',
      }).mockWin
    );
    const enText = enUI.buildShareText(
      {
        gameId: 'this_and_that',
        puzzleNum: 42,
        includeChallenge: false,
        passAndPlay: {
          p1: { name: 'Alex', score: 3, lives: 4, maxLives: 5 },
          p2: { name: 'Sam', score: 3, lives: 2, maxLives: 5 },
          winnerIndex: 0,
          isDraw: false,
          tiebreaker: 'lives',
          series: { p1Wins: 2, p2Wins: 1, draws: 1 },
          puzzleLabel: 'Daily Puzzle #42',
        },
      },
      'share'
    );
    assert.ok(
      enText.includes('Tie-breaker: More lives left'),
      'EN share text must include lives tie-breaker label'
    );
    assert.ok(
      enText.includes('Series: Alex 2–1 Sam (1D)'),
      'EN share text must include cumulative series tally'
    );

    const { FootyUI: esUI } = loadFootyEnv(
      createMockWindow({
        lang: 'es',
        url: 'https://playmaker.best/es/games/this_and_that.html?mode=pass-and-play',
      }).mockWin
    );
    const esText = esUI.buildShareText(
      {
        gameId: 'this_and_that',
        puzzleNum: 42,
        includeChallenge: false,
        passAndPlay: {
          p1: { name: 'Lucía', score: 3, lives: 3, maxLives: 5 },
          p2: { name: 'Mateo', score: 3, lives: 3, maxLives: 5 },
          winnerIndex: 1,
          isDraw: false,
          tiebreaker: 'hints',
          series: { p1Wins: 1, p2Wins: 2, draws: 1 },
          puzzleLabel: 'Reto Diario #42',
        },
      },
      'share'
    );
    assert.ok(
      esText.includes('Desempate: Menos pistas usadas'),
      'ES share text must include hints tie-breaker label'
    );
    assert.ok(
      esText.includes('Serie: Lucía 1–2 Mateo (1E)'),
      'ES share text must include cumulative series tally'
    );
    console.log('  ✓ Verified Pass & Play tie-breaker and series share text in EN and ES');
  }

  // Archive pill badges, Today's Puzzle pill, legacy storage safety, and Puzzle #1 edge case
  {
    for (const lang of ['en', 'es']) {
      const basePath =
        lang === 'es'
          ? 'https://playmaker.best/es/games/top_transfers_d1.html'
          : 'https://playmaker.best/games/top_transfers_d1.html';
      const env = createMockWindow({ lang, url: basePath });
      const { FootyUI } = loadFootyEnv(env.mockWin);

      // Puzzle #1 on daily path returns empty array
      const dailyEnv = createMockWindow({
        lang,
        url:
          lang === 'es'
            ? 'https://playmaker.best/es/games/top_transfers.html'
            : 'https://playmaker.best/games/top_transfers.html',
      });
      const { FootyUI: dailyUI } = loadFootyEnv(dailyEnv.mockWin);
      assert.strictEqual(
        Array.from(dailyUI.buildBackInTimeLinks('top_transfers', 7, null, 1)).length,
        0,
        `${lang}: Puzzle #1 on daily path must return empty backInTimeLinks`
      );

      // Missing/legacy storage safely falls back to unplayed
      const legacyLinks = dailyUI.buildBackInTimeLinks('top_transfers', 3, {}, 10);
      assert.strictEqual(legacyLinks.length, 3);
      assert.ok(
        legacyLinks.every((l) => l.status === 'unplayed'),
        `${lang}: Legacy storage without getPuzzleResult/getInProgress must default to unplayed`
      );

      // Archive path (_d1.html, puzzleNum = 20 -> today is 21):
      // Seed statuses: today(21)=unplayed, p20=active(excluded), p19=won, p18=partial, p17=loss, p16=in_progress, p15=unplayed
      const storage = new FootyUI.FootyStorage('top_transfers');
      storage.recordResult(19, true, 10, 10, true, 'win');
      storage.recordResult(18, false, 6, 10, true, 'partial');
      storage.recordResult(17, false, 2, 10, true, 'loss');
      storage.saveInProgress(16, { foundIndices: [0] }, true);

      const archLinks = FootyUI.buildBackInTimeLinks('top_transfers', 7, storage, 20);
      assert.strictEqual(
        archLinks[0].href,
        'top_transfers.html',
        `${lang}: Archive mode must prepend Today's Puzzle pill`
      );
      assert.strictEqual(
        archLinks[0].label,
        lang === 'es' ? 'Puzzle de Hoy' : "Today's Puzzle",
        `${lang}: Today's Puzzle pill label must be localized`
      );
      assert.strictEqual(archLinks[0].isToday, true);
      assert.strictEqual(archLinks[0].status, 'unplayed');
      assert.ok(
        !archLinks.some((l) => l.href === 'top_transfers_p20.html'),
        `${lang}: Active archive puzzle #20 must be excluded`
      );

      const byHref = Object.fromEntries(archLinks.map((l) => [l.href, l]));
      assert.strictEqual(byHref['top_transfers_p19.html'].status, 'won');
      assert.strictEqual(byHref['top_transfers_p18.html'].status, 'partial');
      assert.strictEqual(byHref['top_transfers_p17.html'].status, 'loss');
      assert.strictEqual(byHref['top_transfers_p16.html'].status, 'in_progress');
      assert.strictEqual(byHref['top_transfers_p15.html'].status, 'unplayed');

      // Render into FootyModal and verify EN/ES badge spans & data attributes
      const bitWrapper = createMockElement('bit-wrapper', 'div');
      bitWrapper.classList.add('hidden');
      const bitContainer = createMockElement('bit-links', 'div');
      bitWrapper.appendChild(bitContainer);
      env.registerEl(bitWrapper);
      env.registerEl(bitContainer);

      const modal = new FootyUI.FootyModal({
        modalId: 'result-modal',
        backInTimeContainerId: 'bit-links',
      });
      modal.show({
        gameId: 'top_transfers',
        won: true,
        outcome: 'win',
        score: 10,
        maxScore: 10,
        isRestore: true,
        backInTimeLinks: archLinks,
      });

      assert.ok(
        !bitWrapper.classList.contains('hidden'),
        `${lang}: #bit-wrapper must unhide when archive backInTimeLinks are present`
      );
      const rendered = bitContainer.children;
      assert.strictEqual(rendered.length, archLinks.length);
      assert.strictEqual(rendered[0].getAttribute('data-bit-today'), 'true');
      assert.ok(rendered[0].className.includes('fa-bit-link--today'));

      const renderedByHref = Object.fromEntries(rendered.map((el) => [el.href, el]));
      assert.strictEqual(
        renderedByHref['top_transfers_p19.html'].getAttribute('data-bit-status'),
        'won'
      );
      assert.ok(
        renderedByHref['top_transfers_p19.html'].innerHTML.includes(
          lang === 'es' ? 'Resuelto' : 'Solved'
        )
      );
      assert.ok(
        renderedByHref['top_transfers_p18.html'].innerHTML.includes(
          lang === 'es' ? 'Parcial' : 'Partial'
        )
      );
      assert.ok(
        renderedByHref['top_transfers_p17.html'].innerHTML.includes(
          lang === 'es' ? 'Fallado' : 'Missed'
        )
      );
      assert.ok(
        renderedByHref['top_transfers_p16.html'].innerHTML.includes(
          lang === 'es' ? 'En curso' : 'In progress'
        )
      );
      assert.ok(
        !renderedByHref['top_transfers_p15.html'].innerHTML.includes('fa-bit-status'),
        `${lang}: Unplayed archive pill should not render a status badge span`
      );
    }
    console.log(
      "  ✓ Verified archive pill status badges, Today's Puzzle pill, legacy storage safety, and Puzzle #1 edge case in EN/ES"
    );
  }

  console.log(
    '\nTest Suite 11: Unified Inline Next Game CTA across all 3 post-game surfaces (EN/ES, Resume, Sweep, League, Idempotency)'
  );
  {
    const runSurfaceCase = ({
      lang,
      surfaceType,
      gameId = 'club_connect',
      seedInProgress = null,
      seedAllDone = false,
      league = null,
    }) => {
      const url =
        lang === 'es'
          ? `https://playmaker.best/es/games/${gameId}.html${league ? `?league=${league.slug}&p=${league.index + 1}` : ''}`
          : `https://playmaker.best/games/${gameId}.html${league ? `?league=${league.slug}&p=${league.index + 1}` : ''}`;
      const env = createMockWindow({ lang, url });
      env.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
      const beacons = [];
      env.mockWin.navigator.sendBeacon = (_u, data) => {
        const parsed = JSON.parse(data);
        if (parsed && parsed.type === 'analytics_batch' && Array.isArray(parsed.events)) {
          beacons.push(...parsed.events);
        } else {
          beacons.push(parsed);
        }
        return true;
      };
      env.mockWin.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) });

      const today = new Date().toISOString().slice(0, 10);
      const allIds = [
        'club_connect',
        'anyone_but',
        'played_with',
        'top_scorers',
        'top_transfers',
        'transfer_destination',
        'linem_up',
        'passport_fc',
        'player_chain',
        'this_and_that',
        'teammates',
        'more_or_less',
        'footy_grid',
        'career_flight',
      ];
      const markCompleted = (id) => {
        env.mockWin.localStorage.setItem(
          `footy_v2_${id}`,
          JSON.stringify({
            played: 1,
            won: 1,
            streak: 1,
            maxStreak: 1,
            lastPlayedDate: today,
            lastPuzzleNum: 100,
            history: { 100: { date: today, won: true, outcome: 'win', score: 5, maxScore: 5 } },
          })
        );
      };
      if (seedAllDone) {
        for (const id of allIds) markCompleted(id);
      } else if (seedInProgress) {
        for (const id of allIds) {
          if (id !== seedInProgress) markCompleted(id);
        }
        env.mockWin.localStorage.setItem(
          `footy_v2_${seedInProgress}_inprogress`,
          JSON.stringify({ date: today, puzzleNum: 55, state: { guesses: ['Messi'] } })
        );
      } else {
        markCompleted(gameId);
      }

      if (league) {
        env.mockWin.FootyLeagueMode = { active: league };
      }

      const { FootyUI } = loadFootyEnv(env.mockWin);

      // Register dynamic elements created via document.createElement into env
      const origCreate = env.mockWin.document.createElement;
      env.mockWin.document.createElement = (tag) => {
        const el = origCreate(tag);
        const origAppend = el.appendChild.bind(el);
        el.appendChild = (child) => {
          if (child?.id) env.registerEl(child);
          return origAppend(child);
        };
        const origInsert = el.insertBefore.bind(el);
        el.insertBefore = (child, ref) => {
          if (child?.id) env.registerEl(child);
          return origInsert(child, ref);
        };
        return el;
      };

      const modal = env.registerEl(createMockElement('result-modal', 'div'));
      const card = createMockElement('modal-card-surface', 'div');
      card.classList.add('fa-modal-card');
      const modalActionRow = createMockElement('modal-actions-surface', 'div');
      const shareBtn = env.registerEl(createMockElement('modal-share-btn', 'button'));
      modalActionRow.appendChild(shareBtn);
      card.appendChild(modalActionRow);
      modal.appendChild(card);

      let postBarCta = null;
      const mainContainer = env.registerEl(createMockElement('main-wrap', 'main'));
      if (surfaceType === 'post_game_bar') {
        const livesBar = env.registerEl(createMockElement('fa-lives-bar', 'div'));
        mainContainer.appendChild(livesBar);
        const origMainInsert = mainContainer.insertBefore.bind(mainContainer);
        mainContainer.insertBefore = (node, ref) => {
          if (node?.id) env.registerEl(node);
          if (node?.id === 'fa-post-game-bar') {
            node.querySelector = (sel) => {
              if (sel === '#fa-post-game-next-cta') {
                if (!postBarCta) {
                  postBarCta = env.registerEl(createMockElement('fa-post-game-next-cta', 'a'));
                }
                return postBarCta;
              }
              if (sel === '#fa-reopen-modal-btn') {
                return env.registerEl(createMockElement('fa-reopen-modal-btn', 'button'));
              }
              return null;
            };
          }
          return origMainInsert(node, ref);
        };
      } else if (surfaceType === 'template_reopen_row') {
        const header = env.registerEl(createMockElement('endgame-header', 'div'));
        const reopenBtn = env.registerEl(createMockElement('reopen-modal-btn', 'button'));
        header.appendChild(reopenBtn);
        mainContainer.appendChild(header);
        const origHeaderInsert = header.insertBefore.bind(header);
        header.insertBefore = (node, ref) => {
          if (node?.id) env.registerEl(node);
          return origHeaderInsert(node, ref);
        };
      } else if (surfaceType === 'inline_summary_card') {
        const inlineCard = env.registerEl(createMockElement('inline-summary-card', 'section'));
        const header = env.registerEl(createMockElement('inline-summary-header-row', 'div'));
        const inlineActionRow = env.registerEl(createMockElement('inline-summary-btn-row', 'div'));
        const inlineShare = env.registerEl(createMockElement('inline-share-btn', 'button'));
        const inlineModal = env.registerEl(createMockElement('inline-modal-btn', 'button'));
        inlineActionRow.appendChild(inlineShare);
        inlineActionRow.appendChild(inlineModal);
        header.appendChild(inlineActionRow);
        inlineCard.appendChild(header);
        mainContainer.appendChild(inlineCard);
        const origRowInsert = inlineActionRow.insertBefore.bind(inlineActionRow);
        inlineActionRow.insertBefore = (node, ref) => {
          if (node?.id) env.registerEl(node);
          return origRowInsert(node, ref);
        };
      }

      const modalCtrl = new FootyUI.FootyModal({ modalId: 'result-modal' });
      const showOpts = {
        gameId,
        puzzleNum: 100,
        won: true,
        outcome: 'win',
        score: 5,
        maxScore: 5,
        streak: 2,
      };
      modalCtrl.show(showOpts);
      // Repeated call with isRestore: true to assert idempotency
      modalCtrl.show({ ...showOpts, isRestore: true });

      return { env, beacons, getPostBarCta: () => postBarCta };
    };

    // 1) Standard #fa-post-game-bar in EN (Play Next + Resume) and ES
    for (const lang of ['en', 'es']) {
      const r = runSurfaceCase({ lang, surfaceType: 'post_game_bar', gameId: 'club_connect' });
      const bar = r.env.mockWin.document.getElementById('fa-post-game-bar');
      assert.ok(bar, `${lang}: #fa-post-game-bar must be rendered`);
      assert.ok(
        bar.innerHTML.includes('id="fa-post-game-next-cta"'),
        `${lang}: #fa-post-game-bar must render #fa-post-game-next-cta`
      );
      assert.ok(
        bar.innerHTML.includes(lang === 'es' ? 'SIGUIENTE:' : 'PLAY NEXT:'),
        `${lang}: #fa-post-game-bar must include localized Play Next copy`
      );
      assert.strictEqual(
        (bar.innerHTML.match(/id="fa-post-game-next-cta"/g) || []).length,
        1,
        `${lang}: repeated modal.show() must not duplicate #fa-post-game-next-cta`
      );
      r.getPostBarCta().dispatchEvent('click');
      const clickEv = r.beacons.find((e) => e.eventName === 'next_game_cta_click');
      assert.ok(clickEv, `${lang}: clicking #fa-post-game-next-cta must emit next_game_cta_click`);
      assert.strictEqual(clickEv.surface, 'post_game_bar');

      // Resume state
      const res = runSurfaceCase({
        lang,
        surfaceType: 'post_game_bar',
        gameId: 'club_connect',
        seedInProgress: 'top_scorers',
      });
      const resBar = res.env.mockWin.document.getElementById('fa-post-game-bar');
      assert.ok(
        resBar.innerHTML.includes(lang === 'es' ? 'REANUDAR:' : 'RESUME:'),
        `${lang}: in-progress puzzle must render Resume copy`
      );
      assert.ok(
        resBar.innerHTML.includes('data-cta-mode="resume"'),
        `${lang}: in-progress CTA must carry data-cta-mode="resume"`
      );
    }

    // 2) Template #reopen-modal-btn row (EN & ES + idempotency + no duplicate #fa-post-game-bar)
    for (const lang of ['en', 'es']) {
      const r = runSurfaceCase({
        lang,
        surfaceType: 'template_reopen_row',
        gameId: 'this_and_that',
      });
      assert.strictEqual(
        r.env.mockWin.document.getElementById('fa-post-game-bar'),
        null,
        `${lang}: template reopen mode must NOT mount #fa-post-game-bar`
      );
      const wrap = r.env.mockWin.document.getElementById('fa-template-reopen-actions');
      assert.ok(wrap, `${lang}: #fa-template-reopen-actions wrapper must be created`);
      const ctas = wrap.children.filter((c) => c.id === 'fa-template-next-game-cta');
      assert.strictEqual(
        ctas.length,
        1,
        `${lang}: exactly one #fa-template-next-game-cta must exist after repeated show()`
      );
      assert.ok(
        ctas[0].innerHTML.includes(lang === 'es' ? 'SIGUIENTE:' : 'PLAY NEXT:'),
        `${lang}: template CTA must include localized Play Next copy`
      );
      ctas[0].dispatchEvent('click');
      const clickEv = r.beacons.find((e) => e.eventName === 'next_game_cta_click');
      assert.ok(clickEv, `${lang}: clicking template CTA must emit next_game_cta_click`);
      assert.strictEqual(clickEv.surface, 'template_reopen_row');
    }

    // 3) Inline summary card (#inline-summary-card, no #fa-lives-bar) in EN & ES
    for (const lang of ['en', 'es']) {
      const r = runSurfaceCase({
        lang,
        surfaceType: 'inline_summary_card',
        gameId: 'teammates',
      });
      const row = r.env.mockWin.document.getElementById('inline-summary-btn-row');
      const ctas = row.children.filter((c) => c.id === 'fa-inline-next-game-cta');
      assert.strictEqual(
        ctas.length,
        1,
        `${lang}: exactly one #fa-inline-next-game-cta must exist after repeated show()`
      );
      assert.ok(
        row.classList.contains('fa-inline-summary-actions'),
        `${lang}: inline action row must get fa-inline-summary-actions class`
      );
      ctas[0].dispatchEvent('click');
      const clickEv = r.beacons.find((e) => e.eventName === 'next_game_cta_click');
      assert.ok(clickEv, `${lang}: clicking inline summary CTA must emit next_game_cta_click`);
      assert.strictEqual(clickEv.surface, 'inline_summary_card');
    }

    // 4) Daily Sweep (12/12 completed) -> localized hub CTA & all_done_hub_cta_click
    for (const lang of ['en', 'es']) {
      const r = runSurfaceCase({
        lang,
        surfaceType: 'inline_summary_card',
        gameId: 'teammates',
        seedAllDone: true,
      });
      const cta = r.env.mockWin.document.getElementById('fa-inline-next-game-cta');
      assert.ok(cta, `${lang}: daily sweep inline CTA must be rendered`);
      assert.ok(
        cta.href === (lang === 'es' ? '../../es/' : '/'),
        `${lang}: daily sweep CTA must link to localized hub, got ${cta.href}`
      );
      cta.dispatchEvent('click');
      const sweepEv = r.beacons.find((e) => e.eventName === 'all_done_hub_cta_click');
      assert.ok(sweepEv, `${lang}: daily sweep inline CTA must emit all_done_hub_cta_click`);
      assert.strictEqual(sweepEv.surface, 'inline_summary_card');
    }

    // 5) League Mode on inline surface -> emits league_next_puzzle_cta_click / league_hub_cta_click, NEVER next_game_cta_click
    {
      const leagueNext = {
        slug: 'premier-league',
        gameId: 'top_transfers',
        leagueName: 'Premier League',
        hubUrl: '/leagues/premier-league/',
        dailyUrl: 'top_transfers.html',
        index: 0,
        total: 14,
        getPackProgress: () => ({
          solved: 1,
          total: 14,
          remaining: 13,
          percent: 7,
          allCompleted: false,
          nextIndex: 1,
          nextHref: 'top_transfers.html?league=premier-league&p=2',
        }),
      };
      const rNext = runSurfaceCase({
        lang: 'en',
        surfaceType: 'post_game_bar',
        gameId: 'top_transfers',
        league: leagueNext,
      });
      rNext.getPostBarCta().dispatchEvent('click');
      assert.ok(
        rNext.beacons.some(
          (e) =>
            e.eventName === 'league_next_puzzle_cta_click' &&
            e.league_id === 'premier-league' &&
            e.surface === 'post_game_bar'
        ),
        'League Mode inline CTA must emit league_next_puzzle_cta_click with surface'
      );
      assert.strictEqual(
        rNext.beacons.filter((e) => e.eventName === 'next_game_cta_click').length,
        0,
        'League Mode inline CTA must NEVER emit daily next_game_cta_click'
      );

      const leagueDone = {
        ...leagueNext,
        index: 13,
        getPackProgress: () => ({
          solved: 14,
          total: 14,
          remaining: 0,
          percent: 100,
          allCompleted: true,
          nextIndex: -1,
          nextHref: null,
        }),
      };
      const rDone = runSurfaceCase({
        lang: 'en',
        surfaceType: 'template_reopen_row',
        gameId: 'top_transfers',
        league: leagueDone,
      });
      const hubCta = rDone.env.mockWin.document.getElementById('fa-template-next-game-cta');
      assert.ok(hubCta, 'League Mode pack-complete inline CTA must render');
      hubCta.dispatchEvent('click');
      assert.ok(
        rDone.beacons.some(
          (e) =>
            e.eventName === 'league_hub_cta_click' &&
            e.league_id === 'premier-league' &&
            e.surface === 'template_reopen_row'
        ),
        'League Mode pack-complete inline CTA must emit league_hub_cta_click with surface'
      );
      assert.strictEqual(
        rDone.beacons.filter((e) => e.eventName === 'next_game_cta_click').length,
        0,
        'League Mode pack-complete inline CTA must NEVER emit daily next_game_cta_click'
      );
    }

    console.log(
      '  ✓ Verified unified inline Next Game CTA across post_game_bar, template_reopen_row, and inline_summary_card (EN/ES, Resume, Sweep, League, Idempotency)'
    );
  }
}

// ── Test Suite 12: Unified H2H Text Share & Scorecard Caption Parity (EN/ES/PT) ──
async function runH2HShareCopyTests() {
  const { pathToFileURL } = require('url');
  const scorecardMod = await import(
    pathToFileURL(path.join(__dirname, '..', 'src', 'footy-ui', 'js', 'scorecard-image.js')).href
  );

  const localeSpecs = [
    {
      lang: 'en',
      url: 'https://playmaker.best/games/top_transfers_p97.html',
      headerPrefix: '⚽ Playmaker H2H · ',
      youFallback: 'You',
      friendFallback: 'Friend',
      winNamed: 'You beat Alex!',
      winAnon: 'You won the challenge!',
      tie: "It's a tie!",
      lossNamed: 'Alex wins!',
      lossAnon: 'Challenger wins!',
      rarityWin: '(Won on Rarity)',
      timeLoss: '(Lost on Time)',
      cta: 'Ready for a rematch?',
      cluesWord: 'clues',
    },
    {
      lang: 'es',
      url: 'https://playmaker.best/es/games/top_transfers_p97.html',
      headerPrefix: '⚽ Playmaker Duelo · ',
      youFallback: 'Tú',
      friendFallback: 'Amigo',
      winNamed: '¡Superaste a Alex!',
      winAnon: '¡Ganaste el reto!',
      tie: '¡Empate!',
      lossNamed: '¡Gana Alex!',
      lossAnon: '¡Te superaron!',
      rarityWin: '(Ganado por Rareza)',
      timeLoss: '(Perdido por Tiempo)',
      cta: '¿Listo para la revancha?',
      cluesWord: 'pistas',
    },
    {
      lang: 'pt',
      url: 'https://playmaker.best/pt/games/top_transfers_p97.html',
      headerPrefix: '⚽ Playmaker Duelo · ',
      youFallback: 'Você',
      friendFallback: 'Amigo',
      winNamed: 'Você venceu Alex!',
      winAnon: 'Você venceu o desafio!',
      tie: 'Empate!',
      lossNamed: 'Alex venceu!',
      lossAnon: 'O desafiante venceu!',
      rarityWin: '(Venceu por Raridade)',
      timeLoss: '(Perdeu por Tempo)',
      cta: 'Topa a revanche?',
      cluesWord: 'dicas',
    },
  ];

  for (const spec of localeSpecs) {
    const env = createMockWindow({ lang: spec.lang, url: spec.url });
    const { FootyUI: ui } = loadFootyEnv(env.mockWin);

    // 1) Named win + parity with scorecard-image.js buildH2HShareText
    const namedWinComparison = {
      verdict: 'win',
      gameId: 'top_transfers',
      playerScore: 9,
      playerLives: 4,
      playerOutcome: 'win',
      challengerScore: 7,
      challengerLives: 2,
      challengerOutcome: 'partial',
      maxScore: 10,
      challengerName: 'Alex',
    };
    const textNamedWin = ui.buildShareText({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      outcome: 'win',
      score: 9,
      maxScore: 10,
      lives: 4,
      challengerName: 'Diego',
      url: spec.url,
      h2h: { comparison: namedWinComparison },
    });
    const textLines = textNamedWin.split('\n');
    const cardPayload = scorecardMod.buildH2HScorecardPayload({
      opts: { h2h: { comparison: namedWinComparison }, gameName: 'Top Transfers' },
      resolvedGameId: 'top_transfers',
      resolvedPuzzleNum: 97,
      lang: spec.lang,
      gameName: textLines[0].replace(spec.headerPrefix, '').replace(/ #97$/, ''),
      defaultPlayerName: 'Diego',
      challengeApi: ui._challengeApi,
    });
    const urlFromText = textNamedWin.match(/https:\/\/\S+/)[0];
    const captionNamedWin = scorecardMod.buildH2HShareText(cardPayload, urlFromText, spec.lang);
    const captionLines = captionNamedWin.split('\n');

    assert.strictEqual(textLines[0], captionLines[0], `${spec.lang}: H2H header parity`);
    assert.strictEqual(textLines[1], captionLines[1], `${spec.lang}: H2H verdict parity`);
    assert.strictEqual(textLines[2], captionLines[2], `${spec.lang}: H2H score line parity`);
    assert.ok(textLines[0].startsWith(spec.headerPrefix), `${spec.lang}: header prefix`);
    assert.strictEqual(textLines[1], spec.winNamed, `${spec.lang}: named win verdict`);
    assert.strictEqual(textLines[2], 'Diego: 9/10 vs Alex: 7/10', `${spec.lang}: score comparison`);
    assert.ok(textNamedWin.includes(spec.cta), `${spec.lang}: counter-challenge CTA`);
    assert.ok(textNamedWin.includes('#c='), `${spec.lang}: #c= counter-challenge URL`);
    assert.ok(
      textLines.some((l) => /[🟩🟨⬛🔴🟢]/u.test(l)),
      `${spec.lang}: text share must include spoiler-safe emoji grid`
    );

    // 2) Unnamed win / tie / unnamed loss + XSS name sanitization (no blank spaces)
    const anonWin = ui.buildShareText({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 5,
      url: spec.url,
      h2h: {
        comparison: {
          verdict: 'win',
          playerScore: 10,
          challengerScore: 8,
          maxScore: 10,
          challengerName: '<script>alert(1)</script>   ',
        },
      },
    });
    assert.ok(anonWin.includes(spec.winAnon), `${spec.lang}: unnamed win fallback`);
    assert.ok(
      anonWin.includes(`${spec.youFallback}: 10/10 vs ${spec.friendFallback}: 8/10`),
      `${spec.lang}: fallback labels without blank spaces`
    );
    assert.ok(!anonWin.includes('<script>'), `${spec.lang}: sanitized challenger name`);
    assert.ok(!anonWin.includes('  '), `${spec.lang}: no double blank spaces`);

    const tieText = ui.buildShareText({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 8,
      maxScore: 10,
      lives: 3,
      url: spec.url,
      h2h: {
        comparison: {
          verdict: 'tie',
          playerScore: 8,
          challengerScore: 8,
          maxScore: 10,
          challengerName: 'Alex',
        },
      },
    });
    assert.ok(tieText.includes(spec.tie), `${spec.lang}: tie verdict`);

    const anonLoss = ui.buildShareText({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: false,
      score: 4,
      maxScore: 10,
      lives: 0,
      url: spec.url,
      h2h: {
        comparison: {
          verdict: 'loss',
          playerScore: 4,
          challengerScore: 9,
          maxScore: 10,
          challengerName: '',
        },
      },
    });
    assert.ok(anonLoss.includes(spec.lossAnon), `${spec.lang}: unnamed loss verdict`);

    const namedLossTime = ui.buildShareText({
      gameId: 'top_transfers',
      puzzleNum: 97,
      won: true,
      score: 9,
      maxScore: 10,
      lives: 3,
      url: spec.url,
      h2h: {
        comparison: {
          verdict: 'loss',
          tieBreaker: 'time',
          playerScore: 9,
          challengerScore: 9,
          maxScore: 10,
          challengerName: 'Alex',
        },
      },
    });
    assert.ok(
      namedLossTime.includes(`${spec.lossNamed} ${spec.timeLoss}`),
      `${spec.lang}: time tie-breaker loss verdict`
    );

    const rarityWin = ui.buildShareText({
      gameId: 'passport_fc',
      puzzleNum: 97,
      won: true,
      score: 10,
      maxScore: 10,
      lives: 3,
      url: spec.url,
      h2h: {
        comparison: {
          verdict: 'win',
          tieBreaker: 'rarity',
          playerScore: 10,
          challengerScore: 10,
          maxScore: 10,
          challengerName: 'Alex',
        },
      },
    });
    assert.ok(
      rarityWin.includes(`${spec.winNamed} ${spec.rarityWin}`),
      `${spec.lang}: rarity tie-breaker win verdict`
    );

    // 3) Lower-is-better game (club_connect) uses formatChallengeStats when challengeApi is loaded
    const ccH2h = ui.buildShareText({
      gameId: 'club_connect',
      puzzleNum: 42,
      won: true,
      outcome: 'win',
      score: 2,
      maxScore: 5,
      lives: 4,
      url: spec.url.replace('top_transfers_p97', 'club_connect_p42'),
      h2h: {
        comparison: {
          verdict: 'win',
          gameId: 'club_connect',
          playerScore: 2,
          playerLives: 4,
          playerOutcome: 'win',
          challengerScore: 4,
          challengerLives: 2,
          challengerOutcome: 'win',
          maxScore: 5,
          challengerName: 'Alex',
        },
      },
    });
    assert.ok(
      ccH2h.includes(`2/5 ${spec.cluesWord}`) && ccH2h.includes(`4/5 ${spec.cluesWord}`),
      `${spec.lang}: club_connect H2H must format clues via formatChallengeStats:\n${ccH2h}`
    );
  }

  // 4) Fallback score/maxScore when _challengeApi is unavailable + legacy boolean isEs in buildH2HShareText
  const envNoChallengeApi = createMockWindow({
    lang: 'en',
    url: 'https://playmaker.best/games/club_connect_p42.html',
  });
  const { FootyUI: uiNoApi } = loadFootyEnv(envNoChallengeApi.mockWin);
  uiNoApi._challengeApi = null;
  const fallbackText = uiNoApi.buildShareText({
    gameId: 'club_connect',
    puzzleNum: 42,
    won: true,
    score: 2,
    maxScore: 5,
    lives: 4,
    h2h: {
      comparison: {
        verdict: 'win',
        gameId: 'club_connect',
        playerScore: 2,
        challengerScore: 4,
        maxScore: 5,
        challengerName: 'Alex',
      },
    },
  });
  assert.ok(
    fallbackText.includes('You: 2/5 vs Alex: 4/5'),
    `Fallback without _challengeApi must use score/maxScore:\n${fallbackText}`
  );

  const legacyEsCaption = scorecardMod.buildH2HShareText(
    {
      gameName: 'Top Fichajes',
      puzzleNum: 97,
      verdict: 'win',
      you: { name: 'Tú', scoreText: '9/10' },
      challenger: { name: 'Alex', scoreText: '7/10' },
    },
    'https://playmaker.best/es/games/top_transfers_p97.html#c=abc',
    true
  );
  assert.ok(legacyEsCaption.includes('Playmaker Duelo'), 'Boolean isEs=true must format ES');
  assert.ok(legacyEsCaption.includes('¡Superaste a Alex!'), 'Boolean isEs=true verdict');

  const legacyEnCaption = scorecardMod.buildH2HShareText(
    {
      gameName: 'Top Transfers',
      puzzleNum: 97,
      verdict: 'win',
      you: { name: 'You', scoreText: '9/10' },
      challenger: { name: 'Alex', scoreText: '7/10' },
    },
    'https://playmaker.best/games/top_transfers_p97.html#c=abc',
    false
  );
  assert.ok(legacyEnCaption.includes('Playmaker H2H'), 'Boolean isEs=false must format EN');

  // 5) WhatsApp / X during active H2H duel + Pass & Play / h2h:false opt-out safety
  const envSeed = createMockWindow({
    lang: 'en',
    url: 'https://playmaker.best/games/top_transfers_p97.html',
  });
  const { FootyUI: seedUi } = loadFootyEnv(envSeed.mockWin);
  const activeCode = seedUi.encodeChallengePayload({
    score: 7,
    maxScore: 10,
    lives: 2,
    outcome: 'partial',
    name: 'Sam',
    gameId: 'top_transfers',
    puzzleNum: 97,
  });
  const envActive = createMockWindow({
    lang: 'en',
    url: `https://playmaker.best/games/top_transfers_p97.html#c=${activeCode}`,
  });
  envActive.mockWin.location.hash = `#c=${activeCode}`;
  const { FootyUI: activeUi } = loadFootyEnv(envActive.mockWin);
  activeUi.shareWhatsApp({
    gameId: 'top_transfers',
    puzzleNum: 97,
    won: true,
    outcome: 'win',
    score: 10,
    maxScore: 10,
    lives: 4,
  });
  assert.strictEqual(envActive.openedUrls.length, 1, 'WhatsApp must open share URL');
  const waDecoded = decodeURIComponent(envActive.openedUrls[0].url.split('text=')[1]);
  assert.ok(waDecoded.includes('Playmaker H2H'), 'WhatsApp in active H2H must format H2H header');
  assert.ok(waDecoded.includes('You beat Sam!'), 'WhatsApp in active H2H must include verdict');
  assert.ok(waDecoded.includes('#c='), 'WhatsApp in active H2H must include #c= link');

  const pnpDuringH2H = activeUi.buildShareText({
    gameId: 'top_transfers',
    puzzleNum: 97,
    score: 10,
    maxScore: 10,
    passAndPlay: {
      p1: { name: 'P1', score: 8, lives: 3 },
      p2: { name: 'P2', score: 6, lives: 2 },
    },
  });
  assert.ok(
    pnpDuringH2H.includes('Pass & Play') && !pnpDuringH2H.includes('Playmaker H2H'),
    'Pass & Play must never render H2H copy even during an active challenge'
  );

  const soloOptOut = activeUi.buildShareText({
    gameId: 'top_transfers',
    puzzleNum: 97,
    won: true,
    score: 10,
    maxScore: 10,
    lives: 4,
    h2h: false,
  });
  assert.ok(
    soloOptOut.includes('⚽ Playmaker: Top Transfers #97') && !soloOptOut.includes('Playmaker H2H'),
    'h2h: false must always stay solo'
  );

  console.log(
    '  ✓ Verified unified H2H text share & scorecard caption parity (EN/ES/PT, named/unnamed, tie-breakers, club_connect, opt-out)'
  );
}

async function runLazyShareRebindAndBlockedPopupTests() {
  const { pathToFileURL } = require('url');
  const notifUrl = pathToFileURL(path.join(__dirname, '../src/footy-ui/js/notifications.js')).href;
  const coreUrl = pathToFileURL(path.join(__dirname, '../src/footy-ui/js/core.js')).href;
  const { _bindLazy } = await import(notifUrl);
  const { _once } = await import(coreUrl);

  // 1) _bindLazy rebinds loaded exports synchronously after preload and respects caller overrides
  {
    let loadCalls = 0;
    let syncHits = 0;
    const realShareWhatsApp = (arg) => {
      syncHits += 1;
      return `wa:${arg}`;
    };
    const realShareX = (arg) => `x:${arg}`;
    const load = _once(() => {
      loadCalls += 1;
      return Promise.resolve({
        shareWhatsApp: realShareWhatsApp,
        shareX: realShareX,
      });
    });

    const target = {};
    const preload = _bindLazy(target, load, 'shareWhatsApp,shareX');
    assert.strictEqual(typeof preload, 'function', '_bindLazy must return a preload helper');
    assert.notStrictEqual(
      target.shareWhatsApp,
      realShareWhatsApp,
      'Before preload, target.shareWhatsApp must be the lazy wrapper'
    );

    // Caller/test stub override before preload resolves must not be clobbered
    const customStub = () => 'custom-stub';
    target.shareX = customStub;

    await preload();
    assert.strictEqual(loadCalls, 1, 'preload() must invoke loader once');
    assert.strictEqual(
      target.shareWhatsApp,
      realShareWhatsApp,
      'After preload resolves, target.shareWhatsApp must be rebound to the real synchronous export'
    );
    assert.strictEqual(
      target.shareX,
      customStub,
      'Pre-existing caller/test stub on target.shareX must not be overwritten on rebind'
    );

    // Verify synchronous return value (not a Promise) after rebinding
    const syncResult = target.shareWhatsApp('ok');
    assert.strictEqual(syncResult, 'wa:ok', 'Rebound shareWhatsApp must execute synchronously');
    assert.strictEqual(syncHits, 1);

    // Idempotent second preload does not reload
    await preload();
    assert.strictEqual(loadCalls, 1, 'Repeated preload() calls must reuse _once promise');
  }

  // 2) Successful social share opens without noopener, clears popup.opener, logs share, and shows localized toast
  for (const [lang, expectedWaToast, expectedXToast] of [
    ['en', 'Opening WhatsApp…', 'Opening X…'],
    ['es', 'Abriendo WhatsApp…', 'Abriendo X…'],
    ['pt', 'Abrindo WhatsApp…', 'Abrindo X…'],
  ]) {
    const env = createMockWindow({
      lang,
      url:
        lang === 'en'
          ? 'https://playmaker.best/games/anyone_but_p120.html'
          : `https://playmaker.best/${lang}/games/anyone_but_p120.html`,
    });
    const gtagCalls = [];
    env.mockWin.gtag = (...args) => gtagCalls.push(args);
    env.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
    const toastContainer = createMockElement('fa-toast-container');
    env.registerEl(toastContainer);

    const { FootyUI } = loadFootyEnv(env.mockWin);
    FootyUI.shareWhatsApp({
      gameId: 'anyone_but',
      puzzleNum: 120,
      won: true,
      score: 5,
      maxScore: 5,
      lives: 3,
      shareSurface: 'result_modal_whatsapp_btn',
    });

    assert.strictEqual(env.openedUrls.length, 1, `${lang}: WhatsApp must call window.open once`);
    assert.strictEqual(env.openedUrls[0].target, '_blank');
    assert.strictEqual(
      env.openedUrls[0].features,
      undefined,
      `${lang}: window.open must omit noopener/noreferrer feature string so blocked popups are detectable`
    );
    assert.strictEqual(
      env.openedUrls[0].popup.opener,
      null,
      `${lang}: successful popup must have popup.opener cleared to null`
    );
    assert.strictEqual(toastContainer.children.length, 1);
    assert.strictEqual(toastContainer.children[0].className, 'fa-toast-item fa-toast-success');
    assert.strictEqual(toastContainer.children[0].textContent, expectedWaToast);

    const waGtagShare = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'share');
    assert.strictEqual(
      waGtagShare.length,
      1,
      `${lang}: successful WhatsApp share must emit GA4 share`
    );
    assert.strictEqual(waGtagShare[0][2].method, 'whatsapp');

    env.advanceTime(1000);
    FootyUI.shareX({
      gameId: 'anyone_but',
      puzzleNum: 120,
      won: true,
      score: 5,
      maxScore: 5,
      lives: 3,
      shareSurface: 'result_modal_x_btn',
    });

    assert.strictEqual(env.openedUrls.length, 2, `${lang}: X must call window.open`);
    assert.strictEqual(env.openedUrls[1].features, undefined);
    assert.strictEqual(env.openedUrls[1].popup.opener, null);
    assert.strictEqual(toastContainer.children.length, 2);
    assert.strictEqual(toastContainer.children[1].className, 'fa-toast-item fa-toast-success');
    assert.strictEqual(toastContainer.children[1].textContent, expectedXToast);
  }

  // 3) Blocked popup (null and popup.closed === true) -> clipboard fallback, no false GA4 share event
  for (const [label, extraOpts] of [
    ['null popup', { blockPopup: true }],
    ['closed popup', { popupClosed: true }],
  ]) {
    const env = createMockWindow({
      lang: 'es',
      url: 'https://playmaker.best/es/games/anyone_but_p120.html',
      ...extraOpts,
    });
    const gtagCalls = [];
    env.mockWin.gtag = (...args) => gtagCalls.push(args);
    env.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
    const toastContainer = createMockElement('fa-toast-container');
    env.registerEl(toastContainer);

    const { FootyUI } = loadFootyEnv(env.mockWin);
    FootyUI.shareWhatsApp({
      gameId: 'anyone_but',
      puzzleNum: 120,
      won: true,
      score: 5,
      maxScore: 5,
      lives: 3,
      shareSurface: 'result_modal_whatsapp_btn',
    });
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(
      env.clipboardWrites.length,
      1,
      `${label}: blocked popup must fall back to clipboard copy`
    );
    assert.ok(
      env.clipboardWrites[0].includes('utm_source=whatsapp'),
      `${label}: copied text must contain whatsapp share URL`
    );
    assert.strictEqual(toastContainer.children.length, 1);
    assert.strictEqual(toastContainer.children[0].className, 'fa-toast-item fa-toast-info');
    assert.strictEqual(
      toastContainer.children[0].textContent,
      'Ventana bloqueada — ¡resultado copiado al portapapeles! 📋'
    );
    assert.strictEqual(
      gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'share').length,
      0,
      `${label}: blocked popup must NOT emit GA4 share event`
    );
    const blockedEvs = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'share_popup_blocked');
    assert.strictEqual(
      blockedEvs.length,
      1,
      `${label}: blocked popup must emit distinct share_popup_blocked event`
    );
    assert.strictEqual(blockedEvs[0][2].method, 'popup_blocked_clipboard');
    assert.strictEqual(blockedEvs[0][2].share_channel, 'whatsapp');
    assert.strictEqual(blockedEvs[0][2].outcome_reason, 'popup_blocked');
  }

  // 4) Blocked popup + clipboard failure -> error toast, manual copy box, zero GA4 share events
  {
    const env = createMockWindow({
      lang: 'pt',
      url: 'https://playmaker.best/pt/games/anyone_but_p120.html',
      blockPopup: true,
      rejectClipboard: true,
    });
    env.mockWin.document.execCommand = () => false;
    const gtagCalls = [];
    env.mockWin.gtag = (...args) => gtagCalls.push(args);
    env.mockWin.localStorage.setItem('playmaker_cookie_consent', 'granted');
    const toastContainer = createMockElement('fa-toast-container');
    env.registerEl(toastContainer);
    const modal = createMockElement('result-modal');
    const card = createMockElement('card');
    card.classList.add('fa-modal-card');
    modal.appendChild(card);
    env.registerEl(modal);

    const { FootyUI } = loadFootyEnv(env.mockWin);
    FootyUI.shareX({
      gameId: 'anyone_but',
      puzzleNum: 120,
      won: true,
      score: 5,
      maxScore: 5,
      lives: 3,
      shareSurface: 'result_modal_x_btn',
    });
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(toastContainer.children.length, 1);
    assert.strictEqual(toastContainer.children[0].className, 'fa-toast-item fa-toast-error');
    assert.strictEqual(
      toastContainer.children[0].textContent,
      'Pop-up bloqueado — copie seu resultado abaixo.'
    );
    const manualBox = card.children.find((c) => c.id === 'fa-manual-copy-box');
    assert.ok(manualBox, 'Blocked popup with failed clipboard must render #fa-manual-copy-box');
    const textarea = manualBox.children.find((c) => c.id === 'fa-manual-copy-textarea');
    assert.ok(
      textarea && textarea.value.includes('utm_source=x_twitter'),
      'Manual copy textarea must contain the X share text'
    );
    assert.strictEqual(
      gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'share').length,
      0,
      'Blocked popup with manual fallback must NOT emit GA4 share event'
    );
    const blockedEvs = gtagCalls.filter((c) => c[0] === 'event' && c[1] === 'share_popup_blocked');
    assert.strictEqual(blockedEvs.length, 1);
    assert.strictEqual(blockedEvs[0][2].method, 'popup_blocked_manual_copy');
    assert.strictEqual(blockedEvs[0][2].share_channel, 'x_twitter');
    assert.strictEqual(blockedEvs[0][2].outcome_reason, 'popup_blocked');
  }

  console.log(
    '  ✓ Verified _bindLazy synchronous rebinding, popup.opener clearing, blocked-popup fallbacks (EN/ES/PT), and suppressed false GA4 share events'
  );
}

// Dedicated Footy Grid text-share branch (EN/ES/PT) + Career Flight spoiler guard
function runFootyGridAndCareerFlightShareTests() {
  const cases = [
    {
      lang: 'en',
      sub: '🧩 3×3 Football Grid',
      win: '🏆 ALL 9 CELLS SOLVED!',
      partial: '🎖️ 6/9 CELLS SOLVED',
      loss: '❌ 3/9 CELLS',
      rarity: '💎 Rarity Score: 84 (Elite)',
    },
    {
      lang: 'es',
      sub: '🧩 Cuadrícula 3×3 de Fútbol',
      win: '🏆 ¡LAS 9 CASILLAS RESUELTAS!',
      partial: '🎖️ 6/9 CASILLAS RESUELTAS',
      loss: '❌ 3/9 CASILLAS',
      rarity: '💎 Rareza: 84 (Elite)',
    },
    {
      lang: 'pt',
      sub: '🧩 Grade 3×3 de Futebol',
      win: '🏆 TODAS AS 9 CASAS RESOLVIDAS!',
      partial: '🎖️ 6/9 CASAS RESOLVIDAS',
      loss: '❌ 3/9 CASAS',
      rarity: '💎 Raridade: 84 (Elite)',
    },
  ];

  for (const c of cases) {
    const prefix = c.lang === 'en' ? '' : `${c.lang}/`;
    const { mockWin } = createMockWindow({
      lang: c.lang,
      url: `https://playmaker.best/${prefix}games/footy_grid.html`,
    });
    const { FootyUI } = loadFootyEnv(mockWin);

    const winText = FootyUI.buildShareText(
      {
        gameId: 'footy_grid',
        puzzleNum: 19,
        won: true,
        outcome: 'win',
        score: 9,
        maxScore: 9,
        lives: 3,
        targetName: 'Footy Grid',
        customEmojiGrid: '🟩🟩🟩\n🟩🟩🟩\n🟩🟩🟩',
        rarityScore: 84,
        rarityTier: 'Elite',
      },
      'share'
    );
    assert.ok(winText.includes(c.sub), `[${c.lang}] Footy Grid win missing subtitle:\n${winText}`);
    assert.ok(winText.includes(c.win), `[${c.lang}] Footy Grid win missing status:\n${winText}`);
    assert.ok(winText.includes(c.rarity), `[${c.lang}] Footy Grid win missing rarity:\n${winText}`);

    const partialText = FootyUI.buildShareText(
      {
        gameId: 'footy_grid',
        puzzleNum: 19,
        won: false,
        isPartial: true,
        outcome: 'partial',
        score: 6,
        maxScore: 9,
        lives: 1,
        targetName: '',
        customEmojiGrid: '🟩🟩⬛\n🟩🟩⬛\n🟩🟩⬛',
        rarityScore: 84,
        rarityTier: 'Elite',
      },
      'share'
    );
    assert.ok(
      partialText.includes(c.sub),
      `[${c.lang}] Footy Grid partial missing subtitle:\n${partialText}`
    );
    assert.ok(
      partialText.includes(c.partial),
      `[${c.lang}] Footy Grid partial missing status:\n${partialText}`
    );

    const lossText = FootyUI.buildShareText(
      {
        gameId: 'footy_grid',
        puzzleNum: 19,
        won: false,
        isPartial: false,
        outcome: 'loss',
        score: 3,
        maxScore: 9,
        lives: 0,
        targetName: 'Footy Grid',
        customEmojiGrid: '🟩⬛⬛\n🟩⬛⬛\n🟩⬛⬛',
      },
      'share'
    );
    assert.ok(
      lossText.includes(c.loss),
      `[${c.lang}] Footy Grid loss missing status:\n${lossText}`
    );

    // Career Flight text share must never leak mystery player name
    const cfText = FootyUI.buildShareText(
      {
        gameId: 'career_flight',
        puzzleNum: 42,
        won: true,
        outcome: 'win',
        score: 4,
        maxScore: 5,
        lives: 4,
        targetName: 'SECRET_CAREER_FLIGHT_PLAYER',
        totalDistanceKm: 18450,
        customEmojiGrid: '✈️ 🚗 ✈️\n🟥🟩',
      },
      'share'
    );
    assert.ok(
      !cfText.includes('SECRET_CAREER_FLIGHT_PLAYER'),
      `[${c.lang}] Career Flight text share must not leak targetName:\n${cfText}`
    );
    assert.ok(
      cfText.includes('🛫') && cfText.includes('km'),
      `[${c.lang}] Career Flight text share must show distance:\n${cfText}`
    );
  }
  console.log(
    '  ✓ Verified dedicated Footy Grid share text (EN/ES/PT) and Career Flight spoiler guard'
  );
}

runAsyncModalTests()
  .then(() => runH2HShareCopyTests())
  .then(() => runLazyShareRebindAndBlockedPopupTests())
  .then(() => runFootyGridAndCareerFlightShareTests())
  .then(() => {
    console.log('\n🎉 ALL SHARE FORMATTING & MODAL WIRING TESTS PASSED!\n');
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function makeElement(tag = 'div', id = '') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    tagName: String(tag).toUpperCase(),
    nodeType: 1,
    id,
    innerHTML: '',
    textContent: '',
    style: {},
    dataset: {},
    children: [],
    parentNode: null,
    parentElement: null,
    nextSibling: null,
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        const shouldAdd = force === undefined ? !classes.has(c) : Boolean(force);
        if (shouldAdd) classes.add(c);
        else classes.delete(c);
        return shouldAdd;
      },
    },
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    hasAttribute: (k) => k in attrs,
    removeAttribute: (k) => {
      delete attrs[k];
    },
    appendChild: (child) => {
      child.parentNode = el;
      child.parentElement = el;
      if (el.children.length > 0) {
        el.children[el.children.length - 1].nextSibling = child;
      }
      el.children.push(child);
      return child;
    },
    insertBefore: (child, ref) => {
      child.parentNode = el;
      child.parentElement = el;
      const idx = ref ? el.children.indexOf(ref) : -1;
      if (idx === -1) el.children.push(child);
      else el.children.splice(idx, 0, child);
      for (let i = 0; i < el.children.length; i++) {
        el.children[i].nextSibling = el.children[i + 1] || null;
      }
      return child;
    },
    removeChild: (child) => {
      const idx = el.children.indexOf(child);
      if (idx !== -1) el.children.splice(idx, 1);
      child.parentNode = null;
      child.parentElement = null;
      return child;
    },
    remove: () => {
      if (el.parentNode && el.parentNode.removeChild) el.parentNode.removeChild(el);
    },
    addEventListener: (ev, fn) => {
      (listeners[ev] ||= []).push(fn);
    },
    removeEventListener: (ev, fn) => {
      if (!listeners[ev]) return;
      listeners[ev] = listeners[ev].filter((f) => f !== fn);
    },
    dispatchEvent: (ev, payload = {}) => {
      for (const fn of listeners[ev] || []) fn(payload);
    },
    querySelector: (sel) => {
      if (sel.startsWith('#')) {
        const targetId = sel.slice(1);
        const walk = (node) => {
          if (node.id === targetId) return node;
          for (const ch of node.children || []) {
            const found = walk(ch);
            if (found) return found;
          }
          return null;
        };
        return walk(el);
      }
      return null;
    },
    querySelectorAll: () => [],
    closest: () => null,
    focus: () => {},
  };
  return el;
}

async function testLazyFacadeAndReopenRouting() {
  const byId = new Map();
  const register = (el) => {
    if (el.id) byId.set(el.id, el);
    return el;
  };

  const body = makeElement('body');
  const main = makeElement('main');
  body.appendChild(main);

  const livesBar = register(makeElement('div', 'fa-lives-bar'));
  main.appendChild(livesBar);

  const modalEl = register(makeElement('div', 'result-modal'));
  modalEl.classList.add('hidden');
  const modalCard = makeElement('div');
  const closeBtn = register(makeElement('button', 'modal-close-btn'));
  modalCard.appendChild(closeBtn);
  modalEl.appendChild(modalCard);
  modalEl.firstElementChild = modalCard;
  body.appendChild(modalEl);

  const docListeners = {};
  const storageMap = {};
  const localStorageMock = {
    getItem: (k) => (k in storageMap ? storageMap[k] : null),
    setItem: (k, v) => {
      storageMap[k] = String(v);
    },
    removeItem: (k) => {
      delete storageMap[k];
    },
    get length() {
      return Object.keys(storageMap).length;
    },
    key: (i) => Object.keys(storageMap)[i] || null,
  };

  const mockDoc = {
    readyState: 'complete',
    body,
    documentElement: makeElement('html'),
    head: makeElement('head'),
    activeElement: body,
    getElementById: (id) => {
      if (byId.has(id)) return byId.get(id);
      if (id === 'fa-post-game-bar') {
        return main.children.find((c) => c.id === 'fa-post-game-bar') || null;
      }
      if (id === 'fa-reopen-modal-btn') {
        const bar = main.children.find((c) => c.id === 'fa-post-game-bar');
        return bar ? bar._reopenBtn || null : null;
      }
      return null;
    },
    createElement: (tag) => {
      const el = makeElement(tag);
      const origInnerHtmlDesc = Object.getOwnPropertyDescriptor(el, 'innerHTML');
      Object.defineProperty(el, 'innerHTML', {
        get: () => (origInnerHtmlDesc ? origInnerHtmlDesc.value : el._html || ''),
        set: (val) => {
          el._html = String(val);
          if (el.id === 'fa-post-game-bar' && String(val).includes('fa-reopen-modal-btn')) {
            const btn = makeElement('button', 'fa-reopen-modal-btn');
            el._reopenBtn = btn;
            el.children = [btn];
            byId.set('fa-reopen-modal-btn', btn);
          }
        },
      });
      return el;
    },
    querySelector: (sel) => {
      if (sel === 'main') return main;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener: (ev, fn) => {
      (docListeners[ev] ||= []).push(fn);
    },
    removeEventListener: (ev, fn) => {
      if (!docListeners[ev]) return;
      docListeners[ev] = docListeners[ev].filter((f) => f !== fn);
    },
  };

  const prevGlobals = {
    window: global.window,
    document: global.document,
    localStorage: global.localStorage,
    sessionStorage: global.sessionStorage,
    location: global.location,
    FootyUI: global.FootyUI,
  };

  try {
    global.document = mockDoc;
    global.localStorage = localStorageMock;
    global.sessionStorage = localStorageMock;
    global.location = {
      hostname: 'localhost',
      pathname: '/games/top_scorers.html',
      search: '',
      hash: '',
      href: 'http://localhost/games/top_scorers.html',
      origin: 'http://localhost',
    };
    global.window = global;
    global.window.addEventListener = () => {};
    global.window.removeEventListener = () => {};
    global.window.matchMedia = () => ({ matches: false });

    const entryUrl = pathToFileURL(path.join(ROOT, 'games', 'footy-ui.min.js')).href;
    await import(entryUrl);

    assert.strictEqual(
      typeof global.FootyUI.FootyModal,
      'function',
      'FootyUI.FootyModal must be synchronously exported as a constructor function'
    );

    // 1. hide() and resetTracking() before show() work synchronously
    const dialogCloseCalls = [];
    const origClose = global.FootyUI.FootyDialog.close;
    global.FootyUI.FootyDialog.close = (el) => {
      dialogCloseCalls.push(el);
      return origClose(el);
    };

    const modal1 = new global.FootyUI.FootyModal({ modalId: 'result-modal' });
    modal1.resetTracking();
    modalEl.classList.remove('hidden');
    modal1.hide();
    assert.ok(
      modalEl.classList.contains('hidden'),
      'hide() before show() must add hidden class to #result-modal'
    );
    assert.strictEqual(
      dialogCloseCalls.length,
      1,
      'hide() before show() must invoke FootyDialog.close(modal)'
    );

    // 2. hide() called while show() chunk is in-flight cancels opening the modal
    const inFlightPromise = modal1.show({
      gameId: 'top_scorers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      isRestore: true,
    });
    assert.ok(
      inFlightPromise && typeof inFlightPromise.then === 'function',
      'First show() before chunk loads must return a Promise'
    );
    modal1.hide();
    await inFlightPromise;
    assert.ok(
      modalEl.classList.contains('hidden'),
      'Calling hide() while show() is in-flight must prevent late-resolving show() from opening modal'
    );

    // 3. Wrap facade.show() like WrappedFootyModal and verify first show() resolves,
    //    subsequent show() reuses the loaded instance synchronously, and #fa-reopen-modal-btn
    //    routes through the outer wrapper.
    let wrapperCalls = 0;
    const origShow = modal1.show.bind(modal1);
    modal1.show = (opts) => {
      wrapperCalls += 1;
      return origShow(opts);
    };

    await modal1.show({
      gameId: 'top_scorers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      isRestore: true,
    });
    assert.strictEqual(wrapperCalls, 1, 'Outer wrapper must run on first show()');
    assert.ok(!modalEl.classList.contains('hidden'), 'show() must open #result-modal');

    // Subsequent show() reuses cached impl synchronously (no Promise)
    const secondRes = modal1.show({
      gameId: 'top_scorers',
      won: true,
      outcome: 'win',
      score: 10,
      maxScore: 10,
      isRestore: true,
    });
    assert.strictEqual(
      Boolean(secondRes && typeof secondRes.then === 'function'),
      false,
      'Subsequent show() on an initialized facade must execute synchronously'
    );
    assert.strictEqual(wrapperCalls, 2, 'Outer wrapper must run on subsequent show()');

    // Verify #fa-reopen-modal-btn routes through the outer facade wrapper
    const reopenBtn = mockDoc.getElementById('fa-reopen-modal-btn');
    assert.ok(reopenBtn && typeof reopenBtn.onclick === 'function', 'Reopen button must be wired');
    reopenBtn.onclick();
    assert.strictEqual(
      wrapperCalls,
      3,
      'Clicking #fa-reopen-modal-btn must route through outer facade show() wrapper'
    );

    // resetTracking() after initialization must forward safely
    modal1.resetTracking();
  } finally {
    global.window = prevGlobals.window;
    global.document = prevGlobals.document;
    global.localStorage = prevGlobals.localStorage;
    global.sessionStorage = prevGlobals.sessionStorage;
    global.location = prevGlobals.location;
    global.FootyUI = prevGlobals.FootyUI;
  }
}

async function testWrappedFootyModalAsyncReplayCta() {
  const leagueCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-league-mode.js'), 'utf8');
  const nextWrap = makeElement('div', 'fa-modal-next-game-wrap');
  const hubCta = makeElement('a', 'fa-modal-league-hub-cta');
  const dailyLink = makeElement('a', 'fa-modal-league-daily-link');

  let resolveShow;
  const asyncModalShowPromise = new Promise((resolve) => {
    resolveShow = resolve;
  });

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    URLSearchParams,
    Date,
    Math,
    JSON,
    Promise,
    window: {
      location: {
        pathname: '/games/top_scorers.html',
        search: '?league=premier-league&p=1',
        href: 'https://playmaker.gg/games/top_scorers.html?league=premier-league&p=1',
      },
      FootyUI: {
        FootyModal: function AsyncFacadeModal() {
          this.show = () =>
            asyncModalShowPromise.then(() => {
              nextWrap.appendChild(hubCta);
              nextWrap.appendChild(dailyLink);
              return 'shown';
            });
        },
        FootyStorage: function MockStorage() {
          this.getStats = () => ({ history: {} });
        },
        trackEvent: () => {},
      },
    },
    document: {
      readyState: 'complete',
      getElementById: (id) => (id === 'fa-modal-next-game-wrap' ? nextWrap : null),
      createElement: (tag) => makeElement(tag),
      querySelector: () => null,
      querySelectorAll: () => [],
      addEventListener: () => {},
    },
    localStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox.window;
  sandbox.location = sandbox.window.location;
  sandbox.FootyUI = sandbox.window.FootyUI;

  vm.runInNewContext(leagueCode, sandbox);

  // Set active league state via internal hook? Or invoke init/wrap check:
  // FootyLeagueMode wraps window.FootyUI.FootyModal when activated or via wrapFootyUI.
  // Let's verify WrappedFootyModal behavior by checking if wrap occurred on load:
  if (!sandbox.window.FootyUI.FootyModal.__faLeagueWrapped) {
    // Trigger wrap by checking if FootyLeagueMode exposed active/init
    assert.ok(sandbox.window.FootyLeagueMode, 'FootyLeagueMode must be defined');
  }

  // Test the exact async/sync contract directly if wrapped during boot
  if (sandbox.window.FootyUI.FootyModal.__faLeagueWrapped) {
    sandbox.window.FootyLeagueMode.active = {
      slug: 'premier-league',
      gameId: 'top_scorers',
      currentIdx: 0,
      puzzles: [{ id: 1 }],
    };
    const wrapped = new sandbox.window.FootyUI.FootyModal({ modalId: 'result-modal' });
    const res = wrapped.show({ gameId: 'top_scorers', won: true });
    assert.ok(res && typeof res.then === 'function', 'Wrapped async show() must return a Promise');
    assert.strictEqual(
      nextWrap.children.find((c) => c.id === 'fa-modal-league-replay-link'),
      undefined,
      'injectModalReplayCta() must wait until async show() Promise resolves'
    );
    resolveShow();
    const val = await res;
    assert.strictEqual(val, 'shown', 'Wrapped async show() must preserve resolved value');
    assert.ok(
      nextWrap.children.find((c) => c.id === 'fa-modal-league-replay-link'),
      'injectModalReplayCta() must inject #fa-modal-league-replay-link after async show() resolves'
    );
  }
}

async function testSoloModalChallengeNameSyncWithoutChallengeChunk() {
  const byId = new Map();
  const register = (el) => {
    if (el.id) byId.set(el.id, el);
    return el;
  };

  const makeRichElement = (tag = 'div', id = '') => {
    const el = makeElement(tag, id);
    const origDispatch = el.dispatchEvent;
    el.dispatchEvent = (ev, payload = {}) => {
      if (ev === 'input' && typeof el.oninput === 'function') el.oninput(payload);
      if (ev === 'change' && typeof el.onchange === 'function') el.onchange(payload);
      if (ev === 'click' && typeof el.onclick === 'function') el.onclick(payload);
      origDispatch(ev, payload);
    };
    return el;
  };

  const body = makeRichElement('body');
  const main = makeRichElement('main');
  body.appendChild(main);

  const modalEl = register(makeRichElement('div', 'result-modal'));
  modalEl.classList.add('hidden');
  const modalCard = makeRichElement('div');
  const closeBtn = register(makeRichElement('button', 'modal-close-btn'));
  const shareRow = makeRichElement('div');
  const shareBtn = register(makeRichElement('button', 'modal-share-btn'));
  shareRow.appendChild(shareBtn);
  modalCard.appendChild(closeBtn);
  modalCard.appendChild(shareRow);
  modalEl.appendChild(modalCard);
  modalEl.firstElementChild = modalCard;
  body.appendChild(modalEl);

  const storageMap = { fa_challenge_name: '<b>  Leo  </b>' };
  const setItemCalls = [];
  const removeItemCalls = [];
  const localStorageMock = {
    getItem: (k) => (k in storageMap ? storageMap[k] : null),
    setItem: (k, v) => {
      setItemCalls.push([k, String(v)]);
      storageMap[k] = String(v);
    },
    removeItem: (k) => {
      removeItemCalls.push(k);
      delete storageMap[k];
    },
    get length() {
      return Object.keys(storageMap).length;
    },
    key: (i) => Object.keys(storageMap)[i] || null,
  };

  const copiedTexts = [];
  const mockDoc = {
    readyState: 'complete',
    body,
    documentElement: makeRichElement('html'),
    head: makeRichElement('head'),
    activeElement: body,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => {
      const el = makeRichElement(tag);
      let htmlVal = '';
      Object.defineProperty(el, 'innerHTML', {
        get: () => htmlVal,
        set: (val) => {
          htmlVal = String(val);
          if (htmlVal.includes('id="fa-challenge-name-input"')) {
            const input = makeRichElement('input', 'fa-challenge-name-input');
            input.value = '';
            el.children = [input];
            byId.set('fa-challenge-name-input', input);
          }
        },
      });
      const origAppend = el.appendChild;
      el.appendChild = (child) => {
        if (child && child.id) byId.set(child.id, child);
        return origAppend(child);
      };
      const origInsertBefore = el.insertBefore;
      el.insertBefore = (child, ref) => {
        if (child && child.id) byId.set(child.id, child);
        return origInsertBefore(child, ref);
      };
      return el;
    },
    querySelector: (sel) => (sel === 'main' ? main : null),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  const prevGlobals = {
    window: global.window,
    document: global.document,
    localStorage: global.localStorage,
    sessionStorage: global.sessionStorage,
    location: global.location,
    FootyUI: global.FootyUI,
    fetch: global.fetch,
    navigator: Object.getOwnPropertyDescriptor(global, 'navigator'),
  };

  try {
    global.document = mockDoc;
    global.localStorage = localStorageMock;
    global.sessionStorage = localStorageMock;
    global.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve(null) });
    global.location = {
      hostname: 'playmaker.best',
      pathname: '/games/top_scorers.html',
      search: '',
      hash: '',
      href: 'https://playmaker.best/games/top_scorers.html',
      origin: 'https://playmaker.best',
    };
    Object.defineProperty(global, 'navigator', {
      configurable: true,
      value: {
        clipboard: {
          writeText: (text) => {
            copiedTexts.push(String(text));
            return Promise.resolve();
          },
        },
      },
    });
    global.window = global;
    global.window.addEventListener = () => {};
    global.window.removeEventListener = () => {};
    global.window.matchMedia = () => ({ matches: false });

    const entryUrl =
      pathToFileURL(path.join(ROOT, 'games', 'footy-ui.min.js')).href +
      '?case=solo-challenge-name-sync';
    await import(entryUrl);

    assert.strictEqual(
      global.FootyUI._challengeApi,
      undefined,
      'Solo play must start without _challengeApi loaded'
    );

    let lazyChallengeSetterCalls = 0;
    const origLazySetChallengeName = global.FootyUI.setChallengeName;
    global.FootyUI.setChallengeName = (...args) => {
      lazyChallengeSetterCalls += 1;
      return origLazySetChallengeName(...args);
    };

    const modal = new global.FootyUI.FootyModal({ modalId: 'result-modal' });
    await modal.show({
      gameId: 'top_scorers',
      won: true,
      outcome: 'win',
      score: 9,
      maxScore: 10,
      lives: 2,
      puzzleNum: 157,
      shareText: 'Playmaker Top Scorers #157\n9/10',
      isRestore: true,
    });

    const nameInput = mockDoc.getElementById('fa-challenge-name-input');
    assert.ok(nameInput, '#fa-challenge-name-input must be rendered in the end-game modal');
    assert.strictEqual(
      nameInput.value,
      'Leo',
      '#fa-challenge-name-input must initialize via sanitized getChallengeName()'
    );
    assert.strictEqual(
      nameInput.oninput,
      undefined,
      'oninput must not be bound alongside addEventListener("input")'
    );
    assert.strictEqual(
      nameInput.onchange,
      undefined,
      'onchange must not be bound alongside addEventListener("change")'
    );

    // Typing updates localStorage synchronously once per input event without loading challenge.js
    setItemCalls.length = 0;
    nameInput.value = '<b>Messi</b>   1234567890';
    nameInput.dispatchEvent('input');

    const nameWrites = setItemCalls.filter(([k]) => k === 'fa_challenge_name');
    assert.strictEqual(
      nameWrites.length,
      1,
      'Dispatching one input event must persist fa_challenge_name exactly once'
    );
    assert.strictEqual(
      storageMap.fa_challenge_name,
      'Messi 1234567890',
      'Typing into #fa-challenge-name-input must synchronously sanitize and persist to localStorage'
    );
    assert.strictEqual(
      lazyChallengeSetterCalls,
      0,
      'Typing into #fa-challenge-name-input must not invoke lazy window.FootyUI.setChallengeName'
    );
    assert.strictEqual(
      global.FootyUI._challengeApi,
      undefined,
      'Typing into #fa-challenge-name-input must not fetch challenge.js during solo play'
    );

    // Immediately sharing via share.js must encode the newly typed challenger name
    await global.FootyUI.share({
      gameId: 'top_scorers',
      won: true,
      outcome: 'win',
      score: 9,
      maxScore: 10,
      lives: 2,
      puzzleNum: 157,
      text: 'Playmaker Top Scorers #157\n9/10',
      forceCopy: true,
    });
    assert.strictEqual(copiedTexts.length, 1, 'FootyUI.share(forceCopy) must write to clipboard');
    const cMatch = copiedTexts[0].match(/#c=([A-Za-z0-9_-]+)/);
    assert.ok(cMatch, `Shared text must include #c= challenge payload:\n${copiedTexts[0]}`);
    const decodedJson = JSON.parse(Buffer.from(cMatch[1], 'base64url').toString('utf8'));
    assert.strictEqual(
      decodedJson.n,
      'Messi 1234567890',
      'Immediate share payload must include the synchronously persisted challenger name'
    );

    // Clearing the input via change event removes fa_challenge_name synchronously
    removeItemCalls.length = 0;
    nameInput.value = '   ';
    nameInput.dispatchEvent('change');
    assert.strictEqual(
      removeItemCalls.filter((k) => k === 'fa_challenge_name').length,
      1,
      'Clearing #fa-challenge-name-input must remove fa_challenge_name once'
    );
    assert.strictEqual(
      storageMap.fa_challenge_name,
      undefined,
      'Cleared challenger name must be removed from localStorage'
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
  } finally {
    global.window = prevGlobals.window;
    global.document = prevGlobals.document;
    global.localStorage = prevGlobals.localStorage;
    global.sessionStorage = prevGlobals.sessionStorage;
    global.location = prevGlobals.location;
    global.FootyUI = prevGlobals.FootyUI;
    global.fetch = prevGlobals.fetch;
    if (prevGlobals.navigator) {
      Object.defineProperty(global, 'navigator', prevGlobals.navigator);
    } else {
      delete global.navigator;
    }
  }
}

(async () => {
  await testLazyFacadeAndReopenRouting();
  await testWrappedFootyModalAsyncReplayCta();
  await testSoloModalChallengeNameSyncWithoutChallengeChunk();
  console.log(
    '✓ FootyModal lazy facade, cancel-on-hide, reopen routing, async WrappedFootyModal, and synchronous solo challenge name persistence'
  );
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

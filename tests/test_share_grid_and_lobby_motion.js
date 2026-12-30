/**
 * Unit tests for upgraded share grid feedback, X/Twitter share, inline PNG preview sheet,
 * shareCopy SFX cue, deferred lobby tactile motion CSS, and lobby filter card reveal.
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function makeMockEl(id = '', tag = 'div') {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const children = [];
  const el = {
    id,
    tagName: tag.toUpperCase(),
    nodeType: 1,
    style: {},
    innerHTML: '',
    textContent: '',
    value: '',
    hidden: false,
    disabled: false,
    parentElement: null,
    parentNode: null,
    children,
    get nextSibling() {
      if (!el.parentElement) return null;
      const idx = el.parentElement.children.indexOf(el);
      return idx >= 0 && idx + 1 < el.parentElement.children.length
        ? el.parentElement.children[idx + 1]
        : null;
    },
    classList: {
      add: (...c) => c.forEach((x) => classes.add(x)),
      remove: (...c) => c.forEach((x) => classes.delete(x)),
      contains: (c) => classes.has(c),
      toggle: (c, f) => {
        if (f === undefined) classes.has(c) ? classes.delete(c) : classes.add(c);
        else if (f) classes.add(c);
        else classes.delete(c);
      },
    },
    setAttribute: (k, v) => {
      attrs[k] = String(v);
    },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    removeAttribute: (k) => {
      delete attrs[k];
    },
    addEventListener: (ev, fn) => {
      (listeners[ev] ||= []).push(fn);
    },
    removeEventListener: () => {},
    dispatchEvent: (ev, obj = {}) => (listeners[ev] || []).forEach((fn) => fn(obj)),
    appendChild: (child) => {
      child.parentElement = el;
      child.parentNode = el;
      children.push(child);
      return child;
    },
    insertBefore: (n, ref) => {
      n.parentElement = el;
      n.parentNode = el;
      const idx = children.indexOf(ref);
      if (idx >= 0) children.splice(idx, 0, n);
      else children.push(n);
      return n;
    },
    remove: () => {},
    focus: () => {},
    select: () => {},
    querySelector: (sel) => {
      if (sel && sel.startsWith('#')) {
        const target = sel.slice(1);
        const q = [...children];
        while (q.length) {
          const cur = q.shift();
          if (cur.id === target) return cur;
          if (Array.isArray(cur.children)) q.push(...cur.children);
        }
      }
      if (sel && sel.includes('fa-modal-card')) {
        const q = [...children];
        while (q.length) {
          const cur = q.shift();
          if (cur.classList?.contains('fa-modal-card')) return cur;
          if (Array.isArray(cur.children)) q.push(...cur.children);
        }
      }
      return null;
    },
    querySelectorAll: () => [],
  };
  return el;
}

function createEnv(lang = 'en') {
  const byId = new Map();
  const body = makeMockEl('body', 'body');
  const timers = [];
  const opened = [];
  const clipboardWrites = [];
  const sfxCalls = [];
  let now = 2000000;

  const reg = (el) => {
    if (el.id) byId.set(el.id, el);
    return el;
  };

  const doc = {
    nodeType: 9,
    readyState: 'loading',
    documentElement: { lang, style: { setProperty: () => {} } },
    body,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => {
      const el = makeMockEl('', tag);
      const origSet = Object.getOwnPropertyDescriptor(el, 'id');
      let _id = '';
      Object.defineProperty(el, 'id', {
        get: () => _id,
        set: (v) => {
          _id = v;
          if (v) byId.set(v, el);
        },
        configurable: true,
        enumerable: true,
      });
      if (origSet && origSet.value) el.id = origSet.value;
      return el;
    },
    querySelector: (sel) => (sel?.startsWith('#') ? byId.get(sel.slice(1)) || null : null),
    querySelectorAll: () => [],
    addEventListener: () => {},
    execCommand: () => true,
  };

  const FakeDate = class extends Date {
    static now() {
      return now;
    }
  };

  const win = {
    location: {
      href:
        lang === 'es'
          ? 'https://playmaker.best/es/games/more_or_less.html'
          : 'https://playmaker.best/games/more_or_less.html',
      origin: 'https://playmaker.best',
      hostname: 'playmaker.best',
      pathname: lang === 'es' ? '/es/games/more_or_less.html' : '/games/more_or_less.html',
      search: '',
      hash: '',
    },
    document: doc,
    localStorage: {
      _s: { footy_lang: lang, playmaker_cookie_consent: 'granted' },
      getItem(k) {
        return k in this._s ? this._s[k] : null;
      },
      setItem(k, v) {
        this._s[k] = String(v);
      },
      removeItem(k) {
        delete this._s[k];
      },
    },
    sessionStorage: {
      _s: {},
      getItem(k) {
        return k in this._s ? this._s[k] : null;
      },
      setItem(k, v) {
        this._s[k] = String(v);
      },
      removeItem(k) {
        delete this._s[k];
      },
    },
    navigator: {
      userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
      clipboard: {
        writeText: (t) => {
          clipboardWrites.push(t);
          return Promise.resolve();
        },
      },
    },
    FootySfx: {
      play: (cue) => sfxCalls.push(cue),
      unlock: () => {},
    },
    open: (u, target, features) => {
      const popup = { closed: false, opener: win };
      opened.push({ url: u, target, features, popup });
      return popup;
    },
    fetch: () => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }),
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    setTimeout: (fn, ms) => {
      const id = timers.length + 1;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
    setInterval: () => 1,
    clearInterval: () => {},
    URL,
    URLSearchParams,
    Date: FakeDate,
    Math,
    JSON,
    Promise,
    console,
  };
  win.window = win;
  win.globalThis = win;

  const uiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
  vm.runInNewContext(uiCode, win);

  return {
    win,
    doc,
    byId,
    reg,
    timers,
    opened,
    clipboardWrites,
    sfxCalls,
    advanceTime: (ms) => {
      now += ms;
    },
    flushTimers: (minMs = 0) => {
      for (const t of timers) {
        if (!t.cleared && t.ms >= minMs) {
          t.cleared = true;
          t.fn();
        }
      }
    },
  };
}

async function run() {
  // 1. Verify shareCopy SFX cue exists in games/footy-sfx.js
  {
    const sfxSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-sfx.js'), 'utf8');
    assert.ok(sfxSrc.includes('shareCopy:'), 'games/footy-sfx.js must define shareCopy cue');
  }

  // 2. Verify EN copy button inline emerald morph -> revert + SFX + aria-live + X/Twitter + WhatsApp toast
  for (const lang of ['en', 'es']) {
    const env = createEnv(lang);
    const modal = env.reg(makeMockEl('result-modal', 'div'));
    const card = makeMockEl('', 'div');
    card.classList.add('fa-modal-card');
    modal.appendChild(card);
    const shareRow = makeMockEl('', 'div');
    const shareBtn = env.reg(makeMockEl('modal-share-btn', 'button'));
    shareRow.appendChild(shareBtn);
    card.appendChild(shareRow);
    const emojiPreview = env.reg(makeMockEl('modal-emoji-preview', 'div'));
    card.appendChild(emojiPreview);
    env.doc.body.appendChild(modal);

    const modalCtrl = new env.win.FootyUI.FootyModal({ modalId: 'result-modal' });
    modalCtrl.show({
      gameId: 'more_or_less',
      puzzleNum: 142,
      won: true,
      outcome: 'win',
      score: 5,
      maxScore: 5,
      lives: 3,
      emojiGrid: '🟢🟢🟢🟢🟢',
      isRestore: true,
    });

    const copyBtn = env.byId.get('modal-copy-btn');
    const waBtn = env.byId.get('modal-whatsapp-btn');
    const xBtn = env.byId.get('modal-x-btn');
    const imageBtn = env.byId.get('modal-image-btn');
    assert.ok(copyBtn, 'must create #modal-copy-btn');
    assert.ok(waBtn, 'must create #modal-whatsapp-btn');
    assert.ok(xBtn, 'must create #modal-x-btn');
    assert.ok(imageBtn, 'must create #modal-image-btn');
    assert.ok(
      xBtn.innerHTML.includes(lang === 'es' ? 'PUBLICAR EN X' : 'POST ON X'),
      `#modal-x-btn must render localized label for ${lang}`
    );
    assert.strictEqual(
      xBtn.getAttribute('aria-label'),
      null,
      `#modal-x-btn must not set a conflicting aria-label override for ${lang} (WCAG SC 2.5.3)`
    );
    assert.ok(
      xBtn.innerHTML.includes('aria-hidden="true"'),
      `#modal-x-btn decorative SVG must retain aria-hidden="true" for ${lang}`
    );

    // WCAG 2.2 SC 2.5.3: .fa-png-ready-badge aria-label must start with separated visible label
    const expectedPngAria =
      lang === 'es'
        ? 'Tarjeta PNG Lista: Abrir vista previa'
        : 'PNG Card Ready: Open scorecard preview';
    const expectedPngVisible =
      lang === 'es'
        ? '<span class="fa-png-ready-title">TARJETA PNG</span> <span class="fa-png-ready-sub">LISTA</span>'
        : '<span class="fa-png-ready-title">PNG CARD</span> <span class="fa-png-ready-sub">READY</span>';
    assert.ok(
      emojiPreview.innerHTML.includes(`aria-label="${expectedPngAria}"`),
      `.fa-png-ready-badge must set visible-prefix aria-label for ${lang}`
    );
    assert.ok(
      emojiPreview.innerHTML.includes(expectedPngVisible),
      `.fa-png-ready-badge must separate title and subtitle with a space for ${lang}`
    );
    assert.ok(
      emojiPreview.innerHTML.includes('class="fa-png-mini-card" aria-hidden="true"') &&
        emojiPreview.innerHTML.includes('<span class="fa-png-mini-score" data-score="5/5"></span>'),
      `.fa-png-ready-badge decorative mini-card score must render via data-score for ${lang}`
    );

    const defaultCopyHtml = copyBtn.innerHTML;
    copyBtn.onclick({ preventDefault: () => {} });
    await new Promise((r) => setImmediate(r));

    assert.strictEqual(
      copyBtn.classList.contains('is-copied'),
      true,
      '#modal-copy-btn must add is-copied class on clipboard copy'
    );
    assert.ok(
      copyBtn.innerHTML.includes(lang === 'es' ? 'COPIADO ✓' : 'COPIED ✓'),
      `#modal-copy-btn must morph to localized COPIED ✓ for ${lang}`
    );
    assert.ok(env.sfxCalls.includes('shareCopy'), 'Clipboard copy must trigger shareCopy SFX cue');

    // Flush polite aria-live announcer (30ms)
    env.flushTimers(0);
    const politeRegion = env.byId.get('fa-live-polite');
    assert.ok(politeRegion, 'aria-live polite region must be populated');
    assert.strictEqual(politeRegion.getAttribute('aria-live'), 'polite');

    // After 2000ms timer flush, #modal-copy-btn reverts cleanly
    assert.strictEqual(
      copyBtn.classList.contains('is-copied'),
      false,
      '#modal-copy-btn must remove is-copied after 2000ms'
    );
    assert.strictEqual(
      copyBtn.innerHTML,
      defaultCopyHtml,
      '#modal-copy-btn must restore default HTML after 2000ms'
    );

    // WhatsApp opens without noopener feature string, clears popup.opener, and emits confirmation toast
    const toastBox = env.byId.get('fa-toast-container');
    const beforeWaToasts = toastBox ? toastBox.children.length : 0;
    env.advanceTime(700);
    waBtn.onclick({ preventDefault: () => {} });
    assert.ok(
      env.opened.some(
        (o) =>
          o.url.startsWith('https://api.whatsapp.com/send?text=') &&
          o.features === undefined &&
          o.popup?.opener === null
      ),
      'WhatsApp share must open api.whatsapp.com without noopener and clear popup.opener'
    );
    assert.ok(
      (env.byId.get('fa-toast-container')?.children.length || 0) > beforeWaToasts,
      'WhatsApp share must emit confirmation toast'
    );

    // X/Twitter opens x.com/intent/tweet without noopener feature string, clears popup.opener, and emits confirmation toast
    const beforeXToasts = env.byId.get('fa-toast-container')?.children.length || 0;
    env.advanceTime(700);
    xBtn.onclick({ preventDefault: () => {} });
    assert.ok(
      env.opened.some(
        (o) =>
          o.url.startsWith('https://x.com/intent/tweet?text=') &&
          o.features === undefined &&
          o.popup?.opener === null
      ),
      'X share must open x.com/intent/tweet without noopener and clear popup.opener'
    );
    assert.ok(
      (env.byId.get('fa-toast-container')?.children.length || 0) > beforeXToasts,
      'X share must emit confirmation toast'
    );

    // Rapid repeated clicks on #modal-copy-btn must reset timer cleanly without corrupting default HTML
    env.advanceTime(700);
    copyBtn.onclick({ preventDefault: () => {} });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(copyBtn.classList.contains('is-copied'), true);
    assert.strictEqual(copyBtn.getAttribute('data-copied'), 'true');
    env.advanceTime(700);
    copyBtn.onclick({ preventDefault: () => {} });
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(copyBtn.classList.contains('is-copied'), true);
    env.flushTimers(0);
    assert.strictEqual(copyBtn.classList.contains('is-copied'), false);
    assert.strictEqual(copyBtn.getAttribute('data-copied'), null);
    assert.strictEqual(
      copyBtn.innerHTML,
      defaultCopyHtml,
      'Rapid repeated clicks on #modal-copy-btn must still restore original default HTML'
    );

    // Daily scorecard share with triggerEl must share identical is-copied, data-copied, SFX, and rapid-click revert behavior
    const hubShareBtn = makeMockEl('fa-hub-share-scorecard-btn', 'button');
    const defaultHubHtml = '<span>SHARE SCORECARD</span>';
    hubShareBtn.innerHTML = defaultHubHtml;
    const sfxBeforeHub = env.sfxCalls.length;
    await env.win.FootyUI.shareDailyScorecard({
      lang,
      forceClipboard: true,
      triggerEl: hubShareBtn,
      snapshot: { completed: 2, total: 12, games: [{ id: 'passport_fc', status: 'won' }] },
      arcadeStreak: 3,
    });
    assert.strictEqual(
      hubShareBtn.classList.contains('is-copied'),
      true,
      'shareDailyScorecard with triggerEl must add is-copied'
    );
    assert.strictEqual(
      hubShareBtn.getAttribute('data-copied'),
      'true',
      'shareDailyScorecard with triggerEl must set data-copied="true"'
    );
    assert.ok(
      hubShareBtn.innerHTML.includes(lang === 'es' ? 'COPIADO ✓' : 'COPIED ✓'),
      `shareDailyScorecard triggerEl must show localized COPIED ✓ for ${lang}`
    );
    assert.ok(
      env.sfxCalls.slice(sfxBeforeHub).includes('shareCopy'),
      'shareDailyScorecard clipboard copy must trigger shareCopy SFX cue'
    );
    // Rapid second click on triggerEl must not corrupt stored default HTML
    await env.win.FootyUI.shareDailyScorecard({
      lang,
      forceClipboard: true,
      triggerEl: hubShareBtn,
      snapshot: { completed: 2, total: 12, games: [{ id: 'passport_fc', status: 'won' }] },
      arcadeStreak: 3,
    });
    assert.strictEqual(hubShareBtn.classList.contains('is-copied'), true);
    env.flushTimers(0);
    assert.strictEqual(hubShareBtn.classList.contains('is-copied'), false);
    assert.strictEqual(hubShareBtn.getAttribute('data-copied'), null);
    assert.strictEqual(
      hubShareBtn.innerHTML,
      defaultHubHtml,
      'shareDailyScorecard triggerEl must restore original HTML after 2000ms even after rapid clicks'
    );

    // Inline PNG preview sheet opens from #modal-image-btn and exposes Save/Share/Close
    let saveCalled = false;
    let shareCalled = false;
    env.win.FootyUI.renderScorecardPreview = async () => ({
      dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
      title: 'Playmaker · More or Less #142',
      savePng: async () => {
        saveCalled = true;
        return { method: 'image_download', downloaded: true };
      },
      sharePng: async () => {
        shareCalled = true;
        return { method: 'web_share_image' };
      },
    });

    imageBtn.onclick({ preventDefault: () => {} });
    const sheet = env.byId.get('fa-png-preview-sheet');
    assert.ok(sheet, '#modal-image-btn must create #fa-png-preview-sheet');
    assert.strictEqual(sheet.classList.contains('hidden'), false);
    // Sheet must stay anchored directly after shareActionRow (not relocated below emojiPreviewEl)
    const sheetAnchorRow = imageBtn.parentElement;
    assert.strictEqual(
      sheet.parentElement,
      sheetAnchorRow.parentElement,
      '#fa-png-preview-sheet must share parent with shareActionRow'
    );
    const shareRowIdx = sheetAnchorRow.parentElement.children.indexOf(sheetAnchorRow);
    const sheetIdx = sheetAnchorRow.parentElement.children.indexOf(sheet);
    assert.strictEqual(
      sheetIdx,
      shareRowIdx + 1,
      '#fa-png-preview-sheet must be anchored directly after shareActionRow'
    );
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(sheet.getAttribute('aria-busy'), 'false');
    assert.ok(
      sheet.innerHTML.includes('fa-png-preview-stage'),
      'Preview sheet must render stage container'
    );
    // Verify save/share/close buttons exist in rendered markup
    assert.ok(sheet.innerHTML.includes('fa-png-save-btn'));
    assert.ok(sheet.innerHTML.includes('fa-png-share-btn'));
    assert.ok(sheet.innerHTML.includes('fa-png-close-btn'));
    assert.strictEqual(saveCalled, false);
    assert.strictEqual(shareCalled, false);

    // Second click on #modal-image-btn hides #fa-png-preview-sheet and returns focus
    let imageBtnFocused = false;
    imageBtn.focus = () => {
      imageBtnFocused = true;
    };
    imageBtn.onclick({ preventDefault: () => {} });
    assert.strictEqual(
      sheet.classList.contains('hidden'),
      true,
      'Second click on #modal-image-btn must hide #fa-png-preview-sheet'
    );
    assert.strictEqual(
      imageBtnFocused,
      true,
      'Toggling #fa-png-preview-sheet closed must return focus to #modal-image-btn'
    );
  }

  // 3. Verify critical CSS stays within the 57000 B budget (after co-locating above-the-fold CLS rules) and deferred CSS contains new tactile motion rules
  {
    const critBytes = fs.statSync(path.join(ROOT, 'games', 'footy-ui.min.css')).size;
    assert.ok(
      critBytes <= 57000,
      `games/footy-ui.min.css grew beyond 57000 B budget: ${critBytes} B`
    );
    const lobbyDefCss = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-lobby-deferred.css'),
      'utf8'
    );
    const modalProgressCss = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'css', 'modal-daily-progress.css'),
      'utf8'
    );
    for (const token of [
      '.glass-card:active',
      'scale(0.985)',
      'fa-seg-reveal',
      'fa-card-reveal-in',
      'prefers-reduced-motion: reduce',
      '.fa-daily-strip-share-btn.is-copied',
    ]) {
      assert.ok(lobbyDefCss.includes(token), `Lobby deferred CSS missing expected token: ${token}`);
    }
    for (const token of [
      '#modal-copy-btn.is-copied',
      '#fa-modal-share-scorecard-btn.is-copied',
      '#modal-x-btn',
      '.fa-png-preview-sheet',
      'max-height: min(220px, 30vh)',
    ]) {
      assert.ok(
        modalProgressCss.includes(token),
        `Lazy modal-daily-progress.css missing expected token: ${token}`
      );
    }
  }

  console.log('[test_share_grid_and_lobby_motion] PASS');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

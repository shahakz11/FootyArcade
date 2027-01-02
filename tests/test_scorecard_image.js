/**
 * Unit tests for lazy-loaded Canvas 2D PNG scorecard generator:
 * - Single-game & 12-game lobby Canvas 2D rendering (Dark, Light, High Contrast, EN/ES)
 * - navigator.canShare({ files }) / navigator.share({ files }) branching
 * - Desktop <a download> PNG fallback + toast
 * - AbortError cancellation handling
 * - FootyModal #modal-image-btn and FootyLobby #fa-hub-share-image-btn wiring
 * - Bilingual i18n key parity and lazy chunk isolation
 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

function createMockCanvasFactory() {
  const created = [];
  const factory = (w, h) => {
    const texts = [];
    const fillStyles = [];
    const calls = [];
    const ctx = {
      _fillStyle: '',
      get fillStyle() {
        return this._fillStyle;
      },
      set fillStyle(val) {
        this._fillStyle = val;
        if (typeof val === 'string') fillStyles.push(val);
      },
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      globalAlpha: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      translate: () => calls.push('translate'),
      scale: () => calls.push('scale'),
      beginPath: () => calls.push('beginPath'),
      closePath: () => calls.push('closePath'),
      moveTo: () => calls.push('moveTo'),
      lineTo: () => calls.push('lineTo'),
      quadraticCurveTo: () => calls.push('quadraticCurveTo'),
      bezierCurveTo: () => calls.push('bezierCurveTo'),
      arc: () => calls.push('arc'),
      fill: () => calls.push('fill'),
      stroke: () => calls.push('stroke'),
      fillRect: () => calls.push('fillRect'),
      strokeRect: () => calls.push('strokeRect'),
      fillText: (text) => {
        calls.push('fillText');
        texts.push(String(text));
      },
      measureText: (text) => ({ width: String(text).length * 14 }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
    };
    const canvas = {
      width: w || 0,
      height: h || 0,
      getContext: (type) => (type === '2d' ? ctx : null),
      toBlob: (cb, mime) => {
        calls.push(`toBlob:${mime}`);
        cb({ size: 2048, type: mime || 'image/png', _mockPng: true });
      },
      _texts: texts,
      _fillStyles: fillStyles,
      _calls: calls,
    };
    created.push(canvas);
    return canvas;
  };
  return { factory, created };
}

class MockFile {
  constructor(parts, name, opts = {}) {
    this.parts = parts;
    this.name = name;
    this.type = opts.type || '';
  }
}

async function runTests() {
  const scorecardMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'scorecard-image.js')).href
  );

  // 1. Palette verification (Default Light, Dark, Light, High Contrast)
  const defaultPal = scorecardMod.getScorecardPalette();
  const darkPal = scorecardMod.getScorecardPalette({ theme: 'dark', contrast: 'default' });
  const lightPal = scorecardMod.getScorecardPalette({ theme: 'light', contrast: 'default' });
  const hcDarkPal = scorecardMod.getScorecardPalette({ theme: 'dark', contrast: 'high' });
  const hcLightPal = scorecardMod.getScorecardPalette({ theme: 'light', contrast: 'high' });

  assert.strictEqual(
    defaultPal.theme,
    'light',
    'Default scorecard palette must be Editorial Light'
  );
  assert.strictEqual(
    defaultPal.accent,
    '#059669',
    'Default light palette must use Editorial Emerald'
  );
  assert.strictEqual(darkPal.theme, 'dark');
  assert.strictEqual(darkPal.accent, '#10b981', 'Dark palette must use Editorial Dark emerald');
  assert.strictEqual(darkPal.bgTop, '#0f172a', 'Dark palette must use Deep Slate background');
  assert.strictEqual(darkPal.cardBg, '#1e293b', 'Dark palette must use Slate card surface');
  assert.strictEqual(lightPal.theme, 'light');
  assert.notStrictEqual(darkPal.cardBg, lightPal.cardBg, 'Light mode must use light card surface');
  assert.strictEqual(hcDarkPal.tileWin, '#f97316', 'High Contrast must swap green tile to orange');
  assert.strictEqual(
    hcDarkPal.tilePartial,
    '#38bdf8',
    'High Contrast dark must swap yellow tile to sky-blue'
  );
  assert.strictEqual(
    hcLightPal.tilePartial,
    '#0284c7',
    'High Contrast light must swap yellow tile to accessible sky-blue'
  );

  // 2. Single-game Canvas 2D rendering (EN + Rarity + League Pack + High Contrast)
  {
    const { factory, created } = createMockCanvasFactory();
    const canvas = scorecardMod.renderGameScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Passport FC',
        puzzleNum: 142,
        leagueName: 'Premier League',
        subtitle: 'Arsenal',
        emojiGrid: '🟧🟧🟧🟧🟧\n🟧🟧🟦🟦⬛',
        score: 7,
        maxScore: 10,
        lives: 2,
        won: false,
        isPartial: true,
        outcome: 'partial',
        streak: 5,
        rarityScore: 92,
        rarityTier: 'Legendary',
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'high' },
      },
      factory
    );
    assert.strictEqual(created.length, 1);
    assert.strictEqual(canvas.width, 1080);
    assert.strictEqual(canvas.height, 1080);
    assert.ok(canvas._calls.includes('fillRect'), 'Must draw background');
    assert.ok(canvas._calls.includes('arc'), 'Must draw pitch geometry / emblem');
    assert.ok(canvas._texts.includes('PLAYMAKER'), 'Must include Playmaker brand header');
    assert.ok(canvas._texts.includes('playmaker.best'), 'Must include playmaker.best footer');
    assert.ok(canvas._texts.includes('#142'), 'Must include puzzle number');
    assert.ok(canvas._texts.includes('PREMIER LEAGUE'), 'Must include league pack badge');
    assert.ok(canvas._texts.includes('PASSPORT FC'), 'Must include game title');
    assert.ok(canvas._texts.includes('SOLID EFFORT!'), 'Must include partial outcome banner');
    assert.ok(
      canvas._texts.some((t) => t.includes('RARITY SCORE: 92') && t.includes('LEGENDARY')),
      'Must include rarity score and tier badge'
    );
    assert.ok(canvas._texts.includes('7/10'), 'Must include score');
    assert.ok(canvas._fillStyles.includes('#f97316'), 'Must draw High Contrast orange tiles');
    assert.ok(canvas._fillStyles.includes('#38bdf8'), 'Must draw High Contrast sky-blue tiles');
  }

  // 3. Single-game Canvas 2D rendering (Spanish + Light Mode)
  {
    const { factory } = createMockCanvasFactory();
    const canvas = scorecardMod.renderGameScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 88,
        subtitle: 'Real Madrid',
        emojiGrid: '🟩🟩🟩🟩🟩\n🟩🟩🟩🟩🟩',
        score: 10,
        maxScore: 10,
        lives: 4,
        won: true,
        lang: 'es',
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      factory
    );
    assert.ok(canvas._texts.includes('¡VICTORIA!'), 'Spanish victory banner required');
    assert.ok(canvas._texts.includes('PUNTOS'), 'Spanish score label required');
    assert.ok(canvas._texts.includes('VIDAS'), 'Spanish lives label required');
    assert.ok(canvas._fillStyles.includes('#ffffff'), 'Light mode card background required');
  }

  // 4. 12-game Lobby Daily Scorecard rendering (EN & ES)
  {
    const sampleGames = Array.from({ length: 12 }, (_, i) => ({
      id: `game_${i + 1}`,
      title: `Game ${i + 1}`,
      status: i < 4 ? 'won' : i === 4 ? 'partial' : i === 5 ? 'loss' : 'unplayed',
    }));
    const { factory } = createMockCanvasFactory();
    const canvasEn = scorecardMod.renderDailyScorecardCanvas(
      {
        games: sampleGames,
        completed: 6,
        total: 12,
        arcadeStreak: 5,
        dateStr: '2026-12-22',
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      factory
    );
    assert.strictEqual(canvasEn.width, 1080);
    assert.strictEqual(canvasEn.height, 1080);
    assert.ok(canvasEn._texts.includes('DAILY SCORECARD'));
    assert.ok(canvasEn._texts.includes('2026-12-22'));
    assert.ok(canvasEn._texts.includes('6/12 COMPLETED'));
    assert.ok(canvasEn._texts.includes('5-DAY STREAK'));
    assert.ok(canvasEn._texts.includes('Game 12'), 'All 12 games must be rendered');

    const canvasEs = scorecardMod.renderDailyScorecardCanvas(
      {
        games: sampleGames,
        completed: 6,
        total: 12,
        arcadeStreak: 5,
        dateStr: '2026-12-22',
        lang: 'es',
        displayPrefs: { theme: 'light', contrast: 'high' },
      },
      factory
    );
    assert.ok(canvasEs._texts.includes('RESUMEN DIARIO'));
    assert.ok(canvasEs._texts.includes('6/12 COMPLETADOS'));
    assert.ok(canvasEs._texts.includes('RACHA DE 5 DÍAS'));
  }

  // 5. exportScorecardBlob: mobile/touch navigator.canShare({ files }) -> navigator.share({ files })
  {
    let sharedPayload = null;
    let downloadCalled = false;
    const blob = { size: 1024, type: 'image/png' };
    const res = await scorecardMod.exportScorecardBlob(blob, {
      filename: 'playmaker-top_transfers-142.png',
      title: 'Playmaker · Top Transfers #142',
      text: 'Score 10/10',
      FileCtor: MockFile,
      navigatorObj: {
        maxTouchPoints: 5,
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148',
        canShare: (arg) => Array.isArray(arg?.files) && arg.files.length === 1,
        share: async (payload) => {
          sharedPayload = payload;
        },
      },
      downloadImpl: () => {
        downloadCalled = true;
        return true;
      },
    });
    assert.strictEqual(res.method, 'web_share_image');
    assert.strictEqual(downloadCalled, false, 'Must not download when Web Share files succeeds');
    assert.strictEqual(sharedPayload.files[0].name, 'playmaker-top_transfers-142.png');
    assert.strictEqual(sharedPayload.files[0].type, 'image/png');
  }

  // 6. exportScorecardBlob: AbortError cancellation on mobile does NOT fall back to download
  {
    let downloadCalled = false;
    const abortErr = new Error('User cancelled');
    abortErr.name = 'AbortError';
    const res = await scorecardMod.exportScorecardBlob(
      { size: 1024, type: 'image/png' },
      {
        filename: 'playmaker-test.png',
        FileCtor: MockFile,
        navigatorObj: {
          maxTouchPoints: 5,
          canShare: () => true,
          share: async () => {
            throw abortErr;
          },
        },
        downloadImpl: () => {
          downloadCalled = true;
          return true;
        },
      }
    );
    assert.strictEqual(res.method, 'cancelled');
    assert.strictEqual(downloadCalled, false, 'AbortError must not trigger download fallback');
  }

  // 7. exportScorecardBlob: Desktop fallback downloads PNG when canShare({ files }) is false
  {
    let downloadedName = '';
    const res = await scorecardMod.exportScorecardBlob(
      { size: 1024, type: 'image/png' },
      {
        filename: 'playmaker-daily-2026-12-22.png',
        FileCtor: MockFile,
        navigatorObj: { canShare: () => false, share: async () => {} },
        downloadImpl: (_blob, name) => {
          downloadedName = name;
          return true;
        },
      }
    );
    assert.strictEqual(res.method, 'image_download');
    assert.strictEqual(res.downloaded, true);
    assert.strictEqual(downloadedName, 'playmaker-daily-2026-12-22.png');
  }

  // 7b. exportScorecardBlob: Desktop non-touch skips navigator.share even when canShare({ files }) is true
  {
    let shareCalled = false;
    let downloadedName = '';
    const res = await scorecardMod.exportScorecardBlob(
      { size: 1024, type: 'image/png' },
      {
        filename: 'playmaker-desktop-share-gate.png',
        FileCtor: MockFile,
        navigatorObj: {
          maxTouchPoints: 0,
          userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
          canShare: () => true,
          share: async () => {
            shareCalled = true;
          },
        },
        windowObj: {
          matchMedia: () => ({ matches: false }),
        },
        downloadImpl: (_blob, name) => {
          downloadedName = name;
          return true;
        },
      }
    );
    assert.strictEqual(shareCalled, false, 'Desktop non-touch must skip navigator.share');
    assert.strictEqual(res.method, 'image_download');
    assert.strictEqual(res.downloaded, true);
    assert.strictEqual(downloadedName, 'playmaker-desktop-share-gate.png');
  }

  // 8. Bilingual i18n keys parity check in games/footy-i18n.js
  {
    const i18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
    const sb = { window: {}, document: {}, location: { pathname: '/' } };
    vm.runInNewContext(i18nCode, sb);
    const T = sb.window.FootyI18n.TRANSLATIONS;
    const requiredKeys = ['img_btn', 'img_wait', 'img_ok', 'img_err'];
    for (const key of requiredKeys) {
      assert.ok(T.en[key], `Missing EN i18n key: ${key}`);
      assert.ok(T.es[key], `Missing ES i18n key: ${key}`);
    }
  }

  // 9. FootyUI.shareImage() + FootyModal #modal-image-btn wiring in games/footy-ui.js
  {
    const footyUiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    const i18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
    const events = [];
    const elements = new Map();
    const mkEl = (tag, id = '') => {
      const children = [];
      const classes = new Set();
      const attrs = {};
      const el = {
        id,
        tagName: tag.toUpperCase(),
        style: {},
        innerHTML: '',
        textContent: '',
        disabled: false,
        children,
        classList: {
          add: (...c) => c.forEach((x) => classes.add(x)),
          remove: (...c) => c.forEach((x) => classes.delete(x)),
          contains: (c) => classes.has(c),
        },
        appendChild: (c) => {
          c.parentElement = el;
          c.parentNode = el;
          children.push(c);
          if (c.id) elements.set(c.id, c);
          return c;
        },
        insertBefore: (n, ref) => {
          n.parentElement = el;
          n.parentNode = el;
          const idx = children.indexOf(ref);
          if (idx >= 0) children.splice(idx, 0, n);
          else children.push(n);
          if (n.id) elements.set(n.id, n);
          return n;
        },
        querySelector: (sel) => {
          if (sel === '.fa-modal-card') return elements.get('modal-card') || null;
          if (sel && sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
          return null;
        },
        querySelectorAll: () => [],
        getAttribute: (k) => attrs[k] || null,
        setAttribute: (k, v) => {
          attrs[k] = String(v);
        },
        removeAttribute: (k) => {
          delete attrs[k];
        },
        addEventListener: () => {},
        remove: () => {},
        focus: () => {},
      };
      if (id) elements.set(id, el);
      return el;
    };

    const body = mkEl('body', 'body');
    const modal = mkEl('div', 'result-modal');
    const modalCard = mkEl('div', 'modal-card');
    modalCard.classList.add('fa-modal-card');
    const actionRow = mkEl('div', 'share-row');
    const shareBtn = mkEl('button', 'modal-share-btn');
    actionRow.appendChild(shareBtn);
    modalCard.appendChild(actionRow);
    modal.appendChild(modalCard);
    body.appendChild(modal);

    const storageMap = {};
    const sb = {
      window: null,
      document: {
        readyState: 'loading',
        documentElement: {
          lang: 'en',
          style: { setProperty: () => {} },
          classList: { add: () => {}, remove: () => {} },
          setAttribute: () => {},
        },
        head: mkEl('head', 'head'),
        body,
        getElementById: (id) => elements.get(id) || null,
        createElement: (tag) => mkEl(tag),
        querySelector: (sel) => (sel === 'header' ? null : null),
        querySelectorAll: () => [],
        addEventListener: () => {},
      },
      location: {
        hostname: 'playmaker.best',
        pathname: '/games/passport_fc.html',
        search: '',
        hash: '',
        href: 'https://playmaker.best/games/passport_fc.html',
      },
      navigator: { userAgent: 'Mozilla/5.0', maxTouchPoints: 0 },
      localStorage: {
        getItem: (k) => (k in storageMap ? storageMap[k] : null),
        setItem: (k, v) => {
          storageMap[k] = String(v);
        },
        removeItem: (k) => delete storageMap[k],
      },
      sessionStorage: { length: 0, key: () => null, getItem: () => null, setItem: () => {} },
      URL,
      URLSearchParams,
      File: MockFile,
      console,
      setTimeout,
      clearTimeout,
      Promise,
      Date,
      Math,
      JSON,
      RegExp,
      Array,
      Object,
      Number,
      String,
      Boolean,
      Error,
      Map,
      Set,
      gtag: (_cmd, eventName, params) => events.push({ eventName, params }),
      fetch: () => Promise.resolve({ ok: false, json: async () => ({}) }),
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => {},
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(i18nCode, sb);
    vm.runInContext(footyUiCode, sb);

    sb.FootyConsent.setConsent('granted');
    const { factory } = createMockCanvasFactory();
    let dlFile = '';
    const res = await sb.FootyUI.shareImage({
      gameId: 'passport_fc',
      puzzleNum: 142,
      targetName: 'Arsenal',
      won: true,
      score: 9,
      maxScore: 9,
      lives: 3,
      rarityScore: 88,
      rarityTier: 'Rare',
      shareSurface: 'result_modal_image_btn',
      canvasFactory: factory,
      navigatorObj: { canShare: () => false },
      FileCtor: MockFile,
      downloadImpl: (_b, name) => {
        dlFile = name;
        return true;
      },
    });
    assert.strictEqual(res.method, 'image_download');
    assert.strictEqual(dlFile, 'playmaker-passport_fc-142.png');

    // Verify failed download (downloadImpl returns false): error toast, skips image_download, emits image_download_failed
    events.length = 0;
    const failedDlRes = await sb.FootyUI.shareImage({
      gameId: 'passport_fc',
      puzzleNum: 142,
      won: true,
      score: 9,
      maxScore: 9,
      lives: 3,
      shareSurface: 'result_modal_image_btn',
      canvasFactory: factory,
      navigatorObj: { canShare: () => false },
      FileCtor: MockFile,
      downloadImpl: () => false,
    });
    assert.strictEqual(failedDlRes.method, 'image_download');
    assert.strictEqual(failedDlRes.downloaded, false);
    const toastContainer = elements.get('fa-toast-container');
    assert.ok(
      toastContainer &&
        toastContainer.children.some((c) => String(c.className || '').includes('fa-toast-error')),
      'shareImage must show error toast when downloadImpl returns false'
    );
    assert.ok(
      !events.some((e) => e.eventName === 'share' && e.params.method === 'image_download'),
      'shareImage must not emit image_download when downloaded is false'
    );
    const failedDlEvent = events.find(
      (e) => e.eventName === 'share' && e.params.method === 'image_download_failed'
    );
    assert.ok(failedDlEvent, 'shareImage must emit image_download_failed when downloaded is false');
    assert.strictEqual(failedDlEvent.params.outcome_reason, 'download_unavailable');

    // Verify canvas render throw emits image_error with sanitized outcome_reason (err.name only)
    events.length = 0;
    const renderErrRes = await sb.FootyUI.shareImage({
      gameId: 'passport_fc',
      puzzleNum: 142,
      won: true,
      score: 9,
      maxScore: 9,
      lives: 3,
      canvasFactory: () => {
        throw new TypeError('Sensitive user@example.com stack details');
      },
      navigatorObj: { canShare: () => false },
      FileCtor: MockFile,
    });
    assert.strictEqual(renderErrRes.method, 'error');
    const renderErrEvent = events.find(
      (e) => e.eventName === 'share' && e.params.method === 'image_error'
    );
    assert.ok(renderErrEvent, 'shareImage must emit image_error when canvas rendering throws');
    assert.strictEqual(renderErrEvent.params.outcome_reason, 'TypeError');

    // Verify module load throw emits image_error with outcome_reason
    events.length = 0;
    const loadErrRes = await sb.FootyUI.shareImage({
      gameId: 'passport_fc',
      puzzleNum: 142,
      won: true,
      score: 9,
      maxScore: 9,
      lives: 3,
      loadRenderer: async () => {
        throw new RangeError('Chunk load failed');
      },
    });
    assert.strictEqual(loadErrRes.method, 'error');
    const loadErrEvent = events.find(
      (e) => e.eventName === 'share' && e.params.method === 'image_error'
    );
    assert.ok(loadErrEvent, 'shareImage must emit image_error when module loader throws');
    assert.strictEqual(loadErrEvent.params.outcome_reason, 'RangeError');

    // Verify FootyModal creates #modal-image-btn and wires onclick
    const modalInstance = new sb.FootyUI.FootyModal({});
    modalInstance.show({
      gameId: 'passport_fc',
      puzzleNum: 142,
      won: true,
      score: 9,
      maxScore: 9,
      lives: 3,
      isRestore: true,
    });
    const imageBtn = elements.get('modal-image-btn');
    assert.ok(imageBtn, 'FootyModal.show() must create #modal-image-btn');
    assert.strictEqual(
      typeof imageBtn.onclick,
      'function',
      'FootyModal.show() must wire #modal-image-btn.onclick'
    );
    const previewEl = elements.get('modal-emoji-preview');
    assert.ok(
      !previewEl.innerHTML.includes('fa-png-ready-badge') &&
        !previewEl.innerHTML.includes('<button'),
      'FootyModal.show() must render static #modal-emoji-preview without .fa-png-ready-badge or <button> elements'
    );
  }

  // 10. FootyLobby #fa-hub-share-image-btn & shareDailyScorecardImage()
  {
    const shellCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.js'), 'utf8');
    const lobbyCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');
    const i18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
    const tracked = [];
    const toasts = [];
    const strip = {
      innerHTML: '',
      classList: { remove: () => {} },
      querySelector: () => null,
    };
    const sb = {
      window: null,
      document: {
        readyState: 'loading',
        documentElement: { lang: 'en', style: { setProperty: () => {} } },
        head: { appendChild: () => {} },
        body: { appendChild: () => {}, classList: { add: () => {}, remove: () => {} } },
        getElementById: (id) => (id === 'fa-daily-progress-strip' ? strip : null),
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({
          style: {},
          setAttribute: () => {},
          appendChild: () => {},
          classList: { add: () => {} },
        }),
        addEventListener: () => {},
      },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      navigator: { language: 'en-US', userAgent: 'node-test' },
      location: { pathname: '/', hostname: 'playmaker.best', href: 'https://playmaker.best/' },
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      addEventListener: () => {},
      URL,
      URLSearchParams,
      console,
      setTimeout,
      clearTimeout,
      Promise,
      Date,
    };
    sb.window = sb;
    sb.self = sb;
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(i18nCode, sb);
    vm.runInContext(shellCode, sb);
    Object.assign(sb.FootyUI, {
      FootyDailyProgress: {
        getSnapshot: () => ({
          completed: 3,
          total: 12,
          remaining: 9,
          allCompleted: false,
          nextGame: { id: 'top_scorers', title: 'Top Scorers', url: 'games/top_scorers.html' },
          games: Array.from({ length: 12 }, (_, i) => ({
            id: `g${i}`,
            title: `Game ${i + 1}`,
            status: i < 3 ? 'won' : 'unplayed',
          })),
        }),
        formatUtcCountdown: () => '12:00:00',
      },
      getDisplayPrefs: () => ({ theme: 'dark', contrast: 'default' }),
      toast: (msg, type) => toasts.push({ msg, type }),
      trackEvent: (name, params) => tracked.push({ name, params }),
    });
    vm.runInContext(lobbyCode, sb);

    sb.FootyLobby.renderDailyProgressStrip({ lang: 'en', arcadeStreak: 4 });
    assert.ok(
      strip.innerHTML.includes('id="fa-hub-share-image-btn"'),
      'Lobby daily strip must render #fa-hub-share-image-btn when completed > 0'
    );

    const { factory } = createMockCanvasFactory();
    let dlName = '';
    const lobbyRes = await sb.FootyLobby.shareDailyScorecardImage({
      lang: 'en',
      dateStr: '2026-12-22',
      arcadeStreak: 4,
      loadRenderer: () => scorecardMod,
      canvasFactory: factory,
      navigatorObj: { canShare: () => false },
      FileCtor: MockFile,
      downloadImpl: (_b, name) => {
        dlName = name;
        return true;
      },
    });
    assert.strictEqual(lobbyRes.method, 'image_download');
    assert.strictEqual(dlName, 'playmaker-daily-2026-12-22.png');
    assert.ok(
      toasts.some((t) => t.type === 'success' && t.msg.includes('PNG')),
      'Lobby download fallback must display localized success toast'
    );
    assert.ok(
      tracked.some(
        (e) =>
          e.name === 'daily_scorecard_share' &&
          e.params.method === 'image_download' &&
          e.params.share_surface === 'lobby_daily_scorecard_image'
      ),
      'Lobby image download must track daily_scorecard_share event'
    );

    // Lobby failed download (downloadImpl returns false): error toast, skips image_download, emits image_download_failed
    tracked.length = 0;
    toasts.length = 0;
    const lobbyFailDlRes = await sb.FootyLobby.shareDailyScorecardImage({
      lang: 'en',
      dateStr: '2026-12-22',
      arcadeStreak: 4,
      loadRenderer: () => scorecardMod,
      canvasFactory: factory,
      navigatorObj: { canShare: () => false },
      FileCtor: MockFile,
      downloadImpl: () => false,
    });
    assert.strictEqual(lobbyFailDlRes.method, 'image_download');
    assert.strictEqual(lobbyFailDlRes.downloaded, false);
    assert.ok(
      toasts.some((t) => t.type === 'error'),
      'Lobby failed download must show error toast'
    );
    assert.ok(
      !toasts.some((t) => t.type === 'success'),
      'Lobby failed download must not show success toast'
    );
    assert.ok(
      !tracked.some((e) => e.params.method === 'image_download'),
      'Lobby failed download must not emit image_download'
    );
    const lobbyFailDlEv = tracked.find(
      (e) => e.name === 'daily_scorecard_share' && e.params.method === 'image_download_failed'
    );
    assert.ok(lobbyFailDlEv, 'Lobby failed download must emit image_download_failed');
    assert.strictEqual(lobbyFailDlEv.params.outcome_reason, 'download_unavailable');

    // Lobby module load throw emits image_error with outcome_reason
    tracked.length = 0;
    toasts.length = 0;
    const lobbyLoadErrRes = await sb.FootyLobby.shareDailyScorecardImage({
      lang: 'en',
      dateStr: '2026-12-22',
      arcadeStreak: 4,
      loadRenderer: async () => {
        throw new TypeError('Dynamic import failed');
      },
    });
    assert.strictEqual(lobbyLoadErrRes.method, 'error');
    assert.ok(
      toasts.some((t) => t.type === 'error'),
      'Lobby load error must show error toast'
    );
    const lobbyLoadErrEv = tracked.find(
      (e) => e.name === 'daily_scorecard_share' && e.params.method === 'image_error'
    );
    assert.ok(lobbyLoadErrEv, 'Lobby load error must emit image_error');
    assert.strictEqual(lobbyLoadErrEv.params.outcome_reason, 'TypeError');

    // Lobby canvas render throw emits image_error with outcome_reason
    tracked.length = 0;
    toasts.length = 0;
    const lobbyRenderErrRes = await sb.FootyLobby.shareDailyScorecardImage({
      lang: 'en',
      dateStr: '2026-12-22',
      arcadeStreak: 4,
      loadRenderer: () => scorecardMod,
      canvasFactory: () => ({ getContext: () => null }),
    });
    assert.strictEqual(lobbyRenderErrRes.method, 'error');
    const lobbyRenderErrEv = tracked.find(
      (e) => e.name === 'daily_scorecard_share' && e.params.method === 'image_error'
    );
    assert.ok(lobbyRenderErrEv, 'Lobby render error must emit image_error');
    assert.strictEqual(lobbyRenderErrEv.params.outcome_reason, 'Error');
  }

  // 11. Lazy chunk isolation & standalone bundle checks
  {
    const uiMin = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.min.js'), 'utf8');
    const shellMin = fs.readFileSync(path.join(ROOT, 'games', 'footy-shell.min.js'), 'utf8');
    const standalonePath = path.join(ROOT, 'games', 'footy-scorecard-image.min.js');

    assert.ok(
      fs.existsSync(standalonePath),
      'Standalone games/footy-scorecard-image.min.js must exist'
    );
    assert.ok(
      !uiMin.includes('renderGameScorecardCanvas'),
      'footy-ui.min.js must not statically bundle scorecard-image renderer'
    );
    assert.ok(
      !shellMin.includes('renderDailyScorecardCanvas'),
      'footy-shell.min.js must not statically bundle scorecard-image renderer'
    );
    const chunkFiles = fs.readdirSync(path.join(ROOT, 'games', 'chunks'));
    assert.ok(
      chunkFiles.some((f) => f.startsWith('scorecard-image-') && f.endsWith('.js')),
      'esbuild must emit lazy games/chunks/scorecard-image-*.js chunk'
    );
  }

  // 12. 2-Player Pass & Play Head-to-Head 1080x1080 Canvas 2D renderer (EN Win, ES Draw, name sanitization)
  {
    const { factory } = createMockCanvasFactory();
    const canvasEn = scorecardMod.renderPassAndPlayScorecardCanvas(
      {
        gameId: 'this_and_that',
        gameName: 'This & That',
        puzzleNum: 51,
        puzzleLabel: 'Daily Puzzle #51',
        p1: { name: '<b>Alex</b>', score: 4, lives: 5, maxLives: 5 },
        p2: { name: 'SamWithAVeryLongPlayerName', score: 2, lives: 3, maxLives: 5 },
        winnerIndex: 0,
        isDraw: false,
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      factory
    );
    assert.strictEqual(canvasEn.width, 1080);
    assert.strictEqual(canvasEn.height, 1080);
    assert.ok(canvasEn._texts.includes('PLAYMAKER'));
    assert.ok(canvasEn._texts.includes('2P PASS & PLAY'));
    assert.ok(canvasEn._texts.includes('THIS & THAT'));
    assert.ok(canvasEn._texts.includes('Daily Puzzle #51'));
    assert.ok(canvasEn._texts.includes('ALEX WINS!'));
    assert.ok(canvasEn._texts.includes('WINNER'));
    assert.ok(canvasEn._texts.includes('4'));
    assert.ok(canvasEn._texts.includes('2'));
    assert.ok(canvasEn._texts.includes('Lives: 5/5'));
    assert.ok(canvasEn._texts.includes('Lives: 3/5'));
    assert.ok(canvasEn._texts.includes('VS'));
    assert.ok(canvasEn._texts.includes('playmaker.best'));
    assert.ok(
      !canvasEn._texts.some((t) => t.includes('<b>')),
      'Canvas 2D renderer must strip HTML tags from player names'
    );

    const canvasEsDraw = scorecardMod.renderPassAndPlayScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 88,
        puzzleLabel: 'Reto Diario #88',
        p1: { name: 'Lucía', score: 3, lives: 2, maxLives: 5 },
        p2: { name: 'Mateo', score: 3, lives: 2, maxLives: 5 },
        winnerIndex: -1,
        isDraw: true,
        lang: 'es',
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      factory
    );
    assert.strictEqual(canvasEsDraw.width, 1080);
    assert.strictEqual(canvasEsDraw.height, 1080);
    assert.ok(canvasEsDraw._texts.includes('2J PASAR Y JUGAR'));
    assert.ok(canvasEsDraw._texts.includes('¡EMPATE!'));
    assert.ok(canvasEsDraw._texts.includes('EMPATE'));
    assert.ok(canvasEsDraw._texts.includes('Vidas: 2/5'));
  }

  // 13. share.js Pass & Play URL preservation, share text, WhatsApp, and shareImage integration
  {
    const uiSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    let openedWaUrl = '';
    const mockWin = {
      location: {
        hostname: 'playmaker.best',
        pathname: '/games/this_and_that.html',
        search: '?mode=pass-and-play',
        href: 'https://playmaker.best/games/this_and_that.html?mode=pass-and-play',
      },
      open(u) {
        openedWaUrl = String(u);
      },
      addEventListener() {},
      removeEventListener() {},
    };
    const mockDoc = {
      readyState: 'loading',
      documentElement: { lang: 'en', getAttribute: () => 'dark' },
      body: { appendChild() {}, removeChild() {} },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({
        style: {},
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute() {},
        getAttribute: () => null,
        appendChild() {},
        removeChild() {},
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        click() {},
        remove() {},
      }),
      addEventListener() {},
    };
    const sb = vm.createContext({
      window: mockWin,
      globalThis: mockWin,
      document: mockDoc,
      navigator: { clipboard: { writeText: async () => {} } },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      URL,
      URLSearchParams,
      console,
      setTimeout,
      clearTimeout,
    });
    vm.runInContext(uiSrc, sb);
    const ui = mockWin.FootyUI;
    mockWin.FootyScorecardImage = scorecardMod;

    const pnpOpts = {
      gameId: 'this_and_that',
      puzzleNum: 51,
      includeChallenge: false,
      passAndPlay: {
        p1: { name: 'Alex', score: 4, lives: 5, maxLives: 5 },
        p2: { name: 'Sam', score: 2, lives: 3, maxLives: 5 },
        winnerIndex: 0,
        isDraw: false,
        puzzleLabel: 'Daily Puzzle #51',
      },
    };

    const shareText = ui.buildShareText(pnpOpts, 'share');
    assert.ok(
      shareText.includes('Playmaker Pass & Play'),
      'Share text must include Pass & Play header'
    );
    assert.ok(shareText.includes('Alex wins!'), 'Share text must include winner banner');
    assert.ok(shareText.includes('Alex: 4'), 'Share text must include P1 score');
    assert.ok(shareText.includes('Sam: 2'), 'Share text must include P2 score');
    assert.ok(
      shareText.includes('mode=pass-and-play'),
      'Share text URL must include mode=pass-and-play'
    );
    assert.ok(
      shareText.includes('utm_source=share') && shareText.includes('utm_medium=social_share'),
      'Share text URL must include UTM parameters'
    );
    assert.ok(
      !shareText.includes('#c='),
      'Pass & Play share URL must not include solo #c= challenge hash'
    );

    ui.shareWhatsApp(pnpOpts);
    assert.ok(
      openedWaUrl.startsWith('https://api.whatsapp.com/send?text='),
      'WhatsApp share must open api.whatsapp.com/send'
    );
    assert.ok(
      decodeURIComponent(openedWaUrl).includes('mode=pass-and-play') &&
        decodeURIComponent(openedWaUrl).includes('utm_source=whatsapp'),
      'WhatsApp share URL must include mode=pass-and-play and utm_source=whatsapp'
    );

    const { factory } = createMockCanvasFactory();
    let dlFilename = '';
    const imgRes = await ui.shareImage({
      ...pnpOpts,
      canvasFactory: factory,
      navigatorObj: { canShare: () => false },
      FileCtor: MockFile,
      downloadImpl: (_b, name) => {
        dlFilename = name;
        return true;
      },
    });
    assert.strictEqual(imgRes.method, 'image_download');
    assert.strictEqual(dlFilename, 'playmaker-2p-this_and_that-51.png');
  }

  // 14. Pass & Play 1080x1080 PNG scorecard tie-breaker subtitle and cumulative series pill (EN & ES)
  {
    const { factory } = createMockCanvasFactory();
    const canvasEnTie = scorecardMod.renderPassAndPlayScorecardCanvas(
      {
        gameId: 'this_and_that',
        gameName: 'This & That',
        puzzleNum: 51,
        puzzleLabel: 'Daily Puzzle #51',
        p1: { name: 'Alex', score: 3, lives: 4, maxLives: 5 },
        p2: { name: 'Sam', score: 3, lives: 2, maxLives: 5 },
        winnerIndex: 0,
        isDraw: false,
        tiebreaker: 'lives',
        series: { p1Wins: 2, p2Wins: 1, draws: 1 },
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      factory
    );
    assert.strictEqual(canvasEnTie.width, 1080);
    assert.strictEqual(canvasEnTie.height, 1080);
    assert.ok(
      canvasEnTie._texts.includes('TIE-BREAKER: MORE LIVES LEFT'),
      'EN scorecard must render tie-breaker subtitle'
    );
    assert.ok(
      canvasEnTie._texts.includes('SERIES: ALEX 2 – 1 SAM · 1D'),
      'EN scorecard must render cumulative series pill'
    );

    const canvasEsTie = scorecardMod.renderPassAndPlayScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 88,
        puzzleLabel: 'Reto Diario #88',
        p1: { name: 'Lucía', score: 4, lives: 3, maxLives: 5 },
        p2: { name: 'Mateo', score: 4, lives: 3, maxLives: 5 },
        winnerIndex: 1,
        isDraw: false,
        tiebreaker: 'hints',
        series: { p1Wins: 1, p2Wins: 2, draws: 0 },
        lang: 'es',
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      factory
    );
    assert.ok(
      canvasEsTie._texts.includes('DESEMPATE: MENOS PISTAS USADAS'),
      'ES scorecard must render hints tie-breaker subtitle'
    );
    assert.ok(
      canvasEsTie._texts.includes('SERIE: LUCÍA 1 – 2 MATEO'),
      'ES scorecard must render cumulative series pill'
    );
  }

  // 15. Per-mode spoiler guards, this_and_that localization, purple/skip emoji parsing, and 10-row grid bounds
  {
    // 14a. parseEmojiGridRows maps 💜 -> 'win' and ⏭️ / ⏭ -> 'empty'
    assert.deepStrictEqual(
      scorecardMod.parseEmojiGridRows('💜💜⬛\n🟩⏭️⏭⭐️'),
      [
        ['win', 'win', 'empty'],
        ['win', 'empty', 'empty', 'win'],
      ],
      'parseEmojiGridRows must map 💜 to win and ⏭️ / ⏭ to empty'
    );

    // 14b. 10-row passport_fc grid with rarityScore fits strictly within [gridPanelY, gridPanelY + 228]
    const tileRects = [];
    let currentRect = null;
    const boundsFactory = (w, h) => {
      const ctx = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textAlign: 'left',
        textBaseline: 'alphabetic',
        save() {},
        restore() {},
        beginPath() {
          currentRect = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
        },
        closePath() {},
        moveTo(x, y) {
          if (currentRect) {
            currentRect.minX = Math.min(currentRect.minX, x);
            currentRect.maxX = Math.max(currentRect.maxX, x);
            currentRect.minY = Math.min(currentRect.minY, y);
            currentRect.maxY = Math.max(currentRect.maxY, y);
          }
        },
        lineTo(x, y) {
          this.moveTo(x, y);
        },
        quadraticCurveTo(_cx, _cy, x, y) {
          this.moveTo(x, y);
        },
        arc() {},
        fill() {
          if (
            currentRect &&
            Number.isFinite(currentRect.minY) &&
            (this.fillStyle === darkPal.tileWin || this.fillStyle === darkPal.tileLoss)
          ) {
            tileRects.push({ ...currentRect });
          }
        },
        stroke() {},
        fillRect() {},
        strokeRect() {},
        fillText() {},
        measureText: (text) => ({ width: String(text).length * 14 }),
        createLinearGradient: () => ({ addColorStop: () => {} }),
        createRadialGradient: () => ({ addColorStop: () => {} }),
      };
      return {
        width: w || 0,
        height: h || 0,
        getContext: (type) => (type === '2d' ? ctx : null),
      };
    };

    const tenRowGrid = Array.from({ length: 10 }, (_, i) =>
      i < 8 ? `🟩 Step ${i + 1}: England` : `🟥 Step ${i + 1}: Uruguay`
    ).join('\n');
    scorecardMod.renderGameScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Passport FC',
        puzzleNum: 142,
        subtitle: 'Arsenal',
        emojiGrid: tenRowGrid,
        score: 8,
        maxScore: 10,
        lives: 0,
        won: false,
        isPartial: true,
        outcome: 'partial',
        rarityScore: 84,
        rarityTier: 'Rare',
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      boundsFactory
    );
    // cursorY = 192 (start) + 76 (title) + 46 (subtitle) + 78 (outcome) = 392; gridPanelHeight = 228
    const expectedGridPanelY = 392;
    const expectedGridPanelBottom = expectedGridPanelY + 228;
    assert.strictEqual(tileRects.length, 10, 'All 10 passport_fc ladder tiles must be drawn');
    for (const rect of tileRects) {
      assert.ok(
        rect.minY >= expectedGridPanelY && rect.maxY <= expectedGridPanelBottom,
        `10-row tile [${rect.minY}, ${rect.maxY}] must stay inside [${expectedGridPanelY}, ${expectedGridPanelBottom}]`
      );
    }

    // 14c. Mystery modes never leak opts.targetName and this_and_that localizes its subtitle
    const uiSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    const i18nSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
    const runShareImageInLocale = async (lang, opts) => {
      const mockWin = {
        location: {
          hostname: 'playmaker.best',
          pathname: lang === 'es' ? `/es/games/${opts.gameId}.html` : `/games/${opts.gameId}.html`,
          search: '',
          href: `https://playmaker.best/${lang === 'es' ? 'es/' : ''}games/${opts.gameId}.html`,
        },
        addEventListener() {},
        removeEventListener() {},
      };
      const mockDoc = {
        readyState: 'loading',
        documentElement: { lang, getAttribute: () => 'dark' },
        body: { appendChild() {}, removeChild() {} },
        getElementById: () => null,
        querySelector: () => null,
        querySelectorAll: () => [],
        createElement: () => ({
          style: {},
          classList: { add() {}, remove() {}, contains: () => false },
          setAttribute() {},
          getAttribute: () => null,
          appendChild() {},
          removeChild() {},
          querySelector: () => null,
          querySelectorAll: () => [],
          addEventListener() {},
          remove() {},
        }),
        addEventListener() {},
      };
      const sb = vm.createContext({
        window: mockWin,
        globalThis: mockWin,
        document: mockDoc,
        navigator: { userAgent: 'Mozilla/5.0', maxTouchPoints: 0 },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        URL,
        URLSearchParams,
        File: MockFile,
        console,
        setTimeout,
        clearTimeout,
        Promise,
        Date,
        Math,
        JSON,
        RegExp,
        Array,
        Object,
        Number,
        String,
        Boolean,
        Error,
        Map,
        Set,
      });
      vm.runInContext(i18nSrc, sb);
      vm.runInContext(uiSrc, sb);
      mockWin.FootyScorecardImage = scorecardMod;
      const { factory, created } = createMockCanvasFactory();
      await mockWin.FootyUI.shareImage({
        ...opts,
        canvasFactory: factory,
        navigatorObj: { canShare: () => false },
        FileCtor: MockFile,
        downloadImpl: () => true,
      });
      return created[0];
    };

    const mysteryCases = [
      { gameId: 'transfer_destination', secret: 'Kylian Mbappé' },
      { gameId: 'club_connect', secret: 'Borussia Dortmund' },
      { gameId: 'player_chain', secret: 'Luka Modrić' },
      { gameId: 'played_with', secret: 'Lionel Messi' },
    ];
    for (const { gameId, secret } of mysteryCases) {
      const canvasEn = await runShareImageInLocale('en', {
        gameId,
        puzzleNum: 142,
        targetName: secret,
        won: true,
        score: 4,
        maxScore: 5,
        lives: 2,
      });
      assert.ok(
        !canvasEn._texts.some((t) => t.includes(secret)),
        `${gameId} EN scorecard must not leak secret targetName "${secret}"`
      );
      const canvasEs = await runShareImageInLocale('es', {
        gameId,
        puzzleNum: 142,
        targetName: secret,
        won: true,
        score: 4,
        maxScore: 5,
        lives: 2,
      });
      assert.ok(
        !canvasEs._texts.some((t) => t.includes(secret)),
        `${gameId} ES scorecard must not leak secret targetName "${secret}"`
      );
    }

    const thisAndThatEs = await runShareImageInLocale('es', {
      gameId: 'this_and_that',
      puzzleNum: 142,
      targetName: 'This & That',
      won: true,
      score: 10,
      maxScore: 10,
      lives: 3,
      customEmojiGrid: '💜💜💜💜💜\n💜💜💜💜💜',
    });
    assert.ok(
      thisAndThatEs._texts.includes('Intersección de Futbolistas'),
      'this_and_that ES scorecard must localize "This & That" subtitle to Spanish'
    );
    assert.ok(
      !thisAndThatEs._texts.includes('This & That'),
      'this_and_that ES scorecard must not render untranslated "This & That"'
    );

    const thisAndThatEn = await runShareImageInLocale('en', {
      gameId: 'this_and_that',
      puzzleNum: 142,
      targetName: 'This & That',
      won: true,
      score: 10,
      maxScore: 10,
      lives: 3,
      customEmojiGrid: '💜💜💜💜💜\n💜💜💜💜💜',
    });
    assert.ok(
      thisAndThatEn._texts.includes('Footballer Intersection'),
      'this_and_that EN scorecard must map "This & That" to Footballer Intersection'
    );
  }

  // 15. Friend H2H 1080x1080 Canvas 2D renderer (EN/ES, Dark/Light/HC, win/tie/loss, tie-breakers, sanitization)
  {
    const { factory } = createMockCanvasFactory();
    const h2hWinEn = scorecardMod.renderH2HScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Passport FC',
        puzzleNum: 142,
        leagueName: 'Premier League',
        verdict: 'win',
        tieBreaker: 'rarity',
        you: {
          name: '<script>x</script>Alex',
          score: 10,
          maxScore: 10,
          scoreText: '10/10',
          lives: 4,
          showLives: true,
          rarityScore: 28,
          solveTimeSec: 52,
        },
        challenger: {
          name: '<b>CarlosVeryLongNickname</b>',
          score: 10,
          maxScore: 10,
          scoreText: '10/10',
          lives: 4,
          showLives: true,
          rarityScore: 41,
          solveTimeSec: 64,
        },
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      factory
    );
    assert.strictEqual(h2hWinEn.width, 1080);
    assert.strictEqual(h2hWinEn.height, 1080);
    assert.ok(h2hWinEn._texts.includes('PLAYMAKER'));
    assert.ok(h2hWinEn._texts.includes('FRIEND H2H'));
    assert.ok(h2hWinEn._texts.includes('PREMIER LEAGUE'));
    assert.ok(h2hWinEn._texts.includes('PASSPORT FC'));
    assert.ok(h2hWinEn._texts.includes('Puzzle #142'));
    assert.ok(!h2hWinEn._texts.some((t) => t.includes('Daily Puzzle')));
    assert.ok(h2hWinEn._texts.includes('WON ON RARITY'));
    assert.ok(h2hWinEn._texts.includes('WINNER'));
    assert.ok(h2hWinEn._texts.includes('VS'));
    assert.ok(h2hWinEn._texts.includes('Lives: 4'));
    assert.ok(h2hWinEn._texts.includes('Rarity: 28'));
    assert.ok(h2hWinEn._texts.includes('Time: 0:52'));
    assert.ok(h2hWinEn._texts.includes('playmaker.best'));
    assert.ok(
      !h2hWinEn._texts.some((t) => t.includes('<script>') || t.includes('<b>')),
      'H2H renderer must sanitize HTML tags from player names'
    );

    const h2hTieEs = scorecardMod.renderH2HScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 88,
        verdict: 'tie',
        you: { name: 'Lucía', score: 9, maxScore: 10, lives: 3, showLives: true, solveTimeSec: 65 },
        challenger: {
          name: 'Mateo',
          score: 9,
          maxScore: 10,
          lives: 3,
          showLives: true,
          solveTimeSec: 65,
        },
        lang: 'es',
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      factory
    );
    assert.ok(h2hTieEs._texts.includes('DUELO AMIGO'));
    assert.ok(h2hTieEs._texts.includes('¡EMPATE!'));
    assert.ok(h2hTieEs._texts.includes('Vidas: 3'));
    assert.ok(h2hTieEs._texts.includes('Tiempo: 1:05'));
    assert.ok(h2hTieEs._fillStyles.includes('#ffffff'), 'Light mode card surface required');

    const h2hLossHc = scorecardMod.renderH2HScorecardCanvas(
      {
        gameId: 'club_connect',
        gameName: 'Club Connect',
        puzzleNum: 105,
        verdict: 'loss',
        tieBreaker: 'time',
        you: { name: 'Sam', score: 8, maxScore: 10, lives: 2, showLives: true, solveTimeSec: 94 },
        challenger: {
          name: '',
          score: 8,
          maxScore: 10,
          lives: 2,
          showLives: true,
          solveTimeSec: 61,
        },
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'high' },
      },
      factory
    );
    assert.ok(h2hLossHc._texts.includes('CHALLENGER WINS!'));
    assert.ok(h2hLossHc._texts.includes('LOST ON TIME'));
    assert.ok(h2hLossHc._fillStyles.includes('#fb923c'), 'High Contrast dark accent required');
  }

  // 16. Open Challenge 1080x1080 Canvas 2D renderer (top-5, pinned rank > 5, empty board, EN/ES, Dark/Light/HC)
  {
    const { factory } = createMockCanvasFactory();
    const top5Entries = [
      {
        rank: 1,
        playerName: 'Diego',
        scoreText: '10/10',
        outcome: 'win',
        solveTimeSec: 42,
        isHost: true,
      },
      {
        rank: 2,
        playerName: 'Sofía',
        scoreText: '10/10',
        outcome: 'win',
        solveTimeSec: 51,
        isCurrentPlayer: true,
      },
      { rank: 3, playerName: 'Alex', scoreText: '9/10', outcome: 'partial', solveTimeSec: 68 },
      { rank: 4, playerName: 'Marco', scoreText: '8/10', outcome: 'partial', solveTimeSec: 75 },
      { rank: 5, playerName: 'Elena', scoreText: '7/10', outcome: 'partial', solveTimeSec: 89 },
    ];

    const ocTop5En = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 142,
        creatorName: '<b>Diego</b>',
        challengeId: 'oc7x9k',
        totalPlayers: 5,
        solvedPct: 40,
        bestTimeSec: 42,
        entries: top5Entries,
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      factory
    );
    assert.strictEqual(ocTop5En.width, 1080);
    assert.strictEqual(ocTop5En.height, 1080);
    assert.ok(ocTop5En._texts.includes('OPEN CHALLENGE'));
    assert.ok(ocTop5En._texts.includes('TOP TRANSFERS'));
    assert.ok(ocTop5En._texts.includes('PLAYERS'));
    assert.ok(ocTop5En._texts.includes('SOLVED'));
    assert.ok(ocTop5En._texts.includes('BEST TIME'));
    assert.ok(ocTop5En._texts.includes('#1'));
    assert.ok(ocTop5En._texts.includes('#5'));
    assert.ok(ocTop5En._texts.includes('YOU'));
    assert.ok(ocTop5En._texts.includes('HOST'));
    assert.ok(ocTop5En._texts.some((t) => t.includes('OC7X9K')));
    assert.ok(!ocTop5En._texts.some((t) => t.includes('<b>')), 'Creator name must be sanitized');
    assert.ok(
      !ocTop5En._texts.includes('•  •  •'),
      'Top-5 player should not render pinned divider'
    );

    const ocRank7Es = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 142,
        creatorName: 'Diego',
        challengeId: 'oc7x9k',
        totalPlayers: 7,
        solvedPct: 29,
        bestTimeSec: 42,
        entries: top5Entries.map((r) => ({ ...r, isCurrentPlayer: false })),
        currentPlayerRow: {
          rank: 7,
          playerName: 'Sam',
          scoreText: '5/10',
          outcome: 'loss',
          solveTimeSec: 119,
          isCurrentPlayer: true,
        },
        lang: 'es',
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      factory
    );
    assert.ok(ocRank7Es._texts.includes('RETO ABIERTO'));
    assert.ok(ocRank7Es._texts.includes('JUGADORES'));
    assert.ok(ocRank7Es._texts.includes('RESUELTOS'));
    assert.ok(ocRank7Es._texts.includes('MEJOR TIEMPO'));
    assert.ok(ocRank7Es._texts.includes('•  •  •'), 'Rank > 5 must render pinned divider');
    assert.ok(ocRank7Es._texts.includes('#7'), 'Rank > 5 must render pinned rank');
    assert.ok(ocRank7Es._texts.includes('TÚ'), 'Spanish YOU badge required on pinned row');
    assert.ok(ocRank7Es._fillStyles.includes('#ffffff'), 'Light mode card surface required');

    const ocEmptyHc = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Passport FC',
        puzzleNum: 99,
        creatorName: 'Alex',
        challengeId: 'oc4m2p?token=secret',
        totalPlayers: 0,
        solvedPct: 0,
        entries: [],
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'high' },
      },
      factory
    );
    assert.ok(ocEmptyHc._texts.includes('WAITING FOR THE FIRST SCORE'));
    assert.ok(
      !ocEmptyHc._texts.some((t) => t.includes('?') || t.includes('=')),
      'Open Challenge footer/code must never render raw query tokens'
    );
    assert.ok(ocEmptyHc._fillStyles.includes('#fb923c'), 'High Contrast dark accent required');
  }

  // 17. shareImage H2H auto-selection & shareOpenChallengeImage analytics + lazy chunk isolation
  {
    const uiSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
    const trackedEvents = [];
    const mockWin = {
      location: {
        hostname: 'playmaker.best',
        pathname: '/games/top_transfers.html',
        search: '',
        hash: '',
        href: 'https://playmaker.best/games/top_transfers.html',
      },
      addEventListener() {},
      removeEventListener() {},
    };
    const mockDoc = {
      readyState: 'loading',
      documentElement: { lang: 'en', getAttribute: () => 'dark' },
      body: { appendChild() {}, removeChild() {} },
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({
        style: {},
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute() {},
        getAttribute: () => null,
        appendChild() {},
        removeChild() {},
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        click() {},
        remove() {},
      }),
      addEventListener() {},
    };
    const sb = vm.createContext({
      window: mockWin,
      globalThis: mockWin,
      document: mockDoc,
      navigator: { clipboard: { writeText: async () => {} } },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      URL,
      URLSearchParams,
      console,
      setTimeout,
      clearTimeout,
    });
    vm.runInContext(uiSrc, sb);
    const ui = mockWin.FootyUI;
    mockWin.FootyScorecardImage = scorecardMod;
    const origTrack = ui.trackEvent;
    ui.trackEvent = (name, params) => {
      trackedEvents.push({ name, params });
      return origTrack ? origTrack(name, params) : undefined;
    };

    // Active #c= challenge auto-selection in shareImage
    ui._challengeApi = {
      getActiveChallenge: () => ({
        gameId: 'top_transfers',
        puzzleNum: 142,
        score: 8,
        maxScore: 10,
        lives: 2,
        outcome: 'partial',
        name: 'Carlos',
      }),
      compareChallengeResults: () => ({
        verdict: 'win',
        gameId: 'top_transfers',
        playerScore: 10,
        playerLives: 4,
        playerOutcome: 'win',
        challengerScore: 8,
        challengerLives: 2,
        challengerOutcome: 'partial',
        maxScore: 10,
        challengerName: 'Carlos',
      }),
      formatChallengeStats: ({ score, maxScore, lives }) => ({
        scoreText: `${score}/${maxScore}`,
        showLives: lives != null,
      }),
      buildOpenChallengeUrl: (id, opts = {}) => {
        const prefix = opts.lang === 'es' ? '/es' : '';
        const base = `https://playmaker.best${prefix}/games/top_transfers.html?oc=${id}`;
        return opts.utmSource
          ? `${base}&utm_source=${opts.utmSource}&utm_medium=social_share&utm_campaign=${opts.utmCampaign || 'open_challenge'}`
          : base;
      },
      getOpenChallengeParticipantId: () => 'p_you',
      rankOpenChallengeEntries: (entries) => entries.map((e, i) => ({ ...e, rank: i + 1 })),
    };

    const { factory } = createMockCanvasFactory();
    let h2hFilename = '';
    const h2hRes = await ui.shareImage({
      gameId: 'top_transfers',
      puzzleNum: 142,
      score: 10,
      maxScore: 10,
      lives: 4,
      won: true,
      canvasFactory: factory,
      navigatorObj: { canShare: () => false },
      FileCtor: MockFile,
      downloadImpl: (_b, name) => {
        h2hFilename = name;
        return true;
      },
    });
    assert.strictEqual(h2hRes.method, 'image_download');
    assert.strictEqual(
      h2hFilename,
      'playmaker-h2h-top_transfers-142.png',
      'Active #c= comparison must auto-select H2H PNG filename'
    );

    // shareOpenChallengeImage tracks open_challenge_shared with share_channel: 'image'
    let ocFilename = '';
    let ocSharedPayload = null;
    const ocRes = await ui.shareOpenChallengeImage({
      challenge: {
        id: 'oc7x9k',
        gameId: 'top_transfers',
        puzzleNum: 142,
        creatorName: 'Diego',
        creatorParticipantId: 'p_diego',
        entries: [
          {
            participantId: 'p_diego',
            playerName: 'Diego',
            score: 10,
            maxScore: 10,
            outcome: 'win',
            solveTimeSec: 42,
          },
          {
            participantId: 'p_you',
            playerName: 'Sam',
            score: 9,
            maxScore: 10,
            outcome: 'partial',
            solveTimeSec: 55,
          },
        ],
      },
      shareSurface: 'oc_dashboard',
      canvasFactory: factory,
      FileCtor: MockFile,
      navigatorObj: {
        maxTouchPoints: 5,
        canShare: (arg) => Array.isArray(arg?.files) && arg.files.length === 1,
        share: async (payload) => {
          ocSharedPayload = payload;
          ocFilename = payload.files[0].name;
        },
      },
    });
    assert.strictEqual(ocRes.method, 'web_share_image');
    assert.strictEqual(ocFilename, 'playmaker-oc-top_transfers-142.png');
    assert.ok(
      ocSharedPayload.text.includes(
        'oc=oc7x9k&utm_source=image&utm_medium=social_share&utm_campaign=open_challenge'
      ),
      'EN Open Challenge PNG share text must include utm_source=image, utm_medium=social_share, and utm_campaign=open_challenge'
    );

    let ocEsPayload = null;
    const ocEsRes = await ui.shareOpenChallengeImage({
      lang: 'es',
      challenge: {
        id: 'oc7x9k',
        gameId: 'top_transfers',
        puzzleNum: 142,
        creatorName: 'Diego',
        creatorParticipantId: 'p_diego',
        entries: [
          {
            participantId: 'p_diego',
            playerName: 'Diego',
            score: 10,
            maxScore: 10,
            outcome: 'win',
            solveTimeSec: 42,
          },
        ],
      },
      shareSurface: 'oc_dashboard',
      canvasFactory: factory,
      FileCtor: MockFile,
      navigatorObj: {
        maxTouchPoints: 5,
        canShare: (arg) => Array.isArray(arg?.files) && arg.files.length === 1,
        share: async (payload) => {
          ocEsPayload = payload;
        },
      },
    });
    assert.strictEqual(ocEsRes.method, 'web_share_image');
    assert.ok(
      ocEsPayload.text.includes(
        '/es/games/top_transfers.html?oc=oc7x9k&utm_source=image&utm_medium=social_share&utm_campaign=open_challenge'
      ),
      'ES Open Challenge PNG share text must include /es/ URL with utm_source=image, utm_medium=social_share, and utm_campaign=open_challenge'
    );

    // Lazy chunk isolation check for new renderers
    const uiMin = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.min.js'), 'utf8');
    assert.ok(
      !uiMin.includes('renderH2HScorecardCanvas') &&
        !uiMin.includes('renderOpenChallengeScorecardCanvas'),
      'footy-ui.min.js must not statically bundle H2H or Open Challenge scorecard renderers'
    );
    const standaloneMin = fs.readFileSync(
      path.join(ROOT, 'games', 'footy-scorecard-image.min.js'),
      'utf8'
    );
    assert.ok(
      standaloneMin.includes('renderH2HScorecardCanvas') &&
        standaloneMin.includes('renderOpenChallengeScorecardCanvas'),
      'footy-scorecard-image.min.js must export H2H and Open Challenge renderers'
    );
  }

  // 18. Deterministic Canvas 2D command-log parity across all 5 renderers (EN, ES, Dark, Light, High Contrast)
  {
    const createCommandLogFactory = () => {
      const ops = [];
      const factory = (w, h) => {
        const stack = [];
        let state = {
          fillStyle: '#000000',
          strokeStyle: '#000000',
          lineWidth: 1,
          font: '10px sans-serif',
          textAlign: 'start',
          textBaseline: 'alphabetic',
        };
        let currentPath = [];
        const serializeStyle = (v) =>
          typeof v === 'object' && v !== null && v._grad ? v._grad : v;
        const ctx = {
          get fillStyle() {
            return state.fillStyle;
          },
          set fillStyle(v) {
            state.fillStyle = serializeStyle(v);
          },
          get strokeStyle() {
            return state.strokeStyle;
          },
          set strokeStyle(v) {
            state.strokeStyle = serializeStyle(v);
          },
          get lineWidth() {
            return state.lineWidth;
          },
          set lineWidth(v) {
            state.lineWidth = v;
          },
          get font() {
            return state.font;
          },
          set font(v) {
            state.font = v;
          },
          get textAlign() {
            return state.textAlign;
          },
          set textAlign(v) {
            state.textAlign = v;
          },
          get textBaseline() {
            return state.textBaseline;
          },
          set textBaseline(v) {
            state.textBaseline = v;
          },
          save() {
            stack.push({ ...state });
          },
          restore() {
            if (stack.length) state = stack.pop();
          },
          beginPath() {
            currentPath = [];
          },
          closePath() {
            currentPath.push(['Z']);
          },
          moveTo(x, y) {
            currentPath.push(['M', x, y]);
          },
          lineTo(x, y) {
            currentPath.push(['L', x, y]);
          },
          quadraticCurveTo(cx, cy, x, y) {
            currentPath.push(['Q', cx, cy, x, y]);
          },
          arc(x, y, r, s, e) {
            currentPath.push(['A', x, y, r, s, e]);
          },
          fill() {
            ops.push({ op: 'fill', fillStyle: state.fillStyle, path: currentPath.slice() });
          },
          stroke() {
            ops.push({
              op: 'stroke',
              strokeStyle: state.strokeStyle,
              lineWidth: state.lineWidth,
              path: currentPath.slice(),
            });
          },
          fillRect(x, y, rw, rh) {
            ops.push({ op: 'fillRect', x, y, w: rw, h: rh, fillStyle: state.fillStyle });
          },
          strokeRect(x, y, rw, rh) {
            ops.push({
              op: 'strokeRect',
              x,
              y,
              w: rw,
              h: rh,
              strokeStyle: state.strokeStyle,
              lineWidth: state.lineWidth,
            });
          },
          fillText(text, x, y) {
            ops.push({
              op: 'fillText',
              text: String(text),
              x,
              y,
              font: state.font,
              fillStyle: state.fillStyle,
              textAlign: state.textAlign,
              textBaseline: state.textBaseline,
            });
          },
          measureText: (text) => ({ width: String(text).length * 14 }),
          createLinearGradient(x0, y0, x1, y1) {
            const stops = [];
            return {
              _grad: { type: 'linear', x0, y0, x1, y1, stops },
              addColorStop(o, c) {
                stops.push([o, c]);
              },
            };
          },
          createRadialGradient(x0, y0, r0, x1, y1, r1) {
            const stops = [];
            return {
              _grad: { type: 'radial', x0, y0, r0, x1, y1, r1, stops },
              addColorStop(o, c) {
                stops.push([o, c]);
              },
            };
          },
        };
        return {
          width: w || 0,
          height: h || 0,
          getContext: (type) => (type === '2d' ? ctx : null),
        };
      };
      return { factory, ops };
    };

    const GOLDEN_COMMAND_LOGS = {
      game_league_rarity__en_dark: {
        count: 70,
        hash: 'bdeaff531672662d7794790622f6ae9cd0c8c58740a09ce0db459f68baf68c7a',
      },
      game_plain__en_dark: {
        count: 60,
        hash: 'b13a83e0d02ed01dd4ae5f5eb4a225695121825b1c195ac0e4c1e33a0d6fca55',
      },
      daily__en_dark: {
        count: 109,
        hash: '5ff01ec8c8412b0df92edf83cd3cd21ead6198a550b81a94212a8eb2c57777b0',
      },
      pass_and_play_full__en_dark: {
        count: 49,
        hash: '603a692e498d12d62741767a0ae5462640683b772c4efa590a7bf55a0c05c811',
      },
      pass_and_play_draw__en_dark: {
        count: 42,
        hash: 'aa7b19d9428c08f39435b18f8ee05a8cd462dcdcdf76c6fb15c894a4a453ee2a',
      },
      h2h_win_rarity__en_dark: {
        count: 52,
        hash: '2f4ef3dd236b0e74b2ff2f47ff039ceb220d07f164e34443faa762a62433b65e',
      },
      h2h_loss_time__en_dark: {
        count: 47,
        hash: '84d782c045ca73da86b5f609acf5a8fa9e37a451de1e4d125c2d479f957f037f',
      },
      open_challenge_top5_pinned__en_dark: {
        count: 101,
        hash: '655d25b91ff57ee077069b8abf6b490ed3b5386ca068ae1759bbebcdb3ae4d8b',
      },
      open_challenge_empty__en_dark: {
        count: 42,
        hash: 'c8548917fdeca9ebcd437b24f4353576fc65d2707fad9e88f5c6412f130eeabc',
      },
      game_league_rarity__es_light: {
        count: 70,
        hash: '8f576b405262992827702664bc9d489057962885dddf2f018140a619bf1cf725',
      },
      game_plain__es_light: {
        count: 60,
        hash: '86355963bbcbc02d4eca4d7db4d7f6b082e367e1e33e29fbb88510134e4dd8e8',
      },
      daily__es_light: {
        count: 109,
        hash: '11fcfb640078fda80fcb0d9039aacf1d341614f10a92c3283623c814da3c3836',
      },
      pass_and_play_full__es_light: {
        count: 49,
        hash: '6eb2fb7bfccf218db94e4c38213e46693882bc74d128c3e078c2a41d779d8131',
      },
      pass_and_play_draw__es_light: {
        count: 42,
        hash: '7ff640100cff28705015a1cae4140b4ceb164805a165c16d9fc445c59a8b1926',
      },
      h2h_win_rarity__es_light: {
        count: 52,
        hash: '280b49d2b37643df0f72f648965abb961b52a343ad2fcda47ee9c6da8ae1eed7',
      },
      h2h_loss_time__es_light: {
        count: 47,
        hash: '84ae580ba78fd8835308ac64dd7db87e069633e601b571635db0c46347cd2d19',
      },
      open_challenge_top5_pinned__es_light: {
        count: 101,
        hash: '1147438c5c43e8ce4d3ed65e623e96b9f78bd13ec0a8ff91118dcf37aa26f14c',
      },
      open_challenge_empty__es_light: {
        count: 42,
        hash: '38f1b9e8d434e5092a4c8cc80bab4366030d73a229f556018b44b57bff6d56ce',
      },
      game_league_rarity__en_hc_dark: {
        count: 70,
        hash: 'e3bcd4a0a864ee6cbecc7a3afe4a6f806adbd034fa39ac7197d12bf2273052a8',
      },
      game_plain__en_hc_dark: {
        count: 60,
        hash: '089152fb73da036e2ac9dff39bbb537d22957ba02edaafa63a13fb34fd988d98',
      },
      daily__en_hc_dark: {
        count: 109,
        hash: '23b6cc7711841d379f89a44178de5772cfd81c3400fe23ae985bf1be36d8d002',
      },
      pass_and_play_full__en_hc_dark: {
        count: 49,
        hash: '26124989b700ae513990736bfcaf28d5726aa476789fd0735ac4bf3330111682',
      },
      pass_and_play_draw__en_hc_dark: {
        count: 42,
        hash: '22a86aff1c058d1f3f51cd04de4447e249e273fce0a103f8f97512a21fc5e2df',
      },
      h2h_win_rarity__en_hc_dark: {
        count: 52,
        hash: 'dc686a8d4e77c3c9ae514599710b618c0367f26b9459d68a3c0d835300dba18b',
      },
      h2h_loss_time__en_hc_dark: {
        count: 47,
        hash: 'b6139a4872704c7fae1552b94434b6e6210524e254181c7afd02588a3df120ec',
      },
      open_challenge_top5_pinned__en_hc_dark: {
        count: 101,
        hash: 'ccb97d7c5c0262f69406ccc30c1ecef5d2b73996a8747b49271d0e703bb3d361',
      },
      open_challenge_empty__en_hc_dark: {
        count: 42,
        hash: 'b03bc46374bb4fdf007233f785e22e6d444602e28c00b91819a77d384575ca66',
      },
      game_league_rarity__es_hc_light: {
        count: 70,
        hash: '28a7268f518ec023fe0c019390d463322d7a57f2249b9a310eb592f51a49db97',
      },
      game_plain__es_hc_light: {
        count: 60,
        hash: 'e576978ed0727e893ac9d5d5b4525ebf7e26ad37024e32340e2636fb4542e588',
      },
      daily__es_hc_light: {
        count: 109,
        hash: 'b305fb168d910125fc747cc2ce0fafeb6eabb13791d5f32123fe29173a734ae6',
      },
      pass_and_play_full__es_hc_light: {
        count: 49,
        hash: 'e4f398bb2f34123d6097f357abedde0b4b3a2eccc02dad573095f9b8e8776fe0',
      },
      pass_and_play_draw__es_hc_light: {
        count: 42,
        hash: '1484f1da95191799ec33671404b18f42606afa7adf0b0d53f247b0218fb97976',
      },
      h2h_win_rarity__es_hc_light: {
        count: 52,
        hash: '12d0f751beec9c9327c5b4ea9c2ca3b1de9905b8f622f7a54946e2c375beabf1',
      },
      h2h_loss_time__es_hc_light: {
        count: 47,
        hash: '2e13bed7910d0fd9f9aadeaf0ab07f950c255466b1f2f91cc310318847166ecb',
      },
      open_challenge_top5_pinned__es_hc_light: {
        count: 101,
        hash: 'afabc3599bfbb73478f7aa3ffafe0d1f13010847b0e4d9e84348a7cbfc508a54',
      },
      open_challenge_empty__es_hc_light: {
        count: 42,
        hash: '1cc4346dc65b938dd3547ba96b8396975fe86b35a6ba250f6cd91c337b45f1ca',
      },
    };

    const parityModes = [
      { label: 'en_dark', lang: 'en', displayPrefs: { theme: 'dark', contrast: 'default' } },
      { label: 'es_light', lang: 'es', displayPrefs: { theme: 'light', contrast: 'default' } },
      { label: 'en_hc_dark', lang: 'en', displayPrefs: { theme: 'dark', contrast: 'high' } },
      { label: 'es_hc_light', lang: 'es', displayPrefs: { theme: 'light', contrast: 'high' } },
    ];
    const parityGames = Array.from({ length: 12 }, (_, i) => ({
      id: `game_${i + 1}`,
      title: `Game ${i + 1}`,
      status: i < 4 ? 'won' : i === 4 ? 'partial' : i === 5 ? 'loss' : 'unplayed',
    }));
    const parityTop5 = [
      {
        rank: 1,
        playerName: 'Diego',
        scoreText: '10/10',
        outcome: 'win',
        solveTimeSec: 42,
        isHost: true,
      },
      {
        rank: 2,
        playerName: 'Sofía',
        scoreText: '10/10',
        outcome: 'win',
        solveTimeSec: 51,
        isCurrentPlayer: true,
      },
      { rank: 3, playerName: 'Alex', scoreText: '9/10', outcome: 'partial', solveTimeSec: 68 },
      { rank: 4, playerName: 'Marco', scoreText: '8/10', outcome: 'partial', solveTimeSec: 75 },
      { rank: 5, playerName: 'Elena', scoreText: '7/10', outcome: 'loss', solveTimeSec: 89 },
    ];

    for (const m of parityModes) {
      const parityCases = [
        [
          'game_league_rarity',
          (f) =>
            scorecardMod.renderGameScorecardCanvas(
              {
                gameId: 'passport_fc',
                gameName: 'Passport FC',
                puzzleNum: 142,
                leagueName: 'Premier League',
                subtitle: 'Arsenal',
                emojiGrid: '🟩🟩🟩🟨🟥\n🟩🟩🟩⬛⬛',
                score: 7,
                maxScore: 10,
                lives: 2,
                won: false,
                isPartial: true,
                outcome: 'partial',
                streak: 5,
                rarityScore: 92,
                rarityTier: 'Legendary',
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
        [
          'game_plain',
          (f) =>
            scorecardMod.renderGameScorecardCanvas(
              {
                gameId: 'top_transfers',
                gameName: 'Top Transfers',
                puzzleNum: 88,
                emojiGrid: '🟩🟩🟩🟩🟩\n🟩🟩🟩🟩🟩',
                score: 10,
                maxScore: 10,
                lives: 4,
                won: true,
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
        [
          'daily',
          (f) =>
            scorecardMod.renderDailyScorecardCanvas(
              {
                games: parityGames,
                completed: 6,
                total: 12,
                arcadeStreak: 5,
                dateStr: '2026-12-22',
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
        [
          'pass_and_play_full',
          (f) =>
            scorecardMod.renderPassAndPlayScorecardCanvas(
              {
                gameId: 'this_and_that',
                gameName: 'This & That',
                puzzleNum: 51,
                leagueName: 'La Liga',
                p1: { name: 'Alex', score: 4, lives: 4, maxLives: 5 },
                p2: { name: 'Sam', score: 4, lives: 2, maxLives: 5 },
                winnerIndex: 0,
                isDraw: false,
                tiebreaker: 'lives',
                series: { p1Wins: 2, p2Wins: 1, draws: 1 },
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
        [
          'pass_and_play_draw',
          (f) =>
            scorecardMod.renderPassAndPlayScorecardCanvas(
              {
                gameId: 'top_transfers',
                gameName: 'Top Transfers',
                puzzleNum: 88,
                p1: { name: 'Lucía', score: 3, lives: 2, maxLives: 5 },
                p2: { name: 'Mateo', score: 3, lives: 2, maxLives: 5 },
                winnerIndex: -1,
                isDraw: true,
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
        [
          'h2h_win_rarity',
          (f) =>
            scorecardMod.renderH2HScorecardCanvas(
              {
                gameId: 'passport_fc',
                gameName: 'Passport FC',
                puzzleNum: 142,
                leagueName: 'Premier League',
                verdict: 'win',
                tieBreaker: 'rarity',
                you: {
                  name: 'Alex',
                  score: 10,
                  maxScore: 10,
                  scoreText: '10/10',
                  lives: 4,
                  showLives: true,
                  rarityScore: 28,
                  solveTimeSec: 52,
                },
                challenger: {
                  name: 'Carlos',
                  score: 10,
                  maxScore: 10,
                  scoreText: '10/10',
                  lives: 4,
                  showLives: true,
                  rarityScore: 41,
                  solveTimeSec: 64,
                },
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
        [
          'h2h_loss_time',
          (f) =>
            scorecardMod.renderH2HScorecardCanvas(
              {
                gameId: 'club_connect',
                gameName: 'Club Connect',
                puzzleNum: 105,
                verdict: 'loss',
                tieBreaker: 'time',
                you: {
                  name: 'Sam',
                  score: 8,
                  maxScore: 10,
                  lives: 2,
                  showLives: true,
                  solveTimeSec: 94,
                },
                challenger: {
                  name: '',
                  score: 8,
                  maxScore: 10,
                  lives: 2,
                  showLives: true,
                  solveTimeSec: 61,
                },
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
        [
          'open_challenge_top5_pinned',
          (f) =>
            scorecardMod.renderOpenChallengeScorecardCanvas(
              {
                gameId: 'top_transfers',
                gameName: 'Top Transfers',
                puzzleNum: 142,
                leagueName: 'Serie A',
                creatorName: 'Diego',
                challengeId: 'oc7x9k',
                totalPlayers: 7,
                solvedPct: 29,
                bestTimeSec: 42,
                entries: parityTop5.map((r) => ({ ...r, isCurrentPlayer: false })),
                currentPlayerRow: {
                  rank: 7,
                  playerName: 'Sam',
                  scoreText: '5/10',
                  outcome: 'loss',
                  solveTimeSec: 119,
                  isCurrentPlayer: true,
                },
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
        [
          'open_challenge_empty',
          (f) =>
            scorecardMod.renderOpenChallengeScorecardCanvas(
              {
                gameId: 'passport_fc',
                gameName: 'Passport FC',
                puzzleNum: 99,
                creatorName: 'Alex',
                challengeId: 'oc4m2p',
                totalPlayers: 0,
                solvedPct: 0,
                entries: [],
                lang: m.lang,
                displayPrefs: m.displayPrefs,
              },
              f
            ),
        ],
      ];

      for (const [name, renderCase] of parityCases) {
        const key = `${name}__${m.label}`;
        const rec = createCommandLogFactory();
        renderCase(rec.factory);
        const expected = GOLDEN_COMMAND_LOGS[key];
        const actualHash = crypto
          .createHash('sha256')
          .update(JSON.stringify(rec.ops))
          .digest('hex');
        assert.strictEqual(
          rec.ops.length,
          expected.count,
          `Canvas 2D draw-call count drifted for ${key}`
        );
        assert.strictEqual(
          actualHash,
          expected.hash,
          `Canvas 2D command-log digest drifted for ${key}`
        );
      }
    }

    // All five renderers must throw the exact error message when 2D context is null
    const nullCtxFactory = () => ({ width: 0, height: 0, getContext: () => null });
    for (const fn of [
      scorecardMod.renderGameScorecardCanvas,
      scorecardMod.renderDailyScorecardCanvas,
      scorecardMod.renderPassAndPlayScorecardCanvas,
      scorecardMod.renderH2HScorecardCanvas,
      scorecardMod.renderOpenChallengeScorecardCanvas,
    ]) {
      assert.throws(
        () => fn({}, nullCtxFactory),
        /^Error: Could not initialize Canvas 2D context$/,
        `${fn.name} must throw exact Canvas 2D context initialization error`
      );
    }
  }

  // 19. League-aware puzzleLabel fallback across helper, renderers, and payload builders (EN/ES)
  {
    // Direct helper coverage & edge cases
    assert.strictEqual(
      scorecardMod.resolveScorecardPuzzleLabel({
        puzzleLabel: '  Custom Event #7  ',
        puzzleNum: 99,
        leagueName: 'Premier League Pack',
        isEs: false,
      }),
      'Custom Event #7',
      'Explicit non-empty puzzleLabel must win and be trimmed'
    );
    assert.strictEqual(
      scorecardMod.resolveScorecardPuzzleLabel({
        puzzleLabel: '   ',
        puzzleNum: 99,
        leagueName: 'Premier League Pack',
        isEs: false,
      }),
      'Puzzle #99'
    );
    assert.strictEqual(
      scorecardMod.resolveScorecardPuzzleLabel({
        puzzleLabel: '',
        puzzleNum: 42,
        leagueName: 'Pack Champions League',
        isEs: true,
      }),
      'Reto #42'
    );
    for (const badNum of [undefined, null, 0, -5, 1.5, 'abc']) {
      assert.strictEqual(
        scorecardMod.resolveScorecardPuzzleLabel({
          puzzleNum: badNum,
          leagueName: 'La Liga Pack',
          isEs: false,
        }),
        'Pack Puzzle'
      );
      assert.strictEqual(
        scorecardMod.resolveScorecardPuzzleLabel({
          puzzleNum: badNum,
          leagueName: 'Pack La Liga',
          isEs: true,
        }),
        'Reto del Pack'
      );
      assert.strictEqual(
        scorecardMod.resolveScorecardPuzzleLabel({
          puzzleNum: badNum,
          leagueName: '   ',
          isEs: false,
        }),
        'Daily Puzzle'
      );
      assert.strictEqual(
        scorecardMod.resolveScorecardPuzzleLabel({
          puzzleNum: badNum,
          leagueName: '',
          isEs: true,
        }),
        'Reto Diario'
      );
    }
    assert.strictEqual(
      scorecardMod.resolveScorecardPuzzleLabel({
        puzzleLabel: '   ',
        puzzleNum: 142,
        leagueName: '   ',
        isEs: false,
      }),
      'Daily Puzzle #142',
      'Whitespace-only leagueName must fall back to Daily Puzzle'
    );
    assert.strictEqual(
      scorecardMod.resolveScorecardPuzzleLabel({
        puzzleNum: 142,
        leagueName: '  ',
        isEs: true,
      }),
      'Reto Diario #142'
    );

    const { factory } = createMockCanvasFactory();

    // Friend H2H: League Pack EN & ES + Daily EN & ES
    const h2hLeagueEn = scorecardMod.renderH2HScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Passport FC',
        puzzleNum: 42,
        leagueName: 'La Liga Pack',
        verdict: 'win',
        you: { name: 'Alex', score: 10, maxScore: 10 },
        challenger: { name: 'Carlos', score: 8, maxScore: 10 },
        lang: 'en',
      },
      factory
    );
    assert.ok(h2hLeagueEn._texts.includes('LA LIGA PACK'));
    assert.ok(h2hLeagueEn._texts.includes('Puzzle #42'));
    assert.ok(!h2hLeagueEn._texts.some((t) => t.includes('Daily Puzzle')));

    const h2hLeagueEs = scorecardMod.renderH2HScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Pasaporte FC',
        puzzleNum: 42,
        leagueName: 'Pack Premier League',
        verdict: 'win',
        you: { name: 'Lucía', score: 10, maxScore: 10 },
        challenger: { name: 'Mateo', score: 8, maxScore: 10 },
        lang: 'es',
      },
      factory
    );
    assert.ok(h2hLeagueEs._texts.includes('PACK PREMIER LEAGUE'));
    assert.ok(h2hLeagueEs._texts.includes('Reto #42'));
    assert.ok(!h2hLeagueEs._texts.some((t) => t.includes('Reto Diario')));

    const h2hDailyEn = scorecardMod.renderH2HScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Passport FC',
        puzzleNum: 42,
        verdict: 'tie',
        you: { name: 'Alex', score: 9, maxScore: 10 },
        challenger: { name: 'Carlos', score: 9, maxScore: 10 },
        lang: 'en',
      },
      factory
    );
    assert.ok(h2hDailyEn._texts.includes('Daily Puzzle #42'));

    const h2hDailyEs = scorecardMod.renderH2HScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Pasaporte FC',
        puzzleNum: 42,
        leagueName: '   ',
        verdict: 'tie',
        you: { name: 'Lucía', score: 9, maxScore: 10 },
        challenger: { name: 'Mateo', score: 9, maxScore: 10 },
        lang: 'es',
      },
      factory
    );
    assert.ok(h2hDailyEs._texts.includes('Reto Diario #42'));

    // Open Challenge: League Pack & Daily (with and without creatorName, EN & ES)
    const ocLeagueCreatorEn = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 99,
        leagueName: 'Premier League Pack',
        creatorName: 'Marcus',
        challengeId: 'oc9x2k',
        entries: [],
        lang: 'en',
      },
      factory
    );
    assert.ok(ocLeagueCreatorEn._texts.includes('PREMIER LEAGUE PACK'));
    assert.ok(ocLeagueCreatorEn._texts.includes('Puzzle #99 · Created by Marcus'));
    assert.ok(!ocLeagueCreatorEn._texts.some((t) => t.includes('Daily Puzzle')));

    const ocLeagueNoCreatorEn = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 0,
        leagueName: 'Premier League Pack',
        creatorName: '',
        challengeId: 'oc9x2k',
        entries: [],
        lang: 'en',
      },
      factory
    );
    assert.ok(ocLeagueNoCreatorEn._texts.includes('Pack Puzzle'));
    assert.ok(!ocLeagueNoCreatorEn._texts.some((t) => t.includes('Daily Puzzle')));

    const ocLeagueCreatorEs = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 42,
        leagueName: 'Pack Champions League',
        creatorName: 'Alejandro',
        challengeId: 'oc4m7p',
        entries: [],
        lang: 'es',
      },
      factory
    );
    assert.ok(ocLeagueCreatorEs._texts.includes('PACK CHAMPIONS LEAGUE'));
    assert.ok(ocLeagueCreatorEs._texts.includes('Reto #42 · Creado por Alejandro'));
    assert.ok(!ocLeagueCreatorEs._texts.some((t) => t.includes('Reto Diario')));

    const ocLeagueNoCreatorEs = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 0,
        leagueName: 'Pack Champions League',
        creatorName: '',
        challengeId: 'oc4m7p',
        entries: [],
        lang: 'es',
      },
      factory
    );
    assert.ok(ocLeagueNoCreatorEs._texts.includes('Reto del Pack'));
    assert.ok(!ocLeagueNoCreatorEs._texts.some((t) => t.includes('Reto Diario')));

    const ocDailyEn = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 99,
        creatorName: 'Marcus',
        challengeId: 'oc9x2k',
        entries: [],
        lang: 'en',
      },
      factory
    );
    assert.ok(ocDailyEn._texts.includes('Daily Puzzle #99 · Created by Marcus'));

    const ocDailyNoCreatorEs = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 42,
        creatorName: '',
        challengeId: 'oc4m7p',
        entries: [],
        lang: 'es',
      },
      factory
    );
    assert.ok(ocDailyNoCreatorEs._texts.includes('Reto Diario #42'));

    // Pass & Play: League Pack & Daily with omitted puzzleLabel (EN & ES)
    const pnpLeagueEn = scorecardMod.renderPassAndPlayScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 17,
        leagueName: 'Serie A Pack',
        p1: { name: 'Alex', score: 9, maxScore: 10 },
        p2: { name: 'Sam', score: 7, maxScore: 10 },
        winnerIndex: 0,
        lang: 'en',
      },
      factory
    );
    assert.ok(pnpLeagueEn._texts.includes('SERIE A PACK'));
    assert.ok(pnpLeagueEn._texts.includes('Puzzle #17'));
    assert.ok(!pnpLeagueEn._texts.some((t) => t.includes('Daily Puzzle')));

    const pnpLeagueEs = scorecardMod.renderPassAndPlayScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 0,
        leagueName: 'Pack Serie A',
        p1: { name: 'Lucía', score: 9, maxScore: 10 },
        p2: { name: 'Mateo', score: 7, maxScore: 10 },
        winnerIndex: 0,
        lang: 'es',
      },
      factory
    );
    assert.ok(pnpLeagueEs._texts.includes('PACK SERIE A'));
    assert.ok(pnpLeagueEs._texts.includes('Reto del Pack'));
    assert.ok(!pnpLeagueEs._texts.some((t) => t.includes('Reto Diario')));

    const pnpDailyEn = scorecardMod.renderPassAndPlayScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 17,
        p1: { name: 'Alex', score: 9, maxScore: 10 },
        p2: { name: 'Sam', score: 7, maxScore: 10 },
        winnerIndex: 0,
        lang: 'en',
      },
      factory
    );
    assert.ok(pnpDailyEn._texts.includes('Daily Puzzle #17'));

    const pnpDailyEs = scorecardMod.renderPassAndPlayScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Fichajes',
        puzzleNum: 17,
        p1: { name: 'Lucía', score: 9, maxScore: 10 },
        p2: { name: 'Mateo', score: 7, maxScore: 10 },
        winnerIndex: 0,
        lang: 'es',
      },
      factory
    );
    assert.ok(pnpDailyEs._texts.includes('Reto Diario #17'));

    // Payload builders: buildH2HScorecardPayload (explicit + comparison) & buildOpenChallengeScorecardPayload
    const h2hExplicitLeagueEn = scorecardMod.buildH2HScorecardPayload({
      opts: {
        h2h: {
          verdict: 'win',
          you: { name: 'Alex', score: 10, maxScore: 10 },
          challenger: { name: 'Sam', score: 8, maxScore: 10 },
        },
      },
      resolvedGameId: 'passport_fc',
      resolvedPuzzleNum: 42,
      lang: 'en',
      gameName: 'Passport FC',
      leagueName: 'La Liga Pack',
    });
    assert.strictEqual(h2hExplicitLeagueEn.puzzleLabel, 'Puzzle #42');

    const h2hExplicitDailyEs = scorecardMod.buildH2HScorecardPayload({
      opts: {
        h2h: {
          verdict: 'tie',
          you: { name: 'Lucía', score: 8, maxScore: 10 },
          challenger: { name: 'Mateo', score: 8, maxScore: 10 },
        },
      },
      resolvedGameId: 'passport_fc',
      resolvedPuzzleNum: 42,
      lang: 'es',
      gameName: 'Pasaporte FC',
      leagueName: '',
    });
    assert.strictEqual(h2hExplicitDailyEs.puzzleLabel, 'Reto Diario #42');

    const h2hComparisonLeagueEs = scorecardMod.buildH2HScorecardPayload({
      opts: {
        h2h: {
          comparison: {
            verdict: 'win',
            playerScore: 10,
            challengerScore: 8,
            maxScore: 10,
            challengerName: 'Mateo',
          },
        },
      },
      resolvedGameId: 'passport_fc',
      resolvedPuzzleNum: 42,
      lang: 'es',
      gameName: 'Pasaporte FC',
      leagueName: 'Pack Champions League',
    });
    assert.strictEqual(h2hComparisonLeagueEs.puzzleLabel, 'Reto #42');

    const h2hComparisonDailyEn = scorecardMod.buildH2HScorecardPayload({
      opts: {
        h2h: {
          comparison: {
            verdict: 'loss',
            playerScore: 7,
            challengerScore: 9,
            maxScore: 10,
            challengerName: 'Sam',
          },
        },
      },
      resolvedGameId: 'passport_fc',
      resolvedPuzzleNum: 42,
      lang: 'en',
      gameName: 'Passport FC',
      leagueName: '',
    });
    assert.strictEqual(h2hComparisonDailyEn.puzzleLabel, 'Daily Puzzle #42');

    const ocPayloadLeagueEn = scorecardMod.buildOpenChallengeScorecardPayload({
      opts: {},
      challenge: { id: 'oc9x2k', creatorName: 'Marcus', entries: [] },
      resolvedGameId: 'top_transfers',
      resolvedPuzzleNum: 99,
      lang: 'en',
      gameName: 'Top Transfers',
      leagueName: 'Premier League Pack',
    });
    assert.strictEqual(ocPayloadLeagueEn.payload.puzzleLabel, 'Puzzle #99');

    const ocPayloadLeagueEs = scorecardMod.buildOpenChallengeScorecardPayload({
      opts: {},
      challenge: { id: 'oc4m7p', creatorName: 'Alejandro', entries: [] },
      resolvedGameId: 'top_transfers',
      resolvedPuzzleNum: 42,
      lang: 'es',
      gameName: 'Top Fichajes',
      leagueName: 'Pack Champions League',
    });
    assert.strictEqual(ocPayloadLeagueEs.payload.puzzleLabel, 'Reto #42');

    const ocPayloadDailyEn = scorecardMod.buildOpenChallengeScorecardPayload({
      opts: {},
      challenge: { id: 'oc9x2k', creatorName: 'Marcus', entries: [] },
      resolvedGameId: 'top_transfers',
      resolvedPuzzleNum: 99,
      lang: 'en',
      gameName: 'Top Transfers',
      leagueName: '',
    });
    assert.strictEqual(ocPayloadDailyEn.payload.puzzleLabel, 'Daily Puzzle #99');

    const ocPayloadCustomEs = scorecardMod.buildOpenChallengeScorecardPayload({
      opts: { puzzleLabel: '  Especial Final  ' },
      challenge: { id: 'oc4m7p', creatorName: 'Alejandro', entries: [] },
      resolvedGameId: 'top_transfers',
      resolvedPuzzleNum: 42,
      lang: 'es',
      gameName: 'Top Fichajes',
      leagueName: 'Pack Champions League',
    });
    assert.strictEqual(ocPayloadCustomEs.payload.puzzleLabel, 'Especial Final');
  }

  // Test: Global Daily & Weekly Leaderboard 1080x1080 PNG generator (EN/ES, pinned rank > 5, themes)
  {
    const { factory } = createMockCanvasFactory();
    const baseEntries = [
      { rank: 1, nickname: 'TikiTaka99', gamesCompleted: 12, totalPoints: 1140, isMe: false },
      { rank: 2, nickname: 'ElMaestro', gamesCompleted: 12, totalPoints: 1095, isMe: false },
      { rank: 3, nickname: 'Zizou10', gamesCompleted: 11, totalPoints: 1010, isMe: false },
      { rank: 4, nickname: 'GoalMachine', gamesCompleted: 10, totalPoints: 950, isMe: false },
      { rank: 5, nickname: 'FalseNine', gamesCompleted: 10, totalPoints: 920, isMe: false },
    ];

    // 1. Daily EN with pinned player outside top 5 (rank #18)
    const dailyEnCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'daily',
        lang: 'en',
        totalPlayers: 124,
        maxGames: 12,
        entries: baseEntries,
        me: { rank: 18, nickname: 'GoalPoacher', gamesCompleted: 8, totalPoints: 740 },
        theme: 'dark',
      },
      factory
    );
    assert.strictEqual(dailyEnCanvas.width, 1080);
    assert.strictEqual(dailyEnCanvas.height, 1080);
    assert.ok(dailyEnCanvas._texts.includes('DAILY LEADERBOARD'));
    assert.ok(dailyEnCanvas._texts.includes('#18'));
    assert.ok(dailyEnCanvas._texts.includes('GoalPoacher'));
    assert.ok(dailyEnCanvas._texts.some((t) => t.includes('8/12')));
    assert.ok(dailyEnCanvas._texts.includes('740 pts'));
    assert.ok(dailyEnCanvas._texts.includes('TikiTaka99'));

    // 2. Weekly ES with player inside top 5 + light & high-contrast themes
    const weeklyEsLight = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'weekly',
        lang: 'es',
        totalPlayers: 88,
        maxGames: 84,
        entries: baseEntries.map((e, i) => (i === 1 ? { ...e, isMe: true } : e)),
        me: { rank: 2, nickname: 'ElMaestro', gamesCompleted: 12, totalPoints: 1095 },
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      factory
    );
    assert.strictEqual(weeklyEsLight.width, 1080);
    assert.strictEqual(weeklyEsLight.height, 1080);
    assert.ok(weeklyEsLight._texts.includes('CLASIFICACIÓN SEMANAL'));
    assert.ok(weeklyEsLight._texts.includes('#2'));
    assert.ok(weeklyEsLight._texts.includes('TÚ'));

    const hcCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'daily',
        lang: 'en',
        totalPlayers: 50,
        maxGames: 12,
        entries: baseEntries,
        me: { rank: 1, nickname: 'TikiTaka99', gamesCompleted: 12, totalPoints: 1140 },
        displayPrefs: { theme: 'dark', contrast: 'high' },
      },
      factory
    );
    assert.strictEqual(hcCanvas.width, 1080);
    assert.strictEqual(hcCanvas.height, 1080);

    // 3. renderAndShareGlobalLeaderboardScorecard download fallback
    const downloadedFiles = [];
    const shareRes = await scorecardMod.renderAndShareGlobalLeaderboardScorecard(
      {
        period: 'daily',
        lang: 'en',
        totalPlayers: 124,
        maxGames: 12,
        entries: baseEntries,
        me: { rank: 18, nickname: 'GoalPoacher', gamesCompleted: 8, totalPoints: 740 },
      },
      {
        filename: 'playmaker-leaderboard-daily-rank-18.png',
        canvasFactory: factory,
        navigatorObj: {},
        downloadImpl: (_blob, name) => {
          downloadedFiles.push(name);
          return true;
        },
      }
    );
    assert.strictEqual(shareRes.method, 'image_download');
    assert.strictEqual(shareRes.downloaded, true);
    assert.strictEqual(downloadedFiles[0], 'playmaker-leaderboard-daily-rank-18.png');

    // 4. Private League EN daily PNG card with league name, member count, pinned player outside top 5, and invite code
    const privateEnCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'daily',
        utcDate: '2026-12-26',
        lang: 'en',
        totalPlayers: 9,
        maxGames: 12,
        league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 9 },
        entries: baseEntries,
        me: { rank: 7, nickname: 'Alice', gamesCompleted: 4, totalPoints: 360 },
        theme: 'dark',
      },
      factory
    );
    assert.strictEqual(privateEnCanvas.width, 1080);
    assert.strictEqual(privateEnCanvas.height, 1080);
    assert.ok(privateEnCanvas._texts.includes('PRIVATE LEAGUE · DAILY'));
    assert.ok(privateEnCanvas._texts.includes('SUNDAY 5-A-SIDE'));
    assert.ok(privateEnCanvas._texts.some((t) => t.includes('9 MEMBERS')));
    assert.ok(privateEnCanvas._texts.includes('Alice'));
    assert.ok(privateEnCanvas._texts.includes('#7'));
    assert.ok(privateEnCanvas._texts.some((t) => t.includes('Code K7P9M2')));
    assert.ok(!privateEnCanvas._texts.includes('GLOBAL DAILY TOP'));

    // 5. Private League ES weekly PNG card with member count, TÚ badge, and invite code
    const privateEsCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'weekly',
        lang: 'es',
        totalPlayers: 6,
        maxGames: 84,
        league: { code: 'K7P9M2', name: 'Peña Domingo', memberCount: 6 },
        entries: baseEntries.map((e, i) => (i === 0 ? { ...e, nickname: 'Alice', isMe: true } : e)),
        me: { rank: 1, nickname: 'Alice', gamesCompleted: 12, totalPoints: 1140 },
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      factory
    );
    assert.strictEqual(privateEsCanvas.width, 1080);
    assert.strictEqual(privateEsCanvas.height, 1080);
    assert.ok(privateEsCanvas._texts.includes('LIGA PRIVADA · SEMANAL'));
    assert.ok(privateEsCanvas._texts.includes('PEÑA DOMINGO'));
    assert.ok(privateEsCanvas._texts.some((t) => t.includes('6 MIEMBROS')));
    assert.ok(privateEsCanvas._texts.includes('TÚ'));
    assert.ok(privateEsCanvas._texts.some((t) => t.includes('Código K7P9M2')));
    assert.ok(!privateEsCanvas._texts.includes('TOP SEMANAL GLOBAL'));

    // 6. Tied players past index 4 (6+ entries tied at rank 1, isMe at index 5) must still pin meRow
    const tiedEntries = [
      { rank: 1, nickname: 'Alice', gamesCompleted: 0, totalPoints: 0, isMe: false },
      { rank: 1, nickname: 'Bruno', gamesCompleted: 0, totalPoints: 0, isMe: false },
      { rank: 1, nickname: 'Carla', gamesCompleted: 0, totalPoints: 0, isMe: false },
      { rank: 1, nickname: 'Diego', gamesCompleted: 0, totalPoints: 0, isMe: false },
      { rank: 1, nickname: 'Elena', gamesCompleted: 0, totalPoints: 0, isMe: false },
      { rank: 1, nickname: 'ZizouZero', gamesCompleted: 0, totalPoints: 0, isMe: true },
    ];
    for (const tiedLang of ['en', 'es']) {
      const tiedCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
        {
          period: 'daily',
          utcDate: '2026-12-26',
          lang: tiedLang,
          totalPlayers: 6,
          maxGames: 12,
          league: { code: 'K7P9M2', name: 'Sunday 5-a-Side', memberCount: 6 },
          entries: tiedEntries,
          me: tiedEntries[5],
          theme: 'dark',
        },
        factory
      );
      assert.ok(
        tiedCanvas._texts.includes('ZizouZero'),
        `Expected tied rank-1 player at index 5 to be pinned in ${tiedLang} Rank PNG`
      );
      assert.ok(
        tiedCanvas._texts.includes(tiedLang === 'es' ? 'TÚ' : 'YOU'),
        `Expected ${tiedLang === 'es' ? 'TÚ' : 'YOU'} badge on pinned tied player row`
      );
    }

    // 6b. Derived daily (14) and weekly (98) fallback caps, explicit maxGames override, all-time uncapped, and EN/ES/PT empty-state copy
    const sweep14Entries = [
      { rank: 1, nickname: 'FullSweep14', gamesCompleted: 14, totalPoints: 1400, isMe: true },
      { rank: 2, nickname: 'ElMaestro', gamesCompleted: 13, totalPoints: 1265, isMe: false },
    ];
    const dailyFallbackCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'daily',
        lang: 'en',
        totalPlayers: 148,
        entries: sweep14Entries,
        me: sweep14Entries[0],
        theme: 'dark',
      },
      factory
    );
    assert.ok(
      dailyFallbackCanvas._texts.some((t) => t.includes('14/14')),
      'Daily scorecard fallback must derive 14 maxGames from GAMES_REGISTRY'
    );
    assert.ok(
      !dailyFallbackCanvas._texts.some((t) => t.includes('/12')),
      'Daily scorecard fallback must not render stale /12 denominator'
    );

    const weeklyFallbackCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'weekly',
        lang: 'en',
        totalPlayers: 88,
        entries: [
          { rank: 1, nickname: 'WeeklyKing', gamesCompleted: 80, totalPoints: 7600, isMe: true },
        ],
        me: { rank: 1, nickname: 'WeeklyKing', gamesCompleted: 80, totalPoints: 7600 },
        theme: 'dark',
      },
      factory
    );
    assert.ok(
      weeklyFallbackCanvas._texts.some((t) => t.includes('80/98')),
      'Weekly scorecard fallback must derive 98 maxGames from GAMES_REGISTRY'
    );
    assert.ok(
      !weeklyFallbackCanvas._texts.some((t) => t.includes('/84')),
      'Weekly scorecard fallback must not render stale /84 denominator'
    );

    const explicitMaxCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'daily',
        lang: 'en',
        totalPlayers: 10,
        maxGames: 10,
        entries: [
          { rank: 1, nickname: 'CustomCap', gamesCompleted: 7, totalPoints: 650, isMe: true },
        ],
        me: { rank: 1, nickname: 'CustomCap', gamesCompleted: 7, totalPoints: 650 },
        theme: 'dark',
      },
      factory
    );
    assert.ok(
      explicitMaxCanvas._texts.some((t) => t.includes('7/10')),
      'Explicit positive opts.maxGames must still be honored'
    );

    const allTimeFallbackCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'all_time',
        lang: 'en',
        totalPlayers: 40,
        entries: [
          { rank: 1, nickname: 'Legend', gamesCompleted: 210, totalPoints: 18900, isMe: true },
        ],
        me: { rank: 1, nickname: 'Legend', gamesCompleted: 210, totalPoints: 18900 },
        theme: 'dark',
      },
      factory
    );
    assert.ok(
      !allTimeFallbackCanvas._texts.some((t) => t.includes('/14') || t.includes('/98')),
      'All-Time scorecard must not render /14 or /98 denominators'
    );

    for (const emptyLang of ['en', 'es', 'pt']) {
      const globalEmptyCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
        { period: 'daily', lang: emptyLang, totalPlayers: 0, entries: [], theme: 'dark' },
        factory
      );
      assert.ok(
        globalEmptyCanvas._texts.some((t) => t.includes('14')),
        `[${emptyLang}] Global empty-state scorecard copy must reference 14 daily games`
      );
      assert.ok(
        !globalEmptyCanvas._texts.some((t) => /\b12\b/.test(t)),
        `[${emptyLang}] Global empty-state scorecard copy must not reference stale 12`
      );

      const privateEmptyCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
        {
          period: 'daily',
          lang: emptyLang,
          totalPlayers: 0,
          entries: [],
          league: { name: 'Sunday 5-a-Side', memberCount: 0 },
          theme: 'dark',
        },
        factory
      );
      assert.ok(
        privateEmptyCanvas._texts.some((t) => t.includes('14')),
        `[${emptyLang}] Private league empty-state scorecard copy must reference 14 daily games`
      );
      assert.ok(
        !privateEmptyCanvas._texts.some((t) => /\b12\b/.test(t)),
        `[${emptyLang}] Private league empty-state scorecard copy must not reference stale 12`
      );
    }

    // 7. Unified 90px rank pill width for 4-character ranks (#100+) across Open Challenge & Global Leaderboard
    const createPosFactory = () => {
      return (w, h) => {
        const textPositions = [];
        const ctx = {
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          font: '',
          textAlign: 'left',
          textBaseline: 'alphabetic',
          save: () => {},
          restore: () => {},
          beginPath: () => {},
          closePath: () => {},
          moveTo: () => {},
          lineTo: () => {},
          quadraticCurveTo: () => {},
          arc: () => {},
          fill: () => {},
          stroke: () => {},
          fillRect: () => {},
          strokeRect: () => {},
          fillText: (text, x, y) => {
            textPositions.push({ text: String(text), x, y });
          },
          measureText: (text) => ({ width: String(text).length * 14 }),
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
        };
        return {
          width: w || 0,
          height: h || 0,
          getContext: (type) => (type === '2d' ? ctx : null),
          _textPositions: textPositions,
        };
      };
    };

    const ocRank105 = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 142,
        challengeId: 'OC7X9K',
        totalPlayers: 128,
        entries: [
          { rank: 1, playerName: 'Diego', scoreText: '10/10', outcome: 'win', solveTimeSec: 42 },
        ],
        currentPlayerRow: {
          rank: 105,
          playerName: 'Rank105Player',
          scoreText: '6/10',
          outcome: 'loss',
          solveTimeSec: 119,
          isCurrentPlayer: true,
        },
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      createPosFactory()
    );
    const glRank105 = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'daily',
        lang: 'en',
        totalPlayers: 128,
        maxGames: 12,
        entries: baseEntries,
        me: { rank: 105, nickname: 'Rank105Player', gamesCompleted: 8, totalPoints: 740 },
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      createPosFactory()
    );

    for (const [label, canvasObj] of [
      ['Open Challenge', ocRank105],
      ['Global Leaderboard', glRank105],
    ]) {
      const rankCall = canvasObj._textPositions.find((p) => p.text === '#105' && p.x < 200);
      const nameCall = canvasObj._textPositions.find((p) => p.text === 'Rank105Player');
      assert.ok(rankCall, `${label} must render #105 rank pill`);
      assert.strictEqual(
        rankCall.x,
        155,
        `${label} #105 rank pill center X must be 96 + 14 + 90/2 = 155 (90px pill)`
      );
      assert.ok(nameCall, `${label} must render pinned Rank105Player name`);
      assert.strictEqual(
        nameCall.x,
        212,
        `${label} player name X after 90px #105 pill must be 96 + 26 + 90 = 212`
      );
    }
  }

  // 20. Mode-accurate Solo PNG scorecards: teammates (no LIVES) & club_connect (CLUES / MISSED) in EN & ES
  {
    for (const lang of ['en', 'es']) {
      const isEs = lang === 'es';
      const tmPayload = scorecardMod.buildGameScorecardPayload({
        opts: { score: 9, maxScore: 10, won: true, outcome: 'win', streak: 4 },
        resolvedGameId: 'teammates',
        resolvedPuzzleNum: 12,
        lang,
        gameName: isEs ? 'Compañeros' : 'Teammates',
        emojiGrid: '🟩🟩🟩🟩🟩\n🟩🟩🟩🟩⬛',
      });
      assert.strictEqual(tmPayload.hasLives, false, `teammates (${lang}) payload hasLives=false`);
      assert.strictEqual(tmPayload.lowerIsBetter, false, `teammates (${lang}) lowerIsBetter=false`);
      const { factory: tmFactory } = createMockCanvasFactory();
      const tmCanvas = scorecardMod.renderGameScorecardCanvas(tmPayload, tmFactory);
      assert.ok(
        !tmCanvas._texts.includes('LIVES') && !tmCanvas._texts.includes('VIDAS'),
        `teammates (${lang}) PNG must omit LIVES/VIDAS column`
      );
      assert.ok(
        tmCanvas._texts.includes(isEs ? 'PUNTOS' : 'SCORE') && tmCanvas._texts.includes('9/10'),
        `teammates (${lang}) PNG must show SCORE/PUNTOS 9/10`
      );
      assert.ok(
        tmCanvas._texts.includes(isEs ? 'RACHA' : 'STREAK') && tmCanvas._texts.includes('4'),
        `teammates (${lang}) PNG must retain STREAK/RACHA when > 0`
      );

      // club_connect win -> CLUES / PISTAS
      const ccWinPayload = scorecardMod.buildGameScorecardPayload({
        opts: { score: 1, maxScore: 5, lives: 3, won: true, outcome: 'win', streak: 2 },
        resolvedGameId: 'club_connect',
        resolvedPuzzleNum: 150,
        lang,
        gameName: isEs ? 'Conexión de Clubes' : 'Club Connect',
        emojiGrid: '🟩⬜⬜⬜⬜',
      });
      assert.strictEqual(ccWinPayload.hasLives, true, `club_connect (${lang}) hasLives=true`);
      assert.strictEqual(
        ccWinPayload.lowerIsBetter,
        true,
        `club_connect (${lang}) lowerIsBetter=true`
      );
      const { factory: ccWinFactory } = createMockCanvasFactory();
      const ccWinCanvas = scorecardMod.renderGameScorecardCanvas(ccWinPayload, ccWinFactory);
      assert.ok(
        ccWinCanvas._texts.includes(isEs ? 'PISTAS' : 'CLUES') &&
          ccWinCanvas._texts.includes('1/5'),
        `club_connect win (${lang}) must show CLUES/PISTAS 1/5`
      );
      assert.ok(
        !ccWinCanvas._texts.includes('SCORE') && !ccWinCanvas._texts.includes('PUNTOS'),
        `club_connect win (${lang}) must not show SCORE/PUNTOS`
      );
      assert.ok(
        ccWinCanvas._texts.includes(isEs ? 'VIDAS' : 'LIVES'),
        `club_connect win (${lang}) must show LIVES/VIDAS`
      );

      // club_connect loss -> RESULT / RESULTADO + MISSED / FALLADO
      const ccLossPayload = scorecardMod.buildGameScorecardPayload({
        opts: { score: 5, maxScore: 5, lives: 0, won: false, outcome: 'loss', streak: 0 },
        resolvedGameId: 'club_connect',
        resolvedPuzzleNum: 150,
        lang,
        gameName: isEs ? 'Conexión de Clubes' : 'Club Connect',
        emojiGrid: '🟥🟥🟥🟥🟥',
      });
      const { factory: ccLossFactory } = createMockCanvasFactory();
      const ccLossCanvas = scorecardMod.renderGameScorecardCanvas(ccLossPayload, ccLossFactory);
      assert.ok(
        ccLossCanvas._texts.includes(isEs ? 'RESULTADO' : 'RESULT') &&
          ccLossCanvas._texts.includes(isEs ? 'FALLADO' : 'MISSED'),
        `club_connect loss (${lang}) must show RESULT/RESULTADO and MISSED/FALLADO`
      );
      assert.ok(
        !ccLossCanvas._texts.includes('5/5') &&
          !ccLossCanvas._texts.includes('SCORE') &&
          !ccLossCanvas._texts.includes('PUNTOS'),
        `club_connect loss (${lang}) must not print 5/5 SCORE`
      );
    }
  }

  // 21. Open Challenge BEST TIME excludes losses/surrenders in payload & canvas fallback
  {
    const ocMixed = scorecardMod.buildOpenChallengeScorecardPayload({
      challenge: {
        id: 'oc_bt1',
        creatorName: 'Diego',
        entries: [
          {
            rank: 1,
            playerName: 'Diego',
            score: 10,
            maxScore: 10,
            outcome: 'win',
            solveTimeSec: 65,
          },
          {
            rank: 2,
            playerName: 'Alex',
            score: 2,
            maxScore: 10,
            outcome: 'loss',
            solveTimeSec: 12,
          },
        ],
      },
      resolvedGameId: 'top_transfers',
      resolvedPuzzleNum: 88,
      lang: 'en',
      gameName: 'Top Transfers',
    });
    assert.strictEqual(
      ocMixed.payload.bestTimeSec,
      65,
      'BEST TIME must ignore faster loss/surrender (12s) and use fastest win (65s)'
    );
    const { factory: ocMixedFactory } = createMockCanvasFactory();
    const ocMixedCanvas = scorecardMod.renderOpenChallengeScorecardCanvas(
      ocMixed.payload,
      ocMixedFactory
    );
    assert.ok(
      ocMixedCanvas._texts.includes('1:05'),
      'Open Challenge PNG must render 1:05 as BEST TIME'
    );

    const ocLossesOnly = scorecardMod.buildOpenChallengeScorecardPayload({
      challenge: {
        id: 'oc_bt2',
        creatorName: 'Alex',
        entries: [
          {
            rank: 1,
            playerName: 'Alex',
            score: 3,
            maxScore: 10,
            outcome: 'loss',
            solveTimeSec: 12,
          },
          {
            rank: 2,
            playerName: 'Sam',
            score: 6,
            maxScore: 10,
            outcome: 'partial',
            solveTimeSec: 25,
          },
        ],
      },
      resolvedGameId: 'top_transfers',
      resolvedPuzzleNum: 88,
      lang: 'en',
      gameName: 'Top Transfers',
    });
    assert.strictEqual(
      ocLossesOnly.payload.bestTimeSec,
      0,
      'BEST TIME must be 0 when no winning entry exists'
    );
    const { factory: ocLossFactory } = createMockCanvasFactory();
    const ocLossCanvas = scorecardMod.renderOpenChallengeScorecardCanvas(
      ocLossesOnly.payload,
      ocLossFactory
    );
    const bestTimeIdx = ocLossCanvas._texts.indexOf('BEST TIME');
    assert.ok(bestTimeIdx > 0, 'Open Challenge PNG must include BEST TIME label');
    assert.strictEqual(
      ocLossCanvas._texts[bestTimeIdx - 1],
      '—',
      'Open Challenge PNG must fall back to — when no winning timed entry exists'
    );
  }

  // 22. Pass & Play league deduplication and shotClockSeconds badge on PNG
  {
    assert.strictEqual(
      scorecardMod.resolveScorecardPuzzleLabel({
        puzzleLabel: 'Premier League · Puzzle #1',
        puzzleNum: 1,
        leagueName: 'Premier League',
        isEs: false,
      }),
      'Puzzle #1',
      'resolveScorecardPuzzleLabel must strip duplicated leagueName prefix in EN'
    );
    assert.strictEqual(
      scorecardMod.resolveScorecardPuzzleLabel({
        puzzleLabel: 'La Liga · Reto #2',
        puzzleNum: 2,
        leagueName: 'La Liga',
        isEs: true,
      }),
      'Reto #2',
      'resolveScorecardPuzzleLabel must strip duplicated leagueName prefix in ES'
    );

    for (const lang of ['en', 'es']) {
      const isEs = lang === 'es';
      const { factory: scFactory } = createMockCanvasFactory();
      const scCanvas = scorecardMod.renderPassAndPlayScorecardCanvas(
        {
          gameId: 'top_transfers',
          gameName: isEs ? 'Top Fichajes' : 'Top Transfers',
          puzzleNum: 1,
          leagueName: 'Premier League',
          puzzleLabel: isEs ? 'Premier League · Reto #1' : 'Premier League · Puzzle #1',
          shotClockSeconds: 30,
          p1: { name: 'Lamine', score: 6, lives: 4, maxLives: 5 },
          p2: { name: 'Pedri', score: 4, lives: 2, maxLives: 5 },
          winnerIndex: 0,
          isDraw: false,
          lang,
        },
        scFactory
      );
      const leagueMentions = scCanvas._texts.filter((t) =>
        t.toUpperCase().includes('PREMIER LEAGUE')
      );
      assert.strictEqual(
        leagueMentions.length,
        1,
        `Pass & Play (${lang}) PNG must render league name once (pill only), got: ${JSON.stringify(leagueMentions)}`
      );
      const expectedClock = isEs ? 'Reloj 30s' : 'Shot Clock 30s';
      assert.ok(
        scCanvas._texts.some((t) => t.includes(expectedClock)),
        `Pass & Play (${lang}) PNG must include active shot clock (${expectedClock})`
      );

      // shotClockSeconds: 0 must omit shot clock metadata
      const { factory: noClockFactory } = createMockCanvasFactory();
      const noClockCanvas = scorecardMod.renderPassAndPlayScorecardCanvas(
        {
          gameId: 'top_transfers',
          gameName: isEs ? 'Top Fichajes' : 'Top Transfers',
          puzzleNum: 1,
          leagueName: 'Premier League',
          puzzleLabel: isEs ? 'Premier League · Reto #1' : 'Premier League · Puzzle #1',
          shotClockSeconds: 0,
          p1: { name: 'Lamine', score: 6, lives: 4, maxLives: 5 },
          p2: { name: 'Pedri', score: 4, lives: 2, maxLives: 5 },
          winnerIndex: 0,
          isDraw: false,
          lang,
        },
        noClockFactory
      );
      assert.ok(
        !noClockCanvas._texts.some((t) => t.includes('Shot Clock') || t.includes('Reloj')),
        `Pass & Play (${lang}) PNG must omit shot clock when 0`
      );
    }
  }

  // 22. WCAG 2.1 AA contrast checks for light & light high-contrast Game and Daily scorecards
  {
    const relLuminance = (hex) => {
      const [r, g, b] = [1, 3, 5]
        .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrastRatio = (a, b) => {
      const [l1, l2] = [relLuminance(a), relLuminance(b)].sort((x, y) => y - x);
      return (l1 + 0.05) / (l2 + 0.05);
    };

    for (const contrast of ['default', 'high']) {
      const pal = scorecardMod.getScorecardPalette({ theme: 'light', contrast });
      // Outcome pills & Daily badge circles (must meet >= 4.5:1 for normal badge text & >= 3.0:1 for large pill text)
      assert.ok(
        contrastRatio(pal.tileWin, pal.pillTextWin) >= 4.5,
        `Light (${contrast}) win pill/badge contrast too low: ${contrastRatio(pal.tileWin, pal.pillTextWin).toFixed(2)}`
      );
      assert.ok(
        contrastRatio(pal.tilePartial, pal.pillTextPartial) >= 4.5,
        `Light (${contrast}) partial pill/badge contrast too low: ${contrastRatio(pal.tilePartial, pal.pillTextPartial).toFixed(2)}`
      );
      assert.ok(
        contrastRatio(pal.tileLoss, pal.pillTextLoss) >= 4.5,
        `Light (${contrast}) loss pill/badge contrast too low: ${contrastRatio(pal.tileLoss, pal.pillTextLoss).toFixed(2)}`
      );
      // Daily status labels on panelBg (#f1f5f9) are 16px normal text -> >= 4.5:1
      assert.ok(
        contrastRatio(pal.panelBg, pal.statusWinText) >= 4.5,
        `Light (${contrast}) Daily win label contrast too low: ${contrastRatio(pal.panelBg, pal.statusWinText).toFixed(2)}`
      );
      assert.ok(
        contrastRatio(pal.panelBg, pal.statusPartialText) >= 4.5,
        `Light (${contrast}) Daily partial label contrast too low: ${contrastRatio(pal.panelBg, pal.statusPartialText).toFixed(2)}`
      );
      assert.ok(
        contrastRatio(pal.panelBg, pal.statusLossText) >= 4.5,
        `Light (${contrast}) Daily loss label contrast too low: ${contrastRatio(pal.panelBg, pal.statusLossText).toFixed(2)}`
      );
    }

    // Verify rendered light-mode Game pill and Daily labels actually use the accessible ink colors
    const { factory: lightGameFactory } = createMockCanvasFactory();
    const lightGameCanvas = scorecardMod.renderGameScorecardCanvas(
      {
        gameId: 'passport_fc',
        gameName: 'Passport FC',
        puzzleNum: 10,
        emojiGrid: '🟩🟩🟨⬛⬛',
        score: 3,
        maxScore: 5,
        lives: 1,
        outcome: 'partial',
        lang: 'en',
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      lightGameFactory
    );
    assert.ok(
      lightGameCanvas._fillStyles.includes('#06120c'),
      'Light partial outcome pill must render with dark #06120c foreground'
    );

    const { factory: lightDailyFactory } = createMockCanvasFactory();
    const lightDailyCanvas = scorecardMod.renderDailyScorecardCanvas(
      {
        games: [
          { id: 'a', title: 'A', status: 'won' },
          { id: 'b', title: 'B', status: 'partial' },
          { id: 'c', title: 'C', status: 'loss' },
        ],
        completed: 3,
        total: 12,
        dateStr: '2026-12-26',
        lang: 'en',
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      lightDailyFactory
    );
    assert.ok(lightDailyCanvas._fillStyles.includes('#047857'), 'Daily light win label ink');
    assert.ok(lightDailyCanvas._fillStyles.includes('#854d0e'), 'Daily light partial label ink');
    assert.ok(lightDailyCanvas._fillStyles.includes('#b91c1c'), 'Daily light loss label ink');
  }

  // 23. Strict finite-number guards (null / '' rarityScore & solvedPct, empty Open Challenge entries)
  {
    for (const badRarity of [null, '', '   ', undefined]) {
      const payload = scorecardMod.buildGameScorecardPayload({
        opts: { score: 8, maxScore: 10, lives: 3, won: true, rarityScore: badRarity },
        resolvedGameId: 'passport_fc',
        resolvedPuzzleNum: 42,
        lang: 'en',
        gameName: 'Passport FC',
        emojiGrid: '🟩🟩🟩🟩🟩',
      });
      assert.strictEqual(
        payload.rarityScore,
        undefined,
        `buildGameScorecardPayload must not coerce ${JSON.stringify(badRarity)} to 0`
      );

      const { factory } = createMockCanvasFactory();
      const canvas = scorecardMod.renderGameScorecardCanvas(
        {
          gameId: 'passport_fc',
          gameName: 'Passport FC',
          puzzleNum: 42,
          emojiGrid: '🟩🟩🟩🟩🟩',
          score: 8,
          maxScore: 10,
          lives: 3,
          won: true,
          rarityScore: badRarity,
          lang: 'en',
        },
        factory
      );
      assert.ok(
        !canvas._texts.some((t) => /RARITY SCORE|RAREZA/i.test(t)),
        `renderGameScorecardCanvas must omit rarity pill for ${JSON.stringify(badRarity)}`
      );
    }

    // Open Challenge: empty entries with totalPlayers: 5 must never produce NaN%
    const { factory: emptyOcFactory } = createMockCanvasFactory();
    const emptyOcCanvas = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 10,
        totalPlayers: 5,
        solvedPct: null,
        entries: [],
        lang: 'en',
      },
      emptyOcFactory
    );
    assert.ok(
      !emptyOcCanvas._texts.some((t) => t.includes('NaN')),
      `Open Challenge must never render NaN%: ${JSON.stringify(emptyOcCanvas._texts)}`
    );
    assert.ok(emptyOcCanvas._texts.includes('0%'), 'Empty entries must render 0% solved');

    // Open Challenge: solvedPct: null with valid entries must compute from entries (2/4 = 50%)
    const { factory: validOcFactory } = createMockCanvasFactory();
    const validOcCanvas = scorecardMod.renderOpenChallengeScorecardCanvas(
      {
        gameId: 'top_transfers',
        gameName: 'Top Transfers',
        puzzleNum: 10,
        totalPlayers: null,
        solvedPct: null,
        entries: [
          { name: 'Ana', score: 10, maxScore: 10, won: true },
          { name: 'Bob', score: 10, maxScore: 10, won: true },
          { name: 'Cam', score: 4, maxScore: 10, won: false },
          { name: 'Dan', score: 2, maxScore: 10, won: false },
        ],
        lang: 'en',
      },
      validOcFactory
    );
    assert.ok(
      validOcCanvas._texts.includes('50%'),
      `solvedPct: null must compute 50% from valid entries, got: ${JSON.stringify(validOcCanvas._texts)}`
    );
    assert.ok(
      validOcCanvas._texts.includes('4'),
      'totalPlayers: null must fall back to entries.length (4)'
    );
  }

  // 24. Localized Spanish footer (playmaker.best/es) across all 6 drawFooter renderers
  {
    const renderers = [
      [
        'Game',
        (f) =>
          scorecardMod.renderGameScorecardCanvas(
            {
              gameId: 'top_transfers',
              gameName: 'Top Fichajes',
              score: 10,
              maxScore: 10,
              won: true,
              lang: 'es',
            },
            f
          ),
      ],
      [
        'Daily',
        (f) =>
          scorecardMod.renderDailyScorecardCanvas(
            {
              games: [{ id: 'a', title: 'A', status: 'won' }],
              completed: 1,
              total: 12,
              lang: 'es',
            },
            f
          ),
      ],
      [
        'PassAndPlay',
        (f) =>
          scorecardMod.renderPassAndPlayScorecardCanvas(
            {
              gameId: 'top_transfers',
              gameName: 'Top Fichajes',
              p1: { name: 'Ana', score: 6, lives: 4, maxLives: 5 },
              p2: { name: 'Luis', score: 4, lives: 2, maxLives: 5 },
              winnerIndex: 0,
              lang: 'es',
            },
            f
          ),
      ],
      [
        'H2H',
        (f) =>
          scorecardMod.renderH2HScorecardCanvas(
            {
              gameId: 'top_transfers',
              gameName: 'Top Fichajes',
              verdict: 'win',
              player: { name: 'Tú', score: 10, maxScore: 10, lives: 4, won: true },
              challenger: { name: 'Luis', score: 8, maxScore: 10, lives: 2, won: false },
              lang: 'es',
            },
            f
          ),
      ],
      [
        'OpenChallenge',
        (f) =>
          scorecardMod.renderOpenChallengeScorecardCanvas(
            { gameId: 'top_transfers', gameName: 'Top Fichajes', entries: [], lang: 'es' },
            f
          ),
      ],
      [
        'GlobalLeaderboard',
        (f) =>
          scorecardMod.renderGlobalLeaderboardScorecardCanvas(
            { period: 'daily', entries: [], lang: 'es' },
            f
          ),
      ],
    ];
    for (const [name, fn] of renderers) {
      const { factory } = createMockCanvasFactory();
      const c = fn(factory);
      assert.ok(
        c._texts.includes('playmaker.best/es'),
        `${name} Spanish scorecard must render playmaker.best/es footer`
      );
      assert.ok(
        !c._texts.includes('playmaker.best'),
        `${name} Spanish scorecard must not render unlocalized playmaker.best footer`
      );
    }
  }

  // 25. Solo Game PNG enrichment (solveTimeSec, rarestPick, isLiveRarity, liveSampleCount) within 1080x1080 bounds
  {
    const payload = scorecardMod.buildGameScorecardPayload({
      opts: {
        score: 8,
        maxScore: 10,
        lives: 2,
        won: false,
        isPartial: true,
        streak: 4,
        rarityScore: 91,
        rarestPick: { name: 'Guti', weight: 2 },
        isLiveRarity: true,
        liveSampleCount: 148,
        solveTimeSec: 84,
      },
      resolvedGameId: 'passport_fc',
      resolvedPuzzleNum: 142,
      lang: 'en',
      gameName: 'Passport FC',
      leagueName: 'Premier League',
      emojiGrid: '🟩🟩🟩🟩🟩\n🟩🟩🟩⬛⬛',
      rarityTier: 'Legendary',
    });
    assert.strictEqual(payload.solveTimeSec, 84);
    assert.deepStrictEqual(payload.rarestPick, { name: 'Guti', weight: 2 });
    assert.strictEqual(payload.isLiveRarity, true);
    assert.strictEqual(payload.liveSampleCount, 148);

    const textYs = [];
    const boundsFactory = (w, h) => {
      const { factory } = createMockCanvasFactory();
      const c = factory(w, h);
      const origGetContext = c.getContext;
      c.getContext = (type) => {
        const ctx = origGetContext(type);
        const origFillText = ctx.fillText;
        ctx.fillText = (text, x, y) => {
          textYs.push({ text: String(text), y });
          return origFillText.call(ctx, text, x, y);
        };
        return ctx;
      };
      return c;
    };

    const canvas = scorecardMod.renderGameScorecardCanvas(payload, boundsFactory);
    assert.ok(canvas._texts.includes('1:24'), 'Solo Game PNG must render formatted solveTimeSec');
    assert.ok(canvas._texts.includes('TIME'), 'Solo Game PNG must render TIME stat label');
    assert.ok(
      canvas._texts.some((t) => t.includes('RARITY SCORE: 91') && t.includes('LIVE (148)')),
      `Solo Game PNG must render live rarity indicator, got: ${JSON.stringify(canvas._texts)}`
    );
    assert.ok(
      canvas._texts.some((t) => t.includes('RAREST PICK: Guti (2%)')),
      `Solo Game PNG must render rarest pick, got: ${JSON.stringify(canvas._texts)}`
    );
    for (const item of textYs) {
      assert.ok(
        item.y >= 0 && item.y <= 1080,
        `Text "${item.text}" overflowed 1080x1080 bounds at y=${item.y}`
      );
    }
    const timeItem = textYs.find((i) => i.text === 'TIME');
    assert.ok(
      timeItem && timeItem.y < 934,
      `Stats row must stay above footer divider (y=934), got y=${timeItem?.y}`
    );
  }

  // ── H2H PNG double-loss cards omit Lives/Vidas in EN and ES ──
  {
    for (const cfg of [
      {
        lang: 'en',
        tieBanner: "IT'S A TIE!",
        tieTag: 'TIE',
        missed: 'Missed',
        livesPrefix: 'Lives:',
      },
      {
        lang: 'es',
        tieBanner: '¡EMPATE!',
        tieTag: 'EMPATE',
        missed: 'Fallado',
        livesPrefix: 'Vidas:',
      },
    ]) {
      const payload = scorecardMod.buildH2HScorecardPayload({
        opts: {
          h2h: {
            comparison: {
              verdict: 'tie',
              gameId: 'club_connect',
              playerScore: 1,
              playerLives: 3,
              playerOutcome: 'loss',
              playerTimeSec: 12,
              challengerScore: 5,
              challengerLives: 0,
              challengerOutcome: 'loss',
              challengerTimeSec: 95,
              maxScore: 5,
              challengerName: 'Alex',
            },
          },
        },
        resolvedGameId: 'club_connect',
        resolvedPuzzleNum: 142,
        lang: cfg.lang,
        gameName: 'Club Connect',
      });
      // Override scoreText to match Club Connect Missed/Fallado when challengeApi isn't injected
      payload.you.scoreText = cfg.missed;
      payload.challenger.scoreText = cfg.missed;

      assert.strictEqual(
        payload.you.showLives,
        false,
        `${cfg.lang}: buildH2HScorecardPayload must set showLives=false on player loss`
      );
      assert.strictEqual(
        payload.challenger.showLives,
        false,
        `${cfg.lang}: buildH2HScorecardPayload must set showLives=false on challenger loss`
      );

      const { factory } = createMockCanvasFactory();
      const canvas = scorecardMod.renderH2HScorecardCanvas(payload, factory);
      assert.ok(
        canvas._texts.includes(cfg.tieBanner),
        `${cfg.lang}: H2H PNG must display tie banner (${cfg.tieBanner})`
      );
      assert.ok(
        canvas._texts.includes(cfg.tieTag),
        `${cfg.lang}: H2H PNG must display tie card tag (${cfg.tieTag})`
      );
      assert.ok(
        !canvas._texts.some((t) => String(t).startsWith(cfg.livesPrefix)),
        `${cfg.lang}: H2H PNG must omit ${cfg.livesPrefix} on loss cards, got: ${JSON.stringify(canvas._texts)}`
      );

      // Direct renderH2HScorecardCanvas call with outcome:'loss' and showLives:true must also omit lives
      const { factory: directFactory } = createMockCanvasFactory();
      const directCanvas = scorecardMod.renderH2HScorecardCanvas(
        {
          gameId: 'club_connect',
          gameName: 'Club Connect',
          puzzleNum: 142,
          verdict: 'tie',
          lang: cfg.lang,
          you: {
            name: 'You',
            score: 1,
            maxScore: 5,
            scoreText: cfg.missed,
            lives: 3,
            outcome: 'loss',
            showLives: true,
          },
          challenger: {
            name: 'Alex',
            score: 5,
            maxScore: 5,
            scoreText: cfg.missed,
            lives: 0,
            outcome: 'loss',
            showLives: true,
          },
        },
        directFactory
      );
      assert.ok(
        !directCanvas._texts.some((t) => String(t).startsWith(cfg.livesPrefix)),
        `${cfg.lang}: direct renderH2HScorecardCanvas must omit ${cfg.livesPrefix} on loss cards`
      );
    }
  }

  // 25. PT-BR scorecard rendering and playmaker.best/pt watermark
  {
    const { factory: ptGameFactory } = createMockCanvasFactory();
    const ptGameCanvas = scorecardMod.renderGameScorecardCanvas(
      {
        lang: 'pt',
        gameId: 'top_transfers',
        gameName: 'Top Transferências',
        puzzleNum: 158,
        won: true,
        score: 9,
        maxScore: 10,
        lives: 2,
        maxLives: 3,
        streak: 7,
        rarityScore: 18,
        rarityTier: 'Joia Oculta',
        emojiGrid: '🟩🟩🟩🟩🟩\n🟩🟩🟩🟩🟥',
      },
      ptGameFactory
    );
    const ptTexts = ptGameCanvas._texts.join(' | ');
    assert.ok(ptTexts.includes('VITÓRIA!'), `Expected PT-BR VITÓRIA! in ${ptTexts}`);
    assert.ok(ptTexts.includes('PONTOS'), `Expected PT-BR PONTOS in ${ptTexts}`);
    assert.ok(ptTexts.includes('VIDAS'), `Expected PT-BR VIDAS in ${ptTexts}`);
    assert.ok(ptTexts.includes('SEQUÊNCIA'), `Expected PT-BR SEQUÊNCIA in ${ptTexts}`);
    assert.ok(ptTexts.includes('playmaker.best/pt'), `Expected playmaker.best/pt in ${ptTexts}`);
    assert.ok(!ptTexts.includes('VICTORY!'), `Unexpected English VICTORY! in ${ptTexts}`);

    const { factory: ptDailyFactory } = createMockCanvasFactory();
    const ptDailyCanvas = scorecardMod.renderDailyScorecardCanvas(
      {
        lang: 'pt',
        date: '2026-12-28',
        completedCount: 3,
        totalGames: 12,
        winsCount: 3,
        arcadeStreak: 5,
        games: [
          {
            id: 'top_transfers',
            name: 'Top Transferências',
            status: 'won',
            score: 10,
            maxScore: 10,
          },
        ],
      },
      ptDailyFactory
    );
    const ptDailyTexts = ptDailyCanvas._texts.join(' | ');
    assert.ok(
      ptDailyTexts.includes('playmaker.best/pt'),
      `Expected playmaker.best/pt on PT daily scorecard, got: ${ptDailyTexts}`
    );
    assert.ok(
      !ptDailyTexts.includes('DAILY SCORECARD'),
      `Unexpected English DAILY SCORECARD on PT daily scorecard: ${ptDailyTexts}`
    );
  }

  // 26. Adaptive two-line daily tile wrapping across all 12 EN, ES, and PT-BR titles
  {
    const i18nCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
    const sb = { window: {}, document: {}, location: { pathname: '/' } };
    vm.runInNewContext(i18nCode, sb);
    const T = sb.window.FootyI18n.TRANSLATIONS;
    const gameIds = [
      'top_transfers',
      'transfer_destination',
      'top_scorers',
      'club_connect',
      'player_chain',
      'played_with',
      'passport_fc',
      'this_and_that',
      'anyone_but',
      'linem_up',
      'teammates',
      'more_or_less',
    ];

    // Font-size-aware mock canvas factory (approximates Plus Jakarta Sans 700 glyph width)
    const createFontAwareCanvasFactory = () => {
      const factory = (w, h) => {
        const fillTextCalls = [];
        const ctx = {
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          font: '',
          textAlign: 'left',
          textBaseline: 'alphabetic',
          save: () => {},
          restore: () => {},
          beginPath: () => {},
          closePath: () => {},
          moveTo: () => {},
          lineTo: () => {},
          quadraticCurveTo: () => {},
          arc: () => {},
          fill: () => {},
          stroke: () => {},
          fillRect: () => {},
          strokeRect: () => {},
          measureText: (text) => {
            const m = String(ctx.font || '').match(/(\d+(?:\.\d+)?)px/);
            const px = m ? Number(m[1]) : 24;
            return { width: String(text).length * px * 0.58 };
          },
          fillText: (text, x, y) => {
            const str = String(text);
            const m = String(ctx.font || '').match(/(\d+(?:\.\d+)?)px/);
            const px = m ? Number(m[1]) : 24;
            fillTextCalls.push({
              text: str,
              x,
              y,
              font: ctx.font,
              fontSize: px,
              width: str.length * px * 0.58,
            });
          },
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
        };
        return {
          width: w || 0,
          height: h || 0,
          getContext: (type) => (type === '2d' ? ctx : null),
          toBlob: (cb, mime) => cb({ size: 2048, type: mime || 'image/png' }),
          _fillTextCalls: fillTextCalls,
        };
      };
      return factory;
    };

    const gridX = 96;
    const gridY = 336;
    const tileW = 282;
    const tileH = 126;
    const tileGapX = 20;
    const tileGapY = 20;
    const maxTitleW = tileW - 92; // 190px

    for (const lang of ['en', 'es', 'pt']) {
      const games = gameIds.map((id, idx) => ({
        id,
        title: T[lang][`game_${id}`],
        status:
          idx % 4 === 0 ? 'won' : idx % 4 === 1 ? 'partial' : idx % 4 === 2 ? 'loss' : 'unplayed',
      }));
      const canvas = scorecardMod.renderDailyScorecardCanvas(
        {
          games,
          completed: 9,
          total: 12,
          arcadeStreak: 6,
          dateStr: '2026-12-29',
          lang,
          displayPrefs: { theme: 'light', contrast: 'default' },
        },
        createFontAwareCanvasFactory()
      );

      games.forEach((game, idx) => {
        const col = idx % 3;
        const row = Math.floor(idx / 3);
        const tileX = gridX + col * (tileW + tileGapX);
        const tileY = gridY + row * (tileH + tileGapY);
        const tileTextCalls = canvas._fillTextCalls.filter(
          (c) => c.x === tileX + 40 && c.y >= tileY && c.y <= tileY + tileH
        );
        const titleLines = tileTextCalls.filter((c) => c.font.includes('Plus Jakarta Sans'));
        const statusCalls = tileTextCalls.filter((c) => c.font.includes('JetBrains Mono'));

        assert.ok(
          titleLines.length >= 1 && titleLines.length <= 2,
          `${lang}/${game.id}: expected 1 or 2 title lines, got ${titleLines.length}`
        );
        assert.strictEqual(
          statusCalls.length,
          1,
          `${lang}/${game.id}: expected 1 status label call`
        );

        const joined = titleLines.map((l) => l.text).join(' ');
        assert.strictEqual(
          joined,
          game.title,
          `${lang}/${game.id}: wrapped title must preserve full text without truncation`
        );
        for (const line of titleLines) {
          assert.ok(
            !line.text.includes('…'),
            `${lang}/${game.id}: title line must not contain ellipsis: "${line.text}"`
          );
          assert.ok(
            line.width <= maxTitleW,
            `${lang}/${game.id}: title line "${line.text}" width ${line.width} exceeds ${maxTitleW}px`
          );
        }

        // Verify zero vertical collision with bottom JetBrains Mono status label
        const lastTitle = titleLines[titleLines.length - 1];
        const statusCall = statusCalls[0];
        const lastTitleBottom = lastTitle.y + lastTitle.fontSize / 2;
        const statusTop = statusCall.y - statusCall.fontSize / 2;
        assert.ok(
          lastTitleBottom < statusTop - 4,
          `${lang}/${game.id}: title bottom (${lastTitleBottom}) must clear status label top (${statusTop})`
        );
      });
    }

    // Verify safety fallback: unbreakable single word > 190px at 17px clips with ellipsis at 17px
    const fallbackCanvas = scorecardMod.renderDailyScorecardCanvas(
      {
        games: [{ id: 'long_word', title: 'Supercalifragilisticexpialidocious', status: 'won' }],
        completed: 1,
        total: 12,
        dateStr: '2026-12-29',
        lang: 'en',
      },
      createFontAwareCanvasFactory()
    );
    const fallbackTitleCalls = fallbackCanvas._fillTextCalls.filter(
      (c) => c.x === gridX + 40 && c.font.includes('Plus Jakarta Sans')
    );
    assert.strictEqual(fallbackTitleCalls.length, 1, 'Unbreakable word should render on 1 line');
    assert.strictEqual(fallbackTitleCalls[0].fontSize, 17, 'Fallback should step down to 17px');
    assert.ok(
      fallbackTitleCalls[0].text.endsWith('…'),
      'Unbreakable word exceeding 190px at 17px should use fitText ellipsis fallback'
    );
    assert.ok(
      fallbackTitleCalls[0].width <= maxTitleW,
      'Ellipsis fallback line must stay within 190px'
    );
  }

  // 27. Shared font-readiness gate (ensureScorecardFontsLoaded + async export/preview gating)
  {
    // 27a. Missing document / document.fonts safely no-ops without throwing
    const noDocRes = await scorecardMod.ensureScorecardFontsLoaded({ documentObj: null });
    assert.strictEqual(noDocRes, false, 'Missing document must safely return false');
    const noFontsRes = await scorecardMod.ensureScorecardFontsLoaded({ documentObj: {} });
    assert.strictEqual(noFontsRes, false, 'Missing document.fonts must safely return false');

    // 27b. Loads Barlow Condensed (700/800), Plus Jakarta Sans (600/700), JetBrains Mono (600/700) and awaits ready
    const loadedSpecs = [];
    let readyResolved = false;
    const okDoc = {
      fonts: {
        load: (spec) => {
          loadedSpecs.push(spec);
          return Promise.resolve([{}]);
        },
        ready: new Promise((resolve) => {
          setTimeout(() => {
            readyResolved = true;
            resolve();
          }, 15);
        }),
      },
    };
    const loadedOk = await scorecardMod.ensureScorecardFontsLoaded({
      documentObj: okDoc,
      timeoutMs: 500,
    });
    assert.strictEqual(loadedOk, true, 'ensureScorecardFontsLoaded must resolve true on load');
    assert.strictEqual(readyResolved, true, 'ensureScorecardFontsLoaded must await fonts.ready');
    assert.ok(
      loadedSpecs.some((s) => s.includes('800') && s.includes('Barlow Condensed')),
      'Must load Barlow Condensed 800'
    );
    assert.ok(
      loadedSpecs.some((s) => s.includes('700') && s.includes('Barlow Condensed')),
      'Must load Barlow Condensed 700'
    );
    assert.ok(
      loadedSpecs.some((s) => s.includes('700') && s.includes('Plus Jakarta Sans')),
      'Must load Plus Jakarta Sans 700'
    );
    assert.ok(
      loadedSpecs.some((s) => s.includes('600') && s.includes('Plus Jakarta Sans')),
      'Must load Plus Jakarta Sans 600'
    );
    assert.ok(
      loadedSpecs.some((s) => s.includes('700') && s.includes('JetBrains Mono')),
      'Must load JetBrains Mono 700'
    );
    assert.ok(
      loadedSpecs.some((s) => s.includes('600') && s.includes('JetBrains Mono')),
      'Must load JetBrains Mono 600'
    );

    // 27c. Timeout fallback when document.fonts stalls
    const stalledDoc = {
      fonts: {
        load: () => new Promise(() => {}),
        ready: new Promise(() => {}),
      },
    };
    const startMs = Date.now();
    const timedOutRes = await scorecardMod.ensureScorecardFontsLoaded({
      documentObj: stalledDoc,
      timeoutMs: 40,
    });
    const elapsedMs = Date.now() - startMs;
    assert.strictEqual(timedOutRes, false, 'Stalled fonts must resolve false on timeout');
    assert.ok(elapsedMs < 1000, `Timeout fallback must not hang (took ${elapsedMs}ms)`);

    // 27d. renderAndShareDailyScorecard & createScorecardPreview await font gate before canvas render
    const events = [];
    const gatedDoc = {
      fonts: {
        load: () => Promise.resolve([]),
        ready: new Promise((resolve) => {
          setTimeout(() => {
            events.push('fonts_ready');
            resolve();
          }, 15);
        }),
      },
    };
    const { factory: baseFactory } = createMockCanvasFactory();
    const trackingFactory = (w, h) => {
      events.push('canvas_created');
      return baseFactory(w, h);
    };
    await scorecardMod.renderAndShareDailyScorecard(
      {
        games: [{ id: 'top_transfers', title: 'Top Transfers', status: 'won' }],
        completed: 1,
        total: 12,
        dateStr: '2026-12-29',
        lang: 'en',
      },
      {
        filename: 'playmaker-daily-2026-12-29.png',
        documentObj: gatedDoc,
        fontTimeoutMs: 1000,
        canvasFactory: trackingFactory,
        navigatorObj: {},
        downloadImpl: () => true,
      }
    );
    assert.deepStrictEqual(
      events,
      ['fonts_ready', 'canvas_created'],
      'renderAndShareDailyScorecard must await fonts before creating canvas'
    );

    const previewEvents = [];
    const previewDoc = {
      fonts: {
        load: () => Promise.resolve([]),
        ready: new Promise((resolve) => {
          setTimeout(() => {
            previewEvents.push('fonts_ready');
            resolve();
          }, 15);
        }),
      },
    };
    const previewFactory = (w, h) => {
      previewEvents.push('canvas_created');
      return baseFactory(w, h);
    };
    await scorecardMod.createScorecardPreview(
      {
        opts: {
          documentObj: previewDoc,
          fontTimeoutMs: 1000,
          canvasFactory: previewFactory,
          won: true,
          score: 8,
          maxScore: 10,
        },
        resolvedGameId: 'top_transfers',
        resolvedPuzzleNum: 150,
        lang: 'en',
        shareUrl: 'https://playmaker.best/games/top_transfers.html',
        shareText: 'Playmaker Top Transfers',
        displayPrefs: { theme: 'light', contrast: 'default' },
        resolveGameName: () => 'Top Transfers',
        resolveLeagueName: () => '',
        emojiGrid: '🟩🟩🟩🟩🟩',
      },
      { onExport: () => {}, onError: () => {} }
    );
    assert.deepStrictEqual(
      previewEvents,
      ['fonts_ready', 'canvas_created'],
      'createScorecardPreview must await fonts before rendering canvas'
    );
  }

  // Open Challenge seriesSummary badge on scorecard canvas (light & dark themes, EN/ES/PT)
  {
    const seriesSummary = {
      seriesId: 'ocs_test01',
      roundNumber: 3,
      totalRounds: 3,
      completedRounds: 3,
      participants: [
        { playerName: 'Alex', wins: 2, draws: 0, losses: 1, roundsPlayed: 3, isMe: true },
        { playerName: 'Mateo', wins: 1, draws: 0, losses: 2, roundsPlayed: 3, isMe: false },
      ],
    };
    const { payload } = scorecardMod.buildOpenChallengeScorecardPayload({
      challenge: {
        id: 'oc_series_r3',
        gameId: 'top_transfers',
        puzzleNum: 142,
        creatorName: 'Alex',
        seriesSummary,
        entries: [
          {
            playerName: 'Alex',
            score: 10,
            maxScore: 10,
            lives: 4,
            outcome: 'win',
            solveTimeSec: 40,
            isMe: true,
          },
          {
            playerName: 'Mateo',
            score: 8,
            maxScore: 10,
            lives: 2,
            outcome: 'partial',
            solveTimeSec: 65,
            isMe: false,
          },
        ],
      },
      resolvedGameId: 'top_transfers',
      resolvedPuzzleNum: 142,
      lang: 'en',
      gameName: 'Top Transfers',
    });
    assert.deepStrictEqual(
      payload.seriesSummary,
      seriesSummary,
      'buildOpenChallengeScorecardPayload must forward seriesSummary'
    );

    for (const [lang, theme, expectedSubstr] of [
      ['en', 'light', 'SERIES (R3)'],
      ['es', 'dark', 'SERIE (R3)'],
      ['pt', 'light', 'SÉRIE (R3)'],
    ]) {
      const drawnTexts = [];
      const seriesFactory = (w, h) => {
        const ctx = {
          fillStyle: '',
          strokeStyle: '',
          lineWidth: 1,
          font: '',
          textAlign: 'left',
          textBaseline: 'alphabetic',
          save() {},
          restore() {},
          beginPath() {},
          closePath() {},
          moveTo() {},
          lineTo() {},
          quadraticCurveTo() {},
          arc() {},
          fill() {},
          stroke() {},
          fillRect() {},
          strokeRect() {},
          fillText(text) {
            drawnTexts.push(String(text));
          },
          measureText: (text) => ({ width: String(text).length * 10 }),
          createLinearGradient: () => ({ addColorStop: () => {} }),
          createRadialGradient: () => ({ addColorStop: () => {} }),
        };
        return { width: w || 0, height: h || 0, getContext: () => ctx };
      };
      scorecardMod.renderOpenChallengeScorecardCanvas(
        {
          ...payload,
          lang,
          displayPrefs: { theme, contrast: 'default' },
        },
        seriesFactory
      );
      assert.ok(
        drawnTexts.some((t) => t.toUpperCase().includes(expectedSubstr)),
        `Open Challenge scorecard (${lang}/${theme}) must render series badge containing "${expectedSubstr}", got: ${JSON.stringify(drawnTexts)}`
      );
    }
  }

  // Global & Private League All-Time leaderboard scorecard canvas (EN/ES/PT)
  {
    const allTimeEntries = [
      { rank: 1, nickname: 'Gaffer', totalPoints: 12450, gamesCompleted: 142, isMe: true },
      { rank: 2, nickname: 'Tactician', totalPoints: 11200, gamesCompleted: 128, isMe: false },
    ];
    const allTimeMe = {
      rank: 1,
      nickname: 'Gaffer',
      totalPoints: 12450,
      gamesCompleted: 142,
      isMe: true,
    };

    for (const [lang, expectedTitle, expectedGames] of [
      ['en', 'ALL-TIME LEADERBOARD', '142 games'],
      ['es', 'CLASIFICACIÓN HISTÓRICA', '142 juegos'],
      ['pt', 'CLASSIFICAÇÃO GERAL', '142 jogos'],
    ]) {
      const { factory } = createMockCanvasFactory();
      const canvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
        {
          period: 'all_time',
          lang,
          totalPlayers: 412,
          maxGames: null,
          entries: allTimeEntries,
          me: allTimeMe,
          displayPrefs: { theme: 'light', contrast: 'default' },
        },
        factory
      );
      assert.strictEqual(canvas.width, 1080);
      assert.strictEqual(canvas.height, 1080);
      assert.ok(
        canvas._texts.includes(expectedTitle),
        `Expected ${lang} All-Time title "${expectedTitle}", got: ${JSON.stringify(canvas._texts)}`
      );
      assert.ok(
        canvas._texts.some((t) => t.includes(expectedGames)),
        `Expected ${lang} uncapped games "${expectedGames}", got: ${JSON.stringify(canvas._texts)}`
      );
      assert.ok(
        !canvas._texts.some((t) => t.includes('/12') || t.includes('/84')),
        `All-Time scorecard (${lang}) must not include /12 or /84`
      );
    }

    // Private league All-Time subtitle
    const { factory: privFactory } = createMockCanvasFactory();
    const privCanvas = scorecardMod.renderGlobalLeaderboardScorecardCanvas(
      {
        period: 'all_time',
        leagueName: 'Sunday XI',
        lang: 'en',
        totalPlayers: 12,
        maxGames: null,
        entries: allTimeEntries,
        me: allTimeMe,
        displayPrefs: { theme: 'light', contrast: 'default' },
      },
      privFactory
    );
    assert.ok(
      privCanvas._texts.some((t) => t.toUpperCase().includes('ALL-TIME')),
      `Expected Private League All-Time label, got: ${JSON.stringify(privCanvas._texts)}`
    );
  }

  // Career Flight subtitle masking (EN/ES/PT, distance > 0 and fallback) + route emoji parsing & rendering (dark, light, high-contrast)
  {
    const cfCases = [
      ['en', 18450, 'Mystery Career Route · 18,450 km', 'Mystery Career Route'],
      ['es', 18450, 'Ruta de Carrera Misteriosa · 18.450 km', 'Ruta de Carrera Misteriosa'],
      ['pt', 18450, 'Rota de Carreira Misteriosa · 18.450 km', 'Rota de Carreira Misteriosa'],
    ];
    for (const [lang, km, expectedWithKm, expectedFallback] of cfCases) {
      const payloadWithKm = scorecardMod.buildGameScorecardPayload({
        opts: {
          gameId: 'career_flight',
          puzzleNum: 42,
          won: true,
          score: 4,
          maxScore: 5,
          lives: 4,
          targetName: 'SECRET_ZLATAN_SPOILER',
          totalDistanceKm: km,
        },
        resolvedGameId: 'career_flight',
        resolvedPuzzleNum: 42,
        lang,
        gameName: 'Career Flight',
        emojiGrid: '✈️ 🚗 ✈ 🚗\n🟥🟩',
      });
      assert.strictEqual(
        payloadWithKm.subtitle,
        expectedWithKm,
        `Career Flight (${lang}) must mask targetName to localized route distance`
      );
      assert.ok(
        !payloadWithKm.subtitle.includes('SECRET_ZLATAN_SPOILER'),
        `Career Flight (${lang}) must never leak targetName`
      );

      const payloadZeroKm = scorecardMod.buildGameScorecardPayload({
        opts: {
          gameId: 'career_flight',
          puzzleNum: 42,
          won: false,
          score: 0,
          maxScore: 5,
          lives: 0,
          targetName: 'SECRET_ZLATAN_SPOILER',
          totalDistanceKm: 0,
        },
        resolvedGameId: 'career_flight',
        resolvedPuzzleNum: 42,
        lang,
        gameName: 'Career Flight',
        emojiGrid: '✈️ 🚗\n🟥🟥🟥🟥🟥',
      });
      assert.strictEqual(
        payloadZeroKm.subtitle,
        expectedFallback,
        `Career Flight (${lang}) with 0 km must fall back to generic mystery route label`
      );
      assert.ok(
        !payloadZeroKm.subtitle.includes('SECRET_ZLATAN_SPOILER'),
        `Career Flight (${lang}) fallback must never leak targetName`
      );
    }

    const parsedRows = scorecardMod.parseEmojiGridRows('✈️ 🚗 ✈ 🚗\n🟥🟩');
    assert.deepStrictEqual(
      parsedRows,
      [
        ['flight', 'car', 'flight', 'car'],
        ['loss', 'win'],
      ],
      'parseEmojiGridRows must classify plane (with/without variation selector) as flight and car as car'
    );

    for (const prefs of [
      { theme: 'dark', contrast: 'default' },
      { theme: 'light', contrast: 'default' },
      { theme: 'dark', contrast: 'high' },
      { theme: 'light', contrast: 'high' },
    ]) {
      const pal = scorecardMod.getScorecardPalette(prefs);
      const { factory } = createMockCanvasFactory();
      const payload = scorecardMod.buildGameScorecardPayload({
        opts: {
          gameId: 'career_flight',
          puzzleNum: 42,
          won: true,
          score: 4,
          maxScore: 5,
          lives: 4,
          targetName: 'SECRET_ZLATAN_SPOILER',
          totalDistanceKm: 18450,
        },
        resolvedGameId: 'career_flight',
        resolvedPuzzleNum: 42,
        lang: 'en',
        gameName: 'Career Flight',
        emojiGrid: '✈️ 🚗 ✈️\n🟥🟩',
        displayPrefs: prefs,
      });
      const canvas = scorecardMod.renderGameScorecardCanvas(payload, factory);
      assert.ok(
        canvas._fillStyles.includes(pal.tileFlight),
        `Career Flight (${prefs.theme}/${prefs.contrast}) must render flight tile fill`
      );
      assert.ok(
        canvas._fillStyles.includes(pal.tileCar),
        `Career Flight (${prefs.theme}/${prefs.contrast}) must render car tile fill`
      );
      assert.ok(
        canvas._fillStyles.includes(pal.tileFlightIcon),
        `Career Flight (${prefs.theme}/${prefs.contrast}) must render flight icon`
      );
      assert.ok(
        canvas._fillStyles.includes(pal.tileCarIcon),
        `Career Flight (${prefs.theme}/${prefs.contrast}) must render car icon`
      );
      assert.ok(
        !canvas._texts.some((t) => t.includes('SECRET_ZLATAN_SPOILER')),
        `Career Flight canvas (${prefs.theme}/${prefs.contrast}) must never draw mystery player name`
      );
    }
  }

  // Footy Grid rarity preservation and localized subtitles (EN/ES/PT)
  {
    const fgCases = [
      ['en', '3×3 Football Grid', 'RARITY SCORE: 84'],
      ['es', 'Cuadrícula 3×3 de Fútbol', 'RAREZA: 84'],
      ['pt', 'Grade 3×3 de Futebol', 'RARIDADE: 84'],
    ];
    for (const [lang, expectedSub, expectedRarityPrefix] of fgCases) {
      for (const rawTarget of ['Footy Grid', '']) {
        const payload = scorecardMod.buildGameScorecardPayload({
          opts: {
            gameId: 'footy_grid',
            puzzleNum: 19,
            won: true,
            score: 9,
            maxScore: 9,
            lives: 3,
            targetName: rawTarget,
            rarityScore: 84.4,
            isLiveRarity: true,
            liveSampleCount: 150,
            rarestPick: { name: 'Rui Costa', pct: 4 },
          },
          resolvedGameId: 'footy_grid',
          resolvedPuzzleNum: 19,
          lang,
          gameName: 'Footy Grid',
          emojiGrid: '🟩🟩🟩\n🟩🟩🟩\n🟩🟩🟩',
          rarityTier: 'Elite',
        });
        assert.strictEqual(payload.subtitle, expectedSub, `Footy Grid (${lang}) subtitle mismatch`);
        assert.strictEqual(payload.rarityScore, 84, `Footy Grid (${lang}) must keep rarityScore`);
        assert.strictEqual(
          payload.rarityTier,
          'Elite',
          `Footy Grid (${lang}) must keep rarityTier`
        );
        assert.strictEqual(
          payload.isLiveRarity,
          true,
          `Footy Grid (${lang}) must keep isLiveRarity`
        );
        assert.strictEqual(payload.liveSampleCount, 150);
        assert.deepStrictEqual(payload.rarestPick, { name: 'Rui Costa', pct: 4 });

        const { factory } = createMockCanvasFactory();
        const canvas = scorecardMod.renderGameScorecardCanvas(payload, factory);
        assert.ok(
          canvas._texts.includes(expectedSub),
          `Footy Grid canvas (${lang}) must render localized subtitle "${expectedSub}"`
        );
        assert.ok(
          canvas._texts.some((t) => t.includes(expectedRarityPrefix) && t.includes('ELITE')),
          `Footy Grid canvas (${lang}) must render rarity badge "${expectedRarityPrefix}"`
        );
      }
    }
  }

  // 14-game Daily Scorecard renders Footy Grid and Career Flight with dynamic counts (EN/ES/PT)
  {
    const games14 = [
      'Top Transfers',
      'Transfer Destination',
      'Top Scorers',
      'Club Connect',
      'Player Chain',
      'Played With',
      'Passport FC',
      'This & That',
      'Anyone But',
      "Lin'em Up",
      'Teammates',
      'More or Less',
      'Footy Grid',
      'Career Flight',
    ].map((title, i) => ({ id: `mode_${i + 1}`, title, status: 'won' }));

    for (const [lang, expectedPill, expectedFooter] of [
      ['en', '14/14 COMPLETED', '14 daily football trivia games'],
      ['es', '14/14 COMPLETADOS', '14 juegos diarios de fútbol'],
      ['pt', '14/14 CONCLUÍDOS', '14 jogos diários de futebol'],
    ]) {
      const { factory } = createMockCanvasFactory();
      const canvas = scorecardMod.renderDailyScorecardCanvas(
        {
          games: games14,
          completed: 14,
          total: 14,
          arcadeStreak: 10,
          dateStr: '2027-01-02',
          lang,
          displayPrefs: { theme: 'dark', contrast: 'default' },
        },
        factory
      );
      assert.ok(canvas._texts.includes(expectedPill), `Expected "${expectedPill}" in Daily card`);
      assert.ok(
        canvas._texts.includes('Footy Grid'),
        'Daily card must render Footy Grid (tile 13)'
      );
      assert.ok(
        canvas._texts.includes('Career Flight'),
        'Daily card must render Career Flight (tile 14)'
      );
      assert.ok(
        canvas._texts.includes(expectedFooter),
        `Expected dynamic footer "${expectedFooter}", got: ${JSON.stringify(canvas._texts)}`
      );
    }
  }

  // Milestone card dynamic totalDailyModes footer (EN/ES/PT)
  {
    for (const [lang, expected16, expectedDefault] of [
      ['en', 'PLAYMAKER.BEST · ALL 16 DAILY MODES', 'PLAYMAKER.BEST · ALL 14 DAILY MODES'],
      [
        'es',
        'PLAYMAKER.BEST/ES · LOS 16 MODOS DIARIOS',
        'PLAYMAKER.BEST/ES · LOS 14 MODOS DIARIOS',
      ],
      [
        'pt',
        'PLAYMAKER.BEST/PT · TODOS OS 16 MODOS DIÁRIOS',
        'PLAYMAKER.BEST/PT · TODOS OS 14 MODOS DIÁRIOS',
      ],
    ]) {
      const { factory: f16 } = createMockCanvasFactory();
      const c16 = scorecardMod.renderMilestoneCardCanvas(
        {
          id: 'sweep_1',
          title: 'Clean Sweep',
          criteria: 'Complete all daily modes',
          totalDailyModes: 16,
          lang,
        },
        f16
      );
      assert.ok(
        c16._texts.includes(expected16),
        `Milestone (${lang}) must honor totalDailyModes=16, got: ${JSON.stringify(c16._texts)}`
      );

      const { factory: fDef } = createMockCanvasFactory();
      const cDef = scorecardMod.renderMilestoneCardCanvas(
        {
          id: 'sweep_1',
          title: 'Clean Sweep',
          criteria: 'Complete all daily modes',
          lang,
        },
        fDef
      );
      assert.ok(
        cDef._texts.includes(expectedDefault),
        `Milestone (${lang}) must default to live active count (14), got: ${JSON.stringify(cDef._texts)}`
      );
    }

    const milestonesSrc = fs.readFileSync(
      path.join(ROOT, 'src', 'footy-ui', 'js', 'milestones.js'),
      'utf8'
    );
    assert.ok(
      milestonesSrc.includes('totalDailyModes: getActiveDailyGameCount()'),
      'milestones.js must pass totalDailyModes: getActiveDailyGameCount() into milestone cardData'
    );
  }

  console.log('✓ All scorecard image generator tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

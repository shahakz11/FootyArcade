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
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      beginPath: () => calls.push('beginPath'),
      closePath: () => calls.push('closePath'),
      moveTo: () => calls.push('moveTo'),
      lineTo: () => calls.push('lineTo'),
      quadraticCurveTo: () => calls.push('quadraticCurveTo'),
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

  // 1. Palette verification (Dark, Light, High Contrast)
  const darkPal = scorecardMod.getScorecardPalette({ theme: 'dark', contrast: 'default' });
  const lightPal = scorecardMod.getScorecardPalette({ theme: 'light', contrast: 'default' });
  const hcDarkPal = scorecardMod.getScorecardPalette({ theme: 'dark', contrast: 'high' });
  const hcLightPal = scorecardMod.getScorecardPalette({ theme: 'light', contrast: 'high' });

  assert.strictEqual(darkPal.theme, 'dark');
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

  // 5. exportScorecardBlob: navigator.canShare({ files }) -> navigator.share({ files })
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

  // 6. exportScorecardBlob: AbortError cancellation does NOT fall back to download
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
      previewEl.innerHTML.includes('fa-png-ready-badge'),
      'FootyModal.show() must render PNG readiness badge inside #modal-emoji-preview'
    );
  }

  // 10. FootyLobby #fa-hub-share-image-btn & shareDailyScorecardImage()
  {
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
        readyState: 'complete',
        getElementById: (id) => (id === 'fa-daily-progress-strip' ? strip : null),
        querySelectorAll: () => [],
        addEventListener: () => {},
      },
      location: { pathname: '/', href: 'https://playmaker.best/' },
      FootyUI: {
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
      },
      URL,
      console,
      setTimeout,
      clearTimeout,
      Promise,
      Date,
    };
    sb.window = sb;
    sb.globalThis = sb;
    vm.createContext(sb);
    vm.runInContext(i18nCode, sb);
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
      buildOpenChallengeUrl: (id) => `https://playmaker.best/games/top_transfers.html?oc=${id}`,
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
      ocSharedPayload.text.includes('oc=oc7x9k'),
      'Open Challenge share text must include challenge link'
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

  // 18. League-aware puzzleLabel fallback across helper, renderers, and payload builders (EN/ES)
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

  console.log('✓ All scorecard image generator tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

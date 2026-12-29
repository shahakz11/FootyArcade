'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const GAS_CODE = fs.readFileSync(path.join(ROOT, 'google-apps-script.js'), 'utf8');
const I18N_SRC = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');
const UI_COMPAT_CODE = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');

const PNG_PREVIEW_KEYS = [
  'png_preview_title',
  'png_preview_loading',
  'png_save_btn',
  'png_share_btn',
  'png_preview_close',
];

const LEADERBOARD_SHARE_KEYS = [
  'lb_share_copied',
  'lb_invite_copied',
  'lb_share_error',
  'lb_png_error',
  'lb_png_saved',
  'lb_png_creating',
  'lb_share_rank',
  'lb_share_wa_aria',
  'lb_share_png',
  'lb_share_png_aria',
  'lb_invite_friends',
  'lb_share_group_aria',
];

function createRecordingCanvas(width = 1080, height = 1080) {
  const texts = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'top',
    globalAlpha: 1,
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    arcTo() {},
    arc() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    rect() {},
    roundRect() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    clearRect() {},
    drawImage() {},
    setLineDash() {},
    translate() {},
    scale() {},
    rotate() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    measureText(str) {
      return { width: String(str || '').length * 14 };
    },
    fillText(str) {
      texts.push(String(str ?? ''));
    },
    strokeText(str) {
      texts.push(String(str ?? ''));
    },
  };
  return {
    width,
    height,
    texts,
    getContext() {
      return ctx;
    },
    toBlob(cb) {
      cb({ size: 2048, type: 'image/png' });
    },
    toDataURL() {
      return 'data:image/png;base64,iVBORw0KGgo=';
    },
  };
}

function createDomSandbox(pathname = '/', exposeLeaderboardHelpers = false) {
  const storage = {};
  const elements = new Map();
  const bodyChildren = [];
  const clipboardWrites = [];
  const openedUrls = [];
  const toasts = [];

  function makeEl(tagName = 'DIV', id = '') {
    let html = '';
    let elId = id;
    const attrs = {};
    const classes = new Set();
    const listeners = {};
    const el = {
      tagName: tagName.toUpperCase(),
      get id() {
        return elId;
      },
      set id(val) {
        elId = String(val || '');
        if (elId) elements.set(elId, el);
      },
      disabled: false,
      textContent: '',
      value: '',
      href: '',
      style: { setProperty() {} },
      dataset: {},
      children: [],
      get firstElementChild() {
        return this.children[0] || null;
      },
      get firstChild() {
        return this.children[0] || null;
      },
      parentNode: null,
      parentElement: null,
      get innerHTML() {
        return html;
      },
      set innerHTML(val) {
        html = String(val || '');
      },
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c),
        toggle: (c, f) => {
          const on = f === undefined ? !classes.has(c) : Boolean(f);
          if (on) classes.add(c);
          else classes.delete(c);
          return on;
        },
      },
      setAttribute(k, v) {
        attrs[k] = String(v);
        if (k === 'id') {
          this.id = String(v);
          elements.set(this.id, this);
        }
      },
      getAttribute(k) {
        return k in attrs ? attrs[k] : null;
      },
      appendChild(child) {
        child.parentNode = this;
        child.parentElement = this;
        this.children.push(child);
        if (child.id) elements.set(child.id, child);
        return child;
      },
      insertBefore(child) {
        return this.appendChild(child);
      },
      remove() {
        if (this.parentNode && Array.isArray(this.parentNode.children)) {
          const idx = this.parentNode.children.indexOf(this);
          if (idx >= 0) this.parentNode.children.splice(idx, 1);
        }
        if (this.id) elements.delete(this.id);
      },
      addEventListener(ev, fn) {
        (listeners[ev] ||= []).push(fn);
      },
      removeEventListener() {},
      querySelector(sel) {
        if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      focus() {},
      click() {},
    };
    if (id) elements.set(id, el);
    return el;
  }

  const documentObj = {
    readyState: 'loading',
    documentElement: makeEl('HTML'),
    head: makeEl('HEAD'),
    body: Object.assign(makeEl('BODY'), {
      appendChild(child) {
        bodyChildren.push(child);
        child.parentNode = this;
        child.parentElement = this;
        if (child.id) elements.set(child.id, child);
        return child;
      },
    }),
    createElement(tag) {
      if (String(tag).toLowerCase() === 'canvas') return createRecordingCanvas();
      return makeEl(tag);
    },
    getElementById(id) {
      return elements.get(id) || null;
    },
    querySelector(sel) {
      if (sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
    execCommand: () => true,
  };

  const sandbox = {
    console,
    URL: {
      createObjectURL: () => 'blob:mock',
      revokeObjectURL() {},
    },
    Blob: class MockBlob {
      constructor(parts, opts = {}) {
        this.parts = parts;
        this.type = opts.type || '';
      }
    },
    File: class MockFile {
      constructor(parts, name, opts = {}) {
        this.parts = parts;
        this.name = name;
        this.type = opts.type || '';
      }
    },
    setTimeout,
    clearTimeout,
    Promise,
    Intl,
    Math,
    Date,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Map,
    Set,
    Error,
    localStorage: {
      getItem: (k) => (k in storage ? storage[k] : null),
      setItem: (k, v) => {
        storage[k] = String(v);
      },
      removeItem: (k) => {
        delete storage[k];
      },
    },
    location: {
      pathname,
      search: '',
      hash: '',
      origin: 'https://playmaker.best',
      href: 'https://playmaker.best' + pathname,
    },
    navigator: {
      clipboard: {
        writeText: async (txt) => {
          clipboardWrites.push(String(txt));
        },
      },
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64)',
    },
    open(url) {
      openedUrls.push(String(url));
      return {};
    },
    document: documentObj,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    cancelAnimationFrame: clearTimeout,
    fetch: async () => ({ ok: false, status: 500, json: async () => ({}) }),
    __clipboardWrites: clipboardWrites,
    __openedUrls: openedUrls,
    __toasts: toasts,
    __elements: elements,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(I18N_SRC, sandbox);
  let uiCode = UI_COMPAT_CODE;
  if (exposeLeaderboardHelpers) {
    const marker = '})();';
    const idx = uiCode.lastIndexOf(marker);
    assert.ok(idx !== -1, 'Could not locate IIFE end in games/footy-ui.js');
    uiCode =
      uiCode.slice(0, idx) +
      'window.__lbTest = { buildGlobalLeaderboardShareText, buildGlobalLeaderboardInviteText, buildPrivateLeagueShareText, buildPrivateLeagueInviteText, shareGlobalLeaderboardRankText, shareGlobalLeaderboardRankImage, inviteFriendsToLeaderboard };\n' +
      uiCode.slice(idx);
  }
  vm.runInContext(uiCode, sandbox);
  return sandbox;
}

// ---------------------------------------------------------------------------
// 1. Google Apps Script three-locale allowlist helper & handlers
// ---------------------------------------------------------------------------
function testGasThreeLocaleSupport() {
  const appendedRows = {};
  const cacheStore = {};

  function makeSheet(name) {
    const rows = [];
    appendedRows[name] = rows;
    return {
      getName: () => name,
      getLastRow: () => rows.length,
      getLastColumn: () => (rows[0] ? rows[0].length : 0),
      appendRow(row) {
        rows.push(row.slice());
      },
      getRange(r, c, numR = 1, numC = 1) {
        return {
          getValues() {
            const out = [];
            for (let i = 0; i < numR; i++) {
              const row = rows[r - 1 + i] || [];
              out.push(Array.from({ length: numC }, (_, j) => row[c - 1 + j] ?? ''));
            }
            return out;
          },
          setValues(vals) {
            for (let i = 0; i < vals.length; i++) {
              rows[r - 1 + i] = vals[i].slice();
            }
          },
          setFontWeight() {
            return this;
          },
          setBackground() {
            return this;
          },
          setFontColor() {
            return this;
          },
        };
      },
      setFrozenRows() {},
      autoResizeColumns() {},
    };
  }

  const sheets = {};
  const mockSpreadsheet = {
    getSheetByName(name) {
      return sheets[name] || null;
    },
    insertSheet(name) {
      sheets[name] = makeSheet(name);
      return sheets[name];
    },
    getId: () => 'mock-sheet-id',
  };

  const gasSandbox = {
    console,
    Date,
    Math,
    JSON,
    Object,
    Array,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    Utilities: {
      formatDate: () => '2026-12-28',
      getUuid: () => '12345678-1234-1234-1234-1234567890ab',
      computeDigest: () => [1, 2, 3, 4],
      DigestAlgorithm: { SHA_256: 'SHA_256' },
      Charset: { UTF_8: 'UTF_8' },
    },
    Session: { getScriptTimeZone: () => 'UTC' },
    SpreadsheetApp: { getActiveSpreadsheet: () => mockSpreadsheet },
    CacheService: {
      getScriptCache: () => ({
        get: (k) => (k in cacheStore ? cacheStore[k] : null),
        put: (k, v) => {
          cacheStore[k] = String(v);
        },
        remove: (k) => {
          delete cacheStore[k];
        },
      }),
    },
    LockService: {
      getScriptLock: () => ({
        tryLock: () => true,
        releaseLock() {},
      }),
    },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput(text) {
        return {
          _text: text,
          setMimeType() {
            return this;
          },
          getContent() {
            return this._text;
          },
        };
      },
    },
    PropertiesService: {
      getScriptProperties: () => ({ getProperty: () => '' }),
    },
  };
  gasSandbox.globalThis = gasSandbox;
  vm.createContext(gasSandbox);
  vm.runInContext(GAS_CODE, gasSandbox);

  const supportedLocales = vm.runInContext('SUPPORTED_LOCALES_', gasSandbox);
  assert.deepStrictEqual(Array.from(supportedLocales), ['en', 'es', 'pt']);
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_('en'), 'en');
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_('es'), 'es');
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_('pt'), 'pt');
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_('pt-BR'), 'pt');
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_('PT_PT'), 'pt');
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_('es-MX'), 'es');
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_('fr'), 'en');
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_(''), 'en');
  assert.strictEqual(gasSandbox.normalizeSupportedLocale_(null), 'en');

  // parseOpenChallengeMetaRow_ preserves en, es, pt and normalizes unknown to en
  for (const [rawLang, expectedLang] of [
    ['en', 'en'],
    ['es', 'es'],
    ['pt', 'pt'],
    ['pt-BR', 'pt'],
    ['de', 'en'],
  ]) {
    const row = [
      'oc_test1234',
      '2026-12-28T10:00:00Z',
      'top_transfers',
      '100',
      '',
      'Neymar',
      'pid_neymar',
      'https://playmaker.best/pt/games/top_transfers.html',
      rawLang,
      '',
      '',
      '10',
    ];
    const parsed = gasSandbox.parseOpenChallengeMetaRow_(row);
    assert.strictEqual(parsed.lang, expectedLang, `parseOpenChallengeMetaRow_ lang=${rawLang}`);
  }

  // handleCreateOpenChallenge_ stores pt, es, en cleanly and rejects unknown to en
  for (const [inputLang, expectedLang] of [
    ['pt', 'pt'],
    ['pt-BR', 'pt'],
    ['es', 'es'],
    ['en', 'en'],
    ['fr', 'en'],
  ]) {
    const res = JSON.parse(
      gasSandbox
        .handleCreateOpenChallenge_({
          gameId: 'top_transfers',
          puzzleNum: 100,
          creatorName: 'Vini',
          participantId: 'p_vini_123456',
          puzzleUrl: 'https://playmaker.best/pt/games/top_transfers.html',
          lang: inputLang,
          score: 9,
          scoreLabel: '9/10',
        })
        .getContent()
    );
    assert.strictEqual(
      res.status,
      'success',
      `create open challenge failed for ${inputLang}: ${res.message || ''}`
    );
    const challengeLang = res.lang || (res.challenge && res.challenge.lang);
    assert.strictEqual(challengeLang, expectedLang);
  }

  // handleOutreachReferral persists normalized locale for en, es, pt, pt-BR, and unknown -> en
  for (const [inputLang, expectedLang] of [
    ['pt', 'pt'],
    ['pt-BR', 'pt'],
    ['es', 'es'],
    ['en', 'en'],
    ['it', 'en'],
  ]) {
    const res = JSON.parse(
      gasSandbox
        .handleOutreachReferral({
          host: 'playmaker.best',
          path: '/pt/',
          utm_source: 'creator_1',
          utm_medium: 'social',
          utm_campaign: 'daily_' + inputLang.toLowerCase(),
          locale: inputLang,
        })
        .getContent()
    );
    assert.ok(
      res.status === 'ok' || res.status === 'success',
      `outreach referral failed: ${JSON.stringify(res)}`
    );
    const outreachRows = appendedRows.Outreach_Referrals;
    const lastRow = outreachRows[outreachRows.length - 1];
    assert.ok(
      lastRow.includes(expectedLang),
      `Outreach_Referrals row should contain ${expectedLang} for ${inputLang}, got ${JSON.stringify(lastRow)}`
    );
  }
}

// ---------------------------------------------------------------------------
// 2. FootyI18n source, locale bundles, modal chunks, and shared locale helpers
// ---------------------------------------------------------------------------
function testFootyI18nKeysAndHelpers() {
  const allNewKeys = [...PNG_PREVIEW_KEYS, ...LEADERBOARD_SHARE_KEYS];
  const sb = createDomSandbox('/pt/');
  const { FootyI18n } = sb;

  assert.deepStrictEqual(Array.from(FootyI18n.SUPPORTED_LOCALES), ['en', 'es', 'pt']);
  assert.strictEqual(FootyI18n.normalizeLocale('pt-BR'), 'pt');
  assert.strictEqual(FootyI18n.normalizeLocale('es-AR'), 'es');
  assert.strictEqual(FootyI18n.normalizeLocale('fr'), 'en');
  assert.strictEqual(FootyI18n.getLocaleMeta('en').domain, 'playmaker.best');
  assert.strictEqual(FootyI18n.getLocaleMeta('es').domain, 'playmaker.best/es');
  assert.strictEqual(FootyI18n.getLocaleMeta('pt').domain, 'playmaker.best/pt');
  assert.strictEqual(FootyI18n.getLocaleMeta('pt').intlLocale, 'pt-BR');
  assert.strictEqual(
    FootyI18n.pickLocale({ en: 'Rank', es: 'Puesto', pt: 'Posição' }, 'pt'),
    'Posição'
  );
  assert.strictEqual(FootyI18n.formatNumber(1250, 'en'), '1,250');
  assert.strictEqual(FootyI18n.formatNumber(1250, 'pt'), '1.250');

  for (const key of allNewKeys) {
    const enVal = FootyI18n.TRANSLATIONS.en[key];
    const esVal = FootyI18n.TRANSLATIONS.es[key];
    const ptVal = FootyI18n.TRANSLATIONS.pt[key];
    assert.ok(enVal && typeof enVal === 'string', `Missing EN key: ${key}`);
    assert.ok(esVal && typeof esVal === 'string', `Missing ES key: ${key}`);
    assert.ok(ptVal && typeof ptVal === 'string', `Missing PT key: ${key}`);
    assert.notStrictEqual(ptVal, enVal, `PT key "${key}" must not leak EN copy`);
    assert.notStrictEqual(esVal, enVal, `ES key "${key}" must not leak EN copy`);
  }

  // Verify shell + modals split bundles include all lb_* keys on en/es/pt
  for (const locale of ['en', 'es', 'pt']) {
    const pathname = locale === 'en' ? '/' : `/${locale}/`;
    const shellCode = fs.readFileSync(
      path.join(ROOT, 'games', `footy-i18n-shell.${locale}.min.js`),
      'utf8'
    );
    const modalsCode = fs.readFileSync(
      path.join(ROOT, 'games', `footy-i18n-modals.${locale}.min.js`),
      'utf8'
    );
    const s = {
      URL,
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      location: { pathname, search: '', hash: '', origin: 'https://playmaker.best', href: '' },
      document: {
        readyState: 'complete',
        addEventListener() {},
        querySelector: () => null,
        querySelectorAll: () => [],
      },
    };
    s.window = s.self = s.globalThis = s;
    vm.createContext(s);
    vm.runInContext(shellCode, s);
    vm.runInContext(modalsCode, s);
    for (const key of LEADERBOARD_SHARE_KEYS) {
      assert.strictEqual(
        s.FootyI18n.TRANSLATIONS[locale][key],
        FootyI18n.TRANSLATIONS[locale][key],
        `footy-i18n-modals.${locale}.min.js missing or mismatched key "${key}"`
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 3. modal.js PNG preview sheet EN/ES/PT parity
// ---------------------------------------------------------------------------
function testPngPreviewSheetParity() {
  const expectedByLocale = {
    en: {
      path: '/games/top_transfers.html',
      title: 'YOUR SHARE CARD',
      loading: 'Rendering PNG scorecard…',
      save: 'SAVE PNG',
      share: 'SHARE IMAGE',
      close: 'Close PNG preview',
    },
    es: {
      path: '/es/games/top_transfers.html',
      title: 'TU TARJETA PARA COMPARTIR',
      loading: 'Generando tarjeta PNG…',
      save: 'GUARDAR PNG',
      share: 'COMPARTIR IMAGEN',
      close: 'Cerrar vista previa PNG',
    },
    pt: {
      path: '/pt/games/top_transfers.html',
      title: 'SEU CARTÃO PARA COMPARTILHAR',
      loading: 'Gerando cartão PNG…',
      save: 'SALVAR PNG',
      share: 'COMPARTILHAR IMAGEM',
      close: 'Fechar pré-visualização PNG',
    },
  };

  for (const [locale, exp] of Object.entries(expectedByLocale)) {
    const sb = createDomSandbox(exp.path);
    const modalEl = sb.document.createElement('div');
    modalEl.setAttribute('id', 'result-modal');
    const imageBtn = sb.document.createElement('button');
    imageBtn.setAttribute('id', 'modal-image-btn');
    const emojiPreview = sb.document.createElement('div');
    emojiPreview.setAttribute('id', 'modal-emoji-preview');
    modalEl.appendChild(imageBtn);
    modalEl.appendChild(emojiPreview);
    sb.document.body.appendChild(modalEl);

    const modal = new sb.FootyUI.FootyModal({
      gameId: 'top_transfers',
      gameName: 'Top Transfers',
      modalId: 'result-modal',
    });
    modal.show({
      won: true,
      score: 8,
      maxScore: 10,
      puzzleNumber: '125',
      grid: '🟩🟩🟩🟩🟩🟩🟩🟩⬜⬜',
      skipConfetti: true,
    });
    assert.ok(typeof imageBtn.onclick === 'function', `${locale} #modal-image-btn missing onclick`);
    imageBtn.onclick({ preventDefault() {} });
    const sheet = sb.__elements.get('fa-png-preview-sheet');
    assert.ok(sheet, `PNG preview sheet missing for ${locale}`);
    const html = sheet.innerHTML;
    assert.ok(html.includes(exp.title), `${locale} PNG preview missing title "${exp.title}"`);
    assert.ok(html.includes(exp.loading), `${locale} PNG preview missing loading "${exp.loading}"`);
    assert.ok(html.includes(exp.save), `${locale} PNG preview missing save "${exp.save}"`);
    assert.ok(html.includes(exp.share), `${locale} PNG preview missing share "${exp.share}"`);
    assert.ok(html.includes(exp.close), `${locale} PNG preview missing close "${exp.close}"`);
    if (locale !== 'en') {
      assert.ok(!html.includes('YOUR SHAREABLE CARD'), `${locale} leaked EN title`);
      assert.ok(!html.includes('SAVE PNG'), `${locale} leaked EN save button`);
      assert.ok(!html.includes('SHARE IMAGE'), `${locale} leaked EN share button`);
    }
  }
}

// ---------------------------------------------------------------------------
// 4. leaderboard.js all 7 share/invite functions across EN/ES/PT
// ---------------------------------------------------------------------------
async function testLeaderboardShareParity() {
  const sampleSnapshot = {
    period: 'daily',
    date: '2026-12-28',
    totalPlayers: 1450,
    me: {
      rank: 2,
      totalPoints: 1250,
      gamesCompleted: 6,
      nickname: 'ViniJr',
      percentile: 99,
    },
    entries: [{ rank: 2, totalPoints: 1250, gamesCompleted: 6, nickname: 'ViniJr', isMe: true }],
  };

  for (const [locale, pathname, expDomain, expFormattedPts, expRankWord, expInviteWord] of [
    ['en', '/', 'playmaker.best/', '1,250', 'Leaderboard', 'Global Leaderboard'],
    ['es', '/es/', 'playmaker.best/es/', '1250', 'Clasificación', 'Clasificación Global'],
    ['pt', '/pt/', 'playmaker.best/pt/', '1.250', 'Classificação', 'Classificação Global'],
  ]) {
    const sb = createDomSandbox(pathname, true);
    const lbMod = sb.__lbTest;

    const shareTxt = lbMod.buildGlobalLeaderboardShareText(sampleSnapshot, {
      period: 'daily',
      lang: locale,
    });
    assert.ok(
      shareTxt.includes(expDomain),
      `${locale} global share missing ${expDomain}: ${shareTxt}`
    );
    assert.ok(
      shareTxt.includes(expRankWord),
      `${locale} global share missing ${expRankWord}: ${shareTxt}`
    );
    if (locale === 'pt' || locale === 'en') {
      assert.ok(
        shareTxt.includes(expFormattedPts),
        `${locale} global share expected formatted points ${expFormattedPts}, got: ${shareTxt}`
      );
    }
    if (locale === 'pt') {
      assert.ok(!shareTxt.includes('Leaderboard'), 'PT global share leaked EN "Leaderboard"');
      assert.ok(!shareTxt.includes('Clasificación'), 'PT global share leaked ES "Clasificación"');
      assert.ok(
        shareTxt.includes('6/12 jogos'),
        `PT global share missing "6/12 jogos": ${shareTxt}`
      );
    }

    const inviteTxt = lbMod.buildGlobalLeaderboardInviteText(sampleSnapshot, {
      period: 'daily',
      lang: locale,
    });
    assert.ok(
      inviteTxt.includes(expDomain),
      `${locale} global invite missing ${expDomain}: ${inviteTxt}`
    );
    assert.ok(
      inviteTxt.includes(expInviteWord),
      `${locale} global invite missing ${expInviteWord}: ${inviteTxt}`
    );
    if (locale === 'pt') {
      assert.ok(!inviteTxt.includes('Join me'), 'PT global invite leaked EN');
      assert.ok(!inviteTxt.includes('Únete'), 'PT global invite leaked ES');
    }

    const leagueShare = lbMod.buildPrivateLeagueShareText(
      {
        period: 'weekly',
        league: { name: 'Copa Amigos', code: 'ABC123', memberCount: 8 },
        me: { rank: 1, totalPoints: 3400, gamesCompleted: 10 },
        entries: [{ rank: 1, totalPoints: 3400, gamesCompleted: 10, isMe: true }],
      },
      { name: 'Copa Amigos', code: 'ABC123' },
      { period: 'weekly', lang: locale }
    );
    assert.ok(
      leagueShare.includes(expDomain),
      `${locale} league share missing ${expDomain}: ${leagueShare}`
    );
    if (locale === 'pt') {
      assert.ok(
        leagueShare.includes('3.400 pts'),
        `PT league share missing pt-BR 3.400 pts: ${leagueShare}`
      );
      assert.ok(
        leagueShare.includes('Semanal'),
        `PT league share missing "Semanal": ${leagueShare}`
      );
      assert.ok(!leagueShare.includes('Private League'), 'PT league share leaked EN');
    }

    const leagueInvite = lbMod.buildPrivateLeagueInviteText(
      { name: 'Copa Amigos', code: 'ABC123' },
      { lang: locale }
    );
    assert.ok(
      leagueInvite.includes(expDomain),
      `${locale} league invite missing ${expDomain}: ${leagueInvite}`
    );
    if (locale === 'pt') {
      assert.ok(
        leagueInvite.includes('Entre na minha liga privada'),
        `PT league invite missing PT copy: ${leagueInvite}`
      );
      assert.ok(!leagueInvite.includes('Join my'), 'PT league invite leaked EN');
      assert.ok(!leagueInvite.includes('Únete'), 'PT league invite leaked ES');
    }

    const rankShareRes = await lbMod.shareGlobalLeaderboardRankText({
      snapshot: sampleSnapshot,
      period: 'daily',
      lang: locale,
      channel: 'copy',
    });
    assert.ok(rankShareRes && rankShareRes.text && rankShareRes.text.includes(expDomain));

    const inviteRes = await lbMod.inviteFriendsToLeaderboard({
      snapshot: sampleSnapshot,
      period: 'daily',
      lang: locale,
      channel: 'copy',
    });
    assert.ok(inviteRes && inviteRes.text && inviteRes.text.includes(expDomain));

    assert.strictEqual(typeof lbMod.shareGlobalLeaderboardRankImage, 'function');
  }
}

// ---------------------------------------------------------------------------
// 5. scorecard-image.js all 7 Canvas PNG renderers + helpers across EN/ES/PT
// ---------------------------------------------------------------------------
function testScorecardImageParity() {
  const sb = createDomSandbox('/pt/');
  const sc = sb.FootyScorecardImage;
  assert.ok(sc, 'FootyScorecardImage must be exposed');

  const expectedFooter = {
    en: 'playmaker.best',
    es: 'playmaker.best/es',
    pt: 'playmaker.best/pt',
  };

  for (const locale of ['en', 'es', 'pt']) {
    // 1. renderGameScorecardCanvas
    const cGame = sc.renderGameScorecardCanvas({
      gameId: 'top_transfers',
      gameName: locale === 'pt' ? 'Maiores Transferências' : 'Top Transfers',
      puzzleNumber: '125',
      scoreDisplay: '9/10',
      subtitle: locale === 'pt' ? 'Craque!' : 'Great!',
      points: 1250,
      streak: 7,
      rarestPick: { name: 'Kaka', pct: 3.4 },
      lang: locale,
    });
    const tGame = cGame.texts.join(' | ');
    assert.ok(tGame.includes(expectedFooter[locale]), `${locale} game card missing footer`);
    if (locale === 'pt') {
      assert.ok(tGame.includes('ESCOLHA MAIS RARA'), 'PT game card missing ESCOLHA MAIS RARA');
      assert.ok(tGame.includes('SEQUÊNCIA'), 'PT game card missing SEQUÊNCIA');
      assert.ok(!tGame.includes('RAREST PICK'), 'PT game card leaked EN RAREST PICK');
      assert.ok(!tGame.includes('ELECCIÓN MÁS RARA'), 'PT game card leaked ES');
    }

    // 2. renderDailyScorecardCanvas
    const cDaily = sc.renderDailyScorecardCanvas({
      completedCount: 5,
      totalGames: 12,
      totalPoints: 2450,
      arcadeStreak: 4,
      games: [{ name: 'Top Transfers', scoreDisplay: '8/10', status: 'won' }],
      lang: locale,
    });
    const tDaily = cDaily.texts.join(' | ');
    assert.ok(tDaily.includes(expectedFooter[locale]), `${locale} daily card missing footer`);
    if (locale === 'pt') {
      assert.ok(tDaily.includes('RESUMO DIÁRIO'), `PT daily card missing RESUMO DIÁRIO: ${tDaily}`);
      assert.ok(tDaily.includes('CONCLUÍDOS'), `PT daily card missing CONCLUÍDOS: ${tDaily}`);
      assert.ok(tDaily.includes('SEQUÊNCIA DE 4 DIAS'), `PT daily card missing streak: ${tDaily}`);
      assert.ok(tDaily.includes('RESOLVIDO'), `PT daily card missing RESOLVIDO: ${tDaily}`);
      assert.ok(!tDaily.includes('DAILY SCORECARD'), 'PT daily card leaked EN');
      assert.ok(!tDaily.includes('RESUMEN DIARIO'), 'PT daily card leaked ES');
    }

    // 3. renderPassAndPlayScorecardCanvas
    const cPnp = sc.renderPassAndPlayScorecardCanvas({
      gameName: 'Top Transfers',
      p1Name: 'Neymar',
      p2Name: 'Vini',
      p1ScoreLabel: '9/10',
      p2ScoreLabel: '7/10',
      winner: 1,
      shotClockSeconds: 30,
      lang: locale,
    });
    const tPnp = cPnp.texts.join(' | ');
    assert.ok(tPnp.includes(expectedFooter[locale]), `${locale} PnP card missing footer`);
    if (locale === 'pt') {
      assert.ok(tPnp.includes('2J PASSA E JOGA'), `PT PnP card missing 2J PASSA E JOGA: ${tPnp}`);
      assert.ok(tPnp.includes('Relógio 30s'), `PT PnP card missing Relógio 30s: ${tPnp}`);
      assert.ok(
        tPnp.includes('Duelo Local 2 Jogadores'),
        `PT PnP card missing footer tagline: ${tPnp}`
      );
      assert.ok(!tPnp.includes('PASS & PLAY'), 'PT PnP card leaked EN');
      assert.ok(!tPnp.includes('PASAR Y JUGAR'), 'PT PnP card leaked ES');
    }

    // 4. renderH2HScorecardCanvas
    const cH2h = sc.renderH2HScorecardCanvas({
      gameName: 'Top Transfers',
      verdict: 'win',
      you: { name: 'Vini', score: 9, maxScore: 10, scoreText: '9/10' },
      challenger: { name: 'Rodrygo', score: 7, maxScore: 10, scoreText: '7/10' },
      lang: locale,
    });
    const tH2h = cH2h.texts.join(' | ');
    assert.ok(tH2h.includes(expectedFooter[locale]), `${locale} H2H card missing footer`);
    if (locale === 'pt') {
      assert.ok(
        tH2h.includes('VITÓRIA') || tH2h.includes('VOCÊ VENCEU'),
        `PT H2H card missing PT win banner: ${tH2h}`
      );
      assert.ok(!tH2h.includes('VICTORY'), 'PT H2H card leaked EN');
      assert.ok(!tH2h.includes('YOU WIN'), 'PT H2H card leaked EN YOU WIN');
    }

    // 5. renderOpenChallengeScorecardCanvas
    const cOc = sc.renderOpenChallengeScorecardCanvas({
      gameName: 'Top Transfers',
      challengeCode: 'oc_1234',
      entries: [
        { name: 'Vini', score: 1200, scoreLabel: '10/10' },
        { name: 'Endrick', score: 950, scoreLabel: '8/10' },
      ],
      lang: locale,
    });
    const tOc = cOc.texts.join(' | ');
    assert.ok(tOc.includes(expectedFooter[locale]), `${locale} OC card missing footer`);
    if (locale === 'pt') {
      assert.ok(tOc.includes('DESAFIO ABERTO'), 'PT OC card missing DESAFIO ABERTO');
      assert.ok(!tOc.includes('OPEN CHALLENGE'), 'PT OC card leaked EN');
      assert.ok(!tOc.includes('RETO ABIERTO'), 'PT OC card leaked ES');
    }

    // 6. renderGlobalLeaderboardScorecardCanvas
    const cLb = sc.renderGlobalLeaderboardScorecardCanvas({
      period: 'daily',
      date: '2026-12-28',
      totalPlayers: 1450,
      me: {
        rank: 3,
        totalPoints: 1850,
        gamesCompleted: 7,
        nickname: 'ViniJr',
        percentile: 98,
      },
      entries: [
        { rank: 1, nickname: 'Pele', totalPoints: 2100, gamesCompleted: 12 },
        { rank: 3, nickname: 'ViniJr', totalPoints: 1850, gamesCompleted: 7, isMe: true },
      ],
      lang: locale,
    });
    const tLb = cLb.texts.join(' | ');
    assert.ok(tLb.includes(expectedFooter[locale]), `${locale} LB card missing footer`);
    if (locale === 'pt') {
      assert.ok(tLb.includes('CLASSIFICAÇÃO DIÁRIA'), 'PT LB card missing CLASSIFICAÇÃO DIÁRIA');
      assert.ok(tLb.includes('1.850'), 'PT LB card missing pt-BR 1.850');
      assert.ok(!tLb.includes('DAILY LEADERBOARD'), 'PT LB card leaked EN');
      assert.ok(!tLb.includes('CLASIFICACIÓN DIARIA'), 'PT LB card leaked ES');
    }

    // 7. renderMilestoneCardCanvas
    const cMs = sc.renderMilestoneCardCanvas({
      icon: 'flame',
      title: locale === 'pt' ? 'Sequência de 14 Dias' : '14 Day Streak',
      criteria: locale === 'pt' ? '14 dias seguidos jogando' : '14 consecutive days played',
      unlockedCount: 6,
      totalCount: 18,
      lang: locale,
    });
    const tMs = cMs.texts.join(' | ');
    assert.ok(
      tMs.toLowerCase().includes(expectedFooter[locale]),
      `${locale} milestone card missing footer: ${tMs}`
    );
    if (locale === 'pt') {
      assert.ok(tMs.includes('CONQUISTA'), `PT milestone missing CONQUISTA: ${tMs}`);
      assert.ok(
        tMs.includes('DISTINTIVO DESBLOQUEADO'),
        `PT milestone missing DISTINTIVO DESBLOQUEADO: ${tMs}`
      );
      assert.ok(tMs.includes('GALERIA'), `PT milestone missing GALERIA: ${tMs}`);
      assert.ok(!tMs.includes('BADGE UNLOCKED'), 'PT milestone card leaked EN');
      assert.ok(!tMs.includes('INSIGNIA DESBLOQUEADA'), 'PT milestone card leaked ES');
    }
  }
}

// ---------------------------------------------------------------------------
// 6. share.js Portuguese parity for this_and_that, anyone_but, and linem_up
// ---------------------------------------------------------------------------
function testShareJsPortugueseParity() {
  const sbPt = createDomSandbox('/pt/games/this_and_that.html');
  const tatPt = sbPt.FootyUI.buildShareText({
    gameId: 'this_and_that',
    gameName: 'Isto e Aquilo',
    puzzleNumber: '88',
    score: 5,
    maxScore: 5,
    grid: '🟩🟩🟩🟩🟩',
    lang: 'pt',
  });
  assert.ok(
    tatPt.includes('Interseção de Jogadores') && tatPt.includes('jogadores encontrados'),
    `PT this_and_that missing Portuguese copy: ${tatPt}`
  );
  assert.ok(!tatPt.includes('jugadores'), `PT this_and_that leaked ES jugadores: ${tatPt}`);
  assert.ok(!tatPt.includes('JUGADORES'), `PT this_and_that leaked ES JUGADORES: ${tatPt}`);
  assert.ok(tatPt.includes('playmaker.best/pt'), `PT this_and_that missing /pt URL: ${tatPt}`);

  const abPt = sbPt.FootyUI.buildShareText({
    gameId: 'anyone_but',
    gameName: 'Qualquer Um Menos',
    puzzleNumber: '42',
    score: 6,
    maxScore: 6,
    grid: '🟩🟩🟩🟩🟩🟩',
    lang: 'pt',
  });
  assert.ok(
    abPt.includes('Trivia Inversa de Futebol'),
    `PT anyone_but missing Portuguese tagline: ${abPt}`
  );
  assert.ok(!abPt.includes('Trivia Inversa de Fútbol'), `PT anyone_but leaked ES Fútbol: ${abPt}`);

  const luPt = sbPt.FootyUI.buildShareText({
    gameId: 'linem_up',
    gameName: 'Escale o Time',
    puzzleNumber: '55',
    score: 9,
    maxScore: 11,
    grid: '🟩🟩🟩🟩🟩🟩🟩🟩🟩⬜⬜',
    lang: 'pt',
  });
  assert.ok(
    luPt.includes('titulares acertados'),
    `PT linem_up missing titulares acertados: ${luPt}`
  );
  assert.ok(!luPt.includes('starters'), `PT linem_up leaked EN starters: ${luPt}`);
}

// ---------------------------------------------------------------------------
// 7. share.js fallback game names (EN/ES/PT + unknown locale) & _tKey vars
// ---------------------------------------------------------------------------
async function testShareJsFallbackGameNameAndTKeyVars() {
  const cases = [
    {
      lang: 'en',
      pathname: '/',
      expectedTitle: 'Daily Football Quiz',
      expectedPnpPrefix: '⚽ Playmaker Pass & Play: Daily Football Quiz #42',
    },
    {
      lang: 'es',
      pathname: '/es/',
      expectedTitle: 'Trivia de Fútbol',
      expectedPnpPrefix: '⚽ Playmaker Pasar y Jugar: Trivia de Fútbol #42',
    },
    {
      lang: 'pt',
      pathname: '/pt/',
      expectedTitle: 'Quiz de Futebol',
      expectedPnpPrefix: '⚽ Playmaker Passa e Joga: Quiz de Futebol #42',
    },
  ];

  for (const { lang, pathname, expectedTitle, expectedPnpPrefix } of cases) {
    const sb = createDomSandbox(pathname);

    for (const gameId of [undefined, 'playmaker', 'unknown_unregistered_game']) {
      const soloOpts = {
        puzzleNum: 42,
        score: 5,
        maxScore: 5,
        won: true,
        lives: 3,
        grid: '🟩🟩🟩🟩🟩',
      };
      if (gameId !== undefined) soloOpts.gameId = gameId;

      const soloText = sb.FootyUI.buildShareText(soloOpts);
      const soloFirstLine = soloText.split('\n')[0];
      assert.strictEqual(
        soloFirstLine,
        `⚽ Playmaker: ${expectedTitle} #42`,
        `[${lang}] solo buildShareText fallback mismatch for gameId=${String(gameId)}: ${soloFirstLine}`
      );

      const pnpOpts = {
        ...soloOpts,
        passAndPlay: {
          p1: { name: 'Ana', score: 5, lives: 3, maxLives: 5 },
          p2: { name: 'Leo', score: 3, lives: 2, maxLives: 5 },
        },
      };
      const pnpText = sb.FootyUI.buildShareText(pnpOpts);
      const pnpFirstLine = pnpText.split('\n')[0];
      assert.strictEqual(
        pnpFirstLine,
        expectedPnpPrefix,
        `[${lang}] Pass & Play buildShareText fallback mismatch for gameId=${String(gameId)}: ${pnpFirstLine}`
      );

      let capturedOcGameName = null;
      const ocOpts = {
        puzzleNum: 42,
        lang,
        shareUrl: `https://playmaker.best${pathname}`,
        challenge: { id: 'oc-test-42' },
        loadRenderer: async () => ({
          executeOpenChallengeImageShare: async (payload) => {
            capturedOcGameName = payload.gameName;
            return { method: 'download', downloaded: true };
          },
        }),
      };
      if (gameId !== undefined) ocOpts.gameId = gameId;
      await sb.FootyUI.shareOpenChallengeImage(ocOpts);
      assert.strictEqual(
        capturedOcGameName,
        expectedTitle,
        `[${lang}] shareOpenChallengeImage fallback mismatch for gameId=${String(gameId)}: ${capturedOcGameName}`
      );

      let capturedPreviewGameName = null;
      await sb.FootyUI.renderScorecardPreview({
        ...soloOpts,
        loadRenderer: async () => ({
          createScorecardPreview: async (ctx) => {
            capturedPreviewGameName = ctx.resolveGameName(
              ctx.resolvedGameId,
              ctx.opts.gameName,
              ctx.lang
            );
            return { dataUrl: 'data:image/png;base64,iVBORw0KGgo=' };
          },
        }),
      });
      assert.strictEqual(
        capturedPreviewGameName,
        expectedTitle,
        `[${lang}] renderScorecardPreview fallback mismatch for gameId=${String(gameId)}: ${capturedPreviewGameName}`
      );
    }

    // Explicit gameName override must remain unchanged.
    const explicitText = sb.FootyUI.buildShareText({
      gameId: 'playmaker',
      gameName: 'Custom Quiz Name',
      puzzleNum: 42,
      score: 5,
      maxScore: 5,
      won: true,
    });
    assert.strictEqual(
      explicitText.split('\n')[0],
      '⚽ Playmaker: Custom Quiz Name #42',
      `[${lang}] explicit gameName override broken`
    );
  }

  // Unknown locale in shareOpenChallengeImage must fall back to English default.
  const sbEn = createDomSandbox('/');
  let unknownLocaleGameName = null;
  await sbEn.FootyUI.shareOpenChallengeImage({
    gameId: 'playmaker',
    puzzleNum: 42,
    lang: 'fr',
    shareUrl: 'https://playmaker.best/',
    challenge: { id: 'oc-fr-42' },
    loadRenderer: async () => ({
      executeOpenChallengeImageShare: async (payload) => {
        unknownLocaleGameName = payload.gameName;
        return { method: 'download', downloaded: true };
      },
    }),
  });
  assert.strictEqual(
    unknownLocaleGameName,
    'Daily Football Quiz',
    `Unknown locale should fall back to EN default, got: ${unknownLocaleGameName}`
  );

  // When FootyI18n.tr is unavailable and _tKey falls back to FootyI18n.t,
  // vars must be null (coerced to {}) rather than reg.defaultName string.
  const sbFallbackT = createDomSandbox('/es/');
  const tCalls = [];
  sbFallbackT.FootyI18n = {
    ...sbFallbackT.FootyI18n,
    tr: undefined,
    t(key, vars, lang) {
      tCalls.push({ key, vars, lang });
      if (key === 'game_this_and_that') return 'Esto y Aquello';
      return key;
    },
  };
  const regShareText = sbFallbackT.FootyUI.buildShareText({
    gameId: 'this_and_that',
    puzzleNum: 88,
    score: 5,
    maxScore: 5,
    won: true,
  });
  assert.strictEqual(
    regShareText.split('\n')[0],
    '⚽ Playmaker: Esto y Aquello #88',
    `Registered game failed to resolve via FootyI18n.t fallback: ${regShareText}`
  );
  const nameCall = tCalls.find((c) => c.key === 'game_this_and_that');
  assert.ok(nameCall, 'Expected FootyI18n.t to be called for game_this_and_that');
  assert.strictEqual(
    typeof nameCall.vars,
    'object',
    `Expected object vars passed to FootyI18n.t, got ${typeof nameCall.vars}: ${JSON.stringify(nameCall.vars)}`
  );
  assert.strictEqual(nameCall.lang, 'es', `Expected lang 'es', got ${nameCall.lang}`);

  // If FootyI18n.t returns the key unchanged, _tKey must still fall back to reg.defaultName.
  sbFallbackT.FootyI18n = {
    ...sbFallbackT.FootyI18n,
    tr: undefined,
    t(key) {
      return key;
    },
  };
  const regDefaultFallback = sbFallbackT.FootyUI.buildShareText({
    gameId: 'this_and_that',
    puzzleNum: 88,
    score: 5,
    maxScore: 5,
    won: true,
  });
  assert.strictEqual(
    regDefaultFallback.split('\n')[0],
    '⚽ Playmaker: This & That #88',
    `Expected fallback to reg.defaultName when FootyI18n.t returns key: ${regDefaultFallback}`
  );
}

async function main() {
  testGasThreeLocaleSupport();
  testFootyI18nKeysAndHelpers();
  testPngPreviewSheetParity();
  await testLeaderboardShareParity();
  testScorecardImageParity();
  testShareJsPortugueseParity();
  await testShareJsFallbackGameNameAndTKeyVars();
  console.log(
    '[test_unified_i18n_social_sharing] PASS — EN/ES/PT parity verified across GAS, FootyI18n, modal PNG preview, leaderboard, 7 Canvas scorecards, and share.js'
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

function createFakeStorage(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(k, String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    _store: store,
  };
}

function createFakeElement(tagName, doc) {
  const attrs = new Map();
  const listeners = new Map();
  const el = {
    tagName: String(tagName || 'DIV').toUpperCase(),
    id: '',
    className: '',
    type: '',
    textContent: '',
    innerHTML: '',
    style: {},
    parentNode: null,
    children: [],
    focused: false,
    get firstChild() {
      return this.children[0] || null;
    },
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === 'id') this.id = String(v);
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    appendChild(child) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(child, refNode) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      if (!refNode) {
        this.children.push(child);
        return child;
      }
      const idx = this.children.indexOf(refNode);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    },
    contains(target) {
      if (!target) return false;
      if (target === this) return true;
      return this.children.some((c) => c.contains(target));
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent(type, event = {}) {
      for (const fn of listeners.get(type) || []) fn(event);
      return event;
    },
    focus() {
      this.focused = true;
      if (doc) doc.activeElement = this;
    },
    querySelector(sel) {
      return findFirst(this, sel);
    },
    querySelectorAll(sel) {
      const out = [];
      collectAll(this, sel, out);
      return out;
    },
  };
  return el;
}

function matchesSelector(el, sel) {
  if (!el || !sel) return false;
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) return el.className.split(/\s+/).includes(sel.slice(1));
  const attrMatch = sel.match(/^([a-z0-9_-]+)?\[([^=\]]+)(?:="([^"]*)")?\]$/i);
  if (attrMatch) {
    const [, tag, attrName, attrVal] = attrMatch;
    if (tag && el.tagName !== tag.toUpperCase()) return false;
    if (attrVal !== undefined) return el.getAttribute(attrName) === attrVal;
    return el.hasAttribute(attrName);
  }
  return el.tagName === sel.toUpperCase();
}

function collectAll(root, sel, out) {
  for (const child of root.children || []) {
    if (matchesSelector(child, sel)) out.push(child);
    collectAll(child, sel, out);
  }
}

function findFirst(root, sel) {
  for (const child of root.children || []) {
    if (matchesSelector(child, sel)) return child;
    const nested = findFirst(child, sel);
    if (nested) return nested;
  }
  return null;
}

function createFakeDocument(lang = 'en') {
  const doc = {
    readyState: 'complete',
    activeElement: null,
    createElement(tag) {
      return createFakeElement(tag, doc);
    },
    getElementById(id) {
      return findFirst(doc.documentElement, `#${id}`);
    },
    querySelector(sel) {
      if (sel.includes(' ')) {
        const parts = sel.trim().split(/\s+/);
        let cur = doc.documentElement;
        for (const p of parts) {
          cur = cur ? findFirst(cur, p) : null;
        }
        return cur;
      }
      return findFirst(doc.documentElement, sel);
    },
    querySelectorAll(sel) {
      const out = [];
      collectAll(doc.documentElement, sel, out);
      return out;
    },
    addEventListener() {},
  };
  doc.documentElement = createFakeElement('html', doc);
  doc.documentElement.lang = lang;
  doc.documentElement.dir = 'ltr';
  doc.head = createFakeElement('head', doc);
  doc.body = createFakeElement('body', doc);
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const header = createFakeElement('header', doc);
  const langSwitcher = createFakeElement('div', doc);
  langSwitcher.id = 'lang-switcher';
  header.appendChild(langSwitcher);
  const main = createFakeElement('main', doc);
  const hero = createFakeElement('section', doc);
  hero.id = 'hero';
  main.appendChild(hero);
  doc.body.appendChild(header);
  doc.body.appendChild(main);

  return { doc, header, main, hero, langSwitcher };
}

async function runTests() {
  const coreMod = await import(pathToFileURL(path.join(ROOT, 'src/footy-ui/js/core.js')).href);
  const promptMod = await import(
    pathToFileURL(path.join(ROOT, 'src/footy-ui/js/locale-prompt.js')).href
  );
  const { detectPreferredLocale } = coreMod;
  const { showLocalePrompt, LOCALE_PROMPT_BANNER_ID, LOCALE_PROMPT_DISMISSED_KEY } = promptMod;

  // 1. Unit tests for detectPreferredLocale()
  console.log('▶ Testing detectPreferredLocale()...');
  const emptyStorage = createFakeStorage();

  assert.strictEqual(
    detectPreferredLocale({ languages: ['es-ES', 'en-US'] }, 'en', emptyStorage),
    'es',
    'es-ES first on English page should suggest es'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['es-MX'] }, 'en', emptyStorage),
    'es',
    'es-MX should suggest es'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['pt-BR', 'en-US'] }, 'en', emptyStorage),
    'pt',
    'pt-BR first on English page should suggest pt'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['pt-PT'] }, 'en', emptyStorage),
    'pt',
    'pt-PT should suggest pt'
  );
  assert.strictEqual(
    detectPreferredLocale({ language: 'es-AR' }, 'en', emptyStorage),
    'es',
    'navigator.language fallback should suggest es when navigator.languages is missing'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: [], language: 'pt-BR' }, 'en', emptyStorage),
    'pt',
    'navigator.language fallback should work when navigator.languages is empty'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['en-US', 'es-ES'] }, 'en', emptyStorage),
    null,
    'English listed ahead of Spanish should suppress prompt'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['fr-FR', 'de-DE', 'pt-BR'] }, 'en', emptyStorage),
    'pt',
    'Unsupported languages should be skipped until first supported non-EN locale'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['fr-FR', 'de-DE'] }, 'en', emptyStorage),
    null,
    'Unsupported-only language list should return null'
  );

  // Suppression on non-English pages
  assert.strictEqual(
    detectPreferredLocale({ languages: ['pt-BR'] }, 'es', emptyStorage),
    null,
    'Spanish page should never show locale prompt'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['es-ES'] }, 'pt', emptyStorage),
    null,
    'Portuguese page should never show locale prompt'
  );

  // Suppression when persisted keys exist
  assert.strictEqual(
    detectPreferredLocale(
      { languages: ['es-ES'] },
      'en',
      createFakeStorage({ playmaker_lang: 'en' })
    ),
    null,
    'playmaker_lang in localStorage should suppress prompt'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['es-ES'] }, 'en', createFakeStorage({ footy_lang: 'en' })),
    null,
    'footy_lang in localStorage should suppress prompt'
  );
  assert.strictEqual(
    detectPreferredLocale(
      { languages: ['es-ES'] },
      'en',
      createFakeStorage({ [LOCALE_PROMPT_DISMISSED_KEY]: '1' })
    ),
    null,
    'playmaker_locale_prompt_dismissed in localStorage should suppress prompt'
  );

  // Fail-closed when localStorage throws (private browsing / SecurityError)
  const throwingStorage = {
    getItem() {
      throw new Error('SecurityError');
    },
  };
  assert.strictEqual(
    detectPreferredLocale({ languages: ['es-ES'] }, 'en', throwingStorage),
    null,
    'Throwing localStorage must fail closed returning null'
  );
  assert.strictEqual(
    detectPreferredLocale({ languages: ['es-ES'] }, 'en', null),
    null,
    'Missing storage must fail closed returning null'
  );
  console.log('  ✓ detectPreferredLocale() unit tests passed');

  // 2. Unit tests for showLocalePrompt()
  console.log('▶ Testing showLocalePrompt() rendering, CTA, PT guard, and dismiss...');
  {
    const { doc, main, hero } = createFakeDocument('en');
    const storage = createFakeStorage();
    const setLangCalls = [];
    const fakeI18n = {
      getCounterpartUrl: (lang) => `/${lang}/`,
      setLang: (lang) => setLangCalls.push(lang),
      hasPortugueseCounterpart: () => true,
    };

    const banner = showLocalePrompt('es', { doc, i18n: fakeI18n, storage });
    assert.ok(banner, 'Spanish banner should be rendered');
    assert.strictEqual(banner.id, LOCALE_PROMPT_BANNER_ID);
    assert.strictEqual(banner.getAttribute('role'), 'region');
    assert.strictEqual(banner.getAttribute('lang'), 'es');
    assert.strictEqual(main.children[0], banner, 'Banner should be inserted at top of <main>');
    assert.strictEqual(
      main.children[1],
      hero,
      'Existing <main> content should remain after banner'
    );

    const cta = banner.querySelector('.fa-locale-prompt-cta');
    assert.ok(cta, 'CTA anchor should exist');
    assert.strictEqual(cta.getAttribute('href'), '/es/');
    assert.strictEqual(cta.getAttribute('data-target-lang'), 'es');
    assert.strictEqual(cta.textContent, 'Cambiar a Español');

    // Idempotency
    const duplicate = showLocalePrompt('es', { doc, i18n: fakeI18n, storage });
    assert.strictEqual(duplicate, null, 'Calling showLocalePrompt twice must not insert duplicate');
    assert.strictEqual(doc.querySelectorAll('.fa-locale-prompt').length, 1);

    // CTA click persists lang via FootyI18n.setLang
    const prevDoc = globalThis.document;
    globalThis.document = doc;
    try {
      const clickEv = {};
      cta.dispatchEvent('click', clickEv);
      assert.deepStrictEqual(setLangCalls, ['es'], 'CTA click must call FootyI18n.setLang("es")');
      assert.strictEqual(clickEv.__faLangSwitchTracked, true, 'CTA click must mark tracking flag');
    } finally {
      globalThis.document = prevDoc;
    }

    // Dismiss button removes banner, persists flag, and moves focus safely
    const dismissBtn = banner.querySelector('.fa-locale-prompt-dismiss');
    assert.ok(dismissBtn, 'Dismiss button should exist');
    dismissBtn.focus();
    assert.strictEqual(doc.activeElement, dismissBtn);
    dismissBtn.dispatchEvent('click', {});
    assert.strictEqual(
      doc.getElementById(LOCALE_PROMPT_BANNER_ID),
      null,
      'Banner must be removed from DOM on dismiss'
    );
    assert.strictEqual(
      storage.getItem(LOCALE_PROMPT_DISMISSED_KEY),
      '1',
      'Dismiss must persist playmaker_locale_prompt_dismissed = "1"'
    );
    assert.strictEqual(
      doc.activeElement,
      main,
      'Focus must move cleanly to <main> when dismiss button had focus'
    );
  }

  // Portuguese banner + hasPortugueseCounterpart() guard
  {
    const { doc } = createFakeDocument('en');
    const storage = createFakeStorage();
    const suppressed = showLocalePrompt('pt', {
      doc,
      storage,
      i18n: {
        getCounterpartUrl: () => '/pt/',
        hasPortugueseCounterpart: () => false,
      },
    });
    assert.strictEqual(
      suppressed,
      null,
      'Portuguese banner must be suppressed when hasPortugueseCounterpart() returns false'
    );

    const ptBanner = showLocalePrompt('pt', {
      doc,
      storage,
      i18n: {
        getCounterpartUrl: () => '/pt/',
        hasPortugueseCounterpart: () => true,
      },
    });
    assert.ok(ptBanner, 'Portuguese banner should render when counterpart exists');
    assert.strictEqual(ptBanner.getAttribute('lang'), 'pt-BR');
    assert.strictEqual(
      ptBanner.querySelector('.fa-locale-prompt-cta').textContent,
      'Mudar para Português'
    );
  }
  console.log('  ✓ showLocalePrompt() unit tests passed');

  // 3. Cross-locale leakage & lazy chunk verification on built bundles
  console.log('▶ Verifying built bundle isolation & lazy chunking...');
  const enI18nMin = fs.readFileSync(path.join(ROOT, 'games/footy-i18n.en.min.js'), 'utf8');
  assert.ok(
    !enI18nMin.includes('Prefieres jugar') && !enI18nMin.includes('Prefere jogar'),
    'games/footy-i18n.en.min.js must not contain Spanish or Portuguese prompt copy'
  );

  const chunksDir = path.join(ROOT, 'games/chunks');
  const localeChunks = fs
    .readdirSync(chunksDir)
    .filter((f) => /^locale-prompt-[A-Z0-9]+\.js$/.test(f));
  assert.strictEqual(
    localeChunks.length,
    1,
    `Expected exactly 1 lazy locale-prompt chunk in games/chunks/, found ${localeChunks.length}`
  );
  const shellMin = fs.readFileSync(path.join(ROOT, 'games/footy-shell.min.js'), 'utf8');
  const uiMin = fs.readFileSync(path.join(ROOT, 'games/footy-ui.min.js'), 'utf8');
  assert.ok(
    !shellMin.includes(`from"./chunks/${localeChunks[0]}"`) &&
      !uiMin.includes(`from"./chunks/${localeChunks[0]}"`),
    'locale-prompt chunk must NOT be statically imported by footy-shell.min.js or footy-ui.min.js'
  );
  console.log(`  ✓ Built bundle isolation verified (${localeChunks[0]})`);

  // 4. End-to-end integration test via games/footy-shell.js (IIFE compat) + analytics tracking
  console.log('▶ Testing games/footy-shell.js initLanguageSwitcher() integration...');
  {
    const { doc } = createFakeDocument('en');
    const feedbackStub = createFakeElement('div', doc);
    feedbackStub.id = 'fa-feedback-modal';
    doc.body.appendChild(feedbackStub);
    const storage = createFakeStorage();
    const sessionStorage = createFakeStorage();
    const trackedPayloads = [];
    const setLangCalls = [];

    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      URL,
      URLSearchParams,
      CustomEvent: class CustomEvent {
        constructor(type, init) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
      document: doc,
      localStorage: storage,
      sessionStorage,
      navigator: {
        languages: ['es-ES', 'en-US'],
        language: 'es-ES',
        onLine: true,
        sendBeacon(url, body) {
          trackedPayloads.push(JSON.parse(body));
          return true;
        },
      },
      FootyI18n: {
        SUPPORTED_LOCALES: ['en', 'es', 'pt'],
        getLang: () => 'en',
        getLocaleMeta: () => ({ dir: 'ltr', prefix: '' }),
        getCounterpartUrl: (c) => (c === 'en' ? '/' : `/${c}/`),
        setLang: (c) => setLangCalls.push(c),
        hasPortugueseCounterpart: () => true,
        renderLanguageSwitcher: () =>
          '<div><a href="/" onclick="FootyI18n.setLang(\'en\')">EN</a><a href="/es/" onclick="FootyI18n.setLang(\'es\')">ES</a></div>',
      },
      location: {
        hostname: 'playmaker.best',
        origin: 'https://playmaker.best',
        pathname: '/',
        search: '',
        hash: '',
        href: 'https://playmaker.best/',
        replace() {},
      },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      matchMedia: () => ({ matches: false }),
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    const shellCode = fs.readFileSync(path.join(ROOT, 'games/footy-shell.js'), 'utf8');
    vm.runInNewContext(shellCode, sandbox);

    const banner = doc.getElementById(LOCALE_PROMPT_BANNER_ID);
    assert.ok(banner, 'footy-shell.js boot must render locale prompt banner for es-ES visitor');
    assert.strictEqual(banner.getAttribute('lang'), 'es');

    // Click CTA and flush analytics batch to verify entry_source === 'locale_prompt_banner'
    sandbox.FootyConsent.setConsent('granted');
    const cta = banner.querySelector('.fa-locale-prompt-cta');
    cta.dispatchEvent('click', {});
    sandbox.FootyUI.flushAnalyticsBatch({ useBeacon: true });
    assert.deepStrictEqual(setLangCalls, ['es']);
    const langEvent = trackedPayloads
      .flatMap((b) => b.events || [])
      .find((e) => e.eventName === 'language_switch_click');
    assert.ok(langEvent, 'language_switch_click event must be tracked');
    assert.strictEqual(langEvent.source_locale, 'en');
    assert.strictEqual(langEvent.target_locale, 'es');
    assert.strictEqual(langEvent.entry_source, 'locale_prompt_banner');

    // Dismiss and verify subsequent initLanguageSwitcher() does not re-show banner
    banner.querySelector('.fa-locale-prompt-dismiss').dispatchEvent('click', {});
    assert.strictEqual(doc.getElementById(LOCALE_PROMPT_BANNER_ID), null);
    assert.strictEqual(storage.getItem(LOCALE_PROMPT_DISMISSED_KEY), '1');
    sandbox.FootyUI.initLanguageSwitcher();
    assert.strictEqual(
      doc.getElementById(LOCALE_PROMPT_BANNER_ID),
      null,
      'Banner must stay suppressed after dismissal'
    );
  }
  console.log('  ✓ games/footy-shell.js integration test passed');
  console.log('\n✅ ALL LOCALE PROMPT TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Locale prompt tests failed:', err);
  process.exit(1);
});

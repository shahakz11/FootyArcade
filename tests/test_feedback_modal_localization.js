const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Feedback Modal Localization & Skipped Submission Notice ===');

function createHarness(options = {}) {
  const {
    lang = 'en',
    hostname = 'localhost',
    pathname = lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
    search = '',
    withI18n = true,
    useShellI18n = false,
    fetchImpl = null,
  } = options;

  const mockById = new Map();
  let activeElement = null;

  function createMockElement(id, tagName = 'div') {
    const classes = new Set();
    const attrs = new Map();
    const children = [];
    const listeners = {};
    let text = '';
    let html = '';

    const el = {
      id: id || '',
      tagName: tagName.toUpperCase(),
      children,
      get firstElementChild() {
        return children[0] || null;
      },
      parentNode: null,
      style: {},
      value: '',
      disabled: false,
      inert: false,
      isConnected: true,
      classList: {
        add: (...cls) => cls.forEach((c) => classes.add(c)),
        remove: (...cls) => cls.forEach((c) => classes.delete(c)),
        toggle: (c, force) => {
          const shouldAdd = force === undefined ? !classes.has(c) : Boolean(force);
          if (shouldAdd) classes.add(c);
          else classes.delete(c);
          return shouldAdd;
        },
        contains: (c) => classes.has(c),
      },
      get className() {
        return Array.from(classes).join(' ');
      },
      set className(str) {
        classes.clear();
        (str || '')
          .split(/\s+/)
          .filter(Boolean)
          .forEach((c) => classes.add(c));
      },
      get textContent() {
        return text;
      },
      set textContent(val) {
        text = String(val);
      },
      get innerHTML() {
        return html;
      },
      set innerHTML(val) {
        html = String(val);
        children.length = 0;
        const tagRe =
          /<(h[1-6]|button|select|textarea|input|label|div|form|span|p|a|option)\b([^>]*)>/gi;
        let m;
        while ((m = tagRe.exec(html)) !== null) {
          const tName = m[1];
          const attrStr = m[2];
          const idMatch = attrStr.match(/\bid="([^"]+)"/);
          const child = createMockElement(idMatch ? idMatch[1] : '', tName);
          const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
          let am;
          while ((am = attrRe.exec(attrStr)) !== null) {
            if (am[1] === 'class') child.className = am[2];
            else if (am[1] === 'id') child.id = am[2];
            else if (am[1] === 'value') child.value = am[2];
            else child.setAttribute(am[1], am[2]);
          }
          const boolAttrRe = /(?:^|\s)(novalidate|required)(?=\s|$)/gi;
          let bm;
          while ((bm = boolAttrRe.exec(attrStr)) !== null) {
            child.setAttribute(bm[1].toLowerCase(), '');
          }
          // Extract inner text for leaf elements like <a>, <span>, <option>, <p>
          const closeTag = `</${tName}>`;
          const afterOpen = html.indexOf('>', m.index) + 1;
          const closeIdx = html.toLowerCase().indexOf(closeTag.toLowerCase(), afterOpen);
          if (closeIdx !== -1) {
            child.textContent = html.slice(afterOpen, closeIdx).replace(/<[^>]+>/g, '');
          }
          child.parentNode = el;
          children.push(child);
          if (child.id) mockById.set(child.id, child);
        }
      },
      focus: () => {
        activeElement = el;
      },
      remove: () => {
        el.isConnected = false;
        if (el.parentNode) {
          const idx = el.parentNode.children.indexOf(el);
          if (idx !== -1) el.parentNode.children.splice(idx, 1);
          el.parentNode = null;
        }
        if (el.id && mockById.get(el.id) === el) mockById.delete(el.id);
      },
      appendChild: (child) => {
        child.parentNode = el;
        child.isConnected = true;
        children.push(child);
        if (child.id) mockById.set(child.id, child);
        return child;
      },
      insertBefore: (child, ref) => {
        child.parentNode = el;
        child.isConnected = true;
        const idx = ref ? children.indexOf(ref) : -1;
        if (idx >= 0) children.splice(idx, 0, child);
        else children.push(child);
        if (child.id) mockById.set(child.id, child);
        return child;
      },
      contains: (target) => {
        if (target === el) return true;
        return children.some((c) => c.contains && c.contains(target));
      },
      get options() {
        return children.filter((c) => c.tagName === 'OPTION');
      },
      get selectedIndex() {
        const opts = el.options;
        const idx = opts.findIndex((o) => o.value === el.value);
        return idx >= 0 ? idx : opts.length > 0 ? 0 : -1;
      },
      closest: () => null,
      getAttribute: (name) => (attrs.has(name) ? attrs.get(name) : null),
      setAttribute: (name, value) => {
        attrs.set(name, String(value));
        if (name === 'id') {
          el.id = String(value);
          mockById.set(el.id, el);
        }
      },
      removeAttribute: (name) => attrs.delete(name),
      hasAttribute: (name) => attrs.has(name),
      querySelector: (sel) => {
        const all = el.querySelectorAll(sel);
        return all.length > 0 ? all[0] : null;
      },
      querySelectorAll: (sel) => {
        const results = [];
        const parts = sel.split(',').map((s) => s.trim());
        function matches(node) {
          return parts.some((p) => {
            if (p.startsWith('#')) return node.id === p.slice(1);
            if (p.startsWith('.')) return node.classList.contains(p.slice(1));
            return node.tagName === p.toUpperCase();
          });
        }
        function walk(node) {
          for (const child of node.children) {
            if (matches(child)) results.push(child);
            walk(child);
          }
        }
        walk(el);
        return results;
      },
      addEventListener: (evt, handler) => {
        if (!listeners[evt]) listeners[evt] = [];
        listeners[evt].push(handler);
      },
      removeEventListener: (evt, handler) => {
        if (!listeners[evt]) return;
        listeners[evt] = listeners[evt].filter((h) => h !== handler);
      },
      _dispatch: (evt, eventObj = {}) => {
        eventObj.target = eventObj.target || el;
        eventObj.preventDefault = eventObj.preventDefault || (() => {});
        (listeners[evt] || []).forEach((h) => h(eventObj));
      },
    };
    if (el.id) mockById.set(el.id, el);
    return el;
  }

  const body = createMockElement('body', 'body');
  const win = {
    addEventListener: () => {},
    removeEventListener: () => {},
    matchMedia: () => ({ matches: false }),
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {} },
    location: {
      hostname,
      search,
      hash: '',
      pathname,
      href: `https://${hostname}${pathname}${search}`,
      replace: () => {},
    },
  };

  const doc = {
    readyState: 'complete',
    documentElement: { lang },
    body,
    get activeElement() {
      return activeElement;
    },
    set activeElement(v) {
      activeElement = v;
    },
    getElementById: (id) => mockById.get(id) || null,
    createElement: (tag) => createMockElement('', tag),
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
  };

  global.window = win;
  global.document = doc;
  global.navigator = { userAgent: 'Mozilla/5.0' };
  global.location = win.location;
  global.localStorage = win.localStorage;
  global.sessionStorage = win.sessionStorage;
  global.fetch =
    fetchImpl ||
    (() =>
      Promise.resolve({
        ok: true,
        text: () => Promise.resolve('{"status":"success"}'),
        json: () => Promise.resolve({ status: 'success' }),
      }));

  const toastContainer = createMockElement('fa-toast-container', 'div');
  body.appendChild(toastContainer);

  delete global.FootyI18n;
  if (withI18n) {
    if (useShellI18n) {
      const shellI18n = fs.readFileSync(
        path.join(__dirname, `../games/footy-i18n-shell.${lang}.min.js`),
        'utf8'
      );
      eval(shellI18n);
      const modalI18n = fs.readFileSync(
        path.join(__dirname, `../games/footy-i18n-modals.${lang}.min.js`),
        'utf8'
      );
      eval(modalI18n);
    } else {
      const i18nCode = fs.readFileSync(path.join(__dirname, '../games/footy-i18n.js'), 'utf8');
      eval(i18nCode);
    }
    global.FootyI18n = win.FootyI18n;
  }

  const uiCode = fs.readFileSync(path.join(__dirname, '../games/footy-ui.js'), 'utf8');
  eval(uiCode);

  return { win, doc, FootyUI: win.FootyUI };
}

async function runTests() {
  // 1. English feedback modal links with FootyI18n
  {
    const { doc, FootyUI } = createHarness({ lang: 'en', withI18n: true });
    FootyUI.openFeedback({ gameId: 'top_transfers', puzzleNum: 42, guess: 'Messi' });

    const reportLink = doc.getElementById('fa-feedback-report-bug-link');
    const contactLink = doc.getElementById('fa-feedback-contact-link');
    const modal = doc.getElementById('fa-feedback-modal');
    const secondary = modal.querySelector('.fa-feedback-secondary-links');

    assert.strictEqual(reportLink.textContent, 'Report a Bug');
    assert.strictEqual(contactLink.textContent, 'Contact Us');
    assert.strictEqual(
      reportLink.getAttribute('href'),
      '/report-bug?game=top_transfers&puzzle=42&guess=Messi'
    );
    assert.strictEqual(contactLink.getAttribute('href'), '/contact');
    assert.ok(
      !secondary.textContent.includes('Full form:'),
      'Should omit redundant Full form prefix'
    );
    assert.ok(!secondary.textContent.includes('Contact:'), 'Should omit redundant Contact prefix');
    assert.ok(
      !secondary.textContent.includes('/report-bug'),
      'Should not render raw report-bug route'
    );
    assert.ok(!secondary.textContent.includes('/contact'), 'Should not render raw contact route');
    console.log('✓ 1. English feedback modal renders plain-language links and preserves hrefs');
  }

  // 2. Spanish feedback modal links with FootyI18n
  {
    const { doc, FootyUI } = createHarness({ lang: 'es', withI18n: true });
    FootyUI.openFeedback({ gameId: 'top_transfers', puzzleNum: 7 });

    const reportLink = doc.getElementById('fa-feedback-report-bug-link');
    const contactLink = doc.getElementById('fa-feedback-contact-link');
    const modal = doc.getElementById('fa-feedback-modal');
    const secondary = modal.querySelector('.fa-feedback-secondary-links');

    assert.strictEqual(reportLink.textContent, 'Reportar un error');
    assert.strictEqual(contactLink.textContent, 'Contacto');
    assert.strictEqual(
      reportLink.getAttribute('href'),
      '/es/report-bug?game=top_transfers&puzzle=7'
    );
    assert.strictEqual(contactLink.getAttribute('href'), '/es/contact');
    assert.ok(
      !secondary.textContent.includes('Formulario:'),
      'Should omit redundant Formulario prefix'
    );
    assert.ok(
      !secondary.textContent.includes('Contacto:'),
      'Should omit redundant Contacto prefix'
    );
    assert.ok(
      !secondary.textContent.includes('/es/report-bug'),
      'Should not render raw ES report-bug route'
    );
    assert.ok(
      !secondary.textContent.includes('/es/contact'),
      'Should not render raw ES contact route'
    );
    console.log('✓ 2. Spanish feedback modal renders plain-language links and preserves hrefs');
  }

  // 3. Preview-mode inline notice on non-production host (EN & ES)
  for (const lang of ['en', 'es']) {
    const { doc, FootyUI } = createHarness({
      lang,
      hostname: 'localhost',
      withI18n: true,
    });
    FootyUI.openFeedback();

    const form = doc.getElementById('fa-feedback-form');
    const messageEl = doc.getElementById('fa-feedback-message');
    const errorBox = doc.getElementById('fa-feedback-error');
    const errorMsgEl = doc.getElementById('fa-feedback-error-msg');
    const retryBtn = doc.getElementById('fa-feedback-retry');
    const modal = doc.getElementById('fa-feedback-modal');

    messageEl.value = 'Test message';
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));

    const expectedNotice =
      lang === 'es'
        ? 'Modo vista previa: los reportes solo se envían desde playmaker.best.'
        : 'Preview mode: reports are only sent to the live sheet from playmaker.best.';

    assert.ok(!errorBox.classList.contains('hidden'), `${lang}: inline notice should be visible`);
    assert.ok(
      errorBox.classList.contains('fa-feedback-error--info'),
      `${lang}: inline notice should use info variant`
    );
    assert.strictEqual(errorBox.getAttribute('role'), 'status');
    assert.strictEqual(errorMsgEl.textContent, expectedNotice);
    assert.ok(retryBtn.classList.contains('hidden'), `${lang}: retry button should be hidden`);
    assert.ok(!modal.classList.contains('hidden'), `${lang}: modal should remain open`);
    assert.strictEqual(messageEl.value, 'Test message', `${lang}: message should be preserved`);

    // Reopening modal clears notice and restores default state
    FootyUI.openFeedback();
    assert.ok(errorBox.classList.contains('hidden'), `${lang}: notice should clear on reopen`);
    assert.ok(
      !errorBox.classList.contains('fa-feedback-error--info'),
      `${lang}: info class should be cleared on reopen`
    );
    assert.strictEqual(errorBox.getAttribute('role'), 'alert');
    assert.ok(!retryBtn.classList.contains('hidden'), `${lang}: retry button should be restored`);
  }
  console.log(
    '✓ 3. Preview-mode inline notice displays on non-production hosts and clears on reopen'
  );

  // 4. Template path on production host still shows inline notice without toast
  {
    const { win, doc, FootyUI } = createHarness({
      lang: 'en',
      hostname: 'playmaker.best',
      pathname: '/games/top_transfers.html',
      withI18n: true,
    });
    FootyUI.openFeedback();
    win.location.pathname = '/templates/top_transfers_template.html';

    const form = doc.getElementById('fa-feedback-form');
    const messageEl = doc.getElementById('fa-feedback-message');
    const errorBox = doc.getElementById('fa-feedback-error');
    const errorMsgEl = doc.getElementById('fa-feedback-error-msg');
    const retryBtn = doc.getElementById('fa-feedback-retry');

    messageEl.value = 'Template test message';
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));

    assert.ok(!errorBox.classList.contains('hidden'), 'Template path should show inline notice');
    assert.ok(errorBox.classList.contains('fa-feedback-error--info'));
    assert.strictEqual(
      errorMsgEl.textContent,
      'Preview mode: reports are only sent to the live sheet from playmaker.best.'
    );
    assert.ok(retryBtn.classList.contains('hidden'));
    console.log('✓ 4. Template path skipped submission shows inline notice');
  }

  // 5. Fallback strings when FootyI18n is unavailable (EN & ES)
  for (const lang of ['en', 'es']) {
    const { doc, FootyUI } = createHarness({
      lang,
      hostname: 'localhost',
      withI18n: false,
    });
    FootyUI.openFeedback();

    const reportLink = doc.getElementById('fa-feedback-report-bug-link');
    const contactLink = doc.getElementById('fa-feedback-contact-link');
    assert.strictEqual(
      reportLink.textContent,
      lang === 'es' ? 'Reportar un error' : 'Report a Bug'
    );
    assert.strictEqual(contactLink.textContent, lang === 'es' ? 'Contacto' : 'Contact Us');

    const form = doc.getElementById('fa-feedback-form');
    const messageEl = doc.getElementById('fa-feedback-message');
    const errorMsgEl = doc.getElementById('fa-feedback-error-msg');
    messageEl.value = 'Fallback test message';
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));

    assert.strictEqual(
      errorMsgEl.textContent,
      lang === 'es'
        ? 'Modo vista previa: los reportes solo se envían desde playmaker.best.'
        : 'Preview mode: reports are only sent to the live sheet from playmaker.best.'
    );
  }
  console.log('✓ 5. Fallback strings work cleanly when FootyI18n is unavailable');

  // 6. Real submission failure shows error styling and retry button
  {
    const { doc, FootyUI } = createHarness({
      lang: 'en',
      hostname: 'playmaker.best',
      pathname: '/games/top_transfers.html',
      withI18n: true,
      fetchImpl: () => Promise.reject(new Error('Network down')),
    });
    FootyUI.openFeedback();

    const form = doc.getElementById('fa-feedback-form');
    const messageEl = doc.getElementById('fa-feedback-message');
    const errorBox = doc.getElementById('fa-feedback-error');
    const retryBtn = doc.getElementById('fa-feedback-retry');

    messageEl.value = 'Network failure test message';
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));

    assert.ok(!errorBox.classList.contains('hidden'));
    assert.ok(!errorBox.classList.contains('fa-feedback-error--info'));
    assert.strictEqual(errorBox.getAttribute('role'), 'alert');
    assert.ok(!retryBtn.classList.contains('hidden'));
    console.log('✓ 6. Real network failure still renders error state with retry button');
  }

  // 7. initReportBugForm treats res?.simulated identically to res?.skipped
  {
    const { win, doc, FootyUI } = createHarness({
      lang: 'en',
      hostname: 'playmaker.best',
      pathname: '/report-bug.html',
      withI18n: true,
    });
    const gtagEvents = [];
    win.gtag = (...args) => gtagEvents.push(args);
    win.localStorage = {
      getItem: (k) => (k === 'playmaker_cookie_consent' ? 'granted' : null),
      setItem: () => {},
      removeItem: () => {},
    };
    global.localStorage = win.localStorage;

    const form = doc.createElement('form');
    form.setAttribute('id', 'report-bug-form');
    const gameEl = doc.createElement('select');
    gameEl.setAttribute('id', 'rb-game');
    gameEl.value = 'top_transfers';
    const puzzleEl = doc.createElement('input');
    puzzleEl.setAttribute('id', 'rb-puzzle');
    puzzleEl.value = '42';
    const categoryEl = doc.createElement('select');
    categoryEl.setAttribute('id', 'rb-category');
    categoryEl.value = 'Bug Report';
    const guessEl = doc.createElement('input');
    guessEl.setAttribute('id', 'rb-guess');
    guessEl.value = 'Messi';
    const messageEl = doc.createElement('textarea');
    messageEl.setAttribute('id', 'rb-message');
    messageEl.value = 'Simulated bug report details';
    const emailEl = doc.createElement('input');
    emailEl.setAttribute('id', 'rb-email');
    const pillEl = doc.createElement('div');
    pillEl.setAttribute('id', 'rb-context-pill');
    const statusEl = doc.createElement('div');
    statusEl.setAttribute('id', 'rb-status');
    const submitBtn = doc.createElement('button');
    submitBtn.setAttribute('id', 'rb-submit');
    [
      gameEl,
      puzzleEl,
      categoryEl,
      guessEl,
      messageEl,
      emailEl,
      pillEl,
      statusEl,
      submitBtn,
    ].forEach((child) => form.appendChild(child));
    doc.body.appendChild(form);

    FootyUI.submitFeedbackPayload = () => Promise.resolve({ simulated: true });
    FootyUI.initReportBugForm();

    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));

    assert.strictEqual(
      statusEl.textContent,
      'Preview mode: reports are only sent to the live sheet from playmaker.best.',
      'Simulated bug report should display previewNotice'
    );
    assert.ok(
      statusEl.classList.contains('fa-support-status--ok'),
      'Simulated bug report status should use semantic ok class'
    );
    assert.ok(
      !statusEl.className.includes('text-red-300'),
      'Report bug status must not use hardcoded text-red-300'
    );
    const feedbackEvents = gtagEvents.filter(
      (args) => args[0] === 'event' && args[1] === 'feedback_submit'
    );
    assert.strictEqual(
      feedbackEvents.length,
      0,
      'Simulated bug report must suppress trackEvent("feedback_submit")'
    );
    assert.strictEqual(
      messageEl.value,
      'Simulated bug report details',
      'Simulated bug report must preserve message field'
    );
    assert.strictEqual(guessEl.value, 'Messi', 'Simulated bug report must preserve guess field');

    // Network failure applies semantic error banner class and preserves typed message
    FootyUI.submitFeedbackPayload = () => Promise.reject(new Error('Network down'));
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));
    assert.ok(
      statusEl.classList.contains('fa-support-status--error'),
      'Failed bug report status should use semantic error class'
    );
    assert.ok(
      !statusEl.classList.contains('fa-support-status--ok'),
      'Failed bug report status should not keep ok class'
    );
    assert.ok(
      !statusEl.className.includes('text-red-300'),
      'Failed bug report status must not use hardcoded text-red-300'
    );
    assert.strictEqual(
      messageEl.value,
      'Simulated bug report details',
      'Failed bug report must preserve message field'
    );
    console.log(
      '✓ 7. initReportBugForm uses semantic status classes, suppresses feedback_submit for simulated responses, and preserves fields on error'
    );
  }

  // 8. initContactForm sets/clears aria-invalid & aria-describedby and uses semantic status classes
  {
    const { doc, FootyUI } = createHarness({
      lang: 'en',
      hostname: 'playmaker.best',
      pathname: '/contact.html',
      withI18n: true,
    });

    const form = doc.createElement('form');
    form.setAttribute('id', 'contact-form');
    form.dataset = {};
    const categoryEl = doc.createElement('select');
    categoryEl.setAttribute('id', 'contact-category');
    categoryEl.value = 'General Contact';
    const emailEl = doc.createElement('input');
    emailEl.setAttribute('id', 'contact-email');
    const messageEl = doc.createElement('textarea');
    messageEl.setAttribute('id', 'contact-message');
    messageEl.value = '   ';
    const statusEl = doc.createElement('div');
    statusEl.setAttribute('id', 'contact-status');
    statusEl.classList.add('hidden');
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    const submitBtn = doc.createElement('button');
    submitBtn.setAttribute('id', 'contact-submit');
    submitBtn.textContent = 'Send Message';
    [categoryEl, emailEl, messageEl, statusEl, submitBtn].forEach((child) =>
      form.appendChild(child)
    );
    doc.body.appendChild(form);

    const submittedPayloads = [];
    FootyUI.submitFeedbackPayload = (payload) => {
      submittedPayloads.push(payload);
      return Promise.resolve({ ok: true });
    };
    FootyUI.initContactForm();

    // Empty and whitespace submissions block submit, set ARIA invalid, focus, and show error
    for (const invalidVal of ['', '   ']) {
      messageEl.value = invalidVal;
      form._dispatch('submit');
      await new Promise((r) => setTimeout(r, 10));
      assert.strictEqual(
        submittedPayloads.length,
        0,
        `Contact form must block submitFeedbackPayload for ${JSON.stringify(invalidVal)}`
      );
      assert.strictEqual(
        messageEl.getAttribute('aria-invalid'),
        'true',
        'Empty contact submit must set aria-invalid="true" on #contact-message'
      );
      assert.strictEqual(
        messageEl.getAttribute('aria-describedby'),
        'contact-status',
        'Empty contact submit must set aria-describedby="contact-status" on #contact-message'
      );
      assert.strictEqual(
        doc.activeElement,
        messageEl,
        'Empty contact submit must focus #contact-message'
      );
    }
    assert.ok(
      !statusEl.classList.contains('hidden'),
      'Empty contact submit must reveal #contact-status'
    );
    assert.ok(
      statusEl.classList.contains('fa-support-status--error'),
      'Empty contact submit must apply .fa-support-status--error'
    );
    assert.ok(
      !statusEl.className.includes('text-red-400'),
      'Contact error banner must not use hardcoded text-red-400'
    );
    assert.strictEqual(statusEl.getAttribute('role'), 'status');
    assert.strictEqual(statusEl.getAttribute('aria-live'), 'polite');

    // Typing whitespace keeps invalid state; typing non-empty text clears ARIA attributes
    messageEl.value = '   ';
    messageEl._dispatch('input');
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), 'true');

    messageEl.value = '  Hello Playmaker  ';
    emailEl.value = '  player@example.com  ';
    messageEl._dispatch('input');
    assert.strictEqual(
      messageEl.getAttribute('aria-invalid'),
      null,
      'Typing non-empty text must remove aria-invalid'
    );
    assert.strictEqual(
      messageEl.getAttribute('aria-describedby'),
      null,
      'Typing non-empty text must remove aria-describedby'
    );

    // Valid submission trims message & email, clears ARIA attributes, and applies semantic ok class
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(submittedPayloads.length, 1);
    assert.strictEqual(submittedPayloads[0].message, 'Hello Playmaker');
    assert.strictEqual(submittedPayloads[0].email, 'player@example.com');
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), null);
    assert.strictEqual(messageEl.getAttribute('aria-describedby'), null);
    assert.ok(
      statusEl.classList.contains('fa-support-status--ok'),
      'Successful contact submit must apply .fa-support-status--ok'
    );
    assert.ok(!statusEl.classList.contains('fa-support-status--error'));

    // Empty submit again followed by form reset clears ARIA attributes and hides status
    messageEl.value = '';
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), 'true');
    assert.strictEqual(messageEl.getAttribute('aria-describedby'), 'contact-status');

    form._dispatch('reset');
    assert.strictEqual(
      messageEl.getAttribute('aria-invalid'),
      null,
      'Form reset must remove aria-invalid'
    );
    assert.strictEqual(
      messageEl.getAttribute('aria-describedby'),
      null,
      'Form reset must remove aria-describedby'
    );
    assert.ok(statusEl.classList.contains('hidden'), 'Form reset must hide #contact-status');
    console.log(
      '✓ 8. initContactForm synchronizes aria-invalid/aria-describedby and semantic status banner classes'
    );
  }

  // 9. initReportBugForm shared validation (EN & ES): blank/whitespace, input recovery, trim, reset
  for (const lang of ['en', 'es']) {
    const { doc, FootyUI } = createHarness({
      lang,
      hostname: 'playmaker.best',
      pathname: lang === 'es' ? '/es/report-bug.html' : '/report-bug.html',
      withI18n: true,
    });

    const form = doc.createElement('form');
    form.setAttribute('id', 'report-bug-form');
    form.dataset = {};
    const gameEl = doc.createElement('select');
    gameEl.setAttribute('id', 'rb-game');
    gameEl.value = 'club_connect';
    const puzzleEl = doc.createElement('input');
    puzzleEl.setAttribute('id', 'rb-puzzle');
    puzzleEl.value = '12';
    const categoryEl = doc.createElement('select');
    categoryEl.setAttribute('id', 'rb-category');
    categoryEl.value = 'Bug Report';
    const guessEl = doc.createElement('input');
    guessEl.setAttribute('id', 'rb-guess');
    const messageEl = doc.createElement('textarea');
    messageEl.setAttribute('id', 'rb-message');
    const emailEl = doc.createElement('input');
    emailEl.setAttribute('id', 'rb-email');
    const pillEl = doc.createElement('div');
    pillEl.setAttribute('id', 'rb-context-pill');
    const statusEl = doc.createElement('div');
    statusEl.setAttribute('id', 'rb-status');
    statusEl.classList.add('hidden');
    const submitBtn = doc.createElement('button');
    submitBtn.setAttribute('id', 'rb-submit');
    [
      gameEl,
      puzzleEl,
      categoryEl,
      guessEl,
      messageEl,
      emailEl,
      pillEl,
      statusEl,
      submitBtn,
    ].forEach((child) => form.appendChild(child));
    doc.body.appendChild(form);

    const submittedPayloads = [];
    FootyUI.submitFeedbackPayload = (payload) => {
      submittedPayloads.push(payload);
      return Promise.resolve({ ok: true });
    };
    FootyUI.initReportBugForm();

    const expectedEmpty =
      lang === 'es'
        ? 'Por favor escribe tu mensaje antes de enviar.'
        : 'Please enter your message before submitting.';

    for (const invalidVal of ['', '   \t ']) {
      messageEl.value = invalidVal;
      form._dispatch('submit');
      await new Promise((r) => setTimeout(r, 10));

      assert.strictEqual(
        submittedPayloads.length,
        0,
        `${lang}: Report Bug must block submit for ${JSON.stringify(invalidVal)}`
      );
      assert.strictEqual(messageEl.getAttribute('aria-invalid'), 'true');
      assert.strictEqual(messageEl.getAttribute('aria-describedby'), 'rb-status');
      assert.strictEqual(doc.activeElement, messageEl);
      assert.ok(!statusEl.classList.contains('hidden'));
      assert.ok(statusEl.classList.contains('fa-support-status--error'));
      assert.strictEqual(statusEl.textContent, expectedEmpty);
    }

    // Whitespace input preserves invalid state; non-empty input clears ARIA attributes
    messageEl.value = '   ';
    messageEl._dispatch('input');
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), 'true');

    messageEl.value = '  Missing club link  ';
    emailEl.value = '  fan@playmaker.best  ';
    messageEl._dispatch('input');
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), null);
    assert.strictEqual(messageEl.getAttribute('aria-describedby'), null);

    // Valid submit trims message & email
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(submittedPayloads.length, 1);
    assert.strictEqual(submittedPayloads[0].message, 'Missing club link');
    assert.strictEqual(submittedPayloads[0].email, 'fan@playmaker.best');
    assert.ok(statusEl.classList.contains('fa-support-status--ok'));

    // Blank submit then form reset clears ARIA attributes and hides #rb-status
    messageEl.value = '';
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), 'true');
    assert.strictEqual(messageEl.getAttribute('aria-describedby'), 'rb-status');

    form._dispatch('reset');
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), null);
    assert.strictEqual(messageEl.getAttribute('aria-describedby'), null);
    assert.ok(statusEl.classList.contains('hidden'));
  }
  console.log(
    '✓ 9. initReportBugForm validates blank/whitespace input, trims payloads, recovers on input, and clears on reset (EN & ES)'
  );

  // 10. Global Feedback Modal shared validation (EN & ES): novalidate, blank/whitespace, retry hidden, input recovery, reopen clearing, trim
  for (const lang of ['en', 'es']) {
    const fetchCalls = [];
    const { doc, FootyUI } = createHarness({
      lang,
      hostname: 'playmaker.best',
      pathname: lang === 'es' ? '/es/' : '/',
      withI18n: true,
      fetchImpl: (url, opts) => {
        fetchCalls.push({ url, opts });
        return Promise.resolve({
          ok: true,
          text: () => Promise.resolve('{"status":"success"}'),
          json: () => Promise.resolve({ status: 'success' }),
        });
      },
    });
    FootyUI.openFeedback();

    const modal = doc.getElementById('fa-feedback-modal');
    const form = doc.getElementById('fa-feedback-form');
    const messageEl = doc.getElementById('fa-feedback-message');
    const emailEl = doc.getElementById('fa-feedback-email');
    const errorBox = doc.getElementById('fa-feedback-error');
    const errorMsgEl = doc.getElementById('fa-feedback-error-msg');
    const retryBtn = doc.getElementById('fa-feedback-retry');

    assert.ok(
      form.hasAttribute('novalidate'),
      `${lang}: #fa-feedback-form must include novalidate attribute`
    );

    const expectedEmpty =
      lang === 'es'
        ? 'Por favor escribe tu mensaje antes de enviar.'
        : 'Please enter your message before submitting.';

    for (const invalidVal of ['', '   ']) {
      messageEl.value = invalidVal;
      form._dispatch('submit');
      await new Promise((r) => setTimeout(r, 10));

      assert.strictEqual(
        fetchCalls.length,
        0,
        `${lang}: Feedback modal must block network submit for ${JSON.stringify(invalidVal)}`
      );
      assert.ok(!modal.classList.contains('hidden'), `${lang}: modal must stay open`);
      assert.ok(!errorBox.classList.contains('hidden'), `${lang}: #fa-feedback-error must show`);
      assert.ok(
        !errorBox.classList.contains('fa-feedback-error--info'),
        `${lang}: validation error must use error styling, not info`
      );
      assert.strictEqual(errorBox.getAttribute('role'), 'alert');
      assert.strictEqual(errorMsgEl.textContent, expectedEmpty);
      assert.ok(
        retryBtn.classList.contains('hidden'),
        `${lang}: #fa-feedback-retry must be hidden on client-side validation error`
      );
      assert.strictEqual(messageEl.getAttribute('aria-invalid'), 'true');
      assert.strictEqual(messageEl.getAttribute('aria-describedby'), 'fa-feedback-error');
      assert.strictEqual(doc.activeElement, messageEl);
    }

    // Typing whitespace keeps invalid state; typing real text clears ARIA attributes
    messageEl.value = '   ';
    messageEl._dispatch('input');
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), 'true');

    messageEl.value = '  Great game  ';
    messageEl._dispatch('input');
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), null);
    assert.strictEqual(messageEl.getAttribute('aria-describedby'), null);

    // Reopening modal after validation error clears ARIA attributes and hides error banner
    messageEl.value = '';
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), 'true');
    assert.ok(!errorBox.classList.contains('hidden'));

    FootyUI.openFeedback();
    assert.strictEqual(messageEl.getAttribute('aria-invalid'), null);
    assert.strictEqual(messageEl.getAttribute('aria-describedby'), null);
    assert.ok(errorBox.classList.contains('hidden'));
    assert.ok(!retryBtn.classList.contains('hidden'));

    // Valid submit sends trimmed message and email
    messageEl.value = '  Trimmed feedback body  ';
    emailEl.value = '  user@example.com  ';
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));
    assert.strictEqual(fetchCalls.length, 1);
    const sentBody = JSON.parse(fetchCalls[0].opts.body);
    assert.strictEqual(sentBody.message, 'Trimmed feedback body');
    assert.strictEqual(sentBody.email, 'user@example.com');
  }
  console.log(
    '✓ 10. Global Feedback Modal validates blank/whitespace input, hides retry on validation error, trims payloads, and clears on reopen (EN & ES)'
  );

  // 11. Static HTML support forms carry novalidate in English and Spanish
  for (const [relPath, formId] of [
    ['contact.html', 'contact-form'],
    ['es/contact.html', 'contact-form'],
    ['report-bug.html', 'report-bug-form'],
    ['es/report-bug.html', 'report-bug-form'],
  ]) {
    const html = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
    const formTagMatch = html.match(new RegExp(`<form[^>]*id="${formId}"[^>]*>`, 'i'));
    assert.ok(formTagMatch, `${relPath} must contain #${formId}`);
    assert.ok(
      /\bnovalidate\b/i.test(formTagMatch[0]),
      `${relPath}: #${formId} must include the novalidate attribute`
    );
  }
  console.log('✓ 11. Contact and Report Bug HTML forms carry novalidate in EN and ES');

  // 12. Report Bug #rb-game dropdown parity with games.json across EN, ES, and PT-BR
  {
    const games = JSON.parse(fs.readFileSync(path.join(__dirname, '../games.json'), 'utf8'));
    const decodeEntities = (s) =>
      s
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();

    for (const [lang, relPath, nameKey] of [
      ['en', 'report-bug.html', 'name'],
      ['es', 'es/report-bug.html', 'name_es'],
      ['pt', 'pt/report-bug.html', 'name_pt'],
    ]) {
      const html = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
      const selectMatch = html.match(/<select[^>]*id="rb-game"[^>]*>([\s\S]*?)<\/select>/i);
      assert.ok(selectMatch, `${relPath} must contain <select id="rb-game">`);
      const optionsMap = new Map();
      for (const m of selectMatch[1].matchAll(/<option\s+value="([^"]+)">([^<]+)<\/option>/gi)) {
        optionsMap.set(m[1], decodeEntities(m[2]));
      }
      assert.ok(optionsMap.has('lobby'), `${relPath}: #rb-game must include lobby option`);
      for (const game of games) {
        const expectedLabel = game[nameKey];
        assert.ok(
          optionsMap.has(game.id),
          `${relPath} (${lang}): #rb-game is missing <option value="${game.id}">`
        );
        assert.strictEqual(
          optionsMap.get(game.id),
          expectedLabel,
          `${relPath} (${lang}): #rb-game label mismatch for ${game.id}`
        );
      }
    }
    console.log(
      '✓ 12. Report Bug #rb-game dropdowns match all games.json IDs and localized labels in EN, ES, and PT-BR'
    );
  }

  // 13. initReportBugForm hydrates game=more_or_less&puzzle=140 and localizes puzzle_pill via shell i18n
  {
    const decodeEntities = (s) =>
      s
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();

    function mountReportBugDom(doc, relPath) {
      const html = fs.readFileSync(path.join(__dirname, '..', relPath), 'utf8');
      const selectMatch = html.match(/<select[^>]*id="rb-game"[^>]*>([\s\S]*?)<\/select>/i);
      const form = doc.createElement('form');
      form.setAttribute('id', 'report-bug-form');
      form.dataset = {};
      const gameEl = doc.createElement('select');
      gameEl.setAttribute('id', 'rb-game');
      for (const m of selectMatch[1].matchAll(/<option\s+value="([^"]+)">([^<]+)<\/option>/gi)) {
        const opt = doc.createElement('option');
        opt.value = m[1];
        opt.textContent = decodeEntities(m[2]);
        gameEl.appendChild(opt);
      }
      gameEl.value = 'lobby';
      const puzzleEl = doc.createElement('input');
      puzzleEl.setAttribute('id', 'rb-puzzle');
      const categoryEl = doc.createElement('select');
      categoryEl.setAttribute('id', 'rb-category');
      const catSelectMatch = html.match(/<select[^>]*id="rb-category"[^>]*>([\s\S]*?)<\/select>/i);
      if (catSelectMatch) {
        for (const m of catSelectMatch[1].matchAll(
          /<option\s+value="([^"]+)">([^<]+)<\/option>/gi
        )) {
          const opt = doc.createElement('option');
          opt.value = decodeEntities(m[1]);
          opt.textContent = decodeEntities(m[2]);
          categoryEl.appendChild(opt);
        }
        if (categoryEl.options.length > 0) categoryEl.value = categoryEl.options[0].value;
      }
      const guessEl = doc.createElement('input');
      guessEl.setAttribute('id', 'rb-guess');
      const messageEl = doc.createElement('textarea');
      messageEl.setAttribute('id', 'rb-message');
      const emailEl = doc.createElement('input');
      emailEl.setAttribute('id', 'rb-email');
      const pillEl = doc.createElement('div');
      pillEl.setAttribute('id', 'rb-context-pill');
      pillEl.classList.add('hidden');
      const statusEl = doc.createElement('div');
      statusEl.setAttribute('id', 'rb-status');
      statusEl.classList.add('hidden');
      const submitBtn = doc.createElement('button');
      submitBtn.setAttribute('id', 'rb-submit');
      [
        gameEl,
        puzzleEl,
        categoryEl,
        guessEl,
        messageEl,
        emailEl,
        pillEl,
        statusEl,
        submitBtn,
      ].forEach((child) => form.appendChild(child));
      doc.body.appendChild(form);
      return { gameEl, puzzleEl, categoryEl, guessEl, messageEl, pillEl };
    }

    for (const [lang, relPath, routePath, expectedPill] of [
      ['en', 'report-bug.html', '/report-bug.html', 'More or Less · Puzzle #140'],
      ['es', 'es/report-bug.html', '/es/report-bug.html', 'Más o Menos · Puzzle #140'],
      ['pt', 'pt/report-bug.html', '/pt/report-bug.html', 'Mais ou Menos · Desafio #140'],
    ]) {
      const { doc, FootyUI } = createHarness({
        lang,
        hostname: 'playmaker.best',
        pathname: routePath,
        search: '?game=more_or_less&puzzle=140',
        withI18n: true,
        useShellI18n: true,
      });
      const { gameEl, puzzleEl, pillEl } = mountReportBugDom(doc, relPath);
      FootyUI.initReportBugForm();

      assert.strictEqual(
        gameEl.value,
        'more_or_less',
        `${lang}: #rb-game must select more_or_less`
      );
      assert.strictEqual(puzzleEl.value, '140', `${lang}: #rb-puzzle must hydrate 140`);
      assert.ok(
        !pillEl.classList.contains('hidden'),
        `${lang}: #rb-context-pill must be visible for valid game`
      );
      assert.strictEqual(
        pillEl.textContent,
        expectedPill,
        `${lang}: #rb-context-pill must render localized puzzle_pill`
      );
    }

    // Edge cases: unknown or omitted game leaves lobby selected and hides #rb-context-pill
    for (const qs of ['?game=nonexistent_game&puzzle=140', '?puzzle=140']) {
      const { doc, FootyUI } = createHarness({
        lang: 'en',
        hostname: 'playmaker.best',
        pathname: '/report-bug.html',
        search: qs,
        withI18n: true,
        useShellI18n: true,
      });
      const { gameEl, pillEl } = mountReportBugDom(doc, 'report-bug.html');
      FootyUI.initReportBugForm();

      assert.strictEqual(gameEl.value, 'lobby', `${qs}: unknown/omitted game must stay on lobby`);
      assert.ok(
        pillEl.classList.contains('hidden'),
        `${qs}: #rb-context-pill must remain hidden when lobby is selected`
      );
      assert.strictEqual(pillEl.textContent, '');
    }

    // Edge case: missing window.FootyI18n falls back cleanly to Puzzle #140 without throwing
    {
      const { doc, FootyUI } = createHarness({
        lang: 'pt',
        hostname: 'playmaker.best',
        pathname: '/pt/report-bug.html',
        search: '?game=more_or_less&puzzle=140',
        withI18n: false,
      });
      const { gameEl, pillEl } = mountReportBugDom(doc, 'pt/report-bug.html');
      FootyUI.initReportBugForm();

      assert.strictEqual(gameEl.value, 'more_or_less');
      assert.ok(!pillEl.classList.contains('hidden'));
      assert.strictEqual(pillEl.textContent, 'Mais ou Menos · Puzzle #140');
    }

    console.log(
      '✓ 13. initReportBugForm hydrates more_or_less, localizes puzzle_pill via shell i18n (EN/ES/PT-BR), and handles fallbacks'
    );

    // 14. initReportBugForm prefills #rb-message from ?varReason=, maps category=data, and updates #rb-context-pill
    {
      const longReason = 'X'.repeat(350);
      for (const [lang, relPath, routePath, expectedPrefix, expectedPill] of [
        [
          'en',
          'report-bug.html',
          '/report-bug.html',
          'VAR rejected my appeal with reason:',
          'Top Transfers · Puzzle #142 · Archive · Guess: Luka Modric',
        ],
        [
          'es',
          'es/report-bug.html',
          '/es/report-bug.html',
          'El VAR rechazó mi apelación con el motivo:',
          'Top Fichajes · Puzzle #142 · Archivo · Respuesta: Luka Modric',
        ],
        [
          'pt',
          'pt/report-bug.html',
          '/pt/report-bug.html',
          'O VAR rejeitou minha apelação com o motivo:',
          'Top Transferências · Desafio #142 · Arquivo · Palpite: Luka Modric',
        ],
      ]) {
        const qs =
          `?game=top_transfers&puzzle=142&puzzleId=tt-142&guess=${encodeURIComponent('Luka Modric')}` +
          `&category=${encodeURIComponent('Player / Transfer Data Error')}&backInTime=1&varReason=${encodeURIComponent(longReason)}`;
        const { doc, FootyUI } = createHarness({
          lang,
          hostname: 'playmaker.best',
          pathname: routePath,
          search: qs,
          withI18n: true,
          useShellI18n: true,
        });
        const { gameEl, puzzleEl, categoryEl, guessEl, messageEl, pillEl } = mountReportBugDom(
          doc,
          relPath
        );
        FootyUI.initReportBugForm();

        assert.strictEqual(gameEl.value, 'top_transfers');
        assert.strictEqual(puzzleEl.value, '142');
        assert.strictEqual(categoryEl.value, 'Player / Transfer Data Error');
        assert.strictEqual(guessEl.value, 'Luka Modric');
        assert.strictEqual(messageEl.value, `${expectedPrefix} ${'X'.repeat(300)}`);
        assert.ok(!pillEl.classList.contains('hidden'));
        assert.strictEqual(pillEl.textContent, expectedPill);
      }

      // category=data alias maps to Player / Transfer Data Error
      {
        const { doc, FootyUI } = createHarness({
          lang: 'en',
          hostname: 'playmaker.best',
          pathname: '/report-bug.html',
          search: '?game=top_transfers&puzzle=10&category=data&varReason=Club%20record%20mismatch',
          withI18n: true,
          useShellI18n: true,
        });
        const { categoryEl, messageEl } = mountReportBugDom(doc, 'report-bug.html');
        FootyUI.initReportBugForm();
        assert.strictEqual(categoryEl.value, 'Player / Transfer Data Error');
        assert.strictEqual(
          messageEl.value,
          'VAR rejected my appeal with reason: Club record mismatch'
        );
      }

      // Existing non-empty #rb-message is preserved rather than overwritten
      {
        const { doc, FootyUI } = createHarness({
          lang: 'en',
          hostname: 'playmaker.best',
          pathname: '/report-bug.html',
          search: '?game=top_transfers&varReason=Ignored%20reason',
          withI18n: true,
          useShellI18n: true,
        });
        const { messageEl } = mountReportBugDom(doc, 'report-bug.html');
        messageEl.value = 'User typed message';
        FootyUI.initReportBugForm();
        assert.strictEqual(messageEl.value, 'User typed message');
      }

      console.log(
        '✓ 14. initReportBugForm prefills #rb-message from ?varReason=, maps category=data, and updates #rb-context-pill (EN/ES/PT-BR)'
      );
    }
  }

  console.log('ALL FEEDBACK MODAL LOCALIZATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

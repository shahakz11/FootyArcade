const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Feedback Modal Localization & Skipped Submission Notice ===');

function createHarness(options = {}) {
  const {
    lang = 'en',
    hostname = 'localhost',
    pathname = lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html',
    withI18n = true,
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
      search: '',
      hash: '',
      pathname,
      href: `https://${hostname}${pathname}`,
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
    const i18nCode = fs.readFileSync(path.join(__dirname, '../games/footy-i18n.js'), 'utf8');
    eval(i18nCode);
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
    const errorBox = doc.getElementById('fa-feedback-error');
    const errorMsgEl = doc.getElementById('fa-feedback-error-msg');
    const retryBtn = doc.getElementById('fa-feedback-retry');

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
    const errorMsgEl = doc.getElementById('fa-feedback-error-msg');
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
    const errorBox = doc.getElementById('fa-feedback-error');
    const retryBtn = doc.getElementById('fa-feedback-retry');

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

    FootyUI.submitFeedbackPayload = () => Promise.resolve({ ok: true });
    FootyUI.initContactForm();

    // Empty submission sets aria-invalid, aria-describedby, focus, and semantic error class
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));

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

    messageEl.value = 'Hello Playmaker';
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

    // Valid submission clears ARIA attributes and applies semantic ok class
    form._dispatch('submit');
    await new Promise((r) => setTimeout(r, 10));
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

  console.log('ALL FEEDBACK MODAL LOCALIZATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

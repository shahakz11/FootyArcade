/**
 * tests/test_focus_not_obscured.js
 * Verifies WCAG 2.2 SC 2.4.11 Focus Not Obscured remediation in shared assets:
 *  - Root CSS scroll-padding tokens and html rules in games/footy-ui.css
 *  - In-flow #fa-cookie-consent-banner landmark inserted after <header>
 *  - Reopening cookie settings scrolls banner into view and moves focus in; dismissing restores focus
 *  - #fa-feedback-btn docked in <footer> (with <main> / document.body fallback) and fixed only at >=1024px
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Focus Not Obscured (WCAG 2.2 SC 2.4.11) ===');

// ── 1. CSS Contract Checks ────────────────────────────────────────────────
const css = fs.readFileSync(path.join(__dirname, '../games/footy-ui.css'), 'utf8');

assert(css.includes('--fa-header-height: 64px;'), 'CSS must define --fa-header-height: 64px');
assert(/html\s*\{[^}]*scroll-padding-top\s*:/s.test(css), 'CSS must set scroll-padding-top on html');
assert(/html\s*\{[^}]*scroll-padding-bottom\s*:/s.test(css), 'CSS must set scroll-padding-bottom on html');
assert(css.includes('env(safe-area-inset-bottom, 0px)'), 'CSS scroll-padding-bottom must include safe-area-inset-bottom');

const bannerBlockMatch = css.match(/\.fa-consent-banner\s*\{([^}]+)\}/);
assert(bannerBlockMatch, '.fa-consent-banner rule must exist');
assert(!/position\s*:\s*fixed/.test(bannerBlockMatch[1]), '.fa-consent-banner must not be position: fixed');
assert(/position\s*:\s*relative/.test(bannerBlockMatch[1]), '.fa-consent-banner must be in-flow (position: relative)');
assert(css.includes('.fa-consent-banner + main'), 'CSS should tighten main top padding when in-flow banner is open');

const feedbackBaseMatch = css.match(/\.fa-feedback-trigger\s*\{([^}]+)\}/);
assert(feedbackBaseMatch, '.fa-feedback-trigger base rule must exist');
assert(!/position\s*:\s*fixed/.test(feedbackBaseMatch[1]), '.fa-feedback-trigger base rule (<1024px) must not be fixed');
assert(/@media\s*\(min-width:\s*1024px\)\s*\{[\s\S]*?\.fa-feedback-trigger\s*\{[^}]*position\s*:\s*fixed/s.test(css),
    '.fa-feedback-trigger must only switch to position: fixed at >= 1024px');

console.log('✓ Test 1 passed: footy-ui.css scroll-padding, in-flow banner, and responsive feedback dock rules verified');

// ── 2. DOM / Runtime Behavior Checks ──────────────────────────────────────
function createHarness({ withHeader = true, withFooter = true, withMain = true } = {}) {
    const storage = {};
    let activeElement = null;
    const byId = new Map();

    function makeEl(tag, id = '') {
        const attrs = new Map();
        const children = [];
        const listeners = {};
        let html = '';
        let scrolled = false;

        const el = {
            tagName: tag.toUpperCase(),
            id,
            className: '',
            style: {},
            children,
            parentNode: null,
            isConnected: true,
            classList: {
                _set: new Set(),
                add(...c) { c.forEach(x => this._set.add(x)); },
                remove(...c) { c.forEach(x => this._set.delete(x)); },
                contains(c) { return this._set.has(c); }
            },
            get firstChild() { return children[0] || null; },
            get nextSibling() {
                if (!this.parentNode) return null;
                const i = this.parentNode.children.indexOf(this);
                return i >= 0 ? (this.parentNode.children[i + 1] || null) : null;
            },
            get innerHTML() { return html; },
            set innerHTML(val) {
                html = String(val);
                children.length = 0;
                const re = /<(h[1-6]|button|a|div|form|select|textarea|input)\b([^>]*)>/gi;
                let m;
                while ((m = re.exec(html)) !== null) {
                    const idM = m[2].match(/\bid="([^"]+)"/);
                    const child = makeEl(m[1], idM ? idM[1] : '');
                    const attrRe = /([a-zA-Z0-9_-]+)="([^"]*)"/g;
                    let am;
                    while ((am = attrRe.exec(m[2])) !== null) {
                        if (am[1] === 'id') child.id = am[2];
                        else child.setAttribute(am[1], am[2]);
                    }
                    child.parentNode = el;
                    children.push(child);
                    if (child.id) byId.set(child.id, child);
                }
            },
            getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
            setAttribute: (k, v) => {
                attrs.set(k, String(v));
                if (k === 'id') { el.id = String(v); byId.set(el.id, el); }
            },
            hasAttribute: (k) => attrs.has(k),
            removeAttribute: (k) => attrs.delete(k),
            appendChild(child) {
                child.parentNode = el;
                child.isConnected = true;
                children.push(child);
                if (child.id) byId.set(child.id, child);
                return child;
            },
            insertBefore(child, ref) {
                child.parentNode = el;
                child.isConnected = true;
                const idx = ref ? children.indexOf(ref) : -1;
                if (idx >= 0) children.splice(idx, 0, child);
                else children.push(child);
                if (child.id) byId.set(child.id, child);
                return child;
            },
            contains(target) {
                if (target === el) return true;
                return children.some(c => c.contains && c.contains(target));
            },
            querySelector(sel) {
                const all = el.querySelectorAll(sel);
                return all[0] || null;
            },
            querySelectorAll(sel) {
                const out = [];
                function walk(node) {
                    for (const c of node.children) {
                        if (sel.startsWith('#') && c.id === sel.slice(1)) out.push(c);
                        else if (sel.startsWith('[data-action=') && c.getAttribute('data-action') === 'open-cookie-settings') out.push(c);
                        else if (c.tagName === sel.toUpperCase()) out.push(c);
                        walk(c);
                    }
                }
                walk(el);
                return out;
            },
            addEventListener(evt, fn) {
                if (!listeners[evt]) listeners[evt] = [];
                listeners[evt].push(fn);
            },
            removeEventListener(evt, fn) {
                if (!listeners[evt]) return;
                listeners[evt] = listeners[evt].filter(f => f !== fn);
            },
            click() {
                (listeners.click || []).forEach(fn => fn({ preventDefault() {}, currentTarget: el, target: el }));
            },
            focus() { activeElement = el; },
            scrollIntoView() { scrolled = true; },
            get _scrolled() { return scrolled; },
            remove() {
                el.isConnected = false;
                if (el.parentNode) {
                    const i = el.parentNode.children.indexOf(el);
                    if (i >= 0) el.parentNode.children.splice(i, 1);
                    el.parentNode = null;
                }
                if (el.id && byId.get(el.id) === el) byId.delete(el.id);
            }
        };
        if (id) byId.set(id, el);
        return el;
    }

    const body = makeEl('body');
    const header = withHeader ? body.appendChild(makeEl('header')) : null;
    const main = withMain ? body.appendChild(makeEl('main')) : null;
    const footer = withFooter ? body.appendChild(makeEl('footer')) : null;
    const settingsLink = makeEl('a', 'footer-cookie-settings');
    settingsLink.setAttribute('data-action', 'open-cookie-settings');
    (footer || body).appendChild(settingsLink);

    global.localStorage = {
        getItem: (k) => (k in storage ? storage[k] : null),
        setItem: (k, v) => { storage[k] = String(v); },
        removeItem: (k) => { delete storage[k]; }
    };
    global.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    global.document = {
        readyState: 'complete',
        head: makeEl('head'),
        body,
        get activeElement() { return activeElement; },
        createElement: (tag) => makeEl(tag),
        getElementById: (id) => byId.get(id) || null,
        querySelector: (sel) => body.querySelector(sel),
        querySelectorAll: (sel) => body.querySelectorAll(sel),
        addEventListener: () => {}
    };
    global.window = {
        location: { pathname: '/index.html', hostname: 'localhost', href: 'http://localhost/index.html', search: '' },
        addEventListener: () => {},
        matchMedia: () => ({ matches: false })
    };
    global.gtag = () => {};
    global.window.gtag = global.gtag;

    const i18nCode = fs.readFileSync(path.join(__dirname, '../games/footy-i18n.js'), 'utf8');
    eval(i18nCode);
    const uiCode = fs.readFileSync(path.join(__dirname, '../games/footy-ui.js'), 'utf8');
    eval(uiCode);

    return { body, header, main, footer, settingsLink, FootyUI: global.window.FootyUI, doc: global.document };
}

// Test 2: Initial visit inserts banner after <header> as region landmark, and feedback button docks inside <footer>
{
    const h = createHarness();
    const banner = h.doc.getElementById('fa-cookie-consent-banner');
    assert(banner, 'Cookie consent banner should be rendered on initial visit');
    assert.strictEqual(banner.getAttribute('role'), 'region', 'Banner must have role="region"');
    assert.strictEqual(banner.getAttribute('aria-labelledby'), 'fa-consent-title', 'Banner must reference #fa-consent-title');
    assert.strictEqual(h.body.children[0], h.header, '<header> should remain first child of body');
    assert.strictEqual(h.body.children[1], banner, 'Banner must be inserted directly after <header>');
    assert.strictEqual(h.body.children[2], h.main, '<main> should follow banner in DOM order');

    const fbBtn = h.doc.getElementById('fa-feedback-btn');
    assert(fbBtn, 'Feedback button should be created');
    assert(h.footer.contains(fbBtn), 'Feedback button must be docked inside <footer>');

    // Dismissing from inside banner with no trigger moves focus to <main>
    const acceptBtn = h.doc.getElementById('fa-consent-accept');
    acceptBtn.focus();
    acceptBtn.click();
    assert.strictEqual(h.doc.activeElement, h.main, 'Dismissing initial banner should move focus to <main>');
    console.log('✓ Test 2 passed: In-flow banner landmark after <header>, footer-docked feedback trigger, and initial dismissal focus to <main>');
}

// Test 3: Reopening via footer trigger scrolls banner into view, moves focus into banner, and restores focus to trigger on dismiss
{
    const h = createHarness();
    // Simulate consent already dismissed and removed
    const initialBanner = h.doc.getElementById('fa-cookie-consent-banner');
    if (initialBanner) initialBanner.remove();

    h.settingsLink.focus();
    h.settingsLink.click();

    const reopened = h.doc.getElementById('fa-cookie-consent-banner');
    assert(reopened, 'Reopening via footer trigger must insert banner');
    assert.strictEqual(reopened._scrolled, true, 'Reopened banner must scrollIntoView');
    assert(reopened.contains(h.doc.activeElement), 'Focus must move inside reopened banner');

    const declineBtn = h.doc.getElementById('fa-consent-decline');
    declineBtn.click();
    assert.strictEqual(h.doc.activeElement, h.settingsLink, 'Dismissing reopened banner must restore focus to footer trigger');
    console.log('✓ Test 3 passed: Reopening from footer scrolls & focuses banner, and dismissing restores focus to trigger');
}

// Test 4: Fallback placement when <header> or <footer> is absent
{
    const h = createHarness({ withHeader: false, withFooter: false, withMain: true });
    const banner = h.doc.getElementById('fa-cookie-consent-banner');
    assert.strictEqual(h.body.children[0], banner, 'Without <header>, banner inserts at start of document.body');
    const fbBtn = h.doc.getElementById('fa-feedback-btn');
    assert(h.main.contains(fbBtn), 'Without <footer>, feedback button falls back to <main>');
    console.log('✓ Test 4 passed: Graceful fallbacks when <header> or <footer> is absent');
}

console.log('ALL FOCUS NOT OBSCURED TESTS PASSED!');
setImmediate(() => process.exit(0));

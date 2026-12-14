const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Centralized Post-Game Cleanup & Reopen Bar in FootyModal ===');

function createHarness(lang = 'en', opts = {}) {
    const mockById = new Map();
    const docListeners = {};
    const trackedEvents = [];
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
            nodeType: 1,
            tagName: tagName.toUpperCase(),
            children,
            get firstElementChild() { return children[0] || null; },
            get nextSibling() {
                if (!el.parentNode) return null;
                const idx = el.parentNode.children.indexOf(el);
                return idx >= 0 && idx + 1 < el.parentNode.children.length
                    ? el.parentNode.children[idx + 1]
                    : null;
            },
            parentNode: null,
            get parentElement() { return el.parentNode; },
            style: {},
            value: '',
            disabled: false,
            inert: false,
            isConnected: true,
            onclick: null,
            classList: {
                add: (...cls) => cls.forEach(c => classes.add(c)),
                remove: (...cls) => cls.forEach(c => classes.delete(c)),
                contains: (c) => classes.has(c)
            },
            get className() { return Array.from(classes).join(' '); },
            set className(str) {
                classes.clear();
                (str || '').split(/\s+/).filter(Boolean).forEach(c => classes.add(c));
            },
            get textContent() { return text; },
            set textContent(val) { text = String(val); },
            get innerHTML() { return html; },
            set innerHTML(val) {
                html = String(val);
                children.length = 0;
                const tagRe = /<(h[1-6]|button|select|textarea|input|label|span|div|section|a|form)\b([^>]*)>/gi;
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
                        else child.setAttribute(am[1], am[2]);
                    }
                    child.parentNode = el;
                    children.push(child);
                    if (child.id) mockById.set(child.id, child);
                }
            },
            focus: () => { activeElement = el; },
            click: () => {
                if (typeof el.onclick === 'function') {
                    el.onclick({ target: el, preventDefault: () => {} });
                }
                (listeners.click || []).forEach(fn => fn({ target: el, preventDefault: () => {} }));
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
                return children.some(c => c.contains && c.contains(target));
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
                const parts = sel.split(',').map(s => s.trim());
                function matches(node) {
                    return parts.some(p => {
                        if (p.startsWith('#')) return node.id === p.slice(1);
                        if (p.startsWith('.')) return node.classList.contains(p.slice(1));
                        return node.tagName.toLowerCase() === p.toLowerCase();
                    });
                }
                function walk(node) {
                    for (const c of node.children) {
                        if (matches(c)) results.push(c);
                        walk(c);
                    }
                }
                walk(el);
                return results;
            },
            addEventListener: (ev, fn) => {
                if (!listeners[ev]) listeners[ev] = [];
                listeners[ev].push(fn);
            },
            removeEventListener: (ev, fn) => {
                if (!listeners[ev]) return;
                listeners[ev] = listeners[ev].filter(f => f !== fn);
            }
        };

        if (id) mockById.set(id, el);
        return el;
    }

    const body = createMockElement('mock-body', 'body');
    const main = createMockElement('mock-main', 'main');
    body.appendChild(main);

    const livesSection = createMockElement('lives-section', 'section');
    const livesBar = createMockElement('fa-lives-bar', 'div');
    const giveUpBtn = createMockElement('give-up-btn', 'button');
    const addLifeBtn = createMockElement('add-life-btn', 'button');
    livesBar.appendChild(giveUpBtn);
    livesBar.appendChild(addLifeBtn);
    livesSection.appendChild(livesBar);

    const guessPanel = createMockElement('fa-guess-panel', 'div');
    livesSection.appendChild(guessPanel);
    main.appendChild(livesSection);

    if (opts.withTemplateReopen) {
        const summarySec = createMockElement('endgame-summary-section', 'section');
        if (opts.templateReopenHidden) {
            summarySec.classList.add('hidden');
        }
        const templateReopenBtn = createMockElement('reopen-modal-btn', 'button');
        summarySec.appendChild(templateReopenBtn);
        main.appendChild(summarySec);
    }

    const resultModal = createMockElement('result-modal', 'div');
    resultModal.classList.add('hidden');
    const modalCard = createMockElement('modal-card', 'div');
    modalCard.className = 'fa-modal-card';
    const modalIcon = createMockElement('modal-icon', 'span');
    const modalTitle = createMockElement('modal-title', 'h2');
    const modalMsg = createMockElement('modal-message', 'p');
    const modalScore = createMockElement('modal-score', 'span');
    const modalStreak = createMockElement('modal-streak', 'span');
    const modalShareBtn = createMockElement('modal-share-btn', 'button');
    const modalCloseBtn = createMockElement('modal-close-btn', 'button');
    const bitWrapper = createMockElement('bit-wrapper', 'div');
    bitWrapper.classList.add('hidden');
    const bitLinks = createMockElement('bit-links', 'div');
    bitWrapper.appendChild(bitLinks);

    modalCard.appendChild(modalIcon);
    modalCard.appendChild(modalTitle);
    modalCard.appendChild(modalMsg);
    modalCard.appendChild(modalScore);
    modalCard.appendChild(modalStreak);
    modalCard.appendChild(bitWrapper);
    modalCard.appendChild(modalShareBtn);
    modalCard.appendChild(modalCloseBtn);
    resultModal.appendChild(modalCard);
    body.appendChild(resultModal);

    const doc = {
        nodeType: 9,
        body,
        head: createMockElement('mock-head', 'head'),
        documentElement: { lang },
        get activeElement() { return activeElement; },
        getElementById: (id) => mockById.get(id) || null,
        createElement: (tag) => createMockElement('', tag),
        querySelector: (sel) => body.querySelector(sel),
        querySelectorAll: (sel) => body.querySelectorAll(sel),
        addEventListener: (ev, fn) => {
            if (!docListeners[ev]) docListeners[ev] = [];
            docListeners[ev].push(fn);
        },
        removeEventListener: (ev, fn) => {
            if (!docListeners[ev]) return;
            docListeners[ev] = docListeners[ev].filter(f => f !== fn);
        }
    };

    const pathname = lang === 'es' ? '/es/games/top_transfers.html' : '/games/top_transfers.html';
    const win = {
        location: { pathname, href: `https://playmaker.best${pathname}`, hostname: 'playmaker.best', search: '' },
        document: doc,
        localStorage: {
            _data: { playmaker_cookie_consent: 'granted' },
            getItem(k) { return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null; },
            setItem(k, v) { this._data[k] = String(v); },
            removeItem(k) { delete this._data[k]; }
        },
        sessionStorage: {
            _data: {},
            getItem(k) { return Object.prototype.hasOwnProperty.call(this._data, k) ? this._data[k] : null; },
            setItem(k, v) { this._data[k] = String(v); }
        },
        navigator: { userAgent: 'node-test' },
        matchMedia: () => ({ matches: false }),
        getComputedStyle: (el) => ({
            display: (el.classList.contains('hidden') || el.style.display === 'none') ? 'none' : 'flex',
            visibility: 'visible'
        }),
        addEventListener: () => {},
        fetch: (url, init) => {
            if (init && init.body) {
                try {
                    const parsed = JSON.parse(init.body);
                    if (parsed.eventName) trackedEvents.push(parsed);
                } catch (_) {}
            }
            return Promise.resolve({ ok: true, json: () => Promise.resolve({ data: [] }) });
        }
    };

    const i18nCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-i18n.js'), 'utf8');
    const uiCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-ui.js'), 'utf8');

    const fn = new Function(
        'window', 'document', 'localStorage', 'sessionStorage', 'navigator', 'fetch',
        `${i18nCode}\n${uiCode}\nreturn { FootyI18n: window.FootyI18n, FootyUI: window.FootyUI };`
    );
    const { FootyI18n, FootyUI } = fn(win, doc, win.localStorage, win.sessionStorage, win.navigator, win.fetch);

    return {
        FootyI18n,
        FootyUI,
        doc,
        trackedEvents,
        livesSection,
        livesBar,
        giveUpBtn,
        addLifeBtn,
        guessPanel,
        resultModal,
        modalScore,
        modalStreak,
        bitWrapper,
        bitLinks
    };
}

// Test 1: Hiding #give-up-btn & #add-life-btn + mounting #fa-post-game-bar + reopening without duplicate game_end
(() => {
    const h = createHarness('en');
    const modal = new h.FootyUI.FootyModal({
        modalId: 'result-modal',
        backInTimeContainerId: 'bit-links'
    });

    const opts = {
        won: false,
        outcome: 'partial',
        isPartial: true,
        score: 7,
        maxScore: 10,
        streak: 4,
        title: 'GRITTY FINISH!',
        message: 'Great shift!',
        shareText: 'Playmaker Top Transfers 7/10',
        backInTimeLinks: [{ href: '/games/top_transfers_d1.html', label: 'Puzzle #41' }]
    };

    modal.show(opts);

    assert.strictEqual(h.giveUpBtn.classList.contains('hidden'), true, '#give-up-btn should have hidden class');
    assert.strictEqual(h.giveUpBtn.style.display, 'none', '#give-up-btn should have display: none');
    assert.strictEqual(h.addLifeBtn.classList.contains('hidden'), true, '#add-life-btn should have hidden class');
    assert.strictEqual(h.addLifeBtn.style.display, 'none', '#add-life-btn should have display: none');

    const postBar = h.doc.getElementById('fa-post-game-bar');
    assert.ok(postBar, '#fa-post-game-bar should be mounted');
    assert.strictEqual(h.livesBar.nextSibling, postBar, '#fa-post-game-bar should be mounted directly after #fa-lives-bar');
    assert.ok(postBar.innerHTML.includes('Game Completed'), 'English completed status text should be rendered');
    assert.ok(postBar.innerHTML.includes('View Results & Share'), 'English reopen button label should be rendered');

    const initialGameEndCount = h.trackedEvents.filter(e => e.eventName === 'game_end').length;
    assert.strictEqual(initialGameEndCount, 1, 'game_end should be tracked once on initial end');

    // Close modal via FootyModal.hide()
    modal.hide();
    assert.strictEqual(h.resultModal.classList.contains('hidden'), true, 'result modal should be hidden after modal.hide()');
    assert.strictEqual(h.doc.getElementById('fa-post-game-bar'), postBar, '#fa-post-game-bar should remain visible after modal.hide()');

    // Close modal via direct classList.add('hidden') simulation after reopening
    const reopenBtn = h.doc.getElementById('fa-reopen-modal-btn');
    assert.ok(reopenBtn, '#fa-reopen-modal-btn should exist');
    reopenBtn.click();

    assert.strictEqual(h.resultModal.classList.contains('hidden'), false, 'clicking reopen should show #result-modal');
    assert.strictEqual(h.modalScore.textContent, '7/10', 'reopened modal should preserve score');
    assert.strictEqual(h.modalStreak.textContent, '4', 'reopened modal should preserve streak');
    assert.ok(h.doc.getElementById('modal-whatsapp-btn'), 'reopened modal should preserve WhatsApp button');
    assert.ok(h.doc.getElementById('modal-emoji-preview'), 'reopened modal should preserve share card preview');
    assert.strictEqual(h.bitLinks.children.length, 1, 'reopened modal should preserve back-in-time archive links');

    const afterReopenGameEndCount = h.trackedEvents.filter(e => e.eventName === 'game_end').length;
    assert.strictEqual(afterReopenGameEndCount, 1, 'reopening modal must NOT send a duplicate game_end event');

    // Simulate direct classList.add('hidden') close (like played_with_template.html)
    h.resultModal.classList.add('hidden');
    assert.strictEqual(h.doc.getElementById('fa-post-game-bar'), postBar, '#fa-post-game-bar should remain visible after direct classList close');

    console.log('✓ Test 1 passed: Post-game cleanup, bar mount, reopen, and no duplicate game_end');
})();

// Test 2: Restored session (isRestore: true) hides controls, mounts bar, and tracks 0 game_end events
(() => {
    const h = createHarness('en');
    const modal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });

    modal.show({
        isRestore: true,
        won: true,
        score: 10,
        maxScore: 10,
        streak: 5
    });

    assert.strictEqual(h.giveUpBtn.classList.contains('hidden'), true, '#give-up-btn hidden on restore');
    assert.strictEqual(h.addLifeBtn.classList.contains('hidden'), true, '#add-life-btn hidden on restore');
    assert.ok(h.doc.getElementById('fa-post-game-bar'), '#fa-post-game-bar mounted on restore');
    assert.strictEqual(h.trackedEvents.filter(e => e.eventName === 'game_end').length, 0, 'restore should not track game_end');

    console.log('✓ Test 2 passed: Restored sessions hide controls and mount bar without tracking game_end');
})();

// Test 3: Templates with visible #reopen-modal-btn do NOT get duplicate #fa-post-game-bar
(() => {
    const h = createHarness('en', { withTemplateReopen: true, templateReopenHidden: false });
    const modal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });

    modal.show({ won: true, score: 5, maxScore: 5, streak: 2 });

    assert.strictEqual(h.giveUpBtn.classList.contains('hidden'), true, '#give-up-btn still hidden on template with reopen btn');
    assert.strictEqual(h.addLifeBtn.classList.contains('hidden'), true, '#add-life-btn still hidden on template with reopen btn');
    assert.strictEqual(h.doc.getElementById('fa-post-game-bar'), null, 'must NOT mount duplicate #fa-post-game-bar when visible #reopen-modal-btn exists');

    console.log('✓ Test 3 passed: Visible template #reopen-modal-btn suppresses duplicate bar');
})();

// Test 4: Hidden template #reopen-modal-btn still allows #fa-post-game-bar to mount
(() => {
    const h = createHarness('en', { withTemplateReopen: true, templateReopenHidden: true });
    const modal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });

    modal.show({ won: false, score: 2, maxScore: 5, streak: 0 });

    assert.ok(h.doc.getElementById('fa-post-game-bar'), 'should mount #fa-post-game-bar if template #reopen-modal-btn is hidden');

    console.log('✓ Test 4 passed: Hidden template #reopen-modal-btn falls back to shared bar');
})();

// Test 5: Spanish localization renders localized labels from FootyI18n
(() => {
    const h = createHarness('es');
    const modal = new h.FootyUI.FootyModal({ modalId: 'result-modal' });

    modal.show({ won: true, score: 10, maxScore: 10, streak: 3 });

    const postBar = h.doc.getElementById('fa-post-game-bar');
    assert.ok(postBar, '#fa-post-game-bar should be mounted on Spanish page');
    assert.ok(postBar.innerHTML.includes('Juego Completado'), 'Spanish completed status text should be rendered');
    assert.ok(postBar.innerHTML.includes('Ver Resultados y Compartir'), 'Spanish reopen button label should be rendered');

    console.log('✓ Test 5 passed: Spanish localization via FootyI18n');
})();

console.log('ALL POST-GAME REOPEN BAR TESTS PASSED!');

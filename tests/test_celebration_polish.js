'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FOOTY_UI_JS = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const PNP_JS = fs.readFileSync(path.join(ROOT, 'games', 'footy-pass-and-play.js'), 'utf8');
const MODAL_PROGRESS_CSS = fs.readFileSync(
  path.join(ROOT, 'src', 'footy-ui', 'css', 'modal-daily-progress.css'),
  'utf8'
);
const MODALS_CSS = fs.readFileSync(path.join(ROOT, 'src', 'footy-ui', 'css', 'modals.css'), 'utf8');
const RESULT_MODAL_PARTIAL = fs.readFileSync(
  path.join(ROOT, 'templates', 'partials', 'result_modal.html'),
  'utf8'
);

// ── 1. CSS & Template Contracts ───────────────────────────────
{
  const secondaryCtaBlock = MODAL_PROGRESS_CSS.match(
    /\.fa-modal-all-done-cta--secondary\s*\{[\s\S]*?\}/
  );
  assert.ok(secondaryCtaBlock, 'Expected .fa-modal-all-done-cta--secondary rule');
  assert.ok(
    /min-height:\s*44px/.test(secondaryCtaBlock[0]),
    '.fa-modal-all-done-cta--secondary must enforce min-height: 44px'
  );
  assert.ok(
    /align-items:\s*center/.test(secondaryCtaBlock[0]) &&
      /justify-content:\s*center/.test(secondaryCtaBlock[0]),
    '.fa-modal-all-done-cta--secondary must use centered flex alignment'
  );

  const milestoneBtnBlock = MODAL_PROGRESS_CSS.match(
    /\.fa-milestone-banner-share-btn\s*\{[\s\S]*?\}/
  );
  assert.ok(milestoneBtnBlock, 'Expected .fa-milestone-banner-share-btn rule');
  assert.ok(
    /min-height:\s*44px/.test(milestoneBtnBlock[0]),
    '.fa-milestone-banner-share-btn must enforce min-height: 44px'
  );
  assert.ok(
    /display:\s*inline-flex/.test(milestoneBtnBlock[0]) &&
      /align-items:\s*center/.test(milestoneBtnBlock[0]) &&
      /justify-content:\s*center/.test(milestoneBtnBlock[0]),
    '.fa-milestone-banner-share-btn must use centered inline-flex alignment'
  );

  assert.ok(
    RESULT_MODAL_PARTIAL.includes('class="fa-modal-score-value '),
    'templates/partials/result_modal.html must include shared .fa-modal-score-value class'
  );
  assert.ok(
    MODALS_CSS.includes('.fa-modal-card.is-partial #modal-guessed-in') &&
      MODALS_CSS.includes('.fa-modal-card.is-partial .fa-modal-score-value'),
    'modals.css must style #modal-guessed-in and .fa-modal-score-value for partial finishes'
  );
  assert.ok(
    MODALS_CSS.includes('.fa-modal-card.is-win #modal-guessed-in') &&
      MODALS_CSS.includes('.fa-modal-card.is-win .fa-modal-score-value'),
    'modals.css must style #modal-guessed-in and .fa-modal-score-value for light-default wins'
  );
  assert.ok(
    MODALS_CSS.includes(":root[data-theme='dark'] .fa-modal-card.is-win #modal-guessed-in") &&
      MODALS_CSS.includes(":root[data-theme='dark'] .fa-modal-card.is-win .fa-modal-score-value"),
    'modals.css must style #modal-guessed-in and .fa-modal-score-value for dark wins'
  );

  const pnpSelectBlock = PNP_JS.match(/\.fa-pnp-switcher-row\s+\.fa-pnp-select\s*\{[\s\S]*?\}/);
  assert.ok(pnpSelectBlock, 'Expected .fa-pnp-switcher-row .fa-pnp-select rule');
  assert.ok(
    /min-height:\s*44px/.test(pnpSelectBlock[0]),
    '.fa-pnp-switcher-row .fa-pnp-select must enforce min-height: 44px'
  );
  const trophyBlock = PNP_JS.match(/\.fa-pnp-trophy-crest\s*\{[\s\S]*?\}/);
  const confettiBlock = PNP_JS.match(/\.fa-pnp-dialog\s+\.fa-confetti-piece\s*\{[\s\S]*?\}/);
  assert.ok(
    trophyBlock && !/\binfinite\b/.test(trophyBlock[0]),
    'Trophy crest animation must be finite'
  );
  assert.ok(
    confettiBlock && !/\binfinite\b/.test(confettiBlock[0]),
    'Pass & Play confetti animation must be finite'
  );
  console.log('✓ 1. Celebration CTA heights, Club Connect score tokens, and PnP CSS contracts');
}

// ── 2. FootyUI.spawnWinConfetti runtime & reduced-motion guard ──
{
  function createConfettiEnv(reduced) {
    const timers = [];
    const byId = new Map();
    const makeEl = (tag) => {
      const node = {
        tagName: tag.toUpperCase(),
        id: '',
        className: '',
        innerHTML: '',
        children: [],
        firstChild: null,
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        appendChild(child) {
          this.children.push(child);
          this.firstChild = this.children[0] || null;
          if (child.id) byId.set(child.id, child);
          return child;
        },
        insertBefore(child, ref) {
          const idx = this.children.indexOf(ref);
          if (idx >= 0) this.children.splice(idx, 0, child);
          else this.children.unshift(child);
          this.firstChild = this.children[0] || null;
          if (child.id) byId.set(child.id, child);
          return child;
        },
        remove() {
          if (this.id && byId.get(this.id) === this) byId.delete(this.id);
          this.removed = true;
        },
      };
      return node;
    };

    const sandbox = {
      window: {
        location: {
          hostname: 'localhost',
          pathname: '/games/club_connect.html',
          search: '',
          hash: '',
        },
        matchMedia: (q) => ({ matches: reduced && q.includes('prefers-reduced-motion: reduce') }),
        addEventListener: () => {},
        localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
        sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      },
      document: {
        readyState: 'loading',
        addEventListener: () => {},
        createElement: makeEl,
        getElementById: (id) => byId.get(id) || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        documentElement: { lang: 'en', style: { setProperty: () => {} } },
      },
      navigator: { userAgent: 'node' },
      console,
      setTimeout: (fn, ms) => {
        const entry = { fn, ms, cleared: false };
        timers.push(entry);
        return entry;
      },
      clearTimeout: (entry) => {
        if (entry) entry.cleared = true;
      },
      URLSearchParams,
    };
    sandbox.globalThis = sandbox.window;
    vm.runInNewContext(FOOTY_UI_JS, sandbox);
    return { FootyUI: sandbox.window.FootyUI, timers, byId, makeEl };
  }

  // Reduced motion skips DOM injection completely
  const rmEnv = createConfettiEnv(true);
  const rmCard = rmEnv.makeEl('div');
  const rmHandle = rmEnv.FootyUI.spawnWinConfetti(rmCard, { id: 'fa-pnp-win-confetti' });
  assert.strictEqual(rmHandle, null, 'spawnWinConfetti must return null under reduced motion');
  assert.strictEqual(
    rmCard.children.length,
    0,
    'spawnWinConfetti must not inject DOM under reduced motion'
  );
  assert.strictEqual(
    rmEnv.timers.length,
    0,
    'spawnWinConfetti must not schedule timers under reduced motion'
  );

  // Normal motion injects confetti and auto-cleans after 1800ms
  const normEnv = createConfettiEnv(false);
  const normCard = normEnv.makeEl('div');
  const handle = normEnv.FootyUI.spawnWinConfetti(normCard, { id: 'fa-pnp-win-confetti' });
  assert.ok(handle && handle.layer, 'spawnWinConfetti must return a layer handle');
  assert.strictEqual(normCard.children.length, 1, 'Confetti layer should be mounted');
  assert.strictEqual(handle.layer.id, 'fa-pnp-win-confetti');
  assert.strictEqual(handle.layer.attrs['aria-hidden'], 'true');
  assert.strictEqual(normEnv.timers.length, 1);
  assert.strictEqual(normEnv.timers[0].ms, 1800, 'Confetti cleanup timer must fire at 1800ms');
  normEnv.timers[0].fn();
  assert.strictEqual(handle.layer.removed, true, 'Confetti layer must be removed after 1800ms');

  console.log('✓ 2. FootyUI.spawnWinConfetti reduced-motion guard and 1800ms cleanup verified');
}

// ── 3. Pass & Play renderResultModal win vs draw vs reduced motion ──
{
  function runPnpResult({ reduced, isDraw }) {
    const confettiCalls = [];
    const byId = new Map();
    const makeEl = (tag) => {
      const el = {
        tagName: String(tag || 'div').toUpperCase(),
        id: '',
        className: '',
        innerHTML: '',
        style: {},
        children: [],
        setAttribute() {},
        appendChild(child) {
          this.children.push(child);
          if (child.id) byId.set(child.id, child);
          return child;
        },
        addEventListener() {},
        querySelector() {
          return this;
        },
        querySelectorAll() {
          return [];
        },
        remove() {
          if (this.id && byId.get(this.id) === this) byId.delete(this.id);
        },
      };
      return el;
    };

    const body = makeEl('body');
    const head = makeEl('head');
    const sandbox = {
      window: null,
      document: {
        readyState: 'complete',
        body,
        head,
        documentElement: { lang: 'en', dataset: {}, getAttribute: () => null },
        activeElement: null,
        createElement: makeEl,
        getElementById: (id) => byId.get(id) || null,
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
        removeEventListener() {},
      },
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
      matchMedia: (q) => ({ matches: reduced && q.includes('prefers-reduced-motion: reduce') }),
      FootyUI: {
        prefersReducedMotion: () => reduced,
        spawnWinConfetti: (el, opts) => {
          confettiCalls.push({ el, opts });
          return { layer: makeEl('div'), cleanup: () => {} };
        },
        trackEvent: () => {},
        playSfx: () => {},
        FootyDialog: {
          open: () => {},
          close: () => {},
        },
      },
      FootyI18n: {
        isSpanish: () => false,
        getLang: () => 'en',
        t: (k) => k,
      },
      console,
      setTimeout: (fn) => {
        void fn;
        return 1;
      },
      clearTimeout: () => {},
      requestAnimationFrame: (fn) => fn(),
      cancelAnimationFrame: () => {},
      Promise,
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;

    vm.runInNewContext(PNP_JS, sandbox);
    const pnp = sandbox.FootyPassAndPlay;
    const adapter = {
      gameId: 'club_connect',
      nameEn: 'Club Connect',
      nameEs: 'Club Connect',
      puzzleLabel: 'Daily Puzzle #42',
      resetForTurn: () => {},
      startMatch: () => {},
      exitToSolo: () => {},
    };
    pnp.startMatch(adapter, {
      p1Name: 'Alex',
      p2Name: 'Sam',
      livesPerPlayer: 3,
      shotClockSeconds: 0,
    });
    if (isDraw) {
      pnp.onMatchEnd();
    } else {
      pnp.onGuessResult({
        isCorrect: true,
        points: 4,
        slotId: 0,
        guess: 'Arsenal',
        boardExhausted: true,
      });
    }
    const modal = byId.get('fa-pnp-result-modal');
    return { html: modal ? modal.innerHTML : '', confettiCalls };
  }

  const winRes = runPnpResult({ reduced: false, isDraw: false });
  assert.ok(winRes.html.includes('is-pnp-win'), 'Decisive win dialog must include is-pnp-win');
  assert.ok(
    !winRes.html.includes('is-pnp-win-static'),
    'Decisive win should animate under normal motion'
  );
  assert.ok(winRes.html.includes('fa-pnp-trophy-crest'), 'Decisive win must render trophy crest');
  assert.strictEqual(winRes.confettiCalls.length, 1, 'Decisive win must invoke spawnWinConfetti');

  const rmWinRes = runPnpResult({ reduced: true, isDraw: false });
  assert.ok(
    rmWinRes.html.includes('is-pnp-win-static'),
    'Reduced-motion win must add is-pnp-win-static'
  );
  assert.ok(
    rmWinRes.html.includes('fa-pnp-trophy-crest'),
    'Reduced-motion win keeps static trophy crest'
  );
  assert.strictEqual(
    rmWinRes.confettiCalls.length,
    0,
    'Reduced-motion win must skip spawnWinConfetti'
  );

  const drawRes = runPnpResult({ reduced: false, isDraw: true });
  assert.ok(!drawRes.html.includes('is-pnp-win'), 'Draw dialog must not include is-pnp-win');
  assert.ok(
    !drawRes.html.includes('fa-pnp-trophy-crest'),
    'Draw dialog must not render trophy crest'
  );
  assert.strictEqual(drawRes.confettiCalls.length, 0, 'Draw must not invoke spawnWinConfetti');

  console.log('✓ 3. Pass & Play decisive win, reduced-motion, and draw celebration rules verified');
}

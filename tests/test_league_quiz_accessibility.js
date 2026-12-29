/**
 * test_league_quiz_accessibility.js
 * Verifies WCAG 2.2 SC 1.4.1 (non-color outcome cues), SC 4.1.2 (ARIA pressed/describedby),
 * SC 4.1.3 (persistent live status region without interrupting focus move), and SC 2.4.3
 * (explicit focus management without load-time focus hijack) in games/league-quiz.js.
 */
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const LEAGUE_QUIZ_CODE = fs.readFileSync(
  path.join(__dirname, '..', 'games', 'league-quiz.js'),
  'utf8'
);

function createQuizHarness({ lang, league, includeSummaryHeading = true, feedbackId = '' }) {
  const focusLog = [];
  let feedbackSnapshotAtFocus = null;

  const makeEl = (name, tag = 'DIV') => {
    const classes = new Set();
    const listeners = {};
    const children = [];
    const attrs = {};
    const el = {
      _name: name,
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      disabled: false,
      dataset: {},
      children,
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      setAttribute(k, v) {
        attrs[k] = String(v);
        if (k === 'id') this.id = String(v);
      },
      getAttribute(k) {
        if (k === 'id') return this.id || null;
        return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
      },
      removeAttribute(k) {
        delete attrs[k];
        if (k === 'id') this.id = '';
      },
      set innerHTML(v) {
        if (v === '') children.length = 0;
      },
      appendChild(c) {
        children.push(c);
        return c;
      },
      querySelectorAll(sel) {
        if (sel === 'button') return children.filter((c) => c.tagName === 'BUTTON');
        if (sel === '.fa-sr-only') {
          return children.filter((c) =>
            String(c.className || '')
              .split(/\s+/)
              .includes('fa-sr-only')
          );
        }
        if (sel === '[aria-hidden="true"]') {
          return children.filter((c) => c.getAttribute('aria-hidden') === 'true');
        }
        return [];
      },
      addEventListener(type, fn) {
        if (!listeners[type]) listeners[type] = [];
        listeners[type].push(fn);
      },
      click() {
        if (this.disabled) return;
        (listeners.click || []).forEach((fn) => fn({ target: this }));
      },
      focus() {
        focusLog.push(name);
        if (name === 'feedbackEl') {
          feedbackSnapshotAtFocus = {
            textContent: feedbackEl.textContent,
            className: feedbackEl.className,
            tabindex: feedbackEl.getAttribute('tabindex'),
            nextDescribedBy: nextBtn.getAttribute('aria-describedby'),
          };
        }
      },
    };
    return el;
  };

  const statusEl = makeEl('statusEl', 'SPAN');
  const scoreEl = makeEl('scoreEl', 'SPAN');
  const promptEl = makeEl('promptEl', 'H3');
  const optionsEl = makeEl('optionsEl', 'DIV');
  const feedbackEl = makeEl('feedbackEl', 'DIV');
  if (feedbackId) feedbackEl.id = feedbackId;
  const nextBtn = makeEl('nextBtn', 'BUTTON');
  const stageEl = makeEl('stageEl', 'DIV');
  const summaryEl = makeEl('summaryEl', 'DIV');
  const summaryHeadingEl = includeSummaryHeading ? makeEl('summaryHeadingEl', 'H3') : null;
  const finalScoreEl = makeEl('finalScoreEl', 'DIV');
  const replayBtn = makeEl('replayBtn', 'BUTTON');

  const rootEl = {
    querySelector(sel) {
      return (
        {
          '[data-quiz-status]': statusEl,
          '[data-quiz-score]': scoreEl,
          '[data-quiz-prompt]': promptEl,
          '[data-quiz-options]': optionsEl,
          '[data-quiz-feedback]': feedbackEl,
          '[data-quiz-next]': nextBtn,
          '[data-quiz-stage]': stageEl,
          '[data-quiz-summary]': summaryEl,
          '[data-quiz-summary-heading]': summaryHeadingEl,
          '[data-quiz-final-score]': finalScoreEl,
          '[data-quiz-replay]': replayBtn,
        }[sel] || null
      );
    },
  };

  const payload = {
    lang,
    league,
    questions: [
      {
        id: 'test-q1',
        prompt: 'Question 1 prompt',
        options: ['Option A', 'Option B', 'Option C', 'Option D'],
        correctIndex: 0,
        explanation: 'Explanation 1.',
      },
      {
        id: 'test-q2',
        prompt: 'Question 2 prompt',
        options: ['Option E', 'Option F', 'Option G', 'Option H'],
        correctIndex: 1,
        explanation: 'Explanation 2.',
      },
    ],
  };
  const dataEl = { textContent: JSON.stringify(payload) };

  const sandbox = {
    window: {
      location: {
        pathname: lang === 'es' ? '/es/ligas/la-liga/' : '/leagues/premier-league/',
      },
      FootyUI: { trackEvent: () => {} },
    },
    document: {
      getElementById(id) {
        if (id === 'fa-league-quiz') return rootEl;
        if (id === 'fa-league-quiz-data') return dataEl;
        return null;
      },
      createElement: (tag) => makeEl(`created-${tag}`, tag),
    },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(LEAGUE_QUIZ_CODE, sandbox);

  return {
    focusLog,
    getFeedbackSnapshotAtFocus: () => feedbackSnapshotAtFocus,
    optionsEl,
    feedbackEl,
    nextBtn,
    stageEl,
    summaryEl,
    replayBtn,
  };
}

// 1. EN, ES, and PT full lifecycle: no load hijack, ARIA states, non-color badges, non-interrupting feedback focus
for (const tc of [
  {
    lang: 'en',
    league: 'Premier League',
    okPrefix: 'Correct!',
    badPrefix: 'Not quite.',
    optionCorrect: 'Correct answer',
    optionSelectedCorrect: 'Your selection, correct',
    optionSelectedIncorrect: 'Your selection, incorrect',
  },
  {
    lang: 'es',
    league: 'La Liga',
    okPrefix: '¡Correcto!',
    badPrefix: 'Incorrecto.',
    optionCorrect: 'Respuesta correcta',
    optionSelectedCorrect: 'Tu selección, correcta',
    optionSelectedIncorrect: 'Tu selección, incorrecta',
  },
  {
    lang: 'pt',
    league: 'Brasileirão',
    okPrefix: 'Correto!',
    badPrefix: 'Quase lá.',
    optionCorrect: 'Resposta correta',
    optionSelectedCorrect: 'Sua seleção, correta',
    optionSelectedIncorrect: 'Sua seleção, incorreta',
  },
]) {
  const h = createQuizHarness({ lang: tc.lang, league: tc.league, includeSummaryHeading: true });

  // Initial load: zero focus calls, live region uses sr-only (never hidden / display:none), deterministic ID
  assert.deepStrictEqual(h.focusLog, [], `${tc.lang}: must not steal focus on initial page load`);
  assert.strictEqual(h.feedbackEl.id, 'fa-league-quiz-feedback');
  assert.strictEqual(h.feedbackEl.getAttribute('tabindex'), '-1');
  assert.strictEqual(h.feedbackEl.textContent, '');
  assert.strictEqual(h.feedbackEl.className, 'sr-only');
  assert.ok(!h.feedbackEl.className.includes('hidden'));
  assert.strictEqual(h.nextBtn.getAttribute('aria-describedby'), null);

  // All 4 option buttons initialize with aria-pressed="false"
  assert.strictEqual(h.optionsEl.children.length, 4);
  assert.ok(
    h.optionsEl.children.every((b) => b.getAttribute('aria-pressed') === 'false'),
    `${tc.lang}: all options must initialize with aria-pressed="false"`
  );

  // Answer Q1 (correct: index 0): buttons disabled, aria-pressed updated, ✓ + localized .fa-sr-only badge
  h.optionsEl.children[0].click();
  assert.ok(h.optionsEl.children.every((b) => b.disabled === true));
  assert.strictEqual(h.optionsEl.children[0].getAttribute('aria-pressed'), 'true');
  for (let i = 1; i < 4; i += 1) {
    assert.strictEqual(h.optionsEl.children[i].getAttribute('aria-pressed'), 'false');
    assert.strictEqual(h.optionsEl.children[i].querySelectorAll('[aria-hidden="true"]').length, 0);
    assert.strictEqual(h.optionsEl.children[i].querySelectorAll('.fa-sr-only').length, 0);
  }
  const q1CorrectIcons = h.optionsEl.children[0].querySelectorAll('[aria-hidden="true"]');
  assert.strictEqual(q1CorrectIcons.length, 1);
  assert.strictEqual(q1CorrectIcons[0].textContent, '✓');
  const q1CorrectSr = h.optionsEl.children[0].querySelectorAll('.fa-sr-only');
  assert.strictEqual(q1CorrectSr.length, 1);
  assert.strictEqual(q1CorrectSr[0].textContent, tc.optionSelectedCorrect);

  // Focus moves to feedbackEl (not nextBtn) AFTER feedback text/classes and aria-describedby are set
  assert.deepStrictEqual(h.focusLog, ['feedbackEl']);
  const q1Snap = h.getFeedbackSnapshotAtFocus();
  assert.ok(
    q1Snap.textContent.startsWith(tc.okPrefix),
    `${tc.lang}: feedback text must be updated before feedbackEl.focus()`
  );
  assert.ok(
    !q1Snap.className.includes('sr-only') && !q1Snap.className.includes('hidden'),
    `${tc.lang}: feedback must be visible before feedbackEl.focus()`
  );
  assert.ok(
    q1Snap.className.includes('focus-visible:outline') &&
      q1Snap.className.includes('focus-visible:outline-accent'),
    `${tc.lang}: feedback must include visible focus ring classes matching promptEl`
  );
  assert.strictEqual(q1Snap.tabindex, '-1');
  assert.strictEqual(q1Snap.nextDescribedBy, 'fa-league-quiz-feedback');
  assert.strictEqual(h.nextBtn.getAttribute('aria-describedby'), 'fa-league-quiz-feedback');

  // Advance to Q2: focus moves to promptEl, feedback clears to sr-only, aria-describedby removed
  h.nextBtn.click();
  assert.deepStrictEqual(h.focusLog, ['feedbackEl', 'promptEl']);
  assert.strictEqual(h.feedbackEl.textContent, '');
  assert.strictEqual(h.feedbackEl.className, 'sr-only');
  assert.strictEqual(h.nextBtn.getAttribute('aria-describedby'), null);
  assert.ok(h.optionsEl.children.every((b) => b.getAttribute('aria-pressed') === 'false'));

  // Answer Q2 (incorrect: index 0 selected, index 1 is correct)
  h.optionsEl.children[0].click();
  assert.deepStrictEqual(h.focusLog, ['feedbackEl', 'promptEl', 'feedbackEl']);
  assert.strictEqual(h.optionsEl.children[0].getAttribute('aria-pressed'), 'true');
  assert.strictEqual(h.optionsEl.children[1].getAttribute('aria-pressed'), 'false');
  assert.strictEqual(h.optionsEl.children[2].getAttribute('aria-pressed'), 'false');
  assert.strictEqual(h.optionsEl.children[3].getAttribute('aria-pressed'), 'false');

  // Selected incorrect option gets ✗ + localized incorrect label
  const q2WrongIcons = h.optionsEl.children[0].querySelectorAll('[aria-hidden="true"]');
  assert.strictEqual(q2WrongIcons.length, 1);
  assert.strictEqual(q2WrongIcons[0].textContent, '✗');
  const q2WrongSr = h.optionsEl.children[0].querySelectorAll('.fa-sr-only');
  assert.strictEqual(q2WrongSr.length, 1);
  assert.strictEqual(q2WrongSr[0].textContent, tc.optionSelectedIncorrect);

  // Unselected correct option gets ✓ + localized correct-answer label
  const q2RightIcons = h.optionsEl.children[1].querySelectorAll('[aria-hidden="true"]');
  assert.strictEqual(q2RightIcons.length, 1);
  assert.strictEqual(q2RightIcons[0].textContent, '✓');
  const q2RightSr = h.optionsEl.children[1].querySelectorAll('.fa-sr-only');
  assert.strictEqual(q2RightSr.length, 1);
  assert.strictEqual(q2RightSr[0].textContent, tc.optionCorrect);

  // Other unselected options have no outcome badges
  for (const i of [2, 3]) {
    assert.strictEqual(h.optionsEl.children[i].querySelectorAll('[aria-hidden="true"]').length, 0);
    assert.strictEqual(h.optionsEl.children[i].querySelectorAll('.fa-sr-only').length, 0);
  }

  const q2Snap = h.getFeedbackSnapshotAtFocus();
  assert.ok(q2Snap.textContent.startsWith(tc.badPrefix));
  assert.strictEqual(q2Snap.nextDescribedBy, 'fa-league-quiz-feedback');

  // Finish quiz: stage hidden, summary shown, focus moves to summaryHeadingEl
  h.nextBtn.click();
  assert.strictEqual(h.stageEl.classList.contains('hidden'), true);
  assert.strictEqual(h.summaryEl.classList.contains('hidden'), false);
  assert.deepStrictEqual(h.focusLog, ['feedbackEl', 'promptEl', 'feedbackEl', 'summaryHeadingEl']);

  // Replay quiz: resets to Q1, removes aria-describedby, resets feedback, and focuses promptEl
  h.replayBtn.click();
  assert.deepStrictEqual(h.focusLog, [
    'feedbackEl',
    'promptEl',
    'feedbackEl',
    'summaryHeadingEl',
    'promptEl',
  ]);
  assert.strictEqual(h.feedbackEl.textContent, '');
  assert.strictEqual(h.feedbackEl.className, 'sr-only');
  assert.strictEqual(h.nextBtn.getAttribute('aria-describedby'), null);
  assert.ok(h.optionsEl.children.every((b) => b.getAttribute('aria-pressed') === 'false'));
}

// 2. Pre-existing feedbackEl ID is preserved and referenced by nextBtn aria-describedby
{
  const h = createQuizHarness({
    lang: 'en',
    league: 'Premier League',
    feedbackId: 'custom-feedback-id',
  });
  assert.strictEqual(h.feedbackEl.id, 'custom-feedback-id');
  h.optionsEl.children[0].click();
  assert.strictEqual(h.nextBtn.getAttribute('aria-describedby'), 'custom-feedback-id');
}

// 3. Summary fallback: if [data-quiz-summary-heading] is absent, focus falls back to [data-quiz-replay]
{
  const h = createQuizHarness({
    lang: 'en',
    league: 'Premier League',
    includeSummaryHeading: false,
  });
  h.optionsEl.children[0].click();
  h.nextBtn.click();
  h.optionsEl.children[1].click();
  h.nextBtn.click();
  assert.deepStrictEqual(h.focusLog, ['feedbackEl', 'promptEl', 'feedbackEl', 'replayBtn']);
}

console.log('✓ test_league_quiz_accessibility.js passed');

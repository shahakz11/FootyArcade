/**
 * test_league_quiz_accessibility.js
 * Verifies WCAG 2.2 SC 4.1.3 (persistent live status region) and SC 2.4.3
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

function createQuizHarness({ lang, league, includeSummaryHeading = true }) {
  const focusLog = [];
  let feedbackSnapshotAtNextFocus = null;

  const makeEl = (name, tag = 'DIV') => {
    const classes = new Set();
    const listeners = {};
    const children = [];
    const el = {
      _name: name,
      tagName: tag.toUpperCase(),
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
      set innerHTML(v) {
        if (v === '') children.length = 0;
      },
      appendChild(c) {
        children.push(c);
        return c;
      },
      querySelectorAll(sel) {
        if (sel === 'button') return children.filter((c) => c.tagName === 'BUTTON');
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
        if (name === 'nextBtn') {
          feedbackSnapshotAtNextFocus = {
            textContent: feedbackEl.textContent,
            className: feedbackEl.className,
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
        options: ['Option A', 'Option B'],
        correctIndex: 0,
        explanation: 'Explanation 1.',
      },
      {
        id: 'test-q2',
        prompt: 'Question 2 prompt',
        options: ['Option C', 'Option D'],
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
    getFeedbackSnapshotAtNextFocus: () => feedbackSnapshotAtNextFocus,
    optionsEl,
    feedbackEl,
    nextBtn,
    stageEl,
    summaryEl,
    replayBtn,
  };
}

// 1. EN, ES, and PT full lifecycle: no load hijack, live region stays mounted, explicit focus transfers
for (const tc of [
  { lang: 'en', league: 'Premier League', okPrefix: 'Correct!', badPrefix: 'Not quite.' },
  { lang: 'es', league: 'La Liga', okPrefix: '¡Correcto!', badPrefix: 'Incorrecto.' },
  { lang: 'pt', league: 'Brasileirão', okPrefix: 'Correto!', badPrefix: 'Quase lá.' },
]) {
  const h = createQuizHarness({ lang: tc.lang, league: tc.league, includeSummaryHeading: true });

  // Initial load: zero focus calls, live region uses sr-only (never hidden / display:none)
  assert.deepStrictEqual(h.focusLog, [], `${tc.lang}: must not steal focus on initial page load`);
  assert.strictEqual(h.feedbackEl.textContent, '');
  assert.strictEqual(h.feedbackEl.className, 'sr-only');
  assert.ok(!h.feedbackEl.className.includes('hidden'));

  // Answer Q1 (correct): buttons disabled, live region populated BEFORE nextBtn.focus()
  h.optionsEl.children[0].click();
  assert.ok(h.optionsEl.children.every((b) => b.disabled === true));
  assert.deepStrictEqual(h.focusLog, ['nextBtn']);
  assert.ok(
    h.getFeedbackSnapshotAtNextFocus().textContent.startsWith(tc.okPrefix),
    `${tc.lang}: feedback text must be updated before nextBtn.focus()`
  );
  assert.ok(
    !h.getFeedbackSnapshotAtNextFocus().className.includes('sr-only') &&
      !h.getFeedbackSnapshotAtNextFocus().className.includes('hidden'),
    `${tc.lang}: feedback must be visible before nextBtn.focus()`
  );

  // Advance to Q2: focus moves to promptEl, feedback clears to sr-only
  h.nextBtn.click();
  assert.deepStrictEqual(h.focusLog, ['nextBtn', 'promptEl']);
  assert.strictEqual(h.feedbackEl.textContent, '');
  assert.strictEqual(h.feedbackEl.className, 'sr-only');

  // Answer Q2 (incorrect): localized incorrect label + focus moves to nextBtn
  h.optionsEl.children[0].click();
  assert.deepStrictEqual(h.focusLog, ['nextBtn', 'promptEl', 'nextBtn']);
  assert.ok(h.getFeedbackSnapshotAtNextFocus().textContent.startsWith(tc.badPrefix));

  // Finish quiz: stage hidden, summary shown, focus moves to summaryHeadingEl
  h.nextBtn.click();
  assert.strictEqual(h.stageEl.classList.contains('hidden'), true);
  assert.strictEqual(h.summaryEl.classList.contains('hidden'), false);
  assert.deepStrictEqual(h.focusLog, ['nextBtn', 'promptEl', 'nextBtn', 'summaryHeadingEl']);

  // Replay quiz: resets to Q1 and focuses promptEl
  h.replayBtn.click();
  assert.deepStrictEqual(h.focusLog, [
    'nextBtn',
    'promptEl',
    'nextBtn',
    'summaryHeadingEl',
    'promptEl',
  ]);
}

// 2. Summary fallback: if [data-quiz-summary-heading] is absent, focus falls back to [data-quiz-replay]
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
  assert.deepStrictEqual(h.focusLog, ['nextBtn', 'promptEl', 'nextBtn', 'replayBtn']);
}

console.log('✓ test_league_quiz_accessibility.js passed');

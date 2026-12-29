/**
 * Playmaker Competition Quiz Widget (15-Question Interactive Block)
 * Reads deterministic Transfermarkt-verified questions from #fa-league-quiz-data
 * and renders an accessible, zero-sign-up interactive quiz below the hero launcher.
 */
(function initPlaymakerLeagueQuiz() {
  const root = document.getElementById('fa-league-quiz');
  const dataEl = document.getElementById('fa-league-quiz-data');
  if (!root || !dataEl) return;

  let payload;
  try {
    payload = JSON.parse(dataEl.textContent || '{}');
  } catch {
    return;
  }

  const questions = Array.isArray(payload.questions) ? payload.questions : [];
  if (questions.length === 0) return;

  const QUIZ_LABELS = {
    en: {
      questionOf: 'Question',
      of: 'of',
      score: 'Score',
      correct: 'Correct!',
      incorrect: 'Not quite.',
      next: 'Next Question',
      finish: 'See Final Score',
      replay: 'Play Again',
      finishedTitle: 'Quiz Complete',
      finishedSub: 'All answers verified against official Transfermarkt records.',
    },
    es: {
      questionOf: 'Pregunta',
      of: 'de',
      score: 'Puntuación',
      correct: '¡Correcto!',
      incorrect: 'Incorrecto.',
      next: 'Siguiente Pregunta',
      finish: 'Ver Resultado Final',
      replay: 'Jugar de Nuevo',
      finishedTitle: 'Quiz Completado',
      finishedSub: 'Respuestas verificadas con registros oficiales de Transfermarkt.',
    },
    pt: {
      questionOf: 'Pergunta',
      of: 'de',
      score: 'Pontuação',
      correct: 'Correto!',
      incorrect: 'Quase lá.',
      next: 'Próxima Pergunta',
      finish: 'Ver Resultado Final',
      replay: 'Jogar Novamente',
      finishedTitle: 'Quiz Concluído',
      finishedSub: 'Todas as respostas verificadas nos registros oficiais do Transfermarkt.',
    },
  };
  const resolveQuizLocale = () => {
    const raw =
      payload.lang ||
      window.FootyI18n?.getLang?.() ||
      document.documentElement?.lang ||
      (String(window.location?.pathname || '').match(/^\/([a-z]{2})(?:\/|$)/i)?.[1] ?? '');
    const code = String(raw || '')
      .trim()
      .toLowerCase()
      .slice(0, 2);
    return QUIZ_LABELS[code] ? code : 'en';
  };
  const locale = resolveQuizLocale();
  const normalizeSlug = (raw) => {
    const s = String(raw || '')
      .trim()
      .toLowerCase();
    if (!s) return '';
    return s === 'mundial' ? 'world-cup' : s;
  };
  const resolveLeagueId = () => {
    const fromMeta = normalizeSlug(window.FootyUI?.getActiveGameMetadata?.()?.league_id);
    if (fromMeta) return fromMeta;
    const pathMatch = String(window.location?.pathname || '').match(
      /(?:^|\/)(?:(?:es|pt)\/ligas|leagues)\/([a-z0-9-]+)/i
    );
    if (pathMatch?.[1]) return normalizeSlug(pathMatch[1]);
    const qIdMatch = String(questions[0]?.id || '').match(/^([a-z0-9-]+)-q\d+$/i);
    if (qIdMatch?.[1]) return normalizeSlug(qIdMatch[1]);
    return normalizeSlug(
      String(payload.league || '')
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '')
    );
  };
  const leagueId = resolveLeagueId();
  const labels = QUIZ_LABELS[locale] || QUIZ_LABELS.en;

  let idx = 0;
  let score = 0;
  let answered = false;
  let startTracked = false;

  const statusEl = root.querySelector('[data-quiz-status]');
  const scoreEl = root.querySelector('[data-quiz-score]');
  const promptEl = root.querySelector('[data-quiz-prompt]');
  const optionsEl = root.querySelector('[data-quiz-options]');
  const feedbackEl = root.querySelector('[data-quiz-feedback]');
  const nextBtn = root.querySelector('[data-quiz-next]');
  const stageEl = root.querySelector('[data-quiz-stage]');
  const summaryEl = root.querySelector('[data-quiz-summary]');
  const summaryHeadingEl = root.querySelector('[data-quiz-summary-heading]');
  const finalScoreEl = root.querySelector('[data-quiz-final-score]');
  const replayBtn = root.querySelector('[data-quiz-replay]');

  if (!statusEl || !scoreEl || !promptEl || !optionsEl || !feedbackEl || !nextBtn) return;

  function focusElement(el) {
    if (el && typeof el.focus === 'function') {
      el.focus();
    }
  }

  function renderQuestion(moveFocus = false) {
    const q = questions[idx];
    answered = false;
    if (stageEl) stageEl.classList.remove('hidden');
    if (summaryEl) summaryEl.classList.add('hidden');

    statusEl.textContent = `${labels.questionOf} ${idx + 1} ${labels.of} ${questions.length}`;
    scoreEl.textContent = `${labels.score}: ${score}/${questions.length}`;
    promptEl.textContent = q.prompt;
    feedbackEl.textContent = '';
    feedbackEl.className = 'sr-only';
    nextBtn.classList.add('hidden');
    nextBtn.textContent = idx === questions.length - 1 ? labels.finish : labels.next;

    optionsEl.innerHTML = '';
    q.options.forEach((optText, optIdx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'w-full text-left px-4 py-3 rounded-xl border border-white/10 bg-black/30 hover:border-accent/60 hover:bg-white/5 text-sm font-medium text-on-background transition-all flex items-center justify-between gap-3';
      btn.dataset.optIdx = String(optIdx);

      const spanText = document.createElement('span');
      spanText.textContent = optText;
      const spanKey = document.createElement('span');
      spanKey.className = 'font-mono text-xs text-on-surface-variant shrink-0';
      spanKey.textContent = String.fromCharCode(65 + optIdx);

      btn.appendChild(spanText);
      btn.appendChild(spanKey);

      btn.addEventListener('click', () => handleAnswer(optIdx));
      optionsEl.appendChild(btn);
    });

    if (moveFocus) {
      focusElement(promptEl);
    }
  }

  function handleAnswer(selectedIdx) {
    if (answered) return;
    answered = true;
    if (!startTracked) {
      startTracked = true;
      window.FootyUI?.trackEvent?.('league_quiz_start', {
        league_id: leagueId,
        locale,
        question_count: questions.length,
        extraDetails: `surface: league_quiz | league: ${leagueId}`,
      });
    }
    const q = questions[idx];
    const isCorrect = selectedIdx === q.correctIndex;
    if (isCorrect) score += 1;
    scoreEl.textContent = `${labels.score}: ${score}/${questions.length}`;

    const buttons = optionsEl.querySelectorAll('button');
    buttons.forEach((btn, i) => {
      btn.disabled = true;
      btn.classList.remove('hover:border-accent/60', 'hover:bg-white/5');
      if (i === q.correctIndex) {
        btn.classList.add('border-accent', 'bg-accent/15', 'text-on-background');
      } else if (i === selectedIdx && !isCorrect) {
        btn.classList.add('border-rose-400/70', 'bg-rose-500/15', 'text-on-surface-variant');
      } else {
        btn.classList.add('opacity-60');
      }
    });

    if (isCorrect) {
      feedbackEl.className =
        'rounded-xl p-3 text-sm leading-relaxed border border-accent/40 bg-accent/10 text-on-background';
      feedbackEl.textContent = `${labels.correct} ${q.explanation}`;
    } else {
      feedbackEl.className =
        'rounded-xl p-3 text-sm leading-relaxed border border-rose-400/40 bg-rose-500/10 text-on-background';
      feedbackEl.textContent = `${labels.incorrect} ${q.explanation}`;
    }
    nextBtn.classList.remove('hidden');
    focusElement(nextBtn);
  }

  function showSummary() {
    if (stageEl) stageEl.classList.add('hidden');
    if (summaryEl) summaryEl.classList.remove('hidden');
    if (finalScoreEl) {
      finalScoreEl.textContent = `${score} / ${questions.length}`;
    }
    focusElement(summaryHeadingEl || replayBtn);
    window.FootyUI?.trackEvent?.('league_quiz_complete', {
      league_id: leagueId,
      locale,
      score,
      maxScore: questions.length,
      question_count: questions.length,
      extraDetails: `surface: league_quiz | league: ${leagueId}`,
    });
  }

  nextBtn.addEventListener('click', () => {
    if (idx + 1 < questions.length) {
      idx += 1;
      renderQuestion(true);
    } else {
      showSummary();
    }
  });

  if (replayBtn) {
    replayBtn.addEventListener('click', () => {
      window.FootyUI?.trackEvent?.('league_quiz_replay', {
        league_id: leagueId,
        locale,
        score,
        maxScore: questions.length,
        question_count: questions.length,
        extraDetails: `surface: league_quiz | league: ${leagueId}`,
      });
      idx = 0;
      score = 0;
      startTracked = false;
      renderQuestion(true);
    });
  }

  renderQuestion(false);
})();

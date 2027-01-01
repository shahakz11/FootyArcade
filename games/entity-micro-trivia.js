/**
 * Playmaker Entity & Honours Inline Micro-Trivia Widget
 *
 * Reads a deterministic, verified JSON answer pool from #fa-entity-micro-trivia-data
 * and provides an above-the-fold, zero-sign-up 5-player naming challenge backed by
 * FootyDropdown-compatible fuzzy matching (accents, typos, aliases) with zero network calls.
 */
(function initPlaymakerEntityMicroTrivia(globalScope) {
  'use strict';

  const SPECIAL_CHAR_MAP = {
    ß: 'ss',
    ø: 'o',
    ð: 'd',
    đ: 'd',
    ł: 'l',
    þ: 'th',
    æ: 'ae',
    œ: 'oe',
    ı: 'i',
  };

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/[ßøðđłþæœı]/g, (ch) => SPECIAL_CHAR_MAP[ch] || ch)
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function editDistance(a, b) {
    if (a === b) return 0;
    const al = a.length;
    const bl = b.length;
    if (!al) return bl;
    if (!bl) return al;
    const prev = new Array(bl + 1);
    const curr = new Array(bl + 1);
    for (let j = 0; j <= bl; j++) prev[j] = j;
    for (let i = 1; i <= al; i++) {
      curr[0] = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= bl; j++) {
        const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
        let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        if (
          i > 1 &&
          j > 1 &&
          ca === b.charCodeAt(j - 2) &&
          a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
        ) {
          val = Math.min(val, prev[j - 2] + 1);
        }
        curr[j] = val;
      }
      for (let j = 0; j <= bl; j++) prev[j] = curr[j];
    }
    return prev[bl];
  }

  function buildPoolEntries(payload) {
    const rawAnswers = Array.isArray(payload.answers) ? payload.answers : [];
    const extraPool = Array.isArray(payload.pool) ? payload.pool : [];
    const seen = new Set();
    const entries = [];

    const addEntry = (name, hint, aliases) => {
      const cleanName = String(name || '').trim();
      const norm = normalizeText(cleanName);
      if (!cleanName || !norm || seen.has(norm)) return;
      seen.add(norm);
      const words = norm.split(' ').filter(Boolean);
      const aliasList = [];
      if (Array.isArray(aliases)) {
        aliases.forEach((al) => {
          const an = normalizeText(al);
          if (an && an !== norm) aliasList.push({ raw: String(al).trim(), norm: an });
        });
      }
      entries.push({
        name: cleanName,
        hint: String(hint || '').trim(),
        norm,
        words,
        aliases: aliasList,
      });
    };

    rawAnswers.forEach((item) => {
      if (typeof item === 'string') {
        addEntry(item, '', []);
      } else if (item && typeof item === 'object') {
        addEntry(item.n || item.name, item.h || item.hint, item.a || item.aliases);
      }
    });

    extraPool.forEach((item) => {
      if (typeof item === 'string') {
        addEntry(item, '', []);
      } else if (item && typeof item === 'object') {
        addEntry(item.n || item.name, item.h || item.hint, item.a || item.aliases);
      }
    });

    return entries;
  }

  /**
   * Matches a query against the verified pool using FootyDropdown-compatible tiers:
   *  - Tier 1: exact normalized name, exact word, or exact alias
   *  - Tier 2: prefix match on full name, word, or alias
   *  - Tier 3: substring match
   *  - Tier 4: fuzzy typo match (Damerau-Levenshtein distance <= 1 for short / <= 2 for >= 5 chars)
   */
  function matchPlayers(entries, query, options) {
    const opts = options || {};
    const maxResults = typeof opts.maxResults === 'number' ? opts.maxResults : 8;
    const fuzzyStrictThreshold =
      typeof opts.fuzzyStrictThreshold === 'number' ? opts.fuzzyStrictThreshold : 5;
    const normQ = normalizeText(query);
    if (!normQ) return [];

    const qTokens = normQ.split(' ').filter(Boolean);
    const matches = [];

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      let tier = 99;
      let dist = 99;

      if (
        entry.norm === normQ ||
        entry.words.indexOf(normQ) !== -1 ||
        entry.aliases.some((al) => al.norm === normQ)
      ) {
        tier = 1;
        dist = 0;
      } else if (
        entry.norm.startsWith(normQ) ||
        entry.words.some((w) => w.startsWith(normQ)) ||
        entry.aliases.some((al) => al.norm.startsWith(normQ))
      ) {
        tier = 2;
        dist = 0;
      } else if (
        entry.norm.includes(normQ) ||
        entry.aliases.some((al) => al.norm.includes(normQ))
      ) {
        tier = 3;
        dist = 0;
      } else if (normQ.length >= 3) {
        const maxDist = normQ.length >= fuzzyStrictThreshold ? 2 : 1;
        let bestD = 99;
        const fullD = editDistance(normQ, entry.norm);
        if (fullD < bestD) bestD = fullD;
        for (let w = 0; w < entry.words.length; w++) {
          const word = entry.words[w];
          if (Math.abs(word.length - normQ.length) <= maxDist) {
            const wd = editDistance(normQ, word);
            if (wd < bestD) bestD = wd;
          }
        }
        for (let a = 0; a < entry.aliases.length; a++) {
          const alNorm = entry.aliases[a].norm;
          if (Math.abs(alNorm.length - normQ.length) <= maxDist) {
            const ad = editDistance(normQ, alNorm);
            if (ad < bestD) bestD = ad;
          }
        }
        if (qTokens.length >= 2 && entry.words.length >= 2) {
          const allTokensClose = qTokens.every((qt) =>
            entry.words.some((ew) => {
              const lim = qt.length >= fuzzyStrictThreshold ? 2 : 1;
              return ew.startsWith(qt) || editDistance(qt, ew) <= lim;
            })
          );
          if (allTokensClose && bestD > 1) {
            bestD = 1;
          }
        }
        if (bestD <= maxDist) {
          tier = 4;
          dist = bestD;
        }
      }

      if (tier < 99) {
        matches.push({ entry, tier, dist, idx: i });
      }
    }

    matches.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier;
      if (a.dist !== b.dist) return a.dist - b.dist;
      return a.idx - b.idx;
    });

    return matches.slice(0, maxResults).map((m) => m.entry);
  }

  function getLabels(lang) {
    if (lang === 'es') {
      return {
        correct: '¡Correcto!',
        duplicate: 'Ya acertaste a este jugador.',
        notFound: 'No está en el registro verificado de este reto. Prueba otro nombre.',
        revealed: 'Respuestas verificadas reveladas.',
        completedTitle: '¡Reto Completado!',
        completedSub: 'Has demostrado tu nivel. Ahora salta al arcade diario gratis.',
        revealedTitle: 'Respuestas Verificadas',
        revealedSub: 'Revisa los nombres verificados y prueba los modos diarios completos.',
        progressOf: 'de',
        found: 'acertados',
        revealBtn: 'Revelar respuestas',
        resetBtn: 'Jugar de nuevo',
        alreadyUsed: 'Acertado',
        emptyPrompt: 'Escribe el nombre de un jugador para empezar.',
      };
    }
    if (lang === 'pt') {
      return {
        correct: 'Correto!',
        duplicate: 'Você já acertou este jogador.',
        notFound: 'Não consta no registro verificado deste desafio. Tente outro nome.',
        revealed: 'Respostas verificadas reveladas.',
        completedTitle: 'Desafio Concluído!',
        completedSub: 'Mandou bem! Agora avance para os modos diários gratuitos.',
        revealedTitle: 'Respostas Verificadas',
        revealedSub: 'Confira os nomes verificados e jogue os modos diários completos.',
        progressOf: 'de',
        found: 'acertados',
        revealBtn: 'Revelar respostas',
        resetBtn: 'Jogar novamente',
        alreadyUsed: 'Acertado',
        emptyPrompt: 'Digite o nome de um jogador para começar.',
      };
    }
    return {
      correct: 'Correct!',
      duplicate: 'You already named that player.',
      notFound: 'Not in the verified pool for this challenge. Try another player.',
      revealed: 'Verified sample answers revealed.',
      completedTitle: 'Challenge Complete!',
      completedSub: 'Great work. Jump straight into the full daily arcade with zero sign-up.',
      revealedTitle: 'Verified Answers',
      revealedSub: 'Review the verified answers below and jump into the daily arcade.',
      progressOf: 'of',
      found: 'named',
      revealBtn: 'Reveal answers',
      resetBtn: 'Play again',
      alreadyUsed: 'Named',
      emptyPrompt: 'Type a player name to start.',
    };
  }

  const honoursShardCache = new Map();

  function focusElementSafely(el) {
    if (!el || typeof el.focus !== 'function') return;
    try {
      el.focus({ preventScroll: true });
    } catch {
      el.focus();
    }
  }

  function formatHonourTags(flags, lang) {
    const raw = String(flags || '');
    const isEs = lang === 'es' || lang === true;
    const isPt = lang === 'pt';
    const tags = [];
    if (raw.includes('u')) tags.push('UCL');
    if (raw.includes('w')) tags.push(isPt ? 'Copa do Mundo' : isEs ? 'Mundial' : 'World Cup');
    if (raw.includes('b')) tags.push(isPt ? 'Bola de Ouro' : isEs ? 'Balón de Oro' : "Ballon d'Or");
    return tags.length ? tags.join(' · ') : '—';
  }

  function createHonoursRowElement(doc, item, rank, lang) {
    const isEs = lang === 'es' || lang === true;
    const isPt = lang === 'pt';
    const tr = doc.createElement('tr');
    tr.setAttribute('data-nation', item.nat || '');

    const rankTd = doc.createElement('td');
    rankTd.textContent = `#${rank}`;
    tr.appendChild(rankTd);

    const nameTd = doc.createElement('td');
    nameTd.textContent = item.n || '';
    tr.appendChild(nameTd);

    const natTd = doc.createElement('td');
    natTd.textContent = isPt
      ? item.natPt || item.nat || ''
      : isEs
        ? item.natEs || item.nat || ''
        : item.nat || '';
    tr.appendChild(natTd);

    const clubsTd = doc.createElement('td');
    const clubsText = Array.isArray(item.c) ? item.c.join(', ') : String(item.c || '');
    clubsTd.textContent = clubsText || '—';
    tr.appendChild(clubsTd);

    const honoursTd = doc.createElement('td');
    honoursTd.className = 'fa-accent-amber';
    honoursTd.textContent = formatHonourTags(item.h, isPt ? 'pt' : isEs ? 'es' : 'en');
    tr.appendChild(honoursTd);

    return tr;
  }

  function fetchHonoursShard(shardUrl, fetchFn, cache) {
    if (!shardUrl || typeof fetchFn !== 'function') {
      return Promise.resolve(null);
    }
    if (cache.has(shardUrl)) {
      return cache.get(shardUrl);
    }
    const promise = Promise.resolve()
      .then(() => fetchFn(shardUrl))
      .then((res) => {
        if (!res || !res.ok) {
          throw new Error(`Honours shard fetch failed (${res ? res.status : 'no response'})`);
        }
        return res.json();
      })
      .then((data) => {
        if (!data || !Array.isArray(data.items)) {
          throw new Error('Invalid honours shard payload');
        }
        return data.items;
      })
      .catch(() => {
        cache.delete(shardUrl);
        return null;
      });
    cache.set(shardUrl, promise);
    return promise;
  }

  function initHonoursTableFilter(doc, options) {
    const opts = options || {};
    const fetchFn =
      opts.fetch ||
      (typeof globalScope.fetch === 'function' ? globalScope.fetch.bind(globalScope) : null);
    const cache = opts.cache || honoursShardCache;
    const filterGroups = doc.querySelectorAll('[data-honours-filters]');

    filterGroups.forEach((group) => {
      const targetId = group.getAttribute('data-honours-filters');
      const tbody = doc.querySelector(`[data-honours-tbody="${targetId}"]`);
      const countEl = doc.querySelector(`[data-honours-count="${targetId}"]`);
      const totalEl = doc.querySelector(`[data-honours-total="${targetId}"]`);
      const loadMoreBtn = doc.querySelector(`[data-honours-load-more="${targetId}"]`);
      const loadMoreWrap = doc.querySelector(`[data-honours-load-more-wrap="${targetId}"]`);
      if (!tbody) return;

      const staticRows = Array.from(tbody.querySelectorAll('tr[data-nation]'));
      const buttons = Array.from(group.querySelectorAll('button[data-filter-nation]'));
      if (!staticRows.length || !buttons.length) return;

      const shardUrl =
        typeof tbody.getAttribute === 'function' ? tbody.getAttribute('data-honours-src') : null;
      const pageSizeAttr =
        typeof tbody.getAttribute === 'function'
          ? Number(tbody.getAttribute('data-honours-page-size'))
          : NaN;
      const pageSize = Number.isFinite(pageSizeAttr) && pageSizeAttr > 0 ? pageSizeAttr : 50;
      const langAttr =
        typeof tbody.getAttribute === 'function' ? tbody.getAttribute('data-honours-lang') : '';
      const resolvedLang = (langAttr || doc.documentElement?.lang || 'en').toLowerCase();
      const isPt = resolvedLang.startsWith('pt');
      const isEs = !isPt && resolvedLang.startsWith('es');
      const rowLang = isPt ? 'pt' : isEs ? 'es' : 'en';
      const statusEl =
        countEl && typeof countEl.closest === 'function'
          ? countEl.closest('[role="status"]') || countEl.parentNode || null
          : countEl?.parentNode || null;

      let selectedNation = 'ALL';
      let visibleLimit = pageSize;
      let renderedCount = staticRows.length;
      let shardItems = null;
      let shardHydrated = false;
      let requestSeq = 0;
      let errorEl = null;

      function setLoadMoreBusy(isBusy) {
        if (!loadMoreBtn) return;
        if (isBusy) {
          if (typeof loadMoreBtn.setAttribute === 'function') {
            loadMoreBtn.setAttribute('aria-busy', 'true');
          }
        } else if (typeof loadMoreBtn.removeAttribute === 'function') {
          loadMoreBtn.removeAttribute('aria-busy');
        } else if (typeof loadMoreBtn.setAttribute === 'function') {
          loadMoreBtn.setAttribute('aria-busy', 'false');
        }
      }

      function clearHonoursError() {
        if (!errorEl) return;
        errorEl.textContent = '';
        if (typeof errorEl.remove === 'function') {
          errorEl.remove();
          errorEl = null;
        } else if (statusEl && typeof statusEl.removeChild === 'function') {
          statusEl.removeChild(errorEl);
          errorEl = null;
        }
      }

      function showHonoursError() {
        if (!statusEl) return;
        if (!errorEl) {
          errorEl = doc.createElement('span');
          errorEl.setAttribute('data-honours-error', targetId);
          errorEl.className = 'text-error font-semibold';
          statusEl.appendChild(errorEl);
        }
        errorEl.textContent = isPt
          ? ' · Não foi possível carregar mais linhas. Tente novamente.'
          : isEs
            ? ' · No se pudieron cargar más filas. Inténtalo de nuevo.'
            : ' · Could not load more rows. Try again.';
      }

      function showLoadMoreRetry() {
        const container = loadMoreWrap || loadMoreBtn;
        if (loadMoreBtn) {
          loadMoreBtn.textContent = isPt
            ? 'Tentar carregar mais'
            : isEs
              ? 'Reintentar cargar más'
              : 'Retry loading more';
          if (loadMoreBtn.classList) {
            loadMoreBtn.classList.remove('hidden');
          }
        }
        if (container && container.classList) {
          container.classList.remove('hidden');
        }
        showHonoursError();
      }

      function updateChipButtons(activeBtn) {
        buttons.forEach((b) => {
          const active = b === activeBtn;
          b.setAttribute('aria-pressed', active ? 'true' : 'false');
          b.classList.toggle('bg-accent', active);
          b.classList.toggle('text-black', active);
          b.classList.toggle('border-accent', active);
          b.classList.toggle('font-bold', active);
          b.classList.toggle('bg-surface-container', !active);
          b.classList.toggle('text-on-surface-variant', !active);
          b.classList.toggle('border-white/10', !active);
          b.classList.toggle('hover:text-on-background', !active);
          b.classList.toggle('hover:border-white/25', !active);
        });
      }

      function updateLoadMoreControl(remaining, firstAppendedRow) {
        const container = loadMoreWrap || loadMoreBtn;
        if (!loadMoreBtn) return;
        if (remaining > 0) {
          const nextBatch = Math.min(pageSize, remaining);
          loadMoreBtn.textContent = isPt
            ? `Mostrar mais ${nextBatch}`
            : isEs
              ? `Mostrar ${nextBatch} más`
              : `Show ${nextBatch} more`;
          if (container && container.classList) {
            container.classList.remove('hidden');
          }
          if (loadMoreBtn.classList) {
            loadMoreBtn.classList.remove('hidden');
          }
        } else {
          const activeEl = doc.activeElement;
          const focusWasInsideLoadMore = Boolean(
            activeEl &&
            (activeEl === loadMoreBtn ||
              activeEl === loadMoreWrap ||
              (loadMoreWrap &&
                typeof loadMoreWrap.contains === 'function' &&
                loadMoreWrap.contains(activeEl)))
          );
          if (focusWasInsideLoadMore) {
            let focusTarget = firstAppendedRow || null;
            if (focusTarget) {
              if (typeof focusTarget.setAttribute === 'function') {
                focusTarget.setAttribute('tabindex', '-1');
              }
            } else {
              const scrollRegion =
                typeof tbody.closest === 'function'
                  ? tbody.closest('.fa-scroll-region[tabindex="0"]')
                  : null;
              const activeFilterBtn =
                buttons.find(
                  (b) =>
                    typeof b.getAttribute === 'function' &&
                    b.getAttribute('aria-pressed') === 'true'
                ) ||
                buttons[0] ||
                null;
              focusTarget = scrollRegion || activeFilterBtn;
            }
            focusElementSafely(focusTarget);
          }
          if (container && container.classList) {
            container.classList.add('hidden');
          }
          if (loadMoreBtn.classList) {
            loadMoreBtn.classList.add('hidden');
          }
        }
      }

      function filterStaticRows(selected) {
        let visible = 0;
        staticRows.forEach((row) => {
          const nat = row.getAttribute('data-nation') || '';
          const show = selected === 'ALL' || nat === selected;
          row.classList.toggle('hidden', !show);
          if (show) visible += 1;
        });
        renderedCount = visible;
        if (countEl) {
          countEl.textContent = String(visible);
        }
        if (totalEl) {
          totalEl.textContent = String(visible);
        }
        updateLoadMoreControl(0);
      }

      function renderShardWindow(items, { appendOnly = false } = {}) {
        const filtered =
          selectedNation === 'ALL'
            ? items
            : items.filter((item) => (item.nat || '') === selectedNation);
        const targetCount = Math.min(visibleLimit, filtered.length);
        const startIdx = appendOnly && renderedCount <= targetCount ? renderedCount : 0;

        if (startIdx === 0) {
          tbody.innerHTML = '';
        }

        const frag =
          typeof doc.createDocumentFragment === 'function' ? doc.createDocumentFragment() : null;
        let firstAppendedRow = null;
        for (let i = startIdx; i < targetCount; i += 1) {
          const rowEl = createHonoursRowElement(doc, filtered[i], i + 1, rowLang);
          if (appendOnly && firstAppendedRow === null) {
            firstAppendedRow = rowEl;
          }
          if (frag) {
            frag.appendChild(rowEl);
          } else {
            tbody.appendChild(rowEl);
          }
        }
        if (frag && targetCount > startIdx) {
          tbody.appendChild(frag);
        }

        renderedCount = targetCount;
        shardHydrated = true;
        if (countEl) {
          countEl.textContent = String(renderedCount);
        }
        if (totalEl) {
          totalEl.textContent = String(filtered.length);
        }
        updateLoadMoreControl(Math.max(0, filtered.length - renderedCount), firstAppendedRow);
      }

      function ensureShardThen(onReady, onFallback) {
        if (shardItems) {
          onReady(shardItems);
          return Promise.resolve(shardItems);
        }
        const seq = ++requestSeq;
        return fetchHonoursShard(shardUrl, fetchFn, cache).then((items) => {
          if (seq !== requestSeq) return items;
          if (!items) {
            onFallback();
            return null;
          }
          shardItems = items;
          onReady(items);
          return items;
        });
      }

      buttons.forEach((btn) => {
        btn.addEventListener('click', () => {
          const selected = btn.getAttribute('data-filter-nation') || 'ALL';
          selectedNation = selected;
          visibleLimit = pageSize;
          setLoadMoreBusy(false);
          clearHonoursError();
          updateChipButtons(btn);

          if (!shardUrl) {
            filterStaticRows(selected);
            return;
          }

          ensureShardThen(
            (items) => {
              renderShardWindow(items, { appendOnly: false });
            },
            () => {
              filterStaticRows(selected);
            }
          );
        });
      });

      if (loadMoreBtn && shardUrl) {
        loadMoreBtn.addEventListener('click', () => {
          const nextLimit = visibleLimit + pageSize;
          const canAppend =
            shardHydrated || (selectedNation === 'ALL' && renderedCount === staticRows.length);
          setLoadMoreBusy(true);
          ensureShardThen(
            (items) => {
              setLoadMoreBusy(false);
              clearHonoursError();
              visibleLimit = nextLimit;
              renderShardWindow(items, { appendOnly: canAppend });
            },
            () => {
              setLoadMoreBusy(false);
              showLoadMoreRetry();
            }
          );
        });
      }
    });
  }

  function mountWidget(doc, win) {
    const root = doc.getElementById('fa-entity-micro-trivia');
    const dataEl = doc.getElementById('fa-entity-micro-trivia-data');
    if (!root || !dataEl) return null;

    let payload;
    try {
      payload = JSON.parse(dataEl.textContent || '{}');
    } catch {
      return null;
    }

    const entries = buildPoolEntries(payload);
    if (!entries.length) return null;

    const lang = payload.lang || 'en';
    const labels = getLabels(lang);
    const targetCount = Math.min(Number(payload.targetCount) || 5, entries.length);

    const inputEl = root.querySelector('[data-mt-input]');
    const listEl = root.querySelector('[data-mt-list]');
    const submitBtn = root.querySelector('[data-mt-submit]');
    const revealBtn = root.querySelector('[data-mt-reveal]');
    const resetBtn = root.querySelector('[data-mt-reset]');
    const progressFill = root.querySelector('[data-mt-progress-fill]');
    const progressLabel = root.querySelector('[data-mt-progress-label]');
    const slotsEl = root.querySelector('[data-mt-slots]');
    const feedbackEl = root.querySelector('[data-mt-feedback]');
    const completionEl = root.querySelector('[data-mt-completion]');
    const completionTitle = root.querySelector('[data-mt-completion-title]');
    const completionSub = root.querySelector('[data-mt-completion-sub]');

    if (!inputEl || !listEl || !slotsEl || !feedbackEl) return null;

    const foundSet = new Set();
    const foundEntries = [];
    let currentSuggestions = [];
    let activeIdx = -1;
    let finished = false;
    let startTracked = false;

    function track(eventName, extra) {
      win.FootyUI?.trackEvent?.(
        eventName,
        Object.assign(
          {
            entity_type: payload.entityType || 'entity',
            entity_slug: payload.entitySlug || '',
            locale: lang,
            score: foundEntries.length,
            maxScore: targetCount,
          },
          extra || {}
        )
      );
    }

    function setFeedback(text, tone) {
      feedbackEl.textContent = text;
      feedbackEl.className = 'text-xs font-medium rounded-lg px-3 py-2 border transition-colors';
      if (!text) {
        feedbackEl.classList.add('sr-only');
        return;
      }
      if (tone === 'success') {
        feedbackEl.classList.add('border-accent/40', 'bg-accent/10', 'text-on-background');
      } else if (tone === 'warn') {
        feedbackEl.classList.add('border-amber-400/40', 'bg-amber-500/10', 'text-on-background');
      } else {
        feedbackEl.classList.add('border-rose-400/40', 'bg-rose-500/10', 'text-on-background');
      }
    }

    function closeDropdown() {
      currentSuggestions = [];
      activeIdx = -1;
      listEl.innerHTML = '';
      listEl.classList.add('hidden');
      inputEl.setAttribute('aria-expanded', 'false');
      inputEl.removeAttribute('aria-activedescendant');
    }

    function renderProgressAndSlots(revealedList) {
      const count = foundEntries.length;
      const pct = Math.round((count / targetCount) * 100);
      if (progressFill) {
        progressFill.style.width = `${pct}%`;
      }
      if (progressLabel) {
        progressLabel.textContent = `${count} / ${targetCount} ${labels.found}`;
      }

      slotsEl.innerHTML = '';
      for (let i = 0; i < targetCount; i++) {
        const pill = doc.createElement('div');
        const entry = foundEntries[i];
        const revealed = !entry && revealedList ? revealedList[i - foundEntries.length] : null;
        if (entry) {
          pill.className =
            'rounded-xl px-3 py-2 border border-accent/40 bg-accent/10 text-left flex flex-col justify-center min-h-[44px]';
          const nameSpan = doc.createElement('span');
          nameSpan.className = 'font-title text-xs sm:text-sm font-bold text-on-background';
          nameSpan.textContent = `✓ ${entry.name}`;
          pill.appendChild(nameSpan);
          if (entry.hint) {
            const hintSpan = doc.createElement('span');
            hintSpan.className = 'font-mono text-[10px] text-on-surface-variant';
            hintSpan.textContent = entry.hint;
            pill.appendChild(hintSpan);
          }
        } else if (revealed) {
          pill.className =
            'rounded-xl px-3 py-2 border border-amber-400/40 bg-amber-500/10 text-left flex flex-col justify-center min-h-[44px]';
          const nameSpan = doc.createElement('span');
          nameSpan.className = 'font-title text-xs sm:text-sm font-semibold text-on-background';
          nameSpan.textContent = revealed.name;
          pill.appendChild(nameSpan);
          if (revealed.hint) {
            const hintSpan = doc.createElement('span');
            hintSpan.className = 'font-mono text-[10px] text-on-surface-variant';
            hintSpan.textContent = revealed.hint;
            pill.appendChild(hintSpan);
          }
        } else {
          pill.className =
            'rounded-xl px-3 py-2 border border-dashed border-white/15 bg-surface-container/60 flex items-center justify-center min-h-[44px] font-mono text-xs text-on-surface-variant';
          pill.textContent = `#${i + 1}`;
        }
        slotsEl.appendChild(pill);
      }
    }

    function finishRound(wasRevealed) {
      const activeEl = doc.activeElement;
      const focusWasInside = Boolean(
        activeEl &&
        (activeEl === root || (typeof root.contains === 'function' && root.contains(activeEl)))
      );
      finished = true;
      closeDropdown();
      inputEl.disabled = true;
      if (submitBtn) submitBtn.disabled = true;
      if (revealBtn) revealBtn.classList.add('hidden');
      if (resetBtn) resetBtn.classList.remove('hidden');
      if (completionEl) {
        completionEl.classList.remove('hidden');
      }
      if (completionTitle) {
        completionTitle.textContent = wasRevealed ? labels.revealedTitle : labels.completedTitle;
      }
      if (completionSub) {
        completionSub.textContent = wasRevealed ? labels.revealedSub : labels.completedSub;
      }
      if (focusWasInside) {
        const focusTarget = resetBtn || completionEl?.querySelector?.('a[href]') || null;
        focusElementSafely(focusTarget);
      }
      track(wasRevealed ? 'entity_micro_trivia_reveal' : 'entity_micro_trivia_complete');
    }

    function acceptEntry(entry) {
      if (finished || !entry) return false;
      if (!startTracked) {
        startTracked = true;
        track('entity_micro_trivia_start');
      }
      if (foundSet.has(entry.norm)) {
        setFeedback(`${entry.name} — ${labels.duplicate}`, 'warn');
        inputEl.value = '';
        closeDropdown();
        return false;
      }
      foundSet.add(entry.norm);
      foundEntries.push(entry);
      inputEl.value = '';
      closeDropdown();
      const hintPart = entry.hint ? ` (${entry.hint})` : '';
      setFeedback(`${labels.correct} ${entry.name}${hintPart}`, 'success');
      renderProgressAndSlots(null);
      if (foundEntries.length >= targetCount) {
        finishRound(false);
      }
      return true;
    }

    function submitQuery(rawValue) {
      if (finished) return false;
      const q = String(rawValue != null ? rawValue : inputEl.value || '').trim();
      if (!q) {
        setFeedback(labels.emptyPrompt, 'warn');
        return false;
      }
      if (activeIdx >= 0 && currentSuggestions[activeIdx]) {
        return acceptEntry(currentSuggestions[activeIdx]);
      }
      const hits = matchPlayers(entries, q, { maxResults: 5, fuzzyStrictThreshold: 5 });
      if (!hits.length) {
        setFeedback(labels.notFound, 'error');
        return false;
      }
      const unused = hits.find((h) => !foundSet.has(h.norm)) || hits[0];
      return acceptEntry(unused);
    }

    function renderDropdown(query) {
      if (finished) {
        closeDropdown();
        return;
      }
      const q = String(query || '').trim();
      if (q.length < 2) {
        closeDropdown();
        return;
      }
      const hits = matchPlayers(entries, q, { maxResults: 6, fuzzyStrictThreshold: 5 });
      if (!hits.length) {
        closeDropdown();
        return;
      }
      currentSuggestions = hits;
      activeIdx = -1;
      listEl.innerHTML = '';
      hits.forEach((entry, idx) => {
        const already = foundSet.has(entry.norm);
        const opt = doc.createElement('button');
        opt.type = 'button';
        opt.id = `fa-mt-opt-${idx}`;
        opt.setAttribute('role', 'option');
        opt.setAttribute('aria-selected', 'false');
        opt.setAttribute('tabindex', '-1');
        opt.className =
          'w-full text-left px-3.5 py-2.5 min-h-[44px] flex items-center justify-between gap-2 text-sm hover:bg-white/10 transition-colors border-b border-white/5 last:border-b-0 ' +
          (already ? 'opacity-60 text-on-surface-variant' : 'text-on-background');

        const nameSpan = doc.createElement('span');
        nameSpan.className = 'font-medium';
        nameSpan.textContent = entry.name;
        opt.appendChild(nameSpan);

        const badgeSpan = doc.createElement('span');
        badgeSpan.className = 'font-mono text-[11px] text-on-surface-variant shrink-0';
        badgeSpan.textContent = already ? labels.alreadyUsed : entry.hint || '';
        opt.appendChild(badgeSpan);

        opt.addEventListener('mousedown', (e) => e.preventDefault());
        opt.addEventListener('click', () => {
          acceptEntry(entry);
          if (!finished) inputEl.focus();
        });
        listEl.appendChild(opt);
      });
      listEl.classList.remove('hidden');
      inputEl.setAttribute('aria-expanded', 'true');
    }

    function updateActiveOption(nextIdx) {
      if (!currentSuggestions.length) return;
      activeIdx =
        ((nextIdx % currentSuggestions.length) + currentSuggestions.length) %
        currentSuggestions.length;
      const opts = listEl.querySelectorAll('[role="option"]');
      opts.forEach((opt, i) => {
        const isActive = i === activeIdx;
        opt.setAttribute('aria-selected', isActive ? 'true' : 'false');
        opt.classList.toggle('bg-white/10', isActive);
      });
      inputEl.setAttribute('aria-activedescendant', `fa-mt-opt-${activeIdx}`);
    }

    // Reuse FootyDropdown directly when full FootyUI is present on the page
    const canUseFootyDropdown =
      typeof win.FootyUI?.FootyDropdown === 'function' && inputEl.id && listEl.id;
    let footyDropdownInstance = null;

    if (canUseFootyDropdown) {
      footyDropdownInstance = new win.FootyUI.FootyDropdown({
        inputId: inputEl.id,
        listId: listEl.id,
        data: entries,
        labelFn: (item) => item.name,
        badgeFn: (item) => (foundSet.has(item.norm) ? labels.alreadyUsed : item.hint || ''),
        isUsedFn: (item) => foundSet.has(item.norm),
        fuzzyStrictThreshold: 5,
        maxResults: 6,
        onSelect: (item) => {
          acceptEntry(item);
        },
      });
    } else {
      inputEl.addEventListener('input', () => {
        renderDropdown(inputEl.value);
      });
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          if (currentSuggestions.length) {
            e.preventDefault();
            updateActiveOption(activeIdx + 1);
          }
        } else if (e.key === 'ArrowUp') {
          if (currentSuggestions.length) {
            e.preventDefault();
            updateActiveOption(activeIdx - 1);
          }
        } else if (e.key === 'Escape') {
          closeDropdown();
        } else if (e.key === 'Tab') {
          closeDropdown();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          submitQuery(inputEl.value);
        }
      });
      doc.addEventListener('click', (e) => {
        if (!root.contains(e.target)) {
          closeDropdown();
        }
      });
    }

    if (submitBtn) {
      submitBtn.addEventListener('click', () => {
        submitQuery(inputEl.value);
        if (!finished) inputEl.focus();
      });
    }

    if (revealBtn) {
      revealBtn.addEventListener('click', () => {
        if (finished) return;
        const remaining = entries.filter((e) => !foundSet.has(e.norm)).slice(0, targetCount);
        renderProgressAndSlots(remaining);
        setFeedback(labels.revealed, 'warn');
        finishRound(true);
      });
    }

    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        foundSet.clear();
        foundEntries.length = 0;
        finished = false;
        startTracked = false;
        inputEl.disabled = false;
        inputEl.value = '';
        if (submitBtn) submitBtn.disabled = false;
        if (revealBtn) revealBtn.classList.remove('hidden');
        if (resetBtn) resetBtn.classList.add('hidden');
        if (completionEl) completionEl.classList.add('hidden');
        if (footyDropdownInstance?.reset) footyDropdownInstance.reset();
        setFeedback('', 'success');
        renderProgressAndSlots(null);
        inputEl.focus();
      });
    }

    renderProgressAndSlots(null);

    return {
      submitQuery,
      getFound: () => foundEntries.slice(),
      isFinished: () => finished,
      entries,
    };
  }

  const api = {
    normalizeText,
    editDistance,
    buildPoolEntries,
    matchPlayers,
    mountWidget,
    initHonoursTableFilter,
  };

  /* global module */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (globalScope && typeof globalScope === 'object') {
    globalScope.PlaymakerEntityMicroTrivia = api;
  }

  if (typeof document !== 'undefined' && typeof window !== 'undefined') {
    const boot = () => {
      mountWidget(document, window);
      initHonoursTableFilter(document);
    };
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', boot);
    } else {
      boot();
    }
  }
})(typeof window !== 'undefined' ? window : globalThis);

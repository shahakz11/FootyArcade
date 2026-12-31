// Centralized Onboarding Controller & Visual How-To-Play Modal
import '../css/onboarding.css';
import { $id, $el, getLocale, escapeStatsHtml, isPendingLeagueLoad } from './core.js';
import { runtimeState } from './state.js';
import { isVarSupportedGame } from './registry.js';
import { FootyDialog, preserveFocusOnRemoval } from './dialog.js';
import { FootyStorage } from './storage.js';
import { trackEvent } from './analytics.js';

// ── Centralized Onboarding Controller & Visual Rules Registry ──
const LOC_IDX = { en: 0, es: 1, pt: 2 };
const biPick = (v, langOrIdx) => {
  const p = String(v ?? '').split('|');
  const idx =
    typeof langOrIdx === 'number'
      ? langOrIdx
      : typeof langOrIdx === 'boolean'
        ? langOrIdx
          ? 1
          : 0
        : (LOC_IDX[langOrIdx] ?? 0);
  return p[idx] ?? p[0];
};
const mkB = (en, es, pt) => `**${en}.**|**${es}.**|**${pt}.**`;
const mkVar = (n) =>
  `**${n} lives.** **VAR** on.|**${n} vidas.** **VAR** activo.|**${n} vidas.** **VAR** ativo.`;
const mkMiss = (n) =>
  `**${n} lives.** Misses open hints.|**${n} vidas.** Fallos abren pistas.|**${n} vidas.** Erros abrem dicas.`;
const v5 = mkVar(5);
const l5 = mkB('5 lives', '5 vidas', '5 vidas');
const tapH = (en, es, pt) =>
  `**Tap ${en}** for hints.|**Toca ${es}** para pistas.|**Toque ${pt}** para dicas.`;
const kb = 'K. Benzema';
const lf = 'L. Figo';
const rm = 'Real Madrid';
const fcb = 'FC Barcelona';
const mkTop = (h, a, b) => ({
  h: `TOP 10 · ${h}`,
  r: [
    ['#1', kb, a, 'h'],
    ['#2', lf, b, 'h'],
    ['#3', '???', 'Hint|Pista|Dica'],
  ],
});
const mkClue = (h, a, b, c) => ({
  h,
  t: [
    [a, 'Open|Visible|Aberto', 'h'],
    [b, 'Locked|Oculto|Bloqueado'],
    [c, 'Locked|Oculto|Bloqueado'],
  ],
});
const mkPlus = (h, n) => ({ h, n, ar: '+', res: `${lf} ✓` });
const r10 = '10 ROUNDS|10 RONDAS|10 RODADAS';
export const ONBOARDING_REGISTRY = {};
[
  [
    'anyone_but',
    5,
    'anyone_but',
    {
      ex: 'EXCLUDED: Cristiano Ronaldo|EXCLUIDO: Cristiano Ronaldo|EXCLUÍDO: Cristiano Ronaldo',
      t: [
        [rm, kb, 'h'],
        ["Ballon d'Or|Balón de Oro|Bola de Ouro", kb, 'h'],
        ['100+ UCL', '-'],
      ],
      c: 'Multi-Hit: 1 = 2|Acierto múltiple: 1 = 2|Acerto múltiplo: 1 = 2',
    },
    [
      '**Fill 3 tables**, skip excluded.|**Llena 3 tablas** sin excluido.|**Preencha 3 tabelas** sem o excluído.',
      '**Multi-Hit:** 1 fills tables.|**Acierto múltiple:** llena tablas.|**Acerto múltiplo:** preenche tabelas.',
      v5,
    ],
  ],
  [
    'club_connect',
    3,
    'tiles',
    mkClue('5 SIGNINGS|5 FICHAJES|5 CONTRATAÇÕES', '#1 €12M', '#2 €35M', '#5 €60M'),
    [
      mkB('Guess club (5)', 'Adivina club (5)', 'Adivinhe o clube (5)'),
      mkB('Cheapest first', 'Menor coste', 'Mais barato primeiro'),
      mkVar(3),
    ],
  ],
  [
    'passport_fc',
    5,
    'tiles',
    {
      h: fcb,
      cols: 4,
      t: [
        ['T1', 'BRA', 'h'],
        ['T2', 'FRA', 'h'],
        ['T3', 'ESP', 'a'],
        ['T4', '?'],
      ],
    },
    [
      mkB('Club & nation', 'Club y país', 'Clube e país'),
      mkB('4 tiers', '4 niveles', '4 níveis'),
      v5,
    ],
  ],
  [
    'top_transfers',
    5,
    'rows',
    mkTop(rm, '€35M', '€60M'),
    [
      mkB('Top 10 signings', 'Top 10 fichajes', 'Top 10 contratações'),
      tapH('rows', 'filas', 'nas linhas'),
      v5,
    ],
  ],
  [
    'top_scorers',
    6,
    'rows',
    mkTop('LALIGA', '30', '18'),
    [
      mkB('Top 10 scorers', 'Top 10 goles', 'Top 10 artilheiros'),
      tapH('rows', 'filas', 'nas linhas'),
      mkVar(6),
    ],
  ],
  [
    'transfer_destination',
    5,
    'chain',
    { h: 'CAREER|CARRERA|CARREIRA', n: [[rm], [fcb, 'h'], ['?']], ar: '←' },
    [
      mkB('Trace clubs back', 'Retrocede clubes', 'Volte pelos clubes'),
      mkB('Year hints', 'Pistas de año', 'Dicas de ano'),
      v5,
    ],
  ],
  [
    'player_chain',
    5,
    'chain',
    mkPlus('CHAIN|CADENA|CORRENTE', [
      [fcb, 'h'],
      [rm, 'h'],
      ['Inter', 'a'],
    ]),
    [
      mkB('Match clubs', 'Cumple clubes', 'Conecte clubes'),
      mkB('Guess star', 'Adivina estrella', 'Adivinhe o craque'),
      v5,
    ],
  ],
  [
    'played_with',
    5,
    'tiles',
    mkClue('TEAMMATES|COMPAÑEROS|COMPANHEIROS', '#20', '#10', '#1'),
    [
      mkB('Guess star (5)', 'Adivina estrella (5)', 'Adivinhe o craque (5)'),
      mkB('Skip / hints', 'Salta / pistas', 'Pule / dicas'),
      mkMiss(5),
    ],
  ],
  [
    'this_and_that',
    5,
    'chain',
    mkPlus('BOTH|AMBAS|AMBOS', [
      [rm, 'h'],
      [fcb, 'h'],
    ]),
    [mkB('Match BOTH', 'Cumple AMBAS', 'Cumpra AMBOS'), tapH('slots', 'casillas', 'nas casas'), v5],
  ],
  [
    'linem_up',
    5,
    'tiles',
    {
      h: '6 STARTERS|6 TITULARES|6 TITULARES',
      t: [
        ['XI 1', kb, 'h'],
        ['XI 2', lf, 'h'],
        ['?', '#9', 'a'],
      ],
    },
    [mkB('6 starters', '6 titulares', '6 titulares'), tapH('slots', 'casillas', 'nas casas'), l5],
  ],
  [
    'teammates',
    0,
    'chain',
    {
      h: 'EASIEST → HARDEST|MÁS FÁCIL → MÁS DIFÍCIL|MAIS FÁCIL → MAIS DIFÍCIL',
      n: [['#1 ✓', 'h'], ['#2 ?', 'a'], ['#10']],
      ar: '→',
    },
    [
      mkB('10 teammates', '10 compañeros', '10 companheiros'),
      tapH('Hint', 'Pista', 'em Dica'),
      mkB(
        'Unlimited guesses or skip',
        'Intentos ilimitados o salta',
        'Palpites ilimitados ou pule'
      ),
    ],
    r10,
  ],
  [
    'more_or_less',
    5,
    'chain',
    { h: r10, n: [['A · 258', 'h'], ['B · ?', 'a'], ['C']], ar: '→' },
    [
      mkB('More or Less', 'Más o Menos', 'Mais ou Menos'),
      mkB('Challenger slides left', 'Retador pasa a base', 'Desafiante vira a base'),
      l5,
    ],
  ],
].forEach(([id, initialLives, kind, ex, rulesBi, lbl]) => {
  ONBOARDING_REGISTRY[id] = {
    initialLives,
    hasVar: isVarSupportedGame(id),
    example: { kind, ...ex },
    rules: {
      en: rulesBi.map((r) => biPick(r, 0)),
      es: rulesBi.map((r) => biPick(r, 1)),
      pt: rulesBi.map((r) => biPick(r, 2)),
    },
    ...(lbl
      ? {
          livesLabel: biPick(lbl, 0),
          livesLabelEs: biPick(lbl, 1),
          livesLabelPt: biPick(lbl, 2),
        }
      : {}),
  };
});

export function resolveOnboardingGameId() {
  for (const v of [
    typeof document !== 'undefined' &&
      $id('fa-game-suggestions')?.getAttribute?.('data-current-game'),
    typeof document !== 'undefined' &&
      (document.body?.getAttribute?.('data-league-mode') || document.body?.dataset?.leagueMode),
    window.GAME_ID,
    ((window.location?.pathname || '').match(/\/games\/([\w-]+?)(?:_(?:d|p)\d+)?\.html/i) || [])[1],
  ]) {
    const id = typeof v === 'string' && v.trim();
    if (id && ONBOARDING_REGISTRY[id]) return id;
  }
  return null;
}

export function shouldAutoOpenHowToPlay(id) {
  try {
    if (!id || !ONBOARDING_REGISTRY[id] || localStorage.getItem(`footy_v2_${id}_htp_seen`)) {
      return false;
    }
    const rec = (o) => o?.played > 0 || Object.keys(o?.history || {}).length > 0;
    const getJ = (k) => JSON.parse(localStorage.getItem(k) || 'null');
    const st = new FootyStorage(id);
    return !(
      rec(st.getStats()) ||
      st.hasInProgressToday?.() ||
      Object.keys(getJ(`footy_v2_${id}_inprogress_bit`) || {}).length ||
      (id === 'teammates' && rec(getJ(id)))
    );
  } catch (_) {
    return false;
  }
}

const htpIco = (n, c = '') =>
  `<span class="material-symbols-outlined htp-i ${c}" aria-hidden="true">${n}</span>`;

function hydrateHowToPlayModal(htpModal, gameId) {
  const cfg = ONBOARDING_REGISTRY[gameId];
  const card = htpModal?.firstElementChild;
  const ctaBtn = card?.querySelector?.('#close-how-to-play-btn2');
  const titleEl = card?.querySelector?.('#how-to-play-title');
  if (!cfg || !ctaBtn || !titleEl || typeof document === 'undefined') return false;

  const lang = getLocale();
  const p = (v) => escapeStatsHtml(biPick(v, lang));
  const m = (s) => (s ? ` htp-c-${s}` : '');

  htpModal.classList?.add('htp-ov');
  card.classList?.add('htp-cd');

  const badge = (ic, cl, txt) =>
    `<span class="htp-k">${htpIco(ic, cl)}<span>${escapeStatsHtml(txt)}</span></span>`;
  const livesBadge =
    cfg.initialLives > 0 || cfg.livesLabel
      ? badge(
          cfg.initialLives > 0 ? 'favorite' : 'timelapse',
          'htp-a',
          cfg.livesLabel
            ? (lang === 'pt' && cfg.livesLabelPt) ||
                (lang === 'es' && cfg.livesLabelEs) ||
                cfg.livesLabel
            : `${cfg.initialLives} ${lang === 'en' ? 'LIVES' : 'VIDAS'}`
        )
      : '';
  const varBadge = cfg.hasVar
    ? badge(
        'live_tv',
        'htp-g',
        lang === 'pt'
          ? 'APELAÇÃO VAR ATIVA'
          : lang === 'es'
            ? 'APELACIÓN VAR ACTIVA'
            : 'VAR APPEALS ON'
      )
    : '';
  const badges = livesBadge || varBadge ? `<div class="htp-w">${livesBadge}${varBadge}</div>` : '';

  const ex = cfg.example;
  let exHtml = '';
  if (ex) {
    const hd = ex.h ? `<div class="htp-h">${p(ex.h)}</div>` : '';
    const tiles = (l, c) =>
      `<div class="htp-t${c === 4 ? ' htp-t4' : ''}">${l.map(([a, b, s]) => `<div class="htp-c${m(s)}"><span class="htp-l">${p(a)}</span><span class="htp-v${m(s)}">${p(b)}</span></div>`).join('')}</div>`;
    const k = ex.kind;
    let b = '';
    if (k === 'anyone_but') {
      const noLbl = lang === 'pt' ? 'Não' : 'No';
      b = `<div class="htp-r htp-x"><span class="htp-e">${htpIco('cancel')}<s class="htp-s">${p(ex.ex)}</s></span><span class="htp-m">${noLbl}</span></div>${tiles(ex.t, 3)}<div class="htp-p htp-g">${htpIco('auto_awesome')}<span>${p(ex.c)}</span></div>`;
    } else if (k === 'tiles') {
      b = `${hd}${tiles(ex.t, ex.cols)}`;
    } else if (k === 'rows') {
      b = `${hd}<div class="htp-q">${ex.r.map(([rk, n, t, s]) => `<div class="htp-r htp-rk${m(s)}"><b class="htp-m">${p(rk)}</b><span class="htp-rn">${p(n)}</span><span class="htp-m">${p(t)}</span></div>`).join('')}</div>`;
    } else if (k === 'chain') {
      const ar = p(ex.ar || '→');
      b = `${hd}<div class="htp-w htp-w-c">${ex.n.map(([t, s], i) => `${i ? `<b class="htp-m" aria-hidden="true">${ar}</b>` : ''}<span class="htp-n${m(s)}">${p(t)}</span>`).join('')}</div>${ex.res ? `<div class="htp-p htp-c-h">${p(ex.res)}</div>` : ''}`;
    }
    if (b) exHtml = `<div class="htp-b">${b}</div>`;
  }

  const rules = (cfg.rules[lang] || cfg.rules.en)
    .map(
      (r, i) =>
        `<li class="htp-li"><b class="htp-${'agm'[i] || 'm'}" aria-hidden="true">•</b><span>${escapeStatsHtml(r).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')}</span></li>`
    )
    .join('');

  let bodyHost = card.querySelector('[data-htp-body]');
  if (!bodyHost) {
    const ch = Array.from(card.children || []);
    const tr = titleEl.parentNode !== card ? titleEl.parentNode : titleEl;
    for (let i = ch.indexOf(tr) + 1; i < ch.indexOf(ctaBtn); i++) {
      if (ch[i]?.id !== 'close-how-to-play-btn') {
        ch[i].classList.add('hidden');
        ch[i].setAttribute('aria-hidden', 'true');
      }
    }
    bodyHost = $el('div');
    bodyHost.className = 'htp-bd';
    bodyHost.setAttribute('data-htp-body', 'true');
    card.insertBefore(bodyHost, ctaBtn);
  }
  bodyHost.innerHTML = `${badges}${exHtml}<ul class="htp-ul">${rules}</ul>`;
  return true;
}

const STRIP_ID = 'fa-inline-rule-strip';
const STRIP_INFO_SVG =
  '<svg class="htp-strip-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const STRIP_CLOSE_SVG =
  '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true" focusable="false"><path d="M6 18L18 6M6 6l12 12" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function buildInlineRuleCopy(cfg, lang) {
  const list = cfg?.rules?.[lang] || cfg?.rules?.en || [];
  return list
    .map((r) =>
      escapeStatsHtml(
        String(r || '')
          .replace(/\.(\*\*)\s+/g, '$1 · ')
          .replace(/\.\s+/g, ' · ')
          .replace(/\.(\*\*)?$/g, '$1')
      ).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    )
    .filter(Boolean)
    .join(' · ');
}

function _initHowToPlay(opts) {
  const shouldOpen = Boolean(opts?.open);
  const triggerElArg = opts?.triggerEl;
  const sourceArg = opts?.source || 'header_btn';
  const htpBtn = $id('how-to-play-btn');
  const htpModal = $id('how-to-play-modal');
  if (!htpModal) return;
  if (htpModal.dataset?.htp) {
    if (shouldOpen) {
      htpModal._faOpen?.(false, triggerElArg, sourceArg);
    } else {
      htpModal._faScheduleAutoOpen?.();
    }
    return;
  }
  if (htpModal.dataset) htpModal.dataset.htp = '1';

  const gameId = resolveOnboardingGameId();
  if (gameId) hydrateHowToPlayModal(htpModal, gameId);

  let openedAt = 0;
  let openedAuto = false;
  let interacted = false;
  let stripShown = false;

  const markSeen = () => {
    if (!gameId) return;
    try {
      localStorage.setItem(`footy_v2_${gameId}_htp_seen`, '1');
    } catch (_) {}
  };

  const dismissInlineStrip = (method = 'dismiss_btn', { restoreFocus = false } = {}) => {
    const strip = $id(STRIP_ID);
    if (!strip) return false;
    interacted = true;
    markSeen();
    if (runtimeState._dismissInlineRuleStrip === dismissFromGameStart) {
      runtimeState._dismissInlineRuleStrip = null;
    }
    const removeStrip = () => {
      strip.remove ? strip.remove() : strip.parentNode?.removeChild?.(strip);
    };
    if (restoreFocus && typeof preserveFocusOnRemoval === 'function') {
      preserveFocusOnRemoval(strip, removeStrip, {
        container: strip,
        fallbackSelectors: ['#guess-input', '#btn-more', '#how-to-play-btn'],
      });
    } else {
      removeStrip();
    }
    const dismissParams = { method };
    if (gameId) dismissParams.gameId = gameId;
    trackEvent('how_to_play_strip_dismiss', dismissParams);
    return true;
  };

  const dismissFromGameStart = (method = 'game_start') =>
    dismissInlineStrip(method, { restoreFocus: false });

  const closeModal = (method = 'close_button') => {
    interacted = true;
    const wasVisible = !htpModal.classList.contains('hidden');
    htpModal.classList.add('hidden');
    FootyDialog.close(htpModal);
    markSeen();
    if (wasVisible) {
      const durationMs = openedAt > 0 ? Math.max(0, Date.now() - openedAt) : 0;
      const closeParams = {
        method,
        is_auto_open: openedAuto,
        duration_ms: durationMs,
      };
      if (gameId) closeParams.gameId = gameId;
      openedAt = 0;
      openedAuto = false;
      trackEvent('how_to_play_close', closeParams);
    }
  };
  const openModal = (isAuto, triggerEl, source = 'header_btn') => {
    interacted = true;
    if ($id(STRIP_ID)) {
      dismissInlineStrip(source === 'strip' ? 'full_rules' : 'header_btn', {
        restoreFocus: false,
      });
    }
    openedAt = Date.now();
    openedAuto = Boolean(isAuto);
    htpModal.classList.remove('hidden');
    FootyDialog.open(htpModal, {
      triggerEl: isAuto ? null : triggerEl || $id('how-to-play-btn'),
      onRequestClose: () => closeModal('escape'),
    });
    const openParams = { entry_source: source };
    if (gameId) openParams.gameId = gameId;
    trackEvent('how_to_play_open', openParams);
  };

  htpModal._faOpen = openModal;
  if (!runtimeState.delegatedTriggers) {
    htpBtn?.addEventListener('click', () => openModal(false, htpBtn, 'header_btn'));
  }
  $id('close-how-to-play-btn')?.addEventListener('click', () => closeModal('close_button'));
  $id('close-how-to-play-btn2')?.addEventListener('click', () => closeModal('cta_button'));
  htpModal.addEventListener('click', (e) => {
    if (e.target === htpModal) closeModal('backdrop');
  });

  const isPassAndPlayLaunch = () => {
    try {
      return /[?&]mode=pass-and-play(?:&|$)/.test(window.location?.search || '');
    } catch (_) {
      return false;
    }
  };
  const canAuto = () =>
    !interacted &&
    !stripShown &&
    !isPendingLeagueLoad(gameId) &&
    !isPassAndPlayLaunch() &&
    !FootyDialog.isOpen() &&
    htpModal.classList.contains('hidden') &&
    shouldAutoOpenHowToPlay(gameId);

  const mountInlineStrip = () => {
    if (!canAuto() || typeof document === 'undefined') return false;
    if ($id(STRIP_ID)) return false;
    const guessPanel = $id('fa-guess-panel');
    const cfg = gameId && ONBOARDING_REGISTRY[gameId];
    if (!guessPanel?.parentNode || !cfg) return false;

    const lang = getLocale();
    const copyHtml = buildInlineRuleCopy(cfg, lang);
    if (!copyHtml) return false;

    const fullRulesLbl = biPick('Full rules|Ver reglas|Ver regras', lang);
    const dismissAria = biPick('Dismiss rules|Cerrar reglas|Fechar regras', lang);
    const regionAria = biPick('Quick rules|Reglas rápidas|Regras rápidas', lang);

    const strip = $el('div');
    strip.id = STRIP_ID;
    strip.className = 'htp-strip';
    strip.setAttribute('role', 'region');
    strip.setAttribute('aria-label', regionAria);
    strip.innerHTML =
      `<div class="htp-strip-main">${STRIP_INFO_SVG}<span class="htp-strip-text">${copyHtml}</span></div>` +
      `<div class="htp-strip-actions">` +
      `<button id="fa-inline-rules-open" type="button" class="htp-strip-link">${escapeStatsHtml(fullRulesLbl)}</button>` +
      `<button id="fa-inline-rules-dismiss" type="button" class="htp-strip-dismiss" aria-label="${escapeStatsHtml(dismissAria)}">${STRIP_CLOSE_SVG}</button>` +
      `</div>`;

    guessPanel.parentNode.insertBefore(strip, guessPanel);
    stripShown = true;
    runtimeState._dismissInlineRuleStrip = dismissFromGameStart;

    const openBtn = strip.querySelector?.('#fa-inline-rules-open') || $id('fa-inline-rules-open');
    const closeBtn =
      strip.querySelector?.('#fa-inline-rules-dismiss') || $id('fa-inline-rules-dismiss');
    openBtn?.addEventListener('click', () =>
      openModal(false, $id('how-to-play-btn') || openBtn, 'strip')
    );
    closeBtn?.addEventListener('click', () =>
      dismissInlineStrip('dismiss_btn', { restoreFocus: true })
    );

    trackEvent('how_to_play_strip_shown', gameId ? { gameId } : undefined);
    return true;
  };

  const scheduleInlineStrip = () => {
    if (!canAuto()) return;
    if (typeof window !== 'undefined' && window.requestAnimationFrame) {
      window.requestAnimationFrame(() => canAuto() && mountInlineStrip());
    } else {
      mountInlineStrip();
    }
  };
  htpModal._faScheduleAutoOpen = scheduleInlineStrip;
  if (shouldOpen) {
    openModal(false, triggerElArg, sourceArg);
  } else {
    scheduleInlineStrip();
  }
}

// Auto-init on DOM ready
export function initHowToPlay() {
  _initHowToPlay();
}

export function openHowToPlay(triggerEl, source = 'header_btn') {
  _initHowToPlay({ open: true, triggerEl, source });
}

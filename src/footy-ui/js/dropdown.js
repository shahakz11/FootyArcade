// Unified accessible autocomplete combobox component
import { $id, $el, isSpanishLocale, prefersReducedMotion, _tKey } from './core.js';
import { showGuessError } from './accessibility.js';
import {
  FAST_DIACRITIC_MAP,
  normalizeStr,
  canonicalizeCountry,
  isClubMatch,
  isPlayerMatch,
} from './normalization.js';
import { FootyCatalog } from './catalog.js';

const getNat = (p) =>
  (p && (p.Nationality || p.nationality || p.country || p.country_of_citizenship)) || '';
const getPos = (p) => (p && (p.Position || p.position)) || '';

export function formatPlayerBadge(p) {
  if (!p || typeof p !== 'object') return '';
  const name = p.Name || p.name || p.player_name || '';
  if (name && /\(\s*all\s*\)$/i.test(name)) return '';
  const rawNat = getNat(p);
  const rawPos = getPos(p);
  const i18n = typeof FootyI18n !== 'undefined' ? FootyI18n : null;
  const nat = (rawNat && i18n?.translateNationality?.(rawNat)) || rawNat;
  const pos = (rawPos && i18n?.translatePosition?.(rawPos)) || rawPos;
  return nat && pos ? `${nat} · ${pos}` : nat || pos || '';
}

// ────────────────────────────────────────────────────────
// 1. FootyDropdown — Unified autocomplete component
// ────────────────────────────────────────────────────────
/**
 * @param {object} cfg
 * @param {string}   cfg.inputId       — ID of the text input
 * @param {string}   cfg.listId        — ID of the dropdown container
 * @param {Array}    cfg.data          — Array of items to search
 * @param {Function} cfg.labelFn       — (item) => string displayed in list
 * @param {Function} [cfg.badgeFn]     — (item) => string for right badge (optional)
 * @param {Function} [cfg.filterFn]    — (item, query) => boolean (optional)
 * @param {Function} [cfg.isUsedFn]    — (item) => boolean to mark already-used rows disabled (optional)
 * @param {boolean}  [cfg.keepFocusOnSelect] — keep focus on input after selecting on touch devices (optional)
 * @param {Function} cfg.onSelect      — (item) => void called on selection
 * @param {number}   [cfg.maxResults]  — Max dropdown rows (default 200)
 */
export function FootyDropdown(cfg) {
  const input = $id(cfg.inputId);
  const list = $id(cfg.listId);
  if (!input || !list) {
    console.warn('FootyDropdown:', cfg);
    return;
  }

  function getItemLabel(item) {
    if (cfg.labelFn) {
      try {
        const res = cfg.labelFn(item);
        if (typeof res === 'string' && res !== '[object Object]') return res;
      } catch (e) {}
    }
    if (item && typeof item === 'object') {
      return item.name || item.Name || item.player_name || item.club_name || '';
    }
    return String(item || '');
  }

  const maxResults = cfg.maxResults || 25;
  const catalogType = cfg.catalogType || null;
  const effectiveBadgeFn =
    typeof cfg.badgeFn === 'function'
      ? cfg.badgeFn
      : catalogType === 'players'
        ? formatPlayerBadge
        : null;
  let activeIndex = -1;
  let currentItems = [];
  let selectedItem = null;
  let statusTimer = null;
  let loadingTimer = null;
  let requestSeq = 0;
  let lastFetchError = false;
  let lastQuery = '';

  function getMinQueryLength() {
    if (typeof cfg.minQueryLength === 'number') return cfg.minQueryLength;
    return catalogType === 'players' ||
      (!isClubDropdown && Array.isArray(cfg.data) && cfg.data.length >= 1000)
      ? 2
      : 1;
  }

  function nowMs() {
    return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now();
  }

  function removeAttr(el, name) {
    if (el?.removeAttribute) el.removeAttribute(name);
    else el?.setAttribute?.(name, '');
  }

  function i18nText(key, params, fallback) {
    const translated = typeof FootyI18n !== 'undefined' && FootyI18n.t?.(key, params);
    if (translated && translated !== key) return translated;
    if (params && typeof params === 'object') {
      return Object.keys(params).reduce(
        (str, k) => str.replace(new RegExp('\\{' + k + '\\}', 'g'), String(params[k])),
        fallback
      );
    }
    return fallback;
  }

  const placeholderText = input.getAttribute?.('placeholder') || input.placeholder || '';
  const isClubDropdown = cfg.entityType === 'club' || /\bclub\b/i.test(placeholderText);

  const listboxId = `${cfg.listId}-listbox`;
  const feedbackId = `${cfg.listId}-feedback`;

  // WAI-ARIA 1.2 editable combobox with list autocomplete
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('aria-controls', listboxId);

  // ARIA14 fallback: only set aria-label from placeholder when no programmatic label exists
  let hasProgrammaticLabel = !!(
    input.getAttribute?.('aria-label') || input.getAttribute?.('aria-labelledby')
  );
  if (!hasProgrammaticLabel && document.querySelector) {
    try {
      const assocLabel = document.querySelector(`label[for="${cfg.inputId}"]`);
      if (assocLabel && String(assocLabel.tagName || '').toLowerCase() === 'label') {
        hasProgrammaticLabel = true;
      }
    } catch (e) {}
  }
  if (!hasProgrammaticLabel) {
    const fallbackName =
      placeholderText.replace(/\.+$/, '').trim() ||
      (isClubDropdown
        ? i18nText('label_guess_club', null, 'Guess club')
        : i18nText('label_guess_player', null, 'Guess player'));
    input.setAttribute('aria-label', fallbackName);
  }

  // Keep #autocomplete-list as a neutral popup shell; host listbox and sibling feedback inside
  const existingListAriaLabel = list.getAttribute?.('aria-label') || null;
  removeAttr(list, 'role');
  removeAttr(list, 'aria-label');
  list.classList.add('fa-dropdown-shell');

  const existingChildren = list.children ? Array.from(list.children) : [];
  const ensureChild = (id, cls) => {
    let el = existingChildren.find((c) => c && c.id === id);
    if (!el) {
      el = $el('div');
      el.id = id;
      list.appendChild(el);
    }
    el.className = cls;
    return el;
  };
  const listboxEl = ensureChild(listboxId, 'fa-dropdown-listbox hidden');
  listboxEl.setAttribute('role', 'listbox');
  const listboxLabel =
    cfg.listboxLabel ||
    existingListAriaLabel ||
    (isClubDropdown
      ? i18nText('listbox_matching_clubs', null, 'Matching clubs')
      : i18nText('listbox_matching_players', null, 'Matching players'));
  listboxEl.setAttribute('aria-label', listboxLabel);

  const feedbackEl = ensureChild(feedbackId, 'fa-dropdown-feedback hidden');

  // Visually hidden polite status live region for debounced match-count announcements
  const statusId = `${cfg.listId}-status`;
  let statusEl = $id(statusId);
  if (!statusEl || String(statusEl.getAttribute?.('role') || '') !== 'status') {
    statusEl = $el('div');
    statusEl.id = statusId;
    statusEl.className = 'fa-sr-only';
    statusEl.setAttribute('role', 'status');
    statusEl.setAttribute('aria-live', 'polite');
    statusEl.setAttribute('aria-atomic', 'true');
    if (list.parentNode?.appendChild) list.parentNode.appendChild(statusEl);
    else document.body?.appendChild?.(statusEl);
  }

  // Inline clear button inside input's relative wrapper (guarded for headless tests without parentNode)
  const clearBtnId = `${cfg.inputId}-clear-btn`;
  let clearBtn = null;
  const clearBtnLabel = () => i18nText('clear_search_aria', null, 'Clear search');
  const clearBtnParent = input.parentNode?.appendChild ? input.parentNode : null;

  function syncClearButton() {
    if (!clearBtn) return;
    clearBtn.setAttribute('aria-label', clearBtnLabel());
    const hasValue = String(input.value || '').length > 0;
    const isInteractive = !input.disabled && !input.readOnly;
    clearBtn.classList.toggle('hidden', !(hasValue && isInteractive));
  }

  const handleClearMouseDown = (e) => {
    e?.preventDefault?.();
  };
  const handleClearClick = (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (input.disabled || input.readOnly) {
      syncClearButton();
      return;
    }
    this.reset();
    $id('error-message')?.classList.add('hidden');
    input.focus?.();
  };

  if (clearBtnParent) {
    const parentChildren = clearBtnParent.children ? Array.from(clearBtnParent.children) : [];
    clearBtn = parentChildren.find((c) => c && c.id === clearBtnId) || null;
    if (!clearBtn) {
      clearBtn = $el('button');
      clearBtn.id = clearBtnId;
      clearBtn.type = 'button';
      clearBtn.setAttribute('type', 'button');
      clearBtn.className = 'fa-dropdown-clear-btn hidden';
      clearBtn.setAttribute('aria-label', clearBtnLabel());
      clearBtn.innerHTML =
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/></svg>';
      clearBtnParent.appendChild(clearBtn);
    } else {
      clearBtn.id = clearBtnId;
      clearBtn.type = 'button';
      clearBtn.setAttribute('type', 'button');
      clearBtn.setAttribute('aria-label', clearBtnLabel());
      if (clearBtn._faOnMouseDown) {
        clearBtn.removeEventListener?.('mousedown', clearBtn._faOnMouseDown);
      }
      if (clearBtn._faOnClick) {
        clearBtn.removeEventListener?.('click', clearBtn._faOnClick);
      }
    }
    clearBtn._faOnMouseDown = handleClearMouseDown;
    clearBtn._faOnClick = handleClearClick;
    clearBtn.addEventListener('mousedown', handleClearMouseDown);
    clearBtn.addEventListener('click', handleClearClick);
    input.classList.add('fa-has-clear-btn');
    syncClearButton();
  }

  function announceStatus(message) {
    clearTimeout(statusTimer);
    if (!statusEl) return;
    statusTimer = setTimeout(() => {
      statusEl.textContent = message;
    }, 250);
  }

  const isItemUsed = (item) => {
    if (typeof cfg.isUsedFn !== 'function') return false;
    try {
      return Boolean(cfg.isUsedFn(item));
    } catch (_) {
      return false;
    }
  };

  const findNextSelectableIndex = (startIdx, delta) => {
    const len = currentItems.length;
    if (!len) return -1;
    for (let step = 0; step < len; step++) {
      const idx = (startIdx + step * delta + len * 2) % len;
      if (!isItemUsed(currentItems[idx])) return idx;
    }
    return -1;
  };
  const findFirstSelectableIndex = () => findNextSelectableIndex(0, 1);

  const isCoarsePointerDevice = () => {
    try {
      return Boolean(window.matchMedia?.('(pointer: coarse)')?.matches);
    } catch (_) {
      return false;
    }
  };

  let inputFocused = false;
  let allowAutoScroll = false;
  let wasKeyboardOpen = false;
  let lastVvHeight = 0;
  let positionRafId = null;

  function cancelScheduledPosition() {
    if (positionRafId !== null) {
      if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(positionRafId);
      }
      positionRafId = null;
    }
  }

  const readVv = () => {
    const ih = window.innerHeight || 0;
    const vv = window.visualViewport;
    const h = vv?.height > 0 ? vv.height : ih;
    return [ih, vv, h, ih > 0 && h < ih - 100];
  };

  function ensureInputVisible() {
    if (!window?.scrollBy || !input.getBoundingClientRect) return;
    const [ih, vv, vvH, kb] = readVv();
    if (vvH <= 0) return;

    const vvTop = vv?.offsetTop || 0;
    const r = input.getBoundingClientRect();
    const needed =
      Math.min(220, Math.max(120, Math.floor((vvH - r.height) * 0.55))) -
      (vvTop + vvH - r.bottom - 16);
    if (needed <= 8) return;

    const maxByTop = Math.max(0, r.top - (vvTop + (vvH >= 220 ? 56 : 16)));
    const scrollH = document.documentElement?.scrollHeight || 0;
    const viewH = ih > 0 ? Math.min(ih, vvH) : vvH;
    const maxByDoc = scrollH > 0 ? Math.max(0, scrollH - (window.scrollY || 0) - viewH) : needed;
    const dy = Math.round(Math.min(needed, maxByTop, maxByDoc));
    if (dy <= 8) return;

    window.scrollBy({ top: dy, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    if (kb) allowAutoScroll = false;
  }

  function positionList() {
    cancelScheduledPosition();
    if (!list || list.classList.contains('hidden') || !input.getBoundingClientRect) return;
    const [, vv, vvH, kb] = readVv();
    if (vvH <= 0) return;

    const r = input.getBoundingClientRect();
    const spaceBelow = (vv?.offsetTop || 0) + vvH - r.bottom - 16;
    const scrollH = document.documentElement?.scrollHeight || 0;
    const docBelow = scrollH > 0 ? scrollH - ((window.scrollY || 0) + r.bottom) - 16 : spaceBelow;
    const st = list.style;
    const setStyle = (prop, val) => {
      if (st[prop] !== val) st[prop] = val;
    };

    // Expand dropdown to match the enclosing input+button row width on narrow viewports so
    // long player names and badges do not clip against sibling GUESS/Skip buttons.
    const op = list.parentElement;
    const rc = op?.parentElement;
    if (op?.getBoundingClientRect && rc?.getBoundingClientRect) {
      const pr = op.getBoundingClientRect();
      const rr = rc.getBoundingClientRect();
      const vw = vv?.width > 0 ? vv.width : window.innerWidth || 0;
      const expand =
        rr.width > pr.width + 20 &&
        Math.abs(rr.height - pr.height) <= 24 &&
        (vw <= 0 || rr.width <= vw);
      setStyle('left', expand ? `${Math.round(rr.left - pr.left)}px` : '');
      setStyle('right', expand ? 'auto' : '');
      setStyle('width', expand ? `${Math.round(rr.width)}px` : '');
    }

    setStyle('top', '100%');
    setStyle('bottom', 'auto');
    setStyle('marginTop', '8px');
    setStyle('marginBottom', '0px');
    setStyle(
      'maxHeight',
      `${Math.min(240, Math.max(0, Math.floor(kb ? spaceBelow : Math.max(spaceBelow, docBelow))))}px`
    );
  }

  let dlBufPrevPrev = new Int32Array(64);
  let dlBufPrev = new Int32Array(64);
  let dlBufCurr = new Int32Array(64);

  function boundedDamerauLevenshtein(a, b, maxDist) {
    const m = a.length;
    const n = b.length;
    if (Math.abs(m - n) > maxDist) return maxDist + 1;
    if (!m || !n) return (m || n) <= maxDist ? m || n : maxDist + 1;
    if (a === b) return 0;

    if (n + 1 > dlBufCurr.length) {
      const nextLen = Math.max(n + 1, dlBufCurr.length * 2);
      dlBufPrevPrev = new Int32Array(nextLen);
      dlBufPrev = new Int32Array(nextLen);
      dlBufCurr = new Int32Array(nextLen);
    }

    let prevPrev = dlBufPrevPrev;
    let prev = dlBufPrev;
    let curr = dlBufCurr;
    for (let j = 0; j <= n; j++) prev[j] = j;

    for (let i = 1; i <= m; i++) {
      curr[0] = i;
      let rowMin = i;
      const ai = a.charCodeAt(i - 1);
      for (let j = 1; j <= n; j++) {
        const bj = b.charCodeAt(j - 1);
        let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + (ai === bj ? 0 : 1));
        if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === bj) {
          val = Math.min(val, prevPrev[j - 2] + 1);
        }
        curr[j] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
      [prevPrev, prev, curr] = [prev, curr, prevPrev];
    }
    return prev[n];
  }

  function closeList(clearItems) {
    cancelScheduledPosition();
    clearTimeout(loadingTimer);
    list.classList.add('hidden');
    listboxEl.classList.add('hidden');
    feedbackEl.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    removeAttr(input, 'aria-activedescendant');
    activeIndex = -1;
    if (clearItems) {
      currentItems = [];
      activeRenderPools = null;
      activeRenderQuery = '';
    }
    clearTimeout(statusTimer);
  }

  function showLoading() {
    listboxEl.innerHTML = '';
    listboxEl.classList.add('hidden');
    feedbackEl.innerHTML = '';
    activeIndex = -1;
    currentItems = [];
    removeAttr(input, 'aria-activedescendant');
    const row = $el('div');
    row.className = 'fa-dropdown-loading';
    row.setAttribute('role', 'status');
    row.setAttribute('aria-live', 'polite');
    row.textContent = i18nText(
      'searching',
      null,
      isSpanishLocale() ? 'Buscando...' : 'Searching...'
    );
    feedbackEl.appendChild(row);
    feedbackEl.classList.remove('hidden');
    list.classList.remove('hidden');
    positionList();
    input.setAttribute('aria-expanded', 'false');
  }

  function indexItem(item, rank) {
    if (item && typeof item === 'object' && item._fi) {
      if (typeof rank === 'number' && item._r === undefined) item._r = rank;
      return item;
    }
    const rawLabel = getItemLabel(item);
    const cleanLabel = rawLabel.replace(/\s*\(\s*all\s*\)$/i, '').trim();
    const normCleanLabel = normalizeStr(cleanLabel);
    const normLabel = cleanLabel === rawLabel ? normCleanLabel : normalizeStr(rawLabel);
    const words = normCleanLabel ? normCleanLabel.split(' ') : [];

    let aliasObjs = null;
    const aliases =
      (item &&
        typeof item === 'object' &&
        (item.Aliases || item.aliases || item.AltNames || item.alt_names)) ||
      [];
    if (Array.isArray(aliases) && aliases.length > 0) {
      aliasObjs = [];
      for (let j = 0; j < aliases.length; j++) {
        const a = aliases[j];
        const cleanA = String(a)
          .replace(/\s*\(\s*all\s*\)$/i, '')
          .trim();
        const normA = normalizeStr(cleanA);
        if (normA) {
          aliasObjs.push({ raw: a, norm: normA, words: normA.split(' ') });
        }
      }
    }

    let value = 0;
    if (typeof cfg.valueFn === 'function') {
      value = Number(cfg.valueFn(item)) || 0;
    } else if (item && typeof item === 'object') {
      value =
        Number(
          item.MarketValue || item.market_value || item.highest_market_value || item.value || 0
        ) || 0;
    }

    let canonNatKey = '';
    if (item && typeof item === 'object') {
      const rawNat = getNat(item);
      if (rawNat) {
        canonNatKey = normalizeStr(canonicalizeCountry(rawNat));
      }
      item._fi = true;
      item._rl = rawLabel;
      item._nc = normCleanLabel;
      item._nl = normLabel;
      item._w = words;
      item._a = aliasObjs;
      item._v = value;
      item._ck = canonNatKey;
      item._r = typeof rank === 'number' ? rank : 0;
    }
    return item;
  }

  // ── Per-source reusable 2-character prefix bucket index ──
  const INDEX_CHUNK_SIZE = 2000;
  const SYNC_INDEX_THRESHOLD = 500;
  const poolIndexCache = new WeakMap();
  let localPoolIndex = null;
  let activeRenderPools = null;
  let activeRenderQuery = '';

  function createPoolIndex(items) {
    const poolItems = Array.isArray(items) ? items : [];
    let idleHandle = null;
    let idleUsesRic = false;
    let cancelled = false;
    const pool = {
      items: poolItems,
      len: poolItems.length,
      b: new Map(),
      n: 0,
      d: false,

      add(item) {
        if (!item || typeof item !== 'object') return;
        const prefixes = [];
        const addPrefix = (p) => {
          if (p && p.length === 2 && prefixes.indexOf(p) === -1) {
            prefixes.push(p);
          }
        };
        const addWords = (ws) => {
          if (!ws) return;
          for (let w = 0; w < ws.length; w++) {
            if (ws[w].length >= 2) addPrefix(ws[w].slice(0, 2));
          }
        };

        const normClean = item._nc;
        if (normClean && normClean.length >= 2) addPrefix(normClean.slice(0, 2));
        addWords(item._w);
        const aliases = item._a;
        if (aliases) {
          for (let a = 0; a < aliases.length; a++) {
            const al = aliases[a];
            if (al.norm.length >= 2) addPrefix(al.norm.slice(0, 2));
            addWords(al.words);
          }
        }

        for (let p = 0; p < prefixes.length; p++) {
          const key = prefixes[p];
          let bucket = pool.b.get(key);
          if (!bucket) {
            bucket = [];
            pool.b.set(key, bucket);
          }
          bucket.push(item);
        }
      },

      ci() {
        if (idleHandle !== null) {
          if (idleUsesRic && typeof window.cancelIdleCallback === 'function') {
            window.cancelIdleCallback(idleHandle);
          } else {
            clearTimeout(idleHandle);
          }
          idleHandle = null;
        }
      },

      cancel() {
        cancelled = true;
        pool.ci();
      },

      si() {
        if (cancelled || pool.d || idleHandle !== null) return;
        if (typeof window.requestIdleCallback === 'function') {
          idleUsesRic = true;
          idleHandle = window.requestIdleCallback((deadline) => indexChunk(deadline), {
            timeout: 200,
          });
        } else {
          idleUsesRic = false;
          const t = setTimeout(() => indexChunk(null), 16);
          t?.unref?.();
          idleHandle = t;
        }
      },
    };

    function indexChunk(deadline) {
      idleHandle = null;
      if (cancelled || pool.d) return;
      const dataLen = poolItems.length;
      if (pool.n >= dataLen) {
        pool.d = true;
        return;
      }

      const tChunkStart = nowMs();
      let processed = 0;
      const maxPerTick = INDEX_CHUNK_SIZE * 2;
      while (pool.n < dataLen && processed < maxPerTick) {
        const end = Math.min(pool.n + 256, dataLen);
        for (; pool.n < end; pool.n++) {
          pool.add(indexItem(poolItems[pool.n], pool.n));
          processed++;
        }
        if (deadline ? deadline.timeRemaining?.() <= 4 : nowMs() - tChunkStart >= 6) {
          break;
        }
      }

      if (pool.n >= dataLen) {
        pool.d = true;
        pool.ci();
        if (
          activeRenderPools &&
          activeRenderQuery &&
          activeRenderPools.includes(poolItems) &&
          !list.classList.contains('hidden') &&
          (input.value || '').trim() === activeRenderQuery
        ) {
          const prev = activeIndex;
          renderList(
            searchAndRankPools(activeRenderPools, activeRenderQuery).slice(0, maxResults),
            activeRenderQuery,
            { fetchError: lastFetchError }
          );
          if (prev >= 0) {
            activeIndex = findNextSelectableIndex(prev, 1);
            highlight(activeIndex);
          }
        }
      } else {
        pool.si();
      }
    }

    if (poolItems.length === 0) {
      pool.d = true;
    } else if (poolItems.length <= SYNC_INDEX_THRESHOLD) {
      for (let i = 0; i < poolItems.length; i++) {
        pool.add(indexItem(poolItems[i], i));
      }
      pool.n = poolItems.length;
      pool.d = true;
    } else {
      pool.si();
    }

    return pool;
  }

  function getPoolIndex(items) {
    if (!Array.isArray(items)) return null;
    if (items === cfg.data) {
      if (
        !localPoolIndex ||
        localPoolIndex.items !== items ||
        localPoolIndex.len !== items.length
      ) {
        if (localPoolIndex) localPoolIndex.cancel();
        localPoolIndex = createPoolIndex(items);
      }
      return localPoolIndex;
    }
    let idx = poolIndexCache.get(items);
    if (!idx || idx.len !== items.length) {
      if (idx) idx.cancel();
      idx = createPoolIndex(items);
      poolIndexCache.set(items, idx);
    }
    return idx;
  }

  function rebuildIndex() {
    if (localPoolIndex) {
      localPoolIndex.cancel();
    }
    localPoolIndex = createPoolIndex(cfg.data);
  }

  rebuildIndex();

  function searchAndRankPools(pools, query, syncThreshold = SYNC_INDEX_THRESHOLD) {
    const normQ = normalizeStr(query);
    if (!normQ) return [];
    const activePools = [];
    if (Array.isArray(pools)) {
      for (let p = 0; p < pools.length; p++) {
        const arr = pools[p];
        if (Array.isArray(arr) && arr.length > 0 && activePools.indexOf(arr) === -1) {
          activePools.push(arr);
        }
      }
    }
    if (!activePools.length) return [];

    const tier1 = [];
    const tier2 = [];
    const tier3 = [];
    const tier4 = [];

    function evaluateItem(item, rank) {
      if (item && typeof item === 'object' && !item._fi) {
        item = indexItem(item, rank);
      }
      const isObj = item && typeof item === 'object';
      const rawLabel = isObj ? item._rl : getItemLabel(item);
      const normCleanLabel = isObj ? item._nc : normalizeStr(rawLabel);
      const normLabel = isObj ? item._nl : normCleanLabel;
      const words = isObj ? item._w : normCleanLabel ? normCleanLabel.split(' ') : [];
      const aliases = isObj ? item._a : null;
      const value = isObj ? item._v : 0;
      const itemRank = isObj && typeof item._r === 'number' ? item._r : rank;

      let matches = normCleanLabel.includes(normQ) || normLabel.includes(normQ);
      let matchedAlias = null;
      let bestAliasTier = 99;

      if (aliases) {
        for (let j = 0; j < aliases.length; j++) {
          const al = aliases[j];
          const normA = al.norm;
          let currentAliasTier = 99;
          if (normA === normQ || al.words.indexOf(normQ) !== -1) {
            currentAliasTier = 1;
          } else if (normA.startsWith(normQ) || al.words.some((w) => w.startsWith(normQ))) {
            currentAliasTier = 2;
          } else if (normA.includes(normQ)) {
            currentAliasTier = 3;
          }

          if (currentAliasTier < 99) {
            matches = true;
            if (currentAliasTier < bestAliasTier) {
              bestAliasTier = currentAliasTier;
              matchedAlias = al.raw;
            }
          }
        }
      }

      if (!matches && cfg.filterFn) {
        matches = cfg.filterFn(item, query);
      }

      if (!matches) return;

      let tier = 4;
      if (normCleanLabel === normQ || words.indexOf(normQ) !== -1) {
        tier = 1;
      } else if (normCleanLabel.startsWith(normQ) || words.some((w) => w.startsWith(normQ))) {
        tier = 2;
      } else if (normCleanLabel.includes(normQ)) {
        tier = 3;
      }

      if (bestAliasTier < tier) {
        tier = bestAliasTier;
      }

      const entry = {
        item,
        v: value,
        n: normCleanLabel.length,
        r: itemRank,
        nl: normCleanLabel,
        l: rawLabel,
        ma: matchedAlias,
      };

      if (tier === 1) tier1.push(entry);
      else if (tier === 2) tier2.push(entry);
      else tier3.push(entry);
    }

    const useBucketIndex = normQ.length >= 2 && !cfg.filterFn;
    let tColdStart = 0;
    let coldBudgetExhausted = false;

    if (useBucketIndex) {
      const prefixKey = normQ.slice(0, 2);
      const substringFallbackPools = [];
      let coldScanned = 0;

      for (let p = 0; p < activePools.length; p++) {
        const data = activePools[p];
        const dataLen = data.length;
        const poolIdx = getPoolIndex(data);

        if (poolIdx.d) {
          const bucket = poolIdx.b.get(prefixKey);
          if (bucket) {
            for (let i = 0; i < bucket.length; i++) {
              evaluateItem(bucket[i], bucket[i]._r);
            }
          }
          substringFallbackPools.push({ data, bucket, limit: dataLen });
        } else {
          // Cold first-keystroke before idle indexing completes:
          // 1) Evaluate items already indexed in the matching prefix bucket
          if (tColdStart === 0) tColdStart = nowMs();
          const prevIndexedCount = poolIdx.n;
          const bucket = poolIdx.b.get(prefixKey);
          if (bucket) {
            for (let i = 0; i < bucket.length; i++) {
              evaluateItem(bucket[i], bucket[i]._r);
            }
          }
          if (dataLen > syncThreshold && nowMs() - tColdStart >= 6) {
            coldBudgetExhausted = true;
          }
          // 2) Scan & index forward in pre-sorted pool within shared 6ms frame budget
          //    (small pools <= syncThreshold always index to completion synchronously)
          if ((!coldBudgetExhausted || dataLen <= syncThreshold) && tier1.length < maxResults * 2) {
            while (poolIdx.n < dataLen) {
              const item = indexItem(data[poolIdx.n], poolIdx.n);
              poolIdx.add(item);
              evaluateItem(item, poolIdx.n);
              poolIdx.n++;
              coldScanned++;
              if ((coldScanned & 127) === 0) {
                if (tier1.length >= maxResults * 2) break;
                if (dataLen > syncThreshold && nowMs() - tColdStart >= 6) {
                  coldBudgetExhausted = true;
                  break;
                }
              }
            }
          }
          if (poolIdx.n >= dataLen) {
            poolIdx.d = true;
            poolIdx.ci();
            if (prevIndexedCount > 0) {
              substringFallbackPools.push({ data, bucket, limit: prevIndexedCount });
            }
          } else {
            poolIdx.si();
          }
        }
      }

      // Fallback for mid-word substring matches only when prefix buckets yield no exact match and very few prefix matches
      if (tier1.length === 0 && tier2.length < 5 && substringFallbackPools.length > 0) {
        const tSubStart = nowMs();
        let subChecked = 0;
        let subTimedOut = false;
        for (let p = 0; p < substringFallbackPools.length && !subTimedOut; p++) {
          const { data, bucket, limit } = substringFallbackPools[p];
          const seenInBucket = bucket ? new Set(bucket) : null;
          for (let i = 0; i < limit; i++) {
            if ((subChecked & 1023) === 0 && subChecked > 0 && nowMs() - tSubStart > 4) {
              subTimedOut = true;
              break;
            }
            subChecked++;
            const item = data[i];
            if (seenInBucket && seenInBucket.has(item)) continue;
            if (item && typeof item === 'object' && item._fi) {
              if (
                item._nc.includes(normQ) ||
                (item._a && item._a.some((al) => al.norm.includes(normQ)))
              ) {
                evaluateItem(item, i);
              }
            } else {
              evaluateItem(item, i);
            }
          }
        }
      }
    } else {
      for (let p = 0; p < activePools.length; p++) {
        const data = activePools[p];
        const dataLen = data.length;
        for (let i = 0; i < dataLen; i++) {
          evaluateItem(data[i], i);
        }
      }
    }

    const strictCount = tier1.length + tier2.length + tier3.length;
    if (
      normQ.length >= 4 &&
      strictCount < maxResults &&
      !(coldBudgetExhausted && strictCount > 0)
    ) {
      const matchedItemsSet = new Set([...tier1, ...tier2, ...tier3].map((x) => x.item));
      const maxDist = normQ.length >= 7 ? 2 : 1;
      const qLen = normQ.length;
      const qHasSpace = normQ.includes(' ');
      const fuzzyBudgetMs =
        strictCount === 0
          ? coldBudgetExhausted
            ? Math.max(1, 8 - (nowMs() - tColdStart))
            : 10
          : 2;
      const tFuzzyStart = nowMs();
      let fuzzyChecked = 0;
      let fuzzyTimedOut = false;

      const evalFuzzyItem = (item, rank) => {
        if (!item || matchedItemsSet.has(item)) return;
        if (typeof item === 'object' && !item._fi) item = indexItem(item, rank);
        const isObj = typeof item === 'object';
        const rawLabel = isObj ? item._rl : getItemLabel(item);
        const normCleanLabel = isObj ? item._nc : normalizeStr(rawLabel);
        const words = isObj ? item._w : normCleanLabel ? normCleanLabel.split(' ') : [];
        const aliases = isObj ? item._a : null;

        let bestDist = maxDist + 1;
        let matchedAlias = null;
        const tryWord = (s, aliasRaw) => {
          if (Math.abs(s.length - qLen) > maxDist) return;
          const d = boundedDamerauLevenshtein(normQ, s, maxDist);
          if (d < bestDist) {
            bestDist = d;
            if (aliasRaw !== undefined) matchedAlias = aliasRaw;
          }
        };
        const tryWords = (listW, aliasRaw) => {
          if (qHasSpace || bestDist <= 1 || !listW) return;
          for (let w = 0; w < listW.length && bestDist > 1; w++) tryWord(listW[w], aliasRaw);
        };

        tryWord(normCleanLabel);
        tryWords(words);
        if (bestDist > 1 && aliases) {
          for (let j = 0; j < aliases.length && bestDist > 1; j++) {
            const al = aliases[j];
            tryWord(al.norm, al.raw);
            tryWords(al.words, al.raw);
          }
        }

        if (bestDist <= maxDist) {
          matchedItemsSet.add(item);
          tier4.push({
            item,
            ed: bestDist,
            v: isObj ? item._v : 0,
            n: normCleanLabel.length,
            r: isObj && typeof item._r === 'number' ? item._r : rank,
            nl: normCleanLabel,
            l: rawLabel,
            ma: matchedAlias,
          });
        }
      };

      const timedOut = () =>
        (fuzzyChecked & 255) === 0 &&
        fuzzyChecked > 0 &&
        nowMs() - tFuzzyStart > fuzzyBudgetMs &&
        (fuzzyTimedOut = true);

      for (let p = 0; p < activePools.length && !fuzzyTimedOut; p++) {
        const data = activePools[p];
        const poolIdx = useBucketIndex ? getPoolIndex(data) : null;
        const scanLimit = poolIdx && !poolIdx.d && strictCount > 0 ? poolIdx.n : data.length;
        const bucketSeen = new Set();
        const bucket = poolIdx?.b.size ? poolIdx.b.get(normQ.slice(0, 2)) : null;
        if (bucket) {
          for (let i = 0; i < bucket.length && !timedOut(); i++) {
            fuzzyChecked++;
            const it = bucket[i];
            bucketSeen.add(it);
            evalFuzzyItem(it, it._r);
          }
        }
        for (let i = 0; i < scanLimit && !fuzzyTimedOut && !timedOut(); i++) {
          fuzzyChecked++;
          const item = data[i];
          if (!bucketSeen.has(item)) evalFuzzyItem(item, i);
        }
      }
    }

    const sortFn = (a, b) => {
      if (b.v !== a.v) return b.v - a.v;
      if (a.n !== b.n) return a.n - b.n;
      if (a.r !== b.r) return a.r - b.r;
      return a.nl < b.nl ? -1 : a.nl > b.nl ? 1 : 0;
    };

    tier1.sort(sortFn);
    tier2.sort(sortFn);
    if (tier1.length + tier2.length < maxResults * 2) {
      tier3.sort(sortFn);
    }
    if (tier4.length > 0) {
      tier4.sort((a, b) => (a.ed !== b.ed ? a.ed - b.ed : sortFn(a, b)));
    }

    const rawCandidates = [...tier1, ...tier2, ...tier3, ...tier4];
    const candidateLimit = Math.min(rawCandidates.length, maxResults * 3);

    // Deduplicate top candidates by canonical player_id / club_id first (preserving distinct homonyms),
    // falling back to normalized name + canonical nationality + role bucket for legacy entries without IDs.
    const uniqueResults = [];
    const seenKeys = new Map();
    for (let i = 0; i < candidateLimit; i++) {
      const r = rawCandidates[i];
      const norm = r.nl || normalizeStr(r.l);
      let dedupeKey = norm;
      if (r.item && typeof r.item === 'object') {
        const pid =
          r.item.player_id != null && r.item.player_id !== '' ? String(r.item.player_id) : null;
        const cid = r.item.club_id != null && r.item.club_id !== '' ? String(r.item.club_id) : null;
        if (pid !== null) {
          dedupeKey = `pid:${pid}`;
        } else if (cid !== null) {
          dedupeKey = `cid:${cid}`;
        } else {
          const natKey =
            r.item._ck !== undefined
              ? r.item._ck
              : normalizeStr(canonicalizeCountry(getNat(r.item)));
          if (natKey) {
            const roleBucket =
              String(getPos(r.item)).trim().toLowerCase() === 'goalkeeper' ? 'gk' : 'outfield';
            dedupeKey = `${norm}|${natKey}|${roleBucket}`;
          } else if (r.item.id) {
            dedupeKey = `${norm}|${r.item.id}`;
          }
        }
      }
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.set(dedupeKey, r);
        uniqueResults.push(r);
        if (uniqueResults.length >= maxResults) break;
      } else {
        const existing = seenKeys.get(dedupeKey);
        if (
          r.v > existing.v ||
          (r.v === existing.v &&
            // eslint-disable-next-line no-control-regex
            /[^\x00-\x7F]/.test(r.l) &&
            // eslint-disable-next-line no-control-regex
            !/[^\x00-\x7F]/.test(existing.l))
        ) {
          const idx = uniqueResults.indexOf(existing);
          if (idx !== -1) {
            uniqueResults[idx] = r;
            seenKeys.set(dedupeKey, r);
          }
        }
      }
    }

    return uniqueResults.map((r) => {
      if (r.item && typeof r.item === 'object') {
        r.item._matchedAlias = r.ma;
      }
      return r.item;
    });
  }

  function appendHighlightedLabel(labelEl, text, query) {
    const normQ = normalizeStr(query);
    if (!normQ || typeof document.createTextNode !== 'function') {
      labelEl.textContent = text;
      return;
    }

    // Build normalized string with original character index map for accent-insensitive highlighting
    let normText = '';
    const origStart = [];
    const origEnd = [];
    let prevSpace = true;

    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      let chunk = '';
      if (c >= 65 && c <= 90) {
        chunk = String.fromCharCode(c + 32);
        prevSpace = false;
      } else if (c === 32 || c === 9 || c === 45 || c === 46 || c === 95 || c === 39) {
        if (!prevSpace) {
          chunk = ' ';
          prevSpace = true;
        }
      } else if (c > 127) {
        chunk =
          FAST_DIACRITIC_MAP[text[i]] ||
          text[i]
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
        if (chunk) prevSpace = false;
      } else {
        chunk = text[i];
        prevSpace = false;
      }

      for (let k = 0; k < chunk.length; k++) {
        normText += chunk[k];
        origStart.push(i);
        origEnd.push(i + 1);
      }
    }

    const matchIdx = normText.indexOf(normQ);
    if (matchIdx === -1) {
      labelEl.textContent = text;
      return;
    }

    const startPos = origStart[matchIdx];
    const endPos = origEnd[matchIdx + normQ.length - 1];
    if (startPos > 0) {
      labelEl.appendChild(document.createTextNode(text.slice(0, startPos)));
    }
    const mark = $el('mark');
    mark.className = 'fa-match-highlight';
    mark.textContent = text.slice(startPos, endPos);
    labelEl.appendChild(mark);
    if (endPos < text.length) {
      labelEl.appendChild(document.createTextNode(text.slice(endPos)));
    }
  }

  function buildErrorRow(message, isFooter) {
    const row = $el('div');
    row.className = isFooter ? 'fa-dropdown-error-footer' : 'fa-dropdown-error';
    row.setAttribute('data-fa-dropdown-error', isFooter ? 'partial' : 'empty');

    const content = $el('div');
    content.className = 'fa-dropdown-error-content';

    const icon = $el('span');
    icon.className = 'fa-dropdown-error-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"/></svg>';
    content.appendChild(icon);

    const text = $el('span');
    text.className = 'fa-dropdown-error-text';
    text.textContent = message;
    content.appendChild(text);

    const retryBtn = $el('button');
    retryBtn.type = 'button';
    retryBtn.setAttribute('type', 'button');
    retryBtn.className = 'fa-dropdown-retry-btn';
    retryBtn.textContent = i18nText('catalog_retry', null, 'Retry');
    retryBtn.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      runQuery((input.value || '').trim() || lastQuery, { focusInput: true });
    });
    retryBtn.addEventListener('keydown', (e) => {
      if (!e) return;
      if (e.key === 'Escape') {
        e.preventDefault?.();
        closeList(false);
        input.focus();
      } else if (e.key === 'Tab' && !e.shiftKey) {
        closeList(false);
      }
    });

    row.appendChild(content);
    row.appendChild(retryBtn);
    return row;
  }

  function renderList(items, query, opts) {
    const fetchError = Boolean(opts && opts.fetchError);
    listboxEl.innerHTML = '';
    feedbackEl.innerHTML = '';
    activeIndex = -1;
    currentItems = items;
    removeAttr(input, 'aria-activedescendant');

    if (!items.length) {
      if (fetchError) {
        const errMsg = i18nText(
          isClubDropdown ? 'catalog_error_clubs' : 'catalog_error_players',
          null,
          `Could not load ${isClubDropdown ? 'club' : 'player'} list. Check your connection.`
        );
        listboxEl.classList.add('hidden');
        feedbackEl.appendChild(buildErrorRow(errMsg, false));
        feedbackEl.classList.remove('hidden');
        list.classList.remove('hidden');
        positionList();
        input.setAttribute('aria-expanded', 'false');
        announceStatus(errMsg);
        return;
      }
      const trimmedQuery = String(typeof query === 'string' ? query : input.value || '').trim();
      if (trimmedQuery.length >= getMinQueryLength()) {
        const emptyMsg = i18nText(
          isClubDropdown ? 'no_matches_club' : 'no_matches',
          null,
          `No matching ${isClubDropdown ? 'clubs' : 'players'} found`
        );
        const row = $el('div');
        row.className = 'fa-dropdown-empty';
        row.textContent = emptyMsg;
        listboxEl.classList.add('hidden');
        feedbackEl.appendChild(row);
        feedbackEl.classList.remove('hidden');
        list.classList.remove('hidden');
        positionList();
        input.setAttribute('aria-expanded', 'false');
        announceStatus(emptyMsg);
        return;
      }
      closeList(false);
      if (statusEl) {
        statusEl.textContent = '';
      }
      return;
    }

    const frag =
      typeof document.createDocumentFragment === 'function'
        ? document.createDocumentFragment()
        : null;
    const target = frag || listboxEl;
    const activeQuery = typeof query === 'string' ? query : (input.value || '').trim();

    const alreadyUsedLabel = i18nText(
      'badge_already_used',
      null,
      isSpanishLocale() ? 'Ya usado' : 'Already Used'
    );

    items.forEach((item, idx) => {
      const used = isItemUsed(item);
      const row = $el('div');
      row.className = used ? 'fa-dropdown-row fa-dropdown-row-used' : 'fa-dropdown-row';
      row.id = `${cfg.listId}-row-${idx}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false');
      if (used) {
        row.setAttribute('aria-disabled', 'true');
      }

      const itemLabel = getItemLabel(item);
      const label = $el('span');
      appendHighlightedLabel(label, itemLabel, activeQuery);
      row.appendChild(label);

      // Note: Secondary bracketed alias hints are suppressed for clean UI

      if (effectiveBadgeFn) {
        const badgeText = effectiveBadgeFn(item);
        const isAllAlias =
          item &&
          (/\(\s*all\s*\)$/i.test(itemLabel) ||
            (typeof item === 'object' &&
              (/\(\s*all\s*\)$/i.test(item.Name || item.name || item.player_name || '') ||
                (!getPos(item) && !getNat(item)))));
        if (badgeText && !isAllAlias) {
          const disambig =
            item && typeof item === 'object'
              ? String(item.Disambiguator || item.disambiguator || '').trim()
              : '';
          const fullBadgeText =
            disambig && !badgeText.toLowerCase().includes(disambig.toLowerCase())
              ? `${badgeText} · ${disambig}`
              : badgeText;
          const badge = $el('span');
          badge.className = 'fa-row-badge';
          badge.textContent = fullBadgeText;
          row.appendChild(badge);
        }
      }

      if (used) {
        const usedBadge = $el('span');
        usedBadge.className = 'fa-row-badge fa-row-badge-used';
        usedBadge.textContent = alreadyUsedLabel;
        row.appendChild(usedBadge);
      }

      if (!used) {
        row.addEventListener('click', () => select(item));
      }
      target.appendChild(row);
    });

    if (frag) {
      listboxEl.appendChild(frag);
    }
    listboxEl.classList.remove('hidden');

    const partialMsg = fetchError
      ? i18nText('catalog_partial_offline', null, 'Offline — showing cached results.')
      : '';
    if (fetchError) {
      feedbackEl.appendChild(buildErrorRow(partialMsg, true));
      feedbackEl.classList.remove('hidden');
    } else {
      feedbackEl.classList.add('hidden');
    }

    const wasHidden = list.classList.contains('hidden');
    list.classList.remove('hidden');
    if (wasHidden && allowAutoScroll) {
      ensureInputVisible();
      allowAutoScroll = false;
    }
    positionList();
    input.setAttribute('aria-expanded', 'true');
    const countMsg =
      items.length === 1
        ? i18nText('results_available_one', null, '1 result available')
        : i18nText(
            'results_available_many',
            { count: items.length },
            `${items.length} results available`
          );
    announceStatus(fetchError ? `${countMsg}. ${partialMsg}` : countMsg);
  }

  function highlight(idx) {
    currentItems.forEach((_, i) => {
      const row = $id(`${cfg.listId}-row-${i}`);
      if (!row) return;
      const isActive = i === idx;
      row.classList.toggle('fa-active', isActive);
      row.setAttribute('aria-selected', isActive ? 'true' : 'false');
      if (isActive) row.scrollIntoView({ block: 'nearest' });
    });
    if (idx >= 0 && idx < currentItems.length) {
      input.setAttribute('aria-activedescendant', `${cfg.listId}-row-${idx}`);
    } else {
      removeAttr(input, 'aria-activedescendant');
    }
  }

  function select(item) {
    selectedItem = item;
    lastFetchError = false;
    input.value = getItemLabel(item);
    closeList(false);
    if (statusEl) statusEl.textContent = '';
    $id('error-message')?.classList.add('hidden');
    syncClearButton();
    if (!cfg.keepFocusOnSelect && isCoarsePointerDevice()) input.blur?.();
    else input.focus?.();
    cfg.onSelect?.(item);
  }

  // Public method — call after programmatic value set to reset selection
  this.clearSelection = () => {
    selectedItem = null;
  };

  // Public method — returns the currently selected item (null if none)
  this.getSelected = () => selectedItem;

  // Public method — returns whether the latest catalog fetch failed
  this.hasFetchError = () => lastFetchError;

  // Public method — report submit error (fetch error or fallback) and clear stale selection
  this.reportSubmitError = (opts) =>
    reportCatalogError(this, Object.assign({ entity: isClubDropdown ? 'clubs' : 'players' }, opts));

  // Public method — update dataset
  this.setData = (newData) => {
    cfg.data = newData;
    rebuildIndex();
  };

  // Public method — clear the input & selection
  this.reset = () => {
    clearTimeout(debounceTimer);
    clearTimeout(loadingTimer);
    ++requestSeq;
    input.value = '';
    selectedItem = null;
    lastFetchError = false;
    lastQuery = '';
    closeList(true);
    if (statusEl) statusEl.textContent = '';
    syncClearButton();
  };

  function runQuery(rawQ, opts) {
    clearTimeout(loadingTimer);
    const q = String(rawQ || '').trim();
    lastQuery = q;
    const mySeq = ++requestSeq;

    if (!q || q.length < getMinQueryLength()) {
      lastFetchError = false;
      closeList(true);
      if (statusEl) statusEl.textContent = '';
      return Promise.resolve([]);
    }
    const renderPools = (pools, failed) => {
      lastFetchError = failed;
      activeRenderPools = pools;
      activeRenderQuery = q;
      const matches = searchAndRankPools(pools, q).slice(0, maxResults);
      renderList(matches, q, { fetchError: failed });
      return matches;
    };

    if (!catalogType) return Promise.resolve(renderPools([cfg.data], false));

    const cached = FootyCatalog.getCachedForQuery(catalogType, q);
    if (cached !== null) return Promise.resolve(renderPools([cfg.data, cached], false));

    // Subtle loading indicator only if fetch takes >120ms
    loadingTimer = setTimeout(() => {
      if (mySeq === requestSeq && input.value.trim() === q) {
        showLoading();
      }
    }, 120);

    const fetchPromise = FootyCatalog.loadQueryResult(catalogType, q);

    const finishFetch = (failed, poolSource) => {
      clearTimeout(loadingTimer);
      if (mySeq !== requestSeq || input.value.trim() !== q) return null;
      const matches = renderPools([cfg.data, poolSource], failed);
      if (opts?.focusInput) input.focus();
      return matches;
    };

    return fetchPromise
      .then((res) => {
        const failed = !(res && res.ok);
        return finishFetch(failed, failed ? FootyCatalog.getLoadedItems(catalogType) : res.items);
      })
      .catch(() => finishFetch(true, FootyCatalog.getLoadedItems(catalogType)));
  }

  // Public method — retry fetching the active or most recent query without clearing input
  this.retryLastQuery = (opts) => {
    clearTimeout(debounceTimer);
    const q = (input.value || '').trim() || lastQuery;
    if (!q) return Promise.resolve([]);
    return runQuery(q, opts);
  };

  // Debounce helper
  let debounceTimer = null;
  input.addEventListener('input', () => {
    syncClearButton();
    clearTimeout(debounceTimer);
    clearTimeout(loadingTimer);
    selectedItem = null; // typing invalidates a previous selection
    ++requestSeq; // invalidate any in-flight request immediately
    let delay = 80;
    if (catalogType) {
      const q = String(input.value || '').trim();
      delay =
        !q || q.length < getMinQueryLength() || FootyCatalog.getCachedForQuery(catalogType, q)
          ? 20
          : typeof cfg.remoteDebounceMs === 'number'
            ? cfg.remoteDebounceMs
            : FootyCatalog.isSplitPrefix?.(catalogType, q)
              ? 220
              : 150;
    }
    debounceTimer = setTimeout(() => {
      runQuery(input.value);
    }, delay);
  });

  input.addEventListener('keydown', (e) => {
    if (list.classList.contains('hidden')) {
      if (
        e.key === 'Escape' &&
        String(input.value || '').length > 0 &&
        !input.disabled &&
        !input.readOnly
      ) {
        e.preventDefault?.();
        this.reset();
        $id('error-message')?.classList.add('hidden');
        input.focus?.();
      }
      // No dropdown open — Enter submits directly
      return;
    }
    if (!currentItems.length) {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeList(false);
      } else if (e.key === 'Tab' && !lastFetchError) {
        closeList(false);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const start = activeIndex < 0 ? 0 : (activeIndex + 1) % currentItems.length;
      activeIndex = findNextSelectableIndex(start, 1);
      highlight(activeIndex);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      const start =
        activeIndex < 0
          ? currentItems.length - 1
          : (activeIndex - 1 + currentItems.length) % currentItems.length;
      activeIndex = findNextSelectableIndex(start, -1);
      highlight(activeIndex);
    } else if (e.key === 'Enter') {
      const targetIdx =
        activeIndex >= 0 && !isItemUsed(currentItems[activeIndex])
          ? activeIndex
          : findFirstSelectableIndex();
      e.preventDefault();
      if (e.stopImmediatePropagation) e.stopImmediatePropagation();
      if (targetIdx >= 0) {
        select(currentItems[targetIdx]);
      }
    } else if (e.key === 'Tab') {
      if (!lastFetchError) {
        closeList(false);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeList(false);
    }
  });

  // Public method — get active highlighted index (-1 if none)
  this.getActiveIndex = () => activeIndex;

  // Public method — select highlighted item, or fall back to top selectable result
  this.selectHighlightedOrTop = () => {
    if (!currentItems.length) return null;
    const targetIdx =
      activeIndex >= 0 && !isItemUsed(currentItems[activeIndex])
        ? activeIndex
        : findFirstSelectableIndex();
    if (targetIdx < 0) return null;
    const item = currentItems[targetIdx];
    select(item);
    return item;
  };

  // Public method — reposition dropdown within the current visual viewport
  this.positionList = positionList;

  // Public method — resolve top matching item for a query string (sync, uses local + cached shards)
  this.getTopMatch = (query) => {
    const q = (query || input.value || '').trim();
    if (!q) return null;
    const pools = catalogType
      ? [
          cfg.data,
          FootyCatalog.getCachedForQuery(catalogType, q) ||
            FootyCatalog.getLoadedItems(catalogType),
        ]
      : [cfg.data];
    const matches = searchAndRankPools(pools, q, 2000);
    return matches.length > 0 ? matches[0] : null;
  };

  // Public method — async match resolver for form submission (fetches shard if needed)
  this.resolveMatch = async (query, opts) => {
    const q = (query || input.value || '').trim();
    if (!q) {
      lastFetchError = false;
      return null;
    }
    const exactOnly = Boolean(opts && opts.exactOnly);
    const matchFn = catalogType === 'clubs' ? isClubMatch : isPlayerMatch;

    if (selectedItem && matchFn(selectedItem, q)) {
      lastFetchError = false;
      return selectedItem;
    }

    const local = Array.isArray(cfg.data) ? cfg.data : [];
    const normQ = normalizeStr(q);
    const findExact = (arr) =>
      arr.find((it) => it && normalizeStr(getItemLabel(it)) === normQ) ||
      arr.find((it) => it && matchFn(it, q)) ||
      null;

    const localExact = findExact(local);
    if (localExact) {
      lastFetchError = false;
      return localExact;
    }

    let remoteSource = null;
    if (catalogType) {
      const cached = FootyCatalog.getCachedForQuery(catalogType, q);
      if (cached !== null) {
        lastFetchError = false;
        remoteSource = cached;
      } else {
        const res = await FootyCatalog.loadQueryResult(catalogType, q);
        const failed = !(res && res.ok);
        lastFetchError = failed;
        remoteSource = failed ? FootyCatalog.getLoadedItems(catalogType) : res.items;
      }
      if (Array.isArray(remoteSource) && remoteSource.length > 0) {
        const remoteExact = findExact(remoteSource);
        if (remoteExact) return remoteExact;
      }
    } else {
      lastFetchError = false;
    }

    if (exactOnly) return null;
    const ranked = searchAndRankPools(remoteSource ? [local, remoteSource] : [local], q, 2000);
    return ranked.length > 0 ? ranked[0] : null;
  };

  // Public method — get current matching items
  this.getCurrentItems = () => currentItems;

  input.addEventListener('focus', () => {
    syncClearButton();
    inputFocused = true;
    allowAutoScroll = true;
    [, , lastVvHeight, wasKeyboardOpen] = readVv();
    ensureInputVisible();
  });

  input.addEventListener('blur', () => {
    inputFocused = false;
    allowAutoScroll = false;
  });

  const handleViewportScroll = () => {
    if (!list || list.classList.contains('hidden')) return;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      if (positionRafId !== null) return;
      positionRafId = window.requestAnimationFrame(() => {
        if (positionRafId === null) return;
        positionRafId = null;
        positionList();
      });
    } else {
      positionList();
    }
  };
  const handleViewportResize = () => {
    const [, , vvH, kb] = readVv();
    if (inputFocused && kb && (!wasKeyboardOpen || vvH < lastVvHeight - 20)) {
      ensureInputVisible();
    }
    wasKeyboardOpen = kb;
    lastVvHeight = vvH;
    handleViewportScroll();
  };
  const vv = typeof window !== 'undefined' && window.visualViewport;
  if (vv?.addEventListener) {
    vv.addEventListener('resize', handleViewportResize);
    vv.addEventListener('scroll', handleViewportScroll);
  } else {
    window?.addEventListener?.('resize', handleViewportResize);
  }
  window?.addEventListener?.('scroll', handleViewportScroll, { passive: true });

  const handleDocumentClick = (e) => {
    if (
      !input.contains?.(e.target) &&
      !list.contains?.(e.target) &&
      !clearBtn?.contains?.(e.target)
    )
      closeList(false);
  };
  document.addEventListener('click', handleDocumentClick);

  // Public method — tear down listeners, timers, and pending animation frames
  this.destroy = () => {
    closeList(true);
    clearTimeout(debounceTimer);
    debounceTimer = null;
    if (clearBtn) {
      clearBtn.removeEventListener?.('mousedown', handleClearMouseDown);
      clearBtn.removeEventListener?.('click', handleClearClick);
      if (clearBtn._faOnMouseDown === handleClearMouseDown) delete clearBtn._faOnMouseDown;
      if (clearBtn._faOnClick === handleClearClick) delete clearBtn._faOnClick;
      clearBtn.classList.add('hidden');
    }
    if (localPoolIndex) {
      localPoolIndex.cancel();
      localPoolIndex = null;
    }
    if (vv?.addEventListener) {
      vv.removeEventListener?.('resize', handleViewportResize);
      vv.removeEventListener?.('scroll', handleViewportScroll);
    } else {
      window?.removeEventListener?.('resize', handleViewportResize);
    }
    window?.removeEventListener?.('scroll', handleViewportScroll);
    document.removeEventListener?.('click', handleDocumentClick);
  };
}

export function reportCatalogError(dropdown, opts = {}) {
  const isFetchErr = Boolean(
    dropdown && typeof dropdown.hasFetchError === 'function' && dropdown.hasFetchError()
  );
  const errEl =
    typeof opts.errorEl === 'string' ? $id(opts.errorEl) : opts.errorEl || $id('error-message');
  if (errEl && errEl.dataset && !errEl.dataset.defaultMsg && errEl.textContent) {
    errEl.dataset.defaultMsg = errEl.textContent.trim();
  }
  const isClub = opts.entity === 'clubs' || opts.entity === 'club';
  let msg;
  if (isFetchErr) {
    const key = isClub ? 'catalog_submit_error_clubs' : 'catalog_submit_error_players';
    const fallback = isSpanishLocale()
      ? isClub
        ? 'No se pudo verificar el club — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'
        : 'No se pudo verificar el jugador — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'
      : isClub
        ? 'Could not verify club — connection issue. Check your connection and try again.'
        : 'Could not verify player — connection issue. Check your connection and try again.';
    msg = _tKey(key, fallback);
  } else {
    msg = opts.fallbackMsg || errEl?.dataset?.defaultMsg || '';
  }
  showGuessError(msg, errEl);
  if (opts.clearSelection !== false && dropdown && typeof dropdown.clearSelection === 'function') {
    dropdown.clearSelection();
  }
  return isFetchErr;
}

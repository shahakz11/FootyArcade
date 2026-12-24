// Unified accessible autocomplete combobox component
import {
  $id,
  $el,
  isSpanishLocale,
  prefersReducedMotion,
  _tKey,
  faIconSvg,
  ICON_CLOSE,
} from './core.js';

const _DD_ICON_WARNING =
  'M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0M12 9v4m0 4h.01';
import { showGuessError } from './accessibility.js';
import {
  FAST_DIACRITIC_MAP,
  normalizeStr,
  canonicalizeCountry,
  isClubMatch,
  isPlayerMatch,
} from './normalization.js';
import { FootyCatalog, matchExactInList } from './catalog.js';

const isObj = (v) => Boolean(v && typeof v === 'object');
const getNat = (p) =>
  (p && (p.Nationality || p.nationality || p.country || p.country_of_citizenship)) || '';
const getPos = (p) => (p && (p.Position || p.position)) || '';
const ALL_SUFFIX_RE = /\(\s*all\s*\)$/i;
const stripAll = (s) =>
  String(s || '')
    .replace(/\s*\(\s*all\s*\)$/i, '')
    .trim();

export function formatPlayerBadge(p) {
  if (!isObj(p)) return '';
  const name = p.Name || p.name || p.player_name || '';
  if (name && ALL_SUFFIX_RE.test(name)) return '';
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
    return isObj(item)
      ? item.name || item.Name || item.player_name || item.club_name || ''
      : String(item || '');
  }

  const maxResults = cfg.maxResults || 25;
  const fuzzyStrictThreshold =
    typeof cfg.fuzzyStrictThreshold === 'number' ? cfg.fuzzyStrictThreshold : 5;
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

  const setAttr = (el, k, v) => el.setAttribute(k, v);
  const removeAttr = (el, name) => {
    if (el?.removeAttribute) el.removeAttribute(name);
    else el?.setAttribute?.(name, '');
  };
  const isHidden = (el) => el.classList.contains('hidden');
  const setHidden = (el, hidden) => el.classList.toggle('hidden', hidden);
  const mkEl = (tag, cls, text) => {
    const e = $el(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  const placeholderText = input.getAttribute?.('placeholder') || input.placeholder || '';
  const isClubDropdown = cfg.entityType === 'club' || /\bclub\b/i.test(placeholderText);

  const listboxId = `${cfg.listId}-listbox`;
  const feedbackId = `${cfg.listId}-feedback`;

  // WAI-ARIA 1.2 editable combobox with list autocomplete
  setAttr(input, 'role', 'combobox');
  setAttr(input, 'aria-autocomplete', 'list');
  setAttr(input, 'aria-expanded', 'false');
  setAttr(input, 'aria-controls', listboxId);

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
        ? _tKey('label_guess_club', 'Guess club')
        : _tKey('label_guess_player', 'Guess player'));
    setAttr(input, 'aria-label', fallbackName);
  }

  // Keep #autocomplete-list as a neutral popup shell; host listbox and sibling feedback inside
  const existingListAriaLabel = list.getAttribute?.('aria-label') || null;
  removeAttr(list, 'role');
  removeAttr(list, 'aria-label');
  list.classList.add('fa-dropdown-shell');

  const findChildById = (parent, id) =>
    parent?.children ? Array.from(parent.children).find((c) => c && c.id === id) || null : null;
  const ensureChild = (id, cls) => {
    let el = findChildById(list, id);
    if (!el) {
      el = mkEl('div', cls);
      el.id = id;
      list.appendChild(el);
    } else {
      el.className = cls;
    }
    return el;
  };
  const listboxEl = ensureChild(listboxId, 'fa-dropdown-listbox hidden');
  setAttr(listboxEl, 'role', 'listbox');
  setAttr(
    listboxEl,
    'aria-label',
    cfg.listboxLabel ||
      existingListAriaLabel ||
      (isClubDropdown
        ? _tKey('listbox_matching_clubs', 'Matching clubs')
        : _tKey('listbox_matching_players', 'Matching players'))
  );

  const feedbackEl = ensureChild(feedbackId, 'fa-dropdown-feedback hidden');

  // Visually hidden polite status live region for debounced match-count announcements
  const statusId = `${cfg.listId}-status`;
  let statusEl = $id(statusId);
  if (!statusEl || String(statusEl.getAttribute?.('role') || '') !== 'status') {
    statusEl = mkEl('div', 'fa-sr-only');
    statusEl.id = statusId;
    setAttr(statusEl, 'role', 'status');
    setAttr(statusEl, 'aria-live', 'polite');
    setAttr(statusEl, 'aria-atomic', 'true');
    if (list.parentNode?.appendChild) list.parentNode.appendChild(statusEl);
    else document.body?.appendChild?.(statusEl);
  }

  // Inline clear button inside input's relative wrapper (guarded for headless tests without parentNode)
  const clearBtnId = `${cfg.inputId}-clear-btn`;
  let clearBtn = null;
  const clearBtnLabel = () => _tKey('clear_search_aria', 'Clear search');
  const clearBtnParent = input.parentNode?.appendChild ? input.parentNode : null;

  function syncClearButton() {
    if (!clearBtn) return;
    setAttr(clearBtn, 'aria-label', clearBtnLabel());
    const hasValue = String(input.value || '').length > 0;
    const isInteractive = !input.disabled && !input.readOnly;
    setHidden(clearBtn, !(hasValue && isInteractive));
  }

  const trimInput = () => String(input.value || '').trim();
  const clearAndFocus = () => {
    this.reset();
    $id('error-message')?.classList.add('hidden');
    input.focus?.();
  };
  const handleClearMouseDown = (e) => e?.preventDefault?.();
  const handleClearClick = (e) => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    if (input.disabled || input.readOnly) {
      syncClearButton();
      return;
    }
    clearAndFocus();
  };

  if (clearBtnParent) {
    clearBtn = findChildById(clearBtnParent, clearBtnId);
    if (!clearBtn) {
      clearBtn = mkEl('button', 'fa-dropdown-clear-btn hidden');
      clearBtn.id = clearBtnId;
      clearBtn.innerHTML = faIconSvg(ICON_CLOSE, 16, '', '', 2.2);
      clearBtnParent.appendChild(clearBtn);
    } else {
      clearBtn._faOnMouseDown &&
        clearBtn.removeEventListener?.('mousedown', clearBtn._faOnMouseDown);
      clearBtn._faOnClick && clearBtn.removeEventListener?.('click', clearBtn._faOnClick);
    }
    clearBtn.type = 'button';
    setAttr(clearBtn, 'type', 'button');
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
    if (positionRafId === null) return;
    if (typeof window !== 'undefined') window.cancelAnimationFrame?.(positionRafId);
    positionRafId = null;
  }

  const readVv = () => {
    const ih = window.innerHeight || 0;
    const vv = window.visualViewport;
    const h = vv?.height > 0 ? vv.height : ih;
    return [ih, vv, h, ih > 0 && h < ih - 100];
  };

  const docScrollH = () => document.documentElement?.scrollHeight || 0;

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
    const scrollH = docScrollH();
    const viewH = ih > 0 ? Math.min(ih, vvH) : vvH;
    const maxByDoc = scrollH > 0 ? Math.max(0, scrollH - (window.scrollY || 0) - viewH) : needed;
    const dy = Math.round(Math.min(needed, maxByTop, maxByDoc));
    if (dy <= 8) return;

    window.scrollBy({ top: dy, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    if (kb) allowAutoScroll = false;
  }

  function positionList() {
    cancelScheduledPosition();
    if (!list || isHidden(list) || !input.getBoundingClientRect) return;
    const [, vv, vvH, kb] = readVv();
    if (vvH <= 0) return;

    const r = input.getBoundingClientRect();
    const spaceBelow = (vv?.offsetTop || 0) + vvH - r.bottom - 16;
    const scrollH = docScrollH();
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

    for (const [k, v] of [
      ['top', '100%'],
      ['bottom', 'auto'],
      ['marginTop', '8px'],
      ['marginBottom', '0px'],
      [
        'maxHeight',
        `${Math.min(240, Math.max(0, Math.floor(kb ? spaceBelow : Math.max(spaceBelow, docBelow))))}px`,
      ],
    ])
      setStyle(k, v);
  }

  let dlBufPrevPrev = new Int32Array(64);
  let dlBufPrev = new Int32Array(64);
  let dlBufCurr = new Int32Array(64);

  function boundedDamerauLevenshtein(a, b, maxDist) {
    const m = a.length;
    const n = b.length;
    const over = maxDist + 1;
    if (Math.abs(m - n) > maxDist) return over;
    if (!m || !n) return (m || n) <= maxDist ? m || n : over;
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
      if (rowMin > maxDist) return over;
      [prevPrev, prev, curr] = [prev, curr, prevPrev];
    }
    return prev[n];
  }

  function closeList(clearItems) {
    cancelScheduledPosition();
    clearTimeout(loadingTimer);
    setHidden(list, true);
    setHidden(listboxEl, true);
    setHidden(feedbackEl, true);
    setAttr(input, 'aria-expanded', 'false');
    removeAttr(input, 'aria-activedescendant');
    activeIndex = -1;
    if (clearItems) {
      currentItems = [];
      activeRenderPools = null;
      activeRenderQuery = '';
    }
    clearTimeout(statusTimer);
  }

  function showFeedbackOnly(row, announceMsg) {
    setHidden(listboxEl, true);
    feedbackEl.appendChild(row);
    setHidden(feedbackEl, false);
    setHidden(list, false);
    positionList();
    setAttr(input, 'aria-expanded', 'false');
    if (announceMsg) announceStatus(announceMsg);
  }

  function showLoading() {
    listboxEl.innerHTML = '';
    feedbackEl.innerHTML = '';
    activeIndex = -1;
    currentItems = [];
    removeAttr(input, 'aria-activedescendant');
    const row = mkEl(
      'div',
      'fa-dropdown-loading',
      _tKey('searching', isSpanishLocale() ? 'Buscando...' : 'Searching...')
    );
    setAttr(row, 'role', 'status');
    setAttr(row, 'aria-live', 'polite');
    showFeedbackOnly(row);
  }

  function indexItem(item, rank) {
    const obj = isObj(item);
    if (obj && item._fi) {
      if (typeof rank === 'number' && item._r === undefined) item._r = rank;
      return item;
    }
    const rawLabel = getItemLabel(item);
    const cleanLabel = stripAll(rawLabel);
    const normCleanLabel = normalizeStr(cleanLabel);
    const normLabel = cleanLabel === rawLabel ? normCleanLabel : normalizeStr(rawLabel);
    const words = normCleanLabel ? normCleanLabel.split(' ') : [];

    let aliasObjs = null;
    const aliases =
      (obj && (item.Aliases || item.aliases || item.AltNames || item.alt_names)) || [];
    if (Array.isArray(aliases) && aliases.length > 0) {
      aliasObjs = [];
      for (let j = 0; j < aliases.length; j++) {
        const a = aliases[j];
        const normA = normalizeStr(stripAll(a));
        if (normA) aliasObjs.push({ raw: a, norm: normA, words: normA.split(' ') });
      }
    }

    const value =
      typeof cfg.valueFn === 'function'
        ? Number(cfg.valueFn(item)) || 0
        : obj
          ? Number(
              item.MarketValue || item.market_value || item.highest_market_value || item.value || 0
            ) || 0
          : 0;

    if (obj) {
      const rawNat = getNat(item);
      item._fi = true;
      item._rl = rawLabel;
      item._nc = normCleanLabel;
      item._nl = normLabel;
      item._w = words;
      item._a = aliasObjs;
      item._v = value;
      item._ck = rawNat ? normalizeStr(canonicalizeCountry(rawNat)) : '';
      item._r = typeof rank === 'number' ? rank : 0;
    }
    return item;
  }

  // ── Per-source reusable 2-character prefix bucket index ──
  const INDEX_CHUNK_SIZE = 2000;
  const SYNC_INDEX_THRESHOLD = 500;
  const poolIndexCache = new WeakMap();
  const exactIndexCache = new WeakMap();
  let localPoolIndex = null;
  let activeRenderPools = null;
  let activeRenderQuery = '';

  function createPoolIndex(items) {
    const poolItems = Array.isArray(items) ? items : [];
    let idleHandle = null;
    let idleUsesRic = false;
    let cancelled = false;
    const pool = {
      len: poolItems.length,
      b: new Map(),
      n: 0,
      d: false,

      add(item) {
        if (!isObj(item)) return;
        const prefixes = new Set();
        const addPrefix = (s) => {
          if (s && s.length >= 2) prefixes.add(s.slice(0, 2));
        };
        const addWords = (ws) => {
          if (!ws) return;
          for (let w = 0; w < ws.length; w++) addPrefix(ws[w]);
        };
        addPrefix(item._nc);
        addWords(item._w);
        if (item._a) {
          for (let a = 0; a < item._a.length; a++) {
            addPrefix(item._a[a].norm);
            addWords(item._a[a].words);
          }
        }
        for (const key of prefixes) {
          let bucket = pool.b.get(key);
          if (!bucket) pool.b.set(key, (bucket = []));
          bucket.push(item);
        }
      },

      ci() {
        if (idleHandle === null) return;
        if (idleUsesRic && window.cancelIdleCallback) window.cancelIdleCallback(idleHandle);
        else clearTimeout(idleHandle);
        idleHandle = null;
      },

      cancel() {
        cancelled = true;
        pool.ci();
      },

      si() {
        if (cancelled || pool.d || idleHandle !== null) return;
        if (window.requestIdleCallback) {
          idleUsesRic = true;
          idleHandle = window.requestIdleCallback(indexChunk, { timeout: 200 });
        } else {
          idleUsesRic = false;
          const t = setTimeout(indexChunk, 16);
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
          !isHidden(list) &&
          trimInput() === activeRenderQuery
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

    if (poolItems.length <= SYNC_INDEX_THRESHOLD) {
      for (let i = 0; i < poolItems.length; i++) pool.add(indexItem(poolItems[i], i));
      pool.n = poolItems.length;
      pool.d = true;
    } else {
      pool.si();
    }

    return pool;
  }

  function getPoolIndex(items) {
    if (!Array.isArray(items)) return null;
    let idx = poolIndexCache.get(items);
    if (!idx || idx.len !== items.length) {
      idx?.cancel();
      idx = createPoolIndex(items);
      poolIndexCache.set(items, idx);
    }
    if (items === cfg.data) localPoolIndex = idx;
    return idx;
  }

  function rebuildIndex() {
    localPoolIndex?.cancel();
    if (Array.isArray(cfg.data)) poolIndexCache.delete(cfg.data);
    localPoolIndex = getPoolIndex(cfg.data);
  }

  rebuildIndex();

  function searchAndRankPools(pools, query, syncThreshold = SYNC_INDEX_THRESHOLD) {
    const normQ = normalizeStr(query);
    if (!normQ) return [];
    const activePools = Array.isArray(pools)
      ? [...new Set(pools.filter((a) => Array.isArray(a) && a.length))]
      : [];
    if (!activePools.length) return [];

    const tier1 = [];
    const tier2 = [];
    const tier3 = [];
    const tier4 = [];

    const unpackItem = (item, rank) => {
      const obj = isObj(item);
      if (obj && !item._fi) item = indexItem(item, rank);
      const rawLabel = obj ? item._rl : getItemLabel(item);
      const normCleanLabel = obj ? item._nc : normalizeStr(rawLabel);
      return [
        item,
        obj,
        rawLabel,
        normCleanLabel,
        obj ? item._w : normCleanLabel ? normCleanLabel.split(' ') : [],
        obj ? item._a : null,
        obj && typeof item._r === 'number' ? item._r : rank,
      ];
    };

    function evaluateItem(item, rank) {
      const [it, obj, rawLabel, normCleanLabel, words, aliases, itemRank] = unpackItem(item, rank);
      const normLabel = obj ? it._nl : normCleanLabel;

      const matchTier = (norm, ws) =>
        norm === normQ || ws.indexOf(normQ) !== -1
          ? 1
          : norm.startsWith(normQ) || ws.some((w) => w.startsWith(normQ))
            ? 2
            : norm.includes(normQ)
              ? 3
              : 99;

      let matches = normCleanLabel.includes(normQ) || normLabel.includes(normQ);
      let matchedAlias = null;
      let bestAliasTier = 99;

      if (aliases) {
        for (let j = 0; j < aliases.length; j++) {
          const al = aliases[j];
          const t = matchTier(al.norm, al.words);
          if (t < 99) {
            matches = true;
            if (t < bestAliasTier) {
              bestAliasTier = t;
              matchedAlias = al.raw;
            }
          }
        }
      }

      if (!matches && cfg.filterFn) matches = cfg.filterFn(it, query);
      if (!matches) return;

      const tier = Math.min(matchTier(normCleanLabel, words), bestAliasTier, 4);
      const entry = {
        item: it,
        v: obj ? it._v : 0,
        n: normCleanLabel.length,
        r: itemRank,
        nl: normCleanLabel,
        l: rawLabel,
        ma: matchedAlias,
      };
      (tier === 1 ? tier1 : tier === 2 ? tier2 : tier3).push(entry);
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

        const bucket = poolIdx.b.get(prefixKey);
        if (bucket) {
          for (let i = 0; i < bucket.length; i++) evaluateItem(bucket[i], bucket[i]._r);
        }

        if (poolIdx.d) {
          substringFallbackPools.push({ data, bucket, limit: dataLen });
        } else {
          // Cold first-keystroke before idle indexing completes:
          if (tColdStart === 0) tColdStart = nowMs();
          const prevIndexedCount = poolIdx.n;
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
            if (seenInBucket?.has(item)) continue;
            if (
              !(isObj(item) && item._fi) ||
              item._nc.includes(normQ) ||
              item._a?.some((al) => al.norm.includes(normQ))
            ) {
              evaluateItem(item, i);
            }
          }
        }
      }
    } else {
      for (let p = 0; p < activePools.length; p++) {
        const data = activePools[p];
        for (let i = 0; i < data.length; i++) evaluateItem(data[i], i);
      }
    }

    const strictCount = tier1.length + tier2.length + tier3.length;
    if (
      normQ.length >= 4 &&
      tier1.length === 0 &&
      strictCount < fuzzyStrictThreshold &&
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
        const [it, obj, rawLabel, normCleanLabel, words, aliases, itemRank] = unpackItem(
          item,
          rank
        );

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
          matchedItemsSet.add(it);
          tier4.push({
            item: it,
            ed: bestDist,
            v: obj ? it._v : 0,
            n: normCleanLabel.length,
            r: itemRank,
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

    const sortFn = (a, b) =>
      b.v - a.v || a.n - b.n || a.r - b.r || (a.nl < b.nl ? -1 : a.nl > b.nl ? 1 : 0);

    tier1.sort(sortFn);
    tier2.sort(sortFn);
    if (tier1.length + tier2.length < maxResults * 2) tier3.sort(sortFn);
    if (tier4.length) tier4.sort((a, b) => a.ed - b.ed || sortFn(a, b));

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
      const it = r.item;
      if (isObj(it)) {
        const pid = it.player_id;
        const cid = it.club_id;
        if (pid != null && pid !== '') {
          dedupeKey = `pid:${pid}`;
        } else if (cid != null && cid !== '') {
          dedupeKey = `cid:${cid}`;
        } else {
          const natKey = it._ck ?? normalizeStr(canonicalizeCountry(getNat(it)));
          if (natKey) {
            dedupeKey = `${norm}|${natKey}|${String(getPos(it)).trim().toLowerCase() === 'goalkeeper' ? 'gk' : 'outfield'}`;
          } else if (it.id) {
            dedupeKey = `${norm}|${it.id}`;
          }
        }
      }
      if (!seenKeys.has(dedupeKey)) {
        seenKeys.set(dedupeKey, r);
        uniqueResults.push(r);
        if (uniqueResults.length >= maxResults) break;
      } else {
        const existing = seenKeys.get(dedupeKey);
        // eslint-disable-next-line no-control-regex
        const nonAscii = (s) => /[^\x00-\x7F]/.test(s);
        if (r.v > existing.v || (r.v === existing.v && nonAscii(r.l) && !nonAscii(existing.l))) {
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
    let prevSpace = true;

    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      let chunk = '';
      if (c >= 65 && c <= 90) {
        chunk = String.fromCharCode(c + 32);
        prevSpace = false;
      } else if (" \t-._'".includes(text[i])) {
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
      }
    }

    const matchIdx = normText.indexOf(normQ);
    if (matchIdx === -1) {
      labelEl.textContent = text;
      return;
    }

    const startPos = origStart[matchIdx];
    const endPos = origStart[matchIdx + normQ.length - 1] + 1;
    const addTxt = (s) => s && labelEl.appendChild(document.createTextNode(s));
    addTxt(text.slice(0, startPos));
    labelEl.appendChild(mkEl('mark', 'fa-match-highlight', text.slice(startPos, endPos)));
    addTxt(text.slice(endPos));
  }

  const clearStatus = () => {
    if (statusEl) statusEl.textContent = '';
  };

  function buildErrorRow(message, isFooter) {
    const row = mkEl('div', isFooter ? 'fa-dropdown-error-footer' : 'fa-dropdown-error');
    setAttr(row, 'data-fa-dropdown-error', isFooter ? 'partial' : 'empty');

    const content = mkEl('div', 'fa-dropdown-error-content');

    const icon = mkEl('span', 'fa-dropdown-error-icon');
    setAttr(icon, 'aria-hidden', 'true');
    icon.innerHTML = faIconSvg(_DD_ICON_WARNING, 16, '', '', 2.2);
    content.appendChild(icon);

    content.appendChild(mkEl('span', 'fa-dropdown-error-text', message));

    const retryBtn = mkEl('button', 'fa-dropdown-retry-btn', _tKey('catalog_retry', 'Retry'));
    retryBtn.type = 'button';
    setAttr(retryBtn, 'type', 'button');
    retryBtn.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      runQuery(trimInput() || lastQuery, { focusInput: true });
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
    const fetchError = Boolean(opts?.fetchError);
    listboxEl.innerHTML = '';
    feedbackEl.innerHTML = '';
    activeIndex = -1;
    currentItems = items;
    removeAttr(input, 'aria-activedescendant');

    if (!items.length) {
      if (fetchError) {
        const errMsg = isClubDropdown
          ? _tKey('catalog_error_clubs', 'Could not load club list. Check your connection.')
          : _tKey('catalog_error_players', 'Could not load player list. Check your connection.');
        showFeedbackOnly(buildErrorRow(errMsg, false), errMsg);
        return;
      }
      const trimmedQuery = (typeof query === 'string' ? query : trimInput()).trim();
      if (trimmedQuery.length >= getMinQueryLength()) {
        const emptyMsg = isClubDropdown
          ? _tKey('no_matches_club', 'No matching clubs found')
          : _tKey('no_matches', 'No matching players found');
        showFeedbackOnly(mkEl('div', 'fa-dropdown-empty', emptyMsg), emptyMsg);
        return;
      }
      closeList(false);
      clearStatus();
      return;
    }

    const frag = document.createDocumentFragment?.() || null;
    const target = frag || listboxEl;
    const activeQuery = typeof query === 'string' ? query : trimInput();

    const alreadyUsedLabel = _tKey(
      'badge_already_used',
      isSpanishLocale() ? 'Ya usado' : 'Already Used'
    );

    items.forEach((item, idx) => {
      const used = isItemUsed(item);
      const row = mkEl('div', used ? 'fa-dropdown-row fa-dropdown-row-used' : 'fa-dropdown-row');
      row.id = `${cfg.listId}-row-${idx}`;
      setAttr(row, 'role', 'option');
      setAttr(row, 'aria-selected', 'false');
      if (used) setAttr(row, 'aria-disabled', 'true');

      const itemLabel = getItemLabel(item);
      const label = $el('span');
      appendHighlightedLabel(label, itemLabel, activeQuery);
      row.appendChild(label);

      if (effectiveBadgeFn) {
        const badgeText = effectiveBadgeFn(item);
        const isAllAlias =
          item &&
          (ALL_SUFFIX_RE.test(itemLabel) ||
            (isObj(item) &&
              (ALL_SUFFIX_RE.test(item.Name || item.name || item.player_name || '') ||
                (!getPos(item) && !getNat(item)))));
        if (badgeText && !isAllAlias) {
          const disambig = isObj(item)
            ? String(item.Disambiguator || item.disambiguator || '').trim()
            : '';
          const fullBadgeText =
            disambig && !badgeText.toLowerCase().includes(disambig.toLowerCase())
              ? `${badgeText} · ${disambig}`
              : badgeText;
          row.appendChild(mkEl('span', 'fa-row-badge', fullBadgeText));
        }
      }

      if (used) {
        row.appendChild(mkEl('span', 'fa-row-badge fa-row-badge-used', alreadyUsedLabel));
      } else {
        row.addEventListener('click', () => select(item));
      }
      target.appendChild(row);
    });

    if (frag) listboxEl.appendChild(frag);
    setHidden(listboxEl, false);

    const partialMsg = fetchError
      ? _tKey('catalog_partial_offline', 'Offline — showing cached results.')
      : '';
    if (fetchError) feedbackEl.appendChild(buildErrorRow(partialMsg, true));
    setHidden(feedbackEl, !fetchError);

    const wasHidden = isHidden(list);
    setHidden(list, false);
    if (wasHidden && allowAutoScroll) {
      ensureInputVisible();
      allowAutoScroll = false;
    }
    positionList();
    setAttr(input, 'aria-expanded', 'true');
    const countMsg =
      items.length === 1
        ? _tKey('results_available_one', '1 result available')
        : _tKey('results_available_many', `${items.length} results available`, {
            count: items.length,
          });
    announceStatus(fetchError ? `${countMsg}. ${partialMsg}` : countMsg);
  }

  function highlight(idx) {
    currentItems.forEach((_, i) => {
      const row = $id(`${cfg.listId}-row-${i}`);
      if (!row) return;
      const isActive = i === idx;
      row.classList.toggle('fa-active', isActive);
      setAttr(row, 'aria-selected', String(isActive));
      if (isActive) row.scrollIntoView({ block: 'nearest' });
    });
    if (idx >= 0 && idx < currentItems.length) {
      setAttr(input, 'aria-activedescendant', `${cfg.listId}-row-${idx}`);
    } else {
      removeAttr(input, 'aria-activedescendant');
    }
  }

  function select(item) {
    selectedItem = item;
    lastFetchError = false;
    input.value = getItemLabel(item);
    closeList(false);
    clearStatus();
    $id('error-message')?.classList.add('hidden');
    syncClearButton();
    if (!cfg.keepFocusOnSelect && isCoarsePointerDevice()) input.blur?.();
    else input.focus?.();
    cfg.onSelect?.(item);
  }

  // Public methods
  Object.assign(this, {
    clearSelection: () => {
      selectedItem = null;
    },
    getSelected: () => selectedItem,
    hasFetchError: () => lastFetchError,
    reportSubmitError: (opts) =>
      reportCatalogError(
        this,
        Object.assign({ entity: isClubDropdown ? 'clubs' : 'players' }, opts)
      ),
    setData: (newData) => {
      cfg.data = newData;
      rebuildIndex();
    },
    reset: () => {
      clearTimeout(debounceTimer);
      clearTimeout(loadingTimer);
      ++requestSeq;
      input.value = '';
      selectedItem = null;
      lastFetchError = false;
      lastQuery = '';
      closeList(true);
      clearStatus();
      syncClearButton();
    },
    retryLastQuery: (opts) => {
      clearTimeout(debounceTimer);
      const q = trimInput() || lastQuery;
      return q ? runQuery(q, opts) : Promise.resolve([]);
    },
    getActiveIndex: () => activeIndex,
    selectHighlightedOrTop: () => {
      const targetIdx = currentItems.length ? getTargetIdx() : -1;
      if (targetIdx < 0) return null;
      const item = currentItems[targetIdx];
      select(item);
      return item;
    },
    positionList,
    getTopMatch: (query) => {
      const q = (query || input.value || '').trim();
      if (!q) return null;
      const pools = catalogType
        ? [
            cfg.data,
            FootyCatalog.getCachedForQuery(catalogType, q) ||
              FootyCatalog.getLoadedItems(catalogType),
          ]
        : [cfg.data];
      return searchAndRankPools(pools, q, 2000)[0] || null;
    },
    resolveMatch: async (query, opts) => {
      const q = (query || input.value || '').trim();
      if (!q) {
        lastFetchError = false;
        return null;
      }
      const matchFn = catalogType === 'clubs' ? isClubMatch : isPlayerMatch;
      if (selectedItem && matchFn(selectedItem, q)) {
        lastFetchError = false;
        return selectedItem;
      }
      const local = Array.isArray(cfg.data) ? cfg.data : [];
      const hasCustomLabelFn = typeof cfg.labelFn === 'function';
      const findExact = (arr) =>
        matchExactInList(
          catalogType,
          arr,
          q,
          hasCustomLabelFn ? getItemLabel : null,
          hasCustomLabelFn ? exactIndexCache : null
        );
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
          const failed = !res?.ok;
          lastFetchError = failed;
          remoteSource = failed ? FootyCatalog.getLoadedItems(catalogType) : res.items;
        }
        const remoteExact = findExact(remoteSource);
        if (remoteExact) return remoteExact;
      } else {
        lastFetchError = false;
      }
      if (opts?.exactOnly) return null;
      return searchAndRankPools(remoteSource ? [local, remoteSource] : [local], q, 2000)[0] || null;
    },
    getCurrentItems: () => currentItems,
  });

  function runQuery(rawQ, opts) {
    clearTimeout(loadingTimer);
    const q = String(rawQ || '').trim();
    lastQuery = q;
    const mySeq = ++requestSeq;

    if (!q || q.length < getMinQueryLength()) {
      lastFetchError = false;
      closeList(true);
      clearStatus();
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
      if (mySeq === requestSeq && trimInput() === q) showLoading();
    }, 120);

    const finishFetch = (failed, poolSource) => {
      clearTimeout(loadingTimer);
      if (mySeq !== requestSeq || trimInput() !== q) return null;
      const matches = renderPools([cfg.data, poolSource], failed);
      if (opts?.focusInput) input.focus();
      return matches;
    };

    return FootyCatalog.loadQueryResult(catalogType, q)
      .then((res) => {
        const failed = !res?.ok;
        return finishFetch(failed, failed ? FootyCatalog.getLoadedItems(catalogType) : res.items);
      })
      .catch(() => finishFetch(true, FootyCatalog.getLoadedItems(catalogType)));
  }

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
      const q = trimInput();
      delay =
        !q || q.length < getMinQueryLength() || FootyCatalog.getCachedForQuery(catalogType, q)
          ? 20
          : typeof cfg.remoteDebounceMs === 'number'
            ? cfg.remoteDebounceMs
            : FootyCatalog.isSplitPrefix?.(catalogType, q)
              ? 220
              : 150;
    }
    debounceTimer = setTimeout(() => runQuery(input.value), delay);
  });

  const getTargetIdx = () =>
    activeIndex >= 0 && !isItemUsed(currentItems[activeIndex])
      ? activeIndex
      : findFirstSelectableIndex();

  input.addEventListener('keydown', (e) => {
    if (isHidden(list)) {
      if (
        e.key === 'Escape' &&
        String(input.value || '').length > 0 &&
        !input.disabled &&
        !input.readOnly
      ) {
        e.preventDefault?.();
        clearAndFocus();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      closeList(false);
    } else if (e.key === 'Tab') {
      if (!lastFetchError) closeList(false);
    } else if (!currentItems.length) {
      return;
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const delta = e.key === 'ArrowDown' ? 1 : -1;
      const len = currentItems.length;
      const start = activeIndex < 0 ? (delta > 0 ? 0 : len - 1) : (activeIndex + delta + len) % len;
      activeIndex = findNextSelectableIndex(start, delta);
      highlight(activeIndex);
    } else if (e.key === 'Enter') {
      const targetIdx = getTargetIdx();
      e.preventDefault();
      e.stopImmediatePropagation?.();
      if (targetIdx >= 0) select(currentItems[targetIdx]);
    }
  });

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
    if (!list || isHidden(list)) return;
    if (typeof window !== 'undefined' && window.requestAnimationFrame) {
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
  const toggleViewportListeners = (on) => {
    const m = on ? 'addEventListener' : 'removeEventListener';
    if (vv?.addEventListener) {
      vv[m]?.('resize', handleViewportResize);
      vv[m]?.('scroll', handleViewportScroll);
    } else {
      window?.[m]?.('resize', handleViewportResize);
    }
    window?.[m]?.('scroll', handleViewportScroll, on ? { passive: true } : undefined);
    document[m]?.('click', handleDocumentClick);
  };

  const handleDocumentClick = (e) => {
    if (
      !input.contains?.(e.target) &&
      !list.contains?.(e.target) &&
      !clearBtn?.contains?.(e.target)
    )
      closeList(false);
  };
  toggleViewportListeners(true);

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
      setHidden(clearBtn, true);
    }
    localPoolIndex?.cancel();
    localPoolIndex = null;
    toggleViewportListeners(false);
  };
}

export function reportCatalogError(dropdown, opts = {}) {
  const isFetchErr = Boolean(dropdown?.hasFetchError?.());
  const errEl =
    typeof opts.errorEl === 'string' ? $id(opts.errorEl) : opts.errorEl || $id('error-message');
  if (errEl?.dataset && !errEl.dataset.defaultMsg && errEl.textContent) {
    errEl.dataset.defaultMsg = errEl.textContent.trim();
  }
  const isClub = opts.entity === 'clubs' || opts.entity === 'club';
  const msg = isFetchErr
    ? isClub
      ? _tKey(
          'catalog_submit_error_clubs',
          isSpanishLocale()
            ? 'No se pudo verificar el club — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'
            : 'Could not verify club — connection issue. Check your connection and try again.'
        )
      : _tKey(
          'catalog_submit_error_players',
          isSpanishLocale()
            ? 'No se pudo verificar el jugador — problema de conexión. Comprueba tu conexión e inténtalo de nuevo.'
            : 'Could not verify player — connection issue. Check your connection and try again.'
        )
    : opts.fallbackMsg || errEl?.dataset?.defaultMsg || '';
  showGuessError(msg, errEl);
  if (opts.clearSelection !== false) dropdown?.clearSelection?.();
  return isFetchErr;
}

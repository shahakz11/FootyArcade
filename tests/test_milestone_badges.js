/**
 * Unit & integration tests for Persistent Milestone Badges, Trophy Shelf & Shareable Milestone Cards:
 * - 18-badge catalog across 5 categories with inline SVG emblems (no Material Symbols)
 * - Isolated `footy_v2_milestones` persistence & one-time idempotent backfill
 * - Post-game unlock evaluation via FootyStorage.recordResult (streak, wins, sweep, precision, explorer)
 * - Exclusion of archive (`bit_*`), league packs (`*_league_*`), and Pass & Play
 * - Clean Sweep & badge count persistence across UTC midnight rollover
 * - Arcade streak / global stats isolation from `footy_v2_milestones`
 * - Canvas 2D 1080x1080 PNG milestone card rendering (Dark, Light, High Contrast, EN & ES)
 * - Lobby Stats modal Overview / Trophy Shelf toggle & end-game modal unlock banner + reduced motion
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

const ALL_12_GAMES = [
  'top_scorers',
  'top_transfers',
  'club_connect',
  'played_with',
  'passport_fc',
  'linem_up',
  'teammates',
  'player_chain',
  'more_or_less',
  'this_and_that',
  'anyone_but',
  'career_flight',
  'transfer_destination',
];

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem(k) {
      return store.has(k) ? store.get(k) : null;
    },
    setItem(k, v) {
      store.set(String(k), String(v));
    },
    removeItem(k) {
      store.delete(k);
    },
    clear() {
      store.clear();
    },
    get length() {
      return store.size;
    },
    key(i) {
      return Array.from(store.keys())[i] ?? null;
    },
    _dump() {
      return Object.fromEntries(store.entries());
    },
  };
}

function createMockCanvasFactory() {
  const created = [];
  const factory = (w, h) => {
    const texts = [];
    const fillStyles = [];
    const calls = [];
    const ctx = {
      _fillStyle: '',
      get fillStyle() {
        return this._fillStyle;
      },
      set fillStyle(val) {
        this._fillStyle = val;
        if (typeof val === 'string') fillStyles.push(val);
      },
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      save: () => calls.push('save'),
      restore: () => calls.push('restore'),
      translate: () => calls.push('translate'),
      scale: () => calls.push('scale'),
      beginPath: () => calls.push('beginPath'),
      closePath: () => calls.push('closePath'),
      moveTo: () => calls.push('moveTo'),
      lineTo: () => calls.push('lineTo'),
      quadraticCurveTo: () => calls.push('quadraticCurveTo'),
      bezierCurveTo: () => calls.push('bezierCurveTo'),
      arc: () => calls.push('arc'),
      fill: () => calls.push('fill'),
      stroke: () => calls.push('stroke'),
      fillRect: () => calls.push('fillRect'),
      strokeRect: () => calls.push('strokeRect'),
      fillText: (text) => {
        calls.push('fillText');
        texts.push(String(text));
      },
      measureText: (text) => ({ width: String(text).length * 14 }),
      createLinearGradient: () => ({ addColorStop: () => {} }),
      createRadialGradient: () => ({ addColorStop: () => {} }),
    };
    const canvas = {
      width: w || 0,
      height: h || 0,
      getContext: (type) => (type === '2d' ? ctx : null),
      toBlob: (cb, mime) => {
        calls.push(`toBlob:${mime}`);
        cb({ size: 4096, type: mime || 'image/png', _mockPng: true });
      },
      _texts: texts,
      _fillStyles: fillStyles,
      _calls: calls,
    };
    created.push(canvas);
    return canvas;
  };
  return { factory, created };
}

class MockFile {
  constructor(parts, name, opts = {}) {
    this.parts = parts;
    this.name = name;
    this.type = opts.type || '';
  }
}

async function runTests() {
  console.log('▶ Running Milestone Badges, Trophy Shelf & Milestone Card Tests...\n');

  // Set up minimal globals before importing ESM modules
  const memStorage = createMemoryStorage();
  globalThis.localStorage = memStorage;
  globalThis.window = globalThis;
  globalThis.document = {
    documentElement: {
      lang: 'en',
      getAttribute: () => null,
      classList: { contains: () => false },
    },
    body: { classList: { contains: () => false } },
    querySelector: () => null,
    getElementById: () => null,
  };
  globalThis.location = { pathname: '/', href: 'https://playmaker-arcade.com/' };

  const milestonesMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'milestones.js')).href
  );
  const storageMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'storage.js')).href
  );
  const streakMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'arcade-streak.js')).href
  );
  const scorecardMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'scorecard-image.js')).href
  );

  // -------------------------------------------------------------------------
  // 1. Catalog integrity: 18 badges across 5 categories, inline SVG only
  // -------------------------------------------------------------------------
  assert.strictEqual(
    milestonesMod.MILESTONE_CATALOG.length,
    18,
    'Milestone catalog must contain exactly 18 tiered badges'
  );
  const categoryCounts = {};
  for (const def of milestonesMod.MILESTONE_CATALOG) {
    categoryCounts[def.category] = (categoryCounts[def.category] || 0) + 1;
    const svg = milestonesMod.getMilestoneIconSvg(def.category, 24);
    assert.ok(
      svg.startsWith('<svg') && svg.includes('</svg>'),
      `Badge ${def.id} must use inline SVG`
    );
    assert.ok(!svg.includes('material-symbols'), `Badge ${def.id} must not use Material Symbols`);
  }
  assert.deepStrictEqual(categoryCounts, {
    streak: 5,
    wins: 5,
    sweep: 4,
    precision: 3,
    explorer: 1,
  });
  console.log('✓ 1. Catalog has 18 tiered badges across 5 categories with inline SVGs only');

  // -------------------------------------------------------------------------
  // 2. One-time idempotent backfill from pre-existing footy_v2_<gameId> records
  // -------------------------------------------------------------------------
  memStorage.clear();
  // Seed pre-existing records: 3-day streak + 12 total wins + 5 perfect/1-clue wins
  memStorage.setItem(
    'footy_v2_top_scorers',
    JSON.stringify({
      played: 10,
      won: 10,
      currentStreak: 3,
      bestStreak: 3,
      lastPlayedDate: '2026-04-03',
      history: {
        101: { date: '2026-04-01', won: true, outcome: 'win', score: 10, maxScore: 10 },
        102: { date: '2026-04-02', won: true, outcome: 'win', score: 10, maxScore: 10 },
        103: { date: '2026-04-03', won: true, outcome: 'win', score: 10, maxScore: 10 },
      },
    })
  );
  memStorage.setItem(
    'footy_v2_club_connect',
    JSON.stringify({
      played: 2,
      won: 2,
      currentStreak: 2,
      bestStreak: 2,
      lastPlayedDate: '2026-04-03',
      history: {
        201: { date: '2026-04-02', won: true, outcome: 'win', score: 1, maxScore: 5 },
        202: { date: '2026-04-03', won: true, outcome: 'win', score: 1, maxScore: 5 },
      },
    })
  );

  assert.strictEqual(memStorage.getItem(milestonesMod.MILESTONES_STORAGE_KEY), null);
  const backfilled = milestonesMod.ensureMilestonesBackfilled('2026-04-03');
  assert.ok(backfilled.backfilledAt, 'Backfill must stamp backfilledAt');
  assert.ok(backfilled.unlocked.streak_3, 'Backfill must unlock streak_3');
  assert.ok(backfilled.unlocked.wins_10, 'Backfill must unlock wins_10');
  assert.ok(
    backfilled.unlocked.precision_5,
    'Backfill must unlock precision_5 (3 perfect + 2 one-clue)'
  );
  assert.strictEqual(backfilled.unlocked.explorer_12, undefined, 'Explorer should remain locked');

  // Verify idempotency: second call does not overwrite earnedAt timestamps
  const savedEarnedAt = backfilled.unlocked.streak_3.earnedAt;
  const secondBackfill = milestonesMod.ensureMilestonesBackfilled('2026-04-04');
  assert.strictEqual(secondBackfill.unlocked.streak_3.earnedAt, savedEarnedAt);

  // Verify Arcade Streak and Global Stats ignore footy_v2_milestones
  const dailyRecords = streakMod.readAllDailyGameRecords();
  assert.strictEqual(
    dailyRecords.length,
    2,
    'readAllDailyGameRecords must ignore footy_v2_milestones'
  );
  const arcadeStreak = streakMod.computeArcadeStreakMetrics(dailyRecords, '2026-04-03');
  assert.strictEqual(arcadeStreak.currentArcadeStreak, 3);
  const totalPlayed = dailyRecords.reduce((sum, r) => sum + (r.played || 0), 0);
  const totalWins = dailyRecords.reduce((sum, r) => sum + (r.won || 0), 0);
  assert.strictEqual(totalPlayed, 12);
  assert.strictEqual(totalWins, 12);
  console.log(
    '✓ 2. One-time idempotent backfill unlocks historical badges and stays isolated from stats'
  );

  // -------------------------------------------------------------------------
  // 3. Post-game unlock evaluation via FootyStorage.recordResult + exclusions
  // -------------------------------------------------------------------------
  memStorage.clear();
  // Seed 12 wins across 12 modes (all except transfer_destination)
  const day = '2026-04-10';
  for (let i = 0; i < ALL_12_GAMES.length - 1; i++) {
    const gid = ALL_12_GAMES[i];
    memStorage.setItem(
      `footy_v2_${gid}`,
      JSON.stringify({
        played: 1,
        won: 1,
        currentStreak: 1,
        bestStreak: 1,
        lastPlayedDate: day,
        history: {
          [300 + i]: { date: day, won: true, outcome: 'win', score: 8, maxScore: 10 },
        },
      })
    );
  }
  memStorage.setItem(
    'footy_v2_footy_grid',
    JSON.stringify({
      played: 1,
      won: 1,
      currentStreak: 1,
      bestStreak: 1,
      lastPlayedDate: day,
      history: {
        311: { date: day, won: true, outcome: 'win', score: 9, maxScore: 9 },
      },
    })
  );
  // Run initial backfill so wins_10 is already unlocked before the 12th mode play
  const preState = milestonesMod.ensureMilestonesBackfilled(day);
  assert.ok(preState.unlocked.wins_10, '11 pre-existing wins should backfill wins_10');
  assert.strictEqual(preState.unlocked.sweep_1, undefined);
  assert.strictEqual(preState.unlocked.explorer_12, undefined);

  // Excluded modes MUST NOT trigger unlocks
  const archiveStorage = new storageMod.FootyStorage('bit_transfer_destination');
  const archiveRes = archiveStorage.recordResult(true, 10, 10, null, { isBackInTime: true });
  assert.strictEqual(
    archiveRes.newlyUnlockedMilestones,
    undefined,
    'Back-in-Time archive plays must not evaluate milestones'
  );

  const leagueStorage = new storageMod.FootyStorage('transfer_destination_league_ucl');
  const leagueRes = leagueStorage.recordResult(true, 10, 10);
  assert.strictEqual(
    leagueRes.newlyUnlockedMilestones,
    undefined,
    'League pack plays must not evaluate milestones'
  );

  const pnpStorage = new storageMod.FootyStorage('pass_and_play');
  const pnpRes = pnpStorage.recordResult(true, 10, 10);
  assert.strictEqual(
    pnpRes.newlyUnlockedMilestones,
    undefined,
    'Pass & Play must not evaluate milestones'
  );

  // Now complete the 12th daily mode on the same day -> should unlock sweep_1 AND explorer_12
  const realDate = Date;
  const fixedNow = new realDate('2026-04-10T15:00:00Z');
  globalThis.Date = class extends realDate {
    constructor(...args) {
      if (args.length === 0) return new realDate(fixedNow.getTime());
      return new realDate(...args);
    }
    static now() {
      return fixedNow.getTime();
    }
  };
  try {
    const lastModeStorage = new storageMod.FootyStorage('transfer_destination');
    const result = lastModeStorage.recordResult(true, 10, 10);
    assert.ok(
      Array.isArray(result.newlyUnlockedMilestones),
      'Daily win should return newlyUnlockedMilestones'
    );
    const unlockedIds = result.newlyUnlockedMilestones.map((b) => b.id);
    assert.ok(
      unlockedIds.includes('sweep_1'),
      '12th mode on same UTC day must unlock Clean Sweep (sweep_1)'
    );
    assert.ok(
      unlockedIds.includes('explorer_12'),
      '12th unique mode win must unlock Mode Explorer'
    );
    assert.ok(!unlockedIds.includes('wins_10'), 'Already-unlocked wins_10 must not fire again');
  } finally {
    globalThis.Date = realDate;
  }

  // Verify Clean Sweep & badge count persist across UTC midnight rollover (next day 0/12 played)
  const nextDayShelf = milestonesMod.getTrophyShelfData({
    lang: 'en',
    referenceDate: new Date('2026-04-11T01:00:00Z'),
  });
  assert.strictEqual(
    nextDayShelf.unlockedCount,
    3,
    'All 3 badges must persist after UTC midnight rollover'
  );
  assert.strictEqual(
    nextDayShelf.cleanSweepCount,
    1,
    'Clean Sweep count must persist after UTC midnight'
  );
  assert.ok(
    nextDayShelf.shelfCards.some((b) => b.id === 'sweep_1' && b.unlocked),
    'Clean Sweep badge remains unlocked on next UTC day'
  );
  console.log(
    '✓ 3. Post-game unlock evaluation, archive/league/P&P exclusions & UTC rollover persistence verified'
  );

  // -------------------------------------------------------------------------
  // 3b. Regression: un-backfilled FootyStorage.recordResult separates history from fresh unlocks
  // -------------------------------------------------------------------------
  memStorage.clear();
  milestonesMod.resetMilestoneRuntimeStateForTest();
  // Seed 9 daily wins across 5 consecutive historical days (4 precision wins) with NO footy_v2_milestones key
  memStorage.setItem(
    'footy_v2_top_transfers',
    JSON.stringify({
      played: 4,
      won: 4,
      streak: 4,
      bestStreak: 4,
      lastPlayedDate: '2026-04-09',
      lastPuzzleNum: 4,
      history: {
        1: { date: '2026-04-06', won: true, outcome: 'win', score: 5, maxScore: 5 },
        2: { date: '2026-04-07', won: true, outcome: 'win', score: 5, maxScore: 5 },
        3: { date: '2026-04-08', won: true, outcome: 'win', score: 5, maxScore: 5 },
        4: { date: '2026-04-09', won: true, outcome: 'win', score: 5, maxScore: 5 },
      },
    })
  );
  memStorage.setItem(
    'footy_v2_top_scorers',
    JSON.stringify({
      played: 5,
      won: 5,
      streak: 5,
      bestStreak: 5,
      lastPlayedDate: '2026-04-09',
      lastPuzzleNum: 5,
      history: {
        1: { date: '2026-04-05', won: true, outcome: 'win', score: 3, maxScore: 5 },
        2: { date: '2026-04-06', won: true, outcome: 'win', score: 3, maxScore: 5 },
        3: { date: '2026-04-07', won: true, outcome: 'win', score: 3, maxScore: 5 },
        4: { date: '2026-04-08', won: true, outcome: 'win', score: 3, maxScore: 5 },
        5: { date: '2026-04-09', won: true, outcome: 'win', score: 3, maxScore: 5 },
      },
    })
  );
  assert.strictEqual(
    memStorage.getItem('footy_v2_milestones'),
    null,
    'Precondition: footy_v2_milestones must not exist prior to recordResult'
  );

  const realDate3b = Date;
  const fixedNow3b = new realDate3b('2026-04-10T15:00:00Z');
  globalThis.Date = class extends realDate3b {
    constructor(...args) {
      if (args.length === 0) return new realDate3b(fixedNow3b.getTime());
      return new realDate3b(...args);
    }
    static now() {
      return fixedNow3b.getTime();
    }
  };
  try {
    const pwStorage = new storageMod.FootyStorage('played_with');
    const unbackfilledRes = pwStorage.recordResult(401, true, 5, 5, false, 'win', {
      cluesUsed: 1,
      puzzleDate: '2026-04-10',
    });
    assert.ok(
      Array.isArray(unbackfilledRes.newlyUnlockedMilestones),
      'Un-backfilled recordResult must return newlyUnlockedMilestones'
    );
    const freshIds = unbackfilledRes.newlyUnlockedMilestones.map((b) => b.id);
    assert.ok(freshIds.includes('wins_10'), '10th win must appear in newlyUnlockedMilestones');
    assert.ok(
      freshIds.includes('precision_5'),
      '5th precision win must appear in newlyUnlockedMilestones'
    );
    assert.ok(
      !freshIds.includes('streak_3'),
      'Pre-existing 5-day streak badge must be backfilled, not re-reported as fresh'
    );

    const persistedMs = JSON.parse(memStorage.getItem('footy_v2_milestones'));
    assert.ok(persistedMs && persistedMs.backfilledAt, 'backfilledAt must be persisted');
    assert.strictEqual(
      persistedMs.unlocked.streak_3?.backfilled,
      true,
      'Historical streak_3 badge must be marked backfilled: true'
    );
    assert.strictEqual(
      persistedMs.unlocked.wins_10?.backfilled,
      undefined,
      'Newly crossed wins_10 must not be marked backfilled'
    );
    assert.strictEqual(
      persistedMs.unlocked.precision_5?.backfilled,
      undefined,
      'Newly crossed precision_5 must not be marked backfilled'
    );

    const consumed = milestonesMod.consumeLastMilestoneUnlocks();
    assert.deepStrictEqual(
      consumed.map((b) => b.id).sort(),
      ['precision_5', 'wins_10'],
      'consumeLastMilestoneUnlocks must return newly earned milestones for #result-modal'
    );
    assert.strictEqual(
      milestonesMod.consumeLastMilestoneUnlocks().length,
      0,
      'consumeLastMilestoneUnlocks must clear pending unlocks after first consumption'
    );

    const prevBackfilledAt = persistedMs.backfilledAt;
    const idempotentState = milestonesMod.ensureMilestonesBackfilled('2026-04-11');
    assert.strictEqual(
      idempotentState.backfilledAt,
      prevBackfilledAt,
      'Subsequent ensureMilestonesBackfilled calls must remain idempotent'
    );
  } finally {
    globalThis.Date = realDate3b;
  }
  console.log(
    '✓ 3b. Un-backfilled FootyStorage.recordResult backfills history and surfaces fresh unlocks'
  );

  // -------------------------------------------------------------------------
  // 4. Canvas 2D 1080x1080 PNG Milestone Card Rendering (Dark, Light, HC, EN/ES)
  // -------------------------------------------------------------------------
  const themes = [
    { theme: 'dark', contrast: 'default', lang: 'en' },
    { theme: 'light', contrast: 'default', lang: 'en' },
    { theme: 'dark', contrast: 'high', lang: 'es' },
  ];
  for (const cfg of themes) {
    const pal = scorecardMod.getScorecardPalette({ theme: cfg.theme, contrast: cfg.contrast });
    const { factory, created } = createMockCanvasFactory();
    const canvas = scorecardMod.renderMilestoneCardCanvas(
      {
        id: 'streak_7',
        category: 'streak',
        title: cfg.lang === 'es' ? 'Racha de 7 Días' : '7-Day Streak',
        criteria: cfg.lang === 'es' ? '7 días seguidos' : '7 consecutive days',
        earnedAt: '2026-04-10',
        earnedLabel: cfg.lang === 'es' ? 'Logrado el 10 abr 2026' : 'Earned Apr 10, 2026',
        unlockedCount: 4,
        totalCount: 18,
        lang: cfg.lang,
        displayPrefs: { theme: cfg.theme, contrast: cfg.contrast },
      },
      factory
    );
    assert.strictEqual(created.length, 1);
    assert.strictEqual(canvas.width, 1080, 'Milestone PNG must be 1080px wide');
    assert.strictEqual(canvas.height, 1080, 'Milestone PNG must be 1080px tall');
    assert.ok(
      canvas._fillStyles.includes(pal.cardBg),
      `Theme ${cfg.theme}/${cfg.contrast} cardBg mismatch`
    );
    assert.ok(
      canvas._texts.some((t) => t.includes('PLAYMAKER')),
      'Milestone card must render PLAYMAKER branding'
    );
    assert.ok(
      canvas._texts.some((t) => t.toUpperCase().includes('PLAYMAKER.BEST')),
      'Milestone card must render footer URL'
    );
    assert.ok(
      canvas._texts.some((t) =>
        t.toUpperCase().includes(cfg.lang === 'es' ? 'RACHA DE 7 DÍAS' : '7-DAY STREAK')
      ),
      'Milestone card must render localized badge title'
    );
  }

  // Test renderAndShareMilestoneCard Web Share API files path
  const { factory: shareCanvasFactory } = createMockCanvasFactory();
  let sharedPayload = null;
  const origFile = globalThis.File;
  const origNav = globalThis.navigator;
  globalThis.File = MockFile;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      maxTouchPoints: 5,
      canShare: (p) => Boolean(p && Array.isArray(p.files) && p.files.length === 1),
      share: async (p) => {
        sharedPayload = p;
      },
    },
  });
  try {
    const shareRes = await scorecardMod.renderAndShareMilestoneCard(
      {
        id: 'sweep_1',
        category: 'sweep',
        title: 'Clean Sweep',
        criteria: 'All 12 modes in 1 day',
        earnedAt: '2026-04-10',
        unlockedCount: 3,
        totalCount: 18,
        lang: 'en',
        displayPrefs: { theme: 'dark', contrast: 'default' },
      },
      { canvasFactory: shareCanvasFactory, filename: 'playmaker-milestone-sweep_1.png' }
    );
    assert.strictEqual(shareRes.method, 'web_share_image');
    assert.ok(sharedPayload && sharedPayload.files[0].name.includes('playmaker-milestone-sweep_1'));
  } finally {
    globalThis.File = origFile;
    if (origNav !== undefined) {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNav });
    }
  }
  console.log(
    '✓ 4. Canvas 2D 1080x1080 PNG milestone card rendering (Dark/Light/HC, EN/ES) & Web Share verified'
  );

  // -------------------------------------------------------------------------
  // 5. Static bundle & CSS hygiene checks
  // -------------------------------------------------------------------------
  const modalCss = fs.readFileSync(
    path.join(ROOT, 'src', 'footy-ui', 'css', 'modal-daily-progress.css'),
    'utf8'
  );
  assert.ok(
    modalCss.includes('prefers-reduced-motion: reduce'),
    'Milestone unlock banner CSS must respect prefers-reduced-motion: reduce'
  );
  assert.ok(
    modalCss.includes('.fa-modal-milestone-banner.is-static'),
    'Milestone unlock banner CSS must support .is-static reduced-motion class'
  );

  const statsSrc = fs.readFileSync(path.join(ROOT, 'src', 'footy-ui', 'js', 'stats.js'), 'utf8');
  assert.ok(
    statsSrc.includes('fa-lobby-view-tabs'),
    'stats.js must render Overview/Trophy Shelf segmented tabs'
  );
  assert.ok(statsSrc.includes('fa-trophy-shelf'), 'stats.js must render Trophy Shelf panel');

  const modalSrc = fs.readFileSync(path.join(ROOT, 'src', 'footy-ui', 'js', 'modal.js'), 'utf8');
  assert.ok(
    modalSrc.includes('fa-modal-milestone-banner'),
    'modal.js must render #fa-modal-milestone-banner inside #fa-modal-action-zone'
  );
  assert.ok(
    !modalSrc.includes("milestoneBox.id = 'modal-streak-milestone'"),
    'modal.js must not create legacy duplicate #modal-streak-milestone node'
  );
  assert.ok(
    !modalSrc.includes("milestoneEl.id = 'fa-modal-streak-milestone'"),
    'modal.js must not create legacy duplicate #fa-modal-streak-milestone node'
  );
  assert.ok(
    modalSrc.includes("setAttribute?.('data-milestone-tier'"),
    'modal.js must expose data-milestone-tier on unified #fa-modal-milestone-banner for streak milestones'
  );

  const lobbySrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-lobby.js'), 'utf8');
  assert.ok(
    lobbySrc.includes('fa-hub-badges-chip'),
    'footy-lobby.js must render persistent #fa-hub-badges-chip in daily progress strip'
  );
  const badgeChipMatch = lobbySrc.match(/<button id="fa-hub-badges-chip"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(badgeChipMatch, 'footy-lobby.js must render #fa-hub-badges-chip button markup');
  assert.ok(
    !/\baria-label\s*=/.test(badgeChipMatch[0]),
    '#fa-hub-badges-chip must not set a static aria-label that mismatches hydrated "{count} Badges"/"{count} Logros" text (WCAG 2.2 SC 2.5.3)'
  );
  assert.ok(
    lobbySrc.includes('class="fa-badges-chip-icon"') && lobbySrc.includes('aria-hidden="true"'),
    '#fa-hub-badges-chip decorative SVG icon must stay aria-hidden="true"'
  );
  console.log(
    '✓ 5. CSS reduced-motion, Trophy Shelf, unlock banner, and lobby badge chip hooks verified'
  );

  // -------------------------------------------------------------------------
  // 6. shareMilestoneCard UTM parameters & download-only toast gating
  // -------------------------------------------------------------------------
  {
    const toasts = [];
    const tracked = [];
    const origWindow = globalThis.window;
    const origDoc = globalThis.document;
    let toastContainer = null;
    const makeEl = () => {
      const el = {
        id: '',
        className: '',
        textContent: '',
        style: {},
        classList: { add() {}, remove() {}, contains: () => false },
        setAttribute() {},
        remove() {},
        appendChild(child) {
          if (el.id === 'fa-toast-container') {
            toasts.push({ msg: child.textContent, className: child.className });
          }
          return child;
        },
      };
      return el;
    };
    globalThis.window = {
      location: { pathname: '/' },
      FootyUI: {
        trackEvent: (ev, data) => tracked.push({ ev, data }),
      },
    };
    globalThis.document = {
      documentElement: { lang: 'en', getAttribute: () => null },
      getElementById: (id) => (id === 'fa-toast-container' ? toastContainer : null),
      createElement: () => makeEl(),
      body: {
        appendChild(el) {
          if (el.id === 'fa-toast-container') toastContainer = el;
          return el;
        },
      },
    };

    try {
      const captured = [];
      const mockRenderer =
        (method, downloaded = true) =>
        async () => ({
          renderAndShareMilestoneCard: async (_cardData, exportOpts) => {
            captured.push(exportOpts);
            return { method, downloaded };
          },
        });

      // 6a. Web Share (EN): appends UTM params, does NOT show "PNG saved!" toast
      toasts.length = 0;
      captured.length = 0;
      const webShareRes = await milestonesMod.shareMilestoneCard('streak_7', {
        lang: 'en',
        loadRenderer: mockRenderer('web_share_image', true),
      });
      assert.strictEqual(webShareRes.method, 'web_share_image');
      assert.ok(
        captured[0].text.includes(
          'https://playmaker.best/?utm_source=milestone_badge&utm_medium=social_share&utm_campaign=streak_7'
        ),
        `Expected EN UTM share URL, got: ${captured[0].text}`
      );
      assert.strictEqual(
        toasts.filter((t) => /PNG saved|¡PNG listo/i.test(t.msg)).length,
        0,
        'Web Share must NOT show a false PNG saved! toast'
      );

      // 6b. File Download (ES): appends Spanish UTM params, DOES show "¡PNG listo!" toast
      toasts.length = 0;
      captured.length = 0;
      const dlRes = await milestonesMod.shareMilestoneCard('sweep_1', {
        lang: 'es',
        loadRenderer: mockRenderer('image_download', true),
      });
      assert.strictEqual(dlRes.method, 'image_download');
      assert.ok(
        captured[0].text.includes(
          'https://playmaker.best/es/?utm_source=milestone_badge&utm_medium=social_share&utm_campaign=sweep_1'
        ),
        `Expected ES UTM share URL, got: ${captured[0].text}`
      );
      assert.strictEqual(
        toasts.filter((t) => t.className.includes('fa-toast-success')).length,
        1,
        'File download must show success toast'
      );

      // 6c. Cancelled share: does NOT show toast
      toasts.length = 0;
      await milestonesMod.shareMilestoneCard('streak_7', {
        lang: 'en',
        loadRenderer: mockRenderer('cancelled', false),
      });
      assert.strictEqual(
        toasts.filter((t) => t.className.includes('fa-toast-success')).length,
        0,
        'Cancelled share must NOT show success toast'
      );
    } finally {
      if (origWindow !== undefined) globalThis.window = origWindow;
      else delete globalThis.window;
      if (origDoc !== undefined) globalThis.document = origDoc;
      else delete globalThis.document;
    }
    console.log(
      '✓ 6. shareMilestoneCard UTM attribution & download-only PNG toast verified (EN/ES)'
    );
  }

  // -------------------------------------------------------------------------
  // 7. Yesterday-archive repair unlocks newly crossed Trophy Shelf streak milestones
  // -------------------------------------------------------------------------
  {
    memStorage.clear();
    const todayIso = new Date().toISOString().slice(0, 10);
    const shiftIso = (iso, delta) => {
      const [y, m, d] = iso.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d + delta)).toISOString().slice(0, 10);
    };
    const d1Iso = shiftIso(todayIso, -1);
    const priorDays = [-6, -5, -4, -3, -2].map((delta) => shiftIso(todayIso, delta));

    // Seed a 5-day streak ending 2 days ago + today's first play (current=1, missed d1)
    memStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 6,
        won: 6,
        streak: 1,
        bestStreak: 5,
        lastPlayedDate: todayIso,
        lastPuzzleNum: 110,
        history: {
          ...Object.fromEntries(
            priorDays.map((date, i) => [
              String(100 + i),
              { won: true, outcome: 'win', score: 10, maxScore: 10, date },
            ])
          ),
          110: { won: true, outcome: 'win', score: 10, maxScore: 10, date: todayIso },
        },
      })
    );
    memStorage.setItem(
      'footy_v2_arcade_streak',
      JSON.stringify({
        version: 1,
        current: 1,
        best: 5,
        freezes: 0,
        lastPlayedDate: todayIso,
        lastEarnedAtStreak: 5,
        frozenDates: [],
        repairedDates: [],
      })
    );

    // Completing yesterday's _d1 archive bridges 5 + d1 + today = 7 days -> unlocks streak_7
    globalThis.location.pathname = '/games/top_transfers_d1.html';
    const repairStorage = new storageMod.FootyStorage('top_transfers');
    const repairResult = repairStorage.recordResult(109, true, 10, 10, true, 'win', {
      puzzleDate: d1Iso,
    });
    assert.strictEqual(repairResult.arcadeStreakUpdate?.repaired, true);
    assert.strictEqual(repairResult.arcadeStreakUpdate?.current, 7);
    assert.ok(
      Array.isArray(repairResult.newlyUnlockedMilestones) &&
        repairResult.newlyUnlockedMilestones.some((b) => b.id === 'streak_7'),
      'Successful yesterday-archive repair crossing 7 days must unlock streak_7 milestone'
    );

    // Duplicate _d1 repair on another game must NOT re-emit unlocks
    globalThis.location.pathname = '/games/club_connect_d1.html';
    const dupStorage = new storageMod.FootyStorage('club_connect');
    const dupResult = dupStorage.recordResult(109, true, 5, 5, true, 'win', {
      puzzleDate: d1Iso,
    });
    assert.strictEqual(dupResult.arcadeStreakUpdate?.alreadyCounted, true);
    assert.strictEqual(
      dupResult.newlyUnlockedMilestones,
      undefined,
      'Duplicate yesterday repair must not trigger new milestone unlocks'
    );

    // Non-yesterday archive (_d2) must NOT trigger milestone evaluation
    globalThis.location.pathname = '/games/top_scorers_d2.html';
    const olderRes = milestonesMod.evaluateMilestonesAfterPlay(todayIso, { archiveMode: true });
    assert.deepStrictEqual(olderRes, []);

    // Yesterday archive (_d1) with only stale historical streak must leave footy_v2_milestones untouched
    memStorage.clear();
    memStorage.setItem(
      'footy_v2_top_transfers',
      JSON.stringify({
        played: 4,
        won: 4,
        streak: 4,
        bestStreak: 4,
        lastPlayedDate: '2026-04-09',
        lastPuzzleNum: 4,
        history: {
          1: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-04-06' },
          2: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-04-07' },
          3: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-04-08' },
          4: { won: true, outcome: 'win', score: 5, maxScore: 5, date: '2026-04-09' },
        },
      })
    );
    globalThis.location.pathname = '/games/played_with_d1.html';
    const staleArchiveStorage = new storageMod.FootyStorage('played_with');
    const staleRes = staleArchiveStorage.recordResult(109, true, 1, 5, true, 'win', {
      puzzleDate: d1Iso,
    });
    assert.strictEqual(staleRes.newlyUnlockedMilestones, undefined);
    assert.strictEqual(
      memStorage.getItem('footy_v2_milestones'),
      null,
      'Yesterday archive play with no active streak to repair must leave footy_v2_milestones untouched'
    );
    globalThis.location.pathname = '/';
    console.log(
      '✓ 7. Yesterday-archive repair unlocks newly crossed Trophy Shelf streak milestones'
    );
  }

  console.log('\n✅ ALL MILESTONE BADGES & TROPHY SHELF TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('❌ Milestone badges test failed:', err);
  process.exit(1);
});

'use strict';

/**
 * Unit tests for deriving daily mode counts and archive metadata from GAMES_REGISTRY:
 * 1. Canonical maxScore metadata on GAMES_REGISTRY aligned with DAILY_LEADERBOARD_GAME_RULES
 * 2. Daily Scorecard PNG 14-mode & mock 15-mode rendering, centering, and EN/ES/PT-BR footers
 * 3. Milestone share card footer, Milestone criteria, Stats subtitle, and Calendar reminders
 *    across EN/ES/PT-BR — both at 14 modes and dynamically when a mock 15th mode is added
 * 4. Daily Sweep modal --fa-sweep-count custom property and CSS rule
 * 5. Archive Browser localized names (EN/ES/PT-BR) and PUZZLE_MAX_SCORE before and after
 *    FootyUI hydration (including footy_grid=9, career_flight=5, and a mock 15th mode)
 * 6. sw.js PUSH_DEFAULT_COPY sync/validation against GAMES_REGISTRY in scripts/build_runtime.js
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '..');

function createCanvasFactory() {
  const created = [];
  const factory = (w, h) => {
    const texts = [];
    const fillTextCalls = [];
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
      textBaseline: 'alphabetic',
      save() {},
      restore() {},
      translate() {},
      scale() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      quadraticCurveTo() {},
      bezierCurveTo() {},
      arc() {},
      fill() {},
      stroke() {},
      fillRect() {},
      strokeRect() {},
      fillText(text, x, y) {
        const s = String(text);
        texts.push(s);
        fillTextCalls.push({ text: s, x, y, font: this.font });
      },
      measureText(text) {
        return { width: String(text).length * 10 };
      },
      createLinearGradient: () => ({ addColorStop() {} }),
      createRadialGradient: () => ({ addColorStop() {} }),
    };
    const canvas = {
      width: w || 0,
      height: h || 0,
      getContext: (type) => (type === '2d' ? ctx : null),
      _texts: texts,
      _fillTextCalls: fillTextCalls,
    };
    created.push(canvas);
    return canvas;
  };
  return { factory, created };
}

function runPermalinkSandbox({ withFootyUI = false, withI18n = false, extraModes = [] } = {}) {
  const permalinkSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-permalink.js'), 'utf8');
  const i18nSrc = fs.readFileSync(path.join(ROOT, 'games', 'footy-i18n.js'), 'utf8');

  const win = {
    location: {
      pathname: '/games/footy_grid.html',
      search: '',
      hash: '',
      href: 'https://playmaker.best/games/footy_grid.html',
      origin: 'https://playmaker.best',
    },
    addEventListener() {},
    removeEventListener() {},
    history: { replaceState() {}, pushState() {} },
    navigator: { language: 'en-US' },
    localStorage: {
      getItem: () => null,
      setItem() {},
      removeItem() {},
    },
  };
  win.window = win;
  win.self = win;

  const doc = {
    readyState: 'loading',
    documentElement: { lang: 'en', getAttribute: () => 'en' },
    head: { appendChild() {} },
    body: { appendChild() {} },
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => ({
      style: {},
      classList: { add() {}, remove() {}, contains: () => false },
      setAttribute() {},
      appendChild() {},
      addEventListener() {},
    }),
  };

  const sandbox = {
    window: win,
    self: win,
    globalThis: win,
    document: doc,
    location: win.location,
    navigator: win.navigator,
    localStorage: win.localStorage,
    URL,
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    RegExp,
  };

  const ctx = vm.createContext(sandbox);

  if (withI18n) {
    vm.runInContext(i18nSrc, ctx);
    win.FootyI18n = ctx.FootyI18n || win.FootyI18n;
  }

  if (withFootyUI) {
    const baseModes = [
      {
        id: 'top_transfers',
        defaultName: 'Top Transfers',
        nameKey: 'game_top_transfers',
        maxScore: 10,
      },
      {
        id: 'transfer_destination',
        defaultName: 'Transfer Destination',
        nameKey: 'game_transfer_destination',
        maxScore: 10,
      },
      { id: 'top_scorers', defaultName: 'Top Scorers', nameKey: 'game_top_scorers', maxScore: 10 },
      {
        id: 'club_connect',
        defaultName: 'Club Connect',
        nameKey: 'game_club_connect',
        maxScore: 5,
      },
      {
        id: 'player_chain',
        defaultName: 'Player Chain',
        nameKey: 'game_player_chain',
        maxScore: 8,
      },
      { id: 'played_with', defaultName: 'Played With', nameKey: 'game_played_with', maxScore: 5 },
      { id: 'passport_fc', defaultName: 'Passport FC', nameKey: 'game_passport_fc', maxScore: 6 },
      {
        id: 'this_and_that',
        defaultName: 'This & That',
        nameKey: 'game_this_and_that',
        maxScore: 12,
      },
      { id: 'anyone_but', defaultName: 'Anyone But', nameKey: 'game_anyone_but', maxScore: 60 },
      { id: 'linem_up', defaultName: "Lin'em Up", nameKey: 'game_linem_up', maxScore: 11 },
      { id: 'teammates', defaultName: 'Teammates', nameKey: 'game_teammates', maxScore: 10 },
      {
        id: 'more_or_less',
        defaultName: 'More or Less',
        nameKey: 'game_more_or_less',
        maxScore: 10,
      },
      { id: 'footy_grid', defaultName: 'Footy Grid', nameKey: 'game_footy_grid', maxScore: 9 },
      {
        id: 'career_flight',
        defaultName: 'Career Flight',
        nameKey: 'game_career_flight',
        maxScore: 5,
      },
      ...extraModes,
    ];
    win.FootyUI = {
      GAMES_REGISTRY: baseModes,
      getActiveDailyGameCount: () => baseModes.filter((g) => g.status !== 'coming_soon').length,
      getGameMaxScore: (id, fallback = 10) => {
        const found = baseModes.find((g) => g.id === id);
        return Number.isInteger(found?.maxScore) && found.maxScore > 0 ? found.maxScore : fallback;
      },
    };
  }

  // Expose internal helpers for direct unit testing
  const instrumented =
    permalinkSrc.replace(
      'window.FootyUI.openArchiveBrowser = openArchiveBrowser;',
      'window.FootyUI.openArchiveBrowser = openArchiveBrowser;\n' +
        '    window.__testPermalink = { derivePuzzleMaxScore, syncWindowPuzzleMaxScore, _getArchiveModes, _getModeDisplayName };'
    ) +
    '\nwindow.__testPermalink = window.__testPermalink || { derivePuzzleMaxScore, syncWindowPuzzleMaxScore, _getArchiveModes, _getModeDisplayName };';

  // Insert inside the IIFE before its closing `})();`
  const lastIifeEnd = permalinkSrc.lastIndexOf('})();');
  assert.ok(lastIifeEnd !== -1, 'Could not find IIFE closing in games/footy-permalink.js');
  const wrappedSrc =
    permalinkSrc.slice(0, lastIifeEnd) +
    '\n  window.__testPermalink = { derivePuzzleMaxScore, syncWindowPuzzleMaxScore, _getArchiveModes, _getModeDisplayName };\n' +
    permalinkSrc.slice(lastIifeEnd);
  assert.ok(instrumented.length > 0);

  vm.runInContext(wrappedSrc, ctx);
  return { win, api: win.__testPermalink };
}

function hasRuntimeBuildDeps() {
  try {
    require.resolve('esbuild', { paths: [ROOT] });
    require.resolve('prettier', { paths: [ROOT] });
    return true;
  } catch {
    return false;
  }
}

async function runTests() {
  const registryMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'registry.js')).href
  );
  const scorecardMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'scorecard-image.js')).href
  );
  const milestonesMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'milestones.js')).href
  );
  const remindersMod = await import(
    pathToFileURL(path.join(ROOT, 'src', 'footy-ui', 'js', 'reminders.js')).href
  );

  // 1. Canonical registry metadata and maxScore parity with leaderboard.js
  assert.strictEqual(
    registryMod.getActiveDailyGameCount(),
    14,
    'Active daily mode count must be 14'
  );
  assert.strictEqual(registryMod.getGameMaxScore('footy_grid'), 9, 'footy_grid maxScore must be 9');
  assert.strictEqual(
    registryMod.getGameMaxScore('career_flight'),
    5,
    'career_flight maxScore must be 5'
  );
  assert.strictEqual(
    registryMod.getGameMaxScore('this_and_that'),
    12,
    'this_and_that maxScore must be 12'
  );
  assert.strictEqual(
    registryMod.getGameMaxScore('unknown_mode', 10),
    10,
    'Unknown mode should return fallback'
  );

  // Verify every GAMES_REGISTRY entry has an integer maxScore matching DAILY_LEADERBOARD_GAME_RULES
  const lbSrc = fs.readFileSync(path.join(ROOT, 'src', 'footy-ui', 'js', 'leaderboard.js'), 'utf8');
  const lbMatch = lbSrc.match(/const DAILY_LEADERBOARD_GAME_RULES = (\{[\s\S]*?\n\});/);
  assert.ok(lbMatch, 'DAILY_LEADERBOARD_GAME_RULES must exist in leaderboard.js');
  const lbRules = vm.runInNewContext(`(${lbMatch[1]})`);
  for (const g of registryMod.GAMES_REGISTRY) {
    assert.ok(
      Number.isInteger(g.maxScore) && g.maxScore > 0,
      `Registry entry ${g.id} must have positive integer maxScore`
    );
    assert.strictEqual(
      g.maxScore,
      lbRules[g.id]?.maxScore,
      `Registry maxScore for ${g.id} must match DAILY_LEADERBOARD_GAME_RULES`
    );
  }

  // 2. Daily Scorecard PNG renders all 14 games (including Footy Grid & Career Flight) + localized footers
  const games14 = registryMod.GAMES_REGISTRY.map((g) => ({
    id: g.id,
    title: g.defaultName,
    status: 'won',
  }));
  for (const [lang, expectedFooter] of [
    ['en', '14 daily football trivia games'],
    ['es', '14 juegos diarios de fútbol'],
    ['pt', '14 jogos diários de futebol'],
  ]) {
    const { factory } = createCanvasFactory();
    const canvas = scorecardMod.renderDailyScorecardCanvas(
      { games: games14, completed: 14, total: 14, dateStr: '2027-01-01', lang },
      factory
    );
    assert.ok(canvas._texts.includes('Footy Grid'), `[${lang}] Scorecard must include Footy Grid`);
    assert.ok(
      canvas._texts.includes('Career Flight'),
      `[${lang}] Scorecard must include Career Flight`
    );
    assert.ok(
      canvas._texts.includes(expectedFooter),
      `[${lang}] Scorecard footer must say "${expectedFooter}"`
    );
    // Ensure all tile text stays above footer rule (CARD_SIZE - 146 = 934)
    const tileTexts = canvas._fillTextCalls.filter(
      (c) => c.text === 'Footy Grid' || c.text === 'Career Flight'
    );
    assert.strictEqual(tileTexts.length, 2);
    for (const call of tileTexts) {
      assert.ok(call.y < 934, `[${lang}] Row 5 tile "${call.text}" must sit above footer rule`);
      assert.ok(
        call.x > 96 + 40,
        `[${lang}] Incomplete row 5 tile "${call.text}" must be centered`
      );
    }
  }

  // 3. Milestone share card footer + Milestone criteria + Calendar reminders at 14 modes
  for (const [lang, expectedMilestoneFooter] of [
    ['en', 'PLAYMAKER.BEST · ALL 14 DAILY MODES'],
    ['es', 'PLAYMAKER.BEST/ES · LOS 14 MODOS DIARIOS'],
    ['pt', 'PLAYMAKER.BEST/PT · TODOS OS 14 MODOS DIÁRIOS'],
  ]) {
    const { factory } = createCanvasFactory();
    const mCanvas = scorecardMod.renderMilestoneCardCanvas(
      { badgeId: 'sweep_1', title: 'Clean Sweep', lang, unlockedAt: '2027-01-01' },
      factory
    );
    assert.ok(
      mCanvas._texts.includes(expectedMilestoneFooter),
      `[${lang}] Milestone card footer must say "${expectedMilestoneFooter}"`
    );
  }

  const getCriteria = (badgeId, lang) => {
    const shelf = milestonesMod.getTrophyShelfData({ lang, referenceDate: '2027-01-01' });
    return shelf.allBadges.find((b) => b.id === badgeId)?.criteria;
  };
  assert.strictEqual(getCriteria('sweep_1', 'en'), 'All 14 modes in 1 day');
  assert.strictEqual(getCriteria('sweep_3', 'es'), 'Los 14 modos en 3 días');
  assert.strictEqual(getCriteria('explorer_12', 'pt'), 'Venceu todos os 14 modos diários');

  // Preserve explorer_12 ID in MILESTONE_CATALOG
  assert.ok(
    milestonesMod.MILESTONE_CATALOG.some((b) => b.id === 'explorer_12'),
    'MILESTONE_CATALOG must preserve explorer_12 badge ID for localStorage compatibility'
  );

  // Calendar reminders at 14 modes (EN, ES, PT-BR)
  assert.ok(
    remindersMod
      .buildDailyReminderIcs({ lang: 'en', time: '09:00', now: new Date(2027, 0, 1, 8, 0, 0) })
      .includes("Play today's 14 daily games before")
  );
  assert.ok(
    remindersMod
      .buildDailyReminderIcs({ lang: 'es', time: '09:00', now: new Date(2027, 0, 1, 8, 0, 0) })
      .includes('Juega los 14 retos diarios antes de')
  );
  assert.ok(
    remindersMod
      .buildDailyReminderIcs({ lang: 'pt', time: '09:00', now: new Date(2027, 0, 1, 8, 0, 0) })
      .includes('Jogue os 14 desafios diários antes de')
  );

  // 4. Dynamic derivation when a mock 15th mode is pushed into GAMES_REGISTRY
  const mock15th = {
    id: 'mock_fifteenth_mode',
    icon: 'sports',
    color: '#10b981',
    defaultName: 'Mock Fifteenth',
    defaultTagline: 'Test 15th mode',
    nameKey: 'game_mock_fifteenth_mode',
    taglineKey: 'tagline_mock_fifteenth_mode',
    file: 'mock_fifteenth_mode.html',
    launchDate: '2027-01-01',
    cycleDays: 360,
    mechanic: 'player_search',
    friction: 'standard',
    maxScore: 7,
  };
  registryMod.GAMES_REGISTRY.push(mock15th);
  try {
    assert.strictEqual(registryMod.getActiveDailyGameCount(), 15);
    assert.strictEqual(registryMod.getGameMaxScore('mock_fifteenth_mode'), 7);

    // Scorecard PNG with 15 games renders all 15 tiles and footer says 15
    const games15 = registryMod.GAMES_REGISTRY.map((g) => ({
      id: g.id,
      title: g.defaultName,
      status: 'won',
    }));
    const { factory: f15 } = createCanvasFactory();
    const c15 = scorecardMod.renderDailyScorecardCanvas(
      { games: games15, completed: 15, total: 15, dateStr: '2027-01-01', lang: 'en' },
      f15
    );
    assert.ok(
      c15._texts.includes('Mock Fifteenth'),
      'Scorecard must render 15th mode without slicing'
    );
    assert.ok(
      c15._texts.includes('15 daily football trivia games'),
      'Scorecard footer must dynamically reflect 15 modes'
    );

    // Milestone share card footer reflects 15
    const { factory: mf15 } = createCanvasFactory();
    const mc15 = scorecardMod.renderMilestoneCardCanvas(
      { badgeId: 'sweep_1', title: 'Clean Sweep', lang: 'es', unlockedAt: '2027-01-01' },
      mf15
    );
    assert.ok(
      mc15._texts.includes('PLAYMAKER.BEST/ES · LOS 15 MODOS DIARIOS'),
      'Milestone card footer must dynamically reflect 15 modes'
    );

    // Milestone criteria reflects 15 across EN, ES, PT-BR
    assert.strictEqual(getCriteria('sweep_1', 'en'), 'All 15 modes in 1 day');
    assert.strictEqual(getCriteria('explorer_12', 'es'), 'Ganaste los 15 modos diarios');

    // Calendar reminders reflect 15
    assert.ok(
      remindersMod
        .buildDailyReminderIcs({ lang: 'pt', time: '09:00', now: new Date(2027, 0, 1, 8, 0, 0) })
        .includes('Jogue os 15 desafios diários antes de')
    );
  } finally {
    registryMod.GAMES_REGISTRY.pop();
  }
  assert.strictEqual(registryMod.getActiveDailyGameCount(), 14);

  // 5. Daily Sweep CSS uses --fa-sweep-count custom property
  const sweepCss = fs.readFileSync(
    path.join(ROOT, 'src', 'footy-ui', 'css', 'modal-daily-progress.css'),
    'utf8'
  );
  assert.ok(
    sweepCss.includes('grid-template-columns: repeat(var(--fa-sweep-count, 14), minmax(0, 1fr));'),
    'modal-daily-progress.css must use repeat(var(--fa-sweep-count, 14), minmax(0, 1fr))'
  );

  // 6. Archive Browser pre-hydration and post-hydration localized names & PUZZLE_MAX_SCORE
  {
    // 6a. Pre-hydration (no FootyUI, no FootyI18n)
    const { win, api } = runPermalinkSandbox({ withFootyUI: false, withI18n: false });
    const modes = api._getArchiveModes();
    assert.strictEqual(modes.length, 14, 'Pre-hydration archive modes must include all 14 modes');
    assert.strictEqual(api._getModeDisplayName('footy_grid', 'en'), 'Footy Grid');
    assert.strictEqual(api._getModeDisplayName('footy_grid', 'es'), 'Cuadrícula Fútbol');
    assert.strictEqual(api._getModeDisplayName('footy_grid', 'pt'), 'Grade Futebol');
    assert.strictEqual(api._getModeDisplayName('career_flight', 'en'), 'Career Flight');
    assert.strictEqual(api._getModeDisplayName('career_flight', 'es'), 'Vuelo de Carrera');
    assert.strictEqual(api._getModeDisplayName('career_flight', 'pt'), 'Voo de Carreira');

    api.syncWindowPuzzleMaxScore('footy_grid', {});
    assert.strictEqual(win.PUZZLE_MAX_SCORE, 9, 'Pre-hydration footy_grid maxScore must be 9');
    api.syncWindowPuzzleMaxScore('career_flight', {});
    assert.strictEqual(win.PUZZLE_MAX_SCORE, 5, 'Pre-hydration career_flight maxScore must be 5');
  }

  {
    // 6b. Post-hydration with FootyUI + FootyI18n + mock 15th mode
    const { win, api } = runPermalinkSandbox({
      withFootyUI: true,
      withI18n: true,
      extraModes: [
        {
          id: 'mock_fifteenth_mode',
          defaultName: 'Mock Fifteenth',
          nameKey: 'game_mock_fifteenth_mode',
          maxScore: 7,
        },
      ],
    });
    const modes = api._getArchiveModes();
    assert.strictEqual(
      modes.length,
      15,
      'Post-hydration archive modes must include mock 15th mode'
    );
    assert.strictEqual(api._getModeDisplayName('footy_grid', 'en'), 'Footy Grid');
    assert.strictEqual(api._getModeDisplayName('footy_grid', 'es'), 'Cuadrícula Fútbol');
    assert.strictEqual(api._getModeDisplayName('footy_grid', 'pt'), 'Grade Futebol');
    assert.strictEqual(api._getModeDisplayName('career_flight', 'en'), 'Career Flight');
    assert.strictEqual(api._getModeDisplayName('career_flight', 'es'), 'Vuelo de Carrera');
    assert.strictEqual(api._getModeDisplayName('career_flight', 'pt'), 'Voo de Carreira');
    assert.strictEqual(
      api._getModeDisplayName('mock_fifteenth_mode', 'en'),
      'Mock Fifteenth',
      'Future mode without i18n key must fall back to reg.defaultName rather than raw ID'
    );

    api.syncWindowPuzzleMaxScore('footy_grid', {});
    assert.strictEqual(win.PUZZLE_MAX_SCORE, 9, 'Post-hydration footy_grid maxScore must be 9');
    api.syncWindowPuzzleMaxScore('career_flight', {});
    assert.strictEqual(win.PUZZLE_MAX_SCORE, 5, 'Post-hydration career_flight maxScore must be 5');
    api.syncWindowPuzzleMaxScore('mock_fifteenth_mode', {});
    assert.strictEqual(
      win.PUZZLE_MAX_SCORE,
      7,
      'Post-hydration mock 15th mode must derive PUZZLE_MAX_SCORE from registry'
    );
  }

  // 7. sw.js PUSH_DEFAULT_COPY matches registry count and build_runtime.js syncs arbitrary counts
  const swSrc = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.ok(swSrc.includes("Today's 14 daily football puzzles"));
  assert.ok(swSrc.includes('Los 14 juegos diarios de fútbol'));
  assert.ok(swSrc.includes('Os 14 jogos diários de futebol'));

  if (hasRuntimeBuildDeps()) {
    const buildRuntime = require(path.join(ROOT, 'scripts', 'build_runtime.js'));
    assert.strictEqual(buildRuntime.readActiveDailyGameCountFromRegistry(ROOT), 14);
    const synced15 = buildRuntime.syncPushDefaultCopyModeCountInSwSource(swSrc, 15);
    assert.ok(synced15.includes("Today's 15 daily football puzzles"));
    assert.ok(synced15.includes('Los 15 juegos diarios de fútbol'));
    assert.ok(synced15.includes('Os 15 jogos diários de futebol'));
  } else {
    console.log(
      '  ℹ Skipping scripts/build_runtime.js sync check (esbuild/prettier not installed in zero-dependency environment).'
    );
  }

  console.log('All registry mode count and archive metadata derivation tests passed!');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});

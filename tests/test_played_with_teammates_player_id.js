#!/usr/bin/env node
'use strict';

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const footyUiCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-ui.js'), 'utf8');
const footyEngineKitCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8');
const top10EngineCode = fs.readFileSync(path.join(ROOT, 'games', 'footy-top10-engine.js'), 'utf8');
const playedWithTpl = fs.readFileSync(
  path.join(ROOT, 'templates', 'played_with_template.html'),
  'utf8'
);
const teammatesTpl = fs.readFileSync(
  path.join(ROOT, 'templates', 'teammates_template.html'),
  'utf8'
);
const allPlayers = JSON.parse(fs.readFileSync(path.join(ROOT, 'all_players.json'), 'utf8'));

function findPlayerById(id) {
  const rec = allPlayers.find((p) => p && Number(p.player_id) === Number(id));
  assert.ok(rec, `Expected player_id ${id} in all_players.json`);
  return rec;
}

function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      fields.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

function loadCsvRows(filename) {
  const raw = fs.readFileSync(path.join(ROOT, filename), 'utf8').replace(/\r\n/g, '\n');
  const lines = raw.split('\n').filter((l) => l.length > 0);
  const headers = parseCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const vals = parseCsvLine(line);
    const row = {};
    headers.forEach((h, idx) => {
      row[h] = vals[idx] !== undefined ? vals[idx] : '';
    });
    return row;
  });
}

function makeMockElement(id) {
  const classes = new Set();
  const attrs = {};
  const listeners = {};
  const el = {
    id: id || '',
    value: '',
    textContent: '',
    innerHTML: '',
    disabled: false,
    style: { setProperty() {} },
    dataset: {},
    children: [],
    className: '',
    classList: {
      add(...cls) {
        cls.forEach((c) => classes.add(c));
      },
      remove(...cls) {
        cls.forEach((c) => classes.delete(c));
      },
      contains(c) {
        return classes.has(c);
      },
      toggle(c, force) {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    getAttribute(k) {
      return attrs[k] || null;
    },
    removeAttribute(k) {
      delete attrs[k];
    },
    appendChild(child) {
      el.children.push(child);
      return child;
    },
    addEventListener(evt, fn) {
      listeners[evt] = listeners[evt] || [];
      listeners[evt].push(fn);
    },
    removeEventListener() {},
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
    focus() {},
    scrollIntoView() {},
  };
  return el;
}

function extractMainScript(html) {
  const extMatch = html.match(
    /<script\b[^>]*\bsrc=["'][^"']*engines\/([a-z0-9_-]+)\.min\.js(?:\?[^"']*)?["'][^>]*><\/script>/i
  );
  if (extMatch) {
    const engineCode = fs.readFileSync(
      path.join(__dirname, '..', 'src', 'engines', `${extMatch[1]}.js`),
      'utf8'
    );
    assert(
      engineCode.includes('async function submitGuess'),
      `Expected src/engines/${extMatch[1]}.js to define async function submitGuess`
    );
    return engineCode;
  }
  const matches = [...html.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/gi)];
  const inline = matches.map((m) => m[1]).filter((s) => s.includes('async function submitGuess'));
  assert.strictEqual(inline.length, 1, 'Expected exactly one inline game script with submitGuess');
  return inline[0];
}

function createTemplateSandbox({ scriptCode, gameDataVar, gameData, playersList, initialStorage }) {
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) elements.set(id, makeMockElement(id));
    return elements.get(id);
  };
  const domReadyHandlers = [];
  const store = Object.assign({}, initialStorage || {});
  const toasts = [];
  const feedbacks = [];
  const wrongAdded = [];

  const sandbox = {
    console,
    setTimeout: (fn) => {
      if (typeof fn === 'function') fn();
      return 1;
    },
    clearTimeout: () => {},
    Math,
    Date,
    JSON,
    Array,
    Object,
    Set,
    Map,
    Promise,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    localStorage: {
      getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
      setItem: (k, v) => {
        store[k] = String(v);
      },
      removeItem: (k) => {
        delete store[k];
      },
    },
    navigator: { userAgent: 'node-test' },
    location: {
      pathname: '/games/test.html',
      search: '',
      href: 'https://playmaker.best/games/test.html',
    },
    document: {
      readyState: 'loading',
      documentElement: { lang: 'en' },
      head: makeMockElement('head'),
      body: makeMockElement('body'),
      getElementById: (id) => getEl(id),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag) => makeMockElement(tag),
      addEventListener: (evt, fn) => {
        if (evt === 'DOMContentLoaded') domReadyHandlers.push(fn);
      },
    },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(footyUiCode, sandbox);
  vm.runInContext(footyEngineKitCode, sandbox);
  sandbox.FootyEngineKit = sandbox.window.FootyEngineKit;

  let selectedPlayer = null;
  let capturedDropdownOpts = null;

  const origFootyUI = sandbox.FootyUI;
  sandbox.FootyUI = Object.assign({}, origFootyUI, {
    initAccentColor: () => {},
    toast: (msg, type) => toasts.push({ msg, type }),
    showFeedback: (opts) => feedbacks.push(opts),
    trackGuess: () => {},
    trackGameEnd: () => {},
    trackHint: () => {},
    trackSkip: () => {},
    trackGiveUp: () => {},
    confirm: () => {},
    bootGamePermalink: (opts, startFn) =>
      startFn({
        gameData: opts.embeddedData,
        puzzleNum: opts.embeddedPuzzleNum,
        puzzleId: opts.embeddedPuzzleId,
        isBackInTime: Boolean(opts.embeddedIsBackInTime),
        dayOffset: opts.embeddedDayOffset || 0,
      }),
    initDayNavigation: () => {},
    FootyDropdown: function MockDropdown(opts) {
      capturedDropdownOpts = opts;
      this.getSelected = () => selectedPlayer;
      this.clearSelection = () => {
        selectedPlayer = null;
      };
      this.resolveMatch = async () => null;
      this.getTopMatch = () => null;
      this.hasFetchError = () => false;
    },
    FootyWrongGuesses: function MockWrongGuesses() {
      const list = [];
      this.add = (name) => {
        list.push(name);
        wrongAdded.push(name);
      };
      this.has = (name) => list.includes(name);
      this.getAll = () => list.slice();
      this.restore = (arr) => {
        (arr || []).forEach((n) => this.add(n));
      };
    },
    FootyLives: function MockLives(opts) {
      let lives = (opts && opts.maxLives) || 5;
      this.get = () => lives;
      this.set = (v) => {
        lives = v;
      };
      this.lose = (n) => {
        lives = Math.max(0, lives - (n || 1));
      };
      this.isDead = () => lives <= 0;
    },
    FootyModal: function MockModal() {
      this.show = () => {};
    },
    FootyStorage: function MockStorage() {
      this.getInProgress = () => {
        const raw = store.__in_progress__;
        return raw ? JSON.parse(raw) : null;
      };
      this.saveInProgress = (_pnum, state) => {
        store.__in_progress__ = JSON.stringify(state);
      };
      this.clearInProgress = () => {
        delete store.__in_progress__;
      };
      this.getPuzzleResult = () => null;
      this.recordResult = () => ({ streak: 1, maxStreak: 1, played: 1, won: 1 });
      this.getStats = () => ({ streak: 1, maxStreak: 1, played: 1, won: 1 });
      this.getStreak = () => 1;
    },
  });

  sandbox[gameDataVar] = gameData;
  sandbox.PUZZLE_NUMBER = gameData.game_day || 100;
  sandbox.IS_BACK_IN_TIME = false;
  sandbox.ALL_PLAYERS = playersList;
  sandbox.INLINE_ALL_PLAYERS = playersList;

  const cleanedScript = scriptCode
    .replace(/\{\{[^}]+\}\}/g, 'null')
    .replace(/const\s+DAILY_PLAYEDWITH_GAME\s*=\s*null;/, '')
    .replace(/const\s+TEAMMATES_DATA\s*=\s*null;/, '')
    .replace(/const\s+ALL_PLAYERS\s*=\s*null;/, '')
    .replace(/const\s+PUZZLE_NUMBER\s*=\s*null;/, '')
    .replace(/const\s+IS_BACK_IN_TIME\s*=\s*null;/, '');

  const i18nCode = fs.readFileSync(path.join(__dirname, '..', 'games', 'footy-i18n.js'), 'utf8');
  vm.runInContext(i18nCode, sandbox);
  vm.runInContext(cleanedScript, sandbox);
  domReadyHandlers.forEach((fn) => fn());

  return {
    sandbox,
    getEl,
    store,
    toasts,
    feedbacks,
    wrongAdded,
    setSelected: (p) => {
      selectedPlayer = p;
    },
    getDropdownOpts: () => capturedDropdownOpts,
  };
}

async function testPlayedWithDay100() {
  const pwRows = loadCsvRows('daily_played_with_games.csv').filter(
    (r) => Number(r.game_day) === 100
  );
  assert.strictEqual(pwRows.length, 5, 'Expected 5 rows for Played With Day 100');
  const first = pwRows[0];
  const day100Data = {
    game_day: 100,
    mystery_player: first.mystery_player,
    mystery_id: Number(first.mystery_id),
    mystery_nationality: first.mystery_nationality,
    mystery_position: first.mystery_position,
    mystery_peak_value: Number(first.mystery_peak_value),
    total_steps: 5,
    steps: pwRows.map((r) => ({
      step_number: Number(r.step_number),
      clue_tier: r.clue_tier,
      teammate_name: r.teammate_name,
      teammate_id: Number(r.teammate_id),
      teammate_nationality: r.teammate_nationality,
      shared_clubs: JSON.parse(r.shared_clubs || '[]'),
      appearances_together: Number(r.appearances_together),
    })),
  };

  assert.strictEqual(day100Data.mystery_id, 435338);
  assert.strictEqual(day100Data.mystery_player, 'Gabriel Magalhães');

  const gabrielMagalhaes = findPlayerById(435338);
  const wrongGabriel = findPlayerById(79242);

  const env = createTemplateSandbox({
    scriptCode: extractMainScript(playedWithTpl),
    gameDataVar: 'DAILY_PLAYEDWITH_GAME',
    gameData: day100Data,
    playersList: [gabrielMagalhaes, wrongGabriel],
  });

  // 1. Wrong homonym Gabriel (79242) must be rejected and NOT block Gabriel Magalhães (435338)
  env.getEl('guess-input').value = wrongGabriel.Name;
  env.setSelected(wrongGabriel);
  await env.sandbox.submitGuess();

  assert.strictEqual(env.feedbacks.length, 1);
  assert.strictEqual(env.feedbacks[0].isCorrect, false, 'Wrong homonym 79242 must be rejected');
  assert.strictEqual(
    env.getDropdownOpts().isUsedFn(wrongGabriel),
    true,
    'Wrong homonym 79242 should be marked used'
  );
  assert.strictEqual(
    env.getDropdownOpts().isUsedFn(gabrielMagalhaes),
    false,
    'Wrong homonym 79242 must NOT mark 435338 as used'
  );

  // 2. Re-guessing wrong homonym 79242 is blocked as duplicate
  env.getEl('guess-input').value = wrongGabriel.Name;
  env.setSelected(wrongGabriel);
  await env.sandbox.submitGuess();
  assert.strictEqual(
    env.feedbacks.length,
    1,
    'Duplicate wrong homonym guess should be blocked before deducting another life'
  );
  assert.ok(
    env.toasts.some((t) => t.type === 'warning'),
    'Expected duplicate warning toast'
  );

  // 3. Guessing Gabriel Magalhães (435338) succeeds immediately
  env.getEl('guess-input').value = gabrielMagalhaes.Name;
  env.setSelected(gabrielMagalhaes);
  await env.sandbox.submitGuess();

  assert.strictEqual(env.feedbacks.length, 2);
  assert.strictEqual(
    env.feedbacks[1].isCorrect,
    true,
    'Gabriel Magalhães (435338) must match Played With Day 100'
  );

  // 4. Legacy string localStorage restore works without error
  const legacyEnv = createTemplateSandbox({
    scriptCode: extractMainScript(playedWithTpl),
    gameDataVar: 'DAILY_PLAYEDWITH_GAME',
    gameData: day100Data,
    playersList: [gabrielMagalhaes, wrongGabriel],
    initialStorage: {
      __in_progress__: JSON.stringify({
        revealedClues: [0, 1],
        wrongGuessesList: ['Some Other Player'],
        lives: 4,
      }),
    },
  });
  assert.deepStrictEqual(legacyEnv.wrongAdded, ['Some Other Player']);
  console.log('PASS: Played With Day 100 (435338 vs 79242 + legacy restore)');
}

async function testTeammatesDays5_118_195() {
  const tmRows = loadCsvRows('daily_teammates_games.csv');
  const emersonPalmieri = findPlayerById(181778);
  const wrongEmerson = findPlayerById(687347);

  for (const day of [5, 118, 195]) {
    const row = tmRows.find((r) => Number(r.game_day) === day);
    assert.ok(row, `Expected Teammates Day ${day} in daily_teammates_games.csv`);
    const teammates = JSON.parse(row.teammates);
    const emersonIdx = teammates.findIndex((t) => Number(t.player_id) === 181778);
    assert.ok(emersonIdx >= 0, `Expected player_id 181778 in Teammates Day ${day}`);
    // Place Emerson at index 0 so we test Round 1 directly
    const ordered = [teammates[emersonIdx], ...teammates.filter((_, i) => i !== emersonIdx)];
    const gameData = {
      game_day: day,
      main_player: {
        player_id: Number(row.player_id),
        name: row.name,
        nationality: row.nationality,
        position: row.position,
        peak_value_eur: Number(row.peak_value_eur),
        image_url: row.image_url,
      },
      teammates: ordered,
    };

    const env = createTemplateSandbox({
      scriptCode: extractMainScript(teammatesTpl),
      gameDataVar: 'TEAMMATES_DATA',
      gameData,
      playersList: [emersonPalmieri, wrongEmerson],
    });

    // 1. Selecting wrong homonym Emerson (687347) must be rejected (even though rawVal === 'Emerson')
    env.getEl('guess-input').value = wrongEmerson.Name;
    env.setSelected(wrongEmerson);
    await env.sandbox.submitGuess();

    assert.ok(
      env.feedbacks.some(
        (f) => f && f.isCorrect === false && f.canVar === false && f.gameId === 'teammates'
      ),
      `Day ${day}: Wrong homonym Emerson (687347) must be rejected via showFeedback (canVar: false)`
    );
    assert.strictEqual(
      env.getDropdownOpts().isUsedFn(wrongEmerson),
      true,
      `Day ${day}: Wrong homonym 687347 must be marked used`
    );
    assert.strictEqual(
      env.getDropdownOpts().isUsedFn(emersonPalmieri),
      false,
      `Day ${day}: Wrong homonym 687347 must NOT mark 181778 as used`
    );

    // 2. Duplicate wrong guess of 687347 is blocked
    env.getEl('guess-input').value = wrongEmerson.Name;
    env.setSelected(wrongEmerson);
    await env.sandbox.submitGuess();
    assert.ok(
      env.toasts.some((t) => t.type === 'warning'),
      `Day ${day}: Duplicate wrong guess 687347 should warn`
    );

    // 3. Selecting Emerson Palmieri (181778) must be accepted
    env.getEl('guess-input').value = emersonPalmieri.Name;
    env.setSelected(emersonPalmieri);
    await env.sandbox.submitGuess();
    assert.ok(
      env.toasts.some((t) => t.type === 'success'),
      `Day ${day}: Emerson Palmieri (181778) must match`
    );

    // Verify roundResults saved player_id and marks 181778 as used without blocking 687347
    const saved = JSON.parse(env.store.__in_progress__);
    assert.strictEqual(saved.roundResults.length, 1);
    assert.strictEqual(saved.roundResults[0].player_id, 181778);
    assert.strictEqual(env.getDropdownOpts().isUsedFn(emersonPalmieri), true);
    assert.strictEqual(env.getDropdownOpts().isUsedFn(wrongEmerson), false);
  }

  // 4. Legacy string localStorage restore works cleanly in Teammates
  const day5Row = tmRows.find((r) => Number(r.game_day) === 5);
  const legacyEnv = createTemplateSandbox({
    scriptCode: extractMainScript(teammatesTpl),
    gameDataVar: 'TEAMMATES_DATA',
    gameData: {
      game_day: 5,
      main_player: { player_id: Number(day5Row.player_id), name: day5Row.name },
      teammates: JSON.parse(day5Row.teammates),
    },
    playersList: [emersonPalmieri, wrongEmerson],
    initialStorage: {
      __in_progress__: JSON.stringify({
        currentRoundIdx: 0,
        roundResults: [],
        currentRoundWrongGuesses: ['Legacy Wrong Guess'],
      }),
    },
  });
  const wrongContainer = legacyEnv.getEl('round-wrong-guesses');
  assert.strictEqual(wrongContainer.children.length, 1);
  assert.strictEqual(wrongContainer.children[0].textContent, 'Legacy Wrong Guess');
  console.log('PASS: Teammates Days 5, 118, 195 (181778 vs 687347 + legacy restore)');
}

async function testTop10FallbackAliasMatching() {
  const gabrielMagalhaes = findPlayerById(435338);
  const elements = new Map();
  const getEl = (id) => {
    if (!elements.has(id)) {
      const el = makeMockElement(id);
      el.querySelector = () => makeMockElement('child');
      elements.set(id, el);
    }
    return elements.get(id);
  };
  const domReadyHandlers = [];
  const feedbacks = [];
  let selectedPlayer = null;
  let capturedDropdownOpts = null;

  const sandbox = {
    console,
    setTimeout: (fn) => {
      if (typeof fn === 'function') fn();
      return 1;
    },
    clearTimeout: () => {},
    Math,
    Date,
    JSON,
    Array,
    Object,
    Set,
    Map,
    Promise,
    Number,
    String,
    Boolean,
    RegExp,
    Error,
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    navigator: { userAgent: 'node-test' },
    location: {
      pathname: '/games/top_transfers.html',
      search: '',
      href: 'https://playmaker.best/games/top_transfers.html',
    },
    document: {
      readyState: 'loading',
      documentElement: { lang: 'en' },
      head: makeMockElement('head'),
      body: makeMockElement('body'),
      getElementById: (id) => getEl(id),
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag) => makeMockElement(tag),
      addEventListener: (evt, fn) => {
        if (evt === 'DOMContentLoaded') domReadyHandlers.push(fn);
      },
    },
    addEventListener: () => {},
  };
  sandbox.window = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(footyUiCode, sandbox);
  const origFootyUI = sandbox.FootyUI;
  sandbox.FootyUI = Object.assign({}, origFootyUI, {
    initAccentColor: () => {},
    toast: () => {},
    showFeedback: (opts) => feedbacks.push(opts),
    trackGuess: () => {},
    trackGameEnd: () => {},
    confirm: () => {},
    initDayNavigation: () => {},
    syncPuzzleOverrides: null,
    FootyDropdown: function MockDropdown(opts) {
      capturedDropdownOpts = opts;
      this.getSelected = () => selectedPlayer;
      this.clearSelection = () => {
        selectedPlayer = null;
      };
      this.resolveMatch = async () => null;
      this.getTopMatch = () => null;
      this.hasFetchError = () => false;
    },
    FootyWrongGuesses: function MockWrongGuesses() {
      const list = [];
      this.add = (name) => list.push(name);
      this.has = (name) => list.includes(name);
      this.getAll = () => list.slice();
      this.restore = () => {};
    },
    FootyLives: function MockLives() {
      let lives = 5;
      this.get = () => lives;
      this.set = (v) => {
        lives = v;
      };
      this.lose = () => {
        lives--;
      };
      this.isDead = () => lives <= 0;
    },
    FootyModal: function MockModal() {
      this.show = () => {};
    },
    FootyStorage: function MockStorage() {
      this.getInProgress = () => null;
      this.saveInProgress = () => {};
      this.clearInProgress = () => {};
      this.getPuzzleResult = () => null;
      this.recordResult = () => ({ streak: 1, maxStreak: 1, played: 1, won: 1 });
      this.getStats = () => ({ streak: 1, maxStreak: 1, played: 1, won: 1 });
      this.getStreak = () => 1;
    },
  });

  sandbox.FootyI18n = {
    getLang: () => 'en',
    isSpanish: () => false,
    t: (k) => k,
    tr: (k, fb) => (fb !== undefined && fb !== null ? fb : k),
    getCounterpartUrl: () => '/',
  };

  vm.runInContext(
    fs.readFileSync(path.join(ROOT, 'games', 'footy-engine-kit.js'), 'utf8'),
    sandbox
  );
  vm.runInContext(top10EngineCode, sandbox);

  const gameData = {
    name: 'Arsenal',
    transfers: [
      { player_name: 'Gabriel', from_club_name: 'Lille', to_club_name: 'Arsenal' },
      { player_name: 'Declan Rice', from_club_name: 'West Ham', to_club_name: 'Arsenal' },
    ],
  };

  const engine = sandbox.FootyTop10.init({
    gameId: 'top_transfers',
    accentHex: '#00f5a0',
    initialLives: 5,
    dataKey: 'transfers',
    puzzleNum: 1,
    puzzleId: 1,
    isBackInTime: false,
    allPlayers: [gabrielMagalhaes],
    getGameData: () => gameData,
    initUI: () => {},
    renderRow: () => makeMockElement('tr'),
  });

  domReadyHandlers.forEach((fn) => fn());

  getEl('guess-input').value = gabrielMagalhaes.Name;
  selectedPlayer = gabrielMagalhaes;
  await engine.submitGuess();

  assert.strictEqual(feedbacks.length, 1);
  assert.strictEqual(
    feedbacks[0].isCorrect,
    true,
    'Top 10 fallback matcher must match Gabriel Magalhães via Aliases against item.player_name "Gabriel"'
  );
  assert.strictEqual(
    capturedDropdownOpts.isUsedFn(gabrielMagalhaes),
    true,
    'Top 10 dropdown isUsedFn must recognize Gabriel Magalhães as used via Aliases'
  );
  console.log('PASS: Top 10 engine fallback matcher preserves Aliases');
}

async function testPlayedWithMysteryIdPoolSeeding() {
  const pwRows = loadCsvRows('daily_played_with_games.csv');
  const norm = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

  // Index all_players.json by normalized name
  const catalogByName = new Map();
  for (const p of allPlayers) {
    const key = norm(p.Name);
    if (!key) continue;
    if (!catalogByName.has(key)) catalogByName.set(key, []);
    catalogByName.get(key).push(p);
  }

  // Group daily_played_with_games.csv by game_day
  const byDay = new Map();
  for (const r of pwRows) {
    const day = Number(r.game_day);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(r);
  }

  let homonymDaysTested = 0;
  const scriptCode = extractMainScript(playedWithTpl);

  for (const [day, rows] of byDay.entries()) {
    const first = rows[0];
    const mysteryId = String(first.mystery_id || '').trim();
    assert.ok(mysteryId, `Played With Day ${day} must have mystery_id`);
    const sameNamePlayers = catalogByName.get(norm(first.mystery_player)) || [];
    const wrongHomonyms = sameNamePlayers.filter((p) => String(p.player_id) !== mysteryId);
    if (wrongHomonyms.length === 0) continue;

    homonymDaysTested++;
    const gameData = {
      game_day: day,
      mystery_player: first.mystery_player,
      mystery_id: /^\d+$/.test(mysteryId) ? Number(mysteryId) : mysteryId,
      mystery_nationality: first.mystery_nationality,
      mystery_position: first.mystery_position,
      mystery_peak_value: Number(first.mystery_peak_value || 0),
      total_steps: rows.length,
      steps: rows.map((r) => ({
        step_number: Number(r.step_number),
        clue_tier: r.clue_tier,
        teammate_name: r.teammate_name,
        teammate_id: Number(r.teammate_id),
        teammate_nationality: r.teammate_nationality,
        shared_clubs: JSON.parse(r.shared_clubs || '[]'),
        appearances_together: Number(r.appearances_together),
      })),
    };

    // Seed ALL_PLAYERS with ONLY the wrong homonym(s) — NOT the mystery player —
    // to verify played_with.js reads activeGameData.mystery_id and seeds the mystery player with its player_id intact.
    const env = createTemplateSandbox({
      scriptCode,
      gameDataVar: 'DAILY_PLAYEDWITH_GAME',
      gameData,
      playersList: wrongHomonyms.slice(),
    });

    const seededPool = env.getDropdownOpts().data || [];
    const missingIdEntries = seededPool.filter(
      (p) => p.player_id === undefined || p.player_id === null || String(p.player_id).trim() === ''
    );
    assert.strictEqual(
      missingIdEntries.length,
      0,
      `Played With Day ${day} (${first.mystery_player}) must not append ID-less fallback entries`
    );
    const seededTarget = seededPool.find((p) => String(p.player_id) === mysteryId);
    assert.ok(
      seededTarget,
      `Played With Day ${day} (${first.mystery_player}) must seed mystery_id=${mysteryId} into pool`
    );

    // Wrong homonym must be rejected
    const wrong = wrongHomonyms[0];
    env.getEl('guess-input').value = wrong.Name;
    env.setSelected(wrong);
    await env.sandbox.submitGuess();
    assert.strictEqual(
      env.feedbacks[0].isCorrect,
      false,
      `Played With Day ${day}: wrong homonym ${wrong.player_id} must be rejected`
    );

    // Seeded real mystery player must be accepted
    env.getEl('guess-input').value = seededTarget.Name;
    env.setSelected(seededTarget);
    await env.sandbox.submitGuess();
    assert.strictEqual(
      env.feedbacks[1].isCorrect,
      true,
      `Played With Day ${day}: seeded mystery player ${mysteryId} must be accepted`
    );
  }

  assert.ok(
    homonymDaysTested >= 27,
    `Expected at least 27 homonym puzzles in daily_played_with_games.csv, tested ${homonymDaysTested}`
  );
  console.log(
    `PASS: Played With mystery_id pool seeding verified across ${homonymDaysTested} homonym puzzles`
  );
}

async function testTeammatesTypedExactHomonymFallback() {
  const fredMid = findPlayerById(191614);
  const fredFwd = findPlayerById(31005);
  const tmRows = loadCsvRows('daily_teammates_games.csv');
  const day7 = tmRows.find((r) => Number(r.game_day) === 7);
  assert.ok(day7, 'Expected Teammates Day 7 in daily_teammates_games.csv');
  const teammates = JSON.parse(day7.teammates);
  const fredIdx = teammates.findIndex((t) => Number(t.player_id) === 191614);
  assert.ok(fredIdx >= 0, 'Expected Fred (191614) in Teammates Day 7');
  const ordered = [teammates[fredIdx], ...teammates.filter((_, i) => i !== fredIdx)];
  const gameData = {
    game_day: 7,
    main_player: {
      player_id: Number(day7.player_id),
      name: day7.name,
      nationality: day7.nationality,
      position: day7.position,
      peak_value_eur: Number(day7.peak_value_eur),
      image_url: day7.image_url,
    },
    teammates: ordered,
  };

  // Place higher-value homonym Fred (31005) BEFORE target Fred (191614) in the pool
  const env = createTemplateSandbox({
    scriptCode: extractMainScript(teammatesTpl),
    gameDataVar: 'TEAMMATES_DATA',
    gameData,
    playersList: [fredFwd, fredMid],
  });

  // 1. Explicitly selecting wrong homonym Fred (31005) from dropdown must still be rejected
  env.getEl('guess-input').value = fredFwd.Name;
  env.setSelected(fredFwd);
  await env.sandbox.submitGuess();
  assert.ok(
    env.feedbacks.some(
      (f) => f && f.isCorrect === false && f.canVar === false && f.gameId === 'teammates'
    ),
    'Explicitly selected wrong homonym Fred (31005) must be rejected'
  );

  // 2. Typing exact name "Fred" without selecting a dropdown row resolves to target Fred (191614)
  env.getEl('guess-input').value = 'Fred';
  env.setSelected(null);
  await env.sandbox.submitGuess();
  assert.ok(
    env.toasts.some((t) => t.type === 'success'),
    'Typing exact teammate name "Fred" without dropdown selection must match target Fred (191614)'
  );
  const saved = JSON.parse(env.store.__in_progress__);
  assert.strictEqual(saved.roundResults.length, 1);
  assert.strictEqual(saved.roundResults[0].player_id, 191614);
  console.log('PASS: Teammates typed exact homonym fallback (Fred 191614 vs 31005)');
}

async function testTeammatesTypedCatalogAliasHydration() {
  const ronaldo = findPlayerById(3140);
  assert.ok(
    Array.isArray(ronaldo.Aliases) && ronaldo.Aliases.includes('Ronaldo Nazário'),
    'Expected Ronaldo (3140) to have alias "Ronaldo Nazário" in all_players.json'
  );
  const wrongRonaldo = allPlayers.find(
    (p) => p && Number(p.player_id) !== 3140 && p.Name === 'Ronaldo'
  );
  const gameData = {
    game_day: 999,
    main_player: {
      player_id: 28003,
      name: 'Zinedine Zidane',
      nationality: 'France',
      position: 'Midfield',
      peak_value_eur: 77500000,
      image_url: '',
    },
    teammates: [
      {
        player_id: 3140,
        name: 'Ronaldo',
        nationality: 'Brazil',
        position: 'Attack',
        shared_clubs: ['Real Madrid'],
      },
      {
        player_id: 7349,
        name: 'Raúl',
        nationality: 'Spain',
        position: 'Attack',
        shared_clubs: ['Real Madrid'],
      },
    ],
  };

  const playersList = wrongRonaldo ? [wrongRonaldo, ronaldo] : [ronaldo];
  const env = createTemplateSandbox({
    scriptCode: extractMainScript(teammatesTpl),
    gameDataVar: 'TEAMMATES_DATA',
    gameData,
    playersList,
  });

  // Typing catalog alias "Ronaldo Nazário" without dropdown selection must hydrate player_id=3140
  env.getEl('guess-input').value = 'Ronaldo Nazário';
  env.setSelected(null);
  await env.sandbox.submitGuess();
  assert.ok(
    env.toasts.some((t) => t.type === 'success'),
    'Typing catalog alias "Ronaldo Nazário" in Teammates must resolve to Ronaldo (3140)'
  );
  const saved = JSON.parse(env.store.__in_progress__);
  assert.strictEqual(saved.roundResults.length, 1);
  assert.strictEqual(saved.roundResults[0].player_id, 3140);
  console.log('PASS: Teammates typed catalog alias hydration (Ronaldo Nazário -> 3140)');
}

function testAllClubsAliasParityAndEvidence() {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    URL,
    URLSearchParams,
    window: {
      location: { hostname: 'localhost', pathname: '/', search: '', hash: '', replace: () => {} },
      addEventListener: () => {},
      removeEventListener: () => {},
      matchMedia: () => ({ matches: false, addEventListener: () => {} }),
      localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    },
    document: {
      readyState: 'loading',
      addEventListener: () => {},
      removeEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => makeMockElement('el'),
      head: makeMockElement('head'),
      body: makeMockElement('body'),
      documentElement: makeMockElement('html'),
    },
    navigator: { language: 'en-US', userAgent: 'node' },
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox.window;
  vm.runInNewContext(footyUiCode, sandbox);
  const FootyUI = sandbox.window.FootyUI;

  const allClubs = JSON.parse(fs.readFileSync(path.join(ROOT, 'all_clubs.json'), 'utf8'));
  let totalAliases = 0;
  const failures = [];
  for (const club of allClubs) {
    for (const alias of club.aliases || []) {
      totalAliases++;
      if (!FootyUI.isClubMatch(alias, club.name)) {
        failures.push(`${club.name} <- ${alias}`);
      }
    }
  }
  assert.ok(
    totalAliases >= 734,
    `Expected >= 734 club aliases in all_clubs.json, got ${totalAliases}`
  );
  assert.deepStrictEqual(
    failures,
    [],
    `All all_clubs.json aliases must pass FootyUI.isClubMatch (${failures.length} failed)`
  );

  const evidencePairs = [
    ['Played for Mönchengladbach in Bundesliga', 'Borussia Mönchengladbach'],
    ['Started career at Bahia', 'EC Bahia'],
    ['Won European Cup with Red Star Belgrade', 'Red Star'],
    ['Scored for Montpellier in Ligue 1', 'Montpellier HSC'],
    ['Joined Dinamo Moscow in 2020', 'Dynamo Moscow'],
    ['Played for Torino Calcio', 'Torino'],
    ['Won the FA Cup with Wigan Athletic', 'Wigan'],
  ];
  for (const [evidence, club] of evidencePairs) {
    assert.strictEqual(
      FootyUI.evidenceMentionsClub(evidence, club),
      true,
      `evidenceMentionsClub must match "${club}" in "${evidence}"`
    );
  }
  console.log(
    `PASS: all_clubs.json alias parity (${totalAliases}/${totalAliases}) and 7 high-value evidenceMentionsClub checks`
  );
}

(async () => {
  await testPlayedWithDay100();
  await testPlayedWithMysteryIdPoolSeeding();
  await testTeammatesDays5_118_195();
  await testTeammatesTypedExactHomonymFallback();
  await testTeammatesTypedCatalogAliasHydration();
  await testTop10FallbackAliasMatching();
  testAllClubsAliasParityAndEvidence();
  console.log('ALL played_with_teammates_player_id TESTS PASSED');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

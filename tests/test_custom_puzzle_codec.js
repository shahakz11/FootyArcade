#!/usr/bin/env node
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadFootyUiAndPermalink(mockWindow = {}) {
  const footyUiCode = fs.readFileSync(path.join(ROOT, 'games/footy-ui.js'), 'utf8');
  const permalinkCode = fs.readFileSync(path.join(ROOT, 'games/footy-permalink.js'), 'utf8');
  const engineKitCode = fs.readFileSync(path.join(ROOT, 'games/footy-engine-kit.js'), 'utf8');

  const elements = new Map();
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag || 'DIV').toUpperCase(),
      id: '',
      className: '',
      textContent: '',
      innerHTML: '',
      style: {},
      children: [],
      attributes: {},
      classList: {
        _set: new Set(),
        add(...cls) {
          cls.forEach((c) => this._set.add(c));
        },
        remove(...cls) {
          cls.forEach((c) => this._set.delete(c));
        },
        contains(c) {
          return this._set.has(c);
        },
        toggle(c, force) {
          if (force === undefined) {
            if (this._set.has(c)) this._set.delete(c);
            else this._set.add(c);
          } else if (force) this._set.add(c);
          else this._set.delete(c);
        },
      },
      setAttribute(k, v) {
        this.attributes[k] = String(v);
        if (k === 'id') {
          this.id = String(v);
          elements.set(this.id, this);
        }
      },
      getAttribute(k) {
        return this.attributes[k] ?? null;
      },
      appendChild(child) {
        this.children.push(child);
        if (child.id) elements.set(child.id, child);
        return child;
      },
      insertBefore(child) {
        this.children.unshift(child);
        if (child.id) elements.set(child.id, child);
        return child;
      },
      prepend(child) {
        this.children.unshift(child);
        if (child.id) elements.set(child.id, child);
      },
      get firstChild() {
        return this.children[0] || null;
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
      remove() {
        if (this.id) elements.delete(this.id);
      },
      addEventListener() {},
    };
    return el;
  };

  const mainEl = makeEl('main');
  const bodyEl = makeEl('body');
  bodyEl.appendChild(mainEl);

  const storageMap = new Map();
  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
    clear: () => storageMap.clear(),
  };

  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    atob: (b64) => Buffer.from(b64, 'base64').toString('binary'),
    localStorage,
    sessionStorage: localStorage,
    navigator: { language: 'en-US', userAgent: 'node-test' },
    location: {
      origin: 'https://playmaker.best',
      hostname: 'playmaker.best',
      pathname: '/games/club_connect.html',
      search: '',
      hash: '',
      href: 'https://playmaker.best/games/club_connect.html',
      ...mockWindow.location,
    },
    document: {
      documentElement: { lang: 'en', setAttribute() {}, classList: makeEl('html').classList },
      head: makeEl('head'),
      body: bodyEl,
      title: 'Club Connect',
      scripts: [],
      readyState: 'loading',
      createElement: makeEl,
      getElementById: (id) => elements.get(id) || null,
      querySelector: (sel) => {
        if (sel === 'main') return mainEl;
        if (sel && sel.startsWith('#')) return elements.get(sel.slice(1)) || null;
        return null;
      },
      querySelectorAll: () => [],
      addEventListener() {},
    },
    history: { replaceState() {}, pushState() {} },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    ...mockWindow,
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(footyUiCode, ctx, { filename: 'games/footy-ui.js' });
  sandbox.document.readyState = 'interactive';
  vm.runInContext(permalinkCode, ctx, { filename: 'games/footy-permalink.js' });
  vm.runInContext(engineKitCode, ctx, { filename: 'games/footy-engine-kit.js' });
  return { sandbox, elements, storageMap, mainEl };
}

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

(async () => {
  const codec = await import(
    pathToFileURL(path.join(ROOT, 'games/footy-custom-codec.min.js')).href
  );

  console.log('Running Custom Puzzle Studio codec, permalink & isolation tests...');

  // 1. Club Connect encode/decode/hydrate round-trip
  await test('club_connect encode/decode/hydrate round-trip', () => {
    const encoded = codec.encodeCustomPuzzlePayload({
      gameId: 'club_connect',
      creatorName: 'Alex',
      note: 'Guess in 2 clues!',
      club: 'Arsenal FC',
      players: [
        { name: 'Thierry Henry', fromClub: 'Juventus', year: '1999' },
        { name: 'Dennis Bergkamp', fromClub: 'Inter Milan', year: '1995' },
        { name: 'Patrick Vieira', fromClub: 'AC Milan', year: '1996' },
        { name: 'Cesc Fabregas', fromClub: 'FC Barcelona', year: '2003' },
        { name: 'Bukayo Saka', fromClub: 'Arsenal U18', year: '2019' },
      ],
    });
    assert(typeof encoded === 'string' && encoded.length > 20 && encoded.length <= 1200);

    const dec = codec.decodeCustomPuzzlePayload(encoded);
    assert(dec && dec.gameId === 'club_connect');
    assert.strictEqual(dec.creatorName, 'Alex');
    assert.strictEqual(dec.club, 'Arsenal FC');
    assert.strictEqual(dec.players.length, 5);

    const hydrated = codec.hydrateCustomPuzzleData(dec);
    assert.strictEqual(hydrated.club, 'Arsenal FC');
    assert.strictEqual(hydrated.players.length, 5);
    assert.strictEqual(hydrated.players[0].player_name, 'Thierry Henry');
    assert.strictEqual(hydrated.players[0].from_club_name, 'Juventus');
    assert.strictEqual(hydrated.players[0].transfer_date, '1999-07-01');
  });

  // 2. Played With encode/decode/hydrate round-trip
  await test('played_with encode/decode/hydrate round-trip', () => {
    const encoded = codec.encodeCustomPuzzlePayload({
      gameId: 'played_with',
      creatorName: 'Marta',
      mysteryPlayer: 'Luka Modric',
      teammates: [
        { name: 'Gareth Bale', sharedClub: 'Tottenham' },
        { name: 'Cristiano Ronaldo', sharedClub: 'Real Madrid' },
        { name: 'Toni Kroos' },
        { name: 'Karim Benzema' },
        { name: 'Ivan Rakitic' },
      ],
    });
    assert(typeof encoded === 'string' && encoded.length > 20);
    const dec = codec.decodeCustomPuzzlePayload(encoded);
    assert(dec && dec.gameId === 'played_with');
    const hydrated = codec.hydrateCustomPuzzleData(dec);
    assert.strictEqual(hydrated.mystery_player, 'Luka Modric');
    assert.strictEqual(hydrated.steps.length, 5);
    assert.strictEqual(hydrated.steps[0].teammate_name, 'Gareth Bale');
    assert.deepStrictEqual(Array.from(hydrated.steps[0].shared_clubs), ['Tottenham']);
  });

  // 3. Transfer Destination encode/decode/hydrate & bounds
  await test('transfer_destination encode/decode/hydrate & transfer count bounds', () => {
    const encoded = codec.encodeCustomPuzzlePayload({
      gameId: 'transfer_destination',
      playerName: 'Zlatan Ibrahimovic',
      transfers: [
        { fromClub: 'FC Barcelona', toClub: 'AC Milan', year: '2010' },
        { fromClub: 'Inter Milan', toClub: 'FC Barcelona', year: '2009' },
        { fromClub: 'Juventus', toClub: 'Inter Milan', year: '2006' },
        { fromClub: 'Ajax Amsterdam', toClub: 'Juventus', year: '2004' },
      ],
    });
    assert(typeof encoded === 'string' && encoded.length > 20);
    const dec = codec.decodeCustomPuzzlePayload(encoded);
    assert(dec && dec.gameId === 'transfer_destination');
    const hydrated = codec.hydrateCustomPuzzleData(dec);
    assert.strictEqual(hydrated.player_name, 'Zlatan Ibrahimovic');
    assert.strictEqual(hydrated.transfers.length, 4);
    assert.strictEqual(hydrated.transfers[0].from_club_name, 'FC Barcelona');
    assert.strictEqual(hydrated.transfers[0].to_club_name, 'AC Milan');

    // Reject fewer than 3 transfers
    const tooFew = codec.encodeCustomPuzzlePayload({
      gameId: 'transfer_destination',
      playerName: 'Test Player',
      transfers: [
        { fromClub: 'Club A', toClub: 'Club B' },
        { fromClub: 'Club B', toClub: 'Club C' },
      ],
    });
    assert.strictEqual(tooFew, '');

    // Reject same from & to club
    const sameClub = codec.encodeCustomPuzzlePayload({
      gameId: 'transfer_destination',
      playerName: 'Test Player',
      transfers: [
        { fromClub: 'Club A', toClub: 'Club A' },
        { fromClub: 'Club B', toClub: 'Club C' },
        { fromClub: 'Club C', toClub: 'Club D' },
      ],
    });
    assert.strictEqual(sameClub, '');
  });

  // 4. XSS / HTML / control-char sanitization
  await test('sanitizes HTML tags, angle brackets, and control characters', () => {
    const encoded = codec.encodeCustomPuzzlePayload({
      gameId: 'club_connect',
      creatorName: '<script>alert(1)</script>Bob',
      note: '<b>Hi</b>\u0007 "quote"',
      club: 'Arsenal<img src=x>',
      players: [
        { name: 'Player 1<b>' },
        { name: 'Player 2' },
        { name: 'Player 3' },
        { name: 'Player 4' },
        { name: 'Player 5' },
      ],
    });
    assert(encoded.length > 0);
    const dec = codec.decodeCustomPuzzlePayload(encoded);
    assert(dec);
    assert(!/[<>]/.test(dec.creatorName), 'creatorName must not contain angle brackets');
    assert(!/[<>]/.test(dec.note), 'note must not contain angle brackets');
    assert(!/[<>]/.test(dec.club), 'club must not contain angle brackets');
    assert(!/[<>]/.test(dec.players[0].player_name), 'player name must not contain angle brackets');
  });

  // 5. Rejects corrupted hash and oversized payload
  await test('rejects corrupted hash and >1200 char payload', () => {
    assert.strictEqual(codec.decodeCustomPuzzlePayload('!!!not-valid-base64!!!'), null);
    assert.strictEqual(codec.decodeCustomPuzzlePayload('A'.repeat(1201)), null);
  });

  // 6. bootGamePermalink intercepts #cp= before daily init and renders recovery on corruption / wrong mode
  await test('bootGamePermalink boots custom puzzle on valid #cp= and renders recovery on invalid/wrong-mode #cp=', async () => {
    const validEnc = codec.encodeCustomPuzzlePayload({
      gameId: 'club_connect',
      creatorName: 'Creator',
      club: 'Arsenal',
      players: [{ name: 'P1' }, { name: 'P2' }, { name: 'P3' }, { name: 'P4' }, { name: 'P5' }],
    });
    assert(validEnc.length > 0);

    const { sandbox, mainEl } = loadFootyUiAndPermalink({
      location: {
        origin: 'https://playmaker.best',
        hostname: 'playmaker.best',
        pathname: '/games/club_connect.html',
        search: '',
        hash: `#cp=${validEnc}`,
        href: `https://playmaker.best/games/club_connect.html#cp=${validEnc}`,
      },
    });
    sandbox.FootyUI._loadCustomPuzzleCodec = () => Promise.resolve(codec);

    let bootedOpts = null;
    await sandbox.FootyUI.bootGamePermalink({ gameId: 'club_connect' }, (opts) => {
      bootedOpts = opts;
    });

    assert(bootedOpts && bootedOpts.isCustomPuzzle === true);
    assert.strictEqual(bootedOpts.gameData.club, 'Arsenal');
    assert(
      mainEl.children.some((c) => c.id === 'fa-custom-puzzle-banner'),
      'custom puzzle banner should render'
    );

    // Wrong mode mismatch renders recovery card
    const wrongMode = loadFootyUiAndPermalink({
      location: {
        origin: 'https://playmaker.best',
        hostname: 'playmaker.best',
        pathname: '/games/played_with.html',
        search: '',
        hash: `#cp=${validEnc}`,
        href: `https://playmaker.best/games/played_with.html#cp=${validEnc}`,
      },
    });
    wrongMode.sandbox.FootyUI._loadCustomPuzzleCodec = () => Promise.resolve(codec);
    let wrongGameBooted = false;
    await wrongMode.sandbox.FootyUI.bootGamePermalink({ gameId: 'played_with' }, () => {
      wrongGameBooted = true;
    });
    assert.strictEqual(wrongGameBooted, false);
    assert(
      wrongMode.mainEl.children.some(
        (c) =>
          c.id === 'fa-permalink-recovery' &&
          c.getAttribute('data-recovery-reason') === 'invalid_custom'
      ),
      'recovery card should render on mode mismatch'
    );

    // Corrupted #cp= renders recovery card
    const bad = loadFootyUiAndPermalink({
      location: {
        origin: 'https://playmaker.best',
        hostname: 'playmaker.best',
        pathname: '/games/club_connect.html',
        search: '',
        hash: '#cp=corrupted_garbage_123',
        href: 'https://playmaker.best/games/club_connect.html#cp=corrupted_garbage_123',
      },
    });
    bad.sandbox.FootyUI._loadCustomPuzzleCodec = () => Promise.resolve(codec);
    let badGameBooted = false;
    await bad.sandbox.FootyUI.bootGamePermalink({ gameId: 'club_connect' }, () => {
      badGameBooted = true;
    });
    assert.strictEqual(badGameBooted, false);
    assert(
      bad.mainEl.children.some(
        (c) =>
          c.id === 'fa-permalink-recovery' &&
          c.getAttribute('data-recovery-reason') === 'invalid_custom'
      ),
      'recovery card should render on bad #cp='
    );
  });

  // 7. createPersistenceLifecycle isolates custom puzzles from daily localStorage
  await test('createPersistenceLifecycle isolates custom puzzles from daily storage', () => {
    const { sandbox, storageMap } = loadFootyUiAndPermalink();
    const persistence = sandbox.FootyEngineKit.createPersistenceLifecycle({
      gameId: 'club_connect',
      puzzleNum: 154,
      isCustomPuzzle: true,
      buildPayload: () => ({ won: true, score: 1 }),
      applyPayload: () => {},
    });

    assert.strictEqual(persistence.checkPlayed(), false);
    assert.strictEqual(persistence.restore(), false);
    assert.strictEqual(persistence.save(), false);
    assert.strictEqual(persistence.savePendingLoss(), false);
    assert.strictEqual(storageMap.size, 0, 'custom puzzle must not write to daily localStorage');
  });

  console.log(`\nAll ${passed} Custom Puzzle Studio unit tests passed!`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});

const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Club Autocomplete for Transfer Destination and Club Connect ===');

// 1. Mock DOM environment
function createMockElement(id, tagName = 'div') {
  const classes = new Set();
  const children = [];
  let text = '';
  return {
    id,
    tagName,
    style: {},
    classList: {
      add: (...cls) => cls.forEach((c) => classes.add(c)),
      remove: (...cls) => cls.forEach((c) => classes.delete(c)),
      contains: (c) => classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          classes.has(c) ? classes.delete(c) : classes.add(c);
        } else if (force) {
          classes.add(c);
        } else {
          classes.delete(c);
        }
      },
    },
    get className() {
      return Array.from(classes).join(' ');
    },
    set className(str) {
      classes.clear();
      (str || '')
        .split(/\s+/)
        .filter(Boolean)
        .forEach((c) => classes.add(c));
    },
    get textContent() {
      return text;
    },
    set textContent(val) {
      text = String(val);
    },
    innerHTML: '',
    value: '',
    focus: () => {},
    scrollIntoView: () => {},
    appendChild: (child) => children.push(child),
    insertBefore: (child, ref) => children.unshift(child),
    getAttribute: () => null,
    setAttribute: () => {},
    querySelector: (sel) => createMockElement('sub'),
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    firstElementChild: null,
  };
}

const mockElements = {};
function getMockElement(id) {
  if (!mockElements[id]) {
    mockElements[id] = createMockElement(id);
  }
  return mockElements[id];
}

global.document = {
  getElementById: (id) => getMockElement(id),
  createElement: (tag) => createMockElement(`dyn_${Math.random().toString(36).slice(2)}`, tag),
  body: createMockElement('body'),
  querySelector: (sel) => createMockElement('sel'),
  querySelectorAll: () => [],
  addEventListener: () => {},
  removeEventListener: () => {},
};
global.window = {
  location: {
    href: 'https://playmaker.best/games/club_connect.html',
    pathname: '/games/club_connect.html',
    hostname: 'playmaker.best',
    search: '',
  },
  open: () => {},
  addEventListener: () => {},
  removeEventListener: () => {},
};
global.localStorage = {
  _data: {},
  getItem(key) {
    return this._data[key] || null;
  },
  setItem(key, val) {
    this._data[key] = String(val);
  },
  removeItem(key) {
    delete this._data[key];
  },
  clear() {
    this._data = {};
  },
};
global.sessionStorage = global.localStorage;

// 2. Load footy-ui.js
const footyUiPath = path.join(__dirname, '../games/footy-ui.js');
const footyUiCode = fs.readFileSync(footyUiPath, 'utf8');
eval(footyUiCode);
const FootyUI = window.FootyUI;

assert(typeof FootyUI !== 'undefined', 'FootyUI must be defined');
assert(typeof FootyUI.FootyDropdown !== 'undefined', 'FootyDropdown must be defined');
assert(typeof FootyUI.isClubMatch !== 'undefined', 'isClubMatch must be defined');

// Sample club objects simulating get_processed_all_clubs_list()
const sampleClubs = [
  { name: 'Real Sociedad', aliases: ['Real Sociedad de Futbol', 'La Real'] },
  { name: 'Sporting CP', aliases: ['Sporting Lisbon', 'Sporting Clube de Portugal'] },
  { name: 'Sevilla', aliases: ['Sevilla FC', 'Sevilla Fútbol Club'] },
  { name: 'Arsenal', aliases: ['Arsenal FC', 'The Gunners'] },
  { name: 'Bayern Munich', aliases: ['FC Bayern', 'Bayern München', 'Bayern'] },
  { name: 'Barcelona', aliases: ['FC Barcelona', 'Barca'] },
  { name: 'Manchester United', aliases: ['Man United', 'Man Utd', 'MUFC'] },
];

console.log('\n--- Testing FootyDropdown with Club Objects ---');

new FootyUI.FootyDropdown({
  inputId: 'guess-input',
  listId: 'autocomplete-list',
  data: sampleClubs,
  labelFn: (c) => (typeof c === 'object' && c ? c.name : c),
});

assert.strictEqual(
  FootyUI.isClubMatch('Sporting Lisbon', 'Sporting CP'),
  true,
  'isClubMatch should recognize Sporting Lisbon as Sporting CP'
);
assert.strictEqual(
  FootyUI.isClubMatch({ name: 'Sporting CP' }, 'Sporting CP'),
  true,
  'isClubMatch should handle club objects'
);
assert.strictEqual(
  FootyUI.isClubMatch('Barca', 'Barcelona'),
  true,
  'isClubMatch should recognize Barca as Barcelona'
);
assert.strictEqual(
  FootyUI.isClubMatch('Man Utd', 'Manchester United'),
  true,
  'isClubMatch should recognize Man Utd as Manchester United'
);
assert.strictEqual(
  FootyUI.isClubMatch('Fiorentina', 'ACF Fiorentina'),
  true,
  'isClubMatch should recognize Fiorentina as ACF Fiorentina'
);
assert.strictEqual(
  FootyUI.isClubMatch('ACF Fiorentina', 'Fiorentina'),
  true,
  'isClubMatch should recognize ACF Fiorentina as Fiorentina'
);
assert.strictEqual(
  FootyUI.isClubMatch({ name: 'ACF Fiorentina' }, 'Fiorentina'),
  true,
  'isClubMatch should match Fiorentina club object'
);
assert.strictEqual(
  FootyUI.isClubMatch({ name: 'Fiorentina' }, 'ACF Fiorentina'),
  true,
  'isClubMatch should match ACF Fiorentina against Fiorentina object'
);
assert.strictEqual(
  FootyUI.isClubMatch(
    { club_id: 621, name: 'Athletic Club', aliases: ['Athletic Bilbao', 'Athletic'] },
    { club_id: 621, name: 'Athletic Club' }
  ),
  true,
  'isClubMatch should match Athletic Club by club_id'
);
assert.strictEqual(
  FootyUI.isClubMatch('Athletic Club', 'Athletic'),
  true,
  'isClubMatch should recognize Athletic as Athletic Club'
);
assert.strictEqual(
  FootyUI.isClubMatch({ club_id: 5, name: 'Milan', aliases: ['AC Milan'] }, 'AC Milan'),
  true,
  'isClubMatch should recognize AC Milan as Milan'
);

console.log('✓ isClubMatch successfully handles canonical names, aliases, and objects.');

// 3. Test Club Connect activeClubs building logic
console.log('\n--- Testing Club Connect activeClubs handling ---');
const rawClubs = sampleClubs;
const activeClubs = rawClubs.map((c) =>
  typeof c === 'object' && c ? c : { name: c, aliases: [] }
);
const activeGameData = { club: 'Sevilla', players: [] };
if (
  activeGameData &&
  activeGameData.club &&
  !activeClubs.some((c) => c.name === activeGameData.club)
) {
  activeClubs.push({ name: activeGameData.club, aliases: [] });
}

assert.strictEqual(
  activeClubs.length,
  7,
  'All 7 clubs should be retained without corrupting into [object Object]'
);
assert.strictEqual(typeof activeClubs[0].name, 'string', 'Club name must be a string');
assert.strictEqual(activeClubs[0].name, 'Real Sociedad', 'First club name must match');

// Test that typing 'a' matches multiple clubs, not just Sevilla
const queryA = FootyUI.normalizeStr('a');
const matchesA = activeClubs.filter((c) => FootyUI.normalizeStr(c.name).includes(queryA));
assert(matchesA.length > 1, `Typing 'a' should match multiple clubs (found ${matchesA.length})`);
console.log(`✓ Typing 'a' in Club Connect matches ${matchesA.length} clubs (not just Sevilla).`);

// 4. Test Transfer Destination activeClubs building logic
console.log('\n--- Testing Transfer Destination allClubs handling ---');
const destGameData = {
  player_name: 'Tanguy Nianzou',
  transfers: [
    { from_club_name: 'Bayern Munich', to_club_name: 'Sevilla' },
    { from_club_name: 'Paris Saint-Germain', to_club_name: 'Bayern Munich' },
  ],
};
const destAllClubs = rawClubs.map((c) =>
  typeof c === 'object' && c ? c : { name: c, aliases: [] }
);
destGameData.transfers.forEach((tr) => {
  if (tr.from_club_name && !destAllClubs.some((c) => c.name === tr.from_club_name)) {
    destAllClubs.push({ name: tr.from_club_name, aliases: [] });
  }
  if (tr.to_club_name && !destAllClubs.some((c) => c.name === tr.to_club_name)) {
    destAllClubs.push({ name: tr.to_club_name, aliases: [] });
  }
});

assert(
  destAllClubs.some((c) => c.name === 'Paris Saint-Germain'),
  'Paris Saint-Germain should be present as an object'
);
destAllClubs.forEach((c) => {
  assert.strictEqual(typeof c.name, 'string', `Club name should be string, got ${typeof c.name}`);
  assert.notStrictEqual(c.name, '[object Object]', 'Club name must not be [object Object]');
});
console.log(
  '✓ Transfer destination allClubs correctly structures objects with zero [object Object] leaks.'
);

// 5. Verify compiled game files & extracted engine scripts
console.log('\n--- Testing Compiled HTML Files & Extracted Engines ---');
const ccHtml = fs.readFileSync(path.join(__dirname, '../games/club_connect.html'), 'utf8');
const tdHtml = fs.readFileSync(path.join(__dirname, '../games/transfer_destination.html'), 'utf8');
const ccEngine = fs.readFileSync(path.join(__dirname, '../src/engines/club_connect.js'), 'utf8');
const tdEngine = fs.readFileSync(
  path.join(__dirname, '../src/engines/transfer_destination.js'),
  'utf8'
);

assert(
  ccHtml.includes('engines/club_connect.min.js?v='),
  'club_connect.html loads versioned engines/club_connect.min.js'
);
assert(
  tdHtml.includes('engines/transfer_destination.min.js?v='),
  'transfer_destination.html loads versioned engines/transfer_destination.min.js'
);
const rawClubsMapRe =
  /rawClubs\.map\(\(c\)\s*=>\s*typeof c === 'object' && c \? c : \{ name: c, aliases: \[\] \}\s*\)/;
assert(rawClubsMapRe.test(ccEngine), 'src/engines/club_connect.js has updated activeClubs mapping');
assert(
  rawClubsMapRe.test(tdEngine),
  'src/engines/transfer_destination.js has updated allClubs mapping'
);
assert(
  !ccEngine.includes('activeClubs.map(name => ({ name }))'),
  'src/engines/club_connect.js no longer double wraps objects'
);
assert(
  !tdEngine.includes('labelFn:  c => c\n'),
  'src/engines/transfer_destination.js no longer uses bare c => c labelFn'
);

console.log('✓ Compiled HTML files and extracted engines verified successfully.');

// 6. Regression tests: pruned broad aliases must not cross-match distinct clubs
console.log('\n--- Testing Distinct-Club Rejection & Legitimate Alias Preservation ---');
const allClubsCatalog = JSON.parse(
  fs.readFileSync(path.join(__dirname, '../all_clubs.json'), 'utf8')
);
const clubsById = new Map(allClubsCatalog.map((c) => [c.club_id, c]));

const psg = clubsById.get(583);
const interMiami = clubsById.get(69261);
const psv = clubsById.get(383);
const lyon = clubsById.get(1041);
const alHilal = clubsById.get(1114);
const leicester = clubsById.get(1003);

assert(
  psg && interMiami && psv && lyon && alHilal && leicester,
  'All 6 canonical clubs must exist'
);

const distinctPairs = [
  ['Paris FC', psg],
  ['Miami FC', interMiami],
  ['FC Eindhoven', psv],
  ['AS Lyon-La Duchère', lyon],
  ['Al-Hilal Obeid', alHilal],
  ['Leicester Road', leicester],
];
for (const [distinctClub, targetClub] of distinctPairs) {
  assert.strictEqual(
    FootyUI.isClubMatch(distinctClub, targetClub),
    false,
    `isClubMatch must reject distinct club "${distinctClub}" against "${targetClub.name}"`
  );
  assert.strictEqual(
    FootyUI.isClubMatch(targetClub, distinctClub),
    false,
    `isClubMatch must reject "${targetClub.name}" against distinct club "${distinctClub}"`
  );
}

const legitimatePairs = [
  ['PSG', psg],
  ['PSV', psv],
  ['Inter Miami CF', interMiami],
  ['Leicester', leicester],
  ['Al-Hilal Saudi', alHilal],
  ['Olympique Lyon', lyon],
];
for (const [validAlias, targetClub] of legitimatePairs) {
  assert.strictEqual(
    FootyUI.isClubMatch(validAlias, targetClub),
    true,
    `isClubMatch must still accept legitimate alias "${validAlias}" for "${targetClub.name}"`
  );
}

// Hardened club alias isolation & mixed custom:club:* vs numeric club_id matching
assert.strictEqual(
  FootyUI.isClubMatch(
    { club_id: 'custom:club:new-york', name: 'New York' },
    { club_id: 40058, name: 'New York City' }
  ),
  false,
  'isClubMatch must reject custom:club:new-york against numeric New York City (40058)'
);
assert.strictEqual(
  FootyUI.isClubMatch(
    { club_id: 40058, name: 'New York City' },
    { club_id: 'custom:club:new-york', name: 'New York' }
  ),
  false,
  'isClubMatch must reject numeric New York City (40058) against custom:club:new-york'
);
assert.strictEqual(
  FootyUI.isClubMatch('New York Red Bulls', 'New York City'),
  false,
  'isClubMatch must reject New York Red Bulls against New York City'
);
assert.strictEqual(
  FootyUI.isClubMatch(
    { club_id: 'custom:club:new-york-city-fc', name: 'New York City FC' },
    { club_id: 40058, name: 'New York City' }
  ),
  true,
  'isClubMatch must allow direct base-name match for mixed custom/numeric IDs (New York City FC vs New York City)'
);
assert.strictEqual(
  FootyUI.isClubMatch(
    { club_id: 'custom:club:spurs', name: 'Spurs' },
    { club_id: 148, name: 'Tottenham Hotspur' }
  ),
  true,
  'isClubMatch must allow canonical alias match when custom:club:* ID is compared with numeric ID'
);

// Mixed-ID bidirectional matching for all 20 legacy split club pairs
const LEGACY_SPLIT_PAIRS = [
  [
    { club_id: 252, name: 'Genoa' },
    { club_id: 'custom:club:genoa-cfc', name: 'Genoa CFC' },
  ],
  [
    { club_id: 1038, name: 'Sampdoria' },
    { club_id: 'custom:club:uc-sampdoria', name: 'UC Sampdoria' },
  ],
  [
    { club_id: 1184, name: 'KRC Genk' },
    { club_id: 'custom:club:genk', name: 'Genk' },
  ],
  [
    { club_id: 350, name: 'Sheffield United' },
    { club_id: 'custom:club:sheff-utd', name: 'Sheff Utd' },
  ],
  [
    { club_id: 1031, name: 'Luton' },
    { club_id: 'custom:club:luton-town', name: 'Luton Town' },
  ],
  [
    { club_id: 687, name: 'Molde' },
    { club_id: 'custom:club:molde-fk', name: 'Molde FK' },
  ],
  [
    { club_id: 403, name: 'Willem' },
    { club_id: 'custom:club:willem-ii', name: 'Willem II' },
  ],
  [
    { club_id: 447, name: 'Hajduk Split' },
    { club_id: 'custom:club:hnk-hajduk-split', name: 'HNK Hajduk Split' },
  ],
  [
    { club_id: 33714, name: 'Tianjin Tianhai' },
    { club_id: 'custom:club:tj-quanjian', name: 'TJ Quanjian' },
  ],
  [
    { club_id: 512, name: 'Stoke City' },
    { club_id: 'custom:club:stoke', name: 'Stoke' },
  ],
  [
    { club_id: 337, name: 'Birmingham' },
    { club_id: 'custom:club:birmingham-city', name: 'Birmingham City' },
  ],
  [
    { club_id: 990, name: 'Coventry' },
    { club_id: 'custom:club:coventry-city', name: 'Coventry City' },
  ],
  [
    { club_id: 44, name: 'Hertha Berlin' },
    { club_id: 'custom:club:hertha-bsc', name: 'Hertha BSC' },
  ],
  [
    { club_id: 984, name: 'West Brom' },
    { club_id: 'custom:club:west-bromwich-albion', name: 'West Bromwich Albion' },
  ],
  [
    { club_id: 41, name: 'Hamburger' },
    { club_id: 'custom:club:hamburg', name: 'Hamburg' },
  ],
  [
    { club_id: 45604, name: 'Orlando' },
    { club_id: 'custom:club:orlando-city', name: 'Orlando City' },
  ],
  [
    { club_id: 1072, name: 'Peterborough' },
    { club_id: 'custom:club:peterborough-united', name: 'Peterborough United' },
  ],
  [
    { club_id: 56089, name: 'Minnesota' },
    { club_id: 'custom:club:minnesota-united', name: 'Minnesota United' },
  ],
  [
    { club_id: 3054, name: 'Shrewsbury' },
    { club_id: 'custom:club:shrewsbury-town', name: 'Shrewsbury Town' },
  ],
  [
    { club_id: 1519, name: 'Dundee United' },
    { club_id: 'custom:club:dundee-utd', name: 'Dundee Utd' },
  ],
];
for (const [numClub, customClub] of LEGACY_SPLIT_PAIRS) {
  assert.strictEqual(
    FootyUI.isClubMatch(numClub, customClub),
    true,
    `isClubMatch must match ${numClub.name} (${numClub.club_id}) -> ${customClub.name} (${customClub.club_id})`
  );
  assert.strictEqual(
    FootyUI.isClubMatch(customClub, numClub),
    true,
    `isClubMatch must match ${customClub.name} (${customClub.club_id}) -> ${numClub.name} (${numClub.club_id})`
  );
}

// Preserve _brState protection and distinct numeric ID rejection
assert.strictEqual(
  FootyUI.isClubMatch(
    { club_id: 506, name: 'Juventus' },
    { club_id: 'custom:club:juventus-sc', name: 'Juventus-SC' }
  ),
  false,
  'isClubMatch must preserve _brState guard for Juventus vs Juventus-SC'
);
assert.strictEqual(
  FootyUI.isClubMatch(
    { club_id: 281, name: 'Manchester City' },
    { club_id: 985, name: 'Manchester United' }
  ),
  false,
  'isClubMatch must reject distinct numeric Transfermarkt IDs'
);
assert.strictEqual(
  FootyUI.isClubMatch(
    { club_id: 281, name: 'Manchester City', aliases: ['Man City'] },
    { club_id: 'custom:club:man-city', name: 'Man City' }
  ),
  true,
  'isClubMatch must fall through to _hasAlias/canonicalClub for mixed IDs'
);
assert.notStrictEqual(
  FootyUI.canonicalClub('Real Racing Club de Santander'),
  FootyUI.canonicalClub('Racing Club'),
  'canonicalClub must keep Real Racing Club de Santander distinct from Racing Club'
);
assert.strictEqual(
  FootyUI.isClubMatch('Real Racing Club de Santander', 'Racing Club'),
  false,
  'isClubMatch must reject Real Racing Club de Santander against Racing Club'
);
assert.strictEqual(
  FootyUI.isClubMatch('Racing Santander', 'Racing Club'),
  false,
  'isClubMatch must reject Racing Santander against Racing Club'
);
assert.strictEqual(
  FootyUI.isClubMatch('Real Racing Club de Santander', 'Racing Santander'),
  true,
  'isClubMatch must still match Real Racing Club de Santander to Racing Santander'
);
console.log(
  '✓ All distinct-club pairs, mixed custom/numeric ID guards, New York/Racing isolation, and legitimate aliases verified.'
);
console.log('\n🎉 ALL CLUB AUTOCOMPLETE TESTS PASSED (100% SUCCESS)!');

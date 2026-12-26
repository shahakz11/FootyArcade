const fs = require('fs');
const path = require('path');
const assert = require('assert');

console.log('=== Testing Club Market Value Autocomplete Prioritization ===');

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
    href: 'https://playmaker.best/games/transfer_destination.html',
    pathname: '/games/transfer_destination.html',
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

// 3. Load actual all_clubs.json
const allClubsPath = path.join(__dirname, '../all_clubs.json');
assert(fs.existsSync(allClubsPath), 'all_clubs.json must exist');
const allClubs = JSON.parse(fs.readFileSync(allClubsPath, 'utf8'));

console.log(`Loaded ${allClubs.length} clubs from all_clubs.json`);

// Verify that clubs have market_value
const clubsWithValue = allClubs.filter((c) => typeof c === 'object' && c.market_value > 0);
console.log(`Clubs with positive market_value: ${clubsWithValue.length}`);
assert(clubsWithValue.length > 50, 'Should have dozens of clubs with positive market valuation');

// 4. Helper function to emulate FootyDropdown searchAndRank
function searchAndRankClubs(query, data = allClubs, maxResults = 10) {
  const normQ = FootyUI.normalizeStr(query);
  if (!normQ) return [];

  const results = [];
  for (let i = 0; i < data.length; i++) {
    const item = data[i];
    const rawLabel = typeof item === 'object' && item ? item.name : String(item);
    const normLabel = FootyUI.normalizeStr(rawLabel);

    let matches = normLabel.includes(normQ);
    let matchedAlias = null;
    let aliasTier = 99;

    const aliases =
      (item &&
        typeof item === 'object' &&
        (item.Aliases || item.aliases || item.AltNames || item.alt_names)) ||
      [];
    if (Array.isArray(aliases)) {
      for (let a of aliases) {
        const normA = FootyUI.normalizeStr(a);
        if (!normA) continue;
        if (normA === normQ || normA.split(/\s+/).some((w) => w === normQ)) {
          matches = true;
          matchedAlias = a;
          aliasTier = Math.min(aliasTier, 1);
        } else if (normA.startsWith(normQ) || normA.split(/\s+/).some((w) => w.startsWith(normQ))) {
          matches = true;
          matchedAlias = a;
          aliasTier = Math.min(aliasTier, 2);
        } else if (normA.includes(normQ)) {
          matches = true;
          matchedAlias = a;
          aliasTier = Math.min(aliasTier, 3);
        }
      }
    }

    if (!matches) continue;

    let tier = 4;
    const words = normLabel.split(/\s+/);
    if (normLabel === normQ || words.some((w) => w === normQ)) {
      tier = 1;
    } else if (normLabel.startsWith(normQ) || words.some((w) => w.startsWith(normQ))) {
      tier = 2;
    } else if (normLabel.includes(normQ)) {
      tier = 3;
    } else if (matchedAlias) {
      tier = aliasTier <= 2 ? 2 : 3;
    }

    let value = 0;
    if (item && typeof item === 'object') {
      value =
        Number(
          item.MarketValue || item.market_value || item.highest_market_value || item.value || 0
        ) || 0;
    }

    results.push({
      item,
      tier,
      value,
      len: normLabel.length,
      label: rawLabel,
      matchedAlias,
    });
  }

  results.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.value !== a.value) return b.value - a.value;
    if (a.len !== b.len) return a.len - b.len;
    return a.label.localeCompare(b.label);
  });

  return results.slice(0, maxResults);
}

// 5. Run test assertions on common club search prefixes
console.log('\n--- Testing Club Autocomplete Market Value Prioritization ---');

// Test: "real" -> Real Madrid should be #1
{
  const results = searchAndRankClubs('real');
  console.log(
    "Query 'real' top 3:",
    results.slice(0, 3).map((r) => `${r.label} (val: €${r.value.toLocaleString()})`)
  );
  assert(results.length > 0, "Should return results for 'real'");
  assert.strictEqual(
    results[0].label,
    'Real Madrid',
    "Real Madrid must be ranked #1 for query 'real'"
  );
}

// Test: "inter" -> Inter Milan or Inter should be #1
{
  const results = searchAndRankClubs('inter');
  console.log(
    "Query 'inter' top 3:",
    results.slice(0, 3).map((r) => `${r.label} (val: €${r.value.toLocaleString()})`)
  );
  assert(results.length > 0, "Should return results for 'inter'");
  const topLabels = results.slice(0, 2).map((r) => r.label);
  assert(
    topLabels.includes('Inter Milan') || topLabels.includes('Inter'),
    "Inter Milan must be in top ranks for 'inter'"
  );
}

// Test: "city" -> Manchester City should be #1
{
  const results = searchAndRankClubs('city');
  console.log(
    "Query 'city' top 3:",
    results.slice(0, 3).map((r) => `${r.label} (val: €${r.value.toLocaleString()})`)
  );
  assert(results.length > 0, "Should return results for 'city'");
  assert.strictEqual(
    results[0].label,
    'Manchester City',
    "Manchester City must be ranked #1 for query 'city'"
  );
}

// Test: "united" -> Manchester United should be #1
{
  const results = searchAndRankClubs('united');
  console.log(
    "Query 'united' top 3:",
    results.slice(0, 3).map((r) => `${r.label} (val: €${r.value.toLocaleString()})`)
  );
  assert(results.length > 0, "Should return results for 'united'");
  assert.strictEqual(
    results[0].label,
    'Manchester United',
    "Manchester United must be ranked #1 for query 'united'"
  );
}

// Test: "arsenal" -> Arsenal / Arsenal FC should be #1
{
  const results = searchAndRankClubs('arsenal');
  console.log(
    "Query 'arsenal' top 3:",
    results.slice(0, 3).map((r) => `${r.label} (val: €${r.value.toLocaleString()})`)
  );
  assert(results.length > 0, "Should return results for 'arsenal'");
  assert(results[0].label.startsWith('Arsenal'), "Arsenal must be ranked #1 for query 'arsenal'");
}

// Test: "bayern" -> Bayern Munich should be #1
{
  const results = searchAndRankClubs('bayern');
  console.log(
    "Query 'bayern' top 3:",
    results.slice(0, 3).map((r) => `${r.label} (val: €${r.value.toLocaleString()})`)
  );
  assert(results.length > 0, "Should return results for 'bayern'");
  assert(results[0].label.includes('Bayern'), "Bayern Munich must be ranked #1 for query 'bayern'");
}

// Test: "milan" -> AC Milan or Inter Milan in top 2
{
  const results = searchAndRankClubs('milan');
  console.log(
    "Query 'milan' top 3:",
    results.slice(0, 3).map((r) => `${r.label} (val: €${r.value.toLocaleString()})`)
  );
  assert(results.length > 0, "Should return results for 'milan'");
  const topTwo = results.slice(0, 2).map((r) => r.label);
  assert(
    topTwo.includes('AC Milan') || topTwo.includes('Inter Milan') || topTwo.includes('Milan'),
    "AC Milan or Inter Milan must be in top 2 for 'milan'"
  );
}

// 6. Cross-club disambiguation guards & merged legal-name duplicate verification
console.log('\n--- Testing Legal-Name Duplicate Merges & Disambiguation Guards ---');

assert.strictEqual(
  FootyUI.isClubMatch('Vitória FC', 'EC Vitória'),
  false,
  'Vitória FC must NOT match EC Vitória'
);
assert.strictEqual(
  FootyUI.isClubMatch('EC Vitória', 'Vitória FC'),
  false,
  'EC Vitória must NOT match Vitória FC'
);
assert.strictEqual(
  FootyUI.isClubMatch('Atlético CP', 'Atletico Madrid'),
  false,
  'Atlético CP must NOT match Atletico Madrid'
);

const atleticoMadrid = allClubs.find((c) => c.club_id === 13);
assert(atleticoMadrid, 'Atletico Madrid (#13) must exist in all_clubs.json');
assert(
  !(atleticoMadrid.aliases || []).includes('Atlético CP'),
  'Atletico Madrid (#13) must not list Atlético CP in aliases'
);

const mergedTargets = [
  {
    query: 'Cruzeiro',
    expectedId: 609,
    expectedName: 'Cruzeiro',
    bannedCustomId: 'custom:club:cruzeiro-esporte-clube',
  },
  {
    query: 'Botafogo',
    expectedId: 537,
    expectedName: 'Botafogo',
    bannedCustomId: 'custom:club:s-a-f-botafogo',
  },
  {
    query: 'Panathinaikos',
    expectedId: 265,
    expectedName: 'Panathinaikos',
    bannedCustomId: 'custom:club:panathinaikos-athlitikos-omilos',
  },
  {
    query: 'Toluca',
    expectedId: 1804,
    expectedName: 'Toluca',
    bannedCustomId: 'custom:club:deportivo-toluca',
  },
  {
    query: 'Sturm Graz',
    expectedId: 122,
    expectedName: 'Sturm Graz',
    bannedCustomId: 'custom:club:sportklub-puntigamer-sturm-graz',
  },
  {
    query: 'Dijon',
    expectedId: 2969,
    expectedName: 'Dijon',
    bannedCustomId: 'custom:club:dijon-fco',
  },
  {
    query: 'Beşiktaş',
    expectedId: 114,
    expectedName: 'Beşiktaş',
    bannedCustomId: 'custom:club:besiktas-jimnastik-kulubu',
  },
  {
    query: 'Palmeiras',
    expectedId: 1023,
    expectedName: 'Palmeiras',
    bannedCustomId: 'custom:club:sociedade-esportiva-palmeiras',
  },
  {
    query: 'Flamengo',
    expectedId: 614,
    expectedName: 'Flamengo',
    bannedCustomId: 'custom:club:clube-de-regatas-do-flamengo',
  },
  {
    query: 'Anzhi',
    expectedId: 2700,
    expectedName: 'Anzhi',
    bannedCustomId: 'custom:club:anzhi-makhachkala-2022',
  },
  {
    query: 'Wigan',
    expectedId: 1071,
    expectedName: 'Wigan',
    bannedCustomId: 'custom:club:wigan-athletic',
  },
  {
    query: 'Dnipro',
    expectedId: 339,
    expectedName: 'Dnipro',
    bannedCustomId: 'custom:club:dnipro-dnipropetrovsk-2020',
  },
  {
    query: 'Atlético-MG',
    expectedId: 330,
    expectedName: 'Atlético-MG',
    bannedCustomId: 'custom:club:clube-atletico-mineiro',
  },
  {
    query: 'Athletico-PR',
    expectedId: 679,
    expectedName: 'Athletico-PR',
    bannedCustomId: 'custom:club:clube-atletico-paranaense',
  },
  {
    query: 'Estoril',
    expectedId: 1465,
    expectedName: 'Estoril',
    bannedCustomId: 'custom:club:gd-estoril-praia',
  },
  {
    query: 'EC Vitória',
    expectedId: 2125,
    expectedName: 'EC Vitória',
    bannedCustomId: 'custom:club:esporte-clube-vitoria',
  },
  {
    query: 'Red Star',
    expectedId: 159,
    expectedName: 'Red Star',
    bannedCustomId: 'custom:club:red-star-belgrade',
  },
  {
    query: 'Grêmio',
    expectedId: 210,
    expectedName: 'Grêmio',
    bannedCustomId: 'custom:club:gremio-foot-ball-porto-alegrense',
  },
];

for (const { query, expectedId, expectedName, bannedCustomId } of mergedTargets) {
  const results = searchAndRankClubs(query);
  assert(results.length > 0, `Should return results for '${query}'`);
  assert.strictEqual(
    results[0].item.club_id,
    expectedId,
    `Top autocomplete result for '${query}' must be numeric club_id ${expectedId}, got ${results[0].item.club_id} (${results[0].label})`
  );
  assert.strictEqual(
    FootyUI.isClubMatch(results[0].item, { club_id: expectedId, name: expectedName }),
    true,
    `Top autocomplete result for '${query}' must match target ${expectedName} (#${expectedId})`
  );
  assert(
    !results.some((r) => r.item.club_id === bannedCustomId),
    `Duplicate custom club ${bannedCustomId} must not appear for '${query}'`
  );
}

console.log('\n✅ All club market value prioritization tests PASSED!');

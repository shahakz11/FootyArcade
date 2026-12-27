'use strict';

const assert = require('node:assert/strict');
const microTrivia = require('../games/entity-micro-trivia.js');

const SAMPLE_ANSWERS = [
  { n: 'Jude Bellingham', h: 'Real Madrid', a: ['Bellingham'] },
  { n: 'Zinédine Zidane', h: 'France', a: ['Zidane', 'Zizou'] },
  { n: 'Kaká', h: 'Brazil', a: ['Kaka', 'Ricardo Izecson'] },
  { n: 'Kylian Mbappé', h: 'France', a: ['Mbappe'] },
  { n: 'Luka Modrić', h: 'Croatia', a: ['Modric'] },
  { n: 'Cristiano Ronaldo', h: 'Portugal', a: ['CR7', 'Ronaldo'] },
];

const entries = microTrivia.buildPoolEntries({ answers: SAMPLE_ANSWERS });

// 1. Normalization handles accents, diacritics, and special letters
assert.equal(microTrivia.normalizeText('Zinédine Zidane'), 'zinedine zidane');
assert.equal(microTrivia.normalizeText('Kylian Mbappé'), 'kylian mbappe');
assert.equal(microTrivia.normalizeText('Luka Modrić'), 'luka modric');
assert.equal(microTrivia.normalizeText('Kaká'), 'kaka');
assert.equal(microTrivia.normalizeText('Ødegaard'), 'odegaard');

// 2. Fuzzy matching handles accents, aliases, and typos (fuzzyStrictThreshold = 5)
const accentMatches = microTrivia.matchPlayers(entries, 'mbappe');
assert.equal(accentMatches.length, 1);
assert.equal(accentMatches[0].name, 'Kylian Mbappé');

const aliasMatches = microTrivia.matchPlayers(entries, 'zizou');
assert.equal(aliasMatches.length, 1);
assert.equal(aliasMatches[0].name, 'Zinédine Zidane');

const typoMatches = microTrivia.matchPlayers(entries, 'Belingham');
assert.ok(typoMatches.length >= 1, 'Expected typo "Belingham" to match Jude Bellingham');
assert.equal(typoMatches[0].name, 'Jude Bellingham');

// Short gibberish queries must not fuzzy-match unrelated names
const shortTypoMatches = microTrivia.matchPlayers(entries, 'zxzx');
assert.equal(shortTypoMatches.length, 0);

// 3. Edit distance handles single-character typos, transpositions, and exact matches
assert.equal(microTrivia.editDistance('belingham', 'bellingham'), 1);
assert.equal(microTrivia.editDistance('modric', 'modirc'), 2);
assert.equal(microTrivia.editDistance('zidane', 'zidane'), 0);

// 4. Widget and table filter APIs are exported
assert.equal(typeof microTrivia.mountWidget, 'function');
assert.equal(typeof microTrivia.initHonoursTableFilter, 'function');

console.log('✓ test_entity_micro_trivia.js passed');

const test = require('node:test');
const assert = require('node:assert');
const { createDeck, shuffle } = require('../src/deck');

test('deck has 52 unique cards', () => {
  const d = createDeck();
  assert.strictEqual(d.length, 52);
  assert.strictEqual(new Set(d).size, 52);
  assert.ok(d.includes('As') && d.includes('Td') && d.includes('2c'));
});

test('shuffle preserves the set and returns a new array', () => {
  const d = createDeck();
  const s = shuffle(d);
  assert.notStrictEqual(s, d);
  assert.deepStrictEqual([...s].sort(), [...d].sort());
});

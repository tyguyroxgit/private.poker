const test = require('node:test');
const assert = require('node:assert');
const { buildPots, awardPots } = require('../src/pots');

test('main and side pot for short all-in', () => {
  const pots = buildPots([
    { id: 'A', amount: 100, folded: false },
    { id: 'B', amount: 300, folded: false },
    { id: 'C', amount: 300, folded: false },
  ]);
  assert.deepStrictEqual(pots, [
    { amount: 300, eligible: ['A', 'B', 'C'] },
    { amount: 400, eligible: ['B', 'C'] },
  ]);
});

test('three-way all-in with different stacks', () => {
  const pots = buildPots([
    { id: 'A', amount: 50, folded: false },
    { id: 'B', amount: 200, folded: false },
    { id: 'C', amount: 500, folded: false },
  ]);
  assert.deepStrictEqual(pots, [
    { amount: 150, eligible: ['A', 'B', 'C'] },
    { amount: 300, eligible: ['B', 'C'] },
    { amount: 300, eligible: ['C'] },
  ]);
});

test('folded chips count but folded player not eligible', () => {
  const pots = buildPots([
    { id: 'A', amount: 100, folded: false },
    { id: 'B', amount: 100, folded: false },
    { id: 'D', amount: 50, folded: true },
  ]);
  assert.deepStrictEqual(pots, [{ amount: 250, eligible: ['A', 'B'] }]);
});

test('folded player who put in more than all-in level', () => {
  const pots = buildPots([
    { id: 'A', amount: 100, folded: false },
    { id: 'B', amount: 300, folded: false },
    { id: 'D', amount: 200, folded: true },
  ]);
  const total = pots.reduce((s, p) => s + p.amount, 0);
  assert.strictEqual(total, 600);
  assert.deepStrictEqual(pots[0], { amount: 300, eligible: ['A', 'B'] });
  assert.deepStrictEqual(pots[1].eligible, ['B']);
});

test('tie splits with odd chip to first left of button', () => {
  const pots = [{ amount: 301, eligible: ['A', 'B', 'C'] }];
  const payouts = awardPots(pots, () => ['B', 'A'], ['C', 'B', 'A']);
  assert.strictEqual(payouts.get('B'), 151);
  assert.strictEqual(payouts.get('A'), 150);
  assert.strictEqual(payouts.get('C'), undefined);
});

test('side pots awarded separately', () => {
  const pots = [
    { amount: 300, eligible: ['A', 'B', 'C'] },
    { amount: 400, eligible: ['B', 'C'] },
  ];
  const ranked = (ids) => (ids.includes('A') ? ['A'] : ['C']);
  const payouts = awardPots(pots, ranked, ['A', 'B', 'C']);
  assert.strictEqual(payouts.get('A'), 300);
  assert.strictEqual(payouts.get('C'), 400);
});

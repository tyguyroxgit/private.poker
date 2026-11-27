const test = require('node:test');
const assert = require('node:assert');
const { describeHand, prettyDescr } = require('../src/describe');

test('describeHand gives plain-English hand names', () => {
  assert.strictEqual(describeHand(['Qh', '2d'], []), 'Queen high');
  assert.strictEqual(describeHand(['Qh', 'Qd'], []), 'Pair of Queens');
  assert.strictEqual(describeHand(['Qh', '2d'], ['Qs', '7c', '4d']), 'Pair of Queens');
  assert.strictEqual(describeHand(['Qh', '2d'], ['Qs', '2c', '4d']), 'Two Pair, Queens & Twos');
  assert.strictEqual(describeHand(['5h', '5d'], ['5s', '7c', '4d']), 'Three of a Kind, Fives');
  assert.strictEqual(describeHand(['Ah', 'Kd'], ['Qh', 'Jh', 'Th']), 'Straight, Ace high');
  assert.strictEqual(describeHand(['2h', '5h'], ['9h', 'Jh', 'Kh']), 'Flush, King high');
  assert.strictEqual(describeHand(['Qh', 'Qd'], ['Qs', '7c', '7d']), 'Full House, Queens over Sevens');
  assert.strictEqual(describeHand(['Qh', 'Qd'], ['Qs', 'Qc', '4d']), 'Four of a Kind, Queens');
  assert.strictEqual(describeHand(['9h', '8h'], ['7h', '6h', '5h']), 'Straight Flush, Nine high');
  assert.strictEqual(describeHand(['Ah', 'Kh'], ['Qh', 'Jh', 'Th']), 'Royal Flush');
  assert.strictEqual(describeHand(['6h', '6d'], []), 'Pair of Sixes');
  assert.strictEqual(describeHand([], []), null);
});

test('prettyDescr converts showdown text', () => {
  assert.strictEqual(prettyDescr("Two Pair, K's & 9's"), 'Two Pair, Kings & Nines');
});

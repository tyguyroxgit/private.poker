const test = require('node:test');
const assert = require('node:assert');
const { Hand } = require('../src/hand');
const { createDeck } = require('../src/deck');

// player i gets deck[2i], deck[2i+1]; board follows
function deckWith(first) {
  const rest = createDeck().filter((c) => !first.includes(c));
  return [...first, ...rest];
}
const p = (id, stack = 1000) => ({ id, stack });
const get = (h, id) => h.players.find((x) => x.id === id);

test('3-handed: blinds left of button, preflop starts left of BB, postflop left of button', () => {
  const h = new Hand({ players: [p('A'), p('B'), p('C')], buttonIndex: 0, sb: 5, bb: 10 });
  assert.strictEqual(get(h, 'B').bet, 5);
  assert.strictEqual(get(h, 'C').bet, 10);
  assert.strictEqual(h.toActId, 'A');
  h.act('A', { type: 'call' });
  h.act('B', { type: 'call' });
  assert.strictEqual(h.street, 'preflop');
  assert.strictEqual(h.toActId, 'C'); // BB option
  h.act('C', { type: 'check' });
  assert.strictEqual(h.street, 'flop');
  assert.strictEqual(h.board.length, 3);
  assert.strictEqual(h.toActId, 'B');
});

test('heads-up: button posts SB and acts first preflop, BB first postflop', () => {
  const h = new Hand({ players: [p('A'), p('B')], buttonIndex: 0, sb: 5, bb: 10 });
  assert.strictEqual(get(h, 'A').bet, 5);
  assert.strictEqual(get(h, 'B').bet, 10);
  assert.strictEqual(h.toActId, 'A');
  h.act('A', { type: 'call' });
  h.act('B', { type: 'check' });
  assert.strictEqual(h.street, 'flop');
  assert.strictEqual(h.toActId, 'B');
});

test('all fold to BB: BB wins blinds, nothing shown', () => {
  const h = new Hand({ players: [p('A'), p('B'), p('C')], buttonIndex: 0, sb: 5, bb: 10 });
  h.act('A', { type: 'fold' });
  h.act('B', { type: 'fold' });
  assert.strictEqual(h.street, 'done');
  assert.strictEqual(get(h, 'C').stack, 1005);
  assert.strictEqual(get(h, 'B').stack, 995);
  assert.deepStrictEqual(h.result.shown, []);
});

test('min raise is previous raise size', () => {
  const h = new Hand({ players: [p('A'), p('B'), p('C')], buttonIndex: 0, sb: 5, bb: 10 });
  h.act('A', { type: 'raise', amount: 30 });
  const la = h.legalActions('B');
  assert.strictEqual(la.minRaiseTo, 50);
  assert.strictEqual(la.maxRaiseTo, 1000);
  assert.strictEqual(la.call, 25);
  assert.throws(() => h.act('B', { type: 'raise', amount: 40 }));
});

test('short all-in does not reopen raising for players who already acted', () => {
  const h = new Hand({ players: [p('A'), p('B'), p('C', 130)], buttonIndex: 0, sb: 5, bb: 10 });
  h.act('A', { type: 'raise', amount: 100 });
  h.act('B', { type: 'call' });
  h.act('C', { type: 'raise', amount: 130 }); // all-in, raise of 30 < 90
  assert.strictEqual(h.toActId, 'A');
  const la = h.legalActions('A');
  assert.strictEqual(la.call, 30);
  assert.strictEqual(la.minRaiseTo, null);
  assert.throws(() => h.act('A', { type: 'raise', amount: 300 }));
  h.act('A', { type: 'call' });
  assert.strictEqual(h.legalActions('B').minRaiseTo, null);
});

test('full raise after short all-in reopens action', () => {
  const h = new Hand({ players: [p('A'), p('B'), p('C', 130), p('D')], buttonIndex: 0, sb: 5, bb: 10 });
  // B sb, C bb, D first
  h.act('D', { type: 'raise', amount: 100 });
  h.act('A', { type: 'call' });
  h.act('B', { type: 'call' });
  h.act('C', { type: 'raise', amount: 130 }); // short
  h.act('D', { type: 'call' });
  assert.strictEqual(h.legalActions('A').minRaiseTo, null);
});

test('out-of-turn and illegal check throw', () => {
  const h = new Hand({ players: [p('A'), p('B'), p('C')], buttonIndex: 0, sb: 5, bb: 10 });
  assert.throws(() => h.act('B', { type: 'call' }));
  assert.throws(() => h.act('A', { type: 'check' }));
  assert.strictEqual(h.legalActions('B'), null);
});

function checkDown(h) {
  let guard = 50;
  while (h.street !== 'done' && guard--) {
    const la = h.legalActions(h.toActId);
    h.act(h.toActId, la.check ? { type: 'check' } : { type: 'call' });
  }
}

test('showdown awards pot to best hand', () => {
  const deck = deckWith(['Ah', 'Ad', '2c', '7d', '3s', '8h', 'Kc', 'Qd', '9s', '4h', '5c']);
  const h = new Hand({ players: [p('A'), p('B'), p('C')], buttonIndex: 0, sb: 5, bb: 10, deck });
  checkDown(h);
  assert.strictEqual(get(h, 'A').stack, 1020);
  assert.strictEqual(h.result.shown.length, 3);
  assert.ok(h.result.shown.find((s) => s.id === 'A').descr.includes('Pair'));
});

test('tie splits pot', () => {
  const deck = deckWith(['2c', '3d', '2d', '3c', 'As', 'Ks', 'Qs', 'Js', 'Ts']);
  const h = new Hand({ players: [p('A'), p('B')], buttonIndex: 0, sb: 5, bb: 10, deck });
  checkDown(h);
  assert.strictEqual(get(h, 'A').stack, 1000);
  assert.strictEqual(get(h, 'B').stack, 1000);
});

test('all-in runs out the board and builds side pots', () => {
  // A has aces (best), B kings, C queens; A shortest
  const deck = deckWith(['Ah', 'Ad', 'Kh', 'Kd', 'Qh', 'Qd', '2c', '7s', '9d', '3c', '4s']);
  const h = new Hand({ players: [p('A', 100), p('B', 300), p('C', 500)], buttonIndex: 0, sb: 5, bb: 10, deck });
  h.act('A', { type: 'raise', amount: 100 });
  h.act('B', { type: 'raise', amount: 300 });
  h.act('C', { type: 'call' });
  assert.strictEqual(h.street, 'done');
  assert.strictEqual(h.board.length, 5);
  assert.strictEqual(get(h, 'A').stack, 300);
  assert.strictEqual(get(h, 'B').stack, 400);
  assert.strictEqual(get(h, 'C').stack, 200);
});

test('forceFold of current actor advances action', () => {
  const h = new Hand({ players: [p('A'), p('B'), p('C')], buttonIndex: 0, sb: 5, bb: 10 });
  h.forceFold('A');
  assert.strictEqual(h.toActId, 'B');
  h.forceFold('C'); // not their turn; B is last one left
  assert.strictEqual(h.street, 'done');
  assert.strictEqual(get(h, 'B').stack, 1010);
});

test('short-stacked BB all-in: others still call the full big blind and board runs out', () => {
  const h = new Hand({ players: [p('A'), p('B', 4)], buttonIndex: 0, sb: 5, bb: 10 });
  assert.ok(get(h, 'B').allIn);
  const la = h.legalActions('A');
  assert.strictEqual(la.call, 5);
  h.act('A', { type: 'call' });
  assert.strictEqual(h.street, 'done');
  assert.strictEqual(get(h, 'A').stack + get(h, 'B').stack, 1004);
});

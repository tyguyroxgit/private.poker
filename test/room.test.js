const test = require('node:test');
const assert = require('node:assert');
const { Room } = require('../src/room');
const { generateCode, CODE_ALPHABET } = require('../src/codes');

function fakeClock() {
  let t = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    schedule: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: t + ms }); return id; },
    cancel: (id) => timers.delete(id),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [id, tm] of timers) if (tm.at <= end && (!next || tm.at < next[1].at)) next = [id, tm];
        if (!next) break;
        timers.delete(next[0]);
        t = next[1].at;
        next[1].fn();
      }
      t = end;
    },
  };
}

function makeRoom(opts = {}) {
  const clock = fakeClock();
  const room = new Room({ code: 'ABCDEF', name: 'Friday', hostToken: 'h', hostName: 'Host', buyIn: 1000, sb: 5, bb: 10, now: clock.now, schedule: clock.schedule, cancel: clock.cancel, ...opts });
  return { room, clock };
}
const idOf = (room, token) => room.viewFor(token).you.id;
const actor = (room) => room.viewFor('h').hand && room.viewFor('h').hand.toActId;
const tokenOf = (room, id) => room.players.find((p) => p.id === id).token;

test('generateCode: 6 chars from safe alphabet, avoids existing', () => {
  const c = generateCode(new Set());
  assert.match(c, /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/);
  assert.strictEqual(CODE_ALPHABET, 'ABCDEFGHJKMNPQRSTUVWXYZ23456789');
});

test('join, reconnect, full, locked, kicked', () => {
  const { room } = makeRoom();
  assert.ok(room.join('a', 'Alice').ok);
  const seatsBefore = room.viewFor('a').seats.filter(Boolean).length;
  assert.ok(room.join('a', 'Alice').ok); // reconnect
  assert.strictEqual(room.viewFor('a').seats.filter(Boolean).length, seatsBefore);
  for (let i = 0; i < 7; i++) assert.ok(room.join('p' + i, 'P' + i).ok);
  assert.deepStrictEqual(room.join('x', 'X'), { ok: false, error: 'full' });
  room.kick('h', idOf(room, 'p0'));
  room.setLock('h', true);
  assert.deepStrictEqual(room.join('y', 'Y'), { ok: false, error: 'locked' });
  room.setLock('h', false);
  assert.deepStrictEqual(room.join('p0', 'P0'), { ok: false, error: 'kicked' });
});

test('host-only actions throw for non-host', () => {
  const { room } = makeRoom();
  room.join('a', 'Alice');
  assert.throws(() => room.kick('a', idOf(room, 'h')), /not host/);
  assert.throws(() => room.rename('a', 'x'), /not host/);
  assert.throws(() => room.start('a'), /not host/);
  room.rename('h', 'New name');
  assert.strictEqual(room.viewFor('a').name, 'New name');
});

test('only own hole cards are visible', () => {
  const { room } = makeRoom();
  room.join('a', 'Alice');
  room.start('h');
  const v = room.viewFor('a');
  assert.strictEqual(v.myCards.length, 2);
  assert.ok(v.seats.filter(Boolean).every((s) => s.hasCards && !('cards' in s)));
  assert.notDeepStrictEqual(room.viewFor('h').myCards, v.myCards);
});

test('kicking the current actor mid-hand moves action on', () => {
  const { room } = makeRoom();
  room.join('a', 'Alice');
  room.join('b', 'Bob');
  room.start('h');
  const first = actor(room);
  const firstTok = tokenOf(room, first);
  if (firstTok === 'h') {
    room.transferHost('h', idOf(room, 'a'));
    room.kick('a', first);
  } else room.kick('h', first);
  const next = actor(room);
  assert.ok(next && next !== first);
});

test('timer expiry folds a player facing a bet, checks when possible', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.join('b', 'Bob');
  room.start('h');
  const first = actor(room);
  clock.advance(30000);
  const v = room.viewFor('h');
  const seat = v.seats.find((s) => s && s.id === first);
  assert.ok(seat.folded);
});

test('disconnected actor with timer off is auto-acted after 30s', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.setTurnTimer('h', 0);
  room.start('h');
  const first = actor(room);
  clock.advance(60000);
  assert.strictEqual(actor(room), first); // connected: waits forever
  room.setConnected(tokenOf(room, first), false);
  clock.advance(30000);
  assert.notStrictEqual(actor(room), first);
});

function playOutHand(room) {
  let guard = 50;
  while (actor(room) && guard--) {
    const tok = tokenOf(room, actor(room));
    const la = room.viewFor(tok).legal;
    room.act(tok, la.check ? { type: 'check' } : { type: 'call' });
  }
}

test('rebuy flow and end summary nets to zero; one funded player deals no new hand', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.start('h');
  // shove until someone busts
  let guard = 20;
  while (room.players.every((p) => p.stack > 0) && guard--) {
    let g2 = 10;
    while (actor(room) && g2--) {
      const tok = tokenOf(room, actor(room));
      const la = room.viewFor(tok).legal;
      if (la.maxRaiseTo) room.act(tok, { type: 'raise', amount: la.maxRaiseTo });
      else room.act(tok, la.call ? { type: 'call' } : { type: 'check' });
    }
    clock.advance(4000);
  }
  const busted = room.players.find((p) => p.stack === 0);
  assert.ok(busted);
  clock.advance(10000);
  assert.strictEqual(room.viewFor('h').hand, null); // nobody to play against
  room.requestRebuy(busted.token);
  assert.strictEqual(room.viewFor('h').rebuyRequests.length, 1);
  assert.strictEqual(room.viewFor('a').rebuyRequests, undefined);
  room.approveRebuy('h', busted.id);
  assert.strictEqual(busted.stack, 1000);
  clock.advance(4000);
  assert.ok(room.viewFor('h').hand);
  room.end('h');
  const s = room.viewFor('a').summary;
  assert.strictEqual(s.reduce((x, r) => x + r.net, 0), 0);
  assert.strictEqual(s.find((r) => r.id === busted.id).buyIn, 2000);
});

test('host disconnected 2 minutes passes host on', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.setConnected('h', false);
  clock.advance(119000);
  assert.strictEqual(room.viewFor('a').you.isHost, false);
  clock.advance(2000);
  assert.strictEqual(room.viewFor('a').you.isHost, true);
});

test('pause freezes actions; resume continues', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.start('h');
  room.pause('h');
  const first = actor(room);
  assert.throws(() => room.act(tokenOf(room, first), { type: 'fold' }), /paused/);
  clock.advance(60000);
  assert.strictEqual(actor(room), first);
  room.resume('h');
  room.act(tokenOf(room, first), { type: 'fold' });
});

test('leaving player keeps their chips in the summary', () => {
  const { room } = makeRoom();
  room.join('a', 'Alice');
  room.leave('a');
  room.end('h');
  const s = room.viewFor('h').summary;
  assert.strictEqual(s.length, 2);
  assert.strictEqual(s.find((r) => r.name === 'Alice').net, 0);
});

test('join mid-hand is dealt in next hand', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.start('h');
  room.join('c', 'Carl');
  assert.strictEqual(room.viewFor('c').myCards.length, 0);
  playOutHand(room);
  clock.advance(4000);
  assert.strictEqual(room.viewFor('c').myCards.length, 2);
});

test('rebuy is refused while the player is still in a hand (all-in)', () => {
  const { room } = makeRoom();
  room.join('a', 'Alice');
  room.join('b', 'Bob');
  room.start('h');
  const tok = tokenOf(room, actor(room));
  room.act(tok, { type: 'raise', amount: room.viewFor(tok).legal.maxRaiseTo });
  assert.throws(() => room.requestRebuy(tok), /hand/);
});

test('review: leaving and rejoining restores the same chips and buy-in (no free rebuy)', () => {
  const { room } = makeRoom();
  room.join('a', 'Alice');
  const p = room.players.find((x) => x.token === 'a');
  p.stack = 50;
  const id = p.id;
  room.leave('a');
  assert.ok(room.join('a', 'Alice').ok);
  const back = room.players.find((x) => x.token === 'a');
  assert.strictEqual(back.id, id);
  assert.strictEqual(back.stack, 50);
  assert.strictEqual(back.totalBuyIn, 1000);
  room.end('h');
  assert.strictEqual(room.viewFor('h').summary.filter((r) => r.name === 'Alice').length, 1);
});

test('review: reconnecting does not reset the turn clock', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.start('h');
  const first = actor(room);
  const tok = tokenOf(room, first);
  clock.advance(25000);
  room.setConnected(tok, false);
  room.setConnected(tok, true);
  clock.advance(5000);
  assert.notStrictEqual(actor(room), first);
});

test('review: making an offline player host still hands host on after 2 minutes', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.join('b', 'Bob');
  room.setConnected('a', false);
  room.transferHost('h', idOf(room, 'a'));
  clock.advance(121000);
  assert.strictEqual(room.viewFor('a').you.isHost, false);
});

test('chat: messages are broadcast, trimmed, capped and rate limited', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  const got = [];
  room.on('chat', (m) => got.push(m));
  room.chat('a', '  nice hand  ');
  assert.strictEqual(got.at(-1).text, 'nice hand');
  assert.strictEqual(got.at(-1).name, 'Alice');
  assert.strictEqual(got.at(-1).kind, 'player');
  assert.throws(() => room.chat('a', 'again'), /slow down/);
  clock.advance(1000);
  room.chat('a', 'x'.repeat(500));
  assert.strictEqual(got.at(-1).text.length, 200);
  assert.throws(() => room.chat('a', '   '), /empty/);
  assert.throws(() => room.chat('nobody', 'hi'), /not seated/);
});

test('chat: keeps the last 100 messages and posts table events', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  assert.ok(room.chatLog.some((m) => m.kind === 'system' && m.text.includes('Alice joined')));
  for (let i = 0; i < 120; i++) { clock.advance(1000); room.chat('a', 'm' + i); }
  assert.strictEqual(room.chatLog.length, 100);
  assert.strictEqual(room.chatLog.at(-1).text, 'm119');
  room.start('h');
  const first = actor(room);
  room.act(tokenOf(room, first), { type: 'fold' });
  assert.ok(room.chatLog.at(-1).text.match(/wins 15/));
});

test('view shows my current hand in plain English', () => {
  const { room } = makeRoom();
  room.join('a', 'Alice');
  room.start('h');
  const v = room.viewFor('a');
  assert.ok(/high|Pair of/.test(v.myHand));
});

test('emotes: allowed ones broadcast with the player id; unknown and spam rejected', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  const got = [];
  room.on('emote', (e) => got.push(e));
  room.emote('a', '🔥');
  assert.deepStrictEqual(got[0], { id: idOf(room, 'a'), emote: '🔥' });
  assert.throws(() => room.emote('a', 'Ship it!'), /slow down/);
  clock.advance(2000);
  room.emote('a', 'Ship it!');
  assert.strictEqual(got.length, 2);
  clock.advance(2000);
  assert.throws(() => room.emote('a', '<script>'), /unknown emote/);
  assert.throws(() => room.emote('zz', '🔥'), /not seated/);
});

// ---------- sit out ----------
test('sit out: skipped from next hand, comes back with I\'m back', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.join('b', 'Bob');
  room.start('h');
  room.setSitOut('b', true);
  assert.ok(room.viewFor('b').you.sittingOut);
  assert.ok(room.viewFor('b').myCards.length === 2, 'finishes current hand');
  playOutHand(room);
  clock.advance(4000);
  assert.strictEqual(room.viewFor('b').myCards.length, 0);
  assert.ok(room.viewFor('h').seats.find((s) => s && s.name === 'Bob').sittingOut);
  room.setSitOut('b', false);
  playOutHand(room);
  clock.advance(4000);
  assert.strictEqual(room.viewFor('b').myCards.length, 2);
});

test('sit out: two missed turns in a row sits you out automatically', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.join('b', 'Bob');
  room.start('h');
  for (let i = 0; i < 30; i++) {
    if (room.players.some((p) => p.sittingOut)) break;
    const id = actor(room);
    if (!id) { clock.advance(4000); continue; }
    if (tokenOf(room, id) === 'b') clock.advance(30000);
    else { const t = tokenOf(room, id); const la = room.viewFor(t).legal; room.act(t, la.check ? { type: 'check' } : { type: 'call' }); }
  }
  const bob = room.players.find((p) => p.token === 'b');
  assert.ok(bob.sittingOut);
  assert.ok(room.chatLog.some((m) => /Bob is sitting out/.test(m.text)));
});

test('sit out: only two active players and one sits out -> no new hand', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.start('h');
  room.setSitOut('a', true);
  playOutHand(room);
  clock.advance(10000);
  assert.strictEqual(room.viewFor('h').hand, null);
});

// ---------- show cards ----------
test('winner by fold may show cards before the next hand; others may not', () => {
  const { room, clock } = makeRoom();
  room.join('a', 'Alice');
  room.start('h');
  const first = actor(room);
  const winnerTok = tokenOf(room, first) === 'h' ? 'a' : 'h';
  const loserTok = tokenOf(room, first);
  const winnerCards = room.viewFor(winnerTok).myCards;
  room.act(loserTok, { type: 'fold' });
  assert.throws(() => room.showCards(loserTok), /only the winner/);
  room.showCards(winnerTok);
  const shown = room.viewFor(loserTok).lastResult.shown;
  assert.deepStrictEqual(shown[0].cards, winnerCards);
  assert.ok(room.viewFor(winnerTok).canShow === false);
  clock.advance(4000);
  assert.throws(() => room.showCards(winnerTok));
});

// ---------- rising blinds ----------
test('rising blinds go up between hands after the interval; pause time does not count', () => {
  const { room, clock } = makeRoom({ blindMinutes: 10, timerSec: 0 });
  room.join('a', 'Alice');
  room.start('h');
  assert.deepStrictEqual([room.viewFor('h').sb, room.viewFor('h').bb], [5, 10]);
  room.pause('h');
  clock.advance(20 * 60000);
  room.resume('h');
  playOutHand(room);
  clock.advance(4000);
  assert.strictEqual(room.viewFor('h').bb, 10, 'paused time ignored');
  clock.advance(10 * 60000);
  playOutHand(room);
  clock.advance(4000);
  const v = room.viewFor('h');
  assert.deepStrictEqual([v.sb, v.bb], [8, 15]);
  assert.strictEqual(v.blindLevel, 2);
  assert.ok(room.chatLog.some((m) => /Blinds are up: 8\/15/.test(m.text)));
});

test('host can change blind timer; invalid values rejected', () => {
  const { room } = makeRoom();
  room.setBlindTimer('h', 15);
  assert.strictEqual(room.viewFor('h').blindMinutes, 15);
  assert.throws(() => room.setBlindTimer('h', 7), /invalid/);
  room.join('a', 'Alice');
  assert.throws(() => room.setBlindTimer('a', 10), /not host/);
});

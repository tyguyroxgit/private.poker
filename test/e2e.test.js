const test = require('node:test');
const assert = require('node:assert');
const { io: ioc } = require('socket.io-client');
const { createServer } = require('../src/server');

function client(url) {
  const s = ioc(url, { transports: ['websocket'], forceNew: true });
  s.latest = null;
  s.on('state', (v) => { s.latest = v; });
  s.call = (ev, data) => new Promise((res) => s.emit(ev, data, res));
  return s;
}
const waitFor = async (fn, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = fn(); if (v) return v; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error('timeout');
};

test('create, join by code, private cards, play a hand of folds', async () => {
  const { httpServer, io } = createServer();
  await new Promise((r) => httpServer.listen(0, r));
  const url = `http://localhost:${httpServer.address().port}`;
  const [h, a, b] = [client(url), client(url), client(url)];
  try {
    const created = await h.call('create', { token: 'tok-host-0000000001', name: 'Host', roomName: 'Friday', buyIn: 1000, sb: 5, bb: 10 });
    assert.ok(created.ok, created.error);
    assert.match(created.code, /^[A-Z2-9]{6}$/);
    assert.deepStrictEqual(await a.call('join', { token: 'tok-alice-000000001', name: 'Alice', code: 'ZZZZZZ' }), { ok: false, error: 'not found' });
    assert.ok((await a.call('join', { token: 'tok-alice-000000001', name: 'Alice', code: created.code.toLowerCase() })).ok);
    assert.ok((await b.call('join', { token: 'tok-bob-00000000001', name: 'Bob', code: created.code })).ok);
    assert.deepStrictEqual(await a.call('host', { cmd: 'start', args: [] }), { ok: false, error: 'not host' });
    assert.deepStrictEqual(await h.call('host', { cmd: 'constructor', args: [] }), { ok: false, error: 'unknown command' });
    assert.ok((await h.call('host', { cmd: 'start', args: [] })).ok);
    await waitFor(() => [h, a, b].every((c) => c.latest && c.latest.hand && c.latest.myCards.length === 2));
    for (const c of [h, a, b]) {
      const raw = JSON.stringify(c.latest);
      const others = [h, a, b].filter((o) => o !== c).flatMap((o) => o.latest.myCards);
      for (const card of others) assert.ok(!raw.includes(`"${card}"`), 'leaked card ' + card);
    }
    // fold until hand ends
    for (let i = 0; i < 2; i++) {
      const turn = await waitFor(() => [h, a, b].find((c) => c.latest.hand && c.latest.legal));
      assert.ok((await turn.call('act', { action: { type: 'fold' } })).ok);
    }
    const res = await waitFor(() => h.latest.lastResult);
    assert.strictEqual(res.winners.length, 1);
    const total = h.latest.seats.filter(Boolean).reduce((s, x) => s + x.stack, 0);
    assert.strictEqual(total, 3000);
  } finally {
    for (const c of [h, a, b]) c.close();
    io.close();
    httpServer.close();
  }
});

test('create validates buy-in and blinds', async () => {
  const { httpServer, io } = createServer();
  await new Promise((r) => httpServer.listen(0, r));
  const c = client(`http://localhost:${httpServer.address().port}`);
  try {
    const r = await c.call('create', { token: 'tok-x-0000000000001', name: 'X', roomName: 'R', buyIn: 100, sb: 50, bb: 20 });
    assert.strictEqual(r.ok, false);
  } finally {
    c.close(); io.close(); httpServer.close();
  }
});

test('chat reaches everyone at the table, new joiners get history', async () => {
  const { httpServer, io } = createServer();
  await new Promise((r) => httpServer.listen(0, r));
  const url = `http://localhost:${httpServer.address().port}`;
  const [h, a] = [client(url), client(url)];
  const msgs = { h: [], a: [] };
  h.on('chat', (m) => msgs.h.push(m));
  a.on('chatHistory', (list) => { msgs.a.push(...list); });
  a.on('chat', (m) => msgs.a.push(m));
  try {
    const { code } = await h.call('create', { token: 'tok-host-0000000002', name: 'Host', roomName: 'R', buyIn: 1000, sb: 5, bb: 10 });
    assert.ok((await h.call('chat', { text: 'welcome <b>all</b>' })).ok);
    await a.call('join', { token: 'tok-alice-000000002', name: 'Alice', code });
    await waitFor(() => msgs.a.some((m) => m.text === 'welcome <b>all</b>'));
    assert.ok((await a.call('chat', { text: 'hi!' })).ok);
    await waitFor(() => msgs.h.some((m) => m.text === 'hi!' && m.name === 'Alice'));
    assert.strictEqual((await a.call('chat', { text: 'spam' })).error, 'slow down');
  } finally {
    h.close(); a.close(); io.close(); httpServer.close();
  }
});

test('emotes reach everyone at the table', async () => {
  const { httpServer, io } = createServer();
  await new Promise((r) => httpServer.listen(0, r));
  const url = `http://localhost:${httpServer.address().port}`;
  const [h, a] = [client(url), client(url)];
  const seen = [];
  h.on('emote', (e) => seen.push(e));
  try {
    const { code } = await h.call('create', { token: 'tok-host-0000000003', name: 'Host', roomName: 'R', buyIn: 1000, sb: 5, bb: 10 });
    await a.call('join', { token: 'tok-alice-000000003', name: 'Alice', code });
    assert.ok((await a.call('emote', { emote: 'GG' })).ok);
    await waitFor(() => seen.some((e) => e.emote === 'GG'));
  } finally {
    h.close(); a.close(); io.close(); httpServer.close();
  }
});

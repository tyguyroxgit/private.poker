/* global io */
(() => {
  'use strict';

  // ---------- storage (best effort) ----------
  const mem = {};
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return mem[k] ?? null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { mem[k] = v; } },
    del(k) { try { localStorage.removeItem(k); } catch { delete mem[k]; } },
  };
  function token() {
    let t = store.get('poker_token');
    if (!t || !/^[A-Za-z0-9_-]{16,64}$/.test(t)) {
      const a = new Uint8Array(16);
      crypto.getRandomValues(a);
      t = Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
      store.set('poker_token', t);
    }
    return t;
  }

  const PRESETS = [
    { buyIn: 1000, sb: 5, bb: 10 },
    { buyIn: 2000, sb: 10, bb: 20 },
    { buyIn: 5000, sb: 25, bb: 50 },
    { buyIn: 10000, sb: 50, bb: 100 },
  ];
  const SUIT = { s: '♠', h: '♥', d: '♦', c: '♣' };
  const STREET_NAME = { preflop: 'Pre-flop', flop: 'Flop', turn: 'Turn', river: 'River' };

  const $app = document.getElementById('app');
  const $toast = document.getElementById('toast');
  const socket = io();

  const ui = {
    state: null,
    clockOffset: 0,
    preset: 0,
    custom: false,
    hostOpen: false,
    raise: null,
    raiseFor: null,
    confirmEnd: false,
    chatOpen: false,
    pre: null,
    preKey: null,
    muted: store.get('poker_muted') === '1',
    unread: 0,
    messages: [],
    emoteOpen: false,
    bubbles: {},
  };

  // ---------- helpers ----------
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n || 0).toLocaleString('en-US');
  let toastTimer;
  function toast(msg) {
    $toast.textContent = msg;
    $toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => $toast.classList.remove('show'), 2600);
  }
  function call(ev, data) {
    return new Promise((resolve) => socket.timeout(8000).emit(ev, data, (err, res) => resolve(err ? { ok: false, error: 'connection problem — try again' } : res)));
  }
  async function host(cmd, ...args) {
    const r = await call('host', { cmd, args });
    if (!r.ok) toast(r.error);
    return r;
  }
  function card(c, cls = '') {
    if (!c) return `<div class="pc slot ${cls}"></div>`;
    const r = c[0] === 'T' ? '10' : c[0];
    const s = c[1];
    const red = s === 'h' || s === 'd' ? 'red' : '';
    return `<div class="pc ${red} ${cls}" aria-label="${r}${s}"><span class="r">${r}</span><span class="s">${SUIT[s]}</span></div>`;
  }
  const back = (cls = '') => `<div class="pc back ${cls}"></div>`;

  // ---------- home ----------
  function renderHome(prefillCode = '', err = '') {
    ui.state = null;
    const name = esc(store.get('poker_name') || '');
    const presets = PRESETS.map((p, i) => `
      <button type="button" class="preset ${!ui.custom && ui.preset === i ? 'active' : ''}" data-preset="${i}">
        <b>${fmt(p.buyIn)}</b><small>Blinds ${p.sb}/${p.bb}</small>
      </button>`).join('');
    $app.innerHTML = `
      <div class="home">
        <div class="brand">
          <div class="suits">♠ ♥ ♦ ♣</div>
          <h1>Private <em>Poker</em></h1>
        </div>
        <div class="home-grid">
          <form class="card-panel" id="create-form" autocomplete="off">
            <h2>Host a table</h2>
            <p class="sub">You'll get a code to share with friends.</p>
            <label for="c-room">Room name</label>
            <input type="text" id="c-room" maxlength="40" placeholder="Friday Night Poker">
            <label for="c-name">Your name</label>
            <input type="text" id="c-name" maxlength="20" placeholder="Nickname" value="${name}" required>
            <label>Buy-in</label>
            <div class="presets">${presets}
              <button type="button" class="preset ${ui.custom ? 'active' : ''}" data-preset="custom"><b>Custom</b><small>Your numbers</small></button>
            </div>
            <div class="row ${ui.custom ? '' : 'hidden'}" id="custom-row">
              <div><label for="c-buyin">Buy-in</label><input type="number" id="c-buyin" min="2" value="3000"></div>
              <div><label for="c-sb">Small blind</label><input type="number" id="c-sb" min="1" value="15"></div>
              <div><label for="c-bb">Big blind</label><input type="number" id="c-bb" min="1" value="30"></div>
            </div>
            <label for="c-timer">Turn timer</label>
            <select id="c-timer">
              <option value="30" selected>30 seconds</option>
              <option value="60">60 seconds</option>
              <option value="0">Off</option>
            </select>
            <label for="c-blinds">Blinds go up</label>
            <select id="c-blinds">
              <option value="0" selected>Never (cash game)</option>
              <option value="10">Every 10 minutes</option>
              <option value="15">Every 15 minutes</option>
              <option value="20">Every 20 minutes</option>
              <option value="30">Every 30 minutes</option>
            </select>
            <div class="form-actions"><button class="btn btn-primary" type="submit">Create table</button></div>
            <div class="error" id="create-err">${err && !prefillCode ? esc(err) : ''}</div>
          </form>
          <form class="card-panel" id="join-form" autocomplete="off">
            <h2>Join a table</h2>
            <p class="sub">Enter the code your host shared.</p>
            <label for="j-code">Access code</label>
            <input type="text" id="j-code" class="code-input" maxlength="6" placeholder="ABC123" value="${esc(prefillCode)}" required>
            <label for="j-name">Your name</label>
            <input type="text" id="j-name" maxlength="20" placeholder="Nickname" value="${name}" required>
            <div class="form-actions"><button class="btn btn-primary" type="submit">Join table</button></div>
            <div class="error" id="join-err">${err && prefillCode ? esc(err) : ''}</div>
          </form>
        </div>
      </div>`;

    $app.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
      const v = b.dataset.preset;
      ui.custom = v === 'custom';
      if (!ui.custom) ui.preset = Number(v);
      $app.querySelectorAll('[data-preset]').forEach((x) => x.classList.toggle('active', x === b));
      document.getElementById('custom-row').classList.toggle('hidden', !ui.custom);
    }));

    document.getElementById('create-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const nm = document.getElementById('c-name').value.trim();
      const $err = document.getElementById('create-err');
      if (!nm) { $err.textContent = 'Enter your name'; return; }
      store.set('poker_name', nm);
      const p = ui.custom
        ? { buyIn: Number(document.getElementById('c-buyin').value), sb: Number(document.getElementById('c-sb').value), bb: Number(document.getElementById('c-bb').value) }
        : PRESETS[ui.preset];
      const r = await call('create', {
        token: token(), name: nm, roomName: document.getElementById('c-room').value.trim() || 'Poker Night',
        ...p, timerSec: Number(document.getElementById('c-timer').value),
        blindMinutes: Number(document.getElementById('c-blinds').value),
      });
      if (!r.ok) { $err.textContent = r.error; return; }
      enteredRoom(r.code);
    });

    const $code = document.getElementById('j-code');
    $code.addEventListener('input', () => { $code.value = $code.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    document.getElementById('join-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const nm = document.getElementById('j-name').value.trim();
      const $err = document.getElementById('join-err');
      if (!nm) { $err.textContent = 'Enter your name'; return; }
      store.set('poker_name', nm);
      const r = await call('join', { token: token(), name: nm, code: $code.value });
      if (!r.ok) { $err.textContent = joinError(r.error); return; }
      enteredRoom(r.code);
    });
  }

  function joinError(e) {
    return ({
      'not found': 'No table with that code. Check the code and try again.',
      locked: 'This table is locked by the host.',
      full: 'This table is full (9 players).',
      kicked: 'The host removed you from this table.',
      ended: 'That game has ended.',
    })[e] || e;
  }

  function enteredRoom(code) {
    store.set('poker_room', code);
    const url = new URL(location.href);
    url.searchParams.set('code', code);
    history.replaceState(null, '', url);
  }

  function leftRoom(msg) {
    store.del('poker_room');
    const url = new URL(location.href);
    url.searchParams.delete('code');
    history.replaceState(null, '', url);
    ui.hostOpen = false;
    ui.emoteOpen = false;
    ui.messages = [];
    ui.unread = 0;
    ui.bubbles = {};
    setChatOpen(false);
    renderChat();
    renderHome('', '');
    if (msg) toast(msg);
  }

  // ---------- table ----------
  function seatPositions(mobile) {
    // 9 positions around an ellipse; index 0 = bottom centre (you)
    const out = [];
    for (let k = 0; k < 9; k++) {
      const a = Math.PI / 2 + (k * 2 * Math.PI) / 9;
      const rx = mobile ? 40 : 45;
      const ry = mobile ? 43 : 42;
      out.push({ x: 50 + rx * Math.cos(a), y: 50 + ry * Math.sin(a) });
    }
    return out;
  }

  function renderTable() {
    const s = ui.state;
    if (!s) return;
    const me = s.you;
    const mySeat = Math.max(0, s.seats.findIndex((x) => x && me && x.id === me.id));
    const mobile = window.matchMedia('(max-width: 720px)').matches;
    const pos = seatPositions(mobile);
    const h = s.hand;
    const shown = new Map();
    const winners = new Map();
    if (!h && s.lastResult) {
      for (const x of s.lastResult.shown) shown.set(x.id, x);
      for (const w of s.lastResult.winners) winners.set(w.id, w.amount);
    }

    const seatsHtml = s.seats.map((p, i) => {
      if (!p) return '';
      const k = (i - mySeat + 9) % 9;
      const { x, y } = pos[k];
      const isMe = me && p.id === me.id;
      let cards = '';
      if (shown.has(p.id)) cards = shown.get(p.id).cards.map((c) => card(c, 'sm')).join('');
      else if (p.hasCards && !isMe) cards = back('sm') + back('sm');
      const betBelow = y < 50;
      const bet = p.bet ? `<div class="bet" style="${betBelow ? 'top:calc(100% + 6px)' : 'bottom:calc(100% + 6px)'}">${fmt(p.bet)}</div>` : '';
      let timer = '';
      if (p.isTurn && h && h.deadline) timer = '<div class="timer"><i data-deadline="' + h.deadline + '"></i></div>';
      let tag = '';
      if (shown.has(p.id)) tag = `<div class="descr">${esc(shown.get(p.id).descr)}</div>`;
      else if (winners.has(p.id)) tag = `<div class="descr">+${fmt(winners.get(p.id))}</div>`;
      else if (p.allIn) tag = '<div class="tag">ALL-IN</div>';
      else if (p.folded) tag = '<div class="tag">Folded</div>';
      else if (p.rebuyPending) tag = '<div class="tag">Rebuy requested</div>';
      else if (p.sittingOut && !p.inHand) tag = '<div class="tag">Sitting out</div>';
      else if (p.stack === 0 && !p.inHand) tag = '<div class="tag">Busted</div>';
      else if (h && !p.inHand) tag = '<div class="tag">Next hand</div>';
      const cls = ['seat', isMe && 'me', p.isTurn && 'turn', p.folded && 'folded', !p.connected && 'offline', winners.has(p.id) && 'winner'].filter(Boolean).join(' ');
      return `
        <div class="${cls}" style="left:${x}%;top:${y}%" data-seat-id="${esc(p.id)}">
          ${bubbleHtml(p.id)}
          <div class="cards">${cards}</div>
          <div class="plate">
            <div class="badges">${p.isDealer ? '<span class="badge dealer">D</span>' : ''}${p.isHost ? '<span class="badge host">HOST</span>' : ''}</div>
            <div class="name">${esc(p.name)}${isMe ? ' (you)' : ''}</div>
            <div class="stack">${fmt(p.stack)}</div>
            ${tag}${timer}
          </div>
          ${bet}
        </div>`;
    }).join('');

    const board = h ? h.board : s.lastResult ? s.lastResult.board : [];
    const boardHtml = [0, 1, 2, 3, 4].map((i) => card(board[i], board[i] ? 'deal' : '')).join('');
    const pot = h ? h.pot : 0;
    let statusMsg = '';
    const seated = s.seats.filter(Boolean);
    if (s.status === 'waiting') statusMsg = me && me.isHost ? (seated.length < 2 ? 'Share the code — waiting for players to join' : 'Ready when you are — press Start game') : 'Waiting for the host to start';
    else if (s.status === 'paused') statusMsg = '⏸ Game paused by host';
    else if (h) statusMsg = STREET_NAME[h.street] || '';
    else if (seated.filter((p) => p.stack > 0).length < 2) statusMsg = 'Waiting for more players with chips';
    else statusMsg = 'Next hand starting…';

    let banner = '';
    if (!h && s.lastResult && s.lastResult.winners.length) {
      const w = s.lastResult.winners;
      const descr = s.lastResult.shown.find((x) => x.id === w[0].id);
      banner = `<span class="banner">🏆 ${w.map((x) => `${esc(x.name)} wins ${fmt(x.amount)}`).join(' · ')}${descr ? ' — ' + esc(descr.descr) : ''}</span>`;
    }

    $app.innerHTML = `
      <div class="screen">
        <div class="topbar">
          <div>
            <div class="title">${esc(s.name)}</div>
            <div class="meta">Blinds ${fmt(s.sb)}/${fmt(s.bb)}${s.blindMinutes ? ` · Lvl ${s.blindLevel}` : ''} · Buy-in ${fmt(s.buyIn)}${blindsUpHtml(s)}</div>
          </div>
          <span class="code-chip" title="Access code">${esc(s.code)} <button id="copy-link" type="button">Copy link</button></span>
          ${s.locked ? '<span class="pill warn">🔒 Locked</span>' : ''}
          ${s.status === 'paused' ? '<span class="pill warn">Paused</span>' : ''}
          <span class="spacer"></span>
          ${me && me.isHost && s.status === 'waiting' ? '<button class="btn btn-primary btn-sm" id="start-btn">Start game</button>' : ''}
          ${me && me.isHost ? `<button class="btn btn-sm" id="host-btn">Host menu${s.rebuyRequests && s.rebuyRequests.length ? ` (${s.rebuyRequests.length})` : ''}</button>` : ''}
          <button class="btn btn-sm btn-ghost" id="mute-btn" aria-label="${ui.muted ? 'Unmute' : 'Mute'}" title="${ui.muted ? 'Sound off' : 'Sound on'}">${ui.muted ? '🔇' : '🔊'}</button>
          <button class="btn btn-sm chat-toggle" id="chat-btn" aria-label="Chat">💬 Chat${ui.unread ? `<span class="unread">${ui.unread > 9 ? '9+' : ui.unread}</span>` : ''}</button>
          <button class="btn btn-ghost btn-sm" id="leave-btn">Leave</button>
        </div>
        <div class="table-wrap">
          <div class="table">
            <div class="rail"><div class="felt"></div></div>
            <div class="center">
              <div class="board">${boardHtml}</div>
              <div class="pot">${pot ? '<span class="chipicon"></span>Pot ' + fmt(pot) : '&nbsp;'}</div>
              <div class="status-msg">${banner || (h && s.status === 'running' ? `<span class="street">${esc(statusMsg)}</span>` : esc(statusMsg))}</div>
            </div>
            ${seatsHtml}
          </div>
        </div>
        ${renderDock(s)}
      </div>
      ${ui.hostOpen && me && me.isHost ? renderHostMenu(s) : ''}
      ${s.status === 'ended' ? renderSummary(s) : ''}
      ${ui.confirmEnd ? `<div class="modal-wrap"><div class="modal"><h2>End the game?</h2><p>Everyone's chip counts will be final${s.hand ? ' and the hand in progress will be cancelled' : ''}.</p><div class="row"><button class="btn" id="end-no">Cancel</button><button class="btn btn-danger" id="end-yes">End game</button></div></div></div>` : ''}
    `;
    bindTable(s);
    tick();
  }

  function renderDock(s) {
    const me = s.you;
    if (!me) return '';
    const mine = s.myCards.length ? s.myCards.map((c) => card(c, 'lg')).join('') : '';
    const la = s.legal;
    let right = '';
    if (la) {
      const callLabel = la.check ? 'Check' : la.call >= me.stack ? `Call all-in ${fmt(la.call)}` : `Call ${fmt(la.call)}`;
      let raise = '';
      if (la.minRaiseTo != null) {
        const key = `${s.handNo}-${s.hand.street}-${s.hand.currentBet}`;
        if (ui.raiseFor !== key || ui.raise == null) { ui.raise = la.minRaiseTo; ui.raiseFor = key; }
        ui.raise = Math.min(la.maxRaiseTo, Math.max(la.minRaiseTo, ui.raise));
        const verb = s.hand.currentBet === 0 ? 'Bet' : 'Raise to';
        raise = `
          <div class="raise-row">
            <button class="btn btn-sm step-btn" data-step="-1" aria-label="Lower raise">−</button>
            <input type="range" id="raise-range" min="${la.minRaiseTo}" max="${la.maxRaiseTo}" step="1" value="${ui.raise}" aria-label="Raise amount">
            <button class="btn btn-sm step-btn" data-step="1" aria-label="Higher raise">+</button>
            <input type="number" id="raise-num" min="${la.minRaiseTo}" max="${la.maxRaiseTo}" step="1" inputmode="numeric" value="${ui.raise}" aria-label="Raise amount">
          </div>
          <div class="quick">
            <button class="btn btn-sm" data-q="min">Min</button>
            <button class="btn btn-sm" data-q="half">½ Pot</button>
            <button class="btn btn-sm" data-q="pot">Pot</button>
            <button class="btn btn-sm" data-q="max">All-in</button>
          </div>`;
        right = `<button class="btn btn-primary" id="a-raise">${ui.raise >= la.maxRaiseTo ? 'All-in ' + fmt(la.maxRaiseTo) : `${verb} ${fmt(ui.raise)}`}</button>`;
      }
      return `
        <div class="dock"><div class="dock-inner">
          ${myHandBlock(s)}
          <div class="actions">
            <div class="main">
              <button class="btn btn-danger" id="a-fold">Fold</button>
              <button class="btn" id="a-call">${callLabel}</button>
              ${right}
            </div>
            ${raise}
          </div>
        </div></div>`;
    }
    let info = '';
    let extra = '';
    const mySeat = s.seats.find((x) => x && x.id === me.id);
    if (s.status === 'ended') info = 'Game over.';
    else if (me.stack === 0 && !s.myCards.length) {
      info = me.rebuyPending
        ? 'Rebuy requested — waiting for host approval.'
        : `You're out of chips. <button class="btn btn-primary btn-sm" id="rebuy-btn">Request rebuy (${fmt(s.buyIn)})</button>`;
    } else if (me.sittingOut && !(s.hand && mySeat && mySeat.inHand && !mySeat.folded)) {
      info = `You're sitting out. <button class="btn btn-primary btn-sm" id="back-btn">I'm back</button>`;
    } else if (s.hand && s.myCards.length) {
      const actor = s.seats.find((x) => x && x.id === s.hand.toActId);
      if (mySeat && mySeat.folded) info = 'You folded.';
      else if (mySeat && mySeat.allIn) info = "You're all-in. 🤞";
      else {
        info = actor ? `Waiting for <b>${esc(actor.name)}</b>…` : '';
        extra = preActions(s);
      }
    } else if (s.hand) info = "You'll be dealt in next hand.";
    else info = `Your stack: <b>${fmt(me.stack)}</b>`;
    if (s.canShow) info += ` <button class="btn btn-silver btn-sm" id="show-btn">Show cards</button>`;
    const sit = s.status !== 'ended' && me.stack > 0 && !me.sittingOut
      ? '<button class="btn btn-ghost btn-sm sit-btn" id="sit-btn" title="Skip hands until you come back">Sit out</button>' : '';
    if (me.sittingOut && s.hand && mySeat && mySeat.inHand && !mySeat.folded) info += ' <span class="pill">Sitting out after this hand</span>';
    return `<div class="dock"><div class="dock-inner">${myHandBlock(s)}<div class="info">${info}${extra}</div>${sit}</div></div>`;
  }

  function preActions(s) {
    const myBet = (s.seats.find((x) => x && x.id === s.you.id) || {}).bet || 0;
    const toCall = Math.max(0, s.hand.currentBet - myBet);
    const opt = (k, label) => `<button type="button" class="pre ${ui.pre === k ? 'on' : ''}" data-pre="${k}"><span class="box"></span>${label}</button>`;
    return `<div class="pre-row">
      ${opt('checkfold', toCall ? 'Check/Fold' : 'Check/Fold')}
      ${toCall ? '' : opt('check', 'Check')}
      ${opt('callany', toCall ? `Call ${fmt(Math.min(toCall, s.you.stack))}+` : 'Call any')}
    </div>`;
  }

  function blindsUpHtml(s) {
    const n = s.nextBlinds;
    if (!n || s.status === 'ended') return '';
    const next = `${fmt(n.sb)}/${fmt(n.bb)}`;
    if (s.status === 'waiting') return ` · ↑ every ${s.blindMinutes} min`;
    if (n.at == null) return ` · ↑ ${next} (paused)`;
    return ` · <span class="blinds-up">↑ ${next} in <b data-until="${n.at}">–</b></span>`;
  }

  function myHandBlock(s) {
    const mine = s.myCards.map((c) => card(c, 'lg')).join('');
    const label = s.myHand ? `<div class="hand-label">${esc(s.myHand)}</div>` : '';
    const emotes = (s.emotes || []).map((e) => `<button type="button" data-emote="${esc(e)}" class="${/^[\p{L}]/u.test(e) ? 'txt' : ''}">${esc(e)}</button>`).join('');
    return `
      <div class="emote-wrap">
        <button type="button" class="btn emote-btn" id="emote-btn" aria-label="Emotes" title="Shout at the table">😎</button>
        ${ui.emoteOpen ? `<div class="emote-pop">${emotes}</div>` : ''}
      </div>
      ${mine || label ? `<div class="myhand"><div class="mycards">${mine}</div>${label}</div>` : ''}`;
  }

  function bubbleHtml(id) {
    const b = ui.bubbles[id];
    if (!b) return '';
    const emoji = !/^[\p{L}]/u.test(b.emote);
    const cls = ['bubble', emoji && 'emoji', b.fresh && 'fresh'].filter(Boolean).join(' ');
    b.fresh = false;
    return `<div class="${cls}">${esc(b.emote)}</div>`;
  }

  function renderHostMenu(s) {
    const players = s.seats.filter(Boolean);
    const timerBtn = (v, l) => `<button data-timer="${v}" class="${s.timerSec === v ? 'on' : ''}">${l}</button>`;
    const reqs = (s.rebuyRequests || []).map((r) => `
      <div class="line"><span class="grow">${esc(r.name)} wants ${fmt(s.buyIn)}</span>
        <button class="btn btn-sm btn-primary" data-approve="${esc(r.id)}">Approve</button>
        <button class="btn btn-sm" data-deny="${esc(r.id)}">Deny</button></div>`).join('') || '<div class="line"><span class="grow" style="color:var(--muted)">No requests</span></div>';
    const plist = players.map((p) => `
      <div class="line"><span class="grow">${esc(p.name)}${p.isHost ? ' (host)' : ''} · ${fmt(p.stack)}</span>
        ${p.isHost ? '' : `<button class="btn btn-sm" data-makehost="${esc(p.id)}">Make host</button><button class="btn btn-sm btn-danger" data-kick="${esc(p.id)}">Kick</button>`}
      </div>`).join('');
    let flow = '';
    if (s.status === 'waiting') flow = '<button class="btn btn-primary" id="h-start">Start game</button>';
    else if (s.status === 'running') flow = '<button class="btn" id="h-pause">Pause</button>';
    else if (s.status === 'paused') flow = '<button class="btn btn-primary" id="h-resume">Resume</button>';
    return `
      <div class="overlay" id="host-overlay">
        <div class="drawer" id="host-panel">
          <div class="line" style="border:none"><h2 class="grow">Host menu</h2><button class="btn btn-sm btn-ghost" id="h-close">Close</button></div>
          <h3>Game</h3>
          <div class="row">${flow}${s.status !== 'ended' ? '<button class="btn btn-danger" id="h-end">End game</button>' : ''}</div>
          <h3>Rebuy requests</h3>${reqs}
          <h3>Room name</h3>
          <div class="row"><input type="text" id="h-name" maxlength="40" value="${esc(s.name)}"><button class="btn" id="h-rename" style="flex:0 0 auto">Save</button></div>
          <h3>Access</h3>
          <div class="line"><span class="grow">${s.locked ? '🔒 Locked — new players cannot join' : 'Open — anyone with the code can join'}</span>
            <button class="btn btn-sm" id="h-lock">${s.locked ? 'Unlock' : 'Lock'}</button></div>
          <h3>Turn timer</h3>
          <div class="seg">${timerBtn(30, '30s')}${timerBtn(60, '60s')}${timerBtn(0, 'Off')}</div>
          <h3>Rising blinds</h3>
          <div class="seg">${[0, 10, 15, 20, 30].map((m) => `<button data-blindmin="${m}" class="${s.blindMinutes === m ? 'on' : ''}">${m ? m + 'm' : 'Off'}</button>`).join('')}</div>
          <h3>Players (${players.length}/9)</h3>${plist}
        </div>
      </div>`;
  }

  function renderSummary(s) {
    const rows = [...(s.summary || [])].sort((a, b) => b.net - a.net).map((r) => `
      <tr><td>${esc(r.name)}${r.left ? ' <small style="color:var(--muted)">(left)</small>' : ''}</td>
      <td>${fmt(r.buyIn)}</td><td>${fmt(r.chips)}</td>
      <td class="${r.net > 0 ? 'pos' : r.net < 0 ? 'neg' : ''}">${r.net > 0 ? '+' : ''}${fmt(r.net)}</td></tr>`).join('');
    return `
      <div class="modal-wrap"><div class="modal">
        <h2>🏁 Final results — ${esc(s.name)}</h2>
        <table class="summary"><thead><tr><th>Player</th><th>Bought in</th><th>Chips</th><th>Net</th></tr></thead><tbody>${rows}</tbody></table>
        <button class="btn btn-primary" id="summary-done" style="width:100%">Back to home</button>
      </div></div>`;
  }

  function bindTable(s) {
    const on = (id, fn) => { const el = document.getElementById(id); if (el) el.addEventListener('click', fn); };
    on('copy-link', async () => {
      const link = `${location.origin}${location.pathname}?code=${s.code}`;
      try { await navigator.clipboard.writeText(link); toast('Invite link copied'); } catch { toast(`Code: ${s.code}`); }
    });
    on('leave-btn', async () => {
      if (s.status !== 'ended' && !confirm('Leave this table? Your chips go with you, but chips already in the pot stay there.')) return;
      await call('leave');
      leftRoom();
    });
    on('start-btn', () => host('start'));
    on('chat-btn', () => setChatOpen(!ui.chatOpen));
    on('mute-btn', () => { ui.muted = !ui.muted; store.set('poker_muted', ui.muted ? '1' : '0'); if (!ui.muted) sfx('chip'); renderTable(); });
    on('sit-btn', async () => { const r = await call('sitOut', { sittingOut: true }); if (!r.ok) toast(r.error); });
    on('back-btn', async () => { const r = await call('sitOut', { sittingOut: false }); if (!r.ok) toast(r.error); });
    on('show-btn', async () => { const r = await call('show'); if (!r.ok) toast(r.error); });
    $app.querySelectorAll('[data-pre]').forEach((b) => b.addEventListener('click', () => {
      ui.pre = ui.pre === b.dataset.pre ? null : b.dataset.pre;
      renderTable();
    }));
    $app.querySelectorAll('[data-blindmin]').forEach((b) => b.addEventListener('click', () => host('setBlindTimer', Number(b.dataset.blindmin))));
    on('emote-btn', () => { ui.emoteOpen = !ui.emoteOpen; renderTable(); });
    $app.querySelectorAll('[data-emote]').forEach((b) => b.addEventListener('click', async () => {
      ui.emoteOpen = false;
      renderTable();
      const r = await call('emote', { emote: b.dataset.emote });
      if (!r.ok) toast(r.error === 'slow down' ? 'Easy there — one shout at a time' : r.error);
    }));
    on('host-btn', () => { ui.hostOpen = true; renderTable(); });
    on('rebuy-btn', async () => { const r = await call('rebuy'); if (!r.ok) toast(r.error); });
    on('summary-done', async () => { await call('leave'); leftRoom(); });
    on('end-no', () => { ui.confirmEnd = false; renderTable(); });
    on('end-yes', () => { ui.confirmEnd = false; ui.hostOpen = false; host('end'); });

    // actions
    const act = async (action) => {
      const r = await call('act', { action });
      if (!r.ok) toast(r.error);
    };
    on('a-fold', () => act({ type: 'fold' }));
    on('a-call', () => act(s.legal.check ? { type: 'check' } : { type: 'call' }));
    on('a-raise', () => act({ type: 'raise', amount: ui.raise }));
    const $range = document.getElementById('raise-range');
    const $num = document.getElementById('raise-num');
    const $rb = document.getElementById('a-raise');
    const setRaise = (v) => {
      const la = s.legal;
      v = Math.round(Number(v));
      if (!Number.isFinite(v)) return;
      ui.raise = Math.min(la.maxRaiseTo, Math.max(la.minRaiseTo, v));
      if ($range) $range.value = ui.raise;
      if ($num && document.activeElement !== $num) $num.value = ui.raise;
      const verb = s.hand.currentBet === 0 ? 'Bet' : 'Raise to';
      if ($rb) $rb.textContent = ui.raise >= la.maxRaiseTo ? `All-in ${fmt(la.maxRaiseTo)}` : `${verb} ${fmt(ui.raise)}`;
    };
    if ($range) $range.addEventListener('input', () => setRaise($range.value));
    if ($num) {
      $num.addEventListener('input', () => setRaise($num.value));
      $num.addEventListener('blur', () => { $num.value = ui.raise; });
      $num.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        setRaise($num.value);
        act({ type: 'raise', amount: ui.raise });
      });
    }
    $app.querySelectorAll('[data-step]').forEach((b) => b.addEventListener('click', () => {
      setRaise(ui.raise + Number(b.dataset.step) * s.bb);
      if ($num) $num.value = ui.raise;
    }));
    $app.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
      const la = s.legal;
      const potAfterCall = s.hand.pot + la.call;
      const q = b.dataset.q;
      const v = q === 'min' ? la.minRaiseTo : q === 'max' ? la.maxRaiseTo : s.hand.currentBet + Math.round(potAfterCall * (q === 'half' ? 0.5 : 1));
      setRaise(v);
      if ($num) $num.value = ui.raise;
    }));

    // host menu
    on('h-close', () => { ui.hostOpen = false; renderTable(); });
    const ov = document.getElementById('host-overlay');
    if (ov) ov.addEventListener('click', (e) => { if (e.target === ov) { ui.hostOpen = false; renderTable(); } });
    on('h-start', () => host('start'));
    on('h-pause', () => host('pause'));
    on('h-resume', () => host('resume'));
    on('h-end', () => { ui.confirmEnd = true; renderTable(); });
    on('h-rename', async () => { const r = await host('rename', document.getElementById('h-name').value); if (r.ok) toast('Room renamed'); });
    on('h-lock', () => host('setLock', !s.locked));
    $app.querySelectorAll('[data-timer]').forEach((b) => b.addEventListener('click', () => host('setTurnTimer', Number(b.dataset.timer))));
    $app.querySelectorAll('[data-approve]').forEach((b) => b.addEventListener('click', () => host('approveRebuy', b.dataset.approve)));
    $app.querySelectorAll('[data-deny]').forEach((b) => b.addEventListener('click', () => host('denyRebuy', b.dataset.deny)));
    $app.querySelectorAll('[data-makehost]').forEach((b) => b.addEventListener('click', () => {
      const p = s.seats.find((x) => x && x.id === b.dataset.makehost);
      if (p && confirm(`Make ${p.name} the host? You'll lose host controls.`)) { ui.hostOpen = false; host('transferHost', p.id); }
    }));
    $app.querySelectorAll('[data-kick]').forEach((b) => b.addEventListener('click', () => {
      const p = s.seats.find((x) => x && x.id === b.dataset.kick);
      if (p && confirm(`Kick ${p.name}? They won't be able to rejoin.`)) host('kick', p.id);
    }));
  }

  // ---------- sounds (synthesised, no files) ----------
  let actx = null;
  function audio() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      actx = new AC();
    }
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    return actx;
  }
  // browsers only allow audio after the user interacts with the page
  ['pointerdown', 'keydown'].forEach((ev) => window.addEventListener(ev, () => audio(), { once: true, passive: true }));

  function tone(ctx, { freq = 440, type = 'sine', at = 0, dur = 0.12, vol = 0.2, slide = 0 }) {
    const t = ctx.currentTime + at;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  function noise(ctx, { at = 0, dur = 0.08, vol = 0.25, freq = 3000, q = 1 }) {
    const t = ctx.currentTime + at;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(ctx.destination);
    src.start(t);
  }
  function sfx(name) {
    if (ui.muted) return;
    const ctx = audio();
    if (!ctx || ctx.state !== 'running') return;
    switch (name) {
      case 'deal': [0, 0.09].forEach((at) => noise(ctx, { at, dur: 0.07, vol: 0.35, freq: 2500, q: 0.8 })); break;
      case 'card': noise(ctx, { dur: 0.08, vol: 0.3, freq: 2200, q: 0.8 }); break;
      case 'chip': [0, 0.05, 0.1].forEach((at, i) => tone(ctx, { freq: 2400 + i * 300, type: 'triangle', at, dur: 0.05, vol: 0.08 })); break;
      case 'check': [0, 0.12].forEach((at) => tone(ctx, { freq: 140, type: 'sine', at, dur: 0.08, vol: 0.35, slide: -60 })); break;
      case 'fold': noise(ctx, { dur: 0.18, vol: 0.18, freq: 900, q: 0.5 }); break;
      case 'turn': [0, 0.13].forEach((at, i) => tone(ctx, { freq: i ? 1175 : 880, type: 'sine', at, dur: 0.22, vol: 0.18 })); break;
      case 'win': [523, 659, 784, 1047].forEach((f, i) => tone(ctx, { freq: f, type: 'triangle', at: i * 0.09, dur: 0.3, vol: 0.14 })); break;
      case 'pop': tone(ctx, { freq: 600, type: 'sine', dur: 0.1, vol: 0.12, slide: 500 }); break;
      case 'tick': tone(ctx, { freq: 1500, type: 'sine', dur: 0.05, vol: 0.06 }); break;
      default:
    }
  }

  // work out what just happened from two consecutive table states
  function playSounds(prev, s) {
    if (!prev || !s.you) return;
    const h = s.hand;
    const ph = prev.hand;
    const me = s.you.id;
    if (h && (!ph || s.handNo !== prev.handNo)) { if (s.myCards.length) sfx('deal'); return; }
    if (!h && ph && s.lastResult) {
      sfx(s.lastResult.winners.some((w) => w.id === me) ? 'win' : 'card');
      return;
    }
    if (!h || !ph) return;
    if (h.board.length > ph.board.length) sfx('card');
    else if (h.pot > ph.pot) sfx('chip');
    else {
      const newlyFolded = s.seats.some((x, i) => x && x.folded && prev.seats[i] && prev.seats[i].id === x.id && !prev.seats[i].folded);
      if (newlyFolded) sfx('fold');
      else if (h.toActId !== ph.toActId) sfx('check');
    }
    if (s.legal && !prev.legal) setTimeout(() => sfx('turn'), 150);
  }

  // ---------- chat panel (lives outside #app so typing survives re-renders) ----------
  const $chat = document.createElement('aside');
  $chat.id = 'chat';
  $chat.setAttribute('aria-label', 'Table chat');
  $chat.innerHTML = `
    <div class="chat-head"><h3>Table talk</h3><button class="btn btn-sm btn-ghost" id="chat-close" type="button">Close</button></div>
    <div class="chat-list" id="chat-list"></div>
    <div class="reacts">
      <button type="button" data-say="Nice hand 👏">Nice hand 👏</button>
      <button type="button" data-say="GG">GG</button>
      <button type="button" data-say="Let's go! 🔥">Let's go! 🔥</button>
      <button type="button" data-say="Brb">Brb</button>
    </div>
    <form class="chat-form" id="chat-form" autocomplete="off">
      <input type="text" id="chat-input" maxlength="200" placeholder="Say something…" aria-label="Message">
      <button class="btn btn-primary" type="submit">Send</button>
    </form>`;
  document.body.appendChild($chat);
  const $list = $chat.querySelector('#chat-list');
  const $input = $chat.querySelector('#chat-input');
  const wide = () => window.matchMedia('(min-width: 1100px)').matches;

  function setChatOpen(open) {
    ui.chatOpen = open;
    $chat.classList.toggle('open', open);
    document.body.classList.toggle('chat-docked', open && wide());
    if (open) {
      ui.unread = 0;
      $list.scrollTop = $list.scrollHeight;
    }
    if (ui.state) renderTable();
  }

  function renderChat() {
    const nearBottom = $list.scrollHeight - $list.scrollTop - $list.clientHeight < 60;
    const me = ui.state && ui.state.you ? ui.state.you.id : null;
    const time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    $list.innerHTML = ui.messages.length
      ? ui.messages.map((m) => (m.kind === 'system'
        ? `<div class="msg sys">${esc(m.text)}</div>`
        : `<div class="msg ${m.from === me ? 'mine' : ''}"><span class="who">${esc(m.name)}</span>${esc(m.text)}<span class="time">${time(m.at)}</span></div>`)).join('')
      : '<div class="chat-empty">No messages yet. Say hi 👋</div>';
    if (nearBottom || ui.chatOpen) $list.scrollTop = $list.scrollHeight;
  }

  async function sendChat(text) {
    if (!text.trim()) return;
    const r = await call('chat', { text });
    if (!r.ok) toast(r.error === 'slow down' ? 'Easy there — one message at a time' : r.error);
    return r.ok;
  }
  $chat.querySelector('#chat-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $input.value;
    if (await sendChat(text)) $input.value = '';
  });
  $chat.querySelectorAll('[data-say]').forEach((b) => b.addEventListener('click', () => sendChat(b.dataset.say)));
  $chat.querySelector('#chat-close').addEventListener('click', () => setChatOpen(false));
  renderChat();

  // close the emote picker when clicking elsewhere
  document.addEventListener('click', (e) => {
    if (ui.emoteOpen && !e.target.closest('.emote-wrap')) { ui.emoteOpen = false; if (ui.state) renderTable(); }
  });

  // countdown bars
  function tick() {
    const now = Date.now() + ui.clockOffset;
    document.querySelectorAll('[data-until]').forEach((el) => {
      const left = Math.max(0, Number(el.dataset.until) - now);
      const m = Math.floor(left / 60000);
      const sec = Math.floor((left % 60000) / 1000);
      el.textContent = left ? `${m}:${String(sec).padStart(2, '0')}` : 'next hand';
    });
    document.querySelectorAll('[data-deadline]').forEach((el) => {
      const dl = Number(el.dataset.deadline);
      const total = (ui.state && ui.state.timerSec ? ui.state.timerSec : 30) * 1000;
      const left = Math.max(0, dl - now);
      el.style.width = `${Math.min(100, (left / total) * 100)}%`;
      el.classList.toggle('low', left < 8000);
    });
  }
  setInterval(tick, 250);

  // ---------- socket wiring ----------
  socket.on('state', (s) => {
    ui.clockOffset = s.now - Date.now();
    const prev = ui.state;
    ui.state = s;
    if (!s.you && s.status !== 'ended') return leftRoom('You are no longer at this table');
    if (s.you && !s.you.isHost) ui.hostOpen = false;
    // don't clobber the room-name field while the host is typing in it
    const active = document.activeElement;
    if (active && active.id === 'h-name' && prev && ui.hostOpen) {
      const val = active.value;
      renderTable();
      const el = document.getElementById('h-name');
      if (el) { el.value = val; el.focus(); }
      return;
    }
    if (active && active.id === 'raise-num' && prev && s.legal && prev.legal) {
      const val = active.value;
      renderTable();
      const el = document.getElementById('raise-num');
      if (el) { el.value = val; el.focus(); }
      return;
    }
    playSounds(prev, s);
    if (runPreAction(s)) return; // action sent; the next state update will redraw
    renderTable();
    if (s.legal && (!prev || !prev.legal)) {
      try { navigator.vibrate && navigator.vibrate(60); } catch { /* ignore */ }
    }
  });

  // pre-selected actions: clear on new hand/street; plain "Check" also clears when someone bets
  function runPreAction(s) {
    const h = s.hand;
    const streetKey = h ? `${s.handNo}-${h.street}` : null;
    if (!h || (ui.preKey && ui.preKey.split('|')[0] !== streetKey)) ui.pre = null;
    if (ui.pre === 'check' && ui.preKey && Number(ui.preKey.split('|')[1]) !== h.currentBet) ui.pre = null;
    ui.preKey = h ? `${streetKey}|${h.currentBet}` : null;
    const la = s.legal;
    if (!la || !ui.pre) return false;
    const pre = ui.pre;
    ui.pre = null;
    let action = null;
    if (pre === 'checkfold') action = la.check ? { type: 'check' } : { type: 'fold' };
    else if (pre === 'check' && la.check) action = { type: 'check' };
    else if (pre === 'callany') action = la.check ? { type: 'check' } : { type: 'call' };
    if (!action) return false;
    call('act', { action }).then((r) => { if (!r.ok) { toast(r.error); renderTable(); } });
    return true;
  }
  socket.on('kicked', () => leftRoom('The host removed you from the table'));
  socket.on('chatHistory', (list) => {
    ui.messages = list.slice();
    ui.unread = 0;
    renderChat();
    if (ui.state) renderTable();
  });
  socket.on('chat', (m) => {
    ui.messages.push(m);
    if (ui.messages.length > 100) ui.messages.shift();
    if (m.kind === 'player' && !(ui.state && ui.state.you && m.from === ui.state.you.id)) sfx('tick');
    if (!ui.chatOpen && m.kind === 'player' && !(ui.state && ui.state.you && m.from === ui.state.you.id)) {
      ui.unread++;
      if (ui.state) renderTable();
    }
    renderChat();
  });
  socket.on('emote', (e) => {
    sfx('pop');
    const b = { emote: e.emote, fresh: true };
    ui.bubbles[e.id] = b;
    if (ui.state) renderTable();
    setTimeout(() => {
      if (ui.bubbles[e.id] === b) {
        delete ui.bubbles[e.id];
        if (ui.state) renderTable();
      }
    }, 3200);
  });

  socket.on('connect', async () => {
    const code = store.get('poker_room');
    if (code) {
      const r = await call('join', { token: token(), name: store.get('poker_name') || 'Player', code });
      if (!r.ok) {
        store.del('poker_room');
        if (!ui.state) renderHome(new URLSearchParams(location.search).get('code') || '', r.error === 'not found' ? '' : joinError(r.error));
        else leftRoom(joinError(r.error === 'not found' ? 'That table no longer exists' : r.error));
      }
    }
  });
  socket.on('disconnect', () => { if (ui.state) toast('Connection lost — reconnecting…'); });

  window.addEventListener('resize', () => {
    document.body.classList.toggle('chat-docked', ui.chatOpen && wide());
    if (ui.state) renderTable();
  });

  // initial screen
  const params = new URLSearchParams(location.search);
  const urlCode = (params.get('code') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  if (store.get('poker_room') && (!urlCode || urlCode === store.get('poker_room'))) {
    $app.innerHTML = '<div class="home"><div class="brand"><div class="suits">♠ ♥ ♦ ♣</div><h1>Private <em>Poker</em></h1><p>Reconnecting to your table…</p></div></div>';
  } else {
    if (urlCode) store.del('poker_room');
    renderHome(urlCode);
  }
})();

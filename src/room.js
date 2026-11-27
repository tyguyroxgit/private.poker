const { EventEmitter } = require('node:events');
const { randomBytes } = require('node:crypto');
const { Hand } = require('./hand');
const { describeHand, prettyDescr } = require('./describe');

const MAX_SEATS = 9;
const NEXT_HAND_MS = 4000;
const HOST_GRACE_MS = 2 * 60 * 1000;
const DISCONNECTED_ACT_SEC = 30;
const TIMER_OPTIONS = [0, 30, 60];
const BLIND_OPTIONS = [0, 10, 15, 20, 30];
const BLIND_STEPS = [1, 1.5, 2, 3, 4, 6, 8, 10, 15, 20, 30, 40, 60, 80, 100];
const AUTO_SITOUT_TIMEOUTS = 2;
const SUIT_SYM = { s: '♠', h: '♥', d: '♦', c: '♣' };
const cardText = (c) => (c[0] === 'T' ? '10' : c[0]) + SUIT_SYM[c[1]];
const CHAT_MAX = 100;
const CHAT_LEN = 200;
const CHAT_GAP_MS = 700;
const EMOTE_GAP_MS = 1500;
const EMOTES = ['👍', '😂', '🔥', '😎', '😬', '😤', '🤯', '🙏', '💰', '🃏', 'Nice hand!', 'GG', 'Ship it!', 'All in!', 'Bluff?', 'Unlucky', 'Hurry up', 'Wow'];
const fmt = (n) => Number(n).toLocaleString('en-US');

const clean = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

class Room extends EventEmitter {
  constructor({ code, name, hostToken, hostName, buyIn, sb, bb, timerSec = 30, blindMinutes = 0, now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
    super();
    this.code = code;
    this.name = clean(name, 40) || 'Poker Night';
    this.buyIn = buyIn;
    this.sb = sb;
    this.bb = bb;
    this.baseSb = sb;
    this.baseBb = bb;
    this.blindLevel = 1;
    this.blindMinutes = BLIND_OPTIONS.includes(blindMinutes) ? blindMinutes : 0;
    this.levelEndsAt = null; // while running
    this.levelRemaining = null; // while paused
    this.showable = null; // winner-by-fold who may still show their cards
    this.timerSec = TIMER_OPTIONS.includes(timerSec) ? timerSec : 30;
    this.now = now;
    this.schedule = schedule;
    this.cancel = cancel;
    this.locked = false;
    this.status = 'waiting'; // waiting | running | paused | ended
    this.seats = new Array(MAX_SEATS).fill(null);
    this.departed = []; // players who left or were kicked (kept for the summary)
    this.kicked = new Set();
    this.rebuyRequests = new Set();
    this.hand = null;
    this.handSeats = null; // seat indexes dealt into current hand
    this.preHandStacks = null;
    this.lastResult = null;
    this.handNo = 0;
    this.buttonSeat = -1;
    this.deadline = null;
    this.timers = {};
    this.chatLog = [];
    this.chatSeq = 0;
    this.hostToken = hostToken;
    const r = this.join(hostToken, hostName);
    if (!r.ok) throw new Error(r.error);
  }

  get players() {
    return this.seats.filter(Boolean);
  }

  _byToken(token) {
    return this.players.find((p) => p.token === token);
  }

  _byId(id) {
    return this.players.find((p) => p.id === id);
  }

  _changed() {
    this.emit('update');
  }

  _timer(key, fn, ms) {
    this._clear(key);
    this.timers[key] = this.schedule(() => {
      delete this.timers[key];
      fn();
    }, ms);
  }

  _clear(key) {
    if (this.timers[key] != null) this.cancel(this.timers[key]);
    delete this.timers[key];
  }

  _requireHost(token) {
    if (token !== this.hostToken || !this._byToken(token)) throw new Error('not host');
    if (this.status === 'ended') throw new Error('game over');
  }

  connectedCount() {
    return this.players.filter((p) => p.connected).length;
  }

  // ---------- players ----------

  join(token, name) {
    if (this.kicked.has(token)) return { ok: false, error: 'kicked' };
    const existing = this._byToken(token);
    if (existing) {
      this.setConnected(token, true);
      return { ok: true, id: existing.id };
    }
    if (this.status === 'ended') return { ok: false, error: 'ended' };
    if (this.locked) return { ok: false, error: 'locked' };
    const seat = this.seats.indexOf(null);
    if (seat < 0) return { ok: false, error: 'full' };
    const nm = clean(name, 20);
    if (!nm) return { ok: false, error: 'name required' };
    // someone who left earlier comes back with the chips (and buy-in history) they left with
    const di = this.departed.findIndex((d) => d.token === token);
    let p;
    if (di >= 0) {
      p = this.departed.splice(di, 1)[0];
      Object.assign(p, { name: nm, connected: true, seat });
      this._system(`${nm} is back at the table`);
    } else {
      p = { id: randomBytes(4).toString('hex'), token, name: nm, stack: this.buyIn, totalBuyIn: this.buyIn, connected: true, seat };
      this._system(`${nm} joined the table`);
    }
    this.seats[seat] = p;
    this._changed();
    this._maybeStartHand();
    return { ok: true, id: p.id };
  }

  setConnected(token, connected) {
    const p = this._byToken(token);
    if (!p || p.connected === connected) return;
    p.connected = connected;
    if (token === this.hostToken) {
      if (connected) this._clear('host');
      else this._timer('host', () => this._handOffHost(), HOST_GRACE_MS);
    }
    // only matters with the timer off (disconnected players get 30s); otherwise keep the running clock
    if (this.hand && this._actorPlayer() === p && !this.timerSec) this._scheduleActionTimer();
    this._changed();
  }

  // start the host grace period if the current host is offline
  _watchHost() {
    const host = this._byToken(this.hostToken);
    if (host && !host.connected) {
      if (this.timers.host == null) this._timer('host', () => this._handOffHost(), HOST_GRACE_MS);
    } else this._clear('host');
  }

  _handOffHost() {
    const host = this._byToken(this.hostToken);
    if (host && host.connected) return;
    const start = host ? host.seat : 0;
    for (let k = 1; k <= MAX_SEATS; k++) {
      const p = this.seats[(start + k) % MAX_SEATS];
      if (p && p.connected && p.token !== this.hostToken) {
        this.hostToken = p.token;
        this._system(`${p.name} is now the host`);
        this._changed();
        return;
      }
    }
    // nobody online to take over yet: check again later
    this._timer('host', () => this._handOffHost(), HOST_GRACE_MS);
  }

  leave(token) {
    const p = this._byToken(token);
    if (!p) return;
    this._system(`${p.name} left the table`);
    this._remove(p);
  }

  _remove(p) {
    if (p.token === this.hostToken) {
      const next = this.players.find((o) => o !== p && o.connected) || this.players.find((o) => o !== p);
      if (next) {
        this.hostToken = next.token;
        this._clear('host');
        this._watchHost();
      }
    }
    this.rebuyRequests.delete(p.id);
    if (this.hand && this._inHand(p)) {
      this._syncStacks();
      this.hand.forceFold(p.id);
      // their committed chips stay in the pot; they leave with what's behind
    }
    const hp = this.hand && this.hand.players.find((x) => x.id === p.id);
    if (hp) p.stack = hp.stack;
    this.seats[p.seat] = null;
    this.departed.push(p);
    this._afterHandChange();
  }

  requestRebuy(token) {
    const p = this._byToken(token);
    if (!p) throw new Error('not seated');
    if (this.status === 'ended') throw new Error('game over');
    if (this._inHand(p)) throw new Error('wait for the hand to finish');
    if (this._stackOf(p) > 0) throw new Error('you still have chips');
    this.rebuyRequests.add(p.id);
    this._changed();
  }

  act(token, action) {
    const p = this._byToken(token);
    if (!p || !this.hand) throw new Error('no hand in progress');
    if (this.status === 'paused') throw new Error('game is paused');
    this.hand.act(p.id, action);
    p.timeouts = 0;
    this._afterHandChange();
  }

  // ---------- host controls ----------

  rename(token, name) {
    this._requireHost(token);
    const nm = clean(name, 40);
    if (!nm) throw new Error('name required');
    this.name = nm;
    this._changed();
  }

  kick(token, targetId) {
    this._requireHost(token);
    const p = this._byId(targetId);
    if (!p) throw new Error('no such player');
    if (p.token === token) throw new Error('cannot kick yourself');
    this.kicked.add(p.token);
    this._system(`${p.name} was removed by the host`);
    this._remove(p);
    this.emit('kicked', p.token);
  }

  start(token) {
    this._requireHost(token);
    if (this.status !== 'waiting') throw new Error('already started');
    if (this._funded().length < 2) throw new Error('need at least 2 players with chips');
    this.status = 'running';
    if (this.blindMinutes) this.levelEndsAt = this.now() + this.blindMinutes * 60000;
    this._system(`Game on! Blinds ${fmt(this.sb)}/${fmt(this.bb)}. Good luck.`);
    this._changed();
    this._maybeStartHand();
  }

  pause(token) {
    this._requireHost(token);
    if (this.status !== 'running') throw new Error('not running');
    this.status = 'paused';
    if (this.levelEndsAt != null) {
      this.levelRemaining = Math.max(0, this.levelEndsAt - this.now());
      this.levelEndsAt = null;
    }
    this._system('The host paused the game');
    this._clear('action');
    this._clear('next');
    this.deadline = null;
    this._changed();
  }

  resume(token) {
    this._requireHost(token);
    if (this.status !== 'paused') throw new Error('not paused');
    this.status = 'running';
    if (this.levelRemaining != null) {
      this.levelEndsAt = this.now() + this.levelRemaining;
      this.levelRemaining = null;
    }
    this._system('The game is back on');
    if (this.hand) this._scheduleActionTimer();
    this._changed();
    this._maybeStartHand();
  }

  end(token) {
    this._requireHost(token);
    if (this.hand) {
      // cancel the hand in progress: everyone gets back what they started it with
      for (const p of this.players) if (this.preHandStacks.has(p.id)) p.stack = this.preHandStacks.get(p.id);
      for (const p of this.departed) if (this.preHandStacks.has(p.id) && this.hand.players.some((x) => x.id === p.id)) p.stack = this.preHandStacks.get(p.id);
      this.hand = null;
    }
    for (const k of Object.keys(this.timers)) this._clear(k);
    this.deadline = null;
    this.status = 'ended';
    this._system('The host ended the game. Thanks for playing!');
    this._changed();
  }

  setLock(token, locked) {
    this._requireHost(token);
    this.locked = !!locked;
    this._changed();
  }

  transferHost(token, targetId) {
    this._requireHost(token);
    const p = this._byId(targetId);
    if (!p) throw new Error('no such player');
    this.hostToken = p.token;
    this._system(`${p.name} is now the host`);
    this._clear('host');
    this._watchHost();
    this._changed();
  }

  setTurnTimer(token, sec) {
    this._requireHost(token);
    if (!TIMER_OPTIONS.includes(sec)) throw new Error('invalid timer');
    this.timerSec = sec;
    if (this.hand) this._scheduleActionTimer();
    this._changed();
  }

  setBlindTimer(token, minutes) {
    this._requireHost(token);
    if (!BLIND_OPTIONS.includes(minutes)) throw new Error('invalid blind timer');
    this.blindMinutes = minutes;
    this.levelEndsAt = null;
    this.levelRemaining = null;
    if (minutes) {
      if (this.status === 'running') this.levelEndsAt = this.now() + minutes * 60000;
      else if (this.status === 'paused') this.levelRemaining = minutes * 60000;
    }
    this._system(minutes ? `Blinds now go up every ${minutes} minutes` : 'Rising blinds turned off');
    this._changed();
  }

  setSitOut(token, sittingOut) {
    const p = this._byToken(token);
    if (!p) throw new Error('not seated');
    if (this.status === 'ended') throw new Error('game over');
    sittingOut = !!sittingOut;
    if (!!p.sittingOut === sittingOut) return;
    p.sittingOut = sittingOut;
    if (!sittingOut) p.timeouts = 0;
    this._system(sittingOut ? `${p.name} is sitting out` : `${p.name} is back`);
    this._changed();
    if (!sittingOut) this._maybeStartHand();
  }

  showCards(token) {
    const p = this._byToken(token);
    if (!p) throw new Error('not seated');
    if (!this.showable) throw new Error('nothing to show');
    if (this.showable.id !== p.id) throw new Error('only the winner can show');
    const { cards, board } = this.showable;
    this.showable = null;
    this.lastResult.shown.push({ id: p.id, name: p.name, cards, descr: describeHand(cards, board) });
    this._system(`${p.name} shows ${cards.map(cardText).join(' ')}`);
    this._changed();
  }

  _applyBlindLevel() {
    if (this.levelEndsAt == null) return;
    const before = this.blindLevel;
    while (this.now() >= this.levelEndsAt && this.blindLevel < BLIND_STEPS.length) {
      this.blindLevel++;
      this.levelEndsAt += this.blindMinutes * 60000;
    }
    if (this.blindLevel >= BLIND_STEPS.length) this.levelEndsAt = null;
    if (this.blindLevel !== before) {
      [this.sb, this.bb] = this._blindsAt(this.blindLevel);
      this._system(`Blinds are up: ${fmt(this.sb)}/${fmt(this.bb)}`);
    }
  }

  _blindsAt(level) {
    const m = BLIND_STEPS[Math.min(level, BLIND_STEPS.length) - 1];
    return [Math.max(1, Math.round(this.baseSb * m)), Math.max(1, Math.round(this.baseBb * m))];
  }

  approveRebuy(token, targetId) {
    this._requireHost(token);
    const p = this._byId(targetId);
    if (!p || !this.rebuyRequests.has(targetId)) throw new Error('no rebuy request');
    if (this._inHand(p)) throw new Error('wait for the hand to finish');
    this.rebuyRequests.delete(targetId);
    if (p.stack > 0) throw new Error('player still has chips');
    p.stack += this.buyIn;
    p.totalBuyIn += this.buyIn;
    this._system(`${p.name} rebought for ${fmt(this.buyIn)}`);
    this._changed();
    this._maybeStartHand();
  }

  denyRebuy(token, targetId) {
    this._requireHost(token);
    this.rebuyRequests.delete(targetId);
    this._changed();
  }

  // ---------- hand lifecycle ----------

  _funded() {
    return this.players.filter((p) => p.stack > 0 && !p.sittingOut);
  }

  _inHand(p) {
    return !!(this.hand && this.hand.players.some((x) => x.id === p.id));
  }

  _stackOf(p) {
    const hp = this.hand && this.hand.players.find((x) => x.id === p.id);
    return hp ? hp.stack : p.stack;
  }

  _actorPlayer() {
    return this.hand ? this._byId(this.hand.toActId) : null;
  }

  _syncStacks() {
    if (!this.hand) return;
    for (const hp of this.hand.players) {
      const p = this._byId(hp.id);
      if (p) p.stack = hp.stack;
    }
  }

  _maybeStartHand() {
    if (this.status !== 'running' || this.hand || this.timers.next != null) return;
    const funded = this._funded();
    if (funded.length < 2) return;
    this._applyBlindLevel();
    this.showable = null;
    // move button to next funded seat clockwise
    let btn = -1;
    for (let k = 1; k <= MAX_SEATS; k++) {
      const s = (this.buttonSeat + k + MAX_SEATS) % MAX_SEATS;
      if (this.seats[s] && funded.includes(this.seats[s])) { btn = s; break; }
    }
    this.buttonSeat = btn;
    const order = funded.sort((a, b) => a.seat - b.seat);
    this.preHandStacks = new Map(order.map((p) => [p.id, p.stack]));
    this.hand = new Hand({
      players: order.map((p) => ({ id: p.id, stack: p.stack })),
      buttonIndex: order.findIndex((p) => p.seat === btn),
      sb: this.sb,
      bb: this.bb,
    });
    this.handNo++;
    this.lastResult = null;
    this._afterHandChange();
  }

  _afterHandChange() {
    if (this.hand && this.hand.street === 'done') {
      this._syncStacks();
      for (const p of this.departed) {
        const hp = this.hand.players.find((x) => x.id === p.id);
        if (hp && this.preHandStacks.has(p.id)) p.stack = hp.stack;
      }
      const nameOf = (id) => (this._byId(id) || this.departed.find((d) => d.id === id) || {}).name || '?';
      const r = this.hand.result;
      this.lastResult = {
        board: [...this.hand.board],
        winners: r.winners.map((w) => ({ ...w, name: nameOf(w.id) })),
        shown: r.shown.map((s) => ({ ...s, descr: prettyDescr(s.descr), name: nameOf(s.id) })),
      };
      if (!r.shown.length && r.winners.length === 1) {
        const wp = this.hand.players.find((x) => x.id === r.winners[0].id);
        if (wp && this._byId(wp.id)) this.showable = { id: wp.id, cards: [...wp.cards], board: [...this.hand.board] };
      }
      for (const w of this.lastResult.winners) {
        const shown = this.lastResult.shown.find((x) => x.id === w.id);
        this._system(`${w.name} wins ${fmt(w.amount)}${shown ? ` with ${shown.descr}` : ''}`);
      }
      this.hand = null;
      this._clear('action');
      this.deadline = null;
      if (this.status === 'running') this._timer('next', () => this._maybeStartHand(), NEXT_HAND_MS);
    } else if (this.hand) {
      this._scheduleActionTimer();
    }
    this._changed();
  }

  _scheduleActionTimer() {
    this._clear('action');
    this.deadline = null;
    if (!this.hand || this.status !== 'running') return;
    const p = this._actorPlayer();
    if (!p) return;
    const sec = this.timerSec || (p.connected ? 0 : DISCONNECTED_ACT_SEC);
    if (!sec) return;
    this.deadline = this.now() + sec * 1000;
    const id = p.id;
    this._timer('action', () => this._timeout(id), sec * 1000);
  }

  _timeout(id) {
    if (!this.hand || this.hand.toActId !== id) return;
    const la = this.hand.legalActions(id);
    this.hand.act(id, la.check ? { type: 'check' } : { type: 'fold' });
    const p = this._byId(id);
    if (p) {
      p.timeouts = (p.timeouts || 0) + 1;
      if (p.timeouts >= AUTO_SITOUT_TIMEOUTS && !p.sittingOut) {
        p.sittingOut = true;
        this._system(`${p.name} is sitting out (missed ${AUTO_SITOUT_TIMEOUTS} turns)`);
      }
    }
    this._afterHandChange();
  }

  // ---------- chat ----------

  chat(token, text) {
    const p = this._byToken(token);
    if (!p) throw new Error('not seated');
    const t = clean(text, CHAT_LEN);
    if (!t) throw new Error('empty message');
    if (p.lastChat != null && this.now() - p.lastChat < CHAT_GAP_MS) throw new Error('slow down');
    p.lastChat = this.now();
    this._post({ kind: 'player', from: p.id, name: p.name, text: t });
  }

  emote(token, emote) {
    const p = this._byToken(token);
    if (!p) throw new Error('not seated');
    if (!EMOTES.includes(emote)) throw new Error('unknown emote');
    if (p.lastEmote != null && this.now() - p.lastEmote < EMOTE_GAP_MS) throw new Error('slow down');
    p.lastEmote = this.now();
    this.emit('emote', { id: p.id, emote });
  }

  _system(text) {
    this._post({ kind: 'system', from: null, name: null, text });
  }

  _post(m) {
    const msg = { id: ++this.chatSeq, at: this.now(), ...m };
    this.chatLog.push(msg);
    if (this.chatLog.length > CHAT_MAX) this.chatLog.splice(0, this.chatLog.length - CHAT_MAX);
    this.emit('chat', msg);
  }

  // ---------- views ----------

  viewFor(token) {
    const me = this._byToken(token);
    const isHost = !!me && token === this.hostToken;
    const host = this._byToken(this.hostToken);
    const h = this.hand;
    const hp = (id) => h && h.players.find((x) => x.id === id);
    const seats = this.seats.map((p) => {
      if (!p) return null;
      const x = hp(p.id);
      return {
        id: p.id,
        name: p.name,
        stack: x ? x.stack : p.stack,
        bet: x ? x.bet : 0,
        connected: p.connected,
        folded: x ? x.folded : false,
        allIn: x ? x.allIn : false,
        inHand: !!x,
        hasCards: !!x && !x.folded,
        isHost: p.token === this.hostToken,
        isDealer: p.seat === this.buttonSeat,
        isTurn: !!h && h.toActId === p.id,
        rebuyPending: this.rebuyRequests.has(p.id),
        sittingOut: !!p.sittingOut,
      };
    });
    const mine = me && hp(me.id);
    const view = {
      code: this.code,
      name: this.name,
      buyIn: this.buyIn,
      sb: this.sb,
      bb: this.bb,
      timerSec: this.timerSec,
      locked: this.locked,
      status: this.status,
      handNo: this.handNo,
      hostId: host ? host.id : null,
      you: me ? { id: me.id, isHost, stack: this._stackOf(me), rebuyPending: this.rebuyRequests.has(me.id), sittingOut: !!me.sittingOut } : null,
      canShow: !!(me && this.showable && this.showable.id === me.id),
      blindLevel: this.blindLevel,
      blindMinutes: this.blindMinutes,
      nextBlinds: this.blindMinutes && this.blindLevel < BLIND_STEPS.length
        ? { sb: this._blindsAt(this.blindLevel + 1)[0], bb: this._blindsAt(this.blindLevel + 1)[1], at: this.levelEndsAt, remaining: this.levelRemaining }
        : null,
      seats,
      hand: h ? { street: h.street, board: [...h.board], pot: h.pot, toActId: h.toActId, deadline: this.deadline, currentBet: h.currentBet } : null,
      myCards: mine ? [...mine.cards] : [],
      myHand: mine ? describeHand(mine.cards, h.board) : null,
      legal: me && h && this.status === 'running' ? h.legalActions(me.id) : null,
      lastResult: this.lastResult,
      emotes: EMOTES,
      now: this.now(),
    };
    if (isHost) view.rebuyRequests = [...this.rebuyRequests].map((id) => ({ id, name: (this._byId(id) || {}).name }));
    if (this.status === 'ended') {
      view.summary = [...this.players, ...this.departed].map((p) => ({ id: p.id, name: p.name, buyIn: p.totalBuyIn, chips: p.stack, net: p.stack - p.totalBuyIn, left: !this.seats.includes(p) }));
    }
    return view;
  }
}

module.exports = { Room, MAX_SEATS, TIMER_OPTIONS, EMOTES, BLIND_OPTIONS };

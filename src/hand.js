const { Hand: Solver } = require('pokersolver');
const { createDeck, shuffle } = require('./deck');
const { buildPots, awardPots } = require('./pots');

const STREETS = ['preflop', 'flop', 'turn', 'river'];

class Hand {
  constructor({ players, buttonIndex, sb, bb, deck }) {
    this.sb = sb;
    this.bb = bb;
    this.deck = deck ? [...deck] : shuffle(createDeck());
    this.board = [];
    this.result = null;
    this.players = players.map((pl, i) => ({
      id: pl.id,
      stack: pl.stack,
      bet: 0,
      totalIn: 0,
      folded: false,
      allIn: false,
      acted: false,
      cards: [this.deck[2 * i], this.deck[2 * i + 1]],
    }));
    this.deck = this.deck.slice(2 * players.length);
    const n = this.players.length;
    this.buttonIndex = buttonIndex;
    const sbIdx = n === 2 ? buttonIndex : (buttonIndex + 1) % n;
    const bbIdx = (sbIdx + 1) % n;
    this.street = 'preflop';
    this.currentBet = 0;
    this.lastRaise = bb;
    this._put(this.players[sbIdx], sb);
    this._put(this.players[bbIdx], bb);
    this.currentBet = bb; // a short-stacked BB still sets the price at the full big blind
    this.toActIndex = bbIdx;
    this._advance();
  }

  get toActId() {
    return this.street === 'done' || this.toActIndex == null ? null : this.players[this.toActIndex].id;
  }

  get pot() {
    return this.players.reduce((s, p) => s + p.totalIn, 0);
  }

  // seat order starting left of the button
  _orderFromButton() {
    const n = this.players.length;
    const out = [];
    for (let k = 1; k <= n; k++) out.push(this.players[(this.buttonIndex + k) % n].id);
    return out;
  }

  _put(p, amount) {
    const amt = Math.min(amount, p.stack);
    p.stack -= amt;
    p.bet += amt;
    p.totalIn += amt;
    if (p.stack === 0) p.allIn = true;
  }

  _canAct(p) {
    return !p.folded && !p.allIn;
  }

  legalActions(id) {
    if (id == null || id !== this.toActId) return null;
    const p = this.players[this.toActIndex];
    const toCall = Math.max(0, this.currentBet - p.bet);
    const others = this.players.filter((o) => o !== p && this._canAct(o));
    const canRaise = !p.acted && p.stack > toCall && others.length > 0;
    let minRaiseTo = null;
    let maxRaiseTo = null;
    if (canRaise) {
      maxRaiseTo = p.bet + p.stack;
      minRaiseTo = Math.min(this.currentBet + this.lastRaise, maxRaiseTo);
    }
    return { fold: true, check: toCall === 0, call: Math.min(toCall, p.stack), minRaiseTo, maxRaiseTo };
  }

  act(id, action) {
    const la = this.legalActions(id);
    if (!la) throw new Error('not your turn');
    const p = this.players[this.toActIndex];
    switch (action && action.type) {
      case 'fold':
        p.folded = true;
        break;
      case 'check':
        if (!la.check) throw new Error('cannot check');
        break;
      case 'call':
        if (la.call === 0) throw new Error('nothing to call');
        this._put(p, la.call);
        break;
      case 'raise': {
        const to = Math.floor(Number(action.amount));
        if (la.minRaiseTo == null) throw new Error('cannot raise');
        if (!(to >= la.minRaiseTo && to <= la.maxRaiseTo)) throw new Error('invalid raise amount');
        const size = to - this.currentBet;
        this._put(p, to - p.bet);
        if (size >= this.lastRaise) {
          this.lastRaise = size;
          for (const o of this.players) if (o !== p) o.acted = false;
        }
        this.currentBet = Math.max(this.currentBet, to);
        break;
      }
      default:
        throw new Error('unknown action');
    }
    p.acted = true;
    this._advance();
  }

  // remove a player from the hand regardless of turn (kick/leave)
  forceFold(id) {
    const idx = this.players.findIndex((p) => p.id === id);
    if (idx < 0 || this.street === 'done') return;
    const p = this.players[idx];
    if (p.folded) return;
    p.folded = true;
    p.acted = true;
    if (idx === this.toActIndex) this._advance();
    else if (this.players.filter((x) => !x.folded).length === 1) this._finishFold();
  }

  _roundComplete() {
    const actors = this.players.filter((p) => this._canAct(p));
    if (actors.length === 0) return true;
    // lone player with chips who has matched the bet: nobody left to bet against
    if (actors.length === 1 && actors[0].bet >= this.currentBet) return true;
    return actors.every((p) => p.acted && p.bet === this.currentBet);
  }

  _advance() {
    if (this.players.filter((p) => !p.folded).length === 1) return this._finishFold();
    while (this._roundComplete()) {
      if (this.street === 'river') return this._showdown();
      this._nextStreet();
    }
    // next player clockwise who still needs to act
    const n = this.players.length;
    for (let k = 1; k <= n; k++) {
      const i = (this.toActIndex + k) % n;
      const p = this.players[i];
      if (this._canAct(p) && (!p.acted || p.bet < this.currentBet)) {
        this.toActIndex = i;
        return;
      }
    }
  }

  _nextStreet() {
    for (const p of this.players) {
      p.bet = 0;
      p.acted = false;
    }
    this.currentBet = 0;
    this.lastRaise = this.bb;
    const next = STREETS[STREETS.indexOf(this.street) + 1];
    const count = next === 'flop' ? 3 : 1;
    this.board.push(...this.deck.splice(0, count));
    this.street = next;
    this.toActIndex = this.buttonIndex; // _advance searches from left of this
  }

  _finishFold() {
    const winner = this.players.find((p) => !p.folded);
    const amount = this.pot;
    winner.stack += amount;
    this.result = { payouts: new Map([[winner.id, amount]]), shown: [], winners: [{ id: winner.id, amount }] };
    this.street = 'done';
    this.toActIndex = null;
  }

  _showdown() {
    while (this.board.length < 5) this.board.push(this.deck.shift());
    const live = this.players.filter((p) => !p.folded);
    const solved = new Map(live.map((p) => [p.id, Solver.solve([...p.cards, ...this.board])]));
    const pots = buildPots(this.players.map((p) => ({ id: p.id, amount: p.totalIn, folded: p.folded })));
    const winnersOf = (ids) => {
      if (ids.length === 1) return ids;
      const hands = ids.map((id) => solved.get(id));
      const best = Solver.winners(hands);
      return ids.filter((id) => best.includes(solved.get(id)));
    };
    const payouts = awardPots(pots, winnersOf, this._orderFromButton());
    for (const [id, amt] of payouts) this.players.find((p) => p.id === id).stack += amt;
    this.result = {
      payouts,
      shown: live.map((p) => ({ id: p.id, cards: p.cards, descr: solved.get(p.id).descr })),
      winners: [...payouts].map(([id, amount]) => ({ id, amount })),
    };
    this.street = 'done';
    this.toActIndex = null;
  }
}

module.exports = { Hand };

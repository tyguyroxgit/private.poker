# Private Poker Room Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A website where a host creates a private No-Limit Hold'em room with a chosen buy-in, and friends join by access code with play chips.

**Architecture:** One Node.js process. A pure game engine (no I/O) handles a single hand; a `Room` wraps it with seating, host controls, timers and rebuys; a Socket.IO server maps events to `Room` methods and sends each player a redacted view. Static vanilla-JS client served from `public/`.

**Tech Stack:** Node.js ≥ 20, Express 4, Socket.IO 4, pokersolver, `node:test` for tests.

**Spec:** `docs/2026-11-27-private-poker-design.md`

## Global Constraints
- Play money only; no payments anywhere.
- Max 9 seats, min 2 players to start a hand.
- Access code: 6 chars from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`.
- Buy-in presets: 1000@5/10, 2000@10/20, 5000@25/50, 10000@50/100, plus custom.
- Turn timer options: off / 30s (default) / 60s. Timeout → check if legal, else fold.
- Host disconnected > 2 min → host passes to next seated connected player.
- Room with no connected players for 30 min → deleted.
- Shuffle: Fisher–Yates with `crypto.randomInt`.
- Server never sends another player's hole cards or the deck, except hands revealed at showdown.

## Review Focus
- Player disconnects while it's their turn → auto-acted at timer expiry (or immediately if timer is off and they're disconnected 30s), game continues. Test in Task 3.
- Kicked/leaving player mid-hand is the current actor → hand advances to next player, not stuck. Test in Task 3.
- Short all-in (less than a full raise) → does not reopen raising to players who already acted. Test in Task 2.
- Three-way all-in with different stacks → correct main + side pots, odd chip rule. Test in Task 1.
- Hand ends with only one player having chips left / only one player remains seated → no new hand dealt, game waits. Test in Task 3.

---

### Task 1: Scaffold, deck, pots

**Files:**
- Create: `package.json` (scripts: `start: node src/server.js`, `test: node --test test/`), `.gitignore`
- Create: `src/deck.js`, `src/pots.js`
- Test: `test/deck.test.js`, `test/pots.test.js`

**Interfaces:**
- Produces: `createDeck(): string[]` (52 pokersolver-format cards like `"As"`, `"Td"`), `shuffle(cards: string[]): string[]` (new array).
- Produces: `buildPots(contribs: {id, amount, folded}[]): {amount, eligible: id[]}[]` — main pot first; folded players' chips count but they're never eligible.
- Produces: `awardPots(pots, ranked: (eligibleIds) => id[] /*winners*/, seatOrderFromButton: id[]): Map<id, number>` — splits ties, odd chip to the first winner in `seatOrderFromButton` (order starting left of button).

- [ ] Step 1: Tests: deck has 52 unique cards; shuffle preserves the set. `buildPots([{A,100},{B,300},{C,300}])` → `[{300,[A,B,C]},{400,[B,C]}]`. Folded D with 50 → chips in main pot, D not eligible. `awardPots` with 2-way tie on a 301 pot → first-left-of-button gets 151.
- [ ] Step 2: `npm test` → FAIL (modules missing).
- [ ] Step 3: Implement; pots built by sorting distinct all-in levels of non-folded players.
- [ ] Step 4: `npm test` → PASS.
- [ ] Step 5: Commit `feat: deck and side pot logic`.

### Task 2: Hand engine

**Files:**
- Create: `src/hand.js`
- Test: `test/hand.test.js`

**Interfaces:**
- Consumes: Task 1 exports; `pokersolver` `Hand.solve` / `Hand.winners`.
- Produces: `class Hand`
  - `constructor({ players: {id, stack}[] /* in seat order */, buttonIndex, sb, bb, deck? })` — posts blinds (heads-up: button = SB), deals 2 cards each.
  - `legalActions(id): { fold, check, call: number /*0 if n/a*/, minRaiseTo, maxRaiseTo } | null` (null if not their turn).
  - `act(id, { type: 'fold'|'check'|'call'|'raise', amount? /*raise-to total*/ }): void` — throws `Error` on illegal action.
  - Fields: `street` (`'preflop'|'flop'|'turn'|'river'|'showdown'|'done'`), `board: string[]`, `toActId`, `players` (`{id, stack, bet, totalIn, folded, allIn, cards}`), `result` (when done: `{ payouts: Map, shown: {id, cards, descr}[] }`).
  - Auto-runs remaining board when ≤1 player can still act.

- [ ] Step 1: Tests (fixed `deck` for determinism):
  - 3-handed: SB/BB posted left of button; preflop first to act is left of BB; postflop first is left of button.
  - Heads-up: button posts SB and acts first preflop, BB acts first on flop.
  - All fold to BB → BB wins blinds, `shown` empty.
  - Min raise: BB 10, A raises to 30, B's `minRaiseTo` is 50.
  - Short all-in: A bets 100, B all-in for 120 total, A (already acted) gets `call` only, `minRaiseTo` null / no raise allowed.
  - Check down to showdown awards pot to best hand via pokersolver; tie splits.
  - Illegal: act out of turn throws; check facing a bet throws.
- [ ] Step 2: `npm test` → FAIL.
- [ ] Step 3: Implement. Track `lastFullRaise` and per-player `actedSinceFullRaise` to enforce reopen rule.
- [ ] Step 4: `npm test` → PASS.
- [ ] Step 5: Commit `feat: hold'em hand engine`.

### Task 3: Room (seating, host controls, timers)

**Files:**
- Create: `src/room.js`, `src/codes.js`
- Test: `test/room.test.js`

**Interfaces:**
- Consumes: `Hand` from Task 2.
- Produces: `generateCode(existing: Set<string>): string`.
- Produces: `class Room` (`constructor({ code, name, hostToken, hostName, buyIn, sb, bb, timerSec = 30, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout })`, emits `'update'` via `EventEmitter`):
  - `join(token, name): {ok, error?}` — errors: `'locked'`, `'full'`, `'kicked'`. Existing token → reconnect.
  - `setConnected(token, bool)`.
  - Host-only (first arg `token`, throw `Error('not host')` otherwise): `rename(t, name)`, `kick(t, targetId)`, `start(t)`, `pause(t)`, `resume(t)`, `end(t)`, `setLock(t, bool)`, `transferHost(t, targetId)`, `setTimer(t, 0|30|60)`, `approveRebuy(t, targetId)`, `denyRebuy(t, targetId)`.
  - Player: `act(token, action)`, `requestRebuy(token)`, `leave(token)`.
  - `viewFor(token): object` — room info, seats (name, stack, bet, connected, folded, isHost, isDealer, hasCards), board, pot, toActId, deadline, own cards + `legalActions`, rebuy requests (host only), last result with shown hands, summary (buyIns, chips, net) when ended.
  - Next hand starts 4s after one finishes, if running, not paused, and ≥2 players with chips. Busted players sit out. Players with stack 0 can `requestRebuy`; approval adds `buyIn` and to their `totalBuyIn`.
  - Timer expiry → check if legal else fold. Host disconnected 2 min → transfer to next connected seated player.
- [ ] Step 1: Tests using fake `setTimer` / `now`: join/locked/full(10th)/kicked rejection; reconnect same token keeps seat; non-host calling `kick` throws; kick current actor mid-hand → hand continues with next actor; timer expiry folds a facing-bet player; rebuy flow updates net; end summary net sums to 0; only one funded player → no new hand; host disconnect 2 min → host moves.
- [ ] Step 2: `npm test` → FAIL.
- [ ] Step 3: Implement. Leaving/kicked mid-hand = fold in hand then remove seat after hand.
- [ ] Step 4: `npm test` → PASS.
- [ ] Step 5: Commit `feat: room with host controls and timers`.

### Task 4: Server + socket protocol

**Files:**
- Create: `src/server.js`, `src/rooms.js`
- Test: `test/e2e.test.js` (uses `socket.io-client` devDependency)

**Interfaces:**
- Consumes: `Room`, `generateCode`.
- Produces: `createServer(): { httpServer, io, rooms }` exported; `server.js` listens on `process.env.PORT || 3000` when run directly.
- Socket events (client → server, all with ack callback `{ok, error?, ...}`): `create {token, name, roomName, buyIn, sb, bb}` → `{ok, code}`; `join {token, name, code}`; `act {action}`; `host {cmd, args}` (cmd = Room host method name, whitelisted); `rebuy`; `leave`.
- Server → client: `state` (from `room.viewFor(token)`), sent to each socket on every room `'update'`. Kicked socket gets `kicked`.
- RoomManager deletes rooms 30 min after last connected player leaves.
- [ ] Step 1: E2E test: start server on port 0, 3 clients; host creates, two join by code; host starts; assert each client's `state` contains only its own `cards` (others' `hasCards` true, no `cards`); play a hand of folds; stacks change correctly. Wrong code → `{ok:false, error:'not found'}`.
- [ ] Step 2: `npm test` → FAIL.
- [ ] Step 3: Implement.
- [ ] Step 4: `npm test` → PASS.
- [ ] Step 5: Commit `feat: socket server`.

### Task 5: Client UI

**Files:**
- Create: `public/index.html`, `public/style.css`, `public/app.js`

**Interfaces:** Consumes Task 4 socket protocol; token in `localStorage` key `poker_token` (wrapped in try/catch, fallback in-memory).

- Screens: Home (Create room: room name, nickname, buy-in preset/custom, blinds; Join: code + nickname) → Table (oval green felt, up to 9 seats around it, board + pot center, own cards bottom, action bar Fold/Check/Call/Raise with slider + quick ½ pot / pot / all-in, countdown ring on actor, showdown hands revealed with hand description) → Host menu (rename, lock, timer, start/pause/end, kick/transfer per seat, rebuy requests) → End summary table.
- Code shown with copy button; `?code=XXXXXX` URL pre-fills join.
- Responsive down to 360px wide.
- [ ] Step 1: Implement.
- [ ] Step 2: Verify with Playwright: 3 browser contexts create/join/start, play a hand, screenshot desktop and phone widths; no console errors.
- [ ] Step 3: Commit `feat: web client`.

### Task 6: README + deploy

**Files:** Create `README.md`, `render.yaml`.
- Run locally, run tests, deploy to Render step by step (free tier sleeps note).
- [ ] Step 1: Write; `npm ci && npm test` passes from clean.
- [ ] Step 2: Commit `docs: readme and render config`.

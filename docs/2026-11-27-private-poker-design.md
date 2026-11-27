# Private Poker Room — Design

## Intent
A website where a group of friends can play Texas Hold'em together at a private table. One person creates a room and shares an access code; friends join with the code. Chips are play money only — no real money ever touches the site. Success = a Friday-night game runs smoothly from first hand to final chip count without anyone being able to cheat or the game breaking.

## Goals
- Create a private room, get a short access code, friends join with code + nickname (no accounts).
- Classic No-Limit Texas Hold'em: small/big blinds, betting preflop, flop, turn, river, showdown.
- Host chooses buy-in (and blinds) when creating the room.
- Host controls: name the room, kick players, start/pause/end game, approve rebuys, transfer host, lock room.
- Server is authoritative: each browser only ever receives its own hole cards.
- Works on phones and laptops.

## Non-goals
- Real money, payments, or tracking real debts.
- Accounts, passwords, friend lists, persistent stats across sessions.
- Other variants (Omaha, Stud), tournaments with blind levels, multi-table.
- Surviving a server restart (rooms live in memory).
- Chat/voice (friends will use their own call/group chat).

## Anti-goals (failure even if it "works")
- Any way for a player to see others' hole cards or the deck via the browser.
- Wrong pot math — especially side pots when someone is all-in.
- A game that stalls forever because one player disconnected.

## Approaches considered
1. **Dedicated Node.js game server + WebSockets** — server owns deck and rules; cheat-proof; game survives any tab closing. Cost: needs a deployed server. **Chosen** by user.
2. Hosted realtime DB (Firebase/Supabase) — simpler hosting, but hiding cards requires server functions anyway; easy to leak cards.
3. Peer-to-peer with host's browser as server — no hosting, but dies if host's laptop sleeps and host can see all cards.

## Decided
- **Stack:** Node.js + Express + Socket.IO server; plain HTML/CSS/JS client served by the same server (no build step). Hand ranking via the `pokersolver` npm library. *(builder's call, stated to user)*
- **Room creation:** host enters room name, nickname, buy-in, blinds. Presets offered (e.g. 1,000 @ 5/10, 2,000 @ 10/20, 5,000 @ 25/50, 10,000 @ 50/100) plus custom.
- **Access code:** 6 chars, uppercase letters/digits excluding ambiguous ones (0/O, 1/I/L).
- **Seats:** max 9, minimum 2 to start. Joiners mid-hand are seated and dealt in from the next hand.
- **Host controls:** rename room, kick (player folded if in a hand, removed, can't rejoin with that browser session), start/pause/end game, approve/deny rebuy requests (rebuy = original buy-in), transfer host, lock/unlock room (locked = code rejected for new players).
- **End game:** shows a summary per player: total bought in, current chips, net +/-.

## Game rules (builder must implement exactly)
- Dealer button rotates clockwise each hand among seated players with chips.
- Blinds: SB left of button, BB left of SB. Heads-up: button posts SB and acts first preflop, last postflop.
- Preflop action starts left of BB; postflop starts left of button.
- No-limit: min bet = BB; min raise = size of the previous bet/raise in that round; all-in for less than a full raise does not reopen betting to players who already acted.
- Side pots built correctly for multiple all-ins; each pot awarded to best hand among eligible players; ties split, odd chip to first winner left of button.
- If everyone but one folds, they win without showing.
- At showdown, all remaining players' hands are revealed.
- Players with 0 chips sit out until a rebuy is approved.

## Connection handling
- Each browser stores a random session token (localStorage); reconnecting with it restores the seat.
- **Turn timer:** 30 seconds per action (host can set off/30s/60s). On timeout: check if possible, else fold. Disconnected players are auto-acted the same way so the game never stalls.
- If the host is disconnected for over 2 minutes, host passes to the next seated player.
- Rooms with no connected players for 30 minutes are deleted.

## Security
- Server never sends other players' hole cards or deck contents until showdown.
- All actions validated server-side (turn order, amounts, host-only actions).
- Shuffle with Node's `crypto.randomInt` (Fisher–Yates).

## Testing
- Unit tests for the game engine: blinds/button rotation incl. heads-up, betting round progression, min-raise rules, side pots, split pots, timeouts.
- An end-to-end smoke test with multiple simulated socket clients playing hands.

## Deployment
- Single Node process; deploy to Render (free tier) or Railway. README with step-by-step deploy instructions. Note: free tiers may sleep when idle (first load takes ~30s).

## Left to the builder
- Visual design of the table (green felt, readable cards, clear "your turn" indicator), animations, sounds (optional, mutable).
- Exact layout on mobile.

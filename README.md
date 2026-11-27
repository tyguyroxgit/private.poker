# Private Poker

Private No-Limit Texas Hold'em tables for you and your friends. **Play chips only.** No real money is involved.

- The host creates a table, picks the buy-in and blinds, and gets a 6-character access code.
- Friends open the site, enter the code and a nickname, and they're seated. No accounts are needed.
- The host can rename the room, kick players, start/pause/end the game, approve rebuys, lock the table, change the turn timer, and hand host to someone else.
- The server deals and enforces the rules. Each browser only ever receives its own hole cards.
- When the game ends, everyone sees a summary: bought in, chips, and net +/-.

## Run it on your computer

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm start
```

Open http://localhost:3000. To try multiplayer alone, open a second browser window in private/incognito mode and join with the code.

Run the tests:

```bash
npm test
```

## Put it online (Render, free)

1. Push this folder to a GitHub repository.
2. Sign up at https://render.com and click **New → Blueprint**, then pick your repository. Render reads `render.yaml` and sets everything up.
   (Or choose **New → Web Service**, with build command `npm ci --omit=dev` and start command `npm start`.)
3. When it finishes, Render gives you a URL like `https://private-poker.onrender.com`. Share that with friends.

Notes:
- On Render's free plan the site **goes to sleep after ~15 minutes with no visitors**. The first visit after that takes about 30–60 seconds to wake up. Open the site a minute before game night.
- Tables live in the server's memory. If the server restarts (a new deploy, or waking from sleep), games in progress are lost. Don't redeploy mid-game.
- Any host that runs a long-lived Node process with WebSockets works too (Railway, Fly.io, a VPS). It uses the `PORT` environment variable.

## How it's built

| File | Job |
|---|---|
| `src/deck.js` | 52-card deck, crypto-secure Fisher–Yates shuffle |
| `src/pots.js` | Main/side pot construction and payouts (ties, odd chip) |
| `src/hand.js` | One hand of No-Limit Hold'em: blinds, betting rounds, min-raise and all-in rules, showdown |
| `src/room.js` | A table: seats, host controls, turn timer, rebuys, button rotation, per-player views |
| `src/rooms.js` | Creates rooms with unique codes, cleans up idle rooms after 30 min |
| `src/server.js` | Express + Socket.IO. Maps socket events to room methods |
| `public/` | The web page (plain HTML/CSS/JS) |

## Table rules

- The button moves clockwise each hand. Heads-up, the button posts the small blind and acts first before the flop.
- Minimum raise = the size of the previous bet or raise. An all-in for less than a full raise doesn't reopen betting for players who already acted.
- If a player runs out of time (30s by default), they check if they can and fold otherwise. A disconnected player is auto-acted after 30s even with the timer off, so the game never stalls.
- If the host is disconnected for 2 minutes, host passes to the next player.
- Busted players can request a rebuy (for the original buy-in), and the host approves it.
- Ending the game mid-hand cancels that hand and returns everyone's chips from before it.

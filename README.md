# داقش · Dagash

A real-time multiplayer browser card game for 2–5 friends, each playing on their own phone or computer.

- **No backend of your own.** The game is static files (HTML/JS/CSS). Players connect directly to each other with WebRTC through [PeerJS](https://peerjs.com). The free public PeerJS server is used only to make the first connection.
- **Arabic by default** (right-to-left), with an English toggle.
- **No accounts, no install.** One player creates a room and shares the link or the 6-character code.

---

## 1. Run it on your computer

### Install Node.js (once)

1. Go to <https://nodejs.org> and download the **LTS** version.
2. Run the installer and keep the default options.
3. Open a **new** terminal (on Windows: *PowerShell*) and check that it works:

   ```powershell
   node -v
   npm -v
   ```

   Both commands should print a version number.

### Install the project's packages (once)

In a terminal, go to the project folder and run:

```powershell
cd "$HOME\OneDrive\Desktop\dagash"
npm install
```

### Start the game

```powershell
npm run dev
```

The terminal shows an address such as `http://localhost:5173`. Open it in your browser.

> To play with friends on other devices you must **deploy** the game (section 3). `localhost` only works on your own computer.

### Test it alone

- **Debug mode:** on the home screen, tap **"Debug: play with 4 bots"** (or **"watch 5 bots"**). This is an offline table with simple bots.
- **Several players on one computer:** open the game in several browser tabs or windows. Create a room in one tab, then open the room link in the other tabs. Each tab is a separate player.

### Run the unit tests

```powershell
npm test
```

The tests are in `src/engine/rules.test.ts`. They cover card comparison, ties, raise limits, fold payouts, the all-in cap, banker rotation, elimination, game over and hidden cards.

---

## 2. Build the static files

```powershell
npm run build
```

The finished site is written to the `dist/` folder: `index.html` plus an `assets/` folder. Any static web host can serve these files. To check the build locally:

```powershell
npm run preview
```

---

## 3. Deploy for free

### Option A — Netlify (easiest, no Git needed)

1. Run `npm run build`.
2. Go to <https://app.netlify.com/drop> and sign up (free).
3. Drag the **`dist`** folder onto the page.
4. After a few seconds Netlify gives you a link such as `https://something.netlify.app`. Share it with your friends.

To update the site later, build again and drag the new `dist` folder onto your site's **Deploys** page.

### Option B — GitHub Pages

1. Create a free account at <https://github.com> and install Git from <https://git-scm.com>.
2. Create a new **public** repository on GitHub, for example `dagash`.
3. In the project folder, upload the code:

   ```powershell
   git init
   git add .
   git commit -m "Dagash game"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/dagash.git
   git push -u origin main
   ```

4. Build the game and publish it to a `gh-pages` branch:

   ```powershell
   npm run deploy
   ```

5. On GitHub, open your repository → **Settings** → **Pages**. Under **Branch**, choose `gh-pages` and `/ (root)`, then click **Save**.
6. After about a minute the game is live at `https://YOUR-USERNAME.github.io/dagash/`.

To update the site, run `npm run deploy` again.

> The build uses relative paths (`base: './'` in `vite.config.ts`), so it works from a sub-folder such as `/dagash/` without changes. Room links use `#CODE`, so no server redirect rules are needed.

### Option C — Vercel

Import the GitHub repository at <https://vercel.com/new>. Vercel detects Vite automatically: the build command is `npm run build` and the output folder is `dist`.

---

## 4. How to play (short version)

1. The **host** (session leader) starts as the **banker** with **15,000** chips; everyone else starts with **10,000**. After each round, the player with the **most chips** becomes the banker (marked **B**).
2. Everyone except the banker pays the **ante** (default 100).
3. The deck has only **20 cards: 10, J, Q, K, A**. Every round each player gets **4 random hidden cards**; the best card counts.
4. The banker goes round the table and **offers each player a price**. The player **approves** (the cards are shown at that price) or **counter-offers**; the banker presses **Dagash** or counters again — until one side accepts. Every duel ends with a winner. (The host can switch to "player offers first" or the classic "banker names the price, player accepts / raises / folds".)
5. At the start of a round the banker can instead **Dagash all**: one price for everybody. Each player only Accepts or Folds, then all cards are shown together.
6. **Showdown:** the best card wins. Order: A K Q J 10; equal ranks: ♠ > ♥ > ♦ > ♣.
   - In a normal duel the winner takes **only the agreed price** and the loser pays it.
   - If the banker **deals with every player of the round and beats them all** (one by one, or in a "Dagash all" everyone accepted), the banker's remaining chips are **doubled**.
   - In a **"Dagash all"**, a player who beats the banker **doubles all their chips**.
7. The first player with **1,000,000** chips at the end of a round wins. A player with 0 chips becomes a spectator.

The full rules, in Arabic and English, are on the **How to play** screen in the game.

---

## 5. Change the rules

All rules are in **one object**: `DEFAULT_CONFIG` in [`src/engine/config.ts`](src/engine/config.ts). The host can also change most of them in the lobby (**Rules & settings**).

| Setting | Default | Meaning |
| --- | --- | --- |
| `minPlayers` / `maxPlayers` | 2 / 5 | Players needed to start / seats at the table |
| `maxSpectators` | 3 | Extra people who can watch without a seat |
| `startingChips` | 10000 | Chips each player starts with |
| `hostStartingChips` | 15000 | Chips the host (session leader, first banker) starts with |
| `bankerSelection` | `'richest'` | `'richest'` = the player with the most chips is banker; `'rotate'` = clockwise |
| `targetWinPays` | `'doubleChips'` | In a "Dagash all", a player who beats the banker: `'doubleChips'` = all their chips ×2; `'bet'` = bet × `winMultiplier` |
| `sweepMultiplier` | 2 | Banker's chips × this after beating every player of the round (one by one or "Dagash all"; 1 = off) |
| `baseBet` | 100 | Ante, and the smallest dagash bet |
| `priceBy` | `'bankerOffer'` | `'bankerOffer'` = banker offers, then negotiate; `'player'` = player offers first; `'banker'` = classic Dagash / Pass with raises |
| `winTarget` | 1000000 | Chips needed to win (checked at the end of each round; 0 = off) |
| `winMultiplier` | 1 | A normal duel's winner receives the agreed price times this (1 = just the price); the loser pays it once |
| `minRank` | 10 | Lowest card in the deck (10 = 10 J Q K A, 20 cards; 2 = full 52-card deck) |
| `cardsPerPlayer` | 4 | 1–4 cards each round; the best card counts |
| `tieRule` | `'suit'` | `'suit'` = ♠>♥>♦>♣ decides equal ranks; `'push'` = equal ranks return the bet |
| `maxRaises` | 2 | Raises allowed per duel (both sides together) |
| `raiseMultiplier` | 2 | A raise must be at least the current bet times this (players choose the exact amount) |
| `useTimer` | `false` | Decision timer on/off. When off, players have no time limit; a disconnected player is still auto-played after `decisionSeconds` |
| `decisionSeconds` | 20 | Time for each decision |
| `bankerTimeoutAction` | `'pass'` | What happens when the banker runs out of time (`'pass'` / `'dagash'`) |
| `challengedTimeoutAction` | `'fold'` | Challenged player runs out of time (`'fold'` / `'accept'`) |
| `bankerResponseTimeoutAction` | `'fold'` | Banker runs out of time after a raise (`'fold'` / `'accept'`) |
| `anteMs`, `dealMs`, `showdownMs`, `roundEndMs` | 900, 1500, 3500, 9000 | Pauses between phases (milliseconds) |
| `autoNextRound` | `true` | Start the next round automatically after the summary |

**Sounds:** [`src/assets/home.m4a`](src/assets/home.m4a) loops as background music on the home page, and [`src/assets/intro.m4a`](src/assets/intro.m4a) plays once when a game starts. To use other recordings, replace these files (keep the same names). All other sounds, including the funny "wah-wah" when you lose a showdown, are generated in [`src/ui/sound.ts`](src/ui/sound.ts). The mute button stops all of them.

Network timings are in [`src/net/protocol.ts`](src/net/protocol.ts): ping every 3 s, a player is marked disconnected after 10 s, and guests give up after the host has been silent for 60 s. The STUN servers are configured there too.

---

## 6. How it works

```
src/
  engine/        Pure game logic, no network or UI
    types.ts     All data types (state, actions, views)
    config.ts    DEFAULT_CONFIG and validation of host edits
    cards.ts     Deck, Fisher–Yates shuffle (crypto.getRandomValues), card comparison
    rules.ts     State machine: LOBBY → ANTE → DEAL → DAGASH → RESPONSE → SHOWDOWN → ROUND_END → … → GAME_OVER
    bots.ts      Simple bots for debug mode
    rules.test.ts  Vitest unit tests
  net/
    protocol.ts  Typed messages (HELLO, JOIN_ACCEPTED, JOIN_REJECTED, STATE, ACTION, CHAT, REACTION, PING/PONG, KICKED, HOST_LEFT), version number, validation, rate limiter
    host.ts      The host: owns the real state, validates every action, sends each player a personal view, saves to localStorage
    guest.ts     A guest: sends actions, receives its view, reconnects automatically
    client.ts    The common interface the UI uses
  ui/            React screens (Home, Lobby, Table, Seat, cards, chat, sounds…)
  i18n/          ar.json and en.json, all UI text
```

- **Host-authoritative.** Only the host's browser runs the rules. Guests send actions such as `{ type: "DAGASH", targetId }`. The host checks them (right player, right phase, legal move, enough chips) and ignores invalid or duplicate actions.
- **Hidden cards.** Each player receives a personal view in which other players' cards are `null` until the showdown. The deck is never sent.
- **Room code.** The host's PeerJS ID is `dagash-` plus the 6-character code. The join link is `<site>/#CODE`.
- **Reconnect.** Each guest keeps a random player ID in the browser. After a refresh or a dropped connection, they get back the same seat, cards and chips. Their timer keeps running while they are away.
- **Host refresh.** The host saves the whole game to `localStorage` on every change. After a refresh it restores the game under the same room code, and the guests reconnect by themselves. If the host's tab was closed, opening the site again in that browser shows **"Resume hosting room …"**.

## 7. Troubleshooting

| Problem | What to try |
| --- | --- |
| "Could not reach the connection server" | Check your internet. The free PeerJS server is sometimes busy; press **Retry**. |
| Players can't connect to each other | Some strict networks (school, office, some mobile carriers) block WebRTC. Try another Wi‑Fi or mobile data. |
| "Room not found" | Check the code. The host must have the game open. |
| "Room is full" | The table has 5 seats. During a game, newcomers watch and play from the next round if a seat is free. |
| No sound | Tap anywhere first (browsers only play sound after you interact), and check the 🔊 button. |

## Playing across different networks (TURN relay)

If a friend gets **"Connection timed out"**, your two devices could not find a direct route
(common on mobile data or strict routers). Add a free TURN relay:

1. Sign up at https://www.metered.ca/ (free plan) → **TURN Server** → copy the credentials API URL.
2. Create a file `.env.local` in the project folder (see `.env.example`):
   `VITE_TURN_API_URL=https://YOUR-APP.metered.live/api/v1/turn/credentials?apiKey=YOUR_KEY`
3. Run `npm run deploy`.

# Court Piece Club

Real-time multiplayer Court Piece (Rang, Coat Pees) for four friends on four devices. React and Vite in the browser; Node, Express and Socket.IO on the server, which owns every rule and every card.

Modes: Single Sir, Double Sir and Hidden Trump. See [docs/RULES.md](docs/RULES.md) for exact rules, settings and assumptions.

Spectators can choose one player to follow and then see that player's cards, with the table turned to that player's side. The choice is locked while a round is played and can change between rounds (in a four-round match, before each round). The host can turn this off under *House rules* (*Spectators see cards*). Each player also decides for themselves who may follow their cards, in the lobby or the table's settings: **Anyone**, **Ask me first** (they get an Allow or Decline prompt for each spectator) or **No one**. Their choice is remembered on their device. Everyone can see the spectators above the table, with whose cards each one follows. When every player controls the music, spectators can add songs too, but only players pause or skip them.

Every player at the table has a small hand in a circle beside their avatar. Each player can click only their own hand, at any time: everyone sees it light up, sees that player's avatar get patted and hears a clap. The clap is `client/public/sounds/pat.*`; to use a different sound, run `node scripts/import-pat-sound.mjs path/to/sound.mp3` (after `npm install --no-save ffmpeg-static`).

## Run it locally

You need [Node.js](https://nodejs.org) 22.9 or newer.

```
npm install
npm run build
npm start
```

Open http://localhost:3000. Phones on the same Wi-Fi can use `http://YOUR-COMPUTER-IP:3000`.

While developing, `npm run dev` serves the site at http://localhost:5173 with live reload. `npm test` runs the automated tests.

To try several players on one computer, use different browsers or private windows. A second ordinary tab counts as the same player and offers to join as a new one.

## Put it on GitHub

1. Create an empty repository at https://github.com/new (no README or licence).
2. In this folder, run these, with your own address in the fourth:

```
git init -b main
git add .
git commit -m "Court Piece Club"
git remote add origin https://github.com/YOUR-NAME/court-piece-club.git
git push -u origin main
```

`package.json` must be at the top level of the repository.

## Deploy on Render

1. Sign in at https://dashboard.render.com with GitHub.
2. Choose **New > Blueprint** and pick the repository. Render reads `render.yaml`.
3. Choose **Apply** and wait for the build to finish.
4. Open the `https://….onrender.com` address shown. That is the link to share.

Render's free plan puts a quiet service to sleep, so the first visit afterwards can be slow. Sleeping ends any open rooms.

## Deploy on Railway

1. At https://railway.com choose **New Project > Deploy from GitHub repo**. It uses the `Dockerfile`.
2. Under **Variables**, add `TRUST_PROXY` = `true`.
3. Under **Settings > Networking**, choose **Generate Domain** and share that address.

Any Docker host works too: `docker build -t court-piece . && docker run -p 3000:3000 court-piece`.

## Configuration

All environment variables are optional and described in [.env.example](.env.example). Locally, copy it to `.env`. On a host, set them in the dashboard.

## Voice and video calls

Players and spectators can press **Start call** in the lobby or at the table, then switch their microphone and camera on or off. The arrow beside the microphone opens **Push to talk**: others then hear you only while you hold a key (V, or any key you choose) or the microphone button. A quick click on the microphone still mutes you. Up to four spectators can be in the call at once, because every person connects to every other; during a game they are shown next to the table. Tap a video to enlarge it. The host can turn calls off under *House rules*.

- Sound and video travel directly between players, encrypted, and are never sent through or stored on the game server. Connecting directly means players' devices learn each other's internet addresses.
- Browsers only allow calls on `https` addresses or `localhost`, so they do not work over a plain `http://YOUR-COMPUTER-IP` address.
- Some networks, often mobile data, block direct connections. A TURN relay fixes this (see below). Relayed calls pass through that provider, still encrypted.

<!-- CHANGED: the TURN instructions below are new. -->
### Setting up a TURN relay (recommended)

**Why:** the server only introduces players; sound then goes straight from one device to another. To find a route, each device asks a STUN server "what is my public address?" and the two devices try to reach each other there. Most home Wi-Fi routers allow this. Mobile data and some office or school networks (strict or "carrier-grade" NAT) do not. One strict network can still reach a relaxed one, but **two strict networks cannot reach each other**. That is why two players can each hear everyone else but not each other. A TURN server fixes it by relaying the sound between them when no direct route exists. Direct routes are still used whenever they work, so the relay only carries the calls that need it.

Pick **one** option and set the values in `.env` (locally) or in your host's dashboard (Render, Railway). Never put them in the code or commit them.

**Option A, Metered (fixed credentials).**
1. Create a free account at [metered.ca](https://www.metered.ca/stun-turn) and open the TURN server section of the dashboard.
2. Create a credential. The dashboard shows a list of URLs, a username and a password.
3. Set `TURN_URLS` to the `turn:` and `turns:` URLs, separated by commas (no spaces needed), `TURN_USERNAME` to the username, and `TURN_CREDENTIAL` to the password.

**Option B, Cloudflare (credentials renewed by the server).**
1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open **Realtime > TURN Server** and create a TURN key.
2. Copy the key's **ID** into `CLOUDFLARE_TURN_KEY_ID` and its **API token** into `CLOUDFLARE_TURN_API_TOKEN`.
3. That's all. The server asks Cloudflare for credentials that last 24 hours, renews them every 12 hours, and gives them to players as they join a call. The API token never leaves the server. If Cloudflare can't be reached, the server logs a warning and calls carry on without the relay.

Free allowances and prices change, so check the provider's pricing page. At the time of writing, Cloudflare's [TURN FAQ](https://developers.cloudflare.com/realtime/turn/faq/) lists a free monthly allowance, and Metered has a free plan with a monthly data cap.

**Check that it works:** restart the server, join a call, open the browser console and look for the warning `No TURN relay is configured`. It should not appear any more. To force the relay as a test, see *Call health* below.

### Call health (for debugging)

- When running `npm run dev`, call details are logged to the browser console automatically. On the live site, open the game once with `?callDebug=1` at the end of the address (for example `https://your-site/?callDebug=1`). Use `?callDebug=0` to switch it off again.
- In debug mode, hover a player's microphone badge to see their link, for example `connected · srflx ↔ host`. Type `callHealth()` in the console for a table of every link.
- What the route words mean: **host** = same local network, **srflx** = direct over the internet (found with STUN), **prflx** = direct, discovered during the connection, **relay** = through the TURN server.
- To test the relay on purpose, in Firefox open `about:config` and set `media.peerconnection.ice.relay_only` to `true`. Every link must then show `relay`. Set it back afterwards.

## Music (YouTube jukebox)

Players paste YouTube links, and the songs play in order for everyone who chooses to listen. No account or API key is needed.

- The server keeps the queue and the clock (`server/music.js`); each listener's own YouTube player follows it (`client/src/youtube.js`). Nothing is streamed through the server.
- Autoplay: when the queue is empty, a listener's player asks YouTube for its Mix of similar songs and the server picks the next one that has not been played. YouTube does not document Mixes for embedded players, so this could stop working; the queue itself would not be affected.
- The host chooses who controls the music under House rules: all players, only the host, or off. Volume and "stop listening" affect only the person who uses them.
- YouTube's rules need the player to stay visible, at least 200 x 200 pixels, and uncovered, so the page makes room for it. Please keep it that way. The `Referrer-Policy` header must also keep sending the site's address, or YouTube refuses to play.
- Some videos cannot be played on other sites, adverts can put one listener out of step for a while, and on iPhones volume is set with the phone's buttons.
- Headphones stop the music being picked up by microphones during calls.

## How it works

| Path | Purpose |
| --- | --- |
| `server/engine.js` | Rules only: dealing, legality, tricks, scoring, and what each seat may see |
| `server/room.js` | Seats, host powers, votes, timers, disconnections |
| `server/app.js` | HTTP, Socket.IO events, validation, rate limits |
| `server/bots.js` | Bots, which see only what a person in that seat would |
| `client/src/call.js` | Voice and video connections between players |
| `server/turn.js` | STUN and TURN server list for calls, including renewed Cloudflare credentials |
| `client/src` | The rest of the website |
| `starter/` | The original starter code, kept for reference and not deployed |

- **Identity:** the server gives each browser a random 256-bit token. Others only ever see a hash of it. Returning with the token restores the seat.
- **Privacy:** each client is sent its own view, so other hands are never transmitted.
- **Disconnections:** after 30 seconds a bot covers the turns until the player returns. The host can turn this off.

## Limits to know about

- Rooms live in memory. Restarting or redeploying the server ends games in progress.
- Run one instance only. Several would need shared storage and a Socket.IO adapter.
- iPhone Safari has no full-screen mode for websites. The button says so there.

<!-- ADDED: credits for card art and other assets -->
## Credits and licences

- **Card faces:** the public-domain card deck by [Byron Knoll](http://www.byronknoll.com/), from [notpeter/vector-playing-cards](https://github.com/notpeter/vector-playing-cards) (public domain, or [WTFPL](https://en.wikipedia.org/wiki/WTFPL) where public domain is not recognised). They are stored as WebP files in `client/public/cards/` (240px and 480px wide). The **Ace of Spades** is not taken from that repo, because that card's artwork has unclear licensing. `scripts/build-cards.mjs` builds a plain one from public-domain parts of the same deck: the Ace of Clubs layout and its "A" index, the small corner spades from the 2 of Spades, and one large spade.
  To rebuild the images: `git clone --depth 1 https://github.com/notpeter/vector-playing-cards.git ../vector-playing-cards`, then `npm install --no-save sharp` and `node scripts/build-cards.mjs ../vector-playing-cards/cards-svg`. This is only needed if you change the conversion. The site uses the committed WebP files.
- **Sounds:** the recorded card sounds come from [Kenney's Casino Audio](https://kenney.nl/assets/casino-audio) pack ([CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/), so no credit is required, but it's given here gladly). They live in `client/public/sounds/` as small mono `.ogg` and `.mp3` files, with `manifest.json` listing them. Until they are added, the game plays soft synthesized stand-ins.
  **To add them:** (1) download the pack from [kenney.nl/assets/casino-audio](https://kenney.nl/assets/casino-audio) (the Download button; donating is optional) and unzip it, for example to `../kenney_casino-audio`; (2) `npm install --no-save ffmpeg-static`; (3) `node scripts/import-sounds.mjs ../kenney_casino-audio`. The script uses `card-shuffle`, `card-slide-*` (dealing), `card-place-*` (playing a card) and `card-shove-*` (collecting a trick), trims the silence at the start of each file so it lines up with the animations, and writes `shuffle-1`, `deal-1…6`, `place-1…4`, `sweep-1…3` plus `manifest.json` and Kenney's licence. Commit the new files in `client/public/sounds/`.
- **Card back, felt and table:** drawn in CSS for this project. The felt, leather and walnut textures in `client/public/textures/` (under 20 KB together) are generated by `scripts/build-textures.mjs` from seeded noise (`npm install --no-save sharp`, then `node scripts/build-textures.mjs`), so there are no photos to license.

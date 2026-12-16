# Court Piece Club

Real-time multiplayer Court Piece (Rang, Coat Pees) for four friends on four devices. React and Vite in the browser; Node, Express and Socket.IO on the server, which owns every rule and every card.

Modes: Single Sir, Double Sir and Hidden Trump. See [docs/RULES.md](docs/RULES.md) for exact rules, settings and assumptions.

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

Seated players can press **Start call** in the lobby or at the table, then switch their microphone and camera on or off. Tap a video to enlarge it. The host can turn calls off under *House rules*.

- Sound and video travel directly between players, encrypted, and are never sent through or stored on the game server. Connecting directly means players' devices learn each other's internet addresses.
- Browsers only allow calls on `https` addresses or `localhost`, so they do not work over a plain `http://YOUR-COMPUTER-IP` address.
- Some networks, often mobile data, block direct connections. A TURN relay fixes this: get an address, username and password from a TURN provider and set `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL` on your host. Relayed calls pass through that provider, still encrypted.

## How it works

| Path | Purpose |
| --- | --- |
| `server/engine.js` | Rules only: dealing, legality, tricks, scoring, and what each seat may see |
| `server/room.js` | Seats, host powers, votes, timers, disconnections |
| `server/app.js` | HTTP, Socket.IO events, validation, rate limits |
| `server/bots.js` | Bots, which see only what a person in that seat would |
| `client/src/call.js` | Voice and video connections between players |
| `client/src` | The rest of the website |
| `starter/` | The original starter code, kept for reference and not deployed |

- **Identity:** the server gives each browser a random 256-bit token. Others only ever see a hash of it. Returning with the token restores the seat.
- **Privacy:** each client is sent its own view, so other hands are never transmitted.
- **Disconnections:** after 30 seconds a bot covers the turns until the player returns. The host can turn this off.

## Limits to know about

- Rooms live in memory. Restarting or redeploying the server ends games in progress.
- Run one instance only. Several would need shared storage and a Socket.IO adapter.
- iPhone Safari has no full-screen mode for websites. The button says so there.

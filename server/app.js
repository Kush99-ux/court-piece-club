import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { config as defaults } from './config.js';
import { GameError } from './engine.js';
import { Room } from './room.js';
import { lookUp, videoIdOf } from './music.js';
import { mergeSettings } from './settings.js';
import { iceServerSource } from './turn.js'; // ADDED: STUN/TURN list, including renewed Cloudflare credentials
import {
  cleanChat, cleanCode, cleanName, cleanSignal, cleanTeamName, // CHANGED: + cleanTeamName
  isSeat, newCode, newToken, playerIdOf, RateLimiter, REACTIONS, validToken,
} from './validate.js';

const DIST = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const bad = (m) => { throw new GameError(m); };

export function createApp(overrides = {}) {
  const config = { ...defaults, ...overrides };
  const app = express();
  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: 65_536,
    pingInterval: 10_000,
    pingTimeout: 10_000,
    cors: config.clientOrigin.length ? { origin: config.clientOrigin } : undefined,
  });
  const rooms = new Map();
  const ice = iceServerSource(config); // ADDED

  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; script-src 'self' https://www.youtube.com; frame-src https://www.youtube.com; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      'X-Content-Type-Options': 'nosniff',
      'Permissions-Policy': 'camera=(self), microphone=(self), fullscreen=(self "https://www.youtube.com")',
      // YouTube requires the site's address; other sites get only the domain, never the room code.
      'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    next();
  });
  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.use('/assets', express.static(path.join(DIST, 'assets'), { immutable: true, maxAge: '1y', fallthrough: false }));
  app.use(express.static(DIST));
  app.use((req, res) => {
    const page = path.join(DIST, 'index.html');
    if (req.method !== 'GET') return res.sendStatus(404);
    if (!fs.existsSync(page)) return res.status(503).send('The website has not been built yet. Run: npm run build');
    return res.set('Cache-Control', 'no-cache').sendFile(page);
  });

  const eventLimit = new RateLimiter(config.eventsPerSecond * 5, 5_000);
  // Setting up a call sends a short burst of small messages to each of up to seven people.
  const signalLimit = new RateLimiter(400, 10_000);
  const chatLimit = new RateLimiter(config.chatPerTenSeconds, 10_000);
  const songLimit = new RateLimiter(10, 60_000);
  const patLimit = new RateLimiter(15, 10_000); // ADDED: pats on the back, a little under two a second
  const createLimit = new RateLimiter(config.roomsPerMinute, 60_000);
  const joinLimit = new RateLimiter(config.joinsPerMinute, 60_000);

  const emit = (socketId, event, payload) => io.to(socketId).emit(event, payload);

  const addressOf = (socket) => {
    const forwarded = config.trustProxy && socket.handshake.headers['x-forwarded-for'];
    return forwarded ? String(forwarded).split(',')[0].trim() : socket.handshake.address;
  };

  io.on('connection', (socket) => {
    const offered = socket.handshake.auth?.token;
    const token = validToken(offered) ? offered : newToken();
    const id = playerIdOf(token);
    const address = addressOf(socket);
    let room = null;
    socket.emit('session', { token, id });

    const current = () => {
      if (!room || rooms.get(room.code) !== room || room.people.get(id)?.socketId !== socket.id) {
        room = null;
        bad('You are not in a room');
      }
      return room;
    };
    const dropIfEmpty = (r) => {
      if ([...r.people.values()].every((p) => p.bot)) { r.destroy(); rooms.delete(r.code); }
    };
    const quit = () => {
      if (!room) return;
      const r = room;
      room = null;
      if (r.people.get(id)?.socketId !== socket.id) return;
      r.leave(id);
      dropIfEmpty(r);
    };
    const enter = (r, name, spectate) => {
      const replaced = r.join(id, name, socket.id, spectate);
      room = r;
      if (replaced) emit(replaced, 'replaced', {});
      socket.emit('chat:history', r.chat);
      r.sync();
    };

    /** Register a handler: rate limited, payload checked, errors reported through the ack. */
    const on = (event, handler, limit = eventLimit) => socket.on(event, (payload, ack) => {
      if (typeof payload === 'function') { ack = payload; payload = {}; }
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (!limit.allow(id)) bad('Slow down a little');
        if (payload === undefined || payload === null) payload = {};
        if (typeof payload !== 'object' || Array.isArray(payload)) bad('Invalid request');
        reply({ ok: true, ...handler(payload) });
      } catch (err) {
        if (!(err instanceof GameError)) console.error(`Unexpected error in ${event}:`, err);
        reply({ ok: false, error: err instanceof GameError ? err.message : 'Something went wrong' });
      }
    });
    const seatArg = (v) => (isSeat(v) ? v : bad('Invalid seat'));
    const textArg = (v) => (typeof v === 'string' && v.length <= 64 ? v : bad('Invalid request'));

    on('room:create', ({ name, settings }) => {
      const clean = cleanName(name) || bad('Enter a nickname');
      if (!createLimit.allow(address)) bad('Too many rooms created. Try again in a minute');
      if (rooms.size >= config.maxRooms) bad('The club is full right now. Try again later');
      let code;
      do code = newCode(); while (rooms.has(code));
      const r = new Room(code, { emit, config });
      if (settings !== undefined) r.settings = mergeSettings(r.settings, settings) ?? bad('Invalid settings');
      quit();
      rooms.set(code, r);
      enter(r, clean, false);
      return { code };
    });
    on('room:join', ({ code, name, spectate }) => {
      if (!joinLimit.allow(address)) bad('Too many attempts. Try again in a minute');
      const r = rooms.get(cleanCode(code) ?? bad('Room codes are six letters or numbers')) ?? bad('Room not found. Check the code with your host');
      const clean = cleanName(name);
      if (!clean && !r.people.has(id)) bad('Enter a nickname');
      if (room && room !== r) quit();
      enter(r, clean, spectate === true);
      return { code: r.code };
    });
    on('room:leave', () => { quit(); });
    on('room:sit', ({ seat }) => { current().sit(id, seatArg(seat)); });
    on('room:stand', () => { current().stand(id); });
    on('room:swap', ({ a, b }) => { current().swap(id, seatArg(a), seatArg(b)); });
    on('room:bot', ({ seat }) => { current().addBot(id, seatArg(seat)); });
    on('room:kick', ({ target }) => {
      const socketId = current().kick(id, textArg(target));
      if (socketId) emit(socketId, 'kicked', {});
    });
    on('room:ready', ({ ready }) => { current().setReady(id, ready === true); });
    // ADDED: an empty name goes back to "Team 1" / "Team 2"
    on('room:team', ({ name }) => {
      const r = current();
      if (typeof name !== 'string') bad('Invalid request');
      if (!chatLimit.allow(`t:${id}`)) bad('You are renaming too quickly');
      r.nameTeam(id, cleanTeamName(name));
    });
    on('room:settings', (patch) => { current().updateSettings(id, patch); });
    on('room:start', () => { current().start(id); });
    on('room:lobby', () => { current().backToLobby(id); });
    on('game:trump', ({ choice }) => { current().act(id, { type: 'trump', choice: textArg(choice) }); });
    on('game:play', ({ cardId }) => { current().act(id, { type: 'play', cardId: textArg(cardId) }); });
    on('game:reveal', () => { current().act(id, { type: 'reveal' }); });
    // CHANGED: these two replace game:redeal. Open a random trump, then pick one of the three unseen cards.
    on('game:open', () => { current().act(id, { type: 'open' }); });
    on('game:pick', ({ index }) => { current().act(id, { type: 'pick', index }); });
    on('game:vote', () => { current().vote(id); });
    on('chat', ({ text }) => {
      const r = current();
      if (!chatLimit.allow(id)) bad('You are sending messages too quickly');
      r.say(id, cleanChat(text) || bad('Type a message first'));
    });
    on('react', ({ emoji }) => {
      const r = current();
      if (!REACTIONS.includes(emoji)) bad('Unknown reaction');
      if (!chatLimit.allow(`r:${id}`)) bad('Too many reactions');
      r.react(id, emoji);
    });
    // ADDED: a spectator chooses whose cards to follow
    on('room:watch', ({ seat }) => current().watch(id, seatArg(seat))); // CHANGED: replies { asked } when the player must agree
    // ADDED: a player chooses who may follow their cards, and answers spectators who ask
    on('room:follow', ({ mode }) => {
      if (!['open', 'ask', 'hidden'].includes(mode)) bad('Unknown choice');
      current().setFollow(id, mode);
    });
    on('room:answer', ({ spectator, allow }) => { current().answer(id, textArg(spectator), allow === true); });
    // ADDED: a player's pat (the hand beside their own avatar), which everyone in the room sees and hears.
    on('pat', () => { current().pat(id); }, patLimit);
    // Adding a song waits for YouTube, so the room is checked again before anything changes.
    socket.on('music:add', async (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if (!eventLimit.allow(id)) bad('Slow down a little');
        current().requireAdder(id); // CHANGED: spectators may add songs too
        const videoId = videoIdOf(payload?.link) ?? bad('Paste a link to a YouTube video');
        if (!songLimit.allow(id)) bad('You are adding songs too quickly');
        const title = await lookUp(videoId, config.youtubeFetch);
        current().addSong(id, videoId, title);
        reply({ ok: true });
      } catch (err) {
        if (!(err instanceof GameError)) console.error('Unexpected error in music:add:', err);
        reply({ ok: false, error: err instanceof GameError ? err.message : 'Something went wrong' });
      }
    });
    on('music:control', ({ action, key }) => { current().controlMusic(id, textArg(action), textArg(key)); });
    const find = (videoId) => lookUp(videoId, config.youtubeFetch);
    const report = (err) => console.error('Unexpected error moving to the next song:', err);
    on('music:skip', ({ key, similar }) => { current().skipSong(id, textArg(key), similar, find).catch(report); });
    on('music:ended', ({ key, similar }) => { current().songEnded(id, textArg(key), similar, find).catch(report); });
    const media = ({ mic, cam }) => ({ mic: mic === true, cam: cam === true });
    on('call:join', (p) => ({ session: current().joinCall(id, media(p)), iceServers: ice.get() })); // CHANGED: was config.iceServers
    on('call:leave', () => { current().leaveCall(id); });
    on('call:media', (p) => { current().setMedia(id, media(p)); });
    on('call:signal', ({ to, session, data }) => {
      current().signal(id, { to: textArg(to), session: textArg(session), data: cleanSignal(data) ?? bad('Invalid request') });
    }, signalLimit);
    socket.on('disconnect', () => { room?.disconnect(id, socket.id); });
  });

  const sweep = (now = Date.now()) => {
    for (const r of rooms.values()) {
      if (now - r.lastActive < config.roomTtlMs) continue;
      r.broadcast('closed', { reason: 'This room closed after a long time without activity.' });
      r.destroy();
      rooms.delete(r.code);
    }
    for (const l of [eventLimit, signalLimit, songLimit, chatLimit, createLimit, joinLimit]) l.sweep(now);
  };
  const sweeper = setInterval(sweep, 30_000);
  sweeper.unref();

  const close = () => new Promise((resolve) => {
    clearInterval(sweeper);
    ice.stop(); // ADDED
    for (const r of rooms.values()) r.destroy();
    io.close(() => resolve());
  });

  return { app, server, io, rooms, sweep, close, config, ice }; // CHANGED: also returns ice (for tests)
}

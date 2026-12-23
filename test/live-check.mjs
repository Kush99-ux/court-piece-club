/** Plays one full round with four separate connections against a deployed site.
 *  Usage: npm run check:live -- https://your-site.onrender.com */
import { io } from 'socket.io-client';
import { botAction } from '../server/bots.js';

const url = process.argv[2];
if (!url) throw new Error('Give the website address as an argument');
const send = (s, ev, p = {}) => new Promise((resolve, reject) => {
  s.timeout(15_000).emit(ev, p, (err, r) => (err || !r.ok ? reject(new Error(`${ev}: ${err?.message ?? r.error}`)) : resolve(r)));
});

const players = await Promise.all([1, 2, 3, 4].map(async (n) => {
  const p = { name: `Check ${n}`, socket: io(url, { forceNew: true }) };
  p.finished = new Promise((resolve) => {
    p.socket.on('state', (s) => {
      p.state = s;
      const g = s.game;
      if (g?.phase === 'done') return resolve();
      if (!g || g.turn !== s.seat || !['trump', 'open', 'play'].includes(g.phase)) return undefined;
      const a = botAction(g, s.seat, s.settings);
      return p.socket.emit(`game:${a.type}`, { choice: a.choice, cardId: a.cardId, index: a.index });
    });
  });
  await new Promise((resolve) => p.socket.once('session', resolve));
  return p;
}));
const [host, ...rest] = players;
const { code } = await send(host.socket, 'room:create', { name: host.name });
for (const p of rest) await send(p.socket, 'room:join', { code, name: p.name });
for (const p of players) await send(p.socket, 'room:ready', { ready: true });
await send(host.socket, 'room:start');
const timeout = setTimeout(() => { console.error('Timed out'); process.exit(1); }, 120_000);
await Promise.all(players.map((p) => p.finished));
clearTimeout(timeout);
const results = new Set(players.map((p) => JSON.stringify(p.state.game.result)));
console.log(`Room ${code}: round finished, tricks ${host.state.game.result.tricks.join('-')}, transport ${host.socket.io.engine.transport.name}, all four agree: ${results.size === 1}`);
for (const p of players) { await send(p.socket, 'room:leave'); p.socket.disconnect(); }
process.exit(results.size === 1 ? 0 : 1);

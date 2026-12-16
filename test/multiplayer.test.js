import test from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { createApp } from '../server/app.js';
import { botAction } from '../server/bots.js';
import { cleanChat, cleanName } from '../server/validate.js';

const FAST = {
  trickPauseMs: 0, botDelayMs: 0, disconnectGraceMs: 60_000, eventsPerSecond: 10_000,
  roomsPerMinute: 1000, joinsPerMinute: 1000, chatPerTenSeconds: 1000,
};

async function club(t, overrides = {}) {
  const ctx = createApp({ ...FAST, ...overrides });
  await new Promise((r) => ctx.server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${ctx.server.address().port}`;
  const clients = [];
  t.after(async () => { clients.forEach((c) => c.socket.disconnect()); await ctx.close(); });

  async function client(name, token) {
    const socket = connect(url, { auth: { token }, transports: ['websocket'], forceNew: true, reconnection: false });
    const c = { name, socket, state: null, log: [], waiters: [] };
    const check = () => { c.waiters = c.waiters.filter((w) => !(w.test(c) && (w.done(), true))); };
    socket.onAny((ev, data) => {
      c.log.push([ev, data]);
      if (ev === 'state') c.state = data;
      check();
    });
    c.got = (ev, fn = () => true) => c.log.some(([e, d]) => e === ev && fn(d));
    c.until = (fn) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${name} timed out waiting for ${fn}`)), 8000);
      c.waiters.push({ test: fn, done: () => { clearTimeout(timer); resolve(); } });
      check();
    });
    c.send = (ev, p) => new Promise((r) => socket.emit(ev, p, r));
    c.ok = async (ev, p = {}) => { const r = await c.send(ev, p); assert.ok(r.ok, `${ev}: ${r.error}`); return r; };
    c.denied = async (ev, p, re) => { const r = await c.send(ev, p); assert.equal(r.ok, false, `${ev} should be refused`); assert.match(r.error, re); };
    c.session = await new Promise((r) => socket.once('session', r));
    clients.push(c);
    return c;
  }
  async function table(settings) {
    const ps = [];
    for (const n of ['Asha', 'Bilal', 'Chen', 'Dara']) ps.push(await client(n));
    const { code } = await ps[0].ok('room:create', { name: 'Asha', settings });
    for (const p of ps.slice(1)) await p.ok('room:join', { code, name: p.name });
    await Promise.all(ps.map((p) => p.until((c) => c.state?.seats.every(Boolean))));
    return { ps, code };
  }
  async function begin(settings) {
    const g = await table(settings);
    for (const p of g.ps) await p.ok('room:ready', { ready: true });
    await g.ps[0].ok('room:start');
    await Promise.all(g.ps.map((p) => p.until((c) => c.state.game)));
    return g;
  }
  return { ...ctx, client, table, begin, url };
}

/** Independent clients each act on nothing but the state pushed to them. */
async function playRound(ps, onState = () => {}) {
  const { round } = ps[0].state.game;
  const act = (p) => {
    const g = p.state.game;
    if (g.turn !== p.state.seat || !['trump', 'play'].includes(g.phase)) return;
    const a = botAction(g, p.state.seat, p.state.settings);
    p.socket.emit(`game:${a.type}`, { choice: a.choice, cardId: a.cardId });
  };
  const handlers = ps.map((p) => () => { onState(p); act(p); });
  ps.forEach((p, i) => p.socket.on('state', handlers[i]));
  ps.forEach(act);
  await Promise.all(ps.map((p) => p.until((c) => c.state.game.round === round && c.state.game.phase === 'done')));
  ps.forEach((p, i) => p.socket.off('state', handlers[i]));
}

for (const settings of [{ mode: 'single' }, { mode: 'double' }, { mode: 'hidden' }, { mode: 'hidden', hiddenPiles: 'double' }]) {
  test(`four networked clients play two full rounds: ${JSON.stringify(settings)}`, async (t) => {
    const { begin } = await club(t);
    const { ps } = await begin(settings);
    const onState = (p) => {
      const g = p.state.game;
      if (!g.revealed && g.caller !== p.state.seat) assert.equal(g.trump, null);
    };
    await playRound(ps, onState);
    assert.equal(new Set(ps.map((p) => JSON.stringify(p.state.game.result))).size, 1, 'everyone sees one result');
    for (const p of ps) await p.ok('game:vote');
    await Promise.all(ps.map((p) => p.until((c) => c.state.game.round === 2)));
    await playRound(ps, onState);
    assert.equal(ps[0].state.game.history.length, 2);
  });
}

test('after the target is reached, a unanimous vote starts a rematch in the same room', async (t) => {
  const { begin } = await club(t);
  const { ps, code } = await begin({ scoring: 'points', target: 1 });
  await playRound(ps);
  assert.equal(ps[0].state.game.over, true);
  for (const p of ps.slice(0, 3)) await p.ok('game:vote');
  assert.equal(ps[0].state.game.phase, 'done', 'three votes are not enough');
  await ps[3].ok('game:vote');
  await ps[0].until((c) => c.state.game.phase === 'trump');
  assert.deepEqual([ps[0].state.code, ps[0].state.game.score, ps[0].state.game.round], [code, [0, 0], 1]);
});

test('private hands and tokens never reach another player or a spectator', async (t) => {
  const { begin, client } = await club(t);
  const { ps, code } = await begin();
  const watcher = await client('Watcher');
  await watcher.ok('room:join', { code, name: 'Watcher' });
  await watcher.until((c) => c.state?.game);
  assert.equal(watcher.state.seat, null);
  assert.deepEqual(watcher.state.game.hand, []);
  await watcher.denied('game:play', { cardId: 'S-A' }, /Spectators/);
  for (const p of [...ps, watcher]) {
    const raw = JSON.stringify(p.log);
    for (const q of ps.filter((x) => x !== p)) {
      for (const c of q.state.game.hand) assert.ok(!raw.includes(`"${c.id}"`), 'leaked card');
      assert.ok(!raw.includes(q.session.token), 'leaked token');
    }
  }
});

test('out-of-turn, foreign, duplicate and malformed plays are refused', async (t) => {
  const { begin } = await club(t);
  const { ps } = await begin();
  const caller = ps.find((p) => p.state.game.caller === p.state.seat);
  const other = ps.find((p) => p !== caller);
  await other.denied('game:trump', { choice: 'S' }, /trump caller/);
  await caller.ok('game:trump', { choice: 'S' });
  await Promise.all(ps.map((p) => p.until((c) => c.state.game.phase === 'play')));
  await other.denied('game:play', { cardId: other.state.game.hand[0].id }, /not your turn/);
  await caller.denied('game:play', { cardId: other.state.game.hand[0].id }, /do not hold/);
  for (const bad of [{ cardId: null }, { cardId: { a: 1 } }, {}, []]) await caller.denied('game:play', bad, /Invalid/);
  const cardId = caller.state.game.hand[0].id;
  const both = await Promise.all([caller.send('game:play', { cardId }), caller.send('game:play', { cardId })]);
  assert.deepEqual(both.map((r) => r.ok), [true, false], 'a simultaneous duplicate lands once');
});

test('room capacity: four seats, extras watch, or are refused when spectators are off', async (t) => {
  const { table, client } = await club(t);
  const { ps, code } = await table();
  assert.match(code, /^[A-Z0-9]{6}$/);
  assert.deepEqual(ps.map((p) => p.state.seat), [0, 1, 2, 3]);
  const fifth = await client('Eve');
  await fifth.ok('room:join', { code: code.toLowerCase(), name: 'Eve' });
  await fifth.until((c) => c.state);
  assert.equal(fifth.state.seat, null);
  await fifth.denied('room:ready', { ready: true }, /seat/);
  await ps[0].ok('room:settings', { spectators: false });
  const sixth = await client('Finn');
  await sixth.denied('room:join', { code, name: 'Finn' }, /full/);
  await sixth.denied('room:join', { code: 'ZZZZZZ', name: 'Finn' }, /not found/);
});

test('lobby permissions: only the host arranges, removes, configures and starts', async (t) => {
  const { table } = await club(t);
  const { ps, code } = await table();
  const [host, b, c, d] = ps;
  await b.denied('room:swap', { a: 0, b: 1 }, /host/);
  await b.denied('room:settings', { mode: 'double' }, /host/);
  await b.denied('room:kick', { target: c.session.id }, /host/);
  await b.denied('room:start', {}, /host/);
  await host.denied('room:start', {}, /ready/);
  await host.denied('room:settings', { mode: 'poker' }, /not valid/);
  await host.denied('room:swap', { a: 0, b: 9 }, /Invalid seat/);
  await host.ok('room:swap', { a: 0, b: 1 });
  await b.until((x) => x.state.seat === 0);
  await host.ok('room:kick', { target: c.session.id });
  await c.until((x) => x.got('kicked'));
  await c.denied('chat', { text: 'hello' }, /not in a room/);
  await c.denied('room:join', { code, name: 'Chen' }, /removed you/);
  await host.denied('room:start', {}, /Four players/);
  await d.ok('room:sit', { seat: 2 });
  await d.until((x) => x.state.seat === 2);
});

test('reconnecting with the same token restores the seat and the same hand', async (t) => {
  const { begin, client } = await club(t);
  const { ps, code } = await begin();
  const { hand } = ps[1].state.game;
  ps[1].socket.disconnect();
  await ps[0].until((c) => !c.state.seats[1].online && c.got('chat', (m) => /lost connection/.test(m.text)));
  const back = await client('Bilal', ps[1].session.token);
  await back.ok('room:join', { code });
  await back.until((c) => c.state);
  assert.equal(back.state.seat, 1);
  assert.deepEqual(back.state.game.hand, hand);
  await ps[0].until((c) => c.state.seats[1].online);
  const stranger = await client('Bilal');
  await stranger.ok('room:join', { code, name: 'Bilal' });
  await stranger.until((c) => c.state);
  assert.equal(stranger.state.seat, null, 'a name alone cannot claim a seat');
});

test('opening the game twice moves control to the newer connection', async (t) => {
  const { begin, client } = await club(t);
  const { ps, code } = await begin();
  const second = await client('Asha', ps[0].session.token);
  await second.ok('room:join', { code });
  await ps[0].until((c) => c.got('replaced'));
  await ps[0].denied('chat', { text: 'x' }, /not in a room/);
  ps[0].socket.disconnect();
  await second.ok('chat', { text: 'still here' });
  assert.equal(second.state.seats[0].online, true);
});

test('a bot covers a disconnected player after the grace period', async (t) => {
  const { begin } = await club(t, { disconnectGraceMs: 30 });
  const { ps } = await begin();
  ps[2].socket.disconnect();
  const rest = [ps[0], ps[1], ps[3]];
  await playRound(rest);
  for (const p of rest) await p.ok('game:vote');
  await ps[0].until((c) => c.state.game.round === 2);
});

test('the turn timer acts for an idle player', async (t) => {
  const { begin, rooms } = await club(t);
  const { ps, code } = await begin({ turnTimer: 15 });
  assert.ok(ps[0].state.timeLeft > 13_000);
  const room = rooms.get(code);
  room.match.hands[room.match.caller][0] = { id: 'S-A', s: 'S', r: 'A', n: 14 }; // no redeal
  room.deadline = Date.now();
  room.schedule();
  await ps[0].until((c) => c.state.game.phase === 'play');
});

test('one person can practise with three bots; a bots-only room is removed', async (t) => {
  const { client, rooms } = await club(t);
  const me = await client('Solo');
  const { code } = await me.ok('room:create', { name: 'Solo' });
  for (const seat of [1, 2, 3]) await me.ok('room:bot', { seat });
  await me.ok('room:ready', { ready: true });
  await me.ok('room:start');
  await me.until((c) => c.state?.game);
  await playRound([me]);
  await me.ok('room:lobby');
  await me.until((c) => !c.state.game);
  await me.ok('room:leave');
  assert.equal(rooms.has(code), false);
});

test('a leaver is replaced by a bot and cannot retake a seat mid-round', async (t) => {
  const { begin } = await club(t);
  const { ps, code } = await begin();
  await ps[0].ok('room:leave');
  await ps[1].until((c) => c.state.seats[0].bot && c.state.hostId === ps[1].session.id);
  await ps[0].ok('room:join', { code, name: 'Asha' });
  await ps[0].denied('room:sit', { seat: 0 }, /locked/);
});

test('calls: seated players only, signals reach only their target, and leaving clears the call', async (t) => {
  const { table, client } = await club(t);
  const { ps, code } = await table();
  const [a, b, c] = ps;
  const media = { mic: true, cam: false };
  await a.denied('call:signal', { to: b.session.id, session: 'x', data: { restart: true } }, /not in the call/);
  const ra = await a.ok('call:join', media);
  assert.ok(ra.iceServers.length > 0);
  const rb = await b.ok('call:join', media);
  await c.until((x) => Object.keys(x.state.call).length === 2);
  const data = { description: { type: 'offer', sdp: 'v=0', extra: 'dropped' } };
  await a.ok('call:signal', { to: b.session.id, session: rb.session, data });
  await b.until((x) => x.got('call:signal', (s) => s.from === a.session.id && s.session === ra.session && !('extra' in s.data.description)));
  await a.ok('call:signal', { to: b.session.id, session: 'stale', data });
  await a.ok('call:signal', { to: c.session.id, session: 'none', data });
  await a.denied('call:signal', { to: b.session.id, session: rb.session, data: { evil: 1 } }, /Invalid/);
  assert.equal(b.log.filter(([e]) => e === 'call:signal').length, 1);
  assert.ok(!c.got('call:signal'));
  const watcher = await client('Watcher');
  await watcher.ok('room:join', { code, name: 'Watcher' });
  await watcher.denied('call:join', media, /seated/);
  await b.ok('call:media', { mic: false, cam: true });
  await a.until((x) => x.state.call[b.session.id]?.cam === true);
  b.socket.disconnect();
  await a.until((x) => !x.state.call[b.session.id]);
  await a.ok('room:settings', { calls: false });
  await a.until((x) => Object.keys(x.state.call).length === 0);
  await a.denied('call:join', media, /turned calls off/);
});

test('names and chat are sanitised, and chat and reactions reach everyone', async (t) => {
  assert.equal(cleanName('  <b>Asha‮</b>\n '), 'b Asha /b');
  assert.equal(cleanName('x'.repeat(99)).length, 18);
  assert.equal(cleanChat({}), '');
  const { table } = await club(t);
  const { ps } = await table();
  await ps[1].ok('chat', { text: 'good <script>luck</script>' });
  await ps[3].until((c) => c.got('chat', (m) => m.text === 'good script luck /script'));
  await ps[1].denied('chat', { text: ' \n ' }, /message/);
  await ps[1].denied('react', { emoji: 'rude' }, /Unknown/);
  await ps[1].ok('react', { emoji: '🔥' });
  await ps[2].until((c) => c.got('reaction', (r) => r.seat === 1));
});

test('floods are rate limited', async (t) => {
  const { client } = await club(t, { eventsPerSecond: 2, chatPerTenSeconds: 3 });
  const c = await client('Flood');
  await c.ok('room:create', { name: 'Flood' });
  const chats = await Promise.all(Array.from({ length: 5 }, () => c.send('chat', { text: 'hi' })));
  assert.equal(chats.filter((r) => r.ok).length, 3);
  const rest = await Promise.all(Array.from({ length: 20 }, () => c.send('room:ready', { ready: true })));
  assert.match(rest.at(-1).error, /Slow down/);
});

test('inactive rooms are closed and the health check responds', async (t) => {
  const { client, rooms, sweep, config, url } = await club(t);
  const c = await client('Idle');
  const { code } = await c.ok('room:create', { name: 'Idle' });
  sweep();
  assert.ok(rooms.has(code));
  sweep(Date.now() + config.roomTtlMs + 1);
  assert.equal(rooms.has(code), false);
  await c.until((x) => x.got('closed'));
  assert.equal((await fetch(`${url}/healthz`)).status, 200);
});

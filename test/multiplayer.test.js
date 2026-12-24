import test from 'node:test';
import assert from 'node:assert/strict';
import { io as connect } from 'socket.io-client';
import { createApp } from '../server/app.js';
import { botAction } from '../server/bots.js';
import { cleanChat, cleanName } from '../server/validate.js';

const FAST = {
  trickPauseMs: 0, botDelayMs: 0, dealCardMs: 0, dealFlightMs: 0, dealShuffleMs: 0, trumpOpenMs: 0, disconnectGraceMs: 60_000, eventsPerSecond: 10_000, // CHANGED: no deal pause in fast tests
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
    if (g.turn !== p.state.seat || !['trump', 'open', 'play'].includes(g.phase)) return; // CHANGED: + open
    const a = botAction(g, p.state.seat, p.state.settings);
    p.socket.emit(`game:${a.type}`, { choice: a.choice, cardId: a.cardId, index: a.index });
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

// ADDED
for (const direction of ['anticlockwise', 'clockwise']) {
  test(`the host calls trump first in every four-round match, whichever seat they take: ${direction}`, async (t) => {
    const { table, rooms } = await club(t);
    const { ps, code } = await table({ direction });
    const room = rooms.get(code);
    const host = ps[0].session.id;
    for (const seat of [0, 1, 2, 3]) {
      if (room.seatOf(host) !== seat) await ps[0].ok('room:swap', { a: room.seatOf(host), b: seat });
      for (const p of ps) await p.ok('room:ready', { ready: true });
      await ps[0].ok('room:start');
      assert.deepEqual([room.seatOf(host), room.match.caller, room.match.turn], [seat, seat, seat]);
      room.newMatch(); // a rematch
      assert.equal(room.match.caller, seat, 'and again in a rematch');
      room.match.phase = 'done';
      await ps[0].ok('room:lobby');
    }
    // open-ended games, and a host who only watches, still get a random first caller
    const callers = () => new Set(Array.from({ length: 80 }, () => { room.newMatch(); return room.match.caller; })).size;
    room.settings = { ...room.settings, format: 'open' };
    assert.equal(callers(), 4);
    room.settings = { ...room.settings, format: 'four' };
    room.seats[room.seatOf(host)] = room.makeBot().id;
    assert.equal(callers(), 4);
    room.match = null;
  });
}

// ADDED
test('only the caller holds cards while trump is chosen, and everyone holds thirteen after', async (t) => {
  const { begin } = await club(t);
  const { ps } = await begin({ direction: 'clockwise' });
  const { caller } = ps[0].state.game;
  for (const p of ps) {
    const g = p.state.game;
    assert.equal(g.hand.length, p.state.seat === caller ? 5 : 0);
    assert.deepEqual(g.counts, [0, 1, 2, 3].map((s) => (s === caller ? 5 : 0)));
    assert.ok(g.deal.cards.every((d) => d.seat === caller && (d.card !== null) === (p.state.seat === caller)));
  }
  const cp = ps.find((p) => p.state.seat === caller);
  await cp.ok('game:trump', { choice: 'H' });
  await Promise.all(ps.map((p) => p.until((c) => c.state.game.phase === 'play')));
  for (const p of ps) {
    const g = p.state.game;
    assert.equal(g.hand.length, 13);
    assert.deepEqual(g.counts, [13, 13, 13, 13]);
    const seats = g.deal.cards.map((d) => d.seat);
    assert.deepEqual(seats.slice(0, 4), [0, 1, 2, 3].map((i) => (caller + i) % 4), 'clockwise from the caller');
    const got = g.deal.cards.filter((d) => d.card).map((d) => d.card.id);
    assert.equal(got.length, p.state.seat === caller ? 8 : 13, 'own cards only (the caller already had five)');
    assert.ok(got.every((id) => g.hand.some((c) => c.id === id)));
  }
});

// ADDED
test('the deal pause holds back actions and the turn timer; reconnecting mid-deal gets the deal clock', async (t) => {
  const { begin, client } = await club(t, { dealCardMs: 40, dealFlightMs: 200, dealShuffleMs: 100 }); // CHANGED: + shuffle. First deal 0.5 s, big deal 2.08 s
  const { ps, code } = await begin({ turnTimer: 15 });
  const cp = ps.find((p) => p.state.seat === p.state.game.caller);
  assert.ok(cp.state.dealClock.left > 0 && cp.state.dealClock.cardMs === 40 && cp.state.dealClock.flightMs === 200);
  assert.equal(cp.state.dealClock.leadMs, 100, 'the first five wait for the shuffle'); // ADDED
  assert.equal(cp.state.timeLeft, null, 'no countdown during the deal');
  await cp.denied('game:trump', { choice: 'S' }, /deal to finish/);
  await cp.until((c) => c.state.dealClock.left === 0);
  assert.ok(cp.state.timeLeft > 14_000, 'the turn timer starts after the deal');
  await cp.ok('game:trump', { choice: 'S' });
  await cp.until((c) => c.state.game.phase === 'play');
  assert.equal(cp.state.dealClock.leadMs, 0, 'no shuffle before the rest of the deal'); // ADDED
  await cp.denied('game:play', { cardId: cp.state.game.hand[0].id }, /deal to finish/);

  const other = ps.find((p) => p !== cp);
  other.socket.disconnect();
  const back = await client(other.name, other.session.token);
  await back.ok('room:join', { code });
  await back.until((c) => c.state?.game?.phase === 'play');
  assert.ok(back.state.dealClock.left > 0, 'a player who returns mid-deal can finish the animation');
  assert.deepEqual(back.state.game.deal.cards.filter((d) => d.card).map((d) => d.card.id), back.state.game.hand.map((c) => c.id));

  await cp.until((c) => c.state.dealClock.left === 0);
  await cp.ok('game:play', { cardId: cp.state.game.legal[0] });
});

// ADDED
test('opening a random trump: a pause for each step, the cards stay secret, a fresh turn timer to pick', async (t) => {
  const { begin, client } = await club(t, { dealCardMs: 5, dealFlightMs: 60, trumpOpenMs: 150 });
  const { ps, code } = await begin({ turnTimer: 15 });
  const cp = ps.find((p) => p.state.seat === p.state.game.caller);
  const others = ps.filter((p) => p !== cp);
  await cp.until((c) => c.state.dealClock.left === 0);
  await others[0].denied('game:open', {}, /Only the trump caller/);
  await cp.denied('game:pick', { index: 0 }, /no cards to open/);
  await cp.ok('game:open');
  await Promise.all(ps.map((p) => p.until((c) => c.state.game.phase === 'open')));
  assert.equal(cp.state.dealClock.leadMs, 0);
  await cp.denied('game:pick', { index: 0 }, /deal to finish/);
  for (const p of ps) {
    assert.equal(p.state.game.hand.length, 5);
    assert.ok(p.state.game.deal.cards.filter((d) => d.pick).every((d) => d.card === null));
  }
  await cp.until((c) => c.state.dealClock.left === 0);
  assert.ok(cp.state.timeLeft > 14_000, 'the turn timer starts again for the pick');
  const again = await client(cp.name, cp.session.token); // the caller reloads the page before picking
  await again.ok('room:join', { code });
  await again.until((c) => c.state?.game?.phase === 'open');
  await others[0].denied('game:pick', { index: 0 }, /Only the trump caller/);
  await again.denied('game:pick', { index: 3 }, /one of the three/);
  await again.denied('game:pick', undefined, /one of the three|Invalid/);
  await again.ok('game:pick', { index: 2 });
  const table = [again, ...others];
  await Promise.all(table.map((p) => p.until((c) => c.state.game.phase === 'play')));
  assert.equal(again.state.dealClock.leadMs, 150, 'the three cards turn over before the rest is dealt');
  assert.equal(new Set(table.map((p) => p.state.game.trump)).size, 1);
  assert.equal(again.state.game.trump, again.state.game.opened.cards[2].s);
  for (const p of others) assert.deepEqual(p.state.game.opened, { index: 2, cards: null });
  for (const p of table) assert.equal(p.state.game.hand.length, 13);
  await others[0].until((c) => c.got('chat', (m) => /is opening a random trump/.test(m.text)));
  await again.denied('game:play', { cardId: again.state.game.legal[0] }, /deal to finish/);
  await again.until((c) => c.state.dealClock.left === 0);
  await again.ok('game:play', { cardId: again.state.game.legal[0] });
});

// ADDED
test('bots wait for each deal animation before acting', async (t) => {
  const pause = { dealCardMs: 20, dealFlightMs: 100 };
  const { client } = await club(t, pause);
  const me = await client('Solo');
  await me.ok('room:create', { name: 'Solo' });
  for (const seat of [1, 2, 3]) await me.ok('room:bot', { seat });
  await me.ok('room:ready', { ready: true });
  const seen = [];
  me.socket.on('state', (s) => { if (s.game) seen.push({ at: Date.now(), g: s.game, left: s.dealClock.left }); });
  await me.ok('room:start');
  await me.until((c) => c.state?.game);
  await playRound([me]);
  // After each new deal, nothing else may happen until its animation has had time to finish.
  const progress = (g) => [g.deal.id, g.phase, g.trickNo, g.table.length].join(':');
  let deals = 0;
  for (let i = 0; i < seen.length; i++) {
    if (i && seen[i].g.deal.id === seen[i - 1].g.deal.id) continue;
    deals++;
    const { at, g, left } = seen[i];
    assert.ok(left >= g.deal.cards.length * pause.dealCardMs, 'the pause covers every card');
    const next = seen.slice(i + 1).find((x) => progress(x.g) !== progress(g));
    if (next) assert.ok(next.at - at >= left - 25, `something happened ${next.at - at} ms into a ${left} ms deal`);
  }
  assert.ok(deals >= 2, 'the first five and the rest');
});

test('after the target is reached, a unanimous vote starts a rematch in the same room', async (t) => {
  const { begin } = await club(t);
  const { ps, code } = await begin({ format: 'open', scoring: 'points', target: 1 });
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

// ADDED
test('spectators follow one player: only that hand, locked during a round, chosen again between rounds', async (t) => {
  const { begin, client } = await club(t);
  const { ps, code } = await begin();
  const w = await client('Watcher');
  await w.ok('room:join', { code, name: 'Watcher' });
  await w.until((c) => c.state?.game);
  assert.equal(w.state.watching, null);
  await ps[0].denied('room:watch', { seat: 1 }, /Players already/);
  await w.denied('room:watch', { seat: 9 }, /seat/i);
  // Trump chosen and all 13 cards dealt, so every hand is full.
  const caller = ps.find((p) => p.state.game.caller === p.state.seat);
  await caller.ok('game:trump', { choice: 'S' });
  await Promise.all(ps.map((p) => p.until((c) => c.state.game.phase === 'play' && c.state.game.hand.length === 13)));
  const seat = (caller.state.seat + 2) % 4; // not the caller, so not whoever is on turn
  await w.ok('room:watch', { seat }); // a first choice can be made mid-round
  await w.until((c) => c.state.watching === seat && c.state.watchLocked && c.state.game.hand.length === 13);
  assert.deepEqual(w.state.game.hand.map((c) => c.id), ps[seat].state.game.hand.map((c) => c.id));
  assert.deepEqual(w.state.game.legal, []);
  assert.equal(w.state.game.canReveal, false);
  const raw = JSON.stringify(w.log);
  for (const q of ps.filter((p) => p.state.seat !== seat)) for (const c of q.state.game.hand) assert.ok(!raw.includes(`"${c.id}"`), 'leaked card');
  await w.denied('game:play', { cardId: w.state.game.hand[0].id }, /Spectators/);
  await w.denied('room:watch', { seat: (seat + 1) % 4 }, /when this round ends/);
  // Leaving and coming back does not unlock it.
  await w.ok('room:leave');
  const back = await client('Watcher', w.session.token);
  await back.ok('room:join', { code, name: 'Watcher' });
  await back.until((c) => c.state?.watching === seat && c.state.watchLocked);
  await back.denied('room:watch', { seat: (seat + 1) % 4 }, /when this round ends/);
  // Between rounds the choice can change.
  await playRound(ps);
  await back.until((c) => c.state.game.phase === 'done' && !c.state.watchLocked);
  await back.ok('room:watch', { seat: (seat + 1) % 4 });
  await back.until((c) => c.state.watching === (seat + 1) % 4);
  // The lobby clears it, and the host can turn it off.
  await ps[0].ok('room:lobby');
  await back.until((c) => !c.state.game && c.state.watching === null);
  await back.denied('room:watch', { seat: 0 }, /once the game starts/);
  await ps[0].ok('room:settings', { spectatorCards: false });
  for (const p of ps) await p.ok('room:ready', { ready: true });
  await ps[0].ok('room:start');
  await back.until((c) => c.state.game);
  await back.denied('room:watch', { seat: 0 }, /turned off/);
});

// ADDED
test('players decide who follows their cards: anyone, ask first, or nobody', async (t) => {
  const { begin, client } = await club(t);
  const { ps, code } = await begin();
  const [w, v] = [await client('Wren'), await client('Vera')];
  for (const c of [w, v]) { await c.ok('room:join', { code, name: c.name }); await c.until((x) => x.state?.game); }
  await ps[1].denied('room:follow', { mode: 'secret' }, /Unknown/);
  // Nobody: refused, and anyone already following is dropped.
  await w.ok('room:watch', { seat: 1 });
  await w.until((x) => x.state.watching === 1);
  await ps[0].until((x) => x.state.spectators.some((p) => p.name === 'Wren' && p.watching === 1)); // everyone sees it
  await ps[1].ok('room:follow', { mode: 'hidden' });
  await w.until((x) => x.state.watching === null && x.got('tell', (m) => /hidden their cards/.test(m.text)));
  await v.denied('room:watch', { seat: 1 }, /keeps their cards private/);
  await ps[0].until((x) => x.state.seats[1].follow === 'hidden');
  // Ask first: the player sees the request; no cards until they agree.
  await ps[2].ok('room:follow', { mode: 'ask' });
  const r = await w.ok('room:watch', { seat: 2 });
  assert.equal(r.asked, true);
  await ps[2].until((x) => x.state.requests.some((q) => q.name === 'Wren'));
  await ps[0].until((x) => x.state.spectators.some((p) => p.name === 'Wren' && p.asking === 2 && p.watching === null));
  assert.equal(w.state.watching, null);
  await ps[1].denied('room:answer', { spectator: w.session.id, allow: true }, /gone/); // not theirs to answer
  await ps[2].ok('room:answer', { spectator: w.session.id, allow: false });
  await w.until((x) => x.got('tell', (m) => /rather keep their cards private/.test(m.text)));
  await w.denied('room:watch', { seat: 2 }, /ask again in a minute/);
  await v.ok('room:watch', { seat: 2 });
  await ps[2].until((x) => x.state.requests.some((q) => q.name === 'Vera'));
  await ps[2].ok('room:answer', { spectator: v.session.id, allow: true });
  await v.until((x) => x.state.watching === 2 && x.got('tell', (m) => /let you follow/.test(m.text)));
  assert.deepEqual(v.state.game.hand.map((c) => c.id), ps[2].state.game.hand.map((c) => c.id));
  assert.deepEqual(ps[2].state.requests, []);
  // Back to anyone: the waiting request is answered yes on its own.
  await ps[1].ok('room:follow', { mode: 'ask' });
  await w.ok('room:watch', { seat: 1 });
  await ps[1].until((x) => x.state.requests.length === 1);
  await ps[1].ok('room:follow', { mode: 'open' });
  await w.until((x) => x.state.watching === 1);
  await ps[3].denied('room:answer', { spectator: 'nobody', allow: true }, /gone/);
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
  room.match.hands[room.match.caller][0] = { id: 'S-A', s: 'S', r: 'A', n: 14 }; // CHANGED: with these two the bot calls a suit
  room.match.hands[room.match.caller][1] = { id: 'S-K', s: 'S', r: 'K', n: 13 };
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

test('calls: signals reach only their target, and leaving clears the call', async (t) => {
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
  // CHANGED: spectators can join the call too
  const rw = await watcher.ok('call:join', media);
  await a.ok('call:signal', { to: watcher.session.id, session: rw.session, data });
  await watcher.until((x) => x.got('call:signal', (s) => s.from === a.session.id));
  await watcher.ok('call:signal', { to: a.session.id, session: ra.session, data });
  await a.until((x) => x.got('call:signal', (s) => s.from === watcher.session.id));
  await b.ok('call:media', { mic: false, cam: true });
  await a.until((x) => x.state.call[b.session.id]?.cam === true);
  b.socket.disconnect();
  await a.until((x) => !x.state.call[b.session.id]);
  await a.ok('room:settings', { calls: false });
  await a.until((x) => Object.keys(x.state.call).length === 0);
  await a.denied('call:join', media, /turned calls off/);
});

// ADDED
test('calls: four spectators at most, never at a player\'s expense, also during a game', async (t) => {
  const { begin, client } = await club(t);
  const { ps, code } = await begin();
  const media = { mic: true, cam: false };
  const ws = [];
  for (let i = 0; i < 5; i++) {
    const w = await client(`W${i}`);
    await w.ok('room:join', { code, name: `W${i}` });
    ws.push(w);
  }
  for (const w of ws.slice(0, 4)) await w.ok('call:join', media);
  await ws[4].denied('call:join', media, /Only 4 spectators/);
  await ws[0].ok('call:join', media); // joining again (a new session) is not a fifth person
  for (const p of ps) await p.ok('call:join', media);
  await ws[1].ok('call:leave');
  await ws[4].ok('call:join', media);
  await ps[0].until((c) => Object.keys(c.state.call).length === 8);
});

// ADDED
test('team names: only members rename their own team, and everyone sees it', async (t) => {
  const { table, client } = await club(t);
  const { ps, code } = await table();
  const [a, b, c] = ps;
  const watcher = await client('Watcher');
  await watcher.ok('room:join', { code, name: 'Watcher' });
  await watcher.until((x) => x.state?.teams);
  assert.deepEqual(watcher.state.teams, ['Team 1', 'Team 2']);
  await watcher.denied('room:team', { name: 'Hackers' }, /team members/);
  await a.ok('room:team', { name: '  <Royal>  Tigers ' });
  await watcher.until((x) => x.state.teams[0] === 'Royal Tigers');
  await c.ok('room:team', { name: 'Lahore Lions' }); // the partner may change it too
  await b.denied('room:team', { name: 'lahore lions' }, /other team/);
  await b.denied('room:team', { name: 'Team 1' }, /other team/);
  await b.denied('room:team', { name: 7 }, /Invalid/);
  await b.ok('room:team', { name: 'x'.repeat(50) });
  await a.until((x) => x.state.teams[1] === 'x'.repeat(16));
  for (const p of ps) await p.ok('room:ready', { ready: true });
  await a.ok('room:start');
  await b.ok('room:team', { name: '' }); // also during a game; empty goes back to the plain name
  await a.until((x) => x.state.game && x.state.teams[1] === 'Team 2');
  assert.equal(a.state.teams[0], 'Lahore Lions');
});

// ADDED
test('a whole four-round match: each seat calls once, then the match is over (after a tie-break if drawn)', async (t) => {
  const { begin } = await club(t);
  const { ps } = await begin();
  const callers = [];
  for (let round = 1; round <= 5 && !ps[0].state.game.over; round++) {
    await playRound(ps);
    callers.push(ps[0].state.game.result.caller);
    if (ps[0].state.game.over) break;
    for (const p of ps) await p.ok('game:vote');
    await Promise.all(ps.map((p) => p.until((c) => c.state.game.round === round + 1)));
  }
  const g = ps[0].state.game;
  assert.deepEqual([...callers.slice(0, 4)].sort(), [0, 1, 2, 3]);
  assert.equal(g.over, true);
  assert.equal(callers.length, g.score.includes(2) && g.score.includes(3) ? 5 : 4);
  if (callers.length === 5) assert.equal(callers[4], null);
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

// ADDED
test('pats: each player pats with their own hand, everyone is told, spectators cannot, floods are refused', async (t) => {
  const { begin, client } = await club(t);
  const { ps, code } = await begin();
  const watcher = await client('Esha');
  await watcher.ok('room:join', { code, name: 'Esha' });
  await ps[2].ok('pat', { seat: 0 }); // any seat sent along is ignored: it is always the sender's own
  await Promise.all([...ps, watcher].map((c) => c.until((x) => x.got('pat', (p) => p.seat === 2 && p.from === ps[2].session.id))));
  await watcher.denied('pat', {}, /Only players/);
  const replies = await Promise.all(Array.from({ length: 20 }, () => ps[3].send('pat')));
  assert.ok(replies.some((r) => !r.ok && /Slow down/.test(r.error)));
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

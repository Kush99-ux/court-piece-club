import test from 'node:test';
import assert from 'node:assert/strict';
import { createDeck, shuffle } from '../server/cards.js';
import * as E from '../server/engine.js';
import { botAction } from '../server/bots.js';
import { mergeSettings, DEFAULT_SETTINGS } from '../server/settings.js';

const byId = Object.fromEntries(createDeck().map((c) => [c.id, c]));
const C = (id) => byId[id];
const play = (seat, id, live = true, down = false) => ({ seat, card: C(id), live, down });

/** A match in the play phase with chosen hands (arrays of card ids). */
function rig(hands, { settings = {}, trump = 'S', turn = 3, dealer = 0, ...rest } = {}) {
  const m = E.createMatch(settings, { dealer });
  E.startRound(m);
  Object.assign(m, { phase: 'play', trump, revealed: settings.mode !== 'hidden', turn, hands: hands.map((h) => h.map(C)), ...rest });
  return m;
}

/** Make `seat` win the next trick with card `id`. */
function win(m, seat, id = 'H-9') {
  const lower = createDeck().filter((c) => c.s === C(id).s && c.n < C(id).n);
  m.phase = 'play';
  m.table = [0, 1, 2, 3].filter((x) => x !== seat).map((x, i) => ({ seat: x, card: lower[i], live: m.revealed, down: false }));
  m.hands[seat] = [C(id)];
  m.turn = seat;
  E.playCard(m, seat, id);
  E.resolveTrick(m);
}
// CHANGED: these tests cover the open-ended format (courts, points, the traditional deal)
const fresh = (settings) => rig([[], [], [], []], { settings: { format: 'open', ...settings }, revealed: true });
const winMany = (m, seat, n = 7) => { for (let i = 0; i < n && m.phase !== 'done'; i++) win(m, seat); };

test('deck has 52 unique cards and no jokers', () => {
  assert.equal(new Set(createDeck().map((c) => c.id)).size, 52);
  assert.equal(createDeck().length, 52);
});

test('shuffle keeps every card, does not mutate, and is uniform', () => {
  const d = createDeck();
  const a = shuffle(d);
  assert.deepEqual(a.map((c) => c.id).sort(), d.map((c) => c.id).sort());
  assert.deepEqual(d, createDeck());
  assert.notDeepEqual(a, shuffle(d));
  const first = [0, 0, 0, 0];
  for (let i = 0; i < 8000; i++) first[shuffle([0, 1, 2, 3])[0]]++;
  for (const n of first) assert.ok(n > 1750 && n < 2250, `skewed: ${first}`);
});

// ADDED: balanced dealing
test('lopsided hands are rare in every kind of deal, but the cards stay random', () => {
  const longest = (hand) => Math.max(...['S', 'H', 'C', 'D'].map((x) => hand.filter((c) => c.s === x).length));
  const kinds = {
    anticlockwise: [{}, {}],
    clockwise: [{ direction: 'clockwise' }, {}],
    'hidden trump': [{ mode: 'hidden' }, {}],
    'random trump': [{}, { open: true }],
    'tie-break': [{}, { round: E.ROUNDS }],
  };
  const deals = 1500;
  for (const [name, [settings, { open, ...state }]] of Object.entries(kinds)) {
    let lopsided = 0;
    const aces = [0, 0, 0, 0]; // who gets the ace of spades
    const top = { S: 0, H: 0, C: 0, D: 0 }; // the suit of the first card dealt
    for (let i = 0; i < deals; i++) {
      const m = Object.assign(E.createMatch(settings, { dealer: i % 4 }), state);
      E.startRound(m);
      top[m.deal.steps[0].card.s]++;
      if (open) { E.openTrump(m, m.caller); E.pickTrump(m, m.caller, i % 3); }
      if (m.phase === 'trump') E.chooseTrump(m, m.caller, settings.mode === 'hidden' ? m.hands[m.caller][0].id : 'S');
      const hands = m.hands.map((h, seat) => (m.indicator && seat === m.caller ? [...h, m.indicator] : h));
      assert.equal(new Set(hands.flat().map((c) => c.id)).size, 52, 'every card is dealt once');
      assert.deepEqual(hands.map((h) => h.length), [13, 13, 13, 13]);
      if (Math.max(...hands.map(longest)) >= 6) lopsided++;
      aces[hands.findIndex((h) => h.some((c) => c.id === 'S-A'))]++;
    }
    // About 5% here; a plain shuffle gives about 57%.
    assert.ok(lopsided > 0 && lopsided < deals * 0.1, `${name}: ${lopsided} of ${deals} deals had six or more of a suit`);
    for (const n of [...aces, ...Object.values(top)]) assert.ok(n > 275 && n < 475, `${name} favours a seat or suit: ${aces} ${JSON.stringify(top)}`);
  }
});

// CHANGED: was 'deals five, then eight more after trump, for thirteen each' (five to everyone first).
test('deals five to the caller only, then the rest one by one after trump, for thirteen each', () => {
  const m = E.createMatch({}, { dealer: 0 });
  const deck = shuffle(createDeck());
  E.startRound(m, deck);
  assert.equal(m.caller, 3, 'anticlockwise: the caller sits on the dealer\'s right');
  assert.deepEqual(m.hands.map((h) => h.length), [0, 0, 0, 5], 'only the caller has cards while choosing trump');
  assert.deepEqual(m.hands[3].map((c) => c.id), deck.slice(0, 5).map((c) => c.id), 'the top five, in order');
  assert.deepEqual(m.deal.steps.map((d) => d.seat), [3, 3, 3, 3, 3]);
  E.chooseTrump(m, 3, 'H');
  assert.deepEqual(m.hands.map((h) => h.length), [13, 13, 13, 13]);
  assert.equal(new Set(m.hands.flat().map((c) => c.id)).size, 52);
  assert.deepEqual(m.deal.steps.map((d) => d.card.id), deck.slice(5).map((c) => c.id), 'one card at a time from the top');
  assert.equal(m.deck.length, 0);
  assert.equal(m.turn, 3);
});

// ADDED
/** The seat order expected for the second deal: 8 full rounds from the caller, then 5 without the caller. */
const expectedRest = (round) => [...Array(8).fill(round).flat(), ...Array(5).fill(round.slice(1)).flat()];

// ADDED
test('the second deal follows the direction of play, starting with the caller and skipping full hands', () => {
  const anti = E.createMatch({}, { dealer: 0 });
  E.startRound(anti);
  E.chooseTrump(anti, 3, 'S');
  assert.deepEqual(anti.deal.steps.map((d) => d.seat), expectedRest([3, 2, 1, 0]));

  const clock = E.createMatch({ direction: 'clockwise' }, { dealer: 0 });
  E.startRound(clock);
  assert.equal(clock.caller, 1);
  assert.deepEqual(clock.hands.map((h) => h.length), [0, 5, 0, 0]);
  E.chooseTrump(clock, 1, 'S');
  assert.deepEqual(clock.deal.steps.map((d) => d.seat), expectedRest([1, 2, 3, 0]));
});

// ADDED
test('Hidden Trump: the face-down card counts as one of the caller\'s thirteen', () => {
  const m = E.createMatch({ mode: 'hidden' }, { dealer: 0 });
  E.startRound(m);
  E.chooseTrump(m, 3, m.hands[3][0].id);
  assert.deepEqual(m.hands.map((h) => h.length), [13, 13, 13, 12]);
  assert.ok(m.indicator);
  assert.equal(m.deal.steps.length, 47);
  assert.deepEqual(m.deal.steps.map((d) => d.seat), expectedRest([3, 2, 1, 0]));
  assert.equal(new Set([...m.hands.flat(), m.indicator].map((c) => c.id)).size, 52);
});

// ADDED
test('the deal record shows each card only to its owner', () => {
  const m = E.createMatch({}, { dealer: 0 });
  E.startRound(m);
  const first = E.viewFor(m, 3).deal;
  assert.deepEqual([first.from, first.cards.length], [0, 5]);
  assert.deepEqual(first.cards.map((d) => d.card.id), m.hands[3].map((c) => c.id), 'the caller sees their own five');
  assert.ok(E.viewFor(m, 0).deal.cards.every((d) => d.seat === 3 && d.card === null), 'others see only who got a card');
  E.chooseTrump(m, 3, 'D');
  for (const seat of [0, 1, 2, 3, null]) {
    const { deal, counts } = E.viewFor(m, seat);
    assert.notEqual(deal.id, first.id, 'each deal has its own id');
    for (const d of deal.cards) assert.equal(d.card !== null, d.seat === seat);
    assert.deepEqual(counts, [13, 13, 13, 13]);
  }
});

test('clockwise setting reverses caller and turn order', () => {
  const m = E.createMatch({ direction: 'clockwise' }, { dealer: 0 });
  E.startRound(m);
  assert.equal(m.caller, 1);
  E.chooseTrump(m, 1, 'H');
  E.playCard(m, 1, m.hands[1][0].id);
  assert.equal(m.turn, 2);
});

test('trump selection: only the caller, once, with a real suit', () => {
  const m = E.createMatch();
  E.startRound(m);
  assert.throws(() => E.chooseTrump(m, 0, 'H'), /Only the trump caller/);
  assert.throws(() => E.chooseTrump(m, 3, 'X'), /valid suit/);
  assert.throws(() => E.playCard(m, 3, m.hands[3][0].id), /cannot be played/);
  E.chooseTrump(m, 3, 'H');
  assert.throws(() => E.chooseTrump(m, 3, 'S'), /not being chosen/);
});

// CHANGED: these replace the redeal test
for (const settings of [{}, { mode: 'double', direction: 'clockwise' }, { mode: 'hidden' }]) {
  test(`opening a random trump: five to the others, three unseen, then the rest: ${JSON.stringify(settings)}`, () => {
    const m = E.createMatch(settings, { dealer: 0 });
    const deck = shuffle(createDeck());
    E.startRound(m, deck);
    const caller = m.caller;
    const [a, b, c] = [1, 2, 3].map((k) => (caller + (settings.direction === 'clockwise' ? k : 4 - k)) % 4);
    const ids = (cards) => cards.map((x) => x.id);
    assert.deepEqual([0, 1, 2, 3].map((s) => E.viewFor(m, s).canOpen), [0, 1, 2, 3].map((s) => s === caller), 'always offered, to the caller only');
    assert.throws(() => E.openTrump(m, a), /Only the trump caller/);
    assert.throws(() => E.pickTrump(m, caller, 0), /no cards to open/);

    E.openTrump(m, caller);
    assert.deepEqual([m.phase, m.trump, m.turn], ['open', null, caller]);
    assert.deepEqual(m.deal.steps.map((d) => d.seat), [...Array(5).fill([a, b, c]).flat(), caller, caller, caller]);
    assert.deepEqual(m.hands.map((h) => h.length), [5, 5, 5, 5]);
    assert.deepEqual(ids(m.picks), ids(deck.slice(20, 23)), 'the next three cards of the deck');
    for (const seat of [0, 1, 2, 3, null]) {
      const v = E.viewFor(m, seat);
      const seen = JSON.stringify(v);
      assert.ok(m.picks.every((x) => !seen.includes(`"${x.id}"`)), 'nobody is sent the three cards, not even the caller');
      assert.deepEqual([v.picks, v.opened, v.trump, v.canOpen, v.deal.left], [3, null, null, false, 29]);
      assert.deepEqual(v.counts, [0, 1, 2, 3].map((s) => (s === caller ? 8 : 5)));
      assert.equal(v.hand.length, seat === null ? 0 : 5);
    }
    assert.throws(() => E.openTrump(m, caller), /not being chosen/);
    assert.throws(() => E.chooseTrump(m, caller, 'S'), /not being chosen/, 'no going back to calling a suit');
    assert.throws(() => E.playCard(m, caller, m.hands[caller][0].id), /cannot be played/);
    assert.throws(() => E.pickTrump(m, a, 0), /Only the trump caller/);
    for (const bad of [-1, 3, 1.5, '1', null, undefined, 'length']) assert.throws(() => E.pickTrump(m, caller, bad), /one of the three/);

    const { picks } = m;
    E.pickTrump(m, caller, 1);
    assert.deepEqual([m.phase, m.trump, m.revealed, m.turn, m.indicator], ['play', deck[21].s, true, caller, null]);
    assert.ok(picks.every((x) => m.hands[caller].includes(x)), 'the caller keeps all three');
    assert.deepEqual(m.hands.map((h) => h.length), [13, 13, 13, 13]);
    assert.equal(new Set(ids(m.hands.flat())).size, 52);
    assert.deepEqual(m.deal.steps.map((d) => d.seat), [...Array(5).fill([caller, a, b, c]).flat(), ...Array(3).fill([a, b, c]).flat()], 'the caller has eight already, so takes five more');
    for (const seat of [0, 1, 2, 3, null]) {
      const v = E.viewFor(m, seat);
      assert.deepEqual([v.trump, v.revealed, v.hiddenCard, v.picks, v.deal.kind], [deck[21].s, true, false, 0, 'opened'], 'everyone knows the trump');
      assert.deepEqual(v.opened, { index: 1, cards: seat === caller ? picks : null }, 'only the caller sees the cards');
      if (seat !== caller) assert.ok(picks.every((x) => !JSON.stringify(v).includes(`"${x.id}"`)));
    }
    assert.throws(() => E.pickTrump(m, caller, 0), /no cards to open/);
  });
}

test('nothing of an opened trump is left in the next round, and the tie-break does not offer it', () => {
  const m = E.createMatch({}, { dealer: 0 });
  E.startRound(m);
  E.openTrump(m, m.caller);
  E.pickTrump(m, m.caller, 2);
  winMany(m, 0, 13);
  E.startRound(m);
  assert.deepEqual([m.phase, m.picks, m.opened, m.trump], ['trump', null, null, null]);
  assert.ok(E.viewFor(m, m.caller).canOpen);
  Object.assign(m, { phase: 'done', round: 4 });
  E.startRound(m);
  assert.throws(() => E.openTrump(m, m.turn), /not being chosen/);
});

test('following suit and turn order are enforced; the winner leads', () => {
  const m = rig([['H-2', 'S-2'], ['C-3', 'S-3'], ['H-K', 'S-4'], ['H-5', 'D-5']]);
  assert.throws(() => E.playCard(m, 0, 'H-2'), /not your turn/);
  assert.throws(() => E.playCard(m, 3, 'H-K'), /do not hold/);
  E.playCard(m, 3, 'H-5');
  assert.throws(() => E.playCard(m, 2, 'S-4'), /follow suit/);
  E.playCard(m, 2, 'H-K');
  assert.deepEqual(E.legalCards(m, 1).map((c) => c.id), ['C-3', 'S-3'], 'void: any card, trumping optional');
  E.playCard(m, 1, 'S-3');
  E.playCard(m, 0, 'H-2');
  assert.equal(m.trickResult.winner, 1);
  assert.throws(() => E.playCard(m, 1, 'C-3'), /cannot be played/);
  E.resolveTrick(m);
  assert.equal(m.turn, 1);
});

test('trick winner: led suit, trump, over-trump and worthless discards', () => {
  const w = (t, ...p) => E.trickWinner(p, t).seat;
  assert.equal(w('S', play(0, 'H-9'), play(1, 'H-10'), play(2, 'D-A'), play(3, 'H-2')), 1);
  assert.equal(w('S', play(0, 'H-A'), play(1, 'S-2'), play(2, 'H-K'), play(3, 'S-3')), 3);
  assert.equal(w('S', play(0, 'S-9'), play(1, 'S-J'), play(2, 'H-A'), play(3, 'S-2')), 1);
});

test('hidden trump: cards played before the reveal have no trump power', () => {
  const w = (t, ...p) => E.trickWinner(p, t).seat;
  assert.equal(w('D', play(0, 'C-A', false), play(1, 'D-6', false), play(2, 'D-3'), play(3, 'C-2')), 2);
  assert.equal(w('D', play(0, 'C-A', false), play(1, 'D-6', false), play(2, 'C-3', false), play(3, 'C-2', false)), 0);
  assert.equal(w('D', play(0, 'D-A', false), play(1, 'H-6'), play(2, 'D-3'), play(3, 'D-2')), 0, 'trump was led');
});

test('Single Sir: the first seven tricks end the round as a court', () => {
  const m = fresh({});
  winMany(m, 3);
  assert.equal(m.phase, 'done');
  assert.ok(m.result.court && !m.result.goon);
  assert.deepEqual(m.score, [0, 1]);
  assert.equal(m.dealer, 2, 'caller side court: the dealer\'s partner deals');
});

test('Single Sir: an ordinary win scores no court; dealer rotation', () => {
  const m = fresh({});
  win(m, 0);
  winMany(m, 3);
  assert.deepEqual(m.result.tricks, [1, 7]);
  assert.deepEqual([m.result.court, m.score, m.streak], [false, [0, 0], [0, 1]]);
  assert.equal(m.dealer, 0, 'callers won: same dealer');
  const n = fresh({});
  win(n, 1);
  winMany(n, 0);
  assert.equal(n.dealer, 3, 'dealer side won: deal passes right');
});

test('seven consecutive rounds make a court and reset the streak', () => {
  const run = (settings) => { const m = fresh(settings); m.streak = [0, 6]; win(m, 0); winMany(m, 3); return m; };
  const m = run({});
  assert.deepEqual([m.result.streakCourt, m.score, m.streak], [true, [0, 1], [0, 0]]);
  assert.deepEqual(run({ streakCourt: false }).score, [0, 0]);
});

test('bavney: all thirteen count 52; a failed attempt keeps the court', () => {
  const m = fresh({ bavney: true });
  winMany(m, 3, 13);
  assert.deepEqual([m.result.bavney, m.score], [true, [0, 52]]);
  const f = fresh({ bavney: true });
  winMany(f, 3, 8);
  assert.equal(f.phase, 'play');
  win(f, 0);
  assert.deepEqual([f.phase, f.score], ['done', [0, 1]]);
});

test('points scoring: 1/3 for the callers, 2/4 for the opponents, up to a target', () => {
  const score = (seat, loseFirst) => {
    const m = fresh({ scoring: 'points' });
    if (loseFirst) win(m, (seat + 1) % 4);
    winMany(m, seat);
    return m.score[seat % 2];
  };
  assert.deepEqual([score(3, true), score(3, false), score(0, true), score(0, false)], [1, 3, 2, 4]);
  const m = fresh({ scoring: 'points', target: 3 });
  winMany(m, 1);
  assert.deepEqual([m.over, m.winner], [true, 1]);
  assert.throws(() => E.startRound(m), /cannot start/);
});

test('Double Sir: only the same player winning twice running collects the pile', () => {
  const m = fresh({ mode: 'double' });
  const now = () => [m.taken[0], m.pile];
  win(m, 0); win(m, 2);
  assert.deepEqual(now(), [0, 2], 'partners do not combine');
  win(m, 2);
  assert.deepEqual(now(), [3, 0]);
  win(m, 2);
  assert.deepEqual(now(), [3, 1], 'a new pile needs two fresh wins');
  win(m, 2);
  assert.deepEqual(now(), [5, 0]);
});

test('Double Sir: trick thirteen takes the rest; goon court value is configurable', () => {
  for (const goonCourts of [3, 10]) {
    const m = fresh({ mode: 'double', goonCourts });
    for (let i = 0; i < 13; i++) win(m, i % 4);
    assert.deepEqual([m.taken, m.result.goon, m.score], [[13, 0], true, [goonCourts, 0]]);
  }
});

test('Double Sir: play continues past seven while a sweep is possible', () => {
  const m = fresh({ mode: 'double' });
  winMany(m, 3, 8);
  assert.equal(m.phase, 'play');
  win(m, 0); win(m, 0);
  assert.deepEqual([m.phase, m.result.court], ['done', false]);
});

test('Double Sir optional limits: first two, eleven and twelve, aces', () => {
  const a = fresh({ mode: 'double', noFirstTwo: true });
  win(a, 0); win(a, 0);
  assert.equal(a.pile, 2);
  win(a, 0);
  assert.equal(a.taken[0], 3);
  const b = fresh({ mode: 'double', noLate: true });
  for (let i = 0; i < 10; i++) win(b, i % 4);
  win(b, 3); win(b, 3);
  assert.equal(b.pile, 12);
  const c = fresh({ mode: 'double', noAces: true });
  win(c, 0, 'H-A'); win(c, 0, 'C-A');
  assert.equal(c.pile, 2);
  win(c, 0, 'C-K');
  assert.equal(c.taken[0], 3);
});

test('Hidden Trump: the hidden card stays private until revealed', () => {
  const m = E.createMatch({ mode: 'hidden' });
  E.startRound(m);
  assert.throws(() => E.chooseTrump(m, 3, 'H'), /your own cards/);
  const id = m.hands[3][0].id;
  E.chooseTrump(m, 3, id);
  assert.equal(m.hands[3].length, 12);
  for (const seat of [0, 1, 2, null]) {
    const v = E.viewFor(m, seat);
    assert.deepEqual([v.trump, v.indicator, v.counts[3]], [null, null, 13]);
    assert.ok(!JSON.stringify(v).includes(`"${id}"`));
  }
  assert.equal(E.viewFor(m, 3).indicator.id, id);
});

test('Hidden Trump: a void player may ask, and must then trump', () => {
  const m = rig([['S-2', 'D-9'], ['H-3', 'C-3'], ['S-9', 'D-4'], ['H-5']], { settings: { mode: 'hidden' }, indicator: C('S-K') });
  assert.ok(E.canReveal(m, 3), 'the caller may reveal when leading');
  E.playCard(m, 3, 'H-5');
  E.revealTrump(m, 2);
  assert.throws(() => E.playCard(m, 2, 'D-4'), /must play a trump/);
  E.playCard(m, 2, 'S-9');
  assert.ok(m.hands[3].some((c) => c.id === 'S-K'), 'the hidden card returns to its owner');
  assert.throws(() => E.revealTrump(m, 1), /cannot ask/);
  E.playCard(m, 1, 'H-3');
  E.playCard(m, 0, 'D-9');
  assert.equal(m.trickResult.winner, 2);
});

test('Hidden Trump: no asking while able to follow, or when another player leads', () => {
  const hands = [['H-2'], ['H-3'], ['H-9', 'S-9'], ['H-5']];
  const m = rig(hands, { settings: { mode: 'hidden' }, indicator: C('S-K') });
  E.playCard(m, 3, 'H-5');
  assert.throws(() => E.revealTrump(m, 2), /cannot ask/);
  const lead = rig(hands, { settings: { mode: 'hidden' }, indicator: C('S-K'), turn: 2 });
  assert.throws(() => E.revealTrump(lead, 2), /cannot ask/);
});

test('Hidden Trump: a caller with only the hidden card left reveals and plays it', () => {
  const m = rig([['H-2'], ['H-3'], ['H-9'], []], { settings: { mode: 'hidden' }, indicator: C('S-2'), turn: 0, trickNo: 13, taken: [6, 6] });
  E.playCard(m, 0, 'H-2');
  assert.deepEqual([m.turn, m.revealed], [3, true]);
  E.playCard(m, 3, 'S-2'); E.playCard(m, 2, 'H-9'); E.playCard(m, 1, 'H-3');
  assert.equal(m.trickResult.winner, 3);
});

test('Hidden Rung piles: face-down discards, and collecting needs a post-reveal win', () => {
  const settings = { mode: 'hidden', hiddenPiles: 'double' };
  const m = rig([['H-2'], ['H-3'], ['H-9'], ['C-5', 'C-6']], { settings, indicator: C('S-K'), turn: 0 });
  E.playCard(m, 0, 'H-2');
  E.playCard(m, 3, 'C-5');
  assert.ok(!JSON.stringify(E.viewFor(m, 1)).includes('C-5'));
  assert.ok(JSON.stringify(E.viewFor(m, 3)).includes('C-5'));
  const n = fresh(settings);
  n.revealed = false;
  winMany(n, 0, 3);
  n.revealed = true;
  win(n, 0);
  assert.equal(n.pile, 4, 'the previous win came before the reveal');
  win(n, 0);
  assert.equal(n.taken[0], 5);
});

// ---- ADDED: four-round matches ----

/** Plays one round that `team` wins, after `loseFirst` tricks for the other side. Returns the caller. */
function roundFor(m, team, { drawn = 'H', loseFirst = 1 } = {}) {
  E.startRound(m, undefined, drawn);
  const { caller } = m;
  if (caller !== null) E.chooseTrump(m, caller, 'S');
  winMany(m, 1 - team, loseFirst);
  winMany(m, team);
  assert.equal(m.phase, 'done');
  return caller;
}

test('four rounds: everyone calls trump once, in the direction of play, whoever wins', () => {
  for (const [direction, order] of [['anticlockwise', [3, 2, 1, 0]], ['clockwise', [1, 2, 3, 0]]]) {
    const m = E.createMatch({ direction }, { dealer: 0 });
    const callers = [1, 1, 0, 1].map((team) => {
      const { dealer } = m;
      const caller = roundFor(m, team);
      assert.equal(caller, E.nextSeat(m, dealer), 'the player next to the dealer calls');
      return caller;
    });
    assert.deepEqual(callers, order);
    assert.deepEqual([m.over, m.winner, m.score], [true, 1, [1, 3]]);
    assert.throws(() => E.startRound(m), /cannot start/);
  }
});

test('four rounds: all four are played, and a court still counts as one round', () => {
  const m = E.createMatch({ scoring: 'points' }, { dealer: 2 });
  for (let i = 0; i < 3; i++) { roundFor(m, 0, { loseFirst: 0 }); assert.equal(m.over, false); }
  assert.deepEqual([m.result.court, m.result.points, m.score], [true, 1, [3, 0]]);
  roundFor(m, 1);
  assert.deepEqual([m.over, m.winner, m.score], [true, 0, [3, 1]], 'the winner of the last round can lose the match');
});

for (const mode of ['single', 'double', 'hidden']) {
  test(`a 2-2 draw goes to a tie-break with random trump and the next player leading: ${mode}`, () => {
    const m = E.createMatch({ mode }, { dealer: 0 });
    for (const team of [0, 1, 1, 0]) {
      E.startRound(m);
      E.chooseTrump(m, m.caller, mode === 'hidden' ? m.hands[m.caller][0].id : 'S');
      m.revealed = true;
      winMany(m, 1 - team, 1);
      winMany(m, team, 13);
    }
    assert.deepEqual([m.over, m.score], [false, [2, 2]]);
    E.startRound(m, undefined, 'D');
    assert.deepEqual([m.phase, m.tieBreak, m.trump, m.revealed, m.caller, m.turn], ['play', true, 'D', true, null, 3]);
    assert.deepEqual(m.hands.map((h) => h.length), [13, 13, 13, 13]);
    assert.deepEqual(m.deal.steps.slice(0, 5).map((d) => d.seat), [3, 2, 1, 0, 3]);
    for (const seat of [0, 1, 2, 3, null]) {
      const v = E.viewFor(m, seat);
      assert.deepEqual([v.trump, v.hiddenCard, v.canReveal, v.canOpen, v.counts], ['D', false, false, false, [13, 13, 13, 13]]);
    }
    const calls = m.stats.map((s) => s.calls);
    winMany(m, 0, 13);
    assert.deepEqual([m.over, m.winner, m.score, m.round], [true, 0, [3, 2], 5]);
    assert.deepEqual([m.result.caller, m.result.goon, m.result.tieBreak], [null, false, true]);
    assert.deepEqual(m.stats.map((s) => s.calls), calls, 'nobody called the tie-break');
  });
}

test('the tie-break suit is really random', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const m = E.createMatch();
    m.round = 4; m.score = [2, 2];
    E.startRound(m);
    seen.add(m.trump);
  }
  assert.equal(seen.size, 4);
});

test('settings reject unknown keys, bad values and prototype keys', () => {
  for (const bad of [{ mode: 'nope' }, { constructor: 1 }, JSON.parse('{"__proto__":1}'), [], null]) {
    assert.equal(mergeSettings(DEFAULT_SETTINGS, bad), null);
  }
  assert.equal(mergeSettings(DEFAULT_SETTINGS, { mode: 'double' }).mode, 'double');
});

for (const settings of [
  { mode: 'single' }, { mode: 'single', bavney: true }, { mode: 'single', scoring: 'points' },
  { mode: 'double' }, { mode: 'double', noFirstTwo: true, noLate: true, noAces: true, direction: 'clockwise' },
  { mode: 'hidden' }, { mode: 'hidden', hiddenPiles: 'double' },
]) {
  test(`200 bot rounds hold every invariant: ${JSON.stringify(settings)}`, () => {
    let opens = 0; // ADDED
    let m = E.createMatch({ format: 'open', ...settings }); // CHANGED: open format first, then four-round matches
    for (let r = 0; r < 200; r++) {
      if (r >= 100 && (r === 100 || m.over)) m = E.createMatch(settings, { dealer: r % 4 }); // ADDED
      E.startRound(m);
      let steps = 0;
      while (m.phase !== 'done') {
        assert.ok(++steps < 400, 'round must finish');
        if (m.phase === 'trick') { E.resolveTrick(m); continue; }
        // CHANGED: bots do not open a trump in Hidden Trump, so it is done for them in some rounds there
        const a = m.phase === 'trump' && settings.mode === 'hidden' && r % 3 === 0 ? { type: 'open' } : botAction(E.viewFor(m, m.turn), m.turn, m.settings);
        if (m.phase === 'trump') assert.deepEqual(m.hands.map((h) => h.length > 0), [0, 1, 2, 3].map((i) => i === m.caller)); // ADDED
        if (a.type === 'trump') { E.chooseTrump(m, m.turn, a.choice); assert.deepEqual(E.viewFor(m, null).counts, [13, 13, 13, 13]); } // CHANGED: also checks thirteen each
        else if (a.type === 'open') { E.openTrump(m, m.turn); opens++; } // CHANGED: replaces the redeal
        else if (a.type === 'pick') { E.pickTrump(m, m.turn, a.index); assert.deepEqual(E.viewFor(m, null).counts, [13, 13, 13, 13]); }
        else if (a.type === 'reveal') E.revealTrump(m, m.turn);
        else E.playCard(m, m.turn, a.cardId);
        if (m.phase === 'play' && !m.table.length) assert.equal(m.taken[0] + m.taken[1] + m.pile, m.trickNo - 1);
      }
      assert.ok(Math.max(...m.result.tricks) >= 7);
    }
    assert.ok(opens > 0 && opens < 200, `both ways of choosing trump were played (${opens} opened)`); // ADDED
  });
}

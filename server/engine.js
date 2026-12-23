/**
 * Court Piece rules engine. No networking and no timers: the caller owns both.
 * Seats are 0..3, clockwise round the table; seats 0+2 are team 0 and seats 1+3 are team 1.
 * Every mutation validates first and throws GameError without touching state when illegal.
 */
import crypto from 'node:crypto'; // ADDED: for the tie-break's random trump
import { createDeck, dealOdds, shuffle, SUITS } from './cards.js'; // CHANGED: + dealOdds
import { DEFAULT_SETTINGS } from './settings.js';

export class GameError extends Error {}
const fail = (m) => { throw new GameError(m); };
export const teamOf = (seat) => seat % 2;
const emptyTeamStats = () => ({ rounds: 0, tricks: 0, courts: 0, bavneys: 0, calls: 0, callsWon: 0 });

/** Whose winning counts are pile-based ("sir" collected only by two wins in a row)? */
export const usesPiles = (s) => s.mode === 'double' || (s.mode === 'hidden' && s.hiddenPiles === 'double');

export function createMatch(settings = {}, { dealer = 0 } = {}) {
  return {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    dealer,
    round: 0,
    phase: 'idle',
    score: [0, 0],
    streak: [0, 0],
    stats: [emptyTeamStats(), emptyTeamStats()],
    history: [],
    over: false,
    winner: null,
    dealNo: 0, // ADDED: counts deals in this match, so each deal record has its own id
    tieBreak: false, // ADDED: true in the deciding round after a 2-2 draw
    deal: null, // ADDED: the latest deal, card by card: { id, steps: [{ seat, card }] }
  };
}

export const ROUNDS = 4; // ADDED: rounds in a four-round match, one trump call for each player
export const isFour = (m) => m.settings.format === 'four'; // ADDED

export const nextSeat = (m, seat) => (seat + (m.settings.direction === 'clockwise' ? 1 : 3)) % 4;

// ADDED: starts a new deal record. Clients animate the deal from it, in this exact order.
// kind: 'first' (the caller's five, or a whole tie-break), 'open' (five to the others and three unseen cards for
// the caller), 'opened' (the rest, after one of those three was turned over) or 'rest' (after a suit was called).
function newDeal(m, kind) { // CHANGED: + kind
  m.dealNo++;
  m.deal = { id: m.dealNo, kind, from: m.dealer, steps: [] };
}

// ADDED: one card from the top of the deck to one seat, recorded in the deal.
function dealCard(m, seat) {
  const card = m.deck.shift();
  m.hands[seat].push(card);
  m.deal.steps.push({ seat, card });
}

// ADDED: a clean table for a new deal (this used to be part of dealFive). `starter` acts first.
function clearTable(m, deck, starter) {
  m.deck = deck;
  m.caller = starter;
  m.turn = starter;
  m.hands = [[], [], [], []];
  Object.assign(m, {
    phase: 'trump', trump: null, revealed: false, indicator: null, mustTrump: null,
    table: [], trickNo: 1, taken: [0, 0], wonBy: [0, 0, 0, 0], pile: 0,
    prevWin: null, sweptSeven: null, lastTrick: null, trickResult: null, result: null,
    picks: null, opened: null, // ADDED: opening a random trump: the three unseen cards, then { cards, index }
  });
}

// CHANGED: only the trump caller gets five cards, one at a time. The others get nothing until trump is chosen.
function dealFive(m, deck) {
  clearTable(m, deck, nextSeat(m, m.dealer));
  newDeal(m, 'first'); // CHANGED: + kind
  for (let i = 0; i < 5; i++) dealCard(m, m.caller);
}

// ADDED: the tie-break after a 2-2 draw. Nobody calls: trump is drawn at random and shown to everyone, all
// 52 cards are dealt, and the next player in the direction of play leads.
function dealTieBreak(m, deck, trump) {
  const starter = nextSeat(m, m.dealer);
  clearTable(m, deck, starter);
  Object.assign(m, { caller: null, trump, revealed: true, phase: 'play' });
  dealRest(m, 'first', starter); // 'first': the deck is shuffled before it, like any new round
}

// CHANGED: replaces give(). After trump, the rest of the deck goes out one card at a time round the table in
// the direction of play, starting with the caller and skipping anyone who already holds 13. In Hidden Trump
// the caller's face-down card counts as one of their 13.
function dealRest(m, kind = 'rest', starter = m.caller) { // CHANGED: + kind, starter (for the tie-break)
  newDeal(m, kind);
  const held = (seat) => m.hands[seat].length + (seat === m.caller && m.indicator ? 1 : 0);
  let seat = starter;
  while (m.deck.length) {
    if (held(seat) < 13) dealCard(m, seat);
    seat = nextSeat(m, seat);
  }
}

// ADDED: a shuffled deck that usually gives everyone a reasonable spread of suits. Each shuffle is dealt out on
// copies of the match with the real dealing code, and lopsided deals are mostly shuffled again (see dealOdds).
// The caller may call a suit or open one at random, and the cards go out differently, so both must be reasonable.
// The whole deck is settled here, before the caller sees a card, so what the caller does never changes it.
function balancedDeck(m) {
  const trial = (deck, deal) => {
    const t = { ...m }; // dealing only replaces fields, so the real match is untouched
    deal(t, deck.slice());
    return dealOdds(t.hands);
  };
  const called = (t, deck) => { dealFive(t, deck); dealRest(t); };
  const opened = (t, deck) => { dealFive(t, deck); dealOpen(t); takePicks(t); dealRest(t); };
  for (;;) {
    const deck = shuffle(createDeck());
    const odds = m.tieBreak ? trial(deck, (t, d) => dealTieBreak(t, d, null)) : trial(deck, called) * trial(deck, opened);
    if (crypto.randomInt(1e6) < odds * 1e6) return deck;
  }
}

export function startRound(m, deck, drawn = SUITS[crypto.randomInt(SUITS.length)]) { // CHANGED: + drawn, the tie-break's trump; no deck given = a balanced one
  if (!['idle', 'done'].includes(m.phase) || m.over) fail('A round cannot start now');
  m.round++;
  m.tieBreak = isFour(m) && m.round > ROUNDS; // ADDED
  const cards = deck ? deck.slice() : balancedDeck(m); // CHANGED: after tieBreak is set, which decides how the cards go out
  if (m.tieBreak) dealTieBreak(m, cards, drawn); // ADDED
  else dealFive(m, cards);
}

// ADDED: opening a random trump (this replaces the redeal). Instead of calling a suit, the caller may ask for
// it: the other three get five cards each, then three cards go to the caller that nobody has seen, not even them.
// They pick one of the three, its suit is trump for everyone to see, and they keep all three.
export const PICKS = 3;

function dealOpen(m) {
  newDeal(m, 'open');
  for (let i = 0, seat = m.caller; i < 5 * 4; i++) {
    seat = nextSeat(m, seat);
    if (seat !== m.caller) dealCard(m, seat);
  }
  m.picks = m.deck.slice(0, PICKS);
  m.deck = m.deck.slice(PICKS);
  for (const card of m.picks) m.deal.steps.push({ seat: m.caller, card, pick: true });
}

function takePicks(m) {
  m.hands[m.caller].push(...m.picks);
  m.picks = null;
}

export const canOpen = (m, seat) => m.phase === 'trump' && seat === m.caller;

export function openTrump(m, seat) {
  if (m.phase !== 'trump') fail('Trump is not being chosen now');
  if (!canOpen(m, seat)) fail('Only the trump caller may open a trump');
  dealOpen(m);
  m.phase = 'open';
}

/** Turns over one of the three unseen cards. In Hidden Trump too, the trump is then face up for the whole round. */
export function pickTrump(m, seat, index) {
  if (m.phase !== 'open') fail('There are no cards to open now');
  if (seat !== m.caller) fail('Only the trump caller may open a trump');
  if (!Number.isInteger(index) || index < 0 || index >= PICKS) fail('Choose one of the three cards');
  m.opened = { cards: m.picks, index };
  m.trump = m.picks[index].s;
  m.revealed = true;
  takePicks(m);
  dealRest(m, 'opened');
  m.phase = 'play';
  m.turn = m.caller;
}

/** choice is a suit in open modes; in Hidden Trump it is the id of the card placed face down. */
export function chooseTrump(m, seat, choice) {
  if (m.phase !== 'trump') fail('Trump is not being chosen now');
  if (seat !== m.caller) fail('Only the trump caller may choose trump');
  if (m.settings.mode === 'hidden') {
    const i = m.hands[seat].findIndex((c) => c.id === choice);
    if (i < 0) fail('Choose one of your own cards');
    [m.indicator] = m.hands[seat].splice(i, 1);
    m.trump = m.indicator.s;
  } else {
    if (!SUITS.includes(choice)) fail('Choose a valid suit');
    m.trump = choice;
    m.revealed = true;
  }
  dealRest(m); // CHANGED: was two batches of four for everyone
  m.phase = 'play';
  m.turn = m.caller;
}

const leadSuit = (m) => m.table[0]?.card.s ?? null;
const canFollow = (m, seat) => m.hands[seat].some((c) => c.s === leadSuit(m));

export function canReveal(m, seat) {
  if (m.phase !== 'play' || m.revealed || m.turn !== seat) return false;
  if (!m.table.length) return seat === m.caller;
  return !canFollow(m, seat);
}

function doReveal(m, seat) {
  m.revealed = true;
  m.hands[m.caller].push(m.indicator);
  m.indicator = null;
  m.mustTrump = seat;
}

export function revealTrump(m, seat) {
  if (!canReveal(m, seat)) fail('You cannot ask for the trump now');
  doReveal(m, seat);
}

export function legalCards(m, seat) {
  if (m.phase !== 'play' || m.turn !== seat) return [];
  const hand = m.hands[seat];
  const lead = leadSuit(m);
  const follow = lead ? hand.filter((c) => c.s === lead) : [];
  if (follow.length) return follow;
  if (m.mustTrump === seat) {
    const trumps = hand.filter((c) => c.s === m.trump);
    if (trumps.length) return trumps;
  }
  return hand;
}

/**
 * Plays carry `live`: whether trump was face up when the card was played. In Hidden Trump a card of
 * the trump suit played before the reveal has no trump power (unless that suit was led).
 */
export function trickWinner(table, trump) {
  const lead = table[0].card.s;
  const rank = ({ card, live, down }) => {
    if (down) return 0;
    if (card.s === trump && live && lead !== trump) return 100 + card.n;
    return card.s === lead ? card.n : 0;
  };
  return table.reduce((best, p) => (rank(p) > rank(best) ? p : best));
}

export function playCard(m, seat, cardId) {
  if (m.phase !== 'play') fail('Cards cannot be played now');
  if (seat !== m.turn) fail('It is not your turn');
  const card = m.hands[seat].find((c) => c.id === cardId);
  if (!card) fail('You do not hold that card');
  if (!legalCards(m, seat).includes(card)) {
    fail(leadSuit(m) && canFollow(m, seat) ? 'You must follow suit' : 'You must play a trump');
  }
  // Hidden Rung: the caller discards face down so the hidden suit is not given away.
  const down = m.settings.mode === 'hidden' && usesPiles(m.settings) && !m.revealed
    && seat === m.caller && m.table.length > 0 && card.s !== leadSuit(m);

  m.hands[seat] = m.hands[seat].filter((c) => c !== card);
  m.table.push({ seat, card, live: m.revealed, down });
  m.mustTrump = null;
  if (m.table.length < 4) {
    m.turn = nextSeat(m, seat);
    forceIndicator(m);
  } else finishTrick(m);
}

/** On trick 13 the caller has only the face-down card left, so it is revealed and played. */
function forceIndicator(m) {
  if (!m.revealed && m.indicator && m.turn === m.caller && !m.hands[m.caller].length) doReveal(m, m.caller);
}

function mayCollect(m, win) {
  const s = m.settings;
  const n = m.trickNo;
  if (n === 13) return true;
  if (!m.prevWin || m.prevWin.seat !== win.seat) return false;
  if (s.mode === 'hidden') return n >= 3 && n <= 11 && m.prevWin.live;
  if (s.noFirstTwo && n === 2) return false;
  if (s.noLate && n === 12) return false;
  if (s.noAces && m.prevWin.card.n === 14 && win.card.n === 14) return false;
  return true;
}

function finishTrick(m) {
  const win = trickWinner(m.table, m.trump);
  const team = teamOf(win.seat);
  m.wonBy[win.seat]++;
  let collected = 1;
  if (usesPiles(m.settings)) {
    m.pile++;
    collected = 0;
    if (mayCollect(m, win)) {
      collected = m.pile;
      m.pile = 0;
    }
    m.prevWin = collected ? null : win;
  }
  m.taken[team] += collected;
  if (!usesPiles(m.settings) && m.trickNo === 7 && m.taken[team] === 7) m.sweptSeven = team;
  m.trickResult = { winner: win.seat, collected };
  m.lastTrick = { no: m.trickNo, plays: m.table, winner: win.seat, collected };
  m.turn = null;
  m.phase = 'trick';
}

function roundDecided(m) {
  if (m.trickNo === 13) return true;
  const [a, b] = m.taken;
  if (a < 7 && b < 7) return false;
  // A side on 7+ with the other on nil can still go for all thirteen.
  const sweepAlive = Math.min(a, b) === 0;
  if (usesPiles(m.settings)) return !sweepAlive;
  return !(m.settings.bavney && sweepAlive);
}

/** Clears a completed trick once clients have had time to see it. */
export function resolveTrick(m) {
  if (m.phase !== 'trick') fail('There is no trick to clear');
  const { winner } = m.trickResult;
  const done = roundDecided(m);
  m.table = [];
  m.trickResult = null;
  if (done) return finishRound(m);
  m.trickNo++;
  m.turn = winner;
  m.phase = 'play';
  forceIndicator(m);
}

function finishRound(m) {
  const s = m.settings;
  const team = m.taken[0] > m.taken[1] ? 0 : 1;
  const other = 1 - team;
  const four = isFour(m); // ADDED
  const callerTeam = m.caller === null ? null : teamOf(m.caller); // CHANGED: nobody calls in a tie-break
  const callersWon = team === callerTeam;
  const bavney = !usesPiles(s) && m.taken[team] === 13;
  // Single Sir: a court is the first seven tricks. Pile games: all thirteen tricks.
  // The opponents may take later tricks in a bavney attempt; the court was already earned.
  const dealCourt = usesPiles(s) ? m.taken[team] === 13 : m.sweptSeven === team;
  const goon = dealCourt && !callersWon && callerTeam !== null; // CHANGED: no goon court in a tie-break

  m.streak[team]++;
  m.streak[other] = 0;
  const streakCourt = !four && s.scoring === 'courts' && s.streakCourt && !dealCourt && m.streak[team] >= 7;
  let points;
  if (four) points = 1; // ADDED: the score is simply rounds won; courts are an honour here
  else if (s.scoring === 'points') points = callersWon ? (dealCourt ? 3 : 1) : (dealCourt ? 4 : 2);
  else if (bavney) points = 52;
  else if (goon && usesPiles(s)) points = s.goonCourts;
  else points = dealCourt || streakCourt ? 1 : 0;
  const streakAtEnd = m.streak[team];
  if (dealCourt || streakCourt) m.streak = [0, 0];
  m.score[team] += points;

  const oldDealer = m.dealer;
  if (four || !callersWon) m.dealer = nextSeat(m, m.dealer); // CHANGED: in a four-round match the deal always moves on, so everyone calls once
  else if (dealCourt || streakCourt) m.dealer = (m.dealer + 2) % 4;

  for (const t of [0, 1]) m.stats[t].tricks += m.taken[t];
  m.stats[team].rounds++;
  m.stats[team].courts += dealCourt || streakCourt ? (!four && s.scoring === 'courts' ? points : 1) : 0; // CHANGED: + four
  m.stats[team].bavneys += bavney ? 1 : 0;
  if (callerTeam !== null) m.stats[callerTeam].calls++; // CHANGED: + check
  if (callersWon) m.stats[callerTeam].callsWon++;

  m.result = {
    round: m.round, tieBreak: m.tieBreak, team, tricks: m.taken.slice(), wonBy: m.wonBy.slice(), trump: m.trump,
    caller: m.caller, callersWon, dealer: oldDealer, nextDealer: m.dealer,
    court: dealCourt, streakCourt, goon, bavney, points, streak: streakAtEnd, score: m.score.slice(),
  };
  m.history.push(m.result);
  if (m.history.length > 100) m.history.shift();
  m.revealed = true;
  m.indicator = null;
  m.turn = null;
  m.phase = 'done';
  // CHANGED: a four-round match ends after round four, or after the tie-break if that left it 2-2
  if (four ? m.round >= ROUNDS && m.score[0] !== m.score[1] : s.target > 0 && m.score[team] >= s.target) {
    m.over = true;
    m.winner = four && m.score[other] > m.score[team] ? other : team; // the last round's winner may have lost the match
  }
  m.result.nextCaller = nextSeat(m, m.dealer); // ADDED: who calls (or, in a tie-break, leads) next
}

/** What one seat (or a spectator, seat = null) is allowed to know. */
export function viewFor(m, seat) {
  if (m.phase === 'idle') return null;
  const mine = seat !== null && seat !== undefined;
  const knowsTrump = m.revealed || (mine && seat === m.caller);
  const mask = (p) => (p.down && !m.revealed && p.seat !== seat
    ? { seat: p.seat, card: null, down: true, live: false }
    : { seat: p.seat, card: p.card, down: !!p.down, live: p.live });
  return {
    round: m.round, rounds: isFour(m) ? ROUNDS : null, tieBreak: m.tieBreak, phase: m.phase, dealer: m.dealer, caller: m.caller, turn: m.turn,
    trump: knowsTrump ? m.trump : null, revealed: m.revealed,
    hiddenCard: !!m.indicator, indicator: mine && seat === m.caller ? m.indicator : null,
    hand: mine ? m.hands[seat] : [],
    legal: mine ? legalCards(m, seat).map((c) => c.id) : [],
    canReveal: mine && canReveal(m, seat), canOpen: mine && canOpen(m, seat), // CHANGED: canOpen replaces canRedeal
    // ADDED: opening a random trump. Nobody is sent the three cards before one is picked. Afterwards the caller sees
    // all three and everyone else only which one was picked (its suit is the trump).
    picks: m.picks?.length ?? 0,
    opened: m.opened && { index: m.opened.index, cards: mine && seat === m.caller ? m.opened.cards : null },
    counts: m.hands.map((h, i) => h.length + (i === m.caller ? (m.indicator ? 1 : 0) + (m.picks?.length ?? 0) : 0)), // CHANGED: + picks
    table: m.table.map(mask), trickNo: m.trickNo, trickResult: m.trickResult,
    lastTrick: m.lastTrick && { ...m.lastTrick, plays: m.lastTrick.plays.map(mask) },
    taken: m.taken, wonBy: m.wonBy, pile: m.pile, usesPiles: usesPiles(m.settings),
    score: m.score, streak: m.streak, stats: m.stats, history: m.history, result: m.result,
    over: m.over, winner: m.winner,
    // ADDED: the deal order, so clients can animate it. Everyone sees which seat got each card; only the
    // owner sees which card it was. `from` is the dealer's seat, where the cards fly from.
    // CHANGED: + kind, + left (cards in the deck once this deal is out); an unseen card (pick) is shown to nobody.
    deal: m.deal && {
      id: m.deal.id,
      kind: m.deal.kind,
      from: m.deal.from,
      left: m.deck.length,
      cards: m.deal.steps.map((d) => ({ seat: d.seat, card: mine && d.seat === seat && !d.pick ? d.card : null, ...(d.pick && { pick: true }) })),
    },
  };
}

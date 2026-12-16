// ADDED: whole file. How the cards in your hand are ordered, as a pure function (no React), so it can be
// tested on its own (see test/handOrder.test.js).
//
// Rules:
// 1. Base suit cycle: Hearts, Spades, Diamonds, Clubs (red and black alternate).
// 2. If you know the trump suit and hold some, trump goes leftmost. Otherwise the first suit is the first
//    one you hold, going round the cycle from Hearts. (In Hidden Trump only the caller knows the trump
//    before it is revealed; the server already sends `trump: null` to everyone else.)
// 3. Each next suit is one you hold whose colour differs from the suit before it, taking the first such
//    suit going round the cycle from the suit before it. Only when no suit of the other colour is left do
//    two suits of the same colour sit side by side.
// 4. Within a suit: Ace high down to 2.

export const SUIT_CYCLE = ['H', 'S', 'D', 'C'];
const red = (s) => s === 'H' || s === 'D';

/** The order of the suits you hold. */
export function suitOrder(suits, trump = null) {
  const held = SUIT_CYCLE.filter((s) => suits.includes(s));
  if (!held.length) return [];
  const order = [held.includes(trump) ? trump : held[0]];
  while (order.length < held.length) {
    const prev = order.at(-1);
    const from = SUIT_CYCLE.indexOf(prev);
    const round = [1, 2, 3].map((k) => SUIT_CYCLE[(from + k) % 4]).filter((s) => held.includes(s) && !order.includes(s));
    order.push(round.find((s) => red(s) !== red(prev)) ?? round[0]);
  }
  return order;
}

/** Your hand in display order. Cards are { s: 'H', n: 2..14 }. Does not change the array it is given. */
export function handOrder(hand, trump = null) {
  const order = suitOrder([...new Set(hand.map((c) => c.s))], trump);
  return hand.slice().sort((a, b) => order.indexOf(a.s) - order.indexOf(b.s) || b.n - a.n);
}

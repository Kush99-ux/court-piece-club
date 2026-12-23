import crypto from 'node:crypto';

export const SUITS = ['S', 'H', 'C', 'D'];
export const SUIT_NAMES = { S: 'Spades', H: 'Hearts', C: 'Clubs', D: 'Diamonds' }; // ADDED
export const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];

/** A card is { id: 'S-10', s: 'S', r: '10', n: 10 } where n runs 2..14 (ace high). */
export function createDeck() {
  return SUITS.flatMap((s) => RANKS.map((r, i) => ({ id: `${s}-${r}`, s, r, n: i + 2 })));
}

/** Fisher-Yates driven by the operating system's secure random source. */
export function shuffle(deck, randomInt = crypto.randomInt) {
  const d = deck.slice();
  for (let i = d.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// ADDED: how readily a hand is accepted, by the length of its longest suit. Lower a number to see such hands
// less often; 0 rules them out. A hand of 13 always has a suit of at least four.
const HAND_ODDS = { 4: 1, 5: 0.7, 6: 0.07, 7: 0.007 };
const LONGER_ODDS = 0.001; // eight or more

/**
 * ADDED: the chance (0..1) that a deal of four full hands is kept rather than shuffled again. A plain fair
 * shuffle gives somebody six or more of one suit in over half of all deals, which feels wrong at the table.
 * Only suit lengths count, never which suit or which player, so no suit and no seat is favoured.
 */
export function dealOdds(hands) {
  return hands.reduce((odds, hand) => {
    const longest = Math.max(...SUITS.map((s) => hand.filter((c) => c.s === s).length));
    return odds * (HAND_ODDS[longest] ?? LONGER_ODDS);
  }, 1);
}

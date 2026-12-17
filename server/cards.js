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

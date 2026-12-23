/** Bots decide from viewFor(seat) only: they see exactly what a person in that seat sees. */
import { SUITS } from './cards.js';
import { PICKS, trickWinner } from './engine.js'; // CHANGED: + PICKS

const low = (cards) => cards.reduce((a, b) => (b.n < a.n ? b : a));
const high = (cards) => cards.reduce((a, b) => (b.n > a.n ? b : a));

export function botAction(view, seat, settings) {
  const { hand } = view;
  if (view.phase === 'trump') {
    const weight = (s) => hand.filter((c) => c.s === s).reduce((t, c) => t + 10 + Math.max(0, c.n - 9), 0);
    const suit = SUITS.reduce((a, b) => (weight(b) > weight(a) ? b : a));
    // ADDED: with only two low cards in the best suit, a random trump is no worse. Not in Hidden Trump, where opening
    // it would give the secret away.
    const best = hand.filter((c) => c.s === suit);
    if (view.canOpen && settings.mode !== 'hidden' && best.length < 3 && best.every((c) => c.n < 11)) return { type: 'open' };
    return { type: 'trump', choice: settings.mode === 'hidden' ? low(hand.filter((c) => c.s === suit)).id : suit };
  }
  if (view.phase === 'open') return { type: 'pick', index: Math.floor(Math.random() * PICKS) }; // ADDED
  const legal = hand.filter((c) => view.legal.includes(c.id));
  const known = view.revealed ? view.trump : null;
  const plays = view.table.filter((p) => p.card);
  if (!plays.length) {
    const aces = legal.filter((c) => c.n === 14 && c.s !== known);
    if (aces.length) return { type: 'play', cardId: aces[0].id };
    const plain = legal.filter((c) => c.s !== known);
    return { type: 'play', cardId: low(plain.length ? plain : legal).id };
  }
  const best = trickWinner(plays, known);
  const partnerWinning = best.seat % 2 === seat % 2;
  if (view.canReveal && !partnerWinning) return { type: 'reveal' };
  const cheap = () => {
    const plain = legal.filter((c) => c.s !== known);
    return low(plain.length ? plain : legal);
  };
  if (partnerWinning && (plays.length === 3 || best.card.n >= 12)) return { type: 'play', cardId: cheap().id };
  const winners = legal.filter((c) => trickWinner([...plays, { seat, card: c, live: view.revealed }], known).seat === seat);
  if (!winners.length) return { type: 'play', cardId: cheap().id };
  const lead = plays[0].card.s;
  const pick = plays.length === 3 || winners[0].s !== lead ? low(winners) : high(winners);
  return { type: 'play', cardId: pick.id };
}

import { memo } from 'react';
import { handOrder } from './handOrder.js'; // ADDED

const PATHS = {
  S: 'M50 6C58 24 90 40 90 62C90 75 80 82 70 82C62 82 56 78 53 71C54 82 58 89 65 94L35 94C42 89 46 82 47 71C44 78 38 82 30 82C20 82 10 75 10 62C10 40 42 24 50 6Z',
  H: 'M50 92C22 66 7 50 7 31C7 17 18 8 30 8C39 8 46 13 50 22C54 13 61 8 70 8C82 8 93 17 93 31C93 50 78 66 50 92Z',
  D: 'M50 4C60 22 72 37 86 50C72 63 60 78 50 96C40 78 28 63 14 50C28 37 40 22 50 4Z',
  C: 'M50 6A21 21 0 0 1 66 41A21 21 0 1 1 54 68C54 80 58 89 65 94L35 94C42 89 46 80 46 68A21 21 0 1 1 34 41A21 21 0 0 1 50 6Z',
};
export const SUIT_NAMES = { S: 'Spades', H: 'Hearts', D: 'Diamonds', C: 'Clubs' };
const RANK_NAMES = { J: 'Jack', Q: 'Queen', K: 'King', A: 'Ace' };
export const cardName = (c) => `${RANK_NAMES[c.r] ?? c.r} of ${SUIT_NAMES[c.s]}`;
export const isRed = (s) => s === 'H' || s === 'D';

export const Suit = ({ s, className = '' }) => (
  <svg className={`suit ${isRed(s) ? 'red' : 'black'} ${className}`} viewBox="0 0 100 100" role="img" aria-label={SUIT_NAMES[s]}><path d={PATHS[s]} /></svg>
);

// CHANGED: the hand-drawn faces (pips and court figures) are replaced by the public-domain Byron Knoll deck,
// served as small WebP images from client/public/cards (made by scripts/build-cards.mjs). The browser picks
// the 240px file on normal and 2x screens and the 480px file on sharper ones.
const fileOf = (card) => `${card.r}${card.s}`;
const SIZES = '104px'; // cards are never wider than about 104 CSS pixels
const srcSetOf = (card) => `/cards/240/${fileOf(card)}.webp 240w, /cards/480/${fileOf(card)}.webp 480w`;

export const CardFace = memo(function CardFace({ card }) {
  return (
    <img className={`face ${isRed(card.s) ? 'red' : 'black'}`} src={`/cards/240/${fileOf(card)}.webp`} srcSet={srcSetOf(card)}
      sizes={SIZES} alt={cardName(card)} draggable={false} decoding="async" />
  );
});

/** ADDED: loads every card image when the app opens, so nothing pops in during the first deal. */
export function preloadCards() {
  const ranks = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  for (const s of ['S', 'H', 'C', 'D']) {
    for (const r of ranks) {
      const img = new Image();
      img.decoding = 'async';
      img.sizes = SIZES; // same srcset and sizes as CardFace, so the browser caches the file it will use
      img.srcset = srcSetOf({ r, s });
      img.src = `/cards/240/${r}${s}.webp`;
      img.decode?.().catch(() => {});
    }
  }
}

export const CardBack = ({ className = '' }) => <div className={`card back ${className}`} role="img" aria-label="Face-down card" />; // CHANGED: + role (the look is all CSS)
export const Card = ({ card, className = '', style }) => (card
  ? <div className={`card ${className}`} style={style}><CardFace card={card} /></div>
  : <CardBack className={className} />);

// CHANGED: the hand order lives in handOrder.js (trump first, colours alternating, Ace high).
export const sortHand = (hand, trump = null) => handOrder(hand, trump);

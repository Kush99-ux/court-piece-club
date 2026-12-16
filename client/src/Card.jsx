import { memo } from 'react';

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

const [L, M, R] = [32, 50, 68];
const PIPS = {
  2: [[M, 30], [M, 110]],
  3: [[M, 30], [M, 70], [M, 110]],
  4: [[L, 30], [R, 30], [L, 110], [R, 110]],
  5: [[L, 30], [R, 30], [M, 70], [L, 110], [R, 110]],
  6: [[L, 30], [R, 30], [L, 70], [R, 70], [L, 110], [R, 110]],
  7: [[L, 30], [R, 30], [M, 50], [L, 70], [R, 70], [L, 110], [R, 110]],
  8: [[L, 30], [R, 30], [M, 50], [L, 70], [R, 70], [M, 90], [L, 110], [R, 110]],
  9: [[L, 28], [R, 28], [L, 56], [R, 56], [M, 70], [L, 84], [R, 84], [L, 112], [R, 112]],
  10: [[L, 28], [R, 28], [M, 42], [L, 56], [R, 56], [L, 84], [R, 84], [M, 98], [L, 112], [R, 112]],
};
const Pip = ({ s, x, y, size, flip }) => (
  <path d={PATHS[s]} transform={`translate(${x} ${y}) ${flip ? 'rotate(180)' : ''} scale(${size / 100}) translate(-50 -50)`} />
);

/** Half of a court card; drawn twice, the second time turned round. */
function CourtHalf({ s, r }) {
  const ink = isRed(s) ? '#b3202e' : '#1d2a3f';
  const robe = isRed(s) ? '#1f5c48' : '#a8323a';
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      <path d="M24 70C25 57 36 52 43 50L57 50C64 52 75 57 76 70Z" fill={robe} stroke="#2a2118" strokeWidth="1" />
      <path d="M43 50L50 70L57 50Z" fill="#efcf7e" stroke="#2a2118" strokeWidth=".8" />
      <path d="M29 70C30 63 35 58 40 55M71 70C70 63 65 58 60 55" fill="none" stroke="#efcf7e" strokeWidth="1.6" />
      {r === 'Q' && <path d="M38 31C32 40 34 50 39 55L61 55C66 50 68 40 62 31Z" fill="#6d4022" />}
      {r === 'J' && <path d="M39 31C36 37 37 44 40 47L60 47C63 44 64 37 61 31Z" fill="#b98236" />}
      <path d="M41 33C41 45 45 51 50 51C55 51 59 45 59 33Z" fill="#f3d9bb" stroke="#2a2118" strokeWidth=".8" />
      {r === 'K' && <path d="M41 41C42 54 47 58 50 58C53 58 58 54 59 41C56 45 53 44 50 44C47 44 44 45 41 41Z" fill="#6b625a" />}
      <path d="M44.5 38.5h3M52.5 38.5h3" stroke="#2a2118" strokeWidth="1.1" />
      <path d="M47.7 47h4.6" stroke="#a3343a" strokeWidth="1.1" />
      {r === 'K' && <path d="M38 33L36 19L43 26L50 16L57 26L64 19L62 33Z" fill="#e0b552" stroke="#2a2118" strokeWidth=".9" />}
      {r === 'Q' && <path d="M38 32C38 25 43 21 50 21C57 21 62 25 62 32Z M50 21V16" fill="#e0b552" stroke="#2a2118" strokeWidth=".9" />}
      {r === 'J' && <path d="M36 33C37 23 46 20 64 23L62 33Z" fill={ink} stroke="#2a2118" strokeWidth=".9" />}
      {r === 'J' && <path d="M60 24C66 18 68 18 71 20" fill="none" stroke="#e0b552" strokeWidth="2" />}
      {r !== 'J' && [42, 50, 58].map((x) => <circle key={x} cx={x} cy="29.5" r="1.4" fill={ink} />)}
    </g>
  );
}

export const CardFace = memo(function CardFace({ card }) {
  const { s, r } = card;
  const court = 'JQK'.includes(r);
  return (
    <svg className={`face ${isRed(s) ? 'red' : 'black'}`} viewBox="0 0 100 140" role="img" aria-label={cardName(card)}>
      {[0, 180].map((turn) => (
        <g key={turn} transform={`rotate(${turn} 50 70)`}>
          <text x="13.5" y="22" textAnchor="middle" className="index" textLength={r === '10' ? 18 : undefined}>{r}</text>
          <Pip s={s} x={13.5} y={34} size={15} />
        </g>
      ))}
      {r === 'A' && <Pip s={s} x={50} y={70} size={s === 'S' ? 58 : 44} />}
      {PIPS[r]?.map(([x, y]) => <Pip key={`${x}-${y}`} s={s} x={x} y={y} size={19} flip={y > 70} />)}
      {court && (
        <>
          <rect x="24" y="14" width="52" height="112" rx="2" className="frame" />
          {[0, 180].map((turn) => (
            <g key={turn} transform={`rotate(${turn} 50 70)`}><CourtHalf s={s} r={r} /><Pip s={s} x={31.5} y={23} size={11} /></g>
          ))}
        </>
      )}
    </svg>
  );
});

export const CardBack = ({ className = '' }) => <div className={`card back ${className}`} aria-label="Face-down card" />;
export const Card = ({ card, className = '', style }) => (card
  ? <div className={`card ${className}`} style={style}><CardFace card={card} /></div>
  : <CardBack className={className} />);

const ORDER = { S: 0, H: 1, C: 2, D: 3 };
export const sortHand = (hand) => hand.slice().sort((a, b) => ORDER[a.s] - ORDER[b.s] || b.n - a.n);

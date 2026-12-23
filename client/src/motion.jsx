// ADDED: whole file. Card animations built on Motion (https://motion.dev). Only transform and opacity
// are animated, so the browser can run them on the graphics card and they stay smooth on phones.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { animate, AnimatePresence, motion, useAnimate, useMotionValue, useReducedMotion, useTransform } from 'motion/react';
import { CardBack, CardFace, cardName, Suit } from './Card.jsx'; // CHANGED: + cardName, Suit

/**
 * Follows the server's deal clock. Card i leaves the dealer at t0 + i * cardMs and lands flightMs later,
 * the same timing the server waits for. Returns how many cards of the latest deal have landed.
 * A player who joins mid-deal sees the cards already dealt straight away and watches the rest.
 */
export function useDeal(state) {
  const g = state.game;
  const deal = g?.deal;
  const key = deal ? `${g.round}:${deal.id}` : null;
  const runRef = useRef(null);
  if (key && runRef.current?.key !== key) {
    const { left = 0, cardMs = 0, flightMs = 0, leadMs = 0 } = state.dealClock ?? {}; // CHANGED: + leadMs (the shuffle)
    const n = deal.cards.length;
    const total = leadMs + n * cardMs + flightMs;
    // t0 = when the first card leaves the deck, in this device's clock (after the shuffle). -Infinity: already finished.
    runRef.current = { key, n, cardMs, flightMs, leadMs, kind: deal.kind, from: deal.from, t0: left > 0 ? state.receivedAt - (total - left) + leadMs : -Infinity };
  }
  const run = key ? runRef.current : null;
  const [now, setNow] = useState(Date.now);

  let landed = 0;
  if (run) {
    if (run.t0 === -Infinity) landed = run.n;
    else if (!run.cardMs) landed = now >= run.t0 + run.flightMs ? run.n : 0;
    else landed = Math.min(run.n, Math.max(0, Math.floor((now - run.t0 - run.flightMs) / run.cardMs) + 1));
  }

  // ADDED: the three cards of a random trump are being turned over; the rest of the deck goes out after that
  const opening = run?.kind === 'opened' && now < run.t0;

  useEffect(() => {
    if (!run || landed >= run.n) return undefined;
    const next = opening ? run.t0 : run.t0 + landed * run.cardMs + run.flightMs; // when the next card lands
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()) + 5);
    return () => clearTimeout(t);
  }, [run, landed, opening]); // CHANGED: + opening

  const pending = run ? deal.cards.slice(landed) : [];
  return {
    run,
    animated: !!run && run.t0 !== -Infinity,
    dealing: !!run && landed < run.n,
    opening, // ADDED
    pendingPicks: pending.filter((d) => d.pick).length, // ADDED: unseen cards still on their way to the middle
    // cards still in the air: not yet in a hand or a card count
    pendingCount: (seat) => pending.filter((d) => d.seat === seat).length,
    pendingIds: new Set(pending.filter((d) => d.card).map((d) => d.card.id)),
    // CHANGED: + the three opened cards, which join the caller's hand as the deal goes on
    dealtIds: new Set(run && run.t0 !== -Infinity ? [...deal.cards.map((d) => d.card), ...(run.kind === 'opened' ? g.opened?.cards ?? [] : [])].filter(Boolean).map((c) => c.id) : []),
  };
}

const centre = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

const DECK_TILT = -4; // ADDED: the centre deck sits slightly turned

/**
 * CHANGED: the cards now fly from the top of the deck in the centre (they used to start at the dealer's
 * seat), one at a time in the server's order, along a slight curve: sideways movement eases out while the
 * forward movement eases in. Each card lifts off the felt mid-flight (it grows a little and a bigger shadow
 * fades in under it). Your own cards turn face up on the way to your hand; other players get face-down backs.
 * With "reduce motion" there is no flight at all: cards simply appear in hands and counts as they are dealt.
 * Mount with key={run.key}.
 */
export function DealLayer({ run, cards, me }) {
  const reduce = useReducedMotion(); // ADDED
  const [start] = useState(Date.now);
  const [spots, setSpots] = useState(null);
  useLayoutEffect(() => {
    const seatEl = (s) => document.querySelector(`[data-seat="${s}"]`);
    const hand = document.querySelector('.hand');
    const from = document.querySelector('[data-deck-top]') ?? seatEl(run.from); // CHANGED: from the centre deck
    if (!from) return;
    const to = [0, 1, 2, 3].map((s) => {
      const el = s === me && hand ? hand : seatEl(s);
      return el ? centre(el) : centre(from);
    });
    const size = from.offsetWidth || 1;
    const picks = [...document.querySelectorAll('[data-pick]')].map((el) => ({ ...centre(el), scale: el.offsetWidth / size })); // ADDED: where the unseen cards lie, and how big
    setSpots({ from: centre(from), to, picks });
  }, [run, me]);
  if (reduce || !spots || run.t0 === -Infinity) return null; // CHANGED: + reduce

  const now = Date.now();
  return (
    <div className="deal-layer" aria-hidden="true">
      {cards.map((d, i) => {
        const leave = run.t0 + i * run.cardMs;
        if (leave + run.flightMs <= now) return null; // landed already
        const pick = d.pick && spots.picks[i - cards.findIndex((c) => c.pick)]; // ADDED
        const to = pick || spots.to[d.seat];
        const mine = !!d.card;
        const base = { delay: Math.max(0, leave - start) / 1000, duration: run.flightMs / 1000 };
        const lift = { ...base, times: [0, 0.45, 1], ease: 'easeOut' };
        return (
          <motion.div key={i} className="deal-card" style={{ left: spots.from.x, top: spots.from.y }}
            initial={{ x: 0, y: 0, opacity: 0, scale: 1, rotate: DECK_TILT }}
            animate={{ x: to.x - spots.from.x, y: to.y - spots.from.y, opacity: 1, scale: [1, 1.16, pick ? pick.scale : mine ? 1 : 0.55], rotate: 0 }}
            transition={{
              x: { ...base, ease: [0.25, 0.7, 0.45, 1] }, // CHANGED: different easing on each axis gives a curve
              y: { ...base, ease: [0.55, 0.15, 0.6, 1] },
              scale: lift,
              rotate: { ...base, ease: 'easeOut' },
              opacity: { ...base, duration: 0.05 },
            }}>
            <motion.div className="fly-shadow" initial={{ opacity: 0 }} animate={{ opacity: [0, 0.9, 0] }} transition={lift} />{/* ADDED */}
            {mine
              ? <FlipCard faceUp front={<div className="card"><CardFace card={d.card} /></div>} back={<CardBack />} initialFaceUp={false} transition={{ ...base, ease: [0.3, 0.6, 0.3, 1] }} />
              : <CardBack />}
          </motion.div>
        );
      })}
    </div>
  );
}

/**
 * ADDED: the face-down deck in the exact centre of the felt. It is one card back with stacked edge layers
 * (offset shadows) so it looks thick, and it gets thinner as each card leaves it. It stays while the caller
 * chooses trump (47 cards) and disappears once the last card has been dealt. It keeps its own clock, so only
 * this small piece redraws as cards leave.
 * CHANGED: `rest` is how many cards stay in the deck after this deal (the server says). `away` fades the deck out
 * while the three cards of a random trump lie in its place.
 */
export function CentreDeck({ run, rest, away }) {
  const [now, setNow] = useState(Date.now);
  const n = run?.n ?? 0;
  let gone = 0; // cards that have left the deck in the current deal
  if (run) {
    if (run.t0 === -Infinity) gone = n;
    else if (!run.cardMs) gone = now >= run.t0 ? n : 0;
    else gone = Math.min(n, Math.max(0, Math.floor((now - run.t0) / run.cardMs) + 1));
  }
  useEffect(() => {
    if (!run || run.t0 === -Infinity || gone >= n) return undefined;
    const next = run.t0 + gone * run.cardMs; // when the next card leaves
    const t = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()) + 2);
    return () => clearTimeout(t);
  }, [run, gone, n]);

  const left = rest + n - gone; // CHANGED: works for every kind of deal
  if (!run || left <= 0) return null;
  const layers = Math.max(1, Math.round((left / 52) * 12));
  const edges = Array.from({ length: layers }, (_, i) => `${((i + 1) * 0.3).toFixed(1)}px ${((i + 1) * 0.7).toFixed(1)}px 0 ${i % 2 ? '#cfc5ae' : '#efe7d4'}`);
  return (
    <div className={`deck-spot ${away ? 'away' : ''}`} role="img" aria-hidden={away} aria-label={`Deck, ${left} ${left === 1 ? 'card' : 'cards'}`}>
      <div className="deck" style={{ rotate: `${DECK_TILT}deg` }}>
        <div className="deck-edges" style={{ boxShadow: [...edges, `0 ${layers + 6}px 16px rgba(0, 0, 0, 0.5)`].join(', ') }} />
        <div className="deck-top" data-deck-top><CardBack /></div>
      </div>
      <p className="deck-label">Deck · {left} {left === 1 ? 'card' : 'cards'}</p>
    </div>
  );
}

/**
 * ADDED: opening a random trump. Three cards nobody has seen lie face down in the middle and the caller taps one.
 * Then all three turn over for the caller, who keeps them; everyone else sees only the suit of the picked one.
 * `waiting` is how many of the three are still flying in. Each place exists from the start of the deal, so the
 * flying cards know where to land.
 */
export function TrumpOpen({ game: g, waiting, mine, canPick, onPick }) {
  const [tapped, setTapped] = useState(null);
  const tap = async (i) => {
    if (!canPick || tapped !== null) return;
    setTapped(i);
    const reply = await onPick(i);
    if (!reply?.ok) setTapped(null);
  };
  const Tag = mine ? motion.button : motion.div;
  return (
    <motion.div className={`open-trump ${canPick && tapped === null ? 'ready' : ''}`} role="group" aria-label="Three unseen cards"
      exit={{ opacity: 0, y: mine ? 60 : 0, scale: 0.85, transition: { duration: 0.28, ease: 'easeIn' } }}>
      {[0, 1, 2].map((i) => {
        const chosen = (g.opened?.index ?? tapped) === i;
        const card = g.opened?.cards?.[i];
        const up = !!card || (!!g.opened && chosen);
        const front = card ? <div className={`card ${chosen ? 'trump-card' : ''}`}><CardFace card={card} /></div>
          : up ? <div className="card suit-card trump-card"><Suit s={g.trump} /></div> : <CardBack />;
        return (
          <Tag key={i} data-pick={i} className="open-card" style={{ visibility: i < 3 - waiting ? 'visible' : 'hidden' }}
            {...(mine ? { type: 'button', 'aria-disabled': !canPick, 'aria-label': card ? cardName(card) : `Unseen card ${i + 1} of 3`, onClick: () => tap(i) } : {})}
            initial={false} animate={{ y: chosen ? -14 : 0 }} whileHover={canPick && tapped === null ? { y: -8 } : undefined}
            transition={{ duration: 0.25, ease: 'easeOut' }}>
            <FlipCard faceUp={up} front={front} back={<CardBack />} />
          </Tag>
        );
      })}
    </motion.div>
  );
}

/** A card with two sides that turns over in 3D when faceUp changes (rotateY is a transform). */
export function FlipCard({ faceUp, front, back, initialFaceUp, transition, className = '' }) {
  return (
    <div className={`flip ${className}`}>
      <motion.div className="flip-inner"
        initial={{ rotateY: (initialFaceUp ?? faceUp) ? 0 : 180 }}
        animate={{ rotateY: faceUp ? 0 : 180 }}
        transition={transition ?? { duration: 0.65, ease: [0.3, 0.7, 0.3, 1] }}>
        <div className="flip-face">{front}</div>
        <div className="flip-face flip-back">{back}</div>
      </motion.div>
    </div>
  );
}

/** A number that counts up (or down) to its new value and gives a short pulse when it changes. */
export function CountUp({ value, as = 'b', className = '' }) {
  const reduce = useReducedMotion();
  const shown = useMotionValue(value);
  const rounded = useTransform(shown, (v) => Math.round(v));
  const [scope, animateScope] = useAnimate();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return undefined; }
    if (reduce) { shown.set(value); return undefined; }
    const counting = animate(shown, value, { duration: 0.6, ease: 'easeOut' });
    animateScope(scope.current, { scale: [1, 1.3, 1] }, { duration: 0.45, ease: 'easeOut' });
    return () => counting.stop();
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const Tag = motion[as];
  return <Tag ref={scope} className={`count ${className}`}>{rounded}</Tag>;
}

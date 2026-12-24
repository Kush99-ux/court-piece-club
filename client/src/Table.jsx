import { useEffect, useLayoutEffect, useRef, useState } from 'react'; // CHANGED: + useLayoutEffect
import { animate, AnimatePresence, motion, useReducedMotion } from 'motion/react'; // ADDED (CHANGED: + animate, useReducedMotion)
import { Card, CardBack, CardFace, cardName, sortHand, Suit, SUIT_NAMES } from './Card.jsx';
import { CentreDeck, CountUp, DealLayer, FlipCard, TrumpOpen, useDeal } from './motion.jsx'; // ADDED (CHANGED: + CentreDeck, TrumpOpen)
import { celebrate } from './celebrate.js'; // ADDED
import { Icon, IconButton, Modal, PrefButtons, Segmented, TeamNameForm, toggleFullscreen, useCountdown } from './ui.jsx'; // CHANGED: + Segmented, Icon
import { CallBar, CallWatchers, Face } from './CallUi.jsx';
import { ChatPanel, HistoryPanel, roundLabel, StatsPanel } from './Panels.jsx';
import { MusicPanel } from './Music.jsx';
import { FOLLOW_OPTIONS, MODES, Rules } from './rules.jsx'; // CHANGED: + FOLLOW_OPTIONS
import { setPref, usePrefs } from './store.js';
import { playDeal, playSound } from './sound.js'; // CHANGED: + playDeal

// Seats are numbered clockwise, so the seat after yours is on your left.
const PLACES = ['bottom', 'left', 'top', 'right'];
// ADDED: who to cheer for. The winner of the last round can still lose a four-round match.
const winnerOf = (g) => (g.over ? g.winner : g.result.team);

function useTableSounds(state) {
  const before = useRef(null);
  useEffect(() => {
    const g = state.game;
    const old = before.current;
    before.current = g;
    if (!old) return;
    if (g.table.length > old.table.length) playSound('place'); // CHANGED: a card landing on the felt
    if (!g.table.length && old.table.length === 4) playSound('sweep'); // CHANGED: the trick is collected (with the slide)
    if (g.revealed && !old.revealed) playSound('trump');
    if (g.phase === 'done' && old.phase !== 'done') playSound(state.seat === null || state.seat % 2 === winnerOf(g) ? 'win' : 'lose');
    else if (g.turn === state.seat && state.seat !== null && old.turn !== g.turn) playSound('turn');
  }, [state]);
}

// ADDED: confetti in the winning team's colour when a round ends in a court or a bavney, or the match is won.
function useCelebrations(state) {
  const before = useRef(state.game?.phase);
  useEffect(() => {
    const g = state.game;
    const was = before.current;
    before.current = g.phase;
    if (g.phase !== 'done' || was === 'done' || was === undefined) return;
    const r = g.result;
    if (r.court || r.streakCourt || r.bavney || g.over) celebrate(winnerOf(g), r.bavney || g.over);
  }, [state]);
}

// ADDED: hand layout in JavaScript (it used to be CSS), so Motion can spring each card to its spot.
const SPRING = { type: 'spring', stiffness: 520, damping: 32, mass: 0.8 };

/** CHANGED: width of the hand area and the card width the CSS asks for (read from a hidden probe). */
function useHandSize(ref) {
  const [size, setSize] = useState({ width: 0, pref: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const pref = el.querySelector('.hand-probe')?.offsetWidth || 0;
      setSize((s) => (s.width === el.clientWidth && s.pref === pref ? s : { width: el.clientWidth, pref }));
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [ref]);
  return size;
}

// CHANGED: replaces the fan. One straight row: equal spacing, centred, a slightly wider gap between suits,
// overlapping only as much as needed to fit. Each card always shows at least INDEX of its width, enough for
// the rank and suit in its top-left corner; if even that does not fit, the cards get smaller instead.
const INDEX = 0.2; // share of a card's width that stays visible (the corner index is about 13%)
const SUIT_GAP = 0.12; // extra space between suit groups, as a share of card width
const SPACE = 6; // gap between cards when there is room for them side by side
function handRow(cards, { width, pref }) {
  const n = cards.length;
  const room = Math.max(0, width - 16);
  const breaks = cards.map((c, i) => (i > 0 && c.s !== cards[i - 1].s ? 1 : 0));
  const groups = breaks.reduce((t, b) => t + b, 0);
  const tightest = 1 + (n - 1) * INDEX + groups * SUIT_GAP; // row width in card widths at minimum spacing
  const w = Math.max(24, Math.min(pref || 70, room / tightest));
  const step = n > 1 ? Math.max(w * INDEX, Math.min(w + SPACE, (room - w - groups * w * SUIT_GAP) / (n - 1))) : 0;
  const total = w + (n - 1) * step + groups * w * SUIT_GAP;
  let x = -total / 2 + w / 2;
  const xs = cards.map((c, i) => {
    if (i > 0) x += step + breaks[i] * w * SUIT_GAP;
    return x;
  });
  return { w, xs };
}
const RAISE = -9; // playable cards sit this much higher
const PICK = -26; // a picked card lifts straight up this far

// ADDED: entry for other players' cards, from the direction of their seat (replaces the CSS `fly` keyframe).
const entryFrom = (place) => {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const from = { bottom: { x: 0, y: h * 0.4 }, top: { x: 0, y: -h * 0.3 }, left: { x: -w * 0.34, y: 0 }, right: { x: w * 0.34, y: 0 } }[place];
  return { ...from, opacity: 0.3, rotate: -14, scale: 1.1 };
};
// ADDED: end of trick, cards slide to the winner's seat or into the pile (replaces the CSS `sweep` keyframe).
// It starts when the server clears the table, which is TRICK_PAUSE_MS after the last card, so it always matches.
const PLAYED = {
  sweep: (to) => {
    const t = typeof to === 'function' ? to() : { x: 0, y: 0 };
    return { x: t.x, y: t.y, scale: 0.25, opacity: 0, transition: { duration: 0.45, ease: 'easeIn' } };
  },
};
const FLIGHT = { duration: 0.42, ease: [0.2, 0.8, 0.3, 1] };

// ADDED: a pat squashes the avatar down a little, once, landing with the clap.
const PAT_SQUISH = { scaleY: [1, 0.88, 1.03, 1], scaleX: [1, 1.06, 0.99, 1] };
const PAT_TIMING = { duration: 0.4, times: [0, 0.12, 0.45, 1], ease: 'easeOut' };

function Player({ club, person, place, seat, game: g, seconds, reactions, count, pats, onPat, you }) { // CHANGED: + count, pats, onPat, you
  const active = g.turn === seat;
  const ringRef = useRef(null); // ADDED
  const reduce = useReducedMotion(); // ADDED
  const pat = pats.filter((p) => p.seat === seat).at(-1); // ADDED: the latest pat for this player, while it shows
  useEffect(() => { // ADDED
    if (!pat || reduce || !ringRef.current) return undefined;
    const run = animate(ringRef.current, PAT_SQUISH, PAT_TIMING);
    return () => run.stop();
  }, [pat?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = seat === you; // ADDED: only your own hand can be clicked
  return (
    <div className={`player ${place} ${active ? 'active' : ''} ${person.online ? '' : 'away'}`}>
      <div className="face-wrap">{/* ADDED: the player's hand in its own circle, then the avatar, side by side */}
        {/* ADDED: every player has a hand beside their avatar, but only your own can be clicked, at any time.
            Everyone sees it light up and the pat on that player's avatar. Other players' hands are only shown. */}
        {(mine
          ? <button type="button" className={`pat-btn ${pat ? 'lit' : ''}`} aria-label="Pat" title="Pat (everyone sees it)" onClick={onPat}><Icon name="hand" /></button>
          : <span className={`pat-btn other ${pat ? 'lit' : ''}`} role="img" aria-label={`${person.name}’s hand`}><Icon name="hand" /></span>)}
        <div className="ring" data-seat={seat} ref={ringRef}>{/* CHANGED: data-seat marks where dealt cards fly to and from (+ ref) */}
          <Face person={person} club={club} />
          {active && seconds !== null && <i className={seconds < 6 ? 'clock low' : 'clock'}>{Math.ceil(seconds)}</i>}
          {pat && <span key={pat.key} className="pat-hand" aria-hidden="true"><Icon name="hand" /></span>/* ADDED */}
        </div>
      </div>
      <div className="plate">
        <b>{person.name}</b>
        <span>
          <i className={`dot t${seat % 2}`} />{person.online ? `${count} cards` : 'Offline'}{/* CHANGED: counts follow the deal animation */}
          {seat === g.dealer && <em>Dealer</em>}{seat === g.caller && <em>Caller</em>}
        </span>
      </div>
      {reactions.filter((r) => r.seat === seat).map((r) => <span key={r.key} className="bubble">{r.emoji}</span>/* CHANGED (CSS): shown in a small leather chip */)}
    </div>
  );
}

function Hand({ state, send, deal, toast }) { // CHANGED: + deal, toast
  const { confirm } = usePrefs();
  const g = state.game;
  const viewOnly = state.seat === null; // ADDED: a spectator following a player sees the cards but cannot touch them
  const [picked, setPicked] = useState(null);
  const busy = useRef(false);
  const handRef = useRef(null); // ADDED
  // CHANGED: cards still in the air are not shown yet; the order puts a known trump first (handOrder.js)
  const cards = sortHand(g.hand.filter((c) => !deal.pendingIds.has(c.id)), g.trump);
  const size = useHandSize(handRef); // ADDED
  const row = handRow(cards, size); // ADDED
  // CHANGED: nothing can be chosen or played until the deal animation has finished
  const hiding = !viewOnly && !deal.dealing && g.phase === 'trump' && g.turn === state.seat && state.settings.mode === 'hidden'; // CHANGED: + viewOnly
  const myTurn = !viewOnly && !deal.dealing && g.phase === 'play' && g.turn === state.seat; // CHANGED: + viewOnly
  const chosen = cards.find((c) => c.id === picked);
  const playable = (c) => hiding || (myTurn && g.legal.includes(c.id));

  const commit = async (id) => {
    if (busy.current) return;
    busy.current = true;
    await (hiding ? send('game:trump', { choice: id }) : send('game:play', { cardId: id }));
    busy.current = false;
    setPicked(null);
  };
  const tap = (c) => {
    if (myTurn && !playable(c)) return undefined;
    if (myTurn && (!confirm || picked === c.id)) return commit(c.id);
    return setPicked(picked === c.id && !hiding ? null : c.id);
  };
  return (
    <div className="hand-zone">
      <div className="hand-action">
        {viewOnly && <WatchPicker state={state} send={send} toast={toast} />/* ADDED: whose cards these are, and switching between rounds */}
        {chosen && playable(chosen) && <button className="primary" onClick={() => commit(chosen.id)}>{hiding ? `Hide ${cardName(chosen)} as trump` : `Play ${cardName(chosen)}`}</button>}
        {g.canReveal && !deal.dealing && <button onClick={() => send('game:reveal')}>{g.caller === state.seat ? 'Show the trump' : 'Ask to see trump'}</button>}
      </div>
      <div className="hand" ref={handRef} style={{ '--n': cards.length, '--card-w': `${row.w}px` }}>{/* CHANGED: + --card-w */}
        <span className="hand-probe" aria-hidden="true" />{/* ADDED: measures the card width the CSS wants */}
        {cards.map((c, i) => {
          const look = playable(c) ? 'legal' : myTurn ? 'illegal' : '';
          const isTrump = !!g.trump && c.s === g.trump; // ADDED: gold outline only when I know the trump
          // CHANGED: a straight row (handRow). Playable cards sit slightly raised, a picked card lifts straight
          // up. layoutId lets the card glide from here to the felt when played. A freshly dealt card starts where
          // the dealt card landed, in the middle of the hand, and springs into its place.
          const spot = { x: row.xs[i], y: picked === c.id ? PICK : look === 'legal' ? RAISE : 0, rotate: 0 };
          // ADDED: for a spectator the cards are pictures, not buttons
          const Tag = viewOnly ? motion.div : motion.button;
          const control = viewOnly ? { role: 'img' } : { type: 'button', 'aria-disabled': look === 'illegal', 'aria-pressed': picked === c.id, onClick: () => tap(c) };
          return (
            <Tag key={c.id} layoutId={c.id} {...control} aria-label={`${cardName(c)}${isTrump ? ', trump' : ''}`}
              className={`card in-hand ${look} ${picked === c.id ? 'picked' : ''} ${isTrump ? 'trump-card' : ''}`}
              initial={deal.dealtIds.has(c.id) ? { x: 0, y: 0, rotate: 0 } : false}
              animate={spot}
              whileHover={look === 'legal' && picked !== c.id ? { y: RAISE - 7 } : undefined}
              transition={{ ...SPRING, layout: FLIGHT }}>
              <CardFace card={c} />
            </Tag>
          );
        })}
      </div>
    </div>
  );
}

/**
 * ADDED: a spectator chooses a player to follow and then sees that player's cards. While a round is being played the
 * choice is locked (just a note saying whose cards these are); between rounds it can change.
 */
function WatchPicker({ state, send, label, toast }) { // CHANGED: + toast; players' own choices (anyone, ask first, nobody)
  const { seats, watching, watchLocked } = state;
  const asking = state.spectators.find((p) => p.id === state.you)?.asking ?? null; // ADDED
  if (watchLocked) return <p className="watch-note">Following {seats[watching].name}<span>’s cards · you can switch when this round ends</span></p>;
  // ADDED: a player who asks first gets a request; the answer arrives as a message
  const pick = async (i) => {
    if (watching === i || asking === i) return;
    const reply = await send('room:watch', { seat: i });
    if (reply.ok && reply.asked) toast(`Asked ${seats[i].name}. Waiting for their answer`);
  };
  return (
    <div className="watch-pick" role="group" aria-label="Whose cards to follow">
      <span>{label ?? (watching === null ? 'Choose a player to follow and see their cards. You can switch between rounds.' : 'Follow:')}</span>
      <div className="row">
        {seats.map((p, i) => {
          const note = p.follow === 'hidden' ? 'private' : p.follow === 'ask' ? (asking === i ? 'asking…' : 'asks first') : ''; // ADDED
          return (
            <button key={i} type="button" className={watching === i ? 'primary' : ''} aria-pressed={watching === i} disabled={p.follow === 'hidden'}
              title={p.follow === 'hidden' ? `${p.name} keeps their cards private` : p.follow === 'ask' ? `${p.name} is asked first` : undefined}
              onClick={() => pick(i)}>{p.name}{note && <small className="follow-tag">{note}</small>}</button>
          );
        })}
      </div>
      {asking !== null && <span className="fine" role="status">Waiting for {seats[asking].name} to agree…</span>/* ADDED */}
    </div>
  );
}

/** ADDED: spectators asking to follow your cards, each answered with Allow or Decline. */
function FollowRequests({ state, send }) {
  const count = state.requests.length;
  const before = useRef(count);
  useEffect(() => { if (count > before.current) playSound('chat'); before.current = count; }, [count]);
  if (!count) return null;
  return (
    <div className="follow-asks" role="region" aria-label="Spectators asking to follow your cards">
      {state.requests.map((r) => (
        <div key={r.id} className="follow-ask" role="alert">
          <p><b>{r.name}</b> wants to follow your cards</p>
          <div className="row">
            <button type="button" className="primary" onClick={() => send('room:answer', { spectator: r.id, allow: true })}>Allow</button>
            <button type="button" onClick={() => send('room:answer', { spectator: r.id, allow: false })}>Decline</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function Result({ club, close }) {
  const { state, send } = club;
  const { game: g, seats, seat, votes, teams } = state; // CHANGED: + teams
  const r = g.result;
  const unit = state.settings.scoring === 'points' ? 'point' : 'court';
  const voted = seat !== null && votes[seat];
  // ADDED: what comes next in a four-round match
  const win = winnerOf(g);
  const tieNext = !!g.rounds && !g.over && r.round === g.rounds;
  const next = tieNext ? `Tie-break: trump is drawn at random and ${seats[r.nextCaller].name} leads` : `Round ${r.round + 1} of ${g.rounds}: ${seats[r.nextCaller].name} calls trump`;
  const missing = seats.filter((p, i) => !votes[i] && p.online).map((p) => p.name);
  return (
    <div className="result" role="dialog" aria-label="Round result">
      <div className="result-card">
        <p className="result-kind">{g.over ? `Match over${r.tieBreak ? ' · Tie-break' : ''}` : `Round ${r.round}${g.rounds ? ` of ${g.rounds}` : ''} · ${roundLabel(r)}`}</p>
        {/* CHANGED: team names, with the players under them */}
        <h2>{teams[win]} won {g.over ? 'the match' : 'the round'}</h2>
        <p className="result-who">{seats[win].name} and {seats[win + 2].name}</p>
        <div className="result-tricks"><b>{r.tricks[0]}</b><span>{teams[0]} <i>tricks</i> {teams[1]}</span><b>{r.tricks[1]}</b></div>
        <dl>
          <div><dt>Trump</dt><dd><Suit s={r.trump} /> {SUIT_NAMES[r.trump]}, {r.caller === null ? 'drawn at random' : `called by ${seats[r.caller].name}`}</dd></div>
          {g.rounds ? g.over && <div><dt>Last round</dt><dd>Won by {teams[r.team]}</dd></div> : <div><dt>This round</dt><dd>{r.points ? `+${r.points} ${unit}${r.points === 1 ? '' : 's'} for ${teams[r.team]}` : `No court${r.streak > 1 ? `. ${teams[r.team]} won ${r.streak} rounds in a row` : ""}`}</dd></div>}
          <div><dt>Match</dt><dd>{teams[0]} {g.score[0]} – {g.score[1]} {teams[1]}</dd></div>
          <div><dt>Tricks won by</dt><dd>{seats.map((p, i) => `${p.name} ${r.wonBy[i]}`).join(', ')}</dd></div>
          {!g.over && g.rounds && <div><dt>Next</dt><dd>{next}</dd></div>}
          {!g.over && !g.rounds && <div><dt>Next dealer</dt><dd>{seats[r.nextDealer].name}</dd></div>}
        </dl>
        <div className="row">
          {seat !== null && <button className="primary" disabled={voted} onClick={() => send('game:vote')}>{voted ? 'Waiting for others' : g.over ? 'Vote for a rematch' : tieNext ? 'Play the tie-break' : 'Next round'}</button>}
          {seat === null && seats.map((p, i) => p.bot && <button key={p.id} onClick={() => send('room:sit', { seat: i })}>Take {p.name}’s seat</button>)}
          {state.hostId === state.you && <button onClick={() => send('room:lobby')}>Back to lobby</button>}
          <button onClick={close}>View table</button>
        </div>
        {seat === null && state.settings.spectatorCards && <WatchPicker state={state} send={send} toast={club.toast} label={g.over ? 'Next match, follow:' : 'Next round, follow:'} />/* ADDED */}
        {missing.length > 0 && <p className="fine" role="status">Waiting for {missing.join(', ')}</p>}
      </div>
    </div>
  );
}

function statusLine({ game: g, seats, seat, settings }, { dealing, opening }) { // CHANGED: + dealing, opening
  const mine = g.turn === seat;
  if (opening) return 'Opening the trump'; // ADDED
  if (dealing) return `${seats[g.deal.from].name} is dealing`; // ADDED
  if (g.phase === 'open') return mine ? 'Pick a card. Its suit is trump' : `${seats[g.caller].name} is opening a random trump`; // ADDED
  if (g.phase === 'trump') {
    if (!mine) return `${seats[g.caller].name} is choosing trump`;
    return settings.mode === 'hidden' ? 'Pick a card to hide' : 'Choose the trump suit';
  }
  if (g.phase === 'trick') {
    const { winner, collected } = g.trickResult;
    const what = !g.usesPiles ? 'wins the trick' : collected ? `collects ${collected}` : 'wins, the pile stays';
    return `${seats[winner].name} ${what}`;
  }
  if (g.phase === 'done') return `Round ${g.round} finished`;
  return mine ? 'Your turn' : `${seats[g.turn].name}’s turn`;
}

export default function Table({ club }) {
  const { state: live, send, leave, chat, reactions, pats, toast } = club; // CHANGED: + pats; state -> live
  const deal = useDeal(live); // ADDED
  // ADDED: while the cards of a random trump turn over in the middle, the rest of the table waits: the trump is not
  // shown in the corner yet and the caller's three new cards are not in their hand yet.
  const lg = live.game;
  const state = deal.opening ? {
    ...live, game: { ...lg, trump: null, revealed: false, hand: lg.hand.filter((c) => !lg.opened?.cards?.some((o) => o.id === c.id)) },
  } : live;
  const { game: g, seats, seat, settings, teams } = state; // CHANGED: + teams
  const prefs = usePrefs();
  const seconds = useCountdown(live);
  const [panel, setPanel] = useState(() => (window.innerWidth >= 1180 ? 'chat' : null));
  const [modal, setModal] = useState(null);
  const [resultHidden, setResultHidden] = useState(false);
  const [readAt, setReadAt] = useState(() => chat.at(-1)?.at ?? 0);
  const centerRef = useRef(null); // ADDED
  const onTableAtStart = useRef(new Set(g.table.map((p) => `${g.round}-${g.trickNo}-${p.seat}`))); // ADDED
  useTableSounds(live);
  // ADDED: clicks on a hand closer together than this are ignored, which keeps everyone under the server's limit
  const patAt = useRef(0);
  const patSelf = () => {
    if (Date.now() - patAt.current < 700) return;
    patAt.current = Date.now();
    send('pat');
  };
  useCelebrations(live); // ADDED
  // ADDED: shuffle and per-card flicks, scheduled in step with the deal animation (cancelled if it is replaced)
  useEffect(() => (deal.animated ? playDeal(deal.run) : undefined), [deal.run?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (panel === 'chat') setReadAt(chat.at(-1)?.at ?? 0); }, [panel, chat]);
  useEffect(() => { if (g.phase !== 'done') setResultHidden(false); }, [g.phase]);

  const unread = panel === 'chat' ? 0 : chat.filter((m) => !m.system && m.at > readAt).length;
  const view = seat ?? state.watching ?? null; // ADDED: whose side of the table you see: yours, or the player you follow
  const placeOf = (s) => PLACES[(s - (view ?? 0) + 4) % 4]; // CHANGED: seat -> view
  const mine = seat !== null && g.turn === seat;
  const tr = g.trickResult;
  const toggle = (name) => setPanel(panel === name ? null : name);
  const unit = g.rounds ? 'round' : settings.scoring === 'points' ? 'point' : 'court'; // CHANGED: + rounds
  // CHANGED: tricks and score count up with a short pulse when they change
  const side = (t) => (
    <div className={`side t${t} ${seat !== null && seat % 2 === t ? 'us' : ''} ${teams[t] === `Team ${t + 1}` ? '' : 'named'}`}>
      <span title={teams[t]}><i className="tn">{teams[t]}</i></span>{/* CHANGED: the team's own name, shortened if needed */}<CountUp value={g.taken[t]} /><small><CountUp as="span" value={g.score[t]} /> {unit}{g.score[t] === 1 ? '' : 's'}</small>
    </div>
  );
  // ADDED: where the finished trick slides to, measured when the slide starts
  const sweepTo = () => {
    const lt = g.lastTrick;
    const middle = centerRef.current?.getBoundingClientRect();
    const target = !lt || !middle ? null
      : lt.collected ? document.querySelector(`[data-seat="${lt.winner}"]`) : centerRef.current.querySelector('.pile .card');
    if (!target) return { x: 120, y: -80 };
    const r = target.getBoundingClientRect();
    return { x: r.left + r.width / 2 - middle.left, y: r.top + r.height / 2 - middle.top };
  };
  // ADDED: the gold outline means "this card is a trump": only when I know the trump suit, and not for a
  // trump-suit card played before the Hidden Trump reveal (it had no trump power: live is false).
  const trumpClass = (p) => (g.trump && p.card && p.card.s === g.trump && p.live ? 'trump-card' : '');
  const hiddenFlip = settings.mode === 'hidden' && (g.hiddenCard || (g.revealed && g.trump && g.phase !== 'trump')); // ADDED

  return (
    <div className={`game ${panel ? 'with-panel' : ''}`}>
      <header className="scorebar">
        {/* CHANGED: the call buttons moved off the felt to the top left, next to the room code */}
        <div className="bar-left">
          <div className="table-id"><b>{state.code}</b><span>{g.rounds ? <><i className="mode">{MODES[settings.mode].name} · </i>{g.tieBreak ? 'Tie-break' : `Round ${g.round} of ${g.rounds}`}</> : MODES[settings.mode].name}</span></div>{/* CHANGED: + round */}
          <CallBar club={club} />
        </div>
        <div className="scores">{side(0)}<div className="mid"><span>Trick</span><b>{g.trickNo}</b></div>{side(1)}</div>
        <nav>
          <IconButton icon="chat" label="Chat" badge={unread} aria-pressed={panel === 'chat'} onClick={() => toggle('chat')} />
          {settings.music !== 'off' && <IconButton icon="music" label={state.music.current && !club.music.listening ? 'Music is playing. Open to listen' : 'Music'} badge={state.music.current && !club.music.listening ? '♪' : null} aria-pressed={panel === 'music'} onClick={() => toggle('music')} />}
          <IconButton icon="history" label="Rounds and statistics" aria-pressed={panel === 'history'} onClick={() => toggle('history')} />
          <IconButton icon="last" label="Previous trick" disabled={!g.lastTrick} onClick={() => setModal('last')} />
          <IconButton icon="gear" label="Settings" onClick={() => setModal('settings')} />
        </nav>
      </header>

      <div className="felt-wrap">
        <CallWatchers club={club} />{/* CHANGED: every spectator, and whose cards they follow, outside the table */}
        {seat !== null && <FollowRequests state={state} send={send} />/* ADDED */}
        {/* CHANGED: the felt sits inside a padded leather rail and a walnut rim */}
        <div className="rim"><div className="rail">
        <div className="felt">
          <div className="trump">
            {/* CHANGED: in Hidden Trump the face-down card turns over in 3D when the trump is revealed */}
            {hiddenFlip
              ? <FlipCard faceUp={g.revealed} front={<div className="card suit-card trump-card">{g.trump && <Suit s={g.trump} />}</div>} back={g.indicator ? <Card card={g.indicator} className="trump-card" /> : <CardBack />} />
              : g.indicator ? <Card card={g.indicator} className="trump-card" /> : g.hiddenCard ? <CardBack /> : g.trump ? <Suit s={g.trump} /> : <span className="none">?</span>}
            {/* CHANGED: printed on the felt, e.g. "Hearts are trump" */}
            <span>{g.indicator ? 'Your hidden trump' : g.hiddenCard ? 'Trump is hidden' : g.trump ? `${SUIT_NAMES[g.trump]} ${g.tieBreak ? 'drawn as' : 'are'} trump` : 'Trump not chosen yet'}</span>
          </div>
          {seats.map((p, i) => <Player key={i} club={club} person={p} place={placeOf(i)} seat={i} game={g} seconds={seconds} reactions={reactions} count={g.counts[i] - deal.pendingCount(i)} pats={pats} onPat={patSelf} you={seat} />)}{/* CHANGED: + count, pats, onPat, you */}
          <CentreDeck run={deal.run} rest={g.deal?.left ?? 0} away={deal.opening || (g.phase === 'open' && !deal.dealing)} />{/* ADDED: the deck in the middle while dealing and while trump is chosen */}
          {/* ADDED: the three unseen cards of a random trump */}
          <AnimatePresence>
            {(g.phase === 'open' || deal.opening) && <TrumpOpen key={`${g.round}-open`} game={lg} waiting={g.phase === 'open' ? deal.pendingPicks : 0} mine={seat !== null && seat === g.caller}
              canPick={g.phase === 'open' && mine && !deal.dealing} onPick={(index) => send('game:pick', { index })} />}
          </AnimatePresence>
          <div className="center" ref={centerRef}>
            {/* CHANGED: a small neat stack of backs with printed text, e.g. "3 in the pile" */}
            {g.usesPiles && g.pile > 0 && <div className="pile" style={{ '--layers': Math.min(g.pile, 6) }}><CardBack /><span>{g.pile} in the pile</span></div>}
            <div className="trick">
              {/* CHANGED: Motion handles cards arriving (your own glide from your hand via layoutId, others come from
                  their seat) and leaving (AnimatePresence slides them to the winner or the pile). A small hop on
                  the inner card turns the straight glide into a slight arc. */}
              <AnimatePresence initial={false} custom={sweepTo}>
                {g.table.map((p) => {
                  const key = `${g.round}-${g.trickNo}-${p.seat}`;
                  const mineCard = p.seat === view && !!p.card; // CHANGED: seat -> view (a followed card glides from the hand too)
                  const hop = !onTableAtStart.current.has(key);
                  return (
                    <motion.div key={key} layoutId={mineCard ? p.card.id : undefined} custom={sweepTo} variants={PLAYED}
                      className={`played from-${placeOf(p.seat)} ${tr?.winner === p.seat ? 'winner' : ''}`}
                      initial={mineCard ? false : entryFrom(placeOf(p.seat))} animate={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 1 }} exit="sweep"
                      transition={{ ...FLIGHT, layout: FLIGHT }}>
                      <motion.div {...(hop ? { initial: { y: 0 }, animate: { y: [0, -26, 0] }, transition: FLIGHT } : {})}>
                        <Card card={p.card} className={trumpClass(p)} />{/* CHANGED: + trump outline */}
                      </motion.div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
          <div className="status-line">
            <p className={`status ${mine ? 'mine' : ''}`} role="status">{statusLine(state, deal)}</p>{/* CHANGED: + dealing */}
            {/* ADDED: always offered to the trump caller; it replaces the redeal */}
            {g.canOpen && !deal.dealing && <button type="button" aria-label="Open a random trump" title="Open a random trump: pick one of three unseen cards" onClick={() => send('game:open')}>Random trump</button>}
          </div>
          {g.phase === 'trump' && mine && !deal.dealing && settings.mode !== 'hidden' && (
            <div className="trump-pick">{['S', 'H', 'C', 'D'].map((s) => <button key={s} aria-label={SUIT_NAMES[s]} onClick={() => send('game:trump', { choice: s })}><Suit s={s} /></button>)}</div>
          )}
        </div>
        </div></div>{/* CHANGED: closes .rail and .rim */}
        {/* CHANGED: a spectator who follows a player sees that player's cards (view only); otherwise they can choose one */}
        {seat !== null || state.watching !== null ? <Hand state={state} send={send} deal={deal} toast={toast} />
          : state.settings.spectatorCards ? <div className="spectating"><WatchPicker state={state} send={send} toast={toast} /></div>
          : <p className="spectating">You are watching. Players’ cards stay private.</p>}
        {g.phase === 'done' && (resultHidden
          ? <button className="primary show-result" onClick={() => setResultHidden(false)}>Show result</button>
          : <Result club={club} close={() => setResultHidden(true)} />)}
      </div>

      {panel && (
        <aside className="panel">
          <header><h2>{{ chat: 'Table chat', music: 'Music', history: 'Rounds' }[panel]}</h2><IconButton icon="close" label="Close panel" onClick={() => setPanel(null)} /></header>
          {panel === 'chat' ? <ChatPanel club={club} /> : panel === 'music' ? <div className="scroll"><MusicPanel club={club} /></div> : <div className="scroll"><HistoryPanel game={g} seats={seats} teams={teams} /><h3>Team statistics</h3><StatsPanel game={g} teams={teams} /></div>}
        </aside>
      )}

      {modal === 'last' && g.lastTrick && (
        <Modal key="last" title={`Trick ${g.lastTrick.no}`} onClose={() => setModal(null)}>
          <div className="last-trick">
            {g.lastTrick.plays.map((p) => (
              <figure key={p.seat} className={p.seat === g.lastTrick.winner ? 'won' : ''}>
                <Card card={p.card} className={trumpClass(p)} /><figcaption>{/* CHANGED: + trump outline */}{seats[p.seat].name}{p.seat === g.lastTrick.winner && ' won'}</figcaption>
              </figure>
            ))}
          </div>
        </Modal>
      )}
      {modal === 'rules' && <Modal key="rules" title="Rules" wide onClose={() => setModal(null)}><Rules /></Modal>}
      {modal === 'settings' && (
        <Modal key="settings" title="Settings" onClose={() => setModal(null)}>
          <label className="check">
            <input type="checkbox" checked={prefs.confirm} onChange={(e) => setPref('confirm', e.target.checked)} />
            <span><b>Confirm each card</b>Tap once to pick, tap again to play.</span>
          </label>
          {/* ADDED: members can name their team during the game too */}
          {seat !== null && <div className="setting-line"><b>Your team’s name</b><TeamNameForm key={teams[seat % 2]} name={teams[seat % 2]} plain={`Team ${(seat % 2) + 1}`} onSave={async (name) => { const reply = await send('room:team', { name }); if (reply.ok) toast('Team name saved'); return reply; }} /></div>}
          {/* ADDED: personal table felt colour, saved with the other preferences */}
          {/* ADDED */}
          {seat !== null && settings.spectators && settings.spectatorCards && <div className="setting-line"><b>Who can follow your cards</b><Segmented label="Who can follow your cards" value={seats[seat].follow} options={FOLLOW_OPTIONS} onChange={(v) => { setPref('follow', v); send('room:follow', { mode: v }); }} /></div>}
          <div className="setting-line"><b id="felt-label">Table felt</b><Segmented label="Table felt" value={prefs.felt} options={[['green', 'Green'], ['blue', 'Blue'], ['burgundy', 'Burgundy']]} onChange={(v) => setPref('felt', v)} /></div>
          <div className="row"><PrefButtons /><IconButton icon="full" label="Full screen" onClick={() => toggleFullscreen() === null && toast('This browser does not support full screen')} /></div>
          <div className="row"><button onClick={() => setModal('rules')}>Rules</button><button className="danger" onClick={() => setModal('leave')}>Leave table</button></div>
        </Modal>
      )}
      {/* ADDED: the cards flying out during a deal */}
      {deal.dealing && deal.animated && <DealLayer key={deal.run.key} run={deal.run} cards={g.deal.cards} me={view} />}{/* CHANGED: seat -> view */}
      {modal === 'leave' && (
        <Modal key="leave" title="Leave this table?" onClose={() => setModal(null)}>
          <p>{seat === null ? 'You can come back with the same link.' : 'A bot will take your seat for the rest of the round. If you only need a moment, just reopen the link later instead.'}</p>
          <div className="row"><button className="danger" onClick={leave}>Leave table</button><button onClick={() => setModal(null)}>Stay</button></div>
        </Modal>
      )}
    </div>
  );
}

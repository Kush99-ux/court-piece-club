import { useEffect, useLayoutEffect, useRef, useState } from 'react'; // CHANGED: + useLayoutEffect
import { AnimatePresence, motion } from 'motion/react'; // ADDED
import { Card, CardBack, CardFace, cardName, sortHand, Suit, SUIT_NAMES } from './Card.jsx';
import { CentreDeck, CountUp, DealLayer, FlipCard, useDeal } from './motion.jsx'; // ADDED (CHANGED: + CentreDeck)
import { celebrate } from './celebrate.js'; // ADDED
import { IconButton, Modal, PrefButtons, toggleFullscreen, useCountdown } from './ui.jsx';
import { CallBar, Face } from './CallUi.jsx';
import { ChatPanel, HistoryPanel, roundLabel, StatsPanel } from './Panels.jsx';
import { MODES, Rules } from './rules.jsx';
import { setPref, usePrefs } from './store.js';
import { playSound } from './sound.js';

// Seats are numbered clockwise, so the seat after yours is on your left.
const PLACES = ['bottom', 'left', 'top', 'right'];

function useTableSounds(state) {
  const before = useRef(null);
  useEffect(() => {
    const g = state.game;
    const old = before.current;
    before.current = g;
    if (!old) return;
    if (g.table.length > old.table.length) playSound('card');
    if (g.phase === 'trick' && old.phase !== 'trick') setTimeout(() => playSound('trick'), 700);
    if (g.revealed && !old.revealed) playSound('trump');
    if (g.phase === 'done' && old.phase !== 'done') playSound(state.seat === null || state.seat % 2 === g.result.team ? 'win' : 'lose');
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
    if (r.court || r.streakCourt || r.bavney || g.over) celebrate(r.team, r.bavney || g.over);
  }, [state]);
}

// ADDED: hand layout in JavaScript (it used to be CSS), so Motion can spring each card to its spot.
const SPRING = { type: 'spring', stiffness: 520, damping: 32, mass: 0.8 };

/** Width of the hand area and of one card, kept up to date when the window changes size. */
function useHandSize(ref, count) {
  const [size, setSize] = useState({ width: 0, card: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const card = el.querySelector('.in-hand')?.offsetWidth || 0;
      setSize((s) => (s.width === el.clientWidth && (!card || s.card === card) ? s : { width: el.clientWidth, card: card || s.card }));
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(el);
    return () => watcher.disconnect();
  }, [ref, count]);
  return size;
}

/** Where card i of n sits in the fan. The picked card lifts and the others lean away from it. */
function fanSpot(i, n, picked, { width, card: w }) {
  const step = Math.max(0, Math.min(w * 0.68, (width - w - 16) / Math.max(n - 1, 1)));
  const off = i - (n - 1) / 2;
  let x = off * step;
  let y = off * off * 0.3;
  if (picked >= 0 && i !== picked) {
    const d = i - picked;
    x += Math.sign(d) * w * 0.2 * Math.max(0, 1 - (Math.abs(d) - 1) * 0.3);
  }
  if (i === picked) y = -22;
  return { x, y, rotate: off * 1.3 };
}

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

function Player({ club, person, place, seat, game: g, seconds, reactions, count }) { // CHANGED: + count
  const active = g.turn === seat;
  return (
    <div className={`player ${place} ${active ? 'active' : ''} ${person.online ? '' : 'away'}`}>
      <div className="ring" data-seat={seat}>{/* CHANGED: data-seat marks where dealt cards fly to and from */}
        <Face person={person} club={club} />
        {active && seconds !== null && <i className={seconds < 6 ? 'clock low' : 'clock'}>{Math.ceil(seconds)}</i>}
      </div>
      <div className="plate">
        <b>{person.name}</b>
        <span>
          <i className={`dot t${seat % 2}`} />{person.online ? `${count} cards` : 'Offline'}{/* CHANGED: counts follow the deal animation */}
          {seat === g.dealer && <em>Dealer</em>}{seat === g.caller && <em>Caller</em>}
        </span>
      </div>
      {reactions.filter((r) => r.seat === seat).map((r) => <span key={r.key} className="bubble">{r.emoji}</span>)}
    </div>
  );
}

function Hand({ state, send, deal }) { // CHANGED: + deal
  const { confirm } = usePrefs();
  const g = state.game;
  const [picked, setPicked] = useState(null);
  const busy = useRef(false);
  const handRef = useRef(null); // ADDED
  const cards = sortHand(g.hand.filter((c) => !deal.pendingIds.has(c.id))); // CHANGED: cards still in the air are not shown yet
  const size = useHandSize(handRef, cards.length); // ADDED
  // CHANGED: nothing can be chosen or played until the deal animation has finished
  const hiding = !deal.dealing && g.phase === 'trump' && g.turn === state.seat && state.settings.mode === 'hidden';
  const myTurn = !deal.dealing && g.phase === 'play' && g.turn === state.seat;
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
        {chosen && playable(chosen) && <button className="primary" onClick={() => commit(chosen.id)}>{hiding ? `Hide ${cardName(chosen)} as trump` : `Play ${cardName(chosen)}`}</button>}
        {g.canReveal && !deal.dealing && <button onClick={() => send('game:reveal')}>{g.caller === state.seat ? 'Show the trump' : 'Ask to see trump'}</button>}
        {g.canRedeal && !deal.dealing && <button onClick={() => send('game:redeal')}>Ask for a redeal</button>}
      </div>
      <div className="hand" ref={handRef} style={{ '--n': cards.length }}>
        {cards.map((c, i) => {
          const look = playable(c) ? 'legal' : myTurn ? 'illegal' : '';
          // CHANGED: Motion places each card (spring lift when picked, neighbours lean aside). layoutId lets the
          // card glide from here to its spot on the felt when it is played. A freshly dealt card starts where
          // the dealt card landed, in the middle of the hand, and springs into its place.
          const spot = fanSpot(i, cards.length, cards.findIndex((x) => x.id === picked), size);
          return (
            <motion.button key={c.id} layoutId={c.id} type="button" aria-label={cardName(c)} aria-disabled={look === 'illegal'} aria-pressed={picked === c.id}
              className={`card in-hand ${look} ${picked === c.id ? 'picked' : ''}`}
              initial={deal.dealtIds.has(c.id) ? { x: 0, y: 0, rotate: 0 } : false}
              animate={spot}
              whileHover={look === 'legal' && picked !== c.id ? { y: spot.y - 10 } : undefined}
              transition={{ ...SPRING, layout: FLIGHT }}
              onClick={() => tap(c)}>
              <CardFace card={c} />
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

function Result({ club, close }) {
  const { state, send } = club;
  const { game: g, seats, seat, votes } = state;
  const r = g.result;
  const unit = state.settings.scoring === 'points' ? 'point' : 'court';
  const voted = seat !== null && votes[seat];
  const missing = seats.filter((p, i) => !votes[i] && p.online).map((p) => p.name);
  return (
    <div className="result" role="dialog" aria-label="Round result">
      <div className="result-card">
        <p className="result-kind">{g.over ? 'Match over' : `Round ${r.round} · ${roundLabel(r)}`}</p>
        <h2>{seats[r.team].name} and {seats[r.team + 2].name} {g.over ? 'win the match' : 'win'}</h2>
        <div className="result-tricks"><b>{r.tricks[0]}</b><span>Team 1 <i>tricks</i> Team 2</span><b>{r.tricks[1]}</b></div>
        <dl>
          <div><dt>Trump</dt><dd><Suit s={r.trump} /> {SUIT_NAMES[r.trump]}, called by {seats[r.caller].name}</dd></div>
          <div><dt>This round</dt><dd>{r.points ? `+${r.points} ${unit}${r.points === 1 ? '' : 's'} for Team ${r.team + 1}` : `No court${r.streak > 1 ? `. Team ${r.team + 1} has won ${r.streak} rounds in a row` : ""}`}</dd></div>
          <div><dt>Match</dt><dd>Team 1 {g.score[0]} – {g.score[1]} Team 2</dd></div>
          <div><dt>Tricks won by</dt><dd>{seats.map((p, i) => `${p.name} ${r.wonBy[i]}`).join(', ')}</dd></div>
          {!g.over && <div><dt>Next dealer</dt><dd>{seats[r.nextDealer].name}</dd></div>}
        </dl>
        <div className="row">
          {seat !== null && <button className="primary" disabled={voted} onClick={() => send('game:vote')}>{voted ? 'Waiting for others' : g.over ? 'Vote for a rematch' : 'Next round'}</button>}
          {seat === null && seats.map((p, i) => p.bot && <button key={p.id} onClick={() => send('room:sit', { seat: i })}>Take {p.name}’s seat</button>)}
          {state.hostId === state.you && <button onClick={() => send('room:lobby')}>Back to lobby</button>}
          <button onClick={close}>View table</button>
        </div>
        {missing.length > 0 && <p className="fine" role="status">Waiting for {missing.join(', ')}</p>}
      </div>
    </div>
  );
}

function statusLine({ game: g, seats, seat, settings }, dealing) { // CHANGED: + dealing
  const mine = g.turn === seat;
  if (dealing) return `${seats[g.deal.from].name} is dealing`; // ADDED
  if (g.phase === 'trump') {
    if (!mine) return `${seats[g.caller].name} is choosing trump`;
    return settings.mode === 'hidden' ? 'Pick a card to hide as trump' : 'Choose the trump suit';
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
  const { state, send, leave, chat, reactions, toast } = club;
  const { game: g, seats, seat, settings } = state;
  const prefs = usePrefs();
  const seconds = useCountdown(state);
  const [panel, setPanel] = useState(() => (window.innerWidth >= 1180 ? 'chat' : null));
  const [modal, setModal] = useState(null);
  const [resultHidden, setResultHidden] = useState(false);
  const [readAt, setReadAt] = useState(() => chat.at(-1)?.at ?? 0);
  const deal = useDeal(state); // ADDED
  const centerRef = useRef(null); // ADDED
  const onTableAtStart = useRef(new Set(g.table.map((p) => `${g.round}-${g.trickNo}-${p.seat}`))); // ADDED
  useTableSounds(state);
  useCelebrations(state); // ADDED
  useEffect(() => { if (panel === 'chat') setReadAt(chat.at(-1)?.at ?? 0); }, [panel, chat]);
  useEffect(() => { if (g.phase !== 'done') setResultHidden(false); }, [g.phase]);

  const unread = panel === 'chat' ? 0 : chat.filter((m) => !m.system && m.at > readAt).length;
  const placeOf = (s) => PLACES[(s - (seat ?? 0) + 4) % 4];
  const mine = seat !== null && g.turn === seat;
  const tr = g.trickResult;
  const toggle = (name) => setPanel(panel === name ? null : name);
  const unit = settings.scoring === 'points' ? 'points' : 'courts';
  // CHANGED: tricks and score count up with a short pulse when they change
  const side = (t) => (
    <div className={`side t${t} ${seat !== null && seat % 2 === t ? 'us' : ''}`}>
      <span>Team {t + 1}</span><CountUp value={g.taken[t]} /><small><CountUp as="span" value={g.score[t]} /> {unit}</small>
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
  const hiddenFlip = settings.mode === 'hidden' && (g.hiddenCard || (g.revealed && g.trump && g.phase !== 'trump')); // ADDED

  return (
    <div className={`game ${panel ? 'with-panel' : ''}`}>
      <header className="scorebar">
        <div className="table-id"><b>{state.code}</b><span>{MODES[settings.mode].name}</span></div>
        <div className="scores">{side(0)}<div className="mid"><span>Trick</span><b>{g.trickNo}</b></div>{side(1)}</div>
        <nav>
          <IconButton icon="chat" label="Chat" badge={unread} aria-pressed={panel === 'chat'} onClick={() => toggle('chat')} />
          <IconButton icon="history" label="Rounds and statistics" aria-pressed={panel === 'history'} onClick={() => toggle('history')} />
          <IconButton icon="last" label="Previous trick" disabled={!g.lastTrick} onClick={() => setModal('last')} />
          <IconButton icon="gear" label="Settings" onClick={() => setModal('settings')} />
        </nav>
      </header>

      <div className="felt-wrap">
        <div className="felt">
          <div className="trump">
            {/* CHANGED: in Hidden Trump the face-down card turns over in 3D when the trump is revealed */}
            {hiddenFlip
              ? <FlipCard faceUp={g.revealed} front={<div className="card suit-card">{g.trump && <Suit s={g.trump} />}</div>} back={g.indicator ? <Card card={g.indicator} /> : <CardBack />} />
              : g.indicator ? <Card card={g.indicator} /> : g.hiddenCard ? <CardBack /> : g.trump ? <Suit s={g.trump} /> : <span className="none">?</span>}
            <span>{g.indicator ? 'Your hidden trump' : g.hiddenCard ? 'Hidden trump' : g.trump ? `${SUIT_NAMES[g.trump]} trump` : 'Trump'}</span>
          </div>
          {seats.map((p, i) => <Player key={i} club={club} person={p} place={placeOf(i)} seat={i} game={g} seconds={seconds} reactions={reactions} count={g.counts[i] - deal.pendingCount(i)} />)}{/* CHANGED: + count */}
          <CallBar club={club} />
          <CentreDeck run={deal.run} phase={g.phase} />{/* ADDED: the deck in the middle while dealing and while trump is chosen */}
          <div className="center" ref={centerRef}>
            {g.usesPiles && g.pile > 0 && <div className="pile"><CardBack /><b>{g.pile}</b><span>in the pile</span></div>}
            <div className="trick">
              {/* CHANGED: Motion handles cards arriving (your own glide from your hand via layoutId, others come from
                  their seat) and leaving (AnimatePresence slides them to the winner or the pile). A small hop on
                  the inner card turns the straight glide into a slight arc. */}
              <AnimatePresence initial={false} custom={sweepTo}>
                {g.table.map((p) => {
                  const key = `${g.round}-${g.trickNo}-${p.seat}`;
                  const mineCard = p.seat === seat && !!p.card;
                  const hop = !onTableAtStart.current.has(key);
                  return (
                    <motion.div key={key} layoutId={mineCard ? p.card.id : undefined} custom={sweepTo} variants={PLAYED}
                      className={`played from-${placeOf(p.seat)} ${tr?.winner === p.seat ? 'winner' : ''}`}
                      initial={mineCard ? false : entryFrom(placeOf(p.seat))} animate={{ x: 0, y: 0, opacity: 1, rotate: 0, scale: 1 }} exit="sweep"
                      transition={{ ...FLIGHT, layout: FLIGHT }}>
                      <motion.div {...(hop ? { initial: { y: 0 }, animate: { y: [0, -26, 0] }, transition: FLIGHT } : {})}>
                        <Card card={p.card} />
                      </motion.div>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          </div>
          <p className={`status ${mine ? 'mine' : ''}`} role="status">{statusLine(state, deal.dealing)}</p>{/* CHANGED: + dealing */}
          {g.phase === 'trump' && mine && !deal.dealing && settings.mode !== 'hidden' && (
            <div className="trump-pick">{['S', 'H', 'C', 'D'].map((s) => <button key={s} aria-label={SUIT_NAMES[s]} onClick={() => send('game:trump', { choice: s })}><Suit s={s} /></button>)}</div>
          )}
        </div>
        {seat !== null ? <Hand state={state} send={send} deal={deal} /> : <p className="spectating">You are watching. Players’ cards stay private.</p>}
        {g.phase === 'done' && (resultHidden
          ? <button className="primary show-result" onClick={() => setResultHidden(false)}>Show result</button>
          : <Result club={club} close={() => setResultHidden(true)} />)}
      </div>

      {panel && (
        <aside className="panel">
          <header><h2>{panel === 'chat' ? 'Table chat' : 'Rounds'}</h2><IconButton icon="close" label="Close panel" onClick={() => setPanel(null)} /></header>
          {panel === 'chat' ? <ChatPanel club={club} /> : <div className="scroll"><HistoryPanel game={g} seats={seats} /><h3>Team statistics</h3><StatsPanel game={g} /></div>}
        </aside>
      )}

      {modal === 'last' && g.lastTrick && (
        <Modal key="last" title={`Trick ${g.lastTrick.no}`} onClose={() => setModal(null)}>
          <div className="last-trick">
            {g.lastTrick.plays.map((p) => (
              <figure key={p.seat} className={p.seat === g.lastTrick.winner ? 'won' : ''}>
                <Card card={p.card} /><figcaption>{seats[p.seat].name}{p.seat === g.lastTrick.winner && ' won'}</figcaption>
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
          <div className="row"><PrefButtons /><IconButton icon="full" label="Full screen" onClick={() => toggleFullscreen() === null && toast('This browser does not support full screen')} /></div>
          <div className="row"><button onClick={() => setModal('rules')}>Rules</button><button className="danger" onClick={() => setModal('leave')}>Leave table</button></div>
        </Modal>
      )}
      {/* ADDED: the cards flying out during a deal */}
      {deal.dealing && deal.animated && <DealLayer key={deal.run.key} run={deal.run} cards={g.deal.cards} me={seat} />}
      {modal === 'leave' && (
        <Modal key="leave" title="Leave this table?" onClose={() => setModal(null)}>
          <p>{seat === null ? 'You can come back with the same link.' : 'A bot will take your seat for the rest of the round. If you only need a moment, just reopen the link later instead.'}</p>
          <div className="row"><button className="danger" onClick={leave}>Leave table</button><button onClick={() => setModal(null)}>Stay</button></div>
        </Modal>
      )}
    </div>
  );
}

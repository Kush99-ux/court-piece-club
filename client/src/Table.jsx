import { useEffect, useRef, useState } from 'react';
import { Card, CardBack, CardFace, cardName, sortHand, Suit, SUIT_NAMES } from './Card.jsx';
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

function Player({ club, person, place, seat, game: g, seconds, reactions }) {
  const active = g.turn === seat;
  return (
    <div className={`player ${place} ${active ? 'active' : ''} ${person.online ? '' : 'away'}`}>
      <div className="ring">
        <Face person={person} club={club} />
        {active && seconds !== null && <i className={seconds < 6 ? 'clock low' : 'clock'}>{Math.ceil(seconds)}</i>}
      </div>
      <div className="plate">
        <b>{person.name}</b>
        <span>
          <i className={`dot t${seat % 2}`} />{person.online ? `${g.counts[seat]} cards` : 'Offline'}
          {seat === g.dealer && <em>Dealer</em>}{seat === g.caller && <em>Caller</em>}
        </span>
      </div>
      {reactions.filter((r) => r.seat === seat).map((r) => <span key={r.key} className="bubble">{r.emoji}</span>)}
    </div>
  );
}

function Hand({ state, send }) {
  const { confirm } = usePrefs();
  const g = state.game;
  const [picked, setPicked] = useState(null);
  const busy = useRef(false);
  const cards = sortHand(g.hand);
  const hiding = g.phase === 'trump' && g.turn === state.seat && state.settings.mode === 'hidden';
  const myTurn = g.phase === 'play' && g.turn === state.seat;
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
        {g.canReveal && <button onClick={() => send('game:reveal')}>{g.caller === state.seat ? 'Show the trump' : 'Ask to see trump'}</button>}
        {g.canRedeal && <button onClick={() => send('game:redeal')}>Ask for a redeal</button>}
      </div>
      <div className="hand" style={{ '--n': cards.length }}>
        {cards.map((c, i) => {
          const off = i - (cards.length - 1) / 2;
          const look = playable(c) ? 'legal' : myTurn ? 'illegal' : '';
          return (
            <button key={c.id} type="button" aria-label={cardName(c)} aria-disabled={look === 'illegal'} aria-pressed={picked === c.id}
              className={`card in-hand ${look} ${picked === c.id ? 'picked' : ''}`}
              style={{ '--off': off, '--abs': Math.abs(off) }} onClick={() => tap(c)}>
              <CardFace card={c} />
            </button>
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

function statusLine({ game: g, seats, seat, settings }) {
  const mine = g.turn === seat;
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
  useTableSounds(state);
  useEffect(() => { if (panel === 'chat') setReadAt(chat.at(-1)?.at ?? 0); }, [panel, chat]);
  useEffect(() => { if (g.phase !== 'done') setResultHidden(false); }, [g.phase]);

  const unread = panel === 'chat' ? 0 : chat.filter((m) => !m.system && m.at > readAt).length;
  const placeOf = (s) => PLACES[(s - (seat ?? 0) + 4) % 4];
  const mine = seat !== null && g.turn === seat;
  const tr = g.trickResult;
  const toggle = (name) => setPanel(panel === name ? null : name);
  const unit = settings.scoring === 'points' ? 'points' : 'courts';
  const side = (t) => (
    <div className={`side t${t} ${seat !== null && seat % 2 === t ? 'us' : ''}`}>
      <span>Team {t + 1}</span><b>{g.taken[t]}</b><small>{g.score[t]} {unit}</small>
    </div>
  );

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
            {g.indicator ? <Card card={g.indicator} /> : g.hiddenCard ? <CardBack /> : g.trump ? <Suit s={g.trump} /> : <span className="none">?</span>}
            <span>{g.indicator ? 'Your hidden trump' : g.hiddenCard ? 'Hidden trump' : g.trump ? `${SUIT_NAMES[g.trump]} trump` : 'Trump'}</span>
          </div>
          {seats.map((p, i) => <Player key={i} club={club} person={p} place={placeOf(i)} seat={i} game={g} seconds={seconds} reactions={reactions} />)}
          <CallBar club={club} />
          <div className="center">
            {g.usesPiles && g.pile > 0 && <div className="pile"><CardBack /><b>{g.pile}</b><span>in the pile</span></div>}
            <div className={tr ? `trick sweep ${tr.collected ? `to-${placeOf(tr.winner)}` : 'to-pile'}` : 'trick'}>
              {g.table.map((p) => (
                <div key={`${g.round}-${g.trickNo}-${p.seat}`} className={`played from-${placeOf(p.seat)} ${tr?.winner === p.seat ? 'winner' : ''}`}><Card card={p.card} /></div>
              ))}
            </div>
          </div>
          <p className={`status ${mine ? 'mine' : ''}`} role="status">{statusLine(state)}</p>
          {g.phase === 'trump' && mine && settings.mode !== 'hidden' && (
            <div className="trump-pick">{['S', 'H', 'C', 'D'].map((s) => <button key={s} aria-label={SUIT_NAMES[s]} onClick={() => send('game:trump', { choice: s })}><Suit s={s} /></button>)}</div>
          )}
        </div>
        {seat !== null ? <Hand state={state} send={send} /> : <p className="spectating">You are watching. Players’ cards stay private.</p>}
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
      {modal === 'leave' && (
        <Modal key="leave" title="Leave this table?" onClose={() => setModal(null)}>
          <p>{seat === null ? 'You can come back with the same link.' : 'A bot will take your seat for the rest of the round. If you only need a moment, just reopen the link later instead.'}</p>
          <div className="row"><button className="danger" onClick={leave}>Leave table</button><button onClick={() => setModal(null)}>Stay</button></div>
        </Modal>
      )}
    </div>
  );
}

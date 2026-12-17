import { useEffect, useRef, useState } from 'react';
import { Suit, SUIT_NAMES } from './Card.jsx';

const EMOJI = ['👏', '😂', '🔥', '😮', '😭', '👑', '❤️', '🫡'];

export function ChatPanel({ club }) {
  const { chat, send, state } = club;
  const [text, setText] = useState('');
  const list = useRef();
  useEffect(() => { list.current.scrollTop = list.current.scrollHeight; }, [chat]);
  const submit = async (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    const reply = await send('chat', { text });
    if (reply.ok) setText('');
  };
  return (
    <div className="chat">
      <div className="messages" ref={list} role="log">
        {chat.length === 0 && <p className="system">Say salaam to the table.</p>}
        {chat.map((m) => (m.system
          ? <p key={m.id} className="system">{m.text}</p>
          : <p key={m.id} className={m.from === state.you ? 'mine' : ''}><b>{m.name}</b>{m.text}</p>))}
      </div>
      <div className="emoji">
        {EMOJI.map((e) => <button key={e} type="button" aria-label={`React ${e}`} onClick={() => send('react', { emoji: e })}>{e}</button>)}
      </div>
      <form onSubmit={submit}>
        <input aria-label="Message" value={text} maxLength={200} placeholder="Message the table" onChange={(e) => setText(e.target.value)} />
        <button>Send</button>
      </form>
    </div>
  );
}

export const roundLabel = (r) => (r.bavney ? 'Bavney' : r.goon ? 'Goon court' : r.court ? 'Court' : r.streakCourt ? 'Seven in a row' : 'Win');

export function HistoryPanel({ game, seats, teams }) { // CHANGED: + teams (names)
  if (!game.history.length) return <p className="empty-note">Finished rounds will be listed here.</p>;
  return (
    <ol className="history">
      {game.history.slice().reverse().map((r) => (
        <li key={r.round}>
          <span className="num">{r.round}</span>
          <div><b>{teams[r.team]}</b> {r.tricks[r.team]}–{r.tricks[1 - r.team]}<small>{r.caller === null ? `Tie-break, ${SUIT_NAMES[r.trump]} drawn at random` : `${seats[r.caller].name} called ${SUIT_NAMES[r.trump]}`}</small></div>
          <Suit s={r.trump} />
          <em>{roundLabel(r)}{!game.rounds && r.points > 0 && ` +${r.points}`}</em>
        </li>
      ))}
    </ol>
  );
}

const ROWS = [['Rounds won', 'rounds'], ['Tricks taken', 'tricks'], ['Courts', 'courts'], ['Bavneys', 'bavneys'], ['Times calling trump', 'calls'], ['Won when calling', 'callsWon']];
export function StatsPanel({ game, teams }) { // CHANGED: + teams (names)
  return (
    <table className="stats">
      <thead><tr><th aria-label="Statistic" /><th>{teams[0]}</th><th>{teams[1]}</th></tr></thead>
      <tbody>
        {ROWS.map(([label, key]) => <tr key={key}><th scope="row">{label}</th><td>{game.stats[0][key]}</td><td>{game.stats[1][key]}</td></tr>)}
        <tr><th scope="row">Current winning run</th><td>{game.streak[0]}</td><td>{game.streak[1]}</td></tr>
      </tbody>
    </table>
  );
}

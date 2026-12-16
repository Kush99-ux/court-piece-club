import { useState } from 'react';
import { copyText, Icon, IconButton, Logo, Modal, PrefButtons, Segmented } from './ui.jsx';
import { MODES, Rules, SETTINGS } from './rules.jsx';
import { CallBar, Face } from './CallUi.jsx';
import { ChatPanel } from './Panels.jsx';
import { MusicPanel } from './Music.jsx';

export default function Lobby({ club }) {
  const { state, send, toast, leave } = club;
  const { settings, seats, seat, code } = state;
  const host = state.hostId === state.you;
  const me = seats[seat];
  const [moving, setMoving] = useState(null);
  const [rules, setRules] = useState(false);
  const link = `${location.origin}/?room=${code}`;
  const full = seats.every(Boolean);
  const waiting = seats.filter((p) => p && !(p.ready && p.online));
  const allReady = full && waiting.length === 0;

  const copy = async () => toast(await copyText(link) ? 'Invite link copied' : `Copy this link: ${link}`);
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Join my Court Piece table! Room code ${code}\n${link}`)}`;
  const move = (i) => {
    if (moving === null) return setMoving(i);
    if (moving !== i) send('room:swap', { a: moving, b: i });
    return setMoving(null);
  };
  const set = (key, value) => send('room:settings', { [key]: value });

  const filled = (p, i) => (
    <>
      <Face person={p} club={club} />
      <div className="who">
        <b>{p.name}{i === seat && ' (you)'}</b>
        <span className={p.ready && p.online ? 'ready' : 'not-ready'}>
          {!p.online ? 'Disconnected' : p.ready ? 'Ready' : 'Not ready'}{p.host && ' · Host'}
        </span>
      </div>
      {host && (
        <div className="slot-tools">
          <IconButton icon="swap" label={moving === null ? `Move ${p.name}` : `Swap with ${p.name}`} aria-pressed={moving === i} onClick={() => move(i)} />
          {i !== seat && <IconButton icon="close" label={`Remove ${p.name}`} onClick={() => send('room:kick', { target: p.id })} />}
        </div>
      )}
    </>
  );
  const vacant = (i) => (
    <>
      <span className="who">Empty seat</span>
      <div className="slot-tools">
        {moving !== null ? <button onClick={() => move(i)}>Move here</button> : (
          <>
            <button onClick={() => send('room:sit', { seat: i })}>Sit here</button>
            {host && <button onClick={() => send('room:bot', { seat: i })}>Add bot</button>}
          </>
        )}
      </div>
    </>
  );

  return (
    <div className="lobby">
      <header className="topbar">
        <Logo small />
        <nav><IconButton icon="help" label="Rules" onClick={() => setRules(true)} /><PrefButtons /><IconButton icon="leave" label="Leave room" onClick={leave} /></nav>
      </header>
      <main>
        <section className="share">
          <div><h1 className="room-code" aria-label={`Room code ${code}`}>{code}</h1><p>Send the link, or read out the code.</p></div>
          <div className="row">
            <button className="primary" onClick={copy}>Copy Link</button>
            <a className="button" href={whatsapp} target="_blank" rel="noreferrer">Share on WhatsApp</a>
          </div>
        </section>
        <section className="seats">
          {[0, 1].map((t) => (
            <div key={t} className={`team t${t}`}>
              <h2>Team {t + 1}</h2>
              <ul>
                {[t, t + 2].map((i) => (
                  <li key={i} className={`slot ${seats[i] ? '' : 'empty'} ${moving === i ? 'moving' : ''}`}>
                    {seats[i] ? filled(seats[i], i) : vacant(i)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {state.spectators.length > 0 && <p className="watching">Watching: {state.spectators.map((p) => p.name).join(', ')}</p>}
        </section>
        <div className="start">
          <p role="status">{!full ? `Waiting for ${seats.filter((p) => !p).length} more` : allReady ? 'Everyone is ready' : `Waiting for ${waiting.map((p) => p.name).join(', ')}`}</p>
          <CallBar club={club} />
          {me && settings.spectators && <button onClick={() => send('room:stand')}>Just watch</button>}
          {me && <button className={me.ready ? '' : 'primary'} onClick={() => send('room:ready', { ready: !me.ready })}>{me.ready ? 'Not ready' : 'I’m ready'}</button>}
          {host && <button className="primary" disabled={!allReady} onClick={() => send('room:start')}>Start game</button>}
        </div>
        <section className="settings">
          <h2>Game</h2>
          {!host && <p className="fine">Only the host can change these.</p>}
          <div className="mode-pick" role="radiogroup" aria-label="Game mode">
            {Object.entries(MODES).map(([k, m]) => (
              <button key={k} role="radio" aria-checked={settings.mode === k} disabled={!host} onClick={() => settings.mode !== k && set('mode', k)}>
                <b>{m.name}</b><span>{m.line}</span>
              </button>
            ))}
          </div>
          <details>
            <summary><Icon name="gear" /> House rules and timer</summary>
            {SETTINGS.filter((s) => !s.when || s.when(settings)).map((s) => (
              <div className="setting" key={s.key}>
                <div><b>{s.label}</b>{s.help && <p>{s.help}</p>}</div>
                <Segmented label={s.label} value={settings[s.key]} options={s.options} disabled={!host} onChange={(v) => set(s.key, v)} />
              </div>
            ))}
          </details>
        </section>
        {settings.music !== 'off' && <section className="lobby-music"><h2>Music</h2><MusicPanel club={club} /></section>}
        <section className="lobby-chat"><h2>Chat</h2><ChatPanel club={club} /></section>
      </main>
      {rules && <Modal title="Rules" wide onClose={() => setRules(false)}><Rules /></Modal>}
    </div>
  );
}

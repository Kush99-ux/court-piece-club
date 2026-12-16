import { useState } from 'react';
import { useClub } from './useClub.js';
import { storage } from './store.js';
import { Card } from './Card.jsx';
import { Logo, Modal, PrefButtons } from './ui.jsx';
import { MusicDock, Privacy } from './Music.jsx';
import { MODES, Rules } from './rules.jsx';
import Lobby from './Lobby.jsx';
import Table from './Table.jsx';

const ACES = ['S', 'H', 'C', 'D'].map((s) => ({ id: `${s}-A`, s, r: 'A', n: 14 }));

function Landing({ club }) {
  const invited = club.invitedTo;
  const [name, setName] = useState(storage.get('cpc-name') || '');
  const [code, setCode] = useState(invited);
  const [joining, setJoining] = useState(!!invited);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [privacy, setPrivacy] = useState(false);

  const run = async (action) => {
    if (!name.trim()) {
      setError('Enter a nickname first.');
      document.getElementById('nickname').focus();
      return;
    }
    setError('');
    setBusy(true);
    await action();
    setBusy(false);
  };
  const submit = (e) => {
    e.preventDefault();
    if (!joining) return run(() => club.create(name));
    if (!/^[A-Z0-9]{6}$/.test(code)) return setError('Room codes are six letters or numbers.');
    return run(() => club.join(code, name));
  };

  return (
    <div className="landing">
      <header className="topbar"><Logo small /><nav><a href="#how">How to play</a><PrefButtons /></nav></header>
      <main>
        <section className="hero">
          <div className="hero-copy">
            <h1>Court Piece Club</h1>
            <p className="tagline">Four Friends. Two Teams. One Table.</p>
            <form onSubmit={submit} className="entry">
              {invited && <p className="invite">You are invited to table <b>{invited}</b></p>}
              <label htmlFor="nickname">Your nickname</label>
              <input id="nickname" value={name} maxLength={18} autoComplete="nickname" placeholder="What friends call you" onChange={(e) => setName(e.target.value)} />
              {joining && (
                <>
                  <label htmlFor="code">Room code</label>
                  <input id="code" className="code-input" value={code} maxLength={6} autoCapitalize="characters" autoComplete="off" spellCheck="false" placeholder="ABC234" onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))} />
                </>
              )}
              {error && <p className="field-error" role="alert">{error}</p>}
              <div className="entry-actions">
                <button className="primary" disabled={busy}>{joining ? 'Join Room' : 'Create Room'}</button>
                <button type="button" onClick={() => setJoining(!joining)}>{joining ? 'Create instead' : 'Join Room'}</button>
              </div>
              <p className="fine">No sign-up. Short of four? Fill the empty seats with bots. <button type="button" className="link" onClick={() => setPrivacy(true)}>Privacy</button></p>
            </form>
          </div>
          <div className="hero-table" aria-hidden="true">
            <div className="hero-fan">{ACES.map((c) => <Card key={c.id} card={c} />)}</div>
          </div>
        </section>
        <section className="modes">
          <h2>Three ways to play</h2>
          <div>{Object.entries(MODES).map(([k, m]) => <article key={k}><h3>{m.name}</h3><p>{m.line}</p></article>)}</div>
        </section>
        <section id="how"><h2>How to play</h2><Rules /></section>
      </main>
      {privacy && <Modal title="Privacy" onClose={() => setPrivacy(false)}><Privacy /></Modal>}
    </div>
  );
}

export default function App() {
  const club = useClub();
  const { state, status, replaced, restoring, toasts } = club;
  let page = <Landing club={club} />;
  if (state) page = state.game ? <Table club={club} /> : <Lobby club={club} />;
  else if (restoring) page = <div className="restoring"><Logo /><p>Taking you back to your table…</p></div>;
  const withMusic = !!state?.music.current && club.music.listening && !replaced;
  return (
    <div className={withMusic ? 'with-music' : undefined}>
      {status !== 'online' && <div className="offline" role="status">{status === 'connecting' ? 'Connecting to the club…' : 'Connection lost. Reconnecting…'}</div>}
      {withMusic && <MusicDock club={club} />}
      {page}
      <div className="toasts" aria-live="polite">{toasts.map((t) => <p key={t.id} className={t.kind}>{t.text}</p>)}</div>
      {replaced && (
        <Modal title="Your seat is open in another tab" onClose={() => {}}>
          <p>One browser counts as one player, so only the newest tab is live.</p>
          <div className="row">
            <button className="primary" onClick={club.useHere}>Play here instead</button>
            <button onClick={club.playAsNew}>Join as another player</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

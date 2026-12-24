import { useEffect, useRef, useState } from 'react';
import { setPref, usePrefs } from './store.js';
import { Icon, IconButton, Modal } from './ui.jsx';
import { Jukebox } from './youtube.js';

/** May this person add, pause and skip? The server checks again. */
const canControl = ({ settings, seat, hostId, you }) => settings.music === 'players' ? seat !== null : settings.music === 'host' && hostId === you;
// ADDED: when every player controls the music, spectators can add songs too (and remove their own), but not pause or skip
const canAdd = ({ settings, hostId, you }) => settings.music === 'players' || (settings.music === 'host' && hostId === you);

const credit = (song) => (song.byName ? `Added by ${song.byName}` : 'Picked by YouTube autoplay');

/** The visible player. It sits beside the page, never under anything, and lives from lobby to table. */
export function MusicDock({ club }) {
  const { state, send, music } = club;
  const { current, playing } = state.music;
  const { musicVolume } = usePrefs();
  const box = useRef();
  const jukebox = useRef();
  const [problem, setProblem] = useState(null);
  const inCharge = canControl(state);

  // When nothing is queued, YouTube is asked for similar songs first.
  const leaveSong = async (event, key) => send(event, { key, similar: await jukebox.current.suggestions() });
  useEffect(() => {
    jukebox.current = new Jukebox(box.current, { volume: musicVolume, onProblem: setProblem, onEnded: (key) => leaveSong('music:ended', key) });
    return () => jukebox.current.close();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { jukebox.current.update(state.music, state.receivedAt); }, [state]);
  useEffect(() => { jukebox.current.setVolume(musicVolume); }, [musicVolume]);

  const control = (action) => send('music:control', { action, key: current.key });
  return (
    <aside className="music-dock" aria-label="Table music">
      <div className="music-video" ref={box} />
      <div className="music-info">
        <p className="music-title" title={current.title}>{current.title}</p>
        <p className={problem ? 'music-note bad' : 'music-note'} role="status">{state.music.finding ? 'Finding a similar song…' : problem ?? (playing ? credit(current) : 'Paused for everyone')}</p>
        <div className="music-buttons">
          {inCharge && <IconButton icon={playing ? 'pause' : 'play'} label={playing ? 'Pause YouTube for everyone' : 'Play YouTube for everyone'} onClick={() => control(playing ? 'pause' : 'play')} />}
          {inCharge && <IconButton icon="skip" label="Skip this song for everyone" disabled={state.music.finding} onClick={() => leaveSong('music:skip', current.key)} />}
          <IconButton icon="close" label="Stop listening (only you)" onClick={music.stop} />
        </div>
        <input type="range" min="0" max="100" value={musicVolume} aria-label="Music volume, only for you" title="Volume, only for you" onChange={(e) => setPref('musicVolume', Number(e.target.value))} />
      </div>
    </aside>
  );
}

export function MusicPanel({ club }) {
  const { state, send, music } = club;
  const { current, queue } = state.music;
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  if (state.settings.music === 'off') return <p className="empty-note">The host turned music off for this room.</p>;
  const inCharge = canControl(state);
  const adding = canAdd(state); // ADDED
  const add = async (e) => {
    e.preventDefault();
    if (!link.trim() || busy) return;
    setBusy(true);
    const reply = await send('music:add', { link });
    setBusy(false);
    if (reply.ok) { setLink(''); music.listen(); }
  };
  return (
    <div className="music-panel">
      {adding ? ( // CHANGED: inCharge -> adding
        <form onSubmit={add}>
          <input aria-label="YouTube link" value={link} maxLength={500} inputMode="url" autoComplete="off" placeholder="Paste a YouTube link" onChange={(e) => setLink(e.target.value)} />
          <button className="primary" disabled={busy || !link.trim()}>{busy ? 'Adding…' : 'Add'}</button>
        </form>
      ) : <p className="fine">{state.settings.music === 'host' ? 'Only the host controls the music.' : 'Only seated players control the music.'}</p>}
      {current && !music.listening && <button type="button" className="primary" onClick={music.listen}><Icon name="music" /> Listen with the table</button>}
      {adding && !inCharge && <p className="fine">Spectators can add songs. Players pause and skip them.</p>/* ADDED */}
      {!current && <p className="empty-note">Nothing is playing yet.{adding && ' Open YouTube, copy a song’s link and paste it above.'}</p>}
      {current && (
        <ol className="queue">
          <li className="now"><span><b>{current.title}</b><small>{state.music.playing ? 'Playing' : 'Paused'} · {credit(current)}</small></span></li>
          {queue.map((s) => (
            <li key={s.key}>
              <span><b>{s.title}</b><small>Added by {s.byName}</small></span>
              {adding && (s.by === state.you || state.hostId === state.you) && <IconButton icon="close" label={`Remove ${s.title}`} onClick={() => send('music:control', { action: 'remove', key: s.key })} />}
            </li>
          ))}
        </ol>
      )}
      <label className="check">
        <input type="checkbox" checked={state.music.auto} disabled={!inCharge} onChange={(e) => send('music:control', { action: e.target.checked ? 'auto-on' : 'auto-off', key: '' })} />
        <span><b>Autoplay</b>When the queue ends, keep going with similar songs from YouTube.</span>
      </label>
      <p className="fine">
        Songs play from YouTube, sometimes with adverts. By adding a song or listening you accept <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube’s terms</a> and our <button type="button" className="link" onClick={() => setPrivacy(true)}>privacy notes</button>.
      </p>
      {privacy && <Modal title="Privacy" onClose={() => setPrivacy(false)}><Privacy /></Modal>}
    </div>
  );
}

export const Privacy = () => (
  <div className="rules">
    <p>Court Piece Club has no accounts, adverts or tracking of its own.</p>
    <p><b>Kept in your browser:</b> your nickname, settings, the last room and a random key that holds your seat. Clearing this site’s data removes them.</p>
    <p><b>Kept on the server while a room is open:</b> nicknames, seats, the game, recent chat and the music queue. All of it is deleted when the room closes. The people in your room can see your nickname, chat and the songs you add.</p>
    <p><b>Calls:</b> voice and video go between players’ browsers, or through a relay when a direct link fails. They are not recorded. Players’ browsers can see each other’s internet addresses.</p>
    <p><b>Music:</b> the jukebox uses YouTube API Services. The YouTube player loads only after you add a song or choose to listen. From then on YouTube (Google) receives your internet address and may store cookies, as the <a href="https://www.google.com/policies/privacy" target="_blank" rel="noopener">Google Privacy Policy</a> describes. <a href="https://www.youtube.com/t/terms" target="_blank" rel="noopener">YouTube’s Terms of Service</a> apply to the videos.</p>
  </div>
);

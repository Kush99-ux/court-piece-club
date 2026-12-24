import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Avatar, IconButton, Icon, Modal } from './ui.jsx';
import { setPref, usePrefs } from './store.js'; // ADDED
import { keyFrom } from './pushToTalk.js'; // ADDED

export const useCall = (call) => useSyncExternalStore(call.subscribe, call.getSnapshot);

function Video({ stream, mirror, label }) {
  const ref = useRef();
  useEffect(() => {
    ref.current.srcObject = stream;
    ref.current.play().catch(() => {});
  }, [stream]);
  // Sound is played separately, so the picture is always muted.
  return <video ref={ref} autoPlay playsInline muted className={mirror ? 'mirror' : ''} aria-label={label} />;
}

/** A player's picture: live video when their camera is on, otherwise their initial. */
export function Face({ person, club }) {
  const media = useCall(club.call);
  const [large, setLarge] = useState(false);
  const { state } = club;
  const entry = state.call[person.id];
  const me = person.id === state.you;
  const inCall = media.status === 'active' && !!entry;
  const stream = me ? media.myVideo : media.videos[person.id];
  const link = me ? 'connected' : media.links[person.id];
  const live = inCall && stream && (me || (entry.cam && link === 'connected'));
  const speaking = inCall && media.speaking[me ? 'me' : person.id];
  // ADDED: in call debug mode, the tooltip also shows the link state and route, e.g. "connected · relay/udp ↔ srflx".
  const health = !me && inCall && media.health?.[person.id];
  const note = !entry ? null : inCall && link === 'failed' ? 'not connected' : inCall && link === 'connecting' ? 'connecting' : entry.mic ? 'microphone on' : 'muted';
  return (
    <span className={`face-tile ${live ? 'live' : ''} ${speaking ? 'speaking' : ''}`}>
      {live
        ? <button type="button" className="video-btn" aria-label={`Enlarge ${person.name}’s video`} onClick={() => setLarge(true)}><Video stream={stream} mirror={me} label={`${person.name}’s video`} /></button>
        : <Avatar person={person} />}
      {entry && <i className={`mic-tag ${link === 'failed' && inCall ? 'bad' : entry.mic ? '' : 'off'}`} title={health ? `${note} (${health})` : note} role="img" aria-label={`In the call, ${note}`}><Icon name={entry.mic ? 'mic' : 'micOff'} /></i>}
      {large && live && <Modal title={person.name} onClose={() => setLarge(false)}><div className="big-video"><Video stream={stream} mirror={me} label={`${person.name}’s video`} /></div></Modal>}
    </span>
  );
}

/**
 * ADDED: spectators who are in the call, shown beside the table so everyone knows who is listening.
 * CHANGED: now every spectator, with whose cards they follow (or who they are asking), so players can see it too.
 */
const SHOWN = 5;
export function CallWatchers({ club }) {
  const { state } = club;
  const list = state.spectators;
  if (!list.length) return null;
  const doing = (p) => (p.watching !== null && p.watching !== undefined ? `following ${state.seats[p.watching]?.name}`
    : p.asking !== null && p.asking !== undefined ? `asking ${state.seats[p.asking]?.name}` : 'watching');
  const more = list.length - SHOWN;
  return (
    <ul className="watchers" aria-label="Spectators">
      {list.slice(0, more > 0 ? SHOWN - 1 : SHOWN).map((p) => (
        <li key={p.id} title={`${p.name} is ${doing(p)}`}>
          <Face person={p} club={club} />
          <span><b>{p.name}{p.id === state.you && ' (you)'}</b> <small>{doing(p)}</small></span>
        </li>
      ))}
      {more > 0 && <li className="more" title={list.slice(SHOWN - 1).map((p) => `${p.name} is ${doing(p)}`).join('\n')}><span>+{more + 1} more</span></li>}
    </ul>
  );
}

const HOLD = 180; // ADDED: a press longer than this is "hold to talk"; a shorter one is a click, which mutes

/** ADDED: the key button in the push-to-talk menu. Click it, then press the key to use. */
function KeyPicker({ call, value }) {
  const [picking, setPicking] = useState(false);
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    if (!picking) return undefined;
    call.pickingKey = true; // the old key must not talk meanwhile
    const down = (e) => {
      e.preventDefault();
      e.stopPropagation(); // Escape cancels this, and must not close the whole menu
      if (e.code === 'Escape') return setPicking(false);
      const key = keyFrom(e);
      if (!key) return setRefused(true);
      setPref('pttKey', key);
      // Letting go of Space must not press this button again.
      window.addEventListener('keyup', (up) => up.preventDefault(), { capture: true, once: true });
      return setPicking(false);
    };
    window.addEventListener('keydown', down, true);
    return () => { call.pickingKey = false; window.removeEventListener('keydown', down, true); };
  }, [picking, call]);
  return (
    <button type="button" className="key-cap" data-picking={picking} aria-label={picking ? 'Press the key to use, or Escape to cancel' : `Push-to-talk key: ${value.label}. Change it`} title="Change the key"
      onClick={() => { setRefused(false); setPicking(!picking); }} onBlur={() => setPicking(false)}>
      <span role="status">{!picking ? value.label : refused ? 'Try another key' : 'Press a key…'}</span>
    </button>
  );
}

/** ADDED: microphone button (click: mute or unmute) with an arrow that opens and closes the push-to-talk menu. */
function MicControl({ call, media }) {
  const { ptt, pttKey } = usePrefs();
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const hold = useRef({});
  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => { if (!box.current?.contains(e.target)) setOpen(false); };
    const escape = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape); };
  }, [open]);
  useEffect(() => () => { clearTimeout(hold.current.timer); if (hold.current.on) call.talk(false); }, [call]);

  // With push to talk, pressing and holding this button talks too: phones have no key to hold.
  const press = (e) => {
    hold.current.on = false;
    if (!ptt || !media.micOn || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    hold.current.timer = setTimeout(() => { hold.current.on = true; call.talk(true); }, HOLD);
  };
  const release = () => { clearTimeout(hold.current.timer); if (hold.current.on) call.talk(false); };
  const click = () => {
    if (hold.current.on) { hold.current.on = false; return; } // the end of a hold, not a click
    call.toggleMic();
  };
  return (
    <div className="mic-split" ref={box}>
      <IconButton icon={media.micOn ? 'mic' : 'micOff'} label={!media.micOn ? 'Turn microphone on' : ptt ? `Mute microphone. Hold ${pttKey.label} or this button to talk` : 'Mute microphone'}
        badge={ptt && media.micOn ? 'PTT' : null} data-off={!media.micOn} data-talking={media.talking}
        onPointerDown={press} onPointerUp={release} onPointerCancel={() => { release(); hold.current.on = false; }} onContextMenu={(e) => ptt && e.preventDefault()} onClick={click} />
      <button type="button" className="mic-arrow" aria-label="Microphone options" title="Microphone options" aria-expanded={open} aria-controls="mic-menu" onClick={() => setOpen(!open)}><Icon name="chevron" /></button>
      {open && (
        <div className="mic-menu" id="mic-menu" role="group" aria-label="Microphone options">
          <div className="ptt-row">
            <label className="check"><input type="checkbox" checked={ptt} onChange={(e) => setPref('ptt', e.target.checked)} /><b>Push to talk</b></label>
            <KeyPicker call={call} value={pttKey} />
          </div>
          <div className="ptt-help">{ptt
            ? <>Others hear you only while you hold <span className="if-keys"><b>{pttKey.label}</b> or </span>the microphone button. A quick click on the microphone still mutes you.</>
            : 'Others hear you only while you hold a key or the microphone button.'}</div>
        </div>
      )}
    </div>
  );
}

export function CallBar({ club }) {
  const { state, call } = club;
  const media = useCall(call);
  const others = Object.keys(state.call).filter((id) => id !== state.you).length;
  if (!state.settings.calls) return null; // CHANGED: spectators can join too
  if (media.status !== 'active') {
    const joining = media.status === 'joining';
    return (
      <div className="call-bar">
        <button type="button" className="join-call" disabled={joining} onClick={() => call.join()} aria-label={others ? `Join call, ${others} in it` : 'Start a voice and video call'}>
          <Icon name="phone" /><span>{joining ? 'Joining…' : others ? `Join call (${others})` : 'Start call'}</span>
        </button>
      </div>
    );
  }
  return (
    <div className="call-bar" role="group" aria-label="Call controls">
      <MicControl call={call} media={media} />{/* CHANGED: the microphone button now has a push-to-talk menu */}
      <IconButton icon={media.camOn ? 'cam' : 'camOff'} label={media.camOn ? 'Turn camera off' : 'Turn camera on'} data-off={!media.camOn} disabled={media.camBusy} onClick={() => call.toggleCam()} />
      <IconButton icon="hangUp" label="Leave call" data-hangup onClick={() => call.leave()} />
    </div>
  );
}

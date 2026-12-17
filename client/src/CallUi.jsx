import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Avatar, IconButton, Icon, Modal } from './ui.jsx';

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

/** ADDED: spectators who are in the call, shown beside the table so everyone knows who is listening. */
export function CallWatchers({ club }) {
  const { state } = club;
  const inCall = state.spectators.filter((p) => state.call[p.id]);
  if (!inCall.length) return null;
  return (
    <ul className="watchers" aria-label="Spectators in the call">
      {inCall.map((p) => <li key={p.id} title={`${p.name} is watching`}><Face person={p} club={club} /><span>{p.name}{p.id === state.you && ' (you)'}</span></li>)}
    </ul>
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
      <IconButton icon={media.micOn ? 'mic' : 'micOff'} label={media.micOn ? 'Mute microphone' : 'Turn microphone on'} data-off={!media.micOn} onClick={() => call.toggleMic()} />
      <IconButton icon={media.camOn ? 'cam' : 'camOff'} label={media.camOn ? 'Turn camera off' : 'Turn camera on'} data-off={!media.camOn} disabled={media.camBusy} onClick={() => call.toggleCam()} />
      <IconButton icon="hangUp" label="Leave call" data-hangup onClick={() => call.leave()} />
    </div>
  );
}

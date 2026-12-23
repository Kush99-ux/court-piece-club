import { useEffect, useRef, useState } from 'react';
import { setPref, usePrefs } from './store.js';

const ICONS = {
  chat: 'M4 5h16v11H9l-5 4z',
  history: 'M5 20V11M12 20V4M19 20v-6',
  sound: 'M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11',
  mute: 'M4 9v6h4l5 4V5L8 9zM17 9.5l5 5M22 9.5l-5 5',
  full: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  theme: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  mic: 'M12 15a3.5 3.5 0 0 0 3.5-3.5v-5a3.5 3.5 0 0 0-7 0v5A3.5 3.5 0 0 0 12 15zM5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3',
  micOff: 'M15.5 9V6.5a3.5 3.5 0 0 0-7 0v5a3.5 3.5 0 0 0 4 3.4M5.5 11.5a6.5 6.5 0 0 0 10 5.5M12 18v3M4 3l16 18',
  cam: 'M3 6h12v12H3zM15 11l6-4v10l-6-4',
  camOff: 'M8 6h7v7M15 11l6-4v10l-3-2M13 18H3V6M3 3l18 18',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A15 15 0 0 1 4 5a1 1 0 0 1 1-1z',
  hangUp: 'M3 14c5-5 13-5 18 0l-2 3-4-1.5v-2.5c-2-.6-4-.6-6 0v2.5L5 17z',
  music: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  play: 'M7 4l13 8-13 8z',
  pause: 'M8 5v14M16 5v14',
  skip: 'M5 5l10 7-10 7zM19 5v14',
  help: 'M9 9a3 3 0 1 1 4 2.8c-.8.4-1 .9-1 1.9M12 17.5v.1M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  leave: 'M14 4H5v16h9M10 12h11M17 8l4 4-4 4',
  close: 'M6 6l12 12M18 6L6 18',
  last: 'M4 8l8-3 4 11-8 3zM15 5h5v12h-3',
  swap: 'M7 4L3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7',
  chevron: 'M6 9l6 6 6-6', // ADDED
  pencil: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3', // ADDED
  hand: 'M8 15.5V6a1.5 1.5 0 0 1 3 0v5M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V5.5a1.5 1.5 0 0 1 3 0V11.5M17 11.5V8.5a1.5 1.5 0 0 1 3 0V14c0 4.4-3.1 8-7.5 8h-.6c-2.4 0-4-.9-5.5-2.7l-3.1-3.9a1.6 1.6 0 0 1 2.4-2.1L8 15.5', // ADDED: an open hand, for a pat on the back
  gear: 'M4 7h8M18 7h2M4 17h2M12 17h8M15 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM9 20a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
};
export const Icon = ({ name }) => <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[name]} /></svg>;
export const IconButton = ({ icon, label, badge, ...rest }) => (
  <button type="button" className="icon-btn" aria-label={label} title={label} {...rest}>
    <Icon name={icon} />{badge ? <i className="badge">{badge}</i> : null}
  </button>
);

export function Modal({ title, onClose, children, wide }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog ref={ref} className={wide ? 'modal wide' : 'modal'} onClose={onClose} onClick={(e) => e.target === ref.current && ref.current.close()}>
      <header><h2>{title}</h2><IconButton icon="close" label="Close" onClick={() => ref.current.close()} /></header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}

export function Segmented({ label, value, options, onChange, disabled }) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button type="button" key={String(v)} role="radio" aria-checked={v === value} disabled={disabled} onClick={() => v !== value && onChange(v)}>{text}</button>
      ))}
    </div>
  );
}

/** ADDED: the form a team member uses to name their team. Saving an empty name brings back "Team 1". */
export function TeamNameForm({ name, plain, onSave, onCancel }) {
  const [text, setText] = useState(name === plain ? '' : name);
  const submit = async (e) => {
    e.preventDefault();
    const reply = await onSave(text);
    if (reply.ok) onCancel?.();
  };
  return (
    <form className="team-form" onSubmit={submit}>
      <input aria-label="Your team’s name" value={text} maxLength={16} placeholder={plain} autoComplete="off" autoFocus={!!onCancel} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && onCancel?.()} />
      <button>Save</button>
    </form>
  );
}

export const Logo = ({ small }) => (
  <span className={small ? 'logo small' : 'logo'}>
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <rect x="9" y="12" width="30" height="42" rx="4" transform="rotate(-14 24 33)" className="l-back" />
      <rect x="22" y="10" width="30" height="42" rx="4" transform="rotate(9 37 31)" className="l-front" />
      <path transform="translate(37 31) rotate(9) scale(.21) translate(-50 -50)" className="l-suit" d="M50 6C58 24 90 40 90 62C90 75 80 82 70 82C62 82 56 78 53 71C54 82 58 89 65 94L35 94C42 89 46 82 47 71C44 78 38 82 30 82C20 82 10 75 10 62C10 40 42 24 50 6Z" />
    </svg>
    <span>Court Piece Club</span>
  </span>
);

const HUES = ['#2f6f8f', '#8a4f2d', '#6b4a86', '#35724a', '#8c3b4a', '#55673a', '#3f5795', '#7d6424'];
export const Avatar = ({ person }) => {
  const hue = HUES[[...person.id].reduce((a, c) => a + c.charCodeAt(0), 0) % HUES.length];
  // CHANGED: a dark disc with an engraved initial inside a brass ring (CSS); the colour is now only a faint tint
  return <span className="avatar" style={{ '--hue': hue }}>{person.bot ? '♜' : Array.from(person.name)[0].toUpperCase()}</span>;
};

/** Returns null when the browser has no full-screen support (iPhone Safari). */
export function toggleFullscreen() {
  const el = document.documentElement;
  if (document.fullscreenElement) return document.exitFullscreen();
  if (document.webkitFullscreenElement) { document.webkitExitFullscreen(); return true; }
  const request = el.requestFullscreen || el.webkitRequestFullscreen;
  if (!request) return null;
  return Promise.resolve(request.call(el)).catch(() => false);
}

export function PrefButtons() {
  const prefs = usePrefs();
  return (
    <>
      <IconButton icon="theme" label={prefs.theme === 'dark' ? 'Use light mode' : 'Use dark mode'} onClick={() => setPref('theme', prefs.theme === 'dark' ? 'light' : 'dark')} />
      <IconButton icon={prefs.sound ? 'sound' : 'mute'} label={prefs.sound ? 'Mute sounds' : 'Turn sounds on'} onClick={() => setPref('sound', !prefs.sound)} />
    </>
  );
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* needs https; fall back */ }
  const box = Object.assign(document.createElement('textarea'), { value: text });
  document.body.append(box);
  box.select();
  const ok = document.execCommand('copy');
  box.remove();
  return ok;
}

/** Seconds left on the current turn, ticking locally from the server's figure. */
export function useCountdown(state) {
  const [, tick] = useState(0);
  const running = state.timeLeft !== null;
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(t);
  }, [running]);
  return running ? Math.max(0, state.timeLeft - (Date.now() - state.receivedAt)) / 1000 : null;
}

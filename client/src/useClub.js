import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { getPrefs, storage } from './store.js'; // CHANGED: + getPrefs
import { playSound } from './sound.js';
import { Call } from './call.js';

const tokenNow = () => storage.get('cpc-token', 'sessionStorage') || storage.get('cpc-token');
// CHANGED: autoConnect off. The socket connects once the page is listening (see useClub), otherwise a slow device
// could miss the server's first message and stay on "Connecting to the club…".
const socket = io({ auth: (cb) => cb({ token: tokenNow() }), reconnectionDelayMax: 4000, autoConnect: false });
export const PAT_MS = 1100; // ADDED: how long a pat lights the hand and shows on the avatar
const roomInUrl = () => new URLSearchParams(location.search).get('room')?.toUpperCase() || '';

function setUrl(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code); else url.searchParams.delete('room');
  history.replaceState(null, '', url);
}

export function useClub() {
  const [status, setStatus] = useState('connecting');
  const [state, setState] = useState(null);
  const [chat, setChat] = useState([]);
  const [reactions, setReactions] = useState([]);
  const [pats, setPats] = useState([]); // ADDED: recent pats on the back, each shown for PAT_MS
  const [toasts, setToasts] = useState([]);
  const [replaced, setReplaced] = useState(false);
  const [listening, setListening] = useState(false); // to the table's music; a choice made afresh on each visit
  const call = useRef(null);
  const [restoring, setRestoring] = useState(() => !!roomInUrl() && storage.get('cpc-room') === roomInUrl());
  const inRoom = useRef(null);
  const isReplaced = useRef(false);
  const followSent = useRef(''); // ADDED: the room where your saved "who may follow your cards" choice was sent

  const toast = useCallback((text, kind = 'info') => {
    const id = Math.random();
    setToasts((t) => [...t.filter((x) => x.text !== text).slice(-2), { id, text, kind }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
  }, []);

  /** Every request resolves to the server's reply; refusals become a toast. */
  const send = useCallback((event, payload = {}) => new Promise((resolve) => {
    if (!socket.connected) {
      toast('You are offline. Reconnecting…', 'error');
      resolve({ ok: false });
      return;
    }
    socket.timeout(8000).emit(event, payload, (err, reply) => {
      const result = err ? { ok: false, error: 'The server did not answer. Please try again.' } : reply;
      if (!result.ok) toast(result.error, 'error');
      resolve(result);
    });
  }), [toast]);

  call.current ??= new Call({
    toast,
    // Connection details are sent in bursts; a lost one is retried by the call itself.
    request: (event, payload, quiet) => (quiet
      ? (socket.connected && socket.emit(event, payload), Promise.resolve({ ok: true }))
      : send(event, payload)),
  });

  const exit = useCallback((message) => {
    call.current.stop();
    inRoom.current = null;
    storage.remove('cpc-room');
    setUrl('');
    setState(null);
    setListening(false);
    setChat([]);
    setRestoring(false);
    if (message) toast(message, 'error');
  }, [toast]);

  const entered = useCallback((result) => {
    if (!result.ok) return result;
    inRoom.current = result.code;
    storage.set('cpc-room', result.code);
    setUrl(result.code);
    return result;
  }, []);

  const create = useCallback(async (name) => { storage.set('cpc-name', name); return entered(await send('room:create', { name })); }, [send, entered]);
  const join = useCallback(async (code, name, spectate = false) => {
    storage.set('cpc-name', name);
    return entered(await send('room:join', { code, name, spectate }));
  }, [send, entered]);
  const leave = useCallback(async () => { await send('room:leave'); exit(); }, [send, exit]);

  useEffect(() => {
    const on = {
      session: ({ token }) => {
        storage.set('cpc-token', token, storage.get('cpc-token', 'sessionStorage') ? 'sessionStorage' : 'localStorage');
        setStatus('online');
        const code = inRoom.current || (storage.get('cpc-room') === roomInUrl() ? roomInUrl() : '');
        if (!code || isReplaced.current) return setRestoring(false);
        socket.emit('room:join', { code, name: storage.get('cpc-name') || 'Player' }, (reply) => {
          if (reply.ok) { entered(reply); call.current.returned(); } else exit(reply.error);
          setRestoring(false);
        });
      },
      disconnect: () => { setStatus('reconnecting'); call.current.interrupted(); },
      connect_error: () => setStatus('reconnecting'),
      state: (s) => {
        if (isReplaced.current) return;
        setState({ ...s, receivedAt: Date.now() });
        call.current.update(s);
        // ADDED: your saved choice of who may follow your cards applies in every room, once you have a seat
        const mine = s.seat !== null && s.seats[s.seat];
        const want = getPrefs().follow;
        if (mine && mine.follow !== want && followSent.current !== `${s.code}/${s.you}`) {
          followSent.current = `${s.code}/${s.you}`;
          socket.emit('room:follow', { mode: want }, () => {});
        }
      },
      'call:signal': (m) => call.current.signal(m),
      'chat:history': setChat,
      chat: (m) => {
        setChat((c) => [...c.slice(-79), m]);
        if (m.system) toast(m.text, m.kind); else playSound('chat');
      },
      reaction: (r) => {
        const item = { ...r, key: Math.random() };
        setReactions((x) => [...x.slice(-7), item]);
        setTimeout(() => setReactions((x) => x.filter((y) => y !== item)), 2600);
      },
      // ADDED: someone patted a player. Everyone hears it; the hand lights up and the avatar is patted.
      pat: (p) => {
        const item = { ...p, key: Math.random() };
        setPats((x) => [...x.slice(-7), item]);
        setTimeout(() => setPats((x) => x.filter((y) => y !== item)), PAT_MS);
        playSound('pat');
      },
      tell: ({ text, kind }) => toast(text, kind), // ADDED: a message for you alone
      kicked: () => exit('The host removed you from the room'),
      closed: ({ reason }) => exit(reason),
      replaced: () => { isReplaced.current = true; call.current.stop(); setReplaced(true); },
    };
    Object.entries(on).forEach(([e, f]) => socket.on(e, f));
    socket.connect(); // ADDED: only now, with every listener in place (does nothing if already connected)
    return () => Object.entries(on).forEach(([e, f]) => socket.off(e, f));
  }, [entered, exit, toast]);

  return {
    music: { listening, listen: () => setListening(true), stop: () => setListening(false) },
    call: call.current, status, state, chat, reactions, pats, toasts, // CHANGED: + pats
    replaced, restoring, toast, send, create, join, leave,
    invitedTo: roomInUrl(),
    useHere: () => location.reload(),
    /** Gives this tab its own identity, so one browser can hold two players. */
    playAsNew: () => {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      storage.set('cpc-token', Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''), 'sessionStorage');
      storage.remove('cpc-room');
      location.reload();
    },
  };
}

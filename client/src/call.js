/**
 * Voice and video between the people at one table (CHANGED: players and spectators). Each pair has a direct WebRTC
 * connection; the game server only passes along the messages that set it up.
 *
 * For each pair, the player with the lower id always makes the offers, so offers never collide.
 * Both directions of audio and video are agreed once, and the microphone and camera are then
 * switched by swapping tracks, with no renegotiation.
 */
import { getPrefs, onPrefs } from './store.js'; // ADDED
import { isTalkKey } from './pushToTalk.js'; // ADDED

const VIDEO = { width: { ideal: 320 }, height: { ideal: 320 }, frameRate: { ideal: 20, max: 24 }, facingMode: 'user' };
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

// ADDED: recovery timings. A link that is not connected after CONNECT_TIMEOUT is restarted, even if the
// browser never reports 'failed' (for example because an offer or answer was lost on the way).
const CONNECT_TIMEOUT = 20_000;
const MAX_TRIES = 3; // fast attempts before the player is told the link failed
const TALK_TAIL = 200; // ADDED: push to talk stays open this long after letting go, so the last word is not cut off
const ANNOUNCE_GAP = 300; // ADDED: at most this often, tell the others whether the microphone is on
const SLOW_RETRY = 30_000; // after that, keep trying quietly in case the network changes

// ADDED: call health logging. On in `npm run dev`; on the live site, open it once with ?callDebug=1
// (and ?callDebug=0 to switch it off). Then type callHealth() in the browser console for a table.
const debugOn = () => {
  try {
    const q = new URLSearchParams(window.location.search).get('callDebug');
    if (q === '1') localStorage.setItem('cpc-call-debug', '1');
    if (q === '0') localStorage.removeItem('cpc-call-debug');
    return import.meta.env.DEV || localStorage.getItem('cpc-call-debug') === '1';
  } catch { return import.meta.env.DEV; }
};
const hasRelay = (servers = []) => servers.some((s) => [s.urls].flat().some((u) => /^turns?:/.test(u)));

const mediaProblem = (err, what) => {
  if (!window.isSecureContext) return 'Calls need a secure (https) address';
  if (err?.name === 'NotAllowedError') return `Your browser blocked the ${what}. Allow it in the site settings`;
  if (err?.name === 'NotFoundError') return `No ${what} was found on this device`;
  if (err?.name === 'NotReadableError') return `Another app is using the ${what}`;
  return `The ${what} could not be started`;
};

export class Call {
  constructor({ request, toast }) {
    this.request = request;
    this.toast = toast;
    this.listeners = new Set();
    this.peers = new Map(); // player id -> { session, pc, audio, video, status, ... }
    this.status = 'idle'; // idle | joining | active
    this.mic = null;
    this.cam = null;
    this.camBusy = false;
    this.muted = false; // ADDED: the player's own choice (the microphone button); it always wins over push to talk
    this.talking = false; // ADDED: push to talk is being held
    this.ptt = getPrefs().ptt; // ADDED
    this.pttKey = getPrefs().pttKey; // ADDED
    onPrefs(() => this.pushToTalkChanged()); // ADDED
    this.early = [];
    this.attempt = 0;
    this.debug = debugOn(); // ADDED
    if (this.debug) window.callHealth = () => this.health(); // ADDED
    this.publish();
  }

  subscribe = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.snapshot;

  publish() {
    this.snapshot = {
      status: this.status,
      micOn: !!this.mic && !this.muted, // CHANGED: was mic.enabled, which push to talk now switches too
      talking: this.ptt && !!this.mic?.enabled, // ADDED: push to talk is held and others can hear
      camOn: !!this.cam,
      camBusy: this.camBusy,
      myVideo: this.cam ? this.myVideo : null,
      videos: Object.fromEntries([...this.peers].map(([id, p]) => [id, p.video])),
      links: Object.fromEntries([...this.peers].map(([id, p]) => [id, p.status])),
      speaking: this.speaking ?? {},
      // ADDED: per-player link details for the debug tooltip, e.g. "connected · srflx ↔ host". Null when debug is off.
      health: this.debug ? Object.fromEntries([...this.peers].map(([id, p]) => [id, `${p.pc.connectionState}${p.route ? ` · ${p.route}` : ''}`])) : null,
    };
    this.listeners.forEach((l) => l());
  }

  // ---- joining and leaving ------------------------------------------------------------------

  async join() {
    if (this.status !== 'idle') return;
    if (!window.RTCPeerConnection) { this.toast('This browser does not support calls', 'error'); return; }
    const attempt = ++this.attempt;
    this.status = 'joining';
    this.publish();
    this.startMeter();
    const mic = await this.openMic();
    if (attempt !== this.attempt) { mic?.stop(); return; }
    this.mic = mic;
    this.applyMic(); // ADDED: with push to talk, start silent
    this.listenForKey(); // ADDED
    if (!mic && window.isSecureContext) this.toast('You joined without a microphone, so you can only listen');
    await this.enter(attempt);
  }

  async enter(attempt) {
    const reply = await this.request('call:join', { mic: !!this.mic?.enabled, cam: !!this.cam });
    if (attempt !== this.attempt) {
      if (reply.ok && this.status === 'idle') this.request('call:leave');
      return;
    }
    if (!reply.ok) { this.stop(); return; }
    this.session = reply.session;
    this.iceServers = reply.iceServers;
    // ADDED: say plainly when there is no relay, since that is the usual reason one pair cannot connect.
    if (!hasRelay(this.iceServers)) console.warn('[call] No TURN relay is configured, so players on strict networks (often mobile data) may not connect to each other. See README > Voice and video calls.');
    this.status = 'active';
    if (this.state) this.update(this.state);
    this.early.splice(0).forEach((s) => this.signal(s));
    this.publish();
  }

  leave() {
    const wasIn = this.status === 'active';
    this.stop();
    if (wasIn) this.request('call:leave');
  }

  /** Releases the microphone, camera and every connection. */
  stop() {
    this.attempt++;
    this.stopListeningForKey(); // ADDED
    this.closePeers();
    this.mic?.stop();
    this.cam?.stop();
    Object.assign(this, { mic: null, cam: null, myVideo: null, camBusy: false, session: null, early: [], status: 'idle', resume: false, speaking: {}, muted: false, talking: false }); // CHANGED: + muted, talking
    clearInterval(this.meter);
    this.stopWaitingForTap(); // ADDED
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.publish();
  }

  /** The game connection dropped. Keep the microphone and camera, and go back in on return. */
  interrupted() {
    if (this.status !== 'active') { if (this.status === 'joining') this.stop(); return; }
    this.closePeers();
    this.session = null;
    this.status = 'joining';
    this.resume = true;
    this.publish();
  }

  returned() {
    if (!this.resume) return;
    this.resume = false;
    if (this.status === 'joining') this.enter(this.attempt);
  }

  // ---- own microphone and camera ------------------------------------------------------------

  async openMic() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: AUDIO });
      const [track] = stream.getAudioTracks();
      track.onended = () => { if (this.mic === track) { this.mic = null; this.announce(); } };
      return track;
    } catch (err) {
      this.toast(mediaProblem(err, 'microphone'), 'error');
      return null;
    }
  }

  async toggleMic() {
    if (this.mic) { this.muted = !this.muted; this.applyMic(); } // CHANGED: remembers "muted" separately from push to talk
    else {
      const attempt = this.attempt;
      const mic = await this.openMic();
      if (!mic) return;
      if (attempt !== this.attempt || this.mic) { mic.stop(); return; }
      this.mic = mic;
      this.muted = false; // ADDED
      this.applyMic(); // ADDED
      this.share('audio', mic);
    }
    this.announce();
  }

  // ADDED: push to talk. The microphone is open when it is not muted and, with push to talk, only while held.
  applyMic() { if (this.mic) this.mic.enabled = !this.muted && (!this.ptt || this.talking); }

  /** Called when the push-to-talk key, or the microphone button, is pressed (true) or let go (false). */
  talk(on) {
    clearTimeout(this.tail);
    if (!on) { if (this.talking) this.tail = setTimeout(() => this.setTalking(false), TALK_TAIL); return; }
    if (!this.ptt || this.status !== 'active') return;
    if (!this.mic || this.muted) { this.toast('Your microphone is muted. Click it to unmute'); return; }
    this.setTalking(true);
  }

  setTalking(on) {
    clearTimeout(this.tail);
    if (this.talking === on) return;
    this.talking = on;
    this.applyMic();
    this.publish();
    this.announceSoon();
  }

  pushToTalkChanged() {
    const { ptt, pttKey } = getPrefs();
    if (ptt === this.ptt && pttKey === this.pttKey) return;
    Object.assign(this, { ptt, pttKey, talking: false, keyHeld: false });
    clearTimeout(this.tail);
    this.applyMic();
    if (this.status === 'active') this.announce(); else this.publish();
  }

  listenForKey() {
    if (this.keys) return;
    const down = (e) => {
      if (!this.ptt || this.pickingKey || !isTalkKey(e, getPrefs().pttKey)) return;
      e.preventDefault(); // so Space, for example, does not also press the focused button or scroll
      if (e.repeat) return;
      this.keyHeld = true;
      this.talk(true);
    };
    const up = (e) => {
      if (!this.keyHeld || e.code !== getPrefs().pttKey.code) return;
      e.preventDefault();
      this.keyHeld = false;
      this.talk(false);
    };
    // Letting go of the key in another window is never reported, so leaving this one closes the microphone.
    const away = () => { this.keyHeld = false; this.setTalking(false); };
    this.keys = [['keydown', down], ['keyup', up], ['blur', away]];
    for (const [type, fn] of this.keys) window.addEventListener(type, fn, type !== 'blur');
  }

  stopListeningForKey() {
    for (const [type, fn] of this.keys ?? []) window.removeEventListener(type, fn, type !== 'blur');
    this.keys = null;
    this.keyHeld = false;
    clearTimeout(this.tail);
    clearTimeout(this.saying);
  }

  /** Quick taps of the key are grouped, so they cannot flood the server. The last one is always sent. */
  announceSoon() {
    clearTimeout(this.saying);
    const wait = (this.saidAt ?? 0) + ANNOUNCE_GAP - Date.now();
    const say = () => { if (this.status === 'active') this.announce(); };
    if (wait <= 0) say(); else this.saying = setTimeout(say, wait);
  }

  async toggleCam() {
    if (this.camBusy) return;
    if (this.cam) {
      this.cam.stop(); // also turns the camera light off
      this.cam = null;
      this.share('video', null);
      this.announce();
      return;
    }
    const attempt = this.attempt;
    this.camBusy = true;
    this.publish();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: VIDEO });
      const [track] = stream.getVideoTracks();
      if (attempt !== this.attempt) { track.stop(); return; }
      this.cam = track;
      this.myVideo = stream;
      track.onended = () => { if (this.cam === track) { this.cam = null; this.share('video', null); this.announce(); } };
      this.share('video', track);
    } catch (err) {
      if (attempt === this.attempt) this.toast(mediaProblem(err, 'camera'), 'error');
    }
    if (attempt !== this.attempt) return;
    this.camBusy = false;
    this.announce();
  }

  share(kind, track) {
    for (const p of this.peers.values()) p[`${kind}Sender`]?.replaceTrack(track).catch(() => {});
  }

  announce() {
    this.publish();
    this.saidAt = Date.now(); // ADDED
    if (this.status === 'active') this.request('call:media', { mic: !!this.mic?.enabled, cam: !!this.cam });
  }

  // ---- connections --------------------------------------------------------------------------

  /** Called with every room state: opens links to newcomers and closes links to leavers. */
  update(state) {
    this.state = state;
    if (this.status !== 'active') return;
    if (state.call[state.you]?.session !== this.session) {
      // The server took us out: calls were switched off, or there was no room for us as a spectator.
      if (!state.call[state.you]) this.stop();
      return;
    }
    let changed = false;
    for (const [id, p] of this.peers) {
      if (state.call[id]?.session !== p.session) { this.closePeer(id); changed = true; }
    }
    for (const [id, entry] of Object.entries(state.call)) {
      if (id !== state.you && !this.peers.has(id)) { this.openPeer(id, entry.session); changed = true; }
    }
    if (changed) this.publish();
  }

  openPeer(id, session) {
    const pc = new RTCPeerConnection({ iceServers: this.iceServers });
    // CHANGED: added tries and timer. One timer per link now covers 'disconnected', 'failed' and "never connected".
    const peer = { session, pc, status: 'connecting', video: new MediaStream(), queue: Promise.resolve(), waiting: [], offers: this.state.you < id, tries: 0, timer: null };
    this.peers.set(id, peer);
    const send = (data) => this.request('call:signal', { to: id, session, data }, true);
    // ADDED: run reconnect() after ms, replacing any earlier plan.
    peer.later = (ms) => { clearTimeout(peer.timer); peer.timer = setTimeout(() => this.reconnect(id, peer, send), ms); };

    pc.onicecandidate = ({ candidate }) => { if (candidate) send({ candidate: candidate.toJSON() }); };
    pc.ontrack = ({ track }) => {
      if (track.kind === 'video') peer.video.addTrack(track);
      else this.hear(peer, track);
      this.publish();
    };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      this.log(id, `connection: ${s}`); // ADDED
      if (s !== 'connected') peer.route = null; // ADDED: the old route no longer applies
      // CHANGED: the timer used to be cleared on every change (e.g. 'new' -> 'connecting'), which would also
      // cancel the connect watchdog. Now only a real connection cancels it.
      if (s === 'connected') { clearTimeout(peer.timer); peer.status = 'connected'; peer.tries = 0; this.checkRoute(id, peer); }
      if (s === 'disconnected') peer.later(4000);
      // CHANGED: after giving up, the slow retry timer handles it instead of retrying at full speed.
      if (s === 'failed' && peer.tries <= MAX_TRIES) this.reconnect(id, peer, send);
      this.publish();
    };
    peer.offer = (options) => {
      peer.queue = peer.queue.then(async () => {
        if (pc.signalingState === 'closed') return;
        // CHANGED: an earlier offer that never got an answer left the link in 'have-local-offer', and every
        // restart offer after that was skipped silently, so the link could never recover. Withdraw it first.
        if (pc.signalingState === 'have-local-offer') {
          this.log(id, 'withdrawing an unanswered offer before restarting');
          await pc.setLocalDescription({ type: 'rollback' });
        }
        if (pc.signalingState !== 'stable') { this.log(id, `offer skipped in state ${pc.signalingState}`); return; }
        await pc.setLocalDescription(await pc.createOffer(options));
        send({ description: pc.localDescription.toJSON() });
        peer.offeredAt = Date.now(); // ADDED
      }).catch((err) => this.log(id, 'offer failed', err)); // CHANGED: was silent
    };
    peer.handle = async ({ description, candidate, restart }) => {
      // CHANGED: ignore a restart request if we sent an offer moments ago: it is still on its way, and
      // replacing it would cross the two answers and cost another round.
      if (restart) {
        const fresh = pc.signalingState === 'have-local-offer' && Date.now() - peer.offeredAt < 5000;
        if (peer.offers && !fresh) peer.offer({ iceRestart: true });
        return;
      }
      if (candidate) {
        if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {});
        else peer.waiting.push(candidate);
        return;
      }
      if ((description.type === 'offer') === peer.offers) return;
      await pc.setRemoteDescription(description);
      for (const c of peer.waiting.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      if (description.type !== 'offer') return;
      for (const t of pc.getTransceivers()) {
        const { kind } = t.receiver.track;
        t.direction = 'sendrecv';
        peer[`${kind}Sender`] = t.sender;
        await t.sender.replaceTrack(kind === 'audio' ? this.mic : this.cam);
      }
      await pc.setLocalDescription(await pc.createAnswer());
      send({ description: pc.localDescription.toJSON() });
    };

    if (peer.offers) {
      peer.audioSender = pc.addTransceiver(this.mic ?? 'audio', { direction: 'sendrecv' }).sender;
      peer.videoSender = pc.addTransceiver(this.cam ?? 'video', { direction: 'sendrecv' }).sender;
      peer.offer();
    }
    peer.later(CONNECT_TIMEOUT); // ADDED: if this link is not up in time, restart it (both sides arm this)
    return peer;
  }

  // CHANGED: no longer gives up for good after 3 tries. It warns once, marks the link 'failed', and keeps
  // retrying every 30 seconds, so the link can still come back (e.g. after a switch to Wi-Fi).
  reconnect(id, peer, send) {
    if (this.peers.get(id) !== peer || peer.pc.connectionState === 'closed') return;
    if (peer.pc.connectionState === 'connected') { clearTimeout(peer.timer); return; } // ADDED: it came back by itself
    peer.tries += 1;
    this.log(id, `restart attempt ${peer.tries}`);
    if (peer.tries > MAX_TRIES) {
      if (peer.status !== 'failed') {
        peer.status = 'failed';
        this.toast(`No call connection with ${this.nameOf(id)}. Try another network, such as Wi-Fi`, 'error');
      }
    } else peer.status = 'connecting';
    if (peer.offers) peer.offer({ iceRestart: true });
    else send({ restart: true });
    peer.later(peer.tries > MAX_TRIES ? SLOW_RETRY : CONNECT_TIMEOUT); // ADDED: check again later
    this.publish();
  }

  signal(msg) {
    if (this.status === 'joining') { this.early.push(msg); return; }
    if (this.status !== 'active') return;
    // ADDED: the server always sends the room state before relaying a player's messages, so a message from a
    // session the state does not list is from an old connection. Opening a link for it would only be torn down.
    if (this.state?.call[msg.from]?.session !== msg.session) { this.log(msg.from, 'ignored a message from an old call session'); return; }
    let peer = this.peers.get(msg.from);
    if (peer && peer.session !== msg.session) { this.closePeer(msg.from); peer = null; }
    peer ??= this.openPeer(msg.from, msg.session);
    peer.queue = peer.queue.then(() => peer.handle(msg.data)).catch((err) => this.log(msg.from, 'could not use a message', err)); // CHANGED: was silent
  }

  closePeer(id) {
    const p = this.peers.get(id);
    this.peers.delete(id);
    clearTimeout(p.timer); // CHANGED: was p.retry
    p.pc.onconnectionstatechange = null;
    p.pc.close();
    if (p.audio) { p.audio.pause(); p.audio.srcObject = null; } // CHANGED: also pause
  }

  closePeers() { for (const id of [...this.peers.keys()]) this.closePeer(id); }

  // ---- listening ----------------------------------------------------------------------------

  // CHANGED: one audio element per player, reused. Before, every ontrack made a new element and a new level
  // meter, and the old ones were never stopped, so a repeat event could play the same voice twice.
  hear(peer, track) {
    if (peer.audioTrack === track) return;
    peer.audioTrack = track;
    const stream = new MediaStream([track]);
    peer.audio ??= new Audio();
    peer.audio.autoplay = true;
    peer.audio.srcObject = stream;
    peer.level = this.listenTo(stream);
    this.play(peer.audio);
  }

  // ADDED: if the browser blocks sound until the player taps, say so, and on the first tap or key press
  // start every player's sound (not just one, as before) and wake the level meter.
  play(audio) {
    audio.play().catch((err) => { if (err?.name === 'NotAllowedError') this.waitForTap(); });
  }

  waitForTap() {
    if (this.tapWait) return;
    this.tapWait = () => {
      this.stopWaitingForTap();
      this.ctx?.resume().catch(() => {});
      for (const p of this.peers.values()) if (p.audio?.paused && p.audio.srcObject) this.play(p.audio);
    };
    window.addEventListener('pointerdown', this.tapWait);
    window.addEventListener('keydown', this.tapWait);
    this.toast('Tap anywhere to hear the call');
  }

  stopWaitingForTap() {
    if (!this.tapWait) return;
    window.removeEventListener('pointerdown', this.tapWait);
    window.removeEventListener('keydown', this.tapWait);
    this.tapWait = null;
  }

  // ---- call health (debugging) --------------------------------------------------------------
  // ADDED: this whole section.

  nameOf(id) { return [...(this.state?.seats ?? []), ...(this.state?.spectators ?? [])].find((s) => s?.id === id)?.name ?? 'A player'; } // CHANGED: + spectators

  log(id, ...what) { if (this.debug) console.info(`[call] ${this.nameOf(id)}:`, ...what); }

  /**
   * Finds which route a connected link uses: host = same network, srflx = direct through the routers
   * (found with STUN), relay = through the TURN server. Shown as "mine ↔ theirs".
   */
  async checkRoute(id, peer, quiet = false) {
    if (!this.debug) return;
    try {
      const stats = await peer.pc.getStats();
      let pair;
      stats.forEach((r) => { if (r.type === 'transport' && r.selectedCandidatePairId) pair = stats.get(r.selectedCandidatePairId); });
      stats.forEach((r) => { if (!pair && r.type === 'candidate-pair' && (r.selected || (r.nominated && r.state === 'succeeded'))) pair = r; });
      const mine = pair && stats.get(pair.localCandidateId);
      const theirs = pair && stats.get(pair.remoteCandidateId);
      peer.route = mine ? `${mine.candidateType}${mine.relayProtocol ? `/${mine.relayProtocol}` : ''} ↔ ${theirs?.candidateType ?? '?'}` : null;
      if (!quiet) this.log(id, `route: ${peer.route ?? 'unknown'}`);
      this.publish();
    } catch { /* the link closed meanwhile */ }
  }

  /** Type callHealth() in the browser console (debug mode) for a table of every link. */
  async health() {
    const rows = {};
    for (const [id, p] of this.peers) {
      if (p.pc.connectionState === 'connected') await this.checkRoute(id, p, true);
      rows[this.nameOf(id)] = { status: p.status, connection: p.pc.connectionState, ice: p.pc.iceConnectionState, signaling: p.pc.signalingState, route: p.route ?? '-', restarts: p.tries };
    }
    console.table(rows);
    if (!hasRelay(this.iceServers)) console.warn('[call] No TURN relay configured.');
    return rows;
  }

  startMeter() {
    try { this.ctx = new AudioContext(); } catch { this.ctx = null; }
    this.speaking = {};
    this.meter = setInterval(() => {
      if (this.mic && this.metered !== this.mic) {
        this.metered = this.mic;
        this.myLevel = this.listenTo(new MediaStream([this.mic]));
      }
      const now = {};
      if (this.mic?.enabled && this.myLevel?.() > 0.03) now.me = true;
      for (const [id, p] of this.peers) if (p.level?.() > 0.03) now[id] = true;
      if (Object.keys(now).join() === Object.keys(this.speaking).join()) return;
      this.speaking = now;
      this.publish();
    }, 250);
  }

  /** Returns a function giving the current loudness, 0 to 1. */
  listenTo(stream) {
    if (!this.ctx) return null;
    try {
      const analyser = this.ctx.createAnalyser();
      analyser.fftSize = 512;
      this.ctx.createMediaStreamSource(stream).connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      return () => {
        analyser.getFloatTimeDomainData(data);
        return Math.sqrt(data.reduce((t, v) => t + v * v, 0) / data.length);
      };
    } catch { return null; }
  }
}

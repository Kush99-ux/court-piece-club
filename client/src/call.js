/**
 * Voice and video between the players at one table. Each pair of players has a direct WebRTC
 * connection; the game server only passes along the messages that set it up.
 *
 * For each pair, the player with the lower id always makes the offers, so offers never collide.
 * Both directions of audio and video are agreed once, and the microphone and camera are then
 * switched by swapping tracks, with no renegotiation.
 */
const VIDEO = { width: { ideal: 320 }, height: { ideal: 320 }, frameRate: { ideal: 20, max: 24 }, facingMode: 'user' };
const AUDIO = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };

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
    this.early = [];
    this.attempt = 0;
    this.publish();
  }

  subscribe = (listener) => { this.listeners.add(listener); return () => this.listeners.delete(listener); };
  getSnapshot = () => this.snapshot;

  publish() {
    this.snapshot = {
      status: this.status,
      micOn: !!this.mic?.enabled,
      camOn: !!this.cam,
      camBusy: this.camBusy,
      myVideo: this.cam ? this.myVideo : null,
      videos: Object.fromEntries([...this.peers].map(([id, p]) => [id, p.video])),
      links: Object.fromEntries([...this.peers].map(([id, p]) => [id, p.status])),
      speaking: this.speaking ?? {},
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
    this.closePeers();
    this.mic?.stop();
    this.cam?.stop();
    Object.assign(this, { mic: null, cam: null, myVideo: null, camBusy: false, session: null, early: [], status: 'idle', resume: false, speaking: {} });
    clearInterval(this.meter);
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
    if (this.mic) this.mic.enabled = !this.mic.enabled;
    else {
      const attempt = this.attempt;
      const mic = await this.openMic();
      if (!mic) return;
      if (attempt !== this.attempt || this.mic) { mic.stop(); return; }
      this.mic = mic;
      this.share('audio', mic);
    }
    this.announce();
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
    if (this.status === 'active') this.request('call:media', { mic: !!this.mic?.enabled, cam: !!this.cam });
  }

  // ---- connections --------------------------------------------------------------------------

  /** Called with every room state: opens links to newcomers and closes links to leavers. */
  update(state) {
    this.state = state;
    if (this.status !== 'active') return;
    if (state.call[state.you]?.session !== this.session) {
      // The server took us out: calls were switched off, or we left our seat.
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
    const peer = { session, pc, status: 'connecting', video: new MediaStream(), queue: Promise.resolve(), waiting: [], offers: this.state.you < id };
    this.peers.set(id, peer);
    const send = (data) => this.request('call:signal', { to: id, session, data }, true);

    pc.onicecandidate = ({ candidate }) => { if (candidate) send({ candidate: candidate.toJSON() }); };
    pc.ontrack = ({ track }) => {
      if (track.kind === 'video') peer.video.addTrack(track);
      else this.hear(peer, track);
      this.publish();
    };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      clearTimeout(peer.retry);
      if (s === 'connected') { peer.status = 'connected'; peer.tries = 0; }
      if (s === 'disconnected') peer.retry = setTimeout(() => this.reconnect(id, peer, send), 4000);
      if (s === 'failed') this.reconnect(id, peer, send);
      this.publish();
    };
    peer.offer = (options) => {
      peer.queue = peer.queue.then(async () => {
        if (pc.signalingState !== 'stable') return;
        await pc.setLocalDescription(await pc.createOffer(options));
        send({ description: pc.localDescription.toJSON() });
      }).catch(() => {});
    };
    peer.handle = async ({ description, candidate, restart }) => {
      if (restart) { if (peer.offers) peer.offer({ iceRestart: true }); return; }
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
    return peer;
  }

  reconnect(id, peer, send) {
    if (this.peers.get(id) !== peer) return;
    peer.tries = (peer.tries ?? 0) + 1;
    if (peer.tries > 3) {
      peer.status = 'failed';
      const name = this.state.seats.find((s) => s?.id === id)?.name ?? 'A player';
      this.toast(`No call connection with ${name}. Try another network, such as Wi-Fi`, 'error');
      this.publish();
      return;
    }
    peer.status = 'connecting';
    if (peer.offers) peer.offer({ iceRestart: true });
    else send({ restart: true });
    this.publish();
  }

  signal(msg) {
    if (this.status === 'joining') { this.early.push(msg); return; }
    if (this.status !== 'active') return;
    let peer = this.peers.get(msg.from);
    if (peer && peer.session !== msg.session) { this.closePeer(msg.from); peer = null; }
    peer ??= this.openPeer(msg.from, msg.session);
    peer.queue = peer.queue.then(() => peer.handle(msg.data)).catch(() => {});
  }

  closePeer(id) {
    const p = this.peers.get(id);
    this.peers.delete(id);
    clearTimeout(p.retry);
    p.pc.onconnectionstatechange = null;
    p.pc.close();
    if (p.audio) p.audio.srcObject = null;
  }

  closePeers() { for (const id of [...this.peers.keys()]) this.closePeer(id); }

  // ---- listening ----------------------------------------------------------------------------

  hear(peer, track) {
    const stream = new MediaStream([track]);
    peer.audio = new Audio();
    peer.audio.srcObject = stream;
    peer.level = this.listenTo(stream);
    const play = () => peer.audio.play().catch(() => {
      // The browser wants a tap before it plays sound.
      window.addEventListener('pointerdown', play, { once: true });
    });
    play();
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

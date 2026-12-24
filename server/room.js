/**
 * One private table: people, seats, settings and the current match.
 * Node runs each action to completion before the next, so simultaneous client events are
 * serialised here and every one is validated against the state left by the one before it.
 */
import crypto from 'node:crypto';
import * as engine from './engine.js';
import { GameError } from './engine.js';
import { botAction } from './bots.js';
import { Music } from './music.js';
import { SUIT_NAMES } from './cards.js'; // ADDED
import { DEFAULT_SETTINGS, mergeSettings } from './settings.js';

const BOT_NAMES = ['Ustad Bot', 'Begum Bot', 'Nawab Bot', 'Rani Bot', 'Munshi Bot', 'Sahib Bot', 'Chacha Bot'];
const DECLINE_WAIT_MS = 60_000; // ADDED: after a player says no, that spectator waits this long before asking again
const CALL_SPECTATORS = 4; // ADDED: every person in a call connects to every other, so more would strain phones
const deny = (m) => { throw new GameError(m); };

export class Room {
  /** emit(socketId, event, payload) is supplied by the transport. */
  constructor(code, { emit, config, now = Date.now }) {
    Object.assign(this, { code, emit, config, now });
    this.people = new Map(); // id -> { id, name, socketId, bot, ready, offlineAt }
    this.seats = [null, null, null, null];
    this.hostId = null;
    this.settings = { ...DEFAULT_SETTINGS };
    this.teamNames = ['', '']; // ADDED: chosen by the teams; empty means "Team 1" / "Team 2"
    // ADDED: spectator id -> the seat whose cards they follow. Kept when they leave, so leaving and coming back
    // cannot be used to switch in the middle of a round. Cleared in the lobby.
    this.watching = new Map();
    // ADDED: who may follow whom. A player's own choice (person.follow): 'open' (anyone), 'ask' (they approve each
    // spectator) or 'hidden' (nobody). requests: spectator id -> { seat, player } they asked; allowed: player id ->
    // spectators they said yes to (kept for the room, until they hide their cards); declined: "spectator>player" ->
    // when, so a refused spectator cannot keep asking.
    this.requests = new Map();
    this.allowed = new Map();
    this.declined = new Map();
    this.match = null;
    this.votes = new Set();
    this.kicked = new Set();
    this.call = new Map(); // id -> { session, mic, cam }, for people in the voice and video call
    this.chat = [];
    this.music = new Music(now);
    this.timer = null;
    this.hostTimer = null;
    this.turnKey = null;
    this.deadline = null;
    this.dealSeen = null; // ADDED: the deal record the current pause belongs to
    this.dealUntil = 0; // ADDED: time when the deal animation has finished everywhere
    this.touch();
  }

  touch() { this.lastActive = this.now(); }
  destroy() { clearTimeout(this.timer); clearTimeout(this.hostTimer); }

  get inGame() { return !!this.match; }
  get roundActive() { return this.inGame && this.match.phase !== 'done'; }
  seatOf(id) { const i = this.seats.indexOf(id); return i < 0 ? null : i; }
  online(id) { const p = this.people.get(id); return !!p && (p.bot || !!p.socketId); }

  // ---- people -------------------------------------------------------------------------------

  join(id, name, socketId, spectate = false) {
    if (this.kicked.has(id)) deny('The host removed you from this room');
    let person = this.people.get(id);
    const returning = !!person;
    let replaced = null;
    if (person) {
      if (person.socketId && person.socketId !== socketId) replaced = person.socketId;
    } else {
      const free = this.seats.indexOf(null);
      const asSpectator = spectate || this.inGame || free < 0;
      if (asSpectator && !this.settings.spectators) deny(this.inGame ? 'This game has already started' : 'This room is full');
      if (asSpectator && this.spectatorCount() >= 20) deny('This room has too many spectators');
      person = { id, name: this.uniqueName(name), bot: false, ready: false, follow: 'open' }; // CHANGED: + follow
      this.people.set(id, person);
      if (!asSpectator) this.seats[free] = id;
    }
    this.call.delete(id);
    person.socketId = socketId;
    person.offlineAt = null;
    this.hostId ??= id;
    if (!this.online(this.hostId)) this.passHost();
    this.touch();
    this.notice(returning ? `${person.name} is back` : `${person.name} joined${this.seatOf(id) === null ? ' as a spectator' : ''}`);
    return replaced;
  }

  spectatorCount() { return [...this.people.keys()].filter((id) => this.seatOf(id) === null).length; }

  uniqueName(name) {
    const taken = new Set([...this.people.values()].map((p) => p.name.toLowerCase()));
    let out = name;
    for (let i = 2; taken.has(out.toLowerCase()); i++) out = `${name} ${i}`;
    return out;
  }

  disconnect(id, socketId) {
    const p = this.people.get(id);
    if (!p || p.socketId !== socketId) return;
    this.call.delete(id);
    p.socketId = null;
    p.offlineAt = this.now();
    if (!this.inGame) p.ready = false;
    this.notice(`${p.name} lost connection`, 'warn');
    if (id === this.hostId) {
      clearTimeout(this.hostTimer);
      this.hostTimer = setTimeout(() => {
        if (!this.online(this.hostId) && this.passHost()) this.sync();
      }, this.config.disconnectGraceMs);
      this.hostTimer.unref?.();
    }
    this.countVotes();
    this.sync();
  }

  leave(id) {
    const p = this.people.get(id);
    if (!p) return;
    const seat = this.seatOf(id);
    this.people.delete(id);
    this.votes.delete(id);
    this.call.delete(id);
    this.requests.delete(id); // ADDED (requests to them go when their seat changes hands, see pruneFollowing)
    if (seat !== null) this.seats[seat] = this.inGame ? this.makeBot().id : null;
    this.notice(`${p.name} left${seat !== null && this.inGame ? '; a bot took the seat' : ''}`, 'warn');
    if (id === this.hostId) { this.hostId = null; this.passHost(); }
    this.touch();
    this.countVotes();
    this.sync();
  }

  passHost() {
    const humans = [...this.people.values()].filter((p) => !p.bot && p.socketId && p.id !== this.hostId);
    const next = humans.find((p) => this.seatOf(p.id) !== null) ?? humans[0];
    if (!next) return false;
    this.hostId = next.id;
    this.notice(`${next.name} is now the host`);
    return true;
  }

  makeBot() {
    const id = `bot-${crypto.randomBytes(6).toString('hex')}`;
    const used = new Set([...this.people.values()].map((p) => p.name));
    const bot = { id, name: BOT_NAMES.find((n) => !used.has(n)) ?? this.uniqueName('Bot'), bot: true, ready: true, socketId: null };
    this.people.set(id, bot);
    return bot;
  }

  // ---- lobby --------------------------------------------------------------------------------

  requireHost(id) { if (id !== this.hostId) deny('Only the host can do that'); }
  requireLobby() { if (this.inGame) deny('That can only be changed in the lobby'); }

  unreadyAll() { for (const p of this.people.values()) if (!p.bot) p.ready = false; }

  sit(id, seat) {
    if (this.roundActive) deny('Seats are locked while a round is being played');
    const occupant = this.people.get(this.seats[seat]);
    const from = this.seatOf(id);
    if (occupant && !(this.inGame && occupant.bot && from === null)) deny('That seat is taken');
    if (this.inGame && from !== null) deny('Teams are locked until you return to the lobby');
    if (occupant) this.people.delete(occupant.id);
    if (from !== null) this.seats[from] = null;
    this.seats[seat] = id;
    this.watching.delete(id); // ADDED: players see their own cards
    this.requests.delete(id); // ADDED
    this.people.get(id).ready = false;
    this.sync();
  }

  stand(id) {
    this.requireLobby();
    const seat = this.seatOf(id);
    if (seat === null) return;
    if (!this.settings.spectators) deny('Spectators are turned off in this room');
    if (this.callSpectators() >= CALL_SPECTATORS) this.call.delete(id); // CHANGED: stays in the call if there is room
    this.seats[seat] = null;
    this.people.get(id).ready = false;
    this.sync();
  }

  // ADDED: a spectator chooses a player to follow and then sees that player's cards. The choice is locked while a
  // round is being played; it can change between rounds. Someone who has not chosen yet may choose at any time.
  watch(id, seat) {
    if (this.seatOf(id) !== null) deny('Players already see their own cards');
    if (!this.settings.spectatorCards) deny('The host has turned off following a player’s cards');
    if (!this.inGame) deny('You can choose a player once the game starts');
    if (this.watching.has(id) && this.roundActive) deny('You can switch players when this round ends');
    // ADDED: the player's own choice decides
    const player = this.people.get(this.seats[seat]);
    if (!player.bot && player.follow === 'hidden') deny(`${player.name} keeps their cards private`);
    if (!this.mayFollow(id, seat)) {
      if (this.requests.get(id)?.player === player.id) return { asked: true };
      if (this.now() - (this.declined.get(`${id}>${player.id}`) ?? -Infinity) < DECLINE_WAIT_MS) deny(`${player.name} said no. You can ask again in a minute`);
      this.requests.set(id, { seat, player: player.id });
      this.sync();
      return { asked: true };
    }
    this.requests.delete(id);
    this.watching.set(id, seat);
    this.sync();
    return {};
  }

  /** ADDED: whether this spectator may see the cards of whoever sits in `seat` right now. */
  mayFollow(spectator, seat) {
    const player = this.people.get(this.seats[seat]);
    if (!player) return false;
    if (player.bot || player.follow === 'open') return true;
    return player.follow === 'ask' && !!this.allowed.get(player.id)?.has(spectator);
  }

  /** ADDED: a player chooses who may follow their cards: 'open', 'ask' or 'hidden'. Takes effect at once. */
  setFollow(id, mode) {
    const p = this.people.get(id);
    if (p.follow === mode) return;
    const seat = this.seatOf(id);
    if (mode === 'ask' && seat !== null) { // spectators already following stay, as if they had asked
      const yes = this.allowed.get(id) ?? new Set();
      for (const [spec, s] of this.watching) if (s === seat) yes.add(spec);
      this.allowed.set(id, yes);
    }
    if (mode === 'hidden') this.allowed.delete(id);
    p.follow = mode;
    // Waiting requests: answered yes by 'open', no by 'hidden' (pruneFollowing tells them).
    if (mode === 'open') for (const [spec, r] of this.requests) if (r.player === id) this.answer(id, spec, true, true);
    this.sync();
  }

  /** ADDED: a player answers a spectator who asked to follow their cards. */
  answer(id, spectator, allow, quiet = false) {
    const r = this.requests.get(spectator);
    const seat = this.seatOf(id);
    if (!r || r.player !== id || seat === null) deny('That request has gone');
    this.requests.delete(spectator);
    const name = this.people.get(id).name;
    if (!allow) {
      this.declined.set(`${spectator}>${id}`, this.now());
      this.tell(spectator, `${name} would rather keep their cards private`, 'warn');
    } else {
      if (!this.allowed.has(id)) this.allowed.set(id, new Set());
      this.allowed.get(id).add(spectator);
      if (!this.watching.has(spectator) || !this.roundActive) {
        this.watching.set(spectator, seat);
        this.tell(spectator, `${name} let you follow their cards`);
      } else this.tell(spectator, `${name} said yes. You can follow them when this round ends`);
    }
    if (!quiet) this.sync();
  }

  /** ADDED: before every update, nobody keeps following, or asking, someone who has not agreed to it. */
  pruneFollowing() {
    for (const [spec, seat] of this.watching) {
      if (this.mayFollow(spec, seat)) continue;
      this.watching.delete(spec);
      const p = this.people.get(this.seats[seat]);
      this.tell(spec, p && !p.bot && p.follow === 'hidden' ? `${p.name} has hidden their cards` : 'You are no longer following that seat. Choose another player');
    }
    for (const [spec, r] of this.requests) {
      const p = this.people.get(r.player);
      if (this.seats[r.seat] === r.player && p.follow === 'ask') continue;
      this.requests.delete(spec);
      if (p && this.seats[r.seat] === r.player && p.follow === 'hidden') this.tell(spec, `${p.name} keeps their cards private`, 'warn');
    }
  }

  /** ADDED: a message for one person only, shown as a toast. */
  tell(id, text, kind = 'info') {
    const p = this.people.get(id);
    if (p?.socketId) this.emit(p.socketId, 'tell', { text, kind });
  }

  // ADDED: both members of a team may rename it, in the lobby or during a game.
  teamName(t) { return this.teamNames[t] || `Team ${t + 1}`; }

  nameTeam(id, name) {
    const seat = this.seatOf(id);
    if (seat === null) deny('Only team members can name their team');
    const t = engine.teamOf(seat);
    const same = (a, b) => a.toLowerCase() === b.toLowerCase();
    if (same(name, `Team ${t + 1}`)) name = '';
    if (name && (same(name, this.teamName(1 - t)) || same(name, `Team ${2 - t}`))) deny('The other team has that name');
    if (name === this.teamNames[t]) return;
    const before = this.teamName(t);
    this.teamNames[t] = name;
    this.notice(`${this.people.get(id).name} renamed ${before} to ${this.teamName(t)}`);
    this.touch();
    this.sync();
  }

  swap(id, a, b) {
    this.requireHost(id);
    this.requireLobby();
    [this.seats[a], this.seats[b]] = [this.seats[b], this.seats[a]];
    this.unreadyAll();
    this.sync();
  }

  addBot(id, seat) {
    this.requireHost(id);
    this.requireLobby();
    if (this.seats[seat]) deny('That seat is taken');
    this.seats[seat] = this.makeBot().id;
    this.sync();
  }

  /** Returns the removed person's socket id so the transport can detach it. */
  kick(id, target) {
    this.requireHost(id);
    this.requireLobby();
    const p = this.people.get(target);
    if (!p || target === id) deny('That player cannot be removed');
    const seat = this.seatOf(target);
    if (seat !== null) this.seats[seat] = null;
    this.people.delete(target);
    this.call.delete(target);
    if (!p.bot) this.kicked.add(target);
    this.notice(`${p.name} was removed by the host`, 'warn');
    this.sync();
    return p.socketId;
  }

  setReady(id, ready) {
    this.requireLobby();
    if (this.seatOf(id) === null) deny('Take a seat first');
    this.people.get(id).ready = ready;
    this.sync();
  }

  updateSettings(id, patch) {
    this.requireHost(id);
    this.requireLobby();
    const next = mergeSettings(this.settings, patch);
    if (!next) deny('That setting is not valid');
    this.settings = next;
    if (!next.calls) this.call.clear();
    if (!next.spectatorCards) { this.watching.clear(); this.requests.clear(); } // ADDED
    if (next.music === 'off') this.music.clear();
    this.unreadyAll();
    this.sync();
  }

  start(id) {
    this.requireHost(id);
    this.requireLobby();
    if (this.seats.some((s) => !s)) deny('Four players are needed to start');
    if (!this.seats.every((s) => this.online(s))) deny('Every player must be connected');
    if (!this.seats.every((s) => this.people.get(s).ready)) deny('Every player must be ready');
    this.newMatch();
    this.sync();
  }

  newMatch() {
    // CHANGED: in a four-round match (and each rematch) the host calls trump first, so the dealer is the player
    // before them. A host who is only watching has no seat, so then, and in open-ended games, the dealer is random.
    const host = this.settings.format === 'four' ? this.seatOf(this.hostId) : null;
    const before = [0, 1, 2, 3].find((seat) => engine.nextSeat({ settings: this.settings }, seat) === host);
    this.match = engine.createMatch(this.settings, { dealer: before ?? crypto.randomInt(4) });
    engine.startRound(this.match);
    this.votes.clear();
  }

  backToLobby(id) {
    this.requireHost(id);
    if (!this.inGame) deny('You are already in the lobby');
    if (this.roundActive) deny('Finish this round first');
    this.match = null;
    this.votes.clear();
    this.watching.clear(); // ADDED: spectators choose again in the next game
    this.requests.clear(); // ADDED
    this.unreadyAll();
    for (const p of this.people.values()) if (p.bot && this.seatOf(p.id) === null) this.people.delete(p.id);
    this.sync();
  }

  // ---- play ---------------------------------------------------------------------------------

  requirePlayer(id) {
    if (!this.inGame) deny('The game has not started');
    const seat = this.seatOf(id);
    if (seat === null) deny('Spectators cannot play');
    return seat;
  }

  // ADDED: true while clients are still animating the latest deal.
  get dealing() { return this.inGame && this.now() < this.dealUntil; }

  act(id, action) {
    const seat = this.requirePlayer(id);
    if (this.dealing) deny('Wait for the deal to finish'); // ADDED
    this.applyAction(seat, action);
    this.touch();
    this.sync();
  }

  applyAction(seat, action) {
    const m = this.match;
    if (action.type === 'trump') engine.chooseTrump(m, seat, action.choice);
    else if (action.type === 'play') engine.playCard(m, seat, action.cardId);
    else if (action.type === 'reveal') {
      engine.revealTrump(m, seat);
      this.notice(`Trump revealed by ${this.people.get(this.seats[seat]).name}`);
    } else if (action.type === 'open') { // CHANGED: opening a random trump replaces the redeal
      engine.openTrump(m, seat);
      this.notice(`${this.people.get(this.seats[seat]).name} is opening a random trump`);
    } else if (action.type === 'pick') {
      engine.pickTrump(m, seat, action.index); // no notice: it would name the suit before the card has turned over
    } else deny('Unknown action');
  }

  vote(id) {
    this.requirePlayer(id);
    if (this.match.phase !== 'done') deny('The round is still being played');
    this.votes.add(id);
    this.touch();
    this.countVotes();
    this.sync();
  }

  voters() { return this.seats.filter((s) => s && !this.people.get(s).bot && this.online(s)); }

  /** Next round (or a rematch once the target is reached) when every connected person agrees. */
  countVotes() {
    if (this.match?.phase !== 'done') return;
    const voters = this.voters();
    if (!voters.length || !voters.every((v) => this.votes.has(v))) return;
    if (this.match.over) this.newMatch();
    else {
      engine.startRound(this.match);
      this.votes.clear();
      // ADDED
      const { tieBreak, trump, turn } = this.match;
      if (tieBreak) this.notice(`Two rounds each! Tie-break: ${SUIT_NAMES[trump]} drawn as trump, ${this.people.get(this.seats[turn]).name} leads`);
    }
  }

  // ---- voice and video ----------------------------------------------------------------------
  // Sound and pictures go directly between people. The server only introduces them.

  callSpectators() { return [...this.call.keys()].filter((id) => this.seatOf(id) === null).length; } // ADDED

  joinCall(id, { mic, cam }) {
    if (!this.settings.calls) deny('The host turned calls off for this room');
    // CHANGED: spectators may join too (they never see hidden cards, so they cannot give any away), up to a limit
    if (this.seatOf(id) === null && !this.call.has(id) && this.callSpectators() >= CALL_SPECTATORS) deny(`Only ${CALL_SPECTATORS} spectators can be in the call at once`);
    const session = crypto.randomUUID();
    this.call.set(id, { session, mic, cam });
    this.touch();
    this.sync();
    return session;
  }

  leaveCall(id) {
    if (this.call.delete(id)) this.sync();
  }

  setMedia(id, { mic, cam }) {
    const entry = this.call.get(id) ?? deny('You are not in the call');
    Object.assign(entry, { mic, cam });
    this.sync();
  }

  /** Relays only between two people in this call, and only to the session it was meant for. */
  signal(id, { to, session, data }) {
    const from = this.call.get(id) ?? deny('You are not in the call');
    const target = this.call.get(to);
    if (!target || target.session !== session || to === id) return;
    this.emit(this.people.get(to).socketId, 'call:signal', { from: id, session: from.session, data });
  }

  // ---- music ------------------------------------------------------------------------------

  requireDj(id) {
    if (this.settings.music === 'off') deny('The host turned music off for this room');
    if (this.settings.music === 'host') this.requireHost(id);
    else if (this.seatOf(id) === null) deny('Only seated players can control the music');
  }

  // ADDED: adding songs (and removing your own) is open to spectators too when every player controls the music.
  requireAdder(id) {
    if (this.settings.music === 'off') deny('The host turned music off for this room');
    if (this.settings.music === 'host') this.requireHost(id);
  }

  addSong(id, videoId, title) {
    this.requireAdder(id); // CHANGED: requireDj -> requireAdder
    const { name } = this.people.get(id);
    this.music.add({ videoId, title, by: id, byName: name });
    this.notice(`${name} added ${title}`);
    this.touch();
    this.sync();
  }

  /** action: pause, play, remove, or autoplay on/off. key: the song it is about. */
  controlMusic(id, action, key) {
    if (action === 'remove') this.requireAdder(id); else this.requireDj(id); // CHANGED: anyone who can add can remove their own
    if (action === 'auto-on' || action === 'auto-off') this.music.auto = action === 'auto-on';
    else if (action === 'remove') this.music.remove(key, id, id === this.hostId);
    else if (action === 'pause' || action === 'play') this.music.setPlaying(key, action === 'play');
    else deny('Unknown action');
    this.touch();
    this.sync();
  }

  skipSong(id, key, similar, find) {
    this.requireDj(id);
    this.touch();
    return this.music.moveOn(key, similar, find, () => this.sync());
  }

  /** A listener's player reached the end. The first report moves everyone on; the rest name an old song. */
  async songEnded(id, key, similar, find) {
    if (this.seatOf(id) === null) return;
    if (this.music.current?.key !== key || !this.music.playing || this.music.elapsed() < 3000) return;
    await this.music.moveOn(key, similar, find, () => this.sync());
  }

  // ---- chat ---------------------------------------------------------------------------------

  say(id, text) {
    const p = this.people.get(id);
    this.pushChat({ from: id, name: p.name, text });
    this.touch();
  }

  notice(text, kind = 'info') { this.pushChat({ system: true, kind, text }); }

  pushChat(msg) {
    const full = { id: crypto.randomUUID(), at: this.now(), ...msg };
    this.chat.push(full);
    if (this.chat.length > 80) this.chat.shift();
    this.broadcast('chat', full);
  }

  react(id, emoji) { this.broadcast('reaction', { from: id, seat: this.seatOf(id), emoji }); }

  // ADDED: a player pats their own avatar with the hand beside it, at any time. Everyone sees and hears it.
  pat(id) {
    const seat = this.seatOf(id);
    if (seat === null) deny('Only players at the table have a hand to pat with');
    this.broadcast('pat', { from: id, seat });
  }

  broadcast(event, payload) {
    for (const p of this.people.values()) if (p.socketId) this.emit(p.socketId, event, payload);
  }

  // ---- clock and state ----------------------------------------------------------------------

  schedule() {
    clearTimeout(this.timer);
    this.timer = null;
    const m = this.match;
    if (!m || m.phase === 'done') { this.turnKey = null; this.deadline = null; return; }
    const now = this.now();
    // ADDED: a new deal starts a pause long enough for every client's deal animation.
    if (m.deal && m.deal !== this.dealSeen) {
      this.dealSeen = m.deal;
      const steps = m.deal.steps.length;
      // ADDED: shuffle first. CHANGED: after a random trump is opened, the three cards are turned over first.
      this.dealLead = steps ? { first: this.config.dealShuffleMs, opened: this.config.trumpOpenMs }[m.deal.kind] ?? 0 : 0;
      this.dealUntil = steps ? now + this.dealLead + steps * this.config.dealCardMs + this.config.dealFlightMs : now; // CHANGED: + lead
    }
    const start = Math.max(now, this.dealUntil); // ADDED: turns (and the turn timer) begin after the deal
    const key = [m.round, m.phase, m.trickNo, m.table.length, m.turn, m.hands[m.turn ?? 0].length].join(':');
    if (key !== this.turnKey) {
      this.turnKey = key;
      this.turnStart = start; // CHANGED: was now
      this.deadline = m.phase !== 'trick' && this.settings.turnTimer ? start + this.settings.turnTimer * 1000 : null; // CHANGED: was now + ...
    }
    // ADDED: during the deal nobody acts. Send everyone a fresh state when it ends, then carry on as usual.
    if (start > now) {
      this.timer = setTimeout(() => this.sync(), start - now);
      this.timer.unref?.();
      return;
    }
    let due;
    if (m.phase === 'trick') due = this.turnStart + this.config.trickPauseMs;
    else {
      const p = this.people.get(this.seats[m.turn]);
      if (p.bot) due = now + this.config.botDelayMs;
      else {
        due = this.deadline ?? Infinity;
        if (!p.socketId && this.settings.botTakeover) {
          due = Math.min(due, Math.max(p.offlineAt + this.config.disconnectGraceMs, now + this.config.botDelayMs));
        }
      }
    }
    if (due === Infinity) return;
    this.timer = setTimeout(() => this.tick(), Math.max(0, due - now));
    this.timer.unref?.();
  }

  tick() {
    const m = this.match;
    if (!m || m.phase === 'done') return;
    if (m.phase === 'trick') engine.resolveTrick(m);
    else this.applyAction(m.turn, botAction(engine.viewFor(m, m.turn), m.turn, this.settings));
    this.sync();
  }

  stateFor(id) {
    const person = (pid) => {
      const p = this.people.get(pid);
      return p && { id: p.id, name: p.name, bot: p.bot, ready: p.ready, online: this.online(pid), host: pid === this.hostId, follow: p.bot ? 'open' : p.follow }; // CHANGED: + follow
    };
    const seat = this.seatOf(id);
    const watching = seat === null ? this.watching.get(id) ?? null : null; // ADDED
    return {
      code: this.code, you: id, seat, hostId: this.hostId, settings: this.settings,
      watching, watchLocked: watching !== null && this.roundActive, // ADDED
      // ADDED: spectators waiting for this player's answer
      requests: seat === null ? [] : [...this.requests].filter(([, r]) => r.player === id).map(([spec]) => ({ id: spec, name: this.people.get(spec)?.name ?? 'Someone' })),
      seats: this.seats.map((s) => person(s) ?? null),
      // CHANGED: + whom each spectator follows or is asking, which everyone can see
      spectators: [...this.people.keys()].filter((p) => this.seatOf(p) === null).map((p) => ({ ...person(p), watching: this.watching.get(p) ?? null, asking: this.requests.get(p)?.seat ?? null })),
      teams: [0, 1].map((t) => this.teamName(t)), // ADDED
      game: this.match && this.gameView(seat, watching), // CHANGED: spectators following a player see their cards
      call: Object.fromEntries(this.call),
      music: this.music.view(),
      votes: this.seats.map((s) => !!s && (this.votes.has(s) || this.people.get(s).bot)),
      // CHANGED: no countdown during the deal; it starts when the deal ends
      timeLeft: this.deadline === null || this.dealing ? null : Math.max(0, this.deadline - this.now()),
      // ADDED: deal timing, so the client's animation matches the server's pause (also used when
      // reconnecting mid-deal: cards already dealt are shown straight away).
      dealClock: { left: this.inGame ? Math.max(0, this.dealUntil - this.now()) : 0, cardMs: this.config.dealCardMs, flightMs: this.config.dealFlightMs, leadMs: this.dealLead ?? 0 }, // CHANGED: + leadMs (the shuffle, or turning over an opened trump, before the cards fly)
    };
  }

  /** ADDED: a player's own view, or for a spectator the view of the player they follow, with nothing to act on. */
  gameView(seat, watching) {
    const view = engine.viewFor(this.match, seat ?? watching);
    if (seat === null && view) Object.assign(view, { legal: [], canReveal: false, canOpen: false });
    return view;
  }

  sync() {
    this.pruneFollowing(); // ADDED
    // ADDED: in the lobby, a team nobody is left in goes back to its plain name.
    if (!this.inGame) for (const t of [0, 1]) if (![t, t + 2].some((s) => this.seats[s] && !this.people.get(this.seats[s]).bot)) this.teamNames[t] = '';
    this.schedule();
    for (const p of this.people.values()) if (p.socketId) this.emit(p.socketId, 'state', this.stateFor(p.id));
  }
}

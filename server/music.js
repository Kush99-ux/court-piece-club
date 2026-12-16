/**
 * The table's shared YouTube queue. The server keeps the queue and the clock; every listener's own
 * visible YouTube player follows it. No sound or video passes through this server.
 */
import crypto from 'node:crypto';
import { GameError } from './engine.js';
import { cleanText } from './validate.js';

const MAX_QUEUE = 30;
const MAX_EACH = 10;
const LEAD_MS = 1500; // time for players to load a new video before the clock starts
const isId = (id) => typeof id === 'string' && /^[\w-]{11}$/.test(id);
const deny = (m) => { throw new GameError(m); };

/** The 11-character video id from any ordinary YouTube link, or null. */
export function videoIdOf(text) {
  if (typeof text !== 'string' || text.length > 500) return null;
  const raw = text.trim();
  let url;
  try { url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return null; }
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const [first, second] = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = first;
  else if (host === 'youtube.com') id = first === 'watch' ? url.searchParams.get('v') : ['shorts', 'live', 'embed'].includes(first) ? second : null;
  return isId(id) ? id : null;
}

/** Asks YouTube for the title, and refuses videos that are missing or cannot be embedded. */
export async function lookUp(videoId, fetchImpl = globalThis.fetch) {
  let res;
  try {
    const page = encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`);
    res = await fetchImpl(`https://www.youtube.com/oembed?format=json&url=${page}`, { signal: AbortSignal.timeout(5000) });
  } catch { return 'YouTube video'; } // YouTube is slow: let the players try it
  if (res.status === 401 || res.status === 403) deny('Its owner does not allow that video to play on other sites');
  if (res.status === 400 || res.status === 404) deny('YouTube could not find that video');
  const body = res.ok ? await res.json().catch(() => null) : null;
  return cleanText(body?.title, 100) || 'YouTube video';
}

export class Music {
  constructor(now) {
    this.now = now;
    this.auto = true; // when the queue runs out, carry on with similar songs
    this.clear();
  }

  clear() { Object.assign(this, { current: null, queue: [], playing: false, startedAt: 0, pausedAt: 0, similar: [], fresh: false, played: [], finding: false }); }

  elapsed() { return Math.max(0, this.playing ? this.now() - this.startedAt : this.pausedAt); }

  add({ videoId, title, by, byName }) {
    if (this.queue.length >= MAX_QUEUE) deny('The queue is full');
    if (this.queue.filter((s) => s.by === by).length >= MAX_EACH) deny(`You already have ${MAX_EACH} songs waiting`);
    this.queue.push({ key: crypto.randomUUID(), videoId, title, by, byName });
    if (!this.current) this.next();
  }

  next() {
    const song = this.queue.shift() ?? null;
    if (song) this.fresh = false; // a person chose it, so later suggestions should follow it
    this.begin(song);
  }

  begin(song) {
    this.current = song;
    if (song) this.played = [...this.played.slice(-99), song.videoId];
    this.playing = !!this.current;
    this.startedAt = this.now() + LEAD_MS;
    this.pausedAt = 0;
  }

  /**
   * Leaves the song called key: to the next in the queue, else to a similar one. The suggestions come from
   * a listener's YouTube player. Actions name their song, so two people pressing skip together skip one.
   * find(videoId) resolves to a title, or rejects when the video cannot be used.
   */
  async moveOn(key, suggestions, find, changed = () => {}) {
    if (this.current?.key !== key || this.finding) return;
    if (Array.isArray(suggestions)) {
      const ids = suggestions.slice(0, 50).filter(isId);
      if (ids.length) Object.assign(this, { similar: ids, fresh: true });
    }
    if (this.auto && !this.queue.length) {
      this.finding = true;
      changed();
      for (let tries = 0; tries < 5 && this.similar.length; tries++) {
        const videoId = this.similar.shift();
        if (this.played.includes(videoId)) { tries--; continue; }
        const title = await find(videoId).catch(() => null);
        if (this.current?.key !== key) return; // music was turned off meanwhile
        if (this.queue.length || !this.auto) break; // someone added a song, or switched autoplay off
        if (title === null) continue;
        this.finding = false;
        this.begin({ key: crypto.randomUUID(), videoId, title, by: null, byName: null });
        changed();
        return;
      }
      this.finding = false;
    }
    this.next();
    changed();
  }

  setPlaying(key, playing) {
    if (this.current?.key !== key || playing === this.playing) return;
    const at = this.elapsed();
    this.playing = playing;
    if (playing) this.startedAt = this.now() - at;
    else this.pausedAt = at;
  }

  remove(key, by, isHost) {
    const song = this.queue.find((s) => s.key === key);
    if (!song) return;
    if (song.by !== by && !isHost) deny('Only the host or the person who added it can remove that song');
    this.queue = this.queue.filter((s) => s !== song);
  }

  view() { return { current: this.current, queue: this.queue, playing: this.playing, elapsed: this.elapsed(), auto: this.auto, fresh: this.fresh && this.similar.length > 0, finding: this.finding }; }
}

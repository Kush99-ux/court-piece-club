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
  return /^[\w-]{11}$/.test(id ?? '') ? id : null;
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
    this.clear();
  }

  clear() { Object.assign(this, { current: null, queue: [], playing: false, startedAt: 0, pausedAt: 0 }); }

  elapsed() { return Math.max(0, this.playing ? this.now() - this.startedAt : this.pausedAt); }

  add({ videoId, title, by, byName }) {
    if (this.queue.length >= MAX_QUEUE) deny('The queue is full');
    if (this.queue.filter((s) => s.by === by).length >= MAX_EACH) deny(`You already have ${MAX_EACH} songs waiting`);
    this.queue.push({ key: crypto.randomUUID(), videoId, title, by, byName });
    if (!this.current) this.next();
  }

  next() {
    this.current = this.queue.shift() ?? null;
    this.playing = !!this.current;
    this.startedAt = this.now() + LEAD_MS;
    this.pausedAt = 0;
  }

  /** Actions name the song they were meant for, so two people pressing skip together skip one song. */
  skip(key) { if (this.current?.key === key) this.next(); }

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

  view() { return { current: this.current, queue: this.queue, playing: this.playing, elapsed: this.elapsed() }; }
}

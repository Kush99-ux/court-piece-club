// CHANGED: whole file. Real recorded card sounds, played with the Web Audio API.
//
// The samples live in client/public/sounds/ (see scripts/import-sounds.mjs), listed in sounds/manifest.json:
//   shuffle  before each round's first deal
//   deal     a short flick for every card dealt, timed to the moment it leaves the deck
//   place    a card landing on the felt when it is played
//   sweep    the trick being collected
// ADDED: pat      a clap, when a player clicks the hand beside their avatar (scripts/import-pat-sound.mjs)
// The files are fetched as soon as the page opens and decoded on the first tap (browsers only allow sound
// after one). Until the sample files are added, soft synthesized stand-ins are used, so the game is never
// silent. Turn, win and lose stay short synthesized cues, kept subtle. Everything respects the sound on/off
// preference, including sounds already scheduled for a deal in progress.
import { getPrefs, onPrefs } from './store.js';

let ctx = null;
let master = null;
const banks = {}; // bank name -> decoded AudioBuffers
const turns = {}; // bank name -> index of the sample used last, so samples take turns

// Ogg Vorbis where the browser can play it, MP3 otherwise (older Safari).
const ext = (() => {
  try { return new Audio().canPlayType('audio/ogg; codecs="vorbis"') ? 'ogg' : 'mp3'; } catch { return 'mp3'; }
})();

// Start downloading straight away; no audio context is needed for that.
const downloads = fetch('/sounds/manifest.json', { cache: 'no-cache' })
  .then((r) => (r.ok ? r.json() : null))
  .then((manifest) => manifest && Promise.all(Object.entries(manifest.banks).map(async ([bank, names]) => [
    bank,
    await Promise.all(names.map((n) => fetch(`/sounds/${n}.${ext}`).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null))),
  ])))
  .catch(() => null);

async function decodeAll() {
  const files = await downloads;
  if (!files) return;
  for (const [bank, list] of files) {
    const decoded = await Promise.all(list.map((b) => (b ? ctx.decodeAudioData(b).catch(() => null) : null)));
    banks[bank] = decoded.filter(Boolean);
  }
}

const level = () => (getPrefs().sound ? 0.9 : 0);
function unlock() {
  try {
    if (!ctx) {
      ctx = new AudioContext();
      master = ctx.createGain();
      master.gain.value = level();
      master.connect(ctx.destination);
      decodeAll();
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch { /* no audio on this device */ }
}
window.addEventListener('pointerdown', unlock);
window.addEventListener('keydown', unlock);
onPrefs(() => { if (master) master.gain.value = level(); });

const ready = () => ctx && ctx.state === 'running' && getPrefs().sound;
const jitter = (amount) => 1 + (Math.random() * 2 - 1) * amount;

/** Plays one sample from a bank at `at` seconds from now. Returns false when the bank has no samples. */
function sample(bank, { at = 0, rate = 1, volume = 1, length = 0 } = {}) {
  const list = banks[bank];
  if (!list?.length) return false;
  turns[bank] = ((turns[bank] ?? -1) + 1) % list.length;
  const src = ctx.createBufferSource();
  const gain = ctx.createGain();
  const start = ctx.currentTime + Math.max(0, at);
  src.buffer = list[turns[bank]];
  src.playbackRate.value = rate;
  gain.gain.setValueAtTime(volume, start);
  src.connect(gain).connect(master);
  src.start(start); // must come before stop(), which the browser refuses on a source that has not started
  if (length) {
    // A short fade at the end keeps quick deals clean: at most two flicks ever sound at once.
    gain.gain.setValueAtTime(volume, start + length * 0.6);
    gain.gain.linearRampToValueAtTime(0.0001, start + length);
    src.stop(start + length + 0.02);
  }
  return src;
}

// ---- soft synthesized stand-ins and cues ----------------------------------------------------

function noise(at, length, volume, freq, q = 1.2) {
  const size = Math.max(1, Math.floor(ctx.sampleRate * length));
  const buffer = ctx.createBuffer(1, size, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / size) ** 3;
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = q;
  gain.gain.value = volume;
  src.buffer = buffer;
  src.connect(filter).connect(gain).connect(master);
  src.start(ctx.currentTime + Math.max(0, at));
  return src;
}

function tone(freq, at, length, volume = 0.03, type = 'sine') {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t = ctx.currentTime + at;
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.linearRampToValueAtTime(volume, t + 0.015); // soft attack, no click
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(master);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

// ADDED: a low sine that drops in pitch and dies fast, with no soft attack, so it lands like a hand.
function thump(at, length, volume) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const t = ctx.currentTime + at;
  osc.frequency.setValueAtTime(190, t);
  osc.frequency.exponentialRampToValueAtTime(90, t + length);
  gain.gain.setValueAtTime(volume, t);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  osc.connect(gain).connect(master);
  osc.start(t);
  osc.stop(t + length + 0.02);
}

const SOUNDS = {
  place: () => sample('place', { rate: jitter(0.04), volume: jitter(0.1) * 0.8 }) || noise(0, 0.07, 0.35, 1500),
  sweep: () => sample('sweep', { rate: jitter(0.03), volume: 0.55 }) || noise(0, 0.32, 0.12, 900, 0.6),
  shuffle: () => sample('shuffle', { volume: 0.7 }) || [0, 0.08, 0.15, 0.21, 0.26, 0.31, 0.36, 0.42, 0.5].forEach((t) => noise(t, 0.05, 0.12, 2200 + Math.random() * 600)),
  // Short, quiet cues
  turn: () => { tone(784, 0, 0.22, 0.028); tone(1046, 0.09, 0.3, 0.022); },
  trump: () => [523, 659, 784].forEach((f, i) => tone(f, i * 0.08, 0.35, 0.022, 'triangle')),
  win: () => [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.11, 0.45, 0.026, 'triangle')),
  lose: () => [392, 330, 262].forEach((f, i) => tone(f, i * 0.14, 0.42, 0.024, 'triangle')),
  chat: () => tone(880, 0, 0.12, 0.02),
  // ADDED: the clap from sounds/pat.*; until it has loaded, two soft synthesized taps (a low thump and a short slap)
  pat: () => sample('pat', { rate: jitter(0.03), volume: 0.8 }) || [0, 0.15].forEach((t, i) => {
    const soft = i ? 0.75 : 1;
    thump(t, 0.11, 0.16 * soft);
    noise(t, 0.08, 0.5 * soft * jitter(0.1), 520 * jitter(0.08), 0.8);
    noise(t, 0.03, 0.12 * soft, 2400 * jitter(0.1), 1.2);
  }),
};

export function playSound(name) {
  if (!ready()) return;
  try { SOUNDS[name]?.(); } catch { /* sound is optional */ }
}

/**
 * Schedules the sounds of one deal on the audio clock: the shuffle (when the deal starts with one) and one
 * flick per card at the moment it leaves the deck. Flicks take turns between the samples and vary a little in
 * pitch and loudness, so 47 cards do not sound like a machine. `run` comes from useDeal(). Returns a function
 * that cancels whatever has not played yet.
 */
export function playDeal(run) {
  if (!ready() || !run || run.t0 === -Infinity) return () => {};
  const now = Date.now();
  const sources = [];
  try {
    if (run.kind === 'first' && run.leadMs && run.t0 - run.leadMs > now - 300) {
      const src = sample('shuffle', { volume: 0.7, length: Math.max(0.3, run.leadMs / 1000 + 0.15) });
      if (src) sources.push(src); else SOUNDS.shuffle();
    }
    const gap = run.cardMs / 1000;
    const length = Math.min(0.22, Math.max(0.09, gap * 2)); // never more than two flicks overlapping
    for (let i = 0; i < run.n; i++) {
      const at = (run.t0 + i * run.cardMs - now) / 1000;
      if (at < -0.03) continue; // already dealt (joined mid-deal)
      const src = sample('deal', { at, rate: jitter(0.06), volume: 0.42 * jitter(0.18), length })
        || noise(at, 0.045, 0.1 * jitter(0.2), 2600 * jitter(0.15), 1.6);
      sources.push(src);
    }
  } catch { /* sound is optional */ }
  return () => sources.forEach((s) => { try { s.stop(); } catch { /* already finished */ } });
}

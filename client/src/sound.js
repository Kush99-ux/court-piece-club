import { getPrefs } from './store.js';

let ctx;
/** Browsers only allow audio after a tap, so the context is created on the first one. */
window.addEventListener('pointerdown', () => {
  try { ctx ??= new AudioContext(); if (ctx.state === 'suspended') ctx.resume(); } catch { /* no audio */ }
});

function tone(freq, at, length, volume = 0.08, type = 'sine') {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(volume, ctx.currentTime + at);
  gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + at + length);
  osc.connect(gain).connect(ctx.destination);
  osc.start(ctx.currentTime + at);
  osc.stop(ctx.currentTime + at + length);
}

function snap() {
  const size = Math.floor(ctx.sampleRate * 0.07);
  const buffer = ctx.createBuffer(1, size, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < size; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / size) ** 4;
  const src = ctx.createBufferSource();
  const filter = ctx.createBiquadFilter();
  const gain = ctx.createGain();
  filter.type = 'bandpass';
  filter.frequency.value = 1700;
  gain.gain.value = 0.5;
  src.buffer = buffer;
  src.connect(filter).connect(gain).connect(ctx.destination);
  src.start();
}

const SOUNDS = {
  card: snap,
  turn: () => { tone(660, 0, 0.18); tone(880, 0.1, 0.25); },
  trick: () => { tone(392, 0, 0.2); tone(523, 0.08, 0.3); },
  trump: () => [330, 415, 494].forEach((f, i) => tone(f, i * 0.09, 0.4)),
  win: () => [523, 659, 784, 1047].forEach((f, i) => tone(f, i * 0.12, 0.5)),
  lose: () => [392, 349, 294].forEach((f, i) => tone(f, i * 0.15, 0.45)),
  chat: () => tone(740, 0, 0.12, 0.04),
};

export function playSound(name) {
  if (!ctx || !getPrefs().sound) return;
  try { SOUNDS[name](); } catch { /* sound is optional */ }
}

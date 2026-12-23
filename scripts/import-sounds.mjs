// ADDED: whole file. Imports the card sounds from Kenney's "Casino Audio" pack (CC0, https://kenney.nl/assets/casino-audio)
// into client/public/sounds/ as small mono Ogg Vorbis and MP3 files, plus a manifest.json the game reads.
//
// One-time use (the converted files are committed):
//   1. Download the pack from https://kenney.nl/assets/casino-audio and unzip it anywhere.
//   2. npm install --no-save ffmpeg-static
//   3. node scripts/import-sounds.mjs "path/to/the/unzipped/folder"
//
// Which files are used (by name, wherever they are inside the folder):
//   shuffle  card-shuffle*.ogg          deal  card-slide-*.ogg (up to 6)
//   place    card-place-*.ogg (up to 4)  sweep card-shove-*.ogg, or card-fan-*.ogg (up to 3)
// Each sound has the silence at its start trimmed (so it lines up with the animation), is cut to a sensible
// length with a short fade, made mono and gently levelled.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';

const args = process.argv.slice(2);
const outFlag = args.indexOf('--out');
const out = outFlag >= 0 ? path.resolve(args[outFlag + 1]) : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'public', 'sounds');
const src = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--out');
if (!src || !fs.existsSync(src)) {
  console.error('Usage: node scripts/import-sounds.mjs <unzipped Kenney Casino Audio folder> [--out folder]');
  process.exit(1);
}

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ogg|wav|mp3)$/i.test(e.name)) files.push(p);
  }
}(src));
const pick = (pattern, max) => files.filter((f) => pattern.test(path.basename(f))).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).slice(0, max);

const BANKS = {
  shuffle: { files: pick(/^card-?shuffle/i, 1), seconds: 1.6 },
  deal: { files: pick(/^card-?slide-?\d/i, 6), seconds: 0.45 },
  place: { files: pick(/^card-?place-?\d/i, 4), seconds: 0.6 },
  sweep: { files: (() => { const s = pick(/^card-?shove-?\d/i, 3); return s.length ? s : pick(/^card-?fan-?\d/i, 3); })(), seconds: 1.0 },
};

fs.mkdirSync(out, { recursive: true });
// CHANGED: banks added by other scripts (such as "pat" from import-pat-sound.mjs) are kept
const old = fs.existsSync(path.join(out, 'manifest.json')) ? JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8')) : {};
const manifest = { ...old, source: 'Kenney Casino Audio (https://kenney.nl/assets/casino-audio), CC0 1.0', banks: { ...old.banks } };
let bytes = 0;
for (const [bank, { files: list, seconds }] of Object.entries(BANKS)) {
  if (!list.length) { console.warn(`No files found for "${bank}"; the game will use its soft stand-in for it.`); continue; }
  manifest.banks[bank] = [];
  list.forEach((file, i) => {
    const name = `${bank}-${i + 1}`;
    const filter = [
      'silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.004', // start on the sound itself
      `atrim=0:${seconds}`,
      `afade=t=out:st=${Math.max(0, seconds - 0.08).toFixed(2)}:d=0.08`,
      'loudnorm=I=-20:TP=-2:LRA=7',
    ].join(',');
    for (const [ext, codec] of [['ogg', ['-c:a', 'libvorbis', '-q:a', '3']], ['mp3', ['-c:a', 'libmp3lame', '-b:a', '80k']]]) {
      const target = path.join(out, `${name}.${ext}`);
      execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', file, '-ac', '1', '-ar', '44100', '-af', filter, ...codec, target]);
      bytes += fs.statSync(target).size;
    }
    manifest.banks[bank].push(name);
    console.log(`${bank}: ${path.basename(file)} -> ${name}.ogg / .mp3`);
  });
}
fs.writeFileSync(path.join(out, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);
// Keep Kenney's licence file next to the sounds.
const licence = (function find(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { const f = find(p); if (f) return f; } else if (/^licen[cs]e/i.test(e.name)) return p;
  }
  return null;
}(src));
if (licence) fs.copyFileSync(licence, path.join(out, 'LICENSE-kenney.txt'));
console.log(`Done: ${(bytes / 1024).toFixed(0)} KB in ${out}`);

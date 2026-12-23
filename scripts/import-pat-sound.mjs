// ADDED: whole file. Imports the pat sound (played when a player clicks the hand beside their avatar) into
// client/public/sounds/ as pat.ogg and pat.mp3, and adds a "pat" bank to sounds/manifest.json, keeping the rest.
//
// One-time use (the converted files are committed):
//   1. npm install --no-save ffmpeg-static
//   2. node scripts/import-pat-sound.mjs "path/to/the/sound.mp3"
//
// The silence at the start is trimmed (so the sound lands the moment the hand is clicked), the sound is cut to
// SECONDS with a short fade, made mono and levelled like the card sounds.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import ffmpeg from 'ffmpeg-static';

const SECONDS = 0.32;
const src = process.argv[2];
if (!src || !fs.existsSync(src)) {
  console.error('Usage: node scripts/import-pat-sound.mjs <sound file>');
  process.exit(1);
}
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'public', 'sounds');
const filter = [
  'silenceremove=start_periods=1:start_threshold=-48dB:start_silence=0.004',
  `atrim=0:${SECONDS}`,
  `afade=t=out:st=${(SECONDS - 0.08).toFixed(2)}:d=0.08`,
  'loudnorm=I=-20:TP=-2:LRA=7',
].join(',');
for (const [ext, codec] of [['ogg', ['-c:a', 'libvorbis', '-q:a', '3']], ['mp3', ['-c:a', 'libmp3lame', '-b:a', '80k']]]) {
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-ac', '1', '-ar', '44100', '-af', filter, ...codec, path.join(out, `pat.${ext}`)]);
}
const file = path.join(out, 'manifest.json');
const manifest = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { banks: {} };
manifest.banks.pat = ['pat'];
manifest.sources = { ...manifest.sources, pat: path.basename(src) };
fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`pat: ${path.basename(src)} -> pat.ogg / pat.mp3`);

// ADDED: whole file. Turns the public-domain Byron Knoll card SVGs into small WebP images for the game.
//
// One-time use (the WebP files it makes are committed, so the site never needs this):
//   git clone --depth 1 https://github.com/notpeter/vector-playing-cards.git ../vector-playing-cards
//   npm install --no-save sharp
//   node scripts/build-cards.mjs ../vector-playing-cards/cards-svg
//
// Output: client/public/cards/240/KH.webp and client/public/cards/480/KH.webp (and so on for all 52).
// The printed border of each card is cropped off, because the game draws its own edge and corners.
// The Ace of Spades is NOT taken from that repo (its artwork has unclear licensing). It is built here:
// the Ace of Clubs layout with its "A" index, the small corner spades from the 2 of Spades, and one
// large plain spade in the middle, all from public-domain parts of the same deck.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const src = process.argv[2];
if (!src || !fs.existsSync(path.join(src, 'AC.svg'))) {
  console.error('Usage: node scripts/build-cards.mjs <path to vector-playing-cards/cards-svg>');
  process.exit(1);
}
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'client', 'public', 'cards');
const SIZES = [240, 480]; // CSS card width up to about 104px: 240 is sharp on 2x screens, 480 on 3x
const HEIGHT = (w) => Math.round((w * 35) / 24); // the cropped artwork is 24:35, the same as .card in styles.css
const VIEW = { w: 167.0869141, h: 242.6669922 };
const CROP = 1.2; // SVG units trimmed from each side: removes the printed border line

/** Returns the full text of the element whose opening tag has this id (handles nested elements). */
function element(svg, id) {
  const start = svg.search(new RegExp(`<\\w+\\b[^>]*\\bid="${id}"`));
  if (start < 0) throw new Error(`no element ${id}`);
  const tag = /^<(\w+)/.exec(svg.slice(start))[1];
  const tags = new RegExp(`<${tag}\\b[^>]*?(/?)>|</${tag}>`, 'g');
  tags.lastIndex = start;
  let depth = 0;
  for (let m = tags.exec(svg); m; m = tags.exec(svg)) {
    if (m[0].startsWith('</')) depth--;
    else if (m[1] !== '/') depth++;
    if (depth === 0) return svg.slice(start, tags.lastIndex);
  }
  throw new Error(`unclosed ${id}`);
}

function aceOfSpades() {
  const clubs = fs.readFileSync(path.join(src, 'AC.svg'), 'utf8');
  const two = fs.readFileSync(path.join(src, '2S.svg'), 'utf8');
  const spadePath = /\sd="([^"]+)"/.exec(element(two, 'sl'))[1];
  let svg = clubs;
  svg = svg.replace(element(clubs, 'g3804'), // the large shaded club in the middle
    `<path id="big-spade" style="fill:#000000" transform="translate(83.54 121.33) scale(6.2)" d="${spadePath}"/>`);
  svg = svg.replace(element(clubs, 'layer1-1-4'), element(two, 'layer1-7')); // corner pip, top left
  svg = svg.replace(element(clubs, 'layer1-1-4-1'), element(two, 'layer1-7-3')); // corner pip, bottom right
  return svg.replace(/sodipodi:docname="[^"]*"/, 'sodipodi:docname="A_of_spades_court_piece_club.svg"');
}

async function render(svgText, name) {
  const big = await sharp(Buffer.from(svgText), { density: 600 }).png().toBuffer();
  const meta = await sharp(big).metadata();
  const sx = meta.width / VIEW.w;
  const sy = meta.height / VIEW.h;
  const crop = { left: Math.round(CROP * sx), top: Math.round(CROP * sy) };
  crop.width = meta.width - 2 * crop.left;
  crop.height = meta.height - 2 * crop.top;
  const trimmed = await sharp(big).extract(crop).flatten({ background: '#ffffff' }).toBuffer();
  for (const w of SIZES) {
    const file = path.join(out, String(w), `${name}.webp`);
    await sharp(trimmed).resize(w, HEIGHT(w), { fit: 'fill' }).webp({ quality: w > 300 ? 78 : 82, effort: 6 }).toFile(file);
  }
}

for (const w of SIZES) fs.mkdirSync(path.join(out, String(w)), { recursive: true });
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
let total = 0;
for (const s of ['S', 'H', 'C', 'D']) {
  for (const r of RANKS) {
    const name = `${r}${s}`;
    const svg = name === 'AS' ? aceOfSpades() : fs.readFileSync(path.join(src, `${name}.svg`), 'utf8');
    await render(svg, name);
    total++;
  }
}
const bytes = SIZES.map((w) => fs.readdirSync(path.join(out, String(w))).reduce((t, f) => t + fs.statSync(path.join(out, String(w), f)).size, 0));
console.log(`Made ${total} cards. 240px: ${(bytes[0] / 1024).toFixed(0)} KB in total, 480px: ${(bytes[1] / 1024).toFixed(0)} KB in total.`);

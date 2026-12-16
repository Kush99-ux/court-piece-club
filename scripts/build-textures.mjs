// ADDED: whole file. Makes the small tileable textures for the card room look: felt weave, leather grain and
// walnut wood grain. They are grayscale (mid grey = no change), and the CSS blends them onto its own colours
// with `soft-light`, so one wood texture serves the rim, the wall panels and the score bar.
//
// One-time use (the WebP files are committed):
//   npm install --no-save sharp
//   node scripts/build-textures.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'client', 'public', 'textures');
fs.mkdirSync(out, { recursive: true });

/** Small seeded random generator, so the textures come out the same every time. */
function random(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Smooth value noise that wraps round at the edges (tileable). cellX/cellY must divide the size. */
function valueNoise(w, h, cellX, cellY, seed) {
  const rand = random(seed);
  const gx = w / cellX;
  const gy = h / cellY;
  const grid = Float32Array.from({ length: gx * gy }, () => rand());
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const fx = x / cellX; const fy = y / cellY;
    const ix = Math.floor(fx); const iy = Math.floor(fy);
    const tx = smooth(fx - ix); const ty = smooth(fy - iy);
    const at = (i, j) => grid[(((j % gy) + gy) % gy) * gx + (((i % gx) + gx) % gx)];
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * tx;
    const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * tx;
    return a + (b - a) * ty; // 0..1
  };
}

async function save(name, w, h, fn, quality) {
  const px = Buffer.alloc(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = Math.max(0, Math.min(255, Math.round(fn(x, y))));
  const file = path.join(out, `${name}.webp`);
  await sharp(px, { raw: { width: w, height: h, channels: 1 } }).webp({ quality, effort: 6 }).toFile(file);
  console.log(`${name}.webp ${(fs.statSync(file).size / 1024).toFixed(1)} KB`);
}

// Felt: fine fibres, a tiny over-and-under weave, and soft patches where the cloth is brushed differently.
{
  const W = 256;
  const fibre = random(11);
  const patches = valueNoise(W, W, 32, 32, 12);
  const brush = valueNoise(W, W, 8, 2, 13);
  await save('felt', W, W, (x, y) => {
    const over = (Math.floor(x / 2) + Math.floor(y / 2)) % 2;
    const weave = over ? Math.sin((x % 2) * Math.PI) * 0.5 + (y % 2) * 0.5 : (x % 2) * 0.5 + Math.sin((y % 2) * Math.PI) * 0.5;
    return 128 + (fibre() - 0.5) * 34 + (weave - 0.5) * 10 + (patches(x, y) - 0.5) * 18 + (brush(x, y) - 0.5) * 10;
  }, 55);
}

// Leather: pores and creases (ridged noise at two sizes) with a gentle mottle.
{
  const W = 256;
  const pores = valueNoise(W, W, 4, 4, 21);
  const creases = valueNoise(W, W, 16, 16, 22);
  const mottle = valueNoise(W, W, 64, 64, 23);
  const speck = random(24);
  await save('leather', W, W, (x, y) => {
    const ridge = (v) => 1 - Math.abs(v * 2 - 1);
    return 128 + (ridge(pores(x, y)) - 0.5) * 30 + (ridge(creases(x, y)) - 0.5) * 22 + (mottle(x, y) - 0.5) * 16 + (speck() - 0.5) * 10;
  }, 55);
}

// Walnut: long wavy growth lines running sideways, fine streaks and a few darker figure bands.
{
  const W = 512; const H = 256;
  const warp = valueNoise(W, H, 128, 64, 31);
  const warp2 = valueNoise(W, H, 32, 16, 32);
  const streak = valueNoise(W, H, 64, 1, 33);
  const figure = valueNoise(W, H, 256, 32, 34);
  await save('wood', W, H, (x, y) => {
    const g = y + warp(x, y) * 16 + warp2(x, y) * 3; // bent grain coordinate; stays tileable because the bend tiles
    const rings = Math.sin((2 * Math.PI * 9 * g) / H); // 9 growth lines per tile height
    const fine = Math.sin((2 * Math.PI * 38 * g) / H);
    return 128 + rings * 12 + fine * 5 + (streak(x, y) - 0.5) * 46 + (figure(x, y) - 0.5) * 22;
  }, 60);
}

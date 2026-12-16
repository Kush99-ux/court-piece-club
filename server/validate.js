import crypto from 'node:crypto';

// Control, invisible-format, bidi-override and angle-bracket characters never belong in names or
// chat. The zero-width joiner stays because emoji are built with it.
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/gu;
const ZWJ = 0x200d;
const strip = (c) => (c.codePointAt(0) === ZWJ ? c : ' ');

export function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  const text = value.slice(0, max * 8).normalize('NFC').replace(UNSAFE, strip).replace(/\s+/g, ' ').trim();
  const out = Array.from(text).slice(0, max).join('').trim();
  return /[^\p{Cf}\s]/u.test(out) ? out : '';
}

export const cleanName = (v) => cleanText(v, 18);
export const cleanChat = (v) => cleanText(v, 200);

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const newCode = () => Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
export const cleanCode = (v) => {
  const code = typeof v === 'string' ? v.trim().toUpperCase() : '';
  return /^[A-Z0-9]{6}$/.test(code) ? code : null;
};

export const newToken = () => crypto.randomBytes(32).toString('hex');
export const validToken = (v) => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
/** Public id derived from the secret token, so the token itself is never broadcast. */
export const playerIdOf = (token) => crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);

export const isSeat = (v) => Number.isInteger(v) && v >= 0 && v < 4;

export const REACTIONS = ['👏', '😂', '🔥', '😮', '😭', '👑', '❤️', '🫡'];

/** Fixed-window counter keyed by caller. */
export class RateLimiter {
  constructor(limit, windowMs) {
    this.limit = limit;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  allow(key, now = Date.now()) {
    const hit = this.hits.get(key);
    if (!hit || now >= hit.reset) {
      this.hits.set(key, { count: 1, reset: now + this.windowMs });
      return true;
    }
    return ++hit.count <= this.limit;
  }

  sweep(now = Date.now()) {
    for (const [k, h] of this.hits) if (now >= h.reset) this.hits.delete(k);
  }
}

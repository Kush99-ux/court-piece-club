const num = (name, fallback, min = 0) => {
  const v = Number(process.env[name]);
  return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(v) && v >= min ? v : fallback;
};

const list = (name, fallback = '') => (process.env[name] ?? fallback).split(',').map((s) => s.trim()).filter(Boolean);

/** STUN finds a direct route between players; TURN relays the call when no direct route exists. */
const iceServers = [{ urls: list('STUN_URLS', 'stun:stun.l.google.com:19302,stun:stun.cloudflare.com:3478') }];
if (list('TURN_URLS').length) {
  iceServers.push({ urls: list('TURN_URLS'), username: process.env.TURN_USERNAME ?? '', credential: process.env.TURN_CREDENTIAL ?? '' });
}

export const config = {
  port: num('PORT', 3000),
  clientOrigin: process.env.CLIENT_ORIGIN?.split(',').map((s) => s.trim()).filter(Boolean) ?? [],
  iceServers: iceServers.filter((s) => s.urls.length),
  // ADDED: optional Cloudflare TURN. The server turns these into short-lived credentials (see server/turn.js).
  cloudflareTurn: { keyId: process.env.CLOUDFLARE_TURN_KEY_ID?.trim() ?? '', apiToken: process.env.CLOUDFLARE_TURN_API_TOKEN?.trim() ?? '' },
  trustProxy: process.env.TRUST_PROXY === 'true',
  roomTtlMs: num('ROOM_TTL_MINUTES', 60, 1) * 60_000,
  maxRooms: num('MAX_ROOMS', 500, 1),
  disconnectGraceMs: num('DISCONNECT_GRACE_SECONDS', 30) * 1000,
  trickPauseMs: num('TRICK_PAUSE_MS', 1900),
  botDelayMs: num('BOT_DELAY_MS', 900),
  // ADDED: deal animation pace. Cards leave the dealer DEAL_CARD_MS apart and each flight takes DEAL_FLIGHT_MS.
  // The server waits for the whole animation before anyone (person, bot or turn timer) can act.
  // The defaults make the big 47-card deal about 2.75 s and the caller's first five about 0.65 s.
  dealCardMs: num('DEAL_CARD_MS', 50),
  dealFlightMs: num('DEAL_FLIGHT_MS', 400),
  // ADDED: before the first deal of each round the deck is shuffled: the cards wait this long.
  dealShuffleMs: num('DEAL_SHUFFLE_MS', 700),
  // ADDED: when the caller opens a random trump, the three cards turn over and stay in view this long before the
  // rest of the deck is dealt.
  trumpOpenMs: num('TRUMP_OPEN_MS', 2200),
  eventsPerSecond: num('RATE_EVENTS_PER_SECOND', 10, 1),
  chatPerTenSeconds: num('RATE_CHAT_PER_10_SECONDS', 8, 1),
  roomsPerMinute: num('RATE_ROOMS_PER_MINUTE', 20, 1),
  joinsPerMinute: num('RATE_JOINS_PER_MINUTE', 60, 1),
};

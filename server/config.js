const num = (name, fallback, min = 0) => {
  const v = Number(process.env[name]);
  return process.env[name] !== undefined && process.env[name] !== '' && Number.isFinite(v) && v >= min ? v : fallback;
};

export const config = {
  port: num('PORT', 3000),
  clientOrigin: process.env.CLIENT_ORIGIN?.split(',').map((s) => s.trim()).filter(Boolean) ?? [],
  trustProxy: process.env.TRUST_PROXY === 'true',
  roomTtlMs: num('ROOM_TTL_MINUTES', 60, 1) * 60_000,
  maxRooms: num('MAX_ROOMS', 500, 1),
  disconnectGraceMs: num('DISCONNECT_GRACE_SECONDS', 30) * 1000,
  trickPauseMs: num('TRICK_PAUSE_MS', 1900),
  botDelayMs: num('BOT_DELAY_MS', 900),
  eventsPerSecond: num('RATE_EVENTS_PER_SECOND', 10, 1),
  chatPerTenSeconds: num('RATE_CHAT_PER_10_SECONDS', 8, 1),
  roomsPerMinute: num('RATE_ROOMS_PER_MINUTE', 20, 1),
  joinsPerMinute: num('RATE_JOINS_PER_MINUTE', 60, 1),
};

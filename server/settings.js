/** Every room setting, its allowed values and its default. The first value is the default. */
export const SETTING_OPTIONS = {
  mode: ['single', 'double', 'hidden'],
  // ADDED: 'four' = four rounds, each player calls trump once, most rounds wins, tie-break if drawn.
  // 'open' = the traditional game: courts or points, with no fixed number of rounds.
  format: ['four', 'open'],
  direction: ['anticlockwise', 'clockwise'],
  scoring: ['courts', 'points'],
  target: [0, 1, 3, 5, 10, 15, 20],
  streakCourt: [true, false],
  bavney: [false, true],
  redeal: [true, false],
  noFirstTwo: [false, true],
  noLate: [false, true],
  noAces: [false, true],
  goonCourts: [3, 10],
  hiddenPiles: ['single', 'double'],
  turnTimer: [0, 15, 30, 45, 60, 90],
  botTakeover: [true, false],
  spectators: [true, false],
  spectatorCards: [true, false], // ADDED: a spectator may follow one player and see that player's cards
  calls: [true, false],
  music: ['players', 'host', 'off'],
};

export const DEFAULT_SETTINGS = Object.fromEntries(
  Object.entries(SETTING_OPTIONS).map(([k, v]) => [k, v[0]]),
);

/** Merge a client patch into settings. Returns null when any key or value is not allowed. */
export function mergeSettings(current, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return null;
  const next = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (!Object.hasOwn(SETTING_OPTIONS, key) || !SETTING_OPTIONS[key].includes(value)) return null;
    next[key] = value;
  }
  return next;
}

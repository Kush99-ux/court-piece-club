// ADDED: whole file. Confetti for a court, a bavney or a match win, in the winning team's colour.
// canvas-confetti is loaded only when there is something to celebrate, so it is not in the main bundle.
// It runs on the main thread (useWorker: false): the Content-Security-Policy in server/app.js blocks the
// blob: worker it would otherwise create.
let fire = null;

export async function celebrate(team, big = false) {
  try {
    if (!fire) {
      const { default: confetti } = await import('canvas-confetti');
      const canvas = document.createElement('canvas');
      canvas.className = 'confetti';
      canvas.setAttribute('aria-hidden', 'true');
      document.body.append(canvas);
      fire = confetti.create(canvas, { resize: true, useWorker: false, disableForReducedMotion: true });
    }
    const css = getComputedStyle(document.documentElement);
    const colour = css.getPropertyValue(team ? '--team1' : '--team0').trim() || '#d9b465';
    const colors = [colour, colour, '#fffdf8', css.getPropertyValue('--gold').trim() || '#d9b465'];
    const burst = (opts) => fire({ colors, ticks: 220, gravity: 0.9, scalar: 0.9, ...opts });
    burst({ particleCount: big ? 140 : 90, spread: 80, startVelocity: 42, origin: { x: 0.5, y: 0.65 } });
    if (big) {
      setTimeout(() => burst({ particleCount: 70, angle: 60, spread: 60, origin: { x: 0, y: 0.75 } }), 250);
      setTimeout(() => burst({ particleCount: 70, angle: 120, spread: 60, origin: { x: 1, y: 0.75 } }), 400);
    }
  } catch { /* confetti is decoration only */ }
}

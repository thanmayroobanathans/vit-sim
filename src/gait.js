// gait.js: joint angles for walking and running, from published human gait data. Pure: no three.js.
//
// Curves are sagittal-plane angles (degrees) at % of the gait cycle, starting at heel strike of the same leg:
// - walk: Winter, "Biomechanics and Motor Control of Human Movement" (normal adult walking): knee ~20 deg at loading,
//   near straight in mid-stance, 60-65 deg in swing, toe-off at ~60 %;
// - run: Novacheck 1998, "The biomechanics of running": knee ~25-30 deg at strike, ~45 in stance, toe-off at ~38 %,
//   100+ deg in swing.
// Hip: + flexion (leg forward). Knee: + flexion. Ankle: + dorsiflexion (toes up).
// Cadence (strides per second at a speed, m/s) is the measured table used for stride-matched stepping: the phase
// advances by distance covered divided by the stride length at that speed, never by time, so feet do not slide.

const WALK = {
  hip:   [[0, 30], [10, 25], [20, 16], [30, 6], [40, -4], [50, -10], [60, -2], [70, 18], [80, 28], [90, 32], [100, 30]],
  knee:  [[0, 4], [8, 16], [15, 20], [25, 12], [35, 6], [45, 6], [55, 22], [62, 40], [70, 58], [74, 62], [80, 52], [90, 22], [100, 4]],
  ankle: [[0, 0], [7, -6], [20, 4], [40, 10], [50, 6], [60, -12], [65, -16], [72, -6], [80, 0], [100, 0]],
};
const RUN = {
  hip:   [[0, 32], [15, 18], [30, -2], [38, -10], [50, 0], [65, 28], [80, 45], [90, 42], [100, 32]],
  knee:  [[0, 26], [15, 44], [30, 28], [38, 20], [50, 50], [65, 95], [72, 105], [82, 80], [92, 40], [100, 26]],
  ankle: [[0, 4], [15, 18], [30, 4], [38, -18], [50, -12], [65, 4], [80, 10], [100, 4]],
};
// [speed m/s, strides/s] (one stride = two steps)
export const CADENCE = [[0, 1.3], [1.4, 0.9], [2.6, 1.4], [4.8, 1.5], [9.75, 1.667], [16, 1.833]];

const lerp = (a, b, t) => a + (b - a) * t;
function interp(table, x) { // piecewise linear in a sorted [[x, y]] table, clamped
  if (x <= table[0][0]) return table[0][1];
  for (let i = 1; i < table.length; i++) if (x <= table[i][0]) {
    const [x0, y0] = table[i - 1], [x1, y1] = table[i];
    return lerp(y0, y1, (x - x0) / (x1 - x0));
  }
  return table[table.length - 1][1];
}
// Catmull-Rom through a cyclic 0..100 table: smooth joints, no corners at the samples
function cyclic(table, pct) {
  const p = ((pct % 100) + 100) % 100, n = table.length - 1; // last sample repeats the first
  let i = 0; while (i < n - 1 && p > table[i + 1][0]) i++;
  const P = k => table[((i + k) % n + n) % n][1], t = (p - table[i][0]) / (table[i + 1][0] - table[i][0]);
  const p0 = P(-1), p1 = P(0), p2 = P(1), p3 = P(2);
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}

export const cadence = speed => interp(CADENCE, speed);
export const strideLength = speed => Math.max(0.6, speed / cadence(speed)); // metres per full cycle
export const runWeight = speed => { const t = Math.min(1, Math.max(0, (speed - 2.4) / 1.4)); return t * t * (3 - 2 * t); };

// Angles (radians) for one leg at cycle phase 0..1, blended walk -> run by w.
export function legAngles(phase, w) {
  const pct = phase * 100, d = Math.PI / 180;
  const j = k => lerp(cyclic(WALK[k], pct), cyclic(RUN[k], pct), w) * d;
  return { hip: j('hip'), knee: j('knee'), ankle: j('ankle') };
}

// The arm swings against the same-side leg: shoulder flexes as the hip extends. Elbow bends more when running
// (a calm jog keeps elbows near 70 deg and the swing small).
export function armAngles(phase, w) {
  const hipW = cyclic(WALK.hip, phase * 100), hipR = cyclic(RUN.hip, phase * 100), d = Math.PI / 180;
  const shoulder = -lerp(hipW * 0.45, hipR * 0.6, w) * d + lerp(0.02, 0.1, w);
  const elbow = lerp(18, 70, w) * d + Math.max(0, shoulder) * lerp(0.3, 0.5, w);
  return { shoulder, elbow };
}

// Pelvis drop (m): lowest in double support while walking (~4.5 cm peak to peak); a run lifts in flight instead.
export function pelvisBob(phase, w) {
  const walk = -0.0225 + 0.0225 * Math.cos((phase * 2 - 0.25) * Math.PI * 2) * -1;
  const run = 0.035 * Math.max(0, Math.sin(((phase * 2) % 1 - 0.38) / 0.62 * Math.PI)) - 0.03;
  return lerp(walk, run, w);
}

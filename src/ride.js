// ride.js: the bicycle's numbers and the pure maths behind riding it (no three.js, so node tests can load it).
//
// Rig space, like the student: +y up, the rider faces -Z, metres. The crank turns with distance (never with time),
// geared so a cruising rider pedals at a believable ~70 rpm.

export const BIKE = {
  cruise: 7,        // m/s (25 km/h): an easy campus ride
  sprint: 11.5,     // m/s (41 km/h) with Shift / the stick pushed past the rim
  accel: 3.5,       // m/s^2 pedalling up to speed
  brake: 7,         // m/s^2 when you let go or turn back
  turn: 2.6,        // rad/s steering at walking pace; less when fast (see turnRate)
  wheelR: 0.33,     // 26-inch wheel
  crank: 0.17,      // crank arm length
  bb: [-0.04, 0.3], // bottom bracket (z, y)
  hip: [0.16, 0.9], // rider's hips on the saddle (z, y)
  gear: 2.6,        // wheel turns per crank turn
  thigh: 0.41, shin: 0.41, ankle: 0.09, // leg segments (student.js) and ankle height above the pedal
};

// Move v toward target at `up` m/s^2 when speeding up and `down` when slowing.
export function approach(v, target, up, down, dt) {
  return v < target ? Math.min(target, v + up * dt) : Math.max(target, v - down * dt);
}

// Steering slows with speed: full at walking pace, about 40 % at a sprint.
export const turnRate = v => BIKE.turn / (1 + Math.max(0, v) / 7);

// Turn yaw toward want by at most rate*dt, the short way round.
export function turnToward(yaw, want, rate, dt) {
  const d = Math.atan2(Math.sin(want - yaw), Math.cos(want - yaw));
  return yaw + Math.max(-rate * dt, Math.min(rate * dt, d));
}

// Crank angle advance (radians) for a distance ridden.
export const crankAdvance = dist => (dist / (2 * Math.PI * BIKE.wheelR)) / BIKE.gear * 2 * Math.PI;

// Where one pedal is (z, y) at crank angle a; the left pedal is half a turn behind the right.
export function pedalAt(a, side = 1) {
  const t = a + (side < 0 ? Math.PI : 0);
  return [BIKE.bb[0] - Math.sin(t) * BIKE.crank, BIKE.bb[1] + Math.cos(t) * BIKE.crank];
}

// Two-bone leg IK in the side plane. Hip and ankle target are (z, y). Returns the thigh's forward swing and the
// knee bend in radians, in the student's convention: thigh.rotation.x = hip, shin.rotation.x = -knee.
export function legIK(hip, target, a = BIKE.thigh, b = BIKE.shin) {
  const dz = target[0] - hip[0], dy = target[1] - hip[1];
  const L = Math.min(a + b - 1e-4, Math.max(Math.abs(a - b) + 1e-4, Math.hypot(dz, dy)));
  const down = Math.atan2(-dz, -dy);                                       // 0 = straight down, + = forward (-Z)
  const inner = Math.acos((a * a + L * L - b * b) / (2 * a * L));         // thigh above the hip-ankle line
  const knee = Math.PI - Math.acos((a * a + b * b - L * L) / (2 * a * b)); // 0 = straight leg
  return { hip: down + inner, knee };
}

// The rider's leg pose for crank angle a, one side.
export function legPose(a, side) {
  const [z, y] = pedalAt(a, side);
  return legIK(BIKE.hip, [z, y + BIKE.ankle]);
}

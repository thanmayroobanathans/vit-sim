// student.js: the VIT student as pure data, no three.js (node tests load it; character.js builds the mesh and the
// THREE.AnimationClips from it).
//
// 1. The look: a small JSON-serialisable object (what the student wears), the swatches and presets the Customize
//    screen offers, sanitising, a seeded random look and localStorage persistence.
// 2. The skeleton: 17 bones in a rest pose (metres, feet at y 0, facing -Z). Bones hang along -Y; +rotation.x on a
//    leg or arm swings it forward, on the torso it leans back; shin.rotation.x = -knee bend.
// 3. The clips, as sampled poses ({ pos: hips [x, y, z], r: { bone: [rx, ry, rz] } }):
//    - walkSlow, walk, jog, run: one gait cycle each (time 0..1 = phase, 0 = left heel strike), authored at a speed
//      and stride (stride = speed / cadence from gait.js's measured table). They are solved, not drawn: each foot
//      follows a planted path (heel rocker, flat foot, ball rocker, then a Hermite swing that leaves and lands with
//      zero ground speed), the pelvis height is the highest the stance leg reaches (walk) or a stance-compression
//      bounce (run), and two-bone IK (ride.js legIK) turns ankle targets into hip and knee angles. So while a foot is
//      on the ground it does not move, provided the phase advances by distance / stride (character.js does that).
//      Arms swing against the same-side leg, the pelvis turns and rolls, shoulders counter-rotate, the head stays level.
//    - idle (6 s): breathing, a slow weight shift, a look around. air (0..1 = takeoff, apex, falling). land (0.4 s).
//    - ride (0..1 = one crank turn): legs on the pedals by IK (ride.js legPose), hands on the grips by arm IK.
//    locoWeights(speed) is the 1-D blend space over the four gait clips.
import { BIKE, legIK, legPose } from './ride.js';
import { cadence } from './gait.js';

// ---------------------------------------------------------------- the look
export const SWATCH = {
  skin: ['#e3b98f', '#cf9d72', '#b98258', '#9c6840', '#7d4f2e', '#5f3a21'],
  hair: ['#0e0b0a', '#1e1611', '#33231a', '#55361f', '#6e2f1a', '#8a8580'],
  top: ['#f3f2ee', '#c4d8ec', '#7fa9d6', '#2c3e5c', '#232326', '#8b8f96', '#7a2433', '#d9a63a', '#2f5e4a', '#e7a1b5',
    '#b7a7d8', '#1f8a8a', '#b0306a', '#e46a2e'],
  bottom: ['#3b5578', '#26344d', '#1e1f24', '#5e6168', '#b9a582', '#ece8df', '#6e2433'],
  shoes: ['#f2f1ec', '#1d1d1f', '#7d8188', '#26344d', '#a8784c', '#5a3b26', '#c0392b'],
  bag: ['#202226', '#2b3a55', '#6c7078', '#6e2433', '#56603f', '#ff7a2f', '#d8c9a8'],
};
export const STYLES = {
  hairStyle: ['short', 'side', 'curly', 'ponytail', 'braid', 'bun', 'long'],
  beard: ['none', 'stubble', 'full'],
  topStyle: ['shirt', 'tshirt', 'kurti', 'hoodie'],
  bottomStyle: ['jeans', 'trousers', 'leggings'],
  shoeStyle: ['sneakers', 'sandals'],
  bagStyle: ['backpack', 'sling', 'none'],
};
export const LABELS = {
  short: 'Short', side: 'Side part', curly: 'Curly', ponytail: 'Ponytail', braid: 'Braid', bun: 'Bun', long: 'Long',
  none: 'None', stubble: 'Stubble', full: 'Beard', shirt: 'Shirt', tshirt: 'T-shirt', kurti: 'Kurti', hoodie: 'Hoodie',
  jeans: 'Jeans', trousers: 'Trousers', leggings: 'Leggings', sneakers: 'Sneakers', sandals: 'Sandals',
  backpack: 'Backpack', sling: 'Sling bag',
};
// skin, hair (colour, style), beard, top (colour, style: shirt is tucked in with a belt), bottom (colour, style),
// shoes (colour, style), bag (colour, style), the light-blue VIT ID lanyard, glasses
export const DEFAULT_LOOK = Object.freeze({
  skin: '#b98258', hair: '#0e0b0a', hairStyle: 'side', beard: 'stubble', glasses: false,
  top: '#c4d8ec', topStyle: 'shirt', bottom: '#1e1f24', bottomStyle: 'trousers',
  shoes: '#1d1d1f', shoeStyle: 'sneakers', bag: '#202226', bagStyle: 'backpack', lanyard: true,
});
export const PRESETS = [
  { name: 'Formal shirt', look: { ...DEFAULT_LOOK } },
  { name: 'Tee & jeans', look: { ...DEFAULT_LOOK, skin: '#9c6840', hairStyle: 'short', beard: 'none', top: '#2c3e5c', topStyle: 'tshirt', bottom: '#3b5578', bottomStyle: 'jeans', shoes: '#f2f1ec', bag: '#6c7078' } },
  { name: 'Kurti', look: { ...DEFAULT_LOOK, skin: '#cf9d72', hairStyle: 'braid', beard: 'none', top: '#b0306a', topStyle: 'kurti', bottom: '#ece8df', bottomStyle: 'leggings', shoes: '#5a3b26', shoeStyle: 'sandals', bag: '#d8c9a8', bagStyle: 'sling' } },
  { name: 'Kurti & jeans', look: { ...DEFAULT_LOOK, skin: '#b98258', hair: '#1e1611', hairStyle: 'ponytail', beard: 'none', glasses: true, top: '#1f8a8a', topStyle: 'kurti', bottom: '#26344d', bottomStyle: 'jeans', shoes: '#f2f1ec', bag: '#2b3a55' } },
  { name: 'Hoodie', look: { ...DEFAULT_LOOK, skin: '#7d4f2e', hairStyle: 'curly', beard: 'full', top: '#5e6168', topStyle: 'hoodie', bottom: '#1e1f24', bottomStyle: 'jeans', shoes: '#f2f1ec', bag: '#202226' } },
  { name: 'Lab day', look: { ...DEFAULT_LOOK, skin: '#e3b98f', hair: '#33231a', hairStyle: 'bun', beard: 'none', glasses: true, top: '#f3f2ee', topStyle: 'shirt', bottom: '#26344d', bottomStyle: 'trousers', shoes: '#1d1d1f', bag: '#6e2433' } },
  { name: 'Hostel evening', look: { ...DEFAULT_LOOK, skin: '#9c6840', hairStyle: 'short', beard: 'stubble', top: '#7a2433', topStyle: 'tshirt', bottom: '#5e6168', bottomStyle: 'trousers', shoes: '#1d1d1f', shoeStyle: 'sandals', bagStyle: 'none', lanyard: false } },
  { name: 'Long hair', look: { ...DEFAULT_LOOK, skin: '#5f3a21', hair: '#0e0b0a', hairStyle: 'long', beard: 'none', top: '#d9a63a', topStyle: 'tshirt', bottom: '#3b5578', bottomStyle: 'jeans', shoes: '#7d8188', bag: '#56603f' } },
];

const HEX = /^#[0-9a-f]{6}$/i;
// Any partial or foreign object -> a complete, valid look (unknown keys dropped, bad values replaced by defaults).
export function sanitizeLook(raw) {
  const out = { ...DEFAULT_LOOK }, src = raw && typeof raw === 'object' ? raw : {};
  for (const k of Object.keys(DEFAULT_LOOK)) {
    const v = src[k];
    if (STYLES[k]) { if (STYLES[k].includes(v)) out[k] = v; }
    else if (typeof DEFAULT_LOOK[k] === 'boolean') { if (typeof v === 'boolean') out[k] = v; }
    else if (typeof v === 'string' && HEX.test(v)) out[k] = v.toLowerCase();
  }
  return out;
}

// mulberry32: a small seeded generator, so randomLook(seed) is the same student everywhere (multiplayer)
function rng(seed) {
  let a = (Math.floor(Number(seed) || 0) ^ 0x9e3779b9) >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
// A coherent random student: long-haired looks lean to kurtis and leggings, short-haired ones to shirts and tees.
export function randomLook(seed = Date.now()) {
  const r = rng(seed), pick = list => list[Math.floor(r() * list.length) % list.length];
  const hairStyle = pick(STYLES.hairStyle), long = ['ponytail', 'braid', 'bun', 'long'].includes(hairStyle);
  const topStyle = long ? pick(['kurti', 'kurti', 'tshirt', 'shirt', 'hoodie']) : pick(['shirt', 'shirt', 'tshirt', 'tshirt', 'hoodie']);
  const bottomStyle = topStyle === 'kurti' ? pick(['leggings', 'leggings', 'jeans']) : pick(['jeans', 'jeans', 'trousers']);
  const bottom = bottomStyle === 'leggings' ? pick(['#ece8df', '#1e1f24', '#26344d', '#6e2433']) : pick(SWATCH.bottom.slice(0, 5));
  const shoeStyle = r() < 0.25 ? 'sandals' : 'sneakers';
  return sanitizeLook({
    skin: pick(SWATCH.skin), hair: pick(SWATCH.hair.slice(0, 5)), hairStyle, beard: long ? 'none' : pick(STYLES.beard),
    glasses: r() < 0.3, top: pick(SWATCH.top), topStyle, bottom, bottomStyle,
    shoes: shoeStyle === 'sandals' ? pick(['#5a3b26', '#1d1d1f', '#a8784c']) : pick(SWATCH.shoes), shoeStyle,
    bag: pick(SWATCH.bag), bagStyle: r() < 0.7 ? 'backpack' : r() < 0.5 ? 'sling' : 'none', lanyard: r() < 0.85,
  });
}

export const LOOK_KEY = 'btb.look';
export function loadLook(storage = globalThis.localStorage) {
  try { const s = storage?.getItem(LOOK_KEY); return s ? sanitizeLook(JSON.parse(s)) : { ...DEFAULT_LOOK }; } catch { return { ...DEFAULT_LOOK }; }
}
export function saveLook(look, storage = globalThis.localStorage) {
  try { storage?.setItem(LOOK_KEY, JSON.stringify(sanitizeLook(look))); return true; } catch { return false; }
}

// ---------------------------------------------------------------- the skeleton
export const BONES = ['hips', 'torso', 'chest', 'neck', 'head', 'uArmL', 'fArmL', 'handL', 'uArmR', 'fArmR', 'handR',
  'thighL', 'shinL', 'footL', 'thighR', 'shinR', 'footR'];
// [parent, x, y, z] offsets in the rest pose (a 1.74 m student: hip joints 0.93, knees 0.52, ankles 0.11,
// shoulders 1.42, elbows 1.12, wrists 0.86)
export const REST = {
  hips: [null, 0, 0.95, 0], torso: ['hips', 0, 0.1, 0], chest: ['torso', 0, 0.2, 0], neck: ['chest', 0, 0.2, 0], head: ['neck', 0, 0.06, 0],
};
for (const [s, x] of [['L', -1], ['R', 1]]) {
  REST['uArm' + s] = ['chest', x * 0.19, 0.17, 0]; REST['fArm' + s] = ['uArm' + s, 0, -0.3, 0]; REST['hand' + s] = ['fArm' + s, 0, -0.26, 0];
  REST['thigh' + s] = ['hips', x * 0.095, -0.02, 0]; REST['shin' + s] = ['thigh' + s, 0, -BIKE.thigh, 0]; REST['foot' + s] = ['shin' + s, 0, -BIKE.shin, 0];
}
export function restWorld(name) { // a bone's rest position in model space
  const p = [0, 0, 0];
  for (let n = name; n; n = REST[n][0]) { p[0] += REST[n][1]; p[1] += REST[n][2]; p[2] += REST[n][3]; }
  return p;
}

// ---------------------------------------------------------------- maths
const clamp01 = t => Math.min(1, Math.max(0, t));
const smooth = t => { t = clamp01(t); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const { sin, cos, sqrt, PI } = Math;
const HIPJ = REST.hips[2] + REST.thighL[2];           // hip joint height at rest (0.93)
const LEG = BIKE.thigh + BIKE.shin;                   // 0.82
export const FOOT = { ankle: 0.11, heel: 0.075, ball: 0.13 }; // ankle over the sole; heel behind, ball ahead of it
const UARM = -REST.fArmL[2], FARM = -REST.handL[2];   // 0.30, 0.26

// Two-bone IK in the side plane, (z, y) points, forward = -z. elbowBack picks the arm solution (joint behind the
// root-target line); otherwise the knee-forward one, as ride.js legIK. Returns world swing angles (+ = forward).
export function ik2(root, target, a, b, elbowBack = false) {
  if (!elbowBack) { const r = legIK(root, target, a, b); return { upper: r.hip, bend: r.knee }; }
  const dz = target[0] - root[0], dy = target[1] - root[1];
  const L = Math.min(a + b - 1e-4, Math.max(Math.abs(a - b) + 1e-4, Math.hypot(dz, dy)));
  const down = Math.atan2(-dz, -dy), inner = Math.acos((a * a + L * L - b * b) / (2 * a * L));
  return { upper: down - inner, bend: PI - Math.acos((a * a + b * b - L * L) / (2 * a * b)) };
}

// ---------------------------------------------------------------- gait clips
// The blend space: clips authored at these speeds (m/s). Phase advances by distance / stride.
export const LOCO = [
  { name: 'walkSlow', v: 1.1, kind: 'walk' }, { name: 'walk', v: 2.1, kind: 'walk' },
  { name: 'jog', v: 3.8, kind: 'run' }, { name: 'run', v: 7.0, kind: 'run' },
];
for (const c of LOCO) c.stride = c.v / cadence(c.v);
// knots [speed, clip]: between two knots the clips cross-fade; the walk-to-jog change is kept short (2.5-3.1 m/s)
const KNOTS = [[0, 0], [1.1, 0], [2.1, 1], [2.5, 1], [3.1, 2], [3.8, 2], [7.0, 3]];

// Weights of LOCO clips at a speed, the idle weight on top (fades in below ~0.6 m/s), and the blended stride.
export function locoWeights(speed) {
  const w = LOCO.map(() => 0), s = Math.max(0, speed);
  let k = KNOTS.length - 1;
  for (let i = 1; i < KNOTS.length; i++) if (s <= KNOTS[i][0]) { k = i; break; }
  const [s0, c0] = KNOTS[k - 1], [s1, c1] = KNOTS[k], t = s >= s1 ? 1 : clamp01((s - s0) / (s1 - s0 || 1));
  w[c0] += 1 - t; w[c1] += t;
  const stride = w.reduce((a, x, i) => a + x * LOCO[i].stride, 0);
  return { w, stride, idle: 1 - smooth((s - 0.05) / 0.55) };
}

function gaitParams(kind, S) {
  // beta: the share of the cycle a foot is down, capped so the ground contact stays as long as a leg can sweep
  // (a sprinter's foot is down for ~1 m, a fifth of the stride); piv: the late-stance pivot (ball to toe tip)
  if (kind === 'walk') return { beta: Math.min(0.62 - 0.04 * clamp01((S - 1.1) / 0.7), 1.1 / S), s1: 0.14, s2: 0.5, phs: 0.26, pto: -0.85, piv: 0.16,
    front: 0.43, bounce: 0.008 + 0.01 * S, lift: 0.07 + 0.03 * S, peak: 0.32, lmax: LEG - 0.001, cap: HIPJ - 0.004, torso: -0.03 - 0.02 * S,
    arm: 0.55, armBase: 0.03, elbow: 0.22, elbowK: 0.45, armOut: 0.07, sway: 0.018, roll: 0.05, yawP: 0.08, yawC: 0.1 };
  return { beta: Math.min(0.38, (0.85 + 0.03 * S) / S), s1: 0.1, s2: 0.38, phs: 0.12, pto: -1.15, piv: 0.18, front: 0.4, lift: Math.min(0.45, 0.11 * S),
    peak: 0.42, lmax: 0.805, bounce: 0.02 + 0.004 * S, cap: HIPJ - 0.03, torso: -0.1 - 0.014 * S,
    arm: 0.62, armBase: 0.12, elbow: 1.45, elbowK: 0.25, armOut: 0.1, sway: 0.008, roll: 0.03, yawP: 0.1, yawC: 0.15 };
}
// The ankle (forward, up) and foot pitch during stance s 0..1, relative to where the heel struck the ground.
function stanceFoot(s, P) {
  const { ankle: A, heel: H, ball: B } = FOOT;
  if (s < P.s1) { const f = P.phs * (1 - smooth(s / P.s1)); return { f: H * cos(f) - A * sin(f), y: H * sin(f) + A * cos(f), phi: f }; }
  if (s < P.s2) return { f: H, y: A, phi: 0 };
  const t = (s - P.s2) / (1 - P.s2), f = P.pto * t * t, T = P.piv ?? B; // the heel rises, pivoting on the forefoot
  return { f: H + T - T * cos(f) - A * sin(f), y: -T * sin(f) + A * cos(f), phi: f };
}
// One leg's ankle target relative to the hip joint (u forward, y up) at its own phase p (0 = its heel strike).
function makeFoot(S, P) {
  const f0 = stanceFoot(0, P), f1 = stanceFoot(1, P), D = S * P.beta, Drel = D - (f1.f - f0.f);
  const uHS = P.front * Drel, hx = uHS - f0.f, uTO = uHS - Drel, gamma = Math.log(0.5) / Math.log(P.peak), sw = 1 - P.beta;
  const v = -S * sw; // du/ds that keeps a foot still on the ground as it leaves and as it lands
  return p => {
    if (p < P.beta) { const st = stanceFoot(p / P.beta, P); return { u: hx + st.f - S * p, y: st.y, phi: st.phi, stance: true }; }
    const s = (p - P.beta) / sw, s2 = s * s, s3 = s2 * s;
    const u = (2 * s3 - 3 * s2 + 1) * uTO + (s3 - 2 * s2 + s) * v + (-2 * s3 + 3 * s2) * uHS + (s3 - s2) * v;
    const y = lerp(f1.y, f0.y, smooth(s)) + P.lift * sin(PI * Math.pow(s, gamma));
    return { u, y, phi: lerp(P.pto, P.phs, smooth(s / 0.75)), stance: false };
  };
}

const N = 40; // samples per cycle
function gaitClip({ name, kind, stride: S }) {
  const P = gaitParams(kind, S), foot = makeFoot(S, P), ps = [], feet = [];
  for (let i = 0; i <= N; i++) { const p = (i % N) / N; ps.push(p); feet.push([foot(p), foot((p + 0.5) % 1)]); }
  const reach = f => f.y + sqrt(Math.max(0, (f.stance ? P.lmax : LEG - 1e-3) ** 2 - f.u * f.u));
  const lim = feet.map(([a, b]) => Math.min(reach(a), reach(b)));
  // the pelvis rides a smooth wave two bumps per stride: highest at each mid-stance when walking (vaulting over a
  // straight leg), lowest there when running (the knee takes the load); as high as the legs allow
  const sgn = kind === 'walk' ? 1 : -1, shape = ps.map(p => sgn * cos(4 * PI * (p - P.beta / 2)));
  const Hm = Math.min(P.cap - P.bounce, ...lim.map((l, i) => l - P.bounce * shape[i]));
  const H = shape.map(s => Hm + P.bounce * s);
  const legs = feet.map((pair, i) => pair.map(f => ik2([0, H[i]], [-f.u, f.y], BIKE.thigh, BIKE.shin)));
  const hipMid = (Math.max(...legs.map(l => l[0].upper)) + Math.min(...legs.map(l => l[0].upper))) / 2;
  const uRange = Math.max(...feet.map(([a, b]) => Math.abs(a.u - b.u))) || 1;
  const lag = 2; // the arms trail the legs by a few samples
  const poses = ps.map((p, i) => {
    const g = cos(2 * PI * (p - P.beta / 2)), turn = (feet[i][0].u - feet[i][1].u) / uRange; // +1: left foot ahead
    const hipsX = -P.sway * g, hipsRz = -P.roll * g, hipsRy = -P.yawP * turn;
    const r = { hips: [0, hipsRy, hipsRz], torso: [P.torso, 0, -hipsRz], chest: [0, P.yawP * turn + P.yawC * turn, 0],
      neck: [-P.torso * 0.4, 0, 0], head: [-P.torso * 0.45, -P.yawC * turn, 0] };
    [['L', -1, 0], ['R', 1, 1]].forEach(([s, side, k]) => {
      const leg = legs[i][k], f = feet[i][k], rz = -side * 0.02 - hipsRz - hipsX / 0.83;
      r['thigh' + s] = [leg.upper, 0, rz]; r['shin' + s] = [-leg.bend, 0, 0];
      r['foot' + s] = [f.phi - leg.upper + leg.bend, 0, -(hipsRz + rz)];
      const hipLag = legs[(i - lag + N) % N][k].upper - hipMid;
      const sh = P.armBase - P.arm * hipLag;
      r['uArm' + s] = [sh, 0, side * P.armOut]; r['fArm' + s] = [P.elbow + P.elbowK * Math.max(0, sh), 0, 0]; r['hand' + s] = [0.12, 0, 0];
    });
    return { pos: [hipsX, H[i] + (REST.hips[2] - HIPJ), 0], r };
  });
  return { name, duration: 1, times: ps.map((_, i) => i / N), poses, stride: S, phase: true };
}

// a pose from a few numbers (missing bones stay at rest); used for the hand-keyed clips
function keyPose(hipsY, r) { return { pos: [0, hipsY, 0], r }; }
function standLegs(r, hipJ, side, u, y = FOOT.ankle, phi = 0, rz = -side * 0.03) {
  const s = side < 0 ? 'L' : 'R', leg = ik2([0, hipJ], [-u, y], BIKE.thigh, BIKE.shin);
  r['thigh' + s] = [leg.upper, 0, rz]; r['shin' + s] = [-leg.bend, 0, 0]; r['foot' + s] = [phi - leg.upper + leg.bend, 0, -rz];
}

function idleClip() { // 6 s loop: two breaths, a weight shift onto one leg and back, a glance around
  const times = [], poses = [], D = 6;
  for (let i = 0; i <= 30; i++) {
    const t = (i / 30) * D, a = (2 * PI * t) / D, breath = sin(2 * a), shift = sin(a);
    const hipsRz = -0.06 * shift, hipJ = HIPJ - 0.006, r = { // the relaxed side of the pelvis drops
      hips: [0, 0.04 * shift, hipsRz], torso: [-0.01 + 0.006 * breath, 0, -hipsRz * 1.2], chest: [0.012 * breath, -0.03 * shift, 0],
      neck: [0, 0, 0], head: [0.03 + 0.025 * sin(2 * a + 0.5), 0.22 * sin(a + 0.8) + 0.06 * sin(3 * a), -0.02 * shift],
    };
    // the hips shift over the loaded leg (left while shift > 0); that leg stays straight and the other knee eases
    [-1, 1].forEach(side => {
      const j = hipJ + side * 0.095 * sin(hipsRz);
      standLegs(r, j, side, side < 0 ? 0.03 : -0.04, FOOT.ankle, 0, -side * 0.03 - hipsRz - (-0.014 * shift) / 0.83);
    });
    for (const [s, side] of [['L', -1], ['R', 1]]) {
      r['uArm' + s] = [0.04 + 0.01 * breath, 0, side * (0.075 + 0.008 * breath)]; r['fArm' + s] = [0.2, 0, 0]; r['hand' + s] = [0.1, 0, 0];
    }
    times.push(t); poses.push({ pos: [-0.014 * shift, hipJ + 0.02, 0], r });
  }
  return { name: 'idle', duration: D, times, poses, phase: false };
}

function airClip() { // 0 takeoff (lead knee up, opposite arm forward), 0.5 apex (tucked, arms out), 1 falling (reaching down)
  const K = [
    keyPose(0.95, { torso: [-0.12, 0, 0], head: [0.1, 0, 0], thighL: [1.05, 0, 0.02], shinL: [-1.45, 0, 0], footL: [0.25, 0, 0],
      thighR: [-0.2, 0, -0.02], shinR: [-0.4, 0, 0], footR: [-0.45, 0, 0], uArmL: [-0.5, 0, -0.15], fArmL: [0.6, 0, 0],
      uArmR: [1.0, 0, 0.15], fArmR: [0.9, 0, 0] }),
    keyPose(0.97, { torso: [-0.05, 0, 0], head: [0.04, 0, 0], thighL: [0.8, 0, 0.04], shinL: [-1.25, 0, 0], footL: [0.1, 0, 0],
      thighR: [0.65, 0, -0.04], shinR: [-1.1, 0, 0], footR: [0.05, 0, 0], uArmL: [0.45, 0, -0.55], fArmL: [0.5, 0, 0],
      uArmR: [0.45, 0, 0.55], fArmR: [0.5, 0, 0] }),
    keyPose(0.95, { torso: [-0.14, 0, 0], head: [0.2, 0, 0], thighL: [0.4, 0, 0.05], shinL: [-0.5, 0, 0], footL: [-0.25, 0, 0],
      thighR: [0.18, 0, -0.05], shinR: [-0.3, 0, 0], footR: [-0.3, 0, 0], uArmL: [0.25, 0, -0.85], fArmL: [0.3, 0, 0],
      uArmR: [0.25, 0, 0.85], fArmR: [0.3, 0, 0] }),
  ];
  const times = [0, 0.25, 0.5, 0.75, 1], poses = times.map(t => mix(K[t <= 0.5 ? 0 : 1], K[t <= 0.5 ? 1 : 2], t <= 0.5 ? t * 2 : t * 2 - 1));
  return { name: 'air', duration: 1, times, poses, phase: true };
}
function mix(a, b, t) {
  const r = {};
  for (const n of new Set([...Object.keys(a.r), ...Object.keys(b.r)])) {
    const x = a.r[n] || [0, 0, 0], y = b.r[n] || [0, 0, 0]; r[n] = x.map((v, k) => lerp(v, y[k], t));
  }
  return { pos: a.pos.map((v, k) => lerp(v, b.pos[k], t)), r };
}

function landClip() { // feet planted, the knees take the impact (hips drop ~11 cm by 0.1 s) and the body rises again
  const D = 0.4, times = [], poses = [];
  for (let i = 0; i <= 8; i++) {
    const t = (i / 8) * D, c = t < 0.1 ? smooth(t / 0.1) : 1 - smooth((t - 0.1) / 0.3), hipJ = HIPJ - 0.006 - 0.11 * c;
    const r = { torso: [-0.06 - 0.22 * c, 0, 0], neck: [0.05 * c, 0, 0], head: [0.12 * c, 0, 0] };
    standLegs(r, hipJ, -1, 0.05 + 0.03 * c); standLegs(r, hipJ, 1, -0.02 + 0.03 * c);
    for (const [s, side] of [['L', -1], ['R', 1]]) { r['uArm' + s] = [0.05 + 0.45 * c, 0, side * (0.08 + 0.2 * c)]; r['fArm' + s] = [0.2 + 0.4 * c, 0, 0]; }
    times.push(t); poses.push({ pos: [0, hipJ + 0.02, 0], r });
  }
  return { name: 'land', duration: D, times, poses, phase: true };
}

// on the bike: hips on the saddle, feet on the pedals, leaning to the bars, hands on the grips, eyes ahead
export const RIDE = { lean: -0.42, chest: -0.06, grip: [-0.47, 1.075] }; // grip: the wrist's target (z, y), bike.js bars
export function shoulderOnBike() { // the shoulder joint (z, y) with the ride lean
  const hz = BIKE.hip[0], hy = BIKE.hip[1] + 0.02, t = RIDE.lean, c = RIDE.lean + RIDE.chest;
  const ty = hy + REST.torso[2], cy = ty + REST.chest[2] * cos(t), cz = hz + REST.chest[2] * sin(t);
  return [cz + REST.uArmL[2] * sin(c), cy + REST.uArmL[2] * cos(c)];
}
function rideClip() {
  const times = [], poses = [], sh = shoulderOnBike(), arm = ik2(sh, RIDE.grip, UARM, FARM, true);
  for (let i = 0; i <= N; i++) {
    const a = (i / N) * 2 * PI, r = { torso: [RIDE.lean, 0, 0], chest: [RIDE.chest, 0, 0], neck: [0.12, 0, 0], head: [-RIDE.lean - RIDE.chest - 0.08, 0, 0] };
    for (const [s, side] of [['L', -1], ['R', 1]]) {
      const leg = legPose(a, side), phi = -0.2 - 0.12 * sin(a + (side < 0 ? PI : 0)); // ankling through the stroke
      r['thigh' + s] = [leg.hip, 0, side * 0.04]; r['shin' + s] = [-leg.knee, 0, 0]; r['foot' + s] = [phi - leg.hip + leg.knee, 0, -side * 0.04];
      r['uArm' + s] = [arm.upper - RIDE.lean - RIDE.chest, 0, side * 0.12]; r['fArm' + s] = [arm.bend, 0, 0]; r['hand' + s] = [-0.25, 0, 0];
    }
    times.push(i / N); poses.push({ pos: [0, BIKE.hip[1] + 0.02, BIKE.hip[0]], r });
  }
  return { name: 'ride', duration: 1, times, poses, phase: true };
}

let CACHE = null;
// Every clip as sampled poses. phase clips are driven by setting their time (distance, crank, vertical speed);
// idle runs on the clock.
export function clipData() {
  if (!CACHE) CACHE = [...LOCO.map(gaitClip), idleClip(), airClip(), landClip(), rideClip()];
  return CACHE;
}

// side-plane forward kinematics for tests and debugging: the ankle (z, y) of one leg in a pose
export function ankleOf(pose, side) {
  const s = side < 0 ? 'L' : 'R', a1 = pose.r['thigh' + s][0], a2 = a1 + pose.r['shin' + s][0];
  const hz = pose.pos[2], hy = pose.pos[1] + REST.thighL[2];
  return [hz - BIKE.thigh * sin(a1) - BIKE.shin * sin(a2), hy - BIKE.thigh * cos(a1) - BIKE.shin * cos(a2)];
}

// lean into a turn like a runner or a bike does: tan(lean) = v * yawRate / g (+ = leaning left, turning left)
export const leanAngle = (speed, turn) => Math.max(-0.45, Math.min(0.45, Math.atan((speed * turn) / 9.81)));

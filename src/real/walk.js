// walk.js: pure helpers for Real 3D mode (no three.js, no DOM), tested in tests/real.test.mjs.

// Campus places from data/vit.json (local metres: +x east, +z south of data.center) -> the list the picker shows:
// the main blocks first, then everything else named, alphabetically. Same frame as the Google tiles after
// ReorientationPlugin (+X east, -Z north at the campus centre), so x/z carry over unchanged.
const FIRST = ['main gate', 'silver jubilee', 'technology tower', 'periyar', 'library', 'visvesvaraya', 'smv', 'g d naidu', 'gdn',
  'm.g.r', 'main building', 'anna auditorium', 'mahatma gandhi', 'pearl research', 'lake', 'q block', 'p block', 'r block'];
export function placeList(places) {
  const seen = new Set(), rank = n => { const i = FIRST.findIndex(k => n.toLowerCase().includes(k)); return i < 0 ? 99 : i; };
  return places.filter(p => p.name && Number.isFinite(p.x) && Number.isFinite(p.z))
    .filter(p => { const k = p.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name))
    .map(p => ({ name: p.name, x: p.x, z: p.z }));
}

// Movement intent (keys or stick: forward/right in -1..1) + camera yaw -> world velocity on the ground plane.
export function groundVelocity(fwd, right, yaw, speed) {
  const len = Math.hypot(fwd, right);
  if (len < 1e-3) return [0, 0];
  const k = speed * Math.min(1, len) / len, s = Math.sin(yaw), c = Math.cos(yaw);
  // yaw 0 looks along -Z (north); right is +X
  return [(-s * fwd + c * right) * k, (-c * fwd - s * right) * k];
}

// Walking on a photographed surface: given the ground height under the next position (or null while that patch
// is still loading), decide the new foot height and whether the step is allowed. Steps up to maxStep (kerbs,
// stairs) are taken; higher is a wall. Down: fall with gravity, landing on the ground.
export function stepFoot({ foot, vy, ground, dt, maxStep = 0.6, gravity = 22 }) {
  if (ground == null) return { foot, vy: 0, ok: false, onGround: false };        // not loaded yet: hold still
  if (ground > foot + maxStep) return { foot, vy, ok: false, onGround: foot <= ground + 0.05 }; // a wall
  let v = vy - gravity * dt, f = foot + v * dt;
  if (f <= ground) { f = ground; v = 0; }
  return { foot: f, vy: v, ok: true, onGround: f <= ground + 1e-3 };
}

// Detail level (3DTilesRenderer errorTarget, in pixels): lower = sharper and heavier.
export const DETAIL = { low: 12, medium: 6, high: 3, ultra: 1.5 };
export function autoDetail(touch, dpr) { return touch ? (dpr > 2.5 ? 'low' : 'medium') : 'high'; }

// The key comes from ?key= (then removed from the address bar), this browser's storage, or a build-time value.
export function pickKey({ query, stored, built }) {
  const k = (query || stored || built || '').trim();
  return /^[A-Za-z0-9_-]{20,}$/.test(k) ? k : '';
}

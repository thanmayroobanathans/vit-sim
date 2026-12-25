// flyover.js: the title-screen tour. The camera circles each VIT landmark in turn, then glides to the next.
// Pure (no three.js): stops in, a camera pose out, so it is tested in tests/flyover.test.mjs.

// The landmarks the tour visits, in order (OSM ids as registered in src/landmarks/index.js).
export const TOUR = [
  ['w1555145366', 'Main Gate'], ['r20995799', 'Silver Jubilee Tower'], ['r21134208', 'Technology Tower'],
  ['w93175156', 'Periyar EVR Central Library'], ['r14938176', 'Dr. M.G.R. Block'], ['w1548342976', 'Anna Auditorium'],
  ['r20827200', 'Sir M. Visvesvaraya Block'], ['r21116787', "Men's Hostel R Block"], ['r21111598', "Men's Hostel Q Block"],
  ['r20994538', 'G.D. Naidu Block'],
];
export const HOLD = 13, BLEND = 3.5; // seconds circling each stop, of which the last BLEND glide to the next

// building records ({ id, h, rings }) -> stops { x, z, h, r, name }, in tour order, skipping ids not in the data
export function tourStops(buildings, heightAt = () => 0) {
  const byId = new Map(buildings.map(b => [b.id, b]));
  const out = [];
  for (const [id, name] of TOUR) {
    const b = byId.get(id); if (!b || !b.rings?.[0]?.length) continue;
    const r0 = b.rings[0]; let sx = 0, sz = 0, n = r0.length / 2;
    for (let i = 0; i < r0.length; i += 2) { sx += r0[i]; sz += r0[i + 1]; }
    const x = sx / n, z = sz / n;
    let r = 0; for (let i = 0; i < r0.length; i += 2) r = Math.max(r, Math.hypot(r0[i] - x, r0[i + 1] - z));
    out.push({ x, z, r, h: b.h || 12, g: heightAt(x, z), name });
  }
  return out;
}

const smooth = t => t * t * (3 - 2 * t);
function orbit(s, a) {
  const R = Math.max(70, s.r * 1.7 + s.h * 1.3), up = s.h * 1.05 + 28;
  return { pos: [s.x + Math.cos(a) * R, s.g + up, s.z + Math.sin(a) * R], at: [s.x, s.g + s.h * 0.45, s.z] };
}
// time t (s) -> { pos, at, name, i }: orbit stop i at a slow angular speed; in the last BLEND seconds blend toward
// the opening pose of stop i+1, so the camera glides between landmarks without cuts
export function tourPose(stops, t) {
  if (!stops.length) return null;
  if (!(t >= 0)) t = 0;                                  // NaN or negative clock: start of the tour
  const i = Math.floor(t / HOLD) % stops.length, u = t % HOLD, a0 = 0.9 + i * 2.1;
  const here = orbit(stops[i], a0 + u * 0.05);
  const k = smooth(Math.max(0, (u - (HOLD - BLEND)) / BLEND));
  if (k <= 0) return { ...here, name: stops[i].name, i };
  const j = (i + 1) % stops.length, there = orbit(stops[j], 0.9 + j * 2.1);
  const mix = (a, b) => a.map((v, n) => v + (b[n] - v) * k);
  // lift the glide so it passes over buildings between the two stops
  const pos = mix(here.pos, there.pos); pos[1] += Math.sin(Math.PI * k) * 60;
  return { pos, at: mix(here.at, there.at), name: k > 0.5 ? stops[j].name : stops[i].name, i };
}

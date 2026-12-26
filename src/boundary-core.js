// boundary-core.js: the pure part of the compound wall and gates (src/boundary.js draws them; tools/add_boundary.py
// bakes data.walls / data.gates). No three.js: tested in tests/boundary.test.mjs.
//
// A gate's frame: u = (cos yaw, -sin yaw) runs along the wall, n = (sin yaw, cos yaw) across it; side (+1/-1) says
// which way along n the campus is. Gates open when someone is within OPEN_R of the opening and close once nobody is
// within CLOSE_R (hysteresis, so a gate never shuts on someone standing in it).
import { normalize } from './places.js';

export const OPEN_R = 9, CLOSE_R = 13;

export const pts = flat => { const o = []; for (let i = 0; i + 1 < flat.length; i += 2) o.push([flat[i], flat[i + 1]]); return o; };
export function cumLen(p) { const c = [0]; for (let i = 1; i < p.length; i++) c.push(c[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); return c; }

// nearest point of polyline p to (x, z): { d, s (along), i (segment) }
export function project(p, cum, x, z) {
  let best = { d: Infinity, s: 0, i: 0 };
  for (let i = 0; i + 1 < p.length; i++) {
    const [ax, az] = p[i], [bx, bz] = p[i + 1], ex = bx - ax, ez = bz - az, L2 = ex * ex + ez * ez || 1e-9;
    const u = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2)), d = Math.hypot(x - ax - ex * u, z - az - ez * u);
    if (d < best.d) best = { d, s: cum[i] + u * Math.sqrt(L2), i };
  }
  return best;
}

export function pointAt(p, cum, s) {
  for (let i = 0; i + 1 < p.length; i++) if (s <= cum[i + 1] || i === p.length - 2) {
    const L = cum[i + 1] - cum[i] || 1e-9, u = Math.max(0, Math.min(1, (s - cum[i]) / L));
    return [p[i][0] + (p[i + 1][0] - p[i][0]) * u, p[i][1] + (p[i + 1][1] - p[i][1]) * u];
  }
  return p[p.length - 1];
}

// the part of polyline p between along-distances s0 and s1, corners kept
export function slice(p, cum, s0, s1) {
  const out = [pointAt(p, cum, s0)];
  for (let i = 1; i < p.length - 1; i++) if (cum[i] > s0 && cum[i] < s1) out.push(p[i]);
  out.push(pointAt(p, cum, s1));
  return out;
}

// Cut every wall at the gates on it (a gate within tol m of the wall line). Returns runs [{ wall, p: [[x, z]...] }]:
// the drawn and solid stretches of wall. Openings are w wide, centred on the gate.
export function cutWalls(walls, gates, tol = 1.5) {
  const runs = [];
  for (const w of walls) {
    const p = pts(w.p); if (p.length < 2) continue;
    const cum = cumLen(p), L = cum[cum.length - 1], cuts = [];
    for (const g of gates) { const q = project(p, cum, g.x, g.z); if (q.d < tol) cuts.push([q.s - g.w / 2, q.s + g.w / 2]); }
    cuts.sort((a, b) => a[0] - b[0]);
    let s = 0;
    for (const [a, b] of cuts) { if (a - s > 0.3) runs.push({ wall: w, p: slice(p, cum, s, a) }); s = Math.max(s, b); }
    if (L - s > 0.3) runs.push({ wall: w, p: slice(p, cum, s, L) });
  }
  return runs;
}

export function frame(g) {
  const ux = Math.cos(g.yaw), uz = -Math.sin(g.yaw), nx = Math.sin(g.yaw), nz = Math.cos(g.yaw), hw = g.w / 2;
  return { ux, uz, nx, nz, hw, side: g.side || 1, e0: [g.x - ux * hw, g.z - uz * hw], e1: [g.x + ux * hw, g.z + uz * hw] };
}

// what a gate is made of (photos: VIT side gates are steel leaves between plastered pillars; vehicle gates have a
// boom barrier and the bigger ones a guard booth). The Main Gate is drawn by src/landmarks/maingate.js.
export function gateStyle(g) {
  if (g.kind === 'main') return { leaves: 'none', boom: false, booth: false };
  if (g.kind === 'foot') return { leaves: g.w <= 2.4 ? 'swing1' : 'swing2', boom: false, booth: false };
  return { leaves: g.w >= 7 ? 'slide' : 'swing2', boom: true, booth: g.w >= 6 || !/^Gate near /.test(g.name || '') };
}

// distance from (x, z) to the gate's opening (a segment w long)
export function distToGate(g, x, z) {
  const f = frame(g), t = Math.max(-f.hw, Math.min(f.hw, (x - g.x) * f.ux + (z - g.z) * f.uz));
  return Math.hypot(x - g.x - f.ux * t, z - g.z - f.uz * t);
}

export const wantOpen = (prev, d, openR = OPEN_R, closeR = CLOSE_R) => d < openR ? true : d > closeR ? false : prev;
export const stepOpen = (x, want, dt, rate) => want ? Math.min(1, x + dt * rate) : Math.max(0, x - dt * rate);
// the closed leaf / lowered boom blocks only while the gate is (nearly) shut
export const blocks = open => open < 0.3;

// Gates as named map spots, for places.js-style lists (map labels and search). Skips a gate already labelled: a
// place with "gate" in its name within 40 m (OSM's "Gate 6", "3A Gate", "Main Gate UNI Entrance").
export function gateSpots(gates, labels) {
  const out = [];
  for (const g of gates) {
    const near = (p, r) => Math.hypot(p.x - g.x, p.z - g.z) < r;
    if (labels.some(p => /gate/i.test(p.name) && near(p, 40)) || out.some(p => p.base === g.name && near(p, 60))) continue;
    const n = out.filter(p => p.base === g.name).length, name = n ? `${g.name} ${n + 1}` : g.name;
    out.push({ id: `gate:${g.id}`, name, base: g.name, osmName: '', kind: g.kind === 'foot' ? 'foot gate' : 'gate', tier: /^Gate near /.test(name) ? 3 : 2,
      x: g.x, z: g.z, rings: null, size: Infinity, search: normalize(`${name} gate entrance`) });
  }
  return out;
}

// add them to a buildPlaces() result in place (labels stay sorted by tier)
export function addGateSpots(places, gates) {
  const add = gateSpots(gates || [], places.labels);
  places.list.push(...add); places.labels.push(...add); places.labels.sort((a, b) => a.tier - b.tier);
  return add.length;
}

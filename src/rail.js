// rail.js: the Chennai-Bengaluru main line that runs past the campus (OSM railway=rail, baked by
// tools/add_satellite_layers.py as paths with k "rail"), and the trains on it.
//
// Static, one mesh: ballast bed with sloped sides, two steel rails per track, the contact wire, and (instanced)
// concrete sleepers and overhead-line masts. The train: an electric locomotive and 16 blue coaches (InstancedMesh),
// moved along a through route (data.railRoutes: tracks stitched across the Katpadi Junction switches by the bake)
// every frame from a timetable that is a pure function of time (track.js), so it never drifts. Windows are painted exactly palette.glass, so they light up at night like the buildings. A train pushes
// the player out of its way; trains are announced by a horn and a rumble that fades with distance (sfx.js).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { solidMaterial, paint, palette } from './look.js';
import { makeTrack, carPose, schedule, GAUGE } from './track.js';
import { trainSound } from './sfx.js';

const BALLAST = '#6f675e', BALLAST_TOP = '#857c71', STEEL = '#5b5a57', STEEL_TOP = '#b4b2ab', SLEEPER = '#a29d94', MAST = '#8c8f8a', WIRE = '#3a3a3a';
const LOCO = { len: 20, w: 3.1, h: 4.1, body: '#c63c2f', band: '#f1e9d8', roof: '#6c6f72' };   // red and cream
const COACH = { len: 23.5, w: 3.2, h: 3.95, body: '#2c5590', band: '#e9e2cf', roof: '#7d8184' }; // ICF blue
const GAP = 1.1, COACHES = 16, SPEED = 24; // m between cars; 24 m/s = 86 km/h
export const TRAIN_LEN = LOCO.len + COACHES * (COACH.len + GAP) + GAP;

const flat = g => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); g.computeVertexNormals(); return g; };
const box = (w, h, d, x, y, z, hex) => paint(flat(new THREE.BoxGeometry(w, h, d).translate(x, y, z)), hex);

// a strip along the track: cross-section points (offset from centre, height above rail bed) -> quads between samples
function sweep(track, section, hex, topHex = null, [i0, i1] = [0, track.samples.length - 1], stride = 4) {
  const P = track.samples, pos = [], col = [], c = new THREE.Color(hex), ct = new THREE.Color(topHex || hex);
  for (let i = i0; i < i1; i += stride) { // every 4th 2 m sample: 8 m segments are smooth enough and 4x lighter
    const a = P[i], b = P[Math.min(i + stride, i1)], dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L;
    for (let k = 0; k < section.length - 1; k++) {
      const [o0, h0] = section[k], [o1, h1] = section[k + 1];
      const v = (p, o, h) => [p.x + nx * o, p.y + h, p.z + nz * o];
      const q = [v(a, o0, h0), v(b, o0, h0), v(b, o1, h1), v(a, o1, h1)];
      pos.push(...q[0], ...q[2], ...q[1], ...q[0], ...q[3], ...q[2]); // counter-clockwise seen from outside
      const cc = Math.abs(h0 - h1) < 1e-3 && h0 > 0 ? ct : c;
      for (let j = 0; j < 6; j++) col.push(cc.r, cc.g, cc.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function railCar(T, loco) {
  const L = T.len, W = T.w, H = T.h, parts = [], floor = 1.15, glass = palette.glass;
  parts.push(box(W, H - floor - 0.35, L, 0, floor + (H - floor - 0.35) / 2, 0, T.body));             // body
  parts.push(box(W - 0.3, 0.35, L - 0.2, 0, H - 0.17, 0, T.roof));                                   // roof
  parts.push(box(W + 0.02, 0.22, L - 0.4, 0, floor + 0.55, 0, T.band));                              // lower band
  parts.push(box(W - 0.4, 0.35, L - 1, 0, floor - 0.2, 0, '#2a2a2c'));                               // underframe
  for (const z of [-L * 0.36, L * 0.36]) {                                                           // bogies + wheels
    parts.push(box(W - 0.5, 0.45, 3.2, 0, 0.75, z, '#242426'));
    for (const dz of [-1.1, 1.1]) for (const x of [-GAUGE / 2, GAUGE / 2])
      parts.push(paint(flat(new THREE.CylinderGeometry(0.46, 0.46, 0.14, 10).rotateZ(Math.PI / 2).translate(x, 0.46, z + dz)), '#333335'));
  }
  if (loco) {
    for (const s of [-1, 1]) { // cab ends: windscreens and headlight, a pantograph on the roof
      parts.push(box(W - 0.6, 0.9, 0.06, 0, H - 1.25, s * (L / 2 + 0.01), glass));
      parts.push(box(0.5, 0.25, 0.08, 0, H - 0.55, s * (L / 2 + 0.03), '#fff3c8'));
    }
    parts.push(box(1.6, 0.12, 0.12, 0, H + 0.9, -L * 0.25, '#2c2c2c'), box(0.12, 0.9, 0.12, 0, H + 0.45, -L * 0.25, '#2c2c2c'));
    for (const side of [-1, 1]) for (let z = -L / 2 + 3; z < L / 2 - 3; z += 1.6) parts.push(box(0.05, 0.5, 1.0, side * (W / 2 + 0.01), H - 1.6, z, '#8c2a22')); // louvres
  } else {
    for (const side of [-1, 1]) {
      for (let z = -L / 2 + 2.4; z < L / 2 - 2.2; z += 1.75) parts.push(box(0.05, 0.85, 1.15, side * (W / 2 + 0.01), floor + 1.45, z, glass)); // windows
      for (const z of [-L / 2 + 1.1, L / 2 - 1.1]) parts.push(box(0.05, 1.9, 0.75, side * (W / 2 + 0.01), floor + 1.0, z, '#1f3c66'));   // doors
    }
  }
  return mergeGeometries(parts);
}

export function buildRail({ data, heightAt, preset }) {
  const group = new THREE.Group(), stats = { tracks: 0, length: 0, drawCalls: 0, triangles: 0, trains: 0 };
  group.name = 'rail';
  const lines = data.paths.filter(p => p.k === 'rail');
  if (!lines.length) return { group, stats, update() {}, collide() {} };
  const tracks = lines.map(p => makeTrack(p.p, heightAt));
  stats.tracks = tracks.length; stats.length = Math.round(tracks.reduce((a, t) => a + t.len, 0));
  const mat = solidMaterial();

  // ---- static: ballast, rails, contact wire (one mesh); sleepers and masts (instanced)
  // only the stretch inside the world (plus a margin into the fog) gets track; trains still run on beyond it
  const T = data.terrain, M = 150, inWorld = p => p.x > T.x0 - M && p.x < T.x0 + T.dx * (T.nx - 1) + M && p.z > T.z0 - M && p.z < T.z0 + T.dz * (T.nz - 1) + M;
  const span = t => { const i = t.samples.map(inWorld); const a = i.indexOf(true), b = i.lastIndexOf(true); return a < 0 ? [0, 0] : [a, b]; };
  const g = GAUGE / 2, rail = 0.035;
  const parts = [];
  for (const t of tracks) {
    const sp = span(t);
    parts.push(sweep(t, [[-2.9, -2.2], [-1.7, 0.3], [1.7, 0.3], [2.9, -2.2]], BALLAST, BALLAST_TOP, sp)); // bed with sloped sides
    for (const o of [-g, g]) parts.push(sweep(t, [[o - rail, 0.42], [o - rail, 0.58], [o + rail, 0.58], [o + rail, 0.42]], STEEL, STEEL_TOP, sp));
    parts.push(sweep(t, [[0.03, 5.6], [-0.03, 5.6]], WIRE, null, sp));                           // contact wire: a flat strip facing down
  }
  const fixed = new THREE.Mesh(mergeGeometries(parts), mat);
  group.add(fixed);

  // sleepers: only within SLEEPER_R of the camera (beyond that the ballast reads the same), refilled as it moves
  const every = preset === 'low' ? 1.3 : 0.9, SLEEPER_R = 220, sx = [], sz = [], sy = [], syaw = [];
  for (const t of tracks) { const [a, b] = span(t); for (let s = a * 2; s < b * 2; s += every) { const p = t.at(s); sx.push(p.x); sy.push(p.y); sz.push(p.z); syaw.push(Math.atan2(-p.dx, -p.dz)); } } // samples are 2 m apart
  const CAP = 7000, sl = new THREE.InstancedMesh(box(2.75, 0.16, 0.26, 0, 0.34, 0, SLEEPER), mat, CAP);
  sl.instanceMatrix.setUsage(THREE.DynamicDrawUsage); sl.count = 0; sl.frustumCulled = false;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3();
  let slAt = [Infinity, Infinity];
  function fillSleepers(cx, cz) {
    if (Math.hypot(cx - slAt[0], cz - slAt[1]) < 40) return;
    slAt = [cx, cz]; let n = 0;
    for (let i = 0; i < sx.length && n < CAP; i++) {
      if (Math.abs(sx[i] - cx) > SLEEPER_R || Math.abs(sz[i] - cz) > SLEEPER_R) continue;
      sl.setMatrixAt(n++, m4.compose(v.set(sx[i], sy[i], sz[i]), q.setFromEuler(e.set(0, syaw[i], 0)), one));
    }
    sl.count = n; sl.instanceMatrix.needsUpdate = true;
  }
  group.add(sl);

  // ---- the train
  const loco = new THREE.Mesh(railCar(LOCO, true), mat);
  const coaches = new THREE.InstancedMesh(railCar(COACH, false), mat, COACHES);
  loco.frustumCulled = coaches.frustumCulled = false;
  loco.rotation.order = 'YXZ';
  group.add(loco, coaches);
  // trains run on through routes (stitched across junctions by the bake), else on the single tracks
  const routes = (data.railRoutes || []).length ? data.railRoutes.map(r => makeTrack(r, heightAt)) : tracks;
  const lens = routes.map(t => t.len);

  // masts every 60 m beside the through routes (the electrified main lines), a cantilever reaching over the track;
  // on the side away from the nearest parallel route, so a double track shares one row
  const mastGeo = mergeGeometries([box(0.3, 8, 0.3, 0, 4, 0, MAST), box(6.5, 0.18, 0.18, 2.9, 7.2, 0, MAST), box(0.1, 1.5, 0.1, 2.2, 6.5, 0, MAST), box(0.1, 1.5, 0.1, 5.8, 6.5, 0, MAST)]);
  const masts = [];
  routes.forEach((t, k) => {
    const [a, b] = span(t), mid = t.at((a + b)); // samples are 2 m apart: the middle of the in-world stretch
    let side = 1, best = 30;
    routes.forEach((o, j) => { if (j === k) return; for (let s = 0; s < o.len; s += 10) { const p = o.at(s), d = Math.hypot(p.x - mid.x, p.z - mid.z); if (d < best) { best = d; side = ((p.x - mid.x) * -mid.dz + (p.z - mid.z) * mid.dx) > 0 ? -1 : 1; } } });
    if (best < 8 && k > routes.findIndex((o, j) => j !== k && Math.hypot(o.at(0).x - t.at(0).x, o.at(0).z - t.at(0).z) < 30)) return; // its twin carries the masts
    for (let s = a * 2 + 10; s < b * 2; s += 60) masts.push({ p: t.at(s), side });
  });
  const ma = new THREE.InstancedMesh(mastGeo, mat, Math.max(1, masts.length));
  ma.count = masts.length;
  masts.forEach(({ p, side }, i) => {
    const nx = -p.dz * side, nz = p.dx * side; // mast stands 3.4 m out from the track centre, arm reaching back over it
    ma.setMatrixAt(i, m4.compose(v.set(p.x + nx * 3.4, heightAt(p.x + nx * 3.4, p.z + nz * 3.4) - 0.2, p.z + nz * 3.4), q.setFromEuler(e.set(0, Math.atan2(nz, -nx), 0)), one));
  });
  group.add(ma);
  const gap = k => (k === 0 ? 6 : 25 + ((k * 7919) % 41)); // the first train comes soon after you arrive
  const sound = trainSound();
  let time = 0, cars = [], heard = -1;

  function place(obj, pose, i = -1) {
    if (i < 0) { obj.position.set(pose.x, pose.y, pose.z); obj.rotation.set(pose.pitch, pose.yaw, 0); obj.visible = true; return; }
    obj.setMatrixAt(i, m4.compose(v.set(pose.x, pose.y, pose.z), q.setFromEuler(e.set(pose.pitch, pose.yaw, 0, 'YXZ')), one));
  }
  function update(camera, dt) {
    time += dt;
    fillSleepers(camera.position.x, camera.position.z);
    const run = schedule(time, lens, { trainLen: TRAIN_LEN, speed: SPEED, gap });
    cars = [];
    if (!run) { loco.visible = false; coaches.visible = false; sound.update(Infinity, 0); return; }
    const t = routes[run.track], d = run.dir;
    let s = run.head - d * LOCO.len / 2;
    const lp = carPose(t, s, LOCO.len, d); place(loco, lp); cars.push({ ...lp, half: LOCO.len / 2 });
    s -= d * (LOCO.len / 2 + GAP + COACH.len / 2);
    for (let i = 0; i < COACHES; i++, s -= d * (COACH.len + GAP)) { const p = carPose(t, s, COACH.len, d); place(coaches, p, i); cars.push({ ...p, half: COACH.len / 2 }); }
    coaches.instanceMatrix.needsUpdate = true; coaches.visible = true;
    // sound: the nearest car; the horn once per train when it is within 450 m
    let near = Infinity;
    for (const c of cars) near = Math.min(near, Math.hypot(c.x - camera.position.x, c.z - camera.position.z));
    if (near < 450 && heard !== run.k) { heard = run.k; sound.horn(); }
    sound.update(near, SPEED);
  }
  // keep the player out of the cars: push sideways out of the nearest car's box
  function collide(pos, r = 0.4) {
    for (const c of cars) {
      if (pos.y > c.y + COACH.h + 0.5) continue;
      const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw), dx = pos.x - c.x, dz = pos.z - c.z;
      const along = dx * fx + dz * fz, across = dx * -fz + dz * fx, hw = COACH.w / 2 + r;
      if (Math.abs(along) > c.half + r || Math.abs(across) > hw) continue;
      const out = (across < 0 ? -hw : hw) - across;
      pos.x += -fz * out; pos.z += fx * out;
    }
  }

  const tri = g => (g.index ? g.index.count : g.attributes.position.count) / 3;
  stats.trains = 1; stats.drawCalls = 5;
  stats.triangles = Math.round(tri(fixed.geometry) + tri(sl.geometry) * 700 + tri(mastGeo) * masts.length + tri(loco.geometry) + tri(coaches.geometry) * COACHES);
  return { group, stats, update, collide, tracks, seek: t => { time = t; } }; // seek: debug, jump the timetable
}

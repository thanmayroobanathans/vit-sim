// balls.js: things to kick. Footballs on the grounds (SJT Ground, Kalpana Chawla Ground, the Outdoor Stadium's
// pitch inside the running track), basketballs on the courts, a chevron of traffic cones at the Main Gate island.
// The physics is physics.js (pure); this file places the bodies, feeds it the player and the solids, and draws one
// InstancedMesh per kind (3 draw calls, ~180 triangles a ball), holding only the bodies within DRAW m of the camera.
//   buildBalls(ctx) -> { group, update(camera, dt), attach(player), world, stats }   (ctx: main.js extras context)
// State is local to each player (not synced over the network).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { solidMaterial } from './look.js';
import { inside } from './geom.js';
import { createWorld, ringPush } from './physics.js';

const DRAW = 260;
// [kind, where (a data.places name or a data.areas name), offsets from it (m)]
const SPOTS = [
  ['football', 'SJT Ground', [[0, 0], [7, 4], [-6, -3]]],
  ['football', 'Kalpana Chawla Ground', [[0, 0], [5, -4]]],
  ['football', 'Running Track', [[0, 0], [8, 2], [-7, 3]]],
  ['basketball', 'TT Basketball Court', [[1.5, 0.5]]],
  ['basketball', 'MH Basketball Court', [[1.5, 0.5]]],
  ['basketball', 'Anna Audi Basketball Court 1', [[1.5, 0.5]]],
  // in front of the monolith island's nose, south of the boom barriers (maingate.js: island z 398.4, booms z 391.9)
  ['cone', null, [[617.6, 396.6], [618.8, 395.6], [620.0, 395.1], [621.2, 395.6], [622.4, 396.6]]],
];

const ICO = (() => { const t = (1 + Math.sqrt(5)) / 2; return [[-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1]].map(v => { const l = Math.hypot(...v); return v.map(c => c / l); }); })();
// per-triangle colours: pick(nx, ny, nz) -> hex for the triangle whose centroid direction is n
function sphere(r, pick) {
  const g = new THREE.IcosahedronGeometry(r, 2), P = g.attributes.position, col = new Float32Array(P.count * 3), c = new THREE.Color();
  for (let i = 0; i < P.count; i += 3) {
    let x = 0, y = 0, z = 0; for (let k = 0; k < 3; k++) { x += P.getX(i + k); y += P.getY(i + k); z += P.getZ(i + k); }
    const l = Math.hypot(x, y, z) || 1; c.set(pick(x / l, y / l, z / l));
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv');
  return g;
}
const football = () => sphere(0.11, (x, y, z) => ICO.some(v => v[0] * x + v[1] * y + v[2] * z > 0.956) ? '#1d1f22' : '#f3f1ea'); // 12 black pentagons
const basketball = () => sphere(0.12, (x, y, z) => Math.abs(x) < 0.07 || Math.abs(z) < 0.07 || Math.abs(Math.abs(x) - Math.abs(z)) < 0.05 && Math.abs(y) < 0.75 ? '#2a1d16' : '#d4682a');
function cone() { // a 50 cm road cone: square black base, orange body, a white reflective band
  const part = (g, hex) => { g = g.index ? g.toNonIndexed() : g; g.deleteAttribute('uv'); const c = new THREE.Color(hex), a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) a.set([c.r, c.g, c.b], i); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g; };
  const rAt = y => 0.15 + (0.025 - 0.15) * (y - 0.03) / 0.47;
  return mergeGeometries([
    part(new THREE.BoxGeometry(0.36, 0.03, 0.36).translate(0, 0.015, 0), '#26282a'),
    part(new THREE.CylinderGeometry(0.025, 0.15, 0.47, 10, 1, true).translate(0, 0.265, 0), '#e8571c'),
    part(new THREE.CylinderGeometry(rAt(0.36) + 0.004, rAt(0.26) + 0.004, 0.1, 10, 1, true).translate(0, 0.31, 0), '#f2f0ea'),
  ]);
}

export function buildBalls({ data, heightAt, buildings, colliders }) {
  const group = new THREE.Group(); group.name = 'balls';
  const pushOut = (x, y, z, r) => {
    for (const b of buildings.grid.at(x, z)) {
      if (b.open || y > b.top || y < b.base - 2) continue;
      const o = ringPush(b.rings, x, z, r, inside); if (o) return o;
    }
    return null;
  };
  const world = createWorld({ heightAt, colliders, pushOut });
  const where = name => {
    const p = (data.places || []).find(q => q.name === name); if (p) return [p.x, p.z];
    const a = (data.areas || []).find(q => q.name === name); if (!a) return null;
    const r = a.rings[0]; let x = 0, z = 0; for (let i = 0; i < r.length; i += 2) { x += r[i]; z += r[i + 1]; }
    return [x / (r.length / 2), z / (r.length / 2)];
  };
  const blocked = (x, z) => buildings.grid.at(x, z).some(b => !b.open && inside(b.rings, x, z)) || (colliders && colliders.near(x, z, 0.5).length > 0 && colliders.push({ x, y: heightAt(x, z), z }, 0.3, 0.3) > 0);
  for (const [kind, name, offs] of SPOTS) {
    const c = name ? where(name) : [0, 0];
    if (!c) continue;
    for (const [dx, dz] of offs) { const x = c[0] + dx, z = c[1] + dz; if (Number.isFinite(heightAt(x, z)) && !blocked(x, z)) world.add(kind, x, z); }
  }

  const material = solidMaterial(), geos = { football: football(), basketball: basketball(), cone: cone() };
  const meshes = {}, quats = world.bodies.map(() => new THREE.Quaternion());
  for (const k of Object.keys(geos)) {
    const n = world.bodies.filter(b => b.kind === k).length; if (!n) continue;
    const m = new THREE.InstancedMesh(geos[k], material, n); m.name = `balls:${k}`; m.count = 0; m.frustumCulled = false; m.castShadow = true;
    meshes[k] = m; group.add(m);
  }
  const stats = world.stats;
  Object.assign(stats, { drawCalls: 0, triangles: 0, shown: 0 });
  Object.defineProperty(stats, 'find', { enumerable: false, value: (kind = 'football', x = 0, z = 0) => world.bodies.filter(b => b.kind === kind).map(b => ({ x: +b.x.toFixed(2), y: +b.y.toFixed(2), z: +b.z.toFixed(2), v: +Math.hypot(b.vx, b.vy, b.vz).toFixed(2), awake: b.awake, fallen: b.fallen, d: Math.round(Math.hypot(b.x - x, b.z - z)) })).sort((a, b) => a.d - b.d) });

  Object.defineProperty(stats, 'tick', { enumerable: false, value: (camera, dt) => update(camera, dt) }); // bots: step without drawing
  let player = null, lx = 0, lz = 0, ly = 0;
  const P = { x: 0, y: 0, z: 0, vx: 0, vz: 0, r: 0.3, h: 1.7, mode: 'walk' };
  const m4 = new THREE.Matrix4(), m5 = new THREE.Matrix4(), q = new THREE.Quaternion(), dq = new THREE.Quaternion(), ax = new THREE.Vector3(), v3 = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const lying = new THREE.Matrix4().makeRotationX(Math.PI / 2).multiply(new THREE.Matrix4().makeTranslation(0, -0.25, 0));

  function update(camera, dt = 1 / 60) {
    dt = Math.min(Math.max(dt, 0), 0.05);
    if (player && dt > 0) { // the player as a kinematic body, its velocity from how far it really moved
      const p = player.pos, st = player.state;
      P.vx = (p.x - lx) / dt; P.vz = (p.z - lz) / dt;
      if (Math.hypot(P.vx, P.vz) > 30 || Math.abs(p.y - ly) > 5) P.vx = P.vz = 0; // a teleport, not a kick
      P.x = p.x; P.y = p.y; P.z = p.z; P.r = st.bike ? 0.45 : 0.3; P.h = st.bike ? 1.9 : 1.7;
      P.mode = st.bike ? 'bike' : Math.hypot(P.vx, P.vz) > 4 ? 'run' : 'walk';
      world.touch(P);
      lx = p.x; lz = p.z; ly = p.y;
    }
    world.step(dt);
    for (const b of world.bodies) if (!(b.y > -500) || Math.hypot(b.x - b.home[0], b.z - b.home[1]) > 500) world.reset(b); // lost: back home
    // draw the ones near the camera
    for (const m of Object.values(meshes)) m.count = 0;
    const c = camera.position;
    world.bodies.forEach((b, i) => {
      const m = meshes[b.kind];
      if (!m || Math.abs(b.x - c.x) > DRAW || Math.abs(b.z - c.z) > DRAW) return;
      if (b.kind === 'cone') {
        if (b.fallen) m4.makeTranslation(b.x, b.y - 0.03, b.z).multiply(m5.makeRotationY(b.yaw)).multiply(lying);
        else m4.makeTranslation(b.x, b.y, b.z);
      } else {
        if (b.roll) { dq.setFromAxisAngle(ax.set(b.ax, 0, b.az), b.roll); quats[i].premultiply(dq); b.roll = 0; }
        m4.compose(v3.set(b.x, b.y, b.z), quats[i], one);
      }
      m.setMatrixAt(m.count++, m4);
    });
    let calls = 0, tris = 0;
    for (const m of Object.values(meshes)) { m.visible = m.count > 0; if (m.count) { m.instanceMatrix.needsUpdate = true; calls++; tris += m.count * m.geometry.attributes.position.count / 3; } }
    stats.drawCalls = calls; stats.triangles = tris; stats.shown = world.bodies.length && Object.values(meshes).reduce((s, m) => s + m.count, 0);
  }
  void q;
  return { group, update, world, stats, attach(p) { player = p; lx = p.pos.x; lz = p.pos.z; ly = p.pos.y; } };
}

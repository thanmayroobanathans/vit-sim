// boundary.js: VIT's compound wall and every campus gate, where they really are (data.walls / data.gates, baked by
// tools/add_boundary.py from OpenStreetMap: mapped walls, the campus outline (walled; unmapped stretches inferred) and
// a gate wherever OSM maps one or a road goes through the wall). Owned by the boundary agent.
//
//   buildBoundary(ctx) -> { group, update(camera, dt, hour), follow(pos), gates, stats }   (an extras module)
//   follow(pos): the body that opens gates (main.js passes player.pos); life.js buses, cars, autos and riders open
//   them too (read from its instanced meshes, life:bus ... life:rider, which life.js names).
//
// Look (INFERRED: no photo of VIT's wall was found; typical Tamil Nadu campus walls and the Main Gate photos in
// src/landmarks/maingate.js): ~2.4 m plastered brick, cream, a darker splash band at the foot, square piers every
// 3 m standing a little proud with caps, a grey coping; the Main Gate frontage is a low wall with a steel railing.
// Gates: plastered piers with caps, steel leaves (sliding on wide vehicle gates, swing pairs on narrow ones, one
// leaf on foot gates) in the Main Gate's leaf colour, red-white boom barriers on vehicle gates, a guard booth on
// the bigger ones. The Main Gate itself is the landmark (maingate.js); the wall stops at its end posts.
//
// Draw calls: one far strip for every wall (a plain slab, always drawn), plus detail cells (CELL m squares, built the
// first time the camera comes near, drawn within RANGE m) and, at gates near the camera, their moving leaves/booms.
// Collisions (ctx.colliders): every wall run as thick segments, gate piers, booths and boom posts as boxes; each
// closed leaf and lowered boom is a box registered once and switched off while open by moving its y0 out of reach
// (colliders.js only tests bodies whose height span overlaps [y0, y1]), so nothing is re-added.
import { solidMaterial } from './look.js';
import { cutWalls, frame, gateStyle, distToGate, wantOpen, stepOpen, blocks, OPEN_R } from './boundary-core.js';

const COL = {
  plaster: '#e4d8bf', splash: '#a99c84', pier: '#d9cbae', coping: '#a39a8a', cap: '#b4aa98',
  leaf: '#b0582c', leafDark: '#6e3424', post: '#e0b42c', boomR: '#c8322b', boomW: '#f1efe9', rail: '#3d4043',
  booth: '#ece6d6', boothBand: '#9c4a34', glass: '#39464d', roof: '#5a5d60', door: '#5b4a3a',
};
const CELL = 160, PANEL = 3.0, T = 0.23, PIER = 0.42, SPLASH = 0.35, SLIDE = 0.55; // SLIDE: leaf runs this far inside the line, clear of the piers
const RANGE = { low: 170, high: 420, ultra: 560 }; // detail cells (m beyond the cell's half size)
const GATE_RANGE = { low: 130, high: 260, ultra: 320 }; // moving leaves and booms drawn within this of a gate
const VEHICLES = ['life:bus', 'life:shuttle', 'life:auto', 'life:car', 'life:rider'];

// ---- a tiny triangle soup writer (position, normal, colour), merged into one BufferGeometry per cell -------------------
function soup(THREE) {
  const P = [], N = [], C = [], col = new THREE.Color();
  let tint = 1;
  function quad(a, b, c, d, n, hex) {
    // wind so the face looks along n
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cx = e1[1] * e2[2] - e1[2] * e2[1], cy = e1[2] * e2[0] - e1[0] * e2[2], cz = e1[0] * e2[1] - e1[1] * e2[0];
    const v = cx * n[0] + cy * n[1] + cz * n[2] >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
    col.set(hex).multiplyScalar(tint);
    for (const p of v) { P.push(p[0], p[1], p[2]); N.push(n[0], n[1], n[2]); C.push(col.r, col.g, col.b); }
  }
  // an oriented box: centre (x, z), along (ux, uz), half sizes hx (along) and hz (across), y0..y1; top face unless noTop
  function box(x, z, ux, uz, hx, hz, y0, y1, hex, top = hex, noTop = false) {
    const nx = -uz, nz = ux, k = (a, b, y) => [x + ux * a + nx * b, y, z + uz * a + nz * b];
    const fl = [k(-hx, -hz, 0), k(hx, -hz, 0), k(hx, hz, 0), k(-hx, hz, 0)];
    const at = (i, y) => [fl[i][0], y, fl[i][2]];
    quad(at(0, y0), at(1, y0), at(1, y1), at(0, y1), [-nx, 0, -nz], hex);
    quad(at(2, y0), at(3, y0), at(3, y1), at(2, y1), [nx, 0, nz], hex);
    quad(at(1, y0), at(2, y0), at(2, y1), at(1, y1), [ux, 0, uz], hex);
    quad(at(3, y0), at(0, y0), at(0, y1), at(3, y1), [-ux, 0, -uz], hex);
    if (!noTop) quad(at(0, y1), at(1, y1), at(2, y1), at(3, y1), [0, 1, 0], top);
  }
  function geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.computeBoundingSphere();
    return g;
  }
  return { quad, box, geometry, setTint: t => { tint = t; }, get tris() { return P.length / 9; } };
}

const hash = (a, b) => { const s = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return s - Math.floor(s); };

export function buildBoundary({ THREE, data, heightAt, preset, colliders }) {
  const group = new THREE.Group(); group.name = 'boundary';
  const walls = data.walls || [], gates = (data.gates || []).map(g => ({ ...g }));
  const stats = { walls: walls.length, metres: 0, gates: gates.length, runs: 0, cells: 0, cellsBuilt: 0, cellsShown: 0,
    gatesNear: 0, open: 0, drawCalls: 0, triangles: 0, farTriangles: 0, colliders: 0 };
  if (!walls.length) return { group, update() {}, follow() {}, gates, stats };
  const material = solidMaterial(), range = RANGE[preset] || RANGE.low, gateRange = GATE_RANGE[preset] || GATE_RANGE.low;
  const runs = cutWalls(walls, gates);
  stats.runs = runs.length;
  const shapes0 = colliders ? colliders.count : 0;

  // ---- bin the wall into panels (and gates) per cell; the far strip and the colliders in one pass
  const cells = new Map(), cellOf = (x, z) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;
  const bin = (x, z) => { const k = cellOf(x, z); let c = cells.get(k); if (!c) cells.set(k, c = { k, x: (Math.floor(x / CELL) + 0.5) * CELL, z: (Math.floor(z / CELL) + 0.5) * CELL, panels: [], gates: [], mesh: null, extra: null }); return c; };
  const far = soup(THREE);
  for (const run of runs) {
    const w = run.wall, h = w.h || 2.4, rail = w.id.startsWith('main') ? 1 : 0, p = run.p;
    for (let i = 0; i + 1 < p.length; i++) {
      const [ax, az] = p[i], [bx, bz] = p[i + 1], L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
      stats.metres += L;
      const ux = (bx - ax) / L, uz = (bz - az) / L;
      // detail panels
      const n = Math.max(1, Math.round(L / PANEL));
      for (let j = 0; j < n; j++) {
        const s0 = L * j / n, s1 = L * (j + 1) / n, x0 = ax + ux * s0, z0 = az + uz * s0, x1 = ax + ux * s1, z1 = az + uz * s1;
        bin((x0 + x1) / 2, (z0 + z1) / 2).panels.push({ x0, z0, x1, z1, ux, uz, h, k: w.k, rail, last: j === n - 1 && i === p.length - 2 });
      }
      // far strip: a plain slab a little thinner and lower than the detail wall (hidden inside it up close), in
      // pieces of <= 25 m so it follows the ground
      const m = Math.max(1, Math.ceil(L / 25));
      for (let j = 0; j < m; j++) {
        const s0 = L * j / m, s1 = L * (j + 1) / m, x0 = ax + ux * s0, z0 = az + uz * s0, x1 = ax + ux * s1, z1 = az + uz * s1;
        const g0 = heightAt(x0, z0), g1 = heightAt(x1, z1), nx = -uz, nz = ux, ht = T / 2 - 0.025, top = (rail ? 1.0 : h) - 0.06;
        for (const sd of [-1, 1]) {
          const a = [x0 + nx * ht * sd, g0 - 0.4, z0 + nz * ht * sd], b = [x1 + nx * ht * sd, g1 - 0.4, z1 + nz * ht * sd];
          far.quad(a, b, [b[0], g1 + top, b[2]], [a[0], g0 + top, a[2]], [nx * sd, 0, nz * sd], COL.plaster);
        }
        far.quad([x0 - nx * ht, g0 + top, z0 - nz * ht], [x1 - nx * ht, g1 + top, z1 - nz * ht], [x1 + nx * ht, g1 + top, z1 + nz * ht], [x0 + nx * ht, g0 + top, z0 + nz * ht], [0, 1, 0], COL.coping);
        if (colliders) {
          const ys = Math.min(g0, g1) - 1, ye = Math.max(g0, g1) + h;
          colliders.wall({ ax: x0, az: z0, bx: x1, bz: z1, t: T + 0.04, y0: ys, y1: ye, tag: 'wall' });
        }
      }
    }
  }
  const farMesh = new THREE.Mesh(far.geometry(), material); farMesh.name = 'boundary:far'; group.add(farMesh);
  stats.farTriangles = far.tris; stats.metres = Math.round(stats.metres);

  // ---- gates: static parts go into their cell's mesh; leaves and booms are small meshes per gate
  const live = [];
  for (const g of gates) {
    if (g.kind === 'main') continue;
    const f = frame(g), st = gateStyle(g), gy = heightAt(g.x, g.z), c = bin(g.x, g.z);
    const big = g.kind === 'vehicle', pw = big ? 0.75 : 0.5, ph = (big ? 3.1 : 2.7);
    const piers = [[f.e0[0] - f.ux * pw / 2, f.e0[1] - f.uz * pw / 2], [f.e1[0] + f.ux * pw / 2, f.e1[1] + f.uz * pw / 2]];
    const inX = f.nx * f.side, inZ = f.nz * f.side; // towards the campus
    const s = { g, f, st, gy, piers, pw, ph, inX, inZ, open: 0, want: false, obj: null, leaves: [], boom: null, shapes: [] };
    c.gates.push(s); live.push(s);
    if (colliders) {
      for (const [x, z] of piers) colliders.box({ x, z, hx: pw / 2 + 0.02, hz: pw / 2 + 0.02, yaw: -g.yaw, y0: gy - 1, y1: gy + ph, tag: 'gate pier' });
      // the closed leaves (on the gate line, or just inside it for a sliding leaf) and the lowered boom
      const off = st.leaves === 'slide' ? SLIDE : 0;
      s.shapes.push(colliders.box({ x: g.x + inX * off, z: g.z + inZ * off, hx: f.hw, hz: 0.1, yaw: -g.yaw, y0: gy - 1, y1: gy + 2.2, tag: 'gate leaf' }));
      if (st.boom) {
        const bx = g.x + inX * 2.0, bz = g.z + inZ * 2.0;
        s.shapes.push(colliders.box({ x: bx, z: bz, hx: f.hw, hz: 0.08, yaw: -g.yaw, y0: gy + 0.75, y1: gy + 1.15, tag: 'boom' }));
        colliders.box({ x: piers[0][0] + inX * 2.0, z: piers[0][1] + inZ * 2.0, hx: 0.2, hz: 0.2, yaw: -g.yaw, y0: gy - 1, y1: gy + 1.1, tag: 'boom post' });
      }
      if (st.booth) { const [bx, bz] = boothAt(s); colliders.box({ x: bx, z: bz, hx: 1.15, hz: 1.15, yaw: -g.yaw, y0: gy - 1, y1: gy + 2.9, tag: 'booth' }); }
    }
  }
  stats.colliders = colliders ? colliders.count - shapes0 : 0;
  stats.cells = cells.size;

  function boothAt(s) { // beside the opening on the campus side, past the far pier
    const { f, inX, inZ, piers, pw } = s, [px, pz] = piers[1];
    return [px + f.ux * (pw / 2 + 1.6) + inX * 2.4, pz + f.uz * (pw / 2 + 1.6) + inZ * 2.4];
  }

  // ---- detail mesh of one cell
  function buildCell(c) {
    const S = soup(THREE);
    for (const q of c.panels) {
      const { x0, z0, x1, z1, ux, uz, h, rail } = q, nx = -uz, nz = ux, g0 = heightAt(x0, z0), g1 = heightAt(x1, z1);
      const top = rail ? 1.0 : h, ht = T / 2, low = q.k === 'fence' ? 0.5 : top;
      S.setTint(0.95 + hash(x0, z0) * 0.08); // panels weather differently
      for (const sd of [-1, 1]) {
        const o = [nx * ht * sd, nz * ht * sd], A = (x, z, y) => [x + o[0], y, z + o[1]];
        const n = [nx * sd, 0, nz * sd];
        S.quad(A(x0, z0, g0 - 0.4), A(x1, z1, g1 - 0.4), A(x1, z1, g1 + SPLASH), A(x0, z0, g0 + SPLASH), n, COL.splash);
        S.quad(A(x0, z0, g0 + SPLASH), A(x1, z1, g1 + SPLASH), A(x1, z1, g1 + low), A(x0, z0, g0 + low), n, COL.plaster);
      }
      S.setTint(1);
      // coping: a slab a little wider than the wall
      const cw = ht + 0.05, C = (x, z, sd, y) => [x + nx * cw * sd, y, z + nz * cw * sd];
      S.quad(C(x0, z0, -1, g0 + low + 0.08), C(x1, z1, -1, g1 + low + 0.08), C(x1, z1, 1, g1 + low + 0.08), C(x0, z0, 1, g0 + low + 0.08), [0, 1, 0], COL.coping);
      for (const sd of [-1, 1]) S.quad(C(x0, z0, sd, g0 + low), C(x1, z1, sd, g1 + low), C(x1, z1, sd, g1 + low + 0.08), C(x0, z0, sd, g0 + low + 0.08), [nx * sd, 0, nz * sd], COL.coping);
      // piers at the panel start (and the run's end)
      const pier = (x, z) => {
        const g = heightAt(x, z), y1 = g + low + 0.2;
        S.box(x, z, ux, uz, PIER / 2, PIER / 2, g - 0.3, y1, COL.pier, COL.pier, true);
        S.box(x, z, ux, uz, PIER / 2 + 0.05, PIER / 2 + 0.05, y1, y1 + 0.09, COL.cap);
      };
      pier(x0, z0); if (q.last) pier(x1, z1);
      // railing on the low frontage wall (and fences): posts every panel, rails, bars every 0.16 m
      if (rail || q.k === 'fence') {
        const L = Math.hypot(x1 - x0, z1 - z0), y0 = (g0 + g1) / 2 + low + 0.08, y1 = (g0 + g1) / 2 + (rail ? h : 1.8);
        for (const y of [y0 + 0.08, y1 - 0.05]) S.box((x0 + x1) / 2, (z0 + z1) / 2, ux, uz, L / 2, 0.025, y - 0.025, y + 0.025, COL.rail);
        for (let t = 0.16; t < L - 0.08; t += 0.16) S.box(x0 + ux * t, z0 + uz * t, ux, uz, 0.012, 0.012, y0, y1, COL.rail, COL.rail, true);
      }
    }
    for (const s of c.gates) buildGateStatic(S, s);
    const mesh = new THREE.Mesh(S.geometry(), material); mesh.name = `boundary:${c.k}`;
    mesh.userData.tris = S.tris; c.mesh = mesh; group.add(mesh); stats.cellsBuilt++;
    const extra = new THREE.Group(); extra.name = `boundary:gates:${c.k}`;
    for (const s of c.gates) extra.add(buildGateMoving(s));
    c.extra = extra; group.add(extra);
  }

  function buildGateStatic(S, s) {
    const { g, f, st, gy, piers, pw, ph, inX, inZ } = s;
    for (const [x, z] of piers) {
      S.box(x, z, f.ux, f.uz, pw / 2, pw / 2, gy - 0.3, gy + ph, COL.pier, COL.pier, true);
      S.box(x, z, f.ux, f.uz, pw / 2 + 0.08, pw / 2 + 0.08, gy + ph, gy + ph + 0.14, COL.cap);
      S.box(x, z, f.ux, f.uz, pw / 2 - 0.1, pw / 2 - 0.1, gy + ph + 0.14, gy + ph + 0.36, COL.coping);
      S.box(x, z, f.ux, f.uz, pw / 2 + 0.01, pw / 2 + 0.01, gy - 0.3, gy + SPLASH, COL.splash, COL.splash, true);
    }
    if (st.leaves === 'slide') { // the rail the leaf runs on, inside the line, under the opening and behind the wall
      const two = g.w > 9, L = two ? g.w * 2 + 0.8 : g.w * 2 + 0.6, o = two ? 0 : g.w / 2, cx = g.x - f.ux * o + inX * SLIDE, cz = g.z - f.uz * o + inZ * SLIDE;
      S.box(cx, cz, f.ux, f.uz, L / 2, 0.06, gy - 0.05, gy + 0.03, COL.rail);
    }
    if (st.boom) { // boom post (hinge) and the fork post it rests on
      const [a, b] = piers, o = 2.0;
      S.box(a[0] + inX * o, a[1] + inZ * o, f.ux, f.uz, 0.2, 0.2, gy - 0.1, gy + 1.05, COL.post);
      S.box(b[0] + inX * o, b[1] + inZ * o, f.ux, f.uz, 0.06, 0.06, gy - 0.1, gy + 0.85, COL.post);
    }
    if (st.booth) {
      const [bx, bz] = boothAt(s), ux = f.ux, uz = f.uz, nx = -uz, nz = ux;
      S.box(bx, bz, ux, uz, 1.1, 1.1, gy - 0.2, gy + 0.9, COL.booth, COL.booth, true);
      S.box(bx, bz, ux, uz, 1.1, 1.1, gy + 1.9, gy + 2.6, COL.booth, COL.booth, true);
      S.box(bx, bz, ux, uz, 1.06, 1.06, gy + 0.9, gy + 1.9, COL.glass, COL.glass, true); // window band all round
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) S.box(bx + ux * a * 1.02 + nx * b * 1.02, bz + uz * a * 1.02 + nz * b * 1.02, ux, uz, 0.08, 0.08, gy + 0.9, gy + 1.9, COL.booth, COL.booth, true);
      S.box(bx, bz, ux, uz, 1.115, 1.115, gy + 2.35, gy + 2.6, COL.boothBand, COL.boothBand, true);
      S.box(bx, bz, ux, uz, 1.45, 1.45, gy + 2.6, gy + 2.75, COL.roof);
      S.box(bx - ux * 1.12, bz - uz * 1.12, ux, uz, 0.02, 0.4, gy, gy + 2.0, COL.door, COL.door, true);
    }
  }

  // leaves: a frame with bars, local +x along the leaf from its hinge, y up from the ground
  function leafGeo(L, H) {
    const S = soup(THREE), x = (a, b, y0, y1, hz, col) => S.box((a + b) / 2, 0, 1, 0, (b - a) / 2, hz, y0, y1, col);
    x(0, L, 0.08, 0.16, 0.035, COL.leafDark); x(0, L, H - 0.08, H, 0.035, COL.leafDark); x(0, L, H * 0.55, H * 0.55 + 0.06, 0.03, COL.leaf);
    x(0, 0.08, 0.08, H, 0.04, COL.leafDark); x(L - 0.08, L, 0.08, H, 0.04, COL.leafDark);
    for (let t = 0.2; t < L - 0.1; t += 0.13) x(t - 0.012, t + 0.012, 0.16, H - 0.08, 0.012, COL.leaf);
    return S.geometry();
  }
  function boomGeo(L) {
    const S = soup(THREE), n = Math.max(2, Math.round(L / 0.6));
    for (let i = 0; i < n; i++) S.box(L * (i + 0.5) / n, 0, 1, 0, L / n / 2, 0.04, -0.05, 0.05, i % 2 ? COL.boomW : COL.boomR);
    return S.geometry();
  }
  function buildGateMoving(s) {
    const { g, f, st, gy, inX, inZ } = s, obj = new THREE.Group(); obj.name = `gate:${g.id}`;
    const H = g.kind === 'vehicle' ? 1.9 : 1.6;
    const pivot = (x, z, yaw, geo) => { const p = new THREE.Group(); p.position.set(x, gy, z); p.rotation.y = yaw; const m = new THREE.Mesh(geo, material); p.add(m); obj.add(p); return p; };
    if (st.leaves === 'slide') { // one leaf, or two parting ones on a gate wider than 9 m
      const n = g.w > 9 ? 2 : 1, L = g.w / n;
      for (let k = 0; k < n; k++) {
        const p = pivot(g.x - f.ux * (f.hw - k * L) + inX * SLIDE, g.z - f.uz * (f.hw - k * L) + inZ * SLIDE, g.yaw, leafGeo(L + 0.2, H));
        s.leaves.push({ p, kind: 'slide', x0: p.position.x, z0: p.position.z, dir: k ? 1 : -1, run: L + 0.4 });
      }
    } else if (st.leaves === 'swing2') {
      const L = f.hw - 0.04;
      s.leaves.push({ p: pivot(f.e0[0], f.e0[1], g.yaw, leafGeo(L, H)), kind: 'swing', base: g.yaw, dir: -f.side });
      s.leaves.push({ p: pivot(f.e1[0], f.e1[1], g.yaw + Math.PI, leafGeo(L, H)), kind: 'swing', base: g.yaw + Math.PI, dir: f.side });
    } else if (st.leaves === 'swing1') {
      s.leaves.push({ p: pivot(f.e0[0], f.e0[1], g.yaw, leafGeo(g.w - 0.08, H)), kind: 'swing', base: g.yaw, dir: -f.side });
    }
    if (st.boom) {
      const [a] = s.piers, p = pivot(a[0] + inX * 2.0, a[1] + inZ * 2.0, g.yaw, boomGeo(g.w + 0.5));
      p.position.y = gy + 0.98; p.children[0].position.x = 0.1; s.boom = p;
    }
    s.obj = obj; pose(s);
    return obj;
  }
  function pose(s) {
    const o = s.open, ease = o * o * (3 - 2 * o);
    for (const l of s.leaves) {
      if (l.kind === 'slide') { const d = l.run * ease * l.dir; l.p.position.x = l.x0 + s.f.ux * d; l.p.position.z = l.z0 + s.f.uz * d; }
      else l.p.rotation.y = l.base + l.dir * ease * Math.PI * 0.5;
    }
    // the boom rises (about its local z) a moment after the leaves start moving
    if (s.boom) s.boom.rotation.z = Math.min(1, ease * 1.3) * Math.PI * 0.46;
    if (s.shapes.length) { const y0 = blocks(o) ? s.gy - 1 : 1e9; for (const sh of s.shapes) sh.y0 = y0; }
  }

  // ---- per frame
  let follow = null, scanAt = 0, vehicles = [], clock = 0, vmesh = [], lookAt = -99;
  function scanVehicles(scene) { // live vehicle positions from life.js's instanced meshes (x, z every 16 floats)
    vehicles = [];
    if (scene && (vmesh.length < VEHICLES.length && clock - lookAt > 5)) { lookAt = clock; vmesh = VEHICLES.map(n => scene.getObjectByName(n)).filter(Boolean); }
    for (const m of vmesh) {
      if (!m.instanceMatrix) continue;
      const a = m.instanceMatrix.array, cnt = m.count ?? 0;
      for (let i = 0; i < cnt; i++) vehicles.push(a[i * 16 + 12], a[i * 16 + 14]);
    }
  }
  function update(camera, dt = 1 / 60) {
    clock += dt;
    const cx = camera.position.x, cz = camera.position.z;
    let shown = 0, tris = farMesh.geometry.attributes.position.count / 3, calls = 1, near = 0, open = 0, built = false;
    for (const c of cells.values()) {
      const d = Math.hypot(c.x - cx, c.z - cz), vis = d < range + CELL * 0.7;
      if (vis && !c.mesh && !built) { buildCell(c); built = true; } // at most one new cell a frame
      if (c.mesh) { c.mesh.visible = vis; c.extra.visible = vis; }
      if (c.mesh && vis) { shown++; calls++; tris += c.mesh.userData.tris; }
    }
    const body = follow || camera.position;
    if (clock - scanAt > 0.25) { scanAt = clock; scanVehicles(group.parent); }
    for (const s of live) {
      if (!s.obj) continue;
      if (Math.abs(s.g.x - cx) > 400 || Math.abs(s.g.z - cz) > 400) { if (s.open) { s.open = 0; s.want = false; pose(s); } continue; }
      s.obj.visible = Math.hypot(s.g.x - cx, s.g.z - cz) < gateRange;
      let d = distToGate(s.g, body.x, body.z);
      for (let i = 0; i < vehicles.length; i += 2) if (Math.abs(vehicles[i] - s.g.x) < 20 && Math.abs(vehicles[i + 1] - s.g.z) < 20) d = Math.min(d, distToGate(s.g, vehicles[i], vehicles[i + 1]) - 2);
      s.want = wantOpen(s.want, d);
      const o = stepOpen(s.open, s.want, dt, s.st.leaves === 'slide' ? 0.3 : 0.45);
      if (o !== s.open) { s.open = o; pose(s); }
      if (s.obj.visible && s.obj.parent && s.obj.parent.visible) { near++; for (const ch of s.obj.children) { calls++; tris += ch.children[0].geometry.attributes.position.count / 3; } }
      if (s.open > 0) open++;
    }
    Object.assign(stats, { cellsShown: shown, gatesNear: near, open, drawCalls: calls, triangles: Math.round(tris) });
  }
  return { group, update, follow: p => { follow = p; }, gates: live, stats, openR: OPEN_R };
}


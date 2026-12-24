// plan.js: a ground-floor plan for any building footprint, so every building can be walked into. Pure (no three.js).
//
// The footprint is turned so its longest wall runs along u, then cut into 1 m cells (cells whose centre is inside).
// Deep buildings (12 m and more across) get a 3 m corridor along u through the middle, open at both ends to the
// outside (the entrances), with rooms on either side, ROOM_W[kind] wide along u; a room the corridor does not reach
// opens into a neighbour that does. Shallow buildings are one hall with a door in the middle of the long side that
// faces the nearest path. Walls run along cell edges between different spaces, merged into straight runs; every
// door is a 1 m (2 m at entrances) gap. Furniture is a list of { t: type, u, v, a: angle, w, d } placed by room
// kind. Everything comes back in world coordinates (x, z) via toWorld.
//
// kinds: 'class' (academic, admin: desks in rows facing a board), 'hostel' (beds, tables, cupboards),
// 'hall' (mess, shop, sports, utility: long tables or open floor).

export const CELL = 1, CORRIDOR = 3, DEEP = 12;
export const ROOM_W = { class: 8, hostel: 4, hall: 14 };
export const KIND = { academic: 'class', admin: 'class', hostel: 'hostel', mess: 'hall', shop: 'hall', sports: 'hall', utility: 'hall' };

function insidePoly(r, x, z) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, az] = r[i], [bx, bz] = r[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c;
  }
  return c;
}

// angle of the longest edge: the building's own grid
export function mainAxis(ring) {
  let best = 0, ang = 0;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], L = Math.hypot(bx - ax, bz - az);
    if (L > best) { best = L; ang = Math.atan2(bz - az, bx - ax); }
  }
  return ang;
}

// rings: [outer, ...holes] as [[x, z], ...]; kind: plan kind; face: [x, z] a point the hall's door should face
export function makePlan(rings, kind = 'class', face = null) {
  const ang = mainAxis(rings[0]), c = Math.cos(ang), s = Math.sin(ang);
  const toLocal = ([x, z]) => [x * c + z * s, -x * s + z * c];
  const toWorld = (u, v) => [u * c - v * s, u * s + v * c];
  const R = rings.map(r => r.map(toLocal));
  let u0 = Infinity, v0 = Infinity, u1 = -Infinity, v1 = -Infinity;
  for (const [u, v] of R[0]) { u0 = Math.min(u0, u); v0 = Math.min(v0, v); u1 = Math.max(u1, u); v1 = Math.max(v1, v); }
  const nu = Math.max(1, Math.round((u1 - u0) / CELL)), nv = Math.max(1, Math.round((v1 - v0) / CELL));
  const cu = (u1 - u0) / nu, cv = (v1 - v0) / nv; // cells stretch a little so they fill the box exactly
  const U = i => u0 + i * cu, V = j => v0 + j * cv;
  const IN = (i, j) => i >= 0 && j >= 0 && i < nu && j < nv && insidePoly(R[0], U(i + 0.5), V(j + 0.5)) && !R.slice(1).some(h => insidePoly(h, U(i + 0.5), V(j + 0.5)));
  const id = new Int32Array(nu * nv).fill(-1); // -1 outside, 0 corridor, 1.. rooms
  const at = (i, j) => (i < 0 || j < 0 || i >= nu || j >= nv ? -1 : id[i * nv + j]);
  let cells = 0;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) if (IN(i, j)) { id[i * nv + j] = 1; cells++; }
  if (!cells) return null;

  const deep = (v1 - v0) >= DEEP && (u1 - u0) >= DEEP * 0.75;
  const roomW = ROOM_W[kind] || 8;
  const rooms = new Map(); // id -> { cells: [[i, j]], side }
  const jc = Math.floor(nv / 2), half = Math.floor(CORRIDOR / 2);
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    if (id[i * nv + j] < 0) continue;
    let r;
    if (!deep) r = 1;
    else if (Math.abs(j - jc) <= half) r = 0;
    else r = 1 + (j > jc ? 1 : 0) + 2 * Math.floor(i * cu / roomW);
    id[i * nv + j] = r;
    if (r > 0) { if (!rooms.has(r)) rooms.set(r, { id: r, cells: [] }); rooms.get(r).cells.push([i, j]); }
  }

  // doors: [i, j, side] = the edge of cell (i, j) on side 'u+','u-','v+','v-'; key the edge for the wall builder
  const doors = new Set(), entrances = [];
  const edgeKey = (i, j, d) => d === 'u+' ? `u${i + 1},${j}` : d === 'u-' ? `u${i},${j}` : d === 'v+' ? `v${i},${j + 1}` : `v${i},${j}`;
  const nb = { 'u+': [1, 0], 'u-': [-1, 0], 'v+': [0, 1], 'v-': [0, -1] };
  // rooms reach the corridor (or a reached neighbour): breadth-first, one door each, in the middle of the shared wall
  const reached = new Set(deep ? [0] : [1]);
  for (let pass = 0; pass < 20 && reached.size < rooms.size + (deep ? 1 : 0); pass++) {
    for (const room of rooms.values()) {
      if (reached.has(room.id)) continue;
      const shared = [];
      for (const [i, j] of room.cells) for (const d in nb) { const o = at(i + nb[d][0], j + nb[d][1]); if (o >= 0 && o !== room.id && reached.has(o)) shared.push([i, j, d, o]); }
      if (!shared.length) continue;
      const toCorr = shared.filter(e => e[3] === 0), pick = (toCorr.length ? toCorr : shared);
      const e = pick[pick.length >> 1];
      doors.add(edgeKey(e[0], e[1], e[2])); reached.add(room.id);
    }
  }
  // entrances: corridor ends (2 cells wide), or the hall's long side facing `face`
  if (deep) {
    for (const [i, d] of [[0, 'u-'], [nu - 1, 'u+']]) {
      let ii = i; const step = d === 'u-' ? 1 : -1;
      while (ii >= 0 && ii < nu && at(ii, jc) !== 0) ii += step; // the corridor's first cell from this end
      if (ii < 0 || ii >= nu) continue;
      for (const j of [jc, jc + (d === 'u-' ? 1 : -1)]) if (at(ii, j) === 0 && at(ii + nb[d][0], j) === -1) doors.add(edgeKey(ii, j, d));
      entrances.push({ i: ii, j: jc, d });
    }
  } else {
    const fl = face ? toLocal(face) : [(u0 + u1) / 2, v1 + 10], d = fl[1] > (v0 + v1) / 2 ? 'v+' : 'v-';
    const im = Math.min(nu - 1, Math.max(0, Math.round((fl[0] - u0) / cu - 0.5))), cand = [];
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) if (at(i, j) > 0 && at(i, j + (d === 'v+' ? 1 : -1)) === -1) cand.push([i, j]);
    if (cand.length) {
      cand.sort((a, b) => Math.abs(a[0] - im) - Math.abs(b[0] - im));
      const [i, j] = cand[0]; doors.add(edgeKey(i, j, d)); entrances.push({ i, j, d });
      const n2 = cand.find(([a, b]) => b === j && Math.abs(a - i) === 1); if (n2) doors.add(edgeKey(n2[0], n2[1], d));
    }
  }

  // walls: every cell edge between different ids, skipping doors; merged into runs along u and along v
  const runsU = new Map(), runsV = new Map(); // key: line index -> sorted list of [from, to, outer]
  for (let i = 0; i <= nu; i++) for (let j = 0; j < nv; j++) { // edges at u = U(i), spanning v cell j
    const a = at(i - 1, j), b = at(i, j);
    if (a === b || doors.has(`u${i},${j}`)) continue;
    if (!runsU.has(i)) runsU.set(i, []); runsU.get(i).push([j, j + 1, a < 0 || b < 0]);
  }
  for (let j = 0; j <= nv; j++) for (let i = 0; i < nu; i++) {
    const a = at(i, j - 1), b = at(i, j);
    if (a === b || doors.has(`v${i},${j}`)) continue;
    if (!runsV.has(j)) runsV.set(j, []); runsV.get(j).push([i, i + 1, a < 0 || b < 0]);
  }
  const walls = []; // { a: [x, z], b: [x, z], outer }
  const merge = (runs, mk) => { for (const [k, list] of runs) { list.sort((p, q) => p[0] - q[0]); let cur = null;
    for (const r of list) { if (cur && r[0] === cur[1] && r[2] === cur[2]) cur[1] = r[1]; else { if (cur) walls.push(mk(k, cur)); cur = [...r]; } }
    if (cur) walls.push(mk(k, cur)); } };
  merge(runsU, (i, [a, b, outer]) => ({ a: toWorld(U(i), V(a)), b: toWorld(U(i), V(b)), outer }));
  merge(runsV, (j, [a, b, outer]) => ({ a: toWorld(U(a), V(j)), b: toWorld(U(b), V(j)), outer }));

  // furniture, per room, in local (u, v), then to world
  const furn = [];
  const put = (t, u, v, a, w, d) => { const [x, z] = toWorld(u, v); furn.push({ t, x, z, a: a + ang, w, d }); };
  for (const room of rooms.values()) {
    let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
    for (const [i, j] of room.cells) { a0 = Math.min(a0, U(i)); b0 = Math.min(b0, V(j)); a1 = Math.max(a1, U(i + 1)); b1 = Math.max(b1, V(j + 1)); }
    const ok = (u, v) => { const i = Math.floor((u - u0) / cu), j = Math.floor((v - v0) / cv); return at(i, j) === room.id; };
    const W = a1 - a0, D = b1 - b0;
    put('light', (a0 + a1) / 2, (b0 + b1) / 2, 0, Math.min(3, W * 0.4), 0.6);
    if (kind === 'class' && W >= 5 && D >= 4) {
      // board on the room's far u wall (relative to its corridor side), desks in rows facing it
      put('board', a1 - 0.08, (b0 + b1) / 2, Math.PI / 2, Math.min(4, D - 1.5), 0.05);
      for (let u = a1 - 2.6; u > a0 + 0.9; u -= 1.5) for (let v = b0 + 1.1; v < b1 - 0.8; v += 1.6) if (ok(u, v) && ok(u + 0.7, v) && ok(u - 0.7, v)) put('desk', u, v, 0, 0.55, 1.3);
    } else if (kind === 'hostel' && D >= 3) {
      const far = Math.abs(b0 - V(jc)) > Math.abs(b1 - V(jc)) ? b0 : b1, sgn = far === b0 ? 1 : -1; // beds against the outer wall
      for (let u = a0 + 0.6; u + 1 < a1; u += 2) { if (ok(u + 0.5, far + sgn * 1.2)) put('bed', u + 0.5, far + sgn * 1.1, 0, 0.95, 2.0); }
      if (ok(a1 - 0.5, (b0 + b1) / 2)) put('cupboard', a1 - 0.35, (b0 + b1) / 2, Math.PI / 2, 1.0, 0.55);
      if (ok(a0 + 1, (b0 + b1) / 2)) put('table', a0 + 0.8, (b0 + b1) / 2 - sgn * 0.4, 0, 0.6, 1.0);
    } else if (kind === 'hall' && W >= 6 && D >= 5) {
      for (let u = a0 + 2; u < a1 - 2; u += 3.2) for (let v = b0 + 1.6; v < b1 - 1.5; v += 3) if (ok(u, v) && ok(u + 1.2, v) && ok(u - 1.2, v)) put('table', u, v, 0, 0.9, 2.6);
    }
  }
  return { ang, walls, furn, doors: entrances.map(e => toWorld(U(e.i + (e.d === 'u+' ? 1 : 0)) + (e.d[0] === 'v' ? cu / 2 : 0), V(e.j + (e.d === 'v+' ? 1 : 0)) + (e.d[0] === 'u' ? cv / 2 : 0))),
    cells, deep, rooms: rooms.size, toWorld, inside: (x, z) => { const [u, v] = toLocal([x, z]); const i = Math.floor((u - u0) / cu), j = Math.floor((v - v0) / cv); return at(i, j) >= 0; },
    floor: () => { const out = []; for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) if (at(i, j) >= 0) out.push([toWorld(U(i), V(j)), toWorld(U(i + 1), V(j)), toWorld(U(i + 1), V(j + 1)), toWorld(U(i), V(j + 1))]); return out; } };
}

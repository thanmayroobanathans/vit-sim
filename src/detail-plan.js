// detail-plan.js: WHERE the small things of ordinary buildings and roads go. Pure (no three.js) and deterministic per
// building id, so buildings.js (stair rooms, merged into its chunks) and details.js (everything small, in LOD cells)
// agree, and node --test can check the layouts (tests/details.test.mjs).
//
// Read from photos of VIT roofs and roads (refs index 003, 006, 017, 020, 021, 051, 055, 056, 057, 059, 060 and
// campus road photos): PV tables two modules high in landscape, low tilt, on concrete blocks, rows filling the roof;
// stair/lift rooms ("mumties") with black or blue tanks; cooling towers on big blocks; grey kerbs, red paver
// footpaths, white dashed centre lines, zebra crossings and black-and-white speed breakers.
import { hash, rng, inside } from './geom.js';

export const SOLAR = { modW: 2.0, modH: 1.0, up: 2, tilt: 13, gap: 0.85, h0: 0.35, margin: 1.0, perTable: 6 };
export const KERB = { w: 0.15, h: 0.15 };
export const WALK = { w: 1.8, h: 0.12 };
const DEG = Math.PI / 180;

// ---- small geometry -------------------------------------------------------------------------------------------------

// Minimum-area rectangle over the ring's edges: centre, long axis u, its normal v = (-uz, ux), lengths L >= W.
export function frame(r) {
  let best = null;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.5) continue;
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const p of r) { const s = p[0] * ux + p[1] * uz, t = -p[0] * uz + p[1] * ux; s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
    if (!best || (s1 - s0) * (t1 - t0) < best.A) best = { A: (s1 - s0) * (t1 - t0), ux, uz, s: (s0 + s1) / 2, t: (t0 + t1) / 2, L: s1 - s0, W: t1 - t0 };
  }
  if (!best) return null;
  let { ux, uz, s, t, L, W } = best;
  const cx = s * ux - t * uz, cz = s * uz + t * ux;
  if (L < W) { [ux, uz] = [-uz, ux]; [L, W] = [W, L]; }
  return { cx, cz, ux, uz, vx: -uz, vz: ux, L, W };
}
const toW = (F, s, t) => [F.cx + F.ux * s + F.vx * t, F.cz + F.uz * s + F.vz * t];
const toL = (F, x, z) => [(x - F.cx) * F.ux + (z - F.cz) * F.uz, (x - F.cx) * F.vx + (z - F.cz) * F.vz];

// Distance from (px, pz) to segment a-b.
export function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
  const t = L ? Math.min(1, Math.max(0, ((px - ax) * dx + (pz - az) * dz) / L)) : 0;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

// A frame-aligned rectangle [s0, s1] x [t0, t1], grown by m, lies inside the footprint (holes count as outside):
// its corners, centre and points every <= 4 m along its edges are all inside.
function rectInside(rings, F, s0, s1, t0, t1, m) {
  s0 -= m; s1 += m; t0 -= m; t1 += m;
  const ns = Math.max(1, Math.ceil((s1 - s0) / 4)), nt = Math.max(1, Math.ceil((t1 - t0) / 4));
  const test = (s, t) => { const [x, z] = toW(F, s, t); return inside(rings, x, z); };
  if (!test((s0 + s1) / 2, (t0 + t1) / 2)) return false;
  for (let i = 0; i <= ns; i++) { const s = s0 + (s1 - s0) * i / ns; if (!test(s, t0) || !test(s, t1)) return false; }
  for (let j = 1; j < nt; j++) { const t = t0 + (t1 - t0) * j / nt; if (!test(s0, t) || !test(s1, t)) return false; }
  return true;
}
const overlaps = (R, s0, s1, t0, t1, m = 0) => R.some(r => s0 < r[1] + m && s1 > r[0] - m && t0 < r[3] + m && t1 > r[2] - m);

// ---- roofs ----------------------------------------------------------------------------------------------------------

const SHEDS = new Set(['shed', 'garage', 'garages', 'hut', 'cabin', 'kiosk', 'construction', 'transformer_tower', 'storage_tank', 'digester']);

// b: { id, rings (outer first, [[x, z]...]), h, area, flat (parapet roof), pitched, kind, campus, arch }.
// Returns positions in world x/z; heights (y) are above the roof slab (the building's `top`).
//   stairs: [{ x, z, ux, uz, L, W, H }]   stair/lift rooms, long side along (ux, uz)
//   tanks:  [{ x, z, r, h, y, col, plinth }]   col: 'black' | 'blue' | 'white'
//   units:  [{ x, z, ux, uz, L, W, H, type, fx, fz }]   type 'ac' (front faces (fx, fz)) | 'tower' (cooling tower)
//   solar:  [{ x, z, ax, az, cx, cz, len, dep, h0, h1, n }]   tables: along (ax, az), facing (cx, cz) (south-ish)
export function roofPlan(b) {
  const out = { stairs: [], tanks: [], units: [], solar: [] };
  const outer = b.rings[0];
  if (!outer || outer.length < 3 || b.area < 25) return out;
  const F = frame(outer);
  if (!F || F.W < 3) return out;
  const R = rng(Math.floor(hash(`${b.id}:roof`) * 4294967295)), occ = []; // occupied frame rects [s0, s1, t0, t1]
  const flat = b.flat, campus = b.campus;
  const tankCol = () => { const p = R(); return campus ? (p < 0.7 ? 'black' : 'blue') : (p < 0.85 ? 'black' : p < 0.95 ? 'blue' : 'white'); };

  // stair / lift rooms: one per ~40 m of block, on roofs of two floors and more
  if (flat && b.h >= 7.5 && b.area >= 150 && F.W >= 7) {
    const n = Math.max(1, Math.min(3, Math.round(F.L / 40))), L = 5 + R() * 1.5, W = 3.6 + R() * 0.8, H = b.h >= 15 ? 3.4 : 2.8;
    for (let k = 0; k < n; k++) {
      const s = (k + 0.5) / n * F.L - F.L / 2;
      for (const [ds, dt] of [[0, 0], [0, F.W / 4], [0, -F.W / 4], [3, 0], [-3, 0], [6, 0], [-6, 0]]) {
        const s0 = s + ds - L / 2, t0 = dt - W / 2;
        if (rectInside(b.rings, F, s0, s0 + L, t0, t0 + W, 0.6) && !overlaps(occ, s0, s0 + L, t0, t0 + W, 1)) {
          occ.push([s0, s0 + L, t0, t0 + W]);
          const [x, z] = toW(F, s0 + L / 2, t0 + W / 2);
          out.stairs.push({ x, z, ux: F.ux, uz: F.uz, L, W, H });
          // Sintex-type tanks sit on the stair room's slab
          const nt = R() < 0.6 ? 2 : 1;
          for (let i = 0; i < nt; i++) {
            const r = 0.6 + R() * 0.15, ts = nt === 1 ? 0 : (i - 0.5) * Math.min(L - 2 * r - 0.4, 2 * r + 0.5);
            const [tx, tz] = toW(F, s0 + L / 2 + ts, t0 + W / 2);
            out.tanks.push({ x: tx, z: tz, r, h: 1.25 + R() * 0.35, y: H, col: tankCol(), plinth: false });
          }
          break;
        }
      }
    }
  }
  // a tank on a plinth near a roof corner (houses and low blocks without a stair room; never on sheds)
  if (!out.stairs.length && !b.pitched && !SHEDS.has(b.kind) && R() < (campus ? 0.5 : 0.78)) {
    const r = 0.55 + R() * 0.2, cs = R() < 0.5 ? -1 : 1, ct = R() < 0.5 ? -1 : 1;
    for (const [fs, ft] of [[cs, ct], [-cs, ct], [cs, -ct], [0, 0]]) {
      const s = fs * (F.L / 2 - r - 0.9), t = ft * (F.W / 2 - r - 0.9);
      if (rectInside(b.rings, F, s - r, s + r, t - r, t + r, 0.3)) {
        const [x, z] = toW(F, s, t);
        out.tanks.push({ x, z, r, h: 1.2 + R() * 0.3, y: 0.3, col: tankCol(), plinth: true });
        occ.push([s - r, s + r, t - r, t + r]);
        break;
      }
    }
  }
  if (!campus || !flat) return out;

  // cooling towers in a row along one long edge: big academic/admin blocks only (refs 051, 055)
  if (b.arch !== 'hostel' && b.area >= 1400 && R() < 0.5) {
    const n = 2 + Math.floor(R() * 3), size = 3.2, pitch = 3.8, side = R() < 0.5 ? -1 : 1;
    const t0 = side > 0 ? F.W / 2 - 1.2 - size : -F.W / 2 + 1.2, s0 = -n * pitch / 2;
    if (rectInside(b.rings, F, s0, s0 + n * pitch, t0, t0 + size, 0.5) && !overlaps(occ, s0, s0 + n * pitch, t0, t0 + size, 1.2)) {
      for (let i = 0; i < n; i++) {
        const [x, z] = toW(F, s0 + i * pitch + pitch / 2, t0 + size / 2);
        out.units.push({ x, z, ux: F.ux, uz: F.uz, L: size, W: size, H: 2.6, type: 'tower', fx: F.vx * -side, fz: F.vz * -side });
      }
      occ.push([s0, s0 + n * pitch, t0, t0 + size]);
    }
  }
  // split-AC condensers in a line near one long parapet, facing into the roof
  if (b.arch !== 'hostel' && b.area >= 150 && R() < 0.8) {
    const n = Math.max(1, Math.min(8, Math.floor(b.area / 260))), side = R() < 0.5 ? -1 : 1;
    const t0 = side > 0 ? F.W / 2 - 1.0 - 0.45 : -F.W / 2 + 1.0, sStart = (R() - 0.5) * F.L * 0.5 - n * 0.7;
    for (let i = 0; i < n; i++) {
      const s0 = sStart + i * 1.4;
      if (!rectInside(b.rings, F, s0, s0 + 0.95, t0, t0 + 0.45, 0.3) || overlaps(occ, s0, s0 + 0.95, t0, t0 + 0.45, 0.4)) continue;
      const [x, z] = toW(F, s0 + 0.475, t0 + 0.225);
      out.units.push({ x, z, ux: F.ux, uz: F.uz, L: 0.95, W: 0.45, H: 0.75, type: 'ac', fx: F.vx * -side, fz: F.vz * -side });
      occ.push([s0, s0 + 0.95, t0, t0 + 0.45]);
    }
  }
  // PV tables: rows along whichever frame axis runs nearer east-west, panels tilted to face south (+z)
  if (b.area >= 200 && R() < (b.arch === 'utility' ? 0.3 : 0.85)) {
    const alongU = Math.abs(F.vz) >= Math.abs(F.uz); // rows along u => rows step across v
    let ax = alongU ? F.ux : F.vx, az = alongU ? F.uz : F.vz, cx = -az, cz = ax;
    if (cz < 0) { cx = -cx; cz = -cz; ax = -ax; az = -az; }
    const S = SOLAR, D = S.modH * S.up, dep = D * Math.cos(S.tilt * DEG), h1 = S.h0 + D * Math.sin(S.tilt * DEG);
    // footprint extent in the row frame (p along the row, q toward south)
    let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    for (const [x, z] of outer) { const p = (x - F.cx) * ax + (z - F.cz) * az, q = (x - F.cx) * cx + (z - F.cz) * cz; p0 = Math.min(p0, p); p1 = Math.max(p1, p); q0 = Math.min(q0, q); q1 = Math.max(q1, q); }
    const rowW = (p, q) => [F.cx + ax * p + cx * q, F.cz + az * p + cz * q];
    const fit = (pa, pb, qa, qb) => { // module rect in the row frame -> clear of the parapet and everything placed
      const c = [[pa, qa], [pb, qa], [pb, qb], [pa, qb]].map(([p, q]) => toL(F, ...rowW(p, q)));
      const s = c.map(v => v[0]), t = c.map(v => v[1]);
      const s0 = Math.min(...s), s1 = Math.max(...s), t0 = Math.min(...t), t1 = Math.max(...t);
      return !overlaps(occ, s0, s1, t0, t1, 0.9) && rectInside(b.rings, F, s0, s1, t0, t1, S.margin);
    };
    const pitch = dep + S.gap, mw = S.modW + 0.02;
    for (let q = q0 + S.margin + 0.3; q + dep <= q1 - S.margin; q += pitch) {
      let run = [];
      const flush = () => { // a run of touching modules -> one table
        if (run.length) {
          const pa = run[0], pb = run[run.length - 1] + S.modW, [x, z] = rowW((pa + pb) / 2, q + dep / 2);
          out.solar.push({ x, z, ax, az, cx, cz, len: pb - pa, dep, h0: S.h0, h1, n: run.length });
        }
        run = [];
      };
      for (let p = p0 + S.margin; p + S.modW <= p1 - S.margin;) {
        if (fit(p, p + S.modW, q, q + dep)) {
          run.push(p); p += mw;
          if (run.length === S.perTable) { flush(); p += 0.4; } // a walkway gap between tables
        } else { flush(); p += 0.5; }
      }
      flush();
    }
  }
  return out;
}

// ---- facades --------------------------------------------------------------------------------------------------------

// Chajjas (sunshades) sit just over each floor's window row, exactly where buildings.js's facade shader draws the
// windows: bays of width `bay` centred on each wall, windows from 0.30 fh to 0.82 fh of each floor, none above
// topV - 0.9. Buildings whose seed is >= CHAJJA_SEED have flat facades (the shader paints the shade band the same way).
export const CHAJJA_SEED = 0.85;
export const winTop = fh => fh * 0.82;

// b: { id, rings, base, topV (wall top above the pad), fh, ww, bay, seed, arch, campus, small }
//   shades: [{ x0, z0, x1, z1, nx, nz, y, dep, th, balcony }]   y = underside; balcony: deeper slab + railing
//   acs:    [{ x, z, nx, nz, y }]     split-AC outdoor units hung below a window sill (y = bottom)
//   pipes:  [{ x, z, nx, nz, y0, y1 }]  rain-water pipes down a wall corner
export function facadePlan(b) {
  const out = { shades: [], acs: [], pipes: [] };
  const { fh, bay, base, topV, seed } = b, R = rng(Math.floor(hash(`${b.id}:fac`) * 4294967295));
  const chajja = seed < CHAJJA_SEED, hostel = b.arch === 'hostel';
  const acP = b.arch === 'utility' ? 0 : !b.campus ? 0.16 : hostel ? 0.1 : 0.05;
  let acLeft = 40;
  b.rings.forEach(ring => {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L < 2.5) continue;
      const dx = (c[0] - a[0]) / L, dz = (c[1] - a[1]) / L, nx = dz, nz = -dx; // outward (rings are oriented)
      const count = Math.max(0, Math.floor((L - 1) / bay)), o = (L - count * bay) / 2;
      const at = d => [a[0] + dx * d, a[1] + dz * d];
      // a rain-water pipe near this wall's start corner on about a third of corners, more on hostels
      if (L >= 6 && topV > 4 && R() < (hostel ? 0.55 : 0.32)) {
        const [x, z] = at(0.2);
        out.pipes.push({ x, z, nx, nz, y0: base + 0.05, y1: base + topV - 0.15 });
      }
      if (!count) continue;
      const balconies = hostel && L >= 12 && b.h >= 7;
      for (let fl = 0; ; fl++) {
        const wt = fl * fh + winTop(fh);
        if (wt > topV - 0.9) break;
        const s0 = Math.max(0.35, o - 0.25), s1 = Math.min(L - 0.35, o + count * bay + 0.25);
        const [x0, z0] = at(s0), [x1, z1] = at(s1);
        if (balconies && fl >= 1) out.shades.push({ x0, z0, x1, z1, nx, nz, y: base + fl * fh - 0.15, dep: 1.1, th: 0.15, balcony: true });
        else if (chajja && !(balconies && (fl + 1) * fh + winTop(fh) <= topV - 0.9))
          out.shades.push({ x0, z0, x1, z1, nx, nz, y: base + wt + 0.12, dep: b.small ? 0.45 : 0.6, th: 0.08, balcony: false });
        // split ACs below the sill, upper floors only, not on balcony walls
        if (fl >= 1 && !balconies) for (let k = 0; k < count && acLeft > 0; k++) {
          if (R() >= acP) continue;
          const [x, z] = at(o + (k + 0.5) * bay);
          out.acs.push({ x, z, nx, nz, y: base + fl * fh + 0.3 * fh - 0.72 });
          acLeft--;
        }
      }
    }
  });
  return out;
}

// ---- roads ----------------------------------------------------------------------------------------------------------

// Miter offset of a polyline by d (left of the direction of travel for d > 0, i.e. +normal (dz, -dx) rotated: we use
// n = (-dz, dx)); miters are clamped so sharp corners never shoot out.
export function offsetLine(pts, d) {
  const n = pts.length, out = [];
  const nor = i => { const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [-(b[1] - a[1]) / L, (b[0] - a[0]) / L]; };
  for (let i = 0; i < n; i++) {
    let mx, mz;
    if (i === 0) [mx, mz] = nor(0);
    else if (i === n - 1) [mx, mz] = nor(n - 2);
    else {
      const p = nor(i - 1), q = nor(i); mx = p[0] + q[0]; mz = p[1] + q[1];
      const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l;
      const k = 1 / Math.max(0.5, mx * p[0] + mz * p[1]); mx *= k; mz *= k;
    }
    out.push([pts[i][0] + mx * d, pts[i][1] + mz * d]);
  }
  return out;
}

// Spatial index of road (and rail) centreline segments, for "is this point on a road?" queries.
export class SegIndex {
  constructor(cell = 24) { this.cell = cell; this.map = new Map(); this.segs = []; }
  add(ax, az, bx, bz, w, road, k) {
    const s = { ax, az, bx, bz, w, road, k }, c = this.cell, r = w / 2 + 4;
    this.segs.push(s);
    for (let i = Math.floor((Math.min(ax, bx) - r) / c); i <= Math.floor((Math.max(ax, bx) + r) / c); i++)
      for (let j = Math.floor((Math.min(az, bz) - r) / c); j <= Math.floor((Math.max(az, bz) + r) / c); j++) {
        const key = i * 100003 + j; let l = this.map.get(key); if (!l) this.map.set(key, l = []); l.push(s);
      }
  }
  near(x, z) { return this.map.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell)) || []; }
  // true when (x, z) is within (w/2 + m) of a segment, optionally ignoring one road
  on(x, z, m = 0, skip = -1, kinds = null) {
    for (const s of this.near(x, z)) {
      if (s.road === skip || (kinds && !kinds.has(s.k))) continue;
      if (segDist(x, z, s.ax, s.az, s.bx, s.bz) < s.w / 2 + m) return true;
    }
    return false;
  }
  nearest(x, z, maxD, pred) {
    let best = null, bd = maxD;
    const c = this.cell, r = Math.ceil(maxD / c), seen = new Set();
    for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) {
      for (const s of this.map.get((Math.floor(x / c) + i) * 100003 + Math.floor(z / c) + j) || []) {
        if (seen.has(s) || (pred && !pred(s))) continue; seen.add(s);
        const d = segDist(x, z, s.ax, s.az, s.bx, s.bz);
        if (d < bd) { bd = d; best = s; }
      }
    }
    return best && { seg: best, d: bd };
  }
}

// Walk a polyline in pieces of at most `step` metres: cb(x0, z0, x1, z1, u0, segIndex) with u0 the distance travelled.
function pieces(pts, step, cb) {
  let u = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) {
      const f0 = k / n, f1 = (k + 1) / n;
      cb(a[0] + (b[0] - a[0]) * f0, a[1] + (b[1] - a[1]) * f0, a[0] + (b[0] - a[0]) * f1, a[1] + (b[1] - a[1]) * f1, u + L * f0, i);
    }
    u += L;
  }
}

// Joins consecutive fine pieces (tested every 1.5 m, so gaps at junctions are tight) into runs of at most 10 m on one
// polyline segment, so long straight kerbs cost few triangles.
function joiner(list, max = 10) {
  let cur = null;
  const flush = () => { if (cur) { delete cur.si; list.push(cur); } cur = null; };
  const add = p => {
    if (cur && cur.si === p.si && cur.striped === p.striped && Math.abs(cur.x1 - p.x0) + Math.abs(cur.z1 - p.z0) < 1e-6
      && Math.hypot(p.x1 - cur.x0, p.z1 - cur.z0) <= max) { cur.x1 = p.x1; cur.z1 = p.z1; return; }
    flush(); cur = { ...p };
  };
  return { add, flush };
}

// paths: data.paths ({ k, w, p: flat [x, z, ...] }); campus(x, z) -> bool; solid(x, z) -> bool (buildings, water);
// targets: [{ x, z }] entrances of main blocks (zebra crossings go on the nearest campus road).
//   kerbs:    [{ x0, z0, x1, z1, nx, nz, u0, striped }]   kerb centreline piece, n points away from the road
//   walks:    [{ x0, z0, x1, z1, nx, nz, u0 }]            paver footpath piece: inner edge (behind the kerb), n outward
//   pavers:   [{ ax, az, bx, bz, cx, cz, dx, dz, u0, w, k }]  mapped footpaths as paver strips (corners a b c d)
//   dashes:   [{ x0, z0, x1, z1, w }]                     centre and lane dashes
//   zebras:   [{ x, z, ax, az, w }]  breakers: [{ x, z, ax, az, w }]   at a road point, (ax, az) along the road
export function roadPlan(paths, { campus, solid = () => false, targets = [] } = {}) {
  const idx = new SegIndex(), roads = [];
  paths.forEach((p, ri) => {
    if (p.k !== 'road' && p.k !== 'rail') return;
    const pts = []; for (let i = 0; i < p.p.length; i += 2) pts.push([p.p[i], p.p[i + 1]]);
    for (let i = 0; i < pts.length - 1; i++) idx.add(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], p.w, ri, p.k);
    let len = 0; for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
    if (p.k === 'road') roads.push({ ri, pts, w: p.w, len, on: campus(...pts[Math.floor(pts.length / 2)]) || campus(...pts[0]) || campus(...pts[pts.length - 1]) });
  });
  const ROADS = new Set(['road']), BLOCK = new Set(['road', 'rail']);
  // junctions: where three or more road ends meet, or a road end lands mid-way along another road (a T). Two ways
  // that simply continue one street (one end on the other's end) are not a junction.
  // junctions: a road end touched by two or more other roads, or by one that runs on past it (a T or a crossing).
  // Two ways that simply continue one street (one end on the other's end) are not a junction.
  const junctions = [], endsAt = (ri, e) => { const r = paths[ri], n = r.p.length;
    return Math.hypot(r.p[0] - e[0], r.p[1] - e[1]) < 2 || Math.hypot(r.p[n - 2] - e[0], r.p[n - 1] - e[1]) < 2; };
  for (const r of roads) for (const e of [r.pts[0], r.pts[r.pts.length - 1]]) {
    const touch = new Set();
    for (const s of idx.near(e[0], e[1])) if (s.road !== r.ri && s.k === 'road' && segDist(e[0], e[1], s.ax, s.az, s.bx, s.bz) < s.w / 2 + 1.5) touch.add(s.road);
    const j = touch.size >= 2 || (touch.size === 1 && !endsAt([...touch][0], e));
    if (j && !junctions.some(q => Math.hypot(q[0] - e[0], q[1] - e[1]) < 3)) junctions.push(e);
  }
  const JC = 16, jgrid = new Map(), jkey = (i, j) => i * 100003 + j;
  for (const j of junctions) { const k = jkey(Math.floor(j[0] / JC), Math.floor(j[1] / JC)); if (!jgrid.has(k)) jgrid.set(k, []); jgrid.get(k).push(j); }
  const nearJunction = (x, z, d) => { // d <= JC
    const i0 = Math.floor(x / JC), j0 = Math.floor(z / JC);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++)
      for (const p of jgrid.get(jkey(i, j)) || []) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < d * d) return true;
    return false;
  };
  const out = { kerbs: [], walks: [], pavers: [], dashes: [], zebras: [], breakers: [], junctions: junctions.length };
  const free = (x, z, m = 0) => !idx.on(x, z, m, -1, BLOCK) && !solid(x, z);

  for (const r of roads) {
    if (!r.on) continue;
    for (const side of [1, -1]) {
      const k = offsetLine(r.pts, side * (r.w / 2 + KERB.w / 2));
      const kerb = joiner(out.kerbs);
      pieces(k, 1.5, (x0, z0, x1, z1, u0, si) => {
        if (!free(x0, z0, -0.02) || !free(x1, z1, -0.02) || !campus((x0 + x1) / 2, (z0 + z1) / 2)) return kerb.flush();
        const a = r.pts[si], b = r.pts[si + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const nx = -(b[1] - a[1]) / L * side, nz = (b[0] - a[0]) / L * side;
        kerb.add({ x0, z0, x1, z1, nx, nz, u0, si, striped: nearJunction((x0 + x1) / 2, (z0 + z1) / 2, 10) });
      });
      kerb.flush();
      if (r.len < 80) continue; // driveways and parking aisles: kerbs only
      const wk = offsetLine(r.pts, side * (r.w / 2 + KERB.w));
      const walk = joiner(out.walks);
      pieces(wk, 1.5, (x0, z0, x1, z1, u0, si) => {
        const a = r.pts[si], b = r.pts[si + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const nx = -(b[1] - a[1]) / L * side, nz = (b[0] - a[0]) / L * side, o = WALK.w + 0.3;
        if (!free(x0, z0, 0.02) || !free(x1, z1, 0.02) || !free(x0 + nx * o, z0 + nz * o, 0.02) || !free(x1 + nx * o, z1 + nz * o, 0.02)) return walk.flush();
        if (!campus((x0 + x1) / 2, (z0 + z1) / 2)) return walk.flush();
        walk.add({ x0, z0, x1, z1, nx, nz, u0, si });
      });
      walk.flush();
    }
    // centre (and lane) dashes: 3 m paint, 5 m gap, never inside a junction; through roads only
    if (r.len >= 60) {
      const lanes = r.w >= 10 ? [0, -r.w / 4, r.w / 4] : [0];
      for (const off of lanes) {
        const line = off ? offsetLine(r.pts, off) : r.pts;
        let u = 0;
        for (let i = 0; i < line.length - 1; i++) {
          const a = line[i], b = line[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          for (let d = Math.ceil(u / 8) * 8 - u; d < L; d += 8) {
            const e = Math.min(L, d + 3), f0 = d / L, f1 = e / L;
            const x0 = a[0] + (b[0] - a[0]) * f0, z0 = a[1] + (b[1] - a[1]) * f0, x1 = a[0] + (b[0] - a[0]) * f1, z1 = a[1] + (b[1] - a[1]) * f1;
            if (idx.on(x0, z0, 1.5, r.ri, ROADS) || idx.on(x1, z1, 1.5, r.ri, ROADS) || !campus(x0, z0)) continue;
            out.dashes.push({ x0, z0, x1, z1, w: 0.12 });
          }
          u += L;
        }
      }
    }
  }
  // mapped footpaths and steps as paver strips, cut where they cross a road or run into a building; inferred walks
  // (k 'walk': door, plinth and gap walks from tools/add_walkways.py) the same, drawn as concrete tiles with kerbs
  paths.forEach(p => {
    if (p.k !== 'path' && p.k !== 'steps' && p.k !== 'walk') return;
    const pts = []; for (let i = 0; i < p.p.length; i += 2) pts.push([p.p[i], p.p[i + 1]]);
    if (pts.length < 2 || !pts.some(q => campus(q[0], q[1]))) return;
    const L = offsetLine(pts, p.w / 2), Rr = offsetLine(pts, -p.w / 2);
    let u = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const sl = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]), n = Math.max(1, Math.ceil(sl / 3));
      for (let k = 0; k < n; k++) {
        const f0 = k / n, f1 = (k + 1) / n, lerp = (A, f) => [A[i][0] + (A[i + 1][0] - A[i][0]) * f, A[i][1] + (A[i + 1][1] - A[i][1]) * f];
        const a = lerp(L, f0), b = lerp(L, f1), c = lerp(Rr, f1), d = lerp(Rr, f0), m = lerp(pts, (f0 + f1) / 2);
        if (idx.on(m[0], m[1], 0.3, -1, BLOCK) || solid(m[0], m[1])) continue;
        out.pavers.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], cx: c[0], cz: c[1], dx: d[0], dz: d[1], u0: u + sl * f0, w: p.w, k: p.k });
      }
      u += sl;
    }
  });
  // zebra crossings on the campus road nearest each main block's front, speed breakers 12 m either side
  const isMain = s => s.k === 'road' && s.w >= 4.5 && campus((s.ax + s.bx) / 2, (s.az + s.bz) / 2);
  for (const t of targets) {
    const hit = idx.nearest(t.x, t.z, 70, isMain);
    if (!hit) continue;
    const s = hit.seg, L = Math.hypot(s.bx - s.ax, s.bz - s.az);
    if (L < 6) continue;
    const ax = (s.bx - s.ax) / L, az = (s.bz - s.az) / L;
    let f = Math.min(1, Math.max(0, ((t.x - s.ax) * ax + (t.z - s.az) * az) / L)) * L;
    f = Math.min(L - 2, Math.max(2, f));
    const x = s.ax + ax * f, z = s.az + az * f;
    if (nearJunction(x, z, 10) || out.zebras.some(q => Math.hypot(q.x - x, q.z - z) < 40)) continue;
    out.zebras.push({ x, z, ax, az, w: s.w });
    for (const sg of [-1, 1]) {
      const bx = x + ax * sg * 12, bz = z + az * sg * 12;
      if (idx.on(bx, bz, 0, -1, ROADS) && !idx.on(bx, bz, 1.5, s.road, ROADS) && !nearJunction(bx, bz, 8)) out.breakers.push({ x: bx, z: bz, ax, az, w: s.w });
    }
  }
  return out;
}

// ---- cells ----------------------------------------------------------------------------------------------------------

export const cellKey = (x, z, size) => `${Math.floor(x / size)},${Math.floor(z / size)}`;
// distance from (x, z) to the square cell `key` of the given size (0 inside)
export function cellDist(key, size, x, z) {
  const [i, j] = key.split(',').map(Number), x0 = i * size, z0 = j * size;
  const dx = Math.max(x0 - x, 0, x - x0 - size), dz = Math.max(z0 - z, 0, z - z0 - size);
  return Math.hypot(dx, dz);
}

// landmarks/smv.js: SMV · Sir M. Visvesvaraya Block (OSM r20827200), "the Hexagon". The real OSM footprint (a
// hexagon with a hexagonal central court and six wedge courts round it) is kept exactly; every facade, outer and
// courtyard, gets the same treatment: recessed grey glass behind proud floor bands and vertical piers, a plinth,
// a parapet and a flat roof. One draw call.
import { prism } from './kit.js';

// No photo of SMV itself could be viewed (see report). Colours follow the Vellore campus's older academic blocks:
// warm off-white bands and piers over dark grey ribbon glass, from "Technology Tower(VIT).jpg" (Commons).
const COL = {
  wall: '#e4ddcf', // piers, a shade under the bands (tt.jpg)
  band: '#eee8dc', // floor bands, parapet, corner piers (tt.jpg)
  glass: '#4e5b66', // = palette.glass, so a future night-window change can find it
  base: '#a89a82', roof: '#b4aa98', dark: '#6f665a',
};

export default function smv({ THREE, building, paint, mergeGeometries, material }) {
  const { rings, base } = building;
  const N = 4, FH = 3.9, top = base + N * FH; // G+3 at 3.9 m: inferred (OSM says 2 levels, 8.7 m; unverified by photo)
  const parts = [];

  // Outward (into the air) unit normal per edge of each ring; outer ring and holes alike.
  const area = r => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
  const R = rings.map((r, k) => {
    const sg = (k ? -1 : 1) * Math.sign(area(r)), n = r.length;
    const nrm = r.map((p, i) => { const q = r[(i + 1) % n], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1; return [sg * dz / l, -sg * dx / l]; });
    // vertex i offset by d along the miter of edges i-1 and i (clamped so sharp corners stay sane)
    const off = (i, d) => { const a = nrm[(i - 1 + n) % n], b = nrm[i]; let mx = a[0] + b[0], mz = a[1] + b[1]; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml; const k = d / Math.max(0.35, mx * b[0] + mz * b[1]); return [r[i][0] + mx * k, r[i][1] + mz * k]; };
    return { r, n, nrm, off };
  });

  // Triangles straight into arrays, wound to face `want` (so the culled shared material shows the right side).
  const pos = [], col = [];
  const C = hex => new THREE.Color(hex);
  function quad(a, b, c, d, want, color) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const flip = (uy * vz - uz * vy) * want[0] + (uz * vx - ux * vz) * want[1] + (ux * vy - uy * vx) * want[2] < 0;
    const tri = flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d];
    for (const p of tri) { pos.push(...p); col.push(color.r, color.g, color.b); }
  }
  // A band round every ring between offsets d0 < d1, from y0 to y1: outer face, top and bottom.
  function band(d0, d1, y0, y1, hex, inner = false) {
    const c = C(hex);
    for (const { n, nrm, off } of R) for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, [nx, nz] = nrm[i];
      const a0 = off(i, d0), b0 = off(j, d0), a1 = off(i, d1), b1 = off(j, d1);
      quad([a1[0], y0, a1[1]], [b1[0], y0, b1[1]], [b1[0], y1, b1[1]], [a1[0], y1, a1[1]], [nx, 0, nz], c);
      quad([a0[0], y1, a0[1]], [b0[0], y1, b0[1]], [b1[0], y1, b1[1]], [a1[0], y1, a1[1]], [0, 1, 0], c);
      if (y0 > base) quad([a0[0], y0, a0[1]], [b0[0], y0, b0[1]], [b1[0], y0, b1[1]], [a1[0], y0, a1[1]], [0, -1, 0], c);
      if (inner) quad([a0[0], y0, a0[1]], [b0[0], y0, b0[1]], [b0[0], y1, b0[1]], [a0[0], y1, a0[1]], [-nx, 0, -nz], c);
    }
  }
  // Vertical piers along every edge longer than 3 m: boxes standing `depth` proud of the glass line.
  function piers(step, w, depth, y0, y1, hex) {
    for (const { r, n, nrm } of R) for (let i = 0; i < n; i++) {
      const p = r[i], q = r[(i + 1) % n], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 3) continue;
      const cnt = Math.max(1, Math.round(L / step)), ang = Math.atan2(q[1] - p[1], q[0] - p[0]), [nx, nz] = nrm[i];
      for (let k = 0; k <= cnt; k++) {
        const t = k / cnt, inset = (k === 0 || k === cnt) ? w : 0; // end piers sit just inside the corner
        const s = (t * L + (k === 0 ? inset / 2 : k === cnt ? -inset / 2 : 0)) / L;
        const x = p[0] + (q[0] - p[0]) * s + nx * (depth - 0.3) / 2, z = p[1] + (q[1] - p[1]) * s + nz * (depth - 0.3) / 2;
        parts.push(paint(new THREE.BoxGeometry(w, y1 - y0, depth + 0.3).rotateY(-ang).translate(x, (y0 + y1) / 2, z), hex));
      }
    }
  }

  band(-0.3, 0, base - 0.5, top, COL.glass);                     // the glass line (walls behind are never seen)
  band(-0.3, 0.45, base - 0.5, base + 0.9, COL.base);           // plinth and ground-floor sill
  for (let k = 1; k < N; k++) band(-0.3, 0.3, base + k * FH - 1.0, base + k * FH + 0.9, COL.band); // lintel + slab + sill
  band(-0.3, 0.35, top - 1.0, top + 1.1, COL.band, true);        // top lintel and parapet (inner face seen from above)
  band(-0.3, 0.42, top + 1.1, top + 1.25, COL.dark, true);        // parapet coping
  piers(3.8, 0.35, 0.45, base + 0.9, top - 1.0, COL.wall);
  parts.push(paint(prism(THREE, rings, top - 0.2, top + 0.25), COL.roof)); // flat roof, inside the parapet

  // The hexagon's six corners (outer vertices between two long edges): a hexagonal pier standing above the parapet,
  // and a stair/lift headhouse on the roof behind every other one (inferred, after TT's roof towers in tt.jpg).
  let hk = 0;
  R[0].r.forEach((p, i) => {
    const { r, n, nrm, off } = R[0], q = r[(i + 1) % n], m = r[(i - 1 + n) % n];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 10 || Math.hypot(p[0] - m[0], p[1] - m[1]) < 10) return;
    const [cx, cz] = off(i, 0.25), [ix, iz] = off(i, -7), a = Math.atan2(cz - iz, cx - ix);
    parts.push(paint(new THREE.CylinderGeometry(1.5, 1.6, top + 2.2 - base + 0.5, 6).rotateY(Math.PI / 2 - a).translate(cx, (top + 2.2 + base - 0.5) / 2, cz), COL.band));
    parts.push(paint(new THREE.CylinderGeometry(1.75, 1.75, 0.3, 6).rotateY(Math.PI / 2 - a).translate(cx, top + 2.35, cz), COL.dark));
    if (hk++ % 2 === 0) {
      parts.push(paint(new THREE.BoxGeometry(5, 3.4, 4.5).rotateY(-a).translate(ix, top + 1.7, iz), COL.band));
      parts.push(paint(new THREE.BoxGeometry(5.5, 0.3, 5).rotateY(-a).translate(ix, top + 3.55, iz), COL.dark));
    }
  });

  // Entrance porch at the footprint's one projection (the south notch, its outermost edge): canopy on two columns, steps.
  const o = rings[0];
  let fi = 0; o.forEach((p, i) => { const q = o[(i + 1) % o.length]; if (p[1] + q[1] > o[fi][1] + o[(fi + 1) % o.length][1]) fi = i; });
  const fa = o[fi], fb = o[(fi + 1) % o.length], fx = (fa[0] + fb[0]) / 2, fz = (fa[1] + fb[1]) / 2, fw = Math.hypot(fb[0] - fa[0], fb[1] - fa[1]);
  const [pnx, pnz] = R[0].nrm[fi], pang = Math.atan2(fb[1] - fa[1], fb[0] - fa[0]), PD = 3.6, ch = base + FH + 0.2;
  const at = (g, along, out, y) => g.rotateY(-pang).translate(fx + Math.cos(pang) * along + pnx * out, y, fz + Math.sin(pang) * along + pnz * out);
  parts.push(paint(at(new THREE.BoxGeometry(fw + 2.4, 0.55, PD + 1), 0, PD / 2 - 0.5, ch), COL.band));          // canopy slab
  for (const s of [-1, 1]) parts.push(paint(at(new THREE.CylinderGeometry(0.32, 0.32, ch - base, 10), s * (fw / 2 + 0.4), PD - 0.5, (ch + base) / 2), COL.wall));
  for (let k = 0; k < 3; k++) parts.push(paint(at(new THREE.BoxGeometry(fw + 1.6 - k * 0.4, 0.5, PD + 1.6 - k * 0.5), 0, (PD + 1.6 - k * 0.5) / 2 - 0.5, base - 0.25 + k * 0.17), COL.base)); // steps

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const geo = mergeGeometries([g, ...parts.map(p => { const q = p.index ? p.toNonIndexed() : p; q.deleteAttribute('uv'); q.deleteAttribute('normal'); return q; })]);
  geo.computeVertexNormals(); // non-indexed: flat faces
  return new THREE.Mesh(geo, material);
}

// landmarks/smv.js: SMV · Sir M. Visvesvaraya Block (OSM r20827200), "the Hexagon" (opened 1998). The real OSM
// footprint (a hexagon with a hexagonal central court and six wedge courts round it, and a small entrance projection
// on the south face) is kept exactly. One draw call.
//
// Photos viewed (2026-12-25):
// - collegedunia gallery "smv.jpg" (1366x910, wide-angle, from the road in front of the entrance face, the hexagon's
//   neighbouring faces receding at both ends): three storeys (ground + 2) of cream-yellow render; windows in pairs
//   set deep in the wall, a thin sill ledge under each upper row; a flat white entrance canopy on four square tan
//   columns over steps and a terracotta-tiled landing; potted greenery along the whole parapet; on the roof over the
//   entrance a steel-framed sign, red "VIT" on a white board over a long white board with "VELLORE INSTITUTE OF
//   TECHNOLOGY" in blue.
// - Esri World Imagery (looked at only): pale grey flat roofs; the porch roof and steps on the south projection.
// - vit.ac.in SMV page (text): lists Ground to Third floor. The photographed face shows three storeys, so the fourth
//   level is not modelled (it may be a part of the plan the photo does not show): an open question.
// Inferred (no photo): the other five faces and the courtyards (same window rhythm), the roof (plain), the sign's
//   frame and depth, greenery only on the three faces the photo shows.
import { prism } from './kit.js';
import { signRects } from './signs.js';

const COL = {
  wall: '#eadbb2',   // cream-yellow render (smv.jpg, overcast and warm-graded, so the tone is approximate)
  ledge: '#d9c79b',  // sill ledges, a shade darker (photo: they read as a darker line)
  reveal: '#dccb9f', // the deep window reveals
  frame: '#f1ede4',  // window frames
  glass: '#4e5b66',  // = palette.glass (night windows)
  base: '#a89a82', roof: '#c9c4b8', coping: '#efe7d2', canopy: '#f2ebd8', column: '#c4946a', landing: '#9e5544',
  steps: '#c7bba5', door: '#2b2a28', green: '#5d7a38', green2: '#6f8a3e', pot: '#c8bfae', sign: '#f4f4f0',
  red: '#c0262d', blue: '#2d4f9a', steel: '#7d8287',
};
const N = 3, FH = 3.8, SILL = 1.0, HEAD = 2.45, REC = 0.38, PITCH = 3.5, OPEN = 2.3; // storeys (photo), window pairs

export default function smv({ THREE, building, paint, mergeGeometries, material, palette }) {
  const { rings, base } = building, top = base + N * FH, GLASS = palette?.glass || COL.glass;
  const parts = [], pos = [], col = [], add = (g, c) => parts.push(paint(g.index ? g.toNonIndexed() : g, c));
  const cache = {}, K = hex => (cache[hex] ||= new THREE.Color(hex));
  function quad(A, B, Cc, D, n, hex) {
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = Cc[0] - A[0], vy = Cc[1] - A[1], vz = Cc[2] - A[2];
    const ok = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] >= 0, k = K(hex);
    for (const p of ok ? [A, B, Cc, A, Cc, D] : [A, Cc, B, A, D, Cc]) { pos.push(...p); col.push(k.r, k.g, k.b); }
  }
  const inside = (x, z) => rings.reduce((c, r) => {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if ((r[i][1] > z) !== (r[j][1] > z) && x < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    return c;
  }, false);
  const edges = rings.map((r, ri) => r.map((a, i) => {
    const b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6, t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    let n = [t[1], -t[0]];
    if (inside((a[0] + b[0]) / 2 + n[0] * 0.05, (a[1] + b[1]) / 2 + n[1] * 0.05)) n = [-n[0], -n[1]];
    return { ri, i, a, b, L, t, n };
  }));
  const P = (e, s, y, off) => [e.a[0] + e.t[0] * s + e.n[0] * off, y, e.a[1] + e.t[1] * s + e.n[1] * off];
  const face = (e, s0, s1, ya, yb, off, hex) => quad(P(e, s0, ya, off), P(e, s1, ya, off), P(e, s1, yb, off), P(e, s0, yb, off), [e.n[0], 0, e.n[1]], hex);
  const ebox = (e, s0, s1, t0, t1, ya, yb, hex) => {
    const s = (s0 + s1) / 2, t = (t0 + t1) / 2;
    add(new THREE.BoxGeometry(s1 - s0, yb - ya, t1 - t0).rotateY(Math.atan2(-e.t[1], e.t[0]))
      .translate(e.a[0] + e.t[0] * s + e.n[0] * t, (ya + yb) / 2, e.a[1] + e.t[1] * s + e.n[1] * t), hex);
  };
  const O = edges[0];
  // the entrance face: the outer edge furthest south (the front of the small projection)
  const front = O.slice().sort((e, f) => (f.a[1] + f.b[1]) - (e.a[1] + e.b[1]))[0];
  const south = new Set(O.filter(e => e.n[1] > 0.4)); // the faces the photo shows: the south front and its neighbours

  // ---- facades: per edge and storey, wall pieces round deep openings, each opening a pair of windows (a wall-colour
  // pier between them), white frames on the glass. Courtyards get the same rhythm with shallower reveals.
  for (const r of edges) for (const e of r) {
    if (e.L < 0.3) continue;
    const inner = e.ri > 0, rec = inner ? 0.2 : REC;
    for (let k = 0; k < N; k++) {
      const y0 = base + k * FH, ya = y0 + SILL, yb = y0 + HEAD, y1 = y0 + FH, yLow = k ? y0 : base - 0.5;
      const isEntry = e === front && k === 0;
      const nW = e.L < 3 ? 0 : Math.max(1, Math.floor((e.L - 1.0) / PITCH));
      if (!nW || isEntry) { face(e, 0, e.L, yLow, y1, 0, COL.wall); continue; }
      const w = Math.min(OPEN, e.L - 1.2), at = [];
      for (let j = 0; j < nW; j++) at.push(e.L / 2 + (j - (nW - 1) / 2) * PITCH);
      face(e, 0, e.L, yLow, ya, 0, COL.wall); face(e, 0, e.L, yb, y1, 0, COL.wall);
      face(e, 0, e.L, ya, yb, -rec, GLASS);
      quad(P(e, 0, ya, 0), P(e, e.L, ya, 0), P(e, e.L, ya, -rec), P(e, 0, ya, -rec), [0, 1, 0], COL.reveal);
      quad(P(e, 0, yb, 0), P(e, e.L, yb, 0), P(e, e.L, yb, -rec), P(e, 0, yb, -rec), [0, -1, 0], COL.reveal);
      let s = 0;
      for (const c of at) {
        const sa = c - w / 2, sb = c + w / 2;
        face(e, s, sa, ya, yb, 0, COL.wall);
        quad(P(e, sa, ya, 0), P(e, sa, yb, 0), P(e, sa, yb, -rec), P(e, sa, ya, -rec), [e.t[0], 0, e.t[1]], COL.reveal);
        quad(P(e, sb, ya, 0), P(e, sb, yb, 0), P(e, sb, yb, -rec), P(e, sb, ya, -rec), [-e.t[0], 0, -e.t[1]], COL.reveal);
        face(e, c - 0.14, c + 0.14, ya, yb, -rec + 0.12, COL.wall);                   // the pier between the pair
        for (const d of [-w / 4 - 0.07, w / 4 + 0.07]) face(e, c + d - 0.03, c + d + 0.03, ya, yb, -rec + 0.02, COL.frame); // mullions
        s = sb;
      }
      face(e, s, e.L, ya, yb, 0, COL.wall);
      if (!inner && k > 0 && e.L > 3) ebox(e, 0.3, e.L - 0.3, -0.05, 0.16, ya - 0.14, ya, COL.ledge); // sill ledge (photo)
    }
  }

  // ---- plinth (flush: the interiors' doorways stand on the footprint line), roof, parapet with coping
  add(prism(THREE, rings, base - 0.6, base + 0.04), COL.base);
  add(prism(THREE, rings, top - 0.2, top), COL.roof);
  for (const r of edges) for (const e of r) {
    if (e.L < 0.05) continue;
    ebox(e, 0, e.L, -0.25, 0, top, top + 1.0, COL.wall);
    ebox(e, -0.05, e.L + 0.05, -0.3, 0.08, top + 1.0, top + 1.1, COL.coping);
    if (e.ri === 0) ebox(e, 0, e.L, 0, 0.1, top - 0.35, top, COL.coping); // the roof-line band (photo: a thin lip)
  }
  // potted greenery behind the parapet along the photographed faces: irregular shrub masses in a row of planters
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const e of south) {
    if (e.L < 6) continue;
    ebox(e, 0.4, e.L - 0.4, -1.1, -0.35, top, top + 0.55, COL.pot);
    for (let s = 0.6; s < e.L - 1.2; s += 1.4 + rnd() * 0.8) {
      const w = 0.8 + rnd() * 0.9, h = 0.5 + rnd() * 0.9;
      ebox(e, s, Math.min(e.L - 0.5, s + w), -1.05, -0.35, top + 0.55, top + 0.55 + h, rnd() < 0.5 ? COL.green : COL.green2);
    }
  }

  // ---- the entrance on the south projection: flat canopy on four square tan columns, steps, a tiled landing
  {
    const e = front, L = e.L, c = L / 2, CW = 14, CD = 5.2, ct = base + FH + 0.6;
    ebox(e, c - CW / 2, c + CW / 2, -0.2, CD, ct, ct + 0.75, COL.canopy);                 // canopy slab and fascia
    ebox(e, c - CW / 2 + 0.2, c + CW / 2 - 0.2, 0, CD - 0.2, ct - 0.18, ct, COL.coping); // soffit lip
    for (const s of [c - 4.6, c - 2.2, c + 2.2, c + 4.6]) ebox(e, s - 0.35, s + 0.35, CD - 1.3, CD - 0.6, base - 0.3, ct, COL.column);
    for (let k = 0; k < 4; k++) ebox(e, c - 4.0 + k * 0.1, c + 4.0 - k * 0.1, 0.02, 2.6 - k * 0.45, base - 0.4, base + 0.08 + k * 0.16, k ? COL.steps : COL.landing);
    ebox(e, c - 2.6, c + 2.6, -0.02, 0.04, base + 0.6, base + 3.2, COL.door);              // the dark doorway behind
    ebox(e, -0.2, L + 0.2, 0, 0.12, base + FH - 0.4, base + FH - 0.1, COL.coping);         // a lintel band over the lobby
  }
  // ---- the roof sign over the entrance: red "VIT" on a white board above "VELLORE INSTITUTE OF TECHNOLOGY" in blue
  {
    const e = front, c = e.L / 2, t0 = -5.4, y0 = top + 1.5, W1 = 17.2, W2 = 3.6; // over the main roof, behind the lobby
    const dir = Math.sign(e.t[0] * e.n[1] - e.t[1] * e.n[0]) || 1; // +1 when s runs to the right of someone facing the sign
    for (const s of [c - 7.8, c - 2.6, c + 2.6, c + 7.8]) ebox(e, s - 0.06, s + 0.06, t0 - 0.5, t0 - 0.38, top, y0 + 1.25, COL.steel);
    for (const s of [c - 1.2, c + 1.2]) ebox(e, s - 0.06, s + 0.06, t0 - 0.5, t0 - 0.38, top, y0 + 2.5, COL.steel);
    ebox(e, c - W1 / 2, c + W1 / 2, t0 - 0.12, t0, y0 + 0.2, y0 + 1.25, COL.sign);
    ebox(e, c - W2 / 2, c + W2 / 2, t0 - 0.12, t0, y0 + 1.35, y0 + 2.55, COL.sign);
    for (const [s0, ya, s1, yb] of signRects('VELLORE INSTITUTE OF TECHNOLOGY', 0.62)) face(e, c + dir * s0, c + dir * s1, y0 + 0.42 + ya, y0 + 0.42 + yb, t0 + 0.02, COL.blue);
    for (const [s0, ya, s1, yb] of signRects('VIT', 0.9)) face(e, c + dir * s0, c + dir * s1, y0 + 1.5 + ya, y0 + 1.5 + yb, t0 + 0.02, COL.red);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const geo = mergeGeometries([g, ...parts.map(p => { p.deleteAttribute('uv'); if (p.attributes.normal) p.deleteAttribute('normal'); return p; })]);
  geo.computeVertexNormals(); // non-indexed: flat faces
  return new THREE.Mesh(geo, material);
}

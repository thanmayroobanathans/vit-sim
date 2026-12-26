// landmarks/sjt.js: SJT · Silver Jubilee Tower (OSM r20995799), VIT Vellore's largest academic block (opened 2009),
// plus its porte-cochère (`porch`, registered for the Microsoft footprint ms648 that stands in front of the NW face).
//
// Photos viewed (2026-12-24) and what each one set:
// - collegedunia gallery "sjt.jpg" (900x599, from the approach road, NW): cream punched windows in a regular grid, a
//   grey-clad central bay under the bronze "SILVER JUBILEE TOWER" lettering, white beam-and-slat pergolas over the
//   wing ends and along the roof edge, a dark grey flat porte-cochère on columns at the foot of the bay.
// - collegedunia "AcademicBlock1.jpg" (4000x3000, from the lawn with the LED screen, W of the porch): the clad bay in
//   detail: light grey tile cladding over storeys 1-7 with a darker grey inverted-U frame round a cream panel, the
//   letters on the top storey above it, white window frames with a mullion, the porch's deep panelled fascia.
// - vit.ac.in "Silver Jubilee Tower" page (text): ground + 8 floors (G01.., up to "eighth floor").
// - vit.ac.in solar photo with a GPS stamp "SJT" (refs/img 020): roof covered in tilted blue PV arrays on concrete
//   blocks, cream stair/lift headrooms with louvred doors, a cream parapet.
// - Esri World Imagery (looked at only, nothing copied): the porch is the dark grey square ms648 at the NW face, the
//   central court is roofed by a terracotta hip roof, PV fields on four roof areas, white pergola grids at the wing
//   ends and along the NW edge.
// Inferred (no photo): the NE, SE and SW faces (same window grid as the NW face), the courtyard walls (painted window
// bands), headroom positions, the exact pergola spans, the porch's column count (4 + 2 at the wall) and the "25"
// monument under it (seen in AcademicBlock1, placed by eye).
//
// The plan is the OSM footprint (outer ring + 4 light wells/courts), unchanged. Facades are quads straight along
// every ring edge; windows are real recesses (glass 0.22 m back, white reveals as frames). One merged geometry, the
// shared material: 1 draw call each for the tower and the porch.
import { prism } from './kit.js';
import { signRects } from './signs.js';

const C = {
  wall: '#e9dfc1',   // cream render: sjt.jpg (sunlit, warm) vs AcademicBlock1 (shade, cool), taken between the two
  clad: '#b3b6b6',   // light grey tile cladding of the central bay (AcademicBlock1)
  frame: '#6f767c',  // the darker grey inverted-U frame on the bay (AcademicBlock1)
  win: '#ecebe4',    // white aluminium window frames and reveals
  plinth: '#9c9384', roof: '#cdbda2', coping: '#f1ece0', pergola: '#f2efe6', head: '#e3d9bf', louvre: '#5f625f',
  letters: '#3b3329', pv: '#2c3a63', pvFrame: '#b9bdc1', hip: '#c27b5f', ladder: '#3a3d40',
};
const FH = 3.6, N = 9, SILL = 0.95, HEAD = 2.45, REC = 0.22, PITCH = 3.0, WIN = 1.8; // storey, storeys, window
const ROT = -38 * Math.PI / 180; // the plan's grid: u along the NW face (toward NE), v across it (toward SE)

export default function build({ THREE, building, palette, paint, mergeGeometries, material }) {
  const GLASS = palette.glass; // exactly palette.glass: day reflections and lit windows at night (look.js)
  const { rings, base } = building, y0 = base, roofY = y0 + N * FH, parTop = roofY + 1.2;
  const parts = [], pos = [], col = [];
  const add = (g, c) => parts.push(paint(g.index ? g.toNonIndexed() : g, c));
  const rgb = {}, cOf = hex => (rgb[hex] ||= new THREE.Color(hex));
  // a quad whose front faces `n` (the shared material culls back faces)
  function quad(A, B, Cc, D, n, hex) {
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2], vx = Cc[0] - A[0], vy = Cc[1] - A[1], vz = Cc[2] - A[2];
    const ok = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] >= 0, k = cOf(hex);
    for (const p of ok ? [A, B, Cc, A, Cc, D] : [A, Cc, B, A, D, Cc]) { pos.push(...p); col.push(k.r, k.g, k.b); }
  }
  const inside = (x, z) => rings.reduce((c, r) => {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if ((r[i][1] > z) !== (r[j][1] > z) && x < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    return c;
  }, false);
  // every edge with its tangent and outward (into the air) normal
  const edges = rings.map((r, ri) => r.map((a, i) => {
    const b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6, t = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    let n = [t[1], -t[0]];
    const mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
    if (inside(mx + n[0] * 0.05, mz + n[1] * 0.05)) n = [-n[0], -n[1]];
    return { ri, i, a, b, L, t, n };
  }));
  const P = (e, s, y, off) => [e.a[0] + e.t[0] * s + e.n[0] * off, y, e.a[1] + e.t[1] * s + e.n[1] * off];
  const face = (e, s0, s1, ya, yb, off, hex) => quad(P(e, s0, ya, off), P(e, s1, ya, off), P(e, s1, yb, off), P(e, s0, yb, off), [e.n[0], 0, e.n[1]], hex);
  const ebox = (e, s0, s1, t0, t1, ya, yb, hex) => { // a box on an edge: s along it, t outward, world y
    const s = (s0 + s1) / 2, t = (t0 + t1) / 2;
    add(new THREE.BoxGeometry(s1 - s0, yb - ya, t1 - t0).rotateY(Math.atan2(-e.t[1], e.t[0]))
      .translate(e.a[0] + e.t[0] * s + e.n[0] * t, (ya + yb) / 2, e.a[1] + e.t[1] * s + e.n[1] * t), hex);
  };
  const O = edges[0];
  // The NW face's projecting centre bay (OSM edge 6, 12.9 m) carries the cladding and the name; its returns are 5 and 7.
  // Found by shape, not index: the outer edge facing NW that stands furthest out.
  const nw = [Math.cos(ROT - Math.PI / 2), Math.sin(ROT - Math.PI / 2)];
  const bay = O.filter(e => e.L > 10 && e.n[0] * nw[0] + e.n[1] * nw[1] > 0.95)
    .sort((e, f) => (e.a[0] * nw[0] + e.a[1] * nw[1]) - (f.a[0] * nw[0] + f.a[1] * nw[1])).pop();
  const bayRet = new Set([O[(bay.i - 1 + O.length) % O.length], O[(bay.i + 1) % O.length]]);

  // wall colour of a piece of edge e, storey k, s in [s0, s1]: cream, or the clad bay (grey over storeys 1-7)
  const wallCol = (e, k) => ((e === bay || bayRet.has(e)) && k >= 1 && k <= 7 ? C.clad : C.wall);

  // ---- outer facades: per edge and storey, spandrel + head band + piers, recessed glass, white reveals, a mullion
  let windows = 0;
  for (const e of O) {
    if (e.L < 0.3) continue;
    for (let k = 0; k < N; k++) {
      const yb0 = y0 + k * FH, ya = yb0 + SILL, yb = yb0 + HEAD, y1 = yb0 + FH, wc = wallCol(e, k);
      const signRow = e === bay && k === N - 1; // the lettering takes the top storey of the bay
      const nW = e.L < 2.6 || signRow ? 0 : Math.max(1, Math.floor((e.L - 0.9) / PITCH));
      if (!nW) { face(e, 0, e.L, yb0 - (k ? 0 : 0.6), y1, 0, wc); continue; }
      const w = Math.min(WIN, e.L - 1.0), at = [];
      for (let j = 0; j < nW; j++) at.push(e.L / 2 + (j - (nW - 1) / 2) * PITCH);
      face(e, 0, e.L, yb0 - (k ? 0 : 0.6), ya, 0, wc); face(e, 0, e.L, yb, y1, 0, wc);
      face(e, 0, e.L, ya, yb, -REC, GLASS);
      quad(P(e, 0, ya, 0), P(e, e.L, ya, 0), P(e, e.L, ya, -REC), P(e, 0, ya, -REC), [0, 1, 0], C.win);   // sill
      quad(P(e, 0, yb, 0), P(e, e.L, yb, 0), P(e, e.L, yb, -REC), P(e, 0, yb, -REC), [0, -1, 0], C.win);  // head
      let s = 0;
      for (const c of at) {
        const sa = c - w / 2, sb = c + w / 2;
        face(e, s, sa, ya, yb, 0, wc);
        quad(P(e, sa, ya, 0), P(e, sa, yb, 0), P(e, sa, yb, -REC), P(e, sa, ya, -REC), [e.t[0], 0, e.t[1]], C.win);
        quad(P(e, sb, ya, 0), P(e, sb, yb, 0), P(e, sb, yb, -REC), P(e, sb, ya, -REC), [-e.t[0], 0, -e.t[1]], C.win);
        face(e, c - 0.04, c + 0.04, ya, yb, -REC + 0.02, C.win);                                         // mullion
        s = sb; windows++;
      }
      face(e, s, e.L, ya, yb, 0, wc);
    }
  }
  // ---- courtyard walls (seen from above and through the slots): plain cream with a painted window band per storey
  for (const r of edges.slice(1)) for (const e of r) {
    if (e.L < 0.3) continue;
    face(e, 0, e.L, y0 - 0.5, roofY, 0, C.wall);
    if (e.L > 2) for (let k = 0; k < N; k++) face(e, 0.5, e.L - 0.5, y0 + k * FH + SILL, y0 + k * FH + HEAD, 0.03, GLASS);
  }

  // ---- the clad bay: the darker inverted-U frame round a cream panel (AcademicBlock1), the name on the top storey
  {
    const e = bay, L = e.L, legs = [[L / 2 - 3.4, L / 2 - 2.6], [L / 2 + 2.6, L / 2 + 3.4]], top = y0 + 7 * FH - 0.8;
    for (const [a, b] of legs) ebox(e, a, b, -0.05, 0.14, y0 + FH + 1.4, top + 1.0, C.frame);
    ebox(e, legs[0][0], legs[1][1], -0.05, 0.14, top, top + 1.0, C.frame);
    face(e, legs[0][1], legs[1][0], y0 + 2 * FH, top, 0.02, C.wall); // the cream panel inside the frame
    // re-open the panel's windows over the cream (the panel quad sits 2 cm proud of the clad piers, not the glass)
    for (let k = 2; k < 7; k++) {
      const ya = y0 + k * FH + SILL, yb = y0 + k * FH + HEAD, nW = Math.max(1, Math.floor((L - 0.9) / PITCH));
      for (let j = 0; j < nW; j++) {
        const c = L / 2 + (j - (nW - 1) / 2) * PITCH;
        if (c - WIN / 2 > legs[0][1] - 0.01 && c + WIN / 2 < legs[1][0] + 0.01) face(e, c - WIN / 2 - 0.08, c + WIN / 2 + 0.08, ya - 0.08, yb + 0.08, 0.03, C.win), face(e, c - WIN / 2, c + WIN / 2, ya, yb, 0.04, GLASS);
      }
    }
    const yS = y0 + (N - 1) * FH + 1.0; // "SILVER JUBILEE TOWER", bronze letters 0.75 m tall on the top storey
    const dir = Math.sign(e.t[0] * e.n[1] - e.t[1] * e.n[0]) || 1; // +1 when s runs to the right of someone facing the wall
    for (const [s0, ya, s1, yb] of signRects('SILVER JUBILEE TOWER', 0.75)) face(e, L / 2 + dir * s0, L / 2 + dir * s1, yS + ya, yS + yb, 0.04, C.letters);
  }

  // ---- plinth (flush, so the interiors' dark doorways on the footprint line stay in front), roof, parapet
  add(prism(THREE, rings, y0 - 0.6, y0 + 0.05), C.plinth);
  add(prism(THREE, rings, roofY - 0.25, roofY), C.roof);
  for (const r of edges) for (const e of r) {
    if (e.L < 0.05) continue;
    ebox(e, 0, e.L, -0.22, 0, roofY, parTop, C.wall);                 // parapet, its face on the wall line
    ebox(e, -0.04, e.L + 0.04, -0.28, 0.06, parTop, parTop + 0.08, C.coping);
    if (e.ri === 0) ebox(e, 0, e.L, 0, 0.08, roofY - 0.55, roofY - 0.25, C.coping); // slab-edge band under the parapet
  }

  // ---- pergolas (photos + imagery): white beam-and-slat frames 2.7 m over the roof, cantilevered 1.4 m past the
  // facade, over the wing ends (outer edges with both corners convex) and along the NW face
  const convex = (r, i) => { const e0 = r[(i - 1 + r.length) % r.length], e1 = r[i]; return e0.t[0] * e1.t[1] - e0.t[1] * e1.t[0]; };
  const sgn = Math.sign(O.reduce((s, e) => s + convex(O, e.i), 0)); // the turn sign of a convex corner on this ring
  for (const e of O) {
    if (e.L < 9) continue;
    const ends = convex(O, e.i) * sgn > 0 && convex(O, (e.i + 1) % O.length) * sgn > 0;
    const faceNW = e.n[0] * nw[0] + e.n[1] * nw[1] > 0.95;
    if (!ends && !faceNW) continue;
    const yP = parTop + 1.5, out = 1.4, inn = -3.6, s0 = 0.4, s1 = e.L - 0.4;
    ebox(e, s0, s1, out - 0.25, out, yP, yP + 0.45, C.pergola);       // edge beam
    ebox(e, s0, s1, inn, inn + 0.3, yP, yP + 0.45, C.pergola);       // back beam
    for (let s = s0 + 0.3; s < s1; s += 0.9) ebox(e, s - 0.07, s + 0.07, inn, out, yP + 0.45, yP + 0.7, C.pergola); // slats
    for (let s = s0 + 0.2; s < s1; s += Math.max(3, (s1 - s0 - 0.4) / Math.round((s1 - s0) / 4.5))) ebox(e, s, s + 0.35, inn + 0.02, inn + 0.32, roofY, yP, C.pergola); // posts
  }

  // ---- roof furniture in the plan's grid (u along the NW face, v across): PV fields, headrooms, the court's hip roof
  const cR = Math.cos(ROT), sR = Math.sin(ROT), W = (u, v) => [u * cR - v * sR, u * sR + v * cR]; // (u, v) -> (x, z)
  const free = (u, v, m) => [[0, 0], [m, m], [-m, m], [m, -m], [-m, -m]].every(([du, dv]) => { const [x, z] = W(u + du, v + dv); return inside(x, z); });
  const atUV = (g, u, v, y) => { const [x, z] = W(u, v); return g.rotateY(-ROT).translate(x, y, z); };
  // PV fields (imagery: N wing, W wing, SE wing, S wing): rows 1.9 m apart, each a tilted plane with a lit front edge
  for (const [ua, ub, va, vb] of [[1117, 1143, 963, 985], [1071, 1090, 964, 988], [1097, 1141, 1009, 1037], [1078, 1093, 1000, 1030]]) {
    for (let v = va; v < vb; v += 1.9) {
      let run = null;
      for (let u = ua; u <= ub + 0.01; u += 1) {
        const ok = u < ub && free(u + 0.5, v + 0.6, 1.4);
        if (ok && run === null) run = u;
        if (!ok && run !== null) {
          if (u - run >= 3) {
            const g = new THREE.PlaneGeometry(u - run, 1.25).rotateX(-Math.PI / 2 + 0.2);
            add(atUV(g.translate((run + u) / 2, 0, v + 0.62), 0, 0, roofY + 0.75), C.pv);
            add(atUV(new THREE.BoxGeometry(u - run, 0.35, 0.3).translate((run + u) / 2, 0, v + 1.15), 0, 0, roofY + 0.18), C.pvFrame); // blocks + rail
          }
          run = null;
        }
      }
    }
  }
  // stair / lift headrooms (020: cream boxes with a dark louvred door and a steel ladder), where they fit
  for (const [u, v] of [[1093, 977], [1123, 990], [1086, 1003], [1121, 1004], [1106, 975], [1100, 1040]]) {
    if (!free(u, v, 3.2)) continue;
    add(atUV(new THREE.BoxGeometry(6, 4.2, 4.5), u, v, roofY + 2.1), C.head);
    add(atUV(new THREE.BoxGeometry(6.4, 0.2, 4.9), u, v, roofY + 4.3), C.coping);
    add(atUV(new THREE.BoxGeometry(1.4, 2.3, 0.06), u - 1.5, v + 2.27, roofY + 1.15), C.louvre);
    add(atUV(new THREE.BoxGeometry(0.5, 4.4, 0.12), u + 2.0, v + 2.35, roofY + 2.2), C.ladder);
  }
  // the central court (ring with the largest area among the holes) is roofed by a low terracotta hip (imagery)
  {
    const area = r => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
    const court = rings.slice(1).sort((a, b) => area(b) - area(a))[0];
    if (court) {
      const uv = court.map(([x, z]) => [x * cR + z * sR, -x * sR + z * cR]);
      const u0 = Math.min(...uv.map(p => p[0])), u1 = Math.max(...uv.map(p => p[0])), v0 = Math.min(...uv.map(p => p[1])), v1 = Math.max(...uv.map(p => p[1]));
      const hip = new THREE.CylinderGeometry(0.55, Math.SQRT2, 1, 4, 1).rotateY(Math.PI / 4).scale((u1 - u0) / 2 + 0.6, 3.2, (v1 - v0) / 2 + 0.6);
      add(atUV(hip, (u0 + u1) / 2, (v0 + v1) / 2, roofY - FH + 1.6), C.hip);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const geo = mergeGeometries([g, ...parts.map(p => { p.deleteAttribute('uv'); if (p.attributes.normal) p.deleteAttribute('normal'); return p; })]);
  geo.computeVertexNormals(); // non-indexed: every face stays flat
  const mesh = new THREE.Mesh(geo, material);
  mesh.userData.windows = windows;
  return mesh;
}

// The porte-cochère at the foot of the clad bay (Microsoft footprint ms648, 14.5 x 15 m). Photos: a flat canopy with
// a deep dark grey panelled fascia, a darker soffit, square grey-clad columns, the drive running through it; the
// "25" (silver jubilee) monument, a dark granite slab, under its west side. Heights inferred (fascia top ~6.6 m).
export function porch({ THREE, building, paint, mergeGeometries, material, colliders = null }) {
  const r = building.rings[0], y0 = building.base, parts = [], add = (g, c) => parts.push(paint(g.index ? g.toNonIndexed() : g, c));
  building.open = true; // an open canopy: its footprint does not block (player.js, balls.js); its columns do (below)
  // the back edge is the one nearest the tower (SJT's centre, from the OSM footprint): u along it, v away from it
  const sjt = [1486, 104];
  const es = r.map((a, i) => { const b = r[(i + 1) % r.length]; return { a, b, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] }; });
  const back = es.sort((e, f) => Math.hypot(e.m[0] - sjt[0], e.m[1] - sjt[1]) - Math.hypot(f.m[0] - sjt[0], f.m[1] - sjt[1]))[0];
  const L = Math.hypot(back.b[0] - back.a[0], back.b[1] - back.a[1]), t = [(back.b[0] - back.a[0]) / L, (back.b[1] - back.a[1]) / L];
  let n = [t[1], -t[0]]; const cx = r.reduce((s, p) => s + p[0], 0) / r.length, cz = r.reduce((s, p) => s + p[1], 0) / r.length;
  if ((cx - back.m[0]) * n[0] + (cz - back.m[1]) * n[1] < 0) n = [-n[0], -n[1]];
  const D = Math.max(...r.map(p => (p[0] - back.a[0]) * n[0] + (p[1] - back.a[1]) * n[1]));
  const box = (u0, u1, v0, v1, ya, yb, c) => add(new THREE.BoxGeometry(u1 - u0, yb - ya, v1 - v0).rotateY(Math.atan2(-t[1], t[0]))
    .translate(back.a[0] + t[0] * (u0 + u1) / 2 + n[0] * (v0 + v1) / 2, y0 + (ya + yb) / 2, back.a[1] + t[1] * (u0 + u1) / 2 + n[1] * (v0 + v1) / 2), c);
  const FAS = '#4b5155', SOF = '#2f3437', COLM = '#9da2a5', JOINT = '#3a3f42';
  const top = 6.6, fas = 1.5;
  box(-0.4, L + 0.4, -0.6, D + 0.4, top - fas, top, FAS);               // canopy with its deep fascia
  box(-0.3, L + 0.3, -0.5, D + 0.3, top - fas - 0.25, top - fas, SOF);  // soffit / beam line
  for (let u = 1.2; u < L; u += 2.4) box(u - 0.04, u + 0.04, D + 0.39, D + 0.44, top - fas + 0.05, top - 0.05, JOINT); // panel joints, front
  for (let v = 1.2; v < D; v += 2.4) for (const u of [-0.44, L + 0.39]) box(u, u + 0.05, v - 0.04, v + 0.04, top - fas + 0.05, top - 0.05, JOINT);
  box(0.5, L - 0.5, 1.0, D - 0.5, top, top + 0.12, '#5a6064');         // roof deck, a step up behind the fascia
  for (const [u, v] of [[0.6, D - 0.6], [L - 0.6, D - 0.6], [0.6, D * 0.45], [L - 0.6, D * 0.45], [0.6, 0.9], [L - 0.6, 0.9]])
  { box(u - 0.4, u + 0.4, v - 0.4, v + 0.4, -0.3, top - fas - 0.25, COLM); // square clad columns
    colliders?.box({ x: back.a[0] + t[0] * u + n[0] * v, z: back.a[1] + t[1] * u + n[1] * v, hx: 0.4, hz: 0.4, yaw: Math.atan2(t[1], t[0]), tag: 'sjt porch column' }); }
  colliders?.box({ x: back.a[0] + t[0] * 2.25 + n[0] * (D - 2.9), z: back.a[1] + t[1] * 2.25 + n[1] * (D - 2.9), hx: 0.65, hz: 0.3, yaw: Math.atan2(t[1], t[0]), tag: 'sjt 25 monument' });
  // the "25" monument: a dark granite slab with the numerals in steel, under the west side
  box(1.6, 2.9, D - 3.2, D - 2.6, -0.3, 2.6, '#26282a');
  const geo = mergeGeometries(parts.map(p => { p.deleteAttribute('uv'); p.deleteAttribute('normal'); return p; }));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

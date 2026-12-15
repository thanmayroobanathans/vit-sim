// landmarks/sjt.js: SJT · Silver Jubilee Tower (OSM r20995799), VIT Vellore. VIT's largest academic block.
//
// UNVERIFIED: no photo of SJT itself could be viewed (Wikimedia rate-limited this machine; vit.ac.in and Mapillary
// are blocked). This is the brief's fallback: a restrained VIT academic-block treatment over the real OSM footprint.
// Campus vocabulary from the photos that were viewed (none of them SJT):
// - "Tower View.jpg" (Commons): VIT blocks in cream/white with brick-red vertical strips, grid of storey bands and
//   piers, ground floors on pilotis -> CREAM, PIER, RED below.
// - "Vituniversity.jpg" (Commons, main-gate plaza): light grey-white stone towers with deep slot openings -> PLINTH.
// Inferred (no photo): 9 storeys (OSM building:levels 9, h 33.9 m: G+8 at 3.6 m plus a 1.5 m parapet), ribbon glazing
// between storey bands, piers every ~3.6 m, terracotta corner pilasters, the entrance canopy on the long south-west
// face (along the road to SJT Ground), a column arcade at ground level, roof plant rooms.
//
// The plan is the OSM footprint (outer ring + 4 courtyards / light wells), unchanged. Everything is offset from the
// rings, so the facade follows every step of the plan. One merged geometry, the shared material: 1 draw call.
import { prism } from './kit.js';

const CREAM = '#ece2cf', PIER = '#f4eee2', RED = '#b4573d', PLINTH = '#b9b0a2', ROOF = '#b3a998', SOFFIT = '#8f877a';
const FH = 3.6, N = 9, GLASS_IN = 0.7, ARCADE = 1.8, BAY = 3.6; // storey height, storeys, glass recess, ground-floor setback, pier spacing

export default function build({ THREE, building, palette, paint, mergeGeometries, material }) {
  const GLASS = palette.glass; // near palette.glass so a future night-window glow can find it
  const { rings, base, h } = building, y0 = base, H = Math.max(h, N * FH + 1);
  const parts = [], add = (g, c) => parts.push(paint(g.index ? g.toNonIndexed() : g, c));

  // Outward normal of edge a->b (outer ring CCW, holes CW, as buildings.js assumes) and a miter offset toward the solid.
  const out = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1; return [dz / L, -dx / L]; };
  const inset = (r, d) => r.map((p, i) => {
    const n1 = out(r[(i - 1 + r.length) % r.length], p), n2 = out(p, r[(i + 1) % r.length]);
    let mx = n1[0] + n2[0], mz = n1[1] + n2[1]; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = d / Math.max(0.5, mx * n1[0] + mz * n1[1]);
    return [p[0] - mx * k, p[1] - mz * k];
  });
  const slab = (d, ya, yb, c) => add(prism(THREE, rings.map(r => inset(r, d)), ya, yb), c);
  // A box on edge a->b: s along the edge (m from a), t across (+ = outward), y in world metres.
  const edgeBox = (a, b, s0, s1, t0, t1, ya, yb, c) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, [nx, nz] = out(a, b);
    const s = (s0 + s1) / 2, t = (t0 + t1) / 2;
    add(new THREE.BoxGeometry(s1 - s0, yb - ya, t1 - t0).rotateY(Math.atan2(-uz, ux))
      .translate(a[0] + ux * s + nx * t, (ya + yb) / 2, a[1] + uz * s + nz * t), c);
  };

  const roofY = y0 + H - 0.9, topBand = y0 + N * FH - 0.25;
  slab(-0.3, y0 - 0.5, y0 + 0.45, PLINTH);                       // plinth, sunk below the pad
  slab(ARCADE, y0 + 0.4, y0 + FH, GLASS);                         // ground storey set back behind a column arcade
  slab(GLASS_IN, y0 + FH - 0.3, topBand + 0.1, GLASS);            // recessed glazing behind the grid
  for (let k = 1; k < N; k++) slab(0, y0 + k * FH - 0.25, y0 + k * FH + 0.85, CREAM); // storey bands (slab + spandrel)
  slab(0, topBand, roofY, CREAM);                                 // top band, solid to the roof
  slab(0.3, roofY, roofY + 0.06, ROOF);                           // roof deck
  slab(-0.35, roofY - 0.55, roofY - 0.1, PIER);                   // projecting cornice

  rings.forEach((r, ri) => r.forEach((a, i) => {
    const b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.3) return;
    edgeBox(a, b, 0, L, -0.25, 0.04, roofY, y0 + H, CREAM);      // parapet
    if (L < 1.5) return;
    // piers: centred bays, plus one at each end so corners read solid
    const n = Math.floor((L - 0.8) / BAY), o = (L - n * BAY) / 2, at = [];
    for (let j = 0; j <= n; j++) at.push(o + j * BAY);
    if (o > 1.0) at.push(0.3, L - 0.3);
    for (const s of at) edgeBox(a, b, s - 0.2, s + 0.2, -GLASS_IN - 0.05, 0.12, y0 + 0.4, topBand, PIER);
    // terracotta corner pilasters on the outer ring where two long walls meet at a convex corner
    const p = r[(i - 1 + r.length) % r.length], Lp = Math.hypot(a[0] - p[0], a[1] - p[1]);
    const [n1x, n1z] = out(p, a), [n2x, n2z] = out(a, b), convex = n1x * n2z - n1z * n2x;
    if (ri === 0 && L > 8 && Lp > 8 && convex > 0.5) edgeBox(a, b, 0, 1.6, -0.3, 0.2, y0 + 0.4, roofY + 0.4, RED);
  }));

  // Entrance canopy on the longest south-west face, along the road to SJT Ground (inferred; the south-east face is
  // blocked by the low OSM block w1530382508 standing against it).
  const ent = rings[0].map((a, i) => [a, rings[0][(i + 1) % rings[0].length]])
    .filter(([a, b]) => out(a, b)[0] < -0.3 && out(a, b)[1] > 0.3)
    .sort((e, f) => Math.hypot(f[1][0] - f[0][0], f[1][1] - f[0][1]) - Math.hypot(e[1][0] - e[0][0], e[1][1] - e[0][1]))[0];
  if (ent) {
    const [a, b] = ent, L = Math.hypot(b[0] - a[0], b[1] - a[1]), s0 = L / 2 - 7, s1 = L / 2 + 7, D = 4.5;
    edgeBox(a, b, s0, s1, 0.12, D, y0 + 4.6, y0 + 5.2, CREAM);    // canopy slab
    edgeBox(a, b, s0 + 0.1, s1 - 0.1, 0.2, D - 0.1, y0 + 4.5, y0 + 4.6, SOFFIT);
    for (const s of [s0 + 0.6, L / 2 - 2.5, L / 2 + 2.5, s1 - 0.6]) edgeBox(a, b, s - 0.3, s + 0.3, D - 0.8, D - 0.2, y0, y0 + 4.5, PIER);
    for (let k = 0; k < 3; k++) edgeBox(a, b, s0 - 1 + k * 0.5, s1 + 1 - k * 0.5, 0.12, D + 1.2 - k * 0.5, y0 - 0.5, y0 + 0.25 + k * 0.17, PLINTH); // steps
  }

  // Roof plant rooms / stair headrooms (inferred) at points well inside the plan.
  const inside = (x, z) => rings.reduce((c, r) => {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if ((r[i][1] > z) !== (r[j][1] > z) && x < (r[j][0] - r[i][0]) * (z - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c;
    return c;
  }, false);
  const rot = Math.atan2(51.7 - 62.0, 408.6 - 398.6); // the plan's main grid direction (from the north corner's edges)
  for (const [x, z] of [[372, 92], [415, 70], [440, 108], [405, 142], [380, 120]]) {
    if (![[0, 0], [3.5, 3.5], [-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5]].every(([dx, dz]) => inside(x + dx, z + dz))) continue;
    add(new THREE.BoxGeometry(6, 3, 4).rotateY(-rot).translate(x, roofY + 1.5, z), CREAM);
    add(new THREE.BoxGeometry(6.4, 0.25, 4.4).rotateY(-rot).translate(x, roofY + 3.1, z), ROOF);
  }

  const geo = mergeGeometries(parts.map(g => { g.deleteAttribute('uv'); return g; }));
  geo.computeVertexNormals(); // non-indexed parts: faces stay flat
  return new THREE.Mesh(geo, material);
}

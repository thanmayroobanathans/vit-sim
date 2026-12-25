// landmarks/gdn.js: GDN · G.D. Naidu Block (OSM r20994538). A long courtyard block over the real footprint (outer
// ring + 5 courtyards / light wells): recessed ribbon glazing between spandrel bands, slab-edge trims, a rhythm of
// proud piers, chajja sunshades, a parapet with coping, an entrance porch and roof stair heads. One merged mesh,
// one draw call, ~15k triangles. UNVERIFIED: no ground photo of GDN could be found (Commons had none; vit.ac.in and
// Mapillary are blocked), so finishes, entrance and roof are a restrained VIT-block treatment.
// 2026-12-25: vit.ac.in's G.D. Naidu Block page (text, no photo; foundation stone 1985, workshop + labs) says "two
// floors" and lists only Ground and First floor, and OSM's height is 5.1 m: storeys cut from G+3 to G+1. Still no
// ground photo of GDN found (collegedunia, vit.ac.in galleries and web searches checked).
import { prism } from './kit.js';

// Finishes: inferred, no GDN photo. Cream/off-white render follows the campus vocabulary seen in Commons
// "VIT university, vellore.jpg" and "Vituniversity.jpg" (main gate pylons), not GDN itself.
const WALL = '#e6dcc8';  // cream plaster
const TRIM = '#f3ede0';  // slab-edge bands, coping
const PIER = '#ece4d3';  // proud piers
const BASE = '#a99a86';  // plinth
const ROOF = '#b5ab9b';  // flat roof
const STEP = '#c7bba5';  // = palette.steps
const TANK = '#5c5f63';  // black PVC water tank
const GLASS = '#4e5b66'; // = palette.glass, so a future night-window change can find it

const N = 2, FH = 3.6, SILL = 1.0, HEAD = 2.9; // storeys (G+1: vit.ac.in), floor height, window sill / head above each floor

// Move every vertex of a ring by d metres toward the ring's own interior (negative: outward). Miter joins.
function offset(r, d) {
  let A = 0; r.forEach((p, i) => { const q = r[(i + 1) % r.length]; A += p[0] * q[1] - q[0] * p[1]; });
  const s = A > 0 ? 1 : -1, n = r.length;
  const nrm = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [-dz / l * s, dx / l * s]; };
  return r.map((p, i) => {
    const n1 = nrm(r[(i - 1 + n) % n], p), n2 = nrm(p, r[(i + 1) % n]), k = d / Math.max(0.5, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k];
  });
}

export default function gdn({ THREE, building, paint, mergeGeometries, material }) {
  const { rings, base } = building, top = base + N * FH, parts = [];
  // into the building's material by d: the outer ring shrinks, courtyard rings grow
  const into = (r, k, d) => offset(r, k ? -d : d);
  const all = d => rings.map((r, k) => into(r, k, d));
  // a band hugging every facade line: from `out` metres proud of the footprint to `inn` metres inside it
  const band = (y0, y1, out, inn, col) => rings.forEach((r, k) => {
    const a = into(r, k, -out), b = into(r, k, inn);
    parts.push(paint(prism(THREE, k ? [b, a] : [a, b], y0, y1), col));
  });

  // glass plane, recessed 0.35 m behind the facade line, base to roof
  parts.push(paint(prism(THREE, all(0.35), base - 0.5, top - 0.3), GLASS));
  // plinth and the wall below the ground-floor sills
  band(base - 0.5, base + 0.45, 0.12, 0.6, BASE);
  band(base + 0.45, base + SILL, 0, 0.6, WALL);
  // spandrels: window head of each floor to the sill of the next, with a slab-edge trim proud of them
  for (let i = 0; i < N; i++) {
    const y0 = base + i * FH + HEAD, y1 = i < N - 1 ? base + (i + 1) * FH + SILL : top;
    band(y0, y1, 0, 0.6, WALL);
    band(y0 - 0.02, y0 + 0.1, 0.55, 0.1, TRIM); // chajja: thin sunshade over each window row (inferred)
    if (i < N - 1) band(base + (i + 1) * FH - 0.1, base + (i + 1) * FH + 0.2, 0.1, 0.3, TRIM);
  }
  // roof slab, parapet and coping
  parts.push(paint(prism(THREE, all(0.2), top - 0.3, top - 0.1), ROOF));
  band(top, top + 0.9, 0, 0.25, WALL);
  band(top + 0.9, top + 1.05, 0.08, 0.33, TRIM);

  // proud piers every ~3.6 m along each facade, full height (they carry the bay rhythm the photos show at 20-60 m)
  // A pier is centred on the facade line, so it stands 0.3 m proud on whichever side is outside.
  for (const r of rings) {
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
      if (L < 2.5) continue;
      const nb = Math.max(1, Math.round(L / 3.6));
      for (let j = 0; j <= nb; j++) {
        const t = j / nb, px = a[0] + dx * t, pz = a[1] + dz * t;
        parts.push(paint(new THREE.BoxGeometry(0.35, top + 1.05 - base + 0.5, 0.6).rotateY(-Math.atan2(dz, dx))
          .translate(px, (top + 1.05 + base - 0.5) / 2, pz), PIER));
      }
    }
  }

  const box = (x0, x1, y0, y1, z0, z1, col) => parts.push(paint(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0)
    .translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), col));

  // Entrance: the footprint's east face steps back 1.2 m between z 216.7 and 228.3 (OSM vertices), read here as the
  // entrance bay. Porch with a canopy on round columns and two tall pylons framing it (inferred, no photo).
  const ex = -544.9, c = base + FH - 0.1;
  box(ex - 0.5, ex + 6, base - 0.5, base + 0.45, 214.8, 230.2, STEP);                    // entrance platform
  box(ex - 0.2, ex + 5.4, c, c + 0.45, 215.6, 229.4, TRIM);                               // canopy slab
  for (const z of [218.2, 222.5, 226.8]) parts.push(paint(new THREE.CylinderGeometry(0.28, 0.28, c - base - 0.45, 10)
    .translate(ex + 4.9, base + 0.45 + (c - base - 0.45) / 2, z), PIER));
  for (const z of [215.2, 229.8]) box(ex - 0.3, ex + 5.0, base + 0.45, top + 2.4, z - 0.45, z + 0.45, TRIM); // pylons
  box(ex - 0.3, ex + 5.0, top + 1.6, top + 2.4, 215.2, 229.8, TRIM);                      // pylon head beam
  // Roof: stair heads (mumties) and a water tank, as on every Indian RCC block of this kind (inferred, no photo).
  const r0 = top - 0.1;
  for (const [x, z, w, d] of [[-565, 177.5, 6, 4], [-600, 208, 6, 5], [-560, 253, 6, 4], [-548, 222, 4, 6], [-618, 240, 4, 6]]) {
    box(x - w / 2, x + w / 2, r0, r0 + 3.0, z - d / 2, z + d / 2, WALL);
    box(x - w / 2 - 0.25, x + w / 2 + 0.25, r0 + 3.0, r0 + 3.25, z - d / 2 - 0.25, z + d / 2 + 0.25, TRIM);
  }
  box(-601.5, -598.5, r0 + 3.25, r0 + 4.8, 206.5, 209.5, TANK);

  const geo = mergeGeometries(parts.map(g => (g.index ? g.toNonIndexed() : g).deleteAttribute('uv')));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

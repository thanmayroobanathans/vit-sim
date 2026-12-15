// landmarks/gdn.js: GDN · G.D. Naidu Block (OSM r20994538). A long courtyard block over the real footprint (outer
// ring + 5 courtyards / light wells): recessed ribbon glazing between spandrel bands, slab-edge trims, a rhythm of
// proud piers, a parapet with coping and a few roof stair heads. One merged mesh, one draw call.
import { prism } from './kit.js';

// Finishes. See the report for which photo (if any) each came from.
const WALL = '#e6dcc8';  // cream plaster
const TRIM = '#f3ede0';  // slab-edge bands, coping
const PIER = '#ece4d3';  // proud piers
const BASE = '#a99a86';  // plinth
const ROOF = '#b5ab9b';  // flat roof
const GLASS = '#4e5b66'; // = palette.glass, so a future night-window change can find it

const N = 4, FH = 3.8, SILL = 1.0, HEAD = 2.9; // storeys (G+3), floor height, window sill / head above each floor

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

  const geo = mergeGeometries(parts.map(g => (g.index ? g.toNonIndexed() : g).deleteAttribute('uv')));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, material);
}

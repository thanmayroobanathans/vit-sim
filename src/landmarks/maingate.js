// landmarks/maingate.js: the Main Gate on Tiruvalam - Katpadi Road (SH59): the lettered monolith on the entrance
// island, the gate-line pylons with the sliding gates and boom barriers, the guard booth, and the gatehouse that OSM
// maps as w1555145366 "Main Gate UNI Entrance" (the curved footprint west of the entrance road, which this replaces).
//
// Photos viewed (2026-12-24), what each set:
// - collegedunia "MainEnternace2.jpg" (2160x3840, night, square-on to the lettered face): a thin slab on a wider, lower
//   base block, both clad in pale stone in a joint grid; a square opening through the slab near its top; "VIT /
//   UNIVERSITY" on the slab and "VELLORE / INSTITUTE / OF / TECHNOLOGY" on the base in dark serif capitals; the base
//   in a raised planter; to the left a slender pylon on its own base block with a door, a lower square block with an
//   opening, a booth under a pitched translucent canopy on steel posts, an orange sliding gate. All proportions here.
// - collegedunia "MainEnternace4.jpg" (640x1138, day, from across a road): the same monolith seen obliquely (it is
//   thin), the planter with a grey stone edge and lawn, the booth canopy and a dark red gate frame to its left.
// - Commons "Vituniversity.jpg" (960x720, 2019, from the fountain plaza inside): the pylons from behind, dark-roofed
//   white pavilions to the east, the maroon gate frames, tall plaza lamps.
// - refs/img 081 (vit.ac.in aerial): the monolith's lettered face with the slender pylon ~12 m to one side, the flag
//   ground (Kalpana Chawla Ground, east) behind: the camera looked east, so the pylons stand north of the monolith.
// Data: OSM way 1549529392 (tourism=information, inscription "Vellore Institute of Technology") is the monolith's
//   1.9 x 5.3 m plan on the island between the in and out lanes, long side north-south, so the lettered faces look
//   west and east (both are lettered); OSM node 13164929550 (barrier=gate) puts the gate line on the entrance road at
//   z 390. The emblem above "VIT" is left out on purpose (no logos): only the name lettering is modelled.
// Inferred (no photo of it): the gatehouse itself (single storey, pale walls, ribbon window, dark flat roof slab on
//   white piers, like the pavilions in Vituniversity.jpg; OSM's 11.7 m is not used), the exact x of the pylons and
//   booth along the gate line, the gate leaves (drawn open), the barrier booms.
// One merged geometry, one draw call, the shared material.
import { prism } from './kit.js';
import { textGeometry } from './lettering.js';

const C = {
  stone: '#d8d2c3', joint: '#b8b1a2', letter: '#3a3631', plinth: '#9c978c', planter: '#a7a297', lawn: '#6f8a3c',
  shrub: '#4f6b2e', gate: '#b0582c', dark: '#2c2d2f', door: '#5b4a3a', render: '#e8e1cf', roof: '#56595c',
  pier: '#efece4', canopy: '#8fa3ad', steel: '#6d7276', boothWall: '#ece6d6', boomR: '#c8322b', boomW: '#f1efe9',
  post: '#e0b42c',
};

function insideRing(r, x, z) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, az] = r[i], [bx, bz] = r[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c;
  }
  return c;
}
// the ring moved d metres outward (negative: inward), mitred
function offsetRing(r, d) {
  const n = r.map((a, i) => { const b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6; let nx = (b[1] - a[1]) / L, nz = -(b[0] - a[0]) / L;
    if (insideRing(r, (a[0] + b[0]) / 2 + nx * 0.05, (a[1] + b[1]) / 2 + nz * 0.05)) { nx = -nx; nz = -nz; } return [nx, nz]; });
  return r.map((p, i) => { const n1 = n[(i + r.length - 1) % r.length], n2 = n[i], k = d / Math.max(0.3, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k]; });
}

// What blocks the player (colliders.js boxes, world x/z, axis-aligned like the model): the planter round the monolith,
// the pylon's guard-room base, the low block, the booth cabin and its four canopy posts, the boom posts, the open
// sliding-gate leaves (thin walls). The booms themselves do not block: people walk round them, as they do.
export const SOLIDS = [
  [616.6, 623.1, 398.4, 409.6, 'monolith'], [611.3, 616.2, 388.2, 392.8, 'pylon'], [623.8, 627.6, 388.6, 392.4, 'pylon'],
  [606.9, 609.1, 395.8, 397.6, 'booth'], [616.45, 616.85, 391.7, 392.1, 'boom post'], [623.15, 623.55, 391.7, 392.1, 'boom post'],
  [606.3, 611.3, 390.4, 390.6, 'gate'], [627.6, 632.6, 390.4, 390.6, 'gate'],
  ...[[606.3, 395.3], [609.7, 395.3], [606.3, 398.1], [609.7, 398.1]].map(([x, z]) => [x - 0.06, x + 0.06, z - 0.06, z + 0.06, 'booth post']),
];
export default function maingate({ THREE, building, heightAt, palette, paint, mergeGeometries, material, colliders = null }) {
  if (colliders) for (const [x0, x1, z0, z1, tag] of SOLIDS) colliders.box({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, tag: `maingate ${tag}` });
  const parts = [], base = building.base, add = (g, col) => parts.push(paint(g.index ? g.toNonIndexed() : g, col));
  const box = (x0, x1, y0, y1, z0, z1, col) => add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), col);
  const gy = (x, z) => heightAt(x, z) - base; // local ground height (the mesh stands on the gatehouse pad)
  // lettering on an x-facing face (sx = +1 faces east, -1 west), centred at z
  const textX = (key, sx, x, y, z, cap) => add(textGeometry(THREE, key, cap).rotateY(sx > 0 ? Math.PI / 2 : -Math.PI / 2).translate(x, y, z), C.letter);
  // stone joint grid on an x-facing face: columns across z, rows every `row` m
  const joints = (sx, x, y0, y1, z0, z1, cols, row) => {
    const xf = x + sx * 0.006, xa = Math.min(x, xf), xb = Math.max(x, xf);
    for (let i = 1; i < cols; i++) { const z = z0 + (z1 - z0) * i / cols; box(xa, xb, y0, y1, z - 0.012, z + 0.012, C.joint); }
    for (let y = y0 + row; y < y1 - 0.1; y += row) box(xa, xb, y - 0.012, y + 0.012, z0, z1, C.joint);
  };

  // ---- the monolith on the island (OSM w1549529392: x 618.9-620.8, z 401.3-406.6)
  {
    const x0 = 618.9, x1 = 620.8, z0 = 401.3, z1 = 406.6, xc = (x0 + x1) / 2, zc = (z0 + z1) / 2, g = gy(xc, zc);
    const BT = g + 5.0, ST = g + 12.15, sx0 = xc - 0.65, sx1 = xc + 0.65, sz0 = zc - 1.95, sz1 = zc + 1.95;
    const oz0 = zc - 0.55, oz1 = zc + 0.55, oy0 = ST - 2.25, oy1 = ST - 1.07; // the square opening through the slab
    // raised planter round the base: stone edge, lawn, a few shrubs
    box(616.6, 623.1, g - 0.6, g + 0.55, 398.4, 409.6, C.planter);
    box(616.75, 622.95, g + 0.55, g + 0.6, 398.55, 409.45, C.lawn);
    for (const [x, z] of [[617.6, 399.6], [622.0, 399.9], [617.5, 408.4], [622.1, 408.6], [617.3, 404.0], [622.3, 403.6]])
      add(new THREE.DodecahedronGeometry(0.55, 0).scale(1, 0.7, 1).translate(x, g + 0.85, z), C.shrub);
    box(x0, x1, g - 0.6, BT, z0, z1, C.stone);                       // base block
    box(x0 - 0.04, x1 + 0.04, BT - 0.06, BT, z0 - 0.04, z1 + 0.04, C.stone);
    box(sx0, sx1, BT, oy0, sz0, sz1, C.stone);                      // slab, built round its opening
    box(sx0, sx1, oy1, ST, sz0, sz1, C.stone);
    box(sx0, sx1, oy0, oy1, sz0, oz0, C.stone); box(sx0, sx1, oy0, oy1, oz1, sz1, C.stone);
    for (const s of [-1, 1]) {
      const xb = s > 0 ? x1 : x0, xs = s > 0 ? sx1 : sx0;
      joints(s, xb, g + 0.55, BT - 0.06, z0, z1, 4, 0.62);
      joints(s, xs, BT, ST, sz0, sz1, 4, 0.6);
      // lettering: z runs right-to-left on the west face, so each line is simply centred at zc
      textX('vit', s, xs + s * 0.02, BT + 1.92, zc, 0.58);
      textX('university', s, xs + s * 0.02, BT + 1.27, zc, 0.31);
      ['vellore', 'institute', 'of', 'technology'].forEach((k, i) => textX(k, s, xb + s * 0.02, BT - 0.95 - i * 0.66, zc, 0.29));
    }
  }

  // ---- the gate line on the entrance road (OSM barrier=gate at z 390): slender pylon west, low block east
  {
    const g = gy(613.7, 390.5);
    box(611.3, 616.2, g - 0.6, g + 4.6, 388.2, 392.8, C.stone);            // pylon base (guard room)
    box(611.25, 616.25, g + 4.6, g + 4.75, 388.15, 392.85, C.stone);
    box(612.1, 615.4, g + 4.75, g + 13.0, 388.9, 392.2, C.stone);          // slender shaft
    box(612.05, 615.45, g + 13.0, g + 13.15, 388.85, 392.25, C.stone);
    for (const z of [388.88, 392.22]) box(613.25, 614.25, g + 11.0, g + 12.3, z - 0.02, z + 0.02, C.dark); // openings
    box(615.42, 615.46, g + 10.6, g + 12.4, 390.3, 390.8, C.dark);
    box(616.2, 616.24, g, g + 2.1, 390.9, 391.9, C.door); box(616.2, 616.24, g + 1.0, g + 2.0, 389.0, 390.4, C.dark);
    joints(1, 616.2, g + 0.3, g + 4.6, 388.2, 392.8, 4, 0.62); joints(-1, 611.3, g + 0.3, g + 4.6, 388.2, 392.8, 4, 0.62);
    const h = gy(625.7, 390.5);
    box(623.8, 627.6, h - 0.6, h + 7.2, 388.6, 392.4, C.stone);             // low block with an opening
    box(623.75, 627.65, h + 7.2, h + 7.35, 388.55, 392.45, C.stone);
    for (const z of [388.58, 392.42]) box(625.1, 626.3, h + 5.2, h + 6.4, z - 0.02, z + 0.02, C.dark);
    // sliding gates, drawn open behind the pylons: rails top and bottom, bars, a mid rail
    for (const [a, b] of [[606.3, 611.3], [627.6, 632.6]]) {
      const y = gy((a + b) / 2, 390.5);
      for (const yy of [0.15, 0.95, 1.75]) box(a, b, y + yy, y + yy + 0.08, 390.42, 390.58, C.gate);
      for (let x = a + 0.05; x <= b; x += 0.32) box(x, x + 0.05, y + 0.15, y + 1.83, 390.47, 390.53, C.gate);
      for (const x of [a, b - 0.1]) box(x, x + 0.1, y, y + 1.9, 390.4, 390.6, C.gate);
    }
    // boom barriers, lowered across each half of the road
    for (const [px, dir] of [[616.65, 1], [623.35, -1]]) {
      const y = gy(px, 391.9);
      box(px - 0.2, px + 0.2, y, y + 1.05, 391.7, 392.1, C.post);
      for (let i = 0; i < 6; i++) { const xa = px + dir * (0.2 + i * 0.5), xb = xa + dir * 0.5; box(Math.min(xa, xb), Math.max(xa, xb), y + 0.88, y + 0.98, 391.85, 391.95, i % 2 ? C.boomW : C.boomR); }
    }
  }

  // ---- guard booth beside the in lane: a cabin under a pitched translucent canopy on steel posts
  {
    const g = gy(608, 396.7), x0 = 606.2, x1 = 609.8, z0 = 395.2, z1 = 398.2;
    box(606.9, 609.1, g - 0.3, g + 2.4, 395.8, 397.6, C.boothWall);
    box(609.1, 609.13, g + 1.0, g + 2.0, 396.0, 397.4, palette.glass); box(606.9, 609.1, g + 1.0, g + 2.0, 395.77, 395.8, palette.glass);
    box(606.8, 609.2, g + 2.4, g + 2.55, 395.7, 397.7, C.boothWall);
    for (const x of [x0 + 0.1, x1 - 0.1]) for (const z of [z0 + 0.1, z1 - 0.1]) box(x - 0.05, x + 0.05, g, g + 2.95, z - 0.05, z + 0.05, C.steel);
    const zm = (z0 + z1) / 2, roof = new THREE.BufferGeometry(), y0 = g + 2.95, y1 = g + 3.5;
    const P = [x0, y0, z0, x1, y0, z0, x1, y1, zm, x0, y0, z0, x1, y1, zm, x0, y1, zm, x1, y0, z1, x0, y0, z1, x0, y1, zm, x1, y0, z1, x0, y1, zm, x1, y1, zm];
    const Pb = []; for (let i = 0; i < P.length; i += 9) Pb.push(...P.slice(i, i + 3), ...P.slice(i + 6, i + 9), ...P.slice(i + 3, i + 6)); // undersides
    roof.setAttribute('position', new THREE.Float32BufferAttribute(P.concat(Pb), 3)); roof.computeVertexNormals();
    add(roof, C.canopy);
  }

  // ---- the gatehouse on the OSM footprint: pale walls with a ribbon window, a dark slab roof on white piers
  {
    const ring = building.rings[0], H = 3.6;
    add(prism(THREE, [ring, offsetRing(ring, -0.3).reverse()], -0.5, 1.0), C.render);
    add(prism(THREE, [ring, offsetRing(ring, -0.3).reverse()], 1.0, 2.4), palette.glass);
    add(prism(THREE, [ring, offsetRing(ring, -0.3).reverse()], 2.4, H), C.render);
    add(prism(THREE, [offsetRing(ring, -0.25)], H - 0.3, H - 0.1), C.plinth);
    add(prism(THREE, [offsetRing(ring, 1.0)], H, H + 0.32), C.roof);
    add(prism(THREE, [offsetRing(ring, 1.05), offsetRing(ring, 0.6).reverse()], H - 0.12, H), C.roof);
    // piers under the overhang along the rounded north-west side; none in front of the doorways (interiors.js)
    const out = offsetRing(ring, 0.72), keep = [[594.5, 383.3], [594.4, 399.9], [604.5, 380.0]]; // doorways, name sign (props)
    out.forEach(([x, z]) => {
      if (keep.some(([dx, dz]) => Math.hypot(dx - x, dz - z) < 2.6)) return;
      const yy = gy(x, z); box(x - 0.17, x + 0.17, yy - 0.3, H, z - 0.17, z + 0.17, C.pier);
    });
  }

  const geo = mergeGeometries(parts.map(g => { if (g.attributes.uv) g.deleteAttribute('uv'); return g; }));
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(0, base, 0);
  return mesh;
}

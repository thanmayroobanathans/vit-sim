// landmarks/library.js: Periyar EVR Central Library (OSM w93175156, "EV Periyar Library"), the central library.
//
// Photos viewed (2026-12-24), what each set:
// - en.wikipedia "VIT_Library.jpg" (1280x960, 2009, from the park south of the road, front-left): G+3 storeys; dark
//   tinted ribbon glazing in bands between pale projecting ledges on the central bay; pale granular stone towers with
//   three narrow slit windows per floor flanking the bay; more dark glass beyond the towers; a heavy pale cornice with
//   the towers rising above it; the deep canopy at first-floor level lettered "PERIYAR EVR CENTRAL LIBRARY".
// - collegedunia "lib_slider.jpg" (1366x446, frontal, close): the canopy fascia (textured pale, serif capitals, dark
//   letters) carried on two square textured columns set in from the bay ends; a recessed entrance with stone steps and
//   a timber-framed glazed door; dark windows either side under the canopy; low textured walls along the ground.
// - collegedunia "library4.jpg" (640x1138, front-right, close): the glass bay projects in front of the towers, the
//   canopy projects in front of the bay, glass panes ~1.2 m wide with a mid transom, the side door under the canopy.
// - refs/img 085, 082-084, 091 (vit.ac.in): interior only (double-height reading hall with a mezzanine); nothing here.
// Data: footprint and the facing from data/vit.json (a plus-shaped plan, a projecting bay on every side; the entrance
// bay faces south onto the road and the park, where the Wikipedia photo was taken). Height is from the photos, not
// OSM: four tall storeys and a cornice read ~16 m against the 17 m bay width (OSM says 12.3 m, building:levels 3).
// Inferred (no photo): the north, east and west faces (same vocabulary as the front), the roof headroom and plant,
// the side entrances on the east and west wings (placed where the interior plan puts its doorways, see interiors.js).
// One merged geometry, one draw call, the shared material.
import { prism } from './kit.js';
import { textGeometry } from './lettering.js';

const C = {
  stone: '#dcd4c5', ledge: '#e7e1d5', slit: '#2f3134', frame: '#262b30', plinth: '#b8af9f', roof: '#b3ada1',
  soffit: '#cdc5b5', timber: '#7a5434', step: '#cbc3b3', letter: '#2b2825', column: '#d7cfc0', white: '#ecebe6',
  plant: '#8d9192', tank: '#3c3f42',
};
// footprint (data/vit.json w93175156), in order; segment i runs PTS[i] -> PTS[i + 1]
const PTS = [[706.5, 276.3], [706.6, 269.9], [713.4, 270.0], [713.5, 266.3], [731.9, 266.6], [732.8, 269.3], [738.3, 269.3],
  [738.2, 277.5], [744.2, 277.5], [744.1, 289.2], [738.3, 289.1], [738.1, 301.7], [730.3, 301.6], [730.2, 303.7],
  [713.2, 303.5], [713.2, 300.9], [705.7, 300.8], [705.8, 289.1], [699.8, 289.1], [699.9, 276.2]];
// per segment: core (with a tower at end a or b), ret (side return of a bay), bay, front (the entrance bay)
const ROLE = ['core:a', 'core:b', 'ret', 'bay', 'ret', 'core:a', 'core:b', 'ret', 'bay', 'ret',
  'core:a', 'core:b', 'ret', 'front', 'ret', 'core:a', 'core:b', 'ret', 'bay', 'ret'];
const DOORS = { 8: 285.4, 18: 284.7 }; // wing ends: z of the doorway interiors.js opens there (plan.js, by rule)
const P = 0.3, LV = [P, 4.8, 8.4, 12.0, 15.6], R = LV[4], COR0 = R - 0.2, COR1 = R + 0.9, TOWER = R + 1.5, TW = 4.0;

const inside = (x, z) => {
  let c = false;
  for (let i = 0, j = PTS.length - 1; i < PTS.length; j = i++) {
    const [ax, az] = PTS[i], [bx, bz] = PTS[j];
    if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c;
  }
  return c;
};
// a ring moved `d` metres outward (negative: inward), mitred at the corners
function offset(d) {
  const n = PTS.map((a, i) => { const b = PTS[(i + 1) % PTS.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); let nx = (b[1] - a[1]) / L, nz = -(b[0] - a[0]) / L;
    if (inside((a[0] + b[0]) / 2 + nx * 0.05, (a[1] + b[1]) / 2 + nz * 0.05)) { nx = -nx; nz = -nz; } return [nx, nz]; });
  return PTS.map((p, i) => { const n1 = n[(i + PTS.length - 1) % PTS.length], n2 = n[i], k = d / (1 + n1[0] * n2[0] + n1[1] * n2[1]);
    return [p[0] + (n1[0] + n2[0]) * k, p[1] + (n1[1] + n2[1]) * k]; });
}

export default function library({ THREE, building, palette, paint, mergeGeometries, material }) {
  const GLASS = palette.glass; // exactly palette.glass: sky reflections by day, lit panes at night (look.js)
  const parts = [], add = (g, col) => parts.push(paint(g.index ? g.toNonIndexed() : g, col));
  // the edge frame of segment i: t along it from PTS[i], n outward, y up from the pad
  const seg = PTS.map((a, i) => {
    const b = PTS[(i + 1) % PTS.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    let nx = uz, nz = -ux;
    if (inside((a[0] + b[0]) / 2 + nx * 0.05, (a[1] + b[1]) / 2 + nz * 0.05)) { nx = -nx; nz = -nz; }
    return { a, L, ux, uz, nx, nz };
  });
  const box = (s, t0, t1, y0, y1, n0, n1, col) => {
    const tm = (t0 + t1) / 2, nm = (n0 + n1) / 2;
    add(new THREE.BoxGeometry(t1 - t0, y1 - y0, n1 - n0).rotateY(Math.atan2(-s.uz, s.ux))
      .translate(s.a[0] + s.ux * tm + s.nx * nm, (y0 + y1) / 2, s.a[1] + s.uz * tm + s.nz * nm), col);
  };
  const wbox = (x0, x1, y0, y1, z0, z1, col) => add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), col);
  const text = (s, key, t, y, n, cap) => add(textGeometry(THREE, key, cap).rotateY(Math.atan2(s.nx, s.nz))
    .translate(s.a[0] + s.ux * t + s.nx * n, y, s.a[1] + s.uz * t + s.nz * n), C.letter);

  // a run of ribbon glazing: per storey a glass band, mullions every ~1.25 m and a transom, a pale ledge over it
  function glazing(s, t0, t1, { from = 0, ext0 = 0, ext1 = 0, skip = () => false } = {}) {
    if (t1 - t0 < 0.3) return;
    for (let k = from; k < 4; k++) {
      const yb = k === 0 ? P + 0.6 : LV[k] + 0.45, yt = k === 3 ? COR0 : LV[k + 1] - 0.15;
      if (k === 0) box(s, t0, t1, P, yb, -0.3, 0, C.stone); // sill wall
      box(s, t0, t1, yb, yt, -0.3, 0, GLASS);
      const n = Math.max(1, Math.round((t1 - t0) / 1.25)), w = (t1 - t0) / n;
      for (let i = 1; i < n; i++) if (!skip(k, t0 + i * w)) box(s, t0 + i * w - 0.04, t0 + i * w + 0.04, yb, yt, 0, 0.06, C.frame);
      box(s, t0, t1, (yb + yt) / 2 - 0.04, (yb + yt) / 2 + 0.04, 0, 0.05, C.frame);
      if (k < 3) box(s, t0 - ext0, t1 + ext1, LV[k + 1] - 0.15, LV[k + 1] + 0.45, -0.3, 0.5, C.ledge);
    }
  }
  // three slit windows per storey, centred at t
  const slits = (s, t, n, count, ground = true) => {
    for (let k = ground ? 0 : 1; k < 4; k++) {
      const y0 = (k === 0 ? P : LV[k]) + 0.7, y1 = LV[k + 1] - 0.55;
      for (let j = 0; j < count; j++) { const tc = t + (j - (count - 1) / 2) * 1.0; box(s, tc - 0.16, tc + 0.16, y0, y1, n, n + 0.03, C.slit); }
    }
  };

  seg.forEach((s, i) => {
    const role = ROLE[i], L = s.L;
    if (role.startsWith('core')) { // a stone tower against the bay, glazing out to the corner
      const atA = role.endsWith('a'), ta = atA ? 0 : L - TW, tb = atA ? TW : L;
      box(s, ta, tb, -0.6, TOWER, -2.5, 0.3, C.stone);
      box(s, ta - 0.1, tb + 0.1, TOWER, TOWER + 0.14, -2.6, 0.4, C.ledge);
      slits(s, (ta + tb) / 2, 0.3, 3);
      if (atA) glazing(s, TW, L, { ext1: 0.5 }); else glazing(s, 0, L - TW, { ext0: 0.5 });
    } else if (role === 'ret') { // side returns of the bays: stone with slits
      box(s, -0.02, L + 0.02, P, COR0, -0.3, 0, C.stone);
      slits(s, L / 2, 0, L >= 3 ? 3 : 1, L >= 3);
    } else if (role === 'bay') { // a glass bay; the wing ends get a side entrance on the ground floor
      const td = DOORS[i] !== undefined ? (DOORS[i] - s.a[1]) / s.uz : null;
      if (td === null) glazing(s, 0, L, { ext0: 0.5, ext1: 0.5 });
      else {
        glazing(s, 0, L, { from: 1, ext0: 0.5, ext1: 0.5 });
        glazing(s, 0, td - 1.7, { ext0: 0.5 }); glazing(s, td + 1.7, L, { ext1: 0.5 });
        box(s, td - 1.7, td + 1.7, P, LV[1] - 0.15, -0.3, 0, C.stone); // the doorway (interiors.js) shows in front of this
        for (const e of [-1, 1]) box(s, td + e * 1.35 - 0.18, td + e * 1.35 + 0.18, -0.6, 2.9, 0, 0.25, C.column);
        box(s, td - 1.8, td + 1.8, 2.9, 3.15, 0, 1.4, C.soffit); // entrance canopy slab
        box(s, td - 1.8, td + 1.8, 3.15, 3.45, 1.15, 1.4, C.ledge);
      }
    } else { // the entrance bay (south): glazing above, canopy, recessed entrance and steps below
      glazing(s, 0, L, { from: 1, ext0: 0.5, ext1: 0.5 });
      const r0 = 5.2, r1 = 11.8, mid = L / 2;
      for (const [a, b] of [[0, r0], [r1, L]]) {
        box(s, a, b, P, 3.55, -0.3, 0, C.stone);
        box(s, a + 0.6, b - 0.6, 0.9, 3.15, 0, 0.03, GLASS); // dark windows under the canopy
      }
      box(s, r0 - 0.2, r0, -0.6, 3.55, -1.9, 0, C.stone); box(s, r1, r1 + 0.2, -0.6, 3.55, -1.9, 0, C.stone);
      box(s, r0, r1, 0.9, 3.55, -1.9, -1.6, C.stone);          // back wall of the recess
      box(s, r0, r1, 3.4, 3.55, -1.6, 0, C.soffit);
      box(s, mid - 2.0, mid + 2.0, 0.9, 3.3, -1.6, -1.55, C.timber); // timber door surround
      box(s, mid - 1.7, mid + 1.7, 0.9, 3.0, -1.55, -1.52, GLASS);
      box(s, mid - 0.05, mid + 0.05, 0.9, 3.0, -1.52, -1.49, C.timber);
      box(s, r0, r1, -0.6, 0.9, -1.6, -0.6, C.step);            // landing at the door
      for (let j = 0; j < 5; j++) box(s, r0 + 0.2, r1 - 0.2, -0.6, 0.75 - 0.15 * j, -0.6 + 0.32 * j, -0.6 + 0.32 * (j + 1), C.step);
      box(s, -0.25, L + 0.25, 3.55, LV[1] + 0.45, 0, 2.6, C.stone); // the canopy, lettered on its fascia
      box(s, -0.25, L + 0.25, 3.5, 3.56, 0.05, 2.55, C.soffit);
      text(s, 'library', mid, 4.4, 2.62, 0.38);
      for (const t of [2.2, L - 2.4]) box(s, t - 0.375, t + 0.375, -0.6, 3.55, 1.75, 2.5, C.column);
    }
  });

  // low textured walls along the front, either side of the bay, and a small white gate in the east one
  wbox(705.9, 713.2, -0.6, 1.3, 303.15, 303.45, C.stone); wbox(705.85, 713.2, 1.3, 1.4, 303.1, 303.5, C.ledge);
  wbox(730.2, 737.9, -0.6, 1.3, 303.15, 303.45, C.stone); wbox(730.2, 737.95, 1.3, 1.4, 303.1, 303.5, C.ledge);
  wbox(734.8, 735.9, 0.05, 1.25, 303.45, 303.48, C.white);

  // plinth, roof slab, the heavy cornice round everything
  add(prism(THREE, [PTS], -0.6, P), C.plinth);
  add(prism(THREE, [offset(-0.35)], R - 0.3, R + 0.1), C.roof);
  add(prism(THREE, [offset(0.4), offset(-0.4).reverse()], COR0, COR1), C.ledge);
  // roof: stair and lift headroom, water tank, condensers (inferred: the roof is not seen in any photo)
  wbox(719, 726, R + 0.1, R + 3.2, 282, 287, C.stone); wbox(718.8, 726.2, R + 3.2, R + 3.4, 281.8, 287.2, C.ledge);
  wbox(721.5, 723.5, R + 0.1, R + 2.3, 286.98, 287.02, C.frame);
  wbox(728, 731, R + 0.1, R + 1.9, 290, 292, C.tank);
  for (const x of [711, 713.5, 716]) wbox(x, x + 1.6, R + 0.1, R + 1.3, 293, 294, C.plant);

  const geo = mergeGeometries(parts.map(g => { if (g.attributes.uv) g.deleteAttribute('uv'); return g; }));
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(0, building.base, 0);
  return mesh;
}

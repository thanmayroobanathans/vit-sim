// landmarks/mb.js: MB · Main Building (OSM r14938176), the block that faces the main gate.
//
// Officially the Dr. M.G.R. Block (vit.ac.in: basement to third floor; the chancellor's and admissions offices).
// Plan: the real OSM footprint, a lens-shaped ring of 9-11 m deep ranges round two courtyards, both long faces
// shallow chevrons, with a 16 m frontispiece projecting toward the gate in the middle of the south face.
// Sources viewed:
// - Wikimedia Commons "File:VIT main building.jpg" (night, from the forecourt fountain): three-storey wings with
//   punched windows and a flat parapet roof; a taller frontispiece with three round-arched glazed openings (the middle
//   one larger) in deeper arched niches, stepped corners and a low pediment; a deep flat canopy in front.
// - collegedunia "MainBuilding.jpg" (3840x2160, day, from the circular forecourt) and "main_building.jpg" (900x600,
//   close, under the canopy) (2026-12-25): the frontispiece is beige with peach archivolts round the three arches and
//   round columns between them, the flag on the pediment; the canopy is a trapezoid (wide top, angled ends) with
//   "Dr.M.G.R BLOCK" in dark letters, on two round fluted columns; the wings are cream with a sunshade over each window.
// - Esri World Imagery (looked at only): the round forecourt with the fountain is south of the frontispiece.
// Inferred: the north side, the courtyards, the roof, the canopy's depth, the column count behind the front pair.
// One merged geometry, one draw call with the shared material.
import { signRects } from './signs.js';
export default function mb({ THREE, building, palette, paint, mergeGeometries, material }) {
  const C = {
    wall: '#ede5d2',   // cream render of the wings (MainBuilding.jpg, overcast)
    front: '#e9dbc4',  // the frontispiece's beige (MainBuilding.jpg)
    peach: '#d9a98b',  // archivolts, column capitals and canopy edge (MainBuilding.jpg, main_building.jpg)
    trim: '#f6f1e6',   // brighter cornices and copings
    glass: palette.glass, // window glass, kept at palette.glass so a shared night-window change can find it
    arch: '#4b5a6c',   // big arched glazing (purple in the photo from festival lighting; blue-grey glass inferred)
    plinth: '#b9ab92', roof: '#bdb3a2', dark: '#3c3f44', letters: '#3a2c22', canopy: '#e6d6c2', pole: '#d8d8d4',
  };
  const parts = [], add = (g, col) => parts.push(paint(g, col));
  const F = 3.9, roofY = 3 * F - 0.1, parTop = 12.6;  // 3 storeys (photo) under a parapet; OSM h 12.3 agrees
  const D = 0.35;                                     // window recess: the glazed core sits this far behind the walls

  // outward normal of a->b (outer rings CCW in x/z, holes the other way, as buildings.js), and a miter inset
  const out = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1; return [dz / L, -dx / L]; };
  const inset = (r, d) => r.map((p, i) => {
    const n1 = out(r[(i - 1 + r.length) % r.length], p), n2 = out(p, r[(i + 1) % r.length]);
    let mx = n1[0] + n2[0], mz = n1[1] + n2[1]; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = d / Math.max(0.5, mx * n1[0] + mz * n1[1]);
    return [p[0] - mx * k, p[1] - mz * k];
  });
  const prism = (rings, y0, y1) => {
    const V = r => r.map(([x, z]) => new THREE.Vector2(x, z)), s = new THREE.Shape(V(rings[0]));
    for (const h of rings.slice(1)) s.holes.push(new THREE.Path(V(h)));
    return new THREE.ExtrudeGeometry(s, { depth: y1 - y0, bevelEnabled: false, curveSegments: 1 }).rotateX(Math.PI / 2).translate(0, y1, 0);
  };
  // A box along edge a->b: from s0 to s1 metres along it, d0..d1 metres inward from the edge line, y0..y1.
  const slab = (a, b, s0, s1, d0, d1, y0, y1, col) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, [nx, nz] = out(a, b);
    const s = (s0 + s1) / 2, d = (d0 + d1) / 2;
    add(new THREE.BoxGeometry(s1 - s0, y1 - y0, d1 - d0).rotateY(Math.atan2(-uz, ux))
      .translate(a[0] + ux * s - nx * d, (y0 + y1) / 2, a[1] + uz * s - nz * d), col);
  };

  const rings = building.rings, outer = rings[0];
  // The frontispiece is the 16 m projection on the south face: its front edge is the outer-ring edge furthest south.
  let fi = 0;
  outer.forEach((p, i) => { const q = outer[(i + 1) % outer.length]; if (p[1] + q[1] > outer[fi][1] + outer[(fi + 1) % outer.length][1]) fi = i; });
  const front = [outer[(fi + 1) % outer.length], outer[fi]]; // west -> east
  const skip = new Set([fi, (fi - 1 + outer.length) % outer.length, (fi + 1) % outer.length]);

  // Glazed core (what shows through the window openings), the roof slab and the sunk plinth.
  // (the projection is cut off the core: the frontispiece fills it, and the core's glass must not show in its niches)
  const cut = new Set([fi, (fi + 1) % outer.length]);
  const core = [outer.filter((_, i) => !cut.has(i)), ...rings.slice(1)].map(r => inset(r, D));
  add(prism(core, -0.5, roofY - 0.1), C.glass);
  add(prism(core, roofY - 0.15, roofY), C.roof);

  // Walls: piers between windows and a spandrel band per floor, all standing D proud of the glazed core.
  const bay = 3.4, ww = 2.0, bands = [[-0.5, 0.9], [2.9, F + 0.9], [F + 2.9, 2 * F + 0.9], [2 * F + 2.9, parTop]];
  rings.forEach((r, ri) => r.forEach((a, i) => {
    if (ri === 0 && skip.has(i)) return;
    const b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(0, Math.floor((L - 1) / bay));
    const o = (L - n * bay) / 2, e = D + 0.05; // run past the ends so convex corners close
    for (const [y0, y1] of bands) slab(a, b, -e, L + e, 0, D + 0.02, y0, y1, C.wall);
    let s = -e;
    for (let k = 0; k < n; k++) { const c = o + (k + 0.5) * bay; slab(a, b, s, c - ww / 2, 0, D + 0.02, 0.9, 2 * F + 2.9, C.wall); s = c + ww / 2; }
    slab(a, b, s, L + e, 0, D + 0.02, 0.9, 2 * F + 2.9, C.wall);
    slab(a, b, -e - 0.04, L + e + 0.04, -0.04, 0.3, -0.5, 0.3, C.plinth);             // plinth (flush: doorways show)
    if (ri === 0 && L > 3) for (let f = 0; f < 3; f++) for (let k = 0; k < n; k++) { // sunshade over each window (photo)
      const c = o + (k + 0.5) * bay; slab(a, b, c - ww / 2 - 0.25, c + ww / 2 + 0.25, -0.55, 0.02, f * F + 2.9, f * F + 3.02, C.trim);
    }
    if (ri === 0) slab(a, b, -e - 0.25, L + e + 0.25, -0.25, 0.3, roofY - 0.3, roofY + 0.15, C.trim); // cornice at roof level
    slab(a, b, -e, L + e, 0.02, 0.3, parTop, parTop + 0.08, C.trim);                  // parapet coping
  }));

  // Frontispiece, built in a local frame: x along the front edge (west -> east), z outward (toward the gate), y up.
  const fx = front[1][0] - front[0][0], fz = front[1][1] - front[0][1], W = Math.hypot(fx, fz);
  const M = new THREE.Matrix4().makeRotationY(Math.atan2(-fz / W, fx / W))
    .setPosition((front[0][0] + front[1][0]) / 2, 0, (front[0][1] + front[1][1]) / 2);
  const local = (g, col) => add(g.applyMatrix4(M), col);
  const lbox = (w, h, d, x, y, z, col) => local(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), col);
  // Heights and widths scaled off "VIT main building.jpg" (960 px), taking the frontispiece as the footprint's 16.1 m.
  const Hs = 16.5, Hp = 17.9, back = 9.5, yb = 6.2;    // shoulders, pediment peak, block depth, sill (canopy top)
  // arched niches in the front screen, and the glazed arches set 0.5 m deeper inside them; the middle one is larger
  const niches = [{ x: -5.5, r: 1.65, s: 12.85 }, { x: 0, r: 2.25, s: 13.25 }, { x: 5.5, r: 1.65, s: 12.85 }];
  const glazed = [{ x: -5.5, r: 1.2, s: 13.2 }, { x: 0, r: 1.6, s: 13.3 }, { x: 5.5, r: 1.2, s: 13.2 }];
  const arc = (p, cx, r, y, seg = 10) => { for (let i = 0; i <= seg; i++) { const t = Math.PI - (i / seg) * Math.PI; p.lineTo(cx + Math.cos(t) * r, y + Math.sin(t) * r); } };
  const screen = (holes, top, z0, z1) => {
    const sh = new THREE.Shape(); sh.moveTo(-W / 2, 0); sh.lineTo(W / 2, 0);
    if (top) { // stepped corners, then a low pediment over the middle: photo
      sh.lineTo(W / 2, Hs); sh.lineTo(W / 2 - 0.9, Hs); sh.lineTo(W / 2 - 0.9, Hs + 0.4); sh.lineTo(4.7, Hs + 0.4); sh.lineTo(0, Hp);
      sh.lineTo(-4.7, Hs + 0.4); sh.lineTo(-W / 2 + 0.9, Hs + 0.4); sh.lineTo(-W / 2 + 0.9, Hs); sh.lineTo(-W / 2, Hs);
    } else { sh.lineTo(W / 2, Hs - 0.3); sh.lineTo(-W / 2, Hs - 0.3); }
    sh.closePath();
    for (const a of holes) { const p = new THREE.Path(); p.moveTo(a.x - a.r, yb); arc(p, a.x, a.r, a.s); p.lineTo(a.x + a.r, yb); p.closePath(); sh.holes.push(p); }
    const p = new THREE.Path(); p.moveTo(-3.6, 0.4); p.lineTo(3.6, 0.4); p.lineTo(3.6, 3.9); p.lineTo(-3.6, 3.9); p.closePath(); sh.holes.push(p); // entrance
    local(new THREE.ExtrudeGeometry(sh, { depth: z1 - z0, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, z0), C.front);
  };
  screen(niches, true, -0.5, 0);
  screen(glazed, false, -1.0, -0.5);
  lbox(W - 0.1, Hs - 0.2, back - 1.0, 0, -0.5, -1.0 - (back - 1.0) / 2, C.front);     // the block behind the screen
  lbox(W - 0.3, 15.2, 0.2, 0, 0.3, -1.05, C.arch);                                       // glazing behind the openings
  lbox(7.0, 3.6, 0.2, 0, 0.3, -1.0, C.dark);                                             // entrance doors, in shadow
  lbox(W - 0.1, 0.15, back - 1.0, 0, Hs - 0.7, -1.0 - (back - 1.0) / 2, C.roof);
  for (const x of [-7.6, 7.6]) lbox(0.6, 13.4 - yb, 0.35, x, yb, 0.17, C.front);                          // corner pilasters
  for (const x of [-3.05, 3.05]) local(new THREE.CylinderGeometry(0.42, 0.46, 13.4 - yb, 10).translate(x, (13.4 + yb) / 2, 0.25), C.front); // round columns (photo)
  for (const x of [-7.6, -3.05, 3.05, 7.6]) lbox(Math.abs(x) > 7 ? 0.8 : 1.3, 0.4, 0.6, x, 13.4, 0.25, C.peach);   // their capitals
  for (const a of niches) { // peach archivolts round the niches (photo): a half ring standing 0.3 m proud
    const R = a.r + 0.5, ring = new THREE.Shape(); ring.moveTo(a.x - R, a.s);
    for (let i = 1; i <= 12; i++) { const t = Math.PI - (i / 12) * Math.PI; ring.lineTo(a.x + Math.cos(t) * R, a.s + Math.sin(t) * R); } // outer, left to right
    for (let i = 0; i <= 12; i++) { const t = (i / 12) * Math.PI; ring.lineTo(a.x + Math.cos(t) * a.r, a.s + Math.sin(t) * a.r); }    // inner, right to left
    ring.closePath();
    local(new THREE.ExtrudeGeometry(ring, { depth: 0.3, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, 0), C.peach);
  }
  // the flag on the pediment (photos): a white pole and the tricolour
  lbox(0.12, 5.2, 0.12, 0, Hp, -0.4, C.pole);
  [['#ff9933', 0.94], ['#f4f1ea', 0.47], ['#138808', 0]].forEach(([c, dy]) => lbox(2.1, 0.47, 0.04, 1.11, Hp + 3.8 + dy, -0.4, c));
  lbox(W + 0.4, 0.6, 1.4, 0, -0.5, -0.3, C.plinth);
  for (const a of glazed) { // the glazing's mullion grid (photo), proud of the glass, inside the inner reveal
    for (const y of [8.6, 11.0, a.s]) lbox(2 * a.r, 0.14, 0.12, a.x, y, -0.88, C.trim);
    lbox(0.14, a.s + a.r - yb, 0.12, a.x, yb, -0.88, C.trim);
  }
  // Wings of the frontispiece back to the range, so its sides read as solid (the skipped side edges).
  for (const sgn of [-1, 1]) lbox(0.4, Hs - 0.2, back, sgn * (W / 2 - 0.2), -0.5, -back / 2, C.wall);

  // Entrance canopy (porte-cochere), MainBuilding.jpg / main_building.jpg: a trapezoid in elevation (17.6 m wide at the
  // top, 14.4 m at the bottom, 1.8 m deep fascia, ends angled), "Dr.M.G.R BLOCK" in dark letters across it, on two
  // round fluted columns near its ends. Its depth (6.5 m) is inferred.
  const ct = yb + 0.1, cb = ct - 1.8, cd = 6.5, tz = new THREE.Shape();
  tz.moveTo(-7.2, cb); tz.lineTo(7.2, cb); tz.lineTo(8.8, ct); tz.lineTo(-8.8, ct); tz.closePath();
  local(new THREE.ExtrudeGeometry(tz, { depth: cd + 0.3, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, -0.3), C.canopy);
  lbox(17.7, 0.1, cd + 0.4, 0, ct, cd / 2 - 0.15, C.peach);                                 // the cap along the top
  for (const x of [-6.1, 6.1]) {
    local(new THREE.CylinderGeometry(0.5, 0.5, cb + 0.5, 12).translate(x, (cb - 0.5) / 2, cd - 1.0), C.canopy); // fluted shafts
    lbox(1.25, 0.45, 1.25, x, cb - 0.45, cd - 1.0, C.peach); lbox(1.25, 0.5, 1.25, x, -0.5, cd - 1.0, C.peach); // capital, base
  }
  for (const [x0, y0, x1, y1] of signRects('DR.M.G.R BLOCK', 0.75)) {
    const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0).translate((x0 + x1) / 2, cb + 0.5 + (y0 + y1) / 2, cd + 0.02);
    local(g, C.letters);
  }

  const geo = mergeGeometries(parts.map(g => (g.index ? g.toNonIndexed() : g).deleteAttribute('uv')));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = building.base;
  return mesh;
}

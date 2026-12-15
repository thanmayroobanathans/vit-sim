// landmarks/mb.js: MB · Main Building (OSM r14938176), the block that faces the main gate.
//
// Plan: the real OSM footprint, a lens-shaped ring of 9-11 m deep ranges round two courtyards, both long faces
// shallow chevrons, with a 16 m frontispiece projecting toward the gate in the middle of the south face.
// Sources (Wikimedia Commons, viewed): "File:VIT main building.jpg" (night, from the fountain in the forecourt to the
//   south; Riviera fest banners on the wings place it at Vellore): three-storey white wings with punched windows and a
//   flat parapet roof; a taller white frontispiece with three round-arched glazed openings (the middle one larger) set
//   in deeper arched niches between square columns, stepped corners and a low pediment on top; a deep flat entrance
//   canopy on square piers in front. Everything else (north side, courtyards, the ground storey behind the trees, the
//   roof, the canopy's depth) is inferred: same window rhythm all round.
// One merged geometry, one draw call with the shared material.
export default function mb({ THREE, building, palette, paint, mergeGeometries, material }) {
  const C = {
    wall: '#eee8db',   // off-white render: "VIT main building.jpg" (floodlit at night, so the tone is approximate)
    trim: '#f8f4ea',   // brighter pilasters, cornices and canopy: same photo
    glass: palette.glass, // window glass, kept at palette.glass so a shared night-window change can find it
    arch: '#4b5a6c',   // big arched glazing (purple in the photo from festival lighting; blue-grey glass inferred)
    plinth: '#b9ab92', roof: '#bdb3a2', dark: '#3c3f44',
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
    slab(a, b, -e - 0.15, L + e + 0.15, -0.15, 0.3, -0.5, 0.5, C.plinth);             // plinth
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
    local(new THREE.ExtrudeGeometry(sh, { depth: z1 - z0, bevelEnabled: false, curveSegments: 1 }).translate(0, 0, z0), C.wall);
  };
  screen(niches, true, -0.5, 0);
  screen(glazed, false, -1.0, -0.5);
  lbox(W - 0.1, Hs - 0.2, back - 1.0, 0, -0.5, -1.0 - (back - 1.0) / 2, C.wall);      // the block behind the screen
  lbox(W - 0.3, 15.2, 0.2, 0, 0.3, -1.05, C.arch);                                       // glazing behind the openings
  lbox(7.0, 3.6, 0.2, 0, 0.3, -1.0, C.dark);                                             // entrance doors, in shadow
  lbox(W - 0.1, 0.15, back - 1.0, 0, Hs - 0.7, -1.0 - (back - 1.0) / 2, C.roof);
  for (const x of [-7.6, -3.45, -2.65, 2.65, 3.45, 7.6]) lbox(Math.abs(x) > 7 ? 0.6 : 0.55, 13.4 - yb, 0.35, x, yb, 0.17, C.trim); // square columns
  for (const x of [-7.6, -3.05, 3.05, 7.6]) lbox(Math.abs(x) > 7 ? 0.8 : 1.5, 0.35, 0.45, x, 13.4, 0.2, C.trim);    // their capitals
  lbox(W + 0.4, 0.6, 1.4, 0, -0.5, -0.3, C.plinth);
  for (const a of glazed) { // the glazing's mullion grid (photo), proud of the glass, inside the inner reveal
    for (const y of [8.6, 11.0, a.s]) lbox(2 * a.r, 0.14, 0.12, a.x, y, -0.88, C.trim);
    lbox(0.14, a.s + a.r - yb, 0.12, a.x, yb, -0.88, C.trim);
  }
  // Wings of the frontispiece back to the range, so its sides read as solid (the skipped side edges).
  for (const sgn of [-1, 1]) lbox(0.4, Hs - 0.2, back, sgn * (W / 2 - 0.2), -0.5, -back / 2, C.wall);

  // Entrance canopy (porte-cochere): a deep slab, slightly bowed at the front, on square piers: photo (about 18.6 m
  // wide, underside ~4.4 m, top at the arch sills). Its depth is inferred.
  const cw = 9.3, cd0 = 5.0, cd1 = 6.2, cy = 4.4, ct = yb - cy, cs = new THREE.Shape(); cs.moveTo(-cw, -0.2);
  cs.lineTo(cw, -0.2); cs.lineTo(cw, cd0);
  for (let i = 1; i < 12; i++) { const x = cw - (i / 12) * 2 * cw; cs.lineTo(x, cd0 + (cd1 - cd0) * (1 - (x / cw) ** 2)); }
  cs.lineTo(-cw, cd0); cs.closePath();
  local(new THREE.ExtrudeGeometry(cs, { depth: ct, bevelEnabled: false, curveSegments: 1 }).rotateX(Math.PI / 2).translate(0, yb, 0), C.trim);
  for (const x of [-6.2, -2.4, 2.4, 6.2]) lbox(0.8, cy + 0.5, 0.8, x, -0.5, cd0 - 0.6 + (cd1 - cd0) * (1 - (x / cw) ** 2), C.trim);

  const geo = mergeGeometries(parts.map(g => (g.index ? g.toNonIndexed() : g).deleteAttribute('uv')));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = building.base;
  return mesh;
}

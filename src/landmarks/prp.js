// landmarks/prp.js: PRP · Pearl Research Park (OSM w1542862452, tagged "Perl Research Park", 8 levels, 30.3 m).
// A U-shaped research complex opening north onto a courtyard with driveway loops, with faceted pods along both arms
// and a hexagonal hub at the south. Built straight on the real 62-point footprint (no reshaping): every storey is a
// slab-edge band on the footprint line over a ribbon of glass set back behind it, with full-height fins and corner
// piers, a parapet, rooftop stair/lift cores and water tanks, and porte-cochere canopies where the OSM driveways meet
// the walls. One merged geometry, one draw call, the shared material.
//
// UNVERIFIED: no ground-level photo of PRP was found (see the PHOTOS note at the end).
// 2026-12-25 (found, NOT yet applied): collegedunia "Academic_Block2.jpg" (the courtyard: white blocks with slate-grey
// cladding frames, the C-block hub with a large clock and "Pearl Research Park" lettering, a white colonnade) and
// "Academic_Block4.jpg" (D-block: blue-tinted window groups, grey louvre screens, a tall white-column pergola porch,
// "VAIAL" sign), and vit.ac.in's aerial render "Pearlblock-opti.webp" (faceted blocks with green roofs). G+7 (vit.ac.in). The finish follows the
// vocabulary of VIT's newer blocks seen in "S-MH and T-MH VIT, Vellore Campus.jpg" (Wikimedia Commons, 2025):
// off-white walls with warm tan vertical bands and large grey-glass ground floors.
const C = {
  wall: '#ece6da',   // off-white render: S-MH/T-MH photo (newer VIT blocks)
  tan: '#c9a27a',    // warm tan bands: S-MH/T-MH photo (used on the middle third of long walls)
  glass: '#4e5b66',  // palette.glass, so a shared-material night glow could find it
  soffit: '#cfc6b6', fin: '#e4ded2', plinth: '#9c9282', roof: '#b9ae9c', parapet: '#f3eee4',
  core: '#e6dfd2', tank: '#d8d2c6', canopy: '#f1ece2', column: '#e9e2d6', paving: '#c7bba5',
};

export default function prp({ THREE, building, paint, mergeGeometries, material }) {
  const ring = building.rings[0], n = ring.length, H = building.h;
  const G = 4.6, FH = 3.7;                                   // ground storey, upper storeys
  const N = Math.max(2, Math.round((H - G) / FH));           // 7 upper storeys over the ground floor (8 levels, as OSM)
  const top = G + N * FH;                                    // roof slab (30.5 m for the OSM 30.3 m)

  // Raw triangle soup with explicit normals; winding is fixed per quad so front faces face the normal.
  const P = [], Nn = [], Cc = [];
  const tri = (a, b, c, nr, col) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const g = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    if (g[0] * nr[0] + g[1] * nr[1] + g[2] * nr[2] < 0) [b, c] = [c, b];
    const k = new THREE.Color(col);
    for (const p of [a, b, c]) { P.push(...p); Nn.push(...nr); Cc.push(k.r, k.g, k.b); }
  };
  const quad = (a, b, c, d, nr, col) => { tri(a, b, c, nr, col); tri(a, c, d, nr, col); };

  // Outward normal of edge a->b (outer rings are counter-clockwise in x/z), and a miter offset of the whole ring.
  const out = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1; return [dz / L, 0, -dx / L]; };
  const offset = (r, d) => r.map((p, i) => { // d > 0 moves inward
    const n1 = out(r[(i - 1 + r.length) % r.length], p), n2 = out(p, r[(i + 1) % r.length]);
    let mx = n1[0] + n2[0], mz = n1[2] + n2[2]; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = d / Math.max(0.5, mx * n1[0] + mz * n1[2]);
    return [p[0] - mx * k, p[1] - mz * k];
  });
  // Vertical walls of ring r from y0 to y1; ledge between an outer and an inner ring at height y (up or down).
  const wall = (r, y0, y1, col) => { for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length];
    quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], out(a, b), col); } };
  const ledge = (ro, ri, y, up, col) => { for (let i = 0; i < ro.length; i++) { const j = (i + 1) % ro.length;
    quad([ro[i][0], y, ro[i][1]], [ro[j][0], y, ro[j][1]], [ri[j][0], y, ri[j][1]], [ri[i][0], y, ri[i][1]], [0, up ? 1 : -1, 0], col); } };
  const cap = (r, y, col) => { const pts = r.map(p => new THREE.Vector2(p[0], p[1]));
    for (const f of THREE.ShapeUtils.triangulateShape(pts, [])) tri(...f.map(i => [r[i][0], y, r[i][1]]), [0, 1, 0], col); };

  const parts = [];
  const box = (w, h, d, x, y, z, col, rot = 0) => parts.push(paint(new THREE.BoxGeometry(w, h, d).rotateY(rot).translate(x, y + h / 2, z), col));
  const inside = (x, z) => { let c = false; for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };

  const fp = ring, deep = offset(ring, 1.6), set = offset(ring, 0.55), lip = offset(ring, -0.12), par = offset(ring, 0.3);

  // Plinth, sunk 0.5 m into the pad, and the colonnaded ground storey: glass 1.6 m back behind the corner piers.
  wall(offset(ring, -0.35), -0.5, 0.45, C.plinth); ledge(offset(ring, -0.35), fp, 0.45, true, C.plinth);
  wall(deep, 0.45, G - 0.6, C.glass);
  ledge(fp, deep, G - 0.6, false, C.soffit);                  // ceiling of the colonnade
  wall(fp, G - 0.6, G + 1.0, C.wall); ledge(fp, set, G + 1.0, true, C.wall);

  // Upper storeys: a 1.0 m spandrel band on the footprint line, then a 2.7 m glass ribbon set back 0.55 m.
  for (let s = 0; s < N; s++) {
    const y = G + s * FH;
    wall(set, y + 1.0, y + FH, C.glass);
    if (s > 0) { wall(fp, y - 0.1, y + 1.0, C.wall); ledge(fp, set, y + 1.0, true, C.wall); }
    ledge(fp, set, y + FH - 0.1, false, C.soffit);
  }
  // Roof: a band over the top storey, the parapet (outer face, coping, inner face) and the roof slab.
  wall(lip, top - 0.1, top + 1.2, C.parapet); ledge(lip, par, top + 1.2, true, C.parapet);
  wall(par.slice().reverse(), top, top + 1.2, C.parapet);      // reversed ring: faces into the roof
  cap(par, top + 0.05, C.roof);

  // Off-white corner piers at every vertex, slim fins every ~3 m along each edge, every other one carried down to the
  // ground as a colonnade column. The middle third of each long edge gets the warm tan band of the newer blocks:
  // tan fins and tan spandrel panels a few cm proud of the spandrels.
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz);
    const rot = Math.atan2(-dz, dx), o = out(a, b), band = L > 12;
    if (L > 2.5) {
      const k = Math.max(1, Math.round(L / 3.1));
      for (let j = 1; j < k; j++) {
        const t = j / k, x = a[0] + dx * t + o[0] * 0.2, z = a[1] + dz * t + o[2] * 0.2, mid = band && t > 0.3 && t < 0.7;
        const y0 = j % 2 ? G + 0.4 : 0.45;
        box(0.22, top - y0 - 0.2, 0.9, x, y0, z, mid ? C.tan : C.fin, rot);
      }
    }
    if (band) {
      const at = (t, y, d = 0.04) => [a[0] + dx * t + o[0] * d, y, a[1] + dz * t + o[2] * d];
      for (let s = 0; s < N; s++) { const y = G + s * FH, y0 = s ? y - 0.1 : G - 0.6;
        quad(at(0.3, y0), at(0.7, y0), at(0.7, y + 1.0), at(0.3, y + 1.0), o, C.tan); }
      quad(at(0.3, top - 0.1, 0.16), at(0.7, top - 0.1, 0.16), at(0.7, top + 1.2, 0.16), at(0.3, top + 1.2, 0.16), o, C.tan);
    }
    // pier on vertex i, turned to bisect the corner
    const pv = ring[(i - 1 + n) % n], o0 = out(pv, a), bis = Math.atan2(-(o0[0] + o[0]), -(o0[2] + o[2]));
    box(1.5, top + 1.5, 1.5, a[0], -0.3, a[1], C.wall, bis);
  }

  // Rooftop stair/lift cores and water tanks, kept to points inside the footprint (positions inferred: pod centres).
  for (const [x, z, w, d] of [[598, 10, 7, 9], [612, 72, 7, 6], [665, 100, 9, 7], [702, 60, 6, 8], [703, -20, 7, 9], [622, 140, 6, 6], [715, 125, 6, 6]]) {
    if (!inside(x, z) || !inside(x - w / 2, z - d / 2) || !inside(x + w / 2, z + d / 2)) continue;
    box(w, 3.6, d, x, top, z, C.core);
    box(w + 0.5, 0.35, d + 0.5, x, top + 3.6, z, C.parapet);
    box(2.6, 1.8, 2.6, x + w / 2 - 1.4, top + 3.95, z - d / 2 + 1.4, C.tank);
  }

  // Porte-cochere canopies where the OSM driveway loops touch the walls (inferred entrances): a slab on two columns,
  // out from the nearest edge at about point p.
  for (const [px, pz, w, dep] of [[617, 44, 11, 7], [695.5, 26, 11, 7], [660, 72, 14, 8], [609.5, -2, 9, 6], [688, -28, 9, 6]]) {
    let best = null;
    for (let i = 0; i < n; i++) {
      const a = ring[i], b = ring[(i + 1) % n], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz;
      const t = Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / L2)), qx = a[0] + dx * t, qz = a[1] + dz * t;
      const dd = Math.hypot(px - qx, pz - qz); if (!best || dd < best.dd) best = { dd, qx, qz, rot: Math.atan2(-dz, dx), o: out(a, b) };
    }
    const { qx, qz, rot, o } = best, cx = qx + o[0] * dep / 2, cz = qz + o[2] * dep / 2;
    box(w, 0.55, dep + 1.5, cx, G - 0.55, cz, C.canopy, rot);
    for (const s of [-1, 1]) {
      const ex = cx + o[0] * (dep / 2 - 0.6) + Math.cos(rot) * s * (w / 2 - 0.8), ez = cz + o[2] * (dep / 2 - 0.6) - Math.sin(rot) * s * (w / 2 - 0.8);
      box(0.55, G - 0.5, 0.55, ex, -0.3, ez, C.column, rot);
    }
    box(w + 1, 0.3, dep + 1, cx, -0.15, cz, C.paving, rot);   // raised drop-off paving under it
  }

  const soup = new THREE.BufferGeometry();
  soup.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  soup.setAttribute('normal', new THREE.Float32BufferAttribute(Nn, 3));
  soup.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 3));
  const geo = mergeGeometries([soup, ...parts.map(g => { g = g.toNonIndexed(); g.deleteAttribute('uv'); return g; })]);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = building.base;
  return mesh;
}

// PHOTOS (Wikimedia Commons, checked 2026-12-14):
// - Viewed: "S-MH and T-MH VIT, Vellore Campus.jpg" (men's hostel towers, not PRP): source of the off-white + tan
//   colours and the glazed ground storey. No Commons file of Pearl Research Park exists (searched "Pearl Research
//   Park", "Perl Research Park", "PRP Vellore", "VIT Vellore", "Vellore Institute of Technology campus").
// - Inferred, no photo: storey count (8, from OSM building:levels), ribbon glazing and fins, colonnade, roof cores,
//   entrance canopies (placed where OSM driveway loops meet the walls), uniform height over all wings.

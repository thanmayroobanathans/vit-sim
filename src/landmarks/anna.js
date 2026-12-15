// landmarks/anna.js: Anna Auditorium (OSM w1548342976), the auditorium north of the main road, opposite MB.
//
// UNVERIFIED: no ground-level photo of Anna Auditorium could be found or viewed (Commons searches for "Anna
// Auditorium" returned 0 files; Wikimedia then rate-limited this machine). This is a restrained VIT treatment over the
// real footprint, borrowing the campus vocabulary from photos of neighbouring VIT Vellore blocks that WERE viewed:
//   "File:VIT main building.jpg" (MB, across the road): off-white render, round-arched tall glazing in deep niches,
//     flat parapet roofs, a low raised attic over the entrance.
//   "File:Vituniversity.jpg" (main gate plaza): off-white square towers, flat tops, plain cream walls.
// Inferred (no photo): everything specific to this building. The entrance faces south (the OSM footway and the main
// road run along that side, MB and the gate lie that way; CS Hall abuts the north wall), so the south face gets a deep
// colonnaded porch, an arched glazed lobby wall and a name band; the hall is a windowless pilastered box with exit
// doors and high slit windows; a stage fly tower at the north end reaches the OSM height (15.3 m).
// One merged geometry, one draw call with the shared material.
export default function anna({ THREE, building, palette, paint, mergeGeometries, material }) {
  const C = {
    wall: '#ece4d4',   // off-white render: "VIT main building.jpg" / "Vituniversity.jpg"
    trim: '#f7f2e8',   // brighter columns, cornices, pilasters: same photos
    plinth: '#b9ab92', roof: '#bdb3a2', steps: '#c9bfae',
    glass: palette.glass, // kept at palette.glass so a shared night-window change can find it
    door: '#5e4b3a',   // inferred: timber exit doors
    sign: '#6f5d4b',   // inferred: bronze-toned name board over the porch
    soffit: '#d8cdb8',
  };
  const [x0, z0, x1, z1] = building.box, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const hw = (x1 - x0) / 2, hd = (z1 - z0) / 2, H = building.h;
  const parts = [], add = (g, col) => parts.push(paint(g, col));
  // box by extents (local metres; +z is south, the entrance side)
  const bx = (xa, xb, ya, yb, za, zb, col) =>
    add(new THREE.BoxGeometry(xb - xa, yb - ya, zb - za).translate((xa + xb) / 2, (ya + yb) / 2, (za + zb) / 2), col);

  const F = 0.6, roofY = 12.4, parY = 13.4, porch = 5.2, zf = hd - porch; // floor, hall roof, parapet top, lobby wall z
  const t = 0.35; // pilaster / parapet depth

  // plinth (sunk 0.5 m) and entrance steps along the porch
  bx(-hw, hw, -0.5, F, -hd, hd, C.plinth);
  bx(-12, 12, -0.5, 0.4, hd, hd + 0.45, C.steps);
  bx(-12, 12, -0.5, 0.2, hd + 0.45, hd + 0.9, C.steps);

  // hall: walls set t inside the footprint so pilasters and parapets land on its edge
  bx(-hw + t, hw - t, F, roofY, -hd + t, zf - 0.6, C.wall);
  bx(-hw + t, hw - t, roofY, roofY + 0.12, -hd + t, zf - 0.6, C.roof);
  // parapet round the hall roof (front edge is the porch attic, below)
  bx(-hw, hw, roofY - 0.3, parY, -hd, -hd + t, C.trim);
  bx(-hw, -hw + t, roofY - 0.3, parY, -hd + t, zf, C.trim);
  bx(hw - t, hw, roofY - 0.3, parY, -hd + t, zf, C.trim);

  // side walls: pilasters, high slit windows and exit doors per bay (east and west)
  const bays = 6, bz0 = -hd + 1.2, bz1 = zf - 1.2, bw = (bz1 - bz0) / bays;
  for (const s of [-1, 1]) {
    const xo = s * hw, xi = s * (hw - t), xg = s * (hw - t + 0.04);
    for (let i = 0; i <= bays; i++) {
      const z = bz0 + i * bw;
      bx(Math.min(xo, xi), Math.max(xo, xi), F, roofY - 0.3, z - 0.45, z + 0.45, C.trim);
    }
    for (let i = 0; i < bays; i++) {
      const zc = bz0 + (i + 0.5) * bw;
      bx(Math.min(xi, xg), Math.max(xi, xg), 7.6, 10.8, zc - 0.7, zc + 0.7, C.glass);
      if (i % 2) bx(Math.min(xi, xg), Math.max(xi, xg), F, F + 2.4, zc - 1.0, zc + 1.0, C.door);
    }
  }

  // stage fly tower over the north end, reaching the OSM height
  const ft = H - 0.9;
  bx(-12, 12, roofY, ft, -hd + t, -hd + 11, C.wall);
  bx(-12.25, 12.25, ft, H, -hd + t - 0.25, -hd + 11.25, C.trim);
  bx(-12.1, 12.1, parY + 0.2, parY + 0.5, -hd + t - 0.1, -hd + 11.1, C.trim);
  bx(-11.7, 11.7, ft, ft + 0.6, -hd + t + 0.3, -hd + 10.7, C.roof);

  // lobby wall behind the porch: five round-arched glazed openings (MB vocabulary), glass set just behind it
  const lw = 2 * (hw - t), lh = 10.2 - F, n = 5, step = lw / n, r = 1.35, spring = 6.6;
  const shape = new THREE.Shape(); shape.moveTo(-lw / 2, 0); shape.lineTo(lw / 2, 0); shape.lineTo(lw / 2, lh); shape.lineTo(-lw / 2, lh); shape.closePath();
  for (let i = 0; i < n; i++) {
    const xc = -lw / 2 + (i + 0.5) * step, rr = i === 2 ? r * 1.3 : r, sp = i === 2 ? spring + 0.4 : spring, p = new THREE.Path();
    p.moveTo(xc - rr, 0.01); p.lineTo(xc + rr, 0.01);
    for (let k = 0; k <= 10; k++) { const a = (k / 10) * Math.PI; p.lineTo(xc + Math.cos(a) * rr, sp + Math.sin(a) * rr); }
    p.closePath(); shape.holes.push(p);
  }
  add(new THREE.ExtrudeGeometry(shape, { depth: 0.45, bevelEnabled: false, curveSegments: 1 }).translate(0, F, zf - 0.45), C.wall);
  bx(-hw + t, hw - t, F, 10.2, zf - 0.6, zf - 0.5, C.glass);
  for (let i = 0; i < n; i++) { const xc = -lw / 2 + (i + 0.5) * step, rr = i === 2 ? r * 1.3 : r, sp = i === 2 ? spring + 0.4 : spring;
    bx(xc - rr, xc + rr, F + sp - 0.15, F + sp + 0.15, zf - 0.5, zf - 0.42, C.trim);   // transom at the arch spring
    bx(xc - 0.08, xc + 0.08, F, F + sp, zf - 0.5, zf - 0.42, C.trim); }               // centre mullion
  bx(-hw + t, hw - t, 10.2, roofY, zf - 0.6, zf, C.wall);

  // porch: end piers, eight square piers, a deep entablature with the name band, and a raised attic in the middle
  bx(-hw, -hw + 2.2, F, roofY, zf, hd, C.wall);
  bx(hw - 2.2, hw, F, roofY, zf, hd, C.wall);
  const cols = 8, cs = (2 * hw - 6) / (cols - 1);
  for (let i = 0; i < cols; i++)
    bx(-hw + 3 + i * cs - 0.5, -hw + 3 + i * cs + 0.5, F, 10.3, hd - 1.5, hd - 0.5, C.trim); // square piers, as MB's
  bx(-hw + 2.2, hw - 2.2, 10.0, 10.3, zf, hd - 0.2, C.soffit);          // porch ceiling, seen from below
  bx(-hw, hw, 10.3, parY, zf, hd, C.wall);                               // entablature
  bx(-hw - 0.15, hw + 0.15, parY - 0.35, parY, zf - 0.15, hd + 0.15, C.trim); // cornice
  bx(-hw - 0.1, hw + 0.1, 10.3, 10.6, zf, hd + 0.1, C.trim);             // architrave line
  bx(-7, 7, 11.3, 12.3, hd, hd + 0.06, C.sign);                         // name board
  bx(-10, 10, parY, H - 0.3, hd - 2.0, hd, C.wall);                     // raised attic over the entrance
  bx(-10.2, 10.2, H - 0.3, H, hd - 2.2, hd + 0.15, C.trim);

  const geo = mergeGeometries(parts.map(g => (g.index ? g.toNonIndexed() : g).deleteAttribute('uv')));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(cx, building.base, cz);
  return mesh;
}

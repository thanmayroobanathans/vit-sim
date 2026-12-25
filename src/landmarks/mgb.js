// landmarks/mgb.js: MGB · Mahatma Gandhi Block (OSM w741165347), home of the Era Sezhiyan auditorium (no interiors in v1).
// Footprint: the OSM rectangle, ~89.4 x 44.7 m, long side east-west. Built in a local frame aligned with the north edge
// (u = local x along it, eastwards; local z across it, southwards), then rotated and placed on the footprint centre.
// One merged geometry, one draw call, the shared material.
//
// 2026-12-25 (found, NOT yet applied): collegedunia "Gandhi-block1_0.jpg" (inauguration day, 2019): deep white
// cantilevered frames, brick-red perforated jali panels, dark recessed glass, glass-balustrade terraces, wide entrance
// steps; vit.ac.in: 5 floors (lower ground to second + mezzanine), School of Architecture and Design, IGBC platinum.
// UNVERIFIED: no ground-level photo of MGB could be found (Wikimedia Commons has none; VIT's site and Mapillary are blocked
// here), so everything above the footprint is inferred: 5 storeys from the OSM 19 m (a guess, not a tag), a recessed
// window grid, brick-red end stair towers and central bay, the north (road-side) entrance. The palette is VIT's general
// vocabulary: off-white concrete ("VIT university, vellore.jpg", the main gate) and brick-red cladding with white frames
// ("MBA Block.jpg", which is VIT Chennai). Window glass is palette.glass (#4e5b66) so a shared night-window change can find it.
const C = {
  wall: '#ece4d4', band: '#f6f1e6', red: '#b5523a', glass: '#4e5b66', recess: '#56626c',
  plinth: '#9d9282', roof: '#b9ae9c', parapet: '#efe8da', tank: '#d8d2c6', canopy: '#e9e2d3', steps: '#c7bba5',
};

export default function mgb({ THREE, building, paint, mergeGeometries, material }) {
  const r = building.rings[0];
  const cx = r.reduce((s, p) => s + p[0], 0) / r.length, cz = r.reduce((s, p) => s + p[1], 0) / r.length;
  const [nw, ne, se, sw] = r; // ring order in the data: NW, NE, SE, SW
  const L = (Math.hypot(ne[0] - nw[0], ne[1] - nw[1]) + Math.hypot(se[0] - sw[0], se[1] - sw[1])) / 2;
  const D = (Math.hypot(sw[0] - nw[0], sw[1] - nw[1]) + Math.hypot(se[0] - ne[0], se[1] - ne[1])) / 2;
  const ang = Math.atan2(ne[1] - nw[1], ne[0] - nw[0]); // rotation of the long edge from +x
  const parts = [];
  const box = (w, h, d, x, y, z, col) => parts.push(paint(new THREE.BoxGeometry(w, h, d).translate(x, y + h / 2, z), col));
  const cyl = (rad, h, x, y, z, col, seg = 10) => parts.push(paint(new THREE.CylinderGeometry(rad, rad, h, seg).translate(x, y + h / 2, z), col));

  const FH = 3.6, G = 0.6;                                     // storey height (VIT academic blocks), floor above the pad
  const N = Math.max(3, Math.round((building.h - 1.7) / FH));  // storeys from the map height: 19 m -> 5 (no photo to count)
  const top = G + N * FH;                                      // roof slab level
  const t = 0.7;                                               // window recess depth behind the wall plane
  const endW = 6.5, cw = 15;                                   // end stair towers, central entrance bay (long faces)

  // Plinth, sunk 0.5 m into the pad.
  box(L + 1.2, G + 0.5, D + 1.2, 0, -0.5, 0, C.plinth);
  // Core: the glass you see in every recess, set back t from the footprint edge.
  box(L - 2 * t, top - G, D - 2 * t, 0, G, 0, C.glass);

  // One facade of length `len` along local x, wall plane at z = 0, facing +z, drawn through `put` (which places it).
  // Floor bands (sill + slab edge) per storey and piers per bay make the recessed window grid; `gap` leaves the
  // middle open for the central bay.
  function facade(len, put, endW, gap, from = 1) {
    const inner = len - 2 * endW, bays = Math.max(1, Math.round(inner / 4.2)), bw = inner / bays;
    const runs = gap ? [[-inner / 2, -gap / 2], [gap / 2, inner / 2]] : [[-inner / 2, inner / 2]];
    for (let i = 0; i <= N; i++) {
      const y = G + i * FH, h = i === 0 ? 1.0 : i === N ? 0.5 : 1.25; // ground sill, spandrels, last slab edge
      for (const [a, b] of runs) put(b - a, h, t, (a + b) / 2, y - (i === 0 ? 0 : 0.35), -t / 2, i === N ? C.band : C.wall);
    }
    for (let b = 0; b <= bays; b++) {
      const x = -inner / 2 + b * bw;
      if (!gap || Math.abs(x) > gap / 2 + 0.5) put(0.55, top - G, t + 0.12, x, G, -t / 2 + 0.06, C.band); // piers, 6 cm proud
    }
    // end bays: solid brick-red stair towers, a step proud and rising above the roof
    if (endW) for (const s of [-1, 1]) put(endW, top - G + 2.6, t + 0.5, s * (len / 2 - endW / 2), G, -t / 2 + 0.25, C.red);
    if (!gap) return;
    // central bay: brick-red cheeks either side of a full-height glazed strip with white floor lines, crowned above the parapet
    const ch = 3, gw = gap - 2 * ch;
    for (const s of [-1, 1]) put(ch, top - G + 2.2, t + 0.6, s * (gap / 2 - ch / 2), G, -t / 2 + 0.3, C.red);
    put(gap, 1.4, t + 0.6, 0, top + 1.0, -t / 2 + 0.3, C.red);
    for (let i = from; i <= N; i++) put(gw, 0.22, 0.3, 0, G + i * FH - 0.3, 0.05, C.band);       // `from`: first floor line above the lobby
    for (let k = 1; k < 4; k++) put(0.15, top - G - from * FH, 0.25, -gw / 2 + k * gw / 4, G + from * FH, 0.05, C.band);
    if (from === 1) put(gw, G + 0.4, 0.3, 0, 0, 0.05, C.wall);                                    // sill where there is no lobby
  }
  // long faces: north (z -) and south (z +); local z = s * (distance out from the centre)
  for (const s of [-1, 1]) facade(L, (w, h, d, x, y, z, col) => box(w, h, d, x, y, s * (D / 2 + z), col), endW, cw, s < 0 ? 2 : 1);
  // short faces: east and west, piers between the long faces' end towers
  for (const s of [-1, 1]) facade(D - 2 * (t + 0.5), (w, h, d, x, y, z, col) => box(d, h, w, s * (L / 2 + z), y, x, col), 0, 0);

  // Roof: slab, parapet, water tanks.
  box(L - 2 * t + 0.2, 0.3, D - 2 * t + 0.2, 0, top, 0, C.roof);
  const pH = 1.1, pT = 0.25;
  box(L, pH, pT, 0, top, -D / 2 + pT / 2, C.parapet); box(L, pH, pT, 0, top, D / 2 - pT / 2, C.parapet);
  box(pT, pH, D - 2 * pT, -L / 2 + pT / 2, top, 0, C.parapet); box(pT, pH, D - 2 * pT, L / 2 - pT / 2, top, 0, C.parapet);
  box(8, 3, 5, -L / 4, top, 0, C.tank); box(8, 3, 5, L / 4, top, 0, C.tank);

  // Entrance (inferred side: north, facing the road): a double-height lobby in the central bay under a thin canopy.
  const gw = cw - 6;
  box(gw, 2 * FH - 0.3, 0.2, 0, G, -D / 2 + t - 0.05, C.recess);     // shaded lobby glass, just proud of the core
  box(gw + 2, 0.35, 2.2, 0, G + 2 * FH - 0.3, -D / 2 - 0.4, C.canopy); // canopy, 1.5 m past the footprint edge
  for (const s of [-1, 1]) cyl(0.3, 2 * FH - 0.3, s * (gw / 2 - 0.6), G, -D / 2 + 0.3, C.band);
  box(gw + 2, 0.3, 1.6, 0, G - 0.3, -D / 2 - 0.2, C.steps);           // top step, within the plinth band

  const geo = mergeGeometries(parts.map(g => (g.index ? g.toNonIndexed() : g).deleteAttribute('uv')));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(cx, building.base, cz);
  mesh.rotation.y = -ang; // local +x follows the north edge
  return mesh;
}

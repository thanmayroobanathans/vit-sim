// landmarks/anna.js: Anna Auditorium (OSM w1548342976), north of the road opposite MB; CS Hall abuts its north wall.
// Rebuilt from photos (2026-12-24); the earlier photo-less version (arched lobby, 15 m fly tower) is gone.
//
// Photos viewed, what each set:
// - vit.ac.in "Anna-Audi-1-scaled.jpg" (2560x1920, 2020-12-15, EXIF GPS 12°58'10"N 79°09'20"E = in front of the south
//   face, square-on): a long low front, plain cream render; square piers standing just proud of the wall every ~4 m;
//   a deep flat canopy whose soffit runs the full width at about 5 m; a tall plain fascia above it with faint panel
//   joints and "ANNA AUDITORIUM" in dark serif capitals right of the door; a timber double door raised ~1.5 m; round
//   laterite-rubble planters, a long bed with a red kerb, red and grey chequered paver walk.
// - collegedunia "ANNA-Auditorium1.jpg" (729x486; refs/img 007 is the same photo small; from the east end, looking
//   west along the front): the fascia lettered "ANNA AUDITORIUM அண்ணா அரங்கம்" (Tamil right of the English), the
//   door reached by a straight flight running along the wall from the west, with a solid sloped parapet, ending in a
//   landing walled on its front; the canopy ends square at the corner.
// - vit.ac.in "IMG_20201215_120358" (interior): a flat-floored hall about 7-8 m high with a stage at the north end.
// Not modelled from photos: no higher hall roof shows above the fascia in the square-on photo, so the hall roof is kept
// low (8.6 m) behind the front; the OSM 15.3 m is used only by a modest stage house at the north end (inferred). The
// side and back walls, their exit doors (placed where interiors.js opens its doorways) and the roof are inferred.
// Walls stand on the footprint, so the canopy projects 2.2 m beyond it over the garden. One merged mesh, one draw call.
import { textGeometry, textWidth } from './lettering.js';

const C = {
  wall: '#ebe4cc', fascia: '#ede8d8', joint: '#cfc8b4', soffit: '#d6cfb8', pier: '#efe9d6', plinth: '#9a9282',
  roof: '#bdb5a5', door: '#6b4a2e', frame: '#4b3a2a', stair: '#e6e0cf', letter: '#3b3a38', step: '#c9c2b0',
  laterite: '#9a5a3c', shrub: '#4d6d2c', palm: '#5f7f35', kerb: '#b34a3a', bed: '#5e7a34',
};
const X0 = 573.95, X1 = 613.75, Z0 = 198.3, Z1 = 233.85;  // the footprint (an axis-aligned 39.8 x 35.6 m box)
const SOFF = 5.0, FTOP = 7.0, OUT = 2.2, HALL = 8.6, STAGE = 11.4, DOORX = 593.85, LAND = 1.5;

export default function anna({ THREE, building, palette, paint, mergeGeometries, material }) {
  const parts = [], add = (g, col) => parts.push(paint(g.index ? g.toNonIndexed() : g, col));
  const box = (x0, x1, y0, y1, z0, z1, col) => add(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), col);
  const ZF = Z1 + OUT; // fascia face

  // ---- the hall and the front block
  box(X0, X1, -0.6, 0.35, Z0, Z1, C.plinth);
  box(X0 + 0.02, X1 - 0.02, 0.35, FTOP - 0.3, Z1 - 6, Z1, C.wall);          // front block (lobby)
  box(X0, X1, 0.35, HALL, Z0, Z1 - 6, C.wall);                              // hall
  box(X0 - 0.12, X1 + 0.12, HALL, HALL + 0.22, Z0 - 0.12, Z1 - 5.88, C.fascia); // hall coping
  box(X0 + 0.3, X1 - 0.3, HALL - 0.1, HALL + 0.05, Z0 + 0.3, Z1 - 6.3, C.roof);
  box(582, 606, HALL, STAGE, Z0, Z0 + 9.5, C.wall);                         // stage house (inferred)
  box(581.85, 606.15, STAGE, STAGE + 0.2, Z0 - 0.15, Z0 + 9.65, C.fascia);
  box(X0 + 0.3, X1 - 0.3, FTOP - 0.35, FTOP - 0.25, Z1 - 5.7, Z1, C.roof);   // front block roof, inside the fascia
  // pilasters and high louvred slits along the hall's sides; exit doors where interiors.js opens its doorways
  for (const [xw, s] of [[X0, -1], [X1, 1]]) {
    const xo = xw + s * 0.25, xa = Math.min(xw, xo), xb = Math.max(xw, xo);
    const dz = 216.6; // doorway centre (both sides): no pilaster in front of it
    for (let z = Z0 + 2; z < Z1 - 6; z += 5.2) if (Math.abs(z - dz) > 1.6) box(xa, xb, 0.35, HALL, z - 0.35, z + 0.35, C.pier);
    for (let z = Z0 + 4.6; z < Z1 - 8; z += 5.2) box(Math.min(xw, xw + s * 0.03), Math.max(xw, xw + s * 0.03), 5.6, 7.4, z - 0.6, z + 0.6, '#7b7a72');
    const xh = xw + s * 1.3;
    box(Math.min(xw, xh), Math.max(xw, xh), 2.7, 2.95, dz - 1.6, dz + 1.6, C.soffit); // hood over the exit door
    box(Math.min(xh, xh - s * 0.12), Math.max(xh, xh - s * 0.12), 2.95, 3.2, dz - 1.6, dz + 1.6, C.fascia);
  }
  // the canopy: soffit slab, the tall lettered fascia with its end returns and panel joints
  box(X0 - 0.2, X1 + 0.2, SOFF, SOFF + 0.25, Z1, ZF - 0.05, C.soffit);
  box(X0 - 0.2, X1 + 0.2, SOFF - 0.05, FTOP, ZF - 0.3, ZF, C.fascia);
  for (const x of [X0 - 0.2, X1 - 0.1]) box(x, x + 0.3, SOFF - 0.05, FTOP, Z1 - 0.2, ZF, C.fascia);
  box(X0 - 0.1, X1 + 0.1, FTOP - 0.35, FTOP - 0.25, Z1, ZF - 0.3, C.roof); // canopy roof
  for (let x = X0 + 2.4; x < X1; x += 2.45) box(x - 0.012, x + 0.012, SOFF + 0.1, FTOP - 0.05, ZF, ZF + 0.005, C.joint);
  const lettering = (key, x, y, cap) => add(textGeometry(THREE, key, cap).translate(x, y, ZF + 0.02), C.letter);
  const capEn = 0.5, wEn = textWidth('anna', capEn), hTa = capEn * 26 / 18, wTa = textWidth('anna_ta', hTa);
  const xEn = DOORX + 1.9;                                   // right of the door, as in the square-on photo
  lettering('anna', xEn, 6.0, capEn);
  lettering('anna_ta', xEn + wEn / 2 + 1.2 + wTa / 2, 6.0, hTa);
  // square piers proud of the wall, carrying the soffit line
  for (let i = 0; i < 10; i++) { const x = X0 + 1.05 + i * (X1 - X0 - 2.1) / 9; box(x - 0.35, x + 0.35, -0.4, SOFF, Z1, Z1 + 0.45, C.pier); }
  box(X0, X1, 0.35, 0.55, Z1, Z1 + 0.03, C.plinth);
  // the raised timber door, its landing and the flight along the wall from the west, with solid parapets
  box(DOORX - 1.25, DOORX + 1.25, LAND, LAND + 2.75, Z1, Z1 + 0.04, C.frame);
  box(DOORX - 1.1, DOORX + 1.1, LAND, LAND + 2.6, Z1 + 0.04, Z1 + 0.07, C.door);
  box(DOORX - 0.03, DOORX + 0.03, LAND, LAND + 2.6, Z1 + 0.07, Z1 + 0.09, C.frame);
  box(DOORX - 1.9, DOORX + 1.85, -0.4, LAND, Z1, Z1 + 1.55, C.step);                 // landing
  box(DOORX - 1.9, DOORX + 1.85, -0.4, LAND + 1.0, Z1 + 1.55, Z1 + 1.75, C.stair);   // its front parapet
  box(DOORX + 1.65, DOORX + 1.85, -0.4, LAND + 1.0, Z1 + 0.45, Z1 + 1.55, C.stair);
  const n = 10, run = 0.32, xs = DOORX - 1.9 - n * run;                                // the flight rises eastward
  for (let j = 0; j < n; j++) box(xs + j * run, xs + (j + 1) * run, -0.4, (j + 1) * LAND / n, Z1, Z1 + 1.4, C.step);
  const par = new THREE.Shape([new THREE.Vector2(xs - 0.2, -0.4), new THREE.Vector2(DOORX - 1.9, -0.4),
    new THREE.Vector2(DOORX - 1.9, LAND + 1.0), new THREE.Vector2(xs - 0.2, 1.0)]);
  add(new THREE.ExtrudeGeometry(par, { depth: 0.2, bevelEnabled: false }).translate(0, 0, Z1 + 1.4), C.stair);
  // garden: round laterite planters with shrubs and palms, the long bed with the red kerb (photo 2020)
  for (const x of [577.5, 580.5, 583.5, 586.5, 600.5, 604, 607.5, 611]) {
    add(new THREE.CylinderGeometry(0.62, 0.68, 0.7, 8).translate(x, 0.2, Z1 + 3.4), C.laterite);
    add(new THREE.DodecahedronGeometry(0.75, 0).scale(1, 1.15, 1).translate(x, 1.25, Z1 + 3.4), x > 600 ? C.palm : C.shrub);
  }
  box(587.5, 607.5, -0.3, 0.32, Z1 + 4.6, Z1 + 6.6, C.kerb);
  box(587.7, 607.3, 0.32, 0.38, Z1 + 4.8, Z1 + 6.4, C.bed);

  const geo = mergeGeometries(parts.map(g => { if (g.attributes.uv) g.deleteAttribute('uv'); return g; }));
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(0, building.base, 0);
  return mesh;
}

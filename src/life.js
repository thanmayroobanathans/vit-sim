// life.js: campus life. Students on the paths, campus buses and battery cabs on loops, cyclists and scooters, parked
// two-wheelers and bicycles at the blocks, hostels and food courts, and autos and town traffic on the main-gate road.
// Contract with main.js (like grass/props/water/rail):
//   buildLife({ THREE, data, heightAt, buildings, preset }) -> { group, update(camera, dt, hour), collide(pos), stats }
// update gets the clock hour main.js runs the sky on; collide(player.pos) runs after the player moves (vehicles brake
// for the player and push them out of their bodies).
//
// Draw calls (one InstancedMesh per kind, all on two shared materials, all instances re-packed every frame so hidden
// ones cost nothing): people near, people far (a 60-triangle LOD), bus, battery cab, auto, car (moving and parked),
// riders (scooter or bicycle with rider: one mesh, the kind picked per instance), parked two-wheelers (scooter or
// motorbike), parked bicycles. People walk in the vertex shader (legs and arms swing about hip and shoulder);
// pure logic (network, schedules, routes, braking) lives in life-core.js and is tested in tests/life.test.mjs.
//
// Smart crowds and traffic (game theory, all pure and tested):
//   life-trips.js  who goes where by the clock: VIT's class changes (FFCS slots), lunch, evenings; a gravity model
//                  splits each place's trips over hostels, academic blocks, the library, food courts and grounds
//   life-game.js   route choice as a congestion game: the Wardrop (Nash) equilibrium on the walk network's junction
//                  graph (BPR link costs, path-based gradient projection, a few origins a frame, one sweep every
//                  T.sweep s); travellers are drawn from its route flows by Little's law and walk slower on crowded
//                  links. The walk network is stitched across OSM gaps and joined through the railway subways.
//   life-yield.js  giving way as a game of chicken (right of way, waiting time, speed, impatience; risk dominance and
//                  a fixed tie-break): students crossing vs vehicles, vehicles at junctions (one go-ahead at a time);
//                  vehicles also brake for anyone in their lane.
// stats (toolkit.info.life): travellers, wanderers, gap (relative gap of the last sweep), yieldsPerMin, crossing,
// waitingToCross, cpu { game, people, vehicles } ms, game { ods, origins, demand, byPurpose, places, sweeps,
// gapHistory, expected, yields }; debug: busiest(n), crossings(), stopped(), sim(sec, until), places, placeDebug().
//
// Looks, from photos (see the life report): SML midi-buses, white with a black glazed band, an amber side stripe and a
// thin pink line on the bumper (vit.ac.in photos 049 and 061); students in shirts, T-shirts and kurtis with VIT's
// light-blue lanyard and ID card, backpacks (vit.ac.in student.webp); cars parked at an angle on the main-gate roads and
// a yellow bus among them (infra_image1). Battery cabs (6 and 8 seats, solar roofs) and "no motor vehicles for hostel
// residents, bicycles encouraged" are from VIT's green-audit report; their exact body is INFERRED (no photo found).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, LIGHT, FOG, palette } from './look.js';
import { inside, rng, toPts, centroid, area, closest } from './geom.js';
import * as C from './life-core.js';
import * as Gm from './life-game.js';
import * as Tr from './life-trips.js';
import * as Y from './life-yield.js';
import { HOSTELS } from './landmarks/hostel.js';
import { sidestep, separate } from './physics.js';

const TUNE = {
  low: { people: 200, radius: 150, sweep: 4, perFrame: 2, lod: 32, vehR: 320, bus: 3, shuttle: 3, car: 5, rider: 10, auto: 8, gcar: 4, grider: 6,
    parkR: 100, parkCap: { two: 220, cycle: 220, car: 30 }, stand: 6 },
  high: { people: 620, radius: 250, sweep: 3, perFrame: 4, lod: 65, vehR: 560, bus: 6, shuttle: 6, car: 12, rider: 28, auto: 14, gcar: 9, grider: 14,
    parkR: 170, parkCap: { two: 600, cycle: 600, car: 80 }, stand: 10 },
};
TUNE.ultra = { ...TUNE.high, people: 820, radius: 280, lod: 80, parkR: 220, parkCap: { two: 900, cycle: 900, car: 110 } };

// ---- colours (sRGB) ---------------------------------------------------------------------------------------------------
const SKIN = ['#8d5a3b', '#a96f47', '#c68a5e', '#7a4b31', '#b97a50', '#d9a27a'];
const HAIR = ['#141110', '#1d1714', '#2a1f19', '#100e0d'];
// 0-9 shirts and T-shirts, 10-15 kurtis
const SHIRT = ['#f1efe9', '#bcd3e8', '#8fa7c4', '#2f3d5c', '#222326', '#8b8e93', '#d9ccb0', '#6e2a33', '#6b6b45', '#5c7694',
  '#ece8e4', '#1f1f22', '#c9962e', '#2f7c7a', '#d88aa0', '#7b2737'];
const PANTS = ['#3a4b6b', '#26324a', '#1f2022', '#5d6066', '#b8a888', '#2a3550', '#e7e3dc', '#1a1a1d'];
const BAG = ['#1e1f22', '#25314d', '#5b5e63', '#9a2b2b', '#2f4a3a', '#5a2430'];
const SHOE = ['#ecebe6', '#202022', '#5a4030', '#8a8c90'];
const LANYARD = '#3d9be0', CARD = '#f4f4f0';
const CAR_COLS = ['#f0f0ee', '#f0f0ee', '#f2f1ec', '#b9bcc0', '#b9bcc0', '#6c7075', '#a4242a', '#2f4f86', '#1e1f22', '#5a1f24', '#c8b89a'];
const TWO_COLS = ['#f0f0ee', '#1e1f22', '#1e1f22', '#6c7075', '#a4242a', '#2f4f86', '#b9bcc0', '#3c4a3a', '#7a1f25'];
const CYCLE_COLS = ['#1b1b1d', '#1b1b1d', '#1b1b1d', '#a02626', '#244a8a', '#5b5e63', '#2f6b3c', '#e3e1dc', '#c46a1c'];
const RIDER_SHIRT = ['#f1efe9', '#bcd3e8', '#2f3d5c', '#222326', '#8b8e93', '#6e2a33', '#d9ccb0', '#5c7694', '#2f7c7a'];
const AUTO_COLS = ['#f0c02c', '#f0c02c', '#f0c02c', '#eab526', '#2f8a4c']; // TN autos: yellow, some green (INFERRED)
const KHAKI = '#b8a27a';
const lin = hex => new THREE.Color(hex);

// ---- geometry kit: non-indexed, flat normals, vertex colour + aTint (1 instance colour, 2 second instance colour) +
// aMat (x glow at night: >0 lamp in its own colour, <0 lit interior; y gloss) + aKindV (-1 shared, else the kind) ---
function part(geo, hex, { tint = 0, glow = 0, gloss = 0, kind = -1 } = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (g.attributes.uv1) g.deleteAttribute('uv1');
  g.computeVertexNormals();
  const n = g.attributes.position.count, c = lin(hex), col = new Float32Array(n * 3), mat = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; mat[i * 2] = glow; mat[i * 2 + 1] = gloss; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aTint', new THREE.BufferAttribute(new Float32Array(n).fill(tint), 1));
  g.setAttribute('aMat', new THREE.BufferAttribute(mat, 2));
  g.setAttribute('aKindV', new THREE.BufferAttribute(new Float32Array(n).fill(kind), 1));
  return g;
}
const box = (w, h, d, x, y, z, hex, o) => part(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex, o);
const boxR = (w, h, d, rx, x, y, z, hex, o) => part(new THREE.BoxGeometry(w, h, d).rotateX(rx).translate(x, y, z), hex, o);
// a wheel: axle along x
const wheel = (r, w, x, y, z, hex = '#1c1c1e', seg = 10, o) => part(new THREE.CylinderGeometry(r, r, w, seg).rotateZ(Math.PI / 2).translate(x, y, z), hex, o);
// a side profile [z, y][] extruded across the body (width w, centred on x 0): shape x -> world z, extrusion -> x
function profile(pts, w, hex, o) {
  const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y))), { depth: w, bevelEnabled: false });
  return part(g.rotateY(-Math.PI / 2).translate(w / 2, 0, 0), hex, o);
}
// a flat polygon [z, y][] on the side at x, facing +x (side 1) or -x (side -1)
function sidePane(pts, x, side, hex, o) {
  const g = new THREE.ShapeGeometry(new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(side > 0 ? -z : z, y))));
  return part(g.rotateY(side * Math.PI / 2).translate(x, 0, 0), hex, o);
}
const cat = parts => mergeGeometries(parts);

// ---- vehicle models (face -Z, ground at y 0) ------------------------------------------------------------------------
const GLASS = '#1b2026', GLOW_HEAD = '#fff2d2', GLOW_TAIL = '#d3291f', TYRE = '#1c1c1e', HUB = '#a9adb1', BLACK = '#15181b';

// SML midi-bus as in vit.ac.in photos 049/061: white, black glazed band all round, amber stripe, black front band with
// two lamp clusters, pink line on the bumper, rabbit-ear mirrors, roof AC pod. 9.4 x 2.45 x 3.3 m.
function busGeo() {
  const L = 9.4, W = 2.45, f = -L / 2, r = L / 2, P = [];
  P.push(box(W, 0.98, L, 0, 0.8, 0, '#efefeb', { tint: 1 }));                       // lower body
  P.push(box(W + 0.02, 1.15, L - 0.7, 0, 1.86, 0.15, GLASS, { gloss: 0.85, glow: -0.35 })); // side glazing band
  P.push(box(W, 0.55, L, 0, 2.71, 0, '#efefeb', { tint: 1 }));                       // upper body
  P.push(box(W, 1.15, 0.55, 0, 1.86, f + 0.27, '#efefeb', { tint: 1 }));            // front pillar block
  P.push(box(W - 0.16, 1.5, 0.06, 0, 1.92, f - 0.01, GLASS, { gloss: 0.9, glow: -0.2 })); // windscreen
  P.push(box(W - 0.2, 0.12, L - 0.35, 0, 3.04, 0, '#e2e2de'));                       // roof
  P.push(box(1.5, 0.24, 2.8, 0, 3.2, 0.9, '#dcdcd8'));                               // roof AC pod
  P.push(box(W * 0.78, 0.24, 0.05, 0, 0.96, f - 0.02, BLACK));                       // black front band
  for (const x of [-0.86, 0.86]) P.push(box(0.5, 0.2, 0.05, x, 0.98, f - 0.03, GLOW_HEAD, { glow: 1.4 })); // lamps
  P.push(box(W + 0.04, 0.3, 0.14, 0, 0.47, f - 0.04, '#efefeb', { tint: 1 }));      // bumper
  P.push(box(W + 0.05, 0.04, 0.15, 0, 0.33, f - 0.04, '#d98b93'));                  // pink line
  P.push(box(0.52, 0.13, 0.02, 0, 0.62, f - 0.12, '#f4f4ee'));                      // plate
  P.push(box(W + 0.03, 0.07, L - 1.3, 0, 1.16, 0.2, '#e9a23b'));                    // amber stripe
  P.push(box(0.03, 1.95, 0.95, -W / 2 - 0.02, 1.35, f + 1.15, GLASS, { gloss: 0.8, glow: -0.3 })); // door (kerb side)
  P.push(box(W - 0.1, 0.3, L - 0.9, 0, 0.3, 0, '#2a2c2e'));                         // skirt
  for (const s of [-1, 1]) {                                                         // rabbit-ear mirrors
    P.push(box(0.05, 0.05, 0.55, s * 1.2, 2.62, f - 0.18, BLACK));
    P.push(box(0.07, 0.36, 0.14, s * 1.2, 2.38, f - 0.46, BLACK));
  }
  P.push(box(W - 0.3, 0.95, 0.05, 0, 2.05, r + 0.01, GLASS, { gloss: 0.8, glow: -0.3 })); // rear window
  for (const x of [-1.02, 1.02]) P.push(box(0.22, 0.42, 0.05, x, 1.05, r + 0.02, GLOW_TAIL, { glow: 1 }));
  P.push(box(W + 0.04, 0.28, 0.12, 0, 0.47, r + 0.03, '#efefeb', { tint: 1 }));
  for (const z of [f + 2.0, r - 2.3]) for (const s of [-1, 1]) {
    P.push(wheel(0.48, 0.3, s * (W / 2 - 0.2), 0.48, z));
    P.push(wheel(0.27, 0.32, s * (W / 2 - 0.2), 0.48, z, HUB, 8));
  }
  return cat(P);
}

// battery cab: open 8-seater, white tub, three benches, solar panels on a slim roof (INFERRED body: VIT's report
// names "6 and 8 seater" solar cars; no photo found). Driver always, passengers when aKind is 1. 3.7 x 1.4 x 2.05 m.
function shuttleGeo() {
  const L = 3.7, W = 1.4, f = -L / 2, P = [];
  P.push(box(W, 0.42, L, 0, 0.56, 0, '#f1f1ee', { tint: 1 }));                       // tub
  P.push(box(W - 0.06, 0.4, 0.55, 0, 0.95, f + 0.3, '#f1f1ee', { tint: 1 }));        // nose / dash
  P.push(box(W - 0.2, 0.62, 0.04, 0, 1.55, f + 0.58, '#5a6a74', { gloss: 0.9 }));   // windscreen
  for (const z of [-0.55, 0.35, 1.25]) {
    P.push(box(W - 0.18, 0.12, 0.5, 0, 0.86, z, '#3b3f45'));
    P.push(box(W - 0.18, 0.5, 0.07, 0, 1.15, z + 0.27, '#3b3f45'));
  }
  for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) P.push(box(0.05, 1.25, 0.05, x * (W / 2 - 0.04), 1.4, z * (L / 2 - 0.12), '#c9cbcf'));
  P.push(box(W + 0.1, 0.06, L - 0.1, 0, 2.02, 0, '#e8e8e4'));
  P.push(box(W - 0.04, 0.03, L - 0.35, 0, 2.065, 0, '#1d2b4f', { gloss: 0.7 }));   // solar panels
  for (const x of [-0.5, 0.5]) P.push(box(0.18, 0.1, 0.04, x, 0.85, f - 0.01, GLOW_HEAD, { glow: 1.4 }));
  for (const x of [-0.55, 0.55]) P.push(box(0.14, 0.1, 0.04, x, 0.6, L / 2 + 0.01, GLOW_TAIL, { glow: 1 }));
  for (const z of [f + 0.55, L / 2 - 0.6]) for (const s of [-1, 1]) P.push(wheel(0.26, 0.2, s * (W / 2 - 0.05), 0.26, z));
  // driver on the right (India), front bench
  P.push(...seated(0.33, -0.55, '#f1efe9', SKIN[1], HAIR[0], -1));
  // passengers (aKind 1)
  for (const [x, z, k] of [[-0.33, -0.55, 0], [-0.33, 0.35, 2], [0.33, 0.35, 5], [0.33, 1.25, 7]]) P.push(...seated(x, z, SHIRT[k], SKIN[(k + 2) % 6], HAIR[k % 4], 1));
  return cat(P);
}
// a seated figure on a bench at (x, z): hips at y 0.92; shirt takes the second instance colour when tint2
function seated(x, z, shirt, skin, hair, kind, tint2 = false) {
  const o = { kind }, os = tint2 ? { kind, tint: 2 } : o;
  return [box(0.36, 0.5, 0.22, x, 1.2, z + 0.04, shirt, os), box(0.19, 0.23, 0.2, x, 1.6, z + 0.02, skin, o),
    box(0.2, 0.08, 0.21, x, 1.74, z + 0.03, hair, o), box(0.3, 0.13, 0.42, x, 0.98, z - 0.14, '#2c3a55', o),
    box(0.26, 0.45, 0.12, x, 0.7, z - 0.32, '#2c3a55', o)];
}

// Bajaj RE-type auto: body in the instance colour (yellow or green), black canvas top, khaki-shirted driver.
// 2.65 x 1.3 x 1.75 m.
function autoGeo() {
  const P = [], body = { tint: 1 };
  P.push(box(1.3, 0.36, 1.75, 0, 0.47, 0.28, '#ffffff', body));          // floor pan / lower body
  P.push(box(1.3, 0.5, 0.95, 0, 0.75, 0.68, '#ffffff', body));           // rear body under the seat
  P.push(box(0.9, 0.78, 0.5, 0, 0.78, -0.98, '#ffffff', body));          // front cowl
  P.push(box(0.2, 0.13, 0.05, 0, 1.0, -1.24, GLOW_HEAD, { glow: 1.4 }));
  P.push(box(1.05, 0.5, 0.04, 0, 1.4, -0.82, '#55636c', { gloss: 0.9 })); // windscreen
  P.push(box(1.34, 0.08, 1.95, 0, 1.75, 0.08, '#1c1c1e'));               // canvas top
  P.push(box(1.34, 0.82, 0.06, 0, 1.33, 1.08, '#1c1c1e'));               // canvas back
  for (const s of [-1, 1]) P.push(box(0.05, 0.6, 0.65, s * 0.66, 1.43, 0.78, '#1c1c1e'));
  for (const s of [-1, 1]) P.push(box(0.05, 0.9, 0.05, s * 0.6, 1.3, -0.8, '#1c1c1e')); // front pillars
  P.push(box(1.12, 0.12, 0.55, 0, 1.0, 0.62, '#2e2a28'), box(1.12, 0.42, 0.1, 0, 1.25, 0.95, '#2e2a28'));
  for (const s of [-1, 1]) P.push(box(0.12, 0.1, 0.04, s * 0.5, 0.8, 1.16, GLOW_TAIL, { glow: 1 }));
  P.push(box(0.36, 0.48, 0.22, 0, 1.22, -0.38, KHAKI, { tint: 2 }), box(0.19, 0.23, 0.2, 0, 1.6, -0.4, SKIN[0]),
    box(0.2, 0.08, 0.21, 0, 1.74, -0.39, HAIR[0]), box(0.3, 0.12, 0.4, 0, 0.98, -0.55, '#3a3a40'));
  P.push(wheel(0.22, 0.12, 0, 0.22, -0.98), ...[-0.56, 0.56].map(x => wheel(0.22, 0.13, x, 0.22, 0.72)));
  return cat(P);
}

// hatchback: an extruded side profile in the instance colour, glass panes and screens, four wheels. 3.9 x 1.7 x 1.5.
function carGeo() {
  const W = 1.68, P = [], paint = { tint: 1, gloss: 0.45 };
  P.push(profile([[-1.95, 0.3], [1.95, 0.3], [1.95, 0.95], [1.78, 1.02], [1.05, 1.47], [-0.45, 1.47], [-1.0, 0.95], [-1.95, 0.82]], W, '#ffffff', paint));
  for (const s of [-1, 1]) P.push(sidePane([[-0.82, 0.97], [-0.38, 1.41], [0.98, 1.41], [1.5, 1.0]], s * (W / 2 + 0.006), s, GLASS, { gloss: 0.9 }));
  // windscreen and rear screen, laid on the sloped faces
  const ws = new THREE.Vector2(-0.45 - -1.0, 1.47 - 0.95), wl = ws.length(), wa = Math.atan2(ws.y, ws.x);
  P.push(part(new THREE.PlaneGeometry(W - 0.16, wl - 0.08).rotateX(-Math.PI / 2 + wa).translate(0, (1.47 + 0.95) / 2 + 0.012, (-0.45 + -1.0) / 2 - 0.006), GLASS, { gloss: 0.9 }));
  const rs = new THREE.Vector2(1.78 - 1.05, 1.02 - 1.47), rl = rs.length(), ra = Math.atan2(rs.y, rs.x);
  P.push(part(new THREE.PlaneGeometry(W - 0.2, rl - 0.08).rotateX(-Math.PI / 2 + ra).translate(0, (1.47 + 1.02) / 2 + 0.012, (1.05 + 1.78) / 2 + 0.006), GLASS, { gloss: 0.9 }));
  for (const s of [-1, 1]) {
    P.push(box(0.32, 0.12, 0.04, s * 0.55, 0.82, -1.96, GLOW_HEAD, { glow: 1.4 }), box(0.26, 0.14, 0.04, s * 0.62, 0.86, 1.96, GLOW_TAIL, { glow: 1 }));
  }
  P.push(box(W + 0.02, 0.18, 0.1, 0, 0.42, -1.95, '#2a2b2d'), box(W + 0.02, 0.18, 0.1, 0, 0.42, 1.95, '#2a2b2d'));
  for (const z of [-1.28, 1.25]) for (const s of [-1, 1]) P.push(wheel(0.3, 0.2, s * (W / 2 - 0.1), 0.3, z));
  return cat(P);
}

// scooter (Activa-type), body in the instance colour; kind k (-1 shared)
function scooterParts(k, seg = 8) {
  const o = { kind: k }, b = { kind: k, tint: 1, gloss: 0.4 }, P = [];
  P.push(box(0.42, 0.7, 0.12, 0, 0.66, -0.55, '#ffffff', b), box(0.36, 0.08, 0.5, 0, 0.32, -0.18, '#2a2a2c', o));
  P.push(box(0.4, 0.38, 0.8, 0, 0.55, 0.38, '#ffffff', b), box(0.32, 0.08, 0.68, 0, 0.78, 0.33, '#1e1e20', o));
  P.push(box(0.06, 0.42, 0.06, 0, 0.88, -0.63, '#2b2b2d', o), box(0.62, 0.06, 0.08, 0, 1.08, -0.63, '#2b2b2d', o));
  P.push(box(0.2, 0.1, 0.06, 0, 0.98, -0.68, GLOW_HEAD, { kind: k, glow: 1.4 }), box(0.14, 0.06, 0.04, 0, 0.62, 0.79, GLOW_TAIL, { kind: k, glow: 1 }));
  P.push(wheel(0.24, 0.1, 0, 0.24, -0.62, TYRE, seg, o), wheel(0.24, 0.12, 0, 0.24, 0.55, TYRE, seg, o));
  return P;
}
// commuter motorbike (Splendor-type): tank and side panels in the instance colour
function motorbikeParts(k, seg = 8) {
  const o = { kind: k }, b = { kind: k, tint: 1, gloss: 0.4 }, P = [];
  P.push(box(0.24, 0.3, 0.62, 0, 0.47, 0.0, '#3a3b3e', o), box(0.32, 0.22, 0.5, 0, 0.82, -0.2, '#ffffff', b));
  P.push(box(0.27, 0.08, 0.62, 0, 0.84, 0.36, '#151517', o), box(0.3, 0.16, 0.3, 0, 0.66, 0.35, '#ffffff', b));
  P.push(box(0.05, 0.55, 0.05, 0, 0.62, -0.62, '#9aa0a6', o), box(0.72, 0.05, 0.05, 0, 1.05, -0.52, '#2b2b2d', o));
  P.push(box(0.18, 0.16, 0.08, 0, 0.92, -0.64, GLOW_HEAD, { kind: k, glow: 1.4 }), box(0.12, 0.06, 0.04, 0, 0.72, 0.72, GLOW_TAIL, { kind: k, glow: 1 }));
  P.push(box(0.08, 0.08, 0.7, 0.18, 0.35, 0.35, '#b8bcc0', o));
  P.push(wheel(0.3, 0.09, 0, 0.3, -0.66, TYRE, seg, o), wheel(0.3, 0.11, 0, 0.3, 0.62, TYRE, seg, o));
  return P;
}
// bicycle (roadster): frame in the instance colour; kind k
function bicycleParts(k) {
  const o = { kind: k }, fr = { kind: k, tint: 1 }, P = [], R = 0.34;
  const tube = (a, b, r, hex, oo) => {
    const A = new THREE.Vector3(0, a[1], a[0]), B = new THREE.Vector3(0, b[1], b[0]), g = new THREE.CylinderGeometry(r, r, A.distanceTo(B), 4, 1, true);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize()));
    return part(g.translate(0, (a[1] + b[1]) / 2, (a[0] + b[0]) / 2), hex, oo);
  };
  for (const z of [-0.55, 0.52]) P.push(part(new THREE.TorusGeometry(R, 0.022, 3, 10).rotateY(Math.PI / 2).translate(0, R, z), TYRE, o));
  const bb = [0.02, 0.3], seat = [0.17, 0.86], head = [-0.42, 0.86];
  P.push(tube(seat, head, 0.02, '#ffffff', fr), tube([-0.45, 0.74], bb, 0.022, '#ffffff', fr), tube(bb, seat, 0.02, '#ffffff', fr));
  P.push(tube(bb, [0.52, R], 0.013, '#ffffff', fr), tube(seat, [0.52, R], 0.012, '#ffffff', fr), tube([-0.45, 0.8], [-0.55, R], 0.014, '#9aa0a6', o));
  P.push(box(0.13, 0.05, 0.24, 0, 0.94, 0.2, '#2a2421', o), box(0.56, 0.03, 0.03, 0, 1.03, -0.46, '#9aa0a6', o));
  P.push(box(0.16, 0.02, 0.24, 0, 0.66, 0.5, '#9aa0a6', o));
  return P;
}
// a rider: k 0 on a scooter (helmet), 1 on a bicycle (leaning, legs on the pedals). Shirt: second instance colour.
function riderParts(k) {
  const o = { kind: k }, sh = { kind: k, tint: 2 }, P = [], skin = SKIN[1], pants = '#2c3a55';
  if (k === 0) {
    P.push(box(0.38, 0.52, 0.24, 0, 1.18, 0.28, '#f1efe9', sh), box(0.19, 0.22, 0.2, 0, 1.56, 0.24, skin, o));
    P.push(box(0.26, 0.24, 0.28, 0, 1.64, 0.25, '#2b2d30', { kind: k, gloss: 0.5 }));                // helmet
    for (const s of [-1, 1]) {
      P.push(boxR(0.08, 0.08, 0.6, 0.45, s * 0.24, 1.2, -0.12, '#f1efe9', sh));                    // arms to the bars
      P.push(box(0.13, 0.13, 0.44, s * 0.11, 0.86, 0.06, pants, o), box(0.11, 0.44, 0.12, s * 0.12, 0.6, -0.17, pants, o));
      P.push(box(0.1, 0.07, 0.22, s * 0.12, 0.38, -0.24, '#202022', o));
    }
  } else {
    P.push(boxR(0.36, 0.55, 0.22, -0.38, 0, 1.25, 0.08, '#f1efe9', sh), box(0.19, 0.22, 0.2, 0, 1.6, -0.08, skin, o));
    P.push(box(0.2, 0.08, 0.21, 0, 1.74, -0.07, HAIR[0], o));
    for (const s of [-1, 1]) P.push(boxR(0.07, 0.07, 0.52, 0.75, s * 0.22, 1.18, -0.26, '#f1efe9', sh));
    P.push(boxR(0.13, 0.44, 0.13, 0.9, 0.11, 0.86, 0.0, pants, o), box(0.11, 0.42, 0.12, 0.11, 0.6, -0.17, pants, o)); // right leg up
    P.push(box(0.13, 0.48, 0.13, -0.11, 0.7, 0.1, pants, o), box(0.11, 0.06, 0.22, -0.11, 0.1, 0.06, '#202022', o)); // left leg down
  }
  return P;
}

// ---- people models: local feet at y 0, facing -Z. aSlot: 0 skin, 1 hair, 2 shirt, 3 pants, 4 bag, 5 shoe, 6 fixed
// (vertex colour); aPart: 0 body, 1/2 left/right leg, 3/4 left/right arm; aVar: 0 all, 1 men, 2 women, 3 with bag.
function personPart(geo, slot, prt = 0, v = 0, hex = '#ffffff') {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.attributes.uv) g.deleteAttribute('uv');
  g.computeVertexNormals();
  const n = g.attributes.position.count, c = lin(hex), col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSlot', new THREE.BufferAttribute(new Float32Array(n).fill(slot), 1));
  g.setAttribute('aPart', new THREE.BufferAttribute(new Float32Array(n).fill(prt), 1));
  g.setAttribute('aVar', new THREE.BufferAttribute(new Float32Array(n).fill(v), 1));
  return g;
}
function personGeo(far) {
  const P = [], pb = (w, h, d, x, y, z, slot, prt, v, hex) => P.push(personPart(new THREE.BoxGeometry(w, h, d).translate(x, y, z), slot, prt, v, hex));
  const pc = (r0, r1, h, seg, x, y, z, slot, prt, v, sz = 1) => P.push(personPart(new THREE.CylinderGeometry(r1, r0, h, seg).scale(1, 1, sz).translate(x, y, z), slot, prt, v));
  if (far) { // ~60 triangles
    pb(0.17, 0.22, 0.19, 0, 1.6, 0, 0); pb(0.19, 0.08, 0.21, 0, 1.72, 0.01, 1);
    pb(0.36, 0.55, 0.22, 0, 1.19, 0, 2, 0, 1); pb(0.38, 0.8, 0.24, 0, 1.03, 0, 2, 0, 2); pb(0.18, 0.34, 0.08, 0, 1.45, 0.1, 1, 0, 2);
    pb(0.3, 0.38, 0.14, 0, 1.2, 0.17, 4, 0, 3);
    pb(0.13, 0.9, 0.14, -0.09, 0.46, 0, 3, 1); pb(0.13, 0.9, 0.14, 0.09, 0.46, 0, 3, 2);
    pb(0.08, 0.58, 0.09, -0.235, 1.13, 0, 2, 3); pb(0.08, 0.58, 0.09, 0.235, 1.13, 0, 2, 4);
    return mergeGeometries(P);
  }
  // head, hair (short for men; cap + long fall for women), lanyard and ID card on the chest
  P.push(personPart(new THREE.IcosahedronGeometry(0.11, 1).scale(0.9, 1.08, 1).translate(0, 1.6, 0), 0));
  P.push(personPart(new THREE.IcosahedronGeometry(0.118, 1).scale(0.95, 0.6, 1.02).translate(0, 1.665, 0.012), 1, 0, 1));
  P.push(personPart(new THREE.IcosahedronGeometry(0.12, 1).scale(0.98, 0.68, 1.05).translate(0, 1.66, 0.016), 1, 0, 2));
  pb(0.2, 0.4, 0.08, 0, 1.44, 0.085, 1, 0, 2);                                   // long hair down the back
  for (const x of [-0.04, 0.04]) pb(0.022, 0.024, 0.01, x, 1.62, -0.1, 6, 0, 0, '#2a201c'); // eyes
  pc(0.05, 0.045, 0.09, 6, 0, 1.49, 0, 0);                                       // neck
  pc(0.17, 0.2, 0.56, 8, 0, 1.18, 0, 2, 0, 1, 0.62);                             // shirt
  pc(0.22, 0.18, 0.84, 8, 0, 1.03, 0, 2, 0, 2, 0.66);                            // kurti, to the knee
  pb(0.3, 0.16, 0.19, 0, 0.9, 0, 3);                                             // pelvis
  P.push(personPart(new THREE.BoxGeometry(0.018, 0.3, 0.01).rotateZ(0.32).translate(-0.05, 1.3, -0.128), 6, 0, 1, LANYARD));
  P.push(personPart(new THREE.BoxGeometry(0.018, 0.3, 0.01).rotateZ(-0.32).translate(0.05, 1.3, -0.128), 6, 0, 1, LANYARD));
  P.push(personPart(new THREE.BoxGeometry(0.018, 0.3, 0.01).rotateZ(0.32).translate(-0.05, 1.3, -0.15), 6, 0, 2, LANYARD));
  P.push(personPart(new THREE.BoxGeometry(0.018, 0.3, 0.01).rotateZ(-0.32).translate(0.05, 1.3, -0.15), 6, 0, 2, LANYARD));
  pb(0.065, 0.09, 0.012, 0, 1.11, -0.133, 6, 0, 1, CARD); pb(0.065, 0.09, 0.012, 0, 1.11, -0.155, 6, 0, 2, CARD);
  pb(0.3, 0.38, 0.14, 0, 1.2, 0.185, 4, 0, 3);                                   // backpack
  for (const x of [-0.12, 0.12]) pb(0.045, 0.3, 0.025, x, 1.3, -0.125, 4, 0, 3); // straps
  for (const [s, legP, armP] of [[-1, 1, 3], [1, 2, 4]]) {
    pc(0.06, 0.078, 0.84, 6, s * 0.09, 0.5, 0, 3, legP);                         // leg
    pb(0.1, 0.08, 0.25, s * 0.09, 0.04, -0.04, 5, legP);                          // shoe
    pc(0.062, 0.056, 0.2, 6, s * 0.235, 1.32, 0, 2, armP);                        // sleeve
    pc(0.046, 0.038, 0.36, 5, s * 0.235, 1.04, 0, 0, armP);                       // forearm
    pb(0.06, 0.09, 0.08, s * 0.235, 0.82, 0, 0, armP);                            // hand
  }
  return mergeGeometries(P);
}

// ---- materials ------------------------------------------------------------------------------------------------------
function vehicleMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uLit: { value: lin('#ffd9a0') } },
    vertexColors: true,
    vertexShader: /* glsl */`
      attribute float aTint, aKindV; attribute vec2 aMat;
      #ifdef USE_INSTANCING
      attribute vec3 aCol2; attribute float aKind;
      #endif
      varying vec3 vCol, vN, vWorld; varying vec2 vMat;
      void main() {
        mat4 m = modelMatrix;
        vec3 c = color, p = position;
        #ifdef USE_INSTANCING
        m = m * instanceMatrix;
        if (aTint > 1.5) c *= aCol2;
        if (aKindV > -0.5 && abs(aKindV - aKind) > 0.5) p = vec3(0.0); // another kind's part of a shared mesh
        #endif
        #ifdef USE_INSTANCING_COLOR
        if (aTint > 0.5 && aTint < 1.5) c *= instanceColor;
        #endif
        vCol = c; vMat = aMat;
        vec4 wp = m * vec4(p, 1.0); vWorld = wp.xyz;
        vN = normalize(mat3(m) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`${LIGHT}${FOG}
      uniform float uNight; uniform vec3 uLit;
      varying vec3 vCol, vN, vWorld; varying vec2 vMat;
      void main() {
        vec3 nn = normalize(vN);
        gGloss = vMat.y;
        vec3 col = fog(twoTone(vCol, nn, shadowAt(vWorld + nn * 0.12)), vWorld);
        float fade = clamp(1.0 - length(vWorld - cameraPosition) / 1800.0, 0.2, 1.0);
        col += (vMat.x > 0.0 ? vCol * vMat.x * 2.2 : uLit * -vMat.x) * uNight * fade; // lamps, lit cabins
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

function peopleMaterial() {
  const arr = list => list.map(lin);
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uSkin: { value: arr(SKIN) }, uHair: { value: arr(HAIR) }, uShirt: { value: arr(SHIRT) }, uPants: { value: arr(PANTS) },
      uBag: { value: arr(BAG) }, uShoe: { value: arr(SHOE) } },
    vertexColors: true,
    vertexShader: /* glsl */`
      attribute float aSlot, aPart, aVar;
      attribute vec4 aLook, aLook2; attribute vec2 aAnim;
      uniform vec3 uSkin[6], uHair[4], uShirt[16], uPants[8], uBag[6], uShoe[4];
      varying vec3 vCol, vN, vWorld;
      void main() {
        vec3 p = position, n = normal;
        bool fem = aLook2.z > 0.5, bag = aLook2.w > 0.5;
        bool hide = (aVar > 0.5 && aVar < 1.5 && fem) || (aVar > 1.5 && aVar < 2.5 && !fem) || (aVar > 2.5 && !bag);
        // walk: legs swing about the hip, arms about the shoulder, opposite to the leg on their side
        float sw = sin(aAnim.x) * aAnim.y, ang = 0.0, py = 0.92;
        if (aPart > 0.5 && aPart < 1.5) ang = sw * 0.42;
        else if (aPart > 1.5 && aPart < 2.5) ang = -sw * 0.42;
        else if (aPart > 2.5 && aPart < 3.5) { ang = -sw * 0.34; py = 1.42; }
        else if (aPart > 3.5) { ang = sw * 0.34; py = 1.42; }
        float c = cos(ang), s = sin(ang);
        vec2 q = vec2(p.y - py, p.z);
        p.y = py + q.x * c - q.y * s; p.z = q.x * s + q.y * c;
        n = vec3(n.x, n.y * c - n.z * s, n.y * s + n.z * c);
        p.y += abs(cos(aAnim.x)) * 0.03 * aAnim.y;                // step bob
        if (hide) p = vec3(0.0);
        int k = int(aSlot + 0.5);
        vec3 col = color;
        if (k == 0) col = uSkin[int(aLook.x + 0.5)];
        else if (k == 1) col = uHair[int(aLook.y + 0.5)];
        else if (k == 2) col = uShirt[int(aLook.z + 0.5)];
        else if (k == 3) col = uPants[int(aLook.w + 0.5)];
        else if (k == 4) col = uBag[int(aLook2.x + 0.5)];
        else if (k == 5) col = uShoe[int(aLook2.y + 0.5)];
        vCol = col * mix(0.9, 1.0, clamp(position.y / 1.7, 0.0, 1.0));
        mat4 m = modelMatrix * instanceMatrix;
        vec4 wp = m * vec4(p, 1.0); vWorld = wp.xyz;
        vN = normalize(mat3(m) * n);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`${LIGHT}${FOG}
      varying vec3 vCol, vN, vWorld;
      void main() {
        vec3 nn = normalize(vN);
        gl_FragColor = vec4(fog(twoTone(vCol, nn, shadowAt(vWorld + nn * 0.08)), vWorld), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// an InstancedMesh with dynamic matrices, instance colours and the extra per-instance attributes named in `extra`
function instanced(geo, mat, cap, extra = {}) {
  geo = geo.clone();
  const bufs = {};
  for (const [name, size] of Object.entries(extra)) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * size).fill(name === 'aCol2' ? 1 : 0), size);
    a.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(name, a); bufs[name] = a;
  }
  const mesh = new THREE.InstancedMesh(geo, mat, cap);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3).fill(1), 3);
  mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
  mesh.count = 0; mesh.frustumCulled = false; mesh.visible = false;
  const tris = (geo.index ? geo.index.count : geo.attributes.position.count) / 3;
  return { mesh, bufs, cap, tris, n: 0 };
}

// ---- build ----------------------------------------------------------------------------------------------------------
export function buildLife({ data, heightAt, buildings, preset, colliders = null }) {
  const T = TUNE[preset] || TUNE.high, group = new THREE.Group(), rand = rng(20261224);
  group.name = 'life';
  const stats = { people: 0, travellers: 0, wanderers: 0, gap: 1, yieldsPerMin: 0, crossing: 0, waitingToCross: 0, near: 0, far: 0, target: 0, vehicles: {}, parked: {}, drawCalls: 0, triangles: 0, crowd: 0, network: {} };
  const noop = { group, stats, update() {}, collide() {} };
  if (!data.paths?.length) return noop;

  // ---- the world: campus outline, buildings, railway, main gate
  const campus = (data.areas || []).filter(a => a.k === 'campus').map(a => a.rings.map(toPts));
  const cbox = campus.map(r => { let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity; for (const [x, z] of r[0]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, z0, x1, z1]; });
  const inCampus = (x, z) => campus.some((r, i) => { const b = cbox[i]; return x > b[0] && x < b[2] && z > b[1] && z < b[3] && inside(r, x, z); });
  const solid = (x, z) => buildings.grid.at(x, z).some(b => inside(b.rings, x, z));
  const railSegs = new Map(), RC = 25, rk = (i, j) => i * 100003 + j;
  for (const p of data.paths) if (p.k === 'rail') for (let i = 2; i < p.p.length; i += 2) {
    const s = [p.p[i - 2], p.p[i - 1], p.p[i], p.p[i + 1]];
    for (let a = Math.floor(Math.min(s[0], s[2]) / RC) - 1; a <= Math.floor(Math.max(s[0], s[2]) / RC) + 1; a++)
      for (let b = Math.floor(Math.min(s[1], s[3]) / RC) - 1; b <= Math.floor(Math.max(s[1], s[3]) / RC) + 1; b++) {
        const k = rk(a, b); let l = railSegs.get(k); if (!l) railSegs.set(k, l = []); l.push(s);
      }
  }
  const nearRail = (x, z, r) => (railSegs.get(rk(Math.floor(x / RC), Math.floor(z / RC))) || []).some(s => closest(x, z, ...s)[2] < r * r);
  const gateB = data.buildings.find(b => /main gate/i.test(b.name || ''));
  const gate = gateB ? centroid(toPts(gateB.rings[0])) : [594, 392];
  const GATE_R = 700, SHOPS_R = 170;
  const zoneAt = (x, z) => (inCampus(x, z) ? 1 : Math.hypot(x - gate[0], z - gate[1]) < GATE_R ? 2 : 0);

  // ---- the network: roads, paths and steps, minus samples inside buildings
  // OSM's walkways stop short of each other and are cut under building footprints: dead ends are stitched to the
  // nearest open node within 22 m (not across buildings, the railway or water), which joins the pieces and gives the
  // route game real alternatives (students cut across open ground)
  const water = (data.areas || []).filter(a => a.k === 'water').map(a => a.rings.map(toPts));
  const wet = (x, z) => water.some(r => inside(r, x, z));
  const open = (x0, z0, x1, z1) => { const n = Math.ceil(Math.hypot(x1 - x0, z1 - z0) / 2); for (let i = 1; i < n; i++) { const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t; if (solid(x, z) || nearRail(x, z, 3) || wet(x, z) || !zoneAt(x, z)) return false; } return true; };
  const net0 = C.buildNet(data.paths, { step: 4, zoneAt, blocked: solid });
  // the railway splits the campus (men's hostels north of it): the subways under it (OSM footways just outside the
  // campus outline, by the "TT Subway", "Souvenier Subway" and "Subway" names) are walkable
  const subways = (data.places || []).filter(p => /subway/i.test(p.name || ''));
  const subwayAt = (x, z) => subways.some(p => Math.hypot(x - p.x, z - p.z) < 60);
  const net1 = C.stitch(net0, e => C.edgeZone(net0, e) > 0, open);
  const midOf = (n, e) => [(n.x[n.a[e]] + n.x[n.b[e]]) / 2, (n.z[n.a[e]] + n.z[n.b[e]]) / 2];
  const subwayEdge = (n, e) => C.edgeZone(n, e) === 2 && n.kind[e] !== C.KIND.road && subwayAt(...midOf(n, e));
  const net = C.joinPieces(net1, e => C.edgeZone(net1, e) === 1 || subwayEdge(net1, e), open);
  const grid = C.edgeGrid(net, 50);
  const mid = e => [(net.x[net.a[e]] + net.x[net.b[e]]) / 2, (net.z[net.a[e]] + net.z[net.b[e]]) / 2];
  const ez = e => C.edgeZone(net, e);
  const toGate = e => { const [x, z] = mid(e); return Math.hypot(x - gate[0], z - gate[1]); };
  const walk = new Uint8Array(net.m);
  const subway = new Uint8Array(net.m);
  for (let e = 0; e < net.m; e++) { subway[e] = subwayEdge(net, e) ? 1 : 0; walk[e] = ez(e) === 1 || subway[e] || (ez(e) === 2 && toGate(e) < SHOPS_R) ? 1 : 0; }
  const campusRoad = e => net.kind[e] === C.KIND.road && ez(e) === 1;
  // OSM's campus roads are mostly trees of service roads (few loops): vehicles drive the big connected pieces,
  // prefer the loops and the wide roads, and pull up at the end of a branch (recycled once out of sight)
  const loops = C.core(net, campusRoad), coreCampus = C.pieces(net, campusRoad, 400).mask;
  const coreBus = coreCampus;
  const lenOf = mask => { let s = 0; for (let e = 0; e < net.m; e++) if (mask[e]) s += net.len[e]; return s; };
  // through traffic on the gate road: dead ends near the gate are cut, far ends (the world's edge) stay open
  const gateRoad = C.core(net, e => net.kind[e] === C.KIND.road && ez(e) === 2 && net.w[e] >= 7,
    v => Math.hypot(net.x[v] - gate[0], net.z[v] - gate[1]) < GATE_R - 120);
  stats.network = { nodes: net.n, edges: net.m, stitched: net.stitched, joins: net.joins, walk: Math.round(lenOf(walk)), drive: Math.round(lenOf(coreCampus)), loops: Math.round(lenOf(loops)), gateRoad: Math.round(lenOf(gateRoad)) };

  // ---- places that pull people: academic blocks, hostels, food courts (names from OSM/MS footprints)
  const ACAD = /main building|visvesvaraya|naidu|silver jubilee|technology tower|tt annexe|research park|mahatma gandhi block|cdmm|library|anna auditorium|cs hall|estates office|pre-clinical|health centre/i;
  const HOSTEL = /^[a-z] (block|annexe?)$|scudder|suu kyi|jhansi rani|mother teresa|guest house/i;
  const FOOD = /food|bakery|nescafe|amul|apples|quick bites|chillout|caterers|mess|cafe|canteen|darling|bites|juice/i;
  const pois = [];
  for (const b of data.buildings) {
    const nm = b.name || '', type = FOOD.test(nm) ? 'food' : ACAD.test(nm) ? 'acad' : HOSTEL.test(nm) && !/stadium/i.test(nm) ? 'hostel' : null;
    if (!type) continue;
    const ring = toPts(b.rings[0]), [x, z] = centroid(ring);
    if (!zoneAt(x, z)) continue;
    pois.push({ type, x, z, r: Math.sqrt(Math.abs(area(ring))) / 2, ring, name: nm });
  }
  for (const p of data.places || []) if (/fast_food|cafe|restaurant|food_court|kiosk|vending/.test(p.kind || '') && zoneAt(p.x, p.z)) pois.push({ type: 'food', x: p.x, z: p.z, r: 4, ring: null, name: p.name || '' });
  stats.places = { acad: pois.filter(p => p.type === 'acad').length, hostel: pois.filter(p => p.type === 'hostel').length, food: pois.filter(p => p.type === 'food').length };
  const REACH = { acad: 110, hostel: 90, food: 70 }, TI = { acad: 0, hostel: 1, food: 2 };
  const pull = new Float32Array(net.m * 3);
  for (let e = 0; e < net.m; e++) {
    if (!walk[e]) continue;
    const [x, z] = mid(e);
    for (const p of pois) {
      const d = Math.max(0, Math.hypot(x - p.x, z - p.z) - p.r), R = REACH[p.type];
      if (d < R * 4) pull[e * 3 + TI[p.type]] += Math.exp(-d / R);
    }
    for (let k = 0; k < 3; k++) pull[e * 3 + k] = Math.min(pull[e * 3 + k], 3);
  }
  const pullOf = { acad: 0, hostel: 0, food: 0 }, busyW = new Float32Array(net.m);
  let busyHour = -99;
  function refreshBusy(hour) {
    busyHour = hour;
    const f = C.focus(hour);
    for (let e = 0; e < net.m; e++) {
      if (!walk[e]) { busyW[e] = 0; continue; }
      pullOf.acad = pull[e * 3]; pullOf.hostel = pull[e * 3 + 1]; pullOf.food = pull[e * 3 + 2];
      busyW[e] = C.busy(pullOf, f, net.kind[e], net.w[e]);
    }
  }

  // ======================================================== trips and the route game ===============================
  // Real origins and destinations (hostel blocks from landmarks/hostel.js, the academic blocks, the library, food
  // courts and grounds by name), demand by hour from life-trips.js, routes from the Wardrop equilibrium of
  // life-game.js on the walk network's junction graph. The equilibrium is updated a few origins per frame: one full
  // sweep every T.sweep seconds.
  const ringD = (ring, x, z) => { let b = Infinity; for (let i = 0; i < ring.length; i++) b = Math.min(b, closest(x, z, ...ring[i], ...ring[(i + 1) % ring.length])[2]); return Math.sqrt(b); };
  const walkPieces = C.pieces(net, e => walk[e] === 1, 0);
  let giant = 0; walkPieces.sizes.forEach((s, i) => { if (s > walkPieces.sizes[giant]) giant = i; });
  const onGiant = e => walk[e] === 1 && walkPieces.comp[e] === giant;
  const ACADB = /main building|visvesvaraya|naidu|silver jubilee|technology tower|tt annexe|research park|mahatma gandhi block|cdmm|cs hall|pre-clinical/i;
  const GROUNDB = /ground|stadium|indoor sports|running track|court|swimming/i;
  const tplaces = [];
  const addPlace = (kind, x, z, ring, size, name, lh = false) => {
    if (!ring && tplaces.some(q => q.kind === kind && Math.hypot(q.x - x, q.z - z) < 15)) return; // OSM lists some twice
    tplaces.push({ kind, x, z, ring, size, name, lh, j: -1, door: -1 });
  };
  for (const b of data.buildings) {
    const nm = b.name || '', ring = toPts(b.rings[0]), [x, z] = centroid(ring), A = Math.abs(area(ring)), fl = Math.max(1, Math.round((b.h || 6) / 3.4));
    if (!zoneAt(x, z)) continue;
    if (HOSTELS[b.id]) addPlace('hostel', x, z, ring, A * fl, nm || b.id, !!HOSTELS[b.id].lh);
    else if (/library/i.test(nm)) addPlace('library', x, z, ring, A * fl, nm);
    else if (ACADB.test(nm)) addPlace('acad', x, z, ring, A * fl, nm);
    else if (FOOD.test(nm)) addPlace('food', x, z, ring, Math.max(60, A), nm);
    else if (GROUNDB.test(nm)) addPlace('ground', x, z, ring, 1, nm);
  }
  for (const p of data.places || []) {
    const k = p.kind || '';
    if (!zoneAt(p.x, p.z) || /^building=/.test(k)) continue;
    if (/fast_food|cafe|restaurant|food_court/.test(k)) addPlace('food', p.x, p.z, null, 60, p.name || 'food');
    else if (/leisure=(pitch|track|swimming_pool)|recreation_ground/.test(k) || /ground$/i.test(p.name || '')) addPlace('ground', p.x, p.z, null, 1, p.name || 'ground');
  }
  // sizes in people (INFERRED totals: about 19,000 hostel residents and as many class seats; food courts by floor area)
  const NORM = { hostel: 19000, acad: 19000, library: 1500, food: 5000 };
  for (const k in NORM) { const L = tplaces.filter(p => p.kind === k), s = L.reduce((a, p) => a + p.size, 0); for (const p of L) p.size *= NORM[k] / (s || 1); }
  for (const p of tplaces) if (p.kind === 'ground') p.size = 400;
  // each place's door: the walk-network node nearest its outline (on the biggest connected piece)
  const doors = new Set();
  for (const p of tplaces) {
    const rad = p.ring ? Math.max(...p.ring.map(([x, z]) => Math.hypot(x - p.x, z - p.z))) : 0;
    let best = -1, bd = 40;
    for (const e of grid.near(p.x, p.z, rad + 40)) {
      if (!onGiant(e)) continue;
      for (const v of [net.a[e], net.b[e]]) { const d = p.ring ? ringD(p.ring, net.x[v], net.z[v]) : Math.hypot(net.x[v] - p.x, net.z[v] - p.z); if (d < bd) { bd = d; best = v; } }
    }
    p.door = best; if (best >= 0) doors.add(best);
  }
  const KG = Gm.contract(net, onGiant, v => doors.has(v));
  for (const p of tplaces) p.j = p.door >= 0 ? KG.jOf[p.door] : -1;
  const placesOk = tplaces.filter(p => p.j >= 0);
  const game = Gm.assignment(KG.G);
  // link boxes (for "which routes pass near the camera")
  const LB = new Float32Array(KG.G.m * 4);
  KG.links.forEach((L, l) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const e of L.edges) for (const v of [net.a[e], net.b[e]]) { x0 = Math.min(x0, net.x[v]); x1 = Math.max(x1, net.x[v]); z0 = Math.min(z0, net.z[v]); z1 = Math.max(z1, net.z[v]); }
    LB.set([x0, z0, x1, z1], l * 4);
  });
  // zebra zones: campus roads within 55 m of an academic block or the library (details.js paints zebras there):
  // students have the right of way; elsewhere vehicles do
  const zebra = new Uint8Array(net.m);
  for (const p of tplaces) {
    if (!p.ring || (p.kind !== 'acad' && p.kind !== 'library')) continue;
    for (const e of grid.near(p.x, p.z, Math.sqrt(p.size) + 90)) if (net.kind[e] === C.KIND.road) { const [x, z] = mid(e); if (ringD(p.ring, x, z) < 55) zebra[e] = 1; }
  }
  let demandHour = -99, demandAt = -99, credit = 0, clock = 0;
  const GS = { ods: 0, origins: 0, demand: 0, byPurpose: {}, places: {}, junctions: KG.G.n, links: KG.G.m };
  for (const p of placesOk) GS.places[p.kind] = (GS.places[p.kind] || 0) + 1;
  function refreshDemand(hour) {
    demandHour = hour; demandAt = clock;
    const agg = new Map();
    for (const o of Tr.distribute(placesOk, hour, { top: 3 })) {
      const a = placesOk[o.from], b = placesOk[o.to];
      if (a.j === b.j) continue;
      const k = a.j * 100003 + b.j, it = agg.get(k);
      if (it) it.q += o.q; else agg.set(k, { o: a.j, d: b.j, q: o.q, from: a, to: b, purpose: o.purpose });
    }
    game.setDemand([...agg.values()]);
    GS.ods = game.ods.length; GS.origins = game.origins.length;
    GS.byPurpose = {}; let tot = 0;
    for (const od of game.ods) { GS.byPurpose[od.purpose] = +((GS.byPurpose[od.purpose] || 0) + od.q).toFixed(1); tot += od.q; }
    GS.demand = Math.round(tot);
  }
  // the people whose routes pass near the camera: (od, route, link) weighted by Little's law (flow x time on the
  // link inside the radius = how many are on it)
  const inFrac = new Float32Array(KG.G.m), inStamp = new Int32Array(KG.G.m);
  let tStamp = 0;
  const tc = { x: Infinity, z: Infinity, at: -99, sweeps: -1, list: [], cum: [], total: 0 };
  function linkInside(l) {
    if (inStamp[l] === tStamp) return inFrac[l];
    inStamp[l] = tStamp;
    const o = l * 4;
    let f = 0;
    if (!(LB[o + 2] < cam.x - R || LB[o] > cam.x + R || LB[o + 3] < cam.z - R || LB[o + 1] > cam.z + R)) {
      const L = KG.links[l]; let inn = 0;
      for (const e of L.edges) { const [x, z] = mid(e); if ((x - cam.x) ** 2 + (z - cam.z) ** 2 < R * R) inn += net.len[e]; }
      f = inn / (L.len || 1);
    }
    return (inFrac[l] = f);
  }
  function refreshTravel() {
    tStamp++;
    const list = [], cum = [];
    let acc = 0;
    for (const od of game.ods) for (const p of od.paths) {
      if (p.f < 0.02) continue;
      for (let li = 0; li < p.links.length; li++) {
        const l = p.links[li], f = linkInside(l);
        if (!f) continue;
        acc += p.f * game.cost[l] * f / 60; list.push(od, p, li); cum.push(acc);
      }
    }
    Object.assign(tc, { x: cam.x, z: cam.z, at: clock, sweeps: game.stats.sweeps, list, cum, total: acc });
  }
  // yields: a rolling minute of events
  const ylog = [], ycount = { 'veh>ped': 0, 'ped>veh': 0, 'veh>veh': 0 };
  const yieldEvent = k => { ylog.push(clock); ycount[k]++; };

  // ---- meshes
  const vmat = vehicleMaterial(), pmat = peopleMaterial();
  const VX = { aCol2: 3, aKind: 1 }, PX = { aLook: 4, aLook2: 4, aAnim: 2 };
  const M = {
    near: instanced(personGeo(false), pmat, T.people, PX),
    far: instanced(personGeo(true), pmat, T.people, PX),
    bus: instanced(busGeo(), vmat, T.bus + 2, VX),
    shuttle: instanced(shuttleGeo(), vmat, T.shuttle + 1, VX),
    auto: instanced(autoGeo(), vmat, T.auto + T.stand + 2, VX),
    car: instanced(carGeo(), vmat, T.car + T.gcar + T.parkCap.car + 2, VX),
    rider: instanced(cat([...scooterParts(0), ...riderParts(0), ...bicycleParts(1), ...riderParts(1)]), vmat, T.rider + T.grider + 2, VX),
    two: instanced(cat(scooterParts(-1, 6)), vmat, T.parkCap.two, VX),
    bike: instanced(cat(motorbikeParts(-1, 6)), vmat, T.parkCap.two, VX),
    cycle: instanced(cat(bicycleParts(-1)), vmat, T.parkCap.cycle, VX),
  };
  for (const [k, m] of Object.entries(M)) { m.mesh.name = `life:${k}`; group.add(m.mesh); }
  // small and many: far people and parked two-wheelers and bicycles cast no sun shadow (layer 1 is drawn by the view
  // camera only; the shadow camera sees layer 0), which halves their cost on High
  for (const k of ['far', 'two', 'bike', 'cycle']) M[k].mesh.layers.set(1);

  // per-frame instance writer: rotation about y (and x for pitch), uniform scale, translation
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eul = new THREE.Euler(0, 0, 0, 'YXZ'), v3 = new THREE.Vector3(), sc = new THREE.Vector3();
  function put(m, x, y, z, yaw, pitch = 0, s = 1) {
    const i = m.n++, el = m.mesh.instanceMatrix.array;
    if (!pitch) {
      const c = Math.cos(yaw) * s, sn = Math.sin(yaw) * s, o = i * 16;
      el[o] = c; el[o + 1] = 0; el[o + 2] = -sn; el[o + 3] = 0; el[o + 4] = 0; el[o + 5] = s; el[o + 6] = 0; el[o + 7] = 0;
      el[o + 8] = sn; el[o + 9] = 0; el[o + 10] = c; el[o + 11] = 0; el[o + 12] = x; el[o + 13] = y; el[o + 14] = z; el[o + 15] = 1;
    } else m4.compose(v3.set(x, y, z), q.setFromEuler(eul.set(pitch, yaw, 0, 'YXZ')), sc.set(s, s, s)).toArray(el, i * 16);
    return i;
  }
  const setCol = (m, i, c) => { const a = m.mesh.instanceColor.array; a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; };
  const setCol2 = (m, i, c, kind = 0) => { const a = m.bufs.aCol2.array; a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; m.bufs.aKind.array[i] = kind; };
  function flush(m) {
    m.mesh.count = m.n; m.mesh.visible = m.n > 0;
    m.mesh.instanceMatrix.needsUpdate = true; if (m.mesh.instanceColor) m.mesh.instanceColor.needsUpdate = true;
    for (const b of Object.values(m.bufs)) b.needsUpdate = true;
  }

  // the camera's view cone on the ground (cheap culling of instances; generous so a quick turn shows no gap)
  const cam = { x: 0, z: 0, fx: 0, fz: -1, cos: 0, down: false };
  const fwd = new THREE.Vector3();
  function viewFrom(camera) {
    camera.getWorldDirection(fwd);
    cam.x = camera.position.x; cam.z = camera.position.z; cam.y = camera.position.y;
    const h = Math.hypot(fwd.x, fwd.z) || 1; cam.fx = fwd.x / h; cam.fz = fwd.z / h;
    cam.down = fwd.y < -0.55; // looking steeply down (an overview): everything in range counts as in view
    const half = Math.atan(Math.tan((camera.fov || 55) * Math.PI / 360) * (camera.aspect || 1.6));
    cam.cos = Math.cos(Math.min(Math.PI, half + 0.45));
  }
  const inView = (x, z, r = 2) => {
    if (cam.down) return true;
    const dx = x - cam.x, dz = z - cam.z, d = Math.hypot(dx, dz);
    return d < r + 8 || (dx * cam.fx + dz * cam.fz) / d > cam.cos - r / d;
  };

  // ======================================================== people ===============================================
  // Travellers follow a route of the equilibrium from a real origin to a real destination (and go in at its door);
  // wanderers stroll, stand and chat as before. On roads people keep to a kerb; changing sides is a crossing and asks
  // the giving-way game (life-yield.js) against the nearest vehicle.
  const R = T.radius, people = [];
  for (let i = 0; i < T.people; i++) people.push({ id: i, alive: false, lead: -1, e: 0, dir: 1, s: 0, v: 1.2, vf: 1, lat: 0, side: 1, latP: 0, kerb: 0, rel: 0, stand: 0, chk: 0, xchk: 0, phase: 0, look: [0, 0, 0, 0], look2: [0, 0, 0, 0], scale: 1, x: 0, z: 0, ux: 0, uz: -1, yaw: 0, trip: null, li: 0, link: -1, done: false, crossing: false, waited: 0, yielded: false, hold: false, group: 1 });
  let cand = { x: Infinity, z: Infinity, hour: -99, es: [], cum: [], total: 0 }, filled = false, lastCX = Infinity, lastCZ = Infinity;
  function refreshCand(hour) {
    const es = [], cum = [];
    let acc = 0;
    for (const e of grid.near(cam.x, cam.z, R)) {
      if (!walk[e]) continue;
      const [x, z] = mid(e);
      if (Math.hypot(x - cam.x, z - cam.z) > R) continue;
      const w = net.len[e] * busyW[e];
      if (w <= 0) continue;
      acc += w; es.push(e); cum.push(acc);
    }
    cand = { x: cam.x, z: cam.z, hour, es, cum, total: acc };
  }
  const pickInt = n => Math.floor(rand() * n) % n;
  const pickOf = list => list[pickInt(list.length)];
  // fem: true / false (a ladies' or men's hostel trip), undefined: 42 in 100
  function dress(p, fem = rand() < 0.42) {
    p.look[0] = pickInt(SKIN.length); p.look[1] = pickInt(HAIR.length);
    p.look[2] = fem ? pickOf([0, 1, 4, 10, 11, 12, 13, 14, 15, 15, 13]) : pickOf([0, 0, 1, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    p.look[3] = fem ? pickOf([0, 1, 2, 6, 7]) : pickOf([0, 0, 1, 1, 2, 3, 4, 5]);
    p.look2[0] = pickInt(BAG.length); p.look2[1] = pickInt(SHOE.length); p.look2[2] = fem ? 1 : 0; p.look2[3] = rand() < 0.72 ? 1 : 0;
    p.scale = fem ? 0.92 + rand() * 0.06 : 0.97 + rand() * 0.07;
    p.v = 1.05 + rand() * 0.45; p.phase = rand() * 6.28;
    p.latP = (rand() - 0.5) * 2; p.kerb = rand() * 0.5; p.waited = 0; p.crossing = false; p.yielded = false; p.hold = false; p.done = false; p.vf = 1; p.group = 1;
  }
  const isRoad = e => net.kind[e] === C.KIND.road;
  const latTarget = p => (isRoad(p.e) ? p.side * (net.w[p.e] / 2 + 0.35 + p.kerb) : p.latP * Math.min(net.w[p.e], 3) * 0.32);
  const posOfP = (p, out) => { const [x, z, ux, uz] = C.posOf(net, p); out.x = x + uz * p.lat; out.z = z - ux * p.lat; out.ux = ux; out.uz = uz; return out; };
  const tmpP = { x: 0, z: 0, ux: 0, uz: 0 };
  const okSpot = (x, z, ring) => {
    const d = Math.hypot(x - cam.x, z - cam.z);
    return d <= R && !(ring && d < R * 0.55 && inView(x, z, 1)) && !solid(x, z) && !nearRail(x, z, 5);
  };
  function spawnPerson(i, ring, hour) {
    const p = people[i];
    if (!cand.total) return false;
    for (let t = 0; t < 10; t++) {
      const e = cand.es[C.weighted(cand.cum, rand() * cand.total)];
      p.e = e; p.dir = rand() < 0.5 ? 1 : -1; p.s = rand() * net.len[e]; p.side = rand() < 0.5 ? -1 : 1;
      dress(p); p.lat = latTarget(p);
      posOfP(p, tmpP);
      if (!okSpot(tmpP.x, tmpP.z, ring)) continue;
      p.alive = true; p.lead = -1; p.chk = rand() * 0.5; p.trip = null; p.link = -1;
      // some stand and talk: more by the food courts in the evening
      const food = pull[e * 3 + 2], f = C.focus(hour).food;
      p.stand = net.kind[e] !== C.KIND.cut && rand() < 0.1 + 0.2 * Math.min(1, food * f) ? 15 + rand() * 75 : 0; // not on a stitch (it may cross a road)
      p.x = tmpP.x; p.z = tmpP.z; p.ux = tmpP.ux; p.uz = tmpP.uz;
      return true;
    }
    return false;
  }
  // the kerb side a traveller wants on link li of its route: the side of the turn at the link's end
  const edgeHead = (e, dir) => { const s = dir > 0 ? net.a[e] : net.b[e], t = dir > 0 ? net.b[e] : net.a[e], l = net.len[e] || 1; return [(net.x[t] - net.x[s]) / l, (net.z[t] - net.z[s]) / l]; };
  function enterLink(p) {
    const path = p.trip.path, l = path.links[p.li], L = KG.links[l];
    p.link = l;
    p.vf = Math.max(0.45, Math.min(1, KG.G.t0[l] / (game.cost[l] || 1))); // slower in a crowd (the BPR curve)
    if (p.li + 1 < path.links.length) {
      const fwd = L.a === path.nodes[p.li], le = fwd ? L.edges.length - 1 : 0, [ix, iz] = edgeHead(L.edges[le], fwd ? L.dirs[le] : -L.dirs[le]);
      const N = KG.links[path.links[p.li + 1]], nf = N.a === path.nodes[p.li + 1], ne = nf ? 0 : N.edges.length - 1, [ox, oz] = edgeHead(N.edges[ne], nf ? N.dirs[ne] : -N.dirs[ne]);
      const turn = ix * oz - iz * ox; // > 0: a right turn (+x east, +z south)
      if (Math.abs(turn) > 0.35) p.side = turn > 0 ? -1 : 1; // + lat is the left of travel
    } else {
      // the last link: the kerb on the destination's side (its door may be across the road)
      const to = p.trip.od.to, fwd = L.a === path.nodes[p.li], le = fwd ? L.edges.length - 1 : 0, e = L.edges[le];
      const [ux, uz] = edgeHead(e, fwd ? L.dirs[le] : -L.dirs[le]), [mx, mz] = mid(e), c = (to.x - mx) * uz - (to.z - mz) * ux;
      if (Math.abs(c) > 2) p.side = c > 0 ? 1 : -1;
    }
  }
  function spawnTraveller(i, ring) {
    const p = people[i];
    if (!tc.total) return false;
    for (let t = 0; t < 8; t++) {
      const k = C.weighted(tc.cum, rand() * tc.total), od = tc.list[k * 3], path = tc.list[k * 3 + 1], li = tc.list[k * 3 + 2];
      const L = KG.links[path.links[li]], fwd = L.a === path.nodes[li], off = rand() * L.len;
      let ei = 0; while (ei < L.edges.length - 1 && L.cum[ei + 1] <= off) ei++;
      const e = L.edges[ei], within = Math.min(net.len[e], off - L.cum[ei]), d0 = L.dirs[ei];
      p.e = e; p.dir = fwd ? d0 : -d0; p.s = fwd ? within : net.len[e] - within;
      const fem = od.from.lh || od.to.lh ? true : od.from.kind === 'hostel' || od.to.kind === 'hostel' ? false : undefined;
      dress(p, fem);
      p.trip = { od, path }; p.li = li; p.side = rand() < 0.5 ? -1 : 1;
      enterLink(p); p.lat = latTarget(p);
      posOfP(p, tmpP);
      if (!okSpot(tmpP.x, tmpP.z, ring)) continue;
      p.alive = true; p.lead = -1; p.chk = rand() * 0.5; p.stand = 0;
      p.x = tmpP.x; p.z = tmpP.z; p.ux = tmpP.ux; p.uz = tmpP.uz;
      return true;
    }
    return false;
  }
  // a friend or two walking alongside (same edge, a step to the side)
  function spawnFriends(i, free) {
    const L = people[i], n = rand() < 0.3 ? (rand() < 0.7 ? 1 : 2) : 0;
    let made = 0;
    for (let k = 0; k < n && free.length; k++) {
      const j = free.pop(), p = people[j];
      dress(p, L.look2[2] ? rand() < 0.85 : rand() < 0.15);
      Object.assign(p, { alive: true, lead: i, e: L.e, dir: L.dir, s: L.s, v: L.v, stand: L.stand, rel: (k ? -1 : 1) * (0.62 + k * 0.3), chk: 0, trip: null });
      p.lat = L.lat + p.rel;
      posOfP(p, tmpP);
      if (solid(tmpP.x, tmpP.z)) { p.alive = false; free.push(j); continue; }
      made++;
    }
    L.group = 1 + made;
    return made;
  }
  const pickWalk = (node, from) => C.choose(net, node, from, rand, (e, cos) => (walk[e] ? busyW[e] * (0.3 + 0.35 * (1 + cos)) : 0));
  // follow the route: at the link's end junction take the next link, inside a link the next edge of the chain
  let curP = null;
  const pickTrip = (node, from) => {
    const p = curP, path = p.trip.path;
    if (KG.jOf[node] >= 0 && KG.jOf[node] === path.nodes[p.li + 1]) {
      if (++p.li >= path.links.length) return -2; // the destination's door
      const L = KG.links[path.links[p.li]];
      enterLink(p);
      return L.a === KG.jOf[node] ? L.edges[0] : L.edges[L.edges.length - 1];
    }
    for (let k = net.start[node]; k < net.start[node + 1]; k++) { const f = net.adj[k]; if (f !== from && KG.linkOf[f] === p.link) return f; }
    return -1;
  };
  function kill(i) { people[i].alive = false; for (const p of people) if (p.lead === i) p.alive = false; }

  // ---- crossing a road: Go or wait, against the vehicle that would reach the crossing line first
  // people whose time a driver weighs (a bus driver counts some of the passengers; INFERRED)
  const OCCUP = { bus: 8, shuttle: 4, car: 1.5, gcar: 1.5, auto: 1.8, rider: 1.1, grider: 1.2 }, MASS = { bus: 4, shuttle: 1.3, car: 1.2, gcar: 1.2, auto: 1, rider: 0.5, grider: 0.5 };
  function mayCross(p, want) {
    const w = net.w[p.e], cross = Math.abs(want - p.lat) / 1.1 + 0.5, rowP = zebra[p.e] ? 1 : 0;
    let worst = null, eta = Infinity, al = 0;
    for (const v of vehicles) {
      if (!v.alive || Math.abs(v.x - p.x) > 45 || Math.abs(v.z - p.z) > 45) continue;
      const dx = p.x - v.fx, dz = p.z - v.fz, along = dx * v.ux + dz * v.uz, across = Math.abs(-dx * v.uz + dz * v.ux);
      if (along < -1 || along > 40 || across > w + 1.5) continue;
      const t = Math.max(0, along) / Math.max(0.4, v.v);
      if (t > cross + 2 || t >= eta) continue;
      eta = t; worst = v; al = along;
    }
    if (!worst) return true;
    const V = Y.vehPlayer({ id: 'v' + worst.id, n: OCCUP[worst.k] || 1, v: worst.v, dist: Math.max(0.1, al - 2.5), clear: cross + 1, waited: worst.waited, row: rowP ? 0 : 1, mass: MASS[worst.k] || 1 });
    const P = Y.pedPlayer({ id: 'p' + p.id, n: p.group, waited: p.waited, row: rowP, cross, vehEta: eta, vehPass: (worst.half * 2 + 2) / Math.max(1, worst.v) });
    if (Y.resolve(V, P).go === 'b') {
      if (!(worst.stopAt && worst.stopAt.t > 0)) yieldEvent('veh>ped');
      const a = Math.max(0, al);
      worst.stopAt = { x: worst.fx + worst.ux * a, z: worst.fz + worst.uz * a, t: cross + 1.5 };
      return true;
    }
    if (!p.yielded) { p.yielded = true; yieldEvent('ped>veh'); }
    return false;
  }

  let tTarget = 0;
  function updatePeople(dt, hour) {
    stats.crowd = +C.crowd(hour).toFixed(2);
    if (Math.abs(hour - busyHour) > 0.2 && Math.abs(hour - busyHour) < 23.8 || busyHour < -1) refreshBusy(hour);
    const jumped = Math.hypot(cam.x - lastCX, cam.z - lastCZ) > R * 0.5;
    lastCX = cam.x; lastCZ = cam.z;
    if (jumped) { for (const p of people) p.alive = false; filled = false; }
    if (!filled || Math.hypot(cam.x - cand.x, cam.z - cand.z) > 30 || Math.abs(hour - cand.hour) > 0.2) refreshCand(hour);
    if (!filled || Math.hypot(cam.x - tc.x, cam.z - tc.z) > 30 || (clock - tc.at > 2 && game.stats.sweeps !== tc.sweeps) || clock - tc.at > 8) refreshTravel();
    // how many: travellers by Little's law on the routes near the camera; wanderers (strollers, day scholars, people
    // at the shops) by the hour, more where few routes pass so quiet corners keep some life; within the preset's cap
    const crowd0 = T.people * C.crowd(hour), tRaw = Math.min(T.people * 0.85, Math.round(tc.total));
    const wTarget = Math.round(Math.max(crowd0 * 0.28, (crowd0 - tRaw) * 0.6));
    tTarget = Math.min(T.people - wTarget, tRaw);
    const target = tTarget + wTarget;
    stats.target = target;
    let aliveT = 0, aliveW = 0;
    const free = [];
    for (let i = 0; i < people.length; i++) { const p = people[i]; if (!p.alive) free.push(i); else if ((p.lead >= 0 ? people[p.lead] : p).trip) aliveT++; else aliveW++; }
    free.reverse();
    let budget = filled ? 6 : target;
    while (budget-- > 0 && free.length && (aliveT < tTarget || aliveW < wTarget)) {
      const i = free.pop(), trav = aliveT < tTarget && (aliveW >= wTarget || rand() < 0.7);
      if (!(trav ? spawnTraveller(i, filled) : spawnPerson(i, filled, hour))) { free.push(i); if (trav) aliveT = tTarget; else aliveW = wTarget; continue; }
      const f = 1 + spawnFriends(i, free);
      if (trav) aliveT += f; else aliveW += f;
    }
    filled = true;
    let exT = aliveT - tTarget, exW = aliveW - wTarget;
    // move leaders (friends follow)
    for (let i = 0; i < people.length; i++) {
      const p = people[i];
      if (!p.alive || p.lead >= 0) continue;
      let fwd = 1;
      p.hold = false;
      // the kerb: drift to the wanted side; across a road only with the game's go-ahead
      let want = latTarget(p);
      const road = isRoad(p.e), w = net.w[p.e];
      if (road && !p.crossing && Math.sign(want) !== Math.sign(p.lat) && Math.abs(p.lat) > w / 2 - 0.3) {
        if ((p.xchk -= dt) <= 0) { p.xchk = 0.4; p.crossing = mayCross(p, want); }
        if (!p.crossing) {
          p.waited += dt; want = p.lat;
          const end = p.dir > 0 ? net.b[p.e] : net.a[p.e];
          p.hold = KG.jOf[end] >= 0 && net.len[p.e] - p.s < 2.5; // at the corner: stop and wait
        }
      }
      if (p.crossing) { fwd = 0.55; p.hold = false; }
      // the player in the way: step aside (physics.js sidestep), to the side away from them
      if (player.on && !p.crossing && Math.abs(p.x - player.x) < 4.5 && Math.abs(p.z - player.z) < 4.5) want = sidestep(want, p.lat, p.x, p.z, p.ux, p.uz, player.x, player.z, Math.max(0.7, net.w[p.e] / 2 + 0.3));
      const dl = want - p.lat, lv = p.crossing ? 1.1 : 0.7, step = Math.max(-lv * dt, Math.min(lv * dt, dl));
      p.lat += step;
      if (p.crossing && Math.abs(want - p.lat) < 0.05) { p.crossing = false; p.waited = 0; p.yielded = false; }
      if (p.stand > 0) { p.stand -= dt; }
      else if (!p.hold) {
        const ds = p.v * p.vf * fwd * dt;
        if (p.trip) { curP = p; C.advance(net, p, ds, pickTrip); } else C.advance(net, p, ds, pickWalk);
        p.phase += dt * (p.v * p.vf / 1.45) * 6.2832;
      }
      if (p.done) { kill(i); continue; } // in at the door
      posOfP(p, tmpP);
      // facing: where it goes, turned toward the kerb it is crossing to
      const mvx = tmpP.ux * fwd * p.v + tmpP.uz * step / Math.max(dt, 1e-3), mvz = tmpP.uz * fwd * p.v - tmpP.ux * step / Math.max(dt, 1e-3);
      if (!p.hold && p.stand <= 0 && (mvx || mvz)) p.yaw = Math.atan2(-mvx, -mvz);
      p.x = tmpP.x; p.z = tmpP.z; p.ux = tmpP.ux; p.uz = tmpP.uz;
      const d = Math.hypot(p.x - cam.x, p.z - cam.z), ex = p.trip ? exT : exW;
      if (d > R + 10 || (ex > 0 && (d > R * 0.6 || !inView(p.x, p.z, 2)))) { kill(i); if (p.trip) exT -= p.group; else exW -= p.group; continue; }
      if ((p.chk -= dt) <= 0) {
        p.chk = 0.4 + rand() * 0.3;
        if (solid(p.x, p.z)) { if (Math.abs(p.lat) > 0.4) p.lat *= 0.5; else if (!p.trip) { p.dir = -p.dir; p.s = net.len[p.e] - p.s; } }
      }
    }
    for (const p of people) {
      if (!p.alive || p.lead < 0) continue;
      const L = people[p.lead];
      if (!L.alive) { p.alive = false; continue; }
      p.e = L.e; p.dir = L.dir; p.s = L.s; p.stand = L.stand; p.hold = L.hold; p.yaw = L.yaw;
      p.lat = L.lat + (isRoad(L.e) ? Math.abs(p.rel) * (Math.sign(L.lat) || 1) : p.rel);
      if (p.stand <= 0 && !p.hold) p.phase += dt * (L.v * L.vf / 1.45) * 6.2832;
      posOfP(p, tmpP);
      p.x = tmpP.x; p.z = tmpP.z; p.ux = tmpP.ux; p.uz = tmpP.uz;
      if ((p.chk -= dt) <= 0) { p.chk = 0.5; if (solid(p.x, p.z)) p.rel *= 0.5; }
    }
    // pack the instances: near LOD within T.lod, far LOD beyond
    M.near.n = M.far.n = 0;
    let n = 0, nt = 0, waiting = 0, crossing = 0;
    for (const p of people) {
      if (!p.alive) continue;
      n++;
      const L = p.lead >= 0 ? people[p.lead] : p;
      if (L.trip) nt++;
      if (L.crossing) crossing++; else if (L.hold) waiting++;
      if (!inView(p.x, p.z, 1.5) || (subway[p.e] && nearRail(p.x, p.z, 5))) continue; // under the railway
      const d = Math.hypot(p.x - cam.x, p.z - cam.z), m = d < T.lod ? M.near : M.far;
      // standing people face across the path (talking), walkers face where they go
      const yaw = p.stand > 0 ? Math.atan2(-p.uz, p.ux) * (p.lat > 0 ? 1 : -1) : p.yaw;
      const i = put(m, p.x, heightAt(p.x, p.z), p.z, yaw, 0, p.scale);
      m.bufs.aLook.array.set(p.look, i * 4); m.bufs.aLook2.array.set(p.look2, i * 4);
      m.bufs.aAnim.array[i * 2] = p.phase; m.bufs.aAnim.array[i * 2 + 1] = p.stand > 0 || p.hold ? 0 : 1;
    }
    flush(M.near); flush(M.far);
    stats.people = n; stats.near = M.near.n; stats.far = M.far.n;
    stats.travellers = nt; stats.wanderers = n - nt; stats.crossing = crossing; stats.waitingToCross = waiting;
  }

  // a grid of people by 8 m cell (rebuilt every frame) so vehicles can brake for anyone in their lane
  const PH = 8, HB = 4096, hHead = new Int32Array(HB).fill(-1), hNext = new Int32Array(T.people);
  const hk = (x, z) => ((Math.floor(x / PH) * 73856093) ^ (Math.floor(z / PH) * 19349663)) & (HB - 1);
  function hashPeople() {
    hHead.fill(-1);
    for (let i = 0; i < people.length; i++) { const p = people[i]; if (!p.alive) continue; const k = hk(p.x, p.z); hNext[i] = hHead[k]; hHead[k] = i; }
  }
  function pedBrake(v) {
    let vt = Infinity;
    for (let t = 0; t <= 22; t += 11) for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      for (let i = hHead[hk(v.fx + v.ux * t + a * PH, v.fz + v.uz * t + b * PH)]; i >= 0; i = hNext[i]) {
        const p = people[i];
        vt = Math.min(vt, C.brake(v.fx, v.fz, v.ux, v.uz, v.hw, p.x, p.z, 0.3, { gap: 2.2, pad: 0.15 }));
      }
    }
    return vt;
  }

  // ======================================================== vehicles =============================================
  const VK = {
    bus: { mesh: 'bus', mask: coreBus, sub: 'campus', len: 9.4, w: 2.45, v: 6.5, max: T.bus, fleet: 'bus' },
    shuttle: { mesh: 'shuttle', mask: coreCampus, sub: 'campus', len: 3.7, w: 1.4, v: 4.6, max: T.shuttle, fleet: 'shuttle' },
    car: { mesh: 'car', mask: coreCampus, sub: 'campus', len: 3.9, w: 1.7, v: 7, max: T.car, fleet: 'car' },
    rider: { mesh: 'rider', mask: coreCampus, sub: 'campus', len: 1.8, w: 0.7, v: 6, max: T.rider, fleet: 'rider' },
    auto: { mesh: 'auto', mask: gateRoad, sub: 'gate', len: 2.65, w: 1.3, v: 8.5, max: T.auto, fleet: 'gate' },
    gcar: { mesh: 'car', mask: gateRoad, sub: 'gate', len: 3.9, w: 1.7, v: 10, max: T.gcar, fleet: 'gate' },
    grider: { mesh: 'rider', mask: gateRoad, sub: 'gate', len: 1.8, w: 0.7, v: 8.5, max: T.grider, fleet: 'gate' },
  };
  const vehicles = [];
  for (const [k, K] of Object.entries(VK)) for (let i = 0; i < K.max; i++) vehicles.push({ id: vehicles.length, waited: 0, stopAt: null, jstop: Infinity, jyield: -1, k, K, alive: false, route: null, d: 0, v: 0, lane: 0, col: new THREE.Color(), col2: new THREE.Color(1, 1, 1), kind: 0, dwell: 0, cool: 0, x: 0, z: 0, y: 0, yaw: 0, pitch: 0, ux: 0, uz: -1, fx: 0, fz: 0, rx: 0, rz: 0, half: K.len / 2, hw: K.w / 2 });
  // bus and cab stops: the loop edge nearest each academic block and hostel (within 60 m), 80 m apart at least
  const stops = [];
  for (const p of pois) {
    if (p.type === 'food') continue;
    let best = -1, bd = 60;
    for (const e of grid.near(p.x, p.z, 60 + p.r)) if (coreBus[e] && net.w[e] >= 6) { const [x, z] = mid(e), d = Math.hypot(x - p.x, z - p.z) - p.r; if (d < bd) { bd = d; best = e; } }
    if (best >= 0) { const [x, z] = mid(best); if (!stops.some(s => Math.hypot(s[0] - x, s[1] - z) < 80)) stops.push([x, z]); }
  }
  stats.stops = stops.length;
  const vcand = {};
  function refreshVCand(K) {
    const key = K.sub, c = vcand[key];
    if (c && Math.hypot(c.x - cam.x, c.z - cam.z) < 40) return c;
    const es = [], cum = [];
    let acc = 0;
    for (const e of grid.near(cam.x, cam.z, T.vehR)) {
      if (!K.mask[e]) continue;
      const [x, z] = mid(e);
      if (Math.hypot(x - cam.x, z - cam.z) > T.vehR) continue;
      acc += net.len[e]; es.push(e); cum.push(acc);
    }
    return (vcand[key] = { x: cam.x, z: cam.z, es, cum, total: acc });
  }
  const laneOf = (veh, w) => {
    const k = veh.k, max = Math.max(0.3, w / 2 - veh.hw - 0.12);
    const want = k === 'rider' || k === 'grider' ? (veh.kind === 1 ? w / 2 - 0.55 : w / 4 + 0.35) : k === 'bus' ? w / 4 + 0.1 : w / 4;
    return Math.min(want, max);
  };
  const pickRoad = mask => (node, from) => C.choose(net, node, from, rand, (e, cos) => (mask[e] ? (cos > 0.8 ? 3 : cos > 0.2 ? 1 : cos > -0.5 ? 0.5 : 0.02) * (net.w[e] >= 7 ? 1.5 : 1) * (loops[e] ? 2.5 : 1) : 0));
  const picks = {};
  for (const K of Object.values(VK)) if (!picks[K.mesh + K.sub]) picks[K.mesh + K.sub] = pickRoad(K.mask);
  function dressVehicle(veh) {
    const k = veh.k;
    veh.kind = 0; veh.col2.set(1, 1, 1);
    if (k === 'bus') veh.col.set(rand() < 0.15 ? '#e8b52a' : '#ffffff'); // one in six or seven is yellow (aerial photo)
    else if (k === 'shuttle') { veh.col.set('#ffffff'); veh.kind = rand() < 0.65 ? 1 : 0; }
    else if (k === 'car' || k === 'gcar') veh.col.set(pickOf(CAR_COLS));
    else if (k === 'auto') { veh.col.set(pickOf(AUTO_COLS)); veh.col2.set(rand() < 0.7 ? '#ffffff' : '#c8d2dc'); }
    else {
      const f = fleet;
      veh.kind = k === 'rider' && rand() < f.cycle / Math.max(0.01, f.cycle + f.scooter) * 0.75 ? 1 : k === 'grider' && rand() < 0.15 ? 1 : 0;
      veh.col.set(veh.kind ? pickOf(CYCLE_COLS) : pickOf(TWO_COLS)); veh.col2.set(pickOf(RIDER_SHIRT));
    }
  }
  let fleet = C.fleet(12);
  function spawnVehicle(veh, ring) {
    const K = veh.K, c = refreshVCand(K);
    if (!c.total) return false;
    for (let t = 0; t < 12; t++) {
      const e = c.es[C.weighted(c.cum, rand() * c.total)], dir = rand() < 0.5 ? 1 : -1;
      const r = C.routeStart(net, e, dir), d = rand() * net.len[e];
      if (!C.routeExtend(net, r, d + veh.half + 30, picks[K.mesh + K.sub])) continue;
      dressVehicle(veh);
      veh.lane = laneOf(veh, net.w[e]);
      const pose = C.vehiclePose(r, d, veh.half, veh.lane), dist = Math.hypot(pose.x - cam.x, pose.z - cam.z);
      if (dist > T.vehR) continue;
      if (ring && dist < T.vehR * 0.45 && inView(pose.x, pose.z, veh.half)) continue;
      if (player.on && Math.hypot(pose.x - player.x, pose.z - player.z) < 25) continue;
      if (vehicles.some(o => o.alive && Math.hypot(o.x - pose.x, o.z - pose.z) < 14)) continue;
      Object.assign(veh, { alive: true, route: r, d, v: K.v * 0.6, dwell: 0, cool: rand() * 30, waited: 0, stopAt: null, jstop: Infinity, jyield: -1 });
      Object.assign(veh, { x: pose.x, z: pose.z, ux: pose.ux, uz: pose.uz, yaw: pose.yaw, fx: pose.fx, fz: pose.fz, rx: pose.rx, rz: pose.rz });
      return true;
    }
    return false;
  }
  const player = { on: false, x: 0, z: 0 };
  let vFilled = false;

  // ---- junctions: one go-ahead at a time (life-yield.js junctionOrder: pairwise games in arrival order, give way to
  // the main road and to the right, impatience); a holder that has not moved for 8 s loses it (no deadlock)
  const vjun = new Uint8Array(net.n);
  { const dg = new Int32Array(net.n); for (let e = 0; e < net.m; e++) if (coreCampus[e] || gateRoad[e]) { dg[net.a[e]]++; dg[net.b[e]]++; } for (let v = 0; v < net.n; v++) vjun[v] = dg[v] >= 3 ? 1 : 0; }
  const juncs = new Map(), jreq = new Map();
  const jgame = (a, b) => { const r = Y.rowBetween(a, b); return Y.resolve({ ...a, row: r > 0 ? 1 : 0 }, { ...b, row: r < 0 ? 1 : 0 }); };
  function junctionPass(dt) {
    for (const l of jreq.values()) l.length = 0;
    for (const v of vehicles) {
      v.jstop = Infinity;
      if (!v.alive) continue;
      const r = v.route;
      for (let i = 1; i < r.ns.length; i++) {
        const dist = r.cum[i] - (v.d + v.half);
        if (dist < -v.half * 2 - 1.5) continue; // passed it
        if (dist > 25) break;
        if (!vjun[r.ns[i]]) continue;
        let l = jreq.get(r.ns[i]); if (!l) jreq.set(r.ns[i], l = []);
        l.push({ v, dist, inE: r.es[i - 1], outE: i < r.es.length ? r.es[i] : -1, node: r.ns[i] });
        break;
      }
    }
    for (const [node, list] of jreq) {
      let J = juncs.get(node);
      if (!list.length) { if (J) J.holder = null; continue; }
      if (!J) juncs.set(node, J = { holder: null, still: 0 });
      if (J.holder && (!J.holder.alive || !list.some(q => q.v === J.holder))) J.holder = null;
      if (J.holder) { J.still = J.holder.v < 0.2 ? J.still + dt : 0; if (J.still > 8) { J.holder = null; J.still = 0; } }
      const heads = new Map();
      for (const q of list) { const h = heads.get(q.inE); if (!h || q.dist < h.dist) heads.set(q.inE, q); }
      const H = [...heads.values()].filter(q => q.dist < 10 || q.dist / Math.max(0.5, q.v.v) < 6);
      if (!J.holder) {
        const inside = list.find(q => q.dist <= 0.5);
        if (inside) J.holder = inside.v;
        else if (H.length === 1) J.holder = H[0].v;
        else if (H.length > 1) {
          const players = H.map(q => ({ ...Y.vehPlayer({ id: 'v' + q.v.id, n: OCCUP[q.v.k] || 1, v: q.v.v, dist: Math.max(0.1, q.dist - 3), clear: 3, waited: q.v.waited, mass: MASS[q.v.k] || 1, eta: q.dist / Math.max(0.5, q.v.v) }), ux: q.v.ux, uz: q.v.uz, w: net.w[q.inE] }));
          J.holder = H[Y.junctionOrder(players, jgame)].v; J.still = 0;
        }
      }
      const hq = list.find(q => q.v === J.holder);
      if (!hq) continue;
      for (const q of H) {
        if (q.v === J.holder || q.inE === hq.inE) continue;
        // opposite approaches that both go straight or turn left (India keeps left) don't cross
        if (q.v.ux * hq.v.ux + q.v.uz * hq.v.uz < -0.7) {
          const rt = w => { if (w.outE < 0) return false; const [ox, oz] = C.edgeDir(net, w.outE, node); return w.v.ux * oz - w.v.uz * ox > 0.35; };
          if (!rt(q) && !rt(hq)) continue;
        }
        q.v.jstop = q.dist - Math.max(2.5, net.w[hq.inE] / 2 + 1.2);
        if (q.v.jyield !== node) { q.v.jyield = node; yieldEvent('veh>veh'); }
      }
    }
  }
  function updateVehicles(dt, hour, jumped) {
    fleet = C.fleet(hour);
    fleet.rider = Math.max(fleet.cycle, fleet.scooter);
    if (jumped) { for (const v of vehicles) v.alive = false; vFilled = false; }
    const want = {};
    for (const [k, K] of Object.entries(VK)) want[k] = Math.round(K.max * fleet[K.fleet]);
    const have = {};
    for (const v of vehicles) if (v.alive) have[v.k] = (have[v.k] || 0) + 1;
    let budget = vFilled ? 2 : 999;
    for (const v of vehicles) {
      if (v.alive || budget <= 0 || (have[v.k] || 0) >= want[v.k]) continue;
      if (spawnVehicle(v, vFilled)) { have[v.k] = (have[v.k] || 0) + 1; budget--; }
    }
    vFilled = true;
    junctionPass(dt);
    for (const v of vehicles) {
      if (!v.alive) continue;
      const K = v.K, r = v.route;
      const dist = Math.hypot(v.x - cam.x, v.z - cam.z);
      if (dist > T.vehR + 80 || ((have[v.k] || 0) > want[v.k] && (dist > 150 || !inView(v.x, v.z, v.half)))) { v.alive = false; have[v.k]--; continue; }
      // the speed it may keep: its own, slower into bends, stopped at stops, behind the vehicle ahead, for the player
      let vt = K.v;
      const ahead = r.cum[r.cum.length - 1] - (v.d + v.half); // the route always reaches 30 m ahead unless it ends
      if (ahead < 29) vt = Math.min(vt, Math.max(0, (ahead - 1.5) * 0.7));
      const a = C.routeAt(r, v.d + v.half), b = C.routeAt(r, v.d + v.half + 14), turn = a[2] * b[2] + a[3] * b[3];
      if (turn < 0.75) vt = Math.min(vt, turn < 0.2 ? 2.2 : 3.5);
      if (v.dwell > 0) { vt = 0; if (v.v < 0.3) v.dwell -= dt; }
      else if ((v.k === 'bus' || v.k === 'shuttle') && (v.cool -= dt) <= 0) {
        for (const s of stops) if (Math.abs(s[0] - v.x) < 7 && Math.abs(s[1] - v.z) < 7) { v.dwell = v.k === 'bus' ? 12 : 6; v.cool = 60; break; }
      }
      if (player.on) vt = Math.min(vt, C.brake(v.fx, v.fz, v.ux, v.uz, v.hw, player.x, player.z, 0.45));
      // people in the lane ahead, students it gave way to, and the stop line of a junction it must give way at
      vt = Math.min(vt, pedBrake(v));
      if (v.stopAt) { if ((v.stopAt.t -= dt) > 0) vt = Math.min(vt, C.brake(v.fx, v.fz, v.ux, v.uz, v.hw, v.stopAt.x, v.stopAt.z, 0.3, { gap: 2.5, look: 45 })); else v.stopAt = null; }
      if (v.jstop < Infinity) vt = Math.min(vt, Math.max(0, (v.jstop - 0.3) * 0.7));
      else v.jyield = -1;
      for (const o of vehicles) {
        if (o === v || !o.alive || Math.abs(o.x - v.x) > 30 || Math.abs(o.z - v.z) > 30 || o.ux * v.ux + o.uz * v.uz < 0.2) continue;
        vt = Math.min(vt, C.brake(v.fx, v.fz, v.ux, v.uz, v.hw, o.rx, o.rz, 0.3, { gap: 2.2 }));
      }
      v.v += Math.max(-7 * dt, Math.min(1.8 * dt, vt - v.v));
      if (v.v < 0) v.v = 0;
      if (v.v < 0.5 && vt < 0.5 && v.dwell <= 0) v.waited += dt; else if (v.v > 2) v.waited = 0; // impatience
      v.d += v.v * dt;
      if (!C.routeExtend(net, r, v.d + v.half + 30, picks[K.mesh + K.sub])) {
        // the end of a branch (or the world's edge on the gate road): pull up there; recycle once out of sight
        const left = r.cum[r.cum.length - 1] - (v.d + v.half);
        if (v.v < 0.2 && left < 3 && (!inView(v.x, v.z, v.half) || dist > 70)) { v.alive = false; have[v.k]--; continue; }
        v.d = Math.min(v.d, r.cum[r.cum.length - 1] - v.half - 1.2);
      }
      v.d = C.routeTrim(r, v.d, v.half + 12);
      const seg = C.routeAt(r, v.d)[4];
      v.lane += (laneOf(v, net.w[r.es[seg]]) - v.lane) * Math.min(1, dt * 1.2);
      const pose = C.vehiclePose(r, v.d, v.half, v.lane);
      v.x = pose.x; v.z = pose.z; v.ux = pose.ux; v.uz = pose.uz; v.yaw = pose.yaw; v.fx = pose.fx; v.fz = pose.fz; v.rx = pose.rx; v.rz = pose.rz;
      const yf = heightAt(pose.fx, pose.fz), yr = heightAt(pose.rx, pose.rz);
      v.y = (yf + yr) / 2; v.pitch = Math.atan2(yf - yr, v.half * 2);
    }
  }

  // ======================================================== parked ===============================================
  // Stands beside the roads and paths next to each academic block, hostel and food court: two-wheelers and bicycles
  // nose to the kerb in rows, cars at 60 degrees by the academic blocks, autos queued at the main-gate stand.
  const slots = { two: [], cycle: [], car: [], auto: [] }, taken = new Set(), tk = (x, z) => `${Math.round(x / 0.6)},${Math.round(z / 0.6)}`;
  const onRoad = (x, z) => grid.near(x, z, 12).some(e => net.kind[e] === C.KIND.road && closest(x, z, net.x[net.a[e]], net.z[net.a[e]], net.x[net.b[e]], net.z[net.b[e]])[2] < (net.w[e] / 2 + 0.3) ** 2);
  const ringDist = (ring, x, z) => { let b = Infinity; for (let i = 0; i < ring.length; i++) b = Math.min(b, closest(x, z, ...ring[i], ...ring[(i + 1) % ring.length])[2]); return Math.sqrt(b); };
  const okSlot = (x, z, ux, uz, len) => !solid(x, z) && !solid(x + ux * len / 2, z + uz * len / 2) && !solid(x - ux * len / 2, z - uz * len / 2) && !nearRail(x, z, 6) && !onRoad(x, z) && !onRoad(x + ux * len / 2, z + uz * len / 2);
  const PLAN = { acad: [['two', 70], ['cycle', 22], ['car', 14]], hostel: [['cycle', 55], ['two', 5]], food: [['two', 24], ['cycle', 26]] };
  const SPEC = { two: { len: 1.9, gap: 0.85, off: 1.25 }, cycle: { len: 1.75, gap: 0.62, off: 1.1 }, car: { len: 4.0, gap: 2.75, off: 2.3 } };
  for (const p of pois) {
    if (!p.ring || p.r < 6) continue;
    const near = grid.near(p.x, p.z, p.r + 45).filter(e => walk[e]).map(e => { const [x, z] = mid(e); return [ringDist(p.ring, x, z), e]; })
      .filter(([d]) => d < 26).sort((a, b) => a[0] - b[0]);
    for (const [kind, cap] of PLAN[p.type]) {
      const S = SPEC[kind];
      let made = 0;
      for (const [, e] of near) {
        if (made >= cap) break;
        if (kind === 'car' && (net.kind[e] !== C.KIND.road || net.w[e] < 6)) continue;
        const ax = net.x[net.a[e]], az = net.z[net.a[e]], bx = net.x[net.b[e]], bz = net.z[net.b[e]], l = net.len[e] || 1, ux = (bx - ax) / l, uz = (bz - az) / l;
        const half = net.kind[e] === C.KIND.road ? net.w[e] / 2 : Math.min(net.w[e], 3) / 2;
        // the side facing the building
        const [mx, mz] = mid(e), side = ringDist(p.ring, mx + uz * 3, mz - ux * 3) < ringDist(p.ring, mx - uz * 3, mz + ux * 3) ? 1 : -1;
        const off = side * (half + S.off);
        for (const [x, z] of C.rowSlots(ax, az, bx, bz, off, S.gap, 0.4)) {
          if (made >= cap) break;
          // nose toward the road: two-wheelers square to it, cars at 60 degrees
          const toRoad = Math.atan2(side * uz, -side * -ux); // heading from the slot toward the centre line
          const hx = -side * uz, hz = side * ux; // unit vector from slot to road
          const yaw = kind === 'car' ? Math.atan2(-(hx * 0.5 + ux * 0.866), -(hz * 0.5 + uz * 0.866)) : Math.atan2(-hx, -hz) + (rand() - 0.5) * 0.35;
          void toRoad;
          const k2 = tk(x, z);
          if (taken.has(k2) || ringDist(p.ring, x, z) > 22) continue;
          if (!okSlot(x, z, -Math.sin(yaw), -Math.cos(yaw), S.len)) continue;
          if (kind === 'car') for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) taken.add(`${Math.round(x / 0.6) + a},${Math.round(z / 0.6) + b}`);
          taken.add(k2);
          const col = new THREE.Color(kind === 'car' ? pickOf(CAR_COLS) : kind === 'two' ? pickOf(TWO_COLS) : pickOf(CYCLE_COLS));
          slots[kind].push({ x, z, y: heightAt(x, z), yaw, kind: kind === 'two' ? (rand() < 0.42 ? 1 : 0) : 0, col, place: p.type, u: rand() });
          made++;
        }
      }
    }
  }
  // the auto stand: a queue along the main road's kerb by the main gate
  {
    const near = grid.near(gate[0], gate[1], 130).filter(e => net.kind[e] === C.KIND.road && net.w[e] >= 7 && ez(e) === 2)
      .map(e => { const [x, z] = mid(e); return [Math.hypot(x - gate[0], z - gate[1]), e]; }).sort((a, b) => a[0] - b[0]);
    for (const [, e] of near) {
      if (slots.auto.length >= T.stand) break;
      const ax = net.x[net.a[e]], az = net.z[net.a[e]], bx = net.x[net.b[e]], bz = net.z[net.b[e]], l = net.len[e] || 1, ux = (bx - ax) / l, uz = (bz - az) / l;
      const [mx, mz] = mid(e), side = Math.hypot(mx + uz * 5 - gate[0], mz - ux * 5 - gate[1]) < Math.hypot(mx - uz * 5 - gate[0], mz + ux * 5 - gate[1]) ? 1 : -1; // the gate's side
      for (const [x, z] of C.rowSlots(ax, az, bx, bz, side * (net.w[e] / 2 + 1.0), 3.1, 0.5)) {
        if (slots.auto.length >= T.stand) break;
        if (solid(x, z) || taken.has(tk(x, z))) continue;
        for (let a = -3; a <= 3; a++) for (let b = -3; b <= 3; b++) taken.add(`${Math.round(x / 0.6) + a},${Math.round(z / 0.6) + b}`);
        slots.auto.push({ x, z, y: heightAt(x, z), yaw: Math.atan2(-ux, -uz) + (side < 0 ? 0 : Math.PI), kind: 0, col: new THREE.Color(pickOf(AUTO_COLS)), place: 'gate', u: rand() * 0.9 });
      }
    }
  }
  stats.parked = { two: slots.two.length, cycle: slots.cycle.length, car: slots.car.length, auto: slots.auto.length };
  // every slot is a solid in colliders.js (player, balls, camera), switched on only while a vehicle is drawn in it
  // (y1 -Infinity: nothing there). [half width, half length, height]
  const PARK_BOX = { two: [0.36, 0.95, 1.15], cycle: [0.27, 0.86, 1.05], car: [0.86, 1.98, 1.5], auto: [0.66, 1.32, 1.8] };
  if (colliders) for (const [kind, list] of Object.entries(slots)) for (const s of list) {
    const [hx, hz, top] = PARK_BOX[kind]; s.top = s.y + top;
    s.solid = colliders.box({ x: s.x, z: s.z, hx, hz, yaw: -s.yaw, y0: s.y - 0.5, y1: -Infinity, tag: `parked:${kind}` });
  }
  // slots by 60 m cell, for the re-pick
  const PC = 60, pgrid = new Map();
  for (const [kind, list] of Object.entries(slots)) list.forEach(s => { const k = rk(Math.floor(s.x / PC), Math.floor(s.z / PC)); let l = pgrid.get(k); if (!l) pgrid.set(k, l = []); l.push([kind, s]); });
  const shown = { two: [], cycle: [], car: [], auto: [] };
  let pk = { x: Infinity, z: Infinity, fx: 0, fz: 0, hour: -99 };
  function repickParked(hour) {
    pk = { x: cam.x, z: cam.z, fx: cam.fx, fz: cam.fz, hour };
    for (const k in shown) { for (const s of shown[k]) if (s.solid) s.solid.y1 = -Infinity; shown[k] = []; }
    const r = Math.max(T.parkR, 150), c0 = Math.floor((cam.x - r) / PC), c1 = Math.floor((cam.x + r) / PC), d0 = Math.floor((cam.z - r) / PC), d1 = Math.floor((cam.z + r) / PC);
    const cands = [];
    for (let i = c0; i <= c1; i++) for (let j = d0; j <= d1; j++) for (const it of pgrid.get(rk(i, j)) || []) {
      const s = it[1], d = Math.hypot(s.x - cam.x, s.z - cam.z), lim = it[0] === 'auto' ? 300 : it[0] === 'car' ? T.parkR * 1.3 : T.parkR;
      if (d > lim || s.u > C.occupancy(hour, s.place, it[0]) || !inView(s.x, s.z, 3)) continue;
      cands.push([d, it]);
    }
    cands.sort((a, b) => a[0] - b[0]);
    for (const [, [kind, s]] of cands) if (shown[kind].length < (T.parkCap[kind] || T.stand)) { shown[kind].push(s); if (s.solid) s.solid.y1 = s.top; }
    // two-wheelers and bicycles: their own meshes, written now; parked cars and autos ride along with the moving ones
    M.two.n = M.bike.n = M.cycle.n = 0;
    for (const kind of ['two', 'cycle']) for (const s of shown[kind]) {
      const m = kind === 'cycle' ? M.cycle : s.kind ? M.bike : M.two, i = put(m, s.x, s.y, s.z, s.yaw);
      setCol(m, i, s.col);
    }
    flush(M.two); flush(M.bike); flush(M.cycle);
  }
  const WHITE = new THREE.Color(1, 1, 1);

  // ======================================================== frame ================================================
  let firstFrame = true, lastSweep = -1;
  const gapHist = [];
  let lastCam = null, lastHour = 12;
  function update(camera, dt = 1 / 60, hour) {
    lastCam = camera; lastHour = hour;
    dt = Math.min(Math.max(dt, 0), 0.1);
    if (!Number.isFinite(hour)) hour = U.uNight.value > 0.5 ? 22 : 12;
    if (firstFrame) camera.layers.enable(1);
    viewFrom(camera);
    const jumped = firstFrame || Math.hypot(cam.x - lastCX, cam.z - lastCZ) > R * 0.5;
    firstFrame = false;
    clock += dt;
    const t0 = performance.now();
    // the route game: demand by the hour (every 2.4 game minutes, at most every 1.5 s), a few origins a frame
    if ((Math.abs(hour - demandHour) > 0.04 && clock - demandAt > 1.5) || demandHour < -1) refreshDemand(hour);
    credit = Math.min(T.perFrame, credit + dt * game.origins.length / T.sweep);
    while (credit >= 1) { game.step(1); credit--; }
    const t1 = performance.now();
    updatePeople(dt, hour);
    hashPeople();
    const t2 = performance.now();
    updateVehicles(dt, hour, jumped);
    const t3 = performance.now();
    while (ylog.length && ylog[0] < clock - 60) ylog.shift();
    const ema = (a, b) => +(a * 0.95 + b * 0.05).toFixed(3);
    stats.cpu = { game: ema(stats.cpu?.game || 0, t1 - t0), people: ema(stats.cpu?.people || 0, t2 - t1), vehicles: ema(stats.cpu?.vehicles || 0, t3 - t2) };
    stats.gap = +game.stats.gap.toFixed(4);
    stats.yieldsPerMin = Math.round(ylog.length * 60 / Math.min(60, Math.max(clock, 30)));
    if (game.stats.sweeps !== lastSweep) { lastSweep = game.stats.sweeps; gapHist.push(stats.gap); if (gapHist.length > 8) gapHist.shift(); }
    stats.game = { ...GS, sweeps: game.stats.sweeps, gap: stats.gap, gapHistory: gapHist.slice(), expected: +tc.total.toFixed(1), travellerTarget: tTarget, yields: { ...ycount }, yieldsPerMin: stats.yieldsPerMin };
    if (jumped || Math.hypot(cam.x - pk.x, cam.z - pk.z) > 12 || cam.fx * pk.fx + cam.fz * pk.fz < 0.95 || Math.abs(hour - pk.hour) > 0.1) repickParked(hour);
    // moving vehicles, then parked cars and the auto stand on the same meshes
    for (const k of ['bus', 'shuttle', 'auto', 'car', 'rider']) M[k].n = 0;
    const count = {};
    for (const v of vehicles) {
      if (!v.alive) continue;
      count[v.k] = (count[v.k] || 0) + 1;
      if (!inView(v.x, v.z, v.half + 2)) continue;
      const m = M[v.K.mesh];
      if (m.n >= m.cap) continue;
      const i = put(m, v.x, v.y, v.z, v.yaw, v.pitch);
      setCol(m, i, v.col); setCol2(m, i, v.col2, v.kind);
    }
    for (const kind of ['car', 'auto']) {
      const m = M[kind];
      for (const s of shown[kind]) { if (m.n >= m.cap) break; const i = put(m, s.x, s.y, s.z, s.yaw); setCol(m, i, s.col); setCol2(m, i, WHITE, 0); }
    }
    for (const k of ['bus', 'shuttle', 'auto', 'car', 'rider']) flush(M[k]);
    stats.vehicles = count;
    stats.shown = Object.fromEntries(Object.entries(M).map(([k, m]) => [k, m.n]));
    let calls = 0, tris = 0;
    for (const m of Object.values(M)) if (m.n) { calls++; tris += m.n * m.tris; }
    stats.drawCalls = calls; stats.triangles = Math.round(tris);
    player.on = false; // collide() sets it again next frame
  }

  // keep the player out of vehicle bodies (moving ones, parked cars, the autos), and tell the drivers where they are
  function collide(pos, r = 0.4) {
    player.on = true; player.x = pos.x; player.z = pos.z;
    const push = (x, z, yaw, half, hw, top) => {
      if (pos.y > top + 0.3) return;
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw), dx = pos.x - x, dz = pos.z - z;
      const along = dx * fx + dz * fz, across = dx * -fz + dz * fx, h = hw + r;
      if (Math.abs(along) > half + r || Math.abs(across) > h) return;
      const outA = (along < 0 ? -(half + r) : half + r) - along, outC = (across < 0 ? -h : h) - across;
      if (Math.abs(outC) < Math.abs(outA)) { pos.x += -fz * outC; pos.z += fx * outC; } else { pos.x += fx * outA; pos.z += fz * outA; }
    };
    for (const v of vehicles) if (v.alive && Math.abs(v.x - pos.x) < 8 && Math.abs(v.z - pos.z) < 8 && v.k !== 'rider' && v.k !== 'grider') push(v.x, v.z, v.yaw, v.half, v.hw, v.y + (v.k === 'bus' ? 3.3 : 1.8));
    for (const s of shown.car) if (Math.abs(s.x - pos.x) < 5 && Math.abs(s.z - pos.z) < 5) push(s.x, s.z, s.yaw, 1.95, 0.84, s.y + 1.5);
    for (const s of shown.auto) if (Math.abs(s.x - pos.x) < 4 && Math.abs(s.z - pos.z) < 4) push(s.x, s.z, s.yaw, 1.3, 0.65, s.y + 1.8);
    // students: soft separation (the player takes 60 % of the overlap, a walking leader's kerb offset the rest)
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let i = hHead[hk(pos.x + a * PH, pos.z + b * PH)]; i >= 0; i = hNext[i]) {
      const p = people[i];
      if (!p.alive || Math.abs(p.x - pos.x) > 1 || Math.abs(p.z - pos.z) > 1) continue;
      const m = separate(pos.x, pos.z, 0.3, p.x, p.z, 0.28 * p.scale, 0.4);
      if (!m) continue;
      pos.x += m[0]; pos.z += m[1];
      if (p.lead < 0) p.lat = Math.max(-3, Math.min(3, p.lat + m[2] * p.uz - m[3] * p.ux)); // +lat is (uz, -ux)
    }
  }

  // debug: where the nearest vehicles of a kind are (for screenshots and bot tests)
  Object.defineProperty(stats, 'find', { enumerable: false, value: (k = 'bus') => k === 'people' ? people.filter(p => p.alive && p.stand <= 0).map(p => ({ x: +p.x.toFixed(1), z: +p.z.toFixed(1), ux: +p.ux.toFixed(2), uz: +p.uz.toFixed(2), dist: Math.round(Math.hypot(p.x - cam.x, p.z - cam.z)) })).sort((a, b) => a.dist - b.dist) : vehicles.filter(v => v.alive && v.k === k).map(v => ({ x: +v.x.toFixed(1), z: +v.z.toFixed(1), yaw: +v.yaw.toFixed(2), v: +v.v.toFixed(1), dist: Math.round(Math.hypot(v.x - cam.x, v.z - cam.z)) })).sort((a, b) => a.dist - b.dist) });
  Object.defineProperty(stats, 'slots', { enumerable: false, value: slots });
  // debug: where students are crossing or waiting at a kerb, the busiest links of the equilibrium
  Object.defineProperty(stats, 'crossings', { enumerable: false, value: () => people.filter(p => p.alive && p.lead < 0 && (p.crossing || p.hold)).map(p => ({ x: +p.x.toFixed(1), z: +p.z.toFixed(1), crossing: p.crossing, dist: Math.round(Math.hypot(p.x - cam.x, p.z - cam.z)) })).sort((a, b) => a.dist - b.dist) });
  Object.defineProperty(stats, 'busiest', { enumerable: false, value: (n = 5) => [...game.flow.keys()].sort((a, b) => game.flow[b] - game.flow[a]).slice(0, n).map(l => { const L = KG.links[l], [x, z] = mid(L.edges[L.edges.length >> 1]); return { x: Math.round(x), z: Math.round(z), flow: Math.round(game.flow[l]), slow: +(game.cost[l] / KG.G.t0[l]).toFixed(2) }; }) });
  Object.defineProperty(stats, 'places', { enumerable: false, value: placesOk });
  // debug: vehicles standing for students (given way to a crossing, or someone in the lane ahead)
  Object.defineProperty(stats, 'stopped', { enumerable: false, value: () => vehicles.filter(v => v.alive && v.v < 1 && ((v.stopAt && v.stopAt.t > 0) || pedBrake(v) < 1.5)).map(v => ({ k: v.k, x: +v.x.toFixed(1), z: +v.z.toFixed(1), ux: +v.ux.toFixed(2), uz: +v.uz.toFixed(2), gaveWay: !!(v.stopAt && v.stopAt.t > 0), dist: Math.round(Math.hypot(v.x - cam.x, v.z - cam.z)) })).sort((a, b) => a.dist - b.dist) });
  // debug: run the simulation for `sec` seconds without drawing (for screenshots); until(stats) stops it early
  Object.defineProperty(stats, 'sim', { enumerable: false, value: (sec = 10, until = null) => { for (let t = 0; t < sec; t += 1 / 30) { update(lastCam, 1 / 30, lastHour); if (until && until(stats)) return +t.toFixed(1); } return sec; } });
  Object.defineProperty(stats, 'placeDebug', { enumerable: false, value: () => tplaces.map(p => { let bd = 1e9, bp = -1; for (const e of grid.near(p.x, p.z, 150)) { if (!walk[e]) continue; const [x, z] = mid(e); const d = p.ring ? ringD(p.ring, x, z) : Math.hypot(x - p.x, z - p.z); if (d < bd) { bd = d; bp = walkPieces.comp[e]; } } return [p.kind, p.name.slice(0, 18), Math.round(p.x), Math.round(p.z), p.j, Math.round(bd), bp, bp >= 0 ? Math.round(walkPieces.sizes[bp]) : 0]; }) });
  return { group, update, collide, stats };
}

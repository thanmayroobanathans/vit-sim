// trees.js: the campus trees. Five species built as real trees, instanced, with three cross-faded detail tiers.
//
// Species (VIT Vellore, dry tropical): neem (the commonest: fine, dense oval crown), rain tree (wide umbrella),
// gulmohar (flat umbrella; some in scarlet flower, a few in yellow: the copper pods seen in campus photos), Ashoka
// (Polyalthia: a tall narrow column of hanging leaves, by buildings) and coconut palms (in rows along some roads). Each
// is grown once from a seed: a branching skeleton of tapered, bark-textured tubes with clumps of leaf cards.
//
// Leaves: alpha-tested cards cut from a leaf atlas that tools/bake_leaves.py draws leaf by leaf (data/tex/1024/
// leaves.webp, 1024x512, ~2.7 MB on the GPU with mips): sprigs of neem, rain tree, gulmohar and Ashoka leaves, gulmohar
// and copper-pod flowers, coconut leaflets, bark, and a tileable "crown from afar" of leaf balls (A = their height).
// Card normals blend the crown's ellipsoid with the clump's ball, so a crown shades as layered rounded masses, and the
// vertex colour darkens toward the crown's heart and underside (crown self-shadowing even without a shadow map).
// Each tree carries its own tint (a ratio to its species colour) and flowering state in its instance colour.
//
// Tiers: full (skeleton + leaf cards) near; simplified (limbs + one leaf-ball blob per branch) to mid range; one blob
// far, distances from the preset's `far` (trees-lod.js). Blobs are shaded with the atlas's crown tile in three
// projections: its ball heights bump the normal (sunlit tops, dark gaps, the cauliflower look of a canopy from above)
// and cut the silhouette ragged where the blob turns away. The vertex shader works out each tree's own fade from its
// distance and the fragment shader dithers neighbouring tiers with complementary masks, so trees never pop. Near and
// mid tiers are one InstancedMesh per species, refilled with the trees in range when the camera has moved a few
// metres; the far tier is one InstancedMesh per species per 250 m cell. Everything sways a little in the wind
// (grass.js WIND direction), leaves flutter.
//
// Shadows: the sun's depth pass (shadows.js) and Ultra's GTAO normal pass draw the scene with an override material,
// which knows nothing of leaf cut-outs, tiers or wind. So in any pass with an override the tree meshes draw nothing
// (onBeforeRender zeroes their count) and the `eye` mesh, drawn first, renders twin meshes (same geometry and instance
// buffers) with the trees' own depth or normal material instead: leaves cast leaf-shaped shadows into the crown and
// on the ground.
//
// Placement: where the data has data.canopy (tree tops found in a 1 m satellite canopy-height map by
// tools/add_satellite_layers.py), a tree stands at each top, scaled to its measured height, and nothing is made up;
// mapped woods still get clustered scatter around them (groves and clearings), parks only without the map. Then palms in rows along some roads and
// OSM natural=tree points (species by setting: by a road, by a building, open), keeping crowns apart. Nothing lands on paths, roads, water, pitches, paving or inside buildings. Beside paths
// the canopy is lifted above head height.
import * as THREE from 'three';
import { U, LIGHT, FOG } from './look.js';
import { WIND } from './grass.js';
import { toPts, inside, rng, hash, Grid, closest } from './geom.js';
import { SPECIES, SPACING, pickSpecies, lodRanges, tierRange, tierWindow, ATLAS, TILES, TILE, TILE_MEAN, tileUV, encodeTint } from './trees-lod.js';

const CELL = 250, MARGIN = 8; // MARGIN: camera travel (m) allowed between two refills of the instance lists
const LEAF = ['#4b7233', '#3c6131', '#5a8238', '#33562b', '#6f8a3e'];   // per species, sRGB (the baker's BASE)
const BARK = ['#4f453c', '#3f3832', '#7a7064', '#4a4038', '#8b8172'];
const SPECIES_TILE = [TILE.neem, TILE.rain, TILE.gulmohar, TILE.ashoka, TILE.palm];
const FLOWER_RED = new THREE.Color('#d8361a'), FLOWER_YELLOW = new THREE.Color('#e8b21e');
const UP = new THREE.Vector3(0, 1, 0);
const K = { BARK: 0, CARD: 1, BLOOM: 2, SHELL: 3 }; // what a vertex is (aKind.x); BLOOM: a card that flowers

// ---------------------------------------------------------------------------------------------------------------
// Geometry: a builder that collects non-indexed triangles with position, normal, colour, uv and aKind = (kind, tile).
// Bark carries its fissure contrast in the tile's fraction (8.55 = bark tile, contrast 0.55).
class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.uv = []; this.k = []; }
  vert(p, n, c, kind, tile, u = 0, v = 0) {
    this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.c.push(c[0], c[1], c[2]); this.uv.push(u, v); this.k.push(kind, tile);
  }
  geo(g, col, kind, tile, normal = null, uvf = null) { // add a three.js geometry; col(p) -> [r, g, b]; uvf(u, v) -> [u, v]
    g = g.index ? g.toNonIndexed() : g;
    const P = g.attributes.position, N = g.attributes.normal, T = g.attributes.uv, p = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      p.fromBufferAttribute(P, i); n.fromBufferAttribute(N, i);
      const [u, v] = uvf && T ? uvf(T.getX(i), T.getY(i)) : [0, 0];
      this.vert(p, normal ? normal(p, n) : n, col(p), kind, tile, u, v);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(this.k, 2));
    g.computeBoundingSphere();
    return g;
  }
}

const srgb = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
// tapered open tube from a to b, bark-mapped: the bark tile runs 1 m along the wood and 0.5 m around it (rings: the
// palm's trunk, tile turned so its fissures run round the trunk)
function tube(B, a, b, r0, r1, seg, col, contrast = 0.5, rings = false) {
  const d = b.clone().sub(a), len = d.length(), around = Math.max(1, Math.round(2 * Math.PI * r0 / 0.5));
  const shade = 0.9 + 0.2 * (Math.abs(Math.sin(a.x * 12.9898 + a.y * 78.233 + a.z * 37.719) * 43758.5453) % 1); // per limb
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, true).translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())).translate(a.x, a.y, a.z);
  B.geo(g, p => { const k = shade * (1 - 0.3 * Math.exp(-Math.max(p.y, 0) / 0.7)); return [col[0] * k, col[1] * k, col[2] * k]; },
    K.BARK, TILE.bark + Math.min(0.95, contrast), null, rings ? (u, v) => [u, v * len / 0.6] : (u, v) => [v * len, u * around]);
}
const perp = d => (Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).cross(d).normalize();
function tilt(dir, angle, az) { // dir turned by `angle` toward azimuth `az` around itself
  const t1 = perp(dir), t2 = dir.clone().cross(t1);
  return dir.clone().multiplyScalar(Math.cos(angle)).addScaledVector(t1, Math.sin(angle) * Math.cos(az)).addScaledVector(t2, Math.sin(angle) * Math.sin(az)).normalize();
}

// The crown's light model: normals and three painted mixes (multipliers of the leaf colour) from where a point sits
// in the crown's ellipsoid: dark cool heart (little light gets in), half-tone, warm sunlit rim.
const DARK = [0.3, 0.34, 0.36], MID = [0.78, 0.8, 0.78], LIGHTC = [1.12, 1.1, 1.0];
function crownShade(C, rx, ry) {
  const q = new THREE.Vector3();
  return {
    normal(p, clump, k = 0.45) { // crown ellipsoid blended with the clump's ball
      q.set((p.x - C.x) / (rx * rx), (p.y - C.y) / (ry * ry), (p.z - C.z) / (rx * rx)).normalize();
      return clump ? q.multiplyScalar(1 - k).addScaledVector(p.clone().sub(clump).normalize(), k).add(new THREE.Vector3(0, 0.12, 0)).normalize() : q.clone();
    },
    color(p, jitter = 0) { // darker toward the crown's heart and its underside
      const o = Math.hypot((p.x - C.x) / rx, (p.y - C.y) / ry, (p.z - C.z) / rx), h = (p.y - C.y) / ry;
      const t = Math.min(1, Math.max(0, 0.08 + 0.8 * THREE.MathUtils.smoothstep(o, 0.15, 1.0) + 0.2 * h + jitter));
      const [a, b, u] = t < 0.5 ? [DARK, MID, t * 2] : [MID, LIGHTC, t * 2 - 1];
      return [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * u);
    },
  };
}

// One leaf card: a quad facing `n`, its tile's top turned toward `up` (give or take `spin` radians).
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]], QUAD = [0, 1, 2, 0, 2, 3];
function card(B, c, n, s, up, shade, ball, kind, tile, r, spin = 1, k = 0.42) {
  let t1 = up.clone().addScaledVector(n, -up.dot(n));
  if (t1.lengthSq() < 0.05) t1 = perp(n);
  t1.normalize().applyAxisAngle(n, (r() - 0.5) * 2 * spin);
  const t2 = t1.clone().cross(n).normalize(), jit = (r() - 0.5) * 0.1;
  const P = CORNERS.map(([x, y]) => c.clone().addScaledVector(t2, x * s).addScaledVector(t1, y * s));
  for (const i of QUAD) B.vert(P[i], shade.normal(P[i], ball, k), shade.color(P[i], jit), kind, tile, (CORNERS[i][0] + 1) / 2, (CORNERS[i][1] + 1) / 2);
}

// A clump of cards around a twig end: spread over the clump's ball (a spiral, top-heavy: leaves face the light), each
// facing out give or take; every fifth sits deeper so the crown has no hollow heart.
function clump(B, at, rad, flat, n, size, shade, r, tile, bloom = 0) {
  for (let i = 0; i < n; i++) {
    const y = Math.max(-1, Math.min(1, 1 - 1.55 * (i + r() * 0.8) / n)), rr = Math.sqrt(1 - y * y), az = i * 2.39996 + r() * 0.8;
    const dir = new THREE.Vector3(Math.cos(az) * rr, y, Math.sin(az) * rr), inner = i % 5 === 4, d = rad * (inner ? 0.2 : 0.6);
    const c = at.clone().add(new THREE.Vector3(dir.x * d, dir.y * d * flat, dir.z * d));
    const nrm = dir.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.8)).normalize();
    card(B, c, nrm, size * (0.8 + r() * 0.4) * (inner ? 0.85 : 1), UP, shade, at, r() < bloom ? K.BLOOM : K.CARD, tile, r);
  }
}

// A leaf-ball blob (icosahedron) for the simplified tiers: crown normals, the same painted mixes, the species' tile
// (its mean colour; the crown tile gives it leaves).
function blob(B, at, rx, ry, shade, tile, r = null) {
  const g = new THREE.IcosahedronGeometry(1, 0);
  if (r) { const P = g.attributes.position; for (let i = 0; i < P.count; i++) P.setXYZ(i, P.getX(i) * (0.9 + r() * 0.2), P.getY(i), P.getZ(i) * (0.9 + r() * 0.2)); }
  g.scale(rx, ry, rx).translate(at.x, at.y, at.z);
  B.geo(g, p => shade.color(p), K.SHELL, tile, p => shade.normal(p, at, 0.5));
}

// Branching species: grow a skeleton, then dress each tier from it. clump: [ball radius, flatness]; cards per clump
// and their half size (m).
const BRANCHING = {
  neem: { h: 2.7, r: 0.22, lean: 0.07, taper: 0.62, levels: [[4, 0.72, 1.1, 0.12], [3, 0.55, 0.66, 0.18], [2, 0.6, 0.62, 0.12]],
    clump: [1.55, 0.8], cards: 12, size: 0.95, tile: TILE.neem, contrast: 0.6 },
  rain: { h: 2.5, r: 0.4, lean: 0.05, taper: 0.6, levels: [[5, 1.08, 2.0, 0], [3, 0.6, 0.58, 0.22], [2, 0.65, 0.58, 0.2]],
    clump: [2.0, 0.58], cards: 11, size: 1.15, tile: TILE.rain, contrast: 0.7 },
  gulmohar: { h: 2.4, r: 0.3, lean: 0.1, taper: 0.6, levels: [[4, 1.0, 1.55, 0], [3, 0.62, 0.62, 0.3], [2, 0.7, 0.6, 0.35]],
    clump: [1.7, 0.5], cards: 11, size: 1.05, tile: TILE.gulmohar, bloom: 0.45, contrast: 0.2 },
};
function skeleton(sp, r) {
  const tubes = [], tips = [];
  const grow = (p, dir, len, rad, lvl, g) => {
    const end = p.clone().addScaledVector(dir, len);
    tubes.push({ a: p, b: end, r0: rad, r1: rad * sp.taper, lvl });
    if (lvl === sp.levels.length) { tips.push({ p: end, g }); return; }
    const [n, spread, ratio, up] = sp.levels[lvl], az0 = r() * 6.28;
    for (let i = 0; i < n; i++) {
      const az = az0 + (i + (r() - 0.5) * 0.5) / n * Math.PI * 2;
      const d = tilt(dir, spread * (0.8 + r() * 0.4), az).lerp(UP, up).normalize();
      const at = lvl === 0 ? end : p.clone().lerp(end, 0.55 + r() * 0.45);
      grow(at, d, len * ratio * (0.8 + r() * 0.4), rad * sp.taper * 0.85, lvl + 1, lvl === 1 ? `${g}-${i}` : lvl === 0 ? `${i}` : g);
    }
  };
  grow(new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(sp.lean, 1, 0).normalize(), sp.h + 0.3, sp.r, 0, '');
  return { tubes, tips };
}
function crownOf(tips, rad, flat) {
  const box = new THREE.Box3();
  for (const t of tips) box.expandByPoint(t.p);
  const C = box.getCenter(new THREE.Vector3());
  let rx = 0; for (const t of tips) rx = Math.max(rx, Math.hypot(t.p.x - C.x, t.p.z - C.z));
  return { C, rx: rx + rad * 0.7, ry: (box.max.y - box.min.y) / 2 + rad * flat * 0.7 };
}
function branchingTree(sp, seed, bark) {
  const r = rng(seed), { tubes, tips } = skeleton(sp, r), [cr, flat] = sp.clump;
  for (const t of tips) t.p.y = Math.max(t.p.y, sp.h + 0.6); // no leaves below the trunk top: walk-under clearance
  const { C, rx, ry } = crownOf(tips, cr, flat), shade = crownShade(C, rx, ry);
  const tiers = [new Builder(), new Builder(), new Builder()];
  // full: every tube, a clump of leaf cards on every twig end
  for (const t of tubes) tube(tiers[0], t.a, t.b, t.r0, t.r1, [6, 5, 4, 3][t.lvl], bark, sp.contrast);
  for (const t of tips) clump(tiers[0], t.p.clone().add(new THREE.Vector3(0, cr * 0.15, 0)), cr * (0.85 + r() * 0.3), flat, sp.cards, sp.size, shade, r, sp.tile, sp.bloom || 0);
  // simplified: trunk and limbs, one leaf ball per branch
  for (const t of tubes) if (t.lvl <= 1) tube(tiers[1], t.a, t.b, t.r0, t.r1, t.lvl ? 3 : 5, bark, sp.contrast);
  const groups = new Map();
  for (const t of tips) { if (!groups.has(t.g)) groups.set(t.g, []); groups.get(t.g).push(t.p); }
  for (const ps of groups.values()) {
    const c = ps.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(ps.length);
    let e = 0; for (const p of ps) e = Math.max(e, Math.hypot(p.x - c.x, p.z - c.z));
    blob(tiers[1], c.add(new THREE.Vector3(0, cr * 0.15, 0)), e + cr * 1.0, (e * 0.5 + cr) * flat + 0.25, shade, sp.tile, r);
  }
  // far: trunk and one crown ball
  tube(tiers[2], new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, sp.h + 0.5, 0), sp.r, sp.r * 0.7, 3, bark, sp.contrast);
  blob(tiers[2], C, rx * 0.96, ry * 0.96, shade, sp.tile, r);
  return tiers.map(b => b.build());
}

// Ashoka (Polyalthia longifolia): a straight trunk with short drooping branches all the way up, a narrow column of
// hanging leaves (cards hung upright from each branch end).
function ashokaTree(seed, bark) {
  const r = rng(seed), H = 11.5, base = 1.7, N = 24, tiers = [new Builder(), new Builder(), new Builder()];
  const C = new THREE.Vector3(0, (base + H) / 2 + 0.3, 0), shade = crownShade(C, 1.75, (H - base) / 2 + 0.9);
  const pts = [[0, 0.22], [4, 0.17], [8, 0.11], [H, 0.03]].map(([y, rad]) => [new THREE.Vector3(0, y, 0), rad]);
  for (let i = 0; i < 3; i++) { tube(tiers[0], pts[i][0], pts[i + 1][0], pts[i][1], pts[i + 1][1], 5, bark, 0.5); tube(tiers[1], pts[i][0], pts[i + 1][0], pts[i][1], pts[i + 1][1], 4, bark, 0.5); }
  tube(tiers[2], pts[0][0], new THREE.Vector3(0, base + 1, 0), 0.22, 0.18, 3, bark, 0.5);
  const groups = [[], [], [], [], [], []];
  for (let i = 0; i < N; i++) {
    const f = (i + 0.5) / N, h = base + 0.3 + (H - base - 0.3) * f + (r() - 0.5) * 0.4, az = i * 2.39996;
    const reach = 1.25 * Math.pow(1 - f, 0.65) + 0.3, tip = new THREE.Vector3(Math.cos(az) * reach, h - 0.3, Math.sin(az) * reach);
    tube(tiers[0], new THREE.Vector3(0, h + 0.25, 0), tip, 0.06, 0.03, 3, bark, 0.3);
    for (let j = 0; j < 4; j++) {
      const a = az + (r() - 0.5) * 1.8, o = new THREE.Vector3(Math.cos(a), (r() - 0.5) * 0.4, Math.sin(a)).normalize();
      const c = tip.clone().addScaledVector(o, 0.15 + r() * 0.3).add(new THREE.Vector3(0, -0.3 - r() * 0.35, 0));
      card(tiers[0], c, o, 0.7 + (1 - f) * 0.25 + r() * 0.15, UP, shade, new THREE.Vector3(0, c.y, 0), K.CARD, TILE.ashoka, r, 0.3);
    }
    groups[Math.min(5, Math.floor(f * 6))].push(tip);
  }
  for (let j = 0; j < 3; j++) card(tiers[0], new THREE.Vector3(0, H - 0.2, 0), new THREE.Vector3(Math.cos(j * 2.1), 0.3, Math.sin(j * 2.1)).normalize(), 0.6, UP, shade, new THREE.Vector3(0, H - 1, 0), K.CARD, TILE.ashoka, r, 0.3);
  for (const g of groups) {
    const c = g.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(g.length);
    const f = (c.y - base) / (H - base);
    blob(tiers[1], new THREE.Vector3(c.x * 0.3, c.y - 0.3, c.z * 0.3), 1.3 * Math.pow(1 - f, 0.6) + 0.6, 1.45, shade, TILE.ashoka, r);
  }
  blob(tiers[2], C, 1.6, (H - base) / 2 + 0.8, shade, TILE.ashoka, r);
  return tiers.map(b => b.build());
}

// Coconut palm: a leaning, gently curved ringed trunk and a head of arched, drooping fronds: each half of a frond is a
// strip from the rachis down and out, textured with hanging leaflets (the palm tile repeats every 1.5 m along it).
function palmTree(seed, bark) {
  const r = rng(seed), H = 11, bend = 1.3, tiers = [new Builder(), new Builder(), new Builder()];
  const at = t => new THREE.Vector3(bend * t * t, H * t, 0);
  const top = at(1), shade = crownShade(top.clone().add(new THREE.Vector3(0, -0.8, 0)), 4.2, 2.4);
  for (const [b, segs, sides] of [[0, 6, 5], [1, 3, 4], [2, 2, 3]])
    for (let i = 0; i < segs; i++) tube(tiers[b], at(i / segs), at((i + 1) / segs), 0.2 - 0.06 * i / segs, 0.2 - 0.06 * (i + 1) / segs, sides, bark, 0.75, true);
  const fronds = Array.from({ length: 13 }, (_, i) => ({ az: (i + r() * 0.4) / 13 * Math.PI * 2, e0: 0.75 - r() * 0.75 - (i % 3) * 0.15, L: 4.2 + r() * 1.0, droop: 1.6 + r() * 0.6 }));
  const frond = (B, f, segs) => {
    const h = new THREE.Vector3(Math.cos(f.az), 0, Math.sin(f.az)), s = new THREE.Vector3(-h.z, 0, h.x);
    const c = [top.clone()], w = [], u = [0];
    for (let i = 1; i <= segs; i++) { const t = i / segs, e = f.e0 - f.droop * t * t; c.push(c[i - 1].clone().addScaledVector(h, Math.cos(e) * f.L / segs).addScaledVector(UP, Math.sin(e) * f.L / segs)); u.push(u[i - 1] + f.L / segs / 1.5); }
    for (let i = 0; i <= segs; i++) { const t = i / segs; w.push(0.9 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.15 + t)), 0.7)); }
    for (const side of [1, -1]) for (let i = 0; i < segs; i++) {
      const e0 = c[i].clone().addScaledVector(s, side * w[i]).addScaledVector(UP, -0.45 * w[i]), e1 = c[i + 1].clone().addScaledVector(s, side * w[i + 1]).addScaledVector(UP, -0.45 * w[i + 1]);
      const q = [c[i], c[i + 1], e1, e0], uv = [[u[i], 1], [u[i + 1], 1], [u[i + 1], 0], [u[i], 0]];
      for (const k of [0, 1, 3, 1, 2, 3]) B.vert(q[k], shade.normal(q[k], top, 0.3), shade.color(q[k], 0.05), K.CARD, TILE.palm, uv[k][0], uv[k][1]);
    }
  };
  for (const f of fronds) { frond(tiers[0], f, 7); frond(tiers[1], f, 4); }
  for (const f of fronds.filter((_, i) => i % 2 === 0)) frond(tiers[2], f, 2);
  const nut = srgb('#5d5a2a');
  for (let i = 0; i < 4; i++) tiers[0].geo(new THREE.IcosahedronGeometry(0.17, 0).translate(top.x + Math.cos(i * 1.6) * 0.3, top.y - 0.35, top.z + Math.sin(i * 1.6) * 0.3), () => nut, K.BARK, TILE.bark);
  return tiers.map(b => b.build());
}

// prototypes[species] = [full, simplified, far] geometries
function prototypes() {
  const bark = BARK.map(srgb);
  return [
    branchingTree(BRANCHING.neem, 11, bark[0]), branchingTree(BRANCHING.rain, 23, bark[1]),
    branchingTree(BRANCHING.gulmohar, 31, bark[2]), ashokaTree(47, bark[3]), palmTree(59, bark[4]),
  ];
}

// ---------------------------------------------------------------------------------------------------------------
// Materials. PASS 0: the colour pass; 1: depth only (sun shadow map); 2: view normals (GTAO's normal pass).
// One per tier: the tier's distance window drives each tree's dithered fade (see trees-lod.js), measured from uEye
// (the view camera, also in the sun's pass).
const T = { uEye: { value: new THREE.Vector3() }, uTime: { value: 0 }, uWind: { value: new THREE.Vector2(...WIND.dir).normalize() },
  uAtlas: { value: null }, uAtlasOn: { value: 0 }, uTiles: { value: TILES.map(t => new THREE.Vector4(...tileUV(t))) },
  uMean: { value: TILES.map(([n]) => new THREE.Vector3(...TILE_MEAN[n])) }, uFlowerRed: { value: FLOWER_RED }, uFlowerYellow: { value: FLOWER_YELLOW } };
const VERT = /* glsl */`
  attribute vec2 aKind;
  uniform vec4 uRange; uniform vec3 uEye; uniform float uTime; uniform vec2 uWind;
  varying vec3 vCol, vN, vWorld, vTex, vInfo; varying vec2 vFade, vUv;
  void main() {
    vec3 o = (modelMatrix * instanceMatrix[3]).xyz;
    float d = distance(o, uEye);
    vFade = vec2(uRange.z > 0.0 ? clamp((d - uRange.x) / uRange.z + 0.5, 0.0, 1.0) : 1.0, clamp((uRange.y - d) / uRange.w + 0.5, 0.0, 1.0));
    if (min(vFade.x, vFade.y) <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; } // not this tier: clipped
    vec3 ic = instanceColor; float fl = floor(ic.r * 0.5); ic.r -= 2.0 * fl; // flowering trees carry red + 2 (+4 yellow)
    float kind = aKind.x, tile = aKind.y;
    if (kind > 1.5 && kind < 2.5 && fl > 0.5) tile = fl > 1.5 ? ${TILE.copper}.0 : ${TILE.flame}.0;
    vInfo = vec3(kind, tile, fl);
    vCol = color * (kind > 0.5 ? ic : vec3(1.0));
    mat4 m = modelMatrix * instanceMatrix;
    vec4 wp = m * vec4(position, 1.0);
    vTex = wp.xyz; // texture space: before the wind, so leaves never swim
    // wind: the whole tree leans and rocks with slow gusts (more toward the top), leaf cards flutter
    float b = clamp(position.y / 10.0, 0.0, 1.6); b *= b;
    float ph = dot(o.xz, vec2(0.071, 0.053));
    float gust = 0.5 + 0.5 * sin(uTime * 0.55 + ph) * sin(uTime * 0.23 + ph * 1.7);
    wp.xz += uWind * b * (0.05 + 0.14 * gust + 0.04 * sin(uTime * 1.9 + ph * 3.0));
    vN = normalize(mat3(m) * normal);
    if (kind > 0.5 && kind < 2.5) wp.xyz += vN * (0.035 * min(b * 3.0, 1.0) * (0.4 + gust) * sin(uTime * 4.7 + dot(wp.xyz, vec3(1.3, 0.9, 1.7))));
    vWorld = wp.xyz; vUv = uv;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const FRAG_COMMON = /* glsl */`
  uniform sampler2D uAtlas; uniform float uAtlasOn; uniform vec4 uTiles[${TILES.length}]; uniform vec3 uMean[${TILES.length}];
  varying vec3 vCol, vN, vWorld, vTex, vInfo; varying vec2 vFade, vUv;
  float ign() { return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); } // interleaved gradient noise
  // a tile of the atlas at local uv (wrapping tiles repeat), with explicit gradients so the wrap never shows a seam
  vec4 atlas(int t, vec2 uv, vec2 gx, vec2 gy) {
    vec4 r = uTiles[t];
    vec2 h = 0.5 / (r.zw * vec2(${ATLAS.w}.0, ${ATLAS.h}.0)), f = clamp(t >= ${TILE.canopy} ? fract(uv) : uv, h, 1.0 - h);
    return textureGrad(uAtlas, r.xy + f * r.zw, gx * r.zw, gy * r.zw);
  }
  // alpha, raised as the texture is minified (box-filtered mips thin out alpha-tested leaves)
  float cover(int t, vec2 gx, vec2 gy, float a) {
    vec2 s = uTiles[t].zw * vec2(${ATLAS.w}.0, ${ATLAS.h}.0), dx = gx * s, dy = gy * s;
    return a * (1.0 + 0.25 * clamp(0.5 * log2(max(dot(dx, dx), dot(dy, dy))), 0.0, 6.0));
  }
  // the crown tile in three projections (shells): rgb grey multiplier, a = ball height
  vec4 crownTex(vec3 n, vec3 px, vec3 py) {
    vec3 w = pow(abs(n), vec3(4.0)); w /= dot(w, vec3(1.0));
    vec3 q = vTex / 4.5, qx = px / 4.5, qy = py / 4.5;
    return atlas(${TILE.canopy}, q.zy, qx.zy, qy.zy) * w.x + atlas(${TILE.canopy}, q.xz, qx.xz, qy.xz) * w.y + atlas(${TILE.canopy}, q.xy, qx.xy, qy.xy) * w.z;
  }`;
const FRAG_COLOR = /* glsl */`${LIGHT}${FOG}${FRAG_COMMON}
  uniform vec3 uFlowerRed, uFlowerYellow;
  void main() {
    float g = ign();
    if (g >= vFade.y || g < 1.0 - vFade.x) discard; // complementary masks: the next tier fills exactly these pixels
    int kind = int(vInfo.x + 0.5), tile = int(vInfo.y + 0.01);
    vec2 gx = dFdx(vUv), gy = dFdy(vUv); vec3 px = dFdx(vTex), py = dFdy(vTex);
    vec3 v = vWorld - cameraPosition; float dist = length(v); vec3 vd = v / max(dist, 1e-3);
    vec3 n = normalize(vN), alb = vCol; float leaf = 0.0, lift = 0.12;
    if (kind == 0) { // bark: fissures, deeper on rough species
      float b = uAtlasOn > 0.5 ? atlas(${TILE.bark}, vUv, gx, gy).g * 2.0 : 1.0;
      alb *= mix(1.0, b, fract(vInfo.y) + 0.05);
    } else if (kind <= 2) { // leaf card
      vec4 t = uAtlasOn > 0.5 ? atlas(tile, vUv, gx, gy) : vec4(uMean[tile], step(length(vUv - 0.5), 0.42));
      if (cover(tile, gx, gy, t.a) < 0.5 || dist < 0.8 + 1.4 * g) discard; // leaf cut-out; leaves at the lens dissolve
      alb *= t.rgb; leaf = 1.0; lift = 0.3;
      if (!gl_FrontFacing) alb *= vec3(1.06, 1.08, 1.0); // the paler underside
    } else { // leaf-ball blob
      vec4 c = uAtlasOn > 0.5 ? crownTex(n, px, py) : vec4(0.5, 0.5, 0.5, 0.65);
      float h = clamp((c.a - 0.15) / 0.85, 0.0, 1.0);
      if (abs(dot(n, vd)) < 0.5 * (1.0 - h) - 0.04 || dist < 0.8 + 1.4 * g) discard; // a ragged silhouette
      alb *= uMean[tile] * c.g * 2.0;
      if (vInfo.z > 0.5) { // in flower: whole balls of the upper crown turn
        float fm = smoothstep(0.56, 0.74, atlas(${TILE.canopy}, vTex.xz / 11.0 + 0.37, px.xz / 11.0, py.xz / 11.0).a) * smoothstep(-0.3, 0.3, n.y) * step(0.3, h);
        alb = mix(alb, (vInfo.z > 1.5 ? uFlowerYellow : uFlowerRed) * vCol * c.g * 2.0, fm * 0.8);
      }
      // the balls' height bumps the normal (screen-space surface gradient): sunlit tops, shaded gaps
      float hb = h * 0.5 * (1.0 - smoothstep(120.0, 450.0, dist));
      float dhx = dFdx(hb), dhy = dFdy(hb);
      vec3 r1 = cross(py, n), r2 = cross(n, px); float det = dot(px, r1);
      n = normalize(abs(det) * n - sign(det) * (dhx * r1 + dhy * r2));
      leaf = 0.6; lift = 0.3;
    }
    if (uRealism > 0.5 && leaf > 0.0) n = normalize(mix(n, normalize(vec3(n.x, abs(n.y) + 0.5, n.z)), 0.25));
    float sh = shadowAt(vWorld + normalize(vN) * lift);
    gGloss = (tile == ${TILE.rain} || tile == ${TILE.ashoka} || tile == ${TILE.palm}) && leaf > 0.5 ? 0.1 : 0.0; // waxy leaves
    vec3 col = twoTone(alb, n, sh);
    float back = pow(max(dot(vd, uSunDir), 0.0), 3.0); // thin leaves glow against the sun
    col += alb * uSunTint * vec3(1.0, 0.95, 0.6) * (0.6 * back * sh * leaf);
    gl_FragColor = vec4(fog(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }`;
const FRAG_CAST = /* glsl */`${FRAG_COMMON}
  #include <packing>
  void main() {
    float g = ign();
    if (g >= vFade.y || g < 1.0 - vFade.x) discard;
    int kind = int(vInfo.x + 0.5), tile = int(vInfo.y + 0.01);
    if ((kind == 1 || kind == 2) && uAtlasOn > 0.5) {
      vec2 gx = dFdx(vUv), gy = dFdy(vUv);
      if (cover(tile, gx, gy, atlas(tile, vUv, gx, gy).a) < 0.5) discard;
    }
    #if PASS == 2
    gl_FragColor = vec4(packNormalToRGB(normalize((viewMatrix * vec4(normalize(vN), 0.0)).xyz)), 1.0);
    #else
    gl_FragColor = vec4(1.0);
    #endif
  }`;
function treeMaterial([lo, hi, bLo, bHi], pass = 0) {
  return new THREE.ShaderMaterial({
    uniforms: { ...(pass ? {} : U), ...T, uRange: { value: new THREE.Vector4(lo, hi, bLo, bHi) } },
    defines: { PASS: pass }, vertexColors: true, side: THREE.DoubleSide, colorWrite: pass !== 1,
    vertexShader: VERT, fragmentShader: pass ? FRAG_CAST : FRAG_COLOR,
  });
}

// ---------------------------------------------------------------------------------------------------------------
// trunk radius at the foot per species at scale 1 (the models' bark tubes: neem, rain, gulmohar, ashoka, palm)
const TRUNK = [0.22, 0.4, 0.3, 0.22, 0.2];
export function buildTrees(data, heightAt, buildings, ground, far = 1600, colliders = null) { // far: draw distance (quality preset); colliders.js: every trunk blocks
  const R = lodRanges(far), ranges = [0, 1, 2].map(k => tierRange(k, R)), r = rng(42);
  const inBuilding = (x, z) => buildings.grid.at(x, z).some(b => inside(b.rings, x, z));
  const free = (x, z) => !ground.blocked(x, z) && ![[0, 0], [2.5, 0], [-2.5, 0], [0, 2.5], [0, -2.5]].some(([a, b]) => inBuilding(x + a, z + b));
  const nearBuilding = (x, z, d) => [0, 1, 2, 3, 4, 5, 6, 7].some(k => inBuilding(x + Math.cos(k * 0.785) * d, z + Math.sin(k * 0.785) * d));
  // path segments in a grid: distance from a point to the nearest path edge (Infinity past ~12 m)
  const segs = new Grid(32);
  for (const p of data.paths) for (let i = 2; i < p.p.length; i += 2) {
    const s = [p.p[i - 2], p.p[i - 1], p.p[i], p.p[i + 1], p.w, p.k === 'road'];
    segs.add(s, Math.min(s[0], s[2]) - 12, Math.min(s[1], s[3]) - 12, Math.max(s[0], s[2]) + 12, Math.max(s[1], s[3]) + 12);
  }
  const pathDist = (x, z, roads) => { let d = Infinity; for (const s of segs.at(x, z)) if (!roads || s[5]) d = Math.min(d, Math.sqrt(closest(x, z, s[0], s[1], s[2], s[3])[2]) - s[4] / 2); return d; };

  // planting: crowns keep their spacing; neighbours in a 45 m patch mostly share a species (groves)
  const taken = new Grid(16), trees = [];
  const plant = (x, z, k, force = false, h = 0) => { // h: measured height (m), from the canopy map
    const sc = 0.8 + r() * 0.4, s = SPACING[k] * sc;
    if (!force && taken.at(x, z).some(t => (t.x - x) ** 2 + (t.z - z) ** 2 < (t.s + s) ** 2)) return;
    trees.push({ x, z, k, sc, h }); taken.add({ x, z, s }, x - s - 5.5, z - s - 5.5, x + s + 5.5, z + s + 5.5);
  };
  const roll = (x, z) => r() < 0.7 ? hash(`${Math.floor(x / 45)},${Math.floor(z / 45)}`) : r();
  const setting = (x, z) => pathDist(x, z, true) < 6 ? 'road' : nearBuilding(x, z, 9) ? 'building' : 'open';

  // the satellite's trees first: every tree top, scaled to its height (tall wide crowns lean to rain trees)
  const real = data.canopy || [];
  for (let i = 0; i < real.length; i += 3) {
    const x = real[i], z = real[i + 1], h = real[i + 2];
    if (inBuilding(x, z) || pathDist(x, z, false) < 1) continue; // no trunks on roofs, roads or paths
    plant(x, z, h > 13 && r() < 0.5 ? 1 : pickSpecies(setting(x, z), roll(x, z)), true, h);
  }

  // palms in rows along some roads
  data.paths.forEach((p, i) => {
    if (p.k !== 'road' || hash(`palm${i}`) > 0.12) return;
    const side = hash(`side${i}`) < 0.5 ? 1 : -1, off = p.w / 2 + 2.6;
    for (let j = 2; j < p.p.length; j += 2) {
      const ax = p.p[j - 2], az = p.p[j - 1], dx = p.p[j] - ax, dz = p.p[j + 1] - az, L = Math.hypot(dx, dz);
      for (let t = 4 + r() * 4; t < L; t += 12 + r() * 4) {
        const x = ax + dx * t / L - dz / L * off * side, z = az + dz * t / L + dx / L * off * side;
        if (free(x, z)) plant(x, z, 4);
      }
    }
  });
  // mapped trees: species by setting (where the canopy map has placed trees, only where there is room)
  for (let i = 0; i < data.trees.length; i += 2) {
    const x = data.trees[i], z = data.trees[i + 1];
    if (inBuilding(x, z)) continue;
    plant(x, z, pickSpecies(setting(x, z), roll(x, z)), !real.length);
  }
  // woods and parks: clustered scatter (jittered grid kept where a low-frequency field is high: groves, clearings)
  const ph = [r() * 6.3, r() * 6.3, r() * 6.3];
  const grove = (x, z) => (Math.sin(x / 37 + ph[0]) + Math.sin(z / 29 + ph[1]) + Math.sin((x + z) / 53 + ph[2])) / 3;
  const scatter = (ring, step, keep, setting) => {
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of ring[0]) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    for (let x = x0; x < x1; x += step) for (let z = z0; z < z1; z += step) {
      const px = x + r() * step, pz = z + r() * step;
      if (grove(px, pz) + r() * 0.5 < keep || !inside(ring, px, pz) || !free(px, pz)) continue;
      plant(px, pz, pickSpecies(setting, roll(px, pz)));
    }
  };
  for (const a of data.areas) { // with the canopy map: only mapped woods (people traced them from imagery too)
    if (a.k === 'wood') scatter(a.rings.map(toPts), 6, -0.35, 'wood');
    else if (!real.length && (a.k === 'park' || (a.k === 'grass' && data.trees.length === 0))) scatter(a.rings.map(toPts), 12, 0.25, 'park');
  }

  const protos = prototypes();
  const tall = protos.map(p => { p[0].computeBoundingBox(); return p[0].boundingBox.max.y; }); // each species' model height
  // per-tree transform and colour, packed
  const N = trees.length, mats = new Float32Array(N * 16), cols = new Float32Array(N * 3), pos = new Float32Array(N * 3);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color(), hsl = {}, leaf = LEAF.map(h => new THREE.Color(h));
  trees.forEach((t, i) => {
    const lift = t.k < 3 && pathDist(t.x, t.z, false) < 4.5; // beside a path: canopy above head height
    const sc = t.h ? Math.min(1.9, Math.max(0.7, t.h / tall[t.k])) : t.sc; // the canopy map reads young trees low: at least 70 % size
    const s = lift ? Math.max(sc, 1) : sc, sy = s * (0.92 + r() * 0.18) * (lift ? 1.15 : 1), y = heightAt(t.x, t.z) - 0.1;
    q.setFromAxisAngle(UP, r() * Math.PI * 2);
    m4.compose(new THREE.Vector3(t.x, y, t.z), q, new THREE.Vector3(s, sy, s)).toArray(mats, i * 16);
    pos.set([t.x, y, t.z], i * 3); // the instance origin: the shader measures the same distance
    colliders?.circle({ x: t.x, z: t.z, r: TRUNK[t.k] * s * 1.05, y0: y - 1, tag: 'tree' }); // the trunk only: crowns are walked under
    // hue: cool blue-greens, a few warmer, never yellow (hue >= 0.25); value and saturation per tree. Stored as a
    // ratio to the species colour (the leaf atlas holds the colour itself).
    const L = leaf[t.k]; L.getHSL(hsl);
    const warm = r() < 0.15;
    col.setHSL(Math.max(0.25, hsl.h + (warm ? -0.03 : 0.01) + (r() - 0.5) * 0.04), hsl.s * (0.85 + r() * 0.25), hsl.l * (0.82 + r() * 0.34), THREE.LinearSRGBColorSpace);
    const bloom = t.k !== 2 ? 0 : r() < 0.22 ? 1 : r() < 0.15 ? 2 : 0; // gulmohars in scarlet flower; a few yellow (copper pod)
    cols.set(encodeTint([col.r / L.r, col.g / L.g, col.b / L.b], bloom), i * 3);
  });

  // cells (for the far tier) and species lists
  const cellMap = new Map();
  trees.forEach((t, i) => {
    const key = `${Math.floor(t.x / CELL)},${Math.floor(t.z / CELL)}`;
    let c = cellMap.get(key);
    if (!c) cellMap.set(key, c = { box: new THREE.Box3(), lists: SPECIES.map(() => []) });
    c.lists[t.k].push(i); c.box.expandByPoint(new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
  });
  const cells = [...cellMap.values()];
  const materials = ranges.map(rg => treeMaterial(rg, 0)), casts = [1, 2].map(p => ranges.map(rg => treeMaterial(rg, p)));
  const group = new THREE.Group(), casters = new THREE.Scene(), twins = [];
  group.name = 'trees';
  const counts = SPECIES.map((_, k) => trees.filter(t => t.k === k).length);
  const make = (k, tier, n) => {
    const m = new THREE.InstancedMesh(protos[k][tier], materials[tier], n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.visible = false; group.add(m);
    // its twin for override passes: same geometry and instance buffers, the trees' own depth/normal material
    const tw = new THREE.InstancedMesh(protos[k][tier], casts[0][tier], 1);
    tw.instanceMatrix = m.instanceMatrix; tw.instanceColor = m.instanceColor; tw.count = 0;
    casters.add(tw); twins.push({ m, tw, tier });
    let held = -1;
    m.onBeforeRender = (rr, scene) => { if (scene.overrideMaterial) { held = m.count; m.count = 0; } };
    m.onAfterRender = () => { if (held >= 0) { m.count = held; held = -1; } };
    return m;
  };
  // near and mid: one mesh per species, refilled with the trees in range and in view (see `eye` below)
  const live = [];
  for (const tier of [0, 1]) SPECIES.forEach((_, k) => { if (counts[k]) live.push({ mesh: make(k, tier, counts[k]), k, win: tierWindow(ranges[tier], MARGIN) }); });
  for (const e of live) e.mesh.frustumCulled = false; // their lists are culled by hand
  // far: one mesh per species per cell, frustum-culled by three.js
  const farWin = tierWindow(ranges[2], MARGIN);
  for (const c of cells) c.far = c.lists.map((list, k) => {
    if (!list.length) return null;
    const e = { mesh: make(k, 2, list.length), list, full: true };
    fill(e, list); e.mesh.computeBoundingSphere();
    return e;
  });
  for (const { m, tw } of twins) { tw.frustumCulled = m.frustumCulled; tw.boundingSphere = m.boundingSphere; }

  function fill(e, list, keep = null, base = 0) { // copy the trees of `list` that pass keep(i) into e.mesh, from `base`
    const m = e.mesh, M = m.instanceMatrix.array, C = m.instanceColor.array;
    let n = base;
    for (const i of list) {
      if (keep && !keep(i)) continue;
      for (let j = 0; j < 16; j++) M[n * 16 + j] = mats[i * 16 + j];
      for (let j = 0; j < 3; j++) C[n * 3 + j] = cols[i * 3 + j];
      n++;
    }
    m.count = n; m.visible = n > 0;
  }
  const flush = m => {
    for (const a of [m.instanceMatrix, m.instanceColor]) { a.clearUpdateRanges(); a.addUpdateRange(0, m.count * a.itemSize); a.needsUpdate = true; }
  };
  const dist = (i, p) => Math.hypot(pos[i * 3] - p.x, pos[i * 3 + 1] - p.y, pos[i * 3 + 2] - p.z);
  const span = (c, p) => [c.box.distanceToPoint(p), Math.max(...[0, 1, 2, 3, 4, 5, 6, 7].map(j => Math.hypot((j & 1 ? c.box.max.x : c.box.min.x) - p.x, (j & 2 ? c.box.max.y : c.box.min.y) - p.y, (j & 4 ? c.box.max.z : c.box.min.z) - p.z)))];

  const stats = { trees: N, species: Object.fromEntries(SPECIES.map((s, k) => [s, counts[k]])),
    trianglesPerTree: Object.fromEntries(SPECIES.map((s, k) => [s, protos[k].map(g => g.attributes.position.count / 3)])),
    ranges: { near: +R.near.toFixed(1), mid: +R.mid.toFixed(1), far }, drawCalls: 0, instances: [0, 0, 0], triangles: 0,
    atlas: { file: ATLAS.file, loaded: false, gpuKB: Math.round(ATLAS.w * ATLAS.h * 4 * 4 / 3 / 1024) } };
  Object.defineProperty(stats, 'group', { value: group }); // for the toolkit: hide the trees to measure their cost
  Object.defineProperty(stats, 'near', { value: (x, z, n = 1) => trees.map((t, i) => ({ x: t.x, z: t.z, species: SPECIES[t.k], y: pos[i * 3 + 1], h: tall[t.k] * mats[i * 16 + 5], d: Math.hypot(t.x - x, t.z - z) })).sort((a, b) => a.d - b.d).slice(0, n) });
  const count = () => { // what is submitted now (far cells before frustum culling)
    let calls = 0, tris = 0; const inst = [0, 0, 0];
    for (const m of group.children) if (m.visible && m.isInstancedMesh) { calls++; const t = protos.findIndex(p => p.includes(m.geometry)), tier = protos[t].indexOf(m.geometry); inst[tier] += m.count; tris += m.count * m.geometry.attributes.position.count / 3; }
    Object.assign(stats, { drawCalls: calls, instances: inst, triangles: tris });
  };

  // the leaf atlas (until it arrives, cards are round leaf-coloured clumps and blobs plain)
  new THREE.TextureLoader().load(`data/tex/${ATLAS.file}`, t => {
    t.colorSpace = THREE.SRGBColorSpace; T.uAtlas.value = t; T.uAtlasOn.value = 1; stats.atlas.loaded = true;
  }, undefined, e => console.warn('tree leaf atlas unavailable', e));

  // Near and mid lists need the view direction, which update() does not get: an empty mesh drawn first in the main
  // pass (renderOrder) refills them from its camera when it has moved MARGIN / 2 or turned TURN. A tree is kept when
  // it is in range and inside the view cone widened by TURN and a crown radius, or within 30 m (its shadow may fall
  // into view). In an override pass (sun shadows, GTAO normals) it draws the twins instead (see the top of the file).
  const TURN = 0.14, eye = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  eye.frustumCulled = false; eye.renderOrder = -1e9; group.add(eye);
  const eyePos = new THREE.Vector3(Infinity, 0, 0), eyeFwd = new THREE.Vector3(), p = new THREE.Vector3(), f = new THREE.Vector3();
  eye.onBeforeRender = (renderer, scene, camera) => {
    const ov = scene.overrideMaterial;
    if (ov) {
      const set = casts[ov.colorWrite === false ? 0 : 1];
      for (const { m, tw, tier } of twins) { tw.count = m.count; tw.visible = m.visible && m.count > 0; tw.material = set[tier]; }
      const auto = renderer.autoClear; renderer.autoClear = false;
      renderer.render(casters, camera);
      renderer.autoClear = auto;
      return;
    }
    if (!camera.isPerspectiveCamera) return;
    p.setFromMatrixPosition(camera.matrixWorld); camera.getWorldDirection(f);
    if (eyePos.distanceToSquared(p) < (MARGIN / 2) ** 2 && f.dot(eyeFwd) > Math.cos(TURN)) return;
    eyePos.copy(p); eyeFwd.copy(f);
    const cosA = Math.cos(Math.min(Math.PI / 2, Math.atan(Math.tan(camera.fov * Math.PI / 360) * Math.hypot(1, camera.aspect)) + TURN * 1.3));
    const spans = cells.map(c => span(c, p));
    for (const e of live) {
      let n = 0;
      const keep = i => {
        const d = dist(i, p);
        if (d < e.win[0] || d > e.win[1]) return false;
        return d < 30 || (pos[i * 3] - p.x) * f.x + (pos[i * 3 + 1] - p.y) * f.y + (pos[i * 3 + 2] - p.z) * f.z > d * cosA - 14;
      };
      cells.forEach((c, j) => { if (spans[j][0] <= e.win[1] && spans[j][1] >= e.win[0] && c.lists[e.k].length) { fill(e, c.lists[e.k], keep, n); n = e.mesh.count; } });
      e.mesh.count = n; e.mesh.visible = n > 0; flush(e.mesh);
    }
    count();
  };

  // far cells: hidden past the draw distance or wholly inside the mid range, refilled where they straddle the mid edge
  const last = new THREE.Vector3(Infinity, 0, 0), t0 = performance.now();
  function update(cam) {
    T.uEye.value.copy(cam); T.uTime.value = ((performance.now() - t0) / 1000) % 3600;
    if (last.distanceToSquared(cam) < (MARGIN / 2) ** 2) return;
    last.copy(cam);
    for (const c of cells) {
      const [d0, d1] = span(c, cam);
      for (const e of c.far) {
        if (!e) continue;
        if (d1 < farWin[0] || d0 > farWin[1]) e.mesh.visible = false;
        else if (d0 >= farWin[0] && d1 <= farWin[1]) { if (!e.full) { fill(e, e.list); flush(e.mesh); e.full = true; } else e.mesh.visible = true; }
        else { fill(e, e.list, i => { const d = dist(i, cam); return d >= farWin[0] && d <= farWin[1]; }); flush(e.mesh); e.full = false; }
      }
    }
    count();
  }
  return { group, update, stats };
}

// trees.js: the campus trees. Five species built as real trees, instanced, with three cross-faded detail tiers.
//
// Species (VIT Vellore, dry tropical): neem (the commonest: fine, dense oval crown), rain tree (wide umbrella),
// gulmohar (flat umbrella; some in orange-red flower), Ashoka (Polyalthia: a tall narrow column, by buildings) and
// coconut palms (in rows along some roads). Each is grown once from a seed: a branching skeleton of tapered tubes,
// with clumps of lobed leaf cards on the outer twigs, so crowns read as layered rounded masses with branches showing.
//
// Light model, the same in every tier: leaf normals blend the crown's ellipsoid with the clump's own ball (rounded
// masses, no flat cards), and vertex colour paints three mixes (cool dark heart, half-tone, warm light rim) by how
// far a leaf sits from the crown's heart. Each tree gets its own hue and value (cool blue-greens to a few warmer, never
// yellow); thin leaves glow a little when backlit. Shading is the shared twoTone() with sun shadows and fog.
//
// Tiers: full mesh near, simplified (limbs + one blob per branch) to mid range, one blob far, distances from the
// preset's `far` (trees-lod.js). The vertex shader works out each tree's own fade from its distance and the fragment
// shader dithers neighbouring tiers with complementary masks, so trees never pop. Near and mid tiers are one
// InstancedMesh per species, refilled with the trees in range when the camera has moved a few metres; the far tier is
// one InstancedMesh per species per 250 m cell (frustum-culled, refilled only where a cell straddles the mid edge).
// All tiers are opaque geometry, so they cast into the sun depth map as they are.
//
// Placement: where the data has data.canopy (tree tops found in a 1 m satellite canopy-height map by
// tools/add_satellite_layers.py), a tree stands at each top, scaled to its measured height, and nothing is made up;
// mapped woods still get clustered scatter around them (groves and clearings), parks only without the map. Then palms in rows along some roads and
// OSM natural=tree points (species by setting: by a road, by a building, open), keeping crowns apart. Nothing lands on paths, roads, water, pitches, paving or inside buildings. Beside paths
// the canopy is lifted above head height.
import * as THREE from 'three';
import { U, LIGHT, FOG, DETAIL } from './look.js';
import { toPts, inside, rng, hash, Grid, closest } from './geom.js';
import { SPECIES, SPACING, pickSpecies, lodRanges, tierRange, tierWindow } from './trees-lod.js';

const CELL = 250, MARGIN = 8; // MARGIN: camera travel (m) allowed between two refills of the instance lists
const LEAF = ['#3d6a34', '#355d33', '#477236', '#2f5430', '#557a3a'];   // per species, sRGB
const BARK = ['#4f453c', '#544a41', '#7a7064', '#4a4038', '#8b8172'];
const FLOWER = new THREE.Color('#e5512a');
const UP = new THREE.Vector3(0, 1, 0);

// ---------------------------------------------------------------------------------------------------------------
// Geometry: a builder that collects non-indexed triangles with position, normal, colour and aTint
// (aTint 0: bark, keeps its colour; 1: leaf, takes the tree's colour; 2: leaf that turns to flower on flowering trees)
class Builder {
  constructor() { this.p = []; this.n = []; this.c = []; this.t = []; }
  vert(p, n, c, t) { this.p.push(p.x, p.y, p.z); this.n.push(n.x, n.y, n.z); this.c.push(c[0], c[1], c[2]); this.t.push(t); }
  geo(g, col, tint, normal = null) { // add a three.js geometry; col(p) -> [r, g, b]; normal(p, n) -> n
    g = g.index ? g.toNonIndexed() : g;
    const P = g.attributes.position, N = g.attributes.normal, p = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) {
      p.fromBufferAttribute(P, i); n.fromBufferAttribute(N, i);
      this.vert(p, normal ? normal(p, n) : n, col(p), tint);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('aTint', new THREE.Float32BufferAttribute(this.t, 1));
    g.computeBoundingSphere();
    return g;
  }
}

const srgb = hex => { const c = new THREE.Color(hex); return [c.r, c.g, c.b]; };
function tube(B, a, b, r0, r1, seg, col) { // tapered open tube from a to b
  const d = b.clone().sub(a), len = d.length();
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1, true).translate(0, len / 2, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, d.normalize())).translate(a.x, a.y, a.z);
  B.geo(g, () => col, 0);
}
const perp = d => (Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0)).cross(d).normalize();
function tilt(dir, angle, az) { // dir turned by `angle` toward azimuth `az` around itself
  const t1 = perp(dir), t2 = dir.clone().cross(t1);
  return dir.clone().multiplyScalar(Math.cos(angle)).addScaledVector(t1, Math.sin(angle) * Math.cos(az)).addScaledVector(t2, Math.sin(angle) * Math.sin(az)).normalize();
}

// The crown's light model: normals and three painted mixes from where a point sits in the crown's ellipsoid.
const DARK = [0.44, 0.52, 0.58], MID = [0.78, 0.82, 0.8], LIGHTC = [1.1, 1.07, 0.93];
function crownShade(C, rx, ry) {
  const q = new THREE.Vector3();
  return {
    normal(p, clump, k = 0.45) { // crown ellipsoid blended with the clump's ball
      q.set((p.x - C.x) / (rx * rx), (p.y - C.y) / (ry * ry), (p.z - C.z) / (rx * rx)).normalize();
      return clump ? q.multiplyScalar(1 - k).addScaledVector(p.clone().sub(clump).normalize(), k).add(new THREE.Vector3(0, 0.12, 0)).normalize() : q.clone();
    },
    color(p, jitter = 0) { // darker toward the crown's heart and its underside
      const o = Math.hypot((p.x - C.x) / rx, (p.y - C.y) / ry, (p.z - C.z) / rx), h = (p.y - C.y) / ry;
      const t = Math.min(1, Math.max(0, 0.15 + 0.75 * THREE.MathUtils.smoothstep(o, 0.2, 1.0) + 0.2 * h + jitter));
      const [a, b, u] = t < 0.5 ? [DARK, MID, t * 2] : [MID, LIGHTC, t * 2 - 1];
      return [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * u);
    },
  };
}

// One lobed leaf card (7 triangles), cupped outward, wound to face the sky so it always casts into the sun map.
const LOBES = [1, 0.62, 0.92, 0.58, 1, 0.66, 0.86];
function card(B, c, nrm, rad, shade, clump, tint, jitter, r) {
  const t1 = perp(nrm), t2 = nrm.clone().cross(t1), rot = r() * 6.28;
  const mid = c.clone().addScaledVector(nrm, rad * 0.22);
  const rim = LOBES.map((k, i) => { const a = rot + i / LOBES.length * Math.PI * 2; return c.clone().addScaledVector(t1, Math.cos(a) * rad * k).addScaledVector(t2, Math.sin(a) * rad * k); });
  const face = rim[0].clone().sub(mid).cross(rim[1].clone().sub(mid));
  const flip = face.y < 0;
  for (let i = 0; i < rim.length; i++) {
    const a = rim[i], b = rim[(i + 1) % rim.length];
    for (const p of flip ? [mid, b, a] : [mid, a, b]) B.vert(p, shade.normal(p, clump), shade.color(p, jitter), tint);
  }
}

// A clump of cards around a twig end: cards sit on the clump's ball, facing out, top-heavy.
function clump(B, at, rad, flat, cards, cardR, shade, r, flowerShare = 0, hang = 0) {
  for (let i = 0; i < cards; i++) {
    const dir = new THREE.Vector3(r() * 2 - 1, r() * 1.6 - 0.45 - hang, r() * 2 - 1).normalize();
    const c = at.clone().add(new THREE.Vector3(dir.x * rad * 0.55, dir.y * rad * 0.55 * flat, dir.z * rad * 0.55));
    const n = dir.clone().add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.9)).normalize();
    card(B, c, n, cardR * (0.85 + r() * 0.3), shade, at, r() < flowerShare ? 2 : 1, (r() - 0.5) * 0.16, r);
  }
}

// A rounded blob (icosahedron) for the simplified tiers: crown normals and the same painted mixes.
function blob(B, at, rx, ry, shade, detail = 0, r = null) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  if (r) { const P = g.attributes.position; for (let i = 0; i < P.count; i++) P.setXYZ(i, P.getX(i) * (0.9 + r() * 0.2), P.getY(i), P.getZ(i) * (0.9 + r() * 0.2)); }
  g.scale(rx, ry, rx).translate(at.x, at.y, at.z);
  B.geo(g, p => shade.color(p), 1, p => shade.normal(p, at, 0.5));
}

// Branching species: grow a skeleton, then dress each tier from it.
const BRANCHING = {
  neem: { h: 2.7, r: 0.22, lean: 0.07, taper: 0.62, levels: [[4, 0.72, 1.1, 0.12], [3, 0.55, 0.66, 0.18], [2, 0.6, 0.62, 0.12]],
    clump: [1.55, 0.8, 7, 1.12] },
  rain: { h: 2.5, r: 0.4, lean: 0.05, taper: 0.6, levels: [[5, 1.08, 2.0, 0], [3, 0.6, 0.58, 0.22], [2, 0.65, 0.58, 0.2]],
    clump: [2.0, 0.58, 7, 1.4] },
  gulmohar: { h: 2.4, r: 0.3, lean: 0.1, taper: 0.6, levels: [[4, 1.0, 1.55, 0], [3, 0.62, 0.62, 0.3], [2, 0.7, 0.6, 0.35]],
    clump: [1.7, 0.5, 7, 1.2], flowers: 0.45 },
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
  const r = rng(seed), { tubes, tips } = skeleton(sp, r), [cr, flat, cards, cardR] = sp.clump;
  for (const t of tips) t.p.y = Math.max(t.p.y, sp.h + 0.6); // no leaves below the trunk top: walk-under clearance
  const { C, rx, ry } = crownOf(tips, cr, flat), shade = crownShade(C, rx, ry);
  const tiers = [new Builder(), new Builder(), new Builder()];
  // full: every tube, every clump of cards
  for (const t of tubes) tube(tiers[0], t.a, t.b, t.r0, t.r1, [6, 5, 4, 3][t.lvl], bark);
  for (const t of tips) clump(tiers[0], t.p.clone().add(new THREE.Vector3(0, cr * 0.15, 0)), cr * (0.85 + r() * 0.3), flat, cards, cardR, shade, r, sp.flowers || 0);
  // simplified: trunk and limbs, one blob per branch
  for (const t of tubes) if (t.lvl <= 1) tube(tiers[1], t.a, t.b, t.r0, t.r1, t.lvl ? 3 : 5, bark);
  const groups = new Map();
  for (const t of tips) { if (!groups.has(t.g)) groups.set(t.g, []); groups.get(t.g).push(t.p); }
  for (const ps of groups.values()) {
    const c = ps.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(ps.length);
    let e = 0; for (const p of ps) e = Math.max(e, Math.hypot(p.x - c.x, p.z - c.z));
    blob(tiers[1], c.add(new THREE.Vector3(0, cr * 0.15, 0)), e + cr * 0.95, (e * 0.5 + cr) * flat * 0.95 + 0.2, shade, 0, r);
  }
  // far: trunk and one crown blob
  tube(tiers[2], new THREE.Vector3(0, -0.3, 0), new THREE.Vector3(0, sp.h + 0.5, 0), sp.r, sp.r * 0.7, 3, bark);
  blob(tiers[2], C, rx * 0.92, ry * 0.92, shade, 0, r);
  return tiers.map(b => b.build());
}

// Ashoka (Polyalthia longifolia): a straight trunk with short drooping branches all the way up, a narrow column.
function ashokaTree(seed, bark) {
  const r = rng(seed), H = 11.5, base = 1.7, N = 24, tiers = [new Builder(), new Builder(), new Builder()];
  const C = new THREE.Vector3(0, (base + H) / 2 + 0.3, 0), shade = crownShade(C, 1.75, (H - base) / 2 + 0.9);
  const pts = [[0, 0.22], [4, 0.17], [8, 0.11], [H, 0.03]].map(([y, rad]) => [new THREE.Vector3(0, y, 0), rad]);
  for (let i = 0; i < 3; i++) { tube(tiers[0], pts[i][0], pts[i + 1][0], pts[i][1], pts[i + 1][1], 5, bark); tube(tiers[1], pts[i][0], pts[i + 1][0], pts[i][1], pts[i + 1][1], 4, bark); }
  tube(tiers[2], pts[0][0], new THREE.Vector3(0, base + 1, 0), 0.22, 0.18, 3, bark);
  const groups = [[], [], [], [], [], []];
  for (let i = 0; i < N; i++) {
    const f = (i + 0.5) / N, h = base + 0.3 + (H - base - 0.3) * f + (r() - 0.5) * 0.4, az = i * 2.39996;
    const reach = 1.25 * Math.pow(1 - f, 0.65) + 0.3, tip = new THREE.Vector3(Math.cos(az) * reach, h - 0.3, Math.sin(az) * reach);
    tube(tiers[0], new THREE.Vector3(0, h + 0.25, 0), tip, 0.06, 0.03, 3, bark);
    clump(tiers[0], tip, 0.85 + (1 - f) * 0.3, 1.4, 4, 0.72, shade, r, 0, 0.35);
    groups[Math.min(5, Math.floor(f * 6))].push(tip);
  }
  clump(tiers[0], new THREE.Vector3(0, H + 0.1, 0), 0.6, 1.3, 3, 0.55, shade, r);
  for (const g of groups) {
    const c = g.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(g.length);
    const f = (c.y - base) / (H - base);
    blob(tiers[1], new THREE.Vector3(c.x * 0.3, c.y, c.z * 0.3), 1.25 * Math.pow(1 - f, 0.6) + 0.55, 1.35, shade, 0, r);
  }
  blob(tiers[2], C, 1.55, (H - base) / 2 + 0.7, shade, 0, r);
  return tiers.map(b => b.build());
}

// Coconut palm: a leaning, gently curved ringed trunk and a head of arched, drooping fronds (feathered V strips).
function palmTree(seed, bark) {
  const r = rng(seed), H = 11, bend = 1.3, tiers = [new Builder(), new Builder(), new Builder()];
  const at = t => new THREE.Vector3(bend * t * t, H * t, 0);
  const top = at(1), shade = crownShade(top.clone().add(new THREE.Vector3(0, -0.8, 0)), 4.2, 2.4);
  const ring = srgb('#6f665a');
  for (const [b, segs, sides] of [[0, 6, 5], [1, 3, 4], [2, 2, 3]])
    for (let i = 0; i < segs; i++) tube(tiers[b], at(i / segs), at((i + 1) / segs), 0.2 - 0.06 * i / segs, 0.2 - 0.06 * (i + 1) / segs, sides, b === 0 && i % 2 ? ring : bark);
  const fronds = Array.from({ length: 12 }, (_, i) => ({ az: (i + r() * 0.4) / 12 * Math.PI * 2, e0: 0.75 - r() * 0.75 - (i % 3) * 0.15, L: 4.2 + r() * 1.0, droop: 1.6 + r() * 0.6 }));
  const frond = (B, f, segs) => {
    const h = new THREE.Vector3(Math.cos(f.az), 0, Math.sin(f.az)), s = new THREE.Vector3(-h.z, 0, h.x);
    const c = [top.clone()], w = [];
    for (let i = 1; i <= segs; i++) { const t = i / segs, e = f.e0 - f.droop * t * t; c.push(c[i - 1].clone().addScaledVector(h, Math.cos(e) * f.L / segs).addScaledVector(UP, Math.sin(e) * f.L / segs)); }
    for (let i = 0; i <= segs; i++) { const t = i / segs; w.push(0.85 * Math.pow(Math.sin(Math.PI * Math.min(1, 0.15 + t)), 0.7) * (segs > 3 && i % 2 ? 0.72 : 1)); }
    for (const side of [1, -1]) for (let i = 0; i < segs; i++) {
      const e0 = c[i].clone().addScaledVector(s, side * w[i]).addScaledVector(UP, -0.4 * w[i]), e1 = c[i + 1].clone().addScaledVector(s, side * w[i + 1]).addScaledVector(UP, -0.4 * w[i + 1]);
      const q = [c[i], c[i + 1], e1, e0], face = q[1].clone().sub(q[0]).cross(q[3].clone().sub(q[0]));
      const tri = face.y < 0 ? [[0, 3, 1], [1, 3, 2]] : [[0, 1, 3], [1, 2, 3]];
      for (const t3 of tri) for (const k of t3) B.vert(q[k], shade.normal(q[k], top, 0.3), shade.color(q[k], 0.1), 1);
    }
  };
  for (const f of fronds) { frond(tiers[0], f, 7); frond(tiers[1], f, 4); }
  for (const f of fronds.filter((_, i) => i % 2 === 0)) frond(tiers[2], f, 2);
  const nut = srgb('#5d5a2a');
  for (let i = 0; i < 4; i++) tiers[0].geo(new THREE.IcosahedronGeometry(0.17, 0).translate(top.x + Math.cos(i * 1.6) * 0.3, top.y - 0.35, top.z + Math.sin(i * 1.6) * 0.3), () => nut, 0);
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
// One material per tier: the tier's distance window drives each tree's dithered fade (see trees-lod.js).
function treeMaterial([lo, hi, bLo, bHi]) {
  return new THREE.ShaderMaterial({
    uniforms: { ...U, uRange: { value: new THREE.Vector4(lo, hi, bLo, bHi) }, uFlower: { value: FLOWER } },
    vertexColors: true, side: THREE.DoubleSide,
    vertexShader: /* glsl */`
      attribute float aTint;
      uniform vec4 uRange; uniform vec3 uFlower;
      varying vec3 vCol, vN, vWorld; varying vec2 vFade; varying float vLeaf;
      void main() {
        float d = distance((modelMatrix * instanceMatrix[3]).xyz, cameraPosition);
        vFade = vec2(uRange.z > 0.0 ? clamp((d - uRange.x) / uRange.z + 0.5, 0.0, 1.0) : 1.0, clamp((uRange.y - d) / uRange.w + 0.5, 0.0, 1.0));
        if (min(vFade.x, vFade.y) <= 0.0) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; } // not this tier: clipped
        vec3 ic = instanceColor; float fl = step(1.5, ic.r); ic.r -= 2.0 * fl; // flowering trees carry red + 2
        vec3 tint = aTint > 1.5 ? mix(ic, uFlower, fl) : ic;
        vLeaf = min(aTint, 1.0);
        vCol = color * mix(vec3(1.0), tint, vLeaf);
        mat4 m = modelMatrix * instanceMatrix;
        vec4 wp = m * vec4(position, 1.0); vWorld = wp.xyz;
        vN = normalize(mat3(m) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`${LIGHT}${DETAIL}${FOG}
      varying vec3 vCol, vN, vWorld; varying vec2 vFade; varying float vLeaf;
      void main() {
        float g = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); // interleaved gradient noise
        if (g >= vFade.y || g < 1.0 - vFade.x) discard; // complementary masks: the next tier fills exactly these pixels
        vec3 v = vWorld - cameraPosition; float dist = length(v);
        if (vLeaf > 0.5 && dist < 0.8 + 1.4 * g) discard; // leaves at the lens dissolve
        vec3 n = normalize(vN), alb = vCol;
        float sh = shadowAt(vWorld + n * 0.12);
        if (uRealism > 0.5 && vLeaf > 0.5) {
          // realistic foliage: crown facets soften toward the sky, and a leafy grain (the grass scan, sampled
          // across the crown in world space) breaks each flat panel into clumps of light and dark leaves
          if (!gl_FrontFacing) n = -n;                                    // two-sided leaf cards: light the side we see
          n = normalize(mix(n, normalize(vec3(n.x, abs(n.y) + 0.6, n.z)), 0.45));
          float lf = texture2D(uGroundDet, vWorld.xz * 0.42 + vec2(vWorld.y * 0.31, -vWorld.y * 0.23)).r * 2.0;
          alb *= mix(1.0, lf, 0.6 * (1.0 - smoothstep(60.0, 220.0, dist)));
        }
        vec3 col = twoTone(alb, n, sh);
        float back = pow(max(dot(v / max(dist, 1e-3), uSunDir), 0.0), 3.0); // thin leaves glow against the sun
        col += vCol * uSunTint * vec3(1.0, 0.92, 0.55) * (0.4 * back * sh * vLeaf);
        gl_FragColor = vec4(fog(col, vWorld), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// ---------------------------------------------------------------------------------------------------------------
export function buildTrees(data, heightAt, buildings, ground, far = 1600) { // far: draw distance (quality preset)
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
    // hue: cool blue-greens, a few warmer, never yellow (hue >= 0.25); value and saturation per tree
    leaf[t.k].getHSL(hsl);
    const warm = r() < 0.15;
    col.setHSL(Math.max(0.25, hsl.h + (warm ? -0.03 : 0.01) + (r() - 0.5) * 0.04), hsl.s * (0.85 + r() * 0.25), hsl.l * (0.82 + r() * 0.34), THREE.LinearSRGBColorSpace);
    cols.set([col.r + (t.k === 2 && r() < 0.35 ? 2 : 0), col.g, col.b], i * 3);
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
  const materials = ranges.map(treeMaterial), group = new THREE.Group();
  group.name = 'trees';
  const counts = SPECIES.map((_, k) => trees.filter(t => t.k === k).length);
  const make = (k, tier, n) => {
    const m = new THREE.InstancedMesh(protos[k][tier], materials[tier], n);
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    m.count = 0; m.visible = false; group.add(m);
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
    ranges: { near: +R.near.toFixed(1), mid: +R.mid.toFixed(1), far }, drawCalls: 0, instances: [0, 0, 0], triangles: 0 };
  const count = () => { // what is submitted now (far cells before frustum culling)
    let calls = 0, tris = 0; const inst = [0, 0, 0];
    for (const m of group.children) if (m.visible && m.isInstancedMesh) { calls++; const t = protos.findIndex(p => p.includes(m.geometry)), tier = protos[t].indexOf(m.geometry); inst[tier] += m.count; tris += m.count * m.geometry.attributes.position.count / 3; }
    Object.assign(stats, { drawCalls: calls, instances: inst, triangles: tris });
  };

  // Near and mid lists need the view direction, which update() does not get: an empty mesh drawn first in the main
  // pass (renderOrder) refills them from its camera when it has moved MARGIN / 2 or turned TURN. A tree is kept when
  // it is in range and inside the view cone widened by TURN and a crown radius, or within 30 m (its shadow may fall
  // into view).
  const TURN = 0.14, eye = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  eye.frustumCulled = false; eye.renderOrder = -1e9; group.add(eye);
  const eyePos = new THREE.Vector3(Infinity, 0, 0), eyeFwd = new THREE.Vector3(), p = new THREE.Vector3(), f = new THREE.Vector3();
  eye.onBeforeRender = (renderer, scene, camera) => {
    if (!camera.isPerspectiveCamera) return; // the sun's depth pass reuses the lists of the last main pass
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
  const last = new THREE.Vector3(Infinity, 0, 0);
  function update(cam) {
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

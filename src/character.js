// character.js: a customisable VIT student with keyframed animation, for the player and for other players.
//
// One SkinnedMesh (one shared material, 1 draw call, ~4k triangles) on a 17-bone skeleton (student.js REST). The
// body is built from smooth tubes and ellipsoids with blended skin weights at the knees, elbows, waist and shoulders
// (linear blend skinning), so limbs bend instead of breaking at the joints. Clothes come from the look object:
// shirt (tucked in, belt, collar, placket, pocket, rolled sleeves), T-shirt, kurti (to the knee, trims; its hem
// follows the thighs), hoodie (hood, pocket, cords); jeans (faded thighs), trousers, leggings; sneakers or sandals;
// backpack or sling bag; the light-blue VIT ID lanyard and card (as life.js students wear); seven hair styles,
// stubble or a beard, glasses. All modelled here in code: no third-party assets.
//
// Animation: THREE.AnimationMixer plays the clips student.js solves (idle, walkSlow, walk, jog, run, air, land, ride).
// Gait clips are not run by the clock: their time is the step phase, which advances by distance / stride, so feet
// never slide whatever the speed; the four gait clips cross-fade by speed (a 1-D blend space). The air clip's time
// follows vertical speed, the ride clip's follows the crank angle.
//
// Interface (the multiplayer wave draws other players with it):
//   buildCharacter(look) -> { object, mesh, look, stats, setLook(look), update(dt, state), dispose() }
//     object: a THREE.Group to place and turn (faces -Z, feet at y 0). update state: { speed m/s, onGround,
//     riding, vy m/s, dist? metres moved this frame (default speed*dt), crank? radians (default: from distance),
//     turn? yaw rate rad/s (leans into the turn; pass 0 when riding and lean the bike and rider together) }.
//   DEFAULT_LOOK, PRESETS, SWATCH, STYLES, randomLook(seed), sanitizeLook(look), loadLook(), saveLook(look), leanAngle
//   mountCustomizer(el, target): swatch pickers in el for target { getLook(), setLook(look), spin?(dx) }.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { U, LIGHT, FOG } from './look.js';
import { crankAdvance } from './ride.js';
import { BONES, REST, LOCO, locoWeights, clipData, leanAngle, sanitizeLook, DEFAULT_LOOK, PRESETS, SWATCH, STYLES,
  LABELS, randomLook } from './student.js';

export { DEFAULT_LOOK, PRESETS, SWATCH, STYLES, randomLook, sanitizeLook, loadLook, saveLook, leanAngle } from './student.js';

const LANYARD = '#3d9be0', CARD = '#f4f4f0', EYE = '#24170f', WHITE = '#e8e2d8';
const IDX = Object.fromEntries(BONES.map((n, i) => [n, i]));

// ---------------------------------------------------------------- material (shared by every character)
let MAT = null;
function material() {
  if (MAT) return MAT;
  MAT = new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexColors: true,
    vertexShader: /* glsl */`
      #include <common>
      #include <skinning_pars_vertex>
      varying vec3 vCol, vN, vWorld;
      void main() {
        vec3 objectNormal = normal;
        #include <skinbase_vertex>
        #include <skinnormal_vertex>
        vec3 transformed = position;
        #include <skinning_vertex>
        vCol = color * mix(0.86, 1.0, clamp(position.y / 1.3, 0.0, 1.0)); // a little darker toward the feet
        vec4 wp = modelMatrix * vec4(transformed, 1.0); vWorld = wp.xyz;
        vN = normalize(mat3(modelMatrix) * objectNormal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`${LIGHT}${FOG}
      varying vec3 vCol, vN, vWorld;
      void main() {
        vec3 nn = normalize(vN);
        gl_FragColor = vec4(fog(twoTone(vCol, nn, shadowAt(vWorld + nn * 0.06)), vWorld), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return MAT;
}

// ---------------------------------------------------------------- geometry kit
const C = hex => new THREE.Color(hex);
const shade = (hex, k) => C(hex).multiplyScalar(k);
const tint = (hex, toward, k) => C(hex).lerp(C(toward), k);
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// weights: a bone name, or (x, y, z) -> [[bone, w], ...]
const rigid = b => () => [[b, 1]];
// a vertical chain of bones, top to bottom, blending across each joint [y, half width]
function chain(bones, joints) {
  return (x, y) => {
    const w = [[bones[0], 1]];
    joints.forEach(([jy, h], i) => {
      const t = sstep(jy + h, jy - h, y), last = w[w.length - 1], move = last[1] * t;
      last[1] -= move; w.push([bones[i + 1], move]);
    });
    return w.filter(p => p[1] > 1e-4);
  };
}
// below the hip joints a hem follows the thighs, left or right by side, more the lower it hangs (kurti, hems)
function skirt(base, maxW, depth = 0.38) {
  return (x, y, z) => {
    if (y > 0.95) return base(x, y, z);
    const k = maxW * sstep(0, 1, (0.95 - y) / depth), sL = Math.min(1, Math.max(0, 0.5 - x / 0.1));
    return [...base(x, y, z).map(([b, w]) => [b, w * (1 - k)]), ['thighL', k * sL], ['thighR', k * (1 - sL)]];
  };
}

function kit() {
  const parts = [];
  function add(pos, index, paint, weigh) {
    const g = new THREE.BufferGeometry(), n = pos.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(index); g.computeVertexNormals();
    finish(g, n, paint, weigh);
  }
  function finish(g, n, paint, weigh) {
    const p = g.attributes.position, col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
    const wf = typeof weigh === 'string' ? rigid(weigh) : weigh;
    for (let i = 0; i < n; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const c = typeof paint === 'function' ? paint(x, y, z, i) : paint, cc = c.isColor ? c : C(c);
      col.set([cc.r, cc.g, cc.b], i * 3);
      const ws = wf(x, y, z).sort((a, b) => b[1] - a[1]).slice(0, 4), tot = ws.reduce((a, b) => a + b[1], 0) || 1;
      ws.forEach(([b, w], k) => { si[i * 4 + k] = IDX[b]; sw[i * 4 + k] = w / tot; });
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
    parts.push(g);
  }
  // a tube through rings { c: [x, y, z], r: [a, b], col?, sq? } ascending along axis 'y' (ring in the xz plane) or
  // 'z' (ring in the xy plane); sq > 2 squares the section off (bags)
  function tube(rings, seg, paint, weigh, { axis = 'y', cap0 = false, cap1 = false } = {}) {
    const pos = [], idx = [], cols = [], flip = axis === 'z';
    for (const R of rings) for (let j = 0; j < seg; j++) {
      const t = (j / seg) * Math.PI * 2; let cx = Math.cos(t), sx = Math.sin(t);
      if (R.sq) { const e = 2 / R.sq; cx = Math.sign(cx) * Math.abs(cx) ** e; sx = Math.sign(sx) * Math.abs(sx) ** e; }
      const a = R.c[0] + R.r[0] * cx, b = R.r[1] * sx;
      pos.push(...(axis === 'y' ? [a, R.c[1], R.c[2] + b] : [a, R.c[1] + b, R.c[2]])); cols.push(R.col);
    }
    const tri = (a, b, c) => (flip ? idx.push(a, c, b) : idx.push(a, b, c));
    for (let i = 0; i + 1 < rings.length; i++) for (let j = 0; j < seg; j++) {
      const a = i * seg + j, b = (i + 1) * seg + j, c = i * seg + (j + 1) % seg, d = (i + 1) * seg + (j + 1) % seg;
      tri(a, b, c); tri(b, d, c);
    }
    for (const [end, top] of [[cap0, false], [cap1, true]]) if (end) {
      const R = rings[top ? rings.length - 1 : 0], base = top ? (rings.length - 1) * seg : 0, ci = pos.length / 3;
      pos.push(...R.c); cols.push(R.col);
      for (let j = 0; j < seg; j++) top ? tri(ci, base + (j + 1) % seg, base + j) : tri(ci, base + j, base + (j + 1) % seg);
    }
    add(pos, idx, (x, y, z, i) => cols[i] ?? (typeof paint === 'function' ? paint(x, y, z, i) : paint), weigh);
  }
  // an ellipsoid at c with radii r
  function blob(c, r, seg, rows, paint, weigh) {
    const rings = [];
    for (let k = 0; k <= rows; k++) {
      const f = (k / rows) * Math.PI, s = Math.max(0.02, Math.sin(f));
      rings.push({ c: [c[0], c[1] - r[1] * Math.cos(f), c[2]], r: [r[0] * s, r[2] * s] });
    }
    tube(rings, seg, paint, weigh, { cap0: true, cap1: true });
  }
  function geo(g, paint, weigh) { // any three.js geometry, already placed
    g = g.index ? g : mergeGeometries([g]); g.deleteAttribute('uv');
    finish(g, g.attributes.position.count, paint, weigh);
  }
  return { tube, blob, geo, build: () => { const g = mergeGeometries(parts); parts.forEach(p => p.dispose()); return g; } };
}

// the clothed torso: [y, half width, half depth, centre z] (rest pose, 1.74 m)
const BODY = [[0.86, 0.172, 0.122, 0.004], [0.93, 0.168, 0.117, 0.004], [1.0, 0.16, 0.11, 0], [1.08, 0.152, 0.104, -0.002],
  [1.17, 0.16, 0.11, -0.006], [1.26, 0.174, 0.12, -0.01], [1.34, 0.184, 0.122, -0.008], [1.4, 0.188, 0.112, 0],
  [1.445, 0.15, 0.09, 0.005], [1.475, 0.075, 0.068, 0.005]];
function bodyAt(y) {
  if (y <= BODY[0][0]) return BODY[0];
  for (let i = 1; i < BODY.length; i++) if (y <= BODY[i][0]) {
    const a = BODY[i - 1], b = BODY[i], t = (y - a[0]) / (b[0] - a[0]); return a.map((v, k) => v + (b[k] - v) * t);
  }
  return BODY[BODY.length - 1];
}
// the front (-z) or back (+z) surface of the clothed torso at height y and across-offset x
function surface(y, x, bulk, back = false) {
  const [, a, b, cz] = bodyAt(y), q = Math.max(0, 1 - (x / (a + bulk)) ** 2);
  return cz + (back ? 1 : -1) * (b + bulk) * Math.sqrt(q);
}

const TORSO_W = chain(['hips', 'torso', 'chest'], [[1.1, 0.06], [1.28, 0.07]]);

function buildGeometry(look) {
  const K = kit(), L = look, skin = L.skin, hair = L.hair, top = L.top, bottom = L.bottom;
  const bulk = L.topStyle === 'hoodie' ? 0.012 : L.topStyle === 'kurti' ? 0.004 : 0;
  const light = C(top).getHSL({}).l > 0.6, trim = L.topStyle === 'kurti' ? (light ? shade(top, 0.62) : C('#d6b25e')) : shade(top, 0.8);
  const front = (y, x, d = 0.004) => surface(y, x, bulk) - d, backAt = (y, x, d = 0.004) => surface(y, x, bulk, true) + d;
  const pack = L.bagStyle === 'backpack';

  // ---- torso garment
  const tucked = L.topStyle === 'shirt';
  let rows = BODY.map(([y, a, b, cz]) => ({ c: [0, y, cz], r: [a + bulk, b + bulk] }));
  if (tucked) rows = [{ c: [0, 1.03, 0], r: [0.15, 0.1] }, ...rows.filter(R => R.c[1] > 1.04)];
  if (L.topStyle === 'kurti') rows = [{ c: [0, 0.55, 0.01], r: [0.218, 0.168] }, { c: [0, 0.575, 0.01], r: [0.216, 0.166] },
    { c: [0, 0.65, 0.008], r: [0.204, 0.154] }, { c: [0, 0.76, 0.006], r: [0.19, 0.142] }, ...rows.slice(1)];
  const tw = L.topStyle === 'kurti' ? skirt(TORSO_W, 0.9) : skirt(TORSO_W, 0.35, 0.2);
  K.tube(rows, 16, (x, y) => (L.topStyle === 'kurti' && y < 0.578) || (L.topStyle === 'hoodie' && y < 0.9) ? trim : top, tw);
  // ---- pelvis / waist in the bottoms' colour, and the belt over a tucked shirt
  const pr = [[0.8, 0.03, 0.03, 0.005], [0.84, 0.12, 0.085, 0.005], [0.9, 0.162, 0.112, 0.005], [0.97, 0.168, 0.115, 0.008], [1.04, 0.157, 0.105, 0]];
  K.tube(pr.map(([y, a, b, cz]) => ({ c: [0, y, cz], r: [a, b] })), 14, bottom, chain(['hips', 'torso'], [[1.06, 0.03]]), { cap0: true });
  if (tucked) {
    K.tube([{ c: [0, 1.022, 0], r: [0.162, 0.11] }, { c: [0, 1.056, -0.001], r: [0.159, 0.108] }], 16, '#1c1a19', chain(['hips', 'torso'], [[1.06, 0.03]]));
    K.geo(new THREE.BoxGeometry(0.04, 0.03, 0.01).translate(0, 1.039, front(1.039, 0, 0.002)), '#b9b3a6', 'hips');
  }
  // ---- neckline, collar, garment details
  if (L.topStyle === 'shirt') {
    K.tube([{ c: [0, 1.44, -0.002], r: [0.08, 0.077] }, { c: [0, 1.475, 0.004], r: [0.068, 0.066] }, { c: [0, 1.5, 0.008], r: [0.062, 0.06] }], 14, shade(top, 0.96), chain(['chest', 'neck'], [[1.47, 0.02]]));
    for (const s of [-1, 1]) K.blob([s * 0.03, 1.448, -0.074], [0.03, 0.022, 0.006], 6, 3, shade(top, 0.95), 'chest');
    K.tube([1.06, 1.16, 1.26, 1.36, 1.43].map(y => ({ c: [0, y, front(y, 0, 0.001)], r: [0.012, 0.003] })), 4, shade(top, 0.86), TORSO_W);
    K.blob([-0.075, 1.3, front(1.3, -0.075, 0.0)], [0.032, 0.036, 0.004], 6, 3, shade(top, 0.9), 'chest');
  } else {
    K.tube([{ c: [0, 1.452, 0.004], r: [0.08 + bulk, 0.074 + bulk] }, { c: [0, 1.478, 0.006], r: [0.06, 0.058] }], 14, trim, 'chest');
  }
  if (L.topStyle === 'kurti') for (const s of [-1, 1]) // V neckline trim
    K.tube([1.37, 1.41, 1.45].map((y, i) => ({ c: [s * [0.006, 0.026, 0.046][i], y, front(y, s * 0.026, 0.0)], r: [0.008, 0.003] })), 4, trim, 'chest');
  if (L.topStyle === 'hoodie') {
    K.blob([0, 1.47, 0.085], [0.13, 0.065, 0.075], 12, 5, shade(top, 0.9), 'chest');                       // the hood, down
    K.blob([0, 1.0, front(1.0, 0, -0.004)], [0.11, 0.055, 0.012], 8, 4, shade(top, 0.92), TORSO_W);         // kangaroo pocket
    for (const s of [-1, 1]) K.tube([1.3, 1.37, 1.44].map(y => ({ c: [s * 0.03, y, front(y, s * 0.03, 0.002)], r: [0.004, 0.004] })), 4, '#e8e6e0', 'chest');
  }

  // ---- arms, hands
  const sleeve = { shirt: 1.0, tshirt: 1.29, kurti: 1.02, hoodie: 0.88 }[L.topStyle];
  const ARM = [[0.865, 0.026, 0.03], [0.95, 0.033, 0.036], [1.04, 0.039, 0.042], [1.12, 0.038, 0.041], [1.2, 0.043, 0.046],
    [1.3, 0.048, 0.05], [1.38, 0.054, 0.056], [1.43, 0.056, 0.058], [1.465, 0.045, 0.047], [1.485, 0.018, 0.018]];
  for (const [s, side] of [['L', -1], ['R', 1]]) {
    const x0 = side * 0.19, rings = [];
    for (const [y, a, b] of ARM) {
      if (rings.length && y > sleeve && rings[rings.length - 1].c[1] <= sleeve) { // the sleeve's hem: a step out
        rings.push({ c: [x0, sleeve - 0.002, 0], r: [a, b], col: C(skin) });
        rings.push({ c: [x0, sleeve, 0], r: [a + 0.011, b + 0.011], col: C(top) });
      }
      const over = y > sleeve, cuff = over && y < sleeve + 0.035 && L.topStyle !== 'tshirt';
      rings.push({ c: [x0, y, 0], r: over ? [a + 0.011, b + 0.011] : [a, b], col: over ? (cuff ? trim : C(top)) : C(skin) });
    }
    K.tube(rings, 9, skin, chain(['chest', 'uArm' + s, 'fArm' + s, 'hand' + s], [[1.47, 0.025], [1.12, 0.045], [0.865, 0.015]]), { cap1: true });
    K.blob([x0, 0.8, -0.004], [0.024, 0.052, 0.04], 7, 4, skin, 'hand' + s);                       // palm
    K.blob([x0 + side * 0.004, 0.752, -0.01], [0.021, 0.032, 0.036], 7, 3, skin, 'hand' + s);       // curled fingers
    K.blob([x0 - side * 0.012, 0.815, -0.036], [0.013, 0.03, 0.014], 5, 3, skin, 'hand' + s);       // thumb
  }

  // ---- legs: trousers, jeans or leggings; socks or bare ankles; shoes or sandals
  const LEGS = [[0.16, 0.05, 0.053], [0.26, 0.048, 0.05], [0.38, 0.054, 0.057], [0.47, 0.056, 0.058], [0.53, 0.057, 0.06],
    [0.62, 0.064, 0.068], [0.72, 0.074, 0.077], [0.82, 0.083, 0.086], [0.9, 0.088, 0.09], [0.98, 0.085, 0.088]];
  const k = { jeans: [1, 1, 0.16], trousers: [1.04, 1.12, 0.13], leggings: [0.84, 0.82, 0.15] }[L.bottomStyle];
  const sandals = L.shoeStyle === 'sandals', sock = sandals || L.bottomStyle === 'leggings' ? skin : '#e9e7e1';
  for (const [s, side] of [['L', -1], ['R', 1]]) {
    const x0 = side * 0.095, rings = LEGS.map(([y, a, b], i) => {
      const lo = y < 0.53 ? k[1] : k[0];
      return { c: [x0, i === 0 ? k[2] : y, 0.003], r: [a * lo, b * lo] };
    });
    const fade = L.bottomStyle === 'jeans' ? (x, y, z) => (z < -0.02 && y > 0.6 && y < 0.92 ? tint(bottom, '#ffffff', 0.12 * sstep(0.02, 0.07, -z)) : C(bottom)) : bottom;
    K.tube(rings, 10, fade, chain(['hips', 'thigh' + s, 'shin' + s], [[0.95, 0.04], [0.52, 0.045]]));
    K.tube([{ c: [x0, 0.09, 0.004], r: [0.036, 0.04] }, { c: [x0, 0.19, 0.004], r: [0.038, 0.042] }], 8, sock, chain(['shin' + s, 'foot' + s], [[0.12, 0.02]]));
    const f = 'foot' + s;
    if (!sandals) {
      const up = [[-0.205, 0.04, 0.012, 0.01], [-0.19, 0.042, 0.036, 0.03], [-0.15, 0.048, 0.046, 0.04], [-0.09, 0.056, 0.05, 0.052],
        [-0.03, 0.068, 0.05, 0.064], [0.03, 0.075, 0.046, 0.07], [0.07, 0.072, 0.04, 0.064], [0.088, 0.065, 0.025, 0.045], [0.095, 0.06, 0.008, 0.01]];
      K.tube(up.map(([z, y, a, b]) => ({ c: [x0, y, z], r: [a, b] })), 10, L.shoes, f, { axis: 'z' });
      const sole = C(L.shoes).getHSL({}).l > 0.75 ? '#d8d4ca' : '#f1efe9';
      K.tube([[-0.212, 0.012], [-0.19, 0.044], [-0.1, 0.054], [0.02, 0.052], [0.085, 0.046], [0.102, 0.014]].map(([z, a]) => ({ c: [x0, 0.016, z], r: [a, 0.017] })), 10, sole, f, { axis: 'z' });
      K.blob([x0, 0.112, -0.058], [0.021, 0.008, 0.045], 6, 3, sole, f);                        // laces
    } else {
      K.tube([[-0.21, 0.012], [-0.19, 0.044], [-0.1, 0.052], [0.02, 0.05], [0.085, 0.044], [0.1, 0.012]].map(([z, a]) => ({ c: [x0, 0.009, z], r: [a, 0.01] })), 10, L.shoes, f, { axis: 'z' });
      const foot = [[-0.195, 0.032, 0.008, 0.006], [-0.18, 0.033, 0.03, 0.017], [-0.13, 0.038, 0.04, 0.022], [-0.07, 0.05, 0.044, 0.035],
        [0.0, 0.065, 0.042, 0.05], [0.06, 0.07, 0.036, 0.05], [0.085, 0.06, 0.008, 0.01]];
      K.tube(foot.map(([z, y, a, b]) => ({ c: [x0, y, z], r: [a, b] })), 8, skin, f, { axis: 'z' });
      for (const [z0, y0] of [[-0.12, 0.04], [-0.04, 0.054]]) K.tube([{ c: [x0, y0, z0 - 0.012], r: [0.046, 0.03] }, { c: [x0, y0, z0 + 0.012], r: [0.047, 0.032] }], 8, L.shoes, f, { axis: 'z' });
    }
  }

  // ---- neck, head, face
  K.tube([{ c: [0, 1.42, 0.01], r: [0.054, 0.054] }, { c: [0, 1.5, 0.01], r: [0.05, 0.05] }, { c: [0, 1.565, 0.012], r: [0.048, 0.05] }], 10, skin, chain(['chest', 'neck', 'head'], [[1.46, 0.02], [1.53, 0.02]]));
  K.blob([0, 1.645, 0.006], [0.088, 0.106, 0.1], 13, 9, skin, 'head');                              // cranium
  const stub = L.beard === 'stubble' ? (x, y, z) => (y < 1.6 && z < 0.0 ? tint(skin, hair, 0.32 * sstep(1.6, 1.575, y)) : C(skin)) : skin;
  K.blob([0, 1.585, -0.016], [0.07, 0.062, 0.078], 12, 7, stub, 'head');                            // jaw and cheeks
  K.blob([0, 1.603, -0.097], [0.013, 0.022, 0.02], 6, 5, skin, 'head');                             // nose
  for (const s of [-1, 1]) {
    K.blob([s * 0.088, 1.625, 0.01], [0.012, 0.026, 0.017], 6, 4, shade(skin, 0.94), 'head');        // ear
    K.blob([s * 0.033, 1.633, -0.088], [0.014, 0.0085, 0.006], 6, 3, WHITE, 'head');                 // eye
    K.blob([s * 0.033, 1.632, -0.0925], [0.0068, 0.0075, 0.0035], 5, 3, EYE, 'head');                // iris
    K.blob([s * 0.035, 1.652, -0.089], [0.019, 0.0045, 0.007], 6, 3, hair, 'head');                  // eyebrow
  }
  const full = L.beard === 'full';
  if (full) {
    K.blob([0, 1.578, -0.022], [0.076, 0.06, 0.082], 12, 6, shade(hair, 1.15), 'head');
    K.blob([0, 1.581, -0.101], [0.025, 0.006, 0.009], 6, 3, hair, 'head');                           // moustache
  }
  K.blob([0, 1.567, full ? -0.101 : -0.09], [0.019, 0.0045, 0.006], 6, 3, tint(skin, '#7a3a34', 0.5), 'head'); // lips

  // ---- hair
  const H = (c, r, seg = 12, rows = 7, w = 'head') => K.blob(c, r, seg, rows, hair, w);
  const tight = ['ponytail', 'braid', 'bun'].includes(L.hairStyle);
  if (L.hairStyle === 'side') { H([0.004, 1.7, 0.008], [0.098, 0.072, 0.108]); H([-0.025, 1.738, -0.05], [0.062, 0.03, 0.056], 8, 4); }
  else if (L.hairStyle === 'curly') {
    H([0, 1.7, 0.01], [0.098, 0.07, 0.108]);
    for (let i = 0; i < 7; i++) { const a = (i / 7) * Math.PI * 2; H([Math.cos(a) * 0.064, 1.74 + 0.01 * Math.sin(i * 2.1), 0.01 + Math.sin(a) * 0.07], [0.044, 0.034, 0.044], 6, 3); }
  } else H([0, 1.695, 0.01], tight ? [0.092, 0.064, 0.102] : [0.094, 0.066, 0.104]);
  H([0, 1.64, 0.03], tight ? [0.091, 0.086, 0.081] : [0.093, 0.088, 0.083]);                        // back of the head
  const hang = chain(['head', 'neck', 'chest'], [[1.58, 0.03], [1.5, 0.04]]);
  if (L.hairStyle === 'ponytail') {
    H([0, 1.66, 0.108], [0.02, 0.02, 0.016], 6, 4);
    K.tube([[1.44, 0.012, 0.01, 0.13], [1.49, 0.028, 0.022, 0.133], [1.56, 0.033, 0.026, 0.128], [1.62, 0.026, 0.022, 0.118], [1.66, 0.012, 0.012, 0.11]]
      .map(([y, a, b, z]) => ({ c: [0, y, z], r: [a, b] })), 8, hair, hang, { cap0: true });
  } else if (L.hairStyle === 'braid') {
    const ys = []; for (let y = 1.24; y < 1.625; y += 0.0175) ys.push(y);
    K.tube(ys.map((y, i) => {
      const z = Math.max(0.1 + (1.62 - y) * 0.2, backAt(y, 0, 0.018), pack && y < 1.47 ? 0.29 - Math.min(1, Math.max(0, y - 1.38) / 0.09) * 0.16 : 0); // over the pack
      const r = i % 2 ? 0.016 : 0.022; return { c: [0, y, z], r: [r, r * 0.8] };
    }), 8, hair, hang, { cap0: true });
    K.blob([0, 1.235, Math.max(backAt(1.235, 0, 0.02), pack ? 0.29 : 0)], [0.014, 0.012, 0.012], 6, 3, '#7a2433', 'chest'); // the tie
  } else if (L.hairStyle === 'bun') {
    H([0, 1.725, 0.085], [0.046, 0.04, 0.042], 10, 5);
  } else if (L.hairStyle === 'long') {
    const end = pack ? 1.43 : 1.3;
    K.tube([[end, 0.085, 0.022, 0.1], [Math.max(end + 0.04, 1.42), 0.095, 0.03, 0.1], [1.52, 0.1, 0.04, 0.088], [1.6, 0.098, 0.06, 0.06], [1.66, 0.09, 0.07, 0.04]]
      .map(([y, a, b, z]) => ({ c: [0, y, z], r: [a, b] })), 12, hair, hang, { cap0: true });
    for (const s of [-1, 1]) K.tube([[1.5, 0.012, 0.02], [1.58, 0.018, 0.03], [1.68, 0.016, 0.03]].map(([y, a, b]) => ({ c: [s * 0.08, y, -0.022], r: [a, b] })), 6, hair, 'head', { cap0: true });
  }

  // ---- glasses
  if (L.glasses) {
    const g = '#1b1b1d';
    for (const s of [-1, 1]) {
      K.geo(new THREE.TorusGeometry(0.0168, 0.0022, 4, 10).translate(s * 0.033, 1.633, -0.1), g, 'head');
      K.geo(new THREE.BoxGeometry(0.003, 0.003, 0.09).translate(s * 0.09, 1.637, -0.055), g, 'head');
    }
    K.geo(new THREE.BoxGeometry(0.03, 0.003, 0.003).translate(0, 1.637, -0.101), g, 'head');
  }

  // ---- bag
  const bag = L.bag;
  if (pack) {
    K.tube([[1.0, 0.13, 0.06, 0.19], [1.03, 0.15, 0.075, 0.192], [1.2, 0.155, 0.08, 0.192], [1.36, 0.15, 0.075, 0.188], [1.41, 0.13, 0.06, 0.182], [1.43, 0.08, 0.035, 0.178]]
      .map(([y, a, b, z]) => ({ c: [0, y, z], r: [a, b], sq: 4 })), 16, bag, 'chest', { cap0: true, cap1: true });
    K.tube([[1.03, 0.1, 0.012], [1.05, 0.11, 0.02], [1.2, 0.11, 0.02], [1.22, 0.1, 0.012]].map(([y, a, b]) => ({ c: [0, y, 0.287], r: [a, b], sq: 4 })), 12, shade(bag, 0.8), 'chest', { cap0: true, cap1: true });
    K.tube([{ c: [0, 1.44, 0.17], r: [0.03, 0.006] }, { c: [0, 1.452, 0.17], r: [0.03, 0.006] }], 6, shade(bag, 0.7), 'chest'); // top loop
    for (const s of [-1, 1]) {
      const x = s * 0.1, st = shade(bag, 0.75);
      K.tube([1.12, 1.2, 1.28, 1.34, 1.4].map(y => ({ c: [x, y, front(y, x, 0.007)], r: [0.024, 0.006] })), 4, st, 'chest');
      K.tube([[-0.1, 1.4], [-0.07, 1.44], [-0.03, 1.462], [0.02, 1.466], [0.07, 1.452], [0.12, 1.43]].map(([z, y]) => ({ c: [x, y, z], r: [0.024, 0.006] })), 4, st, 'chest', { axis: 'z' });
    }
  } else if (L.bagStyle === 'sling') {
    const st = shade(bag, 0.7), path = [[1.45, -0.1], [1.36, -0.05], [1.26, 0.01], [1.16, 0.07], [1.06, 0.12], [1.0, 0.15]];
    K.tube(path.map(([y, x]) => ({ c: [x, y, front(y, x, 0.006)], r: [0.016, 0.004] })), 4, st, TORSO_W);
    K.tube(path.map(([y, x]) => ({ c: [x, y, backAt(y, x, 0.006)], r: [0.016, 0.004] })), 4, st, TORSO_W);
    K.tube([[0.88, 0.028, 0.09], [0.9, 0.032, 0.1], [1.02, 0.032, 0.1], [1.04, 0.026, 0.09]].map(([y, a, b]) => ({ c: [0.175, y, 0.08], r: [a, b], sq: 4 })), 12, bag, 'hips', { cap0: true, cap1: true });
  }
  // ---- the VIT ID lanyard and card
  if (L.lanyard) {
    for (const s of [-1, 1]) K.tube([1.24, 1.3, 1.36, 1.41, 1.45, 1.475].map(y => {
      const x = s * (0.012 + (y - 1.24) * 0.2); return { c: [x, y, front(y, x, 0.005)], r: [0.008, 0.002] };
    }), 4, LANYARD, 'chest');
    const zc = front(1.19, 0, 0.008);
    K.geo(new THREE.BoxGeometry(0.056, 0.084, 0.004).translate(0, 1.19, zc), CARD, 'chest');
    K.geo(new THREE.BoxGeometry(0.056, 0.018, 0.005).translate(0, 1.224, zc), '#2f6fb0', 'chest');
    K.geo(new THREE.BoxGeometry(0.018, 0.022, 0.005).translate(-0.012, 1.19, zc), '#8a7f74', 'chest');
  }
  return K.build();
}

// ---------------------------------------------------------------- clips (built once, shared by every character)
let CLIPS = null;
function clips() {
  if (CLIPS) return CLIPS;
  const e = new THREE.Euler(), q = new THREE.Quaternion();
  CLIPS = clipData().map(c => {
    const tracks = [new THREE.VectorKeyframeTrack('hips.position', c.times, c.poses.flatMap(p => p.pos))];
    for (const b of BONES) {
      const v = [];
      for (const p of c.poses) { const r = p.r[b] || [0, 0, 0]; q.setFromEuler(e.set(r[0], r[1], r[2])); v.push(q.x, q.y, q.z, q.w); }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${b}.quaternion`, c.times, v));
    }
    const clip = new THREE.AnimationClip(c.name, c.duration, tracks); clip.userData = { phase: c.phase }; return clip;
  });
  return CLIPS;
}

const LAND = 0.4;
export function buildCharacter(look = DEFAULT_LOOK) {
  let current = sanitizeLook(look);
  const bones = {}, list = BONES.map(n => {
    const b = new THREE.Bone(); b.name = n; b.position.set(REST[n][1], REST[n][2], REST[n][3]);
    if (REST[n][0]) bones[REST[n][0]].add(b); bones[n] = b; return b;
  });
  const mesh = new THREE.SkinnedMesh(buildGeometry(current), material());
  mesh.add(bones.hips); mesh.updateMatrixWorld(true);
  mesh.bind(new THREE.Skeleton(list));
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.4); // poses stay inside; lets it be culled
  mesh.name = 'character';
  const object = new THREE.Group(); object.add(mesh);

  const mixer = new THREE.AnimationMixer(mesh), A = {};
  for (const c of clips()) { const a = mixer.clipAction(c); if (c.userData.phase) a.timeScale = 0; a.play(); a.setEffectiveWeight(0); A[c.name] = a; }
  A.idle.setEffectiveWeight(1);
  const s = { speed: 0, ride: 0, air: 0, ground: true, vy: 0, land: LAND, landK: 0, phase: 0, crank: 0, lean: 0 };
  const stats = { triangles: 0, vertices: 0 };
  const count = () => { stats.triangles = mesh.geometry.index.count / 3; stats.vertices = mesh.geometry.attributes.position.count; };
  count();

  function update(dt, o = {}) {
    const speed = Math.max(0, o.speed || 0), ground = o.onGround !== false, riding = !!o.riding, vy = o.vy || 0;
    const dist = o.dist ?? speed * dt, ease = r => Math.min(1, dt * r);
    s.speed += (speed - s.speed) * ease(8);
    s.ride += ((riding ? 1 : 0) - s.ride) * ease(10);
    s.air += ((ground ? 0 : 1) - s.air) * ease(ground ? 20 : 10);
    if (ground && !s.ground && s.vy < -2.5 && !riding) { s.land = 0; s.landK = Math.min(1, -s.vy / 7); }
    s.ground = ground; s.vy = vy;
    if (s.land < LAND) s.land += dt;
    const lw = s.land < LAND ? s.landK * (1 - sstep(0.22, LAND, s.land)) : 0;
    const { w, stride, idle } = locoWeights(s.speed);
    if (ground) s.phase = (s.phase + dist / stride) % 1;
    s.crank = o.crank ?? (s.crank + crankAdvance(dist)) % (Math.PI * 2);
    const kR = s.ride, kA = (1 - kR) * s.air, kL = (1 - kR) * (1 - s.air) * lw, kG = (1 - kR) * (1 - s.air) * (1 - lw);
    A.idle.setEffectiveWeight(kG * idle);
    LOCO.forEach((c, i) => { const a = A[c.name]; a.time = s.phase; a.setEffectiveWeight(kG * (1 - idle) * w[i]); });
    A.air.time = Math.min(0.999, Math.max(0, (5 - vy) / 10)); A.air.setEffectiveWeight(kA);
    A.land.time = Math.min(s.land, LAND - 1e-3); A.land.setEffectiveWeight(kL);
    A.ride.time = ((s.crank / (Math.PI * 2)) % 1 + 1) % 1; A.ride.setEffectiveWeight(kR);
    mixer.update(dt);
    s.lean += ((riding ? 0 : leanAngle(s.speed, o.turn || 0)) - s.lean) * ease(6);
    object.rotation.z = s.lean;
  }

  return {
    object, mesh, bones, stats, state: s,
    get look() { return { ...current }; },
    setLook(next) {
      current = sanitizeLook(next);
      const old = mesh.geometry; mesh.geometry = buildGeometry(current); old.dispose(); count();
    },
    update,
    dispose() { mixer.stopAllAction(); mixer.uncacheRoot(mesh); mesh.geometry.dispose(); object.removeFromParent(); },
  };
}

// ---------------------------------------------------------------- the Customize screen's pickers
// el: an empty element in a .panel (index.html styles: fieldset/legend, .opts buttons, .sw colour swatches; not .seg,
// whose pressed states main.js syncSettings() owns).
// target: { getLook(), setLook(look), spin?(dx) } (the player). Dragging on the screen around the panel turns the student.
export function mountCustomizer(el, target) {
  const rows = [['Hair', 'hair', 'hairStyle'], ['Face', null, 'beard', 'glasses'], ['Skin', 'skin'], ['Top', 'top', 'topStyle'],
    ['Bottom', 'bottom', 'bottomStyle'], ['Shoes', 'shoes', 'shoeStyle'], ['Bag', 'bag', 'bagStyle'], ['VIT ID card', null, null, 'lanyard']];
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  const btn = (parent, label, k, v, color) => {
    const b = h('button', color ? 'c' : '', color ? '' : label); b.type = 'button'; b.dataset.k = k; b.dataset.v = String(v);
    if (color) { b.style.background = v; b.setAttribute('aria-label', `${label} ${v}`); }
    parent.append(b); return b;
  };
  el.replaceChildren();
  const pre = h('fieldset'); pre.append(h('legend', '', 'Presets'));
  const ps = h('div', 'opts'); pre.append(ps); el.append(pre);
  PRESETS.forEach((p, i) => btn(ps, p.name, 'preset', i));
  btn(ps, 'Random', 'random', 1);
  for (const [name, colorKey, styleKey, boolKey] of rows) {
    const fs = h('fieldset'); fs.append(h('legend', '', name));
    if (styleKey) { const seg = h('div', 'opts'); STYLES[styleKey].forEach(v => btn(seg, LABELS[v] || v, styleKey, v)); fs.append(seg); }
    if (boolKey) { const seg = h('div', 'opts'); if (boolKey === 'glasses') btn(seg, 'Glasses', boolKey, true); else { btn(seg, 'On', boolKey, true); btn(seg, 'Off', boolKey, false); } fs.append(seg); }
    if (colorKey) { const sw = h('div', 'sw'); SWATCH[colorKey].forEach(c => btn(sw, name, colorKey, c, true)); fs.append(sw); }
    el.append(fs);
  }
  const sync = () => {
    const L = target.getLook();
    for (const b of el.querySelectorAll('button')) {
      const k = b.dataset.k, v = b.dataset.v;
      const on = k === 'preset' ? JSON.stringify(PRESETS[+v].look) === JSON.stringify(L) : k === 'random' ? false : String(L[k]) === v;
      b.setAttribute('aria-pressed', String(on));
    }
  };
  el.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b || !el.contains(b)) return;
    const k = b.dataset.k, v = b.dataset.v, L = target.getLook();
    let next;
    if (k === 'preset') next = { ...PRESETS[+v].look };
    else if (k === 'random') next = randomLook(Date.now());
    else if (k === 'glasses') next = { ...L, glasses: !L.glasses };
    else next = { ...L, [k]: v === 'true' ? true : v === 'false' ? false : v };
    target.setLook(next); sync();
  });
  // drag anywhere on the screen outside the panel to turn the student round
  const screen = el.closest('.screen');
  if (screen && target.spin) {
    let x = null;
    screen.addEventListener('pointerdown', e => { if (!e.target.closest('.panel')) { x = e.clientX; screen.setPointerCapture?.(e.pointerId); } });
    screen.addEventListener('pointermove', e => { if (x !== null) { target.spin(e.clientX - x); x = e.clientX; } });
    for (const ev of ['pointerup', 'pointercancel']) screen.addEventListener(ev, () => { x = null; });
  }
  sync();
  return { sync };
}

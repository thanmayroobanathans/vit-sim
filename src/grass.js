// grass.js: owned by the grass agent (look pass, wave 1). Contract with main.js, which must not change:
//   buildGrass({ THREE, data, heightAt, buildings, ground, preset, scene }) -> { group, update(camera, dt), stats }
// group is added to the scene once; update runs every frame after the player moves.
//
// Upright tufts of grass near the camera, in clumps with ground showing between them. Where: only on grass-like
// land cover (grass, park, big pitches, woods sparsely), never on paths, roads, paving, water or inside buildings: a
// 1 px/m mask painted here from the same OSM areas ground.js paints. How: two rings of cells that follow the camera
// (a dense near ring, a sparser far ring), each one instanced mesh (2 draw calls). Cells are recycled toroidally when
// the camera crosses a cell edge and the live tufts are packed into one buffer, so nothing is allocated per frame and
// only real grass is drawn. Each tuft is one clump (~0.6 m apart): its blades share height, colour and facing.
// Shading: blade roots take the painted ground's own colour (sampled from the ground texture), only the tips carry
// their own, so where grass ends there is no edge. Wind is a drifting gust field from a noise texture (slow, big)
// over a small per-clump flutter. With distance the tufts thin out by rank and their tips fade to the ground colour,
// handing off to the painted ground. Grass is drawn on layer 1 so the sun-shadow pass (layer 0) skips it: blades
// receive shadows but cast none.
import * as THREE from 'three';
import { U, LIGHT, FOG } from './look.js';
import { toPts, rng, area } from './geom.js';

// Two rings per preset. cell: m; sites: clump sites per cell side (cell / sites = clump spacing); R: ring radius (m);
// blades per tuft; w: blade width factor; spread: tuft radius (m); fade: [in0, in1, out0, out1] metres of the
// density ramp (thins by rank in, then out).
export const GRASS = {
  low: [
    { cell: 4, sites: 6, R: 14, blades: 6, w: 1.3, spread: 0.18, fade: [-2, -1, 6, 14], seed: 1 },
    { cell: 8, sites: 6, R: 34, blades: 4, w: 1.6, spread: 0.24, fade: [8, 13, 14, 34], seed: 2 },
  ],
  high: [
    { cell: 4, sites: 7, R: 22, blades: 8, w: 1.1, spread: 0.17, fade: [-2, -1, 9, 22], seed: 1 },
    { cell: 8, sites: 6, R: 70, blades: 5, w: 1.5, spread: 0.24, fade: [12, 20, 22, 70], seed: 2 },
  ],
};

// Land cover -> mask colour: R density, G greenness (watered), B height (255 = 0.75 m). Pitches smaller than a
// football field are mostly hard courts in OSM, so they get none.
const COVER = { grass: [255, 60, 120], park: [255, 130, 115], wood: [120, 90, 200], pitch: [255, 220, 45] };
const MIN_PITCH = 3000; // m2

// Wind, shared by the shader and windBend() (tests). Gusts: a noise field `gustScale` m per repeat drifting downwind
// at `gustSpeed` m/s; flutter: a small per-clump wobble whose size follows the gust. Bend is tip offset per metre of
// blade height.
export const WIND = { dir: [0.8, 0.6], gustScale: 70, gustSpeed: 2.2, rippleScale: 11, rippleSpeed: 3.5, rest: 0.05, gust: 0.34, ripple: 0.08, flutter: 0.05, hz: 0.55 };
const f = v => v.toFixed(4);

// The JS twin of the shader's wind (keep in step): gust and ripple are noise samples 0..1, phase is the clump's own.
export function windBend(gust, ripple, phase, time) {
  const s = x => Math.min(1, Math.max(0, x));
  const g = s((gust - 0.35) / 0.5), gs = g * g * (3 - 2 * g);
  const flutter = Math.sin(time * WIND.hz * 6.2832 + phase * 6.2832) * (0.35 + 0.65 * gs);
  return WIND.rest + WIND.gust * gs + WIND.ripple * (ripple - 0.5) + WIND.flutter * flutter;
}

// Integer hash -> 0..1, so every clump site has fixed random values wherever and whenever its cell is filled.
export function ihash(a, b, c) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Tileable smooth value noise (4 octaves), S x S bytes. The GPU samples it as a texture; noiseAt() reads it the same
// way on the CPU (bilinear, repeating; u, v in repeats), so placement and wind use one noise.
export function makeNoise(S = 64, seed = 7) {
  const r = rng(seed), acc = new Float32Array(S * S);
  for (const [g, amp] of [[4, 1], [8, 0.5], [16, 0.25], [32, 0.125]]) {
    const L = Float32Array.from({ length: g * g }, r);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const u = i * g / S, v = j * g / S, i0 = Math.floor(u), j0 = Math.floor(v);
      let fu = u - i0, fv = v - j0; fu = fu * fu * (3 - 2 * fu); fv = fv * fv * (3 - 2 * fv);
      const p = (a, b) => L[((b + g) % g) * g + ((a + g) % g)];
      acc[j * S + i] += amp * ((p(i0, j0) * (1 - fu) + p(i0 + 1, j0) * fu) * (1 - fv) + (p(i0, j0 + 1) * (1 - fu) + p(i0 + 1, j0 + 1) * fu) * fv);
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const a of acc) { lo = Math.min(lo, a); hi = Math.max(hi, a); }
  return Uint8Array.from(acc, a => Math.round((a - lo) / (hi - lo) * 255));
}
export function noiseAt(T, S, u, v) {
  const x = u * S - 0.5, y = v * S - 0.5, i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const m = k => ((k % S) + S) % S, i0 = m(i), i1 = m(i + 1), j0 = m(j) * S, j1 = m(j + 1) * S;
  return ((T[j0 + i0] * (1 - fx) + T[j0 + i1] * fx) * (1 - fy) + (T[j1 + i0] * (1 - fx) + T[j1 + i1] * fx) * fy) / 255;
}

export const slotOf = (ci, cj, N) => (((cj % N) + N) % N) * N + (((ci % N) + N) % N); // toroidal cell -> slot

// Fill one cell's clump sites into out (8 floats each: x, y, z, facing | height, green, rank, value). Returns the
// count. env: { mask(x, z, M) writes [density, green, height] 0..1 into M, heightAt, noise(u, v) 0..1 }.
export function fillCell(out, o, ci, cj, spec, env, M) {
  const { cell, sites, seed } = spec, step = cell / sites;
  let n = 0;
  for (let b = 0; b < sites; b++) for (let a = 0; a < sites; a++) {
    const si = ci * sites + a, sj = cj * sites + b;
    const x = (si + 0.1 + 0.8 * ihash(si, sj, seed)) * step, z = (sj + 0.1 + 0.8 * ihash(si, sj, seed + 11)) * step;
    env.mask(x, z, M);
    const dens = M[0];
    if (dens < 0.1) continue;
    // bare patches a few metres across, more of them where cover is thin: ground shows between clumps
    if (env.noise(x / 13, z / 13) + 0.35 * ihash(si, sj, seed + 23) < 1.02 - 0.62 * dens) continue;
    const k = o + n * 8, r3 = ihash(si, sj, seed + 37);
    out[k] = x; out[k + 1] = env.heightAt(x, z) - 0.02; out[k + 2] = z; out[k + 3] = r3 * 6.2832;
    out[k + 4] = M[2] * 0.75 * (0.55 + 0.9 * env.noise(x / 31 + 0.37, z / 31)) * (0.8 + 0.4 * r3);
    out[k + 5] = Math.min(1, M[1] + 0.35 * (env.noise(x / 47 + 0.61, z / 47) - 0.5));
    out[k + 6] = ihash(si, sj, seed + 53); out[k + 7] = ihash(si, sj, seed + 71);
    n++;
  }
  return n;
}

// The mask: grass-like cover painted at 1 px/m, then everything grass must avoid painted black over it.
function paintMask(data, x0, z0, W, D) {
  const c = document.createElement('canvas'); c.width = Math.ceil(W); c.height = Math.ceil(D);
  const ctx = c.getContext('2d', { willReadFrequently: true }), X = x => x - x0, Z = z => z - z0;
  const ring = r => { ctx.moveTo(X(r[0][0]), Z(r[0][1])); for (const p of r) ctx.lineTo(X(p[0]), Z(p[1])); ctx.closePath(); };
  const fill = (rings, style) => { ctx.fillStyle = style; ctx.beginPath(); rings.map(toPts).forEach(ring); ctx.fill('evenodd'); };
  for (const k of ['grass', 'park', 'wood', 'pitch']) for (const a of data.areas) if (a.k === k) {
    if (k === 'pitch' && Math.abs(area(toPts(a.rings[0]))) < MIN_PITCH) continue;
    fill(a.rings, `rgb(${COVER[k]})`);
  }
  for (const a of data.areas) if (a.k === 'paving' || a.k === 'water') fill(a.rings, '#000');
  ctx.strokeStyle = '#000'; ctx.lineCap = ctx.lineJoin = 'round';
  for (const b of data.buildings) { fill(b.rings, '#000'); ctx.lineWidth = 1.2; ctx.stroke(); } // no blades through walls
  for (const p of data.paths) {
    const pts = toPts(p.p);
    ctx.lineWidth = p.w + 1.2; ctx.beginPath(); ctx.moveTo(X(pts[0][0]), Z(pts[0][1]));
    for (const q of pts) ctx.lineTo(X(q[0]), Z(q[1]));
    ctx.stroke();
  }
  const px = ctx.getImageData(0, 0, c.width, c.height).data, w = c.width, h = c.height;
  return (x, z, M) => { // bilinear, so edges are soft and the density threshold sits half a metre inside them
    const fx = x - x0 - 0.5, fz = z - z0 - 0.5, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
    if (i < 0 || j < 0 || i + 1 >= w || j + 1 >= h) { M[0] = 0; return; }
    const a = (j * w + i) * 4, b = a + 4, cc = a + w * 4, d = cc + 4;
    for (let ch = 0; ch < 3; ch++) M[ch] = ((px[a + ch] * (1 - u) + px[b + ch] * u) * (1 - v) + (px[cc + ch] * (1 - u) + px[d + ch] * u) * v) / 255;
  };
}

// One tuft: blades in normalised height (y 0..1 of the clump's height), base offsets in metres, and `lean`, the
// outward lean of each vertex per metre of height. Normals point out of a rounded tuft (blended to up in the shader).
function tuftGeometry(blades, wMul, spread, seed) {
  const r = rng(seed), pos = [], nrm = [], lean = [], idx = [];
  for (let k = 0; k < blades; k++) {
    const a = r() * 6.2832, rad = k ? spread * Math.sqrt(r()) : 0, bx = Math.cos(a) * rad, bz = Math.sin(a) * rad;
    const h = k ? 0.55 + 0.45 * r() : 1, ln = 0.12 + 0.22 * r() * (rad / spread + 0.3);
    const la = a + (r() - 0.5) * 0.8, lx = Math.cos(la) * ln, lz = Math.sin(la) * ln; // leans away from the centre
    const yaw = r() * 3.1416, wx = Math.cos(yaw), wz = Math.sin(yaw), w = 0.07 * wMul * (0.8 + 0.4 * r());
    const base = pos.length / 3;
    for (const [t, half] of [[0, 0.5], [0.5, 0.4], [1, 0]]) {
      const bend = Math.pow(t, 1.6); // straight at the root, curving toward the tip
      for (const s of half ? [-1, 1] : [0]) {
        pos.push(bx + wx * w * half * s, t * h, bz + wz * w * half * s);
        lean.push(lx * bend * h, lz * bend * h);
        const n = new THREE.Vector3(bx + lx * bend, 0.45 + t * h * 0.4, bz + lz * bend).normalize();
        nrm.push(n.x, n.y, n.z);
      }
    }
    idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('lean', new THREE.Float32BufferAttribute(lean, 2));
  g.setIndex(idx);
  return g;
}

const VERT = /* glsl */`
  attribute vec2 lean;
  attribute vec4 iA, iB; // x y z facing | height green rank value
  uniform sampler2D uNoise, uGround; uniform vec4 uRect, uFade; uniform float uTime;
  uniform vec3 uDry, uGreen;
  varying vec3 vWorld, vN, vCol; varying float vT;
  void main() {
    vec3 root = iA.xyz;
    float d = distance(cameraPosition.xz, root.xz);
    float dens = smoothstep(uFade.x, uFade.y, d) * (1.0 - smoothstep(uFade.z, uFade.w, d));
    float grow = clamp((dens - iB.z) * 12.0, 0.0, 1.0); // thinned by rank: a clump sinks away, never pops
    float h = iB.x * grow, t = position.y;
    float c = cos(iA.w), s = sin(iA.w); mat2 rot = mat2(c, s, -s, c);
    vec2 xz = rot * (position.xz * mix(0.4, 1.0, grow) + lean * h);
    // wind: slow gusts drifting downwind, a faster ripple, and a small per-clump flutter that grows in the gusts
    vec2 wd = vec2(${f(WIND.dir[0])}, ${f(WIND.dir[1])});
    float gust = texture2D(uNoise, root.xz / ${f(WIND.gustScale)} - wd * uTime * ${f(WIND.gustSpeed / WIND.gustScale)}).r;
    float ripple = texture2D(uNoise, root.xz / ${f(WIND.rippleScale)} - wd * uTime * ${f(WIND.rippleSpeed / WIND.rippleScale)}).g;
    float gs = smoothstep(0.35, 0.85, gust);
    float flutter = sin(uTime * ${f(WIND.hz * 6.2832)} + iB.w * 6.2832) * (0.35 + 0.65 * gs);
    float bend = ${f(WIND.rest)} + ${f(WIND.gust)} * gs + ${f(WIND.ripple)} * (ripple - 0.5) + ${f(WIND.flutter)} * flutter;
    vec2 off = (wd * bend + vec2(-wd.y, wd.x) * ${f(WIND.flutter)} * 0.5 * flutter) * h * t * t;
    vec3 wp = vec3(root.x + xz.x + off.x, root.y + t * h * (1.0 - 0.5 * bend * bend * t), root.z + xz.y + off.y);
    vWorld = wp; vT = t;
    vec3 n = normal; n.xz = rot * n.xz;
    vN = normalize(mix(vec3(0.0, 1.0, 0.0), n, 0.55 * t)); // roots light exactly like the ground under them
    // colour: the painted ground at the root, the clump's own tip colour above; far tips fade back to the ground
    vec2 uv = (root.xz - uRect.xy) / uRect.zw;
    vec3 ground = texture2D(uGround, vec2(uv.x, 1.0 - uv.y)).rgb;
    vec3 tip = mix(uDry, uGreen, iB.y) * (0.78 + 0.44 * iB.w);
    float k = smoothstep(0.0, 0.85, t) * (1.0 - 0.7 * smoothstep(uFade.w * 0.45, uFade.w, d));
    vCol = mix(ground, tip, k) * (1.0 - 1.1 * t * (1.0 - t)); // darker inside the clump: clumps read apart
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }`;

const FRAG = /* glsl */`${LIGHT}${FOG}
  uniform float uNight;
  varying vec3 vWorld, vN, vCol; varying float vT;
  void main() {
    vec3 n = normalize(vN);
    float sh = shadowAt(vWorld + n * 0.12);
    vec3 col = twoTone(vCol, n, sh);
    // thin blades glow at the tips when a low sun is behind them
    float back = pow(max(dot(normalize(vWorld - cameraPosition), uSunDir), 0.0), 6.0) * vT * sh * (1.0 - uNight);
    col += vCol * uSunTint * back * 0.45;
    gl_FragColor = vec4(fog(col, vWorld), 1.0);
    #include <colorspace_fragment>
  }`;

export function buildGrass({ data, heightAt, ground, preset }) {
  const group = new THREE.Group(), stats = { instances: 0, triangles: 0, calls: 2, capacity: 0 };
  const t = data.terrain, x0 = t.x0, z0 = t.z0, W = t.dx * (t.nx - 1), D = t.dz * (t.nz - 1);
  const S = 64, table = makeNoise(S);
  const noiseTex = new THREE.DataTexture(Uint8Array.from({ length: S * S * 4 }, (_, i) => table[(i >> 2) + ((i & 3) === 1 ? 23 * S + 41 : 0) & (S * S - 1)]), S, S);
  noiseTex.wrapS = noiseTex.wrapT = THREE.RepeatWrapping; noiseTex.magFilter = noiseTex.minFilter = THREE.LinearFilter;
  noiseTex.needsUpdate = true; // r: the table; g: the same table shifted, an independent-looking second channel
  const env = { mask: paintMask(data, x0, z0, W, D), heightAt, noise: (u, v) => noiseAt(table, S, u, v) };
  const M = new Float32Array(3), uTime = { value: 0 };

  const rings = (GRASS[preset] || GRASS.high).map(spec => {
    const h = Math.ceil(spec.R / spec.cell) + 1, N = 2 * h + 1, cap = spec.sites * spec.sites;
    const store = new Float32Array(N * N * cap * 8), cnt = new Int32Array(N * N);
    const keyI = new Int32Array(N * N).fill(-1 << 30), keyJ = new Int32Array(N * N).fill(-1 << 30);
    const base = tuftGeometry(spec.blades, spec.w, spec.spread, spec.seed * 101);
    const geo = new THREE.InstancedBufferGeometry();
    for (const k of ['position', 'normal', 'lean']) geo.setAttribute(k, base.getAttribute(k));
    geo.setIndex(base.getIndex());
    const buf = new THREE.InstancedInterleavedBuffer(new Float32Array(store.length), 8).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iA', new THREE.InterleavedBufferAttribute(buf, 4, 0));
    geo.setAttribute('iB', new THREE.InterleavedBufferAttribute(buf, 4, 4));
    geo.instanceCount = 0;
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...U, uTime, uNoise: { value: noiseTex }, uGround: { value: ground.texture }, uRect: { value: new THREE.Vector4(x0, z0, W, D) },
        uFade: { value: new THREE.Vector4(...spec.fade) }, uDry: { value: new THREE.Color('#c8b574') }, uGreen: { value: new THREE.Color('#93a34a') } },
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false; mesh.layers.set(1); mesh.name = `grass-${spec.R}`;
    group.add(mesh);
    stats.capacity += N * N * cap;
    let lastI = NaN, lastJ = NaN;
    return { spec, tris: base.getIndex().count / 3, geo, update(cx, cz) {
      const { cell } = spec, ci = Math.floor(cx / cell), cj = Math.floor(cz / cell);
      if (ci === lastI && cj === lastJ) return;
      lastI = ci; lastJ = cj;
      for (let j = cj - h; j <= cj + h; j++) for (let i = ci - h; i <= ci + h; i++) {
        const s = slotOf(i, j, N);
        if (keyI[s] !== i || keyJ[s] !== j) { keyI[s] = i; keyJ[s] = j; cnt[s] = fillCell(store, s * cap * 8, i, j, spec, env, M); }
      }
      // pack the live cells inside the ring (corners of the square window skipped) into the GPU buffer
      // (and the far ring's cells wholly inside its fade-in, where every clump is sunk)
      const out = buf.array, lim = (spec.R + 1.5 * cell) ** 2, inner = Math.max(0, spec.fade[0] - 0.75 * cell) ** 2;
      let n = 0;
      for (let s = 0; s < N * N; s++) {
        const dx = (keyI[s] + 0.5) * cell - cx, dz = (keyJ[s] + 0.5) * cell - cz, d2 = dx * dx + dz * dz;
        if (d2 > lim || d2 < inner) continue;
        for (let k = s * cap * 8, e = k + cnt[s] * 8; k < e; k++) out[n++] = store[k];
      }
      geo.instanceCount = n / 8; buf.needsUpdate = true;
    } };
  });

  function update(camera, dt) {
    camera.layers.enable(1); // grass lives on layer 1: drawn by the view camera, skipped by the shadow camera
    uTime.value += dt;
    let inst = 0, tris = 0;
    for (const r of rings) { r.update(camera.position.x, camera.position.z); inst += r.geo.instanceCount; tris += r.geo.instanceCount * r.tris; }
    stats.instances = inst; stats.triangles = tris;
  }
  return { group, update, stats };
}

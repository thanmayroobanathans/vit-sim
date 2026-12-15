// water.js: owned by the water agent (look pass, wave 1). Contract with main.js, which must not change:
//   buildWater({ THREE, data, heightAt, buildings, ground, preset, scene }) -> { group, update(camera, dt), stats }
// group is added to the scene once; update runs every frame after the player moves.
//
// Stylised water for every water area OSM maps (VIT Lake, the pond to the south). One merged mesh, one draw call:
// each body is its exact polygon, subdivided so the surface follows the terrain. The
// level is a flat sheet just above the lowest shore point; where the ground rises above it the surface rides 0.25 m
// over the ground (ground.js paints water there too), so it never floats, never z-fights and never shows a wall.
// Shading: two-tone lit body (shallow near the shore, deeper out), sky-gradient reflection by Fresnel, a dark band
// of reflected far-bank trees (warm window streaks in it at night), ripple normals from a baked slope texture, sun
// (and moon) glint that grows at golden hour, a wet dark rim and broken foam at the shore, then fog. High adds a
// second ripple layer and a finer mesh; Low is the same single shader with one ripple tap.
import * as THREE from 'three';
import { U, LIGHT, FOG, palette } from './look.js';
import { SKY_U, SKYGRAD } from './sky.js';
import { toPts, rng } from './geom.js';

const LIFT = 0.25; // metres the surface stays above the ground where the ground rises over the water level

// Distance from (x, z) to the nearest edge of any ring (rings: arrays of [x, z]).
export function shoreDist(rings, x, z) {
  let best = Infinity;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, az] = r[j], [bx, bz] = r[i], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
    const t = L ? Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / L)) : 0;
    best = Math.min(best, (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2);
  }
  return Math.sqrt(best);
}

// One water body: positions (x, y, z), shore distance, depth, triangle indices. The exact polygon (earcut), then
// longest-edge bisection until no edge is longer than `cell`: the surface follows the ground and shore distance
// interpolates well (earcut alone leaves long slivers across the lake). Pure apart from heightAt.
export function waterBody(rings, heightAt, cell) {
  const pts = rings.map(r => { const p = r.slice(); if (p.length > 1 && p[0][0] === p.at(-1)[0] && p[0][1] === p.at(-1)[1]) p.pop(); return p; });
  const level = Math.min(...pts[0].map(([x, z]) => heightAt(x, z))) + LIFT;
  const V = p => new THREE.Vector2(p[0], p[1]);
  const P = pts.flat(), tris = THREE.ShapeUtils.triangulateShape(pts[0].map(V), pts.slice(1).map(r => r.map(V)));
  const mids = new Map(), index = [], d2 = (i, j) => (P[i][0] - P[j][0]) ** 2 + (P[i][1] - P[j][1]) ** 2;
  const mid = (a, b) => {
    const k = Math.min(a, b) * 1e7 + Math.max(a, b);
    if (!mids.has(k)) mids.set(k, P.push([(P[a][0] + P[b][0]) / 2, (P[a][1] + P[b][1]) / 2]) - 1);
    return mids.get(k);
  };
  const split = (a, b, c) => { // keeps the winding
    const ab = d2(a, b), bc = d2(b, c), ca = d2(c, a);
    if (Math.max(ab, bc, ca) <= cell * cell) return index.push(a, b, c);
    if (bc > ab && bc >= ca) return split(b, c, a);
    if (ca > ab) return split(c, a, b);
    const m = mid(a, b); split(a, m, c); split(m, b, c);
  };
  for (const t of tris) {
    const [a, b, c] = t.map(i => P[i]); // face up (+y): in x-z that is a negative cross product
    if ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0) t.reverse();
    split(...t);
  }
  const pos = [], shore = [], depth = [];
  for (const [x, z] of P) {
    const h = heightAt(x, z), y = Math.max(level, h + LIFT);
    pos.push(x, y, z); shore.push(shoreDist(pts, x, z)); depth.push(y - h);
  }
  return { pos, shore, depth, index, level };
}

// Tileable ripple heights and slopes on an S x S tile: a sum of waves with whole-number wave vectors (so it tiles) in
// all directions. Unlike value noise it has no lattice, so grazing views show no grid lines. Pure.
export function ripples(S, seed = 5) {
  const r = rng(seed), waves = [];
  for (let k = 0; k < 28; k++) {
    const a = r() * Math.PI * 2, f = 3 + r() * 9, kx = Math.round(Math.cos(a) * f), kz = Math.round(Math.sin(a) * f);
    if (kx || kz) waves.push([kx, kz, r() * Math.PI * 2, 1 / Math.hypot(kx, kz)]);
  }
  const h = new Float32Array(S * S), sx = new Float32Array(S * S), sz = new Float32Array(S * S);
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) for (const [kx, kz, ph, amp] of waves) {
    const t = 2 * Math.PI * (kx * i + kz * j) / S + ph, k = j * S + i;
    h[k] += amp * Math.sin(t); sx[k] += amp * kx * Math.cos(t); sz[k] += amp * kz * Math.cos(t);
  }
  const m = a => a.reduce((x, v) => Math.max(x, Math.abs(v)), 1e-6), mh = m(h), ms = Math.max(m(sx), m(sz));
  return { h: h.map(v => 0.5 + 0.5 * v / mh), sx: sx.map(v => v / ms), sz: sz.map(v => v / ms) };
}

// R, G: ripple slopes (x, z) as 0.5 +- 0.5; B: the ripple height (foam breakup, glitter, night streaks).
function rippleTexture() {
  const S = 128, { h, sx, sz } = ripples(S), px = new Uint8Array(S * S * 4);
  for (let k = 0; k < S * S; k++) px.set([127.5 + sx[k] * 127.5, 127.5 + sz[k] * 127.5, h[k] * 255, 255], k * 4);
  const t = new THREE.DataTexture(px, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

export function buildWater({ data, heightAt, preset }) {
  const high = preset === 'high', cell = high ? 9 : 12, group = new THREE.Group();
  const bodies = data.areas.filter(a => a.k === 'water').map(a => waterBody(a.rings.map(toPts), heightAt, cell));
  const stats = { bodies: bodies.length, drawCalls: bodies.length ? 1 : 0, triangles: 0, cell };
  if (!bodies.length) return { group, update() {}, stats };

  const pos = [], shore = [], depth = [], index = [];
  for (const b of bodies) {
    const base = pos.length / 3;
    pos.push(...b.pos); shore.push(...b.shore); depth.push(...b.depth); index.push(...b.index.map(i => i + base));
  }
  stats.triangles = index.length / 3; stats.levels = bodies.map(b => +b.level.toFixed(2));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aShore', new THREE.Float32BufferAttribute(shore, 1));
  geo.setAttribute('aDepth', new THREE.Float32BufferAttribute(depth, 1));
  geo.setIndex(index);
  geo.computeBoundingSphere();

  const time = { value: 0 }, col = hex => new THREE.Color(hex);
  const mat = new THREE.ShaderMaterial({
    defines: high ? { HIGH: 1 } : {},
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2,
    uniforms: { ...U, ...SKY_U, uTime: time, uRipple: { value: rippleTexture() },
      uDeep: { value: col(palette.water).multiplyScalar(0.62) }, uShallow: { value: col(palette.water).lerp(col(palette.ground), 0.3) },
      uBank: { value: col(palette.crowns[0]) } },
    vertexShader: /* glsl */`
      attribute float aShore, aDepth;
      varying vec3 vWorld; varying vec2 vSD;
      void main() { vWorld = position; vSD = vec2(aShore, aDepth); gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`${LIGHT}${FOG}${SKYGRAD}
      uniform sampler2D uRipple; uniform float uTime, uRain, uNight;
      uniform vec3 uDeep, uShallow, uBank, uWindow, uSunColor, uSunTrue, uMoonDir;
      varying vec3 vWorld; varying vec2 vSD;
      void main() {
        vec3 toEye = cameraPosition - vWorld; float dist = length(toEye); vec3 v = toEye / dist;
        vec2 p = vWorld.xz;
        vec4 rp = texture2D(uRipple, p / 11.0 + uTime * vec2(0.011, 0.007));
        vec2 s = rp.rg - 0.5;
        #ifdef HIGH
        vec4 rq = texture2D(uRipple, mat2(0.8, 0.6, -0.6, 0.8) * p / 4.3 + uTime * vec2(-0.019, 0.013));
        s += (rq.rg - 0.5) * 0.7; rp.b = mix(rp.b, rq.b, 0.4);
        #endif
        float amp = (0.35 + 0.6 * uRain) / (1.0 + dist / 120.0);       // calmer with distance: no far shimmer
        vec3 n = normalize(vec3(-s.x * amp, 1.0, -s.y * amp)), up = vec3(0.0, 1.0, 0.0);
        float shore = vSD.x, shadow = shadowAt(vWorld + up * 0.12);

        // body: lighter and earthier in the shallows, deeper out; the world's two-tone light
        vec3 albedo = mix(uShallow, uDeep, smoothstep(1.0, 14.0, shore) * smoothstep(0.1, 1.2, vSD.y)) * (1.0 - 0.2 * uRain);
        vec3 body = twoTone(albedo, up, shadow);

        // reflection: the sky gradient, with the tree line of the far bank as a dark band just over the horizon
        vec3 r = reflect(-v, n); r.y = abs(r.y);
        vec3 refl = skyGrad(r);
        vec3 bank = uBank * mix(uShadeMul, uSunTint, 0.45);
        vec2 side = normalize(vec2(-v.z, v.x) + 1e-5);
        float streak = smoothstep(0.55, 0.8, texture2D(uRipple, vec2(dot(p, side) / 5.0, dot(p, v.xz) / 60.0 + rp.b * 0.1)).b);
        bank += uWindow * uNight * streak * 0.35;                           // lit windows across the water, faint and warm
        refl = mix(refl, bank, (1.0 - smoothstep(0.02, 0.12, r.y)) * 0.8);
        float fres = 0.08 + 0.92 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
        vec3 col = mix(body, refl, fres * 0.8 * (1.0 - 0.3 * uRain));

        // glint: the sun, a long warm path at golden hour; the moon's small cold one at night
        vec3 rr = reflect(-v, n);
        float low = 1.0 - smoothstep(0.08, 0.5, uSunTrue.y), sunVis = smoothstep(-0.02, 0.03, uSunTrue.y);
        float g = pow(max(dot(rr, uSunTrue), 0.0), mix(500.0, 90.0, low)) * mix(2.5, 5.0, low);
        #ifdef HIGH
        g += smoothstep(0.72, 0.85, rp.b) * pow(max(dot(rr, uSunTrue), 0.0), 30.0) * 1.5 * low; // glitter in the path
        #endif
        col += uSunColor * g * sunVis * shadow * (1.0 - uRain);
        col += vec3(0.6, 0.68, 0.85) * pow(max(dot(rr, uMoonDir), 0.0), 400.0) * 1.5 * uNight * (1.0 - uRain);

        // shore: a wet, darker rim, then broken foam at the edge
        col *= mix(0.72, 1.0, smoothstep(0.8, 5.0, shore));
        float foam = 1.0 - smoothstep(0.15, 0.7 + 1.2 * rp.b, shore);
        col = mix(col, twoTone(vec3(0.82, 0.8, 0.72), up, shadow), foam * 0.45);
        gl_FragColor = vec4(fog(col, vWorld), 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'water';
  group.add(mesh);
  return { group, update(camera, dt) { time.value += dt; }, stats };
}

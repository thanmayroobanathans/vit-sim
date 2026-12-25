// look.js: THE place the campus's look lives: the palette (from DESIGN.md) and the shared shader chunks.
//
// Sky, fog and light are not fixed colours: they come from the time-of-day table in tod.js, and applyTime(hour)
// writes them into the shared uniforms U every frame. Every material spreads U in and ends with the same fog() call,
// so one change here moves the whole world, and nothing pops out at distance.
//
// Colours are sRGB hex; THREE.Color converts them to linear for the shaders.
import * as THREE from 'three';
import { sample, lightVector } from './tod.js';

export const palette = {
  // buildings: walls, trim and roofs come per archetype from data/vit-style.json (buildings.js); these are fallbacks
  wall: '#e3d3b5', wallJitter: 0.05, roof: '#b9ae9c', roofPitched: '#a8735a', trim: '#f4ebda', base: '#b9a98e',
  glass: '#4e5b66', window: '#ffc67a',
  // ground paint: dusty dry-season grass, bare earth, warm paving
  ground: '#b3a470', grass: '#9c9a55', park: '#8f9a52', wood: '#6d7c3c', pitch: '#a2a45c',
  water: '#4f7f8c', path: '#cdbfa6', road: '#5b5853', steps: '#c7bba5', paving: '#bfb4a2', rail: '#7a7166',
  // trees: lots of them, deep to light green, jittered per tree
  crowns: ['#3f5a28', '#647f35', '#56702f', '#4d6a2c'], conifer: '#3e5530', trunk: '#6b5a48',
  // the player, and the game's own accent (not VIT's colours)
  body: '#f2e6d8', accent: '#ff7a2f',
  fogHeight: [0.00008, 1 / 35, 0.9], fogDesat: 0.15, // height density, height falloff (1/m), max fog
};

const v3 = a => new THREE.Vector3(...a);
const flat = () => { const t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 128]), 1, 1); t.needsUpdate = true; return t; };
const lin = hex => new THREE.Color(hex);

// Shared uniforms: every material spreads these in. Values are set by applyTime().
export const U = {
  uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunTint: { value: v3([1, 1, 1]) }, uShadeMul: { value: v3([0.5, 0.5, 0.6]) },
  uBounce: { value: v3([0.1, 0.07, 0.04]) }, uHorizon: { value: lin('#e9dcc0') }, uHorizonSun: { value: lin('#f6ecd4') },
  uFog: { value: new THREE.Vector4(0.00022, ...palette.fogHeight) }, uFogDesat: { value: palette.fogDesat },
  uSkyTop: { value: lin('#3f86d1') }, uSkyMid: { value: lin('#7fb2e0') }, uSunColor: { value: lin('#fff1d6') },
  uNight: { value: 0 }, uWindow: { value: lin(palette.window) }, uGlassKey: { value: lin(palette.glass) },
  // sun shadows (shadows.js fills these on presets that have them; uShadowOn 0 = no map, everything lit)
  uShadowMap: { value: null }, uShadowMat: { value: new THREE.Matrix4() }, uShadowOn: { value: 0 },
  uShadowTexel: { value: 1 / 2048 }, uShadowBias: { value: 0.0002 },
  // 1 = the realistic look (soft Lambert sun, sky-dome ambient, specular, Fresnel sky reflection); 0 = the painted
  // two-tone look. Settings > Look flips it live (no reload: every shader branches on this one uniform).
  uRealism: { value: 1 },
  // Low has no post pass: fog() and the sky grade and vignette in the shader instead (post.js sets uGradeOn).
  uGradeOn: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
  // surface detail (textures.js fills these once the WebP maps arrive; until then they are flat grey = no change).
  // uDetailOn: 0 off, 1 albedo detail, 2 detail + normal maps
  uDetailOn: { value: 0 }, uGroundDet: { value: flat() }, uGroundNrmA: { value: flat() }, uGroundNrmB: { value: flat() },
  uWallDet: { value: flat() }, uWallNrm: { value: flat() },
};

// Write the time-of-day table at `hour` into U. uSunDir is where the light comes from: the sun by day, a high moon
// at night (the sky dome draws its disc there too).
const srgb = (c, a) => c.setRGB(a[0], a[1], a[2], THREE.SRGBColorSpace);
export function applyTime(hour) {
  const t = sample(hour);
  srgb(U.uSkyTop.value, t.skyTop); srgb(U.uSkyMid.value, t.skyMid); srgb(U.uHorizon.value, t.horizon);
  srgb(U.uHorizonSun.value, t.horizonSun); srgb(U.uSunColor.value, t.sun);
  U.uSunTint.value.set(...t.sunTint); U.uShadeMul.value.set(...t.shadeMul); U.uBounce.value.set(...t.bounce);
  U.uFog.value.x = t.fog; U.uNight.value = t.night;
  U.uSunDir.value.set(...lightVector(hour));
  return t;
}

// Two-tone lighting. One sun; each fragment is lit or in shade with a tight terminator. Shade multiplies the
// surface's own colour (it keeps its hue: red stays red, grass stays green) and never gets brighter than ~60% of lit.
// `shadow` is shadowAt(world position): the sun depth map from shadows.js (0 = in cast shadow, 1 = lit). Pass the
// position nudged along the normal (wp + n * 0.12) so a surface never shadows itself (acne).
export const LIGHT = /* glsl */`
uniform sampler2D uShadowMap; uniform mat4 uShadowMat; uniform float uShadowOn, uShadowTexel, uShadowBias;
vec3 gV = vec3(0.0, 1.0, 0.0); float gGloss = 0.0, gAO = 1.0;
float shadowAt(vec3 wp) {
  gV = normalize(cameraPosition - wp);
  if (uShadowOn < 0.5) return 1.0;
  vec4 p = uShadowMat * vec4(wp, 1.0); vec3 q = p.xyz / p.w * 0.5 + 0.5;
  if (q.x < 0.0 || q.y < 0.0 || q.x > 1.0 || q.y > 1.0 || q.z > 1.0) return 1.0;
  // 2x2 bilinear-weighted comparisons at four points 1 texel apart: smooth edges, no texel stair-steps
  vec2 t = q.xy / uShadowTexel - 0.5, f = fract(t), base = (floor(t) + 0.5) * uShadowTexel;
  float s = 0.0;
  for (int i = -1; i <= 1; i += 2) for (int j = -1; j <= 1; j += 2) {
    vec2 o = base + vec2(float(i), float(j)) * 0.5 * uShadowTexel;
    float a = step(q.z - uShadowBias, texture2D(uShadowMap, o).r);
    float b = step(q.z - uShadowBias, texture2D(uShadowMap, o + vec2(uShadowTexel, 0.0)).r);
    float c = step(q.z - uShadowBias, texture2D(uShadowMap, o + vec2(0.0, uShadowTexel)).r);
    float d = step(q.z - uShadowBias, texture2D(uShadowMap, o + vec2(uShadowTexel)).r);
    s += mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }
  s *= 0.25;
  float edge = max(abs(q.x * 2.0 - 1.0), abs(q.y * 2.0 - 1.0));
  return mix(s, 1.0, smoothstep(0.75, 1.0, edge)); // fades out toward the rim: no shadow ends in a line
}
uniform vec3 uSunDir, uSunTint, uShadeMul, uBounce, uSkyTop, uSkyMid, uHorizon, uHorizonSun; uniform float uRealism;
#define LIGHT_DECLARES_SKY
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// Per-fragment state the realistic path reads. shadowAt() records the view vector (it is always called with the
// fragment's world position); a material may raise gGloss before twoTone() for shiny things (glass, wet paint).
vec3 skyAt(vec3 d) { // the sky dome's colour in direction d (reflections and ambient)
  float y = d.y;
  return y >= 0.0 ? mix(mix(uHorizon, uSkyMid, smoothstep(0.0, 0.25, y)), uSkyTop, smoothstep(0.25, 0.9, y))
                  : mix(uHorizon * 0.7, uShadeMul * 0.22 + uBounce * 1.4, smoothstep(0.0, -0.12, y)); // ground, trees below
}
vec3 realLight(vec3 albedo, vec3 n, float shadow) {
  float ndl = dot(n, uSunDir), nv = max(dot(n, gV), 0.02);
  vec3 sun = uSunTint * max(ndl, 0.0) * shadow * 1.3;
  // sky-dome ambient: the time table's shade colour from above, warm ground bounce from below
  float up = n.y * 0.5 + 0.5;
  vec3 amb = mix(uBounce * 2.2 + uShadeMul * 0.22, uShadeMul * 0.74, up);
  // light thrown back up by the sunlit ground (warm, laterite): what keeps shaded walls and eaves from going black
  amb += (1.0 - up) * uSunTint * vec3(1.0, 0.86, 0.68) * max(uSunDir.y, 0.0) * 0.36;
  amb *= gAO;
  // a little wrap on walls the sun just misses, so a building's two shaded faces still read apart
  amb += uSunTint * uShadeMul * 0.22 * clamp(ndl + 0.35, 0.0, 0.35) * (1.0 - abs(n.y));
  vec3 h = normalize(uSunDir + gV);
  float gloss = gGloss, pw = mix(24.0, 900.0, gloss * gloss);
  float f0 = mix(0.04, 0.35, gloss * gloss), F = f0 + (max(gloss, f0) - f0) * pow(1.0 - nv, 5.0); // rough: no edge mirror
  float spec = pow(max(dot(n, h), 0.0), pw) * (pw + 8.0) / 25.0 * max(ndl, 0.0) * shadow * mix(0.02, 0.6, gloss);
  vec3 refl = skyAt(reflect(-gV, n)) * F * mix(0.12, 1.0, gloss) * gAO;
  return (albedo * (sun + amb) * (1.0 - F * gloss) + refl + uSunTint * spec) * 0.68;
}
vec3 twoTone(vec3 albedo, vec3 n, float shadow) {
  if (uRealism > 0.5) return realLight(albedo, n, shadow);
  float ndl = dot(n, uSunDir);
  float lit = smoothstep(-0.05, 0.12, ndl) * shadow;
  float wall = 1.0 - abs(n.y);
  vec3 sun = albedo * uSunTint;
  vec3 form = albedo * mix(uShadeMul, vec3(0.80, 0.80, 0.86), 0.6) + albedo * uBounce * wall; // turned away: sees sky
  vec3 castShade = albedo * uShadeMul + albedo * uBounce * wall * 0.5;                            // in a cast shadow
  vec3 shade = ndl < 0.0 ? form : castShade;
  shade *= min(1.0, 0.6 * luma(sun) / max(luma(shade), 1e-4));
  sun *= mix(1.0, mix(0.82, 1.0, clamp(ndl, 0.0, 1.0)), wall); // two sunlit faces of a box still differ
  return mix(shade, sun, lit);
}`;

// Surface detail samplers (textures.js). Include after LIGHT in the few materials that use them.
export const DETAIL = /* glsl */`
uniform sampler2D uGroundDet, uGroundNrmA, uGroundNrmB, uWallDet, uWallNrm; uniform float uDetailOn;
vec2 nrm2(vec2 t) { return t * 2.0 - 1.0; }`;

// Fog to the horizon colour: exponential distance fog plus analytic height fog, capped so far silhouettes survive.
// The fog colour is the sky's horizon colour in the view direction, so terrain melts into the sky dome (sky.js).
export const FOG = /* glsl */`
#ifndef LIGHT_DECLARES_SKY
uniform vec3 uHorizon, uHorizonSun;
#endif
uniform vec4 uFog; uniform float uGradeOn; uniform vec2 uRes;
// the film pass's look for presets without one: gentle S-curve, a little saturation, warm cast, soft vignette
vec3 grade(vec3 c) {
  if (uGradeOn < 0.5) return c;
  vec3 s = clamp(c, 0.0, 1.0);
  c = mix(c, s * s * (3.0 - 2.0 * s), 0.22);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, 1.1) * vec3(1.02, 1.0, 0.975);
  vec2 q = gl_FragCoord.xy / uRes - 0.5;
  return c * (1.0 - 0.32 * dot(q, q));
} uniform float uFogDesat;
vec3 horizonColor(vec3 dir) {
  vec2 d = normalize(dir.xz + 1e-5), s = normalize(uSunDir.xz + 1e-5);
  return mix(uHorizon, uHorizonSun, pow(max(dot(d, s), 0.0), 4.0));
}
vec3 fog(vec3 col, vec3 wp) {
  vec3 v = wp - cameraPosition; float d = length(v), k = uFog.z;
  float fd = 1.0 - exp(-uFog.x * d);
  float hi = abs(v.y) > 0.01 ? (exp(-k * cameraPosition.y) - exp(-k * wp.y)) / (k * v.y) * d : exp(-k * cameraPosition.y) * d;
  float f = min(1.0 - (1.0 - fd) * exp(-uFog.y * max(hi, 0.0)), uFog.w);
  col = mix(col, vec3(dot(col, vec3(0.299, 0.587, 0.114))), uFogDesat * f);
  return grade(mix(col, horizonColor(v / max(d, 1e-3)), f));
}`;

// One shared material for anything coloured per vertex (trees, the player, hand-built landmarks). Instanced meshes
// with instance colours multiply them in where the vertex attribute aTint says so. Share it: a new ShaderMaterial
// per object costs a program switch.
export function solidMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexColors: true,
    vertexShader: /* glsl */`
      varying vec3 vCol, vN, vWorld;
      #ifdef USE_INSTANCING_COLOR
      attribute float aTint; // how much the per-instance colour applies (trees: crown 1, trunk 0)
      #endif
      void main() {
        mat4 m = modelMatrix;
        #ifdef USE_INSTANCING
        m = m * instanceMatrix;
        #endif
        vCol = color;
        #ifdef USE_INSTANCING_COLOR
        vCol *= mix(vec3(1.0), instanceColor, aTint);
        #endif
        vec4 wp = m * vec4(position, 1.0); vWorld = wp.xyz;
        vN = normalize(mat3(m) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`${LIGHT}${FOG}
      uniform vec3 uWindow, uGlassKey; uniform float uNight;
      varying vec3 vCol, vN, vWorld;
      void main() {
        vec3 nn = normalize(vN);
        float sh = shadowAt(vWorld + nn * 0.12);
        bool isGlass = all(lessThan(abs(vCol - uGlassKey), vec3(0.002)));
        gGloss = isGlass ? 0.9 : 0.0;
        vec3 col = fog(twoTone(vCol, nn, sh), vWorld);
        // landmark glass (painted exactly palette.glass): about half the panes light up at night, like buildings.js
        if (isGlass && uNight > 0.0) {
          vec3 cell = floor(vec3(vWorld.x / 2.8, vWorld.y / 3.6, vWorld.z / 2.8));
          float pick = fract(cell.x * 0.6180339 + cell.y * 0.7548776 + cell.z * 0.5698403 + cell.x * cell.z * 0.0123);
          col += uWindow * uNight * step(0.45, pick) * 1.2;
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// Paint a geometry with one colour as a vertex attribute (so differently coloured parts can be merged into one mesh).
export function paint(geo, hex) {
  const c = new THREE.Color(hex), n = geo.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return geo;
}

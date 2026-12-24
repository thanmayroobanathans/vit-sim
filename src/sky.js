// sky.js: the painted sky dome, one draw call. Horizon -> mid -> zenith gradient (the horizon is the fog's own
// horizonColor(), so terrain melts into the sky with no seam), slow fair-weather cumulus from a baked noise texture
// (no per-pixel hashes), the real sun's disc and glow, a moon, and stars at night. It follows the camera.
//
// Time-of-day colours come from U (look.js). U.uSunDir is the LIGHT direction, which slides to a high moon after
// sunset; the sky wants the real sun, so update() recovers it from uSunDir (sunFromLight) and shares it in SKY_U.
//
// Rain (prepared, off): SKY_U.uRain.value = 0..1 turns the sky into low grey-green monsoon overcast (full cloud
// cover, darker undersides, no sun disc, moon or stars) and roughens and darkens the water (water.js reads it too).
import * as THREE from 'three';
import { U, LIGHT, FOG } from './look.js';
import { rng } from './geom.js';
import { lightVector, sunVector, sample } from './tod.js';

// Uniforms the sky owns and shares (water.js spreads them in as well).
export const SKY_U = {
  uSunTrue: { value: new THREE.Vector3(0, 1, 0) }, // the real sun, also below the horizon
  uMoonDir: { value: new THREE.Vector3(...lightVector(0)) },
  uRain: { value: 0 },
  uSkyTime: { value: 0 },
};

// The sky gradient in a direction, shared with the water's reflection. Needs LIGHT and FOG before it.
export const SKYGRAD = /* glsl */`
uniform vec3 uSkyTop, uSkyMid;
vec3 noPurple(vec3 c) { return vec3(min(c.r, c.g * 1.05), c.g, c.b); } // twilight keys turn muted blue, never violet
vec3 skyGrad(vec3 d) {
  float h = clamp(d.y, -0.2, 1.0);
  return mix(mix(horizonColor(d), noPurple(uSkyMid), smoothstep(0.0, 0.18, h)), noPurple(uSkyTop), smoothstep(0.18, 0.85, h));
}`;

// Tileable value-noise fbm, size x size, min-max normalised to 0..1. period: lattice cells across the tile at the
// first octave (doubles each octave). Pure, so node --test checks it tiles.
export function tileNoise(size, period, octaves, seed) {
  const r = rng(seed), out = new Float32Array(size * size);
  for (let o = 0, amp = 1; o < octaves; o++, period *= 2, amp *= 0.5) {
    const g = Float32Array.from({ length: period * period }, r);
    for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
      const fx = i / size * period, fz = j / size * period, x0 = fx | 0, z0 = fz | 0, x1 = (x0 + 1) % period, z1 = (z0 + 1) % period;
      let u = fx - x0, v = fz - z0; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
      const a = g[z0 * period + x0], b = g[z0 * period + x1], c = g[z1 * period + x0], d = g[z1 * period + x1];
      out[j * size + i] += amp * ((a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v);
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const x of out) { lo = Math.min(lo, x); hi = Math.max(hi, x); }
  return out.map(x => (x - lo) / (hi - lo || 1));
}

// The real sun direction when main.js does not pass the hour: the hour whose light direction (lightVector), night
// weight and sRGB sky-top colour (tod.js) match U, then sunVector. The light alone is the fixed moon for hours on end
// after twilight, so night and sky colour tell dusk from dawn there.
export function sunFromLight(L, night, skyTop) {
  const e = h => {
    const v = lightVector(h), t = sample(h);
    return (v[0] - L[0]) ** 2 + (v[1] - L[1]) ** 2 + (v[2] - L[2]) ** 2 + (t.night - night) ** 2 + t.skyTop.reduce((a, c, i) => a + (c - skyTop[i]) ** 2, 0);
  };
  let best = 0, err = Infinity;
  for (let h = 0; h < 24; h += 0.25) { const x = e(h); if (x < err) { err = x; best = h; } }
  for (let h = best - 0.25; h <= best + 0.25; h += 0.005) { const x = e(h); if (x < err) { err = x; best = h; } }
  return sunVector(best);
}

// R: cloud shapes, G: cloud detail (and twinkle), B: stars (sparse single texels), A: spare (1).
function skyNoise() {
  const S = 256, r = rng(7), R = tileNoise(S, 4, 5, 11), G = tileNoise(S, 16, 3, 23), px = new Uint8Array(S * S * 4);
  for (let k = 0; k < S * S; k++) {
    px[k * 4] = R[k] * 255; px[k * 4 + 1] = G[k] * 255;
    px[k * 4 + 2] = r() < 0.006 ? 80 + r() * 175 : 0; px[k * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(px, S, S);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

export function buildSky() {
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(7000, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false,
    uniforms: { ...U, ...SKY_U, uSkyNoise: { value: skyNoise() } },
    vertexShader: /* glsl */`
      varying vec3 vDir;
      void main() { vDir = position; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */`${LIGHT}${FOG}${SKYGRAD}
      uniform sampler2D uSkyNoise; uniform vec3 uSunColor, uSunTrue, uMoonDir; uniform float uNight, uRain, uSkyTime;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir), hor = horizonColor(d);
        float up = max(d.y, 0.0), sunUp = uSunTrue.y, sd = max(dot(d, uSunTrue), 0.0);
        float vis = smoothstep(-0.08, 0.02, sunUp) * (1.0 - uRain);       // sun disc and glow while near the horizon
        float warm = smoothstep(0.35, 0.04, sunUp) * smoothstep(-0.24, -0.04, sunUp); // golden hour into dusk
        vec3 sky = skyGrad(d);
        sky *= mix(0.92, 1.0, 0.5 + 0.5 * dot(normalize(d.xz + 1e-5), normalize(uSunTrue.xz + 1e-5))); // deeper away from the sun

        // night: stars (fixed to the sky, a slow twinkle) and a moon
        vec2 su = d.xz / (1.0 + up) * 7.0;
        float tw = 0.55 + 0.45 * texture2D(uSkyNoise, su * 0.37 + uSkyTime * 0.03).g;
        float night = uNight * (1.0 - uRain);
        sky += vec3(0.85, 0.9, 1.0) * textureLod(uSkyNoise, su, 0.0).b * tw * smoothstep(0.55, 1.0, night) * smoothstep(0.06, 0.35, d.y);
        float md = dot(d, uMoonDir);
        float mottle = texture2D(uSkyNoise, (d.xz - uMoonDir.xz) * 60.0).r;
        sky = mix(sky, vec3(0.86, 0.89, 0.95) * (0.82 + 0.3 * mottle), smoothstep(0.99972, 0.99982, md) * night);
        sky += vec3(0.25, 0.3, 0.42) * pow(max(md, 0.0), 300.0) * 0.5 * night;

        // the sun: disc, tight glow, broad warm halo (wider and warmer low in the sky)
        sky += uSunColor * vis * (smoothstep(0.9993, 0.9996, sd) * 2.0 + 0.3 * pow(sd, 200.0) + (0.16 + 0.22 * warm) * pow(sd, 10.0));

        // monsoon overcast: grey-green, darker overhead; the horizon keeps the fog's colour
        vec3 overcast = mix(hor, vec3(0.21, 0.26, 0.28) * (1.0 - 0.85 * uNight), smoothstep(0.0, 0.45, d.y));
        sky = mix(sky, overcast, uRain);

        // fair-weather cumulus on a flat cloud deck: big shapes eroded by detail, drifting slowly west-north-west
        vec2 wind = uSkyTime * vec2(-0.0009, -0.0003), uv = d.xz / (up + 0.1) * 0.32 + wind;
        float detail = texture2D(uSkyNoise, uv * 3.7 - wind * 1.5).g;
        float n = texture2D(uSkyNoise, uv).r - (1.0 - detail) * 0.18;
        float ns = texture2D(uSkyNoise, uv + normalize(uSunTrue.xz + 1e-5) * 0.03).r - (1.0 - detail) * 0.18;
        float cover = mix(0.44, 0.0, uRain);
        float dens = smoothstep(cover, cover + 0.12, n) * smoothstep(0.015, 0.14, d.y);
        float lit = smoothstep(-0.04, 0.07, n - ns) * (1.0 - 0.35 * smoothstep(cover + 0.12, cover + 0.4, n)); // thinner toward the sun = sunlit
        vec3 litC = mix(vec3(1.0, 0.99, 0.97), uSunColor, 0.45 + 0.45 * warm);
        vec3 shadeC = mix(mix(noPurple(uSkyMid), vec3(0.9, 0.94, 1.0), 0.5), mix(uHorizon, uHorizonSun, 0.5) * 0.8, warm); // sky blue lightened; peach at dusk
        litC = mix(litC, noPurple(uSkyMid) * 1.5 + uSunColor * 0.05, uNight);
        shadeC = mix(shadeC, noPurple(uSkyMid) * 1.2, uNight);
        vec3 cloud = mix(shadeC, litC, lit);
        cloud += uSunColor * vis * pow(sd, 8.0) * (1.0 - smoothstep(cover, cover + 0.3, n)) * (0.6 + warm); // bright rim near the sun
        cloud = mix(cloud, hor, (1.0 - smoothstep(0.02, 0.3, d.y)) * 0.55);                                  // haze toward the horizon
        cloud = mix(cloud, overcast * mix(1.0, 0.8, lit), uRain);
        sky = mix(sky, cloud, dens * mix(1.0, 0.5, uNight));
        gl_FragColor = vec4(sky, 1.0);
        #include <colorspace_fragment>
      }`,
  }));
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  const key = [], top = new THREE.Color();
  // hour: the clock hour applyTime() was given, if main.js passes it; otherwise recovered from U (sunFromLight)
  function update(cam, hour) {
    mesh.position.copy(cam);
    SKY_U.uSkyTime.value = performance.now() / 1000;
    if (Number.isFinite(hour)) { SKY_U.uSunTrue.value.set(...sunVector(hour)); return; }
    const L = U.uSunDir.value, k = [L.x, L.y, L.z, U.uNight.value, ...U.uSkyTop.value.getRGB(top, THREE.SRGBColorSpace).toArray()];
    if (k.some((v, i) => Math.abs(v - key[i]) > 1e-5 || key[i] === undefined)) { key.splice(0, 9, ...k); SKY_U.uSunTrue.value.set(...sunFromLight(k.slice(0, 3), k[3], k.slice(4))); }
  }
  return { mesh, update };
}

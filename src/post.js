// post.js: the film finish on High (Low renders straight to the screen). Order: the scene in linear HDR (half float,
// 4x MSAA) -> a soft bloom that only catches real highlights (lit windows, lamps, the sun's glint) -> one film pass:
// exposure, a per-channel highlight shoulder (colour pales toward white as it burns, never clips), a slight warm
// grade with a lifted cool toe, a gentle vignette and fine grain stepping at 24 fps, strongest in the midtones.
// No outlines, no posterize, no chromatic aberration: the painterly work lives in the materials.
// The realistic look (look.js uRealism) swaps the shoulder for an ACES filmic curve (Stephen Hill's fit, as in
// three.js) with a little extra contrast and saturation. Ultra adds GTAO (ground-truth ambient occlusion) right
// after the scene: contact shadow under eaves, in doorways, where walls meet the ground and between parked props.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { U } from './look.js';

const FILM = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) },
    uExposure: { value: 1.0 }, uShoulder: { value: 0.8 }, uVignette: { value: 0.22 }, uGrain: { value: 0.016 },
    uRealism: U.uRealism, uAcesExposure: { value: 1.0 } },
  vertexShader: /* glsl */`varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime, uExposure, uShoulder, uVignette, uGrain, uRealism, uAcesExposure; uniform vec2 uRes;
    varying vec2 vUv;
    vec3 rrtOdt(vec3 v) { vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 c) {
      const mat3 IN = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
      const mat3 OUT = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
      return clamp(OUT * rrtOdt(IN * (c * uAcesExposure / 0.6)), 0.0, 1.0);
    }
    float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb * uExposure;
      float l;
      if (uRealism > 0.5) {
        c = aces(c);                                                           // filmic: deep shade, rolled-off sun
        c = c * vec3(1.015, 1.0, 0.985);                                       // faint warm grade, tropical light
        l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, 1.18);                                             // ACES desaturates a little: give it back
      } else {
        vec3 over = max(c - uShoulder, 0.0), room = vec3(1.0 - uShoulder);
        c = min(c, vec3(uShoulder)) + room * (1.0 - exp(-over / room));        // per-channel shoulder: no hard clip
        c = c * vec3(1.02, 1.0, 0.975) + vec3(0.004, 0.006, 0.012) * (1.0 - c); // warm gain, lifted cool toe
        l = dot(c, vec3(0.2126, 0.7152, 0.0722));
        c = mix(vec3(l), c, 1.06);                                             // a touch of midtone saturation
      }
      vec2 d = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
      c *= 1.0 - uVignette * smoothstep(0.35, 0.95, length(d));
      float g = hash(floor(vUv * uRes) + floor(uTime * 24.0) * vec2(37.0, 17.0)) - 0.5;
      c += g * uGrain * 4.0 * l * (1.0 - l);                                   // film grain, midtones only
      gl_FragColor = vec4(max(c, 0.0), 1.0);
      #include <colorspace_fragment>
    }`,
};

export function createPost(renderer, scene, camera, preset) {
  if (preset === 'low') {
    U.uGradeOn.value = 1;                                   // grade in the materials instead of a post pass
    return { render() { renderer.getDrawingBufferSize(U.uRes.value); renderer.render(scene, camera); }, resize() {}, stats: { film: false, grade: 'shader' } };
  }
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  const composer = new EffectComposer(renderer, target);
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.22, 0.45, 0.98); // strength, radius, threshold (linear)
  const film = new ShaderPass(FILM);
  composer.addPass(new RenderPass(scene, camera));
  let ao = null;
  if (preset === 'ultra') {
    ao = new GTAOPass(scene, camera, 1, 1);
    // metres: a 2.5 m reach finds eaves, doorways and the wall-ground seam without darkening whole facades
    ao.updateGtaoMaterial({ radius: 2.5, distanceExponent: 1.5, thickness: 2.0, scale: 1.0, samples: 16, distanceFallOff: 1.0 });
    ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1, rings: 2, samples: 16 });
    ao.blendIntensity = 0.9;
    composer.addPass(ao);
  }
  composer.addPass(bloom); composer.addPass(film);
  let time = 0;
  return {
    render(dt) { time += dt; film.uniforms.uTime.value = time; composer.render(dt); },
    resize(w, h) { composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(w, h); film.uniforms.uRes.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio()); },
    stats: { film: true, bloom: true, ao: !!ao },
  };
}

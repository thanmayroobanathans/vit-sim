// vfx.js: event effects for the game layer. A capture or a discovery plays a short burst at the spot:
//   anticipation: a ground ring gathers inward (0-0.25 s)
//   impact:       a column of light shoots up and the ring snaps outward as a shockwave (0.25-0.6 s)
//   aftermath:    sparks rise and drift down while the column thins and fades (0.6-2.2 s)
// Pooled (4 bursts), 3 draw calls per live burst and none when idle; additive, no depth write, HDR-safe values
// (clamped below 1.6, so High's bloom catches the column without blowing out). Low gets half the sparks.
const DUR = 2.2;

const VERT = /* glsl */`
varying vec2 vUv; varying float vY;
void main() { vUv = uv; vY = position.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export function createBursts(THREE, scene, heightAt, { low = false } = {}) {
  const N_SPARK = low ? 14 : 28, POOL = 4;
  const ringGeo = new THREE.RingGeometry(0.86, 1.0, 48, 1).rotateX(-Math.PI / 2);
  const colGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 1, true).translate(0, 0.5, 0);
  const sparkGeo = new THREE.OctahedronGeometry(0.16, 0);
  const mat = (frag, extra = {}) => new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: frag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uColor: { value: new THREE.Color() }, uA: { value: 0 }, ...extra },
  });
  const RING_F = /* glsl */`uniform vec3 uColor; uniform float uA; varying vec2 vUv;
    void main() { gl_FragColor = vec4(min(uColor * 1.5, vec3(1.6)) * uA, 1.0); }`;
  // the column: bright core fading up its height and toward its rim (uv.x runs round, so use the view-independent
  // height only and let additive blending do the rest)
  const COL_F = /* glsl */`uniform vec3 uColor; uniform float uA; varying vec2 vUv; varying float vY;
    void main() { float k = pow(1.0 - clamp(vY, 0.0, 1.0), 1.6); gl_FragColor = vec4(min(uColor * 1.4 + 0.25, vec3(1.6)) * uA * k, 1.0); }`;
  const SPARK_F = /* glsl */`uniform vec3 uColor; uniform float uA; void main() { gl_FragColor = vec4(min(uColor * 1.6 + 0.3, vec3(1.6)) * uA, 1.0); }`;

  const pool = [];
  for (let i = 0; i < POOL; i++) {
    const g = new THREE.Group(); g.visible = false;
    const ring = new THREE.Mesh(ringGeo, mat(RING_F)), col = new THREE.Mesh(colGeo, mat(COL_F));
    const sparks = new THREE.InstancedMesh(sparkGeo, mat(SPARK_F), N_SPARK);
    sparks.frustumCulled = false; ring.renderOrder = col.renderOrder = sparks.renderOrder = 5;
    g.add(ring, col, sparks); scene.add(g);
    const seeds = Array.from({ length: N_SPARK }, (_, k) => ({ a: (k / N_SPARK) * Math.PI * 2 + Math.random() * 0.4, v: 3 + Math.random() * 4, up: 6 + Math.random() * 6 }));
    pool.push({ g, ring, col, sparks, seeds, t: DUR, big: 1 });
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s3 = new THREE.Vector3(), p3 = new THREE.Vector3();
  const ease = x => 1 - (1 - x) ** 3, clamp01 = x => Math.min(1, Math.max(0, x));
  let fired = 0;

  // kind: 'capture' (team colour, tall) or 'discover' (gold, smaller)
  function burst(x, z, color, kind = 'capture') {
    const b = pool.reduce((a, c) => (c.t > a.t ? c : a));    // the oldest (or an idle) burst
    b.t = 0; b.big = kind === 'capture' ? 1 : 0.65; b.g.visible = true;
    b.g.position.set(x, heightAt(x, z) + 0.05, z);
    for (const m of [b.ring, b.col, b.sparks]) m.material.uniforms.uColor.value.set(color);
    fired++;
  }

  function update(dt) {
    for (const b of pool) {
      if (b.t >= DUR) continue;
      b.t += dt; const t = b.t, B = b.big;
      if (t >= DUR) { b.g.visible = false; continue; }
      // ring: gathers in (anticipation), then a shockwave out to 14 m
      const r = t < 0.25 ? 6 - 4 * ease(t / 0.25) : 2 + 12 * B * ease(clamp01((t - 0.25) / 0.9));
      b.ring.scale.set(r, 1, r);
      b.ring.material.uniforms.uA.value = t < 0.25 ? 0.5 * (t / 0.25) : 0.9 * (1 - clamp01((t - 0.25) / 1.0));
      // column: shoots up at impact, thins and fades in the aftermath
      const up = ease(clamp01((t - 0.22) / 0.3)), thin = 1 - 0.7 * clamp01((t - 0.6) / 1.4);
      const w = B < 1 ? 0.32 : 1.1;                               // a discovery happens at the player: keep it slim
      b.col.scale.set(w * thin, Math.max(0.01, 34 * B * up), w * thin);
      b.col.material.uniforms.uA.value = (t < 0.22 ? 0 : B < 1 ? 0.22 : 0.85) * (1 - clamp01((t - 0.7) / 1.5));
      // sparks: burst at impact, rise, drift and fall
      const ts = Math.max(0, t - 0.25);
      for (let k = 0; k < b.seeds.length; k++) {
        const s = b.seeds[k], h = s.up * ts - 4.5 * ts * ts, rr = s.v * ts * B;
        p3.set(Math.cos(s.a) * rr, Math.max(0, 0.4 + h), Math.sin(s.a) * rr);
        q.setFromAxisAngle(s3.set(0, 1, 0), s.a + t * 6);
        const sz = ts > 0 ? 1 - clamp01((ts - 0.6) / 1.3) : 0;
        m4.compose(p3, q, s3.set(sz, sz, sz)); b.sparks.setMatrixAt(k, m4);
      }
      b.sparks.instanceMatrix.needsUpdate = true;
      b.sparks.material.uniforms.uA.value = t < 0.25 ? 0 : 1;
    }
  }
  return { burst, update, stats: { pool: POOL, sparks: N_SPARK, get fired() { return fired; }, get live() { return pool.filter(b => b.t < DUR).length; } } };
}

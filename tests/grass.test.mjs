// node --test tests/grass.test.mjs: grass placement, ring recycling and wind maths (src/grass.js).
// grass.js imports three via the page's import map; here a tiny resolve hook points 'three' at the vendored build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(`
  const url = ${JSON.stringify(new URL('../vendor/three/three.module.min.js', import.meta.url).href)};
  export async function resolve(s, c, next) { return s === 'three' ? { url, shortCircuit: true } : next(s, c); }`));
const { fillCell, makeNoise, noiseAt, slotOf, windBend, ihash, GRASS } = await import('../src/grass.js');

const S = 64, T = makeNoise(S);
const env = (mask) => ({ mask, heightAt: (x, z) => 0.01 * x, noise: (u, v) => noiseAt(T, S, u, v) });
const lawn = (x, z, M) => { M[0] = 1; M[1] = 0.3; M[2] = 0.5; };
const half = (x, z, M) => { M[0] = x < 0 ? 1 : 0; M[1] = 0; M[2] = 0.5; }; // lawn west of x = 0, path east
const spec = GRASS.high[0], cap = spec.sites ** 2, M = new Float32Array(3);

test('noise: 0..1, tiles, and is smooth', () => {
  for (let i = 0; i < 200; i++) {
    const u = ihash(i, 1, 2) * 5, v = ihash(i, 3, 4) * 5, a = noiseAt(T, S, u, v);
    assert.ok(a >= 0 && a <= 1);
    assert.ok(Math.abs(a - noiseAt(T, S, u + 1, v - 2)) < 1e-9, 'repeats every 1');
    assert.ok(Math.abs(a - noiseAt(T, S, u + 0.2 / S, v)) < 0.05, 'smooth at a fifth of a texel');
  }
});

test('placement: clumps on lawn with bare ground between, none off the mask, deterministic', () => {
  const out = new Float32Array(cap * 8 * 400);
  let kept = 0;
  for (let j = 0; j < 20; j++) for (let i = 0; i < 20; i++) kept += fillCell(out, 0, i, j, spec, env(lawn), M);
  const frac = kept / (400 * cap);
  assert.ok(frac > 0.5 && frac < 0.9, `a lawn keeps most clump sites but shows ground (kept ${frac.toFixed(2)})`);

  for (let ci = -3; ci < 3; ci++) {
    const n = fillCell(out, 0, ci, 0, spec, env(half), M);
    for (let k = 0; k < n; k++) assert.ok(out[k * 8] < 0, 'no grass where the mask is empty');
    if (ci >= 0) assert.equal(n, 0);
  }

  const a = new Float32Array(cap * 8), b = new Float32Array(cap * 8);
  const na = fillCell(a, 0, 5, -7, spec, env(lawn), M), nb = fillCell(b, 0, 5, -7, spec, env(lawn), M);
  assert.equal(na, nb); assert.deepEqual(a, b, 'a recycled cell refills identically');
  for (let k = 0; k < na; k++) {
    const x = a[k * 8], z = a[k * 8 + 2];
    assert.ok(x >= 20 && x < 24 && z >= -28 && z < -24, 'site stays inside its cell');
    assert.ok(Math.abs(a[k * 8 + 1] - (0.01 * x - 0.02)) < 1e-5, 'root on the ground');
    assert.ok(a[k * 8 + 4] > 0.05 && a[k * 8 + 4] < 0.75, 'tuft height in a sane range');
  }
});

test('ring: moving one cell recycles exactly one row of slots', () => {
  const N = 15, h = 7, at = (ci, cj) => { const m = new Map(); for (let j = cj - h; j <= cj + h; j++) for (let i = ci - h; i <= ci + h; i++) m.set(slotOf(i, j, N), `${i},${j}`); return m; };
  const a = at(3, -2), b = at(4, -2);
  assert.equal(a.size, N * N, 'every window cell has its own slot');
  let changed = 0; for (const [s, k] of b) if (a.get(s) !== k) changed++;
  assert.equal(changed, N);
});

test('wind: upright, layered, never one uniform sine', () => {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < 2000; i++) { const b = windBend(ihash(i, 1, 1), ihash(i, 2, 2), ihash(i, 3, 3), i * 0.37); lo = Math.min(lo, b); hi = Math.max(hi, b); }
  assert.ok(lo > -0.1 && hi < 0.55, `tips stay near upright (bend ${lo.toFixed(2)}..${hi.toFixed(2)} per metre)`);
  // at one instant, clumps across a lawn bend differently (gust field + own phase), not in lockstep
  const t = 3.3, bends = [];
  for (let x = 0; x < 140; x += 7) bends.push(windBend(noiseAt(T, S, x / 70, 0.2), noiseAt(T, S, x / 11, 0.2), ihash(x, 0, 9), t));
  const mean = bends.reduce((s, b) => s + b, 0) / bends.length, sd = Math.sqrt(bends.reduce((s, b) => s + (b - mean) ** 2, 0) / bends.length);
  assert.ok(sd > 0.02, `bend varies across space (sd ${sd.toFixed(3)})`);
  // a calm spot only flutters a little; a gust bends much more than the flutter
  assert.ok(windBend(0.2, 0.5, 0, 0.45) < 0.1 && windBend(0.95, 0.5, 0, 0.45) > 0.3);
});

// node --test tests/   water and sky maths. sky.js and water.js import 'three', so map that bare name to the
// vendored build before importing them (each test file runs in its own process).
import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

const three = new URL('../vendor/three/three.module.min.js', import.meta.url).href;
register('data:text/javascript,' + encodeURIComponent(`export const resolve = (s, c, next) => s === 'three' ? { url: ${JSON.stringify(three)}, shortCircuit: true } : next(s, c);`));
const { tileNoise, sunFromLight } = await import('../src/sky.js');
const { shoreDist, waterBody, ripples } = await import('../src/water.js');
const { lightVector, sunVector, sample, PRESETS } = await import('../src/tod.js');

test('noise: 0..1 and tiles seamlessly', () => {
  const S = 64, n = tileNoise(S, 4, 4, 3);
  assert.equal(Math.min(...n), 0); assert.equal(Math.max(...n), 1);
  let edge = 0, inner = 0; // the wrap step (last column -> first) is no bigger than an ordinary neighbour step
  for (let j = 0; j < S; j++) { edge = Math.max(edge, Math.abs(n[j * S + S - 1] - n[j * S])); inner = Math.max(inner, Math.abs(n[j * S + 1] - n[j * S])); }
  assert.ok(edge < inner * 2 + 0.02, `wrap step ${edge} vs ${inner}`);
});

test('sky: recovers the real sun from the light direction', () => {
  const from = h => sunFromLight(lightVector(h), sample(h).night, sample(h).skyTop);
  for (const h of [7, 9.5, 12, 15, 17.3]) {
    const s = from(h), t = sunVector(h);
    assert.ok(Math.hypot(s[0] - t[0], s[1] - t[1], s[2] - t[2]) < 0.01, `hour ${h}`);
  }
  const dusk = from(PRESETS.dusk), want = sunVector(PRESETS.dusk);
  assert.ok(dusk[1] < 0 && dusk[0] < 0, 'dusk: sun just below the western horizon');
  assert.ok(Math.hypot(dusk[0] - want[0], dusk[1] - want[1], dusk[2] - want[2]) < 0.05, 'dusk: the right hour, not dawn');
  assert.ok(from(5.8)[0] > 0, 'dawn twilight: sun in the east');
  assert.ok(from(PRESETS.night)[1] < 0, 'night: sun below the horizon');
});

test('water: shore distance and a body that follows the ground', () => {
  const sq = [[0, 0], [40, 0], [40, 40], [0, 40]];
  assert.equal(shoreDist([sq], 20, 20), 20);
  assert.equal(shoreDist([sq], 5, 20), 5);
  const ground = (x) => -2 + x * 0.1; // slopes up 4 m across the pond
  const b = waterBody([sq], ground, 5);
  assert.ok(Math.abs(b.level - (-2 + 0.25)) < 1e-9, 'level just above the lowest shore point');
  for (let i = 0; i < b.pos.length; i += 3) assert.ok(b.pos[i + 1] >= ground(b.pos[i]) + 0.25 - 1e-9, 'never under the ground');
  assert.ok(b.index.length / 3 > 50, 'subdivided');
  const P = b.pos, len = (i, j) => Math.hypot(P[i * 3] - P[j * 3], P[i * 3 + 2] - P[j * 3 + 2]);
  for (let k = 0; k < b.index.length; k += 3) {
    const [a, c, d] = [0, 1, 2].map(o => b.index[k + o]);
    assert.ok(Math.max(len(a, c), len(c, d), len(d, a)) <= 5 + 1e-9, 'no edge longer than the cell');
    const ny = (P[c * 3 + 2] - P[a * 3 + 2]) * (P[d * 3] - P[a * 3]) - (P[c * 3] - P[a * 3]) * (P[d * 3 + 2] - P[a * 3 + 2]); // y of (c - a) x (d - a)
    assert.ok(ny > 0, 'faces up');
  }
});

test('water: ripple tile wraps and stays in range', () => {
  const S = 32, { h, sx } = ripples(S);
  assert.ok(Math.min(...h) >= 0 && Math.max(...h) <= 1 && Math.max(...sx.map(Math.abs)) <= 1 + 1e-6);
  const step = (a, b) => Math.abs(h[a] - h[b]); // across the seam no bigger than the largest step inside
  let inner = 0, seam = 0;
  for (let j = 0; j < S; j++) { for (let i = 0; i < S - 1; i++) inner = Math.max(inner, step(j * S + i, j * S + i + 1)); seam = Math.max(seam, step(j * S + S - 1, j * S)); }
  assert.ok(seam <= inner + 1e-6, `seam ${seam} inner ${inner}`);
});

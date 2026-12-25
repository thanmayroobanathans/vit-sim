import test from 'node:test';
import assert from 'node:assert/strict';
import { SPECIES, pickSpecies, lodRanges, tierRange, tierWeight, tierWindow } from '../src/trees-lod.js';

test('tier weights cross-fade to exactly 1 at every edge and are 1 inside a tier', () => {
  for (const far of [700, 1600]) {
    const R = lodRanges(far), T = [0, 1, 2].map(k => tierRange(k, R));
    for (let d = 0; d < far * 1.2; d += 0.7) {
      const w = T.map(t => tierWeight(d, t)), sum = w[0] + w[1] + w[2];
      if (d < far * 0.94) assert.ok(Math.abs(sum - 1) < 1e-9, `far ${far} d ${d}: ${w}`);
    }
    assert.deepEqual(T.map(t => tierWeight(1, t)), [1, 0, 0]);
    assert.equal(tierWeight(far * 1.2, T[2]), 0); // faded out past the draw distance
    assert.ok(R.near < R.mid && R.mid < far);
  }
});

test('a tier window covers every distance where the tier draws, plus the margin', () => {
  const R = lodRanges(1600);
  for (const k of [0, 1, 2]) {
    const t = tierRange(k, R), [a, b] = tierWindow(t, 8);
    for (let d = 0; d < 2000; d += 0.5) if (tierWeight(d, t) > 0) assert.ok(d >= a + 8 && d <= b - 8, `tier ${k} d ${d}`);
  }
});

test('species mix follows the setting', () => {
  const tally = s => { const c = SPECIES.map(() => 0); for (let i = 0; i < 1000; i++) c[pickSpecies(s, i / 1000)]++; return c; };
  assert.equal(tally('wood').indexOf(Math.max(...tally('wood'))), 0); // neem is the commonest
  assert.equal(tally('wood')[4], 0); // no palms in woods
  assert.ok(tally('building')[3] > 400); // Ashoka by buildings
  assert.ok(tally('road')[4] > 0);
  assert.equal(pickSpecies('nowhere', 0.1), 0);
});

import { readFileSync } from 'node:fs';
import { ATLAS, TILES, TILE, TILE_MEAN, tileUV, encodeTint, decodeTint } from '../src/trees-lod.js';

test('atlas tiles fit the atlas, never overlap, and match the baker (tools/bake_leaves.py)', () => {
  for (const [n, x, y, w, h] of TILES) assert.ok(x >= 0 && y >= 0 && x + w <= ATLAS.w && y + h <= ATLAS.h, n);
  for (const a of TILES) for (const b of TILES) if (a !== b)
    assert.ok(a[1] + a[3] <= b[1] || b[1] + b[3] <= a[1] || a[2] + a[4] <= b[2] || b[2] + b[4] <= a[2], `${a[0]} overlaps ${b[0]}`);
  const py = readFileSync(new URL('../tools/bake_leaves.py', import.meta.url), 'utf8');
  for (const [n, x, y, w, h] of TILES) assert.ok(py.includes(`'${n}': (${x}, ${y}, ${w}, ${h})`), `${n} differs in the baker`);
  assert.ok(py.includes(`W, H, SS = ${ATLAS.w}, ${ATLAS.h},`));
  for (const [n] of TILES) assert.equal(TILE_MEAN[n].length, 3, n);
  assert.ok(TILE.canopy < TILE.palm && TILE.palm < TILE.bark && TILE.bark === TILES.length - 1); // wrapping tiles last
});

test('tile uv rectangles follow flipY (image top is v = 1)', () => {
  assert.deepEqual(tileUV(TILES[TILE.neem]), [0, 0.5, 0.25, 0.5]);
  assert.deepEqual(tileUV(TILES[TILE.bark]), [0.75, 0, 0.25, 0.25]);
  for (const t of TILES) { const [u, v, du, dv] = tileUV(t); assert.ok(u >= 0 && v >= 0 && u + du <= 1 && v + dv <= 1); }
});

test('instance tint and flowering state survive the round trip', () => {
  for (const tint of [[1, 1, 1], [0.55, 1.4, 0.8], [1.9, 0.6, 1.2]]) for (const flower of [0, 1, 2]) {
    const d = decodeTint(encodeTint(tint, flower));
    assert.equal(d.flower, flower);
    d.tint.forEach((c, i) => assert.ok(Math.abs(c - tint[i]) < 1e-9));
  }
});

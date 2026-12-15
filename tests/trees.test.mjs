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

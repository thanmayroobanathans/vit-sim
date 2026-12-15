// node --test tests/   props.js placement helpers (pure; three.js is only reached inside buildProps)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nearest, atlasLayout, signLines } from '../src/props.js';

test('nearest: within the radius, nearest first, capped', () => {
  const rows = [10, 0, 0, 1, 0, 0, 500, 0, 0, 3, 4, 0];
  assert.deepEqual(nearest(rows, 0, 0, 100, 10), [1, 3, 0]);
  assert.deepEqual(nearest(rows, 0, 0, 100, 2), [1, 3]);
  assert.deepEqual(nearest(rows, 0, 0, 0.5, 10), []);
});

test('atlas: cells tile the texture without overlap and uv stays inside its own cell', () => {
  const L = atlasLayout(68, 384, 96);
  assert.equal(L.cols, 5); assert.equal(L.rows, 14); assert.equal(L.width, 1920); assert.ok(L.height <= 2048);
  const a = L.uv(0), b = L.uv(1), c = L.uv(5);
  assert.ok(a[2] < b[0], 'neighbours in a row do not touch');
  assert.ok(c[3] < a[1], 'the next row is below (v decreases downward with flipY)');
  for (let i = 0; i < 68; i++) for (const v of L.uv(i)) assert.ok(v > 0 && v < 1);
  assert.equal(atlasLayout(1, 384, 96).width, 384, 'one name: one cell');
});

test('sign lines: code + name, short names whole, long names wrap near the middle', () => {
  assert.deepEqual(signLines('SJT · Silver Jubilee Tower'), { big: 'SJT', small: 'Silver Jubilee Tower' });
  assert.deepEqual(signLines('Anna Auditorium'), { big: 'Anna Auditorium', small: '' });
  assert.deepEqual(signLines('Periyar EVR Central Library').lines, ['Periyar EVR', 'Central Library']);
});

test('baked props: on the campus data, lamps spaced, inferred counted apart from OSM', () => {
  const pd = JSON.parse(readFileSync(new URL('../data/vit-props.json', import.meta.url)));
  const L = pd.props.lamp;
  assert.ok(L.length % 3 === 0 && L.length / 3 > 100);
  assert.equal(pd.counts.lamp.osm + pd.counts.lamp.inferred, L.length / 3);
  for (let i = 0; i < Math.min(L.length, 600); i += 3) {
    const [n] = nearest(L, L[i], L[i + 1], 1e9, 2).slice(1);
    assert.ok(Math.hypot(L[n * 3] - L[i], L[n * 3 + 1] - L[i + 1]) >= 8.9, 'no two lamps closer than the minimum gap');
  }
  assert.ok(pd.signs.some(s => s.name.startsWith('SJT')) && pd.signs.some(s => s.name === 'Main Gate'));
});

// node --test tests/   landmarks/lettering.js: baked name bitmaps -> merged rectangles (pure part)
import test from 'node:test';
import assert from 'node:assert/strict';
import { textRects } from '../src/landmarks/lettering.js';
import { LETTERING } from '../src/landmarks/lettering-data.js';

const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const e = n => A[n >> 6] + A[n & 63];

test('a stroke repeated on every row is one rectangle; a change of run starts a new one', () => {
  const t = { w: 10, h: 3, rows: [e(2) + e(3), e(2) + e(3), e(1) + e(5) + e(8) + e(1)].join('.') };
  assert.deepEqual(textRects(t), [[2, 0, 3, 2], [1, 2, 5, 1], [8, 2, 1, 1]]);
});

test('every baked name decodes inside its bitmap and covers the same pixels as its runs', () => {
  for (const [key, t] of Object.entries(LETTERING)) {
    const rects = textRects(t);
    assert.ok(rects.length > 0, key);
    let area = 0;
    for (const [x, y, w, h] of rects) {
      assert.ok(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= t.w && y + h <= t.h, `${key} rect inside`);
      area += w * h;
    }
    let runs = 0;
    for (const row of t.rows.split('.')) for (let i = 0; i + 3 < row.length; i += 4) runs += A.indexOf(row[i + 2]) * 64 + A.indexOf(row[i + 3]);
    assert.equal(area, runs, `${key} area`);
    assert.equal(t.rows.split('.').length, t.h, `${key} rows`);
  }
});

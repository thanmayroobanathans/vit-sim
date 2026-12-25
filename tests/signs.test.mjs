// tests for src/landmarks/signs.js: the pixel font behind the lettering on landmark facades
import test from 'node:test';
import assert from 'node:assert/strict';
import { glyphRects, textWidth, signRects } from '../src/landmarks/signs.js';

test('widths: 5 px glyphs with 1 px gaps, narrow space and full stop', () => {
  assert.equal(textWidth('I'), 5);
  assert.equal(textWidth('VIT'), 17);
  assert.equal(textWidth('A B'), 5 + 1 + 3 + 5);
  assert.equal(textWidth('DR.M'), 6 + 6 + 3 + 5);
  assert.equal(textWidth(''), 0);
});

test('rows merge into runs and stay inside each glyph cell', () => {
  const t = glyphRects('T');
  assert.deepEqual(t[0], [0, 6, 5, 7]); // the top bar is one run
  assert.equal(t.length, 7);            // the bar plus six stem pixels
  for (const [x0, y0, x1, y1] of glyphRects('SILVER JUBILEE TOWER')) {
    assert.ok(x1 > x0 && y1 - y0 === 1 && y0 >= 0 && y1 <= 7);
  }
});

test('lower case is upper-cased, unknown characters are blank but advance', () => {
  assert.deepEqual(glyphRects('vit'), glyphRects('VIT'));
  assert.equal(glyphRects('#').length, 0);
  assert.equal(textWidth('#'), 5);
});

test('signRects centres the text and scales it to the letter height', () => {
  const r = signRects('VELLORE INSTITUTE OF TECHNOLOGY', 0.7);
  const xs = r.flatMap(([a, , b]) => [a, b]), ys = r.flatMap(([, a, , b]) => [a, b]);
  assert.ok(Math.abs(Math.min(...xs) + Math.max(...xs)) < 1e-9); // symmetric about 0
  assert.ok(Math.abs(Math.max(...ys) - 0.7) < 1e-9 && Math.min(...ys) >= 0);
  assert.ok(Math.abs(Math.max(...xs) - Math.min(...xs) - textWidth('VELLORE INSTITUTE OF TECHNOLOGY') * 0.1) < 1e-9);
});

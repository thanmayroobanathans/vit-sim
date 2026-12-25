// landmarks/lettering.js: raised lettering for landmark facades (the names cast or fixed on the real buildings).
// The names are baked once to one-bit run-length bitmaps by tools/bake_lettering.py (lettering-data.js); here the runs
// become merged rectangles and then flat quads, ready to paint() and merge into a landmark's one mesh.
// Plain lettering of names only, never logos or emblems.
import { LETTERING } from './lettering-data.js';

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const num = (s, i) => ALPHA.indexOf(s[i]) * 64 + ALPHA.indexOf(s[i + 1]);

// Pure: a baked text -> rectangles [x, y, w, h] in pixels (y down from the top). Runs that repeat exactly on the
// next row grow the same rectangle, so a straight stroke is one rectangle however tall it is.
export function textRects(t) {
  const rows = t.rows.split('.'), out = [];
  let open = new Map();
  rows.forEach((row, y) => {
    const next = new Map();
    for (let i = 0; i + 3 < row.length; i += 4) {
      const x = num(row, i), w = num(row, i + 2), k = x * 4096 + w, r = open.get(k);
      if (r) { r[3]++; next.set(k, r); } else { const n = [x, y, w, 1]; out.push(n); next.set(k, n); }
    }
    open = next;
  });
  return out;
}

// Geometry for one name: quads in the plane z = 0 facing +z, centred on the origin, `height` metres tall (the baked
// bitmap's height: capital height for Latin capitals). Rotate and translate it onto the facade, a few cm proud.
export function textGeometry(THREE, key, height) {
  const t = LETTERING[key];
  if (!t) throw new Error(`no lettering "${key}"`);
  const s = height / t.h, ox = -t.w * s / 2, oy = height / 2, P = [];
  for (const [x, y, w, h] of textRects(t)) {
    const x0 = ox + x * s, x1 = ox + (x + w) * s, y1 = oy - y * s, y0 = oy - (y + h) * s;
    P.push(x0, y0, 0, x1, y0, 0, x1, y1, 0, x0, y0, 0, x1, y1, 0, x0, y1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  const N = new Float32Array(P.length);
  for (let i = 2; i < N.length; i += 3) N[i] = 1;
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  return g;
}

// width in metres of a name set `height` tall (for laying out fascias)
export const textWidth = (key, height) => LETTERING[key].w * height / LETTERING[key].h;

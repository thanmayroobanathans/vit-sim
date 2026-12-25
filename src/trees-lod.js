// trees-lod.js: the pure parts of trees.js (no three.js), so node tests can check them.

// Species, in prototype order. Spacing: half the closest another tree may stand (m, at scale 1).
export const SPECIES = ['neem', 'rain', 'gulmohar', 'ashoka', 'palm'];
export const SPACING = [2.7, 4.4, 3.2, 1.5, 1.9];

// Species mix per setting (weights in SPECIES order). Neem is the campus's commonest tree; rain trees and gulmohars
// shade the lawns; Ashoka columns stand by buildings; palms line some roads.
const MIX = {
  wood: [0.64, 0.12, 0.14, 0.10, 0],
  park: [0.30, 0.34, 0.30, 0.06, 0],
  building: [0.32, 0.04, 0.16, 0.48, 0],
  road: [0.42, 0.14, 0.20, 0.06, 0.18],
  open: [0.50, 0.20, 0.24, 0.06, 0],
};
export function pickSpecies(setting, roll) {
  const w = MIX[setting] || MIX.open;
  let acc = 0;
  for (let i = 0; i < w.length; i++) { acc += w[i]; if (roll < acc) return i; }
  return 0;
}

// Draw distances from the preset's tree draw distance `far` (Low 700 m, High 1600 m): full trees out to `near`,
// simplified ones to `mid`, impostor blobs to `far`. Each edge cross-fades over its band (m), centred on the edge.
export const lodRanges = far => ({ near: far * 0.04, mid: far * 0.2, far, bands: [far * 0.014, far * 0.05, far * 0.1] });

// [lo, hi, band at lo, band at hi] for tier 0 (full), 1 (simplified), 2 (blob)
export function tierRange(k, R) {
  const e = [0, R.near, R.mid, R.far], b = [0, ...R.bands];
  return [e[k], e[k + 1], b[k], b[k + 1]];
}

// How much of a tree at distance d this tier draws (0..1): the same maths as the vertex shader. Where two tiers
// meet their weights sum to 1, and the fragment shader dithers them with complementary masks, so nothing pops.
export function tierWeight(d, [lo, hi, bLo, bHi]) {
  const c = x => Math.min(1, Math.max(0, x));
  return Math.min(bLo > 0 ? c((d - lo) / bLo + 0.5) : 1, c((hi - d) / bHi + 0.5));
}

// The distance window whose trees a tier's instance list must hold: its range plus half bands plus `margin`, the
// camera travel allowed between two re-sorts.
export const tierWindow = ([lo, hi, bLo, bHi], margin) => [lo > 0 ? lo - bLo / 2 - margin : -Infinity, hi + bHi / 2 + margin];

// ---- the leaf atlas (data/tex/1024/leaves.webp, drawn by tools/bake_leaves.py: keep both tables the same) ----------
// Tiles in atlas pixels [x, y, w, h], y down, in the shader's index order. canopy, palm and bark tile (wrap).
export const ATLAS = { w: 1024, h: 512, file: '1024/leaves.webp' };
export const TILES = [
  ['neem', 0, 0, 256, 256], ['rain', 256, 0, 256, 256], ['gulmohar', 512, 0, 256, 256], ['flame', 768, 0, 256, 256],
  ['ashoka', 0, 256, 256, 256], ['copper', 256, 256, 256, 256], ['canopy', 512, 256, 256, 256],
  ['palm', 768, 256, 256, 128], ['bark', 768, 384, 256, 128],
];
export const TILE = Object.fromEntries(TILES.map(([n], i) => [n, i]));
// Linear mean colour of each tile's leaves (alpha-weighted, printed by the baker): far crowns are painted with it, so
// a crown keeps its colour when it cross-fades from leaf cards to a blob.
export const TILE_MEAN = {
  neem: [0.0719, 0.1682, 0.0298], rain: [0.0485, 0.1187, 0.0288], gulmohar: [0.1053, 0.2226, 0.0370],
  flame: [0.2217, 0.0790, 0.0251], ashoka: [0.0310, 0.0936, 0.0246], copper: [0.3157, 0.2062, 0.0154],
  canopy: [0.5, 0.5, 0.5], palm: [0.1690, 0.2514, 0.0458], bark: [0.5, 0.5, 0.5],
};
// A tile's uv rectangle [u0, v0, du, dv] for a texture uploaded with flipY (image top = v 1).
export function tileUV([, x, y, w, h], A = ATLAS) { return [x / A.w, 1 - (y + h) / A.h, w / A.w, h / A.h]; }

// Per-tree instance colour: the tree's tint as a ratio to its species colour, with the flowering state riding on red
// (+2 red flowers, +4 yellow). The vertex shader takes it apart the same way.
export const encodeTint = ([r, g, b], flower = 0) => [r + 2 * flower, g, b];
export function decodeTint([r, g, b]) { const f = Math.floor(r / 2); return { tint: [r - 2 * f, g, b], flower: f }; }

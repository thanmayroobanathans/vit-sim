// ground.js: paint land cover into one canvas texture that the terrain shader samples in world space.
//
// Order matters (later paints over earlier): base ground, lawns and parks, woods, pitches, paving, water, then roads,
// paths and steps as round-capped strokes of their real width. Variation at two scales (big soft patches, small dabs)
// keeps large lawns from reading as flat fills. Last, a soft contact shade round every building grounds it. A second, coarse mask (1 px per metre) records where trees must not
// grow (paths, roads, water, pitches, paving); trees.js asks it through blocked(x, z).
import * as THREE from 'three';
import { palette } from './look.js';
import { toPts, rng } from './geom.js';

const AREA_ORDER = ['grass', 'park', 'wood', 'pitch', 'paving', 'water'];
const NO_TREES = new Set(['pitch', 'paving', 'water']);

function paint(ctx, data, field, s, mask) {
  const { x0, z0 } = field, X = x => (x - x0) * s, Z = z => (z - z0) * s;
  const ring = r => { ctx.moveTo(X(r[0][0]), Z(r[0][1])); for (const p of r) ctx.lineTo(X(p[0]), Z(p[1])); ctx.closePath(); };
  for (const k of AREA_ORDER) {
    if (mask && !NO_TREES.has(k)) continue;
    ctx.fillStyle = mask ? '#fff' : palette[k];
    for (const a of data.areas) if (a.k === k) { ctx.beginPath(); a.rings.map(toPts).forEach(ring); ctx.fill('evenodd'); }
  }
  ctx.lineCap = ctx.lineJoin = 'round';
  // the railway corridor first: level crossings show the road. Inferred walks (k 'walk', tools/add_walkways.py) go
  // under the roads and mapped paths they join: concrete with a pale kerb line, drawn as a wider kerb stroke first
  for (const k of ['rail', 'walk-kerb', 'walk', 'road', 'path', 'steps']) {
    if (mask && k === 'walk-kerb') continue;
    const kk = k === 'walk-kerb' ? 'walk' : k;
    ctx.strokeStyle = mask ? '#fff' : k === 'walk-kerb' ? '#9f988b' : k === 'walk' ? '#d8d3c9' : palette[k]; // pale concrete, kerb line
    for (const p of data.paths) if (p.k === kk) {
      const pts = toPts(p.p);
      ctx.lineWidth = (p.w + (mask ? 2 : k === 'walk-kerb' ? 0.9 : 0)) * s;
      ctx.beginPath(); ctx.moveTo(X(pts[0][0]), Z(pts[0][1]));
      for (const q of pts) ctx.lineTo(X(q[0]), Z(q[1]));
      ctx.stroke();
    }
  }
}

export function paintGround(data, field, renderer) {
  const s = Math.min(2, 4096 / Math.max(field.W, field.D)); // pixels per metre
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(field.W * s); canvas.height = Math.ceil(field.D * s);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = palette.ground; ctx.fillRect(0, 0, canvas.width, canvas.height);
  paint(ctx, data, field, s, false);
  // variation: big soft patches, then small dabs, both faint so the palette still reads
  const r = rng(1);
  for (let i = 0; i < canvas.width * canvas.height / 9000; i++) {
    const x = r() * canvas.width, y = r() * canvas.height, rad = (8 + r() * 30) * s;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, r() < 0.5 ? 'rgba(0,0,0,0.06)' : 'rgba(255,255,240,0.06)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  for (let i = 0; i < canvas.width * canvas.height / 120; i++) {
    ctx.fillStyle = r() < 0.5 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.035)';
    ctx.fillRect(r() * canvas.width, r() * canvas.height, 1 + r() * 2 * s, 1 + r() * 2 * s);
  }
  // contact shade: a soft dark halo hugging every building footprint (baked ambient occlusion, free on every preset).
  // Only the blurred shadow of each footprint is drawn: the shape itself is pushed far off the canvas.
  const off = canvas.width + 1000, X = x => (x - field.x0) * s, Z = z => (z - field.z0) * s;
  ctx.save(); ctx.shadowColor = 'rgba(40,30,20,0.42)'; ctx.shadowBlur = 3.5 * s; ctx.shadowOffsetX = off; ctx.fillStyle = '#000';
  for (const b of data.buildings) {
    ctx.beginPath();
    for (const r of b.rings.map(toPts)) { ctx.moveTo(X(r[0][0]) - off, Z(r[0][1])); for (const q of r) ctx.lineTo(X(q[0]) - off, Z(q[1])); ctx.closePath(); }
    ctx.fill('evenodd');
  }
  ctx.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();

  // tree mask, 1 px per metre
  const m = document.createElement('canvas');
  m.width = Math.ceil(field.W); m.height = Math.ceil(field.D);
  const mc = m.getContext('2d', { willReadFrequently: true });
  paint(mc, data, field, 1, true);
  const px = mc.getImageData(0, 0, m.width, m.height).data;
  const blocked = (x, z) => {
    const i = Math.floor(x - field.x0), j = Math.floor(z - field.z0);
    return i < 0 || j < 0 || i >= m.width || j >= m.height || px[(j * m.width + i) * 4] > 127;
  };
  return { texture: tex, blocked };
}

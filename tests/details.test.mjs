// node --test tests/   detail-plan.js layouts (pure): roof plant, sunshades, kerbs and road paint
import test from 'node:test';
import assert from 'node:assert/strict';
import { roofPlan, facadePlan, roadPlan, offsetLine, cellDist, cellKey, segDist, frame, winTop, KERB } from '../src/detail-plan.js';
import { inside } from '../src/geom.js';

const rect = (x0, z0, x1, z1) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]; // the orientation fetch_campus.py writes
const block = { id: 'w1', rings: [rect(0, 0, 60, 20)], h: 15, area: 1200, flat: true, pitched: false, kind: '', campus: true, arch: 'academic' };

test('frame: the minimum rectangle of a rotated box keeps its size', () => {
  const a = Math.PI / 6, r = rect(-10, -4, 10, 4).map(([x, z]) => [x * Math.cos(a) - z * Math.sin(a), x * Math.sin(a) + z * Math.cos(a)]);
  const F = frame(r);
  assert.ok(Math.abs(F.L - 20) < 1e-6 && Math.abs(F.W - 8) < 1e-6);
  assert.ok(Math.abs(Math.abs(F.ux) - Math.cos(a)) < 1e-6);
});

test('roof: stair rooms, tanks on them, PV tables inside the parapet, clear of the stair rooms, facing south', () => {
  const p = roofPlan(block);
  assert.ok(p.stairs.length >= 1 && p.tanks.length >= 1 && p.solar.length > 10);
  for (const t of p.tanks) assert.ok(t.y > 2 && !t.plinth, 'tanks stand on the stair room slab');
  for (const t of p.solar) {
    assert.ok(t.cz > 0.99, 'panels face +z (south)');
    assert.ok(t.h1 > t.h0 && t.n >= 1 && t.n <= 6);
    for (const [sp, sq] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = t.x + t.ax * sp * t.len / 2 + t.cx * sq * t.dep / 2, z = t.z + t.az * sp * t.len / 2 + t.cz * sq * t.dep / 2;
      assert.ok(x > 0.9 && x < 59.1 && z > 0.9 && z < 19.1, 'a metre inside the roof edge');
      for (const s of p.stairs) assert.ok(Math.abs(x - s.x) > s.L / 2 + 0.5 || Math.abs(z - s.z) > s.W / 2 + 0.5, 'clear of stair rooms');
    }
  }
  assert.deepEqual(roofPlan(block), p, 'deterministic per id');
  assert.equal(roofPlan({ ...block, campus: false }).solar.length, 0, 'PV only on campus roofs');
  assert.equal(roofPlan({ ...block, pitched: true, flat: false }).solar.length, 0);
});

test('roof: an L-shaped footprint never gets a table over the missing corner', () => {
  const L = [[0, 0], [40, 0], [40, 15], [15, 15], [15, 40], [0, 40]];
  const p = roofPlan({ ...block, id: 'w2', rings: [L], area: 1025 });
  assert.ok(p.solar.length > 0);
  for (const t of p.solar) assert.ok(inside([L], t.x, t.z));
});

test('facade: one chajja per window row, just above the shader windows, none above the wall top', () => {
  const b = { id: 'w3', rings: [rect(0, 0, 30, 12)], base: 10, topV: 12.7, fh: 3.6, ww: 1.4, bay: 3, seed: 0.2, arch: 'academic', campus: true, small: false, h: 12 };
  const p = facadePlan(b);
  const rows = [...new Set(p.shades.map(s => s.y.toFixed(2)))].map(Number).sort((a, c) => a - c);
  assert.deepEqual(rows, [0, 1, 2].map(fl => +(10 + fl * 3.6 + winTop(3.6) + 0.12).toFixed(2)));
  for (const s of p.shades) assert.ok(s.y < b.base + b.topV - 0.9 && !s.balcony);
  assert.equal(facadePlan({ ...b, seed: 0.9 }).shades.length, 0, 'flat facades for seeds past CHAJJA_SEED');
  assert.ok(facadePlan({ ...b, arch: 'hostel', id: 'w4' }).shades.some(s => s.balcony), 'hostels get balconies');
});

test('offsetLine: a right angle gets a mitred corner at the offset distance from both legs', () => {
  const o = offsetLine([[0, 0], [10, 0], [10, 10]], 2);
  assert.ok(Math.abs(segDist(o[1][0], o[1][1], 0, 0, 10, 0) - 2) < 1e-6 && Math.abs(segDist(o[1][0], o[1][1], 10, 0, 10, 10) - 2) < 1e-6);
});

test('roads: kerbs stop at a crossing road, dashes stay out of the junction, zebra goes in front of the block', () => {
  const paths = [{ k: 'road', w: 7, p: [-200, 0, 200, 0] }, { k: 'road', w: 7, p: [0, -200, 0, 0] }, { k: 'road', w: 7, p: [0, 0, 0, 200] }];
  const plan = roadPlan(paths, { campus: () => true, targets: [{ x: 100, z: 30 }] });
  assert.ok(plan.kerbs.length > 50 && plan.walks.length > 20 && plan.dashes.length > 20);
  for (const k of plan.kerbs) for (const [x, z] of [[k.x0, k.z0], [k.x1, k.z1]]) {
    assert.ok(!(Math.abs(x) < 3.5 - 1e-6 && Math.abs(z) < 3.5 + 1e-6 && Math.abs(z) > 0.5 && Math.abs(x) > 0.5), 'no kerb across the junction mouth');
    assert.ok(Math.abs(Math.min(Math.abs(x), Math.abs(z)) - (3.5 + KERB.w / 2)) < 1e-6, 'kerbs ride the road edges');
  }
  assert.ok(plan.kerbs.some(k => k.striped) && plan.kerbs.some(k => !k.striped), 'painted near the junction only');
  for (const d of plan.dashes) assert.ok(Math.hypot(d.x0, d.z0) > 4.99 && Math.hypot(d.x1, d.z1) > 4.99);
  assert.equal(plan.zebras.length, 1);
  assert.ok(Math.abs(plan.zebras[0].x - 100) < 1e-6 && Math.abs(plan.zebras[0].z) < 1e-6);
  assert.equal(plan.breakers.length, 2);
  assert.equal(roadPlan(paths, { campus: () => false }).kerbs.length, 0, 'kerbs only on campus');
});

test('cells: key and distance', () => {
  assert.equal(cellKey(250, -10, 200), '1,-1');
  assert.equal(cellDist('1,-1', 200, 250, -10), 0);
  assert.equal(cellDist('0,0', 100, 130, 50), 30);
});

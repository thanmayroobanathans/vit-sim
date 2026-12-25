// node --test tests/   landmarks/hostel.js: the pure helpers, and every registered hostel built on the real campus
// data (flat ground) against the budget and the interiors' doorways.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from '../vendor/three/three.module.min.js';
import hostel, { HOSTELS, HOSTEL_IDS, glyphRuns, analyseRing, storeys, NEAR_BUDGET, DOOR_HALF } from '../src/landmarks/hostel.js';
import { makePlan } from '../src/plan.js';

test('glyphs: runs stay inside each letter, spaces advance, unknown characters are gaps', () => {
  const { runs, width } = glyphRuns('AB C');
  assert.equal(width, 6 * 3 + 3 - 1);
  for (const [x0, x1, r] of runs) { assert.ok(x1 > x0 && r >= 0 && r < 7); assert.ok(Math.floor(x0 / 6) === Math.floor((x1 - 1) / 6) || x0 >= 12); }
  assert.equal(glyphRuns('').runs.length, 0);
  assert.ok(glyphRuns('QUAID-E-MILLAT M. ISMAIL').runs.length > 50);
});

test('rings: outward normals, and a 16-gon reads as a curve while a box does not', () => {
  const box = analyseRing([[0, 0], [10, 0], [10, 10], [0, 10]], false);
  assert.deepEqual(box.E[0].n.map(v => Math.round(v) + 0), [0, -1]); // the edge along z = 0 faces -z, away from the box
  assert.ok(box.curve.every(c => !c));
  const hole = analyseRing([[2, 2], [8, 2], [8, 8], [2, 8]], true);
  assert.deepEqual(hole.E[0].n.map(v => Math.round(v) + 0), [0, 1]); // a courtyard wall faces into the courtyard
  const circle = analyseRing(Array.from({ length: 16 }, (_, i) => [Math.cos(i / 16 * Math.PI * 2) * 6, Math.sin(i / 16 * Math.PI * 2) * 6]), false);
  assert.ok(circle.curve.every(Boolean));
  assert.equal(storeys(41.1, { n: 12 }), 12); assert.equal(storeys(15.4), 4);
});

const data = JSON.parse(readFileSync(new URL('../data/vit.json', import.meta.url)));
const toPts = f => { const p = []; for (let i = 0; i < f.length; i += 2) p.push([f[i], f[i + 1]]); return p; };
const palette = { glass: '#4e5b66' }, material = new THREE.MeshBasicMaterial();

test('every registered hostel exists in the data, builds within budget, and keeps the doorways clear', () => {
  const byId = new Map(data.buildings.map(b => [b.id, b]));
  for (const id of HOSTEL_IDS) {
    const b = byId.get(id); assert.ok(b, `${id} in data/vit.json`);
    const rings = b.rings.map(toPts), rec = { id, rings, base: 0, top: b.h, h: b.h, box: [0, 0, 0, 0] };
    const lod = hostel({ THREE, building: rec, heightAt: () => 0, palette, material });
    assert.equal(lod.levels.length, 2, id);
    const [near, far] = lod.levels.map(l => l.object.geometry);
    const tn = near.attributes.position.count / 3, tf = far.attributes.position.count / 3;
    assert.ok(tn <= NEAR_BUDGET + 2500 && tn + tf <= 20000 + 6000, `${id} ${HOSTELS[id].fam}: near ${tn} far ${tf}`);
    assert.ok(tf < tn, `${id}: the far level is lighter`);
    const pos = near.attributes.position.array;
    for (const v of pos) assert.ok(Number.isFinite(v), `${id}: finite`);
    // the doorways of the walk-in interior (same plan as interiors.js): nothing in front of them below 2.6 m
    const plan = makePlan(rings, 'hostel');
    if (!plan.deep) continue;
    const o = lod.position, P = i => [pos[i] + o.x, pos[i + 1] + o.y, pos[i + 2] + o.z];
    for (const [dx, dz] of plan.doors) {
      let best = null;
      for (const r of rings) for (let i = 0; i < r.length; i++) {
        const [ax, az] = r[i], [bx, bz] = r[(i + 1) % r.length], L = Math.hypot(bx - ax, bz - az) || 1, ux = (bx - ax) / L, uz = (bz - az) / L;
        const t = Math.max(0, Math.min(L, (dx - ax) * ux + (dz - az) * uz)), d = Math.hypot(ax + ux * t - dx, az + uz * t - dz);
        if (!best || d < best.d) best = { d, px: ax + ux * t, pz: az + uz * t, ux, uz };
      }
      let nx = -best.uz, nz = best.ux;
      const ins = (x, z) => { let c = false; for (const r of [rings[0]]) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [ax, az] = r[i], [bx, bz] = r[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c; } return c && !rings.slice(1).some(h => { let k = false; for (let i = 0, j = h.length - 1; i < h.length; j = i++) { const [ax, az] = h[i], [bx, bz] = h[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) k = !k; } return k; }); };
      if (ins(best.px + nx * 0.5, best.pz + nz * 0.5)) { nx = -nx; nz = -nz; }
      const inBox = ([x, y, z]) => { const rx = x - best.px, rz = z - best.pz, s = rx * best.ux + rz * best.uz, d = rx * nx + rz * nz; return Math.abs(s) < DOOR_HALF - 0.6 && d > 0.03 && d < 1.0 && y > 0.1 && y < 2.6; };
      for (let i = 0; i < pos.length; i += 9) {
        const a = P(i), b2 = P(i + 3), c = P(i + 6), m = [0, 1, 2].map(k => (a[k] + b2[k] + c[k]) / 3);
        assert.ok(![a, b2, c, m].some(inBox), `${id}: geometry in front of the doorway at ${dx.toFixed(1)},${dz.toFixed(1)}`);
      }
    }
  }
});

test('index.js registers exactly the hostels hostel.js has settings for', () => {
  const src = readFileSync(new URL('../src/landmarks/index.js', import.meta.url), 'utf8');
  const ids = [...src.matchAll(/(\w+): hostel\b/g)].map(m => m[1]);
  assert.deepEqual([...new Set(ids)].sort(), [...HOSTEL_IDS].sort());
});

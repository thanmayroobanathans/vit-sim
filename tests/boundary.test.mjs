import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cutWalls, frame, gateStyle, distToGate, wantOpen, stepOpen, blocks, gateSpots, addGateSpots, pts, cumLen, project, OPEN_R, CLOSE_R } from '../src/boundary-core.js';
import { createColliders } from '../src/colliders.js';

const wall = { id: 'w1', k: 'wall', h: 2.4, p: [0, 0, 100, 0] };
const gate = { id: 'g', x: 50, z: 0, yaw: 0, w: 8, kind: 'vehicle', name: 'Gate 6', side: 1 };

test('a wall is cut at its gates: two runs that stop at the opening', () => {
  const runs = cutWalls([wall], [gate]);
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[0].p.at(-1), [46, 0]); assert.deepEqual(runs[1].p[0], [54, 0]);
  assert.equal(cutWalls([wall], [{ ...gate, z: 5 }]).length, 1, 'a gate off the wall leaves it whole');
});

test('cutting keeps corners and handles a gate at a corner', () => {
  const L = { id: 'L', p: [0, 0, 50, 0, 50, 50] };
  const runs = cutWalls([L], [{ ...gate, x: 50, z: 25, w: 4, yaw: Math.PI / 2 }]);
  assert.equal(runs.length, 2);
  assert.deepEqual(runs[0].p, [[0, 0], [50, 0], [50, 23]]);
  const c = cumLen(pts(L.p)); assert.equal(c.at(-1), 100);
  assert.ok(Math.abs(project(pts(L.p), c, 52, 10).s - 60) < 1e-9);
});

test('gate frame: u along the wall, the opening ends, the campus side', () => {
  const f = frame({ ...gate, yaw: Math.PI / 2, x: 0, z: 0 }); // wall along -z
  assert.ok(Math.abs(f.ux) < 1e-9 && Math.abs(f.uz + 1) < 1e-9);
  assert.ok(Math.abs(f.e0[1] - 4) < 1e-9 && Math.abs(f.e1[1] + 4) < 1e-9);
  assert.ok(Math.abs(f.nx - 1) < 1e-9, 'n is perpendicular');
});

test('gate opens when someone comes near and closes behind them (hysteresis)', () => {
  let want = false, open = 0;
  const walk = [30, 20, OPEN_R + 1, OPEN_R - 1, 3, 0, 3, OPEN_R + 2, CLOSE_R - 0.5, CLOSE_R + 1, 30];
  const seen = [];
  for (const d of walk) { want = wantOpen(want, d); seen.push(want); }
  assert.deepEqual(seen, [false, false, false, true, true, true, true, true, true, false, false]);
  for (let i = 0; i < 90; i++) open = stepOpen(open, true, 1 / 30, 0.45);
  assert.equal(open, 1, 'fully open in ~2.2 s');
  assert.equal(blocks(open), false);
  for (let i = 0; i < 90; i++) open = stepOpen(open, false, 1 / 30, 0.45);
  assert.equal(open, 0); assert.equal(blocks(open), true);
});

test('distance to a gate is to its opening, not its centre', () => {
  assert.equal(distToGate(gate, 52, 3), 3);
  assert.equal(distToGate(gate, 60, 0), 6);
});

test('gate styles: main drawn by the landmark, slide on wide vehicle gates, booms, foot gates', () => {
  assert.equal(gateStyle({ kind: 'main' }).leaves, 'none');
  assert.equal(gateStyle({ ...gate, w: 9 }).leaves, 'slide');
  assert.equal(gateStyle({ ...gate, w: 5.5, name: 'Gate near X' }).leaves, 'swing2');
  assert.equal(gateStyle({ ...gate, w: 5.5, name: 'Gate near X' }).booth, false);
  assert.equal(gateStyle({ ...gate, w: 5.5 }).booth, true, 'a named gate has a guard booth');
  assert.equal(gateStyle({ kind: 'foot', w: 1.8 }).leaves, 'swing1');
  assert.equal(gateStyle({ kind: 'foot', w: 1.8 }).boom, false);
});

test('a closed leaf blocks the player; switched off by y0 it lets them through', () => {
  const C = createColliders();
  const leaf = C.box({ x: 50, z: 0, hx: 4, hz: 0.1, yaw: 0, y0: -1, y1: 2.2 });
  const p = { x: 50, y: 0, z: 0.2 };
  assert.ok(C.push(p, 0.3, 1.7) > 0 && p.z > 0.35, 'pushed out of the closed leaf');
  leaf.y0 = 1e9; const q = { x: 50, y: 0, z: 0.2 };
  assert.equal(C.push(q, 0.3, 1.7), 0, 'open: no contact');
});

test('gate spots: named and inferred gates, no duplicates of places already labelled', () => {
  const gates = [{ ...gate, id: 'a', name: 'Gate 6' }, { ...gate, id: 'b', x: 500, name: 'Gate near SJT' }, { ...gate, id: 'c', x: 520, name: 'Gate near SJT' },
    { ...gate, id: 'd', x: 900, name: 'Gate near SJT' }];
  const labels = [{ name: 'Gate 6', x: 52, z: 3, tier: 3 }];
  const s = gateSpots(gates, labels);
  assert.deepEqual(s.map(p => p.name), ['Gate near SJT', 'Gate near SJT 2']);
  assert.equal(s[0].tier, 3); assert.match(s[0].search, /gate/);
  const places = { list: [...labels], labels: [...labels] };
  assert.equal(addGateSpots(places, gates), 2); assert.equal(places.labels.length, 3);
});

test('VIT data: the wall is closed round the gates, every gate is on a wall, the Main Gate meets the landmark', () => {
  const d = JSON.parse(readFileSync(new URL('../data/vit.json', import.meta.url)));
  assert.ok(d.walls.length > 20 && d.gates.length > 15);
  const len = d.walls.reduce((a, w) => a + cumLen(pts(w.p)).at(-1), 0);
  assert.ok(len > 8000, `about 10 km of wall (${len.toFixed(0)} m)`);
  for (const g of d.gates) {
    const on = d.walls.some(w => { const p = pts(w.p); return project(p, cumLen(p), g.x, g.z).d < 1.5; });
    assert.ok(on, `${g.name} is on a wall`);
  }
  const main = d.gates.find(g => g.kind === 'main');
  assert.equal(main.name, 'Main Gate');
  const runs = cutWalls(d.walls, d.gates), ends = runs.flatMap(r => [r.p[0], r.p.at(-1)]);
  for (const x of [606, 633]) assert.ok(ends.some(([ex, ez]) => Math.abs(ex - x) < 0.3 && Math.abs(ez - main.z) < 0.5), `the wall stops at the Main Gate post at x ${x}`);
  assert.ok(d.gates.some(g => g.name === '3A Gate') && d.gates.some(g => g.name === 'Gate 6') && d.gates.some(g => g.name === 'Gate 11'));
});

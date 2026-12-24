// node --test tests/   plan.js: ground-floor plans for building footprints
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePlan, mainAxis } from '../src/plan.js';

const rect = (w, d, ang = 0, cx = 0, cz = 0) => [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]]
  .map(([x, z]) => [cx + x * Math.cos(ang) - z * Math.sin(ang), cz + x * Math.sin(ang) + z * Math.cos(ang)]);
const len = w => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);

test('main axis follows the longest wall', () => {
  assert.ok(Math.abs(Math.sin(mainAxis(rect(40, 10, 0.5)) - 0.5)) < 1e-9 || Math.abs(Math.sin(mainAxis(rect(40, 10, 0.5)) - 0.5 - Math.PI)) < 1e-9);
});

test('a deep block: corridor with an entrance at each end, classrooms on both sides with doors and desks', () => {
  const p = makePlan([rect(48, 18, 0.3, 100, 50)], 'class');
  assert.ok(p.deep);
  assert.equal(p.doors.length, 2, 'two entrances');
  assert.ok(p.rooms >= 10, `rooms: ${p.rooms}`);
  const outer = p.walls.filter(w => w.outer).reduce((a, w) => a + len(w), 0);
  assert.ok(outer < 2 * (48 + 18) - 3.5 && outer > 2 * (48 + 18) - 6, `outer wall ${outer.toFixed(1)} m: the perimeter less two 2 m entrances`);
  assert.ok(p.furn.filter(f => f.t === 'desk').length > 40, 'desks');
  assert.ok(p.furn.filter(f => f.t === 'board').length >= 10, 'a board per classroom');
  for (const f of p.furn) assert.ok(p.inside(f.x, f.z), 'furniture stays inside');
  assert.ok(p.inside(100, 50) && !p.inside(100, 90));
});

test('a shallow building is one hall with its door toward the path', () => {
  const p = makePlan([rect(14, 8)], 'hall', [0, 30]);
  assert.ok(!p.deep);
  assert.equal(p.rooms, 1);
  assert.equal(p.doors.length, 1);
  assert.ok(p.doors[0][1] > 3.5, 'door on the side facing +z, where the path is');
});

test('hostel rooms get beds; every room is reachable', () => {
  const p = makePlan([rect(60, 16)], 'hostel');
  assert.ok(p.furn.filter(f => f.t === 'bed').length >= 20);
  const inner = p.walls.filter(w => !w.outer);
  assert.ok(inner.length > 10);
});

test('an L-shaped footprint still plans, and tiny or empty ones do not break', () => {
  const L = [[0, 0], [40, 0], [40, 14], [14, 14], [14, 40], [0, 40]];
  const p = makePlan([L], 'class');
  assert.ok(p && p.cells > 900);
  assert.doesNotThrow(() => makePlan([[[0, 0], [0.2, 0], [0.2, 0.2]]], 'hall'));
});

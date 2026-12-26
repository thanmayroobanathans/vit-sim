import test from 'node:test';
import assert from 'node:assert/strict';
import { createColliders } from '../src/colliders.js';

test('circle, box and wall push a body out to their surface', () => {
  const C = createColliders();
  C.circle({ x: 0, z: 0, r: 0.4 });
  const p = { x: 0.5, y: 0, z: 0 }; assert.equal(C.push(p, 0.3), 1); assert.ok(Math.abs(p.x - 0.7) < 1e-9);
  C.box({ x: 10, z: 0, hx: 1, hz: 0.5, yaw: Math.PI / 2 });          // rotated: 1 m half-length along z
  const b = { x: 10, y: 0, z: 1.1 }; C.push(b, 0.3); assert.ok(Math.abs(b.z - 1.3) < 1e-9 && Math.abs(b.x - 10) < 1e-9);
  C.wall({ ax: 20, az: -5, bx: 20, bz: 5, t: 0.4 });
  const w = { x: 20.1, y: 0, z: 0 }; C.push(w, 0.3); assert.ok(Math.abs(w.x - 20.5) < 1e-9);
  const free = { x: 5, y: 0, z: 5 }; assert.equal(C.push(free, 0.3), 0); assert.deepEqual([free.x, free.z], [5, 5]);
});

test('height spans: step over low things, walk under high ones', () => {
  const C = createColliders();
  C.box({ x: 0, z: 0, hx: 1, hz: 1, y0: 0, y1: 0.3 });                // a kerb-high plinth
  C.box({ x: 5, z: 0, hx: 1, hz: 1, y0: 2.5, y1: 3 });                // a canopy slab overhead
  const a = { x: 0.5, y: 0.35, z: 0 }; assert.equal(C.push(a, 0.3, 1.7), 0);   // standing on top of it
  const b = { x: 5.5, y: 0, z: 0 }; assert.equal(C.push(b, 0.3, 1.7), 0);      // under the canopy
  const c = { x: 0.5, y: 0, z: 0 }; assert.equal(C.push(c, 0.3, 1.7) > 0, true);
});

test('near() finds each shape once across cells; blocked() sees a wall between two points', () => {
  const C = createColliders();
  C.wall({ ax: -50, az: 3, bx: 50, bz: 3, t: 0.3 });                  // spans many cells
  assert.equal(C.near(0, 3, 30).length, 1);
  assert.equal(C.blocked(0, 0, 0, 6), true);
  assert.equal(C.blocked(0, 0, 6, 0), false);
  assert.equal(C.count, 1);
});

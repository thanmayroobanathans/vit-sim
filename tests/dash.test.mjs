// node --test tests/   dash.js: Class Dash routes, the bell, and a run's events
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRoute, timeLimit, createRun, routeKey, fmt, REACH, PACE, DETOUR, GRACE } from '../src/dash.js';

const pool = [
  { id: 'a', x: 0, z: 0 }, { id: 'b', x: 300, z: 0 }, { id: 'c', x: 300, z: 300 }, { id: 'd', x: 0, z: 300 }, { id: 'e', x: 10, z: 5 },
];
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };

test('routes: three different blocks, never where you stand, long legs preferred', () => {
  for (const r of [0, 0.3, 0.6, 0.99]) {
    const route = makeRoute(pool, { x: 0, z: 0 }, seq(r, 0.5, 0.2));
    assert.equal(route.length, 3);
    assert.equal(new Set(route).size, 3, 'no repeats');
    assert.ok(!route.includes(pool[0]) && !route.includes(pool[4]), 'not the block you stand at (a, e are within 25 m)');
    for (let k = 1; k < route.length; k++) assert.ok(Math.hypot(route[k].x - route[k - 1].x, route[k].z - route[k - 1].z) >= 120);
  }
  assert.equal(makeRoute(pool.slice(0, 2), { x: 0, z: 0 }, Math.random).length, 1, 'stops when it runs out of blocks');
  assert.equal(routeKey(pool.slice(1, 3)), 'b>c');
});

test('the bell: distance x detour at pace plus grace, rounded up to 5 s; the bike gets less time', () => {
  const route = [pool[1], pool[2]], start = { x: 0, z: 0 };
  const raw = 600 * DETOUR / PACE.foot + 2 * GRACE;
  assert.equal(timeLimit(route, start), Math.ceil(raw / 5) * 5);
  assert.equal(timeLimit(route, start) % 5, 0);
  assert.ok(timeLimit(route, start, true) < timeLimit(route, start));
});

test('a run: classes in order, done before the bell, with splits', () => {
  const route = [pool[1], pool[2], pool[3]], run = createRun(route, { x: 0, z: 0 });
  assert.deepEqual(run.update(1, { x: 0, z: 0 }), []);
  assert.deepEqual(run.update(1, { x: 300 - REACH + 1, z: 0 }), ['class']);
  assert.equal(run.target(), pool[2]);
  assert.deepEqual(run.update(1, { x: 0, z: 300 }), [], 'the wrong block does not count');
  run.update(1, { x: 300, z: 300 });
  assert.deepEqual(run.update(1, { x: 0, z: 300 }), ['done']);
  assert.ok(run.over && !run.late);
  assert.equal(run.splits.length, 3);
  assert.deepEqual(run.update(1, { x: 0, z: 300 }), [], 'nothing after it is over');
});

test('a run: ten-second warning once, then late when the bell rings', () => {
  const run = createRun([pool[2]], { x: 0, z: 0 });
  const ev = [];
  for (let t = 0; t < run.limit + 2; t += 0.5) ev.push(...run.update(0.5, { x: 0, z: 0 }));
  assert.deepEqual(ev, ['warn', 'late']);
  assert.ok(run.late && run.left() <= 0);
});

test('clock format', () => {
  assert.equal(fmt(0), '0:00.0');
  assert.equal(fmt(65.27), '1:05.3');
  assert.equal(fmt(-3), '0:00.0');
});

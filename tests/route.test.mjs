// node --test tests/route.test.mjs: route extraction for "Go to" (src/route-core.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkNet, createRouter, project, doorsOf, pathSegs } from '../src/route-core.js';
import { inside } from '../src/geom.js';

const road = (...p) => ({ k: 'road', w: 7, p });
const walk = (...p) => ({ k: 'walk', w: 2, p, src: 'inferred' });
const len = pts => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0);
// every point of a route but its first (the player) lies on one of these polylines (within 0.6 m)
const onPaths = (pts, paths) => pts.slice(1).every(([x, z]) => paths.some(p => {
  for (let i = 2; i < p.p.length; i += 2) {
    const ax = p.p[i - 2], az = p.p[i - 1], bx = p.p[i], bz = p.p[i + 1], dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
    if (Math.hypot(ax + dx * t - x, az + dz * t - z) < 0.6) return true;
  }
  return false;
}));

// a 200 m square of roads with a walk from a door at (100, -30) down to the north road's centre line (mid-segment)
const SQUARE = [road(0, 0, 200, 0), road(200, 0, 200, 200), road(200, 200, 0, 200), road(0, 200, 0, 0), walk(100, -30, 100, -12, 100, 0)];

test('the route runs from the player along the network to the door', () => {
  const R = createRouter(walkNet(SQUARE));
  assert.ok(R.setGoal([[100, -30]]));
  const r = R.from(200, 150);
  assert.deepEqual(r.pts[0], [200, 150]);
  assert.deepEqual(r.door, [100, -30]);
  assert.deepEqual(r.pts[r.pts.length - 1], [100, -30]);
  assert.ok(onPaths(r.pts, SQUARE), 'stays on roads and walks');
  assert.ok(Math.abs(r.len - (150 + 100 + 30)) < 6, `up the east road, along the north road, up the walk: ${r.len}`);
  assert.ok(Math.abs(len(r.pts) - r.len) < 1e-6);
});

test('the nearer of two doors by the network wins, and moving re-routes without a new goal', () => {
  const paths = [...SQUARE, walk(100, 230, 100, 212, 100, 200)];
  const R = createRouter(walkNet(paths));
  R.setGoal([[100, -30], [100, 230]]);
  assert.deepEqual(R.from(10, 190).door, [100, 230]);
  assert.deepEqual(R.from(10, 10).door, [100, -30]);
  const r = R.from(150, 190);
  assert.deepEqual(r.door, [100, 230]);
  assert.ok(Math.abs(r.len - (10 + 50 + 30)) < 6, `${r.len}`);
});

test('project: how far along and how far off', () => {
  const r = { pts: [[0, 0], [10, 0], [10, 10]] };
  assert.deepEqual(project(r, 5, 2), { along: 5, d: 2 });
  const p = project(r, 13, 7);
  assert.ok(Math.abs(p.along - 17) < 1e-9 && Math.abs(p.d - 3) < 1e-9);
});

test('a road under a building is cut there: the route goes round, never through', () => {
  const block = [[[60, -10], [140, -10], [140, 10], [60, 10]]]; // straddles the north road
  const solid = (x, z) => inside(block, x, z);
  const open = (x0, z0, x1, z1) => { for (let i = 1; i < 20; i++) { const t = i / 20; if (solid(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t)) return false; } return true; };
  const paths = [...SQUARE.slice(0, 4), walk(170, -30, 170, 0)];
  const R = createRouter(walkNet(paths, { solid, open }));
  R.setGoal([[170, -30]]);
  const r = R.from(30, 0);
  assert.ok(r, 'a route exists');
  assert.ok(r.pts.every(([x, z]) => !solid(x, z)), 'no point inside the block');
  assert.ok(Math.abs(r.len - (30 + 200 + 200 + 200 + 30 + 30)) < 6, `round by the south, not 170 m through the block: ${r.len}`);
  R.setGoal([[170, -30]]);
  const free = createRouter(walkNet(paths)); free.setGoal([[170, -30]]);
  assert.ok(Math.abs(free.from(30, 0).len - 170) < 6, 'without the block: straight along the north road');
});

test('no route to a goal on a separate piece', () => {
  const R = createRouter(walkNet([road(0, 0, 100, 0), road(1000, 1000, 1100, 1000)]));
  R.setGoal([[1050, 1000]]);
  assert.equal(R.from(10, 2), null);
});

test('doors come from plan.js like the interiors: a shallow hall faces the nearest path', () => {
  const rings = [[[-20, 20], [20, 20], [20, 30], [-20, 30]]];
  const d = doorsOf(rings, pathSegs([road(-50, 0, 50, 0)]));
  assert.equal(d.length, 1);
  assert.ok(Math.abs(d[0][1] - 20) < 0.6, `on the road side: ${d[0]}`);
});

// route.js on the real campus (vendored three, no renderer): Main Gate -> SJT, stray and re-route, walk in and arrive
test('route.js: follows, re-routes after straying 15 m, clears at the door', async () => {
  const fs = await import('node:fs');
  const THREE = await import('../vendor/three/three.module.min.js');
  const { createRoute } = await import('../src/route.js');
  const { buildPlaces } = await import('../src/places.js');
  const { toPts, Grid } = await import('../src/geom.js');
  const read = f => JSON.parse(fs.readFileSync(new URL(`../data/${f}`, import.meta.url)));
  const data = read('vit.json'), names = read('vit-names.json').names;
  const grid = new Grid(50);
  for (const b of data.buildings) {
    const rings = b.rings.map(toPts), xs = rings[0].map(p => p[0]), zs = rings[0].map(p => p[1]);
    grid.add({ id: b.id, rings }, Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs));
  }
  let T = 0; Object.defineProperty(performance, 'now', { value: () => T, configurable: true });
  const places = buildPlaces(data, names), player = { pos: { x: 622, z: 359.4 } }; // the plaza inside the Main Gate
  let line = null;
  const route = createRoute({ THREE, data, heightAt: () => 0, buildings: { grid }, places, player, maps: { setRoute: p => { line = p; } }, interiors: null, els: {} });
  const tick = n => { for (let i = 0; i < n; i++) { T += 120; route.update(1 / 30); } };
  assert.ok(route.go(places.search('sjt')[0]));
  const r = route.route;
  assert.ok(r.len > 900 && r.len < 1600, `${r.len}`); assert.equal(line, r.pts, 'the minimap gets the same line');
  assert.ok(route.stats.triangles > 0 && route.stats.triangles <= 2 * Math.ceil(r.len / 1.5) + 2 * r.pts.length);
  const i0 = Math.floor(r.pts.length / 3), [a, c] = [r.pts[i0], r.pts[i0 + 1]], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
  player.pos.x = a[0]; player.pos.z = a[1]; tick(6);
  assert.equal(route.stats.reroutes, 0, 'on the line: no re-route');
  assert.ok(Math.abs(route.stats.left - (r.len - r.pts.slice(1, i0 + 1).reduce((s, p, i) => s + Math.hypot(p[0] - r.pts[i][0], p[1] - r.pts[i][1]), 0))) < 1);
  player.pos.x = a[0] - (c[1] - a[1]) / L * 15; player.pos.z = a[1] + (c[0] - a[0]) / L * 15; tick(6);
  assert.equal(route.stats.reroutes, 1, 'strayed: one re-route');
  assert.deepEqual(route.route.pts[0], [player.pos.x, player.pos.z], 'the new line starts where the player is');
  const d = route.route.door; player.pos.x = d[0] + 2; player.pos.z = d[1]; tick(2);
  assert.equal(route.stats.active, false, 'arrived: cleared'); assert.equal(line, null);
});

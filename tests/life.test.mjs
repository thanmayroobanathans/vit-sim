// node --test tests/   life-core.js: campus life logic (pure; life.js draws it)
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../src/life-core.js';

const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };

test('schedules: busy 8-18, a few in the evening, almost nobody late at night', () => {
  assert.ok(C.crowd(12.5) > 0.95 && C.crowd(10) > 0.7 && C.crowd(16) > 0.7);
  assert.ok(C.crowd(20) > 0.1 && C.crowd(20) < 0.35, 'evening: a few');
  assert.ok(C.crowd(2) < 0.05 && C.crowd(23.5) < 0.05, 'late night: almost none');
  assert.equal(C.crowd(24 + 12.5), C.crowd(12.5), 'wraps');
  const day = C.focus(11), night = C.focus(21);
  assert.ok(day.acad > day.hostel && night.hostel > night.acad, 'blocks by day, hostels by night');
  assert.ok(C.focus(13).food > C.focus(10).food, 'the lunch rush');
  const f = C.fleet(3);
  assert.equal(f.bus, 0); assert.equal(f.shuttle, 0);
  assert.equal(C.fleet(12).shuttle, 1);
  assert.ok(C.occupancy(23, 'hostel', 'cycle') > C.occupancy(12, 'hostel', 'cycle'), 'hostel bicycles home at night');
  assert.ok(C.occupancy(11, 'acad', 'two') > C.occupancy(23, 'acad', 'two'), 'staff two-wheelers by day');
});

test('network: ways share nodes where they meet, samples inside buildings are dropped', () => {
  const paths = [{ k: 'road', w: 7, p: [0, 0, 20, 0] }, { k: 'path', w: 2.4, p: [20, 0, 20, 20] }, { k: 'rail', w: 0, p: [0, 5, 20, 5] }];
  const net = C.buildNet(paths, { step: 5 });
  assert.equal(net.m, 8, 'four 5 m edges each, the rail is not walked');
  const corner = [...Array(net.n).keys()].find(i => net.x[i] === 20 && net.z[i] === 0);
  assert.equal(net.start[corner + 1] - net.start[corner], 2, 'the corner joins road and path');
  const cut = C.buildNet(paths, { step: 5, blocked: (x, z) => x > 8 && x < 12 && z === 0 });
  assert.equal(cut.m, 6, 'the sample at x 10 is inside a building: both edges touching it go');
  const zoned = C.buildNet(paths, { step: 5, zoneAt: (x, z) => (z > 12 ? 0 : 1) });
  assert.ok(zoned.m < net.m && [...zoned.a].every(a => zoned.zone[a] === 1));
});

test('core: dead ends are pruned, loops stay; prunable keeps through roads open', () => {
  // a square loop 0-1-2-3 with a spur 3-4
  const paths = [{ k: 'road', w: 7, p: [0, 0, 10, 0, 10, 10, 0, 10, 0, 0] }, { k: 'road', w: 7, p: [0, 10, 0, 30] }];
  const net = C.buildNet(paths, { step: 20 });
  const mask = C.core(net, () => true);
  let loop = 0, spur = 0;
  for (let e = 0; e < net.m; e++) { const far = net.z[net.a[e]] > 10 || net.z[net.b[e]] > 10; if (mask[e]) far ? spur++ : loop++; }
  assert.equal(loop, 4); assert.equal(spur, 0);
  const keep = C.core(net, () => true, v => net.z[v] < 20);
  assert.ok([...keep].reduce((a, b) => a + b) === 5, 'the spur ends far away: kept');
});

test('motion: walkers cross nodes, turn at dead ends; choose prefers straight on', () => {
  const net = C.buildNet([{ k: 'path', w: 2, p: [0, 0, 10, 0, 20, 0] }], { step: 10 });
  const ag = { e: 0, dir: net.a[0] === 0 ? 1 : -1, s: 0 };
  const pick = (node, from) => C.choose(net, node, from, () => 0.5);
  C.advance(net, ag, 15, pick);
  let [x, z] = C.posOf(net, ag);
  assert.ok(Math.abs(x - 15) < 1e-6 && z === 0);
  C.advance(net, ag, 10, pick); // 25 m: past the end at 20, back to 15
  [x] = C.posOf(net, ag);
  assert.ok(Math.abs(x - 15) < 1e-6, `turned round at the dead end (x ${x})`);
  // a cross: from the west, straight on (east) weighs 3, the sides 1
  const X = C.buildNet([{ k: 'road', w: 7, p: [-10, 0, 0, 0, 10, 0] }, { k: 'road', w: 7, p: [0, -10, 0, 0, 0, 10] }], { step: 20 });
  const mid = [...Array(X.n).keys()].find(i => X.x[i] === 0 && X.z[i] === 0);
  const west = [...X.adj.slice(X.start[mid], X.start[mid + 1])].find(e => X.x[C.other(X, e, mid)] < 0);
  const w = (e, cos) => (cos > 0.8 ? 3 : 1);
  let east = 0;
  for (let i = 0; i < 100; i++) { const e = C.choose(X, mid, west, () => (i + 0.5) / 100, w); if (X.x[C.other(X, e, mid)] > 0) east++; assert.notEqual(e, west); }
  assert.ok(east > 50 && east < 70, `straight on about 3 in 5 (${east})`);
});

test('routes: grow, trim, pose a vehicle on the left of the road', () => {
  const net = C.buildNet([{ k: 'road', w: 7, p: [0, 0, 0, -100] }], { step: 10 });
  const e0 = [...Array(net.m).keys()].find(e => Math.min(net.z[net.a[e]], net.z[net.b[e]]) === -10);
  const r = C.routeStart(net, e0, net.z[net.a[e0]] === 0 ? 1 : -1);
  assert.ok(C.routeExtend(net, r, 45, (node, from) => C.choose(net, node, from, () => 0.5)));
  assert.ok(r.cum.at(-1) >= 45 && r.es.length === r.xs.length - 1);
  const pose = C.vehiclePose(r, 20, 2, 1.75); // heading north: left is west (-x)
  assert.ok(Math.abs(pose.x + 1.75) < 1e-6 && Math.abs(pose.z + 20) < 1e-6, JSON.stringify(pose));
  assert.ok(Math.abs(pose.yaw) < 1e-6, 'facing -Z: yaw 0');
  const d = C.routeTrim(r, 40, 12);
  assert.ok(d < 40 && Math.abs(C.routeAt(r, d)[1] + 40) < 1e-6, 'trimming keeps the same place');
  assert.equal(C.routeExtend(net, r, 500, () => -1), false, 'a route that cannot grow says so');
});

test('brake: stops short of the player in the lane, ignores what is beside or behind', () => {
  const cap = (ox, oz) => C.brake(0, 0, 0, -1, 1.2, ox, oz, 0.45);
  assert.equal(cap(0, -2), 0, 'just ahead: stop');
  assert.ok(cap(0, -10) > 0 && cap(0, -10) < cap(0, -18), 'slows more as it gets closer');
  assert.equal(cap(4, -8), Infinity, 'off to the side');
  assert.equal(cap(0, 5), Infinity, 'behind');
  assert.equal(cap(0, -40), Infinity, 'far ahead');
});

test('pieces: connected parts, small ones masked out', () => {
  const net = C.buildNet([{ k: 'road', w: 7, p: [0, 0, 100, 0] }, { k: 'road', w: 7, p: [0, 50, 10, 50] }], { step: 20 });
  const p = C.pieces(net, () => true, 50);
  assert.equal(p.sizes.length, 2);
  const kept = [...p.mask].reduce((a, b) => a + b);
  assert.equal(kept, 5, 'the 100 m road stays, the 10 m stub goes');
});

test('slots and weights', () => {
  const s = C.rowSlots(0, 0, 10, 0, 2, 1, 1); // along +x, 2 m to the left (north = -z)
  assert.equal(s.length, 9); assert.deepEqual(s[0], [1, -2]);
  assert.equal(C.weighted([1, 3, 6], 0.5), 0); assert.equal(C.weighted([1, 3, 6], 3.5), 2);
  const f = { acad: 1, hostel: 0, food: 0 };
  assert.ok(C.busy({ acad: 2, hostel: 0, food: 0 }, f, C.KIND.road, 7) > C.busy({ acad: 0.1, hostel: 0, food: 0 }, f, C.KIND.road, 7));
});

test('campus data: walk network, vehicle loops and the gate road exist', () => {
  const data = JSON.parse(readFileSync(new URL('../data/vit.json', import.meta.url)));
  const campus = data.areas.filter(a => a.k === 'campus').map(a => { const r = a.rings[0], p = []; for (let i = 0; i < r.length; i += 2) p.push([r[i], r[i + 1]]); return p; });
  const inPoly = (r, x, z) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [xi, zi] = r[i], [xj, zj] = r[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
  const net = C.buildNet(data.paths, { zoneAt: (x, z) => (campus.some(r => inPoly(r, x, z)) ? 1 : Math.hypot(x - 595, z - 392) < 700 ? 2 : 0) });
  let walk = 0, loops = 0;
  const mask = C.core(net, e => net.kind[e] === C.KIND.road && C.edgeZone(net, e) === 1);
  for (let e = 0; e < net.m; e++) { if (C.edgeZone(net, e) === 1) walk += net.len[e]; if (mask[e]) loops += net.len[e]; }
  assert.ok(walk > 20000, `campus walk network ${Math.round(walk)} m`);
  assert.ok(loops > 1000, `campus road loops ${Math.round(loops)} m`);
  const big = C.pieces(net, e => net.kind[e] === C.KIND.road && C.edgeZone(net, e) === 1, 400);
  let drive = 0; for (let e = 0; e < net.m; e++) if (big.mask[e]) drive += net.len[e];
  assert.ok(drive > 9000, `campus roads in big pieces ${Math.round(drive)} m`);
});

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

// ---- game theory: congestion game (life-game.js), trips (life-trips.js), giving way (life-yield.js) ---------------
import * as Gm from '../src/life-game.js';
import * as Tr from '../src/life-trips.js';
import * as Y from '../src/life-yield.js';

const solve = (G, ods, sweeps = 60) => { const A = Gm.assignment(G); A.setDemand(ods); for (let i = 0; i < sweeps; i++) A.step(A.origins.length); return A; };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('equilibrium: Braess network gives the textbook split, and the paradox', () => {
  // s 0, A 1, B 2, t 3: s-A x/100, A-t 45, s-B 45, B-t x/100; 4000 drivers
  const L = [{ a: 0, b: 1, t0: 0, t1: 1, cap: 100, beta: 1 }, { a: 1, b: 3, t0: 45, t1: 0 }, { a: 0, b: 2, t0: 45, t1: 0 }, { a: 2, b: 3, t0: 0, t1: 1, cap: 100, beta: 1 }];
  const A = solve(Gm.graph(4, L), [{ o: 0, d: 3, q: 4000 }]);
  near(A.flow[0], 2000, 1, 'half go by A'); near(A.flow[2], 2000, 1, 'half by B');
  near(A.ods[0].best, 65, 0.05, 'each trip 65');
  assert.ok(A.evaluate() < 1e-4, `relative gap ${A.evaluate()}`);
  // add a free link A-B: everyone takes s-A-B-t and the trip gets longer (80): Braess's paradox
  const B = solve(Gm.graph(4, [...L, { a: 1, b: 2, t0: 0, t1: 0 }]), [{ o: 0, d: 3, q: 4000 }]);
  near(B.flow[4], 4000, 1, 'all over the bridge'); near(B.ods[0].best, 80, 0.05, 'each trip 80');
  assert.ok(B.evaluate() < 1e-4);
});

test('equilibrium: Pigou and an interior split; the gap falls sweep by sweep', () => {
  // Pigou: a fixed road (cost 1) and a congestible one (cost x); 1 unit of traffic: all take the congestible one
  const P = solve(Gm.graph(2, [{ a: 0, b: 1, t0: 1, t1: 0 }, { a: 0, b: 1, t0: 0, t1: 1, cap: 1, beta: 1 }]), [{ o: 0, d: 1, q: 1 }]);
  near(P.flow[1], 1, 1e-3, 'Pigou: all on the variable link'); near(P.total(), 1, 1e-3, 'total cost 1 (the optimum is 3/4)');
  // c1 = 2x, c2 = 1 + x: equal costs at x1 = 2/3
  const S = solve(Gm.graph(2, [{ a: 0, b: 1, t0: 0, t1: 2, cap: 1, beta: 1 }, { a: 0, b: 1, t0: 1, t1: 1, cap: 1, beta: 1 }]), [{ o: 0, d: 1, q: 1 }]);
  near(S.flow[0], 2 / 3, 1e-3, 'two thirds on route 1');
  // a 6 x 6 grid of BPR walkways, many pairs: the amortised sweeps cut the gap
  const n = 6, links = [], id = (i, j) => i * n + j;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (i + 1 < n) links.push({ a: id(i, j), b: id(i + 1, j), t0: 30 + ((i * 7 + j * 3) % 5) * 4, cap: 40 });
    if (j + 1 < n) links.push({ a: id(i, j), b: id(i, j + 1), t0: 30 + ((i * 5 + j * 11) % 5) * 4, cap: 40 });
  }
  const G = Gm.graph(n * n, links), A = Gm.assignment(G);
  A.setDemand([{ o: 0, d: 35, q: 48 }, { o: 5, d: 30, q: 36 }, { o: 30, d: 5, q: 24 }, { o: 12, d: 23, q: 32 }, { o: 2, d: 33, q: 28 }]);
  A.step(A.origins.length); const g1 = A.evaluate();
  for (let k = 0; k < 40; k++) A.step(2); // two origins a call: amortised
  const g2 = A.evaluate();
  assert.ok(g1 > 0.1 && g2 < 0.01 && g2 < g1 * 0.05, `gap ${g1.toFixed(3)} -> ${g2.toFixed(4)}`);
  assert.ok(A.stats.sweeps >= 15 && A.stats.gap < 0.02, `the sweep gap is reported (${A.stats.gap})`);
  for (const od of A.ods) for (const p of od.paths) if (p.f > od.q * 0.02) assert.ok(p.c <= od.best * 1.05, 'used routes cost about the same');
  // demand changes keep the route sets and stay consistent
  A.setDemand([{ o: 0, d: 35, q: 60 }, { o: 12, d: 23, q: 160 }]);
  let sum = 0; for (const od of A.ods) for (const p of od.paths) sum += p.f;
  near(sum, 220, 1e-6, 'route flows follow the new demand');
});

test('contract: chains of short edges become links between junctions and doors', () => {
  const net = C.buildNet([{ k: 'path', w: 2.4, p: [0, 0, 20, 0, 40, 0] }, { k: 'path', w: 2.4, p: [20, 0, 20, 30] }], { step: 5 });
  const door = [...Array(net.n).keys()].find(v => net.x[v] === 40);
  const K = Gm.contract(net, () => true, v => v === door);
  assert.equal(K.G.n, 4, 'three ends and the T junction');
  assert.equal(K.G.m, 3);
  for (const l of K.links) { let s = 0; for (const e of l.edges) s += net.len[e]; near(s, l.len, 1e-9, 'link length'); }
  assert.ok([...K.linkOf].every(l => l >= 0), 'every edge belongs to a link');
});

test('trips follow the hour', () => {
  const top = h => { const ps = Tr.purposes(h); return ps.sort((a, b) => b.rate - a.rate)[0]; };
  assert.equal(`${top(7.75).from}>${top(7.75).to}`, 'hostel>acad', 'to class in the morning');
  assert.equal(`${top(8.9).from}>${top(8.9).to}`, 'acad>acad', 'between classes at 8:50');
  const at = (h, k) => (Tr.purposes(h).find(p => `${p.from}>${p.to}` === k) || { rate: 0 }).rate;
  assert.ok(at(8.9, 'acad>acad') > 5 * at(8.4, 'acad>acad'), 'the class-change wave');
  assert.ok(Tr.classChange(8.9) > 0.8 && Tr.classChange(8.4) < 0.05);
  assert.ok(at(13.45, 'acad>food') > at(10.2, 'acad>food') * 4, 'the lunch rush');
  assert.ok(at(18.6, 'acad>hostel') > at(11, 'acad>hostel'), 'home in the evening');
  assert.ok(at(17.8, 'hostel>ground') > 0 && at(19, 'hostel>library') > 0, 'grounds and library in the evening');
  assert.equal(`${top(23).to}`, 'hostel', 'back to the hostels at night');
  const total = h => Tr.purposes(h).reduce((s, p) => s + p.rate, 0);
  assert.ok(total(3) < 0.2 * total(23) && total(3) < 0.02 * total(8.9), 'almost nobody at 3 am');
  const places = [{ kind: 'hostel', x: 0, z: 0, size: 1000 }, { kind: 'acad', x: 300, z: 0, size: 800 }, { kind: 'acad', x: 0, z: 900, size: 800 }, { kind: 'food', x: 100, z: 0, size: 50 }];
  const ods = Tr.distribute(places, 7.8);
  assert.ok(ods.length && ods.every(o => o.from === 0), 'morning: from the hostel');
  assert.ok(ods.find(o => o.to === 1).q > ods.find(o => o.to === 2).q, 'the nearer block draws more (gravity)');
});

test('giving way: one player goes, deterministic, right of way, speed and crowds matter', () => {
  const veh = o => Y.vehPlayer({ id: 'v', n: 1.5, v: 4, dist: 12, clear: 5, ...o }), ped = o => Y.pedPlayer({ id: 'p', n: 1, cross: 5, vehEta: 3, vehPass: 1, ...o });
  // at a zebra pedestrians have the right of way; a vehicle that can stop gives way
  assert.equal(Y.resolve(veh({ row: 0 }), ped({ row: 1 })).go, 'b');
  // a vehicle too fast to stop goes, zebra or not
  assert.equal(Y.resolve(veh({ v: 12, dist: 6 }), ped({ row: 1 })).go, 'a');
  // no zebra: a lone student waits for a car, a crowd of twelve walks and the car waits
  assert.equal(Y.resolve(veh({ row: 1 }), ped({ n: 1 })).go, 'a');
  assert.equal(Y.resolve(veh({ row: 1 }), ped({ n: 12 })).go, 'b');
  // a full bus (40 aboard) keeps going for a small group
  assert.equal(Y.resolve(veh({ row: 1, n: 40, mass: 4 }), ped({ n: 4 })).go, 'a');
  // fuzz: always exactly one goer, the same answer every time, the same answer with the players swapped
  let r = 7; const rnd = () => ((r = (r * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 2000; i++) {
    const a = Y.vehPlayer({ id: 'a' + i, n: 1 + rnd() * 30, v: rnd() * 12, dist: rnd() * 25, clear: rnd() * 8, waited: rnd() * 20, row: rnd() < 0.5 ? 1 : 0, mass: 1 + rnd() * 3 });
    const b = rnd() < 0.5 ? Y.pedPlayer({ id: 'b' + i, n: 1 + Math.floor(rnd() * 15), waited: rnd() * 20, row: a.row ? 0 : rnd() < 0.5 ? 1 : 0, vehEta: rnd() * 6 })
      : Y.vehPlayer({ id: 'b' + i, n: 1 + rnd() * 30, v: rnd() * 12, dist: rnd() * 25, clear: rnd() * 8, waited: rnd() * 20, row: a.row ? 0 : 1 });
    const x = Y.resolve(a, b), y = Y.resolve(a, b), z = Y.resolve(b, a);
    assert.ok(x.go === 'a' || x.go === 'b'); assert.equal(x.go, y.go);
    assert.equal(z.go, x.go === 'a' ? 'b' : 'a', `symmetric ${JSON.stringify([a, b])}`);
    assert.ok(!x.ne.includes('none') && !x.ne.includes('both'), 'never both wait or both go');
  }
  // exact tie: identical players, the earlier arrival, then the lower id
  assert.equal(Y.resolve({ id: 'x', n: 1, wait: 3, eta: 2 }, { id: 'y', n: 1, wait: 3, eta: 1 }).go, 'b');
  assert.equal(Y.resolve({ id: 'x', n: 1, wait: 3, eta: 1 }, { id: 'y', n: 1, wait: 3, eta: 1 }).why, 'id');
});

test('giving way: no starvation at a busy crossing, no deadlock at a four-way junction', () => {
  // students keep arriving in ones and twos at a road with no zebra while a car waits: impatience gets it through
  let waited = 0, t = 0, passed = false;
  while (t < 120 && !passed) {
    const g = Y.resolve(Y.vehPlayer({ id: 'car', n: 1.5, v: 0, dist: 3, clear: 5, waited, row: 1 }), Y.pedPlayer({ id: 'p' + t, n: 1 + (t % 2), waited: 1, cross: 5, vehEta: 2, vehPass: 1 }));
    if (g.go === 'a') passed = true; else { waited += 0.5; t += 0.5; }
  }
  assert.ok(passed && t < 60, `the car goes after ${t} s`);
  // four identical cars at a four-way junction (give way to the right alone would deadlock): one at a time, all pass
  const dirs = [[0, -1], [-1, 0], [0, 1], [1, 0]];
  let left = dirs.map((d, i) => ({ id: 'c' + i, n: 1.5, wait: 4, waited: 0, eta: 2, ux: d[0], uz: d[1], w: 7, row: 0 }));
  const order = [];
  for (let round = 0; round < 8 && left.length; round++) {
    const w = Y.junctionOrder(left);
    assert.ok(w >= 0);
    order.push(left[w].id); left = left.filter((_, i) => i !== w).map(p => ({ ...p, waited: p.waited + 3 }));
  }
  assert.equal(order.length, 4, `all four pass: ${order}`);
  assert.deepEqual(order, (() => { let l = dirs.map((d, i) => ({ id: 'c' + i, n: 1.5, wait: 4, waited: 0, eta: 2, ux: d[0], uz: d[1], w: 7, row: 0 })); const o = []; while (l.length) { const w = Y.junctionOrder(l); o.push(l[w].id); l = l.filter((_, i) => i !== w).map(p => ({ ...p, waited: p.waited + 3 })); } return o; })(), 'deterministic');
  // give way to the right; the main road first
  assert.equal(Y.rowBetween({ ux: 0, uz: -1, w: 7 }, { ux: -1, uz: 0, w: 7 }), -1, 'b comes from a\'s right');
  assert.equal(Y.rowBetween({ ux: 0, uz: -1, w: 7 }, { ux: 1, uz: 0, w: 7 }), 1);
  assert.equal(Y.rowBetween({ ux: 0, uz: -1, w: 4.5 }, { ux: 1, uz: 0, w: 11 }), -1, 'the main road');
  // braking: a student on the kerb beside a bus does not stop it, one in the lane does
  const lane = 1.6, hw = 1.225;
  assert.equal(C.brake(lane, 0, 0, -1, hw, 3.4, -8, 0.25, { pad: 0.15 }), Infinity, 'on the kerb');
  assert.ok(C.brake(lane, 0, 0, -1, hw, 1.0, -8, 0.25, { pad: 0.15 }) < 6, 'in the lane');
});

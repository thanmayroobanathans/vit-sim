// node --test tests/   src/game: Blotto learning, capture rules, discovery, saves and the multiplayer merge
import test from 'node:test';
import assert from 'node:assert/strict';
import { payoff, bestResponse, mwuStep, fpStep, equilibrium, exploitability, othersTotal } from '../src/game/blotto.js';
import { stepPoint, freshPoint, mergePoints, rank, CAPTURE_S } from '../src/game/capture.js';
import { freshDiscovery, checkDiscovery, sanitizeDiscovery, hint, KPD_WALK } from '../src/game/discovery.js';
import { SPOTS, POINTS, TEAMS, ACHIEVEMENTS, resolveSpots } from '../src/game/spots.js';
import * as C from '../src/game/conquest.js';

const close = (a, b, tol, msg) => a.forEach((v, j) => assert.ok(Math.abs(v - b[j]) < tol, `${msg}: ${a.map(v => v.toFixed(3))} vs ${b.map(v => v.toFixed(3))}`));

test('blotto: best response is exact (water-filling beats every nearby split)', () => {
  const O = [0.5, 0.2, 0.9], v = [3, 2, 1], x = bestResponse(O, v, 1, 0);
  assert.ok(Math.abs(x.reduce((a, b) => a + b) - 1) < 1e-9);
  const best = payoff(x, O, v, 0);
  for (let k = 0; k < 200; k++) { // random feasible splits never do better
    const r = [Math.random(), Math.random(), Math.random()], s = r[0] + r[1] + r[2];
    assert.ok(payoff(r.map(q => q / s), O, v, 0) <= best + 1e-9);
  }
  close(bestResponse(equilibrium(v, 1), v, 1, 0), equilibrium(v, 1), 1e-6, 'proportional is a best response to proportional');
});

test('blotto: MWU self-play converges to the known equilibrium (Friedman: split in proportion to value)', () => {
  const v = [3, 2, 1], eq = equilibrium(v, 1);
  for (const players of [2, 3]) {
    let W = Array.from({ length: players }, (_, i) => i ? [1 / 3, 1 / 3, 1 / 3] : [0.8, 0.1, 0.1]), X = W.map(w => w.slice());
    for (let it = 0; it < 400; it++) {
      const next = W.map((w, i) => mwuStep(w, othersTotal(X, i), v, { budget: 1, eta: 0.3, gamma: 0, eps: 0 }));
      W = next.map(r => r.w); X = next.map(r => r.x);
    }
    for (const x of X) close(x, eq, 0.01, `${players} players`);
    for (let i = 0; i < players; i++) assert.ok(exploitability(X[i], othersTotal(X, i), v, 1, 0) < 1e-3, 'nobody gains by deviating');
  }
  // unequal budgets: still proportional to value, scaled by budget
  let W = [[0.6, 0.2, 0.2], [0.2, 0.2, 0.6]], B = [2, 1], X = W.map((w, i) => w.map(q => q * B[i]));
  for (let it = 0; it < 600; it++) {
    const next = W.map((w, i) => mwuStep(w, othersTotal(X, i), v, { budget: B[i], eta: 0.3, eps: 0 }));
    W = next.map(r => r.w); X = next.map(r => r.x);
  }
  close(X[0], equilibrium(v, 2), 0.02, 'budget 2'); close(X[1], equilibrium(v, 1), 0.02, 'budget 1');
});

test('blotto: fictitious play converges too', () => {
  const v = [4, 1, 1, 2], eq = equilibrium(v, 1);
  let A = [{ obar: [0, 0, 0, 0], n: 0 }, { obar: [0, 0, 0, 0], n: 0 }], X = [[1, 0, 0, 0], [0, 0, 0, 1]];
  for (let it = 0; it < 3000; it++) {
    const next = A.map((a, i) => fpStep(a.obar, a.n, othersTotal(X, i), v, { budget: 1, eps: 0.001 }));
    A = next; X = next.map(r => r.x);
  }
  for (const x of X) close(x, eq, 0.03, 'FP');
});

test('capture: deterministic, contested points are slower, defenders undo progress', () => {
  const run = (press, secs, pt = freshPoint()) => { let ev = null, t = 0; for (let k = 0; k < secs * 30; k++) ev = stepPoint(pt, press, 1 / 30, ++t, 'me') || ev; return { pt, ev }; };
  const a = run({ SCHEME: 1 }, CAPTURE_S + 0.1), b = run({ SCHEME: 1 }, CAPTURE_S + 0.1);
  assert.deepEqual(a, b, 'same inputs, same result');
  assert.equal(a.pt.owner, 'SCHEME'); assert.equal(a.ev, 'captured');
  assert.equal(run({ SCHEME: 1 }, CAPTURE_S - 0.2).pt.owner, null, 'not before the capture time');
  const slow = run({ SCHEME: 1, SCOPE: 0.5 }, CAPTURE_S + 0.1).pt;
  assert.equal(slow.owner, null); assert.equal(slow.cap, 'SCHEME'); assert.ok(Math.abs(slow.prog - 0.5) < 0.03, 'half the margin, half the speed');
  assert.equal(run({ SCHEME: 1, SCOPE: 1 }, 30).pt.prog, 0, 'a tie stalls');
  const held = { owner: 'SCOPE', cap: 'SCHEME', prog: 0.5, t: 0, by: '' };
  run({ SCOPE: 1 }, CAPTURE_S, held);
  assert.equal(held.prog, 0); assert.equal(held.cap, null); assert.equal(held.owner, 'SCOPE');
  assert.equal(rank({ B: 1, A: 1 }).lead, 'A', 'ties break by name, the same on every client');
});

test('multiplayer merge: last writer wins per point, ties to the larger id', () => {
  const local = { sjt: { owner: 'SCOPE', cap: null, prog: 0, t: 10, by: 'a' }, tt: { owner: null, cap: null, prog: 0, t: 50, by: 'a' } };
  const remote = { sjt: { owner: 'SMEC', cap: null, prog: 0, t: 20, by: 'b' }, tt: { owner: 'SAS', cap: null, prog: 0, t: 40, by: 'b' }, mb: { owner: 'SAS', cap: 'SCOPE', prog: 0.3, t: 5, by: 'b' } };
  assert.ok(mergePoints(local, remote));
  assert.equal(local.sjt.owner, 'SMEC'); assert.equal(local.tt.owner, null); assert.equal(local.mb.prog, 0.3);
  mergePoints(local, { sjt: { owner: 'SBST', cap: null, prog: 0, t: 20, by: 'a' } });
  assert.equal(local.sjt.owner, 'SMEC', 'equal time: larger writer id keeps it');
});

test('discovery: walk near a spot to find it; achievements; fast travel does not count as walking to Katpadi', () => {
  const spots = [{ id: 'sjt', group: 'academic', x: 0, z: 0, r: 30 }, { id: 'katpadi', group: 'around', x: 1000, z: 0, r: 50 }];
  const D = freshDiscovery();
  assert.equal(checkDiscovery(D, spots, { x: 100, z: 0 }).length, 0);
  const ev = checkDiscovery(D, spots, { x: 20, z: 10 }, { hour: 12 });
  assert.equal(ev[0].type, 'spot'); assert.ok(D.found.sjt);
  assert.ok(ev.some(e => e.type === 'ach' && e.ach.id === 'half'));
  checkDiscovery(D, spots, { x: 990, z: 0 }, { moved: 900 }); // teleported there
  assert.ok(D.found.katpadi && !D.ach.katpadi, 'fast travel: found, but no walking achievement');
  const W = freshDiscovery();
  for (let x = 0; x <= 960; x += 20) checkDiscovery(W, spots, { x, z: 0 }, { moved: 20, bike: true, hour: 21 });
  assert.ok(W.stats.run >= KPD_WALK && W.ach.katpadi && W.ach.night, 'walked: platform ticket and night owl');
  assert.ok(Math.abs(W.stats.bikeM - 980) < 1e-9);
  assert.equal(hint(spots[1], { x: 0, z: 0 }), '1.0 km east');
  assert.deepEqual(sanitizeDiscovery(JSON.parse(JSON.stringify(W))), W, 'round-trips through JSON');
  assert.deepEqual(sanitizeDiscovery('junk'), freshDiscovery());
});

test('spots data: 25-40 spots, unique ids, every fact cited, the right teams and points', () => {
  assert.ok(SPOTS.length >= 25 && SPOTS.length <= 40, `${SPOTS.length} spots`);
  assert.equal(new Set(SPOTS.map(s => s.id)).size, SPOTS.length);
  assert.ok(POINTS.length >= 8 && POINTS.length <= 12);
  assert.ok(TEAMS.some(t => t.id === 'SCHEME') && TEAMS.length >= 6);
  assert.ok(ACHIEVEMENTS.length >= 4);
  const list = [{ id: 'r20995799', name: 'SJT', x: 5, z: 5, rings: [[[0, 0], [100, 0], [100, 60], [0, 60]]] }, { id: 'n1619807763', name: 'Fountain', x: 1, z: 2 }];
  const r = resolveSpots(SPOTS, list);
  assert.equal(r.length, 2); assert.equal(r[0].x, 50); assert.ok(r[0].r > 55); assert.equal(r[1].r, 26);
  const D = freshDiscovery(); // a long building: found walking past its front, not from across the road
  assert.equal(checkDiscovery(D, r, { x: 95, z: 100 }).filter(e => e.type === 'spot').length, 0);
  assert.equal(checkDiscovery(D, r, { x: 95, z: 80 }).filter(e => e.type === 'spot')[0]?.spot.id, 'sjt');
});

test('conquest: rivals learn and capture, state is JSON-safe, saves round-trip, remote merges', () => {
  const layout = POINTS.map((p, j) => ({ id: p.id, name: p.id, x: j * 200, z: 0, v: p.v }));
  C.init(layout, { pid: 'me' });
  C.setTeam('SCHEME'); C.setEnabled(true);
  let reasons = []; const off = C.onChange(r => reasons.push(r));
  let caps = [];
  for (let k = 0; k < 4 * 300; k++) caps.push(...C.tick(0.25, { now: 1000 + k * 250, humans: [{ team: 'SCHEME', x: 0, z: 0 }] }));
  off();
  const s = C.getState();
  assert.equal(JSON.stringify(JSON.parse(JSON.stringify(s))), JSON.stringify(s), 'JSON-safe');
  assert.equal(s.points.sjt.owner, 'SCHEME', 'standing at SJT for 5 minutes holds it');
  assert.ok(caps.some(e => e.mine), 'your capture is flagged');
  assert.ok(caps.some(e => e.team !== 'SCHEME'), 'rival schools capture points too');
  assert.ok(reasons.includes('tick') && reasons.includes('capture'));
  const plan = s.ai.SCOPE.w, v = layout.map(p => p.v);
  assert.ok(plan[v.indexOf(3)] > plan[v.indexOf(1)], 'more effort on a valuable point than a minor one');
  assert.ok(C.standings()[0].inf > 0);
  // save round trip
  const saved = JSON.stringify(C.getState());
  C.reset(); assert.notEqual(C.getState().points.sjt.owner, 'SCHEME');
  assert.ok(C.load(JSON.parse(saved)));
  assert.equal(JSON.stringify(C.getState()), saved, 'load(getState()) is the same state');
  assert.equal(C.load({ v: 99 }), false);
  // remote: a friend's newer write wins that point, an older one does not
  const friend = JSON.parse(saved); friend.pid = 'friend';
  friend.points.sjt = { owner: 'SMEC', cap: null, prog: 0, t: 9e12, by: 'friend' };
  friend.points.tt = { owner: 'SAS', cap: null, prog: 0, t: 1, by: 'friend' };
  const ttBefore = C.getState().points.tt.owner;
  assert.ok(C.applyRemote(friend, 'friend'));
  const m = C.getState();
  assert.equal(m.points.sjt.owner, 'SMEC'); assert.equal(m.points.tt.owner, ttBefore); assert.equal(m.friends.friend.team, 'SCHEME');
  assert.equal(C.applyRemote(friend, 'me'), false, 'never merges your own echo');
});

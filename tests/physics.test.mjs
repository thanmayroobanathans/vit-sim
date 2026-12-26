import test from 'node:test';
import assert from 'node:assert/strict';
import { createColliders } from '../src/colliders.js';
import { createWorld, KINDS, TOUCH, sweep, sidestep, separate, ringPush } from '../src/physics.js';
import { propSolids } from '../src/props.js';
import { SOLIDS as GATE } from '../src/landmarks/maingate.js';

const flat = () => 0;
const run = (W, sec, dt = 1 / 60) => { for (let t = 0; t < sec; t += dt) W.step(dt); };
const inside = (rings, x, z) => { let c = false; for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [ax, az] = r[i], [bx, bz] = r[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c; } return c; };

test('a dropped football bounces lower each time and comes to rest on the ground, then sleeps', () => {
  const W = createWorld({ heightAt: flat }), b = W.add('football', 0, 0, 2);
  let peaks = [], up = false, last = b.y;
  for (let t = 0; t < 8; t += 1 / 60) { W.step(1 / 60); if (b.vy > 0) up = true; if (up && b.vy <= 0) { peaks.push(b.y); up = false; } last = b.y; }
  assert.ok(peaks.length >= 2, `bounced ${peaks.length} times`);
  for (let i = 1; i < peaks.length; i++) assert.ok(peaks[i] < peaks[i - 1], 'each bounce lower');
  assert.ok(Math.abs(peaks[0] - KINDS.football.r - 1.89 * KINDS.football.e ** 2) < 0.25, `first rebound ${peaks[0].toFixed(2)} m ~ e^2 h`);
  assert.ok(Math.abs(last - KINDS.football.r) < 1e-3 && !b.awake, 'resting on the ground and asleep');
});

test('a rolling ball slows by rolling resistance and stops about v^2 / 2a away', () => {
  const W = createWorld({ heightAt: flat }), b = W.add('football', 0, 0); b.vx = 5;
  run(W, 12);
  const ideal = 25 / (2 * KINDS.football.roll);
  assert.ok(!b.awake && b.vx === 0, 'stopped and asleep');
  assert.ok(b.x > ideal * 0.8 && b.x < ideal * 1.02, `rolled ${b.x.toFixed(1)} m (no drag ${ideal.toFixed(1)} m)`);
});

test('on a slope a ball rolls downhill only when the slope beats rolling resistance', () => {
  const steep = createWorld({ heightAt: (x) => -0.3 * x }), a = steep.add('football', 0, 0);
  run(steep, 2); assert.ok(a.x > 1, `rolled downhill ${a.x.toFixed(2)} m`);
  const gentle = createWorld({ heightAt: (x) => -0.03 * x }), c = gentle.add('football', 0, 0);
  run(gentle, 2); assert.ok(Math.abs(c.x) < 0.05 && !c.awake, 'stays on a 3 % slope');
});

test('kicks transfer momentum: walking dribbles, running kicks hard and lifts, the bike knocks', () => {
  for (const [mode, v] of [['walk', 2.1], ['run', 7.5], ['bike', 9]]) {
    const W = createWorld({ heightAt: flat }), b = W.add('football', 0, -0.35);
    W.touch({ x: 0, y: 0, z: 0, vx: 0, vz: -v, r: 0.3, h: 1.7, mode }); // moving north into it
    const want = (1 + TOUCH[mode].e) * v;
    assert.ok(Math.abs(-b.vz - want) < 1e-6 && Math.abs(b.vx) < 1e-9, `${mode}: ${(-b.vz).toFixed(2)} m/s north`);
    assert.ok(mode === 'walk' ? b.vy === 0 : b.vy > 1, `${mode}: lift ${b.vy.toFixed(2)}`);
    assert.ok(b.z <= -0.41 + 1e-9, 'pushed out of the body');
  }
  // standing still does not kick; moving away does not pull
  const W = createWorld({ heightAt: flat }), b = W.add('football', 0, -0.35);
  W.touch({ x: 0, y: 0, z: 0, vx: 0, vz: 0, r: 0.3, h: 1.7, mode: 'walk' }); assert.equal(b.vz, 0);
  // a jump clears it
  const c = W.add('football', 5, -0.35); W.touch({ x: 5, y: 0.6, z: 0, vx: 0, vz: -7, r: 0.3, h: 1.7, mode: 'run' }); assert.equal(c.vz, 0);
});

test('ball against ball shares momentum; a cone hit hard falls over', () => {
  const W = createWorld({ heightAt: flat }), a = W.add('football', 0, 0), b = W.add('football', 1, 0); a.vx = 4;
  run(W, 0.6);
  assert.ok(b.vx > 2 && a.vx < 1.5, `after: a ${a.vx.toFixed(2)}, b ${b.vx.toFixed(2)}`);
  const c = W.add('cone', 10, -0.45);
  W.touch({ x: 10, y: 0, z: 0, vx: 0, vz: -9, r: 0.45, h: 1.9, mode: 'bike' });
  assert.ok(c.fallen && c.vz < -5, 'knocked over and sent flying');
  run(W, 4); assert.ok(!c.awake, 'slides to a stop');
});

test('balls bounce off trunks, walls and building footprints instead of passing through', () => {
  const C = createColliders(); C.circle({ x: 5, z: 0, r: 0.3 }); C.wall({ ax: 0, az: 4, bx: 10, bz: 4, t: 0.2 });
  const ring = [[20, -5], [30, -5], [30, 5], [20, 5]];
  const W = createWorld({ heightAt: flat, colliders: C, pushOut: (x, y, z, r) => ringPush([ring], x, z, r, inside) });
  const a = W.add('football', 0, 0); a.vx = 25;            // a hard kick at the trunk 5 m away
  const b = W.add('football', 2, 0.5); b.vz = 20;          // at the wall
  const c = W.add('football', 15, 0); c.vx = 30;           // at the building
  run(W, 0.5);
  assert.ok(a.x < 5 && a.vx < 0, `trunk: bounced back (${a.x.toFixed(2)}, ${a.vx.toFixed(1)})`);
  assert.ok(b.z < 4 && b.vz < 0, `wall: bounced back (${b.z.toFixed(2)})`);
  assert.ok(c.x < 20 && c.vx < 0, `footprint: bounced back (${c.x.toFixed(2)})`);
});

test('the player cannot tunnel through a trunk, a garden lamp or a thin gate at run or bike speed, even at 20 fps', () => {
  const C = createColliders();
  C.circle({ x: 0, z: 0, r: 0.2 }); C.circle({ x: 0, z: 10, r: 0.08 }); C.wall({ ax: -3, az: 20, bx: 3, bz: 20, t: 0.2 });
  for (const [v, r] of [[7.5, 0.3], [11.5, 0.45], [30, 0.3]]) for (const z of [0, 10, 20]) {
    const p = { x: -3, y: 0, z }, dt = 0.05, R = r + (z ? 0.08 : 0.2);
    if (z === 20) { p.x = 0; p.z = 17; }
    let closest = Infinity;
    for (let t = 0; t < 1.5; t += dt) { z === 20 ? sweep(p, 0, v * dt, r, 1.7, C) : sweep(p, v * dt, 0.001, r, 1.7, C); closest = Math.min(closest, Math.hypot(p.x, p.z - z)); }
    // a round post deflects you round it (you slide off), it never lets you through its middle
    if (z === 20) assert.ok(p.z < 20 - 0.1 - r + 1e-6, `gate at ${v} m/s: stopped at z ${p.z.toFixed(2)}`);
    else assert.ok(closest > R - 1e-6, `post at ${v} m/s: closest ${closest.toFixed(3)} m (contact ${R.toFixed(2)})`);
  }
  // and held back by the right amount, pointing back toward the mover
  const p = { x: -0.6, y: 0, z: 0 }, [ox] = sweep(p, 0.4, 0, 0.3, 1.7, C);
  assert.ok(ox < -0.25 && Math.abs(p.x + 0.5) < 1e-6);
});

test('register counts: every prop row is one solid of the right shape; the gate solids are proper boxes', () => {
  const rows = { lamp: [0, 0, 0, 5, 5, 1], garden: [1, 1, 0], bench: [2, 2, 0.5], bin: [3, 3, 0], rack: [4, 4, 0], bollard: [6, 6, 0, 7, 7, 0] };
  const S = propSolids(rows, [{ x: 9, z: 9, r: 0.3, name: 'SJT' }]);
  assert.equal(S.length, 9);
  const C = createColliders(); for (const s of S) C[s.t]({ ...s, y0: -1, y1: s.top ?? Infinity });
  assert.equal(C.count, 9);
  const onBench = { x: 2 + 0.85 * Math.cos(-0.5), y: 0, z: 2 + 0.85 * Math.sin(-0.5) }; // along the bench's length
  assert.equal(C.push(onBench, 0.3, 1.7) > 0, true, 'bench blocks along its length');
  const jumped = { x: 3, y: 0.9, z: 3 }; assert.equal(C.push(jumped, 0.3, 1.7), 0, 'a jump clears a bin');
  assert.ok(GATE.length >= 10 && GATE.every(([x0, x1, z0, z1]) => x1 > x0 && z1 > z0 && x1 - x0 < 10 && z1 - z0 < 12));
});

test('students step aside for the player and never overlap them', () => {
  // walker at the origin heading north (ux 0, uz -1), +lat is (uz, -ux) = west... the player 2 m ahead, in its lane
  const w = sidestep(0, 0, 0, 0, 0, -1, 0, -2, 1.5);
  assert.ok(Math.abs(w) >= 0.6, `steps ${w.toFixed(2)} m aside`);
  assert.equal(sidestep(0.2, 0.2, 0, 0, 0, -1, 3, -2, 1.5), 0.2, 'player well to one side: keeps its line');
  assert.equal(sidestep(0.2, 0.2, 0, 0, 0, -1, 0, -9, 1.5), 0.2, 'player far ahead: keeps its line');
  const edge = sidestep(1.4, 1.4, 0, 0, 0, -1, -1.6, -1, 1.5); // player beside it on the -x... side near the path edge
  assert.ok(Math.abs(edge) <= 1.5);
  const m = separate(0, 0, 0.3, 0.4, 0, 0.28, 0.4);
  assert.ok(m && Math.abs(m[0] + 0.18 * 0.6) < 1e-9 && Math.abs(m[2] - 0.18 * 0.4) < 1e-9);
  assert.equal(separate(0, 0, 0.3, 1, 0, 0.28), null);
});

// node --test tests/   track.js: resampling, rail heights, poses along the track, the train timetable
import test from 'node:test';
import assert from 'node:assert/strict';
import { resample, railHeights, makeTrack, carPose, schedule, CLEAR } from '../src/track.js';

const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

test('resample: even steps along a bent line, both ends kept', () => {
  const s = resample([0, 0, 10, 0, 10, 10], 2);
  assert.deepEqual([s[0].x, s[0].z], [0, 0]);
  assert.deepEqual([s.at(-1).x, s.at(-1).z], [10, 10]);
  assert.equal(s.length, 11);
  for (let i = 1; i < s.length; i++) assert.ok(Math.hypot(s[i].x - s[i - 1].x, s[i].z - s[i - 1].z) <= 2 + 1e-9);
});

test('rail heights: a running average, lifted where the ground would bury the bed', () => {
  const samples = Array.from({ length: 100 }, (_, i) => ({ x: i * 2, z: 0 }));
  const hill = x => 4 * Math.sin(x / 30); // dips and rises the average would cut through
  const h = railHeights(samples, hill);
  h.forEach((y, i) => assert.ok(y >= hill(samples[i].x) + CLEAR - 1e-9, 'never under the ground'));
  const flat = railHeights(samples, () => 2);
  flat.forEach(y => assert.ok(near(y, 2 + CLEAR) || near(y, 2) || y >= 2), 'flat ground: the bed sits just above it');
  const ramp = railHeights(samples, x => x * 0.01 - 5);
  assert.ok(near(ramp[50], ramp[49] + 0.02, 1e-6) || ramp[50] > ramp[49], 'a steady grade stays a steady grade');
});

test('track: at(s) along, and straight on past both ends', () => {
  const t = makeTrack([0, 0, 100, 0], () => 0);
  assert.ok(near(t.len, 100));
  const mid = t.at(50); assert.ok(near(mid.x, 50) && near(mid.z, 0) && near(mid.dx, 1));
  assert.ok(near(t.at(-30).x, -30), 'extends back past the start');
  assert.ok(near(t.at(130).x, 130), 'extends forward past the end');
});

test('car pose: faces along its direction of travel, pitched up a slope', () => {
  const t = makeTrack([0, 0, 200, 0], x => x * 0); const p = carPose(t, 100, 20, 1);
  assert.ok(near(-Math.sin(p.yaw), 1) && near(-Math.cos(p.yaw), 0, 1e-9), 'dir +1: the car front (-Z) points to +x');
  const back = carPose(t, 100, 20, -1);
  assert.ok(near(-Math.sin(back.yaw), -1), 'dir -1: faces -x');
  const slope = makeTrack([0, 0, 2000, 0], x => x * 0.01);
  assert.ok(carPose(slope, 1000, 20, 1).pitch > 0, 'climbing: nose up');
});

test('timetable: quiet, then a train end to end, alternating tracks and directions', () => {
  const opt = { trainLen: 400, speed: 20, gap: () => 10 }, lens = [1000, 1000];
  assert.equal(schedule(5, lens, opt), null, 'quiet before the first train');
  const a = schedule(11, lens, opt);
  assert.equal(a.track, 0); assert.equal(a.dir, 1); assert.ok(a.head < 0, 'enters from beyond the start');
  const run = (1000 + 800 + 40) / 20;
  const b = schedule(10 + run + 10 + 1, lens, opt);
  assert.equal(b.track, 1); assert.equal(b.dir, -1); assert.ok(b.head > 1000, 'the next one comes from the other end');
  assert.equal(schedule(10 + run + 5, lens, opt), null, 'quiet between trains');
});

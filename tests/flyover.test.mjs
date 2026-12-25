import test from 'node:test';
import assert from 'node:assert/strict';
import { TOUR, HOLD, BLEND, tourStops, tourPose } from '../src/flyover.js';

const sq = (id, x, z, s, h) => ({ id, h, rings: [[x - s, z - s, x + s, z - s, x + s, z + s, x - s, z + s]] });
const stops = tourStops([sq(TOUR[0][0], 0, 0, 10, 8), sq(TOUR[1][0], 500, 0, 30, 40), sq('other', 9, 9, 1, 1)]);

test('tourStops keeps tour order, finds centres, skips missing ids', () => {
  assert.equal(stops.length, 2);
  assert.equal(stops[0].name, TOUR[0][1]); assert.deepEqual([stops[1].x, stops[1].z], [500, 0]);
  assert.ok(Math.abs(stops[0].r - Math.hypot(10, 10)) < 1e-9);
});

test('tourPose circles a stop, looks at it, then glides to the next without jumps', () => {
  const p = tourPose(stops, 1);
  assert.equal(p.i, 0); assert.deepEqual(p.at.slice(0, 1), [0]);
  assert.ok(Math.hypot(p.pos[0], p.pos[2]) >= 70);
  let prev = tourPose(stops, 0).pos, worst = 0;
  for (let t = 0.05; t < HOLD * 2 + 1; t += 0.05) { const q = tourPose(stops, t).pos; worst = Math.max(worst, Math.hypot(q[0] - prev[0], q[1] - prev[1], q[2] - prev[2])); prev = q; }
  // the only allowed jump is the wrap from the last stop back to the first; with 2 stops the glide covers it
  assert.ok(worst < 40, `largest step per 50 ms was ${worst.toFixed(1)} m`);
  assert.equal(tourPose(stops, HOLD + 0.1).i, 1);
  assert.equal(tourPose(stops, HOLD - BLEND / 4).name, TOUR[1][1]);
  assert.equal(tourPose([], 3), null);
});

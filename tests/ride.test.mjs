// node --test tests/   ride.js: the bicycle's pure maths
import test from 'node:test';
import assert from 'node:assert/strict';
import { BIKE, approach, turnRate, turnToward, crankAdvance, pedalAt, legIK, legPose } from '../src/ride.js';

const near = (a, b, e = 1e-6) => Math.abs(a - b) < e;

test('speed approaches its target at the right rate and never overshoots', () => {
  assert.equal(approach(0, 7, 3.5, 7, 1), 3.5);
  assert.equal(approach(6, 7, 3.5, 7, 1), 7);
  assert.equal(approach(7, 0, 3.5, 7, 0.5), 3.5);
  assert.equal(approach(1, 0, 3.5, 7, 1), 0);
});

test('steering turns the short way, is capped per frame, and slows with speed', () => {
  assert.ok(near(turnToward(0, 0.1, 10, 1), 0.1), 'reaches a near target');
  assert.ok(near(turnToward(0, 1, 2, 0.1), 0.2), 'capped by rate * dt');
  assert.ok(turnToward(3, -3, 1, 0.1) > 3, 'crosses +-pi the short way');
  assert.ok(turnRate(BIKE.sprint) < turnRate(1) && turnRate(BIKE.sprint) > 0.3 * turnRate(0));
});

test('one crank turn covers gear wheel turns of road', () => {
  const lap = 2 * Math.PI * BIKE.wheelR * BIKE.gear;
  assert.ok(near(crankAdvance(lap), 2 * Math.PI));
  const rpm = BIKE.cruise / lap * 60;
  assert.ok(rpm > 50 && rpm < 90, `cruising cadence ${rpm.toFixed(0)} rpm`);
});

test('pedals sit on the crank circle, opposite each other', () => {
  for (const a of [0, 1, 2.5, 4]) {
    const r = pedalAt(a, 1), l = pedalAt(a, -1);
    assert.ok(near(Math.hypot(r[0] - BIKE.bb[0], r[1] - BIKE.bb[1]), BIKE.crank));
    assert.ok(near(r[0] + l[0], 2 * BIKE.bb[0]) && near(r[1] + l[1], 2 * BIKE.bb[1]), 'mirror through the bracket');
  }
  assert.ok(pedalAt(0, 1)[1] > BIKE.bb[1], 'right pedal starts at the top');
  assert.ok(pedalAt(0.5, 1)[0] < pedalAt(0, 1)[0], 'turning forward moves the top pedal forward (-z)');
});

test('leg IK reaches the pedal through the whole stroke, knee bent forward', () => {
  // forward kinematics in the student's convention: thigh rotation.x = hip, shin rotation.x = -knee
  const fk = (hip, p) => {
    const kz = hip[0] - Math.sin(p.hip) * BIKE.thigh, ky = hip[1] - Math.cos(p.hip) * BIKE.thigh;
    const s = p.hip - p.knee;
    return [kz - Math.sin(s) * BIKE.shin, ky - Math.cos(s) * BIKE.shin, kz];
  };
  for (let k = 0; k < 24; k++) {
    const a = (k / 24) * 2 * Math.PI;
    for (const side of [1, -1]) {
      const p = legPose(a, side), [z, y] = pedalAt(a, side), [az, ay, kz] = fk(BIKE.hip, p);
      assert.ok(near(az, z, 1e-6) && near(ay, y + BIKE.ankle, 1e-6), `ankle on the pedal at ${a.toFixed(2)}`);
      assert.ok(p.knee > 0.1 && p.knee < 2.4, 'knee always bent, never hyperextended');
      assert.ok(kz < BIKE.hip[0], 'knee ahead of the hip');
    }
  }
  const far = legIK([0, 1], [0, -5]);
  assert.ok(Number.isFinite(far.hip) && near(far.knee, 0, 0.05), 'out of reach: straight leg, no NaN');
});

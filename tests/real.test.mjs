import test from 'node:test';
import assert from 'node:assert/strict';
import { placeList, groundVelocity, stepFoot, DETAIL, autoDetail, pickKey } from '../src/real/walk.js';

test('placeList: main blocks first, deduplicated, bad entries dropped', () => {
  const l = placeList([{ name: 'Zebra Cafe', x: 1, z: 2 }, { name: 'Main Gate Fountain', x: 0, z: 0 }, { name: 'Silver Jubilee Tower', x: 5, z: 5 },
    { name: 'silver jubilee tower', x: 9, z: 9 }, { name: '', x: 1, z: 1 }, { name: 'Nowhere', x: NaN, z: 1 }]);
  assert.deepEqual(l.map(p => p.name), ['Main Gate Fountain', 'Silver Jubilee Tower', 'Zebra Cafe']);
});

test('groundVelocity: yaw 0 walks north (-z), right is +x, speed capped', () => {
  assert.deepEqual(groundVelocity(1, 0, 0, 2).map(v => +v.toFixed(6)), [0, -2]);
  assert.deepEqual(groundVelocity(0, 1, 0, 2).map(v => +v.toFixed(6)), [2, 0]);
  const [x, z] = groundVelocity(1, 1, 0, 3); assert.ok(Math.abs(Math.hypot(x, z) - 3) < 1e-9);
  assert.deepEqual(groundVelocity(0, 0, 1, 3), [0, 0]);
});

test('stepFoot: kerbs climbed, walls stop, falls land, unloaded ground holds', () => {
  assert.equal(stepFoot({ foot: 0, vy: 0, ground: 0.4, dt: 0.016 }).foot, 0.4);
  assert.equal(stepFoot({ foot: 0, vy: 0, ground: 2, dt: 0.016 }).ok, false);
  const f = stepFoot({ foot: 5, vy: 0, ground: 0, dt: 0.1 }); assert.ok(f.foot < 5 && f.foot > 0 && f.vy < 0);
  assert.deepEqual(stepFoot({ foot: 0.01, vy: -3, ground: 0, dt: 0.1 }), { foot: 0, vy: 0, ok: true, onGround: true });
  assert.equal(stepFoot({ foot: 3, vy: 0, ground: null, dt: 0.1 }).ok, false);
});

test('detail and key helpers', () => {
  assert.ok(DETAIL.low > DETAIL.medium && DETAIL.medium > DETAIL.high && DETAIL.high > DETAIL.ultra);
  assert.equal(autoDetail(true, 3), 'low'); assert.equal(autoDetail(false, 1), 'high');
  assert.equal(pickKey({ query: '', stored: null, built: undefined }), '');
  assert.equal(pickKey({ query: 'not a key!' }), '');
  assert.equal(pickKey({ stored: ' AIzaSyA1234567890abcdefghijklmnopqrs ' }), 'AIzaSyA1234567890abcdefghijklmnopqrs');
});

// node --test tests/   (pure modules only: no browser, no three.js)
import test from 'node:test';
import assert from 'node:assert/strict';
import { sample, sunVector, lightVector, parseTime, PRESETS as TIMES } from '../src/tod.js';
import { buildPlaces, slug } from '../src/places.js';
import { bootPreset, pixelRatio, autoScale, lodTier, shadowFrame, gpuClass, shadowStrikes, PRESETS } from '../src/quality.js';
import { stick, STICK_R } from '../src/touch.js';

test('time of day: sun high at noon, low at golden hour, set by dusk; night is night', () => {
  const up = h => sunVector(h)[1];
  assert.ok(up(12) > 0.9, 'noon sun nearly overhead at 13 N');
  assert.ok(up(17.3) > 0.05 && up(17.3) < 0.35, 'golden hour sun low but up');
  assert.ok(up(TIMES.dusk) < 0, 'sun below the horizon at dusk');
  assert.ok(sunVector(17.3)[0] < 0, 'afternoon sun is in the west (-x)');
  assert.equal(sample(TIMES.night).night, 1);
  assert.equal(sample(12).night, 0);
  assert.ok(lightVector(TIMES.night)[1] > 0.5, 'night light comes from a high moon, not below the ground');
  assert.deepEqual(sample(24.5).skyTop, sample(0.5).skyTop, 'wraps at midnight');
  const mid = sample(10).sunTint, a = sample(8).sunTint, b = sample(12).sunTint;
  mid.forEach((v, i) => assert.ok(v >= Math.min(a[i], b[i]) - 1e-9 && v <= Math.max(a[i], b[i]) + 1e-9, 'interpolates between keys'));
  assert.equal(parseTime('golden'), TIMES.golden);
  assert.equal(parseTime('7.5'), 7.5);
  assert.equal(parseTime('25'), null);
});

const square = (cx, cz, r) => [cx - r, cz - r, cx + r, cz - r, cx + r, cz + r, cx - r, cz + r];
const DATA = {
  buildings: [{ id: 'w1', name: 'Silver Jubilee Tower', rings: [square(0, 0, 20)] }, { id: 'w2', name: 'K Block', rings: [square(100, 0, 10)] }],
  areas: [{ k: 'pitch', name: 'SJT Ground', rings: [square(0, 0, 60)] }, { k: 'campus', name: 'VIT', rings: [square(0, 0, 500)] }],
  places: [
    { id: 'w1', kind: 'building=university', name: 'Silver Jubilee Tower', x: 0, z: 0 },
    { id: 'w2', kind: 'building=dormitory', name: 'K Block', x: 100, z: 0 },
    { id: 'w3', kind: 'landuse=recreation_ground', name: 'SJT Ground', x: 0, z: 0 },
    { id: 'n4', kind: 'amenity=atm', name: 'Indian Bank', x: 200, z: 200 },
    { id: 'n5', kind: 'barrier=gate', ref: '6', x: -200, z: 0 },
    { id: 'n6', kind: 'building=school', name: 'Outside School', x: 900, z: 0 },
  ],
};
const NAMES = { w1: { name: 'SJT · Silver Jubilee Tower', tier: 1 }, w2: { name: 'MH K · Dr. Sarvepalli Radhakrishnan', tier: 2 }, n6: { hide: true } };

test('places: official names, smallest polygon wins, points by radius, hidden ones dropped', () => {
  const P = buildPlaces(DATA, NAMES);
  assert.equal(P.at(1, 1).name, 'SJT · Silver Jubilee Tower');   // inside the tower, which is inside the ground
  assert.equal(P.at(40, 40).name, 'SJT Ground');                 // area matched to its place by name
  assert.equal(P.at(205, 203).name, 'Indian Bank');              // point within radius
  assert.equal(P.at(230, 230), null);
  assert.equal(P.at(-200, 0).name, 'Gate 6');                    // ref-only gate
  assert.ok(!P.list.some(p => p.name === 'Outside School'));
});

test('places: search by short name, official name or OSM name; tier 1 first', () => {
  const P = buildPlaces(DATA, NAMES);
  assert.equal(P.search('sjt')[0].name, 'SJT · Silver Jubilee Tower');
  assert.equal(P.search('silver jub')[0].id, 'w1');
  assert.equal(P.search('radhakrishnan')[0].id, 'w2');
  assert.equal(P.search('k block')[0].id, 'w2');                 // OSM name still finds it
  assert.equal(P.search('zzz').length, 0);
  assert.equal(P.bySlug('sjt-silver-jubilee-tower').id, 'w1');
  assert.equal(P.bySlug('sjt').id, 'w1');                       // a slug prefix is enough for ?at=
  assert.equal(slug('MH K · Dr. Sarvepalli'), 'mh-k-dr-sarvepalli');
});

test('places: namesakes nearby merge into one entry; far apart ones get a compass hint', () => {
  const D = { buildings: [{ id: 'w1', rings: [square(0, 0, 30)] }, { id: 'w2', rings: [square(50, 0, 10)] }, { id: 'w3', rings: [square(0, 600, 10)] }],
    areas: [], places: [
      { id: 'w1', kind: 'amenity=food_court', name: 'Food Court', x: 0, z: 0 },
      { id: 'w2', kind: 'amenity=food_court', name: 'Food Court', x: 50, z: 0 },
      { id: 'w3', kind: 'amenity=food_court', name: 'Food Court', x: 0, z: 600 }] };
  const P = buildPlaces(D, {});
  assert.deepEqual(P.search('food').map(p => p.name).sort(), ['Food Court · north', 'Food Court · south']);
  assert.equal(P.at(50, 0).name, 'Food Court · north');          // the merged part still names where you are
  assert.equal(P.labels.length, 2);
});

test('quality: boot preset, pixel caps, Auto steering', () => {
  assert.equal(bootPreset('auto', true), 'low');
  assert.equal(bootPreset('auto', false), 'high');
  assert.equal(bootPreset('high', true), 'high');
  assert.equal(bootPreset('ultra', true), 'ultra');                               // Settings can always pick any preset
  assert.equal(bootPreset('auto', false, 'desktop'), 'ultra');
  assert.equal(bootPreset('auto', true, 'mobile'), 'high');
  assert.equal(bootPreset('nonsense', false), 'high');
  assert.equal(gpuClass('ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'desktop');
  assert.equal(gpuClass('ANGLE (AMD, AMD Radeon RX 6700 XT Direct3D11 vs_5_0 ps_5_0, D3D11)'), 'desktop');
  assert.equal(gpuClass('ANGLE (AMD, AMD Radeon(TM) Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)'), '');  // integrated
  assert.equal(gpuClass('ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)'), '');
  assert.equal(gpuClass('Apple M2'), 'desktop');
  assert.equal(gpuClass('Adreno (TM) 740'), 'mobile');
  assert.equal(gpuClass('Mali-G57 MC2'), '');
  assert.equal(gpuClass(''), '');
  assert.ok(Math.abs(pixelRatio(400, 800, 3, 'low') - 1.25) < 1e-9);            // dpr cap
  assert.ok(pixelRatio(2560, 1440, 2, 'high') ** 2 * 2560 * 1440 <= 3.7e6 + 1); // pixel cap
  assert.equal(autoScale(1, 40, 1000 / 30), 0.9);
  assert.equal(autoScale(0.5, 80, 1000 / 30), 0.5);
  assert.equal(autoScale(0.9, 10, 1000 / 30), 0.95);
  assert.equal(autoScale(0.8, 30, 1000 / 30), 0.8);
  assert.deepEqual([0, 119, 120, 449, 450, 2000].map(d => lodTier(d)), [0, 0, 1, 1, 2, 2]);
});

test('touch stick: dead zone, pace, run past the rim', () => {
  assert.deepEqual(stick(2, 2), { x: 0, y: 0, run: false });
  const half = stick(0, -STICK_R / 2);
  assert.ok(Math.abs(half.y - 0.5) < 1e-9 && half.x === 0 && !half.run, 'thumb up = forward at half pace');
  const full = stick(STICK_R * 2, 0);
  assert.ok(full.x === 1 && full.run, 'far right = full pace, running');
});

import { archetype } from '../src/style.js';
test('style: archetype rules', () => {
  assert.equal(archetype({ kind: 'dormitory', name: 'K Block', area: 2000 }), 'hostel');
  assert.equal(archetype({ name: 'Food Court', area: 400 }), 'mess');
  assert.equal(archetype({ kind: 'kiosk', name: 'Quick Bites', area: 30 }), 'mess');    // food beats kiosk
  assert.equal(archetype({ kind: 'industrial', name: 'R Block WTP HNS & Fire Pump Room', area: 300 }), 'utility');
  assert.equal(archetype({ kind: 'sports_centre', name: "Men's Hostel Indoor Stadium", area: 3000 }), 'sports');
  assert.equal(archetype({ name: 'Health Centre', area: 600 }), 'admin');
  assert.equal(archetype({ name: 'Silver Jubilee Tower', area: 9000 }), 'academic');
  assert.equal(archetype({ area: 60 }), 'utility');
  assert.equal(archetype({ area: 900 }), 'academic');
});

test('gait: real-data curves, cyclic, stride-matched cadence', async () => {
  const { legAngles, armAngles, cadence, strideLength, runWeight, pelvisBob } = await import('../src/gait.js');
  const deg = r => r * 180 / Math.PI;
  // walk (w = 0): knee loads to ~20 deg, near straight mid-stance, peaks ~60 deg in swing after toe-off at ~60 %
  assert.ok(Math.abs(deg(legAngles(0.15, 0).knee) - 20) < 3);
  assert.ok(deg(legAngles(0.40, 0).knee) < 10);
  assert.ok(deg(legAngles(0.73, 0).knee) > 55 && deg(legAngles(0.73, 0).knee) < 70);
  // run (w = 1): swing knee past 90 deg; hip extended near toe-off
  assert.ok(deg(legAngles(0.72, 1).knee) > 95);
  assert.ok(deg(legAngles(0.38, 1).hip) < -5);
  // cyclic: no jump at the wrap
  for (const w of [0, 0.5, 1]) for (const k of ['hip', 'knee', 'ankle']) assert.ok(Math.abs(legAngles(0.9999, w)[k] - legAngles(0, w)[k]) < 0.01);
  // cadence table: 180 steps/min at 4.8 m/s; stride grows with speed
  assert.ok(Math.abs(cadence(4.8) * 120 - 180) < 1e-9);
  assert.ok(strideLength(9) > strideLength(4.2) && strideLength(4.2) > strideLength(1.5));
  assert.equal(runWeight(1.5), 0); assert.equal(runWeight(5), 1);
  // arms swing against the same-side hip; elbows bend more when running
  assert.ok(armAngles(0, 0).shoulder < 0 && armAngles(0.5, 0).shoulder > 0);
  assert.ok(armAngles(0.3, 1).elbow > armAngles(0.3, 0).elbow);
  assert.ok(Math.abs(pelvisBob(0, 0)) < 0.06 && Math.abs(pelvisBob(0.5, 1)) < 0.06);
});

test('shadow frame: snapped to texels, stable under sub-texel moves, orthonormal', () => {
  const sun = [0.4, 0.8, -0.45], a = shadowFrame(sun, [10, 2, 30], 180, 2048), b = shadowFrame(sun, [10.03, 2, 30.02], 180, 2048);
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2];
  assert.ok(Math.abs(dot(a.right, a.up)) < 1e-9 && Math.abs(dot(a.right, a.forward)) < 1e-9 && Math.abs(dot(a.up, a.forward)) < 1e-9);
  // across the light (right/up) the centre only moves in whole texels; a 3 cm step is under one 8.8 cm texel
  for (const axis of ['right', 'up']) {
    const d = dot(b.center, a[axis]) - dot(a.center, a[axis]);
    assert.ok(Math.abs(d / a.texel - Math.round(d / a.texel)) < 1e-6);
  }
  assert.deepEqual(shadowFrame([0, 1, 0], [0, 0, 0], 100, 1000).forward, [-0, -1, -0]); // overhead sun still has a basis
});

test('weak phones drop shadows only at the scale floor, after repeated slow windows', () => {
  assert.equal(shadowStrikes(0, 0.8, 60, 33), 0);          // still room to lower the resolution
  assert.equal(shadowStrikes(0, 0.5, 60, 33), 1);
  assert.equal(shadowStrikes(1, 0.5, 60, 33), 2);
  assert.equal(shadowStrikes(1, 0.5, 30, 33), 0);          // a good window resets
  assert.ok(PRESETS.low.shadowMap > 0 && PRESETS.low.shadowSize <= 100);
});

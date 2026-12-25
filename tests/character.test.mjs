// node --test tests/   student.js: the look, and the solved animation clips (feet planted, knees, bike reach)
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOOK, PRESETS, STYLES, SWATCH, sanitizeLook, randomLook, loadLook, saveLook, LOOK_KEY, BONES, REST,
  restWorld, LOCO, locoWeights, clipData, ankleOf, FOOT, RIDE, shoulderOnBike, leanAngle } from '../src/student.js';
import { BIKE, pedalAt } from '../src/ride.js';

const memory = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), m }; };
const clip = name => clipData().find(c => c.name === name);

test('a look is small, complete and JSON-serialisable; bad input falls back to defaults', () => {
  const l = sanitizeLook({ skin: '#ABCDEF', hairStyle: 'mohawk', topStyle: 'kurti', lanyard: 'yes', extra: 1 });
  assert.equal(l.skin, '#abcdef'); assert.equal(l.hairStyle, DEFAULT_LOOK.hairStyle); assert.equal(l.topStyle, 'kurti');
  assert.equal(l.lanyard, DEFAULT_LOOK.lanyard); assert.equal('extra' in l, false);
  assert.deepEqual(Object.keys(l).sort(), Object.keys(DEFAULT_LOOK).sort());
  assert.deepEqual(sanitizeLook(null), { ...DEFAULT_LOOK });
  assert.ok(JSON.stringify(l).length < 400);
  for (const p of PRESETS) assert.deepEqual(sanitizeLook(p.look), p.look, p.name);
  for (const k of Object.keys(SWATCH)) for (const c of SWATCH[k]) assert.match(c, /^#[0-9a-f]{6}$/);
});

test('randomLook is deterministic per seed, always valid, and varied', () => {
  assert.deepEqual(randomLook(42), randomLook(42));
  const seen = new Set();
  for (let s = 0; s < 200; s++) {
    const l = randomLook(s); assert.deepEqual(sanitizeLook(l), l); seen.add(l.topStyle + l.hairStyle);
    if (['ponytail', 'braid', 'bun', 'long'].includes(l.hairStyle)) assert.equal(l.beard, 'none');
  }
  assert.ok(seen.size > 15, `only ${seen.size} combinations`);
  for (const k of Object.keys(STYLES)) assert.ok(STYLES[k].length >= 2);
});

test('the look persists through storage and survives garbage', () => {
  const st = memory(), look = { ...randomLook(7), topStyle: 'hoodie' };
  assert.deepEqual(loadLook(st), { ...DEFAULT_LOOK });
  assert.equal(saveLook(look, st), true);
  assert.deepEqual(loadLook(st), sanitizeLook(look));
  st.setItem(LOOK_KEY, '{not json'); assert.deepEqual(loadLook(st), { ...DEFAULT_LOOK });
  assert.equal(saveLook(look, { setItem() { throw new Error('quota'); } }), false);
});

test('the skeleton: 17 bones, parents first, a 1.74 m student', () => {
  assert.equal(BONES.length, 17);
  BONES.forEach((b, i) => { const p = REST[b][0]; if (p) assert.ok(BONES.indexOf(p) < i, b); });
  assert.ok(Math.abs(restWorld('footL')[1] - FOOT.ankle) < 1e-9);
  assert.ok(Math.abs(restWorld('uArmR')[1] - 1.42) < 1e-9);
});

test('blend space: weights sum to 1, stride grows with speed, idle only when (nearly) still', () => {
  let last = 0;
  for (let v = 0; v <= 9; v += 0.1) {
    const { w, stride, idle } = locoWeights(v);
    assert.ok(Math.abs(w.reduce((a, b) => a + b, 0) - 1) < 1e-9, `v ${v}`);
    assert.ok(stride >= last - 1e-9); last = stride;
    if (v > 0.7) assert.equal(idle, 0);
  }
  assert.equal(locoWeights(0).idle, 1);
  assert.ok(LOCO[1].stride > 1.4 && LOCO[1].stride < 2 && LOCO[3].stride > 3.5 && LOCO[3].stride < 5, LOCO.map(c => c.stride.toFixed(2)).join(' '));
});

// heel and ball of one foot in model space: (forward, up)
function contacts(pose, side) {
  const s = side < 0 ? 'L' : 'R', [z, y] = ankleOf(pose, side);
  const phi = pose.r['thigh' + s][0] + pose.r['shin' + s][0] + pose.r['foot' + s][0], f = -z;
  const rot = (a, b) => [a * Math.cos(phi) - b * Math.sin(phi), a * Math.sin(phi) + b * Math.cos(phi)];
  const h = rot(-FOOT.heel, -FOOT.ankle), b = rot(FOOT.ball, -FOOT.ankle);
  return { heel: [f + h[0], y + h[1]], ball: [f + b[0], y + b[1]] };
}

test('gait clips: a foot on the ground does not slide, never sinks, and knees never bend backwards', () => {
  for (const c of LOCO) {
    const g = clip(c.name), bob = g.poses.map(p => p.pos[1]);
    console.log(`  ${c.name}: ${c.v} m/s, stride ${c.stride.toFixed(2)} m, hips ${Math.min(...bob).toFixed(3)}-${Math.max(...bob).toFixed(3)}, knee max ${(Math.max(...g.poses.map(p => -p.r.shinL[0])) * 57.3).toFixed(0)} deg`);
    for (const side of [-1, 1]) {
      let flat = 0, prev = null;
      g.poses.forEach((p, i) => {
        const k = contacts(p, side), world = x => x + c.stride * g.times[i];
        assert.ok(k.heel[1] > -0.012 && k.ball[1] > -0.012, `${c.name} ${side} sinks at ${i}: ${k.heel[1].toFixed(3)} ${k.ball[1].toFixed(3)}`);
        assert.ok(p.r[side < 0 ? 'shinL' : 'shinR'][0] <= 1e-9, `${c.name} knee backwards at ${i}`);
        const onGround = k.heel[1] < 0.006 && k.ball[1] < 0.006;
        if (onGround) {
          flat++;
          const at = world(k.heel[0]);
          if (prev !== null && prev.i === i - 1) assert.ok(Math.abs(at - prev.at) < 0.006, `${c.name} slides ${((at - prev.at) * 100).toFixed(1)} cm at ${i}`);
          prev = { at, i };
        }
      });
      assert.ok(flat >= 3, `${c.name}: the foot is flat on the ground in only ${flat} samples`);
    }
    assert.ok(Math.max(...bob) - Math.min(...bob) < 0.12, `${c.name} bobs too much`);
    assert.ok(Math.max(...bob) - Math.min(...bob) > 0.01, `${c.name} does not bob`);
  }
});

test('ride clip: feet stay on the pedals and hands reach the grips', () => {
  const g = clip('ride'), sh = shoulderOnBike();
  g.poses.forEach((p, i) => {
    const a = g.times[i] * 2 * Math.PI;
    for (const side of [-1, 1]) {
      const [z, y] = ankleOf(p, side), [pz, py] = pedalAt(a, side);
      assert.ok(Math.hypot(z - pz, y - (py + BIKE.ankle)) < 0.01, `pedal ${side} at ${i}`);
    }
    const up = p.r.uArmL[0] + RIDE.lean + RIDE.chest, fo = up + p.r.fArmL[0];
    const wz = sh[0] - 0.3 * Math.sin(up) - 0.26 * Math.sin(fo), wy = sh[1] - 0.3 * Math.cos(up) - 0.26 * Math.cos(fo);
    assert.ok(Math.hypot(wz - RIDE.grip[0], wy - RIDE.grip[1]) < 0.02, `grip ${wz.toFixed(3)} ${wy.toFixed(3)}`);
  });
});

test('idle and landing keep the feet where they are; the air clip is finite', () => {
  for (const name of ['idle', 'land']) {
    const g = clip(name), z0 = ankleOf(g.poses[0], -1)[0];
    for (const p of g.poses) {
      assert.ok(Math.abs(ankleOf(p, -1)[0] - z0) < 0.04, name);
      assert.ok(Math.abs(ankleOf(p, -1)[1] - FOOT.ankle) < 0.01, `${name} ankle height ${ankleOf(p, -1)[1].toFixed(3)}`);
    }
  }
  for (const p of clip('air').poses) for (const v of [...p.pos, ...Object.values(p.r).flat()]) assert.ok(Number.isFinite(v));
  assert.equal(clipData().length, 8);
  assert.ok(clipData().every(c => c.times.length === c.poses.length && c.times.at(-1) <= c.duration + 1e-9));
});

test('lean into turns: left turn leans left, bounded', () => {
  assert.ok(leanAngle(7, 1) > 0.5 * 0.6 && leanAngle(7, 1) <= 0.45);
  assert.ok(leanAngle(2, -0.5) < 0);
  assert.equal(leanAngle(0, 3), 0);
});

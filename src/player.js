// player.js: a simple character and a third-person camera.
//
// - WASD / arrows to walk (relative to where the camera looks), Shift to sprint, Space to jump. Click the canvas for
//   pointer lock, then the mouse turns the camera. Touch (touch.js) writes the same intents into `intent`: a stick
//   vector { x, y } with its own pace, run, look deltas in px, and jump.
// - Collision is 2D against building footprints (cheap, exact enough), plus terrain height from heightAt(), so the
//   player walks on the same surface the GPU draws.
// - The step phase advances by distance walked, not by time, so the feet never slide whatever the speed.
// - The camera sits over the shoulder at ~4.5 m and pulls in when a building or the ground is in the way (a short
//   march along the view ray against the same footprints), snapping in fast and easing back out.
// The character is student.js (a stand-in until the Tripo character); its gait comes from gait.js.
// - B (or the touch bike button) gets on or off the bicycle (bike.js). Riding keeps a speed that builds and fades,
//   steers toward the stick or keys at a rate that slows with speed, pedals by distance (ride.js leg IK), and the
//   camera sits a little further back and swings round behind the bike when you are not turning it yourself.
import * as THREE from 'three';
import { inside, closest } from './geom.js';
import { buildStudent } from './student.js';
import { legAngles, armAngles, strideLength, runWeight, pelvisBob } from './gait.js';
import { buildBike } from './bike.js';
import { BIKE, approach, turnRate, turnToward, crankAdvance, legPose } from './ride.js';

const R = 0.35, WALK = 4.2, SPRINT = 9, DIST = 4.5, EYE = 1.55, BIKE_DIST = 5.1;

export function createPlayer({ camera, dom, heightAt, buildings, intent = { x: 0, y: 0, run: false, lookX: 0, lookY: 0, jump: false, bike: false }, onRide = () => {}, interiors = null }) {
  const pos = new THREE.Vector3(0, heightAt(0, 0), 0);
  const st = { yaw: 0, camYaw: 0, camPitch: -0.18, vy: 0, ground: true, phase: 0, camDist: DIST, sprint: false,
    bike: false, v: 0, crank: 0, lookAt: 0 };
  const keys = new Set();

  // character: the low-poly student (student.js), posed every frame from real gait data (gait.js)
  const student = buildStudent(1 + Math.floor(Math.random() * 1000));
  const B = student.bones, rig = new THREE.Group();
  rig.add(student.mesh);
  const bike = buildBike();
  rig.add(bike.group);
  function ride(on = !st.bike) {
    if (on === st.bike) return;
    st.bike = on; st.v = 0; bike.group.visible = on;
    if (!on) { B.hips.position.z = 0; for (const s of ['L', 'R']) { B['uArm' + s].rotation.set(0, 0, 0); B['fArm' + s].rotation.set(0, 0, 0); B['foot' + s].rotation.set(0, 0, 0); } }
    onRide(on);
  }
  // on the bike: hips on the saddle, legs on the pedals (IK), torso leaning to the bars, arms forward, head level
  function ridePose(dist) {
    st.crank = (st.crank + crankAdvance(dist)) % (2 * Math.PI);
    B.hips.position.y = BIKE.hip[1] + 0.02; B.hips.position.z = BIKE.hip[0];
    for (const [s, side] of [['L', -1], ['R', 1]]) {
      const leg = legPose(st.crank, side);
      B['thigh' + s].rotation.x = leg.hip; B['shin' + s].rotation.x = -leg.knee; B['foot' + s].rotation.x = -0.15;
      B['uArm' + s].rotation.x = 1.0; B['uArm' + s].rotation.z = side * 0.12; B['fArm' + s].rotation.x = 0.35;
    }
    B.torso.rotation.x = -0.38 - Math.min(0.12, st.v * 0.01); // lean in more at speed
    B.head.rotation.x = 0.42;
    bike.update(dist, st.crank);
  }
  const anim = { speed: 0, move: 0, air: 0 };
  const ease = (cur, to, rate, dt) => cur + (to - cur) * Math.min(1, dt * rate);
  function pose(dt, moved) {
    anim.speed = ease(anim.speed, moved / Math.max(dt, 1e-4), 6, dt);                    // ~1/6 s lag: a change of pace takes a few steps
    anim.move = ease(anim.move, anim.speed > 0.4 ? 1 : 0, 8, dt);
    anim.air = ease(anim.air, st.ground ? 0 : 1, 12, dt);
    const w = runWeight(anim.speed), m = anim.move, a = anim.air;
    st.phase = (st.phase + moved / strideLength(Math.max(anim.speed, 0.5))) % 1;          // by distance, never by time
    for (const [s, off, side] of [['L', 0, -1], ['R', 0.5, 1]]) {
      const ph = (st.phase + off) % 1, leg = legAngles(ph, w), arm = armAngles(ph, w);
      B['thigh' + s].rotation.x = leg.hip * m + a * 0.55;
      B['shin' + s].rotation.x = -(leg.knee * m + (1 - m) * 0.04) - a * 0.9;
      B['foot' + s].rotation.x = leg.ankle * m;
      B['uArm' + s].rotation.x = arm.shoulder * m + a * 0.3;
      B['uArm' + s].rotation.z = side * (0.07 + a * 0.5);                                   // a little out from the body; wide in the air
      B['fArm' + s].rotation.x = arm.elbow * m + (1 - m) * 0.14;
    }
    B.hips.position.y = student.rest.hipsY + pelvisBob(st.phase, w) * m;
    B.torso.rotation.x = -0.14 * w * m;                                                     // lean into a run
    B.head.rotation.x = 0.1 * w * m;                                                        // eyes stay level
  }

  // ---- input
  addEventListener('keydown', e => {
    if (e.target.closest?.('input, textarea, select')) return; // typing in the map search is not walking
    keys.add(e.code); if (e.code === 'Space' && st.ground) { st.vy = st.bike ? 3 : 5; st.ground = false; }
    if (e.code === 'KeyB' && !e.repeat) ride();
  });
  addEventListener('keyup', e => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  dom.addEventListener('click', () => dom.requestPointerLock?.());
  addEventListener('mousemove', e => {
    if (document.pointerLockElement !== dom) return;
    st.camYaw -= e.movementX * 0.0025; st.lookAt = performance.now();
    st.camPitch = Math.min(0.9, Math.max(-1.2, st.camPitch - e.movementY * 0.0025));
  });

  // ---- collision: push the circle out of nearby footprint edges (only below the roof)
  const near = (x, z) => { const s = new Set(); for (const [a, b] of [[R, R], [-R, R], [R, -R], [-R, -R]]) for (const r of buildings.grid.at(x + a, z + b)) s.add(r); return s; };
  const pushOff = (ax, az, bx, bz) => { // out of a thin wall a-b, to the side we are on
    const c = closest(pos.x, pos.z, ax, az, bx, bz), d = Math.sqrt(c[2]);
    if (d >= R || d < 1e-6) return;
    pos.x = c[0] + (pos.x - c[0]) / d * R; pos.z = c[1] + (pos.z - c[1]) / d * R;
  };
  function collide() {
    for (const b of near(pos.x, pos.z)) {
      if (pos.y > b.top - 0.2 || pos.y + 1.8 < b.base - 2) continue;
      const plan = interiors?.planOf(b); // a building we can walk into: its walls, with their doorways, not its footprint
      if (plan) { for (const w of plan.walls) pushOff(w.a[0], w.a[1], w.b[0], w.b[1]); continue; }
      let best = null;
      for (const r of b.rings) for (let i = 0; i < r.length; i++) {
        const c = closest(pos.x, pos.z, ...r[i], ...r[(i + 1) % r.length]);
        if (!best || c[2] < best[2]) best = c;
      }
      if (!best) continue;
      const d = Math.sqrt(best[2]), into = inside(b.rings, pos.x, pos.z);
      if (!into && d >= R) continue;
      const nx = (pos.x - best[0]) / (d || 1), nz = (pos.z - best[1]) / (d || 1), s = into ? -1 : 1; // inside: out past the nearest edge
      pos.x = best[0] + nx * s * R; pos.z = best[1] + nz * s * R;
    }
  }
  const solid = (x, y, z) => y < heightAt(x, z) + 0.25 || [...buildings.grid.at(x, z)].some(b => y < b.top + 0.7 && y > b.base - 3 && !interiors?.planOf(b) && inside(b.rings, x, z));

  const fwd = new THREE.Vector3(), right = new THREE.Vector3(), move = new THREE.Vector3();
  function update(dt) {
    dt = Math.min(dt, 0.05);
    fwd.set(-Math.sin(st.camYaw), 0, -Math.cos(st.camYaw)); right.set(-fwd.z, 0, fwd.x);
    move.set(0, 0, 0);
    if (keys.has('KeyW') || keys.has('ArrowUp')) move.add(fwd);
    if (keys.has('KeyS') || keys.has('ArrowDown')) move.sub(fwd);
    if (keys.has('KeyD') || keys.has('ArrowRight')) move.add(right);
    if (keys.has('KeyA') || keys.has('ArrowLeft')) move.sub(right);
    st.sprint = keys.has('ShiftLeft') || keys.has('ShiftRight');
    let pace = 1;
    if (move.lengthSq() > 0) move.normalize();
    else if (intent.x || intent.y) { // touch stick: deflection is pace
      move.addScaledVector(fwd, intent.y).addScaledVector(right, intent.x);
      pace = Math.min(1, move.length()); move.normalize(); st.sprint = intent.run;
    }
    if (intent.lookX || intent.lookY) { // touch look, in px
      st.camYaw -= intent.lookX * 0.006; st.lookAt = performance.now();
      st.camPitch = Math.min(0.9, Math.max(-1.2, st.camPitch - intent.lookY * 0.006));
      intent.lookX = intent.lookY = 0;
    }
    if (intent.jump) { intent.jump = false; if (st.ground) { st.vy = st.bike ? 3 : 5; st.ground = false; } }
    if (intent.bike) { intent.bike = false; ride(); }
    const x0 = pos.x, z0 = pos.z;
    if (st.bike) { // speed builds and fades; steer toward where the keys or stick point, slower when fast
      const want = move.lengthSq() > 0 ? Math.atan2(-move.x, -move.z) : st.yaw;
      const back = Math.abs(Math.atan2(Math.sin(want - st.yaw), Math.cos(want - st.yaw))) > 2.2; // pulling back: brake, then turn
      const target = move.lengthSq() > 0 && !back ? (st.sprint ? BIKE.sprint : BIKE.cruise) * pace : 0;
      st.v = approach(st.v, target, BIKE.accel * (st.sprint ? 1.3 : 1), BIKE.brake, dt);
      if (move.lengthSq() > 0 && (!back || st.v < 0.6)) st.yaw = turnToward(st.yaw, want, turnRate(st.v), dt);
      pos.x -= Math.sin(st.yaw) * st.v * dt; pos.z -= Math.cos(st.yaw) * st.v * dt;
      if (st.v > 2 && performance.now() - st.lookAt > 1200) st.camYaw = turnToward(st.camYaw, st.yaw, 1.6, dt); // swing in behind
    } else if (move.lengthSq() > 0) {
      move.multiplyScalar((st.sprint ? SPRINT : WALK) * pace * dt);
      pos.add(move);
      const want = Math.atan2(-move.x, -move.z); // turn toward where it walks
      st.yaw += Math.atan2(Math.sin(want - st.yaw), Math.cos(want - st.yaw)) * Math.min(1, dt * 12);
    }
    const bx = pos.x, bz = pos.z;
    collide();
    if (st.bike && Math.hypot(pos.x - bx, pos.z - bz) > 0.01) st.v *= Math.pow(0.05, dt); // scraping a wall bleeds speed
    const g = heightAt(pos.x, pos.z);
    st.vy -= 14 * dt; pos.y += st.vy * dt;
    if (pos.y <= g) { pos.y = g; st.vy = 0; st.ground = true; }
    else if (st.ground && pos.y - g < 0.4 && st.vy <= 0) pos.y = g; // stick to downhill slopes

    const moved = Math.hypot(pos.x - x0, pos.z - z0);
    rig.position.copy(pos);
    rig.rotation.y = st.yaw;
    if (st.bike) ridePose(st.ground ? moved : 0); else pose(dt, st.ground ? moved : 0);

    // camera: orbit the pivot, pull in when blocked
    const pivot = new THREE.Vector3(pos.x, pos.y + EYE, pos.z);
    const dir = new THREE.Vector3(Math.sin(st.camYaw) * Math.cos(st.camPitch), -Math.sin(st.camPitch), Math.cos(st.camYaw) * Math.cos(st.camPitch));
    const want = (st.bike ? BIKE_DIST : DIST) * (st.sprint ? 1.12 : 1);
    let free = want;
    const ceil = interiors?.ceilingAt(pos.x, pos.z) ?? null; // indoors: the camera stays under the ceiling and inside the walls
    for (let t = 0.3; t <= want; t += 0.25) {
      const p = pivot.clone().addScaledVector(dir, t);
      if (solid(p.x, p.y, p.z) || (ceil !== null && p.y > ceil - 0.25) || (interiors && interiors.blocks(pivot.x, pivot.z, p.x, p.z))) { free = Math.max(0.3, t - 0.3); break; }
    }
    st.camDist = free < st.camDist ? free : st.camDist + (free - st.camDist) * Math.min(1, dt * 3);
    camera.position.copy(pivot).addScaledVector(dir, st.camDist);
    rig.visible = st.camDist > 1.2; // pressed against a wall: don't fill the screen with the back of the character
    camera.lookAt(pivot);
    const fast = st.bike ? Math.min(1, st.v / BIKE.sprint) * 7 : st.sprint && moved > 0 ? 4 : 0; // speed widens the view
    const fov = (camera.aspect < 1 ? 75 : 55) + fast;
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 6); camera.updateProjectionMatrix(); }
  }

  return {
    rig, pos, state: st, update, ride,
    go(x, z) { pos.set(x, heightAt(x, z), z); st.vy = 0; st.v = 0; },
    look(yaw, pitch = st.camPitch) { st.camYaw = yaw; st.camPitch = pitch; },
  };
}

// player.js: a simple character and a third-person camera.
//
// - WASD / arrows to walk (relative to where the camera looks), Shift to sprint, Space to jump. Click the canvas for
//   pointer lock, then the mouse turns the camera. Touch (touch.js) writes the same intents into `intent`: a stick
//   vector { x, y } with its own pace, run, look deltas in px, and jump.
// - Collision is 2D against building footprints (cheap, exact enough), plus terrain height from heightAt(), so the
//   player walks on the same surface the GPU draws.
// - Walk is a brisk 2.1 m/s; Shift (or the stick pushed past its rim) runs at 7.5 m/s. The character (character.js)
//   plays keyframed clips through an AnimationMixer; its step phase advances by distance walked, not by time, so the
//   feet never slide whatever the speed, and it leans into turns (on the bike, rider and bike lean together).
// - The camera sits over the shoulder at ~4.5 m and pulls in when a building or the ground is in the way (a short
//   march along the view ray against the same footprints), snapping in fast and easing back out.
// - showcase(dt) poses the student facing the camera for the title's Customize screen; setLook() changes and saves
//   the look (character.js / student.js).
// - Static solids (colliders.js: tree trunks, lamp posts, benches, bins, gate pillars, booths, parked vehicles) push
//   the player out after the footprints, on foot (r 0.3) and on the bike (r 0.45, a bigger body); the move is split
//   into steps of at most 0.15 m so nothing is passed through at run or bike speed. Riding square into something
//   stops the bike dead and rocks it back; a glancing hit bleeds speed. The camera pulls in before a trunk or pillar.
// - B (or the touch bike button) gets on or off the bicycle (bike.js). Riding keeps a speed that builds and fades,
//   steers toward the stick or keys at a rate that slows with speed, pedals by distance (ride.js leg IK), and the
//   camera sits a little further back and swings round behind the bike when you are not turning it yourself.
import * as THREE from 'three';
import { inside, closest } from './geom.js';
import { buildCharacter, loadLook, saveLook, leanAngle } from './character.js';
import { buildBike } from './bike.js';
import { BIKE, approach, turnRate, turnToward, crankAdvance } from './ride.js';
import { sweep } from './physics.js';

const R = 0.35, R_FOOT = 0.3, R_BIKE = 0.45, STEP = 0.15, WALK = 2.1, SPRINT = 7.5, DIST = 4.5, EYE = 1.55, BIKE_DIST = 5.1;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export function createPlayer({ camera, dom, heightAt, buildings, intent = { x: 0, y: 0, run: false, lookX: 0, lookY: 0, jump: false, bike: false }, onRide = () => {}, interiors = null, colliders = null }) {
  const pos = new THREE.Vector3(0, heightAt(0, 0), 0);
  const st = { yaw: 0, camYaw: 0, camPitch: -0.18, vy: 0, ground: true, phase: 0, camDist: DIST, sprint: false,
    bike: false, v: 0, crank: 0, lookAt: 0, turn: 0, lean: 0, spin: 0, vx: 0, vz: 0, bump: 0 };
  const keys = new Set();

  // character: the customisable student (character.js), its look saved in localStorage; the bike beside it
  const character = buildCharacter(loadLook()), rig = new THREE.Group();
  rig.add(character.object);
  const bike = buildBike();
  rig.add(bike.group);
  function ride(on = !st.bike) {
    if (on === st.bike) return;
    st.bike = on; st.v = 0; bike.group.visible = on;
    onRide(on);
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
      if (b.open || pos.y > b.top - 0.2 || pos.y + 1.8 < b.base - 2) continue; // open: a canopy on columns (colliders)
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
  const solids = () => { if (colliders) colliders.push(pos, st.bike ? R_BIKE : R_FOOT, st.bike ? 1.9 : 1.7); };
  // camera: a small probe against the same solids (trunks, pillars, booths; bollards are below the camera anyway)
  const probe = { x: 0, y: 0, z: 0 };
  const camHit = (x, y, z) => { if (!colliders) return false; probe.x = x; probe.y = y - 0.1; probe.z = z; return colliders.push(probe, 0.12, 0.2) > 0; };
  const solid = (x, y, z) => y < heightAt(x, z) + 0.25 || [...buildings.grid.at(x, z)].some(b => !b.open && y < b.top + 0.7 && y > b.base - 3 && !interiors?.planOf(b) && inside(b.rings, x, z));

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
    const x0 = pos.x, z0 = pos.z, yaw0 = st.yaw;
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
    // collide in steps of at most STEP m: footprints and interior walls, then the static solids
    const dx = pos.x - x0, dz = pos.z - z0;
    pos.x = x0; pos.z = z0;
    const [ox, oz] = sweep(pos, dx, dz, st.bike ? R_BIKE : R_FOOT, st.bike ? 1.9 : 1.7, colliders, collide, STEP), o = Math.hypot(ox, oz); // (ox, oz): how far the solids held us back
    if (st.bike && o > 0.01) {
      const into = (Math.sin(st.yaw) * ox + Math.cos(st.yaw) * oz) / o; // 1: square on (forward is -sin, -cos)
      if (into > 0.6 && st.v > 2.5) { // a trunk, post or wall head on: stop dead and rock back a little
        const back = Math.min(0.3, st.v * 0.035);
        pos.x += Math.sin(st.yaw) * back; pos.z += Math.cos(st.yaw) * back; collide(); solids();
        st.v = 0; st.bump = performance.now();
      } else st.v *= Math.pow(0.05, dt * (0.4 + into)); // scraping along it bleeds speed, more the squarer
    }
    st.vx = (pos.x - x0) / dt; st.vz = (pos.z - z0) / dt;
    const g = heightAt(pos.x, pos.z);
    st.vy -= 14 * dt; pos.y += st.vy * dt;
    if (pos.y <= g) { pos.y = g; st.vy = 0; st.ground = true; }
    else if (st.ground && pos.y - g < 0.4 && st.vy <= 0) pos.y = g; // stick to downhill slopes

    const moved = Math.hypot(pos.x - x0, pos.z - z0);
    rig.position.copy(pos);
    rig.rotation.y = st.yaw;
    st.turn += (wrap(st.yaw - yaw0) / dt - st.turn) * Math.min(1, dt * 8);                   // yaw rate, smoothed
    const ground = st.ground ? moved : 0;
    if (st.bike) { st.crank = (st.crank + crankAdvance(ground)) % (2 * Math.PI); bike.update(ground, st.crank); }
    st.lean += ((st.bike ? leanAngle(st.v, st.turn) : 0) - st.lean) * Math.min(1, dt * 5);   // bike and rider lean together
    rig.rotation.z = st.lean;
    character.update(dt, { speed: st.bike ? st.v : moved / dt, dist: ground, onGround: st.ground, riding: st.bike, vy: st.vy,
      crank: st.crank, turn: st.bike ? 0 : Math.max(-0.8, Math.min(0.8, st.turn * 0.5)) }); // on foot: a gentler lean

    // camera: orbit the pivot, pull in when blocked
    const pivot = new THREE.Vector3(pos.x, pos.y + EYE, pos.z);
    const dir = new THREE.Vector3(Math.sin(st.camYaw) * Math.cos(st.camPitch), -Math.sin(st.camPitch), Math.cos(st.camYaw) * Math.cos(st.camPitch));
    const want = (st.bike ? BIKE_DIST : DIST) * (st.sprint ? 1.12 : 1);
    let free = want;
    const ceil = interiors?.ceilingAt(pos.x, pos.z) ?? null; // indoors: the camera stays under the ceiling and inside the walls
    for (let t = 0.3; t <= want; t += 0.25) {
      const p = pivot.clone().addScaledVector(dir, t);
      if (solid(p.x, p.y, p.z) || (ceil !== null && p.y > ceil - 0.25) || (interiors && interiors.blocks(pivot.x, pivot.z, p.x, p.z)) || camHit(p.x, p.y, p.z)) { free = Math.max(0.3, t - 0.3); break; }
    }
    st.camDist = free < st.camDist ? free : st.camDist + (free - st.camDist) * Math.min(1, dt * 3);
    camera.position.copy(pivot).addScaledVector(dir, st.camDist);
    rig.visible = st.camDist > 1.2; // pressed against a wall: don't fill the screen with the back of the character
    camera.lookAt(pivot);
    const fast = st.bike ? Math.min(1, st.v / BIKE.sprint) * 7 : st.sprint && moved > 0 ? 4 : 0; // speed widens the view
    const fov = (camera.aspect < 1 ? 75 : 55) + fast;
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 6); camera.updateProjectionMatrix(); }
  }

  // the title's Customize screen: the student faces a close camera standing in the open (where the view looks), and
  // stands right of the panel on wide screens or above it on tall ones; drag turns them round (spin)
  function showcase(dt) {
    const fx = Math.sin(st.camYaw), fz = Math.cos(st.camYaw), wide = camera.aspect >= 1, d = wide ? 2.8 : 3.6;
    rig.position.copy(pos); rig.rotation.set(0, st.camYaw + st.spin, 0); rig.visible = true;
    character.update(dt, { speed: 0, onGround: true, riding: st.bike, crank: st.crank });
    camera.position.set(pos.x - fx * d, pos.y + (wide ? 1.2 : 1.35), pos.z - fz * d);
    const side = wide ? 0.8 : 0;
    camera.lookAt(pos.x + fz * side, pos.y + (wide ? 0.95 : 0.45), pos.z - fx * side);
    const fov = wide ? 40 : 52;
    if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  }

  return {
    rig, pos, state: st, update, ride, character, showcase,
    getLook: () => character.look,
    setLook(look) { character.setLook(look); saveLook(character.look); },
    spin(dx) { st.spin += dx * 0.012; },
    go(x, z) { pos.set(x, heightAt(x, z), z); st.vy = 0; st.v = 0; },
    look(yaw, pitch = st.camPitch) { st.camYaw = yaw; st.camPitch = pitch; },
  };
}

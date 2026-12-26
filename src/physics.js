// physics.js: small loose bodies the player can play with (footballs, basketballs, traffic cones), and the soft
// rules for people sharing a path. Pure (no three.js): tests/physics.test.mjs runs it under node. balls.js draws it.
//
// A body is a rigid sphere (a cone is a short upright cylinder that slides, and falls over when hit hard): gravity,
// a bounce off the terrain along its real normal (heightAt, so balls roll down slopes), rolling resistance and air
// drag, bounces off every static solid in colliders.js and off building footprints (pushOut, given by the caller),
// sphere-sphere contacts between bodies. Spin is not simulated (balls.js turns the mesh by the distance rolled).
// Sub-steps keep each move under the body's radius, so a hard kick does not pass through a trunk. A body that has
// been still for a moment sleeps and costs nothing until something touches it.
//
// The player is a kinematic capsule (infinite mass): touching a body pushes it out and reflects the relative velocity
// with a restitution that depends on how the player moves: walking dribbles, running kicks (and lifts the ball),
// riding knocks things flying.

export const G = 9.81;
// r: radius (m), e: bounce off the ground, ew: off walls, roll: rolling resistance (m/s^2), drag: quadratic air drag
// (1/m: 0.5 rho Cd A / m), slide: a cone (no bounce, high friction while upright)
export const KINDS = {
  football: { r: 0.11, m: 0.43, e: 0.62, ew: 0.55, roll: 0.9, drag: 0.012 },
  basketball: { r: 0.12, m: 0.62, e: 0.78, ew: 0.6, roll: 0.7, drag: 0.012 },
  cone: { r: 0.16, m: 1.0, e: 0.05, ew: 0.2, roll: 5.0, drag: 0.03, slide: true, h: 0.5 },
};
// how the player touches: restitution against the player's body and the share of the impulse that lifts the ball
export const TOUCH = { walk: { e: 0.15, lift: 0.0 }, run: { e: 0.85, lift: 0.22 }, bike: { e: 0.55, lift: 0.12 } };
const SLEEP_V = 0.06, SLEEP_T = 0.6, MAX_SUB = 10;

export function createWorld({ heightAt, colliders = null, pushOut = null } = {}) {
  const bodies = [];
  const q = { x: 0, y: 0, z: 0 };
  const stats = { bodies: 0, awake: 0, steps: 0, kicks: 0, bounces: 0 };

  function add(kind, x, z, y) {
    const K = KINDS[kind] || KINDS.football;
    const b = { kind, K, r: K.r, x, z, y: y ?? heightAt(x, z) + (K.slide ? 0 : K.r), vx: 0, vy: 0, vz: 0, awake: true, still: 0, ground: false,
      fallen: false, roll: 0, ax: 1, az: 0, yaw: 0, home: [x, z] };
    bodies.push(b); stats.bodies = bodies.length; return b;
  }
  const wake = b => { b.awake = true; b.still = 0; };

  // one sub-step for one body
  function sub(b, dt) {
    const K = b.K;
    b.vy -= G * dt;
    const sp = Math.hypot(b.vx, b.vy, b.vz), dr = 1 / (1 + K.drag * sp * dt); // quadratic drag
    b.vx *= dr; b.vy *= dr; b.vz *= dr;
    const ox = b.x, oz = b.z;
    b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
    // terrain: bounce along the real normal, then roll on it
    const h = heightAt(b.x, b.z), foot = b.fallen ? 0.17 : K.slide ? 0 : b.r;
    b.ground = false;
    if (b.y - foot <= h + 0.002) {
      const e = 0.4, gx = (heightAt(b.x + e, b.z) - heightAt(b.x - e, b.z)) / (2 * e), gz = (heightAt(b.x, b.z + e) - heightAt(b.x, b.z - e)) / (2 * e);
      const L = Math.hypot(gx, 1, gz), nx = -gx / L, ny = 1 / L, nz = -gz / L;
      b.y = h + foot;
      const vn = b.vx * nx + b.vy * ny + b.vz * nz;
      if (vn < 0) {
        const k = -vn > 0.45 && !K.slide ? 1 + K.e : 1; // a real bounce, or settle into resting contact
        if (k > 1) stats.bounces++;
        b.vx -= k * vn * nx; b.vy -= k * vn * ny; b.vz -= k * vn * nz;
      }
      b.ground = true;
      // rolling resistance (or sliding friction for a cone): a constant deceleration of the speed along the ground
      const s = Math.hypot(b.vx, b.vz), f = (K.slide && !b.fallen ? K.roll : b.fallen ? 3 : K.roll) * dt;
      if (s > 0) { const k = Math.max(0, s - f) / s; b.vx *= k; b.vz *= k; }
    }
    // static solids (trunks, posts, benches, gate pillars, parked bikes...) and building footprints
    let mx = 0, mz = 0;
    if (colliders) {
      q.x = b.x; q.y = b.y - b.r; q.z = b.z;
      if (colliders.push(q, b.r, 2 * b.r)) { mx += q.x - b.x; mz += q.z - b.z; b.x = q.x; b.z = q.z; }
    }
    if (pushOut) { const o = pushOut(b.x, b.y, b.z, b.r, ox, oz); if (o) { mx += o[0] - b.x; mz += o[1] - b.z; b.x = o[0]; b.z = o[1]; } }
    const m = Math.hypot(mx, mz);
    if (m > 1e-5) reflect(b, mx / m, mz / m, K.ew);
  }
  function reflect(b, nx, nz, e) {
    const vn = b.vx * nx + b.vz * nz;
    if (vn < 0) { b.vx -= (1 + e) * vn * nx; b.vz -= (1 + e) * vn * nz; if (-vn > 0.5) stats.bounces++; }
  }

  // bodies against each other: equal-ish masses, elastic-ish, positions split by mass
  function pairs() {
    for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
      const a = bodies[i], c = bodies[j];
      if (!a.awake && !c.awake) continue;
      const dx = c.x - a.x, dy = c.y - a.y, dz = c.z - a.z, R = a.r + c.r;
      if (Math.abs(dx) > R || Math.abs(dz) > R) continue;
      const d = Math.hypot(dx, dy, dz);
      if (d >= R || d < 1e-6) continue;
      const nx = dx / d, ny = dy / d, nz = dz / d, wa = c.K.m / (a.K.m + c.K.m), wc = 1 - wa, pen = R - d;
      a.x -= nx * pen * wa; a.y -= ny * pen * wa; a.z -= nz * pen * wa; c.x += nx * pen * wc; c.y += ny * pen * wc; c.z += nz * pen * wc;
      const vn = (c.vx - a.vx) * nx + (c.vy - a.vy) * ny + (c.vz - a.vz) * nz;
      if (vn >= 0) continue;
      const J = -(1 + 0.7) * vn; // relative impulse per unit reduced mass
      a.vx -= J * wa * nx; a.vy -= J * wa * ny; a.vz -= J * wa * nz; c.vx += J * wc * nx; c.vy += J * wc * ny; c.vz += J * wc * nz;
      wake(a); wake(c);
    }
  }

  function step(dt) {
    dt = Math.min(dt, 0.05);
    let awake = 0;
    for (const b of bodies) {
      if (!b.awake) continue;
      awake++;
      const sp = Math.hypot(b.vx, b.vy, b.vz), n = Math.min(MAX_SUB, Math.max(1, Math.ceil(sp * dt / (b.r * 0.8))));
      const x0 = b.x, z0 = b.z;
      for (let k = 0; k < n; k++) sub(b, dt / n);
      stats.steps += n;
      // visual rolling: the distance rolled about the axis across the motion
      const dx = b.x - x0, dz = b.z - z0, d = Math.hypot(dx, dz);
      if (d > 1e-5 && !b.K.slide) { b.ax = dz / d; b.az = -dx / d; b.roll = d / b.r; } else b.roll = 0;
      // sleep once still on the ground for a moment
      if (b.ground && Math.hypot(b.vx, b.vy, b.vz) < SLEEP_V) { if ((b.still += dt) > SLEEP_T) { b.awake = false; b.vx = b.vy = b.vz = 0; b.roll = 0; } }
      else b.still = 0;
    }
    if (awake) pairs();
    stats.awake = awake;
  }

  // the player (kinematic): P = { x, y, z, vx, vz, r, h, mode: 'walk' | 'run' | 'bike' }. Returns the bodies hit.
  const hit = [];
  function touch(P) {
    hit.length = 0;
    const T = TOUCH[P.mode] || TOUCH.walk;
    for (const b of bodies) {
      const dx = b.x - P.x, dz = b.z - P.z, R = P.r + b.r;
      if (Math.abs(dx) > R || Math.abs(dz) > R) continue;
      const top = b.y + (b.K.slide && !b.fallen ? b.K.h : b.r), bot = b.y - (b.K.slide && !b.fallen ? 0 : b.r);
      if (top < P.y || bot > P.y + P.h) continue; // jumped over it, or it flies overhead
      let d = Math.hypot(dx, dz), nx, nz;
      if (d >= R) continue;
      if (d < 1e-6) { const s = Math.hypot(P.vx, P.vz) || 1; nx = P.vx / s || 1; nz = P.vz / s; d = 0; } else { nx = dx / d; nz = dz / d; }
      b.x = P.x + nx * R; b.z = P.z + nz * R; // out of the player's body
      const vn = (b.vx - P.vx) * nx + (b.vz - P.vz) * nz;
      if (vn < 0) {
        const J = -(1 + T.e) * vn;
        b.vx += J * nx; b.vz += J * nz;
        b.vy = Math.max(b.vy, J * T.lift);
        if (b.K.slide && !b.fallen && J > 3.5) { b.fallen = true; b.yaw = Math.atan2(nx, nz); b.y = heightAt(b.x, b.z) + 0.17; } // knocked over
        stats.kicks++;
      }
      wake(b); hit.push(b);
    }
    return hit;
  }

  function wakeNear(x, z, rad) { for (const b of bodies) if (!b.awake && Math.abs(b.x - x) < rad && Math.abs(b.z - z) < rad) wake(b); }
  function reset(b) { b.x = b.home[0]; b.z = b.home[1]; b.fallen = false; b.y = heightAt(b.x, b.z) + (b.K.slide ? 0 : b.r); b.vx = b.vy = b.vz = 0; wake(b); }

  return { bodies, add, step, touch, wake, wakeNear, reset, stats };
}

// Push a circle (x, z, r) out of a footprint (rings: [[x, z], ...] outer first) when it is inside or within r of an
// edge. inside(): the caller's point-in-rings test (geom.js). Returns [x, z] moved, or null when clear.
export function ringPush(rings, x, z, r, inside) {
  let bx = 0, bz = 0, bd = Infinity;
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [cx, cz] = ring[(i + 1) % ring.length], ex = cx - ax, ez = cz - az, L2 = ex * ex + ez * ez || 1e-9;
    const u = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / L2)), px = ax + ex * u, pz = az + ez * u, d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < bd) { bd = d; bx = px; bz = pz; }
  }
  if (bd === Infinity) return null;
  const d = Math.sqrt(bd), into = inside(rings, x, z);
  if (!into && d >= r) return null;
  let nx = (x - bx) / (d || 1), nz = (z - bz) / (d || 1);
  if (into) { nx = -nx; nz = -nz; }
  if (d < 1e-6) return null;
  return [bx + nx * r, bz + nz * r];
}

// People sharing a path: a walker heading (ux, uz) at (px, pz), keeping lateral offset `lat` (+lat is (uz, -ux)) and
// wanting `want`, steps aside when the player (qx, qz) is within `reach` along the path and closer than `gap` across:
// to the side away from the player (or the other side if the path edge `half` leaves no room there).
export function sidestep(want, lat, px, pz, ux, uz, qx, qz, half = 1.5, gap = 0.85, reach = 4) {
  const dx = qx - px, dz = qz - pz, along = dx * ux + dz * uz, across = dx * uz - dz * ux;
  if (Math.abs(along) > reach || Math.abs(across) >= gap) return want;
  const them = lat + across, away = across > 0 ? -1 : 1;
  const a = Math.max(-half, Math.min(half, them + away * gap)), b = Math.max(-half, Math.min(half, them - away * gap));
  return Math.abs(a - them) >= gap * 0.7 || Math.abs(b - them) < Math.abs(a - them) ? a : b;
}

// soft separation of two discs: how far to move the first (the second takes `share` of the overlap the other way)
export function separate(ax, az, ar, bx, bz, br, share = 0.5) {
  const dx = ax - bx, dz = az - bz, d = Math.hypot(dx, dz), pen = ar + br - d;
  if (pen <= 0) return null;
  const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0;
  return [nx * pen * (1 - share), nz * pen * (1 - share), -nx * pen * share, -nz * pen * share];
}

// Move a body (p.x, p.z; p.y its feet) by (dx, dz) in steps of at most `step` m, pushing it out of the solids after
// each: extra() first (the caller's footprints and interior walls), then colliders.js. So a fast body cannot pass
// through anything thinner than one step. Returns how far the solids held it back from where it meant to go.
export function sweep(p, dx, dz, r, h, colliders, extra = null, step = 0.15) {
  const x0 = p.x, z0 = p.z, n = Math.min(16, Math.max(1, Math.ceil(Math.hypot(dx, dz) / step)));
  for (let k = 0; k < n; k++) { p.x += dx / n; p.z += dz / n; if (extra) extra(); if (colliders) colliders.push(p, r, h); }
  return [p.x - x0 - dx, p.z - z0 - dz];
}

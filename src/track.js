// track.js: railway track maths, pure (no three.js) so node tests can load it.
//
// A track is an OSM rail centre line resampled every STEP metres, with a smoothed height (rails do not follow every
// bump of the ground: a 60 m running average, then held at least CLEAR above the ground so the ballast shows), and
// sampled by arc length s. Past either end the line carries on straight, so trains can come in from beyond the
// world's edge and leave into the fog.

export const STEP = 2;      // m between samples
export const CLEAR = 0.25;  // m: rail bed at least this high above the ground
export const GAUGE = 1.676; // m: Indian broad gauge

// flat [x0, z0, x1, z1, ...] -> evenly spaced samples { x, z } every `step` m (the last point kept)
export function resample(flat, step = STEP) {
  const pts = [];
  for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]]);
  const out = [{ x: pts[0][0], z: pts[0][1] }];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i], L = Math.hypot(bx - ax, bz - az);
    let t = step - carry;
    for (; t <= L; t += step) out.push({ x: ax + (bx - ax) * t / L, z: az + (bz - az) * t / L });
    carry = L - (t - step);
  }
  const last = pts[pts.length - 1], q = out[out.length - 1];
  if (Math.hypot(last[0] - q.x, last[1] - q.z) > step * 0.25) out.push({ x: last[0], z: last[1] });
  return out;
}

// heights: ground under each sample, a running average over `win` metres, then never below ground + clear
export function railHeights(samples, heightAt, win = 60, step = STEP, clear = CLEAR) {
  const g = samples.map(p => heightAt(p.x, p.z)), k = Math.max(1, Math.round(win / step / 2)), out = [];
  for (let i = 0; i < g.length; i++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - k); j <= Math.min(g.length - 1, i + k); j++) { s += g[j]; n++; }
    out.push(Math.max(s / n, g[i] + clear));
  }
  return out;
}

// A track: samples with heights, its length, and at(s) -> { x, y, z, dx, dz } (unit tangent) for any s.
export function makeTrack(flat, heightAt, step = STEP) {
  const P = resample(flat, step), H = railHeights(P, heightAt, 60, step);
  P.forEach((p, i) => { p.y = H[i]; });
  const len = (P.length - 1) * step; // samples are even apart except possibly the last, close enough
  const dir = (i, j) => { const dx = P[j].x - P[i].x, dz = P[j].z - P[i].z, L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L]; };
  function at(s) {
    if (s <= 0) { const [dx, dz] = dir(0, 1); return { x: P[0].x + dx * s, y: P[0].y, z: P[0].z + dz * s, dx, dz }; }
    if (s >= len) { const n = P.length - 1, [dx, dz] = dir(n - 1, n), e = s - len; return { x: P[n].x + dx * e, y: P[n].y, z: P[n].z + dz * e, dx, dz }; }
    const f = s / step, i = Math.min(P.length - 2, Math.floor(f)), u = f - i, a = P[i], b = P[i + 1], [dx, dz] = dir(i, i + 1);
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u, dx, dz };
  }
  return { samples: P, len, at };
}

// Where a rail vehicle of length `len` sits with its centre at s: centre, yaw (three.js: the car's -Z points along
// the track toward increasing s when dir > 0), and pitch from its two bogies.
export function carPose(track, s, len, dir = 1) {
  const a = track.at(s - dir * len * 0.36), b = track.at(s + dir * len * 0.36); // bogie centres
  const x = (a.x + b.x) / 2, y = (a.y + b.y) / 2, z = (a.z + b.z) / 2, dx = b.x - a.x, dz = b.z - a.z, L = Math.hypot(dx, dz) || 1;
  return { x, y, z, yaw: Math.atan2(-dx / L, -dz / L), pitch: Math.atan2(b.y - a.y, L) };
}

// The timetable, as a pure function of time so every frame agrees: trains alternate tracks and directions; each
// pass runs from just beyond one end to just beyond the other, then the line is quiet for a while.
export function schedule(t, lens, { trainLen, speed, gap }) {
  let at = 0;
  for (let k = 0; ; k++) {
    const track = k % lens.length, run = (lens[track] + 2 * trainLen + 40) / speed, wait = gap(k);
    if (t < at + wait) return null;
    if (t < at + wait + run) {
      const d = (t - at - wait) * speed - trainLen - 20, dir = k % 2 ? -1 : 1;
      return { k, track, dir, head: dir > 0 ? d : lens[track] - d }; // head: arc length of the front of the train
    }
    at += wait + run;
    if (k > 1e5) return null;
  }
}

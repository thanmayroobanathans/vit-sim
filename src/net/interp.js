// net/interp.js: smooth remote players from ~11 poses a second. Pure: no DOM, no three.js.
//
//   const tr = createTrack({ delay: 120 })
//   tr.push(pose, recvMs)   pose: decodePose() output (ms = the sender's clock); out-of-order and duplicate poses drop
//   tr.sample(nowMs)        -> the pose to draw now, or null before the first one arrives
//
// Playback runs `delay` ms behind the newest pose, in the sender's clock: the offset between the two clocks is the
// smallest (recv - ms) seen, creeping up slowly so a clock drift or a slower route doesn't stall it. Between two
// poses it interpolates (yaw and crank the short way round); past the newest it extrapolates for up to `extrap` ms,
// then holds. A jump of more than `snap` metres (fast travel) is not interpolated across: the player just appears.

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const angLerp = (a, b, t) => a + (Math.atan2(Math.sin(b - a), Math.cos(b - a))) * t;

export function createTrack({ delay = 120, extrap = 220, snap = 25, keep = 24 } = {}) {
  const buf = []; let off = null, lastRecv = 0;
  function push(p, recv) {
    if (!p) return false;
    const last = buf[buf.length - 1];
    if (last && p.ms <= last.ms) return false;
    const o = recv - p.ms;
    off = off === null ? o : o < off ? o : off + Math.min(o - off, (recv - lastRecv) * 0.01 + 0.2); // min, creeping up
    lastRecv = recv;
    p.jump = !!last && Math.hypot(p.x - last.x, p.z - last.z) > snap;
    buf.push(p); if (buf.length > keep) buf.shift();
    return true;
  }
  function mix(a, b, t) {
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t), yaw: angLerp(a.yaw, b.yaw, t), speed: lerp(a.speed, b.speed, t),
      vy: lerp(a.vy, b.vy, t), crank: (angLerp(a.crank, b.crank, t) + TAU) % TAU, turn: lerp(a.turn, b.turn, t),
      onGround: t < 0.5 ? a.onGround : b.onGround, riding: t < 0.5 ? a.riding : b.riding };
  }
  function sample(now) {
    if (!buf.length) return null;
    const rt = now - off - delay, n = buf.length;
    if (n === 1 || rt <= buf[0].ms) return mix(buf[0], buf[0], 0);
    for (let i = n - 1; i > 0; i--) {
      const a = buf[i - 1], b = buf[i];
      if (rt >= a.ms && rt <= b.ms) return b.jump ? mix(b, b, 0) : mix(a, b, (rt - a.ms) / Math.max(1, b.ms - a.ms));
    }
    const a = buf[n - 2], b = buf[n - 1]; // past the newest: carry on the way it was going, briefly
    if (b.jump) return mix(b, b, 0);
    const ahead = Math.min(rt - b.ms, extrap), t = 1 + ahead / Math.max(1, b.ms - a.ms);
    const p = mix(a, b, t); p.y = lerp(a.y, b.y, Math.min(t, 1)); p.onGround = b.onGround; p.riding = b.riding;
    return p;
  }
  return { push, sample, get size() { return buf.length; }, get newest() { return buf[buf.length - 1] || null; } };
}

// colliders.js: one registry of static things the player (and balls, riders) cannot walk through: tree trunks,
// lamp posts, benches, bins, gate pillars, booths, compound walls, parked vehicles... Pure (no three.js), tested in
// tests/colliders.test.mjs. Modules add shapes once at build time; the player asks push() every frame.
//
//   circle: { x, z, r, y0?, y1? }                      trunks, posts, bollards
//   box:    { x, z, hx, hz, yaw?, y0?, y1? }           benches, booths, pillars, parked bikes (half sizes, yaw rad)
//   wall:   { ax, az, bx, bz, t?, y0?, y1? }           a thick segment (compound walls, fences, railings), t = thickness
// y0/y1 (absolute heights, optional) let a shape be stepped over or walked under: it only blocks a body whose
// vertical span [y, y + h] overlaps [y0, y1].
const CELL = 8;
const key = (i, j) => i * 73856093 ^ j * 19349663;

export function createColliders() {
  const cells = new Map(), all = [];
  let stamp = 0;
  function insert(s, minX, minZ, maxX, maxZ) {
    s.k = 0;
    for (let i = Math.floor(minX / CELL); i <= Math.floor(maxX / CELL); i++)
      for (let j = Math.floor(minZ / CELL); j <= Math.floor(maxZ / CELL); j++) {
        const k = key(i, j); let c = cells.get(k); if (!c) cells.set(k, c = []); c.push(s);
      }
    all.push(s); return s;
  }
  function circle({ x, z, r, y0 = -Infinity, y1 = Infinity, tag = '' }) {
    return insert({ t: 0, x, z, r, y0, y1, tag }, x - r, z - r, x + r, z + r);
  }
  function box({ x, z, hx, hz, yaw = 0, y0 = -Infinity, y1 = Infinity, tag = '' }) {
    const c = Math.cos(yaw), s = Math.sin(yaw), ex = Math.abs(c) * hx + Math.abs(s) * hz, ez = Math.abs(s) * hx + Math.abs(c) * hz;
    return insert({ t: 1, x, z, hx, hz, c, s, y0, y1, tag }, x - ex, z - ez, x + ex, z + ez);
  }
  function wall({ ax, az, bx, bz, t = 0.3, y0 = -Infinity, y1 = Infinity, tag = '' }) {
    const h = t / 2;
    return insert({ t: 2, ax, az, bx, bz, h, y0, y1, tag }, Math.min(ax, bx) - h, Math.min(az, bz) - h, Math.max(ax, bx) + h, Math.max(az, bz) + h);
  }

  // shapes near (x, z) within radius, each once
  function near(x, z, rad) {
    stamp++; const out = [];
    for (let i = Math.floor((x - rad) / CELL); i <= Math.floor((x + rad) / CELL); i++)
      for (let j = Math.floor((z - rad) / CELL); j <= Math.floor((z + rad) / CELL); j++) {
        const c = cells.get(key(i, j)); if (!c) continue;
        for (const s of c) if (s.k !== stamp) { s.k = stamp; out.push(s); }
      }
    return out;
  }

  // push a body (circle of radius r at p.x, p.z, spanning p.y .. p.y + h) out of every shape it overlaps.
  // Mutates p.x/p.z; returns the number of contacts (0 = free), and the last contact normal in out.n.
  const res = { n: [0, 0], hits: 0, tag: '' };
  function push(p, r = 0.3, h = 1.7) {
    res.hits = 0;
    for (let pass = 0; pass < 2; pass++) for (const s of near(p.x, p.z, r + 2)) {
      if (p.y + h < s.y0 || p.y > s.y1) continue;
      let dx, dz, d, pen;
      if (s.t === 0) {
        dx = p.x - s.x; dz = p.z - s.z; d = Math.hypot(dx, dz); pen = s.r + r - d;
        if (pen <= 0) continue;
        if (d < 1e-6) { dx = 1; dz = 0; d = 1; }
        p.x += dx / d * pen; p.z += dz / d * pen; res.n = [dx / d, dz / d];
      } else if (s.t === 1) {
        // into the box's frame, closest point on the box, back out
        const lx = (p.x - s.x) * s.c + (p.z - s.z) * s.s, lz = -(p.x - s.x) * s.s + (p.z - s.z) * s.c;
        const qx = Math.max(-s.hx, Math.min(s.hx, lx)), qz = Math.max(-s.hz, Math.min(s.hz, lz));
        let nx = lx - qx, nz = lz - qz; d = Math.hypot(nx, nz);
        if (d >= r) continue;
        if (d < 1e-6) { // centre inside the box: leave through the nearest face
          const fx = s.hx - Math.abs(lx), fz = s.hz - Math.abs(lz);
          if (fx < fz) { nx = Math.sign(lx) || 1; nz = 0; pen = fx + r; } else { nx = 0; nz = Math.sign(lz) || 1; pen = fz + r; }
        } else { nx /= d; nz /= d; pen = r - d; }
        const wx = nx * s.c - nz * s.s, wz = nx * s.s + nz * s.c;
        p.x += wx * pen; p.z += wz * pen; res.n = [wx, wz];
      } else {
        const ex = s.bx - s.ax, ez = s.bz - s.az, L2 = ex * ex + ez * ez || 1e-9;
        const u = Math.max(0, Math.min(1, ((p.x - s.ax) * ex + (p.z - s.az) * ez) / L2));
        dx = p.x - (s.ax + ex * u); dz = p.z - (s.az + ez * u); d = Math.hypot(dx, dz); pen = s.h + r - d;
        if (pen <= 0) continue;
        if (d < 1e-6) { dx = -ez; dz = ex; d = Math.hypot(dx, dz) || 1; }
        p.x += dx / d * pen; p.z += dz / d * pen; res.n = [dx / d, dz / d];
      }
      res.hits++; res.tag = s.tag;
    }
    return res.hits;
  }

  // does the segment a->b (at height y, body height h) cross any shape? (camera, line of sight, ball sweeps)
  function blocked(ax, az, bx, bz, y = -Infinity, h = Infinity, step = 0.25) {
    const L = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(L / step)), q = { x: 0, y, z: 0 };
    for (let i = 1; i <= n; i++) { q.x = ax + (bx - ax) * i / n; q.z = az + (bz - az) * i / n; const ox = q.x, oz = q.z; if (push(q, 0.01, h) && Math.hypot(q.x - ox, q.z - oz) > 1e-4) return true; }
    return false;
  }

  return { circle, box, wall, near, push, blocked, get count() { return all.length; }, stats: { get shapes() { return all.length; }, cells: () => cells.size } };
}

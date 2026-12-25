// interiors.js: walk into any building. When the player comes within NEAR m of a building (50 m2 or more), its
// ground floor is planned (plan.js) and built: floor and ceiling, walls with doorways, the inner faces of the outer
// walls with windows, a dark doorway on the outside at each entrance, ceiling lights, and furniture by building
// type (classrooms, hostel rooms, halls). One merged mesh per building on its own flat-lit material (indoors does
// not take the sun), on layer 1 so it stays out of the sun-shadow pass. At most KEEP interiors live; far ones are
// freed. While an interior is live, its walls (not the footprint) are what the player collides with, and the
// camera stays inside under the ceiling (player.js asks through blocks() and ceilingAt()). main.js hides a landmark's
// outside model while you are in it (insideOf()): landmark models have floor slabs of their own inside.
import * as THREE from 'three';
import { U, FOG } from './look.js';
import { makePlan, KIND } from './plan.js';
import { inside as insideRings, area } from './geom.js';

const NEAR = 35, FAR = 70, SHOW = 12, KEEP = 8, STOREY = 3.4, WALL_T = 0.12; // SHOW: draw the rooms within this
const COL = {
  floor: { class: '#cfc6b4', hostel: '#b8a385', hall: '#c8c0ae' }, wall: '#ece5d8', outerIn: '#e2d9c8', ceiling: '#f3efe6',
  window: '#9fc0d4', frame: '#7c7468', door: '#2a231e', light: [1.7, 1.62, 1.4], board: '#24463a', boardFrame: '#8a6a48',
  desk: '#a77d52', deskLeg: '#4a4a4c', bench: '#8a6646', bed: '#6c5847', mattress: '#e9e4da', pillow: '#f6f3ec',
  cupboard: '#7a5c40', table: '#9b7a58',
};

function interiorMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U }, vertexColors: true,
    vertexShader: /* glsl */`
      varying vec3 vCol, vN, vWorld;
      void main() { vCol = color; vN = normal; vec4 wp = modelMatrix * vec4(position, 1.0); vWorld = wp.xyz; gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */`uniform vec3 uSunDir; // the fog's horizon colour leans toward the sun
      ${FOG}
      varying vec3 vCol, vN, vWorld;
      void main() {
        vec3 n = normalize(vN);
        float k = 0.74 + 0.16 * n.y + 0.08 * abs(n.x) ; // soft indoor light: floors and tops a little brighter
        gl_FragColor = vec4(fog(vCol * k, vWorld), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// a geometry collector: quads and boxes with flat normals and one colour each
class Geo {
  constructor() { this.p = []; this.n = []; this.c = []; }
  quad(a, b, c, d, col) { // counter-clockwise seen from the front
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    for (const v of [a, b, c, a, c, d]) { this.p.push(v.x, v.y, v.z); this.n.push(n.x, n.y, n.z); this.c.push(col.r, col.g, col.b); }
  }
  box(cx, cy, cz, w, h, d, yaw, col) { // w along the yaw direction, d across it
    const c = Math.cos(yaw), s = Math.sin(yaw), P = (x, y, z) => new THREE.Vector3(cx + x * c - z * s, cy + y, cz + x * s + z * c);
    const X = w / 2, Y = h / 2, Z = d / 2;
    const v = [P(-X, -Y, -Z), P(X, -Y, -Z), P(X, Y, -Z), P(-X, Y, -Z), P(-X, -Y, Z), P(X, -Y, Z), P(X, Y, Z), P(-X, Y, Z)];
    this.quad(v[4], v[5], v[6], v[7], col); this.quad(v[1], v[0], v[3], v[2], col); this.quad(v[5], v[1], v[2], v[6], col);
    this.quad(v[0], v[4], v[7], v[3], col); this.quad(v[3], v[7], v[6], v[2], col);
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    return g;
  }
}
const C = hex => (Array.isArray(hex) ? new THREE.Color(...hex) : new THREE.Color(hex));

// Footprints that are open structures, not rooms: no walls, doorways or ceilings for these.
const NO_ROOMS = new Set(['ms648']); // SJT's porte-cochère (src/landmarks/sjt.js porch)

export function createInteriors({ buildings, heightAt, data }) {
  const group = new THREE.Group(), live = new Map(), mat = interiorMaterial(), V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  group.name = 'interiors';
  const stats = { live: 0, built: 0, triangles: 0 };
  // path segments, for which way a hall's door should face
  const segs = [];
  for (const p of data.paths) if (p.k !== 'rail') for (let i = 2; i < p.p.length; i += 2) segs.push([p.p[i - 2], p.p[i - 1], p.p[i], p.p[i + 1]]);
  const nearestPath = (x, z) => {
    let best = null, bd = Infinity;
    for (const [ax, az, bx, bz] of segs) {
      const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
      const px = ax + dx * t, pz = az + dz * t, d = (px - x) ** 2 + (pz - z) ** 2;
      if (d < bd) { bd = d; best = [px, pz]; }
    }
    return best;
  };

  function build(rec) {
    const outer = rec.rings[0];
    let cx = 0, cz = 0; for (const [x, z] of outer) { cx += x; cz += z; } cx /= outer.length; cz /= outer.length;
    const kind = KIND[rec.arch] || 'hall', plan = makePlan(rec.rings, kind, nearestPath(cx, cz));
    if (!plan) return null;
    const G = new Geo(), D = new Geo(), floorY = (x, z) => heightAt(x, z) + 0.03;
    const ceil = rec.base + Math.min(STOREY, Math.max(2.6, rec.h - 0.4));
    // floor and ceiling, one quad per cell
    const fc = C(COL.floor[kind] || COL.floor.hall), cc = C(COL.ceiling);
    for (const q of plan.floor()) {
      const [a, b, c, d] = q, y = floorY((a[0] + c[0]) / 2, (a[1] + c[1]) / 2);
      G.quad(V3(a[0], y, a[1]), V3(d[0], y, d[1]), V3(c[0], y, c[1]), V3(b[0], y, b[1]), fc); // up
      G.quad(V3(a[0], ceil, a[1]), V3(b[0], ceil, b[1]), V3(c[0], ceil, c[1]), V3(d[0], ceil, d[1]), cc); // down
    }
    // walls: inner walls are thin slabs seen from both sides; outer walls only their inner face, set in from the
    // footprint so they never fight the outside facade, with windows every 3 m
    const wc = C(COL.wall), oc = C(COL.outerIn), win = C(COL.window), fr = C(COL.frame);
    const insideAt = (x, z) => plan.inside(x, z);
    for (const w of plan.walls) {
      const [ax, az] = w.a, [bx, bz] = w.b, L = Math.hypot(bx - ax, bz - az); if (L < 0.05) continue;
      const nx = -(bz - az) / L, nz = (bx - ax) / L, y0 = Math.min(heightAt(ax, az), heightAt(bx, bz)) - 0.3;
      if (w.outer) {
        const mx = (ax + bx) / 2, mz = (az + bz) / 2, s = insideAt(mx + nx * 0.5, mz + nz * 0.5) ? 1 : -1, o = 0.1 * s;
        const A = [ax + nx * o, az + nz * o], B = [bx + nx * o, bz + nz * o];
        const quadIn = (p, q, yb, yt, col, off = 0) => { // the face that looks into the building
          const P = [p[0] + nx * off * s, p[1] + nz * off * s], Q = [q[0] + nx * off * s, q[1] + nz * off * s];
          if (s > 0) G.quad(V3(P[0], yb, P[1]), V3(Q[0], yb, Q[1]), V3(Q[0], yt, Q[1]), V3(P[0], yt, P[1]), col);
          else G.quad(V3(Q[0], yb, Q[1]), V3(P[0], yb, P[1]), V3(P[0], yt, P[1]), V3(Q[0], yt, Q[1]), col);
        };
        quadIn(A, B, y0, ceil, oc);
        const fy = rec.base;
        for (let t = 1.2; t + 1.2 < L; t += 3) { // windows: frame, then glass a hair in front
          const p = [A[0] + (B[0] - A[0]) * t / L, A[1] + (B[1] - A[1]) * t / L], q = [A[0] + (B[0] - A[0]) * (t + 1.4) / L, A[1] + (B[1] - A[1]) * (t + 1.4) / L];
          quadIn(p, q, fy + 0.85, fy + 2.45, fr, 0.01);
          const p2 = [p[0] + (q[0] - p[0]) * 0.06, p[1] + (q[1] - p[1]) * 0.06], q2 = [p[0] + (q[0] - p[0]) * 0.94, p[1] + (q[1] - p[1]) * 0.94];
          quadIn(p2, q2, fy + 0.93, fy + 2.37, win, 0.02);
        }
      } else {
        const h = WALL_T / 2, A1 = V3(ax + nx * h, 0, az + nz * h), B1 = V3(bx + nx * h, 0, bz + nz * h), A2 = V3(ax - nx * h, 0, az - nz * h), B2 = V3(bx - nx * h, 0, bz - nz * h);
        const up = (v, y) => V3(v.x, y, v.z);
        G.quad(up(B1, y0), up(B1, ceil), up(A1, ceil), up(A1, y0), wc); // the +n face looks to +n
        G.quad(up(A2, y0), up(A2, ceil), up(B2, ceil), up(B2, y0), wc); // the -n face looks to -n
      }
    }
    // entrances: a dark doorway with a frame on the outside of the facade
    for (const [dx, dz] of plan.doors) {
      let best = null; // the outline edge nearest the door gives the facade's outward normal
      for (let i = 0; i < outer.length; i++) {
        const [ax, az] = outer[i], [bx, bz] = outer[(i + 1) % outer.length], ex = bx - ax, ez = bz - az, L = Math.hypot(ex, ez) || 1;
        const t = Math.max(0, Math.min(1, ((dx - ax) * ex + (dz - az) * ez) / (L * L))), px = ax + ex * t, pz = az + ez * t, d = Math.hypot(px - dx, pz - dz);
        if (!best || d < best.d) best = { d, px, pz, ux: ex / L, uz: ez / L };
      }
      let nx = -best.uz, nz = best.ux;
      if (insideRings(rec.rings, best.px + nx * 0.5, best.pz + nz * 0.5)) { nx = -nx; nz = -nz; } // point out
      const y = heightAt(best.px, best.pz), ox = best.px + nx * 0.07, oz = best.pz + nz * 0.07, hw = 1.0;
      const a = V3(ox - best.ux * hw, y, oz - best.uz * hw), b = V3(ox + best.ux * hw, y, oz + best.uz * hw);
      const top = (v, h) => V3(v.x, y + h, v.z);
      const facingOut = (p, q, r, s, col) => { const n = new THREE.Vector3().subVectors(q, p).cross(new THREE.Vector3().subVectors(r, p)); if (n.x * nx + n.z * nz < 0) D.quad(q, p, s, r, col); else D.quad(p, q, r, s, col); };
      facingOut(a, b, top(b, 2.5), top(a, 2.5), C(COL.door));
      D.box(ox, y + 2.62, oz, 2.4, 0.24, 0.16, Math.atan2(best.uz, best.ux), C(COL.frame));
    }
    // furniture
    for (const f of plan.furn) {
      const y = floorY(f.x, f.z);
      switch (f.t) {
        case 'light': G.box(f.x, ceil - 0.03, f.z, f.w, 0.04, f.d, f.a, C(COL.light)); break;
        case 'board': G.box(f.x, rec.base + 1.6, f.z, f.w + 0.12, 1.32, 0.04, f.a, C(COL.boardFrame)); G.box(f.x, rec.base + 1.6, f.z, f.w, 1.2, 0.06, f.a, C(COL.board)); break;
        case 'desk': {
          const s = Math.sin(f.a), c = Math.cos(f.a);
          G.box(f.x, y + 0.74, f.z, f.w, 0.04, f.d, f.a, C(COL.desk)); G.box(f.x + c * 0.22, y + 0.37, f.z + s * 0.22, 0.04, 0.7, f.d - 0.1, f.a, C(COL.deskLeg));
          G.box(f.x - c * 0.55, y + 0.44, f.z - s * 0.55, 0.35, 0.04, f.d, f.a, C(COL.bench)); break; // the bench behind it (students face +u)
        }
        case 'bed': G.box(f.x, y + 0.22, f.z, f.w, 0.44, f.d, f.a, C(COL.bed)); G.box(f.x, y + 0.5, f.z, f.w - 0.06, 0.14, f.d - 0.08, f.a, C(COL.mattress)); break;
        case 'cupboard': G.box(f.x, y + 1.0, f.z, f.w, 2.0, f.d, f.a, C(COL.cupboard)); break;
        case 'table': G.box(f.x, y + 0.74, f.z, f.d, 0.05, f.w, f.a, C(COL.table)); G.box(f.x, y + 0.37, f.z, f.d - 0.3, 0.7, 0.06, f.a, C(COL.deskLeg)); break;
      }
    }
    // two meshes: the doorways (seen from the street) and the rooms (drawn only when you are close: see update)
    const mesh = new THREE.Group(), rooms = new THREE.Mesh(G.build(), mat), doors = new THREE.Mesh(D.build(), mat);
    for (const m of [rooms, doors]) { m.layers.set(1); m.geometry.computeBoundingSphere(); mesh.add(m); }
    return { mesh, rooms, plan, ceil, rec, tris: (G.p.length + D.p.length) / 9 };
  }

  let lastX = Infinity, lastZ = Infinity, pending = false;
  function update(pos) {
    if (!pending && Math.hypot(pos.x - lastX, pos.z - lastZ) < 3) return; // more to build: keep going, two a frame
    lastX = pos.x; lastZ = pos.z;
    for (const [id, e] of live) { // free the far ones
      const [x0, z0, x1, z1] = e.rec.box, d = Math.hypot(Math.max(x0 - pos.x, 0, pos.x - x1), Math.max(z0 - pos.z, 0, pos.z - z1));
      if (d > FAR) { group.remove(e.mesh); e.mesh.traverse(o => o.geometry?.dispose()); live.delete(id); }
      else e.rooms.visible = d < SHOW;
    }
    const near = [...new Set(buildings.grid.at(pos.x, pos.z).concat(...[[NEAR, 0], [-NEAR, 0], [0, NEAR], [0, -NEAR]].map(([a, b]) => buildings.grid.at(pos.x + a, pos.z + b))))]
      .map(rec => { const [x0, z0, x1, z1] = rec.box; return { rec, d: Math.hypot(Math.max(x0 - pos.x, 0, pos.x - x1), Math.max(z0 - pos.z, 0, pos.z - z1)) }; })
      .filter(e => e.d < NEAR && !live.has(e.rec.id) && !NO_ROOMS.has(e.rec.id) && Math.abs(area(e.rec.rings[0])) >= 50).sort((a, b) => a.d - b.d);
    pending = near.length > 2 && live.size < KEEP;
    for (const { rec } of near.slice(0, 2)) { // at most two new ones a frame: no long stall
      if (live.size >= KEEP) break;
      const e = build(rec);
      if (!e) continue;
      const [x0, z0, x1, z1] = rec.box; e.rooms.visible = Math.hypot(Math.max(x0 - pos.x, 0, pos.x - x1), Math.max(z0 - pos.z, 0, pos.z - z1)) < SHOW;
      live.set(rec.id, e); group.add(e.mesh); stats.built++;
    }
    stats.live = live.size; stats.triangles = [...live.values()].reduce((a, e) => a + e.tris, 0);
  }

  // for player.js: the live plan of a building record (null if none), wall crossings, and the ceiling over (x, z)
  const planOf = rec => live.get(rec.id)?.plan || null;
  const cross = (ax, az, bx, bz, cx, cz, dx, dz) => {
    const d = (bx - ax) * (dz - cz) - (bz - az) * (dx - cx); if (Math.abs(d) < 1e-9) return false;
    const t = ((cx - ax) * (dz - cz) - (cz - az) * (dx - cx)) / d, u = ((cx - ax) * (bz - az) - (cz - az) * (bx - ax)) / d;
    return t > 0 && t < 1 && u > 0 && u < 1;
  };
  function blocks(x0, z0, x1, z1) {
    for (const e of live.values()) for (const w of e.plan.walls) if (cross(x0, z0, x1, z1, w.a[0], w.a[1], w.b[0], w.b[1])) return true;
    return false;
  }
  function ceilingAt(x, z) {
    for (const e of live.values()) if (e.plan.inside(x, z)) return e.ceil;
    return null;
  }
  const insideOf = (x, z) => { for (const [id, e] of live) if (e.plan.inside(x, z)) return id; return null; };
  return { group, update, planOf, blocks, ceilingAt, insideOf, stats };
}

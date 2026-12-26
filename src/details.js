// details.js: the small things that make ordinary buildings and campus roads read as real, near the camera.
// Contract (same as the other look-pass modules in main.js):
//   buildDetails({ THREE, data, heightAt, buildings, ground, preset, scene }) -> { group, update(camera, dt), stats }
//
// What (layouts from detail-plan.js, matched to VIT photos; see that file):
//   roofs:   PV tables, black/blue tanks (stair rooms themselves are in buildings.js's chunks), split-AC condensers,
//            cooling towers with fan shrouds
//   facades: chajjas (sunshades) over each window row, hostel balconies with railings, split-AC units, rain pipes
//   roads:   kerbs (black-and-white near junctions), paver footpaths beside long campus roads, mapped footpaths as
//            paver strips, centre dashes, zebra crossings at the main blocks, striped speed breakers
// How: everything is merged per square LOD cell into ONE mesh with ONE shared material (a handful of draw calls),
// built lazily when the camera comes within `far` of the cell and freed when it is well past it. Patterns (PV cells,
// pavers, kerb paint, AC grilles, railings) are drawn in the shader from a per-vertex kind and metre uv, and fade
// with distance before they can shimmer.
import * as THREE from 'three';
import { U, LIGHT, FOG, DETAIL } from './look.js';
import { facadePlan, roadPlan, cellKey, cellDist, KERB, WALK, SOLAR } from './detail-plan.js';
import { toPts, inside } from './geom.js';

// LOD per preset: cell size and the distance (m) past which a cell is not drawn. Low (phones) keeps it tight.
export const DETAIL_LOD = { low: { cell: 240, far: 260, facadeACs: false, townFacades: false }, high: { cell: 400, far: 550, facadeACs: true, townFacades: false },
  ultra: { cell: 500, far: 800, facadeACs: true, townFacades: true } };
const K = { plain: 0, solar: 1, metal: 2, paint: 3, kerb: 4, paver: 5, breaker: 6, ac: 7, rail: 8, plastic: 9, louvre: 10 };
const COL = { // sRGB, from the photos
  panel: '#253f7a', panelBack: '#3a3e44', tankBlack: '#1e1f21', tankBlue: '#2c5f9c', tankWhite: '#e4e2db',
  plinth: '#b9b3a7', ac: '#dcdad3', tower: '#d9d3c4', shroud: '#e1dccf', fan: '#2f3336', motor: '#6b7d4c', pipe: '#3f8fd0',
  kerb: '#cdc8bd', walk: '#8e5345', walkEdge: '#b3ab9e', paverRed: '#97594a', paverGrey: '#aaa498', steps: '#b8b1a5',
  paint: '#eceae3', railing: '#55595c', pvc: '#8e908b', pvcDark: '#3b3c3c',
};
const srgb8 = hex => { const c = new THREE.Color(hex), t = {}; c.getRGB(t, THREE.SRGBColorSpace); return [t.r * 255, t.g * 255, t.b * 255].map(Math.round); };
const lin8 = (rgb, k = 1) => { const c = new THREE.Color(rgb[0] * k, rgb[1] * k, rgb[2] * k), t = {}; c.getRGB(t, THREE.SRGBColorSpace); return [t.r, t.g, t.b].map(v => Math.round(Math.min(1, v) * 255)); };
const C8 = Object.fromEntries(Object.entries(COL).map(([k, v]) => [k, srgb8(v)]));

// Geometry writer: indexed quads and triangles with position, normal, colour (sRGB bytes), kind + flag, metre uv.
class Geo {
  constructor() { this.P = []; this.N = []; this.C = []; this.K = []; this.T = []; this.I = []; this.n = 0; }
  vert(p, n, c, k, w, u, v) {
    this.P.push(p[0], p[1], p[2]); this.N.push(Math.round(n[0] * 127), Math.round(n[1] * 127), Math.round(n[2] * 127));
    this.C.push(c[0], c[1], c[2]); this.K.push(k, w); this.T.push(u, v); return this.n++;
  }
  // quad a b c d (any winding; flipped so it faces n). uv: 4 [u, v] or null
  quad(a, b, c, d, n, col, k = 0, w = 0, uv = null) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const flip = cr[0] * n[0] + cr[1] * n[1] + cr[2] * n[2] < 0, q = uv || [[0, 0], [0, 0], [0, 0], [0, 0]];
    const i = [a, b, c, d].map((p, j) => this.vert(p, n, col, k, w, q[j][0], q[j][1]));
    if (flip) this.I.push(i[0], i[2], i[1], i[0], i[3], i[2]); else this.I.push(i[0], i[1], i[2], i[0], i[2], i[3]);
  }
  tri(a, b, c, n, col, k = 0, w = 0) {
    const e1 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], e2 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const d = (e1[1] * e2[2] - e1[2] * e2[1]) * n[0] + (e1[2] * e2[0] - e1[0] * e2[2]) * n[1] + (e1[0] * e2[1] - e1[1] * e2[0]) * n[2];
    const i = [a, b, c].map(p => this.vert(p, n, col, k, w, 0, 0));
    this.I.push(i[0], ...(d < 0 ? [i[2], i[1]] : [i[1], i[2]]));
  }
  // oriented box: centre bottom (x, y, z), along (ax, az), sizes L (along) x H x W (across). faces: which to emit;
  // front (+across) may take its own kind with uv 0..1 (AC grilles)
  box(x, y, z, ax, az, L, H, W, col, { k = K.plain, faces = 'tbfkle', frontK = null, sideCol = null } = {}) {
    const bx = -az, bz = ax, hl = L / 2, hw = W / 2;
    const P = (s, h, t) => [x + ax * s + bx * t, y + h, z + az * s + bz * t];
    const sc = sideCol || col;
    if (faces.includes('t')) this.quad(P(-hl, H, -hw), P(hl, H, -hw), P(hl, H, hw), P(-hl, H, hw), [0, 1, 0], col, k);
    if (faces.includes('b')) this.quad(P(-hl, 0, -hw), P(hl, 0, -hw), P(hl, 0, hw), P(-hl, 0, hw), [0, -1, 0], sc, k);
    if (faces.includes('f')) this.quad(P(-hl, 0, hw), P(hl, 0, hw), P(hl, H, hw), P(-hl, H, hw), [bx, 0, bz], col, frontK ?? k, 0,
      frontK !== null ? [[1, 0], [0, 0], [0, 1], [1, 1]] : null);
    if (faces.includes('k')) this.quad(P(-hl, 0, -hw), P(hl, 0, -hw), P(hl, H, -hw), P(-hl, H, -hw), [-bx, 0, -bz], sc, k);
    if (faces.includes('l')) this.quad(P(-hl, 0, -hw), P(-hl, 0, hw), P(-hl, H, hw), P(-hl, H, -hw), [-ax, 0, -az], sc, k);
    if (faces.includes('e')) this.quad(P(hl, 0, -hw), P(hl, 0, hw), P(hl, H, hw), P(hl, H, -hw), [ax, 0, az], sc, k);
  }
  // vertical cylinder from y to y + h, `sides` facets, flat top (a fan)
  cyl(x, y, z, r, h, sides, col, k = K.plain, top = true, topCol = null) {
    const ring = [];
    for (let i = 0; i < sides; i++) { const a = i / sides * Math.PI * 2; ring.push([Math.cos(a), Math.sin(a)]); }
    for (let i = 0; i < sides; i++) {
      const [c0, s0] = ring[i], [c1, s1] = ring[(i + 1) % sides], m = (i + 0.5) / sides * Math.PI * 2;
      this.quad([x + c0 * r, y, z + s0 * r], [x + c1 * r, y, z + s1 * r], [x + c1 * r, y + h, z + s1 * r], [x + c0 * r, y + h, z + s0 * r],
        [Math.cos(m), 0, Math.sin(m)], col, k);
    }
    if (top) for (let i = 1; i < sides - 1; i++)
      this.tri([x + ring[0][0] * r, y + h, z + ring[0][1] * r], [x + ring[i][0] * r, y + h, z + ring[i][1] * r],
        [x + ring[i + 1][0] * r, y + h, z + ring[i + 1][1] * r], [0, 1, 0], topCol || col, k);
  }
  get triangles() { return this.I.length / 3; }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.N), 3, true));
    g.setAttribute('aCol', new THREE.BufferAttribute(new Uint8Array(this.C), 3, true));
    g.setAttribute('aK', new THREE.BufferAttribute(new Uint8Array(this.K), 2, false));
    g.setAttribute('aUV', new THREE.Float32BufferAttribute(this.T, 2));
    g.setIndex(this.n > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    g.computeBoundingSphere();
    return new THREE.Mesh(g, material);
  }
}

// ---- builders (one per kind of thing) -------------------------------------------------------------------------------

function roofItems(G, rec) {
  const plan = rec.roofPlan, top = rec.top;
  if (!plan) return;
  const tilt = SOLAR.tilt * Math.PI / 180, ct = Math.cos(tilt), st = Math.sin(tilt), D = SOLAR.modH * SOLAR.up;
  for (const t of plan.solar) {
    const P = (p, q, h) => [t.x + t.ax * p + t.cx * q, top + h, t.z + t.az * p + t.cz * q], hl = t.len / 2, hd = t.dep / 2;
    const A = P(-hl, hd, t.h0), B = P(hl, hd, t.h0), Cc = P(hl, -hd, t.h1), Dd = P(-hl, -hd, t.h1);
    G.quad(A, B, Cc, Dd, [t.cx * st, ct, t.cz * st], C8.panel, K.solar, 0, [[0, 0], [t.len, 0], [t.len, D], [0, D]]);
    G.quad(Dd, Cc, P(hl, -hd, 0.02), P(-hl, -hd, 0.02), [-t.cx, 0, -t.cz], C8.panelBack);         // back, under the high edge
    G.quad(A, B, P(hl, hd, 0.02), P(-hl, hd, 0.02), [t.cx, 0, t.cz], C8.panelBack);                 // front skirt (blocks, shade)
  }
  for (const k of plan.tanks) {
    const y = top + k.y;
    if (k.plinth) G.box(k.x, top - 0.02, k.z, 1, 0, k.r * 2.3, k.y + 0.02, k.r * 2.3, C8.plinth, { faces: 'tfkle' });
    const col = k.col === 'blue' ? C8.tankBlue : k.col === 'white' ? C8.tankWhite : C8.tankBlack;
    G.cyl(k.x, y, k.z, k.r, k.h, 6, col, K.plastic);
  }
  for (const u of plan.units) {
    if (u.type === 'ac') {
      // condenser on a low steel stand, its fan grille toward (fx, fz)
      const flip = u.fx * -u.uz + u.fz * u.ux < 0; // box front is +(-az, ax)
      const ax = flip ? -u.ux : u.ux, az = flip ? -u.uz : u.uz;
      G.box(u.x, top + 0.15, u.z, ax, az, u.L, u.H, u.W, C8.ac, { frontK: K.ac, faces: 'tfkle' });
      G.box(u.x, top, u.z, ax, az, u.L * 0.9, 0.15, u.W * 0.8, C8.pvcDark, { k: K.metal, faces: 'fkle' });
    } else {
      G.box(u.x, top - 0.02, u.z, u.ux, u.uz, u.L, u.H, u.W, C8.tower, { k: K.louvre, faces: 'tfkle' });
      const y = top + u.H;
      G.cyl(u.x, y, u.z, u.L * 0.42, 0.85, 10, C8.shroud, K.plain, false);
      G.cyl(u.x, y + 0.55, u.z, u.L * 0.40, 0.02, 10, C8.fan, K.metal, true);                 // fan, seen through the guard
      G.box(u.x, y + 0.85, u.z, u.ux, u.uz, 0.45, 0.4, 0.45, C8.motor, { k: K.metal, faces: 'tfkle' });
      // the blue condenser-water main along the row (stubs meet into one pipe)
      const px = u.x - u.fx * (u.W / 2 + 0.35), pz = u.z - u.fz * (u.W / 2 + 0.35);
      G.box(px, top + 0.35, pz, u.ux, u.uz, 3.8, 0.32, 0.32, C8.pipe, { k: K.metal, faces: 'tbfk' });
    }
  }
}

function facadeItems(G, rec, opts) {
  const f = rec.fac;
  if (!f || !f.topV) return;
  const plan = facadePlan({ id: rec.id, rings: rec.rings, base: rec.base, topV: f.topV, fh: f.fh, ww: f.ww, bay: f.bay, seed: f.seed,
    arch: rec.arch, campus: rec.campus, small: f.small, h: rec.h });
  const wall = lin8(f.wall, 1.04), under = lin8(f.wall, 0.96);
  for (const s of plan.shades) {
    const { x0, z0, x1, z1, nx, nz, y, dep, th } = s, ox = nx * dep, oz = nz * dep, len = Math.hypot(x1 - x0, z1 - z0);
    // two faces: the underside (what you see from the street) and one sloped face from the wall down to the front lip
    const sl = Math.hypot(dep, th), ny = dep / sl, nh = th / sl;
    G.quad([x0, y + th, z0], [x1, y + th, z1], [x1 + ox, y, z1 + oz], [x0 + ox, y, z0 + oz], [nx * nh, ny, nz * nh], wall);
    G.quad([x0, y, z0], [x1, y, z1], [x1 + ox, y, z1 + oz], [x0 + ox, y, z0 + oz], [0, -1, 0], under);
    if (s.balcony) { // railing along the slab edge, both faces (it is seen through)
      const rh = 1.0, y0 = y + th, r = 0.03;
      const q = [[x0 + nx * (dep - r), y0, z0 + nz * (dep - r)], [x1 + nx * (dep - r), y0, z1 + nz * (dep - r)]];
      const uvF = [[0, 0], [len, 0], [len, rh], [0, rh]];
      for (const sg of [1, -1]) G.quad(q[0], q[1], [q[1][0], y0 + rh, q[1][2]], [q[0][0], y0 + rh, q[0][2]], [nx * sg, 0, nz * sg], C8.railing, K.rail, 0, uvF);
    }
  }
  if (opts.facadeACs) for (const a of plan.acs) {
    // box front faces +(-az, ax): along = (nz, -nx) makes the front face the wall's outward normal
    G.box(a.x + a.nx * 0.2, a.y, a.z + a.nz * 0.2, a.nz, -a.nx, 0.8, 0.55, 0.32, C8.ac, { frontK: K.ac, faces: 'tbfle' });
  }
  for (const p of plan.pipes) {
    const col = rec.campus || (p.x * 7 + p.z) % 3 > 1 ? C8.pvc : C8.pvcDark;
    G.box(p.x + p.nx * 0.07, p.y0, p.z + p.nz * 0.07, p.nz, -p.nx, 0.11, p.y1 - p.y0, 0.11, col, { k: K.metal, faces: 'fle' });
  }
}

function roadItems(G, items, heightAt) {
  const H = (x, z, dy) => [x, heightAt(x, z) + dy, z];
  for (const k of items.kerbs) {
    const h = KERB.w / 2, ix0 = k.x0 - k.nx * h, iz0 = k.z0 - k.nz * h, ix1 = k.x1 - k.nx * h, iz1 = k.z1 - k.nz * h;
    const ox0 = k.x0 + k.nx * h, oz0 = k.z0 + k.nz * h, ox1 = k.x1 + k.nx * h, oz1 = k.z1 + k.nz * h;
    const y0 = heightAt(ix0, iz0), y1 = heightAt(ix1, iz1), L = Math.hypot(k.x1 - k.x0, k.z1 - k.z0), w = k.striped ? 255 : 0;
    const uv = [[k.u0, 0], [k.u0 + L, 0], [k.u0 + L, 1], [k.u0, 1]];
    G.quad([ix0, y0 - 0.05, iz0], [ix1, y1 - 0.05, iz1], [ix1, y1 + KERB.h, iz1], [ix0, y0 + KERB.h, iz0], [-k.nx, 0, -k.nz], C8.kerb, K.kerb, w, uv);
    G.quad([ix0, y0 + KERB.h, iz0], [ix1, y1 + KERB.h, iz1], [ox1, y1 + KERB.h, oz1], [ox0, y0 + KERB.h, oz0], [0, 1, 0], C8.kerb, K.kerb, w, uv);
    G.quad([ox0, y0 + KERB.h, oz0], [ox1, y1 + KERB.h, oz1], H(ox1, oz1, -0.05), H(ox0, oz0, -0.05), [k.nx, 0, k.nz], C8.kerb, K.kerb, w, uv);
  }
  for (const k of items.walks) {
    const o = WALK.w, a = H(k.x0, k.z0, WALK.h), b = H(k.x1, k.z1, WALK.h), c = H(k.x1 + k.nx * o, k.z1 + k.nz * o, WALK.h), d = H(k.x0 + k.nx * o, k.z0 + k.nz * o, WALK.h);
    const L = Math.hypot(k.x1 - k.x0, k.z1 - k.z0);
    G.quad(a, b, c, d, [0, 1, 0], C8.walk, K.paver, 255, [[k.u0, 0], [k.u0 + L, 0], [k.u0 + L, o], [k.u0, o]]);
    G.quad(d, c, [c[0], c[1] - WALK.h - 0.06, c[2]], [d[0], d[1] - WALK.h - 0.06, d[2]], [k.nx, 0, k.nz], C8.walkEdge);
  }
  for (const p of items.pavers) {
    const L = Math.hypot(p.bx - p.ax, p.bz - p.az), col = p.k === 'steps' ? C8.steps : p.k === 'walk' ? C8.paverGrey : (Math.floor(p.u0 / 400) + Math.round(p.ax)) % 4 === 0 ? C8.paverGrey : C8.paverRed;
    if (p.k === 'walk') { // inferred walk: 0.3 m concrete tiles a little above the mapped paths it joins, a kerb stone each side
      const y = 0.05;
      G.quad(H(p.ax, p.az, y), H(p.bx, p.bz, y), H(p.cx, p.cz, y), H(p.dx, p.dz, y), [0, 1, 0], col, K.paver, 255,
        [[p.u0, 0], [p.u0 + L, 0], [p.u0 + L, p.w], [p.u0, p.w]]);
      const nx = (p.dx - p.ax) / p.w, nz = (p.dz - p.az) / p.w, t = KERB.w, h = 0.1; // n: across the walk, a -> d
      for (const [sx, sz, ex, ez, o] of [[p.ax, p.az, p.bx, p.bz, -1], [p.dx, p.dz, p.cx, p.cz, 1]]) {
        const ox = nx * o * t, oz = nz * o * t; // outward from the walk
        const kuv = [[0, 0], [L, 0], [L, t], [0, t]];
        G.quad(H(sx, sz, y), H(ex, ez, y), H(ex, ez, h), H(sx, sz, h), [-nx * o, 0, -nz * o], C8.kerb, K.kerb, 0, kuv);
        G.quad(H(sx, sz, h), H(ex, ez, h), H(ex + ox, ez + oz, h), H(sx + ox, sz + oz, h), [0, 1, 0], C8.kerb, K.kerb, 0, kuv);
        G.quad(H(sx + ox, sz + oz, h), H(ex + ox, ez + oz, h), H(ex + ox, ez + oz, -0.05), H(sx + ox, sz + oz, -0.05), [nx * o, 0, nz * o], C8.kerb, K.kerb, 0, kuv);
      }
      continue;
    }
    G.quad(H(p.ax, p.az, 0.04), H(p.bx, p.bz, 0.04), H(p.cx, p.cz, 0.04), H(p.dx, p.dz, 0.04), [0, 1, 0], col, K.paver, 0,
      [[p.u0, 0], [p.u0 + L, 0], [p.u0 + L, p.w], [p.u0, p.w]]);
  }
  for (const d of items.dashes) {
    const L = Math.hypot(d.x1 - d.x0, d.z1 - d.z0), sx = -(d.z1 - d.z0) / L * d.w / 2, sz = (d.x1 - d.x0) / L * d.w / 2;
    G.quad(H(d.x0 - sx, d.z0 - sz, 0.035), H(d.x1 - sx, d.z1 - sz, 0.035), H(d.x1 + sx, d.z1 + sz, 0.035), H(d.x0 + sx, d.z0 + sz, 0.035), [0, 1, 0], C8.paint, K.paint);
  }
  for (const z of items.zebras) { // bars along the road, 0.5 m wide with 0.5 m gaps, 3 m long
    const bx = -z.az, bz = z.ax;
    for (let t = -z.w / 2 + 0.45; t + 0.5 <= z.w / 2 - 0.35; t += 1.0) {
      const P = (s, q) => H(z.x + z.ax * s + bx * q, z.z + z.az * s + bz * q, 0.035);
      G.quad(P(-1.5, t), P(1.5, t), P(1.5, t + 0.5), P(-1.5, t + 0.5), [0, 1, 0], C8.paint, K.paint);
    }
  }
  for (const r of items.breakers) { // a 9 cm hump, 1.8 m along the road, striped across
    const bx = -r.az, bz = r.ax, prof = [[-0.9, 0], [-0.45, 0.09], [0.45, 0.09], [0.9, 0]], n = 4, t0 = -r.w / 2 + 0.15, t1 = r.w / 2 - 0.15;
    for (let i = 0; i < 3; i++) for (let j = 0; j < n; j++) {
      const qa = t0 + (t1 - t0) * j / n, qb = t0 + (t1 - t0) * (j + 1) / n, [s0, h0] = prof[i], [s1, h1] = prof[i + 1];
      const P = (s, q, hh) => H(r.x + r.ax * s + bx * q, r.z + r.az * s + bz * q, hh + 0.01);
      const ny = s1 - s0, ns = -(h1 - h0), l = Math.hypot(ny, ns);
      G.quad(P(s0, qa, h0), P(s0, qb, h0), P(s1, qb, h1), P(s1, qa, h1), [r.ax * ns / l, ny / l, r.az * ns / l], C8.paint, K.breaker, 0,
        [[qa - t0, s0], [qb - t0, s0], [qb - t0, s1], [qa - t0, s1]]);
    }
  }
}

// ---- material -------------------------------------------------------------------------------------------------------

function detailMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...U },
    vertexShader: /* glsl */`
      attribute vec3 aCol; attribute vec2 aK, aUV;
      varying vec3 vCol, vN, vWorld; varying vec2 vUV; varying float vKind, vW;
      void main() {
        vCol = mix(aCol / 12.92, pow((aCol + 0.055) / 1.055, vec3(2.4)), step(0.04045, aCol)); // sRGB bytes -> linear
        vN = normal; vWorld = position; vUV = aUV; vKind = aK.x; vW = aK.y / 255.0;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`${LIGHT}${DETAIL}${FOG}
      varying vec3 vCol, vN, vWorld; varying vec2 vUV; varying float vKind, vW;
      // distance (in uv units) to the nearest multiple of period, per axis
      vec2 edge(vec2 p, vec2 period) { vec2 f = fract(p / period); return min(f, 1.0 - f) * period; }
      float lineMask(vec2 e, vec2 hw, vec2 fw) { vec2 l = 1.0 - smoothstep(hw, hw + fw * 1.5, e); return max(l.x, l.y); }
      void main() {
        vec3 n = normalize(vN), col = vCol;
        float k = floor(vKind + 0.5), gloss = 0.0;
        vec2 uv = vUV, fw = fwidth(uv) + 1e-5;
        float fwm = max(fw.x, fw.y), near = 1.0 - smoothstep(0.015, 0.06, fwm);
        if (k == 1.0) { // PV modules 2 m x 1 m (u along the table, v up the slope), aluminium frames, 156 mm cells
          float frame = lineMask(edge(uv + vec2(0.01, 0.0), vec2(2.02, 1.0)), vec2(0.03), fw);
          float cells = lineMask(edge(uv, vec2(2.02 / 12.0, 1.0 / 6.0)), vec2(0.004), fw) * near;
          float farMix = smoothstep(0.03, 0.12, fwm);
          frame = mix(frame, 0.09, farMix);
          col = mix(col * (0.9 + 0.2 * fract(floor(uv.x / 2.02) * 0.618 + floor(uv.y) * 0.31)), vec3(0.42, 0.47, 0.55), cells * 0.35);
          col = mix(col, vec3(0.55, 0.58, 0.62), frame);
          gloss = mix(0.86, 0.45, frame);
        } else if (k == 2.0) { gloss = 0.45; }
        else if (k == 9.0) { // rotomoulded tank: faint horizontal ribs
          col *= 0.9 + 0.1 * smoothstep(0.2, 0.3, abs(fract(vWorld.y / 0.33) - 0.5));
          gloss = 0.28;
        } else if (k == 3.0) { // road paint, worn by the asphalt under it
          if (uDetailOn > 0.5) col *= mix(1.0, texture2D(uGroundDet, vWorld.xz / 3.2).b * 2.0, 0.55);
        } else if (k == 4.0) { // kerb: lime-washed concrete; black and white in 1 m blocks near junctions
          float s = step(0.5, fract(uv.x / 2.0)), far = smoothstep(0.4, 1.0, fw.x);
          vec3 striped = mix(vec3(0.82, 0.81, 0.78), vec3(0.018), s);
          col = mix(col, mix(striped, vec3(0.38), far), step(0.5, vW));
        } else if (k == 5.0) { // pavers: square 0.3 m tiles (footpaths beside roads) or 0.2 x 0.1 m bricks (paths)
          vec2 cell, e;
          if (vW > 0.5) { cell = floor(uv / 0.3); e = edge(uv, vec2(0.3)); }
          else { float row = floor(uv.y / 0.1), off = mod(row, 2.0) * 0.1; vec2 q = vec2(uv.x + off, uv.y);
                 cell = vec2(floor(q.x / 0.2), row); e = edge(q, vec2(0.2, 0.1)); }
          float joint = lineMask(e, vec2(0.006), fw) * near;
          col *= mix(1.0, 0.88 + 0.24 * fract(cell.x * 0.6180339 + cell.y * 0.7548776), near) * (1.0 - 0.35 * joint);
          if (uDetailOn > 0.5) col *= mix(1.0, texture2D(uGroundDet, vWorld.xz / 3.2).a * 2.0, 0.5);
        } else if (k == 6.0) { // speed breaker: black and white blocks across the road (ref 057)
          float s = step(0.5, fract(uv.x / 1.0)), far = smoothstep(0.4, 1.0, fw.x);
          col = mix(mix(vec3(0.75, 0.74, 0.7), vec3(0.02), s), vec3(0.3), far);
          if (uDetailOn > 0.5) col *= mix(1.0, texture2D(uGroundDet, vWorld.xz / 3.2).b * 2.0, 0.4);
        } else if (k == 7.0) { // AC unit front: a round fan grille on the right, casing elsewhere
          vec2 p = (uv - vec2(0.62, 0.5)) * vec2(1.45, 1.0);
          float r = length(p), g = 1.0 - smoothstep(0.34, 0.34 + fwm * 2.0, r);
          float rings = mix(0.5, step(0.5, fract(r / 0.06)), near);
          col = mix(col, vec3(0.05) + vec3(0.06) * rings, g);
          col *= 1.0 - 0.25 * step(uv.x, 0.06) * step(0.1, uv.y);
        } else if (k == 8.0) { // railing: vertical bars every 12 cm, top and mid rails; see-through up close
          float bar = 1.0 - smoothstep(0.012, 0.012 + fw.x * 1.5, edge(uv, vec2(0.12)).x);
          float rail = step(0.94, uv.y) + step(0.08, uv.y) * step(uv.y, 0.13);
          if (near > 0.2 && max(bar, rail) < 0.5) discard;
          col *= mix(0.75, 1.0, near);
          gloss = 0.2;
        } else if (k == 10.0) { // cooling-tower louvres: horizontal slats
          col *= 1.0 - 0.3 * lineMask(vec2(1.0, edge(vec2(0.0, vWorld.y), vec2(0.15)).y), vec2(0.02), vec2(1.0, fwidth(vWorld.y))) * near * (1.0 - abs(n.y));
        }
        if (k == 0.0 || k == 4.0 || k == 10.0) { // concrete and plaster grain from the shared wall scan
          if (uDetailOn > 0.5 && uRealism > 0.5) {
            vec2 tp = abs(n.y) > 0.5 ? vWorld.xz / 2.6 : vec2(vWorld.x + vWorld.z, vWorld.y) / 2.6;
            col *= mix(1.0, texture2D(uWallDet, tp).r * 2.0, 0.6);
          }
        }
        gGloss = gloss;
        gl_FragColor = vec4(fog(twoTone(col, n, shadowAt(vWorld + n * 0.12)), vWorld), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// ---- the module -----------------------------------------------------------------------------------------------------

export function buildDetails({ data, heightAt, buildings, preset }) {
  const lod = DETAIL_LOD[preset] || DETAIL_LOD.low, size = lod.cell;
  const group = new THREE.Group(), material = detailMaterial(), cells = new Map(), byCell = new Map();
  group.name = 'details';
  const stats = { cells: 0, visible: 0, drawCalls: 0, triangles: 0, far: lod.far, cell: size, roads: null };
  const bin = (key, kind, item) => { let c = byCell.get(key); if (!c) byCell.set(key, c = { recs: [], kerbs: [], walks: [], pavers: [], dashes: [], zebras: [], breakers: [] }); c[kind].push(item); };
  for (const rec of buildings.records) if (rec.extruded) bin(cellKey((rec.box[0] + rec.box[2]) / 2, (rec.box[1] + rec.box[3]) / 2, size), 'recs', rec);

  // the road plan runs after the first frame (a few hundred ms on a phone); cells built before it get their road
  // items when it lands
  let roadsReady = false;
  setTimeout(() => {
    try {
      const camp = (data.areas || []).filter(a => a.k === 'campus').flatMap(a => a.rings.map(toPts));
      const water = (data.areas || []).filter(a => a.k === 'water').map(a => a.rings.map(toPts));
      const campus = (x, z) => camp.length > 0 && inside(camp, x, z);
      const solid = (x, z) => buildings.grid.at(x, z).some(b => inside(b.rings, x, z)) || water.some(r => inside(r, x, z));
      // zebra crossings in front of the hand-built landmarks and the big ordinary academic blocks
      const targets = buildings.records.filter(r => r.campus && (!r.extruded || (r.arch === 'academic' && r.area > 1200)))
        .map(r => ({ x: (r.box[0] + r.box[2]) / 2, z: (r.box[1] + r.box[3]) / 2 }));
      const plan = roadPlan(data.paths || [], { campus, solid, targets });
      for (const k of ['kerbs', 'walks', 'dashes']) for (const it of plan[k]) bin(cellKey((it.x0 + it.x1) / 2, (it.z0 + it.z1) / 2, size), k, it);
      for (const it of plan.pavers) bin(cellKey((it.ax + it.cx) / 2, (it.az + it.cz) / 2, size), 'pavers', it);
      for (const k of ['zebras', 'breakers']) for (const it of plan[k]) bin(cellKey(it.x, it.z, size), k, it);
      stats.roads = Object.fromEntries(Object.entries(plan).map(([k, v]) => [k, Array.isArray(v) ? v.length : v]));
      roadsReady = true;
      for (const c of cells.values()) if (!c.roads) c.stale = true; // rebuild with their kerbs and paint
    } catch (e) { console.warn('details: road plan failed', e); }
  }, 0);

  function build(key) {
    const src = byCell.get(key), G = new Geo(), parts = [0, 0, 0];
    if (src) {
      for (const rec of src.recs) {
        let t = G.I.length; roofItems(G, rec); parts[0] += (G.I.length - t) / 3;
        t = G.I.length; if (rec.campus || lod.townFacades) facadeItems(G, rec, lod); parts[1] += (G.I.length - t) / 3;
      }
      const t = G.I.length; roadItems(G, src, heightAt); parts[2] += (G.I.length - t) / 3;
    }
    const old = cells.get(key);
    if (old?.mesh) { group.remove(old.mesh); old.mesh.geometry.dispose(); }
    const c = { mesh: null, tri: G.triangles, parts, roads: roadsReady, stale: false };
    if (G.triangles) { c.mesh = G.mesh(material); c.mesh.name = `details:${key}`; group.add(c.mesh); }
    cells.set(key, c);
    return c;
  }

  let lastX = Infinity, lastZ = Infinity, wasReady = false;
  function update(camera) {
    const { x, z } = camera.position;
    const moved = (x - lastX) ** 2 + (z - lastZ) ** 2 > 16 * 16;
    if (!moved && wasReady === roadsReady) return;
    lastX = x; lastZ = z; wasReady = roadsReady;
    const i0 = Math.floor((x - lod.far) / size), i1 = Math.floor((x + lod.far) / size), j0 = Math.floor((z - lod.far) / size), j1 = Math.floor((z + lod.far) / size);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const key = `${i},${j}`;
      if (cellDist(key, size, x, z) >= lod.far) continue;
      const c = cells.get(key);
      if (!c || c.stale) build(key);
    }
    let visible = 0, tri = 0; const parts = [0, 0, 0];
    for (const [key, c] of cells) {
      const d = cellDist(key, size, x, z);
      if (d > lod.far + 350) { if (c.mesh) { group.remove(c.mesh); c.mesh.geometry.dispose(); } cells.delete(key); continue; }
      const on = d < lod.far;
      if (c.mesh) { c.mesh.visible = on; if (on) { visible++; tri += c.tri; c.parts.forEach((v, i) => { parts[i] += v; }); } }
    }
    // triangles in drawn cells before frustum culling: roofs, facades, roads
    Object.assign(stats, { cells: cells.size, visible, drawCalls: visible, triangles: tri, roofTri: parts[0], facadeTri: parts[1], roadTri: parts[2] });
  }
  return { group, update, stats };
}

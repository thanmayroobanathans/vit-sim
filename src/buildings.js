// buildings.js: every ordinary building, extruded from its OSM footprint.
//
// - Each building stands on a level pad: the median ground height along its outline. Walls start below the lowest
//   ground point so nothing floats on a slope; facade details are measured from the pad so doors and floors line up.
// - Flat roofs get a parapet. roof:shape gabled / hipped / pyramidal get a simple pitched roof over the footprint's
//   minimum-area rectangle (only when the footprint is close to that rectangle; otherwise flat).
// - Everything is batched into ~250 m chunks: one merged geometry and one draw call per chunk, all sharing ONE
//   ShaderMaterial. The shader draws windows, floor lines, a base course and a cornice band from per-vertex attributes
//   (no textures, no extra geometry), and fades the detail out with distance before it can shimmer.
// - Landmark ids (src/landmarks/) are skipped here; they still collide via their footprint.
// - Roof plant from detail-plan.js: stair/lift rooms are merged into the chunks here (massing that reads from afar);
//   tanks, PV tables, AC units, sunshades and pipes are built by details.js in its own LOD cells from the same plan,
//   which is stored on each record (rec.roofPlan, rec.fac) so the two always agree.
import * as THREE from 'three';
import { U, LIGHT, FOG, DETAIL, palette } from './look.js';
import { toPts, hash, area, inside, Grid } from './geom.js';
import { archetype } from './style.js';
import { roofPlan, CHAJJA_SEED } from './detail-plan.js';

const CHUNK = 250;
const SMALL = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'shed', 'garage', 'hut', 'cabin']);

// Per vertex: position, normal, color, aFac (u along the wall, v above the pad, wall top above the pad, kind),
// aStyle (floor height, window width, bay width, span of whole bays). kind 0 = roof, 1 = facade, 2 = plain wall.
class Batch {
  constructor() { this.P = []; this.N = []; this.C = []; this.F = []; this.S = []; }
  tri(verts, n, col, fac = [], style = NO_STYLE) { // verts: [[x, y, z], [u, v]?]
    for (const [p, uv] of verts) {
      this.P.push(...p); this.N.push(...n); this.C.push(...col);
      this.F.push(uv ? uv[0] : 0, uv ? uv[1] : 0, fac[0] ?? 0, fac[1] ?? 0); this.S.push(...style);
    }
  }
  quad(a, b, c, d, n, col, fac, style) { this.tri([a, b, c, a, c, d], n, col, fac, style); }
  mesh(material) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    g.setAttribute('aFac', new THREE.Float32BufferAttribute(this.F, 4));
    g.setAttribute('aStyle', new THREE.Float32BufferAttribute(this.S, 4));
    g.computeBoundingSphere();
    return new THREE.Mesh(g, material);
  }
}
const NO_STYLE = [3.6, 0, 1, 0];
const rgb = (hex, k = 1) => { const c = new THREE.Color(hex); return [c.r * k, c.g * k, c.b * k]; };

// Outward wall normal of edge a->b (outer rings are counter-clockwise in x/z, holes the other way; fetch_campus.py
// orients them), so this points away from the solid for both.
const outward = (a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1; return [dz / L, 0, -dx / L]; };

// Miter-offset a ring by d metres toward its solid side.
function inset(r, d) {
  return r.map((p, i) => {
    const n1 = outward(r[(i - 1 + r.length) % r.length], p), n2 = outward(p, r[(i + 1) % r.length]);
    let mx = n1[0] + n2[0], mz = n1[2] + n2[2]; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = d / Math.max(0.5, mx * n1[0] + mz * n1[2]);
    return [p[0] - mx * k, p[1] - mz * k];
  });
}

// Walls of one ring from y0 to y1. Window bays are centred on each wall, so corners never cut a window in half.
function walls(B, r, y0, y1, base, top, col, kind, style) {
  const bay = style[2];
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.05) continue;
    const count = Math.max(0, Math.floor((L - 1) / bay)), o = (L - count * bay) / 2, st = [style[0], style[1], bay, count * bay];
    const v0 = y0 - base, v1 = y1 - base;
    B.quad([[a[0], y0, a[1]], [-o, v0]], [[b[0], y0, b[1]], [L - o, v0]], [[b[0], y1, b[1]], [L - o, v1]], [[a[0], y1, a[1]], [-o, v1]],
      outward(a, b), col, [top, kind], st);
  }
}

// fac [1, 0] marks a terracotta-tiled roof (the shader draws the tile joints)
function cap(B, rings, y, col, fac = []) {
  const V = THREE.Vector2, contour = rings[0].map(p => new V(p[0], p[1])), holes = rings.slice(1).map(r => r.map(p => new V(p[0], p[1])));
  const all = [contour, ...holes].flat();
  for (const f of THREE.ShapeUtils.triangulateShape(contour, holes)) B.tri(f.map(i => [[all[i].x, y, all[i].y]]), [0, 1, 0], col, fac);
}

// Stair and lift rooms ("mumties") on a flat roof: plain walls and a slab, from the roof plan.
function stairRooms(B, plan, top, base, wallCol, roofCol) {
  for (const s of plan.stairs) {
    const hl = s.L / 2, hw = s.W / 2, vx = -s.uz, vz = s.ux;
    let r = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([a, b]) => [s.x + s.ux * a + vx * b, s.z + s.uz * a + vz * b]);
    if (area(r) < 0) r = r.reverse(); // the orientation outward() expects
    walls(B, r, top - 0.05, top + s.H, base, 0, wallCol, 2, NO_STYLE);
    cap(B, [r], top + s.H, roofCol);
  }
}
const TILE = '#a7624b', COATED = '#d7d3cb'; // campus roofs: terracotta weathering tiles or white coating (refs 021, 056)

// Minimum-area rectangle over the convex hull edges: [cx, cz, ux, uz (long axis), L, W].
function obb(r) {
  let best = null;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.5) continue;
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
    for (const p of r) { const s = p[0] * ux + p[1] * uz, t = -p[0] * uz + p[1] * ux; s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t); }
    if (!best || (s1 - s0) * (t1 - t0) < best.A) best = { A: (s1 - s0) * (t1 - t0), ux, uz, s: (s0 + s1) / 2, t: (t0 + t1) / 2, L: s1 - s0, W: t1 - t0 };
  }
  const { ux, uz, s, t } = best, cx = s * ux - t * uz, cz = s * uz + t * ux;
  return best.L >= best.W ? [cx, cz, ux, uz, best.L, best.W, best.A] : [cx, cz, -uz, ux, best.W, best.L, best.A];
}

// Gabled, hipped or pyramidal roof over the rectangle, ridge along the long axis, 0.4 m overhang.
function pitchedRoof(B, box, shape, eave, rise, wallCol, roofCol, base) {
  const [cx, cz, ux, uz, L0, W0] = box, ov = 0.4, L = L0 / 2 + ov, W = W0 / 2 + ov;
  const at = (s, t, y) => [cx + ux * s - uz * t, eave + y, cz + uz * s + ux * t];
  const half = shape === 'gabled' ? L : shape === 'pyramidal' ? 0 : Math.max(0, L - W);
  const ridge = rise * (W / (W0 / 2)); // the overhang continues the slope down past the eave line
  const yE = rise - ridge;
  const face = (a, b, c, d) => { // planar quad (or triangle when c == d), normal from its corners
    const e1 = new THREE.Vector3(...b).sub(new THREE.Vector3(...a)), e2 = new THREE.Vector3(...c).sub(new THREE.Vector3(...a));
    let n = e1.cross(e2).normalize(); if (n.y < 0) n.negate();
    B.tri([[a], [b], [c]], n.toArray(), roofCol);
    if (c !== d) B.tri([[a], [c], [d]], n.toArray(), roofCol);
  };
  const r0 = at(-half, 0, rise), r1 = at(half, 0, rise);
  face(at(-L, -W, yE), at(L, -W, yE), r1, r0);
  face(at(L, W, yE), at(-L, W, yE), r0, r1);
  if (shape === 'gabled') { // gable end walls, on the wall plane
    for (const sgn of [-1, 1]) {
      const a = at(sgn * L0 / 2, -W0 / 2, 0), b = at(sgn * L0 / 2, W0 / 2, 0), c = at(sgn * L0 / 2, 0, rise);
      B.tri([[a, [0, a[1] - base]], [b, [0, b[1] - base]], [c, [0, c[1] - base]]], [ux * sgn, 0, uz * sgn], wallCol, [0, 2]);
    }
  } else {
    face(at(L, -W, yE), at(L, W, yE), r1, r1);
    face(at(-L, W, yE), at(-L, -W, yE), r0, r0);
  }
}

// styles: data/vit-style.json ({ archetypes: { name: { wall, trim, roof } }, buildings: { osmId: {...} } }).
export function buildBuildings(data, heightAt, skip = new Set(), styles = {}) {
  const chunks = new Map(), grid = new Grid(16), records = [];
  let extruded = 0, stairs = 0;
  const hsl = {};
  const campusRings = (data.areas || []).filter(a => a.k === 'campus').flatMap(a => a.rings.map(toPts));
  for (const b of data.buildings) {
    const rings = b.rings.map(toPts), outer = rings[0];
    // level pad: median ground along the outline (sampled every ~4 m)
    const g = [];
    for (let i = 0; i < outer.length; i++) {
      const p = outer[i], q = outer[(i + 1) % outer.length], n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 4));
      for (let k = 0; k < n; k++) g.push(heightAt(p[0] + (q[0] - p[0]) * k / n, p[1] + (q[1] - p[1]) * k / n));
    }
    g.sort((x, y) => x - y);
    const base = g[g.length >> 1], foot = g[0] - 0.6, top = base + b.h;
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const [x, z] of outer) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); }
    const A = Math.abs(area(outer)), arch = archetype({ kind: b.kind, name: b.name, area: A });
    const st = { ...palette, ...styles.archetypes?.[arch], ...styles.buildings?.[b.id] };
    let cx = 0, cz = 0; for (const [x, z] of outer) { cx += x; cz += z; }
    const campus = campusRings.length > 0 && inside(campusRings, cx / outer.length, cz / outer.length);
    const rec = { id: b.id, name: b.name, rings, base, top, h: b.h, box: [x0, z0, x1, z1], arch, area: A, kind: b.kind || '', campus, extruded: false };
    records.push(rec);
    grid.add(rec, x0, z0, x1, z1);
    if (skip.has(b.id)) continue;
    extruded++; rec.extruded = true;

    const key = `${Math.floor((x0 + x1) / 2 / CHUNK)},${Math.floor((z0 + z1) / 2 / CHUNK)}`;
    if (!chunks.has(key)) chunks.set(key, new Batch());
    const B = chunks.get(key), j = hash(b.id);
    new THREE.Color(st.wall).getHSL(hsl);
    const wall = new THREE.Color().setHSL(hsl.h, hsl.s, hsl.l + (j - 0.5) * 2 * palette.wallJitter).toArray();
    const facade = 1 + 0.4 * j; // facade kind 1..1.4: the fraction carries a per-building seed for lit windows
    // facade grammar: floor height from levels, window size and rhythm varied per building
    const small = SMALL.has(b.kind), fh = b.lv ? Math.min(5, Math.max(2.8, (b.h - 1.5) / b.lv)) : small ? 2.9 : 3.6;
    const ww = small ? 1.0 : 1.2 + hash(b.id + 'w') * 0.8, style = [fh, ww, ww + (small ? 1.8 : 1.1 + hash(b.id + 'b') * 1.4), 0];

    const box = b.roof ? obb(outer) : null;
    const pitched = box && rings.length === 1 && area(outer) / box[6] > 0.72, flat = !pitched && A > 80;
    // what details.js needs to line its sunshades, AC units and pipes up with this shader's windows
    rec.fac = { fh, ww, bay: style[2], seed: j, small, wall, topV: 0, chajja: j < CHAJJA_SEED };
    rec.flat = flat; rec.pitched = !!pitched;
    rec.roofPlan = pitched ? null : roofPlan({ id: b.id, rings, h: b.h, area: A, flat, pitched: false, kind: b.kind || '', campus, arch });
    // campus flat roofs: older blocks weathering-tiled, newer ones white-coated (refs 021, 056); elsewhere concrete
    const tiled = campus && flat && hash(b.id + 'roof') < 0.42;
    const roofCol = campus && flat ? rgb(tiled ? TILE : COATED, 0.93 + j * 0.12) : rgb(st.roof, 0.94 + j * 0.12);
    if (pitched) {
      const rise = Math.min(box[5] / 2 * Math.tan(THREE.MathUtils.degToRad(small ? 35 : 28)), b.h * 0.45), eave = top - rise;
      rec.fac.topV = eave - base;
      for (const r of rings) walls(B, r, foot, eave, base, eave - base, wall, facade, style);
      pitchedRoof(B, box, b.roof, eave, rise, wall, rgb(palette.roofPitched, 0.92 + j * 0.16), base);
    } else if (flat) { // flat roof with a 0.7 m parapet
      const par = top + 0.7, trim = rgb(st.trim), ins = rings.map(r => inset(r, 0.3));
      rec.fac.topV = par - base;
      for (const r of rings) walls(B, r, foot, par, base, par - base, wall, facade, style);
      for (const r of ins) walls(B, [...r].reverse(), top, par, base, 0, trim, 2, NO_STYLE); // inner face, facing the roof
      rings.forEach((r, k) => { const s = ins[k]; // parapet top
        for (let i = 0; i < r.length; i++) { const n = (i + 1) % r.length;
          B.quad([[r[i][0], par, r[i][1]]], [[r[n][0], par, r[n][1]]], [[s[n][0], par, s[n][1]]], [[s[i][0], par, s[i][1]]], [0, 1, 0], trim); } });
      cap(B, ins, top, roofCol, tiled ? [1, 0] : []);
      const t0 = B.P.length; stairRooms(B, rec.roofPlan, top, base, wall, rgb(st.roof, 0.94 + j * 0.12)); stairs += (B.P.length - t0) / 9;
    } else {
      rec.fac.topV = top - base;
      for (const r of rings) walls(B, r, foot, top, base, top - base, wall, facade, style);
      cap(B, rings, top, rgb(st.roof));
    }
  }

  const material = buildingMaterial(), group = new THREE.Group();
  let triangles = 0;
  for (const B of chunks.values()) { const m = B.mesh(material); triangles += B.P.length / 9; group.add(m); }
  return { group, grid, records, material, stats: { buildings: extruded, chunks: chunks.size, drawCalls: chunks.size, triangles, stairTriangles: stairs } };
}

// The ONE material for every extruded building. Restyle the facade here (window shapes, bands, glass) or add more
// window types keyed on an extra attribute; keep it a single shared material.
function buildingMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexColors: true,
    uniforms: { ...U, uTrim: { value: new THREE.Color(palette.trim) }, uBase: { value: new THREE.Color(palette.base) }, uGlass: { value: new THREE.Color(palette.glass) } },
    vertexShader: /* glsl */`
      attribute vec4 aFac, aStyle;
      varying vec3 vWorld, vN, vCol; varying vec4 vFac, vStyle;
      void main() {
        vWorld = position; vN = normal; vCol = color; vFac = aFac; vStyle = aStyle;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */`${LIGHT}${DETAIL}${FOG}
      uniform vec3 uTrim, uBase, uGlass, uWindow; uniform float uNight;
      varying vec3 vWorld, vN, vCol; varying vec4 vFac, vStyle;
      void main() {
        vec3 n = normalize(vN), col = vCol, emit = vec3(0.0);
        float u = vFac.x, v = vFac.y, top = vFac.z, kind = vFac.w, glassAmt = 0.0;
        if (kind > 0.5) {
          float fw = max(fwidth(u), fwidth(v)) + 1e-4;
          float detail = 1.0 - smoothstep(0.12, 0.5, fw);                 // fade fine lines out with distance
          col = mix(col, uBase, 1.0 - smoothstep(0.55 - fw, 0.55 + fw, v)); // base course
          if (kind < 1.5) {
            col = mix(col, uTrim, smoothstep(top - 0.5 - fw, top - 0.5 + fw, v)); // cornice band
            float fh = vStyle.x, ww = vStyle.y, bay = vStyle.z, span = vStyle.w;
            float fl = floor(v / fh), fy = v - fl * fh;
            col *= 1.0 - 0.08 * detail * step(0.5, fl) * (1.0 - smoothstep(0.05, 0.05 + fw, abs(fy - 0.06))); // floor lines
            float wh = fh * 0.52, cx = (fract(u / bay) - 0.5) * bay;
            vec2 q = abs(vec2(cx, fy - fh * 0.3 - wh * 0.5)) - vec2(ww, wh) * 0.5;
            float d = max(q.x, q.y), on = step(0.0, u) * step(u, span) * step(0.6, v) * step(v, top - 0.9);
            float glass = (1.0 - smoothstep(-fw, fw, d)) * on, frame = (1.0 - smoothstep(-fw, fw, d - 0.1)) * on - glass;
            // the soft shade under each window row's chajja (details.js models the slab itself near the camera);
            // same rule as detail-plan.js facadePlan: seed < CHAJJA_SEED, rows whose window fits under the top
            float sh = 1.0;
            if ((kind - 1.0) * 2.5 < ${CHAJJA_SEED.toFixed(3)}) {
              float below = fh * 0.82 + 0.12 - fy;
              float band = (1.0 - smoothstep(0.0, 0.6, below)) * step(0.0, below) * step(fl * fh + fh * 0.82, top - 0.9)
                         * step(-0.25, u) * step(u, span + 0.25) * step(0.6, v);
              sh = 1.0 - 0.22 * band * (1.0 - smoothstep(0.25, 0.7, fw)) - 0.025 * smoothstep(0.25, 0.7, fw);
            }
            vec3 g = mix(uGlass, uSkyMid, 0.3 * pow(1.0 - abs(dot(n, normalize(cameraPosition - vWorld))), 2.0));
            vec3 near = mix(mix(col, uTrim, frame), g, glass);
            vec3 far = mix(col, uGlass, on * ww * wh / (bay * fh) * 0.8);  // the average a distant facade reads as
            col = mix(far, near, detail) * sh;
            glassAmt = mix(on * ww * wh / (bay * fh) * 0.8, glass, detail);
            // night: about half the windows lit, chosen per window from the floor, bay and building seed (no sin hash)
            float seed = (kind - 1.0) * 2.5;
            float pick = fract(fl * 0.6180339 + floor(u / bay) * 0.7548776 + seed * 13.17 + fl * floor(u / bay) * 0.0123);
            float litNear = glass * step(0.45, pick), litFar = on * ww * wh / (bay * fh) * 0.55;
            emit = uWindow * uNight * mix(litFar, litNear, detail) * 1.4;
          }
        }
        if (kind < 0.5 && top > 0.5) { // weathering-tiled roof: 0.3 m tiles in pale joints, a little tint per tile
          vec2 tq = vWorld.xz / 0.3, tf = abs(fract(tq) - 0.5);
          float tw = max(fwidth(tq.x), fwidth(tq.y)) + 1e-4, near = 1.0 - smoothstep(0.08, 0.35, tw);
          float joint = 1.0 - smoothstep(0.035, 0.035 + 1.5 * tw, 0.5 - max(tf.x, tf.y));
          float tint = fract(floor(tq.x) * 0.6180339 + floor(tq.y) * 0.7548776);
          col = mix(col, col * vec3(1.35, 1.3, 1.25), joint * near * 0.8) * mix(1.0, 0.9 + 0.2 * tint, near);
        }
        if (uDetailOn > 0.5 && uRealism < 0.5) {                           // painted look: soft plaster and roof grain
          vec4 wd0 = texture2D(uWallDet, kind > 0.5 ? vec2(u, v) / 2.6 : vWorld.xz / 3.5);
          col *= mix(1.0, (kind > 0.5 ? wd0.r : wd0.g) * 2.0, 0.4 * (1.0 - glassAmt));
        }
        if (uRealism > 0.5) {
          gGloss = glassAmt * 0.95;                                          // glass mirrors the sky and the sun
          col = mix(col, col * 0.45, glassAmt);                              // and shows little of the dim room behind
          // each pane sits a hair off true: reflections break up pane by pane instead of one flat mirror
          float pane = fract(floor(u / max(vStyle.z, 0.5)) * 0.7548776 + floor(v / max(vStyle.x, 0.5)) * 0.5698403);
          vec3 tw = normalize(cross(vec3(0.0, 1.0, 0.0), n) + vec3(1e-4, 0.0, 0.0));
          n = normalize(n + (tw * (pane - 0.5) * 0.12 + vec3(0.0, fract(pane * 7.31) - 0.5, 0.0) * 0.08) * glassAmt);
          if (uDetailOn > 0.5) {
            bool wall = kind > 0.5;
            vec2 tp = wall ? vec2(u, v) / 2.6 : vWorld.xz / 3.5;
            vec4 wd = texture2D(uWallDet, tp);
            col *= mix(1.0, (wall ? wd.r : wd.g) * 2.0, 0.75 * (1.0 - glassAmt));
            if (uDetailOn > 1.5) {
              vec4 wn = texture2D(uWallNrm, tp);
              float k = 0.55 * (1.0 - glassAmt) * (1.0 - smoothstep(25.0, 110.0, distance(vWorld, cameraPosition)));
              vec3 t = normalize(cross(vec3(0.0, 1.0, 0.0), n) + vec3(1e-4, 0.0, 0.0));
              vec2 g = wall ? nrm2(wn.xy) : nrm2(wn.zw);
              n = normalize(n + (wall ? t * g.x + vec3(0.0, g.y, 0.0) : vec3(g.x, 0.0, -g.y)) * k);
            }
          }
        }
        if (kind > 0.5) col *= mix(0.72, 1.0, smoothstep(0.0, 2.6, v));    // walls darken toward the ground (baked AO)
        float fade = clamp(1.0 - length(vWorld - cameraPosition) / 2500.0, 0.25, 1.0); // lit windows survive the fog
        gl_FragColor = vec4(fog(twoTone(col, n, shadowAt(vWorld + n * 0.12)), vWorld) + emit * fade, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

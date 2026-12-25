// landmarks/tt.js: TT · Technology Tower (OSM r21134208), VIT Vellore.
//
// Reference photo (viewed): Wikimedia Commons "File:Technology Tower(VIT).jpg" (2011, north face, near-orthographic
// long-lens view). What it shows and this file models:
// - a long white block of 7 storeys (G+6, ~3.8 m each; OSM h 26.7 m / 7 levels agrees) whose two short ends step down
//   in terraces to 3 storeys (a "ziggurat" end profile);
// - every storey a white ledge band over a row of small, deep-set square windows;
// - tall projecting white bays framed by dark vertical slots, spaced along the long face;
// - at the centre: two stair towers rising ~5 m over the roof, between them a tall pointed (pentagon) dark-glass bay in a
//   white frame with a white centre pilaster, a low hipped cap behind it, and a gabled entrance porch at ground level;
// - two plant rooms on the roof and a lattice telecom mast beside the eastern one.
// Inferred (no photo): the south face (mirrors the north bay rhythm), the courtyard walls, the roof surface.
// Later checks (2026-12-25): collegedunia "campus.jpg" (from the road with the red-roofed walkway, an end of TT over the
// trees) confirms the white stepped ends and the dark slots and shows a solid ~1 m white parapet on every terrace (now
// modelled; its zigzag plan is not). A collegedunia thumbnail is the same view as the Commons photo. vit.ac.in's TT page
// (text) lists Ground to Seventh floor (8 levels) while its text says 7 floors; the photo's 7 storeys are kept.
//
// The plan is the OSM footprint (outer ring + 4 courtyards), unchanged. It is rectilinear in a frame rotated ~8 deg, so
// everything is built in that local frame (u along the long axis, v across, north = -v) and rotated back at the end.
// One merged geometry, the shared material: 1 draw call.
import { prism } from './kit.js';

// Colours from "Technology Tower(VIT).jpg" (late afternoon light).
const WALL = '#ece6d8', BAND = '#f5f0e6', SLOT = '#3b4350', ROOF = '#cfc8ba', PLINTH = '#b9b2a4', MAST = '#8a8f94', SIGN = '#6b6255';
const S = 3.8, N = 7;                                   // storey height, storeys
const EAST = [0, 0, 0, 4, 7, 10, 12], WEST = [0, 0, 0, 3, 6, 9, 12]; // terrace setbacks per storey at each end (photo;
// the photo suggests ~16 m at the east top, capped at 12 m so the steps stop short of the OSM courtyards)

export default function build({ THREE, building, palette, paint, mergeGeometries, material }) {
  const GLASS = palette.glass; // windows and the central glass bay: close to palette.glass so a night glow can find them
  const outerW = building.rings[0];
  // local frame from the longest footprint edge
  let best = 0, a = 0;
  outerW.forEach((p, i) => { const q = outerW[(i + 1) % outerW.length], dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz); if (L > best) { best = L; a = Math.atan2(dz, dx); } });
  while (a > Math.PI / 4) a -= Math.PI / 2; while (a <= -Math.PI / 4) a += Math.PI / 2;
  const c = Math.cos(a), s = Math.sin(a);
  const rings = building.rings.map(r => r.map(([x, z]) => [x * c + z * s, -x * s + z * c]));
  const [outer, ...holes] = rings;
  const us = outer.map(p => p[0]), vs = outer.map(p => p[1]);
  const u0 = Math.min(...us), u1 = Math.max(...us), vN = Math.min(...vs);

  const pos = [], col = [], parts = [];
  const rgb = hex => { const k = new THREE.Color(hex); return [k.r, k.g, k.b]; };
  const sub = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]];
  const cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  // a quad facing n (points in (u, y, v)); the winding is fixed up so the face points along n
  function quad(A, B, C, D, n, hex) {
    const k = cross(sub(B, A), sub(C, A)), cc = rgb(hex);
    const t = k[0] * n[0] + k[1] * n[1] + k[2] * n[2] >= 0 ? [A, B, C, A, C, D] : [A, C, B, A, D, C];
    for (const p of t) { pos.push(...p); col.push(...cc); }
  }
  const box = (ua, ub, ya, yb, va, vb, hex) => parts.push(paint(new THREE.BoxGeometry(ub - ua, yb - ya, vb - va).translate((ua + ub) / 2, (ya + yb) / 2, (va + vb) / 2), hex));
  const area = r => r.reduce((A, p, i) => { const q = r[(i + 1) % r.length]; return A + p[0] * q[1] - q[0] * p[1]; }, 0);

  // clip a ring to ua <= u <= ub (Sutherland-Hodgman; fine for this rectilinear plan)
  function clip(r, ua, ub) {
    const half = (r, inside, cut) => r.flatMap((p, i) => {
      const q = r[(i + 1) % r.length], out = [];
      if (inside(p)) out.push(p);
      if (inside(p) !== inside(q)) { const t = (cut - p[0]) / (q[0] - p[0]); out.push([cut, p[1] + t * (q[1] - p[1])]); }
      return out;
    });
    return half(half(r, p => p[0] >= ua, ua), p => p[0] <= ub, ub);
  }
  // grow a ring by d away from its interior (miter; holes shrink with -d)
  function offset(r, d) {
    const sg = Math.sign(area(r)), n = (p, q) => { const L = Math.hypot(q[0] - p[0], q[1] - p[1]); return [sg * (q[1] - p[1]) / L, -sg * (q[0] - p[0]) / L]; };
    return r.map((p, i) => {
      const a0 = n(r[(i + r.length - 1) % r.length], p), a1 = n(p, r[(i + 1) % r.length]), k = d / (1 + a0[0] * a1[0] + a0[1] * a1[1]);
      return [p[0] + (a0[0] + a1[0]) * k, p[1] + (a0[1] + a1[1]) * k];
    });
  }

  // One storey of wall along every edge of a ring. Outer faces: spandrels, a deep-set window strip and piers between
  // windows; courtyard faces (cheap, seen only from above): plain wall with a painted window band.
  function walls(r, y0, isHole) {
    const sg = Math.sign(area(r)) * (isHole ? -1 : 1);
    const sill = 1.0, win = 1.5, rec = 0.3, pitch = 2.5;
    r.forEach((p, i) => {
      const q = r[(i + 1) % r.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (L < 0.05) return;
      const t = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], n = [sg * t[1], -sg * t[0]], N3 = [n[0], 0, n[1]];
      const P = (sd, y, off) => [p[0] + t[0] * sd + n[0] * off, y, p[1] + t[1] * sd + n[1] * off];
      const face = (sa, sb, ya, yb, off, hex, nn = N3) => quad(P(sa, ya, off), P(sb, ya, off), P(sb, yb, off), P(sa, yb, off), nn, hex);
      const ya = y0 + sill, yb = ya + win;
      face(0, L, y0, ya, 0, WALL); face(0, L, yb, y0 + S, 0, WALL);
      if (isHole) { face(0.3, L - 0.3, ya, yb, 0.03, GLASS); return; }
      face(0, L, ya, yb, -rec, GLASS);
      quad(P(0, ya, 0), P(L, ya, 0), P(L, ya, -rec), P(0, ya, -rec), [0, 1, 0], BAND);   // sill reveal
      quad(P(0, yb, 0), P(L, yb, 0), P(L, yb, -rec), P(0, yb, -rec), [0, -1, 0], WALL);  // head reveal
      const nW = Math.max(1, Math.round(L / pitch)), bw = L / nW, ww = Math.min(1.4, bw * 0.6), pw = (bw - ww) / 2;
      for (let k = 0; k <= nW; k++) { // pier k sits between window k-1 and window k
        const sa = Math.max(0, k * bw - pw), sb = Math.min(L, k * bw + pw);
        face(sa, sb, ya, yb, 0, WALL);
        if (sa > 0) quad(P(sa, ya, 0), P(sa, yb, 0), P(sa, yb, -rec), P(sa, ya, -rec), [-t[0], 0, -t[1]], WALL);
        if (sb < L) quad(P(sb, ya, 0), P(sb, yb, 0), P(sb, yb, -rec), P(sb, ya, -rec), [t[0], 0, t[1]], WALL);
      }
    });
  }

  // a flat slab over a plan (outer ring + holes) from ya to yb
  const slab = (o, hs, ya, yb, hex) => parts.push(paint(prism(THREE, [o, ...hs], ya, yb), hex));

  // ---- the stepped block: one tier per storey, clipped at the two ends, a ledge band on each
  const tiers = [];
  for (let k = 0; k < N; k++) {
    const ua = u0 + WEST[k], ub = u1 - EAST[k], r = clip(outer, ua, ub);
    const hs = holes.filter(h => h.every(p => p[0] > ua + 0.5 && p[0] < ub - 0.5)); // the setbacks stop short of the courtyards
    tiers.push([ua, ub]);
    const y0 = k * S, top = (k + 1) * S;
    walls(r, y0, false);
    for (const h of hs) walls(h, y0, true);
    const roof = k === N - 1 || EAST[k + 1] !== EAST[k] || WEST[k + 1] !== WEST[k];
    slab(offset(r, 0.6), hs.map(h => offset(h, -0.35)), top - 0.5, top + 0.05, BAND);           // ledge band
    if (roof) slab(r, hs, top + 0.05, top + 0.12, ROOF);                                       // roof / terrace deck
    // terrace parapets (collegedunia "campus.jpg", 2026-12-25: each step of the ends is edged by a solid white upstand
    // ~1 m high, not a thin ledge): a 1.1 m band over the strip each end steps back by at the next storey
    if (k < N - 1) for (const [ta, tb] of [[ua, u0 + WEST[k + 1]], [u1 - EAST[k + 1], ub]]) {
      if (tb - ta < 0.5) continue;
      const strip = clip(outer, ta - 0.6, tb + 0.6);
      if (strip.length > 2) slab(offset(strip, 0.6), [], top + 0.05, top + 1.15, BAND);
    }
  }
  const H = N * S;
  slab(offset(clip(outer, ...tiers[N - 1]), 0.6), holes.map(h => offset(h, -0.35)), H, H + 1.0, BAND); // roof parapet
  slab(offset(outer, 0.6), [], -0.6, 0.15, PLINTH);                                            // plinth, paves the courtyards

  // ---- projecting bays framed by dark slots, on both long faces (u from the photo; the south face is inferred)
  const vS = Math.max(...outer.filter(p => p[0] > u1 - 10).map(p => p[1]));                   // main south face line
  const vNmain = Math.min(...outer.filter(p => p[0] > u1 - 10).map(p => p[1]));               // main north face line
  const heightAt = (ua, ub) => { let k = 0; while (k < N && tiers[k][0] <= ua && tiers[k][1] >= ub) k++; return k * S; };
  function bay(uc, w, face, dir, yTop, proud = 1.1) {
    box(uc - w / 2 - 0.6, uc + w / 2 + 0.6, -0.3, yTop - 0.1, Math.min(face - dir * 0.3, face + dir * 0.75), Math.max(face - dir * 0.3, face + dir * 0.75), SLOT);
    box(uc - w / 2, uc + w / 2, -0.3, yTop + 0.7, Math.min(face - dir * 0.3, face + dir * proud), Math.max(face - dir * 0.3, face + dir * proud), WALL);
    const f = face + dir * (proud + 0.03), nn = [0, 0, dir];
    for (let y = 0; y + S <= yTop + 0.01; y += S) for (const du of [-w / 4, w / 4])
      quad([uc + du - 0.7, y + 1.0, f], [uc + du + 0.7, y + 1.0, f], [uc + du + 0.7, y + 2.5, f], [uc + du - 0.7, y + 2.5, f], nn, GLASS);
  }
  for (const uc of [u1 - 23.7, u1 - 39, u1 - 93.3, u1 - 106.2, u1 - 118.4]) {
    const w = 6.4, h = heightAt(uc - w / 2 - 0.6, uc + w / 2 + 0.6);
    bay(uc, w, vNmain, -1, h); bay(uc, w, vS, 1, h);
  }

  // ---- the central north frontispiece on the footprint's northern projection
  const front = outer.filter(p => Math.abs(p[1] - vN) < 0.5).map(p => p[0]), fa = Math.min(...front), fb = Math.max(...front), fc = (fa + fb) / 2;
  const T = H + 5, tw = 6.5;
  for (const [ta, tb] of [[fa, fa + tw], [fb - tw, fb]]) {                                     // stair towers
    box(ta - 0.6, tb + 0.6, -0.3, T - 0.3, vN - 0.75, vN + 1.2, SLOT);   // dark slots at the front edges only
    box(ta + 0.4, tb - 0.4, -0.3, T, vN - 1.0, vN + 1.2, WALL);
    box(ta - 0.3, tb + 0.3, -0.3, T, vN + 1.2, vN + 7.4, WALL);
    box(ta + 0.1, tb - 0.1, T, T + 0.5, vN - 1.2, vN + 7.6, BAND);                             // cap
    for (let y = 0; y + S <= T; y += S) for (const du of [-1.4, 1.4])
      quad([(ta + tb) / 2 + du - 0.6, y + 1.0, vN - 1.03], [(ta + tb) / 2 + du + 0.6, y + 1.0, vN - 1.03], [(ta + tb) / 2 + du + 0.6, y + 2.5, vN - 1.03], [(ta + tb) / 2 + du - 0.6, y + 2.5, vN - 1.03], [0, 0, -1], GLASS);
  }
  // the pointed glass bay: white frame, dark glass, white centre pilaster (pentagon prisms facing north)
  const pent = (w, y0, ys, yt, depth, vFront, hex) => {
    const sh = new THREE.Shape([[-w / 2, y0], [w / 2, y0], [w / 2, ys], [0, yt], [-w / 2, ys]].map(([x, y]) => new THREE.Vector2(x, y)));
    parts.push(paint(new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: false }).rotateY(Math.PI).translate(fc, 0, vFront + depth), hex));
  };
  pent(12, 7.6, H + 1.6, H + 5.4, 6, vN - 1.0, WALL);
  pent(10, 8.6, H + 1.1, H + 4.3, 0.1, vN - 1.05, GLASS);
  pent(2.4, 8.6, H + 0.6, H + 2.4, 0.2, vN - 1.2, WALL);
  // low hipped cap on the frontispiece roof, behind the gable
  const hip = new THREE.CylinderGeometry(0.62, Math.SQRT2, 2.4, 4, 1).rotateY(Math.PI / 4);
  parts.push(paint(hip.scale((fb - fa - 2 * tw) / 2, 1, 6).translate(fc, H + 1.0 + 1.2, vN + 9), ROOF));
  // gabled entrance porch: two piers, lintel, roof slab, pediment with the name board, a dark doorway behind
  const pw2 = 5.5, pv = vN - 2.8;
  for (const sd of [-1, 1]) box(fc + sd * pw2 - 0.6, fc + sd * pw2 + 0.6, -0.3, 4.2, pv, vN, WALL);
  box(fc - pw2 - 0.6, fc + pw2 + 0.6, 4.2, 5.0, pv - 0.1, vN, BAND);
  const ped = new THREE.Shape([[-pw2 - 0.8, 0], [pw2 + 0.8, 0], [0, 2.4]].map(([x, y]) => new THREE.Vector2(x, y)));
  parts.push(paint(new THREE.ExtrudeGeometry(ped, { depth: 3.0, bevelEnabled: false }).rotateY(Math.PI).translate(fc, 5.0, pv + 2.9), WALL));
  box(fc - 2.6, fc + 2.6, 5.3, 5.9, pv - 0.16, pv + 0.2, SIGN);
  quad([fc - 3.5, 0.15, vN - 0.02], [fc + 3.5, 0.15, vN - 0.02], [fc + 3.5, 3.6, vN - 0.02], [fc - 3.5, 3.6, vN - 0.02], [0, 0, -1], GLASS);

  // ---- roof: two plant rooms and the telecom mast (photo); depth position on the roof inferred
  const rv = vNmain + 6;
  box(u1 - 34.9, u1 - 26.9, H, H + 7, rv, rv + 8, WALL);  box(u1 - 34.6, u1 - 27.2, H + 7, H + 7.4, rv + 0.3, rv + 7.7, BAND);
  box(u1 - 92, u1 - 83.5, H, H + 6, rv, rv + 8, WALL);    box(u1 - 91.7, u1 - 83.8, H + 6, H + 6.4, rv + 0.3, rv + 7.7, BAND);
  parts.push(paint(new THREE.CylinderGeometry(0.25, 1.1, 11, 4, 1, true).rotateY(Math.PI / 4).translate(u1 - 36.4, H + 5.5, rv + 3), MAST));

  // ---- merge, rotate back to world, stand on the pad
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  const geo = mergeGeometries([g, ...parts.map(p => (p.index ? p.toNonIndexed() : p).deleteAttribute('uv'))]);
  geo.computeVertexNormals(); // non-indexed: flat faces
  geo.rotateY(-a);
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.y = building.base;
  return mesh;
}

// route-core.js: the pure part of "Go to" (route.js draws it). No three.js, so node --test checks it
// (tests/route.test.mjs).
//
//   walkNet(paths, { solid, open })   the walk network: roads, mapped paths, steps and the inferred walks (k 'walk',
//                                     tools/add_walkways.py), sampled every 4 m minus samples inside buildings (life-core
//                                     buildNet); dead ends joined to a node up to 8 m away across open ground (a walk
//                                     ends on a road's centre line, which buildNet shares only at vertices), then big
//                                     pieces still apart joined by the shortest clear line up to 40 m (life-core).
//   doorsOf(building, segs)           the building's doorways exactly as interiors.js makes them (plan.js, the hall's
//                                     door facing the nearest path); segs: pathSegs(data.paths)
//   createRouter(net)                 setGoal(points) then from(x, z): the shortest walk from (x, z) to the nearest goal
//                                     point, as [[x, z], ...] starting at (x, z) and ending at the goal (a door)
//   project(route, x, z)              { along, d }: how far along the route the nearest point to (x, z) is, how far off
//
// Shortest routes reuse life-game's contract() (the goal nodes stay junctions), dijkstra() and routeTo() as they are:
// one tree per goal, grown from the goal, so following the player (re-routing when they stray) costs no new search.
import * as C from './life-core.js';
import { contract, dijkstra, routeTo } from './life-game.js';
import { makePlan } from './plan.js';
import { centroid } from './geom.js';

export const WALK_KINDS = ['road', 'path', 'steps', 'walk'];
const SPEED = 1.3; // m/s: contract()'s walking speed (its link costs are seconds)

export function walkNet(paths, { solid = () => false, open = () => true, maxGap = 8 } = {}) {
  const all = () => true;
  const n0 = C.buildNet(paths, { kinds: WALK_KINDS, step: 4, blocked: solid });
  const n1 = C.stitch(n0, all, open, { maxGap, detour: 3, w: 2 });
  return C.joinPieces(n1, all, open, { maxGap: 40, minLen: 150, w: 2 });
}

export function pathSegs(paths) {
  const segs = [];
  for (const p of paths) if (p.k !== 'rail') for (let i = 2; i < p.p.length; i += 2) segs.push([p.p[i - 2], p.p[i - 1], p.p[i], p.p[i + 1]]);
  return segs;
}
function nearestOn(segs, x, z) {
  let best = null, bd = Infinity;
  for (const [ax, az, bx, bz] of segs) {
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
    const px = ax + dx * t, pz = az + dz * t, d = (px - x) ** 2 + (pz - z) ** 2;
    if (d < bd) { bd = d; best = [px, pz]; }
  }
  return best;
}
// rings: [[x, z], ...] outer first (a data.buildings entry through toPts)
export function doorsOf(rings, segs) {
  const [cx, cz] = centroid(rings[0]);
  let plan = null;
  try { plan = makePlan(rings, 'hall', nearestOn(segs, cx, cz)); } catch { plan = null; }
  return plan ? plan.doors : [];
}

export function createRouter(net) {
  const grid = C.edgeGrid(net, 40);
  let KG = null, trees = [], seqs = [];
  const nodesNear = (x, z, r) => {
    let best = -1, bd = r * r;
    for (const e of grid.near(x, z, r)) for (const v of [net.a[e], net.b[e]]) {
      const d = (net.x[v] - x) ** 2 + (net.z[v] - z) ** 2;
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  };
  // goal points (doors): each joins the network at its nearest node (within 10 m, else 60 m)
  function setGoal(points) {
    const goals = [];
    for (const [x, z] of points) {
      let v = nodesNear(x, z, 10); if (v < 0) v = nodesNear(x, z, 60);
      if (v >= 0 && !goals.some(g => g.node === v)) goals.push({ node: v, door: [x, z] });
    }
    if (!goals.length) { KG = null; trees = []; return false; }
    const set = new Set(goals.map(g => g.node));
    KG = contract(net, () => true, v => set.has(v));
    seqs = new Array(KG.links.length);
    trees = goals.map(g => { const j = KG.jOf[g.node]; return { ...g, j, ws: dijkstra(KG.G, j, KG.G.t0) }; });
    return true;
  }
  // the net nodes of a link from its end a to its end b
  const seqOf = l => {
    if (seqs[l]) return seqs[l];
    const L = KG.links[l]; let v = KG.node[L.a]; const s = [v];
    for (const e of L.edges) { v = C.other(net, e, v); s.push(v); }
    return (seqs[l] = s);
  };
  function snap(x, z) {
    for (let r = 20; r <= 640; r *= 2) {
      let best = null;
      for (const e of grid.near(x, z, r)) {
        if (KG.linkOf[e] < 0) continue;
        const ax = net.x[net.a[e]], az = net.z[net.a[e]], bx = net.x[net.b[e]], bz = net.z[net.b[e]];
        const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
        const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(px - x, pz - z);
        if (!best || d < best.d) best = { e, t, x: px, z: pz, d };
      }
      if (best && best.d <= r) return best;
    }
    return null;
  }
  function from(x, z) {
    if (!KG) return null;
    const s = snap(x, z);
    if (!s) return null;
    const l = KG.linkOf[s.e], L = KG.links[l], k = L.edges.indexOf(s.e);
    const sa = L.cum[k] + (L.dirs[k] === 1 ? s.t : 1 - s.t) * net.len[s.e]; // metres from the link's end a
    let best = null;
    for (const T of trees) {
      for (const [end, c, back] of [[L.a, sa / SPEED + T.ws.dist[L.a], true], [L.b, (L.len - sa) / SPEED + T.ws.dist[L.b], false]]) {
        if (Number.isFinite(c) && (!best || c < best.c)) best = { T, end, c, back }; // back: towards end a (a loop link has a = b)
      }
    }
    if (!best) return null;
    const pts = [];
    const add = v => { const q = [net.x[v], net.z[v]], p = pts[pts.length - 1]; if (!p || Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05) pts.push(q); };
    pts.push([x, z]);
    if (s.d > 0.3) pts.push([s.x, s.z]);
    const seq = seqOf(l);
    if (best.back) for (let i = k; i >= 0; i--) add(seq[i]); else for (let i = k + 1; i < seq.length; i++) add(seq[i]);
    const r = routeTo(KG.G, best.T.ws, best.T.j, best.end); // links from the goal to our end: walk them backwards
    if (!r) return null;
    let cur = best.end;
    for (let i = r.links.length - 1; i >= 0; i--) {
      const li = r.links[i], LL = KG.links[li], sq = seqOf(li);
      if (LL.a === cur) { for (let q = 1; q < sq.length; q++) add(sq[q]); cur = LL.b; } else { for (let q = sq.length - 2; q >= 0; q--) add(sq[q]); cur = LL.a; }
    }
    pts.push(best.T.door);
    let len = 0; for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    return { pts, len, door: best.T.door, cost: best.c };
  }
  return { setGoal, from, snap, get goals() { return trees.map(t => t.door); } };
}

// nearest point of a route polyline to (x, z): along (m from its start) and d (m off it)
export function project(route, x, z) {
  const p = route.pts; let best = { along: 0, d: Infinity }, u = 0;
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i], dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz);
    const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (L * L))) : 0;
    const d = Math.hypot(ax + dx * t - x, az + dz * t - z);
    if (d < best.d) best = { along: u + t * L, d };
    u += L;
  }
  return best;
}

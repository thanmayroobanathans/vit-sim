// life-core.js: the pure logic behind campus life (life.js draws it). No three.js, so node --test can check it.
//
//   schedules   crowd(hour), focus(hour), fleet(hour), occupancy(hour, place, kind): how many people, where they
//               head, which vehicles run and how full the stands are, by the clock hour main.js passes around
//   network     buildNet(paths): road and footpath polylines resampled every few metres into a graph (nodes shared
//               where ways meet), minus every sample inside a building; core(): the loops of a sub-network (dead
//               ends pruned away), so vehicles drive round and never need a U-turn
//   motion      advance() moves a walker along edges, choose() picks the next edge at a node, route*() keep a short
//               polyline under a vehicle so its body can be posed from its front and rear axles
//   safety      brake(): the speed a vehicle may keep with an obstacle (the player, the vehicle ahead) in its lane
//
// Facts used (sources in the life report, /home/claude/refs/reports/life.md): resident students may not use motor
// vehicles and ride bicycles; battery cabs (6 and 8 seat, solar roofs) shuttle between hostels and academic blocks in
// working hours; white SML midi-buses run inside campus; auto stands at the gates; staff and day scholars ride
// two-wheelers ("two wheelers are always permitted" sign at the sensor zone).

export const KIND = { road: 0, path: 1, steps: 2, cut: 3 }; // cut: a stitch across a gap (stitch())
export const wrap = h => ((h % 24) + 24) % 24;

// Piecewise-linear table [[hour, value], ...] from 0 to 24.
export function lerpKeys(keys, hour) {
  const h = wrap(hour);
  for (let i = 0; i < keys.length - 1; i++) {
    const [h0, v0] = keys[i], [h1, v1] = keys[i + 1];
    if (h <= h1) return h1 === h0 ? v1 : v0 + (v1 - v0) * (h - h0) / (h1 - h0);
  }
  return keys[keys.length - 1][1];
}

// ---- schedules -----------------------------------------------------------------------------------------------------

// Share of the full crowd out on the paths: busy 8:00-18:00 (class changes, the lunch rush), a few in the evening
// (mess, food courts, library), almost nobody after midnight.
const CROWD = [[0, 0.02], [5, 0.02], [6, 0.07], [7, 0.3], [8, 0.92], [9.5, 0.8], [11.5, 0.8], [12.5, 1], [14, 0.85],
  [16.5, 0.8], [17.5, 0.9], [18.5, 0.5], [19.5, 0.28], [21, 0.18], [22, 0.07], [23, 0.03], [24, 0.02]];
export const crowd = hour => lerpKeys(CROWD, hour);

// Where people are: weights of the academic blocks, the hostels and the food courts by hour.
const ACAD = [[0, 0.03], [6, 0.05], [7.5, 0.8], [8.5, 1], [16.5, 1], [18, 0.5], [19.5, 0.15], [22, 0.03], [24, 0.03]];
const HOSTEL = [[0, 1], [7, 0.9], [8.5, 0.35], [16.5, 0.35], [18, 0.8], [20, 1], [24, 1]];
const FOOD = [[0, 0.2], [6, 0.2], [7.5, 0.6], [9, 0.35], [12, 0.95], [14, 0.9], [15, 0.4], [17, 0.6], [19.5, 1], [22, 0.6], [23.5, 0.2], [24, 0.2]];
export const focus = hour => ({ acad: lerpKeys(ACAD, hour), hostel: lerpKeys(HOSTEL, hour), food: lerpKeys(FOOD, hour) });

// Share of each fleet on the road. Buses run for day scholars and staff from 7 to 21, the battery cabs in working
// hours ("nearly 8 hours a day"), autos and town traffic at the gate road from early to late.
const FLEET = {
  bus: [[0, 0], [6, 0], [7, 0.8], [9, 1], [18, 1], [21, 0.4], [22, 0.05], [24, 0]],
  shuttle: [[0, 0], [7.5, 0], [8, 1], [18.5, 1], [19.5, 0], [24, 0]],
  car: [[0, 0.05], [7, 0.3], [8.5, 1], [17.5, 1], [20, 0.3], [23, 0.05], [24, 0.05]],
  cycle: [[0, 0.02], [6, 0.15], [8, 1], [18, 1], [20, 0.35], [22, 0.05], [24, 0.02]],
  scooter: [[0, 0.03], [7, 0.4], [8.5, 1], [17.5, 1], [20, 0.3], [23, 0.05], [24, 0.03]],
  gate: [[0, 0.15], [5.5, 0.25], [8, 1], [21, 0.9], [23, 0.3], [24, 0.15]],
};
export function fleet(hour) { const o = {}; for (const k in FLEET) o[k] = lerpKeys(FLEET[k], hour); return o; }

// Share of a stand's slots taken. Hostel bicycles are home at night and out by day; two-wheelers and cars at the
// academic blocks belong to staff and day scholars (working hours); food courts fill at lunch and in the evening.
const OCC = {
  acad: { two: [[0, 0.08], [7, 0.15], [8.5, 0.95], [17, 0.9], [18.5, 0.35], [21, 0.12], [24, 0.08]],
    cycle: [[0, 0.1], [7.5, 0.2], [8.5, 0.85], [17, 0.8], [18.5, 0.3], [21, 0.1], [24, 0.1]],
    car: [[0, 0.1], [7.5, 0.2], [9, 0.95], [17, 0.9], [19, 0.3], [21, 0.12], [24, 0.1]] },
  hostel: { two: [[0, 0.3], [24, 0.3]], cycle: [[0, 0.95], [7, 0.9], [9, 0.55], [17, 0.55], [19, 0.85], [24, 0.95]],
    car: [[0, 0.3], [24, 0.3]] },
  food: { two: [[0, 0.1], [7, 0.3], [12, 0.9], [14.5, 0.8], [16, 0.5], [19.5, 0.9], [22.5, 0.4], [24, 0.1]],
    cycle: [[0, 0.15], [7, 0.4], [12, 0.95], [14.5, 0.8], [16, 0.5], [19.5, 0.95], [22.5, 0.45], [24, 0.15]],
    car: [[0, 0.1], [9, 0.5], [13, 0.7], [20, 0.5], [24, 0.1]] },
  gate: { auto: [[0, 0.35], [6, 0.6], [8, 1], [21, 1], [23, 0.6], [24, 0.35]], two: [[0, 0.3], [8, 0.9], [21, 0.8], [24, 0.3]],
    cycle: [[0, 0.2], [24, 0.2]], car: [[0, 0.3], [8, 0.9], [21, 0.8], [24, 0.3]] },
};
export const occupancy = (hour, place, kind) => lerpKeys((OCC[place] || OCC.acad)[kind] || [[0, 0.5], [24, 0.5]], hour);

// ---- network -------------------------------------------------------------------------------------------------------

// paths: [{ k: 'road'|'path'|'steps'|..., w, p: [x0, z0, x1, z1, ...] }]. Every polyline is resampled at most `step`
// metres apart; ends and corners are shared nodes (snapped to `snap` m) so ways that meet connect. zoneAt(x, z) gives
// a sample's zone (0 = outside the living world: dropped); blocked(x, z) drops samples inside buildings. An edge
// joins two kept samples. Returns typed arrays plus CSR adjacency (start/adj).
export function buildNet(paths, { kinds = ['road', 'path', 'steps'], step = 4, snap = 0.5, zoneAt = () => 1, blocked = () => false } = {}) {
  const X = [], Z = [], ZN = [], key = new Map(), A = [], B = [], L = [], W = [], K = [];
  const node = (x, z, shared) => {
    const k = shared ? `${Math.round(x / snap)},${Math.round(z / snap)}` : null;
    if (k && key.has(k)) return key.get(k);
    const z0 = zoneAt(x, z), zn = z0 && blocked(x, z) ? 0 : z0, id = X.length;
    X.push(x); Z.push(z); ZN.push(zn);
    if (k) key.set(k, id);
    return id;
  };
  const seen = new Set();
  for (const p of paths) {
    if (!kinds.includes(p.k)) continue;
    const kc = KIND[p.k] ?? 0, w = p.w || (kc === KIND.road ? 6 : 2.4), q = p.p;
    let prev = node(q[0], q[1], true);
    for (let i = 2; i < q.length; i += 2) {
      const x0 = q[i - 2], z0 = q[i - 1], x1 = q[i], z1 = q[i + 1], d = Math.hypot(x1 - x0, z1 - z0);
      if (d < 1e-3) continue;
      const n = Math.max(1, Math.ceil(d / step));
      for (let j = 1; j <= n; j++) {
        const t = j / n, cur = node(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, j === n);
        const k = prev < cur ? `${prev}:${cur}` : `${cur}:${prev}`;
        if (prev !== cur && ZN[prev] && ZN[cur] && !seen.has(k)) {
          seen.add(k); A.push(prev); B.push(cur); L.push(Math.hypot(X[cur] - X[prev], Z[cur] - Z[prev])); W.push(w); K.push(kc);
        }
        prev = cur;
      }
    }
  }
  const n = X.length, m = A.length, deg = new Int32Array(n + 1);
  for (let e = 0; e < m; e++) { deg[A[e]]++; deg[B[e]]++; }
  const start = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + deg[i];
  const fill = start.slice(0, n), adj = new Int32Array(2 * m);
  for (let e = 0; e < m; e++) { adj[fill[A[e]]++] = e; adj[fill[B[e]]++] = e; }
  const f64 = a => Float64Array.from(a);
  return { n, m, x: f64(X), z: f64(Z), zone: Uint8Array.from(ZN), a: Int32Array.from(A), b: Int32Array.from(B),
    len: Float32Array.from(L), w: Float32Array.from(W), kind: Uint8Array.from(K), start, adj };
}

export const other = (net, e, node) => (net.a[e] === node ? net.b[e] : net.a[e]);

// Close the gaps of a walk network. OSM ways that stop a few metres short of another way, and ways cut where they
// pass under a building's footprint, leave dead ends and separate pieces (on VIT's data the biggest walkable piece
// held 7 of the 33 hostels). Each dead end (one kept edge) is joined to the nearest node within maxGap m that is not
// already close along the network (more than detour x maxGap away by the network, or in another piece) when
// clear(x0, z0, x1, z1) says the straight line between is open ground. Returns a new net with the extra edges
// (kind cut, width w) and net.stitched, their count.
export function stitch(net, keep, clear, { maxGap = 22, detour = 3, w = 2 } = {}) {
  const deg = new Int32Array(net.n);
  for (let e = 0; e < net.m; e++) if (keep(e)) { deg[net.a[e]]++; deg[net.b[e]]++; }
  const cell = maxGap, map = new Map(), key = (i, j) => i * 100003 + j;
  for (let v = 0; v < net.n; v++) if (deg[v]) { const k = key(Math.floor(net.x[v] / cell), Math.floor(net.z[v] / cell)); let l = map.get(k); if (!l) map.set(k, l = []); l.push(v); }
  const extra = [], seen = new Set(), reach = detour * maxGap;
  for (let u = 0; u < net.n; u++) {
    if (deg[u] !== 1) continue;
    // what is near along the network (a bounded search: the network is mostly trees of 4 m edges)
    const near = new Map([[u, 0]]), stack = [u];
    while (stack.length) {
      const v = stack.pop(), dv = near.get(v);
      for (let k = net.start[v]; k < net.start[v + 1]; k++) {
        const e = net.adj[k];
        if (!keep(e)) continue;
        const t = other(net, e, v), d = dv + net.len[e];
        if (d <= reach && !(near.get(t) <= d)) { near.set(t, d); stack.push(t); }
      }
    }
    const ux = net.x[u], uz = net.z[u], cand = [], i0 = Math.floor(ux / cell), j0 = Math.floor(uz / cell);
    for (let i = i0 - 1; i <= i0 + 1; i++) for (let j = j0 - 1; j <= j0 + 1; j++) for (const v of map.get(key(i, j)) || []) {
      if (near.has(v)) continue;
      const d = Math.hypot(net.x[v] - ux, net.z[v] - uz);
      if (d <= maxGap) cand.push([d, v]);
    }
    cand.sort((p, q) => p[0] - q[0]);
    for (const [d, v] of cand) {
      if (!clear(ux, uz, net.x[v], net.z[v])) continue;
      const k = u < v ? `${u}:${v}` : `${v}:${u}`;
      if (!seen.has(k)) { seen.add(k); extra.push([u, v, Math.max(0.1, d)]); }
      break;
    }
  }
  return withEdges(net, extra, w);
}
// net plus edges [[u, v, length], ...] of kind cut (CSR rebuilt); net.stitched counts all the cut edges
export function withEdges(net, extra, w = 2) {
  const m = net.m + extra.length, a = new Int32Array(m), b = new Int32Array(m), len = new Float32Array(m), ww = new Float32Array(m), kind = new Uint8Array(m);
  a.set(net.a); b.set(net.b); len.set(net.len); ww.set(net.w); kind.set(net.kind);
  extra.forEach(([u, v, d], i) => { const e = net.m + i; a[e] = u; b[e] = v; len[e] = d; ww[e] = w; kind[e] = KIND.cut; });
  const dg = new Int32Array(net.n + 1);
  for (let e = 0; e < m; e++) { dg[a[e]]++; dg[b[e]]++; }
  const start = new Int32Array(net.n + 1);
  for (let i = 0; i < net.n; i++) start[i + 1] = start[i] + dg[i];
  const fill = start.slice(0, net.n), adj = new Int32Array(2 * m);
  for (let e = 0; e < m; e++) { adj[fill[a[e]]++] = e; adj[fill[b[e]]++] = e; }
  return { ...net, m, a, b, len, w: ww, kind, start, adj, stitched: (net.stitched || 0) + extra.length };
}
// Join the big pieces that stitch() left apart: each piece of at least minLen m is joined to the biggest (or to one
// already joined) by the shortest clear straight line up to maxGap m between their nodes. Returns the new net and
// net.joins: [[x0, z0, x1, z1], ...] for checking.
export function joinPieces(net, keep, clear, { maxGap = 80, minLen = 300, w = 2.4 } = {}) {
  const P = pieces(net, keep, 0), order = P.sizes.map((s, i) => i).filter(i => P.sizes[i] >= minLen).sort((i, j) => P.sizes[j] - P.sizes[i]);
  if (order.length < 2) return { ...net, joins: [] };
  const nodesOf = new Map(order.map(i => [i, new Set()]));
  for (let e = 0; e < net.m; e++) { const s = nodesOf.get(P.comp[e]); if (s) { s.add(net.a[e]); s.add(net.b[e]); } }
  const cell = maxGap / 2, key = (i, j) => i * 100003 + j, grid = new Map(), joined = new Set([order[0]]);
  const addCells = c => { for (const v of nodesOf.get(c)) { const k = key(Math.floor(net.x[v] / cell), Math.floor(net.z[v] / cell)); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(v); } };
  addCells(order[0]);
  const extra = [], joins = [];
  for (let pass = 0; pass < 2; pass++) for (const c of order) {
    if (joined.has(c)) continue;
    const cand = [];
    for (const u of nodesOf.get(c)) {
      const i0 = Math.floor(net.x[u] / cell), j0 = Math.floor(net.z[u] / cell);
      for (let i = i0 - 2; i <= i0 + 2; i++) for (let j = j0 - 2; j <= j0 + 2; j++) for (const v of grid.get(key(i, j)) || []) {
        const d = Math.hypot(net.x[v] - net.x[u], net.z[v] - net.z[u]);
        if (d <= maxGap) cand.push([d, u, v]);
      }
    }
    cand.sort((p, q) => p[0] - q[0]);
    for (const [d, u, v] of cand.slice(0, 4000)) {
      if (!clear(net.x[u], net.z[u], net.x[v], net.z[v])) continue;
      extra.push([u, v, Math.max(0.1, d)]); joins.push([net.x[u], net.z[u], net.x[v], net.z[v]].map(Math.round));
      joined.add(c); addCells(c);
      break;
    }
  }
  return { ...withEdges(net, extra, w), joins };
}
export const edgeZone = (net, e) => Math.min(net.zone[net.a[e]], net.zone[net.b[e]]);

// The 2-core of the sub-network of edges where keep(e): repeatedly drop nodes with one edge left. What remains is
// loops (and the links between them): vehicles kept on it never reach a dead end. Returns a 0/1 mask per edge.
// prunable(node) (default: every node) limits which dead ends may be cut: a through road leaving the world keeps
// its far ends, so traffic can enter and leave there.
export function core(net, keep, prunable = () => true) {
  const mask = new Uint8Array(net.m), deg = new Int32Array(net.n);
  for (let e = 0; e < net.m; e++) if (keep(e)) { mask[e] = 1; deg[net.a[e]]++; deg[net.b[e]]++; }
  const q = [];
  for (let i = 0; i < net.n; i++) if (deg[i] === 1 && prunable(i)) q.push(i);
  while (q.length) {
    const v = q.pop();
    if (deg[v] !== 1) continue;
    for (let k = net.start[v]; k < net.start[v + 1]; k++) {
      const e = net.adj[k];
      if (!mask[e]) continue;
      mask[e] = 0; deg[v]--;
      const u = other(net, e, v);
      if (--deg[u] === 1 && prunable(u)) q.push(u);
    }
  }
  return mask;
}

// Connected pieces of the sub-network of edges where keep(e): a mask of the edges in pieces of at least `minLen`
// metres (campus roads in OSM are mostly trees of service roads with few loops: vehicles use the big pieces and stop
// at the end of a branch).
export function pieces(net, keep, minLen = 0) {
  const comp = new Int32Array(net.m).fill(-1), sizes = [];
  for (let e0 = 0; e0 < net.m; e0++) {
    if (!keep(e0) || comp[e0] >= 0) continue;
    const id = sizes.length, stack = [e0];
    let len = 0;
    comp[e0] = id;
    while (stack.length) {
      const e = stack.pop();
      len += net.len[e];
      for (const v of [net.a[e], net.b[e]]) for (let k = net.start[v]; k < net.start[v + 1]; k++) {
        const f = net.adj[k];
        if (comp[f] < 0 && keep(f)) { comp[f] = id; stack.push(f); }
      }
    }
    sizes.push(len);
  }
  const mask = new Uint8Array(net.m);
  for (let e = 0; e < net.m; e++) if (comp[e] >= 0 && sizes[comp[e]] >= minLen) mask[e] = 1;
  return { mask, comp, sizes };
}

// Edges by grid cell (cell m), for "which edges are near (x, z)".
export function edgeGrid(net, cell = 50) {
  const map = new Map(), k = (i, j) => i * 100003 + j;
  for (let e = 0; e < net.m; e++) {
    const mx = (net.x[net.a[e]] + net.x[net.b[e]]) / 2, mz = (net.z[net.a[e]] + net.z[net.b[e]]) / 2;
    const id = k(Math.floor(mx / cell), Math.floor(mz / cell));
    let l = map.get(id); if (!l) map.set(id, l = []); l.push(e);
  }
  function near(x, z, r, out = []) {
    const i0 = Math.floor((x - r) / cell), i1 = Math.floor((x + r) / cell), j0 = Math.floor((z - r) / cell), j1 = Math.floor((z + r) / cell);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const l = map.get(k(i, j)); if (l) for (const e of l) out.push(e); }
    return out;
  }
  return { cell, near };
}

// Unit direction of edge e travelled away from `from`.
export function edgeDir(net, e, from) {
  const to = other(net, e, from), dx = net.x[to] - net.x[from], dz = net.z[to] - net.z[from], l = Math.hypot(dx, dz) || 1;
  return [dx / l, dz / l];
}

// The next edge at `node`, arriving along `from` (-1: none): every other edge weighted by weight(e, cosTurn), where
// cosTurn is 1 straight on and -1 straight back. -1 when nothing is left (a dead end: turn round).
export function choose(net, node, from, rand, weight = () => 1) {
  let ux = 0, uz = 0;
  if (from >= 0) { const o = other(net, from, node), l = net.len[from] || 1; ux = (net.x[node] - net.x[o]) / l; uz = (net.z[node] - net.z[o]) / l; }
  let total = 0;
  const s = net.start[node], t = net.start[node + 1], ws = [];
  for (let k = s; k < t; k++) {
    const e = net.adj[k];
    if (e === from) { ws.push(0); continue; }
    const [dx, dz] = edgeDir(net, e, node), w = Math.max(0, weight(e, from >= 0 ? ux * dx + uz * dz : 1));
    ws.push(w); total += w;
  }
  if (total <= 0) return -1;
  let r = rand() * total;
  for (let k = s; k < t; k++) { r -= ws[k - s]; if (r <= 0 && ws[k - s] > 0) return net.adj[k]; }
  for (let k = t - 1; k >= s; k--) if (ws[k - s] > 0) return net.adj[k];
  return -1;
}

// A walker { e, dir (1: a->b, -1: b->a), s (m from the edge's start in travel direction) } moves ds metres. At each
// node pick(node, fromEdge) gives the next edge, -1 to turn round there or -2 to stop there (ag.done is set: the
// walker has arrived). Returns the nodes crossed.
export function advance(net, ag, ds, pick) {
  ag.s += ds;
  let crossed = 0;
  while (ag.s >= net.len[ag.e] && crossed < 64) {
    ag.s -= net.len[ag.e];
    const node = ag.dir > 0 ? net.b[ag.e] : net.a[ag.e], next = pick(node, ag.e);
    if (next < -1) { ag.s = net.len[ag.e]; ag.done = true; break; } // -2: arrived (the walker stops at the node)
    if (next < 0) ag.dir = -ag.dir;
    else { ag.dir = net.a[next] === node ? 1 : -1; ag.e = next; }
    crossed++;
  }
  return crossed;
}

// Where a walker is: [x, z, ux, uz] (position and unit heading).
export function posOf(net, ag) {
  const s = ag.dir > 0 ? net.a[ag.e] : net.b[ag.e], t = ag.dir > 0 ? net.b[ag.e] : net.a[ag.e];
  const l = net.len[ag.e] || 1, ux = (net.x[t] - net.x[s]) / l, uz = (net.z[t] - net.z[s]) / l;
  return [net.x[s] + ux * ag.s, net.z[s] + uz * ag.s, ux, uz];
}

// ---- vehicle routes: the polyline under a vehicle (a few nodes behind it, a few ahead) --------------------------
// route = { xs, zs, cum (m from the first kept point), es (edge of each segment), ns (node of each point), node (last
// node), edge (last edge) }; d is measured on cum.
export function routeStart(net, e, dir) {
  const s = dir > 0 ? net.a[e] : net.b[e], t = dir > 0 ? net.b[e] : net.a[e];
  return { xs: [net.x[s], net.x[t]], zs: [net.z[s], net.z[t]], cum: [0, net.len[e]], es: [e], ns: [s, t], node: t, edge: e };
}
// Grow the route until it reaches `upto` metres. pick(node, fromEdge) -> next edge or -1 (the route then ends:
// returns false so the caller can recycle the vehicle).
export function routeExtend(net, r, upto, pick) {
  while (r.cum[r.cum.length - 1] < upto) {
    const e = pick(r.node, r.edge);
    if (e < 0) return false;
    const t = other(net, e, r.node);
    r.xs.push(net.x[t]); r.zs.push(net.z[t]); r.cum.push(r.cum[r.cum.length - 1] + net.len[e]); r.es.push(e); r.ns.push(t); r.node = t; r.edge = e;
  }
  return true;
}
// Drop points more than `keep` m behind d; returns the new d (cum is re-based so numbers stay small).
export function routeTrim(r, d, keep) {
  let k = 0;
  while (k < r.cum.length - 2 && r.cum[k + 1] < d - keep) k++;
  if (!k) return d;
  const base = r.cum[k];
  r.xs.splice(0, k); r.zs.splice(0, k); r.cum.splice(0, k); r.es.splice(0, k); r.ns.splice(0, k);
  for (let i = 0; i < r.cum.length; i++) r.cum[i] -= base;
  return d - base;
}
// Point at d along the route (clamped to its ends): [x, z, ux, uz, segment index].
export function routeAt(r, d) {
  const c = r.cum, n = c.length;
  let i = 0;
  if (d <= 0) i = 0; else { while (i < n - 2 && c[i + 1] < d) i++; }
  const l = (c[i + 1] - c[i]) || 1, t = Math.max(0, Math.min(1, (d - c[i]) / l));
  const ux = (r.xs[i + 1] - r.xs[i]) / l, uz = (r.zs[i + 1] - r.zs[i]) / l;
  return [r.xs[i] + (r.xs[i + 1] - r.xs[i]) * t, r.zs[i] + (r.zs[i + 1] - r.zs[i]) * t, ux, uz, i];
}
// Vehicle pose from its axles: rear at d - half, front at d + half. India drives on the left: the body sits `lane`
// metres to the left of the centre line. Returns { x, z, yaw (three.js: facing -Z rotated), fx, fz, rx, rz, ux, uz }.
export function vehiclePose(r, d, half, lane) {
  const f = routeAt(r, d + half), b = routeAt(r, d - half);
  let ux = f[0] - b[0], uz = f[1] - b[1];
  const l = Math.hypot(ux, uz);
  if (l < 1e-6) { ux = f[2]; uz = f[3]; } else { ux /= l; uz /= l; }
  const lx = uz, lz = -ux; // left of travel (+x east, +z south: heading north (0, -1) -> left is west (-1, 0))
  const x = (f[0] + b[0]) / 2 + lx * lane, z = (f[1] + b[1]) / 2 + lz * lane;
  return { x, z, ux, uz, yaw: Math.atan2(-ux, -uz), fx: x + ux * half, fz: z + uz * half, rx: x - ux * half, rz: z - uz * half };
}

// Speed cap for a vehicle whose nose is at (fx, fz) heading (ux, uz), half width hw, with an obstacle at (ox, oz) of
// radius or: none (Infinity) unless the obstacle is ahead within `look` m and inside the lane; then a speed that
// brings the nose to rest `gap` m short of it (0 at or inside the gap). pad: the side margin of the lane (people on
// the kerb beside a bus must not stop it: 0.15 for pedestrians).
export function brake(fx, fz, ux, uz, hw, ox, oz, or = 0.5, { gap = 3, look = 22, decel = 0.7, pad = 0.6 } = {}) {
  const dx = ox - fx, dz = oz - fz, along = dx * ux + dz * uz, across = Math.abs(dx * -uz + dz * ux);
  if (along < -1.5 || along > look || across > hw + or + pad) return Infinity;
  return Math.max(0, (along - or - gap) * decel);
}

// Index into a cumulative weight array for r in [0, cum[last]).
export function weighted(cum, r) {
  let lo = 0, hi = cum.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] > r) hi = mid; else lo = mid + 1; }
  return lo;
}

// Slots along segment a->b, offset `off` m to its left (negative: right), every `spacing` m, `margin` m clear of both
// ends: [[x, z], ...]. Parking rows are laid along roads with this.
export function rowSlots(ax, az, bx, bz, off, spacing, margin = 1) {
  const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz), out = [];
  if (l < 2 * margin + spacing * 0.5) return out;
  const ux = dx / l, uz = dz / l, lx = uz, lz = -ux;
  for (let s = margin; s <= l - margin + 1e-9; s += spacing) out.push([ax + ux * s + lx * off, az + uz * s + lz * off]);
  return out;
}

// How busy an edge is for people: hour-weighted pulls of the academic blocks, hostels and food courts near it.
// pull = { acad, hostel, food } (sums of exp(-d / reach) over each kind's places, computed once per edge).
export function busy(pull, f, kind, w) {
  const road = kind === KIND.road ? (w >= 7 ? 1.7 : 1.15) : kind === KIND.steps ? 0.6 : 1;
  return road * (0.12 + f.acad * pull.acad + f.hostel * pull.hostel + f.food * pull.food * 1.3);
}

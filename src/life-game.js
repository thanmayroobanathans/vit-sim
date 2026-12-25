// life-game.js: route choice as a congestion game. Pure (no three.js): node --test checks it (tests/life.test.mjs).
//
// Every walker is a player who picks a route between an origin and a destination; a route costs the sum of its links'
// travel times, and a link gets slower the more people use it (BPR curve, US Bureau of Public Roads 1964:
// t = t0 + t1 (x / cap)^beta, usually t1 = 0.15 t0 and beta = 4). A Wardrop equilibrium (the Nash equilibrium of this
// non-atomic game) is reached when no one can save time by switching: every used route of an origin-destination pair
// costs the same and no unused one costs less. K limits the route set of a pair (a few shortest routes: the gap of
// a heavily congested grid stalls above 0 when K is too small, so 6 by default); damp < 1 steadies the Newton step. It is found by path-based gradient projection (Jayakrishnan et al.
// 1994): for each pair, find the shortest route under the current costs (Dijkstra; new routes join a small route set,
// at most K per pair: column generation), then shift flow from each costlier route to it by a Newton step
// (cost difference / sum of the cost slopes on the links they don't share). Pairs are processed origin by origin, a
// few per call (step), so the work is spread over frames; one full sweep gives the relative gap
//   gap = (sum of route flow x route cost - sum of demand x shortest cost) / sum of route flow x route cost,
// 0 at equilibrium.
//
//   graph(n, links)                    links: [{ a, b, t0, t1, cap, beta }] undirected (a walkway carries both ways)
//   contract(net, keep, terminal)      the walk network (life-core buildNet) as a graph of junctions and the chains of
//                                      short edges between them; terminal(node) also ends a chain (destinations)
//   dijkstra(G, src, cost, ws)         shortest route tree from src under per-link costs
//   assignment(G, { K })               { setDemand(list), step(origins), evaluate(), gap, sweeps, ods, flow, cost }

// ---- graph --------------------------------------------------------------------------------------------------------
export function graph(n, links) {
  const m = links.length, a = new Int32Array(m), b = new Int32Array(m), t0 = new Float64Array(m), t1 = new Float64Array(m);
  const cap = new Float64Array(m), beta = new Float64Array(m), deg = new Int32Array(n + 1);
  links.forEach((l, i) => {
    a[i] = l.a; b[i] = l.b; t0[i] = l.t0; t1[i] = l.t1 ?? 0.15 * l.t0; cap[i] = l.cap || 1; beta[i] = l.beta ?? 4;
    deg[l.a]++; if (l.b !== l.a) deg[l.b]++;
  });
  const start = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) start[i + 1] = start[i] + deg[i];
  const fill = start.slice(0, n), adj = new Int32Array(start[n]);
  for (let i = 0; i < m; i++) { adj[fill[a[i]]++] = i; if (b[i] !== a[i]) adj[fill[b[i]]++] = i; }
  return { n, m, a, b, t0, t1, cap, beta, start, adj, links };
}
export const linkCost = (G, l, x) => G.t0[l] + (G.t1[l] ? G.t1[l] * Math.pow(Math.max(0, x) / G.cap[l], G.beta[l]) : 0);
export const linkSlope = (G, l, x) => (G.t1[l] ? G.t1[l] * G.beta[l] * Math.pow(Math.max(0, x) / G.cap[l], G.beta[l] - 1) / G.cap[l] : 0);

// ---- the walk network as a junction graph ---------------------------------------------------------------------------
// net: life-core buildNet output; keep(e): walkable edge; terminal(node): a node that must stay a junction (a
// building's door). Returns { G, jOf (net node -> junction or -1), node (junction -> net node), links: [{ a, b, edges
// (net edges in order from a to b), dirs (1 when an edge runs a->b on the way from link a to link b), cum (each edge's
// start, m from a), len, w, steps }], linkOf (net edge -> link or -1) }. A link's cost is walking time
// at 1.3 m/s (steps 1.6 x slower) and its capacity 40 people a minute per metre of usable width (HCM walkway LOS D;
// a road's usable width is its two kerbs, 3 m).
export function contract(net, keep, terminal = () => false, { speed = 1.3, perMetre = 40 } = {}) {
  const deg = new Int32Array(net.n);
  for (let e = 0; e < net.m; e++) if (keep(e)) { deg[net.a[e]]++; deg[net.b[e]]++; }
  const jOf = new Int32Array(net.n).fill(-1), node = [];
  const mkJ = v => { if (jOf[v] < 0) { jOf[v] = node.length; node.push(v); } return jOf[v]; };
  for (let v = 0; v < net.n; v++) if (deg[v] && (deg[v] !== 2 || terminal(v))) mkJ(v);
  const linkOf = new Int32Array(net.m).fill(-1), links = [];
  const other = (e, v) => (net.a[e] === v ? net.b[e] : net.a[e]);
  const walkFrom = (j0, e0) => {
    const edges = [], dirs = [], cum = [];
    let v = node[j0], e = e0, len = 0, w = Infinity, steps = 0;
    for (;;) {
      edges.push(e); dirs.push(net.a[e] === v ? 1 : -1); cum.push(len);
      linkOf[e] = links.length; len += net.len[e]; w = Math.min(w, net.w[e]); if (net.kind[e] === 2) steps += net.len[e];
      v = other(e, v);
      if (jOf[v] >= 0) break;
      let next = -1;
      for (let k = net.start[v]; k < net.start[v + 1]; k++) { const f = net.adj[k]; if (f !== e && keep(f) && linkOf[f] < 0) { next = f; break; } }
      if (next < 0) { mkJ(v); break; } // a closed chain with no junction: end it here
      e = next;
    }
    links.push({ a: j0, b: jOf[v], edges: Int32Array.from(edges), dirs: Int8Array.from(dirs), cum: Float64Array.from(cum), len, w, steps });
  };
  for (let j = 0; j < node.length; j++) {
    const v = node[j];
    for (let k = net.start[v]; k < net.start[v + 1]; k++) { const e = net.adj[k]; if (keep(e) && linkOf[e] < 0) walkFrom(j, e); }
  }
  for (let e = 0; e < net.m; e++) if (keep(e) && linkOf[e] < 0) { walkFrom(mkJ(net.a[e]), e); } // pure loops
  const G = graph(node.length, links.map(l => {
    const t0 = (l.len + l.steps * 0.6) / speed, usable = l.w >= 4.5 ? 3 : l.w; // roads: two kerb strips of about 1.5 m
    return { a: l.a, b: l.b, t0, t1: 0.15 * t0, cap: Math.max(1, perMetre * usable), beta: 4 };
  }));
  return { G, jOf, node: Int32Array.from(node), links, linkOf };
}

// ---- shortest routes --------------------------------------------------------------------------------------------------
// ws: reusable work space { dist, prev, heap } sized for G (made when missing). Returns ws (dist[v], prev[v] = the link
// into v on the tree, -1 at the root or unreached).
export function dijkstra(G, src, cost, ws) {
  if (!ws || ws.dist.length < G.n) ws = { dist: new Float64Array(G.n), prev: new Int32Array(G.n), hv: new Int32Array(G.m * 2 + 4), hk: new Float64Array(G.m * 2 + 4) };
  const { dist, prev, hv, hk } = ws;
  dist.fill(Infinity, 0, G.n); prev.fill(-1, 0, G.n);
  let n = 0;
  const push = (v, k) => { let i = n++; while (i > 0) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hv[i] = hv[p]; hk[i] = hk[p]; i = p; } hv[i] = v; hk[i] = k; };
  const pop = () => {
    const v = hv[0], last = --n, lv = hv[last], lk = hk[last];
    let i = 0;
    for (;;) { let c = 2 * i + 1; if (c >= n) break; if (c + 1 < n && hk[c + 1] < hk[c]) c++; if (hk[c] >= lk) break; hv[i] = hv[c]; hk[i] = hk[c]; i = c; }
    hv[i] = lv; hk[i] = lk;
    return v;
  };
  dist[src] = 0; push(src, 0);
  while (n) {
    const k = hk[0], v = pop();
    if (k > dist[v]) continue;
    for (let q = G.start[v]; q < G.start[v + 1]; q++) {
      const l = G.adj[q], u = G.a[l] === v ? G.b[l] : G.a[l], d = k + cost[l];
      if (d < dist[u]) { dist[u] = d; prev[u] = l; if (n < hv.length) push(u, d); }
    }
  }
  return ws;
}
// the route from the tree's root to t: { links, nodes } (nodes: junctions from root to t), null when unreached
export function routeTo(G, ws, root, t) {
  if (t !== root && ws.prev[t] < 0) return null;
  const links = [], nodes = [t];
  let v = t;
  while (v !== root) { const l = ws.prev[v]; links.push(l); v = G.a[l] === v ? G.b[l] : G.a[l]; nodes.push(v); if (links.length > G.m) return null; }
  links.reverse(); nodes.reverse();
  return { links: Int32Array.from(links), nodes: Int32Array.from(nodes), key: links.join(',') };
}

// ---- the equilibrium ------------------------------------------------------------------------------------------------
// ods: [{ o, d, q, ...anything }] (junction ids, demand: people a minute). setDemand keeps the route sets of pairs that
// stay (their flows are scaled to the new demand) so a change of hour continues from the last equilibrium.
export function assignment(G, { K = 6, damp = 0.7 } = {}) {
  const flow = new Float64Array(G.m), cost = new Float64Array(G.m), slope = new Float64Array(G.m);
  const refresh = l => { cost[l] = linkCost(G, l, flow[l]); slope[l] = linkSlope(G, l, flow[l]); };
  for (let l = 0; l < G.m; l++) refresh(l);
  const addFlow = (links, df) => { for (const l of links) { flow[l] += df; if (flow[l] < 1e-9) flow[l] = 0; refresh(l); } };
  const pathCost = links => { let c = 0; for (const l of links) c += cost[l]; return c; };
  let ods = [], byOrigin = new Map(), origins = [], cursor = 0, ws = null;
  const S = { gap: 1, sweeps: 0, tstt: 0, sptt: 0, accT: 0, accS: 0, lastGap: 1 };
  const mark = new Int32Array(G.m), mark2 = new Int32Array(G.m);
  let stamp = 0;

  function setDemand(list) {
    const old = new Map(ods.map(od => [`${od.o}>${od.d}`, od])), next = [];
    for (const it of list) {
      if (it.o === it.d || !(it.q > 0)) continue;
      const k = `${it.o}>${it.d}`, prev = old.get(k);
      if (prev) {
        old.delete(k);
        const s = prev.q > 0 ? it.q / prev.q : 0;
        for (const p of prev.paths) { const nf = p.f * s; addFlow(p.links, nf - p.f); p.f = nf; }
        Object.assign(prev, it); next.push(prev);
      } else next.push({ ...it, paths: [], best: Infinity });
    }
    for (const od of old.values()) for (const p of od.paths) addFlow(p.links, -p.f); // pairs that ended
    ods = next;
    byOrigin = new Map();
    for (const od of ods) { let l = byOrigin.get(od.o); if (!l) byOrigin.set(od.o, l = []); l.push(od); }
    origins = [...byOrigin.keys()];
    cursor = 0; S.accT = 0; S.accS = 0;
  }

  // one origin: shortest tree, then a gradient-projection move for each of its pairs
  function relax(o) {
    ws = dijkstra(G, o, cost, ws);
    for (const od of byOrigin.get(o) || []) {
      // the shortest route under the costs at the start of this origin's turn (pairs of the same origin moving flow
      // can make it a little stale: the next sweep corrects it)
      const r = routeTo(G, ws, o, od.d);
      if (!r) { od.best = Infinity; continue; }
      let best = od.paths.find(p => p.key === r.key);
      if (!best) {
        best = { links: r.links, nodes: r.nodes, key: r.key, f: 0, c: 0 };
        if (od.paths.length >= K) { // drop the least used route, its flow moves to the new one
          let w = 0; for (let i = 1; i < od.paths.length; i++) if (od.paths[i].f < od.paths[w].f) w = i;
          const gone = od.paths.splice(w, 1)[0];
          addFlow(gone.links, -gone.f); addFlow(best.links, gone.f); best.f = gone.f;
        }
        od.paths.push(best);
      }
      if (!od.paths.some(p => p.f > 0)) { addFlow(best.links, od.q); best.f = od.q; } // a new pair: all on the shortest
      for (const p of od.paths) p.c = pathCost(p.links);
      let b = od.paths[0];
      for (const p of od.paths) if (p.c < b.c) b = p;
      S.accT += od.paths.reduce((s, p) => s + p.f * p.c, 0); S.accS += od.q * b.c;
      od.best = b.c;
      const sb = ++stamp;
      for (const l of b.links) mark[l] = sb;                  // mark: on the best route
      for (const p of od.paths) {
        if (p === b || p.f <= 0) continue;
        const sp = ++stamp;
        for (const l of p.links) mark2[l] = sp;               // mark2: on this route
        let s2 = 0;                                            // slopes of the links the two routes don't share
        for (const l of p.links) if (mark[l] !== sb) s2 += slope[l];
        for (const l of b.links) if (mark2[l] !== sp) s2 += slope[l];
        const dc = p.c - b.c, df = dc <= 0 ? 0 : s2 > 1e-12 ? Math.min(p.f, damp * dc / s2) : p.f;
        if (df > 0) { addFlow(p.links, -df); addFlow(b.links, df); p.f -= df; b.f += df; }
        p.c = pathCost(p.links); b.c = pathCost(b.links);
      }
      // routes left without flow stay as options (a later sweep may need them)
    }
  }

  // process `count` origins (round robin); a full round ends a sweep and sets the gap
  function step(count = 1) {
    for (let i = 0; i < count && origins.length; i++) {
      relax(origins[cursor]);
      if (++cursor >= origins.length) {
        cursor = 0; S.sweeps++;
        S.tstt = S.accT; S.sptt = S.accS;
        S.gap = S.accT > 0 ? Math.max(0, (S.accT - S.accS) / S.accT) : 0;
        S.accT = 0; S.accS = 0;
      }
    }
    return S.gap;
  }
  // exact relative gap under the current flows (a tree from every origin; for tests and debug)
  function evaluate() {
    let T = 0, Sp = 0;
    for (const o of origins) {
      ws = dijkstra(G, o, cost, ws);
      for (const od of byOrigin.get(o)) { for (const p of od.paths) T += p.f * pathCost(p.links); Sp += od.q * ws.dist[od.d]; }
    }
    return T > 0 ? Math.max(0, (T - Sp) / T) : 0;
  }
  // total travel time (people x seconds a minute) and each link's flow / cost
  const total = () => { let s = 0; for (let l = 0; l < G.m; l++) s += flow[l] * cost[l]; return s; };
  return { setDemand, step, evaluate, total, flow, cost, stats: S, get ods() { return ods; }, get origins() { return origins; } };
}

// life-yield.js: who gives way, as a game. Pure (no three.js); tested in tests/life.test.mjs.
//
// Two road users reach the same spot (a vehicle and students crossing, or two vehicles at a junction). Each can Go
// or Yield: a 2x2 game of chicken. Costs are in person-seconds:
//   both go          C (a collision: never worth it)
//   i goes, j yields i pays R_i (the penalty for taking a right of way it doesn't have), j pays Y_j (its wait)
//   both yield       each pays its wait Y plus a moment of hesitation h
// Y_i = people_i x (time until the other has cleared + impatience x the time already waited) + a vehicle's cost of
// stopping (more for a bus; beyond 6 m/s2 of braking it can't stop: Y = C). Pure equilibria are found exactly; when
// both "i goes" and "j goes" are equilibria (the usual chicken), the risk-dominant one is chosen (Harsanyi and
// Selten: the larger product of the two players' losses from deviating), and an exact tie falls to the right of
// way, then the earlier arrival, then the lower id. Exactly one player goes, so no one deadlocks; impatience grows
// with waiting, so a long wait always wins in the end (no starvation).
//
// Right of way (Motor Vehicles (Driving) Regulations 2017 as recalled, text not fetched: give way to pedestrians on
// a pedestrian crossing; from a minor road give way to the main road; at an unregulated junction give way to traffic
// approaching from the right). On campus the zebras are by the main blocks (details.js); elsewhere vehicles keep the
// right of way but a crowd or a long-waiting group crosses anyway.
//
//   resolve(a, b)          -> { go: 'a' | 'b', ne: ['a'|'b'|'none'...], why } for players { id, n, wait, waited,
//                             stop, row (1 holds the right of way), eta }
//   pedPlayer / vehPlayer  build players from the scene's numbers
//   junctionOrder(list)    one go-ahead per junction: a knockout of pairwise games in arrival order

export const C = 1e5, H = 1, IMPATIENCE = 0.9, ROW_PENALTY = 20;

// cost to player i of yielding (the other goes)
export const yieldCost = p => p.n * (p.wait + IMPATIENCE * (p.waited || 0)) + (p.stop || 0);
// cost to player i of going while the other yields
// (sublinear in the group: a crowd feels safer taking the road, n^0.3)
export const goCost = (p, other) => (p.row > 0 || !(other.row > 0) ? 0 : ROW_PENALTY * Math.pow(p.n, 0.3));

// the cost matrices: [i strategy][j strategy], 0 go, 1 yield
export function matrix(a, b) {
  const Ya = Math.min(C * 0.9, yieldCost(a)), Yb = Math.min(C * 0.9, yieldCost(b)), Ga = goCost(a, b), Gb = goCost(b, a);
  const A = [[C, Ga], [Ya, Ya + H * a.n]], B = [[C, Yb], [Gb, Yb + H * b.n]]; // A[ia][ib] cost to a, B[ia][ib] cost to b
  return { A, B };
}

export function resolve(a, b) {
  const { A, B } = matrix(a, b), ne = [];
  // pure equilibria: neither player can lower its cost alone
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) if (A[i][j] <= A[1 - i][j] && B[i][j] <= B[i][1 - j]) ne.push(i * 2 + j);
  const aGoes = ne.includes(1), bGoes = ne.includes(2); // (go, yield) and (yield, go)
  let go, why;
  if (aGoes && !bGoes) { go = 'a'; why = 'unique'; }
  else if (bGoes && !aGoes) { go = 'b'; why = 'unique'; }
  else {
    // chicken (both) or no pure equilibrium with one goer: risk dominance, then the tie-breaks
    const la = (A[1][1] - A[0][1]) * (B[0][0] - B[0][1]); // a goes: a's loss if it yields instead x b's loss if it goes instead
    const lb = (B[1][1] - B[1][0]) * (A[0][0] - A[1][0]);
    const eps = 1e-9 * (Math.abs(la) + Math.abs(lb) + 1);
    if (la > lb + eps) { go = 'a'; why = 'risk'; }
    else if (lb > la + eps) { go = 'b'; why = 'risk'; }
    else if ((a.row > 0) !== (b.row > 0)) { go = a.row > 0 ? 'a' : 'b'; why = 'row'; }
    else if (Math.abs((a.eta ?? 0) - (b.eta ?? 0)) > 1e-6) { go = (a.eta ?? 0) < (b.eta ?? 0) ? 'a' : 'b'; why = 'first'; }
    else { go = String(a.id) <= String(b.id) ? 'a' : 'b'; why = 'id'; }
  }
  return { go, ne: ne.map(k => ['both', 'a', 'b', 'none'][k]), why };
}

// a vehicle's cost of stopping for the spot `dist` m ahead at speed v (m/s): a small cost for a gentle stop, rising
// with the braking it needs, infinite (C) past 6 m/s2; heavy vehicles count more (a bus wastes more to stop)
export function stopCost(v, dist, mass = 1) {
  const need = v * v / (2 * Math.max(0.05, dist));
  if (need > 6) return C;
  return mass * (2 + 3 * (need / 3) ** 2) * Math.min(1, v / 3);
}
// pedestrians: n people, crossing takes `cross` s, the vehicle reaches them in `eta` s and is `len` m long at v m/s
export function pedPlayer({ id = 'p', n = 1, cross = 5, waited = 0, row = 0, eta = 0, vehEta = 0, vehPass = 1 }) {
  return { id, n, wait: vehEta + vehPass, waited, row, eta, stop: 0, kind: 'ped', cross };
}
// vehicles: occupants n, speed v, distance to the spot, how long the others take to clear it, its mass factor
export function vehPlayer({ id = 'v', n = 1, v = 5, dist = 10, clear = 4, waited = 0, row = 0, mass = 1, eta }) {
  return { id, n, wait: clear, waited, row, eta: eta ?? dist / Math.max(0.5, v), stop: stopCost(v, dist, mass), kind: 'veh' };
}

// The right of way between two vehicles at a junction: on the wider (main) road first, else the one approaching from
// the other's right. ux, uz: each one's heading (+x east, +z south). Returns 1 when a has it, -1 when b has it, 0 none.
export function rowBetween(a, b) {
  if (Math.abs(a.w - b.w) > 1.5) return a.w > b.w ? 1 : -1;
  // a heading north (0, -1) meets b heading west (-1, 0): b comes from a's right, cross = -1, b has the right of way
  const cross = a.ux * b.uz - a.uz * b.ux;
  if (Math.abs(cross) < 0.3) return 0; // head-on or the same way: no rule
  return cross < 0 ? -1 : 1;
}

// One go-ahead at a junction: the candidates (players with eta) in arrival order, each the winner so far against the
// next; returns the winner's index. A fixed order of pairwise equilibria can't cycle (unlike "give way to the right"
// on its own, which deadlocks a four-way junction).
export function junctionOrder(list, game = resolve) {
  if (!list.length) return -1;
  const order = list.map((p, i) => i).sort((i, j) => (list[i].eta - list[j].eta) || (String(list[i].id) < String(list[j].id) ? -1 : 1));
  let w = order[0];
  for (let k = 1; k < order.length; k++) { const c = order[k]; if (game(list[w], list[c]).go === 'b') w = c; }
  return w;
}

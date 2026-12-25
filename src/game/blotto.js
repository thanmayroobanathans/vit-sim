// blotto.js: how the rival schools split their effort across the capture points. Pure: no three.js, no DOM.
//
// The game: every school has a budget of effort to spread over the points (a Colonel Blotto game). Each point is a
// lottery contest (Tullock / Friedman 1958): a school that puts x on a point where the others put O wins the share
// x / (x + O + eps) of that point's value; eps is the point's own inertia, so an empty point still takes some effort.
// With common values this "lottery Blotto" has a known equilibrium for any number of players and any budgets:
// everyone splits their budget in proportion to the points' values (Friedman 1958). The schools don't know it: they
// learn it, and keep adapting to what the others (and you) actually do, by one of two classic rules:
//   - multiplicative weights (MWU, exponentiated gradient): each point is an "expert"; weights grow with the payoff
//     gradient, so effort flows to valuable, lightly contested points and drains from crowded or worthless ones;
//   - fictitious play (FP): best-respond to the running average of everyone else's past efforts (exact water-filling).

export const EPS = 0.05;

const othersOf = (O, eps) => O.map(o => Math.max(o + eps, 1e-9));

// Total effort of everyone but school i at each point (allocs: array of arrays), plus extra (e.g. human presence).
export function othersTotal(allocs, i, extra = null) {
  const n = allocs[0]?.length ?? extra?.length ?? 0, O = new Array(n).fill(0);
  allocs.forEach((a, k) => { if (k !== i) for (let j = 0; j < n; j++) O[j] += a[j]; });
  if (extra) for (let j = 0; j < n; j++) O[j] += extra[j] || 0;
  return O;
}

// Expected value won: sum_j v_j x_j / (x_j + O_j + eps)
export function payoff(x, O, values, eps = EPS) {
  const Oe = othersOf(O, eps);
  let s = 0; for (let j = 0; j < x.length; j++) s += values[j] * x[j] / (x[j] + Oe[j]);
  return s;
}

// d payoff / d x_j = v_j (O_j + eps) / (x_j + O_j + eps)^2: the marginal value of one more unit of effort at j
export function gradient(x, O, values, eps = EPS) {
  const Oe = othersOf(O, eps);
  return x.map((xj, j) => values[j] * Oe[j] / (xj + Oe[j]) ** 2);
}

// Exact best response to the others' efforts O (water-filling): x_j = max(0, s sqrt(v_j O_j) - O_j), with s set so
// the budget is spent. Concave payoff, so this is the unique maximiser.
export function bestResponse(O, values, budget, eps = EPS) {
  const Oe = othersOf(O, eps), r = Oe.map((o, j) => Math.sqrt(Math.max(values[j], 0) * o));
  const spend = s => r.reduce((a, rj, j) => a + Math.max(0, s * rj - Oe[j]), 0);
  let lo = 0, hi = 1;
  if (!r.some(v => v > 0)) return values.map(() => budget / values.length);
  while (spend(hi) < budget) hi *= 2;
  for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (spend(m) < budget) lo = m; else hi = m; }
  const x = r.map((rj, j) => Math.max(0, hi * rj - Oe[j])), t = x.reduce((a, b) => a + b, 0) || 1;
  return x.map(v => v * budget / t);
}

// One multiplicative-weights step for one school. w: weights (sum 1), returns { w, x }. eta: learning rate on the
// gradient normalised by its largest entry (scale-free); gamma: a floor of exploration spread over every point.
export function mwuStep(w, O, values, { budget = 1, eta = 0.35, gamma = 0, eps = EPS } = {}) {
  const n = w.length, x0 = w.map(v => budget * ((1 - gamma) * v + gamma / n));
  const g = gradient(x0, O, values, eps), gmax = Math.max(...g) || 1;
  let w2 = w.map((v, j) => Math.max(v, 1e-12) * Math.exp(eta * (g[j] / gmax - 1)));
  const t = w2.reduce((a, b) => a + b, 0); w2 = w2.map(v => v / t);
  return { w: w2, x: w2.map(v => budget * ((1 - gamma) * v + gamma / n)) };
}

// Fictitious play: fold the others' latest efforts into a running average (alpha 1/(n+1) is classic FP; a floor on
// alpha weights recent play more, for a live game where you move around), then best-respond to that average.
export function fpStep(obar, n, O, values, { budget = 1, alphaMin = 0, eps = EPS } = {}) {
  const a = Math.max(1 / (n + 1), alphaMin), avg = obar.map((v, j) => n === 0 ? O[j] : v + a * (O[j] - v));
  return { obar: avg, n: n + 1, x: bestResponse(avg, values, budget, eps) };
}

// Friedman's equilibrium: every budget split in proportion to value.
export function equilibrium(values, budget = 1) {
  const t = values.reduce((a, b) => a + b, 0) || 1;
  return values.map(v => budget * v / t);
}

// How much school i could gain by switching to its best response: 0 at a Nash equilibrium.
export function exploitability(x, O, values, budget, eps = EPS) {
  return payoff(bestResponse(O, values, budget, eps), O, values, eps) - payoff(x, O, values, eps);
}

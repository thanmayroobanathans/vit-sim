// capture.js: Campus Conquest's rules for one point. Pure and deterministic: the same pressures, dt and clock give
// the same result on every machine (so friends' games can be merged later).
//
// A point: { owner, cap, prog, t, by }. owner: the school holding it (null: neutral); cap: the school pushing to take
// it; prog 0..1 how far they got; t: when it last changed (ms, for last-writer-wins); by: the player id that wrote it.
// Pressure: each school's effort at the point (rival schools' Blotto allocations, plus 1 for every player standing
// in the ring). The leading school pushes at the speed of its lead over the runner-up, so a point you share with a
// rival's crowd takes longer, and a tie stalls it ("contested").

export const RING = 9;            // metres: stand inside to push for your school
export const CAPTURE_S = 6;       // seconds to take a neutral point alone with pressure 1 and no rivals
export const PLAYER_PRESSURE = 1; // one player in the ring
export const CONTESTED = 0.06;    // a second school above this pressure makes the point "contested"

export const freshPoint = () => ({ owner: null, cap: null, prog: 0, t: 0, by: '' });

// Leader, runner-up and margin of a pressure map { team: p }; ties go to the alphabetically first team (stable).
export function rank(press) {
  const e = Object.entries(press).filter(([, p]) => p > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return { lead: e[0]?.[0] ?? null, p1: e[0]?.[1] ?? 0, p2: e[1]?.[1] ?? 0, second: e[1]?.[0] ?? null };
}
export const contested = press => Object.values(press).filter(p => p > CONTESTED).length >= 2;

// Advance one point by dt seconds. Mutates pt; returns 'captured' when it changes hands, else null.
export function stepPoint(pt, press, dt, now = 0, by = '') {
  const { lead, p1, p2 } = rank(press), rate = (p1 - p2) * dt / CAPTURE_S;
  const before = pt.owner + '|' + pt.cap + '|' + pt.prog.toFixed(4);
  let ev = null;
  if (!lead) pt.prog = Math.max(0, pt.prog - dt / (CAPTURE_S * 4)); // nobody here: a half-taken point slowly recovers
  else if (lead === pt.owner) pt.prog = Math.max(0, pt.prog - rate); // defended
  else if (pt.cap && pt.cap !== lead) pt.prog = Math.max(0, pt.prog - rate); // another school first undoes their push
  else {
    pt.cap = lead; pt.prog += rate;
    if (pt.prog >= 1) { pt.owner = lead; pt.cap = null; pt.prog = 0; ev = 'captured'; }
  }
  if (pt.prog === 0 && pt.cap && pt.cap !== lead) pt.cap = null;
  if (pt.prog === 0 && pt.cap === pt.owner) pt.cap = null;
  if (pt.owner + '|' + pt.cap + '|' + pt.prog.toFixed(4) !== before) { pt.t = now; pt.by = by; }
  return ev;
}

// Last-writer-wins per point: the later t wins; equal t goes to the larger writer id (every client agrees).
export const newer = (a, b) => (b.t > a.t) || (b.t === a.t && String(b.by) > String(a.by));
export function mergePoints(local, remote) {
  let changed = false;
  for (const [id, r] of Object.entries(remote || {})) {
    if (!r || typeof r !== 'object' || !Number.isFinite(r.t)) continue;
    const l = local[id];
    if (!l || newer(l, r)) { local[id] = { owner: r.owner ?? null, cap: r.cap ?? null, prog: Math.min(1, Math.max(0, +r.prog || 0)), t: r.t, by: String(r.by ?? '') }; changed = true; }
  }
  return changed;
}

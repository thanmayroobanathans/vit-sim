// life-trips.js: who goes where, by the clock. Pure (no three.js); tested in tests/life.test.mjs.
//
// The classic four-step transport model, cut to campus size: trip generation (how many students leave each kind of
// place a minute, by hour and purpose), trip distribution (a singly constrained gravity model: an origin's trips split
// over destinations by attraction x exp(-distance / reach), keeping the strongest few), then assignment (life-game.js:
// the Wardrop equilibrium of the route choice).
//
// Class changes follow VIT's FFCS theory slots: 50-minute classes with 5-minute changes from 8:00, a lunch break
// 13:25-14:00, afternoon slots to 19:25 (the slot times are INFERRED from student timetables; they vary a little by
// semester). Library hours, sports times and the evening food-court rush are INFERRED too.
//
//   KINDS                 'hostel' | 'acad' | 'library' | 'food' | 'ground'
//   classChange(hour)     0..1, a bump around each change
//   purposes(hour)        [{ from, to, rate (trips a minute per unit of origin size) }]
//   distribute(places, hour, { top, scale })  -> [{ from: i, to: j, q (people a minute), purpose }]

import { lerpKeys, wrap } from './life-core.js';

export const KINDS = ['hostel', 'acad', 'library', 'food', 'ground'];

// class ends (h): the morning six theory slots, then the afternoon six
export const CHANGES = [8 + 50 / 60, 9 + 45 / 60, 10 + 40 / 60, 11 + 35 / 60, 12.5, 13 + 25 / 60,
  14 + 50 / 60, 15 + 45 / 60, 16 + 40 / 60, 17 + 35 / 60, 18.5, 19 + 25 / 60];
// students walk from about two minutes before a class ends to ten minutes after (slot ends are bell times)
export function classChange(hour) {
  const h = wrap(hour);
  let best = 0;
  for (const c of CHANGES) { const t = (h - c - 0.05) / 0.075; best = Math.max(best, Math.exp(-t * t)); }
  return best;
}

// trips a minute per 1000 units of origin size, by purpose; `pulse` multiplies the class-change bump in
const P = [
  // to class: the morning walk to the 8:00 slot, then smaller waves for later first classes and the afternoon
  { from: 'hostel', to: 'acad', keys: [[0, 0], [6.5, 0], [7.3, 4], [7.8, 24], [8.05, 5], [8.4, 0.8], [12.5, 0.8], [13.6, 6], [14.05, 1.5], [17, 0.3], [18, 0], [24, 0]], pulse: 2, reach: 900 },
  // between classes: the class-change waves between the blocks
  { from: 'acad', to: 'acad', keys: [[0, 0], [7.9, 0], [8.5, 0.2], [17.8, 0.2], [18.6, 0], [24, 0]], pulse: 26, reach: 500 },
  // lunch: to the food courts and back to the hostel messes, then back to the blocks before 14:00
  { from: 'acad', to: 'food', keys: [[0, 0], [8, 0], [10, 0.3], [12.3, 1.5], [13.4, 7], [13.8, 3], [14.2, 0.3], [17.4, 1], [18.6, 2], [19.5, 0.4], [21, 0], [24, 0]], pulse: 1.2, reach: 300 },
  { from: 'acad', to: 'hostel', keys: [[0, 0], [7.5, 0], [8.5, 0.15], [12.3, 1], [13.45, 9], [14, 0.6], [16.5, 0.8], [17.6, 5], [18.6, 8], [19.5, 3], [21, 0.3], [22, 0], [24, 0]], pulse: 1, reach: 900 },
  { from: 'food', to: 'acad', keys: [[0, 0], [7, 0], [8, 0.3], [13.6, 2.5], [14, 6], [14.2, 0.5], [18, 0.2], [19, 0], [24, 0]], pulse: 0.8, reach: 400 },
  // evenings: snacks and dinner at the food courts, the library, sports
  { from: 'hostel', to: 'food', keys: [[0, 0.15], [1.5, 0.05], [6, 0.05], [7.2, 0.8], [8.2, 0.3], [12.5, 0.4], [16.5, 0.6], [19.2, 2.2], [21, 1.6], [22.8, 0.7], [24, 0.15]], reach: 350 },
  { from: 'food', to: 'hostel', keys: [[0, 0.4], [1.5, 0.1], [6, 0.05], [8, 0.4], [13.8, 0.8], [17, 0.6], [20, 1.8], [22, 2.2], [23.3, 1.2], [24, 0.4]], reach: 600 },
  { from: 'acad', to: 'library', keys: [[0, 0], [8, 0], [9, 0.3], [16.5, 0.5], [17.6, 1.6], [19, 0.8], [20, 0], [24, 0]], pulse: 0.5, reach: 2000 },
  { from: 'hostel', to: 'library', keys: [[0, 0], [7, 0], [8, 0.2], [16, 0.3], [19, 0.9], [21, 0.3], [22, 0], [24, 0]], reach: 2000 },
  { from: 'library', to: 'hostel', keys: [[0, 0.1], [1, 0], [9, 0], [12, 1], [17, 1.5], [21, 4], [23, 5], [23.6, 1.5], [24, 0.1]], reach: 2000 },
  // grounds: the morning run, evening games
  { from: 'hostel', to: 'ground', keys: [[0, 0], [5.3, 0], [5.9, 1.2], [6.6, 0.6], [7.2, 0], [16, 0], [16.8, 1], [17.8, 1.4], [18.8, 0.2], [19.5, 0], [24, 0]], reach: 700 },
  { from: 'ground', to: 'hostel', keys: [[0, 0], [6.3, 0], [6.8, 6], [7.4, 1], [8, 0], [17.5, 0], [18.5, 6], [19.4, 3], [20, 0], [24, 0]], reach: 700 },
  { from: 'acad', to: 'ground', keys: [[0, 0], [16.5, 0], [17.6, 0.6], [18.4, 0.2], [19, 0], [24, 0]], reach: 700 },
];
export function purposes(hour) {
  const pulse = classChange(hour), out = [];
  for (const p of P) {
    const base = lerpKeys(p.keys, hour), rate = base + (p.pulse && base > 0 ? pulse * p.pulse : 0);
    if (rate > 1e-3) out.push({ from: p.from, to: p.to, rate, reach: p.reach });
  }
  return out;
}

// places: [{ kind, x, z, size }] (size: about the people it holds, e.g. floor area / 10). Returns origin-destination
// demands in people a minute: origin i makes size_i * rate / 1000 trips, split over the `top` strongest destinations
// j by size_j * exp(-d_ij / reach). scale multiplies everything (1: VIT's numbers).
export function distribute(places, hour, { top = 3, scale = 1, minQ = 0.05 } = {}) {
  const byKind = {};
  places.forEach((p, i) => { (byKind[p.kind] ||= []).push(i); });
  const out = [];
  for (const pu of purposes(hour)) {
    const O = byKind[pu.from] || [], D = byKind[pu.to] || [];
    if (!O.length || !D.length) continue;
    for (const i of O) {
      const a = places[i], gen = a.size * pu.rate / 1000 * scale;
      if (gen < minQ) continue;
      const w = [];
      for (const j of D) { if (j === i) continue; const b = places[j]; w.push([b.size * Math.exp(-Math.hypot(a.x - b.x, a.z - b.z) / pu.reach), j]); }
      w.sort((u, v) => v[0] - u[0]);
      const keep = w.slice(0, top), sum = keep.reduce((s, [v]) => s + v, 0);
      if (!(sum > 0)) continue;
      for (const [v, j] of keep) { const q = gen * v / sum; if (q >= minQ) out.push({ from: i, to: j, q, purpose: `${pu.from}>${pu.to}` }); }
    }
  }
  return out;
}
// total demand by purpose, people a minute
export function demandBy(ods) { const o = {}; for (const d of ods) o[d.purpose] = (o[d.purpose] || 0) + d.q; return o; }

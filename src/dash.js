// dash.js: Class Dash, a run between academic blocks before the bell. Pure logic (no DOM, no three.js) so node
// tests can drive it; main.js owns the HUD, the beacon and the sounds.
//
// A route is 3 classes in a row at different blocks, starting from wherever you stand. Each class's door is a
// spot just outside the building (main.js finds it with the same search fast travel uses). The bell gives you the
// straight-line distance x DETOUR at a brisk pace, plus a few seconds per class: tight on foot, easier on the bike.

export const BLOCKS = ['sjt', 'tt', 'mb', 'smv', 'gdn', 'mgb', 'prp', 'cdmm']; // slug prefixes (places.bySlug)
export const REACH = 9;        // metres from the door that count as arrived
export const DETOUR = 1.3;     // paths are longer than straight lines
export const PACE = { foot: 6.2, bike: 7.5 }; // m/s the timer expects (sprint is 9, the bike cruises at 7)
export const GRACE = 6;        // seconds per class

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

// Pick `legs` blocks: never the one you are standing at, no repeats, each leg 120 m or more where possible, and
// each next class one of the 2 nearest such blocks (so a run is a few minutes, not a tour of the whole campus).
// pool: [{ id, name, x, z }] (the doors); rand: () => [0, 1).
export function makeRoute(pool, start, rand, legs = 3) {
  const route = [];
  let at = start;
  for (let k = 0; k < legs; k++) {
    const left = pool.filter(p => !route.includes(p) && dist(p, at) > 25 && dist(p, start) > 25);
    if (!left.length) break;
    const far = left.filter(p => dist(p, at) >= 120), from = (far.length ? far : left).sort((a, b) => dist(a, at) - dist(b, at)).slice(0, 2);
    const next = from[Math.floor(rand() * from.length)];
    route.push(next); at = next;
  }
  return route;
}

// Seconds until the bell, rounded up to 5.
export function timeLimit(route, start, bike = false) {
  let d = 0, at = start;
  for (const p of route) { d += dist(at, p); at = p; }
  return Math.ceil((d * DETOUR / (bike ? PACE.bike : PACE.foot) + GRACE * route.length) / 5) * 5;
}

export const routeKey = route => route.map(p => p.id).join('>');
export const fmt = s => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${(s - m * 60).toFixed(1).padStart(4, '0')}`; };

// A run: call update(dt, pos) every frame; it returns the events of that frame.
//   'class'   reached a class that is not the last      'done'  reached the last class before the bell
//   'late'    the bell rang first (the run stops)        'warn'  ten seconds to the bell (once)
export function createRun(route, start, bike = false) {
  const run = { route, leg: 0, t: 0, limit: timeLimit(route, start, bike), over: false, late: false, splits: [] };
  let warned = false;
  run.update = (dt, pos) => {
    if (run.over) return [];
    const ev = [];
    run.t += dt;
    if (dist(pos, route[run.leg]) <= REACH) {
      run.splits.push(run.t);
      run.leg++;
      if (run.leg === route.length) { run.over = true; ev.push('done'); return ev; }
      ev.push('class');
    }
    if (!warned && run.limit - run.t <= 10) { warned = true; ev.push('warn'); }
    if (run.t >= run.limit) { run.over = true; run.late = true; ev.push('late'); }
    return ev;
  };
  run.target = () => route[Math.min(run.leg, route.length - 1)];
  run.left = () => run.limit - run.t;
  return run;
}

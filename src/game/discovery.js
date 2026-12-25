// discovery.js: "Discover VIT". Walk near a real spot to find it; achievements for exploring. Pure: no three.js, no
// DOM; the state is a plain JSON-safe object (it lives inside conquest.js getState().discovery and in localStorage).
import { ACHIEVEMENTS } from './spots.js';

export const TELEPORT = 40; // metres in one check: more than this is fast travel, not walking
export const KPD_WALK = 400; // metres of continuous walking or riding before reaching Katpadi Junction
export const PAD = 28; // metres from a footprint's edge that count as "at" it (walking past the front is enough)
export const isNight = hour => hour >= 19 || hour < 5.5;

export function freshDiscovery() {
  return { found: {}, ach: {}, stats: { walkM: 0, bikeM: 0, run: 0, night: 0, kpdWalk: 0, caps: 0 } };
}

// Make any loaded value a valid discovery state (old saves, hand-edited storage, a friend's state).
export function sanitizeDiscovery(D) {
  const f = freshDiscovery();
  if (!D || typeof D !== 'object') return f;
  const stamps = o => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => Number.isFinite(v)));
  f.found = stamps(D.found); f.ach = stamps(D.ach);
  for (const k of Object.keys(f.stats)) if (Number.isFinite(D.stats?.[k])) f.stats[k] = D.stats[k];
  return f;
}

// One check (main calls it about 4 times a second). pos {x, z}; ctx { hour, bike, moved (m since the last check),
// now }. Returns events: { type: 'spot', spot } and { type: 'ach', ach }. Mutates D.
export function checkDiscovery(D, spots, pos, { hour = 12, bike = false, moved = 0, now = Date.now() } = {}) {
  const ev = [];
  if (moved > TELEPORT) D.stats.run = 0; // fast travel: the walk to Katpadi starts again
  else if (moved > 0) { D.stats.run += moved; if (bike) D.stats.bikeM += moved; else D.stats.walkM += moved; }
  if (isNight(hour)) D.stats.night = Math.max(D.stats.night, 1);
  for (const s of spots) {
    if (D.found[s.id]) continue;
    if (!near(s, pos.x, pos.z)) continue;
    D.found[s.id] = now; ev.push({ type: 'spot', spot: s });
    if (s.id === 'katpadi' && D.stats.run >= KPD_WALK) D.stats.kpdWalk = 1;
  }
  ev.push(...checkAchievements(D, spots, now));
  return ev;
}

// Is (x, z) at spot s? Inside its footprint or within PAD of an edge; a point place: within its radius r.
export function near(s, x, z) {
  if (!s.ring) return (x - s.x) ** 2 + (z - s.z) ** 2 <= s.r * s.r;
  if ((x - s.x) ** 2 + (z - s.z) ** 2 > (s.r + PAD) ** 2 * 4) return false; // far: skip the polygon
  let inside = false, best = Infinity;
  for (let i = 0, j = s.ring.length - 1; i < s.ring.length; j = i++) {
    const [ax, az] = s.ring[j], [bx, bz] = s.ring[i];
    if ((bz > z) !== (az > z) && x < (ax - bx) * (z - bz) / (az - bz) + bx) inside = !inside;
    const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, (ax + t * dx - x) ** 2 + (az + t * dz - z) ** 2);
  }
  return inside || best <= PAD * PAD;
}

export function checkAchievements(D, spots, now = Date.now()) {
  const ev = [];
  for (const a of ACHIEVEMENTS) if (!D.ach[a.id] && a.test(D, spots)) { D.ach[a.id] = now; ev.push({ type: 'ach', ach: a }); }
  return ev;
}

// "A hostel · 420 m north-east": the hint for a spot not found yet.
export function hint(s, pos) {
  const dx = s.x - pos.x, dz = s.z - pos.z, d = Math.hypot(dx, dz);
  const dir = ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'][((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8];
  return near(s, pos.x, pos.z) ? 'right here' : `${d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`} ${dir}`;
}

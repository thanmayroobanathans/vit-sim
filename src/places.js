// places.js: every named place on campus, for banners, the map search and fast travel. Pure: no three.js.
//
// Sources: data.places (every OSM feature with a name or ref: id, kind, centre), building footprints and named areas
// (polygons, so "inside" is exact), and data/vit-names.json (official names by OSM id; `hide` drops places outside
// the campus outline). A polygon wins over a point; the smallest polygon wins (a court inside a sports ground).

const POINT_RADIUS = 14; // metres: how close counts as "at" a place mapped as a single point
const MERGE = 120;       // metres: namesakes closer than this are parts of one place (three Food Court halls)
const compass = (dx, dz) => ['east', 'south-east', 'south', 'south-west', 'west', 'north-west', 'north', 'north-east'][((Math.round(Math.atan2(dz, dx) / (Math.PI / 4)) % 8) + 8) % 8];

export const normalize = s => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
export const slug = s => normalize(s).replace(/ /g, '-');

function insideRings(rings, x, z) {
  let c = false;
  for (const r of rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
const toPts = f => { const p = []; for (let i = 0; i < f.length; i += 2) p.push([f[i], f[i + 1]]); return p; };
const ringArea = r => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a / 2); };
const pretty = kind => { const [k, v] = kind.split('='); return (v === 'yes' ? k : v).replace(/_/g, ' '); };

export function buildPlaces(data, names = {}) {
  const official = id => names[id] || {};
  const label = p => official(p.id).name || p.name || (p.ref ? `Gate ${p.ref}` : null);
  const buildings = new Map(data.buildings.map(b => [b.id, b]));
  const list = [];
  for (const p of data.places || []) {
    const o = official(p.id), name = label(p);
    if (o.hide || !name) continue;
    const b = buildings.get(p.id);
    list.push({ id: p.id, name, osmName: p.name || '', kind: pretty(p.kind), tier: o.tier || 3, x: p.x, z: p.z,
      rings: b ? b.rings.map(toPts) : null, search: normalize(`${name} ${p.name || ''} ${p.ref || ''}`) });
  }
  // named areas carry no id in the baked data: match them to their place by name for the polygon
  for (const a of data.areas || []) {
    if (!a.name || a.k === 'campus') continue;
    const rings = a.rings.map(toPts), hit = list.find(p => !p.rings && p.osmName === a.name && insideRings(rings, p.x, p.z));
    if (hit) hit.rings = rings;
  }
  for (const p of list) p.size = p.rings ? ringArea(p.rings[0]) : Infinity;
  // Same name twice: parts within MERGE m of a bigger namesake are one place (still "at" for banners, but listed once);
  // namesakes farther apart get a compass hint ("Food Court · north") so search results can be told apart.
  const shown = [];
  for (const p of [...list].sort((a, b) => b.size - a.size || a.id.localeCompare(b.id))) {
    const whole = shown.find(q => q.name === p.name && Math.hypot(q.x - p.x, q.z - p.z) < MERGE);
    if (whole) p.part = whole; else shown.push(p);
  }
  const byName = Map.groupBy ? Map.groupBy(shown, p => p.name) : shown.reduce((m, p) => m.set(p.name, [...(m.get(p.name) || []), p]), new Map());
  for (const group of byName.values()) if (group.length > 1) {
    const mx = group.reduce((s, p) => s + p.x, 0) / group.length, mz = group.reduce((s, p) => s + p.z, 0) / group.length;
    for (const p of group) p.name = `${p.name} · ${compass(p.x - mx, p.z - mz)}`;
  }
  for (const p of list) if (p.part) p.name = p.part.name;
  const labels = list.filter(p => !p.part).sort((a, b) => a.tier - b.tier);
  const polys = list.filter(p => p.rings).sort((a, b) => a.size - b.size), points = list.filter(p => !p.rings);

  // The place under (x, z): the smallest polygon containing it, else the nearest point place within POINT_RADIUS.
  function at(x, z) {
    for (const p of polys) if (insideRings(p.rings, x, z)) return p;
    let best = null, bd = POINT_RADIUS * POINT_RADIUS;
    for (const p of points) { const d = (p.x - x) ** 2 + (p.z - z) ** 2; if (d < bd) { bd = d; best = p; } }
    return best;
  }

  // Search: every word of the query must start a word in the name (so "sjt" and "silver jub" both work).
  // Ranked: whole-name prefix, then tier, then name.
  function search(q, limit = 40) {
    const words = normalize(q).split(' ').filter(Boolean);
    const hits = words.length ? labels.filter(p => words.every(w => p.search.split(' ').some(t => t.startsWith(w)))) : [...labels];
    const lead = normalize(q);
    return hits.sort((a, b) => (normalize(b.name).startsWith(lead) - normalize(a.name).startsWith(lead)) || a.tier - b.tier || a.name.localeCompare(b.name)).slice(0, limit);
  }

  const bySlug = s => labels.find(p => slug(p.name) === s) || labels.find(p => slug(p.name).startsWith(s));
  return { list, labels, at, search, bySlug };
}

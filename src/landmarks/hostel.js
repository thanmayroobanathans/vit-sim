// landmarks/hostel.js: VIT Vellore's hostel blocks, the men's (MH A-T, north campus: A-J round the MH courts and
// pool, K-T east of them) and the ladies' (LH, round VIT Lake), from ONE parametric builder. Each block keeps its
// OSM footprint (every ring, courtyards included) and its OSM height; the storey count comes from OSM levels, press
// releases or the photos; the facade comes from a "family" matched to the official photos on vit.ac.in/campuslife/
// hostels (see HOSTELS below for which photo drove which block, and the report for what is inferred).
//
// The shared vocabulary, from those photos: cream / peach / tan walls; small deep-set windows in columns; proud piers
// and recessed coloured bays (M, N: photos 002, 005, 011, 063); brick-red piers and bands every few floors with
// balcony rails and a roof pergola (Q: 012); white and tan stripes on the G+18 R tower (005); window pairs with
// projecting boxes, chajja ledges and arched parapet gables (F Ramanujan: 015); framed windows and a name fascia on
// round columns (C Tagore: 013); chajja bands and fins (014); X-plan arms with deep floor fins and a steel
// porte-cochere (H, J: 016); round glazed drums (Mother Teresa / Jhansi Rani: 009); grey and gold cladding, a glass
// stair tower and a curved canopy (Suu Kyi: 010); white towers with scattered windows and a glazed balcony stack
// (LH G, H: 000, 004); and on every roof stair/lift rooms, water tanks, masts or solar water heaters (017).
//
// Geometry: plain triangles written straight into one buffer, coloured per vertex, flat normals, the shared landmark
// material. Two levels of detail in a THREE.LOD (both one draw call): near = recessed windows with reveals, hoods,
// balconies, rails, lettering; far (beyond LOD_FAR m) = the same massing with flush windows. The near level drops
// detail step by step until it fits NEAR_BUDGET triangles.
//
// Doors: the game's walk-in interiors (interiors.js / plan.js) cut a dark doorway at fixed points of each footprint.
// This builder asks plan.js for the same points and keeps them clear: no window, pier, fin, chajja or cladding in
// front of a doorway below DOOR_CLEAR m, and the porte-cochere (when the block has one) stands over one of them.
import { makePlan } from '../plan.js';

export const NEAR_BUDGET = 16000, LOD_FAR = 260, DOOR_CLEAR = 3.0, DOOR_HALF = 1.7;

// ---------------------------------------------------------------- pure helpers (tests/hostel.test.mjs)
export function hash01(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) / 4294967296; }
export function rng(seed) { // mulberry32
  let a = Math.floor(seed * 4294967296) | 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// A 5x7 capital font for the names on the blocks (each row: '#' = on).
const GLYPHS = {
  A: '.###.|#...#|#...#|#####|#...#|#...#|#...#', B: '####.|#...#|#...#|####.|#...#|#...#|####.', C: '.###.|#...#|#....|#....|#....|#...#|.###.',
  D: '####.|#...#|#...#|#...#|#...#|#...#|####.', E: '#####|#....|#....|####.|#....|#....|#####', F: '#####|#....|#....|####.|#....|#....|#....',
  G: '.###.|#...#|#....|#.###|#...#|#...#|.####', H: '#...#|#...#|#...#|#####|#...#|#...#|#...#', I: '.###.|..#..|..#..|..#..|..#..|..#..|.###.',
  J: '..###|...#.|...#.|...#.|...#.|#..#.|.##..', K: '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#', L: '#....|#....|#....|#....|#....|#....|#####',
  M: '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#', N: '#...#|#...#|##..#|#.#.#|#..##|#...#|#...#', O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
  P: '####.|#...#|#...#|####.|#....|#....|#....', Q: '.###.|#...#|#...#|#...#|#.#.#|#..#.|.##.#', R: '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  S: '.####|#....|#....|.###.|....#|....#|####.', T: '#####|..#..|..#..|..#..|..#..|..#..|..#..', U: '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
  V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..', W: '#...#|#...#|#...#|#.#.#|#.#.#|#.#.#|.#.#.', X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..', Z: '#####|....#|...#.|..#..|.#...|#....|#####', '.': '.....|.....|.....|.....|.....|.##..|.##..',
  '-': '.....|.....|.....|.###.|.....|.....|.....',
};
// Horizontal runs of lit pixels: { runs: [[x0, x1, row]], width } in font pixels, row 0 at the top; 6 px a letter, 3 a space.
export function glyphRuns(text) {
  const runs = []; let x = 0;
  for (const ch of String(text).toUpperCase()) {
    const g = GLYPHS[ch];
    if (!g) { x += 3; continue; }
    g.split('|').forEach((row, r) => { let s = -1; for (let i = 0; i <= 5; i++) { const on = row[i] === '#'; if (on && s < 0) s = i; if (!on && s >= 0) { runs.push([x + s, x + i, r]); s = -1; } } });
    x += 6;
  }
  return { runs, width: Math.max(0, x - 1) };
}

const signedArea = r => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
export function insidePoly(r, x, z) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [ax, az] = r[i], [bx, bz] = r[j]; if ((az > z) !== (bz > z) && x < (bx - ax) * (z - az) / (bz - az) + ax) c = !c; }
  return c;
}
export const insideRings = (rings, x, z) => insidePoly(rings[0], x, z) && !rings.slice(1).some(h => insidePoly(h, x, z));

// One ring's edges with outward (into the air) normals, mitred vertex offsets, and which edges trace a curve
// (runs of 3+ short edges turning gently: the round towers and bowed fronts in the footprints).
export function analyseRing(r, hole) {
  const n = r.length, sg = (hole ? -1 : 1) * (Math.sign(signedArea(r)) || 1);
  const E = r.map((p, i) => {
    const q = r[(i + 1) % n], dx = q[0] - p[0], dz = q[1] - p[1], L = Math.hypot(dx, dz) || 1e-6;
    return { i, a: p, b: q, L, t: [dx / L, dz / L], n: [sg * dz / L, -sg * dx / L] };
  });
  const off = (i, d) => {
    const a = E[(i - 1 + n) % n].n, b = E[i].n; let mx = a[0] + b[0], mz = a[1] + b[1]; const ml = Math.hypot(mx, mz);
    if (ml < 1e-3) return [r[i][0] + b[0] * d, r[i][1] + b[1] * d];
    mx /= ml; mz /= ml; const k = d / Math.max(0.35, mx * b[0] + mz * b[1]);
    return [r[i][0] + mx * k, r[i][1] + mz * k];
  };
  const turn = i => { const e0 = E[(i - 1 + n) % n], e1 = E[i]; return Math.acos(Math.max(-1, Math.min(1, e0.t[0] * e1.t[0] + e0.t[1] * e1.t[1]))) * 180 / Math.PI; };
  const cand = E.map((e, i) => e.L < 4.5 && turn(i) > 2 && turn(i) < 50 && turn((i + 1) % n) > 2 && turn((i + 1) % n) < 50);
  const curve = cand.map(() => false);
  if (cand.every(Boolean)) curve.fill(true);
  else {
    const start = cand.findIndex(c => !c);
    for (let k = 1, run = []; k <= n; k++) {
      const i = (start + k) % n;
      if (cand[i]) run.push(i);
      if (!cand[i] || k === n) { if (run.length >= 3) for (const j of run) curve[j] = true; run = []; }
    }
  }
  return { r, n, E, off, curve, hole, sg };
}

// Storeys: the block's own count, else OSM levels, else ~3.25 m a floor.
export const storeys = (h, spec = {}) => spec.n || spec.lv || Math.max(1, Math.round((h - 1.2) / 3.25));

// ---------------------------------------------------------------- the families (colours sRGB, from the photos)
const FAM = {
  // M, N (002, 005, 011, 063): peach recessed bays between proud cream piers, small deep-set windows with ledges,
  // stacked terrace balconies, name in dark letters along the top, telecom masts, dark granite round the entrance,
  // a flat concrete porte-cochere on square piers.
  qmi: { wall: '#e9c2a3', pier: '#f1e5d1', trim: '#f2e9da', plinth: '#857a6f', clad: '#4a4643', canopy: '#e6ded0', col: '#efe7da',
    win: { w: 1.05, h: 1.35, sill: 0.95, pitch: 2.6, rec: 0.32, hood: 'ledge' }, piers: { every: 2, w: 1.25, d: 0.45 }, cornerPiers: 1.6,
    balc: { every: 3, from: 3, frac: [0.36, 0.64], depth: 1.3, w: 3.4 }, sign: 'top', plaque: true, entrance: 'slab', masts: 3, tanks: 2 },
  // Q (012, 005 middle): tan walls, brick-red piers and a red band with a balcony rail every fourth floor, thin white
  // floor lines, a pergola round the roof, a porte-cochere on white round columns.
  banded: { wall: '#e6d2ae', pier: '#93473a', band: '#93473a', line: '#f3eee3', trim: '#93473a', plinth: '#7d6e62', canopy: '#efe9dd', col: '#f4f0e8',
    win: { w: 1.0, h: 1.4, sill: 0.95, pitch: 3.3, rec: 0.28, hood: 'none', pair: 1.3 }, piers: { every: 2, w: 1.0, d: 0.35 }, cornerPiers: 1.0,
    bandEvery: 4, lines: true, pergola: true, sign: 'porch', entrance: 'columns', masts: 1, tanks: 2 },
  // R (005 left; G+18 per the 2023 press): white tower, tan stripes between the window columns, pale blue spandrel
  // panels up the middle bay of each face, a brown crown.
  stripe: { wall: '#f1eee8', pier: '#d7b18d', panel: '#a9c4d8', trim: '#9e6f58', plinth: '#857a6f', canopy: '#e8e3da', col: '#f1eee8',
    win: { w: 1.15, h: 1.4, sill: 0.95, pitch: 2.5, rec: 0.25, hood: 'none' }, piers: { every: 1, w: 0.7, d: 0.25 }, cornerPiers: 1.2,
    panels: true, sign: 'top', entrance: 'slab', masts: 2, tanks: 2, solar: true },
  // LH G, H and the new MH S, T (000, 004): white and pale grey, tall narrow windows scattered floor by floor, one
  // glazed balcony stack with coloured fins, big plant rooms, solar water heaters and steel tanks on the roof (017).
  modern: { wall: '#efeee9', pier: '#dcdcd6', trim: '#e4e3de', plinth: '#9a958c', canopy: '#d9d8d2', col: '#e9e8e2', bay: '#5f666b',
    fins: ['#e07a3c', '#76ae4e', '#d9638c', '#8a73c2', '#e8c24a'],
    win: { w: 0.85, h: 1.8, sill: 0.7, pitch: 1.9, rec: 0.25, hood: 'none' }, scatter: true, glassBay: true, cornerPiers: 0,
    entrance: 'slab', tanks: 1, solar: true, steelTanks: 2 },
  // F Ramanujan, G Socrates (015): a proud column every bay, a chajja ledge with a raised segmental lip over each
  // bay, a window pair with a projecting box between, arched gables along the parapet, an arched entrance portal.
  box: { wall: '#efe5d1', pier: '#f3ebdb', trim: '#f3ebdb', plinth: '#8a8072', boxc: '#e8dcc4', jali: '#9c4e3d', canopy: '#efe7d6', col: '#f3ebdb',
    win: { w: 0.85, h: 1.15, sill: 1.0, pitch: 3.5, rec: 0, hood: 'box', pair: 1.15 }, piers: { every: 1, w: 0.42, d: 0.32 }, cornerPiers: 0.6,
    chajja: { d: 0.55, t: 0.16 }, sign: 'porch', entrance: 'arch', tanks: 2 },
  // C Tagore, E C.V. Raman (013): white, small windows, about half of them in a projecting C-frame, vents between,
  // a flat canopy with a deep name fascia on round columns.
  frame: { wall: '#f0ede5', trim: '#f4f1ea', plinth: '#8f877b', canopy: '#f2efe8', col: '#f2efe8',
    win: { w: 0.62, h: 1.25, sill: 1.0, pitch: 2.2, rec: 0.12, hood: 'frame', pair: 0.95 }, vents: true, cornerPiers: 0,
    sign: 'porch', entrance: 'fascia', tanks: 2, pipes: true },
  // the older 4-6 storey MH blocks (014): cream, window pairs under a continuous chajja every floor, slim fins
  // between bays, AC units under some windows, lettering along the top on B.
  chajja: { wall: '#ecdcbd', pier: '#f1e6d0', trim: '#f2e8d4', plinth: '#8a7d6c', canopy: '#efe6d4', col: '#efe6d4',
    win: { w: 0.95, h: 1.25, sill: 0.95, pitch: 3.3, rec: 0.25, hood: 'none', pair: 1.1 }, fins: { every: 1, w: 0.16, d: 0.55 }, cornerPiers: 0,
    chajja: { d: 0.6, t: 0.12 }, ac: 0.18, sign: 'porch', entrance: 'slab', tanks: 3, pipes: true },
  // MH H, J (016): X-plan arms; tan end faces with a deep fin every floor and small windows, pale grey sides with
  // window pairs and slit windows, a glass core over the crossing, a stainless steel porte-cochere.
  xblock: { wall: '#d6d2c9', endc: '#c8a37c', pier: '#d6d2c9', trim: '#cdb08e', plinth: '#857a6f', canopy: '#b9bab5', col: '#b4b5b0',
    win: { w: 0.95, h: 1.3, sill: 0.95, pitch: 2.9, rec: 0.28, hood: 'none', pair: 1.05 }, endFins: { d: 0.9, t: 0.22, max: 18 }, slits: true,
    cornerPiers: 0, glassCore: true, entrance: 'steel', tanks: 2 },
  // Mother Teresa, Jhansi Rani (009): beige textured walls, round glazed drums (a solid parapet band and a glass
  // ribbon each floor) at the round corners of the footprint, cantilevered balconies with solid fronts.
  round: { wall: '#ddd0b6', drum: '#d4c4a5', pier: '#e3d7c0', trim: '#d4c4a5', plinth: '#8a7e6e', canopy: '#e2d6bf', col: '#d9ccb2',
    win: { w: 1.0, h: 1.3, sill: 0.95, pitch: 3.0, rec: 0.3, hood: 'ledge' }, drums: true, cornerPiers: 0,
    balc: { every: 1, from: 1, frac: [0.2, 0.8], depth: 1.1, w: 2.6, solid: true }, entrance: 'slab', tanks: 2 },
  // Suu Kyi, Ida Scudder (010): white walls, rows of balconies with rails, a grey-clad stair tower with a glass
  // curtain wall framed in gold at the entrance, a curved grey canopy on two raking columns.
  suukyi: { wall: '#f0ede6', pier: '#e9e5dc', trim: '#e9e5dc', plinth: '#8f8a80', clad: '#857b6f', gold: '#c8a050', canopy: '#8e9190', col: '#55524e',
    win: { w: 1.25, h: 1.35, sill: 0.9, pitch: 3.2, rec: 0.3, hood: 'ledge' }, cornerPiers: 0, chajja: { d: 0.35, t: 0.12 },
    balc: { every: 1, from: 1, frac: [0.15, 0.3, 0.7, 0.85], depth: 1.0, w: 2.8 }, tower: true, sign: 'tower', entrance: 'curved', tanks: 2 },
};

// ---------------------------------------------------------------- the blocks
// fam: facade family; n: storeys; name: lettering; letter: the blue block plaque; entry: which doorway gets the
// porte-cochere ('n' | 's' | 'e' | 'w', default the one facing south). photo: the vit.ac.in photo it follows.
export const HOSTELS = {
  // men's hostels, west cluster (north of the academic core; the MH courts, pool and indoor stadium among them)
  r21239227: { fam: 'chajja', n: 5, name: 'ALBERT EINSTEIN BLOCK', letter: 'A' },
  w1117413508: { fam: 'chajja', n: 4, name: 'SWAMI VIVEKANANDA BLOCK', top: 'VELLORE INSTITUTE OF TECHNOLOGY', letter: 'B', photo: '014 (likely)' },
  w741164860: { fam: 'chajja', n: 4, name: 'B ANNEX' },
  r21239226: { fam: 'frame', n: 5, name: 'RABINDRANATH TAGORE BLOCK', letter: 'C', photo: '013' },
  r21358623: { fam: 'chajja', n: 5, name: 'NELSON MANDELA BLOCK', letter: 'D', tone: '#eed8bf' },
  w556539018: { fam: 'chajja', n: 4, name: 'D ANNEX', tone: '#eed8bf' },
  r21358622: { fam: 'frame', n: 6, name: 'SIR C.V. RAMAN BLOCK', letter: 'E' },
  w556539007: { fam: 'box', n: 6, name: 'RAMANUJAN BLOCK', letter: 'F', arches: true, photo: '015' },
  r21358621: { fam: 'box', n: 7, name: 'SOCRATES BLOCK', letter: 'G' },
  w556538998: { fam: 'xblock', n: 11, name: 'H BLOCK', letter: 'H', photo: '016 (H or J)' },
  w556538997: { fam: 'xblock', n: 11, name: 'JOHN F KENNEDY BLOCK', letter: 'J', photo: '016 (H or J)' },
  w556539010: { fam: 'chajja', n: 4 }, // OSM dormitory without a name, in the MH west cluster
  w1117413509: { fam: 'chajja', n: 4 }, // ditto
  // men's hostels, east cluster
  r21136438: { fam: 'qmi', n: 11, name: 'DR. SARVEPALLI RADHAKRISHNAN BLOCK', letter: 'K', wall: '#dcb58f', pier: '#e8d5b8' },
  r21136436: { fam: 'qmi', n: 11, name: 'NETAJI SUBHAS CHANDRA BOSE BLOCK', letter: 'L', wall: '#dcb58f', pier: '#e8d5b8' },
  r21109571: { fam: 'qmi', n: 12, name: 'QUAID-E-MILLAT MUHAMMED ISMAIL BLOCK', letter: 'M', photo: '002, 005, 011, 063' },
  w1540238549: { fam: 'chajja', n: 3, name: 'M ANNEX', tone: '#e9c2a3' },
  r21109570: { fam: 'qmi', n: 12, name: 'CHARLES DARWIN BLOCK', letter: 'N' },
  w1539926098: { fam: 'chajja', n: 7, name: 'SARDAR PATEL BLOCK', letter: 'P', tone: '#ead1b3' },
  r21111598: { fam: 'banded', n: 14, name: 'VAJPAYEE BLOCK', letter: 'Q', photo: '012, 005' },
  r21116787: { fam: 'stripe', n: 19, name: 'MUTHAMIZH ARIGNAR KALAIGNAR M. KARUNANIDHI BLOCK', letter: 'R', photo: '005' },
  w1432256652: { fam: 'modern', n: 5, name: 'ABDUL KALAM BLOCK', letter: 'S' },
  w1432256651: { fam: 'modern', n: 5, name: 'JAGADISH CHANDRA BOSE BLOCK', letter: 'T' },
  // ladies' hostels: A, B, G, H, J south-west of VIT Lake by the main gate (on "Hostel Road"); the named blocks
  // north of the lake beside the women's indoor sports room
  r20992887: { fam: 'chajja', n: 8, letter: 'A', tone: '#efd9c4', lh: true },
  w370766286: { fam: 'chajja', n: 8, letter: 'B', tone: '#efd9c4', lh: true },
  w1095528323: { fam: 'modern', n: 18, letter: 'G', lh: true, photo: '000, 004' },
  w1095528324: { fam: 'modern', n: 18, letter: 'H', lh: true, photo: '000, 004, 017 (roof)' },
  w1557664366: { fam: 'modern', n: 4, letter: 'J', lh: true },
  r21161420: { fam: 'round', n: 5, name: 'MOTHER TERESA BLOCK', lh: true, photo: '009 (or Jhansi Rani)' },
  r21161419: { fam: 'round', n: 5, name: 'JHANSI RANI BLOCK', lh: true, photo: '009 (or Mother Teresa)' },
  r21145439: { fam: 'suukyi', n: 5, name: 'IDA SCUDDER BLOCK', lh: true },
  r21145440: { fam: 'suukyi', n: 5, name: 'SUU KYI BLOCK', lh: true, photo: '010' },
  r21145438: { fam: 'suukyi', n: 5, lh: true }, // OSM dormitory without a name, between Ida Scudder and Suu Kyi
};
export const HOSTEL_IDS = Object.keys(HOSTELS);

// ---------------------------------------------------------------- the builder
export default function hostel({ THREE, building, heightAt, palette, material, colliders = null }) {
  const spec = HOSTELS[building.id] || { fam: 'chajja' };
  const F = { ...FAM[spec.fam], ...spec }; F.win = { ...FAM[spec.fam].win, ...spec.win };
  if (spec.tone) F.wall = spec.tone;
  // OSM has no building tag on LH G, H, J and M Annex, so their walk-in ground floors were planned as classrooms:
  // these are hostels (vit.ac.in/campuslife/hostels), so plan them as hostel rooms.
  building.arch = 'hostel';

  const { rings, base, h: H } = building, top = base + H;
  const RS = rings.map((r, k) => Object.assign(analyseRing(r, k > 0), { k }));
  const outer = rings[0];
  let gmin = Infinity; // lowest ground along the outline: walls start below it
  for (let i = 0; i < outer.length; i++) { const p = outer[i], q = outer[(i + 1) % outer.length], m = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 4)); for (let k = 0; k < m; k++) gmin = Math.min(gmin, heightAt(p[0] + (q[0] - p[0]) * k / m, p[1] + (q[1] - p[1]) * k / m)); }
  const foot = Math.min(gmin, base) - 0.6;
  const PAR = F.pergola ? 1.2 : 1.1, roofY = top - PAR, N = storeys(H, F), FH = (roofY - base) / N;
  const seed = hash01(building.id);

  // the interiors' doorways (plan.js, same call as interiors.js; deep plans do not depend on the nearest path)
  let plan = null; try { plan = makePlan(rings, 'hostel'); } catch { plan = null; }
  const shallow = !plan || !plan.deep;
  const doors = [];
  if (plan && plan.deep) for (const [dx, dz] of plan.doors) {
    let best = null;
    for (const R of RS) for (const e of R.E) {
      const u = Math.max(0, Math.min(e.L, (dx - e.a[0]) * e.t[0] + (dz - e.a[1]) * e.t[1])), px = e.a[0] + e.t[0] * u, pz = e.a[1] + e.t[1] * u, d = Math.hypot(px - dx, pz - dz);
      if (!best || d < best.d) best = { d, R, e, s: u, x: px, z: pz };
    }
    if (best && best.d < 1.5) doors.push({ ...best, gy: heightAt(best.x, best.z) });
  }
  const doorsOn = (R, e) => doors.filter(d => d.R === R && d.e === e);
  const clearAt = (R, e, s0, s1) => { let y = -Infinity; for (const d of doorsOn(R, e)) if (s1 > d.s - DOOR_HALF && s0 < d.s + DOOR_HALF) y = Math.max(y, d.gy + DOOR_CLEAR); return y; };
  // the porte-cochere doorway: on the outer ring, facing the asked direction (default south)
  const want = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[F.entry || 's'];
  const entry = doors.filter(d => d.R.k === 0 && d.e.L >= 6).sort((a, b) => (b.e.n[0] * want[0] + b.e.n[1] * want[1]) - (a.e.n[0] * want[0] + a.e.n[1] * want[1]))[0] || null;

  // the main face: the entrance edge, else the longest outer edge
  const longest = RS[0].E.reduce((a, e) => (e.L > a.L ? e : a), RS[0].E[0]);
  const mainE = entry ? entry.e : longest;

  // roof furniture positions: stair rooms behind the doorways, a lift room at the middle
  const ang = plan ? plan.ang : Math.atan2(longest.t[1], longest.t[0]);
  const fits = (x, z, hu, hv, a, m = 0.9) => { const c = Math.cos(a), s = Math.sin(a); for (const [u, v] of [[-1, -1], [1, -1], [1, 1], [-1, 1], [0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) { const px = x + (u * (hu + m)) * c - (v * (hv + m)) * s, pz = z + (u * (hu + m)) * s + (v * (hv + m)) * c; if (!insideRings(rings, px, pz)) return false; } return true; };

  const posts = new Map(); // porte-cochere columns and portal piers for colliders.js, the same at every detail level
  function build(level) {
    const P = [], C = [];
    // detail steps: 1 courtyard windows painted flat, hood sides off; 2 no sills, hood tops off; 3 no hoods; 4 flush windows
    const near = level < 9, flat = level >= 4 || !near, holeFlat = level >= 1, noSill = level >= 2, noHood = level >= 3 || !near, hoodSides = level < 1, hoodTop = level < 2, pairOne = level >= 3;
    const cache = new Map(); const rgb = hex => { let c = cache.get(hex); if (!c) { const k = new THREE.Color(hex); c = [k.r, k.g, k.b]; cache.set(hex, c); } return c; };
    const GLASS = palette.glass;
    function tri3(a, b, c, col) { const k = rgb(col); P.push(...a, ...b, ...c); C.push(...k, ...k, ...k); }
    function quad(a, b, c, d, w, col) {
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
      const flip = (uy * vz - uz * vy) * w[0] + (uz * vx - ux * vz) * w[1] + (ux * vy - uy * vx) * w[2] < 0;
      if (flip) { tri3(a, c, b, col); tri3(a, d, c, col); } else { tri3(a, b, c, col); tri3(a, c, d, col); }
    }
    const at = (e, s, y, d) => [e.a[0] + e.t[0] * s + e.n[0] * d, y, e.a[1] + e.t[1] * s + e.n[1] * d];
    const N3 = e => [e.n[0], 0, e.n[1]], T3 = e => [e.t[0], 0, e.t[1]], neg = v => [-v[0], -v[1], -v[2]];
    // a box in an edge's frame: s along, y up, d out; o: { top, bottom, sides, back, front } (all default on but back)
    function ebox(e, s0, s1, y0, y1, d0, d1, col, o = {}) {
      if (s1 - s0 < 1e-3 || y1 - y0 < 1e-3 || d1 - d0 < 1e-3) return;
      const p = (s, y, d) => at(e, s, y, d);
      if (o.front !== false) quad(p(s0, y0, d1), p(s1, y0, d1), p(s1, y1, d1), p(s0, y1, d1), N3(e), col);
      if (o.top !== false) quad(p(s0, y1, d0), p(s1, y1, d0), p(s1, y1, d1), p(s0, y1, d1), [0, 1, 0], col);
      if (o.bottom !== false) quad(p(s0, y0, d0), p(s1, y0, d0), p(s1, y0, d1), p(s0, y0, d1), [0, -1, 0], col);
      if (o.sides !== false) { quad(p(s0, y0, d0), p(s0, y0, d1), p(s0, y1, d1), p(s0, y1, d0), neg(T3(e)), col); quad(p(s1, y0, d0), p(s1, y0, d1), p(s1, y1, d1), p(s1, y1, d0), T3(e), col); }
      if (o.back) quad(p(s0, y0, d0), p(s1, y0, d0), p(s1, y1, d0), p(s0, y1, d0), neg(N3(e)), col);
    }
    const frame = (x, z, a) => ({ a: [x, z], t: [Math.cos(a), Math.sin(a)], n: [-Math.sin(a), Math.cos(a)] });
    // a free box centred at (x, z), half sizes hu (along a) and hv, from y0 to y1
    function wbox(x, z, hu, hv, y0, y1, a, col, o = {}) { const f = frame(x, z, a); ebox(f, -hu, hu, y0, y1, -hv, hv, col, { back: true, ...o }); }
    function cyl(x, z, r, y0, y1, seg, col, caps = true) {
      for (let k = 0; k < seg; k++) {
        const a0 = k / seg * Math.PI * 2, a1 = (k + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
        const A = [x + Math.cos(a0) * r, z + Math.sin(a0) * r], B = [x + Math.cos(a1) * r, z + Math.sin(a1) * r];
        quad([A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], y1, B[1]], [A[0], y1, A[1]], [Math.cos(am), 0, Math.sin(am)], col);
        if (caps) { const t = [[x, y1, z], [A[0], y1, A[1]], [B[0], y1, B[1]]]; quad(t[0], t[1], t[2], t[2], [0, 1, 0], col); }
      }
    }
    // a horizontal cylinder along angle a (steel hot-water tanks)
    function hcyl(x, z, a, len, r, y, seg, col) {
      const c = Math.cos(a), s = Math.sin(a), px = -s, pz = c;
      for (let k = 0; k < seg; k++) {
        const a0 = k / seg * Math.PI * 2, a1 = (k + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
        const o = (an, l) => [x + c * l + px * Math.cos(an) * r, y + Math.sin(an) * r, z + s * l + pz * Math.cos(an) * r];
        quad(o(a0, -len / 2), o(a1, -len / 2), o(a1, len / 2), o(a0, len / 2), [px * Math.cos(am), Math.sin(am), pz * Math.cos(am)], col);
        for (const l of [-len / 2, len / 2]) { const ctr = [x + c * l, y, z + s * l], w = [c * Math.sign(l), 0, s * Math.sign(l)]; quad(ctr, o(a0, l), o(a1, l), o(a1, l), w, col); }
      }
    }
    // a mitred band round a ring (or some of its edges) from offset d0 to d1, y0 to y1; o: { edges(i), gaps(i), inner,
    // front, top, bottom }. Gaps (along-edge spans) leave doorways clear; where a run of edges ends it gets a cap.
    function band(R, d0, d1, y0, y1, col, o = {}) {
      const use = R.E.map(e => (o.edges ? o.edges(e.i) : true));
      for (const e of R.E) {
        if (!use[e.i] || e.L < 1e-3) continue;
        const i = e.i, j = (i + 1) % R.n, A0 = R.off(i, d0), B0 = R.off(j, d0), A1 = R.off(i, d1), B1 = R.off(j, d1);
        const g = (o.gaps ? o.gaps(R, e) : []).slice().sort((p, q) => p[0] - q[0]);
        const segs = []; let s = 0; for (const [g0, g1] of g) { if (g0 > s) segs.push([s, Math.min(g0, e.L)]); s = Math.max(s, g1); } if (s < e.L) segs.push([s, e.L]);
        const n3 = N3(e), lerp = (p, q, u) => [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u];
        for (const [s0, s1] of segs) {
          const u0 = s0 / e.L, u1 = s1 / e.L, a0 = lerp(A0, B0, u0), b0 = lerp(A0, B0, u1), a1 = lerp(A1, B1, u0), b1 = lerp(A1, B1, u1);
          const v = (p, y) => [p[0], y, p[1]];
          if (o.front !== false) quad(v(a1, y0), v(b1, y0), v(b1, y1), v(a1, y1), n3, col);
          if (o.top !== false) quad(v(a0, y1), v(b0, y1), v(b1, y1), v(a1, y1), [0, 1, 0], col);
          if (o.bottom !== false) quad(v(a0, y0), v(b0, y0), v(b1, y0), v(a1, y0), [0, -1, 0], col);
          if (o.inner) quad(v(a0, y0), v(b0, y0), v(b0, y1), v(a0, y1), neg(n3), col);
          const capA = s0 > 0 || !use[(i - 1 + R.n) % R.n], capB = s1 < e.L || !use[j];
          if (capA && o.front !== false) quad(v(a0, y0), v(a1, y0), v(a1, y1), v(a0, y1), neg(T3(e)), col);
          if (capB && o.front !== false) quad(v(b0, y0), v(b1, y0), v(b1, y1), v(b0, y1), T3(e), col);
        }
      }
    }
    const doorGaps = (R, e) => doorsOn(R, e).map(d => [d.s - DOOR_HALF, d.s + DOOR_HALF]);
    // lettering: flat pixel runs `d` proud of an edge's face, centred at s, bottom at y, letters hgt tall
    function text(e, s, y, hgt, d, str, col, maxW = Infinity) {
      if (!near || !str) return;
      const { runs, width } = glyphRuns(str); let px = hgt / 7; if (width * px > maxW) px = maxW / width;
      const dir = Math.sign(e.n[1] * e.t[0] - e.n[0] * e.t[1]) || 1; // reading direction (left to right, seen from outside) along t
      for (const [x0, x1, row] of runs) {
        const sa = s + dir * (x0 - width / 2) * px, sb = s + dir * (x1 - width / 2) * px, ya = y + (6 - row) * px;
        quad(at(e, Math.min(sa, sb), ya, d), at(e, Math.max(sa, sb), ya, d), at(e, Math.max(sa, sb), ya + px, d), at(e, Math.min(sa, sb), ya + px, d), N3(e), col);
      }
    }

    // ---- floors and windows, edge by edge
    const floorY = f => base + f * FH;
    const W = F.win, wh = Math.min(W.h, FH - W.sill - 0.35);
    const winY = f => { const ya = floorY(f) + (f === 0 ? Math.max(W.sill, 0.95) : W.sill); return [ya, ya + wh]; };
    const isEnd = e => F.endFins && e.L <= F.endFins.max;
    const wallOf = (R, e) => (isEnd(e) ? F.endc : F.wall);
    const rnd = rng(seed);
    const balcs = []; // [e, s, f] for the rail pass
    for (const R of RS) for (const e of R.E) {
      if (e.L < 0.05) continue;
      const drum = F.drums && R.curve[e.i], wcol = wallOf(R, e);
      const faceW = !R.curve[e.i] && e.L >= 2.6;
      const hf = R.hole && holeFlat, fl = flat || hf || W.rec === 0, rec = fl ? 0 : W.rec;
      // bays
      const pitch = isEnd(e) ? W.pitch * 0.8 : W.pitch;
      const nb = faceW ? Math.max(0, Math.floor((e.L - 1.4) / pitch)) : 0;
      const bc = k => e.L / 2 + (k - (nb - 1) / 2) * pitch;
      // proud vertical piers (pier spans, which windows avoid)
      const pierSpans = [];
      if (F.piers && nb > 1 && !R.hole) for (let k = 0; k < nb - 1; k++) if ((k + 1) % F.piers.every === 0) { const s = bc(k) + pitch / 2; pierSpans.push([s - F.piers.w / 2, s + F.piers.w / 2, F.piers.d, F.pier]); }
      if (F.fins && nb > 1 && !R.hole && !shallow) for (let k = 0; k < nb - 1; k++) if ((k + 1) % F.fins.every === 0) { const s = bc(k) + pitch / 2; pierSpans.push([s - F.fins.w / 2, s + F.fins.w / 2, F.fins.d, F.pier]); }
      if (F.cornerPiers && !R.hole && e.L > 6) { const w = F.cornerPiers; pierSpans.push([0, w, 0.3, F.pier || wcol], [e.L - w, e.L, 0.3, F.pier || wcol]); }
      // the glazed balcony stack of the modern family: one bay on the main face, 70 % along
      const bay = F.glassBay && e === longest ? (() => { const s = e.L * (0.3 + 0.4 * seed); return [s - 3.6, s + 3.6]; })() : null;
      // spans painted another colour on the solid strips: [s0, s1, y0, y1, hex]
      const paints = [];
      if (F.clad && F.entrance === 'slab' && entry && entry.e === e) paints.push([entry.s - 6, entry.s + 6, -Infinity, floorY(1) - 0.05, F.clad]);
      if (F.panels && nb >= 3 && !R.hole) { const k = Math.floor(nb / 2); paints.push([bc(k) - pitch / 2 + 0.36, bc(k) + pitch / 2 - 0.36, floorY(1), roofY, F.panel]); }
      if (F.jali && !R.hole && e.L < 45 && e.L > 8) paints.push([e.L / 2 - 2.2, e.L / 2 + 2.2, floorY(1), roofY - 0.4, F.jali]);
      const paintAt = (s0, s1, y0, y1, def) => { const sm = (s0 + s1) / 2, ym = (y0 + y1) / 2; for (const [a, b, c, d, hx] of paints) if (sm > a && sm < b && ym > c && ym < d) return hx; return def; };
      const cuts = [0, e.L]; for (const [a, b] of paints) cuts.push(Math.max(0, Math.min(e.L, a)), Math.max(0, Math.min(e.L, b))); if (bay) cuts.push(bay[0], bay[1]);
      const xs = [...new Set(cuts)].sort((a, b) => a - b);
      // solid strip from y0 to y1 across the whole edge (split where paints change colour)
      const solid = (y0, y1, col) => { if (y1 - y0 < 1e-3) return; for (let k = 0; k + 1 < xs.length; k++) { const s0 = xs[k], s1 = xs[k + 1]; if (s1 - s0 < 1e-3) continue; quad(at(e, s0, y0, 0), at(e, s1, y0, 0), at(e, s1, y1, 0), at(e, s0, y1, 0), N3(e), paintAt(s0, s1, y0, y1, col)); } };
      // window openings on floor f: [s0, s1]
      const openings = f => {
        const out = [];
        if (!nb) return out;
        for (let k = 0; k < nb; k++) {
          let c = bc(k);
          if (F.scatter && !R.hole) { const r = hash01(`${building.id}:${R.k}:${e.i}:${f}:${k}`); if (r < 0.18) continue; c += (r - 0.59) * 0.9; }
          const ww = isEnd(e) ? W.w * 0.8 : W.w;
          // a window pair; from detail step 3 one opening with a mullion standing in it (half the triangles)
          const list = W.pair && !isEnd(e) ? (pairOne ? [[c - W.pair / 2 - ww / 2, c + W.pair / 2 + ww / 2, (W.pair - ww) / 2]] : [[c - W.pair / 2 - ww / 2, c - W.pair / 2 + ww / 2], [c + W.pair / 2 - ww / 2, c + W.pair / 2 + ww / 2]]) : [[c - ww / 2, c + ww / 2]];
          for (const [s0, s1, mh] of list) {
            if (s0 < 0.45 || s1 > e.L - 0.45) continue;
            if (pierSpans.some(([a, b]) => s1 > a + 0.02 && s0 < b - 0.02)) continue;
            if (bay && f > 0 && s1 > bay[0] - 0.3 && s0 < bay[1] + 0.3) continue;
            if (f === 0 && clearAt(R, e, s0, s1) > -Infinity) continue;
            out.push(mh ? [s0, s1, mh] : [s0, s1]);
          }
        }
        return out;
      };
      // walls: plinth, then solid strips between the window strips, the parapet
      const strips = [];
      if (drum) { for (let f = 1; f < N; f++) strips.push([floorY(f) + 1.0, floorY(f + 1) - 0.1, null]); }
      else for (let f = 0; f < N; f++) { const o = openings(f); if (o.length) strips.push([...winY(f), o, f]); }
      let y = foot;
      solid(foot, base + 0.45, F.plinth); y = base + 0.45;
      for (const [ya, yb, o, f] of strips) {
        solid(y, ya, wcol); y = yb;
        if (!o) { quad(at(e, 0, ya, 0), at(e, e.L, ya, 0), at(e, e.L, yb, 0), at(e, 0, yb, 0), N3(e), GLASS); continue; } // drum glass ribbon
        if (!near || (R.hole && holeFlat)) { // far level (and courtyards when trimming): the wall strip whole, window pairs merged into one pane, proud
          solid(ya, yb, wcol);
          if (R.hole && !near) continue;
          const pd = near ? 0.06 : 0.2;
          const merged = []; for (const [s0, s1] of o) { const m = merged[merged.length - 1]; if (m && s0 - m[1] < 0.6) m[1] = s1; else merged.push([s0, s1]); }
          for (const [s0, s1] of merged) quad(at(e, s0, ya, pd), at(e, s1, ya, pd), at(e, s1, yb, pd), at(e, s0, yb, pd), N3(e), GLASS);
          continue;
        }
        let s = 0;
        for (const [s0, s1, mh] of o) {
          if (mh) { const m = (s0 + s1) / 2; quad(at(e, m - mh, ya, 0), at(e, m + mh, ya, 0), at(e, m + mh, yb, 0), at(e, m - mh, yb, 0), N3(e), wcol); }
          if (s0 > s) quad(at(e, s, ya, 0), at(e, s0, ya, 0), at(e, s0, yb, 0), at(e, s, yb, 0), N3(e), paintAt(s, s0, ya, yb, wcol));
          quad(at(e, s0, ya, -rec), at(e, s1, ya, -rec), at(e, s1, yb, -rec), at(e, s0, yb, -rec), N3(e), GLASS);
          if (rec > 0) {
            quad(at(e, s0, ya, 0), at(e, s0, ya, -rec), at(e, s0, yb, -rec), at(e, s0, yb, 0), T3(e), wcol);       // jambs
            quad(at(e, s1, ya, 0), at(e, s1, ya, -rec), at(e, s1, yb, -rec), at(e, s1, yb, 0), neg(T3(e)), wcol);
            quad(at(e, s0, yb, 0), at(e, s1, yb, 0), at(e, s1, yb, -rec), at(e, s0, yb, -rec), [0, -1, 0], wcol);  // head
            if (!noSill) quad(at(e, s0, ya, 0), at(e, s1, ya, 0), at(e, s1, ya, -rec), at(e, s0, ya, -rec), [0, 1, 0], F.trim); // sill
          }
          // hoods
          if (!noHood && !R.hole) {
            if (W.hood === 'ledge') ebox(e, s0 - 0.12, s1 + 0.12, yb + 0.02, yb + 0.13, 0, 0.36, F.trim, { sides: hoodSides, top: hoodTop });
            else if (W.hood === 'frame' && hash01(`${building.id}:fr:${e.i}:${f}:${Math.round(s0)}`) < 0.5) {
              ebox(e, s0 - 0.16, s1 + 0.16, yb + 0.02, yb + 0.18, 0, 0.5, F.trim);
              ebox(e, s0 - 0.16, s0 - 0.04, ya - 0.08, yb + 0.02, 0, 0.5, F.trim, { top: false });
              ebox(e, s1 + 0.04, s1 + 0.16, ya - 0.08, yb + 0.02, 0, 0.5, F.trim, { top: false });
            }
            if (F.ac && hash01(`${building.id}:ac:${e.i}:${f}:${Math.round(s0 * 3)}`) < F.ac) ebox(e, (s0 + s1) / 2 - 0.42, (s0 + s1) / 2 + 0.42, ya - 0.7, ya - 0.12, 0, 0.32, '#d9d6cf');
          }
          s = s1;
        }
        if (s < e.L) quad(at(e, s, ya, 0), at(e, e.L, ya, 0), at(e, e.L, yb, 0), at(e, s, yb, 0), N3(e), paintAt(s, e.L, ya, yb, wcol));
        // box family: one projecting box between each window pair, a vent under it (015)
        if (W.hood === 'box' && !noHood && !R.hole) for (let k = 0; k < nb; k++) {
          const c = bc(k); if (!o.some(([s0, s1]) => Math.abs((s0 + s1) / 2 - c) < W.pair)) continue;
          ebox(e, c - 0.52, c + 0.52, ya - 0.05, yb - 0.1, 0, 0.45, F.boxc);
          if (near) quad(at(e, c - 0.32, ya - 0.62, 0.05), at(e, c + 0.32, ya - 0.62, 0.05), at(e, c + 0.32, ya - 0.3, 0.05), at(e, c - 0.32, ya - 0.3, 0.05), N3(e), GLASS);
        }
        // vents and slit windows on the solid strip under the windows (013, 016)
        if ((F.vents || F.slits) && near && !R.hole) for (const [s0, s1] of o) {
          if (hash01(`${building.id}:v:${e.i}:${f}:${Math.round(s0 * 2)}`) > 0.45) continue;
          const c = (s0 + s1) / 2 + (F.slits ? 1.1 : 0), w = F.slits ? 0.7 : 0.34, y0 = ya - 0.72;
          if (c - w < 0.5 || c + w > e.L - 0.5 || f === 0) continue;
          quad(at(e, c - w, y0, 0.05), at(e, c + w, y0, 0.05), at(e, c + w, y0 + 0.28, 0.05), at(e, c - w, y0 + 0.28, 0.05), N3(e), GLASS);
        }
        // balconies (002 terraces, 009 solid fronts, 010 rows)
        if (F.balc && near && !R.hole && f >= F.balc.from && (f - F.balc.from) % F.balc.every === 0 && e.L > 14 && !isEnd(e)) {
          for (const fr of F.balc.frac) {
            const c = e.L * fr; if (pierSpans.some(([a, b]) => c + F.balc.w / 2 > a && c - F.balc.w / 2 < b)) continue;
            if (bay && c + F.balc.w / 2 > bay[0] && c - F.balc.w / 2 < bay[1]) continue;
            balcs.push([e, c, f]);
          }
        }
      }
      solid(y, roofY, wcol);
      solid(roofY, top, F.parapetCol || (R.hole ? wcol : F.trim === F.pier ? wcol : F.trim));
      // piers and fins (stand clear of a doorway below DOOR_CLEAR)
      for (const [s0, s1, d, col] of pierSpans) { const y0 = Math.max(foot, clearAt(R, e, s0, s1)); ebox(e, s0, s1, y0, top + 0.15, 0, d, col, { bottom: y0 > foot }); }
      // the glazed balcony stack: glass set back, a slab each floor, coloured fins at both sides (000, 004)
      if (bay) {
        quad(at(e, bay[0], floorY(1) - 0.25, 0.12), at(e, bay[1], floorY(1) - 0.25, 0.12), at(e, bay[1], roofY, 0.12), at(e, bay[0], roofY, 0.12), N3(e), GLASS); // from the first floor up: the ground floor stays wall (doorways)
        for (let f = 1; f <= N; f++) ebox(e, bay[0], bay[1], floorY(f) - 0.25, floorY(f) + 0.05, 0.12, 0.75, F.bay, { sides: true });
        for (let f = 1; f < N; f++) for (const [k, s] of [[0, bay[0]], [1, bay[1] - 0.35]]) ebox(e, s, s + 0.35, floorY(f) + 0.05, floorY(f + 1) - 0.25, 0.12, 0.7, F.fins[(f * 2 + k + Math.floor(seed * 5)) % F.fins.length]);
      }
    }

    // ---- horizontal bands round the rings
    for (const R of RS) {
      for (let f = 1; f < N; f++) {
        const yf = floorY(f);
        if (F.chajja) band(R, -0.02, F.chajja.d, winY(f)[1] + 0.12, winY(f)[1] + 0.12 + F.chajja.t, F.trim, { edges: i => !R.curve[i] });
        if (F.lines && near && R.k === 0) band(R, -0.02, 0.07, yf - 0.08, yf + 0.08, F.line);
        if (F.bandEvery && f % F.bandEvery === 0) band(R, -0.02, 0.3, yf - 0.4, yf + 0.3, F.band);
        if (F.endFins) band(R, -0.02, F.endFins.d, yf - 0.1, yf - 0.1 + F.endFins.t, F.endc, { edges: i => isEnd(R.E[i]) && !R.hole });
        if (F.drums) { band(R, -0.02, 0.32, yf - 0.1, yf + 1.0, F.drum, { edges: i => R.curve[i] }); }
      }
      // over the ground floor: only clear of the doorways (and nowhere on shallow plans, whose doorway depends on the path)
      if (F.chajja && !shallow) band(R, -0.02, F.chajja.d, Math.max(winY(0)[1] + 0.12, base + DOOR_CLEAR + 0.05), Math.max(winY(0)[1] + 0.12, base + DOOR_CLEAR + 0.05) + F.chajja.t, F.trim, { edges: i => !R.curve[i], gaps: doorGaps });
      if (F.drums) band(R, -0.02, 0.36, roofY - 0.2, top + 0.25, F.drum, { edges: i => R.curve[i], inner: false });
      // parapet: inner face and a coping with a small drip lip
      band(R, -0.25, 0.06, top - 0.12, top, F.trim === F.pier ? F.wall : F.trim, { inner: true });
      band(R, -0.25, -0.25, roofY, top - 0.12, F.wall, { inner: true, front: false, top: false, bottom: false });
    }
    // roof slab inside the parapets
    {
      const V = THREE.Vector2, rr = rings.map(r => r.map(([x, z]) => new V(x, z))), all = rr.flat();
      for (const f of THREE.ShapeUtils.triangulateShape(rr[0], rr.slice(1))) { const [a, b, c] = f.map(i => [all[i].x, roofY, all[i].y]); quad(a, b, c, c, [0, 1, 0], F.roof || '#bdb5a6'); }
    }

    // ---- balconies: slab, front (rail or solid), top rail
    for (const [e, c, f] of balcs) {
      const yf = floorY(f), w = F.balc.w / 2, dp = F.balc.depth;
      ebox(e, c - w, c + w, yf - 0.18, yf + 0.02, 0, dp, F.trim);
      if (F.balc.solid) ebox(e, c - w, c + w, yf + 0.02, yf + 1.0, dp - 0.12, dp, F.trim, { back: true, bottom: false });
      else {
        ebox(e, c - w, c + w, yf + 0.98, yf + 1.04, dp - 0.06, dp, '#5d5c58', { bottom: false });
        quad(at(e, c - w, yf + 0.02, dp - 0.03), at(e, c + w, yf + 0.02, dp - 0.03), at(e, c + w, yf + 0.98, dp - 0.03), at(e, c - w, yf + 0.98, dp - 0.03), N3(e), '#8a8984');
        for (const s of [c - w + 0.03, c + w - 0.03]) quad(at(e, s, yf + 0.02, 0), at(e, s, yf + 0.02, dp - 0.03), at(e, s, yf + 0.98, dp - 0.03), at(e, s, yf + 0.98, 0), s < c ? neg(T3(e)) : T3(e), '#8a8984');
      }
    }
    // the Q block's balcony rails along every red band, on the outer ring (012)
    if (F.bandEvery && near) for (let f = F.bandEvery; f < N; f += F.bandEvery) {
      const yf = floorY(f) + 0.3;
      band(RS[0], 0.24, 0.3, yf + 0.95, yf + 1.0, '#5d5c58');
      band(RS[0], 0.27, 0.27, yf, yf + 0.95, '#7f7d78', { top: false, bottom: false });
    }

    // ---- roof: pergola, arched gables, stair / lift rooms, tanks, masts, solar heaters
    const occupied = [];
    const roomAt = (x, z, hu, hv, a, hgt, col) => { wbox(x, z, hu, hv, roofY - 0.05, roofY + hgt, a, col); wbox(x, z, hu + 0.25, hv + 0.25, roofY + hgt, roofY + hgt + 0.18, a, F.trim); occupied.push([x, z, Math.hypot(hu, hv) + 0.6]); };
    const c0 = Math.cos(ang), s0 = Math.sin(ang);
    let cx = 0, cz = 0; for (const [x, z] of outer) { cx += x; cz += z; } cx /= outer.length; cz /= outer.length;
    const rooms = [];
    for (const d of doors.filter(d => d.R.k === 0)) { const x = d.x - d.e.n[0] * 7, z = d.z - d.e.n[1] * 7; if (fits(x, z, 2.6, 2.3, ang)) rooms.push([x, z, 2.6, 2.3, 3.2]); }
    if (fits(cx, cz, 2.4, 2.4, ang)) rooms.push([cx, cz, 2.4, 2.4, 3.6]); // the lift room
    if (!rooms.length) { // fall back: along the main axis
      for (const k of [-0.25, 0.25]) { const ext = longest.L * k, x = cx + c0 * ext, z = cz + s0 * ext; if (fits(x, z, 2.4, 2.2, ang)) rooms.push([x, z, 2.4, 2.2, 3.0]); }
    }
    rooms.forEach(([x, z, hu, hv, hgt], k) => {
      roomAt(x, z, hu, hv, ang, hgt, F.wall);
      if (near) { const f = frame(x, z, ang); ebox(f, -0.5, 0.5, roofY, roofY + 2.1, -hv - 0.03, -hv, '#4a3f36', { top: false, bottom: false, sides: false, back: false, front: false }); quad(at(f, -0.5, roofY, -hv - 0.03), at(f, 0.5, roofY, -hv - 0.03), at(f, 0.5, roofY + 2.1, -hv - 0.03), at(f, -0.5, roofY + 2.1, -hv - 0.03), [-f.n[0], 0, -f.n[1]], '#4a3f36'); }
      if (k < (F.tanks || 0)) { // a concrete overhead tank on the stair room, black HDPE tanks beside it
        wbox(x, z, hu * 0.8, hv * 0.8, roofY + hgt + 0.18, roofY + hgt + 1.9, ang, '#cbc4b7');
        if (near) for (let t = 0; t < 2; t++) { const tx = x + c0 * (hu + 1.3 + t * 1.7), tz = z + s0 * (hu + 1.3 + t * 1.7); if (insideRings(rings, tx, tz)) { cyl(tx, tz, 0.7, roofY, roofY + 1.45, 8, '#2e2d2b'); occupied.push([tx, tz, 1]); } }
      }
    });
    if (F.glassCore) { // the glass core over the crossing of the X (016)
      if (insideRings(rings, cx, cz)) { wbox(cx, cz, 2.8, 2.8, roofY - 0.1, top + 3.6, ang + Math.PI / 4, GLASS); wbox(cx, cz, 3.0, 3.0, top + 3.6, top + 3.9, ang + Math.PI / 4, F.trim); occupied.push([cx, cz, 4.5]); }
    }
    if (F.masts && near) { // telecom masts at roof corners (002, 005)
      const corners = RS[0].E.filter(e => e.L > 6).slice(0, 12).map(e => RS[0].off(e.i, -3.2)).filter(([x, z]) => insideRings(rings, x, z));
      for (let k = 0; k < Math.min(F.masts, corners.length); k++) {
        const [x, z] = corners[Math.floor((k + seed * 7) * corners.length / F.masts) % corners.length];
        wbox(x, z, 0.12, 0.12, roofY, roofY + 7.5, 0, '#b9bab8');
        for (let a = 0; a < 3; a++) { const an = a * Math.PI * 2 / 3 + seed, px = x + Math.cos(an) * 0.45, pz = z + Math.sin(an) * 0.45; wbox(px, pz, 0.08, 0.2, roofY + 5.6, roofY + 7.2, an + Math.PI / 2, '#ecebe7'); }
        wbox(x + 1.4, z, 0.6, 0.45, roofY, roofY + 1.8, ang, '#d8d6d0');
        occupied.push([x, z, 2.2]);
      }
    }
    if (F.steelTanks && near) for (let k = 0; k < F.steelTanks; k++) { // horizontal steel hot-water tanks (017)
      const x = cx + Math.cos(ang + 1.2) * (5 + k * 2.6), z = cz + Math.sin(ang + 1.2) * (5 + k * 2.6);
      if (fits(x, z, 1.8, 0.8, ang) && !occupied.some(([ox, oz, r]) => Math.hypot(ox - x, oz - z) < r + 1.8)) { hcyl(x, z, ang, 3.6, 0.65, roofY + 1.0, 10, '#c9ccce'); wbox(x - c0 * 1.2, z - s0 * 1.2, 0.15, 0.5, roofY, roofY + 0.4, ang, '#9a9a96'); wbox(x + c0 * 1.2, z + s0 * 1.2, 0.15, 0.5, roofY, roofY + 0.4, ang, '#9a9a96'); occupied.push([x, z, 2.4]); }
    }
    if (F.solar && near) { // rows of solar water heaters, facing south (017)
      let zs = Infinity, ze = -Infinity, xs0 = Infinity, xe = -Infinity; for (const [x, z] of outer) { zs = Math.min(zs, z); ze = Math.max(ze, z); xs0 = Math.min(xs0, x); xe = Math.max(xe, x); }
      let rows = 0;
      for (let z = zs + 2.5; z < ze - 2.5 && rows < 10; z += 3.4) {
        let run = null;
        const flush = () => { if (run && run[1] - run[0] >= 4) { const [a, b] = run; quad([a, roofY + 0.35, z + 0.85], [b, roofY + 0.35, z + 0.85], [b, roofY + 1.2, z - 0.85], [a, roofY + 1.2, z - 0.85], [0, 0.9, 0.44], '#2f4262'); quad([a, roofY + 0.35, z + 0.85], [b, roofY + 0.35, z + 0.85], [b, roofY + 1.2, z - 0.85], [a, roofY + 1.2, z - 0.85], [0, -0.9, -0.44], '#c8c8c4'); rows++; } run = null; };
        for (let x = xs0 + 1; x < xe - 1; x += 1) {
          const ok = [-1.2, 0, 1.2].every(dz => [-0.6, 0.6].every(dx => fits(x + dx, z + dz, 0, 0, 0, 0.4))) && !occupied.some(([ox, oz, r]) => Math.hypot(ox - x, oz - z) < r + 1.2);
          if (ok) { if (!run) run = [x, x]; run[1] = x + 1; if (run[1] - run[0] >= 12) flush(); } else flush();
        }
        flush();
      }
    }
    if (F.pergola) { // the Q block's roof pergola: posts along the parapet and a frame of beams (012)
      const R = RS[0];
      for (const e of R.E) { if (e.L < 3) continue; const cnt = Math.max(1, Math.round(e.L / 6)); for (let k = 0; k <= cnt; k++) { const s = Math.min(e.L - 0.3, Math.max(0.3, (k / cnt) * e.L)); ebox(e, s - 0.15, s + 0.15, top, top + 2.3, -0.55, -0.25, F.pier, { back: true }); } }
      band(R, -1.7, -0.25, top + 2.3, top + 2.6, F.pier, { inner: true });
      if (near) for (const e of R.E) { if (e.L < 10) continue; for (let s = 0.6; s < e.L - 0.6; s += 1.2) ebox(e, s - 0.06, s + 0.06, top + 2.6, top + 2.75, -1.7, -0.25, '#efe9dd', { bottom: false, sides: false, front: false }); }
    }
    if (F.arches) { // segmental gables over the parapet of the long faces, three bays each (015)
      for (const e of RS[0].E) {
        if (e.L < 30) continue;
        const span = W.pitch * 3, cnt = Math.floor((e.L - 2) / (span + 1.5)), first = (e.L - cnt * (span + 1.5) + 1.5) / 2;
        for (let k = 0; k < cnt; k++) {
          const a = first + k * (span + 1.5), seg = 8, rise = 1.9, yb0 = top - 0.05;
          for (let j = 0; j < seg; j++) {
            const u0 = j / seg, u1 = (j + 1) / seg, h0 = yb0 + 0.6 + rise * Math.sin(Math.PI * u0) * 0.75, h1 = yb0 + 0.6 + rise * Math.sin(Math.PI * u1) * 0.75;
            const sA = a + u0 * span, sB = a + u1 * span;
            quad(at(e, sA, yb0, 0.18), at(e, sB, yb0, 0.18), at(e, sB, h1, 0.18), at(e, sA, h0, 0.18), N3(e), F.trim);
            quad(at(e, sA, yb0, -0.12), at(e, sB, yb0, -0.12), at(e, sB, h1, -0.12), at(e, sA, h0, -0.12), neg(N3(e)), F.wall);
            quad(at(e, sA, h0, -0.12), at(e, sB, h1, -0.12), at(e, sB, h1, 0.18), at(e, sA, h0, 0.18), [0, 1, 0], F.trim);
            // the recessed inner arch (shadowed panel)
            if (near && j > 0 && j < seg - 1) { const i0 = yb0 + 0.25, i1 = h0 - 0.35, i2 = h1 - 0.35; quad(at(e, sA, i0, 0.2), at(e, sB, i0, 0.2), at(e, sB, i2, 0.2), at(e, sA, i1, 0.2), N3(e), '#ddd1ba'); }
          }
          for (const s of [a, a + span]) quad(at(e, s, yb0, -0.12), at(e, s, yb0, 0.18), at(e, s, yb0 + 0.6, 0.18), at(e, s, yb0 + 0.6, -0.12), s === a ? neg(T3(e)) : T3(e), F.trim);
        }
      }
    }

    // ---- the entrance: a porte-cochere (or portal, or clad tower) over the chosen doorway
    if (entry) {
      const { e, s, gy } = entry, ty = (F.entrance === 'fascia' || F.entrance === 'arch') ? 3.6 : 4.4;
      const Wd = Math.min(e.L - 1, F.entrance === 'arch' ? 6.4 : 9), Dp = F.entrance === 'arch' ? 3.2 : 7.5, yb = gy + ty, sA = s - Wd / 2, sB = s + Wd / 2;
      const col = F.col, can = F.canopy;
      const post = (sc, dc, r) => { const p = at(e, sc, 0, dc); posts.set(`${p[0].toFixed(1)},${p[2].toFixed(1)}`, { x: p[0], z: p[2], r }); };
      const sq = (sc, dc, w, c) => { post(sc, dc, w * 1.2); ebox(e, sc - w, sc + w, gy - 0.4, yb, dc - w, dc + w, c, { back: true, bottom: false }); };
      const round = (sc, dc, r, c) => { post(sc, dc, r); const p = at(e, sc, 0, dc); cyl(p[0], p[2], r, gy - 0.4, yb, 12, c, false); };
      if (F.entrance === 'slab' || F.entrance === 'columns') {
        ebox(e, sA, sB, yb, yb + 0.6, 0, Dp, can, { back: false });
        ebox(e, sA - 0.05, sB + 0.05, yb + 0.6, yb + 0.75, 0, Dp + 0.05, F.trim, { back: false, bottom: false });
        for (const sc of [sA + 0.6, sB - 0.6]) F.entrance === 'columns' ? round(sc, Dp - 0.7, 0.32, col) : sq(sc, Dp - 0.7, 0.32, col);
        if (F.sign === 'porch') text(e, s, yb + 0.12, 0.38, Dp + 0.02, F.name, '#3a332c', Wd - 1);
      } else if (F.entrance === 'fascia') { // 013: a deep fascia carrying the name, round columns
        ebox(e, sA, sB, yb, yb + 1.05, 0, Dp, can, { back: false });
        for (const sc of [sA + 0.5, sA + Wd * 0.36, sB - Wd * 0.36, sB - 0.5]) round(sc, Dp - 0.6, 0.26, col);
        text(e, s, yb + 0.34, 0.42, Dp + 0.02, F.name, '#2b2622', Wd - 0.8);
      } else if (F.entrance === 'steel') { // 016: a stainless hipped canopy on four clad columns
        ebox(e, sA, sB, yb, yb + 0.9, 0, Dp, can, { back: false });
        const ins = 1.6, y2 = yb + 2.2, p = (ss, d, yy) => at(e, ss, yy, d);
        quad(p(sA, 0, yb + 0.9), p(sB, 0, yb + 0.9), p(sB - ins, ins, y2), p(sA + ins, ins, y2), [0, 1, 0], can);
        quad(p(sA, Dp, yb + 0.9), p(sB, Dp, yb + 0.9), p(sB - ins, Dp - ins, y2), p(sA + ins, Dp - ins, y2), [e.n[0], 1, e.n[1]], can);
        quad(p(sA, 0, yb + 0.9), p(sA, Dp, yb + 0.9), p(sA + ins, Dp - ins, y2), p(sA + ins, ins, y2), [-e.t[0], 1, -e.t[1]], can);
        quad(p(sB, 0, yb + 0.9), p(sB, Dp, yb + 0.9), p(sB - ins, Dp - ins, y2), p(sB - ins, ins, y2), [e.t[0], 1, e.t[1]], can);
        quad(p(sA + ins, ins, y2), p(sB - ins, ins, y2), p(sB - ins, Dp - ins, y2), p(sA + ins, Dp - ins, y2), [0, 1, 0], can);
        for (const sc of [sA + 0.8, sB - 0.8]) for (const dc of [Dp - 0.8, 2.2]) if (Math.abs(sc - s) > DOOR_HALF + 0.6 || dc > 2) sq(sc, dc, 0.48, col);
      } else if (F.entrance === 'arch') { // 015: a portal with a segmental arch, the name, two panels and a roundel
        const pw = 0.9, yt = yb + 2.3;
        ebox(e, sA, sA + pw, gy - 0.4, yt, 0, Dp, F.trim, { bottom: false });
        ebox(e, sB - pw, sB, gy - 0.4, yt, 0, Dp, F.trim, { bottom: false });
        for (const sc of [sA + pw / 2, sB - pw / 2]) for (let dc = pw / 2; dc < Dp; dc += pw * 0.8) post(sc, Math.min(dc, Dp - pw / 2), pw / 2); // the portal's piers
        const seg = 10, ya = yb - 0.4;
        for (let j = 0; j < seg; j++) {
          const u0 = j / seg, u1 = (j + 1) / seg, sa = sA + pw + u0 * (Wd - 2 * pw), sb = sA + pw + u1 * (Wd - 2 * pw);
          const h0 = ya + 1.1 * Math.sin(Math.PI * u0), h1 = ya + 1.1 * Math.sin(Math.PI * u1);
          quad(at(e, sa, h0, Dp), at(e, sb, h1, Dp), at(e, sb, yt, Dp), at(e, sa, yt, Dp), N3(e), F.trim);
          quad(at(e, sa, h0, 0), at(e, sb, h1, 0), at(e, sb, h1, Dp), at(e, sa, h0, Dp), [0, -1, 0], F.trim);
        }
        ebox(e, sA - 0.1, sB + 0.1, yt, yt + 0.25, 0, Dp + 0.1, F.trim, { back: false });
        const ap = (s0, s1, yy) => { for (let j = 0; j < 8; j++) { const u0 = j / 8, u1 = (j + 1) / 8; quad(at(e, s0 + (s1 - s0) * u0, yy, 0), at(e, s0 + (s1 - s0) * u1, yy, 0), at(e, s0 + (s1 - s0) * u1, yy + 0.3 * Math.sin(Math.PI * u1), 0), at(e, s0 + (s1 - s0) * u0, yy + 0.3 * Math.sin(Math.PI * u0), 0), [0, 1, 0], F.trim); } };
        ap(sA - 0.2, sB + 0.2, yt + 0.25);
        if (near) {
          for (const k of [-1, 1]) ebox(e, s + k * 0.9 - (k < 0 ? 1.4 : 0), s + k * 0.9 + (k > 0 ? 1.4 : 0), yb + 1.25, yb + 1.95, Dp, Dp + 0.06, '#e2d6bf', { back: false });
          cyl(...(() => { const p = at(e, s, 0, Dp + 0.02); return [p[0], p[2]]; })(), 0.3, yb + 1.3, yb + 1.9, 8, '#e2d6bf');
          text(e, s, yb + 0.72, 0.36, Dp + 0.03, F.name, '#2b2622', Wd - 2 * pw - 0.2);
        }
      } else if (F.entrance === 'curved') { // 010: a curved grey canopy cantilevered on two raking columns
        const seg = 7, th = 0.35;
        for (let j = 0; j < seg; j++) {
          const u0 = j / seg, u1 = (j + 1) / seg, d0 = u0 * Dp, d1 = u1 * Dp, y0 = yb + 0.9 * Math.sin(Math.PI * 0.5 * (1 - u0) + 0.3) - 0.4 * u0 * u0, y1 = yb + 0.9 * Math.sin(Math.PI * 0.5 * (1 - u1) + 0.3) - 0.4 * u1 * u1;
          quad(at(e, sA, y0, d0), at(e, sB, y0, d0), at(e, sB, y1, d1), at(e, sA, y1, d1), [0, 1, 0], can);
          quad(at(e, sA, y0 - th, d0), at(e, sB, y0 - th, d0), at(e, sB, y1 - th, d1), at(e, sA, y1 - th, d1), [0, -1, 0], '#6f7271');
          for (const ss of [sA, sB]) quad(at(e, ss, y0 - th, d0), at(e, ss, y1 - th, d1), at(e, ss, y1, d1), at(e, ss, y0, d0), ss === sA ? neg(T3(e)) : T3(e), can);
          if (j === seg - 1) quad(at(e, sA, y1 - th, d1), at(e, sB, y1 - th, d1), at(e, sB, y1, d1), at(e, sA, y1, d1), N3(e), can);
        }
        for (const sc of [sA + 0.9, sB - 0.9]) { // raking columns: a leaning box from the ground out to the canopy
          const p0 = at(e, sc, gy - 0.3, Dp - 1.8), p1 = at(e, sc, yb - 0.2, Dp - 0.6), w = 0.17, t = e.t;
          const c4 = (p, k) => [[p[0] - t[0] * w - e.n[0] * w, p[1], p[2] - t[1] * w - e.n[1] * w], [p[0] + t[0] * w - e.n[0] * w, p[1], p[2] + t[1] * w - e.n[1] * w], [p[0] + t[0] * w + e.n[0] * w, p[1], p[2] + t[1] * w + e.n[1] * w], [p[0] - t[0] * w + e.n[0] * w, p[1], p[2] - t[1] * w + e.n[1] * w]][k];
          const dirs = [neg(N3(e)), T3(e), N3(e), neg(T3(e))];
          for (let k = 0; k < 4; k++) quad(c4(p0, k), c4(p0, (k + 1) % 4), c4(p1, (k + 1) % 4), c4(p1, k), dirs[k], col);
        }
      }
      // the clad stair tower over the entrance with a gold-framed glass curtain wall (010)
      if (F.tower) {
        const t0 = s - 4.2, t1 = s + 4.2, yc = gy + DOOR_CLEAR + 0.3;
        ebox(e, t0, s - DOOR_HALF - 0.2, foot, yc, 0, 1.0, F.clad, { bottom: false });
        ebox(e, s + DOOR_HALF + 0.2, t1, foot, yc, 0, 1.0, F.clad, { bottom: false });
        ebox(e, t0, t1, yc, top + 2.2, 0, 1.0, F.clad);
        quad(at(e, s - 2.4, yc + 1.4, 1.03), at(e, s + 2.4, yc + 1.4, 1.03), at(e, s + 2.4, top - 1.0, 1.03), at(e, s - 2.4, top - 1.0, 1.03), N3(e), GLASS);
        for (const sx of [s - 2.6, s + 2.4]) ebox(e, sx, sx + 0.2, yc + 1.2, top - 0.8, 1.0, 1.12, F.gold);
        ebox(e, t1, t1 + 1.1, foot, top + 1.2, 0, 0.5, F.gold, { bottom: false });
        if (F.name) text(e, s, top + 0.7, 0.55, 1.06, F.name, '#3b3631', 8);
      }
      // dark granite on the ground floor round the entrance (002, 011) is painted in the wall pass
    }
    // name along the top of the main face (002, 005), or the top line on B (014)
    const topLine = F.top || (F.sign === 'top' ? F.name : null);
    if (topLine) text(mainE, mainE.L / 2, roofY - 0.95, 0.85, 0.06, topLine, '#3a3631', mainE.L - 4);
    if (F.plaque && F.letter && near) { // the blue block plaque with its white letter (002)
      const e = longest, s = e.L * 0.18, y0 = floorY(Math.round(N * 0.55));
      ebox(e, s - 0.8, s + 0.8, y0, y0 + 1.6, 0, 0.1, '#2f5ea6', { bottom: true });
      text(e, s, y0 + 0.25, 1.1, 0.12, F.letter, '#f4f4f2');
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
    g.computeVertexNormals(); // non-indexed: flat faces
    return { g, tris: P.length / 9 };
  }

  let nearB = null;
  let nearLevel = 0;
  for (; nearLevel <= 4; nearLevel++) { nearB = build(nearLevel); if (nearB.tris <= NEAR_BUDGET) break; }
  const farB = build(9);
  if (colliders) for (const p of posts.values()) colliders.circle({ ...p, tag: 'hostel porch column' });
  let ox = 0, oz = 0; for (const [x, z] of outer) { ox += x; oz += z; } ox /= outer.length; oz /= outer.length;
  const lod = new THREE.LOD();
  for (const [b, dist] of [[nearB, 0], [farB, LOD_FAR]]) {
    b.g.translate(-ox, -base, -oz); b.g.computeBoundingSphere();
    lod.addLevel(new THREE.Mesh(b.g, material), dist);
  }
  lod.position.set(ox, base, oz);
  lod.userData.hostel = { fam: spec.fam, level: Math.min(nearLevel, 4), storeys: N, nearTris: nearB.tris, farTris: farB.tris, doors: doors.length, entry: entry ? [+entry.x.toFixed(1), +entry.z.toFixed(1), +entry.e.n[0].toFixed(2), +entry.e.n[1].toFixed(2)] : null };
  return lod;
}

"""Add the walkways a baked campus (data/<name>.json) is missing, so every door leads somewhere:

1. OpenStreetMap first. Everything walkable in the bbox (highway=footway/path/pedestrian/steps/service/track/
   cycleway/living_street/..., footway=sidewalk/crossing, the *_link roads the bake did not know) that the bake does
   not already have (more than half of the way farther than 1.5 m from every baked path) is added as the bake would
   have added it (k road/path/steps, width from the width tag or the class), with src 'osm' and its way id. Pedestrian
   areas (highway=pedestrian + area=yes, area:highway=*) and bridge decks (man_made=bridge) become 'paving' areas.
2. Then inferred walkways, honestly marked {k: 'walk', src: 'inferred', why, b (building id)}, 2 m wide:
   - why 'door': every campus building's doors (the doorways src/plan.js gives the interiors, computed by running
     plan.js itself under node with the face interiors.js uses) are joined to the nearest walk or road by the shortest
     paved line that keeps 1 m from every building, steps round the real tree trunks (data.canopy), stays off water,
     the railway and sports pitches, and prefers existing paving (a cost raster at 0.5 m, solved for all doors at once
     by a minimum-cost-path sweep out from the network, then pulled straight).
   - why 'plinth': long blocks get a walk along their front (the long wall with a door, else the one facing the
     nearest road), 1.25 m out from the wall, cut where it would hit another building, a trunk, water or a road.
   - why 'gap': a mapped footpath that stops short (an end touching nothing) is carried on in its own direction to a
     walk or road of another connected piece up to 20 m away, if the line is clear.
   No imagery is used. Re-running replaces earlier src 'osm' and 'inferred' entries; nothing else is reordered or
   rewritten. Re-run after src/plan.js changes how doors are placed.

  python3 tools/add_walkways.py --name vit [--osm saved-map.xml]
  python3 -m unittest tools/test_add_walkways.py
"""
import argparse, json, math, os, subprocess, sys, urllib.request
import xml.etree.ElementTree as ET

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fetch_campus as fc

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RES = 0.5          # metres per raster cell
CLEAR = 1.0        # walk centre lines keep this far from every building (a 2 m walk just touches the wall)
TRUNK = 1.2        # and this far from a real tree top (the game drops canopy trees within 1 m of a path)
WALK_W = 2.0
MAX_DOOR = 70.0    # m: a door farther than this from any walk or road is left alone
MAX_GAP = 20.0
NO_ROOMS = {'ms648'}  # interiors.js: SJT's porte-cochere is an open structure
WALK_HW = set(fc.ROAD_W) | {'primary_link', 'secondary_link', 'tertiary_link', 'trunk_link', 'corridor'}
LINK_W = {'primary_link': 8, 'secondary_link': 7, 'tertiary_link': 6, 'trunk_link': 8, 'corridor': 2.4}
COST = {'paving': 0.8, 'grass': 1.0, 'park': 1.0, 'wood': 1.6, 'pitch': 4.0}

# doors, exactly as the game makes them: interiors.js calls makePlan(rings, kind, nearestPath(centroid)) (the face
# only matters for shallow halls; deep blocks have their doors at the corridor ends)
DOORS_JS = r"""
import fs from 'node:fs';
import { makePlan } from './src/plan.js';
const { buildings, paths } = JSON.parse(fs.readFileSync(0, 'utf8'));
const segs = [];
for (const p of paths) if (p.k !== 'rail') for (let i = 2; i < p.p.length; i += 2) segs.push([p.p[i - 2], p.p[i - 1], p.p[i], p.p[i + 1]]);
const nearestPath = (x, z) => {
  let best = null, bd = Infinity;
  for (const [ax, az, bx, bz] of segs) {
    const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L));
    const px = ax + dx * t, pz = az + dz * t, d = (px - x) ** 2 + (pz - z) ** 2;
    if (d < bd) { bd = d; best = [px, pz]; }
  }
  return best;
};
const out = {};
for (const b of buildings) {
  const rings = b.rings.map(f => { const r = []; for (let i = 0; i < f.length; i += 2) r.push([f[i], f[i + 1]]); return r; });
  let cx = 0, cz = 0; for (const [x, z] of rings[0]) { cx += x; cz += z; } cx /= rings[0].length; cz /= rings[0].length;
  let plan = null; try { plan = makePlan(rings, 'hall', nearestPath(cx, cz)); } catch { plan = null; }
  if (plan) out[b.id] = plan.doors;
}
process.stdout.write(JSON.stringify(out));
"""


def pts(f): return [(f[i], f[i + 1]) for i in range(0, len(f), 2)]


def point_in(r, x, z):
    c = False
    for i in range(len(r)):
        (ax, az), (bx, bz) = r[i], r[i - 1]
        if (az > z) != (bz > z) and x < (bx - ax) * (z - az) / (bz - az) + ax: c = not c
    return c


def inside_rings(rings, x, z): return sum(point_in(r, x, z) for r in rings) % 2 == 1


def seg_closest(x, z, ax, az, bx, bz):
    dx, dz = bx - ax, bz - az
    L = dx * dx + dz * dz or 1e-9
    t = max(0.0, min(1.0, ((x - ax) * dx + (z - az) * dz) / L))
    px, pz = ax + dx * t, az + dz * t
    return math.hypot(px - x, pz - z), px, pz


class Segs:
    """Polyline segments in a grid: nearest point, and which polylines a point touches."""
    def __init__(self, cell=20.0):
        self.cell, self.g = cell, {}

    def add(self, ax, az, bx, bz, tag):
        c = self.cell
        for i in range(int(math.floor(min(ax, bx) / c)), int(math.floor(max(ax, bx) / c)) + 1):
            for j in range(int(math.floor(min(az, bz) / c)), int(math.floor(max(az, bz) / c)) + 1):
                self.g.setdefault((i, j), []).append((ax, az, bx, bz, tag))

    def near(self, x, z, r):
        c, seen = self.cell, set()
        for i in range(int(math.floor((x - r) / c)), int(math.floor((x + r) / c)) + 1):
            for j in range(int(math.floor((z - r) / c)), int(math.floor((z + r) / c)) + 1):
                for s in self.g.get((i, j), ()):
                    if id(s) in seen: continue
                    seen.add(id(s)); d, px, pz = seg_closest(x, z, *s[:4])
                    if d <= r: yield d, px, pz, s[4]


def known(paths):
    s = Segs()
    for k, p in enumerate(paths):
        if p['k'] == 'rail': continue
        q = pts(p['p'])
        for a, b in zip(q, q[1:]): s.add(*a, *b, k)
    return s


# ---- 1. OpenStreetMap -------------------------------------------------------------------------------------------------
def osm_missing(xml_bytes, proj, half_w, half_d, paths, areas):
    """(new paths, new paving areas) for the walkable OSM ways and areas the bake lacks."""
    root = ET.fromstring(xml_bytes)
    nd = {n.get('id'): proj(float(n.get('lat')), float(n.get('lon'))) for n in root.iter('node') if n.get('lat')}
    have = known(paths)
    inside = lambda p: abs(p[0]) <= half_w and abs(p[1]) <= half_d
    new_paths, new_areas = [], []
    pav = [[pts(f) for f in a['rings']] for a in areas if a['k'] == 'paving']
    for w in root.iter('way'):
        t = {x.get('k'): x.get('v') for x in w.iter('tag')}
        ids = [n.get('ref') for n in w.iter('nd') if n.get('ref') in nd]
        q = [nd[i] for i in ids]
        if len(q) < 2 or not any(inside(p) for p in q): continue
        hw = t.get('highway')
        closed = len(ids) > 3 and ids[0] == ids[-1]
        if closed and ((hw == 'pedestrian' and t.get('area') == 'yes') or 'area:highway' in t or t.get('man_made') == 'bridge'):
            r = fc.simplify_ring(q[:-1], 0.5)
            if len(r) < 3 or abs(fc.signed_area(r)) < 20: continue
            cx, cz = sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r)
            if any(inside_rings(rr, cx, cz) for rr in pav): continue
            if fc.signed_area(r) < 0: r = r[::-1]
            new_areas.append({'k': 'paving', 'rings': [fc.flat(r)], 'src': 'osm', 'id': f'w{w.get("id")}'})
            continue
        if hw not in WALK_HW and not t.get('footway'): continue
        if closed and t.get('area') == 'yes': continue
        hw = hw or 'footway'
        samp = []
        for a, b in zip(q, q[1:]):
            n = max(1, int(math.dist(a, b) / 3))
            samp += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n) for i in range(n)]
        samp = [p for p in samp if inside(p)]
        far = sum(1 for p in samp if not any(True for _ in have.near(p[0], p[1], 1.5)))
        if far <= 0.5 * len(samp): continue  # the bake has it
        base = fc.ROAD_W.get(hw) or LINK_W.get(hw) or 2.4
        k = 'steps' if hw == 'steps' else 'road' if base >= 4.5 and hw != 'pedestrian' else 'path'
        new_paths.append({'k': k, 'w': round(fc.num(t.get('width')) or base, 1), 'p': fc.flat(fc.simplify_line(q, 0.5)),
                          'src': 'osm', 'id': f'w{w.get("id")}'})
    return new_paths, new_areas


# ---- 2. rasters -------------------------------------------------------------------------------------------------------
class World:
    """0.5 m rasters over a box: building labels, clearance from buildings, travel cost, the walk network."""
    def __init__(self, data, box, paths):
        import numpy as np
        from PIL import Image, ImageDraw
        from scipy import ndimage
        self.x0, self.z0 = box[0], box[1]
        self.nx, self.nz = int(math.ceil((box[2] - box[0]) / RES)), int(math.ceil((box[3] - box[1]) / RES))
        P = lambda x, z: ((x - self.x0) / RES, (z - self.z0) / RES)
        img = Image.new('I', (self.nx, self.nz), 0); g = ImageDraw.Draw(img)
        bl = sorted(range(len(data['buildings'])), key=lambda i: -abs(fc.signed_area(pts(data['buildings'][i]['rings'][0]))))
        for i in bl:
            rings = data['buildings'][i]['rings']
            g.polygon([P(*p) for p in pts(rings[0])], fill=i + 1)
            for h in rings[1:]: g.polygon([P(*p) for p in pts(h)], fill=0)
        self.label = np.array(img, dtype=np.int32)
        self.clear = ndimage.distance_transform_edt(self.label == 0) * RES  # m to the nearest building
        cost = Image.new('F', (self.nx, self.nz), 1.0); cg = ImageDraw.Draw(cost)
        for k in ('wood', 'grass', 'park', 'pitch', 'paving'):
            for a in data.get('areas', []):
                if a['k'] != k: continue
                cg.polygon([P(*p) for p in pts(a['rings'][0])], fill=COST[k])
                for h in a['rings'][1:]: cg.polygon([P(*p) for p in pts(h)], fill=1.0)
        for a in data.get('areas', []):
            if a['k'] == 'water':
                for r in a['rings']: cg.polygon([P(*p) for p in pts(r)], fill=-1.0)
        for p in paths:
            if p['k'] == 'rail': cg.line([P(*q) for q in pts(p['p'])], fill=-1.0, width=int((p['w'] + 2) / RES))
        c = data.get('canopy') or []
        r = TRUNK / RES
        for i in range(0, len(c), 3):
            x, y = P(c[i], c[i + 1]); cg.ellipse([x - r, y - r, x + r, y + r], fill=-1.0)
        self.base = np.where(self.label > 0, -1.0, np.array(cost, dtype=np.float64))  # water, rail, trunks, buildings: -1
        self.cost = self.base.copy()
        self.cost[self.clear < CLEAR] = -1.0  # and the 1 m band round every building
        net = Image.new('L', (self.nx, self.nz), 0); ng = ImageDraw.Draw(net)
        for p in paths:
            if p['k'] == 'rail': continue
            ng.line([P(*q) for q in pts(p['p'])], fill=255, width=max(1, int(round(p['w'] / RES))), joint='curve')
        self.net = np.array(net) > 0
        self.np = np

    def cell(self, x, z): return int((z - self.z0) / RES), int((x - self.x0) / RES)
    def xz(self, r, c): return (self.x0 + (c + 0.5) * RES, self.z0 + (r + 0.5) * RES)
    def ok(self, r, c): return 0 <= r < self.nz and 0 <= c < self.nx

    def at(self, a, x, z, default):
        r, c = self.cell(x, z)
        return a[r, c] if self.ok(r, c) else default

    def line_clear(self, a, b, step=0.25, limit=1.5):
        """True if every 0.25 m along a-b is open ground a walk may cross: at least 1 m from every building, off
        water, rail, trunks and (limit 1.5) pitches and woods."""
        np = self.np
        n = max(1, int(math.dist(a, b) / step)); t = np.linspace(0.0, 1.0, n + 1)
        r = ((a[1] + (b[1] - a[1]) * t - self.z0) / RES).astype(int); c = ((a[0] + (b[0] - a[0]) * t - self.x0) / RES).astype(int)
        if r.min() < 0 or c.min() < 0 or r.max() >= self.nz or c.max() >= self.nx: return False
        k = self.cost[r, c]
        return bool(((k > 0) & (k <= limit)).all())


def make_world(data, box, paths): return World(data, box, paths)


def pull(world, line):
    """String pulling: from each kept point, jump to the farthest later point in clear sight."""
    out, i = [line[0]], 0
    while i < len(line) - 1:
        j = len(line) - 1
        while j > i + 1 and not world.line_clear(line[i], line[j]): j -= 1
        out.append(line[j]); i = j
    return out


def snap_end(have, p, r=6.0):
    """The nearest point on a known walk or road centre line within r m of p (None if none)."""
    best = None
    for d, px, pz, _ in have.near(p[0], p[1], r):
        if best is None or d < best[0]: best = (d, px, pz)
    return best and (best[1], best[2])


# ---- 2a. door connectors ----------------------------------------------------------------------------------------------
def campus_buildings(data):
    camp = [[pts(f) for f in a['rings']] for a in data.get('areas', []) if a['k'] == 'campus']
    out = []
    for i, b in enumerate(data['buildings']):
        r = pts(b['rings'][0])
        if b['id'] in NO_ROOMS or abs(fc.signed_area(r)) < 50: continue
        cx, cz = sum(p[0] for p in r) / len(r), sum(p[1] for p in r) / len(r)
        if camp and not any(inside_rings(c, cx, cz) for c in camp): continue
        out.append(i)
    return out


def doors_of(data, idx, paths):
    """{building id: [[x, z], ...]} from src/plan.js under node."""
    payload = json.dumps({'buildings': [{'id': data['buildings'][i]['id'], 'rings': data['buildings'][i]['rings']} for i in idx],
                          'paths': [{'k': p['k'], 'p': p['p']} for p in paths]})
    res = subprocess.run(['node', '--input-type=module', '-e', DOORS_JS], input=payload.encode(), cwd=ROOT,
                         capture_output=True, check=True)
    return json.loads(res.stdout)


def outward(rings, x, z):
    """Unit normal of the outline edge nearest (x, z), pointing out of the building."""
    best = None
    for r in rings:
        for a, b in zip(r, r[1:] + r[:1]):
            d, _, _ = seg_closest(x, z, *a, *b)
            if best is None or d < best[0]: best = (d, a, b)
    _, a, b = best
    L = math.dist(a, b) or 1
    n = (-(b[1] - a[1]) / L, (b[0] - a[0]) / L)
    if inside_rings(rings, x + n[0] * 0.3, z + n[1] * 0.3): n = (-n[0], -n[1])
    return n


def door_walks(data, world, doors, have):
    """Walks from each door to the network. Returns (walks, stats)."""
    from skimage.graph import MCP_Geometric
    np = world.np
    from scipy import ndimage
    rim = world.net & ~ndimage.binary_erosion(world.net)  # the network's edge cells: a walk starts from one of them
    mcp = MCP_Geometric(np.where(world.net, np.maximum(world.cost, 0.5), world.cost))
    cum, _ = mcp.find_costs(np.argwhere(rim))
    walks, st = [], {'doors': 0, 'on_network': 0, 'joined': 0, 'blocked': 0, 'too_far': 0}
    byid = {b['id']: (i, b) for i, b in enumerate(data['buildings'])}
    for bid, ds in doors.items():
        i, b = byid[bid]
        rings = [pts(f) for f in b['rings']]
        for dx, dz in ds:
            st['doors'] += 1
            n = outward(rings, dx, dz)
            if world.at(world.net, dx + n[0] * 1.0, dz + n[1] * 1.0, False):
                st['on_network'] += 1; continue
            start = None
            for off in (1.5, 2.0, 2.5, 3.0):
                s = (dx + n[0] * off, dz + n[1] * off)
                r, c = world.cell(*s)
                if world.ok(r, c) and world.cost[r, c] > 0 and np.isfinite(cum[r, c]): start = (s, r, c); break
            if not start: st['blocked'] += 1; continue
            s, r, c = start
            if cum[r, c] * RES > MAX_DOOR * 1.3: st['too_far'] += 1; continue
            cells = mcp.traceback((r, c))[::-1]  # from the door out to the network
            line = [(dx + n[0] * 0.3, dz + n[1] * 0.3)] + pull(world, [s] + [world.xz(rr, cc) for rr, cc in cells[1:]])
            end = snap_end(have, line[-1])
            if end and world.line_clear(line[-1], end, limit=99): line.append(end)
            L = sum(math.dist(a, b) for a, b in zip(line, line[1:]))
            if L > MAX_DOOR: st['too_far'] += 1; continue
            walks.append({'k': 'walk', 'w': WALK_W, 'p': fc.flat([(round(x, 1), round(z, 1)) for x, z in line]),
                          'src': 'inferred', 'why': 'door', 'b': bid})
            st['joined'] += 1
    return walks, st


# ---- 2b. plinth walks along the fronts of long blocks -------------------------------------------------------------------
def plinth_walks(data, world, idx, doors, roads, min_edge=30.0, min_area=400.0, off=1.25):
    walks = []
    for i in idx:
        b = data['buildings'][i]
        r = pts(b['rings'][0])
        if abs(fc.signed_area(r)) < min_area: continue
        rings = [pts(f) for f in b['rings']]
        ds = doors.get(b['id'], [])
        edges = [(a, q) for a, q in zip(r, r[1:] + r[:1]) if math.dist(a, q) >= min_edge]
        if not edges: continue
        def score(e):
            a, q = e
            if any(seg_closest(dx, dz, *a, *q)[0] < 1.5 for dx, dz in ds): return -1e9  # the wall with a door
            mx, mz = (a[0] + q[0]) / 2, (a[1] + q[1]) / 2
            n = outward(rings, mx, mz)
            best = min((d for d, *_ in roads.near(mx + n[0] * 5, mz + n[1] * 5, 80)), default=1e6)
            return best
        a, q = min(edges, key=score)
        L = math.dist(a, q); ux, uz = (q[0] - a[0]) / L, (q[1] - a[1]) / L
        n = outward(rings, (a[0] + q[0]) / 2, (a[1] + q[1]) / 2)
        run = []
        def flush():
            if len(run) >= 2 and math.dist(run[0], run[-1]) >= 6:
                walks.append({'k': 'walk', 'w': WALK_W, 'p': fc.flat([(round(x, 1), round(z, 1)) for x, z in (run[0], run[-1])]),
                              'src': 'inferred', 'why': 'plinth', 'b': b['id']})
            run.clear()
        s = 1.0
        while s <= L - 1.0 + 1e-6:
            x, z = a[0] + ux * s + n[0] * off, a[1] + uz * s + n[1] * off
            r_, c_ = world.cell(x, z); R = int(CLEAR / RES) + 1
            free = world.ok(r_, c_) and world.base[r_, c_] > 0 and world.clear[r_, c_] >= off - 0.35 and not world.net[r_, c_]
            if free:
                win = world.label[max(0, r_ - R):r_ + R + 1, max(0, c_ - R):c_ + R + 1]
                free = bool(((win == 0) | (win == i + 1)).all())  # no other building within 1 m
            if free: run.append((x, z))
            else: flush()
            s += 1.0
        flush()
    return walks


# ---- 2c. gaps between pieces --------------------------------------------------------------------------------------------
def pieces(paths, tol=1.0):
    """Union-find over polylines: two touch when a vertex of one is within tol m of the other."""
    par = list(range(len(paths)))
    def find(a):
        while par[a] != a: par[a] = par[par[a]]; a = par[a]
        return a
    s = known(paths)
    for k, p in enumerate(paths):
        if p['k'] == 'rail': continue
        for x, z in pts(p['p']):
            for _, _, _, o in s.near(x, z, tol):
                ra, rb = find(k), find(o)
                if ra != rb: par[ra] = rb
    return find, s


def gap_walks(paths, world, max_gap=MAX_GAP, max_turn=50):
    find, s = pieces(paths)
    walks, joined = [], set()
    for k, p in enumerate(paths):
        if p['k'] not in ('path', 'steps'): continue
        q = pts(p['p'])
        if len(q) < 2: continue
        for end, prev in ((q[-1], q[-2]), (q[0], q[1])):
            if any(o != k for _, _, _, o in s.near(end[0], end[1], 1.0)): continue  # touches something: not a dead end
            hx, hz = end[0] - prev[0], end[1] - prev[1]; hl = math.hypot(hx, hz) or 1
            best = None
            for d, px, pz, o in s.near(end[0], end[1], max_gap):
                if find(o) == find(k) or d < 1.0: continue
                turn = math.degrees(math.acos(max(-1, min(1, ((px - end[0]) * hx + (pz - end[1]) * hz) / (d * hl)))))
                if turn > max_turn: continue
                if best is None or d < best[0]: best = (d, px, pz, o)
            if not best: continue
            d, px, pz, o = best
            if not world.line_clear(end, (px, pz), limit=1.2): continue
            r = find(k); par_o = find(o)
            if (r, par_o) in joined: continue
            joined.add((r, par_o)); joined.add((par_o, r))
            walks.append({'k': 'walk', 'w': WALK_W, 'p': fc.flat([(round(end[0], 1), round(end[1], 1)), (round(px, 1), round(pz, 1))]),
                          'src': 'inferred', 'why': 'gap'})
    return walks


# ---- all together ---------------------------------------------------------------------------------------------------------
def campus_box(data, margin=80.0):
    xs, zs = [], []
    for a in data.get('areas', []):
        if a['k'] != 'campus': continue
        r = a['rings'][0]; xs += r[0::2]; zs += r[1::2]
    if not xs:
        for b in data['buildings']: r = b['rings'][0]; xs += r[0::2]; zs += r[1::2]
    return (min(xs) - margin, min(zs) - margin, max(xs) + margin, max(zs) + margin)


def infer(data, base_paths, log=print, rounds=3):
    """Inferred walks for data given the real paths (OSM, baked + added). Doors are recomputed with the walks in
    place (interiors.js picks a hall's door side by the nearest path) until they stop moving."""
    idx = campus_buildings(data)
    world = make_world(data, campus_box(data), base_paths)
    have = known(base_paths)
    roads = Segs()
    for p in base_paths:
        if p['k'] == 'road':
            q = pts(p['p'])
            for a, b in zip(q, q[1:]): roads.add(*a, *b, 0)
    doors = doors_of(data, idx, base_paths)
    for k in range(rounds):
        dw, st = door_walks(data, world, doors, have)
        pw = plinth_walks(data, world, idx, doors, roads)
        walks = dw + pw
        again = doors_of(data, idx, base_paths + walks)
        moved = [b for b in doors if again.get(b) != doors[b]]
        log(f'round {k + 1}: doors {st}, plinths {len(pw)}, doors that moved with the walks in place: {len(moved)}')
        if not moved: break
        doors = again
    gw = gap_walks(base_paths + walks, world)
    final = doors_of(data, idx, base_paths + walks + gw)
    log(f'gaps bridged: {len(gw)}; doors that move once the gap walks are in: {sum(1 for b in doors if final.get(b) != doors[b])}')
    return walks + gw, doors


def apply(data, osm_paths, osm_areas, log=print):
    """Strip earlier additions, append the new OSM features, then the inferred walks. Returns the summary."""
    data['paths'] = [p for p in data['paths'] if p.get('src') not in ('osm', 'inferred')]
    data['areas'] = [a for a in data.get('areas', []) if a.get('src') != 'osm']
    data['paths'] += osm_paths
    data['areas'] += osm_areas
    walks, doors = infer(data, data['paths'], log)
    data['paths'] += walks
    credit = 'Walkways: OSM, plus inferred door, plinth and gap walks (k walk, src inferred) from building doorways'
    if credit not in data['credits']: data['credits'].append(credit)
    return {'osm_paths': len(osm_paths), 'osm_areas': len(osm_areas), 'walks': len(walks),
            'by_why': {w: sum(1 for p in walks if p['why'] == w) for w in ('door', 'plinth', 'gap')},
            'walk_m': round(sum(math.dist(a, b) for p in walks for a, b in zip(pts(p['p']), pts(p['p'])[1:])))}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--name', default='vit')
    ap.add_argument('--osm', help='a saved OSM API map call for the bbox (else it is fetched)')
    a = ap.parse_args()
    path = os.path.join(fc.OUT, f'{a.name}.json')
    data = json.load(open(path))
    proj = fc.Proj(*data['center'])
    t = data['terrain']; half_w, half_d = t['dx'] * (t['nx'] - 1) / 2, t['dz'] * (t['nz'] - 1) / 2
    s, w, n, e = data['bbox']
    if a.osm: xml = open(a.osm, 'rb').read()
    else:
        req = urllib.request.Request(f'https://api.openstreetmap.org/api/0.6/map?bbox={w},{s},{e},{n}', headers={'User-Agent': fc.UA})
        xml = urllib.request.urlopen(req, timeout=180).read()
    base = [p for p in data['paths'] if p.get('src') not in ('osm', 'inferred')]
    op, oa = osm_missing(xml, proj, half_w, half_d, base, [x for x in data.get('areas', []) if x.get('src') != 'osm'])
    print('from OSM:', len(op), 'ways', [(p['id'], p['k'], p['w']) for p in op], len(oa), 'areas')
    print(apply(data, op, oa))
    json.dump(data, open(path, 'w'), separators=(',', ':'))
    print('wrote', path, os.path.getsize(path) // 1024, 'KB')


if __name__ == '__main__':
    main()
